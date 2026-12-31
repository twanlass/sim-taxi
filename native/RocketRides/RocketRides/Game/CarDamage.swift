import Foundation
import simd

// game/cardamage.js: what a bump leaves on the ambient car the taxi hit. Up to eight cars wear a
// rig at once: a popped bonnet and/or boot, lamps hanging on their wires, and (through
// `car.wear`, which the traffic's own render pass reads) a bumper dragging by one corner.
// Four pools, by their web names: `carDamageLids`, `carDamageOpenings`, `carDamageLamps`,
// `carDamageWires`.

private let POOL_SIZE = 8
private let BUMPER_CLOSING = 15.0
private let LID_POP = HOOD_POP
private let CD_SPARK_EVERY = 0.09
private let CD_CORNERS: [(Double, Double)] = [(1, 1), (1, -1), (-1, 1), (-1, -1)]

final class CarDamage {
    final class RigState {
        let car: Car
        let wear: Wear
        let slot: Int
        var hood: DamageLid? = nil
        var boot: DamageLid? = nil
        var lamps: [String: DamageLamp] = [:]
        var corners: [(key: String, n: Int)] = []
        var worst = (end: -1.0, side: 1.0)
        var hits = 0
        var phase: Double
        var sparkIn = 0.0
        var lastV: Double
        init(car: Car, wear: Wear, slot: Int, phase: Double) {
            self.car = car; self.wear = wear; self.slot = slot; self.phase = phase
            lastV = max(0, car.v)
        }
    }
    private let POOL: Int
    private let traffic: Traffic
    private let fx: CrashFx
    private let roadY: Double
    private let rng: () -> Double
    // LOOK: all four are propMaterial() (the lit prop look), cast and receive shadows.
    // carDamageLids: Box(1, 0.06, CAR_W * 0.94) hinged at its -x edge, white with FINISH.PAINT,
    //   coloured by instanceColor (the car's paint).
    // carDamageOpenings: Box(1, 0.02, CAR_W * 0.82) baked taxiTrim (the dark bay under a lid).
    // carDamageLamps: Box(0.24, 0.46, 0.46), white, instanceColor headlight (front two) or
    //   lightRed (rear two).  carDamageWires: Box(0.05, 1, 0.05) hung from its top, baked taxiTrim.
    let lids: CrashPool, holes: CrashPool, housings: CrashPool, wires: CrashPool
    private let front = CrashPalette.headlight
    private let rear = CrashPalette.lightRed
    private let sockets: (car: [CV3], truck: [CV3])
    private var rigs: [RigState?]
    private var activeCount = 0
    private let FLIP = axisAngle(CV3(0, 1, 0), Double.pi)
    private let Z = CV3(0, 0, 1)

    /// main.js L4112: `rng: () => makeRng(runSeed + 137).next()` (one stream, made once).
    init(traffic: Traffic, fx: CrashFx, roadY: Double, rng: @escaping () -> Double = { mathRandom() }, pool: Int = POOL_SIZE) {
        POOL = pool
        self.traffic = traffic; self.fx = fx; self.roadY = roadY; self.rng = rng
        lids = CrashPool("carDamageLids", pool * 2)
        holes = CrashPool("carDamageOpenings", pool * 2)
        housings = CrashPool("carDamageLamps", pool * 4)
        wires = CrashPool("carDamageWires", pool * 4)
        for k in 0..<pool * 4 {
            housings.setColorAt(k, k % 4 < 2 ? front : rear)
            housings.setMatrixAt(k, zeroMatrix)
            wires.setMatrixAt(k, zeroMatrix)
        }
        for k in 0..<pool * 2 {
            lids.setColorAt(k, front)
            lids.setMatrixAt(k, zeroMatrix)
            holes.setMatrixAt(k, zeroMatrix)
        }
        func homes(_ len: Double, _ width: Double) -> [CV3] {
            CD_CORNERS.map { lampSocket(crashLightPodAnchor($0.0, $0.1, len, width), $0.0) }
        }
        sockets = (homes(CAR_LEN, CAR_W), homes(TRUCK_LEN, TRUCK_W))
        rigs = [RigState?](repeating: nil, count: pool)
    }
    var meshes: [CrashPool] { [lids, holes, housings, wires] }
    func instances() -> [String: InstanceSet] {
        var out: [String: InstanceSet] = [:]
        for m in meshes { out[m.name] = m.set() }
        return out
    }

    private func release(_ slot: Int) {
        guard let rig = rigs[slot] else { return }
        if rig.car.wear === rig.wear { rig.car.wear = nil }
        rigs[slot] = nil
        activeCount -= 1
        for k in 0..<2 {
            lids.setMatrixAt(slot * 2 + k, zeroMatrix)
            holes.setMatrixAt(slot * 2 + k, zeroMatrix)
        }
        for k in 0..<4 {
            housings.setMatrixAt(slot * 4 + k, zeroMatrix)
            wires.setMatrixAt(slot * 4 + k, zeroMatrix)
        }
    }
    private func rigFor(_ car: Car) -> RigState {
        if let have = rigs.first(where: { $0?.car === car }) { return have! }
        var slot = rigs.firstIndex(where: { $0 == nil }) ?? -1
        if slot == -1 {
            // Full: the rig furthest from the taxi gives up its slot.
            let taxi = traffic.taxi
            var far = -1.0
            for k in 0..<POOL {
                let d = hypot(rigs[k]!.car.x - taxi.x, rigs[k]!.car.z - taxi.z)
                if d > far {
                    far = d
                    slot = k
                }
            }
            release(slot)
        }
        let posed = CM.quatFromEuler(0, car.yaw, 0, "YXZ")
        let wear = Wear()
        wear.matrix = compose(CV3(car.x, roadY, car.z), posed, CV3(repeating: CAR_SCALE))
        let rig = RigState(car: car, wear: wear, slot: slot, phase: rng() * 10)
        car.wear = wear
        rigs[slot] = rig
        activeCount += 1
        let paint = traffic.bodyColor(car)
        lids.setColorAt(slot * 2, paint)
        lids.setColorAt(slot * 2 + 1, paint)
        return rig
    }
    private func lid(_ rest: Double) -> DamageLid { DamageLid(angle: 0, v: LID_POP, roadIn: rng() * 0.2, rest: rest) }

    /// A bump on `car` at world (x, z) (main.js L4133: `carDamage.hit(other, x, z, {closing})`).
    func hit(_ car: Car?, _ x: Double, _ z: Double, closing: Double = 0) {
        guard let car, !car.isTaxi, !car.guest, car.skin == nil, !car.crashed else { return }
        let rig = rigFor(car)
        let dx = x - car.x
        let dz = z - car.z
        let lx = dx * cos(car.yaw) - dz * sin(car.yaw)
        let lz = dx * sin(car.yaw) + dz * cos(car.yaw)
        let end = lx >= 0 ? 1.0 : -1.0
        let side = lz >= 0 ? 1.0 : -1.0
        let key = "\(Int(end)),\(Int(side))"
        if let k = rig.corners.firstIndex(where: { $0.key == key }) { rig.corners[k].n += 1 } else { rig.corners.append((key, 1)) }
        var top = -1
        for (k, n) in rig.corners {
            if n > top || (n == top && k == key) {
                top = n
                let p = k.split(separator: ",").map { Double($0)! }
                rig.worst = (p[0], p[1])
            }
        }
        rig.hits += 1
        if let hood = rig.hood { hood.v -= BOOT_HIT_KICK }
        if let boot = rig.boot { boot.v -= BOOT_HIT_KICK }
        if !car.isTruck && !["westfalia", "police"].contains(traffic.modelOf(car) ?? "") {
            if end > 0 && rig.hood == nil { rig.hood = lid(HOOD_REST) }
            if end < 0 && rig.boot == nil { rig.boot = lid(BOOT_REST) }
        }
        if let lamp = rig.lamps[key] { lamp.v += (rng() - 0.5) * 2 * BOOT_HIT_KICK * 0.4 }
        else { rig.lamps[key] = looseLamp(end, side, rng) }
        if rig.wear.bumper == nil && (rig.hits >= 2 || closing >= BUMPER_CLOSING) {
            rig.wear.bumper = (end: rig.worst.end, side: -rig.worst.side, lift: 0)
        }
    }
    private func writeLid(_ slot: Int, _ k: Int, _ wear: Wear, _ state: DamageLid?, _ hingeX: Double, _ len: Double, _ dir: Double) {
        guard let state else {
            lids.setMatrixAt(slot * 2 + k, zeroMatrix)
            holes.setMatrixAt(slot * 2 + k, zeroMatrix)
            return
        }
        var q = axisAngle(Z, state.angle)
        if dir < 0 { q = multiplyQuaternions(FLIP, q) }
        var local = compose(CV3(hingeX, DMG_BODY_TOP, 0), q, CV3(len, 1, 1))
        lids.setMatrixAt(slot * 2 + k, multiply(wear.matrix, local))
        // makeScale(len * 0.9, 1, 1).setPosition(...)
        local = compose(CV3(hingeX + dir * len / 2, DMG_BODY_TOP + 0.01, 0), identityQ, CV3(len * 0.9, 1, 1))
        holes.setMatrixAt(slot * 2 + k, multiply(wear.matrix, local))
    }
    func update(_ dt: Double) {
        if activeCount == 0 { return }
        for slot in 0..<POOL {
            guard let rig = rigs[slot] else { continue }
            let car = rig.car, wear = rig.wear
            if car.crashed || car.wear !== wear || !traffic.cars.contains(where: { $0 === car }) {
                release(slot)
                continue
            }
            let v = max(0, car.v)
            let moving = min(1, v / 8)
            let accel = dt > 1e-6 ? (v - rig.lastV) / dt : 0
            rig.lastV = v
            rig.phase += dt * (5 + v * 0.7)
            if let hood = rig.hood { stepLid(hood, dt, moving, accel, rng) }
            if let boot = rig.boot { stepLid(boot, dt, moving, accel, rng) }
            writeLid(slot, 0, wear, rig.hood, DMG_HOOD_HINGE_X, DMG_HOOD_LEN, 1)
            writeLid(slot, 1, wear, rig.boot, DMG_BOOT_HINGE_X, DMG_BOOT_LEN, -1)
            let sockets = car.isTruck ? self.sockets.truck : self.sockets.car
            for c in 0..<4 {
                let (sx, sz) = CD_CORNERS[c]
                let key = "\(Int(sx)),\(Int(sz))"
                guard let lamp = rig.lamps[key] else {
                    housings.setMatrixAt(slot * 4 + c, zeroMatrix)
                    wires.setMatrixAt(slot * 4 + c, zeroMatrix)
                    continue
                }
                stepLamp(lamp, dt, moving, accel, rng)
                wear.lamps[key] = lamp.angle
                let q = axisAngle(Z, lamp.angle)
                var local = compose(lampHang(sockets[c], lamp.angle), q, CV3(1, 1, 1))
                housings.setMatrixAt(slot * 4 + c, multiply(wear.matrix, local))
                local = compose(sockets[c], q, CV3(1, LAMP_WIRE, 1))
                wires.setMatrixAt(slot * 4 + c, multiply(wear.matrix, local))
            }
            if wear.bumper != nil {
                let lift = 0.06 * moving * max(0, sin(rig.phase * 1.7))
                wear.bumper!.lift = lift
                let bumper = wear.bumper!
                rig.sparkIn -= dt
                if v > SPARK_MIN_V && lift < 0.02 && rig.sparkIn <= 0 {
                    rig.sparkIn = CD_SPARK_EVERY
                    let len = car.isTruck ? TRUCK_LEN : CAR_LEN
                    let width = car.isTruck ? TRUCK_W : CAR_W
                    let h = bumperHinge(len, width, bumper.side, bumper.end, bumper.lift)
                    let local = compose(h.position, CM.quatFromEuler(h.rotation.x, h.rotation.y, h.rotation.z, "YXZ"), CV3(1, 1, 1))
                    let tip = CM.applyMatrix4(CM.applyMatrix4(CV3(0, -BUMPER_H / 2, -bumperLength(width)), local), wear.matrix)
                    fx.sparksBurst(tip.x, roadY, tip.z, car.yaw + Double.pi, 1, v * 0.4, nil, nil)
                }
            }
        }
    }
    func reset() { for slot in 0..<POOL { release(slot) } }
    /// The rig on `car`, for a check to read: nil if it has not been hit.
    func rigOf(_ car: Car) -> RigState? { rigs.first(where: { $0?.car === car }) ?? nil }
    func active() -> Int { activeCount }
}
