import Foundation
import simd

// game/spray.js: water off the tyres. Two kinds of particle in one instanced pool (`spray`): a
// mist puff that hangs, swells and fades behind the wheel, and a few hard droplets thrown up and
// back that fall under gravity and die on the road. State in Float32Arrays, as on the web.
//
// LOOK: MeshLambertMaterial `waterSpray` with emissive `waterSprayGlow`, flatShading, transparent,
// depthWrite off, renderOrder 3; the per-instance alpha (`aAlpha`) multiplies the fragment's alpha.
// No instance colour.

private let MAX = 512
private let MIST_LIFE = 0.7
private let MIST_ALPHA = 0.42
private let MIST_FROM = 0.35
private let MIST_TO = 2.4
private let MIST_GRAVITY = 3.5
private let MIST_DRAG = 2.2
private let DROP_LIFE = 0.5
private let DROP_ALPHA = 0.85
private let DROP_SIZE = 0.3
private let DROP_GRAVITY = 15.0
private let SQUASH = 0.6
let SPRAY_ROAD_Y = 0.25

final class Spray {
    static let poolName = "spray"
    let rng: Rng
    private(set) var set = InstanceSet()
    private var life = F32Array(MAX), span = F32Array(MAX)
    private var px = F32Array(MAX), py = F32Array(MAX), pz = F32Array(MAX)
    private var vx = F32Array(MAX), vy = F32Array(MAX), vz = F32Array(MAX)
    private var spin = F32Array(MAX), grow = F32Array(MAX), floor = F32Array(MAX)
    private var drop = [UInt8](repeating: 0, count: MAX)
    private var dummy = Dummy()
    private var next = 0

    init(rng: Rng) {
        self.rng = rng
        set.count = MAX
        set.alphas = [Float](repeating: 0, count: MAX)
        dummy.scaleSetScalar(0)
        for slot in 0..<MAX { set.put(slot, dummy.matrix) }
    }

    private func take() -> Int {
        let slot = next
        next = (next + 1) % MAX
        spin[slot] = rng.range(0, Double.pi * 2)
        return slot
    }

    /// Water thrown from (x, z) by a tyre going `speed` along `yaw`. `amount` 0...1.5 scales how
    /// much and how hard; `side` (-1, 0, 1) leans it outward from that side of the car.
    func add(_ x: Double, _ z: Double, _ yaw: Double, _ speed: Double, _ amount: Double, _ side: Double = 0, _ y: Double = SPRAY_ROAD_Y) {
        if amount <= 0 { return }
        let fx = cos(yaw), fz = -sin(yaw)
        let rx = sin(yaw), rz = cos(yaw)
        let keep = speed * 0.35
        let mists = amount > 0.5 ? 2 : 1
        for _ in 0..<mists {
            let slot = take()
            drop[slot] = 0
            life[slot] = MIST_LIFE * rng.range(0.8, 1.2)
            span[slot] = life[slot]
            px[slot] = x + rng.jitter(0.2)
            py[slot] = y
            pz[slot] = z + rng.jitter(0.2)
            let back = rng.range(0.8, 2) * (0.6 + amount)
            let out = side * rng.range(0.2, 1) + rng.jitter(0.4)
            vx[slot] = fx * (keep - back) + rx * out
            vz[slot] = fz * (keep - back) + rz * out
            vy[slot] = rng.range(1.4, 2.6) * (0.6 + 0.6 * amount)
            grow[slot] = rng.range(0.8, 1.2) * (0.7 + 0.5 * amount)
            floor[slot] = y
            set.alphas[slot] = Float(MIST_ALPHA)
        }
        let drops = Int(jsRound(1 + 3 * amount))
        for _ in 0..<drops {
            let slot = take()
            drop[slot] = 1
            life[slot] = DROP_LIFE * rng.range(0.7, 1.2)
            span[slot] = life[slot]
            px[slot] = x + rng.jitter(0.15)
            py[slot] = y + 0.1
            pz[slot] = z + rng.jitter(0.15)
            let back = rng.range(1, 3) * (0.5 + amount)
            let out = side * rng.range(0.3, 1.6) + rng.jitter(0.5)
            vx[slot] = fx * (keep - back) + rx * out
            vz[slot] = fz * (keep - back) + rz * out
            vy[slot] = rng.range(3, 5.5) * (0.6 + 0.5 * amount)
            grow[slot] = rng.range(0.7, 1.3)
            floor[slot] = y
            set.alphas[slot] = Float(DROP_ALPHA)
        }
    }

    func update(_ dt: Double) {
        for slot in 0..<MAX {
            if life[slot] <= 0 { continue }
            life[slot] -= dt
            let t = 1 - max(0, life[slot]) / span[slot]
            px[slot] += vx[slot] * dt
            py[slot] += vy[slot] * dt
            pz[slot] += vz[slot] * dt
            if drop[slot] != 0 {
                vy[slot] -= DROP_GRAVITY * dt
            } else {
                vy[slot] -= MIST_GRAVITY * dt
                let k = exp(-MIST_DRAG * dt)
                vx[slot] *= k
                vz[slot] *= k
            }
            if py[slot] < floor[slot] {
                py[slot] = floor[slot]
                vy[slot] = 0
                if drop[slot] != 0 { life[slot] = 0 }
            }
            dummy.position = V3(px[slot], py[slot], pz[slot])
            if drop[slot] != 0 {
                let s = DROP_SIZE * grow[slot]
                dummy.rotationSet(0, spin[slot], 0)
                dummy.scale = V3(s, s, s)
                set.alphas[slot] = Float(DROP_ALPHA * min(1, (1 - t) * 3))
            } else {
                let s = (MIST_FROM + (MIST_TO - MIST_FROM) * t.squareRoot()) * grow[slot]
                dummy.rotationSet(0, spin[slot], 0)
                dummy.scale = V3(s * 1.15, s * SQUASH, s)
                set.alphas[slot] = Float(MIST_ALPHA * pow(1 - t, 1.4))
            }
            if life[slot] <= 0 {
                dummy.scaleSetScalar(0)
                set.alphas[slot] = 0
            }
            set.put(slot, dummy.matrix)
        }
    }

    func live() -> Int {
        var n = 0
        for slot in 0..<MAX where life[slot] > 0 { n += 1 }
        return n
    }

    func instances() -> [String: InstanceSet] { [Spray.poolName: set] }
}
