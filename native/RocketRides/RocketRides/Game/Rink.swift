import Foundation

// game/rink.js: the skaters on the frozen pond. Snow Day only (Story's Sunday; main.js L1282,
// `rink = createRink(scene, makeRng(runSeed + 353), frozenPond, { watch })`).
//
// The lanes and each skater's lap are ported and traced. Two things are other slices' and are
// left as hooks: the figure's pose (`person.iceSkate(phase, lean)`, geometry/person.js) and the
// scatter from the taxi (`createDodger`, game/scatter.js: when a dodge is running the web skips
// the lap for that skater and poses from the dodger instead).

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
    struct Skater {
        var kid: Bool
        var coat: UInt32
        var hair: UInt32
        var lane: Int
        var s: Double
        var speed: Double
        var pace: Double
        var phase: Double
        var lean = 0.0
        // POSE: the `holder` group (kit: child i of `rink-skaters`): position, `rotation.y`,
        // scale `RINK_KID_SCALE` for a kid; the figure inside it: `iceSkate(phase, -lean)`.
        var x = 0.0, y = 0.0, z = 0.0, yaw = 0.0
    }
    private(set) var skaters: [Skater] = []
    private(set) var lanes: [RinkLane] = []
    private let pondX: Double, pondZ: Double, waterY: Double

    /// `ice` is `rinkSurface(pond)` (city/pond.js L409), `pond` the rink-shaped pond's centre,
    /// `waterY` `POND_WATER_Y`. `rng` is `makeRng(runSeed + 353)`.
    init(rng: Rng, pondX: Double, pondZ: Double, ice: (hx: Double, hz: Double, rc: Double), waterY: Double) {
        self.pondX = pondX; self.pondZ = pondZ; self.waterY = waterY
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
            let hair = rng.pick(RINK_HAIR)
            let lane = i % lanes.count
            // Spread round the lane with a little slack, so nobody starts inside a neighbour.
            let onLane = Int((Double(count - i % lanes.count) / Double(lanes.count)).rounded(.up))
            let slot = i / lanes.count
            let speed = rng.range(SKATE_SPEED.0, SKATE_SPEED.1) * (kid ? 0.8 : 1)
            let s = laneLength(lanes[lane]) * ((Double(slot) + rng.range(0.1, 0.4)) / Double(max(1, onLane)))
            let phase = rng.range(0, Double.pi * 2)
            skaters.append(Skater(kid: kid, coat: RINK_COATS[i % RINK_COATS.count], hair: hair, lane: lane, s: s,
                                  speed: speed, pace: speed, phase: phase))
        }
        update(0)
    }

    func update(_ dt: Double) {
        for i in skaters.indices {
            // (A dodge under way poses this skater from the dodger and `continue`s: game/scatter.js.)
            let L = laneLength(lanes[skaters[i].lane])
            var ahead: Int? = nil
            var gap = Double.infinity
            for o in skaters.indices where o != i && skaters[o].lane == skaters[i].lane {
                let d = ((skaters[o].s - skaters[i].s).truncatingRemainder(dividingBy: L) + L).truncatingRemainder(dividingBy: L)
                if d < gap { gap = d; ahead = o }
            }
            var sk = skaters[i]
            let want = ahead != nil && gap < FOLLOW ? min(sk.pace, skaters[ahead!].speed * (gap / FOLLOW)) : sk.pace
            sk.speed += (want - sk.speed) * min(1, dt * 2)
            sk.s += sk.speed * dt
            sk.phase += sk.speed * dt * STRIDE * Double.pi
            let p = lanePoint(lanes[sk.lane], sk.s)
            let tilt = min(LEAN_MAX, LEAN_GAIN * sk.speed * sk.speed * p.k * 4)
            sk.lean += (tilt - sk.lean) * min(1, dt * 4)
            sk.x = pondX + p.x; sk.y = waterY; sk.z = pondZ + p.z
            sk.yaw = atan2(p.dx, p.dz)
            skaters[i] = sk
        }
    }
}
