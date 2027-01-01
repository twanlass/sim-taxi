import Foundation
import simd

// The Swift side of tools/errandtrace.mjs: the same stick, the same tick, through Game/Errands.swift
// (main.js's glue round the drive-through, the pump, the depot's visit and the courier), written in
// the same shape. See that file's header for the run.
//   tools/errandtrace/build.sh
//   build/errand/errandtrace Data/sim.json Data/fares.json Data/opening.json Data/game.json tools/errandtrace/script.json > errand-native.jsonl
//   node tools/errandtrace.mjs --diff errand-web.jsonl errand-native.jsonl     (from the repo root)

indirect enum J {
    case n(Double), i(Int), s(String), b(Bool), null, a([J]), o([(String, J)])
    func write(_ out: inout String) {
        switch self {
        case .n(let v): out += v.isFinite ? "\(v)" : (v > 0 ? "1e308" : "-1e308")
        case .i(let v): out += String(v)
        case .s(let v): out += "\"\(v)\""
        case .b(let v): out += v ? "true" : "false"
        case .null: out += "null"
        case .a(let v):
            out += "["
            for (k, x) in v.enumerated() { if k > 0 { out += "," }; x.write(&out) }
            out += "]"
        case .o(let v):
            out += "{"
            for (k, x) in v.enumerated() { if k > 0 { out += "," }; out += "\"\(x.0)\":"; x.1.write(&out) }
            out += "}"
        }
    }
}
func v3(_ p: SIMD3<Double>) -> J { .a([.n(p.x), .n(p.y), .n(p.z)]) }
var buffer = ""
func emit(_ row: [(String, J)]) {
    J.o(row).write(&buffer)
    buffer += "\n"
}

let args = CommandLine.arguments
let net = try RoadNet.load(URL(fileURLWithPath: args[1]))
cityNet = net
try FareCity.load(URL(fileURLWithPath: args[2]))
// The buildings' tap cast against three's (Data/fares.json `tapProbe`, tools/farestate.mjs): every
// ray's first building and its depth. To stderr, so the trace itself is unchanged.
do {
    let look = -simd_normalize(SIMD3<Double>(1, 0.92, 1))
    var wrong = 0, worst = 0.0
    for r in FareCity.tapProbe {
        let first = Errands.buildingHits(r.o, look).first
        if first?.kind != r.kind { wrong += 1; continue }
        if let a = first?.depth, let b = r.depth { worst = max(worst, abs(a - b)) }
    }
    FileHandle.standardError.write("tap probe: \(FareCity.tapProbe.count) rays, \(wrong) on a different building, worst depth \(worst)\n".data(using: .utf8)!)
}
let data = try OpeningData.load(URL(fileURLWithPath: args[3]))
let game = try GameData.load(URL(fileURLWithPath: args[4]))

struct Step { var f: Int; var stick: StickVector??; var pedal: String??; var hp: Double?; var at: [Double]? }
let scriptRoot = try JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: args[5]))) as! [String: Any]
let frames = scriptRoot["frames"] as! Int
let steps: [Step] = (scriptRoot["steps"] as! [[String: Any]]).map { s in
    let d = { (v: Any?) -> Double in (v as? NSNumber)?.doubleValue ?? 0 }
    var step = Step(f: s["f"] as! Int)
    if let st = s["stick"] {
        if let a = st as? [Any] { step.stick = .some(StickVector(dx: d(a[0]), dy: d(a[1]), len: jsHypot(d(a[0]), d(a[1])))) }
        else { step.stick = .some(nil) }
    }
    if let p = s["pedal"] { step.pedal = .some(p as? String) }
    if let h = s["hp"] { step.hp = d(h) }
    if let a = s["at"] as? [Any] { step.at = a.map { d($0) } }
    return step
}
var stepsAt: [Int: [Step]] = [:]
for s in steps { stepsAt[s.f, default: []].append(s) }

let CITY_SEED = 296
let RUN_SEED = CITY_SEED
let VIEW_W = 852.0
let VIEW_H = 393.0
let dt = 1.0 / 60
let aspect = VIEW_W / VIEW_H

// The camera: tools/freetrace.mjs's, steerToScreen in closed form.
let landscapeFit = VIEW_H / (2 * PLAY_ZOOM * PHONE_PX_PER_UNIT)
let INV_ROOT2 = 1 / 2.0.squareRoot()
let SIN_ELEV_T = 0.92 / (1 + 0.92 * 0.92 + 1).squareRoot()
let PPU = VIEW_H / (2 * (PLAY_ZOOM * (landscapeFit * (1 / QUARTER_VIEW.zoom))))
func steerToScreen(_ dx: Double, _ dz: Double) -> ScreenXY {
    ScreenXY(x: (dx - dz) * INV_ROOT2 * PPU, y: (dx + dz) * (SIN_ELEV_T * INV_ROOT2) * PPU)
}

let traffic = Traffic(net: net, rng: Rng(RUN_SEED + 44), count: 24, maxCars: 24, truckChance: TRUCK_CHANCE, minTrucks: 1, classicChance: CLASSIC_CHANCE)
setBridgeStunt(nil)
let taxi = traffic.taxi
taxi.hp = TAXI_HP
let controller = CityCamera(aspect: aspect, zoom: PLAY_ZOOM, target: XZ(x: 0, z: 0))
let boost = Boost()
var evLog: [J] = []
func ev(_ e: String, _ more: [(String, J)] = []) { evLog.append(.o([("e", .s(e))] + more)) }
var doorShown = 0.0

// The fare board, stubbed as the web's is: no riders, one drop-off made, a till from $60.
var money = 60.0

var stick: StickVector? = nil
var pedal: String? = nil
var brakeHeld = false
let freeDrive = FreeDrive(
    taxi: taxi,
    stick: { stick == nil || stick!.len < STICK_DEAD_ZONE ? nil : stick },
    toScreen: steerToScreen,
    live: { taxi.pendingTarget == nil && !taxi.crashed },
    assist: true, net: net, edges: game.edges, boxes: game.boxes, posts: game.posts, capsules: game.capsules,
    locoHeld: { boost.isActive() && !taxi.staged },
    gasHeld: { boost.state.held && !taxi.staged },
    drawbridge: { nil })
let site = data.garage!
let opening = Opening(site: site, setDoor: { doorShown = $0 }, taxi: taxi, cars: { traffic.cars }, controller: controller,
                      aspect: { aspect }, playZoom: PLAY_ZOOM, restFraming: { XZ(x: taxi.x, z: taxi.z) },
                      onDrop: { ev("drop") }, onClear: { ev("clear") },
                      workshop: (start: { ev("workshop-start") }, stop: { ev("workshop-stop") }))
opening.settle()
controller.cutTo(taxi.x, taxi.z, PLAY_ZOOM, 0, aspect)

let errands = Errands(runSeed: RUN_SEED, taxi: taxi, cars: { traffic.cars }, garage: data.garage, burger: data.burger, gas: data.gas,
                      foodPickups: data.foodPickups)
var repairUsed = false
errands.board = Errands.Board(
    money: { money }, delivered: { 1 }, over: { false }, concealed: { false }, fareSpots: { [] },
    charge: { amount in let taken = min(amount, money); money -= taken; return taken },
    credit: { money += $0 }, riding: { false }, directRider: {})
errands.hooks = Errands.Hooks(
    freeActive: { freeDrive.active() }, getaway: { false }, raceBusy: { false }, opening: { opening },
    tankMissing: { max(0, 1 - (boost.state.fuel + boost.state.pending) / BOOST_DURATION) },
    topUp: { ev("topup", [("amount", .n($0))]) },
    gasBoost: { ev("gas-boost") },
    flyEnergy: { ev("topup", [("amount", .n($0))]) },
    repaired: { ev("repaired") },
    holdFareClocks: { ev("hold-clocks", [("held", .b(opening.visiting()))]) },
    hideout: { ev("hideout") })
func parcelJ(_ p: ParcelSystem.Parcel) -> J {
    .o([("pi", .i(p.pickup.i)), ("pj", .i(p.pickup.j)), ("di", .i(p.dropoff.i)), ("dj", .i(p.dropoff.j)), ("kind", .s(p.kind)),
        ("value", .n(p.value)), ("stage", .s(p.stage))])
}
errands.onCue = { c in
    switch c {
    case .haptic(let name): ev("haptic", [("name", .s(name))])
    case .earning(let amount): ev("earning", [("amount", .n(amount))])
    case .label(let text): ev("label", [("text", .s(text))])
    case .cargo(let kind, let at, _):
        ev("cargo", [("kind", kind == nil ? .null : .s(kind!)), ("at", at == nil ? .null : .a([.n(at!.x), .n(at!.y), .n(at!.z), .n(at!.yaw)]))])
    case .flash: ev("flash"); taxiFlash.flash()
    case .repairTaken: ev("depot-call-hide"); repairUsed = true
    case .spawned(let p): ev("spawned", [("p", parcelJ(p))])
    }
}

func lotOut(_ lot: DriveThru) -> J {
    .o([("clock", .n(lot.clock)), ("served", .i(lot.served)), ("ticket", lot.ticket == nil ? .null : .s(lot.ticket!.stage)),
        ("queue", .a(lot.queue.map { q in .o([("s", .n(q.s)), ("v", .n(q.v)), ("next", .i(q.next)), ("wait", .n(q.wait)),
                                              ("dwell", .n(q.dwell)), ("held", .n(q.held)), ("taxi", .b(q.car === taxi))]) }))])
}
func runOut(_ r: BurgerRun) -> J {
    .o([("stage", .s(r.state.stage)), ("clock", .n(r.state.clock)), ("tries", .i(r.state.tries)), ("paid", .b(r.state.paid)),
        ("back", .b(r.state.handBack != nil))])
}
func pinOut(_ pin: ParcelPin) -> J {
    .o([("vis", .b(pin.visible)), ("pos", v3(pin.position)), ("postScale", .n(pin.postScale)),
        ("ringVis", .b(pin.ring.visible)), ("ringScale", .n(pin.ring.scale))])
}

var driveThruVoice = false
let taxiFlash = TaxiFlash()
for f in 0..<frames {
    for s in stepsAt[f] ?? [] {
        if let st = s.stick { stick = st }
        if let hp = s.hp { taxi.hp = hp }
        if let at = s.at { freeDrive.place(at[0], at[1], at[2]) }
        if let p = s.pedal, p != pedal {
            if pedal == "gas" { boost.release() }
            if pedal == "brake" { brakeHeld = false }
            pedal = p
            if pedal == "gas" {
                brakeHeld = false
                taxi.stalled = false
                if boost.press() && !taxi.crashed { taxi.wheelieT = 0 }
            } else if pedal == "brake" {
                brakeHeld = true
                boost.release()
            }
        }
    }
    boost.update(dt)
    boost.state.fuel = BOOST_DURATION
    boost.setTrickle(false)
    taxi.boost = boost.isEngaged() && !taxi.staged
    taxi.boostEasing = boost.isCoolingDown()
    taxi.braking = brakeHeld || errands.depotHoldsTaxi()
    opening.update(dt)
    errands.beforeTraffic(dt)
    let inLot = errands.burgerHoldsTaxi()
    if inLot && !driveThruVoice { driveThruVoice = true; ev("speaker", [("on", .b(true))]) }
    if !inLot && driveThruVoice { driveThruVoice = false; ev("speaker", [("on", .b(false))]) }
    freeDrive.update(dt)
    taxi.stickNudge = 0
    traffic.update(dt)
    if taxi.detoured && taxi.pendingTarget != nil { ev("detoured") }
    errands.afterTraffic()
    if !opening.running() { errands.afterFares(dt) }
    taxiFlash.update(dt)
    if opening.holdsCamera() { opening.frameCamera(dt) } else { controller.followXZ(taxi.x, taxi.z, dt, 3.2, aspect) }
    controller.apply(aspect)

    let lots = errands
    let depot = errands.depotRun!
    let parcels = errands.parcels
    let pending: J = taxi.pendingTarget == nil ? .null : .a([.i(taxi.pendingTarget!.i), .i(taxi.pendingTarget!.j)])
    let row: [(String, J)] = [
        ("f", .i(f)),
        ("taxi", .o([("x", .n(taxi.x)), ("z", .n(taxi.z)), ("yaw", .n(taxi.yaw)), ("v", .n(taxi.v)), ("hp", .n(taxi.hp ?? 0)),
                     ("staged", .b(taxi.staged)), ("state", .s(taxi.state)), ("d", .i(taxi.d)), ("i", .i(taxi.i)), ("j", .i(taxi.j)),
                     ("route", .a(taxi.route.map { .i($0) })), ("pending", pending), ("parked", .b(taxi.parked)),
                     ("braking", .b(taxi.braking)), ("free", .b(freeDrive.active()))])),
        ("opening", .o([("phase", .s(opening.phase())), ("visiting", .b(opening.visiting())), ("holds", .b(opening.holdsCamera())),
                        ("door", .n(doorShown))])),
        ("lots", .o([("burger", lotOut(lots.burgerLot!)), ("gas", lotOut(lots.gasLot!))])),
        ("runs", .o([("burger", runOut(lots.burgerRun!)), ("gas", runOut(lots.gasRun!)),
                     ("depot", .o([("active", .b(depot.state.active)), ("clock", .n(depot.state.clock)), ("tries", .i(depot.state.tries)),
                                   ("approached", .b(depot.state.approached)), ("holding", .b(depot.state.holding)),
                                   ("held", .n(depot.state.held)), ("back", .b(depot.state.handBack != nil))]))])),
        ("canRepair", .b(errands.canRepair())), ("repairUsed", .b(repairUsed)),
        ("parcels", .o([("elapsed", .n(parcels.state.elapsed)), ("delivered", .i(parcels.state.delivered)), ("earned", .n(parcels.state.earned)),
                        ("next", .n(parcels.state.nextSpawnAt)), ("list", .a(parcels.state.parcels.map(parcelJ))),
                        ("pickup", pinOut(parcels.slots[0].pickup)), ("dropoff", pinOut(parcels.slots[0].dropoff))])),
        ("money", .n(money)),
        ("flash", .n(taxiFlash.level)),
        ("events", .a(evLog)),
    ]
    let any = !evLog.isEmpty
    evLog.removeAll()
    if f % 3 == 0 || any { emit(row) }
}
FileHandle.standardOutput.write(buffer.data(using: .utf8)!)
