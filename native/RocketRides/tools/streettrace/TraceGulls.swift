import Foundation
import simd

// game/gulls.js traced: the Swift side of tools/streettrace/gulls.mjs, the boat scripted the same
// way (`spanAt`, `clearAt` there): the perches made again from the barge's draws.

func traceMain(_ ctx: TraceContext) {
    let trace = ctx.trace
    let perches = createBargeMeshDraws(Rng(ctx.seed + 401), load: "trash")
    let sets = [perches, Array(perches.prefix(2))]
    let flocks = [GullFlock(rng: Rng(ctx.run + 601), perches: sets[0]), GullFlock(rng: Rng(ctx.run + 602), perches: sets[1], count: 6)]
    for (f, p) in sets.enumerated() { trace.line(0, "P", f, p.count, p.flatMap { [$0.x, $0.y, $0.z] }) }
    let roots = ctx.roots
    func spanAt(_ step: Int) -> Double {
        let u = (Double(step) * 0.02).truncatingRemainder(dividingBy: 56)
        return -14 + abs(u - 28)
    }
    for step in 0..<ctx.steps {
        let c = spanAt(step)
        let lift: (Double) -> Double = { z in
            let d = max(0, abs(z - c) - 2)
            let t = min(1, max(0, (d - 1) / GullsK.LIFT_RAMP))
            return 1 - t * t * (3 - 2 * t)
        }
        let give = Double(step) >= Double(ctx.steps) / 4 && step % 2 == 0
        for f in flocks { f.update(ctx.dt, clear: step % 1800 >= 420, liftAt: give ? lift : nil) }
        if step % ctx.every != 0 { continue }
        for (n, f) in flocks.enumerated() {
            for (k, b) in f.birds.enumerated() {
                trace.line(step, "G", "\(n).\(k)", b.state, b.perch, b.timer, b.t, [b.from.x, b.from.y, b.from.z], b.a, b.spin, b.along,
                           b.across, b.cz, b.alt, b.phase, b.flap, [b.prev.x, b.prev.y, b.prev.z], b.yaw, f.moving())
            }
            f.pose(kit: ctx.kit, group: roots[n])
        }
        trace.nodes(step, ctx.kit, roots)
    }
}
