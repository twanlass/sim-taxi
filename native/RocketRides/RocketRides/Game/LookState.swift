import Foundation
import simd

// The look, as one value: everything about the frame that weather and the time of day change.
//
// The renderer draws the baked city under ONE look, read once from the bake's header (`look`,
// tools/rrsc.mjs `lookState`, plus the header's `sun` and `hemi`). On the web those are live: the
// weather writes them every frame. `LookState` is that frame's values, `WeatherGlue` is the part
// of main.js that drives them (`applyWeather`, L894-1064), and the table below says which web
// uniform or property each field mirrors and which field of the bake header it overrides.
//
// | LookState field            | web property / uniform (file:line)                               | bake header field it overrides |
// |----------------------------|------------------------------------------------------------------|--------------------------------|
// | sunPosition                | `sun.position` (game/daylight.js:127)                            | `sun.direction` (normalise), and with it `sun.shadowView/shadowProjection`; constant on the default path (the cycle is off) |
// | sunColor, sunIntensity     | `sun.color`, `sun.intensity` (daylight.js:134-136)               | `sun.color` = colour x intensity (`sunLight`) |
// | hemiSky, hemiGround, hemiIntensity | `hemi.color/groundColor/intensity` (daylight.js:137-139) | `hemi.sky`, `hemi.ground` = colour x intensity (`hemiSkyLight`, `hemiGroundLight`) |
// | skyTop, skyBottom          | `sky.uniforms.topColor/bottomColor` (daylight.js:140-141)        | `look.sky.top`, `look.sky.bottom` (exponent stays) |
// | hazeColor                  | `scene.fog.color` via `hazeColor()` (daylight.js:143, game/scene.js:223) | `look.haze.color` |
// | hazeNear, hazeFar          | `scene.fog.near/far` via `setHazeTop` (main.js:942, scene.js:232) | `look.haze.near`, `look.haze.far` |
// | edgeFogColor               | `edgeFogUniform.xyz` (`setEdgeFogSky`, game/edgefog.js:345)      | `look.edgeFog.uniform[0..2]` (`[3]` is the fog's clock, not weather's) |
// | edgeFogSun                 | `edgeFogSun.xyz` (`setEdgeFogSun`, edgefog.js:356)               | `look.edgeFog.sun[0..2]` |
// | glossTop, glossHorizon     | `GLOSS_UNIFORMS.uGlossTop/uGlossHorizon` (`setGlossSky`, util/geo.js:1348) | none: the car paint's sky (util/gpupaint.js) is not in the header |
// | cloudTint                  | every cloud's `material.color` (`clouds.setLight`, game/clouds.js:596) | none: the kit's `tint` on the cloud nodes |
// | clouds.uCloudCover         | `CLOUD_UNIFORMS.uCloudCover` (game/rain.js `setWeather`)         | none (new): the drifting cloud field's cover, `mood.cover x dark` |
// | clouds.uCloudTime          | `CLOUD_UNIFORMS.uCloudTime` (rain.js `update`)                   | none (new) |
// | clouds.uCell / uCellTime / uCellLight.w | `CLOUD_UNIFORMS.uCell...` (rain.js `update`)        | none (new): the squall cell every lit fragment, light, drop and ray reads |
// | clouds.uCellEdge / uCellShape / uCellLight.xyz | `rain.attachSquall` (set once)               | none (new) |
// | clouds.uCellFlash          | `CLOUD_UNIFORMS.uCellFlash` (main.js:921, game/lightning.js)     | none (new): the lightning flash |
// | wet.uRainWet               | `groundUniforms.uRainWet` (rain.js `setWeather`)                 | none (new): the wet level, x the wet map |
// | wet.uRainTime              | `groundUniforms.uRainTime` (rain.js `update`)                    | none (new): ripples and wobble |
// | (wet map)                  | `tWetMap` = `squall.texture`, 96x96 R8 (game/squall.js)          | none (new): `WeatherGlue.squall.texData`, uploaded every frame |
// | streaks.*, splashes.*      | `streakUniforms`, `splashUniforms` (rain.js)                     | none (new) |
// | shafts.*, sunRays.*        | `shaftUniforms`, `rayUniforms` (rain.js)                         | none (new) |
// | lens.uAmount, lens.uTime   | `lensUniforms` (rain.js `setWeather`/`update`)                   | none (new): the drops on the glass, a post pass |
// | mirrorOn, lensOn           | `renderReflection`'s and `lensSource`'s own gates (rain.js)      | none (new): whether the two extra passes run |
// | litLevel, litTime          | `LIT_LEVEL`, `LIT_TIME` (`setCityLights`, game/citylights.js:55) | none (new): lit windows, lamp heads, lamp pools |
// | lampOverSnow               | `lampOverSnow()` (util/geo.js:1094) folded into every `lampStrength` | none: a multiplier on the kit's additive ground lamps |
// | snow.uSnow, uSnowFront     | `SNOW_UNIFORMS` (game/snow.js `update`, main.js:972)             | none (new): the cover on every lit prop material |
// | (track map)                | `tSnowTracks` = `snow.texture`, 512x512 R8                       | none (new): `WeatherGlue.snow.data`, uploaded when `uploadVersion` moves |
// | snow.uTime ... uClear      | the flakes' `uniforms` (snow.js `update`)                        | none (new) |
// | boltOpacity, boltVisible   | the bolt's `material.opacity`, `bolt.visible` (lightning.js:182) | none: kit node `lightning-bolt` |
// | taxiHeadlights             | `setTaxiHeadlights(level)` BEFORE the depot's dimming (main.js:866) | none: kit node `taxiHeadlights` |
// | runningLevel               | `setRunningLights(runningLevel)` (sim/traffic.js)                | none: the sim's (already ported) |
// | snowBand                   | `snowBand(v)` (main.js:4519): the route band's blend and opacity | none: route line |
// | holidayTint, holidayStarYaw| `holidayLights.update` (game/holidaylights.js:288)               | none: kit nodes |
//
// What weather does NOT touch, so stays as baked: the colour grade and its LUT (`look.grade`; the
// "grade" weather installs is a function over the daylight keyframe, not the LUT), the shadow tint
// and knee (`look.shadow`), the AO, bloom and CRT dials, the water's uniforms, the uber layer.
// There is no exposure control on the web.

struct LookState: Equatable {
    // Daylight (after the weather's grade).
    var sunPosition = SIMD3<Double>()
    var sunColor = WColor(0, 0, 0)
    var sunIntensity = 0.0
    var hemiSky = WColor(0, 0, 0)
    var hemiGround = WColor(0, 0, 0)
    var hemiIntensity = 0.0
    var skyTop = WColor(0, 0, 0)
    var skyBottom = WColor(0, 0, 0)
    var hazeColor = WColor(0, 0, 0)
    var hazeNear = 0.0
    var hazeFar = 0.0
    var edgeFogColor = WColor(0, 0, 0)
    var edgeFogSun = SIMD3<Double>()
    var glossTop = WColor(0, 0, 0)
    var glossHorizon = WColor(0, 0, 0)
    var cloudTint = WColor(0, 0, 0)

    // Rain, the squall's cell, the cloud field.
    var clouds = CloudUniforms()
    var wet = RainUniforms.Ground()
    var streaks = RainUniforms.Streaks()
    var splashes = RainUniforms.Splashes()
    var shafts = RainUniforms.Shafts()
    var sunRays = RainUniforms.SunRays()
    var lens = RainUniforms.Lens()
    var mirrorOn = false
    var lensOn = false
    /// False on a Snow Day: no rain, wet ground, mirror, lens, lit windows or street lamps exist.
    var rainEnabled = true

    // The city's lights.
    var litLevel = 0.0
    var litTime = 0.0
    var lampOverSnow = 1.0
    var taxiHeadlights = 0.0
    var runningLevel = 0.0

    // Snow.
    var snow = SnowUniforms()
    var snowBand = false

    // Lightning.
    var boltOpacity = 0.0
    var boltVisible = false

    // The holidays (`holiday`, December and January): the two bulb meshes' colour scalars, the star's yaw.
    var holidayTint = SIMD2<Double>(1, 1)
    var holidayStarYaw = 0.0

    /// The header's `sun.color`: colour x intensity.
    var sunLight: WColor { sunColor.multiplyScalar(sunIntensity) }
    var sunDirection: SIMD3<Double> { simd_normalize(sunPosition) }
    /// The header's `hemi.sky` / `hemi.ground`.
    var hemiSkyLight: WColor { hemiSky.multiplyScalar(hemiIntensity) }
    var hemiGroundLight: WColor { hemiGround.multiplyScalar(hemiIntensity) }
}

// main.js L1002-1015.
/// How grey a squall leaves the whole sky while its cell is over the city.
let SQUALL_GREY = 0.2
/// Lens drops under a squall: seconds to bead up, seconds to clear, and how far out from the cell's edge.
let LENS_WET = 0.5
let LENS_DRY_SQUALL = 5.0
let LENS_REACH = 15.0
/// How far out from the shade's edge the sky starts to grey (main.js L903).
let SQUALL_NEAR = 60.0
/// The snowplow holds off until the cover at the middle of the city is this good (main.js L2827).
let PLOW_COVER = 0.45

/// main.js's weather: construction (L585-661, L844-850) and `applyWeather` (L894-1064).
/// One per page load. `snowDay` is a boot-time decision (Story's Sunday): it REPLACES the squall,
/// the rain and the weather turn for that whole load.
final class WeatherGlue {
    let snowDay: Bool
    /// main.js `holiday` (`getHoliday`, Game/Holiday.swift): the holiday lights' twinkle, any weather.
    let holiday: Bool
    let squall: Squall?
    let weatherTurn: WeatherTurn?
    let snow: Snow?
    let rain: Rain?
    let lightning: Lightning?
    let daylight: Daylight
    let holidayLights: HolidayLights?
    private(set) var cityLights = CityLights()
    private(set) var look = LookState()

    private var squallPresence = 0.0
    private var squallOpened = 0
    private var runningLevel = 0.0
    private var hazeTop = HAZE_TOP
    private var taxiHeadlightsLevel = 0.0
    private var snowBandOn = false
    private struct TurnOut { var grip = 1.0, lights = 0.0, snow = 0.0 }
    private var turnOut = TurnOut()

    /// `snowTracks` (main.js L2287): `snow.stamp([taxi, ...cars], { airborne: airborneHeight })`.
    var snowTracks: (() -> Void)?
    /// `taxiPlowed` (main.js L2841): `snow.trackAt(taxi.x, taxi.z) >= PLOWED`.
    var taxiPlowed: () -> Bool = { false }
    /// `settings.get().fastWeather` (the hidden Fast weather row).
    var fastWeather: () -> Bool = { false }

    /// `runSeed` is `?run=`: the squall draws `runSeed + 733`, the weather turn `+ 367`, lightning `+ 739`.
    /// `kind` is `?weather=` (an Arcade run's first spell pinned), `snowPin` `?snow=0.8` (a Snow
    /// Day's cover held at that depth); both nil on the default path.
    init(runSeed: Int, snowDay: Bool = false, holiday: Bool? = nil, pixelRatio: Double = 1, kind: String? = nil, snowPin: Double? = nil) {
        self.snowDay = snowDay
        // Unsaid, the holidays come with the snow, as they did before the calendar decided them.
        let holiday = holiday ?? snowDay
        self.holiday = holiday
        // main.js L2310 `if (holiday) createHolidayLights(...)`.
        holidayLights = holiday ? HolidayLights() : nil
        if snowDay {
            // getSquall() stands down for snow: no squall, an inert rain, no turn, no lightning.
            squall = nil; weatherTurn = nil; rain = nil; lightning = nil
            snow = Snow(pin: snowPin, held: false, clear: true)
            cityLights.snowEnabled = true
        } else {
            let squallRng = Rng(runSeed + 733)
            let sq = Squall(rng: { squallRng.next() }, ramp: SQUALL_RAMP)
            squall = sq
            let weatherRng = Rng(runSeed + 367)
            var fast: () -> Bool = { false }
            weatherTurn = WeatherTurn(fast: { fast() }, pick: { weatherRng.next() }, kind: kind)
            snow = Snow(held: true, clear: true)
            let r = Rain(mood: "shower", pixelRatio: pixelRatio)
            r.attachSquall(sq, sunRays: true)
            rain = r
            setRunningLightsAt { x, z in wSmoothstep(sq.lightAt(x, z), 0.3, 0.6) }
            lightning = Lightning(squall: sq, rng: Rng(runSeed + 739))
            daylight = Daylight()
            daylight.setDayLength(DAY_SECONDS)
            daylight.setCycling(false)
            fast = { [unowned self] in self.fastWeather() }
            daylight.setGrade { [unowned self] look in
                self.rain!.grade(&look)
                self.snow!.grade(&look, self.weatherTurn!.state.snow)
            }
            applyWeather(0, camera: nil, taxi: nil, viewH: 0)
            return
        }
        daylight = Daylight()
        daylight.setDayLength(DAY_SECONDS)
        daylight.setCycling(false)
        daylight.setGrade { [unowned self] look in self.snow!.grade(&look) }
        applyWeather(0, camera: nil, taxi: nil, viewH: 0)
    }

    /// The pedals have arrived (main.js L9477): `squall?.begin(); beginWeatherTurn()`.
    func begin(arcade: Bool) {
        squall?.begin()
        beginWeatherTurn(arcade: arcade)
    }

    /// main.js L994. Only an Arcade run's weather turns; Story keeps its squall.
    func beginWeatherTurn(arcade: Bool) {
        guard let weatherTurn, arcade, !weatherTurn.state.running else { return }
        weatherTurn.begin()
    }

    /// A run played again in place (main.js L8834): the turn's clock restarts, so the squall's must.
    func reset() {
        guard let weatherTurn else { return }
        weatherTurn.reset()
        squall!.restart()
        lightning?.reset()
        squallOpened = 0
        snow!.reset()
        setSlip(0)
        cityLights.setLampSnow(0)
        snowBandOn = false
        publish()
    }

    /// main.js L904: how near the cell's shade is to the middle of the frame, 0..1.
    private func squallNearness(_ cell: SquallCell, _ c: SIMD3<Double>) -> Double {
        if !cell.on { return 0 }
        let d = hypot(cell.x - c.x, cell.z - c.z)
        let far = cell.r * 1.18 + CELL_EDGE * squall!.ramp.shadeOut + SQUALL_NEAR
        return cell.strength * (1 - wSmoothstep(d, cell.r, far))
    }

    /// One frame, in main.js's order: `rain.update(dt, camera)` (L9408), then `applyWeather(dt)`
    /// (L9409). `daylight.update(dt)` (L9448) follows and does nothing with the cycle off.
    ///  - `camera`: the frame's camera (nil only before it exists, at boot);
    ///  - `taxi`: `traffic.taxi`'s position (nil before the taxi exists);
    ///  - `viewH`: the viewport's height in CSS px, for the flakes' size.
    @discardableResult
    func update(_ dt: Double, camera: WeatherCamera, taxi: XZ?, viewH: Double, pixelRatio: Double? = nil) -> LookState {
        rain?.update(dt, camera, pixelRatio: pixelRatio)
        applyWeather(dt, camera: camera, taxi: taxi, viewH: viewH)
        daylight.update(dt)
        return look
    }

    /// main.js L1047.
    private func applyWeather(_ dt: Double, camera: WeatherCamera?, taxi: XZ?, viewH: Double) {
        if !snowDay { holidayLights?.update(dt) }     // L1052: a snow day's turn is in applySnow
        if snowDay { applySnow(dt, camera: camera, taxi: taxi, viewH: viewH) }
        else { applySquall(dt, camera: camera, taxi: taxi, viewH: viewH) }
        // `?storm`'s branch (game/storm.js) and its soaking fares (game/soak.js): dead on the default path, not ported.
        publish()
    }

    /// main.js L918. Most of a squall lives in the shaders, off the cell's uniforms; what is left
    /// on the CPU is what stays one number: the faint grade, the grip, the lens.
    private func applySquall(_ dt: Double, camera: WeatherCamera?, taxi: XZ?, viewH: Double) {
        let squall = squall!, rain = rain!
        squall.update(dt)
        if let lightning { rain.setCellFlash(lightning.update(dt, cameraDirection: camera?.direction).flash) }
        let turn: TurnOut? = weatherTurn != nil ? turnWeather(dt, camera: camera, taxi: taxi, viewH: viewH) : nil
        let cell = squall.cell
        let presence = squallNearness(cell, rain.centre)
        squallPresence += (presence - squallPresence) * min(1, dt / 4)
        // The lens is the taxi's windscreen: the frame's centre stands in only before the taxi exists.
        let c = taxi ?? XZ(x: rain.centre.x, z: rain.centre.z)
        rain.setWeather(dark: SQUALL_GREY * squallPresence, rain: cell.on ? 1 : 0, wet: squall.state.maxWet,
                        lens: squall.rainNear(c.x, c.z, LENS_REACH), lensWet: LENS_WET, lensDry: LENS_DRY_SQUALL, dt)
        if let t = taxi {
            setGrip(min(wLerp(1, RAIN_GRIP, squall.wetAt(t.x, t.z)), turn?.grip ?? 1))
            taxiHeadlightsLevel = max(runningLightsAt(t.x, t.z), turn?.lights ?? 0)
        }
        runningLevel = turn?.lights ?? 0
        setRunningLights(runningLevel)
        cityLights.setCityLights(turn != nil ? SNOW_DARK * turn!.snow : 0, dt)
        hazeTop = wLerp(wLerp(HAZE_TOP, rain.mood.haze, SQUALL_GREY * squallPresence), SNOW_HAZE, turn?.snow ?? 0)
        daylight.apply()
        rain.setSunDir(daylight.out.sunPosition)
        rain.setSunRays(wSmoothstep(daylight.out.sunIntensity, 0.3, 2.6))
    }

    /// main.js L963: Arcade's turning weather, one step.
    private func turnWeather(_ dt: Double, camera: WeatherCamera?, taxi: XZ?, viewH: Double) -> TurnOut {
        let weatherTurn = weatherTurn!, squall = squall!, snow = snow!
        let w = weatherTurn.update(dt)
        // A squall spell beginning restarts the squall's clock, so its first cell sets off from
        // outside a corner 20 s later rather than appearing mid-map.
        if w.running && w.opened != squallOpened {
            squallOpened = w.opened
            squall.restart()
            squall.begin()
        }
        squall.close(w.closed)
        snow.state.level = w.depth
        snow.state.fallScale = w.snow
        snow.setFront(w.front.x, w.front.z, SNOW_RATE / SNOW_SPREAD, SNOW_COVER_MAX)
        if w.depth > 0 { snowTracks?() }
        let light = wClamp(0.35 + 0.5 * daylight.out.hemiIntensity + 0.1 * daylight.out.sunIntensity, 0.35, 1)
        snow.update(dt, camera, light, taxi, viewH)
        let deep = taxi != nil ? min(1, weatherTurn.coverAt(taxi!.x, taxi!.z)) : 0
        let plowed = deep > 0 && taxiPlowed()
        setSlip(plowed ? 0 : deep)
        turnOut.grip = wLerp(1, SNOW_GRIP, deep)
        turnOut.lights = wSmoothstep(SNOW_DARK * w.snow, 0.25, 0.42)
        turnOut.snow = w.snow
        cityLights.setLampSnow(w.snow)
        snowBandOn = w.snow > 0.5
        return turnOut
    }

    /// main.js L1029: a Snow Day, every frame.
    private func applySnow(_ dt: Double, camera: WeatherCamera?, taxi: XZ?, viewH: Double) {
        let snow = snow!
        snowTracks?()
        holidayLights?.update(dt)
        setSlip(taxiPlowed() ? 0 : min(1, snow.state.level))
        let light = wClamp(0.35 + 0.5 * daylight.out.hemiIntensity + 0.1 * daylight.out.sunIntensity, 0.35, 1)
        snow.update(dt, camera, light, taxi, viewH)
        let cover = min(1, snow.state.level)
        setGrip(wLerp(1, SNOW_GRIP, cover))
        runningLevel = wSmoothstep(SNOW_DARK, 0.25, 0.42)
        setRunningLights(runningLevel)
        taxiHeadlightsLevel = runningLevel
        cityLights.setCityLights(SNOW_DARK, dt)
        hazeTop = SNOW_HAZE
        daylight.apply()
        snowBandOn = true      // `snowBand(snowDay)` at construction, main.js L4530
    }

    /// The plow's gate (main.js L2828 `blocked`), less `shot` and `taxi.staged`, which are the caller's.
    func plowCoverTooThin() -> Bool {
        (weatherTurn != nil ? weatherTurn!.coverAt(0, 0) : snow?.state.level ?? 0) < PLOW_COVER
    }

    private func publish() {
        let d = daylight.out
        look.sunPosition = d.sunPosition
        look.sunColor = d.sunColor
        look.sunIntensity = d.sunIntensity
        look.hemiSky = d.hemiSky
        look.hemiGround = d.hemiGround
        look.hemiIntensity = d.hemiIntensity
        look.skyTop = d.skyTop
        look.skyBottom = d.skyBottom
        look.hazeColor = d.hazeColor
        let band = hazeRange(hazeTop)
        look.hazeNear = band.near
        look.hazeFar = band.far
        look.edgeFogColor = d.edgeFogColor
        look.edgeFogSun = d.edgeFogSun
        look.glossTop = d.glossTop
        look.glossHorizon = d.glossHorizon
        look.cloudTint = d.cloudTint
        if let rain {
            let u = rain.uniforms
            look.clouds = u.clouds
            look.wet = u.ground
            look.streaks = u.streaks
            look.splashes = u.splashes
            look.shafts = u.shafts
            look.sunRays = u.sunRays
            look.lens = u.lens
            look.mirrorOn = rain.mirrorWanted()
            look.lensOn = rain.lensWanted()
            look.rainEnabled = true
        } else {
            look.rainEnabled = false
            look.wet.uRainWet = 0
            look.lens.uAmount = 0
            look.streaks.uOpacity = 0
            look.splashes.uDensity = 0
        }
        look.litLevel = cityLights.level
        look.litTime = cityLights.time
        look.lampOverSnow = cityLights.lampOverSnow()
        look.taxiHeadlights = taxiHeadlightsLevel
        look.runningLevel = runningLevel
        if let snow { look.snow = snow.uniforms }
        look.snowBand = snowBandOn
        look.boltOpacity = lightning?.boltOpacity ?? 0
        look.boltVisible = lightning?.boltVisible ?? false
        if let h = holidayLights {
            look.holidayTint = h.tint
            look.holidayStarYaw = h.starYaw
        }
    }
}
