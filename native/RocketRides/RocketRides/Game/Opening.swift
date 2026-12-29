import Foundation
import simd

// game/opening.js: the opening vignette (the garage door rolls up, the taxi creeps out over the
// kerb, turns right onto the lane and is handed to the traffic model) and the repair visit, which
// is the same film run backwards and then forwards again. Same names, constants and order as the web.

private let DOOR_ZOOM = 15.0
private let APPROACH_RATE = 2.4
private let RELEASE_RATE = 1.6
private let APPROACH_MAX = 1.9
private let RELEASE_MAX = 2.0
private let ZOOM_EPSILON = 1.0
private let SETTLE = 0.12
private let DOOR_TIME = 0.95
private let DOOR_CLOSE_TIME = 1.4
private let REVEAL = 0.35
let REVEAL_HOLD_MAX = 8.0
private let OPEN_ACCEL = 5.0
private let OPEN_BRAKE = 8.0
private let CREEP = 3.4
private let TURN_V = 4.6
private let MERGE_V = 8.5
private let MERGE_LATERAL = 2.6
private let MERGE_BEHIND = 9.0
private let MERGE_AHEAD = 4.0
private let HOLD_MAX = 5.0
private let DROP_FROM = -1.3
private let DROP_TO = 0.4
private let DROP_PITCH = 0.95
private let RISE_PITCH = 0.6
// The drawn taxi is not CAR_LEN long (TAXI_SCALE): park it by its drawn half-length.
private let NOSE_BEHIND = 0.25
// The nose is longer than that half-length (the bumper's 2.30, the ram bar's 2.55), so the car stands
// back by whatever `taxi.noseReach` needs to have NOSE_GAP clear of the shut door, up to the room there is.
private let NOSE_GAP = 0.12
private let SET_BACK_MAX = 0.45
/// How far short of the exit path's start a car reaching `noseReach` ahead of its middle has to stand.
func standBack(_ noseReach: Double) -> Double {
    min(SET_BACK_MAX, max(0, noseReach + NOSE_GAP - TAXI_TAILPIPE_BACK - NOSE_BEHIND))
}
private let CLEAR_OUT = 0.9
private func parkedX(_ site: GarageSite) -> Double { site.curtainX - TAXI_TAILPIPE_BACK - NOSE_BEHIND }
private func parkedInX(_ site: GarageSite) -> Double { site.bayX + TAXI_TAILPIPE_BACK + NOSE_BEHIND }
private let ENTRY_CAP = 5.2
private let ENTER_V = 4.6
private let IN_CREEP = CREEP
private let DOOR_CLEAR = 0.3
private let MOUNT_PITCH = 0.6
private let MOUNT_SETTLE = 0.4
private let DOOR_SHUT = 0.9
let REPAIR_GAP = 0.2
private let REPAIR = 2.4
/// ...and after the shop, where the player has just watched the work being done.
private let REPAIR_AFTER_SHOP = 1.5
/// The Shop button's shot (`ride`): how far up the door already is, and how far past the kerb the car starts
/// when there is another on the turn in.
private let RIDE_OPENED = 0.35
private let RIDE_OFF_ROAD = 0.9
/// The visit's numbers, for the clip that borrows them (game/repairclip.js; dead on the default path).
let VISIT = (ACCEL: OPEN_ACCEL, BRAKE: OPEN_BRAKE, CREEP: CREEP, TURN_V: TURN_V, MERGE_V: MERGE_V, ENTER_V: ENTER_V, IN_CREEP: IN_CREEP,
             DOOR_TIME: DOOR_TIME, DOOR_SHUT: DOOR_SHUT, DOOR_CLOSE_TIME: DOOR_CLOSE_TIME, REVEAL: REVEAL, REPAIR: REPAIR,
             DROP_FROM: DROP_FROM, DROP_TO: DROP_TO, DROP_PITCH: DROP_PITCH, RISE_PITCH: RISE_PITCH,
             MOUNT_PITCH: MOUNT_PITCH, MOUNT_SETTLE: MOUNT_SETTLE)

private func smoothstep(_ k: Double) -> Double { k <= 0 ? 0 : k >= 1 ? 1 : k * k * (3 - 2 * k) }

/// The way out: straight across the forecourt, then the fillet onto the near lane.
struct ExitPath {
    let run: Curve
    let fillet: Curve
    let total: Double
    func at(_ s: Double) -> XZ { s <= run.length ? run.at(s) : fillet.at(s - run.length) }
    func tangentAt(_ s: Double) -> XZ { s <= run.length ? run.tangentAt(s) : fillet.tangentAt(s - run.length) }
}
func exitPath(_ site: GarageSite) -> ExitPath {
    let run = lineCurve(XZ(x: parkedX(site), z: site.exitZ), XZ(x: site.kerbX, z: site.exitZ))
    let fillet = arcCurve(XZ(x: site.kerbX, z: site.exitZ + site.turnR), site.turnR, -Double.pi / 2, Double.pi / 2)
    return ExitPath(run: run, fillet: fillet, total: run.length + fillet.length)
}

/// A way in: the turn off the lane (`fillet`: a right off the near lane, or a left across the road
/// off the far one, an arc and a straight chained) and the run into the bay.
struct EntryPath {
    let side: String                    // "near" | "far"
    let signal: String                  // "right" | "left"
    let fillet: [Curve]                 // one curve, or the far side's arc + line (`chain`)
    let filletLength: Double
    let run: Curve
    let mouth: XZ
    let total: Double
    private func filletAt(_ s: Double) -> XZ {
        fillet.count == 1 || s <= fillet[0].length ? fillet[0].at(s) : fillet[1].at(s - fillet[0].length)
    }
    private func filletTangentAt(_ s: Double) -> XZ {
        fillet.count == 1 || s <= fillet[0].length ? fillet[0].tangentAt(s) : fillet[1].tangentAt(s - fillet[0].length)
    }
    func at(_ s: Double) -> XZ { s <= filletLength ? filletAt(s) : run.at(s - filletLength) }
    func tangentAt(_ s: Double) -> XZ { s <= filletLength ? filletTangentAt(s) : run.tangentAt(s - filletLength) }
}
func entryPath(_ site: GarageSite, _ side: String = "near") -> EntryPath? {
    var fillet: [Curve]
    if side == "far" {
        guard let far = site.far else { return nil }
        let arc = arcCurve(XZ(x: far.x - far.leftR, z: site.exitZ + far.leftR), far.leftR, 0, -Double.pi / 2)
        fillet = [arc, lineCurve(arc.at(arc.length), XZ(x: site.kerbX, z: site.exitZ))]
    } else {
        fillet = [arcCurve(XZ(x: site.kerbX, z: site.exitZ - site.turnR), site.turnR, 0, Double.pi / 2)]
    }
    let run = lineCurve(XZ(x: site.kerbX, z: site.exitZ), XZ(x: parkedInX(site), z: site.exitZ))
    let filletLength = fillet.count == 1 ? fillet[0].length : fillet[0].length + fillet[1].length
    return EntryPath(side: side, signal: side == "far" ? "left" : "right", fillet: fillet, filletLength: filletLength,
                     run: run, mouth: fillet[0].at(0), total: filletLength + run.length)
}

final class Opening {
    struct Visit {
        var onRepair: () -> Void = {}
        /// `(resume)`, or nil for no shop. Fires with the door down to its gap: the player goes inside
        /// (Game/GarageRoom.swift), and `resume(worked)` plays the rest, with the sparks if there was work.
        var onShop: ((@escaping (Bool) -> Void) -> Void)? = nil
        var onRelease: () -> Void = {}
        var onDone: () -> Void = {}
        /// The door stays down while this is true: the next shift's strips are read over it.
        var holdDoor: () -> Bool = { false }
    }
    struct NearIn { var side: String; var s: Double; var dist: Double; var kerb: Double }

    let site: GarageSite
    /// city/garage.js `setDoor`: how far the curtain is up, 0 (shut) to 1 (gone).
    let setDoor: (Double) -> Void
    let taxi: Car
    let cars: () -> [Car]
    let controller: CityCamera
    let aspect: () -> Double
    let playZoom: Double
    let restFraming: () -> XZ
    let isBlocked: () -> Bool
    let onDrop: () -> Void
    let onClear: () -> Void
    /// game/repairfx.js: the sparks and the wrench behind the shut door.
    let workshop: (start: () -> Void, stop: () -> Void)?
    let holdReveal: () -> Bool
    /// geometry/ghostoutline.js `setGhostOutlines(taxiGroup, on)`: the taxi's seen-through outline,
    /// off while it is inside the garage.
    let setGhostOutlines: (Bool) -> Void
    private let PAVEMENT_Y: Double

    private let path: ExitPath
    private let merge: XZ
    private let inPaths: (near: EntryPath, far: EntryPath?)
    private var inPath: EntryPath
    private var doorHoldS: Double
    private(set) var mode = "opening"
    private var phaseName = "wait"
    private(set) var clock = 0.0
    private var held = 0.0
    private(set) var s = 0.0
    private var dropped = false
    private var landed = false
    private var cleared = false
    private(set) var closing = 0.0
    private var doorFrom = 0.0
    private var released = false
    private(set) var sIn = 0.0
    private(set) var opened = 0.0
    private(set) var beckoned = 0.0
    private var beckonWant = false
    private var doorShown = -1.0
    private var mounted = false
    private var climbed = false
    private var repaired = false
    private var visit: Visit? = nil
    /// The Shop button's shot: what to call as the car goes in, once (`ride`).
    private var rideIn: (() -> Void)? = nil
    private var riding = false
    private let doorAim: XZ
    private let holdAt: Double

    private func holdFor(_ p: EntryPath) -> Double { p.filletLength + (site.kerbX - (site.curtainX + TAXI_TAILPIPE_BACK + DOOR_CLEAR)) }

    init(site: GarageSite, setDoor: @escaping (Double) -> Void, taxi: Car, cars: @escaping () -> [Car], controller: CityCamera,
         aspect: @escaping () -> Double, playZoom: Double, restFraming: @escaping () -> XZ,
         isBlocked: @escaping () -> Bool = { false }, onDrop: @escaping () -> Void = {}, onClear: @escaping () -> Void = {},
         workshop: (start: () -> Void, stop: () -> Void)? = nil, holdReveal: @escaping () -> Bool = { false },
         setGhostOutlines: @escaping (Bool) -> Void = { _ in }, pavementY: Double = OpeningData.shared.PAVEMENT_Y) {
        self.site = site; self.setDoor = setDoor; self.taxi = taxi; self.cars = cars; self.controller = controller
        self.aspect = aspect; self.playZoom = playZoom; self.restFraming = restFraming; self.isBlocked = isBlocked
        self.onDrop = onDrop; self.onClear = onClear; self.workshop = workshop; self.holdReveal = holdReveal
        self.setGhostOutlines = setGhostOutlines; PAVEMENT_Y = pavementY
        path = exitPath(site)
        merge = path.at(path.total)
        inPaths = (entryPath(site)!, entryPath(site, "far"))
        inPath = inPaths.near
        doorHoldS = 0
        s = -standBack(taxi.noseReach)
        let parked = path.at(s)
        let startTangent = path.tangentAt(0)
        doorAim = aimAtHeight(site.focus.x, site.focus.y, site.focus.z)
        holdAt = path.run.length + DROP_FROM
        doorHoldS = holdFor(inPath)
        // Park it in the bay, nose behind the shut door, standing on the bay's floor.
        stageCar(taxi, parked.x, parked.z, atan2(-startTangent.z, startTangent.x))
        taxi.kerbLift = PAVEMENT_Y
        setDoor(0)
        setGhostOutlines(false)
    }

    private func arrived(_ aim: XZ, _ zoom: Double) -> Bool {
        abs(controller.state.zoom - zoom) < ZOOM_EPSILON
            && hypot(controller.state.target.x - aim.x, controller.state.target.z - aim.z) < 1.5
    }
    private func mergeClear() -> Bool {
        !cars().contains { car in
            car !== taxi && !car.crashed && !car.staged && abs(car.x - merge.x) < MERGE_LATERAL
                && car.z > merge.z - MERGE_BEHIND && car.z < merge.z + MERGE_AHEAD
        }
    }
    /// Nothing on the near lane where a taxi put down at the mouth would be on top of it, or it on the taxi.
    private func mouthClear() -> Bool {
        !cars().contains { car in
            car !== taxi && !car.crashed && !car.staged && abs(car.x - merge.x) < MERGE_LATERAL
                && car.z > inPaths.near.mouth.z - MERGE_BEHIND && car.z < merge.z + MERGE_AHEAD
        }
    }
    private func handOff() {
        if released { return }
        let v = taxi.v
        released = releaseCar(taxi, site.merge.d, site.merge.i, site.merge.j, site.merge.back)
        if released { taxi.v = v }
        if released && mode == "visit" { visit!.onRelease() }
    }
    private func place(_ p: XZ, _ t: XZ, _ dt: Double) {
        taxi.x = p.x
        taxi.z = p.z
        taxi.yaw = atan2(-t.z, t.x)
        taxi.travelled += taxi.v * dt
        taxi.speedFactor = taxi.v / SPEED
    }
    private func drive(_ target: Double, _ dt: Double) {
        taxi.v = target < taxi.v ? max(target, taxi.v - OPEN_BRAKE * dt) : min(target, taxi.v + OPEN_ACCEL * dt)
    }
    /// The way in. Waits short of the door while it is still coming up.
    private func rollIn(_ dt: Double) -> Bool {
        let stopAt = opened < 1 ? doorHoldS : inPath.total
        let room = max(0, stopAt - sIn)
        let cruise = sIn < inPath.filletLength ? ENTER_V : IN_CREEP
        drive(min(cruise, (2 * OPEN_BRAKE * room).squareRoot()), dt)
        sIn = min(sIn + taxi.v * dt, stopAt)
        place(inPath.at(sIn), inPath.tangentAt(sIn), dt)
        taxi.stageSignal = sIn < inPath.filletLength ? inPath.signal : nil
        let drop = smoothstep((taxi.x - (site.kerbX + DROP_FROM)) / (DROP_TO - DROP_FROM))
        taxi.kerbLift = PAVEMENT_Y * (1 - drop)
        if !mounted && drop < 1 {
            mounted = true
            taxi.pitchV += MOUNT_PITCH
        }
        if !climbed && drop <= 0 {
            climbed = true
            taxi.pitchV -= MOUNT_SETTLE
        }
        let parkedIn = sIn >= inPath.total - 1e-6 && taxi.v < 0.05
        if parkedIn { taxi.stageLampsOff = true }
        return parkedIn
    }
    /// Behind the shut door, facing out, with its nose just clear of it.
    private func standBehindDoor() {
        s = -standBack(taxi.noseReach)
        let p = path.at(s)
        taxi.x = p.x
        taxi.z = p.z
    }
    /// Behind the shut door: the car is turned round to face out, and mended.
    private func repair() {
        if repaired { return }
        repaired = true
        let t = path.tangentAt(0)
        standBehindDoor()
        taxi.yaw = atan2(-t.z, t.x)
        taxi.prevSteerYaw = taxi.yaw
        taxi.v = 0
        taxi.prevV = 0
        taxi.pitch = 0
        taxi.pitchV = 0
        taxi.kerbLift = PAVEMENT_Y
        taxi.stageSignal = nil
        taxi.stageLampsOff = false
        visit!.onRepair()
    }
    private func roll(_ dt: Double) -> Bool {
        // Hold short of the kerb for a gap in the lane, but never for longer than HOLD_MAX.
        let blocked = s > holdAt - 3.4 && s <= holdAt && !mergeClear() && held < HOLD_MAX
        if blocked { held += dt }
        let target = blocked ? 0 : s < path.run.length ? CREEP : s < path.total - 0.4 ? TURN_V : MERGE_V
        let rate = target < taxi.v ? OPEN_BRAKE : OPEN_ACCEL
        taxi.v = target < taxi.v ? max(target, taxi.v - rate * dt) : min(target, taxi.v + rate * dt)
        s += taxi.v * dt
        if blocked { s = min(s, holdAt) }
        s = min(s, path.total)
        let p = path.at(s)
        let t = path.tangentAt(s)
        taxi.x = p.x
        taxi.z = p.z
        taxi.yaw = atan2(-t.z, t.x)
        taxi.travelled += taxi.v * dt
        taxi.speedFactor = taxi.v / SPEED
        if !cleared && p.x + TAXI_TAILPIPE_BACK > site.curtainX + CLEAR_OUT {
            cleared = true
            onClear()
        }
        let drop = smoothstep((taxi.x - (site.kerbX + DROP_FROM)) / (DROP_TO - DROP_FROM))
        taxi.kerbLift = PAVEMENT_Y * (1 - drop)
        if !dropped && drop > 0 {
            dropped = true
            taxi.pitchV -= DROP_PITCH
        }
        if !landed && drop >= 1 {
            landed = true
            taxi.pitchV += RISE_PITCH
            onDrop()
        }
        if s > path.run.length {
            closing = min(1, closing + dt / DOOR_CLOSE_TIME)
            setDoor(1 - closing)
        }
        return s >= path.total
    }

    func update(_ dt: Double) {
        if phaseName == "done" {
            // Between visits the door answers `beckon`.
            beckoned = max(0, min(1, beckoned + (beckonWant ? dt : -dt) / DOOR_TIME))
            let show = 1 - (1 - beckoned) * (1 - beckoned)
            if show != doorShown {
                setDoor(show)
                doorShown = show
            }
            return
        }
        doorShown = -1
        if phaseName == "wait" {
            if isBlocked() { return }
            phaseName = "approach"
            clock = 0
        }
        clock += dt
        if phaseName == "approach" && (clock >= APPROACH_MAX || arrived(doorAim, DOOR_ZOOM)) {
            phaseName = "settle"
            clock = 0
        }
        if phaseName == "settle" && clock >= SETTLE {
            phaseName = "door"
            clock = 0
        }
        if phaseName == "enter" {
            opened = min(1, opened + dt / DOOR_TIME)
            setDoor(1 - (1 - opened) * (1 - opened))
            if rollIn(dt) {
                phaseName = "shut"
                clock = 0
            }
        }
        if phaseName == "shut" {
            let k = min(1, clock / (DOOR_SHUT * (1 - REPAIR_GAP)))
            setDoor(1 - k * (1 - REPAIR_GAP))
            if k >= 1 {
                repair()
                clock = 0
                if let onShop = visit?.onShop {
                    // Inside. The phase holds, and the caller stops stepping the game, until it is let go.
                    phaseName = "shop"
                    onShop { [weak self] worked in
                        guard let self, self.phaseName == "shop" else { return }
                        self.phaseName = "repair"
                        // It may have come out with a longer nose than it went in with.
                        self.standBehindDoor()
                        // Nothing bought, nothing to weld: straight to the door.
                        self.clock = worked ? REPAIR - REPAIR_AFTER_SHOP : REPAIR
                        if worked { self.workshop?.start() }
                        // The camera was left mid-ease on the door when the screen went black.
                        self.controller.focusOn(self.doorAim.x, self.doorAim.z, DOOR_ZOOM, 999, self.aspect())
                    }
                } else {
                    workshop?.start()
                    phaseName = "repair"
                }
            }
        }
        if phaseName == "repair" && clock >= REPAIR && !(visit?.holdDoor() ?? false) {
            workshop?.stop()
            doorFrom = REPAIR_GAP
            phaseName = "door"
            clock = 0
        }
        if phaseName == "door" {
            let k = min(1, clock / (DOOR_TIME * (1 - doorFrom)))
            setDoor(doorFrom + (1 - doorFrom) * (1 - (1 - k) * (1 - k)))
            if k >= 1 {
                phaseName = "reveal"
                clock = 0
            }
        }
        if phaseName == "reveal" && clock >= REVEAL && !(mode == "opening" && holdReveal() && clock < REVEAL_HOLD_MAX) {
            phaseName = "roll"
            clock = 0
            taxi.stageSignal = "right"
        }
        if phaseName == "roll" && roll(dt) {
            handOff()
            phaseName = "release"
            clock = 0
        }
        if phaseName == "release" && closing < 1 {
            closing = min(1, closing + dt / DOOR_CLOSE_TIME)
            setDoor(1 - closing)
        }
        if phaseName == "release" && (clock >= RELEASE_MAX || arrived(restFraming(), playZoom)) {
            finish()
        }
        // Half way through the door. It keeps rolling under the fade, so the last thing seen is its tail going in.
        if rideIn != nil && taxi.x < site.curtainX { cutIn() }
    }

    func holdsCamera() -> Bool { phaseName != "wait" && phaseName != "done" }
    func frameCamera(_ dt: Double) {
        if !holdsCamera() { return }
        if phaseName == "release" {
            let rest = restFraming()
            controller.focusOn(rest.x, rest.z, playZoom, dt, aspect(), RELEASE_RATE)
            return
        }
        if phaseName == "roll" {
            let out = smoothstep((s - path.run.length * 0.5) / (path.total - path.run.length * 0.5))
            let aim = aimAtHeight(taxi.x, 1, taxi.z)
            // THREE.MathUtils.lerp(x, y, t) = (1 - t) * x + t * y
            let t = out * 0.55
            controller.focusOn(aim.x, aim.z, (1 - t) * DOOR_ZOOM + t * playZoom, dt, aspect(), APPROACH_RATE)
            return
        }
        controller.focusOn(doorAim.x, doorAim.z, DOOR_ZOOM, dt, aspect(), APPROACH_RATE)
    }
    private func finish() {
        if phaseName == "done" { return }
        if mode == "visit" { repair() }
        workshop?.stop()
        doorFrom = 0
        rideIn = nil
        riding = false
        phaseName = "done"
        handOff()
        closing = 1
        if !released { taxi.staged = false }
        setDoor(0)
        taxi.stageSignal = nil
        setGhostOutlines(true)
        if mode == "visit" { visit!.onDone() }
    }
    /// A repair visit: take the taxi `s0` along the `side` way in, off the lane. False if a film is
    /// already running.
    @discardableResult func enter(_ s0: Double, onRepair: @escaping () -> Void = {},
                                  onShop: ((@escaping (Bool) -> Void) -> Void)? = nil, onRelease: @escaping () -> Void = {},
                                  onDone: @escaping () -> Void = {}, holdDoor: @escaping () -> Bool = { false },
                                  side: String = "near") -> Bool {
        if phaseName != "done" { return false }
        inPath = (side == "far" ? inPaths.far : inPaths.near) ?? inPaths.near
        doorHoldS = holdFor(inPath)
        mode = "visit"
        visit = Visit(onRepair: onRepair, onShop: onShop, onRelease: onRelease, onDone: onDone, holdDoor: holdDoor)
        phaseName = "enter"
        clock = 0
        sIn = min(max(0, s0), max(inPath.filletLength, doorHoldS))
        opened = beckoned
        beckoned = 0
        beckonWant = false
        mounted = false
        climbed = false
        repaired = false
        s = 0
        held = 0
        dropped = false
        landed = false
        cleared = false
        closing = 0
        doorFrom = 0
        released = false
        let v = min(taxi.v, ENTRY_CAP)
        let p = inPath.at(sIn)
        let t = inPath.tangentAt(sIn)
        stageCar(taxi, p.x, p.z, atan2(-t.z, t.x))
        taxi.v = v
        taxi.prevV = v
        taxi.kerbLift = 0
        taxi.stageSignal = inPath.signal
        setGhostOutlines(false)
        return true
    }
    /// Land the film at its end with no camera move (shot mode, and `skip`).
    func settle() {
        if phaseName == "done" { return }
        s = path.total
        taxi.kerbLift = 0
        taxi.v = MERGE_V
        finish()
    }
    /// The tap that skips the vignette (main.js `skipVignette`, under the wipe).
    func skip() {
        // Nor from inside the shop, which has a door of its own.
        if phaseName == "done" || phaseName == "shop" { return }
        settle()
        let rest = restFraming()
        controller.focusOn(rest.x, rest.z, playZoom, 999, aspect())
    }
    /// Play again: the camera starts on the door instead of travelling to it.
    func cutToDoor() { controller.focusOn(doorAim.x, doorAim.z, DOOR_ZOOM, 999, aspect()) }
    /// The ground point the approach lands on: the door, aimed at its own height.
    func doorAt() -> XZ { doorAim }
    /// The run's own opening is still playing. A repair visit is not this: see `visiting`.
    func running() -> Bool { mode == "opening" && phaseName != "done" }
    /// A repair visit is in progress, from the turn in off the lane to the camera handed back.
    func visiting() -> Bool { mode == "visit" && phaseName != "done" }
    /// The off-duty Shop button's shot, on a visit just begun with `enter`: a jump cut to the taxi turning in
    /// off the road and driving through the door, and `onIn` as it goes, for the cut to black that ends in
    /// `goInside` (Game/ShiftDone.swift `jumpToShop`).
    func ride(_ onIn: @escaping () -> Void) {
        if phaseName != "enter" { return }
        rideIn = onIn
        riding = true
        // It comes from anywhere on the map, at any speed, standing still included.
        sIn = mouthClear() ? 0 : inPath.filletLength + RIDE_OFF_ROAD
        taxi.v = sIn > 0 ? IN_CREEP : ENTER_V
        taxi.prevV = taxi.v
        opened = RIDE_OPENED
        controller.focusOn(doorAim.x, doorAim.z, DOOR_ZOOM, 999, aspect())
        update(0)
        // A cut, so the steering must not read it as a turn.
        taxi.prevSteerYaw = taxi.yaw
    }
    /// A tap on that shot goes straight inside. False when it is not playing.
    @discardableResult func cutIn() -> Bool {
        if !riding { return false }
        let go = rideIn
        rideIn = nil
        go?()
        return true
    }
    /// A visit just begun with `enter`, cut to the shop: what is left of the drive in and the door coming down are
    /// skipped, and everything from the shut door on is the visit's own. For the off-duty Shop button,
    /// behind its cut to black (Game/ShiftDone.swift `jumpToShop`).
    func goInside() {
        if phaseName != "enter" && !(riding && phaseName == "shut") { return }
        rideIn = nil
        riding = false
        sIn = inPath.total
        opened = 1
        mounted = true
        climbed = true
        phaseName = "shut"
        clock = DOOR_SHUT
        controller.focusOn(doorAim.x, doorAim.z, DOOR_ZOOM, 999, aspect())
        update(0)
    }
    func phase() -> String { phaseName }
    /// Raise the door for a damaged free taxi on its way in, or let it fall (between visits only).
    func beckon(_ want: Bool) { beckonWant = want }
    /// The nearest point on either way in to (x, z), up to where a car waits for the door.
    func nearIn(_ x: Double, _ z: Double) -> NearIn? {
        var best: NearIn? = nil
        for p in [inPaths.near, inPaths.far] {
            guard let p else { continue }
            let end = holdFor(p)
            var s2 = 0.0
            while s2 <= end {
                let q = p.at(s2)
                let dist = hypot(q.x - x, q.z - z)
                if best == nil || dist < best!.dist { best = NearIn(side: p.side, s: s2, dist: dist, kerb: p.filletLength) }
                s2 += 0.2
            }
        }
        return best
    }
    /// Where a visit takes the car off the lane: game/depotrun.js catches the taxi here.
    var mouth: XZ { inPaths.near.mouth }
}
