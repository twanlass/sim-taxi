#if os(tvOS)
import Foundation
import GameController
import CoreHaptics
import QuartzCore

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
// | Left stick | Steer (free driving: the stick is a heading) | — |
// | ✕, R1, R2 | Gas (Loco's pedal, `gasPedal` 1) | ✕ is the tap: Arcade on the title, skip/next/Play again |
// | □, L1, L2 | Brake | □ is Story on the title |
// | ○, Options | Pause | Resume (or, on the title, nothing) |
// | △ | — | Quit to the title from pause |
//
// A single Joy-Con held sideways: the stick steers, the bottom and right face buttons and SR are gas,
// the left one and SL the brake, and the small button (−, + or capture) pauses.
//
// The web walks a focus ring over whatever buttons are on screen; the spike does not (no SwiftUI
// focus pass yet): each screen answers ✕ as the tap a finger would make on it. See "What's left".
//
// **The stick reads as the touch stick does.** Free driving asks for a `StickVector` in points past a
// dead zone and only uses the direction, so the pad answers in the touch knob's units
// (`KNOB_TRAVEL`), screen-up on the pad being screen-up on the map (GameController's y is up).
//
// `-padscript` drives the same path from the command line, for the simulator, which has no pad of
// its own unless one is paired to the Mac: `"gas:1-9;stick:0.6,0.8:1-9;brake:9-10;pause:12;cross:14"`
// (seconds after the pad starts; `stick:x,y` in the pad's own axes, y up; a single time is a press).
final class Gamepad {
    static let shared = Gamepad()

    /// A screen-level press, for the SwiftUI views that answer it (`.onPad` in Platform/TVCompat.swift).
    enum Press { case cross, square }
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
    private var timer: Timer?
    private var started: CFTimeInterval = 0
    private var prev = Buttons()
    private var pedal: Pedal?
    private var stickOn = false
    private var script: [ScriptStep] = []
    private var engine: CHHapticEngine?

    struct Buttons: Equatable {
        var cross = false, circle = false, square = false, triangle = false, options = false
        var gas = false, brake = false
        var sx = 0.0, sy = 0.0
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
        smallHeld = []
        for o in all {
            let p = o.physicalInputProfile
            print("[pad] seen: \(o.vendorName ?? "?") (\(o.productCategory)) extended \(o.extendedGamepad != nil) " +
                  "buttons \(p.buttons.keys.sorted()) dpads \(p.dpads.keys.sorted())")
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

    private func read() -> Buttons {
        var b = Buttons()
        if let p = small {
            func down(_ names: String...) -> Bool { names.contains { p.buttons[$0]?.isPressed == true } }
            b.cross = down(GCInputButtonA)
            b.circle = down(GCInputButtonB)
            b.square = down(GCInputButtonX)
            b.triangle = down(GCInputButtonY)
            b.options = down(GCInputButtonMenu, GCInputButtonOptions, GCInputButtonShare)
            // Sideways, the right-hand face button is gas too: a pause there would sit under the
            // thumb that drives. The small button is the pause.
            b.gas = b.cross || b.circle || down(GCInputRightShoulder, GCInputRightTrigger)
            b.brake = b.square || down(GCInputLeftShoulder, GCInputLeftTrigger)
            if let d = Gamepad.stick(of: p) { b.sx = Double(d.xAxis.value); b.sy = Double(d.yAxis.value) }
            let held = Set(p.buttons.filter { $0.value.isPressed }.keys)
            for k in held.subtracting(smallHeld).sorted() { print("[pad] press \(k) stick \(b.sx),\(b.sy)") }
            smallHeld = held
        }
        if let p = pad {
            b.cross = p.buttonA.isPressed
            b.circle = p.buttonB.isPressed
            b.square = p.buttonX.isPressed
            b.triangle = p.buttonY.isPressed
            b.options = p.buttonMenu.isPressed
            b.gas = b.cross || p.rightShoulder.isPressed || p.rightTrigger.value > Gamepad.TRIGGER_ON
            b.brake = b.square || p.leftShoulder.isPressed || p.leftTrigger.value > Gamepad.TRIGGER_ON
            b.sx = Double(p.leftThumbstick.xAxis.value)
            b.sy = Double(p.leftThumbstick.yAxis.value)
        }
        let t = CACurrentMediaTime() - started
        for s in script where s.covers(t) {
            switch s.kind {
            case .gas: b.gas = true
            case .brake: b.brake = true
            case .cross: b.cross = true
            case .square: b.square = true
            case .pause: b.options = true
            case .stick(let x, let y): b.sx = x; b.sy = y
            }
        }
        return b
    }

    private func poll() {
        let b = read()
        defer { prev = b }
        let ui = GameUI.shared
        let actions = ui.actions
        let screen = ui.model.screen
        func edge(_ k: KeyPath<Buttons, Bool>) -> Bool { b[keyPath: k] && !prev[keyPath: k] }

        if screen == .playing {
            // The stick: gamepad.js `deadZone`, then the touch knob's units, y flipped to screen-down.
            let m = (b.sx * b.sx + b.sy * b.sy).squareRoot()
            if m >= Gamepad.STICK_DEAD {
                let mag = min(1, (m - Gamepad.STICK_DEAD) / (1 - Gamepad.STICK_DEAD))
                let len = max(STICK_DEAD_ZONE, mag * STICK_TRAVEL)
                actions.stick(StickVector(dx: b.sx / m * len, dy: -b.sy / m * len, len: len))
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
            if edge(\.options) || (small == nil && edge(\.circle)) { release(actions); print("[pad] pause"); actions.pause(); return }
        } else {
            release(actions)
        }

        switch screen {
        case .paused:
            if ui.model.pausePage == .menu {
                if edge(\.cross) || edge(\.options) || edge(\.circle) { actions.resume() }
                else if edge(\.triangle) { actions.quitToTitle() }
            } else if edge(\.circle) || edge(\.options) {
                ui.model.pausePage = .menu
            }
        default:
            // The tap each screen takes (the title, the backstory, the day card, the iris, the run
            // end, the New Move card): the views listen for it themselves.
            if edge(\.cross) { post(.cross) }
            if edge(\.square) && screen != .playing { post(.square) }
        }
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
    enum Kind { case gas, brake, cross, square, pause, stick(Double, Double) }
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
            case "square": kind = .square
            case "pause": kind = .pause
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
#endif
