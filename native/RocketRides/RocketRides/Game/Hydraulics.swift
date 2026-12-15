import Foundation

// game/hydraulics.js: the street racer's hydraulics, a lowrider's pumps under the body, worked
// during the race's scenes.
//
// Two motions, because that is what a lowrider does with them:
//   - The body on its rams (`lift`, `pitch`, `roll`): the shell moves on the wheels, which stay on
//     the road. Three damped springs, kicked by `kick()` and pulled toward a rest pose (`setRest`),
//     so a pump overshoots and settles the way a car on a coil does rather than easing like a
//     tween. Underdamped on purpose (zeta ~ 0.25): two or three bounces is the look.
//   - The front hop (`hop`): the whole car, wheels too, pitched up about the rear axle and let
//     fall, ballistic, with a small rebound off the road. A spring would ease it down; a hop drops.
//
// Pure state and arithmetic; Race.swift decides when to kick and applies the pose to the racer.

struct HydraulicsState {
    var lift = 0.0, pitch = 0.0, roll = 0.0, hop = 0.0
    var vLift = 0.0, vPitch = 0.0, vRoll = 0.0, vHop = 0.0
    var rest = (lift: 0.0, pitch: 0.0, roll: 0.0)
}

final class Hydraulics {
    // Body springs: ~2.2 Hz. Stiff enough that a pump reads as a shove and not a float, soft enough
    // to show its bounces at 60 fps.
    static let K = pow(2 * Double.pi * 2.2, 2)
    static let DAMP = 2 * 0.25 * K.squareRoot()
    // How far the rams can take the body. Down is short: the body is arched over the wheels and
    // stops on them a little under 0.15 below its ride height (geometry/wheels.js). Up is a
    // lowrider's stance.
    static let LIFT_MIN = -0.12
    static let LIFT_MAX = 0.42
    static let PITCH_MAX = 0.16
    static let ROLL_MAX = 0.14
    // The hop's fall, in rad/s^2 about the rear axle. With the hop's kick that is ~0.42 rad of
    // nose-up and ~0.5 s in the air, measured off the formula: max = w^2 / 2G, t = 2w / G.
    static let HOP_G = 9.5
    // What a hop keeps of its speed when the front wheels land: a little bounce, not a second hop.
    static let HOP_REBOUND = 0.25

    // The kicks, as velocities. A `pump` is the whole body up; `nose`/`tail` one end; `left`/`right`
    // one side (a three-wheel dance is these alternating). `hop` lifts the front wheels too.
    private struct Kick { var lift = 0.0, pitch = 0.0, roll = 0.0, hop = 0.0 }
    private static let KICKS: [String: Kick] = [
        "pump": Kick(lift: 2.6),
        "bigPump": Kick(lift: 3.6),
        "nose": Kick(lift: 0.8, pitch: 1.4),
        "tail": Kick(lift: 0.8, pitch: -1.4),
        "left": Kick(lift: 0.5, roll: 1.3),
        "right": Kick(lift: 0.5, roll: -1.3),
        "hop": Kick(lift: 1.2, hop: 2.8),
    ]

    private(set) var state = HydraulicsState()

    private func spring(_ x: Double, _ v: Double, _ target: Double, _ dt: Double) -> (Double, Double) {
        let a = -Hydraulics.K * (x - target) - Hydraulics.DAMP * v
        let v2 = v + a * dt
        return (x + v2 * dt, v2)
    }

    private func step(_ dt: Double) {
        (state.lift, state.vLift) = spring(state.lift, state.vLift, state.rest.lift, dt)
        (state.pitch, state.vPitch) = spring(state.pitch, state.vPitch, state.rest.pitch, dt)
        (state.roll, state.vRoll) = spring(state.roll, state.vRoll, state.rest.roll, dt)
        // The rams end their stroke rather than the spring going on past it.
        if state.lift < Hydraulics.LIFT_MIN { state.lift = Hydraulics.LIFT_MIN; state.vLift = max(0, state.vLift) }
        if state.lift > Hydraulics.LIFT_MAX { state.lift = Hydraulics.LIFT_MAX; state.vLift = min(0, state.vLift) }
        state.pitch = max(-Hydraulics.PITCH_MAX, min(Hydraulics.PITCH_MAX, state.pitch))
        state.roll = max(-Hydraulics.ROLL_MAX, min(Hydraulics.ROLL_MAX, state.roll))
        if state.hop > 0 || state.vHop > 0 {
            state.vHop -= Hydraulics.HOP_G * dt
            state.hop += state.vHop * dt
            if state.hop <= 0 {
                state.hop = 0
                state.vHop = -state.vHop * Hydraulics.HOP_REBOUND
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
    /// Straight back to ride height, nothing moving: a car dissolving in or written off.
    func reset() { state = HydraulicsState() }
    /// Anything still moving?
    func busy() -> Bool {
        state.hop > 0 || abs(state.vLift) + abs(state.vPitch) + abs(state.vRoll) > 1e-3
            || abs(state.lift - state.rest.lift) > 1e-3
    }
}
