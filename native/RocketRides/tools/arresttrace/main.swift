import Foundation

// The Swift side of tools/arresttrace.mjs: the same scenes through Game/Arrest.swift over Sim/,
// written in the same shape.
//   tools/arresttrace/build.sh && build/crash/arresttrace Data/sim.json [every] > arrest-native.jsonl

struct TraceScene {
    var name: String; var at: (i: Int, j: Int); var cops: Int; var warm: Int
    var fig: XZ?; var settle = 0.0; var cap: Int; var abandonAt: Int? = nil; var shot: Double? = nil
}
// tools/arresttrace.mjs SCENES: keep the two lists the same.
var SCENES = [
    TraceScene(name: "corner", at: (2, 2), cops: 3, warm: 600, fig: XZ(x: 4.5, z: 4.5), settle: 1.2, cap: 3600),
    TraceScene(name: "arterial", at: (1, 4), cops: 2, warm: 240, fig: XZ(x: -4.5, z: 4.5), settle: 0.5, cap: 3600),
    TraceScene(name: "nofigure", at: (3, 1), cops: 2, warm: 240, fig: nil, cap: 3600),
    TraceScene(name: "giveup", at: (4, 5), cops: 0, warm: 120, fig: XZ(x: 4.5, z: -4.5), settle: 0, cap: 600),
    TraceScene(name: "abandon", at: (2, 3), cops: 3, warm: 240, fig: XZ(x: 4.5, z: 4.5), settle: 0.5, cap: 3600, abandonAt: 420),
    TraceScene(name: "abandon-staged", at: (3, 3), cops: 3, warm: 120, fig: XZ(x: -4.5, z: 4.5), settle: 0.5, cap: 3600, abandonAt: 700, shot: 45),
]
for i in 0...5 {
    for j in 0...6 {
        SCENES.append(TraceScene(name: "sweep-\(i)-\(j)", at: (i, j), cops: 3, warm: 90,
                                 fig: XZ(x: i % 2 != 0 ? 4.5 : -4.5, z: j % 2 != 0 ? 4.5 : -4.5), settle: 0.5, cap: 3000, shot: 45))
    }
}

func r(_ x: Double) -> String {
    if !x.isFinite { return "null" }
    let v = jsRound(x * 1e9) / 1e9
    if v == 0 { return "0" }
    if v == v.rounded() && abs(v) < 1e15 { return String(Int(v)) }
    return "\(v)"
}

final class StubFigure: ArrestFigure, ArrestStanding {
    let x: Double, z: Double
    let settleAt: Double
    var sceneTime = 0.0
    var calls: [String] = []
    init(x: Double, z: Double, settle: Double) { self.x = x; self.z = z; settleAt = settle }
    func settled() -> Bool { sceneTime >= settleAt }
    func release(fade: Bool) { calls.append("[\"release\",\(fade ? 1 : 0)]") }
    var standing: ArrestStanding? { self }
    func surrender(_ t: Double, _ dx: Double, _ dz: Double) { calls.append("[\"surrender\",\(r(t)),\(r(dx)),\(r(dz))]") }
    func board(_ t: Double, _ dx: Double, _ dz: Double, _ inX: Double, _ inZ: Double) {
        calls.append("[\"board\",\(r(t)),\(r(dx)),\(r(dz)),\(r(inX)),\(r(inZ))]")
    }
}

let args = CommandLine.arguments
let net = try RoadNet.load(URL(fileURLWithPath: args.count > 1 ? args[1] : "Data/sim.json"))
cityNet = net
let every = args.count > 2 ? Int(args[2])! : 5
let seed = 71624
let traffic = Traffic(net: net, rng: Rng(seed + 44), count: 24, truckChance: TRUCK_CHANCE, minTrucks: 1, classicChance: CLASSIC_CHANCE)
var out = ""
var summary = ""
for sc in SCENES {
    for _ in 0..<sc.warm { traffic.update(1.0 / 60) }
    let at = XZ(x: lineX(sc.at.i), z: lineZ(sc.at.j))
    let figure = sc.fig.map { StubFigure(x: at.x + $0.x, z: at.z + $0.z, settle: sc.settle) }
    // game/robbery.js L1152–1161: the fleet near enough, nearest first, topped up to the minimum.
    let arrest = Arrest(traffic: traffic, taxi: traffic.taxi,
                        inShot: sc.shot.map { shot in { x, z in hypot(x - at.x, z - at.z) < shot } },
                        planOrigin: { car in let o = planOrigin(car); return ArrestOrigin(i: o.i, j: o.j, d: o.d) },
                        findRoute: { from, i, j in findRoute(RouteFrom(i: from.i, j: from.j, d: from.d), (i, j), .service) })
    let entered = traffic.enterPolice(sc.cops, near: at)
    let crew = traffic.policeCars.filter { !$0.crashed }.enumerated()
        .sorted { (hypot($0.element.x - at.x, $0.element.z - at.z), $0.offset) < (hypot($1.element.x - at.x, $1.element.z - at.z), $1.offset) }
        .map { $0.element }
    func id(_ car: Car) -> Int { crew.firstIndex { $0 === car } ?? -1 }
    arrest.begin(sc.at, figure, crew)
    var phases = [arrest.state.phase]
    var modes: [String] = []
    var frame = 0
    func sample() {
        let members = arrest.crew()
        for m in members where !modes.contains(m.mode) { modes.append(m.mode) }
        let s = arrest.state
        let crewJson = members.map { m -> String in
            let slot = m.slot.map { "[\(r($0.x)),\(r($0.z)),\(r($0.yaw))]" } ?? "null"
            let c = m.car
            return "{\"id\":\(id(c)),\"mode\":\"\(m.mode)\",\"slot\":\(slot),\"x\":\(r(c.x)),\"z\":\(r(c.z)),\"yaw\":\(r(c.yaw)),\"v\":\(r(c.v)),"
                + "\"staged\":\(c.staged ? 1 : 0),\"skid\":\(c.skid ? 1 : 0),\"siren\":\(c.siren ? 1 : 0),\"arrest\":\(arrest.holds(c) ? 1 : 0),"
                + "\"route\":\(c.route.count),\"on\":\(traffic.policeCars.contains { $0 === c } ? 1 : 0)}"
        }
        let junction = arrest.junction().map { "[\($0.i),\($0.j)]" } ?? "null"
        let fig = arrest.figure().map { "[\(r($0.x)),\(r($0.z))]" } ?? "null"
        let boarder = arrest.boarder().map { String(id($0)) } ?? "null"
        out += "{\"scene\":\"\(sc.name)\",\"frame\":\(frame),\"entered\":\(entered),\"phase\":\"\(s.phase)\",\"time\":\(r(s.time)),"
            + "\"phaseTime\":\(r(s.phaseTime)),\"fanTime\":\(r(s.fanTime)),\"scenes\":\(s.scenes),\"arrests\":\(s.arrests),"
            + "\"junction\":\(junction),\"figure\":\(fig),\"boarder\":\(boarder),\"crew\":[\(crewJson.joined(separator: ","))],"
            + "\"calls\":[\((figure?.calls ?? []).joined(separator: ","))]}\n"
        figure?.calls = []
    }
    sample()
    while arrest.active() && frame < sc.cap {
        traffic.update(1.0 / 60)
        figure?.sceneTime += 1.0 / 60
        if let a = sc.abandonAt, frame == a { arrest.abandon() } else { arrest.update(1.0 / 60) }
        frame += 1
        if arrest.state.phase != phases.last { phases.append(arrest.state.phase) }
        if frame % every == 0 || !arrest.active() { sample() }
    }
    if arrest.active() { arrest.abandon() }
    for cop in traffic.policeCars { traffic.retirePolice(cop) }
    summary += "\(sc.name): \(frame) frames, cops \(crew.count) (entered \(entered)), \(phases.joined(separator: " > ")), modes \(modes.joined(separator: ",")), arrests \(arrest.state.arrests)\n"
}
FileHandle.standardOutput.write(out.data(using: .utf8)!)
FileHandle.standardError.write(summary.data(using: .utf8)!)
