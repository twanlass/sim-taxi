import Foundation
import simd

// The three.js r0.180 maths the ported effects lean on, reproduced operation for operation so the
// instance matrices come out as three writes them (docs/native.md, the ambient slice). Everything
// is Double, as JS numbers are; a typed array's rounding happens where the value is stored
// (`F32Array`, `InstanceSet.put`). `compose`, `multiply`, `applyQuaternion`, `multiplyQuaternions`,
// `axisAngle` and `quatYXZ` are in Sim/Vehicles.swift.

typealias V3 = SIMD3<Double>
typealias Q4 = SIMD4<Double>   // x, y, z, w

/// A `Float32Array`: reads widen to Double, writes round to Float, so `a[i] += x` computes in
/// double and stores single exactly as the JS does.
struct F32Array {
    var a: [Float]
    init(_ count: Int, fill: Double = 0) { a = [Float](repeating: Float(fill), count: count) }
    var count: Int { a.count }
    subscript(i: Int) -> Double {
        get { Double(a[i]) }
        set { a[i] = Float(newValue) }
    }
}
/// `Math.fround`.
@inline(__always) func fround(_ x: Double) -> Double { Double(Float(x)) }

// MathUtils
func threeClamp(_ v: Double, _ lo: Double, _ hi: Double) -> Double { max(lo, min(hi, v)) }
func threeLerp(_ x: Double, _ y: Double, _ t: Double) -> Double { (1 - t) * x + t * y }
func threeSmoothstep(_ x: Double, _ lo: Double, _ hi: Double) -> Double {
    if x <= lo { return 0 }
    if x >= hi { return 1 }
    let t = (x - lo) / (hi - lo)
    return t * t * (3 - 2 * t)
}
func threeEuclideanModulo(_ n: Double, _ m: Double) -> Double { ((n.truncatingRemainder(dividingBy: m)) + m).truncatingRemainder(dividingBy: m) }
/// JS `%` on doubles.
func jsFmod(_ a: Double, _ b: Double) -> Double { a.truncatingRemainder(dividingBy: b) }
// `Math.sign` is `jsSign` (Sim/Traffic.swift).
/// `Math.hypot` for two and three terms (V8 scales by the largest term; for the magnitudes here the
/// result agrees with sqrt of the sum to an ulp, which is inside the trace's tolerance).
func jsHypot(_ a: Double, _ b: Double) -> Double { (a * a + b * b).squareRoot() }
func jsHypot(_ a: Double, _ b: Double, _ c: Double) -> Double { (a * a + b * b + c * c).squareRoot() }

/// Quaternion.setFromEuler, any order.
func quatEuler(_ x: Double, _ y: Double, _ z: Double, _ order: String = "XYZ") -> Q4 {
    let c1 = cos(x / 2), c2 = cos(y / 2), c3 = cos(z / 2)
    let s1 = sin(x / 2), s2 = sin(y / 2), s3 = sin(z / 2)
    switch order {
    case "YXZ": return Q4(s1 * c2 * c3 + c1 * s2 * s3, c1 * s2 * c3 - s1 * c2 * s3, c1 * c2 * s3 - s1 * s2 * c3, c1 * c2 * c3 + s1 * s2 * s3)
    case "ZXY": return Q4(s1 * c2 * c3 - c1 * s2 * s3, c1 * s2 * c3 + s1 * c2 * s3, c1 * c2 * s3 + s1 * s2 * c3, c1 * c2 * c3 - s1 * s2 * s3)
    case "ZYX": return Q4(s1 * c2 * c3 - c1 * s2 * s3, c1 * s2 * c3 + s1 * c2 * s3, c1 * c2 * s3 - s1 * s2 * c3, c1 * c2 * c3 + s1 * s2 * s3)
    case "YZX": return Q4(s1 * c2 * c3 + c1 * s2 * s3, c1 * s2 * c3 + s1 * c2 * s3, c1 * c2 * s3 - s1 * s2 * c3, c1 * c2 * c3 - s1 * s2 * s3)
    case "XZY": return Q4(s1 * c2 * c3 - c1 * s2 * s3, c1 * s2 * c3 - s1 * c2 * s3, c1 * c2 * s3 + s1 * s2 * c3, c1 * c2 * c3 + s1 * s2 * s3)
    default:    return Q4(s1 * c2 * c3 + c1 * s2 * s3, c1 * s2 * c3 - s1 * c2 * s3, c1 * c2 * s3 + s1 * s2 * c3, c1 * c2 * c3 - s1 * s2 * s3)
    }
}

/// An `Object3D` used the way the effects use their `dummy`: set position / rotation / scale, then
/// `updateMatrix()` (which is `matrix.compose(position, quaternion, scale)`).
struct Dummy {
    var position = V3(0, 0, 0)
    var quaternion = identityQ
    var scale = V3(1, 1, 1)
    /// `rotation.set(x, y, z)` on the default 'XYZ' order (or `rotation.order = ...` first).
    mutating func rotationSet(_ x: Double, _ y: Double, _ z: Double, _ order: String = "XYZ") { quaternion = quatEuler(x, y, z, order) }
    mutating func scaleSetScalar(_ s: Double) { scale = V3(s, s, s) }
    var matrix: M4 { compose(position, quaternion, scale) }
}

func quatNormalize(_ q: Q4) -> Q4 {
    var l = (q.x * q.x + q.y * q.y + q.z * q.z + q.w * q.w).squareRoot()
    if l == 0 { return identityQ }
    l = 1 / l
    return Q4(q.x * l, q.y * l, q.z * l, q.w * l)
}
/// Quaternion.setFromUnitVectors(vFrom, vTo): both assumed normalised.
func quatFromUnitVectors(_ vFrom: V3, _ vTo: V3) -> Q4 {
    var r = simd_dot(vFrom, vTo) + 1
    var q: Q4
    if r < 1e-8 {   // vFrom and vTo point in opposite directions (three r180's epsilon)
        r = 0
        if abs(vFrom.x) > abs(vFrom.z) { q = Q4(-vFrom.y, vFrom.x, 0, r) } else { q = Q4(0, -vFrom.z, vFrom.y, r) }
    } else {
        q = Q4(vFrom.y * vTo.z - vFrom.z * vTo.y, vFrom.z * vTo.x - vFrom.x * vTo.z, vFrom.x * vTo.y - vFrom.y * vTo.x, r)
    }
    return quatNormalize(q)
}
/// Quaternion.setFromRotationMatrix (the upper 3x3 of a column-major M4, unscaled).
func quatFromRotationMatrix(_ te: M4) -> Q4 {
    let m11 = te[0], m12 = te[4], m13 = te[8]
    let m21 = te[1], m22 = te[5], m23 = te[9]
    let m31 = te[2], m32 = te[6], m33 = te[10]
    let trace = m11 + m22 + m33
    if trace > 0 {
        let s = 0.5 / (trace + 1.0).squareRoot()
        return Q4((m32 - m23) * s, (m13 - m31) * s, (m21 - m12) * s, 0.25 / s)
    } else if m11 > m22 && m11 > m33 {
        let s = 2.0 * (1.0 + m11 - m22 - m33).squareRoot()
        return Q4(0.25 * s, (m12 + m21) / s, (m13 + m31) / s, (m32 - m23) / s)
    } else if m22 > m33 {
        let s = 2.0 * (1.0 + m22 - m11 - m33).squareRoot()
        return Q4((m12 + m21) / s, 0.25 * s, (m23 + m32) / s, (m13 - m31) / s)
    } else {
        let s = 2.0 * (1.0 + m33 - m11 - m22).squareRoot()
        return Q4((m13 + m31) / s, (m23 + m32) / s, 0.25 * s, (m21 - m12) / s)
    }
}
/// Matrix4.makeBasis(x, y, z).
func makeBasis(_ x: V3, _ y: V3, _ z: V3) -> M4 {
    [x.x, x.y, x.z, 0, y.x, y.y, y.z, 0, z.x, z.y, z.z, 0, 0, 0, 0, 1]
}
/// Vector3.normalize (divideScalar(length() || 1)).
func v3Normalize(_ v: V3) -> V3 {
    let l = (v.x * v.x + v.y * v.y + v.z * v.z).squareRoot()
    let d = l == 0 ? 1 : l
    return V3(v.x / d, v.y / d, v.z / d)
}
func v3Cross(_ a: V3, _ b: V3) -> V3 { V3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x) }
func v3Length(_ v: V3) -> Double { (v.x * v.x + v.y * v.y + v.z * v.z).squareRoot() }
/// Vector3.applyMatrix4 (with the perspective divide three does).
func v3ApplyMatrix4(_ v: V3, _ e: M4) -> V3 {
    let w = 1 / (e[3] * v.x + e[7] * v.y + e[11] * v.z + e[15])
    return V3((e[0] * v.x + e[4] * v.y + e[8] * v.z + e[12]) * w,
              (e[1] * v.x + e[5] * v.y + e[9] * v.z + e[13]) * w,
              (e[2] * v.x + e[6] * v.y + e[10] * v.z + e[14]) * w)
}
/// Matrix4.lookAt(eye, target, up): the rotation part only, as three leaves it.
func matrixLookAt(_ eye: V3, _ target: V3, _ up: V3) -> M4 {
    var z = eye - target
    if simd_length_squared(z) == 0 { z.z = 1 }
    z = v3Normalize(z)
    var x = v3Cross(up, z)
    if simd_length_squared(x) == 0 {
        if abs(up.z) == 1 { z.x += 0.0001 } else { z.z += 0.0001 }
        z = v3Normalize(z)
        x = v3Cross(up, z)
    }
    x = v3Normalize(x)
    let y = v3Cross(z, x)
    return [x.x, x.y, x.z, 0, y.x, y.y, y.z, 0, z.x, z.y, z.z, 0, 0, 0, 0, 1]
}
/// Object3D.lookAt for a parentless, non-camera object at `position`: its +Z faces the target.
func quatLookAt(from position: V3, to target: V3, up: V3 = V3(0, 1, 0)) -> Q4 {
    quatFromRotationMatrix(matrixLookAt(target, position, up))
}
/// Quaternion.slerp(qb, t) on `qa` (three r180).
func quatSlerp(_ qa: Q4, _ qb: Q4, _ t: Double) -> Q4 {
    if t == 0 { return qa }
    if t == 1 { return qb }
    let x = qa.x, y = qa.y, z = qa.z, w = qa.w
    var cosHalfTheta = w * qb.w + x * qb.x + y * qb.y + z * qb.z
    var b = qb
    if cosHalfTheta < 0 { b = Q4(-qb.x, -qb.y, -qb.z, -qb.w); cosHalfTheta = -cosHalfTheta }
    if cosHalfTheta >= 1.0 { return qa }
    let sqrSinHalfTheta = 1.0 - cosHalfTheta * cosHalfTheta
    if sqrSinHalfTheta <= Double.ulpOfOne {
        let s = 1 - t
        return quatNormalize(Q4(s * x + t * b.x, s * y + t * b.y, s * z + t * b.z, s * w + t * b.w))
    }
    let sinHalfTheta = sqrSinHalfTheta.squareRoot()
    let halfTheta = atan2(sinHalfTheta, cosHalfTheta)
    let ratioA = sin((1 - t) * halfTheta) / sinHalfTheta, ratioB = sin(t * halfTheta) / sinHalfTheta
    return Q4(x * ratioA + b.x * ratioB, y * ratioA + b.y * ratioB, z * ratioA + b.z * ratioB, w * ratioA + b.w * ratioB)
}

// Color (three's working space is linear sRGB; `new Color('#rrggbb')` converts on the way in).
func srgbToLinear(_ c: Double) -> Double { c < 0.04045 ? c * 0.0773993808 : pow(c * 0.9478672986 + 0.0521327014, 2.4) }
func linearToSRGB(_ c: Double) -> Double { c < 0.0031308 ? c * 12.92 : 1.055 * pow(c, 0.41666) - 0.055 }
/// `new THREE.Color(0xrrggbb)` / `color.setHex(hex)`.
func colorHex(_ hex: Int) -> V3 {
    V3(srgbToLinear(Double((hex >> 16) & 255) / 255), srgbToLinear(Double((hex >> 8) & 255) / 255), srgbToLinear(Double(hex & 255) / 255))
}
/// Color.lerp.
func colorLerp(_ a: V3, _ b: V3, _ alpha: Double) -> V3 {
    V3(a.x + (b.x - a.x) * alpha, a.y + (b.y - a.y) * alpha, a.z + (b.z - a.z) * alpha)
}

/// The world transform three would compute for `child` under `parent` (Object3D.updateMatrixWorld).
func worldMatrix(_ parent: M4, _ local: M4) -> M4 { multiply(parent, local) }
