// src/game/boostmeter.js: the fuel gauge's easing (the overshoot bounce when a top-up finishes
// pouring, the fill glow and its pulse). Foundation only. On the default path the tank is
// bottomless and the gauge is hidden (`body.fuel-bottomless #boost-meter { display: none }`).
import Foundation

final class BoostMeter {
    static let OVERSHOOT = 0.025
    static let OVERSHOOT_RISE = 0.1
    static let SETTLE_HZ = 4.0
    static let SETTLE_DECAY = 11.0
    static let SETTLE_FLOOR = 1e-3
    static let SETTLE_TIME = log(OVERSHOOT / SETTLE_FLOOR) / SETTLE_DECAY
    static let FILL_ATTACK = 0.09
    static let FILL_RELEASE = OVERSHOOT_RISE + SETTLE_TIME
    static let PULSE_HZ = 4.0

    struct State: Equatable {
        var pct = 0.0
        var fill = 0.0
        var pulse = 0.0
    }
    private(set) var state = State()
    private var bounceT = -1.0
    private var wasPouring = false
    private var phase = 0.0

    /// `fraction` is the real fuel level, 0..1; `pouring` while a top-up is still draining in.
    func update(_ dt: Double, _ fraction: Double, _ pouring: Bool) {
        if wasPouring && !pouring { bounceT = 0 }
        wasPouring = pouring
        var bounce = 0.0
        if bounceT >= 0 {
            bounceT += dt
            if bounceT < BoostMeter.OVERSHOOT_RISE {
                let t = bounceT / BoostMeter.OVERSHOOT_RISE
                bounce = BoostMeter.OVERSHOOT * (1 - (1 - t) * (1 - t))
            } else if bounceT < BoostMeter.OVERSHOOT_RISE + BoostMeter.SETTLE_TIME {
                let t = bounceT - BoostMeter.OVERSHOOT_RISE
                bounce = BoostMeter.OVERSHOOT * exp(-BoostMeter.SETTLE_DECAY * t) * cos(2 * Double.pi * BoostMeter.SETTLE_HZ * t)
            } else {
                bounceT = -1
            }
        }
        state.fill = max(0, min(1, state.fill + dt / (pouring ? BoostMeter.FILL_ATTACK : -BoostMeter.FILL_RELEASE)))
        phase = (phase + dt * BoostMeter.PULSE_HZ).truncatingRemainder(dividingBy: 1)
        state.pulse = state.fill * (0.5 - 0.5 * cos(phase * Double.pi * 2))
        state.pct = max(0, min(1, fraction + bounce))
    }
}
