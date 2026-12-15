import Foundation
import simd

// game/daylight.js: the hour of the day into lighting. Same keyframes, same names, same order.
//
// On the default path the cycle is OFF (`daylight.setCycling(false)`, main.js L846): the hour is
// parked at 16.4 and what moves the light is the weather's *grade*, a function run over the
// keyframe before anything reads it (`setGrade`, called once a frame through `apply()` from
// `applyWeather`). The cycle itself is ported all the same (`update`), since it is a dozen lines.
//
// Where the web writes into three objects (the sun, the hemisphere, the sky dome's uniforms, the
// fog, the fog bank, the clouds, the paint's sky), this writes one `DaylightOut`. The helpers of
// other files that `apply` calls are here too, each under its source's name: `hazeColor` and
// `hazeRange` (game/scene.js), `cloudTint` (game/clouds.js), `setEdgeFogSky`/`setEdgeFogSun`
// (game/edgefog.js), `setGlossSky` (util/geo.js).

private let SUN_RADIUS = MAX_SPAN * 1.2
let DAY_SECONDS = 180.0

private struct DayKey {
    let hour: Double; let top, bottom, sun: UInt32; let power, fill: Double; let sky, ground: UInt32
}
// daylight.js L19-40. 16.4 is the parked look: the sky the game ships with.
private let KEYS: [DayKey] = [
    DayKey(hour: 0, top: 0x0A1320, bottom: 0x16202E, sun: 0x2A3550, power: 0.00, fill: 0.34, sky: 0x33506E, ground: 0x141C26),
    DayKey(hour: 5, top: 0x16273F, bottom: 0x33354C, sun: 0x5A4C6E, power: 0.10, fill: 0.42, sky: 0x4A5A78, ground: 0x1E222C),
    DayKey(hour: 6.5, top: 0x3E6EA0, bottom: 0xF0B080, sun: 0xFFB05A, power: 2.10, fill: 0.95, sky: 0xE8BFA0, ground: 0x5E5245),
    DayKey(hour: 9, top: 0x65A0CE, bottom: 0xCFE0EA, sun: 0xFFF0D2, power: 3.60, fill: 1.40, sky: 0xDCEAF4, ground: 0x7A7A6E),
    DayKey(hour: 13, top: 0x6FA9D4, bottom: 0xCDE3EE, sun: 0xFFF4DE, power: 3.85, fill: 1.55, sky: 0xD6E8F4, ground: 0x84847A),
    DayKey(hour: 16.4, top: 0x8CC4E8, bottom: 0xDCEDF7, sun: 0xCFBD8C, power: 3.55, fill: 1.20, sky: 0xF0C79B, ground: 0x6B5A48),
    DayKey(hour: 18.6, top: 0x35507E, bottom: 0xF09A60, sun: 0xFF8C46, power: 1.70, fill: 0.88, sky: 0xE8A276, ground: 0x4E4038),
    DayKey(hour: 20, top: 0x1B2A44, bottom: 0x40395A, sun: 0x4A4060, power: 0.28, fill: 0.48, sky: 0x5A5A7A, ground: 0x232630),
    DayKey(hour: 24, top: 0x0A1320, bottom: 0x16202E, sun: 0x2A3550, power: 0.00, fill: 0.34, sky: 0x33506E, ground: 0x141C26),
]

/// Lowest the sun is ever aimed: below this a shadow is longer than the map.
let MIN_ELEVATION = 6.0
private func elevationAt(_ hour: Double) -> Double { max(MIN_ELEVATION, 70 * sin(Double.pi * (hour - 6) / 12)) }
private func azimuthAt(_ hour: Double) -> Double { 10 + wClamp((hour - 6) / 12, 0, 1) * 165 }
private let DEG2RAD = Double.pi / 180

/// What `sample(hour)` answers and a grade rewrites in place (daylight.js L54).
struct DayLook: Equatable {
    var top, bottom, sun, hemiSky, hemiGround: WColor
    var power, fill: Double
}

func daylightSample(_ hour: Double) -> DayLook {
    let h = (hour.truncatingRemainder(dividingBy: 24) + 24).truncatingRemainder(dividingBy: 24)
    var a = KEYS[0], b = KEYS[KEYS.count - 1]
    for i in 0..<(KEYS.count - 1) where h >= KEYS[i].hour && h <= KEYS[i + 1].hour {
        a = KEYS[i]; b = KEYS[i + 1]
        break
    }
    let t = b.hour == a.hour ? 0 : (h - a.hour) / (b.hour - a.hour)
    func mix(_ x: UInt32, _ y: UInt32) -> WColor { WColor(hex: x).lerp(WColor(hex: y), t) }
    return DayLook(top: mix(a.top, b.top), bottom: mix(a.bottom, b.bottom), sun: mix(a.sun, b.sun),
                   hemiSky: mix(a.sky, b.sky), hemiGround: mix(a.ground, b.ground),
                   power: wLerp(a.power, b.power, t), fill: wLerp(a.fill, b.fill, t))
}

// --- game/scene.js: the haze ---------------------------------------------------------------

let SKY_EXPONENT = 0.7          // scene.js L18
let HAZE_TOP = 0.19             // scene.js L128
let HAZE_SKY_H = 0.73           // scene.js L200
let HAZE_SATURATION = 2.5       // scene.js L201

/// Inverse of `smoothstep(0, 1, t)`, the curve three's linear fog mixes on (scene.js L131).
private func unSmoothstep(_ y: Double) -> Double { 0.5 - sin(asin(1 - 2 * y) / 3) }

/// `hazeRange(top, zoom)` (scene.js L144): zero haze at the bottom edge of the frame, `top` at the upper.
func hazeRange(_ top: Double = HAZE_TOP, _ zoom: Double = PLAY_ZOOM) -> (near: Double, far: Double) {
    let half = zoom * DEPTH_PER_SCREEN_UNIT
    let near = CAMERA_DISTANCE - half
    if top <= 0 { return (near, near + 1e6) }
    return (near, near + (2 * half) / unSmoothstep(min(top, 0.999)))
}

/// `hazeColor(top, bottom)` (scene.js L223): the dome's gradient at `HAZE_SKY_H`, saturation lifted.
func hazeColor(_ top: WColor, _ bottom: WColor) -> WColor {
    let out = bottom.lerp(top, pow(HAZE_SKY_H, SKY_EXPONENT))
    let hsl = out.getHSL()
    return WColor.hsl(hsl.h, min(1, hsl.s * HAZE_SATURATION), hsl.l)
}

// --- game/clouds.js: the clouds' tint ------------------------------------------------------

private let CLOUD_SKY_H = 0.45      // clouds.js L394
private let CLOUD_CHROMA = 0.3
private let CLOUD_GAMMA = 0.45

/// `cloudTint(top, bottom)` (clouds.js L400): one colour for every cloud's material.
func cloudTint(_ top: WColor, _ bottom: WColor) -> WColor {
    let out = bottom.lerp(top, CLOUD_SKY_H)
    let hsl = out.getHSL()
    return WColor.hsl(hsl.h, hsl.s * CLOUD_CHROMA, pow(hsl.l, CLOUD_GAMMA))
}

// --- game/edgefog.js: the fog bank follows the sky and the sun -----------------------------

/// How much the fog lifts the sky's horizon colour toward white (edgefog.js L339).
let FOG_LIFT = 0.45

/// Everything one `apply()` writes (daylight.js L118-149).
struct DaylightOut: Equatable {
    /// The look after the grade: what `daylight.look()` answers.
    var look: DayLook
    /// `sun.position` (L127): aim at the origin. NOT normalised; `rain.setSunDir` normalises its copy.
    var sunPosition = SIMD3<Double>()
    /// `sun.color`, `sun.intensity` (L134-136).
    var sunColor = WColor(0, 0, 0), sunIntensity = 0.0
    /// `hemi.color`, `hemi.groundColor`, `hemi.intensity` (L137-139).
    var hemiSky = WColor(0, 0, 0), hemiGround = WColor(0, 0, 0), hemiIntensity = 0.0
    /// `sky.uniforms.topColor/bottomColor` (L140-141): the dome writes these raw to the canvas.
    var skyTop = WColor(0, 0, 0), skyBottom = WColor(0, 0, 0)
    /// `GLOSS_UNIFORMS.uGlossTop/uGlossHorizon` (`setGlossSky`, util/geo.js L1348): the sky decoded.
    var glossTop = WColor(0, 0, 0), glossHorizon = WColor(0, 0, 0)
    /// `fog.color` (`hazeColor`, L143).
    var hazeColor = WColor(0, 0, 0)
    /// `edgeFogUniform.xyz` (`setEdgeFogSky`, edgefog.js L345). `.w` is the fog's own clock.
    var edgeFogColor = WColor(0, 0, 0)
    /// `edgeFogSun.xyz` (`setEdgeFogSun`, edgefog.js L356): the sun's ground direction, and 0..1.
    var edgeFogSun = SIMD3<Double>()
    /// Every cloud's `material.color` (`clouds.setLight`, clouds.js L596).
    var cloudTint = WColor(0, 0, 0)
}

final class Daylight {
    struct State { var hour: Double; var cycling = true; var dayLength = DAY_SECONDS }
    struct Aim { var pinned = false; var azimuth: Double; var elevation: Double }

    var state: State
    var aim: Aim
    /// Grade every keyframe through this from now on (`setGrade`).
    private var grade: ((inout DayLook) -> Void)?
    private(set) var out: DaylightOut

    init(startHour: Double = 16.4) {
        state = State(hour: startHour)
        aim = Aim(azimuth: azimuthAt(startHour), elevation: elevationAt(startHour))
        out = DaylightOut(look: daylightSample(startHour))
        apply()
    }

    @discardableResult
    func apply(_ hour: Double? = nil) -> DayLook {
        let hr = hour ?? state.hour
        state.hour = (hr.truncatingRemainder(dividingBy: 24) + 24).truncatingRemainder(dividingBy: 24)
        var look = daylightSample(state.hour)
        grade?(&look)
        out.look = look

        let e = (aim.pinned ? aim.elevation : elevationAt(state.hour)) * DEG2RAD
        let a = (aim.pinned ? aim.azimuth : azimuthAt(state.hour)) * DEG2RAD
        out.sunPosition = SIMD3(cos(a) * cos(e) * SUN_RADIUS, sin(e) * SUN_RADIUS, sin(a) * cos(e) * SUN_RADIUS)
        out.sunColor = look.sun
        out.sunIntensity = look.power
        out.hemiSky = look.hemiSky
        out.hemiGround = look.hemiGround
        out.hemiIntensity = look.fill
        out.skyTop = look.top
        out.skyBottom = look.bottom
        // setGlossSky: the dome's numbers are display values; the paint mixes in linear.
        out.glossTop = look.top.convertSRGBToLinear()
        out.glossHorizon = look.bottom.convertSRGBToLinear()
        out.hazeColor = hazeColor(look.top, look.bottom)
        // setEdgeFogSky
        out.edgeFogColor = look.bottom.lerp(WColor(1, 1, 1), FOG_LIFT)
        // setEdgeFogSun(sun.position.x, sun.position.z, look.power / 3.6)
        let x = out.sunPosition.x, z = out.sunPosition.z
        var len = hypot(x, z)
        if len == 0 { len = 1 }
        out.edgeFogSun = SIMD3(x / len, z / len, min(max(look.power / 3.6, 0), 1))
        out.cloudTint = cloudTint(look.top, look.bottom)
        return look
    }

    func update(_ dt: Double) {
        if !state.cycling { return }
        apply(state.hour + (24 / state.dayLength) * dt)
    }

    func setCycling(_ on: Bool) { state.cycling = on }
    func setGrade(_ fn: ((inout DayLook) -> Void)?) { grade = fn; apply() }
    func setDayLength(_ seconds: Double) { state.dayLength = max(10, seconds) }
    func look() -> DayLook { out.look }
    func elevation() -> Double { aim.pinned ? aim.elevation : elevationAt(state.hour) }
    func azimuth() -> Double { aim.pinned ? aim.azimuth : azimuthAt(state.hour) }
    // `setSunAim`, `setSunPinned`, `keyIndex`, `keyRow`, `graded`: the ⚙️ panel and the Save button. Not ported.
}
