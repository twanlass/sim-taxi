import Foundation
import simd

// game/wallbreak.js: the rubble off the graveyard wall when the taxi goes through it (city/graveyard.js
// `WALL_SMASH`), and off the headstones and the statue it knocks down inside (`shatter`). Each length
// of wall knocked out comes apart into two blocks of stone and a slab of its coping, thrown on along
// the way the car was going, with a spray of grit. They bounce, slide, lie in the grass for a while
// and shrink away. Scenery, not an obstacle: nothing here is in the collider.
//
// The two pools are the kit's, filled by name: `graveyard-wall-blocks` and `graveyard-wall-grit`,
// each a white unit box coloured and sized per instance. A dead slot is parked at zero scale, as the
// web parks it. The web throws with `Math.random`; here a seeded Rng, so a trace is repeatable.
// How it moves is ArmBreak.swift's to the letter (game/armbreak.js): one world, one gravity.

private enum WB {
    /// Blocks per length knocked out: two of its wall and one of its coping.
    static let BLOCKS_PER_CHUNK = 3
    static let GRIT_PER_CHUNK = 10
    // Enough for two holes at once at five lengths a hole, the most a square hit takes (`HOLE_MAX`).
    static let MAX_BLOCKS = 36
    static let MAX_GRIT = 120
    static let GRAVITY = 26.0            // armbreak's, which is the roadworks cones'
    // Thrown along the car's travel at this share of its speed, plus a pop off the bumper and a
    // spread either side.
    static let BLOCK_CARRY = (0.35, 0.65)
    static let BLOCK_POP = (4.0, 9.0)
    static let BLOCK_SPREAD = 2.4
    static let BLOCK_SPIN = (4.0, 10.0)  // rad/s
    static let GRIT_CARRY = (0.2, 0.7)
    static let GRIT_POP = (5.0, 13.0)
    static let GRIT_SPREAD = 7.0
    static let GRIT_SPIN = (10.0, 24.0)
    static let BOUNCE = 0.28
    static let BOUNCE_KEEP = 0.5
    static let REST_VY = 2.0
    static let SLIDE_FRICTION = 16.0
    static let SETTLE_RATE = 10.0
    // Longer on the ground than the arms' pieces (6s): the hole it came out of is still there.
    static let BLOCK_LIFE = 12.0
    static let GRIT_LIFE = 3.5
    static let FADE = 0.8
}


final class WallBreak {
    final class Piece {
        let grit: Bool
        let slot: Int
        var live = false
        var age = 0.0, life = 0.0
        var pos = V3.zero, vel = V3.zero
        var quat = identityQ
        var axis = V3(1, 0, 0)
        var spin = 0.0
        var size = V3(1, 1, 1)
        var half = 0.0
        var grounded = false
        init(grit: Bool, slot: Int) { self.grit = grit; self.slot = slot }
    }

    private static let ZERO = compose(.zero, identityQ, .zero)
    private let rng: Rng
    private let stone: V3, cap: V3
    private var blocks: [Piece] = []
    private var grit: [Piece] = []
    private var blockSet = InstanceSet(), gritSet = InstanceSet()
    // Round-robin, so a third hole takes the oldest rubble rather than finding none.
    private var nextBlock = 0
    private var nextGrit = 0

    /// `createWallBreak({ stone, cap })`: the wall's two colours (`graveWall`, `graveWallCap`).
    init(rng: Rng, stone: V3, cap: V3) {
        self.rng = rng; self.stone = stone; self.cap = cap
        for k in 0..<WB.MAX_BLOCKS {
            blocks.append(Piece(grit: false, slot: k))
            blockSet.put(k, WallBreak.ZERO)
            blockSet.paint(k, stone)
        }
        for k in 0..<WB.MAX_GRIT {
            grit.append(Piece(grit: true, slot: k))
            gritSet.put(k, WallBreak.ZERO)
            gritSet.paint(k, stone)
        }
        blockSet.count = WB.MAX_BLOCKS
        gritSet.count = WB.MAX_GRIT
    }

    private func range(_ r: (Double, Double)) -> Double { r.0 + rng.next() * (r.1 - r.0) }

    private func launch(_ p: Piece, _ x: Double, _ y: Double, _ z: Double, _ yaw: Double, _ colour: V3, _ size: V3,
                        _ dx: Double, _ dz: Double, _ v: Double, carry: (Double, Double), pop: (Double, Double),
                        spread: Double, spinR: (Double, Double), life: Double) {
        p.live = true
        p.age = 0
        p.grounded = false
        p.pos = V3(x, y, z)
        p.quat = axisAngle(V3(0, 1, 0), yaw)
        p.size = size
        p.half = size.y / 2
        p.life = life + rng.next()
        let sx = -dz
        let sz = dx
        let side = (rng.next() - 0.5) * 2 * spread
        let ahead = v * range(carry)
        p.vel = V3(dx * ahead + sx * side, range(pop), dz * ahead + sz * side)
        p.axis = simd_normalize(V3(rng.next() - 0.5, rng.next() - 0.5, rng.next() - 0.5) + V3(1e-6, 0, 0))
        p.spin = range(spinR) * (rng.next() < 0.5 ? -1 : 1)
        if p.grit { gritSet.paint(p.slot, colour) } else { blockSet.paint(p.slot, colour) }
    }

    private func takeBlock() -> Piece { let p = blocks[nextBlock]; nextBlock = (nextBlock + 1) % WB.MAX_BLOCKS; return p }
    private func takeGrit() -> Piece { let p = grit[nextGrit]; nextGrit = (nextGrit + 1) % WB.MAX_GRIT; return p }

    /// Bring down `pieces` (what `GraveWall.smash` answered) for a car going (dx, dz) at `v`.
    func smash(_ pieces: [WallPiece], dx: Double, dz: Double, v: Double, _ d: WallDims) {
        for c in pieces {
            let yaw = c.alongX ? 0 : Double.pi / 2
            // Two blocks of the wall, end to end, and the coping slab off the top.
            for k in 0..<WB.BLOCKS_PER_CHUNK {
                let p = takeBlock()
                let copeSlab = k == 2
                let off = copeSlab ? 0 : (Double(k) - 0.5) * c.len * 0.5
                let x = c.cx + (c.alongX ? off : 0)
                let z = c.cz + (c.alongX ? 0 : off)
                // Broken stone is never quite the length it was cut: each block a little short and uneven.
                let size = copeSlab
                    ? V3(c.len * range((0.7, 1)), d.copeH, d.copeW * range((0.75, 1)))
                    : V3(c.len * 0.5 * range((0.75, 0.95)), d.wallH * range((0.4, 0.6)), d.thick * range((0.8, 1)))
                let y = copeSlab ? d.foot + d.wallH + d.copeH / 2 : d.foot + d.wallH * (k == 0 ? 0.3 : 0.65)
                launch(p, x, y, z, yaw + range((-0.2, 0.2)), copeSlab ? cap : stone, size, dx, dz, v,
                       carry: WB.BLOCK_CARRY, pop: WB.BLOCK_POP, spread: WB.BLOCK_SPREAD, spinR: WB.BLOCK_SPIN, life: WB.BLOCK_LIFE)
            }
            for _ in 0..<WB.GRIT_PER_CHUNK {
                let p = takeGrit()
                let s = range((0.08, 0.18))
                let off = (rng.next() - 0.5) * c.len
                let y = d.foot + rng.next() * d.wallH
                let yaw = rng.next() * Double.pi
                let colour = rng.next() < 0.3 ? cap : stone
                launch(p, c.cx + (c.alongX ? off : 0), y, c.cz + (c.alongX ? 0 : off), yaw, colour, V3(s, s, s), dx, dz, v,
                       carry: WB.GRIT_CARRY, pop: WB.GRIT_POP, spread: WB.GRIT_SPREAD, spinR: WB.GRIT_SPIN, life: WB.GRIT_LIFE)
            }
        }
    }

    /// Break one standing thing (a headstone, the statue) that was `h` tall and `w` across, its foot
    /// at `foot`, into `count` blocks of `colour` and a spray of grit, thrown on along (dx, dz) at `v`.
    func shatter(_ x: Double, _ z: Double, dx: Double, dz: Double, v: Double, foot: Double, h: Double, w: Double,
                 colour: V3, count: Int = 3) {
        for k in 0..<count {
            let p = takeBlock()
            let size = V3(w * range((0.35, 0.6)), (h / Double(count)) * range((0.8, 1.2)), w * range((0.25, 0.45)))
            let yaw = rng.next() * Double.pi
            launch(p, x, foot + (h * (Double(k) + 0.5)) / Double(count), z, yaw, colour, size, dx, dz, v,
                   carry: WB.BLOCK_CARRY, pop: WB.BLOCK_POP, spread: WB.BLOCK_SPREAD, spinR: WB.BLOCK_SPIN, life: WB.BLOCK_LIFE)
        }
        for _ in 0..<(count * 5) {
            let p = takeGrit()
            let g = range((0.08, 0.16))
            let px = x + (rng.next() - 0.5) * w
            let py = foot + rng.next() * h
            let pz = z + (rng.next() - 0.5) * w
            let yaw = rng.next() * Double.pi
            launch(p, px, py, pz, yaw, colour, V3(g, g, g), dx, dz, v,
                   carry: WB.GRIT_CARRY, pop: WB.GRIT_POP, spread: WB.GRIT_SPREAD, spinR: WB.GRIT_SPIN, life: WB.GRIT_LIFE)
        }
    }

    /// The yaw of the piece's long axis, nothing else.
    private func flatOf(_ q: Q4) -> Q4 {
        let x = wbRotate(q, V3(1, 0, 0))
        return axisAngle(V3(0, 1, 0), atan2(-x.z, x.x))
    }

    func update(_ dt: Double, groundAt: (Double, Double) -> Double) {
        for p in blocks + grit where p.live {
            p.age += dt
            if p.age >= p.life + WB.FADE {
                p.live = false
                put(p, WallBreak.ZERO)
                continue
            }
            let ground = groundAt(p.pos.x, p.pos.z) + p.half
            if !p.grounded {
                p.vel.y -= WB.GRAVITY * dt
                p.pos += p.vel * dt
                p.quat = multiplyQuaternions(axisAngle(p.axis, p.spin * dt), p.quat)   // premultiply
                if p.pos.y <= ground {
                    p.pos.y = ground
                    if -p.vel.y > WB.REST_VY {
                        p.vel.y = -p.vel.y * WB.BOUNCE
                        p.vel.x *= WB.BOUNCE_KEEP
                        p.vel.z *= WB.BOUNCE_KEEP
                        p.spin *= 0.5
                    } else {
                        p.vel.y = 0
                        p.grounded = true
                    }
                }
            } else {
                let sp = hypot(p.vel.x, p.vel.z)
                let next = max(0, sp - WB.SLIDE_FRICTION * dt)
                if sp > 0 { p.vel.x *= next / sp; p.vel.z *= next / sp }
                p.pos.x += p.vel.x * dt
                p.pos.z += p.vel.z * dt
                // Off a kerb: down onto the road below it.
                if ground < p.pos.y - 0.05 { p.grounded = false } else { p.pos.y = ground }
                p.quat = quatSlerp(p.quat, flatOf(p.quat), min(1, WB.SETTLE_RATE * dt))
            }
            let shrink = p.age <= p.life ? 1 : 1 - (p.age - p.life) / WB.FADE
            put(p, compose(p.pos, p.quat, p.size * shrink))
        }
    }

    private func put(_ p: Piece, _ m: M4) {
        if p.grit { gritSet.put(p.slot, m) } else { blockSet.put(p.slot, m) }
    }

    /// Pieces in the air or on the ground, for the tools.
    var live: [Piece] { (blocks + grit).filter { $0.live } }

    /// All of it gone at once.
    func clear() {
        for p in blocks + grit { p.live = false; put(p, WallBreak.ZERO) }
    }

    /// The two pools, by their names in the scene.
    func instances() -> [String: InstanceSet] {
        ["graveyard-wall-blocks": blockSet, "graveyard-wall-grit": gritSet]
    }
}

/// Quaternion.applyToVector3.
private func wbRotate(_ q: Q4, _ v: V3) -> V3 {
    let u = V3(q.x, q.y, q.z)
    let t = 2 * simd_cross(u, v)
    return v + q.w * t + simd_cross(u, t)
}
