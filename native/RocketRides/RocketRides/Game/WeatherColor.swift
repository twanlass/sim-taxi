import Foundation

// three's `Color` and the three `MathUtils` the weather modules lean on, with three's own
// arithmetic (r0.180: math/Color.js, math/ColorManagement.js, math/MathUtils.js), so the look
// values come out the same to the last few bits. A `WColor` is a colour in three's working space
// (linear sRGB), which is what `new THREE.Color('#RRGGBB')` holds.

/// `MathUtils.lerp(x, y, t)`.
@inline(__always) func wLerp(_ x: Double, _ y: Double, _ t: Double) -> Double { (1 - t) * x + t * y }
/// `MathUtils.clamp(value, min, max)`.
@inline(__always) func wClamp(_ v: Double, _ lo: Double, _ hi: Double) -> Double { max(lo, min(hi, v)) }
/// `MathUtils.smoothstep(x, min, max)`: three's argument order, the value FIRST.
@inline(__always) func wSmoothstep(_ x: Double, _ lo: Double, _ hi: Double) -> Double {
    if x <= lo { return 0 }
    if x >= hi { return 1 }
    let t = (x - lo) / (hi - lo)
    return t * t * (3 - 2 * t)
}
/// GLSL's `smoothstep(a, b, x)` as game/squall.js spells it (`smooth`): edges first, clamped.
@inline(__always) func wSmooth(_ a: Double, _ b: Double, _ x: Double) -> Double {
    let t = min(1, max(0, (x - a) / (b - a)))
    return t * t * (3 - 2 * t)
}
@inline(__always) func wFract(_ v: Double) -> Double { v - v.rounded(.down) }

/// ColorManagement.js `SRGBToLinear` / `LinearToSRGB`.
func wSRGBToLinear(_ c: Double) -> Double { c < 0.04045 ? c * 0.0773993808 : pow(c * 0.9478672986 + 0.0521327014, 2.4) }
func wLinearToSRGB(_ c: Double) -> Double { c < 0.0031308 ? c * 12.92 : 1.055 * pow(c, 0.41666) - 0.055 }

struct WColor: Equatable {
    var r = 0.0, g = 0.0, b = 0.0

    init(_ r: Double, _ g: Double, _ b: Double) { self.r = r; self.g = g; self.b = b }

    /// `new THREE.Color(0xRRGGBB)` / `'#RRGGBB'`: sRGB bytes into the linear working space.
    init(hex: UInt32) {
        r = wSRGBToLinear(Double((hex >> 16) & 255) / 255)
        g = wSRGBToLinear(Double((hex >> 8) & 255) / 255)
        b = wSRGBToLinear(Double(hex & 255) / 255)
    }

    /// `a.lerp(b, alpha)`: note this is `a + (b - a) * alpha`, not `MathUtils.lerp`'s form.
    func lerp(_ c: WColor, _ alpha: Double) -> WColor {
        WColor(r + (c.r - r) * alpha, g + (c.g - g) * alpha, b + (c.b - b) * alpha)
    }
    func multiplyScalar(_ s: Double) -> WColor { WColor(r * s, g * s, b * s) }
    func convertSRGBToLinear() -> WColor { WColor(wSRGBToLinear(r), wSRGBToLinear(g), wSRGBToLinear(b)) }
    func convertLinearToSRGB() -> WColor { WColor(wLinearToSRGB(r), wLinearToSRGB(g), wLinearToSRGB(b)) }

    /// `getHSL` in the working space.
    func getHSL() -> (h: Double, s: Double, l: Double) {
        let mx = max(r, g, b), mn = min(r, g, b)
        var hue = 0.0, saturation = 0.0
        let lightness = (mn + mx) / 2.0
        if mn != mx {
            let delta = mx - mn
            saturation = lightness <= 0.5 ? delta / (mx + mn) : delta / (2 - mx - mn)
            // three's `switch (max)` takes the first matching case: r, then g, then b.
            if mx == r { hue = (g - b) / delta + (g < b ? 6 : 0) }
            else if mx == g { hue = (b - r) / delta + 2 }
            else { hue = (r - g) / delta + 4 }
            hue /= 6
        }
        return (hue, saturation, lightness)
    }

    /// `setHSL(h, s, l)` in the working space.
    static func hsl(_ h0: Double, _ s0: Double, _ l0: Double) -> WColor {
        let h = ((h0.truncatingRemainder(dividingBy: 1)) + 1).truncatingRemainder(dividingBy: 1)
        let s = wClamp(s0, 0, 1), l = wClamp(l0, 0, 1)
        if s == 0 { return WColor(l, l, l) }
        let p = l <= 0.5 ? l * (1 + s) : l + s - (l * s)
        let q = (2 * l) - p
        func hue2rgb(_ p: Double, _ q: Double, _ t0: Double) -> Double {
            var t = t0
            if t < 0 { t += 1 }
            if t > 1 { t -= 1 }
            if t < 1.0 / 6 { return p + (q - p) * 6 * t }
            if t < 1.0 / 2 { return q }
            if t < 2.0 / 3 { return p + (q - p) * 6 * (2.0 / 3 - t) }
            return p
        }
        return WColor(hue2rgb(q, p, h + 1.0 / 3), hue2rgb(q, p, h), hue2rgb(q, p, h - 1.0 / 3))
    }

    var array: [Double] { [r, g, b] }
}

/// The palette entries the weather reads (src/palette.js, by name).
enum WPalette {
    static let rainSkyTop: UInt32 = 0x5B6878
    static let rainSkyBottom: UInt32 = 0x9AA5AF
    static let rainSun: UInt32 = 0xC9CCD2
    static let rainHemiSky: UInt32 = 0x9FB0C4
    static let rainHemiGround: UInt32 = 0x3A3F46
    static let rainStreak: UInt32 = 0xC8D6E6
    static let rainSplash: UInt32 = 0xDCE6F0
    static let rainSheen: UInt32 = 0xB8C6D6
    static let rainReflectSky: UInt32 = 0x2C343E
    static let rainReflectShower: UInt32 = 0x6A7684
    static let sunShaft: UInt32 = 0xFFE0A6
    static let lightningBolt: UInt32 = 0xE4E2FF
    static let snowSkyTop: UInt32 = 0x8E9BAA
    static let snowSkyBottom: UInt32 = 0xC9D1D9
    static let snowSun: UInt32 = 0xE4E8EE
    static let snowHemiSky: UInt32 = 0xB9C6D4
    static let snowHemiGround: UInt32 = 0x9AA3AD
    static let snowCover: UInt32 = 0xE2E8EE
    static let snowFlake: UInt32 = 0xF2F5F8
    static let plowSpray: UInt32 = 0xA9B8CB
    static let lampPool: UInt32 = 0xFFB85C
}
