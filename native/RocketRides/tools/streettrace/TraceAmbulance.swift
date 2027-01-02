import Foundation
import simd

// game/ambulance.js traced, with the skaters: the Swift side of tools/streettrace/ambulance.mjs.
func traceMain(_ ctx: TraceContext) {
    let people = try! PeopleState.load(URL(fileURLWithPath: ctx.simPath).deletingLastPathComponent().appendingPathComponent("people.json"))
    let traffic = Traffic(net: ctx.net, rng: Rng(ctx.seed + 44), count: 12, truckChance: TRUCK_CHANCE, minTrucks: 1, classicChance: CLASSIC_CHANCE)
    let watch = TaxiWatch()
    let skaters = Skaters(Rng(ctx.run + 349), people.skatepark, watch: watch, ramps: true)
    let amb = Ambulance(kit: ctx.kit, data: AmbulanceData.load(ctx.street), rng: Rng(ctx.run + 617), traffic: traffic, skaters: skaters, watch: watch, soon: true)
    let state = amb.state, taxi = traffic.taxi, dt = ctx.dt
    func at(_ c: Car) -> String { c.state == "turn" ? c.turn!.id : c.lane.id }
    var hit = -1
    var wrecked: Car? = nil
    for step in 0..<ctx.steps {
        let away = state.delivered == 1 && state.patient != nil
        if away { placeCar(taxi, DIR.PX, 1, 0, 3) } else { placeCar(taxi, DIR.PX, 3, 4, 3) }
        taxi.v = 0; taxi.roadblock = .infinity
        if state.delivered == 1 && state.patient == nil && state.cooldown > 5 { state.cooldown = 5 }
        traffic.update(dt)
        watch.update(dt, taxi, 0)
        if hit < 0 && state.phase == "back" && state.t > 1.5 { hit = step }
        if hit >= 0 && step == hit { watch.set(x: state.x - 0.5, z: state.z, yaw: 0, vx: 11, vz: 0) }
        if let w = wrecked { traffic.retireGuest(w); wrecked = nil }
        if state.calls == 2 && state.phase == "out" && state.t > 1, let t = state.truck, !t.crashed { t.crashed = true; wrecked = t }
        skaters.update(dt)
        amb.update(dt)
        amb.pose()
        if step % ctx.every != 0 { continue }
        ctx.trace.line(step, "S", state.phase, state.t, state.cooldown, state.resting, state.fade, state.fading, state.doors, state.aboard, state.backIn,
                       state.leg, state.way.count, state.x, state.z, state.yaw, state.knock != nil, state.calls, state.pickups, state.delivered, state.knocked, amb.people.visible)
        if let t = state.truck { ctx.trace.line(step, "T", at(t), t.s, t.v, t.x, t.z, t.yaw, t.route.count, t.crashed) }
        func joints(_ tag: String, _ p: Person) {
            for (n, o) in [("chest", p.chest), ("legL", p.legL), ("legR", p.legR), ("shinL", p.shinL), ("shinR", p.shinR),
                           ("armL", p.armL), ("armR", p.armR), ("foreL", p.foreL), ("foreR", p.foreR)] {
                let w = p.jointWorld(o).position
                ctx.trace.line(step, "J", tag, n, [w.x, w.y, w.z])
            }
        }
        for c in amb.crew {
            ctx.trace.line(step, "C", c.n, c.root.visible, c.dodging, c.x, c.y, c.z, c.yaw, c.speed)
            if amb.people.visible && c.root.visible { joints("c\(c.n)", c.person) }
        }
        for (k, r) in skaters.riders.enumerated() {
            let h = T3Rig.world(r.holder).position
            ctx.trace.line(step, "R", k, r.mode, r.foot?.phase, r.away, r.cast, r.u, r.v, r.s, [h.x, h.y, h.z])
            joints("r\(k)", r.person)
        }
        if let g = amb.group { ctx.trace.nodes(step, ctx.kit, [g]) }
        if step % 60 == 0 { for (k, c) in traffic.cars.enumerated() { ctx.trace.line(step, "X", k, c.s, c.v, c.x, c.z) } }
    }
}
