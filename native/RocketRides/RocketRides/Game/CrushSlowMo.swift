import Foundation

// game/crushslowmo.js: the beat of slow motion a Big Air landing on a car buys. Wall-clock
// milliseconds in, a time scale out.

let CRUSH_SLOW_MIN = 0.3
let CRUSH_SLOW_HOLD = 280.0
let CRUSH_SLOW_HOLD_MAX = 1400.0
let CRUSH_SLOW_OUT = 800.0

final class CrushSlowMo {
    private let enabled: Bool
    private var startAt: Double? = nil
    private var releaseAt: Double? = nil
    init(enabled: Bool = true) { self.enabled = enabled }

    func start(_ now: Double) {
        if !enabled { return }
        startAt = now
        releaseAt = nil
    }
    /// The sim's time scale at `now`; `holding` while the splash pops are still queued.
    func scale(_ now: Double, _ holding: Bool = false) -> Double {
        guard let startAt else { return 1 }
        if releaseAt == nil {
            let held = now - startAt
            if held < CRUSH_SLOW_HOLD || (holding && held < CRUSH_SLOW_HOLD_MAX) { return CRUSH_SLOW_MIN }
            releaseAt = now
        }
        let u = (now - releaseAt!) / CRUSH_SLOW_OUT
        if u >= 1 {
            self.startAt = nil; releaseAt = nil
            return 1
        }
        let s = u * u * (3 - 2 * u)
        return CRUSH_SLOW_MIN + (1 - CRUSH_SLOW_MIN) * s
    }
    func reset() { startAt = nil; releaseAt = nil }
    func active() -> Bool { startAt != nil }
}

/// main.js L3976-3985: the drift launch's hang (sim/traffic.js DRIFT_LAUNCH_LEN). Twenty units at a
/// 31 u/s kick is 0.65 s of flight, over before it reads as one; slowed toward the apex it is ~1.1 s
/// on the clock. Keyed to how far through the arc the taxi is (`hopProgress`), so it cannot outlive
/// the flight, and at full speed at both ends. Mega Air, off the drawbridge, dips lower instead of
/// lasting longer. `CrashWire.dilate` takes the slower of this and the crush's beat.
let LAUNCH_SLOW_MO_MIN = 0.4
let MEGA_SLOW_MO_MIN = 0.28
/// The drawbridge's physics flight (sim/traffic.js `planJump`) lasts 0.8-1.6 s of sim on its own and has no
/// trick to show, so it gets a lighter hang, over the air alone: the climb up the leaf is at full speed.
let JUMP_SLOW_MO_MIN = 0.7
func launchTimeScale(_ u: Double, _ min: Double = LAUNCH_SLOW_MO_MIN) -> Double {
    1 - (1 - min) * pow(sin(Double.pi * u), 2)
}
