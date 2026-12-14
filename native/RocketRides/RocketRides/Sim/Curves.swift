import Foundation

// city/curves.js: planar curves, arc-length parameterised. Read from Data/sim.json with the
// parameters tools/simstate.mjs wrote (a line as its start, unit direction and length, so the
// numbers are the JS ones exactly rather than re-derived).

private let EPS = 1e-9

func rightNormal(_ fx: Double, _ fz: Double) -> XZ { XZ(x: -fz, z: fx) }
func bearingOf(_ fx: Double, _ fz: Double) -> Double { atan2(fz, fx) }
/// `%` in JS: the sign follows the dividend, as `fmod` does.
func jsMod(_ a: Double, _ b: Double) -> Double { fmod(a, b) }
func wrapAngle(_ a: Double) -> Double {
    let w = jsMod(jsMod(a + .pi, .pi * 2) + .pi * 2, .pi * 2) - .pi
    return w == -.pi ? .pi : w
}
func dist(_ a: XZ, _ b: XZ) -> Double { hypot(b.x - a.x, b.z - a.z) }

enum Curve {
    case line(p0: XZ, u: XZ, length: Double)
    case arc(centre: XZ, radius: Double, startAngle: Double, sweep: Double)
    case bezier(Polyline)
    case cubic(Polyline)

    /// A sampled curve's cumulative-length table and its control points (`bezierCurve`, `cubicCurve`).
    final class Polyline {
        let p: [XZ]
        let cum: [Double]
        let samples: Int
        let length: Double
        init(p: [XZ], samples: Int) {
            self.p = p; self.samples = samples
            var pts: [XZ] = []; var cum: [Double] = [0]
            for n in 0...samples {
                let pt = Polyline.eval(p, Double(n) / Double(samples))
                pts.append(pt)
                if n > 0 { cum.append(cum[n - 1] + dist(pts[n - 1], pt)) }
            }
            self.cum = cum; self.length = cum[samples]
        }
        static func eval(_ p: [XZ], _ t: Double) -> XZ {
            let mt = 1 - t
            if p.count == 3 {
                return XZ(x: mt * mt * p[0].x + 2 * mt * t * p[1].x + t * t * p[2].x,
                          z: mt * mt * p[0].z + 2 * mt * t * p[1].z + t * t * p[2].z)
            }
            let a = mt * mt * mt, b = 3 * mt * mt * t, c = 3 * mt * t * t, d = t * t * t
            return XZ(x: a * p[0].x + b * p[1].x + c * p[2].x + d * p[3].x, z: a * p[0].z + b * p[1].z + c * p[2].z + d * p[3].z)
        }
        func paramAt(_ s: Double) -> Double {
            if length < EPS { return 0 }
            let target = min(max(s, 0), length)
            var lo = 0, hi = samples
            while hi - lo > 1 {
                let mid = (lo + hi) >> 1
                if cum[mid] <= target { lo = mid } else { hi = mid }
            }
            let span = cum[hi] - cum[lo]
            let frac = span > EPS ? (target - cum[lo]) / span : 0
            return (Double(lo) + frac) / Double(samples)
        }
        func tangent(_ t: Double) -> XZ {
            let mt = 1 - t
            var dx: Double, dz: Double
            if p.count == 3 {
                dx = 2 * (1 - t) * (p[1].x - p[0].x) + 2 * t * (p[2].x - p[1].x)
                dz = 2 * (1 - t) * (p[1].z - p[0].z) + 2 * t * (p[2].z - p[1].z)
            } else {
                dx = 3 * mt * mt * (p[1].x - p[0].x) + 6 * mt * t * (p[2].x - p[1].x) + 3 * t * t * (p[3].x - p[2].x)
                dz = 3 * mt * mt * (p[1].z - p[0].z) + 6 * mt * t * (p[2].z - p[1].z) + 3 * t * t * (p[3].z - p[2].z)
            }
            let len = hypot(dx, dz)
            return len > EPS ? XZ(x: dx / len, z: dz / len) : XZ(x: 1, z: 0)
        }
    }

    var length: Double {
        switch self {
        case .line(_, _, let l): return l
        case .arc(_, let r, _, let sweep): return abs(sweep) * r
        case .bezier(let p), .cubic(let p): return p.length
        }
    }
    func at(_ s: Double) -> XZ {
        switch self {
        case .line(let p0, let u, _): return XZ(x: p0.x + u.x * s, z: p0.z + u.z * s)
        case .arc(let c, let r, let a0, let sweep):
            let len = abs(sweep) * r
            let a = a0 + (len > EPS ? (s / len) * sweep : 0)
            return XZ(x: c.x + cos(a) * r, z: c.z + sin(a) * r)
        case .bezier(let p), .cubic(let p): return Polyline.eval(p.p, p.paramAt(s))
        }
    }
    func tangentAt(_ s: Double) -> XZ {
        switch self {
        case .line(_, let u, _): return u
        case .arc(_, let r, let a0, let sweep):
            let len = abs(sweep) * r
            let a = a0 + (len > EPS ? (s / len) * sweep : 0)
            let sign: Double = sweep > 0 ? 1 : sweep < 0 ? -1 : 1
            return XZ(x: -sin(a) * sign, z: cos(a) * sign)
        case .bezier(let p), .cubic(let p): return p.tangent(p.paramAt(s))
        }
    }
    var kind: String {
        switch self { case .line: return "line"; case .arc: return "arc"; case .bezier: return "bezier"; case .cubic: return "cubic" }
    }
}
