import Foundation
import simd

// Scenarios for tools/storytrace/core.mjs: the patrol cruiser and the pin (Game/Patrol.swift), the
// bank robbery (Game/Robbery.swift). Written line for line against that file; a change there needs
// the same change here.

private let CT_DT = 1.0 / 60
private let CT_SHOT_X = 30.0
private let CT_SHOT_Z = 18.0
private let CT_BOARD_AFTER = 60
private let CT_LINE_AFTER = 90
/// A run whose getaway loses a drop-off (`robbery-heat-respot`).
private let HEAT_RESPOT_RUN = 10.0

/// tools/storytrace/_arreststub.mjs: the scene at the drop-off as a recorder (see that file).
final class StubArrest: RobberyArrest {
    static let HOLD = 4.0
    var phase = "off", time = 0.0, scenes = 0
    var log: [J] = []
    private var crew: [Car] = []
    private var figure: FareFigure? = nil
    private let traffic: Traffic, taxi: Car
    init(traffic: Traffic, taxi: Car) { self.traffic = traffic; self.taxi = taxi }
    private func ids() -> J { .a(crew.map { c in J.num(traffic.cars.firstIndex { $0 === c } ?? -1) }) }
    func abandon() {
        if phase == "off" { return }
        log.append(.o([("call", .s("abandon")), ("crew", ids())]))
        for car in crew {
            CopNotes.of(car).arrest = false
            car.holdAt = nil
        }
        figure?.release()
        figure = nil
        crew = []
        phase = "off"
    }
    func begin(_ at: Spot, _ held: FareFigure, _ cops: [Car]) {
        abandon()
        figure = held
        crew = cops
        phase = "on"
        time = 0
        scenes += 1
        for car in crew {
            CopNotes.of(car).arrest = true
            car.holdAt = "\(at.i),\(at.j)"
            car.siren = true
            car.chase = 1
            car.uturnWanted = false
            car.route = findRoute(planOrigin(car), (at.i, at.j), .service) ?? []
            car.routeConsumed = false
        }
        log.append(.o([("call", .s("begin")), ("at", .a([J.num(at.i), J.num(at.j)])), ("figure", .b(true)), ("crew", ids())]))
    }
    func update(_ dt: Double) {
        if phase == "off" { return }
        time += dt
        if time < StubArrest.HOLD { return }
        log.append(.o([("call", .s("handBack")), ("crew", ids())]))
        for car in crew {
            CopNotes.of(car).arrest = false
            car.holdAt = nil
            car.siren = false
            car.chase = 0
            car.uturnWanted = false
            let out = (i: Double(taxi.i) > Double(GRID_I) / 2 ? 0 : GRID_I, j: Double(taxi.j) > Double(GRID_J) / 2 ? 0 : GRID_J)
            car.route = findRoute(planOrigin(car), out, .service) ?? []
            car.routeConsumed = false
        }
        figure?.release(fade: true)
        figure = nil
        crew = []
        phase = "off"
    }
    func active() -> Bool { phase != "off" }
}

/// What a script reads and sets: tools/storytrace/core.mjs's `ctl`.
final class CoreCtl {
    var frame = 0
    let arng: Rng
    var events: [J] = []
    var loco = false, brake = false, wander = true
    var target: Spot? = nil
    var routed: Spot? = nil
    var gameOver = false, block = false
    var locoUntil: Int? = nil
    var did: [String] = []
    var actions: [(at: Int, name: String, fn: () -> Void)] = []
    // The scripts' own notes (core.mjs sets them on `ctl` by name).
    var caughtAt: Int? = nil, reset = false, rams: Int? = nil, hid = false
    var blockFrom: Int? = nil, released = 0, entered: Int? = nil, handed = false, asked = false
    var pills = 0, scaredFor = 0, pillAt: Int? = nil, gloved = false
    var bustAt: Int? = nil, busy = false, thinned = false, cut: Int? = nil
    init(arng: Rng) { self.arng = arng }
    func ev(_ type: String, _ detail: [(String, J)] = []) { events.append(.o([("type", .s(type))] + detail)) }
    func at(_ after: Int, _ name: String, _ fn: @escaping () -> Void) { actions.append((frame + after, name, fn)) }
}

/// The world and the modules under test: core.mjs's `W`.
final class CoreWorld {
    let traffic: Traffic
    let taxi: Car
    let police: Police
    var patrol: Patrol!
    var getawayPin: Pin!
    var robbery: Robbery? = nil
    var fares: FareSystem? = nil
    var arrest: StubArrest? = nil
    var spook: Spook? = nil
    let ctl: CoreCtl
    let story: [String: Any]
    init(traffic: Traffic, police: Police, ctl: CoreCtl, story: [String: Any]) {
        self.traffic = traffic; taxi = traffic.taxi; self.police = police; self.ctl = ctl; self.story = story
    }
    func carIndex(_ car: Car?) -> J { car == nil ? .null : J.num(traffic.cars.firstIndex { $0 === car! } ?? -1) }
    @discardableResult func routeTo(_ target: Spot) -> Bool {
        let from = planOrigin(taxi)
        let route = target.onto != nil ? findRouteOnto(from, (target.i, target.j), target.onto!) : findRoute(from, (target.i, target.j))
        guard let route else { return false }
        taxi.route = route
        taxi.routeConsumed = false
        ctl.routed = Spot(i: target.i, j: target.j, onto: target.onto)
        taxi.parked = false
        return true
    }
    func gap() -> Double {
        guard let cop = patrol.state.cop else { return .infinity }
        return hypot(cop.x - taxi.x, cop.z - taxi.z)
    }
}

private func sameGoal(_ a: Spot?, _ b: Spot?) -> Bool {
    guard let a, let b else { return false }
    return a.i == b.i && a.j == b.j && a.onto == b.onto
}

struct CoreScript {
    var robbery = false
    /// The getaway is the heat chase; without it, the four checkpoints.
    var heat = false
    /// The getaway's pill as well (Game/Spook.swift).
    var spook = false
    /// How fast the heat falls out of sight (the chameleon paint's 2).
    var slip = 1.0
    /// core.mjs `script.runOffset`: the same harness on another run seed.
    var runOffset = 0.0
    var quest = true
    var frames = 60 * 120
    var tail = 120
    var setup: ((CoreWorld) -> Void)? = nil
    var input: ((CoreWorld) -> Void)? = nil
    var after: ((CoreWorld) -> Void)? = nil
    var done: (CoreWorld) -> Bool
}

private func ctNums(_ xs: [Double]) -> J { .a(xs.map { J.num($0) }) }
private func spotJ(_ s: Spot?) -> J { s == nil ? .null : .a([J.num(s!.i), J.num(s!.j)]) }
private func spot2J(_ s: Patrol.Spot2?) -> J { s == nil ? .null : .a([J.num(s!.i), J.num(s!.j)]) }

private func corePlay(_ ctx: TraceCtx, _ script: CoreScript) {
    let run = Int(ctx.run + script.runOffset)
    setGetawayMode(script.heat ? "heat" : "classic")
    let net = try! RoadNet.load(ctx.data.appendingPathComponent("sim.json"))
    cityNet = net
    try! FareCity.load(ctx.data.appendingPathComponent("fares.json"))
    setFareSeconds(nil)
    setClosedLanes([], "roadwork")
    CopNotes.reset()
    let story = try! JSONSerialization.jsonObject(with: Data(contentsOf: ctx.data.appendingPathComponent("story.json"))) as! [String: Any]
    // The ghosts are copied off the traffic's own pools, so those have to be drawn.
    let rig = script.spook ? try! Rig.load(ctx.data.appendingPathComponent("sim.json")) : nil
    let traffic = Traffic(net: net, rng: Rng(run + 44), count: 24, maxCars: 24, truckChance: TRUCK_CHANCE, minTrucks: 1, classicChance: CLASSIC_CHANCE, rig: rig)
    let police = Police(patrolLights: false)
    let ctl = CoreCtl(arng: Rng(run + 1000))
    let W = CoreWorld(traffic: traffic, police: police, ctl: ctl, story: story)
    let taxi = traffic.taxi
    let inShot = { (x: Double, z: Double) -> Bool in abs(x - taxi.x) < CT_SHOT_X && abs(z - taxi.z) < CT_SHOT_Z }
    // `copRubber` (core.mjs), late in the frame: the marks recorded, not drawn.
    let rubber = StreetRubber()
    var copLaid: [J] = []
    var laidBy: Car? = nil
    rubber.skid = { x, z, yaw in copLaid.append(.a([W.carIndex(laidBy)] + [x, z, yaw].map { J.num($0) })) }
    func copRubber() {
        // One car at a time, so each mark knows whose it is.
        for car in traffic.policeCars { laidBy = car; rubber.copRubber([car]) }
    }

    func bust() {
        if ctl.gameOver || taxi.crashed { return }
        taxi.crashed = true
        taxi.v = 0
        ctl.loco = false
        ctl.gameOver = true
        W.fares?.crash("The fuzz caught you slippin'.", "Busted!")
        ctl.ev("busted")
    }
    func ramJ(_ ram: Ram) -> J { ctNums([ram.x, ram.z, ram.nx, ram.nz, ram.closing]) }

    W.patrol = Patrol(rng: Rng(run + 66), police: police, traffic: traffic, taxi: taxi,
                      blocked: { (W.robbery?.state.active ?? false) || traffic.policeCars.contains { !$0.patrol } || ctl.block },
                      capture: true, resume: true,
                      onSpotted: { cop in ctl.ev("spotted", [("cop", W.carIndex(cop))]) },
                      onCaught: { cop, ram in
                          ctl.ev("caught", [("cop", W.carIndex(cop)), ("ram", ramJ(ram))])
                          bust()
                      },
                      onRammed: { cop in ctl.ev("rammed", [("cop", W.carIndex(cop))]) },
                      onLost: { cop in ctl.ev("lost", [("cop", W.carIndex(cop))]) },
                      onHid: { cop in ctl.ev("hid", [("cop", W.carIndex(cop))]) })
    W.getawayPin = Pin(taxi)

    if script.robbery {
        let bank = story["bank"] as! [String: Any]
        let door = bank["door"] as! [String: Double]
        let site = RobberySite(door: XZ(x: door["x"]!, z: door["z"]!))
        var options = FareSystem.Options()
        options.rating = true
        options.beatRng = Rng(run + 57)
        options.luggageRng = Rng(run + 58)
        options.bankOpen = { true }
        options.forceRob = { true }
        options.forceBank = { true }
        options.quest = { script.quest }
        let fares = FareSystem(Rng(run + 55), options)
        W.fares = fares
        let arrest = StubArrest(traffic: traffic, taxi: taxi)
        W.arrest = arrest
        W.robbery = Robbery(site: site, taxi: taxi, fares: fares, traffic: traffic, arrest: arrest,
            onBoard: { fare in
                ctl.ev("board", [("slot", J.num(fare.slot.index))])
                taxi.route = []
                ctl.routed = nil
                traffic.setTaxiOccupied(true)
                if fare.hot || W.routeTo(fare.target) { _ = fares.markDirected(fare) } else { taxi.parked = true }
                ctl.at(CT_BOARD_AFTER, "boardScripted") {
                    fares.boardScripted(fare, taxi.x, taxi.z)
                    ctl.at(CT_LINE_AFTER, "raiseAlarm") { W.robbery!.raiseAlarm() }
                }
            },
            holdAlarm: true, busy: { W.patrol.busy() || ctl.busy },
            handOff: { cops in
                let cop = W.patrol.pursueNearest(cops)
                ctl.ev("handOff", [("cops", .a(cops.map { W.carIndex($0) })), ("cop", W.carIndex(cop))])
            },
            inShot: inShot, scripted: true, trigger: "fare", forced: { false },
            onCooled: { fare in
                ctl.ev("cooled", [("at", spotJ(fare.target))])
                taxi.route = []
                ctl.routed = nil
                _ = fares.markDirected(fare)
            },
            onRespotted: { _ in
                ctl.ev("respotted")
                taxi.route = []
                ctl.routed = nil
            },
            slip: { script.slip })
        let bj = story["bankjob"] as! [String: Any]
        let home = bj["home"] as! [String: Double]
        let along = (story["bankFrontage"] as! [String: Any])["along"] as! [String: Double]
        fares.setBankStop(BankStop(junction: W.robbery!.junction, x: home["x"]!, z: home["z"]!, away: XZ(x: along["x"]!, z: along["z"]!),
                                   swapReady: { fare in W.robbery!.swapReady(promised: fare.quest) },
                                   canOffer: { W.robbery!.canOffer() }, tight: true))
    }

    if script.spook {
        let s = Spook(taxi: taxi, traffic: traffic, robbery: W.robbery!, rng: Rng(run + 947), fxRng: Rng(run + 948), inShot: inShot)
        s.onTake = { x, z in ctl.ev("take", [("at", ctNums([x, z]))]) }
        s.onCatch = { pay in ctl.ev("catch", [("pay", J.num(pay))]); W.fares!.credit(Double(pay)) }
        s.onShut = { x, z in ctl.ev("shut", [("at", ctNums([x, z]))]) }
        s.onPop = { x, z in ctl.ev("pop", [("at", ctNums([x, z]))]) }
        W.spook = s
    }

    func carOf(_ c: Car) -> [(String, J)] {
        [("idx", W.carIndex(c)), ("at", .s(c.state == "turn" ? c.turn!.id : c.lane.id)), ("state", .s(c.state)),
         ("x", J.num(c.x)), ("z", J.num(c.z)), ("yaw", J.num(c.yaw)), ("v", J.num(c.v)), ("d", J.num(c.d)), ("i", J.num(c.i)), ("j", J.num(c.j)),
         ("dOut", J.num(c.dOut)), ("route", J.ints(c.route)), ("crashed", .b(c.crashed)), ("staged", .b(c.staged))]
    }
    func copOf(_ c: Car) -> J {
        let n = CopNotes.of(c)
        return .o(carOf(c) + [
            ("patrol", .b(c.patrol)), ("siren", .b(c.siren)), ("chase", J.num(c.chase)), ("pursuit", J.num(c.pursuit)),
            ("ram", .b(c.ram)), ("roadblock", J.num(c.roadblock)), ("blockAxis", c.blockAxis == nil ? .null : J.num(c.blockAxis!)),
            ("uturnWanted", .b(c.uturnWanted)), ("uturn", .b(c.uturn != nil)), ("pass", J.num(c.pass)),
            ("slewTarget", J.num(c.slewTarget)), ("joinBlock", J.str(c.joinBlock)), ("holdAt", J.str(c.holdAt)),
            ("summoned", J.str(n.summoned)), ("blocking", J.str(n.blocking)), ("blockSpent", J.str(n.blockSpent)),
            ("partnerOf", W.carIndex(n.partnerOf)), ("partnerStop", J.num(n.partnerStop)), ("partnerYaw", J.num(n.partnerYaw)),
            ("arrest", .b(n.arrest)),
        ])
    }
    func snapshot() -> J {
        let s = W.patrol.state
        let ps = police.state
        var sum = 0.0
        for c in traffic.cars { sum = sum + c.x + c.z + c.v }
        var out: [(String, J)] = [
            ("frame", J.num(ctl.frame)), ("events", .a(ctl.events)), ("did", .a(ctl.did.map { J.s($0) })),
            ("arrest", .a(W.arrest?.log ?? [])), ("copLaid", .a(copLaid)),
            ("patrol", .o([
                ("phase", .s(s.phase)), ("cooldown", J.num(s.cooldown)), ("range", ctNums([s.cooldownRange.0, s.cooldownRange.1])),
                ("legTime", J.num(s.legTime)), ("leg", .s(s.leg)), ("entry", spot2J(s.entry)), ("exit", spot2J(s.exit)),
                ("exitD", s.exitD == nil ? .null : J.num(s.exitD!)), ("cop", W.carIndex(s.cop)), ("elapsed", J.num(s.elapsed)),
                ("grace", J.num(s.grace)), ("rammedGrace", J.num(s.rammedGrace)), ("clear", J.num(s.clear)), ("unseen", J.num(s.unseen)),
                ("searchAt", spot2J(s.searchAt)), ("standingDown", J.num(s.standingDown)),
                ("tally", J.ints([s.patrols, s.spotted, s.caught, s.lost, s.hid, s.rams])), ("busy", .b(W.patrol.busy())),
            ])),
            ("pin", J.num(W.getawayPin.held)),
            ("police", .o([
                ("active", .b(ps.active)), ("cop", W.carIndex(ps.cop)), ("lit", .b(ps.lit)), ("chasing", .b(ps.chasing)), ("bar", .s(ps.bar)),
                ("fade", J.num(ps.fade)), ("fading", J.num(ps.fading)),
                ("loose", ps.loose == nil ? .null : .a([J.num(ps.loose!.v), .b(ps.loose!.done)])),
                ("p", ctNums([police.position.x, police.position.y, police.position.z])),
            ])),
            ("taxi", .o(carOf(taxi) + [("boost", .b(taxi.boost)), ("braking", .b(taxi.braking))])),
            ("cops", .a(traffic.policeCars.map(copOf))),
            ("cars", J.num(traffic.cars.count)), ("carsSum", J.num(sum)),
        ]
        W.arrest?.log = []
        copLaid = []
        if let spook = W.spook, let robbery = W.robbery {
            let s = spook.state
            let pools = spook.instances()
            func poolOf(_ name: String) -> J {
                let set = pools[name]!
                return .a([J.num(set.count), .o([("f32", .a((Array(set.matrices.prefix(set.count * 16)) + (name == "spook-gulp" ? [] : Array(set.colors.prefix(set.count * 3)))).map { J.num(Double($0)) }))])])
            }
            out.append(("spook", .o([
                ("orb", s.orb == nil ? .null : ctNums([s.orb!.x, s.orb!.z])), ("taken", .b(s.taken)), ("caught", J.num(s.caught)),
                ("grown", s.orb == nil ? .null : J.num(spook.grown)), ("y", s.orb == nil ? .null : J.num(spook.height)),
                ("chomp", J.num(taxi.chompT)), ("pitch", J.num(taxi.shownPitch)),
                ("cops", .a(traffic.policeCars.map { .a([.b($0.spooked), .b($0.scared), .b($0.beaten), J.num($0.instanceIndex)]) })),
                ("on", .b(robbery.state.spook)), ("cleared", .b(robbery.state.cleared)),
                ("pools", .a(["spook-shells", "spook-faces", "spook-gulp", "spook-waves", "spook-motes", "spook-souls"].map(poolOf))),
            ])))
        }
        if let robbery = W.robbery, let fares = W.fares {
            let r = robbery.state
            out.append(("robbery", .o([
                ("active", .b(r.active)), ("alarmed", .b(r.alarmed)), ("since", J.num(r.since)), ("sinceEntry", J.num(r.sinceEntry)),
                ("standingDown", J.num(r.standingDown)), ("count", J.num(r.count)), ("roadblocks", J.num(r.roadblocks)),
                ("sinceBlock", J.num(r.sinceBlock)), ("pairs", J.num(r.pairs)), ("range", J.num(robbery.range())),
                ("canOffer", .b(robbery.canOffer())), ("arrest", .b(robbery.arrest!.active())),
                ("heat", .a([.b(r.heatChase), J.num(r.heat), .b(r.seen), .b(r.spotted), J.num(r.sinceAlarm), J.num(r.lost), J.num(r.respotted)])),
                ("lastSeen", r.lastSeen == nil ? .null : .a([J.num(r.lastSeen!.i), J.num(r.lastSeen!.j)])),
            ])))
            let fs = fares.state
            out.append(("fares", .o([
                ("delivered", J.num(fs.delivered)), ("gameOver", .b(fs.gameOver)), ("money", J.num(fs.money)), ("robbing", .b(fares.robbing())),
                ("list", .a(fs.fares.map { f in .o([
                    ("slot", J.num(f.slot.index)), ("stage", .s(f.stage)), ("robber", .b(f.robber)), ("bank", .b(f.bank)),
                    ("target", spotJ(f.target)), ("checkpoints", f.checkpoints == nil ? .null : .a(f.checkpoints!.map(spotJ))),
                    ("directed", .b(f.directed)), ("scripted", .b(f.scripted)), ("boarding", J.num(f.boarding)),
                    ("hot", .b(f.hot)), ("heat", J.num(f.heat)), ("ring", .b(f.slot.destination.groupVisible)), ("blocks", J.num(f.blocks)),
                ]) })),
            ])))
        }
        return .o(out)
    }

    script.setup?(W)
    var stopAt: Int? = nil
    var frame = 0
    while frame < script.frames {
        ctl.frame = frame
        ctl.events = []
        ctl.did = []
        var k = 0
        while k < ctl.actions.count {
            if ctl.actions[k].at <= frame {
                let a = ctl.actions.remove(at: k)
                ctl.did.append(a.name)
                a.fn()
            } else { k += 1 }
        }
        script.input?(W)
        if !taxi.crashed && !ctl.gameOver {
            let job = W.fares != nil ? (W.fares!.carrying() ?? W.fares!.directed()) : nil
            if let fares = W.fares, job == nil, !W.robbery!.state.active {
                if let next = fares.waitingAll().first {
                    _ = fares.markDirected(next)
                    W.routeTo(next.target)
                }
            }
            // A robber still hot has nowhere to go: the harness wanders.
            let goal = job != nil && !job!.hot ? job!.target : ctl.target
            if let goal, taxi.route.isEmpty || !sameGoal(ctl.routed, goal) { W.routeTo(goal) }
            else if goal == nil && ctl.wander && taxi.route.isEmpty {
                // Object literal: `i` is drawn before `j`.
                let i = ctl.arng.int(1, GRID_I - 1)
                let j = ctl.arng.int(1, GRID_J - 1)
                W.routeTo(Spot(i: i, j: j))
            }
        }
        taxi.boost = ctl.loco && !taxi.staged && !taxi.crashed
        taxi.braking = ctl.brake
        traffic.update(CT_DT)
        W.spook?.update(CT_DT)
        W.patrol.update(CT_DT, boosting: ctl.loco && !ctl.gameOver)
        if let robbery = W.robbery, robbery.state.active && robbery.state.alarmed && !ctl.gameOver {
            if let cop = W.getawayPin.update(CT_DT, traffic.policeCars.filter { !$0.patrol && !CopNotes.of($0).arrest && !$0.staged && !$0.spooked && !$0.beaten && !$0.spunOut }) {
                let ram = ramOf(cop, taxi)
                holdArrest(cop)
                W.getawayPin.reset()
                ctl.ev("pinned", [("cop", W.carIndex(cop)), ("ram", ramJ(ram))])
                bust()
            }
        } else {
            W.getawayPin.reset()
        }
        police.update(CT_DT)
        if let robbery = W.robbery, let fares = W.fares {
            robbery.update(CT_DT)
            for e in fares.update(CT_DT, taxi) {
                let fare = e.fare
                ctl.ev(e.type, [("slot", fare == nil ? .null : J.num(fare!.slot.index)),
                                ("figure", fare?.figure == nil ? .null : ctNums([fare!.figure!.x, fare!.figure!.z]))])
                if e.type == "swapped" { robbery.swap() }
                else if e.type == "pickup" {
                    taxi.route = []
                    ctl.routed = nil
                    traffic.setTaxiOccupied(true)
                    if W.routeTo(fare!.target) { _ = fares.markDirected(fare) }
                } else if e.type == "delivered" {
                    taxi.route = []
                    ctl.routed = nil
                    traffic.setTaxiOccupied(false)
                }
            }
        }
        copRubber()
        script.after?(W)
        if stopAt == nil && script.done(W) { stopAt = frame + script.tail }
        if frame % ctx.every == 0 || !ctl.events.isEmpty || !ctl.did.isEmpty { ctx.emit(snapshot()) }
        if let s = stopAt, frame >= s { break }
        frame += 1
    }
    ctx.emit([("end", J.num(frame)), ("patrol", .s(W.patrol.state.phase)), ("robbery", W.robbery == nil ? .null : J.num(W.robbery!.state.count))])
}

/// Loco Mode, pressed the frame the cruiser is within `reach` and held for `hold` frames.
private func locoNear(_ W: CoreWorld, _ reach: Double = 18, _ hold: Int = 30) {
    let ctl = W.ctl
    if W.patrol.state.phase == "patrol" && W.gap() < reach && ctl.locoUntil == nil { ctl.locoUntil = ctl.frame + hold }
    ctl.loco = ctl.locoUntil != nil && ctl.frame < ctl.locoUntil!
}

/// core.mjs `pinAlone`: the pin with the cars posed by hand, no traffic update.
private func pinAlone(_ ctx: TraceCtx) {
    let run = Int(ctx.run)
    let net = try! RoadNet.load(ctx.data.appendingPathComponent("sim.json"))
    cityNet = net
    try! FareCity.load(ctx.data.appendingPathComponent("fares.json"))
    setFareSeconds(nil)
    setClosedLanes([], "roadwork")
    let traffic = Traffic(net: net, rng: Rng(run + 44), count: 24, maxCars: 24, truckChance: TRUCK_CHANCE, minTrucks: 1, classicChance: CLASSIC_CHANCE)
    let taxi = traffic.taxi
    let pin = Pin(taxi)
    let a = traffic.cars[1]
    let b = traffic.cars[2]
    func carIndex(_ c: Car?) -> J { c == nil ? .null : J.num(traffic.cars.firstIndex { $0 === c! } ?? -1) }
    for frame in 0..<270 {
        taxi.x = 0; taxi.z = 0; taxi.yaw = 0
        taxi.v = frame >= 60 && frame < 90 ? 4 : frame >= 240 ? 1 : 0
        taxi.staged = frame >= 180 && frame < 210
        taxi.crashed = frame >= 240
        a.x = -3.6; a.z = 0; a.yaw = 0; a.crashed = frame >= 90
        b.x = frame >= 120 && frame < 150 ? 8 : 0.4; b.z = 2.3; b.yaw = Double.pi / 2; b.crashed = false
        if frame == 210 { pin.reset() }
        let on = pin.update(CT_DT, frame < 90 ? [a] : [a, b])
        if frame % ctx.every == 0 || on != nil || frame % 30 == 0 {
            ctx.emit([("frame", J.num(frame)), ("held", J.num(pin.held)), ("on", carIndex(on)),
                      ("touchA", .b(touching(taxi, a, TOUCH_SLACK))), ("touchB", .b(touching(taxi, b, TOUCH_SLACK)))])
        }
    }
}

/// core.mjs `ramp`: the traffic count ramp under the fare loop, the game's own `applyCarRamp`
/// (Game/WorldPressure.swift) applied every frame before the traffic step. Line for line.
private func coreRamp(_ ctx: TraceCtx, floor: Double, mode: String = "easy", seconds: Double, rerunAt: Int? = nil) {
    let run = Int(ctx.run)
    let url = ctx.data.appendingPathComponent("sim.json")
    let net = try! RoadNet.load(url)
    cityNet = net
    let rig = try! Rig.load(url)
    try! FareCity.load(ctx.data.appendingPathComponent("fares.json"))
    setFareSeconds(nil)
    setClosedLanes([], "roadwork")
    CopNotes.reset()
    _ = Difficulty.setMode(mode)
    Difficulty.pinDifficulty(nil)
    Difficulty.setFloor(0)
    let traffic = Traffic(net: net, rng: Rng(run + 44), count: Difficulty.carCount(0), maxCars: Difficulty.carCount(.infinity),
                          truckChance: TRUCK_CHANCE, minTrucks: 1, classicChance: CLASSIC_CHANCE, rig: rig)
    Difficulty.setFloor(floor)
    let taxi = traffic.taxi
    let police = Police(patrolLights: false)
    let patrol = Patrol(rng: Rng(run + 66), police: police, traffic: traffic, taxi: taxi,
                        blocked: { traffic.policeCars.contains { !$0.patrol } })
    var options = FareSystem.Options()
    options.rating = true
    options.beatRng = Rng(run + 57)
    options.luggageRng = Rng(run + 58)
    options.quest = { true }
    let fares = FareSystem(Rng(run + 55), options)
    let arng = Rng(run + 1000)
    func carIndex(_ car: Car?) -> J { car == nil ? .null : J.num(traffic.cars.firstIndex { $0 === car! } ?? -1) }
    var routed: Spot? = nil
    @discardableResult func routeTo(_ target: Spot) -> Bool {
        let from = planOrigin(taxi)
        let route = target.onto != nil ? findRouteOnto(from, (target.i, target.j), target.onto!) : findRoute(from, (target.i, target.j))
        guard let route else { return false }
        taxi.route = route
        taxi.routeConsumed = false
        routed = Spot(i: target.i, j: target.j, onto: target.onto)
        taxi.parked = false
        return true
    }
    func carOf(_ c: Car) -> J {
        .a([carIndex(c), J.num(c.instanceIndex), .b(c.isTaxi), .b(c.isTruck), J.num(c.colorIndex), J.str(c.model), .b(c.police),
            .s(c.state == "turn" ? c.turn!.id : c.lane.id), .s(c.state), J.num(c.x), J.num(c.z), J.num(c.yaw), J.num(c.v), J.num(c.s)])
    }
    var lastCount = traffic.cars.count
    let frames = Int(jsRound(seconds * 60))
    for frame in 0..<frames {
        var events: [J] = []
        if frame == rerunAt {
            patrol.reset()
            traffic.clearPolice()
            fares.reset()
            traffic.trimToStart()
            taxi.route = []
            routed = nil
            traffic.setTaxiOccupied(false)
            events.append(.a([.s("rerun"), .null]))
        }
        let job = fares.carrying() ?? fares.directed()
        if job == nil && !fares.state.gameOver {
            if let next = fares.waitingAll().first { _ = fares.markDirected(next); routeTo(next.target) }
        }
        let goal = job?.target
        if let goal, taxi.route.isEmpty || !sameGoal(routed, goal) { routeTo(goal) }
        else if goal == nil && taxi.route.isEmpty {
            let i = arng.int(1, GRID_I - 1)
            let j = arng.int(1, GRID_J - 1)
            routeTo(Spot(i: i, j: j))
        }
        // main.js `applyWorldPressure`: the game's line, then the patrol's half (GameStory.applyPressure).
        let delivered = fares.state.delivered
        applyCarRamp(traffic, delivered: delivered)
        let range = Difficulty.policeCooldown(Double(delivered))
        patrol.setCooldownRange(range.0, range.1)
        taxi.boost = false
        taxi.braking = false
        traffic.update(CT_DT)
        let meshes: [(String, J)] = [("mesh", J.instances(traffic.buffers[Mesh.cars.rawValue])),
                                     ("trucks", J.instances(traffic.buffers[Mesh.trucks.rawValue]))]
        patrol.update(CT_DT, boosting: false)
        police.update(CT_DT)
        for e in fares.update(CT_DT, taxi) {
            let fare = e.fare
            events.append(.a([.s(e.type), fare == nil ? .null : J.num(fare!.slot.index)]))
            if e.type == "pickup" {
                taxi.route = []
                routed = nil
                traffic.setTaxiOccupied(true)
                if routeTo(fare!.target) { _ = fares.markDirected(fare) }
            } else if e.type == "delivered" {
                taxi.route = []
                routed = nil
                traffic.setTaxiOccupied(false)
            }
        }
        let grew = traffic.cars.count != lastCount
        lastCount = traffic.cars.count
        if frame % ctx.every != 0 && !grew && events.isEmpty { continue }
        let s = fares.state
        let d = Double(s.delivered)
        let pc = Difficulty.policeCooldown(d)
        ctx.emit([
            ("frame", J.num(frame)), ("events", .a(events)), ("grew", .b(grew)),
            ("fares", .a([J.num(s.delivered), J.num(s.strikes), J.num(s.money), .b(s.gameOver)])),
            ("curve", .a([J.num(Difficulty.difficulty(d)), J.num(Difficulty.carCount(d)), ctNums([pc.0, pc.1])])),
            ("patrol", .a([.s(patrol.state.phase), carIndex(patrol.state.cop), ctNums([patrol.state.cooldownRange.0, patrol.state.cooldownRange.1])])),
            ("pools", J.ints([traffic.cars.count, traffic.ambient.count, traffic.trucks.count, traffic.policeCars.count])),
            ("cars", .a(traffic.cars.map(carOf))),
        ] + meshes)
    }
    ctx.emit([("end", J.num(frames)), ("delivered", J.num(fares.state.delivered)), ("cars", J.num(traffic.cars.count))])
    _ = Difficulty.setMode("easy")
    Difficulty.setFloor(0)
}

let coreScenarios: [String: Scenario] = [
    "pin-alone": { ctx in pinAlone(ctx) },
    "robbery-fare": { ctx in corePlay(ctx, CoreScript(robbery: true, frames: 60 * 240, setup: { W in W.fares!.state.delivered = 2 }, input: { W in
        W.ctl.loco = W.robbery!.state.alarmed
    }, done: { W in W.robbery!.state.count >= 1 && !W.robbery!.state.active && W.traffic.policeCars.allSatisfy { $0.patrol } })) },
    "robbery-noquest": { ctx in corePlay(ctx, CoreScript(robbery: true, quest: false, frames: 60 * 300, tail: 600, setup: { W in W.fares!.state.delivered = 2 }, input: { W in
        W.ctl.loco = W.robbery!.state.alarmed
    }, done: { W in W.robbery!.state.count >= 2 })) },
    "robbery-spook": { ctx in corePlay(ctx, CoreScript(robbery: true, heat: true, spook: true, frames: 60 * 200, setup: { W in W.fares!.state.delivered = 2 }, input: { W in
        let ctl = W.ctl, robbery = W.robbery!, spook = W.spook!, taxi = W.taxi
        ctl.loco = robbery.state.alarmed
        ctl.target = nil
        if robbery.state.spook {
            ctl.scaredFor += 1
            func off(_ c: Car) -> Double { hypot(c.x - taxi.x, c.z - taxi.z) }
            if let near = W.traffic.policeCars.filter({ $0.spooked && !$0.crashed }).min(by: { off($0) < off($1) }) {
                ctl.target = Spot(i: near.i, j: near.j)
                if !ctl.gloved && ctl.scaredFor > 120 {
                    ctl.gloved = true
                    near.gloved = true
                    ctl.ev("glove", [("cop", W.carIndex(near))])
                }
            }
            ctl.pillAt = ctl.frame + 120
        } else if robbery.state.alarmed && (spook.state.orb != nil || spook.state.taken) && ctl.pills < 3 {
            if ctl.pillAt == nil { ctl.pillAt = ctl.frame + 120 }
            if ctl.frame >= ctl.pillAt! {
                ctl.pills += 1
                ctl.pillAt = ctl.frame + 240
                spook.place(XZ(x: taxi.x + cos(taxi.yaw) * 12, z: taxi.z - sin(taxi.yaw) * 12))
                ctl.ev("put")
            }
        }
    }, done: { W in W.robbery!.state.count >= 1 && !W.robbery!.state.active && W.traffic.policeCars.allSatisfy { $0.patrol } })) },
    "robbery-pairs": { ctx in corePlay(ctx, CoreScript(robbery: true, runOffset: 14, frames: 60 * 240, setup: { W in W.fares!.state.delivered = 2 }, input: { W in
        W.ctl.loco = W.robbery!.state.alarmed && (W.ctl.frame % 600) < 300
    }, done: { W in W.robbery!.state.count >= 1 && !W.robbery!.state.active && W.traffic.policeCars.allSatisfy { $0.patrol } })) },
    "robbery-bust": { ctx in corePlay(ctx, CoreScript(robbery: true, runOffset: 1, frames: 60 * 200, tail: 30, setup: { W in W.fares!.state.delivered = 2 }, input: { W in
        let ctl = W.ctl
        ctl.loco = false
        if ctl.gameOver && ctl.bustAt == nil {
            ctl.bustAt = ctl.frame
            ctl.at(60, "abandon") { W.robbery!.abandon() }
            ctl.at(120, "reset") { W.robbery!.reset() }
        }
    }, done: { W in W.ctl.bustAt != nil && W.ctl.frame > W.ctl.bustAt! + 130 })) },
    "robbery-crawl": { ctx in corePlay(ctx, CoreScript(robbery: true, runOffset: 6, frames: 60 * 150, setup: { W in W.fares!.state.delivered = 2 }, input: { W in
        W.ctl.loco = false
    }, done: { _ in false })) },
    "robbery-thin": { ctx in corePlay(ctx, CoreScript(robbery: true, frames: 60 * 240, input: { W in
        let ctl = W.ctl
        ctl.busy = ctl.frame < 60 * 40
        ctl.loco = W.robbery!.state.alarmed
        if let robber = W.fares!.state.fares.first(where: { $0.robber }), robber.checkpoints!.isEmpty, !ctl.thinned,
           hypot(lineX(robber.target.i) - W.taxi.x, lineZ(robber.target.j) - W.taxi.z) < 25 {
            ctl.thinned = true
            for c in W.traffic.policeCars.filter({ !$0.patrol }) { W.traffic.retirePolice(c) }
            ctl.ev("thinned")
        }
    }, done: { W in W.robbery!.state.count >= 1 && !W.robbery!.state.active && W.traffic.policeCars.allSatisfy { $0.patrol } })) },
    "robbery-abandon": { ctx in corePlay(ctx, CoreScript(robbery: true, frames: 60 * 120, input: { W in
        let ctl = W.ctl
        let robbery = W.robbery!, fares = W.fares!
        ctl.loco = robbery.state.alarmed
        let f = ctl.frame
        if f == 120 { ctl.ev("force", [("active", .b(robbery.force()))]) }
        if robbery.state.alarmed && ctl.cut == nil && fares.state.fares.contains(where: { $0.robber && $0.checkpoints!.count < $0.checkpointsTotal }) {
            ctl.cut = f
            ctl.at(60, "runOver") {
                ctl.gameOver = true
                fares.crash()
                robbery.abandon()
                ctl.ev("force", [("active", .b(robbery.force()))])
            }
            ctl.at(120, "rerun") {
                robbery.reset()
                fares.reset()
                ctl.gameOver = false
                ctl.ev("force", [("active", .b(robbery.force()))])
            }
        }
    }, done: { W in W.ctl.cut != nil && W.ctl.frame > W.ctl.cut! + 600 })) },
    "robbery-heat": { ctx in corePlay(ctx, CoreScript(robbery: true, heat: true, frames: 60 * 200, setup: { W in W.fares!.state.delivered = 2 }, input: { W in
        W.ctl.loco = W.robbery!.state.alarmed
    }, done: { W in W.robbery!.state.count >= 1 && !W.robbery!.state.active && W.traffic.policeCars.allSatisfy { $0.patrol } })) },
    "robbery-heat-respot": { ctx in corePlay(ctx, CoreScript(robbery: true, heat: true, slip: 2, runOffset: HEAT_RESPOT_RUN, frames: 60 * 200, setup: { W in W.fares!.state.delivered = 2 }, input: { W in
        W.ctl.loco = W.robbery!.state.alarmed && (W.ctl.frame % 600) < 400
    }, done: { W in W.robbery!.state.count >= 1 && !W.robbery!.state.active && W.traffic.policeCars.allSatisfy { $0.patrol } })) },
    "robbery-heat-crawl": { ctx in corePlay(ctx, CoreScript(robbery: true, heat: true, runOffset: 6, frames: 60 * 150, setup: { W in W.fares!.state.delivered = 2 }, input: { W in
        W.ctl.loco = false
    }, done: { _ in false })) },
    "patrol-cross": { ctx in corePlay(ctx, CoreScript(frames: 60 * 150, done: { W in W.patrol.state.patrols >= 2 && W.patrol.state.phase == "off" })) },
    "patrol-catch": { ctx in corePlay(ctx, CoreScript(frames: 60 * 150, input: { W in
        let ctl = W.ctl
        locoNear(W)
        if W.patrol.state.phase == "chase" && W.gap() < 7 { ctl.brake = true }
        if W.patrol.state.phase != "chase" { ctl.brake = false }
        if W.patrol.state.phase == "arrest" && ctl.caughtAt == nil { ctl.caughtAt = ctl.frame }
        if let c = ctl.caughtAt, ctl.frame == c + 120 {
            W.patrol.reset()
            W.getawayPin.reset()
            W.taxi.crashed = false
            ctl.gameOver = false
            ctl.wander = true
            ctl.locoUntil = nil
            ctl.reset = true
        }
    }, done: { W in W.ctl.reset && W.patrol.state.spotted >= 1 && W.patrol.state.phase == "chase" })) },
    "patrol-chasemax": { ctx in corePlay(ctx, CoreScript(frames: 60 * 120, tail: 300, input: { W in
        let ctl = W.ctl
        locoNear(W)
        if W.patrol.state.phase == "chase" && W.patrol.state.elapsed > 0.5 { ctl.brake = true; ctl.wander = false; W.taxi.route = [] }
        if W.patrol.state.lost > 0 { ctl.brake = false; ctl.wander = true }
    }, done: { W in W.patrol.state.lost >= 1 })) },
    "patrol-escape": { ctx in corePlay(ctx, CoreScript(frames: 60 * 120, input: { W in
        let ctl = W.ctl
        if W.patrol.state.spotted == 0 { locoNear(W); return }
        if W.patrol.state.phase == "chase" {
            ctl.loco = true
            if ctl.target == nil {
                ctl.target = Spot(i: Double(W.taxi.i) > Double(GRID_I) / 2 ? 0 : GRID_I, j: Double(W.taxi.j) > Double(GRID_J) / 2 ? 0 : GRID_J)
            }
        } else { ctl.loco = false; ctl.target = nil }
    }, done: { W in W.patrol.state.lost >= 1 && W.patrol.state.phase == "off" })) },
    "patrol-unseen": { ctx in corePlay(ctx, CoreScript(runOffset: 2, frames: 60 * 90, tail: 600, input: { W in
        if W.patrol.state.spotted == 0 { locoNear(W); return }
        W.ctl.loco = W.patrol.state.phase == "chase" && W.patrol.state.elapsed < 2.5
    }, done: { W in W.patrol.state.lost >= 1 })) },
    "patrol-rams": { ctx in corePlay(ctx, CoreScript(frames: 60 * 90, tail: 300, input: { W in
        if W.patrol.state.spotted == 0 { locoNear(W); return }
        W.ctl.loco = W.patrol.state.phase == "chase" && W.patrol.state.elapsed < 1.5
    }, done: { W in W.patrol.state.lost >= 1 })) },
    "patrol-rammed": { ctx in corePlay(ctx, CoreScript(frames: 60 * 120, input: { W in
        let ctl = W.ctl
        let s = W.patrol.state
        if s.phase == "patrol" && s.spotted == 0 && W.gap() < 18 { W.patrol.rammed(s.cop!); ctl.loco = true; ctl.ev("ram-scripted"); return }
        if s.phase == "chase" && ctl.rams == nil && s.elapsed > 3 {
            ctl.rams = 1
            W.patrol.rammed(s.cop!)
            W.patrol.rammed(W.taxi)
            ctl.ev("ram-scripted")
        }
        ctl.loco = s.phase == "chase" && s.elapsed < 1
        if s.phase == "chase" && s.elapsed > 5 && W.gap() < 7 { ctl.brake = true }
    }, done: { W in W.patrol.state.caught >= 1 })) },
    "patrol-hideout": { ctx in corePlay(ctx, CoreScript(frames: 60 * 90, input: { W in
        let ctl = W.ctl
        if ctl.frame == 10 { ctl.ev("hideout", [("called", .b(W.patrol.hideout()))]) }
        if W.patrol.state.spotted == 0 { locoNear(W); return }
        ctl.loco = false
        if W.patrol.state.phase == "chase" && W.patrol.state.elapsed > 2 && !ctl.hid {
            ctl.hid = true
            ctl.ev("hideout", [("called", .b(W.patrol.hideout()))])
        }
    }, done: { W in W.patrol.state.hid >= 1 && W.patrol.state.phase == "off" })) },
    "patrol-blocked": { ctx in corePlay(ctx, CoreScript(frames: 60 * 150, setup: { W in W.patrol.setCooldownRange(3, 4) }, input: { W in
        let ctl = W.ctl
        let f = ctl.frame
        let s = W.patrol.state
        ctl.block = f < 300 || (s.phase != "off" && s.legTime > 6) || (ctl.blockFrom != nil && s.phase != "off")
        if ctl.block && f >= 300 && ctl.blockFrom == nil { ctl.blockFrom = f }
        if s.phase == "off" && ctl.blockFrom != nil { ctl.blockFrom = nil; ctl.released += 1 }
        ctl.target = s.phase == "leaving" && ctl.released == 1 ? Spot(i: s.cop!.i, j: s.cop!.j) : nil
    }, done: { W in W.ctl.released >= 2 })) },
    "patrol-pursue": { ctx in corePlay(ctx, CoreScript(frames: 60 * 120, tail: 300, input: { W in
        let ctl = W.ctl
        let s = W.patrol.state
        if s.phase == "patrol" && s.legTime > 3 && ctl.entered == nil {
            ctl.entered = W.traffic.enterPolice(3, near: XZ(x: W.taxi.x, z: W.taxi.z))
            ctl.ev("entered", [("n", J.num(ctl.entered!))])
        }
        if ctl.entered != nil && !ctl.handed && ctl.frame > 0 {
            let fleet = W.traffic.policeCars.filter { !$0.patrol }
            if !ctl.asked {
                ctl.asked = true
                ctl.ev("pursue", [("cop", W.carIndex(W.patrol.pursueNearest(fleet.filter { hypot($0.x - W.taxi.x, $0.z - W.taxi.z) > 60 })))])
            }
            let got = W.patrol.pursueNearest(fleet)
            ctl.handed = got != nil
            ctl.ev("pursue", [("cop", W.carIndex(got))])
            for c in W.traffic.policeCars.filter({ !$0.patrol }) { W.traffic.retirePolice(c) }
        }
    }, done: { W in W.patrol.state.lost + W.patrol.state.caught >= 1 })) },
    // core.mjs: the traffic count ramp.
    "ramp-fri": { ctx in coreRamp(ctx, floor: 0, seconds: 420) },
    "ramp-mon": { ctx in coreRamp(ctx, floor: 0.4, seconds: 300) },
    "ramp-hard": { ctx in coreRamp(ctx, floor: 0.15, mode: "hard", seconds: 360, rerunAt: 60 * 200) },
]

