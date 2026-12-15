import Foundation
import simd

// game/garbage.js traced: the Swift side of tools/streettrace/garbage.mjs, line for line. The real
// traffic (24 vehicles), the garbage module built as main.js L2843 builds it, the router bound from
// the vendored Route.swift, `blocked` and the wrecks replayed from the scenario.

func traceMain(_ ctx: TraceContext) {
    typealias J = StreetJSON
    let trace = ctx.trace
    let traffic = Traffic(net: ctx.net, rng: Rng(ctx.seed + 44), count: 24, truckChance: TRUCK_CHANCE, minTrucks: 1, classicChance: CLASSIC_CHANCE)
    let plan = GarbagePlan.load(ctx.street)
    let rig = GarbageRig.load(ctx.street)
    let block = J.a(ctx.scenario["block"]).map { v -> (Int, Int) in let a = J.a(v); return (J.i(a[0]), J.i(a[1])) }
    let shut = J.a(ctx.scenario["shut"]).map { J.i($0) }
    let crashes = J.a(ctx.scenario["crashes"]).map { J.i($0) }

    var step = 0
    var events: [[Any?]] = []
    let routing = GarbageRouting(
        findRoute: { car, to in findRoute(planOrigin(car), to, .service) },
        findRouteOnto: { car, to, d in findRouteOnto(planOrigin(car), to, d, .service) },
        setHazardLanes: { ids in setHazardLanes(ids, "garbage") })
    let garbage = Garbage(kit: ctx.kit, rng: Rng(ctx.run + 731), traffic: traffic, plan: plan, rig: rig, routing: routing,
                          blocked: { block.contains { step >= $0.0 && step < $0.1 } }, soon: false,
                          exhaust: { x, z, yaw, size, spread, y, drift, opacity in
                              events.append(["puff", x, z, yaw, size, spread, String(GARBAGE_PUFF_TINT, radix: 16), y, drift, opacity])
                          }, exhaustRng: Rng(ctx.run + 737))

    var retire: Car? = nil
    var had: Car? = nil
    while step < ctx.steps {
        if let r = retire { traffic.retireGuest(r); retire = nil }
        if step == shut[0] { setClosedLanes(plan.map { $0.lane }, "trace"); events.append(["shut", 1]) }
        if step == shut[1] { setClosedLanes([], "trace"); events.append(["shut", 0]) }
        if crashes.contains(step), let truck = garbage.state.truck {
            truck.crashed = true
            retire = truck
            events.append(["crash"])
            let shell = truck.guestWreck?() as! GarbageWreck
            let p = shell.position, q = shell.quaternion
            events.append(["wreck", [p.x, p.y, p.z], [q.x, q.y, q.z, q.w], true, garbage.shellVisible])
        }
        traffic.update(ctx.dt)
        garbage.update(ctx.dt)
        let state = garbage.state
        if let tr = state.truck, tr !== had { events.append(["spawn", tr.lane.id, tr.s]) }
        had = state.truck
        for e in events { trace.line(step, "E", e[0], Array(e.dropFirst())) }
        events.removeAll()
        if step % ctx.every != 0 { step += 1; continue }
        let tr = state.truck
        trace.line(step, "G", state.phase, state.t, state.wait, state.lid, state.slamAt, state.joltAt, state.clock, state.fade,
                   state.fading, state.tossed, state.landed, state.collected, state.bagsIn,
                   state.target.flatMap { t in garbage.piles.firstIndex { $0 === t } }, tr != nil, garbage.bagsOnKerb(), state.fade)
        if let tr {
            trace.line(step, "T", tr.state == "turn" ? tr.turn!.id : tr.lane.id, tr.s, tr.v, tr.x, tr.z, tr.yaw, tr.jolt, tr.roadblock,
                       tr.braking, tr.wheelAngle, tr.route.count, tr.route.map { Double($0) })
        }
        for (n, p) in garbage.piles.enumerated() {
            trace.line(step, "PL", n, p.state, p.refillAt, p.first, p.bags.count)
            for (k, b) in p.bags.enumerated() {
                trace.line(step, "B", "\(n).\(k)", b.state, b.t, b.yaw, b.scale, [b.from.x, b.from.y, b.from.z], [b.to.x, b.to.y, b.to.z],
                           [b.spin.x, b.spin.y, b.spin.z])
            }
        }
        trace.line(step, "CL", "closed", garbage.piles.map { isLaneClosed($0.plan.lane) } as [Any?])
        var sx = 0.0, sz = 0.0
        for c in traffic.cars { sx += c.x; sz += c.z }
        trace.line(step, "C", "traffic", traffic.cars.count, sx, sz)
        trace.nodes(step, ctx.kit, ctx.roots)
        trace.pools(step, garbage.instances())
        step += 1
    }
}
