import Foundation
import simd

// What the street-life modules (Game/StreetProps.swift, Roadwork.swift, Flatbed.swift, ...) share:
// three.js's math in doubles, as the web computes it before a matrix or a transform is stored in
// float32, and the small helpers of util/geo.js they call. Everything here is prefixed `street` so
// it cannot clash with another slice's helpers.

/// three's Quaternion.setFromEuler, in doubles (Render/Kit.swift's `kitQuaternion` is the same in
/// float32, for a node; an instance matrix is composed in doubles and only then stored).
func streetQuat(_ ex: Double, _ ey: Double, _ ez: Double, order: String = "XYZ") -> SIMD4<Double> {
    let c1 = cos(ex / 2), c2 = cos(ey / 2), c3 = cos(ez / 2)
    let s1 = sin(ex / 2), s2 = sin(ey / 2), s3 = sin(ez / 2)
    switch order {
    case "YXZ":
        return SIMD4(s1 * c2 * c3 + c1 * s2 * s3, c1 * s2 * c3 - s1 * c2 * s3, c1 * c2 * s3 - s1 * s2 * c3, c1 * c2 * c3 + s1 * s2 * s3)
    case "ZXY":
        return SIMD4(s1 * c2 * c3 - c1 * s2 * s3, c1 * s2 * c3 + s1 * c2 * s3, c1 * c2 * s3 + s1 * s2 * c3, c1 * c2 * c3 - s1 * s2 * s3)
    case "ZYX":
        return SIMD4(s1 * c2 * c3 - c1 * s2 * s3, c1 * s2 * c3 + s1 * c2 * s3, c1 * c2 * s3 - s1 * s2 * c3, c1 * c2 * c3 + s1 * s2 * s3)
    case "YZX":
        return SIMD4(s1 * c2 * c3 + c1 * s2 * s3, c1 * s2 * c3 + s1 * c2 * s3, c1 * c2 * s3 - s1 * s2 * c3, c1 * c2 * c3 - s1 * s2 * s3)
    case "XZY":
        return SIMD4(s1 * c2 * c3 - c1 * s2 * s3, c1 * s2 * c3 - s1 * c2 * s3, c1 * c2 * s3 + s1 * s2 * c3, c1 * c2 * c3 + s1 * s2 * s3)
    default: // XYZ
        return SIMD4(s1 * c2 * c3 + c1 * s2 * s3, c1 * s2 * c3 - s1 * c2 * s3, c1 * c2 * s3 + s1 * s2 * c3, c1 * c2 * c3 - s1 * s2 * s3)
    }
}

/// three's Vector3.normalize (a zero vector stays zero: it divides by `length || 1`).
func streetNormalize(_ v: SIMD3<Double>) -> SIMD3<Double> {
    let l = (v.x * v.x + v.y * v.y + v.z * v.z).squareRoot()
    return v / (l == 0 ? 1 : l)
}

/// three's Quaternion.setFromAxisAngle (the axis is taken as given, as three does).
func streetAxisAngle(_ axis: SIMD3<Double>, _ angle: Double) -> SIMD4<Double> {
    let h = angle / 2, s = sin(h)
    return SIMD4(axis.x * s, axis.y * s, axis.z * s, cos(h))
}

/// three's Quaternion.slerp (`a.slerp(b, t)`), with its near-parallel fallback.
func streetSlerp(_ a: SIMD4<Double>, _ b: SIMD4<Double>, _ t: Double) -> SIMD4<Double> {
    if t == 0 { return a }
    if t == 1 { return b }
    var x = b.x, y = b.y, z = b.z, w = b.w
    var cosHalf = a.w * w + a.x * x + a.y * y + a.z * z
    if cosHalf < 0 { x = -x; y = -y; z = -z; w = -w; cosHalf = -cosHalf }
    if cosHalf >= 1 { return a }
    let sqrSin = 1 - cosHalf * cosHalf
    if sqrSin <= Double.ulpOfOne {
        let s = 1 - t
        let q = SIMD4(s * a.x + t * x, s * a.y + t * y, s * a.z + t * z, s * a.w + t * w)
        let l = (q.x * q.x + q.y * q.y + q.z * q.z + q.w * q.w).squareRoot()
        return l == 0 ? SIMD4(0, 0, 0, 1) : q / l
    }
    let sinHalf = sqrSin.squareRoot()
    let half = atan2(sinHalf, cosHalf)
    let ra = sin((1 - t) * half) / sinHalf, rb = sin(t * half) / sinHalf
    return SIMD4(a.x * ra + x * rb, a.y * ra + y * rb, a.z * ra + z * rb, a.w * ra + w * rb)
}

/// util/geo.js `hash01`.
func streetHash01(_ x: Double, _ z: Double) -> Double {
    let s = sin(x * 12.9898 + z * 78.233) * 43758.5453
    return s - s.rounded(.down)
}

/// A scale-0 instance (the web's `new Matrix4().makeScale(0, 0, 0)`, which keeps the 1 at [15]).
let streetZeroMatrix: M4 = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]

extension KitNode {
    /// A double-precision pose stored the way three's Object3D would hand it to the renderer.
    func streetSet(position p: SIMD3<Double>) { position = SIMD3(Float(p.x), Float(p.y), Float(p.z)) }
    func streetSet(quaternion q: SIMD4<Double>) { quaternion = simd_quatf(ix: Float(q.x), iy: Float(q.y), iz: Float(q.z), r: Float(q.w)) }
    func streetSet(scale s: SIMD3<Double>) { scale = SIMD3(Float(s.x), Float(s.y), Float(s.z)) }
}

/// Reading a baked JSON section (Data/street.json) without a schema per module.
enum StreetJSON {
    static func load(_ url: URL) throws -> [String: Any] {
        (try JSONSerialization.jsonObject(with: Data(contentsOf: url))) as? [String: Any] ?? [:]
    }
    static func d(_ v: Any?) -> Double { (v as? NSNumber)?.doubleValue ?? 0 }
    static func i(_ v: Any?) -> Int { (v as? NSNumber)?.intValue ?? 0 }
    static func b(_ v: Any?) -> Bool { (v as? NSNumber)?.boolValue ?? false }
    static func s(_ v: Any?) -> String { v as? String ?? "" }
    static func o(_ v: Any?) -> [String: Any] { v as? [String: Any] ?? [:] }
    static func a(_ v: Any?) -> [Any] { v as? [Any] ?? [] }
    static func xz(_ v: Any?) -> XZ { let m = o(v); return XZ(x: d(m["x"]), z: d(m["z"])) }
}
