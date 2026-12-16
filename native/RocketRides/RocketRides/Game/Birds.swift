import Foundation
import simd

// game/birds.js: a flock of pigeons on a park lawn (or a rooftop) that walks about pecking, goes up
// when the taxi comes within STARTLE_RANGE or when it has stayed long enough, flies off until it
// has faded out, waits, and comes back in to land, often somewhere else. The city has two flocks
// (main.js L3196), handed the same areas as the same objects: `avoid` keeps them apart by identity.
//
// Where they can be is the city's: Data/street.json `birds` (tools/streetstate/birds.mjs) has the
// lawns (`parkAreas(layout)`), the rooftops `chooseRoosts` picked and the keep-outs.
//
// Each flock is three instanced pools, `birds-<n>-body`, `birds-<n>-wing-left` and
// `birds-<n>-wing-right` (n: the order the flocks were built in), under a group `birds`.

private let FLOCK = (6, 10)
// geometry/bird.js
private let BIRD_SCALE = 1.2
let BIRD_LEN = 1.08 * BIRD_SCALE             // bill tip to tail tip
let BIRD_STAND_Y = 0.33 * BIRD_SCALE         // origin to the soles, i.e. the lift off the grass
private let WING_ROOT = SIMD3<Double>(0.05 * BIRD_SCALE, 0.09 * BIRD_SCALE, 0.10 * BIRD_SCALE)
// city/ground.js
private let PAVE_INSET = 0.15
private let PARK_WALK = 1.0
private let PARK_EDGE = PAVE_INSET + PARK_WALK

private let PARK_Y = KERB_H + 0.01
private let STAND_Y = PARK_Y + BIRD_STAND_Y
// A bird casts a shadow only while the whole flock is this low: one up at 20 units throws its
// shadow a block away, onto somebody's roof.
private let SHADOW_LIFT = 0.9
let BIRDS_SHADOW_CEILING = PARK_Y + SHADOW_LIFT
let BIRD_ROOSTS = 3
private let ROOST_MIN = 4.0
private let ROOF_INSET = 0.6
private let FURNITURE_PAD = 0.5
private let ROOF_CLIMB = 3.0
private let PARK_INSET = PARK_EDGE + 1.05
private let GROUND_STAY = (26.0, 52.0)
private let AWAY_WAIT = (11.0, 22.0)
let BIRDS_SETTLE_MIN = 11.0
let BIRDS_STARTLE_RANGE = 8.0
private let WALK_SPEED = (0.32, 0.68)
private let WALK_TURN = 3.4
private let WANDER = 3.6
private let PAUSE = (0.5, 2.4)
private let STEP_RATE = 16.0
private let BOB = 0.03
private let WADDLE = 0.12
private let LIST = 0.11
private let PECK_RATE = 1.1
private let PECK_TIME = 0.42
private let PECK_DIP = 0.8
private let CRUISE = 9.2
private let LAND_SPEED = 0.9
private let BIRD_ACCEL = 7.5             // the web's ACCEL (Sim/ has a global of that name)
private let LEAP_VY = 4.6
private let LEAP_TIME = 0.55
private let CLIMB = 2.8
private let ALT = (17.0, 23.0)
private let STAGGER = 0.45
private let SPREAD = 0.34
private let FLARE_DIST = 4.0
private let FLARE_PITCH = 0.55
private let PITCH_GAIN = 0.16
private let ROLL_AMP = 0.2
private let ROLL_RATE = 1.15
private let FLAP_RATE = (12.0, 20.0)
private let FLAP_AMP = 0.95
private let FLAP_SWELL = 0.62
private let FOLD_SWEEP = 1.45
private let FOLD_DROOP = -0.25
private let FADE_OUT = (17.0, 42.0)
private let RETURN_DIST = 62.0
private let FADE_IN = (40.0, 62.0)
private let SHORE_SLACK = 0.05

private func heading(_ yaw: Double) -> XZ { XZ(x: cos(yaw), z: -sin(yaw)) }
private func wrap(_ a: Double) -> Double { atan2(sin(a), cos(a)) }
private func clamp(_ v: Double, _ lo: Double, _ hi: Double) -> Double { min(hi, max(lo, v)) }
private func ramp(_ v: Double, _ one: Double, _ zero: Double) -> Double { clamp((v - zero) / (one - zero), 0, 1) }

/// `bodyQuaternion(roll, yaw, pitch)`: BODY_EULER_ORDER ('YXZ'), so the roll is about the bird's
/// own long axis whichever way it faces.
func birdBodyQuaternion(_ roll: Double, _ yaw: Double, _ pitch: Double) -> SIMD4<Double> {
    streetQuat(roll, yaw, pitch, order: "YXZ")
}

private let PALE_LIFT = (1.5, 1.75)
private let BLUE_TINT = SIMD3<Double>(0.85, 0.97, 1.16)
private let GREEN_TINT = SIMD3<Double>(0.88, 1.08, 0.92)
let BIRD_PALE_SHARE = 0.2
/// `birdTint(rng, { pale })`: one bird's instance colour over the grey geometry.
func birdTint(_ rng: Rng, pale: Double = BIRD_PALE_SHARE) -> SIMD3<Double> {
    let roll = rng.next()
    if roll < pale { return SIMD3(repeating: rng.range(PALE_LIFT.0, PALE_LIFT.1)) }
    let shade = rng.range(0.9, 1.08)
    if roll < pale + 0.16 { return BLUE_TINT * shade }
    if roll < pale + 0.3 { return GREEN_TINT * shade }
    return SIMD3(repeating: rng.range(0.86, 1.12))
}

struct BirdRect { var x0: Double, x1: Double, z0: Double, z1: Double }
/// A shape on the lawn a bird may not stand in: a circle (the duck pond) or a rectangle.
enum BirdKeep {
    case circle(x: Double, z: Double, r: Double)
    case rect(BirdRect)
}

/// Somewhere a flock can be: a lawn, or a rooftop (`roof`, with its deck height, its own inset and
/// the furniture on it). A class: two flocks hold the same areas and compare them by identity.
final class BirdArea {
    let x0: Double, x1: Double, z0: Double, z1: Double
    let y: Double?
    let roof: Bool
    let inset: Double?
    let keep: [BirdRect]?
    init(x0: Double, x1: Double, z0: Double, z1: Double, y: Double? = nil, roof: Bool = false, inset: Double? = nil, keep: [BirdRect]? = nil) {
        self.x0 = x0; self.x1 = x1; self.z0 = z0; self.z1 = z1; self.y = y; self.roof = roof; self.inset = inset; self.keep = keep
    }
}

/// Data/street.json `birds`: the areas (shared by both flocks) and the keep-outs.
struct BirdPlan {
    var parks: [BirdArea]
    var roosts: [BirdArea]
    var keepOut: [BirdKeep]

    static func load(_ street: [String: Any]) -> BirdPlan {
        typealias J = StreetJSON
        let b = J.o(street["birds"])
        func rect(_ v: Any?) -> BirdRect { let m = J.o(v); return BirdRect(x0: J.d(m["x0"]), x1: J.d(m["x1"]), z0: J.d(m["z0"]), z1: J.d(m["z1"])) }
        func area(_ v: Any) -> BirdArea {
            let m = J.o(v)
            return BirdArea(x0: J.d(m["x0"]), x1: J.d(m["x1"]), z0: J.d(m["z0"]), z1: J.d(m["z1"]),
                            y: m["y"].map { J.d($0) }, roof: J.b(m["roof"]), inset: m["inset"].map { J.d($0) },
                            keep: (m["keep"] as? [Any])?.map(rect))
        }
        let keepOut: [BirdKeep] = J.a(b["keepOut"]).map { v in
            let m = J.o(v)
            return m["r"] != nil ? .circle(x: J.d(m["x"]), z: J.d(m["z"]), r: J.d(m["r"])) : .rect(rect(v))
        }
        return BirdPlan(parks: J.a(b["parks"]).map(area), roosts: J.a(b["roosts"]).map(area), keepOut: keepOut)
    }
}

/// `groundOf(area)`: the height of the ground a flock in `area` stands on.
func birdGroundOf(_ area: BirdArea?) -> Double { area?.y ?? PARK_Y }
func birdShadowCeiling(_ area: BirdArea?) -> Double { birdGroundOf(area) + SHADOW_LIFT }

final class BirdFlockState {
    var mode = "none"            // 'ground' | 'up' | 'gone' | 'in'
    var area: BirdArea? = nil
    var fade = 0.0
    var flights = 0
    var landings = 0
    var settled = 0.0            // s since the last bird touched down
    var stay = 0.0               // s until they leave of their own accord
    var wait = 0.0               // s of being away left to run
    var alt = ALT.0
    var standY = STAND_Y         // where a bird's origin sits when it is standing in `area`
    var top = STAND_Y + ALT.0    // the height a return leg starts its descent from
    var launch = XZ(x: 0, z: 0)
    var t = 0.0
}

struct Bird {
    var x = 0.0, y = STAND_Y, z = 0.0
    var yaw = 0.0, roll = 0.0, pitch = 0.0, wobble = 0.0
    var flap = FOLD_DROOP, sweep = FOLD_SWEEP
    var flapPhase: Double, phase: Double, walk: Double
    var tx = 0.0, tz = 0.0, dwell = 0.0
    var stepPhase: Double
    var peck = 0.0
    var moving = false
    // Flight
    var speed = 0.0, vy = 0.0, airT = 0.0, delay = 0.0, yawWant = 0.0
    // The return leg: a straight line from an entry point to a landing spot.
    var ex = 0.0, ez = 0.0, lx = 0.0, lz = 0.0, u = 1.0, pathLen = 1.0
    var down = true
}

final class Birds {
    let state = BirdFlockState()
    private(set) var birds: [Bird] = []
    /// `group.visible`: off while the flock is away.
    private(set) var groupVisible = true { didSet { group?.visible = groupVisible } }
    /// `mesh.castShadow`, the same for all three pools.
    private(set) var castShadow = true
    /// The three pools' names: body, left wing, right wing.
    let names: [String]
    private let rng: Rng
    private let parks: [BirdArea]
    private let areas: [BirdArea]
    private let keepOut: [BirdKeep]
    private let avoid: (BirdFlockState) -> [BirdArea?]
    private var body = InstanceSet()
    private var wings = [InstanceSet(), InstanceSet()]   // side -1, then +1
    private var group: KitNode?
    /// The three pools' nodes under `group`: a fade is per mesh in the renderer, as the web's is
    /// per material (the flock's one material, shared by all three).
    private var poolNodes: [KitNode] = []

    /// `createBirds(scene, rng, layout, { avoid, keepOut, roosts })`. `index` is the order the
    /// flocks are built in (the pools' names, and which `birds` group of the kit is this one's);
    /// `avoid(state)` answers the areas the other flocks are in.
    init(kit: Kit?, index: Int, rng: Rng, plan: BirdPlan, avoid: @escaping (BirdFlockState) -> [BirdArea?] = { _ in [] }) {
        self.rng = rng
        self.avoid = avoid
        parks = plan.parks
        areas = plan.parks + plan.roosts
        keepOut = plan.keepOut
        names = ["birds-\(index)-body", "birds-\(index)-wing-left", "birds-\(index)-wing-right"]
        let groups = kit?.all("birds") ?? []
        group = index < groups.count ? groups[index] : nil
        if let kit, let group { poolNodes = kit.descendants(of: group).filter { $0.draw != nil } }
        if parks.isEmpty { return }
        let count = rng.int(FLOCK.0, FLOCK.1)
        var tints: [SIMD3<Double>] = []
        for _ in 0..<count { tints.append(birdTint(rng)) }
        for i in 0..<count {
            body.paint(i, tints[i]); wings[0].paint(i, tints[i]); wings[1].paint(i, tints[i])
        }
        for _ in 0..<count {
            // The same draws in the same order as the web's object literal.
            let flapPhase = rng.range(0, Double.pi * 2)
            let phase = rng.range(0, Double.pi * 2)
            let walk = rng.range(WALK_SPEED.0, WALK_SPEED.1)
            let stepPhase = rng.range(0, Double.pi * 2)
            birds.append(Bird(flapPhase: flapPhase, phase: phase, walk: walk, stepPhase: stepPhase))
        }
        body.count = count; wings[0].count = count; wings[1].count = count
        settle()
    }

    private func inside(_ area: BirdArea) -> BirdRect {
        let inset = area.inset ?? PARK_INSET
        return BirdRect(x0: area.x0 + inset, x1: area.x1 - inset, z0: area.z0 + inset, z1: area.z1 - inset)
    }

    private func obstacles() -> [BirdKeep] {
        if let keep = state.area?.keep { return keepOut + keep.map { .rect($0) } }
        return keepOut
    }

    private func enter(_ area: BirdArea) {
        state.area = area
        state.standY = birdGroundOf(area) + BIRD_STAND_Y
    }

    /// Push a point out of every keep-out it is in, to just clear of the edge.
    private func ashore(_ p: inout XZ, _ b: BirdRect? = nil) {
        for keep in obstacles() {
            switch keep {
            case .rect(let r): offRect(&p, r, b)
            case .circle(let kx, let kz, let r):
                let dx = p.x - kx
                let dz = p.z - kz
                let d = hypot(dx, dz)
                if d >= r + SHORE_SLACK { continue }
                let out = r + SHORE_SLACK
                let s = d > 1e-4 ? out / d : 0
                p.x = kx + (s != 0 ? dx * s : out)
                p.z = kz + dz * s
            }
        }
    }

    private func spotIn(_ area: BirdArea) -> XZ {
        let b = inside(area)
        let keep = area.keep ?? []
        var tries = keep.isEmpty ? 1 : 8
        while tries > 0 {
            var p = XZ(x: rng.range(b.x0, b.x1), z: rng.range(b.z0, b.z1))
            if tries == 1 || !keep.contains(where: { p.x > $0.x0 && p.x < $0.x1 && p.z > $0.z0 && p.z < $0.z1 }) {
                ashore(&p, b)
                return p
            }
            tries -= 1
        }
        return XZ(x: 0, z: 0)   // not reached: the last try always returns
    }

    private func pickArea(_ notThis: BirdArea? = nil, _ pool: [BirdArea]? = nil) -> BirdArea {
        let pool = pool ?? areas
        let taken = avoid(state)
        let free = pool.filter { a in !taken.contains { $0 === a } }
        let fresh = free.filter { $0 !== notThis }
        if !fresh.isEmpty { return rng.pick(fresh) }
        if !free.isEmpty { return rng.pick(free) }
        let moved = pool.filter { $0 !== notThis }
        return rng.pick(moved.isEmpty ? pool : moved)
    }

    /// Cut a walk short where it would cross a keep-out.
    private func stopAtShore(_ fromX: Double, _ fromZ: Double, _ p: inout XZ) {
        for keep in obstacles() {
            switch keep {
            case .rect(let r): stopAtRect(fromX, fromZ, &p, r)
            case .circle(let kx, let kz, let r):
                let dx = p.x - fromX
                let dz = p.z - fromZ
                let a = dx * dx + dz * dz
                if a < 1e-8 { continue }
                let fx = fromX - kx
                let fz = fromZ - kz
                let b = 2 * (fx * dx + fz * dz)
                let c = fx * fx + fz * fz - r * r
                if c <= 0 { p.x = fromX; p.z = fromZ; continue }
                let disc = b * b - 4 * a * c
                if disc <= 0 { continue }
                let hit = (-b - disc.squareRoot()) / (2 * a)
                if hit <= 0 || hit >= 1 { continue }
                let stop = max(0, hit - 0.3 / a.squareRoot())
                p.x = fromX + dx * stop
                p.z = fromZ + dz * stop
            }
        }
    }

    private func offRect(_ p: inout XZ, _ r: BirdRect, _ b: BirdRect?) {
        if p.x <= r.x0 || p.x >= r.x1 || p.z <= r.z0 || p.z >= r.z1 { return }
        // The nearest edge first (a stable sort, as JS's is).
        let exits: [(d: Double, x: Double, z: Double)] = [
            (p.x - r.x0, r.x0 - SHORE_SLACK, p.z),
            (r.x1 - p.x, r.x1 + SHORE_SLACK, p.z),
            (p.z - r.z0, p.x, r.z0 - SHORE_SLACK),
            (r.z1 - p.z, p.x, r.z1 + SHORE_SLACK),
        ]
        let order = exits.indices.sorted { exits[$0].d != exits[$1].d ? exits[$0].d < exits[$1].d : $0 < $1 }
        for k in order {
            let e = exits[k]
            if let b, e.x < b.x0 || e.x > b.x1 || e.z < b.z0 || e.z > b.z1 { continue }
            p.x = e.x
            p.z = e.z
            return
        }
    }

    private func stopAtRect(_ fromX: Double, _ fromZ: Double, _ p: inout XZ, _ r: BirdRect) {
        let dx = p.x - fromX
        let dz = p.z - fromZ
        let len = hypot(dx, dz)
        if len < 1e-4 { return }
        if fromX > r.x0 && fromX < r.x1 && fromZ > r.z0 && fromZ < r.z1 { p.x = fromX; p.z = fromZ; return }
        var t0 = 0.0
        var t1 = 1.0
        for (o, d, lo, hi) in [(fromX, dx, r.x0, r.x1), (fromZ, dz, r.z0, r.z1)] {
            if abs(d) < 1e-9 {
                if o <= lo || o >= hi { return }
                continue
            }
            var a = (lo - o) / d
            var c = (hi - o) / d
            if a > c { swap(&a, &c) }
            t0 = max(t0, a)
            t1 = min(t1, c)
            if t0 >= t1 { return }
        }
        let stop = max(0, t0 - 0.3 / len)
        p.x = fromX + dx * stop
        p.z = fromZ + dz * stop
    }

    private func newTarget(_ i: Int) {
        let b = inside(state.area!)
        // x's jitter is drawn before z's, as the web's object literal evaluates.
        let x = clamp(birds[i].x + rng.jitter(WANDER), b.x0, b.x1)
        let z = clamp(birds[i].z + rng.jitter(WANDER), b.z0, b.z1)
        var to = XZ(x: x, z: z)
        stopAtShore(birds[i].x, birds[i].z, &to)
        birds[i].tx = to.x
        birds[i].tz = to.z
    }

    /// The middle of the flock (what `birdsDown` is played at).
    func centre() -> XZ {
        if birds.isEmpty { return XZ(x: 0, z: 0) }
        var x = 0.0
        var z = 0.0
        for bird in birds { x += bird.x; z += bird.z }
        return XZ(x: x / Double(birds.count), z: z / Double(birds.count))
    }

    /// The instance matrices, the shadow flag and the group's visibility, as the web writes them.
    private func pose() {
        var highest = -Double.infinity
        let one = SIMD3<Double>(1, 1, 1)
        for i in birds.indices {
            let bird = birds[i]
            highest = max(highest, bird.y)
            let mat = compose(SIMD3(bird.x, bird.y, bird.z), birdBodyQuaternion(bird.roll, bird.yaw + bird.wobble, bird.pitch), one)
            body.put(i, mat)
            for (w, side) in [(0, -1.0), (1, 1.0)] {
                let wing = compose(SIMD3(WING_ROOT.x, WING_ROOT.y, side * WING_ROOT.z),
                                   streetQuat(-side * bird.flap, -side * bird.sweep, 0, order: "YXZ"), one)
                wings[w].put(i, multiply(mat, wing))
            }
        }
        castShadow = highest < birdShadowCeiling(state.area)
        // `material.opacity = state.fade` on the flock's ONE material, a transparent flat-shaded
        // vertex-coloured Lambert shared by all three pools (so the whole flock fades as one, and a
        // pool is drawn in the transparent pass even at fade 1). 1 on the ground; on the way out
        // 1 → 0 as the flock's centre goes from 17 to 42 units from `state.launch`; on the way in
        // 0 → 1 as it comes from 62 to 40 units of its area's middle. Written to every pool's node
        // (and the `birds` group's, for the tools that read it there).
        // `stampGhostMask(material)` (geometry/ghostoutline.js): the birds write the ghost outline's
        // stencil, so the taxi's seen-through rim is not drawn over a bird crossing it. The bake
        // carries that (the pools' draws are `stencil` 1, drawn through the renderer's ghost stamp,
        // and the rims sort after them on GHOST_RIM_ORDER), so nothing is set here.
        // `mesh.castShadow` is switched per frame on all three pools: `castShadow` here (true only
        // while the highest bird is under 0.9 above the ground the flock stands on). The material is
        // transparent, which the renderer otherwise leaves out of the shadow pass; the node's
        // `castShadow` puts it in, as three's shadow map draws any caster whatever its opacity.
        // `receiveShadow` is always on; `frustumCulled` is off.
        group?.visible = groupVisible
        group?.opacity = Float(state.fade)
        for n in poolNodes { n.opacity = Float(state.fade); n.castShadow = castShadow }
    }

    private func walk(_ i: Int, _ dt: Double) {
        if birds[i].dwell > 0 {
            birds[i].dwell -= dt
            birds[i].moving = false
            if birds[i].peck > 0 { birds[i].peck -= dt }
            else if birds[i].dwell > PECK_TIME && rng.chance(PECK_RATE * dt) { birds[i].peck = PECK_TIME }
        } else {
            let dx = birds[i].tx - birds[i].x
            let dz = birds[i].tz - birds[i].z
            if hypot(dx, dz) < 0.12 {
                birds[i].dwell = rng.range(PAUSE.0, PAUSE.1)
                newTarget(i)
                birds[i].moving = false
            } else {
                let want = atan2(-dz, dx)
                birds[i].yaw += clamp(wrap(want - birds[i].yaw), -WALK_TURN * dt, WALK_TURN * dt)
                let step = birds[i].walk * dt
                let f = heading(birds[i].yaw)
                birds[i].x += f.x * step
                birds[i].z += f.z * step
                birds[i].stepPhase += step * STEP_RATE
                birds[i].moving = true
            }
        }
        let bird = birds[i]
        birds[i].y = state.standY + (bird.moving ? BOB * abs(sin(bird.stepPhase)) : 0)
        birds[i].roll = bird.moving ? LIST * sin(bird.stepPhase) : 0
        birds[i].wobble = bird.moving ? WADDLE * sin(bird.stepPhase * 0.5) : 0
        birds[i].pitch = bird.peck > 0 ? -PECK_DIP * sin(Double.pi * (1 - bird.peck / PECK_TIME)) : 0
        birds[i].flap = FOLD_DROOP
        birds[i].sweep = FOLD_SWEEP
    }

    private func fly(_ i: Int, _ dt: Double, _ rate: Double) {
        birds[i].flapPhase += rate * dt
        let swell = 1 - FLAP_SWELL * 0.5 * (1 - sin(state.t * 0.7 + birds[i].phase))
        birds[i].flap = FLAP_AMP * swell * sin(birds[i].flapPhase)
        birds[i].sweep = 0
        birds[i].roll = ROLL_AMP * sin(state.t * ROLL_RATE + birds[i].phase)
        birds[i].wobble = 0
        birds[i].peck = 0
    }

    /// Send the flock up, away along `away` (a yaw) or any way at all. `state.flights` counts it and
    /// `state.launch` is where it went up from (main.js plays `birdsUp` there).
    func takeOff(_ away: Double? = nil) {
        if birds.isEmpty { return }
        if state.mode != "ground" { settle() }
        let yaw = away ?? rng.range(0, Double.pi * 2)
        state.launch = centre()
        state.alt = rng.range(ALT.0, ALT.1)
        state.mode = "up"
        state.flights += 1
        for i in birds.indices {
            birds[i].yawWant = yaw + rng.jitter(SPREAD)
            birds[i].delay = rng.range(0, STAGGER)
            birds[i].speed = 0
            birds[i].vy = 0
            birds[i].airT = 0
            birds[i].down = false
        }
    }

    private func updateUp(_ dt: Double) {
        for i in birds.indices {
            if birds[i].delay > 0 {
                birds[i].delay -= dt
                walk(i, dt)
                continue
            }
            birds[i].airT += dt
            let leaping = birds[i].airT < LEAP_TIME
            birds[i].vy = leaping ? LEAP_VY * (1 - 0.4 * (birds[i].airT / LEAP_TIME)) : CLIMB
            birds[i].y = min(birds[i].y + birds[i].vy * dt, max(PARK_Y + state.alt, state.standY + ROOF_CLIMB))
            birds[i].speed = min(CRUISE, birds[i].speed + BIRD_ACCEL * dt)
            birds[i].yaw += clamp(wrap(birds[i].yawWant - birds[i].yaw), -WALK_TURN * dt, WALK_TURN * dt)
            let f = heading(birds[i].yaw)
            birds[i].x += f.x * birds[i].speed * dt
            birds[i].z += f.z * birds[i].speed * dt
            fly(i, dt, leaping ? FLAP_RATE.1 : FLAP_RATE.0)
            birds[i].pitch = clamp(birds[i].vy * PITCH_GAIN, -0.5, 0.85)
        }
        let c = centre()
        state.fade = ramp(hypot(c.x - state.launch.x, c.z - state.launch.z), FADE_OUT.0, FADE_OUT.1)
        if state.fade <= 0 {
            state.mode = "gone"
            state.wait = rng.range(AWAY_WAIT.0, AWAY_WAIT.1)
            groupVisible = false
        }
    }

    private func beginReturn() {
        let occupied = avoid(state).contains { $0 === state.area }
        if areas.count > 1 && (occupied || rng.chance(0.6)) { enter(pickArea(state.area)) }
        let area = state.area!
        let cx = (area.x0 + area.x1) / 2
        let cz = (area.z0 + area.z1) / 2
        let approach = rng.range(0, Double.pi * 2)
        let f = heading(approach)
        state.alt = rng.range(ALT.0, ALT.1)
        state.top = max(STAND_Y + state.alt, state.standY + ROOF_CLIMB)
        state.mode = "in"
        state.fade = 0
        groupVisible = true
        for i in birds.indices {
            let spot = spotIn(area)
            let across = rng.jitter(7)
            birds[i].ex = cx + f.x * RETURN_DIST - f.z * across
            birds[i].ez = cz + f.z * RETURN_DIST + f.x * across
            birds[i].lx = spot.x
            birds[i].lz = spot.z
            birds[i].pathLen = max(1, hypot(birds[i].lx - birds[i].ex, birds[i].lz - birds[i].ez))
            birds[i].x = birds[i].ex
            birds[i].z = birds[i].ez
            birds[i].y = state.top
            birds[i].yaw = atan2(-(birds[i].lz - birds[i].ez), birds[i].lx - birds[i].ex)
            birds[i].speed = CRUISE * rng.range(0.88, 1.06)
            birds[i].u = 0
            birds[i].down = false
        }
    }

    private func updateIn(_ dt: Double) {
        var allDown = true
        for i in birds.indices {
            if birds[i].down {
                walk(i, dt)
                continue
            }
            allDown = false
            let remaining = birds[i].pathLen * (1 - birds[i].u)
            let flare = clamp(remaining / FLARE_DIST, 0, 1)
            let speed = LAND_SPEED + (birds[i].speed - LAND_SPEED) * flare
            birds[i].u = min(1, birds[i].u + speed * dt / birds[i].pathLen)
            birds[i].x = birds[i].ex + (birds[i].lx - birds[i].ex) * birds[i].u
            birds[i].z = birds[i].ez + (birds[i].lz - birds[i].ez) * birds[i].u
            let wasY = birds[i].y
            birds[i].y = state.standY + (state.top - state.standY) * pow(1 - birds[i].u, 1.5)
            birds[i].vy = dt > 0 ? (birds[i].y - wasY) / dt : 0
            fly(i, dt, FLAP_RATE.0 + (FLAP_RATE.1 - FLAP_RATE.0) * (1 - flare))
            birds[i].pitch = clamp(birds[i].vy * PITCH_GAIN, -0.6, 0.3) + FLARE_PITCH * (1 - flare)
            if birds[i].u >= 1 {
                birds[i].down = true
                birds[i].y = state.standY
                birds[i].pitch = 0
                birds[i].roll = 0
                birds[i].dwell = rng.range(PAUSE.0, PAUSE.1)
                birds[i].stepPhase = 0
                newTarget(i)
            }
        }
        let c = centre()
        let area = state.area!
        let dist = hypot(c.x - (area.x0 + area.x1) / 2, c.z - (area.z0 + area.z1) / 2)
        state.fade = ramp(dist, FADE_IN.0, FADE_IN.1)
        if allDown {
            state.mode = "ground"
            state.settled = 0
            state.stay = rng.range(GROUND_STAY.0, GROUND_STAY.1)
            state.landings += 1
            state.fade = 1
        }
    }

    private func updateGround(_ dt: Double, _ taxi: Car?) {
        state.settled += dt
        state.stay -= dt
        for i in birds.indices { walk(i, dt) }
        state.fade = 1
        if state.settled < BIRDS_SETTLE_MIN { return }
        if let taxi, !state.area!.roof {
            for bird in birds where hypot(bird.x - taxi.x, bird.z - taxi.z) < BIRDS_STARTLE_RANGE {
                let c = centre()
                takeOff(atan2(-(c.z - taxi.z), c.x - taxi.x) + rng.jitter(0.5))
                return
            }
        }
        if state.stay <= 0 { takeOff() }
    }

    /// Put the whole flock down, in `area` or in a lawn of its choosing.
    func settle(_ area: BirdArea? = nil) {
        if birds.isEmpty { return }
        enter(area ?? pickArea(nil, parks))
        state.mode = "ground"
        state.settled = 0
        state.stay = rng.range(GROUND_STAY.0, GROUND_STAY.1)
        state.fade = 1
        groupVisible = true
        for i in birds.indices {
            let spot = spotIn(state.area!)
            birds[i].x = spot.x
            birds[i].z = spot.z
            birds[i].y = state.standY
            birds[i].yaw = rng.range(0, Double.pi * 2)
            birds[i].roll = 0
            birds[i].pitch = 0
            birds[i].wobble = 0
            birds[i].dwell = rng.range(0, PAUSE.1)
            birds[i].peck = 0
            birds[i].down = true
            birds[i].u = 1
            newTarget(i)
        }
        pose()
    }

    /// main.js L9414: `flock.update(dt, traffic.taxi)`. Only the taxi's `x` and `z` are read.
    func update(_ dt: Double, _ taxi: Car? = nil) {
        if birds.isEmpty { return }
        if state.mode == "gone" {
            state.wait -= dt
            if state.wait <= 0 { beginReturn() }
            return
        }
        state.t += dt
        if state.mode == "ground" { updateGround(dt, taxi) }
        else if state.mode == "up" { updateUp(dt) }
        else { updateIn(dt) }
        pose()
    }

    /// The three pools, by their names in the scene: every bird, always (as the web's buffers are).
    /// While the flock is away `groupVisible` is false, which on the web hides all three through
    /// the `birds` group: a renderer that draws pools without their parent must skip them then.
    func instances() -> [String: InstanceSet] {
        [names[0]: body, names[1]: wings[0], names[2]: wings[1]]
    }
}

/// A flat roof deck (`createBuildings(...).decks`, city/buildings.js), as street.json `birds.decks`
/// has it: its centre, size, height and the furniture standing on it.
struct BirdDeck {
    var cx: Double, cz: Double, cw: Double, cd: Double, deck: Double
    var keep: [BirdRect]

    static func load(_ street: [String: Any]) -> [BirdDeck] {
        typealias J = StreetJSON
        return J.a(J.o(street["birds"])["decks"]).map { v in
            let m = J.o(v)
            return BirdDeck(cx: J.d(m["cx"]), cz: J.d(m["cz"]), cw: J.d(m["cw"]), cd: J.d(m["cd"]), deck: J.d(m["deck"]),
                            keep: J.a(m["keep"]).map { k in
                                let r = J.o(k)
                                return BirdRect(x0: J.d(r["x0"]), x1: J.d(r["x1"]), z0: J.d(r["z0"]), z1: J.d(r["z1"]))
                            })
        }
    }
}

/// How much of an area's walkable interior no furniture stands on, sampled on a 6 x 6 grid.
private func clearShare(_ area: BirdArea) -> Double {
    let inset = area.inset ?? PARK_INSET
    var clear = 0
    for i in 0..<6 {
        for j in 0..<6 {
            let x = area.x0 + inset + ((Double(i) + 0.5) / 6) * (area.x1 - area.x0 - 2 * inset)
            let z = area.z0 + inset + ((Double(j) + 0.5) / 6) * (area.z1 - area.z0 - 2 * inset)
            if !(area.keep ?? []).contains(where: { x > $0.x0 && x < $0.x1 && z > $0.z0 && z < $0.z1 }) { clear += 1 }
        }
    }
    return Double(clear) / 36
}

/// `chooseRoosts(decks, rng, count)`: the flat roofs a flock may land on, as areas. main.js L3196
/// draws it from `makeRng(seed + 155)` (the city's seed: which roofs the pigeons use is the map).
/// The app reads the game's own choice (`BirdPlan.roosts`); this is the same choice made again from
/// the baked decks, traced equal.
func birdChooseRoosts(_ decks: [BirdDeck], _ rng: Rng, count: Int = BIRD_ROOSTS) -> [BirdArea] {
    var roomy = decks
        .filter { $0.cw >= ROOST_MIN && $0.cd >= ROOST_MIN }
        .map { d in
            BirdArea(x0: d.cx - d.cw / 2, x1: d.cx + d.cw / 2, z0: d.cz - d.cd / 2, z1: d.cz + d.cd / 2,
                     y: d.deck, roof: true, inset: ROOF_INSET,
                     keep: d.keep.map { BirdRect(x0: $0.x0 - FURNITURE_PAD, x1: $0.x1 + FURNITURE_PAD, z0: $0.z0 - FURNITURE_PAD, z1: $0.z1 + FURNITURE_PAD) })
        }
        .filter { clearShare($0) >= 0.4 }
    var picked: [BirdArea] = []
    while picked.count < count && !roomy.isEmpty {
        picked.append(roomy.remove(at: rng.int(0, roomy.count - 1)))
    }
    return picked
}

// `parkAreas(layout)` reads the block layout (districts, the central park's halves, pocket parks),
// which the native side does not rebuild: its answer is baked (`BirdPlan.parks`).
