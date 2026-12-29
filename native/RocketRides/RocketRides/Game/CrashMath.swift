import Foundation
import simd

// The three.js r0.180 math the crash modules lean on, reproduced operation for operation so the
// numbers come out as the web's do (docs/native.md: parity by numbers). Everything is namespaced
// under `CM` or prefixed `Cr`, because the other slices carry helpers of their own with the plain
// names. Sim/Vehicles.swift already has `compose`, `multiply`, `applyQuaternion`,
// `multiplyQuaternions` and `axisAngle`; those are used as they are.

typealias CV3 = SIMD3<Double>
typealias CQ = SIMD4<Double>

enum CM {
    /// `Math.fround`: what a number becomes on its way through a Float32Array.
    @inline(__always) static func f32(_ x: Double) -> Double { Double(Float(x)) }
    static func clamp(_ v: Double, _ lo: Double, _ hi: Double) -> Double { max(lo, min(hi, v)) }
    /// `Math.sign` for the values the game hands it (never NaN).
    static func sign(_ v: Double) -> Double { v > 0 ? 1 : v < 0 ? -1 : 0 }
    static let DEG2RAD = Double.pi / 180
    static func degToRad(_ d: Double) -> Double { d * DEG2RAD }

    /// Quaternion.setFromEuler (three/src/math/Quaternion.js), every order.
    static func quatFromEuler(_ x: Double, _ y: Double, _ z: Double, _ order: String = "XYZ") -> CQ {
        let c1 = cos(x / 2), c2 = cos(y / 2), c3 = cos(z / 2)
        let s1 = sin(x / 2), s2 = sin(y / 2), s3 = sin(z / 2)
        switch order {
        case "YXZ":
            return CQ(s1 * c2 * c3 + c1 * s2 * s3, c1 * s2 * c3 - s1 * c2 * s3, c1 * c2 * s3 - s1 * s2 * c3, c1 * c2 * c3 + s1 * s2 * s3)
        case "ZXY":
            return CQ(s1 * c2 * c3 - c1 * s2 * s3, c1 * s2 * c3 + s1 * c2 * s3, c1 * c2 * s3 + s1 * s2 * c3, c1 * c2 * c3 - s1 * s2 * s3)
        case "ZYX":
            return CQ(s1 * c2 * c3 - c1 * s2 * s3, c1 * s2 * c3 + s1 * c2 * s3, c1 * c2 * s3 - s1 * s2 * c3, c1 * c2 * c3 + s1 * s2 * s3)
        case "YZX":
            return CQ(s1 * c2 * c3 + c1 * s2 * s3, c1 * s2 * c3 + s1 * c2 * s3, c1 * c2 * s3 - s1 * s2 * c3, c1 * c2 * c3 - s1 * s2 * s3)
        case "XZY":
            return CQ(s1 * c2 * c3 - c1 * s2 * s3, c1 * s2 * c3 - s1 * c2 * s3, c1 * c2 * s3 + s1 * s2 * c3, c1 * c2 * c3 + s1 * s2 * s3)
        default: // XYZ
            return CQ(s1 * c2 * c3 + c1 * s2 * s3, c1 * s2 * c3 - s1 * c2 * s3, c1 * c2 * s3 + s1 * s2 * c3, c1 * c2 * c3 - s1 * s2 * s3)
        }
    }

    /// Euler.setFromQuaternion: through Matrix4.makeRotationFromQuaternion and
    /// Euler.setFromRotationMatrix, for the two orders the game uses.
    static func eulerFromQuat(_ q: CQ, _ order: String = "XYZ") -> CV3 {
        let te = compose(.zero, q, CV3(1, 1, 1))
        let m11 = te[0], m12 = te[4], m13 = te[8]
        let m21 = te[1], m22 = te[5], m23 = te[9]
        let m31 = te[2], m32 = te[6], m33 = te[10]
        var x = 0.0, y = 0.0, z = 0.0
        if order == "YXZ" {
            x = asin(-clamp(m23, -1, 1))
            if abs(m23) < 0.9999999 {
                y = atan2(m13, m33)
                z = atan2(m21, m22)
            } else {
                y = atan2(-m31, m11)
                z = 0
            }
        } else {
            y = asin(clamp(m13, -1, 1))
            if abs(m13) < 0.9999999 {
                x = atan2(-m23, m33)
                z = atan2(-m12, m11)
            } else {
                x = atan2(m32, m22)
                z = 0
            }
        }
        return CV3(x, y, z)
    }

    /// Quaternion.normalize.
    static func normalize(_ q: CQ) -> CQ {
        var l = (q.x * q.x + q.y * q.y + q.z * q.z + q.w * q.w).squareRoot()
        if l == 0 { return CQ(0, 0, 0, 1) }
        l = 1 / l
        return CQ(q.x * l, q.y * l, q.z * l, q.w * l)
    }

    /// `qa.slerp(qb, t)` (Quaternion.slerp, r0.180).
    static func slerp(_ qa: CQ, _ qb: CQ, _ t: Double) -> CQ {
        if t == 0 { return qa }
        if t == 1 { return qb }
        let x = qa.x, y = qa.y, z = qa.z, w = qa.w
        var cosHalfTheta = w * qb.w + x * qb.x + y * qb.y + z * qb.z
        var b = qb
        if cosHalfTheta < 0 {
            b = CQ(-qb.x, -qb.y, -qb.z, -qb.w)
            cosHalfTheta = -cosHalfTheta
        }
        if cosHalfTheta >= 1.0 { return qa }
        let sqrSinHalfTheta = 1.0 - cosHalfTheta * cosHalfTheta
        if sqrSinHalfTheta <= Double.ulpOfOne {
            let s = 1 - t
            return normalize(CQ(s * x + t * b.x, s * y + t * b.y, s * z + t * b.z, s * w + t * b.w))
        }
        let sinHalfTheta = sqrSinHalfTheta.squareRoot()
        let halfTheta = atan2(sinHalfTheta, cosHalfTheta)
        let ratioA = sin((1 - t) * halfTheta) / sinHalfTheta
        let ratioB = sin(t * halfTheta) / sinHalfTheta
        return CQ(x * ratioA + b.x * ratioB, y * ratioA + b.y * ratioB, z * ratioA + b.z * ratioB, w * ratioA + b.w * ratioB)
    }

    /// Vector3.applyMatrix4 (with the perspective divide three always does).
    static func applyMatrix4(_ v: CV3, _ e: M4) -> CV3 {
        let w = 1 / (e[3] * v.x + e[7] * v.y + e[11] * v.z + e[15])
        return CV3((e[0] * v.x + e[4] * v.y + e[8] * v.z + e[12]) * w,
                   (e[1] * v.x + e[5] * v.y + e[9] * v.z + e[13]) * w,
                   (e[2] * v.x + e[6] * v.y + e[10] * v.z + e[14]) * w)
    }
    /// Vector3.applyAxisAngle.
    static func applyAxisAngle(_ v: CV3, _ axis: CV3, _ angle: Double) -> CV3 {
        applyQuaternion(v, axisAngle(axis, angle))
    }

    // --- Colour (three/src/math/Color.js, ColorManagement on: hex is sRGB, the working space linear).

    static func srgbToLinear(_ c: Double) -> Double {
        c < 0.04045 ? c * 0.0773993808 : pow(c * 0.9478672986 + 0.0521327014, 2.4)
    }
    /// `new THREE.Color('#RRGGBB')`.
    static func color(_ hex: Int) -> CV3 {
        CV3(srgbToLinear(Double((hex >> 16) & 255) / 255), srgbToLinear(Double((hex >> 8) & 255) / 255), srgbToLinear(Double(hex & 255) / 255))
    }
    /// Color.lerpColors(a, b, alpha).
    static func lerpColors(_ a: CV3, _ b: CV3, _ alpha: Double) -> CV3 {
        CV3(a.x + (b.x - a.x) * alpha, a.y + (b.y - a.y) * alpha, a.z + (b.z - a.z) * alpha)
    }
    /// `c.lerp(to, alpha)`: the same arithmetic, written the way Color.lerp spells it.
    static func lerp(_ c: CV3, _ to: CV3, _ alpha: Double) -> CV3 {
        CV3(c.x + (to.x - c.x) * alpha, c.y + (to.y - c.y) * alpha, c.z + (to.z - c.z) * alpha)
    }
}

/// palette.js, the entries the crash modules read (`color(name)`), as linear working-space colours.
enum CrashPalette {
    static let taxiBody = CM.color(0xF5C130)
    /// palette.js `policeBody`: the fake siren's paint.
    static let policeBody = CM.color(0x0091FF)
    static let taxiTrim = CM.color(0x2B2B30)
    static let taxiHitFlash = CM.color(0xFF3A26)
    static let blastCore = CM.color(0xFFF3C4)
    static let blastGold = CM.color(0xFFA828)
    static let blastFlame = CM.color(0xFF7A1F)
    static let blastEmber = CM.color(0x8C3A12)
    static let blastSmoke = CM.color(0x4B4B55)
    static let blastRing = CM.color(0xFFE9A8)
    static let landRing = CM.color(0xECEAE4)
    static let blastGlow = CM.color(0xFF6A1A)
    static let burnSmoke = CM.color(0x2A2624)
    static let burnSmokeTop = CM.color(0x77726D)
    static let impactBody = CM.color(0xFFD23F)
    static let impactCore = CM.color(0xFFFBEA)
    static let impactRim = CM.color(0x6B2E12)
    static let wreckSmoke = CM.color(0xC9C2BB)
    static let weldFlash = CM.color(0xBCD6FF)
    static let repairDust = CM.color(0xB3ACA4)
    static let damageSmokeLight = CM.color(0xF4F1ED)
    static let damageSmokeDark = CM.color(0xA8A19B)
    static let wreckChar = CM.color(0x3A322C)
    static let lightRed = CM.color(0xE24B3C)
    static let headlight = CM.color(0xFFD98C)
    static let windscreenGlass = CM.color(0xBFE3EE)
    static let glassGlint = CM.color(0xFFFFFF)
    static let white = CV3(1, 1, 1)
}

/// A three.js `Object3D`, as much of one as the crash modules touch: a local transform, a parent,
/// and the two things the wreck writes through a material (`tint`, `opacity`: the renderer
/// contract is in docs/native.md's crash section). Doubles, as three keeps them; a kit node is to be posed from one by
/// the game's kit bridge (not written yet: docs/native.md, the crash section). The transforms compose exactly as `updateMatrixWorld`
/// does: `world = parent.world * compose(position, quaternion, scale)`.
final class CrNode {
    var name: String
    var position = CV3(0, 0, 0)
    var quaternion = CQ(0, 0, 0, 1)
    var scale = CV3(1, 1, 1)
    var visible = true
    /// Multiplies the base colour of every material under this node (wreckage's scorch).
    var tint = CV3(1, 1, 1)
    /// `material.opacity` on a transparent material under this node.
    var opacity = 1.0
    private(set) weak var parent: CrNode?
    private(set) var children: [CrNode] = []

    init(_ name: String = "") { self.name = name }

    @discardableResult func add(_ child: CrNode) -> CrNode {
        child.parent = self
        children.append(child)
        return child
    }
    func setEuler(_ x: Double, _ y: Double, _ z: Double, _ order: String = "XYZ") {
        quaternion = CM.quatFromEuler(x, y, z, order)
    }
    /// `setShown` (geometry/taxi.js): parked at zero scale as well as hidden.
    func setShown(_ on: Bool) {
        scale = CV3(repeating: on ? 1 : 0)
        visible = on
    }
    var matrix: M4 { compose(position, quaternion, scale) }
    /// `matrixWorld` after `updateMatrixWorld(true)`.
    var matrixWorld: M4 {
        if let parent { return multiply(parent.matrixWorld, matrix) }
        return matrix
    }
    /// Object3D.getWorldPosition.
    func getWorldPosition() -> CV3 {
        let e = matrixWorld
        return CV3(e[12], e[13], e[14])
    }
    /// Object3D.localToWorld.
    func localToWorld(_ v: CV3) -> CV3 { CM.applyMatrix4(v, matrixWorld) }
    /// Object3D.traverse: this node, then each child's subtree, in insertion order.
    func traverse(_ visit: (CrNode) -> Void) {
        visit(self)
        for c in children { c.traverse(visit) }
    }
}

/// A web `InstancedMesh` pool as the crash modules fill it: the Float32 buffers three uploads
/// (`instanceMatrix`, `instanceColor`, and the instanced attributes the particle shaders read),
/// which persist between frames as three's do. `set()` hands them to the renderer by name.
final class CrashPool {
    let name: String
    let capacity: Int
    /// `mesh.count`: how many instances three draws. A pool keeps it at capacity and parks a dead
    /// slot at zero scale; the replay tape writes it (game/replay.js `applyTrack`).
    var count: Int
    var matrices: [Float]
    var colors: [Float]?
    /// Further instanced attributes in the order the web adds them (`aAlpha`, then `aFire`).
    var extras: [(name: String, itemSize: Int, array: [Float])] = []

    /// A fresh `InstancedMesh`: identity matrices until something writes them, no `instanceColor`
    /// until the first `setColorAt` (which fills it with white).
    init(_ name: String, _ capacity: Int) {
        self.name = name
        self.capacity = capacity
        count = capacity
        matrices = [Float](repeating: 0, count: capacity * 16)
        for k in 0..<capacity { for d in [0, 5, 10, 15] { matrices[k * 16 + d] = 1 } }
    }
    func addAttribute(_ name: String, _ itemSize: Int) {
        extras.append((name, itemSize, [Float](repeating: 0, count: capacity * itemSize)))
    }
    func setMatrixAt(_ slot: Int, _ m: M4) {
        matrices.withUnsafeMutableBufferPointer { p in
            for k in 0..<16 { p[slot * 16 + k] = Float(m[k]) }
        }
    }
    func setColorAt(_ slot: Int, _ c: CV3) {
        if colors == nil { colors = [Float](repeating: 1, count: capacity * 3) }
        colors![slot * 3] = Float(c.x); colors![slot * 3 + 1] = Float(c.y); colors![slot * 3 + 2] = Float(c.z)
    }
    /// Park every slot at zero scale (`makePool` in game/blast.js, and the `ZERO` matrix elsewhere).
    func zeroAll() { for k in 0..<capacity { setMatrixAt(k, zeroMatrix) } }
    /// The first extra attribute, where there is one: the web's per-instance `aAlpha`.
    var alphas: [Float] {
        get { extras.first?.array ?? [] }
        set { if !extras.isEmpty { extras[0].array = newValue } }
    }
    /// What the renderer takes (Sim/Vehicles.swift).
    func set() -> InstanceSet {
        var s = InstanceSet()
        s.count = count
        s.matrices = matrices
        s.colors = colors ?? []
        s.alphas = extras.first(where: { $0.name == "aAlpha" })?.array ?? []
        return s
    }
}

/// util/carry.js.
let CRASH_CARRY_DRAG = 1.7
let CRASH_CARRY_CAP = 26.0
/// The usable momentum in an impact at `speed` u/s: signless, and saturated at CARRY_CAP.
func crashCarrySpeed(_ speed: Double) -> Double { min(abs(speed), CRASH_CARRY_CAP) }
/// How far something launched at 1 u/s into CARRY_DRAG has travelled by `age` seconds.
func crashCarryTravel(_ age: Double) -> Double { (1 - exp(-CRASH_CARRY_DRAG * age)) / CRASH_CARRY_DRAG }

/// A `Float32Array` read and written as the JS does: a double goes in rounded to a float, and
/// comes back out as the double that float is.
struct CrF32 {
    var a: [Float]
    init(_ n: Int) { a = [Float](repeating: 0, count: n) }
    subscript(i: Int) -> Double {
        get { Double(a[i]) }
        set { a[i] = Float(newValue) }
    }
}

/// three's `Object3D` used as a scratch transform (`dummy`): position, an Euler whose order sticks
/// once set (Euler.set keeps the last order it was given), and a scale.
struct CrDummy {
    var position = CV3(0, 0, 0)
    var quaternion = CQ(0, 0, 0, 1)
    var scale = CV3(1, 1, 1)
    private(set) var order = "XYZ"
    mutating func rotationSet(_ x: Double, _ y: Double, _ z: Double, _ order: String? = nil) {
        if let order { self.order = order }
        quaternion = CM.quatFromEuler(x, y, z, self.order)
    }
    var matrix: M4 { compose(position, quaternion, scale) }
}
