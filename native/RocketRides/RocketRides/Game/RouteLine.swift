import Foundation
import simd

// game/routeline.js: the route band, the glowing ribbon from the taxi to where it is going. The
// path itself is Route.swift's (`routePath`, `trimPathFrom`); this is the band's triangles and the
// uniforms its shader reads. The web rewrites a BufferGeometry each frame with three attributes,
// `position`, `aDist` (distance along the path) and `aSide` (+1 / −1 across it); here those are a
// DynamicGeometry named `route-line`, with `aDist`/`aSide`/`aPinch` carried in the colour channel, and the
// fragment shader is Shaders.metal's flag 131072 (`routeNodeMaterial`, the GPU path).

private let WIDTH = ROAD_W / 2 * 0.85
private let HALF_WIDTH = WIDTH / 2
let ROUTE_HEAD_GAP = 4.0
private let FADE_HEAD = 6.0
private let FADE_TAIL = 10.0
private let Y = 0.03
// ROUTE_OPACITY (0.38) is TargetRing.swift's.
private let LOOP_REACH = 4.0
private let ROLLOUT_SPEED = 110.0
private let ROLLOUT_MAX = 0.35
private let GRAB_WIDEN = 0.3
let BAND_HALF_WIDTHS = [HALF_WIDTH, HALF_WIDTH * (1 + GRAB_WIDEN)]
private let GRAB_RISE = 0.06
private let GRAB_FALL = 0.18

/// `?candycane=classic` (launch argument `-candycane classic`): Santa's band wears the clock like any
/// other fare's.
let CANDY_BAND = UserDefaults.standard.string(forKey: "candycane") != "classic"
/// How a ride's path is drawn, the Settings page's Drop-off path row (settings.js `DROP_PATHS`, routeline.js
/// `pathLook`): the torn paper, the painted line in the rider's own colour or in one yellow, or the lane-wide band.
/// `-pathline paper|rider|yellow|band` holds one over the row, and `classic` is the band.
enum DropPath {
    static let LOOKS: [(key: String, label: String)] = [("paper", "Torn paper"), ("rider", "Rider color"), ("yellow", "Yellow"), ("band", "Old band")]
    static let FORCED: String? = {
        guard let asked = UserDefaults.standard.string(forKey: "pathline") else { return nil }
        return asked == "classic" ? "band" : LOOKS.first { $0.key == asked }?.key
    }()
    /// The look being drawn: read every frame by the band, and by the disc and the arrow for their colour.
    static var look: String = picked()
    static func picked() -> String {
        if let FORCED { return FORCED }
        let saved = GameSettings.shared.dropPath()
        return LOOKS.contains { $0.key == saved } ? saved! : "paper"
    }
    static func pick(_ key: String) {
        GameSettings.shared.setDropPath(key)
        look = FORCED ?? key
    }
    /// routeline.js `pathPaint`: what `RouteLine.setPaint` takes for the look.
    static var paint: RouteLine.Paint { look == "band" ? .band : look == "paper" ? .paper : .line }
}

/// The torn paper's ribbon, half its width (routeline.js `PAPER.half`). The scraps are all in Shaders.metal.
let PAPER_HALF = 0.95
/// PALETTE.paperRoute.
let PAPER_ROUTE = "#F5C130"

// The painted line (routeline.js `LINE`): four centre dashes wide, and how far it wanders off the lane's middle.
let LINE_WIDTH = 0.18 * 4
private let LINE_WIGGLE = 0.55
private let LINE_STEP = 0.7
/// Clear of the bumper, which is 2 units ahead of the car's middle.
private let LINE_GAP = 2.9
/// How much of a path's end `bendTo` looks for the disc in: the bend, and a junction before it.
private let BEND_REACH = 24.0
private func wiggleAt(_ s: Double) -> Double {
    LINE_WIGGLE * (0.6 * sin(s * 0.62) + 0.35 * sin(s * 1.13 + 1.7) + 0.25 * sin(s * 0.29 + 4))
}

/// `path` as a hand would draw it: resampled every LINE_STEP from its far end, so it holds still on the road as
/// the car eats it, and pushed off its own line.
func wigglePath(_ path: RoutePath) -> RoutePath {
    let pts = path.pts
    var out: [(x: Double, z: Double, s: Double)] = []
    var from = 0.0, next = 0.0
    var k = pts.count - 1
    while k > 0 {
        let a = pts[k], b = pts[k - 1]
        k -= 1
        let len = jsHypot(b.x - a.x, b.z - a.z)
        if len < 1e-6 { continue }
        while next < from + len {
            let t = (next - from) / len
            out.append((a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t, next))
            next += LINE_STEP
        }
        from += len
    }
    out.append((pts[0].x, pts[0].z, from))
    var drawn = out.indices.map { k -> PathPoint in
        let p = out[k], a = out[max(k - 1, 0)], b = out[min(k + 1, out.count - 1)]
        var len = jsHypot(b.x - a.x, b.z - a.z)
        if len == 0 { len = 1 }
        // Straight into the disc: the wave starts from nothing at the far end.
        let off = wiggleAt(p.s) * min(1, p.s / 4)
        return PathPoint(x: p.x - (b.z - a.z) / len * off, z: p.z + (b.x - a.x) / len * off)
    }
    drawn.reverse()
    return RoutePath(pts: Array(drawn.suffix(MAX_POINTS - 1)), onward: path.onward, stopAlong: path.stopAlong)
}

/// `path` carried off the lane and on to `to`, stopping `short` of it: the disc is on the pavement corner.
func bendTo(_ path: RoutePath, _ to: XZ, _ short: Double) -> RoutePath {
    let pts = path.pts
    var back = 0.0
    var k = pts.count - 1
    while k > 0 && back < 7 { back += jsHypot(pts[k].x - pts[k - 1].x, pts[k].z - pts[k - 1].z); k -= 1 }
    let end = pts[pts.count - 1]
    var seg = jsHypot(pts[k + 1].x - pts[k].x, pts[k + 1].z - pts[k].z)
    if seg == 0 { seg = 1 }
    let t = min(1, max(0, (back - 7) / seg))
    let a = XZ(x: pts[k].x + (pts[k + 1].x - pts[k].x) * t, z: pts[k].z + (pts[k + 1].z - pts[k].z) * t)
    let c = XZ(x: (a.x + 2 * end.x) / 3, z: (a.z + 2 * end.z) / 3)
    var out = Array(pts[0...k])
    for n in 0...12 {
        let p = bezier(a, c, to, Double(n) / 12)
        out.append(PathPoint(x: p.x, z: p.z))
    }
    // Cut where the end of it first crosses the rim: at the Y and the V the lane itself runs past the disc. Only the
    // last stretch, as a lap can pass the same corner earlier on.
    var m = out.count - 1
    var left = 0.0
    while m > 0 && left < BEND_REACH { left += jsHypot(out[m].x - out[m - 1].x, out[m].z - out[m - 1].z); m -= 1 }
    while m < out.count - 1 {
        let p = out[m]
        let dx = out[m + 1].x - p.x, dz = out[m + 1].z - p.z
        let fx = p.x - to.x, fz = p.z - to.z
        if jsHypot(fx, fz) <= short { out.removeSubrange((m + 1)...); break }
        m += 1
        let qa = dx * dx + dz * dz, qb = fx * dx + fz * dz
        let root = qb * qb - qa * (fx * fx + fz * fz - short * short)
        if qa < 1e-12 || root < 0 { continue }
        let u = (-qb - root.squareRoot()) / qa
        if u < 0 || u > 1 { continue }
        out.removeSubrange(m...)
        out.append(PathPoint(x: p.x + dx * u, z: p.z + dz * u))
        break
    }
    return RoutePath(pts: out, onward: path.onward, stopAlong: path.stopAlong)
}

/// The deck's height as it is built, straight between its facet planes: the line has points between them, and the
/// true curve runs under the facets near each foot of the hump, where the line sank into the deck.
func deckFacetAt(_ x: Double, _ z: Double) -> Double {
    guard let banks = riverBanks(), z > banks.z0, z < banks.z1 else { return deckHeightAt(x, z).y }
    let facet = (banks.z1 - banks.z0) / Double(DECK_SEGMENTS)
    let n = min(DECK_SEGMENTS - 1, Int((z - banks.z0) / facet))
    let t = (z - banks.z0) / facet - Double(n)
    return deckHeightAt(x, banks.z0 + Double(n) * facet).y * (1 - t) + deckHeightAt(x, banks.z0 + Double(n + 1) * facet).y * t
}

/// A floor for `pinch`, where `cutLoops` gathers the inside edge onto one point.
private let MIN_PINCH = 1e-3

private struct Off { var x: Double; var z: Double }

private func crossing(_ p: Off, _ q: Off, _ r: Off, _ s: Off) -> Off? {
    let dx1 = q.x - p.x, dz1 = q.z - p.z
    let dx2 = s.x - r.x, dz2 = s.z - r.z
    let den = dx1 * dz2 - dz1 * dx2
    if abs(den) < 1e-12 { return nil }
    let t = ((r.x - p.x) * dz2 - (r.z - p.z) * dx2) / den
    let u = ((r.x - p.x) * dz1 - (r.z - p.z) * dx1) / den
    if t <= 1e-9 || t >= 1 - 1e-9 || u <= 1e-9 || u >= 1 - 1e-9 { return nil }
    return Off(x: p.x + dx1 * t, z: p.z + dz1 * t)
}

private func cutLoops(_ path: [PathPoint], _ offs: inout [Off], _ along: [Double], _ halfWidth: Double) {
    let n = path.count
    func at(_ k: Int) -> Off { Off(x: path[k].x + offs[k].x, z: path[k].z + offs[k].z) }
    var a = 0
    while a < n - 2 {
        var b = a + 2
        while b < n - 1 && along[b] - along[a + 1] < LOOP_REACH * halfWidth { b += 1 }
        b -= 1
        while b > a + 1 {
            if let x = crossing(at(a), at(a + 1), at(b), at(b + 1)) {
                for k in (a + 1)...b { offs[k] = Off(x: x.x - path[k].x, z: x.z - path[k].z) }
                a = b - 1
                break
            }
            b -= 1
        }
        a += 1
    }
    // The edge doubling straight back on itself: the point it overshoots to moves back to the next.
    for k in stride(from: 1, to: n - 1, by: 1) {
        let p = at(k), q = at(k + 1)
        let back = (q.x - p.x) * (path[k + 1].x - path[k].x) + (q.z - p.z) * (path[k + 1].z - path[k].z)
        if back < -1e-9 { offs[k] = Off(x: q.x - path[k].x, z: q.z - path[k].z) }
    }
}

private func mitreOffsets(_ path: [PathPoint], _ halfWidth: Double) -> [Off] {
    var dirs: [Off] = []
    for k in 0..<max(0, path.count - 1) {
        let dx = path[k + 1].x - path[k].x, dz = path[k + 1].z - path[k].z
        var len = jsHypot(dx, dz)
        if len == 0 { len = 1 }
        dirs.append(Off(x: dx / len, z: dz / len))
    }
    if dirs.isEmpty { dirs.append(Off(x: 1, z: 0)) }
    var offsets: [Off] = []
    for k in 0..<path.count {
        let into = dirs[min(max(k - 1, 0), dirs.count - 1)]
        let outOf = dirs[min(k, dirs.count - 1)]
        let nx = -outOf.z, nz = outOf.x
        var tx = into.x + outOf.x, tz = into.z + outOf.z
        let tLen = jsHypot(tx, tz)
        if tLen < 1e-4 { offsets.append(Off(x: nx * halfWidth, z: nz * halfWidth)); continue }
        tx /= tLen; tz /= tLen
        let mx = -tz, mz = tx
        let denom = mx * nx + mz * nz
        let scale = abs(denom) > 0.25 ? halfWidth / denom : halfWidth
        offsets.append(Off(x: mx * scale, z: mz * scale))
    }
    return offsets
}

private func bandOffsets(_ path: [PathPoint], _ halfWidth: Double) -> [(pos: Off, neg: Off)] {
    let mitres = mitreOffsets(path, halfWidth)
    var pos = mitres
    var neg = mitres.map { Off(x: -$0.x, z: -$0.z) }
    var along = [0.0]
    for k in 1..<max(1, path.count) { along.append(along[k - 1] + jsHypot(path[k].x - path[k - 1].x, path[k].z - path[k - 1].z)) }
    cutLoops(path, &pos, along, halfWidth)
    cutLoops(path, &neg, along, halfWidth)
    return (0..<pos.count).map { (pos[$0], neg[$0]) }
}

struct BandVertex {
    var k: Int; fileprivate var o: Off; var side: Double
    /// How long the quad is along this vertex's own edge, against its longer edge: weighted by it,
    /// distance runs straight across a bend instead of kinking at the quad's diagonal.
    var pinch = 1.0
    var ox: Double { o.x }
    var oz: Double { o.z }
}

/// Two triangles a segment, split along whichever diagonal keeps both the same way up.
func bandTriangles(_ path: [PathPoint], _ halfWidth: Double) -> [[BandVertex]] {
    let offsets = bandOffsets(path, halfWidth)
    func at(_ v: BandVertex) -> Off { Off(x: path[v.k].x + v.o.x, z: path[v.k].z + v.o.z) }
    func area(_ p: Off, _ q: Off, _ r: Off) -> Double { (q.x - p.x) * (r.z - p.z) - (q.z - p.z) * (r.x - p.x) }
    var tris: [[BandVertex]] = []
    for k in 0..<max(0, path.count - 1) {
        var A = BandVertex(k: k, o: offsets[k].pos, side: 1)
        var B = BandVertex(k: k + 1, o: offsets[k + 1].pos, side: 1)
        var C = BandVertex(k: k + 1, o: offsets[k + 1].neg, side: -1)
        var D = BandVertex(k: k, o: offsets[k].neg, side: -1)
        let (a, b, c, d) = (at(A), at(B), at(C), at(D))
        let inner = jsHypot(b.x - a.x, b.z - a.z), outer = jsHypot(c.x - d.x, c.z - d.z)
        let longest = max(inner, outer, 1e-6)
        A.pinch = max(inner / longest, MIN_PINCH); B.pinch = A.pinch
        C.pinch = max(outer / longest, MIN_PINCH); D.pinch = C.pinch
        if area(a, b, c) * area(a, c, d) >= 0 { tris.append([A, B, C]); tris.append([A, C, D]) }
        else { tris.append([A, B, D]); tris.append([B, C, D]) }
    }
    return tris
}

/// `createRouteLine`: the band's state and its rewritten geometry.
final class RouteLine {
    /// The fragment shader's uniforms (routeNodeMaterial), as the web leaves them after `update`.
    struct Uniforms {
        var color = hexLinear("#FFE873")   // PALETTE.routeLine
        var opacity = ROUTE_OPACITY
        var length = 1.0, headGap = ROUTE_HEAD_GAP, fadeHead = FADE_HEAD, fadeTail = FADE_TAIL
        var time = 0.0, reveal = 0.0, grab = 0.0, grabDist = 0.0, stop = 1e9, chevron = 0.0, candy = 0.0
        /// Half the painted line's width, 0 for the band, or under 0 for the torn paper: minus half its ribbon.
        var paint = 0.0
    }
    private(set) var u = Uniforms()
    private(set) var visible = false
    private(set) var geometry = DynamicGeometry()
    private let halfWidth: Double
    private var revealTarget: Spot? = nil
    private var revealOwner: ObjectIdentifier? = nil
    private var revealElapsed = 0.0
    private var revealSpeed = 0.0
    private var grabWant = 0.0
    private var grabAt = 0.0
    enum Paint { case band, line, paper }
    private var painted = Paint.band

    init(halfWidth: Double = HALF_WIDTH) { self.halfWidth = halfWidth }

    func setColor(_ hex: String) { u.color = hexLinear(hex) }
    func setChevrons(_ on: Bool) { u.chevron = on ? 1 : 0 }
    /// Red and white candy cane stripes for Santa's trip; paint the band white with it. The renderer
    /// also lays it down `normal` rather than added (`Renderer.additive`).
    func setCandy(_ on: Bool) { u.candy = on ? 1 : 0 }
    /// The painted line or the torn paper, for the taxi's own path. The band under the candy cane, whatever is asked.
    func setPaint(_ kind: Paint) { painted = kind }
    func setOpacity(_ v: Double) { u.opacity = v }
    func setGrab(_ held: Bool, _ at: Double? = nil) { grabWant = held ? 1 : 0; if let at { grabAt = at } }
    func replaySweep() { revealElapsed = 0; revealSpeed = 0 }
    func hide() { visible = false }

    /// `update(car, route, dt, fixedPath)`. `pendingTarget` is the identity the rollout sweep keys
    /// off. The web compares objects, and each fare carries its own target object; a Spot compares
    /// by junction, so `owner` (the fare the target belongs to) stands in for the object: without
    /// it two jobs to the same corner in a row did not replay the sweep. `path` is the fixed path
    /// when there is one.
    func update(pendingTarget: Spot?, owner: AnyObject? = nil, path: RoutePath, _ dt: Double, to: (at: XZ, r: Double)? = nil) {
        u.time += dt
        let rate = grabWant > u.grab ? GRAB_RISE : GRAB_FALL
        u.grab += (grabWant - u.grab) * min(1, dt / rate)
        u.grabDist = grabAt
        let ownerId = owner.map { ObjectIdentifier($0) }
        if pendingTarget != revealTarget || ownerId != revealOwner {
            revealTarget = pendingTarget
            revealOwner = ownerId
            revealElapsed = 0
            revealSpeed = 0
        }
        revealElapsed += dt
        var path = path
        if path.pts.count < 2 { visible = false; return }
        let line = painted != .band && u.candy == 0
        let paper = line && painted == .paper
        let lineHalf = paper ? PAPER_HALF : LINE_WIDTH / 2
        u.paint = paper ? -PAPER_HALF : line ? LINE_WIDTH / 2 : 0
        if line {
            if let to { path = bendTo(path, to.at, to.r) }
            path = densifyOverWater(paper ? path : wigglePath(path))
            if path.pts.count < 2 { visible = false; return }
        }
        let pts = path.pts
        var s = [0.0]
        for k in 1..<pts.count { s.append(s[k - 1] + jsHypot(pts[k].x - pts[k - 1].x, pts[k].z - pts[k - 1].z)) }
        let total = s[s.count - 1]
        if total < 0.01 { visible = false; return }
        u.stop = path.stopAlong ?? 1e9
        let squeeze = min(1, total * 0.9 / (ROUTE_HEAD_GAP + FADE_HEAD + FADE_TAIL))
        u.length = total
        u.headGap = line ? LINE_GAP : ROUTE_HEAD_GAP * squeeze
        u.fadeHead = FADE_HEAD * squeeze
        u.fadeTail = FADE_TAIL * squeeze
        let cap = total + FADE_TAIL * squeeze
        if revealSpeed == 0 { revealSpeed = max(ROLLOUT_SPEED, cap / ROLLOUT_MAX) }
        u.reveal = min(cap, revealSpeed * revealElapsed)
        let tris = bandTriangles(pts, (line ? lineHalf : halfWidth) * (1 + GRAB_WIDEN * u.grab))
        var g = DynamicGeometry()
        g.positions.reserveCapacity(tris.count * 9)
        g.colors.reserveCapacity(tris.count * 9)
        for tri in tris {
            for v in tri {
                let x = pts[v.k].x + v.o.x, z = pts[v.k].z + v.o.z
                g.positions += [Float(x), Float(Y + (line ? deckFacetAt(x, z) : deckHeightAt(x, z).y)), Float(z)]
                g.colors += [Float(s[v.k] * v.pinch), Float(v.side), Float(v.pinch)]
            }
        }
        geometry = g
        visible = !tris.isEmpty
    }
}
