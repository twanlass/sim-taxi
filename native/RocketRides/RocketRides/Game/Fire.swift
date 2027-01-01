import Foundation
import simd

// game/fire.js: a building on fire, and the engine that comes and puts it out (docs/traffic.md,
// "the building fire"). The engine is a car in traffic (`enterGuest`): it drives to the fire, stops
// in its lane with the cars behind it queueing, puts its ladder up and plays water on the wall.
//
// What the built city knows is baked (Data/street.json `fire`, tools/streetstate/fire.mjs): the
// built blocks in the layout's own order, the pools' colours, and where the turntable and the nozzle
// sit on the engine. The sites themselves are found at run time, from the sightline field
// (Game/Sightline.swift) and the lanes that are open at that moment. Routing is Game/Route.swift.
//
// Not ported: `?fire=soon` is a parameter here (`soon`) but nothing sets it on the default path;
// `warmWreckOf` (a shader warm-up) and `markOccluder` (the AO list) are the renderer's.

// Seconds to the first fire of a run, and between one engine leaving and the next fire.
private let FIRST_WAIT = (35.0, 60.0)
private let REPEAT_WAIT = (110.0, 170.0)
private let SOON_WAIT = 3.0
// No site this time (the taxi is somewhere with nothing in the band): ask again this soon.
private let RETRY_WAIT = 4.0
// The flames take this long to reach full height, and the engine is called this long after.
private let IGNITE = 2.6
private let DISPATCH = 2.2
// If nobody has got there by now the fire burns itself out.
private let RESPONSE_MAX = 55.0
private let BURN_OUT = 6.0
private let RIG = 1.4
private let EXTINGUISH = 7.0
private let SMOULDER = 3.2
private let EXIT_REACH = 8.0
private let LEAVE_MAX = 30.0
private let FIRE_FADE_TIME = 0.8
// The squall: no fire where rain is due within RAIN_LEAD seconds, and rain over RAIN_CLEAR douses
// one, a full downpour in RAIN_DOUSE seconds.
private let RAIN_LEAD = 20.0
private let RAIN_CLEAR = 0.02
private let RAIN_DOUSE = 2.5
// How hard the engine drives there, as `car.chase`.
private let RESPONSE_CHASE = 0.6
// How many lanes back from the fire's lane the engine may enter, tried in this order.
private let UPSTREAM_LEGS = [2, 3, 4, 6]
// A site is this far from the taxi: near enough to see, not on top of it.
private let SITE_NEAR = 14.0
private let SITE_FAR = 46.0
private let SITE_IDEAL = 28.0
private let MIN_HEIGHT = 3.6
private let SOLID = 2.5
private let FACADE_REACH = 8.5
private let FIRE_W = 3.2
private let LADDER_PITCH = 0.5
private let WATER_G = 14.0
private let WATER_RATE = 150.0
private let AIM_UP = 0.72
private let MAX_FLAMES = 160
private let MAX_SMOKE = 90
private let MAX_WATER = 220

private func clamp01(_ v: Double) -> Double { max(0, min(1, v)) }
private func smoothstep(_ t: Double) -> Double { t * t * (3 - 2 * t) }

/// What a pool's `look` answers for one mote.
private struct FireLook { var size = 0.0, alpha = 0.0, color = SIMD3<Double>(1, 1, 1) }

/// `createPool`: a ring of motes in one instanced mesh. The web keeps every per-mote number in a
/// Float32Array and does its arithmetic in doubles, so each store here rounds to Float the same way.
// LOOK: the pools' material multiplies its alpha by the per-instance `aAlpha` (`patchAlpha` /
// `instanceAlpha`); flames are additive, unlit and in the bloom as 'flame' (`markEmissive`), smoke
// is lit and flat-shaded, water unlit; none writes depth. renderOrder 6, 5, 6.
final class FirePool {
    let max: Int
    private let gravity: Double, drag: Double
    private let rng: Rng
    private var age: [Float], life: [Float]
    fileprivate(set) var px: [Float], py: [Float], pz: [Float]
    private var vx: [Float], vy: [Float], vz: [Float], spin: [Float]
    fileprivate(set) var kind: [UInt8]
    private var next = 0
    private(set) var live = 0
    /// The mesh's instances: `max` of them always, a dead mote at scale 0.
    private(set) var set = InstanceSet()
    fileprivate var look: (Int, Double, inout FireLook) -> Void = { _, _, _ in }
    private var out = FireLook()
    /// The web poses every mote through one `dummy` Object3D, and a mote that expires is written at
    /// scale 0 *where the dummy last stood* (the last live mote posed before it): a zero matrix
    /// with that translation. Kept so the instance buffer is the web's, float for float.
    private var dummy = SIMD3<Double>(0, 0, 0)

    fileprivate init(rng: Rng, max: Int, gravity: Double = 0, drag: Double = 0) {
        self.rng = rng; self.max = max; self.gravity = gravity; self.drag = drag
        let zeros = [Float](repeating: 0, count: max)
        age = zeros; life = zeros; px = zeros; py = zeros; pz = zeros; vx = zeros; vy = zeros; vz = zeros; spin = zeros
        kind = [UInt8](repeating: 0, count: max)
        set.count = max
        set.alphas = zeros
        for k in 0..<max {
            set.put(k, zeroMatrix)
            set.paint(k, SIMD3(1, 1, 1))
        }
    }

    @discardableResult
    fileprivate func spawn(_ x: Double, _ y: Double, _ z: Double, _ ux: Double, _ uy: Double, _ uz: Double, _ duration: Double, _ tag: UInt8 = 0) -> Int {
        let k = next
        next = (next + 1) % max
        if life[k] <= 0 { live += 1 }
        age[k] = 0
        life[k] = Float(duration)
        px[k] = Float(x); py[k] = Float(y); pz[k] = Float(z)
        vx[k] = Float(ux); vy[k] = Float(uy); vz[k] = Float(uz)
        spin[k] = Float(rng.range(0, Double.pi * 2))
        kind[k] = tag
        return k
    }

    fileprivate func update(_ dt: Double, _ expired: ((Int) -> Void)? = nil) {
        if live == 0 { return }
        let damp = exp(-drag * dt)
        for k in 0..<max {
            if life[k] <= 0 { continue }
            age[k] = Float(Double(age[k]) + dt)
            if age[k] >= life[k] {
                expired?(k)
                life[k] = 0
                live -= 1
                set.put(k, compose(dummy, identityQ, SIMD3(repeating: 0)))
                set.alphas[k] = 0
                continue
            }
            vy[k] = Float(Double(vy[k]) - gravity * dt)
            vx[k] = Float(Double(vx[k]) * damp)
            vz[k] = Float(Double(vz[k]) * damp)
            if gravity == 0 { vy[k] = Float(Double(vy[k]) * damp) }
            px[k] = Float(Double(px[k]) + Double(vx[k]) * dt)
            py[k] = Float(Double(py[k]) + Double(vy[k]) * dt)
            pz[k] = Float(Double(pz[k]) + Double(vz[k]) * dt)
            look(k, Double(age[k]) / Double(life[k]), &out)
            let s = Double(spin[k])
            dummy = SIMD3(Double(px[k]), Double(py[k]), Double(pz[k]))
            set.put(k, compose(SIMD3(Double(px[k]), Double(py[k]), Double(pz[k])),
                               streetQuat(s, s * 0.7 + Double(age[k]), 0), SIMD3(repeating: out.size)))
            set.paint(k, out.color)
            set.alphas[k] = Float(out.alpha)
        }
    }
}

/// A built block a fire can break out on (Data/street.json `fire.blocks`).
struct FireBlock { var bi: Int, bj: Int; var x0: Double, x1: Double, z0: Double, z1: Double }

/// The baked half of the module.
struct FireData {
    var blocks: [FireBlock]
    var flameCore: SIMD3<Double>, flameTip: SIMD3<Double>, smokeDark: SIMD3<Double>, steamPale: SIMD3<Double>, waterBlue: SIMD3<Double>
    /// geometry/firetruck.js: the turntable on the engine, and the nozzle on the ladder (NOZZLE_LOCAL).
    var ladderYaw: SIMD3<Double>, nozzle: SIMD3<Double>

    static func load(_ street: [String: Any]) -> FireData {
        typealias J = StreetJSON
        let f = J.o(street["fire"]), c = J.o(f["colors"])
        func v3(_ v: Any?) -> SIMD3<Double> { let a = J.a(v); return SIMD3(J.d(a[0]), J.d(a[1]), J.d(a[2])) }
        return FireData(
            blocks: J.a(f["blocks"]).map { v in
                let b = J.o(v), r = J.o(b["bounds"])
                return FireBlock(bi: J.i(b["bi"]), bj: J.i(b["bj"]), x0: J.d(r["x0"]), x1: J.d(r["x1"]), z0: J.d(r["z0"]), z1: J.d(r["z1"]))
            },
            flameCore: v3(c["flameCore"]), flameTip: v3(c["flameTip"]), smokeDark: v3(c["smoke"]), steamPale: v3(c["steam"]),
            waterBlue: v3(c["hoseWater"]), ladderYaw: v3(f["ladderYaw"]), nozzle: v3(f["nozzle"]))
    }
}

/// Where a fire can break out: a wall beside a lane the engine can stop in.
struct FireSite {
    var lane: Lane
    var laneKey: (d: Int, i: Int, j: Int)
    var stopS: Double
    /// The middle of the fire on the wall, and the wall's height.
    var x: Double, z: Double, y: Double, height: Double
    /// Out of the wall toward the street, and along the wall.
    var nx: Double, nz: Double, ax: Double, az: Double
    var stopX: Double, stopZ: Double
}

/// What `car.guestWreck` hands the crash: where the engine's shell stood when it was hit. The
/// web leaves a clone of the engine's shell there (pods hidden, opacity 1).
/// The app draws it with the live group (Game/GuestWreck.swift).
final class FireWreck: GuestWreck {}

final class FireState {
    /// waiting   counting down to the next fire
    /// burning   flames up; the engine is called DISPATCH in and is driving to it
    /// burnout   nobody got there inside RESPONSE_MAX; dying back on its own
    /// rigging   parked; the ladder is swinging round and lifting
    /// spraying  water on it
    /// smoulder  out; steam for a moment
    /// stowing   ladder coming down
    /// leaving   driving off; dissolved and retired at the map edge
    var phase = "waiting"
    var cooldown = 0.0
    var site: FireSite? = nil
    /// 0..1, how hard it is burning.
    var heat = 0.0
    /// Seconds since it broke out, and seconds in the current phase.
    var t = 0.0, phaseT = 0.0
    var truck: Car? = nil
    var parked = false
    /// 0..1, the ladder between stowed and working, and its working yaw, worked out once on parking.
    var rig = 0.0, aimYaw = 0.0
    var fade = 0.0, fading = 0.0
    var flash = 0.0
    var fires = 0, arrived = 0, extinguished = 0
    /// Fires the squall put out, and how hard it is raining on this one now.
    var rainedOut = 0
    var rained = 0.0
    /// Jet motes that reached the building, and the furthest any landed off its facade's plane.
    var landed = 0
    var waterMiss = 0.0
    var dispatched = false
    var dispatchRetry = 0.0
    var doused = false
    var exit: (i: Int, j: Int)? = nil
}

final class Fire: TapedGuest {
    let state = FireState()
    let flames: FirePool, smoke: FirePool, water: FirePool

    private let rng: Rng
    private let traffic: Traffic
    private let data: FireData
    private let blocked: () -> Bool
    private let rainAt: (Double, Double) -> Double
    private let rainSoon: (Double, Double, Double) -> Double
    private var taxi: Car { traffic.taxi }
    private var owedFlame = 0.0, owedSmoke = 0.0, owedWater = 0.0
    private var splashes: [Double] = []

    // --- The engine's pose (geometry/firetruck.js `createFireTruckMesh`), kept in doubles ---------
    private(set) var enginePosition = SIMD3<Double>(0, 0, 0)
    private(set) var engineQuaternion = identityQ
    private(set) var shellVisible = false
    private(set) var wheelAngle = 0.0
    private(set) var ladderYawY = 0.0, ladderPitchZ = 0.0
    private(set) var podVisible = [false, false]
    // The kit's nodes: the group `fire-engine`, and under it `fire-engine-shell` holding
    // `fire-engine-body`, `fire-engine-wheel-0/1`, `fire-ladder-yaw` > `fire-ladder-pitch` >
    // (`fire-ladder`, `fire-nozzle`), and `fire-engine-pod-0/1`.
    let group: KitNode?
    private let shell: KitNode?, ladderYaw: KitNode?, ladderPitch: KitNode?
    private let wheels: [KitNode], pods: [KitNode], faders: [KitNode]
    private let kit: Kit?

    /// `createFire({ rng, scene, blocks, traffic, blocked, soon, rainAt, rainSoon })`.
    init(kit: Kit?, data: FireData, rng: Rng, traffic: Traffic, blocked: @escaping () -> Bool = { false }, soon: Bool = false,
         rainAt: @escaping (Double, Double) -> Double = { _, _ in 0 },
         rainSoon: @escaping (Double, Double, Double) -> Double = { _, _, _ in 0 }) {
        self.rng = rng; self.traffic = traffic; self.data = data
        self.blocked = blocked; self.rainAt = rainAt; self.rainSoon = rainSoon
        self.kit = kit
        let g = kit?.node("fire-engine")
        group = g
        func find(_ name: String) -> KitNode? { g.flatMap { kit?.node(name, under: $0) } }
        shell = find("fire-engine-shell")
        ladderYaw = find("fire-ladder-yaw")
        ladderPitch = find("fire-ladder-pitch")
        wheels = ["fire-engine-wheel-0", "fire-engine-wheel-1"].compactMap(find)
        pods = ["fire-engine-pod-0", "fire-engine-pod-1"].compactMap(find)
        faders = ["fire-engine-body", "fire-engine-wheel-0", "fire-engine-wheel-1", "fire-ladder"].compactMap(find) + pods

        // The pools draw from the module's one stream, in this order, as the web's do.
        flames = FirePool(rng: rng, max: MAX_FLAMES, drag: 0.8)
        smoke = FirePool(rng: rng, max: MAX_SMOKE, drag: 0.35)
        water = FirePool(rng: rng, max: MAX_WATER, gravity: WATER_G)
        let d = data
        flames.look = { _, t, out in
            // Swells as it leaves the wall, then thins to nothing; white-yellow at the root, orange above.
            out.size = (0.55 + 0.75 * min(1, t * 3)) * (1 - 0.65 * t * t)
            out.alpha = (t < 0.12 ? t / 0.12 : pow(1 - t, 1.3)) * 0.95
            out.color = d.flameCore + (d.flameTip - d.flameCore) * smoothstep(clamp01(t * 1.4))
        }
        smoke.look = { [unowned smoke] k, t, out in
            out.size = 0.8 + 2.4 * t.squareRoot()
            out.alpha = (t < 0.15 ? t / 0.15 : pow(1 - t, 1.5)) * (smoke.kind[k] != 0 ? 0.5 : 0.62)
            out.color = smoke.kind[k] != 0 ? d.steamPale : d.smokeDark
        }
        water.look = { [unowned water] k, t, out in
            if water.kind[k] != 0 {
                // A splash off the wall.
                out.size = 0.3 + 0.6 * t
                out.alpha = 0.75 * (1 - t)
            } else {
                out.size = 0.2 + 0.14 * t
                out.alpha = 0.9
            }
            out.color = d.waterBlue
        }
        state.cooldown = soon ? SOON_WAIT : rng.range(FIRST_WAIT.0, FIRST_WAIT.1)
    }

    // --- Where: a tall wall beside a lane, that the camera can see ---------------------------------
    /// Every site a fire could break out on right now.
    func candidates() -> [FireSite] {
        let net = cityNet!
        var out: [FireSite] = []
        for block in data.blocks {
            let bi = block.bi, bj = block.bj
            // The street along the block's east side, and the one along its south.
            if bi + 1 < GRID_I {
                consider(net, &out, block, (DIR.PZ, bi + 1, bj + 1), (DIR.NZ, bi + 1, bj), XZ(x: 1, z: 0))
            }
            if bj + 1 < GRID_J {
                consider(net, &out, block, (DIR.PX, bi + 1, bj + 1), (DIR.NX, bi, bj + 1), XZ(x: 0, z: 1))
            }
        }
        return out
    }

    private func consider(_ net: RoadNet, _ out: inout [FireSite], _ block: FireBlock, _ keyA: (Int, Int, Int), _ keyB: (Int, Int, Int), _ n: XZ) {
        let laneA = net.laneByGrid(keyA.0, keyA.1, keyA.2)
        let lanes = [laneA, net.laneByGrid(keyB.0, keyB.1, keyB.2)].compactMap { $0 }.filter { !$0.degenerate }
        if lanes.count < 2 { return }
        // Nor on the arcs of the Y and the V: the engine parks square to a wall that runs along the street.
        if lanes.contains(where: { isCurvedLane($0) }) { return }
        func mid(_ l: Lane) -> XZ { l.path.at(l.length / 2) }
        func along(_ p: XZ) -> Double { p.x * n.x + p.z * n.z }
        // The lane on the building's side of the street is the one the engine stops in.
        let near = along(mid(lanes[0])) < along(mid(lanes[1]))
        let lane = near ? lanes[0] : lanes[1], other = near ? lanes[1] : lanes[0]
        if isLaneClosed(lane.id) || isLaneClosed(other.id) { return }
        if isRigLane(lane.id) { return }   // the ramp truck has the kerb (RampTrucks.swift)
        let lo = TRUCK_LEN / 2 + 1.5
        let hi = lane.length - STOP_SETBACK - TRUCK_LEN / 2 - 1
        if hi <= lo { return }
        let key = lane === laneA ? keyA : keyB
        for u in [0.42, 0.55, 0.68] {
            let s = max(lo, min(hi, lane.length * u))
            let p = lane.path.at(s)
            guard let wall = facade(p.x, p.z, n) else { continue }
            let fx = p.x - n.x * wall.depth
            let fz = p.z - n.z * wall.depth
            let fy = wall.height * AIM_UP
            // On this block, not the one across the street behind it.
            if fx < block.x0 - 0.5 || fx > block.x1 + 0.5 || fz < block.z0 - 0.5 || fz > block.z1 + 0.5 { continue }
            if !Sightline.sightlineClear(fx + n.x * 0.4, fy, fz + n.z * 0.4) { continue }
            if !Sightline.sightlineClear(p.x, 2.2, p.z) { continue }
            out.append(FireSite(lane: lane, laneKey: key, stopS: s, x: fx, z: fz, y: fy, height: wall.height,
                                nx: n.x, nz: n.z, ax: n.z, az: n.x, stopX: p.x, stopZ: p.z))
        }
    }

    /// The first solid wall back from the kerb, and how tall it is: the towers are one merged mesh
    /// with no list of footprints, so the sightline's height field is asked instead.
    private func facade(_ x: Double, _ z: Double, _ n: XZ) -> (depth: Double, height: Double)? {
        let step = 0.25
        var d = 1.0
        while d <= FACADE_REACH {
            let solid = [0, 0.5, 1].allSatisfy { e in Sightline.heightAt(x - n.x * (d + e), z - n.z * (d + e)) >= SOLID }
            if !solid { d += step; continue }
            var height = 0.0
            var e = 0.0
            while e <= 3 {
                height = max(height, Sightline.heightAt(x - n.x * (d + e), z - n.z * (d + e)))
                e += 0.5
            }
            return height >= MIN_HEIGHT ? (d, height) : nil
        }
        return nil
    }

    private func chooseSite() -> FireSite? {
        let taxi = self.taxi
        let all = candidates().map { c in (c: c, d: hypot(c.x - taxi.x, c.z - taxi.z)) }
        var pool = all.filter { $0.d >= SITE_NEAR && $0.d <= SITE_FAR && rainSoon($0.c.x, $0.c.z, RAIN_LEAD) <= RAIN_CLEAR }
        if pool.isEmpty { return nil }
        // JS's sort is stable: ties keep the candidates' own order.
        pool = pool.enumerated().sorted { a, b in
            let ka = abs(a.element.d - SITE_IDEAL), kb = abs(b.element.d - SITE_IDEAL)
            return ka != kb ? ka < kb : a.offset < b.offset
        }.map { $0.element }
        return rng.pick(Array(pool.prefix(4))).c
    }

    private func setPhase(_ phase: String) {
        state.phase = phase
        state.phaseT = 0
    }

    /// Start a fire now, if there is anywhere for one. Answers whether it did.
    @discardableResult
    func ignite() -> Bool {
        guard let site = chooseSite() else { return false }
        state.site = site
        state.heat = 0
        state.t = 0
        state.truck = nil
        state.dispatched = false
        state.dispatchRetry = 0
        state.parked = false
        state.doused = false
        state.rained = 0
        state.rig = 0
        state.fires += 1
        setPhase("burning")
        return true
    }

    // --- The engine --------------------------------------------------------------------------------
    /// The lanes that lead into `goal` within `legs` junctions, so the engine arrives from behind it.
    private func upstream(_ goal: Lane, _ legs: Int) -> Set<String> {
        let net = cityNet!
        var back: [String: [Lane]] = [:]
        for lane in net.lanes {
            for next in lane.onward where !next.isEmpty { back[next, default: []].append(lane) }
        }
        var seen: Set<String> = [goal.id]
        var frontier = [goal]
        for _ in 0..<legs {
            var nextFrontier: [Lane] = []
            for lane in frontier {
                for prev in back[lane.id] ?? [] {
                    if seen.contains(prev.id) { continue }
                    seen.insert(prev.id)
                    nextFrontier.append(prev)
                }
            }
            frontier = nextFrontier
        }
        seen.remove(goal.id)
        return seen
    }

    private func dispatch() -> Bool {
        let site = state.site!
        let near = XZ(x: site.stopX, z: site.stopZ)
        var truck: Car? = nil
        for legs in UPSTREAM_LEGS {
            let ids = upstream(site.lane, legs)
            truck = traffic.enterGuest(near: near, accept: { lane, _ in ids.contains(lane.id) })
            if truck != nil { break }
        }
        if truck == nil { truck = traffic.enterGuest(near: near) }
        guard let truck else { return false }
        // The kit's group is what the crash replay's tape records; with no kit, the module itself.
        traffic.wearSkin(truck, { [unowned self] pos, quat, car in self.skin(pos, quat, car) }, tapeRoot)
        truck.guestWreck = { [unowned self] in self.wreck() }
        lastWreck = nil         // one group: a new engine takes it back from a wreck still lying (a crush)
        truck.route = []
        truck.chase = RESPONSE_CHASE
        truck.onCall = true
        state.truck = truck
        enginePosition = SIMD3(truck.x, 0, truck.z)
        shellVisible = true
        state.fade = 0
        state.fading = 1
        return true
    }

    private func steerToFire(_ truck: Car) {
        let site = state.site!
        if !truck.route.isEmpty { return }
        if truck.lane === site.lane && truck.state == "drive" && truck.s < site.stopS + 0.5 { return }
        if let route = findRouteOnto(planOrigin(truck), (i: site.laneKey.i, j: site.laneKey.j), site.laneKey.d, .service), !route.isEmpty {
            truck.route = route
            truck.routeConsumed = false
        }
    }

    private func tryStop(_ truck: Car) -> Bool {
        let site = state.site!
        if truck.lane !== site.lane || truck.state != "drive" { return false }
        if truck.s + stopDistance(truck.v) < site.stopS { return false }
        if truck.s > site.stopS + 0.5 { return false }
        truck.roadblock = .infinity
        return true
    }

    private func park() {
        let site = state.site!
        state.parked = true
        state.truck!.chase = 0
        state.truck!.onCall = false
        state.arrived += 1
        setClosedLanes([site.lane.id], "fire")
        setHazardLanes([site.lane.id])
        let truck = state.truck!
        // The ladder's yaw in the engine's own frame, toward the fire from the turntable.
        let fx = cos(truck.yaw)
        let fz = -sin(truck.yaw)
        let px = truck.x + fx * data.ladderYaw.x
        let pz = truck.z + fz * data.ladderYaw.x
        let along = (site.x - px) * fx + (site.z - pz) * fz
        let across = (site.x - px) * sin(truck.yaw) + (site.z - pz) * cos(truck.yaw)
        state.aimYaw = atan2(-across, along)
        setPhase("rigging")
    }

    private func release() {
        setClosedLanes([], "fire")
        setHazardLanes([])
    }

    private func leave() {
        let truck = state.truck
        release()
        setPhase("leaving")
        guard let truck else { return }
        truck.roadblock = 0
        truck.braking = false
        truck.chase = 0
        truck.onCall = false
        truck.route = []
        // Off the far side of the map from the taxi.
        let taxi = self.taxi
        let exit = (i: Double(taxi.i) > Double(GRID_I) / 2 ? 0 : GRID_I, j: Double(taxi.j) > Double(GRID_J) / 2 ? 0 : GRID_J)
        state.exit = exit
        if let route = findRoute(planOrigin(truck), exit, .service), !route.isEmpty {
            truck.route = route
            truck.routeConsumed = false
        }
    }

    private func retire() {
        if let truck = state.truck { traffic.retireGuest(truck) }
        state.truck = nil
        shellVisible = false
        podVisible = [false, false]
        release()
        state.site = nil
        setPhase("waiting")
        state.cooldown = rng.range(REPEAT_WAIT.0, REPEAT_WAIT.1)
    }

    /// The traffic's render pass draws the engine through this, in place of an instance.
    private func skin(_ pos: SIMD3<Double>, _ quat: SIMD4<Double>, _ car: Car) {
        enginePosition = pos
        engineQuaternion = quat
        wheelAngle = car.wheelAngle
    }

    /// The crash asks for the shell it leaves lying: where the engine stood, and the live one hidden.
    private func wreck() -> AnyObject? {
        let shell = FireWreck(position: enginePosition, quaternion: engineQuaternion)
        shellVisible = false
        lastWreck = shell
        return shell
    }

    // --- Flames, smoke, water ----------------------------------------------------------------------
    private func emitFlames(_ dt: Double) {
        let site = state.site!
        owedFlame += dt * 95 * state.heat
        while owedFlame >= 1 {
            owedFlame -= 1
            let a = rng.range(-FIRE_W / 2, FIRE_W / 2)
            // Out of the windows on the wall, or off the roof.
            let roof = rng.chance(0.4)
            let y = roof ? site.height + 0.1 : rng.range(site.height * 0.5, site.height)
            let out = roof ? -rng.range(0.2, 1.8) : rng.range(0.1, 0.45)
            let ux = site.nx * rng.range(0.2, 0.7) + rng.jitter(0.3)
            let uy = rng.range(2.2, 3.8) * (0.6 + 0.4 * state.heat)
            let uz = site.nz * rng.range(0.2, 0.7) + rng.jitter(0.3)
            let life = rng.range(0.5, 0.95)
            flames.spawn(site.x + site.ax * a + site.nx * out, y, site.z + site.az * a + site.nz * out, ux, uy, uz, life)
        }
    }

    private func emitSmoke(_ dt: Double, _ steam: Double) {
        let site = state.site!
        owedSmoke += dt * (9 * state.heat + 7 * steam)
        while owedSmoke >= 1 {
            owedSmoke -= 1
            let a = rng.range(-FIRE_W / 2, FIRE_W / 2)
            let isSteam = rng.range(0, 1) < steam / (steam + state.heat + 1e-6)
            let x = site.x + site.ax * a - site.nx * rng.range(0, 1.2)
            let y = site.height + rng.range(0.2, 0.8)
            let z = site.z + site.az * a - site.nz * rng.range(0, 1.2)
            let ux = -0.5 + rng.jitter(0.3)
            let uy = rng.range(1.5, 2.4)
            let uz = -0.4 + rng.jitter(0.3)
            let life = rng.range(2.4, 3.4)
            smoke.spawn(x, y, z, ux, uy, uz, life, isSteam ? 1 : 0)
        }
    }

    /// `engine.nozzle.getWorldPosition`: the matrices three composes down the engine's tree
    /// (group > shell > ladderYaw > ladderPitch > nozzle), multiplied in its order.
    func nozzleWorld() -> SIMD3<Double> {
        let one = SIMD3<Double>(1, 1, 1)
        var m = compose(enginePosition, engineQuaternion, one)
        m = multiply(m, compose(data.ladderYaw, streetQuat(0, ladderYawY, 0), one))
        m = multiply(m, compose(.zero, streetQuat(0, 0, ladderPitchZ), one))
        m = multiply(m, compose(data.nozzle, identityQ, one))
        return SIMD3(m[12], m[13], m[14])
    }

    private func emitWater(_ dt: Double) {
        let site = state.site!
        let nozzleAt = nozzleWorld()
        let tx = site.x + site.nx * 0.2
        let ty = site.y
        let tz = site.z + site.nz * 0.2
        let dist = hypot(tx - nozzleAt.x, tz - nozzleAt.z)
        // A ballistic arc that lands on the aim point after `flight` seconds.
        let flight = max(0.35, min(1, dist / 11))
        owedWater += dt * WATER_RATE
        while owedWater >= 1 {
            owedWater -= 1
            let sweep = sin(state.phaseT * 1.3) * FIRE_W * 0.3
            let ax = tx + site.ax * sweep + rng.jitter(0.25)
            let ay = ty + rng.jitter(0.3)
            let az = tz + site.az * sweep + rng.jitter(0.25)
            let t = flight * rng.range(0.95, 1.05)
            water.spawn(nozzleAt.x, nozzleAt.y, nozzleAt.z,
                        (ax - nozzleAt.x) / t, (ay - nozzleAt.y) / t + 0.5 * WATER_G * t, (az - nozzleAt.z) / t, t, 0)
        }
    }

    private func onWaterExpired(_ k: Int) {
        if water.kind[k] != 0 { return }
        if let site = state.site {
            state.landed += 1
            let off = abs((Double(water.px[k]) - site.x) * site.nx + (Double(water.pz[k]) - site.z) * site.nz)
            state.waterMiss = max(state.waterMiss, off)
        }
        if splashes.count < 64 { splashes += [Double(water.px[k]), Double(water.py[k]), Double(water.pz[k])] }
    }

    /// After `traffic.update` (main.js L9706): the engine's skin has this frame's pose by then.
    func update(_ dt: Double) {
        state.flash += dt
        state.phaseT += dt

        if state.phase == "waiting" {
            if !blocked() {
                state.cooldown -= dt
                if state.cooldown <= 0 && !ignite() { state.cooldown = RETRY_WAIT }
            }
        } else {
            state.t += dt
            let truck = state.truck
            // Wrecked by the taxi: the crash owns it now, and nobody is coming.
            if truck?.crashed == true { state.truck = nil }
            state.rained = state.site != nil && state.heat > 0 ? rainAt(state.site!.x, state.site!.z) : 0
            let douse = state.rained > RAIN_CLEAR && state.phase != "spraying"
            if douse { state.heat = max(0, state.heat - dt * state.rained / RAIN_DOUSE) }

            if douse && state.heat <= 0 {
                state.rainedOut += 1
                state.doused = true
                setPhase("smoulder")
            } else if state.phase == "burning" {
                if !douse { state.heat = min(1, state.heat + dt / IGNITE) }
                if !state.dispatched && state.t >= DISPATCH {
                    state.dispatchRetry -= dt
                    if state.dispatchRetry <= 0 {
                        if dispatch() { state.dispatched = true } else { state.dispatchRetry = 1 }
                    }
                }
                if let truck = state.truck {
                    if truck.roadblock > 0 {
                        if truck.v < 0.05 { park() }
                    } else if !tryStop(truck) {
                        steerToFire(truck)
                    }
                }
                if state.t >= RESPONSE_MAX && state.phase == "burning" { setPhase("burnout") }
            } else if state.phase == "burnout" {
                state.heat = max(0, state.heat - dt / BURN_OUT)
                if state.heat <= 0 { setPhase("smoulder") }
            } else if state.phase == "rigging" {
                state.rig = min(1, state.rig + dt / RIG)
                if state.rig >= 1 { setPhase("spraying") }
            } else if state.phase == "spraying" {
                emitWater(dt)
                if state.phaseT > 0.6 { state.heat = max(0, state.heat - dt / EXTINGUISH) }
                if state.heat <= 0 {
                    state.extinguished += 1
                    state.doused = true
                    setPhase("smoulder")
                }
            } else if state.phase == "smoulder" {
                if state.phaseT >= SMOULDER {
                    if state.truck != nil && state.parked { setPhase("stowing") } else { leave() }
                }
            } else if state.phase == "stowing" {
                state.rig = max(0, state.rig - dt / RIG)
                if state.rig <= 0 { leave() }
            } else if state.phase == "leaving" {
                if let truck {
                    let taxi = self.taxi
                    let ex = state.exit
                    let near = ex != nil && hypot(truck.x - nodeX(ex!.i, ex!.j), truck.z - nodeZ(ex!.i, ex!.j)) < EXIT_REACH
                    let away = hypot(truck.x - taxi.x, truck.z - taxi.z) > SPAWN_CLEARANCE
                    if state.fading >= 0 && (near || state.phaseT > LEAVE_MAX || (away && state.phaseT > 6)) {
                        state.fading = -1
                    }
                    if truck.route.isEmpty && state.fading >= 0, let ex {
                        if let route = findRoute(planOrigin(truck), ex, .service), !route.isEmpty {
                            truck.route = route
                            truck.routeConsumed = false
                        }
                    }
                    if state.fading < 0 && state.fade <= 0 { retire() }
                } else {
                    // No engine (it never came, or was wrecked): done once the last smoke has gone.
                    if flames.live == 0 && smoke.live == 0 { retire() }
                }
            }

            let steam = state.phase == "spraying" ? 1
                : state.rained > RAIN_CLEAR ? min(1, state.rained * 1.5)
                : state.phase == "smoulder" && state.doused ? max(0, 1 - state.phaseT / SMOULDER) : 0
            if state.site != nil && state.heat > 0 { emitFlames(dt) }
            if state.site != nil && (state.heat > 0 || steam > 0) { emitSmoke(dt, steam) }
        }

        flames.update(dt)
        smoke.update(dt)
        splashes.removeAll(keepingCapacity: true)
        water.update(dt) { [unowned self] k in self.onWaterExpired(k) }
        var k = 0
        while k < splashes.count, let site = state.site {
            for _ in 0..<2 {
                let ux = site.nx * rng.range(0.5, 2) + rng.jitter(1.2)
                let uy = rng.range(0, 2)
                let uz = site.nz * rng.range(0.5, 2) + rng.jitter(1.2)
                let life = rng.range(0.3, 0.55)
                water.spawn(splashes[k], splashes[k + 1], splashes[k + 2], ux, uy, uz, life, 1)
            }
            k += 3
        }

        if state.fading != 0 {
            state.fade = clamp01(state.fade + state.fading * dt / FIRE_FADE_TIME)
            if state.fade == 1 && state.fading > 0 { state.fading = 0 }
        }
        let r = smoothstep(state.rig)
        ladderYawY = state.aimYaw * r
        ladderPitchZ = LADDER_PITCH * r
        let lit = state.truck != nil && state.phase != "leaving" && state.fade > 0.5
        let on = sirenOn(state.flash)
        podVisible = [lit && on, lit && !on]
        pose()
    }

    /// What the web writes to the engine's meshes each frame.
    func pose() {
        group?.streetSet(position: enginePosition)
        group?.streetSet(quaternion: engineQuaternion)
        shell?.visible = shellVisible
        for wheel in wheels { wheel.setEuler(0, wheelAngle, 0) }
        ladderYaw?.setEuler(0, ladderYawY, 0)
        ladderPitch?.setEuler(0, 0, ladderPitchZ)
        for (k, pod) in pods.enumerated() { pod.visible = podVisible[k] }
        // The engine dissolves in and out through `material.opacity = state.fade` on its
        // alpha-hashed materials (body, wheels, ladder, both pods): a hashed dither, not a blend,
        // which the node's `dissolve` asks the renderer for. The pods are in the bloom as 'siren'
        // (main.js L3554, `markEmissive`): the kit bakes them with the siren's level.
        for node in faders { node.dissolve = true; node.opacity = Float(state.fade) }
        painter?.pose(lastWreck)
    }

    /// The last shell handed to the crash (`guestWreck`): its clone is drawn by the live group
    /// (Game/GuestWreck.swift), both pods hidden, as `wreck()` leaves the web's.
    private(set) var lastWreck: FireWreck? = nil
    private lazy var painter = GuestWreckPainter(kit: kit, group: group, shell: shell, hidden: pods)

    /// The replay's tape over the engine's group: the group, the shell, the wheels' steer, the
    /// ladder's two joints and the pods (Game/GuestWreck.swift).
    var tapeRoot: AnyObject { group ?? self }
    private(set) lazy var tapeParts: [GuestTapePart] = [
        .pose({ [unowned self] in enginePosition }, { [unowned self] in enginePosition = $0 },
              { [unowned self] in engineQuaternion }, { [unowned self] in engineQuaternion = $0 }),
        .shown({ [unowned self] in shellVisible }, { [unowned self] in shellVisible = $0 }),
        .turn(1, { [unowned self] in wheelAngle }, { [unowned self] in wheelAngle = $0 }),
        .turn(1, { [unowned self] in ladderYawY }, { [unowned self] in ladderYawY = $0 }),
        .turn(2, { [unowned self] in ladderPitchZ }, { [unowned self] in ladderPitchZ = $0 }),
        .shown({ [unowned self] in podVisible[0] }, { [unowned self] in podVisible[0] = $0 }),
        .shown({ [unowned self] in podVisible[1] }, { [unowned self] in podVisible[1] = $0 }),
    ]

    /// The instanced pools, by their names in the scene.
    func instances() -> [String: InstanceSet] {
        ["fire-flames": flames.set, "fire-smoke": smoke.set, "fire-water": water.set]
    }

    /// Is anything on: a fire burning, or the engine still about?
    func active() -> Bool { state.phase != "waiting" }
}
