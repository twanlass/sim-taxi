import Foundation
import simd

// The slice of three.js r0.180 the people's rigs are written against, in doubles (JS numbers), so
// game/skaters.js, game/hoopers.js and geometry/person.js port line for line and trace to 1e-9:
// Vector3 / Quaternion / Matrix4 with three's own formulas in three's own order of operations, and
// an Object3D (`T3Object`) with a parent, children, a local matrix and a world matrix that go stale
// exactly as three's do. The logic poses these; `T3Rig.write()` copies them onto the kit's nodes.
//
// Names are prefixed T3 so nothing here clashes with another file's helpers.

typealias T3Vec = SIMD3<Double>

@inline(__always) func t3Length(_ v: T3Vec) -> Double { (v.x * v.x + v.y * v.y + v.z * v.z).squareRoot() }
/// `Math.hypot` as V8 computes it (scaled by the largest term, a compensated sum), so a port that
/// feeds a threshold lands on the same side of it as the web does.
func t3Hypot(_ a: Double, _ b: Double) -> Double { t3HypotN([a, b]) }
func t3Hypot(_ a: Double, _ b: Double, _ c: Double) -> Double { t3HypotN([a, b, c]) }
private func t3HypotN(_ v: [Double]) -> Double {
    var mx = 0.0
    for x in v { if x.isNaN { return .nan }; mx = max(mx, abs(x)) }
    if mx == 0 { return 0 }
    if mx.isInfinite { return .infinity }
    var sum = 0.0, compensation = 0.0
    for x in v {
        let n = abs(x) / mx
        let summand = n * n - compensation
        let preliminary = sum + summand
        compensation = (preliminary - sum) - summand
        sum = preliminary
    }
    return sum.squareRoot() * mx
}
/// Vector3.applyMatrix4 (with its perspective divide).
func t3Apply(_ v: T3Vec, _ m: T3Mat4) -> T3Vec {
    let e = m.e
    let x = v.x, y = v.y, z = v.z
    let w = 1 / (e[3] * x + e[7] * y + e[11] * z + e[15])
    return T3Vec((e[0] * x + e[4] * y + e[8] * z + e[12]) * w,
                 (e[1] * x + e[5] * y + e[9] * z + e[13]) * w,
                 (e[2] * x + e[6] * y + e[10] * z + e[14]) * w)
}
/// Vector3.lerpVectors.
@inline(__always) func t3Lerp(_ a: T3Vec, _ b: T3Vec, _ t: Double) -> T3Vec {
    T3Vec(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, a.z + (b.z - a.z) * t)
}
/// Vector3.crossVectors.
@inline(__always) func t3Cross(_ a: T3Vec, _ b: T3Vec) -> T3Vec {
    T3Vec(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x)
}
/// Vector3.setLength: normalize (divide by the length, or 1) then scale.
func t3SetLength(_ v: T3Vec, _ length: Double) -> T3Vec {
    let l = t3Length(v)
    let k = 1 / (l != 0 ? l : 1)
    let n = T3Vec(v.x * k, v.y * k, v.z * k)
    return T3Vec(n.x * length, n.y * length, n.z * length)
}

struct T3Quat: Equatable {
    var x = 0.0, y = 0.0, z = 0.0, w = 1.0

    /// Quaternion.setFromEuler, order 'XYZ' (the only one the rigs use).
    init(euler e: T3Vec) {
        let c1 = cos(e.x / 2), c2 = cos(e.y / 2), c3 = cos(e.z / 2)
        let s1 = sin(e.x / 2), s2 = sin(e.y / 2), s3 = sin(e.z / 2)
        x = s1 * c2 * c3 + c1 * s2 * s3
        y = c1 * s2 * c3 - s1 * c2 * s3
        z = c1 * c2 * s3 + s1 * s2 * c3
        w = c1 * c2 * c3 - s1 * s2 * s3
    }
    /// Quaternion.setFromEuler, order 'YXZ' (BODY_EULER_ORDER, util/geo.js): turned first, then tipped along
    /// the way it is facing.
    init(eulerYXZ e: T3Vec) {
        let c1 = cos(e.x / 2), c2 = cos(e.y / 2), c3 = cos(e.z / 2)
        let s1 = sin(e.x / 2), s2 = sin(e.y / 2), s3 = sin(e.z / 2)
        x = s1 * c2 * c3 + c1 * s2 * s3
        y = c1 * s2 * c3 - s1 * c2 * s3
        z = c1 * c2 * s3 - s1 * s2 * c3
        w = c1 * c2 * c3 + s1 * s2 * s3
    }
    init() {}
    init(_ x: Double, _ y: Double, _ z: Double, _ w: Double) { self.x = x; self.y = y; self.z = z; self.w = w }
    /// Quaternion.setFromAxisAngle (the axis is assumed normalized).
    init(axis: T3Vec, angle: Double) {
        let halfAngle = angle / 2, s = sin(halfAngle)
        x = axis.x * s; y = axis.y * s; z = axis.z * s; w = cos(halfAngle)
    }
    /// Quaternion.setFromRotationMatrix (the upper 3x3 is a pure rotation).
    init(rotation m: T3Mat4) {
        let te = m.e
        self.init(basisX: T3Vec(te[0], te[1], te[2]), T3Vec(te[4], te[5], te[6]), T3Vec(te[8], te[9], te[10]))
    }
    /// The same off the three axes, for a caller that has them and no matrix (its elements are an array).
    init(basisX a: T3Vec, _ b: T3Vec, _ c: T3Vec) {
        let m11 = a.x, m12 = b.x, m13 = c.x
        let m21 = a.y, m22 = b.y, m23 = c.y
        let m31 = a.z, m32 = b.z, m33 = c.z
        let trace = m11 + m22 + m33
        if trace > 0 {
            let s = 0.5 / (trace + 1.0).squareRoot()
            w = 0.25 / s
            x = (m32 - m23) * s
            y = (m13 - m31) * s
            z = (m21 - m12) * s
        } else if m11 > m22 && m11 > m33 {
            let s = 2.0 * (1.0 + m11 - m22 - m33).squareRoot()
            w = (m32 - m23) / s
            x = 0.25 * s
            y = (m12 + m21) / s
            z = (m13 + m31) / s
        } else if m22 > m33 {
            let s = 2.0 * (1.0 + m22 - m11 - m33).squareRoot()
            w = (m13 - m31) / s
            x = (m12 + m21) / s
            y = 0.25 * s
            z = (m23 + m32) / s
        } else {
            let s = 2.0 * (1.0 + m33 - m11 - m22).squareRoot()
            w = (m21 - m12) / s
            x = (m13 + m31) / s
            y = (m23 + m32) / s
            z = 0.25 * s
        }
    }

    /// Quaternion.multiplyQuaternions(a, b).
    static func * (a: T3Quat, b: T3Quat) -> T3Quat {
        T3Quat(a.x * b.w + a.w * b.x + a.y * b.z - a.z * b.y,
               a.y * b.w + a.w * b.y + a.z * b.x - a.x * b.z,
               a.z * b.w + a.w * b.z + a.x * b.y - a.y * b.x,
               a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z)
    }

    /// Quaternion.invert: the conjugate, for a rotation.
    var inverse: T3Quat { T3Quat(-x, -y, -z, w) }
    /// Vector3.applyQuaternion.
    func apply(_ v: T3Vec) -> T3Vec {
        let tx = 2 * (y * v.z - z * v.y), ty = 2 * (z * v.x - x * v.z), tz = 2 * (x * v.y - y * v.x)
        return T3Vec(v.x + w * tx + y * tz - z * ty, v.y + w * ty + z * tx - x * tz, v.z + w * tz + x * ty - y * tx)
    }
    /// Euler.setFromQuaternion's x alone: how far it is pitched, in order 'YXZ'.
    var pitchYXZ: Double { asin(-max(-1, min(1, 2 * (y * z - w * x)))) }
    /// Euler.setFromQuaternion.
    func euler(yxz: Bool) -> T3Vec {
        let m11 = 1 - 2 * (y * y + z * z), m12 = 2 * (x * y - w * z), m13 = 2 * (x * z + w * y)
        let m21 = 2 * (x * y + w * z), m22 = 1 - 2 * (x * x + z * z), m23 = 2 * (y * z - w * x)
        let m31 = 2 * (x * z - w * y), m32 = 2 * (y * z + w * x), m33 = 1 - 2 * (x * x + y * y)
        if yxz {
            let ex = asin(-max(-1, min(1, m23)))
            return abs(m23) < 0.9999999 ? T3Vec(ex, atan2(m13, m33), atan2(m21, m22)) : T3Vec(ex, atan2(-m31, m11), 0)
        }
        let ey = asin(max(-1, min(1, m13)))
        return abs(m13) < 0.9999999 ? T3Vec(atan2(-m23, m33), ey, atan2(-m12, m11)) : T3Vec(atan2(m32, m22), ey, 0)
    }

    mutating func normalize() {
        var l = (x * x + y * y + z * z + w * w).squareRoot()
        if l == 0 { x = 0; y = 0; z = 0; w = 1 } else { l = 1 / l; x *= l; y *= l; z *= l; w *= l }
    }

    /// Quaternion.slerp(qb, t), r0.180's.
    func slerp(_ qb: T3Quat, _ t: Double) -> T3Quat {
        if t == 0 { return self }
        if t == 1 { return qb }
        var q = T3Quat()
        var cosHalfTheta = w * qb.w + x * qb.x + y * qb.y + z * qb.z
        if cosHalfTheta < 0 {
            q.w = -qb.w; q.x = -qb.x; q.y = -qb.y; q.z = -qb.z
            cosHalfTheta = -cosHalfTheta
        } else {
            q = qb
        }
        if cosHalfTheta >= 1.0 { return self }
        let sqrSinHalfTheta = 1.0 - cosHalfTheta * cosHalfTheta
        if sqrSinHalfTheta <= Double.ulpOfOne {
            let s = 1 - t
            q.w = s * w + t * q.w
            q.x = s * x + t * q.x
            q.y = s * y + t * q.y
            q.z = s * z + t * q.z
            q.normalize()
            return q
        }
        let sinHalfTheta = sqrSinHalfTheta.squareRoot()
        let halfTheta = atan2(sinHalfTheta, cosHalfTheta)
        let ratioA = sin((1 - t) * halfTheta) / sinHalfTheta
        let ratioB = sin(t * halfTheta) / sinHalfTheta
        q.w = w * ratioA + q.w * ratioB
        q.x = x * ratioA + q.x * ratioB
        q.y = y * ratioA + q.y * ratioB
        q.z = z * ratioA + q.z * ratioB
        return q
    }
}

/// Matrix4: `e` is three's `elements`, column-major.
struct T3Mat4 {
    var e: [Double] = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
    init() {}

    /// Matrix4.compose.
    init(position: T3Vec, quaternion q: T3Quat, scale: T3Vec) {
        let x = q.x, y = q.y, z = q.z, w = q.w
        let x2 = x + x, y2 = y + y, z2 = z + z
        let xx = x * x2, xy = x * y2, xz = x * z2
        let yy = y * y2, yz = y * z2, zz = z * z2
        let wx = w * x2, wy = w * y2, wz = w * z2
        let sx = scale.x, sy = scale.y, sz = scale.z
        e[0] = (1 - (yy + zz)) * sx
        e[1] = (xy + wz) * sx
        e[2] = (xz - wy) * sx
        e[3] = 0
        e[4] = (xy - wz) * sy
        e[5] = (1 - (xx + zz)) * sy
        e[6] = (yz + wx) * sy
        e[7] = 0
        e[8] = (xz + wy) * sz
        e[9] = (yz - wx) * sz
        e[10] = (1 - (xx + yy)) * sz
        e[11] = 0
        e[12] = position.x
        e[13] = position.y
        e[14] = position.z
        e[15] = 1
    }

    /// Matrix4.makeBasis.
    init(basisX a: T3Vec, _ b: T3Vec, _ c: T3Vec) {
        e = [a.x, a.y, a.z, 0, b.x, b.y, b.z, 0, c.x, c.y, c.z, 0, 0, 0, 0, 1]
    }

    /// Matrix4.multiplyMatrices(a, b).
    static func * (a: T3Mat4, b: T3Mat4) -> T3Mat4 {
        let ae = a.e, be = b.e
        var m = T3Mat4()
        let a11 = ae[0], a12 = ae[4], a13 = ae[8], a14 = ae[12]
        let a21 = ae[1], a22 = ae[5], a23 = ae[9], a24 = ae[13]
        let a31 = ae[2], a32 = ae[6], a33 = ae[10], a34 = ae[14]
        let a41 = ae[3], a42 = ae[7], a43 = ae[11], a44 = ae[15]
        let b11 = be[0], b12 = be[4], b13 = be[8], b14 = be[12]
        let b21 = be[1], b22 = be[5], b23 = be[9], b24 = be[13]
        let b31 = be[2], b32 = be[6], b33 = be[10], b34 = be[14]
        let b41 = be[3], b42 = be[7], b43 = be[11], b44 = be[15]
        m.e[0] = a11 * b11 + a12 * b21 + a13 * b31 + a14 * b41
        m.e[4] = a11 * b12 + a12 * b22 + a13 * b32 + a14 * b42
        m.e[8] = a11 * b13 + a12 * b23 + a13 * b33 + a14 * b43
        m.e[12] = a11 * b14 + a12 * b24 + a13 * b34 + a14 * b44
        m.e[1] = a21 * b11 + a22 * b21 + a23 * b31 + a24 * b41
        m.e[5] = a21 * b12 + a22 * b22 + a23 * b32 + a24 * b42
        m.e[9] = a21 * b13 + a22 * b23 + a23 * b33 + a24 * b43
        m.e[13] = a21 * b14 + a22 * b24 + a23 * b34 + a24 * b44
        m.e[2] = a31 * b11 + a32 * b21 + a33 * b31 + a34 * b41
        m.e[6] = a31 * b12 + a32 * b22 + a33 * b32 + a34 * b42
        m.e[10] = a31 * b13 + a32 * b23 + a33 * b33 + a34 * b43
        m.e[14] = a31 * b14 + a32 * b24 + a33 * b34 + a34 * b44
        m.e[3] = a41 * b11 + a42 * b21 + a43 * b31 + a44 * b41
        m.e[7] = a41 * b12 + a42 * b22 + a43 * b32 + a44 * b42
        m.e[11] = a41 * b13 + a42 * b23 + a43 * b33 + a44 * b43
        m.e[15] = a41 * b14 + a42 * b24 + a43 * b34 + a44 * b44
        return m
    }

    func determinant() -> Double {
        let te = e
        let n11 = te[0], n12 = te[4], n13 = te[8], n14 = te[12]
        let n21 = te[1], n22 = te[5], n23 = te[9], n24 = te[13]
        let n31 = te[2], n32 = te[6], n33 = te[10], n34 = te[14]
        let n41 = te[3], n42 = te[7], n43 = te[11], n44 = te[15]
        let p1 = n14 * n23 * n32 - n13 * n24 * n32 - n14 * n22 * n33 + n12 * n24 * n33 + n13 * n22 * n34 - n12 * n23 * n34
        let p2 = n11 * n23 * n34 - n11 * n24 * n33 + n14 * n21 * n33 - n13 * n21 * n34 + n13 * n24 * n31 - n14 * n23 * n31
        let p3 = n11 * n24 * n32 - n11 * n22 * n34 - n14 * n21 * n32 + n12 * n21 * n34 + n14 * n22 * n31 - n12 * n24 * n31
        let p4 = -n13 * n22 * n31 - n11 * n23 * n32 + n11 * n22 * n33 + n13 * n21 * n32 - n12 * n21 * n33 + n12 * n23 * n31
        return n41 * p1 + n42 * p2 + n43 * p3 + n44 * p4
    }

    /// Matrix4.invert.
    func inverted() -> T3Mat4 {
        let te = e
        let n11 = te[0], n21 = te[1], n31 = te[2], n41 = te[3]
        let n12 = te[4], n22 = te[5], n32 = te[6], n42 = te[7]
        let n13 = te[8], n23 = te[9], n33 = te[10], n43 = te[11]
        let n14 = te[12], n24 = te[13], n34 = te[14], n44 = te[15]
        let t11 = n23 * n34 * n42 - n24 * n33 * n42 + n24 * n32 * n43 - n22 * n34 * n43 - n23 * n32 * n44 + n22 * n33 * n44
        let t12 = n14 * n33 * n42 - n13 * n34 * n42 - n14 * n32 * n43 + n12 * n34 * n43 + n13 * n32 * n44 - n12 * n33 * n44
        let t13 = n13 * n24 * n42 - n14 * n23 * n42 + n14 * n22 * n43 - n12 * n24 * n43 - n13 * n22 * n44 + n12 * n23 * n44
        let t14 = n14 * n23 * n32 - n13 * n24 * n32 - n14 * n22 * n33 + n12 * n24 * n33 + n13 * n22 * n34 - n12 * n23 * n34
        let det = n11 * t11 + n21 * t12 + n31 * t13 + n41 * t14
        var m = T3Mat4()
        if det == 0 { m.e = [Double](repeating: 0, count: 16); return m }
        let detInv = 1 / det
        m.e[0] = t11 * detInv
        let c1 = n24 * n33 * n41 - n23 * n34 * n41 - n24 * n31 * n43 + n21 * n34 * n43 + n23 * n31 * n44 - n21 * n33 * n44
        let c2 = n22 * n34 * n41 - n24 * n32 * n41 + n24 * n31 * n42 - n21 * n34 * n42 - n22 * n31 * n44 + n21 * n32 * n44
        let c3 = n23 * n32 * n41 - n22 * n33 * n41 - n23 * n31 * n42 + n21 * n33 * n42 + n22 * n31 * n43 - n21 * n32 * n43
        m.e[1] = c1 * detInv
        m.e[2] = c2 * detInv
        m.e[3] = c3 * detInv
        m.e[4] = t12 * detInv
        let c5 = n13 * n34 * n41 - n14 * n33 * n41 + n14 * n31 * n43 - n11 * n34 * n43 - n13 * n31 * n44 + n11 * n33 * n44
        let c6 = n14 * n32 * n41 - n12 * n34 * n41 - n14 * n31 * n42 + n11 * n34 * n42 + n12 * n31 * n44 - n11 * n32 * n44
        let c7 = n12 * n33 * n41 - n13 * n32 * n41 + n13 * n31 * n42 - n11 * n33 * n42 - n12 * n31 * n43 + n11 * n32 * n43
        m.e[5] = c5 * detInv
        m.e[6] = c6 * detInv
        m.e[7] = c7 * detInv
        m.e[8] = t13 * detInv
        let c9 = n14 * n23 * n41 - n13 * n24 * n41 - n14 * n21 * n43 + n11 * n24 * n43 + n13 * n21 * n44 - n11 * n23 * n44
        let c10 = n12 * n24 * n41 - n14 * n22 * n41 + n14 * n21 * n42 - n11 * n24 * n42 - n12 * n21 * n44 + n11 * n22 * n44
        let c11 = n13 * n22 * n41 - n12 * n23 * n41 - n13 * n21 * n42 + n11 * n23 * n42 + n12 * n21 * n43 - n11 * n22 * n43
        m.e[9] = c9 * detInv
        m.e[10] = c10 * detInv
        m.e[11] = c11 * detInv
        m.e[12] = t14 * detInv
        let c13 = n13 * n24 * n31 - n14 * n23 * n31 + n14 * n21 * n33 - n11 * n24 * n33 - n13 * n21 * n34 + n11 * n23 * n34
        let c14 = n14 * n22 * n31 - n12 * n24 * n31 - n14 * n21 * n32 + n11 * n24 * n32 + n12 * n21 * n34 - n11 * n22 * n34
        let c15 = n12 * n23 * n31 - n13 * n22 * n31 + n13 * n21 * n32 - n11 * n23 * n32 - n12 * n21 * n33 + n11 * n22 * n33
        m.e[13] = c13 * detInv
        m.e[14] = c14 * detInv
        m.e[15] = c15 * detInv
        return m
    }

    /// Matrix4.decompose.
    func decompose() -> (position: T3Vec, quaternion: T3Quat, scale: T3Vec) {
        let te = e
        var sx = t3Length(T3Vec(te[0], te[1], te[2]))
        let sy = t3Length(T3Vec(te[4], te[5], te[6]))
        let sz = t3Length(T3Vec(te[8], te[9], te[10]))
        // if determinant is negative, we need to invert one scale
        if determinant() < 0 { sx = -sx }
        var m = self
        let invSX = 1 / sx, invSY = 1 / sy, invSZ = 1 / sz
        m.e[0] *= invSX; m.e[1] *= invSX; m.e[2] *= invSX
        m.e[4] *= invSY; m.e[5] *= invSY; m.e[6] *= invSY
        m.e[8] *= invSZ; m.e[9] *= invSZ; m.e[10] *= invSZ
        return (T3Vec(te[12], te[13], te[14]), T3Quat(rotation: m), T3Vec(sx, sy, sz))
    }

    var position: T3Vec { T3Vec(e[12], e[13], e[14]) }
}

/// Object3D: a local transform under a parent. `rotation` is three's Euler (order 'XYZ'); writing
/// it (or one component of it) rewrites the quaternion, as three's change callback does. Writing
/// the quaternion does not write the Euler back: nothing here reads a rotation after setting a
/// quaternion.
final class T3Object {
    var name: String
    var position = T3Vec(0, 0, 0)
    var rotation = T3Vec(0, 0, 0) { didSet { quaternion = yxz ? T3Quat(eulerYXZ: rotation) : T3Quat(euler: rotation) } }
    /// `rotation.order = 'YXZ'` (a block person's group, Person.swift).
    var yxz = false
    var quaternion = T3Quat()
    var scale = T3Vec(1, 1, 1)
    var visible = true
    private(set) weak var parent: T3Object?
    private(set) var children: [T3Object] = []
    var matrix = T3Mat4()
    var matrixWorld = T3Mat4()

    // What the web does through the object's material, which the kit carries per node (T3Rig.write):
    // `tint` multiplies the baked colour (material.color), `opacity` is material.opacity (below 1
    // the renderer blends the mesh without depth, as `transparent` does) and `emissive` is
    // material.emissive's scalar (the fare highlight), added as the node's `lift`.
    var tint = T3Vec(1, 1, 1)
    var opacity = 1.0
    var emissive = 0.0

    /// The kit node this poses (T3Rig.bind).
    var node: KitNode?
    /// Binds itself, and whatever is under it, in place of the names (a block person: PeopleSkins.swift).
    var binds: ((T3Rig, KitNode) -> Void)?

    init(_ name: String = "") { self.name = name }

    func setScalar(_ s: Double) { scale = T3Vec(s, s, s) }

    /// Object3D.add: out of its old parent, under this one, its local transform untouched.
    @discardableResult
    func add(_ child: T3Object) -> T3Object {
        child.removeFromParent()
        child.parent = self
        children.append(child)
        return self
    }

    func removeFromParent() {
        if let p = parent {
            p.children.removeAll { $0 === self }
            parent = nil
        }
    }

    func updateMatrix() { matrix = T3Mat4(position: position, quaternion: quaternion, scale: scale) }

    /// Object3D.updateMatrixWorld(true): this and everything under it, from the parent's world
    /// matrix as it stands (three does not refresh the parent here).
    func updateMatrixWorld() {
        updateMatrix()
        if let p = parent { matrixWorld = p.matrixWorld * matrix } else { matrixWorld = matrix }
        for c in children { c.updateMatrixWorld() }
    }

    /// Object3D.updateWorldMatrix(updateParents, updateChildren).
    func updateWorldMatrix(_ updateParents: Bool, _ updateChildren: Bool) {
        if updateParents, let p = parent { p.updateWorldMatrix(true, false) }
        updateMatrix()
        if let p = parent { matrixWorld = p.matrixWorld * matrix } else { matrixWorld = matrix }
        if updateChildren { for c in children { c.updateWorldMatrix(false, true) } }
    }

    /// Object3D.applyMatrix4: premultiply the local matrix and take the transform back out of it.
    func applyMatrix4(_ m: T3Mat4) {
        updateMatrix()
        matrix = m * matrix
        let d = matrix.decompose()
        position = d.position; quaternion = d.quaternion; scale = d.scale
    }

    /// Object3D.attach: under this parent, keeping its world transform.
    func attach(_ object: T3Object) {
        updateWorldMatrix(true, false)
        var m = matrixWorld.inverted()
        if let p = object.parent {
            p.updateWorldMatrix(true, false)
            m = m * p.matrixWorld
        }
        object.applyMatrix4(m)
        object.removeFromParent()
        object.parent = self
        children.append(object)
        object.updateWorldMatrix(false, true)
    }

    func localToWorld(_ v: T3Vec) -> T3Vec {
        updateWorldMatrix(true, false)
        return t3Apply(v, matrixWorld)
    }

    func worldToLocal(_ v: T3Vec) -> T3Vec {
        updateWorldMatrix(true, false)
        return t3Apply(v, matrixWorld.inverted())
    }

    func getWorldPosition() -> T3Vec {
        updateWorldMatrix(true, false)
        return matrixWorld.position
    }

    func getWorldQuaternion() -> T3Quat {
        updateWorldMatrix(true, false)
        return matrixWorld.decompose().quaternion
    }

    func traverse(_ f: (T3Object) -> Void) {
        f(self)
        for c in children { c.traverse(f) }
    }
}

/// A logic tree bound to the kit's nodes. The kit's tree is fixed where the web's is not (the
/// skaters re-parent a rider's `bodyRoot` between the board and the park), so a node whose logic
/// parent is not its kit parent is written as the local transform that puts it at the same place
/// in the world under the parent the kit gave it.
final class T3Rig {
    let kit: Kit
    private(set) var bound: [T3Object] = []
    private var byNode: [Int: T3Object] = [:]

    init(kit: Kit) { self.kit = kit }

    /// Binds `object` to `node`, and each named child to the kit child of the same name (the n-th
    /// of that name for the n-th), recursively. Returns the names it could not find.
    @discardableResult
    func bind(_ object: T3Object, to node: KitNode) -> [String] {
        var missing: [String] = []
        register(object, to: node)
        if let own = object.binds { own(self, node); return [] }
        let kids = kit.children(of: node)
        var used = Set<Int>()
        for child in object.children where !child.name.isEmpty {
            if let k = kids.first(where: { $0.name == child.name && !used.contains($0.index) }) {
                used.insert(k.index)
                missing += bind(child, to: k)
            } else {
                missing.append(child.name)
            }
        }
        return missing
    }

    /// Binds an object that lives somewhere else in the kit's tree than under its logic parent.
    @discardableResult
    func bind(_ object: T3Object, named name: String, under root: KitNode) -> [String] {
        guard let n = kit.node(name, under: root) else { return [name] }
        return bind(object, to: n)
    }

    /// The logic tree's pose, onto the kit.
    func write() {
        for o in bound {
            guard let n = o.node else { continue }
            n.visible = o.visible
            n.tint = SIMD3(Float(o.tint.x), Float(o.tint.y), Float(o.tint.z))
            n.opacity = Float(o.opacity)
            n.lift = SIMD3(repeating: Float(o.emissive))
            if n.parent >= 0, let kp = byNode[n.parent], kp !== o.parent {
                // Re-parented on the web: the same world transform, under the kit's parent.
                // Computed aside: the logic's own matrices go stale as three's do, and stay so.
                // And out of sight with whatever it was put into (a skater in the back of an ambulance).
                n.visible = T3Rig.seen(o)
                let d = (T3Rig.world(kp).inverted() * T3Rig.world(o)).decompose()
                set(n, d.position, d.quaternion, d.scale)
            } else {
                set(n, o.position, o.quaternion, o.scale)
            }
        }
    }

    /// Binds one object to one node, and nothing under it.
    func register(_ object: T3Object, to node: KitNode) {
        object.node = node
        bound.append(object)
        byNode[node.index] = object
    }

    /// Shown, and everything it hangs from with it.
    static func seen(_ o: T3Object) -> Bool { o.visible && (o.parent.map(seen) ?? true) }

    static func world(_ o: T3Object) -> T3Mat4 {
        let m = T3Mat4(position: o.position, quaternion: o.quaternion, scale: o.scale)
        if let p = o.parent { return world(p) * m }
        return m
    }

    private func set(_ n: KitNode, _ p: T3Vec, _ q: T3Quat, _ s: T3Vec) {
        n.position = SIMD3(Float(p.x), Float(p.y), Float(p.z))
        n.quaternion = simd_quatf(ix: Float(q.x), iy: Float(q.y), iz: Float(q.z), r: Float(q.w))
        n.scale = SIMD3(Float(s.x), Float(s.y), Float(s.z))
    }
}
