import Foundation
import simd

// The wooden fences and the ramp trucks' cones traced: the Swift side of tools/streettrace/fences.mjs, off
// its scenario's `path` ([x, z, yaw, v, air, crashed] a step), `resetAt` and `strip` (the road's x).

func traceMain(_ ctx: TraceContext) {
    typealias J = StreetJSON
    let data = URL(fileURLWithPath: ctx.simPath).deletingLastPathComponent()
    struct World: Decodable { let fences: [FencePlan] }
    let plan = try! JSONDecoder().decode(World.self, from: Data(contentsOf: data.appendingPathComponent("world.json"))).fences
    let game = try! GameData.load(data.appendingPathComponent("game.json"))
    let fences = FenceSmash(plan: plan, rng: Rng(ctx.run + 963))
    let cones = RampTrucks(plan: game.ramps, rng: Rng(ctx.run + 813))
    let path = J.a(ctx.scenario["path"]).map { J.a($0).map { J.d($0) } }
    let strip = J.a(ctx.scenario["strip"]).map { J.d($0) }
    let trace = ctx.trace
    var step = 0
    fences.onSmash = { h in trace.line(step, "H", h.name, h.first, h.boards, h.x, h.z, h.v, h.dx, h.dz) }
    cones.onKnock = { v in trace.line(step, "K", "cone", v) }
    let car = traceCar(ctx.net)
    while step < ctx.steps {
        if step == J.i(ctx.scenario["resetAt"]) { fences.restore(); cones.reset() }
        let p = path[step]
        car.x = p[0]; car.z = p[1]; car.yaw = p[2]; car.v = p[3]
        cones.update(ctx.dt, car)
        fences.update(ctx.dt, HydrantTaxi(x: p[0], z: p[1], yaw: p[2], v: p[3], air: p[4], crashed: p[5] != 0)) { x, _ in
            x > strip[0] && x < strip[1] ? ROAD_Y : KERB_H + 0.01
        }
        if step % ctx.every == 0 {
            trace.line(step, "B", "beacon", cones.lit)
            for r in fences.runs {
                for i in r.moving.sorted() {
                    let q = r.pieces[i]
                    trace.line(step, "F", "\(r.plan.name).\(i)", q.kind.rawValue, q.state.rawValue, [q.pos.x, q.pos.y, q.pos.z],
                               [q.vel.x, q.vel.y, q.vel.z], q.spin, q.age, q.lean, q.leanV, [q.size.x, q.size.y, q.size.z])
                }
            }
            trace.pools(step, fences.instances().merging(cones.instances()) { a, _ in a })
        }
        step += 1
    }
}
