import Foundation
import simd

// game/dust.js: tyre dust. Low-poly puffs thrown off the rear axle while the taxi boosts, a ring of
// them where something lands or wrecks. One instanced pool (`dust`): each puff lives ~1 s, drifting
// back and up from the wheel, growing and fading. Its state is in Float32Arrays on the web, so it
// is here (`F32Array`), and the puff's matrix is `dummy.updateMatrix()` as three composes it.
//
// LOOK: MeshLambertMaterial, white, flatShading, transparent, depthWrite off, renderOrder 3; the
// per-instance alpha (`aAlpha`) multiplies the fragment's alpha, the per-instance colour is the tint.

private let MAX_PUFFS = 200
private let LIFE = 1.05                 // seconds
private let START_ALPHA = 0.62
/// Size at birth and at death, before the per-puff `grow`.
private let START_SIZE = 0.5
private let END_SIZE = 2.3
/// Squashed flat: a puff is a low cloud hugging the road, not a ball.
private let SQUASH = 0.55
// The wreck's own cloud (`wreckSmoke`).
private let WRECK_COUNT = 24
private let WRECK_POWER = 1.15
private let WRECK_RING = 3.0
private let WRECK_LINGER = 1.5
private let WRECK_START_SIZE = 1.2
private let WRECK_CARRY = 0.5
let DUST_ROAD_Y = 0.3

final class Dust {
    static let poolName = "dust"
    let rng: Rng
    private let wreckSmokeTint: V3
    private(set) var set = InstanceSet()
    private var life = F32Array(MAX_PUFFS), span = F32Array(MAX_PUFFS)
    // Public so a burst's caller can push a puff it just added (the JS closes over these arrays).
    var px = F32Array(MAX_PUFFS), py = F32Array(MAX_PUFFS), pz = F32Array(MAX_PUFFS)
    var vx = F32Array(MAX_PUFFS), vy = F32Array(MAX_PUFFS), vz = F32Array(MAX_PUFFS)
    private var spin = F32Array(MAX_PUFFS), tilt = F32Array(MAX_PUFFS), wide = F32Array(MAX_PUFFS)
    private var grow = F32Array(MAX_PUFFS), from = F32Array(MAX_PUFFS), drag = F32Array(MAX_PUFFS)
    private var opaque = F32Array(MAX_PUFFS, fill: 1)
    private var dummy = Dummy()
    private var next = 0
    private static let WHITE = V3(1, 1, 1)

    /// `wreckSmoke` is `color('wreckSmoke')` (ambient.json's palette).
    init(rng: Rng, wreckSmoke: V3) {
        self.rng = rng
        wreckSmokeTint = wreckSmoke
        set.count = MAX_PUFFS
        set.alphas = [Float](repeating: 0, count: MAX_PUFFS)
        dummy.scaleSetScalar(0)
        for slot in 0..<MAX_PUFFS {
            set.put(slot, dummy.matrix)
            set.paint(slot, Dust.WHITE)
        }
    }

    /// One puff at (x, z), kicked back along `yaw`. `tint` is a linear colour (three's
    /// `tintColor.set(tint)`), nil for white.
    @discardableResult
    func add(_ x: Double, _ z: Double, _ yaw: Double, _ scale: Double = 1, _ spread: Double = 0.35, tint: V3? = nil,
             y: Double = DUST_ROAD_Y, drift: Double = 1, opacity: Double = 1, startSize: Double = START_SIZE) -> Int {
        let slot = next
        next = (next + 1) % MAX_PUFFS
        set.paint(slot, tint ?? Dust.WHITE)
        span[slot] = LIFE * (scale > 1 ? 1.5 : 1)
        life[slot] = span[slot]
        px[slot] = x + rng.jitter(spread)
        py[slot] = y
        pz[slot] = z + rng.jitter(spread)
        // The argument order is the draw order: range before jitter, as JS evaluates left to right.
        let bx = -cos(yaw) * rng.range(0.6, 1.6)
        vx[slot] = (bx + rng.jitter(0.7)) * scale * drift
        vy[slot] = rng.range(0.7, 1.5) * scale
        let bz = sin(yaw) * rng.range(0.6, 1.6)
        vz[slot] = (bz + rng.jitter(0.7)) * scale * drift
        spin[slot] = rng.range(0, Double.pi * 2)
        tilt[slot] = rng.range(-1, 1)
        wide[slot] = rng.range(0.85, 1.3)
        grow[slot] = scale
        from[slot] = startSize
        drag[slot] = 0
        opaque[slot] = opacity
        set.alphas[slot] = Float(min(1, START_ALPHA * opacity))
        return slot
    }

    /// A ring of puffs thrown outward: a landing, a wreck.
    func burst(_ x: Double, _ z: Double, _ yaw: Double, _ count: Int = 26, _ power: Double = 1, tint: V3? = nil,
               ring: Double = 0, linger: Double = 1, startSize: Double = START_SIZE, y: Double = DUST_ROAD_Y, carry: Double = 0) {
        let carryX = cos(yaw) * carry
        let carryZ = -sin(yaw) * carry
        for n in 0..<count {
            let spread = ring > 0 ? ring * 0.35 : 1.35 * power
            // JS evaluates `add`'s arguments left to right: the yaw's jitter, then the scale's range.
            let addYaw = yaw + rng.jitter(1.4)
            let addScale = rng.range(1.9, 3.1) * power
            let slot = add(x, z, addYaw, addScale, spread, tint: tint, y: y)
            let bearing = Double(n) / Double(count) * Double.pi * 2 + rng.jitter(0.45)
            let out = rng.range(4.5, 10.5) * power
            let start = ring > 0 ? ring * rng.range(0.55, 1.15) : 0
            px[slot] += cos(bearing) * start
            pz[slot] += sin(bearing) * start
            vx[slot] = cos(bearing) * out + carryX
            vz[slot] = sin(bearing) * out + carryZ
            vy[slot] = rng.range(1.6, 3.4) * power
            drag[slot] = 3.4
            span[slot] *= linger
            life[slot] = span[slot]
            from[slot] = startSize
        }
    }

    /// The cloud a wreck throws, carried on along the crash's own heading.
    func wreckSmoke(_ x: Double, _ z: Double, _ yaw: Double = 0, _ speed: Double = 0) {
        burst(x, z, yaw, WRECK_COUNT, WRECK_POWER, tint: wreckSmokeTint, ring: WRECK_RING, linger: WRECK_LINGER,
              startSize: WRECK_START_SIZE, carry: carrySpeed(speed) * WRECK_CARRY)
    }

    func update(_ dt: Double) {
        for slot in 0..<MAX_PUFFS {
            if life[slot] <= 0 { continue }
            life[slot] -= dt
            let t = 1 - max(0, life[slot]) / span[slot]
            px[slot] += vx[slot] * dt
            py[slot] += vy[slot] * dt
            pz[slot] += vz[slot] * dt
            vy[slot] -= 0.6 * dt
            if drag[slot] > 0 {
                let keep = exp(-drag[slot] * dt)
                vx[slot] *= keep
                vz[slot] *= keep
            }
            spin[slot] += tilt[slot] * dt
            let size = (from[slot] + (END_SIZE - from[slot]) * t) * grow[slot]
            dummy.position = V3(px[slot], py[slot], pz[slot])
            dummy.rotationSet(tilt[slot] * 0.4, spin[slot], 0)
            dummy.scale = V3(size * wide[slot], size * SQUASH, size)
            set.put(slot, dummy.matrix)
            set.alphas[slot] = Float(min(1, pow(max(0, 1 - t), 1.6) * START_ALPHA * opaque[slot]))
            if life[slot] <= 0 {
                dummy.scaleSetScalar(0)
                set.put(slot, dummy.matrix)
                set.alphas[slot] = 0
            }
        }
    }

    func instances() -> [String: InstanceSet] { [Dust.poolName: set] }
}
