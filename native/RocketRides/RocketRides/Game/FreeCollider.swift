import Foundation

// game/freedrive.js, the first half: where free driving may go. `createCollider` (the signed
// distance field the body is pushed out of), `buildingBoxes` (the boxes it is built from, off a
// height field), and the stick's geometry (`screenToGround`, `viewSquash`, `stickBasis`,
// `headingToStick`, `stickMagnet`, `magnet`). Same names, same order of operations.
//
// The boxes themselves are baked (tools/gamestate.mjs -> Data/game.json, read by GameData.swift):
// the height field they come off is rasterised from the built city's meshes, which the app does not
// rebuild. `buildingBoxes` is ported for whoever ports game/sightline.js's field.

// A circle standing in for the car, about its centre: the body is 1.7 wide and 3.4 long, drawn at
// 1.18. Small enough to pass a lane; the nose reaches past it.
private let WALL_SMOOTH = 2.0
// The edge fog's reach (city/grid.js `SLAB_MARGIN`, city/ground.js `EDGE_FADE`, `SLAB_RADIUS`): a
// free taxi can run on past the ring road into the fog, half way out to the island's faded rim.
// Both live in Game/WorldGrid.swift.
private let SLAB_RADIUS = 22.0
let EDGE_REACH = SLAB_MARGIN / 2 + EDGE_FADE / 2
// `?edgewall=classic` and the big city put the wall back on the ring road: neither is ported.
private func edgeReachDefault() -> Double { EDGE_REACH }
// Buildings closer than this are one box: a gap the body cannot get through is not a gap.
private let MERGE_GAP = 3.0
// How round the railings' corners are where a walk meets a deck (`RAIL_WALL`): enough that a body
// sliding round one is not snagged by a crease in the field, little enough that the fillet stays
// inside the railing post (0.14) rather than out over the water.
private let RAIL_ROUND = 0.25

struct FreeBox {
    var cx: Double, cz: Double, hx: Double, hz: Double
    /// The outline it carries where a box does not fit (the flatiron), as x, z pairs.
    var poly: [SIMD2<Double>] = []
}
struct FreePost { var x: Double, z: Double, r: Double }
/// `wall`: a piece of the drawbridge's pillars and the ramps up to them, not something standing on the road.
struct FreeCapsule { var ax: Double, az: Double, bx: Double, bz: Double, r: Double, wall = false
    /// A parked ramp truck's: its place in the plan, which `FreeCollider.openRigs` goes by.
    var rig: Int? = nil
}
/// One breakable length of wall (city/graveyard.js `WALL_SMASH`): its box, and whether it still stands.
/// A class, so the collider and the wall (Game/GraveWall.swift) share the one `alive`.
final class FreeChunk {
    let cx: Double, cz: Double, hx: Double, hz: Double
    var alive = true
    init(cx: Double, cz: Double, hx: Double, hz: Double) { self.cx = cx; self.cz = cz; self.hx = hx; self.hz = hz }
    var box: FreeBox { FreeBox(cx: cx, cz: cz, hx: hx, hz: hz) }
}
/// What `onSmash` is told: the length hit, the body at (x, z) going (dx, dz), `into` u/s straight in.
struct FreeSmash { var chunk: FreeChunk; var x: Double, z: Double, dx: Double, dz: Double, into: Double, r: Double }
/// `breakables`: the lengths and their bounds.
struct FreeBreakables {
    var chunks: [FreeChunk]
    var x0: Double, x1: Double, z0: Double, z1: Double
    init(_ chunks: [FreeChunk]) {
        self.chunks = chunks
        x0 = chunks.map { $0.cx - $0.hx }.min() ?? 0
        x1 = chunks.map { $0.cx + $0.hx }.max() ?? 0
        z0 = chunks.map { $0.cz - $0.hz }.min() ?? 0
        z1 = chunks.map { $0.cz + $0.hz }.max() ?? 0
    }
}
/// A length of road as the collider reads it: a street, or one of the chords an arc of the Y or the V is
/// cut into (`pieces` of `net.edges[].curve`, cut by tools/gamestate.mjs).
struct FreeEdge { var ax: Double, az: Double, bx: Double, bz: Double, halfWidth: Double }
/// game/sightline.js `buildHeightField`'s answer, as `buildingBoxes` reads it.
struct HeightField { var nx: Int, nz: Int, cell: Double, heights: [Float], x0: Double, z0: Double }
/// What `toScreen(dx, dz)` answers: a world delta on the ground as a delta in screen px, y down.
struct ScreenXY { var x: Double, y: Double }

// The trig and `hypot` here are V8's own, bit for bit (JSMath.swift), not libm's: a body sliding
// along a wall asks `d >= R` on a knife edge every frame.
func freeWrap(_ a: Double) -> Double { jsAtan2(jsSin(a), jsCos(a)) }

func freeToSegment(_ x: Double, _ z: Double, _ ax: Double, _ az: Double, _ bx: Double, _ bz: Double) -> (dist: Double, t: Double) {
    let dx = bx - ax
    let dz = bz - az
    let l2 = dx * dx + dz * dz
    let len2 = l2 != 0 ? l2 : 1
    let t = max(0, min(1, ((x - ax) * dx + (z - az) * dz) / len2))
    return (jsHypot(x - (ax + dx * t), z - (az + dz * t)), t)
}

/// The polynomial smooth minimum: `min` with the crease rounded over a band `k` wide.
private func smin(_ a: Double, _ b: Double, _ k: Double) -> Double {
    if k <= 0 { return min(a, b) }
    let h = max(k - abs(a - b), 0) / k
    return min(a, b) - h * h * k * 0.25
}
private func smax(_ a: Double, _ b: Double, _ k: Double) -> Double { -smin(-a, -b, k) }

private func capsuleDistance(_ x: Double, _ z: Double, _ c: FreeCapsule) -> Double {
    freeToSegment(x, z, c.ax, c.az, c.bx, c.bz).dist - c.r
}
/// game/freedrive.js `polyDistance`: signed, negative inside.
private func polyDistance(_ x: Double, _ z: Double, _ poly: [SIMD2<Double>]) -> Double {
    var d = Double.infinity
    var inside = false
    var j = poly.count - 1
    for k in poly.indices {
        let a = poly[k], b = poly[j]
        let ex = b.x - a.x, ez = b.y - a.y
        let t = max(0, min(1, ((x - a.x) * ex + (z - a.y) * ez) / (ex * ex + ez * ez)))
        d = min(d, jsHypot(x - a.x - ex * t, z - a.y - ez * t))
        if (a.y > z) != (b.y > z) && x < (ex * (z - a.y)) / ez + a.x { inside.toggle() }
        j = k
    }
    return inside ? -d : d
}
private func boxDistance(_ x: Double, _ z: Double, _ b: FreeBox) -> Double {
    if !b.poly.isEmpty { return polyDistance(x, z, b.poly) }
    let qx = abs(x - b.cx) - b.hx
    let qz = abs(z - b.cz) - b.hz
    return jsHypot(max(qx, 0), max(qz, 0)) + min(max(qx, qz), 0)
}

/// One box per cluster of buildings: flood the height field's cells taller than `minH` into
/// islands, take each island's bounds, then merge boxes closer than `gap`.
func buildingBoxes(_ field: HeightField?, minH: Double = 1.2, gap: Double = MERGE_GAP) -> [FreeBox] {
    guard let field else { return [] }
    let nx = field.nx, nz = field.nz, cell = field.cell, x0 = field.x0, z0 = field.z0
    let heights = field.heights
    var seen = [UInt8](repeating: 0, count: nx * nz)
    var boxes: [(x0: Double, x1: Double, z0: Double, z1: Double)] = []
    var stack: [Int] = []
    for start in 0..<(nx * nz) {
        if seen[start] != 0 || Double(heights[start]) <= minH { continue }
        var i0 = Int.max, i1 = Int.min, j0 = Int.max, j1 = Int.min
        seen[start] = 1
        stack.append(start)
        while let c = stack.popLast() {
            let ci = c / nz
            let cj = c % nz
            if ci < i0 { i0 = ci }
            if ci > i1 { i1 = ci }
            if cj < j0 { j0 = cj }
            if cj > j1 { j1 = cj }
            for (di, dj) in [(1, 0), (-1, 0), (0, 1), (0, -1)] {
                let ni = ci + di
                let nj = cj + dj
                if ni < 0 || nj < 0 || ni >= nx || nj >= nz { continue }
                let n = ni * nz + nj
                if seen[n] != 0 || Double(heights[n]) <= minH { continue }
                seen[n] = 1
                stack.append(n)
            }
        }
        boxes.append((x0 + Double(i0) * cell, x0 + Double(i1 + 1) * cell, z0 + Double(j0) * cell, z0 + Double(j1 + 1) * cell))
    }
    var merged = true
    while merged {
        merged = false
        var a = 0
        while a < boxes.count {
            var b = boxes.count - 1
            while b > a {
                // `b` can run past the end once a merge has popped the list: JS reads undefined there
                // only when b >= length, which the swap-and-pop below never leaves behind `b`.
                if b < boxes.count {
                    let A = boxes[a], B = boxes[b]
                    let dx = max(A.x0 - B.x1, B.x0 - A.x1, 0)
                    let dz = max(A.z0 - B.z1, B.z0 - A.z1, 0)
                    if dx * dx + dz * dz < gap * gap {
                        boxes[a] = (min(A.x0, B.x0), max(A.x1, B.x1), min(A.z0, B.z0), max(A.z1, B.z1))
                        boxes[b] = boxes[boxes.count - 1]
                        boxes.removeLast()
                        merged = true
                    }
                }
                b -= 1
            }
            a += 1
        }
    }
    return boxes.map { FreeBox(cx: ($0.x0 + $0.x1) / 2, cz: ($0.z0 + $0.z1) / 2, hx: ($0.x1 - $0.x0) / 2, hz: ($0.z1 - $0.z0) / 2) }
}

/// `createCollider`: the drivable ground as a signed distance, positive inside. The roads' own
/// corridors, joined (smoothly) to everything that is not a building, the river or past the rim;
/// then the drawbridge's gate and the parked cruiser cut back out.
final class FreeCollider {
    private struct Seg { let ax: Double, az: Double, bx: Double, bz: Double, half: Double }
    private let segs: [Seg]
    let boxes: [FreeBox]
    private let posts: [FreePost]
    private let capsules: [FreeCapsule]
    /// The capsules split: what stands on the road, and the drawbridge's walls (`wall`), which are measured
    /// only from within `WALL_NEAR` of the lot.
    private let standing: [FreeCapsule]
    private let walls: [FreeCapsule]
    /// The ramp trucks a taxi lined up on the ramp drives up rather than into (the web's `capsule.open`).
    var openRigs = Set<Int>()
    private func open(_ c: FreeCapsule) -> Bool { c.rig.map { openRigs.contains($0) } ?? false }
    private let wallBox: (x0: Double, x1: Double, z0: Double, z1: Double)
    private static let WALL_NEAR = 8.0
    private let smooth: () -> Double
    private let extra: () -> FreeBox?
    let breakables: FreeBreakables?
    let edgeReach: Double
    private let x0: Double, x1: Double, z0: Double, z1: Double
    private let ecx: Double, ecz: Double, ehx: Double, ehz: Double, er: Double
    // The river where it is drawn, its banks curving (`Sandbar.shoreAt`) (`RAIL_WALL`, game/freedrive.js): the channel between the walks'
    // railings (their inner faces, `RAIL_W / 2` off the line each rail is centred on), less each deck
    // out to its own railing's inner face (centred `RAIL_W` inside `outer`). `bridgeWall` 0 is
    // `?bridgewall=classic`, the bank roads' kerb lines.
    private struct Water { let strips: [(cx: Double, half: Double)] }
    private let water: Water?
    private let bridgeWall: () -> Bool

    init(edges: [FreeEdge], boxes: [FreeBox] = [], smooth: @escaping () -> Double = { WALL_SMOOTH },
         edgeReach: Double? = nil, posts: [FreePost] = [], capsules: [FreeCapsule] = [], extra: @escaping () -> FreeBox? = { nil },
         breakables: FreeBreakables? = nil, bridgeWall: @escaping () -> Bool = { true }) {
        segs = edges.map { Seg(ax: $0.ax, az: $0.az, bx: $0.bx, bz: $0.bz, half: $0.halfWidth) }
        self.boxes = boxes; self.posts = posts; self.capsules = capsules; self.smooth = smooth; self.extra = extra
        self.breakables = breakables
        standing = capsules.filter { !$0.wall }
        walls = capsules.filter { $0.wall }
        let xs = walls.flatMap { [$0.ax, $0.bx] }, zs = walls.flatMap { [$0.az, $0.bz] }, near = FreeCollider.WALL_NEAR
        wallBox = ((xs.min() ?? .infinity) - near, (xs.max() ?? -.infinity) + near, (zs.min() ?? .infinity) - near, (zs.max() ?? -.infinity) + near)
        self.bridgeWall = bridgeWall
        if River.waterEdges() != nil {
            let strips = River.bridgeLines().compactMap { i in River.bridgeSpan(i).map { (cx: $0.cx, half: $0.outer - RAIL_W * 1.5) } }
            water = Water(strips: strips)
        } else { water = nil }
        let reach = edgeReach ?? edgeReachDefault()
        self.edgeReach = reach
        x0 = lineX(0)
        x1 = lineX(GRID_I)
        z0 = lineZ(0)
        z1 = lineZ(GRID_J)
        // The rim: the ring road's rectangle grown by `edgeReach`, its corners rounded as the slab's are.
        ecx = (x0 + x1) / 2
        ecz = (z0 + z1) / 2
        ehx = (x1 - x0) / 2 + reach
        ehz = (z1 - z0) / 2 + reach
        er = reach > 0 ? SLAB_RADIUS + reach - SLAB_MARGIN / 2 : 0
    }

    private func edge(_ x: Double, _ z: Double) -> Double {
        if er <= 0 { return min(x - x0, x1 - x, z - z0, z1 - z) }
        if FogLine.drawn { return FogLine.AT + FogLine.PAST - FogLine.read(x, z) }
        let qx = abs(x - ecx) - (ehx - er)
        let qz = abs(z - ecz) - (ehz - er)
        return er - jsHypot(max(qx, 0), max(qz, 0)) - min(max(qx, qz), 0)
    }
    /// Positive where the railings let the car be: off the channel, or on a deck.
    private func waterFree(_ x: Double, _ z: Double, _ w: Water) -> Double {
        // The gap to the edge at this x, taken square to the bank rather than straight down z, or a slanting
        // railing would stand off its own line.
        let e = Sandbar.shoreAt(x), on = Sandbar.shoreAt(x + 0.25)
        var d = max((e.z0 - RAIL_W / 2 - z) / jsHypot(1, (on.z0 - e.z0) * 4),
                    (z - e.z1 - RAIL_W / 2) / jsHypot(1, (on.z1 - e.z1) * 4))
        for s in w.strips { d = smax(d, s.half - abs(x - s.cx), RAIL_ROUND) }
        return d
    }
    private func road(_ x: Double, _ z: Double) -> Double {
        var best = -Double.infinity
        for s in segs {
            let d = s.half - freeToSegment(x, z, s.ax, s.az, s.bx, s.bz).dist
            if d > best { best = d }
        }
        return best
    }

    func distance(_ x: Double, _ z: Double) -> Double {
        let k = smooth()
        var ground = edge(x, z)
        let railed = water != nil && bridgeWall()
        if !railed, let banks = riverBanks() { ground = smin(ground, max(banks.z0 - z, z - banks.z1), k) }
        var built = Double.infinity
        for b in boxes {
            let d = boxDistance(x, z, b)
            if d < built { built = d }
        }
        if built < .infinity { ground = smin(ground, built, k) }
        // A post is a hard circle, not blended: a trunk has no kerb to round into.
        for p in posts {
            let dx = x - p.x
            let dz = z - p.z
            if abs(dx) > p.r + 4 || abs(dz) > p.r + 4 { continue }
            let d = jsHypot(dx, dz) - p.r
            if d < ground { ground = d }
        }
        var free = smax(road(x, z), ground, k)
        // The railings go in after the union and only a little rounded (`RAIL_ROUND`).
        if railed, let w = water { free = smin(free, waterFree(x, z, w), RAIL_ROUND) }
        if let gate = extra() { free = smin(free, boxDistance(x, z, gate), k) }
        for c in standing where !open(c) { free = smin(free, capsuleDistance(x, z, c), k) }
        // `walls` are drawn to the line they are meant to be, so they join each other hard and the railings
        // as the railings do.
        if x > wallBox.x0 && x < wallBox.x1 && z > wallBox.z0 && z < wallBox.z1 {
            var ramp = Double.infinity
            for c in walls { ramp = min(ramp, capsuleDistance(x, z, c)) }
            free = smin(free, ramp, RAIL_ROUND)
        }
        // The breakable wall, hard-edged like the posts: a smooth min over a length 0.46 thick would
        // round it away, and the edges of a hole are meant to be sharp.
        if let wall = nearestBreakable(x, z), wall.d < free { free = wall.d }
        return free
    }

    /// The standing length of breakable wall nearest (x, z) and how far it is, or nil.
    func nearestBreakable(_ x: Double, _ z: Double) -> (chunk: FreeChunk, d: Double)? {
        guard let b = breakables else { return nil }
        if x < b.x0 - 4 || x > b.x1 + 4 || z < b.z0 - 4 || z > b.z1 + 4 { return nil }
        var best: FreeChunk? = nil
        var d = Double.infinity
        for c in b.chunks where c.alive {
            let e = boxDistance(x, z, c.box)
            if e < d { d = e; best = c }
        }
        return best.map { ($0, d) }
    }

    /// The breakable length the body of radius `r` at (x, z) is up against, if the nearest thing it
    /// is touching is one; else nil. A length beside a pier, with the pier nearer, is not.
    func breakableAt(_ x: Double, _ z: Double, _ r: Double) -> (chunk: FreeChunk, d: Double)? {
        guard let wall = nearestBreakable(x, z), wall.d < r else { return nil }
        return wall.d <= distance(x, z) + 1e-6 ? wall : nil
    }

    func normal(_ x: Double, _ z: Double) -> XZ? {
        let e = 0.05
        let gx = distance(x + e, z) - distance(x - e, z)
        let gz = distance(x, z + e) - distance(x, z - e)
        let l = jsHypot(gx, gz)
        return l > 1e-9 ? XZ(x: gx / l, z: gz / l) : nil
    }

    /// What a contact point is against: "wall" (a breakable one) | "car" | "tree" | "building" | "river" | "edge".
    func wallKind(_ x: Double, _ z: Double) -> String {
        var built = Double.infinity
        for b in boxes { built = min(built, boxDistance(x, z, b)) }
        let banks = riverBanks()
        let river = water != nil && bridgeWall() ? waterFree(x, z, water!) : banks != nil ? max(banks!.z0 - z, z - banks!.z1) : Double.infinity
        let rim = edge(x, z)
        var post = Double.infinity
        for p in posts { post = min(post, jsHypot(x - p.x, z - p.z) - p.r) }
        var cap = Double.infinity
        for c in capsules where !open(c) {
            let d = capsuleDistance(x, z, c)
            if c.wall { built = min(built, d) } else { cap = min(cap, d) }
        }
        let wall = nearestBreakable(x, z)?.d ?? Double.infinity
        if wall <= post && wall <= built && wall <= cap && wall <= river && wall <= rim { return "wall" }
        if cap <= post && cap <= built && cap <= river && cap <= rim { return "car" }
        if post <= built && post <= river && post <= rim { return "tree" }
        if built <= river && built <= rim { return "building" }
        return river <= rim ? "river" : "edge"
    }

    func onRoad(_ x: Double, _ z: Double) -> Bool { road(x, z) >= 0 || Sandbar.onCutCorner(x, z) || LayBy.contains(x, z) }
    /// How far inside a road corridor (x, z) is; negative outside it.
    func roadDepth(_ x: Double, _ z: Double) -> Double { road(x, z) }
    func inside(_ x: Double, _ z: Double) -> Bool { distance(x, z) >= 0 }
}

// --- The stick's geometry ------------------------------------------------------------------------

/// How much the 3/4 view squashes the ground's up-screen axis (the sine of the camera's elevation),
/// worked out of `toScreen` rather than assumed; nil when it cannot be.
func viewSquash(_ toScreen: (Double, Double) -> ScreenXY) -> Double? {
    let a = toScreen(1, 0)
    let b = toScreen(0, 1)
    let perp = a.x * b.x
    let len = a.x * a.x - b.x * b.x
    let s2 = abs(perp) >= abs(len) ? -(a.y * b.y) / perp : (b.y * b.y - a.y * a.y) / len
    return s2.isFinite && s2 > 0 ? sqrt(s2) : nil
}

/// The ground's two axes as the stick reads them: as drawn (`correct` 1), or with the camera's tilt
/// undone (`correct` 0), which puts the streets on the stick's diagonals.
func stickBasis(_ toScreen: (Double, Double) -> ScreenXY, _ correct: Double = 1) -> (a: ScreenXY, b: ScreenXY) {
    var a = toScreen(1, 0)
    var b = toScreen(0, 1)
    let squash = viewSquash(toScreen)
    if correct < 1, let squash {
        let scale = (1 + (squash - 1) * max(0, correct)) / squash
        a.y *= scale
        b.y *= scale
    }
    return (a, b)
}

/// A push on the stick (screen px, y down) as a unit direction on the ground, or nil.
func screenToGround(_ sx: Double, _ sy: Double, _ toScreen: (Double, Double) -> ScreenXY, _ correct: Double = 1) -> XZ? {
    let (a, b) = stickBasis(toScreen, correct)
    let det = a.x * b.y - a.y * b.x
    if abs(det) < 1e-9 { return nil }
    let wx = (sx * b.y - sy * b.x) / det
    let wz = (a.x * sy - a.y * sx) / det
    let l = jsHypot(wx, wz)
    return l > 1e-9 ? XZ(x: wx / l, z: wz / l) : nil
}

/// The other way: a heading as the unit push that asks for it.
func headingToStick(_ yaw: Double, _ toScreen: (Double, Double) -> ScreenXY, _ correct: Double = 1) -> ScreenXY {
    let (a, b) = stickBasis(toScreen, correct)
    let wx = jsCos(yaw)
    let wz = -jsSin(yaw)
    let sx = wx * a.x + wz * b.x
    let sy = wx * a.y + wz * b.y
    let h = jsHypot(sx, sy)
    let l = h != 0 ? h : 1
    return ScreenXY(x: sx / l, y: sy / l)
}

/// The street the thumb is within `assist` of, measured on the stick; nil when none.
func stickMagnet(_ sx: Double, _ sy: Double, _ toScreen: (Double, Double) -> ScreenXY, _ correct: Double = 1, _ assist: Double) -> Double? {
    let (a, b) = stickBasis(toScreen, correct)
    let thumb = jsAtan2(sy, sx)
    var best: Double? = nil
    var bestOff = assist
    for q in 0..<4 {
        let yaw = freeWrap(Double(q) * (Double.pi / 2))
        let wx = jsCos(yaw)
        let wz = -jsSin(yaw)
        let off = abs(freeWrap(jsAtan2(wx * a.y + wz * b.y, wx * a.x + wz * b.x) - thumb))
        if off <= bestOff {
            bestOff = off
            best = yaw
        }
    }
    return best
}

/// How long a chord a bent street is cut into.
private let BEND_STEP = 2.5
/// A curve as straight pieces: itself if it is a line.
func pieces(_ curve: Curve) -> [(p: XZ, q: XZ, s0: Double, s1: Double)] {
    let length = curve.length
    let n = curve.kind == "line" ? 1 : max(1, Int((length / BEND_STEP).rounded(.up)))
    return (0..<n).map { k in
        let s0 = (length * Double(k)) / Double(n)
        let s1 = (length * Double(k + 1)) / Double(n)
        return (curve.at(s0), curve.at(s1), s0, s1)
    }
}
