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
// The slide on ice (`driftIce` on the web, #1002; the handbrake before it, `?driftice=classic`, is not
// ported). A press let go inside `driftHoldMin` was only a tap: the slide ends there, unpaid, and it
// owes the brake it did not take (`tapDebt`). A brake up to `BRAKE_LEAD` ahead of the stick is the same
// move with the thumbs the other way round, and the speed it cost comes back at `DRIFT_GIVE_BACK`.
private let BRAKE_LEAD = 0.45
private let DRIFT_GIVE_BACK = 45.0      // u/s²
private let ICE_REST = 16 * Double.pi / 180  // the tail stays out this far once the course has come round
private let ICE_EASE = 0.3              // radians from the stick's heading the course eases in over
private let ICE_NOSE = 11.0             // how fast the tail swings out, per second
private let ICE_SCRUB = 1.0             // u/s²
private let ICE_GRAZE = 0.8             // share of the speed that ran along the wall: slid along, not ended
private let ICE_CORNERING = 0.1         // the course this far from the stick is still cornering
private let ICE_SWAP = 0.2              // ...and this far before the tail swings across to the other side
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
// The rocket engine needs no kick (`Gear.archAir`): Loco over the arch is Big Air, thrown to the rocket's top speed.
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
// The runway a bridge jump looks for (`runwayFrom`): how far past the bank it starts looking (clear of
// the arms, which are still a wall when it asks), how far on it looks, and how much road it keeps
// between the touchdown and whatever the street ends at.
private let JUMP_BANK = 3.5
private let JUMP_RUNWAY = 80.0
private let JUMP_STOP = 4.0
private let LEAF_MIN_V = 4.0
/// The fastest a leaf rises: the peak of its smoothstep, 1.5 x 70° over the 6.8 s lift.
private let LEAF_RATE = (1.5 * 70 * Double.pi) / 180 / 6.8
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
let NUDGE_BODY = 1.2
/// The same on the shop's monster wheels, which stand out past the body.
let NUDGE_BODY_MONSTER = 1.44
/// The parked ramp truck's ramp: caught from `RAMP_REACH` short of the toe and `RAMP_CATCH` off its middle;
/// how far back a taxi lined up on it stops seeing the truck as a wall; how much of the climb it takes to
/// get to the middle of the deck; and how far to either side a push down its street is one for the ramp
/// (game/freedrive.js `RAMP_ASK`).
private let RAMP_REACH = 2.4
private let RAMP_CATCH = 2.0
/// ...or this far past its lane's own centre, 2 or more off a truck half up on the pavement.
private let RAMP_LANE_CATCH = 0.75
private func rampCatches(_ r: RampLaunch, _ side: Double) -> Bool { side <= RAMP_CATCH && side >= -max(RAMP_CATCH, r.laneOff + RAMP_LANE_CATCH) }
private let RAMP_FUNNEL = 14.0
private let RAMP_CENTRE = 0.45
private let RAMP_ASK = 14.0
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
// How far ahead the player's own steering is looked at before the pilot stands aside (`ownPathOpen`).
private let PILOT_OWN_T = 0.8
private let PILOT_OWN_MIN = 6.0
// The pilot owns the turn it starts (`PILOT_DONE`, `pilotTurn`) and does less (`PILOT_LESS`): it
// engages only while the stick's own swing would meet a wall or a car, hands off within
// `pilotDoneDeg` of the street, never asks for a heading past the exit street's, flies the nearest
// open line, and a new push takes over on the frame it lands. The why and the numbers behind each
// are beside the same names in game/freedrive.js and in docs/gameplay.md.
private let PILOT_DONE = 4 * Double.pi / 180
private let PILOT_DONE_LAT = 0.35
// Favour the corner (`reverseCone`): a push already read as a reversal stays one until it is this
// far past the cone.
private let REVERSE_HYST = 8 * Double.pi / 180
// One reading per push (freedrive.js `PUSH_REST`): a thumb that has rested this long within `PUSH_STILL`
// and then moves `PUSH_MOVED` is a new push, judged from wherever the nose is.
private let PUSH_REST = 0.1
private let PUSH_STILL = (8 * Double.pi) / 180
/// A flick inside a turn (freedrive.js `FLICK_TIME`): a push against a turn that has swept this far turns the
/// nose at `FLICK_RATE` of the rate for `FLICK_SOFT`, and a thumb back within `FLICK_BACK` of where it was
/// inside `FLICK_TIME` carries the same turn on.
private let FLICK_SWEPT = (40 * Double.pi) / 180
private let FLICK_TIME = 0.45
private let FLICK_SOFT = 0.1
private let FLICK_RATE = 0.5
/// ...and the turn is remembered this long past the last push for it (the thumb crosses the dead zone).
private let FLICK_GAP = 0.2
private let FLICK_BACK = (80 * Double.pi) / 180
/// A thumb rolled round the rim leads the nose (freedrive.js `ROLL_RIM`): this far out it has not come back
/// from a flick, and the turn it leads carries on past straight behind. A jump in one frame starts it again.
private let ROLL_RIM = 17.0
private let ROLL_JUMP = (50 * Double.pi) / 180
private let PILOT_EASE = 0.4
/// A slide of the thumb after a turn is a new push: the nose this near a new street, and the stick
/// this far from where it was when the nose settled.
private let PUSH_SETTLED = (20 * Double.pi) / 180
private let PUSH_MOVED = (24 * Double.pi) / 180
/// Lane assist waits out a corner's slide: no lane pull on a held stick above this sideways speed.
private let LANE_SETTLE = 1.5
// Lane assist through a bent junction (`LANE_THROUGH`, `throughTurn`): picked up within
// `THROUGH_PICK` of the box, along the lane, the turn and `THROUGH_RUN` of the road beyond, held
// until `THROUGH_DONE` down it and square, aiming `THROUGH_LOOK` seconds of travel ahead.
private let THROUGH_PICK = 30.0
private let THROUGH_RUN = 20.0
private let THROUGH_DONE = 6.0
private let THROUGH_LOOK = 0.55
private let PILOT_TURN_MAX = 3.0
private let PILOT_CLOSE_LOOK = 0.5
// The pilot never drives into a wall (`PILOT_SAFE`), and picks an opening down the exit street
// (`PILOT_RUN`, `PILOT_SEE`, `PILOT_PAST`): see game/freedrive.js.
private let PILOT_SAFE = 0.5
private let PILOT_OFF_ROAD = 2.5
private let PILOT_LAND = 1.25
private let PILOT_LAND_DEG = 8 * Double.pi / 180
private let PILOT_LAND_T = 1.5
private let PILOT_LATCH = 20.0
private let PILOT_RUN = 12.0
private let PILOT_SEE = 40.0
private let PILOT_PAST = 2.5
// The body against a vehicle: half the drawn taxi (`TAXI_SCALE` × `CAR_LEN`, × `CAR_W`) and a margin.
private let PILOT_BODY_HALF_LEN = 2.0
private let PILOT_BODY_HALF_W = 1.0
private let PILOT_CLEAR = 0.3
private let PILOT_BESIDE = 0.2
private let PILOT_HOLD_MAX = 8.0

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
// ...and how fast it follows a ramp it is riding (the skate park's, `groundAt`).
private let SKATE_RATE = 30.0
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
// Against a wall, the stick keeps the nose (freedrive.js `WALL_SQUARE`): laid along the wall whichever
// way the stick leans, or, pushed within 30° of straight in, held on the stick while the body slides
// along to a way past within `WALL_REACH`.
private let WALL_SQUARE = cos((30 * Double.pi) / 180)
private let WALL_REACH = 8.0
private let WALL_SIDE = 10.0
/// The least a nose can turn while against a wall, rad/s.
private let WALL_NOSE = 3.0
private let WALL_LEAN = 0.15
/// Still against it: this far past the body's radius.
private let WALL_NEAR = 0.35
// The corner pilot, waiting for a corner to open, straightens the nose no faster than this, rad/s.
private let PILOT_GLIDE = 1.0
// Open ground is there to cut across (`cutAcross`): the furthest point of the exit lane it can reach in a
// straight line over at least `CUT_GROUND` units that are not road, back from the usual look in `CUT_STEP`s,
// for a street within `CUT_REACH`, once that is `CUT_FROM` off the nose.
private let CUT_GROUND = 2.0
private let CUT_STEP = 1.0
private let CUT_REACH = 22.0
private let CUT_FROM = 6 * Double.pi / 180
// Pass assist (`passAssist`): a flick to one side with a slower car ahead in the lane is a whole pass, out,
// by and back. game/freedrive.js has the numbers' reasons (`PASS_STILL`).
private let PASS_STILL = 12 * Double.pi / 180
private let PASS_SOFT = 35 * Double.pi / 180
private let PASS_FLICK = 0.25
private let PASS_REST = 0.05
private let PASS_BREAK = 55 * Double.pi / 180
private let PASS_BREAK_T = 0.12
private let PASS_SEE = 9.0
private let PASS_SEE_T = 0.6
private let PASS_MIN_V = 7.0
private let PASS_GAP = 6.0
private let PASS_ROOM = 0.6
private let PASS_AHEAD = 1.2
private let PASS_LOOK = 0.4
private let PASS_NEAR = 5.0
private let PASS_TIGHT = 2.5
private let PASS_LEAN = 32 * Double.pi / 180
private let PASS_GAIN = 9.0

/// game/freedrive.js `throughTurn`: the turn by which `lane`'s road carries on through a bent
/// junction (`LANE_THROUGH`), or nil. Bent: a node with a curved lane in or out. (The web also takes a
/// `skewed` node; every skewed node in the generator's cities has a curved lane too, so the test is
/// the same one.) Carrying on: the network's one legal `straight` there, or, with none, the one exit
/// on the same grid street.
func throughTurn(_ net: RoadNet, _ lane: Lane) -> Turn? {
    guard let node = net.nodeById[lane.to] else { return nil }
    let curved = { (id: String) -> Bool in isCurvedLane(net.laneById[id]) }
    if !node.inbound.contains(where: curved) && !node.outbound.contains(where: curved) { return nil }
    let exits = lane.exits.compactMap { net.turnById[$0] }.filter { $0.legal }
    let straight = exits.filter { $0.hand == "straight" }
    var pick: Turn? = straight.count == 1 ? straight[0] : nil
    if straight.isEmpty {
        let d = net.dirOfLane(lane)
        let same = exits.filter { t in net.laneById[t.outLane].map { net.dirOfLane($0) == d } ?? false }
        if same.count == 1 { pick = same[0] }
    }
    guard let pick, let out = net.laneById[pick.outLane] else { return nil }
    // A straight between two straight lanes needs nothing: lane assist carries a lane through its box.
    if !isCurvedLane(lane) && !isCurvedLane(out) && abs(pick.delta) < 0.1 { return nil }
    return pick
}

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
    // The corner pilot's share of the heading through a turn (`PILOT_*`), 0..1; 0 is off.
    var pilot = 1.0
    // The pilot flies the whole turn (`PILOT_DONE`); 0 (`?pilotown=classic`) lets go at `PILOT_FROM`.
    var pilotOwn = 1.0
    // The pilot does less (`PILOT_LESS`), its hand-off, the cap at the exit street, the nearest open
    // line, and the favoured corner (degrees off straight behind; 0 is off).
    var pilotLess = 1.0
    var pilotDoneDeg = 10.0
    var pilotDoneLat = 0.0
    var pilotCap = 1.0
    var pilotNear = 1.0
    var reverseCone = 23.0
    // The river's walls at the drawn railings (`RAIL_WALL`); 0 is `?bridgewall=classic`.
    var bridgeWall = 1.0
    // The skate park ridden rather than walled (`groundAt`); 0 is `?skateride=classic`.
    var skateRide = 1.0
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
    var driftGripRamp = 0.4
    // How fast the course comes round to the stick, rad/s; how far the nose hangs inside it, degrees;
    // and how long the brake must be held for a drift rather than a tap, seconds.
    var iceTurn = 2.5
    var iceAngle = 48.0
    var driftHoldMin = 0.12
    var driftHoldMax = DRIFT_HOLD_MAX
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
    // Lane assist follows a bent junction's own path onto the road carrying on (`LANE_THROUGH`); 0 is
    // `?lanethrough=classic`.
    var laneThrough = 1.0
    // Lane assist waits for a corner's slide to end before it pulls on a held stick (`LANE_SETTLE`);
    // 0 is the web's `?lanesettle=classic`.
    var laneSettle = 1.0
    // A slide of the thumb after a turn is a new push (`PUSH_SETTLED`); 0 is the web's `?pushturn=classic`.
    var pushTurn = 1.0
    // Against a wall the stick keeps the nose (`WALL_SQUARE`); 0 is the web's `?wallhold=classic`.
    var wallHold = 1.0
    // One reading per push (`PUSH_REST`), and the most lane assist bends a held stick, degrees (0: `keepMax`);
    // both 0 are the web's `?onepush=classic`.
    var onePush = 1.0
    // A flick inside a turn is a small correction (`FLICK_TIME`); 0 is the web's `?flick=classic`.
    var flick = 1.0
    // A thumb rolled round the rim keeps the turn it leads (`ROLL_RIM`); 0 is the web's `?thumbroll=classic`.
    var thumbRoll = 1.0
    // The pilot cuts across open ground to the street (`CUT_FROM`); 0 is the web's `?bankcut=classic`.
    var bankCut = 1.0
    // The corner pilot turns onto a parked ramp (`RAMP_ASK`); 0 steers round the truck.
    var rampPilot = 1.0
    // A flick round the car ahead is a whole pass (`PASS_STILL`); 0 is the web's `?passassist=classic`.
    var passAssist = 1.0
    var keepHeld = 8.0
}
let FREE_TUNING = FreeTuning()

/// What a set of shop parts does to the drive (`gearFor`, Game/Upgrades.swift): multipliers on the stock
/// car's own numbers, `kick` whether a drift pays its boost and `slide` whether the wheels charge a held one, `slip` how much faster a cop's
/// lose-the-taxi clocks run. Kept apart from `tune`.
/// `loco` and `locoPull` are Loco Mode's alone, over the other two; `archAir` is Big Air off an arch with no drift.
struct Gear: Equatable { var armor = 0.0, top = 1.0, pull = 1.0, loco = 1.0, locoPull = 1.0; var archAir = false; var slide = false; var kick = true; var slip = 1.0 }

/// The chrome wheels' power slide (shop part `tyres`): a handbrake held on past `driftHoldMin` keeps
/// charging the drift's kick, in three steps shown by the sparks off the rear wheels (SlideSparks.swift),
/// and the gas pays the step it had reached. `at` is seconds of charge; `carry` multiplies how long the
/// kick holds, which is all a step buys. Only a car whose course is still coming
/// round to the stick charges (`ICE_CORNERING`), or a brake held down a straight would be a full charge.
enum DRIFT_CHARGE {
    static let at = [0.25, 0.5, 0.8]
    static let carry = [1, 1.6, 2.3, 3]
}
/// The kick's speed, as a multiple of the Loco top, whatever the step or the chain.
let DRIFT_KICK = 1.2
/// The longest one drift may be held, seconds. Then it ends by itself and pays what it had earned, and the
/// press that held it neither brakes that kick nor starts another slide.
let DRIFT_HOLD_MAX = 3.5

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
    struct Keep { var ax: Double, az: Double, bx: Double, bz: Double, lat: Double, bend: Double, share: Double; var through: String? = nil }
    /// The corner pilot this frame: its aim point, whether it is holding off, and the line it flies.
    struct Pilot { var ax: Double, az: Double, hold: Bool; var offset = 0.0 }
    var pilot: Pilot? = nil
    /// A push read as the side street it is nearer (`reverseCone`), or nil.
    var favoured: Double? = nil
    var stickYaw: Double? = nil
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
    /// The vehicles the pilot looks out for (`nearby`: main.js hands it the traffic's cars).
    let nearby: () -> [Car]
    /// The city's own surface under a wheel (`groundAt`: the skate park's ramps), world Y, or nil.
    let groundAt: (Double, Double) -> Double?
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
    // The paths lane assist follows through a bent junction (`LANE_THROUGH`): a polyline of the lane,
    // the turn and the road beyond, with its arc length.
    private struct Through { let pts: [XZ]; let s: [Double]; let inEnd: Double; let outStart: Double }
    private var throughs: [String: Through] = [:]

    // The taxi mid-way through the arms it knocked flat: `dir` the way it is crossing, `far` the
    // lane whose arm stands at the far bank.
    private var smashing: (dir: Double, far: String)? = nil
    private var isActive = false
    private var x = 0.0, z = 0.0, yaw = 0.0
    private var slip = 0.0          // sideways speed, u/s, positive to the car's left
    private var spin = 0.0          // the nose's swing, rad/s
    private var unstagedAt: XZ? = nil
    private var wasStaged = false
    private var stagings: Int? = nil
    private var reverseClock = 0.0
    private var reverseArmed = true
    private var drifting = false
    private var unwind = 0.0
    private var brakeWas = false
    // When the brake went down and the speed then; when a tap mid-turn was last let go (-1 for not
    // since); and the press this drift started on, -1 for one a tap cannot end (the U-turn's).
    private var brakeDownAt = -1.0
    private var pressV = 0.0
    private var tapLetGo = -1.0
    private var driftPress = -1.0
    // The speed still being given back (0 for none), what a tap still owes the brake, u/s, which way the
    // tail is out (+1 a turn to the left), and how far the course has still to come round, radians.
    private var giveBack = 0.0
    private var tapDebt = 0.0
    private var iceDir = 0.0
    private var iceErr = 0.0
    private var clock = 0.0
    private var swept = 0.0
    private var kickV = 0.0
    private var kickLeft = 0.0
    // The power slide: seconds charged this drift, on the chrome wheels (`DRIFT_CHARGE`).
    private var charge = 0.0
    private func chargeLevel() -> Int { DRIFT_CHARGE.at.filter { charge >= $0 }.count }
    /// The parts fitted at the garage (main.js `gear: () => garageParts.gear()`).
    var gear: () -> Gear = { Gear() }
    private var kickSpentAt: Double? = nil
    private var wallSlideAt: Double? = nil
    private var archLaunched = false
    private var archV = 0.0
    private var chainTier = 0
    private var chainLapse = 0.0
    private var driftT = 0.0
    // How long the drift has lasted in all, and whether the brake still down is the press that ran one out.
    private var driftAge = 0.0
    private var pressSpent = false
    // When a drift last kicked on the brake's release with the gas up, -1 once the gas has been touched.
    private var paidLetGo = -1.0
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
    /// The parked ramp trucks' ramps (`RAMP_*`), and the one the taxi is on or flying off: where on it it was caught.
    var ramps: [RampLaunch] = []
    private var climbing: (ramp: RampLaunch, side: Double, a: Double)? = nil
    private var lean = 0.0
    /// Each wheel's own height up the kerb: front-left, front-right, rear-left, rear-right.
    private var wheelLift = [0.0, 0.0, 0.0, 0.0]
    // What a wheel stands on: the road, a kerb, or the city's own surface where that is higher
    // (`groundAt`, the skate park's ramps). `onRamp` is set for the wheel just read.
    private var onRamp = false
    private func liftAt(_ px: Double, _ pz: Double) -> Double {
        let base = collider.onRoad(px, pz) ? 0 : tune.kerbH
        let g = tune.skateRide != 0 ? groundAt(px, pz) : nil
        onRamp = g != nil && g! > base
        return g.map { max(base, $0) } ?? base
    }

    /// `createFreeDrive`. `edges` is the network's edges as the collider reads them (Data/game.json).
    init(taxi: Car, stick: @escaping () -> StickVector?, toScreen: @escaping (Double, Double) -> ScreenXY,
         live: @escaping () -> Bool, assist: Bool = true, net: RoadNet, edges: [FreeEdge], boxes: [FreeBox] = [],
         posts: [FreePost] = [], capsules: [FreeCapsule] = [], locoSpeed: @escaping () -> Double = { FREE_LOCO_SPEED },
         locoHeld: (() -> Bool)? = nil, gasHeld: @escaping () -> Bool = { false },
         drawbridge: @escaping () -> FreeDrawbridge? = { nil }, breakables: FreeBreakables? = nil, tune: FreeTuning = FREE_TUNING,
         groundAt: @escaping (Double, Double) -> Double? = { _, _ in nil }, edgeReach: Double? = nil,
         nearby: @escaping () -> [Car] = { [] }) {
        self.taxi = taxi; self.stick = stick; self.toScreen = toScreen; self.live = live; self.assist = assist
        self.net = net; self.locoSpeed = locoSpeed; self.gasHeld = gasHeld; self.drawbridge = drawbridge; self.tune = tune
        self.groundAt = groundAt; self.nearby = nearby
        self.locoHeld = locoHeld ?? { taxi.boost }
        collider = FreeCollider(edges: edges, boxes: boxes, smooth: { [unowned self] in self.tune.wallSmooth },
                                edgeReach: edgeReach, posts: posts, capsules: capsules, extra: { [unowned self] in self.gateBox() }, breakables: breakables,
                                bridgeWall: { [unowned self] in self.tune.bridgeWall != 0 })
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
        for lane in net.lanes {
            if lane.degenerate { continue }
            guard let turn = throughTurn(net, lane), let out = net.laneById[turn.outLane] else { continue }
            var pts: [XZ] = []
            func take(_ path: Curve, _ s0: Double, _ s1: Double) {
                let n = max(1, Int(((s1 - s0) / 0.5).rounded(.up)))
                var k = pts.isEmpty ? 0 : 1
                while k <= n { pts.append(path.at(s0 + (s1 - s0) * Double(k) / Double(n))); k += 1 }
            }
            take(lane.path, 0, lane.path.length)
            let inEnd = pts.count - 1
            take(turn.path, 0, turn.path.length)
            let outStart = pts.count - 1
            take(out.path, 0, min(THROUGH_RUN, out.path.length))
            var ss = [0.0]
            for k in 1..<pts.count { ss.append(ss[k - 1] + jsHypot(pts[k].x - pts[k - 1].x, pts[k].z - pts[k - 1].z)) }
            throughs[lane.id] = Through(pts: pts, s: ss, inEnd: ss[inEnd], outStart: ss[outStart])
        }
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
        let cap = (fade && tune.keepHeld != 0 ? min(tune.keepMax, tune.keepHeld) : tune.keepMax) * Double.pi / 180
        let ahead = max(5, abs(speed) * tune.laneLook)
        let aim = axis - max(-cap, min(cap, jsAtan2(best.lat, ahead)))
        let share = min(1, tune.laneAssist) * (fade ? 1 - off / window : 1) * laneEase
        let out = freeWrap(heading + freeWrap(aim - heading) * share)
        debug.keep = FreeDebug.Keep(ax: best.c.ax, az: best.c.az, bx: best.c.bx, bz: best.c.bz, lat: best.lat,
                                    bend: freeWrap(out - heading), share: share)
        return out
    }

    /// Hands off through a bent junction (`LANE_THROUGH`): the heading that follows the held path, or
    /// nil. Picks one up from a lane the car is on and lined up with, within `THROUGH_PICK` of its end.
    private var through: (id: String, k: Int)? = nil
    private func nearestOn(_ path: Through, _ from: Int) -> (dist: Double, k: Int, s: Double, tx: Double, tz: Double, lat: Double)? {
        var best: (dist: Double, k: Int, s: Double, tx: Double, tz: Double, lat: Double)? = nil
        var k = from
        while k < path.pts.count - 1 {
            let a = path.pts[k]
            let b = path.pts[k + 1]
            let seg = freeToSegment(x, z, a.x, a.z, b.x, b.z)
            if best == nil || seg.dist < best!.dist {
                let h = jsHypot(b.x - a.x, b.z - a.z)
                let l = h != 0 ? h : 1
                let tx = (b.x - a.x) / l
                let tz = (b.z - a.z) / l
                let along = max(0, min(l, (x - a.x) * tx + (z - a.z) * tz))
                best = (seg.dist, k, path.s[k] + along, tx, tz, (x - a.x) * tz - (z - a.z) * tx)
            }
            k += 1
        }
        return best
    }
    private func pointAt(_ path: Through, _ s: Double) -> XZ {
        let pts = path.pts, ss = path.s
        // Past the end, on along its last piece.
        let end = ss.count - 1
        if s >= ss[end] {
            let a = pts[end - 1]
            let b = pts[end]
            let h = jsHypot(b.x - a.x, b.z - a.z)
            let l = h != 0 ? h : 1
            return XZ(x: b.x + (b.x - a.x) / l * (s - ss[end]), z: b.z + (b.z - a.z) / l * (s - ss[end]))
        }
        var k = 0
        while k < ss.count - 2 && ss[k + 1] < s { k += 1 }
        let u = (s - ss[k]) / max(1e-6, ss[k + 1] - ss[k])
        return XZ(x: pts[k].x + (pts[k + 1].x - pts[k].x) * u, z: pts[k].z + (pts[k + 1].z - pts[k].z) * u)
    }
    private func followThrough(_ speed: Double) -> Double? {
        if tune.laneThrough == 0 || tune.laneOn == 0 || !(tune.laneAssist > 0) || throughs.isEmpty { through = nil; return nil }
        let fx = jsCos(yaw)
        let fz = -jsSin(yaw)
        if through == nil {
            let cos = jsCos(tune.laneWindow * Double.pi / 180)
            var best: (lat: Double, c: LaneSeg, s: Double)? = nil
            for c in lanes {
                if throughs[c.lane.id] == nil || fx * c.tx + fz * c.tz < cos { continue }
                let lat = (x - c.ax) * c.tz - (z - c.az) * c.tx
                let len = jsHypot(c.bx - c.ax, c.bz - c.az)
                let along = (x - c.ax) * c.tx + (z - c.az) * c.tz
                if abs(lat) > LANE * 1.5 || along < -0.5 || along > len + 0.5 { continue }
                if best == nil || abs(lat) < abs(best!.lat) { best = (lat, c, c.s0 + max(0, min(len, along))) }
            }
            guard let best else { return nil }
            let path = throughs[best.c.lane.id]!
            if path.inEnd - best.s > THROUGH_PICK { return nil }
            through = (best.c.lane.id, 0)
        }
        guard let path = throughs[through!.id], let near = nearestOn(path, max(0, through!.k - 4)), near.dist <= tune.keepReach else {
            through = nil
            return nil
        }
        through!.k = near.k
        // Done: down the far road and square to it; lane assist has it from here.
        let outYaw = jsAtan2(-near.tz, near.tx)
        let last = path.s[path.s.count - 1]
        let square = abs(freeWrap(yaw - outYaw)) < 0.15
        if (near.s > min(path.outStart + THROUGH_DONE, last - 1) && square) || near.s >= last - 0.5 { through = nil; return nil }
        let aim = pointAt(path, near.s + max(5, abs(speed) * THROUGH_LOOK))
        let heading = jsAtan2(-(aim.z - z), aim.x - x)
        debug.keep = FreeDebug.Keep(ax: x, az: z, bx: aim.x, bz: aim.z, lat: near.lat, bend: freeWrap(heading - yaw), share: 1, through: through!.id)
        return heading
    }

    /// game/freedrive.js `cornerPilot`: the heading onto the lane of the street the stick asks for, the
    /// most speed that arc allows, and whether it is holding off a turn pushed too early — or nil.
    private var pilotWant: Double? = nil
    /// The turn in progress (`PILOT_DONE`). `avoid` is the car it went round, as its index in
    /// `nearby()` and where it was (the position guards against the index going to another car).
    private struct PilotTurn {
        var want: Double, t: Double, sign: Double, offset: Double, lane: Int
        var avoid: (idx: Int, x: Double, z: Double)?
        var held = 0.0
    }
    private var pilotTurn: PilotTurn? = nil
    // A turnaround flick in progress (`PILOT_SAFE`): no pilot until the stick comes back to centre.
    private var pilotVeto = false
    private var stickWas = false
    // The heading the car had when the stick was pushed, and what that push has been read as.
    private var pushYaw = 0.0
    // Where the stick was when the nose settled on a street other than `pushYaw`'s (`PUSH_SETTLED`).
    private var settledStick: Double?
    // Where the thumb is resting and for how long, and the side street the push was read as (`onePush`).
    private var restAt: Double?
    private var restT = 0.0
    private var pushSide = 0.0
    // The turn a push is for: which way round, and the stick heading that asked for it; how long a push
    // against it has been held; and the way round a thumb back from a flick is carrying on (`FLICK_TIME`).
    private var turnDir = 0.0
    private var turnStick: Double? = nil
    private var turnAge = 0.0
    private var flickT = 0.0
    /// Cutting across open ground (`CUT_FROM`): a river bank stays shut to the pilot, and the cut runs on.
    private var cutting = false
    /// Pass assist: the pass being flown, and the thumb's trip off the street that may turn out to be a flick.
    private struct Pass { let li: Int, idx: Int; var x: Double, z: Double; let side: Double, off: Double; var back = false, hard = 0.0 }
    private struct Flick { let li: Int, side: Double; var t: Double, rel: Double, spent: Bool }
    private var pass: Pass? = nil
    private var flicked: Flick? = nil
    private var carryOn = 0.0
    /// A thumb rolled round the rim (`ROLL_RIM`): where it and the nose were last frame, how far round it is
    /// from the nose the way it was led there, how far it has rolled, and the way the turn it leads is going, 0 for none.
    private var rollStick: Double? = nil
    private var rollYaw = 0.0
    private var rollErr = 0.0
    private var rollArc = 0.0
    private var rolled = 0.0
    private var pushPick: String? = nil
    // The street a push was turning for while the pilot left the steering to it (`PILOT_LESS`).
    private var pilotDeferred: Double? = nil
    // Lane assist's share coming back after a pilot turn or a slide, 0 → 1 over `PILOT_EASE`.
    private var laneEase = 1.0
    /// Up against a wall since the last contact (`wallHold`).
    private var against = false
    /// The stick that was pushed straight into it, or nil: held until clear.
    private var squareOn: Double? = nil

    private struct Seen { let car: Car; let idx: Int; let fx: Double, fz: Double, v: Double, len: Double, w: Double, side0: Double }
    private struct Cand { let off: Double; let ok: Bool; let blockerIdx: Int?; let wall: Bool }
    private func envelope(_ car: Car) -> (len: Double, w: Double) {
        (lengthOf(car) / 2 + PILOT_BODY_HALF_LEN + PILOT_CLEAR,
         (car.isTruck ? TRUCK_W : CAR_W) / 2 + PILOT_BODY_HALF_W + PILOT_CLEAR)
    }
    /// The opening the pilot flies down the exit street (`PILOT_RUN`): an offset from lane piece `c`'s
    /// line toward the centreline (0, the road's lane offset, or twice it).
    private func chooseOpening(_ c: LaneSeg, _ speed: Double, _ along: Double, _ look: Double) -> (offset: Double, cands: [Cand]?, blocker: Int?) {
        let all = nearby()
        let prev = pilotTurn?.offset ?? 0
        let near = tune.pilotLess != 0 && tune.pilotNear != 0 && pilotTurn == nil
        if all.isEmpty && prev == 0 && !near { return (0, nil, nil) }
        // Divided (the median sits between the lanes) or one-way: its own lane is the only one. The
        // web reads the edge's `laneOffset`; the network's arterials are exactly the edges wider than
        // `LANE`, and the generator makes no one-way streets.
        let lo = LANE
        let offsets: [Double] = c.lane.klass == "arterial" ? [0] : [0, lo, 2 * lo]
        // Left of travel, which is toward the centreline: traffic keeps right.
        let nx = c.tz
        let nz = -c.tx
        var see: [Seen] = []
        for (idx, car) in all.enumerated() {
            if car.crashed || car === taxi { continue }
            if abs(car.x - x) > PILOT_SEE || abs(car.z - z) > PILOT_SEE { continue }
            let fx = jsCos(car.yaw)
            let fz = -jsSin(car.yaw)
            let (len, w) = envelope(car)
            let rx = x - car.x
            let rz = z - car.z
            let side0 = abs(rx * fz - rz * fx)
            let along0 = abs(rx * fx + rz * fz)
            let beside = along0 < len && side0 < w && side0 > w - PILOT_CLEAR - PILOT_BESIDE
            see.append(Seen(car: car, idx: idx, fx: fx, fz: fz, v: car.v, len: len, w: w, side0: beside ? side0 : .infinity))
        }
        let R = tune.bodyR + 0.15
        let pace = max(speed, PILOT_MIN_V)
        let cands: [Cand] = offsets.map { off in
            let ax = c.ax + nx * off + c.tx * (along + look)
            let az = c.az + nz * off + c.tz * (along + look)
            let dx = ax - x
            let dz = az - z
            let h = jsHypot(dx, dz)
            let d = h != 0 ? h : 1e-6
            var blockerIdx: Int? = nil
            var wall = false
            var s = 0.5
            while s <= d + PILOT_RUN && blockerIdx == nil && !wall {
                let px = s <= d ? x + dx * s / d : ax + c.tx * (s - d)
                let pz = s <= d ? z + dz * s / d : az + c.tz * (s - d)
                if off != 0 && s > 2 && collider.distance(px, pz) < R { wall = true; break }
                let t = s / pace
                for o in see {
                    let rx = px - (o.car.x + o.fx * o.v * t)
                    let rz = pz - (o.car.z + o.fz * o.v * t)
                    let side = abs(rx * o.fz - rz * o.fx)
                    if abs(rx * o.fx + rz * o.fz) < o.len && side < o.w && side < o.side0 - 1e-3 { blockerIdx = o.idx; break }
                }
                s += 0.5
            }
            return Cand(off: off, ok: blockerIdx == nil && !wall, blockerIdx: blockerIdx, wall: wall)
        }
        let keep = cands.first { $0.off == prev && $0.ok && prev != 0 }
        let lat = (x - c.ax) * nx + (z - c.az) * nz
        // `sort` with a comparator that ties: the web's is stable, and so is this (`enumerated`).
        let nearest: Cand? = near ? cands.enumerated().filter { $0.element.ok }
            .sorted { a, b in
                let da = abs(a.element.off - lat), db = abs(b.element.off - lat)
                return da != db ? da < db : a.offset < b.offset
            }.first?.element : nil
        let pick = nearest ?? keep ?? cands.first { $0.ok } ?? cands.first { $0.off == prev } ?? cands[0]
        return (pick.off, cands, pick.off == 0 ? nil : cands[0].blockerIdx)
    }
    /// Where the corner pilot takes the way to be shut: a wall, or the strip of riverwalk or park beside a
    /// bridge (`BANK_LAND`). That strip is open ground to drive on, but it goes nowhere except the railing,
    /// and a push toward the river with a bridge in reach means the bridge. Not for a car already on it, unless the
    /// pilot is flying it over (`cutAcross`).
    private func stripAt(_ px: Double, _ pz: Double, _ r: Double) -> Bool {
        guard let k = riverRoadKerbs(), pz > k.z0 + River.DECK_OVERHANG - r, pz < k.z1 - River.DECK_OVERHANG + r else { return false }
        return !River.bridgeLines().contains { i in River.bridgeSpan(i).map { abs(px - $0.cx) < $0.outer - r } ?? false }
    }
    private func shut(_ px: Double, _ pz: Double, _ r: Double) -> Bool {
        collider.distance(px, pz) < r || (stripAt(px, pz, r) && (cutting || !stripAt(x, z, r)))
    }
    /// The player's own steering is safe without the pilot (`PILOT_LESS`): the path the car drives if
    /// it is left to swing toward `stickYaw` at `rate` stays clear of walls and traffic.
    private func ownPathOpen(_ stickYaw: Double, _ speed: Double, _ rate: Double, _ want: Double?) -> Bool {
        let R = tune.bodyR + 0.15
        let step = 0.05
        let pace = max(speed, PILOT_MIN_V)
        var cars: [(car: Car, fx: Double, fz: Double, v: Double, len: Double, w: Double)] = []
        for car in nearby() {
            if car.crashed || car === taxi { continue }
            if abs(car.x - x) > PILOT_SEE || abs(car.z - z) > PILOT_SEE { continue }
            let (len, w) = envelope(car)
            cars.append((car, jsCos(car.yaw), -jsSin(car.yaw), car.v, len, w))
        }
        var px = x
        var pz = z
        var th = yaw
        let carT = cars.isEmpty ? PILOT_OWN_T : max(PILOT_OWN_T, PILOT_LOOK + PILOT_RUN / pace)
        var landed = want == nil
        let end = max(carT, PILOT_LAND_T)
        var t = step
        while t <= end + 1e-9 {
            th += max(-rate * step, min(rate * step, freeWrap(stickYaw - th)))
            px += jsCos(th) * pace * step
            pz -= jsSin(th) * pace * step
            if t <= PILOT_OWN_T + 1e-9 && shut(px, pz, R) { return false }
            if !landed, let want, abs(freeWrap(th - want)) < PILOT_LAND_DEG {
                let fx = jsCos(want)
                let fz = -jsSin(want)
                var near = Double.infinity
                for c in lanes {
                    if abs(fx * c.tx + fz * c.tz) < 0.95 { continue }
                    near = min(near, abs((px - c.ax) * c.tz - (pz - c.az) * c.tx))
                }
                if near > PILOT_LAND { return false }
                landed = true
            }
            if landed && t > carT { break }
            for o in cars {
                let rx = px - (o.car.x + o.fx * o.v * t)
                let rz = pz - (o.car.z + o.fz * o.v * t)
                if abs(rx * o.fx + rz * o.fz) < o.len && abs(rx * o.fz - rz * o.fx) < o.w { return false }
            }
            t += step
        }
        return landed
    }
    /// The stick's own line, `PILOT_OWN` seconds of it (`PILOT_OWN_MIN` at least), is clear of walls.
    private func ownLineOpen(_ stickYaw: Double, _ speed: Double) -> Bool {
        let R = tune.bodyR + 0.15
        let own = max(PILOT_OWN_MIN, speed * PILOT_OWN)
        let ox = jsCos(stickYaw)
        let oz = -jsSin(stickYaw)
        var a = 0.5
        while a <= own {
            if shut(x + ox * a, z + oz * a, R) { return false }
            a += 0.5
        }
        return true
    }
    /// `ownLineOpen` with a river bank as the open ground it is.
    private func openGround(_ stickYaw: Double, _ speed: Double) -> Bool {
        let own = max(PILOT_OWN_MIN, speed * PILOT_OWN)
        var a = 0.5
        while a <= own {
            if collider.distance(x + jsCos(stickYaw) * a, z - jsSin(stickYaw) * a) < tune.bodyR + 0.15 { return false }
            a += 0.5
        }
        return true
    }
    /// The nearest straight lane piece running `yaw` within `PILOT_REACH`, or nil.
    private func laneToward(_ yaw: Double) -> (dist: Double, c: LaneSeg, i: Int)? {
        let wx = jsCos(yaw)
        let wz = -jsSin(yaw)
        var best: (dist: Double, c: LaneSeg, i: Int)? = nil
        for (i, c) in lanes.enumerated() {
            if c.bent || wx * c.tx + wz * c.tz < 0.95 { continue }
            let dist = freeToSegment(x, z, c.ax, c.az, c.bx, c.bz).dist
            if dist > PILOT_REACH { continue }
            if best == nil || dist < best!.dist { best = (dist, c, i) }
        }
        return best
    }
    /// Favour the corner (`REVERSE_HYST`): the stick heading `t`, or the side street it is nearer when
    /// it is not clearly backward of the way the car was going when the push started.
    private func favourCorner(_ t: Double) -> Double {
        if tune.onePush != 0 && settledStick != nil {
            if pushPick == "side" { debug.favoured = pushSide; return pushSide }
            if pushPick == nil && abs(freeWrap(t - yaw)) < PUSH_SETTLED { pushPick = "stick" }
            if pushPick == "stick" { return t }
        }
        let axis = streetYaw(pushYaw)
        let rel = freeWrap(t - axis)
        if abs(rel) <= Double.pi / 2 { pushPick = nil; return t }
        let back = abs(freeWrap(rel - Double.pi))
        let cone = tune.reverseCone * Double.pi / 180 + (pushPick == "back" ? REVERSE_HYST : 0)
        if back <= cone { pushPick = "back"; return t }
        let side = freeWrap(axis + jsSign(rel) * (Double.pi / 2))
        if laneToward(side) == nil { pushPick = nil; return t }
        pushPick = "side"
        pushSide = side
        debug.favoured = side
        return side
    }
    /// Follow the thumb round the rim, `len` out at the stick heading `t` (`ROLL_RIM`).
    private func followRoll(_ t: Double, _ len: Double) {
        if tune.thumbRoll == 0 { return }
        let moved = rollStick == nil ? 0 : freeWrap(t - rollStick!)
        rollErr += moved - freeWrap(yaw - rollYaw)
        rollArc += moved
        if rollStick == nil || len < ROLL_RIM || abs(moved) > ROLL_JUMP || abs(rollErr) > 1.9 * Double.pi {
            rollErr = freeWrap(t - yaw)
            rollArc = 0
        }
        rollStick = t
        rollYaw = yaw
        rolled = cornerSwept * rollErr > 0 && abs(cornerSwept) >= FLICK_SWEPT && rollArc * rollErr > 0 && abs(rollArc) > PUSH_MOVED ? jsSign(rollErr) : 0
    }
    private func endFlick() { turnDir = 0; turnStick = nil; turnAge = 0; flickT = 0; carryOn = 0 }
    /// Follow the turn the stick heading `t` is for, and a flick against it (`FLICK_TIME`).
    private func flickTurn(_ t: Double, _ dt: Double) {
        if tune.flick == 0 { return }
        let off = freeWrap(t - yaw)
        if carryOn != 0 {
            if abs(freeWrap(t - turnStick!)) > FLICK_BACK + PUSH_STILL || (off * carryOn > 0 && abs(off) < Double.pi / 2) { carryOn = 0 }
            return
        }
        if flickT > 0 {
            if abs(freeWrap(t - turnStick!)) < FLICK_BACK && (rolled == 0 || rolled != -turnDir) { carryOn = turnDir; flickT = 0; return }
            flickT += dt
            if flickT > FLICK_TIME { endFlick() }
            return
        }
        if abs(cornerSwept) >= FLICK_SWEPT && off * cornerSwept > 0 {
            turnDir = jsSign(cornerSwept)
            turnStick = t
            turnAge = 0
        } else if let s = turnStick, off * turnDir < 0, abs(freeWrap(t - s)) > FLICK_BACK { flickT = dt }
        else { turnAge += dt; if turnAge > FLICK_GAP { endFlick() } }
    }
    /// A turn under way may carry on (`PILOT_SAFE`): the arc toward the aim point is clear for
    /// `PILOT_SAFE` seconds of travel, and, hands off, so is the straight line to it.
    private func pathClear(_ dx: Double, _ dz: Double, _ d: Double, _ speed: Double, _ handsOff: Bool) -> Bool {
        let R = tune.bodyR
        let alpha = freeWrap(jsAtan2(-dz, dx) - yaw)
        let k = 2 * jsSin(alpha) / max(d, 1e-6)
        let run = max(3, speed * PILOT_SAFE)
        var px = x
        var pz = z
        var th = yaw
        var s = 0.5
        while s <= run {
            th += k * 0.5
            px += jsCos(th) * 0.5
            pz -= jsSin(th) * 0.5
            if collider.distance(px, pz) < R { return false }
            s += 0.5
        }
        if handsOff {
            var a = 0.5
            while a < d {
                if collider.distance(x + dx * a / d, z + dz * a / d) < R { return false }
                a += 0.5
            }
        }
        return true
    }
    private func avoidRef(_ idx: Int?) -> (idx: Int, x: Double, z: Double)? {
        guard let idx else { return nil }
        let all = nearby()
        guard idx < all.count else { return nil }
        return (idx, all[idx].x, all[idx].z)
    }
    private func avoidedCar() -> Car? {
        guard let ref = pilotTurn?.avoid else { return nil }
        let all = nearby()
        guard ref.idx < all.count else { return nil }
        let car = all[ref.idx]
        if jsHypot(car.x - ref.x, car.z - ref.z) > 6 { return nil }
        pilotTurn!.avoid = (ref.idx, car.x, car.z)
        return car
    }
    /// The straight lane the taxi is driving down, as an index, or -1.
    private func laneUnder() -> Int {
        let fx = jsCos(yaw), fz = -jsSin(yaw)
        var at = -1
        var near = LANE
        for (i, c) in lanes.enumerated() {
            if c.bent || fx * c.tx + fz * c.tz < 0.9 { continue }
            // On through a junction box, where there is no lane, it is still the one behind or in front.
            let t = (x - c.ax) * c.tx + (z - c.az) * c.tz
            let past = max(0, -t, t - jsHypot(c.bx - c.ax, c.bz - c.az))
            let off = abs((x - c.ax) * c.tz - (z - c.az) * c.tx)
            if past < PASS_GAP && off + past / 10 < near { near = off + past / 10; at = i }
        }
        return at
    }
    /// Where a point is down lane `c` from the taxi, and off its line, left of travel +.
    private func ahead(_ ox: Double, _ oz: Double, _ c: LaneSeg) -> Double { (ox - x) * c.tx + (oz - z) * c.tz }
    private func aside(_ ox: Double, _ oz: Double, _ c: LaneSeg) -> Double { (ox - c.ax) * c.tz - (oz - c.az) * c.tx }
    private func halfW(_ car: Car) -> Double { (car.isTruck ? TRUCK_W : CAR_W) / 2 }
    /// The nearest car in lane `c`'s own line between `from` and `to` ahead, as an index, or -1.
    private func carInLane(_ c: LaneSeg, _ from: Double, _ to: Double) -> Int {
        var at = -1
        var near = to
        for (i, car) in nearby().enumerated() {
            if car === taxi || car.crashed { continue }
            let a = ahead(car.x, car.z, c)
            if a <= from || a >= near || abs(aside(car.x, car.z, c)) > halfW(car) + PILOT_BODY_HALF_W { continue }
            near = a
            at = i
        }
        return at
    }
    /// A pass of car `idx` down lane `li`, on `side` (+1 left), or nil if the way round it is shut.
    private func planPass(_ li: Int, _ idx: Int, _ side: Double, _ speed: Double) -> Pass? {
        let c = lanes[li]
        let all = nearby()
        let lead = all[idx]
        let leadV = (jsCos(lead.yaw) * c.tx - jsSin(lead.yaw) * c.tz) * lead.v
        if speed - leadV < 1.5 { return nil }
        let off = aside(lead.x, lead.z, c) + side * (halfW(lead) + PILOT_BODY_HALF_W + PASS_ROOM)
        let long = lengthOf(lead) / 2 + PILOT_BODY_HALF_LEN
        // Walked at today's speeds until it is by: walls for the first second and a half, cars all the way.
        let by = (ahead(lead.x, lead.z, c) + long) / (speed - leadV)
        let from = aside(x, z, c)
        var t = 0.0
        while t <= by {
            let lat = from + (off - from) * min(1, t / (PASS_LOOK * 1.5))
            let s = speed * t
            let px = x + c.tx * s + c.tz * (lat - from)
            let pz = z + c.tz * s - c.tx * (lat - from)
            if t <= 1.5 && collider.distance(px, pz) < tune.bodyR { return nil }
            for (i, car) in all.enumerated() {
                if car === taxi || car.crashed || i == idx { continue }
                let cx = car.x + jsCos(car.yaw) * car.v * t - px
                let cz = car.z - jsSin(car.yaw) * car.v * t - pz
                if abs(cx * c.tx + cz * c.tz) < lengthOf(car) / 2 + PILOT_BODY_HALF_LEN
                    && abs(cx * c.tz - cz * c.tx) < halfW(car) + PILOT_BODY_HALF_W { return nil }
            }
            t += 0.05
        }
        return Pass(li: li, idx: idx, x: lead.x, z: lead.z, side: side, off: off)
    }
    /// The car being passed, or nil once it has gone or its place in the list has (as `avoidedCar`).
    private func passedCar() -> Car? {
        guard let p = pass else { return nil }
        let all = nearby()
        guard p.idx < all.count else { return nil }
        let car = all[p.idx]
        if jsHypot(car.x - p.x, car.z - p.z) > 6 { return nil }
        pass!.x = car.x
        pass!.z = car.z
        return car
    }
    /// Pass assist (`PASS_STILL`): the heading of the pass under way with the thumb at `thumb`, or nil.
    private func passAssist(_ thumb: Double?, _ speed: Double, _ dt: Double) -> Double? {
        if tune.passAssist == 0 || speed < PASS_MIN_V { pass = nil; flicked = nil; return nil }
        let li = pass?.li ?? flicked?.li ?? laneUnder()
        if li < 0 { flicked = nil; return nil }
        let c = lanes[li]
        let axis = jsAtan2(-c.tz, c.tx)
        let rel = thumb.map { freeWrap($0 - axis) } ?? 0
        let side = abs(rel) < PASS_STILL ? 0 : jsSign(rel)
        // A trip off the street: a new one only from the street, or a thumb just landed.
        var ask = 0.0
        if let f = flicked, f.side != side {
            if !f.spent && f.t <= PASS_FLICK && pilotTurn == nil && pilotDeferred == nil { ask = f.side }
            flicked = nil
        }
        if side != 0 {
            var f = flicked ?? Flick(li: li, side: side, t: 0, rel: rel, spent: false)
            f.t += dt
            if !f.spent && f.t >= PASS_REST && abs(rel) <= PASS_SOFT && abs(rel - f.rel) < 0.06 && ask == 0 { ask = side }
            if f.t > PASS_FLICK && abs(rel) > PASS_SOFT { f.spent = true }
            f.rel = rel
            flicked = f
        }
        if ask != 0 && pass == nil {
            let idx = carInLane(c, 0, PASS_SEE + speed * PASS_SEE_T)
            if idx >= 0 { pass = planPass(li, idx, ask, speed) }
            flicked?.spent = true
        }
        if pass == nil { return nil }
        pass!.hard = abs(rel) > PASS_BREAK ? pass!.hard + dt : 0
        if pass!.hard > PASS_BREAK_T { pass = nil; return nil }
        let lead = pass!.back ? nil : passedCar()
        if !pass!.back {
            let clear = lead.map { lengthOf($0) / 2 + PILOT_BODY_HALF_LEN + PASS_AHEAD } ?? 0
            // By it, or it has pulled away: on round the next one if that is as near, else home. A thumb
            // still held out keeps the taxi out.
            let at = lead.map { ahead($0.x, $0.z, c) }
            if at == nil || at! < -clear || at! > PASS_SEE + speed * PASS_SEE_T + 6 {
                let next = carInLane(c, -clear, PASS_SEE + speed * 0.3)
                if next >= 0, var on = planPass(li, next, pass!.side, speed) { on.hard = pass!.hard; pass = on }
                else if side != pass!.side { pass!.back = true }
            }
        }
        let to = (pass!.back ? 0 : pass!.off) - aside(x, z, c)
        if pass!.back && abs(to) < 0.4 && abs(freeWrap(yaw - axis)) < 0.1 { pass = nil; return nil }
        // Quicker with the car close: out by the time the taxi is on it.
        let gap = lead.map { ahead($0.x, $0.z, c) - lengthOf($0) / 2 - PILOT_BODY_HALF_LEN } ?? Double.infinity
        let run = max(PASS_NEAR, speed * PASS_LOOK)
        let lean = jsAtan2(to, gap > -1 ? min(run, max(PASS_TIGHT, gap * 0.6)) : run)
        return freeWrap(axis + max(-PASS_LEAN, min(PASS_LEAN, lean)))
    }
    private func endPilotTurn() {
        if pilotTurn != nil { laneEase = 0 }
        pilotTurn = nil
    }
    /// game/freedrive.js `cutAcross`: the way over open ground onto the nearest street ahead running
    /// `want`, or nil.
    private func cutAcross(_ want: Double, _ look: Double, _ R: Double) -> (x: Double, z: Double, heading: Double)? {
        var found: LaneSeg? = nil
        var near = CUT_REACH
        let wx = jsCos(want), wz = -jsSin(want), fx = jsCos(yaw), fz = -jsSin(yaw)
        for k in lanes {
            if k.bent || wx * k.tx + wz * k.tz < 0.95 { continue }
            // The lane's line: how far off it the taxi is, and whether that is ahead of it.
            let off = (k.ax - x) * k.tz - (k.az - z) * k.tx
            if (off * k.tz) * fx - (off * k.tx) * fz <= 0 || abs(off) >= near { continue }
            let s = (x - k.ax) * k.tx + (z - k.az) * k.tz
            if s > jsHypot(k.bx - k.ax, k.bz - k.az) || s < -look { continue }
            near = abs(off)
            found = k
        }
        guard let c = found else { return nil }
        let along = max(0, (x - c.ax) * c.tx + (z - c.az) * c.tz)
        var l = look - CUT_STEP
        while l > 0 {
            let px = c.ax + c.tx * (along + l)
            let pz = c.az + c.tz * (along + l)
            let dx = px - x
            let dz = pz - z
            let d = jsHypot(dx, dz)
            let heading = jsAtan2(-dz, dx)
            if !cutting && abs(freeWrap(heading - yaw)) < CUT_FROM { return nil }
            var open = true
            var ground = 0.0
            var a = 0.5
            while a < d && open {
                let qx = x + dx * a / d
                let qz = z + dz * a / d
                open = collider.distance(qx, qz) >= R
                if collider.roadDepth(qx, qz) < 0 { ground += 0.5 }
                a += 0.5
            }
            if open { return cutting || ground >= CUT_GROUND ? (px, pz, heading) : nil }
            l -= CUT_STEP
        }
        return nil
    }
    /// Steers the way across (`cutAcross`), or nil with none.
    private func flyCut(_ want: Double, _ stickYaw: Double, _ look: Double) -> (heading: Double, vmax: Double, hold: Bool, cut: Bool)? {
        guard let cut = cutAcross(want, look, tune.bodyR + 0.15) else { return nil }
        debug.pilot = FreeDebug.Pilot(ax: cut.x, az: cut.z, hold: false)
        pilotWant = want
        // No further round than the thumb: a push for the diagonal is a cut of its own.
        let by = freeWrap(cut.heading - yaw)
        let thumb = freeWrap(stickYaw - yaw)
        return (thumb * by > 0 && abs(thumb) < abs(by) ? stickYaw : cut.heading, Double.infinity, false, true)
    }
    /// The parked ramp the pilot turns onto for a push down `want` (`RAMP_ASK`), or nil.
    private func rampFor(_ want: Double, _ speed: Double) -> RampLaunch? {
        if tune.rampPilot == 0 || tune.bigAir == 0 || speed < HOP_MIN_V { return nil }
        return ramps.first { r in
            let a = (x - r.x) * r.dx + (z - r.z) * r.dz
            let side = (x - r.x) * -r.dz + (z - r.z) * r.dx
            return jsCos(want) * r.dx - jsSin(want) * r.dz > 0.95 && a > -RAMP_FUNNEL && a < -RAMP_REACH && abs(side) < RAMP_ASK
        }
    }
    private func cornerPilot(_ stickYaw: Double, _ speed: Double, _ top: Double, _ dt: Double, _ handsOff: Bool, _ rate: Double) -> (heading: Double, vmax: Double, hold: Bool, cut: Bool)? {
        // Going up a parked ramp, the truck is not in the way: for this look only, so its flank is still a wall.
        guard !ramps.isEmpty, let ramp = rampFor(streetYaw(stickYaw), speed) else { return flyPilot(stickYaw, speed, top, dt, handsOff, rate, false) }
        let was = collider.openRigs
        collider.openRigs.insert(ramp.rig)
        defer { collider.openRigs = was }
        return flyPilot(stickYaw, speed, top, dt, handsOff, rate, true)
    }
    private func flyPilot(_ stickYaw: Double, _ speed: Double, _ top: Double, _ dt: Double, _ handsOff: Bool, _ rate: Double, _ ramp: Bool) -> (heading: Double, vmax: Double, hold: Bool, cut: Bool)? {
        debug.pilot = nil
        let held = pilotWant
        pilotWant = nil
        if !(tune.pilot > 0) || speed < PILOT_MIN_V { endPilotTurn(); return nil }
        // Off the road there is no lane to fly to (`PILOT_SAFE`): well off it.
        if pilotTurn != nil && collider.roadDepth(x, z) < -PILOT_OFF_ROAD { endPilotTurn(); return nil }
        var want = streetYaw(stickYaw)
        if let held, abs(freeWrap(stickYaw - held)) <= PILOT_KEEP { want = held }
        else if abs(freeWrap(stickYaw - want)) > PILOT_STICK { endPilotTurn(); return nil }
        if let pt = pilotTurn, abs(freeWrap(want - pt.want)) > 1e-6 { endPilotTurn() }
        if cutting, !ramp, let flown = flyCut(want, stickYaw, max(PILOT_AIM_MIN, speed * PILOT_LOOK)) { return flown }
        let off = abs(freeWrap(want - yaw))
        if off > PILOT_TO || (pilotTurn == nil && off < PILOT_FROM) { endPilotTurn(); return nil }
        // The stick's own swing clear, the steering is the player's (`PILOT_LESS`). Not mid-dodge.
        let dodging = pilotTurn != nil && pilotTurn!.offset != 0 && pilotTurn!.avoid != nil
        if tune.pilotLess != 0 && !handsOff && !dodging && ownPathOpen(stickYaw, speed, rate, nil) {
            endPilotTurn()
            pilotDeferred = freeWrap(want)
            return nil
        }
        var best: (dist: Double, c: LaneSeg, i: Int)? = nil
        if let pt = pilotTurn {
            // Latched with the turn (`PILOT_SAFE`), off its line, not its piece...
            let c = lanes[pt.lane]
            let dist = abs((x - c.ax) * c.tz - (z - c.az) * c.tx)
            if dist <= PILOT_LATCH { best = (dist, c, pt.lane) }
            // ...unless another lane the same way is well nearer and the way to it is open.
            if let alt = laneToward(want), alt.i != pt.lane, best == nil || alt.dist + 4 < best!.dist {
                let k = alt.c
                let along = max(0, (x - k.ax) * k.tx + (z - k.az) * k.tz) + PILOT_AIM_MIN
                let tx = k.ax + k.tx * along - x
                let tz = k.az + k.tz * along - z
                let h = jsHypot(tx, tz)
                let d = h != 0 ? h : 1
                var open = true
                var a = 0.5
                while a < d && open {
                    if collider.distance(x + tx * a / d, z + tz * a / d) < tune.bodyR + 0.15 { open = false }
                    a += 0.5
                }
                if open { best = alt; pilotTurn!.lane = alt.i }
            }
        } else { best = laneToward(want) }
        guard let found = best else { endPilotTurn(); return nil }
        let c0 = found.c
        // The opening it flies (`PILOT_RUN`): its own lane, or a line beside it with a car in the way.
        let along0 = max(0, (x - c0.ax) * c0.tx + (z - c0.az) * c0.tz)
        let look0 = max(PILOT_AIM_MIN, speed * (pilotTurn != nil && off < PILOT_FROM ? PILOT_CLOSE_LOOK : PILOT_LOOK))
        var opening = chooseOpening(c0, speed, along0, look0)
        if let pt = pilotTurn, pt.offset != 0, opening.offset == pt.offset {
            // Past the car it went round, by `PILOT_PAST` clear of its tail: back to its own lane.
            let avoid = avoidedCar()
            let ahead = avoid.map { ($0.x - x) * c0.tx + ($0.z - z) * c0.tz } ?? -Double.infinity
            let own = opening.cands?.first { $0.off == 0 }
            if let avoid, ahead < -(lengthOf(avoid) / 2 + PILOT_BODY_HALF_LEN + PILOT_PAST), own?.ok == true { opening.offset = 0 }
            else {
                pilotTurn!.held += dt
                if pilotTurn!.held > PILOT_HOLD_MAX && own?.ok == true { opening.offset = 0 }
            }
        }
        if pilotTurn != nil {
            if opening.offset != 0 && pilotTurn!.offset == 0 { pilotTurn!.avoid = avoidRef(opening.blocker) }
            pilotTurn!.offset = opening.offset
        }
        let shift = opening.offset
        let cax = c0.ax + c0.tz * shift, caz = c0.az - c0.tx * shift
        // Done: square to the street and on its own lane's line. Lane assist has it from here.
        let lat = (x - cax) * c0.tz - (z - caz) * c0.tx
        let doneOff = tune.pilotLess != 0 ? tune.pilotDoneDeg * Double.pi / 180 : PILOT_DONE
        let doneLat = tune.pilotLess != 0 ? (tune.pilotDoneLat != 0 ? tune.pilotDoneLat : .infinity) : PILOT_DONE_LAT
        let settled = shift == 0 || (tune.pilotLess != 0 && pilotTurn?.avoid == nil)
        if pilotTurn != nil && settled {
            var done = off < doneOff && abs(lat) < doneLat
            if !done {
                pilotTurn!.t += dt
                done = pilotTurn!.t > PILOT_TURN_MAX
            }
            if done {
                // Done on the street: the turn detent takes it from here, as if the nose had come round.
                if off < doneOff && tune.turnDetent != 0 && detentAt == nil {
                    detentAt = freeWrap(want)
                    detentSign = pilotTurn!.sign
                    detentStick = stickYaw
                    debug.detentEvent = ("caught", clock)
                }
                let finished = off < doneOff
                if finished { pushYaw = freeWrap(want) }
                endPilotTurn()
                return finished ? (freeWrap(want), Double.infinity, false, false) : nil
            }
        }
        let along = max(0, (x - cax) * c0.tx + (z - caz) * c0.tz)
        let look = max(PILOT_AIM_MIN, speed * (pilotTurn != nil && off < PILOT_FROM ? PILOT_CLOSE_LOOK : PILOT_LOOK))
        let ax = cax + c0.tx * (along + look)
        let az = caz + c0.tz * (along + look)
        let dx = ax - x
        let dz = az - z
        let d = jsHypot(dx, dz)
        if d < 1e-6 { return nil }
        // Is the way there open? Not asked once the turn is under way.
        let R = tune.bodyR + 0.15
        var open = true
        var a = 0.5
        while a < d && pilotTurn == nil {
            if shut(x + dx * a / d, z + dz * a / d, R) { open = false; break }
            a += 0.5
        }
        if !open {
            if ownLineOpen(stickYaw, speed) { return nil }
            // Nor pinned against a wall (`WALL_SQUARE`).
            if tune.wallHold != 0 && against { return nil }
            if tune.bankCut != 0, !ramp, let cut = flyCut(want, stickYaw, look) { return cut }
            if tune.bankCut != 0 && !ramp && openGround(stickYaw, speed) { return nil }
            debug.pilot = FreeDebug.Pilot(ax: ax, az: az, hold: true)
            pilotWant = want
            return (streetYaw(yaw), Double.infinity, true, false)
        }
        var heading = jsAtan2(-dz, dx)
        // Never past the exit street (`pilotCap`), unless going round a car.
        let s0 = jsSign(freeWrap(want - yaw))
        let turnSign = pilotTurn?.sign ?? (s0 != 0 ? s0 : 1)
        let ownBlocked = opening.cands?.first.map { !$0.ok } ?? false
        if tune.pilotLess != 0 && tune.pilotCap != 0 && !ownBlocked && pilotTurn?.avoid == nil && freeWrap(heading - want) * turnSign > 0 { heading = freeWrap(want) }
        if pilotTurn != nil && !pathClear(dx, dz, d, speed, handsOff) { endPilotTurn(); return nil }
        let alpha = abs(freeWrap(heading - yaw))
        let r = alpha > 1e-3 ? d / (2 * jsSin(min(alpha, Double.pi / 2))) : Double.infinity
        let vmax = r <= tune.turnTight ? PILOT_MIN_V : top * (r / max(tune.turnTop, 1e-3)).squareRoot()
        debug.pilot = FreeDebug.Pilot(ax: ax, az: az, hold: false, offset: shift)
        pilotWant = want
        if pilotTurn == nil && tune.pilotOwn != 0 {
            let sg = jsSign(freeWrap(want - yaw))
            pilotTurn = PilotTurn(want: want, t: 0, sign: sg != 0 ? sg : 1, offset: shift, lane: found.i,
                                  avoid: shift != 0 ? avoidRef(opening.cands?.first { $0.off == 0 }?.blockerIdx) : nil)
        }
        return (heading, vmax, false, false)
    }

    /// The nearest way past the wall the taxi is pinned against, heading `h`: how far along the wall,
    /// signed along `(−n.z, n.x)`, or 0 with none within `WALL_REACH`.
    private func wayPast(_ h: Double, _ nx: Double, _ nz: Double) -> Double {
        let mx = jsCos(h), mz = -jsSin(h)
        let R = tune.bodyR
        var shut = [false, false]
        var o = 0.0
        while o <= WALL_REACH {
            for (k, side) in [1.0, -1.0].enumerated() where !shut[k] {
                let ox = x - nz * o * side + nx * 0.1
                let oz = z + nx * o * side + nz * 0.1
                if collider.distance(ox, oz) < R - 0.1 { shut[k] = true; continue }
                var clear = true
                var a = 0.0
                while a <= R + CORNER_PAST && clear {
                    clear = collider.distance(ox + mx * a, oz + mz * a) >= R - 0.1
                    a += CORNER_STEP
                }
                if clear { return o * side }
            }
            o += 0.25
        }
        return 0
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

    /// `keep`: the car has already been put on a lane of its own (`stagings`), so it stays on that one.
    private func end(keep: Bool = false) {
        isActive = false
        taxi.freeContact = nil
        if !taxi.free { return }
        if !keep { project() }
        taxi.free = false
        // A staged taxi's height is its scene's, already set this step (freedrive.js `end`).
        if !taxi.staged { taxi.kerbLift = 0 }
        taxi.kerbRoll = 0
        taxi.kerbPitch = 0
        wheelLift = [0, 0, 0, 0]
    }

    /// Put the taxi somewhere by hand mid-drive (`-crash`, Game/CrashWire.swift): the body and this
    /// module's own copy of where it is, so the next step carries on from there (freedrive.js `place`).
    func place(x: Double, z: Double, yaw: Double, v: Double) {
        self.x = x; self.z = z; self.yaw = yaw
        slip = 0; spin = 0; lean = 0
        taxi.x = x; taxi.z = z; taxi.yaw = yaw; taxi.freeLean = 0; taxi.v = v
        taxi.prevSteerYaw = yaw
        // A turn the pilot was flying belonged to where the car was (`PILOT_DONE`), and a body put down by
        // hand is not still flying whatever arc it was on.
        pilotTurn = nil; pilotWant = nil; laneEase = 1; pilotVeto = false; stickWas = false; pushPick = nil; pilotDeferred = nil; through = nil
        taxi.hopFrom = nil; taxi.hopBig = false; taxi.hopKind = nil; taxi.airPlan = nil; taxi.megaPlan = nil; archLaunched = false
    }

    /// How the body is moving over the ground, u/s: the nose's speed and the slide together.
    func velocity() -> XZ {
        let v = taxi.v
        return XZ(x: jsCos(yaw) * v - jsSin(yaw) * slip, z: -jsSin(yaw) * v - jsCos(yaw) * slip)
    }
    /// Another player's cab in the way (Fare Thieves, Game/ThievesMatch.swift): move the body by
    /// (dx, dz) and give it this velocity. The model keeps its own x/z, so writing `taxi.x` from
    /// outside is undone on the next frame; what is not along the nose becomes slide, and the walls
    /// have the last word when the next `update` moves it.
    func shove(_ dx: Double, _ dz: Double, _ vx: Double, _ vz: Double) {
        x += dx; z += dz
        taxi.x = x; taxi.z = z
        taxi.v = jsCos(yaw) * vx - jsSin(yaw) * vz
        slip = -jsSin(yaw) * vx - jsCos(yaw) * vz
        drifting = false; kickLeft = 0; uturnLeft = 0
    }

    func update(_ dt: Double) {
        if wasStaged && !taxi.staged { unstagedAt = XZ(x: taxi.x, z: taxi.z) }
        wasStaged = taxi.staged
        // Picked up and put down somewhere else between two steps (the street race's cuts): the body held
        // here is where the car was, and driving on, or projecting it onto a lane, would take it back there.
        if taxi.stagings != stagings ?? 0 {
            stagings = taxi.stagings
            if !taxi.staged { unstagedAt = XZ(x: taxi.x, z: taxi.z) }
            if isActive { end(keep: !taxi.staged) }
        }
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
        let fitted = gear()
        let top = (tune.loco ?? locoSpeed()) * fitted.top * fitted.loco
        // Whether a drift pays its kick: the shop's chrome wheels are what unlocks it (`gearFor`, Upgrades.swift).
        let pays = tune.driftKick != 0 && fitted.kick
        // The brake, but for a press that ran a drift out: that one leaves the kick it set off alone.
        if !taxi.braking { pressSpent = false }
        let overheld = pressSpent && kickLeft > 0
        let braking = taxi.braking && !overheld
        if kickLeft > 0 {
            kickLeft -= dt
            if braking || taxi.stun > 0 || kickLeft <= 0 {
                kickSpentAt = braking || taxi.stun > 0 ? nil : taxi.travelled
                kickLeft = 0
                chainLapse = DRIFT_CHAIN.window
            }
        } else if chainTier > 0 && !drifting {
            chainLapse -= dt
            if chainLapse <= 0 { chainTier = 0 }
        }
        let assistRad = tune.assistDeg * Double.pi / 180
        let canReverse = braking && !(taxi.stun > 0) && tune.reverseSpeed > 0 && (tune.reverseStick == 0 || pulledBack())
        let stoppedOrBacking = v < 0 || abs(v) < STOPPED_V
        if v >= STOPPED_V && taxi.braking { reverseArmed = false }
        else if stoppedOrBacking && !canReverse { reverseArmed = true }
        if canReverse && stoppedOrBacking && reverseArmed { reverseClock += dt }
        else { reverseClock = 0 }
        let reversing = canReverse && stoppedOrBacking && reverseArmed && reverseClock >= tune.reverseDelay
        if reversing { taxi.stalled = false }
        // The handbrake: a drift under the brake (or a U-turn) keeps its speed. (`driftHold` is on.)
        let handbrake = drifting && (taxi.braking || uturnLeft > 0)
        let held = !reversing && ((braking && !handbrake) || taxi.stalled || taxi.stun > 0)
        // `gasPedal` is on: no cruise. (Off, hands off holds `cruise` and Loco is a boost on top.)
        let loco = !held && locoHeld()
        // A drift kick in hand, or just spent, flies off a bridge on either pedal.
        func kickInHand() -> Bool {
            kickLeft > 0 || (kickSpentAt != nil && taxi.travelled - kickSpentAt! <= DRIFT_LAUNCH_GRACE)
        }
        let onPedal = loco || (kickLeft > 0 && !held) || (!held && gasHeld())
        let want = reversing ? -tune.reverseSpeed : held ? 0 : handbrake ? v : loco ? top : gasHeld() ? min(tune.gasTop * fitted.top, top) : creepWant()
        if reversing {
            v = v > want ? max(want, v - tune.reverseAccel * dt) : min(want, v + tune.brake * dt)
        } else if v < 0 {
            v = min(max(want, 0), v + (want > 0 || taxi.braking ? tune.brake : max(tune.roll, 1)) * dt)
        } else if v < want {
            v = min(want, v + (loco ? tune.locoAccel * fitted.locoPull : tune.gasAccel) * fitted.pull * dt)
        } else {
            v = max(want, v - (held ? tune.brake : tune.roll) * dt)
        }
        if tapDebt > 0 {
            let pay = min(tapDebt, tune.brake * dt, max(0, v))
            v -= pay
            tapDebt = v > 0 ? tapDebt - pay : 0
        }
        let backing = v < -1e-3
        // Backing up with no pedal down, the stick aims the tail.
        let aimTail = backing && !(gasHeld() || locoHeld())

        // In the air: the flight is the traffic model's (the hop's arc, the landing); the body
        // carries straight on at the speed it left the deck at.
        if taxi.hopFrom != nil {
            if taxi.hopKind == "bridge" && taxi.stuntFree {
                // Up the leaf on the engine and against gravity (`climbStep`), at the speed the car has
                // *along* it, so its ground speed is that by the cosine. `archV` is the surface speed until
                // the lip, where the traffic model plans the flight off it; from there it is the flight's.
                if let plan = taxi.jumpPlan { archV = plan.vx; v = archV }
                else {
                    let on = (z - (taxi.stuntHinge ?? z)) * (taxi.stuntDir ?? 1) > 0
                    let th = on ? (drawbridge()?.freeStunt?.angle() ?? 0) : 0
                    // The floor is a backstop: `clearsGap` has already said it gets to the lip.
                    archV = max(LEAF_MIN_V, climbStep(archV, th, dt, top: top, pull: tune.locoAccel * fitted.pull * fitted.locoPull))
                    taxi.rampV = archV
                    v = archV * jsCos(th)
                }
            } else if taxi.hopKind == "ramp" { v = archV } else { v = max(taxi.v, archV) }
            drifting = false
            charge = 0
            giveBack = 0
            tapDebt = 0
            taxi.slideLevel = 0
            taxi.slideCharging = false
            uturnLeft = 0
            detentAt = nil
            spin = 0
            slip = 0
            let px2 = x
            let pz2 = z
            x += jsCos(yaw) * v * dt
            z -= jsSin(yaw) * v * dt
            if taxi.hopKind == "ramp", let c = climbing {
                // Drawn onto the middle of the deck as it climbs, and back over its own lane in the air: the
                // truck is at the kerb, and coming down on its line put the taxi's flank up on the pavement.
                let ramp = c.ramp
                let gone = taxi.travelled + v * dt - taxi.hopFrom!
                let run = ramp.lip - c.a
                let ease = { (u: Double) -> Double in let k = min(1, max(0, u)); return k * k * (3 - 2 * k) }
                let b = gone < run ? c.side * (1 - ease(gone / (run * RAMP_CENTRE)))
                    : -ramp.laneOff * ease((gone - run) / (taxi.airPlan?.len ?? 1))
                x = ramp.x + ramp.dx * (c.a + gone) - ramp.dz * b
                z = ramp.z + ramp.dz * (c.a + gone) + ramp.dx * b
                taxi.travelled += v * dt
            }
            // Over the far arm it is over it for good; through it, low off a shallow leaf, it goes.
            // Past it by the body, or the wall is back while the car is still in it and throws it forward.
            if let sm = smashing, taxi.stuntFree, let b = drawbridge() {
                let gates = b.freeArms
                if sm.dir > 0 ? z > gates.z1 + tune.bodyR : z < gates.z0 - tune.bodyR {
                    if airborneHeight(taxi) < ARM_TOP { b.freeStunt?.knock(sm.far, ArmHit(dir: sm.dir, v: v, x: x)) }
                    smashing = nil
                }
            }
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
            if taxi.hopKind != "ramp" { taxi.travelled += jsHypot(x - px2, z - pz2) }
            project()
            return
        }

        // Nobody steers a car going round on oil (OilSlick.swift): it rolls on the way it was going.
        let push = taxi.oilYaw != 0 ? nil : stick()
        var target: Double? = nil
        debug.push = push
        debug.detent = false
        debug.detentArmed = nil
        debug.detentOff = nil
        debug.exact = nil
        debug.corrected = nil
        debug.snapped = nil
        debug.keep = nil
        debug.favoured = nil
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
        // A new push: where the car was going when it landed, and it takes over from any pilot turn
        // under way on that frame (`PILOT_LESS`).
        let pushOn = target != nil
        if pushOn && stickWas && tune.pushTurn != 0 && !aimTail && !drifting && uturnLeft <= 0, let t = target {
            let on = streetYaw(yaw)
            if tune.onePush != 0 {
                if restAt == nil || abs(freeWrap(t - restAt!)) > PUSH_STILL { restAt = t; restT = 0 }
                restT += dt
                if settledStick == nil { if restT >= PUSH_REST { settledStick = restAt } }
                else if abs(freeWrap(t - settledStick!)) > PUSH_MOVED {
                    pushYaw = yaw
                    pushPick = nil
                    // The last push's street: letting go of this one must not finish that turn.
                    pilotDeferred = nil
                    pilotVeto = false
                    settledStick = nil
                }
            } else if abs(freeWrap(yaw - on)) > PUSH_SETTLED || abs(freeWrap(on - streetYaw(pushYaw))) < Double.pi / 4 { settledStick = nil }
            else {
                let from = settledStick ?? t
                settledStick = from
                if abs(freeWrap(t - from)) > PUSH_MOVED {
                    pushYaw = yaw
                    pushPick = nil
                    pilotVeto = false
                    settledStick = nil
                }
            }
        } else { settledStick = nil; restAt = nil }
        if pushOn && !stickWas {
            pushYaw = yaw
            pushPick = nil
            pilotDeferred = nil
            if tune.pilotLess != 0 && pilotTurn != nil { endPilotTurn(); pilotWant = nil }
        }
        stickWas = pushOn
        var passing: Double? = nil
        if !assist || aimTail || drifting || braking || uturnLeft > 0 || taxi.stun > 0 { pass = nil; flicked = nil }
        else { passing = passAssist(pushOn ? debug.corrected ?? target : nil, v, dt) }
        if passing != nil {
            // The pass has the wheel: the push is spent on it, and what follows reads the next one from here.
            target = nil
            pushYaw = yaw
            pushPick = nil
            settledStick = nil
            pilotTurn = nil
            pilotWant = nil
            pilotDeferred = nil
            through = nil
            laneEase = 0
            endFlick()
        }
        // Not with the brake down: a brake and a flick is a handbrake turn, the drift's to decide.
        if passing == nil && pushOn && !aimTail && !drifting && !braking && uturnLeft <= 0 && tune.reverseCone > 0 {
            followRoll(target!, push!.len)
            flickTurn(target!, dt)
            if carryOn == 0 { target = favourCorner(target!) }
        } else {
            rollStick = nil
            rolled = 0
            if pushOn || drifting || braking || flickT > 0 || carryOn != 0 { endFlick() }
            else { turnAge += dt; if turnAge > FLICK_GAP { endFlick() } }
        }
        clock += dt
        let asking = drifting && uturnLeft <= 0 ? target != nil && abs(iceErr) > ICE_CORNERING
            : (target != nil && abs(freeWrap(target! - yaw)) > ASK_OFF) || abs(spin) > ASK_SPIN

        // A drift that paid: the next tier's kick, out at `DRIFT_KICK` times the top for
        // `DRIFT_CHAIN.carry` seconds, through the game's own `taxi.drifts` counter.
        func kickTier() {
            chainTier = min(chainTier + 1, DRIFT_CHAIN.carry.count)
            let level = chargeLevel()
            charge = 0
            kickV = top * (1 + (DRIFT_KICK - 1) * tune.kickPower)
            kickLeft = DRIFT_CHAIN.carry[chainTier - 1] * tune.kickTime * DRIFT_CHARGE.carry[level]
            taxi.kickCharge = level
            taxi.kickPlain = !fitted.slide
            v = max(v, kickV)
            taxi.driftTier = chainTier
            taxi.drifts = taxi.drifts + 1
        }
        // A drift finished on the gas. Without the chrome wheels the slide still ends there and is counted, for
        // the rider who asked to see one (ShellWire), but pays nothing.
        func payDrift() {
            if pays { return kickTier() }
            chainTier = 0
            taxi.plainDrifts += 1
        }

        // The handbrake drift, the U-turn inside it, and how each ends. (The tap drift, `driftHold`
        // 0 under `?drift=classic`, is not ported.)
        if taxi.braking && !brakeWas {
            brakeDownAt = clock
            pressV = v
        }
        // The speed it went into the corner with, if the brake only just beat the stick to it.
        let entryV = clock - brakeDownAt <= BRAKE_LEAD ? max(v, pressV) : v
        do {
            let onGas = gasHeld() || locoHeld()
            // The second tap: the half turn, the way the corner was going.
            func startUturn() {
                let way = cornerSwept != 0 ? cornerSwept : spin
                let s = jsSign(way)
                uturnDir = s != 0 && !s.isNaN ? s : 1
                uturnRest = max(0.15 * Double.pi, Double.pi - abs(cornerSwept))
                uturnLeft = uturnRest / Double.pi * UTURN_TIME
                taxi.freeUturns = taxi.freeUturns + 1
                driftAge = 0
            }
            // A drift let go of has already kicked, so the press after it is the half turn only if the gas has
            // not been touched since; on the gas it is the next drift of a chain.
            if paidLetGo >= 0 && onGas { paidLetGo = -1 }
            let secondTap = taxi.braking && !brakeWas && tune.uturn != 0
                && ((tapLetGo >= 0 && clock - tapLetGo <= UTURN_WINDOW) || (paidLetGo >= 0 && clock - paidLetGo <= UTURN_WINDOW))
            // The second tap need not be turning, nor at `driftMinV`: the first one really braked.
            if !drifting && taxi.braking && !pressSpent && tune.drift != 0 && !(taxi.stun > 0)
                && (secondTap ? v >= DRIFT_END_V : entryV >= tune.driftMinV && asking) {
                drifting = true
                unwind = 0
                driftT = 0
                driftAge = 0
                driftLetGo = -1
                swept = abs(cornerSwept)
                tapLetGo = -1
                paidLetGo = -1
                driftPress = brakeDownAt
                iceDir = 0
                iceErr = target.map { freeWrap($0 - yaw) } ?? 0
                giveBack = secondTap ? 0 : entryV
                if secondTap {
                    driftPress = -1
                    startUturn()
                }
            } else if drifting && uturnLeft <= 0 && (jsHypot(v, slip) < DRIFT_END_V || backing) {
                drifting = false
                chainTier = 0
            } else if drifting && uturnLeft <= 0 && taxi.braking && !brakeWas && driftLetGo >= 0 && clock - driftLetGo <= UTURN_WINDOW && tune.uturn != 0 {
                startUturn()
            } else if drifting && uturnLeft > 0 {
                if uturnRest <= 1e-6 {
                    uturnLeft = 0
                    swept = max(swept, Double.pi)
                    driftLetGo = -1
                    unwind = 0
                }
            } else if drifting && !taxi.braking && brakeWas && driftPress >= 0 && driftPress == brakeDownAt
                && clock - brakeDownAt < tune.driftHoldMin {
                // A tap: just a brake. The slide ends here, unpaid, and the next press may be the U-turn's.
                drifting = false
                tapLetGo = clock
                // The press has not braked yet; it does now, for as long as it was down.
                tapDebt = max(0, tune.brake * (clock - brakeDownAt) - max(0, pressV - jsHypot(v, slip)))
            } else if drifting && !taxi.braking {
                if driftLetGo < 0 { driftLetGo = clock }
                unwind = asking ? 0 : unwind + dt
                // The release itself pays on the chrome wheels; without them, or short of the 30°, it takes the gas.
                if (onGas || (pays && brakeWas)) && tune.driftKick != 0 && swept >= DRIFT_HOLD_KICK_DEG * Double.pi / 180 && taxi.stun == 0 {
                    drifting = false
                    if !onGas { paidLetGo = clock }
                    payDrift()
                } else if unwind > DRIFT_UNWIND {
                    drifting = false
                    chainTier = 0
                }
            }
            // Held as long as one may be (`DRIFT_HOLD_MAX`). With neither pedal down it only ends.
            if drifting && uturnLeft <= 0 && tune.driftHoldMax > 0 {
                driftAge += dt
                if driftAge >= tune.driftHoldMax {
                    drifting = false
                    pressSpent = taxi.braking
                    if (taxi.braking || onGas) && tune.driftKick != 0 && swept >= DRIFT_HOLD_KICK_DEG * Double.pi / 180 && taxi.stun == 0 { payDrift() }
                    else { chainTier = 0 }
                }
            }
        }
        brakeWas = taxi.braking
        let icy = drifting && uturnLeft <= 0
        // Given back only once the press has outlasted a tap.
        if !icy || !taxi.braking { giveBack = 0 }
        else if giveBack > 0 && clock - brakeDownAt >= tune.driftHoldMin {
            let sp = jsHypot(v, slip)
            let to = min(giveBack, sp + DRIFT_GIVE_BACK * dt)
            if to > sp && sp > 1e-3 { v *= to / sp; slip *= to / sp }
            if to >= giveBack { giveBack = 0 }
        }
        if !drifting { charge = 0 }
        else if fitted.slide && taxi.braking && uturnLeft <= 0 && clock - brakeDownAt >= tune.driftHoldMin && asking { charge += dt }
        taxi.slideLevel = chargeLevel()
        taxi.slideCharging = charge > 0
        if kickLeft > 0 && !held { v = max(v, kickV) }
        laneEase = min(1, laneEase + dt / PILOT_EASE)

        let speed = max(abs(v), tune.turnFloorV)
        let circle = max(tune.turnTight, tune.turnTop * pow(speed / max(top, 1e-3), 2))
        var rateCap = min(TURN_MAX, speed / circle) * (drifting ? tune.driftTurn : 1)
        var wantSpin = 0.0
        var pinned: (x: Double, z: Double)? = nil
        var sideOn = 0.0
        if target == nil { dropDetent("stick let go") }
        // A pilot turn under way is finished hands off, on the street it chose (`PILOT_DONE`).
        let resume = target == nil && pilotTurn == nil && pilotDeferred != nil
        let finishing = target == nil && (pilotTurn != nil || resume)
        // A push that starts more than `PILOT_TO` off the heading the car had when it landed is a
        // turnaround (`PILOT_SAFE`).
        if target == nil { pilotVeto = false }
        else if abs(freeWrap(target! - pushYaw)) > PILOT_TO { pilotVeto = true }
        if finishing { target = pilotTurn?.want ?? pilotDeferred }
        if target == nil || resume { pilotDeferred = nil }
        // A push takes the car back from a junction's path (`LANE_THROUGH`).
        if target != nil { through = nil }
        if let passing { wantSpin = max(-rateCap, min(rateCap, freeWrap(passing - yaw) * PASS_GAIN)) }
        else if var t = target {
            if assist { t = settleOn(t, assistRad) }
            if debug.corrected != nil && t != debug.corrected! { debug.snapped = t }
            // Not while the pilot is flying a turn: it owns the line until the turn is done.
            if tune.laneSettle != 0 && abs(slip) > LANE_SETTLE { laneEase = 0 }
            let thumb = t
            if against && (backing || drifting || uturnLeft > 0 || collider.distance(x, z) > tune.bodyR + WALL_NEAR) { against = false }
            if !against || (squareOn != nil && abs(freeWrap(thumb - squareOn!)) > PUSH_MOVED) { squareOn = nil }
            let wallN = against ? collider.normal(x, z) : nil
            // How squarely the stick asks into the wall: 1 is straight in, 0 along it.
            var into = 0.0
            if let n = wallN {
                rateCap = max(rateCap, WALL_NOSE)
                into = -(jsCos(thumb) * n.x - jsSin(thumb) * n.z)
            }
            if assist && !backing && !drifting && pilotTurn == nil && into <= 0 { t = laneAssist(t, v) }
            if tune.turnDetent == 0 || backing || drifting || uturnLeft > 0 || pilotTurn != nil {
                dropDetent(drifting ? "drift" : uturnLeft > 0 ? "U-turn" : backing ? "reversing" : pilotTurn != nil ? "pilot" : "off")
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
            debug.pilot = nil
            debug.stickYaw = finishing ? nil : t
            let pilotOn = assist && !backing && !drifting && uturnLeft <= 0 && !(taxi.stun > 0) && !pilotVeto && carryOn == 0 && flickT == 0
            let pilot = pilotOn ? cornerPilot(t, speed, top, dt, finishing, rateCap) : nil
            cutting = pilot?.cut ?? false
            if pilot == nil && pilotTurn != nil { endPilotTurn() }
            if !pilotOn { pilotWant = nil }
            if let p = pilot {
                let share = min(1, tune.pilot)
                t = freeWrap(t + freeWrap(p.heading - t) * share)
                if abs(v) > p.vmax {
                    let scrub = min(abs(v) - p.vmax, PILOT_BRAKE * share * dt)
                    v -= jsSign(v) * scrub
                }
            }
            if let n = wallN, into > 0, pilot == nil || pilot!.hold {
                let s = jsSign(jsCos(thumb) * -n.z - jsSin(thumb) * n.x)
                let side = s != 0 ? s : 1
                if into > WALL_SQUARE && squareOn == nil { squareOn = thumb }
                if squareOn != nil { t = thumb; pinned = (n.x, n.z) } else { t = jsAtan2(-n.x * side, -n.z * side) }
            }
            target = t
            let most = tune.onePush != 0 && pilot?.hold == true ? min(rateCap, PILOT_GLIDE) : rateCap
            var turnBy = freeWrap(t - yaw)
            if carryOn != 0 && turnBy * carryOn < 0 { turnBy += carryOn * 2 * Double.pi }
            else if rolled != 0 && turnBy * rolled < 0 && abs(rollErr) > Double.pi { turnBy += rolled * 2 * Double.pi }
            let cap = flickT > 0 && flickT <= FLICK_SOFT ? most * FLICK_RATE : most
            wantSpin = max(-cap, min(cap, turnBy * tune.turnGain))
        } else if assist {
            // Hands off: hold the lane if there is one to hold, else settle onto the street.
            let settleTo = settleOn(yaw, assistRad)
            if settleTo != yaw { debug.snapped = settleTo }
            var follow: Double? = nil
            if backing || drifting || uturnLeft > 0 || taxi.stun > 0 { through = nil } else { follow = followThrough(v) }
            let lane = backing || drifting ? yaw : follow ?? laneAssist(yaw, v, false)
            target = debug.keep != nil ? lane : settleTo
            wantSpin = max(-rateCap, min(rateCap,
                debug.keep != nil ? freeWrap(lane - yaw) * tune.laneRate : freeWrap(settleTo - yaw) * tune.settle))
        }
        if target == nil { debug.stickYaw = nil }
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
        // On ice: the course comes round to the stick, and the nose hangs inside it.
        var course = 0.0
        var iceV = 0.0
        if icy {
            let was = jsHypot(v, slip)
            course = yaw + jsAtan2(slip, v)
            iceErr = target.map { freeWrap($0 - course) } ?? 0
            // Square behind, either way round is as near: keep going the way it was.
            if iceDir != 0 && abs(iceErr) > 2.6 { iceErr = iceDir * abs(iceErr) }
            if abs(iceErr) > ICE_SWAP { iceDir = jsSign(iceErr) }
            // Let go of the brake and off the gas, the tyres bite back over `driftGripRamp`.
            if !taxi.braking { driftT += dt }
            let bite = pow(min(1, driftT / max(tune.driftGripRamp, 1e-3)), 2)
            let rate = tune.iceTurn * (1 + bite) * max(-1, min(1, iceErr / ICE_EASE))
            course += abs(rate * dt) > abs(iceErr) ? iceErr : rate * dt
            let most = tune.iceAngle * Double.pi / 180
            let rest = target == nil ? 0 : iceDir * ICE_REST * (1 - bite)
            let hang = max(-most, min(most, iceErr + rest))
            spin = freeWrap(course + hang - yaw) * min(1, ICE_NOSE * dt) / dt
            iceV = max(0, was - ICE_SCRUB * dt)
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
        if icy {
            v = iceV * jsCos(course - yaw)
            slip = iceV * jsSin(course - yaw)
        } else if uturnLeft > 0 {
            v = jsHypot(v, slip)
            slip = 0
        } else {
            // (`catchTop`, the catch thinning out with speed, is 1 by default and not ported.)
            let grip = drifting ? tune.driftGrip : tune.latGrip + tune.slipCatch * abs(slip)
            slip -= jsSign(slip) * min(abs(slip), grip * dt)
        }
        if drifting && !icy { v = max(0, v - DRIFT_SCRUB * dt) }
        if v > tune.cruise && !icy { v = max(tune.cruise, v - tune.turnScrub * pow(spin / rateCap, 2) * dt) }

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
        // How much road there is straight on from `z0`, past the far bank, to come down on: a jump
        // may fly any distance, but not into a building at the end of the street (`planJump`).
        func runwayFrom(_ atX: Double, _ z0: Double, _ dir: Double, _ bankZ: Double) -> Double {
            let from = abs(bankZ - z0)
            var d = from
            while d < from + JUMP_RUNWAY {
                if collider.distance(atX, z0 + dir * d) < tune.bodyR { return max(from + 1, d - JUMP_STOP) }
                d += 0.5
            }
            return from + JUMP_RUNWAY
        }
        var verdict: String? = nil
        if let stunt, let bridge {
            // `bridgeSmash` is on. (Off, `?bridgesmash=classic`, the verdict is the gate's own "go".)
            let a = stunt.angle()
            verdict = !bridge.barred || !(loco || (onPedal && kickInHand())) || a > stunt.window.to ? nil
                : bridge.phase == "lifting" || a >= SMASH_FLAT ? "go" : "flat"
        }
        if verdict != nil, let stunt, let bridge, smashing == nil, v >= HOP_MIN_V, !drifting, uturnLeft <= 0 {
            let along = -jsSin(yaw)
            let dir = jsSign(along)
            let arms = bridge.freeArms
            let gap = dir > 0 ? arms.z0 - z : z - arms.z1
            if abs(along) >= jsCos(ARCH_ALIGN) && abs(x - arms.cx) < arms.half && gap > -0.5 && gap <= tune.bodyR + MEGA_AIR_REACH {
                let laneId = bridge.laneIds[dir > 0 ? 0 : 1]
                // The arms only give to a taxi that will clear the gap: too slow for the angle the leaves are
                // at, they are the wall they are to a taxi off the gas. Nothing falls short into the river.
                if verdict == "go" && bridgeAirOn {
                    let rate = bridge.phase == "lifting" ? LEAF_RATE : 0
                    if let h0 = stunt.hingeFor(laneId), stunt.angle() > SMASH_FLAT,
                       !clearsGap(v, (h0.z - z) * dir, stunt.angle(), stunt.leafLen,
                                  top: top, pull: tune.locoAccel * fitted.pull * fitted.locoPull, rate: rate) { verdict = nil }
                }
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
                    if !bridgeAirOn { v = max(v, top) }
                    archV = v
                    kickSpentAt = nil
                    let land = beyond.path.at(0).z + hinge.dir * MEGA_AIR_PAST
                    launchHop(taxi, true)
                    taxi.hopKind = "bridge"
                    taxi.stuntFree = bridgeAirOn
                    taxi.rampV = v
                    if bridgeAirOn {
                        let bank = hinge.z + hinge.dir * 2 * stunt.leafLen
                        taxi.stuntRunway = runwayFrom(x, hinge.z, hinge.dir, bank + hinge.dir * JUMP_BANK)
                    }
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

        // Up a parked ramp truck: square enough to it, on it, and fast enough. The truck is not in the way
        // of a taxi lined up on its ramp.
        for ramp in ramps {
            let a = (x - ramp.x) * ramp.dx + (z - ramp.z) * ramp.dz
            let side = (x - ramp.x) * -ramp.dz + (z - ramp.z) * ramp.dx
            let open = v >= HOP_MIN_V && a > -RAMP_FUNNEL && a <= 0.6 && rampCatches(ramp, side)
                && jsCos(yaw) * ramp.dx - jsSin(yaw) * ramp.dz >= jsCos(ARCH_ALIGN_SLIDE)
            if open { collider.openRigs.insert(ramp.rig) } else { collider.openRigs.remove(ramp.rig) }
        }
        if !ramps.isEmpty && tune.bigAir != 0 && taxi.hopFrom == nil && v >= HOP_MIN_V && uturnLeft <= 0 {
            let hx = jsCos(yaw), hz = -jsSin(yaw)
            for ramp in ramps {
                let rx = x - ramp.x, rz = z - ramp.z
                let a = rx * ramp.dx + rz * ramp.dz
                let side = rx * -ramp.dz + rz * ramp.dx
                if a < -RAMP_REACH || a > 0.6 || !rampCatches(ramp, side) { continue }
                if hx * ramp.dx + hz * ramp.dz < jsCos(ARCH_ALIGN_SLIDE) { continue }
                // A slide far enough round to pay is paid at the toe, as the arch does.
                if drifting && tune.driftKick != 0 && taxi.stun == 0 && swept >= DRIFT_HOLD_KICK_DEG * Double.pi / 180 { payDrift() }
                drifting = false
                if kickInHand() {
                    v = max(v, kickV, top)
                    kickSpentAt = nil
                }
                let spinWay = jsSign(slip != 0 ? slip : spin != 0 ? spin : 1)
                yaw = jsAtan2(-ramp.dz, ramp.dx)
                spin = 0
                slip = 0
                archV = v
                climbing = (ramp, side, a)
                launchRamp(taxi, v: v, run: ramp.lip - a, lip: ramp.lip, y0: ramp.y0, th: ramp.th, window: ramp.window, spin: spinWay, roll: ramp.roll)
                break
            }
        }

        // Off the arch: the hop, and Big Air with a kick in hand or a slide that has earned one.
        let deck = deckHeightAt(x, z)
        if !deck.toCrest.isFinite { archLaunched = false }
        else if tune.bigAir != 0 && !archLaunched && uturnLeft <= 0 {
            let fast = jsHypot(v, slip) >= HOP_MIN_V
            let sliding = drifting && pays && taxi.stun == 0 && swept >= DRIFT_HOLD_KICK_DEG * Double.pi / 180 && fast
            let scraped = !sliding && wallSlideAt != nil && kickLeft <= 0 && taxi.stun == 0 && fast
                && taxi.travelled - wallSlideAt! <= DRIFT_LAUNCH_GRACE
            let kickedAlready = kickInHand()
            let along = -jsSin(yaw)
            let ahead = deck.toCrest * jsSign(along)
            let rocket = loco && fitted.archAir
            let go = sliding || scraped || ((loco || (onPedal && kickedAlready)) && v >= HOP_MIN_V && (!drifting || rocket))
            let align = sliding || scraped || kickedAlready || rocket ? ARCH_ALIGN_SLIDE : ARCH_ALIGN
            if go && abs(along) >= jsCos(align) && ahead > 0 && ahead <= HOP_LEN / 2 {
                archLaunched = true
                if sliding || scraped {
                    drifting = false
                    wallSlideAt = nil
                    kickTier()
                }
                drifting = false
                let kicked = kickInHand()
                let big = kicked || rocket
                let spinWay = jsSign(slip != 0 ? slip : spin != 0 ? spin : 1)
                // Squared onto the bridge: the flight is a straight line along the road it left.
                yaw = along > 0 ? -Double.pi / 2 : Double.pi / 2
                spin = 0
                slip = 0
                if big {
                    v = max(v, kicked ? kickV : 0, top)
                    kickSpentAt = nil
                }
                archV = v
                launchHop(taxi, big, v: v, dz: along > 0 ? 1 : -1, spin: spinWay)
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
                let n = nudgeRoundPosts(x, z, m, sp * dt / Double(steps), taxi.monster ? NUDGE_BODY_MONSTER : NUDGE_BODY, nudgePosts,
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
        if let p = pinned {
            let way = wayPast(debug.stickYaw ?? yaw, p.x, p.z)
            if way != 0 {
                let by = min(WALL_SIDE * dt, abs(way))
                let sx = -p.z * jsSign(way)
                let sz = p.x * jsSign(way)
                x += sx * by
                z += sz * by
                sideOn = jsSign(sx * lx + sz * lz)
            }
        }
        let step = jsHypot(x - px, z - pz)
        // A slide that only grazed the wall slides on along it (`ICE_GRAZE`), tail still out.
        if touched != nil && icy && drifting && speed0 > 1e-6 && jsHypot(wx, wz) / speed0 >= ICE_GRAZE {
            let sp = speed0 * pow(tune.wallKeep, dt)
            let off = freeWrap(jsAtan2(-wz, wx) - yaw)
            v = sp * jsCos(off)
            slip = sp * jsSin(off)
        } else if let touched {
            uturnLeft = 0
            if drifting {
                chainTier = 0
                if pays && swept >= DRIFT_HOLD_KICK_DEG * Double.pi / 180 { wallSlideAt = taxi.travelled }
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
            if tune.wallHold == 0 || debug.stickYaw == nil || dir < 0 { yaw = freeWrap(yaw + max(-swing, min(swing, off))) }
            v = speed2 * dir
            slip = 0
            against = tune.wallHold != 0
        }
        // Wheel by wheel (freedrive.js KERB_TRACK); "right" is (sin yaw, cos yaw).
        let cf = cos(yaw), sf = -sin(yaw)
        let ease = min(1, KERB_RATE * dt)
        let rampEase = min(1, SKATE_RATE * dt)
        for k in 0..<4 {
            let along = k < 2 ? KERB_BASE : -KERB_BASE
            let across = k % 2 == 0 ? -KERB_TRACK : KERB_TRACK
            let px = x + cf * along - sf * across
            let pz = z + sf * along + cf * across
            let to = liftAt(px, pz)
            // A ramp is followed, not eased onto (`SKATE_RATE`).
            wheelLift[k] += (to - wheelLift[k]) * (onRamp ? rampEase : ease)
        }
        let fl = wheelLift[0], fr = wheelLift[1], rl = wheelLift[2], rr = wheelLift[3]
        taxi.kerbLift = (fl + fr + rl + rr) / 4
        taxi.kerbRoll = atan2((fl + rl) - (fr + rr), 4 * KERB_TRACK)
        taxi.kerbPitch = atan2((fl + fr) - (rl + rr), 4 * KERB_BASE)
        // The nose leans the way the sidestep went; drawn only, `yaw` never has it.
        var leanTo = 0.0
        if (nudgeX != 0 || nudgeZ != 0) && !(tune.wallHold != 0 && abs(slip) > LANE_SETTLE) {
            let gx = wx * dt
            let gz = wz * dt
            if jsHypot(gx, gz) > 1e-6 {
                let a = jsAtan2(gx * (gz + nudgeZ) - gz * (gx + nudgeX), gx * (gx + nudgeX) + gz * (gz + nudgeZ))
                leanTo = max(-NUDGE_LEAN, min(NUDGE_LEAN, -a))
            }
        }
        if sideOn != 0 { leanTo = sideOn * WALL_LEAN }
        lean += (leanTo - lean) * min(1, NUDGE_LEAN_RATE * dt)
        if abs(lean) < 1e-4 { lean = 0 }
        taxi.x = x
        taxi.z = z
        taxi.yaw = freeWrap(yaw + lean + taxi.oilYaw)
        taxi.freeLean = lean + taxi.oilYaw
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
        // A turn the pilot was flying belonged to where the car was (`PILOT_DONE`).
        pilotTurn = nil; pilotWant = nil; laneEase = 1; pilotVeto = false; stickWas = false; pushPick = nil; settledStick = nil; pilotDeferred = nil; through = nil; against = false; squareOn = nil; restAt = nil; cutting = false; pass = nil; flicked = nil; rollStick = nil; rolled = 0; endFlick()
        taxi.hopFrom = nil
        taxi.hopBig = false
        taxi.hopKind = nil
        taxi.airPlan = nil
        taxi.megaPlan = nil
        taxi.jumpPlan = nil
        archLaunched = false
    }

    /// Hand the car a drift kick, as if one had just paid out (the tools).
    func kick(_ seconds: Double = DRIFT_CHAIN.carry[0], _ speed: Double = 0) {
        kickLeft = seconds
        kickV = speed
    }
}
