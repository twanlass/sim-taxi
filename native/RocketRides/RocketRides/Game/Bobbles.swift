import Foundation
import simd

// The sombrero's balls (shop part `sombrero`): geometry/bobbles.js, a ball on a string at each of fourteen places
// round the rim, and game/bobbles.js, what swings them on the street. The garage swings them off its lift
// (GarageRoom.swift). Like Fez.swift there is no kit in here. PartsMesh.swift hands the renderer the swung mesh.

/// `BOBBLES`, `BOBBLE_MAX`, `BOBBLE_IN`.
enum BOBBLES { static let count = 14, r = 1.21, y = 0.28, most = 1.35, inward = 0.3 }

/// Round the rim from the front of the hat over its right side.
private let AT: [(c: Double, s: Double)] = (0..<BOBBLES.count).map { k in
    let a = Double(k) / Double(BOBBLES.count) * Double.pi * 2
    return (cos(a), sin(a))
}

/// `[x, z]` radians off straight down, a pair a ball, in the hat's own space.
let BOBBLES_STILL = [Double](repeating: 0, count: BOBBLES.count * 2)

/// `swingBobbles`: the kit has them hanging straight down, one after another, the same number of corners each.
struct Bobbles {
    let positions: [Float], normals: [Float]
    func swung(_ lean: [Double]) -> (positions: [Float], normals: [Float]) {
        var p = positions, n = normals
        let each = positions.count / 3 / BOBBLES.count
        for k in 0..<BOBBLES.count {
            let x = lean[k * 2], z = lean[k * 2 + 1]
            let a = hypot(x, z)
            let ux = a > 1e-6 ? x / a : 1, uz = a > 1e-6 ? z / a : 0
            let c = cos(a), s = sin(a)
            let px = AT[k].c * BOBBLES.r, pz = AT[k].s * BOBBLES.r
            func turn(_ v: inout [Float], _ i: Int, _ ox: Double, _ oy: Double, _ oz: Double) {
                let dx = Double(v[i * 3]) - ox, dy = Double(v[i * 3 + 1]) - oy, dz = Double(v[i * 3 + 2]) - oz
                // Along the lean and up: straight down goes out along it.
                let u = dx * ux + dz * uz
                let w = u * c - dy * s - u
                v[i * 3] = Float(ox + dx + ux * w)
                v[i * 3 + 1] = Float(oy + u * s + dy * c)
                v[i * 3 + 2] = Float(oz + dz + uz * w)
            }
            for i in (k * each)..<((k + 1) * each) {
                turn(&p, i, px, BOBBLES.y, pz)
                if n.count == p.count { turn(&n, i, 0, 0, 0) }
            }
        }
        return (p, n)
    }
}

/// `createBobbleSwing`: the balls as pendulums. `x`, `z` is where they are all pulled, radians; `spin` how fast the car
/// turns, `twist` how hard that is changing, and `kick` a landing. Each has its own beat, or they read as one hoop.
final class BobbleSwing {
    private(set) var lean = BOBBLES_STILL
    private let springs: [PartSpring] = (0..<BOBBLES.count * 2).map { PartSpring(k: 135 + 38 * sin(Double($0 >> 1) * 2.4), c: 3.4) }

    @discardableResult
    func step(_ dt: Double, x: Double = 0, z: Double = 0, spin: Double = 0, twist: Double = 0, kick: Double = 0) -> [Double] {
        let fling = min(1.1, spin * spin * 0.035)
        let drag = max(-0.9, min(0.9, twist * 0.03))
        for k in 0..<BOBBLES.count {
            let c = AT[k].c, s = AT[k].s
            let sx = springs[k * 2], sz = springs[k * 2 + 1]
            // A landing throws each its own way, mostly out.
            let thrown = kick * (0.6 + 0.5 * sin(Double(k) * 3.1))
            sx.v += c * thrown
            sz.v += s * thrown
            // Out from the middle as it spins, and left behind along the rim as it speeds up.
            var lx = sx.step(x + c * fling - s * drag, dt)
            var lz = sz.step(z + s * fling + c * drag, dt)
            let out = lx * c + lz * s
            if out < -BOBBLES.inward {
                // Against the brim, and off it again.
                let back = -BOBBLES.inward - out
                lx += c * back; lz += s * back
                let v = sx.v * c + sz.v * s
                if v < 0 { sx.v -= c * v * 1.4; sz.v -= s * v * 1.4 }
            }
            let far = hypot(lx, lz)
            if far > BOBBLES.most { lx *= BOBBLES.most / far; lz *= BOBBLES.most / far }
            sx.x = lx; lean[k * 2] = lx
            sz.x = lz; lean[k * 2 + 1] = lz
        }
        return lean
    }

    func reset() { springs.forEach { $0.reset() }; lean = BOBBLES_STILL }
}

/// game/bobbles.js `createBobbles`: back at speed and fluttering, forward under the brakes, to the outside of a turn,
/// and up off a landing. It does nothing else.
final class BobbleRide {
    private let taxi: Car
    private let fitted: () -> Bool
    private let way: () -> Double
    private let pose: ([Double]) -> Void
    private let forces: CarForces
    private let swing = BobbleSwing()
    private var yaw: Double, spin = 0.0, clock = 0.0

    /// - height: the drawn taxi's y, for the kerbs and landings. `way` -1 when the hat faces the back of the car.
    init(taxi: Car, height: @escaping () -> Double, fitted: @escaping () -> Bool, way: @escaping () -> Double, pose: @escaping ([Double]) -> Void) {
        self.taxi = taxi; self.fitted = fitted; self.way = way; self.pose = pose
        forces = CarForces(taxi, height: height)
        yaw = taxi.yaw
    }

    func update(_ dt: Double) {
        if !fitted() || !(dt > 0) { yaw = taxi.yaw; return }
        clock += dt
        forces.update(dt)
        let (along, side, jolt) = (forces.along, forces.side, forces.jolt)
        let was = spin
        let turned = atan2(sin(taxi.yaw - yaw), cos(taxi.yaw - yaw)) / dt
        spin += (max(-9, min(9, turned)) - spin) * (1 - exp(-dt * 12))
        yaw = taxi.yaw
        let gust = max(0, min(1, (abs(taxi.v) - 2) / 22))
        let wind = taxi.crashed ? 0 : gust * gust * (3 - 2 * gust)
        let air = airborneHeight(taxi) > 0.25 ? 1.0 : 0
        let facing = way()
        let x = facing * (-0.62 * wind - along * 0.02 + 0.1 * wind * sin(clock * 17))
        let z = facing * (side * 0.024 + 0.08 * wind * sin(clock * 13))
        pose(swing.step(dt, x: x, z: z, spin: spin + 4.5 * air, twist: (spin - was) / dt, kick: abs(jolt) * 0.9))
    }

    func reset() { forces.reset(); swing.reset(); yaw = taxi.yaw; spin = 0 }
}
