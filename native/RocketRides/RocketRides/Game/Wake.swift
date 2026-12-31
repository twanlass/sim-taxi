import Foundation
import simd

// game/wake.js: the foam a boat leaves, as a pool of motes on one instanced mesh (`boat-wake` under
// `boats`). Two arms spread off the stern at the Kelvin angle and a churn of bigger motes trails down
// the middle; each mote swells and thins over its span and is gone. The web keeps a mote's numbers in
// Float32Arrays and does its arithmetic in doubles read back from them, so the pool here is `[Float]`
// with the same reads and the same stores: the instance matrices come out bit for bit.

enum WakeK {
    static let MAX_FOAM = 256
    static let LIFE = 2.4
    static let SPAWN_STEP = 0.5
    static let CHURN_EVERY = 2
    /// tan of the Kelvin half-angle (19.47°): how fast an arm mote leaves the track, per unit of boat speed.
    static let KELVIN = 0.354
    /// How far an arm opens round the bend, where it cannot be held to a bank at one z.
    static let BEND_SPREAD = 2.6
    static let ARM_OFF = 1.0
    static let ARM_SIZE = [0.38, 1.05]
    static let CHURN_SIZE = [0.6, 1.45]
    static let FLAT = 0.16
    static let FOAM_LIFT = 0.02
    static let HEAD_ALPHA = 0.36
    static let CHURN_DRIFT = 1.2
    static let DRIFT_K = 2.4
    static let SPAN_JITTER = [0.8, 1.15]
    static func armOff(_ boat: Boat) -> Double { max(ARM_OFF, boat.beam / 2 - 0.1) }
}
private typealias K = WakeK

final class Wake {
    let size = K.MAX_FOAM
    private let rng: Rng
    private let fade: (Double) -> Double

    private var age = [Float](repeating: 0, count: K.MAX_FOAM)
    private var span = [Float](repeating: 0, count: K.MAX_FOAM)
    private var x0 = [Float](repeating: 0, count: K.MAX_FOAM)
    private var z0 = [Float](repeating: 0, count: K.MAX_FOAM)
    private var xRate = [Float](repeating: 0, count: K.MAX_FOAM)
    private var zRate = [Float](repeating: 0, count: K.MAX_FOAM)
    private var zLim = [Float](repeating: 0, count: K.MAX_FOAM)
    private var drift = [Float](repeating: 0, count: K.MAX_FOAM)
    private var from = [Float](repeating: 0, count: K.MAX_FOAM)
    private var to = [Float](repeating: 0, count: K.MAX_FOAM)
    private var wide = [Float](repeating: 0, count: K.MAX_FOAM)
    private var spin = [Float](repeating: 0, count: K.MAX_FOAM)
    private var dim = [Float](repeating: 0, count: K.MAX_FOAM)

    /// The mesh's instance matrices, column-major, 16 a mote (`mesh.instanceMatrix`): the renderer
    /// uploads these to `boat-wake`. A dead mote is scaled to nothing where it last stood.
    private(set) var matrices: [Float]
    /// LOOK: each mote's opacity (the web's `aAlpha` instance attribute, multiplied into the unlit
    /// material's alpha; the mesh is transparent, writes no depth, and draws at renderOrder -1).
    private(set) var alphas = [Float](repeating: 0, count: K.MAX_FOAM)
    /// Set when `update` rewrote anything, as the web's `needsUpdate`.
    private(set) var touched = false

    private var next = 0
    private(set) var laid = 0
    // The web's `dummy`: an Object3D whose position and rotation outlive each use, which is where a
    // dead mote's zero-scale matrix gets its translation from.
    private var dummyP = SIMD3<Double>(0, 0, 0)
    private var dummyQ = SIMD4<Double>(0, 0, 0, 1)

    init(rng: Rng, fade: @escaping (Double) -> Double) {
        self.rng = rng; self.fade = fade
        matrices = [Float](repeating: 0, count: K.MAX_FOAM * 16)
        for slot in 0..<K.MAX_FOAM { put(slot, compose(dummyP, dummyQ, SIMD3(0, 0, 0))) }
    }

    private func put(_ slot: Int, _ m: M4) { for k in 0..<16 { matrices[slot * 16 + k] = Float(m[k]) } }

    // A mote stops at the bank rather than climbing it: the wall is where the water ends.
    private func bankFor(_ side: Double, _ half: Double, _ x: Double) -> Double {
        let e = Sandbar.shoreAt(x)
        return side > 0 ? e.z1 - half : e.z0 + half
    }

    @discardableResult
    private func lay(_ x: Double, _ z: Double, _ dir: Double, _ speed: Double, _ side: Double, _ born: Double = 0, _ off: Double = K.ARM_OFF) -> Int {
        let slot = next
        next = (next + 1) % K.MAX_FOAM
        laid += 1
        let arm = side != 0
        let rate = arm ? side * K.KELVIN * speed * rng.range(0.75, 1.3) : rng.jitter(0.12)
        span[slot] = Float(K.LIFE * rng.range(K.SPAN_JITTER[0], K.SPAN_JITTER[1]))
        age[slot] = Float(born)
        x0[slot] = Float(x)
        z0[slot] = Float(z + (arm ? side * off : rng.jitter(0.3)))
        zRate[slot] = Float(rate)
        drift[slot] = Float(arm ? 0 : -dir * K.CHURN_DRIFT * rng.range(0.7, 1.2))
        from[slot] = Float((arm ? K.ARM_SIZE[0] : K.CHURN_SIZE[0]) * rng.range(0.85, 1.15))
        to[slot] = Float((arm ? K.ARM_SIZE[1] : K.CHURN_SIZE[1]) * rng.range(0.85, 1.15))
        zLim[slot] = Float(bankFor(rate >= 0 ? 1 : -1, Double(to[slot]) / 2, x))
        wide[slot] = Float(rng.range(0.8, 1.35))
        spin[slot] = Float(rng.range(0, .pi * 2))
        dim[slot] = Float(fade(x))
        // Round the bend the arms open across the way the boat is heading there rather than across the map.
        let slope = Sandbar.boatSlope(x)
        xRate[slot] = 0
        if slope != 0 {
            let c = 1 / jsHypot(1, slope)
            let off0 = Double(z0[slot]) - z
            x0[slot] = Float(x - slope * c * off0)
            z0[slot] = Float(z + c * off0)
            xRate[slot] = Float(-slope * c * rate)
            zRate[slot] = Float(c * rate)
            zLim[slot] = rate >= 0 ? .infinity : -.infinity
            drift[slot] = Float(Double(drift[slot]) * c)
        }
        return slot
    }

    private func step(_ boat: Boat, _ count: Int) {
        let sx = boat.x - boat.dir * boat.len / 2
        lay(sx, boat.z + Sandbar.boatSwing(sx), boat.dir, boat.speed, -1, 0, K.armOff(boat))
        lay(sx, boat.z + Sandbar.boatSwing(sx), boat.dir, boat.speed, 1, 0, K.armOff(boat))
        if count % K.CHURN_EVERY == 0 { lay(sx, boat.z + Sandbar.boatSwing(sx), boat.dir, boat.speed, 0) }
    }

    /// A boat moved `moved` this step: lay a row of motes every SPAWN_STEP of travel.
    func follow(_ boat: Boat, _ moved: Double) {
        boat.foam.carry += moved
        var n = 0
        while n < 6 && boat.foam.carry >= K.SPAWN_STEP {
            boat.foam.carry -= K.SPAWN_STEP
            step(boat, boat.foam.count)
            boat.foam.count += 1
            n += 1
        }
        // A boat that jumped (placed, or held then released) does not owe the pool its whole trail.
        if boat.foam.carry > K.SPAWN_STEP { boat.foam.carry = 0 }
    }

    /// A finished trail behind a boat placed mid-river (the web's shot mode; `Boats.settle`).
    func prime(_ boat: Boat) {
        let steps = Int((K.LIFE * K.SPAN_JITTER[0] * boat.speed / K.SPAWN_STEP).rounded(.down))
        if steps >= 0 {
            for k in 0...steps {
                let back = Double(steps - k) * K.SPAWN_STEP
                let sx = boat.x - boat.dir * (back + boat.len / 2)
                let born = back / boat.speed
                lay(sx, boat.z + Sandbar.boatSwing(sx), boat.dir, boat.speed, -1, born, K.armOff(boat))
                lay(sx, boat.z + Sandbar.boatSwing(sx), boat.dir, boat.speed, 1, born, K.armOff(boat))
                if k % K.CHURN_EVERY == 0 { lay(sx, boat.z + Sandbar.boatSwing(sx), boat.dir, boat.speed, 0, born) }
            }
        }
        boat.foam.carry = 0
        boat.foam.count = steps + 1
        update(0)
    }

    func update(_ dt: Double) {
        touched = false
        for slot in 0..<K.MAX_FOAM {
            if age[slot] >= span[slot] { continue }
            touched = true
            age[slot] = Float(Double(age[slot]) + dt)
            let a = Double(age[slot])
            let t = min(1, a / Double(span[slot]))
            let spread = xRate[slot] == 0 ? a : min(a, K.BEND_SPREAD / jsHypot(Double(xRate[slot]), Double(zRate[slot])))
            var z = Double(z0[slot]) + Double(zRate[slot]) * spread
            z = zRate[slot] >= 0 ? min(z, Double(zLim[slot])) : max(z, Double(zLim[slot]))
            // The churn is thrown back off the screw and slows: an exponential approach, not a glide.
            let across = Double(x0[slot]) + Double(xRate[slot]) * spread
            let x = drift[slot] == 0 ? across
                : across + Double(drift[slot]) * (1 - exp(-K.DRIFT_K * a)) / K.DRIFT_K
            let size = Double(from[slot]) + (Double(to[slot]) - Double(from[slot])) * t
            dummyP = SIMD3(x, River.waterHeightAt(x) + K.FOAM_LIFT + size * K.FLAT * 0.5, z)
            // rotation.set(0, spin, 0), 'XYZ': a quaternion about Y alone.
            let half = Double(spin[slot]) / 2
            dummyQ = SIMD4(0, sin(half), 0, cos(half))
            put(slot, compose(dummyP, dummyQ, SIMD3(size * Double(wide[slot]), size * K.FLAT, size)))
            alphas[slot] = Float(K.HEAD_ALPHA * pow(1 - t, 1.6) * Double(dim[slot]))
            if a >= Double(span[slot]) {
                put(slot, compose(dummyP, dummyQ, SIMD3(0, 0, 0)))
                alphas[slot] = 0
            }
        }
    }

    func live() -> Int {
        var n = 0
        for slot in 0..<K.MAX_FOAM where age[slot] < span[slot] { n += 1 }
        return n
    }
}
