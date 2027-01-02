import Foundation

// city/roadnet.js: the baked network, read from Data/sim.json (tools/simstate.mjs) rather than
// re-derived, plus the queries the simulation asks of it — `phaseAt`, `laneSignal`, `canProceed`
// and the grid adapters `roadNetFromGrid` hangs on the network.

final class Lane {
    let id: String, edge: String, from: String, to: String, klass: String
    let forward: Bool, withWave: Bool, degenerate: Bool
    let path: Curve
    let length: Double
    var exits: [String] = []
    var onward: [String] = []
    var phase: Int = 0
    /// Past the ring road, in the north row: cars drive it, and nothing is staged on it.
    var bare = false
    init(id: String, edge: String, from: String, to: String, klass: String, forward: Bool, withWave: Bool,
         degenerate: Bool, path: Curve, length: Double) {
        self.id = id; self.edge = edge; self.from = from; self.to = to; self.klass = klass
        self.forward = forward; self.withWave = withWave; self.degenerate = degenerate; self.path = path; self.length = length
    }
}

final class Turn {
    let id: String, node: String, inLane: String, outLane: String, hand: String
    let delta: Double, control: XZ, curved: Bool, legal: Bool, length: Double
    let path: Curve
    var phase: Int = 0
    var conflicts: [String] = []
    init(id: String, node: String, inLane: String, outLane: String, hand: String, delta: Double, control: XZ,
         curved: Bool, legal: Bool, length: Double, path: Curve) {
        self.id = id; self.node = node; self.inLane = inLane; self.outLane = outLane; self.hand = hand
        self.delta = delta; self.control = control; self.curved = curved; self.legal = legal; self.length = length; self.path = path
    }
}

struct Phase { let street: Int; let green: Double; let turns: [String] }
struct NodeSignal { let phases: [Phase]; let cycle: Double; let yellow: Double; let offset: Double }
struct Street { let arms: [String]; let axis: Double; let klass: String; let index: Int }

final class Node {
    let id: String, kind: String
    let x: Double, z: Double
    let gi: Int, gj: Int
    var signal: NodeSignal?
    var uncontrolled = false
    /// A give-way the ring road runs through with a road on every side: joining traffic looks into the box too (`ringGapClear`).
    var boxFirst = false
    var priorityStreet = 0
    var inbound: [String] = []
    var outbound: [String] = []
    var streets: [Street] = []
    init(id: String, kind: String, x: Double, z: Double, gi: Int, gj: Int) {
        self.id = id; self.kind = kind; self.x = x; self.z = z; self.gi = gi; self.gj = gj
    }
}

struct SignalState { let signalised: Bool; let open: Bool; let yellow: Bool; let remaining: Double; let street: Int }
struct PhaseState { let index: Int; let yellow: Bool; let remaining: Double }

final class RoadNet {
    var nodes: [Node] = [], lanes: [Lane] = [], turns: [Turn] = []
    var nodeById: [String: Node] = [:], laneById: [String: Lane] = [:], turnById: [String: Turn] = [:]
    var signal = (cycle: 16.0, yellow: 1.6, arterialShare: 0.64, cruise: 8.5)
    private var byEnds: [String: Lane] = [:]

    static func gridNodeId(_ i: Int, _ j: Int) -> String { "\(i),\(j)" }

    func phaseAt(_ node: Node?, _ t: Double) -> PhaseState? {
        guard let sig = node?.signal else { return nil }
        let local = jsMod(jsMod(t + sig.offset, sig.cycle) + sig.cycle, sig.cycle)
        var run = 0.0
        for (index, p) in sig.phases.enumerated() {
            if local < run + p.green { return PhaseState(index: index, yellow: false, remaining: run + p.green - local) }
            if local < run + p.green + sig.yellow { return PhaseState(index: index, yellow: true, remaining: run + p.green + sig.yellow - local) }
            run += p.green + sig.yellow
        }
        return PhaseState(index: sig.phases.count - 1, yellow: true, remaining: 0)
    }
    func laneSignal(_ lane: Lane, _ t: Double) -> SignalState {
        let node = nodeById[lane.to]!
        if node.signal == nil {
            return SignalState(signalised: false, open: node.uncontrolled || lane.phase == node.priorityStreet,
                               yellow: false, remaining: .infinity, street: node.priorityStreet)
        }
        let phase = phaseAt(node, t)!
        let mine = phase.index == lane.phase
        return SignalState(signalised: true, open: mine && !phase.yellow, yellow: mine && phase.yellow,
                           remaining: phase.remaining, street: phase.index)
    }
    func canProceed(_ turn: Turn?, _ t: Double) -> Bool {
        guard let turn, turn.legal else { return false }
        let node = nodeById[turn.node]!
        if node.signal == nil { return true }
        let phase = phaseAt(node, t)!
        return phase.index == turn.phase && !phase.yellow
    }

    // The grid adapters (roadNetFromGrid).
    func nodeByGrid(_ i: Int, _ j: Int) -> Node? { nodeById[RoadNet.gridNodeId(i, j)] }
    func dirOfLane(_ lane: Lane) -> Int {
        let a = nodeById[lane.from]!, b = nodeById[lane.to]!
        if b.gi > a.gi { return DIR.PX }
        if b.gi < a.gi { return DIR.NX }
        return b.gj > a.gj ? DIR.PZ : DIR.NZ
    }
    private func step(_ d: Int, _ i: Int, _ j: Int, _ way: Int) -> (i: Int, j: Int) {
        isXAxis(d) ? (i + way * Int(dirSign(d)), j) : (i, j + way * Int(dirSign(d)))
    }
    func laneByGrid(_ d: Int, _ i: Int, _ j: Int) -> Lane? {
        let back = step(d, i, j, -1)
        return byEnds["\(RoadNet.gridNodeId(back.i, back.j))>\(RoadNet.gridNodeId(i, j))"]
    }
    func laneOutByGrid(_ d: Int, _ i: Int, _ j: Int) -> Lane? {
        let ahead = step(d, i, j, 1)
        return byEnds["\(RoadNet.gridNodeId(i, j))>\(RoadNet.gridNodeId(ahead.i, ahead.j))"]
    }

    // --- Loading Data/sim.json ---------------------------------------------------------------------

    static func load(_ url: URL) throws -> RoadNet {
        let root = try JSONSerialization.jsonObject(with: Data(contentsOf: url)) as! [String: Any]
        let d = { (v: Any?) -> Double in (v as? NSNumber)?.doubleValue ?? 0 }
        let xz = { (v: Any?) -> XZ in let o = v as! [String: Any]; return XZ(x: d(o["x"]), z: d(o["z"])) }
        func curve(_ v: Any?) -> Curve {
            let c = v as! [String: Any]
            switch c["kind"] as! String {
            case "line": return .line(p0: xz(c["p0"]), u: xz(c["u"]), length: d(c["length"]))
            case "arc": return .arc(centre: xz(c["centre"]), radius: d(c["radius"]), startAngle: d(c["startAngle"]), sweep: d(c["sweep"]))
            case "bezier": return .bezier(Curve.Polyline(p: [xz(c["p0"]), xz(c["p1"]), xz(c["p2"])], samples: 24))
            default: return .cubic(Curve.Polyline(p: [xz(c["p0"]), xz(c["p1"]), xz(c["p2"]), xz(c["p3"])], samples: 32))
            }
        }
        // The grid's state first: the lane geometry below is baked, but the sim asks the grid too.
        Grid.arterialX = Set((root["arterialX"] as? [Int]) ?? [])
        Grid.arterialZ = Set((root["arterialZ"] as? [Int]) ?? [])
        Grid.riverRowIndex = root["riverRow"] as? Int
        Grid.northRowIndex = root["northRow"] as? Int ?? 0
        Grid.northReach = d(root["northReach"])
        Grid.closed = Set(((root["closed"] as? [[Int]]) ?? []).map { Grid.key($0[0], $0[1], $0[2]) })
        let bends = root["bends"] as? [String: Any] ?? [:]
        let at = { (v: Any) -> Int in let a = v as! [Int]; return Grid.key(a[0], a[1], a.count > 2 ? a[2] : 0) }
        Grid.movedNodes = Dictionary(uniqueKeysWithValues: (bends["nodes"] as? [[String: Any]] ?? []).map {
            (Grid.key($0["i"] as! Int, $0["j"] as! Int, 0), (x: d($0["x"]), z: d($0["z"]), mid: $0["mid"] as? Bool ?? false))
        })
        Grid.bentSegments = Set((bends["arms"] as? [Any] ?? []).map(at))
        Grid.squareless = Set((bends["pinless"] as? [Any] ?? []).map(at))
        Grid.forks = Set((bends["forks"] as? [Any] ?? []).map(at))
        Grid.tight = Dictionary(uniqueKeysWithValues: (bends["tight"] as? [[Int]] ?? []).map { (Grid.key($0[0], $0[1], 0), ($0[2], $0[3])) })
        RiverBend.current = (root["riverBend"] as? [String: Any]).map(RiverBend.init)
        LayBy.plan = (root["layBy"] as? [String: Any]).map { (z0: d($0["z0"]), z1: d($0["z1"]), depth: d($0["depth"]), flare: d($0["flare"])) }
        FogLine.points = (root["fogLine"] as? [[Any]] ?? []).map { SIMD2(d($0[0]), d($0[1])) }
        Grid.mouths = Dictionary(uniqueKeysWithValues: (bends["mouths"] as? [[Any]] ?? []).map { m in
            let a = (m[0] as! String).split(separator: ",").map { Int($0)! }
            return (Grid.key(a[0], a[1], a[2]), d(m[1]))
        })
        River.crossings = (root["crossings"] as? [Any])?.map { $0 as? String ?? "water" } ?? []

        let net = RoadNet()
        let n = root["net"] as! [String: Any]
        if let s = n["signal"] as? [String: Any] {
            net.signal = (d(s["cycle"]), d(s["yellow"]), d(s["arterialShare"]), d(s["cruise"]))
        }
        for o in n["nodes"] as! [[String: Any]] {
            let node = Node(id: o["id"] as! String, kind: o["kind"] as? String ?? "junction", x: d(o["x"]), z: d(o["z"]),
                            gi: (o["gi"] as? Int) ?? -1, gj: (o["gj"] as? Int) ?? -1)
            node.uncontrolled = o["uncontrolled"] as? Bool ?? false
            node.boxFirst = o["boxFirst"] as? Bool ?? false
            node.priorityStreet = (o["priorityStreet"] as? Int) ?? 0
            node.inbound = o["inbound"] as? [String] ?? []
            node.outbound = o["outbound"] as? [String] ?? []
            node.streets = (o["streets"] as? [[String: Any]] ?? []).map { st in
                Street(arms: (st["arms"] as? [[String: Any]] ?? []).map { $0["edge"] as? String ?? "" },
                       axis: (st["axis"] as? NSNumber)?.doubleValue ?? 0, klass: st["klass"] as? String ?? "side", index: st["index"] as? Int ?? 0)
            }
            if let sig = o["signal"] as? [String: Any] {
                node.signal = NodeSignal(
                    phases: (sig["phases"] as! [[String: Any]]).map { Phase(street: $0["street"] as? Int ?? 0, green: d($0["green"]), turns: $0["turns"] as? [String] ?? []) },
                    cycle: d(sig["cycle"]), yellow: d(sig["yellow"]), offset: d(sig["offset"]))
            }
            net.nodes.append(node); net.nodeById[node.id] = node
        }
        let bare = Set((n["edges"] as? [[String: Any]] ?? []).filter { $0["bare"] as? Bool ?? false }.compactMap { $0["id"] as? String })
        for o in n["lanes"] as! [[String: Any]] {
            let lane = Lane(id: o["id"] as! String, edge: o["edge"] as? String ?? "", from: o["from"] as! String, to: o["to"] as! String,
                            klass: o["klass"] as? String ?? "side", forward: o["forward"] as? Bool ?? true,
                            withWave: o["withWave"] as? Bool ?? false, degenerate: o["degenerate"] as? Bool ?? false,
                            path: curve(o["path"]), length: d(o["length"]))
            lane.bare = bare.contains(lane.edge)
            lane.exits = o["exits"] as? [String] ?? []
            lane.onward = o["onward"] as? [String] ?? []
            lane.phase = o["phase"] as? Int ?? 0
            net.lanes.append(lane); net.laneById[lane.id] = lane
            net.byEnds["\(lane.from)>\(lane.to)"] = lane
        }
        for o in n["turns"] as! [[String: Any]] {
            let turn = Turn(id: o["id"] as! String, node: o["node"] as! String, inLane: o["inLane"] as! String,
                            outLane: o["outLane"] as! String, hand: o["hand"] as! String, delta: d(o["delta"]),
                            control: xz(o["control"]), curved: o["curved"] as? Bool ?? false, legal: o["legal"] as? Bool ?? true,
                            length: d(o["length"]), path: curve(o["path"]))
            turn.phase = o["phase"] as? Int ?? 0
            turn.conflicts = o["conflicts"] as? [String] ?? []
            net.turns.append(turn); net.turnById[turn.id] = turn
        }
        return net
    }
}

/// The city's network (`cityNetwork()`), installed by whoever loads it.
var cityNet: RoadNet!

// city/river.js, the parts the simulation reads: which crossings carry a bridge and the arch of a
// fixed one.
enum River {
    static var crossings: [String] = []
    static let ARCH_RISE = 1.9
    static let EMBANK_WALK = 1.4 + SIDEWALK_EXTRA
    static let DECK_OVERHANG = EMBANK_WALK
    static func riverCrossing(_ i: Int) -> String? { riverRow() == nil ? nil : (i < crossings.count ? crossings[i] : "water") }
    static func bridgeLines() -> [Int] { crossings.indices.filter { crossings[$0] != "water" } }
}
struct Deck { let y: Double; let dydz: Double; let toCrest: Double }
func archAt(_ u: Double, _ span: Double, _ rise: Double = River.ARCH_RISE) -> (y: Double, slope: Double) {
    let s = sin(.pi * u)
    return (rise * s * s, (rise * .pi / span) * sin(2 * .pi * u))
}
func deckHeightAt(_ x: Double, _ z: Double) -> Deck {
    let flat = Deck(y: 0, dydz: 0, toCrest: .infinity)
    guard let banks = riverBanks(), z >= banks.z0, z <= banks.z1 else { return flat }
    let span = banks.z1 - banks.z0
    for i in River.bridgeLines() {
        if River.crossings[i] != "fixed" { continue }
        let half = halfRoadZ(i) + River.DECK_OVERHANG
        let cx = lineX(i)
        if x < cx - half || x > cx + half { continue }
        let a = archAt((z - banks.z0) / span, span)
        return Deck(y: a.y, dydz: a.slope, toCrest: (banks.z0 + banks.z1) / 2 - z)
    }
    return flat
}
