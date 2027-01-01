import Foundation

// geometry/riderglyph.js: the special riders' marks, extruded glyphs the height of the crystal with a
// black outline: one, two or three busts, a lightning bolt, a star. Built here rather than baked: the
// app draws one on a copy of the slot's question mark (the same Lambert fill and inverted black hull)
// with these vertices in place of its own (Game/FaresPose.swift, `KitNode.geometryKey`).

private typealias P2 = SIMD2<Double>
/// `round` is a bust's head or shoulders (its hull stands level with it, not proud), `line` is on the outline only.
private struct GlyphPart { let points: [P2]; var z = 0.0; var round = false; var line = false }

private let RIM_WORLD = 0.14
private let DEPTH_SHARE = 0.18
/// How far back a part at z = -1 stands, in depths: clear of the whole of the front part's hull, whose back
/// faces are the outline between them.
private let STEP = 1.6

private func signedArea(_ p: [P2]) -> Double {
    var a = 0.0
    for i in p.indices { let q = p[(i + 1) % p.count]; a += p[i].x * q.y - q.x * p[i].y }
    return a / 2
}
private func unit(_ v: P2) -> P2 {
    let l = hypot(v.x, v.y)
    return l == 0 ? v : v / l
}

/// The polygon grown outward by `grow`, mitred at every corner, a mitre held to three times it.
private func offsetPolygon(_ points: [P2], _ grow: Double) -> [P2] {
    if grow == 0 { return points }
    let out: Double = signedArea(points) > 0 ? 1 : -1
    let n = points.count
    func normal(_ i: Int) -> P2 {
        let d = unit(points[(i + 1) % n] - points[i])
        return P2(d.y * out, -d.x * out)
    }
    return points.indices.map { i in
        let n1 = normal(i)
        var m = normal((i - 1 + n) % n) + n1
        if m.x * m.x + m.y * m.y < 1e-9 { return points[i] + n1 * grow }
        m = unit(m)
        return points[i] + m * (grow * min(3, 1 / max(1e-3, m.x * n1.x + m.y * n1.y)))
    }
}

/// Ear clipping of a simple counter-clockwise polygon: the cap's triangles, as indices.
private func triangulate(_ p: [P2]) -> [(Int, Int, Int)] {
    func cross(_ a: P2, _ b: P2, _ c: P2) -> Double { (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x) }
    var ring = Array(p.indices)
    var out: [(Int, Int, Int)] = []
    while ring.count > 3 {
        let n = ring.count
        guard let k = ring.indices.first(where: { k in
            let i = ring[(k + n - 1) % n], j = ring[k], l = ring[(k + 1) % n]
            if cross(p[i], p[j], p[l]) <= 0 { return false }
            return !ring.contains { q in
                q != i && q != j && q != l && cross(p[i], p[j], p[q]) >= 0 && cross(p[j], p[l], p[q]) >= 0 && cross(p[l], p[i], p[q]) >= 0
            }
        }) else { break }
        out.append((ring[(k + n - 1) % n], ring[k], ring[(k + 1) % n]))
        ring.remove(at: k)
    }
    out.append((ring[0], ring[1], ring[2]))
    return out
}

private func disc(_ cx: Double, _ cy: Double, _ r: Double, sides: Int = 24) -> [P2] {
    (0..<sides).map { i in
        let a = Double.pi / 2 + Double(i) / Double(sides) * Double.pi * 2
        return P2(cx + cos(a) * r, cy + sin(a) * r)
    }
}
/// The dome of shoulders under a head at (x, y) of radius `r`.
private func shoulders(_ x: Double, _ y: Double, _ r: Double, sides: Int = 20) -> [P2] {
    (0...sides).map { i in
        let a = Double(i) / Double(sides) * Double.pi
        return P2(x + cos(a) * 1.5 * r, y - SHOULDER_DROP * r + sin(a) * 1.1 * r)
    }
}
private func busts(_ heads: [(x: Double, y: Double, r: Double, z: Double)]) -> [GlyphPart] {
    let front = heads.first { $0.z == 0 }!
    return heads.flatMap { [GlyphPart(points: disc($0.x, $0.y, $0.r), z: $0.z, round: true),
                            GlyphPart(points: shoulders($0.x, $0.y, $0.r), z: $0.z, round: true)] }
        + heads.filter { $0.z != 0 }.map { neckFill(front.x, $0.x, $0.z) }
}
private let HEAD_R = 0.5
/// Head centre to baseline, in head radii.
private let SHOULDER_DROP = 2.25
/// A head of `share` of the full radius, `x` off the middle, on the baseline they all stand on.
private func behind(_ x: Double, _ share: Double) -> (x: Double, y: Double, r: Double, z: Double) {
    (x, (share - 1) * SHOULDER_DROP * HEAD_R, HEAD_R * share, -1)
}
/// A strip of outline between the front neck and one behind it, over the gap the necks and shoulders leave.
private func neckFill(_ a: Double, _ b: Double, _ z: Double) -> GlyphPart {
    let x0 = min(a, b), x1 = max(a, b), y = -1.1 * HEAD_R
    return GlyphPart(points: [P2(x0, y - 0.1), P2(x1, y - 0.1), P2(x1, y + 0.1), P2(x0, y + 0.1)], z: z, round: true, line: true)
}
/// The pay tag, "3x" or "5x" (riderglyph.js `payParts`): block digits with the corners cut, one unit high, and a cross.
private func payParts(_ digit: [(Double, Double)]) -> [GlyphPart] {
    let arm = 0.36, c = 0.28, r = 0.5.squareRoot()
    let times: [(Double, Double)] = [(1, c), (c, c), (c, 1), (-c, 1), (-c, c), (-1, c), (-1, -c), (-c, -c), (-c, -1), (c, -1), (c, -c), (1, -c)]
    return [GlyphPart(points: digit.map { P2($0.0, $0.1) }),
            GlyphPart(points: times.map { P2(PAY_W + 0.14 + arm * (0.905 + ($0.0 - $0.1) * r), arm * (0.905 + ($0.0 + $0.1) * r)) })]
}
private let PAY_T = 0.2, PAY_W = 0.64, PAY_C = 0.12
private let PAY_3: [(Double, Double)] = {
    let t = PAY_T, w = PAY_W, c = PAY_C
    return [(0, 0), (w - c, 0), (w, c), (w, 0.5 - c / 2), (w - c / 2, 0.5), (w, 0.5 + c / 2), (w, 1 - c), (w - c, 1), (0, 1),
            (0, 1 - t), (w - t, 1 - t), (w - t, 0.5 + t / 2), (0.14, 0.5 + t / 2), (0.14, 0.5 - t / 2), (w - t, 0.5 - t / 2), (w - t, t), (0, t)]
}()
private let PAY_5: [(Double, Double)] = {
    let t = PAY_T, w = PAY_W, c = PAY_C
    return [(0, 0), (w - c, 0), (w, c), (w, 0.5 + t / 2 - c), (w - c, 0.5 + t / 2), (t, 0.5 + t / 2), (t, 1 - t), (w, 1 - t), (w, 1), (0, 1),
            (0, 0.5 - t / 2), (w - t, 0.5 - t / 2), (w - t, t), (0, t)]
}()
private let GLYPH_PARTS: [String: [GlyphPart]] = [
    "pay3": payParts(PAY_3),
    "pay5": payParts(PAY_5),
    "thrill": [GlyphPart(points: [(-0.15, 1.2), (0.75, 1.2), (0.22, 0.25), (0.78, 0.25), (-0.45, -1.3), (-0.02, -0.12), (-0.6, -0.12)]
        .map { P2($0.0 * 1.35, $0.1) })],
    "celeb": [GlyphPart(points: (0..<10).map { i in
        let r = i % 2 == 0 ? 1.25 : 0.56
        let a = Double.pi / 2 + Double(i) / 10 * Double.pi * 2
        return P2(cos(a) * r, sin(a) * r)
    })],
    "group1": busts([(0, 0, HEAD_R, 0)]),
    "group2": busts([(-0.5, 0, HEAD_R, 0), behind(0.54, 0.86)]),
    "group3": busts([behind(-0.9, 0.86), behind(0.9, 0.86), (0, 0, HEAD_R, 0)]),
]

/// The product of two quaternions, `b` first.
func quatTimes(_ a: SIMD4<Double>, _ b: SIMD4<Double>) -> SIMD4<Double> {
    SIMD4(a.x * b.w + a.w * b.x + a.y * b.z - a.z * b.y,
          a.y * b.w + a.w * b.y + a.z * b.x - a.x * b.z,
          a.z * b.w + a.w * b.z + a.x * b.y - a.y * b.x,
          a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z)
}

enum RiderGlyph {
    /// How a glyph moves (riderglyph.js): a slow float, and a slow turn about its own upright with a lean
    /// and a slide a beat behind it.
    static let TURN_RATE = 1.2, TURN_ANGLE = 0.6, TURN_TRAIL = 0.7, TURN_LEAN = 0.09, TURN_SWAY = 0.16
    static let FLOAT_HEIGHT = 0.4
    static func float(_ t: Double) -> Double { (0.5 - 0.5 * cos(2 * TURN_RATE * t)) * FLOAT_HEIGHT }
    /// faremarker.js `turnGlyph`: which way it faces at `t`, and how far it has slid along its arc. `still` 0
    /// holds it square on. Shared with the heads over an occupied robo-taxi (Game/RoboTaxis.swift).
    static func turn(_ t: Double, still: Double = 1) -> (quaternion: SIMD4<Double>, slide: SIMD3<Double>) {
        let at = t * TURN_RATE
        let trail = sin(at - TURN_TRAIL) * still
        let yaw = sin(at) * TURN_ANGLE * still / 2, roll = -trail * TURN_LEAN / 2
        // BILLBOARD * rotZ(roll) * rotY(yaw), the web's Euler 'ZYX'.
        let own = quatTimes(SIMD4(0, 0, sin(roll), cos(roll)), SIMD4(0, sin(yaw), 0, cos(yaw)))
        return (quatTimes(FareMarkerConsts.BILLBOARD, own), FareMarkerConsts.RIGHT * (trail * TURN_SWAY))
    }
    /// The tag's size against the heads and its height over their middle (riderglyph.js).
    static let PAY_SCALE = 0.8, PAY_LIFT = Diamond.DIAMOND_HALF_H * 1.8 + 0.3
    static let KINDS = ["pay3", "pay5", "thrill", "celeb", "group1", "group2", "group3"]
    /// The names a glyph's fill and outline go under in `Game.geometries()`.
    static func key(_ kind: String, rim: Bool) -> String { rim ? "glyph-\(kind)-rim" : "glyph-\(kind)" }

    /// ridechip.js `chipGlyph`: the glyph for whoever is aboard, their special mark or a head per rider.
    static func chip(_ fare: Fare) -> String {
        switch fare.special {
        case .thrill: return "thrill"
        case .celeb: return "celeb"
        default: return "group\(min(3, max(1, fare.party)))"
        }
    }
    /// A glyph's flat outlines, back to front, for drawing it on the HUD (UI/HUDView.swift).
    static func outlines(_ kind: String) -> [[SIMD2<Double>]] {
        let parts = GLYPH_PARTS[kind]!.filter { !$0.line }
        return (parts.filter { $0.z < 0 } + parts.filter { $0.z >= 0 }).map(\.points)
    }

    private static var cache: [String: DynamicGeometry] = [:]
    /// Built once a kind: flat-shaded triangles, the hull wound as the fill is (its material draws
    /// back faces only).
    static func geometry(_ kind: String, rim: Bool) -> DynamicGeometry {
        let k = key(kind, rim: rim)
        if let hit = cache[k] { return hit }
        let g = build(GLYPH_PARTS[kind]!, grow: rim ? RIM_WORLD * (kind.hasPrefix("pay") ? 1.2 : 1) : 0)
        cache[k] = g
        return g
    }

    private static func build(_ parts: [GlyphPart], grow: Double) -> DynamicGeometry {
        // Off the ungrown outline, so the glyph and its hull share one scale and one centre.
        let all = parts.flatMap { $0.points }
        let minX = all.map(\.x).min()!, maxX = all.map(\.x).max()!
        let minY = all.map(\.y).min()!, maxY = all.map(\.y).max()!
        let scale = 2 * Diamond.DIAMOND_HALF_H / (maxY - minY)
        let g = grow / scale
        let depth = DEPTH_SHARE * (maxY - minY)
        let mid = P2((minX + maxX) / 2, (minY + maxY) / 2)
        var out = DynamicGeometry()
        func tri(_ a: SIMD3<Double>, _ b: SIMD3<Double>, _ c: SIMD3<Double>) {
            let u = b - a, v = c - a
            var n = SIMD3(u.y * v.z - u.z * v.y, u.z * v.x - u.x * v.z, u.x * v.y - u.y * v.x)
            let l = (n.x * n.x + n.y * n.y + n.z * n.z).squareRoot()
            if l > 0 { n /= l }
            for p in [a, b, c] {
                out.positions += [Float(p.x * scale), Float(p.y * scale), Float(p.z * scale)]
                out.normals += [Float(n.x), Float(n.y), Float(n.z)]
            }
        }
        for part in parts where grow > 0 || !part.line {
            var p = offsetPolygon(part.points, g)
            if signedArea(p) < 0 { p.reverse() }
            let d = part.round ? depth : depth + 0.4 * g
            let back = -d / 2 - (part.round ? 0.1 * g : 0) + part.z * depth * STEP
            func at(_ i: Int, _ z: Double) -> SIMD3<Double> { SIMD3(p[i].x - mid.x, p[i].y - mid.y, z) }
            for (a, b, c) in triangulate(p) {
                tri(at(a, back + d), at(b, back + d), at(c, back + d))
                tri(at(c, back), at(b, back), at(a, back))
            }
            for i in p.indices {
                let j = (i + 1) % p.count
                tri(at(i, back), at(j, back), at(j, back + d))
                tri(at(i, back), at(j, back + d), at(i, back + d))
            }
        }
        return out
    }
}
