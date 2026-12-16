import Foundation
import simd

// Scenarios for tools/storytrace/scene.mjs: the robbery's opening cut (BankJob.swift) and the police
// helicopter (PoliceHeli.swift), written again line for line.

private let SC_DT = 1.0 / 60

private func scStory(_ ctx: TraceCtx) -> [String: Any] {
    let data = try! Data(contentsOf: ctx.data.appendingPathComponent("story.json"))
    return try! JSONSerialization.jsonObject(with: data) as! [String: Any]
}
private func scD(_ o: Any?, _ k: String) -> Double { ((o as? [String: Any])?[k] as? NSNumber)?.doubleValue ?? 0 }
private func scXZ(_ p: XZ) -> J { .a([J.num(p.x), J.num(p.z)]) }
/// `pose(o)` for a T3Object.
private func scPose(_ o: T3Object) -> J {
    .o([("p", J.v3(o.position)), ("q", .a([J.num(o.quaternion.x), J.num(o.quaternion.y), J.num(o.quaternion.z), J.num(o.quaternion.w)])),
        ("s", J.v3(o.scale)), ("v", .b(o.visible))])
}
/// `pose(o)` for a group whose rotation is one Euler (XYZ) the cut keeps as numbers.
private func scPose(_ p: SIMD3<Double>, _ euler: SIMD3<Double>, _ v: Bool) -> J {
    let q = T3Quat(euler: euler)
    return .o([("p", J.v3(p)), ("q", .a([J.num(q.x), J.num(q.y), J.num(q.z), J.num(q.w)])), ("s", J.v3(SIMD3(1, 1, 1))), ("v", .b(v))])
}
private func scFigure(_ p: Person) -> J {
    let joints = [p.rig, p.chest, p.torso, p.legL, p.legR, p.armL, p.armR, p.shinL, p.shinR, p.foreL, p.foreR, p.bagPivot]
    return .o([("group", scPose(p.group)), ("joints", .a(joints.map { scPose($0) })),
               ("mask", .b(p.robberKit[0].visible)), ("sleeve", J.num(p.armL.tint.x))])
}

/// The cars stopped round the bank (the world is frozen for the cut): one parked across the run.
private let SC_CARS = [
    BankJobCar(x: 54, z: -57.2, yaw: -Double.pi / 2, isTruck: false),
    BankJobCar(x: 54, z: -45, yaw: -Double.pi / 2, isTruck: true),
    BankJobCar(x: 46.5, z: -67, yaw: 0, isTruck: false),
    BankJobCar(x: 20, z: -20, yaw: 0.4, isTruck: false),
]

/// The cab at one of the baked stops, as the sim car the cut reads.
private func scCab(_ story: [String: Any], _ name: String) -> BankJobCar {
    let s = ((story["bankjob"] as! [String: Any])["stops"] as! [String: Any])[name]
    return BankJobCar(x: scD(s, "x"), z: scD(s, "z"), yaw: scD(s, "yaw"), isTaxi: true)
}

/// The phone's frame and the play camera as main.js builds them, in free driving.
private func scPhoneCamera(_ x: Double, _ z: Double) -> (CityCamera, () -> Double) {
    let w = 852.0, h = 393.0
    let aspect = { w / h }
    let controller = CityCamera(aspect: aspect(), zoom: PLAY_ZOOM, target: XZ(x: x, z: z),
                                fit: { (h / (2 * PLAY_ZOOM * PHONE_PX_PER_UNIT)) * (1 / QUARTER_VIEW.zoom) })
    // A player still holding Loco Mode as they pulled up: the cut lets the punch go.
    controller.state.punch = LOCO_PUNCH
    controller.update(aspect())
    return (controller, aspect)
}

/// What the cut hands back through its callbacks.
private final class ScRecord {
    var plays: [J] = []
    var door: J = .null
    var side: Double? = nil
}

private final class ScBankRig {
    let job: BankJob
    let fare: BankJobFare
    let taxi: BankJobCar
    let controller: CityCamera
    let aspect: () -> Double
    let cashTrail: CashTrail
    let pin: T3Object
    let standing: Person
    let bystander: Person
    let rec: ScRecord

    init(_ ctx: TraceCtx, _ stop: String) {
        let story = scStory(ctx)
        let site = BankJobSite.load(ctx.data.appendingPathComponent("story.json"))!
        taxi = scCab(story, stop)
        let cars = SC_CARS + [taxi]
        (controller, aspect) = scPhoneCamera(taxi.x, taxi.z)
        cashTrail = CashTrail(Rng(Int(ctx.run) + 211))
        let rec = ScRecord()
        self.rec = rec
        bystander = Person()
        job = BankJob(site: site, bystander: bystander, cashTrail: cashTrail, controller: controller,
                      setDoor: { side, angle in rec.door = .a([J.num(side), J.num(angle)]) },
                      play: { name, at in rec.plays.append(.a([.s(name), J.num(at?.x), J.num(at?.z)])) },
                      scenery: false, skippable: false, classicFraming: false, cars: { cars })
        // The bank rider's pin: the figure stands inside it, offset from it, as the fare board builds one.
        let pin = T3Object("pin")
        let standing = Person()
        pin.position = SIMD3(job.home.x + 0.3, 0.2, job.home.z - 0.4)
        pin.add(standing.group)
        self.pin = pin
        self.standing = standing
        fare = BankJobFare(origin: { pin.position }, setVisible: { pin.visible = $0 }, standing: standing,
                           setBoardingSide: { rec.side = $0 })
    }

    func out(_ n: Int, _ extra: [(String, J)] = []) -> J {
        let s = job.state()
        let pools = cashTrail.instances()
        var kv: [(String, J)] = [
            ("n", J.num(n)),
            ("state", .o([("cut", s.cut.map { J.o([("t", J.num($0.t)), ("done", .b($0.done)), ("runFor", J.num($0.runFor))]) } ?? .null),
                          ("bystander", .s(s.bystander))])),
            ("running", .b(job.running())),
            ("cam", .a([J.num(controller.state.target.x), J.num(controller.state.target.z), J.num(controller.state.zoom), J.num(controller.state.punch)])),
            ("alarm", .o([("v", .b(job.alarmVisible)), ("c", J.v3(job.alarmColor)), ("glow", J.num(job.alarmGlow))])),
            ("spot", scPose(job.spotPosition, SIMD3(0, job.spotRotationY, 0), job.spotVisible)),
            ("tilt", scPose(job.tiltPosition, SIMD3(job.tiltRotationX, 0, 0), true)),
            ("bystander", scFigure(bystander)),
            ("robber", .o([("v", .b(pin.visible)), ("side", J.num(rec.side)), ("figure", scFigure(standing))])),
            ("door", rec.door),
            ("plays", .a(rec.plays)),
            ("fade", .a(job.fadePoints().map(scXZ))),
            ("trail", .o([("live", J.num(cashTrail.live())), ("bundles", J.num(cashTrail.bundles())),
                          ("notes", J.instances(pools["cashtrail-notes"])), ("bricks", J.instances(pools["cashtrail-bundles"]))])),
        ]
        for (k, v) in extra {
            if let i = kv.firstIndex(where: { $0.0 == k }) { kv[i].1 = v } else { kv.append((k, v)) }
        }
        return .o(kv)
    }
}

/// The cut start to finish from one stop, then the world back: the line, the release, the slam.
private func scCutFrom(_ stop: String, _ ctx: TraceCtx) {
    let rig = ScBankRig(ctx, stop)
    let job = rig.job, aspect = rig.aspect
    ctx.emit([("home", scXZ(job.home)), ("along", scXZ(job.along))])
    var inAt: J = .null
    var n = 0
    while n < 30 {
        job.tick(SC_DT, alarm: false, aspectRatio: aspect(), narrow: true)
        if n % ctx.every == 0 { ctx.emit(rig.out(n)) }
        n += 1
    }
    job.begin(rig.fare, rig.taxi) { at in inAt = .a([.b(true), J.num(at.x), J.num(at.z)]) }
    ctx.emit(rig.out(n, [("begun", .b(true))]))
    var marks = ""
    n += 1
    while job.running() {
        let done = job.update(SC_DT, aspect())
        let mark = "\(rig.rec.plays.count)|\(job.state().bystander)|\(done)"
        if n % ctx.every == 0 || mark != marks { ctx.emit(rig.out(n, [("done", .b(done)), ("inAt", inAt)])) }
        marks = mark
        n += 1
    }
    ctx.emit(rig.out(n, [("inAt", inAt), ("end", .b(true))]))
    // The robber's line: the world stays stopped, nothing ticks.
    n += 90
    job.release()
    var phase = ""
    for k in 0..<760 {
        job.tick(SC_DT, alarm: k < 700, aspectRatio: aspect(), narrow: true)
        let s = job.state().bystander
        if k % ctx.every == 0 || s != phase { ctx.emit(rig.out(n)) }
        phase = s
        n += 1
    }
    ctx.emit(rig.out(n, [("fade", .a(job.fadePoints().map(scXZ)))]))
}

/// The pure half: the run planned from many poses, round the block and round the stopped cars.
private func scBankPlan(_ ctx: TraceCtx) {
    let story = scStory(ctx)
    let site = BankJobSite.load(ctx.data.appendingPathComponent("story.json"))!
    let poses = [
        scCab(story, "toward"), scCab(story, "away"), scCab(story, "round"),
        // The web tells the cab apart from the traffic by identity (`c !== taxi`); here by `isTaxi`.
        BankJobCar(x: 60, z: -50, yaw: 2.5, isTaxi: true), BankJobCar(x: 52.2, z: -60, yaw: 0.3, isTaxi: true),
        BankJobCar(x: 36, z: -58, yaw: Double.pi / 2, isTaxi: true), BankJobCar(x: 45, z: -49, yaw: Double.pi, isTaxi: true),
        BankJobCar(x: 45, z: -66.2, yaw: -0.2, isTaxi: true), BankJobCar(x: 70, z: -80, yaw: 1, isTaxi: true),
    ]
    func pts(_ ps: [BankJobPoint]) -> J { .a(ps.map { J.a([J.num($0.x), J.num($0.y), J.num($0.z)]) }) }
    for (k, taxi) in poses.enumerated() {
        for cars in [[], SC_CARS + [taxi]] {
            let plan = BankJob.planRun(site, taxi, cars)
            let shot = BankJob.cutShot(site, taxi, plan)
            let wide = BankJob.frameCut(shot.frame, 852.0 / 393)
            let tall = BankJob.frameCut(shot.frame, 393.0 / 852)
            ctx.emit([
                ("k", J.num(k)), ("cars", J.num(cars.count)),
                ("plan", .o([("home", scXZ(plan.home)), ("toBy", scXZ(plan.toBy)), ("side", J.num(plan.side)), ("run", scXZ(plan.run)),
                             ("inside", scXZ(plan.inside)), ("contact", scXZ(plan.contact)),
                             ("legs", .a(plan.legs.map { J.a([J.num($0.a.x), J.num($0.a.z), J.num($0.b.x), J.num($0.b.z)]) }))])),
                ("shot", .o([("slide", J.num(shot.slide)), ("landing", scXZ(shot.landing)), ("frame", pts(shot.frame))])),
                ("wide", J.nums([wide.x, wide.z, wide.zoom])),
                ("tall", J.nums([tall.x, tall.z, tall.zoom])),
            ])
        }
    }
    // The visibility graph on its own: a block, a truck and a car in the way, and the ends inside.
    let truck = BankJob.carObstacle(BankJobCar(x: 54, z: -45, yaw: 0.7, isTruck: true))
    let car = BankJob.carObstacle(BankJobCar(x: 56, z: -52, yaw: 2, len: 4, wid: 2))
    let legs: [(XZ, XZ)] = [
        (XZ(x: 50, z: -40), XZ(x: 60, z: -50)), (XZ(x: 54, z: -45), XZ(x: 60, z: -50)), (XZ(x: 30, z: -57), XZ(x: 60, z: -58)),
        (XZ(x: 40, z: -50), XZ(x: 52, z: -66)), (XZ(x: 58, z: -40), XZ(x: 52, z: -60)),
    ]
    for (a, b) in legs {
        ctx.emit([
            ("a", scXZ(a)), ("b", scXZ(b)),
            ("way", .a(BankJob.wayRound(a, b, [truck, car]).map(scXZ))),
            ("block", .a(BankJob.aroundBlock(site.block!, a, b).map(scXZ))),
            ("corners", .a(truck.corners.map(scXZ))),
        ])
    }
}

/// The alarm on its own, then a cut skipped in its lead-in, then the world back on a desktop.
private func scBankSkip(_ ctx: TraceCtx) {
    let rig = ScBankRig(ctx, "toward")
    let job = rig.job, aspect = rig.aspect
    var n = 0
    while n < 100 {
        job.tick(SC_DT, alarm: n < 70 || n >= 85, aspectRatio: aspect(), narrow: true)
        if n % ctx.every == 0 || n == 70 || n == 85 { ctx.emit(rig.out(n)) }
        n += 1
    }
    var inAt: J = .null
    job.begin(rig.fare, rig.taxi) { at in inAt = .a([J.num(at.x), J.num(at.z)]) }
    for k in 0..<20 {
        job.update(SC_DT, aspect())
        if k % ctx.every == 0 { ctx.emit(rig.out(n)) }
        n += 1
    }
    job.skip()
    let again = job.update(SC_DT, aspect())
    ctx.emit(rig.out(n, [("inAt", inAt), ("skipped", .b(true)), ("again", .b(again))]))
    job.release()
    var phase = ""
    for k in 0..<700 {
        job.tick(SC_DT, alarm: true, aspectRatio: aspect(), narrow: false)
        let s = job.state().bystander
        if k % ctx.every == 0 || s != phase { ctx.emit(rig.out(n)) }
        phase = s
        n += 1
    }
}

/// The helicopter's sorties (see scene.mjs).
private func scHeliSorties(_ ctx: TraceCtx) {
    let heli = PoliceHeli(rng: Rng(Int(ctx.run) + 457), groundY: { x, z in x > 20 && x < 40 ? 1.2 + 0.01 * z : 0 })
    var taxi = (x: -40.0, z: 30.0, yaw: 0.0, v: 0.0)
    var cop = (x: 10.0, z: -5.0, yaw: 0.0, v: 0.0)
    func target(_ n: Int) -> PoliceHeliTarget? {
        if n < 60 { return nil }
        if n < 900 { return PoliceHeliTarget(x: taxi.x, z: taxi.z, yaw: taxi.yaw, moving: taxi.v > 1) }
        if n < 930 { return PoliceHeliTarget(x: 22.5, z: -11.25) }
        if n < 1500 { return PoliceHeliTarget(x: 24, z: -9) }
        if n < 1860 { return PoliceHeliTarget(x: cop.x, z: cop.z, yaw: cop.yaw, moving: cop.v > 1) }
        if n >= 1950 && n < 2000 { return PoliceHeliTarget(x: cop.x, z: cop.z, yaw: cop.yaw, moving: cop.v > 1) }
        if n >= 2700 && n < 2900 { return PoliceHeliTarget(x: -10, z: 15) }
        return nil
    }
    func node(_ n: PoliceHeliNode) -> J {
        .o([("p", J.v3(n.position)), ("q", J.v4(n.quaternion)), ("s", J.v3(n.scale)), ("v", .b(true))])
    }
    var mode = ""
    for n in 0..<3300 {
        // The cab: away along the street, a turn, a stop at the lights, off again.
        taxi.v = n < 500 ? 9 : n < 560 ? 0.5 : n < 900 ? 11 : 0
        taxi.yaw = n < 300 ? 0 : n < 380 ? (Double(n - 300) / 80) * (Double.pi / 2) : n < 700 ? Double.pi / 2 : Double.pi / 2 + 0.5 * sin(Double(n - 700) * 0.03)
        taxi.x += cos(taxi.yaw) * taxi.v * SC_DT
        taxi.z += -sin(taxi.yaw) * taxi.v * SC_DT
        if n >= 1500 {
            cop.v = n < 1520 ? 0.5 : 7
            cop.yaw = -0.6 + 0.002 * Double(n - 1500)
            cop.x += cos(cop.yaw) * cop.v * SC_DT
            cop.z += -sin(cop.yaw) * cop.v * SC_DT
        }
        let dark = n < 1200 ? 0 : n < 2000 ? 0.6 : 1.4
        heli.update(SC_DT, target(n), dark: dark)
        let s = heli.state
        if n % ctx.every != 0 && s.mode == mode { continue }
        mode = s.mode
        ctx.emit([
            ("n", J.num(n)),
            ("state", .o([
                ("mode", .s(s.mode)), ("sorties", J.num(s.sorties)), ("t", J.num(s.t)), ("x", J.num(s.x)), ("y", J.num(s.y)), ("z", J.num(s.z)),
                ("vx", J.num(s.vx)), ("vz", J.num(s.vz)), ("yaw", J.num(s.yaw)), ("roll", J.num(s.roll)), ("pitch", J.num(s.pitch)),
                ("rotor", J.num(s.rotor)), ("fade", J.num(s.fade)), ("light", J.num(s.light)),
                ("aim", scXZ(s.aim)), ("seen", s.seen.map(scXZ) ?? .null),
            ])),
            ("busy", .b(heli.busy())),
            ("loud", J.num(heli.loudness(taxi.x, taxi.z))),
            ("heli", .o([
                ("v", .b(heli.groupVisible)), ("p", J.v3(heli.group.position)), ("q", J.v4(heli.group.quaternion)),
                ("main", J.num(heli.mainHubRotationY)), ("tail", J.num(heli.tailHubRotationZ)),
                ("body", J.num(heli.heliFade)), ("mainDisc", J.num(heli.mainDiscOpacity)), ("tailDisc", J.num(heli.tailDiscOpacity)),
                ("lens", J.num(heli.heliFade)), ("lensScale", J.num(heli.lensScale)),
                ("halo", J.num(heli.haloOpacity)), ("core", J.num(heli.heliFade)),
                ("lamps", .a(heli.tailLampVisible.map { J.b($0) })),
                ("beacon", .b(false)),
            ])),
            ("light", .o([
                ("v", .b(heli.lightVisible)),
                ("beam", node(heli.beam)), ("pool", node(heli.pool)), ("shade", node(heli.shade)),
                ("strength", J.nums([heli.beamStrength, heli.poolStrength, heli.shadeStrength])),
                ("snow", J.num(1.0)),
            ])),
        ])
    }
}

/// 'fare-poses': the fare board's figure through the robber's `surrender`, as scene.mjs plays it.
private func scFarePoses(_ ctx: TraceCtx) {
    let p = FarePerson()
    func out(_ k: Int, _ call: String) {
        ctx.emit([("k", J.num(Double(k))), ("call", .s(call)),
                  ("group", .o([("p", J.v3(p.position)), ("r", J.v3(p.rotation)), ("s", J.num(p.scale)), ("v", .b(p.visible))])),
                  ("joints", .a([p.chest, p.legL, p.legR, p.armL, p.armR, p.shinL, p.shinR, p.foreL, p.foreR, p.bagPivot].map { J.v3($0) })),
                  ("opacity", J.num(p.opacity))])
    }
    out(0, "create")
    var k = 1
    for bag in [nil, "duffel"] as [String?] {
        p.setLuggage(bag)
        for n in 0..<90 {
            let t = Double(n) * 0.0731
            let a = Double(n) * 0.53
            p.surrender(t, sin(a) * (1 + Double(n) * 0.1), cos(a) * 2 - 0.4)
            out(k, "surrender"); k += 1
        }
        p.rest(); out(k, "rest"); k += 1
        p.wave(1.3); out(k, "wave"); k += 1
        p.surrender(0.4, -1, 0); out(k, "surrender"); k += 1
    }
}

let sceneScenarios: [String: Scenario] = [
    "fare-poses": scFarePoses,
    "bankjob-plan": scBankPlan,
    "bankjob-toward": { scCutFrom("toward", $0) },
    "bankjob-away": { scCutFrom("away", $0) },
    "bankjob-round": { scCutFrom("round", $0) },
    "bankjob-skip": scBankSkip,
    "policeheli-sorties": scHeliSorties,
]
