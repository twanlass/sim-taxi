import Foundation
import simd

// game/ambulance.js: a skater goes down hard, and the ambulance comes for them (docs/traffic.md, "The
// ambulance"). Ported line for line; the why of each step is there.
//
// Near the skatepark one of the two skaters hangs up on the end of the rail and does not get up
// (Game/Skaters.swift, `requestSlam` and what follows it). The ambulance, a guest in traffic on the fire
// engine's terms (Game/Fire.swift), stops at the kerb; two paramedics wheel a stretcher across, lift the
// skater on, wheel them back, and drive them to the hospital, where they are wheeled in under EMERGENCY.
// Later, with nobody looking, the skater is back on the deck with a cast.
//
// What the built city knows is baked (Data/street.json `ambulance`, tools/streetstate/ambulance.mjs): where
// the hospital stands and the skatepark's block. The crew, the stretcher and the skater hang off one another
// as they do on the web, so they are `T3Object`s on the same `T3Rig` as the skaters; the ambulance itself is
// plain state that `pose()` writes, as every guest's is.

private let FIRST_WAIT = (40.0, 75.0)
private let REPEAT_WAIT = (200.0, 320.0)
private let SOON_WAIT = 2.0
private let NEAR_PARK = 42.0
private let SLAM_WAIT = 45.0
private let DISPATCH = 5.0
private let RESPONSE_MAX = 50.0
private let HOME_MAX = 120.0
private let RESPONSE_CHASE = 0.6
private let AMB_FADE_TIME = 0.8
private let BACK_AFTER = 50.0
private let BACK_FAR = 48.0
private let PARK_STOP = 8.6
private let HOSPITAL_STOP = 8.1
/// The hospital's emergency door, off the middle of its main building.
private let DOOR = XZ(x: 5.3, z: 1.6)
private let KERB_Y = 0.36

// geometry/ambulance.js.
private let AMB_LEN = 5.6
private let CHASSIS_TOP = 0.78 + CHASSIS_LIFT + 0.4
private let AMB_BACK_X = -AMB_LEN / 2 + 0.06
private let AMB_BOX_X1 = 0.72
private let AMB_FLOOR_Y = CHASSIS_TOP + 0.1
private let AMB_BED_X = (AMB_BACK_X + AMB_BOX_X1 - 0.3) / 2
private let BED_LEN = 2.84
private let BED_ROLL_Y = 1.12
private let BED_FOLD_Y = 0.42
private let FRAME_DROP = 0.26
private let DOOR_SWING = 1.95

private let OUT_X = AMB_BACK_X - 1.3 - BED_LEN / 2 - 0.15
private let END = BED_LEN / 2 + 0.66
private let ROLL_OUT = 2.9
private let ROLL_BACK = 2.3
private let CREW_V = 5.4
private let TURN_RATE = 2.6
private let DOOR_TIME = 0.45
private let SLIDE_TIME = 1.0
private let HOP_TIME = 0.42
private let AMB_LIFT_TIME = 1.1
private let LANE_Z = 2.05
private let PI = Double.pi

private func clamp01(_ v: Double) -> Double { max(0, min(1, v)) }
private func ease(_ t: Double) -> Double { t * t * (3 - 2 * t) }
private func lerp(_ a: Double, _ b: Double, _ k: Double) -> Double { a + (b - a) * k }
private func span(_ t: Double, _ from: Double, _ len: Double) -> Double { ease(clamp01((t - from) / len)) }
private func wrap(_ a: Double) -> Double { atan2(sin(a), cos(a)) }

/// geometry/ambulance.js `PARAMEDICS`: two of the cast's own builds (`suit`, `locs`) in the hospital's uniform.
let PARAMEDICS: [PersonLook] = [
    PersonLook(skin: "#D9A47C", hair: "#3A241A", top: "#2F8F86", legs: "#2C3A4A", shoe: "#1F1D22",
               style: "pony", leg: 1.16, torso: 1.08, arm: 1.05, w: 0.84, d: 0.48, hip: 0.86, headSize: 0.56, limb: 0.22,
               vest: "#E4674A", move: PersonMove(bounce: 0.7, lean: 0.2, sway: 1.1, hop: 0.8)),
    PersonLook(skin: "#6B4430", hair: "#1C1614", top: "#2F8F86", legs: "#2C3A4A", shoe: "#1F1D22",
               style: "short", leg: 1.22, torso: 1.16, arm: 1.1, w: 0.94, d: 0.52, headSize: 0.58, limb: 0.27,
               stripe: "#F6E3BD", vest: "#E4674A", move: PersonMove(bounce: 1.3, lean: 0.12, sway: 1.8, hop: 1.15)),
]

/// The baked half of the module. Nil where the city has no hospital or no skatepark.
struct AmbulanceData {
    struct Bounds { var x0: Double, x1: Double, z0: Double, z1: Double }
    var hospital: XZ, bounds: Bounds
    static func load(_ street: [String: Any]) -> AmbulanceData? {
        typealias J = StreetJSON
        let a = J.o(street["ambulance"])
        guard let h = a["hospital"] as? [String: Any], let b = a["bounds"] as? [String: Any] else { return nil }
        return AmbulanceData(hospital: XZ(x: J.d(h["x"]), z: J.d(h["z"])),
                             bounds: Bounds(x0: J.d(b["x0"]), x1: J.d(b["x1"]), z0: J.d(b["z0"]), z1: J.d(b["z1"])))
    }
}

/// Where the ambulance stops: a lane, and how far along it.
struct AmbulanceStop { var lane: Lane, key: (d: Int, i: Int, j: Int), stopS: Double }
struct AmbulancePlan { var park: AmbulanceStop, home: AmbulanceStop, crossed: Lane, bounds: AmbulanceData.Bounds, door: XZ }

/// The lane of heading `d` nearest (x, z) whose run passes it.
private func laneBy(_ d: Int, _ x: Double, _ z: Double, _ reach: Double, _ stopS: Double) -> AmbulanceStop? {
    let net = cityNet!
    var best: (stop: AmbulanceStop, off: Double)? = nil
    for i in -1...8 {
        for j in -2...9 {
            guard let lane = net.laneByGrid(d, i, j), !lane.degenerate, !isCurvedLane(lane) else { continue }
            let m = lane.path.at(lane.length / 2)
            let off = hypot(m.x - x, m.z - z)
            if off < reach && (best == nil || off < best!.off) { best = (AmbulanceStop(lane: lane, key: (d, i, j), stopS: stopS), off) }
        }
    }
    return best?.stop
}

func planAmbulance(_ park: Skatepark?, _ data: AmbulanceData?) -> AmbulancePlan? {
    guard let park, let data else { return nil }
    let b = data.bounds, h = data.hospital
    guard let kerb = laneBy(DIR.NX, park.x, b.z1 + 2.3, 4, PARK_STOP),
          let home = laneBy(DIR.NZ, h.x + DOOR.x + 8.6, h.z, 4, HOSPITAL_STOP),
          let near = laneBy(DIR.PZ, h.x + DOOR.x + 4.1, h.z, 4, 0), b.z1 - park.z <= 14 else { return nil }
    return AmbulancePlan(park: kerb, home: home, crossed: near.lane, bounds: b, door: XZ(x: h.x + DOOR.x, z: h.z + DOOR.z))
}

/// Where the ambulance's shell stood when it was hit: drawn by the live group (Game/GuestWreck.swift).
final class AmbulanceWreck: GuestWreck {}

/// One of the crew.
final class Paramedic {
    let n: Int, person: Person, root: T3Object
    var x = 0.0, y = 0.0, z = 0.0, yaw = 0.0, cadence: Double, speed = 0.0
    var dodging = false
    var hop: Double? = nil
    var home = XZ(x: 0, z: 0)
    /// How far short of their post. Not a number until they have been sent to one (the web's `undefined`).
    var lag = Double.nan
    var grip = 0.0, busy = false
    var into: (x: Double, z: Double, y: Double)? = nil
    var dodge: Dodger! = nil
    init(_ n: Int, _ look: PersonLook) {
        self.n = n
        person = Person(look: look)
        root = T3Object("paramedic-\(n)")
        root.add(person.group)
        cadence = Double(n) * 2
        dodge = Dodger(person: person, onEnd: { [unowned self] p in x = p.x; z = p.z; yaw = p.yaw })
    }
}

/// geometry/ambulance.js `createStretcher`.
final class Stretcher {
    let group = T3Object("stretcher"), bed = T3Object("stretcher-top"), blanket = T3Object("stretcher-blanket")
    private let legs = [T3Object("stretcher-legs"), T3Object("stretcher-legs")], wheels = T3Object("stretcher-wheels")
    init() {
        bed.add(T3Object("stretcher-bed"))
        bed.add(blanket)
        for (k, leg) in legs.enumerated() {
            leg.position.x = (k == 0 ? -1 : 1) * (BED_LEN / 2 - 0.45)
            group.add(leg)
        }
        group.add(bed)
        group.add(wheels)
        setHeight(BED_ROLL_Y)
    }
    /// The mattress's top at `y`, the wheels reaching down to `floor`.
    func setHeight(_ y: Double, _ floor: Double = 0) {
        bed.position.y = y
        wheels.position.y = floor
        let drop = max(0.02, y - FRAME_DROP + 0.04 - (floor + 0.15))
        for leg in legs { leg.position.y = y - FRAME_DROP + 0.04; leg.scale.y = drop }
    }
    /// A figure on it, face up, head on the pillow.
    func lay(_ holder: T3Object, _ height: Double = 2.66) {
        holder.quaternion = T3Quat(basisX: T3Vec(0, 0, 1), T3Vec(1, 0, 0), T3Vec(0, 1, 0))
        holder.position = T3Vec(-height / 2 + 0.02, 0.24, 0)
        bed.add(holder)
    }
}

final class AmbulanceState {
    /// waiting, asked, coming, unload, out, lift, back, stow, home, arrive, inside (game/ambulance.js).
    var phase = "waiting"
    var t = 0.0, cooldown = 0.0
    var truck: Car? = nil
    /// Parked at the hospital, its lane shut.
    var resting = false
    var fade = 0.0, fading = 0.0, doors = 0.0, flash = 0.0
    /// The skater off the skatepark, aboard or at the hospital, and when they may come back.
    var patient: SkaterRider? = nil
    var aboard = false, backIn = 0.0
    var called = false
    struct Point { var x: Double, z: Double, yaw: Double? = nil }
    var way: [Point] = [], leg = 0
    var x = 0.0, z = 0.0, yaw = 0.0
    var y: Double? = nil
    var knock: (vx: Double, vz: Double, spin: Double)? = nil
    var calls = 0, pickups = 0, delivered = 0, knocked = 0
}

final class Ambulance: TapedGuest {
    let state = AmbulanceState()
    let plan: AmbulancePlan?
    let crew = PARAMEDICS.enumerated().map { Paramedic($0.offset, $0.element) }
    let bed = Stretcher()
    let people = T3Object("ambulance-crew")

    private typealias Point = AmbulanceState.Point
    private struct Post { var x: Double, z: Double, yaw: Double, grip = 0.0 }
    private struct Lift {
        var pos0: T3Vec, quat0: T3Quat, pose: PoseSnap, boardPos: T3Vec, boardQuat: T3Quat, pos: T3Vec, quat: T3Quat
    }
    private var lift: Lift? = nil
    private let rng: Rng, traffic: Traffic, skaters: Skaters, watch: TaxiWatch?
    private let blocked: () -> Bool
    private var taxi: Car { traffic.taxi }
    private var park: Skatepark { skaters.park! }

    // --- The ambulance's pose (geometry/ambulance.js `createAmbulanceMesh`), in doubles -----------------
    private(set) var vanPosition = SIMD3<Double>(0, 0, 0)
    private(set) var vanQuaternion = identityQ
    private(set) var shellVisible = false
    private(set) var wheelAngle = 0.0
    private(set) var doorYaw = [0.0, 0.0]
    private(set) var podVisible = [false, false, false, false]
    let group: KitNode?
    private let shell: KitNode?, wheels: [KitNode], doors: [KitNode], pods: [KitNode], faders: [KitNode]
    private let kit: Kit?

    init(kit: Kit?, data: AmbulanceData?, rng: Rng, traffic: Traffic, skaters: Skaters, watch: TaxiWatch?,
         blocked: @escaping () -> Bool = { false }, soon: Bool = false) {
        self.kit = kit; self.rng = rng; self.traffic = traffic; self.skaters = skaters; self.watch = watch; self.blocked = blocked
        plan = planAmbulance(skaters.park, data)
        let g = kit?.node("ambulance")
        group = g
        func find(_ name: String) -> KitNode? { g.flatMap { kit?.node(name, under: $0) } }
        shell = find("ambulance-shell")
        wheels = ["ambulance-wheel-0", "ambulance-wheel-1"].compactMap(find)
        doors = ["ambulance-door-0", "ambulance-door-1"].compactMap(find)
        pods = (0..<4).compactMap { find("ambulance-pod-\($0)") }
        faders = ["ambulance-body"].compactMap(find) + wheels + doors + pods
        people.add(bed.group)
        for c in crew { people.add(c.root) }
        people.visible = false
        state.cooldown = soon ? SOON_WAIT : rng.range(FIRST_WAIT.0, FIRST_WAIT.1)
    }

    /// The crew and the stretcher, on the rig the skaters are on: one of those rides in the ambulance.
    func bind(_ rig: T3Rig) -> [String] {
        guard let root = rig.kit.node("ambulance-crew") else { return ["ambulance-crew"] }
        return rig.bind(people, to: root)
    }

    private func setPhase(_ phase: String) {
        state.phase = phase
        state.t = 0
        // Nobody drops in on top of the crew.
        skaters.hold(["coming", "unload", "out", "lift", "back"].contains(phase))
    }

    // --- The ground -----------------------------------------------------------------------------------
    private func groundAt(_ x: Double, _ z: Double) -> Double {
        if onSkatepark(park, x, z) { return SKATE_TOP_Y }
        let b = plan!.bounds, door = plan!.door
        if x > b.x0 && x < b.x1 && z > b.z0 && z < b.z1 { return KERB_Y }
        return abs(z - door.z) < 8 && x < door.x + 1.85 && x > door.x - 12 ? KERB_Y : 0
    }

    // --- The ambulance on the road ----------------------------------------------------------------------
    private func wreck() -> AnyObject? {
        let shell = AmbulanceWreck(position: vanPosition, quaternion: vanQuaternion)
        shellVisible = false
        lastWreck = shell
        return shell
    }

    private func enter(_ near: XZ, tries: Int = 1, accept: ((Lane, Double) -> Bool)? = nil) -> Car? {
        guard let truck = traffic.enterGuest(near: near, accept: accept, tries: tries) else { return nil }
        traffic.wearSkin(truck, { [unowned self] pos, quat, car in
            vanPosition = pos; vanQuaternion = quat; wheelAngle = car.wheelAngle
        }, tapeRoot)
        truck.guestWreck = { [unowned self] in self.wreck() }
        lastWreck = nil         // one group: the next call takes it back from a wreck still lying
        truck.route = []
        vanPosition = SIMD3(truck.x, 0, truck.z)
        shellVisible = true
        state.truck = truck
        return truck
    }

    private func retire() {
        if let truck = state.truck { traffic.retireGuest(truck) }
        state.truck = nil
        state.resting = false
        shellVisible = false
        setLights(nil)
        shut(nil)
    }

    /// Shut the lane it is standing in to anybody else, and price it for the taxi. Nil opens it again.
    private func shut(_ stop: AmbulanceStop?, _ also: Lane? = nil) {
        let ids = (stop.map { [$0.lane.id] } ?? []) + (also.map { [$0.id] } ?? [])
        setClosedLanes(ids, "ambulance")
        setHazardLanes(ids, "ambulance")
    }

    /// Stood at the hospital between calls. Only ever put there out of sight.
    private func rest() {
        let home = plan!.home, lane = home.lane
        let at = lane.path.at(home.stopS)
        if hypot(at.x - taxi.x, at.z - taxi.z) < SPAWN_CLEARANCE { return }
        guard let truck = enter(XZ(x: at.x, z: at.z), tries: 4, accept: { l, _ in l === lane }) else { return }
        truck.s = home.stopS; truck.v = 0; truck.x = at.x; truck.z = at.z; truck.roadblock = .infinity
        state.resting = true
        state.fade = 1
        shut(home)
    }

    /// The lanes a route of a few legs onto `goal` starts from.
    private func upstream(_ goal: Lane, _ legs: Int) -> Set<String> {
        var front: Set<String> = [goal.id]
        var seen = front
        for _ in 0..<legs {
            front = Set(cityNet!.lanes.filter { l in !seen.contains(l.id) && l.onward.contains { front.contains($0) } }.map { $0.id })
            seen.formUnion(front)
        }
        seen.remove(goal.id)
        return seen
    }

    private func dispatch() -> Bool {
        if state.truck != nil { retire() }
        let p = plan!.park.lane.path.at(plan!.park.stopS), at = XZ(x: p.x, z: p.z)
        var truck: Car? = nil
        for legs in [2, 3, 4, 6] {
            let lanes = upstream(plan!.park.lane, legs)
            truck = enter(at, accept: { l, _ in lanes.contains(l.id) })
            if truck != nil { break }
        }
        if truck == nil { truck = enter(at) }
        guard let truck else { return false }
        truck.chase = RESPONSE_CHASE
        truck.onCall = true
        state.fade = 0
        state.fading = 1
        state.calls += 1
        return true
    }

    /// Towards `stop`, and the pedal down and held once it is within braking distance. True when stood there.
    private func driveTo(_ stop: AmbulanceStop) -> Bool {
        let truck = state.truck!
        if truck.roadblock > 0 { return truck.v < 0.05 }
        if truck.lane === stop.lane && truck.state == "drive" && truck.s <= stop.stopS + 0.5 {
            if truck.s + stopDistance(truck.v) >= stop.stopS { truck.roadblock = .infinity }
            return false
        }
        if !truck.route.isEmpty { return false }
        if let route = findRouteOnto(planOrigin(truck), (i: stop.key.i, j: stop.key.j), stop.key.d, .service), !route.isEmpty {
            truck.route = route
            truck.routeConsumed = false
        }
        return false
    }

    private func stand(_ stop: AmbulanceStop, _ also: Lane? = nil) {
        state.truck!.chase = 0
        state.truck!.onCall = false
        shut(stop, also)
    }

    private func pullAway() {
        let truck = state.truck!
        truck.roadblock = 0
        truck.braking = false
        truck.route = []
        truck.chase = RESPONSE_CHASE
        truck.onCall = true
        shut(nil)
    }

    // --- The stretcher and the crew ---------------------------------------------------------------------
    /// A point `along` the ambulance and `across` it, in the world.
    private func offVan(_ along: Double, _ across: Double = 0) -> XZ {
        let t = state.truck!
        return XZ(x: t.x + cos(t.yaw) * along + sin(t.yaw) * across, z: t.z - sin(t.yaw) * along + cos(t.yaw) * across)
    }
    /// And off the middle of the bed: its ends, and the far side of it.
    private func offBed(_ along: Double, _ across: Double = 0) -> XZ {
        XZ(x: state.x + cos(state.yaw) * along + sin(state.yaw) * across,
           z: state.z - sin(state.yaw) * along + cos(state.yaw) * across)
    }

    /// `k` 0 in the back of the ambulance, 1 stood on the road behind it with its legs down.
    private func slide(_ k: Double) {
        let at = offVan(lerp(AMB_BED_X, OUT_X, k))
        state.x = at.x
        state.z = at.z
        state.yaw = state.truck!.yaw
        let ground = groundAt(at.x, at.z)
        bed.setHeight(lerp(AMB_FLOOR_Y + BED_FOLD_Y, ground + BED_ROLL_Y, span(k, 0.72, 0.28)),
                      lerp(AMB_FLOOR_Y, ground, span(k, 0.5, 0.4)))
        bed.group.position = T3Vec(at.x, 0, at.z)
        bed.group.rotation.y = state.yaw
    }

    /// Roll along `way`. `lead` is which end goes first: 1 the head, -1 the feet. True at the end of it.
    private func roll(_ dt: Double, _ speed: Double, _ lead: Double) -> Bool {
        if let watch, state.knock == nil, underTaxi(state.x, state.z, watch) != nil {
            // Hit: off it goes the way the taxi was going, turning as it rolls.
            let spin = rng.range(1.5, 4)
            state.knock = (watch.vx * 0.9, watch.vz * 0.9, spin * (rng.chance(0.5) ? 1 : -1))
            state.knocked += 1
        }
        var done = false
        if var k = state.knock {
            let keep = exp(-1.5 * dt)
            state.x += k.vx * dt
            state.z += k.vz * dt
            state.yaw = wrap(state.yaw + k.spin * dt)
            k.vx *= keep; k.vz *= keep; k.spin *= keep
            state.knock = hypot(k.vx, k.vz) < 0.35 ? nil : k
        } else if state.leg >= state.way.count {
            done = true
        } else if crew.allSatisfy({ !$0.dodging && $0.lag < 0.9 }) {
            let to = state.way[state.leg]
            let dx = to.x - state.x, dz = to.z - state.z
            let d = hypot(dx, dz)
            let want = to.yaw ?? atan2(-dz * lead, dx * lead)
            let off = wrap(want - state.yaw)
            // Swinging round to face the way it is going slows it down; the last turn is made on the spot.
            let step = speed * clamp01(1.15 - abs(off) * 0.55) * dt
            state.yaw = wrap(state.yaw + jsSign(off) * min(abs(off), TURN_RATE * dt))
            if d <= max(step, 0.03) {
                state.x = to.x
                state.z = to.z
                if to.yaw == nil || abs(off) < 0.03 { state.leg += 1 }
            } else {
                state.x += (dx / d) * step
                state.z += (dz / d) * step
            }
            if state.leg >= state.way.count { done = true }
        }
        let y = groundAt(state.x, state.z)
        state.y = lerp(state.y ?? y, y, clamp01(dt * 9))
        bed.setHeight(state.y! + BED_ROLL_Y, state.y!)
        bed.group.position = T3Vec(state.x, 0, state.z)
        bed.group.rotation.y = state.yaw
        return done
    }

    /// Where each of them belongs beside the bed, and which way they look: the way it is going, both of them.
    private func posts(_ lead: Double) -> [Post] {
        crew.map { c in
            let end: Double = c.n == 0 ? 1 : -1
            let p = offBed(end * END)
            return Post(x: p.x, z: p.z, yaw: atan2(cos(state.yaw) * lead, -sin(state.yaw) * lead), grip: end == lead ? -1 : 1)
        }
    }

    /// Out of the back: an arc between the floor and the road.
    private func hopOut(_ c: Paramedic, _ k: Double) {
        let a = offVan(AMB_BACK_X + 0.5, 0)
        // The one at the far end jumps down beside the door and runs round; nobody goes through the bed.
        let b = c.n == 0 ? offVan(OUT_X + END, 0) : offVan(AMB_BACK_X - 0.9, 0.9)
        c.x = lerp(a.x, b.x, k)
        c.z = lerp(a.z, b.z, k)
        c.y = lerp(AMB_FLOOR_Y, groundAt(b.x, b.z), k) + 0.45 * sin(PI * k)
        c.yaw = state.truck!.yaw + PI / 2 + PI
        c.hop = k
        c.lag = 0
        c.home = XZ(x: c.x, z: c.z)
    }

    /// Walk `c` to its post, out of the taxi's way first. `grip` holds the bar it is standing at.
    private func walkTo(_ c: Paramedic, _ post: Post, _ dt: Double, grip: Double = 0, busy: Bool = false) {
        c.home = XZ(x: post.x, z: post.z)
        c.hop = nil
        if c.dodging { return }
        let dx = post.x - c.x, dz = post.z - c.z
        let d = hypot(dx, dz)
        let step = min(d, CREW_V * dt)
        c.lag = d - step
        if d > 1e-4 { c.x += (dx / d) * step; c.z += (dz / d) * step }
        c.speed = lerp(c.speed, dt > 0 ? step / dt : 0, clamp01(dt * 10))
        let far = c.lag > 0.5
        let want = far ? atan2(dx, dz) : post.yaw
        c.yaw = wrap(c.yaw + wrap(want - c.yaw) * clamp01(dt * 11))
        c.y = lerp(c.y, groundAt(c.x, c.z), clamp01(dt * 12))
        c.grip = far ? 0 : grip
        c.busy = busy
    }

    private func poseCrew(_ c: Paramedic) {
        if !c.root.visible { return }
        if c.dodging { let p = c.dodge.position(); c.dodge.apply(c.root, groundAt(p.x, p.z)); return }
        let person = c.person, root = c.root
        root.position = T3Vec(c.x, c.y, c.z)
        root.rotation.y = c.yaw
        person.rest()
        if let hop = c.hop, hop < 1 {
            _ = person.walk(1.2, 0)
            bendLimbs(person, 0.9, 0.5, -0.5, -0.5)
        } else if c.speed > 0.35 {
            root.position.y += person.walk(c.cadence, 0)
        } else {
            person.stand(state.flash, PersonStand(phase: Double(c.n) * 2))
        }
        if c.grip != 0 {
            // Hands on the bar: ahead of the one pushing, behind the one pulling.
            for (arm, fore, side) in [(person.armL, person.foreL, -1.0), (person.armR, person.foreR, 1.0)] {
                arm.rotation = T3Vec(c.grip > 0 ? -0.75 : 0.5, 0, side * 0.04)
                fore.rotation = T3Vec(c.grip > 0 ? -0.3 : -0.05, 0, 0)
            }
        }
        if c.busy {
            // Down over the skater, both hands on them.
            person.chest.rotation = T3Vec(0.75, 0, 0)
            bendLimbs(person, 0.5, 0.5, -0.35, -0.35)
            person.legL.rotation = T3Vec(-0.3, 0, -0.08)
            person.legR.rotation = T3Vec(-0.3, 0, 0.08)
            for arm in [person.armL, person.armR] { arm.rotation = T3Vec(-1.25 + 0.15 * sin(state.flash * 7 + Double(c.n)), 0, 0) }
            person.group.position.y -= 0.06
        }
    }

    // --- The skater ---------------------------------------------------------------------------------------
    /// From where they sit to flat on the bed: the figure, then the blanket, with the board across their knees.
    private func startLift(_ r: SkaterRider) {
        skaters.takeAway(r)
        state.patient = r
        state.aboard = true
        state.pickups += 1
        people.updateMatrixWorld()
        bed.bed.attach(r.bodyRoot)
        bed.bed.attach(r.holder)
        let pos0 = r.bodyRoot.position, quat0 = r.bodyRoot.quaternion, pose = PoseSnap(r.person)
        bed.lay(r.bodyRoot)
        lift = Lift(pos0: pos0, quat0: quat0, pose: pose, boardPos: r.holder.position, boardQuat: r.holder.quaternion,
                    pos: r.bodyRoot.position, quat: r.bodyRoot.quaternion)
    }

    private let boardAt = T3Vec(-0.72, 0.46, 0), boardQuat = T3Quat(euler: T3Vec(0, 0.18, 0))
    private func lifting(_ k: Double) {
        let r = state.patient!, l = lift!
        let a = ease(clamp01(k / 0.75))
        r.bodyRoot.position = t3Lerp(l.pos0, l.pos, a)
        r.bodyRoot.position.y += 0.5 * sin(PI * a)
        r.bodyRoot.quaternion = l.quat0.slerp(l.quat, a)
        r.person.rest()
        r.person.stand(0)
        l.pose.blend(r.person, a)
        let b = ease(clamp01((k - 0.35) / 0.65))
        r.holder.position = t3Lerp(l.boardPos, boardAt, b)
        r.holder.position.y += 0.9 * sin(PI * b)
        r.holder.quaternion = l.boardQuat.slerp(boardQuat, b)
        bed.blanket.visible = k > 0.72
    }

    private func handBack() {
        guard let r = state.patient else { return }
        skaters.bringBack(r)
        state.patient = nil
        state.aboard = false
        bed.blanket.visible = false
    }

    /// The ambulance is gone from under it, wrecked or given up on: everybody off the board at once.
    private func callOff() {
        skaters.cancelSlam()
        if let hurt = skaters.hurt() { skaters.walkItOff(hurt.rider) }
        if state.aboard { state.backIn = 20 }
        state.aboard = false
        people.visible = false
        shut(nil)
        if state.truck?.crashed == true { state.truck = nil }
        retire()
        done()
    }

    private func done() {
        setPhase("waiting")
        state.called = false
        state.cooldown = rng.range(REPEAT_WAIT.0, REPEAT_WAIT.1)
    }

    // --- Frame ----------------------------------------------------------------------------------------------
    /// Doors, stretcher and crew out of the back over the first couple of seconds. True when stood ready to go.
    private func comeOut(_ t: Double, _ dt: Double, _ lead: Double) -> Bool {
        people.visible = true
        bed.blanket.visible = state.aboard
        state.doors = span(t, 0, DOOR_TIME)
        let slid = span(t, DOOR_TIME + 0.35, SLIDE_TIME)
        slide(slid)
        state.y = groundAt(state.x, state.z)
        let near = crew[0], far = crew[1]
        let at = posts(lead)
        let farT = t - DOOR_TIME * 0.8
        far.root.visible = farT > 0
        if farT < HOP_TIME { hopOut(far, clamp01(farT / HOP_TIME)) }
        else if slid < 0.98 {
            let p = offVan(OUT_X + 0.4, 1.35)
            walkTo(far, Post(x: p.x, z: p.z, yaw: state.truck!.yaw + PI), dt)
        } else { walkTo(far, at[1], dt) }
        let nearT = t - DOOR_TIME - 0.35 - SLIDE_TIME
        near.root.visible = nearT > 0
        if nearT < HOP_TIME { hopOut(near, clamp01(nearT / HOP_TIME)) } else { walkTo(near, at[0], dt) }
        return nearT > HOP_TIME + 0.1 && crew.allSatisfy { !$0.dodging && $0.lag < 0.3 }
    }

    /// And back in again.
    private func goIn(_ t: Double, _ dt: Double) -> Bool {
        slide(1 - span(t, 0.3, SLIDE_TIME))
        let near = crew[0], far = crew[1]
        if t < 0.3 + SLIDE_TIME {
            // The one between the bed and the doors steps out of its way, then they follow it in.
            let wait = offVan(AMB_BACK_X - 1.0, -1.35)
            walkTo(near, Post(x: wait.x, z: wait.z, yaw: atan2(state.x - near.x, state.z - near.z)), dt)
            let p = offBed(-END)
            walkTo(far, Post(x: p.x, z: p.z, yaw: atan2(cos(state.yaw), -sin(state.yaw))), dt, grip: 1)
        } else {
            for (c, from) in [(far, 0.3 + SLIDE_TIME), (near, 0.5 + SLIDE_TIME)] {
                let k = clamp01((t - from) / HOP_TIME)
                if c.dodging || k <= 0 { continue }
                let into = c.into ?? (c.x, c.z, c.y)
                c.into = into
                let a = offVan(AMB_BACK_X + 0.5)
                c.x = lerp(into.x, a.x, k)
                c.z = lerp(into.z, a.z, k)
                c.y = lerp(into.y, AMB_FLOOR_Y, ease(k)) + 0.4 * sin(PI * k)
                c.yaw = state.truck!.yaw + PI / 2
                c.hop = k
                c.root.visible = k < 1
            }
        }
        let end = 0.6 + SLIDE_TIME + HOP_TIME
        state.doors = 1 - span(t, end, DOOR_TIME)
        return t > end + DOOR_TIME
    }

    private func startWay(_ points: [Point]) {
        state.way = points
        state.leg = 0
        state.knock = nil
    }

    private func wayToSkater(_ hx: Double, _ hz: Double) -> [Point] {
        let b = plan!.bounds
        let x = b.x1 - 1.15
        // In over the kerb at the corner, up the walk past the slab, and across the flat in front of the ramp.
        let z = park.z + LANE_Z
        let last = Point(x: min(hx + 1.0, x - 1.5), z: abs(hz - z) > 1.6 ? hz : z, yaw: 0)
        return [Point(x: x + 0.1, z: b.z1 - 0.2), Point(x: x, z: b.z1 - 2.4), Point(x: x, z: z + 0.9), Point(x: x - 1.4, z: z),
                Point(x: last.x, z: z), last]
    }

    private func rollWithCrew(_ dt: Double, _ speed: Double, _ lead: Double) -> Bool {
        let there = roll(dt, speed, lead)
        for (n, p) in posts(lead).enumerated() { walkTo(crew[n], p, dt, grip: p.grip) }
        return there
    }

    private func step(_ dt: Double) {
        let truck = state.truck, t = state.t, plan = self.plan!
        func far(_ r: Double) -> Bool { hypot(taxi.x - park.x, taxi.z - park.z) > r }
        switch state.phase {
        case "waiting":
            if truck == nil { rest() }
            if state.patient != nil && !state.aboard {
                state.backIn -= dt
                if state.backIn <= 0 && far(BACK_FAR) { handBack() }
            }
            if blocked() || state.patient != nil { return }
            state.cooldown -= dt
            if state.cooldown <= 0 && hypot(taxi.x - park.x, taxi.z - park.z) < NEAR_PARK && skaters.requestSlam(0, 1) { setPhase("asked") }
        case "asked":
            if skaters.hurt() != nil { setPhase("coming") }
            else if t > SLAM_WAIT { skaters.cancelSlam(); setPhase("waiting"); state.cooldown = 10 }
        case "coming":
            if !state.called {
                if t > DISPATCH && dispatch() { state.called = true }
            } else if driveTo(plan.park) {
                stand(plan.park)
                setPhase("unload")
            }
            if t > RESPONSE_MAX { callOff() }
        case "unload":
            let hurt = skaters.hurt()
            if comeOut(t, dt, -1), let hurt { startWay(wayToSkater(hurt.x, hurt.z)); setPhase("out") }
        case "out":
            let hurt = skaters.hurt()
            let there = rollWithCrew(dt, ROLL_OUT, -1)
            guard let hurt else { callOff(); return }
            if there {
                // They may have had to shift since. Go to where they are now.
                if hypot(hurt.x - state.x, hurt.z - state.z) > 2.2 { startWay(wayToSkater(hurt.x, hurt.z)) }
                else if hurt.ready { startLift(hurt.rider); setPhase("lift") }
            }
        case "lift":
            let k = clamp01((t - 0.5) / AMB_LIFT_TIME)
            // One either side of them, off the end of the bed.
            let side = [offBed(-0.1, 1.15), offBed(-END - 0.1, -0.1)]
            for (n, c) in crew.enumerated() {
                walkTo(c, Post(x: side[n].x, z: side[n].z, yaw: atan2(state.x - side[n].x, state.z - side[n].z)), dt, busy: k < 0.95 && c.speed < 1)
            }
            lifting(k)
            if t > 0.5 + AMB_LIFT_TIME + 0.35 {
                let end = offVan(OUT_X), b = plan.bounds
                let x = b.x1 - 1.15
                startWay([Point(x: x - 1.2, z: state.z), Point(x: x, z: state.z + 1.2), Point(x: x, z: b.z1 - 2.4),
                          Point(x: x + 0.1, z: b.z1 - 0.2), Point(x: end.x, z: end.z, yaw: truck!.yaw)])
                setPhase("back")
            }
        case "back":
            let there = rollWithCrew(dt, ROLL_BACK, 1)
            if there && crew.allSatisfy({ !$0.dodging }) { for c in crew { c.into = nil }; setPhase("stow") }
        case "stow":
            if goIn(t, dt) { people.visible = false; pullAway(); setPhase("home") }
        case "home":
            if driveTo(plan.home) { stand(plan.home, plan.crossed); setPhase("arrive") }
            else if t > HOME_MAX { state.fading = -1; if state.fade <= 0 { arrived() } }
        case "arrive":
            if comeOut(t, dt, 1) {
                let d = plan.door
                startWay([Point(x: d.x + 6.4, z: d.z + 3.0), Point(x: d.x + 2.6, z: d.z + 0.3), Point(x: d.x - 2.8, z: d.z)])
                setPhase("inside")
            }
        default: // inside
            if rollWithCrew(dt, ROLL_BACK, 1) { people.visible = false; state.doors = 0; state.resting = true; shut(plan.home); arrived() }
        }
    }

    private func arrived() {
        if !state.resting { retire() }
        people.visible = false
        state.aboard = false
        state.delivered += 1
        state.backIn = BACK_AFTER
        done()
    }

    /// After `traffic.update` and the fire's.
    func update(_ dt: Double) {
        if plan == nil || dt <= 0 { return }
        state.t += dt
        state.flash += dt
        if state.truck?.crashed == true { callOff() }
        let onFoot = people.visible
        for c in crew {
            c.cadence += dt * (2.5 + 2.6 * c.speed)
            // Out of the taxi's way, except while they are in the air between the road and the ambulance.
            if let watch, onFoot, c.root.visible, c.hop == nil || c.hop! >= 1 {
                c.dodging = c.dodge.update(dt, c.x, c.z, c.yaw, watch, DodgeEnv(home: { (c.home.x, c.home.z) }))
            } else { c.dodging = false }
            if c.dodging { let p = c.dodge.position(); c.x = p.x; c.z = p.z; c.lag = 9; c.speed = 0 }
        }
        step(dt)
        if people.visible { for c in crew { poseCrew(c) } }

        if state.fading != 0 {
            state.fade = clamp01(state.fade + state.fading * dt / AMB_FADE_TIME)
            if state.fade == 1 && state.fading > 0 { state.fading = 0 }
        }
        doorYaw = [-DOOR_SWING * state.doors, DOOR_SWING * state.doors]
        let lit = state.truck != nil && !["waiting", "asked", "inside"].contains(state.phase) && state.fade > 0.5
        setLights(lit ? (sirenOn(state.flash) ? 1 : 0) : nil)
    }

    private func setLights(_ beat: Int?) { for i in 0..<4 { podVisible[i] = beat.map { (i + $0) % 2 == 0 } ?? false } }

    /// What the web writes to the ambulance's meshes each frame; the crew go on with the skaters' rig.
    func pose() {
        group?.streetSet(position: vanPosition)
        group?.streetSet(quaternion: vanQuaternion)
        shell?.visible = shellVisible
        for w in wheels { w.setEuler(0, wheelAngle, 0) }
        for (k, d) in doors.enumerated() { d.setEuler(0, doorYaw[k], 0) }
        for (k, p) in pods.enumerated() { p.visible = podVisible[k] }
        for node in faders { node.dissolve = true; node.opacity = Float(state.fade) }
        painter?.pose(lastWreck)
    }

    /// The last shell handed to the crash (`guestWreck`), its lamps out.
    private(set) var lastWreck: AmbulanceWreck? = nil
    private lazy var painter = GuestWreckPainter(kit: kit, group: group, shell: shell, hidden: pods)

    /// The replay's tape over the ambulance's group: the group, the shell, the wheels, the doors and the lamps.
    var tapeRoot: AnyObject { group ?? self }
    private(set) lazy var tapeParts: [GuestTapePart] = [
        .pose({ [unowned self] in vanPosition }, { [unowned self] in vanPosition = $0 },
              { [unowned self] in vanQuaternion }, { [unowned self] in vanQuaternion = $0 }),
        .shown({ [unowned self] in shellVisible }, { [unowned self] in shellVisible = $0 }),
        .turn(1, { [unowned self] in wheelAngle }, { [unowned self] in wheelAngle = $0 }),
        .turn(1, { [unowned self] in doorYaw[0] }, { [unowned self] in doorYaw[0] = $0 }),
        .turn(1, { [unowned self] in doorYaw[1] }, { [unowned self] in doorYaw[1] = $0 }),
    ] + (0..<4).map { k in .shown({ [unowned self] in podVisible[k] }, { [unowned self] in podVisible[k] = $0 }) }

    /// Anything on the go: a skater down, or the ambulance out on a call.
    func active() -> Bool { !["waiting", "asked"].contains(state.phase) }
}
