import Foundation
import simd

// The shell's game half (docs/native.md slice 7): main.js's opening tutorial (L5482-5584), the
// depot's repair line (L1885, L9905-9925), the drive-through's subtitles (L8202-8216), the combo
// meter's lands (`landCombo`, L5941, and its callers) and walkouts (L10089-10107). The UI reads what
// this leaves (UI/ShellBridge.swift); `Game` calls in at the handful of places main.js does.

/// The tutorial's bubble, the game side of `#coach` (speech.js with `typing: true`): the typewriter
/// runs here on game time, because the tutorial reads `isTyping()` to know when the boost hint may
/// start its linger, and a tap mid-line finishes it. The card is the UI's (UI/SpeechView.swift).
final class CoachBubble: SpeechBubble {
    let model: SpeechModel
    /// Moves each time a new line goes up (the UI restarts its typewriter on a change).
    private(set) var serial = 0
    /// `tag: false`: a tip about a HUD control.
    private(set) var tagged = true
    /// The line as written (`{Taxi}` and all), for the UI's card.
    private(set) var title = "", line = ""
    /// A tap finished this line before it had typed out: the UI shows it whole. (The UI types on
    /// its own clock, so the game's own typing ending is not news to it.)
    private(set) var cutShort = false
    /// The next line stands on its talker (`perch`), set for one `show`.
    private(set) var perched = false
    private var perchNext = false

    init(onDismiss: @escaping () -> Void) {
        model = SpeechModel(typing: true, onDismiss: onDismiss)
    }
    func isOpen() -> Bool { model.isOpen() }
    func isTyping() -> Bool { model.isTyping() }
    func show(_ title: String, _ line: String, tag: Bool) {
        serial += 1
        cutShort = false
        tagged = tag
        perched = perchNext
        perchNext = false
        self.title = title; self.line = line
        model.show(title, line, { nil }, tag: tag)
    }
    func hide() { model.hide() }
    @discardableResult func tap() -> Bool {
        if model.isTyping() { cutShort = true }
        return model.tap()
    }
    func pace(_ seconds: Double) { model.pace(seconds) }
    func update(_ dt: Double) { model.update(dt) }
    func perch(_ on: Bool) { perchNext = on }
}

final class ShellWire {
    unowned let game: Game

    // MARK: The tutorial

    /// tutorial.js, built once per launch (the web's "once per page load"); dropped for good by the
    /// flow's `dropTutorial` (tips off, or the run reset). Nil under the stills aids and `-tutorial 0`.
    private(set) var tutorial: Tutorial?
    private(set) var coach: CoachBubble!
    let hail = Hail()
    /// main.js `tutorialTalking`: one of the things that hold the board's clocks.
    private(set) var tutorialTalking = false
    /// main.js `locoHeld` (L5525): latched the first time Loco Mode is held past LOCO_HINT_HOLD.
    private(set) var locoHeld = false

    // MARK: The depot's line and the drive-through's subtitles

    private(set) var depotCall: DepotCall?
    private(set) var orderTalk: OrderTalk?
    /// `depotCallSaid` (L8705): once a run.
    private var depotCallSaid = false
    /// `repairCardIn` (L9915): -1 while the car is not smoking.
    private var repairCardIn = -1.0
    /// main.js `driveThruVoice != null`: the taxi is in the lot and the speaker is talking.
    private var inLot = false
    /// `canRepair()` (Game/Errands.swift, set by `Game`): the line says "Tap the garage for
    /// repairs", so it waits for a repair to be on offer. `-depotcall 1` shows it anyway, for a still.
    var canRepair: () -> Bool = { false }
    /// `burgerRun.holdsTaxi()` (Game/Errands.swift, set by `Game`): the drive-through has the taxi.
    /// `-ordertalk 1` also starts the subtitles as the opening hands over, for a still.
    var holdsTaxiInLot: () -> Bool = { false }

    // MARK: The combo meter's beats, for the HUD (main.js `comboTag`)

    enum Cue {
        /// `landCombo`: the meter stepped, and its word rises off the roof (`popLabel(..., 'run-combo')`).
        case comboLanded(label: String, mult: Double)
        /// `comboTag.lost = true`: a hit or a walkout emptied it.
        case comboLost
    }
    var onCue: ((Cue) -> Void)? = nil

    // Counters main.js keeps beside the taxi's (L9537-9585): `driftsPaid`, `spinKicksFelt`.
    private var driftsPaid = 0
    private var spinKicksFelt = 0
    private var driftsSeen = 0

    init(game: Game, garage: GarageSite?, burger: LotSite?) {
        self.game = game
        let d = UserDefaults.standard
        let project: (Double, Double, Double) -> SIMD2<Double> = { [unowned game] x, y, z in
            let p = game.camera.project(SIMD3(x, y, z))
            return SIMD2((p.x + 1) / 2 * game.viewSize.x, (1 - p.y) / 2 * game.viewSize.y)
        }
        // Shot mode never runs the tutorial (main.js L5526); the stills aids are the app's shot mode.
        let shot = d.string(forKey: "still") != nil || d.integer(forKey: "steps") > 0 || d.bool(forKey: "pickup")
            || d.string(forKey: "drive") != nil
        let wantsTutorial = !shot && d.string(forKey: "tutorial") != "0"
        if wantsTutorial { buildTutorial(project) }
        if let garage {
            // Its tag at the screen edge rides the camera to the garage, which is then there to tap
            // (main.js L1887): held while the line or its mark is up, the line's clock topped up.
            let focus = XZ(x: garage.focus.x, z: garage.focus.z)
            let edgeTap: () -> Bool = { [unowned self] in
                guard let call = self.depotCall else { return false }
                return self.game.lookAtTalker(focus, stillUp: { [unowned call] in call.state.open || call.state.marked }) {
                    call.extend()
                }
            }
            depotEdgeTap = edgeTap
            depotCall = DepotCall(project: project, site: garage, onEdgeTap: edgeTap, edgeTappable: { true })
            if d.bool(forKey: "depotcall") { canRepair = { true } }
        }
        if let burger { orderTalk = OrderTalk(project: project, site: burger) }
        // The other lands main.js makes: the Stuntman (L3389) and the post box and the hot dog cart
        // (L3409) through Game/SmashPay.swift, which calls `landCombo` here; Big Air and Crushin' It
        // through CrashWire's `onTaxiLand`, in main.js's order.
        rebaseline()
    }

    private func buildTutorial(_ project: @escaping (Double, Double, Double) -> SIMD2<Double>) {
        let game = self.game
        coach = CoachBubble(onDismiss: { [weak self] in self?.tutorial?.dismiss() })
        var h = Tutorial.Hooks(
            aspect: { [unowned game] in game.aspect },
            // A phone held either way is narrow (main.js `isNarrow`: `isLandscapePhone()`).
            isNarrow: { true },
            taxi: { [unowned game] in (game.traffic.taxi.x, game.traffic.taxi.z) },
            project: { x, y, z in let p = project(x, y, z); return (p.x, p.y) },
            pixelsPerUnit: { [unowned game] in game.viewSize.y / (2 * game.camera.viewZoom()) },
            // The kerb corner, not the junction centre (L5541).
            waitingFareLocation: { [unowned game] in
                guard let f = game.fares?.waiting() else { return nil }
                let k = kerbFor(f)
                return (k.x, k.z)
            },
            isDispatched: { [unowned game] in
                guard let fares = game.fares else { return false }
                return fares.carrying() != nil || fares.state.fares.contains { $0.directed }
            })
        h.hasDelivered = { [unowned game] in (game.fares?.state.delivered ?? 0) > 0 }
        // `-tutorial boost`, for a still of the third beat: the rider's beat answers itself and the
        // first drop-off is taken as made.
        if UserDefaults.standard.string(forKey: "tutorial") == "boost" { h.hasDelivered = { true } }
        h.boostHeld = { [unowned self] in self.locoHeld }
        h.isOver = { [unowned game] in game.fares?.state.gameOver ?? false }
        // `hushTips` (L2118): not a word during a getaway, a patrol's chase or a race.
        h.isQuiet = { [unowned game] in
            guard let s = game.story else { return false }
            return s.getaway() || s.patrolBusy() || (s.race?.active() ?? false)
        }
        // The title, the vignette and a skip's black (L5571). The app has no city entrance.
        h.isBlocked = { [unowned game] in
            (game.flow?.parked() ?? false) || game.openingBusy || game.wipeCovering()
        }
        h.onRunning = { [unowned self] running in
            self.tutorialTalking = running
            self.game.holdFareClocks()
        }
        tutorial = Tutorial(controller: TutorialCameraAdapter(game.camera), bubble: coach, hooks: h)
    }

    /// The flow's `dropTutorial` (main.js L8534): stop it for good, let the clocks go.
    func dropTutorial() {
        guard let t = tutorial else { return }
        t.stop()
        tutorial = nil
        tutorialTalking = false
        game.holdFareClocks()
    }

    /// Shift 1 is on from the start for anyone who has finished a ride before (`beginFirstShift`).
    func skipRider() { tutorial?.skipRider() }

    /// The gas pedal went down (`holdLocoMode` L6770): it answers the first two beats, not the third.
    func gasPressed() { tutorial?.dismiss() }
    /// A tap anywhere (the tutorial's `click` on window).
    func tapped() { tutorial?.tap() }
    /// The depot line's tag tapped while it waits at the screen edge (the UI decides it is at the
    /// edge, from the frame it draws: `SpeechModel`'s own host has no safe area).
    private(set) var depotEdgeTap: (() -> Bool)? = nil
    /// The tutorial's step, for the flow's New Move gate (`tutorial.state.step`).
    var tutorialStep: String? { tutorial?.state.step }

    /// The camera's priority list (L9836): below the free-drive follow, which on the default path
    /// is almost always the one that wins.
    /// main.js `tutorial?.releaseCamera()` (in `releaseCameraToPlayer`): a swipe takes the framing off it.
    func releaseTutorialCamera() { tutorial?.releaseCamera() }
    var tutorialHoldsCamera: Bool { tutorial?.holdsCamera() ?? false }

    func frameCamera(_ dt: Double) -> Bool {
        guard let t = tutorial, t.holdsCamera() else { return false }
        _ = t.frameCamera(dt)
        return true
    }

    // MARK: The combo meter

    private var smashedAt: [String: Double] = [:]

    /// main.js `landCombo` (L5941): only on a job; a step that added something says so off the roof.
    @discardableResult
    func landCombo(_ key: String, _ tier: Int = 1) -> ComboLanded? {
        guard let fares = game.fares, fares.job() != nil else { return nil }
        // A thrill seeker aboard who asked for this move names their drop-off. Before the combo's own
        // gates: a landed move counts for them whatever it adds to the meter.
        fares.moveLanded(key)
        let landed = game.combo.land(key, tier)
        if let l = landed, l.added > 0 { onCue?(.comboLanded(label: l.label, mult: l.mult)) }
        return landed
    }
    /// main.js `smashed`: the taxi broke something, for a thrill seeker who asked for it. Everything that
    /// breaks counts, combo or not; bumping traffic does not. `gap`: hits of one `kind` closer together
    /// than that are one thing (a fence, the graveyard wall, a flatbed's crates).
    func smashed(_ kind: String, gap: Double = 0) {
        guard let fares = game.fares, !fares.state.gameOver else { return }
        let now = fares.state.elapsed
        // Either way round: `elapsed` starts again with a new run.
        let again = abs(now - (smashedAt[kind] ?? -Double.infinity)) < gap
        smashedAt[kind] = now
        if !again { fares.moveLanded("smash") }
    }
    /// A hit emptied the meter (`onBump` L4150).
    func comboLost() { onCue?(.comboLost) }

    /// The fare events main.js answers for the meter (L10089, L10104): the job walking out breaks it.
    func fareEvent(_ e: FareEvent) {
        guard let fare = e.fare else { return }
        switch e.type {
        case "stolen", "vip-missed", "robber-missed", "missed", "walked":
            // L10109: the streak's buzz goes with the break; a robo-taxi's "stolen" buzzes either way.
            let broke = game.combo.walkout(stage: fare.stage, directed: fare.directed)
            if broke { comboLost() }
            if broke || e.type == "stolen" { game.onSound?(.haptic("perfect-lost")) }
            else if fare.stage == "riding" || fare.directed { game.onSound?(.haptic("fare-lost")) }
        default: break
        }
    }

    // MARK: Each step

    /// After `traffic.update` (L9537-9585): the drift's exit kick pays its tier, and it and the
    /// U-turn's kick each bark fire out of the exhaust.
    func afterTraffic() {
        let taxi = game.traffic.taxi
        let over = game.fares?.state.gameOver ?? false
        if taxi.spinKicks > spinKicksFelt {
            spinKicksFelt = taxi.spinKicks
            if !over { game.fx?.flames.bark(taxi) }
        }
        if taxi.plainDrifts > driftsSeen {
            // No boost and nothing on the meter, but a thrill seeker who asked for a drift has had one.
            driftsSeen = taxi.plainDrifts
            if !over, let fares = game.fares, fares.job() != nil { fares.moveLanded("drift") }
        }
        if taxi.drifts > driftsPaid {
            driftsPaid = taxi.drifts
            if !over {
                // combometer.js `driftLevel`: the sparks' level, 0 short of them, when it only counts for a thrill seeker.
                let level = taxi.kickPlain ? max(1, taxi.driftTier) : taxi.kickCharge
                if level > 0 { landCombo("drift", level) }
                else if let fares = game.fares, fares.job() != nil { fares.moveLanded("drift") }
                game.parts?.driftKick()
                game.fx?.flames.bark(taxi)
            }
        }
    }

    /// The flow's `taxiRebaseline` reset step: the counters start again from the taxi's.
    func rebaseline() {
        driftsPaid = game.traffic.taxi.drifts
        spinKicksFelt = game.traffic.taxi.spinKicks
        driftsSeen = game.traffic.taxi.plainDrifts
    }

    /// main.js L9334-9336 (the latch), L9728 (the tutorial), L9895-9925 (the depot's line and the
    /// order talk), and `driveThruSpeaker` (L8202).
    func update(_ dt: Double) {
        let boost = game.boost
        if !locoHeld && boost.isEngaged() && boost.heldSeconds() >= Tutorial.LOCO_HINT_HOLD { locoHeld = true }
        tutorial?.update(dt)
        if tutorial?.state.step == "rider", UserDefaults.standard.string(forKey: "tutorial") == "boost" { tutorial?.dismiss() }
        guard let fares = game.fares else { return }
        let over = fares.state.gameOver
        let strips = game.shiftStrips.isUp(.next) && game.shiftStrips.card?.leaving == false
        hail.update(dt, taxi: (game.traffic.taxi.x, game.traffic.taxi.z), fares: fares.state.fares,
                    held: game.shiftStart.waiting || strips, over: over)

        // `driveThruSpeaker`: the subtitles start with the speaker and stop when the lot lets go.
        let lot = holdsTaxiInLot() || orderTalkForced()
        if lot && !inLot { orderTalk?.start() }
        if !lot && inLot { orderTalk?.stop() }
        inLot = lot
        orderTalk?.update(dt, over: over)

        guard let depotCall else { return }
        let taxi = game.traffic.taxi
        let smoking = (taxi.hp ?? TAXI_HP) <= TAXI_HP * SMOKE_FRACTION
        depotCall.update(dt, over: over, mark: smoking && canRepair())
        // The line, the first time the car smokes in a run, until the player has once sent it in.
        if !depotCallSaid && !ShellWire.repairUsed() {
            if !smoking { repairCardIn = -1 }
            else if repairCardIn < 0 { repairCardIn = ShellWire.SHOW_DELAY }
            else {
                repairCardIn -= dt
                if repairCardIn <= 0 && !sayDepotCall() { repairCardIn = 0.5 }
            }
        }
        if UserDefaults.standard.bool(forKey: "depotcall") && !depotCallSaid && game.pedalsDue && !game.openingBusy {
            _ = sayDepotCall()
        }
    }

    /// `-ordertalk 1`: the drive-through's four lines from the handover on, for a still.
    private func orderTalkForced() -> Bool {
        UserDefaults.standard.bool(forKey: "ordertalk") && game.pedalsDue && !game.openingBusy
    }

    /// newmove.js SHOW_DELAY: the hit that made the car smoke lands first.
    static let SHOW_DELAY = NewMove.SHOW_DELAY
    /// `repairUsed` (L8705): `simTaxi.used.repair` is "1" once the taxi has been sent in.
    static func repairUsed() -> Bool { Progress.pageStore?.getItem("simTaxi.used.repair") == "1" }

    /// `sayDepotCall` (L9047): the card's gates, read the same way.
    private func sayDepotCall() -> Bool {
        guard let depotCall, let flow = game.flow else { return false }
        if !flow.tipsOn() || (tutorial != nil && tutorial?.state.step != "done") { return false }
        if !canRepair() { return false }
        if let s = game.story, s.getaway() || s.patrolBusy() || (s.race?.active() ?? false) { return false }
        depotCall.show()
        depotCallSaid = true
        return true
    }

    /// The flow's reset (`depotCallSaid = false`, L8928).
    func resetRun() {
        depotCallSaid = false
        repairCardIn = -1
        depotCall?.hide()
        orderTalk?.stop()
        inLot = false
    }
}

/// game/camera.js as the tutorial asks for it.
final class TutorialCameraAdapter: TutorialCamera {
    let camera: CityCamera
    init(_ camera: CityCamera) { self.camera = camera }
    var targetXZ: (x: Double, z: Double) { (camera.state.target.x, camera.state.target.z) }
    func glideTo(_ x: Double, _ z: Double) { camera.glideTo(x, z) }
    func isGliding() -> Bool { camera.isGliding }
    func followXZ(_ x: Double, _ z: Double, _ dt: Double, _ rate: Double, _ aspect: Double) {
        camera.followXZ(x, z, dt, rate, aspect)
    }
    func updateGlide(_ dt: Double, _ aspect: Double) -> Bool { camera.updateGlide(dt, aspect) }
}
