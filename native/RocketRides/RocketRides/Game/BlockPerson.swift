import Foundation
import simd

// geometry/blockperson.js: the skeleton of a block person, and everything that turns a pose into joints.
//
// Everybody stands on the same 22 bones, each vertex wholly on one of them. Two kinds of pose land on
// these joints. The new ones (BlockMoves.swift) say where hands and feet *are* and `solve` works the
// elbows and knees out. The older ones (Person.swift: skating, shooting hoops, the dive, the tumble)
// write limb angles directly; `begin` clears what a solved pose left behind before one of those and
// `finish` dresses it afterwards with the parts it never knew about: level feet, a head that looks
// where it is going, a skirt clear of the knees.
//
// The joints are `T3Object`s for the poses' sake, but they are nobody's children: `matrices` walks the
// skeleton itself, in floats, once a frame for whoever can be seen.

/// Pitch, turn and tilt the way a body does them: turned first, then tipped along its own axes.
private func turned(_ x: Double, _ y: Double, _ z: Double) -> T3Quat { T3Quat(eulerYXZ: T3Vec(x, y, z)) }
private func normal(_ v: T3Vec) -> T3Vec { let l = t3Length(v); return l > 0 ? v / l : v }
private func dot(_ a: T3Vec, _ b: T3Vec) -> Double { a.x * b.x + a.y * b.y + a.z * b.z }

final class BlockBody {
    /// One clock for lids and hair, so nothing has to be told what time it is (`performance.now`).
    /// The traces set it.
    static var clock: () -> Double = { ProcessInfo.processInfo.systemUptime }
    private static var built = 0

    let pelvis = T3Object("pelvis"), chest: T3Object, trunk = T3Object("trunk"), head = T3Object("head")
    let skirt = T3Object("skirt"), tail = T3Object("tail"), gadgetA = T3Object("gadgetA"), gadgetB = T3Object("gadgetB")
    let bagPivot: T3Object

    final class Side {
        let s: Double
        let leg: T3Object, shin: T3Object, arm: T3Object, fore: T3Object
        let foot = T3Object("foot"), hand = T3Object("hand"), eye = T3Object("eye")
        var knee = T3Vec(0, 0, 0), ankle = T3Vec(0, 0, 0)
        init(_ s: Double, leg: T3Object, shin: T3Object, arm: T3Object, fore: T3Object) {
            self.s = s; self.leg = leg; self.shin = shin; self.arm = arm; self.fore = fore
        }
    }
    let L: Side, R: Side
    private let sides: [Side]

    private(set) var look: PersonLook
    var dims: PersonDims { D }
    private var D: PersonDims
    private let seed: Double
    private var solved = false
    private var mad = 0.0
    private var open = 1.0

    /// Over the joints the figure already has (`Person`): the poses in there turn them.
    init(_ look: PersonLook, chest: T3Object, bagPivot: T3Object, legL: T3Object, legR: T3Object, shinL: T3Object, shinR: T3Object,
         armL: T3Object, armR: T3Object, foreL: T3Object, foreR: T3Object) {
        self.look = look
        D = look.dims
        self.chest = chest
        self.bagPivot = bagPivot
        L = Side(-1, leg: legL, shin: shinL, arm: armL, fore: foreL)
        R = Side(1, leg: legR, shin: shinR, arm: armR, fore: foreR)
        sides = [L, R]
        seed = (Double(BlockBody.built) * 0.618).truncatingRemainder(dividingBy: 1)
        BlockBody.built += 1
        place()
    }

    /// Everything back on its hinge.
    private func seat() {
        pelvis.position = T3Vec(0, D.hipY, 0)
        pelvis.quaternion = T3Quat()
        chest.position = T3Vec(0, D.hipY, 0)
        chest.rotation = T3Vec(0, 0, 0)
        trunk.scale = T3Vec(1, 1, 1)
        head.position = T3Vec(0, D.torso, 0)
        head.quaternion = T3Quat()
        for k in sides {
            k.leg.position = T3Vec(k.s * D.hipX, D.hipY, 0)
            k.shin.position = T3Vec(0, -D.thigh, 0)
            k.foot.position = T3Vec(0, -D.shin, 0)
            k.arm.position = T3Vec(k.s * D.shoulderX, D.shoulderY, 0)
            k.fore.position = T3Vec(0, -D.upper, 0)
            k.hand.position = T3Vec(0, -D.fore, 0)
            k.hand.quaternion = T3Quat()
            k.foot.quaternion = T3Quat()
        }
    }

    private func place() {
        seat()
        skirt.position = T3Vec(0, 0, 0)
        skirt.setScalar(D.skirtLength != 0 ? 1 : 1e-3)
        let eyes = D.eyes
        for k in sides { k.eye.position = T3Vec(k.s * eyes.x + eyes.dx, D.headY + eyes.y, eyes.z) }
        if let t = D.tail { tail.position = T3Vec(0, D.headY + t.y, t.z) }
        let pins = look.object.map { PERSON_HEADS[$0]! }
        gadgetA.position = (pins?.a ?? T3Vec(0, 0, 0)) + T3Vec(0, D.headY, 0)
        gadgetB.position = (pins?.b ?? T3Vec(0, 0, 0)) + T3Vec(0, D.headY, 0)
        bagPivot.position = T3Vec(0, -D.fore - D.hand * 0.55, 0)
        // The luggage was drawn for a hand 1.25 off the ground (geometry/luggage.js). A short person's is
        // at 0.7 and the case would be half in the pavement, so they carry a smaller one.
        let reach = D.hipY + D.shoulderY - D.upper - D.fore - D.hand * 0.55
        bagPivot.setScalar(look.sack != nil ? 1 : blockClamp(reach / 1.25, 0.55, 1.1))
    }

    /// Two bones from `from` to `to`, in the parent's frame. `pole` is which way the joint points, and
    /// `hinge` +1 for a knee (which folds backwards) and -1 for an elbow. Out of reach, the limb points
    /// at it and stops short.
    private func reach(_ upper: T3Object, _ lower: T3Object, _ a: Double, _ b: Double, _ from: T3Vec, _ to: T3Vec, _ pole: T3Vec, _ hinge: Double) {
        let away = to - from
        let L = blockClamp(t3Length(away), abs(a - b) + 0.02, (a + b) * 0.999)
        let dir = normal(away)
        let side = normal(pole - dir * dot(pole, dir))
        let cosA = blockClamp((a * a + L * L - b * b) / (2 * a * L), -1, 1)
        // The upper bone runs down its own -Y, off the straight line towards the pole.
        let Y = dir * -cosA - side * (1 - cosA * cosA).squareRoot()
        var Z = side * hinge
        Z = normal(Z - Y * dot(Z, Y))
        upper.quaternion = T3Quat(basisX: t3Cross(Y, Z), Y, Z)
        let inside = acos(blockClamp((a * a + b * b - L * L) / (2 * a * b), -1, 1))
        lower.rotation = T3Vec(hinge * (Double.pi - inside), 0, 0)
    }

    /// Put the figure in a pose from BlockMoves.swift.
    func solve(_ p: BlockPose) {
        solved = true
        mad = p.mad
        open = p.open
        // Drawn with the raised hand on the other side, so everything sideways is mirrored here.
        let ln = p.ln + D.stoop
        let hp = p.hp - D.stoop * 0.7
        let hipY = BLOCK_ANKLE + D.leg * (1 - p.cr) + p.y
        pelvis.position = T3Vec(-p.hx, hipY, p.hz)
        pelvis.quaternion = turned(0, -p.ht, p.sd * 0.8)
        chest.position = pelvis.position
        chest.quaternion = turned(ln, -p.tw, -p.sd)
        let tall = 1 + p.sq
        trunk.scale = T3Vec(1 - p.sq * 0.55, tall, 1 - p.sq * 0.55)
        head.position = T3Vec(0, D.torso * tall, 0)
        head.quaternion = chest.quaternion.inverse * turned(hp + ln * 0.4, -p.hy - p.tw * 0.4, -p.hr)

        limb(L, tall, p.y, hand: T3Vec(p.Lx, p.Ly, p.Lz), foot: T3Vec(p.lx, p.ly, p.lz), p.lt)
        limb(R, tall, p.y, hand: T3Vec(p.Rx, p.Ry, p.Rz), foot: T3Vec(p.rx, p.ry, p.rz), p.rt)
    }

    private func limb(_ k: Side, _ tall: Double, _ lift: Double, hand: T3Vec, foot: T3Vec, _ pitch: Double) {
        // Arms, in the chest's frame. Folded across, they go round a big front rather than into it.
        k.arm.position = T3Vec(k.s * D.shoulderX, D.shoulderY * tall, 0)
        var h = hand
        if D.front != 0 && h.z > 0 {
            let round = blockClamp(0.4 - h.x, 0, 0.8) / 0.8
            h.z += D.front * 1.1 * round
            h.x *= 1 - 0.35 * round
            h.y += 0.12 * round
        }
        var v = T3Vec(k.s * h.x, h.y, h.z)
        if t3Length(v) > 1 { v = normal(v) }
        v = v * (D.upper + D.fore) + k.arm.position
        reach(k.arm, k.fore, D.upper, D.fore, k.arm.position, v, T3Vec(k.s * 0.7, -0.4, -0.8), -1)
        k.hand.quaternion = T3Quat()

        // Legs, in the rig's.
        k.leg.position = pelvis.quaternion.apply(T3Vec(k.s * D.hipX, 0, 0)) + pelvis.position
        let sole = T3Vec(k.s * (D.hipX + foot.x * D.leg), max(BLOCK_ANKLE * 0.8, BLOCK_ANKLE + lift + foot.y * D.leg), foot.z * D.leg)
        reach(k.leg, k.shin, D.thigh, D.shin, k.leg.position, sole, T3Vec(k.s * D.bow, 0, 1), 1)
        k.foot.quaternion = (k.leg.quaternion * k.shin.quaternion).inverse * turned(pitch, k.s * 0.16, 0)
    }

    /// Before a pose that writes limb angles itself.
    func begin() {
        if solved { seat() }
        solved = false
        chest.rotation = T3Vec(0, 0, 0)
        mad = 0
        open = 1
    }

    /// Where a knee and an ankle are in the rig, whichever kind of pose put them there.
    private func kneeAndAnkle(_ k: Side) {
        k.knee = k.leg.quaternion.apply(T3Vec(0, -D.thigh, 0)) + k.leg.position
        k.ankle = (k.leg.quaternion * k.shin.quaternion).apply(T3Vec(0, -D.shin, 0)) + k.knee
    }

    /// Turn a foot flat to the ground under a leg somebody else posed, keeping which way it points.
    func levelFoot(_ k: Side) {
        k.foot.quaternion = (k.leg.quaternion * k.shin.quaternion).inverse * turned(0, k.s * 0.16, 0)
    }

    /// After any pose. `flat` for a figure standing on something, false for one in the air. `pitch` is how
    /// far the whole figure is tipped forward by whatever carries it.
    func finish(flat: Bool = true, pitch: Double = 0) {
        let t = BlockBody.clock()
        if !solved {
            let down = chest.quaternion.pitchYXZ + pitch
            head.quaternion = turned(blockClamp(-0.65 * down, -0.75, 0.4), 0, 0)
            for k in sides {
                if flat { levelFoot(k) } else { k.foot.quaternion = turned(0.45, k.s * 0.1, 0) }
            }
        }
        if D.skirtLength != 0 { hangSkirt() }
        if D.tail != nil {
            // Hangs plumb, never into the back of the head; streams on the move.
            let nod = (chest.quaternion * head.quaternion).pitchYXZ + pitch
            let running = solved && chest.quaternion.x > 0.04
            let stream = running ? 0.35 + 0.18 * sin(t * 15 + seed * 6) : 0.05 * sin(t * 2 + seed * 6)
            tail.rotation = T3Vec(blockClamp(stream - nod, -0.04, 1.4), 0, 0.12 * sin(t * 3.1 + seed * 6))
        }
        blink(t)
        if look.object != nil { gadgets(t) }
    }

    /// The hem follows the knees, swings a little behind them, and is always wide enough for both.
    private func hangSkirt() {
        let length = D.skirtLength
        for k in sides { kneeAndAnkle(k) }
        let back = pelvis.quaternion.inverse
        var u = T3Vec(0, 0, 0)
        for k in sides { u += back.apply(k.knee - pelvis.position) }
        // Sat down, the skirt lies along the thighs; otherwise it only leans after them.
        let thighs = atan2(u.z / 2, max(0.05, -u.y / 2))
        let lap = blockClamp((thighs - 0.7) * 2.5)
        skirt.quaternion = turned(-blockLerp(blockClamp(thighs * 0.4, -0.3, 0.3), thighs, lap), 0, 0)
        let q = (pelvis.quaternion * skirt.quaternion).inverse
        let top = D.skirtTop, hem = D.skirtHem
        let clear = D.legHalf + 0.09
        var sx = 1.0
        var sz = 1.0
        for k in sides {
            for (n, joint) in [k.knee, k.ankle].enumerated() {
                let v = q.apply(joint - pelvis.position)
                if n == 1 && -v.y > length { continue }
                let d = blockClamp(-v.y / length, 0.15, 1)
                sx = max(sx, (abs(v.x) + clear) / blockLerp(top.x, hem.x, d))
                sz = max(sz, (abs(v.z) + clear) / blockLerp(top.y, hem.y, d))
            }
        }
        // A long skirt shortens over the ground rather than going into it.
        let fall = blockLerp(blockClamp((pelvis.position.y - 0.12) / length, 0.45, 1), 1, lap)
        skirt.scale = T3Vec(min(sx, 1.5), fall, blockLerp(min(sz, 1.9), 1, lap))
    }

    /// Shut for a seventh of a second every couple of seconds, no two people together.
    private func blink(_ t: Double) {
        let beat = (t * 0.41 + seed * 7).truncatingRemainder(dividingBy: 1)
        let lid = beat > 0.945 ? max(0.08, abs(beat - 0.9725) / 0.0275) : 1
        let wide = open > 1.05 ? 1.2 : 1.0
        for k in sides {
            k.eye.scale = T3Vec(wide > 1 ? 1.12 : 1, lid * blockLerp(wide * min(1, open), 0.62, mad), 1)
            k.eye.rotation = T3Vec(0, 0, k.s * 0.4 * mad)
        }
    }

    private func gadgets(_ t: Double) {
        let pins = PERSON_HEADS[look.object!]!
        let wag = solved ? chest.quaternion.y * 1.6 : 0
        switch look.object {
        case "tv":
            gadgetA.rotation = T3Vec(0, 0, -0.42 + 0.1 * sin(t * 9 + seed) - wag)
            gadgetB.rotation = T3Vec(0, 0, 0.42 + 0.1 * sin(t * 9.7 + 1) - wag)
        case "cactus":
            gadgetA.setScalar(1 - 0.95 * mad)
            gadgetA.rotation = T3Vec(0, 0, -wag)
        case "toaster":
            // Down for a few seconds, then up they come.
            let c = (t * 0.28 + seed).truncatingRemainder(dividingBy: 1)
            let up = mad > 0.5 ? 0.05 : c < 0.45 ? 0.08 : 0.08 + 0.32 * blockOver((c - 0.45) * 9) * (1 - blockEase((c - 0.9) * 10))
            gadgetA.position.y = D.headY + pins.a.y - 0.12 + up
            gadgetB.position.y = D.headY + pins.b.y - 0.12 + up * 0.92
        default:
            // Red on the way to losing patience, green while there is still time.
            gadgetA.setScalar(mad > 0.4 ? 1 : 1e-3)
            gadgetB.setScalar(mad > 0.4 ? 1e-3 : 1)
        }
    }

    /// Keep what hangs from the left hand hanging: undo every turn above it but the way we face.
    func plumb(_ facing: T3Quat) {
        let q = facing * chest.quaternion * L.arm.quaternion * L.fore.quaternion
        var r = T3Quat(0, facing.y, 0, facing.w)
        if r.y * r.y + r.w * r.w < 1e-6 { r = T3Quat() } else { r.normalize() }
        bagPivot.quaternion = q.inverse * r
    }
    /// The bag's pivot in the rig's own frame, for a kit that hangs it there.
    func bag(_ out: T3Object) {
        let arm = chest.quaternion * L.arm.quaternion, fore = arm * L.fore.quaternion
        out.position = chest.position + chest.quaternion.apply(L.arm.position) + arm.apply(L.fore.position) + fore.apply(bagPivot.position)
        out.quaternion = fore * bagPivot.quaternion
        out.scale = bagPivot.scale
    }

    /// A wrist in the rig's own frame (the web's `joints.handL` and `handR`), for what is held in it.
    func wrist(_ k: Side) -> T3Vec {
        let arm = chest.quaternion * k.arm.quaternion
        return chest.position + chest.quaternion.apply(k.arm.position) + arm.apply(k.fore.position)
            + (arm * k.fore.quaternion).apply(k.hand.position)
    }

    func setLook(_ next: PersonLook) {
        if next === look { return }
        look = next
        D = next.dims
        gadgetA.scale = T3Vec(1, 1, 1); gadgetA.rotation = T3Vec(0, 0, 0)
        gadgetB.scale = T3Vec(1, 1, 1); gadgetB.rotation = T3Vec(0, 0, 0)
        place()
        solved = true   // whatever comes next starts from a clean seat
    }

    // MARK: to the renderer

    private static func float(_ o: T3Object) -> simd_float4x4 {
        let q = o.quaternion, x = Float(q.x), y = Float(q.y), z = Float(q.z), w = Float(q.w)
        let sx = Float(o.scale.x), sy = Float(o.scale.y), sz = Float(o.scale.z)
        return simd_float4x4(SIMD4((1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + w * z) * sx, 2 * (x * z - w * y) * sx, 0),
                             SIMD4(2 * (x * y - w * z) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + w * x) * sy, 0),
                             SIMD4(2 * (x * z + w * y) * sz, 2 * (y * z - w * x) * sz, (1 - 2 * (x * x + y * y)) * sz, 0),
                             SIMD4(Float(o.position.x), Float(o.position.y), Float(o.position.z), 1))
    }

    /// Every bone's matrix in `base`'s frame, in `BlockBone` order.
    func matrices(_ base: simd_float4x4) -> [simd_float4x4] {
        let f = BlockBody.float
        let hips = base * f(pelvis), body = base * f(chest), skull = body * f(head)
        let lL = base * f(L.leg), lR = base * f(R.leg), sL = lL * f(L.shin), sR = lR * f(R.shin)
        let aL = body * f(L.arm), aR = body * f(R.arm), eL = aL * f(L.fore), eR = aR * f(R.fore)
        return [hips, body * f(trunk), skull, lL, lR, sL, sR, sL * f(L.foot), sR * f(R.foot),
                aL, aR, eL, eR, eL * f(L.hand), eR * f(R.hand), skull * f(L.eye), skull * f(R.eye),
                hips * f(skirt), skull * f(tail), skull * f(gadgetA), skull * f(gadgetB), eL * f(bagPivot)]
    }

    /// The look's mesh in this pose, added to `g`. A bone scaled carries its normals with it, as three's
    /// skinning does; the shader sets their length.
    func skin(_ base: simd_float4x4, into g: inout DynamicGeometry) {
        let mesh = look.geometry, bones = matrices(base)
        let first = g.positions.count / 3, n = mesh.positions.count
        g.positions.append(contentsOf: repeatElement(0, count: n * 3))
        g.normals.append(contentsOf: repeatElement(0, count: n * 3))
        g.colors.append(contentsOf: mesh.colors)
        g.positions.withUnsafeMutableBufferPointer { P in
            g.normals.withUnsafeMutableBufferPointer { N in
                mesh.positions.withUnsafeBufferPointer { p in
                    mesh.normals.withUnsafeBufferPointer { q in
                        for s in mesh.spans {
                            let m = bones[s.bone].columns
                            var at = (first + s.from) * 3
                            for i in s.from..<s.to {
                                let v = m.0 * p[i].x + m.1 * p[i].y + m.2 * p[i].z + m.3
                                let o = m.0 * q[i].x + m.1 * q[i].y + m.2 * q[i].z
                                P[at] = v.x; P[at + 1] = v.y; P[at + 2] = v.z
                                N[at] = o.x; N[at + 1] = o.y; N[at + 2] = o.z
                                at += 3
                            }
                        }
                    }
                }
            }
        }
        if first == 0 { g.indices.append(contentsOf: mesh.indices) }
        else { let k = UInt32(first); g.indices.append(contentsOf: mesh.indices.lazy.map { $0 + k }) }
    }
}
