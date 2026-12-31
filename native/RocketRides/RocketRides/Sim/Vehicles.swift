import Foundation
import simd

// sim/traffic.js's render pass for the fleet (`writeAmbient`, `writeLight`, `writeLamps`, `paint`,
// the stop bars, and what `wreckShell` does to a wreck's instances): every instanced part of every
// car and truck as the matrices and colours three would upload. The buffers persist between frames
// as three's do, so a slot nothing wrote this frame holds what it held. The rig (where a wheel, a
// lamp or a bumper sits on its car, and the paint) is read from Data/sim.json, which
// tools/simstate.mjs reads off the meshes createTraffic builds.

struct Rig {
    var roadY = 0.04
    var front: [SIMD3<Double>] = [], truckFront: [SIMD3<Double>] = []
    var bumpers: [SIMD3<Double>] = [], truckBumpers: [SIMD3<Double>] = []
    var sirenHousing = SIMD3<Double>()
    struct Pods { var anchors: [SIMD3<Double>]; var shapes: [SIMD3<Double>]?; var quats: [SIMD4<Double>]? }
    var pods: [String: Pods] = [:]
    var carBody: [SIMD3<Double>] = []
    var policeBody = SIMD3<Double>()
    /// The stop bars' three colours: green, yellow, red (PALETTE.lightGreen/Yellow/Red, linear).
    var barColors: [SIMD3<Double>] = [SIMD3(1, 1, 1), SIMD3(1, 1, 1), SIMD3(1, 1, 1)]
    /// The numbers the sim hardcodes from the geometry modules, as the web has them (checked by simtrace).
    var consts: [String: Double] = [:]

    static func load(_ url: URL) throws -> Rig {
        let root = try JSONSerialization.jsonObject(with: Data(contentsOf: url)) as! [String: Any]
        let r = root["rig"] as! [String: Any]
        func d(_ v: Any?) -> Double { (v as? NSNumber)?.doubleValue ?? 0 }
        func v3(_ v: Any?) -> SIMD3<Double> { let a = v as! [Any]; return SIMD3(d(a[0]), d(a[1]), d(a[2])) }
        func list(_ v: Any?) -> [SIMD3<Double>] { (v as? [Any] ?? []).map(v3) }
        var rig = Rig()
        rig.roadY = d(r["roadY"])
        rig.front = list(r["front"]); rig.truckFront = list(r["truckFront"])
        rig.bumpers = list(r["bumpers"]); rig.truckBumpers = list(r["truckBumpers"])
        rig.sirenHousing = v3(r["sirenHousing"])
        rig.carBody = list(r["carBody"]); rig.policeBody = v3(r["policeBody"])
        if let bars = r["barColors"] as? [Any], bars.count == 3 { rig.barColors = bars.map(v3) }
        for (k, v) in r["consts"] as? [String: Any] ?? [:] { rig.consts[k] = d(v) }
        for (name, p) in r["pods"] as? [String: [String: Any]] ?? [:] {
            rig.pods[name] = Pods(anchors: list(p["anchors"]),
                                  shapes: p["shapes"] is NSNull ? nil : (p["shapes"] as? [Any]).map { $0.map(v3) },
                                  quats: (p["quats"] as? [Any]).map { $0.map { q in let a = q as! [Any]; return SIMD4(d(a[0]), d(a[1]), d(a[2]), d(a[3])) } })
        }
        return rig
    }
}

/// A 4x4 in three's layout: column-major, `m[12...14]` the translation.
typealias M4 = [Double]

func compose(_ p: SIMD3<Double>, _ q: SIMD4<Double>, _ s: SIMD3<Double>) -> M4 {
    let (x, y, z, w) = (q.x, q.y, q.z, q.w)
    let x2 = x + x, y2 = y + y, z2 = z + z
    let xx = x * x2, xy = x * y2, xz = x * z2
    let yy = y * y2, yz = y * z2, zz = z * z2
    let wx = w * x2, wy = w * y2, wz = w * z2
    return [(1 - (yy + zz)) * s.x, (xy + wz) * s.x, (xz - wy) * s.x, 0,
            (xy - wz) * s.y, (1 - (xx + zz)) * s.y, (yz + wx) * s.y, 0,
            (xz + wy) * s.z, (yz - wx) * s.z, (1 - (xx + yy)) * s.z, 0,
            p.x, p.y, p.z, 1]
}
func multiply(_ a: M4, _ b: M4) -> M4 {
    var te = M4(repeating: 0, count: 16)
    for c in 0..<4 { for r in 0..<4 {
        var sum = 0.0
        for k in 0..<4 { sum += a[k * 4 + r] * b[c * 4 + k] }
        te[c * 4 + r] = sum
    } }
    return te
}
/// Quaternion.setFromEuler for 'YXZ' (util/geo.js BODY_EULER_ORDER).
func quatYXZ(_ x: Double, _ y: Double, _ z: Double) -> SIMD4<Double> {
    let c1 = cos(x / 2), c2 = cos(y / 2), c3 = cos(z / 2)
    let s1 = sin(x / 2), s2 = sin(y / 2), s3 = sin(z / 2)
    return SIMD4(s1 * c2 * c3 + c1 * s2 * s3, c1 * s2 * c3 - s1 * c2 * s3, c1 * c2 * s3 - s1 * s2 * c3, c1 * c2 * c3 + s1 * s2 * s3)
}
/// Vector3.applyQuaternion.
func applyQuaternion(_ v: SIMD3<Double>, _ q: SIMD4<Double>) -> SIMD3<Double> {
    let tx = 2 * (q.y * v.z - q.z * v.y)
    let ty = 2 * (q.z * v.x - q.x * v.z)
    let tz = 2 * (q.x * v.y - q.y * v.x)
    return SIMD3(v.x + q.w * tx + q.y * tz - q.z * ty,
                 v.y + q.w * ty + q.z * tx - q.x * tz,
                 v.z + q.w * tz + q.x * ty - q.y * tx)
}
/// Quaternion.multiplyQuaternions(a, b).
func multiplyQuaternions(_ a: SIMD4<Double>, _ b: SIMD4<Double>) -> SIMD4<Double> {
    SIMD4(a.x * b.w + a.w * b.x + a.y * b.z - a.z * b.y,
          a.y * b.w + a.w * b.y + a.z * b.x - a.x * b.z,
          a.z * b.w + a.w * b.z + a.x * b.y - a.y * b.x,
          a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z)
}
/// Quaternion.setFromAxisAngle (the axis normalised).
func axisAngle(_ axis: SIMD3<Double>, _ angle: Double) -> SIMD4<Double> {
    let half = angle / 2, s = sin(half)
    return SIMD4(axis.x * s, axis.y * s, axis.z * s, cos(half))
}
let identityQ = SIMD4<Double>(0, 0, 0, 1)
private let one = SIMD3<Double>(1, 1, 1)
let zeroMatrix = compose(.zero, identityQ, .zero)
/// palette.js `copSpooked` (0x5a3bff) in linear light, as three keeps it: a getaway cop scared by the pill.
let COP_SPOOKED: SIMD3<Double> = {
    func linear(_ c: Double) -> Double { c < 0.04045 ? c * 0.0773993808 : pow(c * 0.9478672986 + 0.0521327014, 2.4) }
    return SIMD3(linear(90.0 / 255), linear(59.0 / 255), linear(1))
}()
let LIGHT_PODS = 2
let BAR_SETBACK = 2.4
// geometry/lights.js, geometry/bumpers.js, geometry/damage.js
let SIREN_HZ = 6.0
let SIREN_HUNT_HZ = 11.0
let PATROL_SWING_HZ = 1.0
let BUMPER_H = 0.2
let BUMPER_D = 0.16
let BUMPER_Y = 0.49 + CHASSIS_LIFT
let LAMP_WIRE = 0.6
let LAMP_OUT = 0.06
let LAMP_SIZE_Y = 0.46
func sirenOn(_ flash: Double, _ hunting: Bool = false) -> Bool {
    Int((flash * (hunting ? SIREN_HUNT_HZ : SIREN_HZ)).rounded(.down)) % 2 == 0
}
func patrolSwing(_ flash: Double) -> Double { 0.5 + 0.5 * sin(2 * Double.pi * PATROL_SWING_HZ * flash) }
func bumperLength(_ width: Double) -> Double { width * 0.9 }

/// A mesh the game rewrites each frame (the web's dynamic BufferGeometry: skid marks, the route
/// band): 3 floats a vertex for positions, normals (empty: straight up) and colours (empty: white),
/// one for alphas (empty: opaque), and triangle indices (empty: the vertices in order).
struct DynamicGeometry {
    var positions: [Float] = []
    var normals: [Float] = []
    var colors: [Float] = []
    var alphas: [Float] = []
    var indices: [UInt32] = []
}

/// One instanced mesh's state: `count` instances, 16 floats and (for a painted mesh) 3 floats each.
struct InstanceSet {
    var count = 0
    var matrices: [Float] = []
    var colors: [Float] = []
    /// A particle pool's per-instance alpha (the web's `aAlpha`); empty for a mesh without one.
    var alphas: [Float] = []
    // A guest vehicle (a robo-taxi, the garbage truck, the fire engine) holds slot -1. A write there is a
    // no-op, as the web's typed arrays have it: in Swift a negative index ends the app.
    mutating func put(_ slot: Int, _ m: M4) {
        guard slot >= 0 else { return }
        let need = (slot + 1) * 16
        if matrices.count < need { matrices += [Float](repeating: 0, count: need - matrices.count) }
        matrices.withUnsafeMutableBufferPointer { p in
            for k in 0..<16 { p[slot * 16 + k] = Float(m[k]) }
        }
    }
    /// `n` slots' matrices and paint from one place onto another, whichever of the two it holds.
    mutating func copy(_ from: Int, _ to: Int, _ n: Int) {
        for k in 0..<n * 16 where (from * 16 + k) < matrices.count && (to * 16 + k) < matrices.count { matrices[to * 16 + k] = matrices[from * 16 + k] }
        for k in 0..<n * 3 where (from * 3 + k) < colors.count && (to * 3 + k) < colors.count { colors[to * 3 + k] = colors[from * 3 + k] }
    }
    mutating func paint(_ slot: Int, _ c: SIMD3<Double>) {
        guard slot >= 0 else { return }
        let need = (slot + 1) * 3
        if colors.count < need { colors += [Float](repeating: 1, count: need - colors.count) }
        colors[slot * 3] = Float(c.x); colors[slot * 3 + 1] = Float(c.y); colors[slot * 3 + 2] = Float(c.z)
    }
}

/// The instanced meshes createTraffic builds, by their names in the scene.
enum Mesh: Int, CaseIterable {
    case cars, carConvertible, carWestfalia, carConvertibleInterior, carWheels
    case trucks, truckWheels, truckBoxes, carBumpers, truckBumpers
    case carBrakeLights, carTurnSignalsLeft, carTurnSignalsRight
    case truckBrakeLights, truckTurnSignalsLeft, truckTurnSignalsRight
    case carHeadlights, truckHeadlights, carSirenRed, carSirenBlue, carHeadlightCones, truckHeadlightCones
    case carSirenHousing, carPoliceCab, stopBars
    /// The police car's own body and steered wheels (sim/traffic.js `copMesh`, `copWheelMesh`).
    case carPolice, carPoliceWheels
    var name: String { String(describing: self) }
}

extension Traffic {
    var frontCount: Int { rig?.front.count ?? 2 }
    var truckFrontCount: Int { rig?.truckFront.count ?? 2 }
    func setCount(_ mesh: Mesh, _ n: Int) { buffers[mesh.rawValue].count = n }
    private func put(_ mesh: Mesh, _ slot: Int, _ m: M4) { buffers[mesh.rawValue].put(slot, m) }

    /// The pools as createTraffic leaves them: counts, the collapsed classics and sirens, the paint.
    func buildBuffers() {
        buffers = Mesh.allCases.map { _ in InstanceSet() }
        let a = ambient.count, tr = trucks.count
        for mesh in [Mesh.carConvertible, .carWestfalia, .carConvertibleInterior, .carPolice] {
            for i in 0..<MAX_AMBIENT { put(mesh, i, zeroMatrix) }
        }
        for i in 0..<MAX_AMBIENT * frontCount { put(.carPoliceWheels, i, zeroMatrix); buffers[Mesh.carPoliceWheels.rawValue].paint(i, SIMD3(1, 1, 1)) }
        for mesh in [Mesh.carSirenRed, .carSirenBlue] {
            for i in 0..<MAX_AMBIENT * LIGHT_PODS { put(mesh, i, zeroMatrix) }
        }
        for mesh in [Mesh.carConvertible, .carWestfalia, .carPolice] {
            for i in 0..<MAX_AMBIENT { buffers[mesh.rawValue].paint(i, SIMD3(1, 1, 1)) }
        }
        for mesh in [Mesh.cars, .carConvertible, .carWestfalia, .carConvertibleInterior, .carSirenHousing, .carPoliceCab] { setCount(mesh, a) }
        setCount(.carWheels, a * frontCount)
        setCount(.carBumpers, a * 2)
        countCops()
        for mesh in [Mesh.carBrakeLights, .carTurnSignalsLeft, .carTurnSignalsRight, .carHeadlights, .carHeadlightCones, .carSirenRed, .carSirenBlue] {
            setCount(mesh, a * LIGHT_PODS)
        }
        for mesh in [Mesh.trucks, .truckBoxes] { setCount(mesh, tr) }
        setCount(.truckWheels, tr * truckFrontCount)
        setCount(.truckBumpers, tr * 2)
        for mesh in [Mesh.truckBrakeLights, .truckTurnSignalsLeft, .truckTurnSignalsRight, .truckHeadlights, .truckHeadlightCones] {
            setCount(mesh, tr * LIGHT_PODS)
        }
        for (index, car) in ambient.enumerated() { paint(car, index) }
        for (index, car) in trucks.enumerated() { paintTruck(car, index) }
        // The stop bars: one at every signalised junction's inbound lanes, off the water.
        bars = []
        let banks = riverBanks()
        for node in net.nodes where node.signal != nil {
            for laneId in node.inbound {
                guard let lane = net.laneById[laneId], !lane.degenerate else { continue }
                let at = max(0, lane.length - BAR_SETBACK)
                let point = lane.path.at(at)
                if let banks, point.z > banks.z0, point.z < banks.z1 { continue }
                bars.append((lane, point.x, point.z, yawOf(lane.path.tangentAt(at))))
            }
        }
        setCount(.stopBars, bars.count)
        for (index, bar) in bars.enumerated() {
            put(.stopBars, index, compose(SIMD3(bar.x, 0.05, bar.z), axisAngle(SIMD3(0, 1, 0), bar.yaw), one))
        }
    }

    func bodyColor(_ car: Car) -> SIMD3<Double> {
        guard let rig else { return SIMD3(1, 1, 1) }
        return car.police ? (car.scared ? COP_SPOOKED : rig.policeBody) : rig.carBody[car.colorIndex]
    }
    func paint(_ car: Car, _ index: Int) {
        guard rig != nil else { return }
        let tint = paintOf(car)
        buffers[Mesh.cars.rawValue].paint(index, tint)
        buffers[Mesh.carPolice.rawValue].paint(index, tint)
        buffers[Mesh.carConvertible.rawValue].paint(index, tint)
        buffers[Mesh.carWestfalia.rawValue].paint(index, tint)
        for w in 0..<frontCount { buffers[Mesh.carWheels.rawValue].paint(index * frontCount + w, tint) }
    }
    /// `tintOf`: the camper and the police car are baked in their own colours, so they are drawn white,
    /// and a cop running scared is tinted as any car is.
    func paintOf(_ car: Car) -> SIMD3<Double> {
        let model = modelOf(car)
        return model == "westfalia" || (model == "police" && !car.scared) ? SIMD3<Double>(1, 1, 1) : bodyColor(car)
    }
    func wheelMeshFor(_ car: Car) -> Mesh { car.isTruck ? .truckWheels : car.police ? .carPoliceWheels : .carWheels }
    /// The police pair is drawn to the whole fleet while a cop is out, and to nothing while none is.
    func countCops() {
        let n = ambient.contains(where: { $0.police }) ? ambient.count : 0
        setCount(.carPolice, n)
        setCount(.carPoliceWheels, n * frontCount)
    }
    func paintTruck(_ car: Car, _ index: Int) {
        guard rig != nil else { return }
        let tint = bodyColor(car)
        buffers[Mesh.trucks.rawValue].paint(index, tint)
        for w in 0..<truckFrontCount { buffers[Mesh.truckWheels.rawValue].paint(index * truckFrontCount + w, tint) }
    }
    func bodyMeshFor(_ car: Car) -> Mesh {
        if car.isTruck { return .trucks }
        switch modelOf(car) {
        case "convertible": return .carConvertible
        case "westfalia": return .carWestfalia
        case "police": return .carPolice
        default: return .cars
        }
    }

    /// writeLight: one lamp mesh's pods for one car, scaled by `level`; a loose lamp hangs by its wire.
    private func writeLight(_ mesh: Mesh, _ car: Car, _ level: Double, _ matrix: M4, hangs: Bool = true) {
        guard let p = rig?.pods[mesh.name] else { return }
        let loose = hangs ? car.wear?.lamps : nil
        for (k, anchor) in p.anchors.enumerated() {
            let scale = p.shapes.map { $0[k] * level } ?? SIMD3(repeating: level)
            var local: M4
            let angle: Double? = loose != nil && !loose!.isEmpty ? loose!["\(Int(jsSign(anchor.x))),\(Int(jsSign(anchor.z)))"] : nil
            if let angle {
                let sx = jsSign(anchor.x)
                let socket = SIMD3(anchor.x + sx * LAMP_OUT, anchor.y + LAMP_SIZE_Y / 2, anchor.z)
                let at = SIMD3(socket.x + sin(angle) * LAMP_WIRE, socket.y - cos(angle) * LAMP_WIRE, socket.z)
                var q = axisAngle(SIMD3(0, 0, 1), angle)
                if let quats = p.quats { q = multiplyQuaternions(q, quats[k]) }
                local = compose(at, q, scale)
            } else {
                local = compose(anchor, p.quats?[k] ?? identityQ, scale)
            }
            put(mesh, car.instanceIndex * LIGHT_PODS + k, multiply(matrix, local))
        }
    }
    func writeLamps(_ car: Car, _ k: Double, _ matrix: M4) {
        guard rig != nil else { return }
        let running = runningFor(car)
        writeLight(car.isTruck ? .truckBrakeLights : .carBrakeLights, car, k * max(car.brakeLevel, running * TAIL_FLOOR), matrix)
        writeLight(car.isTruck ? .truckHeadlights : .carHeadlights, car, k * running, matrix)
        writeLight(car.isTruck ? .truckHeadlightCones : .carHeadlightCones, car, k * running, matrix)
        writeLight(car.isTruck ? .truckTurnSignalsLeft : .carTurnSignalsLeft, car, k * car.turnLeftLevel, matrix)
        writeLight(car.isTruck ? .truckTurnSignalsRight : .carTurnSignalsRight, car, k * car.turnRightLevel, matrix)
    }
    /// writeAmbient: every instanced part of one car at `matrix`.
    func writeAmbient(_ car: Car, _ matrix: M4) {
        guard let rig else { return }
        let bodyInst = bodyMeshFor(car)
        put(bodyInst, car.instanceIndex, matrix)
        if !car.isTruck {
            for other in [Mesh.cars, .carConvertible, .carWestfalia, .carPolice] where other != bodyInst { put(other, car.instanceIndex, zeroMatrix) }
            put(.carConvertibleInterior, car.instanceIndex, bodyInst == .carConvertible ? matrix : zeroMatrix)
        }
        if car.isTruck { put(.truckBoxes, car.instanceIndex, car.flatbed ? zeroMatrix : matrix) }
        let front = car.isTruck ? rig.truckFront : rig.front
        let wq = axisAngle(SIMD3(0, 1, 0), car.wheelAngle)
        for (w, anchor) in front.enumerated() {
            put(wheelMeshFor(car), car.instanceIndex * front.count + w, multiply(matrix, compose(anchor, wq, one)))
            // The pair it does not wear, collapsed at its slots.
            if !car.isTruck { put(car.police ? .carWheels : .carPoliceWheels, car.instanceIndex * front.count + w, zeroMatrix) }
        }
        writeLamps(car, 1, matrix)
        let ends = car.isTruck ? rig.truckBumpers : rig.bumpers
        let len = car.isTruck ? TRUCK_LEN : CAR_LEN
        let width = car.isTruck ? TRUCK_W : CAR_W
        let hanging = car.wear?.bumper
        for e in 0..<2 {
            let end: Double = e == 0 ? 1 : -1
            var local: M4
            if let hanging, hanging.end == end {
                // bumperHinge (geometry/damage.js), then the bar dropped half its length off the hinge.
                let bar = bumperLength(width)
                let droopToRoad = asin(min(1, (BUMPER_Y - BUMPER_H / 2) / bar))
                let pos = SIMD3(end * (len / 2 + BUMPER_D / 2), BUMPER_Y, hanging.side * (width / 2 - 0.05))
                let q = quatYXZ(-(droopToRoad - hanging.lift), hanging.side > 0 ? 0 : Double.pi, 0)
                local = multiply(compose(pos, q, one), compose(SIMD3(0, 0, -bar / 2), identityQ, one))
            } else {
                local = compose(ends[e], identityQ, one)
            }
            // The police car's bumpers are part of its body.
            if car.police && !car.isTruck { put(.carBumpers, car.instanceIndex * 2 + e, zeroMatrix); continue }
            put(car.isTruck ? .truckBumpers : .carBumpers, car.instanceIndex * 2 + e, multiply(matrix, local))
        }
        if !car.isTruck {
            let lit = car.siren ? 1.0 : 0.0
            let red = sirenOn(stats.time, car.chase > 0) ? lit : 0
            writeLight(.carSirenRed, car, red, matrix, hangs: false)
            writeLight(.carSirenBlue, car, lit - red, matrix, hangs: false)
            // Both off while it is running scared: the ghost's face is up there instead.
            let s = car.police && !car.scared ? 1.0 : 0.0
            put(.carSirenHousing, car.instanceIndex, multiply(matrix, compose(rig.sirenHousing, identityQ, SIMD3(repeating: s))))
            // The old white cab box: the police car is a body of its own now, so it is never drawn.
            put(.carPoliceCab, car.instanceIndex, zeroMatrix)
        }
    }
    /// Everything drawn at one car's slot, copied onto another's (`retireCar`).
    func copySlot(_ from: Int, _ to: Int) {
        let per: [(Mesh, Int)] = [
            (.cars, 1), (.carConvertible, 1), (.carWestfalia, 1), (.carConvertibleInterior, 1), (.carPolice, 1),
            (.carWheels, frontCount), (.carPoliceWheels, frontCount), (.carBumpers, 2), (.carSirenHousing, 1), (.carPoliceCab, 1),
            (.carBrakeLights, LIGHT_PODS), (.carTurnSignalsLeft, LIGHT_PODS), (.carTurnSignalsRight, LIGHT_PODS),
            (.carHeadlights, LIGHT_PODS), (.carHeadlightCones, LIGHT_PODS), (.carSirenRed, LIGHT_PODS), (.carSirenBlue, LIGHT_PODS),
        ]
        for (mesh, n) in per { buffers[mesh.rawValue].copy(from * n, to * n, n) }
    }
    /// What wreckShell does to the wreck's own instances: collapsed where it stood.
    func collapseWreck(_ car: Car) {
        // A guest (the racer, the garbage truck, the fire engine, the plow) has no slot: -1. The web's
        // typed-array writes at a negative index are no-ops; here they would land outside the buffer.
        guard car.instanceIndex >= 0 else { return }
        let bodyInst = bodyMeshFor(car)
        let fronts = car.isTruck ? truckFrontCount : frontCount
        let matrix = compose(SIMD3(car.x, ROAD_Y, car.z), identityQ, .zero)
        if bodyInst == .carConvertible { put(.carConvertibleInterior, car.instanceIndex, zeroMatrix) }
        put(bodyInst, car.instanceIndex, matrix)
        for w in 0..<fronts { put(wheelMeshFor(car), car.instanceIndex * fronts + w, matrix) }
        let bumperInst: Mesh = car.isTruck ? .truckBumpers : .carBumpers
        put(bumperInst, car.instanceIndex * 2, matrix)
        put(bumperInst, car.instanceIndex * 2 + 1, matrix)
        for p in 0..<LIGHT_PODS {
            let slot = car.instanceIndex * LIGHT_PODS + p
            put(car.isTruck ? .truckHeadlights : .carHeadlights, slot, zeroMatrix)
            put(car.isTruck ? .truckHeadlightCones : .carHeadlightCones, slot, zeroMatrix)
            put(car.isTruck ? .truckBrakeLights : .carBrakeLights, slot, zeroMatrix)
            put(car.isTruck ? .truckTurnSignalsLeft : .carTurnSignalsLeft, slot, zeroMatrix)
            put(car.isTruck ? .truckTurnSignalsRight : .carTurnSignalsRight, slot, zeroMatrix)
            if !car.isTruck {
                put(.carSirenRed, slot, zeroMatrix)
                put(.carSirenBlue, slot, zeroMatrix)
            }
        }
        if !car.isTruck {
            put(.carSirenHousing, car.instanceIndex, zeroMatrix)
            put(.carPoliceCab, car.instanceIndex, zeroMatrix)
        }
        if car.isTruck { put(.truckBoxes, car.instanceIndex, matrix) }
    }
    /// A struck car's wreck shell as the game draws it (main.js `traffic.wreckShell`'s copy: the
    /// body, the wheels as they stood, the bumpers at rest, a truck's box, a cruiser's cab and
    /// housing, and no lamps) at `matrix`, its paint scaled by `keep` (game/wreckage.js's scorch).
    /// The traffic's own pass skips a crashed car, so what is written here stays until the next call.
    /// `mix` of the way to `soot` after `keep` (the scorch's `lerp(base * keep, wreckChar, mix)`).
    func writeWreckShell(_ car: Car, _ matrix: M4, keep: Double, mix: Double = 0, soot: SIMD3<Double> = .zero) {
        guard let rig, car.instanceIndex >= 0 else { return }     // a guest has no slot (collapseWreck)
        let slot = car.instanceIndex
        let bodyInst = bodyMeshFor(car)
        put(bodyInst, slot, matrix)
        if !car.isTruck { put(.carConvertibleInterior, slot, bodyInst == .carConvertible ? matrix : zeroMatrix) }
        if car.isTruck { put(.truckBoxes, slot, car.flatbed ? zeroMatrix : matrix) }
        let front = car.isTruck ? rig.truckFront : rig.front
        let wq = axisAngle(SIMD3(0, 1, 0), car.wheelAngle)
        for (w, anchor) in front.enumerated() {
            put(wheelMeshFor(car), slot * front.count + w, multiply(matrix, compose(anchor, wq, one)))
        }
        let ends = car.isTruck ? rig.truckBumpers : rig.bumpers
        for e in 0..<2 where car.isTruck || !car.police { put(car.isTruck ? .truckBumpers : .carBumpers, slot * 2 + e, multiply(matrix, compose(ends[e], identityQ, one))) }
        if !car.isTruck {
            // Both off while it is running scared: the ghost's face is up there instead.
            let s = car.police && !car.scared ? 1.0 : 0.0
            put(.carSirenHousing, slot, multiply(matrix, compose(rig.sirenHousing, identityQ, SIMD3(repeating: s))))
            put(.carPoliceCab, slot, zeroMatrix)
        }
        let base = car.isTruck ? bodyColor(car) : paintOf(car)
        let tint = base * keep + (soot - base * keep) * mix
        buffers[bodyInst.rawValue].paint(slot, tint)
        let wheels = wheelMeshFor(car)
        for w in 0..<front.count { buffers[wheels.rawValue].paint(slot * front.count + w, tint) }
    }
    /// The paint `buildBuffers` gave the car, after a wreck shell scorched it.
    func restorePaint(_ car: Car) {
        if car.isTruck { paintTruck(car, car.instanceIndex) } else { paint(car, car.instanceIndex) }
    }
    /// The end of the render pass: the headlights' counts follow the brake lights'.
    func syncLampCounts() {
        setCount(.carHeadlights, buffers[Mesh.carBrakeLights.rawValue].count)
        setCount(.truckHeadlights, buffers[Mesh.truckBrakeLights.rawValue].count)
        setCount(.carHeadlightCones, buffers[Mesh.carBrakeLights.rawValue].count)
        setCount(.truckHeadlightCones, buffers[Mesh.truckBrakeLights.rawValue].count)
    }
    /// The stop bars' colours (`displaySignal`).
    func writeBars(_ t: Double) {
        guard let rig else { return }
        for (index, bar) in bars.enumerated() {
            let sig = displaySignal(bar.lane, t)
            buffers[Mesh.stopBars.rawValue].paint(index, sig.open ? rig.barColors[0] : sig.yellow ? rig.barColors[1] : rig.barColors[2])
        }
    }

    /// Every vehicle mesh's instances, by the mesh's name in the bake. A traffic built without a
    /// rig takes this one and catches its buffers up from the poses the last update left.
    func vehicleInstances(rig: Rig) -> [String: InstanceSet] {
        if self.rig == nil {
            self.rig = rig
            buildBuffers()
            for car in cars where !car.isTaxi && !car.crashed && !car.guest {
                writeAmbient(car, car.skin != nil ? zeroMatrix : compose(car.posePosition, car.poseQuaternion, SIMD3(repeating: CAR_SCALE)))
            }
            writeBars(stats.time)
        }
        var out: [String: InstanceSet] = [:]
        for mesh in Mesh.allCases { out[mesh.name] = buffers[mesh.rawValue] }
        return out
    }
}

extension InstanceSet {
    /// One instance's alpha, the rest left at 1: the renderer dissolves an opaque pool by it.
    /// `cast: false` keeps the slot out of the shadow pass: the renderer reads a negative alpha as
    /// that (Shaders.metal `vs_shadow`) and draws its magnitude.
    mutating func fade(_ slot: Int, _ alpha: Double, cast: Bool = true) {
        guard slot >= 0, slot < count else { return }
        if alphas.count < count { alphas += [Float](repeating: 1, count: count - alphas.count) }
        alphas[slot] = Float(cast ? alpha : -alpha)
    }
}
