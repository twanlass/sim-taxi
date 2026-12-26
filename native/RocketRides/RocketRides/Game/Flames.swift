import Foundation
import simd

// game/flames.js: the kickoff burst. A short gout of flame puffs out of the tailpipe when a drift
// pays or a spin kicks: thrown back hard, dragged to a stop, swelling and fading in under a second.
// One instanced pool (`flames`). State is in Float32Arrays on the web, so it is here.
//
// LOOK: unlit (MeshBasicMaterial) '#FF8A2A', transparent, depthWrite off, AdditiveBlending,
// renderOrder 6, marked emissive 'flame' for the bloom. No per-instance colour; the per-instance
// alpha (`aAlpha`) multiplies the fragment's alpha.

private let MAX_FLAMES = 64
private let LIFE = 0.76
private let START_SIZE = 0.36
private let END_SIZE = 1.1
private let DRAG = 4.2

final class Flames {
    static let poolName = "flames"
    let rng: Rng
    private(set) var set = InstanceSet()
    private var life = F32Array(MAX_FLAMES), life0 = F32Array(MAX_FLAMES)
    private var px = F32Array(MAX_FLAMES), py = F32Array(MAX_FLAMES), pz = F32Array(MAX_FLAMES)
    private var vx = F32Array(MAX_FLAMES), vy = F32Array(MAX_FLAMES), vz = F32Array(MAX_FLAMES)
    private var spin = F32Array(MAX_FLAMES), tilt = F32Array(MAX_FLAMES), wide = F32Array(MAX_FLAMES)
    private var dummy = Dummy()
    private var next = 0

    init(rng: Rng) {
        self.rng = rng
        set.count = MAX_FLAMES
        set.alphas = [Float](repeating: 0, count: MAX_FLAMES)
        dummy.scaleSetScalar(0)
        for slot in 0..<MAX_FLAMES { set.put(slot, dummy.matrix) }
    }

    /// `count` puffs out of (x, y, z), thrown back along `yaw`.
    func burst(_ x: Double, _ y: Double, _ z: Double, _ yaw: Double, _ count: Int = 16) {
        let bx = -cos(yaw)
        let bz = sin(yaw)
        let sx = sin(yaw)
        let sz = cos(yaw)
        for _ in 0..<max(0, count) {
            let slot = next
            next = (next + 1) % MAX_FLAMES
            let back = rng.range(5, 9)
            let side = rng.jitter(1.4)
            let up = rng.range(0.4, 1.4)
            life[slot] = LIFE * rng.range(0.7, 1.1)
            life0[slot] = life[slot]
            px[slot] = x + rng.jitter(0.12)
            py[slot] = y + rng.jitter(0.08)
            pz[slot] = z + rng.jitter(0.12)
            vx[slot] = bx * back + sx * side
            vy[slot] = up
            vz[slot] = bz * back + sz * side
            spin[slot] = rng.range(0, Double.pi * 2)
            tilt[slot] = rng.range(-2.5, 2.5)
            wide[slot] = rng.range(0.75, 1.25)
            set.alphas[slot] = 1
        }
    }

    func update(_ dt: Double) {
        for slot in 0..<MAX_FLAMES {
            if life[slot] <= 0 { continue }
            life[slot] -= dt
            let t = 1 - max(0, life[slot]) / life0[slot]
            px[slot] += vx[slot] * dt
            py[slot] += vy[slot] * dt
            pz[slot] += vz[slot] * dt
            let drag = exp(-DRAG * dt)
            vx[slot] *= drag
            vz[slot] *= drag
            spin[slot] += tilt[slot] * dt
            let size = START_SIZE + (END_SIZE - START_SIZE) * min(1, t * 2.2)
            dummy.position = V3(px[slot], py[slot], pz[slot])
            dummy.rotationSet(tilt[slot] * 0.3, spin[slot], 0)
            dummy.scale = V3(size * wide[slot], size, size)
            set.put(slot, dummy.matrix)
            set.alphas[slot] = Float(t < 0.12 ? t / 0.12 : pow(1 - t, 1.6))
            if life[slot] <= 0 {
                dummy.scaleSetScalar(0)
                set.put(slot, dummy.matrix)
                set.alphas[slot] = 0
            }
        }
    }

    func instances() -> [String: InstanceSet] { [Flames.poolName: set] }
}

/// main.js `barkFlames(car)`: the one-shot bark of fire out of the exhaust, the tailpipe's or both of
/// the hot rod's side pipes'.
extension Flames {
    func bark(_ car: Car) {
        let p = car.sidePipes ?? SidePipes(back: TAXI_TAILPIPE_BACK, height: TAXI_TAILPIPE_HEIGHT, side: 0, splay: 0)
        for s in p.side > 0 ? [-p.side, p.side] : [0] {
            burst(car.x - cos(car.yaw) * p.back + sin(car.yaw) * s, p.height,
                  car.z + sin(car.yaw) * p.back + cos(car.yaw) * s, car.yaw + jsSign(s) * p.splay)
        }
    }
}
