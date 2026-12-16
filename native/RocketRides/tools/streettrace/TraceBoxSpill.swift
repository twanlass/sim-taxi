import Foundation
import simd

// game/boxspill.js traced: the Swift side of tools/streettrace/boxspill.mjs. The real traffic with
// its rig (the trucks' instance matrices are what a spill reads), the knocks replayed from the
// scenario's `ops` on their steps, and the taxi (`cars[0]`) scripted for the length of
// `boxSpill.update` from its `path`.

func traceMain(_ ctx: TraceContext) {
    typealias J = StreetJSON
    let rig = try! Rig.load(URL(fileURLWithPath: ctx.simPath))
    let traffic = Traffic(net: ctx.net, rng: Rng(ctx.seed + 44), count: 24, maxCars: 24, truckChance: TRUCK_CHANCE, minTrucks: 1,
                          classicChance: CLASSIC_CHANCE, rig: rig)
    let spill = BoxSpill(rng: Rng(ctx.run + 529), traffic: traffic)
    var events: [[Any?]] = []
    spill.onLand { e in events.append(["land", e.x, e.z, e.v]) }
    spill.onPunt { e in events.append(["punt", e.x, e.z, e.yaw, e.v, e.byTaxi]) }
    let taxi = traffic.cars[0]
    let trace = ctx.trace
    let path = J.a(ctx.scenario["path"]).map { J.a($0).map { J.d($0) } }
    var ops: [Int: [[String: Any]]] = [:]
    for o in J.a(ctx.scenario["ops"]) { let m = J.o(o); ops[J.i(m["step"]), default: []].append(m) }
    func idx(_ car: Car?) -> Int? { car.flatMap { c in traffic.cars.firstIndex { $0 === c } } }
    func q(_ v: SIMD4<Double>) -> [Double] { [v.x, v.y, v.z, v.w] }

    for step in 0..<ctx.steps {
        for op in ops[step] ?? [] {
            let n = J.i(op["car"])
            let car = traffic.cars[n]
            if J.s(op["op"]) == "hit" {
                events.append(["hit", n, spill.hit(car, J.d(op["closing"]), J.d(op["nx"]), J.d(op["nz"]))])
            } else {
                traffic.wreckShell(car)
                events.append(["wreck", n, spill.wreck(car, J.d(op["closing"]))])
            }
        }
        traffic.update(ctx.dt)
        let tuple = path[step]
        let real = (taxi.x, taxi.z, taxi.yaw, taxi.v)
        taxi.x = tuple[0]; taxi.z = tuple[1]; taxi.yaw = tuple[2]; taxi.v = tuple[3]
        spill.update(ctx.dt, traffic.cars)
        (taxi.x, taxi.z, taxi.yaw, taxi.v) = real
        for e in events { trace.line(step, "E", e[0], Array(e.dropFirst())) }
        events.removeAll()
        if step % ctx.every != 0 { continue }

        for (n, b) in spill.boxes.enumerated() where b.phase != "free" {
            trace.line(step, "X", n, b.phase, b.age, b.wait, b.life, b.born, idx(b.from), b.x, b.y, b.z, b.vx, b.vy, b.vz,
                       b.bounces, b.cool, [b.axis.x, b.axis.y, b.axis.z], b.spin, q(b.quat), q(b.qLand), b.restYaw, b.sx, b.sz,
                       b.dirX, b.dirZ, b.skidV, b.tSkid)
        }
        for (n, d) in spill.doors.enumerated() {
            trace.line(step, "D", n, idx(d.car), d.leaves.flatMap { [$0.a, $0.w] }, d.used)
        }
        trace.line(step, "A", "aboard", traffic.cars.map { boxSpills($0) ? spill.aboardCount($0) : -1 } as [Any?])
        trace.line(step, "T", "taxi", tuple)
        var sx = 0.0, sz = 0.0
        for c in traffic.cars { sx += c.x; sz += c.z }
        trace.line(step, "C", "traffic", traffic.cars.count, sx, sz)
        trace.pools(step, spill.instances())
    }
}
