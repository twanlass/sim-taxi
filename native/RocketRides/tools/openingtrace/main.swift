import Foundation
import simd

// The Swift side of tools/openingtrace.mjs: the same sections, seeds and scripted run, in the same
// shape. See that file's header for what each section covers.
//   tools/openingtrace/build.sh && build/opening/openingtrace Data/sim.json Data/fares.json Data/opening.json > opening-native.jsonl

indirect enum J {
    case n(Double), i(Int), s(String), b(Bool), null, a([J]), o([(String, J)])
    func write(_ out: inout String) {
        switch self {
        case .n(let v):
            // The web's `num`: a non-finite number goes out as ±1e308.
            let x = v.isFinite ? v : (v > 0 ? 1e308 : -1e308)
            if x == x.rounded() && abs(x) < 1e15 { out += String(Int(x)) } else { out += "\(x)" }
        case .i(let v): out += String(v)
        case .s(let v):
            out += "\""
            for ch in v.unicodeScalars {
                switch ch {
                case "\"": out += "\\\""
                case "\\": out += "\\\\"
                case "\n": out += "\\n"
                default:
                    if ch.value < 0x20 || ch.value > 0x7e { out += String(format: "\\u%04x", ch.value) } else { out.unicodeScalars.append(ch) }
                }
            }
            out += "\""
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
func n(_ x: Double?) -> J { x == nil ? .null : .n(x!) }
func xz(_ p: XZ?) -> J { p == nil ? .null : .o([("x", .n(p!.x)), ("z", .n(p!.z))]) }
func v3(_ p: SIMD3<Double>) -> J { .a([.n(p.x), .n(p.y), .n(p.z)]) }
func fl(_ a: [Float]) -> J { .a(a.map { .n(Double($0)) }) }
/// `px` on a style string printed with `toFixed(1)`: the numbers as they read back.
func fixed1(_ v: Double) -> J { .n(Double(String(format: "%.1f", v))!) }
var buffer = ""
buffer.reserveCapacity(1 << 24)
func flush() { FileHandle.standardOutput.write(buffer.data(using: .utf8)!); buffer.removeAll(keepingCapacity: true) }
func emit(_ row: [(String, J)]) {
    J.o(row).write(&buffer)
    buffer += "\n"
    if buffer.utf8.count > (1 << 23) { flush() }
}

let args = CommandLine.arguments
let net = try RoadNet.load(URL(fileURLWithPath: args.count > 1 ? args[1] : "Data/sim.json"))
cityNet = net
try FareCity.load(URL(fileURLWithPath: args.count > 2 ? args[2] : "Data/fares.json"))
// The web side installs no sightline field (tools/openingtrace.mjs's header), so every corner counts
// as seen here too. The load above installs the live game's: on city 71624 that hid nothing the
// opening reached for, and on 296 it hides three corners a package may take.
Sightline.clearCityOccluders()
let data = try OpeningData.load(URL(fileURLWithPath: args.count > 3 ? args[3] : "Data/opening.json"))
let seed = 296
let run = seed
let every = 6
let VW = 874.0
let VH = 402.0
let site = data.garage!
let burgerAt = data.burger!
let gasAt = data.gas!

// --- pure ------------------------------------------------------------------------------------------
do {
    func sample(_ total: Double, _ at: (Double) -> XZ, _ t: (Double) -> XZ) -> J {
        .a([0, 0.25, 0.5, 0.75, 1].map { k in .o([("at", xz(at(total * k))), ("t", xz(t(total * k)))]) })
    }
    let exit = exitPath(site)
    let near = entryPath(site)!
    let far = entryPath(site, "far")!
    func entry(_ p: EntryPath) -> J {
        .o([("total", .n(p.total)), ("mouth", xz(p.mouth)), ("kerb", .n(p.filletLength)), ("signal", .s(p.signal)),
            ("s", sample(p.total, p.at, p.tangentAt))])
    }
    emit([("sec", .s("pure")), ("f", .i(0)), ("what", .s("paths")),
          ("exit", .o([("total", .n(exit.total)), ("s", sample(exit.total, exit.at, exit.tangentAt))])),
          ("near", entry(near)), ("far", entry(far))])
    let lines0 = ["Tap the {garage} for repairs", "Welcome to {Dub Burger}.", "A {:robotaxi} took it", "No {:nope} here", "{a}{b} c", "plain", ""]
    emit([("sec", .s("pure")), ("f", .i(1)), ("what", .s("parseLine")), ("lines", .a(lines0.map { l in
        let p = parseLine(l, icons: true)
        return .o([("text", .s(String(p.text))), ("runs", .a(p.runs.map { r in
            .o([("s", .i(r.s)), ("e", .i(r.e)), ("hl", .b(r.hl)), ("icon", r.icon == nil ? .null : .s(r.icon!))]) }))])
    }))])
    let insets = SpeechInsets()
    var places: [J] = []
    for tag in [false, true] {
        var x = -300.0
        while x <= VW + 300 {
            var y = -200.0
            while y <= VH + 200 {
                let p = placeSpeech(SIMD2(x, y), tag ? 24 : 240, tag ? 24 : 56, VW, VH, insets, tag: tag)
                places.append(.a([.n(p.left), .n(p.top), .n(p.px), .n(p.py), .n(p.angle), .i(p.onScreen ? 1 : 0)]))
                y += 67
            }
            x += 147
        }
    }
    emit([("sec", .s("pure")), ("f", .i(2)), ("what", .s("placeSpeech")), ("places", .a(places))])
    let docked: [J] = [(240.0, 56.0, 0.0), (900, 80, 30), (240, 56, 64)].map { (w, h, o) in
        let p = placeDocked(w, h, VW, VH - 230, insets, o)
        return .a([.n(p.left), .n(p.top)])
    }
    let rand = data.garageRand
    let hashes: [J] = [(0.0, 0.0), (1.5, -2.25), (rand, 0.5), (3, rand)].map { .n(hash01($0.0, $0.1)) }
    let offs: [J] = [(10.0, 10.0, false), (-30, 10, false), (-30, 10, true), (900, 10, false), (400, 430, true), (400, 417, false)]
        .map { .b(isCarOffScreen($0.0, $0.1, 21.4, VW, VH, $0.2)) }
    emit([("sec", .s("pure")), ("f", .i(3)), ("what", .s("misc")), ("docked", .a(docked)),
          ("pie", .a([-1, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map { .s(pieWedge($0)) })), ("hash", .a(hashes)), ("off", .a(offs))])
    let paths: [[PathPoint]] = [
        [(0, 0), (10, 0), (20, 0)],
        [(0, 0), (10, 0), (10, 10), (0, 10)],
        [(0, 0), (10, 0), (10.4, 0.3), (10.6, 0.9), (10.4, 1.5), (10, 1.8), (0, 1.8)],
        [(0, 0), (5, 0), (5, 0), (5, 5), (5.01, 5.01), (-3, 9)],
        [(0, 0), (4, 0), (0.2, 0.1)],
    ].map { $0.map { PathPoint(x: $0.0, z: $0.1) } }
    let bands: [J] = paths.flatMap { p in [1.7, 2.21].map { hw in
        J.a(bandTriangles(p, hw).flatMap { tri in tri.flatMap { v in [J.i(v.k), .n(v.ox), .n(v.oz), .n(v.side)] } }) } }
    emit([("sec", .s("pure")), ("f", .i(4)), ("what", .s("band")), ("bands", .a(bands))])
}

// --- run -------------------------------------------------------------------------------------------
let dt = 1.0 / 60
let aspect = { VW / VH }
let traffic = Traffic(net: net, rng: Rng(run + 44), count: 24, maxCars: 24, truckChance: TRUCK_CHANCE, minTrucks: 1, classicChance: CLASSIC_CHANCE)
let taxi = traffic.taxi
let controller = CityCamera(aspect: aspect(), zoom: PLAY_ZOOM, target: XZ(x: 0, z: 0))
controller.apply(aspect())
func project(_ x: Double, _ y: Double, _ z: Double) -> SIMD2<Double> {
    let p = controller.project(SIMD3(x, y, z))
    return SIMD2((p.x * 0.5 + 0.5) * VW, (-p.y * 0.5 + 0.5) * VH)
}
var evLog: [J] = []
func ev(_ e: String, _ more: [(String, J)] = []) { evLog.append(.o([("e", .s(e))] + more)) }

func routeTo(_ target: RouteTarget, _ onto: Int?, _ via: (i: Int, j: Int)?) -> Bool {
    let origin = planOrigin(taxi)
    let onto = onto ?? target.onto
    let found = onto != nil ? findRouteOnto(origin, (target.i, target.j), onto!) : findRoute(origin, (target.i, target.j))
    guard let r = found else { return false }
    taxi.route = carryOn(r, (target.i, target.j), nil, origin.d).route
    taxi.routeConsumed = false
    taxi.lateTurn = nil
    taxi.pendingRoute = target
    taxi.parked = false
    return true
}
@discardableResult func routeTo(_ target: RouteTarget) -> Bool { routeTo(target, nil, nil) }

let garage = Garage(rand: data.garageRand, lap: data.neonLap, neonColor: data.neonColor)
garage.useDoor(rest: data.doorRest, head: data.doorHead)
let opening = Opening(site: site, setDoor: { garage.setDoor($0) }, taxi: taxi, cars: { traffic.cars }, controller: controller,
                      aspect: aspect, playZoom: PLAY_ZOOM, restFraming: { XZ(x: taxi.x, z: taxi.z) },
                      onDrop: { ev("drop") }, onClear: { ev("clear") },
                      workshop: (start: { ev("workshop-start") }, stop: { ev("workshop-stop") }))
let burgerLot = DriveThru(site: burgerAt, cars: { traffic.cars }, rng: Rng(run + 311))
let gasLot = DriveThru(site: gasAt, cars: { traffic.cars }, rng: Rng(run + 319), enterChance: 0.2,
                       dwells: DriveThru.Dwells(ambient: [4.0], taxi: [2.4]), serveOnArrival: true)
let burgerRun = BurgerRun(site: burgerAt, lot: burgerLot, taxi: taxi, routeTo: routeTo,
                          onServed: { ev("burger-served") }, onFinish: { back in ev("burger-finish"); routeTo(back) })
let gasRun = BurgerRun(site: gasAt, lot: gasLot, taxi: taxi, routeTo: routeTo,
                       onServed: { ev("gas-served") }, onFinish: { back in ev("gas-finish"); routeTo(back) })
var depotRun: DepotRun! = nil
var inside: (left: Int, resume: (Bool) -> Void)?
let SHOP_FRAMES = 90
depotRun = DepotRun(site: site, mouth: entryPath(site)!.mouth, farMouth: entryPath(site, "far")?.mouth, cars: { traffic.cars }, taxi: taxi,
                    routeTo: routeTo, onArrive: { s0, back, side, free in
    if !opening.enter(s0, onRepair: { ev("repair") }, onShop: { resume in
        ev("shop")
        inside = (SHOP_FRAMES, resume)
    }, onRelease: {
        ev("release")
        if taxi.pendingRoute == nil, let back { routeTo(back) }
    }, onDone: { ev("visit-done") }, side: side) { return false }
    ev("arrive", [("s0", .n(s0)), ("side", .s(side)), ("free", .b(free))])
    taxi.pendingRoute = nil
    return true
})
let parcels = ParcelSystem(rng: Rng(run + 255), foodPickups: data.foodPickups)
let routeLine = RouteLine()
let marker = TaxiMarker(project: project, taxi: taxi)
let depotCall = DepotCall(project: project, site: site, onEdgeTap: { true }, edgeTappable: { true })
let orderTalk = OrderTalk(project: project, site: burgerAt)

/// The two style strings the web reads back: set on the first placement and left as they were.
final class Shown { var tag: [Double]? = nil; var card: [Double]? = nil }
let depotShown = Shown()
let orderShown = Shown()
func bubble(_ b: SpeechModel, _ seen: Shown) -> J {
    if let t = b.tag { seen.tag = [t.left, t.top] }
    if b.open || b.closing { seen.card = [b.cardLeft, b.cardTop] }
    return .o([("hidden", .b(b.hidden)), ("open", .b(b.open)), ("typing", .b(b.open && b.isTyping())), ("closing", .b(b.closing)),
               ("tagOnly", .b(b.tagOnly)), ("quest", .b(b.tagQuest)), ("title", .s(b.title)), ("typed", .i(b.shown)),
               ("tag", .o([("px1", seen.tag == nil ? .null : .a(seen.tag!.map(fixed1)))])),
               ("card", .o([("px1", seen.card == nil ? .null : .a(seen.card!.map(fixed1)))])), ("edge", .b(b.edgeLive))])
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
    .o([("vis", .b(pin.visible)), ("pos", v3(pin.position)), ("post", v3(pin.postPosition)), ("postScale", .n(pin.postScale)),
        ("ringVis", .b(pin.ring.visible)), ("ringScale", .n(pin.ring.scale)),
        ("rotY", .n(pin.standing?.rotationY ?? 0)), ("posY", .n(pin.standing?.positionY ?? 0))])
}
func parcelJ(_ p: ParcelSystem.Parcel) -> J {
    .o([("pi", .i(p.pickup.i)), ("pj", .i(p.pickup.j)), ("di", .i(p.dropoff.i)), ("dj", .i(p.dropoff.j)), ("kind", .s(p.kind)), ("value", .n(p.value))])
}

var phase = 0
var sent = false
var wait = 0.0
var tail = 0.0
var routed5 = false
var wasHold = false
var frame = 0
var samples = 0
while frame < 60 * 900 && phase < 7 {
    defer { frame += 1 }
    garage.update(dt)
    if let now = inside {
        inside!.left -= 1
        if now.left == 1 {
            inside = nil
            taxi.noseReach = TAXI_NOSE_BAR
            now.resume(true)
        }
    }
    opening.update(dt)
    burgerLot.update(dt)
    gasLot.update(dt)
    burgerRun.update(dt)
    gasRun.update(dt)
    let hold = burgerRun.holdsTaxi()
    if hold && !wasHold { orderTalk.start() }
    wasHold = hold
    depotRun.update(dt)
    taxi.braking = depotRun.holdsTaxi()
    traffic.update(dt)
    if opening.holdsCamera() { opening.frameCamera(dt) } else { controller.followXZ(taxi.x, taxi.z, dt, 3.2, aspect()) }
    controller.apply(aspect())
    orderTalk.update(dt, over: false)
    depotCall.update(dt, over: false, mark: phase == 4 && !opening.visiting())
    if phase >= 1 {
        for e in parcels.update(dt, taxi, fareSpots: [], delivered: 1, over: false, concealed: false) {
            switch e {
            case .spawned(let p):
                evLog.append(.o([("e", .s("spawned")), ("p", parcelJ(p)), ("at", .null)]))
                if phase == 1 { routeTo(p.pickupTarget) }
            case .pickup(let p):
                evLog.append(.o([("e", .s("pickup")), ("p", parcelJ(p)), ("at", .null)]))
                if phase == 1 || phase == 5 { routeTo(p.dropoffTarget) }
            case .delivered(let p):
                evLog.append(.o([("e", .s("delivered")), ("p", parcelJ(p)), ("at", .null)]))
                if taxi.pendingRoute === p.dropoffTarget { taxi.route = []; taxi.pendingRoute = nil }
                if phase == 1 || phase == 5 { phase += 1; wait = 0; sent = false }
            case .loaded(let at):
                evLog.append(.o([("e", .s("loaded")), ("p", .null), ("at", .o([("cargo", .s(at.cargo)), ("x", .n(at.x)), ("y", .n(at.y)),
                                                                                ("z", .n(at.z)), ("yaw", .n(at.yaw))]))]))
            }
        }
    }
    if let pending = taxi.pendingTarget {
        routeLine.update(pendingTarget: Spot(i: pending.i, j: pending.j),
                         path: routePath(taxi, taxi.route, endAt: taxi.pendingRoute?.endAt), dt)
    } else { routeLine.hide() }
    marker.update(phase >= 1)

    if phase == 0 {
        if opening.phase() == "done" { phase = 1; depotCall.show() }
    } else if phase >= 2 && phase <= 4 {
        wait += dt
        if wait >= 2 {
            if !sent { sent = phase == 2 ? gasRun.send() : phase == 3 ? burgerRun.send() : depotRun.send() }
            else {
                let active = phase == 2 ? gasRun.active() : phase == 3 ? burgerRun.active() : depotRun.active()
                if !active && opening.phase() == "done" { phase += 1; sent = false; wait = 0 }
            }
        }
    } else if phase == 5 {
        if !routed5, let p = parcels.state.parcels.first {
            parcels.acknowledge(p, true)
            routeTo(p.stage == "waiting" ? p.pickupTarget : p.dropoffTarget)
            routed5 = true
        }
    } else if phase == 6 {
        tail += dt
        if tail >= 5 { phase = 7 }
    }

    if !evLog.isEmpty { emit([("sec", .s("run")), ("f", .i(frame)), ("events", .a(evLog))]); evLog.removeAll() }
    if frame % every != 0 { continue }
    samples += 1
    let full = samples % 10 == 1
    let u = routeLine.u
    let g = routeLine.geometry
    let nv = routeLine.visible ? g.positions.count / 3 : 0
    let slot = parcels.slots[0]
    let door = garage.doorPositions
    let neon = garage.neonColors
    func mean(_ a: [Float]) -> J { .a([.n(a.reduce(0.0) { $0 + Double($1) } / Double(a.count))]) }
    var dist: [Float] = []
    var side: [Float] = []
    for k in 0..<nv { dist.append(g.colors[k * 3]); side.append(g.colors[k * 3 + 1]) }
    let pending: J = taxi.pendingTarget == nil ? .null : .a([.i(taxi.pendingTarget!.i), .i(taxi.pendingTarget!.j)])
    emit([("sec", .s("run")), ("f", .i(frame)), ("phase", .i(phase)),
          ("taxi", .o([("x", .n(taxi.x)), ("z", .n(taxi.z)), ("yaw", .n(taxi.yaw)), ("v", .n(taxi.v)), ("kerbLift", .n(taxi.kerbLift)),
                       ("staged", .b(taxi.staged)), ("signal", taxi.stageSignal == nil ? .null : .s(taxi.stageSignal!)),
                       ("pitchV", .n(taxi.pitchV)), ("d", .i(taxi.d)), ("i", .i(taxi.i)), ("j", .i(taxi.j)), ("state", .s(taxi.state)),
                       ("route", .a(taxi.route.map { .i($0) })), ("parked", .b(taxi.parked)), ("pending", pending)])),
          ("cam", .o([("x", .n(controller.state.target.x)), ("z", .n(controller.state.target.z)), ("zoom", .n(controller.state.zoom))])),
          ("opening", .o([("phase", .s(opening.phase())), ("running", .b(opening.running())), ("visiting", .b(opening.visiting())),
                          ("holds", .b(opening.holdsCamera()))])),
          ("garage", .o([("signYaw", .n(garage.signYaw)), ("lamp", .n(garage.lampLevel)), ("glow", .n(garage.lampLit ? 1 : 0)),
                         ("door", .o([("m", full ? fl(door) : mean(door))])), ("neon", .o([("m", full ? fl(neon) : mean(neon))]))])),
          ("lots", .o([("burger", lotOut(burgerLot)), ("gas", lotOut(gasLot))])),
          ("runs", .o([("burger", runOut(burgerRun)), ("gas", runOut(gasRun)),
                       ("depot", .o([("active", .b(depotRun.state.active)), ("clock", .n(depotRun.state.clock)), ("tries", .i(depotRun.state.tries)),
                                     ("approached", .b(depotRun.state.approached)), ("holding", .b(depotRun.state.holding)),
                                     ("held", .n(depotRun.state.held)), ("back", .b(depotRun.state.handBack != nil))]))])),
          ("parcels", .o([("elapsed", .n(parcels.state.elapsed)), ("delivered", .i(parcels.state.delivered)), ("earned", .n(parcels.state.earned)),
                          ("next", .n(parcels.state.nextSpawnAt)),
                          ("list", .a(parcels.state.parcels.map { p in .o([("stage", .s(p.stage)), ("kind", .s(p.kind)), ("value", .n(p.value)),
                                                                           ("blocks", .i(p.blocks)), ("ti", .i(p.target.i)), ("tj", .i(p.target.j))]) })),
                          ("pickup", pinOut(slot.pickup)), ("dropoff", pinOut(slot.dropoff)),
                          ("flight", .o([("vis", .b(slot.flightVisible)), ("pos", v3(slot.flightPosition)), ("scale", .n(slot.flightScale)),
                                         ("rotY", .n(slot.flightBox.rotationY)), ("posY", .n(slot.flightBox.positionY))]))])),
          ("band", .o([("visible", .b(routeLine.visible)), ("n", .i(nv)), ("time", .n(u.time)), ("length", .n(u.length)),
                       ("headGap", .n(u.headGap)), ("fadeHead", .n(u.fadeHead)), ("fadeTail", .n(u.fadeTail)), ("reveal", .n(u.reveal)),
                       ("grab", .n(u.grab)), ("stop", .n(u.stop)), ("chevron", .n(u.chevron)), ("opacity", .n(u.opacity)),
                       ("pos", .o([("m", fl(Array(g.positions.prefix(nv * 3))))])), ("dist", .o([("m", fl(dist))])),
                       ("side", .o([("m", fl(side))]))])),
          ("marker", .o([("on", .b(marker.on)), ("at", .o([("px1", .a([fixed1(marker.x), fixed1(marker.y)]))]))])),
          ("depotCall", .o([("open", .b(depotCall.state.open)), ("marked", .b(depotCall.state.marked)), ("bubble", bubble(depotCall.bubble, depotShown))])),
          ("orderTalk", .o([("open", .b(orderTalk.open)), ("bubble", bubble(orderTalk.bubble, orderShown))]))])
}
emit([("sec", .s("run")), ("f", .i(frame)), ("end", .b(true)), ("phase", .i(phase))])

// --- door ------------------------------------------------------------------------------------------
do {
    var calls: [J] = []
    let taxiDoor = TaxiDoor(setDoor: { side, angle in calls.append(.a([.n(side), .n(angle)])) })
    let a = Fare(slot: FareSlot(index: 0), stage: "waiting", target: Spot(i: 0, j: 0), pickup: Spot(i: 0, j: 0))
    a.boardingSide = 1
    let b = Fare(slot: FareSlot(index: 1), stage: "waiting", target: Spot(i: 0, j: 0), pickup: Spot(i: 0, j: 0))
    b.boardingSide = -1
    for f in 0..<240 {
        var fare: Fare? = nil
        if f >= 5 && f < 59 { a.boarding = Double(f - 5) / 60; fare = a }
        if f >= 64 && f < 118 { b.boarding = Double(f - 64) / 60; fare = b }
        if f >= 150 && f < 180 { a.boarding = 0.5 + Double(f - 150) / 60; fare = a }
        taxiDoor.update(dt, fare)
        emit([("sec", .s("door")), ("f", .i(f)), ("calls", .a(calls))])
        calls.removeAll()
    }
}

// --- pointers --------------------------------------------------------------------------------------
do {
    var taps: [(Double, Double)] = []
    let pointers = FarePointerModel(project: { controller.project($0) }, pinLocation: cornerFor, viewport: { (VW, VH) },
                                    onTap: { taps.append(($0, $1)) }, tappable: { true }, edgeMargin: 72)
    func mk(_ index: Int, _ i: Int, _ j: Int) -> Fare {
        Fare(slot: FareSlot(index: index), stage: "waiting", target: Spot(i: i, j: j), pickup: Spot(i: i, j: j))
    }
    let fares = [mk(2, 0, 0), mk(0, 4, 5), mk(1, 2, 3)]
    fares[2].stand = XZ(x: lineX(2) + 3, z: lineZ(3) - 3)
    let stops = [(0, 0), (5, 6), (0, 6), (2, 3), (5, 0)]
    var colours: [Int: String] = [:]
    var shownColour: [Int: String] = [:]
    for f in 0..<600 {
        let (si, sj) = stops[(f / 120) % stops.count]
        controller.focusOn(lineX(si), lineZ(sj), PLAY_ZOOM, dt, aspect())
        controller.apply(aspect())
        for (k, fare) in fares.enumerated() { fare.slot.marker.setFill(max(0, 1 - Double(f) / Double(300 + 100 * k))) }
        if f == 400 { fares[1].stage = "riding" }
        let aboard = fares.first { $0.stage == "riding" }
        pointers.update(aboard, fares.filter { $0.stage == "waiting" }) { "#c00\($0.slot.index)0\($0.slot.index)" }
        if f % 3 != 0 { continue }
        let knocks = pointers.arrows.reduce(0) { $0 + $1.knockEvents }
        _ = colours
        emit([("sec", .s("pointers")), ("f", .i(f)), ("knocks", .i(knocks)), ("canTap", .b(pointers.interactive)),
              ("arrows", .a(pointers.arrows.enumerated().map { (k, el) in
                  if let c = el.painted { shownColour[k] = c }
                  return .o([("hidden", .b(el.hidden)),
                             ("at", .o([("px", el.hidden ? .null : .a([.n(el.px), .n(el.py)]))])),
                             ("angle", .o([("deg2", el.hidden ? .null : .n(Double(String(format: "%.2f", el.angleDeg))!))])),
                             ("colour", el.hidden ? .null : (shownColour[k] == nil ? .null : .s(shownColour[k]!))),
                             ("pin", .b(el.pin)), ("dropoff", .b(el.dropoff == true)),
                             ("pie", el.hidden || !el.pin || el.pie < 0 ? .null : .s(el.pieSlicePath))])
              }))])
    }
    colours = [:]
}

flush()
