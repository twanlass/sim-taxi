import Foundation
import simd

// geometry/crate.js and geometry/truckdoors.js, the numbers game/flatbed.js and game/boxspill.js
// place things by (the geometry itself is the kit's), the truck's frame they are measured in
// (sim/traffic.js `createTruckGeometry`'s constants), and the three.js operations the two modules
// lean on, in doubles and in three's own order of operations.

// --- The truck's frame (sim/traffic.js L3352-3366) ---------------------------------------------
private let TRUCK_BASE_Y = 0.78 + CHASSIS_LIFT     // top of the chassis a car's body would ride at
private let TRUCK_CAB_LEN = TRUCK_LEN * 0.3
private let TRUCK_CAB_X = TRUCK_LEN / 2 - TRUCK_CAB_LEN / 2 - 0.1   // 0.1 nose gap
private let TRUCK_TAIL_GAP = 0.15
private let TRUCK_CAB_GAP = 0.21
let CRATE_TRUCK_BOX_LEN = (TRUCK_CAB_X - TRUCK_CAB_LEN / 2) - (-(TRUCK_LEN / 2) + TRUCK_TAIL_GAP) - TRUCK_CAB_GAP
let CRATE_TRUCK_BOX_X = -(TRUCK_LEN / 2) + CRATE_TRUCK_BOX_LEN / 2 + TRUCK_TAIL_GAP
let CRATE_TRUCK_CHASSIS_TOP = TRUCK_BASE_Y + 0.4

// --- geometry/crate.js ---------------------------------------------------------------------------
// Two across a 2.0 deck inside its side rails (inner faces at ±0.92), with room for the few
// hundredths a hand-loaded yaw adds to a crate's half-width. At 0.9 there was none, and the probe
// found every crate on the deck through a rail.
let CRATE = 0.86
/// How high a crate's origin sits once it is lying on the road. Its origin is its centre.
let CRATE_REST_Y = CRATE / 2
private let DECK_T = 0.12
/// The top of the deck's planking, in the truck frame. What the bottom row of crates stands on.
let CRATE_DECK_TOP = CRATE_TRUCK_CHASSIS_TOP + DECK_T
/// The deck's rear edge, in the truck frame. A crate slid past this is off the back.
let CRATE_DECK_REAR = CRATE_TRUCK_BOX_X - CRATE_TRUCK_BOX_LEN / 2
private let CHIP: [Double] = [0.46, 0.1, 0.18]
let CRATE_CHIP_REST_Y = CHIP[1] / 2

/// three's `new Color('#rrggbb')`: sRGB bytes to the linear working space.
private func crateLinear(_ hex: Int) -> SIMD3<Double> {
    func lin(_ c: Double) -> Double { c < 0.04045 ? c * 0.0773993808 : pow(c * 0.9478672986 + 0.0521327014, 2.4) }
    return SIMD3(lin(Double((hex >> 16) & 255) / 255), lin(Double((hex >> 8) & 255) / 255), lin(Double(hex & 255) / 255))
}
// palette.js crateTintFresh, crateTintDark, crateTintGrey, crateTintWarm: per-crate multipliers,
// kept near white so the darkest still reads as pine, not as kraft cardboard.
private let CRATE_TINTS: [SIMD3<Double>] = [0xFFFFFF, 0xCBB8A2, 0xBCBAB3, 0xF2C8AA].map(crateLinear)

/// `crateLook(rng)`: a tint for the instance colour and a quarter turn to add to its yaw. Drawn
/// once, when the crate is made: pick, range, int, in that order.
func crateLook(_ rng: Rng) -> (tint: SIMD3<Double>, turn: Double) {
    var tint = rng.pick(CRATE_TINTS)
    tint *= 1 - rng.range(0, 0.08)
    return (tint, Double(rng.int(0, 3)) * (Double.pi / 2))
}

// --- geometry/truckdoors.js ----------------------------------------------------------------------
let CRATE_BOX_REAR = CRATE_TRUCK_BOX_X - CRATE_TRUCK_BOX_LEN / 2
private let CRATE_BOX_H = 2.0
let CRATE_BOX_MID_Y = CRATE_TRUCK_CHASSIS_TOP + CRATE_BOX_H / 2
// Stood off the rear face rather than laid on it: two faces in one plane is a shimmer.
private let HOLD_T = 0.03
private let HOLD_PROUD = 0.005
private let LEAF_T = 0.05
private let BAR_T = 0.03
/// From the rear face out to the hinge line, which is the leaf's outside face (bar included).
let CRATE_HINGE_OUT = HOLD_PROUD + HOLD_T + 0.01 + LEAF_T + BAR_T

// --- three.js, as these two modules use it -----------------------------------------------------
/// Vector3.normalize: `divideScalar(length || 1)`, which three does as a multiply by the inverse.
func crateNormalize(_ v: SIMD3<Double>) -> SIMD3<Double> {
    let l = (v.x * v.x + v.y * v.y + v.z * v.z).squareRoot()
    let k = 1 / (l == 0 ? 1 : l)
    return SIMD3(v.x * k, v.y * k, v.z * k)
}

/// Quaternion.slerp (`a.slerp(b, t)`), branch for branch.
func crateSlerp(_ a: SIMD4<Double>, _ b: SIMD4<Double>, _ t: Double) -> SIMD4<Double> {
    if t == 0 { return a }
    if t == 1 { return b }
    let x = a.x, y = a.y, z = a.z, w = a.w
    var cosHalfTheta = w * b.w + x * b.x + y * b.y + z * b.z
    var q = b
    if cosHalfTheta < 0 {
        q = SIMD4(-b.x, -b.y, -b.z, -b.w)
        cosHalfTheta = -cosHalfTheta
    }
    if cosHalfTheta >= 1.0 { return a }
    let sqrSinHalfTheta = 1.0 - cosHalfTheta * cosHalfTheta
    if sqrSinHalfTheta <= Double.ulpOfOne {
        let s = 1 - t
        var r = SIMD4(s * x + t * q.x, s * y + t * q.y, s * z + t * q.z, s * w + t * q.w)
        var l = (r.x * r.x + r.y * r.y + r.z * r.z + r.w * r.w).squareRoot()
        if l == 0 { return SIMD4(0, 0, 0, 1) }
        l = 1 / l
        r = SIMD4(r.x * l, r.y * l, r.z * l, r.w * l)
        return r
    }
    let sinHalfTheta = sqrSinHalfTheta.squareRoot()
    let halfTheta = atan2(sinHalfTheta, cosHalfTheta)
    let ratioA = sin((1 - t) * halfTheta) / sinHalfTheta
    let ratioB = sin(t * halfTheta) / sinHalfTheta
    return SIMD4(x * ratioA + q.x * ratioB, y * ratioA + q.y * ratioB, z * ratioA + q.z * ratioB, w * ratioA + q.w * ratioB)
}

/// Matrix4.decompose's position and quaternion, for a matrix whose scale is positive (a truck's
/// pose times a crate's: three's negative-determinant flip never applies).
func crateDecompose(_ te: M4) -> (position: SIMD3<Double>, quaternion: SIMD4<Double>, scale: SIMD3<Double>) {
    let sx = (te[0] * te[0] + te[1] * te[1] + te[2] * te[2]).squareRoot()
    let sy = (te[4] * te[4] + te[5] * te[5] + te[6] * te[6]).squareRoot()
    let sz = (te[8] * te[8] + te[9] * te[9] + te[10] * te[10]).squareRoot()
    let invSX = 1 / sx, invSY = 1 / sy, invSZ = 1 / sz
    let m11 = te[0] * invSX, m21 = te[1] * invSX, m31 = te[2] * invSX
    let m12 = te[4] * invSY, m22 = te[5] * invSY, m32 = te[6] * invSY
    let m13 = te[8] * invSZ, m23 = te[9] * invSZ, m33 = te[10] * invSZ
    // Quaternion.setFromRotationMatrix
    let trace = m11 + m22 + m33
    var q: SIMD4<Double>
    if trace > 0 {
        let s = 0.5 / (trace + 1.0).squareRoot()
        q = SIMD4((m32 - m23) * s, (m13 - m31) * s, (m21 - m12) * s, 0.25 / s)
    } else if m11 > m22 && m11 > m33 {
        let s = 2.0 * (1.0 + m11 - m22 - m33).squareRoot()
        q = SIMD4(0.25 * s, (m12 + m21) / s, (m13 + m31) / s, (m32 - m23) / s)
    } else if m22 > m33 {
        let s = 2.0 * (1.0 + m22 - m11 - m33).squareRoot()
        q = SIMD4((m12 + m21) / s, 0.25 * s, (m23 + m32) / s, (m13 - m31) / s)
    } else {
        let s = 2.0 * (1.0 + m33 - m11 - m22).squareRoot()
        q = SIMD4((m13 + m31) / s, (m23 + m32) / s, 0.25 * s, (m21 - m12) / s)
    }
    return (SIMD3(te[12], te[13], te[14]), q, SIMD3(sx, sy, sz))
}

/// `truckMesh.getMatrixAt(car.instanceIndex, out)`: the truck body's instance as the traffic's
/// render pass last wrote it (float32, read back as doubles), or nil where there is none.
func crateTruckMatrix(_ traffic: Traffic, _ car: Car) -> M4? {
    guard !traffic.buffers.isEmpty else { return nil }
    let set = traffic.buffers[Mesh.trucks.rawValue]
    let i = car.instanceIndex
    guard i >= 0, (i + 1) * 16 <= set.matrices.count else { return nil }
    return (0..<16).map { Double(set.matrices[i * 16 + $0]) }
}

/// The box a car sweeps, for what it drives into: half length and half width.
func crateExtents(_ car: Car) -> (Double, Double) {
    if car.isTaxi { return (TAXI_TAILPIPE_BACK, CAR_W * 0.59) }
    if car.isTruck { return (TRUCK_LEN / 2, TRUCK_W / 2) }
    return (CAR_LEN / 2, CAR_W / 2)
}

let crateOne = SIMD3<Double>(1, 1, 1)
let crateUp = SIMD3<Double>(0, 1, 0)
