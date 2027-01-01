#if os(iOS)
import CoreHaptics
import QuartzCore
import UIKit

// util/haptics.js's `tap` and `setHapticPrefs`, on the Taptic Engine directly: what
// ios/SimTaxi/HapticsBridge.swift and ComboHaptics.swift do for the web build, without the bridge.
// The tables (which knock, which pattern) are HapticPatterns.swift's.
//
// Silently does nothing on hardware without a Taptic Engine, every iPad and the Simulator. Worth
// knowing before concluding it is broken: this needs a real phone to test.

final class Haptics {
    static let shared = Haptics()

    /// `-soundlog 1`: a `[haptic] name` line on stdout for every buzz asked for. The Simulator has
    /// no Taptic Engine, so this is the only way to see one there.
    static var log = UserDefaults.standard.bool(forKey: "soundlog")
    /// The log's clock, in seconds: the game's (Audio/GameSound.swift sets it).
    static var clock: () -> Double = { 0 }

    /// The player's switch, pushed in from Settings (`setHapticPrefs`).
    private var haptics = true
    /// When each of `HAPTIC_GAPS` was last felt.
    private var last: [String: Double] = [:]

    /// **Held for the app's lifetime rather than made per-event.** A freshly constructed generator
    /// has to spin the Taptic Engine up before it can play anything, and the first
    /// `impactOccurred()` after construction is either late or dropped entirely, which reads as
    /// "haptics work, but not the first time, and not on the tap that matters". `prepare()` after
    /// each fire keeps the engine warm for the next one.
    private let light = UIImpactFeedbackGenerator(style: .light)
    private let medium = UIImpactFeedbackGenerator(style: .medium)
    private let heavy = UIImpactFeedbackGenerator(style: .heavy)
    private let rigid = UIImpactFeedbackGenerator(style: .rigid)
    private let soft = UIImpactFeedbackGenerator(style: .soft)
    /// A notification plays a short *pattern* rather than one knock: the right shape for a payoff.
    private let notice = UINotificationFeedbackGenerator()

    // The combo moments' engine. Made once, here: an engine spun up on the frame a combo lands
    // would be late for it.
    private let engine: CHHapticEngine?
    private var running = false
    private var patterns: [String: CHHapticPattern] = [:]

    private init() {
        guard CHHapticEngine.capabilitiesForHardware().supportsHaptics, let engine = try? CHHapticEngine() else {
            self.engine = nil
            return
        }
        self.engine = engine
        // No audio from this engine: the game's sound is SfxEngine's, and a haptic engine allowed to
        // make sound would take part in the audio session the radio is playing through.
        engine.playsHapticsOnly = true
        // The system stops the engine when the app is backgrounded, when another app takes the
        // Taptic Engine, and on a media-server reset. All three are recovered from the same way,
        // lazily, on the next play, so a combo after a phone call still lands.
        engine.stoppedHandler = { [weak self] _ in DispatchQueue.main.async { self?.running = false } }
        engine.resetHandler = { [weak self] in DispatchQueue.main.async { self?.running = false } }
        for (name, pattern) in COMBO_HAPTICS {
            do { patterns[name] = try Haptics.build(pattern) } catch { NSLog("[haptics] pattern \(name) did not build: \(error)") }
        }
        start()
    }

    /// `setHapticPrefs({ haptics })`.
    func setHapticPrefs(haptics: Bool?) {
        if let haptics { self.haptics = haptics }
    }

    /// Fire one haptic. Main thread. An unknown name is a programmer error and traps, as on the web.
    func tap(_ event: String) {
        precondition(HAPTIC_EVENTS.contains(event), "unknown haptic event: \(event)")
        if Haptics.log { print("[haptic] t=\(String(format: "%.2f", Haptics.clock())) \(event)\(haptics ? "" : " (off)")") }
        if !haptics { return }
        if let gap = HAPTIC_GAPS[event] {
            let now = CACurrentMediaTime()
            if now - (last[event] ?? -1) < gap { return }
            last[event] = now
        }
        if COMBO_HAPTICS[event] != nil {
            if playCombo(event) { return }
            // No Core Haptics on this phone: the nearest knock, so the combo is still felt.
            knock(comboFallback(event), prepare: false)
            return
        }
        if let k = HAPTIC_KNOCKS[event] { knock(k, prepare: true) }
    }

    private func knock(_ k: HapticKnock, prepare: Bool) {
        func impact(_ g: UIImpactFeedbackGenerator, _ intensity: Double?) {
            if let intensity { g.impactOccurred(intensity: CGFloat(intensity)) } else { g.impactOccurred() }
            if prepare { g.prepare() }
        }
        switch k {
        case .light(let i): impact(light, i)
        case .medium(let i): impact(medium, i)
        case .heavy(let i): impact(heavy, i)
        case .rigid(let i): impact(rigid, i)
        case .soft(let i): impact(soft, i)
        case .success: notice.notificationOccurred(.success); if prepare { notice.prepare() }
        case .error: notice.notificationOccurred(.error); if prepare { notice.prepare() }
        }
    }

    private func start() {
        guard let engine, !running else { return }
        do {
            try engine.start()
            running = true
        } catch {
            NSLog("[haptics] engine start failed: \(error)")
        }
    }

    /// Play a combo's pattern. False when this phone cannot, so the caller falls back to an impact.
    private func playCombo(_ event: String) -> Bool {
        guard let engine, let pattern = patterns[event] else { return false }
        start()
        guard running else { return false }
        do {
            let player = try engine.makePlayer(with: pattern)
            try player.start(atTime: CHHapticTimeImmediate)
            return true
        } catch {
            NSLog("[haptics] \(event) failed: \(error)")
            return false
        }
    }

    private static func build(_ p: HapticPattern) throws -> CHHapticPattern {
        var events: [CHHapticEvent] = []
        for h in p.hums {
            events.append(CHHapticEvent(eventType: .hapticContinuous, parameters: [
                CHHapticEventParameter(parameterID: .hapticIntensity, value: Float(h.intensity)),
                CHHapticEventParameter(parameterID: .hapticSharpness, value: Float(h.sharpness)),
            ], relativeTime: h.at, duration: h.duration))
        }
        for t in p.ticks {
            events.append(CHHapticEvent(eventType: .hapticTransient, parameters: [
                CHHapticEventParameter(parameterID: .hapticIntensity, value: Float(t.intensity)),
                CHHapticEventParameter(parameterID: .hapticSharpness, value: Float(t.sharpness)),
            ], relativeTime: t.at))
        }
        let curves = p.curves.map { c in
            CHHapticParameterCurve(
                parameterID: c.control == .intensity ? .hapticIntensityControl : .hapticSharpnessControl,
                controlPoints: c.points.map { .init(relativeTime: $0.time, value: Float($0.value)) },
                relativeTime: 0)
        }
        return try CHHapticPattern(events: events, parameterCurves: curves)
    }
}
#elseif os(tvOS)
import Foundation
// The Apple TV has no Taptic Engine: the same surface, with the buzz handed to the game controller's
// rumble instead (Platform/Gamepad.swift), the way the web's pad rumbles on a hit.
final class Haptics {
    static let shared = Haptics()
    static var log = UserDefaults.standard.bool(forKey: "soundlog")
    static var clock: () -> Double = { 0 }
    private var haptics = true

    func setHapticPrefs(haptics: Bool?) {
        if let haptics { self.haptics = haptics }
    }

    func tap(_ event: String) {
        precondition(HAPTIC_EVENTS.contains(event), "unknown haptic event: \(event)")
        if Haptics.log { print("[haptic] t=\(String(format: "%.2f", Haptics.clock())) \(event)\(haptics ? "" : " (off)")") }
        if !haptics { return }
        Gamepad.shared.rumble(event)
    }
}
#endif
