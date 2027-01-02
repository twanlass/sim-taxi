import Foundation

// game/route.js: routing over the road network. Dijkstra over lanes with a per-class edge cost,
// the state being the lane the car is on (so "no U-turn" falls out of `lane.onward`). Ported line
// for line: the open set is walked in insertion order with a strict `<`, as the JS `Set` is, so a
// tie between two equal-cost routes breaks the same way on both sides (tools/faretrace.mjs).
// Also here: the pure path maths of game/routeline.js (`routePath`, `nearestOnPath`,
// `pointAlongPath`) and main.js's `trimPathFrom` (L2594). The band's mesh is the renderer's.

/// A junction and the heading a car arrives on (`{ i, j, d }`).
struct RouteFrom: Equatable { var i: Int; var j: Int; var d: Int }

let EDGE_COST = (
    ring: 0.9,
    arterialWith: 0.95,
    arterialAgainst: 1.0,   // 64% green helps, but reversed offsets cancel most of the wave
    side: 1.0,
    roadwork: 0.45          // measured, and not purely a claim about driving time
)

private var roadworkLanes = Set<String>()
func setRoadworkLanes(_ ids: [String]) { roadworkLanes = Set(ids) }
private var blockedLanes = Set<String>()
func setBlockedLanes(_ ids: [String]) { blockedLanes = Set(ids) }
private var stuntLanes = Set<String>()
func setStuntLanes(_ ids: [String]) { stuntLanes = Set(ids) }
private var hazardLanes = Set<String>()
private var hazardBySource: [(source: String, ids: Set<String>)] = []
let HAZARD_COST = 2.0
func setHazardLanes(_ ids: [String], _ source: String = "fire") {
    if let k = hazardBySource.firstIndex(where: { $0.source == source }) { hazardBySource[k].ids = Set(ids) }
    else { hazardBySource.append((source, Set(ids))) }
    hazardLanes = Set(hazardBySource.flatMap { $0.ids })
}
func laneOpen(_ lane: Lane) -> Bool { !blockedLanes.contains(lane.id) }
func laneCost(_ lane: Lane) -> Double {
    if hazardLanes.contains(lane.id) { return EDGE_COST.side + HAZARD_COST }
    if roadworkLanes.contains(lane.id) { return EDGE_COST.roadwork }
    if lane.klass == "ring" { return EDGE_COST.ring }
    if lane.klass == "arterial" { return lane.withWave ? EDGE_COST.arterialWith : EDGE_COST.arterialAgainst }
    return EDGE_COST.side
}
func serviceLaneCost(_ lane: Lane) -> Double { roadworkLanes.contains(lane.id) ? .infinity : laneCost(lane) }

/// The JS compares the cost *function* to `laneCost` (`cost === laneCost`) to decide whether the
/// Big Air tilt and the stunt lanes apply, so which one is in play is a case, not a closure.
enum RouteCost {
    case lane, service
    case custom((Lane) -> Double)
    func of(_ lane: Lane) -> Double {
        switch self {
        case .lane: return laneCost(lane)
        case .service: return serviceLaneCost(lane)
        case .custom(let f): return f(lane)
        }
    }
    var isLaneCost: Bool { if case .lane = self { return true }; return false }
}

let BIG_AIR_TILT = 0.11
private var bigAirTilt = BIG_AIR_TILT
func setBigAirRoute(_ name: String?) { bigAirTilt = name == "classic" ? 0 : BIG_AIR_TILT }
func setBigAirTilt(_ w: Double) { bigAirTilt = w }

// The arched (fixed) bridge decks, per network (the JS caches on a WeakMap keyed by the net).
private var deckCache: [ObjectIdentifier: Set<String>] = [:]
private func archedDecks(_ net: RoadNet) -> Set<String> {
    if let decks = deckCache[ObjectIdentifier(net)] { return decks }
    var decks = Set<String>()
    if let row = riverRow() {
        for lane in net.lanes {
            guard let a = net.nodeById[lane.from], let b = net.nodeById[lane.to] else { continue }
            if a.gi != b.gi || River.riverCrossing(a.gi) != "fixed" { continue }
            if min(a.gj, b.gj) == row && max(a.gj, b.gj) == row + 1 { decks.insert(lane.id) }
        }
    }
    deckCache[ObjectIdentifier(net)] = decks
    return decks
}
func isArchedDeck(_ lane: Lane) -> Bool { archedDecks(cityNet).contains(lane.id) }

private var laneIndexCache: [ObjectIdentifier: [String: Int]] = [:]
private func laneIndex(_ net: RoadNet) -> [String: Int] {
    if let m = laneIndexCache[ObjectIdentifier(net)] { return m }
    var m: [String: Int] = [:]
    for (k, lane) in net.lanes.enumerated() { m[lane.id] = k }
    laneIndexCache[ObjectIdentifier(net)] = m
    return m
}

private func startExits(_ net: RoadNet, _ origin: Node, _ inDir: Int) -> [Lane] {
    if let inLane = net.laneByGrid(inDir, origin.gi, origin.gj) { return inLane.onward.map { net.laneById[$0]! } }
    let straight = inDir, right = rightOf(inDir), left = leftOf(inDir)
    let rank = { (lane: Lane) -> Int in
        let d = net.dirOfLane(lane)
        return d == straight ? 0 : d == right ? 1 : d == left ? 2 : 3
    }
    // `Array.sort` is stable: sort on (rank, index).
    return origin.outbound.map { net.laneById[$0]! }.filter { !$0.degenerate && rank($0) < 3 }
        .enumerated().sorted { (rank($0.element), $0.offset) < (rank($1.element), $1.offset) }.map { $0.element }
}

/// A route as the JS array is: the headings to take, and the `cost` it tags the array with.
struct RouteResult { var steps: [Int]; var cost: Double }

private func search(_ net: RoadNet, _ from: RouteFrom, _ reached: (Lane) -> Bool, _ cost: RouteCost) -> RouteResult? {
    guard let origin = net.nodeByGrid(from.i, from.j) else { return nil }
    let index = laneIndex(net)
    let n = net.lanes.count
    let START = n                                  // the state before any lane
    var dist = [Double?](repeating: nil, count: n + 1)
    dist[START] = 0
    let tilt = cost.isLaneCost ? bigAirTilt : 0
    let decks: Set<String>? = tilt != 0 ? archedDecks(net) : nil
    let startLane: Lane? = tilt != 0 ? net.laneByGrid(from.d, origin.gi, origin.gj) : nil
    var prev = [Int](repeating: -1, count: n + 1)
    // A `Set` in insertion order: re-adding a member keeps its place; a deleted one rejoins last.
    var open: [Int] = [START]
    var inOpen = [Bool](repeating: false, count: n + 1)
    inOpen[START] = true
    while !open.isEmpty {
        var cur = -1
        var curDist = Double.infinity
        var at = -1
        for (k, state) in open.enumerated() {
            let d = dist[state]!
            if d < curDist { curDist = d; cur = state; at = k }
        }
        if cur < 0 { break }                       // every open state at +Infinity (a custom cost): JS deletes `null` forever; nothing is reachable
        open.remove(at: at)
        inOpen[cur] = false
        if cur != START && reached(net.lanes[cur]) {
            var out: [Int] = []
            var lane = cur
            while lane != START { out.insert(net.dirOfLane(net.lanes[lane]), at: 0); lane = prev[lane] }
            return RouteResult(steps: out, cost: curDist)
        }
        let nexts = cur == START ? startExits(net, origin, from.d) : net.lanes[cur].onward.map { net.laneById[$0]! }
        for next in nexts {
            if !laneOpen(next) && !(cost.isLaneCost && stuntLanes.contains(next.id)) { continue }
            var nd = curDist + cost.of(next)
            let onto: Lane? = cur == START ? startLane : net.lanes[cur]
            if tilt != 0, let onto, decks!.contains(onto.id), net.dirOfLane(next) == net.dirOfLane(onto) { nd -= tilt }
            let ni = index[next.id]!
            if nd < (dist[ni] ?? .infinity) {
                dist[ni] = nd
                prev[ni] = cur
                if !inOpen[ni] { inOpen[ni] = true; open.append(ni) }
            }
        }
    }
    return nil
}

/// `findRoute` with the array's `.cost`.
func findRouteCosted(_ from: RouteFrom, _ target: (i: Int, j: Int), _ cost: RouteCost = .lane) -> RouteResult? {
    if from.i == target.i && from.j == target.j { return RouteResult(steps: [], cost: 0) }
    let net = cityNet!
    let targetId = RoadNet.gridNodeId(target.i, target.j)
    if net.nodeById[targetId] == nil { return nil }
    return search(net, from, { $0.to == targetId }, cost)
}
func findRoute(_ from: RouteFrom, _ target: (i: Int, j: Int), _ cost: RouteCost = .lane) -> [Int]? {
    findRouteCosted(from, target, cost)?.steps
}
/// A route that ends *on a lane* (heading `d` into `target`), not merely at its junction.
func findRouteOnto(_ from: RouteFrom, _ target: (i: Int, j: Int), _ d: Int, _ cost: RouteCost = .lane) -> [Int]? {
    let net = cityNet!
    guard let goal = net.laneByGrid(d, target.i, target.j) else { return nil }
    return search(net, from, { $0 === goal }, cost)?.steps
}
let MAX_VIA_DETOUR = 6
func findRouteVia(_ from: RouteFrom, _ via: (i: Int, j: Int), _ target: (i: Int, j: Int),
                  maxDetour: Int = MAX_VIA_DETOUR, onto: Int? = nil) -> [Int]? {
    let arrive = { (at: RouteFrom) -> [Int]? in onto != nil ? findRouteOnto(at, target, onto!) : findRoute(at, target) }
    guard let direct = arrive(from) else { return nil }
    guard let toVia = findRoute(from, via) else { return nil }
    let atVia = RouteFrom(i: via.i, j: via.j, d: toVia.last ?? from.d)
    guard let onward = arrive(atVia) else { return nil }
    let route = toVia + onward
    return route.count > direct.count + maxDetour ? nil : route
}
/// Down a named street (`a`..`b`, its two end junctions) on the way to `target`.
func findRouteAlong(_ from: RouteFrom, _ street: (a: (i: Int, j: Int), b: (i: Int, j: Int)), _ target: (i: Int, j: Int),
                    maxDetour: Int = MAX_VIA_DETOUR) -> [Int]? {
    guard let direct = findRoute(from, target) else { return nil }
    let (a, b) = street
    let alongX = a.j == b.j
    let ways: [((i: Int, j: Int), Int)] = alongX ? [(b, 0), (a, 2)] : [(b, 1), (a, 3)]
    var best: [Int]? = nil
    for (end, d) in ways {
        if from.i == end.i && from.j == end.j && from.d == d { return direct }
        guard let toEnd = findRouteOnto(from, end, d) else { continue }
        guard let onward = findRoute(RouteFrom(i: end.i, j: end.j, d: d), target) else { continue }
        let route = toEnd + onward
        if best == nil || route.count < best!.count { best = route }
    }
    if let best, best.count <= direct.count + maxDetour { return best }
    return nil
}
/// Where a plan for this car starts: mid-turn it is already committed to the junction it lands at.
func planOrigin(_ car: Car) -> RouteFrom {
    if car.state == "turn" {
        let net = cityNet!
        if let lane = net.laneOutByGrid(car.dOut, car.i, car.j) {
            let landing = net.nodeById[lane.to]!
            return RouteFrom(i: landing.gi, j: landing.gj, d: car.dOut)
        }
    }
    return RouteFrom(i: car.i, j: car.j, d: car.d)
}
/// `route` carried on towards `onward`; the JS tags the array with `.onward` (the count of extra
/// steps), which `Car.routeOnward` holds.
func carryOn(_ route: [Int], _ target: (i: Int, j: Int), _ onward: (i: Int, j: Int)?, _ fromD: Int) -> (route: [Int], onward: Int?) {
    guard let onward else { return (route, nil) }
    guard let more = findRoute(RouteFrom(i: target.i, j: target.j, d: route.last ?? fromD), onward), !more.isEmpty else { return (route, nil) }
    return (route + more, more.count)
}
func junctionAhead(_ car: Car, _ steps: Int) -> (i: Int, j: Int) {
    let from = planOrigin(car)
    var i = from.i, j = from.j
    for k in 0..<max(0, steps) {
        let d = k < car.route.count ? car.route[k] : (car.route.last ?? from.d)
        if isXAxis(d) { i += Int(dirSign(d)) } else { j += Int(dirSign(d)) }
    }
    return (max(0, min(GRID_I, i)), max(northRow(), min(GRID_J, j)))
}
let UTURN_LEGS = 2
func turnsRound(_ car: Car, _ target: (i: Int, j: Int)) -> Bool {
    if car.state != "drive" { return false }
    let from = cityNet.nodeById[car.lane.from]!
    let ahead = findRoute(RouteFrom(i: car.i, j: car.j, d: car.d), target)
    let round = findRoute(RouteFrom(i: from.gi, j: from.gj, d: opposite(car.d)), target)
    // `Boolean(round)` and `!ahead`: an array is truthy even when empty, so only null counts.
    guard let round else { return false }
    guard let ahead else { return true }
    return round.count + UTURN_LEGS <= ahead.count
}
/// Going straight through a junction and still short of the box: the plan may yet change here.
func crossingOrigin(_ car: Car) -> RouteFrom? {
    if car.state != "turn" || car.turn?.hand != "straight" { return nil }
    if min(car.turnT, 1) * car.turnLen >= car.leadIn { return nil }
    return RouteFrom(i: car.i, j: car.j, d: car.d)
}
// Fitted against a taxi driving the speed limit and stopping at every red.
let SEC_PER_BLOCK = 2.94
let SEC_PER_TURN = 1.55
func countTurns(_ route: [Int], _ fromDir: Int) -> Int {
    var turns = 0
    var prev = fromDir
    for d in route {
        if d != prev { turns += 1 }
        prev = d
    }
    return turns
}
/// What a river crossing costs over a plain block: the strip of land at each end of the bridge, at the
/// pace a block is driven.
let SEC_PER_CROSSING = (2 * BANK_LAND * SEC_PER_BLOCK) / PITCH
/// How many times `route` crosses the river, set off from junction row `j`.
func countCrossings(_ route: [Int], _ j: Int) -> Int {
    guard let row = riverRow() else { return 0 }
    var at = j, n = 0
    for d in route where !isXAxis(d) {
        let next = at + Int(dirSign(d))
        if min(at, next) == row { n += 1 }
        at = next
    }
    return n
}
func estimateSeconds(_ route: [Int], _ fromDir: Int, _ fromJ: Int) -> Double {
    Double(route.count) * SEC_PER_BLOCK + Double(countTurns(route, fromDir)) * SEC_PER_TURN
        + Double(countCrossings(route, fromJ)) * SEC_PER_CROSSING
}
/// Seconds at cruise through `stops` in order; `onto` (a heading) asks for the lane, not the junction.
func chainSeconds(_ from: RouteFrom, _ stops: [(i: Int, j: Int, onto: Int?)]) -> Double? {
    var at = from
    var total = 0.0
    for stop in stops {
        let route = stop.onto != nil ? findRouteOnto(at, (stop.i, stop.j), stop.onto!) : findRoute(at, (stop.i, stop.j))
        guard let route else { return nil }
        total += estimateSeconds(route, at.d, at.j)
        at = RouteFrom(i: stop.i, j: stop.j, d: route.last ?? at.d)
    }
    return total
}
func allIntersections() -> [(i: Int, j: Int)] {
    var out: [(i: Int, j: Int)] = []
    for i in 0...GRID_I { for j in 0...GRID_J { out.append((i, j)) } }
    return out
}

// --- game/routeline.js: the path maths ------------------------------------------------------------

private let TURN_STEPS = 10
private let MAX_STEPS = 32      // routed junctions; the longest route across a 5×5 is well under this
let DECK_SEGMENTS = 10          // geometry/bridge.js
private let DECK_STEPS = DECK_SEGMENTS - 1
/// The most points a drawn path carries, as the web's fixed buffers have it.
let MAX_POINTS = MAX_STEPS * (TURN_STEPS + DECK_STEPS + 1) + TURN_STEPS + 4

/// A point of the band's centreline. `stop` marks where the route's own target is, when the route
/// carries on past it (`carryOn`).
struct PathPoint: Equatable { var x: Double; var z: Double; var stop = false }
/// The JS array of points, with the two tags it hangs on it.
struct RoutePath { var pts: [PathPoint] = []; var onward = false; var stopAlong: Double? = nil }

/// grid.js `turnControl`.
func turnControl(_ dIn: Int, _ dOut: Int, _ i: Int, _ j: Int) -> XZ {
    let entry = entryPoint(dIn, i, j)
    let exit = exitPoint(dOut, i, j)
    if isXAxis(dIn) == isXAxis(dOut) { return XZ(x: (entry.x + exit.x) / 2, z: (entry.z + exit.z) / 2) }
    return isXAxis(dIn) ? XZ(x: exit.x, z: entry.z) : XZ(x: entry.x, z: exit.z)
}
private func alongOf(_ d: Int, _ p: PathPoint) -> Double { isXAxis(d) ? p.x : p.z }
private func lanePoint(_ d: Int, _ i: Int, _ j: Int, _ s: Double) -> XZ {
    let lane = laneOffsetCoord(d, i, j)
    return isXAxis(d) ? XZ(x: s, z: lane) : XZ(x: lane, z: s)
}
/// A straight over the arched bridge gets the deck's own stations: Y is a `sin^2` there, and a
/// per-vertex formula does nothing where there are no vertices.
func densifyOverWater(_ path: RoutePath) -> RoutePath {
    let pts = path.pts
    guard let banks = riverBanks(), pts.count >= 2 else { return path }
    let span = banks.z1 - banks.z0
    var out = [pts[0]]
    for k in 1..<pts.count {
        let a = pts[k - 1], b = pts[k]
        let dz = b.z - a.z
        if abs(dz) > 1e-6 {
            let step = dz > 0 ? 1 : -1
            var n = dz > 0 ? 1 : DECK_STEPS
            while n >= 1 && n <= DECK_STEPS {
                let z = banks.z0 + span * Double(n) / Double(DECK_SEGMENTS)
                let t = (z - a.z) / dz
                if !(t <= 1e-6 || t >= 1 - 1e-6) { out.append(PathPoint(x: a.x + (b.x - a.x) * t, z: z)) }
                n += step
            }
        }
        out.append(b)
    }
    return RoutePath(pts: out, onward: path.onward, stopAlong: path.stopAlong)
}
private let END_ON_PATH = 1.0
private func trimToEnd(_ path: RoutePath, _ end: XZ) -> RoutePath {
    var pts = path.pts
    var k = pts.count - 2
    while k >= 0 {
        defer { k -= 1 }
        let a = pts[k], b = pts[k + 1]
        let dx = b.x - a.x, dz = b.z - a.z
        let len2 = dx * dx + dz * dz
        if len2 < 1e-9 { continue }
        let t = ((end.x - a.x) * dx + (end.z - a.z) * dz) / len2
        if t < 0 || t > 1 { continue }
        let x = a.x + dx * t, z = a.z + dz * t
        if hypot(x - end.x, z - end.z) > END_ON_PATH { continue }
        pts.removeSubrange((k + 1)...)
        if hypot(x - a.x, z - a.z) > 1e-4 { pts.append(PathPoint(x: x, z: z)) }
        return RoutePath(pts: pts, onward: path.onward, stopAlong: path.stopAlong)
    }
    return path
}
let ONWARD_LEN = 18.0
private func lookAhead(_ path: RoutePath, _ extra: Double) -> RoutePath {
    var pts = path.pts
    var k = pts.firstIndex(where: { $0.stop }) ?? -1
    if k < 0 {
        if !path.onward { return path }
        k = 0
    }
    var acc = 0.0
    if k >= 1 { for n in 1...k { acc += hypot(pts[n].x - pts[n - 1].x, pts[n].z - pts[n - 1].z) } }
    let stopAlong = acc
    let limit = stopAlong + extra
    var n = k + 1
    while n < pts.count {
        let seg = hypot(pts[n].x - pts[n - 1].x, pts[n].z - pts[n - 1].z)
        if acc + seg >= limit {
            let t = seg > 1e-9 ? (limit - acc) / seg : 0
            let a = pts[n - 1], b = pts[n]
            pts.removeSubrange(n...)
            if t > 1e-4 { pts.append(PathPoint(x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t)) }
            break
        }
        acc += seg
        n += 1
    }
    return RoutePath(pts: pts, onward: path.onward, stopAlong: stopAlong)
}
private let CURVE_STEP = 1.0
// Down the arcs of the Y and the V, which are more than twice as open: 45 units of radius, so a
// 2.5-unit chord is 0.017 off. At a point a unit the band folded over itself where a right turn runs
// straight onto one, its inside edge cut back past the arc's first few points.
private let WIDE_STEP = 2.5
private let WIDE_RADIUS = 40.0
// `lane.edge.curve.kind !== 'line'`: a lane on a straight edge is a line itself.
private func isCurved(_ lane: Lane?) -> Bool {
    guard let lane, !lane.degenerate else { return false }
    if case .line = lane.path { return false }
    return true
}
private func lanePath(_ car: Car, _ route: [Int]?, _ routeOnward: Int?) -> RoutePath {
    var pts: [PathPoint] = []
    func push(_ p: XZ) {
        if let last = pts.last, abs(last.x - p.x) < 1e-4, abs(last.z - p.z) < 1e-4 { return }
        pts.append(PathPoint(x: p.x, z: p.z))
    }
    func pushAhead(_ p: XZ, _ d2: Int) {
        if let last = pts.last, (alongOf(d2, PathPoint(x: p.x, z: p.z)) - alongOf(d2, last)) * dirSign(d2) < 0.01 { return }
        push(p)
    }
    func pushCurve(_ lane: Lane, _ from: Double = 0) {
        var step = CURVE_STEP
        if case .arc(_, let radius, _, _) = lane.path, radius > WIDE_RADIUS { step = WIDE_STEP }
        var s = ((from / step).rounded(.down) + 1) * step
        while s < lane.length - 1e-3 { push(lane.path.at(s)); s += step }
        push(lane.path.at(lane.length))
    }
    var i = car.i, j = car.j, d = car.d
    let net = cityNet
    var onwardTag = false
    if car.state == "turn", let entry = car.entry, car.control != nil, car.exit != nil {
        let travelled = min(car.turnT, 1) * car.turnLen
        if travelled < car.leadIn {
            let t = travelled / car.leadIn
            let hold = car.hold!
            push(XZ(x: hold.x + (entry.x - hold.x) * t, z: hold.z + (entry.z - hold.z) * t))
            push(entry)
            for s in 0...TURN_STEPS { push(turnPosition(car, Double(s) / Double(TURN_STEPS))) }
        } else {
            let t0 = (travelled - car.leadIn) / (car.turnLen - car.leadIn)
            for s in 0...TURN_STEPS {
                let t = t0 + (1 - t0) * (Double(s) / Double(TURN_STEPS))
                push(turnPosition(car, t))
            }
        }
        guard let after = nextIntersection(car.dOut, i, j) else { return RoutePath(pts: pts) }
        d = car.dOut
        i = after.i
        j = after.j
        if let onto = net?.laneByGrid(d, i, j), isCurved(onto) { pushCurve(onto) }
    } else {
        push(car.lane.path.at(car.s))
        if isCurved(car.lane) { pushCurve(car.lane, car.s) }
    }
    let steps = route ?? []
    let stopAt = (routeOnward ?? 0) != 0 ? steps.count - routeOnward! : -1
    if (routeOnward ?? 0) != 0 { onwardTag = true }
    func markStop() { pts[pts.count - 1].stop = true }
    var k = 0
    while k < steps.count && k < MAX_STEPS {
        defer { k += 1 }
        let dOut = steps[k]
        let entry = entryPoint(d, i, j)
        let exit = exitPoint(dOut, i, j)
        let inLane = net?.laneByGrid(d, i, j)
        let outLane = net?.laneOutByGrid(dOut, i, j)
        // Either side of a curved lane, and at the junctions one runs into, the grid's points are not
        // where the lane meets the junction, so the crossing is the network's own turn.
        if isCurved(inLane) || isCurved(outLane) || isBendEnd(i, j) {
            if let inLane, let outLane, let turn = net!.turnById["\(inLane.id)>\(outLane.id)"] {
                for s in 0...TURN_STEPS {
                    push(turn.path.at(turn.length * Double(s) / Double(TURN_STEPS)))
                    if k == stopAt && s == TURN_STEPS / 2 { markStop() }
                }
                if isCurved(outLane) { pushCurve(outLane) }
                guard let next2 = nextIntersection(dOut, i, j) else { return densifyOverWater(RoutePath(pts: pts, onward: onwardTag)) }
                d = dOut
                i = next2.i
                j = next2.j
                continue
            }
        }
        pushAhead(entry, d)
        if dOut == d {
            if k == stopAt {
                push(lanePoint(d, i, j, isXAxis(d) ? nodeX(i, j) : nodeZ(i, j)))
                markStop()
            }
            push(exit)
        } else {
            let control = turnControl(d, dOut, i, j)
            for s in 1...TURN_STEPS {
                push(bezier(entry, control, exit, Double(s) / Double(TURN_STEPS)))
                if k == stopAt && s == TURN_STEPS / 2 { markStop() }
            }
        }
        guard let next = nextIntersection(dOut, i, j) else { return densifyOverWater(RoutePath(pts: pts, onward: onwardTag)) }
        d = dOut
        i = next.i
        j = next.j
    }
    if isYJunction(i, j), let onto = net?.laneByGrid(d, i, j) {
        // The Y stands off the grid, so its middle is read off the lane that arrives there.
        let t = onto.path.tangentAt(onto.length)
        let p = onto.path.at(onto.length)
        push(p)
        push(XZ(x: p.x + t.x * HALF_ROAD, z: p.z + t.z * HALF_ROAD))
        return densifyOverWater(RoutePath(pts: pts, onward: onwardTag))
    }
    pushAhead(entryPoint(d, i, j), d)
    pushAhead(lanePoint(d, i, j, isXAxis(d) ? nodeX(i, j) : nodeZ(i, j)), d)
    return densifyOverWater(RoutePath(pts: pts, onward: onwardTag))
}
/// The band's centreline for `car` driving `route`. `endAt` is `car.pendingTarget?.endAt` (a
/// scripted run's stopping point inside a lot); `routeOnward` is the route array's `.onward`.
func routePath(_ car: Car, _ route: [Int]?, routeOnward: Int? = nil, onward: Bool = true, endAt: XZ? = nil) -> RoutePath {
    let pts = lanePath(car, route, routeOnward)
    if let endAt { return trimToEnd(pts, endAt) }
    return lookAhead(pts, onward ? ONWARD_LEN : 0)
}
struct PathNearest { var dist: Double; var along: Double; var x: Double; var z: Double; var total: Double }
func nearestOnPath(_ path: [PathPoint], _ x: Double, _ z: Double) -> PathNearest? {
    var best: PathNearest? = nil
    var acc = 0.0
    if path.count >= 2 {
        for k in 0..<(path.count - 1) {
            let a = path[k], b = path[k + 1]
            let dx = b.x - a.x, dz = b.z - a.z
            let len2 = dx * dx + dz * dz
            let seg = len2.squareRoot()
            let t = len2 < 1e-9 ? 0 : max(0, min(1, ((x - a.x) * dx + (z - a.z) * dz) / len2))
            let px = a.x + t * dx, pz = a.z + t * dz
            let dist = hypot(x - px, z - pz)
            if best == nil || dist < best!.dist { best = PathNearest(dist: dist, along: acc + t * seg, x: px, z: pz, total: 0) }
            acc += seg
        }
    }
    best?.total = acc
    return best
}
struct PathAlong { var x: Double; var z: Double; var along: Double; var total: Double }
func pointAlongPath(_ path: [PathPoint], _ fraction: Double) -> PathAlong {
    var total = 0.0
    if path.count >= 2 { for k in 1..<path.count { total += hypot(path[k].x - path[k - 1].x, path[k].z - path[k - 1].z) } }
    let want = total * fraction
    var acc = 0.0
    if path.count >= 2 {
        for k in 1..<path.count {
            let seg = hypot(path[k].x - path[k - 1].x, path[k].z - path[k - 1].z)
            if acc + seg >= want && seg > 1e-9 {
                let t = (want - acc) / seg
                return PathAlong(x: path[k - 1].x + (path[k].x - path[k - 1].x) * t,
                                 z: path[k - 1].z + (path[k].z - path[k - 1].z) * t, along: want, total: total)
            }
            acc += seg
        }
    }
    let last = path[path.count - 1]
    return PathAlong(x: last.x, z: last.z, along: total, total: total)
}

// main.js L2590: how many segments past the last cut `trimPathFrom` looks for the car: a straight is
// one segment and a turn eight, so this is several junctions of road.
let TRIM_LOOK = 60
/// `path` from the point on it nearest (x, z), looking forward from segment `from` (main.js L2594).
func trimPathFrom(_ path: [PathPoint], _ x: Double, _ z: Double, _ from: Int) -> (at: Int, path: [PathPoint]) {
    var best = (d: Double.infinity, k: from, t: 0.0)
    var k = from
    while k < min(path.count - 1, from + TRIM_LOOK) {
        let a = path[k], b = path[k + 1]
        let dx = b.x - a.x, dz = b.z - a.z
        let l2 = dx * dx + dz * dz
        let len2 = l2 == 0 ? 1 : l2
        let t = max(0, min(1, ((x - a.x) * dx + (z - a.z) * dz) / len2))
        let d = hypot(a.x + dx * t - x, a.z + dz * t - z)
        if d < best.d { best = (d, k, t) }
        k += 1
    }
    let a = path[best.k]
    let b = best.k + 1 < path.count ? path[best.k + 1] : a
    let head = PathPoint(x: a.x + (b.x - a.x) * best.t, z: a.z + (b.z - a.z) * best.t)
    return (best.k, [head] + path[(best.k + 1)...])
}
