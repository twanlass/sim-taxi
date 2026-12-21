import Foundation

// sim/traffic.js: the hops. The arch hop, Big Air off a drift kick (planBigAir), Mega Air off the
// drawbridge leaf (planMegaAir), the flip and barrel roll, and the landing bounce.

let MEGA_AIR_HEIGHT = 14.0
let MEGA_AIR_PAST = 3.25
let FLIP_FROM = 0.06
let FLIP_TO = 0.86
let FLIP_TURNS = 2.0
let CLASSIC_FLIP_TO = 0.8
let MEGA_REF_V = 34.0
let MEGA_REF_TH = 26.5 * Double.pi / 180
let MEGA_REF_Y0 = 2.7
let MEGA_REF_LEN = 20.0
let MEGA_KICK = 30 * Double.pi / 180
let MEGA_APEX_MIN = 10.5
let MEGA_APEX_MAX = 17.0
let MEGA_REF_K = pow((sqrt(MEGA_AIR_HEIGHT - MEGA_REF_Y0) + sqrt(MEGA_AIR_HEIGHT)) / MEGA_REF_LEN, 2)
let MEGA_G = 2 * MEGA_REF_K * pow(MEGA_REF_V, 2)
let MEGA_POP = 2 * sqrt((MEGA_AIR_HEIGHT - MEGA_REF_Y0) * MEGA_REF_K) * MEGA_REF_V
let MEGA_REF_VY_LAND = 2 * sqrt(MEGA_AIR_HEIGHT * MEGA_REF_K) * MEGA_REF_V
let HOP_LEN = 5.5
let HOP_HEIGHT = 2.75
let HOP_PITCH = 0.34
let BOUNCE_DUR = 0.7
let BOUNCE_HEIGHT = 0.8
let BOUNCE_CYCLES = 3.0
let BOUNCE_DECAY = 2.2
let BOUNCE_SQUAT = 0.34
let BOUNCE_PITCH = 1.7
let BOUNCE_ROLL = 0.05
let BOUNCE_ROLL_CYCLES = 2.0
let DRIFT_LAUNCH_LEN = 20.0
let DRIFT_LAUNCH_HEIGHT = 10.0
let DRIFT_LAUNCH_PITCH = 0.5
let DRIFT_LAUNCH_GRACE = 12.0
let DRIFT_LAUNCH_CLEAR = 1.6
let AIR_REF_V = 31.0
let AIR_G = 8 * DRIFT_LAUNCH_HEIGHT * pow(AIR_REF_V, 2) / pow(DRIFT_LAUNCH_LEN, 2)
let AIR_POP = 4 * DRIFT_LAUNCH_HEIGHT * AIR_REF_V / DRIFT_LAUNCH_LEN
let AIR_APEX_MIN = 7.0
let AIR_APEX_MAX = 13.0
let AIR_LAND_MIN = 0.6
let AIR_LAND_HOLD = 1.5
let AIR_PITCH_FOLLOW = 0.45
let AIR_PITCH_MAX = 0.62
let AIR_SPIN_RAMP = 0.18
let HOP_MIN_V = SPEED
let HOP_FLOOR_V = SPEED / 2
let DRIFT_SLAM = 1.8
let BARREL_FROM = 0.12
let BARREL_TO = 0.78
let BARREL_PIVOT = TAXI_ROLL_PIVOT

struct AirWindow { var min: Double, max: Double }
struct AirPlan { var v: Double, len: Double, apex: Double, vy: Double, g: Double, natural: Double, turns: Double, spin: Double }
struct MegaPlan { var v: Double, y0: Double, apex: Double, len: Double, k: Double, xp: Double, natural: Double, vyLand: Double, flip: Bool }

// A flat leaf is a flat road (sim/traffic.js `megaRamp`): the lip kick and the apex floor ramp in
// with the leaf's angle up to MEGA_FULL_TH (= STUNT_FROM), and the flip needs MEGA_FLIP_TH.
// `?leafair=classic` (full kick at any angle) is not ported.
let MEGA_FULL_TH = 8 * Double.pi / 180
let MEGA_FLIP_TH = 6 * Double.pi / 180
func megaRamp(_ th: Double) -> Double {
    let k = min(1, max(0, th / MEGA_FULL_TH))
    return k * k * (3 - 2 * k)
}
func megaFlipsAt(_ th: Double) -> Bool { th >= MEGA_FLIP_TH }

func planMegaAir(_ v: Double, _ th: Double, _ y0: Double, _ window: AirWindow? = nil) -> MegaPlan {
    let v = max(v, HOP_MIN_V)
    let r = megaRamp(th)
    let flip = megaFlipsAt(th)
    let vy = MEGA_POP * (sin(th + MEGA_KICK * r) / sin(MEGA_REF_TH + MEGA_KICK)) * sqrt(v / MEGA_REF_V)
    let floor = y0 + (MEGA_APEX_MIN - y0) * r * r
    let apex = min(MEGA_APEX_MAX, max(floor, y0 + vy * vy / (2 * MEGA_G), y0 + 1e-3))
    let a = apex - y0
    let natural = (sqrt(a) + sqrt(apex)) / sqrt(MEGA_G / (2 * v * v))
    let len: Double
    if let w = window {
        len = flip ? max(w.min, min(w.max - v / 30, natural)) : max(1e-3, min(w.max - v / 30, natural))
    } else { len = natural }
    let k = pow((sqrt(a) + sqrt(apex)) / len, 2)
    return MegaPlan(v: v, y0: y0, apex: apex, len: len, k: k, xp: sqrt(a / k), natural: natural, vyLand: 2 * sqrt(apex * k) * v, flip: flip)
}
func megaFlipAt(_ v: Double) -> Double {
    if v <= FLIP_FROM || v >= flipTo { return 0 }
    let k = (v - FLIP_FROM) / (flipTo - FLIP_FROM)
    return -Double.pi * 2 * flipTurns * k * k * (3 - 2 * k)
}
func hopLenOf(_ car: Car) -> Double {
    car.hopKind == "bridge" ? car.hopLen : car.hopBig ? (car.airPlan?.len ?? DRIFT_LAUNCH_LEN) : HOP_LEN
}
func airborneHeight(_ car: Car) -> Double {
    if car.hopFrom == nil { return 0 }
    if car.hopKind == "bridge" { return car.stuntAir }
    if car.hopBig, let plan = car.airPlan { return airHeightAt(plan, hopProgress(car)!) }
    return (car.hopBig ? DRIFT_LAUNCH_HEIGHT : HOP_HEIGHT) * sin(.pi * hopProgress(car)!)
}
func bounceEnvelope(_ u: Double) -> Double { exp(-BOUNCE_DECAY * u) }
func landingBounce(_ t: Double) -> Double {
    let u = t / BOUNCE_DUR
    if u < 0 || u >= 1 { return 0 }
    let swing = -sin(.pi * 2 * BOUNCE_CYCLES * u)
    return bounceEnvelope(u) * swing * (swing > 0 ? BOUNCE_HEIGHT : BOUNCE_SQUAT)
}
func landingRoll(_ t: Double) -> Double {
    let u = t / BOUNCE_DUR
    if u < 0 || u >= 1 { return 0 }
    return bounceEnvelope(u) * sin(.pi * 2 * BOUNCE_ROLL_CYCLES * u) * BOUNCE_ROLL
}
func bigAirWindow(_ x: Double, _ z: Double, _ dz: Double) -> AirWindow? {
    let net = cityNet!
    var deck: Lane? = nil
    var off = Double.infinity
    for lane in net.lanes {
        let a = lane.path.at(0)
        let b = lane.path.at(lane.length)
        if abs(a.x - b.x) > 0.5 || jsSign(b.z - a.z) != dz { continue }
        if z < min(a.z, b.z) - 0.5 || z > max(a.z, b.z) + 0.5 { continue }
        let d = abs(x - a.x)
        if d < off {
            off = d
            deck = lane
        }
    }
    guard let deck, off <= 3 else { return nil }
    guard let on = straightExit(net, deck), let beyond = net.laneById[on.outLane] else { return nil }
    let start = abs(beyond.path.at(0).z - z)
    let hold = beyond.length - STOP_SETBACK - AIR_LAND_HOLD
    return AirWindow(min: start + AIR_LAND_MIN, max: start + max(AIR_LAND_MIN, hold))
}
func planBigAir(_ v: Double, _ window: AirWindow? = nil, _ spin: Double = 1) -> AirPlan {
    let v = max(v, HOP_MIN_V)
    var vy = AIR_POP * sqrt(v / AIR_REF_V)
    var g = AIR_G
    var apex = vy * vy / (2 * g)
    if apex < AIR_APEX_MIN || apex > AIR_APEX_MAX {
        apex = min(AIR_APEX_MAX, max(AIR_APEX_MIN, apex))
        vy = sqrt(2 * g * apex)
    }
    let natural = 2 * v * vy / g
    var len = natural
    if let window { len = max(window.min, min(window.max - v / 30, natural)) }
    if len != natural {
        g = 8 * apex * v * v / (len * len)
        vy = 4 * apex * v / len
    }
    let flight = len / v
    let refFlight = DRIFT_LAUNCH_LEN / AIR_REF_V
    let turns = max(1, (v / AIR_REF_V * flight / refFlight + 0.15).rounded(.down))
    return AirPlan(v: v, len: len, apex: apex, vy: vy, g: g, natural: natural, turns: turns, spin: spin < 0 ? -1 : 1)
}
func airHeightAt(_ plan: AirPlan, _ u: Double) -> Double { 4 * plan.apex * u * (1 - u) }
func airRollAt(_ plan: AirPlan, _ u: Double) -> Double {
    if !barrelRollOn || u <= BARREL_FROM || u >= BARREL_TO { return 0 }
    let k = (u - BARREL_FROM) / (BARREL_TO - BARREL_FROM)
    let a = AIR_SPIN_RAMP
    let norm = 1 - a
    var s: Double
    if k < a { s = k * k / (2 * a * norm) }
    else if k > 1 - a { s = 1 - (1 - k) * (1 - k) / (2 * a * norm) }
    else { s = (k - a / 2) / norm }
    return plan.spin * Double.pi * 2 * plan.turns * s
}
func barrelRollAt(_ u: Double) -> Double {
    if !barrelRollOn || u <= BARREL_FROM || u >= BARREL_TO { return 0 }
    let k = (u - BARREL_FROM) / (BARREL_TO - BARREL_FROM)
    return Double.pi * 2 * k * k * (3 - 2 * k)
}
func launchHop(_ car: Car, _ big: Bool = false, v: Double? = nil, dz: Double? = nil, spin: Double = 1) {
    if car.hopFrom != nil { return }
    car.hopFrom = car.travelled
    car.hopBig = big
    car.hopSeenAt = nil
    car.airPlan = nil
    car.megaPlan = nil
    if big && airPhysicsOn {
        let dir = dz ?? dirSign(car.d)
        car.airPlan = planBigAir(v ?? car.v, bigAirWindow(car.x, car.z, dir), spin)
    }
}
func onDriftLaunch(_ car: Car) -> Bool { car.hopFrom != nil && car.hopBig == true }
func hopProgress(_ car: Car) -> Double? {
    guard let from = car.hopFrom else { return nil }
    return min(1, (car.travelled - from) / hopLenOf(car))
}
