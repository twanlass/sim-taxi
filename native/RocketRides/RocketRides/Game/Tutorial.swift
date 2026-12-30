import Foundation

// game/tutorial.js: the first-run lesson. The camera is carried to the first rider, the city dims to
// a pool on them, and they hail the cab ("Hey! Taxi!"); once a fare has been delivered, a tip over
// the Loco pedal says to hold it. Runs once per page load, and only with tips on.
//
// The bubble (Speech.swift), the spotlight's CSS and the camera are other people's; this is the
// steps and what each asks of them.

/// What the tutorial asks of the camera controller (game/camera.js).
protocol TutorialCamera: AnyObject {
    var targetXZ: (x: Double, z: Double) { get }
    func glideTo(_ x: Double, _ z: Double)
    func isGliding() -> Bool
    func followXZ(_ x: Double, _ z: Double, _ dt: Double, _ rate: Double, _ aspect: Double)
    func updateGlide(_ dt: Double, _ aspect: Double) -> Bool
}

final class Tutorial {
    // The taxi's own beat ("Let's pick up some rides…") is cut: the lesson opens on the rider.
    static let TAXI_BEAT = false
    static let LINES = (
        taxi: "Let's pick up some {rides} and earn some {cash}.",
        // The rider hailing the cab, in their own voice. Cut to "Hey! Taxi!" (Tyler, 2026-11-24).
        rider: "Hey! {Taxi!}",
        // Every showing says this, a repeat included.
        boost: "{Hold} to floor it"
    )
    static let TITLE = "Tip"
    static let RIDER_TITLE = "Rider"
    // World height the bubble's pointer aims at: over the rider's crystal, and over the taxi's roof.
    static let RIDER_TIP_Y = 8.0
    // With no room over the marker the rider's perched card stands beside them and points here: the
    // figure's shoulders, under the floating pie.
    static let RIDER_SIDE_Y = 1.6
    static let TAXI_TIP_Y = 2.8
    static let OPENING_HOLD = 0.25
    static let HANDOFF = 0.35
    // Seconds after the first drop-off before the boost hint, how long it stays once typed, how
    // many times it shows, and the gap before a repeat.
    static let BOOST_HINT_DELAY = 2.0
    static let BOOST_HINT_LINGER = 6.0
    static let BOOST_HINT_SHOWS = 3
    static let BOOST_HINT_REPEAT_GAP = 10.0
    static let LOCO_HINT_HOLD = 0.75
    static let COACH_FOLLOW = 2.0
    /// The pool of light on the rider: clear to this many world units, dark by this many.
    static let POOL_CLEAR = 6.0
    static let POOL_EDGE = 17.0
    static let CAMERA_STEPS: Set<String> = ["wait", "taxi", "toRider", "rider", "restore"]
    static let GATED_STEPS: Set<String> = ["wait", "taxi", "toRider", "rider"]

    struct Hooks {
        var aspect: () -> Double
        var isNarrow: () -> Bool
        var taxi: () -> (x: Double, z: Double)
        /// World point to screen px.
        var project: (Double, Double, Double) -> (x: Double, y: Double)
        var pixelsPerUnit: () -> Double
        /// The first rider waiting, as the world point they stand at; nil while the board is empty.
        var waitingFareLocation: () -> (x: Double, z: Double)?
        var isDispatched: () -> Bool
        var hasDelivered: () -> Bool = { false }
        var boostHeld: () -> Bool = { false }
        var isOver: () -> Bool = { false }
        var isBlocked: () -> Bool = { false }
        var isQuiet: () -> Bool = { false }
        var shouldIgnoreTap: () -> Bool = { false }
        /// True while the lesson holds the run (main.js freezes the fare clocks); false reveals the HUD.
        var onRunning: (Bool) -> Void = { _ in }
    }

    /// `#spotlight`'s CSS variables, as the web writes them (`toFixed(0)` px).
    struct Spotlight: Equatable { var sx = "", sy = "", r0 = "", r1 = "" }
    /// Where the bubble's pointer should touch this frame.
    enum Anchor: Equatable { case none, taxi, rider, boostPedal }

    struct State { var step = "wait" }
    private(set) var state = State()
    /// `body.coach-open`, `body.spotlight-on`, `body.coach-boost`.
    private(set) var coachOpen = false
    private(set) var spotlightOn = false
    private(set) var coachBoost = false
    private(set) var spotlight = Spotlight()
    private(set) var anchor = Anchor.none

    private let controller: TutorialCamera
    private let bubble: SpeechBubble
    private let h: Hooks
    private var boostWait = 0.0
    private var linger = 0.0
    private var boostShows = 0
    private var wait = 0.0
    private var panned = false
    private var cameraReleased = false
    private let home: (x: Double, z: Double)
    private var spotAt: (x: Double, z: Double)? = nil

    /// `createTutorial`. The bubble's `onDismiss` must call `dismiss()`; a tap anywhere calls `tap()`.
    init(controller: TutorialCamera, bubble: SpeechBubble, hooks: Hooks) {
        self.controller = controller
        self.bubble = bubble
        h = hooks
        home = controller.targetXZ
        coachOpen = true
        h.onRunning(true)
        wait = Tutorial.OPENING_HOLD
    }

    /// A perched card's lower aim point (the rider's shoulders), for standing beside them.
    func besidePoint() -> (x: Double, y: Double)? {
        anchor == .rider ? spotAt.map { h.project($0.x, Tutorial.RIDER_SIDE_Y, $0.z) } : nil
    }

    /// The pointer's screen point for the current anchor (the boost pedal's is the HUD's own).
    func anchorPoint() -> (x: Double, y: Double)? {
        switch anchor {
        case .taxi: let t = h.taxi(); return h.project(t.x, Tutorial.TAXI_TIP_Y, t.z)
        case .rider: return spotAt.map { h.project($0.x, Tutorial.RIDER_TIP_Y, $0.z) }
        default: return nil
        }
    }

    private func updateSpotlight() {
        let world = spotAt ?? h.taxi()
        let p = h.project(world.x, 1.4, world.z)
        let px = h.pixelsPerUnit()
        spotlight = Spotlight(sx: "\(JS.toFixed(p.x, 0))px", sy: "\(JS.toFixed(p.y, 0))px",
                              r0: "\(JS.toFixed(Tutorial.POOL_CLEAR * px, 0))px", r1: "\(JS.toFixed(Tutorial.POOL_EDGE * px, 0))px")
    }

    private func end() {
        if state.step == "done" { return }
        state.step = "done"
        bubble.hide()
        coachOpen = false; spotlightOn = false; coachBoost = false
        h.onRunning(false)
    }

    /// The bubble was tapped away.
    func dismiss() {
        if state.step == "taxi" {
            bubble.hide()
            state.step = "toRider"
            wait = Tutorial.HANDOFF
            return
        }
        if state.step == "rider" { finish(); return }
    }

    private func finish() {
        if !Tutorial.GATED_STEPS.contains(state.step) { return }
        bubble.hide()
        coachOpen = false; spotlightOn = false
        h.onRunning(false)
        boostWait = Tutorial.BOOST_HINT_DELAY
        // On a wide screen the camera goes home; a phone in portrait follows the taxi anyway.
        if !h.isNarrow() && !cameraReleased {
            state.step = "restore"
            controller.glideTo(home.x, home.z)
            return
        }
        state.step = "toBoost"
    }

    private func showBoostHint() {
        state.step = "boost"
        linger = Tutorial.BOOST_HINT_LINGER
        boostShows += 1
        coachBoost = true
        anchor = .boostPedal
        bubble.show(Tutorial.TITLE, Tutorial.LINES.boost, tag: false)
    }

    private func retireBoostHint() {
        bubble.hide()
        coachBoost = false
        if boostShows >= Tutorial.BOOST_HINT_SHOWS { end(); return }
        state.step = "toBoost"
        boostWait = Tutorial.BOOST_HINT_REPEAT_GAP
    }

    /// A tap anywhere (the web's `click` on window).
    func tap() {
        if state.step == "done" { return }
        if !h.shouldIgnoreTap() && !h.isBlocked() { bubble.tap() }
    }

    private func openOnTaxi() {
        state.step = "taxi"
        updateSpotlight()
        spotlightOn = true
        anchor = .taxi
        bubble.show(Tutorial.TITLE, Tutorial.LINES.taxi, tag: true)
    }
    private func openOnRider() { state.step = "toRider"; wait = 0 }

    func update(_ dt: Double) {
        if state.step == "done" { return }
        if h.isOver() { end(); return }
        if h.isBlocked() { return }
        bubble.update(dt)
        updateSpotlight()

        // Sending the taxi for the rider ends the lesson, whichever step it was on.
        if Tutorial.GATED_STEPS.contains(state.step) && h.isDispatched() { finish(); return }

        if state.step == "wait" {
            wait -= dt
            if wait <= 0 { if Tutorial.TAXI_BEAT { openOnTaxi() } else { openOnRider() } }
            return
        }
        if state.step == "toRider" {
            if wait > 0 { wait -= dt; return }
            if !panned {
                guard let at = h.waitingFareLocation() else { return }
                controller.glideTo(at.x, at.z)
                spotAt = at
                updateSpotlight()
                spotlightOn = true
                panned = true
                return
            }
            if !controller.isGliding() {
                state.step = "rider"
                anchor = .rider
                // Stood on the rider, untitled, rather than docked with a "…" tag on them (Tyler,
                // 2026-12-22: "put the actual speech bubble on the marker"). Web `?hailbubble=classic`.
                bubble.perch(true)
                bubble.show("", Tutorial.LINES.rider, tag: true)
            }
            return
        }
        if state.step == "restore" && !controller.isGliding() { state.step = "toBoost" }

        if boostWait > 0 && h.hasDelivered() && (state.step == "restore" || state.step == "toBoost") { boostWait -= dt }

        // Something else has the screen: the hint waits, and a showing that was cut off is not counted.
        if h.isQuiet() && (state.step == "toBoost" || state.step == "boost") {
            if state.step == "boost" {
                bubble.hide()
                coachBoost = false
                boostShows -= 1
                state.step = "toBoost"
            }
            boostWait = max(boostWait, Tutorial.BOOST_HINT_REPEAT_GAP)
            return
        }
        if state.step == "toBoost" {
            if h.boostHeld() { end(); return }
            if boostWait > 0 || !h.hasDelivered() { return }
            showBoostHint()
            return
        }
        if state.step == "boost" {
            if h.boostHeld() { end(); return }
            if !bubble.isTyping() {
                linger -= dt
                if linger <= 0 { retireBoostHint() }
            }
        }
    }

    /// Frame this step. Called from the camera's priority list rather than from `update`, so a
    /// wreck or a Loco Mode chase outranks the tutorial's framing instead of fighting it.
    func frameCamera(_ dt: Double) -> Bool {
        if state.step == "wait" || state.step == "taxi" {
            let t = h.taxi()
            controller.followXZ(t.x, t.z, dt, Tutorial.COACH_FOLLOW, h.aspect())
            return true
        }
        return controller.updateGlide(dt, h.aspect())
    }

    func holdsCamera() -> Bool { Tutorial.CAMERA_STEPS.contains(state.step) && !cameraReleased }
    /// The player has taken the framing over (a swipe). Give up the camera but keep talking.
    func releaseCamera() { cameraReleased = true }
    /// Not a new player: no "Hey! Taxi!", no held clocks. The Loco beat still comes if it is owed.
    func skipRider() {
        guard Tutorial.GATED_STEPS.contains(state.step) else { return }
        // The camera has not gone anywhere, so `finish` has no framing to put back.
        cameraReleased = true
        finish()
    }
    /// Tips switched off mid-run: take whatever is up down, for good.
    func stop() { end() }
}

/// game/hail.js: "Hey! Taxi!" from the nearest rider on the kerb as a run's first shift gets going, on the
/// runs that skip the tutorial's own (Tyler, 2026-12-30: "Always show it"). Only the bubble: the clock runs
/// and the camera stays put. The UI draws it on the tutorial's channel, which is silent by then.
final class Hail {
    /// How long it stands, its typing (the UI's, about half a second) included.
    static let STAND = 4.0
    /// Moves each time it goes up.
    private(set) var serial = 0
    private(set) var fare: Fare?
    private var due = false
    private var left = 0.0

    /// The next live step with a rider on the kerb says it.
    func callOut() { due = true }
    func reset() { due = false; fare = nil }
    /// `held`: the shift's strips are still being read.
    func update(_ dt: Double, taxi: (x: Double, z: Double), fares: [Fare], held: Bool, over: Bool) {
        if over { reset(); return }
        if due && !held {
            let near = fares.filter { $0.stage == "waiting" }.min { a, b in
                let p = kerbFor(a), q = kerbFor(b)
                return hypot(p.x - taxi.x, p.z - taxi.z) < hypot(q.x - taxi.x, q.z - taxi.z)
            }
            guard let near else { return }
            due = false
            fare = near
            serial += 1
            left = Hail.STAND
        }
        guard let f = fare else { return }
        left -= dt
        // Answered: they are on their way over, or aboard.
        if f.stage != "waiting" || left <= 0 { fare = nil }
    }
}
