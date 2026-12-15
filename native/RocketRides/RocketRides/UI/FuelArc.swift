// src/game/fuelarc.js: the fuel gauge's arc round the Loco pedal, in the pedal art's 150-unit
// space (the svg's viewBox is "-80 -80 310 310" laid over a `--gas-d` square). Foundation only.
// The classic arc and gap (`useClassicArc`, `useClassicGap`) are dead on the default path.
import Foundation

enum FuelArc {
    static let CAP = (x: 75.0, y: 75.0, r: 69.0)
    static let OUTLINE_OUT = CAP.r + 4
    static let GAP = 16.0
    static let RIM = 2.0
    static let BASE_R = OUTLINE_OUT + GAP + RIM
    static let W_EMPTY = 16.0
    static let W_FULL = 16.0
    static let SWEEP_DEG = 140.0
    static let END_Y = CAP.y - BASE_R * sin((180 - SWEEP_DEG) / 2 * Double.pi / 180)
    static let GLINT_INSET = 2.5

    struct CurvePoint {
        var x: Double
        var y: Double
        var nx: Double
        var ny: Double
        var t: Double
    }

    static let CURVE: [CurvePoint] = {
        let R = BASE_R
        let drop = asin((END_Y - CAP.y) / R)
        let a0 = Double.pi - drop, a1 = 2 * Double.pi + drop
        let n = 128
        var pts: [CurvePoint] = []
        for i in 0...n {
            let a = a0 + (a1 - a0) * Double(i) / Double(n)
            pts.append(CurvePoint(x: CAP.x + R * cos(a), y: CAP.y + R * sin(a), nx: cos(a), ny: sin(a), t: 0))
        }
        var acc = 0.0
        for i in 1..<pts.count {
            acc += hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y)
            pts[i].t = acc
        }
        for i in pts.indices { pts[i].t /= acc }
        return pts
    }()

    static func widthAt(_ t: Double) -> Double { W_EMPTY + (W_FULL - W_EMPTY) * t }

    static func pointAt(_ tIn: Double) -> (x: Double, y: Double, nx: Double, ny: Double) {
        let t = min(1, max(0, tIn))
        var i = 1
        while i < CURVE.count - 1 && CURVE[i].t < t { i += 1 }
        let a = CURVE[i - 1], b = CURVE[i]
        let span = b.t - a.t
        let u = (t - a.t) / (span == 0 ? 1 : span)
        let nx = a.nx + (b.nx - a.nx) * u, ny = a.ny + (b.ny - a.ny) * u, nl = hypot(nx, ny)
        return (a.x + (b.x - a.x) * u, a.y + (b.y - a.y) * u, nx / nl, ny / nl)
    }

    /// The band from `t0` to `t1` as its outer edge, the inner edge walked back, and the two round
    /// caps' radii: fuelarc.js `bandPath` builds an svg path string from the same points.
    static func bandOutline(_ t0: Double, _ t1: Double, pad: Double = 0) -> (outer: [(Double, Double)], inner: [(Double, Double)], r0: Double, r1: Double)? {
        if t1 - t0 < 1e-4 { return nil }
        var inner: [(Double, Double)] = [], outer: [(Double, Double)] = []
        func push(_ t: Double) {
            let p = pointAt(t), w = widthAt(t)
            inner.append((p.x - p.nx * pad, p.y - p.ny * pad))
            outer.append((p.x + p.nx * (w + pad), p.y + p.ny * (w + pad)))
        }
        push(t0)
        for c in CURVE where c.t > t0 && c.t < t1 { push(c.t) }
        push(t1)
        return (outer, inner, widthAt(t0) / 2 + pad, widthAt(t1) / 2 + pad)
    }

    static func frontAt(_ t: Double) -> (x: Double, y: Double, w: Double) {
        let p = pointAt(t), h = widthAt(t) / 2
        return (p.x + p.nx * h, p.y + p.ny * h, widthAt(t))
    }

    static func glintAt(_ t: Double) -> (x1: Double, y1: Double, x2: Double, y2: Double) {
        let p = pointAt(t), w = widthAt(t)
        return (p.x + p.nx * GLINT_INSET, p.y + p.ny * GLINT_INSET, p.x + p.nx * (w - GLINT_INSET), p.y + p.ny * (w - GLINT_INSET))
    }

    static func flameRadius() -> Double { BASE_R + widthAt(0.5) / 2 }
    static func flameAngle(_ t: Double) -> Double {
        let p = pointAt(t)
        return atan2(p.ny, p.nx) * 180 / Double.pi
    }
}
