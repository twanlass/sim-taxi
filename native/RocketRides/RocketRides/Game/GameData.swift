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
    var capsules: [FreeCapsule] = []
    var edges: [FreeEdge] = []
    var edgeReach = EDGE_REACH
    var drawbridge: Drawbridge? = nil
    /// (x, z, distance) off the running web game.
    var probes: [(x: Double, z: Double, d: Double)] = []
    var kinds: [String] = []

    static func load(_ url: URL) throws -> GameData {
        let root = try JSONSerialization.jsonObject(with: Data(contentsOf: url)) as! [String: Any]
        let d = { (v: Any?) -> Double in (v as? NSNumber)?.doubleValue ?? 0 }
        var g = GameData()
        g.boxes = (root["boxes"] as? [[String: Any]] ?? []).map { FreeBox(cx: d($0["cx"]), cz: d($0["cz"]), hx: d($0["hx"]), hz: d($0["hz"])) }
        g.posts = (root["posts"] as? [[String: Any]] ?? []).map { FreePost(x: d($0["x"]), z: d($0["z"]), r: d($0["r"])) }
        g.capsules = (root["capsules"] as? [[String: Any]] ?? []).map {
            FreeCapsule(ax: d($0["ax"]), az: d($0["az"]), bx: d($0["bx"]), bz: d($0["bz"]), r: d($0["r"]))
        }
        g.edges = (root["edges"] as? [[String: Any]] ?? []).map {
            FreeEdge(a: $0["a"] as! String, b: $0["b"] as! String, halfWidth: d($0["halfWidth"]))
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
        return g
    }
}
