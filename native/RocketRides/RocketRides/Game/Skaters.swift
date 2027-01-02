import Foundation
import simd

// game/skaters.js: the riders on the skatepark. A crew of two taking turns: one rides (pumping the
// two transitions, airs, flips, stalls, coping grinds, the rail and the funbox down the flat,
// pushing with a foot when the pass asks for it) while the other waits on a deck with their board,
// watches, cheers, and drops in when it is handed over; a flip trick that goes wrong puts the rider
// on their feet chasing the board. And they get out of the taxi's way (game/scatter.js).
//
// Line for line: the same names, numbers, rng draws and order of operations, in doubles, against
// `T3Object`s that go stale as three's do, so a run traces the web's to 1e-9. In the kit:
// `skaters` > `skater-N` > `tiltPivot` > `tiltInner` > (`boardPivot` > `board`), (`stance` >
// `skater-body-N` > `person`); the web re-parents `skater-body-N` to `skaters` while its rider is
// on foot, which `T3Rig.write()` turns into a local transform under wherever the kit has it.
//
// Not ported (dead on the default path): `?skaters=classic` (`deep` false: one rider, no session),
// `?skatepush=classic`, `?skater=stiff` and `?skater=classic` (game/skatersclassic.js).

private let G = 13.0
private let G_HOP = 26.0
private let TRUCK = 0.55
private let DECK_TOP = 0.255
private let BOARD_PIVOT_Y = 0.15
private let AXLE_Y = 0.07
private let DECK_UNDER = 0.185
private let AIR_PEAK = [0.6, 1.3]
private let KICK_SHORT = [0.15, 0.45]
private let SPIN360_PEAK = 1.0
private let AIR_FLATTEN = 0.65
private let KICK_TIME = 0.45
private let TIP_STEP = 0.03
private let TIP_W = 12.0
private let PASSES = [6, 12]
private let REST = [1.4, 3.2]
private let DECK_IN = 0.42
private let SWITCH_LANE = 0.55
private let PUSH_SHARE = 0.5
private let PUSH_SETUP_PEAK = [0.22, 0.32]
private let PUSH_LANE = SkateLane(v: 0, feature: "flat")
private let PLANT_X = 0.05
private let PUSH_END_X = -0.65
private let FOOT_Z = 0.44
private let FOOT_LIFT = 0.2
private let PUSH_REACH = 0.22
private let PUSH_RECOVER = 0.2
private let PUSH_RETURN = 0.28
private let PUSH_DROP = PERSON_SCALE == 1 ? 0.42 : 0.6
private let PUSH_MAX = 3
private let WAIT_IN = 0.55
private let WAIT_OUT = 0.75
private let WALK_SPEED = 1.15
private let BOARD_STAND_X = 0.68
private let BOARD_CARRY_X = 0.42
private let BOARD_STAND_Z = -0.12
private let CHEER_TIME = 0.9
private let CHEER_CHANCE = 0.45
private let SPARK_EVERY = [0.025, 0.06]
private let SPARK_REACH = 0.3
private let SPARK_LIFT = 0.45
private let COPING_SPEED = [2.4, 3.2]
private let COPING_ON = 0.22
private let COPING_OFF = 0.32
private let COPING_TOP = 0.08
private let BAIL_FRICTION = 1.1
private let RUNOUT_DECEL = 6.5
private let TRAP_REACH = 0.55
private let POP_LOAD = 0.46
private let POP_WINDOW = 0.3
private let POP_SNAP = 4.2
private let LAND_SINK = 4.4
// The slam (Game/Ambulance.swift). Asked for from outside and never by chance: the next 50-50 down the rail
// toward the street hangs up at its end, and the rider goes over the front and does not get up.
private let SLAM_FLY = 0.42
private let SLAM_DOWN = 1.15
private let SLAM_ROLL = 0.7
/// Where the feet land: this far short of the rail's end, and this far off the rail toward the middle.
private let SLAM_SHORT = 0.3
private let SLAM_IN = 1.1
private let HURT: Set<String> = ["slam", "down", "roll", "hurt"]

/// How a rider carries themselves: the pose's targets.
struct SkaterTuning {
    var crouch: Double, load: Double, unload: Double, deep: Double, pop: Double
    var spread: Double, wide: Double, bow: Double, hinge: Double, elbow: Double
}
private let LOOSE = SkaterTuning(crouch: 0.3, load: 0.25, unload: 0.16, deep: 0.42, pop: 0.06,
                                 spread: 0.5, wide: 1, bow: 0.04, hinge: 0.38, elbow: 0.6)
private let STIFF = SkaterTuning(crouch: 0.1, load: 0.24, unload: 0, deep: 0.3, pop: 0.04,
                                 spread: 0.95, wide: 1.35, bow: 0.1, hinge: 0, elbow: 0.45)

private let TAU = Double.pi * 2
private func ease(_ t: Double) -> Double { t * t * (3 - 2 * t) }
private func clamp(_ x: Double, _ a: Double, _ b: Double) -> Double { max(a, min(b, x)) }
private func lerp(_ a: Double, _ b: Double, _ t: Double) -> Double { a + (b - a) * t }
private func hump(_ k: Double) -> Double { sin(Double.pi * clamp(k, 0, 1)) }
private func norm(_ a: Double) -> Double { fmod(fmod(a, TAU) + TAU, TAU) }
/// `Math.sign(x) || alt`.
private func signOr(_ x: Double, _ alt: Double) -> Double {
    let s = jsSign(x)
    return (s == 0 || s.isNaN) ? alt : s
}

struct SkaterSpring { var x: Double; var v: Double }
private func spring(_ st: inout SkaterSpring, _ target: Double, _ w: Double, _ zeta: Double, _ h: Double) {
    st.v += (w * w * (target - st.x) - 2 * zeta * w * st.v) * h
    st.x += st.v * h
}

/// `Array.prototype.sort` with a comparator, as V8 runs it on a short array: binary insertion from
/// the second element on, each pivot compared against the middle of what is sorted so far. The web
/// shuffles with `sort(() => rng.next() - 0.5)`, and how many times that draws depends on the
/// algorithm; this was checked against node 25 for every comparator outcome at three and four
/// elements, which are the only lengths sorted here.
private func v8Sort<T>(_ input: [T], _ compare: (T, T) -> Double) -> [T] {
    var a = input
    let n = a.count
    precondition(n <= 4, "v8Sort: only checked for the lengths the skaters sort")
    var start = 1
    while start < n {
        var left = 0
        var right = start
        let pivot = a[start]
        while left < right {
            let mid = left + ((right - left) >> 1)
            if compare(pivot, a[mid]) < 0 { right = mid } else { left = mid + 1 }
        }
        var p = start
        while p > left { a[p] = a[p - 1]; p -= 1 }
        a[left] = pivot
        start += 1
    }
    return a
}

private func weighted(_ rng: Rng, _ table: [(String, Double)], _ avoid: String? = nil) -> String {
    let pool = table.filter { $0.1 > 0 && $0.0 != avoid }
    let use = pool.isEmpty ? table : pool
    var x = rng.next() * use.reduce(0.0) { $0 + $1.1 }
    for (n, w) in use {
        x -= w
        if x <= 0 { return n }
    }
    return use[use.count - 1].0
}

/// One rider's style: drawn once, so the two do not skate alike.
final class SkaterStyle {
    let T: SkaterTuning
    /// How deep a pop is loaded, on top of `POP_LOAD`.
    let pop: Double
    /// Passes in a turn.
    let passes: [Int]
    /// Which tricks this one reaches for: weights multiplied in where the tables are drawn.
    let likes: [String: Double]
    let likesOrder: [Double]
    /// The chance a flip trick over the funbox does not come back under the feet.
    let bail: Double
    /// Off-board idling, so two waiters never sway together.
    let phase: Double

    init(_ rng: Rng, _ base: SkaterTuning) {
        var T = base
        T.crouch = base.crouch + rng.range(-0.04, 0.08)
        T.load = base.load * rng.range(1.2, 1.6)
        T.unload = base.unload * rng.range(1, 1.4)
        T.deep = base.deep + rng.range(0, 0.1)
        T.hinge = base.hinge + rng.range(-0.06, 0.1)
        T.spread = base.spread + rng.range(-0.1, 0.15)
        self.T = T
        pop = rng.range(-0.06, 0.1)
        let p0 = rng.int(4, 6)
        let p1 = rng.int(8, 12)
        passes = [p0, p1]
        let names = ["air", "flip", "air360", "coping", "rock", "deck180", "kickflip", "manual", "grind"]
        let ranges: [(Double, Double)] = [(0.6, 1.6), (0.5, 1.6), (0.4, 1.4), (0.8, 1.8), (0.6, 1.4), (0.6, 1.3), (0.6, 1.6), (0.6, 1.5), (0.8, 1.6)]
        var likes: [String: Double] = [:]
        var order: [Double] = []
        for (n, r) in zip(names, ranges) { let v = rng.range(r.0, r.1); likes[n] = v; order.append(v) }
        self.likes = likes
        likesOrder = order
        bail = rng.range(0.12, 0.26)
        phase = rng.range(0, TAU)
    }
}

/// Knees and elbows, for a pose written outside Person.swift.
func bendLimbs(_ p: Person, _ kneeL: Double, _ kneeR: Double, _ elbowL: Double, _ elbowR: Double) {
    p.shinL.rotation = T3Vec(kneeL, 0, 0)
    p.shinR.rotation = T3Vec(kneeR, 0, 0)
    p.foreL.rotation = T3Vec(elbowL, 0, 0)
    p.foreR.rotation = T3Vec(elbowR, 0, 0)
}
/// Every joint a pose writes, as it stands (`snapPose`), for a later pose to come from (`blendPose`).
struct PoseSnap {
    private let joints: [T3Quat], quat: T3Quat, pos: T3Vec
    private static func limbs(_ p: Person) -> [T3Object] { [p.chest, p.legL, p.legR, p.shinL, p.shinR, p.armL, p.armR, p.foreL, p.foreR] }
    init(_ p: Person) {
        joints = PoseSnap.limbs(p).map { $0.quaternion }
        quat = p.group.quaternion
        pos = p.group.position
    }
    /// The pose just written, brought `k` of the way to from this one.
    func blend(_ p: Person, _ k: Double) {
        for (o, q) in zip(PoseSnap.limbs(p), joints) { o.quaternion = q.slerp(o.quaternion, k) }
        p.group.quaternion = quat.slerp(p.group.quaternion, k)
        p.group.position = t3Lerp(pos, p.group.position, k)
    }
}

private func liked(_ style: SkaterStyle?, _ table: [(String, Double)]) -> [(String, Double)] {
    guard let style = style else { return table }
    return table.map { (n, w) in
        let like = style.likes[n]
            ?? (n == "shuv" ? style.likes["kickflip"]!
                : n == "nosemanual" ? style.likes["manual"]!
                : n == "5050" || n == "50" || n == "nosegrind" || n == "boardslide" ? style.likes["grind"]!
                : 1)
        return (n, w * like)
    }
}

final class SkaterStall {
    var kind: String, side: Double, t: Double, turn: Double, up: Double
    var hold: Double, back: Double, reach: Double
    var planned = false, turned = false, asked = false
    var wait = 0.0
    var spot: (side: Double, v: Double)? = nil
    weak var waitFor: SkaterRider? = nil
    init(kind: String, side: Double, t: Double, turn: Double, up: Double, hold: Double, back: Double, reach: Double) {
        self.kind = kind; self.side = side; self.t = t; self.turn = turn; self.up = up
        self.hold = hold; self.back = back; self.reach = reach
    }
}
final class SkaterAir {
    var kind: String, side: Double, vy: Double, T: Double, t = 0.0, y0: Double, psi0: Double, by: Double
    init(kind: String, side: Double, vy: Double, T: Double, y0: Double, psi0: Double, by: Double) {
        self.kind = kind; self.side = side; self.vy = vy; self.T = T; self.y0 = y0; self.psi0 = psi0; self.by = by
    }
}
final class SkaterHop {
    var u0: Double, u1: Double, y0: Double, y1: Double, vy: Double, T: Double, t = 0.0
    var then: String, trick: String
    var slideBy = 0.0, slideFrom = 0.0
    init(u0: Double, u1: Double, y0: Double, y1: Double, vy: Double, T: Double, then: String, trick: String) {
        self.u0 = u0; self.u1 = u1; self.y0 = y0; self.y1 = y1; self.vy = vy; self.T = T; self.then = then; self.trick = trick
    }
}
final class SkaterCoping {
    var side: Double, t = 0.0, phase = "on"
    var lane: SkateLane, from: Double, to: Double, speed: Double
    var y0: Double, y: Double, psi0: Double, turn: Double, offTurn = 0.0, psiG = 0.0
    init(side: Double, lane: SkateLane, from: Double, to: Double, speed: Double, y0: Double, y: Double, psi0: Double, turn: Double) {
        self.side = side; self.lane = lane; self.from = from; self.to = to; self.speed = speed
        self.y0 = y0; self.y = y; self.psi0 = psi0; self.turn = turn
    }
}
final class SkaterSpin {
    var from: Double, by: Double, t = 0.0, T: Double, lift: Double
    /// 0 is the web's "not set yet": the first settle gives it the direction of travel.
    var lead = 0.0
    init(from: Double, by: Double, T: Double, lift: Double, lead: Double = 0) {
        self.from = from; self.by = by; self.T = T; self.lift = lift; self.lead = lead
    }
}
final class SkaterCarve {
    var from: Double, to: Double, done = 0.0, len: Double
    init(from: Double, to: Double, len: Double) { self.from = from; self.to = to; self.len = len }
}
final class SkaterPush {
    var phase = "wait"
    var E1: Double, base: Double, dE = 0.0
    var n = 0, kick = 0
    var t = 0.0, plantU = 0.0
    var foot = T3Vec(0, 0, 0)
    var deck = 1.0, w = 0.0
    var out = false
    var planted: T3Vec? = nil
    var from: T3Vec? = nil
    var deck0 = 0.0, w0 = 0.0
    init(E1: Double, base: Double, out: Bool = false) { self.E1 = E1; self.base = base; self.out = out }
}
final class SkaterFoot {
    var phase: String
    var t = 0.0
    var pos: T3Vec
    var yaw: Double
    var faceYaw = 0.0, look = 0.0
    var board: String
    var side = 1.0
    var loose = false
    var cadence = 0.0
    var target: T3Vec? = nil
    var after: String? = nil
    var from: T3Vec? = nil, to: T3Vec? = nil
    var yaw0 = 0.0, fromYaw = 0.0, dirU = 0.0, run = 0.0
    var toGround = false
    /// The board dropping off the rail in a slam: from how high, and across to where.
    var fallY = 0.0
    var fallV: (Double, Double)? = nil
    var pose0: PoseSnap? = nil
    init(phase: String, pos: T3Vec, yaw: Double, board: String) { self.phase = phase; self.pos = pos; self.yaw = yaw; self.board = board }
}
struct SkaterDodgeFrom { var phase: String; var pos: T3Vec; var target: T3Vec?; var after: String? }

final class SkaterRider {
    let person: Person
    let holder: T3Object, tiltPivot: T3Object, tiltInner: T3Object, boardPivot: T3Object
    let board: T3Object, stance: T3Object, bodyRoot: T3Object
    let style: SkaterStyle
    let T: SkaterTuning
    var lane: SkateLane
    var v: Double, u: Double
    var s = 0.0
    var E = G * LIP_H
    var psi: Double
    /// "ride", "air", "stall", "hop", "grind", "coping" or "foot".
    var mode: String
    var stall: SkaterStall? = nil
    var air: SkaterAir? = nil
    var hop: SkaterHop? = nil
    /// The grind's height (`grind.y`).
    var grind: Double? = nil
    var coping: SkaterCoping? = nil
    var spin: SkaterSpin? = nil
    var end: String? = nil, lastEnd: String? = nil, mid: String? = nil
    var midDone = false
    var carve: SkaterCarve? = nil
    var passes: Int
    var t: Double
    var dir: Double
    // Springs: board pitch, the carve's yaw, the lift of one end, and the body.
    var pitch = SkaterSpring(x: 0, v: 0)
    var pOff = SkaterSpring(x: 0, v: 0)
    var lastHull: Double? = nil
    var yaw = SkaterSpring(x: 0, v: 0)
    var slide = 0.0
    var tilt = SkaterSpring(x: 0, v: 0)
    var tiltLead = 1.0
    var flip = 0.0, shuv = 0.0
    var crouch = SkaterSpring(x: 0.05, v: 0)
    var lean = SkaterSpring(x: 0, v: 0)
    var twist = SkaterSpring(x: 0, v: 0)
    var swing = SkaterSpring(x: 0, v: 0)
    var spread = SkaterSpring(x: 0.5, v: 0)
    var grab = 0.0, tuck = 0.0
    // The push in progress (`stepPush`), and whether the pass being set up ends in one.
    var push: SkaterPush? = nil
    var pushNext = false
    var pushW = 0.0
    // The session: off the board (`foot`), where this one waits, and the spark clock.
    var foot: SkaterFoot? = nil
    var spot: (side: Double, v: Double)? = nil
    var go = false
    var waitedSince = 0.0
    var cheer = 0.0
    var sparkIn = 0.0
    var bailNext = false
    var peak: Double? = nil
    var sep = 0.0
    var dodge: Dodger? = nil
    var dodging = false
    var dodgeFrom: SkaterDodgeFrom? = nil
    /// With the ambulance: nothing here moves or poses them.
    var away = false
    /// Back from the hospital with one on the arm (`CastMesh`).
    var cast = false

    init(person: Person, holder: T3Object, tiltPivot: T3Object, tiltInner: T3Object, boardPivot: T3Object, board: T3Object,
         stance: T3Object, bodyRoot: T3Object, style: SkaterStyle, lane: SkateLane, u: Double, psi: Double, mode: String,
         t: Double, passes: Int, dir: Double) {
        self.person = person; self.holder = holder; self.tiltPivot = tiltPivot; self.tiltInner = tiltInner
        self.boardPivot = boardPivot; self.board = board; self.stance = stance; self.bodyRoot = bodyRoot
        self.style = style; self.T = style.T; self.lane = lane; self.v = lane.v; self.u = u; self.psi = psi
        self.mode = mode; self.t = t; self.passes = passes; self.dir = dir
    }
}

/// `sparks.burst(x, y, z, yaw, count, speed, { reach, lift, floor })`, handed to the owner.
struct SkaterSpark {
    var x: Double, y: Double, z: Double, yaw: Double, count: Double, speed: Double
    var reach: Double, lift: Double, floor: Double
}

/// `createSkaters(scene, rng, park, { stiff, push, deep, sparks, watch })`. main.js:
/// `makeRng(runSeed + 349)`, `props.skatepark`, `{ push: true, deep: true, sparks, watch }`.
final class Skaters {
    let group = T3Object("skaters")
    private(set) var riders: [SkaterRider] = []
    let park: Skatepark?
    private(set) var entryObjects: [(object: T3Object, x: Double, z: Double, rand: Double)] = []
    private let rng: Rng
    private let stiff: Bool, push: Bool, deep: Bool
    // Ridden (`ramps`): the taxi goes up the pipes and over the decks too, so nobody is out of its reach.
    private let ramps: Bool
    private let sparks: ((SkaterSpark) -> Void)?
    private let watch: TaxiWatch?
    private var lanes: [SkateLane] = []
    private var U = T3Vec(1, 0, 0), V = T3Vec(0, 0, 1)
    private let Y = T3Vec(0, 1, 0)
    private var clock = 0.0
    private var idleFor = 0.0
    private var warming = true
    private var deckY = 0.0
    private var solidsU = 0.0
    // game/camera.js VIEW_DIR, normalized as three does.
    private let VIEW_DIR: T3Vec = {
        let v = T3Vec(1, 0.92, 1)
        let k = 1 / t3Length(v)
        return T3Vec(v.x * k, v.y * k, v.z * k)
    }()
    private var carryQuat: [T3Quat] = []
    /// Which end of the rail the next 50-50 comes off badly: -1, +1, or 0 for neither.
    private var slamSide = 0.0
    private var held = false

    init(_ rng: Rng, _ park: Skatepark?, stiff: Bool = false, push: Bool = true, deep: Bool = true,
         sparks: ((SkaterSpark) -> Void)? = nil, watch: TaxiWatch? = nil, ramps: Bool = false) {
        self.rng = rng
        self.ramps = ramps
        self.park = park
        self.stiff = stiff; self.push = push; self.deep = deep
        self.sparks = sparks
        self.watch = watch
        guard let park = park else { return }
        precondition(deep, "?skaters=classic (one rider, no session) is not ported")
        let BASE = stiff ? STIFF : LOOSE
        lanes = park.lanes
        U = T3Vec(park.U.x, 0, park.U.z)
        V = T3Vec(park.V.x, 0, park.V.z)
        deckY = SKATE_TOP_Y + LIP_H
        solidsU = park.transU
        carryQuat = [T3Quat(euler: T3Vec(0, 0, Double.pi / 2))]
        carryQuat.append(T3Quat(euler: T3Vec(0, Double.pi, 0)) * carryQuat[0])

        // The session: two riders, each their own colours and their own style.
        // The decks are baked into the kit's meshes, and the classic figures' clothes and hair with them.
        // PALETTE.skaterA, skaterB, skaterC; skaterPants, skaterPantsB.
        let tops = ["#5E7A8C", "#D8D2C4", "#B5553F"]
        let hairs = ["#2E2520", "#6B4A33", "#B8863B", "#1E1B19"]
        let n = 2
        let order = v8Sort([0, 1, 2]) { _, _ in rng.next() - 0.5 }
        for i in 0..<n {
            let style = SkaterStyle(rng, BASE)
            let legs = rng.chance(0.5) ? "#3A3832" : "#4F5F70"
            let hair = rng.pick(hairs)
            // buildRig.
            let person = Person(look: standardLook(body: tops[order[i]], legs: legs, hair: hair, tone: order[i] * 2 + 1))
            let holder = T3Object("skater-\(i)")
            let tiltPivot = T3Object("tiltPivot")
            let tiltInner = T3Object("tiltInner")
            let boardPivot = T3Object("boardPivot")
            boardPivot.position.y = BOARD_PIVOT_Y
            let board = T3Object("board")
            board.position.y = -BOARD_PIVOT_Y
            boardPivot.add(board)
            let stance = T3Object("stance")
            stance.position.y = DECK_TOP
            let bodyRoot = T3Object("skater-body-\(i)")
            bodyRoot.add(person.group)
            stance.add(bodyRoot)
            tiltInner.add(boardPivot)
            tiltInner.add(stance)
            tiltPivot.add(tiltInner)
            holder.add(tiltPivot)
            group.add(holder)

            let side: Double = rng.chance(0.5) ? 1 : -1
            // makeRider's literal, in its order: the lane, the clock, the passes.
            let lane = rng.pick(lanes)
            let t = rng.next() * 10
            let passes = rng.int(style.passes[0], style.passes[1])
            riders.append(SkaterRider(
                person: person, holder: holder, tiltPivot: tiltPivot, tiltInner: tiltInner, boardPivot: boardPivot, board: board,
                stance: stance, bodyRoot: bodyRoot, style: style, lane: lane,
                u: side * (park.lipU + DECK_IN), psi: side > 0 ? Double.pi : 0, mode: "stall",
                t: t, passes: passes, dir: -side))
        }

        if watch != nil {
            for r in riders {
                r.dodge = Dodger(person: r.person,
                                 onBegin: { [unowned self, unowned r] in self.leaveBoard(r) },
                                 onEnd: { [unowned self, unowned r] p in self.resume(r, p) })
            }
        }

        // Starts on a deck, about to drop in.
        let rider = riders[0]
        let st = SkaterStall(kind: "rest", side: jsSign(rider.u), t: 0.35, turn: 0, up: 0.35,
                             hold: rng.range(0.2, 1.2), back: 0.34, reach: DECK_IN)
        rider.stall = st
        // The rest of the crew waits its turn, board in hand, on the decks.
        let spots = v8Sort([[1.0, 1.0], [1.0, -1.0], [-1.0, 1.0], [-1.0, -1.0]]) { _, _ in rng.next() - 0.5 }
        for (i, r) in riders.dropFirst().enumerated() {
            startWaiting(r, spotFor(spots[i][0], spots[i][1]))
            group.attach(r.bodyRoot)
            r.waitedSince = Double(-1 - i)
        }
        let detachedAtStart = riders.filter { $0.mode == "foot" }

        // Warm up, so a frozen frame opens mid-session.
        warming = true
        update(0)
        for _ in 0..<(60 * 3) { update(1.0 / 60) }
        warming = false

        let rand: Double = {
            let s = sin(park.x * 12.9898 + park.z * 78.233) * 43758.5453
            return s - s.rounded(.down)
        }()
        entryObjects = (riders.map { $0.holder } + detachedAtStart.map { $0.bodyRoot }).map { (object: $0, x: park.x, z: park.z, rand: rand) }
    }

    private func surf(_ r: SkaterRider, _ u: Double) -> (h: Double, slope: Double) { surfaceAt(park!, r.lane.feature, u) }

    /// Where the surface's slope breaks, along a rider's lane.
    private func kinks(_ r: SkaterRider) -> [Double] {
        var k = [park!.transU, park!.lipU]
        if r.lane.feature == "box" { k.append(BOX_TOP_HALF); k.append(BOX_TOP_HALF + BOX_KICK) }
        return k.flatMap { [$0, -$0] }
    }

    private let SAMPLES = 8
    private var xs: [Double] = []
    private var hs: [Double] = []
    private func sample(_ r: SkaterRider, _ u: Double, _ half: Double) {
        xs.removeAll(keepingCapacity: true)
        for i in 0...SAMPLES { xs.append(u - half + 2 * half * Double(i) / Double(SAMPLES)) }
        for k in kinks(r) where k > u - half && k < u + half { xs.append(k) }
        xs.sort()
        hs.removeAll(keepingCapacity: true)
        for x in xs { hs.append(surf(r, x).h) }
    }

    /// The slope a board of half-length `half` rests at, at `u`: the top of the surface's hull under it.
    private var hull: [Int] = []
    private func restSlope(_ r: SkaterRider, _ u: Double, _ half: Double) -> Double {
        sample(r, u, max(1e-3, half))
        hull.removeAll(keepingCapacity: true)
        for i in 0..<xs.count {
            while hull.count >= 2 {
                let a = hull[hull.count - 2]
                let b = hull[hull.count - 1]
                let cross = (xs[b] - xs[a]) * (hs[i] - hs[a]) - (hs[b] - hs[a]) * (xs[i] - xs[a])
                if cross >= -1e-12 { hull.removeLast() } else { break }
            }
            hull.append(i)
        }
        if hull.count >= 2 {
            for j in 0..<(hull.count - 1) {
                let a = hull[j]
                let b = hull[j + 1]
                if u <= xs[b] || j == hull.count - 2 {
                    let dx = xs[b] - xs[a]
                    return dx > 1e-9 ? (hs[b] - hs[a]) / dx : 0
                }
            }
        }
        return 0
    }

    private func restHeight(_ r: SkaterRider, _ u: Double, _ slope: Double, _ half: Double) -> Double {
        sample(r, u, max(1e-3, half))
        var c = -Double.infinity
        for i in 0..<xs.count { c = max(c, hs[i] - slope * (xs[i] - u)) }
        return c
    }

    private func truckSpan(_ r: SkaterRider) -> Double { TRUCK * cos(r.pitch.x) * abs(cos(r.psi + r.yaw.x + r.slide)) }
    private func restingY(_ r: SkaterRider) -> Double { restHeight(r, r.u, tan(r.pitch.x), truckSpan(r)) }

    /// The board's frame: pitched `a` along U, turned `psi` about the surface normal.
    private func orient(_ r: SkaterRider, _ a: Double, _ psi: Double) {
        func scaled(_ v: T3Vec, _ s: Double) -> T3Vec { T3Vec(v.x * s, v.y * s, v.z * s) }
        func addScaled(_ a: T3Vec, _ b: T3Vec, _ s: Double) -> T3Vec { T3Vec(a.x + b.x * s, a.y + b.y * s, a.z + b.z * s) }
        let tangent = addScaled(scaled(U, cos(a)), Y, sin(a))
        let normal = addScaled(scaled(U, -sin(a)), Y, cos(a))
        let across = t3Cross(normal, tangent)
        let fwd = addScaled(scaled(tangent, cos(psi)), across, sin(psi))
        let face = t3Cross(fwd, normal)
        r.holder.quaternion = T3Quat(rotation: T3Mat4(basisX: fwd, normal, face))
    }

    /// Which way along U the nose is travelling: -1 is fakie.
    private func travel(_ r: SkaterRider) -> Double { signOr(cos(r.psi) * r.s, r.dir) }

    /// Is the rider's toe side turned away from the camera? (A push shows the pushing leg.)
    private func toeSideAway(_ r: SkaterRider) -> Bool {
        let park = self.park!
        let c = cos(r.psi)
        let sn = sin(r.psi)
        return c * (VIEW_DIR.z * park.U.x - VIEW_DIR.x * park.U.z) + sn * (VIEW_DIR.x * park.U.x + VIEW_DIR.z * park.U.z) < 0
    }

    private func newPush(_ E1: Double, _ base: Double, out: Bool = false) -> SkaterPush { SkaterPush(E1: E1, base: base, out: out) }

    /// At the bottom of a pass: what the next wall is for, and the energy to get there.
    private func pump(_ r: SkaterRider) {
        r.passes -= 1
        let fakie = travel(r) < 0
        if r.mid == "push" {
            r.end = weighted(rng, liked(r.style, [("air", 0.35), ("flip", 0.2), ("air360", 0.2), ("deck180", 0.25)]), r.lastEnd)
            r.lastEnd = r.end
            let peak2 = r.end == "air360" ? LIP_H + rng.range(SPIN360_PEAK, AIR_PEAK[1])
                : r.end == "deck180" ? LIP_H + rng.range(0.08, 0.14)
                : LIP_H + rng.range(AIR_PEAK[0], AIR_PEAK[1])
            r.push = newPush(G * peak2, r.E)
            return
        }
        var end: String
        if r.passes <= 0 {
            end = deep ? "handover" : "rest"
        } else if push && !fakie && toeSideAway(r) && rng.chance(PUSH_SHARE) {
            end = "kick"
            r.pushNext = true
        } else {
            end = weighted(
                rng,
                liked(r.style, fakie ? [("kick", 0.3), ("rock", 0.4), ("air360", 0.3)] : [
                    ("kick", deep ? 0.22 : 0.3),
                    ("air", 0.22),
                    ("flip", 0.12),
                    ("air360", 0.1),
                    ("rock", 0.12),
                    ("deck180", 0.14),
                    // Along the coping to the other lane: only from a lane, and only in the session.
                    ("coping", deep && r.lane !== PUSH_LANE ? 0.2 : 0),
                ]),
                r.lastEnd)
        }
        var peak: Double
        if r.pushNext { peak = rng.range(PUSH_SETUP_PEAK[0], PUSH_SETUP_PEAK[1]) }
        else if end == "kick" { peak = LIP_H - rng.range(KICK_SHORT[0], KICK_SHORT[1]) }
        else if end == "air360" { peak = LIP_H + rng.range(SPIN360_PEAK, AIR_PEAK[1]) }
        else if end == "air" || end == "flip" { peak = LIP_H + rng.range(AIR_PEAK[0], AIR_PEAK[1]) }
        else { peak = LIP_H + rng.range(0.08, 0.14) }
        r.end = end
        r.lastEnd = end
        r.peak = peak
        r.E = G * peak
        r.s = jsSign(r.s) * (2 * r.E).squareRoot()
    }

    /// Leaving the flat: which lane the next pass comes back down, and what it does there.
    private func planPass(_ r: SkaterRider, _ pathLen: Double) {
        var next: SkateLane = r.pushNext ? PUSH_LANE
            : r.lane === PUSH_LANE ? rng.pick(lanes)
            : rng.chance(SWITCH_LANE) ? lanes.first { $0 !== r.lane }!
            : r.lane
        if r.end == "coping" && r.lane !== PUSH_LANE { next = r.lane }
        r.carve = next === r.lane && abs(r.v - next.v) < 1e-6 ? nil : SkaterCarve(from: r.v, to: next.v, len: max(0.5, pathLen))
        r.lane = next
        r.push = nil
        if r.pushNext {
            r.pushNext = false
            r.mid = "push"
            r.midDone = true
            return
        }
        // (`!deep` draws from plainer tables: not the default path.)
        r.mid = next.feature == "rail"
            ? weighted(rng, liked(r.style, [("5050", 0.35), ("50", 0.22), ("nosegrind", 0.15), ("boardslide", 0.28)]))
            : weighted(rng, liked(r.style, [("ollie", 0.2), ("kickflip", 0.24), ("shuv", 0.14), ("manual", 0.26), ("nosemanual", 0.16)]))
        r.midDone = false
        if slamSide != 0 && !r.away && -jsSign(r.u) == slamSide, let rail = lanes.first(where: { $0.feature == "rail" }) {
            if next !== rail {
                r.carve = SkaterCarve(from: r.v, to: rail.v, len: max(0.5, pathLen))
                r.lane = rail
            }
            r.mid = "5050"
        }
    }

    /// How far a pass travels up a wall and back, for timing the carve across it.
    private func outAndBack(_ r: SkaterRider, _ end: String?) -> Double {
        if end == "kick" {
            let peak = r.peak ?? LIP_H - (KICK_SHORT[0] + KICK_SHORT[1]) / 2
            let d = TRANS_R - peak
            return 2 * (TRANS_R * TRANS_R - d * d).squareRoot()
        }
        return 2 * TRANS_RUN + (end == "air" || end == "flip" || end == "air360" || end == "coping" ? 0 : 2 * DECK_IN)
    }

    private func startAir(_ r: SkaterRider, _ kind: String) {
        let park = self.park!
        let side = signOr(r.u, 1)
        r.u = side * (park.lipU - 0.02)
        let vy = max(0.5, 2 * (r.E - G * LIP_H)).squareRoot()
        let by = (rng.chance(0.5) ? 1.0 : -1.0) * (kind == "air360" ? TAU : Double.pi)
        r.air = SkaterAir(kind: kind, side: side, vy: vy, T: 2 * vy / G, y0: restingY(r), psi0: r.psi, by: by)
        r.mode = "air"
        r.spin = nil
        if deep { r.crouch.v -= 0.7 * POP_SNAP }
    }

    private func stepAir(_ r: SkaterRider, _ h: Double) {
        let park = self.park!
        let air = r.air!
        air.t = min(air.T, air.t + h)
        let k = air.t / air.T
        r.psi = air.psi0 + air.by * ease(clamp((k - 0.08) / 0.84, 0, 1))
        r.flip = air.kind == "flip" ? TAU * ease(clamp(k / 0.6, 0, 1)) : 0
        if air.t >= air.T {
            r.mode = "ride"
            r.psi = norm(air.psi0 + air.by)
            r.flip = 0
            r.u = air.side * (park.lipU - 0.02)
            r.s = -air.side * air.vy
            r.end = nil
            r.crouch.v += deep ? LAND_SINK : 2.6
            r.air = nil
            landed(r, air.kind == "air" ? 0.6 : 1)
        }
    }

    private func startStall(_ r: SkaterRider, _ kind: String) {
        let park = self.park!
        let side = signOr(r.u, 1)
        r.u = side * park.lipU
        r.mode = "stall"
        let turn: Double = kind == "rock" || kind == "handover" ? 0
            : kind == "rest" && travel(r) < 0 ? 0
            : (rng.chance(0.5) ? 1.0 : -1.0) * Double.pi
        let up = kind == "rock" ? 0.28 : 0.35
        r.stall = SkaterStall(
            kind: kind, side: side, t: 0, turn: turn, up: up,
            // A handover holds until the rider steps off: `stepStall` hands it to the session.
            hold: kind == "rock" ? 0.22 : kind == "rest" ? 0.55 + rng.range(REST[0], REST[1]) : kind == "handover" ? Double.infinity : 0.6,
            back: kind == "rock" ? 0.32 : 0.34,
            reach: kind == "rock" ? 0.36 : DECK_IN)
        r.s = 0
        r.end = nil
    }

    private func stepStall(_ r: SkaterRider, _ h: Double) {
        let park = self.park!
        let st = r.stall!
        st.t += h
        let up = st.up, hold = st.hold, back = st.back, reach = st.reach, side = st.side
        let lip = park.lipU
        r.s = (st.t < up ? side : -side) * 1e-3
        if st.t < up {
            let k = st.t / up
            r.u = side * (lip + reach * (1 - (1 - k) * (1 - k)))
        } else if st.t < up + hold {
            r.u = side * (lip + reach)
            // The taxi is in the park: nobody drops in under it.
            if taxiNear() { st.hold = max(hold, st.t - up + 0.3) }
            if st.kind == "handover" {
                holdHandover(r, st, h)
                return
            }
            if st.turn != 0 && r.spin == nil && !st.turned {
                r.spin = SkaterSpin(from: r.psi, by: st.turn, T: st.kind == "rest" ? 0.75 : 0.5, lift: 0.4,
                                    lead: jsSign(cos(r.psi)) * side)
                st.turned = true
            }
        } else {
            if !st.planned {
                st.planned = true
                r.dir = travel(r)
                planPass(r, TRANS_RUN)
            }
            let k = min(1, (st.t - up - hold) / back)
            r.u = side * (lip + reach - (reach + 0.03) * k * k)
            if k >= 1 {
                r.mode = "ride"
                r.s = -side * 1.6
                r.E = 0.5 * r.s * r.s + G * surf(r, r.u).h
                r.stall = nil
                if st.kind == "rest" { r.passes = rng.int(PASSES[0], PASSES[1]) }
                if st.kind == "drop" { r.passes = rng.int(r.style.passes[0], r.style.passes[1]) }
            }
        }
    }

    private func startHop(_ r: SkaterRider, _ u1: Double, _ y1: Double, _ then: String, _ trick: String) {
        let u0 = r.u
        let y0 = restingY(r)
        let vh = max(2.5, abs(r.s))
        let T = abs(u1 - u0) / vh
        let vy = (y1 - y0 + 0.5 * G_HOP * T * T) / T
        let hop = SkaterHop(u0: u0, u1: u1, y0: y0, y1: y1, vy: vy, T: T, then: then, trick: trick)
        r.hop = hop
        r.mode = "hop"
        r.crouch.v -= deep ? POP_SNAP : 3.2
        r.bailNext = deep && then == "ride" && (trick == "kickflip" || trick == "shuv") && rng.chance(r.style.bail)
        if trick == "boardslide" { hop.slideBy = (rng.chance(0.5) ? 1.0 : -1.0) * Double.pi / 2 }
        if trick == "slideOff" { hop.slideFrom = r.slide }
    }

    private func hopY(_ hop: SkaterHop) -> Double { hop.y0 + hop.vy * hop.t - 0.5 * G_HOP * hop.t * hop.t }

    private func stepHop(_ r: SkaterRider, _ h: Double) {
        let hop = r.hop!
        hop.t = min(hop.T, hop.t + h)
        let k = hop.t / hop.T
        r.u = lerp(hop.u0, hop.u1, k)
        let done = r.bailNext ? 1 : 0.8
        if hop.trick == "kickflip" { r.flip = TAU * ease(clamp(k / done, 0, 1)) }
        if hop.trick == "shuv" { r.shuv = Double.pi * ease(clamp(k / done, 0, 1)) }
        r.sep = r.bailNext ? 0.4 * hump(k) + 0.15 * k : 0
        if hop.trick == "boardslide" { r.slide = hop.slideBy * ease(k) }
        if hop.trick == "slideOff" { r.slide = hop.slideFrom * (1 - ease(k)) }
        if hop.t < hop.T { return }
        r.flip = 0
        r.shuv = 0
        r.crouch.v += deep ? LAND_SINK : 2.4
        if r.bailNext {
            r.bailNext = false
            r.hop = nil
            startBail(r, jsSign(hop.u1 - hop.u0))
            return
        }
        if hop.then == "ride" { landed(r, 1) }
        if hop.then == "grind" {
            r.mode = "grind"
            r.grind = hop.y1
        } else {
            if hop.trick == "slideOff" { r.slide = 0 }
            r.mode = "ride"
            let v2 = 2 * (r.E - G * surf(r, r.u).h)
            r.s = jsSign(hop.u1 - hop.u0) * max(1, v2).squareRoot()
        }
        r.hop = nil
    }

    private func railRun() -> Double { clamp(park!.transU - RAIL_HALF - 0.1, 0.6, 1.3) }

    private func stepGrind(_ r: SkaterRider, _ h: Double) {
        r.u += r.s * h
        let out = jsSign(r.s)
        if slamSide == out && r.u * out >= RAIL_HALF - 0.45 {
            startSlam(r, out)
            return
        }
        if r.u * out >= RAIL_HALF - 0.15 {
            startHop(r, out * (RAIL_HALF + railRun()), 0, "ride", r.slide != 0 ? "slideOff" : "pop")
            r.midDone = true
            r.grind = nil
        }
    }

    private func startCoping(_ r: SkaterRider) {
        let park = self.park!
        let side = signOr(r.u, 1)
        let lane = lanes.first { $0 !== r.lane }!
        let speed = rng.range(COPING_SPEED[0], COPING_SPEED[1])
        let y0 = restingY(r)
        let y = restingY(r)
        let turn = (rng.chance(0.5) ? 1.0 : -1.0) * Double.pi / 2
        r.coping = SkaterCoping(side: side, lane: lane, from: r.v, to: lane.v, speed: speed, y0: y0, y: y, psi0: r.psi, turn: turn)
        r.u = side * park.lipU
        r.mode = "coping"
        r.s = 0
        r.end = nil
        r.carve = nil
        r.spin = nil
        r.crouch.v -= 0.5 * POP_SNAP
    }

    private let COPING_Y = LIP_H + COPING_TOP - AXLE_Y

    private func stepCoping(_ r: SkaterRider, _ h: Double) {
        let park = self.park!
        let c = r.coping!
        c.t += h
        if c.phase == "on" {
            let k = min(1, c.t / COPING_ON)
            r.psi = c.psi0 + c.turn * ease(k)
            c.y = lerp(c.y0, COPING_Y, ease(k)) + 0.12 * hump(k)
            if k >= 1 {
                c.phase = "grind"
                c.t = 0
                r.crouch.v += 0.6 * LAND_SINK
            }
        } else if c.phase == "grind" {
            let dv = c.to - r.v
            let step2 = c.speed * h
            c.speed = max(1.4, c.speed - 0.5 * h)
            c.y = COPING_Y
            if abs(dv) <= step2 {
                r.v = c.to
                c.phase = "off"
                c.t = 0
                c.psiG = r.psi
                c.offTurn = rng.chance(0.7) ? c.turn : -c.turn
            } else {
                r.v += jsSign(dv) * step2
            }
        } else {
            let k = min(1, c.t / COPING_OFF)
            r.psi = c.psiG + c.offTurn * ease(k)
            c.y = lerp(COPING_Y, LIP_H - 0.05, ease(k)) + 0.08 * hump(k)
            if k >= 1 {
                r.psi = norm(r.psi)
                r.lane = c.lane
                r.mode = "ride"
                r.u = c.side * (park.lipU - 0.03)
                r.s = -c.side * 2
                r.dir = travel(r)
                planPass(r, TRANS_RUN)
                r.E = 0.5 * r.s * r.s + G * surf(r, r.u).h
                r.coping = nil
                r.crouch.v += LAND_SINK
                landed(r, 0.8)
            }
        }
    }

    // --- The session ----------------------------------------------------------------------------
    private func spotFor(_ side: Double, _ sign: Double) -> (side: Double, v: Double) { (side, sign * (park!.wid / 2 - WAIT_OUT)) }
    private func worldAt(_ u: Double, _ v: Double, _ y: Double) -> T3Vec {
        let w = park!.toWorld(u, v)
        return T3Vec(w.x, y, w.z)
    }
    private func yawAlongU(_ sign: Double) -> Double { atan2(sign * park!.U.x, sign * park!.U.z) }
    private func uOf(_ x: Double, _ z: Double) -> Double { (x - park!.x) * park!.U.x + (z - park!.z) * park!.U.z }

    /// Something landed: whoever is waiting may cheer it.
    private func landed(_ r: SkaterRider, _ strength: Double) {
        if !deep { return }
        for q in riders {
            if q === r || q.away || q.mode != "foot" || q.foot!.phase != "wait" || q.cheer > 0 { continue }
            if rng.chance(CHEER_CHANCE * strength) { q.cheer = CHEER_TIME }
        }
    }

    private func busy(_ q: SkaterRider) -> Bool {
        q.go || q.mode != "foot" || ["runout", "stand", "walkboard", "mount", "stepon"].contains(q.foot!.phase)
    }

    /// Which hand holds the board: the one on the outside of the park.
    private func outwardSide(_ yaw: Double, _ v: Double) -> Double {
        let along = cos(yaw) * park!.V.x - sin(yaw) * park!.V.z
        return signOr(along * v, 1)
    }

    private func startWaiting(_ r: SkaterRider, _ spot: (side: Double, v: Double)) {
        let park = self.park!
        r.spot = spot
        let faceYaw = yawAlongU(-spot.side)
        let f = SkaterFoot(phase: "wait", pos: worldAt(spot.side * (park.lipU + WAIT_IN), spot.v, deckY), yaw: faceYaw, board: "carry")
        f.faceYaw = faceYaw
        f.side = outwardSide(faceYaw, spot.v)
        r.foot = f
        r.mode = "foot"
        r.waitedSince = clock
        r.cheer = 0
        r.go = false
    }

    /// The figure off the board and into the park's frame, where it stands.
    private func detach(_ r: SkaterRider) -> T3Vec {
        r.holder.updateMatrixWorld()
        group.attach(r.bodyRoot)
        return r.bodyRoot.getWorldPosition()
    }

    private func attach(_ r: SkaterRider) {
        r.stance.add(r.bodyRoot)
        r.bodyRoot.position = T3Vec(0, 0, 0)
        r.bodyRoot.quaternion = T3Quat()
        r.person.rest()
    }

    private func holdHandover(_ r: SkaterRider, _ st: SkaterStall, _ h: Double) {
        if !st.asked {
            st.asked = true
            r.carve = nil
            st.wait = 0
            let s0 = jsSign(r.v)
            let sign: Double = (s0 == 0 || s0.isNaN) ? (rng.chance(0.5) ? 1 : -1) : s0
            st.spot = spotFor(st.side, sign)
            st.waitFor = riders.first { q in
                guard q !== r, !q.away, let qs = q.spot else { return false }
                return qs.side == st.side && jsSign(qs.v) == sign
            }
            if let w = st.waitFor { w.go = true }
        }
        st.wait += h
        if st.wait < 0.45 { return }
        if let w = st.waitFor, w.mode == "foot" || w.mode == "stall" { return }
        stepOff(r, st.spot!)
    }

    private func stepOff(_ r: SkaterRider, _ spot: (side: Double, v: Double)) {
        let park = self.park!
        let from = detach(r)
        let sideDir = signOr(spot.v - r.v, 1)
        let start = worldAt(r.u, r.v + sideDir * 0.55, deckY)
        let faceYaw = yawAlongU(-spot.side)
        let target = worldAt(spot.side * (park.lipU + WAIT_IN), spot.v, deckY)
        r.spot = spot
        r.stall = nil
        r.mode = "foot"
        let f = SkaterFoot(phase: "stepoff", pos: start, yaw: atan2(target.x - start.x, target.z - start.z), board: "blend")
        f.from = from
        f.to = start
        f.target = target
        f.after = "turn"
        f.faceYaw = faceYaw
        f.side = outwardSide(faceYaw, spot.v)
        r.foot = f
    }

    private func beginStepOn(_ r: SkaterRider) {
        let park = self.park!
        let f = r.foot!
        let side = r.spot!.side
        r.go = false
        r.carve = nil
        r.lane = rng.pick(lanes)
        r.u = side * (park.lipU + DECK_IN)
        r.v = r.spot!.v
        r.psi = side > 0 ? Double.pi : 0
        r.pitch.x = 0
        r.pitch.v = 0
        r.pOff.x = 0
        r.pOff.v = 0
        r.lastHull = nil
        r.s = 0
        r.tilt.x = 0
        r.yaw.x = 0
        r.slide = 0
        f.phase = "stepon"
        f.t = 0
        f.board = "blend"
        f.toGround = true
        f.from = f.pos
    }

    private func finishStepOn(_ r: SkaterRider) {
        attach(r)
        let side = r.spot!.side
        r.spot = nil
        r.foot = nil
        r.mode = "stall"
        r.end = nil
        r.carve = nil
        r.push = nil
        r.stall = SkaterStall(kind: "drop", side: side, t: 0.35, turn: 0, up: 0.35, hold: rng.range(0.3, 0.8), back: 0.34, reach: DECK_IN)
        r.crouch.x = 0.05
    }

    /// A flip that did not come back: the rider runs it out and the board carries on alone.
    private func startBail(_ r: SkaterRider, _ dirU: Double) {
        var from = detach(r)
        from.y = SKATE_TOP_Y
        r.mode = "foot"
        r.sep = 0
        r.slide = 0
        r.tilt.x = 0
        r.carve = nil
        r.push = nil
        r.end = nil
        r.s = dirU * max(3.4, abs(r.s))
        let f = SkaterFoot(phase: "runout", pos: from, yaw: yawAlongU(dirU), board: "ground")
        f.dirU = dirU
        f.run = min(3, abs(r.s) * 0.65)
        f.loose = true
        f.side = 1
        r.foot = f
    }

    /// The riderless board: rolls, slows, turns back off a wall, and comes to rest on the flat.
    private func stepLoose(_ r: SkaterRider, _ h: Double) {
        let park = self.park!
        let slope = surf(r, r.u).slope
        let a = atan(slope)
        r.u += r.s * cos(a) * h
        r.s -= G * sin(a) * h
        r.s -= jsSign(r.s) * min(abs(r.s), BAIL_FRICTION * h)
        if abs(r.u) > park.lipU - 0.1 {
            r.u = jsSign(r.u) * (park.lipU - 0.1)
            r.s = -0.3 * r.s
        }
        let held = abs(slope) < 1e-3 || G * abs(sin(a)) < BAIL_FRICTION * 0.5
        if abs(r.u) < park.transU + 0.9 && held && abs(r.s) < 0.12 {
            r.s = 0
            r.foot!.loose = false
        }
    }

    private func finishMount(_ r: SkaterRider) {
        attach(r)
        r.foot = nil
        r.mode = "ride"
        let out = signOr(r.u, 1)
        r.s = out * 0.8
        r.E = 0.5 * r.s * r.s
        r.dir = travel(r)
        r.end = "kick"
        r.pushNext = true
        r.peak = rng.range(PUSH_SETUP_PEAK[0], PUSH_SETUP_PEAK[1])
        r.mid = nil
        r.midDone = true
        r.carve = nil
        r.push = push ? newPush(G * r.peak!, r.E, out: true) : nil
        if !push { r.E = G * r.peak! }
        r.crouch.x = 0.1
    }

    // --- The slam -------------------------------------------------------------------------------
    private func startSlam(_ r: SkaterRider, _ out: Double) {
        slamSide = 0
        let y = r.grind!
        let inward = signOr(-jsSign(r.v), 1)
        let from = detach(r)
        let v = r.v
        r.mode = "foot"
        r.grind = nil
        r.sep = 0
        r.slide = 0
        r.tilt.x = 0
        r.carve = nil
        r.push = nil
        r.end = nil
        r.sparkIn = 0
        let u = out * (RAIL_HALF - SLAM_SHORT)
        let park = self.park!
        // Over the front and off to the middle of the flat, clear of the rail.
        let f = SkaterFoot(phase: "slam", pos: from,
                           yaw: atan2(out * park.U.x + inward * 0.9 * park.V.x, out * park.U.z + inward * 0.9 * park.V.z), board: "ground")
        f.from = from
        f.to = worldAt(u, v + inward * SLAM_IN, SKATE_TOP_Y)
        f.dirU = out
        f.side = 1
        // The board shoots out the other side, and drops off the rail as it goes.
        f.loose = true
        f.fallY = y
        f.fallV = (v, v - inward * 0.75)
        r.foot = f
        r.s = out * 2.6
        for q in riders { q.go = false }
    }

    private func stepSlam(_ r: SkaterRider) {
        let f = r.foot!
        if let fall = f.fallV { r.v = lerp(fall.0, fall.1, min(1, f.t / 0.3)) }
        if f.phase == "slam" {
            let k = min(1, f.t / SLAM_FLY)
            f.pos = t3Lerp(f.from!, f.to!, k)
            if k >= 1 { f.phase = "down"; f.t = 0; f.fallV = nil; f.fallY = 0 }
        } else if f.phase == "down" {
            if f.t >= SLAM_DOWN { f.phase = "roll"; f.t = 0; f.pose0 = nil; f.yaw0 = f.yaw }
        } else if f.phase == "roll" {
            if f.t >= SLAM_ROLL { f.phase = "hurt"; f.t = 0 }
        }
    }

    /// Sat on the concrete holding a shin, rocking.
    private func hurtPose(_ p: Person, _ t: Double) {
        p.perch(0, 0, 0)
        let rock = 0.5 + 0.5 * sin(t * 2.6)
        p.legL.rotation = T3Vec(-1.5, 0, -0.16)
        p.legR.rotation = T3Vec(-2.25, 0, 0.1)
        p.armL.rotation = T3Vec(-1.25, 0, 0.3)
        p.armR.rotation = T3Vec(-1.25, 0, -0.16)
        bendLimbs(p, 0.12, 1.95, -0.55, -0.5)
        p.chest.rotation = T3Vec(0.1 + 0.22 * rock, 0, 0)
        p.group.rotation = T3Vec(-0.12 + 0.1 * rock, 0, 0)
        p.group.position = T3Vec(0, 0.3 - PERSON_HIP, 0)
    }

    private func poseHurt(_ r: SkaterRider) {
        let f = r.foot!, person = r.person
        if f.phase == "slam" { person.dive("fly", clamp(f.t / SLAM_FLY, 0, 1)) }
        else if f.phase == "down" { person.dive("down", f.t) }
        else if f.phase == "hurt" { hurtPose(person, clock) }
        else {
            if f.pose0 == nil { person.dive("down", SLAM_DOWN); f.pose0 = PoseSnap(person) }
            hurtPose(person, clock)
            // Sitting up where the hips were, rather than where the feet are.
            f.pose0!.blend(person, ease(clamp(f.t / SLAM_ROLL, 0, 1)))
        }
    }

    // --- For the ambulance (Game/Ambulance.swift; the web's `care`) -----------------------------
    private func hurtRider() -> SkaterRider? {
        riders.first { !$0.away && $0.mode == "foot" && HURT.contains($0.foot!.phase) }
    }
    /// Have the next 50-50 toward world direction (x, z) go wrong. False if there is no session to do it.
    func requestSlam(_ x: Double, _ z: Double) -> Bool {
        guard let park, riders.count >= 2, lanes.contains(where: { $0.feature == "rail" }), hurtRider() == nil,
              !riders.contains(where: { $0.away }) else { return false }
        slamSide = signOr(x * park.U.x + z * park.U.z, 1)
        return true
    }
    func cancelSlam() { slamSide = 0 }
    /// Nobody drops in while there are people at work on the flat.
    func hold(_ on: Bool) { held = on }
    /// Whoever is down, or nil. `ready`: sat up and still, so they can be lifted.
    func hurt() -> (rider: SkaterRider, x: Double, z: Double, ready: Bool)? {
        hurtRider().map { ($0, $0.bodyRoot.position.x, $0.bodyRoot.position.z, !$0.dodging && $0.foot!.phase == "hurt") }
    }
    /// Nobody came: up, over to the board and back on.
    func walkItOff(_ r: SkaterRider) {
        let f = r.foot!
        f.phase = "stand"; f.t = 0.9; f.run = 0; f.look = 0; f.board = "ground"; f.fallV = nil; f.fallY = 0
    }
    /// Hand the figure and the board over. Nothing here moves or poses them until `bringBack`.
    func takeAway(_ r: SkaterRider) {
        r.away = true
        r.dodgeFrom = nil
    }
    /// Back on the deck waiting a turn, with a cast on the arm.
    func bringBack(_ r: SkaterRider) {
        r.away = false
        group.attach(r.bodyRoot)
        group.attach(r.holder)
        for o in [r.bodyRoot, r.holder] { o.visible = true; o.setScalar(1) }
        r.person.rest()
        let other = riders.first { $0 !== r && $0.spot != nil }?.spot
        startWaiting(r, spotFor(other.map { -$0.side } ?? 1, other.map { signOr($0.v, 1) } ?? 1))
        r.cast = true
    }

    private func stepFoot(_ r: SkaterRider, _ h: Double) {
        let park = self.park!
        let f = r.foot!
        f.t += h
        if f.loose { stepLoose(r, h) }
        if HURT.contains(f.phase) { stepSlam(r); return }
        if f.phase == "wait" {
            r.cheer = max(0, r.cheer - h)
            if r.go { beginStepOn(r) }
        } else if f.phase == "stepon" {
            if f.t >= 0.6 { finishStepOn(r) }
        } else if f.phase == "stepoff" {
            if f.t >= 0.32 {
                f.phase = "walk"
                f.t = 0
                f.board = "carry"
            }
        } else if f.phase == "walk" || f.phase == "walkboard" {
            let target = f.target!
            let dx = target.x - f.pos.x
            let dz = target.z - f.pos.z
            let d = t3Hypot(dx, dz)
            let step2 = WALK_SPEED * h
            f.cadence += h * 7.5
            if d <= step2 {
                f.pos.x = target.x
                f.pos.z = target.z
                f.phase = f.after!
                f.t = 0
                f.yaw0 = f.yaw
                f.from = f.pos
                f.fromYaw = f.yaw
            } else {
                f.pos.x += dx / d * step2
                f.pos.z += dz / d * step2
                f.yaw = atan2(dx, dz)
            }
        } else if f.phase == "turn" {
            let k = min(1, f.t / 0.4)
            var d = norm(f.faceYaw - f.yaw0)
            if d > Double.pi { d -= TAU }
            f.yaw = f.yaw0 + d * ease(k)
            if k >= 1 {
                f.phase = "wait"
                f.t = 0
                r.waitedSince = clock
            }
        } else if f.phase == "runout" || f.phase == "stand" {
            if f.phase == "runout" {
                f.run = max(0, f.run - RUNOUT_DECEL * h)
                f.cadence += h * (4 + 4 * f.run)
                let u = uOf(f.pos.x, f.pos.z)
                let lim = park.transU - 0.2
                if f.dirU * u < lim {
                    f.pos.x += park.U.x * f.dirU * f.run * h
                    f.pos.z += park.U.z * f.dirU * f.run * h
                } else { f.run = 0 }
                if f.run <= 0 {
                    f.phase = "stand"
                    f.t = 0
                }
            }
            let ru = uOf(f.pos.x, f.pos.z)
            let gap = r.u - ru
            if f.loose && abs(gap) < TRAP_REACH && jsSign(r.s) == -jsSign(gap) && f.t > 0.3 {
                // The board rolls back to them: a foot on it.
                r.s = 0
                f.loose = false
                r.u = ru + jsSign(gap != 0 ? gap : 1) * 0.45
                f.phase = "mount"
                f.t = 0
                f.from = f.pos
                f.fromYaw = f.yaw
            } else if !f.loose && f.phase == "stand" && f.t > 0.9 {
                let near = signOr(ru - r.u, 1)
                f.target = worldAt(r.u + near * 0.45, r.v, SKATE_TOP_Y)
                f.phase = "walkboard"
                f.after = "mount"
                f.t = 0
            }
        } else if f.phase == "mount" {
            if f.t >= 0.3 { finishMount(r) }
        }
    }

    /// Whose turn: the one who has waited longest drops in once the park is clear.
    private func stepSession(_ dt: Double) {
        clock += dt
        if !deep { return }
        if held || hurtRider() != nil {
            idleFor = 0
            return
        }
        if riders.contains(where: { !$0.away && busy($0) }) || taxiNear() || riders.contains(where: { $0.dodging }) {
            idleFor = 0
            return
        }
        idleFor += dt
        if idleFor < 0.7 { return }
        // `sort((a, b) => a.waitedSince - b.waitedSince)[0]`: the first of the least (a stable sort).
        var next: SkaterRider? = nil
        for q in riders where !q.away && q.mode == "foot" && q.foot!.phase == "wait" {
            if next == nil || q.waitedSince < next!.waitedSince { next = q }
        }
        if let next = next { next.go = true }
        idleFor = 0
    }

    // --- The push -------------------------------------------------------------------------------
    private func plant(_ r: SkaterRider, _ p: SkaterPush, _ nose: Double) {
        p.phase = "plant"
        p.plantU = r.u + PLANT_X * nose
        p.planted = nil
    }

    private func returnFoot(_ p: SkaterPush) {
        p.phase = "return"
        p.t = 0
        p.from = p.foot
        p.deck0 = p.deck
        p.w0 = p.w
    }

    private func stepPush(_ r: SkaterRider, _ h: Double, _ now: Double, _ heading: Double) {
        let park = self.park!
        let p = r.push!
        let floor = -DECK_TOP
        let nose = signOr(cos(r.psi), 1)
        let boardX = { (u: Double) in (u - r.u) * nose }
        if p.phase != "return" && heading > 0 && now > park.transU - 0.1 {
            r.E = p.E1
            if p.phase == "wait" { r.push = nil } else { returnFoot(p) }
            return
        }
        if p.phase == "wait" {
            if r.spin != nil || heading > 0 && !p.out { return }
            if travel(r) < 0 {
                r.E = p.E1
                r.push = nil
                return
            }
            let room = park.transU - r.u * jsSign(r.s) - 0.2
            let sweep = PLANT_X - PUSH_END_X
            let fits = { (n2: Int) -> Bool in
                var used = (2 * r.E).squareRoot() * PUSH_REACH + Double(n2) * sweep
                if n2 > 1 { for k in 1..<n2 { used += (2 * (r.E + Double(k) * (p.E1 - r.E) / Double(n2))).squareRoot() * PUSH_RECOVER } }
                return used <= room
            }
            var n = PUSH_MAX
            while n > 1 && !fits(n) { n -= 1 }
            p.n = n
            p.dE = (p.E1 - p.base) / Double(n)
            p.phase = "reach"
            p.t = 0
        }
        p.t += h
        if p.phase == "reach" {
            let k = min(1, p.t / PUSH_REACH)
            p.foot = T3Vec(PLANT_X, floor + FOOT_LIFT * hump(k), FOOT_Z)
            p.deck = 1 - ease(k)
            p.w = ease(k)
            if k >= 1 { plant(r, p, nose) }
        } else if p.phase == "plant" {
            let x = boardX(p.plantU)
            p.deck = 0
            p.w = 1
            let k = clamp((PLANT_X - x) / (PLANT_X - PUSH_END_X), 0, 1)
            r.E = p.base + p.dE * ease(k)
            if k >= 1 {
                p.base += p.dE
                p.kick += 1
                p.t = 0
                p.from = p.foot
                if p.kick < p.n { p.phase = "recover" } else {
                    r.E = p.E1
                    returnFoot(p)
                }
            }
        } else if p.phase == "recover" {
            let k = min(1, p.t / PUSH_RECOVER)
            let from = p.from!
            let e = ease(k)
            p.foot = T3Vec((PLANT_X - from.x) * e + from.x, (floor - from.y) * e + from.y, (FOOT_Z - from.z) * e + from.z)
            p.foot.y += FOOT_LIFT * hump(k)
            if k >= 1 { plant(r, p, nose) }
        } else if p.phase == "return" {
            let k = min(1, p.t / PUSH_RETURN)
            p.foot = p.from!
            p.foot.y += FOOT_LIFT * hump(k)
            p.deck = lerp(p.deck0, 1, ease(k))
            p.w = p.w0 * (1 - ease(k))
            if k >= 1 { r.push = nil }
        }
    }

    private func stepRide(_ r: SkaterRider, _ h: Double) {
        let park = self.park!
        let was = abs(r.u)
        let slope = surf(r, r.u).slope
        let a = atan(slope)
        let du = r.s * cos(a) * h
        r.u += du
        r.s -= G * sin(a) * h
        // Energy is the truth: the integrator only keeps the sign and the turnaround honest.
        let v2 = 2 * (r.E - G * surf(r, r.u).h)
        if abs(r.s) > 0.6 && v2 > 0 { r.s = jsSign(r.s) * v2.squareRoot() }
        let now = abs(r.u)
        let out = signOr(r.u, 1)
        let heading = jsSign(r.s) * out
        if let c = r.carve, now > park.transU || was > park.transU { c.done += abs(du) }
        if now < park.transU && was >= park.transU {
            r.dir = travel(r)
            pump(r)
            if let c = r.carve { r.v = c.to }
            r.carve = nil
        }
        if now >= park.transU && was < park.transU { planPass(r, outAndBack(r, r.end)) }
        if !r.midDone && heading < 0 {
            if r.lane.feature == "box" && (r.mid == "ollie" || r.mid == "kickflip" || r.mid == "shuv") && now <= BOX_TOP_HALF && was > BOX_TOP_HALF {
                let land = -out * min(park.transU - 0.25, BOX_TOP_HALF + BOX_KICK + 0.35)
                startHop(r, land, 0, "ride", r.mid!)
                r.midDone = true
                return
            }
            if r.lane.feature == "rail" && now <= RAIL_HALF + railRun() && was > RAIL_HALF + railRun() {
                let y1 = r.mid == "boardslide" ? RAIL_H + RAIL_R - DECK_UNDER : RAIL_H - AXLE_Y
                startHop(r, out * (RAIL_HALF - 0.15), y1, "grind", r.mid == "boardslide" ? "boardslide" : "pop")
                return
            }
        }
        if now < 0.05 { r.midDone = true }
        if r.push != nil { stepPush(r, h, now, heading) }
        if r.end == "kick" && heading > 0 && now > park.transU && r.spin == nil {
            let toApex = abs(r.s) / max(1, G * abs(sin(a)))
            if toApex < KICK_TIME * 0.45 {
                r.spin = SkaterSpin(from: r.psi, by: (rng.chance(0.5) ? 1.0 : -1.0) * Double.pi, T: KICK_TIME, lift: 0.45)
                r.end = nil
            }
        }
        if now >= park.lipU && heading > 0 {
            if r.end == "air" || r.end == "flip" || r.end == "air360" { startAir(r, r.end!) }
            else if r.end == "deck180" || r.end == "rest" || r.end == "handover" { startStall(r, r.end!) }
            else if r.end == "coping" { startCoping(r) }
            else { startStall(r, "rock") }
        }
    }

    /// The springs: where the board and the body are heading, and one step toward it.
    private func settle(_ r: SkaterRider, _ h: Double) {
        let park = self.park!
        let T = r.T
        let dir = travel(r)
        if r.s != 0 { r.dir = dir }
        var pitchTo = r.pitch.x
        var pitchW = 30.0
        var crouchTo = T.crouch
        var leanTo = 0.0
        var twistTo = 0.3 * dir
        var spreadTo = T.spread
        var tiltTo = 0.0
        var tiltLead = dir
        var grab = 0.0
        var tuck = 0.0
        let onFoot = r.mode == "foot"
        let resting = r.mode == "ride" || r.mode == "stall" || onFoot && r.foot!.board == "ground"
        if resting {
            let hullPitch = atan(restSlope(r, r.u, truckSpan(r)))
            if let last = r.lastHull {
                if abs(hullPitch - last) > TIP_STEP { r.pOff.x -= hullPitch - last }
            } else {
                r.pOff.x = r.pitch.x - hullPitch
                r.pOff.v = r.pitch.v
            }
            r.lastHull = hullPitch
            pitchTo = hullPitch
            let slope = surf(r, r.u).slope
            let a = atan(slope)
            let onTrans = abs(r.u) > park.transU && abs(r.u) < park.lipU
            let load = cos(a) + (onTrans ? r.s * r.s / (TRANS_R * G) : 0)
            crouchTo = T.crouch + T.load * clamp(load - 1, 0, 1.3) - T.unload * clamp(1 - load, 0, 1)
            let aFwd = -G * sin(a) * cos(r.psi)
            leanTo = clamp(-0.5 * aFwd / G, -0.3, 0.3)
            spreadTo = T.spread + 0.25 * clamp(load - 1, 0, 1)
            let manual = r.mid == "manual" || r.mid == "nosemanual"
            if r.mode == "ride" && r.lane.feature == "box" && manual && abs(r.u) < BOX_TOP_HALF + 0.25 {
                let nose = r.mid == "nosemanual"
                tiltTo = nose ? 0.22 : 0.28
                tiltLead = nose ? -dir : dir
                leanTo = (nose ? 0.24 : -0.2) * dir
                spreadTo = T.wide
                if deep { crouchTo = T.deep }
            }
            let popWindow = deep ? POP_WINDOW : 0.22
            let loadBy = deep ? POP_LOAD + r.style.pop : 0.3
            if r.mode == "ride" && !r.midDone && abs(r.s) > 0.1 && !manual {
                let at = r.lane.feature == "rail" ? RAIL_HALF + railRun() : BOX_TOP_HALF
                let toGo = (abs(r.u) - at) / abs(r.s)
                if toGo > 0 && toGo < popWindow && jsSign(r.s) * jsSign(r.u) < 0 && r.mid != "push" { crouchTo += loadBy }
            }
            if deep && r.mode == "ride" && (r.end == "air" || r.end == "flip" || r.end == "air360" || r.end == "coping")
                && onTrans && jsSign(r.s) * jsSign(r.u) > 0 {
                let toLip = (park.lipU - abs(r.u)) / max(0.5, abs(r.s))
                if toLip < 0.24 { crouchTo += 0.6 * loadBy }
            }
            if r.mode == "stall" {
                let st = r.stall!
                let holding = st.t > st.up && st.t < st.up + st.hold
                if (st.kind == "rest" || st.kind == "handover") && holding {
                    crouchTo = 0.03
                    spreadTo = 0.35
                    twistTo = 0.55 * sin(r.t * 0.9)
                    leanTo = 0.05 * sin(r.t * 1.3)
                } else if st.kind == "rock" && holding {
                    leanTo = 0.22 * st.side * jsSign(cos(r.psi))
                    crouchTo = T.deep
                } else if st.t >= st.up + st.hold {
                    crouchTo = T.deep
                    leanTo = -0.25 * st.side * jsSign(cos(r.psi))
                }
            }
        } else if r.mode == "air" {
            let air = r.air!
            let k = air.t / air.T
            let lipAngle = asin(TRANS_RUN / TRANS_R)
            pitchTo = air.side * lipAngle * (1 - AIR_FLATTEN * hump(k))
            pitchW = 14
            let up = hump(k)
            grab = air.kind == "air" ? pow(up, 0.6) : 0
            tuck = air.kind == "flip" ? hump(k / 0.7) : air.kind == "air360" ? 0.35 * up : 0
            crouchTo = 0.06
            spreadTo = air.kind == "air360" ? 0.6 : T.wide
            leanTo = 0
        } else if r.mode == "hop" {
            let hop = r.hop!
            let k = hop.t / hop.T
            pitchTo = k > 0.55 && hop.then == "ride" ? atan(surf(r, hop.u1).slope) : 0
            pitchW = 24
            tiltTo = k < 0.3 ? 0.5 : 0
            tiltLead = signOr(jsSign(hop.u1 - hop.u0) * jsSign(cos(r.psi)), 1)
            crouchTo = T.pop
            tuck = hop.trick == "kickflip" || hop.trick == "shuv" ? hump(k) : 0.35 * hump(k)
            spreadTo = T.wide
        } else if r.mode == "grind" {
            pitchTo = 0
            crouchTo = T.deep
            spreadTo = T.wide
            leanTo = 0.1 * sin(r.t * 9) + 0.06 * sin(r.t * 14.3)
            if r.mid == "50" || r.mid == "nosegrind" {
                let nose = r.mid == "nosegrind"
                tiltTo = 0.2
                tiltLead = nose ? -dir : dir
                leanTo += (nose ? 0.22 : -0.16) * dir
            }
        } else if r.mode == "coping" {
            let c = r.coping!
            let lipAngle = asin(TRANS_RUN / TRANS_R)
            pitchTo = c.phase == "off" ? c.side * lipAngle * ease(clamp(c.t / COPING_OFF, 0, 1)) : 0
            pitchW = 26
            crouchTo = T.deep * 0.9
            spreadTo = T.wide
            leanTo = 0.08 * sin(r.t * 8.3) + 0.05 * sin(r.t * 13.1)
            if c.phase != "grind" {
                let k = c.phase == "on" ? c.t / COPING_ON : c.t / COPING_OFF
                tiltTo = 0.3 * hump(k)
            }
        } else if onFoot {
            pitchTo = 0
            crouchTo = 0.05
        }
        var swingTo = -0.12 * r.lean.v + 0.1 * sin(r.t * 1.7)
        let pw = r.push != nil && r.mode == "ride" ? r.push!.w : 0
        if pw > 0 {
            crouchTo = lerp(crouchTo, PUSH_DROP, pw)
            leanTo = lerp(leanTo, 0.06 * dir, pw)
            twistTo = lerp(twistTo, 0.6 * dir, pw)
            spreadTo = lerp(spreadTo, 0.3, pw)
            swingTo += pw * 0.45 * (r.push!.phase == "plant" ? 1 : -1)
        }
        r.pushW = pw
        if let sp = r.spin {
            if sp.lead == 0 { sp.lead = dir }
            sp.t = min(sp.T, sp.t + h)
            let k = sp.t / sp.T
            r.psi = sp.from + sp.by * ease(k)
            tiltTo = sp.lift * hump(k)
            tiltLead = sp.lead
            leanTo = -0.25 * sp.lead
            if k >= 1 {
                r.psi = norm(sp.from + sp.by)
                r.spin = nil
            }
        }
        var yawTo = 0.0
        if let c = r.carve {
            let k = clamp(c.done / c.len, 0, 1)
            r.v = lerp(c.from, c.to, ease(k))
            if r.mode == "ride" && abs(r.s) > 0.3 {
                let dvdu = (c.to - c.from) * 6 * k * (1 - k) / c.len * jsSign(r.s)
                yawTo = clamp(atan(dvdu), -0.6, 0.6)
            }
        }
        // One end lifts at a time: the pivot only changes ends when the board is flat.
        if abs(r.tilt.x) < 0.01 && tiltTo != 0 { r.tiltLead = tiltLead }
        if tiltLead != r.tiltLead { tiltTo = 0 }
        if resting {
            spring(&r.pOff, 0, TIP_W, 1, h)
            r.pitch.x = pitchTo + r.pOff.x
            r.pitch.v = r.pOff.v
        } else {
            r.lastHull = nil
            spring(&r.pitch, pitchTo, pitchW, 0.9, h)
        }
        spring(&r.yaw, yawTo, 8, 1, h)
        spring(&r.tilt, tiltTo, 22, 0.7, h)
        spring(&r.crouch, crouchTo, 13, 0.5, h)
        spring(&r.lean, leanTo, 9, 0.45, h)
        spring(&r.twist, twistTo, 6, 0.8, h)
        spring(&r.spread, spreadTo, 7, 0.6, h)
        spring(&r.swing, swingTo, 10, 0.5, h)
        if r.tilt.x < 0 {
            r.tilt.x = 0
            r.tilt.v = max(0, r.tilt.v)
        }
        r.grab = grab
        r.tuck = tuck
    }

    private func step(_ r: SkaterRider, _ h: Double) {
        r.t += h
        if r.mode == "ride" { stepRide(r, h) }
        else if r.mode == "air" { stepAir(r, h) }
        else if r.mode == "stall" { stepStall(r, h) }
        else if r.mode == "hop" { stepHop(r, h) }
        else if r.mode == "grind" { stepGrind(r, h) }
        else if r.mode == "coping" { stepCoping(r, h) }
        else if r.mode == "foot" { stepFoot(r, h) }
        settle(r, h)
    }

    private func pose(_ r: SkaterRider, _ dt: Double) {
        if r.mode == "foot" {
            poseFoot(r)
            return
        }
        let park = self.park!
        let holder = r.holder, person = r.person, stance = r.stance
        let T = r.T
        orient(r, r.pitch.x, r.psi + r.yaw.x + r.slide)
        var y: Double
        if r.mode == "air" {
            let air = r.air!
            y = air.y0 + air.vy * air.t - 0.5 * G * air.t * air.t
        } else if r.mode == "hop" {
            y = hopY(r.hop!)
        } else if r.mode == "grind" {
            y = r.grind!
        } else if r.mode == "coping" {
            y = r.coping!.y
        } else {
            y = restingY(r)
        }
        let at = park.toWorld(r.u, r.v)
        holder.position = T3Vec(at.x, SKATE_TOP_Y + y, at.z)
        stance.position.y = DECK_TOP + (r.mode == "hop" ? r.sep : 0)
        r.tiltPivot.position.x = -r.tiltLead * TRUCK
        r.tiltInner.position.x = r.tiltLead * TRUCK
        r.tiltPivot.rotation.z = r.tilt.x * r.tiltLead
        r.boardPivot.rotation = T3Vec(r.flip, r.shuv, 0)
        let sink = clamp(r.crouch.x, 0, 0.75)
        person.ride(PersonRide(
            drop: sink,
            lean: clamp(r.lean.x, -0.4, 0.4),
            bow: T.bow + 0.12 * clamp(sink, 0, 0.6) * (1 - r.pushW),
            // Folding at the waist with the knees; pushing, the back stays tall over the front knee.
            hinge: lerp(T.hinge * clamp(sink / 0.3, 0, 1.2), 0.12, r.pushW),
            elbow: T.elbow + 0.4 * T.hinge * clamp(sink, 0, 0.6),
            twist: clamp(r.twist.x, -0.7, 0.7),
            swing: clamp(r.swing.x, -0.6, 0.6),
            spread: clamp(r.spread.x, 0.2, 1.5),
            grab: r.grab,
            tuck: r.tuck,
            waist: !stiff))
        if let p = r.push, r.mode == "ride", p.deck < 1 {
            if p.phase == "plant" {
                // The planted foot stays where it met the ground while the board rolls on under it.
                holder.updateMatrixWorld()
                if p.planted == nil {
                    var planted = stance.localToWorld(p.foot)
                    planted.y = SKATE_TOP_Y
                    p.planted = planted
                }
                p.foot = stance.worldToLocal(p.planted!)
            }
            var deckFoot = person.footAt()
            let alpha = 1 - p.deck
            deckFoot = T3Vec(deckFoot.x + (p.foot.x - deckFoot.x) * alpha,
                             deckFoot.y + (p.foot.y - deckFoot.y) * alpha,
                             deckFoot.z + (p.foot.z - deckFoot.z) * alpha)
            person.plantFoot(deckFoot)
        }
        if sparks != nil && !warming { throwSparks(r, dt) }
    }

    /// A grind throws sparks off the trucks that are on the steel.
    private func throwSparks(_ r: SkaterRider, _ dt: Double) {
        let park = self.park!
        var along: Double
        var trucks: [Double]
        var floorY = SKATE_TOP_Y
        var contact: T3Vec
        if r.mode == "grind" && r.mid != "boardslide" {
            along = signOr(r.s, 1)
            let dir = travel(r)
            trucks = r.mid == "50" ? [-dir] : r.mid == "nosegrind" ? [dir] : [-1, 1]
            contact = T3Vec(park.U.x * along, 0, park.U.z * along)
        } else if r.mode == "coping" && r.coping!.phase == "grind" {
            along = signOr(r.coping!.to - r.coping!.from, 1)
            trucks = [-1, 1]
            floorY = deckY
            contact = T3Vec(park.V.x * along, 0, park.V.z * along)
        } else {
            r.sparkIn = 0
            return
        }
        r.sparkIn -= dt
        if r.sparkIn > 0 { return }
        r.sparkIn = rng.range(SPARK_EVERY[0], SPARK_EVERY[1])
        let yaw = atan2(-contact.z, contact.x)
        r.holder.updateMatrixWorld()
        for t in trucks {
            let P = r.board.localToWorld(T3Vec(t * TRUCK, AXLE_Y - 0.06, 0))
            sparks?(SkaterSpark(x: P.x, y: P.y, z: P.z, yaw: yaw, count: 1, speed: 0, reach: SPARK_REACH, lift: SPARK_LIFT, floor: floorY))
        }
    }

    private func poseBoardGround(_ r: SkaterRider) {
        orient(r, r.pitch.x, r.psi)
        let at = park!.toWorld(r.u, r.v)
        r.holder.position = T3Vec(at.x, SKATE_TOP_Y + restingY(r), at.z)
        r.tiltPivot.rotation.z = 0
        r.boardPivot.rotation = T3Vec(0, 0, 0)
    }

    /// The board in the hand: under the arm walking, stood on its tail waiting.
    private func boardCarry(_ r: SkaterRider, _ lift: Double) -> (pos: T3Vec, quat: T3Quat) {
        let f = r.foot!
        let side = f.side != 0 ? f.side : 1
        r.bodyRoot.updateMatrixWorld()
        let out = f.phase == "wait" || f.phase == "stepon" ? BOARD_STAND_X
            : f.phase == "turn" ? lerp(BOARD_CARRY_X, BOARD_STAND_X, ease(clamp(f.t / 0.4, 0, 1)))
            : BOARD_CARRY_X
        let pos = t3Apply(T3Vec(side * out, 0.99 + lift, BOARD_STAND_Z), r.bodyRoot.matrixWorld)
        let quat = r.bodyRoot.quaternion * carryQuat[side > 0 ? 0 : 1]
        return (pos, quat)
    }

    private func poseFoot(_ r: SkaterRider) {
        let f = r.foot!
        let person = r.person, bodyRoot = r.bodyRoot, holder = r.holder
        let T = r.T
        let Yaxis = T3Vec(0, 1, 0)
        var hop = 0.0
        var pos = f.pos
        if f.phase == "stepoff" {
            let k = clamp(f.t / 0.32, 0, 1)
            pos = t3Lerp(f.from!, f.to!, ease(k))
            hop = 0.35 * hump(k)
        }
        let toBoard = f.phase == "stepon" || f.phase == "mount"
        if !toBoard {
            bodyRoot.position = pos
            bodyRoot.position.y += hop
            bodyRoot.quaternion = T3Quat(axis: Yaxis, angle: f.yaw + f.look)
        }
        if f.board == "ground" || f.phase == "stepon" && f.t >= 0.28 {
            poseBoardGround(r)
            if f.fallY != 0 { holder.position.y = max(holder.position.y, SKATE_TOP_Y + f.fallY * (1 - (f.t / 0.3) * (f.t / 0.3))) }
        } else if f.board == "carry" {
            let lift = f.phase == "wait" ? 0 : f.phase == "turn" ? 0.18 * (1 - ease(clamp(f.t / 0.4, 0, 1))) : 0.18
            let c = boardCarry(r, lift)
            holder.position = c.pos
            holder.quaternion = c.quat
            r.tiltPivot.rotation.z = 0
            r.boardPivot.rotation = T3Vec(0, 0, 0)
        } else {
            // Between the hand and the ground: picked up stepping off, put down stepping on.
            let T0 = f.phase == "stepon" ? 0.28 : 0.32
            let k = ease(clamp(f.t / T0, 0, 1))
            let lift = f.phase == "stepon" ? 0 : 0.18
            let c = boardCarry(r, lift)
            poseBoardGround(r)
            let gPos = holder.position
            let gQuat = holder.quaternion
            let w = f.phase == "stepon" ? 1 - k : k
            holder.position = t3Lerp(gPos, c.pos, w)
            holder.position.y += 0.25 * hump(k)
            holder.quaternion = gQuat.slerp(c.quat, w)
        }
        if toBoard {
            let T1 = f.phase == "stepon" ? 0.28 : 0
            let k = ease(clamp((f.t - T1) / (f.phase == "stepon" ? 0.32 : 0.3), 0, 1))
            holder.updateMatrixWorld()
            let tmpPos = r.stance.getWorldPosition()
            let tmpQuat = r.stance.getWorldQuaternion()
            bodyRoot.position = t3Lerp(f.from!, tmpPos, k)
            bodyRoot.position.y += 0.35 * hump(k)
            let bodyQuat = T3Quat(axis: Yaxis, angle: f.phase == "mount" ? f.fromYaw : f.yaw)
            bodyRoot.quaternion = bodyQuat.slerp(tmpQuat, k)
        }
        person.rest()
        if HURT.contains(f.phase) { poseHurt(r); return }
        if f.phase == "wait" || f.phase == "turn" || f.phase == "stepon" && f.t < 0.28 {
            if f.phase == "wait" {
                // Watching whoever is riding, or down.
                var want = 0.0
                let hurt = hurtRider()
                if let up = hurt ?? riders.first(where: { $0.mode != "foot" }) {
                    let p = (hurt != nil ? up.bodyRoot : up.holder).getWorldPosition()
                    var d = norm(atan2(p.x - f.pos.x, p.z - f.pos.z) - f.faceYaw)
                    if d > Double.pi { d -= TAU }
                    want = clamp(d, -0.9, 0.9) * 0.7
                }
                f.look = lerp(f.look, want, 0.08)
            }
            // Waving for help.
            let flag = f.phase == "wait" && riders.contains { !$0.away && $0.mode == "foot" && ["roll", "hurt"].contains($0.foot!.phase) }
            let cheer = flag ? 0.78 + 0.22 * sin(clock * 9) : r.cheer > 0 ? hump(1 - r.cheer / CHEER_TIME) : 0
            person.stand(r.t + clock, PersonStand(phase: r.style.phase, hold: 1, side: f.side, cheer: cheer))
        } else if f.phase == "stepoff" {
            person.stand(clock, PersonStand(phase: r.style.phase, hold: clamp(f.t / 0.32, 0, 1), side: f.side))
        } else if f.phase == "walk" || f.phase == "walkboard" {
            let bob = person.walk(f.cadence, f.phase == "walk" ? 1 : 0, f.side)
            bodyRoot.position.y += bob
        } else if f.phase == "runout" {
            let bob = person.run(f.cadence)
            bodyRoot.position.y += bob * clamp(f.run / 2, 0.3, 1)
        } else if f.phase == "stand" {
            let hands = f.t < 1.1 ? hump(clamp(f.t / 1.1, 0, 1)) : 0
            person.stand(clock, PersonStand(phase: r.style.phase, hands: hands))
        } else {
            person.ride(PersonRide(drop: T.crouch, bow: T.bow, hinge: T.hinge, elbow: T.elbow, spread: T.spread))
        }
    }

    // --- The taxi -------------------------------------------------------------------------------
    private let TAXI_NEAR = 4.0
    private func taxiNear() -> Bool {
        guard let w = watch, w.live else { return false }
        return onSkatepark(park!, w.x, w.z, TAXI_NEAR)
    }

    /// Can the taxi get at this rider: on the flat, at ground level.
    private func reachable(_ r: SkaterRider) -> Bool {
        if ramps { return true }
        if r.mode == "foot" { return abs(r.foot!.pos.y - SKATE_TOP_Y) < 0.15 }
        return abs(r.u) < park!.transU + 0.9 && (r.mode == "ride" || r.mode == "hop" || r.mode == "grind")
    }

    private func riderAt(_ r: SkaterRider) -> (x: Double, z: Double, yaw: Double) {
        if r.mode == "foot" { return (r.bodyRoot.position.x, r.bodyRoot.position.z, r.foot!.yaw) }
        return (r.holder.position.x, r.holder.position.z, 0)
    }

    private func leaveBoard(_ r: SkaterRider) {
        if r.mode != "foot" {
            let s0 = r.s
            let d0 = jsSign(s0)
            startBail(r, (d0 == 0 || d0.isNaN) ? (r.dir != 0 ? r.dir : 1) : d0)
            r.s = s0
            r.dodgeFrom = nil
            return
        }
        let f = r.foot!
        r.dodgeFrom = SkaterDodgeFrom(phase: f.phase, pos: f.pos, target: f.target, after: f.after)
    }

    private func resume(_ r: SkaterRider, _ p: (x: Double, z: Double, yaw: Double)) {
        let f = r.foot!
        let was = r.dodgeFrom
        r.dodgeFrom = nil
        if let was, HURT.contains(was.phase) {
            // Out of the taxi's way on a bad leg, and straight back down.
            f.phase = "hurt"; f.t = 0; f.yaw = p.yaw; f.look = 0; f.board = "ground"; f.fallV = nil; f.fallY = 0
            f.pos = T3Vec(p.x, SKATE_TOP_Y, p.z)
            return
        }
        guard let was = was, !["runout", "stand", "mount", "walkboard"].contains(was.phase) else {
            f.pos = T3Vec(p.x, SKATE_TOP_Y, p.z)
            f.phase = "stand"
            f.t = 0.9
            f.run = 0
            f.yaw = p.yaw
            f.look = 0
            f.board = "ground"
            return
        }
        // Was waiting (or on the way to wait): walk back to the spot, board in hand.
        f.pos = T3Vec(p.x, was.pos.y, p.z)
        f.target = was.phase == "walk" && was.target != nil ? was.target : was.pos
        f.after = was.phase == "walk" ? was.after : "turn"
        f.phase = "walk"
        f.t = 0
        f.board = "carry"
        f.yaw = p.yaw
        f.yaw0 = p.yaw
        r.go = false
    }

    /// Ground a rider may run to: round the park, and on its flat between the ramps.
    private func freeSpot(_ x: Double, _ z: Double) -> Bool {
        let park = self.park!
        if !onSkatepark(park, x, z, 3) { return false }
        if !onSkatepark(park, x, z, 0) { return true }
        let u = uOf(x, z)
        return abs(u) < solidsU - 0.3
    }

    /// main.js L9425: after `scatterWatch.update`, the hoopers and the boom box.
    func update(_ dt: Double) {
        guard let park = park else { return }
        for r in riders {
            guard let dodge = r.dodge, let watch = watch, !r.away else { r.dodging = false; continue }
            let at = riderAt(r)
            r.dodging = dodge.update(dt, at.x, at.z, at.yaw, watch, DodgeEnv(
                free: { [unowned self] x, z in self.freeSpot(x, z) },
                reachable: { [unowned self, unowned r] in self.reachable(r) }))
        }
        let steps = min(32, Int((dt / (1.0 / 240)).rounded(.up)))
        let h = dt / Double(max(1, steps))
        for _ in 0..<max(0, steps) {
            for r in riders where !r.away {
                if !r.dodging { step(r, h) }
                else if r.mode == "foot" && r.foot!.loose { stepLoose(r, h) }
            }
        }
        stepSession(dt)
        for r in riders where !r.away {
            if !r.dodging { pose(r, dt); continue }
            let p = r.dodge!.position()
            r.dodge!.apply(r.bodyRoot, onSkatepark(park, p.x, p.z) ? SKATE_TOP_Y : SKATE_TOP_Y - 0.05)
            if r.mode == "foot" && r.foot!.board == "ground" { poseBoardGround(r) }
        }
    }

    /// Binds the rig to the kit's `skaters` node. A rider's `skater-body-N` is bound wherever the
    /// kit has it (under its board's `stance`, or under `skaters`).
    @discardableResult
    func bind(_ rig: T3Rig) -> [String] {
        guard park != nil else { return [] }
        guard let root = rig.kit.node("skaters") else { return ["skaters"] }
        var missing = rig.bind(group, to: root).filter { !$0.hasPrefix("skater-body-") }
        for r in riders where r.bodyRoot.node == nil {
            missing += rig.bind(r.bodyRoot, named: r.bodyRoot.name, under: root)
        }
        // The casts (`bringBack`): one box, drawn on a bag's node, which wears what a figure does.
        if let bag = rig.kit.node("luggage-\(LUGGAGE_KINDS[0])") {
            casts = rig.kit.all(bag.name).filter { $0.geometryKey == Skaters.CAST_KEY }
            while casts.count < riders.count {
                let n = rig.kit.cloneToTop(bag)
                n.geometryKey = Skaters.CAST_KEY
                casts.append(n)
            }
            for n in casts { n.visible = false }
        }
        return missing
    }

    // --- The cast -------------------------------------------------------------------------------
    static let CAST_KEY = "skater-cast"
    private var casts: [KitNode] = []
    var castShown: Bool { riders.contains { $0.cast && T3Rig.seen($0.person.rig) } }
    /// Round the left forearm of whoever has been to the hospital. After the rig's `write()`.
    func poseCasts() {
        for (r, n) in zip(riders, casts) {
            n.visible = r.cast && T3Rig.seen(r.person.rig)
            if !n.visible { continue }
            let d = r.person.jointWorld(r.person.foreL).decompose()
            n.setPosition(d.position.x, d.position.y, d.position.z)
            n.quaternion = simd_quatf(ix: Float(d.quaternion.x), iy: Float(d.quaternion.y), iz: Float(d.quaternion.z), r: Float(d.quaternion.w))
            n.scale = SIMD3(Float(d.scale.x), Float(d.scale.y), Float(d.scale.z))
        }
    }
    /// PALETTE.castWhite, 0.36 by 0.5 by 0.36, a little down the forearm.
    static let castGeometry: DynamicGeometry = {
        var g = DynamicGeometry()
        let paint = personColor("#F4F2EC"), half = SIMD3<Float>(0.18, 0.25, 0.18)
        for axis in 0..<3 {
            for s: Float in [-1, 1] {
                let base = UInt32(g.positions.count / 3)
                for (a, b) in [(-1, -1), (1, -1), (1, 1), (-1, 1)] as [(Float, Float)] {
                    var p = SIMD3<Float>.zero, n = SIMD3<Float>.zero
                    n[axis] = s; p[axis] = s; p[(axis + 1) % 3] = a * s; p[(axis + 2) % 3] = b
                    p *= half
                    g.positions += [p.x, p.y - 0.24, p.z]
                    g.normals += [n.x, n.y, n.z]
                    g.colors += [Float(paint.x), Float(paint.y), Float(paint.z)]
                }
                g.indices += [base, base + 1, base + 2, base, base + 2, base + 3]
            }
        }
        return g
    }()
}
