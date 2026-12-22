import Foundation
import simd

// The park's people, traced: the Swift side of tools/peopletrace.mjs. Reads the baked plans
// (Data/people.json) and the web's scenario (the taxi's path step by step, and the three groups'
// node trees in the kit's format), runs game/scatter, hoopers, boombox and skaters as main.js
// does, poses the kit, and prints the same lines: state from the logic, nodes from the posed
// `KitNode`s.
//
//   build/people/peopletrace Data/people.json build/people/scenario.json > build/people/native.txt

struct Scenario: Decodable {
    let seed: Int, run: Int, steps: Int, every: Int
    let dt: Double
    let path: [[Double]?]
    let nodes: [KitNodeData]
}

let args = CommandLine.arguments
guard args.count >= 3 else {
    FileHandle.standardError.write("usage: peopletrace <people.json> <scenario.json>\n".data(using: .utf8)!)
    exit(2)
}
let people = try PeopleState.load(URL(fileURLWithPath: args[1]))
let scenario = try JSONDecoder().decode(Scenario.self, from: Data(contentsOf: URL(fileURLWithPath: args[2])))
precondition(people.seed == scenario.seed, "people.json is city \(people.seed), the scenario is city \(scenario.seed)")
let kit = Kit(scenario.nodes)
let run = scenario.run

var outBuffer = ""
outBuffer.reserveCapacity(1 << 22)
func flush() { FileHandle.standardOutput.write(outBuffer.data(using: .utf8)!); outBuffer.removeAll(keepingCapacity: true) }
func f(_ v: Double) -> String { v.isInfinite ? (v > 0 ? "Infinity" : "-Infinity") : "\(v)" }
func f(_ v: Double?) -> String { v.map { f($0) } ?? "null" }
func f(_ v: Bool) -> String { v ? "true" : "false" }
func f(_ v: String?) -> String { v ?? "null" }
func f(_ v: Int) -> String { "\(v)" }
func f(_ v: T3Vec?) -> String { v.map { "\(f($0.x)) \(f($0.y)) \(f($0.z))" } ?? "null null null" }
func emit(_ step: Int, _ key: String, _ values: [String]) {
    outBuffer += "\(step) \(key) \(values.joined(separator: " "))\n"
    if outBuffer.utf8.count > (1 << 21) { flush() }
}

// The systems, as main.js builds them (L1276-1304).
var bursts: [SkaterSpark] = []
let watch = createTaxiWatch()
let hoopers = Hoopers(Rng(run + 313), people.court, watch: watch)
let boombox = Boombox(Rng(run + 317), people.boombox)
let skaters = Skaters(Rng(run + 349), people.skatepark, stiff: false, push: true, deep: true,
                      sparks: { bursts.append($0) }, watch: watch)
// main.js L1282 on a Snow Day: the rink-shaped pond frozen, people skating on it.
let pond = people.pond!
let rink = Rink(rng: Rng(run + 353), pondX: pond.x, pondZ: pond.z,
                ice: rinkSurface(hx: pond.hx!, hz: pond.hz!, rc: pond.rc!, bank: pond.bank!),
                waterY: people.constants["POND_WATER_Y"]!, watch: watch, classic: true)   // the web trace pins the lanes
let rig = T3Rig(kit: kit)
var missing = hoopers.bind(rig) + boombox.bind(rig) + skaters.bind(rig) + rink.bind(rig)
if !missing.isEmpty { FileHandle.standardError.write("not in the kit: \(missing)\n".data(using: .utf8)!) }
let groups = [hoopers.group, boombox.group, skaters.group, rink.group].filter { $0.node != nil && !$0.children.isEmpty }

func pose() {
    rig.write()
    boombox.write()
    kit.update()
}

/// A node's local transform under its logic parent, read back off the kit: the node's own when the
/// kit has it under that parent, and worked out of the kit's world matrices when it does not.
func kitLocal(_ o: T3Object) -> [String] {
    guard let n = o.node else { return ["unbound"] }
    var p = n.position, q = n.quaternion, s = n.scale
    if let lp = o.parent?.node, n.parent != lp.index, n.parent >= 0 {
        func m(_ w: simd_float4x4) -> T3Mat4 {
            var r = T3Mat4()
            for c in 0..<4 { for row in 0..<4 { r.e[c * 4 + row] = Double(w[c][row]) } }
            return r
        }
        let d = (m(lp.world).inverted() * m(n.world)).decompose()
        p = SIMD3(Float(d.position.x), Float(d.position.y), Float(d.position.z))
        q = simd_quatf(ix: Float(d.quaternion.x), iy: Float(d.quaternion.y), iz: Float(d.quaternion.z), r: Float(d.quaternion.w))
        s = SIMD3(Float(d.scale.x), Float(d.scale.y), Float(d.scale.z))
    }
    return [p.x, p.y, p.z, q.imag.x, q.imag.y, q.imag.z, q.real, s.x, s.y, s.z].map { f(Double($0)) } + [f(n.visible)]
}

func traceNodes(_ step: Int) {
    for g in groups {
        func walk(_ o: T3Object, _ path: String) {
            emit(step, "N", [path] + kitLocal(o))
            // An unnamed object is `#` and its place among its siblings, as the web's `nodePath`.
            for (k, c) in o.children.enumerated() { walk(c, path + "/" + (c.name.isEmpty ? "#\(k)" : c.name)) }
        }
        walk(g, g.name)
    }
}

func traceDodger(_ step: Int, _ key: String, _ dodge: Dodger?) {
    guard let d = dodge?.state else { emit(step, key, ["null"]); return }
    emit(step, key, [f(d.phase), f(d.t), f(d.x), f(d.z), f(d.yaw), f(d.tx), f(d.tz), f(d.fromX), f(d.fromZ), f(d.dirX), f(d.dirZ),
                     f(d.len), f(d.dur), f(d.clearFor), f(d.cadence), f(d.lookYaw), f(d.shock)])
}

func trace(_ step: Int) {
    emit(step, "W", [f(watch.live), f(watch.x), f(watch.z), f(watch.vx), f(watch.vz), f(watch.speed), f(watch.fx), f(watch.fz),
                     f(watch.y), f(watch.guarded), f(watch.dives), f(watch.runs), f(watch.lastGuard)])
    for (i, p) in hoopers.players.enumerated() {
        emit(step, "H\(i)", [f(p.u), f(p.v), f(p.yaw), p.state, f(p.t), f(p.bounce), f(p.cadence), f(p.target!.u), f(p.target!.v),
                             f(p.settle), f(p.moving), f(p.dodging)])
        let b = p.ball
        emit(step, "HB\(i)", [b.mode, f(b.u), f(b.v), f(b.y), f(b.vu), f(b.vv), f(b.vy), f(b.t)])
        traceDodger(step, "D:H\(i)", p.dodge)
    }
    for (i, n) in boombox.notes.enumerated() {
        emit(step, "BN\(i)", [f(n.age), f(n.x), f(n.y), f(n.z), f(n.phase), f(n.tilt), f(n.geometry), f(n.material)])
    }
    for (i, r) in skaters.riders.enumerated() { traceSkater(step, i, r) }
    for (i, sk) in rink.skaters.enumerated() {
        emit(step, "R\(i)", [f(sk.s), f(sk.speed), f(sk.phase), f(sk.lean), f(sk.x), f(sk.y), f(sk.z), f(sk.yaw)])
        traceDodger(step, "D:R\(i)", sk.dodge)
    }
    traceNodes(step)
}

pose()
for (i, r) in skaters.riders.enumerated() { traceStyle(i, r) }
emit(0, "COUNT", [f(hoopers.players.count), f(boombox.notes.count), f(skaters.riders.count), f(rink.skaters.count)])
trace(0)
for n in 1...scenario.steps {
    // main.js L9419-9425, in order.
    if let t = scenario.path[n - 1] {
        watch.update(scenario.dt, (x: t[0], z: t[1], yaw: t[2]), t[3])
    } else {
        watch.update(scenario.dt, Optional<(x: Double, z: Double, yaw: Double)>.none, 0)
    }
    hoopers.update(scenario.dt)
    rink.update(scenario.dt)
    boombox.update(scenario.dt)
    skaters.update(scenario.dt)
    for b in bursts {
        emit(n, "X", [f(b.x), f(b.y), f(b.z), f(b.yaw), f(b.count), f(b.speed), f(b.reach), f(b.lift), f(b.floor)])
    }
    bursts.removeAll(keepingCapacity: true)
    if n % scenario.every == 0 { pose(); trace(n) }
}
flush()
FileHandle.standardError.write("\(scenario.steps) steps · watch: \(watch.runs) runs, \(watch.dives) dives, \(watch.guarded) guarded\n".data(using: .utf8)!)
