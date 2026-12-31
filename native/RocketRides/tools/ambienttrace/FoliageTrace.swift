// deps: Game/Foliage.swift Game/Leaves.swift Game/TreeSway.swift
import Foundation

// tools/ambienttrace/foliage.mjs: the same scripted taxi (read from `foliage.in.json`) through
// Foliage.driveThroughFoliage, on the real `Car`.
func traceFoliage(_ t: TraceOut) {
    let net = try! RoadNet.load(URL(fileURLWithPath: "Data/sim.json"))
    cityNet = net
    let car = Car(d: DIR.PX, i: 0, j: 0, s: 0, lane: net.laneOutByGrid(DIR.PX, 0, 0)!, isTruck: false, colorIndex: 0, model: nil, phase: 0)
    car.isTaxi = true
    let foliage = Foliage(t.ambient)
    let treeSway = TreeSway()
    let leaves = Leaves(rng: Rng(TRACE_RUN + 337), crowns: [], plots: [], squall: nil, burstRng: Rng(TRACE_RUN + 383))
    var hits: [J] = []
    foliage.dust = { x, z, yaw, count, power in hits.append(.a([.s("dust"), .n(x), .n(z), .n(yaw), .i(count), .n(power)])) }
    foliage.kickShake = { hits.append(.a([.s("shake"), .n($0)])) }
    let steps = t.input()["steps"].list.map { $0.nums }
    for frame in 0..<(steps.count + 240) {
        let s = steps[min(frame, steps.count - 1)]
        car.x = s[0]; car.z = s[1]; car.yaw = s[2]; car.v = s[3]
        car.staged = s[4] == 1
        let active = s[5] == 1
        if frame >= steps.count { car.v = 0 }
        foliage.driveThroughFoliage(car: car, active: active, leaves: leaves, treeSway: treeSway)
        treeSway.update(1.0 / 60)
        leaves.update(1.0 / 60)
        if frame % 15 == 0 || frame == steps.count + 239 {
            let at = leaves.positions()
            let st = leaves.stats()
            t.emit(frame, state: .o([
                ("falling", .i(st.falling)), ("lying", .i(st.lying)), ("shed", .i(st.shed)), ("hits", .a(hits)),
                ("inside", .a(foliage.foliageHits.map { .i($0.inside ? 1 : 0) })),
                ("slots", .a(at.map { .i($0.slot) })), ("down", .a(at.map { .i($0.lying ? 1 : 0) })),
                ("at", .a(at.map { .nums([$0.x, $0.y, $0.z]) })),
                ("swayLive", .i(treeSway.live())), ("time", .n(treeSway.uTime)),
                ("sway", .a(treeSway.uSway.map { .nums([$0.x, $0.y, $0.z, $0.w]) })),
                ("dir", .a(treeSway.uSwayDir.map { .nums([$0.x, $0.y]) })),
            ]), buf: .o([("leaves", tracePool(leaves.set))]))
            hits = []
        }
    }
}
