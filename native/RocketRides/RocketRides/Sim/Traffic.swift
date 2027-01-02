import Foundation

// sim/traffic.js, the module level: constants, the car, the tuning the game sets (Loco, grip,
// closures, the priority junction, the bridge stunt) and every exported free function. Ported line
// for line so a seeded run traces the same; `tools/trace.mjs` and `tools/simtrace` diff the two.
// The class (`createTraffic`) is in TrafficFleet.swift, its `update` in TrafficUpdate.swift, the
// hops in Air.swift and the moves (U-turn, spin, drift, knocks, staging) in TrafficMoves.swift.
// Module-level JS state is module-level here too (globals), as in the JS.

let SPEED = 8.5
let SWERVE_AMP = 0.4
let SWERVE_WAVE = 18.0
let SWERVE_AMP2 = 0.12
let SWERVE_WAVE2 = 9.5
let SWERVE_PHASE2 = 1.7
let SWERVE_FADE = 7.0
let NUDGE_MAX = 0.6
let NUDGE_EASE = 2.5
let WHEELIE_PEAK = 0.3
let WHEELIE_DUR = 0.55
let STOP_DWELL = 0.8
let STOP_PATIENCE = 3.0
let ROBO_STOP_DWELL = 2.0
let RING_YIELD = 24.0
let RIGHT_ON_RED_YIELD = 15.0
let CHASE_RED_YIELD = 30.0
let STOP_SETBACK = 3.4
let SIREN_HOLD_REACH = 30.0
let CALL_PATIENCE = 4.0
let HARD_CLOSURES = ["drawbridge", "title"]
let CAR_LEN = 3.4
let CAR_W = 1.7
let MIN_GAP = CAR_LEN + 1.9
let CIRCLE_OFFSET = CAR_LEN * 0.28
let CIRCLE_R = CAR_W * 0.68
let ENVELOPE = CIRCLE_R * 2
let TRUCK_LEN = 5.6
let TRUCK_W = 2.0
let TRUCK_CHANCE = 1.0 / 12
let TRUCK_SPEED = SPEED * 0.65
let TRUCK_CORNER_SPEED = TRUCK_SPEED * 0.7
let TRUCK_RIGHT_TURN_SPEED = TRUCK_CORNER_SPEED * 0.6
let CALL_CORNER = 1.6
let ROBO_SPEED = SPEED * 0.55
let ROBO_CORNER_SPEED = ROBO_SPEED * 0.6
let ROBO_ACCEL_SCALE = 0.45
let TRUCK_PITCH_SCALE = 0.5
let TRUCK_PITCH_DAMPING_MULT = 1.8
let BUMPER_GAP = MIN_GAP - CAR_LEN
let RAM_GAP = 3.9
let BOOST_GAP = MIN_GAP * 0.85
let BODY_MARGIN = 0.29
let TRUCK_SAME_WAY = 0.35
let TRUCK_SCAN = 30.0
let COMBO_TAILGATE = 1.5
let PASS_CLEAR = CAR_LEN * 1.5
let COP_PASS_TRIGGER = 12.0
let COP_PASS_SLOWER = 0.7
let COP_PASS_SIGHT = 90.0
let COP_PASS_ABORT = 40.0
let COP_PASS_YIELD = 25.0
let COP_PASS_CUT_IN = PASS_CLEAR + 2 * CAR_LEN + 4
let RACER_PASS_TRIGGER = 20.0
let BRAKE_CHECK = 2.5
let COP_AHEAD_REACH = 36.0
let COP_AHEAD_NEAR = MIN_GAP + 2
let COP_AHEAD_MOUTH = STOP_SETBACK + CAR_LEN
let COP_AHEAD_WAIT = 2.5
let COP_AHEAD_GAP = 8.0
let SLEW_TIME = 0.4
let SLEW_RECOVER = 2.5
let PULLOVER_RANGE = 34.0
let PULLOVER_CLEAR = 7.0
let PULLOVER_LATERAL = 1.5
let PULLOVER_BRAKE = 0.5
let PULLOVER_MOUNT = 0.6
let PULLOVER_ROLL = 0.11
let PULLOVER_RISE = 5.0
let PULLOVER_FALL = 2.2
// Pulling over for the taxi's fake siren: traffic.js `SIREN_RANGE`, with the reasons.
let SIREN_RANGE = 44.0, SIREN_PAST = 6.0
let SIREN_LATERAL = 2.6
let SIREN_COS = cos(50 * Double.pi / 180)
let SIREN_MIN_V = 2.0
let SIREN_HOLD = 0.5
let SIREN_OVER = 7.0, SIREN_BACK = 3.2
let SIREN_STEER_V = 9.0
let SIREN_CLEAR = 0.9
let SIREN_MID = 0.45
let SCATTER_RANGE = 40.0
let SCATTER_SPEED = 2.0
let SCATTER_STRAIGHT_W = 0.04
let CHASE_SPEED = 2.55
let POLICE_FLEET = 4
let POLICE_REINFORCEMENTS = 4
let PASS_LATERAL = 2 * LANE
let DODGE_CREEP = 4.0
let DODGE_MARGIN = 0.05
let DODGE_SCAN = 30.0
let DODGE_LEAD = 10.0
let PEEK_MARGIN = 0.3
let PASS_FADE = 7.0
let PASS_BANK = 0.14
let CORNER_ROLL_OMEGA = 13.0
let CORNER_ROLL_DAMP = 10.4
let CORNER_ROLL_GAIN = 1.25
let CORNER_ROLL_LIMIT = 0.72
let PASS_BANK_EASE = 2.5
// The taxi's suspension under the stick and over road bumps (sim/traffic.js FREE_ROLL, ROAD_BUMP_*;
// web `?suspension=classic` turns both off). See docs/traffic.md "The taxi's suspension".
let FREE_ROLL = 0.2
let FREE_ROLL_LAT = 24.0
let FREE_YAW_RATE_MAX = 7.0
let ROAD_BUMP_GAP = 5.0
let ROAD_BUMP_PITCH = 0.42
let ROAD_BUMP_ROLL = 0.55
let ROAD_BUMP_TOP = 2.2
let ROUGH_SIZE_MAX = 1.5
var suspensionOn = true
func setSuspension(_ name: String?) { suspensionOn = name != "classic" }
/// traffic.js `bumpHash`: a repeatable 0..1 off an integer. Same float arithmetic as the web.
func bumpHash(_ n: Int, _ k: Int) -> Double {
    let x = sin(Double(n) * 127.1 + Double(k) * 311.7) * 43758.5453
    return x - floor(x)
}
let PASS_RUBBER_SLOPE = 0.2
let COP_SKID_V = 9.0
let FREE_LANE_LAT = 2.2
let FREE_LANE_COS = cos(40 * Double.pi / 180)
let PASS_TRIGGER = 10.0
let PASS_SUSTAIN = 32.0
let YIELD_RANGE = 15.0
let TURN_WEIGHTS = [0.62, 0.24, 0.14]
let ACCEL = 6.0
let BOOST_SPEED = 2.6
let BOOST_ACCEL = 24.0
let BOOST_KICK = 1.25
let BRAKE = 17.5
let HARD_BRAKE = 2 * BRAKE
let CORNER_SPEED = SPEED * 0.7
let CHASE_CORNER_SPEED = 0.72
let CHASE_ACCEL = 15.0
let PURSUIT_LIFT = 1.15
let PURSUIT_ACCEL = 24.0
let OVERDRIVE_SPEED = 4.0
let OVERDRIVE_ACCEL = 4.7
let MPH_PER_UNIT = 67 / 22.95
let TAIL_FLOOR = 0.6
let ROAD_Y = 0.04
let WHEELBASE = CAR_LEN * 0.6
let STEER_GAIN = 1.6
let STEER_MAX = 0.6
let STEER_EASE = 1.2
let BRAKE_ACCEL = 1.5
let BRAKE_STOP_V = 0.2
let BRAKE_LIGHT_RISE = 20.0
let BRAKE_LIGHT_FALL = 4.0
let TURN_SIGNAL_HZ = 1.1
let TURN_SIGNAL_DUTY = 0.6
let SIGNAL_LEAD = 7.0
let SIGNAL_LINGER = 0.7
let LOOKAHEAD = 40.0
let SPAWN_CLEARANCE = 50.0
let CLASSIC_CHANCE = 1.0 / 40
let CLASSIC_MODELS = ["convertible", "westfalia"]
/// PALETTE.carBody's length, and the indices a box truck's cab may not wear (truckCabBarred).
let CAR_BODY_COUNT = 8
let TRUCK_CAB_BARRED: Set<Int> = [4]
// geometry/wheels.js, city/ground.js, geometry/taxi.js: the few numbers the sim reads off the meshes.
let WHEEL_R = 0.64
let CHASSIS_LIFT = WHEEL_R - 0.32
let KERB_H = 0.35
/// geometry/wheels.js `CAR_SCALE`: how much bigger than its own numbers every car is drawn, the taxi included.
let CAR_SCALE = 1.09
let TAXI_SCALE = CAR_SCALE
let TAXI_DECK_Y = (1.18 + CHASSIS_LIFT) * TAXI_SCALE
let TAXI_ROLL_PIVOT = TAXI_DECK_Y / 2
/// The hot rod's exhaust: one pipe `side` out on each flank, turned out by `splay` radians
/// (geometry/taxi.js `TAXI_SIDE_PIPES`, off geometry/streettaxi.js `SIDE_PIPE`).
/// geometry/taxi.js `noseReach()`: the stock front bumper, and the ram bar's.
let TAXI_NOSE = 2.1255000519752505, TAXI_NOSE_BAR = 2.391324090957642
/// `own`: what is there burns its own fire (the rocket engine, Game/Jet.swift), so the Loco plume is not drawn.
struct SidePipes: Equatable { var back: Double, height: Double, side: Double, splay: Double, own = false }
let TAXI_SIDE_PIPES = SidePipes(back: 0.25 * TAXI_SCALE, height: 0.575 * TAXI_SCALE, side: 0.855 * TAXI_SCALE, splay: atan(0.36))
/// geometry/taxi.js `TAXI_ROCKET_PIPE`: the rocket's nozzle, the one thing fire comes out of with it on.
let TAXI_ROCKET_PIPE = SidePipes(back: (0.96 + 1.3) * TAXI_SCALE, height: 1.72 * TAXI_SCALE, side: 0, splay: 0, own: true)
let TAXI_TAILPIPE_BACK = (CAR_LEN / 2) * TAXI_SCALE
let CABIN_X = -0.2
let CABIN_H = 0.6
let CABIN_Y = 1.45 + CHASSIS_LIFT
let CABIN_TOP = CABIN_Y + CABIN_H / 2

func jsSign(_ x: Double) -> Double { x > 0 ? 1 : x < 0 ? -1 : x }

// --- Loco tuning --------------------------------------------------------------------------------

/// LOCO_DEFAULTS, and the live copy (`loco`) the sliders move.
struct Loco {
    var kick = BOOST_KICK, speed = BOOST_SPEED, accel = BOOST_ACCEL
    var overdriveSpeed = OVERDRIVE_SPEED, overdriveAccel = OVERDRIVE_ACCEL, brake = BRAKE
    var sway = SWERVE_AMP, swayWave = SWERVE_WAVE, chop = SWERVE_AMP2, chopWave = SWERVE_WAVE2, fade = SWERVE_FADE
    static let keys = ["kick", "speed", "accel", "overdriveSpeed", "overdriveAccel", "brake", "sway", "swayWave", "chop", "chopWave", "fade"]
    subscript(key: String) -> Double {
        get {
            switch key {
            case "kick": return kick; case "speed": return speed; case "accel": return accel
            case "overdriveSpeed": return overdriveSpeed; case "overdriveAccel": return overdriveAccel
            case "brake": return brake; case "sway": return sway; case "swayWave": return swayWave
            case "chop": return chop; case "chopWave": return chopWave; default: return fade
            }
        }
        set {
            switch key {
            case "kick": kick = newValue; case "speed": speed = newValue; case "accel": accel = newValue
            case "overdriveSpeed": overdriveSpeed = newValue; case "overdriveAccel": overdriveAccel = newValue
            case "brake": brake = newValue; case "sway": sway = newValue; case "swayWave": swayWave = newValue
            case "chop": chop = newValue; case "chopWave": chopWave = newValue; default: fade = newValue
            }
        }
    }
}
let LOCO_DEFAULTS = Loco()
var loco = Loco()
func locoTuning() -> Loco { loco }
@discardableResult func setLocoTuning(_ patch: [String: Double] = [:]) -> Loco {
    for key in Loco.keys {
        guard let value = patch[key], value.isFinite else { continue }
        if value > 0 || (value == 0 && (key == "sway" || key == "chop")) { loco[key] = value }
    }
    loco.overdriveSpeed = max(loco.overdriveSpeed, loco.speed)
    return locoTuning()
}
@discardableResult func resetLocoTuning() -> Loco {
    var patch: [String: Double] = [:]
    for key in Loco.keys { patch[key] = LOCO_DEFAULTS[key] }
    return setLocoTuning(patch)
}
func boostCruise() -> Double { SPEED * loco.speed }
func overdriveTop() -> Double { SPEED * loco.overdriveSpeed }
var grip = 1.0
func brake() -> Double { loco.brake * grip }
func setGrip(_ value: Double) { if value.isFinite && value > 0 { grip = value } }
func roadGrip() -> Double { grip }
func hardBrake() -> Double { max(HARD_BRAKE, loco.brake) * grip }
func scatterAccel() -> Double { loco.accel }
func boostAccel(_ v: Double) -> Double { v < boostCruise() ? loco.accel : loco.overdriveAccel }
func stopDistance(_ v: Double) -> Double { v * v / (2 * hardBrake()) }

func locoWeave(_ u: Double) -> (lateral: Double, slope: Double) {
    let k1 = Double.pi * 2 / loco.swayWave
    let k2 = Double.pi * 2 / loco.chopWave
    return (loco.sway * sin(k1 * u) + loco.chop * sin(k2 * u + SWERVE_PHASE2),
            loco.sway * k1 * cos(k1 * u) + loco.chop * k2 * cos(k2 * u + SWERVE_PHASE2))
}
func locoWeaveFade() -> Double { loco.fade }
func locoWheelie(_ elapsed: Double) -> Double {
    let t = elapsed / WHEELIE_DUR
    if t < 0 || t >= 1 { return 0 }
    let shape = t < 0.28 ? sin(t / 0.28 * (Double.pi / 2)) : pow(1 - (t - 0.28) / 0.72, 1.6)
    return WHEELIE_PEAK * shape
}
/// The taxi flattening a scared cop (Game/Spook.swift). `car.chompT` counts from the bite: the nose snaps up over
/// the cop, comes down on it at CHOMP_SHUT, sits on it for the moment it is flat, and is kicked up a little when it
/// pops at CHOMP_POP.
let CHOMP_SHUT = 0.33
let CHOMP_POP = 0.44
let CHOMP_DUR = 0.7
private let CHOMP_PEAK = 0.66
private let CHOMP_REST = 0.05
private let CHOMP_KICK = 0.17
func chompPitch(_ t: Double) -> Double {
    if t < 0.09 { return CHOMP_PEAK * sin(t / 0.09 * (Double.pi / 2)) }
    if t < 0.2 { return CHOMP_PEAK }
    if t < CHOMP_SHUT { return CHOMP_PEAK - (CHOMP_PEAK - CHOMP_REST) * pow((t - 0.2) / (CHOMP_SHUT - 0.2), 2) }
    if t < CHOMP_POP { return CHOMP_REST }
    let u = min(1, (t - CHOMP_POP) / (CHOMP_DUR - CHOMP_POP))
    return CHOMP_REST * (1 - u) + CHOMP_KICK * sin(Double.pi * u.squareRoot()) * (1 - u)
}
/// A scared cop's shiver: radians, and radians a second.
let SPOOK_SHAKE = 0.07
let SPOOK_SHAKE_RATE = 46.0
struct RampPoint { var s: Double, t: Double, v: Double; var release = false, settled = false }
/// locoRamp: the Loco speed curve the ⚙️ panel draws (distance, time, speed).
func locoRamp(holdFor: Double? = nil, dt: Double = 2e-3) -> [RampPoint] {
    let top = overdriveTop()
    let kicked = max(SPEED, SPEED * loco.kick)
    let MAX_S = 900.0, MAX_T = 60.0, MAX_STEPS = 60000
    func run(_ stride: Double?, _ hold: Double?) -> (out: [RampPoint], total: Double) {
        var out: [RampPoint] = stride != nil ? [RampPoint(s: 0, t: 0, v: SPEED), RampPoint(s: 0, t: 0, v: kicked)] : []
        var v = kicked, s = 0.0, t = 0.0, released = false, next = stride ?? 0
        var climbed: Double? = nil
        for _ in 0..<MAX_STEPS {
            if climbed == nil && v >= top - 1e-4 { climbed = s }
            let holdTo = hold ?? (climbed == nil ? Double.infinity : climbed! + max(6, climbed! * 0.12))
            if !released && (s >= holdTo || s > MAX_S || t > MAX_T) {
                released = true
                if stride != nil { out.append(RampPoint(s: s, t: t, v: v, release: true)) }
            }
            if released && v <= SPEED + 1e-6 { break }
            v = released ? max(SPEED, v - loco.brake * dt) : min(top, v + boostAccel(v) * dt)
            s += v * dt
            t += dt
            if let stride, s >= next {
                out.append(RampPoint(s: s, t: t, v: v))
                next += stride
            }
        }
        let tail = max(4, s * 0.06)
        if stride != nil {
            out.append(RampPoint(s: s, t: t, v: v, settled: true))
            out.append(RampPoint(s: s + tail, t: t + tail / SPEED, v: SPEED))
        }
        return (out, s + tail)
    }
    return run(run(nil, holdFor).total / 400, holdFor).out
}

// --- Lights, slip --------------------------------------------------------------------------------

var runningLights = 0.0
func setRunningLights(_ value: Double) { runningLights = max(0, min(1, value.isFinite ? value : 0)) }
var runningAt: ((Double, Double) -> Double)? = nil
func setRunningLightsAt(_ fn: ((Double, Double) -> Double)?) { runningAt = fn }
func runningFor(_ car: Car) -> Double { runningAt != nil ? min(1, runningLights + runningAt!(car.x, car.z)) : runningLights }
func runningLightsAt(_ x: Double, _ z: Double) -> Double { runningAt != nil ? min(1, runningLights + runningAt!(x, z)) : runningLights }
var slip = 0.0
func setSlip(_ value: Double) { slip = max(0, min(1, value.isFinite ? value : 0)) }

// --- Signals -------------------------------------------------------------------------------------

/// SIGNAL: the plan's knobs. The arterial sets and offsets are baked into the network (sim.json).
enum SIGNAL {
    static var cycle = 16.0
    static var yellow = 1.6
    static var arterialShare = 0.64
    static var stopSigns = true
}
func configureSignals(cycle: Double? = nil, yellow: Double? = nil, arterialShare: Double? = nil, stopSigns: Bool? = nil) {
    if let cycle { SIGNAL.cycle = cycle }
    if let yellow { SIGNAL.yellow = yellow }
    if let arterialShare { SIGNAL.arterialShare = arterialShare }
    if let stopSigns { SIGNAL.stopSigns = stopSigns }
}
func signalCycle() -> Double { SIGNAL.cycle }
func edgeClass(_ i: Int, _ j: Int, _ d: Int) -> (kind: String, withWave: Bool) {
    let axisIsX = isXAxis(d)
    let line = axisIsX ? j : i
    let onOuter = line <= 0 || line == (axisIsX ? GRID_J : GRID_I)
    if onOuter { return ("ring", true) }
    if axisIsX ? isArterialX(line) : isArterialZ(line) {
        // The coordinated direction is the network's: the lane's own `withWave`.
        let lane = cityNet.laneByGrid(d, i, j) ?? cityNet.laneOutByGrid(d, i, j)
        return ("arterial", lane?.withWave ?? (dirSign(d) == 1))
    }
    return ("side", false)
}

struct PriorityJunction { var i: Int, j: Int; var axis: String; var block: Int? = nil }
var priorityJunction: PriorityJunction? = nil
func setPriorityJunction(_ next: PriorityJunction?) { priorityJunction = next }
/// The junctions a siren (or the race's rival) is holding, one each, first come: see `sirenHolds` in traffic.js.
/// `block` is the oncoming lane, held while an engine on a call turns left across it.
struct SirenHold { var i: Int, j: Int; var axis: String; var block: Int? = nil; var car: Car }
var sirenHolds: [SirenHold] = []
func sirenHoldAt(_ i: Int, _ j: Int) -> SirenHold? { sirenHolds.first { $0.i == i && $0.j == j } }

var closedBySource: [String: Set<String>] = [:]
var closedLanes = Set<String>()
func recomputeClosed() {
    closedLanes = Set<String>()
    for ids in closedBySource.values { closedLanes.formUnion(ids) }
}
func setClosedLanes(_ ids: [String], _ source: String = "roadwork") {
    closedBySource[source] = Set(ids)
    recomputeClosed()
}

// Going round something parked at the kerb: the ramp trucks (Game/RampTrucks.swift). Traffic moves `SKIRT`
// toward the centreline without changing lanes, passes, and moves back. A function of where the car is
// rather than something eased over time, so a car held at the red beside the truck stays beside it.
let SKIRT = 1.5
/// The robo-taxi fleet is 2.44 wide, so it goes over this much further.
let SKIRT_WIDE = 0.35
let SKIRT_IN = 6.5
let SKIRT_OUT = 5.0
struct ParkedRig { var lane: String, s0: Double, s1: Double, skirt = SKIRT }
var parkedRigs: [ParkedRig] = []
/// Is there one in this lane? For whatever else wants to stop, stand or dig there.
func isRigLane(_ id: String) -> Bool { parkedRigs.contains { $0.lane == id } }
/// Where a car is along `rig`'s lane, before its start and past its end included, or nil.
func rigSpot(_ car: Car, _ rig: ParkedRig) -> Double? {
    if car.state == "drive" { return car.lane.id == rig.lane ? car.s : nil }
    guard let turn = car.turn else { return nil }
    let t = min(car.turnT, 1) * car.turnLen
    if turn.outLane == rig.lane { return t - car.turnLen }
    if turn.inLane == rig.lane { return car.lane.length - car.leadIn + t }
    return nil
}
/// How far over a car should be, 0 to 1, and the slope of it per unit of road.
func skirtAt(_ s: Double, _ rig: ParkedRig, _ half: Double) -> (level: Double, slope: Double) {
    // Over by the time the nose is level with the first cone, back once the tail is past the bumper.
    let from = rig.s0 - half, to = rig.s1 + half
    let step = { (u: Double) -> Double in u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u) }
    let slope = { (u: Double) -> Double in u <= 0 || u >= 1 ? 0 : 6 * u * (1 - u) }
    if s < from {
        let u = 1 - (from - s) / SKIRT_IN
        return (step(u), slope(u) / SKIRT_IN)
    }
    if s <= to { return (1, 0) }
    let u = 1 - (s - to) / SKIRT_OUT
    return (step(u), -slope(u) / SKIRT_OUT)
}
func isLaneClosed(_ id: String) -> Bool { closedLanes.contains(id) }
func hardClosed(_ id: String) -> Bool { HARD_CLOSURES.contains { closedBySource[$0]?.contains(id) ?? false } }
func refusesLane(_ car: Car, _ id: String) -> Bool {
    (hardClosed(id) && !stuntPass(car, id)) || (!car.isTaxi && (closedBySource["roadwork"]?.contains(id) ?? false))
}

/// Where the taxi hit an arm: the way it was going along z, its speed, and where across the road.
/// Here rather than in Game/ArmBreak.swift because `knock` takes it, and Sim/ builds alone in the
/// trace tools.
struct ArmHit {
    var dir: Double? = nil
    var v: Double = 20
    var x: Double? = nil
}

/// The drawbridge's jump, as game/drawbridge.js hands it to `setBridgeStunt`.
protocol BridgeStunt: AnyObject {
    var laneIds: Set<String> { get }
    var leafLen: Double { get }
    func gate(_ car: Car) -> String          // "go" | "pass" | "hold" | "refuse"
    func angle() -> Double
    func hingeFor(_ laneId: String) -> (z: Double, dir: Double)?
    func cycle() -> Int
    func knock(_ laneId: String, _ hit: ArmHit)
}
var bridgeStunt: BridgeStunt? = nil
func setBridgeStunt(_ stunt: BridgeStunt?) { bridgeStunt = stunt }
func stuntPass(_ car: Car, _ id: String) -> Bool {
    bridgeStunt != nil && car.stuntLane == id && car.stuntCycle == bridgeStunt!.cycle()
}

struct LaneBlock { var axis: String; var line: Int; var s: Double; var dir: Double }
var laneBlocks: [LaneBlock] = []
/// The taxi and the way it is pointing, while its fake siren is running.
struct SirenRun { let x: Double, z: Double, fx: Double, fz: Double }
var sirenRun: SirenRun? = nil

func priorityCovers(_ i: Int, _ j: Int) -> Bool { priorityJunction != nil && priorityJunction!.i == i && priorityJunction!.j == j }
func streetAxis(_ node: Node, _ index: Int) -> String {
    (index >= 0 && index < node.streets.count ? node.streets[index].axis : 0) < 0.1 ? "x" : "z"
}
struct LightPhase { var axis: String; var yellow: Bool; var remaining: Double }
func lightPhase(_ i: Int, _ j: Int, _ t: Double, _ ignorePriority: Bool = false) -> LightPhase {
    if !ignorePriority, let p = priorityJunction, p.i == i, p.j == j {
        return LightPhase(axis: p.axis, yellow: false, remaining: .infinity)
    }
    if !ignorePriority, let h = sirenHoldAt(i, j) {
        return LightPhase(axis: h.axis, yellow: false, remaining: .infinity)
    }
    let net = cityNet!
    let node = net.nodeByGrid(i, j)!
    if node.signal == nil {
        return LightPhase(axis: streetAxis(node, node.priorityStreet), yellow: false, remaining: .infinity)
    }
    let phase = net.phaseAt(node, t)!
    return LightPhase(axis: streetAxis(node, phase.index), yellow: phase.yellow, remaining: phase.remaining)
}
func displayPhase(_ i: Int, _ j: Int, _ t: Double) -> LightPhase { lightPhase(i, j, t, true) }
func displaySignal(_ lane: Lane, _ t: Double) -> (open: Bool, yellow: Bool) {
    let net = cityNet!
    let node = net.nodeById[lane.to]!
    if SIGNAL.stopSigns && node.signal != nil { return (false, false) }
    let s = net.laneSignal(lane, t)
    return (s.open, s.yellow)
}
struct Approach { var signalised: Bool; var stop = false; var open: Bool; var yellow: Bool; var remaining: Double; var street: Int }
func approachSignal(_ car: Car, _ t: Double) -> Approach {
    let mine = isXAxis(car.d) ? "x" : "z"
    let node = cityNet.nodeById[car.lane.to]!
    func streetOnAxis(_ axis: String) -> Int { node.streets.firstIndex { ($0.axis < 0.1 ? "x" : "z") == axis } ?? -1 }
    if let p = priorityJunction, p.i == car.i, p.j == car.j {
        let open = p.block != car.d && p.axis == mine
        return Approach(signalised: true, open: open, yellow: false, remaining: .infinity, street: streetOnAxis(p.axis))
    }
    if let h = sirenHoldAt(car.i, car.j) {
        return Approach(signalised: true, open: h.block != car.d && h.axis == mine, yellow: false, remaining: .infinity, street: streetOnAxis(h.axis))
    }
    if SIGNAL.stopSigns && node.signal != nil {
        return Approach(signalised: false, stop: true, open: false, yellow: false, remaining: .infinity, street: car.lane.phase)
    }
    let s = cityNet.laneSignal(car.lane, t)
    return Approach(signalised: s.signalised, open: s.open, yellow: s.yellow, remaining: s.remaining, street: s.street)
}
func taxiClearsYellow(_ car: Car, _ sig: Approach, _ distToLine: Double) -> Bool {
    if !car.isTaxi || !sig.yellow { return false }
    let clearDist = max(0, distToLine) + STOP_SETBACK + HALF_ROAD * 2
    let v = max(car.v, SPEED * 0.7)
    return clearDist / v <= sig.remaining + cityNet.signal.yellow * 0.5
}

// --- The `?x=classic` setters: the default branch is the port; these keep the JS names ----------

var flipTurns = FLIP_TURNS
var flipTo = FLIP_TO
func setMegaFlip(_ name: String?) {
    let classic = name == "classic"
    flipTurns = classic ? 1 : FLIP_TURNS
    flipTo = classic ? CLASSIC_FLIP_TO : FLIP_TO
}
var bigAirDetour = true
func setBigAirStyle(_ name: String?) { bigAirDetour = name != "classic" }
var airPhysicsOn = true
func setAirPhysics(_ name: String?) { airPhysicsOn = name != "classic" }
var bridgeAirOn = true
func setBridgeAir(_ name: String?) { bridgeAirOn = name != "classic" }
var hopFloorOn = true
func setHopStyle(_ name: String?) { hopFloorOn = name != "classic" }
var barrelRollOn = true
func setBarrelRoll(_ name: String?) { barrelRollOn = name != "classic" }
var passTurnGate = true
func setPassTurnGate(_ name: String?) { passTurnGate = name != "classic" }
var dodgeOn = true
func setDodge(_ name: String?) { dodgeOn = name != "classic" }
var overtakeDumb = true
func setOvertakeStyle(_ name: String?) { overtakeDumb = name != "classic" }
var peekOn = true
func setPeek(_ name: String?) { peekOn = name != "classic" }
var taxiScatter = false
func setTaxiScatter(_ name: String?) { taxiScatter = name == "classic" }
var freeTraffic = true
func setFreeTraffic(_ name: String?) { freeTraffic = name != "classic" }
var passPaced = true
func setPassPace(_ name: String?) { passPaced = name != "classic" }
var spinStyle = "handbrake"
func setSpinStyle(_ name: String?) { spinStyle = name == "classic" ? "classic" : "handbrake" }

// --- The car -------------------------------------------------------------------------------------

enum Hand: String { case straight, left, right }

struct Knock { var x = 0.0, z = 0.0, yaw = 0.0, vx = 0.0, vz = 0.0, spin = 0.0, t = 0.0 }
/// `car.toss` (game/tumble.js): how a car the boxing glove threw lies, drawn only. `q` nil is one back on
/// its wheels and still `y` up, on the pavement it came down on.
struct Toss { var x = 0.0, y = 0.0, z = 0.0; var q: SIMD4<Double>? = nil }
struct Drift { var phase: String; var lane: String; var v: Double; var t = 0.0; var carry = 0.0; var kicked = false }
struct Fishtail { var t = 0.0 }
struct SlipState { var base: Double; var off = 0.0, vel = 0.0 }
struct StuntTip { var h: Double, y: Double, th: Double }
struct LateTurn { var route: [Int]; var force = false; var onward: Int? = nil }
struct FreeContact { var x: Double, z: Double, nx: Double, nz: Double; var kind: String; var along: Double }
struct GridTarget { var i: Int, j: Int }
/// The handbrake turn's precomputed path (`sp` on a spin U-turn).
final class Handbrake {
    var path: [(x: Double, y: Double, len: Double, heading: Double)]
    var len: Double, time: Double, m0: Double, m1: Double
    var yaw: [Double] = []
    init(path: [(x: Double, y: Double, len: Double, heading: Double)], len: Double, time: Double, m0: Double, m1: Double) {
        self.path = path; self.len = len; self.time = time; self.m0 = m0; self.m1 = m1
    }
}
/// `car.uturn`: the plain half-circle (p, n, h, r, len) or the taxi's spin (`kind == "spin"`).
struct Uturn {
    var kind: String? = nil
    var p: XZ
    var n = XZ(x: 0, z: 0)
    var q = XZ(x: 0, z: 0)
    var h: XZ
    var r = 0.0, len = 0.0, t = 0.0, dir = 1.0
    var yaw0 = 0.0, v0 = 0.0, v1 = 0.0, reach = 0.0, time = 0.0
    var sp: Handbrake? = nil
}
/// game/cardamage.js's wear on an ambient car, as the render pass reads it.
final class Wear {
    var lamps: [String: Double] = [:]                              // "sx,sz" corner -> hang angle
    var bumper: (end: Double, side: Double, lift: Double)? = nil
    var matrix: M4 = []
}
struct SkinPose { var position: SIMD3<Double>; var quaternion: SIMD4<Double> }

final class Car {
    var d: Int, i: Int, j: Int, s: Double
    var lane: Lane
    var turn: Turn? = nil
    var state = "drive"
    var turnT = 0.0, turnLen = 1.0
    var entry: XZ? = nil, control: XZ? = nil, exit: XZ? = nil, hold: XZ? = nil
    var leadIn = 0.0
    var dOut: Int
    var isTruck: Bool
    var police = false
    var colorIndex: Int
    var model: String?
    var travelled = 0.0
    var phase: Double
    var speedFactor = 0.0
    var v = SPEED, prevV = SPEED
    var pitch = 0.0, pitchV = 0.0
    var cornerRoll = 0.0, cornerRollV = 0.0
    var drift: Drift? = nil
    var driftAmt = 0.0, driftAmtV = 0.0, driftSign = 0.0
    var drifts = 0, driftTier = 0
    var driftLapse = 0.0, driftHp = 0.0
    var overtakes = 0, dodges = 0, peeks = 0
    var brakeLevel = 0.0, turnLeftLevel = 0.0, turnRightLevel = 0.0
    var signalHand: Hand? = nil
    var signalT = 0.0, signalHold = 0.0
    var intentLane: String? = nil, intentTurn: String? = nil
    var boost = false, boostEasing = false, wasBoosting = false
    var lateral = 0.0, steer = 0.0, wheelAngle = 0.0, prevSteerYaw: Double
    var prevTravelled = 0.0
    var swerve = 0.0, swervePhase = 0.0
    var pass = 0.0, passing = false
    var passTarget: Car? = nil
    var passArmed: Bool? = nil
    var passArmedFor: Car? = nil
    var passGap = Double.infinity
    var passLeader: Car? = nil
    var dodgeGap = Double.infinity
    var dodgeLateral: Double? = nil
    var passOffset = 0.0, passSlope = 0.0, passBank = 0.0, passCredit = 0.0
    var route: [Int] = []
    var routeOnward: Int? = nil          // JS: `route.onward`, tagged on the array by game/route.js
    var routeConsumed = false
    var lateTurn: LateTurn? = nil
    var parked = false, braking = false, stalled = false
    var knock: Knock? = nil
    var stun = 0.0, roadblock = 0.0
    /// Punched by the boxing glove and not yet clear of the taxi (Collisions keeps them apart, free).
    var gloved = false
    /// Spun on the taxi's oil (Game/OilSlick.swift) and out of the robbery's chase: a cop's.
    var spunOut = false
    /// A getaway's cop running from the taxi (Game/Spook.swift): `spooked` while it is, `scared` while it is painted
    /// for it (the two come apart as it blinks back), `beaten` once the glove has caught it.
    var spooked = false, scared = false, beaten = false
    /// Seconds since the taxi bit one (`chompPitch`).
    var chompT: Double? = nil
    /// How far round the taxi is on its own oil. It rolls on the way it was going.
    var oilYaw = 0.0
    var toss: Toss? = nil
    var blockAxis: Int? = nil
    var slew = 0.0
    var slewTarget: Double? = nil
    var slewLat = 0.0
    var brakeCheckArmed = false
    var brakeCheckAt = -Double.infinity
    var brakeCheckHold = BRAKE_CHECK
    var brakeCheckAhead = false
    var isTaxi = false
    /// The hot rod's exhaust (main.js `traffic.taxi.sidePipes`): the Loco flame's, the rocket's nozzle, or nil for the tailpipe.
    var sidePipes: SidePipes? = nil
    /// On the gas station's boost (main.js `tickGasBoost`): the Loco flame's.
    var gasBoost = false
    /// How far ahead of its middle the drawn taxi's nose reaches (`taxiNoseReach()`): longer with a ram bar.
    var noseReach = TAXI_NOSE
    /// Between a wreck and the end of the new taxi's flash (Game/ExtraLife.swift): nothing can hurt, wreck or bust it.
    var untouchable = false
    /// Under the monster wheels, and still in its lane: `crashed` too, until it gets up (Game/Rollover.swift).
    var flat = false
    var instanceIndex = -1
    var x = 0.0, z = 0.0, yaw: Double
    var crashed = false, staged = false
    var kerbLift = 0.0
    var kerbRoll = 0.0, kerbPitch = 0.0
    /// The shop's monster wheels: on, how far up they stand the drawn taxi, and its climb over a car (Game/Rollover.swift).
    var monster = false
    /// The rocket engine: Loco over an arched bridge is Big Air with no drift kick (`Gear.archAir`).
    var archAir = false
    var ride = 0.0, overLift = 0.0, overRoll = 0.0, overPitch = 0.0
    var stageSignal: String? = nil
    var stageLampsOff = false
    var pullover = 0.0, pulloverSlope = 0.0
    /// Pulled over for the taxi's fake siren, 0...1 (SIREN_RANGE), how fast, the steering for it, and how much longer.
    var aside = 0.0, asideV = 0.0, asideSlope = 0.0, asideT = 0.0
    /// The taxi's own: its fake siren is running (Game/FakeSiren.swift), and how far it has moved in off the kerb for it.
    var fakeSiren = false, sirenMid = 0.0
    var scatter = 0.0
    var siren = false
    var chase = 0.0, pursuit = 0.0
    var ram = false
    var uturnWanted = false
    var uturn: Uturn? = nil
    var uturnWait = 0.0
    var uturnGaveUp: String? = nil
    var skin: ((SIMD3<Double>, SIMD4<Double>, Car) -> Void)? = nil
    var skinLamps = 0.0
    var skinRoot: AnyObject? = nil
    var skinMatrix: M4? = nil            // JS `skinPose`: the body matrix the skin was last handed
    var skinPose: SkinPose? = nil        // the same pose as position + quaternion, guests included

    // Fields assigned outside the spawn literal (traffic.js, collisions.js, the game layer).
    var racer = false, robo = false, guest = false, patrol = false
    /// A celebrity's photographer (Game/Paparazzi.swift): chases like a cop with no siren.
    var paparazzi = false
    /// The fire engine driving to a fire (Game/Fire.swift): it runs the stops, and cross traffic waits for it.
    var onCall = false
    /// Seconds an `onCall` car has been standing still. Past CALL_PATIENCE it lets its junctions go.
    var callStood = 0.0
    var roboPace: Double? = nil, roboDwell: Double? = nil
    /// `car.roboZip` scales a robo-taxi's pull-away. `car.len` is how long a guest is drawn, where that is
    /// neither a car's length nor a truck's (the robo-taxi fleet's 5.6).
    var roboZip: Double? = nil, len: Double? = nil
    var holdsLine = false
    var joinBlock: String? = nil, holdAt: String? = nil
    var stopAt: (node: String, t: Double)? = nil
    var hp: Double? = nil
    var canPass = false
    var passPending: Bool? = nil, passGrace: Bool? = nil
    var stickLane: String? = nil
    var stickNudge: Double? = nil
    var nudge = 0.0
    var passFrom: Double? = nil
    var dragStart = false, racePass = false, parkedOut = false
    var truckAhead: Car? = nil
    var truckRoom = Double.infinity
    var swipeOffset = 0.0, swipeSlope = 0.0
    var jolt = 0.0, joltRoll = 0.0, joltPitch = 0.0
    var flatbed = false, skid = false, detoured = false
    var spinKicks = 0
    /// Drifts finished without the chrome wheels, which pay nothing (`plainDrifts`, FreeDrive.swift).
    var plainDrifts = 0
    var fishtail: Fishtail? = nil
    var slip: SlipState? = nil
    var driftSteer = 0.0
    var kickSpentAt: Double? = nil
    var slamAt: Double? = nil
    var wheelieT: Double? = nil
    var hopFrom: Double? = nil
    var hopBig = false
    var hopKind: String? = nil
    var hopSeenAt: Double? = nil
    var hopLen = 0.0
    var airPlan: AirPlan? = nil
    /// The parked ramp it is on or flying off (`launchRamp`).
    var rampUp: RampUp? = nil
    var megaPlan: MegaPlan? = nil
    /// A free-driven drawbridge jump on `planJump` (the web's `megaPlan.phys`), where on the
    /// odometer it left the lip, whether the leaf was driven free, the speed up it, and the road past it.
    var jumpPlan: JumpPlan? = nil
    var airFrom = 0.0
    var stuntFree = false
    var rampV = 0.0
    var stuntRunway = Double.infinity
    var bounceT: Double? = nil
    var leanYaw: Double? = nil, bumpAt: Double? = nil, bumpN: Int? = nil
    /// main.js `turfTyres`: 2.2 on a lawn, closer and harder bumps (traffic.js `car.rough`).
    var rough = 1.0
    // Free driving's drawn sidestep lean, inside `yaw` (FreeDrive.swift); the body roll leaves it out.
    var freeLean = 0.0
    var bounceGain: Double? = nil
    var stuntLane: String? = nil
    var stuntCycle: Int? = nil
    var stuntGo = false
    var stuntHinge: Double? = nil, stuntDir: Double? = nil, stuntLand: Double? = nil
    var stuntTip: StuntTip? = nil
    var stuntAir = 0.0
    var archHopLane: String? = nil
    var launchDetour: String? = nil
    var shownLift = 0.0, shownPitch = 0.0, shownBarrel = 0.0, shownFlip = 0.0
    var wear: Wear? = nil
    var guestWreck: (() -> AnyObject?)? = nil
    /// Puts back what `guestWreck` hid, for one that got up again (Game/Rollover.swift).
    var guestMend: (() -> Void)? = nil
    // game/freedrive.js
    var free = false
    var freeSlip = 0.0
    var freeDrift = false
    var freeWallHit = 0.0
    /// How many times it has been staged (sim/traffic.js `stageCar`), for free driving to notice one it slept through.
    var stagings = 0
    /// A breakable wall gone through this frame: how hard it was hit, u/s, or 0.
    var freeSmash = 0.0
    var freeContact: FreeContact? = nil
    var freeKick = 0.0
    var freeUturn = false
    var freeUturns = 0
    /// The chrome wheels' held slide (`DRIFT_CHARGE`, FreeDrive.swift): the step it has reached,
    /// whether it is charging, and the step the last kick paid.
    var slideLevel = 0, slideCharging = false, kickCharge = 0
    /// The last kick came off wheels that charge nothing (`-driftboost classic`), so the chain pays the meter, not the sparks.
    var kickPlain = false
    /// What the garage's parts give the sim (main.js `wearParts`): the ram bar, and the motor's top.
    var armor = 0.0, motor = 1.0
    var pendingTarget: GridTarget? = nil

    // The frame's scratch (the JS keeps these in Maps and Sets inside `update`).
    var leadGap: Double? = nil           // leaderDist.get(car)
    var leader: Car? = nil               // leaderOf.get(car)
    var fleeing = false
    var index = 0                        // cars.indexOf(car), as of this update
    /// The body's pose this frame (what `matrix.compose(pos, quat, scl)` was given).
    var posePosition = SIMD3<Double>(0, 0, 0)
    var poseQuaternion = SIMD4<Double>(0, 0, 0, 1)

    init(d: Int, i: Int, j: Int, s: Double, lane: Lane, isTruck: Bool, colorIndex: Int, model: String?, phase: Double) {
        self.d = d; self.i = i; self.j = j; self.s = s; self.lane = lane
        self.dOut = d; self.isTruck = isTruck; self.colorIndex = colorIndex; self.model = model; self.phase = phase
        self.yaw = dirYaw(d); self.prevSteerYaw = dirYaw(d)
    }

    /// reviveWrecks: every key of the spawn literal but REVIVE_KEEP, copied off a fresh car.
    func revive(from f: Car) {
        d = f.d; i = f.i; j = f.j; s = f.s; lane = f.lane; turn = f.turn; state = f.state
        turnT = f.turnT; turnLen = f.turnLen; entry = f.entry; control = f.control; exit = f.exit; hold = f.hold
        leadIn = f.leadIn; dOut = f.dOut; travelled = f.travelled; speedFactor = f.speedFactor
        v = f.v; prevV = f.prevV; pitch = f.pitch; pitchV = f.pitchV; cornerRoll = f.cornerRoll; cornerRollV = f.cornerRollV
        drift = f.drift; driftAmt = f.driftAmt; driftAmtV = f.driftAmtV; driftSign = f.driftSign
        drifts = f.drifts; driftTier = f.driftTier; driftLapse = f.driftLapse; driftHp = f.driftHp
        overtakes = f.overtakes; dodges = f.dodges; peeks = f.peeks
        brakeLevel = f.brakeLevel; turnLeftLevel = f.turnLeftLevel; turnRightLevel = f.turnRightLevel
        signalHand = f.signalHand; signalT = f.signalT; signalHold = f.signalHold
        intentLane = f.intentLane; intentTurn = f.intentTurn
        boost = f.boost; boostEasing = f.boostEasing; wasBoosting = f.wasBoosting
        lateral = f.lateral; steer = f.steer; wheelAngle = f.wheelAngle; prevSteerYaw = f.prevSteerYaw
        prevTravelled = f.prevTravelled; swerve = f.swerve; swervePhase = f.swervePhase
        pass = f.pass; passing = f.passing; passTarget = f.passTarget; passArmed = f.passArmed
        passArmedFor = f.passArmedFor; passGap = f.passGap; passLeader = f.passLeader
        dodgeGap = f.dodgeGap; dodgeLateral = f.dodgeLateral
        passOffset = f.passOffset; passSlope = f.passSlope; passBank = f.passBank; passCredit = f.passCredit
        route = f.route; routeOnward = f.routeOnward; routeConsumed = f.routeConsumed; lateTurn = f.lateTurn
        parked = f.parked; braking = f.braking; stalled = f.stalled; knock = f.knock
        stun = f.stun; roadblock = f.roadblock; blockAxis = f.blockAxis
        slew = f.slew; slewTarget = f.slewTarget; slewLat = f.slewLat
        brakeCheckArmed = f.brakeCheckArmed; brakeCheckAt = f.brakeCheckAt
        brakeCheckHold = f.brakeCheckHold; brakeCheckAhead = f.brakeCheckAhead
        x = f.x; z = f.z; yaw = f.yaw; crashed = f.crashed; staged = f.staged
        kerbLift = f.kerbLift; stageSignal = f.stageSignal; stageLampsOff = f.stageLampsOff
        pullover = f.pullover; pulloverSlope = f.pulloverSlope; scatter = f.scatter
        aside = f.aside; asideV = f.asideV; asideSlope = f.asideSlope; asideT = f.asideT
        fakeSiren = f.fakeSiren; sirenMid = f.sirenMid
        siren = f.siren; chase = f.chase; pursuit = f.pursuit; ram = f.ram
        uturnWanted = f.uturnWanted; uturn = f.uturn; uturnWait = f.uturnWait; uturnGaveUp = f.uturnGaveUp
        skin = f.skin; skinLamps = f.skinLamps; skinRoot = f.skinRoot; skinMatrix = f.skinMatrix; skinPose = f.skinPose
    }
}

struct TrafficStats {
    var time = 0.0, violations = 0, minGap = Double.infinity, moving = 0, waiting = 0, distance = 0.0
    var routeDesync = 0, routeRefused = 0, passDetours = 0, launchDetours = 0
    var rightOnRed = 0, chaseOnRed = 0, uturns = 0, racePasses = 0
}

func truckPaint(_ index: Int) -> Int {
    for k in 0..<CAR_BODY_COUNT {
        let at = (index + k) % CAR_BODY_COUNT
        if !TRUCK_CAB_BARRED.contains(at) { return at }
    }
    return index
}
func classicModel(_ phase: Double, _ chance: Double) -> String? {
    if !(chance > 0) { return nil }
    let u = jsMod((phase / (Double.pi * 2)) * 997, 1)
    let k = Int((u / chance).rounded(.down))
    return k < CLASSIC_MODELS.count ? CLASSIC_MODELS[k] : nil
}

// --- Geometry of one car against another ----------------------------------------------------------

func circleOffsetOf(_ car: Car?) -> Double { car?.isTruck == true ? TRUCK_LEN * 0.28 : car?.len.map { $0 * 0.28 } ?? CIRCLE_OFFSET }
/// Long enough that its two end circles leave a waist, so it is tested with a third in the middle.
func isLongBody(_ car: Car) -> Bool { car.isTruck || (car.len ?? 0) > 4.6 }
/// How long it is, bumper to bumper.
func lengthOf(_ car: Car) -> Double { car.len ?? (car.isTruck ? TRUCK_LEN : CAR_LEN) }
func envelopeGap(_ lateral: Double, _ leader: Car?) -> Double {
    lateral >= ENVELOPE ? 0 : CIRCLE_OFFSET + circleOffsetOf(leader) + sqrt(ENVELOPE * ENVELOPE - lateral * lateral)
}
func vehicleHalfLen(_ car: Car?) -> Double { (car?.isTruck == true ? TRUCK_LEN : car?.len ?? CAR_LEN) / 2 }
func followGap(_ follower: Car, _ leader: Car?) -> Double {
    follower.ram && leader?.isTaxi == true ? RAM_GAP : vehicleHalfLen(follower) + vehicleHalfLen(leader) + BUMPER_GAP
}
func followGapFor(isTruck: Bool, _ leader: Car) -> Double {
    (isTruck ? TRUCK_LEN : CAR_LEN) / 2 + vehicleHalfLen(leader) + BUMPER_GAP
}
func truckExtra(_ leader: Car?) -> Double { circleOffsetOf(leader) - CIRCLE_OFFSET }
func envelopeRoom(_ car: Car, _ leader: Car, _ yaw: Double? = nil) -> Double {
    let yaw = yaw ?? car.yaw
    let hx = cos(yaw)
    let hz = -sin(yaw)
    let nx = car.x + hx * CIRCLE_OFFSET
    let nz = car.z + hz * CIRCLE_OFFSET
    let off = circleOffsetOf(leader)
    let lx = cos(leader.yaw) * off
    let lz = -sin(leader.yaw) * off
    let reach = ENVELOPE + BODY_MARGIN
    var room = Double.infinity
    for k in (isLongBody(leader) ? [-1.0, 0, 1] : [-1.0, 1]) {
        let rx = leader.x + lx * k - nx
        let rz = leader.z + lz * k - nz
        let along2 = rx * hx + rz * hz
        if along2 <= 0 { continue }
        let lat = abs(rx * hz - rz * hx)
        if lat >= reach { continue }
        room = min(room, along2 - sqrt(reach * reach - lat * lat))
    }
    return max(0, room)
}
func toExit(_ car: Car) -> Double { car.state == "turn" ? (1 - min(car.turnT, 1)) * car.turnLen : -car.s }
func bodyClearance(_ car: Car, _ leader: Car) -> Double {
    let nx = car.x + cos(car.yaw) * CIRCLE_OFFSET
    let nz = car.z - sin(car.yaw) * CIRCLE_OFFSET
    let off = circleOffsetOf(leader)
    let lx = cos(leader.yaw) * off
    let lz = -sin(leader.yaw) * off
    var room = Double.infinity
    for k in (isLongBody(leader) ? [-1.0, 0, 1] : [-1.0, 1]) {
        let d = hypot(leader.x + lx * k - nx, leader.z + lz * k - nz)
        room = min(room, d - ENVELOPE - BODY_MARGIN)
    }
    return max(0, room)
}
func closingFloor(_ car: Car, _ leader: Car) -> Double { max(0, leader.v * cos(leader.yaw - car.yaw)) }

func passLateralOn(_ car: Car) -> Double { 2 * laneOffsetFor(car.d, car.i, car.j) }
func turningAcross(_ car: Car?) -> Bool { passTurnGate && car?.state == "turn" && car?.turn?.hand == "left" }
func peekLateral() -> Double { ENVELOPE + PEEK_MARGIN }
func peeking(_ car: Car, _ leader: Car?) -> Bool {
    car.passing && (car.dodgeLateral ?? 0) < 0 && leader != nil && car.passTarget === leader
}
func turningLeft(_ car: Car?) -> Bool { car?.state == "turn" && car?.turn?.hand == "left" }
func laneLatOf(_ car: Car) -> Double {
    let end = car.lane.path.at(car.lane.length)
    return isXAxis(car.d) ? end.z : end.x
}
func clearOfLane(_ car: Car, _ other: Car) -> Bool {
    let xAxis = isXAxis(car.d)
    let lane = laneLatOf(car)
    let off = circleOffsetOf(other)
    let fx = cos(other.yaw)
    let fz = -sin(other.yaw)
    return [off, -off].allSatisfy { c in abs((xAxis ? other.z + fz * c : other.x + fx * c) - lane) >= peekLateral() }
}
func sideGap(_ car: Car, _ other: Car) -> Double { abs(isXAxis(car.d) ? other.z - car.z : other.x - car.x) }

struct Dodge { var car: Car; var gap: Double; var lateral: Double }
func findDodge(_ cars: [Car], _ taxi: Car, _ passLateral: Double) -> Dodge? {
    let xAxis = isXAxis(taxi.d)
    let sign = dirSign(taxi.d)
    let end = taxi.lane.path.at(taxi.lane.length)
    let laneLat = xAxis ? end.z : end.x
    let centre = xAxis ? nodeZ(taxi.i, taxi.j) : nodeX(taxi.i, taxi.j)
    let toFar = jsSign(centre - laneLat)
    let boxAlong = (xAxis ? nodeX(taxi.i, taxi.j) : nodeZ(taxi.i, taxi.j)) * sign
    let reach = junctionReach(taxi.d, taxi.i, taxi.j)
    let taxiAlong = (xAxis ? taxi.x : taxi.z) * sign
    if boxAlong - taxiAlong > DODGE_SCAN + reach { return nil }
    let kerb = xAxis ? halfRoadX(taxi.j) : halfRoadZ(taxi.i)
    let dodgeWide = abs(laneLat - centre) + kerb - CAR_W / 2
    let dodgeKerb = -(kerb - abs(laneLat - centre) - CAR_W / 2)
    let reachTime = max(0, boxAlong - taxiAlong) / max(taxi.v, SPEED)
    let clearBy = ENVELOPE + DODGE_MARGIN
    var blocker: Car? = nil
    var gap = Double.infinity
    var lats: [Double] = []
    for other in cars {
        if other === taxi || other.crashed { continue }
        let otherAlong = (xAxis ? other.x : other.z) * sign
        if abs(otherAlong - boxAlong) > reach + CAR_LEN / 2 { continue }
        let off = circleOffsetOf(other)
        let fx = cos(other.yaw)
        let fz = -sin(other.yaw)
        var inWay = false
        for k in [0, 0.5, 1] {
            let run = other.v * reachTime * k
            for c in (isLongBody(other) ? [off, -off, 0] : [off, -off]) {
                let lat = xAxis ? other.z + fz * (c + run) : other.x + fx * (c + run)
                lats.append(lat)
                if abs(lat - laneLat) < clearBy { inWay = true }
            }
        }
        if !inWay || cos(other.yaw - taxi.yaw) > 0.7 { continue }
        let ahead = otherAlong - taxiAlong
        if ahead <= 0 || ahead >= gap { continue }
        blocker = other
        gap = ahead
    }
    guard let blocker else { return nil }
    if overtakeDumb { return Dodge(car: blocker, gap: gap, lateral: passLateral) }
    if blocker.v > DODGE_CREEP { return nil }
    func clearAt(_ lateral2: Double) -> Bool { lats.allSatisfy { abs($0 - (laneLat + toFar * lateral2)) >= clearBy } }
    guard let lateral = [passLateral, dodgeKerb, dodgeWide].first(where: clearAt) else { return nil }
    return Dodge(car: blocker, gap: gap, lateral: lateral)
}
func passEase(_ t: Double) -> Double { t * t * (3 - 2 * t) }
func passEaseSlope(_ t: Double) -> Double { 6 * t * (1 - t) }
func laysPassRubber(_ car: Car) -> Bool { car.boost && abs(car.passSlope) > PASS_RUBBER_SLOPE }
func copLaysRubber(_ car: Car) -> Bool {
    if !car.police || !(car.chase > 0) || car.crashed { return false }
    if car.staged { return car.skid && car.v > 2 }
    if car.uturn != nil && car.v > 2 { return true }
    if car.state == "turn" && car.dOut != car.d && car.v > COP_SKID_V && min(car.turnT, 1) * car.turnLen > car.leadIn { return true }
    if abs(car.passSlope) > PASS_RUBBER_SLOPE { return true }
    return car.roadblock > 0 && car.slew > 0 && car.slew < 1 && car.v > 2
}
func seesLeader(_ car: Car) -> Bool {
    car.passOffset < max(ENVELOPE, laneOffsetFor(car.d, car.i, car.j)) && car.passOffset > -ENVELOPE
}
func outOfLane(_ car: Car) -> Bool { (car.police || car.dragStart || car.racePass) && car.passing && !seesLeader(car) }
func freeInLane(_ car: Car) -> Bool {
    if !freeTraffic || car.v < -0.5 { return false }
    if car.s <= 0 || car.s >= car.lane.length { return false }
    let p = car.lane.path.at(car.s)
    let t = car.lane.path.tangentAt(car.s)
    let h = hypot(t.x, t.z)
    let tl = h != 0 ? h : 1
    let dx = car.x - p.x
    let dz = car.z - p.z
    if abs(dx * t.x + dz * t.z) / tl > 1 { return false }
    if abs(dx * t.z - dz * t.x) / tl > FREE_LANE_LAT { return false }
    return (cos(car.yaw) * t.x - sin(car.yaw) * t.z) / tl >= FREE_LANE_COS
}
func followsLeader(_ car: Car) -> Bool { seesLeader(car) || ((car.police || car.racePass) && !car.passing) }
func rams(_ car: Car, _ leader: Car?) -> Bool { car.isTaxi && car.boost && car.hp != nil && !car.canPass && !(leader?.isTruck ?? false) }
func blockPulloverFor(_ car: Car) -> Double {
    if laneBlocks.isEmpty || car.isTaxi || car.crashed || car.roadblock > 0 { return 0 }
    if car.state == "turn" && car.dOut != car.d { return 0 }
    let carAxis = isXAxis(car.d) ? "x" : "z"
    let line = carAxis == "x" ? car.j : car.i
    let pos = along(car.d, car.lane.path.at(car.s))
    var best = 0.0
    for block in laneBlocks {
        if block.axis != carAxis || block.line != line || block.dir == dirSign(car.d) { continue }
        let rel = dirSign(car.d) * (pos - block.s)
        if rel > PULLOVER_CLEAR || rel < -PULLOVER_RANGE { continue }
        best = max(best, rel >= 0 ? 1 : 1 + rel / PULLOVER_RANGE)
    }
    return best
}
func boostGap(_ car: Car, _ leader: Car?) -> Double {
    if car.passOffset > 0 { return min(BOOST_GAP + truckExtra(leader), envelopeGap(car.passOffset, leader)) }
    if peeking(car, leader) { return min(BOOST_GAP + truckExtra(leader), envelopeGap(sideGap(car, leader!), leader)) }
    return BOOST_GAP + truckExtra(leader) + (car.passArmed != nil && !car.passing ? COMBO_TAILGATE : 0)
}
func swingCap(_ car: Car, _ leader: Car?, _ ahead: Double) -> Double {
    guard let leader else { return 0 }
    if !passPaced || !car.passing || car.pass >= 1 || leader !== car.passTarget { return 0 }
    let lateral = passLateralOn(car)
    let fade = PASS_FADE * (lateral / PASS_LATERAL)
    let lv = max(0, leader.v)
    let STEPS = 10
    var cap = Double.infinity
    for k in 1...STEPS {
        let t = car.pass + (1 - car.pass) * Double(k) / Double(STEPS)
        let x = (t - car.pass) * fade
        let lat = passEase(t) * lateral
        let need = min(BOOST_GAP + truckExtra(leader), envelopeGap(lat, leader))
        if need == 0 { break }
        let slack = ahead - need
        if slack >= x { continue }
        cap = min(cap, slack <= 0 ? lv : lv / (1 - slack / x))
    }
    return cap
}
func truckHoldsForPhantom(_ car: Car, _ leader: Car?) -> Bool { car.isTruck && leader?.isTaxi == true && leader!.truckAhead === car }
func blocksOnCentreline(_ car: Car) -> Bool { laneOffsetFor(car.d, car.i, car.j) <= LANE + 1e-9 }

func cruiseCapFor(_ car: Car) -> Double {
    (car.isTruck ? TRUCK_SPEED : car.robo ? ROBO_SPEED * (car.roboPace ?? 1) : SPEED)
        * (1 + (SCATTER_SPEED - 1) * car.scatter)
        * (1 + (CHASE_SPEED - 1) * car.chase)
        * (1 + (PURSUIT_LIFT - 1) * car.pursuit)
        * (1 - PULLOVER_BRAKE * car.pullover)
        * (car.asideT > 0 ? max(0, 1 - 1.1 * car.aside) : 1)
}
func asideNow(_ car: Car) -> Bool { car.aside > SIREN_CLEAR }
func chaseAccelFor(_ car: Car) -> Double {
    (car.robo ? ROBO_ACCEL_SCALE * (car.roboZip ?? 1) : 1) * max(
        ACCEL + (scatterAccel() - ACCEL) * car.scatter,
        ACCEL + (CHASE_ACCEL - ACCEL) * car.chase + (PURSUIT_ACCEL - CHASE_ACCEL) * car.pursuit)
}
func steerToward(_ angle: Double, _ yaw: Double, _ prevYaw: Double, _ ds: Double, _ wheelbase: Double = WHEELBASE) -> Double {
    if !(ds > 1e-4) { return angle }
    let dYaw = jsMod(yaw - prevYaw + .pi * 3, .pi * 2) - .pi
    let target = max(-STEER_MAX, min(STEER_MAX, atan((wheelbase * dYaw) / ds) * STEER_GAIN))
    return angle + (target - angle) * min(1, ds / STEER_EASE)
}

func along(_ d: Int, _ p: XZ) -> Double { isXAxis(d) ? p.x : p.z }
func yawOf(_ t: XZ) -> Double { atan2(-t.z, t.x) }
func exitToward(_ net: RoadNet, _ lane: Lane, _ d: Int) -> Turn? {
    for id in lane.exits {
        let turn = net.turnById[id]!
        if net.dirOfLane(net.laneById[turn.outLane]!) == d { return turn }
    }
    return nil
}
func syncGrid(_ car: Car) {
    let net = cityNet!
    let to = net.nodeById[car.lane.to]!
    car.i = to.gi
    car.j = to.gj
    car.d = net.dirOfLane(car.lane)
}
func gridOf(_ net: RoadNet, _ nodeId: String) -> (Int, Int) {
    let node = net.nodeById[nodeId]!
    return (node.gi, node.gj)
}
func straightExit(_ net: RoadNet, _ lane: Lane, open: Bool = false) -> Turn? {
    for id in lane.exits {
        let tn = net.turnById[id]!
        if tn.hand == "straight" && (!open || !closedLanes.contains(tn.outLane)) { return tn }
    }
    return nil
}

func isCurvedLane(_ lane: Lane?) -> Bool { lane != nil && lane!.path.kind != "line" }
func curvedTurn(_ turn: Turn?) -> Bool { turn?.curved ?? false }
func bezier(_ p0: XZ, _ p1: XZ, _ p2: XZ, _ t: Double) -> XZ {
    let mt = 1 - t
    return XZ(x: mt * mt * p0.x + 2 * mt * t * p1.x + t * t * p2.x, z: mt * mt * p0.z + 2 * mt * t * p1.z + t * t * p2.z)
}
func turnPosition(_ car: Car, _ u: Double) -> XZ {
    if curvedTurn(car.turn) { return car.turn!.path.at(u * car.turn!.path.length) }
    return bezier(car.entry!, car.control!, car.exit!, u)
}
func arcLength(_ entry: XZ, _ control: XZ, _ exit: XZ, _ turn: Turn) -> Double {
    if curvedTurn(turn) { return max(0.1, turn.path.length) }
    return max(0.1, hypot(control.x - entry.x, control.z - entry.z) + hypot(exit.x - control.x, exit.z - control.z))
}
func curvedTurnYaw(_ car: Car, _ t: Double) -> Double { yawOf(car.turn!.path.tangentAt(t * car.turn!.path.length)) }
struct PlannedTurn { var entry: XZ, control: XZ, exit: XZ; var leadIn: Double, turnLen: Double; var turn: Turn }
func plannedTurn(_ car: Car) -> PlannedTurn? {
    if car.state != "drive" || car.route.isEmpty { return nil }
    let net = cityNet!
    guard let turn = exitToward(net, car.lane, car.route[0]) else { return nil }
    let entry = car.lane.path.at(car.lane.length)
    let exit = net.laneById[turn.outLane]!.path.at(0)
    let control = turn.control
    let leadIn = runUp(car.lane)
    return PlannedTurn(entry: entry, control: control, exit: exit, leadIn: leadIn,
                       turnLen: leadIn + arcLength(entry, control, exit, turn), turn: turn)
}
/// The straight run-up from the hold line to the junction: STOP_SETBACK, or the whole street where that is shorter
/// (the 2.78 stub on the south ring; every car that crossed it hopped back first).
func runUp(_ lane: Lane) -> Double { min(STOP_SETBACK, lane.length) }
func turnPointAt(_ car: Car, _ t: Double) -> (x: Double, z: Double, travelled: Double) {
    let p = turnPosition(car, t)
    return (p.x, p.z, car.leadIn + t * (car.turnLen - car.leadIn))
}
func lerpAngle(_ a: Double, _ b: Double, _ t: Double) -> Double {
    let delta = jsMod(b - a + .pi * 3, .pi * 2) - .pi
    return a + delta * t
}
