import Foundation
import simd

// game/paparazzi.js: the celebrity's photographers (`SpecialKind.celeb`, Game/SpecialRiders.swift).
// Four black cars in traffic, guests like the fire engine: they lap the block the celebrity waits on,
// and once the celebrity is in the taxi drive at the junction the taxi is heading into, and fire camera flashes
// when they are close and on screen. Every one of them more than LOSE_DIST back (or wrecked) for
// LOSE_TIME in a row and the celebrity tips; then they drive off and go once out of frame.
//
// The logic is the web's line for line, with the same draws in the same order
// (tools/streettrace/paparazzi.mjs). What differs is how they are drawn. The web gives each car a mesh
// of its own and the flashes their quads; the app has neither in its kit, so:
//
// - the cars are extra instances in the traffic's own pools (`cars`, `carWheels`, `carBumpers`), past
//   every slot the traffic uses, painted `paparazziBody`: the same body, and the crash replay's tape
//   records those pools already. A wrecked one is drawn the same way in a slot of its own, off the
//   crash's stand-in (`GuestWreck.draw`), so a later celebrity's car never fights it for a slot;
// - the photographer out of each side window is a kit suitcase wearing vertices built here (`Shooter`), as a
//   block person is, and is put away during the crash replay, whose tape has only the pools;
// - the flashes are copies of the fender glint's quad with a fatter core (`params[1]`, Glint's flag).

/// `-paparazzi classic`: two cars that come on after the pickup, nobody out of the window, single flashes.
let PAP_CLASSIC = UserDefaults.standard.string(forKey: "paparazzi") == "classic"
let PAP_CARS = PAP_CLASSIC ? 2 : 4
/// Seconds between the celebrity turning up (or, with no wait at the kerb, getting in) and each car coming on.
let PAP_STAGGER = PAP_CLASSIC ? [0.4, 1.6] : [0.2, 0.5, 1.5, 3]
/// Share of a chasing cop's speed and pull (`car.chase`).
let CHASE_SHARE = 0.7
/// And while a car has not been near the taxi yet.
private let HURRY_SHARE = PAP_CLASSIC ? CHASE_SHARE : 1.2
/// World units off the taxi that count as left behind, and for how long all of them have to be.
let LOSE_DIST = 30.0
let LOSE_TIME = 2.5
/// And how far the taxi has to have driven from where the last picture was taken: a parked taxi's
/// photographers can circle past LOSE_DIST on their own.
let FLEE_DIST = 20.0
/// A car this long out with no picture taken yet comes on again, nearer, once it is out of frame.
let CATCH_GIVE = PAP_CLASSIC ? 8.0 : 4.0
/// In range for a picture, and the seconds between flashes.
let SHOOT_DIST = PAP_CLASSIC ? PITCH + 1.5 : LOSE_DIST
private let SHOOT_GAP = PAP_CLASSIC ? (0.35, 0.9) : (0.15, 0.5)
/// Flashes a burst, and the seconds between two of them.
private let BURST = PAP_CLASSIC ? (1, 1) : (2, 4)
private let BURST_GAP = 0.12
private let ENTER_MIN = 16.0
private let OFF_FRAME = 0.5
private let FLASH_LIFE = 0.3
private let FLASH_PEAK = 0.04
private let FLASH_SIZE = PAP_CLASSIC ? 4.0 : 5.0
private let FLASH_CORE = SIMD3<Float>(0.34, 0.85, 0.55)
private let FLASHES = PAP_CLASSIC ? 6 : 16
private let FLASH_UP = 1.9
private let FLASH_OUT = 0.9
private let STANDOFF = 1.5
// What a flash throws on the road.
private let POOL_CORE = SIMD3<Float>(0.02, 0.98, 0.8)
private let POOL_SIZE = 5.5, POOL_LEVEL = 0.55, POOL_OUT = 2.2, POOL_Y = 0.12
/// How fast the photographer swings round, as a share of the way left a second.
private let SHOOTER_TURN = 9.0
// The window they are out of, car-local, and how far outward they tip.
private let WINDOW_X = CABIN_X - 0.1, WINDOW_Y = CABIN_TOP - 0.5, WINDOW_Z = CAR_W / 2 - 0.05, LEAN = 0.45
// Ducking in to come out of the other window: seconds each way, and how far over the subject has to be.
private let DUCK_TIME = 0.15, SIDE_GIVE = 2.0

final class Paparazzi {
    /// One photographer's car. The object is also the root the traffic knows its skin by.
    final class Rig {
        fileprivate(set) var car: Car? = nil
        fileprivate(set) var due = Double.infinity
        fileprivate(set) var shootIn = 0.0
        fileprivate(set) var leaving = false, out = false, wrecked = false, arrived = false
        fileprivate(set) var burst = 0, lap = 0
        /// Which way the photographer faces, off the car's own heading.
        fileprivate(set) var aim = 0.0
        /// The window they are out of (+1 the car's right) and how far out, 0 ducked to 1.
        fileprivate(set) var side = 1.0, lean = 0.0
        fileprivate(set) var offFrame = 0.0, age = 0.0
        fileprivate var aimKey: String? = nil
        // What the web's group holds.
        fileprivate(set) var visible = false
        fileprivate(set) var position = SIMD3<Double>(0, 0, 0)
        fileprivate(set) var quaternion = identityQ
        fileprivate(set) var wheelAngle = 0.0
        /// The last wreck handed to the crash, drawn while the crash keeps it.
        fileprivate(set) var lastWreck: GuestWreck? = nil
    }
    struct Flash {
        var visible = false
        var position = SIMD3<Double>(0, 0, 0)
        var pool = SIMD3<Double>(0, 0, 0)
        var quaternion = identityQ
        var scale = 1.0
        var level = 0.0
        var t = Double.infinity
        var tilt: Double
    }
    struct State {
        /// The celebrity they are after, while they are.
        var fare: Fare? = nil
        /// The celebrity they are round while that one waits at the kerb, and where.
        var stake: Fare? = nil
        var kerb = XZ(x: 0, z: 0)
        /// Seconds every photographer has been left behind, toward LOSE_TIME.
        var behind = 0.0
        var lost = false
        /// Flashes fired this ride.
        var shots = 0
        /// Where the taxi was in the last picture (FLEE_DIST).
        var shotX = 0.0, shotZ = 0.0
    }
    private(set) var state = State()
    let rigs = (0..<PAP_CARS).map { _ in Rig() }
    private(set) var flashes = (0..<FLASHES).map { Flash(tilt: 0.3 + Double($0) * 0.35) }
    private var nextFlash = 0
    private let traffic: Traffic
    private let rng: Rng
    /// On screen, give or take `margin` world units (main.js `inShot`).
    private let seen: (Double, Double, Double) -> Bool
    /// Called once, with the fare, when the taxi shakes them off.
    private let onLost: (Fare) -> Void
    private var taxi: Car { traffic.taxi }

    init(traffic: Traffic, rng: Rng, seen: @escaping (Double, Double, Double) -> Bool = { _, _, _ in true },
         onLost: @escaping (Fare) -> Void = { _ in }) {
        self.traffic = traffic; self.rng = rng; self.seen = seen; self.onLost = onLost
    }

    /// Bring one car on, off screen and at least a block off. Answers whether it came.
    private func enter(_ rig: Rig) -> Bool {
        let staked = state.stake != nil
        let near = staked ? state.kerb : XZ(x: taxi.x, z: taxi.z)
        guard let car = traffic.enterGuest(near: near, isTruck: false, accept: { [seen, taxi, net = traffic.net] lane, s in
            let at = lane.path.at(s)
            if seen(at.x, at.z, 3) { return false }
            if PAP_CLASSIC || staked { return true }
            // Coming this way, within 60 degrees: nobody starts by driving off.
            let toX = taxi.x - at.x, toZ = taxi.z - at.z
            let d = net.dirOfLane(lane)
            return dirSign(d) * (isXAxis(d) ? toX : toZ) > 0.5 * hypot(toX, toZ)
        }, minReach: staked ? 0 : ENTER_MIN, tries: PAP_CLASSIC ? 1 : 4,
           clearance: PAP_CLASSIC ? SPAWN_CLEARANCE : ENTER_MIN) else { return false }
        traffic.wearSkin(car, { [unowned rig] pos, quat, car in
            rig.position = pos
            rig.quaternion = quat
            rig.wheelAngle = car.wheelAngle
        }, rig)
        car.guestWreck = { [unowned rig] in
            let wreck = GuestWreck(position: rig.position, quaternion: rig.quaternion)
            rig.visible = false
            rig.lastWreck = wreck
            return wreck
        }
        car.guestMend = { [unowned rig] in rig.lastWreck = nil; rig.visible = true }
        car.paparazzi = true
        car.route = []
        car.chase = staked ? 0 : HURRY_SHARE
        rig.car = car
        rig.aimKey = nil
        rig.leaving = false
        rig.offFrame = 0
        rig.out = true
        rig.age = 0
        rig.arrived = false
        rig.lap = 0
        rig.burst = 0
        rig.wrecked = false
        rig.lean = 0
        rig.shootIn = rng.range(SHOOT_GAP.0, SHOOT_GAP.1)
        rig.position = SIMD3(car.x, 0, car.z)
        rig.visible = true
        return true
    }

    /// Drive at the junction the taxi is going into; re-plan only when that changes.
    private func chase(_ rig: Rig, _ car: Car) {
        let target = junctionAhead(taxi, 1)
        let key = "\(target.i),\(target.j)"
        if !car.route.isEmpty && rig.aimKey == key { return }
        rig.aimKey = key
        var route = findRoute(planOrigin(car), target, .service)
        // Already at it: aim one further on, the way the taxi is going.
        if route?.isEmpty ?? true { route = findRoute(planOrigin(car), junctionAhead(taxi, 2), .service) }
        if let route, !route.isEmpty { car.route = route; car.routeConsumed = false }
    }

    /// Round and round the block the celebrity is standing on, a corner apart, clockwise from above.
    private func circle(_ rig: Rig, _ n: Int, _ car: Car) {
        guard car.route.isEmpty, let star = state.stake else { return }
        let i = star.pickup.i, j = star.pickup.j
        let di = i == 0 ? 1 : -1, dj = j == 0 ? 1 : -1
        var ring = [(0, 0), (di, 0), (di, dj), (0, dj)]
        if di != dj { ring.reverse() }
        let (ci, cj) = ring[(n + rig.lap) % 4]
        rig.lap += 1
        if let route = findRoute(planOrigin(car), (i: i + ci, j: j + cj), .service), !route.isEmpty { car.route = route; car.routeConsumed = false }
    }

    /// Give up: off toward the far corner of the map from the taxi, retired once out of frame.
    private func leave(_ rig: Rig) {
        guard let car = rig.car, !rig.leaving else { return }
        rig.leaving = true
        car.chase = 0
        car.route = []
        if car.crashed { return }
        let exit = (i: Double(taxi.i) > Double(GRID_I) / 2 ? 0 : GRID_I, j: Double(taxi.j) > Double(GRID_J) / 2 ? 0 : GRID_J)
        if let route = findRoute(planOrigin(car), exit, .service), !route.isEmpty { car.route = route; car.routeConsumed = false }
    }

    private func retire(_ rig: Rig) {
        if let car = rig.car { traffic.retireGuest(car) }
        rig.car = nil
        rig.visible = false
        rig.leaving = false
        rig.due = .infinity
    }

    /// The celebrity is aboard: the cars are on their way.
    private func start(_ fare: Fare) {
        // Already round the kerb they got in at: the same cars, after the taxi now.
        let here = state.stake === fare
        state = State(fare: fare)
        for (n, rig) in rigs.enumerated() {
            if here, let car = rig.car, !rig.leaving {
                rig.age = 0
                rig.arrived = false
                rig.aimKey = nil
                car.route = []
                continue
            }
            if rig.car != nil { retire(rig) }
            rig.out = false
            rig.wrecked = false
            rig.due = PAP_STAGGER[min(n, PAP_STAGGER.count - 1)]
        }
    }

    /// A celebrity at the kerb: the photographers turn up round them, before the taxi does.
    private func stakeOut(_ fare: Fare, _ kerb: XZ) {
        state.stake = fare
        state.kerb = kerb
        state.lost = false
        for (n, rig) in rigs.enumerated() {
            if rig.car != nil { retire(rig) }
            rig.out = false
            rig.wrecked = false
            rig.due = PAP_STAGGER[n]
        }
    }

    /// The chase is over, one way or another: whoever is out drives off.
    private func stop() {
        state.fare = nil
        state.stake = nil
        for rig in rigs {
            rig.due = .infinity
            leave(rig)
        }
    }

    /// Keep the camera on whoever it is, however the car under it turns, out of the window on their side.
    private func turnShooter(_ rig: Rig, _ car: Car, _ subject: XZ, _ dt: Double) {
        if PAP_CLASSIC { return }
        let toX = subject.x - car.x, toZ = subject.z - car.z
        // How far over to the car's right (+Z in its own frame) they are.
        let over = toX * sin(car.yaw) + toZ * cos(car.yaw)
        let swap = over * rig.side < (rig.lean > 0 ? -SIDE_GIVE : -1e-6)
        rig.lean = max(0, min(1, rig.lean + (swap ? -dt : dt) / DUCK_TIME))
        if swap && rig.lean == 0 { rig.side = -rig.side }
        let want = atan2(-toZ, toX) - car.yaw
        let off = atan2(sin(want - rig.aim), cos(want - rig.aim))
        rig.aim += off * min(1, dt * SHOOTER_TURN)
    }

    /// Where the camera is, in the car's own space.
    private func eye(_ rig: Rig) -> SIMD3<Double> {
        let tip = rig.side * LEAN
        let z = -sin(rig.aim) * Shooter.EYE_X
        return SIMD3(WINDOW_X + cos(rig.aim) * Shooter.EYE_X, WINDOW_Y + Shooter.EYE_Y * cos(tip) - z * sin(tip),
                     rig.side * WINDOW_Z + Shooter.EYE_Y * sin(tip) + z * cos(tip))
    }

    private func fire(_ rig: Rig, _ car: Car, _ subject: XZ) {
        // Out of the window on the side the taxi is on.
        let toX = subject.x - car.x, toZ = subject.z - car.z
        let h = hypot(toX, toZ)
        let len = h == 0 ? 1 : h
        var at = SIMD3(car.x + (toX / len) * FLASH_OUT, FLASH_UP, car.z + (toZ / len) * FLASH_OUT)
        if !PAP_CLASSIC {
            let e = eye(rig), c = cos(car.yaw), s = sin(car.yaw)
            at = SIMD3(car.x + (c * e.x + s * e.z) * CAR_SCALE, e.y * CAR_SCALE, car.z + (c * e.z - s * e.x) * CAR_SCALE)
        }
        flashes[nextFlash].position = at + VIEW_DIR * STANDOFF
        flashes[nextFlash].pool = SIMD3(car.x + (toX / len) * POOL_OUT, POOL_Y, car.z + (toZ / len) * POOL_OUT)
        flashes[nextFlash].t = 0
        flashes[nextFlash].tilt += 0.9
        nextFlash = (nextFlash + 1) % FLASHES
        if state.stake != nil { return }
        state.shots += 1
        state.shotX = taxi.x
        state.shotZ = taxi.z
    }

    private func drawFlashes(_ dt: Double) {
        for n in flashes.indices {
            if flashes[n].t >= FLASH_LIFE { flashes[n].visible = false; continue }
            flashes[n].t += dt
            let t = flashes[n].t
            let level = t >= FLASH_LIFE ? 0 : t < FLASH_PEAK ? t / FLASH_PEAK : pow(1 - (t - FLASH_PEAK) / (FLASH_LIFE - FLASH_PEAK), 2)
            flashes[n].visible = level > 0
            if !(level > 0) { continue }
            flashes[n].quaternion = multiplyQuaternions(BILLBOARD, axisAngle(SIMD3(0, 0, 1), flashes[n].tilt))
            flashes[n].scale = FLASH_SIZE * (0.4 + 0.6 * level)
            flashes[n].level = level
        }
    }

    /// Once a frame, after the traffic step. `aboard` is the fare in the taxi: a celebrity starts the
    /// chase, anyone else (or nobody) ends it. `waiting` is the celebrity at the kerb, if there is one,
    /// and `kerb` where they stand.
    func update(_ dt: Double, _ aboard: Fare?, _ waiting: Fare? = nil, _ kerb: XZ? = nil) {
        let celeb = aboard?.special == .celeb ? aboard : nil
        let stake = PAP_CLASSIC || celeb != nil ? nil : waiting
        if let celeb, celeb !== state.fare { start(celeb) } else if celeb == nil && state.fare != nil { stop() }
        else if state.stake != nil && celeb == nil && stake !== state.stake { stop() }
        if let stake, let kerb, stake !== state.stake { stakeOut(stake, kerb) }
        let staked = state.stake != nil
        let subject = staked ? state.kerb : XZ(x: taxi.x, z: taxi.z)

        for (n, rig) in rigs.enumerated() {
            if rig.car == nil && (state.fare != nil || staked) && !state.lost {
                rig.due -= dt
                if rig.due <= 0 && !enter(rig) { rig.due = 0.25 }
            }
            guard let car = rig.car else { continue }
            // Taken off the road from under us (a reset, a wreck cleared away). A wreck counts as
            // shaken off for the rest of the ride.
            if !traffic.cars.contains(where: { $0 === car }) {
                rig.wrecked = !rig.leaving
                rig.car = nil
                rig.visible = false
                continue
            }
            if rig.leaving {
                rig.offFrame = seen(car.x, car.z, 2) ? 0 : rig.offFrame + dt
                if rig.offFrame >= OFF_FRAME { retire(rig) }
                continue
            }
            if car.crashed { rig.wrecked = true; continue }
            if staked { circle(rig, n, car) } else { chase(rig, car) }
            let near = hypot(car.x - subject.x, car.z - subject.z)
            rig.age += dt
            if near < SHOOT_DIST && !staked { rig.arrived = true }
            car.chase = staked ? 0 : rig.arrived ? CHASE_SHARE : HURRY_SHARE
            turnShooter(rig, car, subject, dt)
            if !staked && !(PAP_CLASSIC ? state.shots > 0 : rig.arrived) && rig.age > CATCH_GIVE && !seen(car.x, car.z, 2) {
                retire(rig)
                rig.due = 0
                continue
            }
            rig.shootIn -= dt
            if rig.shootIn <= 0 {
                if rig.burst <= 0 { rig.burst = PAP_CLASSIC ? 1 : rng.int(BURST.0, BURST.1) }
                rig.burst -= 1
                rig.shootIn = rig.burst > 0 ? BURST_GAP : rng.range(SHOOT_GAP.0, SHOOT_GAP.1)
                if near < SHOOT_DIST && seen(car.x, car.z, -1) { fire(rig, car, subject) }
            }
        }

        // Lost them: every car a long way back or wrecked, for long enough, and only once one has
        // taken a picture and the taxi has driven off from there.
        if let fare = state.fare, !state.lost {
            let fled = state.shots > 0 && hypot(taxi.x - state.shotX, taxi.z - state.shotZ) > FLEE_DIST
            let left = rigs.allSatisfy { rig in
                rig.out && (rig.wrecked || (fled && rig.car.map { hypot($0.x - taxi.x, $0.z - taxi.z) > LOSE_DIST } ?? false))
            }
            state.behind = left ? state.behind + dt : 0
            if state.behind >= LOSE_TIME {
                state.lost = true
                for rig in rigs { leave(rig) }
                onLost(fare)
            }
        }
        drawFlashes(dt)
    }

    func reset() {
        state.fare = nil
        state.stake = nil
        state.lost = false
        state.behind = 0
        for rig in rigs { retire(rig) }
        for n in flashes.indices { flashes[n].t = .infinity; flashes[n].visible = false }
    }

    /// The cars out now.
    func cars() -> [Car] { rigs.compactMap { $0.car } }
    /// How many cars' room they take on the road (`ShiftPlan.cars`).
    func room() -> Int { PAP_CLASSIC ? 0 : rigs.filter { $0.car != nil || $0.due < .infinity }.count }
    /// True while any car is chasing (not driving off).
    func chasing() -> Bool { rigs.contains { $0.car != nil && !$0.leaving } }

    // MARK: drawing

    private static let paint: SIMD3<Double> = { let c = hexLinear(SpecialPalette.paparazziBody); return SIMD3(Double(c.x), Double(c.y), Double(c.z)) }()
    private var everOut = false

    /// The cars and their wrecks into the frame's vehicle pools. Each live car has the slot
    /// `traffic.MAX_AMBIENT + n` and its wreck the one PAP_CARS past that: the same slots every frame,
    /// so the replay's tape never blends one car into another. An unused slot is at zero scale, which
    /// the renderer drops before it counts a pool against its capacity.
    func draw(into out: inout [String: InstanceSet]) {
        if !everOut && !rigs.contains(where: { $0.visible }) { return }
        everOut = true
        for (n, rig) in rigs.enumerated() {
            put(&out, n, rig.visible ? compose(rig.position, rig.quaternion, SIMD3(repeating: CAR_SCALE)) : zeroMatrix, rig.wheelAngle, Paparazzi.paint)
        }
        drawWrecks(into: &out)
    }
    /// The wrecks alone, over the tape's frame: the replay moves them itself (`GuestWreck.draw`).
    func drawWrecks(into out: inout [String: InstanceSet]) {
        if !everOut { return }
        for (n, rig) in rigs.enumerated() {
            guard let w = rig.lastWreck?.draw, w.visible else { put(&out, PAP_CARS + n, zeroMatrix, 0, Paparazzi.paint); continue }
            let q = w.quaternion.vector
            func d(_ v: SIMD3<Float>) -> SIMD3<Double> { SIMD3(Double(v.x), Double(v.y), Double(v.z)) }
            let base = Paparazzi.paint * d(w.tint)
            let soot = SIMD3(Double(w.toward.x), Double(w.toward.y), Double(w.toward.z))
            put(&out, PAP_CARS + n, compose(d(w.position), SIMD4(Double(q.x), Double(q.y), Double(q.z), Double(q.w)), d(w.scale)),
                rig.wheelAngle, base + (soot - base) * Double(w.toward.w), alpha: w.opacity < 1 ? Double(w.opacity) : nil)
        }
    }
    private func put(_ out: inout [String: InstanceSet], _ k: Int, _ matrix: M4, _ steer: Double, _ paint: SIMD3<Double>, alpha: Double? = nil) {
        guard let rig = traffic.rig else { return }
        let slot = traffic.MAX_AMBIENT + k
        func write(_ mesh: Mesh, _ at: Int, _ m: M4) {
            guard var set = out[mesh.name] else { return }
            // Nothing between the traffic's last car and these: a stale matrix there would be drawn.
            for gap in set.count..<max(set.count, at) { set.put(gap, zeroMatrix) }
            set.count = max(set.count, at + 1)
            set.put(at, m)
            set.paint(at, paint)
            if let alpha { set.fade(at, alpha) }
            else if at < set.alphas.count { set.alphas[at] = 1 }
            out[mesh.name] = set
        }
        write(.cars, slot, matrix)
        let turn = axisAngle(SIMD3(0, 1, 0), steer)
        for (w, anchor) in rig.front.enumerated() {
            write(.carWheels, slot * rig.front.count + w, multiply(matrix, compose(anchor, turn, SIMD3(1, 1, 1))))
        }
        for (e, end) in rig.bumpers.enumerated() {
            write(.carBumpers, slot * rig.bumpers.count + e, multiply(matrix, compose(end, identityQ, SIMD3(1, 1, 1))))
        }
    }

    private var flashNodes: [KitNode] = [], poolNodes: [KitNode] = [], shooters: [KitNode] = []
    /// A photographer is up, and `Shooter.geometry` is wanted by the renderer.
    private(set) var shooting = false
    private static let FLAT = axisAngle(SIMD3(1, 0, 0), -Double.pi / 2)
    private static let light = hexLinear(SpecialPalette.paparazziFlash)
    /// The flashes on their quads, copied from the fender glint's the first time one fires.
    func pose(kit: Kit, aside: Bool = false) {
        poseShooters(kit, aside)
        if flashNodes.isEmpty {
            guard flashes.contains(where: { $0.visible }), let quad = kit.node("taxi-glint-0") else { return }
            flashNodes = flashes.map { _ in kit.clone(quad) }
            if !PAP_CLASSIC { poolNodes = flashes.map { _ in kit.clone(quad) } }
        }
        for (n, f) in zip(poolNodes, flashes) {
            n.visible = f.visible
            if !f.visible { continue }
            n.setPosition(f.pool.x, f.pool.y, f.pool.z)
            let q = Paparazzi.FLAT
            n.quaternion = simd_quatf(ix: Float(q.x), iy: Float(q.y), iz: Float(q.z), r: Float(q.w))
            n.setScale(POOL_SIZE)
            n.shade = 268435456              // Renderer.GLINT
            n.params[0] = SIMD4(Paparazzi.light, Float(f.level * POOL_LEVEL))
            n.params[1] = SIMD4(POOL_CORE, 0)
        }
        for (n, f) in zip(flashNodes, flashes) {
            n.visible = f.visible
            if !f.visible { continue }
            n.setPosition(f.position.x, f.position.y, f.position.z)
            n.quaternion = simd_quatf(ix: Float(f.quaternion.x), iy: Float(f.quaternion.y), iz: Float(f.quaternion.z), r: Float(f.quaternion.w))
            n.setScale(f.scale)
            n.shade = 268435456              // Renderer.GLINT
            n.params[0] = SIMD4(Paparazzi.light, Float(f.level))
            n.params[1] = SIMD4(FLASH_CORE, 0)
        }
    }

    /// The photographers, each a copy of a kit suitcase at the top of the tree with `Shooter`'s vertices.
    private func poseShooters(_ kit: Kit, _ aside: Bool) {
        shooting = !PAP_CLASSIC && !aside && rigs.contains { $0.visible }
        if shooters.isEmpty {
            guard shooting, let bag = kit.node("luggage-\(LUGGAGE_KINDS[0])") else { return }
            // A second run finds the first one's.
            shooters = kit.all(bag.name).filter { $0.geometryKey == Shooter.KEY }
            while shooters.count < rigs.count {
                let n = kit.cloneToTop(bag)
                n.geometryKey = Shooter.KEY
                shooters.append(n)
            }
        }
        for (n, rig) in zip(shooters, rigs) {
            n.visible = shooting && rig.visible
            if !n.visible { continue }
            let m = multiply(compose(rig.position, rig.quaternion, SIMD3(repeating: CAR_SCALE)),
                             compose(SIMD3(WINDOW_X, WINDOW_Y, rig.side * WINDOW_Z), identityQ, SIMD3(1, 1, 1)))
            n.setPosition(m[12], m[13], m[14])
            // Rx(lean) · Ry(aim): turned on their own feet, then tipped out of the car.
            let stance = quatTimes(axisAngle(SIMD3(1, 0, 0), rig.side * LEAN), axisAngle(SIMD3(0, 1, 0), rig.aim))
            let q = quatTimes(rig.quaternion, stance)
            n.quaternion = simd_quatf(ix: Float(q.x), iy: Float(q.y), iz: Float(q.z), r: Float(q.w))
            n.setScale(CAR_SCALE * max(rig.lean, 1e-3))
        }
    }
}

/// geometry/shooter.js: a photographer leaning out of a side window, camera at the eye. Origin at the
/// sill, facing +X. Built here rather than baked: a dozen rounded boxes, painted by vertex.
enum Shooter {
    static let KEY = "paparazzi-shooter"
    static let EYE_X = 0.95, EYE_Y = 1.22
    static let geometry: DynamicGeometry = {
        typealias P = SpecialPalette
        var g = DynamicGeometry()
        func box(_ size: SIMD3<Double>, _ hex: String, _ at: SIMD3<Double>, turn: Double = 0, round: Double = 0.1) {
            roundedBox(size, min(round, 0.45 * min(size.x, size.y, size.z)), hexLinear(hex), at, turn, into: &g)
        }
        box(SIMD3(0.5, 0.95, 0.84), P.shooterShirt, SIMD3(0, 0.32, 0))
        box(SIMD3(0.56, 0.6, 0.6), P.shooterSkin, SIMD3(0.04, 1.12, 0), round: 0.14)
        box(SIMD3(0.64, 0.24, 0.68), P.shooterHair, SIMD3(-0.02, 1.44, 0))
        box(SIMD3(0.2, 0.44, 0.66), P.shooterHair, SIMD3(-0.24, 1.2, 0), round: 0.08)
        for side in [-1.0, 1.0] {
            box(SIMD3(0.62, 0.24, 0.24), P.shooterShirt, SIMD3(0.3, 0.74, side * 0.5), turn: 0.5)
            box(SIMD3(0.24, 0.24, 0.24), P.shooterSkin, SIMD3(0.6, 1.0, side * 0.42), round: 0.08)
        }
        box(SIMD3(0.3, 0.46, 0.7), P.shooterCamera, SIMD3(0.56, 1.16, 0), round: 0.06)
        box(SIMD3(0.36, 0.36, 0.36), P.shooterCamera, SIMD3(0.86, 1.14, 0), round: 0.12)
        box(SIMD3(0.06, 0.26, 0.26), P.shooterLens, SIMD3(1.03, 1.14, 0), round: 0.02)
        box(SIMD3(0.22, 0.2, 0.4), P.paparazziFlash, SIMD3(0.58, 1.49, 0), round: 0.05)
        return g
    }()

    /// three's RoundedBoxGeometry at one segment: each face three by three, the outer ring bent over the edge.
    private static func roundedBox(_ size: SIMD3<Double>, _ r: Double, _ paint: SIMD3<Float>, _ at: SIMD3<Double>, _ turn: Double,
                                   into g: inout DynamicGeometry) {
        let grid = [-0.5, -1.0 / 6, 1.0 / 6, 0.5]
        let core = size / 2 - SIMD3(repeating: r)
        let c = cos(turn), s = sin(turn)
        func spin(_ v: SIMD3<Double>) -> SIMD3<Double> { SIMD3(v.x * c - v.y * s, v.x * s + v.y * c, v.z) }
        func corner(_ p: SIMD3<Double>) -> (SIMD3<Double>, SIMD3<Double>) {
            let sign = SIMD3(p.x < 0 ? -1.0 : 1, p.y < 0 ? -1.0 : 1, p.z < 0 ? -1.0 : 1)
            var n = p - sign / 6
            n /= (n.x * n.x + n.y * n.y + n.z * n.z).squareRoot()
            return (spin(core * sign + n * r) + at, spin(n))
        }
        for axis in 0..<3 {
            for side in [-0.5, 0.5] {
                func point(_ u: Int, _ v: Int) -> (SIMD3<Double>, SIMD3<Double>) {
                    var p = SIMD3<Double>(0, 0, 0)
                    p[axis] = side; p[(axis + 1) % 3] = grid[u]; p[(axis + 2) % 3] = grid[v]
                    return corner(p)
                }
                for u in 0..<3 {
                    for v in 0..<3 {
                        let quad = [point(u, v), point(u + 1, v), point(u + 1, v + 1), point(u, v + 1)]
                        for k in side > 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2] {
                            let (p, n) = quad[k]
                            g.positions += [Float(p.x), Float(p.y), Float(p.z)]
                            g.normals += [Float(n.x), Float(n.y), Float(n.z)]
                            g.colors += [paint.x, paint.y, paint.z]
                        }
                    }
                }
            }
        }
    }
}
