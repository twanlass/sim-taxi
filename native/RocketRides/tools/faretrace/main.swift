import Foundation

// The Swift side of tools/faretrace.mjs: the same sections, the same seeds, the same scripted
// driver, written in the same shape. See that file's header for what each section covers.
//   tools/faretrace/build.sh && build/fares/faretrace Data/sim.json Data/fares.json > faretrace-native.jsonl

// --- a small JSON writer (key order is the web's, though the diff does not need it) -------------
indirect enum J {
    case n(Double), i(Int), s(String), b(Bool), null, a([J]), o([(String, J)])
    func write(_ out: inout String) {
        switch self {
        case .n(let v):
            if v == v.rounded() && abs(v) < 1e15 { out += String(Int(v)) } else { out += "\(v)" }
        case .i(let v): out += String(v)
        case .s(let v):
            out += "\""
            for ch in v.unicodeScalars {
                switch ch {
                case "\"": out += "\\\""
                case "\\": out += "\\\\"
                default: out.unicodeScalars.append(ch)
                }
            }
            out += "\""
        case .b(let v): out += v ? "true" : "false"
        case .null: out += "null"
        case .a(let v):
            out += "["
            for (k, x) in v.enumerated() { if k > 0 { out += "," }; x.write(&out) }
            out += "]"
        case .o(let v):
            out += "{"
            for (k, x) in v.enumerated() { if k > 0 { out += "," }; out += "\"\(x.0)\":"; x.1.write(&out) }
            out += "}"
        }
    }
}
/// The web's `r`: nil is null, a non-finite number its JS name, the rest rounded to 1e-9.
func r(_ x: Double?) -> J {
    guard let x else { return .null }
    if x.isNaN { return .s("NaN") }
    if x.isInfinite { return .s(x > 0 ? "Infinity" : "-Infinity") }
    let v = jsRound(x * 1e9) / 1e9
    return .n(v == 0 ? 0 : v)
}
func b(_ x: Bool?) -> J { x == nil ? .null : .b(x!) }
func i(_ x: Int?) -> J { x == nil ? .null : .i(x!) }
func s(_ x: String?) -> J { x == nil ? .null : .s(x!) }
func ints(_ x: [Int]?) -> J { x == nil ? .null : .a(x!.map { .i($0) }) }
func v3(_ p: SIMD3<Double>) -> J { .a([r(p.x), r(p.y), r(p.z)]) }
var buffer = ""
buffer.reserveCapacity(1 << 24)
func flush() {
    FileHandle.standardOutput.write(buffer.data(using: .utf8)!)
    buffer.removeAll(keepingCapacity: true)
}
func emit(_ row: [(String, J)]) {
    J.o(row).write(&buffer)
    buffer += "\n"
    if buffer.utf8.count > (1 << 23) { flush() }
}

let args = CommandLine.arguments
let net = try RoadNet.load(URL(fileURLWithPath: args.count > 1 ? args[1] : "Data/sim.json"))
cityNet = net
try FareCity.load(URL(fileURLWithPath: args.count > 2 ? args[2] : "Data/fares.json"))
let seed = 296
// `faretrace Data/sim.json Data/fares.json spill`: two robo-taxis rammed on one spot, 200 times over. No two
// riders may be sent to one corner, nor a new one spawned onto it while they are still in the air.
if args.count > 3, args[3] == "spill" {
    var spills = 0, shared = 0
    for run in 0..<200 {
        var options = FareSystem.Options()
        options.race = { true }
        let fares = FareSystem(Rng(run + 55), options)
        setFareSeconds(9999)
        let traffic = Traffic(net: net, rng: Rng(run + 44), count: 2)
        let taxi = traffic.taxi, robo = traffic.cars.first { $0 !== taxi }!
        fares.state.delivered = 1
        var rides: [FareRide] = []
        var spilled = false
        for _ in 0..<(60 * 30) {
            _ = fares.update(1.0 / 60, taxi)
            if rides.count < 2, let fare = fares.stealable().first, let ride = fares.steal(fare, robo) { rides.append(ride) }
            if !spilled, rides.count == 2, rides.allSatisfy({ $0.aboard }) {
                for ride in rides where fares.robotSpill(ride, robo, robo.yaw) != nil { spills += 1 }
                spilled = true
            }
            let up = fares.slots.filter { $0.marker.groupVisible }.map { $0.marker.anchorPoint() }
            if up.indices.contains(where: { a in up[..<a].contains { hypot($0.x - up[a].x, $0.z - up[a].z) < 3 } }) { shared += 1; break }
        }
    }
    print("spill: \(spills) riders tipped out, \(shared) of 200 runs with two marks on one corner")
    exit(spills > 0 && shared == 0 ? 0 : 1)
}
// A third argument, a kit: check that no baked rider icon shows, and the fare board's nodes are all in it by name, pose one frame, stop.
if args.count > 3 {
    let kit = try Kit.load(URL(fileURLWithPath: args[3]))
    let pose = FaresPose(kit: kit)
    let fares = FareSystem(Rng(seed + 55))
    let car = Traffic(net: net, rng: Rng(seed + 44), count: 1).taxi
    _ = fares.update(1.0 / 60, car)
    pose.pose(fares)
    let parts = pose.nodes.compactMap { $0 }.map { n in
        [n.figure.chest, n.figure.legL, n.figure.legR, n.figure.armL, n.figure.armR, n.figure.shinL, n.figure.shinR, n.figure.foreL,
         n.figure.foreR, n.figure.bagPivot, n.curse, n.crystal, n.mystery,
         n.destRing?.rim, n.destRing?.fill, n.destRing?.sweep, n.destRing?.dot, n.kerbRing?.rim, n.kerbRing?.fill, n.kerbRing?.sweep, n.kerbRing?.dot]
            .filter { $0 == nil }.count
    }
    // A head the bake caught over a rider must not show: the app draws its own.
    let stray = pose.nodes.compactMap { $0 }.flatMap { kit.children(of: $0.marker) }.filter { $0.name.hasPrefix("glyph-") && $0.visible }.count
    if stray > 0 { print("kit: \(stray) baked rider icons still showing"); exit(1) }
    let n0 = pose.nodes[0]
    print("kit: slots missing \(pose.missing), parts missing per slot \(parts), figure meshes \(n0?.figure.meshes.count ?? -1), robber kit \(n0?.figure.robberKit.count ?? -1), santa kit \(n0?.figure.santaKit.count ?? -1), luggage \(n0?.figure.luggage.keys.sorted() ?? []), curse layers \(n0?.curseLayers.count ?? -1)")
    exit(0)
}

// --- difficulty ------------------------------------------------------------------------------
for mode in ["easy", "regular", "hard"] {
    _ = Difficulty.setMode(mode)
    for floor in [0, 0.15, 0.3, 0.4] {
        Difficulty.setFloor(floor)
        for k in 0...40 {
            let n = Double(k)
            let cool = Difficulty.policeCooldown(n)
            emit([("sec", .s("difficulty")), ("mode", .s(mode)), ("floor", .n(floor)), ("n", .i(k)),
                  ("d", r(Difficulty.difficulty(n))), ("pace", r(Difficulty.pace(n))), ("pressure", r(Difficulty.pressure(n))),
                  ("limits", .a([8, 14.3, 22, 37.5, 61, 90].map { r(Difficulty.fareLimit($0, n)) })),
                  ("max", .i(Difficulty.maxFares(n))), ("gap", r(Difficulty.spawnGap(n))), ("cars", .i(Difficulty.carCount(n))),
                  ("patrols", .i(Difficulty.patrolCount())), ("cool", .a([r(cool.0), r(cool.1)])), ("shift", .i(Difficulty.shiftFor(n).index))])
        }
    }
}
_ = Difficulty.setMode("regular")
Difficulty.setFloor(0)
for pin in [0, 0.5, 1, nil] as [Double?] {
    Difficulty.pinDifficulty(pin)
    emit([("sec", .s("difficulty")), ("pin", pin == nil ? .null : .n(pin!)), ("d", r(Difficulty.difficulty(7))),
          ("limit", r(Difficulty.fareLimit(30, 7))), ("gap", r(Difficulty.spawnGap(7)))])
}

// --- combo -----------------------------------------------------------------------------------
let COMBO_KEYS = COMBO_STEPS.keys.sorted()
do {
    let rng = Rng(901)
    for scope in ["meter", "run"] {
        let combo = ComboMeter(scope: scope)
        for n in 0..<300 {
            let roll = rng.int(0, 9)
            var row: [(String, J)] = [("sec", .s("combo")), ("scope", .s(scope)), ("n", .i(n)), ("roll", .i(roll))]
            if roll <= 5 {
                let key = rng.pick(COMBO_KEYS)
                let tier = rng.int(1, 4)
                let v = comboValue(key, tier)!
                let got = combo.land(key, tier)!
                row += [("key", .s(key)), ("tier", .i(tier)), ("label", .s(v.label)), ("step", r(v.step)), ("mult", r(got.mult)),
                        ("added", r(got.added)), ("text", .s(formatMult(got.mult)))]
            } else if roll == 6 { row.append(("damage", .b(combo.damage()))) }
            else if roll == 7 {
                let stage = rng.chance(0.5) ? "riding" : "waiting"
                let directed = rng.chance(0.5)
                row.append(("walkout", .b(combo.walkout(stage: stage, directed: directed))))
            } else if roll == 8 {
                let v = combo.judge()
                row.append(("judge", .o([("mult", r(v.mult)), ("runs", .a(v.runs.map { .a([.s($0.key), .s($0.label), r($0.mult)]) }))])))
            } else if n % 50 == 49 { combo.reset() }
            row.append(("state", .a([r(combo.state.mult), .i(combo.state.landed), r(combo.state.best)])))
            emit(row)
        }
    }
}

// --- waves -----------------------------------------------------------------------------------
for n in 1...14 {
    let p = patienceFor(n)
    emit([("sec", .s("waves")), ("n", .i(n)), ("quota", .i(quotaFor(n))), ("kerb", .i(kerbSize(n))), ("pressure", r(pressureFor(n))),
          ("gap", r(gapFor(n))), ("pace", r(paceFor(n))), ("patience", .a([r(p.0), r(p.1)]))])
}
do {
    let rng = Rng(902)
    let waves = Waves()
    var elapsed = 0.0
    for n in 0..<400 {
        elapsed += rng.range(0.5, 9)
        let hp = rng.next()
        let roll = rng.int(0, 9)
        var row: [(String, J)] = [("sec", .s("waves")), ("step", .i(n)), ("roll", .i(roll))]
        if roll <= 4 {
            let work = rng.range(6, 80)
            let got = waves.limitFor(work, rng: rng, reaction: 3, floor: 12, ceiling: 75, hp: hp)
            row.append(("limit", .a([r(got.patience), r(got.limit)])))
        } else if roll <= 7 {
            let margin = rng.range(-0.2, 1.1)
            let mult = rng.pick([1, 1.5, 2, 3.5])
            row.append(("next", i(waves.delivered(margin: margin, mult: mult, elapsed: elapsed))))
        } else if roll == 8 { waves.struck() }
        else if n % 100 == 99 { waves.reset() }
        let st = waves.state
        row.append(("state", .a([.i(st.wave), .i(st.cleared), r(st.heat), r(st.holdUntil), .i(st.best)])))
        row.append(("read", .a([.i(waves.kerb()), r(waves.gap(hp)), .b(waves.holding(elapsed)), r(waves.breakLeft(elapsed)),
                                .b(waves.clocksHeld(elapsed)), r(waves.heat(hp)), r(waves.street()?.gap ?? 0)])))
        emit(row)
    }
}

// --- boost meter -----------------------------------------------------------------------------
do {
    let rng = Rng(906)
    let meter = BoostMeter()
    var pouring = false
    var level = 0.4
    for n in 0..<1500 {
        if rng.chance(0.02) { pouring.toggle() }
        level = max(0, min(1, level + (pouring ? 0.01 : -0.002)))
        meter.update(rng.pick([1.0 / 60, 1.0 / 30, 1.0 / 120]), level, pouring)
        emit([("sec", .s("boostmeter")), ("n", .i(n)), ("state", .a([r(meter.state.pct), r(meter.state.fill), r(meter.state.pulse)]))])
    }
}

// --- sight -----------------------------------------------------------------------------------
do {
    let rng = Rng(903)
    for n in 0..<800 {
        let x = rng.range(-60, 60)
        let z = rng.range(-72, 72)
        let y = rng.pick([0, 0.55, 2, 6, 14, 25])
        let bx = x + rng.range(-30, 30)
        let bz = z + rng.range(-30, 30)
        emit([("sec", .s("sight")), ("n", .i(n)), ("clear", .b(Sightline.sightlineClear(x, y, z))), ("h", r(Sightline.heightAt(x, z))),
              ("ground", .b(Sightline.groundLineClear(x, z, bx, bz, y)))])
    }
    for gi in 0...GRID_I {
        for gj in 0...GRID_J {
            let c = cornerFor(gi, gj)
            let m = intersectionCentre(gi, gj)
            emit([("sec", .s("sight")), ("i", .i(gi)), ("j", .i(gj)), ("seen", .b(cornerSeen(gi, gj))), ("tap", .b(onTapSite(gi, gj))),
                  ("corner", .a([r(c.x), r(c.z)])), ("centre", .a([r(m.x), r(m.z)]))])
        }
    }
    emit([("sec", .s("sight")), ("rating", .a([0, 1, 2, 3].map { .n(ratingFor($0)) })), ("gas", .a([0, 0.01, 0.3, 0.5, 1].map { .n(gasPriceFor($0)) }))])
}

// --- routes ----------------------------------------------------------------------------------
let LANE_IDS = net.lanes.map { $0.id }.sorted()
do {
    let rng = Rng(904)
    func some(_ n: Int) -> [String] { (0..<n).map { _ in rng.pick(LANE_IDS) } }
    func junction() -> (i: Int, j: Int) {
        let gi = rng.int(0, GRID_I)
        let gj = rng.int(0, GRID_J)
        return (gi, gj)
    }
    for c in 0..<480 {
        if c % 40 == 0 {
            let k = c / 40
            setRoadworkLanes(k % 2 == 1 ? some(3) : [])
            setBlockedLanes(k % 4 >= 2 ? some(2) : [])
            setHazardLanes(k >= 4 ? some(3) : [])
            setStuntLanes(k % 3 == 2 ? some(2) : [])
            setBigAirRoute(k >= 8 ? "classic" : nil)
        }
        let fj = junction()
        let from = RouteFrom(i: fj.i, j: fj.j, d: rng.int(0, 3))
        let target = junction()
        let via = junction()
        let t2 = junction()
        let d2 = rng.int(0, 3)
        let a = junction()
        let alongX = rng.chance(0.5)
        let bb: (i: Int, j: Int) = alongX ? (a.i < GRID_I ? a.i + 1 : a.i - 1, a.j) : (a.i, a.j < GRID_J ? a.j + 1 : a.j - 1)
        let aFirst = alongX ? a.i < bb.i : a.j < bb.j
        let street: (a: (i: Int, j: Int), b: (i: Int, j: Int)) = aFirst ? (a: a, b: bb) : (a: bb, b: a)
        let found = findRouteCosted(from, target)
        let carried = found.map { carryOn($0.steps, target, t2, from.d) }
        emit([("sec", .s("routes")), ("c", .i(c)),
              ("route", ints(found?.steps)), ("cost", r(found?.cost)),
              ("service", ints(findRoute(from, target, .service))),
              ("onto", ints(findRouteOnto(from, target, d2))),
              ("via", ints(findRouteVia(from, via, target))),
              ("viaOnto", ints(findRouteVia(from, via, target, maxDetour: 2, onto: d2))),
              ("along", ints(findRouteAlong(from, street, target))),
              ("chain", r(chainSeconds(from, [(target.i, target.j, nil), (via.i, via.j, d2), (t2.i, t2.j, nil)]))),
              ("carry", ints(carried?.route)), ("carryOnward", i(carried?.onward)),
              ("secs", r(found.map { estimateSeconds($0.steps, from.d, from.j) })), ("turns", i(found.map { countTurns($0.steps, from.d) }))])
    }
    setRoadworkLanes([])
    setBlockedLanes([])
    setHazardLanes([])
    setStuntLanes([])
    setBigAirRoute(nil)
    emit([("sec", .s("routes")), ("all", .a(allIntersections().map { .a([.i($0.i), .i($0.j)]) })),
          ("arched", .a(LANE_IDS.filter { isArchedDeck(net.laneById[$0]!) }.map { .s($0) }))])
}

// --- path ------------------------------------------------------------------------------------
let traffic = Traffic(net: net, rng: Rng(seed + 44), count: 24, maxCars: 24, truckChance: TRUCK_CHANCE, minTrucks: 1, classicChance: CLASSIC_CHANCE)
do {
    let rng = Rng(905)
    func from3(_ f: RouteFrom?) -> J { f == nil ? .null : .a([.i(f!.i), .i(f!.j), .i(f!.d)]) }
    for frame in 0...(60 * 40) {
        if frame % 40 == 0 {
            for (c, car) in traffic.cars.enumerated() {
                let target = (i: rng.int(0, GRID_I), j: rng.int(0, GRID_J))
                let t2 = (i: rng.int(0, GRID_I), j: rng.int(0, GRID_J))
                let fraction = rng.next()
                let px = car.x + rng.range(-6, 6)
                let pz = car.z + rng.range(-6, 6)
                let origin = planOrigin(car)
                let found = findRoute(origin, target)
                let carried = found.map { carryOn($0, target, t2, origin.d) }
                let ahead = (0...3).map { k -> J in let p = junctionAhead(car, k); return .a([.i(p.i), .i(p.j)]) }
                var row: [(String, J)] = [("sec", .s("path")), ("frame", .i(frame)), ("c", .i(c)), ("origin", from3(origin)),
                                          ("crossing", from3(crossingOrigin(car))), ("ahead", .a(ahead)),
                                          ("round", .b(turnsRound(car, target))), ("route", ints(found))]
                for (tag, rt, onwardN, onward) in [("band", carried?.route, carried?.onward, true), ("bare", found, nil, false)] {
                    let path = routePath(car, rt, routeOnward: onwardN, onward: onward)
                    let pts = path.pts
                    let near = nearestOnPath(pts, px, pz)
                    let at = pointAlongPath(pts, fraction)
                    let cut = pts.isEmpty ? nil : trimPathFrom(pts, px, pz, min(2, max(0, pts.count - 2)))
                    row.append((tag, .o([
                        ("pts", .a(pts.map { .a([r($0.x), r($0.z), .b($0.stop)]) })), ("onward", .b(path.onward)), ("stopAlong", r(path.stopAlong)),
                        ("near", near == nil ? .null : .a([r(near!.dist), r(near!.along), r(near!.x), r(near!.z), r(near!.total)])),
                        ("at", .a([r(at.x), r(at.z), r(at.along), r(at.total)])),
                        ("cut", cut == nil ? .null : .a([.i(cut!.at), .i(cut!.path.count), r(cut!.path[0].x), r(cut!.path[0].z)])),
                        ("tris", .a(BAND_HALF_WIDTHS.map { w in .a(bandTriangles(pts, w).flatMap { $0 }.map { v in .a([.i(v.k), r(v.ox), r(v.oz), r(v.side), r(v.pinch)]) }) })),
                    ])))
                }
                // The painted line down the same trip, bent to the corner its disc stands on.
                let bare = routePath(car, found, onward: false)
                row.append(("line", found == nil || bare.pts.count < 2 ? .null
                    : .a(wigglePath(bendTo(bare, cornerFor(target.i, target.j), RING_R)).pts.map { .a([r($0.x), r($0.z), r(deckFacetAt($0.x, $0.z))]) })))
                emit(row)
            }
        }
        traffic.update(1.0 / 60)
    }
}

// --- fares -----------------------------------------------------------------------------------
let DT = 1.0 / 30
struct Scenario {
    var name: String, run: Int, mode: String
    var shift: Double? = nil, target: Double? = nil, floor = 0.0
    var bank = "off", santa = false
    var hop: Double, pick: Int, seconds: Double
    var extras = false, reset = false, unsteered = false
    var shiftOption: Double? = nil, crashAt: Double? = nil, fareSeconds: Double? = nil
    var nap: (Double, Double)? = nil
    var start = 1
    var special: SpecialKind? = nil, move: Double? = nil, chromies = false
    /// The first shift is on from the first frame, its opening clock held full for a second (`begin`, `rewind`).
    var begin = false
}
let SCENARIOS: [Scenario] = [
    Scenario(name: "fri", run: 11, mode: "story", shift: 150, target: 150, floor: 0, bank: "off", hop: 0.9, pick: 0, seconds: 190),
    Scenario(name: "sat", run: 12, mode: "story", shift: 150, target: 250, floor: 0.15, bank: "ride", hop: 0.7, pick: 1, seconds: 190, extras: true),
    Scenario(name: "sun", run: 13, mode: "story", shift: 150, target: 300, floor: 0.3, bank: "swap", santa: true, hop: 0.6, pick: 0, seconds: 190),
    Scenario(name: "mon", run: 14, mode: "story", shift: 150, target: 400, floor: 0.4, bank: "force", hop: 0.5, pick: 2, seconds: 190, extras: true),
    Scenario(name: "mon-slow", run: 15, mode: "story", shift: 150, target: 400, floor: 0.4, bank: "force", hop: 2.2, pick: 0, seconds: 190),
    Scenario(name: "arcade", run: 21, mode: "arcade", hop: 0.6, pick: 1, seconds: 420, reset: true),
    Scenario(name: "arcade-fast", run: 22, mode: "arcade", hop: 0.35, pick: 0, seconds: 420, extras: true),
    Scenario(name: "arcade-slow", run: 23, mode: "arcade", hop: 1.8, pick: 2, seconds: 420, reset: true),
    Scenario(name: "arcade-classic", run: 24, mode: "race", hop: 0.8, pick: 0, seconds: 300),
    Scenario(name: "idle", run: 31, mode: "plain", hop: 0, pick: 0, seconds: 260, reset: true),
    Scenario(name: "endless", run: 32, mode: "plain", bank: "swap", hop: 0.7, pick: 1, seconds: 420, extras: true),
    Scenario(name: "endless-slow", run: 33, mode: "plain", bank: "ride", hop: 1.6, pick: 0, seconds: 420, reset: true),
    Scenario(name: "tapped", run: 34, mode: "plain", hop: 0.8, pick: 2, seconds: 240, unsteered: true),
    Scenario(name: "shift-only", run: 35, mode: "plain", hop: 0.8, pick: 0, seconds: 120, reset: true, shiftOption: 45),
    Scenario(name: "wrecked", run: 36, mode: "plain", hop: 0.8, pick: 0, seconds: 120, reset: true, crashAt: 61),
    Scenario(name: "pinned", run: 37, mode: "plain", hop: 1.1, pick: 1, seconds: 200, fareSeconds: 22),
    Scenario(name: "fri-nap", run: 41, mode: "story", shift: 150, target: 150, floor: 0, bank: "off", hop: 0.7, pick: 0, seconds: 190, nap: (50, 22)),
    Scenario(name: "sat-nap", run: 42, mode: "story", shift: 150, target: 250, floor: 0.15, bank: "ride", hop: 0.7, pick: 2, seconds: 190, extras: true, nap: (45, 20)),
    Scenario(name: "arcade-nap", run: 43, mode: "arcade", hop: 0.5, pick: 1, seconds: 420, reset: true, nap: (70, 30)),
    Scenario(name: "arcade-nap2", run: 44, mode: "arcade", hop: 0.6, pick: 0, seconds: 420, extras: true, reset: true, nap: (40, 26)),
    Scenario(name: "classic-nap", run: 45, mode: "race", hop: 0.6, pick: 0, seconds: 420, reset: true, nap: (60, 28)),
    Scenario(name: "endless-nap", run: 46, mode: "plain", bank: "swap", hop: 0.6, pick: 0, seconds: 420, reset: true, nap: (55, 25)),
    Scenario(name: "bank-nap", run: 47, mode: "plain", bank: "ride", hop: 0.6, pick: 2, seconds: 420, reset: true, nap: (80, 30)),
    Scenario(name: "tapped-nap", run: 48, mode: "plain", hop: 0.6, pick: 1, seconds: 420, extras: true, reset: true, unsteered: true, nap: (60, 26)),
    Scenario(name: "timed", run: 51, mode: "timed", hop: 0.6, pick: 1, seconds: 420, reset: true),
    Scenario(name: "timed-fast", run: 52, mode: "timed", hop: 0.3, pick: 0, seconds: 700, extras: true),
    Scenario(name: "timed-slow", run: 53, mode: "timed", hop: 5.5, pick: 2, seconds: 420, reset: true),
    Scenario(name: "timed-late", run: 54, mode: "timed", hop: 2.4, pick: 0, seconds: 420, reset: true, start: 4),
    Scenario(name: "timed-nap", run: 55, mode: "timed", hop: 0.9, pick: 1, seconds: 420, reset: true, nap: (40, 17)),
    Scenario(name: "special", run: 61, mode: "timed", hop: 0.4, pick: 0, seconds: 700, reset: true, start: 6, move: 11),
    Scenario(name: "special-group", run: 62, mode: "timed", hop: 0.5, pick: 1, seconds: 420, reset: true, special: .group),
    Scenario(name: "special-thrill", run: 63, mode: "timed", hop: 0.6, pick: 0, seconds: 420, reset: true, special: .thrill, move: 13, chromies: true),
    Scenario(name: "special-smash", run: 66, mode: "timed", hop: 0.6, pick: 0, seconds: 420, reset: true, special: .thrill, move: 4),
    Scenario(name: "special-bored", run: 64, mode: "timed", hop: 0.9, pick: 2, seconds: 420, reset: true, nap: (70, 60), special: .thrill),
    Scenario(name: "special-celeb", run: 65, mode: "timed", hop: 0.8, pick: 0, seconds: 420, reset: true, special: .celeb, move: 9),
    Scenario(name: "special-crash", run: 66, mode: "timed", hop: 0.7, pick: 0, seconds: 120, reset: true, crashAt: 47, special: .group),
    Scenario(name: "timed-begin", run: 56, mode: "timed", hop: 0.7, pick: 0, seconds: 420, reset: true, begin: true),
    Scenario(name: "crawl", run: 49, mode: "plain", bank: "force", hop: 4.5, pick: 0, seconds: 420, reset: true),
]
let BANK_JUNCTION = Spot(i: 2, j: 1)
func euler(_ e: SIMD3<Double>) -> J { v3(e) }
func slotView(_ slot: FareSlot) -> (J, Bool) {
    let p = slot.passenger
    let st = p.standing!
    let d = slot.destination
    let mk = slot.marker
    let shown = p.groupVisible || d.groupVisible || mk.groupVisible || mk.ring.visible || slot.curse.visible
    var special: [(String, J)] = []
    if !slot.party.friends.isEmpty {
        special.append(("friends", .a(slot.party.friends.map { f in
            let g = f.figure
            return .a([.b(f.visible), f.visible ? v3(SIMD3(f.dx, 0, f.dz)) : .null, v3(g.position), euler(g.rotation), r(g.scale),
                       euler(g.chest), euler(g.legL), euler(g.legR), euler(g.armL), euler(g.armR)])
        })))
    }
    if let kind = mk.glyph {
        let q = mk.mysteryQuaternion
        special.append(("glyph", .a([.s(kind), v3(mk.mysteryPosition), r(mk.mysteryScale), .a([r(q.x), r(q.y), r(q.z), r(q.w)]), .s(mk.color),
                                     r(Diamond.EMISSIVE + (Diamond.HIGHLIGHT_EMISSIVE - Diamond.EMISSIVE) * mk.highlight)])))
    }
    return (.o([
        ("index", .i(slot.index)), ("root", .b(slot.rootVisible)),
        ("pass", .o([("vis", .b(p.groupVisible)), ("pos", v3(p.groupPosition)), ("post", v3(p.postPosition)), ("postScale", r(p.postScale))])),
        ("fig", .o([
            ("pos", v3(st.position)), ("rot", euler(st.rotation)), ("scale", r(st.scale)), ("chest", euler(st.chest)),
            ("legL", euler(st.legL)), ("legR", euler(st.legR)), ("armL", euler(st.armL)), ("armR", euler(st.armR)),
            ("shinL", euler(st.shinL)), ("shinR", euler(st.shinR)), ("foreL", euler(st.foreL)), ("foreR", euler(st.foreR)),
            ("opacity", r(st.opacity)), ("emissive", r(st.emissive)), ("robber", .b(st.robber)), ("santa", .b(st.santa)),
            ("bag", s(st.carrying)), ("bagPivot", r(st.bagPivot.x)),
        ])),
        ("dest", .o([("vis", .b(d.groupVisible)), ("pos", v3(d.groupPosition)), ("post", v3(d.postPosition)),
                     ("ringVis", .b(d.ring!.visible)), ("ringScale", r(d.ring!.scale)), ("waypoint", .b(d.ring!.isWaypoint()))])),
        ("marker", .o([
            ("vis", .b(mk.groupVisible)), ("pos", v3(mk.groupPosition)), ("meshVis", .b(mk.meshVisible)), ("meshPos", v3(mk.meshPosition)),
            ("meshScale", r(mk.meshScale)), ("ringVis", .b(mk.ring.visible)), ("ringPos", v3(mk.ring.position)), ("ringScale", r(mk.ring.scale)),
            ("fill", r(mk.getFill())), ("kicking", .b(mk.isKicking())), ("knocking", .b(mk.isKnocking())), ("popping", .b(mk.isPopping())),
            ("moving", .b(mk.isTransferring())), ("bg", r(mk.getBackgrounded())), ("slices", .i(mk.slicesLeft())), ("knocks", .i(mk.knockCount())),
            ("vip", .b(mk.isVip())), ("leaving", .b(mk.ringLeaving())),
        ])),
        ("curse", .o([("vis", .b(slot.curse.visible)), ("scale", r(slot.curse.scale)), ("pos", v3(slot.curse.position))])),
    ] + special), shown)
}
func spot(_ sp: Spot?) -> J { sp == nil ? .null : .a([.i(sp!.i), .i(sp!.j), i(sp!.onto)]) }

let taxi = traffic.taxi
// `placeCar` names the lane and how far along it; the pose is the traffic model's to derive on its
// next update, which this trace never runs. So the scripted taxi is posed here.
func poseTaxi(_ d: Int, _ gi: Int, _ gj: Int, _ back: Double) {
    placeCar(taxi, d, gi, gj, back)
    // As the web's: a lane shorter than `back` hands the car to the lane before it.
    taxi.d = d
    taxi.i = gi
    taxi.j = gj
    let e = entryPoint(d, gi, gj)
    taxi.x = e.x - (isXAxis(d) ? dirSign(d) * back : 0)
    taxi.z = e.z - (isXAxis(d) ? 0 : dirSign(d) * back)
    taxi.yaw = dirYaw(d)
}
for sc in SCENARIOS {
    _ = Difficulty.setMode("regular")
    Difficulty.pinDifficulty(nil)
    Difficulty.setFloor(sc.floor)
    let timed = sc.mode == "timed"
    let arcade = sc.mode == "arcade" || timed
    let race = arcade || sc.mode == "race"
    let waves: Waves? = arcade ? Waves(timed: timed, start: sc.start) : nil
    var frame = 0
    let combo = ComboMeter()
    var hp = 1.0
    var swapReady = sc.bank == "swap" || sc.bank == "force"
    let reservedSpots: [Spot] = sc.extras ? [Spot(i: 1, j: 4), Spot(i: 4, j: 5)] : []
    var options = FareSystem.Options()
    options.reserved = { reservedSpots }
    options.judgeRun = { _ in combo.judge() }
    options.rating = true
    options.santaOn = { sc.santa }
    options.quest = { true }
    options.shift = sc.shiftOption
    options.bankOpen = { sc.bank != "off" }
    options.forceRob = { sc.bank == "force" }
    options.forceBank = { sc.bank == "force" }
    options.race = { race }
    options.waves = { waves }
    options.errand = { timed && frame % 1200 < 60 }
    options.taxiHealth = { hp }
    options.beatRng = Rng(sc.run + 57)
    options.luggageRng = Rng(sc.run + 58)
    options.specialRng = Rng(sc.run + 59)
    options.forceSpecial = sc.special
    options.chromies = { sc.chromies }
    let fares = FareSystem(Rng(sc.run + 55), options)
    if sc.mode == "story" { fares.setShift(sc.shift, sc.target) }
    fares.setSteered(!sc.unsteered)
    setFareSeconds(sc.fareSeconds)
    if sc.bank != "off" {
        let c = intersectionCentre(BANK_JUNCTION.i, BANK_JUNCTION.j)
        fares.setBankStop(BankStop(junction: BANK_JUNCTION, x: c.x - 8, z: c.z + 6, away: XZ(x: 1, z: 0),
                                   swapReady: { _ in swapReady }, canOffer: { true }, tight: true))
    }
    var seen = Set<Int>()
    var hopT = 0.0
    var held: FareFigure? = nil
    var over = 0
    var resets = 0
    poseTaxi(0, 1, 1, 6)
    taxi.v = 0
    let frames = Int(jsRound(sc.seconds / DT))
    for n in 0..<frames {
        frame = n
        var notes: [J] = []
        hp = 1 - 0.6 * (Double(n % 600) / 600)
        if sc.begin { waves?.begin(); if n % 3000 < 30 { waves?.rewind() } }
        if sc.extras {
            if n % 200 == 50 {
                let got = combo.land(COMBO_KEYS[(n / 200) % COMBO_KEYS.count], 1 + ((n / 200) % 3))!
                notes.append(.a([.s("land"), r(got.mult)]))
            }
            if n % 900 == 450 { notes.append(.a([.s("damage"), .b(combo.damage())])) }
            if n == 300 { fares.setPaused(true) }
            if n == 360 { fares.setPaused(false) }
            if n == 500 { fares.credit(40) }
            if n == 700 { notes.append(.a([.s("charge"), r(fares.charge(25))])) }
            if n == 2500 { notes.append(.a([.s("charge"), r(fares.charge(1e6))])) }
            if n % 250 == 125 { notes.append(.a([.s("refuse"), .b(fares.refuse(fares.waitingAll().first))])) }
            if n == 400 || n == 2000 { fares.aimNextDropoff([Spot(i: 0, j: 0), Spot(i: GRID_I, j: GRID_J)]) }
            if n == 1000 { fares.setHold({ true }) }
            if n == 1100 { fares.setHold(nil) }
            if n == 800 { fares.undirect() }
        }
        if let every = sc.move, n > 0, n % Int(jsRound(every / DT)) == 0 {
            let k = n / Int(jsRound(every / DT))
            let key = (sc.name == "special-smash" ? ["drift", "launch", "smash", "megaair", "smash", "smash"] : ["drift", "launch", "uturn", "megaair", "smash"])[k % (sc.name == "special-smash" ? 6 : 5)]
            notes.append(.a([.s("move"), .s(key), .b(fares.moveLanded(key))]))
            if k % 3 == 0 { notes.append(.a([.s("tip"), r(fares.tipAboard(1.5))])) }
        }
        if let at = sc.crashAt, n == Int(jsRound(at / DT)) { fares.crash() }
        // The driver: which fare, then one step of the timetable toward its junction.
        var job = fares.carrying() ?? fares.directed()
        if job == nil {
            let all = fares.waitingAll()
            job = sc.pick == 1 ? fares.waiting() : sc.pick == 2 ? all.last : all.first
            if job != nil && fares.concealed() { job = nil }
        }
        if let job, !job.directed { notes.append(.a([.s("direct"), .b(fares.markDirected(job, pop: n % 2 == 0))])) }
        let asleep = sc.nap != nil ? fmod(Double(n) * DT, sc.nap!.0) >= sc.nap!.1 : false
        if sc.hop > 0 && !asleep {
            hopT += DT
            var d = taxi.d
            var at = (i: taxi.i, j: taxi.j)
            if hopT >= sc.hop {
                hopT -= sc.hop
                if let target = job?.target {
                    let from = planOrigin(taxi)
                    let way = target.onto != nil ? findRouteOnto(from, (target.i, target.j), target.onto!) : findRoute(from, (target.i, target.j))
                    if let way, !way.isEmpty, let next = nextIntersection(way[0], taxi.i, taxi.j) {
                        d = way[0]
                        at = next
                    }
                }
            }
            poseTaxi(d, at.i, at.j, max(1, 14 - 13 * (hopT / sc.hop)))
            taxi.v = 13 / sc.hop
        }
        let events = fares.update(DT, taxi)
        for e in events {
            if e.type == "swapped" {
                let c = intersectionCentre(BANK_JUNCTION.i, BANK_JUNCTION.j)
                let robber = fares.spawnRobber(taxi, BANK_JUNCTION, XZ(x: c.x - 8, z: c.z + 6))
                notes.append(.a([.s("robber"), i(robber?.slot.index)]))
                // The next bank rider is only a rider, then the robbery is ready again: both branches.
                swapReady = false
            }
            if e.type == "delivered", let figure = e.fare!.figure { held = figure }
            if e.type == "delivered" && !e.fare!.robber && (sc.bank == "swap" || sc.bank == "force") { swapReady = true }
        }
        if let h = held, h.settled() {
            notes.append(.a([.s("released"), r(h.x), r(h.z)]))
            h.release(fade: n % 2 == 0)
            held = nil
        }
        for f in fares.state.fares { seen.insert(f.slot.index) }
        let st = fares.state
        let full = !events.isEmpty || !notes.isEmpty || n % 5 == 0 || n < 240
        var row: [(String, J)] = [
            ("sec", .s("fares")), ("name", .s(sc.name)), ("n", .i(n)),
            ("ev", .a(events.map { e in
                e.type == "wave" ? .a([.s(e.type), .null, i(e.wave), .null, .null])
                    : .a([.s(e.type), i(e.fare?.slot.index), .null, r(e.fare?.value), r(e.fare?.basePay)])
            })),
            ("notes", .a(notes)),
            ("state", .a([
                r(st.elapsed), r(st.money), .i(st.delivered), .i(st.strikes), r(st.shiftLeft), r(st.target), b(st.cleared), .b(st.closing),
                r(st.lastSpawnAt), r(st.refillHold), .b(st.gameOver), .s(st.failTitle), s(st.failReason),
                st.failSpot == nil ? .null : .a([r(st.failSpot!.x), r(st.failSpot!.z)]), .b(st.paused), .i(st.bankRides),
            ])),
            ("taxi", .a([r(taxi.x), r(taxi.z), .i(taxi.i), .i(taxi.j), .i(taxi.d), r(taxi.yaw), r(taxi.v)])),
        ]
        if full {
            func idx(_ f: Fare?) -> J { i(f?.slot.index) }
            row.append(("fares", .a(st.fares.map { f in .o([
                ("slot", .i(f.slot.index)), ("stage", .s(f.stage)), ("vip", .b(f.vip)), ("bank", .b(f.bank)), ("quest", .b(f.quest)),
                ("santa", .b(f.santa)), ("robber", .b(f.robber)), ("clockless", .b(f.clockless)), ("robberRoll", .b(f.robberRoll)),
                ("target", spot(f.target)), ("pickup", spot(f.pickup)), ("dropoff", spot(f.dropoff)), ("blocks", .i(f.blocks)),
                ("limit", r(f.limit)), ("timeLeft", r(f.timeLeft)), ("work", r(f.work)), ("directed", .b(f.directed)), ("value", r(f.value)),
                ("mult", r(f.vipMultiplier)), ("patience", r(f.patience)), ("luggage", s(f.luggage)),
                ("checkpoints", f.checkpoints == nil ? .null : .a(f.checkpoints!.map { spot($0) })),
                ("beat", f.beat == nil ? .null : .a([.s(f.beat!.kind), r(f.beat!.secs)])), ("beatSpent", .b(f.beatSpent)),
                ("boarding", r(f.boarding)), ("ridingFor", r(f.ridingFor)), ("side", r(f.boardingSide)), ("color", .s(fares.colorOf(f))),
                ("special", f.special == nil ? .null : .a([.s(f.special!.rawValue), .i(f.party), s(f.thrill?.key), .b(f.veiled), .i(f.thrillDone), r(f.thrillLeft), r(f.tip)])),
            ]) })))
            row.append(("api", .o([
                ("carrying", idx(fares.carrying())), ("waiting", idx(fares.waiting())), ("all", .a(fares.waitingAll().map { idx($0) })),
                ("concealed", .b(fares.concealed())), ("robbing", .b(fares.robbing())), ("directed", idx(fares.directed())),
                ("job", idx(fares.job())), ("focus", idx(fares.focus())), ("spots", .a(fares.occupiedSpots().map { spot($0) })),
                ("odds", r(fares.robberOdds())), ("picks", .a(fares.pickables().map { .s("\($0.slot.index):\($0.kind)") })),
            ])))
            row.append(("combo", .a([r(combo.state.mult), .i(combo.state.landed), r(combo.state.best)])))
            row.append(("waves", waves == nil ? .null : .a([.i(waves!.state.wave), .i(waves!.state.cleared), r(waves!.state.heat),
                                                            r(waves!.state.holdUntil), .i(waves!.state.best), r(waves!.state.shiftLeft), .i(waves!.state.last)])))
            row.append(("slots", .a(seen.sorted().map { slotView(fares.slots[$0]) }.filter { $0.1 }.map { $0.0 })))
        }
        emit(row)
        if st.gameOver {
            over += 1
            // Three seconds of the run-end (the bail plays out), then the next run on the same board.
            if over == 90 {
                if !sc.reset || resets >= 1 { break }
                resets += 1
                over = 0
                held = nil
                fares.reset()
                combo.reset()
                poseTaxi(1, 3, 4, 6)
            }
        }
    }
}
flush()
