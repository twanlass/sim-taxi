import Foundation
import simd

// The Swift side of tools/trace.mjs: the same seeded run through Sim/, written in the same shape.
//   tools/simtrace/build.sh && build/simtrace Data/sim.json [seconds] [every] [matrices.json] > trace-native.jsonl
//   build/simtrace Data/sim.json --scenario scenarios/chase.json --run 7 --out native.jsonl [--matrices native-m.json]
// The scenario runner mirrors tools/tracescenario.mjs command for command: one added there needs adding here.

let args = CommandLine.arguments
let simPath = args.count > 1 ? args[1] : "Data/sim.json"
let net = try RoadNet.load(URL(fileURLWithPath: simPath))
cityNet = net
func flag(_ name: String) -> String? {
    guard let at = args.firstIndex(of: "--\(name)"), at + 1 < args.count else { return nil }
    return args[at + 1]
}
let seed = 296

func dumpMeshes(_ traffic: Traffic, _ rig: Rig) -> [String: Any] {
    var json: [String: Any] = [:]
    for (name, set) in traffic.vehicleInstances(rig: rig) {
        json[name] = ["count": set.count, "matrices": set.matrices.prefix(set.count * 16).map { Double($0) },
                      "colors": set.colors.prefix(set.count * 3).map { Double($0) }]
    }
    return json
}

if let scenarioPath = flag("scenario") {
    try runScenario(scenarioPath)
    exit(0)
}

// --- The plain ambient run (slice 2) ------------------------------------------------------------

let seconds = args.count > 2 ? Double(args[2])! : 120
let every = args.count > 3 ? Int(args[3])! : 30
let traffic = Traffic(net: net, rng: Rng(seed + 44), count: 24, truckChance: TRUCK_CHANCE, minTrucks: 1, classicChance: CLASSIC_CHANCE)
func r(_ x: Double) -> String {
    let v = jsRound(x * 1e9) / 1e9
    if v == 0 { return "0" }
    if v == v.rounded() && abs(v) < 1e15 { return String(Int(v)) }
    return "\(v)"
}
let frames = Int(jsRound(seconds * 60))
var out = ""
for frame in 0...frames {
    if frame % every == 0 {
        let cars = traffic.cars.map { c in
            "{\"at\":\"\(c.state == "turn" ? c.turn!.id : c.lane.id)\",\"truck\":\(c.isTruck),\"s\":\(r(c.s)),\"u\":\(r(c.turnT)),\"v\":\(r(c.v)),\"x\":\(r(c.x)),\"z\":\(r(c.z)),\"yaw\":\(r(c.yaw))}"
        }
        out += "{\"frame\":\(frame),\"cars\":[\(cars.joined(separator: ","))]}\n"
    }
    traffic.update(1.0 / 60)
}
FileHandle.standardOutput.write(out.data(using: .utf8)!)
// A fourth argument: where to write every vehicle mesh's instances at the last frame.
if args.count > 4 {
    let rig = try Rig.load(URL(fileURLWithPath: simPath))
    try JSONSerialization.data(withJSONObject: dumpMeshes(traffic, rig)).write(to: URL(fileURLWithPath: args[4]))
}

// --- The scripted scenarios ---------------------------------------------------------------------

/// The drawbridge's jump, scripted: the same stand-in tools/tracescenario.mjs installs.
final class BridgeStub: BridgeStunt {
    let ids: [String]
    var laneIds: Set<String>
    var leafLen: Double
    let z0: Double, z1: Double
    var verdict: String, cycleNow: Int
    let from: Double, rise: Double, maxAngle: Double
    let clock: () -> Double
    var onKnock: () -> Void = {}
    init(ids: [String], z0: Double, z1: Double, verdict: String, cycle: Int, from: Double, rise: Double, max: Double, clock: @escaping () -> Double) {
        self.ids = ids; laneIds = Set(ids); self.z0 = z0; self.z1 = z1; leafLen = abs(z1 - z0) / 2
        self.verdict = verdict; cycleNow = cycle; self.from = from; self.rise = rise; maxAngle = max; self.clock = clock
    }
    func gate(_ car: Car) -> String { verdict }
    func angle() -> Double { maxAngle * min(1, max(0, (clock() - from) / rise)) }
    func hingeFor(_ laneId: String) -> (z: Double, dir: Double)? {
        guard let end = ids.firstIndex(of: laneId) else { return nil }
        return (end == 0 ? z0 : z1, end == 0 ? 1 : -1)
    }
    func cycle() -> Int { cycleNow }
    func knock(_ laneId: String, _ hit: ArmHit) { onKnock() }
}

func num(_ x: Double?) -> Any {
    guard let x else { return NSNull() }
    if x.isNaN { return "nan" }
    if x.isInfinite { return x > 0 ? "inf" : "-inf" }
    return x
}
func v3(_ v: SIMD3<Double>) -> [Any] { [num(v.x), num(v.y), num(v.z)] }
func opt(_ s: String?) -> Any { s ?? NSNull() }

func runScenario(_ path: String) throws {
    let sc = try JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: path))) as! [String: Any]
    func d(_ v: Any?) -> Double? { (v as? NSNumber)?.doubleValue }
    func n(_ v: Any?) -> Int? { (v as? NSNumber)?.intValue }
    func b(_ v: Any?) -> Bool? { (v as? NSNumber)?.boolValue }
    let run = Int(flag("run") ?? "\(seed)")!
    let rig = try Rig.load(URL(fileURLWithPath: simPath))
    let count = n(sc["count"]) ?? 24
    let traffic = Traffic(net: net, rng: Rng(run + 44), count: count, maxCars: n(sc["maxCars"]) ?? count,
                          truckChance: TRUCK_CHANCE, minTrucks: 1, classicChance: CLASSIC_CHANCE, rig: rig)
    let taxi = traffic.taxi
    let hp = d(sc["hp"])
    taxi.armor = d(sc["armor"]) ?? 0
    if let hp { taxi.hp = hp }
    var collisions: Collisions? = nil
    if let c = sc["collisions"] as? [String: Any] {
        collisions = Collisions(traffic, lethalPolice: b(c["lethalPolice"]) ?? false, bumpStop: b(c["bumpStop"]) ?? false, hitType: b(c["hitType"]) ?? false)
    }
    let police = Police(lamps: true, patrolLights: true)
    let arng = Rng(run + 1000)
    var auto: [ObjectIdentifier: Car] = [:]
    let autopilot = sc["autopilot"] as? [String: Any]
    let autoBias = d(autopilot?["straight"]) ?? 0.5
    var guests: [Car] = []
    var counts: [String: Int] = [:]
    var sums: [String: Double] = ["land": 0, "impact": 0, "bump": 0, "crush": 0]
    func tally(_ name: String, _ k: Int = 1) { counts[name] = (counts[name] ?? 0) + k }
    traffic.onTaxiLand { e in
        tally(e.big ? (e.kind == "bridge" ? "landBridge" : "landBig") : "land")
        sums["land"]! += e.x + e.z + e.v + e.deck
    }
    collisions?.onImpact { e in
        tally("impact"); sums["impact"]! += e.x + e.z + e.closing
        traffic.wreckShell(e.other); traffic.wreckShell(taxi)
    }
    collisions?.onBump { e in
        tally(e.stalled ? "bumpStall" : e.rearEnd ? "bumpRear" : "bump")
        sums["bump"]! += e.damage + e.closing + e.nx
    }
    collisions?.onCrush { e in
        tally("crush"); tally("crushSplash", e.splash.count); sums["crush"]! += e.x + e.z
        traffic.wreckShell(e.other)
        for s in e.splash { traffic.wreckShell(s.car) }
    }
    var bridge: BridgeStub? = nil
    struct Free { var v: Double, wobble: Double, t: Double, kerb: Double }
    var free: Free? = nil
    var frame = 0
    let dt = 1.0 / 60

    func ref(_ r: Any?) -> Car? {
        if r == nil || r is NSNull { return taxi }
        if let s = r as? String {
            if s == "taxi" { return taxi }
            let parts = s.split(separator: ":")
            guard parts.count == 2, let k = Int(parts[1]) else { return nil }
            switch parts[0] {
            case "cop": return k < traffic.policeCars.count ? traffic.policeCars[k] : nil
            case "guest": return k < guests.count ? guests[k] : nil
            case "amb": return k < traffic.ambient.count ? traffic.ambient[k] : nil
            case "truck": return k < traffic.trucks.count ? traffic.trucks[k] : nil
            default: return nil
            }
        }
        if let k = n(r) { return k >= 0 && k < traffic.cars.count ? traffic.cars[k] : nil }
        return nil
    }
    func laneAt(_ g: Any?) -> Lane? {
        guard let g = g as? [String: Any] else { return nil }
        return net.laneByGrid(n(g["d"])!, n(g["i"])!, n(g["j"])!)
    }
    func near(_ e: [String: Any]) -> XZ {
        if let p = e["near"] as? [String: Any] { return XZ(x: d(p["x"])!, z: d(p["z"])!) }
        return XZ(x: taxi.x, z: taxi.z)
    }
    func setField(_ car: Car, _ field: String, _ value: Any?) {
        let isNull = value == nil || value is NSNull
        let bv = b(value) ?? false, dv = d(value) ?? 0
        switch field {
        case "boost": car.boost = bv
        case "boostEasing": car.boostEasing = bv
        case "braking": car.braking = bv
        case "parked": car.parked = bv
        case "stalled": car.stalled = bv
        case "uturnWanted": car.uturnWanted = bv
        case "ram": car.ram = bv
        case "siren": car.siren = bv
        case "patrol": car.patrol = bv
        case "racer": car.racer = bv
        case "robo": car.robo = bv
        case "dragStart": car.dragStart = bv
        case "flatbed": car.flatbed = bv
        case "stageLampsOff": car.stageLampsOff = bv
        case "holdsLine": car.holdsLine = bv
        case "parkedOut": car.parkedOut = bv
        case "passArmed": car.passArmed = isNull ? nil : bv
        case "passPending": car.passPending = isNull ? nil : bv
        case "passGrace": car.passGrace = isNull ? nil : bv
        case "chase": car.chase = dv
        case "pursuit": car.pursuit = dv
        case "stun": car.stun = dv
        case "roadblock": car.roadblock = dv
        case "v": car.v = dv
        case "kerbLift": car.kerbLift = dv
        case "swipeOffset": car.swipeOffset = dv
        case "jolt": car.jolt = dv
        case "joltRoll": car.joltRoll = dv
        case "joltPitch": car.joltPitch = dv
        case "hp": car.hp = isNull ? nil : dv
        case "stickNudge": car.stickNudge = isNull ? nil : dv
        case "roboPace": car.roboPace = isNull ? nil : dv
        case "roboDwell": car.roboDwell = isNull ? nil : dv
        case "blockAxis": car.blockAxis = isNull ? nil : n(value)
        case "stickLane": car.stickLane = value as? String
        case "holdAt": car.holdAt = value as? String
        case "joinBlock": car.joinBlock = value as? String
        case "stageSignal": car.stageSignal = value as? String
        default: fatalError("set: no field \(field)")
        }
    }
    func endFree() {
        guard free != nil else { return }
        let back = max(0.5, taxi.lane.length - taxi.s)
        taxi.free = false
        taxi.kerbLift = 0
        taxi.freeContact = nil
        tally(releaseCar(taxi, taxi.d, taxi.i, taxi.j, back) ? "freeEnded" : "freeEndRefused")
        free = nil
    }
    func stepFree() {
        guard free != nil else { return }
        if taxi.crashed { free = nil; return }
        free!.t += dt
        let f = free!
        let lane = taxi.lane
        taxi.s = min(lane.length, taxi.s + f.v * dt)
        let p = lane.path.at(taxi.s)
        let tan = lane.path.tangentAt(taxi.s)
        let yaw = atan2(-tan.z, tan.x)
        let lat = f.wobble * sin(f.t * 2)
        taxi.x = p.x - sin(yaw) * lat
        taxi.z = p.z - cos(yaw) * lat
        taxi.yaw = yaw
        taxi.v = f.v
        taxi.speedFactor = f.v / SPEED
        taxi.travelled += f.v * dt
        taxi.kerbLift = f.kerb
        taxi.freeContact = FreeContact(x: taxi.x, z: taxi.z, nx: 0, nz: 1, kind: "wall", along: f.v)
        if taxi.s >= lane.length - 6 { endFree() }
    }
    func plan(_ car: Car) {
        if car.crashed || car.staged || car.free || car.state != "drive" || !car.route.isEmpty || car.parked { return }
        var lane = car.lane
        var route: [Int] = []
        for _ in 0..<2 {
            let opts = lane.exits.map { net.turnById[$0]! }.filter { !isLaneClosed($0.outLane) }
            if opts.isEmpty { break }
            let straight = opts.first { $0.hand == "straight" }
            let roll = arng.next()
            let pick = straight != nil && roll < autoBias ? straight! : opts[arng.int(0, opts.count - 1)]
            lane = net.laneById[pick.outLane]!
            route.append(net.dirOfLane(lane))
        }
        car.route = route
        car.routeOnward = nil
    }
    func command(_ e: [String: Any]) {
        let name = e["do"] as! String
        switch name {
        case "set": if let car = ref(e["car"]) { setField(car, e["field"] as! String, e["value"]) }
        case "route": if let car = ref(e["car"]) { car.route = (e["dirs"] as! [Any]).map { n($0)! }; car.routeOnward = nil }
        case "auto":
            guard let car = ref(e["car"]) else { break }
            if b(e["on"]) == false { auto[ObjectIdentifier(car)] = nil } else { auto[ObjectIdentifier(car)] = car }
        case "autoCops": for cop in traffic.policeCars { auto[ObjectIdentifier(cop)] = cop }
        case "stage": if let car = ref(e["car"]) { stageCar(car, d(e["x"])!, d(e["z"])!, d(e["yaw"])!) }
        case "place": if let car = ref(e["car"]) { tally(placeCar(car, n(e["d"])!, n(e["i"])!, n(e["j"])!, d(e["back"])!) ? "placed" : "placeRefused") }
        case "release": if let car = ref(e["car"]) { tally(releaseCar(car, n(e["d"])!, n(e["i"])!, n(e["j"])!, d(e["back"])!) ? "released" : "releaseRefused") }
        case "approachRoom": sums["land"]! += approachRoom(n(e["d"])!, n(e["i"])!, n(e["j"])!)
        case "carCount": traffic.setCarCount(d(e["n"])!)
        case "fitCount": traffic.fitCarCount(d(e["n"])!)
        case "enterPolice": tally("copsEntered", traffic.enterPolice(n(e["n"])!, near: near(e), behind: b(e["behind"]) ?? false))
        case "copMode":
            for cop in traffic.policeCars {
                if let v = d(e["chase"]) { cop.chase = v }
                if let v = d(e["pursuit"]) { cop.pursuit = v }
                if let v = b(e["ram"]) { cop.ram = v }
                if let v = b(e["siren"]) { cop.siren = v }
                if let v = b(e["patrol"]) { cop.patrol = v }
                if let v = b(e["uturnWanted"]) { cop.uturnWanted = v }
            }
        case "leavePolice": tally(traffic.leavePolice(traffic.policeCars.last) ? "copLeft" : "copStayed")
        case "retirePolice":
            if let cop = ref(e["car"]) { auto[ObjectIdentifier(cop)] = nil; tally(traffic.retirePolice(cop) ? "copRetired" : "copStayed") }
        case "swapAmbient": tally(traffic.swapAmbient(ref(e["a"]), ref(e["b"])) ? "swapped" : "swapRefused")
        case "clearPolice":
            for cop in traffic.policeCars { auto[ObjectIdentifier(cop)] = nil }
            traffic.clearPolice()
        case "enterGuest":
            let car = traffic.enterGuest(near: near(e), isTruck: b(e["isTruck"]) ?? true, rings: n(e["rings"]) ?? 12,
                                         minReach: d(e["minReach"]) ?? 0, tries: n(e["tries"]) ?? 1)
            tally(car != nil ? "guestEntered" : "guestRefused")
            guard let car else { break }
            guests.append(car)
            if b(e["racer"]) == true { car.racer = true; car.chase = 1 }
            if let v = d(e["chase"]) { car.chase = v }
            if b(e["robo"]) == true { car.robo = true; car.roboPace = d(e["roboPace"]) ?? 1 }
            if b(e["auto"]) != false { auto[ObjectIdentifier(car)] = car }
        case "retireGuest":
            if let car = ref(e["car"]) { auto[ObjectIdentifier(car)] = nil; tally(traffic.retireGuest(car) ? "guestRetired" : "guestStayed") }
        case "roadblock": if let car = ref(e["car"]) { car.roadblock = d(e["hold"])!; car.blockAxis = n(e["axis"]) ?? car.d }
        case "dragStart":
            if let car = ref(e["car"]) { car.dragStart = true; car.pass = 1; car.passing = true; car.passTarget = taxi; car.passFrom = car.travelled }
        case "parkOut":
            if let car = ref(e["car"]) {
                car.racePass = true; car.passing = true; car.pass = 1; car.passTarget = taxi; car.passFrom = car.travelled; car.parkedOut = true
            }
        case "knock": if let car = ref(e["car"]) { knockCar(car, d(e["vx"])!, d(e["vz"])!, d(e["spin"])!, d(e["stun"]) ?? 0) }
        case "shove": if let car = ref(e["car"]) { shoveCar(car, d(e["dx"])!, d(e["dz"])!) }
        case "close": setClosedLanes((e["lanes"] as! [Any]).compactMap { laneAt($0)?.id }, e["source"] as? String ?? "roadwork")
        case "seal": traffic.sealJunction(n(e["i"])!, n(e["j"])!, b(e["on"]) ?? true)
        case "grip": setGrip(d(e["value"])!)
        case "slip": setSlip(d(e["value"])!)
        case "runningLights": setRunningLights(d(e["value"])!)
        case "loco":
            if b(e["reset"]) == true { resetLocoTuning() } else {
                var patch: [String: Double] = [:]
                for (k, v) in e["patch"] as! [String: Any] { patch[k] = d(v) }
                setLocoTuning(patch)
            }
        case "signals":
            let c = e["config"] as! [String: Any]
            configureSignals(cycle: d(c["cycle"]), yellow: d(c["yellow"]), arterialShare: d(c["arterialShare"]), stopSigns: b(c["stopSigns"]))
        case "spin": let r = spinTaxi(ref(e["car"])!); tally(r == nil ? "spin" : "spinRefused:\(r!)")
        case "drift": let r = driftTaxi(ref(e["car"])!); tally(r == nil ? "drift" : "driftRefused:\(r!)")
        case "kick": tally(kickDrift(ref(e["car"])!) ? "kick" : "kickRefused")
        case "launchKick": launchKick(ref(e["car"])!)
        case "fishtail": launchFishtail(ref(e["car"])!)
        case "hop":
            guard let car = ref(e["car"]), car.hopFrom == nil, !car.crashed, !car.staged else { tally("hopRefused"); break }
            let big = b(e["big"]) ?? false
            launchHop(car, big, v: d(e["v"]), dz: d(e["dz"]), spin: d(e["spin"]) ?? 1)
            tally(big ? "hopBig" : "hop")
        case "lateTurn":
            if let car = ref(e["car"]), car.state == "turn" {
                car.lateTurn = LateTurn(route: (e["route"] as! [Any]).map { n($0)! }, force: b(e["force"]) ?? false, onward: nil)
                tally("lateTurn")
            }
        case "wear":
            guard let car = ref(e["car"]), !car.isTaxi else { break }
            let wear = Wear()
            for (k, v) in e["lamps"] as? [String: Any] ?? [:] { wear.lamps[k] = d(v) }
            if let bm = e["bumper"] as? [String: Any] { wear.bumper = (d(bm["end"])!, d(bm["side"])!, d(bm["lift"])!) }
            car.wear = wear
        case "wreck": if let car = ref(e["car"]), !car.crashed { traffic.wreckShell(car); tally("wrecked") }
        case "revive": tally("revived", traffic.reviveWrecks())
        case "reviveTaxi":
            if taxi.crashed {
                taxi.crashed = false; taxi.stalled = false
                if let hp { taxi.hp = hp }
                traffic.settleTaxiSign()
                tally("taxiRevived")
            }
        case "trim":
            for g in guests { auto[ObjectIdentifier(g)] = nil }
            traffic.trimToStart()
        case "strike": if let car = ref(e["car"]), let collisions { tally(collisions.strike(car) ? "strikeCrash" : "strike") }
        case "skin":
            let mode = e["mode"] as! String
            switch mode {
            case "wear": if let cop = ref(e["car"]), cop.police { police.wear(cop, traffic, fade: b(e["fade"]) ?? true) }
            case "shed": police.shed()
            case "release": police.release(n(e["d"])!, d(e["edge"])!)
            case "fadeOut": police.fadeOut()
            default: police.setBar(mode)
            }
        case "bridge":
            if b(e["off"]) == true { setBridgeStunt(nil); setClosedLanes([], "drawbridge"); bridge = nil; break }
            let lanes = (e["lanes"] as! [Any]).map { laneAt($0)! }
            let stub = BridgeStub(ids: lanes.map { $0.id }, z0: lanes[0].path.at(0).z, z1: lanes[0].path.at(lanes[0].length).z,
                                  verdict: e["verdict"] as? String ?? "go", cycle: n(e["cycle"]) ?? 1, from: Double(frame) * dt,
                                  rise: d(e["rise"]) ?? 4, max: d(e["max"]) ?? 0.5, clock: { traffic.stats.time })
            stub.onKnock = { tally("bridgeKnock") }
            bridge = stub
            setClosedLanes(stub.ids, "drawbridge")
            setBridgeStunt(stub)
        case "bridgeGate":
            if let bridge {
                if let v = e["verdict"] as? String { bridge.verdict = v }
                if let c = n(e["cycle"]) { bridge.cycleNow = c }
            }
        case "free":
            if b(e["off"]) == true { endFree(); break }
            if taxi.crashed || taxi.staged || taxi.state != "drive" || taxi.uturn != nil || taxi.hopFrom != nil { tally("freeRefused"); break }
            taxi.free = true
            taxi.route = []
            taxi.routeOnward = nil
            free = Free(v: d(e["v"]) ?? 12, wobble: d(e["wobble"]) ?? 0.8, t: 0, kerb: d(e["kerb"]) ?? 0)
            tally("free")
        default: fatalError("no command \(name)")
        }
    }
    func sample() -> [String: Any] {
        let cars: [[String: Any]] = traffic.cars.map { c in
            [
                "at": c.state == "turn" ? c.turn!.id : c.lane.id, "state": c.state, "d": c.d, "i": c.i, "j": c.j,
                "truck": c.isTruck, "police": c.police, "guest": c.guest, "ii": c.instanceIndex, "color": c.colorIndex, "model": opt(c.model),
                "s": num(c.s), "u": num(c.turnT), "v": num(c.v), "x": num(c.x), "z": num(c.z), "yaw": num(c.yaw), "travelled": num(c.travelled),
                "passing": c.passing, "pass": num(c.pass), "passOffset": num(c.passOffset), "lateral": num(c.lateral),
                "scatter": num(c.scatter), "pullover": num(c.pullover), "aside": num(c.aside), "stun": num(c.stun), "roadblock": num(c.roadblock), "slew": num(c.slew),
                "crashed": c.crashed, "staged": c.staged, "free": c.free, "braking": c.braking, "parked": c.parked,
                "hopFrom": num(c.hopFrom), "hopBig": c.hopBig, "hopKind": opt(c.hopKind), "bounceT": num(c.bounceT),
                "chase": num(c.chase), "brake": num(c.brakeLevel), "tl": num(c.turnLeftLevel), "tr": num(c.turnRightLevel),
                "wheel": num(c.wheelAngle), "route": c.route, "uturn": c.uturn != nil ? num(c.uturn!.t) : NSNull(), "knock": c.knock != nil,
                "lift": num(c.shownLift), "pitch": num(c.shownPitch), "roll": num(c.cornerRoll),
            ]
        }
        let q = traffic.taxiPose.quaternion
        var stats: [String: Any] = [
            "time": num(traffic.stats.time), "violations": traffic.stats.violations, "minGap": num(traffic.stats.minGap),
            "moving": traffic.stats.moving, "waiting": traffic.stats.waiting, "distance": num(traffic.stats.distance),
            "routeDesync": traffic.stats.routeDesync, "routeRefused": traffic.stats.routeRefused,
            "passDetours": traffic.stats.passDetours, "launchDetours": traffic.stats.launchDetours,
            "rightOnRed": traffic.stats.rightOnRed, "chaseOnRed": traffic.stats.chaseOnRed, "uturns": traffic.stats.uturns,
        ]
        if traffic.stats.racePasses > 0 { stats["racePasses"] = traffic.stats.racePasses }
        return [
            "frame": frame,
            "n": [traffic.cars.count, traffic.ambient.count, traffic.trucks.count, traffic.policeCars.count],
            "cars": cars,
            "taxi": [
                "p": v3(traffic.taxiPose.position), "q": [num(q.x), num(q.y), num(q.z), num(q.w)],
                "boost": taxi.boost, "hp": num(taxi.hp), "swerve": num(taxi.swerve), "steer": num(taxi.steer), "nudge": num(taxi.nudge),
                "barrel": num(taxi.shownBarrel), "flip": num(taxi.shownFlip), "driftAmt": num(taxi.driftAmt), "driftTier": taxi.driftTier,
                "drifts": taxi.drifts, "overtakes": taxi.overtakes, "dodges": taxi.dodges, "peeks": taxi.peeks,
                "passGap": num(taxi.passGap), "dodgeGap": num(taxi.dodgeGap), "truckRoom": num(taxi.truckRoom), "canPass": taxi.canPass,
                "stuntAir": num(taxi.stuntAir), "kerbLift": num(taxi.kerbLift), "stalled": taxi.stalled,
            ] as [String: Any],
            "skin": [
                "active": police.state.active, "lit": police.state.lit, "chasing": police.state.chasing, "fade": num(police.state.fade),
                "p": v3(police.position), "done": police.state.loose.map { $0.done as Any } ?? NSNull(),
            ] as [String: Any],
            "stats": stats,
            "counts": counts,
            "sums": sums.mapValues { num($0) },
        ]
    }

    struct Event { var e: [String: Any]; var next: Int }
    var events = (sc["events"] as? [[String: Any]] ?? []).map { Event(e: $0, next: Int(jsRound(d($0["t"])! * 60))) }
    let frames = Int(jsRound(d(sc["seconds"])! * 60))
    let every = flag("every").flatMap { Int($0) } ?? n(sc["every"]) ?? 30
    let from = flag("from").flatMap { Int($0) } ?? 0
    let matrixFrames = Set((sc["matrices"] as? [Any] ?? []).map { n($0)! })
    var lines: [String] = []
    var matrices: [String: Any] = [:]
    if b(autopilot?["taxi"]) != false { auto[ObjectIdentifier(taxi)] = taxi }
    while frame <= frames {
        for k in events.indices where events[k].next == frame {
            let e = events[k].e
            command(e)
            tally("do:\(e["do"] as! String)")
            if let step = d(e["every"]) {
                let gap = Int(jsRound(step * 60))
                if e["until"] == nil || frame + gap <= Int(jsRound(d(e["until"])! * 60)) { events[k].next = frame + gap }
            }
        }
        for car in traffic.cars where auto[ObjectIdentifier(car)] != nil { plan(car) }
        stepFree()
        if let on = sc["siren"] as? Bool, on { taxi.fakeSiren = taxi.boost }
        traffic.update(dt)
        collisions?.update(dt)
        police.update(dt)
        if frame % every == 0 && frame >= from {
            lines.append(String(data: try JSONSerialization.data(withJSONObject: sample(), options: [.sortedKeys]), encoding: .utf8)!)
        }
        if matrixFrames.contains(frame) { matrices["\(frame)"] = dumpMeshes(traffic, rig) }
        frame += 1
    }
    try (lines.joined(separator: "\n") + "\n").write(toFile: flag("out") ?? "trace-native.jsonl", atomically: true, encoding: .utf8)
    if let m = flag("matrices") { try JSONSerialization.data(withJSONObject: matrices).write(to: URL(fileURLWithPath: m)) }
    setBridgeStunt(nil)
}
