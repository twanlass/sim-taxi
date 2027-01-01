import Foundation

// Data/game.json (tools/gamestate.mjs): what the game layer stands on that comes off the built
// city's meshes, which the app does not rebuild. For free driving: the collider's boxes exactly as
// main.js hands them to `createFreeDrive` (L2688), the parked cruiser's capsule, the road edges, and
// the drawbridge's standing geometry. `probes` are the web collider's own answers, for the check.

struct GameData {
    struct Drawbridge {
        var arms: (cx: Double, half: Double, z0: Double, z1: Double)
        var laneIds: [String]
        var leafLen: Double
        var window: (from: Double, to: Double)
        /// Where the leaf a car on `laneIds[k]` drives up is hinged, and which way it runs.
        var hinges: [(z: Double, dir: Double)]
    }
    var boxes: [FreeBox] = []
    var posts: [FreePost] = []
    /// The L train's columns, steered round rather than hit (game/freedrive.js `nudgeRoundPosts`).
    var nudgePosts: [FreePost] = []
    var capsules: [FreeCapsule] = []
    /// The parked ramp trucks (RampTrucks.swift); their capsules are among `capsules`.
    var ramps: [RampLaunch] = []
    var edges: [FreeEdge] = []
    var edgeReach = EDGE_REACH
    var drawbridge: Drawbridge? = nil
    /// (x, z, distance) off the running web game.
    var probes: [(x: Double, z: Double, d: Double)] = []
    var kinds: [String] = []
    /// The graveyard's breakable wall, its headstones and statue, and the graffiti on it.
    var graveWall: GraveWallData? = nil

    static func load(_ url: URL) throws -> GameData {
        let root = try JSONSerialization.jsonObject(with: Data(contentsOf: url)) as! [String: Any]
        let d = { (v: Any?) -> Double in (v as? NSNumber)?.doubleValue ?? 0 }
        var g = GameData()
        g.boxes = (root["boxes"] as? [[String: Any]] ?? []).map { FreeBox(cx: d($0["cx"]), cz: d($0["cz"]), hx: d($0["hx"]), hz: d($0["hz"]),
            poly: ($0["poly"] as? [[Double]] ?? []).map { SIMD2($0[0], $0[1]) }) }
        g.posts = (root["posts"] as? [[String: Any]] ?? []).map { FreePost(x: d($0["x"]), z: d($0["z"]), r: d($0["r"])) }
        g.nudgePosts = (root["nudgePosts"] as? [[String: Any]] ?? []).map { FreePost(x: d($0["x"]), z: d($0["z"]), r: d($0["r"])) }
        g.capsules = (root["capsules"] as? [[String: Any]] ?? []).map {
            FreeCapsule(ax: d($0["ax"]), az: d($0["az"]), bx: d($0["bx"]), bz: d($0["bz"]), r: d($0["r"]), wall: $0["wall"] as? Bool ?? false,
                        rig: ($0["rig"] as? NSNumber)?.intValue)
        }
        g.ramps = (root["rampTrucks"] as? [[String: Any]] ?? []).enumerated().map { n, p in
            let w = p["window"] as? [String: Any] ?? [:]
            return RampLaunch(x: d(p["x"]), z: d(p["z"]), dx: d(p["dx"]), dz: d(p["dz"]), lip: d(p["lip"]), y0: d(p["y0"]), th: d(p["th"]),
                              laneOff: d(p["laneOff"]), window: AirWindow(min: d(w["min"]), max: d(w["max"])), rig: n,
                              lane: p["lane"] as? String ?? "", s0: d(p["s0"]), s1: d(p["s1"]),
                              skirt: (p["skirt"] as? NSNumber)?.doubleValue ?? SKIRT, roll: d(p["roll"]))
        }
        g.edges = (root["edges"] as? [[String: Any]] ?? []).map {
            FreeEdge(ax: d($0["ax"]), az: d($0["az"]), bx: d($0["bx"]), bz: d($0["bz"]), halfWidth: d($0["halfWidth"]))
        }
        if let e = root["edge"] as? [String: Any] { g.edgeReach = d(e["edgeReach"]) }
        if let b = root["drawbridge"] as? [String: Any], let a = b["arms"] as? [String: Any], let w = b["window"] as? [String: Any] {
            g.drawbridge = Drawbridge(
                arms: (d(a["cx"]), d(a["half"]), d(a["z0"]), d(a["z1"])),
                laneIds: b["laneIds"] as? [String] ?? [],
                leafLen: d(b["leafLen"]),
                window: (d(w["from"]), d(w["to"])),
                hinges: (b["hinges"] as? [[String: Any]] ?? []).map { (d($0["z"]), d($0["dir"])) })
        }
        g.probes = (root["probes"] as? [[Any]] ?? []).map { (d($0[0]), d($0[1]), d($0[2])) }
        g.kinds = root["kinds"] as? [String] ?? []
        if let w = root["graveWall"] as? [String: Any] { g.graveWall = GraveWallData.parse(w) }
        return g
    }
}

/// city/graveyard.js `WALL_DIMS`.
struct WallDims { var foot = 0.0, wallH = 0.0, copeH = 0.0, thick = 0.0, copeW = 0.0 }

/// Data/game.json `graveWall`.
struct GraveWallData {
    struct Chunk {
        var cx: Double, cz: Double, hx: Double, hz: Double
        var alongX: Bool, nx: Double, nz: Double, pier: Bool, corner: Bool
        var wallRange: (Int, Int), copeRange: (Int, Int)
    }
    struct Marker { var x: Double, z: Double, r: Double, floor: Double, height: Double, kind: String, range: (Int, Int); var glowRange: (Int, Int)? = nil }
    struct Graffiti { var x: Double, z: Double, nx: Double, nz: Double, tx: Double, tz: Double, w: Double, range: (Int, Int) }
    var chunks: [Chunk] = []
    var markers: [Marker] = []
    var graffiti: [Graffiti] = []
    /// The baked meshes' vertex counts, to check the bake against before writing into it.
    var vertices: (wall: Int, stones: Int, graffiti: Int, glow: Int) = (0, 0, 0, 0)
    var dims = WallDims()
    /// `graveWall`, `graveWallCap`, `graveStone`, `statueStone`, as hex.
    var colors: [String: Int] = [:]

    static func parse(_ root: [String: Any]) -> GraveWallData {
        let d = { (v: Any?) -> Double in (v as? NSNumber)?.doubleValue ?? 0 }
        let r = { (v: Any?) -> (Int, Int) in let a = v as? [NSNumber] ?? []; return a.count == 2 ? (a[0].intValue, a[1].intValue) : (0, 0) }
        var g = GraveWallData()
        g.chunks = (root["chunks"] as? [[String: Any]] ?? []).map {
            Chunk(cx: d($0["cx"]), cz: d($0["cz"]), hx: d($0["hx"]), hz: d($0["hz"]), alongX: $0["alongX"] as? Bool ?? false,
                  nx: d($0["nx"]), nz: d($0["nz"]), pier: $0["pier"] as? Bool ?? false, corner: $0["corner"] as? Bool ?? false,
                  wallRange: r($0["wallRange"]), copeRange: r($0["copeRange"]))
        }
        g.markers = (root["markers"] as? [[String: Any]] ?? []).map {
            Marker(x: d($0["x"]), z: d($0["z"]), r: d($0["r"]), floor: d($0["floor"]), height: d($0["height"]),
                   kind: $0["kind"] as? String ?? "stone", range: r($0["range"]),
                   glowRange: $0["glowRange"] == nil || $0["glowRange"] is NSNull ? nil : r($0["glowRange"]))
        }
        g.graffiti = (root["graffiti"] as? [[String: Any]] ?? []).map {
            Graffiti(x: d($0["x"]), z: d($0["z"]), nx: d($0["nx"]), nz: d($0["nz"]), tx: d($0["tx"]), tz: d($0["tz"]),
                     w: d($0["w"]), range: r($0["range"]))
        }
        if let v = root["vertices"] as? [String: Any] {
            g.vertices = (Int(d(v["wall"])), Int(d(v["stones"])), Int(d(v["graffiti"])), Int(d(v["glow"])))
        }
        if let m = root["dims"] as? [String: Any] {
            g.dims = WallDims(foot: d(m["foot"]), wallH: d(m["wallH"]), copeH: d(m["copeH"]), thick: d(m["thick"]), copeW: d(m["copeW"]))
        }
        for (k, v) in root["colors"] as? [String: String] ?? [:] {
            g.colors[k] = Int(v.replacingOccurrences(of: "#", with: ""), radix: 16) ?? 0xFFFFFF
        }
        return g
    }
}

extension GraveWallData {
    /// The lengths as free driving's `breakables`, fresh (each standing).
    func freeBreakables() -> FreeBreakables {
        let boxes = chunks.map { FreeChunk(cx: $0.cx, cz: $0.cz, hx: $0.hx, hz: $0.hz) }
        return FreeBreakables(boxes)
    }
}
