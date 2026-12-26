// `-uipreview <state>`: the overlay filled with representative fake data, one state per screen, for
// the parity sheets (native/RocketRides/shots/ui-<state>.jpg) and for trying the flow by hand. It
// also answers the UI's actions the way the game would, so the screens lead into each other:
// title → backstory → day card → playing → pause, and a run end with its initials and board.
// `-uibg black` puts the web reference's black canvas behind it.
//
// States: splash title settings credits backstory daycard playing held arcade cargo cargofly pops radio coach
//         paused pausesettings iris runend runend-entry runend-board newmove selftest
//         sirenglow robberyglow replayflash (the screen's washes, the HUD away; `-flashat <p>` holds
//         the replay's white flash at that progress, default 0.25)
import SwiftUI

final class UIPreview: GameUIActions {
    let model: HUDModel
    let state: String
    let backdrop: Color?
    private var layout = HUDLayout(size: CGSize(width: 874, height: 402), safe: .init(top: 0, right: 62, bottom: 20, left: 62))
    private var begun = false
    private let store = MemoryStore()
    private var recorded: HighScores.Recorded?
    private var ticker: Timer?
    private var shiftLeft = 150.0

    init(model: HUDModel, state: String) {
        self.model = model
        self.state = state
        backdrop = UserDefaults.standard.string(forKey: "uibg") == "black" ? .black : nil
        model.screen = .splash
    }

    /// Called once the overlay knows its size.
    func begin(layout: HUDLayout, controls: ControlsState) {
        self.layout = layout
        if begun { return }
        begun = true
        print("[ui] preview \(state) \(Int(layout.size.width))x\(Int(layout.size.height)) safe l\(layout.safe.left) r\(layout.safe.right) t\(layout.safe.top) b\(layout.safe.bottom)")
        let size = layout.size
        switch state {
        case "splash":
            model.screen = .splash
            model.loadProgress = 0.45
            model.loadCaption = LoadBar.SLICE_LINES[5].1
        case "title": model.screen = .title
        case "settings":
            model.screen = .title
            model.titlePage = .settings
        case "credits":
            model.screen = .title
            model.titlePage = .credits
        case "backstory": model.screen = .backstory
        case "daycard":
            run(.story)
            model.showDayCard("Friday")
        case "playing": run(.story)
        case "held":
            run(.story)
            controls.stickHeld = true
            controls.knob = CGSize(width: 20, height: -19)
            controls.heldPedal = .boost
        case "arcade": run(.arcade)
        case "cargo":
            run(.story)
            model.cargoKind = "parcel"
            model.farePointers.append(.init(id: 9, screen: CGPoint(x: size.width + 300, y: 260), dropoff: true, color: 0xE9B44C))
        case "cargofly":
            // A food order flying in from up-left (`-cargoflyat <p>` holds the flight at that progress).
            run(.story)
            model.cargoFlight = .init(id: 1, ox: -110, oy: -48)
            model.cargoKind = "food"
        case "pops":
            run(.story)
            model.money = 62
            model.popEarning(12, size: size)
            model.popLabel("Big Air 2x", cls: ["run-combo"])
        case "radio":
            run(.story)
            model.say(.radioCue, .init(id: 0, title: RadioCue.TITLE, line: RadioCue.LINE, storyFloor: true))
        case "coach":
            run(.story)
            model.hudReady = false
            model.coachBoost = true
            model.spotlight = .init(center: CGPoint(x: size.width / 2, y: size.height * 0.45))
            model.say(.coach, .init(id: 0, title: "Dispatch", line: "Push the {stick} to steer. Hold {Loco Mode} to fly.",
                                    anchor: CGPoint(x: size.width / 2, y: size.height * 0.45), tapDismisses: true))
        case "paused":
            run(.story)
            model.screen = .paused
        case "pausesettings":
            run(.story)
            model.screen = .paused
            model.pausePage = .settings
        case "iris":
            run(.story)
            model.hudAway = true
            model.iris = .init(center: CGPoint(x: size.width / 2, y: size.height * 0.45), ms: 1500, holdRadius: 4.4 * 7.7)
        case "runend", "runend-entry", "runend-board":
            run(.story)
            model.runEndOpensAt = state == "runend-entry" ? "entry" : state == "runend-board" ? "board" : nil
            endRun(cash: 120)
        case "newmove":
            run(.story)
            endRun(cash: 0)
            model.newMove = .init(line: "Overtake", keys: [.init(id: "boost", pedal: .boost, lit: true, down: false, hold: 0),
                                                           .init(id: "blip", pedal: .boost, lit: true, down: true, hold: 0.3)], holds: true)
            model.screen = .newMove
        case "sirenglow", "robberyglow", "replayflash":
            washPreview(size)
        case "selftest":
            UISelfTest.run()
            model.screen = .title
        default:
            model.screen = .title
        }
    }

    /// The screen's washes alone over the backdrop: the HUD, the taxi marker and the fare pointer away.
    private func washPreview(_ size: CGSize) {
        switch state {
        case "sirenglow":
            // A chasing cruiser off the right edge, lit: the web's `--siren-*` pinned to the same numbers.
            run(.story)
            model.hudAway = true
            model.sirenGlow = .init(center: CGPoint(x: size.width, y: (size.height * 0.3).rounded()),
                                    radius: (min(size.width, size.height) * SirenGlow.RADIUS_FRAC).rounded(), red: 0.8, blue: 0.12)
        case "robberyglow":
            // The getaway at full strength on a lit beat: robberyglow.js's own `update(1, true, 0.05)`.
            run(.story)
            model.hudAway = true
            let rg = RobberyGlow(viewport: { (Double(size.width), Double(size.height)) })
            rg.update(1, true, 0.05)
            model.robberyGlow = RobberyGlowView.wash(rg)
        case "replayflash":
            run(.story)
            model.replaying = true
            model.replayFlash += 1
        default: break
        }
        model.taxiMarkerOn = false
        model.farePointers = []
    }

    private func run(_ mode: RunMode) {
        let size = layout.size
        model.runMode = mode
        model.screen = .playing
        model.hudReady = true
        model.pedalsReady = true
        model.hudAway = false
        model.money = 0
        model.resetMoney()
        model.strikes = 0
        model.taxiMarker = CGPoint(x: size.width / 2, y: size.height / 2 - 23)
        model.taxiMarkerOn = true
        model.taxiScreen = CGPoint(x: size.width / 2, y: size.height / 2 - 12)
        model.farePointers = [.init(id: 1, screen: CGPoint(x: -400, y: -160), dropoff: false, color: UIPalette.farePointer)]
        if mode == .story {
            model.dayName = "Fri"
            model.dayTarget = 150
            model.shiftLeft = 150
            model.shiftBar = nil
        } else {
            model.dayName = nil
            model.shiftLeft = nil
            model.shiftBar = .init(shift: 1, done: 0, quota: 3, breakSecs: 0)
        }
        shiftLeft = 150
        ticker?.invalidate()
        // Held still for the parity sheets (`-uibg black`).
        guard backdrop == nil, ["playing", "title", "backstory", "arcade", "selftest"].contains(state) else { return }
        // A little life for the flow by hand: the clock runs, a fare pays every eight seconds.
        var t = 0.0
        ticker = Timer.scheduledTimer(withTimeInterval: 0.25, repeats: true) { [weak self] _ in
            guard let self, self.model.screen == .playing else { return }
            t += 0.25
            if self.model.runMode == .story {
                self.shiftLeft = max(0, self.shiftLeft - 0.25)
                self.model.put(\.shiftLeft, self.shiftLeft)
            }
            if t.truncatingRemainder(dividingBy: 8) == 0 {
                self.model.money += 14
                self.model.popEarning(14, size: self.layout.size)
                if var bar = self.model.shiftBar {
                    bar.done = min(bar.quota, bar.done + 1)
                    self.model.shiftBar = bar
                }
            }
        }
    }

    private func endRun(cash: Int) {
        HighScores.clearScores(store, HighScores.SHIFT_TABLE)
        let rec = HighScores.recordRun(cash: Double(cash), fares: 3, seconds: 150, shift: "Friday", store, HighScores.SHIFT_TABLE)
        recorded = rec
        model.onScoreName = { rec.setName($0) }
        model.runEnd = .init(id: Int(Date().timeIntervalSince1970), title: "Came Up Short!", reason: "$\(cash) of the $150 you needed.",
                             stats: [.init(label: "Cash", value: cash, format: .cash), .init(label: "Max combo", value: 10, format: .mult),
                                     .init(label: "Rides", value: 0, format: .plain)],
                             scoreRank: cash > 0 ? rec.rank : nil, scoreId: rec.id, scoreEntries: cash > 0 ? rec.entries : [],
                             scoreName: HighScores.lastName(store), retryLabel: "Replay Friday")
        model.hudAway = true
        model.screen = .runEnd
    }

    // MARK: The game's answers

    func pedalHold(_ pedal: Pedal) -> Bool { print("[ui] pedal hold \(pedal)"); return true }
    func pedalRelease(_ pedal: Pedal) { print("[ui] pedal release \(pedal)") }
    func pause() { model.screen = .paused }
    func resume() { model.screen = .playing }
    func quitToTitle() {
        model.cut { [model] in
            model.hudReady = false
            model.pedalsReady = false
            model.titlePage = .menu
            model.screen = .title
        }
    }
    func chooseMode(_ mode: RunMode) { model.runMode = mode }
    func wantsBackstory() -> Bool { state != "arcade" && model.runMode == .story }
    func play() {
        run(model.runMode)
        model.hudReady = false
        model.pedalsReady = false
        if model.runMode == .story { model.showDayCard("Friday") } else { dayCardClosed() }
    }
    func dayCardClosed() {
        model.hudReady = true
        model.pedalsReady = true
    }
    func speechDismissed(_ channel: HUDModel.SpeechChannel) {
        model.say(channel, nil)
        model.spotlight = nil
        model.coachBoost = false
        model.hudReady = true
    }
    func runEndFinale() -> Bool { false }
    func newMoveClosed() {
        model.newMove = nil
        model.screen = .runEnd
    }
    func playAgain() {
        model.cut { [weak self] in
            guard let self else { return }
            self.model.runEnd = nil
            self.model.clearPops()
            self.play()
        }
    }
}

/// `-uipreview selftest`: the controls' gesture logic driven with made-up touches, printed as
/// PASS/FAIL lines (read them with `xcrun simctl launch --console`).
enum UISelfTest {
    private final class Log: GameUIActions {
        var events: [String] = []
        var refuse: Pedal? = nil
        func pedalHold(_ pedal: Pedal) -> Bool { events.append("hold \(pedal)"); return pedal != refuse }
        func pedalRelease(_ pedal: Pedal) { events.append("release \(pedal)") }
        func stick(_ v: StickVector?) { events.append(v.map { "stick \(Int($0.dx)),\(Int($0.dy))" } ?? "stick nil") }
        func shop() { events.append("shop") }
    }

    static func run() {
        var failed = 0
        func check(_ name: String, _ ok: Bool, _ detail: String = "") {
            if !ok { failed += 1 }
            print("[ui selftest] \(ok ? "PASS" : "FAIL") \(name) \(ok ? "" : detail)")
        }
        let layout = HUDLayout(size: CGSize(width: 874, height: 402), safe: .init(top: 0, right: 62, bottom: 20, left: 62))
        check("boost box", layout.boost == CGRect(x: 688, y: 279, width: 100, height: 100), "\(layout.boost)")
        check("brake box", layout.brake == CGRect(x: 610, y: 296, width: 66, height: 66), "\(layout.brake)")
        check("stick box", layout.stick == CGRect(x: 62, y: 271, width: 116, height: 116), "\(layout.stick)")
        check("pause box", layout.pause == CGRect(x: 744, y: 12.5, width: 42, height: 42), "\(layout.pause)")
        check("cargo box", layout.cargoDock == CGRect(x: 622, y: 223, width: 42, height: 42), "\(layout.cargoDock)")

        let log = Log()
        let state = ControlsState()
        let input = ControlsInput()
        input.layout = layout
        input.actions = log
        input.state = state

        // A thumb on the stick, pushed right past the knob's travel: the knob stops at the rim.
        input.began(1, CGPoint(x: 120, y: 329))
        input.moved(1, CGPoint(x: 220, y: 329))
        check("stick vector", log.events.last == "stick 34,0", "\(log.events)")
        check("knob at the rim, well where the thumb landed", abs(state.knob.width - STICK_FEEL.travel) < 1e-9 && abs(state.well.width) < 1e-9 && state.stickHeld, "\(state.knob) \(state.well)")
        // A second thumb on the Loco pill while the stick is held.
        input.began(2, CGPoint(x: 738, y: 329))
        check("pedal with the stick held", state.heldPedal == .boost && state.stickHeld && log.events.last == "hold boost", "\(log.events)")
        // The pedal slide: off the pill, through the dead band, onto the brake, and back.
        input.moved(2, CGPoint(x: 684, y: 329))
        check("still boost at its own edge", state.heldPedal == .boost)
        input.moved(2, CGPoint(x: 677, y: 329))
        check("slid onto the brake", state.heldPedal == .brake && log.events.suffix(2) == ["release boost", "hold brake"], "\(log.events)")
        input.moved(2, CGPoint(x: 720, y: 329))
        check("slid back onto boost", state.heldPedal == .boost && log.events.suffix(2) == ["release brake", "hold boost"], "\(log.events)")
        // Far off the row lets go; coming back picks the pedal up again without lifting.
        input.moved(2, CGPoint(x: 720, y: 150))
        check("off the row releases", state.heldPedal == nil && log.events.last == "release boost", "\(log.events)")
        input.moved(2, CGPoint(x: 640, y: 329))
        check("back on the row presses", state.heldPedal == .brake)
        input.ended(2)
        check("lift releases the pedal only", state.heldPedal == nil && state.stickHeld && log.events.last == "release brake", "\(log.events)")
        // Shop, with a third finger, the other two still down: on the lift, and only over the button.
        let shop = CGRect(x: 371, y: 320, width: 132, height: 54)
        input.began(2, CGPoint(x: 738, y: 329))
        check("no Shop button, no press", !input.claims(shop.mid))
        input.shop = shop
        input.began(5, shop.mid)
        check("shop held beside stick and pedal", state.shopHeld && state.stickHeld && state.heldPedal == .boost)
        input.ended(5, lift: (shop.mid, 1))
        check("shop pressed on the lift", !state.shopHeld && state.heldPedal == .boost && log.events.last == "shop", "\(log.events)")
        input.began(5, shop.mid)
        input.ended(5, lift: (CGPoint(x: 437, y: 100), 1))
        check("slid off, no press", !state.shopHeld && log.events.filter { $0 == "shop" }.count == 1, "\(log.events)")
        input.shop = nil
        input.ended(2)
        input.ended(1)
        check("stick release", !state.stickHeld && state.knob == .zero && state.well == .zero && log.events.last == "stick nil", "\(log.events)")
        // A press the game refuses is claimed but not painted.
        log.refuse = .boost
        input.began(3, CGPoint(x: 738, y: 329))
        check("refused hold is not painted", state.heldPedal == nil && input.pedalOn == .boost)
        input.ended(3)
        // Outside every control: not taken.
        check("a touch on the city is not taken", !input.began(4, CGPoint(x: 437, y: 200)))
        check("the dead band between the pedals starts no press", !input.claims(CGPoint(x: 682, y: 329)) && input.claims(CGPoint(x: 677, y: 329)) && input.claims(CGPoint(x: 687, y: 329)))

        // The stick's zone: a thumb on the open city lower left steers from there, and a quick still
        // press is handed on as a tap. Over anything else, or up and to the right, it is not taken.
        var taps: [CGPoint] = []
        input.onTap = { taps.append($0) }
        check("the zone takes a thumb on the city", input.began(5, CGPoint(x: 300, y: 200), city: true, at: 1) && abs(state.well.width - 180) < 1e-9, "\(state.well)")
        input.moved(5, CGPoint(x: 340, y: 200))
        input.ended(5, lift: (CGPoint(x: 340, y: 200), 1.1))
        check("a push there is no tap", taps.isEmpty)
        input.began(6, CGPoint(x: 300, y: 200), city: true, at: 2)
        input.ended(6, lift: (CGPoint(x: 302, y: 200), 2.1))
        check("a quick still press is", taps == [CGPoint(x: 302, y: 200)], "\(taps)")
        check("the zone is under what is over the city", !input.claims(CGPoint(x: 300, y: 200)))
        check("the zone stops short of the middle and the top", !input.claims(CGPoint(x: 420, y: 200), city: true) && !input.claims(CGPoint(x: 300, y: 90), city: true))

        // The stores.
        let store = MemoryStore()
        let settings = GameSettings(storage: .given(store))
        check("settings defaults", settings.get() == GameSettingsValues())
        settings.set { $0.music = 0.4; $0.quality = "ultra" }
        check("settings persist", GameSettings(storage: .given(store)).get().music == 0.4 && GameSettings(storage: .given(store)).get().quality == "ultra")
        store.setItem(SETTINGS_KEY, "{\"music\":7,\"quality\":\"nope\",\"joystick\":false}")
        let cleaned = GameSettings(storage: .given(store)).get()
        check("settings cleaned", cleaned.music == 1 && cleaned.quality == GameSettings.DEFAULT_SETTINGS.quality && cleaned.joystick == true, "\(cleaned)")
        var last: HighScores.Recorded?
        for cash in [50, 120, 80, 10, 200, 90] { last = HighScores.recordRun(cash: Double(cash), fares: 1, seconds: 60, store) }
        let table = HighScores.loadScores(store)
        check("scores ranked, five kept", table.map(\.cash) == [200, 120, 90, 80, 50], "\(table.map(\.cash))")
        check("rank of the last run", last?.rank == 3)
        check("a run off the table has no rank", HighScores.recordRun(cash: 5, fares: 0, seconds: 1, store).rank == nil)
        let named = last?.setName("t y!z9") ?? []
        check("name normalised and kept", named.first { $0.id == last?.id }?.name == "TYZ" && HighScores.lastName(store) == "TYZ", "\(named.map(\.name))")
        check("formatMult", ComboMeterDisplay.formatMult(2) == "2x" && ComboMeterDisplay.formatMult(2.5) == "2.5x")
        check("formatRunTime", formatRunTime(150) == "2:30" && formatRunTime(9.4) == "0:09")
        let parsed = Speech.parseLine("Those {robo-taxi} toasters {:robotaxi} brake.")
        check("parseLine", parsed.runs.count == 5 && parsed.runs[1].hl && parsed.runs[3].icon == "robotaxi", "\(parsed)")
        check("iris closes", Iris.irisRadius(0, 500, 30) == 500 && Iris.irisRadius(Iris.MS, 500, 30) == 0)
        check("count-up lands", RunEndPace.countValue(120, RunEndPace.count) == 120 && RunEndPace.countValue(120, 0) == 0)
        print("[ui selftest] \(failed == 0 ? "ALL PASS" : "\(failed) FAILED")")
    }
}
