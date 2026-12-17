import Foundation
import simd

// Scenarios for tools/storytrace/race.mjs (game/race.js + game/hydraulics.js): the same world, the
// same glue and the same lines. A line changed there needs changing here.
//
// The world is the traffic trace's: the seeded layout (Data/sim.json), 24 cars, the taxi on rails.
// The sightline field is the buildings alone (Data/story.json `race.field`, baked by
// tools/storystate.mjs from what race.mjs builds headless). The harness's own choices draw from
// Rng(run + 1000).

private let RT_DT = 1.0 / 60
private let RT_ASK_AFTER = 45
private let RT_ANSWER_AFTER = 60
private let RT_STAGE_AFTER = 36
private let RT_LOOK_AFTER = 50
private let RT_COUNT_AFTER = 170
private let RT_ARRIVAL_AFTER = 6
private let RT_LOCO_AFTER = 10
private let RT_TAIL = 180

private struct RaceData {
    let racerGlow: String, waypoint: String
}

/// Data/sim.json and Data/story.json `race`: the network and the buildings' sightline field.
private func raceWorld(_ ctx: TraceCtx) -> (RaceData, Traffic) {
    let net = try! RoadNet.load(ctx.data.appendingPathComponent("sim.json"))
    cityNet = net
    let story = try! JSONSerialization.jsonObject(with: Data(contentsOf: ctx.data.appendingPathComponent("story.json"))) as! [String: Any]
    let r = story["race"] as! [String: Any]
    let f = r["field"] as! [String: Any]
    let d = { (x: Any?) -> Double in (x as! NSNumber).doubleValue }
    let raw = Data(base64Encoded: f["heights"] as! String)!
    let heights = raw.withUnsafeBytes { Array($0.bindMemory(to: Float.self)) }
    Sightline.setHeightField(SightField(x0: d(f["x0"]), z0: d(f["z0"]), nx: f["nx"] as! Int, nz: f["nz"] as! Int, cell: d(f["cell"]), heights: heights))
    Sightline.CEILING = d(r["ceiling"])
    setClosedLanes([], "race")
    // With the rig, so the pools hold this frame's matrices for the ghost outlines to read back.
    let traffic = Traffic(net: net, rng: Rng(Int(ctx.run) + 44), count: 24, maxCars: 24, truckChance: TRUCK_CHANCE, minTrucks: 1,
                          classicChance: CLASSIC_CHANCE, rig: try! Rig.load(ctx.data.appendingPathComponent("sim.json")))
    return (RaceData(racerGlow: r["racerGlow"] as! String, waypoint: r["waypoint"] as! String), traffic)
}

/// The harness's state (race.mjs `ctl`).
private final class RaceCtl {
    var frame = 0
    var delivered = 0, deliveredEvery = 120
    var locoHeld = false, boost = false, brakeUntil = -1
    var blocked = false, interrupted = false, carrying = false, gameOver = false, went = false
    var asks = 0
    var stopAt: Int? = nil
    var did: [String] = []
    var reset = false, flicked = false
    var actions: [(at: Int, name: String, fn: () -> Void)] = []
    func at(_ after: Int, _ name: String, _ fn: @escaping () -> Void) { actions.append((frame + after, name, fn)) }
}

private struct RaceScript {
    var bass: (Int) -> Double
    var answer: (Int) -> String
    var loco: String?
    var boost: Bool
    var hold: Int? = nil
    var on: ((String, RaceDetail, RaceCtl, Race, Traffic) -> Void)? = nil
    var done: (RaceCtl, Race) -> Bool
}

private func rtPose(_ p: SIMD3<Double>, _ q: SIMD4<Double>, _ s: SIMD3<Double>, _ v: Bool) -> J {
    .o([("p", J.v3(p)), ("q", J.v4(q)), ("s", J.v3(s)), ("v", .b(v))])
}
private func rtGrid(_ t: GridTarget?) -> J { t == nil ? .null : .a([J.num(t!.i), J.num(t!.j)]) }
private func rtOpt(_ x: Bool?) -> J { x == nil ? .null : .b(x!) }

private func racePlay(_ ctx: TraceCtx, _ script: RaceScript) {
    let (data, traffic) = raceWorld(ctx)
    let taxi = traffic.taxi
    let arng = Rng(Int(ctx.run) + 1000)
    let ctl = RaceCtl()
    var events: [J] = []
    var race: Race! = nil

    let routeTo = { (target: GridTarget) -> Bool in
        guard let route = findRoute(planOrigin(taxi), (target.i, target.j)) else { return false }
        taxi.route = route
        taxi.routeConsumed = false
        taxi.pendingTarget = target
        taxi.parked = false
        return true
    }
    func carIndex(_ car: Car?) -> J {
        guard let car else { return .null }
        return J.num(traffic.cars.firstIndex { $0 === car } ?? -1)
    }
    func who(_ car: Car?) -> J {
        guard let car else { return .null }
        if car === taxi { return .s("taxi") }
        if car === race.state.car { return .s("rival") }
        return carIndex(car)
    }
    // The keys each event's detail carries on the web (race.js's `onEvent` calls).
    func detailOf(_ type: String, _ d: RaceDetail) -> [(String, J)] {
        switch type {
        case "available": return [("car", who(d.car)), ("near", .b(d.near!))]
        case "asked": return [("car", who(d.car)), ("win", J.num(d.win)), ("lose", J.num(d.lose))]
        case "staged": return [("car", who(d.car)), ("x", J.num(d.x)), ("z", J.num(d.z))]
        case "lined-up": return [("car", who(d.car)), ("finish", rtGrid(d.finish)), ("x", J.num(d.x)), ("z", J.num(d.z))]
        case "count": return [("n", J.num(d.n!))]
        case "rounded": return [("car", who(d.car)), ("home", rtGrid(d.home))]
        case "home", "arrival-cut": return [("car", who(d.car)), ("winner", J.str(d.winner))]
        case "arrival": return [("car", who(d.car)), ("loser", who(d.loser)), ("winner", who(d.winnerCar))]
        case "decided": return [("car", who(d.car)), ("winner", J.str(d.winner)), ("loser", who(d.loser))]
        case "won", "lost", "void": return [("car", who(d.car)), ("finish", rtGrid(d.finish))]
        default: return [("car", who(d.car))]
        }
    }

    // main.js's glue round the race (race.mjs): the ghost outlines, the rival's band, the racer's
    // plume, the rubber and the smoke, with the pools they write to recorded.
    let ambientData = try! AmbientData(ctx.data.appendingPathComponent("ambient.json"))
    let carGhosts = CarGhosts(wheelsPerCar: traffic.frontCount, truckWheelsPerCar: traffic.truckFrontCount)
    let racerFlame = LocoFlame(palette: ambientData, back: CAR_LEN / 2 + 0.05, name: "racer-flame")
    let rivalLine = RouteLine()
    rivalLine.setColor("#7B3CFF")
    rivalLine.setOpacity(0.22)
    let rubber = StreetRubber()
    var laid: [J] = [], puffs: [J] = [], rears: [J] = []
    rubber.skid = { x, z, yaw in laid.append(J.nums([x, z, yaw])) }
    rubber.puff = { x, z, yaw, scale, spread in puffs.append(J.nums([x, z, yaw, scale, spread])) }
    rubber.rearRubber = { car in rears.append(J.nums([car.x, car.z, car.yaw])) }
    // geometry/taxi.js TAXI_REAR_AXLE_BACK / TAXI_REAR_TRACK: the rear anchor under TAXI_SCALE.
    rubber.rearAxleBack = -COP_REAR.x * TAXI_SCALE
    rubber.rearTrack = COP_REAR.z * TAXI_SCALE
    var rivalRimOpacity = 0.85
    let noCar: LocoFlameCar = { var c = LocoFlameCar(); c.crashed = true; return c }()

    race = Race(
        rng: Rng(Int(ctx.run) + 743), traffic: traffic, routeTo: routeTo,
        blocked: { ctl.blocked }, interrupted: { ctl.interrupted }, canStart: { !ctl.carrying },
        seen: { car, keep in hypot(car.x - taxi.x, car.z - taxi.z) < (keep ? 34 : 30) },
        delivered: { ctl.delivered },
        onEvent: { type, detail in
            events.append(.o([("type", .s(type))] + detailOf(type, detail)))
            if type == "available" {
                ctl.at(RT_ASK_AFTER, "ask") { if race.offering() && !race.state.asked { race.ask() } }
            } else if type == "asked" {
                ctl.asks += 1
                let answer = script.answer(ctl.asks)
                ctl.at(RT_ANSWER_AFTER, answer) { if answer == "accept" { race.accept() } else { race.decline() } }
            } else if type == "accepted" {
                ctl.at(RT_STAGE_AFTER, "stage") { if race.state.phase == "cut" { race.stage() } }
            } else if type == "lined-up" {
                ctl.at(RT_LOOK_AFTER, "revealFinish") { race.revealFinish() }
                ctl.at(RT_COUNT_AFTER, "countIn") { race.countIn() }
            } else if type == "count" {
                if (script.loco == "rocket" && detail.n == RaceK.ROCKET_COUNT) || (script.loco == "fishtail" && detail.n == RaceK.EARLY_COUNT) {
                    ctl.at(RT_LOCO_AFTER, "loco") { ctl.locoHeld = true }
                }
            } else if type == "go" {
                ctl.went = true
                ctl.boost = script.boost
                if !script.boost { ctl.at(20, "release") { ctl.locoHeld = false } }
                if let hold = script.hold { ctl.brakeUntil = ctl.frame + hold }
            } else if type == "home" {
                ctl.boost = false
                ctl.locoHeld = false
            } else if type == "arrival-cut" {
                ctl.at(RT_ARRIVAL_AFTER, "stageArrival") { race.stageArrival() }
            }
            if type == "skid" { rubber.raceSkid = detail.car } else if type == "decided" || type == "void" { rubber.raceSkid = nil }
            script.on?(type, detail, ctl, race, traffic)
        },
        soon: false, bass: { script.bass(ctl.frame) }, hydraulics: true, readyGate: false, lateReveal: true, snapCut: true,
        firstDue: nil, loco: { ctl.locoHeld }, rocketStart: true, fishtail: true, midFlag: false,
        racerGlow: data.racerGlow, waypoint: data.waypoint)

    // geometry/wheels.js `wheelAnchors(CAR_LEN, CAR_W)`, the front pair (sx > 0): WHEEL_PROUD 0.11, WHEEL_W 0.52.
    let frontWheels = [-1.0, 1.0].map { sz in SIMD3<Double>(CAR_LEN * 0.3, WHEEL_R, sz * (CAR_W / 2 + 0.11 - 0.52 / 2)) }
    let one = SIMD3<Double>(1, 1, 1)
    let none = SIMD4<Double>(0, 0, 0, 1)

    func carOf(_ c: Car?) -> J {
        guard let c else { return .null }
        let a: [(String, J)] = [
            ("index", carIndex(c)), ("at", .s(c.state == "turn" ? c.turn!.id : c.lane.id)), ("state", .s(c.state)),
            ("x", J.num(c.x)), ("z", J.num(c.z)), ("yaw", J.num(c.yaw)), ("v", J.num(c.v)), ("s", J.num(c.s)), ("u", J.num(c.turnT)),
            ("d", J.num(c.d)), ("i", J.num(c.i)), ("j", J.num(c.j)), ("dOut", J.num(c.dOut)), ("travelled", J.num(c.travelled)),
            ("route", J.ints(c.route)), ("routeConsumed", .b(c.routeConsumed)), ("target", rtGrid(c.pendingTarget)),
            ("parked", .b(c.parked)), ("braking", .b(c.braking)), ("boost", .b(c.boost)), ("crashed", .b(c.crashed)),
        ]
        let b: [(String, J)] = [
            ("staged", .b(c.staged)), ("guest", .b(c.guest)), ("racer", .b(c.racer)), ("chase", J.num(c.chase)),
            ("roadblock", J.num(c.roadblock)), ("holdsLine", .b(c.holdsLine)), ("dragStart", .b(c.dragStart)),
            ("racePass", .b(c.racePass)), ("parkedOut", .b(c.parkedOut)), ("pass", J.num(c.pass)), ("passing", .b(c.passing)),
            ("passTarget", who(c.passTarget)), ("passFrom", J.num(c.passFrom)), ("wheelAngle", J.num(c.wheelAngle)),
            ("pitch", J.num(c.pitch)), ("cornerRoll", J.num(c.cornerRoll)), ("fishtail", c.fishtail == nil ? .null : J.num(c.fishtail!.t)),
            ("brakeLevel", J.num(c.brakeLevel)),
        ]
        return .o(a + b)
    }
    func stateOf(_ s: RaceState) -> J {
        var arrival: J = .null
        if let a = s.arrival {
            arrival = .o([("lane", .s(a.lane.id)), ("stopS", J.num(a.stopS)), ("goal", rtGrid(a.goal)), ("braking", .b(a.braking))])
        }
        let a: [(String, J)] = [
            ("phase", .s(s.phase)), ("phaseT", J.num(s.phaseT)), ("t", J.num(s.t)), ("cooldown", J.num(s.cooldown)), ("dueAt", J.num(s.dueAt)),
            ("car", carIndex(s.car)), ("startLanes", s.startLanes == nil ? .null : .a(s.startLanes!.map { .s($0) })),
            ("finish", rtGrid(s.finish)), ("exit", rtGrid(s.exit)), ("fade", J.num(s.fade)), ("fading", J.num(s.fading)), ("count", J.num(s.count)),
            ("locoWas", .b(s.locoWas)), ("rocketArmed", .b(s.rocketArmed)), ("rocketStarts", J.num(s.rocketStarts)), ("early", .b(s.early)),
            ("fishtails", J.num(s.fishtails)), ("offers", J.num(s.offers)), ("asked", .b(s.asked)), ("available", .b(s.available)),
        ]
        let b: [(String, J)] = [
            ("rest", J.num(s.rest)), ("races", J.num(s.races)), ("wins", J.num(s.wins)), ("losses", J.num(s.losses)), ("voids", J.num(s.voids)),
            ("lastResult", J.str(s.lastResult)), ("taxiTime", J.num(s.taxiTime)), ("rivalTime", J.num(s.rivalTime)),
            ("home", rtGrid(s.home)), ("taxiBack", .b(s.taxiBack)), ("rivalBack", .b(s.rivalBack)), ("winner", J.str(s.winner)),
            ("step", J.str(s.step)), ("stepT", J.num(s.stepT)), ("arrival", arrival), ("brakeTaxi", .b(s.brakeTaxi)),
            ("shared", s.shared == nil ? .null : .a(s.shared!.map { .s($0) })), ("finishShown", rtOpt(s.finishShown)),
            ("nagged", rtOpt(s.nagged)), ("homeDir", s.homeDir == nil ? .null : J.num(s.homeDir!)),
        ]
        return .o(a + b)
    }
    func meshOf() -> J {
        let rv = race.rival
        let ring = race.finishRing
        let flagQ = raceQuatXYZ(0, Double.pi / 4, 0)
        let ringJ: J = .o([("p", J.v3(ring.position)), ("s", J.nums([ring.scale, ring.scale, ring.scale])), ("v", .b(ring.visible)),
                           ("dotV", .b(ring.dotVisible)), ("dotS", J.num(ring.dotScale)), ("dotO", J.num(ring.dotOpacity))])
        let glow: J = .o([("s", J.nums([rv.glowScale, 1, rv.glowScale])), ("opacity", J.num(rv.glowOpacity)), ("color", J.v3(rv.glowColor))])
        let wheels: J = .a(frontWheels.map { rtPose($0, raceQuatXYZ(0, rv.wheelAngle, 0), one, true) })
        return .o([
            ("group", rtPose(rv.position, rv.quaternion, one, true)), ("shell", .b(rv.shellVisible)),
            ("lift", rtPose(rv.liftPosition, raceQuatXYZ(0, 0, rv.liftHop), one, true)),
            ("rig", rtPose(SIMD3(0, rv.rigLift, 0), raceQuatXYZ(rv.rigRoll, 0, rv.rigPitch), one, true)),
            ("wheels", wheels), ("glow", glow),
            ("fade", J.nums([rv.fadersOpacity, rv.fadersOpacity, rv.fadersOpacity])),
            ("offer", rtPose(race.offerPosition, none, one, race.offerVisible)),
            ("ring", ringJ),
            ("flag", rtPose(race.flagPosition, flagQ, SIMD3(repeating: RaceK.FINISH_FLAG_SCALE), race.flagVisible)),
            ("cloth", rtPose(SIMD3(0.12 / 2, 1.2, 0), raceQuatXYZ(0, race.clothYaw, 0), one, true)),
        ])
    }
    func glue() -> J {
        let g = carGhosts.state
        let pools = carGhosts.instances().sorted { $0.key < $1.key }.map { ($0.key, J.instances($0.value)) }
        let alpha = carGhosts.skinAlpha[ObjectIdentifier(race.rivalRoot)] ?? 0
        let f = racerFlame.state
        let line: J
        if rivalLine.visible {
            let u = rivalLine.u
            line = .o([("u", J.nums([u.length, u.headGap, u.fadeHead, u.fadeTail, u.time, u.reveal, u.stop, u.opacity])),
                       ("color", J.f32([Double(u.color.x), Double(u.color.y), Double(u.color.z)])),
                       ("p", J.f32(rivalLine.geometry.positions))])
        } else { line = .null }
        let out: J = .o([
            ("ghosts", .o([
                ("state", J.nums([g.strength, Double(g.active), Double(g.cars), Double(g.trucks), Double(g.skins)])),
                ("pools", .o(pools)),
                ("rival", .o([("v", .b(alpha > 0.002)), ("o", J.num(rivalRimOpacity))])),
            ])),
            ("flame", .o([
                ("state", .o([("heat", J.num(f.heat)), ("frame", J.num(f.frame)), ("split", J.num(f.split)), ("size", J.num(f.size)), ("tier", J.num(f.tier))])),
                ("group", rtPose(racerFlame.groupPosition, racerFlame.groupQuaternion, racerFlame.groupScale, racerFlame.groupVisible)),
                ("frames", .a(racerFlame.frameVisible.map { .b($0) })),
                ("opacity", J.num(racerFlame.opacity)),
            ])),
            ("line", line),
            ("laid", .a(laid)), ("puffs", .a(puffs)), ("rears", .a(rears)), ("jolt", J.nums([taxi.joltPitch, taxi.joltRoll])),
        ])
        laid = []; puffs = []; rears = []
        return out
    }
    func snapshot() -> J {
        let at = race.rivalAt()
        let api: J = .o([
            ("holdsBoard", .b(race.holdsBoard())), ("brakesTaxi", .b(race.brakesTaxi())), ("busy", .b(race.busy())), ("active", .b(race.active())),
            ("locked", .b(race.locked())), ("offering", .b(race.offering())), ("revealing", .b(race.revealing())),
            ("burningOut", .b(race.burningOut())), ("pickables", J.num(race.pickables() ? 1 : 0)),
            ("rivalAt", at == nil ? .null : .a([J.num(at!.x), J.num(at!.z)])),
        ])
        var sum = 0.0
        for c in traffic.cars { sum = sum + c.x + c.z + c.v }
        return .o([
            ("frame", J.num(ctl.frame)), ("events", .a(events)), ("did", .a(ctl.did.map { .s($0) })),
            ("state", stateOf(race.state)), ("api", api), ("rival", carOf(race.state.car)), ("taxi", carOf(taxi)),
            ("cars", J.num(traffic.cars.count)), ("carsSum", J.num(sum)), ("mesh", meshOf()), ("glue", glue()),
        ])
    }

    let MAX = 60 * 400
    ctl.frame = 0
    while ctl.frame < MAX {
        let frame = ctl.frame
        events = []
        ctl.did = []
        var k = 0
        while k < ctl.actions.count {
            if ctl.actions[k].at <= frame {
                let a = ctl.actions.remove(at: k)
                ctl.did.append(a.name)
                a.fn()
            } else { k += 1 }
        }
        ctl.delivered = frame / ctl.deliveredEvery
        let frozen = race.offering() && race.state.asked
        if !frozen {
            let phase = race.state.phase
            if (phase == "waiting" || phase == "offer" || phase == "leaving") && !ctl.gameOver && taxi.route.isEmpty && !taxi.crashed {
                let i = arng.int(1, GRID_I - 1)
                let j = arng.int(1, GRID_J - 1)
                _ = routeTo(GridTarget(i: i, j: j))
            }
            taxi.boost = ctl.boost && phase == "racing"
            taxi.braking = frame < ctl.brakeUntil || race.brakesTaxi()
            traffic.update(RT_DT)
            carGhosts.update(RT_DT, traffic)
            // The rim's opacity is left where it was last set while the outline is off (`ghost.set`).
            if let a = carGhosts.skinAlpha[ObjectIdentifier(race.rivalRoot)], a > 0.002 { rivalRimOpacity = a }
            if ctl.gameOver { race.abandon() }
            race.update(RT_DT)
            if race.state.phase == "racing", let rival = race.state.car, !ctl.gameOver {
                rivalLine.update(pendingTarget: rival.pendingTarget.map { Spot(i: $0.i, j: $0.j) }, path: routePath(rival, rival.route), RT_DT)
            } else {
                rivalLine.hide()
            }
            let racer = race.state.car
            racerFlame.update(RT_DT, racer.map { LocoFlameCar($0) } ?? noCar, racer.map { $0.racer && $0.v > 12.75 } ?? false)
            rubber.raceRubber()
            rubber.raceBurnout(RT_DT, taxi, race.burningOut() && !ctl.gameOver)
        }
        if ctl.stopAt == nil && script.done(ctl, race) { ctl.stopAt = frame + RT_TAIL }
        if frame % ctx.every == 0 || !events.isEmpty || !ctl.did.isEmpty { ctx.emit(snapshot()) }
        if let stop = ctl.stopAt, frame >= stop { break }
        ctl.frame += 1
    }
}

private func raceBeat(_ frame: Int) -> Double { frame % 30 < 4 ? 0.9 : 0.1 }
private func raceSilent(_ frame: Int) -> Double { 0 }
private func raceIdleAgain(_ n: Int) -> (RaceCtl, Race) -> Bool { { _, race in race.state.phase == "waiting" && race.state.offers >= n } }

/// hydraulics.js driven directly (race.mjs 'hydraulics'): every kick, the rest poses, the hop and
/// its rebound, the stroke's ends, a long frame's substeps, a kick it does not know, reset.
private let HYD_PLAN: [(Int, String, [Double])] = [
    (5, "hop", []), (6, "hop", []), (70, "pump", []), (90, "bigPump", []), (92, "bigPump", []), (94, "bigPump", []),
    (140, "nose", []), (150, "tail", []), (160, "left", []), (170, "right", []), (175, "left", []),
    (200, "rest", [Hydraulics.LIFT_MIN, -0.08]), (205, "tail", []), (260, "rest", [-0.5, 0.3, -0.3]),
    (300, "rest", [0.6, -0.4, 0.4]), (302, "pump", []), (340, "rest", []), (345, "hop", []), (360, "hop", []),
    (400, "nope", []), (420, "reset", []), (425, "hop", []), (430, "long", [1.0 / 15]), (431, "long", [0.2]),
    (432, "long", [0.001]),
]
private func hydraulicsScenario(_ ctx: TraceCtx) {
    let hyd = Hydraulics()
    for frame in 0..<520 {
        var did: [J] = []
        var dt = 1.0 / 60
        for (at, name, a) in HYD_PLAN where at == frame {
            did.append(.s(name))
            switch name {
            case "rest":
                if a.isEmpty { hyd.setRest() } else if a.count == 2 { hyd.setRest(a[0], a[1]) } else { hyd.setRest(a[0], a[1], a[2]) }
            case "reset": hyd.reset()
            case "long": dt = a[0]
            default: hyd.kick(name)
            }
        }
        hyd.update(dt)
        let s = hyd.state
        if frame % ctx.every == 0 || !did.isEmpty || (s.hop > 0 && frame % 2 == 0) {
            ctx.emit([("frame", J.num(frame)), ("did", .a(did)),
                      ("s", J.nums([s.lift, s.pitch, s.roll, s.hop, s.vLift, s.vPitch, s.vRoll, s.vHop])),
                      ("rest", J.nums([s.rest.lift, s.rest.pitch, s.rest.roll])), ("busy", .b(hyd.busy()))])
        }
    }
}

let raceScenarios: [String: Scenario] = [
    "race-won": { ctx in
        racePlay(ctx, RaceScript(bass: raceBeat, answer: { _ in "accept" }, loco: "rocket", boost: true, done: raceIdleAgain(1)))
    },
    "race-lost": { ctx in
        racePlay(ctx, RaceScript(bass: raceSilent, answer: { _ in "accept" }, loco: "fishtail", boost: false, hold: 300, done: raceIdleAgain(1)))
    },
    "race-declined": { ctx in
        racePlay(ctx, RaceScript(
            bass: raceBeat, answer: { n in n == 1 ? "decline" : "accept" }, loco: nil, boost: false,
            on: { type, _, ctl, _, _ in
                if type == "available" && ctl.asks == 1 && !ctl.flicked {
                    ctl.flicked = true
                    ctl.at(10, "carry") { ctl.carrying = true }
                    ctl.at(30, "drop") { ctl.carrying = false }
                }
                if type == "lined-up" { ctl.at(90, "interrupt") { ctl.interrupted = true } }
                if type == "void" {
                    ctl.at(30, "uninterrupt") { ctl.interrupted = false }
                    ctl.at(600, "gameOver") { ctl.gameOver = true }
                }
            },
            done: { ctl, race in ctl.gameOver && race.state.phase == "waiting" }))
    },
    "race-void": { ctx in
        racePlay(ctx, RaceScript(
            bass: raceSilent, answer: { _ in "accept" }, loco: nil, boost: true,
            on: { type, detail, ctl, race, traffic in
                let n = race.state.offers
                if type == "go" && n == 1 { ctl.at(240, "wreck") { if let car = race.state.car { traffic.wreckShell(car) } } }
                if type == "count" && n == 2 && detail.n == 2 {
                    ctl.at(20, "gameOver") { ctl.gameOver = true }
                    ctl.at(21, "rerun") { ctl.gameOver = false }
                }
                if type == "go" && n == 3 { ctl.at(300, "reset") { race.reset(); ctl.reset = true } }
            },
            done: { ctl, _ in ctl.reset }))
    },
    "hydraulics": hydraulicsScenario,
]
