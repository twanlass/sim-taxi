import Foundation
import simd

// game/robotaxi.js traced: the Swift side of tools/streettrace/robotaxi.mjs, line for line. The real
// traffic (24 vehicles) and the real fare board; the rams and the wrecks are replayed from the scenario.

func traceMain(_ ctx: TraceContext) {
    typealias J = StreetJSON
    let trace = ctx.trace
    try! FareCity.load(URL(fileURLWithPath: ctx.simPath).deletingLastPathComponent().appendingPathComponent("fares.json"))
    let traffic = Traffic(net: ctx.net, rng: Rng(ctx.seed + 44), count: 24, truckChance: TRUCK_CHANCE, minTrucks: 1, classicChance: CLASSIC_CHANCE)
    let shifts = J.a(ctx.scenario["shifts"]).map { J.i($0) }
    let shiftSeconds = J.d(ctx.scenario["shiftSeconds"]), offFrom = J.d(ctx.scenario["offFrom"])
    let hits = J.a(ctx.scenario["hits"]).map { v -> (Int, Int, String) in let a = J.a(v); return (J.i(a[0]), J.i(a[1]), J.s(a[2])) }

    var step = 0
    var at: Double { Double(step) / 60 }
    func shift() -> Int { shifts[min(shifts.count - 1, Int(at / shiftSeconds))] }
    var events: [[Any?]] = []
    var robotaxis: RoboTaxis! = nil
    var o = FareSystem.Options()
    o.rating = true
    o.race = { true }
    o.quest = { true }
    o.bankOpen = { false }
    o.clockHeld = { robotaxis?.claimOf($0) != nil }
    o.beatRng = Rng(ctx.run + 57)
    o.luggageRng = Rng(ctx.run + 58)
    let fares = FareSystem(Rng(ctx.run + 55), o)
    fares.setSteered(true)
    var r = RoboTaxis.Options()
    r.race = { true }
    r.fleetSize = { 2 }
    r.spawnGap = { 6 }
    r.shiftFleet = { shiftRobos(shift()) }
    r.offDuty = { at.truncatingRemainder(dividingBy: shiftSeconds) >= offFrom }
    r.onDelivered = { events.append(["delivered", $0.k]) }
    r.onSpark = { _, robo, big in events.append(["spark", robo.k, big]) }
    r.looks = [.arrow, .blade, .prism, .arrow]
    robotaxis = RoboTaxis(kit: ctx.kit, rng: Rng(ctx.run + 761), traffic: traffic, fares: fares, options: r)
    precondition(robotaxis.missing == 0, "a rig's parts were not found")
    fares.state.delivered = 1

    func linear(_ hex: String, _ level: Double) -> [Double] {
        let v = UInt32(hex.dropFirst(), radix: 16)!
        return [16, 8, 0].map { (s: UInt32) -> Double in
            let c = Double((v >> s) & 0xFF) / 255
            return (c < 0.04045 ? c * 0.0773993808 : pow(c * 0.9478672986 + 0.0521327014, 2.4)) * level
        }
    }
    var retire: Car? = nil
    var seen: [Fare] = [], tumbling: [Fare] = [], tumbleTo = 0
    while step < ctx.steps {
        if let c = retire { traffic.retireGuest(c); retire = nil }
        traffic.update(ctx.dt)
        for (when, k, kind) in hits where when == step {
            let robo = robotaxis.robos[k]
            guard let car = robo.car else { events.append(["no-car", k]); continue }
            if kind == "wreck" {
                car.crashed = true
                retire = car
                let w = car.guestWreck?() as! GuestWreck
                let p = w.position, q = (abs(w.quaternion.y) > abs(w.quaternion.w) ? w.quaternion.y : w.quaternion.w) < 0 ? -w.quaternion : w.quaternion
                events.append(["wreck", k, [p.x, p.y, p.z], [q.x, q.y, q.z, q.w], robo.shellVisible])
            } else {
                let phase = robo.phase
                tumbling = robo.rides.map { $0.fare }
                tumbleTo = step + 200
                events.append(["ram", k, phase, nil])
                let n = events.count - 1
                let down = robotaxis.disable(car)
                // The web's literal is built after `disable` has run, with its spark already pushed.
                events.remove(at: n)
                events.append(["ram", k, phase, down])
            }
        }
        robotaxis.update(ctx.dt)
        for e in fares.update(ctx.dt, traffic.taxi) { events.append(["fare-\(e.type)", e.fare?.slot.index]) }
        fares.state.strikes = 0
        for f in fares.state.fares where !seen.contains(where: { $0 === f }) {
            seen.append(f)
            if seen.count % 3 == 0 { f.special = .group; f.party = 2 + f.slot.index % 2; f.slot.party.show(f.party - 1, 1, 1) }
        }
        for e in events { trace.line(step, "E", e[0], Array(e.dropFirst())) }
        events.removeAll()
        if step % ctx.every != 0 { step += 1; continue }
        let s = robotaxis.state
        trace.line(step, "S", shift(), s.stolen, s.delivered, s.spilled, s.clock, fares.state.fares.count, fares.state.strikes, fares.state.gameOver)
        for robo in robotaxis.robos {
            trace.line(step, "R", robo.k, robo.phase, robo.t, robo.wait, robo.fade, robo.down, robo.lurch, robo.target?.slot.index, robo.rides.count,
                       robo.shellVisible, robo.pieVisible, linear(robo.glowHex, robo.glowLevel), linear(robo.bandHex, robo.bandLevel), robo.fade)
            if let c = robo.car {
                trace.line(step, "T", robo.k, c.state == "turn" ? c.turn!.id : c.lane.id, c.s, c.v, c.x, c.z, c.yaw, c.roadblock, c.roboPace, c.roboDwell, c.roboZip, c.len,
                           c.route.count, c.route.map { Double($0) })
            }
        }
        for (n, f) in fares.state.fares.enumerated() {
            let p = f.slot.passenger.standing!.position
            trace.line(step, "F", n, f.slot.index, f.stage, f.pickup.i, f.pickup.j, f.dropoff!.i, f.dropoff!.j, f.timeLeft, f.limit, f.spilled, f.party, [p.x, p.y, p.z])
        }
        for robo in robotaxis.robos {
            for (n, ride) in robo.rides.enumerated() { trace.line(step, "A", robo.k, n, ride.fare.slot.index, ride.aboard, ride.fare.party) }
        }
        if step < tumbleTo { for (n, f) in tumbling.enumerated() {
            let g = f.slot.passenger.standing!, q = g.quaternion.w < 0 ? -g.quaternion : g.quaternion   // either sign is the same turn
            trace.line(step, "P", n, [g.position.x, g.position.y, g.position.z],
                       [q.x, q.y, q.z, q.w], [g.scale, g.height, g.depth])
        } }
        var sx = 0.0, sz = 0.0
        for c in traffic.cars { sx += c.x; sz += c.z }
        trace.line(step, "C", "traffic", traffic.cars.count, sx, sz)
        trace.nodes(step, ctx.kit, ctx.roots)
        step += 1
    }
}
