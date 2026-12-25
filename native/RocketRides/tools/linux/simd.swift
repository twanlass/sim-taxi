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
