import Foundation

// sim/traffic.js's render pass for the ambient fleet (`writeAmbient`, `writeLight`, `writeLamps` and
// the pose above them): every instanced part of every car and truck as the matrices and colours
// three would upload, so the renderer draws the bake's own vehicle meshes from the Swift sim.
// The rig (where a wheel, a lamp or a bumper sits on its car, and the paint) is read from
// Data/sim.json, which tools/simstate.mjs reads off the meshes createTraffic builds.

struct Rig {
    var roadY = 0.04
    var front: [SIMD3<Double>] = [], truckFront: [SIMD3<Double>] = []
    var bumpers: [SIMD3<Double>] = [], truckBumpers: [SIMD3<Double>] = []
    var sirenHousing = SIMD3<Double>()
    struct Pods { var anchors: [SIMD3<Double>]; var shapes: [SIMD3<Double>]?; var quats: [SIMD4<Double>]? }
    var pods: [String: Pods] = [:]
    var carBody: [SIMD3<Double>] = []
    var policeBody = SIMD3<Double>()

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

private func compose(_ p: SIMD3<Double>, _ q: SIMD4<Double>, _ s: SIMD3<Double>) -> M4 {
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
private func multiply(_ a: M4, _ b: M4) -> M4 {
    var te = M4(repeating: 0, count: 16)
    for c in 0..<4 { for r in 0..<4 {
        var sum = 0.0
        for k in 0..<4 { sum += a[k * 4 + r] * b[c * 4 + k] }
        te[c * 4 + r] = sum
    } }
    return te
}
/// Quaternion.setFromEuler for 'YXZ' (util/geo.js BODY_EULER_ORDER).
private func quatYXZ(_ x: Double, _ y: Double, _ z: Double) -> SIMD4<Double> {
    let c1 = cos(x / 2), c2 = cos(y / 2), c3 = cos(z / 2)
    let s1 = sin(x / 2), s2 = sin(y / 2), s3 = sin(z / 2)
    return SIMD4(s1 * c2 * c3 + c1 * s2 * s3, c1 * s2 * c3 - s1 * c2 * s3, c1 * c2 * s3 - s1 * s2 * c3, c1 * c2 * c3 + s1 * s2 * s3)
}
private let identityQ = SIMD4<Double>(0, 0, 0, 1)
private let one = SIMD3<Double>(1, 1, 1)
private let zeroMatrix = compose(.zero, identityQ, .zero)
let KERB_H = 0.15

/// One instanced mesh's state this frame: `count` instances, 16 floats and 3 floats each.
struct InstanceSet {
    var count = 0
    var matrices: [Float] = []
    var colors: [Float] = []
    mutating func put(_ slot: Int, _ m: M4) {
        let need = (slot + 1) * 16
        if matrices.count < need { matrices += [Float](repeating: 0, count: need - matrices.count) }
        for k in 0..<16 { matrices[slot * 16 + k] = Float(m[k]) }
    }
    mutating func paint(_ slot: Int, _ c: SIMD3<Double>) {
        let need = (slot + 1) * 3
        if colors.count < need { colors += [Float](repeating: 1, count: need - colors.count) }
        colors[slot * 3] = Float(c.x); colors[slot * 3 + 1] = Float(c.y); colors[slot * 3 + 2] = Float(c.z)
    }
}

extension Traffic {
    /// Every vehicle mesh's instances, by the mesh's name in the bake.
    func vehicleInstances(rig: Rig, running: Double = 0) -> [String: InstanceSet] {
        var out: [String: InstanceSet] = [:]
        let ambient = cars.filter { !$0.isTaxi && !$0.isTruck }
        let trucks = cars.filter { !$0.isTaxi && $0.isTruck }
        let LIGHT_PODS = 2
        // A slot nothing writes (the siren bar has one pod where the pool reserves two) stays
        // collapsed, as the pool's own initial matrices are.
        func counted(_ name: String, _ n: Int) {
            var set = InstanceSet()
            set.count = n
            set.matrices = (0..<n).flatMap { _ in zeroMatrix.map { Float($0) } }
            out[name] = set
        }
        for name in ["cars", "carConvertible", "carWestfalia", "carConvertibleInterior", "carSirenHousing", "carPoliceCab"] { counted(name, ambient.count) }
        counted("carWheels", ambient.count * rig.front.count)
        counted("carBumpers", ambient.count * 2)
        for name in ["carBrakeLights", "carTurnSignalsLeft", "carTurnSignalsRight", "carHeadlights", "carHeadlightCones", "carSirenRed", "carSirenBlue"] {
            counted(name, ambient.count * LIGHT_PODS)
        }
        for name in ["trucks", "truckBoxes"] { counted(name, trucks.count) }
        counted("truckWheels", trucks.count * rig.truckFront.count)
        counted("truckBumpers", trucks.count * 2)
        for name in ["truckBrakeLights", "truckTurnSignalsLeft", "truckTurnSignalsRight", "truckHeadlights", "truckHeadlightCones"] {
            counted(name, trucks.count * LIGHT_PODS)
        }
        // The paint (createTraffic's `paint` and `paintTruck`).
        for car in ambient {
            let white = SIMD3<Double>(1, 1, 1)
            let body = car.police ? rig.policeBody : rig.carBody[car.colorIndex]
            let tint = car.model == "westfalia" && !car.police ? white : body
            for name in ["cars", "carConvertible", "carWestfalia"] { out[name]!.paint(car.instanceIndex, tint) }
            for w in 0..<rig.front.count { out["carWheels"]!.paint(car.instanceIndex * rig.front.count + w, tint) }
        }
        for car in trucks {
            let body = car.police ? rig.policeBody : rig.carBody[car.colorIndex]
            out["trucks"]!.paint(car.instanceIndex, body)
            for w in 0..<rig.truckFront.count { out["truckWheels"]!.paint(car.instanceIndex * rig.truckFront.count + w, body) }
        }

        for car in cars where !car.isTaxi && !car.crashed {
            let matrix = pose(car, rig: rig)
            let model = car.isTruck || car.police ? nil : car.model
            let bodyName = car.isTruck ? "trucks" : model == "convertible" ? "carConvertible" : model == "westfalia" ? "carWestfalia" : "cars"
            out[bodyName]!.put(car.instanceIndex, matrix)
            if !car.isTruck {
                for other in ["cars", "carConvertible", "carWestfalia"] where other != bodyName { out[other]!.put(car.instanceIndex, zeroMatrix) }
                out["carConvertibleInterior"]!.put(car.instanceIndex, bodyName == "carConvertible" ? matrix : zeroMatrix)
            }
            if car.isTruck { out["truckBoxes"]!.put(car.instanceIndex, matrix) }
            let front = car.isTruck ? rig.truckFront : rig.front
            let wq = SIMD4<Double>(0, sin(car.wheelAngle / 2), 0, cos(car.wheelAngle / 2))
            for (w, anchor) in front.enumerated() {
                out[car.isTruck ? "truckWheels" : "carWheels"]!.put(car.instanceIndex * front.count + w, multiply(matrix, compose(anchor, wq, one)))
            }
            func light(_ name: String, _ level: Double) {
                guard let p = rig.pods[name] else { return }
                for (k, anchor) in p.anchors.enumerated() {
                    let scale = p.shapes.map { $0[k] * level } ?? SIMD3(repeating: level)
                    let local = compose(anchor, p.quats?[k] ?? identityQ, scale)
                    out[name]!.put(car.instanceIndex * LIGHT_PODS + k, multiply(matrix, local))
                }
            }
            let pre = car.isTruck ? "truck" : "car"
            light("\(pre)BrakeLights", max(car.brakeLevel, running * 0.6))
            light("\(pre)Headlights", running)
            light("\(pre)HeadlightCones", running)
            light("\(pre)TurnSignalsLeft", car.turnLeftLevel)
            light("\(pre)TurnSignalsRight", car.turnRightLevel)
            let ends = car.isTruck ? rig.truckBumpers : rig.bumpers
            for (e, at) in ends.enumerated() {
                out[car.isTruck ? "truckBumpers" : "carBumpers"]!.put(car.instanceIndex * 2 + e, multiply(matrix, compose(at, identityQ, one)))
            }
            if !car.isTruck {
                let lit = car.siren ? 1.0 : 0.0
                // Red and blue alternate on `sirenOn` while lit; nothing ambient is lit (police: slice 5).
                light("carSirenRed", 0)
                light("carSirenBlue", lit)
                let s = car.police ? 1.0 : 0.0
                out["carSirenHousing"]!.put(car.instanceIndex, multiply(matrix, compose(rig.sirenHousing, identityQ, SIMD3(repeating: s))))
                out["carPoliceCab"]!.put(car.instanceIndex, multiply(matrix, compose(.zero, identityQ, SIMD3(repeating: s))))
            }
        }
        return out
    }

    /// The body's matrix: the pose at the end of `update`'s render loop, for an ambient car.
    func pose(_ car: Car, rig: Rig) -> M4 {
        let bob = sin(car.travelled * 2.4 + car.phase) * 0.045 * car.speedFactor
        var roll = 0.0
        if car.state == "turn", let turn = car.turn {
            let start = car.leadIn
            let along01 = (min(car.turnT, 1) * car.turnLen - start) / max(1e-6, car.turnLen - start)
            if along01 > 0 {
                let turnDir: Double = turn.hand == "right" ? 1 : turn.hand == "left" ? -1 : 0
                let lean = 0.3 * min(2.2, max(0.7, car.v / SPEED))
                roll = -turnDir * lean * sin(.pi * min(1, along01))
            }
        }
        let mount = KERB_H * (0.6 * car.pullover)
        let ahead = CAR_LEN / 2
        let nose = deckHeightAt(car.x + cos(car.yaw) * ahead, car.z - sin(car.yaw) * ahead)
        let tail = deckHeightAt(car.x - cos(car.yaw) * ahead, car.z + sin(car.yaw) * ahead)
        let deckY = (nose.y + tail.y) / 2
        let deckPitch = atan2(nose.y - tail.y, 2 * ahead)
        let shownPitch = car.pitch + deckPitch
        car.shownLift = deckY
        let lift = abs(sin(roll)) * (CAR_W / 2) + abs(sin(shownPitch - deckPitch)) * (CAR_LEN / 2)
        let pos = SIMD3(car.x, rig.roadY + bob + lift + mount + deckY, car.z)
        return compose(pos, quatYXZ(roll, car.yaw, shownPitch), one)
    }
}
