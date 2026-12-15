import Foundation

// game/boostmeter.js: what the boost gauge shows, as against what the tank holds. The level
// overshoots and rings once when a top-up finishes pouring, and a "filling" glow fades in while it
// pours and out over the ring. The HUD draws `state`; nothing here touches a view.

let OVERSHOOT = 0.025
let OVERSHOOT_RISE = 0.1
private let SETTLE_HZ = 4.0
private let SETTLE_DECAY = 11.0
private let SETTLE_FLOOR = 1e-3
private let SETTLE_TIME = log(OVERSHOOT / SETTLE_FLOOR) / SETTLE_DECAY
private let FILL_ATTACK = 0.09
private let FILL_RELEASE = OVERSHOOT_RISE + SETTLE_TIME
private let PULSE_HZ = 4.0

final class BoostMeter {
    /// `pct` the level to draw (0...1), `fill` the pouring glow's weight, `pulse` its throb.
    struct State: Equatable { var pct = 0.0, fill = 0.0, pulse = 0.0 }
    private(set) var state = State()
    private var bounceT = -1.0
    private var wasPouring = false
    private var phase = 0.0

    /// - Parameters:
    ///   - dt: seconds since the last frame
    ///   - fraction: the real fuel level, 0...1
    ///   - pouring: is a top-up still draining into the tank this frame?
    func update(_ dt: Double, _ fraction: Double, _ pouring: Bool) {
        if wasPouring && !pouring { bounceT = 0 }
        wasPouring = pouring
        var bounce = 0.0
        if bounceT >= 0 {
            bounceT += dt
            if bounceT < OVERSHOOT_RISE {
                let t = bounceT / OVERSHOOT_RISE
                bounce = OVERSHOOT * (1 - (1 - t) * (1 - t))
            } else if bounceT < OVERSHOOT_RISE + SETTLE_TIME {
                let t = bounceT - OVERSHOOT_RISE
                bounce = OVERSHOOT * exp(-SETTLE_DECAY * t) * cos(2 * Double.pi * SETTLE_HZ * t)
            } else {
                bounceT = -1
            }
        }
        state.fill = max(0, min(1, state.fill + dt / (pouring ? FILL_ATTACK : -FILL_RELEASE)))
        phase = fmod(phase + dt * PULSE_HZ, 1)
        state.pulse = state.fill * (0.5 - 0.5 * cos(phase * Double.pi * 2))
        state.pct = max(0, min(1, fraction + bounce))
    }
}
