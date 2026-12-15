import Foundation

// game/hydraulics.js: a lowrider's pumps as three springs (lift, pitch, roll) and a hop.

private let HYD_K = pow(2 * Double.pi * 2.2, 2)
private let HYD_DAMP = 2 * 0.25 * HYD_K.squareRoot()
let LIFT_MIN = -0.12
let LIFT_MAX = 0.42
private let PITCH_MAX = 0.16
private let ROLL_MAX = 0.14
private let HOP_G = 9.5
private let HOP_REBOUND = 0.25

final class Hydraulics {
    struct Kick { var lift = 0.0, pitch = 0.0, roll = 0.0, hop = 0.0 }
    static let KICKS: [String: Kick] = [
        "pump": Kick(lift: 2.6),
        "bigPump": Kick(lift: 3.6),
        "nose": Kick(lift: 0.8, pitch: 1.4),
        "tail": Kick(lift: 0.8, pitch: -1.4),
        "left": Kick(lift: 0.5, roll: 1.3),
        "right": Kick(lift: 0.5, roll: -1.3),
        "hop": Kick(lift: 1.2, hop: 2.8),
    ]
    struct State {
        var lift = 0.0, pitch = 0.0, roll = 0.0, hop = 0.0
        var vLift = 0.0, vPitch = 0.0, vRoll = 0.0, vHop = 0.0
        var rest = (lift: 0.0, pitch: 0.0, roll: 0.0)
    }
    private(set) var state = State()

    private func spring(_ x: Double, _ v0: Double, _ target: Double, _ dt: Double) -> (Double, Double) {
        var v = v0
        let a = -HYD_K * (x - target) - HYD_DAMP * v
        v += a * dt
        return (x + v * dt, v)
    }
    private func step(_ dt: Double) {
        (state.lift, state.vLift) = spring(state.lift, state.vLift, state.rest.lift, dt)
        (state.pitch, state.vPitch) = spring(state.pitch, state.vPitch, state.rest.pitch, dt)
        (state.roll, state.vRoll) = spring(state.roll, state.vRoll, state.rest.roll, dt)
        if state.lift < LIFT_MIN {
            state.lift = LIFT_MIN
            state.vLift = max(0, state.vLift)
        }
        if state.lift > LIFT_MAX {
            state.lift = LIFT_MAX
            state.vLift = min(0, state.vLift)
        }
        state.pitch = max(-PITCH_MAX, min(PITCH_MAX, state.pitch))
        state.roll = max(-ROLL_MAX, min(ROLL_MAX, state.roll))
        if state.hop > 0 || state.vHop > 0 {
            state.vHop -= HOP_G * dt
            state.hop += state.vHop * dt
            if state.hop <= 0 {
                state.hop = 0
                state.vHop = -state.vHop * HOP_REBOUND
                if state.vHop < 0.3 { state.vHop = 0 }
            }
        }
    }
    /// Fire the pumps: one of KICKS's names.
    func kick(_ kind: String) {
        guard let k = Hydraulics.KICKS[kind] else { return }
        state.vLift += k.lift
        state.vPitch += k.pitch
        state.vRoll += k.roll
        if k.hop != 0 && state.hop == 0 { state.vHop = k.hop }
    }
    /// Where the body settles: ride height (0), slammed (negative), or a sulk.
    func setRest(_ lift: Double = 0, _ pitch: Double = 0, _ roll: Double = 0) {
        state.rest = (lift, pitch, roll)
    }
    /// Fixed substeps: a 2.2 Hz spring at a dropped frame's 1/15 s would ring up rather than settle.
    func update(_ dt: Double) {
        let n = max(1, Int((dt / (1.0 / 120)).rounded(.up)))
        for _ in 0..<n { step(dt / Double(n)) }
    }
    /// Straight back to ride height, nothing moving.
    func reset() { state = State() }
    /// Anything still moving?
    func busy() -> Bool {
        state.hop > 0 || abs(state.vLift) + abs(state.vPitch) + abs(state.vRoll) > 1e-3 || abs(state.lift - state.rest.lift) > 1e-3
    }
}
