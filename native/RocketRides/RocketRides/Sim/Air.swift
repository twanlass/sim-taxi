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
// Every bridge stands `BANK_LAND` further from its bank road, so the corner is that much further back.
let DRIFT_LAUNCH_GRACE = 12.0 + BANK_LAND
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
struct AirPlan {
    var v: Double, len: Double, apex: Double, vy: Double, g: Double, natural: Double, turns: Double, spin: Double
    /// `planRampAir`'s: the lip's height, the parabola's coefficient and where its top is from the lip.
    var y0 = 0.0, k = 0.0, xp = 0.0
}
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

// The drawbridge jump on physics (sim/traffic.js `planJump`, the reasons are beside it there): in free
// driving it is one projectile off the taxi's own speed and the leaf's own angle, with no height or landing
// spot filled in, and no flip. The rails keep the assisted flight above, and Big Air off an arch is
// `planBigAir` everywhere, roll and all. `setBridgeAir("classic")` is the old flight with the flip.
let JUMP_G = 38.0
let JUMP_POP = 1.4
let JUMP_REF_VY = 24.0
let JUMP_FALL_FOLLOW = 0.5
let JUMP_FALL_MAX = 0.5

/// `flip` is the web's name for "counts as Mega Air" (the slam, the slow-mo): nothing flips on it.
struct JumpPlan { var v: Double, vx: Double, vy: Double, y0: Double, th: Double, t: Double, len: Double, natural: Double, apex: Double, vyLand: Double, flip = false }

/// A jump off a ramp at `th` radians, `y0` up, at `v` along it. `runway` is how far there is road to
/// come down on, from the lip: it takes forward speed off and leaves the arc's height and time alone.
func planJump(_ v: Double, _ th: Double, _ y0: Double, _ runway: Double = .infinity) -> JumpPlan {
    let vy = JUMP_POP * v * sin(th)
    let vyLand = sqrt(vy * vy + 2 * JUMP_G * y0)
    let t = max(1e-3, (vy + vyLand) / JUMP_G)
    let natural = v * cos(th) * t
    let len = max(1e-3, min(natural, runway))
    return JumpPlan(v: v, vx: len / t, vy: vy, y0: y0, th: th, t: t, len: len, natural: natural, apex: y0 + (vy * vy) / (2 * JUMP_G), vyLand: vyLand)
}
/// Height over the road, `x` units on from the lip.
func jumpHeightAt(_ plan: JumpPlan, _ x: Double) -> Double {
    let t = x / plan.vx
    return max(0, plan.y0 + plan.vy * t - (JUMP_G / 2) * t * t)
}
/// The body's pitch there: the ramp's own angle at the lip, nose down past the apex.
func jumpPitchAt(_ plan: JumpPlan, _ x: Double) -> Double {
    let vyNow = plan.vy - JUMP_G * (x / plan.vx)
    if vyNow >= 0 { return plan.vy > 1e-6 ? (plan.th * vyNow) / plan.vy : 0 }
    return max(-JUMP_FALL_MAX, JUMP_FALL_FOLLOW * atan2(vyNow, plan.vx))
}
/// One step of the run up to and up a leaf at `th`: the engine up to `top`, gravity down the slope.
func climbStep(_ v: Double, _ th: Double, _ dt: Double, top: Double, pull: Double) -> Double {
    let thrust = v < top ? min(pull * dt, top - v) : 0
    return max(0, v + thrust - JUMP_G * sin(th) * dt)
}
/// Whether a taxi `run` units short of the hinge at `v` gets up the leaf and over the gap to the far
/// one. `rate` is how fast the leaf is still rising, rad/s.
func clearsGap(_ v0: Double, _ run: Double, _ th0: Double, _ leafLen: Double, top: Double, pull: Double, rate: Double = 0) -> Bool {
    let dt = 1.0 / 60
    var v = v0
    var th = th0
    var h = -run
    for _ in 0..<240 {
        let on = h > 0
        v = climbStep(v, on ? th : 0, dt, top: top, pull: pull)
        h += v * cos(on ? th : 0) * dt
        th += rate * dt
        if h >= leafLen * cos(th) {
            let gap = 2 * leafLen * (1 - cos(th))
            // Level with the lip it left, where the far leaf's is.
            let vx = 2 * v * cos(th)
            return (vx * JUMP_POP * v * sin(th)) / JUMP_G >= gap
        }
    }
    return false
}
// The parked ramp truck's ramp (sim/traffic.js, the reasons are beside it there): Big Air with a ramp in
// front, leaving from the lip's height. The apex is over the lip, and tops out under Mega Air's 14.
let RAMP_APEX_MIN = 9.0
let RAMP_APEX_MAX = 13.5
/// The nose goes from the ramp's angle to the flight's over this much of the flight.
let RAMP_PITCH_BLEND = 0.12
/// `roll`: how far the truck leans, half up on the kerb.
struct RampUp { var run: Double, lip: Double, y0: Double, th: Double, roll: Double }

/// The flight off a ramp's lip `y0` up at `v`. `window` is where it may come down, from the lip.
func planRampAir(_ v: Double, _ y0: Double, _ window: AirWindow? = nil, _ spin: Double = 1) -> AirPlan {
    let v = max(v, HOP_MIN_V)
    let pop = AIR_POP * sqrt(v / AIR_REF_V)
    let apex = min(RAMP_APEX_MAX, max(RAMP_APEX_MIN, y0 + (pop * pop) / (2 * AIR_G)))
    // Up `apex - y0` and down `apex` under one gravity.
    let reach = sqrt(apex - y0) + sqrt(apex)
    let natural = v * reach * sqrt(2 / AIR_G)
    let len = window.map { max($0.min, min($0.max - v / 30, natural)) } ?? natural
    let k = pow(reach / len, 2)
    let roll = rollPlan(v, len / v, spin)
    // `vy` is what it comes down at, which is what the slam scales by.
    return AirPlan(v: v, len: len, apex: apex, vy: 2 * sqrt(apex * k) * v, g: AIR_G, natural: natural, turns: roll.turns, spin: roll.spin,
                   y0: y0, k: k, xp: sqrt((apex - y0) / k))
}
/// Send `car` up a parked ramp: `run` is the road from here to the lip.
func launchRamp(_ car: Car, v: Double, run: Double, lip: Double, y0: Double, th: Double, window: AirWindow, spin: Double, roll: Double = 0) {
    if car.hopFrom != nil { return }
    launchHop(car, true, v: v)
    car.hopKind = "ramp"
    let plan = planRampAir(v, y0, window, spin)
    car.airPlan = plan
    car.rampUp = RampUp(run: run, lip: lip, y0: y0, th: th, roll: roll)
    car.hopLen = run + plan.len
}
/// Is `car` still on the ramp rather than off the end of it?
func onRamp(_ car: Car) -> Bool {
    guard let from = car.hopFrom, car.hopKind == "ramp", let up = car.rampUp else { return false }
    return car.travelled - from < up.run
}
/// A car on a ramp hop: on the deck by its nose and tail, then on the parabola.
func rampPose(_ car: Car) -> (y: Double, pitch: Double, u: Double, up: Bool) {
    guard let from = car.hopFrom, let r = car.rampUp, let plan = car.airPlan else { return (0, 0, 0, false) }
    let x = car.travelled - from - r.run
    if x < 0 {
        let at = { (h: Double) in max(0, h) * tan(r.th) }
        let nose = at(r.lip + x + CAR_LEN / 2), tail = at(r.lip + x - CAR_LEN / 2)
        return ((nose + tail) / 2, atan2(nose - tail, CAR_LEN), 0, true)
    }
    let u = min(1, x / plan.len)
    let climb = -2 * plan.k * (x - plan.xp)
    let own = max(-AIR_PITCH_MAX, min(AIR_PITCH_MAX, AIR_PITCH_FOLLOW * atan(climb)))
    let w = min(1, u / RAMP_PITCH_BLEND)
    return (max(0, plan.apex - plan.k * pow(x - plan.xp, 2)), r.th + (own - r.th) * w, u, false)
}
/// How far through the air part of a bridge or ramp jump the taxi is, 0 to 1; 0 while still on the leaf or the ramp.
func airProgress(_ car: Car) -> Double {
    if car.hopFrom != nil && car.hopKind == "ramp" { return rampPose(car).u }
    guard car.hopFrom != nil, let plan = car.jumpPlan else { return 0 }
    return min(1, max(0, (car.travelled - car.airFrom) / plan.len))
}
func megaFlipAt(_ v: Double) -> Double {
    if bridgeAirOn { return 0 }
    if v <= FLIP_FROM || v >= flipTo { return 0 }
    let k = (v - FLIP_FROM) / (flipTo - FLIP_FROM)
    return -Double.pi * 2 * flipTurns * k * k * (3 - 2 * k)
}
func hopLenOf(_ car: Car) -> Double {
    car.hopKind == "bridge" || car.hopKind == "ramp" ? car.hopLen : car.hopBig ? (car.airPlan?.len ?? DRIFT_LAUNCH_LEN) : HOP_LEN
}
func airborneHeight(_ car: Car) -> Double {
    if car.hopFrom == nil { return 0 }
    if car.hopKind == "bridge" { return car.stuntAir }
    if car.hopKind == "ramp" { return rampPose(car).y }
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
    let roll = rollPlan(v, len / v, spin)
    return AirPlan(v: v, len: len, apex: apex, vy: vy, g: g, natural: natural, turns: roll.turns, spin: roll.spin)
}
/// The roll a flight of `flight` seconds launched at `v` has in it.
func rollPlan(_ v: Double, _ flight: Double, _ spin: Double) -> (turns: Double, spin: Double) {
    let refFlight = DRIFT_LAUNCH_LEN / AIR_REF_V
    let turns = max(1, (v / AIR_REF_V * flight / refFlight + 0.15).rounded(.down))
    return (turns, spin < 0 ? -1 : 1)
}
func airHeightAt(_ plan: AirPlan, _ u: Double) -> Double { 4 * plan.apex * u * (1 - u) }
func airRollAt(turns: Double, spin: Double, _ u: Double) -> Double {
    if !barrelRollOn || u <= BARREL_FROM || u >= BARREL_TO { return 0 }
    let k = (u - BARREL_FROM) / (BARREL_TO - BARREL_FROM)
    let a = AIR_SPIN_RAMP
    let norm = 1 - a
    var s: Double
    if k < a { s = k * k / (2 * a * norm) }
    else if k > 1 - a { s = 1 - (1 - k) * (1 - k) / (2 * a * norm) }
    else { s = (k - a / 2) / norm }
    return spin * Double.pi * 2 * turns * s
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
    car.jumpPlan = nil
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
