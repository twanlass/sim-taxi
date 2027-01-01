import Foundation

// city/graveyard.js under `WALL_SMASH`: the breakable wall (`createWall`), the headstones, the
// statue and the two gates knocked over (`createStanding`), and city/graffiti.js `hideGraffiti` for a piece painted on a
// length that went. The meshes are the bake's (`graveyard-wall`, `graveyard-stones`, `graffiti` in
// Data/city.bin); their lengths' and stones' vertex ranges, the collision boxes and the measurements
// come from Data/game.json (tools/gamestate.mjs, off `__taxi.graveWall`). Each edit is a write into a
// copy of the bake's positions, handed to the renderer (`Renderer.patchPositions`) when it moves, as
// the web writes its position buffer. Normals, colours and indices stay the bake's, as on the web.

/// One baked mesh's positions as built, and as they stand now; `version` moves on every edit.
final class PatchedMesh {
    let name: String
    let vertices: Int
    private(set) var built: [Float] = []
    var now: [Float] = []
    var version = 0
    /// The renderer has been asked for the bake's positions (once, found or not).
    var tried = false
    init(name: String, vertices: Int) { self.name = name; self.vertices = vertices }
    /// The bake's positions, once (the renderer's copy). False when they are not the mesh this data
    /// was read off: then nothing is ever written into it.
    func bind(_ positions: [Float]) -> Bool {
        guard built.isEmpty else { return true }
        guard positions.count == vertices * 3 else {
            print("[native] \(name): the bake has \(positions.count / 3) vertices, game.json \(vertices): re-bake both")
            return false
        }
        built = positions
        now = positions
        return true
    }
    var bound: Bool { !built.isEmpty }
    func y(_ v: Int) -> Double { Double(now[v * 3 + 1]) }
    func x(_ v: Int) -> Double { Double(now[v * 3]) }
    func z(_ v: Int) -> Double { Double(now[v * 3 + 2]) }
    func set(_ v: Int, _ x: Double, _ y: Double, _ z: Double) {
        guard bound else { return }
        now[v * 3] = Float(x); now[v * 3 + 1] = Float(y); now[v * 3 + 2] = Float(z)
    }
    func setY(_ v: Int, _ y: Double) { guard bound else { return }; now[v * 3 + 1] = Float(y) }
    func restore() { guard bound else { return }; now = built; version += 1 }
}

/// What `GraveWall.smash` answered: one length knocked out.
struct WallPiece { var cx: Double, cz: Double, alongX: Bool, len: Double }

// --- The breakable wall -----------------------------------------------------------------------

/// How far past the body's circle the hole reaches either side, so the flanks clear it.
private let HOLE_MARGIN = 0.3
/// The widest hole one hit makes, either side of the car's line: a glance along the wall stops here.
private let HOLE_MAX = 3.0
/// A stump beside the hole keeps this share of the wall's height, at random...
private let STUMP = (0.3, 0.7)
/// ...falling away this much more toward the hole, so its top is a break rather than a step.
private let STUMP_SLOPE = 0.25

final class GraveWall {
    final class Chunk {
        let box: FreeChunk
        let alongX: Bool, nx: Double, nz: Double, pier: Bool, corner: Bool
        let wallRange: (Int, Int), copeRange: (Int, Int)
        var stump = false
        var cx: Double { box.cx }
        var cz: Double { box.cz }
        var hx: Double { box.hx }
        var hz: Double { box.hz }
        var alive: Bool { get { box.alive } set { box.alive = newValue } }
        init(_ c: GraveWallData.Chunk) {
            box = FreeChunk(cx: c.cx, cz: c.cz, hx: c.hx, hz: c.hz)
            alongX = c.alongX; nx = c.nx; nz = c.nz; pier = c.pier; corner = c.corner
            wallRange = c.wallRange; copeRange = c.copeRange
        }
    }

    let chunks: [Chunk]
    let mesh: PatchedMesh
    let dims: WallDims
    private let byBox: [ObjectIdentifier: Chunk]

    init(_ data: GraveWallData) {
        chunks = data.chunks.map(Chunk.init)
        mesh = PatchedMesh(name: "graveyard-wall", vertices: data.vertices.wall)
        dims = data.dims
        byBox = Dictionary(uniqueKeysWithValues: chunks.map { (ObjectIdentifier($0.box), $0) })
    }

    var breakables: [FreeChunk] { chunks.map { $0.box } }
    func chunk(_ box: FreeChunk) -> Chunk? { byBox[ObjectIdentifier(box)] }

    private func fold(_ range: (Int, Int), _ c: Chunk) {
        for v in range.0..<(range.0 + range.1) { mesh.set(v, c.cx, dims.foot - 0.2, c.cz) }
    }
    /// Cut `c` down to a stump, its top falling away toward `side` (+1 or -1 along the run).
    private func stump(_ c: Chunk, _ side: Double, _ rand: Double) {
        let keep = STUMP.0 + rand * (STUMP.1 - STUMP.0)
        if mesh.bound {
            for v in c.wallRange.0..<(c.wallRange.0 + c.wallRange.1) {
                if mesh.y(v) <= dims.foot + 0.01 { continue }
                let u = c.alongX ? mesh.x(v) - c.cx : mesh.z(v) - c.cz
                let half = c.alongX ? c.hx : c.hz
                let f = max(0.15, keep - STUMP_SLOPE * (u * side) / half)
                mesh.setY(v, dims.foot + dims.wallH * f)
            }
        }
        fold(c.copeRange, c)
        c.stump = true
    }

    /// Knock a hole in the wall at the length `hit`, for a body of radius `r` at (x, z) going
    /// (dx, dz). Every length on that run within the body's reach along the wall goes, and the one
    /// standing either side of the hole is cut to a stump. A corner's pier ends two runs, and a hit on
    /// one opens both. Answers the lengths knocked out.
    func smash(_ hitBox: FreeChunk, x: Double, z: Double, dx: Double, dz: Double, r: Double) -> [WallPiece] {
        guard let hit = chunk(hitBox) else { return [] }
        var out: [WallPiece] = []
        for alongX in hit.corner ? [true, false] : [hit.alongX] {
            let along = alongX ? abs(dx) : abs(dz)
            let square = max(0.35, (max(0, 1 - along * along)).squareRoot())
            let reach = min(HOLE_MAX, (r + HOLE_MARGIN) / square)
            let line = alongX ? hit.cz : hit.cx
            let at = { (c: Chunk) -> Double in alongX ? c.cx : c.cz }
            let half = { (c: Chunk) -> Double in alongX ? c.hx : c.hz }
            var u0 = alongX ? x : z
            // Off a corner the hole is round where the car will cross the wall, not where it is.
            if hit.corner {
                let to = alongX ? dx : dz, over = alongX ? dz : dx
                u0 = abs(over) < 0.35 ? at(hit) : u0 + (to * (line - (alongX ? z : x))) / over
            }
            let run = chunks.filter { ($0.corner || $0.alongX == alongX) && abs((alongX ? $0.cz : $0.cx) - line) < 1e-3 }
                .sorted { at($0) < at($1) }
            // The hit length goes whatever the arithmetic says: it is the one the bumper is on.
            var went = hit.corner
            for c in run {
                if !c.alive { continue }
                if c !== hit && abs(at(c) - u0) > reach + half(c) * 0.4 { continue }
                c.alive = false
                went = true
                fold(c.wallRange, c)
                fold(c.copeRange, c)
                out.append(WallPiece(cx: c.cx, cz: c.cz, alongX: alongX, len: half(c) * 2))
            }
            // The stumps: the nearest length still standing either side of what went, on the same run, and
            // never a corner's pier.
            if !went { continue }
            let gone = run.filter { !$0.alive }
            let lo = gone.map(at).min()!
            let hi = gone.map(at).max()!
            if let below = run.filter({ $0.alive && at($0) < lo }).last, !below.stump, !below.corner {
                stump(below, 1, hash01(below.cx * 3.1, below.cz * 1.7))
            }
            if let above = run.first(where: { $0.alive && at($0) > hi }), !above.stump, !above.corner {
                stump(above, -1, hash01(above.cx * 1.3, above.cz * 2.9))
            }
        }
        mesh.version += 1
        return out
    }

    /// The wall as it was built, every length standing.
    func restore() {
        mesh.restore()
        for c in chunks { c.alive = true; c.stump = false }
    }
}

// --- The headstones, the statue and the gates, knocked down ------------------------------------------------
//
// Scenery the car goes through, the way it goes through a post box: no slowing, no damage. What it
// leaves is a stump, every vertex above `floor` brought down to it.

final class GraveMarkers {
    final class Marker {
        let x: Double, z: Double, r: Double, floor: Double, height: Double, kind: String, range: (Int, Int)
        /// A gate's lanterns, in `graveyard-glow`.
        let glowRange: (Int, Int)?
        var down = false
        init(_ m: GraveWallData.Marker) {
            x = m.x; z = m.z; r = m.r; floor = m.floor; height = m.height; kind = m.kind; range = m.range; glowRange = m.glowRange
        }
    }
    let list: [Marker]
    let mesh: PatchedMesh
    /// The gates' lantern glass, which has no stump to be: folded under the lawn when its gate goes.
    let glow: PatchedMesh
    private let dims: WallDims

    init(_ data: GraveWallData) {
        list = data.markers.map(Marker.init)
        mesh = PatchedMesh(name: "graveyard-stones", vertices: data.vertices.stones)
        glow = PatchedMesh(name: "graveyard-glow", vertices: data.vertices.glow)
        dims = data.dims
    }

    /// Knock down everything standing that the drawn taxi at (x, z), facing (fx, fz), overlaps:
    /// `halfLen` along and `halfW` across, each with the marker's own reach. Answers what went.
    func knock(x: Double, z: Double, fx: Double, fz: Double, halfLen: Double, halfW: Double) -> [Marker] {
        var out: [Marker] = []
        for s in list where !s.down {
            let dx = s.x - x
            let dz = s.z - z
            if abs(dx * fx + dz * fz) >= halfLen + s.r || abs(dx * fz - dz * fx) >= halfW + s.r { continue }
            s.down = true
            if mesh.bound {
                for v in s.range.0..<(s.range.0 + s.range.1) where mesh.y(v) > s.floor { mesh.setY(v, s.floor) }
            }
            if let g = s.glowRange, glow.bound {
                for v in g.0..<(g.0 + g.1) { glow.set(v, s.x, dims.foot - 0.2, s.z) }
                glow.version += 1
            }
            out.append(s)
        }
        if !out.isEmpty { mesh.version += 1 }
        return out
    }

    /// Everything standing again.
    func restore() {
        mesh.restore()
        glow.restore()
        for s in list { s.down = false }
    }
}

// --- city/graffiti.js `hideGraffiti`, for the pieces on the wall --------------------------------

final class GraveGraffiti {
    final class Site {
        let x: Double, z: Double, nx: Double, nz: Double, tx: Double, tz: Double, w: Double, range: (Int, Int)
        var gone = false
        init(_ g: GraveWallData.Graffiti) { x = g.x; z = g.z; nx = g.nx; nz = g.nz; tx = g.tx; tz = g.tz; w = g.w; range = g.range }
    }
    let sites: [Site]
    let mesh: PatchedMesh

    init(_ data: GraveWallData) {
        sites = data.graffiti.map(Site.init)
        mesh = PatchedMesh(name: "graffiti", vertices: data.vertices.graffiti)
    }

    /// Take a piece off its wall: its quad folded to a point under the lawn.
    func hide(_ s: Site) {
        s.gone = true
        for v in s.range.0..<(s.range.0 + s.range.1) { mesh.set(v, s.x, -1, s.z) }
        mesh.version += 1
    }

    /// Every piece back as built.
    func restore() {
        for s in sites { s.gone = false }
        mesh.restore()
    }
}
