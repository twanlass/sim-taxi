import Foundation
import simd

// game/extralife.js: the extra life (shop part `life`). The wreck happens, and is not the end: the taxi's ghost lifts
// out of the wreckage, floats up and fades, and a new taxi flashes in white on the spot. One use. `CrashWire.spendLife`
// starts it and `CrashWire.newTaxi` is what a new taxi is; this is the timetable and the ghost's drawing.
//
// It runs on the wall clock, as the crash's own slow motion does not. The camera never turns, so how edge-on a surface
// is to it is a dot product a vertex: worked out here into a colour with an alpha, and drawn on two nodes grafted into
// the kit for their materials (`extra-life-depth` writes depth alone, `extra-life-soul` is the look), whose meshes are
// rewritten each frame (`DynamicGeometry`).

/// Seconds of wall clock after the wreck: the ghost lifts out, the new taxi, the ghost has faded.
let LIFE_RISE = 0.4, LIFE_RESPAWN = 2.05, LIFE_GONE = 2.9
/// The wreck has gone white and is off the road: from here to the new taxi there is only the ghost.
let LIFE_LEAVE = LIFE_RISE + 0.15
/// How long the new taxi flashes for, and nothing can hurt or bust it.
let LIFE_FLASH = 2.2
private let FLASH_HOLD = 0.2

private let GROW = 1.3, HEIGHT = 15.0, FADE_FROM = 1.7
private let WAIST = 0.62, TAIL = 2.6
private let TAIL_SEGS = 40, TAIL_ROWS = 12, LOBES = 6.0
private let PAINT = 0.24, THIN = 0.6, RIM = 0.55
private let PALE = colorHex(0x8FC6F7), EDGE = colorHex(0xFFFFFF)    // `soul`, `soulRim`

/// geometry/halo.js `HALO`: how far over the roof the halo floats, by what else is up there.
enum HALO { static let bare = 1.05, disco = 1.5, goose = 2.05, shark = 1.95, hat = 0.55, tilt = -0.12 }

private func clamp01(_ v: Double) -> Double { max(0, min(1, v)) }
private func smooth(_ u: Double) -> Double { let t = clamp01(u); return t * t * (3 - 2 * t) }
private func mix(_ a: Double, _ b: Double, _ u: Double) -> Double { a + (b - a) * u }

struct SoulPose { var y, alpha, x, yaw, roll, pitch: Double }
/// Where the ghost is `t` seconds after the wreck.
func soulAt(_ t: Double) -> SoulPose {
    let u = clamp01((t - LIFE_RISE) / (LIFE_GONE - LIFE_RISE))
    return SoulPose(y: HEIGHT * u * u * (1.6 - 0.6 * u),
                    alpha: smooth((t - LIFE_RISE) / 0.3) * (1 - smooth((t - FADE_FROM) / (LIFE_GONE - FADE_FROM))),
                    x: sin(t * 2.6) * 0.5 * u, yaw: sin(t * 1.7) * 0.22 * u,
                    roll: sin(t * 2.6 + 0.9) * 0.16, pitch: 0.3 * smooth(u * 2.5))
}
/// How far the depth-only copy stands behind the body it is a copy of. In the same place every depth ties, and this
/// renderer draws only what is nearer (`depthRead`): the ghost was the ink's outline with nothing in it (Tyler, 2026-12-28).
private let BEHIND = 0.03
/// How much of that copy, which is what the ink draws its lines round, is left `t` seconds after the wreck.
func lifeLinesAt(_ t: Double) -> Double { 1 - clamp01((t - FADE_FROM) / ((LIFE_GONE - FADE_FROM) * 0.5)) }

/// The new taxi `t` seconds after it appears: how white it is, 0..1, and its size against the real one's. The flashes
/// come faster and faster and stop on its own paint, the frame it can be hurt again.
func lifeFlashAt(_ t: Double) -> (white: Double, size: Double) {
    if t >= LIFE_FLASH { return (0, 1) }
    let u = clamp01((t - FLASH_HOLD) / (LIFE_FLASH - FLASH_HOLD))
    let turns = 7.5 * u * (0.37 + 0.63 * u)
    let pop = min(1, t / 0.32) - 1
    return (0.5 + 0.5 * cos(turns * Double.pi * 2), max(0.05, 1 + 2.7 * pop * pop * pop + 1.7 * pop * pop))
}

final class ExtraLife {
    static let KEYS = ["extra-life-depth", "extra-life-soul"]

    private struct Run { var t = 0.0, respawned = false, x = 0.0, y = 0.0, z = 0.0, yaw = 0.0 }
    private var run: Run? = nil
    /// The drawn taxi's stand-in, for its place and its size.
    private let group: CrNode
    private let full: CV3
    var onRespawn: () -> Void = {}

    /// How white the new taxi is this frame, 0..1 (`setWhite`).
    private(set) var white = 0.0
    private(set) var visible = false
    private(set) var position = V3(0, 0, 0), quaternion = identityQ, scale = 1.0

    init(group: CrNode) { self.group = group; full = group.scale }

    // MARK: The shape

    /// The taxi as it stood, in its own space, each corner once: loose triangles hold every one five or six times.
    private var pos: [V3] = [], nor: [V3] = [], col: [V3] = [], keep: [Bool] = []
    private var depth = DynamicGeometry(), soul = DynamicGeometry()
    /// The copy's triangles, highest first, and where it stands in the ghost's own space.
    private var solid: [UInt32] = [], behind = V3(0, 0, 0)
    private struct Corners { let n: Int; let of: [UInt32]; let first: [Int] }
    private struct Corner: Hashable { let p: SIMD3<Int32>, f: SIMD3<Int32>, c: Int32 }
    private var distinct: [Int: Corners] = [:]
    private func corners(_ draw: Int, _ m: BakedMesh) -> Corners {
        let n = m.positions.count / 3
        if let had = distinct[draw], had.n == n { return had }
        var seen: [Corner: UInt32] = [:], of = [UInt32](repeating: 0, count: n), first: [Int] = []
        func q(_ a: [Float], _ i: Int, _ k: Float) -> SIMD3<Int32> {
            SIMD3(Int32((a[i * 3] * k).rounded()), Int32((a[i * 3 + 1] * k).rounded()), Int32((a[i * 3 + 2] * k).rounded()))
        }
        for i in 0..<n {
            let c = m.colors[i * 3] * 7 + m.colors[i * 3 + 1] * 5 + m.colors[i * 3 + 2] * 3
            let key = Corner(p: q(m.positions, i, 2000), f: q(m.normals, i, 20), c: Int32((c * 200).rounded()))
            if let k = seen[key] { of[i] = k; continue }
            seen[key] = UInt32(first.count)
            of[i] = UInt32(first.count)
            first.append(i)
        }
        let made = Corners(n: n, of: of, first: first)
        distinct[draw] = made
        return made
    }

    /// What of the taxi goes into its ghost: every piece showing with paint on it. Not the wheels: they are down where the tail is.
    /// And the halo, which the taxi does not wear on the street: a part that is off is scaled to nothing, and is left out by that.
    private static func rises(_ n: KitNode) -> Bool {
        n.draw != nil && (n.shown || n.name == "taxi-part-life") && !n.name.hasPrefix("ghost") && !n.name.contains("wheel") && !n.name.contains("monster") && !n.name.contains("brake") && !n.name.contains("turn-")
    }
    private static func doubles(_ m: float4x4) -> T3Mat4 {
        var out = T3Mat4()
        for (k, c) in [m.columns.0, m.columns.1, m.columns.2, m.columns.3].enumerated() {
            out.e[k * 4] = Double(c.x); out.e[k * 4 + 1] = Double(c.y); out.e[k * 4 + 2] = Double(c.z); out.e[k * 4 + 3] = Double(c.w)
        }
        return out
    }
    /// `soulShape`, off the nodes as the last frame drew them.
    private func shape(_ kit: Kit, _ taxi: KitNode, _ bake: (KitNode) -> BakedMesh?) -> [UInt32] {
        pos.removeAll(keepingCapacity: true); nor.removeAll(keepingCapacity: true); col.removeAll(keepingCapacity: true); keep.removeAll(keepingCapacity: true)
        var index: [UInt32] = []
        let home = ExtraLife.doubles(taxi.world)
        guard abs(home.determinant()) > 1e-9 else { return index }
        let toTaxi = home.inverted()
        for n in kit.descendants(of: taxi) where ExtraLife.rises(n) {
            guard let draw = n.draw, let m = bake(n), m.normals.count == m.positions.count, m.colors.count == m.positions.count else { continue }
            let stands = ExtraLife.doubles(n.world)
            // Scaled away: a lamp that is out, a part that is folded in.
            guard abs(stands.determinant()) > 1e-6 else { continue }
            let at = toTaxi * stands, a = at.e, t = at.inverted().e
            let c = corners(draw, m), from = UInt32(pos.count), gold = n.name == "taxi-part-life"
            for i in c.first {
                let x = Double(m.positions[i * 3]), y = Double(m.positions[i * 3 + 1]), z = Double(m.positions[i * 3 + 2])
                let u = Double(m.normals[i * 3]), v = Double(m.normals[i * 3 + 1]), w = Double(m.normals[i * 3 + 2])
                pos.append(V3(a[0] * x + a[4] * y + a[8] * z + a[12], a[1] * x + a[5] * y + a[9] * z + a[13], a[2] * x + a[6] * y + a[10] * z + a[14]))
                nor.append(v3Normalize(V3(t[0] * u + t[1] * v + t[2] * w, t[4] * u + t[5] * v + t[6] * w, t[8] * u + t[9] * v + t[10] * w)))
                col.append(V3(Double(m.colors[i * 3]), Double(m.colors[i * 3 + 1]), Double(m.colors[i * 3 + 2])))
                keep.append(gold)
            }
            index += c.of.map { from + $0 }
        }
        return index
    }

    /// The parts have been put on again: the ghost's sums are done here, where they are not a hitch in a crash.
    func warm(kit: Kit?, bake: ((KitNode) -> BakedMesh?)?) {
        guard let kit, let bake, let taxi = kit.node("taxi") else { return }
        _ = shape(kit, taxi, bake)
    }

    /// Lift the ghost out of the taxi as it stood last frame. Without a kit (the traces) there is only the timetable.
    func start(kit: Kit?, bake: ((KitNode) -> BakedMesh?)?) {
        var index: [UInt32] = []
        if let kit, let bake, let taxi = kit.node("taxi") { index = shape(kit, taxi, bake) } else { pos = []; nor = []; col = []; keep = [] }
        let cars = pos.count
        // Solid bodywork only: what is melting into the tail would cut a hole in it.
        var high: [(low: Double, i: Int)] = [], body: [UInt32] = []
        for i in stride(from: 0, to: index.count - 2, by: 3) {
            let a = index[i], b = index[i + 1], c = index[i + 2]
            let ys = (pos[Int(a)].y, pos[Int(b)].y, pos[Int(c)].y)
            if max(ys.0, ys.1, ys.2) < WAIST - 0.3 { continue }
            body += [a, b, c]
            if min(ys.0, ys.1, ys.2) > WAIST { high.append((min(ys.0, ys.1, ys.2), i)) }
        }
        high.sort { $0.low != $1.low ? $0.low > $1.low : $0.i < $1.i }
        solid = high.flatMap { [index[$0.i], index[$0.i + 1], index[$0.i + 2]] }
        var tail: [UInt32] = []
        func at(_ row: Int, _ seg: Int) -> UInt32 { UInt32(cars + row * TAIL_SEGS + seg % TAIL_SEGS) }
        for row in 0..<TAIL_ROWS {
            for seg in 0..<TAIL_SEGS {
                tail += [at(row, seg), at(row, seg + 1), at(row + 1, seg), at(row + 1, seg), at(row, seg + 1), at(row + 1, seg + 1)]
            }
        }
        let count = cars + (TAIL_ROWS + 1) * TAIL_SEGS
        soul = DynamicGeometry(positions: [Float](repeating: 0, count: count * 3), colors: [Float](repeating: 0, count: count * 3),
                               alphas: [Float](repeating: 0, count: count), indices: tail + body)
        depth = DynamicGeometry(indices: solid)
        var r = Run()
        r.x = group.position.x; r.y = group.position.y; r.z = group.position.z
        // Its heading alone, off whichever way the nose points.
        let nose = applyQuaternion(V3(1, 0, 0), Q4(group.quaternion.x, group.quaternion.y, group.quaternion.z, group.quaternion.w))
        r.yaw = atan2(-nose.z, nose.x)
        run = r
        visible = false
        white = 0
    }

    // MARK: The frame

    var waiting: Bool { run.map { !$0.respawned } ?? false }
    /// Nothing can hurt or bust the taxi.
    var safe: Bool { run != nil }

    /// The wreck's own seconds on the wall clock, once a frame, after `CrashWire` has put the taxi's group in its place.
    func update(_ dt: Double) {
        guard run != nil else { return }
        run!.t += dt
        draw(run!.t)
        if !run!.respawned {
            let there = run!.t < LIFE_LEAVE
            white = there ? smooth((run!.t - 0.15) / (LIFE_RISE - 0.15)) : 0
            group.visible = there
        }
        if !run!.respawned && run!.t >= LIFE_RESPAWN { run!.respawned = true; group.visible = true; onRespawn() }
        guard let r = run, r.respawned else { return }
        let since = r.t - LIFE_RESPAWN, f = lifeFlashAt(since)
        white = f.white
        group.scale = full * f.size
        if since >= LIFE_FLASH { run = nil; visible = false }
    }

    func reset() {
        guard run != nil else { return }
        run = nil
        visible = false
        white = 0
        group.visible = true
        group.scale = full
    }

    /// The ghost's every vertex, `t` seconds after the wreck.
    private func draw(_ t: Double) {
        guard let r = run else { return }
        let at = soulAt(t)
        visible = at.alpha > 0.002
        if !visible { return }
        position = V3(r.x + at.x, r.y + at.y, r.z - at.x * 0.5)
        let q = kitQuaternion(euler: SIMD3(at.roll, r.yaw + at.yaw, at.pitch), order: "YXZ")
        quaternion = Q4(Double(q.imag.x), Double(q.imag.y), Double(q.imag.z), Double(q.real))
        scale = full.x * mix(1, GROW, smooth(t - LIFE_RISE))
        let eye = applyQuaternion(v3Normalize(V3(1, 0.92, 1)), Q4(-quaternion.x, -quaternion.y, -quaternion.z, quaternion.w))
        behind = V3(eye.x * -BEHIND / scale, eye.y * -BEHIND / scale, eye.z * -BEHIND / scale)
        let lines = Int((Double(solid.count / 3) * lifeLinesAt(t)).rounded()) * 3
        if depth.indices.count != lines { depth.indices = Array(solid.prefix(lines)) }
        let cars = pos.count
        // Out of the object while they are written: three open at once in one property is a conflicting access.
        var (points, colors, alphas) = (soul.positions, soul.colors, soul.alphas)
        soul.positions = []; soul.colors = []; soul.alphas = []
        depth.positions = []; depth.colors = []; depth.alphas = []
        points.withUnsafeMutableBufferPointer { P in
            colors.withUnsafeMutableBufferPointer { C in
                alphas.withUnsafeMutableBufferPointer { A in
                    func put(_ i: Int, _ p: V3, _ n: V3, _ paint: V3, _ a: Double, gold: Bool = false) {
                        let edge = pow(1 - max(0, min(1, n.x * eye.x + n.y * eye.y + n.z * eye.z)), 1.7)
                        P[i * 3] = Float(p.x); P[i * 3 + 1] = Float(p.y); P[i * 3 + 2] = Float(p.z)
                        let body = PALE + (paint - PALE) * PAINT
                        let c = gold ? paint : body + (EDGE - body) * edge
                        C[i * 3] = Float(c.x); C[i * 3 + 1] = Float(c.y); C[i * 3 + 2] = Float(c.z)
                        A[i] = Float(min(1, (gold ? 1 : THIN + RIM * edge) * a) * at.alpha)
                    }
                    // Cloth more than car: it ripples, and more the lower down it is.
                    for i in 0..<cars {
                        let p = pos[i], loose = 0.05 * clamp01((2.4 - p.y) / 1.8), beat = t * 6 + p.y * 2.4 + p.x
                        put(i, V3(p.x + sin(beat) * loose, p.y, p.z + sin(beat + 2) * loose), nor[i], col[i],
                            smooth((p.y - WAIST + 0.25) / 0.35), gold: keep[i])
                    }
                    let long = TAIL * smooth((t - LIFE_RISE) / 0.8)
                    var k = cars
                    for row in 0...TAIL_ROWS {
                        let u = Double(row) / Double(TAIL_ROWS)
                        // Each wisp drawn in as it goes down, and left behind the way it came from.
                        let narrow = 1 - 0.62 * pow(u, 1.3), sway = u * u * 0.45
                        let faint = 1.35 * pow(1 - u, 0.9) * smooth(Double(row) / 2 + 0.35)
                        for seg in 0..<TAIL_SEGS {
                            let a = Double(seg) / Double(TAIL_SEGS) * Double.pi * 2
                            let w = ExtraLife.waist[seg]
                            let lobe = 0.5 + 0.5 * cos(a * LOBES + t * 1.5)
                            put(k, V3(w.at.x * narrow + sin(t * 4.2 - u * 3.2) * sway, WAIST + 0.1 - long * u * (0.45 + 0.55 * lobe),
                                      w.at.z * narrow + sin(t * 5.1 - u * 3.8 + a) * sway), w.out, PALE, faint)
                            k += 1
                        }
                    }
                }
            }
        }
        soul.positions = points; soul.colors = colors; soul.alphas = alphas
        depth.positions = soul.positions; depth.colors = soul.colors; depth.alphas = soul.alphas
    }
    /// The outline of the car's waist, a rounded box, and which way it faces.
    private static let waist: [(at: V3, out: V3)] = (0..<TAIL_SEGS).map { seg in
        let a = Double(seg) / Double(TAIL_SEGS) * Double.pi * 2, c = cos(a), s = sin(a), p = 2.0 / 5
        let nx = jsSign(c) * pow(abs(c), 2 - p) / 1.72, nz = jsSign(s) * pow(abs(s), 2 - p) / 0.86
        let l = hypot(nx, nz), n = l == 0 ? 1 : l
        return (V3(jsSign(c) * pow(abs(c), p) * 1.72, 0, jsSign(s) * pow(abs(s), p) * 0.86), V3(nx / n, 0.12, nz / n))
    }

    // MARK: The kit

    func pose(kit: Kit) {
        guard let root = kit.node("extra-life") else { return }
        root.visible = visible
        guard visible else { return }
        root.position = SIMD3(Float(position.x), Float(position.y), Float(position.z))
        root.quaternion = simd_quatf(ix: Float(quaternion.x), iy: Float(quaternion.y), iz: Float(quaternion.z), r: Float(quaternion.w))
        root.setScale(scale)
        for key in ExtraLife.KEYS { kit.node(key, under: root)?.visible = true }
        // No triangles left is no geometry handed over, and the node would then draw the kit's own.
        let copy = kit.node(ExtraLife.KEYS[0], under: root)
        copy?.visible = !depth.indices.isEmpty
        copy?.position = SIMD3(Float(behind.x), Float(behind.y), Float(behind.z))
    }
    func geometries() -> [String: DynamicGeometry] {
        guard visible else { return [:] }
        return depth.indices.isEmpty ? [ExtraLife.KEYS[1]: soul] : [ExtraLife.KEYS[0]: depth, ExtraLife.KEYS[1]: soul]
    }
}
