#if os(tvOS)
import Foundation
import GameController
import CoreHaptics
import QuartzCore
import UIKit

// src/game/gamepad.js on the Apple TV: a PS4 DualShock 4 first, anything GameController reports as
// an extended gamepad after it (docs/native.md, "tvOS"). Tyler, 2026-11-25: "I want to make an Apple
// TV version of this I can play on my tv with my ps4 controller."
//
// **In a run it presses what the thumbs press.** The web dispatches the keyboard's keys so it
// inherits every guard; here the same idea is `GameUIActions`, the surface the touch stick and the
// pedals drive (UI/ControlsView.swift), so the pad gets `pedalHold`'s and `pause()`'s guards too.
//
// | Pad | In a run | On a screen |
// |---|---|---|
// | Left stick, d-pad | Steer (the stick only; free driving: it is a heading) | Moves the selection |
// | ✕, R2 | Gas (Loco's pedal, `gasPedal` 1) | ✕ picks, and is the tap everywhere else |
// | □, L2 | Brake | — |
// | L1, R1 | Slide: the brake, which with the stick over is the handbrake drift | — |
// | ○, Options | Pause | Back; resume from pause |
// | △ (a Joy-Con's top button) | The Shop button off duty | — |
//
// **In the garage** (`GarageDeck.padMove`, `padPick`, `padBack`) it is a screen: the stick browses the
// cards and goes down to Buy and up to Exit, ✕ puts on and buys, ○ or Options takes the last part off
// and then leaves. ✕ in a run is also the tap that goes anywhere (`padTap`): past the crash replay, the
// robber's line, the opening and the next shift's screen. The racer's question is a screen too: ✕ yes, ○ no.
//
// **A Joy-Con drives as Mario Kart's does** (Tyler, 2026-12-22). Held sideways: the right face button
// is gas, the bottom one brakes, SL and SR slide, − or + pauses, and the other two face buttons do
// nothing. In a menu right picks and bottom goes back. A joined pair: A gas, B brake, L and R slide.
// The system names them by Nintendo's labels: A is the right-hand one, B the bottom one.
//
// **Fare Thieves reads every pad at once** (`pollThieves`; Game/ThievesMode.swift), up to four, each by
// its own id. Loco has a tank there and a button of its own: ✕ or R2 gas, □ or L2 or L1 brake, △ or R1
// Loco. A sideways Joy-Con: right gas, bottom brake, the top button or SL or SR Loco.
//
// The menus keep a selection of their own (`PadMenu`, Platform/TVCompat.swift) rather than tvOS's
// focus, which put its white plate on the pause button and gave B to the system as "back": pressed on
// a left Joy-Con's ◀, it left the app. `PadRoot` keeps those presses here.
//
// **The stick reads as the touch stick does.** Free driving asks for a `StickVector` in points past a
// dead zone and only uses the direction, so the pad answers in the touch knob's units
// (`KNOB_TRAVEL`), screen-up on the pad being screen-up on the map (GameController's y is up).
//
// `-padscript` drives the same path from the command line, for the simulator, which has no pad of
// its own unless one is paired to the Mac: `"gas:1-9;stick:0.6,0.8:1-9;brake:9-10;pause:12;cross:14"`
// (also `top:t`; seconds after the pad starts; `stick:x,y` in the pad's own axes, y up; a single time is a press). In
// Fare Thieves the script is a player of its own.
final class Gamepad {
    static let shared = Gamepad()

    /// A screen-level press, for the SwiftUI views that answer it (`.onPad` in Platform/TVCompat.swift).
    enum Press { case cross, back, up, down, left, right }
    static let presses = NotificationCenter.default
    static let pressNote = Notification.Name("RocketRidesPadPress")

    /// gamepad.js `STICK_DEAD`: a DualShock rests within ~0.08 of centre, a worn one further.
    static let STICK_DEAD = 0.22
    /// gamepad.js `TRIGGER_ON`: a trigger read as a button.
    static let TRIGGER_ON: Float = 0.35

    private var pad: GCExtendedGamepad?
    /// A pad with no extended profile: a single Joy-Con, held sideways. Read by element name.
    private var small: GCPhysicalInputProfile?
    /// What was held on `small` last time, so a press can be logged by the name the system gives it.
    private var smallHeld: Set<String> = []
    /// `pad` wears Nintendo's labels (a joined pair, a Pro Controller): A gas, B brake.
    private var nintendo = false
    /// The Siri Remote: menus only.
    private var remote: GCPhysicalInputProfile?
    /// The menus' direction, and when it repeats while the stick is held over.
    private var nav: Press?
    private var navAt: CFTimeInterval = 0
    private var inGarage = false, settled = false
    private var askedAt: CFTimeInterval = 0
    /// When a pad's face button was last down, for `PadRoot`.
    private(set) var faceDownAt: CFTimeInterval = 0
    private var backDownAt: CFTimeInterval = 0
    /// Whether tvOS should act on a back press: on the title's own menu, where it goes Home, and only
    /// once the press that got there is over.
    private(set) var systemBack = false
    private var timer: Timer?
    private var started: CFTimeInterval = 0
    private var prev = Buttons()
    private var pedal: Pedal?
    private var stickOn = false
    private var script: [ScriptStep] = []
    private var engine: CHHapticEngine?
    /// Fare Thieves' pads by id, as they were at the last poll.
    private var thieves: [String: ThievesPad] = [:]
    private struct ThievesPad { var held = ThievesHeld(), nav = 0, input = ThievesInput() }
    private struct ThievesHeld { var go = false, back = false, menu = false }

    struct Buttons: Equatable {
        var cross = false, circle = false, options = false, top = false
        var gas = false, brake = false
        var nx = 0.0, ny = 0.0
        var sx = 0.0, sy = 0.0
    }

    /// What the confirm button is called on the pad in hand. Nil for a lone Joy-Con, which has no
    /// name to give: held sideways the button the system calls A is printed ▼ on a left one (X on a
    /// right one, by the same turn), so a prompt draws where it is instead (`PadCopy`). Empty with
    /// only the Siri Remote. `-padname joycon|remote` shows a prompt as those would.
    var confirmName: String? {
        switch sign(.confirm) {
        case .text(let t): return t
        case .symbol: return nil
        case .none: return ""
        }
    }

    /// The buttons the screens name, by where they are: right or bottom (by maker), and the top one.
    enum Face { case confirm, back, top }
    /// How to print one: its own mark, or for a lone Joy-Con four dots with that one filled.
    enum Sign: Equatable { case text(String), symbol(String), none }
    private enum Make { case playstation, letters, nintendo, joycon, remote }
    private var make: Make {
        switch UserDefaults.standard.string(forKey: "padname") {
        case "joycon": return .joycon
        case "remote": return .remote
        case "ps4": return .playstation
        case "switch": return .nintendo
        case "xbox": return .letters
        default: break
        }
        if small != nil { return .joycon }
        guard let pad else { return .remote }
        if nintendo { return .nintendo }
        return pad is GCXboxGamepad ? .letters : .playstation
    }
    func sign(_ face: Face) -> Sign {
        switch (make, face) {
        case (.playstation, .confirm): return .text("✕")
        case (.playstation, .back): return .text("○")
        case (.playstation, .top): return .text("△")
        case (.letters, .confirm), (.nintendo, .confirm): return .text("A")
        case (.letters, .back), (.nintendo, .back): return .text("B")
        case (.letters, .top): return .text("Y")
        case (.nintendo, .top): return .text("X")
        case (.joycon, .confirm): return .symbol("circle.grid.cross.right.filled")
        case (.joycon, .back): return .symbol("circle.grid.cross.down.filled")
        case (.joycon, .top): return .symbol("circle.grid.cross.up.filled")
        case (.remote, _): return .none
        }
    }

    func start() {
        guard timer == nil else { return }
        started = CACurrentMediaTime()
        script = ScriptStep.parse(UserDefaults.standard.string(forKey: "padscript"))
        let nc = NotificationCenter.default
        nc.addObserver(forName: .GCControllerDidConnect, object: nil, queue: .main) { [weak self] _ in self?.pick() }
        nc.addObserver(forName: .GCControllerDidDisconnect, object: nil, queue: .main) { [weak self] _ in self?.pick() }
        GCController.startWirelessControllerDiscovery {}
        pick()
        // Polled, as the web's pad is: a held trigger is a level, not an event.
        let t = Timer(timeInterval: 1.0 / 60, repeats: true) { [weak self] _ in self?.poll() }
        RunLoop.main.add(t, forMode: .common)
        timer = t
        if !script.isEmpty { print("[pad] script: \(script.count) steps") }
    }

    private func pick() {
        // A full pad first (a joined Joy-Con pair is one), then anything with a stick and buttons: a
        // single Joy-Con has no `extendedGamepad`, and asking only for that left it connected and
        // dead (found on the TV, 2026-12-22). The Siri Remote has no thumbstick, so it stays out.
        let all = GCController.controllers()
        let c = all.first { $0.extendedGamepad != nil }
            ?? all.first { Gamepad.stick(of: $0.physicalInputProfile) != nil }
        pad = c?.extendedGamepad
        small = pad == nil ? c?.physicalInputProfile : nil
        nintendo = c.map(Gamepad.isNintendo) ?? false
        remote = all.first { $0.extendedGamepad == nil && Gamepad.stick(of: $0.physicalInputProfile) == nil }?.physicalInputProfile
        smallHeld = []
        for o in all {
            let p = o.physicalInputProfile
            print("[pad] seen: \(o.vendorName ?? "?") (\(o.productCategory)) extended \(o.extendedGamepad != nil) " +
                  "buttons \(p.buttons.keys.sorted()) dpads \(p.dpads.keys.sorted())")
        }
        // Which physical button wears which name: the system's own symbol for each.
        if let p = small {
            print("[pad] names: " + p.buttons.sorted { $0.key < $1.key }.map { "\($0.key)=\($0.value.sfSymbolsName ?? "-")/\($0.value.localizedName ?? "-")" }.joined(separator: ", "))
        }
        engine = nil
        if let c {
            print("[pad] connected: \(c.vendorName ?? "controller") (\(c.productCategory))")
            engine = c.haptics?.createEngine(withLocality: .default)
            try? engine?.start()
        } else {
            print("[pad] none connected")
        }
    }

    /// The stick of a pad with no extended profile, whichever name it goes by.
    private static func stick(of p: GCPhysicalInputProfile) -> GCControllerDirectionPad? {
        for k in ["Thumbstick", GCInputLeftThumbstick, GCInputRightThumbstick] { if let d = p.dpads[k] { return d } }
        // A single Joy-Con may name its stick the direction pad. A remote's touch surface does too, so
        // ask for the four face buttons beside it, which no remote has.
        let face = [GCInputButtonA, GCInputButtonB, GCInputButtonX, GCInputButtonY]
        return face.allSatisfy { p.buttons[$0] != nil } ? p.dpads[GCInputDirectionPad] : nil
    }

    private static func isNintendo(_ c: GCController) -> Bool {
        let name = c.productCategory + " " + (c.vendorName ?? "")
        return name.contains("Joy-Con") || name.contains("Switch") || name.contains("Nintendo")
    }

    private func read() -> Buttons {
        var b = Buttons()
        if let p = small {
            func down(_ names: String...) -> Bool { names.contains { p.buttons[$0]?.isPressed == true } }
            b.cross = down(GCInputButtonA)
            b.circle = down(GCInputButtonB)
            b.top = down(GCInputButtonX)        // Nintendo's X is the top one
            b.options = down(GCInputButtonMenu, GCInputButtonOptions, GCInputButtonShare, GCInputButtonHome)
            b.gas = b.cross
            b.brake = b.circle || down(GCInputLeftShoulder, GCInputRightShoulder)
            if b.cross || b.circle || down(GCInputButtonX, GCInputButtonY) { faceDownAt = CACurrentMediaTime() }
            if let d = Gamepad.stick(of: p) { b.sx = Double(d.xAxis.value); b.sy = Double(d.yAxis.value) }
            let held = Set(p.buttons.filter { $0.value.isPressed }.keys)
            for k in held.subtracting(smallHeld).sorted() { print("[pad] press \(k) stick \(b.sx),\(b.sy)") }
            smallHeld = held
        }
        if let p = pad {
            b.cross = p.buttonA.isPressed
            b.circle = p.buttonB.isPressed
            b.top = nintendo ? p.buttonX.isPressed : p.buttonY.isPressed
            b.options = p.buttonMenu.isPressed || p.buttonOptions?.isPressed == true
            let slide = p.leftShoulder.isPressed || p.rightShoulder.isPressed
            let l2 = p.leftTrigger.value > Gamepad.TRIGGER_ON, r2 = p.rightTrigger.value > Gamepad.TRIGGER_ON
            b.gas = b.cross || (!nintendo && r2)
            b.brake = slide || l2 || (nintendo ? b.circle || r2 : p.buttonX.isPressed)
            b.sx = Double(p.leftThumbstick.xAxis.value)
            b.sy = Double(p.leftThumbstick.yAxis.value)
            b.nx = Double(p.dpad.xAxis.value)
            b.ny = Double(p.dpad.yAxis.value)
            if b.cross || b.circle || p.buttonX.isPressed || p.buttonY.isPressed { faceDownAt = CACurrentMediaTime() }
        }
        if GameUI.shared.model.screen != .playing || GameUI.shared.model.garage != nil, let r = remote {
            if r.buttons[GCInputButtonA]?.isPressed == true { b.cross = true }
            if let d = r.dpads[GCInputDirectionPad], abs(d.xAxis.value) + abs(d.yAxis.value) > 0.01 {
                b.nx = Double(d.xAxis.value); b.ny = Double(d.yAxis.value)
            }
        }
        if remote?.buttons[GCInputButtonMenu]?.isPressed == true { b.options = true }
        scripted(&b)
        return b
    }

    private func scripted(_ b: inout Buttons) {
        let t = CACurrentMediaTime() - started
        for s in script where s.covers(t) {
            switch s.kind {
            case .gas: b.gas = true
            case .brake: b.brake = true
            case .cross: b.cross = true
            case .back: b.circle = true
            case .pause: b.options = true
            case .top: b.top = true
            case .stick(let x, let y): b.sx = x; b.sy = y
            }
        }
    }

    /// gamepad.js `deadZone`, then the touch knob's units, y flipped to screen-down.
    private static func push(_ x: Double, _ y: Double) -> StickVector? {
        let m = (x * x + y * y).squareRoot()
        guard m >= STICK_DEAD else { return nil }
        let len = max(STICK_DEAD_ZONE, min(1, (m - STICK_DEAD) / (1 - STICK_DEAD)) * STICK_TRAVEL)
        return StickVector(dx: x / m * len, dy: -y / m * len, len: len)
    }

    // MARK: Fare Thieves

    func thievesInput(_ id: String) -> ThievesInput { thieves[id]?.input ?? ThievesInput() }

    /// The pedals in the words of the pad in hand, for the lobby's small print.
    var thievesControls: String {
        switch make {
        case .playstation: return "✕ or R2 gas  ·  □ or L2 brake and drift  ·  △ or R1 Loco"
        case .letters: return "A or RT gas  ·  X or LT brake and drift  ·  Y or RB Loco"
        case .nintendo: return "A gas  ·  B or ZL brake and drift  ·  X or ZR Loco"
        case .joycon: return "Right button gas  ·  Bottom button brake and drift  ·  SL or SR Loco"
        case .remote: return "Each player needs a controller"
        }
    }

    /// A left and a right Joy-Con that tvOS has joined into one pad, which it does by itself: the lobby
    /// says how to part them (Tyler, 2026-12-26, with two players and one controller).
    private(set) var joinedPair = false

    private func pollThieves(_ mode: ThievesMode) {
        var seen = Set<String>()
        joinedPair = GCController.controllers().contains { $0.extendedGamepad != nil && ($0.productCategory + ($0.vendorName ?? "")).contains("Joy-Con") }
        func take(_ id: String, _ held: ThievesHeld, _ way: Double, _ input: ThievesInput) {
            seen.insert(id)
            // A pad's first sight is what it is already holding: the ✕ that picked the title's row.
            guard var p = thieves[id] else {
                thieves[id] = ThievesPad(held: held, nav: abs(way) > 0.6 ? 1 : 0, input: input)
                return
            }
            let was = p.held, wasNav = p.nav
            p.held = held; p.input = input
            p.nav = way > 0.6 ? 1 : way < -0.6 ? -1 : abs(way) < 0.35 ? 0 : wasNav
            thieves[id] = p
            if held.go && !was.go { print("[pad] \(id) go"); mode.press(id, .go) }
            if held.back && !was.back { print("[pad] \(id) back"); mode.press(id, .back) }
            if held.menu && !was.menu { print("[pad] \(id) menu"); mode.press(id, .menu) }
            if p.nav != wasNav && p.nav != 0 { mode.press(id, p.nav > 0 ? .more : .less) }
        }
        for c in GCController.controllers() {
            let id = "pad-\(UInt(bitPattern: ObjectIdentifier(c).hashValue))"
            let q = c.physicalInputProfile
            func down(_ names: String...) -> Bool { names.contains { q.buttons[$0]?.isPressed == true } }
            let menu = down(GCInputButtonMenu, GCInputButtonOptions, GCInputButtonShare)
            if let p = c.extendedGamepad {
                let switchy = Gamepad.isNintendo(c)
                let l2 = p.leftTrigger.value > Gamepad.TRIGGER_ON, r2 = p.rightTrigger.value > Gamepad.TRIGGER_ON
                var i = ThievesInput(stick: Gamepad.push(Double(p.leftThumbstick.xAxis.value), Double(p.leftThumbstick.yAxis.value)))
                i.gas = p.buttonA.isPressed || (!switchy && r2)
                i.loco = p.rightShoulder.isPressed || (switchy ? p.buttonX.isPressed || r2 : p.buttonY.isPressed)
                i.brake = l2 || p.leftShoulder.isPressed || (switchy ? p.buttonB.isPressed : p.buttonX.isPressed)
                let pad = Double(p.dpad.xAxis.value)
                take(id, .init(go: p.buttonA.isPressed, back: p.buttonB.isPressed, menu: menu), abs(pad) > 0.01 ? pad : Double(p.leftThumbstick.xAxis.value), i)
                if p.buttonA.isPressed || p.buttonB.isPressed || p.buttonX.isPressed || p.buttonY.isPressed { faceDownAt = CACurrentMediaTime() }
            } else if let d = Gamepad.stick(of: q) {
                var i = ThievesInput(stick: Gamepad.push(Double(d.xAxis.value), Double(d.yAxis.value)))
                i.gas = down(GCInputButtonA)
                i.brake = down(GCInputButtonB)
                i.loco = down(GCInputButtonX, GCInputLeftShoulder, GCInputRightShoulder)
                take(id, .init(go: i.gas, back: i.brake, menu: menu), Double(d.xAxis.value), i)
                if down(GCInputButtonA, GCInputButtonB, GCInputButtonX, GCInputButtonY) { faceDownAt = CACurrentMediaTime() }
            } else {
                // The Siri Remote can close a sheet and never takes a seat.
                take(id, .init(go: mode.screen != .lobby && down(GCInputButtonA), back: false, menu: menu), 0, ThievesInput())
            }
        }
        if !script.isEmpty {
            var b = Buttons()
            scripted(&b)
            take("script", .init(go: b.cross, back: b.circle, menu: b.options), 0,
                 ThievesInput(stick: Gamepad.push(b.sx, b.sy), gas: b.gas, loco: b.top, brake: b.brake))
        }
        for id in thieves.keys where !seen.contains(id) { thieves[id] = nil; print("[pad] \(id) gone"); mode.lost(id) }
    }

    private func poll() {
        let b = read()
        defer { prev = b }
        let ui = GameUI.shared
        let actions = ui.actions
        let screen = ui.model.screen
        func edge(_ k: KeyPath<Buttons, Bool>) -> Bool { b[keyPath: k] && !prev[keyPath: k] }

        if screen == .thieves {
            release(actions)
            setSystemBack(false)
            if !ui.model.wipeCovering, let mode = ui.model.thieves.mode { pollThieves(mode) }
            return
        }
        if !thieves.isEmpty { thieves = [:] }

        if let deck = ui.model.garage {
            release(actions)
            if edge(\.cross) { deck.padPick(); say(deck, "pick") }
            if edge(\.circle) || edge(\.options) { deck.padBack(); say(deck, "back") }
            // A stick still over from the driving is not a choice yet.
            let way = navigate(b)
            if !inGarage { settled = false }
            inGarage = true
            if nav == nil { settled = true }
            if settled, let way { deck.padMove(way == .left ? .left : way == .right ? .right : way == .up ? .up : .down); say(deck, "\(way)") }
            setSystemBack(false)
            return
        }
        inGarage = false

        // The racer's question stops the world: ✕ yes, ○ no. Not in its first moment, when a thumb is
        // still on the pedals the taxi pulled up with.
        if screen == .playing, actions.padAsking() {
            let now = CACurrentMediaTime()
            if askedAt == 0 { askedAt = now }
            if now - askedAt > 0.6, edge(\.cross) || edge(\.circle) {
                print("[pad] \(b.cross ? "yes" : "no") to the racer")
                actions.padAnswer(b.cross)
            }
            if edge(\.options) { release(actions); actions.pause() }
            return
        }
        askedAt = 0

        if screen == .playing {
            if let push = Gamepad.push(b.sx, b.sy) {
                actions.stick(push)
                stickOn = true
            } else if stickOn {
                actions.stick(nil)
                stickOn = false
            }
            // One pedal at a time, as the thumbs have it: the brake wins a tie.
            let want: Pedal? = b.brake ? .brake : b.gas ? .boost : nil
            if want != pedal {
                if let p = pedal { actions.pedalRelease(p) }
                pedal = want
                if let want { _ = actions.pedalHold(want) }
            }
            if edge(\.options) || (small == nil && !nintendo && edge(\.circle)) { release(actions); print("[pad] pause"); actions.pause(); return }
            if edge(\.top) { print("[pad] top"); if ui.model.shopUp { actions.shop() } }
            if edge(\.cross) { actions.padTap() }
        } else {
            release(actions)
        }

        // The tap each screen takes (the backstory, the day card, the iris, the run end, the New Move
        // card) and the menus' picks: the views listen for them themselves.
        if edge(\.cross) { post(.cross) }
        if screen != .playing {
            if edge(\.circle) || edge(\.options) { post(.back) }
            if let way = navigate(b) { post(way) }
        }
        let now = CACurrentMediaTime()
        if b.circle || b.options { backDownAt = now }
        let home = ui.model.screen == .title && ui.model.titlePage == .menu && now - backDownAt > 0.4
        // Held through the press itself, or the press that should go Home would switch this off.
        if home || !(ui.model.screen == .title && ui.model.titlePage == .menu) { setSystemBack(home) }
    }

    private func setSystemBack(_ on: Bool) {
        guard on != systemBack else { return }
        systemBack = on
        PadRoot.current?.controllerUserInteractionEnabled = on
    }

    /// The stick or d-pad as a menu's four directions: one step as it goes over, then repeating.
    private func navigate(_ b: Buttons) -> Press? {
        let x = abs(b.nx) + abs(b.ny) > 0.01 ? b.nx : b.sx, y = abs(b.nx) + abs(b.ny) > 0.01 ? b.ny : b.sy
        let m = max(abs(x), abs(y)), now = CACurrentMediaTime()
        guard m > (nav == nil ? 0.6 : 0.35) else { nav = nil; return nil }
        let want: Press = abs(y) >= abs(x) ? (y > 0 ? .up : .down) : (x > 0 ? .right : .left)
        if want != nav { nav = want; navAt = now + 0.42; return want }
        if now >= navAt { navAt = now + 0.14; return want }
        return nil
    }

    private func say(_ deck: GarageDeck, _ what: String) {
        let at = deck.padSpot.map { "\($0)" } ?? "-"
        print("[pad] \(what) in the garage: at \(at), top \(deck.deck.first?.id ?? "-"), on \(deck.picks.map(\.id)), $\(Int(deck.cash))\(deck.show.map { ", pack \($0.phase)" } ?? "")")
    }

    private func release(_ actions: GameUIActions) {
        if let p = pedal { actions.pedalRelease(p); pedal = nil }
        if stickOn { actions.stick(nil); stickOn = false }
    }

    private func post(_ p: Press) {
        print("[pad] \(p) on \(GameUI.shared.model.screen)")
        Gamepad.presses.post(name: Gamepad.pressNote, object: nil, userInfo: ["press": p])
    }

    /// The buzz the phone would have made (Platform/Haptics.swift's tvOS stand-in): one transient on
    /// the controller's motors, harder for the knocks that are hits.
    func rumble(_ event: String) {
        guard let engine else { return }
        let hard = event.contains("crash") || event.contains("bump") || event.contains("hit") || event.contains("smash")
        let soft = event == "pick" || event == "grab" || event.hasPrefix("ui")
        let intensity: Float = hard ? 1 : soft ? 0.3 : 0.6
        let e = CHHapticEvent(eventType: .hapticTransient, parameters: [
            CHHapticEventParameter(parameterID: .hapticIntensity, value: intensity),
            CHHapticEventParameter(parameterID: .hapticSharpness, value: hard ? 0.8 : 0.4),
        ], relativeTime: 0)
        guard let pattern = try? CHHapticPattern(events: [e], parameters: []),
              let player = try? engine.makePlayer(with: pattern) else { return }
        try? player.start(atTime: CHHapticTimeImmediate)
    }
}

/// One step of `-padscript`.
private struct ScriptStep {
    enum Kind { case gas, brake, cross, back, pause, top, stick(Double, Double) }
    let kind: Kind
    let from: Double
    let to: Double

    /// A single time is a press 0.1 s long, so it makes one edge.
    func covers(_ t: Double) -> Bool { t >= from && t < to }

    static func parse(_ raw: String?) -> [ScriptStep] {
        guard let raw else { return [] }
        return raw.split(separator: ";").compactMap { part in
            let bits = part.split(separator: ":").map(String.init)
            guard bits.count >= 2 else { return nil }
            let when = bits.last!.split(separator: "-").compactMap { Double($0) }
            guard let from = when.first else { return nil }
            let to = when.count > 1 ? when[1] : from + 0.1
            let kind: Kind
            switch bits[0] {
            case "gas": kind = .gas
            case "brake": kind = .brake
            case "cross": kind = .cross
            case "back": kind = .back
            case "pause": kind = .pause
            case "top": kind = .top
            case "stick":
                let v = bits[1].split(separator: ",").compactMap { Double($0) }
                guard bits.count == 3, v.count == 2 else { return nil }
                kind = .stick(v[0], v[1])
            default: return nil
            }
            return ScriptStep(kind: kind, from: from, to: to)
        }
    }
}

/// The window's root on tvOS: the presses a controller makes are the game's, not the focus engine's
/// or the system's. tvOS reads a pad's B as "back", and back on a root view leaves the app; so only
/// the title's menu lets one through (`Gamepad.systemBack`), and there only from − or + or the Siri
/// Remote, never from a face button.
final class PadRoot: GCEventViewController {
    static weak var current: PadRoot?

    /// SwiftUI's own root, one level down.
    static func install(in window: UIWindow) {
        guard let inner = window.rootViewController, !(inner is PadRoot) else { return }
        let root = PadRoot()
        root.controllerUserInteractionEnabled = false
        window.rootViewController = root
        root.addChild(inner)
        inner.view.frame = root.view.bounds
        inner.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        root.view.addSubview(inner.view)
        inner.didMove(toParent: root)
        current = root
        root.becomeFirstResponder()
    }

    override var canBecomeFirstResponder: Bool { true }

    private func kept(_ presses: Set<UIPress>) -> Bool {
        guard presses.contains(where: { $0.type == .menu }) else { return false }
        let pad = Gamepad.shared
        let mine = !pad.systemBack || CACurrentMediaTime() - pad.faceDownAt < 0.5
        print("[pad] system back \(mine ? "kept" : "goes Home")")
        return mine
    }

    override func pressesBegan(_ presses: Set<UIPress>, with event: UIPressesEvent?) {
        if !kept(presses) { super.pressesBegan(presses, with: event) }
    }
    override func pressesEnded(_ presses: Set<UIPress>, with event: UIPressesEvent?) {
        if !kept(presses) { super.pressesEnded(presses, with: event) }
    }
}
#endif
