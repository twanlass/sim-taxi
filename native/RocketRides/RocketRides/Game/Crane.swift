import Foundation
import simd

// city/crane.js `update`: the tower crane's working cycle. It slews to a new heading with the
// trolley running along the jib, hangs there, inches the trolley, hangs again, and plans the next
// four moves when those run out; the load swings as a damped pendulum off the trolley's own
// accelerations, and the two aircraft lamps blink. The site is the city's (ambient.json `crane`),
// the moves are the run's (`makeRng(runSeed + 547)`), drawn here in the web's order. The meshes
// are the kit's: `crane-slew` > `crane-trolley-group` > `crane-pendulum` > `crane-rope`, `crane-load`.

let CRANE_REACH = 10.0           // crane.js `REACH`
private let BLINK = 1.5
private let BLINK_ON = 0.6
private let SLING = 1.0
private let BEAM_H = 0.42
private let DROP_UP = 1.4
private let ARC = 1.05

final class Crane {
    struct Pose { var yaw: Double, r: Double, drop: Double }
    struct Move { var dur: Double; var yaw: Double?; var r: Double? }

    let rng: Rng
    private let centre: Double
    private let half: Double
    private(set) var state: Pose
    private var moves: [Move] = []
    private var move: Move? = nil
    private var from: Pose
    private var t = 0.0
    private(set) var clock = 0.0
    private(set) var sway = (a: 0.0, va: 0.0, b: 0.0, vb: 0.0)
    private var prev: (yaw: Double, r: Double, vyaw: Double, vr: Double)
    private(set) var spin: Double
    /// `lamps.material.color.setScalar(...)`: 1 lit, 0.12 between blinks. The web builds it at white.
    private(set) var lampLevel = 1.0

    /// `createCrane(city.crane, makeRng(runSeed + 547))`; nil when the city has no crane.
    init?(site: AmbientSection, rng: Rng) {
        guard site.exists else { return nil }
        self.rng = rng
        let jibY = site["jibY"].num, roof = site["roof"].num
        let drop = max(DROP_UP, jibY - (roof + 1) - (0.6 + SLING + BEAM_H))
        // `site.away ?? rng.range(0, 2π)`: a site hemmed in on one side swings over the other.
        centre = site["away"].optNum ?? rng.range(0, Double.pi * 2)
        half = site["awayIsNull"].bool ? Double.pi * 0.9 : ARC
        let yaw = centre + rng.range(-half, half)
        state = Pose(yaw: yaw, r: CRANE_REACH - 1.2, drop: drop)
        from = state
        prev = (state.yaw, state.r, 0, 0)
        spin = rng.range(0, Double.pi * 2)
    }

    private func heading() -> Double { centre + rng.range(-half, half) }
    private func plan() {
        var yaw = heading()
        var k = 0
        while k < 6 && abs(yaw - state.yaw) < half * 0.66 { yaw = heading(); k += 1 }
        // The literal's draws, in order: dur, r; dur; dur, r; dur.
        let d0 = rng.range(6, 9), r0 = rng.range(CRANE_REACH - 2.6, CRANE_REACH - 0.9)
        let d1 = rng.range(4, 7)
        let d2 = rng.range(2.5, 4), r2 = rng.range(CRANE_REACH - 2.6, CRANE_REACH - 0.9)
        let d3 = rng.range(3, 6)
        moves = [Move(dur: d0, yaw: yaw, r: r0),   // slew
                 Move(dur: d1),                   // dangle
                 Move(dur: d2, r: r2),            // inch
                 Move(dur: d3)]                   // dangle
    }
    private func ease(_ k: Double) -> Double { k * k * k * (k * (k * 6 - 15) + 10) }

    func update(_ dtIn: Double) {
        let dt = min(dtIn, 0.1)
        if dt <= 0 { return }
        if move == nil {
            if moves.isEmpty { plan() }
            move = moves.removeFirst()
            from = state
            t = 0
        }
        let m = move!
        t += dt
        clock += dt
        lampLevel = jsFmod(clock, BLINK) < BLINK_ON ? 1 : 0.12
        let k = ease(min(1, t / m.dur))
        if let yaw = m.yaw { state.yaw = from.yaw + (yaw - from.yaw) * k }
        if let r = m.r { state.r = from.r + (r - from.r) * k }
        if t >= m.dur { move = nil }
        // The load: a pendulum driven by the trolley's acceleration, radial and tangential.
        let vyaw = (state.yaw - prev.yaw) / dt
        let vr = (state.r - prev.r) / dt
        let ayaw = (vyaw - prev.vyaw) / dt
        let ar = (vr - prev.vr) / dt
        let radial = ar - state.r * vyaw * vyaw + 0.25 * sin(clock * 1.31)
        let tangential = state.r * ayaw + 2 * vr * vyaw + 0.35 * sin(clock * 0.83 + 1.7)
        prev = (state.yaw, state.r, vyaw, vr)
        let len = state.drop + SLING
        let g = 9.8
        let damp = 0.18
        func step(_ ang: Double, _ vel: Double, _ accel: Double) -> (Double, Double) {
            let acc = -(g / len) * ang - damp * vel - accel / len
            let nv = vel + acc * dt
            return (threeClamp(ang + nv * dt, -0.35, 0.35), nv)
        }
        (sway.a, sway.va) = step(sway.a, sway.va, radial)
        (sway.b, sway.vb) = step(sway.b, sway.vb, -tangential)
        spin += sin(t * 0.4) * 0.08 * dt
    }

    // `apply()`: what the web writes to its objects.
    /// `slew.rotation.y`.
    var slewYaw: Double { -state.yaw }
    /// `pendulum.rotation.set(sway.b, 0, sway.a)`.
    var pendulumQ: Q4 { quatEuler(sway.b, 0, sway.a) }

    func pose(kit: Kit) {
        guard let slew = kit.node("crane-slew") else { return }
        slew.setEuler(0, slewYaw, 0)
        kit.node("crane-trolley-group", under: slew)?.setPosition(state.r, 0, 0)
        kit.node("crane-pendulum", under: slew)?.setEuler(sway.b, 0, sway.a)
        kit.node("crane-rope", under: slew)?.scale.y = Float(state.drop)
        if let load = kit.node("crane-load", under: slew) {
            load.position.y = Float(-state.drop)
            load.setEuler(0, spin, 0)
        }
        // The lamps are unlit and vertex-coloured; the material colour multiplies them.
        kit.node("crane-lamps", under: slew)?.tint = SIMD3(repeating: Float(lampLevel))
    }
}
