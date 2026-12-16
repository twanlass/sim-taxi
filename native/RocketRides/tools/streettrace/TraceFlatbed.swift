import Foundation
import simd

// The Swift side of tools/streettrace/flatbed.mjs: the real traffic, the taxi (`cars[0]`) scripted
// for the length of `flatbed.update` from the scenario's `path`, the truck wrecked on `crashAt`.

func traceMain(_ ctx: TraceContext) {
    let rig = try! Rig.load(URL(fileURLWithPath: ctx.simPath))
    let traffic = Traffic(net: ctx.net, rng: Rng(ctx.seed + 44), count: 24, maxCars: 24, truckChance: TRUCK_CHANCE, minTrucks: 1,
                          classicChance: CLASSIC_CHANCE, rig: rig)
    let taxi = traffic.cars[0]
    // The trace's camera: one fixed offset from the taxi, so ndc(p) = PV0 * (p - taxi).
    let pv0 = StreetJSON.a(ctx.scenario["pv0"]).map { StreetJSON.d($0) }
    let offScreen: (Double, Double) -> Bool = { x, z in
        let px = x - taxi.x, py = 1.0, pz = z - taxi.z
        let w = pv0[3] * px + pv0[7] * py + pv0[11] * pz + pv0[15]
        let nx = (pv0[0] * px + pv0[4] * py + pv0[8] * pz + pv0[12]) / w
        let ny = (pv0[1] * px + pv0[5] * py + pv0[9] * pz + pv0[13]) / w
        return abs(nx) > 1.05 || abs(ny) > 1.05
    }
    let flatbed = Flatbed(rng: Rng(ctx.run + 523), kit: ctx.kit, traffic: traffic, offScreen: offScreen, soon: false)
    var events: [[Any?]] = []
    flatbed.onSmash { e in events.append(["smash", e.x, e.z, e.yaw, e.v, e.byTaxi]) }
    flatbed.onLand { e in events.append(["land", e.x, e.z, e.v]) }
    let path = StreetJSON.a(ctx.scenario["path"]).map { StreetJSON.a($0).map { StreetJSON.d($0) } }
    let crashAt = ctx.scenario["crashAt"] is NSNull ? -1 : StreetJSON.i(ctx.scenario["crashAt"])
    let trace = ctx.trace
    func q(_ v: SIMD4<Double>) -> [Double] { [v.x, v.y, v.z, v.w] }
    func v3(_ v: SIMD3<Double>) -> [Double] { [v.x, v.y, v.z] }

    for (n, c) in flatbed.crates.enumerated() {
        trace.line(0, "K0", n, c.turn, c.yaw, c.wobble, c.slot.x, c.slot.y, c.slot.z, c.slot.top)
    }
    for step in 0..<ctx.steps {
        if step == crashAt, let truck = flatbed.state.truck {
            traffic.wreckShell(truck)
            events.append(["wreck", traffic.cars.firstIndex { $0 === truck }])
        }
        traffic.update(ctx.dt)
        let tuple = path[step]
        let real = (taxi.x, taxi.z, taxi.yaw, taxi.v)
        taxi.x = tuple[0]; taxi.z = tuple[1]; taxi.yaw = tuple[2]; taxi.v = tuple[3]
        flatbed.update(ctx.dt, taxi, traffic.cars)
        (taxi.x, taxi.z, taxi.yaw, taxi.v) = real
        for e in events { trace.line(step, "E", e[0], Array(e.dropFirst())) }
        events.removeAll()
        if step % ctx.every != 0 { continue }

        let state = flatbed.state
        let tr = state.truck
        trace.line(step, "F", state.phase, state.t, state.claimIn, state.shedAt, state.bumpIn, state.bumpAt, state.bumpRoll,
                   state.rolled, state.spacing, state.next, tr.flatMap { t in traffic.cars.firstIndex { $0 === t } }, flatbed.deckVisible,
                   flatbed.loaded(), flatbed.loose(), flatbed.smashed())
        if let tr { trace.line(step, "TR", tr.instanceIndex, tr.x, tr.z, tr.yaw, tr.v, tr.jolt, tr.joltRoll, tr.joltPitch, tr.flatbed) }
        trace.line(step, "T", "taxi", tuple)
        for (n, c) in flatbed.crates.enumerated() {
            trace.line(step, "K", n, c.phase, c.age, c.lx, c.edge, c.x, c.y, c.z, c.x0, c.y0, c.z0, c.vx, c.vy, c.vz, c.tAir,
                       c.dirX, c.dirZ, c.skidV, c.tSkid, c.sx, c.sz, v3(c.spinAxis), c.spin, q(c.q0), q(c.quat), q(c.qLand), c.restYaw)
        }
        for (n, h) in flatbed.chips.enumerated() where h.live {
            trace.line(step, "H", n, h.age, h.dur, h.x0, h.y0, h.z0, h.x, h.y, h.z, h.vx, h.vy, h.vz, h.spin, v3(h.axis), h.restYaw, q(h.quat))
        }
        var sx = 0.0, sz = 0.0
        for c in traffic.cars { sx += c.x; sz += c.z }
        trace.line(step, "C", "traffic", traffic.cars.count, sx, sz)
        trace.nodes(step, ctx.kit, ctx.roots)
        trace.pools(step, flatbed.instances())
    }
}
