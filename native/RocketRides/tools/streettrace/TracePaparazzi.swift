import Foundation
import simd

// game/paparazzi.js traced: the Swift side of tools/streettrace/paparazzi.mjs, line for line. The real
// traffic (24 vehicles); the wrecks are replayed from the scenario.

func traceMain(_ ctx: TraceContext) {
    typealias J = StreetJSON
    let trace = ctx.trace
    let traffic = Traffic(net: ctx.net, rng: Rng(ctx.seed + 44), count: 24, truckChance: TRUCK_CHANCE, minTrucks: 1, classicChance: CLASSIC_CHANCE)
    let taxi = traffic.taxi
    let pick = Rng(ctx.run + 900)
    let ride = ctx.scenario["ride"] as! [String: Any], frame = ctx.scenario["frame"] as! [String: Any]
    let rideEvery = J.i(ride["every"]), rideAboard = J.d(ride["aboard"]), loco = J.a(ride["loco"]).map { J.d($0) }
    let fx = J.d(frame["x"]), fz = J.d(frame["z"])
    let wrecks = Set(J.a(ctx.scenario["wrecks"]).map { J.i($0) })
    var events: [[Any?]] = []
    let paparazzi = Paparazzi(traffic: traffic, rng: Rng(ctx.run + 61),
                              seen: { x, z, margin in abs(x - taxi.x) < fx + margin && abs(z - taxi.z) < fz + margin },
                              onLost: { _ in events.append(["lost"]) })
    var shell: (car: Car, until: Int)? = nil
    var fare: Fare? = nil
    func arr(_ v: SIMD3<Double>) -> [Double] { [v.x, v.y, v.z] }
    func arr(_ v: SIMD4<Double>) -> [Double] { [v.x, v.y, v.z, v.w] }
    let spot = Spot(i: 0, j: 0)
    for step in 0..<ctx.steps {
        let t = (Double(step) / 60).truncatingRemainder(dividingBy: Double(rideEvery))
        if step % (rideEvery * 60) == 0 {
            fare = Fare(slot: FareSlot(index: 0), stage: "riding", target: spot, pickup: spot)
            fare!.special = .celeb
        }
        if taxi.route.isEmpty {
            let i = pick.int(0, GRID_I), j = pick.int(0, GRID_J)
            if let route = findRoute(planOrigin(taxi), (i: i, j: j)), !route.isEmpty { taxi.route = route; taxi.routeConsumed = false }
        }
        taxi.boost = (step / 60 / rideEvery) % 2 == 0 && t >= loco[0] && t < loco[1]
        if let s = shell, step == s.until { traffic.retireGuest(s.car); shell = nil }
        traffic.update(ctx.dt)
        if wrecks.contains(step), let car = paparazzi.cars().first {
            car.crashed = true
            let w = car.guestWreck?() as! GuestWreck
            shell = (car, step + 240)
            let q = w.quaternion
            events.append(["wreck", arr(w.position), 2 * (q.w * q.y + q.x * q.z), 1 - 2 * (q.x * q.x + q.y * q.y)])
        }
        paparazzi.update(ctx.dt, t < rideAboard ? fare : nil)
        for e in events { trace.line(step, "E", e[0], Array(e.dropFirst())) }
        events.removeAll()
        if step % ctx.every != 0 { continue }
        let s = paparazzi.state
        trace.line(step, "S", "state", s.fare != nil, s.behind, s.lost, s.shots, paparazzi.chasing(), paparazzi.cars().count)
        trace.line(step, "X", "taxi", taxi.x, taxi.z, taxi.v, taxi.yaw, taxi.route.count)
        for (n, r) in paparazzi.rigs.enumerated() where r.visible { trace.line(step, "R", n, arr(r.position), arr(r.quaternion)) }
        for (n, c) in paparazzi.cars().enumerated() {
            trace.line(step, "T", n, c.state == "turn" ? c.turn!.id : c.lane.id, c.s, c.v, c.x, c.z, c.chase, c.crashed, c.route.count, c.route.map { Double($0) })
        }
        for (n, f) in paparazzi.flashes.enumerated() where f.visible { trace.line(step, "F", n, arr(f.position), arr(f.quaternion), f.scale, f.level) }
        var sx = 0.0, sz = 0.0
        for c in traffic.cars { sx += c.x; sz += c.z }
        trace.line(step, "C", "traffic", traffic.cars.count, sx, sz)
    }
}
