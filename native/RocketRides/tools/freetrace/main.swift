import Foundation
import simd

// The Swift side of tools/freetrace.mjs: the same scripted thumb through Game/FreeDrive.swift,
// Game/Boost.swift and Sim/, written in the same shape.
//   tools/freetrace/build.sh
//   build/free/freetrace Data/sim.json Data/game.json tools/freetrace/scripts.json <script> > native.jsonl
//   build/free/freetrace Data/sim.json Data/game.json tools/freetrace/scripts.json --all <folder>
//   build/free/freetrace Data/sim.json Data/game.json --probes      # the collider against the web's own answers

let args = CommandLine.arguments
let net = try RoadNet.load(URL(fileURLWithPath: args[1]))
cityNet = net
let game = try GameData.load(URL(fileURLWithPath: args[2]))
// The skate park (Data/people.json, beside game.json): free driving rides its ramps (`groundAt`).
let park = (try? PeopleState.load(URL(fileURLWithPath: args[2]).deletingLastPathComponent().appendingPathComponent("people.json")))?.skatepark

if args.count > 3 && args[3] == "--probes" {
    let c = FreeCollider(edges: game.edges, boxes: game.boxes, edgeReach: game.edgeReach, posts: game.posts, capsules: game.capsules,
                         breakables: game.graveWall?.freeBreakables())
    var worst = 0.0
    for p in game.probes { worst = max(worst, abs(c.distance(p.x, p.z) - p.d)) }
    var kinds = 0
    for (k, kind) in game.kinds.enumerated() where c.wallKind(game.probes[k].x, game.probes[k].z) != kind { kinds += 1 }
    print("{\"probes\":\(game.probes.count),\"worst\":\(worst),\"kindsWrong\":\(kinds),\"kinds\":\(game.kinds.count)}")
    exit(worst > 1e-9 || kinds > 0 ? 1 : 0)
}

let SEED = 296
let WIDTH = 852.0
let HEIGHT = 393.0

// The camera: main.js `steerToScreen`, as tools/freetrace.mjs sets it up, in closed form (see there).
let aspect = WIDTH / HEIGHT
let landscapeFit = HEIGHT / (2 * PLAY_ZOOM * PHONE_PX_PER_UNIT)
let controller = CityCamera(aspect: aspect, zoom: PLAY_ZOOM, target: XZ(x: 0, z: 0), fit: { landscapeFit * (1 / QUARTER_VIEW.zoom) })
controller.cutTo(0, 0, PLAY_ZOOM, 0, aspect)
func projectToScreen(_ x: Double, _ y: Double, _ z: Double) -> ScreenXY {
    let v = controller.project(SIMD3(x, y, z))
    return ScreenXY(x: (v.x * 0.5 + 0.5) * WIDTH, y: (-v.y * 0.5 + 0.5) * HEIGHT)
}

let INV_ROOT2 = 1 / 2.0.squareRoot()
let SIN_ELEV_T = 0.92 / (1 + 0.92 * 0.92 + 1).squareRoot()
let PPU = HEIGHT / (2 * (PLAY_ZOOM * (landscapeFit * (1 / QUARTER_VIEW.zoom))))
func steerToScreen(_ dx: Double, _ dz: Double) -> ScreenXY {
    ScreenXY(x: (dx - dz) * INV_ROOT2 * PPU, y: (dx + dz) * (SIN_ELEV_T * INV_ROOT2) * PPU)
}

// `--camera`: the closed form against Game/Camera.swift's own projection, over the whole map.
if args.count > 3 && args[3] == "--camera" {
    var worst = 0.0
    var x = -80.0
    while x <= 80 {
        var z = -90.0
        while z <= 90 {
            for (dx, dz) in [(1.0, 0.0), (0.0, 1.0), (0.6, -0.8), (-3.0, 2.0)] {
                let a = projectToScreen(x, 0, z)
                let b = projectToScreen(x + dx, 0, z + dz)
                let s = steerToScreen(dx, dz)
                worst = max(worst, abs(b.x - a.x - s.x), abs(b.y - a.y - s.y))
            }
            z += 6.1
        }
        x += 7.3
    }
    print("{\"check\":\"steerToScreen in closed form against CityCamera.project\",\"worstPx\":\(worst),\"pxPerUnit\":\(PPU)}")
    exit(worst > 1e-9 ? 1 : 0)
}

struct Step { var f: Int; var stick: StickVector??; var pedal: String??; var live: Bool?; var staged: Bool?
    var place: (x: Double, z: Double, yaw: Double, v: Double)?; var kick: (Double, Double)? }
struct BridgeStep { var f: Int; var phase: String; var barred: Bool; var angle: Double; var rate: Double }
struct Parked { var k: Int; var d: Int; var i: Int; var j: Int; var back: Double }
struct Script { var name: String; var seconds: Double; var start: (x: Double, z: Double, yaw: Double, v: Double)?; var steps: [Step]; var bridge: [BridgeStep]; var cars: [Parked] = [] }

func loadScripts(_ path: String) throws -> [Script] {
    let root = try JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: path))) as! [[String: Any]]
    let d = { (v: Any?) -> Double in (v as? NSNumber)?.doubleValue ?? 0 }
    return root.map { o in
        let steps: [Step] = (o["steps"] as! [[String: Any]]).map { s in
            var step = Step(f: s["f"] as! Int)
            if let st = s["stick"] {
                if let a = st as? [Any] { step.stick = .some(StickVector(dx: d(a[0]), dy: d(a[1]), len: jsHypot(d(a[0]), d(a[1])))) }
                else { step.stick = .some(nil) }
            }
            if let p = s["pedal"] { step.pedal = .some(p as? String) }
            step.live = s["live"] as? Bool
            step.staged = s["staged"] as? Bool
            if let p = s["place"] as? [String: Any] { step.place = (d(p["x"]), d(p["z"]), d(p["yaw"]), d(p["v"])) }
            if let k = s["kick"] as? [Any] { step.kick = (d(k[0]), d(k[1])) }
            return step
        }
        let bridge: [BridgeStep] = (o["bridge"] as? [[String: Any]] ?? []).map {
            BridgeStep(f: $0["f"] as! Int, phase: $0["phase"] as! String, barred: $0["barred"] as! Bool, angle: d($0["angle"]), rate: d($0["rate"]))
        }
        var start: (Double, Double, Double, Double)? = nil
        if let s = o["start"] as? [String: Any] { start = (d(s["x"]), d(s["z"]), d(s["yaw"]), d(s["v"])) }
        let cars = (o["cars"] as? [[String: Any]] ?? []).map {
            Parked(k: $0["k"] as! Int, d: $0["d"] as! Int, i: $0["i"] as! Int, j: $0["j"] as! Int, back: d($0["back"]))
        }
        return Script(name: o["name"] as! String, seconds: d(o["seconds"]), start: start, steps: steps, bridge: bridge, cars: cars)
    }
}

// The scripted drawbridge: the real one's geometry, its phase, bar and leaf angle set by the script.
final class ScriptedStunt: FreeBridgeStunt {
    let geo: GameData.Drawbridge
    var frame = 0
    var cur = BridgeStep(f: 0, phase: "open", barred: false, angle: 0, rate: 0)
    var knocks: [String] = []
    let laneIds: Set<String>
    var leafLen: Double { geo.leafLen }
    var window: (from: Double, to: Double) { geo.window }
    init(_ geo: GameData.Drawbridge) { self.geo = geo; laneIds = Set(geo.laneIds) }
    func gate(_ car: Car) -> String {
        switch cur.phase {
        case "clearing": return "pass"
        case "closing": return "hold"
        case "lifting":
            let a = angle()
            if a > geo.window.to { return "refuse" }
            return a >= geo.window.from && car.boost ? "go" : "hold"
        default: return "refuse"
        }
    }
    func angle() -> Double { cur.angle + (cur.rate * Double(frame - cur.f)) / 60 }
    func hingeFor(_ laneId: String) -> (z: Double, dir: Double)? {
        guard let end = geo.laneIds.firstIndex(of: laneId) else { return nil }
        return geo.hinges[end]
    }
    func cycle() -> Int { 0 }
    func knock(_ laneId: String, _ hit: ArmHit) { if hingeFor(laneId) != nil { knocks.append(laneId) } }
}
final class ScriptedBridge: FreeDrawbridge {
    let stunt: ScriptedStunt
    let timeline: [BridgeStep]
    init(_ geo: GameData.Drawbridge, _ timeline: [BridgeStep]) { stunt = ScriptedStunt(geo); self.timeline = timeline }
    func setFrame(_ f: Int) {
        stunt.frame = f
        for b in timeline where b.f == f { stunt.cur = b }
    }
    var barred: Bool { stunt.cur.barred }
    var freeArms: (cx: Double, half: Double, z0: Double, z1: Double) { stunt.geo.arms }
    var laneIds: [String] { stunt.geo.laneIds }
    var phase: String { stunt.cur.phase }
    var freeStunt: FreeBridgeStunt? { stunt }
}

func r(_ x: Double) -> String {
    if !x.isFinite { return "null" }
    // Whole doubles, not rounded (see tools/freetrace.mjs).
    return "\(x)"
}
func q(_ s: String?) -> String { s.map { "\"\($0)\"" } ?? "null" }

func run(_ script: Script) -> String {
    let traffic = Traffic(net: net, rng: Rng(SEED + 44), count: 24, truckChance: TRUCK_CHANCE, minTrucks: 1, classicChance: CLASSIC_CHANCE)
    let taxi = traffic.taxi
    // The Santa hat's spring (Game/SantaHat.swift), stepped where traffic.js steps the web's.
    let hat = SantaHat()
    traffic.updateSign = { dt, v in hat.update(dt, v) }
    let boost = Boost()
    let bridge = game.drawbridge.map { ScriptedBridge($0, script.bridge) }
    setBridgeStunt(bridge?.stunt)
    parkedRigs = game.ramps.map { ParkedRig(lane: $0.lane, s0: $0.s0, s1: $0.s1, skirt: $0.skirt) }

    // The graveyard's breakable wall (Game/GraveWall.swift), as tools/freetrace.mjs builds the game's
    // own: `breakables`, and `onSmash` knocking the lengths out. No HP here, so it never wrecks.
    let graveWall = game.graveWall.map { GraveWall($0) }
    var stick: StickVector? = nil
    var pedal: String? = nil
    var live = true
    var brakeHeld = false
    let freeDrive = FreeDrive(
        taxi: taxi,
        stick: { stick == nil || stick!.len < STICK_DEAD_ZONE ? nil : stick },
        toScreen: steerToScreen,
        live: { live && taxi.pendingTarget == nil },
        assist: true, net: net, edges: game.edges, boxes: game.boxes, posts: game.posts, capsules: game.capsules,
        locoHeld: { boost.isActive() && !taxi.staged },
        gasHeld: { boost.state.held && !taxi.staged },
        drawbridge: { bridge },
        breakables: graveWall.map { FreeBreakables($0.breakables) },
        groundAt: { x, z in park.flatMap { skateHeight($0, x, z) } },
        nearby: { traffic.cars })
    freeDrive.ramps = game.ramps
    // FREE_PARTS=bar,engine,tyres (`--parts` on the web's side): the shop's parts on the drive.
    if let parts = ProcessInfo.processInfo.environment["FREE_PARTS"] {
        let gear = gearFor(Dictionary(uniqueKeysWithValues: parts.split(separator: ",").map { (String($0), 1) }))
        freeDrive.gear = { gear }
        taxi.motor = gear.top * gear.loco
    }
    if let graveWall {
        freeDrive.onSmash = { hit in
            _ = graveWall.smash(hit.chunk, x: hit.x, z: hit.z, dx: hit.dx, dz: hit.dz, r: hit.r)
            return false
        }
    }
    if let s = script.start {
        taxi.x = s.x
        taxi.z = s.z
        taxi.yaw = s.yaw
        taxi.v = s.v
    }
    let others = traffic.cars.filter { $0 !== taxi }
    for p in script.cars {
        let car = others[p.k]
        placeCar(car, p.d, p.i, p.j, p.back)
        car.route = []
        car.parked = true
        car.v = 0
    }

    let dt = 1.0 / 60
    let frames = Int(jsRound(script.seconds * 60))
    var out = ""
    for f in 0..<frames {
        for s in script.steps where s.f == f {
            if let st = s.stick { stick = st }
            if let l = s.live { live = l }
            if let st = s.staged { taxi.staged = st }
            if let p = s.place { freeDrive.place(p.x, p.z, p.yaw); taxi.v = p.v }
            if let k = s.kick { freeDrive.kick(k.0, k.1) }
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
        bridge?.setFrame(f)
        boost.update(dt)
        boost.state.fuel = BOOST_DURATION
        boost.setTrickle(false)
        taxi.boost = boost.isEngaged() && !taxi.staged
        taxi.boostEasing = boost.isCoolingDown()
        taxi.braking = brakeHeld
        freeDrive.update(dt)
        taxi.stickNudge = 0
        traffic.update(dt)

        var amb = 0.0
        for c in traffic.cars where c !== taxi { amb += c.x + c.z }
        let c = taxi.freeContact
        let p = traffic.taxiPose.position
        let qt = traffic.taxiPose.quaternion
        let dbg = freeDrive.debug
        let pil = dbg.pilot.map { "[\(r($0.ax)),\(r($0.az)),\($0.hold),\(r($0.offset))]" } ?? "null"
        let contact = c.map { "[\"\($0.kind)\",\(r($0.x)),\(r($0.z)),\(r($0.nx)),\(r($0.nz)),\(r($0.along))]" } ?? "null"
        out += "{\"f\":\(f),\"x\":\(r(taxi.x)),\"z\":\(r(taxi.z)),\"yaw\":\(r(taxi.yaw)),\"v\":\(r(taxi.v)),\"s\":\(r(taxi.s)),"
            + "\"lane\":\"\(taxi.lane.id)\",\"d\":\(taxi.d),\"i\":\(taxi.i),\"j\":\(taxi.j),"
            + "\"travelled\":\(r(taxi.travelled)),\"speedFactor\":\(r(taxi.speedFactor)),"
            + "\"active\":\(freeDrive.active()),\"free\":\(taxi.free),\"kerbLift\":\(r(taxi.kerbLift)),"
            + "\"slip\":\(r(taxi.freeSlip)),\"drift\":\(taxi.freeDrift),\"wallHit\":\(r(taxi.freeWallHit)),"
            + "\"contact\":\(contact),"
            + "\"kick\":\(r(taxi.freeKick)),\"uturn\":\(taxi.freeUturn),\"uturns\":\(taxi.freeUturns),"
            + "\"slide\":[\(taxi.slideLevel),\(taxi.slideCharging),\(taxi.kickCharge)],"
            + "\"tier\":\(taxi.driftTier),\"drifts\":\(taxi.drifts),"
            + "\"hopFrom\":\(taxi.hopFrom.map(r) ?? "null"),\"hopKind\":\(q(taxi.hopKind)),\"hopBig\":\(taxi.hopBig),"
            + "\"hopLen\":\(r(taxi.hopLen)),"
            + "\"pose\":[\(r(p.x)),\(r(p.y)),\(r(p.z)),\(r(qt.x)),\(r(qt.y)),\(r(qt.z)),\(r(qt.w))],"
            + "\"boost\":\"\(boost.state.mode)\",\"fuel\":\(r(boost.state.fuel)),\"heldFor\":\(r(boost.heldSeconds())),"
            + "\"knocks\":\(bridge?.stunt.knocks.count ?? 0),"
            + "\"hat\":[\(r(hat.coneTilt)),\(r(hat.bodyScale.xz)),\(r(hat.bodyScale.y))],"
            + "\"amb\":\(r(amb)),"
            + "\"smash\":\(r(taxi.freeSmash)),\"wall\":\(graveWall?.chunks.filter { $0.alive }.count ?? 0),"
            + "\"pil\":\(pil),\"thr\":\(q(dbg.keep?.through)),\"fav\":\(dbg.favoured.map(r) ?? "null")}\n"
    }
    return out
}

let scripts = try loadScripts(args[3])
if args.count > 4 && args[4] == "--all" {
    let dir = args.count > 5 ? args[5] : "."
    try FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
    for s in scripts {
        try run(s).write(toFile: "\(dir)/\(s.name).native.jsonl", atomically: true, encoding: .utf8)
        FileHandle.standardError.write("\(dir)/\(s.name).native.jsonl\n".data(using: .utf8)!)
    }
} else {
    let name = args.count > 4 ? args[4] : scripts[0].name
    guard let script = scripts.first(where: { $0.name == name }) else {
        FileHandle.standardError.write("no script \"\(name)\"\n".data(using: .utf8)!)
        exit(2)
    }
    FileHandle.standardOutput.write(run(script).data(using: .utf8)!)
}
