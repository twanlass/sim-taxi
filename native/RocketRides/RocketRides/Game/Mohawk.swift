import Foundation
import simd

// The mohawk (shop part `mohawk`): geometry/mohawk.js, the crest and how a spike of it bends, and game/mohawk.js,
// what bends them. The shaved head is one of the shop's hats. Like PartsRig.swift there is no kit in here, so
// tools/partstrace builds it and traces it against the web's. PartsMesh.swift hands the renderer the bent hair.

/// How far a spike's end is turned toward the back of the car and to its right, radians.
struct SpikeBend { var back = 0.0, side = 0.0 }

/// geometry/mohawk.js `SPIKES`: where on the head, and radians back from straight up. The rest of a row is in the kit's mesh.
private let SPIKES: [(k: Double, back: Double)] = [
    (0.3, -1.0), (0.54, -0.6), (0.77, -0.24), (1.0, 0.1), (1.23, 0.45), (1.46, 0.82), (1.7, 1.24),
]
let SPIKE_COUNT = SPIKES.count
private let ROWS = 9, SIDES = 12
private enum HEAD { static let long = 0.62, high = 0.6 }
/// `headAt`: the head's outline from the side, 0 the brow to 2 the nape.
private func headAt(_ k: Double) -> (x: Double, y: Double) {
    let a = min(1, k <= 1 ? k : 2 - k) * Double.pi / 2
    return ((k <= 1 ? 1 : -1) * HEAD.long * pow(cos(a), 0.64), HEAD.high * sin(a))
}

/// `crestIdle`: standing about, `clock` seconds in and `since` seconds after it was dropped on.
func crestIdle(_ clock: Double, since: Double = .infinity) -> [SpikeBend] {
    // Up on end while it falls, and set ringing where it lands.
    let ring = since < 0 ? -0.16 : 0.5 * exp(-5 * since) * cos(24 * min(since, 9))
    return (0..<SPIKE_COUNT).map { n in
        let late = Double(n)
        return SpikeBend(back: ring + 0.03 * sin(clock * 1.7 - late * 0.6), side: 0.02 * sin(clock * 1.3 - late * 0.8))
    }
}

/// The crest, straight as `crestGeometry` builds it, and `bendCrest`.
struct Crest {
    private let roots: [V3], spike: [Int], u: [Double], off: [V3], facing: [V3]

    init(positions: [Float], normals: [Float]) {
        let count = positions.count / 3, each = max(1, count / SPIKE_COUNT)
        let feet = SPIKES.map { s -> V3 in
            let at = headAt(s.k)
            return V3(at.x + sin(s.back) * 0.1, at.y - cos(s.back) * 0.1, 0)
        }
        let owner = (0..<count).map { min(SPIKE_COUNT - 1, $0 / each) }
        roots = feet
        spike = owner
        // Rows of quads, two triangles each, and a last row of single ones that meet at the end.
        u = (0..<count).map { i in
            let k = i % each, row = k / (SIDES * 6)
            let far = row < ROWS - 1 ? [2, 4, 5].contains(k % 6) : (k - (ROWS - 1) * SIDES * 6) % 3 == 2
            return Double(row + (far ? 1 : 0)) / Double(ROWS)
        }
        off = (0..<count).map { V3(Double(positions[$0 * 3]), Double(positions[$0 * 3 + 1]), Double(positions[$0 * 3 + 2])) - feet[owner[$0]] }
        facing = normals.count == positions.count
            ? (0..<count).map { V3(Double(normals[$0 * 3]), Double(normals[$0 * 3 + 1]), Double(normals[$0 * 3 + 2])) } : []
    }

    /// `way` -1 for a hat facing the back of the car, on the ejector seat.
    func bent(_ poses: [SpikeBend], way: Double) -> (positions: [Float], normals: [Float]) {
        var positions = [Float](repeating: 0, count: u.count * 3)
        var normals = [Float](repeating: 0, count: facing.isEmpty ? 0 : u.count * 3)
        let turns = poses.map { p -> (axis: V3, most: Double) in
            let axis = V3(p.side * way, 0, p.back * way), most = v3Length(axis)
            return most > 1e-6 ? (axis * (1 / most), most) : (V3(0, 0, 1), most)
        }
        for i in 0..<u.count {
            let (axis, most) = turns[spike[i]]
            let half = most * u[i] / 2, s = sin(half)
            let q = Q4(axis.x * s, axis.y * s, axis.z * s, cos(half))
            let p = applyQuaternion(off[i], q) + roots[spike[i]]
            positions[i * 3] = Float(p.x); positions[i * 3 + 1] = Float(p.y); positions[i * 3 + 2] = Float(p.z)
            if facing.isEmpty { continue }
            let n = applyQuaternion(facing[i], q)
            normals[i * 3] = Float(n.x); normals[i * 3 + 1] = Float(n.y); normals[i * 3 + 2] = Float(n.z)
        }
        return (positions, normals)
    }
}

/// game/mohawk.js `createMohawk`: swept back by speed, thrown over in turns, on end in the air. It does nothing else.
final class Mohawk {
    private let taxi: Car
    private let fitted: () -> Bool
    private let pose: ([SpikeBend]) -> Void
    private let forces: CarForces
    // Looser toward the nape, so a turn runs down the crest as a wave.
    private let spikes = (0..<SPIKE_COUNT).map { n -> (back: PartSpring, side: PartSpring) in
        let t = Double(n) / Double(SPIKE_COUNT - 1)
        return (PartSpring(k: 170 - 70 * t, c: 8.5 - 2 * t, min: -0.7, max: 1.15), PartSpring(k: 150 - 80 * t, c: 6.5 - 2 * t, min: -1.05, max: 1.05))
    }
    private var shown = [SpikeBend](repeating: SpikeBend(), count: SPIKE_COUNT)
    private var clock = 0.0

    /// - height: the drawn taxi's y, for the kerbs and landings.
    init(taxi: Car, height: @escaping () -> Double, fitted: @escaping () -> Bool, pose: @escaping ([SpikeBend]) -> Void) {
        self.taxi = taxi; self.fitted = fitted; self.pose = pose
        forces = CarForces(taxi, height: height)
    }

    func update(_ dt: Double) {
        if !fitted() || !(dt > 0) { return }
        clock += dt
        forces.update(dt)
        let (along, side, jolt) = (forces.along, forces.side, forces.jolt)
        let gust = max(0, min(1, (abs(taxi.v) - 2) / 22))
        let wind = taxi.crashed ? 0 : gust * gust * (3 - 2 * gust)
        let air = airborneHeight(taxi) > 0.25 ? 1.0 : 0
        for (n, s) in spikes.enumerated() {
            let late = Double(n), t = late / Double(SPIKE_COUNT - 1)
            let flutter = sin(clock * 23 - late * 0.9)
            s.back.v += jolt * 0.5 * (1 + t)
            // The front of it takes the wind; the back is laid back already.
            let swept = (0.62 - 0.3 * t) * wind * (1 - 0.8 * air) - 0.12 * air
            s.back.step(swept + along * 0.013 + 0.05 * wind * flutter, dt)
            s.side.step(side * 0.024 + 0.05 * wind * sin(clock * 17 - late * 1.1), dt)
            shown[n] = SpikeBend(back: s.back.x, side: s.side.x)
        }
        pose(shown)
    }

    func reset() {
        forces.reset()
        for s in spikes { s.back.reset(); s.side.reset() }
    }
}
