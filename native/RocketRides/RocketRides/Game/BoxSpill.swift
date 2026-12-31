import Foundation
import simd

// game/boxspill.js: a box truck that is hit spills its load. Its back doors swing open (two leaves
// on springs) and crates tumble out of the hold, bounce, skid and lie in the road a while before
// they sink away; a car that drives into one knocks it on. Scenery: no HP, no score. The harder the
// hit the more come out (`boxesFor`), a wreck empties up to SPILL_MAX at once, and a truck has
// TRUCK_LOAD to give over its life.
//
// The three pools are the kit's, filled by name: `spilt-boxes` (the crates, with their tints),
// `truck-doors` (two leaves a slot) and `truck-holds` (the dark hold behind them). A dead slot is
// parked at zero scale, as the web parks it.
//
// main.js wiring (L3533): built with `makeRng(runSeed + 529)`; `onLand` kicks a dust burst when
// `v > 1.5`; `onPunt` is the knock sound and, `byTaxi`, the camera; `hit(other, closing, nx, nz)`
// from the taxi's collision (L4170), `wreck(car, speed)` from a truck's wreck (L4212, L4281);
// `update(dt, traffic.cars)` every frame (L9703).

/// The constants of game/boxspill.js, under one name so none of them can clash with another file's.
private enum BS {
    // How many come out of a hit: one from a closing speed of SPILL_FROM, one more every SPILL_PER.
    static let SPILL_FROM = 2.0
    static let SPILL_PER = 2.6
    static let SPILL_MAX = 8
    static let POOL = 32
    static let DOOR_SLOTS = 6
    static let STAGGER = 0.07          // seconds between boxes out of the same hit
    static let FIRST_OUT = 0.06
    static let KICK = (2.4, 4.2)       // how fast a box leaves the back, relative to the truck
    static let KICK_PER_UNIT = 0.08
    static let POP_VY = (1.4, 3.4)
    static let SPREAD = 0.9
    static let SIDE_PUSH = 0.06
    static let SIDE_MAX = 1.2
    static let TUMBLE = (5.0, 10.0)
    // Off the flatbed's open deck (`fling`): bucked up off the bed rather than poured from a door.
    static let DECK_KICK = 0.45
    static let DECK_POP_VY = (2.4, 4.4)
    static let DECK_POP_PER_UNIT = 0.1
    static let DECK_POP_MAX = 2.5
    static let RIVER_MARGIN = 6.0
    static let GRAVITY = 24.0
    static let BOUNCE = 0.32
    static let BOUNCE_MIN_VY = 3.0
    static let BOUNCE_KEEP = 0.6
    static let SKID_DECEL = 11.0
    static let SETTLE = 0.24
    static let REST_LIFE = 6.0
    static let REST_LIFE_RIVER = 1.5
    static let SINK_TIME = 0.8
    static let HIT_Y = 1.5
    static let PUNT_MIN_V = 3.0
    static let PUNT_V = 1.15
    static let PUNT_VY = (2.2, 4.0)
    static let PUNT_COOLDOWN = 0.5
    // The doors: a spring toward DOOR_OPEN, a stop at DOOR_STOP, kicked by the hit.
    static let DOOR_OPEN = 2.4
    static let DOOR_STOP = 4.2
    static let DOOR_K = 38.0
    static let DOOR_C = 4.5
    static let DOOR_KICK = 16.0
    static let DOOR_KICK_PER_UNIT = 0.35

    static func clamp01(_ v: Double) -> Double { max(0, min(1, v)) }
    static func smoothstep(_ t: Double) -> Double { t * t * (3 - 2 * t) }
}

/// How many crates a box truck holds over its life.
let BOXSPILL_TRUCK_LOAD = 10
/// `boxesFor(closing)`: how many come out of a hit at this closing speed.
func boxesFor(_ closing: Double) -> Int {
    // Math.round
    max(1, min(BS.SPILL_MAX, Int(((closing - BS.SPILL_FROM) / BS.SPILL_PER + 0.5).rounded(.down))))
}
/// `spills(car)`: a plain box truck, not the flatbed, a guest, a cruiser or the taxi.
func boxSpills(_ car: Car?) -> Bool {
    guard let car else { return false }
    return car.isTruck && !car.flatbed && !car.guest && !car.police && !car.isTaxi
}

final class SpiltBox {
    struct Spec { let closing: Double, nx: Double, nz: Double, wreck: Bool, row: Int }
    let turn: Double
    var phase = "free"           // free | wait | air | skid | rest | sink
    var age = 0.0, wait = 0.0, life = 0.0, born = 0.0
    /// The truck it came off, which it cannot be punted by.
    var from: Car? = nil
    var spec: Spec? = nil
    var x = 0.0, y = 0.0, z = 0.0, vx = 0.0, vy = 0.0, vz = 0.0
    var bounces = 0
    var cool = 0.0
    var axis = SIMD3<Double>(0, 0, 0)
    var spin = 0.0
    var quat = identityQ, qLand = identityQ
    var restYaw = 0.0
    var sx = 0.0, sz = 0.0, dirX = 0.0, dirZ = 0.0, skidV = 0.0, tSkid = 0.0
    init(turn: Double, life: Double) { self.turn = turn; self.life = life }
}

final class TruckDoorSlot {
    struct Leaf { var a = 0.0, w = 0.0; let k: Double }
    var car: Car? = nil
    // Two leaves, each its own spring so they never move in lockstep.
    var leaves = [Leaf(k: BS.DOOR_K), Leaf(k: BS.DOOR_K * 1.15)]
    var used = 0.0
}

final class BoxSpill {
    struct LandEvent { let x: Double, z: Double, v: Double }
    struct PuntEvent { let x: Double, z: Double, yaw: Double, v: Double, byTaxi: Bool }

    private let rng: Rng
    private let traffic: Traffic
    private(set) var boxes: [SpiltBox] = []
    private(set) var doors: [TruckDoorSlot] = []
    private var tints: [SIMD3<Double>] = []
    /// The web's `WeakMap` of what each truck has left aboard.
    private final class Aboard { weak var car: Car?; var n: Int; init(_ car: Car, _ n: Int) { self.car = car; self.n = n } }
    private var load: [Aboard] = []
    private var clock = 0.0
    private var landListeners: [(LandEvent) -> Void] = []
    private var puntListeners: [(PuntEvent) -> Void] = []
    private var boxSet = InstanceSet(), leafSet = InstanceSet(), holdSet = InstanceSet()
    private static let ZERO = compose(.zero, identityQ, .zero)
    private static let qFlip = streetAxisAngle(SIMD3(1, 0, 0), Double.pi)

    /// Called with `{ x, z, v }` each time a box hits the road.
    func onLand(_ cb: @escaping (LandEvent) -> Void) { landListeners.append(cb) }
    /// Called with `{ x, z, yaw, v, byTaxi }` when a car drives into a box and knocks it on.
    func onPunt(_ cb: @escaping (PuntEvent) -> Void) { puntListeners.append(cb) }

    init(rng: Rng, traffic: Traffic) {
        self.rng = rng
        self.traffic = traffic
        let looks = (0..<BS.POOL).map { _ in crateLook(rng) }
        tints = looks.map { $0.tint }
        boxes = looks.map { SpiltBox(turn: $0.turn, life: BS.REST_LIFE) }
        doors = (0..<BS.DOOR_SLOTS).map { _ in TruckDoorSlot() }
        for (n, t) in tints.enumerated() { boxSet.paint(n, t) }
        boxSet.count = BS.POOL
        leafSet.count = BS.DOOR_SLOTS * 2
        holdSet.count = BS.DOOR_SLOTS
        write()
    }

    private func overRiver(_ z: Double) -> Bool {
        guard let banks = riverBanks() else { return false }
        return z > banks.z0 - BS.RIVER_MARGIN && z < banks.z1 + BS.RIVER_MARGIN
    }
    private func ground(_ x: Double, _ z: Double) -> Double { deckHeightAt(x, z).y }

    /// The truck's pose: its body instance as the traffic last wrote it, or rebuilt from the car where
    /// that slot is parked (a wreck's is zeroed) or gone.
    private func poseOf(_ car: Car) -> M4 {
        if !car.crashed, !traffic.buffers.isEmpty, car.instanceIndex >= 0,
           car.instanceIndex < traffic.buffers[Mesh.trucks.rawValue].count, let m = crateTruckMatrix(traffic, car) {
            if m[0] != 0 || m[2] != 0 { return m }
        }
        return compose(SIMD3(car.x, ground(car.x, car.z), car.z), streetAxisAngle(crateUp, car.yaw), SIMD3(repeating: CAR_SCALE))
    }

    private func aboard(_ car: Car) -> Int? {
        load.removeAll { $0.car == nil }
        return load.first { $0.car === car }?.n
    }
    private func setAboard(_ car: Car, _ n: Int) {
        if let a = load.first(where: { $0.car === car }) { a.n = n } else { load.append(Aboard(car, n)) }
    }

    private func doorFor(_ car: Car) -> TruckDoorSlot {
        if let slot = doors.first(where: { $0.car === car }) { return slot }
        let slot = doors.first { $0.car == nil } ?? doors.dropFirst().reduce(doors[0]) { a, b in a.used <= b.used ? a : b }
        slot.car = car
        for k in slot.leaves.indices { slot.leaves[k].a = 0; slot.leaves[k].w = 0 }
        return slot
    }

    private func kickDoors(_ car: Car, _ closing: Double) {
        let slot = doorFor(car)
        slot.used = clock
        for k in slot.leaves.indices {
            slot.leaves[k].w += (BS.DOOR_KICK + closing * BS.DOOR_KICK_PER_UNIT) * rng.range(0.85, 1.15)
        }
    }

    private func updateDoors(_ dt: Double) {
        for slot in doors {
            guard let car = slot.car else { continue }
            if car.crashed { slot.car = nil; continue }
            for k in slot.leaves.indices {
                // Substepped: the spring is stiff enough to ring at a 1/30 frame.
                let n = max(1, Int((dt / (1.0 / 120)).rounded(.up)))
                let h = dt / Double(n)
                var leaf = slot.leaves[k]
                for _ in 0..<n {
                    leaf.w += (leaf.k * (BS.DOOR_OPEN - leaf.a) - BS.DOOR_C * leaf.w) * h
                    leaf.a += leaf.w * h
                    if leaf.a > BS.DOOR_STOP { leaf.a = BS.DOOR_STOP; leaf.w = -0.35 * abs(leaf.w) }
                    if leaf.a < 0 { leaf.a = 0; leaf.w = 0.3 * abs(leaf.w) }
                }
                slot.leaves[k] = leaf
            }
        }
    }

    private func takeBox() -> SpiltBox? {
        if let free = boxes.first(where: { $0.phase == "free" }) { return free }
        var oldest: SpiltBox? = nil
        for b in boxes where (b.phase == "rest" || b.phase == "sink") && (oldest == nil || b.born < oldest!.born) { oldest = b }
        return oldest
    }

    private func queue(_ car: Car, _ n: Int, closing: Double, nx: Double = 0, nz: Double = 0, wreck: Bool = false) -> Int {
        for k in 0..<max(0, n) {
            guard let box = takeBox() else { return k }
            box.phase = "wait"
            box.wait = BS.FIRST_OUT + Double(k) * BS.STAGGER
            box.from = car
            box.born = clock
            // A wreck's load goes all at once (`wreck`), laid out the hold deep: four to a layer.
            box.spec = SpiltBox.Spec(closing: closing, nx: nx, nz: nz, wreck: wreck, row: wreck ? k : k % 4)
        }
        return n
    }

    private func emerge(_ box: SpiltBox) {
        let car = box.from!
        let spec = box.spec!
        let truckMatrix = poseOf(car)
        // Out of the back of the hold, from the row it was stacked in (a layer further in for each four).
        let across = (spec.row % 2 != 0 ? 1.0 : -1.0) * (CRATE / 2 + 0.03) + rng.jitter(0.05)
        let up = CRATE_TRUCK_CHASSIS_TOP + CRATE / 2 + (spec.row % 4 >= 2 ? CRATE : 0) + 0.02
        let local = compose(SIMD3(CRATE_BOX_REAR + CRATE * (0.2 + Double(spec.row / 4)), up, across), streetAxisAngle(crateUp, box.turn + rng.jitter(0.15)), crateOne)
        let (pos, quat, _) = crateDecompose(multiply(truckMatrix, local))
        send(box, car, pos, quat, closing: spec.closing, nx: spec.nx, nz: spec.nz, wreck: spec.wreck)
    }

    /// Thrown from `pos`/`quat` with the truck's speed less a kick out the back, the hit's push
    /// across and a pop up. `deck` is the flatbed's open bed (`fling`).
    private func send(_ box: SpiltBox, _ car: Car, _ pos: SIMD3<Double>, _ quat: SIMD4<Double>,
                      closing: Double, nx: Double, nz: Double, wreck: Bool, deck: Bool = false) {
        let fx = cos(car.yaw)
        let fz = -sin(car.yaw)
        let rx = sin(car.yaw)
        let rz = cos(car.yaw)
        let river = overRiver(pos.z) || overRiver(car.z)
        let back = rng.range(BS.KICK.0, BS.KICK.1) * (deck ? BS.DECK_KICK : 1) + closing * BS.KICK_PER_UNIT
        var side = river ? 0 : rng.jitter(BS.SPREAD)
        if !river { side += max(-BS.SIDE_MAX, min(BS.SIDE_MAX, (nx * rx + nz * rz) * closing * BS.SIDE_PUSH)) }
        let along = max(0, car.v) - back
        box.x = pos.x; box.y = pos.y; box.z = pos.z
        box.vx = fx * along + rx * side
        box.vz = fz * along + rz * side
        box.vy = deck
            ? rng.range(BS.DECK_POP_VY.0, BS.DECK_POP_VY.1) + min(BS.DECK_POP_MAX, closing * BS.DECK_POP_PER_UNIT)
            : rng.range(BS.POP_VY.0, BS.POP_VY.1) * (wreck ? 1.5 : 1)
        box.quat = quat
        let ax = rx + rng.jitter(0.3), ay = rng.jitter(0.2), az = rz + rng.jitter(0.3)
        box.axis = crateNormalize(SIMD3(ax, ay, az))
        let tumble = rng.range(BS.TUMBLE.0, BS.TUMBLE.1)
        box.spin = tumble * (rng.chance(0.2) ? -1 : 1)
        box.bounces = 1
        box.cool = 0
        box.phase = "air"
        box.age = 0
    }

    private func land(_ box: SpiltBox, _ g: Double) {
        box.y = g + CRATE_REST_Y
        // `Math.hypot`, not libm's: an ulp off here moves the skid, and a box punted dead on the taxi's
        // centreline takes its side from the sign of that ulp (tools/streettrace boxspill, city 296).
        let h = jsHypot(box.vx, box.vz)
        for cb in landListeners { cb(LandEvent(x: box.x, z: box.z, v: h)) }
        if box.bounces > 0 && -box.vy > BS.BOUNCE_MIN_VY {
            box.bounces -= 1
            box.vy = -box.vy * BS.BOUNCE
            box.vx *= BS.BOUNCE_KEEP
            box.vz *= BS.BOUNCE_KEEP
            box.spin *= 0.5
            return
        }
        box.phase = "skid"
        box.age = 0
        box.sx = box.x
        box.sz = box.z
        box.skidV = h
        box.dirX = h > 1e-6 ? box.vx / h : 0
        box.dirZ = h > 1e-6 ? box.vz / h : 0
        box.tSkid = h / BS.SKID_DECEL
        box.qLand = box.quat
        box.restYaw = atan2(-box.dirZ, box.dirX) + box.turn + rng.jitter(0.6)
        box.life = overRiver(box.z) ? BS.REST_LIFE_RIVER : BS.REST_LIFE
    }

    private func updateBox(_ box: SpiltBox, _ dt: Double) {
        box.cool = max(0, box.cool - dt)
        if box.phase == "wait" {
            box.wait -= dt
            if box.wait <= 0 { emerge(box) }
            return
        }
        box.age += dt
        if box.phase == "air" {
            box.vy -= BS.GRAVITY * dt
            box.x += box.vx * dt
            box.y += box.vy * dt
            box.z += box.vz * dt
            box.quat = multiplyQuaternions(streetAxisAngle(box.axis, box.spin * dt), box.quat)   // premultiply
            let g = ground(box.x, box.z)
            if box.vy < 0 && box.y <= g + CRATE_REST_Y { land(box, g) }
            return
        }
        if box.phase == "skid" {
            let t = min(box.age, box.tSkid)
            let d = box.skidV * t - 0.5 * BS.SKID_DECEL * t * t
            box.x = box.sx + box.dirX * d
            box.z = box.sz + box.dirZ * d
            box.y = ground(box.x, box.z) + CRATE_REST_Y
            let rest = streetAxisAngle(crateUp, box.restYaw)
            box.quat = crateSlerp(box.qLand, rest, BS.smoothstep(BS.clamp01(box.age / BS.SETTLE)))
            if box.age >= max(box.tSkid, BS.SETTLE) {
                box.phase = "rest"
                box.age = 0
                box.quat = rest
            }
            return
        }
        if box.phase == "rest" {
            if box.age >= box.life { box.phase = "sink"; box.age = 0 }
            return
        }
        if box.phase == "sink" {
            box.y = ground(box.x, box.z) + CRATE_REST_Y - (CRATE + 0.1) * BS.smoothstep(BS.clamp01(box.age / BS.SINK_TIME))
            if box.age >= BS.SINK_TIME { box.phase = "free"; box.from = nil }
        }
    }

    private func touching(_ box: SpiltBox, _ car: Car) -> Bool {
        let (hl, hw) = crateExtents(car)
        let dx = box.x - car.x
        let dz = box.z - car.z
        let fx = cos(car.yaw)
        let fz = -sin(car.yaw)
        return abs(dx * fx + dz * fz) < hl + CRATE / 2 && abs(dx * fz - dz * fx) < hw + CRATE / 2
    }

    private func punt(_ box: SpiltBox, _ car: Car) {
        let sv = jsSign(car.v)
        let dir = sv == 0 || sv.isNaN ? 1.0 : sv
        let fx = cos(car.yaw) * dir
        let fz = -sin(car.yaw) * dir
        let speed = max(BS.PUNT_MIN_V, abs(car.v) * BS.PUNT_V)
        let ss = jsSign((box.x - car.x) * fz - (box.z - car.z) * fx)
        let side = ss != 0 && !ss.isNaN ? ss : (rng.chance(0.5) ? 1.0 : -1.0)
        let spray = overRiver(box.z) ? 0 : side * rng.range(0.5, 2)
        box.vx = fx * speed + fz * spray
        box.vz = fz * speed - fx * spray
        box.vy = rng.range(BS.PUNT_VY.0, BS.PUNT_VY.1) + min(2, abs(car.v) * 0.08)
        box.y = max(box.y, ground(box.x, box.z) + CRATE_REST_Y + 0.01)
        let ax = fz + rng.jitter(0.3), ay = rng.jitter(0.3), az = -fx + rng.jitter(0.3)
        box.axis = crateNormalize(SIMD3(ax, ay, az))
        box.spin = rng.range(BS.TUMBLE.0, BS.TUMBLE.1)
        box.bounces = 1
        box.cool = BS.PUNT_COOLDOWN
        box.phase = "air"
        box.age = 0
        for cb in puntListeners { cb(PuntEvent(x: box.x, z: box.z, yaw: car.yaw, v: car.v, byTaxi: car.isTaxi)) }
    }

    private func testPunts(_ cars: [Car]) {
        for box in boxes {
            if box.cool > 0 { continue }
            let low = box.phase == "skid" || box.phase == "rest" || (box.phase == "air" && box.y < BS.HIT_Y)
            if !low { continue }
            for car in cars {
                if car === box.from || car.crashed { continue }
                if touching(box, car) { punt(box, car); break }
            }
        }
    }

    private func write() {
        for n in 0..<BS.POOL {
            let box = boxes[n]
            if box.phase == "free" || box.phase == "wait" { boxSet.put(n, BoxSpill.ZERO); continue }
            boxSet.put(n, compose(SIMD3(box.x, box.y, box.z), box.quat, crateOne))
        }
        for n in 0..<BS.DOOR_SLOTS {
            let slot = doors[n]
            guard let car = slot.car else {
                leafSet.put(n * 2, BoxSpill.ZERO)
                leafSet.put(n * 2 + 1, BoxSpill.ZERO)
                holdSet.put(n, BoxSpill.ZERO)
                continue
            }
            let truckMatrix = poseOf(car)
            holdSet.put(n, truckMatrix)
            for s in 0..<2 {
                let sign = s != 0 ? 1.0 : -1.0
                var quat = streetAxisAngle(crateUp, sign * slot.leaves[s].a)
                if s != 0 { quat = multiplyQuaternions(quat, BoxSpill.qFlip) }
                let local = compose(SIMD3(CRATE_BOX_REAR - CRATE_HINGE_OUT, CRATE_BOX_MID_Y, sign * (TRUCK_W / 2)), quat, crateOne)
                leafSet.put(n * 2 + s, multiply(truckMatrix, local))
            }
        }
    }

    /// The taxi drove into `car` at `closing` along (nx, nz): kick its doors and spill some of its load.
    @discardableResult
    func hit(_ car: Car, _ closing: Double, _ nx: Double = 0, _ nz: Double = 0) -> Int {
        if !boxSpills(car) || car.crashed { return 0 }
        let left = aboard(car) ?? BOXSPILL_TRUCK_LOAD
        kickDoors(car, closing)
        let n = queue(car, min(left, boxesFor(closing)), closing: closing, nx: nx, nz: nz)
        setAboard(car, left - n)
        return n
    }

    /// The flatbed's load thrown off its deck: what `Flatbed.knockOff` took, each from where it stood
    /// and keeping its wood (the free pool slot is repainted).
    @discardableResult
    func fling(_ car: Car, _ crates: [(matrix: M4, tint: SIMD3<Double>)], closing: Double, nx: Double = 0, nz: Double = 0, wreck: Bool = false) -> Int {
        var n = 0
        for crate in crates {
            guard let box = takeBox() else { break }
            box.from = car
            box.born = clock
            box.spec = nil
            if let k = boxes.firstIndex(where: { $0 === box }) { tints[k] = crate.tint; boxSet.paint(k, crate.tint) }
            let (pos, quat, _) = crateDecompose(crate.matrix)
            send(box, car, pos, quat, closing: closing, nx: nx, nz: nz, wreck: wreck, deck: true)
            n += 1
        }
        return n
    }

    /// `car` was wrecked at `closing`: up to SPILL_MAX of what it has left comes out, all of it on
    /// the impact frame (web boxspill.js `wreck`: poured a box at a time, the load was back in the
    /// truck for the crash replay's cuts and barely out again under the fireball).
    @discardableResult
    func wreck(_ car: Car, _ closing: Double) -> Int {
        if !boxSpills(car) { return 0 }
        let left = aboard(car) ?? BOXSPILL_TRUCK_LOAD
        let n = queue(car, min(left, BS.SPILL_MAX), closing: closing, wreck: true)
        setAboard(car, left - n)
        for box in boxes where box.phase == "wait" && box.from === car && (box.spec?.wreck ?? false) { emerge(box) }
        write()
        return n
    }

    /// main.js L9703: `boxSpill.update(dt, traffic.cars)`.
    func update(_ dt: Double, _ cars: [Car] = []) {
        clock += dt
        updateDoors(dt)
        for box in boxes where box.phase != "free" { updateBox(box, dt) }
        testPunts(cars)
        write()
    }

    /// Boxes still aboard `car`.
    func aboardCount(_ car: Car) -> Int { aboard(car) ?? BOXSPILL_TRUCK_LOAD }

    /// The three pools, by their names in the scene.
    func instances() -> [String: InstanceSet] { ["spilt-boxes": boxSet, "truck-doors": leafSet, "truck-holds": holdSet] }
}
