import Foundation
import simd

// game/birds.js traced: the Swift side of tools/streettrace/birds.mjs (which says what the run is).

func traceMain(_ ctx: TraceContext) {
    typealias J = StreetJSON
    let t = ctx.trace
    let plan = BirdPlan.load(ctx.street)

    // `chooseRoosts` made again from the baked decks: the same roofs the game chose.
    let roosts = birdChooseRoosts(BirdDeck.load(ctx.street), Rng(ctx.seed + 155))
    for (k, a) in roosts.enumerated() {
        let keep = a.keep ?? []
        t.line(0, "R", k, a.x0, a.x1, a.z0, a.z1, a.y, a.inset, keep.count, keep.flatMap { [$0.x0, $0.x1, $0.z0, $0.z1] })
    }
    let areas = plan.parks + plan.roosts

    final class Box { var flocks: [Birds] = [] }
    let box = Box()
    for (n, offset) in [199, 211].enumerated() {
        box.flocks.append(Birds(kit: ctx.kit, index: n, rng: Rng(ctx.run + offset), plan: plan,
                                avoid: { state in box.flocks.filter { $0.state !== state }.map { $0.state.area } }))
    }
    let flocks = box.flocks
    let roots = ctx.roots
    let taxi = traceCar(ctx.net)
    let path = J.a(ctx.scenario["path"])
    var ops: [Int: [Int]] = [:]
    for o in J.a(ctx.scenario["ops"]) { ops[J.i(J.o(o)["step"]), default: []].append(J.i(J.o(o)["flock"])) }

    func dump(_ step: Int, _ pools: Bool) {
        for (n, f) in flocks.enumerated() {
            let s = f.state
            let area = areas.firstIndex { $0 === s.area } ?? -1
            t.line(step, "F", n, s.mode, area, s.fade, s.flights, s.landings, s.settled, s.stay, s.wait, s.alt,
                   s.standY, s.top, s.launch.x, s.launch.z, s.t, f.groupVisible, f.castShadow, s.fade)
            for (i, b) in f.birds.enumerated() {
                t.line(step, "B", "\(n).\(i)", b.x, b.y, b.z, b.yaw, b.roll, b.pitch, b.wobble, b.flap, b.sweep,
                       b.flapPhase, b.phase, b.walk, b.tx, b.tz, b.dwell, b.stepPhase, b.peck, b.moving, b.speed, b.vy, b.airT, b.delay, b.yawWant,
                       b.ex, b.ez, b.lx, b.lz, b.u, b.pathLen, b.down)
            }
        }
        t.nodes(step, ctx.kit, roots)
        if pools {
            var sets: [String: InstanceSet] = [:]
            for f in flocks { sets.merge(f.instances()) { a, _ in a } }
            t.pools(step, sets)
        }
    }

    dump(0, true)
    var counts = flocks.map { (up: $0.state.flights, down: $0.state.landings) }
    let every = ctx.every
    for step in 1...ctx.steps {
        for n in ops[step] ?? [] { flocks[n].takeOff() }
        var car: Car? = nil
        if let p = path[step - 1] as? [Any] {
            taxi.x = J.d(p[0]); taxi.z = J.d(p[1])
            car = taxi
        }
        for f in flocks { f.update(ctx.dt, car) }
        var event = false
        for (n, f) in flocks.enumerated() {
            if f.state.flights != counts[n].up {
                t.line(step, "E", n, "up", f.state.launch.x, f.state.launch.z)
                event = true
            }
            if f.state.landings != counts[n].down {
                let p = f.centre()
                t.line(step, "E", n, "down", p.x, p.z)
                event = true
            }
            counts[n] = (f.state.flights, f.state.landings)
        }
        if event || step % every == 0 { dump(step, event || step % (every * 5) == 0) }
    }
}
