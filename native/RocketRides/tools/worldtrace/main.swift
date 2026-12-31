import Foundation
import simd

// The Swift side of tools/worldtrace.mjs: the same seeded run of the drawbridge, the boats and the
// L train over the traffic, written in the same shape. Every world matrix is read back off the posed
// kit (Render/Kit.swift), which is what the app draws.
//   tools/worldtrace/build.sh
//   build/world/worldtrace Data/sim.json Data/world.json Data/kit.bin [run 296] [seconds 600] [every 20] > world-native.jsonl

let args = CommandLine.arguments
let net = try RoadNet.load(URL(fileURLWithPath: args[1]))
cityNet = net
let worldState = try WorldState.load(URL(fileURLWithPath: args[2]))
let bad = worldState.verify(net: net)
if !bad.isEmpty {
    FileHandle.standardError.write("world.json does not match the port:\n\(bad.joined(separator: "\n"))\n".data(using: .utf8)!)
    exit(1)
}
let kit = try Kit.load(URL(fileURLWithPath: args[3]))
let seed = worldState.seed
let run = args.count > 4 ? Int(args[4])! : seed
let seconds = args.count > 5 ? Double(args[5])! : 600
let every = args.count > 6 ? Int(args[6])! : 20
let wakeEvery = 15

// A JSON writer small enough to read: numbers at full precision, infinities as the web tool writes them.
func J(_ v: Double) -> String {
    if v.isInfinite || v.isNaN { return v > 0 ? "1e308" : "-1e308" }
    if v == 0 { return "0" }
    if v == v.rounded() && abs(v) < 1e15 { return String(Int(v)) }
    return "\(v)"
}
func J(_ v: Float) -> String { J(Double(v)) }
func J(_ v: Int) -> String { String(v) }
func J(_ v: Bool) -> String { v ? "true" : "false" }
func J(_ v: String) -> String { "\"\(v)\"" }
func J(_ v: String?) -> String { v.map { "\"\($0)\"" } ?? "null" }
func arr(_ items: [String]) -> String { "[\(items.joined(separator: ","))]" }
func obj(_ pairs: [(String, String)]) -> String { "{\(pairs.map { "\"\($0.0)\":\($0.1)" }.joined(separator: ","))}" }
func xz(_ p: XZ) -> String { obj([("x", J(p.x)), ("z", J(p.z))]) }
func node(_ n: KitNode?) -> [(String, String)] {
    guard let n else { return [("m", "null"), ("shown", "null")] }
    let w = n.world
    let c = [w.columns.0, w.columns.1, w.columns.2, w.columns.3]
    return [("m", arr(c.flatMap { [J($0.x), J($0.y), J($0.z), J($0.w)] })), ("shown", J(n.shown))]
}

var events: [String] = []
let traffic = Traffic(net: net, rng: Rng(run + 44), count: 24, truckChance: TRUCK_CHANCE, minTrucks: 1, classicChance: CLASSIC_CHANCE)
let drawbridge = Drawbridge(
    net: net,
    replan: { events.append(obj([("kind", J("replan"))])) },
    onLand: { feet in events.append(obj([("kind", J("land")), ("feet", arr(feet.map(xz)))])) })!
setBridgeStunt(drawbridge.stunt)
let boats = Boats(rng: Rng(run + 401), drawbridge: drawbridge)!
let ltrain = LTrain(rng: Rng(run + 421), sparks: { s in
    events.append(obj([("kind", J("sparks")), ("x", J(s.x)), ("y", J(s.y)), ("z", J(s.z)), ("yaw", J(s.yaw)), ("count", J(s.count)),
                       ("speed", J(s.speed)), ("reach", J(s.reach)), ("lift", J(s.lift)), ("floor", J(s.floor))]))
})!

let streetProps = StreetProps(plan: worldState.streetProps.plan, halves: worldState.streetProps.halves, rng: Rng(run + 212))
streetProps.dust = { x, z, yaw, count, power in
    events.append(obj([("kind", J("dust")), ("x", J(x)), ("z", J(z)), ("yaw", J(yaw)), ("count", J(count)), ("power", J(power))]))
}
streetProps.dustCloud = { x, z, yaw, count, power, _, _ in streetProps.dust?(x, z, yaw, count, power) }
streetProps.onLand.append { e in events.append(obj([("kind", J("propland")), ("prop", J(e.kind)), ("x", J(e.x)), ("y", J(e.y)), ("z", J(e.z)), ("yaw", J(e.yaw)), ("k", J(e.k)), ("first", J(e.first))])) }
streetProps.onSmash.append { kind, x, z in events.append(obj([("kind", J("smash")), ("prop", J(kind)), ("x", J(x)), ("z", J(z))])) }
let hydrants = Hydrants(plan: worldState.hydrants, rng: Rng(run + 829))
hydrants.onSmash.append { x, z, v in events.append(obj([("kind", J("hydrant")), ("x", J(x)), ("z", J(z)), ("v", J(v))])) }
// The game asks people.json's blocks, and so does this.
struct Blocks: Decodable { struct N: Decodable { struct B: Decodable { let x0: Double, x1: Double, z0: Double, z1: Double }; let blocks: [B] }; let neighbors: N }
let blocks = try JSONDecoder().decode(Blocks.self, from: Data(contentsOf: URL(fileURLWithPath: args[2]).deletingLastPathComponent().appendingPathComponent("people.json"))).neighbors.blocks
func onBlock(_ x: Double, _ z: Double) -> Bool { blocks.contains { x > $0.x0 && x < $0.x1 && z > $0.z0 && z < $0.z1 } }
hydrants.groundAt = { x, z in Sandbar.bankFloor(x, z) ?? (onBlock(x, z) ? KERB_H + 0.01 : ROAD_Y) }
/// The scripted taxi of tools/worldtrace.mjs (`taxiAt`), on a 265 s loop.
func taxiAt(_ frame: Int) -> StreetPropsTaxi? {
    let P = streetProps.props
    let t = Double(frame % 15900) / 60
    func pass(_ p: StreetProp, _ t0: Double, _ v: Double, _ yaw: Double, _ dx: Double, free: Bool = true, crashed: Bool = false, passOffset: Double = 0) -> StreetPropsTaxi {
        StreetPropsTaxi(x: p.x + dx + cos(yaw) * v * (t - t0 - 3), z: p.z - sin(yaw) * v * (t - t0 - 3), yaw: yaw, v: v,
                        free: free, crashed: crashed, staged: false, passOffset: passOffset)
    }
    let away = StreetPropsTaxi(x: 1000, z: 1000, yaw: 0, v: 0)
    if t < 10 { return pass(P[0], 0, 12, -.pi / 2, 0.4) }
    if t < 20 { return pass(P[1], 10, 9, -.pi / 2 + 0.2, 0.3, free: false, passOffset: -1) }
    if t < 25 { return pass(P[2], 20, 0.5, -.pi / 2, 0.2) }
    if t < 30 { return pass(P[2], 25, 12, -.pi / 2, 0.2, crashed: true) }
    if t < 40 { return pass(P[2], 30, 12, -.pi / 2 - 0.3, 0.2) }
    if t < 85 { return away }
    if t < 90 { return pass(P[0], 85, 12, -.pi / 2, -0.3) }
    if t < 140 { return StreetPropsTaxi(x: P[0].x + 5, z: P[0].z + 5, yaw: 0, v: 0) }
    if t < 145 { return away }
    func on(_ kind: String) -> StreetProp { P.first { $0.kind == kind }! }
    if t < 155 { return pass(on("cafe"), 145, 11, 0.6, 0.2) }
    if t < 165 { return pass(on("sandwich"), 155, 8, 2.4, -0.2) }
    if t < 175 { return pass(on("newsbox"), 165, 14, -2.2, 0.1) }
    if t < 180 { return away }
    let benches = P.filter { $0.kind == "bench" }
    if t < 190 { return pass(benches[1], 180, 13, 1.2, 0.1) }
    if t < 200 { return pass(benches[benches.count - 3], 190, 12, 0.4, -0.2) }
    if t < 210 { return pass(P.filter { $0.kind == "mailbox" }[3], 200, 12, 0.1, 0.1) }
    if t < 215 { return away }
    let H = hydrants.list
    func over(_ h: Hydrants.Hydrant, _ t0: Double, _ v: Double, _ yaw: Double, _ dx: Double) -> StreetPropsTaxi {
        StreetPropsTaxi(x: h.x + dx + cos(yaw) * v * (t - t0 - 3), z: h.z - sin(yaw) * v * (t - t0 - 3), yaw: yaw, v: v)
    }
    if t < 225 { return over(H[3], 215, 15, -.pi / 2, 0.3) }
    if t < 235 { return over(H[H.count - 2], 225, 9, 0.2, 0.2) }
    if t < 240 { return StreetPropsTaxi(x: H[H.count - 1].x - 0.4, z: H[H.count - 1].z + 0.3, yaw: 0.3, v: t < 236 ? 2 : 0) }
    if t < 262 { return away }
    return nil
}

let span = drawbridge.span
let plan = ltrain.plan
var out = obj([
    ("seed", J(seed)), ("run", J(run)),
    ("river", obj([
        ("drawLine", J(drawbridge.line)),
        ("span", obj([("line", J(span.line)), ("kind", J(span.kind)), ("row", J(span.row)), ("z0", J(span.z0)), ("z1", J(span.z1)),
                      ("cx", J(span.cx)), ("half", J(span.half)), ("outer", J(span.outer))])),
        ("edges", { let e = River.waterEdges()!; return obj([("z0", J(e.z0)), ("z1", J(e.z1))]) }()),
        ("spans", arr(River.bridgeLines().compactMap { River.bridgeSpan($0) }.map { arr([J($0.cx - $0.outer), J($0.cx + $0.outer)]) })),
        ("coast", arr([J(coastWest()), J(coastEast()), J(coastNorth()), J(coastSouth())])),
        ("medianRuns", arr(medianRuns().map { obj([("axis", J($0.axis)), ("line", J($0.line)), ("k", J($0.k)), ("from", J($0.from)), ("to", J($0.to))]) })),
    ])),
    ("bridge", obj([
        ("laneIds", arr(drawbridge.laneIds.map { J($0) })),
        ("arms", obj([("cx", J(drawbridge.arms.cx)), ("half", J(drawbridge.arms.half)), ("z0", J(drawbridge.arms.z0)), ("z1", J(drawbridge.arms.z1))])),
        ("leafLen", J(drawbridge.leafLen)),
        ("window", obj([("from", J(drawbridge.stuntObject.window.from)), ("to", J(drawbridge.stuntObject.window.to))])),
    ])),
    ("ltrain", obj([
        ("plan", obj([
            ("route", J(plan.route)), ("line", J(plan.line)), ("x", J(plan.x)), ("z", J(plan.z)), ("focus", xz(plan.focus)),
            ("introMid", J(plan.introMid)), ("from", J(plan.from)), ("to", J(plan.to)), ("columns", arr(plan.columns.map { J($0) })),
            ("laneOff", J(plan.laneOff)),
            ("segs", arr(plan.path.segs.map { obj([("kind", J($0.kind)), ("a0", J($0.a0)), ("a1", J($0.a1)), ("x", J($0.x)), ("z", J($0.z)), ("hx", J($0.hx)), ("hz", J($0.hz))]) })),
        ])),
        ("runTime", J(ltrain.runTime)),
        ("probe", arr([(-30.0, 40.0), (0, 0), (-11, -90), (20, 7.5)].map { p in
            let n = plan.nearest(p.0, p.1)
            return obj([("a", J(n.a)), ("d", J(n.d)), ("yaw", J(plan.yaw(n.a))), ("w", xz(plan.world(n.a, 0.7)))])
        })),
    ])),
]) + "\n"

let bridgeNodes = drawbridge.find(kit)!
let trainNodes = ltrain.find(kit)!
let propNodes = streetProps.find(kit)!
let hydrantKids = kit.children(of: kit.node("hydrants")!)
let hydrantBodies = hydrantKids.filter { $0.name == "hydrant" }.map { kit.children(of: $0).last! }
let wetNodes = hydrantKids.filter { $0.name == "hydrant-wet" }
func total(_ v: [Float]) -> Double { v.reduce(0.0) { $0 + Double($1) } }
let trainGroup = kit.node("ltrain")!
let heads = kit.node("ltrainHeadlights", under: trainGroup), tails = kit.node("ltrainTaillights", under: trainGroup)

func sample(_ frame: Int, _ full: Bool) -> String {
    drawbridge.pose(kit: kit, lampOn: worldState.lampOn, lampOff: worldState.lampOff)
    boats.pose(kit: kit)
    ltrain.pose(kit: kit)
    streetProps.pose(kit: kit)
    hydrants.pose(kit: kit)
    kit.update()
    let st = drawbridge.state
    var wakeSum = 0.0
    for v in boats.wake.matrices { wakeSum += Double(abs(v)) }
    var alphaSum = 0.0
    for v in boats.wake.alphas { alphaSum += Double(v) }
    let em = ltrain.emitter()
    let sub = ltrain.subject()
    var wake: [(String, String)] = [("laid", J(boats.wake.laid)), ("live", J(boats.wake.live())), ("sum", obj([("m", J(wakeSum))])), ("alpha", obj([("m", J(alphaSum))]))]
    if full {
        wake.append(("all", obj([("m", arr(boats.wake.matrices.map { J($0) }))])))
        wake.append(("alphas", obj([("m", arr(boats.wake.alphas.map { J($0) }))])))
    }
    let ev = events
    events.removeAll()
    return obj([
        ("frame", J(frame)),
        ("events", arr(ev)),
        ("cars", arr(traffic.cars.map { c in
            obj([("at", J(c.state == "turn" ? c.turn!.id : c.lane.id)), ("s", J(c.s)), ("v", J(c.v)), ("x", J(c.x)), ("z", J(c.z))])
        })),
        ("bridge", obj([
            ("phase", J(st.phase)), ("t", J(st.t)), ("lift", J(st.lift)), ("barrier", J(st.barrier)), ("requested", J(st.requested)),
            ("flash", J(st.flash)), ("cycle", J(st.cycle)), ("knocked", arr(st.knocked.map { J($0) })),
            ("closed", J(drawbridge.closed)), ("barred", J(drawbridge.barred)), ("angle", J(drawbridge.angle())),
            ("gate", arr([J(drawbridge.gate(boost: true)), J(drawbridge.gate(boost: false))])),
            ("hinge", arr(drawbridge.laneIds.map { id in
                let h = drawbridge.hingeFor(id)!
                return obj([("end", J(h.end)), ("z", J(h.z)), ("dir", J(h.dir))])
            })),
            ("leaves", arr(bridgeNodes.leaves.map { obj(node($0)) })),
            ("arms", arr(bridgeNodes.arms.map { obj(node($0)) })),
            ("lamps", arr(bridgeNodes.lamps.enumerated().map { i, n in
                let c = drawbridge.lampLit(i) ? worldState.drawbridge.lampOn : worldState.drawbridge.lampOff
                return obj(node(n) + [("color", arr(c.map { J($0) }))])
            })),
        ])),
        ("boats", obj([
            ("state", obj([("bargeIn", J(boats.state.bargeIn)), ("tugIn", J(boats.state.tugIn)), ("tugs", J(boats.state.tugs)),
                           ("barges", J(boats.state.barges)), ("wanting", J(boats.state.wanting))])),
            ("list", arr(boats.boats.map { o in
                obj([("kind", J(o.kind)), ("load", J(o.load)), ("dir", J(o.dir)), ("x", J(o.x)), ("z", J(o.z)), ("asked", J(o.asked)),
                     ("len", J(o.len)), ("beam", J(o.beam)), ("carry", J(o.foam.carry)), ("count", J(o.foam.count)),
                     ("perches", J(o.perches.count)), ("perchSum", J(o.perches.reduce(0.0) { $0 + $1.x + 2 * $1.y + 3 * $1.z })),
                     ("opacity", J(o.opacity))] + node(o.node))
            })),
            ("wake", obj(wake)),
        ])),
        ("props", obj([
            ("list", arr(streetProps.props.enumerated().map { k, p in
                obj([("kind", J(p.kind)), ("state", J(p.state)), ("t", J(p.t)),
                     ("hit", p.hit.map { arr([J($0.fx), J($0.fz), J($0.tx), J($0.tz), J($0.slide)]) } ?? "null"),
                     ("holder", obj(node(propNodes[k].holder))),
                     // The web swaps a spent café table's geometry on the one mesh; the app shows a
                     // second node instead (StreetProps.pose), so the web's body is whichever is drawn.
                     ("body", obj(node(p.spent ? propNodes[k].spent ?? propNodes[k].body : propNodes[k].body)))])
            })),
            ("pools", arr(StreetPropsK.KINDS.map { kind in
                let pool = streetProps.pools[kind]!
                return obj([("count", J(pool.count)), ("m", arr(pool.matrices.prefix(pool.count * 16).map { J($0) }))])
            })),
        ])),
        ("hydrants", obj([
            ("list", arr(hydrants.list.enumerated().map { k, h in
                obj([("state", J(h.state.rawValue)), ("t", J(h.t)), ("body", obj(node(hydrantBodies[k])))])
            })),
            ("drops", J(hydrants.set.matrices.reduce(0.0) { $0 + Double(abs($1)) })),
            ("alpha", J(total(hydrants.set.alphas))), ("tint", J(total(hydrants.set.colors))),
            ("wet", arr(hydrants.wet.enumerated().map { k, w in
                w.map { obj(node(wetNodes[k]) + [("paint", J(total($0.mesh.colors) + total($0.mesh.alphas)))]) } ?? "null"
            })),
        ])),
        ("ltrain", obj([
            ("phase", J(ltrain.state.phase)), ("dir", J(ltrain.state.dir)), ("x", J(ltrain.state.x)), ("t", J(ltrain.state.t)),
            ("speed", J(ltrain.state.speed)), ("wait", J(ltrain.state.wait)), ("runs", J(ltrain.state.runs)),
            ("emitter", em.map { obj([("x", J($0.x)), ("y", J($0.y)), ("z", J($0.z)), ("level", J($0.level))]) } ?? "null"),
            ("subject", sub.map { obj([("x", J($0.x)), ("y", J($0.y)), ("z", J($0.z))]) } ?? "null"),
            ("islandLeft", J(ltrain.islandLeft())),
            ("beam", J(ltrain.beamStrength)),
            ("fade", arr(ltrain.fadeSlots.map { arr([J($0.x), J($0.y), J($0.z)]) })),
            ("group", obj(node(trainGroup))), ("body", obj(node(trainNodes.body))), ("lamps", obj(node(trainNodes.lamps))),
            ("cars", arr(trainNodes.cars.map { obj(node($0)) })),
            ("headEnd", obj(node(trainNodes.head))), ("tailEnd", obj(node(trainNodes.tail))),
            ("heads", obj(node(heads))), ("tails", obj(node(tails))), ("beams", arr(trainNodes.beams.map { obj(node($0)) })),
        ])),
    ]) + "\n"
}

let frames = Int(jsRound(seconds * 60))
var knockedCycle = 0
let stdout = FileHandle.standardOutput
stdout.write(out.data(using: .utf8)!)
for frame in 0...frames {
    if frame % every == 0 { stdout.write(sample(frame, (frame / every) % wakeEvery == 0).data(using: .utf8)!) }
    let dt = 1.0 / 60
    let car = taxiAt(frame)
    streetProps.update(dt, car)
    traffic.update(dt)
    if frame % 15900 == 15840 { hydrants.restore() }
    hydrants.update(dt, car.map { HydrantTaxi(x: $0.x, z: $0.z, yaw: $0.yaw, v: $0.v, crashed: $0.crashed, staged: $0.staged) }
        ?? HydrantTaxi(x: 0, z: 0, yaw: 0, v: 0, staged: true), 0.5 + 0.5 * sin(Double(frame) * 0.001))
    ltrain.update(dt)
    let cars = traffic.cars
    var points: [(x: Double, z: Double, strength: Double?)?] = []
    for (k, c) in (Array(cars.prefix(3)).map { Optional($0) } + [nil] + Array(cars.dropFirst(3).prefix(3)).map { Optional($0) }).enumerated() {
        points.append(c.map { (x: $0.x, z: $0.z, strength: k % 2 == 1 ? 0.5 : nil) })
    }
    ltrain.setFadePoints(points)
    ltrain.setBeams(0.5 + 0.6 * sin(Double(frame) * 0.013))
    if frame == 600 { drawbridge.request() }
    boats.update(dt)
    drawbridge.update(dt, traffic.cars)
    let st = drawbridge.state
    if st.phase == "lifting" && st.t >= 1 && knockedCycle != st.cycle {
        knockedCycle = st.cycle
        drawbridge.stunt.knock(drawbridge.laneIds[st.cycle % 2], ArmHit())
    }
}
FileHandle.standardError.write("bridge cycles \(drawbridge.state.cycle), boats \(boats.state.tugs) tugs + \(boats.state.barges) barges, train runs \(ltrain.state.runs)\n".data(using: .utf8)!)
