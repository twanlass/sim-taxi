import Foundation

// `Math.sin`, `Math.cos`, `Math.atan2` and `Math.hypot` as V8 computes them, bit for bit.
//
// Free driving is one long knife edge: a body sliding along a wall sits at exactly `bodyR` from it
// and asks `d >= R` every frame. V8's trig is fdlibm's (src/base/ieee754.cc); Apple's libm is not,
// and answers differently in the last bit for 4% of sines, 5% of cosines and 18% of arctangents
// (200,000 random arguments against node 25: 7,598, 9,377 and 36,200 differ; `pow` and `sqrt` never
// do). One bit there is the body touching the wall on one side of the port and not on the other,
// which ends a drift on one side and not the other (measured: the `drift` script parted on frame
// 202). So the game layer's steering maths calls these, and the traces hold to the last bit that
// matters. fdlibm's own names and constants throughout.

@inline(__always) private func hi(_ x: Double) -> Int32 { Int32(truncatingIfNeeded: x.bitPattern >> 32) }
@inline(__always) private func lo(_ x: Double) -> UInt32 { UInt32(truncatingIfNeeded: x.bitPattern) }
/// a * b + c in one rounding. Where fdlibm's C has a product feeding a sum inside one expression,
/// clang fuses it on arm64 (`-ffp-contract=on`), and that is the build of V8 the traces are run
/// against (node on Apple silicon): written out here by clang's own rule, left operand first.
@inline(__always) private func fma(_ a: Double, _ b: Double, _ c: Double) -> Double { c.addingProduct(a, b) }

/// `Math.hypot` of two: each term over the largest, squared and summed with Kahan's compensation,
/// the root scaled back (V8's builtins/math.tq). Not libm's `hypot`: 2e6 random pairs against node,
/// 0 differ from this and 815,981 from sqrt(a² + b²).
func jsHypot(_ a: Double, _ b: Double) -> Double {
    let a = abs(a), b = abs(b)
    if a.isInfinite || b.isInfinite { return .infinity }
    if a.isNaN || b.isNaN { return .nan }
    let m = max(a, b)
    if m == 0 { return 0 }
    var sum = 0.0, compensation = 0.0
    for v in [a, b] {
        let n = v / m
        let summand = n * n - compensation
        let preliminary = sum + summand
        compensation = (preliminary - sum) - summand
        sum = preliminary
    }
    return sum.squareRoot() * m
}

// __kernel_sin: sin on [-pi/4, pi/4], `y` the tail of x.
private func kernelSin(_ x: Double, _ y: Double, _ iy: Int) -> Double {
    let S1 = -1.66666666666666324348e-01, S2 = 8.33333333332248946124e-03, S3 = -1.98412698298579493134e-04
    let S4 = 2.75573137070700676789e-06, S5 = -2.50507602534068634195e-08, S6 = 1.58969099521155010221e-10
    let ix = hi(x) & 0x7fffffff
    if ix < 0x3e400000 { if Int(x) == 0 { return x } }
    let z = x * x
    let v = z * x
    let r = fma(z, fma(z, fma(z, fma(z, S6, S5), S4), S3), S2)
    if iy == 0 { return fma(v, fma(z, r, S1), x) }
    return x - fma(-v, S1, fma(z, fma(0.5, y, -(v * r)), -y))
}

// __kernel_cos.
private func kernelCos(_ x: Double, _ y: Double) -> Double {
    let C1 = 4.16666666666666019037e-02, C2 = -1.38888888888741095749e-03, C3 = 2.48015872894767294178e-05
    let C4 = -2.75573143513906633035e-07, C5 = 2.08757232129817482790e-09, C6 = -1.13596475577881948265e-11
    let ix = hi(x) & 0x7fffffff
    if ix < 0x3e400000 { if Int(x) == 0 { return 1 } }
    let z = x * x
    let r = z * fma(z, fma(z, fma(z, fma(z, fma(z, C6, C5), C4), C3), C2), C1)
    if ix < 0x3FD33333 { return 1 - fma(0.5, z, -fma(z, r, -(x * y))) }
    let qx: Double = ix > 0x3fe90000 ? 0.28125 : Double(bitPattern: UInt64(UInt32(bitPattern: ix - 0x00200000)) << 32)
    let hz = fma(0.5, z, -qx)
    let a = 1 - qx
    return a - (hz - fma(z, r, -(x * y)))
}

// __ieee754_rem_pio2, for |x| up to 2^19 * pi/2 (nil past that: the caller falls back to libm).
private func remPio2(_ x: Double) -> (n: Int, y0: Double, y1: Double)? {
    let invpio2 = 6.36619772367581382433e-01
    let pio2_1 = 1.57079632673412561417e+00, pio2_1t = 6.07710050650619224932e-11
    let pio2_2 = 6.07710050630396597660e-11, pio2_2t = 2.02226624879595063154e-21
    let pio2_3 = 2.02226624871116645580e-21, pio2_3t = 8.47842766036889956997e-32
    let hx = hi(x)
    let ix = hx & 0x7fffffff
    if ix <= 0x3fe921fb { return (0, x, 0) }
    if ix < 0x4002d97c {
        if hx > 0 {
            var z = x - pio2_1
            if ix != 0x3ff921fb {
                let y0 = z - pio2_1t
                return (1, y0, (z - y0) - pio2_1t)
            }
            z -= pio2_2
            let y0 = z - pio2_2t
            return (1, y0, (z - y0) - pio2_2t)
        }
        var z = x + pio2_1
        if ix != 0x3ff921fb {
            let y0 = z + pio2_1t
            return (-1, y0, (z - y0) + pio2_1t)
        }
        z += pio2_2
        let y0 = z + pio2_2t
        return (-1, y0, (z - y0) + pio2_2t)
    }
    if ix > 0x413921fb { return nil }
    var t = abs(x)
    let n = Int(fma(t, invpio2, 0.5))
    let fn = Double(n)
    var r = fma(-fn, pio2_1, t)
    var w = fn * pio2_1t
    var y0: Double
    // npio2_hw[n - 1]: the high word of n * pi/2.
    if n < 32 && ix != hi(fn * 1.57079632679489655800e+00) {
        y0 = r - w
    } else {
        let j = ix >> 20
        y0 = r - w
        var i = j - ((hi(y0) >> 20) & 0x7ff)
        if i > 16 {
            t = r
            w = fn * pio2_2
            r = t - w
            w = fma(fn, pio2_2t, -((t - r) - w))
            y0 = r - w
            i = j - ((hi(y0) >> 20) & 0x7ff)
            if i > 49 {
                t = r
                w = fn * pio2_3
                r = t - w
                w = fma(fn, pio2_3t, -((t - r) - w))
                y0 = r - w
            }
        }
    }
    let y1 = (r - y0) - w
    if hx < 0 { return (-n, -y0, -y1) }
    return (n, y0, y1)
}

/// `Math.sin`.
func jsSin(_ x: Double) -> Double {
    let ix = hi(x) & 0x7fffffff
    if ix <= 0x3fe921fb { return kernelSin(x, 0, 0) }
    if ix >= 0x7ff00000 { return x - x }
    guard let q = remPio2(x) else { return sin(x) }
    switch q.n & 3 {
    case 0: return kernelSin(q.y0, q.y1, 1)
    case 1: return kernelCos(q.y0, q.y1)
    case 2: return -kernelSin(q.y0, q.y1, 1)
    default: return -kernelCos(q.y0, q.y1)
    }
}

/// `Math.cos`.
func jsCos(_ x: Double) -> Double {
    let ix = hi(x) & 0x7fffffff
    if ix <= 0x3fe921fb { return kernelCos(x, 0) }
    if ix >= 0x7ff00000 { return x - x }
    guard let q = remPio2(x) else { return cos(x) }
    switch q.n & 3 {
    case 0: return kernelCos(q.y0, q.y1)
    case 1: return -kernelSin(q.y0, q.y1, 1)
    case 2: return -kernelCos(q.y0, q.y1)
    default: return kernelSin(q.y0, q.y1, 1)
    }
}

private let atanhi = [4.63647609000806093515e-01, 7.85398163397448278999e-01, 9.82793723247329054082e-01, 1.57079632679489655800e+00]
private let atanlo = [2.26987774529616870924e-17, 3.06161699786838301793e-17, 1.39033110312309984516e-17, 6.12323399573676603587e-17]
private let aT = [
    3.33333333333329318027e-01, -1.99999999998764832476e-01, 1.42857142725034663711e-01, -1.11111104054623557880e-01,
    9.09088713343650656196e-02, -7.69187620504482999495e-02, 6.66107313738753120669e-02, -5.83357013379057348645e-02,
    4.97687799461593236017e-02, -3.65315727442169155270e-02, 1.62858201153657823623e-02,
]

/// `Math.atan`.
func jsAtan(_ xIn: Double) -> Double {
    var x = xIn
    let hx = hi(x)
    let ix = hx & 0x7fffffff
    var id: Int
    if ix >= 0x44100000 {
        if x.isNaN { return x + x }
        return hx > 0 ? atanhi[3] + atanlo[3] : -atanhi[3] - atanlo[3]
    }
    if ix < 0x3fdc0000 {
        if ix < 0x3e200000 { return x }
        id = -1
    } else {
        x = abs(x)
        if ix < 0x3ff30000 {
            if ix < 0x3fe60000 { id = 0; x = (2.0 * x - 1) / (2.0 + x) }
            else { id = 1; x = (x - 1) / (x + 1) }
        } else {
            if ix < 0x40038000 { id = 2; x = (x - 1.5) / fma(1.5, x, 1) }
            else { id = 3; x = -1.0 / x }
        }
    }
    let z = x * x
    let w = z * z
    let s1 = z * fma(w, fma(w, fma(w, fma(w, fma(w, aT[10], aT[8]), aT[6]), aT[4]), aT[2]), aT[0])
    let s2 = w * fma(w, fma(w, fma(w, fma(w, aT[9], aT[7]), aT[5]), aT[3]), aT[1])
    if id < 0 { return fma(-x, s1 + s2, x) }
    let r = atanhi[id] - (fma(x, s1 + s2, -atanlo[id]) - x)
    return hx < 0 ? -r : r
}

/// `Math.atan2`.
func jsAtan2(_ y: Double, _ x: Double) -> Double {
    let tiny = 1.0e-300
    let pi_o_4 = 7.8539816339744827900E-01, pi_o_2 = 1.5707963267948965580E+00
    let pi = 3.1415926535897931160E+00, pi_lo = 1.2246467991473531772E-16
    if x.isNaN || y.isNaN { return x + y }
    let hx = hi(x), lx = lo(x)
    let ix = hx & 0x7fffffff
    let hy = hi(y), ly = lo(y)
    let iy = hy & 0x7fffffff
    if hx == 0x3ff00000 && lx == 0 { return jsAtan(y) }
    var m = Int((hy >> 31) & 1) | Int((hx >> 30) & 2)
    if iy == 0 && ly == 0 {
        switch m {
        case 0, 1: return y
        case 2: return pi + tiny
        default: return -pi - tiny
        }
    }
    if ix == 0 && lx == 0 { return hy < 0 ? -pi_o_2 - tiny : pi_o_2 + tiny }
    if ix == 0x7ff00000 {
        if iy == 0x7ff00000 {
            switch m {
            case 0: return pi_o_4 + tiny
            case 1: return -pi_o_4 - tiny
            case 2: return 3.0 * pi_o_4 + tiny
            default: return -3.0 * pi_o_4 - tiny
            }
        }
        switch m {
        case 0: return 0
        case 1: return -0.0
        case 2: return pi + tiny
        default: return -pi - tiny
        }
    }
    if iy == 0x7ff00000 { return hy < 0 ? -pi_o_2 - tiny : pi_o_2 + tiny }
    let k = (iy - ix) >> 20
    var z: Double
    if k > 60 {
        z = pi_o_2 + 0.5 * pi_lo
        m &= 1
    } else if hx < 0 && k < -60 {
        z = 0
    } else {
        z = jsAtan(abs(y / x))
    }
    switch m {
    case 0: return z
    case 1: return -z
    case 2: return pi - (z - pi_lo)
    default: return (z - pi_lo) - pi
    }
}

/// util/geo.js `hash01` (here rather than in Signs.swift, so the trace tools building GraveWall.swift have it).
func hash01(_ x: Double, _ z: Double) -> Double {
    let s = sin(x * 12.9898 + z * 78.233) * 43758.5453
    return s - s.rounded(.down)
}

/// `roundRectDist` (city/pond.js): signed distance to a rounded rectangle of half-extents (hx, hz)
/// and corner radius rc, about the origin. Here rather than beside `pondDist` so the rink's trace
/// (tools/peopletrace), which has no TaxiFx, can build.
func roundRectDist(_ dx: Double, _ dz: Double, _ hx: Double, _ hz: Double, _ rc: Double) -> Double {
    let qx = abs(dx) - hx + rc
    let qz = abs(dz) - hz + rc
    return hypot(max(qx, 0), max(qz, 0)) + min(max(qx, qz), 0) - rc
}

/// game/bighits.js `hitForce`: how hard a hit at `v` u/s is, 0.35 at a crawl, 1 at the gas top, 1.25 at the
/// Loco top. The app has the big hits only; the web's old ones are behind `?bighits=classic`.
func hitForce(_ v: Double) -> Double { min(1.25, max(0.35, abs(v) / 16)) }
