import Foundation

// game/rink.js: the skaters on the frozen pond. Snow Day only (Story's Sunday; main.js L1282,
// `rink = createRink(scene, makeRng(runSeed + 353), frozenPond, { watch: scatterWatch })`).
//
// The lanes, each skater's lap, the figure's pose (`person.iceSkate(phase, lean)`) and the scatter
// from the taxi (`createDodger`, game/scatter.js: while a dodge is running the lap is skipped for
// that skater and the dodger poses them) are all here, in the web's order. Traced twice: the laps
// alone by tools/weathertrace.mjs (no watch), and the scatter by tools/peopletrace.mjs.
//
// The figures are drawn from the kit: each skater is a clone of `rink-specimen-<coat>-<hair>`
// (tools/kit.mjs) under the kit's `rink-skaters` group, since the web bakes the coat and the hair
// into the torso's vertex colours (`bind`). A girl is `rink-girl-<coat>-<hair>-<hairdo>-<muffs>`.
//
// Two rinks, as on the web: free skating (the default since 2026-12-22, `createFreeRink`: three or
// four skaters going where they like, the first two girls, the first a show-off doing spirals,
// jumps and spins) and the lanes (`classic: true`, `?skating=classic`, `createLaneRink`).

/// One skater per this much ice, clamped to COUNT.
private let AREA_PER = 12.0
private let COUNT = (4, 6)
/// Cruising speed, units a second.
private let SKATE_SPEED = (1.5, 2.6)   // `SPEED` on the web; the sim owns that name here
/// Strides per unit travelled: `phase` advances by this times pi.
private let STRIDE = 1.15
/// The outermost lane stands this far in from the ice's edge; the lanes are LANE_GAP apart.
private let LANE_IN = 0.75
private let LANE_GAP = 1.1
/// The tightest end a lane may have.
private let MIN_TURN = 0.9
private let LEAN_GAIN = 0.07
private let LEAN_MAX = 0.4
/// Ease behind whoever is ahead on the lane inside this gap.
private let FOLLOW = 2.2
private let KIDS = 0.3
let RINK_KID_SCALE = 0.72
/// `PALETTE[COATS[i % 5]]`, `PALETTE.skaterTrousers`, and the hair a skater draws.
let RINK_COATS: [UInt32] = [0xB8323A, 0x2F5F8F, 0x3C7A4E, 0xD49A2A, 0x6A4C8C]
let RINK_TROUSERS: UInt32 = 0x2C2F38
let RINK_HAIR: [UInt32] = [0x2E2520, 0x6B4A33, 0xB8863B, 0x1C1A1A, 0x8C5A3C]

/// A lane: a rounded rectangle, half extents and corner radius.
struct RinkLane: Equatable { var hx: Double; var hz: Double; var r: Double }
struct RinkPoint { var x: Double; var z: Double; var dx: Double; var dz: Double; var k: Double }

/// A point `s` along a lane, anticlockwise from the middle of the +x side: position (pond-relative),
/// heading, curvature.
func lanePoint(_ lane: RinkLane, _ s: Double) -> RinkPoint {
    let hx = lane.hx, hz = lane.hz, r = lane.r
    let sx = 2 * (hz - r)
    let sz = 2 * (hx - r)
    let arc = (Double.pi / 2) * r
    let legs = [sx / 2, arc, sz, arc, sx, arc, sz, arc, sx / 2]
    let P = 2 * sx + 2 * sz + 4 * arc
    var u = (s.truncatingRemainder(dividingBy: P) + P).truncatingRemainder(dividingBy: P)
    let centres = [(hx - r, hz - r), (-(hx - r), hz - r), (-(hx - r), -(hz - r)), (hx - r, -(hz - r))]
    var leg = 0
    while leg < legs.count - 1 && u > legs[leg] { u -= legs[leg]; leg += 1 }
    switch leg {
    case 0: return RinkPoint(x: hx, z: u, dx: 0, dz: 1, k: 0)
    case 2: return RinkPoint(x: hx - r - u, z: hz, dx: -1, dz: 0, k: 0)
    case 4: return RinkPoint(x: -hx, z: hz - r - u, dx: 0, dz: -1, k: 0)
    case 6: return RinkPoint(x: -(hx - r) + u, z: -hz, dx: 1, dz: 0, k: 0)
    case 8: return RinkPoint(x: hx, z: -(hz - r) + u, dx: 0, dz: 1, k: 0)
    default:
        let c = centres[(leg - 1) / 2]
        let a = Double((leg - 1) / 2) * (Double.pi / 2) + u / r
        return RinkPoint(x: c.0 + cos(a) * r, z: c.1 + sin(a) * r, dx: -sin(a), dz: cos(a), k: 1 / r)
    }
}
func laneLength(_ lane: RinkLane) -> Double { 4 * (lane.hx - lane.r) + 4 * (lane.hz - lane.r) + 2 * Double.pi * lane.r }

// --- Skating freely (game/rink.js `createFreeRink`) ---
private let FREE_COUNT = (3, 4)
private let FREE_AREA_PER = 16.0
private let AIM_IN = 1.0
private let HOLD_IN = 0.55
private let LOOK = 1.3
private let TURN_R = 0.9
private let TURN_MIN = 1.4
private let STEER = 2.2
private let AVOID = 2.0
private let MEET_T = 2.0
private let DODGE = 10.0
private let APART = 0.95
private let MARK_NEAR = 1.2
private let MARK_TIME = 7.0
private let CROSS = 0.2
private let GIRLS = 0.3
/// `MUFFS`: `PALETTE.earmuffWhite`, `PALETTE.earmuffPink`.
let RINK_MUFFS: [UInt32] = [0xF3EFE8, 0xEE86AE]
let RINK_TIGHTS: UInt32 = 0xD9C7BC
/// `hairdo`: index 0 "long", 1 "ponytail".
let RINK_HAIRDOS = ["long", "ponytail"]
private let TRICK_GAP = (3.0, 6.0)
private let TRICKS = ["spiral", "jump", "spin"]
private let SPIRAL_TIME = 2.0
private let JUMP_AIR = 0.6
private let JUMP_HIGH = 0.75
private let JUMP_TURNS = 1.5
private let LAND_TIME = 1.0
private let SPIN_STOP = 0.7
private let SHOW_SPIN_TIME = 2.6   // SPIN_TIME on the web, which is the 180 spin's name here (TrafficMoves.swift)
private let SPIN_OUT = 0.5
private let SPIN_RATE = (1.0, 2.6)
private let TRICK_ROOM = 1.8

private func angleTo(_ a: Double, _ b: Double) -> Double { atan2(sin(b - a), cos(b - a)) }
private func smoothK(_ k: Double) -> Double { k * k * (3 - 2 * k) }

/// `clampIn`: back inside a rounded rectangle about the origin if outside it.
private func clampIn(_ x: Double, _ z: Double, _ hx: Double, _ hz: Double, _ rc: Double) -> (x: Double, z: Double) {
    let cx = hx - rc, cz = hz - rc
    let qx = abs(x) - cx, qz = abs(z) - cz
    if qx > 0 && qz > 0 {
        let d = hypot(qx, qz)
        if d > rc { return (jsSign(x) * (cx + (qx * rc) / d), jsSign(z) * (cz + (qz * rc) / d)) }
        return (x, z)
    }
    return (max(-hx, min(hx, x)), max(-hz, min(hz, z)))
}

final class Rink {
    final class Skater {
        let kid: Bool
        let coat: UInt32, coatIndex: Int
        let hair: UInt32, hairIndex: Int
        /// The lane (classic), or -1 skating freely.
        let lane: Int
        var s: Double
        var speed: Double
        let pace: Double
        var phase: Double
        var lean = 0.0
        // Skating freely: a girl's look, where she is on the ice (pond-relative), and the show-off's move.
        var girl = false, showOff = false
        var hairdo = 0, muffs = 0
        var px = 0.0, pz = 0.0, heading = 0.0, turn = 0.0, lift = 0.0
        var mark: (x: Double, z: Double) = (0, 0)
        var markFor = 0.0
        var trick: String? = nil
        var trickT = 0.0, nextTrick = 0.0, spinYaw = 0.0
        var nextKind = 0
        /// The web's `holder` (a kid's scaled by RINK_KID_SCALE) and the figure in it.
        let holder = T3Object()
        let person: Person
        /// `createDodger({ person })`, and where they skate back to: nil without a watch.
        var dodge: Dodger?
        /// `tone` is who they are under the coat (the web's `tone: i`); a girl has her `hairdo`, tights, a
        /// skirt and `muffs`.
        init(kid: Bool, coatIndex: Int, hairIndex: Int, tone: Int, girl: (hairdo: Int, muffs: Int)? = nil,
             lane: Int, s: Double, speed: Double, phase: Double) {
            func hex(_ v: UInt32) -> String { "#" + String(format: "%06X", v) }
            person = Person(look: standardLook(body: hex(RINK_COATS[coatIndex]), legs: hex(girl != nil ? RINK_TIGHTS : RINK_TROUSERS),
                                               hair: hex(RINK_HAIR[hairIndex]), hairdo: girl.map { RINK_HAIRDOS[$0.hairdo] }, skirt: girl != nil,
                                               earmuffs: girl.map { hex(RINK_MUFFS[$0.muffs]) }, tone: tone))
            if let girl { self.girl = true; hairdo = girl.hairdo; muffs = girl.muffs }
            self.kid = kid; self.coatIndex = coatIndex; self.hairIndex = hairIndex
            coat = RINK_COATS[coatIndex]; hair = RINK_HAIR[hairIndex]
            self.lane = lane; self.s = s; self.speed = speed; pace = speed; self.phase = phase
            holder.add(person.group)
            if kid { holder.setScalar(RINK_KID_SCALE) }
        }
        var x: Double { holder.position.x }
        var y: Double { holder.position.y }
        var z: Double { holder.position.z }
        var yaw: Double { holder.rotation.y }
    }
    /// `group` (`rink-skaters`), with each skater's holder in it.
    let group = T3Object("rink-skaters")
    private(set) var skaters: [Skater] = []
    private(set) var lanes: [RinkLane] = []
    private let pondX: Double, pondZ: Double, waterY: Double
    private let ice: (hx: Double, hz: Double, rc: Double)
    private let watch: TaxiWatch?
    /// Skating freely (the default), or the lanes (`?skating=classic`).
    let free: Bool
    private let rng: Rng
    private var hold = (hx: 0.0, hz: 0.0, rc: 0.0)
    private var aim = (hx: 0.0, hz: 0.0)

    /// `ice` is `rinkSurface(pond)` (city/pond.js L409), `pond` the rink-shaped pond's centre,
    /// `waterY` `POND_WATER_Y`. `rng` is `makeRng(runSeed + 353)`. `watch` is the taxi as
    /// game/scatter.js sees it; nil (`?scatter=classic`) and the taxi drives through them.
    init(rng: Rng, pondX: Double, pondZ: Double, ice: (hx: Double, hz: Double, rc: Double), waterY: Double,
         watch: TaxiWatch? = nil, classic: Bool = false) {
        self.pondX = pondX; self.pondZ = pondZ; self.waterY = waterY
        self.ice = ice; self.watch = watch
        self.free = !classic
        self.rng = rng
        if free { initFree(); return }
        let area = 4 * ice.hx * ice.hz
        let count = max(COUNT.0, min(COUNT.1, Int(jsRound(area / AREA_PER))))
        let deepest = min(ice.hx, ice.hz) - MIN_TURN - 0.1
        var d = LANE_IN
        while d <= deepest {
            let hx = ice.hx - d, hz = ice.hz - d
            lanes.append(RinkLane(hx: hx, hz: hz, r: min(max(ice.rc - d, MIN_TURN), hx, hz)))
            d += LANE_GAP
        }
        if lanes.isEmpty { return }
        for i in 0..<count {
            let kid = rng.chance(KIDS)
            let hair = rng.pick(Array(RINK_HAIR.indices))   // `rng.pick(HAIR)`, kept as its index
            let lane = i % lanes.count
            // Spread round the lane with a little slack, so nobody starts inside a neighbour.
            let onLane = Int((Double(count - i % lanes.count) / Double(lanes.count)).rounded(.up))
            let slot = i / lanes.count
            let speed = rng.range(SKATE_SPEED.0, SKATE_SPEED.1) * (kid ? 0.8 : 1)
            let s = laneLength(lanes[lane]) * ((Double(slot) + rng.range(0.1, 0.4)) / Double(max(1, onLane)))
            let phase = rng.range(0, Double.pi * 2)
            let sk = Skater(kid: kid, coatIndex: i % RINK_COATS.count, hairIndex: hair, tone: i, lane: lane, s: s, speed: speed, phase: phase)
            group.add(sk.holder)
            skaters.append(sk)
        }
        // Out of the taxi's way: the skater's place on the lane is held while they are off it, and
        // is where they go back to.
        if watch != nil { for sk in skaters { sk.dodge = Dodger(person: sk.person) } }
        update(0)
    }

    /// Where a skater's place on the lane is (`sk.home`); skating freely, where they were.
    private func home(_ sk: Skater) -> (x: Double, z: Double) {
        if free { return (pondX + sk.px, pondZ + sk.pz) }
        let p = lanePoint(lanes[sk.lane], sk.s)
        return (pondX + p.x, pondZ + p.z)
    }

    /// On the ice, a skate's length in from the boards.
    private func onIce(_ x: Double, _ z: Double) -> Bool {
        abs(x - pondX) < ice.hx - 0.3 && abs(z - pondZ) < ice.hz - 0.3
    }

    func update(_ dt: Double) {
        if free { updateFree(dt); return }
        for i in skaters.indices {
            let sk = skaters[i]
            if let dodge = sk.dodge, let watch {
                let at = home(sk)
                let env = DodgeEnv(free: { [unowned self] x, z in self.onIce(x, z) }, home: { [unowned self, unowned sk] in self.home(sk) })
                if dodge.update(dt, at.x, at.z, sk.holder.rotation.y, watch, env) {
                    let p = dodge.position()
                    dodge.apply(sk.holder, onIce(p.x, p.z) ? waterY : KERB_H + 0.01)
                    continue
                }
            }
            // Catching someone on the same lane: ease to their pace rather than skate through them.
            let L = laneLength(lanes[sk.lane])
            var ahead: Int? = nil
            var gap = Double.infinity
            for o in skaters.indices where o != i && skaters[o].lane == skaters[i].lane {
                let d = ((skaters[o].s - skaters[i].s).truncatingRemainder(dividingBy: L) + L).truncatingRemainder(dividingBy: L)
                if d < gap { gap = d; ahead = o }
            }
            let want = ahead != nil && gap < FOLLOW ? min(sk.pace, skaters[ahead!].speed * (gap / FOLLOW)) : sk.pace
            sk.speed += (want - sk.speed) * min(1, dt * 2)
            sk.s += sk.speed * dt
            sk.phase += sk.speed * dt * STRIDE * Double.pi
            let p = lanePoint(lanes[sk.lane], sk.s)
            let tilt = min(LEAN_MAX, LEAN_GAIN * sk.speed * sk.speed * p.k * 4)
            sk.lean += (tilt - sk.lean) * min(1, dt * 4)
            sk.holder.position = T3Vec(pondX + p.x, waterY, pondZ + p.z)
            sk.holder.rotation = T3Vec(0, atan2(p.dx, p.dz), 0)
            // Every lane runs anticlockwise in plan, so the inside of every turn is the skater's left.
            sk.person.iceSkate(sk.phase, -sk.lean)
        }
    }

    /// Binds the rig to the kit's `rink-skaters` group. A tree that already has a holder for every
    /// skater (the trace's, or this app's after a Snow Day was built once) is bound in order; an
    /// empty one is filled with clones of the specimens in each skater's coat and hair.
    @discardableResult
    func bind(_ rig: T3Rig) -> [String] {
        guard let root = rig.kit.node("rink-skaters") else { return ["rink-skaters"] }
        rig.register(group, to: root)
        var holders = rig.kit.children(of: root)
        if holders.count < skaters.count {
            guard let specimens = rig.kit.node("rink-specimens") else { return ["rink-specimens"] }
            for sk in skaters.dropFirst(holders.count) {
                let name = sk.girl ? "rink-girl-\(sk.coatIndex)-\(sk.hairIndex)-\(sk.hairdo)-\(sk.muffs)"
                    : "rink-specimen-\(sk.coatIndex)-\(sk.hairIndex)"
                guard let spec = rig.kit.node(name, under: specimens) else { return [name] }
                holders.append(rig.kit.clone(spec, under: root))
            }
        }
        var missing: [String] = []
        for (sk, node) in zip(skaters, holders) { missing += rig.bind(sk.holder, to: node) }
        for extra in holders.dropFirst(skaters.count) { extra.visible = false }
        return missing
    }
}

// --- game/rink.js `createFreeRink`, in the web's order ---
extension Rink {
    private func inside(_ x: Double, _ z: Double, _ margin: Double) -> Bool {
        roundRectDist(x, z, ice.hx, ice.hz, ice.rc) < -margin
    }

    /// `nextMark`: on round the rink anticlockwise from where they are, or now and then across it.
    fileprivate func nextMark(_ sk: Skater) -> (x: Double, z: Double) {
        if rng.chance(CROSS) {
            let x = rng.range(-aim.hx, aim.hx)
            return (x, rng.range(-aim.hz, aim.hz))
        }
        let here = atan2(sk.pz / aim.hz, sk.px / aim.hx)
        let a = here + rng.range(0.8, 1.7)
        let f = rng.range(0.45, 1)
        return (cos(a) * aim.hx * f, sin(a) * aim.hz * f)
    }

    fileprivate func initFree() {
        let area = 4 * ice.hx * ice.hz
        let count = max(FREE_COUNT.0, min(FREE_COUNT.1, Int(jsRound(area / FREE_AREA_PER))))
        hold = (ice.hx - HOLD_IN, ice.hz - HOLD_IN, max(ice.rc - HOLD_IN, 0.05))
        aim = (max(0.3, ice.hx - AIM_IN), max(0.3, ice.hz - AIM_IN))
        for i in 0..<count {
            let showOff = i == 0
            let girl = i < 2 || (i < count - 1 && rng.chance(GIRLS))
            let kid = !showOff && rng.chance(KIDS)
            let hair = rng.pick(Array(RINK_HAIR.indices))
            var hairdo = 0, muffs = 0
            if girl {
                hairdo = rng.chance(0.5) ? 0 : 1
                muffs = rng.pick(Array(RINK_MUFFS.indices))
            }
            let a = (Double(i) / Double(count)) * Double.pi * 2 + rng.range(-0.3, 0.3)
            let f = rng.range(0.5, 0.95)
            let x = cos(a) * aim.hx * f
            let z = sin(a) * aim.hz * f
            let pace = rng.range(SKATE_SPEED.0, SKATE_SPEED.1) * (kid ? 0.8 : 1)
            let phase = rng.range(0, Double.pi * 2)
            let sk = Skater(kid: kid, coatIndex: i % RINK_COATS.count, hairIndex: hair, tone: i, girl: girl ? (hairdo, muffs) : nil, lane: -1, s: 0, speed: pace, phase: phase)
            sk.showOff = showOff
            sk.px = x; sk.pz = z
            sk.heading = atan2(-sin(a) * aim.hx, cos(a) * aim.hz)
            sk.nextTrick = rng.range(2, TRICK_GAP.1)
            sk.nextKind = rng.int(0, TRICKS.count - 1)
            sk.mark = nextMark(sk)
            group.add(sk.holder)
            skaters.append(sk)
        }
        if watch != nil {
            for sk in skaters {
                sk.dodge = Dodger(person: sk.person, onBegin: { [unowned sk] in sk.trick = nil; sk.spinYaw = 0 })
            }
        }
        updateFree(0)
    }

    /// `room`: clear of the boards and of everybody, and (a jump) clear ice ahead for the flight.
    private func room(_ sk: Skater, _ kind: String) -> Bool {
        if !inside(sk.px, sk.pz, 1.0) { return false }
        for o in skaters where o !== sk && hypot(o.px - sk.px, o.pz - sk.pz) < TRICK_ROOM { return false }
        if kind == "jump" {
            let run = sk.speed * (JUMP_AIR + LAND_TIME * 0.6) + 0.5
            if !inside(sk.px + sin(sk.heading) * run, sk.pz + cos(sk.heading) * run, 1.0) { return false }
        }
        return sk.speed > 1.4
    }

    /// `steer`: the mark, round the others, off the boards; returns the wanted pace.
    private func steer(_ sk: Skater, _ dt: Double) -> Double {
        sk.markFor += dt
        if hypot(sk.mark.x - sk.px, sk.mark.z - sk.pz) < MARK_NEAR || sk.markFor > MARK_TIME {
            sk.mark = nextMark(sk)
            sk.markFor = 0
        }
        var dodge = 0.0
        var threat = 0.0
        var pace = sk.pace
        let vx = sin(sk.heading) * sk.speed
        let vz = cos(sk.heading) * sk.speed
        for o in skaters where o !== sk {
            let rx = o.px - sk.px
            let rz = o.pz - sk.pz
            if hypot(rx, rz) > AVOID + 1.5 { continue }
            let ux = sin(o.heading) * o.speed - vx
            let uz = cos(o.heading) * o.speed - vz
            let uu = ux * ux + uz * uz
            let t = uu > 1e-6 ? max(0, min(MEET_T, -(rx * ux + rz * uz) / uu)) : 0
            let cx = rx + ux * t
            let cz = rz + uz * t
            let miss = hypot(cx, cz)
            if miss > AVOID { continue }
            let w = (1 - miss / AVOID) * (1 - 0.6 * (t / MEET_T))
            let bearing = angleTo(sk.heading, atan2(cx, cz))
            if abs(bearing) > 2.2 { continue }
            dodge -= (bearing >= 0 ? 1 : -1) * w * DODGE
            threat = max(threat, w)
            if abs(bearing) < 1.1 { pace = min(pace, sk.pace * max(0.3, 1 - 1.4 * w)) }
        }
        var want = angleTo(sk.heading, atan2(sk.mark.x - sk.px, sk.mark.z - sk.pz)) * STEER * (1 - min(1, threat * 1.5)) + dodge
        let ax = sk.px + sin(sk.heading) * LOOK
        let az = sk.pz + cos(sk.heading) * LOOK
        let edge = roundRectDist(ax, az, ice.hx, ice.hz, ice.rc) + AIM_IN
        if edge > 0 { want += angleTo(sk.heading, atan2(-sk.px, -sk.pz)) * STEER * (1 + edge * 3) }
        let mx = max(TURN_MIN, sk.speed / TURN_R)
        let turn = max(-mx, min(mx, want))
        sk.turn += (turn - sk.turn) * min(1, dt * 5)
        return pace * (1 - 0.25 * min(1, abs(sk.turn) / mx))
    }

    /// `trickStep`: the show-off's move under way; returns its lift and whether it is over.
    private func trickStep(_ sk: Skater, _ dt: Double) -> (lift: Double, done: Bool) {
        sk.trickT += dt
        let t = sk.trickT
        var lift = 0.0
        var done = false
        var glide = 0.15
        if sk.trick == "spiral" {
            let k = smoothK(min(1, t / 0.4, (SPIRAL_TIME - t) / 0.5))
            sk.person.iceTrick("spiral", k)
            done = t >= SPIRAL_TIME
        } else if sk.trick == "jump" {
            if t < JUMP_AIR {
                let u = t / JUMP_AIR
                lift = 4 * JUMP_HIGH * u * (1 - u)
                sk.spinYaw = JUMP_TURNS * Double.pi * 2 * smoothK(u)
                sk.person.iceTrick("tuck", 1)
                glide = 0
            } else {
                sk.spinYaw = 0
                let u = (t - JUMP_AIR) / LAND_TIME
                sk.person.iceTrick("spiral", smoothK(min(1, (1 - u) * 1.6)))
                done = u >= 1
            }
        } else if sk.trick == "spin" {
            let a = SPIN_STOP
            let b = a + SHOW_SPIN_TIME
            if t < a {
                sk.speed *= max(0, 1 - dt * 3.5)
                sk.turn += (2.5 - sk.turn) * min(1, dt * 6)
                sk.person.iceTrick("spin", 0)
            } else if t < b {
                let u = (t - a) / SHOW_SPIN_TIME
                let k = smoothK(min(1, u * 1.5, (1 - u) * 6))
                let rate = SPIN_RATE.0 + (SPIN_RATE.1 - SPIN_RATE.0) * k
                sk.speed *= max(0, 1 - dt * 6)
                sk.spinYaw += rate * Double.pi * 2 * dt
                sk.person.iceTrick("spin", k)
            } else {
                if sk.spinYaw != 0 {
                    sk.heading += sk.spinYaw
                    sk.spinYaw = 0
                    sk.turn = 0
                    sk.mark = nextMark(sk)
                    sk.markFor = 0
                }
                let u = (t - b) / SPIN_OUT
                sk.speed += (sk.pace - sk.speed) * min(1, dt * 2.5)
                sk.phase += sk.speed * dt * STRIDE * Double.pi
                sk.person.iceSkate(sk.phase, 0)
                done = u >= 1
            }
        }
        sk.speed *= max(0, 1 - glide * dt)
        sk.turn *= sk.trick == "spin" && t < SPIN_STOP ? 1 : max(0, 1 - dt * 2)
        return (lift, done)
    }

    private func onIceFree(_ x: Double, _ z: Double) -> Bool { inside(x - pondX, z - pondZ, 0.3) }

    fileprivate func updateFree(_ dt: Double) {
        for sk in skaters {
            if let dodge = sk.dodge, let watch {
                let env = DodgeEnv(free: { [unowned self] x, z in self.onIceFree(x, z) }, home: { [unowned self, unowned sk] in self.home(sk) })
                if dodge.update(dt, pondX + sk.px, pondZ + sk.pz, sk.holder.rotation.y, watch, env) {
                    let p = dodge.position()
                    dodge.apply(sk.holder, onIceFree(p.x, p.z) ? waterY : KERB_H + 0.01)
                    continue
                }
            }
            sk.lift = 0
            if sk.trick != nil {
                let r = trickStep(sk, dt)
                sk.lift = r.lift
                if r.done {
                    sk.trick = nil
                    sk.nextTrick = rng.range(TRICK_GAP.0, TRICK_GAP.1)
                }
            } else {
                let pace = steer(sk, dt)
                sk.speed += (pace - sk.speed) * min(1, dt * 1.5)
                sk.phase += sk.speed * dt * STRIDE * Double.pi
                if sk.showOff {
                    sk.nextTrick -= dt
                    let kind = TRICKS[sk.nextKind]
                    if sk.nextTrick <= 0 && room(sk, kind) {
                        sk.trick = kind
                        sk.trickT = 0
                        sk.spinYaw = 0
                        sk.nextKind = (sk.nextKind + 1 + rng.int(0, TRICKS.count - 2)) % TRICKS.count
                    }
                }
            }
            sk.heading += sk.turn * dt
            sk.px += sin(sk.heading) * sk.speed * dt
            sk.pz += cos(sk.heading) * sk.speed * dt
            sk.s += sk.speed * dt
        }
        let dodging: (Skater) -> Bool = { $0.dodge?.active() ?? false }
        for _ in 0..<2 {
            for a in skaters.indices {
                for b in (a + 1)..<max(a + 1, skaters.count) {
                    let p = skaters[a], q = skaters[b]
                    if dodging(p) || dodging(q) { continue }
                    let dx = q.px - p.px
                    let dz = q.pz - p.pz
                    let d = hypot(dx, dz)
                    if d >= APART { continue }
                    let nx = d > 1e-6 ? dx / d : 1
                    let nz = d > 1e-6 ? dz / d : 0
                    let push = (APART - d) / 2
                    p.px -= nx * push; p.pz -= nz * push
                    q.px += nx * push; q.pz += nz * push
                }
            }
            for sk in skaters where !dodging(sk) {
                let c = clampIn(sk.px, sk.pz, hold.hx, hold.hz, hold.rc)
                sk.px = c.x
                sk.pz = c.z
            }
        }
        for sk in skaters where !dodging(sk) {
            if sk.trick == nil {
                let tilt = max(-LEAN_MAX, min(LEAN_MAX, LEAN_GAIN * 4 * sk.speed * sk.turn))
                sk.lean += (tilt - sk.lean) * min(1, dt * 4)
                sk.person.iceSkate(sk.phase, sk.lean)
            } else { sk.lean = 0 }
            sk.holder.position = T3Vec(pondX + sk.px, waterY + sk.lift, pondZ + sk.pz)
            sk.holder.rotation = T3Vec(0, sk.heading + sk.spinYaw, 0)
        }
    }
}

/// city/pond.js `rinkSurface`: the ice inside the boards (`BOARD_IN` 0.02, `BOARD_T` 0.12), from
/// the rink-shaped pond's half extents, corner radius and bank.
func rinkSurface(hx: Double, hz: Double, rc: Double, bank: Double) -> (hx: Double, hz: Double, rc: Double) {
    let inset = bank + 0.02 + 0.12
    return (hx - inset, hz - inset, max(rc - inset, 0.1))
}
