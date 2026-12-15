import Foundation
import simd

// game/fire.js traced: the Swift side of tools/streettrace/fire.mjs. The real traffic, stepped
// before the fire each frame as main.js does; the rain, the wreck and the stretches with nowhere
// to burn are scripted off `state.fires` and the step, exactly as the web side scripts them.
func traceMain(_ ctx: TraceContext) {
    typealias J = StreetJSON
    // The game's sightline field (Data/street.json `field`), for the vendored Sightline.swift.
    let f = J.o(ctx.street["field"])
    let raw = Data(base64Encoded: J.s(f["heights"])) ?? Data()
    let heights: [Float] = raw.withUnsafeBytes { Array($0.bindMemory(to: Float.self)) }
    Sightline.setHeightField(HeightField(x0: J.d(f["x0"]), z0: J.d(f["z0"]), nx: J.i(f["nx"]), nz: J.i(f["nz"]), cell: J.d(f["cell"]), heights: heights))

    let traffic = Traffic(net: ctx.net, rng: Rng(ctx.seed + 44), count: 24, truckChance: TRUCK_CHANCE, minTrucks: 1, classicChance: CLASSIC_CHANCE)
    let steps = ctx.steps, every = ctx.every, dt = ctx.dt
    let blockedUntil = J.i(ctx.scenario["blockedUntil"])
    let mid = J.a(ctx.scenario["blockedMid"]).map { J.i($0) }
    var step = 0
    var nowhereUntil = -1
    var fire: Fire! = nil
    func fires() -> Int { fire?.state.fires ?? 0 }
    fire = Fire(kit: ctx.kit, data: FireData.load(ctx.street), rng: Rng(ctx.run + 611), traffic: traffic,
                blocked: { step < blockedUntil || (step >= mid[0] && step < mid[1]) },
                soon: false,
                rainAt: { _, _ in fires() == 3 && fire.state.t > 10 ? 0.8 : fires() == 5 && fire.state.t > 25 ? 0.5 : 0 },
                rainSoon: { x, _, _ in step < nowhereUntil || (fires() == 1 && x > 0) ? 1 : 0 })
    let state = fire.state
    let pools: [(String, FirePool)] = [("fire-flames", fire.flames), ("fire-smoke", fire.smoke), ("fire-water", fire.water)]
    func at(_ c: Car) -> String { c.state == "turn" ? c.turn!.id : c.lane.id }
    let taxi = traffic.taxi
    var wreckDone = false
    var wrecked: Car? = nil
    while step < steps {
        defer { step += 1 }
        traffic.update(dt)
        if let w = wrecked { traffic.retireGuest(w); wrecked = nil }
        if !wreckDone && state.fires == 4, let t = state.truck, state.t > 4 { t.crashed = true; wrecked = t; wreckDone = true }
        if nowhereUntil < 0 && state.fires == 5 && state.phase == "waiting" && state.cooldown < 6 { nowhereUntil = step + 600 }
        fire.update(dt)
        if step % every != 0 { continue }
        ctx.trace.line(step, "S", state.phase, state.cooldown, state.heat, state.t, state.phaseT, state.parked, state.rig, state.aimYaw,
                       state.fade, state.fading, state.flash, state.fires, state.arrived, state.extinguished, state.rainedOut, state.rained,
                       state.landed, state.waterMiss, state.dispatched, state.dispatchRetry, state.doused,
                       state.exit.map { [$0.i, $0.j] } ?? [-1, -1], fire.active())
        ctx.trace.line(step, "X", at(taxi), taxi.x, taxi.z, taxi.i, taxi.j, taxi.v)
        if let s = state.site {
            ctx.trace.line(step, "SITE", s.lane.id, s.laneKey.d, s.laneKey.i, s.laneKey.j, s.stopS, s.x, s.z, s.y, s.height, s.nx, s.nz, s.ax, s.az, s.stopX, s.stopZ)
        }
        if let t = state.truck {
            ctx.trace.line(step, "T", at(t), t.s, t.v, t.x, t.z, t.yaw, t.roadblock == .infinity ? "inf" as Any : t.roadblock as Any, t.chase, t.route.count, t.crashed, t.wheelAngle)
        }
        for (name, pool) in pools {
            let set = pool.set
            var sx = 0.0, sy = 0.0, sz = 0.0, sa = 0.0
            for k in 0..<pool.max where set.alphas[k] > 0 {
                sx += Double(pool.px[k]); sy += Double(pool.py[k]); sz += Double(pool.pz[k]); sa += Double(set.alphas[k])
            }
            ctx.trace.line(step, "PS", name, pool.live, sx, sy, sz, sa)
        }
        ctx.trace.line(step, "O", "opacity", [Double](repeating: state.fade, count: 5))
        if let group = fire.group { ctx.trace.nodes(step, ctx.kit, [group]) }
        if step % 60 == 0 {
            for (k, c) in traffic.cars.enumerated() { ctx.trace.line(step, "C", k, at(c), c.s, c.v, c.x, c.z) }
            ctx.trace.pools(step, fire.instances())
        }
    }
}
