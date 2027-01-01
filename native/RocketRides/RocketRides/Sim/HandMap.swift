import Foundation

// What a hand put at the edge of the map (city/blockswaps.js): the river's bend, the loading bay and the fog's
// line. Their numbers are Data/sim.json's; the ground, the banks and the buildings there are baked.

/// sandbar.js `bendShape` and what reads it: an S in the river past the west ring road, an arc, a straight and
/// an arc back, each bank square off the middle by half the width there. A function of x like the rest of the shore.
final class RiverBend {
    let x: Double, x1: Double, inner: Double, outer: Double, run: Double, rad: Double, sine: Double, cosine: Double
    let lead: Double, len: Double, base: Double, midZ: Double, drop: Double, wide: [Double]
    /// `southEase`: the south bank's own way in, one cubic from the bridge to just past the first turn.
    let ease: (from: Double, over: Double, to: Double, z: Double, A: Double, B: Double)?
    private static let BANK_STEP = 0.4
    /// The city's, or nil on a straight river (Data/sim.json `riverBend`).
    static var current: RiverBend?
    private static func smooth01(_ t: Double) -> Double { let c = max(0, min(1, t)); return c * c * (3 - 2 * c) }
    private lazy var tables: [[Double]] = [-1.0, 1.0].map { side in
        let n = Int((len / RiverBend.BANK_STEP).rounded(.up))
        return (0...n).map { bankAt(side, len * Double($0) / Double(n)).x }
    }

    init(_ o: [String: Any]) {
        func d(_ k: String, _ from: [String: Any]) -> Double { (from[k] as! NSNumber).doubleValue }
        x = d("x", o); x1 = d("x1", o); inner = d("inner", o); outer = d("outer", o); run = d("run", o)
        rad = d("rad", o); sine = d("sin", o); cosine = d("cos", o); lead = d("lead", o); len = d("len", o)
        base = d("base", o); midZ = d("midZ", o); drop = d("drop", o)
        wide = (o["wide"] as! [NSNumber]).map(\.doubleValue)
        ease = (o["ease"] as? [String: Any]).map { (d("from", $0), d("over", $0), d("to", $0), d("z", $0), d("A", $0), d("B", $0)) }
    }

    func easeZ(_ x: Double) -> Double {
        guard let e = ease else { return 0 }
        let u = max(0, (e.from - x) / e.over)
        return e.z + u * u * (e.A + e.B * u)
    }
    /// How much wider than itself the river is `s` along the middle; before 0 is the stretch leading in.
    func wideAt(_ s: Double) -> Double {
        if s <= 0 { return wide[0] * RiverBend.smooth01(1 + s / lead) }
        let half = len / 2
        return s < half ? wide[0] + (wide[1] - wide[0]) * RiverBend.smooth01(s / half)
            : wide[1] + (wide[2] - wide[1]) * RiverBend.smooth01((s - half) / half)
    }
    /// The middle of the river `s` along, and the way square out of it to the north bank.
    private func courseAt(_ s: Double) -> (x: Double, z: Double, nx: Double, nz: Double) {
        let r = (inner + outer) / 2
        if s <= 0 { return (x - s, midZ, 0, -1) }
        if s >= len { return (x1 - (s - len), midZ + drop, 0, -1) }
        let t = min(s / r, rad, (len - s) / r)
        let nx = -sin(t), nz = -cos(t)
        if s > len / 2 && t < rad { return (x1 - r * nx, midZ + drop - r - r * nz, nx, nz) }
        let on = max(0, s - r * rad)
        return (x + r * nx - on * cos(rad), midZ + r + r * nz + on * sin(rad), nx, nz)
    }
    /// A bank `s` along, north (-1) or south (1): square out from the middle by half the width there.
    private func bankAt(_ side: Double, _ s: Double) -> (x: Double, z: Double) {
        let c = courseAt(s)
        let by = (-side * (base + wideAt(s))) / 2
        return (c.x + c.nx * by, c.z + c.nz * by)
    }
    /// z of a bank at a world x west of where the bend starts: looked up, then closed in on.
    func bankZ(_ side: Double, _ x: Double) -> Double {
        if side > 0, let e = ease, x > e.to { return easeZ(x) }
        if x <= x1 { return midZ + drop + (side * (base + wide[2])) / 2 }
        let table = tables[side < 0 ? 0 : 1]
        let n = table.count - 1
        var lo = 0, hi = n
        while hi - lo > 1 { let m = (lo + hi) >> 1; if table[m] > x { lo = m } else { hi = m } }
        var a = (len * Double(lo)) / Double(n), b = (len * Double(hi)) / Double(n)
        var xa = table[lo], xb = table[hi]
        var at = (x: 0.0, z: 0.0)
        for _ in 0..<6 {
            let m = xa == xb ? a : min(b, max(a, a + ((b - a) * (xa - x)) / (xa - xb)))
            at = bankAt(side, m)
            if abs(at.x - x) < 1e-7 { break }
            if at.x > x { a = m; xa = at.x } else { b = m; xb = at.x }
        }
        return at.z
    }
    /// sandbar.js `bendAt` on the middle's own radius: how far toward +Z a boat has come at x, and how steeply.
    func course(_ at: Double) -> (drop: Double, slope: Double) {
        let r = (inner + outer) / 2, u = x - at
        if u <= 0 { return (0, 0) }
        let a = min(u, r * sine)
        let b = min(max(u - r * sine, 0), run)
        let c = min(max((r + r) * sine + run - u, 0), r * sine)
        let ca = (r * r - a * a).squareRoot(), cc = (r * r - c * c).squareRoot()
        return (r - ca + (b * sine) / cosine + cc - r * cosine, -min(a / ca, c / cc))
    }
}

/// city/layby.js: the loading bay beside the west ring road. The kerb and the walk round it are baked; what is here
/// is whether the taxi is on its asphalt. No lane goes in, so the traffic does not know about it.
enum LayBy {
    static var plan: (z0: Double, z1: Double, depth: Double, flare: Double)?
    static func contains(_ x: Double, _ z: Double) -> Bool {
        guard let b = plan else { return false }
        let kerb = lineX(0) - halfRoadZ(0)
        guard x <= kerb, z > b.z0, z < b.z1 else { return false }
        let u = max(0, min(1, min(z - b.z0, b.z1 - z) / b.flare))
        return x > kerb - b.depth * u * u * (3 - 2 * u)
    }
}

// game/fogline.js and game/edgefog.js: the line the fog of war keeps to, as a map of distances. It is a loop of
// points shaped by hand (`FOG_LINES`, city/blockswaps.js; Data/sim.json `fogLine`), and how far a point is from it is
// 300 segments to ask, so it is worked out once: the fog's shader reads it as a texture (Renderer.swift) and the
// wall that stops the taxi reads the same numbers (`FreeCollider.edge`).

enum FogLine {
    /// The map: `2 * SPAN` of world a side in `SIZE` texels.
    static let SPAN = 160.0
    static let SIZE = 128
    /// Points laid between two of the loop's own.
    private static let STEPS = 8
    /// Where the line stands in the bank: this far past where the bank is measured from.
    static let AT = 6.0
    /// How far past the line the wall is (freedrive.js `FOG_PAST`).
    static let PAST = 5.0

    static var points: [SIMD2<Double>] = [] { didSet { if points != oldValue { made = nil } } }
    static var drawn: Bool { !points.isEmpty }
    private static var made: [Float]?
    /// The distances, row by row from (-SPAN, -SPAN).
    static var map: [Float] {
        if let made { return made }
        let m = draw()
        made = m
        return m
    }

    /// The smooth closed curve through the points (centripetal Catmull-Rom).
    private static func curve() -> [SIMD2<Double>] {
        let n = points.count
        func gap(_ u: SIMD2<Double>, _ v: SIMD2<Double>) -> Double {
            let g = hypot(u.x - v.x, u.y - v.y).squareRoot()
            return g == 0 ? 1e-3 : g
        }
        var out: [SIMD2<Double>] = []
        for i in 0..<n {
            let p = [-1, 0, 1, 2].map { points[(i + $0 + n) % n] }
            var t = [0.0]
            for k in 0..<3 { t.append(t[k] + gap(p[k], p[k + 1])) }
            for k in 0..<STEPS {
                let at = t[1] + ((t[2] - t[1]) * Double(k)) / Double(STEPS)
                func mix(_ u: SIMD2<Double>, _ v: SIMD2<Double>, _ a: Double, _ b: Double) -> SIMD2<Double> {
                    let l = u * (b - at), r = v * (at - a)
                    return (l + r) / (b - a)
                }
                let a = [0, 1, 2].map { mix(p[$0], p[$0 + 1], t[$0], t[$0 + 1]) }
                out.append(mix(mix(a[0], a[1], t[0], t[2]), mix(a[1], a[2], t[1], t[3]), t[1], t[2]))
            }
        }
        return out
    }

    private static func draw() -> [Float] {
        if points.isEmpty { return [Float](repeating: -1e3, count: SIZE * SIZE) }
        let ring = curve()
        var seg: [(ax: Double, az: Double, dx: Double, dz: Double, inv: Double)] = []
        for (i, a) in ring.enumerated() {
            let b = ring[(i + 1) % ring.count], dx = b.x - a.x, dz = b.y - a.y
            seg.append((a.x, a.y, dx, dz, 1 / max(dx * dx + dz * dz, 1e-9)))
        }
        var out = [Float](repeating: 0, count: SIZE * SIZE)
        let texel = 2 * SPAN / Double(SIZE)
        out.withUnsafeMutableBufferPointer { out in
            seg.withUnsafeBufferPointer { seg in
                for j in 0..<SIZE {
                    for i in 0..<SIZE {
                        let x = (Double(i) + 0.5) * texel - SPAN, z = (Double(j) + 0.5) * texel - SPAN
                        var best = Double.infinity, inside = false
                        for s in seg {
                            let px = x - s.ax, pz = z - s.az
                            let t = min(1, max(0, (px * s.dx + pz * s.dz) * s.inv))
                            let ex = px - s.dx * t, ez = pz - s.dz * t
                            best = min(best, ex * ex + ez * ez)
                            if (pz < 0) != (pz < s.dz) && px < (s.dx * pz) / s.dz { inside.toggle() }
                        }
                        out[j * SIZE + i] = Float((inside ? -best.squareRoot() : best.squareRoot()) + AT)
                    }
                }
            }
        }
        return out
    }

    /// `readFogMap`: how far (x, z) is into the bank, between the four nearest texels, as the shader has it.
    static func read(_ x: Double, _ z: Double) -> Double {
        let map = self.map
        func at(_ v: Double) -> Double { min(Double(SIZE) - 1.001, max(0, (v / (2 * SPAN) + 0.5) * Double(SIZE) - 0.5)) }
        let u = at(x), v = at(z)
        let i = Int(u), j = Int(v)
        let a = u - Double(i), b = v - Double(j), k = j * SIZE + i
        return (Double(map[k]) * (1 - a) + Double(map[k + 1]) * a) * (1 - b)
            + (Double(map[k + SIZE]) * (1 - a) + Double(map[k + SIZE + 1]) * a) * b
    }
}
