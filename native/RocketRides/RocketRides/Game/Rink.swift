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
// into the torso's vertex colours (`bind`).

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

final class Rink {
    final class Skater {
        let kid: Bool
        let coat: UInt32, coatIndex: Int
        let hair: UInt32, hairIndex: Int
        let lane: Int
        var s: Double
        var speed: Double
        let pace: Double
        var phase: Double
        var lean = 0.0
        /// The web's `holder` (a kid's scaled by RINK_KID_SCALE) and the figure in it.
        let holder = T3Object()
        let person = Person()
        /// `createDodger({ person })`, and where they skate back to: nil without a watch.
        var dodge: Dodger?
        init(kid: Bool, coatIndex: Int, hairIndex: Int, lane: Int, s: Double, speed: Double, phase: Double) {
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

    /// `ice` is `rinkSurface(pond)` (city/pond.js L409), `pond` the rink-shaped pond's centre,
    /// `waterY` `POND_WATER_Y`. `rng` is `makeRng(runSeed + 353)`. `watch` is the taxi as
    /// game/scatter.js sees it; nil (`?scatter=classic`) and the taxi drives through them.
    init(rng: Rng, pondX: Double, pondZ: Double, ice: (hx: Double, hz: Double, rc: Double), waterY: Double,
         watch: TaxiWatch? = nil) {
        self.pondX = pondX; self.pondZ = pondZ; self.waterY = waterY
        self.ice = ice; self.watch = watch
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
            let sk = Skater(kid: kid, coatIndex: i % RINK_COATS.count, hairIndex: hair, lane: lane, s: s, speed: speed, phase: phase)
            group.add(sk.holder)
            skaters.append(sk)
        }
        // Out of the taxi's way: the skater's place on the lane is held while they are off it, and
        // is where they go back to.
        if watch != nil { for sk in skaters { sk.dodge = Dodger(person: sk.person) } }
        update(0)
    }

    /// Where a skater's place on the lane is (`sk.home`).
    private func home(_ sk: Skater) -> (x: Double, z: Double) {
        let p = lanePoint(lanes[sk.lane], sk.s)
        return (pondX + p.x, pondZ + p.z)
    }

    /// On the ice, a skate's length in from the boards.
    private func onIce(_ x: Double, _ z: Double) -> Bool {
        abs(x - pondX) < ice.hx - 0.3 && abs(z - pondZ) < ice.hz - 0.3
    }

    func update(_ dt: Double) {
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
                guard let spec = rig.kit.node("rink-specimen-\(sk.coatIndex)-\(sk.hairIndex)", under: specimens) else {
                    return ["rink-specimen-\(sk.coatIndex)-\(sk.hairIndex)"]
                }
                holders.append(rig.kit.clone(spec, under: root))
            }
        }
        var missing: [String] = []
        for (sk, node) in zip(skaters, holders) { missing += rig.bind(sk.holder, to: node) }
        for extra in holders.dropFirst(skaters.count) { extra.visible = false }
        return missing
    }
}

/// city/pond.js `rinkSurface`: the ice inside the boards (`BOARD_IN` 0.02, `BOARD_T` 0.12), from
/// the rink-shaped pond's half extents, corner radius and bank.
func rinkSurface(hx: Double, hz: Double, rc: Double, bank: Double) -> (hx: Double, hz: Double, rc: Double) {
    let inset = bank + 0.02 + 0.12
    return (hx - inset, hz - inset, max(rc - inset, 0.1))
}
