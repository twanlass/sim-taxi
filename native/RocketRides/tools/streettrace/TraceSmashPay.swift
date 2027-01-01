import Foundation
import simd

// What a smash pays, traced: the Swift side of tools/streettrace/smashpay.mjs. The game's own glue
// (Game/SmashPay.swift) wired to the real Roadwork, StreetProps, ComboMeter, Boost (bottomless, as
// Game.tick pins it) and Timers, with ShellWire's `landCombo` copied (it needs the whole Game). The
// taxi, the board's flags, the drop-offs and the flatbed's and box spill's events are replayed from
// the scenario, as the web script set them.

/// Data/world.json's `streetProps` (Game/WorldState.swift reads the same, with the rest of the file).
private struct WorldProps: Decodable {
    struct Props: Decodable { let plan: [StreetPropPlan]; let halves: [String: StreetPropHalf] }
    let streetProps: Props
}

func traceMain(_ ctx: TraceContext) {
    typealias J = StreetJSON
    let trace = ctx.trace
    let net = ctx.net
    var step = 0
    let edges = try! RoadworkEdge.load(URL(fileURLWithPath: ctx.simPath))
    let worldURL = URL(fileURLWithPath: ctx.simPath).deletingLastPathComponent().appendingPathComponent("world.json")
    let world = try! JSONDecoder().decode(WorldProps.self, from: Data(contentsOf: worldURL))

    // The web side's one fixed camera: ndc(p) = PV * p.
    let pv = J.a(ctx.scenario["pv"]).map { J.d($0) }
    let project: (SIMD3<Double>) -> SIMD3<Double> = { p in
        let w = pv[3] * p.x + pv[7] * p.y + pv[11] * p.z + pv[15]
        return SIMD3((pv[0] * p.x + pv[4] * p.y + pv[8] * p.z + pv[12]) / w,
                     (pv[1] * p.x + pv[5] * p.y + pv[9] * p.z + pv[13]) / w,
                     (pv[2] * p.x + pv[6] * p.y + pv[10] * p.z + pv[14]) / w)
    }
    let roadwork = Roadwork(rng: Rng(ctx.run + 177), kit: nil, net: net, edges: edges, keepClear: [], project: project)
    let streetProps = StreetProps(plan: world.streetProps.plan, halves: world.streetProps.halves, rng: Rng(ctx.run + 212))
    let dust: (Double, Double, Double, Int, Double) -> Void = { x, z, yaw, count, power in
        trace.line(step, "D", "dust", x, z, yaw, count, power)
    }
    streetProps.dust = dust
    streetProps.dustCloud = { x, z, yaw, count, power, _, _ in dust(x, z, yaw, count, power) }
    let combo = ComboMeter(scope: "meter")
    let boost = Boost()
    let timers = Timers()
    var onJob = true
    var gameOver = false
    var money = 0.0, delivered = 0
    let taxi = traceCar(net)

    // ShellWire.landCombo (main.js L5946): only on a job; what added something is said off the roof.
    func landCombo(_ key: String) {
        guard onJob else { return }
        if let l = combo.land(key), l.added > 0 {
            trace.line(step, "C", key, l.label, l.mult, l.added, "\(l.label) \(formatMult(l.mult))")
        }
    }
    let pay = SmashPay(hooks: SmashPay.Hooks(
        gameOver: { gameOver },
        elapsed: { Double(step) * ctx.dt },
        landCombo: { landCombo($0) },
        flyEnergy: { amount in
            trace.line(step, "F", "stuntman", amount)
            timers.setTimeout({ trace.line(step, "A", "stuntman", amount); boost.topUp(amount) }, 0)
        },
        kickShake: { trace.line(step, "K", "shake", $0) },
        dust: dust,
        taxiYaw: { taxi.yaw }))
    roadwork.onSmash { pay.roadworkSmash($0) }
    streetProps.onSmash.append { kind, _, _ in pay.propSmash(kind: kind) }

    var events: [[Any?]] = []
    roadwork.onSmash { e in events.append(["smash", e.x, e.z, e.v, e.exit]) }
    roadwork.onPlaced { e in events.append(["placed", e.edge.id]) }
    streetProps.onSmash.append { kind, x, z in events.append(["prop", kind, x, z]) }

    var drops: [Int: Double] = [:]
    for d in J.a(ctx.scenario["drops"]) { let a = J.a(d); drops[J.i(a[0])] = J.d(a[1]) }
    let path = J.a(ctx.scenario["path"])
    for s in 0..<ctx.steps {
        step = s
        timers.advance(to: Double(s + 1) * ctx.dt * 1000)
        let entry = path[s] as! [String: Any]
        if (entry["reset"] as? Bool) == true { roadwork.reset(); events.append(["reset"]) }
        let t = J.a(entry["t"])
        taxi.x = J.d(t[0]); taxi.z = J.d(t[1]); taxi.yaw = J.d(t[2]); taxi.v = J.d(t[3]); taxi.s = J.d(t[4])
        if let id = t[5] as? String { taxi.lane = net.laneById[id]! }
        onJob = (entry["job"] as? Bool) ?? true
        gameOver = (entry["over"] as? Bool) ?? false
        // game/fares.js L2614-2617: the drop-off pays at the meter's verdict, which empties it.
        if let price = drops[s] {
            let verdict = combo.judge()
            let value = jsRound(price * verdict.mult)
            money += value
            delivered += 1
            trace.line(s, "$", "dropoff", price, verdict.mult, verdict.runs.count, value, money)
        }

        streetProps.update(ctx.dt, StreetPropsTaxi(x: taxi.x, z: taxi.z, yaw: taxi.yaw, v: taxi.v, free: true,
                                                   crashed: false, staged: false, passOffset: 0))
        boost.update(ctx.dt)
        boost.state.fuel = BOOST_DURATION
        roadwork.update(ctx.dt, taxi, [], [])
        for f in J.a(entry["fired"]) {
            let a = J.a(f)
            let kind = a[0] as! String
            let o = a[1] as! [String: Any]
            let x = J.d(o["x"]), z = J.d(o["z"])
            let yaw: Double? = o["yaw"].map { J.d($0) }, v: Double? = o["v"].map { J.d($0) }
            let byTaxi = o["byTaxi"] as? Bool
            trace.line(s, "E", kind, x, z, yaw, v, byTaxi)
            switch kind {
            case "flatbedSmash": pay.flatbedSmash(FlatbedSmash(x: x, z: z, yaw: yaw!, v: 0, byTaxi: byTaxi!))
            case "flatbedLand": pay.flatbedLand(FlatbedLand(x: x, z: z, v: v!))
            case "boxLand": pay.boxLand(BoxSpill.LandEvent(x: x, z: z, v: v!))
            case "boxPunt": pay.boxPunt(BoxSpill.PuntEvent(x: x, z: z, yaw: yaw!, v: 0, byTaxi: byTaxi!))
            default: fatalError("unknown event \(kind)")
            }
        }
        for e in events { trace.line(s, "E", e[0], Array(e.dropFirst())) }
        events.removeAll()
        if s % ctx.every != 0 { continue }
        let rs = roadwork.state
        trace.line(s, "S", "state", combo.state.mult, combo.state.landed, combo.state.best, boost.state.fuel, boost.state.pending,
                   boost.state.mode, money, delivered, onJob, gameOver, rs.phase, rs.smashed, streetProps.props.map { $0.state } as [Any?])
    }
}
