import Foundation
import simd

// game/paparazzi.js: the celebrity's photographers (`SpecialKind.celeb`, Game/SpecialRiders.swift).
// Two black cars in traffic, guests like the fire engine: they come on off screen a block or two away
// as the celebrity gets in, drive at the junction the taxi is heading into, and fire camera flashes
// when they are close and on screen. Every one of them more than LOSE_DIST back (or wrecked) for
// LOSE_TIME in a row and the celebrity tips; then they drive off and go once out of frame.
//
// The logic is the web's line for line, with the same draws in the same order
// (tools/streettrace/paparazzi.mjs). What differs is how they are drawn. The web gives each car a mesh
// of its own and the flashes six quads; the app has neither in its kit, so:
//
// - the cars are extra instances in the traffic's own pools (`cars`, `carWheels`, `carBumpers`), past
//   every slot the traffic uses, painted `paparazziBody`: the same body, and the crash replay's tape
//   records those pools already. A wrecked one is drawn the same way in a slot of its own, off the
//   crash's stand-in (`GuestWreck.draw`), so a later celebrity's car never fights it for a slot;
// - the flashes are copies of the fender glint's quad with a fatter core (`params[1]`, Glint's flag).

let PAP_CARS = 2
/// Seconds between the celebrity getting in and each car coming on.
let PAP_STAGGER = [0.4, 1.6]
/// Share of a chasing cop's speed and pull (`car.chase`).
let CHASE_SHARE = 0.7
/// World units off the taxi that count as left behind, and for how long all of them have to be.
let LOSE_DIST = 30.0
let LOSE_TIME = 2.5
/// And how far the taxi has to have driven from where the last picture was taken: a parked taxi's
/// photographers can circle past LOSE_DIST on their own.
let FLEE_DIST = 20.0
/// A car this long out with no picture taken yet comes on again, nearer, once it is out of frame.
let CATCH_GIVE = 8.0
/// In range for a picture, and the seconds between flashes.
let SHOOT_DIST = PITCH + 1.5
private let SHOOT_GAP = (0.35, 0.9)
private let ENTER_MIN = 16.0
private let OFF_FRAME = 0.5
private let FLASH_LIFE = 0.3
private let FLASH_PEAK = 0.04
private let FLASH_SIZE = 4.0
private let FLASH_CORE = SIMD3<Float>(0.34, 0.85, 0.55)
private let FLASHES = 6
private let FLASH_UP = 1.9
private let FLASH_OUT = 0.9
private let STANDOFF = 1.5

final class Paparazzi {
    /// One photographer's car. The object is also the root the traffic knows its skin by.
    final class Rig {
        fileprivate(set) var car: Car? = nil
        fileprivate(set) var due = Double.infinity
        fileprivate(set) var shootIn = 0.0
        fileprivate(set) var leaving = false, out = false, wrecked = false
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
        var quaternion = identityQ
        var scale = 1.0
        var level = 0.0
        var t = Double.infinity
        var tilt: Double
    }
    struct State {
        /// The celebrity they are after, while they are.
        var fare: Fare? = nil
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
        guard let car = traffic.enterGuest(near: XZ(x: taxi.x, z: taxi.z), isTruck: false, accept: { [seen] lane, s in
            let at = lane.path.at(s)
            return !seen(at.x, at.z, 3)
        }, minReach: ENTER_MIN) else { return false }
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
        car.chase = CHASE_SHARE
        rig.car = car
        rig.aimKey = nil
        rig.leaving = false
        rig.offFrame = 0
        rig.out = true
        rig.age = 0
        rig.wrecked = false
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
        state = State(fare: fare)
        for (n, rig) in rigs.enumerated() {
            if rig.car != nil { retire(rig) }
            rig.out = false
            rig.wrecked = false
            rig.due = PAP_STAGGER[min(n, PAP_STAGGER.count - 1)]
        }
    }

    /// The chase is over, one way or another: whoever is out drives off.
    private func stop() {
        state.fare = nil
        for rig in rigs {
            rig.due = .infinity
            leave(rig)
        }
    }

    private func fire(_ car: Car) {
        // Out of the window on the side the taxi is on.
        let toX = taxi.x - car.x, toZ = taxi.z - car.z
        let h = hypot(toX, toZ)
        let len = h == 0 ? 1 : h
        flashes[nextFlash].position = SIMD3(car.x + (toX / len) * FLASH_OUT, FLASH_UP, car.z + (toZ / len) * FLASH_OUT) + VIEW_DIR * STANDOFF
        flashes[nextFlash].t = 0
        flashes[nextFlash].tilt += 0.9
        nextFlash = (nextFlash + 1) % FLASHES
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
    /// chase, anyone else (or nobody) ends it.
    func update(_ dt: Double, _ aboard: Fare?) {
        let celeb = aboard?.special == .celeb ? aboard : nil
        if let celeb, celeb !== state.fare { start(celeb) } else if celeb == nil && state.fare != nil { stop() }

        for rig in rigs {
            if rig.car == nil && state.fare != nil && !state.lost {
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
            chase(rig, car)
            let near = hypot(car.x - taxi.x, car.z - taxi.z)
            rig.age += dt
            if state.shots == 0 && rig.age > CATCH_GIVE && !seen(car.x, car.z, 2) {
                retire(rig)
                rig.due = 0
                continue
            }
            rig.shootIn -= dt
            if rig.shootIn <= 0 {
                rig.shootIn = rng.range(SHOOT_GAP.0, SHOOT_GAP.1)
                if near < SHOOT_DIST && seen(car.x, car.z, -1) { fire(car) }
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
        state.lost = false
        state.behind = 0
        for rig in rigs { retire(rig) }
        for n in flashes.indices { flashes[n].t = .infinity; flashes[n].visible = false }
    }

    /// The cars out now.
    func cars() -> [Car] { rigs.compactMap { $0.car } }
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

    private var flashNodes: [KitNode] = []
    private static let light = hexLinear(SpecialPalette.paparazziFlash)
    /// The flashes on their quads, copied from the fender glint's the first time one fires.
    func pose(kit: Kit) {
        if flashNodes.isEmpty {
            guard flashes.contains(where: { $0.visible }), let quad = kit.node("taxi-glint-0") else { return }
            flashNodes = flashes.map { _ in kit.clone(quad) }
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
}
