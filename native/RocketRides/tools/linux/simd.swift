import Foundation
public typealias simd_float2 = SIMD2<Float>
public typealias simd_float3 = SIMD3<Float>
public typealias simd_float4 = SIMD4<Float>
public func simd_dot<T: FloatingPoint>(_ a: SIMD3<T>, _ b: SIMD3<T>) -> T { a.x*b.x + a.y*b.y + a.z*b.z }
public func simd_dot(_ a: SIMD2<Float>, _ b: SIMD2<Float>) -> Float { a.x*b.x + a.y*b.y }
public func simd_dot(_ a: SIMD4<Float>, _ b: SIMD4<Float>) -> Float { a.x*b.x + a.y*b.y + a.z*b.z + a.w*b.w }
public func simd_cross<T: FloatingPoint>(_ a: SIMD3<T>, _ b: SIMD3<T>) -> SIMD3<T> { SIMD3<T>(a.y*b.z-a.z*b.y, a.z*b.x-a.x*b.z, a.x*b.y-a.y*b.x) }
public func simd_length<T: FloatingPoint>(_ a: SIMD3<T>) -> T { simd_dot(a,a).squareRoot() }
public func simd_normalize<T: FloatingPoint>(_ a: SIMD3<T>) -> SIMD3<T> { let l = simd_length(a); return SIMD3<T>(a.x/l, a.y/l, a.z/l) }
public struct simd_float4x4: Sendable, Equatable {
  public var columns: (SIMD4<Float>, SIMD4<Float>, SIMD4<Float>, SIMD4<Float>)
  public init(columns: (SIMD4<Float>, SIMD4<Float>, SIMD4<Float>, SIMD4<Float>)) { self.columns = columns }
  public init(_ a: SIMD4<Float>, _ b: SIMD4<Float>, _ c: SIMD4<Float>, _ d: SIMD4<Float>) { columns = (a,b,c,d) }
  public init(rows r: [SIMD4<Float>]) { columns = (SIMD4(r[0].x,r[1].x,r[2].x,r[3].x),SIMD4(r[0].y,r[1].y,r[2].y,r[3].y),SIMD4(r[0].z,r[1].z,r[2].z,r[3].z),SIMD4(r[0].w,r[1].w,r[2].w,r[3].w)) }
  public init(diagonal d: SIMD4<Float>) { columns = (SIMD4(d.x,0,0,0),SIMD4(0,d.y,0,0),SIMD4(0,0,d.z,0),SIMD4(0,0,0,d.w)) }
  public init() { self.init(diagonal: .zero) }
  public init(_ s: Float) { self.init(diagonal: SIMD4(repeating: s)) }
  public static func == (a: Self, b: Self) -> Bool { a.columns == b.columns }
  public static func * (m: Self, v: SIMD4<Float>) -> SIMD4<Float> { m.columns.0*v.x + m.columns.1*v.y + m.columns.2*v.z + m.columns.3*v.w }
  public static func * (a: Self, b: Self) -> Self { Self(a*b.columns.0, a*b.columns.1, a*b.columns.2, a*b.columns.3) }
  public subscript(i: Int) -> SIMD4<Float> { get { [columns.0,columns.1,columns.2,columns.3][i] } set { switch i { case 0: columns.0=newValue; case 1: columns.1=newValue; case 2: columns.2=newValue; default: columns.3=newValue } } }
}
public typealias float4x4 = simd_float4x4

// MARK: quaternions (Render/Kit.swift and the pose code)

public let matrix_identity_float4x4 = simd_float4x4(1)

public struct simd_quatf: Equatable {
    /// (x, y, z, w), as Apple's.
    public var vector: SIMD4<Float>
    public init(vector: SIMD4<Float>) { self.vector = vector }
    public init(ix: Float, iy: Float, iz: Float, r: Float) { vector = SIMD4(ix, iy, iz, r) }
    public init(angle: Float, axis: SIMD3<Float>) { vector = SIMD4(axis * sinf(angle / 2), cosf(angle / 2)) }
    public init(real: Float, imag: SIMD3<Float>) { vector = SIMD4(imag, real) }
    public var real: Float { vector.w }
    public var imag: SIMD3<Float> { SIMD3(vector.x, vector.y, vector.z) }
    public var inverse: simd_quatf {
        let n = (vector * vector).sum()
        return simd_quatf(vector: SIMD4(-vector.x, -vector.y, -vector.z, vector.w) / n)
    }
    public var normalized: simd_quatf { simd_quatf(vector: vector / (vector * vector).sum().squareRoot()) }
    public func act(_ v: SIMD3<Float>) -> SIMD3<Float> {
        let t = 2 * simd_cross(imag, v)
        return v + real * t + simd_cross(imag, t)
    }
    public static func * (a: simd_quatf, b: simd_quatf) -> simd_quatf {
        simd_quatf(real: a.real * b.real - simd_dot(a.imag, b.imag),
                   imag: a.real * b.imag + b.real * a.imag + simd_cross(a.imag, b.imag))
    }
}
public struct simd_quatd: Equatable {
    public var vector: SIMD4<Double>
    public init(ix: Double, iy: Double, iz: Double, r: Double) { vector = SIMD4(ix, iy, iz, r) }
    public func act(_ v: SIMD3<Double>) -> SIMD3<Double> {
        let u = SIMD3(vector.x, vector.y, vector.z), t = 2 * simd_cross(u, v)
        return v + vector.w * t + simd_cross(u, t)
    }
}
extension simd_float4x4 {
    public init(_ q: simd_quatf) {
        self.init(columns: (SIMD4(q.act(SIMD3(1, 0, 0)), 0), SIMD4(q.act(SIMD3(0, 1, 0)), 0),
                            SIMD4(q.act(SIMD3(0, 0, 1)), 0), SIMD4(0, 0, 0, 1)))
    }
}
public func simd_length_squared<T: FloatingPoint>(_ a: SIMD3<T>) -> T { simd_dot(a, a) }
public func simd_max(_ a: SIMD3<Double>, _ b: SIMD3<Double>) -> SIMD3<Double> { SIMD3(max(a.x, b.x), max(a.y, b.y), max(a.z, b.z)) }
public func simd_max(_ a: SIMD3<Float>, _ b: SIMD3<Float>) -> SIMD3<Float> { SIMD3(max(a.x, b.x), max(a.y, b.y), max(a.z, b.z)) }

// MARK: doubles

public struct simd_double4x4: Sendable, Equatable {
  public var columns: (SIMD4<Double>, SIMD4<Double>, SIMD4<Double>, SIMD4<Double>)
  public init(columns: (SIMD4<Double>, SIMD4<Double>, SIMD4<Double>, SIMD4<Double>)) { self.columns = columns }
  public init(_ a: SIMD4<Double>, _ b: SIMD4<Double>, _ c: SIMD4<Double>, _ d: SIMD4<Double>) { columns = (a,b,c,d) }
  public init(rows r: [SIMD4<Double>]) { columns = (SIMD4(r[0].x,r[1].x,r[2].x,r[3].x),SIMD4(r[0].y,r[1].y,r[2].y,r[3].y),SIMD4(r[0].z,r[1].z,r[2].z,r[3].z),SIMD4(r[0].w,r[1].w,r[2].w,r[3].w)) }
  public init(diagonal d: SIMD4<Double>) { columns = (SIMD4(d.x,0,0,0),SIMD4(0,d.y,0,0),SIMD4(0,0,d.z,0),SIMD4(0,0,0,d.w)) }
  public init() { self.init(diagonal: .zero) }
  public init(_ s: Double) { self.init(diagonal: SIMD4(repeating: s)) }
  public static func == (a: Self, b: Self) -> Bool { a.columns == b.columns }
  public static func * (m: Self, v: SIMD4<Double>) -> SIMD4<Double> { m.columns.0*v.x + m.columns.1*v.y + m.columns.2*v.z + m.columns.3*v.w }
  public static func * (a: Self, b: Self) -> Self { Self(a*b.columns.0, a*b.columns.1, a*b.columns.2, a*b.columns.3) }
  public subscript(i: Int) -> SIMD4<Double> { get { [columns.0,columns.1,columns.2,columns.3][i] } set { switch i { case 0: columns.0=newValue; case 1: columns.1=newValue; case 2: columns.2=newValue; default: columns.3=newValue } } }
}
public typealias double4x4 = simd_double4x4
public let matrix_identity_double4x4 = simd_double4x4(1)
public func simd_dot(_ a: SIMD4<Double>, _ b: SIMD4<Double>) -> Double { (a * b).sum() }
public struct simd_double3x3: Sendable {
    public var columns: (SIMD3<Double>, SIMD3<Double>, SIMD3<Double>)
    public init(_ a: SIMD3<Double>, _ b: SIMD3<Double>, _ c: SIMD3<Double>) { columns = (a, b, c) }
    public init(columns: (SIMD3<Double>, SIMD3<Double>, SIMD3<Double>)) { self.columns = columns }
    public static func * (m: Self, v: SIMD3<Double>) -> SIMD3<Double> { m.columns.0 * v.x + m.columns.1 * v.y + m.columns.2 * v.z }
}
extension simd_double4x4 {
    /// Gauss-Jordan with pivoting.
    public var inverse: simd_double4x4 {
        var m = (0..<4).map { r in (0..<4).map { self[$0][r] } + (0..<4).map { $0 == r ? 1.0 : 0.0 } }
        for c in 0..<4 {
            m.swapAt(c, (c..<4).max { abs(m[$0][c]) < abs(m[$1][c]) }!)
            let p = m[c][c]
            for k in 0..<8 { m[c][k] /= p }
            for r in 0..<4 where r != c { let f = m[r][c]; for k in 0..<8 { m[r][k] -= f * m[c][k] } }
        }
        var out = simd_double4x4()
        for c in 0..<4 { out[c] = SIMD4(m[0][4 + c], m[1][4 + c], m[2][4 + c], m[3][4 + c]) }
        return out
    }
}
extension simd_double3x3 {
  /// The adjugate over the determinant.
  public var inverse: simd_double3x3 {
    let (a, b, c) = columns
    let r0 = simd_cross(b, c), r1 = simd_cross(c, a), r2 = simd_cross(a, b)
    let d = (a * r0).sum()
    return simd_double3x3(columns: (SIMD3(r0.x, r1.x, r2.x) / d, SIMD3(r0.y, r1.y, r2.y) / d, SIMD3(r0.z, r1.z, r2.z) / d))
  }
  public var transpose: simd_double3x3 {
    let (a, b, c) = columns
    return simd_double3x3(columns: (SIMD3(a.x, b.x, c.x), SIMD3(a.y, b.y, c.y), SIMD3(a.z, b.z, c.z)))
  }
}
