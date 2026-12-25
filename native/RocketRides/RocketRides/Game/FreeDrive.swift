import Foundation

// game/freedrive.js: free driving (Joystick mode). The taxi as a body with a heading and a speed,
// steered straight off the stick, with no lane, no queued turn and no hold line.
//
// **The taxi leaves the traffic model.** `taxi.free` takes it out of every simulation loop on a
// staged car's terms (Sim/TrafficUpdate.swift) and this file owns `x`, `z`, `yaw` and `v`. It keeps
// the render pass, the collision detector, the fare loop and, while plainly in a lane, a place in
// that lane's queue (`freeInLane`).
// **The stick is a heading.** Its screen direction is turned back into a ground direction through
// the live camera (`toScreen`), so the taxi goes where the thumb points on screen.
// **It has weight.** The body carries a velocity. The tyres hold it sideways up to `latGrip` and no
// further; the swing has inertia (`yawLag`) and is capped by the turning circle at that speed.
// **Buildings, water and the coast stop it; kerbs do not, and nothing it slides along slows it.**
// The body is a circle of `bodyR` in one signed distance field (FreeCollider.swift). A contact
// pushes it out along the field's normal and takes away only the velocity going into the wall.
// **It still tells the city where it is.** Each frame the nearest lane running the taxi's way is
// written to `taxi.lane`/`s`/`d`/`i`/`j`.
//
// Ported at its defaults: the gas pedal (`gasPedal` 1), the handbrake drift (`driftHold` 1), the
// stick as a heading (`turnSteer` 0, `invertSteer` 0, `magnetOnStick` 0), the arms that smash
// (`bridgeSmash` 1). The other side of each of those switches is the Drive panel's or a
// `?x=classic`, and is marked where it was left out.

// Top speed with Loco held when the owner does not pass the game's own (`boostCruise`).
let FREE_LOCO_SPEED = 18.7
private let FREE_ACCEL = 9.0
// Coming down from Loco to cruise, u/s²: 30 is Loco to cruise in ~0.35s ("when you're letting go, it's off").
private let COAST = 30.0
// With neither pedal down the car rolls to a stop at this, u/s²: 18.7 to nothing in ~6s.
private let ROLL = 3.0
// Reverse: hold the brake once stopped, and it backs up at `REVERSE_ACCEL`.
private let REVERSE_ACCEL = 6.0
// ...and only with the stick pulled back as well: pointing more than this far off the nose.
private let REVERSE_BACK = Double.pi / 2
// The drift: while it lasts the tyres take a slide back at `DRIFT_GRIP` instead of `LAT_GRIP`, the
// nose may swing `DRIFT_TURN` times as fast, and it costs `DRIFT_SCRUB` of speed a second. It ends
// when the stick stops asking for a turn for `DRIFT_UNWIND` seconds, under `DRIFT_END_V`, on a wall.
private let DRIFT_MIN_V_FREE = 10.0
private let DRIFT_END_V = 6.0
private let DRIFT_GRIP = 9.0
private let DRIFT_TURN = 1.4
private let DRIFT_SCRUB = 2.0
private let DRIFT_UNWIND = 0.35
// The handbrake drift: the brake going down while the stick asks for a turn at speed is a
// handbrake. Back on the gas, once the nose has come round this far, counted from the start of the
// corner (`cornerSwept`), it kicks.
private let DRIFT_HOLD_KICK_DEG = 30.0
// What counts as one corner for `cornerSwept`: the nose turning the same way, without a pause of
// more than `CORNER_QUIET` seconds under `CORNER_SPIN` rad/s.
private let CORNER_SPIN = 0.3
private let CORNER_QUIET = 0.3
// The U-turn: a second brake press inside a handbrake drift, within `UTURN_WINDOW` seconds of
// letting go of the first, swings the nose on round until it faces back the way the car came into
// the corner, at a half turn per `UTURN_TIME`: a hairpin `v · UTURN_TIME / π` in radius (3.8 units
// at 20 u/s). The stick pushed on round tightens it up to `UTURN_STEER` times, against it widens it.
private let UTURN_WINDOW = 0.5
private let UTURN_TIME = 0.6
private let UTURN_STEER = 1.5
// The turn detent: once a corner has swung `DETENT_FROM`, a nose within `DETENT` of a street's
// direction is held on it, unless the stick asks for more than `DETENT_BREAK` past that street.
// The stick moving `DETENT_MOVE` from where it was when the detent caught lets go of it.
private let DETENT_FROM = 45 * Double.pi / 180
private let DETENT = 25 * Double.pi / 180
private let DETENT_BREAK = 40 * Double.pi / 180
private let DETENT_MOVE = 12 * Double.pi / 180
// Off the arch (`bigAir`): a taxi on the gas crossing an arched bridge within `ARCH_ALIGN` of
// straight along it leaves the deck `HOP_LEN / 2` short of the crest, and with a drift kick in hand
// (or spent within `DRIFT_LAUNCH_GRACE` of travel) that hop is Big Air. A drift still sliding at the
// launch counts as the kick and is allowed `ARCH_ALIGN_SLIDE`; so is one a wall ended within the
// grace (`wallSlideAt`: 7 of 24 sampled corners onto the arches lost their slide to the end post).
private let ARCH_ALIGN = 20 * Double.pi / 180
private let ARCH_ALIGN_SLIDE = 35 * Double.pi / 180
// The drawbridge (`bridgeGate`): the arms are a wall from when they start down until they are half
// way back up. How far short of the arm the launch reaches back, past the body's own radius: a
// frame at Loco is 0.4 units, so 1.5 is several frames' warning.
private let MEGA_AIR_REACH = 1.5
// Smashing the arms (`bridgeSmash`): on the gas at speed the arms give whenever the leaves are
// below the window's top, up the leaf and Mega Air off it above `SMASH_FLAT` or while lifting,
// through the arms and straight across while it is flat.
private let SMASH_FLAT = 2 * Double.pi / 180
/// How high the taxi can be and still go through an arm rather than over it (the arm's top and a little).
private let ARM_TOP = 1.3
/// The detent's angles, for a steering overlay.
let DETENT_ANGLES = (from: DETENT_FROM, catch: DETENT, break: DETENT_BREAK, move: DETENT_MOVE)
// The stick is asking for a turn: the heading it wants is this far off the nose, or the nose is
// already swinging this fast.
private let ASK_OFF = 0.15
private let ASK_SPIN = 0.6
// Under this the car counts as stopped, for the reverse.
private let STOPPED_V = 0.3

// The L train's columns are steered round, not hit — game/freedrive.js `nudgeRoundPosts` (#975).
let NUDGE_LOOK = 6.0
let NUDGE_MARGIN = 0.05
/// Half the taxi's drawn width, the body's radius for the columns only.
let NUDGE_BODY = 1.0
private let NUDGE_LEAN_RATE = 10.0
private let NUDGE_LEAN = 0.35

/// game/freedrive.js `nudgeRoundPosts`: the offset that slides a body of radius `R` at (x, z), moving
/// along the unit `m` (nil standing still), off its line round each post — a steady sidestep from
/// `NUDGE_LOOK` out to where it would touch, and never ending a step inside the clearance.
func nudgeRoundPosts(_ x: Double, _ z: Double, _ m: XZ?, _ step: Double, _ R: Double, _ posts: [FreePost],
                     room: (Double, Double) -> Double = { _, _ in 0 }) -> XZ {
    var ox = 0.0
    var oz = 0.0
    for p in posts {
        let C = R + p.r + NUDGE_MARGIN
        let dx = x + ox - p.x
        let dz = z + oz - p.z
        if abs(dx) > C + NUDGE_LOOK + 1 || abs(dz) > C + NUDGE_LOOK + 1 { continue }
        if let m {
            let ahead = -(dx * m.x + dz * m.z)
            let lat = dz * m.x - dx * m.z
            if ahead > -C && ahead < C + NUDGE_LOOK && abs(lat) < C {
                var side = jsSign(lat)
                if abs(lat) < 1e-3 {
                    side = room(x + ox - m.z * C, z + oz + m.x * C) >= room(x + ox + m.z * C, z + oz - m.x * C) ? 1 : -1
                }
                let want = side * C - lat
                let left = ahead - C
                let take = left > step ? step / left : 1
                ox += -m.z * want * take
                oz += m.x * want * take
            }
        }
        let ex = x + ox - p.x
        let ez = z + oz - p.z
        let d = jsHypot(ex, ez)
        if d < C {
            let ux = d > 1e-6 ? ex / d : (m != nil ? -m!.z : 1)
            let uz = d > 1e-6 ? ez / d : (m != nil ? m!.x : 0)
            ox += ux * (C - d)
            oz += uz * (C - d)
        }
    }
    return XZ(x: ox, z: oz)
}
// Corners the body is about to clip are steered round, not snagged on — game/freedrive.js
// `nudgeRoundCorners`. Within `CORNER_LOOK` of where the body would touch, a sidestep of at most
// `cornerReach` that puts its line clear for `CORNER_PAST` beyond is taken at the columns' steady rate,
// done `CORNER_EARLY` short of the contact. A wall with no clear line in reach is the wall model's.
let CORNER_LOOK = 6.0
let CORNER_PAST = 4.0
let CORNER_MARGIN = 0.05
let CORNER_REACH = 1.1
private let CORNER_GLANCE = 0.3
private let CORNER_EARLY = 1.0
private let CORNER_STEP = 0.4
private let CORNER_SIDE_STEP = 0.1

/// game/freedrive.js `nudgeRoundCorners`: the offset that takes a body of radius `R` at (x, z), moving
/// along the unit `m` by `step` this sub-step, round a corner of the collider it is about to clip.
func nudgeRoundCorners(_ x: Double, _ z: Double, _ m: XZ, _ step: Double, _ R: Double, _ f: FreeCollider,
                       reach: Double = CORNER_REACH) -> XZ {
    let none = XZ(x: 0, z: 0)
    if reach <= 0 { return none }
    if f.distance(x, z) < R + CORNER_MARGIN * 0.5 { return none }
    var t: Double? = nil
    var a = CORNER_STEP
    while a <= R + CORNER_LOOK {
        if f.distance(x + m.x * a, z + m.z * a) < R { t = a; break }
        a += CORNER_STEP
    }
    guard let t else { return none }
    guard let n = f.normal(x + m.x * t, z + m.z * t), -(n.x * m.x + n.z * m.z) >= CORNER_GLANCE else { return none }
    func clear(_ o: Double) -> Bool {
        let ox = -m.z * o
        let oz = m.x * o
        var a = 0.0
        while a <= t + CORNER_PAST {
            if f.distance(x + ox + m.x * a, z + oz + m.z * a) < R + CORNER_MARGIN { return false }
            a += CORNER_STEP
        }
        return true
    }
    var want: Double? = nil
    var o = CORNER_SIDE_STEP
    while o <= reach + 1e-9 && want == nil {
        let r = clear(o)
        let l = clear(-o)
        if r && l {
            want = f.distance(x - m.z * (o + R), z + m.x * (o + R)) >= f.distance(x + m.z * (o + R), z - m.x * (o + R)) ? o : -o
        } else if r { want = o } else if l { want = -o }
        o += CORNER_SIDE_STEP
    }
    guard let want else { return none }
    let take = t - CORNER_EARLY > step ? step / (t - CORNER_EARLY) : 1
    return XZ(x: -m.z * want * take, z: m.x * want * take)
}

// The corner pilot — game/freedrive.js `PILOT_*` / `cornerPilot`: once the stick is on a street
// `PILOT_FROM`–`PILOT_TO` off the way the car is going, steer for a point down that street's nearest
// lane (pure pursuit), hold the street the car is on while the way there is shut (unless the stick's
// own line is open), and scrub to the speed the arc allows.
private let PILOT_FROM = 30 * Double.pi / 180
private let PILOT_TO = 135 * Double.pi / 180
private let PILOT_STICK = 35 * Double.pi / 180
private let PILOT_LOOK = 1.0
private let PILOT_AIM_MIN = 6.0
private let PILOT_KEEP = 60 * Double.pi / 180
private let PILOT_REACH = 14.0
private let PILOT_BRAKE = 22.0
private let PILOT_MIN_V = 3.0
private let PILOT_OWN = 0.5
private let PILOT_OWN_MIN = 6.0

// Sideways grip, u/s². 38 took 0.98s and 15.9 units to bring a quarter turn round at full Loco; 46
// takes 0.83s and 13.5.
private let LAT_GRIP = 46.0
private let SLIP_CATCH = 0.0
private let TURN_FLOOR_V = 0.0
// The swing the turn may never exceed whatever the circles say, rad/s.
private let TURN_MAX = 4.0
private let TURN_SCRUB = 7.0
// The heading magnet's first cut, radians (the shipped `assistDeg` is 0: lane assist holds instead).
private let ASSIST = 16 * Double.pi / 180
// How far up the taxi rides on a pavement, and how fast it climbs, per second.
private let FREE_KERB_H = 0.35
private let KERB_RATE = 12.0
// The kerb lean (freedrive.js KERB_TRACK): each wheel climbs on its own, at the drawn taxi's contact points.
private let KERB_TRACK = 1.0
private let KERB_BASE = 1.2
// The body: a circle this wide in radius. The taxi is 2 across and ~4 long as drawn.
private let BODY_R = 1.1
private let FREE_WALL_SMOOTH = 2.0
// Speed kept per second of sliding along a wall: 1 is ice.
private let WALL_KEEP = 1.0
// A hit within this cosine of the wall's own direction (60°) keeps all of its speed, redirected
// along the wall; only a squarer one gives it up, down to nothing head-on.
private let WALL_GLANCE = 0.5

/// `FREE_TUNING`: every number `update` reads, live. Tyler's values off the Drive panel
/// (2026-11-25) where they differ from the constants above. Switches are 0/1.
struct FreeTuning {
    var cruise = SPEED
    /// A fixed top speed rather than the game's own Loco top; nil follows `locoSpeed()`.
    var loco: Double? = 24.2
    var accel = FREE_ACCEL
    var brake = 27.0
    var coast = COAST
    var latGrip = LAT_GRIP
    var slipCatch = SLIP_CATCH
    // The turning circle: `turnTight` units at town speed, opening to `turnTop` flat out.
    var turnTight = 3.6
    var turnTop = 6.5
    var turnFloorV = TURN_FLOOR_V
    // A nose that is where the stick says almost at once.
    var turnGain = 30.0
    var yawLag = 0.01
    var turnScrub = TURN_SCRUB
    // The street magnet off (measured on the ground), lane assist doing the holding instead.
    var assistDeg = 0.0
    var settle = 0.0
    var wallTurn = 2.5
    var wallKeep = WALL_KEEP
    var bodyR = BODY_R
    var wallSmooth = FREE_WALL_SMOOTH
    var kerbH = FREE_KERB_H
    // A breakable wall (the graveyard's): `smashV` u/s straight into it knocks a hole in it, 0 never;
    // the car keeps `smashKeep` of its speed going through. 9 is past cruise (8) and short of the
    // gas's top (16), so a nudge or a slide along it bounces off and a run at it on the gas does not.
    var smashV = 9.0
    var smashKeep = 0.6
    // The most a corner may sidestep the body, units (`nudgeRoundCorners`); 0 snags as before.
    var cornerReach = CORNER_REACH
    // The corner pilot's share of the heading through a turn (`PILOT_*`), 0..1; 0 is off. Off in the
    // app (2026-12-24): this is the web's first pilot, which over the web's scripted turns made fewer
    // than no pilot at all once the web reworked it, and the rework is not ported yet (docs/native.md).
    var pilot = 0.0
    // `gasPedal` 1: Loco's pedal is the gas, the brake is the brake, hands off rolls to a stop at
    // `roll`. The gas tops out at `gasTop`; Loco takes the car on to `loco` at `locoAccel`.
    var gasAccel = 16.5
    var roll = ROLL
    var gasTop = 16.0
    var locoAccel = 24.0
    // ...and the stick alone, off the gas: the car creeps toward where it points at up to this, in
    // u/s, scaled by how far the stick is pushed (web `CREEP` in game/freedrive.js; Tyler,
    // 2026-12-18: "have the taxi move a little so players get some feedback but gas is still
    // required to really go"; 3.5 raised to 7 on 2026-12-22, "like a slow cruise"). 0 is the stick
    // alone doing nothing to a parked car.
    var creep = 7.0
    // Brake-to-reverse: the speed, the pull-away, the hold before it engages, and 1 for the stick
    // having to be pulled back with the brake.
    var reverseSpeed = 8.0
    var reverseAccel = REVERSE_ACCEL
    var reverseDelay = 0.0
    var reverseStick = 1.0
    // The drift.
    var drift = 1.0
    var driftHoldGrip = 18.0
    var driftGripRamp = 0.4
    var driftKick = 1.0
    var kickPower = 1.0
    var kickTime = 1.0
    var uturn = 1.0
    // Off by default, as on the web since 2026-12-24 (Tyler: "turn off 'turn' by default").
    var turnDetent = 0.0
    var bigAir = 1.0
    var bridgeGate = 1.0
    var driftGrip = DRIFT_GRIP
    var driftTurn = DRIFT_TURN
    var driftMinV = DRIFT_MIN_V_FREE
    // The 3/4 view's stick: how much of the camera's tilt a push undoes (`screenToGround`). 0 puts
    // the streets on the stick's diagonals.
    var stickCorrect = 0.0
    // Lane assist: how strongly it holds the lane, 0..1; how far ahead it aims, seconds of travel;
    // the most it may bend the heading, degrees; how far off a lane it still reaches, units; the
    // window round a street's direction it works in, degrees; and how hard it steers for its aim
    // with the stick let go, rad/s per radian.
    var laneOn = 1.0
    var laneAssist = 1.0
    var laneLook = 0.9
    var keepMax = 22.0
    var keepReach = 6.5
    var laneWindow = 25.0
    var laneRate = 3.5
}
let FREE_TUNING = FreeTuning()

/// The slowest speed a full-rate turn asks more of the tyres than they have (the tools').
func slideOnset(_ tune: FreeTuning, _ top: Double) -> Double {
    var v = 0.5
    while v <= top + 1e-9 {
        let circle = max(tune.turnTight, tune.turnTop * pow(v / max(top, 1e-3), 2))
        if v * min(TURN_MAX, v / circle) > tune.latGrip { return v }
        v += 0.1
    }
    return .infinity
}

/// The drawbridge's stunt as free driving asks it (game/drawbridge.js `stunt`): the traffic model's
/// protocol and the jump window's leaf angles.
protocol FreeBridgeStunt: BridgeStunt {
    var window: (from: Double, to: Double) { get }
}
/// The drawbridge as free driving meets it (game/drawbridge.js): the road between the two arms,
/// whether the arms bar it, the cycle's phase, the two lanes across (`laneIds[0]` runs +z).
protocol FreeDrawbridge: AnyObject {
    var barred: Bool { get }
    var freeArms: (cx: Double, half: Double, z0: Double, z1: Double) { get }
    var laneIds: [String] { get }
    var phase: String { get }
    var freeStunt: FreeBridgeStunt? { get }
}

/// The last frame's steering decisions, for a debug overlay (`debug` in the JS).
struct FreeDebug {
    struct Keep { var ax: Double, az: Double, bx: Double, bz: Double, lat: Double, bend: Double, share: Double }
    var push: StickVector? = nil
    var exact: Double? = nil
    var corrected: Double? = nil
    var snapped: Double? = nil
    var keep: Keep? = nil
    var target: Double? = nil
    var assistRad = ASSIST
    var detent = false
    var detentAt: Double? = nil
    var detentStick: Double? = nil
    var detentSign = 1.0
    var detentArmed: Double? = nil
    var detentOff: Double? = nil
    var detentEvent: (why: String, t: Double)? = nil
    var cornerSwept = 0.0
    var reverse = false
    var reverseClock = 0.0
    var slip = 0.0
    var drifting = false
    var swept = 0.0
    var clock = 0.0
    var kick = 0.0
    var uturn = 0.0
}

final class FreeDrive {
    let taxi: Car
    let stick: () -> StickVector?
    let toScreen: (Double, Double) -> ScreenXY
    let live: () -> Bool
    let assist: Bool
    let net: RoadNet
    let locoSpeed: () -> Double
    let locoHeld: () -> Bool
    let gasHeld: () -> Bool
    let drawbridge: () -> FreeDrawbridge?
    /// Called on the hit that breaks a breakable length (`onSmash` in createFreeDrive): it knocks the
    /// lengths out and answers whether the taxi was wrecked by it.
    var onSmash: (FreeSmash) -> Bool = { _ in false }
    /// The live numbers: write to them and the next frame drives on them.
    var tune: FreeTuning
    /// The field itself (`distance`, `normal`, `edgeReach`).
    private(set) var collider: FreeCollider!
    private(set) var debug = FreeDebug()

    private struct LaneSeg {
        let lane: Lane
        let d: Int, i: Int, j: Int
        /// The stretch of the lane it covers: all of it, or one piece of a bent one.
        let s0: Double, s1: Double, bent: Bool
        let ax: Double, az: Double, bx: Double, bz: Double, tx: Double, tz: Double
    }
    private var lanes: [LaneSeg] = []
    private var bends: [LaneSeg] = []

    // The taxi mid-way through the arms it knocked flat: `dir` the way it is crossing, `far` the
    // lane whose arm stands at the far bank.
    private var smashing: (dir: Double, far: String)? = nil
    private var isActive = false
    private var x = 0.0, z = 0.0, yaw = 0.0
    private var slip = 0.0          // sideways speed, u/s, positive to the car's left
    private var spin = 0.0          // the nose's swing, rad/s
    private var unstagedAt: XZ? = nil
    private var wasStaged = false
    private var reverseClock = 0.0
    private var reverseArmed = true
    private var drifting = false
    private var unwind = 0.0
    private var brakeWas = false
    private var clock = 0.0
    private var swept = 0.0
    private var kickV = 0.0
    private var kickLeft = 0.0
    private var kickSpentAt: Double? = nil
    private var wallSlideAt: Double? = nil
    private var archLaunched = false
    private var archV = 0.0
    private var chainTier = 0
    private var chainLapse = 0.0
    private var driftT = 0.0
    private var uturnLeft = 0.0
    private var uturnDir = 1.0
    private var uturnRest = 0.0
    private var detentAt: Double? = nil
    private var detentSign = 1.0
    private var detentStick = 0.0
    private var driftLetGo = -1.0
    private var cornerSwept = 0.0
    private var cornerQuiet = 0.0
    private var wallWas = false
    /// The L's columns (`nudgePosts`), and how far the drawn nose leans into a sidestep round one.
    var nudgePosts: [FreePost] = []
    private var lean = 0.0
    /// Each wheel's own height up the kerb: front-left, front-right, rear-left, rear-right.
    private var wheelLift = [0.0, 0.0, 0.0, 0.0]

    /// `createFreeDrive`. `edges` is the network's edges as the collider reads them (Data/game.json).
    init(taxi: Car, stick: @escaping () -> StickVector?, toScreen: @escaping (Double, Double) -> ScreenXY,
         live: @escaping () -> Bool, assist: Bool = true, net: RoadNet, edges: [FreeEdge], boxes: [FreeBox] = [],
         posts: [FreePost] = [], capsules: [FreeCapsule] = [], locoSpeed: @escaping () -> Double = { FREE_LOCO_SPEED },
         locoHeld: (() -> Bool)? = nil, gasHeld: @escaping () -> Bool = { false },
         drawbridge: @escaping () -> FreeDrawbridge? = { nil }, breakables: FreeBreakables? = nil, tune: FreeTuning = FREE_TUNING) {
        self.taxi = taxi; self.stick = stick; self.toScreen = toScreen; self.live = live; self.assist = assist
        self.net = net; self.locoSpeed = locoSpeed; self.gasHeld = gasHeld; self.drawbridge = drawbridge; self.tune = tune
        self.locoHeld = locoHeld ?? { taxi.boost }
        collider = FreeCollider(edges: edges, boxes: boxes, smooth: { [unowned self] in self.tune.wallSmooth },
                                posts: posts, capsules: capsules, extra: { [unowned self] in self.gateBox() }, breakables: breakables)
        // Every lane as a segment with its direction, for `project` and the lane assist.
        lanes = net.lanes.flatMap { lane in
            let d = net.dirOfLane(lane)
            let node = net.nodeById[lane.to]!
            return pieces(lane.path).map { (p0, p1, s0, s1) in
                let h = jsHypot(p1.x - p0.x, p1.z - p0.z)
                let l = h != 0 ? h : 1
                return LaneSeg(lane: lane, d: d, i: node.gi, j: node.gj, s0: s0, s1: s1, bent: isCurvedLane(lane),
                               ax: p0.x, az: p0.z, bx: p1.x, bz: p1.z, tx: (p1.x - p0.x) / l, tz: (p1.z - p0.z) / l)
            }
        }
        bends = lanes.filter { $0.bent }
    }

    /// The street the car is on, as the yaw of the nearest way along it to `heading`: a grid axis, or on
    /// an arc of the Y or the V the arc's own heading where the car is. Everything that holds or settles a
    /// heading asks this; rounding to a quarter turn there pulled the nose at the kerb.
    private func streetYaw(_ heading: Double) -> Double {
        var near: LaneSeg? = nil
        var reach = LANE
        for c in bends {
            let dist = freeToSegment(x, z, c.ax, c.az, c.bx, c.bz).dist
            if dist < reach { reach = dist; near = c }
        }
        let quarter = Double.pi / 2
        guard let near else { return jsRound(heading / quarter) * quarter }
        let along = jsAtan2(-near.tz, near.tx)
        return along + jsRound((heading - along) / quarter) * quarter
    }
    /// The street magnet on the ground: a heading within `reach` of the street's is the street's.
    private func settleOn(_ heading: Double, _ reach: Double) -> Double {
        let street = streetYaw(heading)
        return abs(freeWrap(heading - street)) <= reach ? street : heading
    }

    func active() -> Bool { isActive }
    func drivable(_ x: Double, _ z: Double) -> Bool { collider.inside(x, z) }

    /// The drawbridge's arms as one box across the road, while they bar it and are not being smashed.
    private func gateBox() -> FreeBox? {
        guard tune.bridgeGate != 0, let b = drawbridge(), b.barred, smashing == nil else { return nil }
        let a = b.freeArms
        return FreeBox(cx: a.cx, cz: (a.z0 + a.z1) / 2, hx: a.half, hz: (a.z1 - a.z0) / 2)
    }

    /// Is the stick pulled back, behind the car? (`turnSteer` and `invertSteer` are off: not ported.)
    private func pulledBack() -> Bool {
        guard let p = stick() else { return false }
        guard let g = screenToGround(p.dx, p.dy, toScreen, tune.stickCorrect) else { return false }
        return abs(freeWrap(jsAtan2(-g.z, g.x) - taxi.yaw)) > REVERSE_BACK
    }

    /// The creep off the gas (`creep`), u/s: `creep` times how far the stick is pushed, against the
    /// touch knob's 34 px of travel (web `creepWant`). None for a staged taxi.
    private func creepWant() -> Double {
        if !(tune.creep > 0) || taxi.staged { return 0 }
        guard let p = stick() else { return 0 }
        return tune.creep * min(1, (p.dx * p.dx + p.dy * p.dy).squareRoot() / 34)
    }

    private func dropDetent(_ why: String) {
        if detentAt == nil { return }
        detentAt = nil
        debug.detentEvent = (why, clock)
    }

    /// Lane assist: bend a heading that is near a street's direction toward the nearest lane running
    /// that way, aiming `laneLook` seconds ahead. `fade` tapers it to nothing at the window's edge.
    private func laneAssist(_ heading: Double, _ speed: Double, _ fade: Bool = true) -> Double {
        if tune.laneOn == 0 || !(tune.laneAssist > 0) { return heading }
        let axis = streetYaw(heading)
        let off = abs(freeWrap(heading - axis))
        let window = tune.laneWindow * Double.pi / 180
        if off >= window { return heading }
        let fx = jsCos(axis)
        let fz = -jsSin(axis)
        var best: (lat: Double, score: Double, c: LaneSeg)? = nil
        for c in lanes {
            if fx * c.tx + fz * c.tz < 0.95 { continue }
            let lat = (x - c.ax) * c.tz - (z - c.az) * c.tx
            let len = jsHypot(c.bx - c.ax, c.bz - c.az)
            let along = (x - c.ax) * c.tx + (z - c.az) * c.tz
            let past = max(0, -along, along - len)
            if abs(lat) > tune.keepReach || past > tune.keepReach { continue }
            let score = abs(lat) + past
            if best == nil || score < best!.score { best = (lat, score, c) }
        }
        guard let best else { return heading }
        let cap = tune.keepMax * Double.pi / 180
        let ahead = max(5, abs(speed) * tune.laneLook)
        let aim = axis - max(-cap, min(cap, jsAtan2(best.lat, ahead)))
        let share = min(1, tune.laneAssist) * (fade ? 1 - off / window : 1)
        let out = freeWrap(heading + freeWrap(aim - heading) * share)
        debug.keep = FreeDebug.Keep(ax: best.c.ax, az: best.c.az, bx: best.c.bx, bz: best.c.bz, lat: best.lat,
                                    bend: freeWrap(out - heading), share: share)
        return out
    }

    /// game/freedrive.js `cornerPilot`: the heading onto the lane of the street the stick asks for, the
    /// most speed that arc allows, and whether it is holding off a turn pushed too early — or nil.
    private var pilotWant: Double? = nil
    private func cornerPilot(_ stickYaw: Double, _ speed: Double, _ top: Double) -> (heading: Double, vmax: Double, hold: Bool)? {
        let held = pilotWant
        pilotWant = nil
        if !(tune.pilot > 0) || speed < PILOT_MIN_V { return nil }
        var want = streetYaw(stickYaw)
        if let held, abs(freeWrap(stickYaw - held)) <= PILOT_KEEP { want = held }
        else if abs(freeWrap(stickYaw - want)) > PILOT_STICK { return nil }
        let off = abs(freeWrap(want - yaw))
        if off < PILOT_FROM || off > PILOT_TO { return nil }
        let wx = jsCos(want)
        let wz = -jsSin(want)
        var best: (dist: Double, c: LaneSeg)? = nil
        for c in lanes {
            if c.bent || wx * c.tx + wz * c.tz < 0.95 { continue }
            let dist = freeToSegment(x, z, c.ax, c.az, c.bx, c.bz).dist
            if dist > PILOT_REACH { continue }
            if best == nil || dist < best!.dist { best = (dist, c) }
        }
        guard let c = best?.c else { return nil }
        let len = jsHypot(c.bx - c.ax, c.bz - c.az)
        let along = max(0, min(len, (x - c.ax) * c.tx + (z - c.az) * c.tz))
        let look = max(PILOT_AIM_MIN, speed * PILOT_LOOK)
        let ax = c.ax + c.tx * (along + look)
        let az = c.az + c.tz * (along + look)
        let dx = ax - x
        let dz = az - z
        let d = jsHypot(dx, dz)
        if d < 1e-6 { return nil }
        let R = tune.bodyR + 0.15
        var open = true
        var a = 0.5
        while a < d {
            if collider.distance(x + dx * a / d, z + dz * a / d) < R { open = false; break }
            a += 0.5
        }
        if !open {
            let own = max(PILOT_OWN_MIN, speed * PILOT_OWN)
            let ox = jsCos(stickYaw)
            let oz = -jsSin(stickYaw)
            var ownOpen = true
            var b = 0.5
            while b <= own {
                if collider.distance(x + ox * b, z + oz * b) < R { ownOpen = false; break }
                b += 0.5
            }
            if ownOpen { return nil }
            pilotWant = want
            return (streetYaw(yaw), Double.infinity, true)
        }
        let heading = jsAtan2(-dz, dx)
        let alpha = abs(freeWrap(heading - yaw))
        let r = alpha > 1e-3 ? d / (2 * jsSin(min(alpha, Double.pi / 2))) : Double.infinity
        let vmax = r <= tune.turnTight ? PILOT_MIN_V : top * (r / max(tune.turnTop, 1e-3)).squareRoot()
        pilotWant = want
        return (heading, vmax, false)
    }

    /// Tell the city where the taxi is: the nearest lane running its way.
    private func project() {
        let fx = jsCos(yaw)
        let fz = -jsSin(yaw)
        var best: (c: LaneSeg, t: Double)? = nil
        var bestScore = Double.infinity
        for c in lanes {
            let along = fx * c.tx + fz * c.tz
            if along < 0.25 { continue }
            let hit = freeToSegment(x, z, c.ax, c.az, c.bx, c.bz)
            let score = hit.dist + (1 - along) * 6
            if score < bestScore {
                bestScore = score
                best = (c, hit.t)
            }
        }
        guard let best else { return }
        taxi.lane = best.c.lane
        taxi.s = best.c.s0 + best.t * (best.c.s1 - best.c.s0)
        taxi.d = best.c.d
        taxi.i = best.c.i
        taxi.j = best.c.j
    }

    private func begin() {
        isActive = true
        x = taxi.x
        z = taxi.z
        yaw = taxi.yaw
        // A car a cut scene has just let go of, not yet posed by the traffic model: take it from
        // its lane rather than from where the scene left the body.
        if let u = unstagedAt, taxi.x == u.x && taxi.z == u.z {
            let p = taxi.lane.path.at(taxi.s)
            let t = taxi.lane.path.tangentAt(taxi.s)
            x = p.x
            z = p.z
            yaw = jsAtan2(-t.z, t.x)
            taxi.x = x
            taxi.z = z
            taxi.yaw = yaw
            taxi.freeLean = 0
        }
        unstagedAt = nil
        slip = 0
        spin = 0
        lean = 0
        taxi.free = true
    }

    private func end() {
        isActive = false
        taxi.freeContact = nil
        if !taxi.free { return }
        project()
        taxi.free = false
        taxi.kerbLift = 0
        taxi.kerbRoll = 0
        taxi.kerbPitch = 0
        wheelLift = [0, 0, 0, 0]
    }

    /// Put the taxi somewhere by hand mid-drive (`-crash`, Game/CrashWire.swift): the body and this
    /// module's own copy of where it is, so the next step carries on from there. Not in the web.
    func place(x: Double, z: Double, yaw: Double, v: Double) {
        self.x = x; self.z = z; self.yaw = yaw
        slip = 0; spin = 0; lean = 0
        taxi.x = x; taxi.z = z; taxi.yaw = yaw; taxi.freeLean = 0; taxi.v = v
        taxi.prevSteerYaw = yaw
    }

    func update(_ dt: Double) {
        if wasStaged && !taxi.staged { unstagedAt = XZ(x: taxi.x, z: taxi.z) }
        wasStaged = taxi.staged
        if !live() || taxi.crashed || taxi.staged {
            if isActive { end() }
            return
        }
        if !isActive { begin() }
        taxi.state = "drive"
        taxi.turn = nil
        taxi.uturn = nil
        taxi.drift = nil
        taxi.lateral = 0
        taxi.nudge = 0
        taxi.pass = 0
        taxi.passing = false
        taxi.passOffset = 0
        taxi.passSlope = 0
        taxi.steer = 0
        taxi.route = []
        taxi.routeOnward = nil
        taxi.parked = false
        var v = taxi.v
        let top = tune.loco ?? locoSpeed()
        if kickLeft > 0 {
            kickLeft -= dt
            if taxi.braking || taxi.stun > 0 || kickLeft <= 0 {
                kickSpentAt = taxi.braking || taxi.stun > 0 ? nil : taxi.travelled
                kickLeft = 0
                chainLapse = DRIFT_CHAIN.window
            }
        } else if chainTier > 0 && !drifting {
            chainLapse -= dt
            if chainLapse <= 0 { chainTier = 0 }
        }
        let assistRad = tune.assistDeg * Double.pi / 180
        let canReverse = taxi.braking && !(taxi.stun > 0) && tune.reverseSpeed > 0 && (tune.reverseStick == 0 || pulledBack())
        let stoppedOrBacking = v < 0 || abs(v) < STOPPED_V
        if v >= STOPPED_V && taxi.braking { reverseArmed = false }
        else if stoppedOrBacking && !canReverse { reverseArmed = true }
        if canReverse && stoppedOrBacking && reverseArmed { reverseClock += dt }
        else { reverseClock = 0 }
        let reversing = canReverse && stoppedOrBacking && reverseArmed && reverseClock >= tune.reverseDelay
        if reversing { taxi.stalled = false }
        // The handbrake: a drift under the brake (or a U-turn) keeps its speed. (`driftHold` is on.)
        let handbrake = drifting && (taxi.braking || uturnLeft > 0)
        let held = !reversing && ((taxi.braking && !handbrake) || taxi.stalled || taxi.stun > 0)
        // `gasPedal` is on: no cruise. (Off, hands off holds `cruise` and Loco is a boost on top.)
        let loco = !held && locoHeld()
        let want = reversing ? -tune.reverseSpeed : held ? 0 : handbrake ? v : loco ? top : gasHeld() ? min(tune.gasTop, top) : creepWant()
        if reversing {
            v = v > want ? max(want, v - tune.reverseAccel * dt) : min(want, v + tune.brake * dt)
        } else if v < 0 {
            v = min(max(want, 0), v + (want > 0 || taxi.braking ? tune.brake : max(tune.roll, 1)) * dt)
        } else if v < want {
            v = min(want, v + (loco ? tune.locoAccel : tune.gasAccel) * dt)
        } else {
            v = max(want, v - (held ? tune.brake : tune.roll) * dt)
        }
        let backing = v < -1e-3
        // Backing up with no pedal down, the stick aims the tail.
        let aimTail = backing && !(gasHeld() || locoHeld())

        // In the air: the flight is the traffic model's (the hop's arc, the landing); the body
        // carries straight on at the speed it left the deck at.
        if taxi.hopFrom != nil {
            v = max(taxi.v, archV)
            drifting = false
            uturnLeft = 0
            detentAt = nil
            spin = 0
            slip = 0
            let px2 = x
            let pz2 = z
            x += jsCos(yaw) * v * dt
            z -= jsSin(yaw) * v * dt
            taxi.x = x
            taxi.z = z
            taxi.yaw = yaw
            taxi.freeLean = 0
            taxi.v = v
            taxi.speedFactor = v / SPEED
            taxi.freeSlip = 0
            taxi.freeDrift = false
            taxi.freeWallHit = 0
            wallWas = false
            taxi.freeKick = kickLeft
            taxi.freeUturn = false
            taxi.driftTier = chainTier
            debug.push = nil
            debug.target = nil
            debug.detentAt = nil
            debug.clock = clock
            taxi.travelled += jsHypot(x - px2, z - pz2)
            project()
            return
        }

        let push = stick()
        var target: Double? = nil
        debug.push = push
        debug.detent = false
        debug.detentArmed = nil
        debug.detentOff = nil
        debug.exact = nil
        debug.corrected = nil
        debug.snapped = nil
        debug.keep = nil
        // The stick is a heading. (Turn steering, `turnSteer`, and the stick's own magnet,
        // `magnetOnStick`, are the Drive panel's: not ported.)
        if let push {
            let g = screenToGround(push.dx, push.dy, toScreen, tune.stickCorrect)
            if let g { target = jsAtan2(-g.z, g.x) }
            if g != nil && aimTail { target = freeWrap(target! + Double.pi) }
            let e = screenToGround(push.dx, push.dy, toScreen, 1)
            debug.exact = e.map { jsAtan2(-$0.z, $0.x) }
            debug.corrected = target
        }
        clock += dt
        let asking = (target != nil && abs(freeWrap(target! - yaw)) > ASK_OFF) || abs(spin) > ASK_SPIN

        // A drift that paid: the next tier's kick, out at `DRIFT_CHAIN.exit` times the top for
        // `DRIFT_CHAIN.carry` seconds, through the game's own `taxi.drifts` counter.
        func kickTier() {
            chainTier = min(chainTier + 1, DRIFT_CHAIN.exit.count)
            kickV = top * (1 + (DRIFT_CHAIN.exit[chainTier - 1] - 1) * tune.kickPower)
            kickLeft = DRIFT_CHAIN.carry[chainTier - 1] * tune.kickTime
            v = max(v, kickV)
            taxi.driftTier = chainTier
            taxi.drifts = taxi.drifts + 1
        }

        // The handbrake drift, the U-turn inside it, and how each ends. (The tap drift, `driftHold`
        // 0 under `?drift=classic`, is not ported.)
        do {
            let onGas = gasHeld() || locoHeld()
            if !drifting && taxi.braking && tune.drift != 0 && v >= tune.driftMinV && asking && taxi.stun == 0 {
                drifting = true
                unwind = 0
                driftT = 0
                driftLetGo = -1
                swept = abs(cornerSwept)
            } else if drifting && uturnLeft <= 0 && (jsHypot(v, slip) < DRIFT_END_V || backing) {
                drifting = false
                chainTier = 0
            } else if drifting && uturnLeft <= 0 && taxi.braking && !brakeWas && driftLetGo >= 0 && clock - driftLetGo <= UTURN_WINDOW && tune.uturn != 0 {
                let way = cornerSwept != 0 ? cornerSwept : spin
                let s = jsSign(way)
                uturnDir = s != 0 && !s.isNaN ? s : 1
                uturnRest = max(0.15 * Double.pi, Double.pi - abs(cornerSwept))
                uturnLeft = uturnRest / Double.pi * UTURN_TIME
                taxi.freeUturns = taxi.freeUturns + 1
            } else if drifting && uturnLeft > 0 {
                if uturnRest <= 1e-6 {
                    uturnLeft = 0
                    swept = max(swept, Double.pi)
                    driftLetGo = -1
                    unwind = 0
                }
            } else if drifting && !taxi.braking {
                if driftLetGo < 0 { driftLetGo = clock }
                unwind = asking ? 0 : unwind + dt
                if onGas && tune.driftKick != 0 && swept >= DRIFT_HOLD_KICK_DEG * Double.pi / 180 && taxi.stun == 0 {
                    drifting = false
                    kickTier()
                } else if unwind > DRIFT_UNWIND {
                    drifting = false
                    chainTier = 0
                }
            }
        }
        brakeWas = taxi.braking
        if kickLeft > 0 && !held { v = max(v, kickV) }

        let speed = max(abs(v), tune.turnFloorV)
        let circle = max(tune.turnTight, tune.turnTop * pow(speed / max(top, 1e-3), 2))
        let rateCap = min(TURN_MAX, speed / circle) * (drifting ? tune.driftTurn : 1)
        var wantSpin = 0.0
        if target == nil { dropDetent("stick let go") }
        if var t = target {
            if assist { t = settleOn(t, assistRad) }
            if debug.corrected != nil && t != debug.corrected! { debug.snapped = t }
            if assist && !backing && !drifting { t = laneAssist(t, v) }
            if tune.turnDetent == 0 || backing || drifting || uturnLeft > 0 {
                dropDetent(drifting ? "drift" : uturnLeft > 0 ? "U-turn" : backing ? "reversing" : "off")
            } else if detentAt == nil && abs(cornerSwept) >= DETENT_FROM {
                let street = streetYaw(yaw)
                debug.detentArmed = freeWrap(street)
                debug.detentOff = freeWrap(yaw - street)
                if abs(freeWrap(yaw - street)) < DETENT {
                    detentAt = freeWrap(street)
                    detentSign = jsSign(cornerSwept)
                    detentStick = t
                    debug.detentEvent = ("caught", clock)
                }
            }
            if let at = detentAt {
                let past = freeWrap(t - at) * detentSign
                let moved = abs(freeWrap(t - detentStick)) > DETENT_MOVE
                if past >= DETENT_BREAK { dropDetent("pushed past") }
                else if past <= -DETENT { dropDetent("pushed short") }
                else if moved { dropDetent("stick moved") }
                else {
                    t = at
                    debug.detent = true
                }
            }
            // The corner pilot steers the turn itself, and scrubs what the arc cannot carry.
            if assist && !backing && !drifting && uturnLeft <= 0 && !(taxi.stun > 0),
               let p = cornerPilot(t, speed, top) {
                let share = min(1, tune.pilot)
                t = freeWrap(t + freeWrap(p.heading - t) * share)
                if abs(v) > p.vmax {
                    let scrub = min(abs(v) - p.vmax, PILOT_BRAKE * share * dt)
                    v -= jsSign(v) * scrub
                }
            }
            target = t
            wantSpin = max(-rateCap, min(rateCap, freeWrap(t - yaw) * tune.turnGain))
        } else if assist {
            // Hands off: hold the lane if there is one to hold, else settle onto the street.
            let settleTo = settleOn(yaw, assistRad)
            if settleTo != yaw { debug.snapped = settleTo }
            let lane = backing || drifting ? yaw : laneAssist(yaw, v, false)
            target = debug.keep != nil ? lane : settleTo
            wantSpin = max(-rateCap, min(rateCap,
                debug.keep != nil ? freeWrap(lane - yaw) * tune.laneRate : freeWrap(settleTo - yaw) * tune.settle))
        }
        debug.target = target
        debug.reverse = backing
        debug.reverseClock = reverseClock
        debug.assistRad = assistRad
        spin += (wantSpin - spin) * min(1, dt / tune.yawLag)
        if uturnLeft > 0 {
            var steer = 0.0
            if let target { steer = max(-1, min(1, freeWrap(target - yaw) * uturnDir / (Double.pi / 2))) }
            let rate = Double.pi / UTURN_TIME * pow(UTURN_STEER, steer)
            spin = uturnDir * min(rate, uturnRest / dt)
            uturnRest -= abs(spin) * dt
            let left = uturnRest / Double.pi * UTURN_TIME
            uturnLeft = left != 0 && !left.isNaN ? left : 1e-6
        }
        let turned = spin * dt
        yaw = freeWrap(yaw + turned)
        if drifting { swept += abs(turned) }
        if abs(spin) < CORNER_SPIN { cornerQuiet += dt }
        else { cornerQuiet = 0 }
        if cornerQuiet > CORNER_QUIET || (abs(spin) >= CORNER_SPIN && jsSign(turned) * jsSign(cornerSwept) < 0) { cornerSwept = 0 }
        cornerSwept += turned
        // The velocity stays where it was while the nose turns: rotate it into the new frame.
        let c = jsCos(turned)
        let sn = jsSin(turned)
        (v, slip) = (v * c + slip * sn, slip * c - v * sn)
        if uturnLeft > 0 {
            v = jsHypot(v, slip)
            slip = 0
        } else if drifting {
            // The handbrake's grip bites back in over `driftGripRamp`, and the slide keeps its speed.
            driftT += dt
            let bite = pow(min(1, driftT / max(tune.driftGripRamp, 1e-3)), 2)
            let grip = tune.driftHoldGrip + (tune.latGrip - tune.driftHoldGrip) * bite
            let sp = jsHypot(v, slip)
            slip -= jsSign(slip) * min(abs(slip), grip * dt)
            v = jsSign(v != 0 ? v : 1) * sqrt(max(0, sp * sp - slip * slip))
        } else {
            let grip = tune.latGrip + tune.slipCatch * abs(slip)
            slip -= jsSign(slip) * min(abs(slip), grip * dt)
        }
        if drifting { v = max(0, v - DRIFT_SCRUB * dt) }
        if v > tune.cruise { v = max(tune.cruise, v - tune.turnScrub * pow(spin / rateCap, 2) * dt) }

        // The drawbridge: through the arms, or up the leaf and Mega Air off it.
        let bridge = tune.bridgeGate != 0 && tune.bigAir != 0 ? drawbridge() : nil
        let stunt = bridge?.freeStunt
        if let sm = smashing {
            let arms = bridge?.freeArms
            let past = arms != nil && (sm.dir > 0 ? z > arms!.z1 + tune.bodyR : z < arms!.z0 - tune.bodyR)
            let back = arms != nil && (sm.dir > 0 ? z < arms!.z0 - tune.bodyR - 1 : z > arms!.z1 + tune.bodyR + 1)
            // Through it, not over it: a Mega Air clears the far arm, a low-leaf hop goes through it.
            if past && airborneHeight(taxi) < ARM_TOP { stunt?.knock(sm.far, ArmHit(dir: sm.dir, v: v, x: x)) }
            if !(bridge?.barred ?? false) || past || back { smashing = nil }
        }
        var verdict: String? = nil
        if let stunt, let bridge {
            // `bridgeSmash` is on. (Off, `?bridgesmash=classic`, the verdict is the gate's own "go".)
            let a = stunt.angle()
            verdict = !bridge.barred || !loco || a > stunt.window.to ? nil
                : bridge.phase == "lifting" || a >= SMASH_FLAT ? "go" : "flat"
        }
        if let verdict, let stunt, let bridge, smashing == nil, v >= HOP_MIN_V, !drifting, uturnLeft <= 0 {
            let along = -jsSin(yaw)
            let dir = jsSign(along)
            let arms = bridge.freeArms
            let gap = dir > 0 ? arms.z0 - z : z - arms.z1
            if abs(along) >= jsCos(ARCH_ALIGN) && abs(x - arms.cx) < arms.half && gap > -0.5 && gap <= tune.bodyR + MEGA_AIR_REACH {
                let laneId = bridge.laneIds[dir > 0 ? 0 : 1]
                if verdict == "flat" {
                    smashing = (dir, bridge.laneIds[dir > 0 ? 1 : 0])
                    stunt.knock(laneId, ArmHit(dir: dir, v: v, x: x))
                }
                let hinge = verdict == "go" ? stunt.hingeFor(laneId) : nil
                let lane = net.laneById[laneId]
                let ahead = lane?.exits.compactMap { net.turnById[$0] }.first { $0.hand == "straight" }
                let beyond = ahead.flatMap { net.laneById[$0.outLane] }
                if let hinge, let beyond {
                    yaw = dir > 0 ? -Double.pi / 2 : Double.pi / 2
                    spin = 0
                    slip = 0
                    v = max(v, top)
                    archV = v
                    kickSpentAt = nil
                    let land = beyond.path.at(0).z + hinge.dir * MEGA_AIR_PAST
                    launchHop(taxi, true)
                    taxi.hopKind = "bridge"
                    taxi.airPlan = nil
                    taxi.megaPlan = nil
                    taxi.hopLen = abs(land - z)
                    taxi.stuntHinge = hinge.z
                    taxi.stuntDir = hinge.dir
                    taxi.stuntLand = land
                    taxi.stuntTip = nil
                    stunt.knock(laneId, ArmHit(dir: dir, v: v, x: x))
                    // The wall is off until the far arm is behind it: a low-leaf hop lands between them.
                    smashing = (dir, bridge.laneIds[dir > 0 ? 1 : 0])
                }
            }
        }

        // Off the arch: the hop, and Big Air with a kick in hand or a slide that has earned one.
        let deck = deckHeightAt(x, z)
        if !deck.toCrest.isFinite { archLaunched = false }
        else if tune.bigAir != 0 && !archLaunched && uturnLeft <= 0 {
            let fast = jsHypot(v, slip) >= HOP_MIN_V
            let sliding = drifting && tune.driftKick != 0 && taxi.stun == 0 && swept >= DRIFT_HOLD_KICK_DEG * Double.pi / 180 && fast
            let scraped = !sliding && wallSlideAt != nil && kickLeft <= 0 && taxi.stun == 0 && fast
                && taxi.travelled - wallSlideAt! <= DRIFT_LAUNCH_GRACE
            let kickedAlready = kickLeft > 0 || (kickSpentAt != nil && taxi.travelled - kickSpentAt! <= DRIFT_LAUNCH_GRACE)
            let along = -jsSin(yaw)
            let ahead = deck.toCrest * jsSign(along)
            let go = sliding || scraped || (loco && v >= HOP_MIN_V && !drifting)
            let align = sliding || scraped || kickedAlready ? ARCH_ALIGN_SLIDE : ARCH_ALIGN
            if go && abs(along) >= jsCos(align) && ahead > 0 && ahead <= HOP_LEN / 2 {
                archLaunched = true
                if sliding || scraped {
                    drifting = false
                    wallSlideAt = nil
                    kickTier()
                }
                let kicked = kickLeft > 0 || (kickSpentAt != nil && taxi.travelled - kickSpentAt! <= DRIFT_LAUNCH_GRACE)
                let spinWay = jsSign(slip != 0 ? slip : spin != 0 ? spin : 1)
                // Squared onto the bridge: the flight is a straight line along the road it left.
                yaw = along > 0 ? -Double.pi / 2 : Double.pi / 2
                spin = 0
                slip = 0
                if kicked {
                    v = max(v, kickV, top)
                    kickSpentAt = nil
                }
                archV = v
                launchHop(taxi, kicked, v: v, dz: along > 0 ? 1 : -1, spin: spinWay)
            }
        }

        // Move, in sub-steps of half a body, and push out of whatever the body is in.
        let fx = jsCos(yaw)
        let fz = -jsSin(yaw)
        let lx = -jsSin(yaw)
        let lz = -jsCos(yaw)
        var wx = fx * v + lx * slip
        var wz = fz * v + lz * slip
        let R = tune.bodyR
        let px = x
        let pz = z
        var speed0 = jsHypot(wx, wz)
        let steps = max(1, Int((speed0 * dt / (R * 0.5)).rounded(.up)))
        var touched: XZ? = nil
        var hitX = 0.0
        var hitZ = 0.0
        var impact = 0.0
        // And into a breakable wall it went through, u/s, or 0.
        var smashed = 0.0
        var nudgeX = 0.0
        var nudgeZ = 0.0
        for _ in 0..<steps {
            x += wx * dt / Double(steps)
            z += wz * dt / Double(steps)
            // Round the columns first, so a wall beside one still has the last word.
            if !nudgePosts.isEmpty {
                let sp = jsHypot(wx, wz)
                let m: XZ? = sp > STOPPED_V ? XZ(x: wx / sp, z: wz / sp) : nil
                let n = nudgeRoundPosts(x, z, m, sp * dt / Double(steps), NUDGE_BODY, nudgePosts,
                                        room: { [unowned self] a, b in self.collider.distance(a, b) })
                x += n.x
                z += n.z
                nudgeX += n.x
                nudgeZ += n.z
            }
            // ...and round any corner it is about to clip, before the wall model meets it head-on.
            if tune.cornerReach > 0 {
                let sp = jsHypot(wx, wz)
                if sp > STOPPED_V {
                    let n = nudgeRoundCorners(x, z, XZ(x: wx / sp, z: wz / sp), sp * dt / Double(steps), R, collider,
                                              reach: tune.cornerReach)
                    x += n.x
                    z += n.z
                    nudgeX += n.x
                    nudgeZ += n.z
                }
            }
            for _ in 0..<4 {
                let d = collider.distance(x, z)
                if d >= R { break }
                guard let n = collider.normal(x, z) else { break }
                // A breakable wall met hard enough goes, and the car goes on through the hole with
                // `smashKeep` of its speed — before the push-out, so the field is re-read without it.
                let wall = tune.smashV > 0 ? collider.breakableAt(x, z, R) : nil
                let into0 = -(wx * n.x + wz * n.z)
                if let wall, into0 >= tune.smashV {
                    let h = jsHypot(wx, wz)
                    let sp = h != 0 ? h : 1
                    let wrecked = onSmash(FreeSmash(chunk: wall.chunk, x: x, z: z, dx: wx / sp, dz: wz / sp, into: into0, r: R))
                    smashed = max(smashed, into0)
                    let keep = wrecked ? 0 : tune.smashKeep
                    wx *= keep
                    wz *= keep
                    v *= keep
                    speed0 *= keep
                    continue
                }
                x += n.x * (R - d)
                z += n.z * (R - d)
                let into = wx * n.x + wz * n.z
                if into < 0 {
                    // Only the velocity going into the wall is taken; what runs along it is kept whole.
                    wx -= into * n.x
                    wz -= into * n.z
                    impact = max(impact, -into)
                }
                touched = n
                hitX = x - n.x * R
                hitZ = z - n.z * R
            }
        }
        let step = jsHypot(x - px, z - pz)
        if let touched {
            uturnLeft = 0
            if drifting {
                chainTier = 0
                if tune.driftKick != 0 && swept >= DRIFT_HOLD_KICK_DEG * Double.pi / 180 { wallSlideAt = taxi.travelled }
            }
            drifting = false
            let along = speed0 > 1e-6 ? jsHypot(wx, wz) / speed0 : 0
            let speed2 = speed0 * min(1, along / WALL_GLANCE) * pow(tune.wallKeep, dt)
            let dir: Double = v < 0 ? -1 : 1
            var tx = -touched.z
            var tz = touched.x
            if (tx * fx + tz * fz) * dir < 0 {
                tx = -tx
                tz = -tz
            }
            // The nose swings to follow the wall, slower than the stick can turn it back in.
            let off = freeWrap(jsAtan2(-tz, tx) - (dir < 0 ? yaw + Double.pi : yaw))
            let swing = tune.wallTurn * min(1, along / WALL_GLANCE) * dt
            yaw = freeWrap(yaw + max(-swing, min(swing, off)))
            v = speed2 * dir
            slip = 0
        }
        // Wheel by wheel (freedrive.js KERB_TRACK); "right" is (sin yaw, cos yaw).
        let cf = cos(yaw), sf = -sin(yaw)
        let ease = min(1, KERB_RATE * dt)
        for k in 0..<4 {
            let along = k < 2 ? KERB_BASE : -KERB_BASE
            let across = k % 2 == 0 ? -KERB_TRACK : KERB_TRACK
            let px = x + cf * along - sf * across
            let pz = z + sf * along + cf * across
            wheelLift[k] += ((collider.onRoad(px, pz) ? 0 : tune.kerbH) - wheelLift[k]) * ease
        }
        let fl = wheelLift[0], fr = wheelLift[1], rl = wheelLift[2], rr = wheelLift[3]
        taxi.kerbLift = (fl + fr + rl + rr) / 4
        taxi.kerbRoll = atan2((fl + rl) - (fr + rr), 4 * KERB_TRACK)
        taxi.kerbPitch = atan2((fl + fr) - (rl + rr), 4 * KERB_BASE)
        // The nose leans the way the sidestep went; drawn only, `yaw` never has it.
        var leanTo = 0.0
        if nudgeX != 0 || nudgeZ != 0 {
            let gx = wx * dt
            let gz = wz * dt
            if jsHypot(gx, gz) > 1e-6 {
                let a = jsAtan2(gx * (gz + nudgeZ) - gz * (gx + nudgeX), gx * (gx + nudgeX) + gz * (gz + nudgeZ))
                leanTo = max(-NUDGE_LEAN, min(NUDGE_LEAN, -a))
            }
        }
        lean += (leanTo - lean) * min(1, NUDGE_LEAN_RATE * dt)
        if abs(lean) < 1e-4 { lean = 0 }
        taxi.x = x
        taxi.z = z
        taxi.yaw = freeWrap(yaw + lean)
        taxi.freeLean = lean
        taxi.v = v
        taxi.speedFactor = abs(v) / SPEED
        taxi.freeSlip = slip
        taxi.freeDrift = drifting
        taxi.freeWallHit = touched != nil && !wallWas ? impact : 0
        taxi.freeSmash = smashed
        wallWas = touched != nil
        taxi.freeContact = touched.map {
            FreeContact(x: hitX, z: hitZ, nx: $0.x, nz: $0.z,
                        kind: collider.wallKind(hitX - $0.x * 0.3, hitZ - $0.z * 0.3), along: abs(v))
        }
        taxi.freeKick = kickLeft
        taxi.freeUturn = uturnLeft > 0
        taxi.driftTier = chainTier
        debug.slip = slip
        debug.drifting = drifting
        debug.swept = swept
        debug.detentAt = detentAt
        debug.detentStick = detentAt == nil ? nil : detentStick
        debug.detentSign = detentSign
        debug.cornerSwept = cornerSwept
        debug.clock = clock
        debug.kick = kickLeft
        debug.uturn = uturnLeft
        taxi.travelled += step
        project()
    }

    /// Put the body somewhere by hand (the tools).
    func place(_ nx: Double, _ nz: Double, _ nyaw: Double) {
        x = nx
        z = nz
        yaw = nyaw
        slip = 0
        spin = 0
        lean = 0
        taxi.hopFrom = nil
        taxi.hopBig = false
        taxi.hopKind = nil
        taxi.airPlan = nil
        taxi.megaPlan = nil
        archLaunched = false
    }

    /// Hand the car a drift kick, as if one had just paid out (the tools).
    func kick(_ seconds: Double = DRIFT_CHAIN.carry[0], _ speed: Double = 0) {
        kickLeft = seconds
        kickV = speed
    }
}
