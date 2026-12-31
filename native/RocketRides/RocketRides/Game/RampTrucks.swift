import Foundation
import simd

// game/ramptruck.js: the parked ramp trucks. A flatbed with its bed tilted down to the road, half up on the
// pavement and coned off, that traffic goes round (`setParkedRigs`, Sim/Traffic.swift) and the taxi drives up and
// launches off (`ramps` in FreeDrive.swift, `planRampAir` in Sim/Air.swift). One a city, in the same place
// all run. Where they stand needs the built city, so the plan is baked: Data/game.json `rampTrucks`, with
// each one's capsule in `capsules`. The trucks are the kit's own `ramp-trucks`; what runs here is the cones and the
// amber beacon flashing on each cab (`lit`, which Game.swift's `pose` puts on the kit's `ramp-truck-beacon`s).

/// What free driving launches off (game/ramptruck.js `rampTruckLaunches`), and the lane it is parked in.
struct RampLaunch {
    var x: Double, z: Double, dx: Double, dz: Double
    var lip: Double, y0: Double, th: Double, laneOff: Double
    var window: AirWindow
    /// Its place in the plan, which its capsule carries (`FreeCapsule.rig`).
    var rig: Int
    /// The lane it stands in, and from where to where along it: what traffic goes round.
    var lane: String, s0: Double, s1: Double
    /// How far out of the middle of its lane that is, and how far the truck leans, half up on the pavement.
    var skirt: Double, roll: Double
}

/// geometry/roadworks.js.
private let CONE_REST_Y = 0.31
/// The ramp's toe, along the lane.
private let TOE_S = 2.6
/// Along the lane, across it from the truck's middle (+ is the kerb), and whether it has been knocked over.
private let CONES: [(s: Double, side: Double, tipped: Bool)] = [(0.4, -1.0, false), (1.95, -1.6, false), (1.3, -0.55, true)]
private let CONE_STRAY = 0.14
private let CONE_KNOCK = 1.65
private let CONE_G = 26.0
/// Once the taxi is this far off, somebody has stood them up again.
private let CONE_BACK = 70.0
/// geometry/garbage.js `beaconLit`: the garbage truck's own flash (Game/Garbage.swift).
private let BEACON_HZ = 2.5

final class RampTrucks {
    static let poolName = "ramp-truck-cones"
    struct Home { var x: Double, z: Double, yaw: Double, tipped: Bool, lie: Double }
    struct Cone {
        let home: Home
        var x = 0.0, y = 0.0, z = 0.0, vx = 0.0, vy = 0.0, vz = 0.0, spin = 0.0, turn = 0.0
        var axis = V3(1, 0, 0)
        var down = false, still = true, bounces = 0
        init(_ h: Home) { home = h }
    }
    let plan: [RampLaunch]
    private(set) var cones: [Cone] = []
    private(set) var set = InstanceSet()
    var onKnock: (_ v: Double) -> Void = { _ in }
    /// The lamps on the cabs, all the time.
    private(set) var lit = true
    private var clock = 0.0
    private let rng: Rng

    init(plan: [RampLaunch], rng: Rng) {
        self.plan = plan
        self.rng = rng
        for p in plan {
            for c in CONES {
                let h = c.s - TOE_S + rng.jitter(CONE_STRAY)
                let b = c.side + rng.jitter(CONE_STRAY)
                // The axis a tipped one fell about: across the view, so it lies side on and not base first.
                let lie = Double.pi / 4 + rng.jitter(0.5)
                cones.append(Cone(Home(x: p.x + p.dx * h - p.dz * b, z: p.z + p.dz * h + p.dx * b, yaw: rng.range(0, 6.28), tipped: c.tipped, lie: lie)))
            }
        }
        reset()
    }

    private func write() {
        set.count = cones.count
        for (n, c) in cones.enumerated() {
            set.put(n, compose(V3(c.x, c.y, c.z), multiplyQuaternions(axisAngle(c.axis, c.turn), axisAngle(V3(0, 1, 0), c.home.yaw)), V3(1, 1, 1)))
        }
    }

    private func stand(_ n: Int) {
        let h = cones[n].home
        cones[n].x = h.x
        cones[n].z = h.z
        // One lying down can still be hit, so it is not `down`.
        cones[n].y = h.tipped ? CONE_REST_Y : 0
        cones[n].turn = h.tipped ? Double.pi / 2 : 0
        cones[n].down = false
        cones[n].still = true
        cones[n].bounces = 0
        cones[n].axis = V3(cos(h.lie), 0, sin(h.lie))
    }

    func reset() {
        for n in cones.indices { stand(n) }
        write()
    }

    /// Off the front of the taxi: up, on the way it was going, and out to whichever side it was hit from.
    private func knock(_ n: Int, _ taxi: Car) {
        var c = cones[n]
        let fx = cos(taxi.yaw), fz = -sin(taxi.yaw)
        let to = jsSign((c.x - taxi.x) * -fz + (c.z - taxi.z) * fx)
        let out = to != 0 ? to : 1
        let v = min(26, abs(taxi.v))
        let side = out * rng.range(2.5, 5.5)
        c.vx = fx * v * 0.55 - fz * side
        c.vz = fz * v * 0.55 + fx * side
        c.vy = min(12, 4 + v * rng.range(0.22, 0.34))
        // End over end, about the axis square to the way it was thrown.
        c.axis = v3Normalize(V3(c.vz, 0, -c.vx))
        c.spin = rng.range(9, 15)
        c.turn = 0
        c.down = true
        c.still = false
        c.bounces = 0
        cones[n] = c
        onKnock(v)
    }

    private func fly(_ n: Int, _ dt: Double) {
        var c = cones[n]
        defer { cones[n] = c }
        c.vy -= CONE_G * dt
        c.x += c.vx * dt
        c.z += c.vz * dt
        c.y += c.vy * dt
        c.turn += c.spin * dt
        if c.y > CONE_REST_Y || c.vy > 0 { return }
        c.y = CONE_REST_Y
        c.bounces += 1
        if c.bounces < 3 && c.vy < -3 {
            c.vy *= -0.38
            c.vx *= 0.5
            c.vz *= 0.5
            c.spin *= 0.5
            return
        }
        // Onto its side: the nearest quarter turn that lies flat, eased to by the slide.
        let flat = Double.pi / 2 + jsRound((c.turn - Double.pi / 2) / Double.pi) * Double.pi
        let k = min(1, dt * 14)
        c.vy = 0
        c.spin = 0
        c.turn += (flat - c.turn) * k
        let drag = exp(-6 * dt)
        c.vx *= drag
        c.vz *= drag
        if jsHypot(c.vx, c.vz) < 0.1 && abs(flat - c.turn) < 0.01 { c.still = true }
    }

    func update(_ dt: Double, _ taxi: Car) {
        if dt <= 0 || cones.isEmpty { return }
        clock += dt
        lit = Int((clock * BEACON_HZ * 2).rounded(.down)) % 2 == 0
        var moved = false
        let low = airborneHeight(taxi) < 0.9 && abs(taxi.v) > 2 && !taxi.staged
        for n in cones.indices {
            let gap = jsHypot(cones[n].x - taxi.x, cones[n].z - taxi.z)
            if !cones[n].down {
                if low && gap < CONE_KNOCK { knock(n, taxi); moved = true }
            } else if !cones[n].still {
                fly(n, dt)
                moved = true
            } else if gap > CONE_BACK {
                stand(n)
                moved = true
            }
        }
        if moved { write() }
    }

    func instances() -> [String: InstanceSet] { cones.isEmpty ? [:] : [RampTrucks.poolName: set] }
}
