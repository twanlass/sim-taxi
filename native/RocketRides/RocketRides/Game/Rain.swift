import Foundation
import simd

// game/rain.js, the CPU side: the mood, the grade, the weather levels, the clocks and every
// uniform the wet ground, the streaks, the splashes, the shafts, the sun rays and the lens read.
// The shaders are Render/Weather/*.metal (from game/gpuwet.js, gpurain.js, gpulens.js), and each
// uniform bag below is named and laid out as the web's, so `Rain.uniforms` is what they bind.
//
// On the default path `createRain` is `enabled` with the `shower` mood and a squall attached
// (main.js L622-637). The night mood and the un-attached whole-sky storm are `?rain`/`?storm`:
// dead here, the mood table kept for the numbers.

// The mirror plane's clip height, the far reach of its oblique depth, its share of the drawing buffer.
let RAIN_CLIP_Y = 0.03
let RAIN_MIRROR_DEPTH = 1e3
let RAIN_REFLECT_SCALE = 0.5
/// Brakes on a wet road: `setGrip(lerp(1, GRIP, wet))`.
let RAIN_GRIP = 0.6
/// Seconds for the drops on the lens to dry once the rain stops (`?storm`; the squall passes 5).
let LENS_DRY = 12.0
private let DROPS = 14000
/// The squall's first wrap box: the drops are carried by area from this one.
private let SQUALL_BOX_FIRST = 108.0
let RAIN_DROPS_MAX = 20000
private let BOX = SIMD3<Double>(220, 60, 220)
private let FALL = SIMD3<Double>(3.5, -34, 2)
private let STREAK_LEN = 1.9
private let STREAK_W = 0.07
private let STREAK_OPACITY = 0.32
let RAIN_SPLASHES = 2600
private let SPLASH_BOX = 180.0
private let SPLASH_Y = 0.38
private let SPLASH_RATE = 1.4
private let SPLASH_LIFE = 0.16

struct RainMood {
    var sky, skyMix, sunMix, sun, fill, cover, haze: Double
    var reflectSky: UInt32
    var shafts, glint: Double
}
let RAIN_MOODS: [String: RainMood] = [
    // The sun shower: the sun keeps 115% of its power, the clouds do the dimming.
    "shower": RainMood(sky: 1, skyMix: 0.5, sunMix: 0.15, sun: 1.15, fill: 1.05, cover: 0.46, haze: 0.26,
                       reflectSky: WPalette.rainReflectShower, shafts: 1, glint: 0.9),
    "night": RainMood(sky: 0.6, skyMix: 0.85, sunMix: 0.7, sun: 0.15, fill: 0.72, cover: 1.05, haze: 0.34,
                      reflectSky: WPalette.rainReflectSky, shafts: 0, glint: 0),
]
let RAIN_SHAFTS = 40
private let SHAFT_BOX = 170.0
private let SHAFT_LEN = 85.0
private let SHAFT_STRENGTH = 0.34
let RAIN_SUN_RAYS = 24
private let SUN_RAY_STRENGTH = 0.5
private let SUN_RAY_LEN = 60.0

/// What the weather modules need of the camera (three's `OrthographicCamera` as the web reads it).
struct WeatherCamera {
    /// `camera.position`.
    var position: SIMD3<Double>
    /// `camera.getWorldDirection()`: unit, the way it looks.
    var direction: SIMD3<Double>
    /// The view's right and up axes in the world (rows 0 and 1 of `matrixWorldInverse`).
    var right: SIMD3<Double>
    var up: SIMD3<Double>
    /// `(camera.right - camera.left) / (2 * camera.zoom)` and `(camera.top - camera.bottom) / (2 * camera.zoom)`.
    var halfWidth: Double
    var halfHeight: Double

    /// The game's camera: DISTANCE back along VIEW_DIR from a ground target (game/camera.js).
    static func looking(at target: SIMD3<Double>, halfHeight: Double, aspect: Double) -> WeatherCamera {
        let position = target + VIEW_DIR * CAMERA_DISTANCE
        let z = simd_normalize(position - target)
        let x = simd_normalize(simd_cross(SIMD3<Double>(0, 1, 0), z))
        let y = simd_cross(z, x)
        return WeatherCamera(position: position, direction: -z, right: x, up: y,
                             halfWidth: halfHeight * aspect, halfHeight: halfHeight)
    }
    /// A world point's view-space x and y (`applyMatrix4(camera.matrixWorldInverse)`).
    func viewXY(_ p: SIMD3<Double>) -> SIMD2<Double> {
        let d = p - position
        return SIMD2(simd_dot(d, right), simd_dot(d, up))
    }
}

/// `CLOUD_UNIFORMS` (util/geo.js L937): the cloud field and the squall's cell, shared by every
/// lit material, the lights, the rain and the rays.
struct CloudUniforms: Equatable {
    var uCloudCover = 0.0
    var uCloudFloor = 0.3
    var uCloudTime = 0.0
    var uCloudScale = 30.0
    var uCloudDrift = SIMD2<Double>(-0.1, -0.06)
    /// x, z, core radius, and 1 while it is on.
    var uCell = SIMD4<Double>(0, 0, 20, 0)
    var uCellEdge = 10.0
    var uCellTime = 0.0
    /// drizzleReach, drizzle, shadeIn, shadeOut.
    var uCellShape = SIMD4<Double>(1, 0, 0, 1.6)
    /// lightLo, lightSpan, density, the cell's strength.
    var uCellLight = SIMD4<Double>(0, 1, 0, 1)
    /// A lightning strike's light under the cell, 0..1.
    var uCellFlash = 0.0
}

struct RainUniforms: Equatable {
    struct Ground: Equatable {
        // tRainReflect: the mirror target; tWetMap: `Squall.texData`, R8, linear filter.
        var uWetExtent = WET_EXTENT
        /// One over the drawing buffer, set as the mirror is drawn.
        var uRainScreen = SIMD2<Double>(1, 1)
        var uRainTime = 0.0
        var uRainWet = 1.0
        var uRainSheen = WColor(hex: WPalette.rainSheen)
        var uRainGlint = 0.0
        var uRainGlintColor = WColor(hex: WPalette.sunShaft)
    }
    struct Streaks: Equatable {
        var uTime = 0.0
        var uCentre = SIMD3<Double>()
        var uBox = BOX
        var uFall = FALL
        var uLen = STREAK_LEN
        var uWidth = STREAK_W
        var uColor = WColor(hex: WPalette.rainStreak)
        var uOpacity = STREAK_OPACITY
        /// `streakGeo.instanceCount`.
        var instanceCount = DROPS
    }
    struct Splashes: Equatable {
        var uTime = 0.0
        var uCentre = SIMD3<Double>()
        var uBox = SPLASH_BOX
        var uY = SPLASH_Y
        var uRate = SPLASH_RATE
        var uLife = SPLASH_LIFE
        var uSize = 9.0
        var uPixelRatio = 1.0
        var uColor = WColor(hex: WPalette.rainSplash)
        var uDensity = 1.0
    }
    struct Shafts: Equatable {
        var uCentre = SIMD3<Double>()
        var uBox = SHAFT_BOX
        var uLen = SHAFT_LEN
        var uSunDir = simd_normalize(SIMD3<Double>(0.5, 0.5, 0.7))
        var uStrength = 0.0
        var uColor = WColor(hex: WPalette.sunShaft)
    }
    struct SunRays: Equatable {
        var uLen = SUN_RAY_LEN
        var uStrength = 0.0
        var uCellDir = SIMD2<Double>(1, 0)
        var uWetExtent = WET_EXTENT
        var uHalfSpan = SIMD2<Double>(HALF_SPAN_X, HALF_SPAN_Z)
        /// `sunRays.visible`: on once a squall is attached. uSunDir and uColor are the shafts'.
        var visible = false
    }
    struct Lens: Equatable {
        var uAspect = 1.0
        var uTime = 0.0
        var uAmount = 1.0
    }
    var ground = Ground()
    var streaks = Streaks()
    var splashes = Splashes()
    var shafts = Shafts()
    var sunRays = SunRays()
    var lens = Lens()
    var clouds = CloudUniforms()
}

final class Rain {
    let enabled = true
    let mood: RainMood
    private(set) var clock = 0.0
    private(set) var uniforms = RainUniforms()
    /// The three levels `setWeather` is handed (rain.js L1003). They start at 1: a bare `?rain`.
    struct Weather: Equatable { var dark = 1.0, rain = 1.0, wet = 1.0 }
    private(set) var weather = Weather()
    private var lensLevel = 1.0
    /// The point on the ground under the middle of the frame.
    private(set) var centre = SIMD3<Double>()
    /// Where the streaks and splashes wrap round: the cell while it is on, else `centre`.
    private(set) var rainCentre = SIMD3<Double>()
    private weak var squall: Squall?
    /// The mirror's clear colour: `mood.reflectSky`, display-encoded (rain.js L322, the GPU branch).
    let skyClear: WColor
    private var mirrorPrimed = false

    private let rainTop = WColor(hex: WPalette.rainSkyTop)
    private let rainBottom = WColor(hex: WPalette.rainSkyBottom)
    private let rainSun = WColor(hex: WPalette.rainSun)
    private let rainHemiSky = WColor(hex: WPalette.rainHemiSky)
    private let rainHemiGround = WColor(hex: WPalette.rainHemiGround)

    init(mood moodName: String = "shower", pixelRatio: Double = 1) {
        mood = RAIN_MOODS[moodName] ?? RAIN_MOODS["shower"]!
        skyClear = WColor(hex: mood.reflectSky).convertLinearToSRGB()
        uniforms.ground.uRainGlint = mood.glint
        uniforms.shafts.uStrength = SHAFT_STRENGTH * mood.shafts
        uniforms.splashes.uPixelRatio = pixelRatio
    }

    /// The per-instance random numbers, drawn in the web's order from `Math.random` (rain.js
    /// L633, L756, L839, L917): streak seeds (4 a drop), splash slots (3), shaft seeds (4), ray
    /// seeds (4, with x remapped so the rays spread evenly round the arc).
    struct Seeds { var streaks: [Float]; var splashes: [Float]; var shafts: [Float]; var rays: [Float] }
    static func seeds(_ random: () -> Double = { mathRandom() }) -> Seeds {
        func fill(_ n: Int) -> [Float] { (0..<n).map { _ in Float(random()) } }
        let streaks = fill(RAIN_DROPS_MAX * 4)
        let splashes = fill(RAIN_SPLASHES * 3)
        let shafts = fill(RAIN_SHAFTS * 4)
        var rays = fill(RAIN_SUN_RAYS * 4)
        for i in 0..<RAIN_SUN_RAYS { rays[i * 4] = Float((Double(i) + 0.2 + 0.6 * Double(rays[i * 4])) / Double(RAIN_SUN_RAYS)) }
        return Seeds(streaks: streaks, splashes: splashes, shafts: shafts, rays: rays)
    }

    /// `daylight.setGrade(rain.grade)`: the day's own colours pulled toward the rain's, scaled by
    /// the day's brightness so a rainy night is still night (rain.js L990).
    func grade(_ look: inout DayLook) {
        let w = weather.dark
        if w <= 0 { return }
        let bright = min(1, look.fill / 1.2)
        let sky = (0.25 + 0.75 * bright) * mood.sky
        look.top = look.top.lerp(rainTop.multiplyScalar(sky), mood.skyMix * w)
        look.bottom = look.bottom.lerp(rainBottom.multiplyScalar(sky), mood.skyMix * w)
        look.sun = look.sun.lerp(rainSun, mood.sunMix * w)
        look.hemiSky = look.hemiSky.lerp(rainHemiSky.multiplyScalar((0.3 + 0.7 * bright) * mood.sky), 0.75 * w)
        look.hemiGround = look.hemiGround.lerp(rainHemiGround, 0.6 * w)
        // The sun goes first: its power falls at 1.4 times the rate of `dark`.
        look.power *= wLerp(1, mood.sun, min(1, w * 1.4))
        look.fill *= wLerp(1, mood.fill, w)
    }

    /// The weather's levels, each 0..1. `lens` defaults to `rain`; `lensWet`/`lensDry` are the
    /// seconds the glass takes to bead up and to clear.
    func setWeather(dark: Double? = nil, rain: Double? = nil, wet: Double? = nil, lens: Double? = nil,
                    lensWet: Double = 0, lensDry: Double = LENS_DRY, _ dt: Double = 0) {
        let dark = dark ?? weather.dark, rain = rain ?? weather.rain, wet = wet ?? weather.wet
        let lens2 = lens ?? rain
        weather.dark = dark
        weather.rain = rain
        weather.wet = wet
        uniforms.ground.uRainWet = wet
        uniforms.clouds.uCloudCover = mood.cover * dark
        uniforms.streaks.uOpacity = STREAK_OPACITY * rain
        uniforms.splashes.uDensity = rain
        let tau = lens2 < lensLevel ? lensDry : lensWet
        lensLevel = dt > 0 && tau > 0 ? lensLevel + (lens2 - lensLevel) * min(1, dt / tau) : lens2
        uniforms.lens.uAmount = lensLevel
    }

    func update(_ dt: Double, _ camera: WeatherCamera, pixelRatio: Double? = nil) {
        clock += dt
        uniforms.ground.uRainTime = clock
        uniforms.streaks.uTime = clock
        uniforms.splashes.uTime = clock
        uniforms.lens.uTime = clock
        uniforms.clouds.uCloudTime = clock
        // uCloudViewInv: the GLSL's way back to a world position. The node materials have it to hand.
        if let pixelRatio { uniforms.splashes.uPixelRatio = pixelRatio }
        let camDir = camera.direction
        if abs(camDir.y) > 1e-4 {
            let t = -camera.position.y / camDir.y
            centre = camera.position + camDir * t
        }
        rainCentre = centre
        if let squall {
            let cell = squall.cell
            uniforms.clouds.uCell = SIMD4(cell.x, cell.z, cell.r, cell.on ? 1 : 0)
            uniforms.clouds.uCellLight.w = cell.strength
            uniforms.clouds.uCellTime = squall.state.t
            if cell.on { rainCentre = SIMD3(cell.x, 0, cell.z) }
            uniforms.sunRays.uCellDir = SIMD2(cell.dirX, cell.dirZ)
        }
        uniforms.shafts.uCentre = centre
        uniforms.streaks.uCentre = rainCentre
        uniforms.splashes.uCentre = rainCentre
    }

    /// Point the shafts at the sun: `sun.position`, any length.
    func setSunDir(_ position: SIMD3<Double>) {
        let l = simd_length(position)
        uniforms.shafts.uSunDir = position / (l == 0 ? 1 : l)
    }
    /// How much sun the squall's rays have to carry, 0..1: none at night.
    func setSunRays(_ level: Double) { uniforms.sunRays.uStrength = SUN_RAY_STRENGTH * level }

    /// Hand the weather to a squall: the ground reads its wet map, and the rain and splashes
    /// close in around its cell, at the density the whole sky had (rain.js L1297).
    func attachSquall(_ s: Squall, sunRays rays: Bool = true) {
        squall = s
        // groundUniforms.tWetMap = rayUniforms.tWetMap = s.texture
        uniforms.sunRays.visible = rays
        uniforms.clouds.uCellEdge = s.edge
        let ramp = s.ramp
        uniforms.clouds.uCellShape = SIMD4(ramp.drizzleReach, ramp.drizzle, ramp.shadeIn, ramp.shadeOut)
        uniforms.clouds.uCellLight = SIMD4(ramp.lightLo, ramp.lightSpan, ramp.density, 1)
        let span = 2 * (s.cell.r + uniforms.clouds.uCellEdge * max(1, ramp.drizzleReach)) + 20
        uniforms.streaks.instanceCount = min(RAIN_DROPS_MAX, Int(jsRound(Double(DROPS) * pow(span / SQUALL_BOX_FIRST, 2))))
        uniforms.streaks.uBox = SIMD3(span, BOX.y, span)
        uniforms.splashes.uBox = span
    }

    /// `uCellFlash` is lightning's, written by main.js beside the squall (L921).
    func setCellFlash(_ v: Double) { uniforms.clouds.uCellFlash = v }

    // --- The passes' gates ------------------------------------------------------------------

    /// Whether the mirror is drawn this frame (`renderReflection`, rain.js L431): skipped while
    /// the whole island is dry, and once more on the first frame it is asked for under WebGPU
    /// (`mirrorPrimed`: that frame's shadow map is not drawn yet).
    func mirrorWanted() -> Bool {
        if weather.wet < 2e-3 { return false }
        if !mirrorPrimed { mirrorPrimed = true; return false }
        return true
    }
    /// Whether the lens pass runs (`lensSource`, rain.js L953): only while the glass is wet.
    func lensWanted() -> Bool { lensLevel >= 2e-3 }

    /// The mirror's camera (rain.js L437-455, the WebGPU branch): the main camera reflected
    /// about y = 0, x flipped in the projection so front faces stay front-facing, and its near
    /// plane replaced by the plane y = CLIP_Y (an oblique clip: the road and its paint, which lie
    /// ON the mirror, are cut, and no clipped variant of any program is compiled).
    /// `cameraWorld` is `camera.matrixWorld`, `projection` `camera.projectionMatrix` (WebGPU's
    /// [0, 1] depth). While it draws: the wet level is 0 and the reflection a black texel, the AO
    /// is white, the shadow maps are reused, and the sky dome, rain, splashes, shafts, rays, lamp
    /// pools, route band and bloom overlay are hidden; the clear colour is `skyClear`, alpha 1;
    /// the target is `RAIN_REFLECT_SCALE` of the drawing buffer.
    static func mirrorCamera(cameraWorld: simd_double4x4, projection: simd_double4x4)
        -> (world: simd_double4x4, view: simd_double4x4, projection: simd_double4x4) {
        let yMirror = simd_double4x4(diagonal: SIMD4(1, -1, 1, 1))
        let flipX = simd_double4x4(diagonal: SIMD4(-1, 1, 1, 1))
        let world = yMirror * cameraWorld
        let view = world.inverse
        var proj = flipX * projection
        // viewPlane = clipPlane(normal (0,1,0), constant -CLIP_Y).applyMatrix4(view)
        let m3 = simd_double3x3(columns: (SIMD3(view.columns.0.x, view.columns.0.y, view.columns.0.z),
                                           SIMD3(view.columns.1.x, view.columns.1.y, view.columns.1.z),
                                           SIMD3(view.columns.2.x, view.columns.2.y, view.columns.2.z)))
        let normalMatrix = m3.inverse.transpose
        let ref4 = view * SIMD4<Double>(0, RAIN_CLIP_Y, 0, 1)
        let reference = SIMD3(ref4.x, ref4.y, ref4.z)
        let normal = simd_normalize(normalMatrix * SIMD3<Double>(0, 1, 0))
        let constant = -simd_dot(reference, normal)
        let k = 1 / RAIN_MIRROR_DEPTH
        // elements [2], [6], [10], [14]: the projection's third row.
        proj.columns.0.z = k * normal.x
        proj.columns.1.z = k * normal.y
        proj.columns.2.z = k * normal.z
        proj.columns.3.z = k * constant
        return (world, view, proj)
    }
}
