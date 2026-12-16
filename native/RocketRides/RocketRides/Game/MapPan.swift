import Foundation

// The player's hand on the map, and the camera's way back from it (docs/native.md, "The map in the
// hand"). Two web pieces, kept apart as they are there:
//
// - `DragPan` is game/camera.js `attachDragPan`: a single-finger drag on the map pans the camera,
//   past an 8 px slop, and reports whether the gesture was a drag so the tap that ends it is not
//   also a pick. Its pointer listeners are methods here, fed by App.swift's `GameView` (and by
//   tools/pantrace/main.swift), in the web's listener order.
// - `MapCamera` is main.js's glue round it: `cameraTakenOver` (L2432), `releaseCameraToPlayer`
//   (L2483), the camera's idle return (`CAMERA_RETURN_IDLE`, its canvas listeners, L5265-5299),
//   `panToTaxi` (L5129), an edge arrow's look-out (`lookAtMark`, L5317) and its ride home
//   (`rideHomeAfterPick`, L5359), a talker tag's look (`lookAtTalker`, L5340), and the lower rungs
//   of the frame's camera list (L9760-9847: Loco's follow, the momentum chase, free driving's
//   follow, the tutorial, the opening follow, the glide) with the Loco punch after it (L9864).
//   The rungs above those (the opening, the ending, the story's shots) stay in `Game.updateCamera`
//   and are handed in as `upper`, so the list is still one list in the web's order.
//
// No UIKit: the points are the view's points (the web's CSS px), and a pointer is an id. Traced by
// tools/pantrace.mjs against tools/pantrace (native/RocketRides/tools/pantrace).

/// A press has to smear this many px before it counts as a drag (camera.js PAN_SLOP).
let PAN_SLOP = 8.0
/// How far a finger may move and still be a tap: pick.js / farepointers.js TAP_SLOP, the same 8.
let TAP_SLOP = 8.0
/// Panning stops with a corner of the city centred (camera.js). The harbor's and the west edge's
/// reaches are 0 in the app's city (Game/WorldGrid.swift), so all four are the half spans.
let PAN_LIMIT_Z = HALF_SPAN_Z
let PAN_LIMIT_EAST = HALF_SPAN_X + 0 * 0.7     // HARBOR_REACH * 0.7
let PAN_LIMIT_WEST = HALF_SPAN_X + 0 * 0.5     // WEST_REACH * 0.5

/// game/camera.js `attachDragPan(controller, domElement, getAspect, isEnabled, onPan)`.
final class DragPan {
    let controller: CityCamera
    /// `domElement.clientHeight`: the frame's height in points.
    var clientHeight: () -> Double
    var aspect: () -> Double
    var isEnabled: () -> Bool
    /// Once per gesture, on the move that crosses the slop.
    var onPan: () -> Void
    private var drag: (x: Double, y: Double, moved: Double)?
    private var panned = false
    /// The web's `clearPanned` timeout: queued by a release that ended a drag, run by `settle()`.
    private var clearQueued = false

    init(controller: CityCamera, clientHeight: @escaping () -> Double, aspect: @escaping () -> Double,
         isEnabled: @escaping () -> Bool = { true }, onPan: @escaping () -> Void = {}) {
        self.controller = controller; self.clientHeight = clientHeight; self.aspect = aspect
        self.isEnabled = isEnabled; self.onPan = onPan
    }

    /// True if the gesture that just ended was a drag. It has to survive the lift's own tap (so a
    /// drag ending over a fare does not also pick it) and no longer: the web clears it on a
    /// `setTimeout(0)` after the release, because a drag left reported as live had every later tap
    /// on the tutorial bubble or a chip read as the tail of it. `settle()` is that timeout, run by
    /// whoever feeds the lift once its tap has been decided.
    func didPan() -> Bool { panned }
    func settle() {
        if clearQueued { clearQueued = false; panned = false }
    }

    func panBy(_ right: Double, _ up: Double) {
        // A finger on the map beats a pan already in flight.
        controller.cancelGlide()
        var t = controller.state.target
        t += CAM_RIGHT * right
        t += CAM_UP * up
        t.x = max(-PAN_LIMIT_WEST, min(PAN_LIMIT_EAST, t.x))
        t.z = max(-PAN_LIMIT_Z, min(PAN_LIMIT_Z, t.z))
        controller.state.target = t
        controller.update(aspect())
    }

    /// `pointerdown`. Single finger only: a second touch (`isPrimary` false) belongs to a pinch on
    /// the web, and a thumb already on the stick or a pedal makes a map finger a second touch.
    func down(primary: Bool, x: Double, y: Double) {
        if !primary { return }
        if !isEnabled() { return }
        // Frozen on touch, not only once it becomes a drag: a rider tapped mid-glide is picked on the
        // frame the player was looking at.
        controller.cancelGlide()
        clearQueued = false                                   // clearTimeout(clearPanned)
        drag = (x, y, 0)
        panned = false
    }

    /// `pointerup` / `pointercancel`, for any pointer (the web's `release` does not check which).
    func up() {
        drag = nil
        if panned { clearQueued = true }
    }

    /// `pointermove`.
    func move(primary: Bool, x: Double, y: Double) {
        guard var d = drag, primary else { return }
        let dx = x - d.x, dy = y - d.y
        d.moved += hypot(dx, dy)
        d.x = x; d.y = y
        drag = d
        if d.moved < PAN_SLOP { return }
        if !panned { onPan() }
        panned = true
        // World units per point: the frustum's height is exactly 2 * the drawn zoom. Swipe up pans
        // the camera up ("scroll to see more"), not the ground.
        let scale = (controller.viewZoom() * 2) / clientHeight()
        panBy(-dx * scale, dy * scale)
    }
}

/// main.js's camera glue round the player's hand (see the header).
final class MapCamera {
    /// main.js L5273: 1.5 s of a map left alone, and the camera rides home.
    static let CAMERA_RETURN_IDLE = 1.5
    /// L5338: how long a talker's look holds the camera while its tag is up.
    static let TIP_LOOK_MAX = 8.0

    let controller: CityCamera
    let pan: DragPan
    /// The taxi, for the rides home (tracked: it keeps driving through them).
    var taxi: () -> XZ
    /// main.js `flashTaxi()`, on the frame a ride home lands.
    var flashTaxi: () -> Void
    /// `tutorial?.releaseCamera()`.
    var releaseTutorial: () -> Void
    /// main.js `isNarrow()`: a phone held either way is (`isLandscapePhone`).
    var isNarrow: () -> Bool = { true }

    /// main.js `cameraTakenOver`.
    var takenOver = false
    private(set) var wasBoosting = false
    private(set) var locoPunched = false
    private(set) var cameraIdle = 0.0
    private(set) var fingersOnMap = 0
    private(set) var arrowLookOut = false
    private var tipLook: (stillUp: () -> Bool, left: Double)?
    /// pick.js's press: the primary finger that came down on the map, and where.
    private var press: (id: Int, x: Double, y: Double)?

    init(controller: CityCamera, clientHeight: @escaping () -> Double, aspect: @escaping () -> Double,
         taxi: @escaping () -> XZ, flashTaxi: @escaping () -> Void, releaseTutorial: @escaping () -> Void = {}) {
        self.controller = controller
        self.taxi = taxi; self.flashTaxi = flashTaxi; self.releaseTutorial = releaseTutorial
        pan = DragPan(controller: controller, clientHeight: clientHeight, aspect: aspect)
        // L2495: narrow, and not swipe-steering (Joystick mode is the stick, not the swipe).
        pan.isEnabled = { [unowned self] in self.isNarrow() }
        pan.onPan = { [unowned self] in self.releaseCameraToPlayer() }
    }

    /// L2483. A swipe during the tutorial takes the framing off it too; it keeps talking.
    func releaseCameraToPlayer() {
        takenOver = true
        releaseTutorial()
    }

    /// The run's reset (L8906-8911).
    func reset() {
        locoPunched = false
        takenOver = false
        wasBoosting = false
        cameraIdle = 0
        arrowLookOut = false
        tipLook = nil
    }

    // MARK: The canvas's listeners, in main.js's registration order: the drag pan (L2495), the
    // picker (L4909), the camera return (L5279).

    func fingerDown(id: Int, primary: Bool, x: Double, y: Double) {
        pan.down(primary: primary, x: x, y: y)
        press = primary ? (id, x, y) : nil                     // pick.js's window capture listener
        fingersOnMap += 1; cameraIdle = 0; tipLook = nil
    }

    /// The release's queued task (`setTimeout(() => { panned = false }, 0)`), once the lift is answered.
    func settle() { pan.settle() }

    func fingerMove(id: Int, primary: Bool, x: Double, y: Double) {
        pan.move(primary: primary, x: x, y: y)
        if fingersOnMap > 0 { cameraIdle = 0 }
    }

    /// `pointerup`. Answers whether the lift is a tap on the map (pick.js: the primary finger, not
    /// slid past TAP_SLOP, and the gesture was not a drag, `shouldIgnore`), which the caller picks.
    @discardableResult
    func fingerUp(id: Int, x: Double, y: Double, cancelled: Bool = false) -> Bool {
        pan.up()
        var tap = false
        if let from = press, from.id == id {
            press = nil
            tap = !cancelled && hypot(x - from.x, y - from.y) <= TAP_SLOP && !pan.didPan()
        } else if cancelled { press = nil }
        fingersOnMap = max(0, fingersOnMap - 1); cameraIdle = 0
        return tap
    }

    // MARK: The three camera shortcuts.

    /// L5129: back to the taxi, tracked, handing the framing back on landing, the car flashing on
    /// the frame the camera stops (a swipe mid-ride cancels both).
    func panToTaxi() {
        arrowLookOut = false
        print("[pan] panToTaxi")
        controller.chaseTo(taxi, { [unowned self] in
            self.takenOver = false
            print("[pan] home: the taxi flashes")
            self.flashTaxi()
        })
    }

    /// L5317: a tap on an off-screen fare's edge arrow rides the camera to the mark. It does not
    /// come back on its own; the pick after it does (`rideHomeAfterPick`).
    func lookAtMark(_ x: Double, _ z: Double) {
        releaseCameraToPlayer()
        controller.glideTo(x, z)
        arrowLookOut = true
    }

    /// L5340: a talker's "…" tag tapped at the screen edge. `chase` follows a talker that moves (the
    /// racer); the camera holds there while `stillUp`, up to TIP_LOOK_MAX. The caller checks
    /// `gameOver` and runs `then`.
    func lookAtTalker(_ at: XZ, chase: (() -> XZ)? = nil, stillUp: @escaping () -> Bool) -> Bool {
        if !isNarrow() { return false }
        releaseCameraToPlayer()
        if let chase { controller.chaseTo(chase, nil) } else { controller.glideTo(at.x, at.z) }
        tipLook = (stillUp, MapCamera.TIP_LOOK_MAX)
        return true
    }

    /// L5359: a rider just taken off the board after an arrow's look: a peek where the camera already
    /// is (its PEEK_HOLD beat on the rider), then the ride home, landing as `panToTaxi` does.
    func rideHomeAfterPick() {
        if !arrowLookOut { return }
        arrowLookOut = false
        if !isNarrow() { return }
        let t = controller.state.target
        controller.peekAt(t.x, t.z, taxi, { [unowned self] in
            self.takenOver = false
            self.flashTaxi()
        })
    }

    // MARK: The frame.

    /// What the lower rungs read of the frame (main.js L9760-9864).
    struct Frame {
        var taxiX = 0.0, taxiZ = 0.0, taxiYaw = 0.0, taxiV = 0.0
        /// `boostCruise()`, for `followAim`'s gain.
        var cruise = 20.0
        var boosting = false            // boost.isActive()
        var engaged = false             // boost.isEngaged()
        var heldSeconds = 0.0           // boost.heldSeconds()
        var carry = false               // traffic.taxi.drift?.phase === 'carry'
        var freeActive = false          // freeDrive.active()
        var crashed = false
        var gameOver = false
        /// `updateCameraReturn`'s other claims: an ending spot, the title holding, the opening or
        /// the tutorial holding the camera, the lock beat.
        var returnBlocked = false
        /// The punch's: an ending spot, the opening holding the camera.
        var punchBlocked = false
    }

    /// L5287 `updateCameraReturn`.
    private func updateCameraReturn(_ dt: Double, _ f: Frame) {
        if var look = tipLook {
            look.left -= dt
            tipLook = look.left <= 0 || !look.stillUp() ? nil : look
        }
        let waiting = takenOver && isNarrow() && fingersOnMap == 0 && tipLook == nil
            && !f.gameOver && !controller.isGliding && !f.returnBlocked
        if !waiting { cameraIdle = 0; return }
        cameraIdle += dt
        if cameraIdle < MapCamera.CAMERA_RETURN_IDLE { return }
        cameraIdle = 0
        panToTaxi()
    }

    /// The camera's priority list from `updateCameraReturn` down (L9758-9847), then the Loco punch
    /// (L9864). `upper` runs the rungs above Loco's follow and answers whether one claimed the
    /// frame; `tutorial` is the tutorial's rung (it frames and answers true when it holds).
    func frame(_ dt: Double, _ aspect: Double, _ f: Frame, upper: () -> Bool, tutorial: () -> Bool) {
        updateCameraReturn(dt, f)
        // On the press, not every frame of the hold: Loco hands the camera back.
        if f.boosting && !wasBoosting { takenOver = false }
        wasBoosting = f.boosting
        let momentum = f.engaged || f.carry
        let locoFollows = isNarrow()
        let freeFollows = f.freeActive && QUARTER_VIEW.follow != 0 && !f.crashed && !takenOver && !f.gameOver
        // main.js `followAim`.
        let aim = FollowAim(x: cos(f.taxiYaw), z: -sin(f.taxiYaw), gain: min(f.taxiV / f.cruise, 1), speed: f.taxiV)
        if upper() {
        } else if f.boosting && !f.gameOver && locoFollows {
            controller.followXZ(f.taxiX, f.taxiZ, dt, BOOST_FOLLOW_SMOOTHING, aspect, aim)
        } else if momentum && !takenOver && !f.gameOver && locoFollows {
            controller.followXZ(f.taxiX, f.taxiZ, dt, BOOST_FOLLOW_SMOOTHING, aspect, aim)
        } else if freeFollows {
            var lead = aim
            lead.gain = aim.gain * QUARTER_VIEW.lead
            controller.followXZ(f.taxiX, f.taxiZ, dt, START_FOLLOW_SMOOTHING, aspect, lead)
        } else if tutorial() {
        } else if !takenOver && !f.gameOver && isNarrow() {
            controller.followXZ(f.taxiX, f.taxiZ, dt, START_FOLLOW_SMOOTHING, aspect, aim)
        } else {
            controller.updateGlide(dt, aspect)
        }
        // The push-in while Loco is *held*; not in Joystick mode while free driving (`locozoom`).
        locoPunched = (f.boosting && f.heldSeconds >= LOCO_PUNCH_HOLD) || (locoPunched && f.engaged)
        let punchAllowed = isNarrow() && !f.gameOver && !f.punchBlocked && !f.freeActive
        controller.punchZoom(locoPunched && punchAllowed, dt, aspect)
    }
}

/// `-drag "x0,y0,x1,y1[,at[,dur]]"`, a stills and test aid with no web equivalent (the simulator
/// cannot be dragged from the command line): one finger down at (x0, y0) in the frame's points `at`
/// seconds of game time after the handover (default 1), drawn to (x1, y1) over `dur` seconds
/// (default 0.5) a move a frame, and lifted, through the same `MapCamera` listeners a real finger
/// feeds. Points rather than a delta because a launch argument starting with "-" reads as a key.
final class DragAid {
    let from: (x: Double, y: Double), to: (x: Double, y: Double), at: Double, dur: Double
    private var t = 0.0
    private var down = false
    private var done = false
    private static let ID = -7

    init?(_ arg: String?) {
        guard let v = arg?.split(separator: ",").compactMap({ Double($0.trimmingCharacters(in: .whitespaces)) }), v.count >= 4 else { return nil }
        from = (v[0], v[1]); to = (v[2], v[3])
        at = v.count > 4 ? v[4] : 1
        dur = v.count > 5 ? max(v[5], 1.0 / 60) : 0.5
    }

    /// One frame, before the camera's list (the web's events land between frames).
    func step(_ dt: Double, _ home: MapCamera) {
        if done { return }
        t += dt
        if t < at { return }
        if !down {
            down = true
            home.fingerDown(id: DragAid.ID, primary: true, x: from.x, y: from.y)
            print("[pan] -drag: down at \(from.x), \(from.y)")
            return
        }
        let k = min(1, (t - at) / dur)
        home.fingerMove(id: DragAid.ID, primary: true, x: from.x + (to.x - from.x) * k, y: from.y + (to.y - from.y) * k)
        if k >= 1 {
            done = true
            home.fingerUp(id: DragAid.ID, x: to.x, y: to.y)
            let c = home.controller.state.target
            print("[pan] -drag: up, panned \(home.pan.didPan()), taken \(home.takenOver), target \(c.x), \(c.z)")
            home.settle()
        }
    }
}
