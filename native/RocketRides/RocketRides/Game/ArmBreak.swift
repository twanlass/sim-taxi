import Foundation
import simd

// game/armbreak.js: the drawbridge's gate arm snaps when the taxi goes through it. The bar goes, a
// stub stays on the post, and the rest comes apart in striped lengths and splinters thrown the way
// the taxi went; they bounce, slide to a stop lying flat, and shrink away. Scenery: no HP, no score.
//
// The two pools are the kit's, filled by name: `drawbridge-arm-chunks` (one striped length,
// `ARM_CHUNK_LEN` long, stretched per instance) and `drawbridge-arm-splinters` (painted per
// instance). A dead slot is parked at zero scale, as the web parks it. The web throws with
// `Math.random`; here a seeded Rng, so a trace is repeatable.
// `?armbreak=classic` (the old fling) is not ported.

let ARM_STUB_LEN = 0.55
let ARM_CHUNK_LEN = 2.1

private enum AB {
    static let CHUNKS_PER_ARM = 6
    static let SPLINTERS_PER_ARM = 14
    static let GRAVITY = 26.0
    static let CHUNK_CARRY = (0.3, 0.55)
    static let CHUNK_POP = (2.5, 5.5)
    static let CHUNK_SPREAD = 2.2
    static let CHUNK_SPIN = (5.0, 12.0)
    static let SPLINTER_CARRY = (0.15, 0.5)
    static let SPLINTER_POP = (3.0, 8.0)
    static let SPLINTER_SPREAD = 5.0
    static let SPLINTER_SPIN = (14.0, 30.0)
    static let BOUNCE = 0.32
    static let BOUNCE_KEEP = 0.55
    static let REST_VY = 2.0
    static let SLIDE_FRICTION = 14.0
    static let SETTLE_RATE = 10.0
    static let CHUNK_LIFE = 6.0
    static let SPLINTER_LIFE = 3.5
    static let FADE = 0.6
}

/// Where the taxi hit an arm: the way it was going along z, its speed, and where across the road.
struct ArmHit {
    var dir: Double? = nil
    var v: Double = 20
    var x: Double? = nil
}

final class ArmBreak {
    final class Piece {
        let splinter: Bool
        let slot: Int
        var live = false
        var age = 0.0, life = 0.0
        var pos = V3.zero, vel = V3.zero
        var quat = identityQ
        var axis = V3(1, 0, 0)
        var spin = 0.0, sx = 1.0, half = 0.0
        var grounded = false
        init(splinter: Bool, slot: Int) { self.splinter = splinter; self.slot = slot }
    }

    private static let ZERO = compose(.zero, identityQ, .zero)
    private let rng: Rng
    private(set) var pieces: [Piece] = []
    private var chunkSet = InstanceSet(), splinterSet = InstanceSet()

    init(rng: Rng, dark: V3, light: V3) {
        self.rng = rng
        for k in 0..<(AB.CHUNKS_PER_ARM * 2) {
            pieces.append(Piece(splinter: false, slot: k))
            chunkSet.put(k, ArmBreak.ZERO)
        }
        for k in 0..<(AB.SPLINTERS_PER_ARM * 2) {
            pieces.append(Piece(splinter: true, slot: k))
            splinterSet.put(k, ArmBreak.ZERO)
            splinterSet.paint(k, k % 2 == 0 ? dark : light)
        }
        chunkSet.count = AB.CHUNKS_PER_ARM * 2
        splinterSet.count = AB.SPLINTERS_PER_ARM * 2
    }

    private func slot(_ arm: Int, _ splinter: Bool, _ k: Int) -> Piece {
        pieces[splinter ? AB.CHUNKS_PER_ARM * 2 + arm * AB.SPLINTERS_PER_ARM + k : arm * AB.CHUNKS_PER_ARM + k]
    }

    private func range(_ r: (Double, Double)) -> Double { rng.range(r.0, r.1) }

    private func launch(_ p: Piece, _ at: V3, _ quat: Q4, _ dir: Double, _ v: Double, carry: (Double, Double),
                        pop: (Double, Double), spread: Double, spinR: (Double, Double), from: Double) {
        p.live = true
        p.age = 0
        p.grounded = false
        p.pos = at
        p.quat = quat
        let s = at.x - from
        let side = s != 0 ? (s > 0 ? 1.0 : -1.0) : (rng.chance(0.5) ? -1 : 1)
        p.vel = V3(side * rng.next() * spread + (rng.next() - 0.5) * spread * 0.5, range(pop), dir * v * range(carry))
        p.axis = simd_normalize(V3(rng.next() - 0.5, rng.next() - 0.5, rng.next() - 0.5) + V3(1e-6, 0, 0))
        p.spin = range(spinR) * (rng.chance(0.5) ? -1 : 1)
    }

    /// Snap arm `k`: its post at `post`, standing at `angle` about z (BARRIER_DROP upright, 0 across
    /// the road along +x), `len` long.
    func snap(_ k: Int, post: V3, angle: Double, len: Double, hit: ArmHit) {
        let quat = axisAngle(V3(0, 0, 1), angle)
        let along = V3(cos(angle), sin(angle), 0)
        let from = hit.x ?? post.x + len / 2
        let dir = hit.dir ?? 1
        let rest = len - ARM_STUB_LEN
        let n = max(2, min(AB.CHUNKS_PER_ARM, Int((rest / ARM_CHUNK_LEN).rounded())))
        let each = rest / Double(n)
        for c in 0..<AB.CHUNKS_PER_ARM {
            let p = slot(k, false, c)
            if c >= n { p.live = false; continue }
            let at = post + along * (ARM_STUB_LEN + each * (Double(c) + 0.5))
            launch(p, at, quat, dir, hit.v, carry: AB.CHUNK_CARRY, pop: AB.CHUNK_POP, spread: AB.CHUNK_SPREAD,
                   spinR: AB.CHUNK_SPIN, from: from)
            p.sx = each / ARM_CHUNK_LEN
            p.half = 0.16
            p.life = AB.CHUNK_LIFE + rng.next()
        }
        for c in 0..<AB.SPLINTERS_PER_ARM {
            let p = slot(k, true, c)
            let a = min(len, max(ARM_STUB_LEN, (from - post.x) + (rng.next() - 0.5) * 3))
            launch(p, post + along * a, quat, dir, hit.v, carry: AB.SPLINTER_CARRY, pop: AB.SPLINTER_POP,
                   spread: AB.SPLINTER_SPREAD, spinR: AB.SPLINTER_SPIN, from: from)
            p.sx = 0.6 + rng.next() * 0.9
            p.half = 0.045
            p.life = AB.SPLINTER_LIFE + rng.next()
        }
    }

    /// The yaw of the piece's long axis, nothing else.
    private func flatOf(_ q: Q4) -> Q4 {
        let x = quatRotate(q, V3(1, 0, 0))
        return axisAngle(V3(0, 1, 0), atan2(-x.z, x.x))
    }

    func update(_ dt: Double, groundAt: (Double, Double) -> Double) {
        for p in pieces where p.live {
            p.age += dt
            if p.age >= p.life + AB.FADE {
                p.live = false
                put(p, ArmBreak.ZERO)
                continue
            }
            let ground = groundAt(p.pos.x, p.pos.z) + p.half
            if !p.grounded {
                p.vel.y -= AB.GRAVITY * dt
                p.pos += p.vel * dt
                p.quat = multiplyQuaternions(axisAngle(p.axis, p.spin * dt), p.quat)   // premultiply
                if p.pos.y <= ground {
                    p.pos.y = ground
                    if -p.vel.y > AB.REST_VY {
                        p.vel.y = -p.vel.y * AB.BOUNCE
                        p.vel.x *= AB.BOUNCE_KEEP
                        p.vel.z *= AB.BOUNCE_KEEP
                        p.spin *= 0.5
                    } else {
                        p.vel.y = 0
                        p.grounded = true
                    }
                }
            } else {
                let sp = hypot(p.vel.x, p.vel.z)
                let next = max(0, sp - AB.SLIDE_FRICTION * dt)
                if sp > 0 { p.vel.x *= next / sp; p.vel.z *= next / sp }
                p.pos.x += p.vel.x * dt
                p.pos.z += p.vel.z * dt
                // The ground went out from under it: a leaf tipped past what anything lies on.
                if ground < p.pos.y - 0.05 { p.grounded = false } else { p.pos.y = ground }
                p.quat = quatSlerp(p.quat, flatOf(p.quat), min(1, AB.SETTLE_RATE * dt))
            }
            let shrink = p.age <= p.life ? 1 : 1 - (p.age - p.life) / AB.FADE
            put(p, compose(p.pos, p.quat, V3(p.sx * shrink, shrink, shrink)))
        }
    }

    private func put(_ p: Piece, _ m: M4) {
        if p.splinter { splinterSet.put(p.slot, m) } else { chunkSet.put(p.slot, m) }
    }

    var live: [Piece] { pieces.filter { $0.live } }

    /// The two pools, by their names in the scene.
    func instances() -> [String: InstanceSet] {
        ["drawbridge-arm-chunks": chunkSet, "drawbridge-arm-splinters": splinterSet]
    }
}

/// Quaternion.applyToVector3.
private func quatRotate(_ q: Q4, _ v: V3) -> V3 {
    let u = V3(q.x, q.y, q.z)
    let t = 2 * simd_cross(u, v)
    return v + q.w * t + simd_cross(u, t)
}
