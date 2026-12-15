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
