import Foundation
import simd

// game/sparks.js: grinding sparks. Short hot streaks thrown back and up from a point, falling under
// gravity and bouncing once or twice on their own floor: a landing's four wheels, a scrape along a
// wall, a bump's seam, a repair. One instanced pool (`sparks`) of unit boxes stretched along each
// spark's velocity. State is in Float32Arrays on the web, so it is here.
//
// LOOK: unlit (MeshBasicMaterial) white, transparent, depthWrite off, AdditiveBlending,
// renderOrder 6, marked emissive 'flame' for the bloom (game/bloom.js markEmissive). The
// per-instance colour is a lerp HOT -> COOL fixed at birth; the per-instance alpha (`aAlpha`)
// multiplies the fragment's alpha.

private let MAX_SPARKS = 192         // 64 of them the power slide's (SlideSparks.swift)
private let LIFE = 0.55              // seconds, before the per-spark jitter
private let SPARK_GRAVITY = 26.0
private let SPARK_DRAG = 2.2         // 1/s, on the horizontal velocity
private let SPARK_RESTITUTION = 0.32
private let SPARK_FRICTION = 0.65
/// A streak is its speed long, clamped: seconds of travel, then the limits in world units.
private let SPARK_LEN = 0.055
private let SPARK_LEN_MIN = 0.35
private let SPARK_LEN_MAX = 1.15
private let SPARK_THICK = 0.13
/// How much of the thrower's own speed the sparks keep (util/carry.js).
private let SPARK_CARRY = 0.45
private let SPARK_LIFT = 0.06

final class Sparks {
    static let poolName = "sparks"
    let rng: Rng
    private(set) var set = InstanceSet()
    private var life = F32Array(MAX_SPARKS), life0 = F32Array(MAX_SPARKS)
    private var px = F32Array(MAX_SPARKS), py = F32Array(MAX_SPARKS), pz = F32Array(MAX_SPARKS)
    private var vx = F32Array(MAX_SPARKS), vy = F32Array(MAX_SPARKS), vz = F32Array(MAX_SPARKS)
    private var floor = F32Array(MAX_SPARKS), thin = F32Array(MAX_SPARKS)
    /// One dummy for the whole pool, as on the web: a spark too slow to aim keeps the quaternion the
    /// previous slot left on it.
    private var dummy = Dummy()
    private static let X_AXIS = V3(1, 0, 0)
    private let HOT: V3, COOL: V3
    private var next = 0

    /// `hot` / `cool` are `color('sparkHot')` / `color('sparkTail')` (ambient.json's palette).
    init(rng: Rng, hot: V3, cool: V3) {
        self.rng = rng
        HOT = hot; COOL = cool
        set.count = MAX_SPARKS
        set.alphas = [Float](repeating: 0, count: MAX_SPARKS)
        dummy.scaleSetScalar(0)
        for slot in 0..<MAX_SPARKS {
            set.put(slot, dummy.matrix)
            set.paint(slot, HOT)
        }
    }
    convenience init(rng: Rng, palette: AmbientData) {
        self.init(rng: rng, hot: palette.color("sparkHot"), cool: palette.color("sparkTail"))
    }

    /// `count` sparks from (x, y, z), thrown back along `yaw` and carried on by `speed`.
    /// `floor` nil is the JS default `floor = y`. `fine` below 1 draws each as a longer, finer streak.
    func burst(_ x: Double, _ y: Double, _ z: Double, _ yaw: Double, _ count: Int = 5, _ speed: Double = 0,
               reach: Double = 1, lift: Double = 1, floor under: Double? = nil, tint: V3? = nil, fine: Double = 1) {
        let under = under ?? y
        let fx = cos(yaw)
        let fz = -sin(yaw)
        let rx = sin(yaw)
        let rz = cos(yaw)
        let carry = carrySpeed(speed) * SPARK_CARRY
        for _ in 0..<max(0, count) {
            let slot = next
            next = (next + 1) % MAX_SPARKS
            let back = rng.range(3.5, 9.5) * reach
            let side = rng.jitter(3.2)
            let up = rng.range(1.2, 4.2) * lift
            life[slot] = LIFE * rng.range(0.65, 1.15)
            life0[slot] = life[slot]
            px[slot] = x + rng.jitter(0.12)
            py[slot] = y + SPARK_LIFT
            pz[slot] = z + rng.jitter(0.12)
            vx[slot] = -fx * back + rx * side + fx * carry
            vy[slot] = up
            vz[slot] = -fz * back + rz * side + fz * carry
            floor[slot] = under
            thin[slot] = fine
            // `tint` is a shower of one colour instead, and none of it hotter.
            set.paint(slot, tint ?? colorLerp(HOT, COOL, rng.next()))
            set.alphas[slot] = 1
        }
    }

    func update(_ dt: Double) {
        for slot in 0..<MAX_SPARKS {
            if life[slot] <= 0 { continue }
            life[slot] -= dt
            let t = 1 - max(0, life[slot]) / life0[slot]
            vy[slot] -= SPARK_GRAVITY * dt
            let keep = exp(-SPARK_DRAG * dt)
            vx[slot] *= keep
            vz[slot] *= keep
            px[slot] += vx[slot] * dt
            py[slot] += vy[slot] * dt
            pz[slot] += vz[slot] * dt
            if py[slot] < floor[slot] {
                py[slot] = floor[slot]
                vy[slot] = abs(vy[slot]) * SPARK_RESTITUTION
                vx[slot] *= SPARK_FRICTION
                vz[slot] *= SPARK_FRICTION
            }
            let speed = jsHypot(vx[slot], vy[slot], vz[slot])
            let len = min(SPARK_LEN_MAX, max(SPARK_LEN_MIN, speed * SPARK_LEN))
            dummy.position = V3(px[slot], py[slot], pz[slot])
            if speed > 0.05 {
                let dir = V3(vx[slot], vy[slot], vz[slot]) / speed
                dummy.quaternion = quatFromUnitVectors(Sparks.X_AXIS, dir)
            }
            dummy.scale = V3(len / thin[slot], SPARK_THICK * thin[slot], SPARK_THICK * thin[slot])
            set.put(slot, dummy.matrix)
            set.alphas[slot] = Float(max(0, 1 - pow(t, 2.4)))
            if life[slot] <= 0 {
                dummy.scaleSetScalar(0)
                set.put(slot, dummy.matrix)
                set.alphas[slot] = 0
            }
        }
    }

    func live() -> Int {
        var n = 0
        for slot in 0..<MAX_SPARKS where life[slot] > 0 { n += 1 }
        return n
    }

    func instances() -> [String: InstanceSet] { [Sparks.poolName: set] }
}
