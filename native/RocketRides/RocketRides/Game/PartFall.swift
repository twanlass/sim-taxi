import Foundation
import simd

// game/partfall.js: worn out parts coming off in the garage. A part marked `shift` (Upgrades.swift) is good until
// the next visit: the taxi rolls onto the lift wearing it, rusted and dull, the bounce of the lift going up shakes
// it off, and it lands on the floor, lies there, and crumbles away as the cards come up. The reasons are in the web
// file. Space here is the room's: the floor is y = 0 and the lift's middle the origin.
//
// The rust is the kit's own mesh with its colours rewritten (`patches`), so the taxi wears the same meshes until
// they let go, and what falls are clones of its nodes under the room.

/// Seconds into the visit: they let go, they start to go, they are gone.
let PART_FALL = (at: 1.28, crumble: 2.75, gone: 3.75)

private let G = 20.0, STEP = 1.0 / 240
private let BOUNCE = 0.36, BOUNCE_MIN = 1.2, GRIP = 0.45
/// A wheel on its edge is leant on until it lies down, and one that is nearly flat is slowed.
private let LEAN = 30.0, SETTLE = 10.0
/// The walls and how near the front of the stage they may come to rest, room units.
private let WITHIN = (x0: -6.6, x1: 6.0, z0: -4.6, z1: 6.0)

/// palette.js `GARAGE_ROOM`.
private let RUST = CM.color(0xA34F22), RUST_DARK = CM.color(0x4E2716), DIRT = CM.color(0x8C7A62)
private func smooth(_ a: Double, _ b: Double, _ v: Double) -> Double {
    let u = CM.clamp((v - a) / (b - a), 0, 1)
    return u * u * (3 - 2 * u)
}
/// Blotches: smooth noise about 0, by place, so corners that share one agree.
private func blotch(_ x: Double, _ y: Double, _ z: Double) -> Double {
    let a = sin(x * 5.3 + 1.7 * sin(z * 4.1 + 0.6))
    let b = sin(y * 6.1 + 1.9 * sin(x * 3.7 + 2.1))
    let c = sin(z * 5.7 + 1.6 * sin(y * 4.3 + 4.2))
    return (a + b + c) / 3
}
/// `c`, a surface's colour at `p`, left out in the rain for a shift.
func weathered(_ c: V3, at p: V3) -> V3 {
    let grey = c.x * 0.3 + c.y * 0.59 + c.z * 0.11
    func mix(_ a: V3, _ b: V3, _ t: Double) -> V3 { a + (b - a) * t }
    // Rubber does not rust. It goes grey, and keeps the dirt.
    if grey < 0.12 && c.max() - c.min() < 0.02 {
        return mix(V3(0.075, 0.072, 0.07), DIRT, 0.5 * smooth(0.02, 0.4, blotch(p.z * 1.6 + 5, p.x * 1.6, p.y * 1.6 + 2)))
    }
    // Bleached first, then rust over it in patches with a darker heart, then road dirt in the speckle between.
    var out = mix(c, V3(repeating: grey), 0.45) * 0.72
    let n = blotch(p.x, p.y, p.z)
    out = mix(out, RUST, smooth(-0.12, 0.22, n) * 0.88)
    out = mix(out, RUST_DARK, smooth(0.3, 0.6, n) * 0.75)
    return mix(out, DIRT, 0.3 * smooth(0, 0.45, blotch(p.z * 2.3 + 5, p.x * 2.3, p.y * 2.3 + 2)))
}

final class PartFall {
    /// One mesh of a part, by its node's name. `body` is the one it falls with, itself for the lead.
    private struct Piece { let id: String, name: String, body: String, from: KitNode, copy: KitNode }
    /// Goes in the dust as the rest let go.
    private static let DUST = "taxi-part-monster-frame"
    private static let PARTS: [(id: String, name: String, body: String)] =
        ["front-left", "front-right", "rear-left", "rear-right"].map { ("monster", "taxi-part-monster-\($0)", "taxi-part-monster-\($0)") }
            + [("glove", "taxi-part-glove-fist", "taxi-part-glove-fist"), ("glove", "taxi-part-glove-spring", "taxi-part-glove-fist"),
               ("glove", "taxi-part-glove-plate", "taxi-part-glove-plate"), ("bar", "taxi-part-bar", "taxi-part-bar")]
    struct Body {
        var p: V3, q: Q4, v: V3, w: V3
        let inv: V3, points: [V3], wheel: Double, reach: Double
        var thud = 0.0
        fileprivate let parts: [(copy: KitNode, at: V3, q: Q4)]
    }

    private let kit: Kit, pieces: [Piece], taxi: KitNode
    private(set) var bodies: [Body] = []
    /// The parts worn into this visit, rusted from the moment it opens; empty once they are gone.
    private(set) var ids: [String] = []
    private(set) var falling = false
    private var clock = 0.0, crumbs = 0.0
    var rand: () -> Double = { mathRandom() }
    var onHit: (_ at: V3, _ speed: Double) -> Void = { _, _ in }
    var onCrumb: (V3) -> Void = { _ in }

    init(kit: Kit, taxi: KitNode, room: KitNode) {
        self.kit = kit
        self.taxi = taxi
        pieces = PartFall.PARTS.compactMap { part in
            guard let from = kit.node(part.name, under: taxi) else { return nil }
            let copy = kit.clone(from, under: room)
            copy.visible = false
            return Piece(id: part.id, name: part.name, body: part.body, from: from, copy: copy)
        }
    }

    /// In with `worn` still on the taxi, and rusted.
    func load(_ worn: [String]) {
        clear()
        ids = worn
        if !worn.isEmpty { version += 1 }
    }

    /// The taxi has let go of them, standing at `foot` in the room and turned by `turn`. Before they are taken off it.
    func release(foot: V3, turn: Q4) {
        falling = true
        clock = 0
        if ids.contains("monster") { onHit(foot, 3) }
        let on = pieces.filter { ids.contains($0.id) }
        var placed: [String: (p: V3, q: Q4)] = [:]
        for piece in on {
            let m = inTaxi(piece.from)
            placed[piece.name] = (foot + applyQuaternion(m.p * TAXI_SCALE, turn), multiplyQuaternions(turn, m.q))
            piece.copy.visible = true
            piece.copy.scale = SIMD3(repeating: Float(TAXI_SCALE))
            piece.copy.dissolve = true
            piece.copy.opacity = 1
        }
        bodies = on.filter { $0.name == $0.body }.map { lead in
            let all = on.filter { $0.body == lead.name }, wheel = lead.id == "monster"
            var at = placed[lead.name]!.p
            let q = placed[lead.name]!.q, back = Q4(-q.x, -q.y, -q.z, q.w)
            // Points of it that can touch the floor, about the middle of them, in the body's own turn.
            var points: [V3] = []
            if wheel {
                let R = MONSTER.r * TAXI_SCALE, h = MONSTER.tread * 0.5 * TAXI_SCALE
                for k in 0..<14 {
                    let a = Double(k) / 14 * Double.pi * 2
                    for s in [-1.0, 1.0] { points.append(V3(cos(a) * R, sin(a) * R, s * h)) }
                }
            } else {
                var lo = V3(repeating: .infinity), hi = V3(repeating: -.infinity)
                for piece in all {
                    let own = placed[piece.name]!, mesh = baked[piece.name]?.positions ?? []
                    for i in stride(from: 0, to: mesh.count - 2, by: 3) {
                        let v = V3(Double(mesh[i]), Double(mesh[i + 1]), Double(mesh[i + 2])) * TAXI_SCALE
                        let p = applyQuaternion(applyQuaternion(v, own.q) + own.p - at, back)
                        lo = pointwiseMin(lo, p)
                        hi = pointwiseMax(hi, p)
                    }
                }
                if lo.x > hi.x { lo = V3(repeating: -0.3); hi = V3(repeating: 0.3) }
                let size = hi - lo
                // Pinched to a blunt point at both ends, so a long one falls over instead of standing on its nose.
                let long = size.x >= max(size.y, size.z) ? 0 : size.y >= size.z ? 1 : 2
                for k in 0..<16 {
                    let tip = k & 8 != 0, s = tip ? 0.12 : 0.44
                    var p = V3(k & 1 != 0 ? s : -s, k & 2 != 0 ? s : -s, k & 4 != 0 ? s : -s)
                    p[long] = (p[long] < 0 ? -1 : 1) * (tip ? 0.5 : 0.26)
                    points.append(p * size)
                }
                at += applyQuaternion((lo + hi) / 2, q)
            }
            let half = points.reduce(V3(repeating: 0.05)) { pointwiseMax($0, $1) }
            let i2 = half * half
            let inv = V3(3 / (i2.y + i2.z), 3 / (i2.x + i2.z), 3 / (i2.x + i2.y))
            // Off the car: out of its own side, and over that way as it goes.
            let out = v3Normalize(V3(at.x, 0, at.z))
            var side = out
            if wheel {
                let face = applyQuaternion(V3(0, 0, 1), q)
                side = v3Normalize(V3(face.x, 0, face.z))
                if simd_dot(side, out) < 0 { side = -side }
            }
            var v = side * (wheel ? 1.5 + 0.9 * rand() : 1 + 0.8 * rand())
            v += out * (0.5 * rand())
            v.y = 1.6 + 1.4 * rand()
            // A wheel tips back toward the car as it goes, so it lies with its rusty face up.
            var w = V3(v.z, 0, -v.x) * (wheel ? -1.1 - 0.8 * rand() : 1.4)
            w.y = (rand() - 0.5) * 3
            return Body(p: at, q: q, v: v, w: w, inv: inv, points: points,
                        wheel: wheel ? (lead.name.hasSuffix("left") ? -1 : 1) : 0,
                        reach: wheel ? MONSTER.r * TAXI_SCALE : (half.x + half.z) / 2,
                        parts: all.map { piece in
                            let own = placed[piece.name]!
                            return (piece.copy, applyQuaternion(own.p - at, back), multiplyQuaternions(back, own.q))
                        })
        }
        show()
    }

    /// A node of the taxi's in its own space, off the nodes as they stand.
    private func inTaxi(_ node: KitNode) -> (p: V3, q: Q4) {
        var p = V3(0, 0, 0), q = identityQ
        var n: KitNode? = node
        while let at = n, at !== taxi {
            let turn = at.quaternion.vector, by = Q4(Double(turn.x), Double(turn.y), Double(turn.z), Double(turn.w))
            // The scale is left out of the turn, which is all that is under a part that has one.
            let scaled = V3(p.x * Double(at.scale.x), p.y * Double(at.scale.y), p.z * Double(at.scale.z))
            p = applyQuaternion(scaled, by) + V3(Double(at.position.x), Double(at.position.y), Double(at.position.z))
            q = multiplyQuaternions(by, q)
            n = at.parent >= 0 ? kit.nodes[at.parent] : nil
        }
        return (p, q)
    }

    /// The body's own answer to a twist `t`, in the room's axes.
    private func spin(_ b: Body, _ t: V3) -> V3 {
        applyQuaternion(applyQuaternion(t, Q4(-b.q.x, -b.q.y, -b.q.z, b.q.w)) * b.inv, b.q)
    }
    private func solve(_ b: inout Body, _ dt: Double) {
        let up = V3(0, 1, 0)
        b.thud -= dt
        b.v.y -= G * dt
        b.p += b.v * dt
        let turn = simd_length(b.w)
        if turn > 1e-5 {
            let axis = b.w / turn * sin(turn * dt / 2)
            b.q = quatNormalize(multiplyQuaternions(Q4(axis.x, axis.y, axis.z, cos(turn * dt / 2)), b.q))
        }
        var touching = false
        for point in b.points {
            let r = applyQuaternion(point, b.q), under = -(b.p.y + r.y)
            if under < 0 { continue }
            touching = true
            b.p.y += under * 0.2
            let u = v3Cross(b.w, r) + b.v
            if u.y >= 0 { continue }
            let hit = -u.y
            if hit > 1.8 && b.thud <= 0 { b.thud = 0.14; onHit(b.p, hit) }
            let give = 1 + v3Cross(spin(b, v3Cross(r, up)), r).y
            let n = (hit * (1 + (hit > BOUNCE_MIN ? BOUNCE : 0))) / give
            let slide = jsHypot(u.x, u.z)
            let rub = slide > 1e-4 ? min(GRIP * n, slide / give) / slide : 0
            let push = V3(-u.x * rub, n, -u.z * rub)
            b.v += push
            b.w += spin(b, v3Cross(r, push))
        }
        if touching {
            let face = applyQuaternion(V3(0, 0, b.wheel), b.q), flat = abs(face.y), lies = b.wheel != 0 && flat > 0.8
            let slow = exp(-dt * (lies ? SETTLE : 2.5))
            b.w *= slow
            b.v.x *= slow
            b.v.z *= slow
            if b.wheel != 0 && flat < 0.8 { b.w += v3Cross(face, up) * (LEAN * (face.y < -0.3 ? -1 : 1) * dt) }
        }
        if (b.p.x < WITHIN.x0 && b.v.x < 0) || (b.p.x > WITHIN.x1 && b.v.x > 0) { b.v.x *= -0.4 }
        if (b.p.z < WITHIN.z0 && b.v.z < 0) || (b.p.z > WITHIN.z1 && b.v.z > 0) { b.v.z *= -0.4 }
    }
    /// Eased off whatever it is lying through.
    private func apart(_ i: Int, _ dt: Double) {
        for k in bodies.indices where k != i {
            let x = bodies[i].p.x - bodies[k].p.x, z = bodies[i].p.z - bodies[k].p.z
            let far = jsHypot(x, z), d = far == 0 ? 1 : far, gap = bodies[i].reach + bodies[k].reach - d
            if gap <= 0 || abs(bodies[i].p.y - bodies[k].p.y) > 1 { continue }
            bodies[i].v.x += x / d * gap * 26 * dt
            bodies[i].v.z += z / d * gap * 26 * dt
        }
    }
    private func show() {
        for b in bodies {
            for part in b.parts {
                let p = applyQuaternion(part.at, b.q) + b.p, q = multiplyQuaternions(b.q, part.q)
                part.copy.position = SIMD3(Float(p.x), Float(p.y), Float(p.z))
                part.copy.quaternion = simd_quatf(ix: Float(q.x), iy: Float(q.y), iz: Float(q.z), r: Float(q.w))
            }
        }
    }

    func update(_ dt: Double) {
        guard falling else { return }
        clock += dt
        if clock >= PART_FALL.gone - PART_FALL.at { clear(); return }
        for i in bodies.indices {
            apart(i, dt)
            var t = 0.0
            while t < dt - 1e-9 {
                solve(&bodies[i], min(STEP, dt - t))
                t += STEP
            }
        }
        show()
        let go = CM.clamp((clock - (PART_FALL.crumble - PART_FALL.at)) / (PART_FALL.gone - PART_FALL.crumble), 0, 1)
        for b in bodies { for part in b.parts { part.copy.opacity = Float(1 - go) } }
        if go <= 0 || go > 0.85 || bodies.isEmpty { return }
        crumbs += dt * 40
        while crumbs >= 1 {
            crumbs -= 1
            let b = bodies[min(bodies.count - 1, Int(rand() * Double(bodies.count)))]
            let point = b.points[min(b.points.count - 1, Int(rand() * Double(b.points.count)))]
            onCrumb(applyQuaternion(point * rand().squareRoot(), b.q) + b.p)
        }
    }

    /// All of them off the floor, however far they had got, and the meshes back in their own colours.
    func clear() {
        for piece in pieces { piece.copy.visible = false }
        bodies = []
        falling = false
        crumbs = 0
        if !ids.isEmpty { version += 1 }
        ids = []
    }

    // MARK: The rust

    private var version = 0
    private var baked: [String: BakedMesh] = [:], rusty: [String: [Float]] = [:]
    private static let names = PARTS.map { ($0.id, $0.name) } + [("monster", DUST)]
    /// The parts' colours, for the renderer. Nothing until something has worn out.
    func patches(bake: (String) -> BakedMesh?) -> [TaxiPatch] {
        guard version > 0 else { return [] }
        return PartFall.names.compactMap { id, name in
            if baked[name] == nil {
                guard let mesh = bake(name) else { return nil }
                baked[name] = mesh
                var colors = mesh.colors
                for i in stride(from: 0, to: min(colors.count, mesh.positions.count) - 2, by: 3) {
                    func at(_ a: [Float]) -> V3 { V3(Double(a[i]), Double(a[i + 1]), Double(a[i + 2])) }
                    let c = weathered(at(mesh.colors), at: at(mesh.positions))
                    colors[i] = Float(c.x); colors[i + 1] = Float(c.y); colors[i + 2] = Float(c.z)
                }
                rusty[name] = colors
            }
            return TaxiPatch(name: name, colors: ids.contains(id) ? rusty[name] : baked[name]!.colors, version: version)
        }
    }
}
