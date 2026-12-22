import Foundation
import simd

// The Swift side of tools/weathertrace.mjs: the same scripted days through Game/'s weather, written
// in the same shape (one line a sample, `name=value` pairs).
//   tools/weathertrace/build.sh && build/weather/weathertrace <scenario> > native.txt
//   node ../../tools/weathertrace.mjs <scenario> > web.txt && node ../../tools/weathertrace.mjs --diff web.txt native.txt

struct Scenario {
    var name: String
    var runSeed: Int
    var mode: String          // story | arcade | snowday
    var seconds: Double
    var fast = false
    var resetAt = -1.0        // a run played again in place (main.js L8834), then begun again 3 s later
    var holiday = false       // main.js `holiday` on a dry day: the lights over the squall
}
let scenarios: [Scenario] = [
    Scenario(name: "story", runSeed: 9002, mode: "story", seconds: 230),
    Scenario(name: "arcade-a", runSeed: 11, mode: "arcade", seconds: 300),
    Scenario(name: "arcade-b", runSeed: 12, mode: "arcade", seconds: 300),
    Scenario(name: "arcade-c", runSeed: 14, mode: "arcade", seconds: 300, resetAt: 200),
    Scenario(name: "arcade-fast", runSeed: 4242, mode: "arcade", seconds: 260, fast: true),
    Scenario(name: "snowday", runSeed: 77, mode: "snowday", seconds: 150),
    Scenario(name: "holiday", runSeed: 9003, mode: "story", seconds: 120, holiday: true),
]

let DT = 1.0 / 30
let EVERY = 10
let ASPECT = 852.0 / 393.0
let VIEW_H = 393.0
let HALF_H = 36.0
/// `rinkSurface({ hx: 6, hz: 4.5, rc: 2, bank: 0.4 })` (city/pond.js), as the web trace prints it.
let ICE = (hx: 5.46, hz: 3.96, rc: 1.46)

final class TestCar: SnowTreader, PlowTruck {
    var x = 0.0, z = 0.0, yaw = 0.0
    var isTruck = false, crashed = false, parked = false
    var hasRoute = false
}

func taxiAt(_ t: Double) -> (x: Double, z: Double, yaw: Double) {
    let x = 44 * sin(t * 0.05), z = 38 * cos(t * 0.037 + 1)
    let vx = 44 * 0.05 * cos(t * 0.05), vz = -38 * 0.037 * sin(t * 0.037 + 1)
    return (x, z, atan2(-vz, vx))
}

var out = ""
func num(_ v: Double) -> String {
    if v.isInfinite { return v > 0 ? "inf" : "-inf" }
    if v == v.rounded() && abs(v) < 1e15 { return String(Int64(v)) }
    return "\(v)"
}
var line: [String] = []
func put(_ name: String, _ v: Double) { line.append("\(name)=\(num(v))") }
func put(_ name: String, _ v: Bool) { line.append("\(name)=\(v ? 1 : 0)") }
func put(_ name: String, _ v: Int) { line.append("\(name)=\(v)") }
func put(_ name: String, _ c: WColor) { put(name + ".r", c.r); put(name + ".g", c.g); put(name + ".b", c.b) }
func put(_ name: String, _ v: SIMD2<Double>) { put(name + ".x", v.x); put(name + ".y", v.y) }
func put(_ name: String, _ v: SIMD3<Double>) { put(name + ".x", v.x); put(name + ".y", v.y); put(name + ".z", v.z) }
func put(_ name: String, _ v: SIMD4<Double>) { put(name + ".x", v.x); put(name + ".y", v.y); put(name + ".z", v.z); put(name + ".w", v.w) }

func run(_ sc: Scenario) {
    setGrip(1); setSlip(0); setRunningLights(0); setRunningLightsAt(nil)
    let glue = WeatherGlue(runSeed: sc.runSeed, snowDay: sc.mode == "snowday", holiday: sc.mode == "snowday" || sc.holiday, pixelRatio: 2)
    glue.fastWeather = { sc.fast }
    let cars = (0..<4).map { _ in TestCar() }
    cars[2].isTruck = true
    var slipArg = 0.0
    glue.snowTracks = { glue.snow!.stamp(cars) }
    glue.taxiPlowed = { glue.snow!.trackAt(cars[0].x, cars[0].z) >= PLOWED }

    // The plow, driven by a scripted truck (cars[3]) on a Snow Day.
    var puffs = 0, puffSum = 0.0
    var plow: Plow? = nil
    if let snow = glue.snow {
        let p = Plow(rng: Rng(sc.runSeed + 359), snow: snow, blocked: { glue.plowCoverTooThin() })
        p.enterGuest = { cars[3] }
        p.nodes = (0..<12).map { XZ(x: Double($0 % 4) * 30 - 45, z: Double($0 / 4) * 40 - 40) }
        p.routeTo = { _, k in k % 3 != 0 }
        p.addSpray = { puff in puffs += 1; puffSum += puff.x + 2 * puff.z + 3 * puff.yaw + 5 * puff.scale + 7 * puff.drift }
        plow = p
    }
    var rink: Rink? = nil
    if sc.mode == "snowday" {
        rink = Rink(rng: Rng(sc.runSeed + 353), pondX: 12, pondZ: -30, ice: ICE, waterY: 0.367)
    }

    let frames = Int(jsRound(sc.seconds / DT))
    var t = 0.0
    var begun = false
    var prevTaxi = taxiAt(0)
    for frame in 0...frames {
        // The scripted world.
        let taxi = taxiAt(t)
        cars[0].x = taxi.x; cars[0].z = taxi.z; cars[0].yaw = taxi.yaw
        cars[1].x = -30 + 6 * t.truncatingRemainder(dividingBy: 10); cars[1].z = 20; cars[1].yaw = 0
        cars[1].crashed = t >= 50 && t < 60
        cars[2].x = 10; cars[2].z = 40 - 5 * t.truncatingRemainder(dividingBy: 16); cars[2].yaw = Double.pi / 2
        cars[2].parked = t >= 20 && t < 24
        cars[3].x = 40 * cos(t * 0.11); cars[3].z = 30 * sin(t * 0.11)
        cars[3].yaw = atan2(-30 * 0.11 * cos(t * 0.11), -40 * 0.11 * sin(t * 0.11))
        cars[3].crashed = t >= 100 && t < 101
        cars[3].hasRoute = true     // route-finding is the road network's: not traced
        let camera = WeatherCamera.looking(at: SIMD3(taxi.x, 0, taxi.z), halfHeight: HALF_H, aspect: ASPECT)

        if !begun && t >= 2 { begun = true; glue.begin(arcade: sc.mode == "arcade") }
        if sc.resetAt >= 0 && abs(t - sc.resetAt) < DT / 2 { glue.reset(); plow?.reset(); begun = false }
        if sc.resetAt >= 0 && !begun && t >= sc.resetAt + 3 { begun = true; glue.begin(arcade: sc.mode == "arcade") }
        // A blade ahead of the taxi for ten seconds: the plowed lane the taxi does not slip on.
        if let snow = glue.snow, t >= 90 && t < 100 { snow.plow(prevTaxi.x, prevTaxi.z, taxi.x, taxi.z, 2.5) }
        prevTaxi = taxi

        let look = glue.update(DT, camera: camera, taxi: XZ(x: taxi.x, z: taxi.z), viewH: VIEW_H, pixelRatio: 2)
        slipArg = slip
        plow?.update(DT)
        rink?.update(DT)
        t += DT

        if frame % EVERY != 0 { continue }
        line = []
        put("frame", frame)
        put("sunPosition", look.sunPosition); put("sunColor", look.sunColor); put("sunIntensity", look.sunIntensity)
        put("hemiSky", look.hemiSky); put("hemiGround", look.hemiGround); put("hemiIntensity", look.hemiIntensity)
        put("skyTop", look.skyTop); put("skyBottom", look.skyBottom)
        put("hazeColor", look.hazeColor); put("hazeNear", look.hazeNear); put("hazeFar", look.hazeFar)
        put("edgeFogColor", look.edgeFogColor); put("edgeFogSun", look.edgeFogSun)
        put("glossTop", look.glossTop); put("glossHorizon", look.glossHorizon); put("cloudTint", look.cloudTint)
        put("litLevel", look.litLevel); put("litTime", look.litTime); put("lampOverSnow", look.lampOverSnow)
        put("taxiHeadlights", look.taxiHeadlights); put("runningLevel", look.runningLevel)
        put("grip", roadGrip()); put("slip", slipArg); put("snowBand", look.snowBand)
        if look.rainEnabled {
            let c = look.clouds
            put("uCloudCover", c.uCloudCover); put("uCloudFloor", c.uCloudFloor); put("uCloudTime", c.uCloudTime)
            put("uCloudScale", c.uCloudScale); put("uCloudDrift", c.uCloudDrift)
            put("uCell", c.uCell); put("uCellEdge", c.uCellEdge); put("uCellTime", c.uCellTime)
            put("uCellShape", c.uCellShape); put("uCellLight", c.uCellLight); put("uCellFlash", c.uCellFlash)
            put("uRainWet", look.wet.uRainWet); put("uRainTime", look.wet.uRainTime); put("uRainGlint", look.wet.uRainGlint)
            put("uRainSheen", look.wet.uRainSheen); put("uRainGlintColor", look.wet.uRainGlintColor); put("uWetExtent", look.wet.uWetExtent)
            put("streak.uTime", look.streaks.uTime); put("streak.uCentre", look.streaks.uCentre); put("streak.uBox", look.streaks.uBox)
            put("streak.uFall", look.streaks.uFall); put("streak.uLen", look.streaks.uLen); put("streak.uWidth", look.streaks.uWidth)
            put("streak.uColor", look.streaks.uColor); put("streak.uOpacity", look.streaks.uOpacity); put("streak.count", look.streaks.instanceCount)
            put("splash.uTime", look.splashes.uTime); put("splash.uCentre", look.splashes.uCentre); put("splash.uBox", look.splashes.uBox)
            put("splash.uY", look.splashes.uY); put("splash.uRate", look.splashes.uRate); put("splash.uLife", look.splashes.uLife)
            put("splash.uSize", look.splashes.uSize); put("splash.uPixelRatio", look.splashes.uPixelRatio)
            put("splash.uColor", look.splashes.uColor); put("splash.uDensity", look.splashes.uDensity)
            put("shaft.uCentre", look.shafts.uCentre); put("shaft.uBox", look.shafts.uBox); put("shaft.uLen", look.shafts.uLen)
            put("shaft.uSunDir", look.shafts.uSunDir); put("shaft.uStrength", look.shafts.uStrength); put("shaft.uColor", look.shafts.uColor)
            put("ray.uLen", look.sunRays.uLen); put("ray.uStrength", look.sunRays.uStrength); put("ray.uCellDir", look.sunRays.uCellDir)
            put("ray.uHalfSpan", look.sunRays.uHalfSpan); put("ray.visible", look.sunRays.visible)
            put("lens.uTime", look.lens.uTime); put("lens.uAmount", look.lens.uAmount)
            put("rain.dark", glue.rain!.weather.dark); put("rain.rain", glue.rain!.weather.rain); put("rain.wet", glue.rain!.weather.wet)
            put("rain.centre", glue.rain!.centre)
            // The mirror's camera, off this frame's.
            let z = -camera.direction, x = camera.right, y = camera.up, p = camera.position
            let world = simd_double4x4(columns: (SIMD4(x.x, x.y, x.z, 0), SIMD4(y.x, y.y, y.z, 0), SIMD4(z.x, z.y, z.z, 0), SIMD4(p.x, p.y, p.z, 1)))
            let hw = camera.halfWidth, hh = camera.halfHeight, near = 0.1, far = 1000.0
            // three's makeOrthographic under WebGPU's [0, 1] depth.
            let proj = simd_double4x4(columns: (SIMD4(1 / hw, 0, 0, 0), SIMD4(0, 1 / hh, 0, 0), SIMD4(0, 0, -1 / (far - near), 0),
                                                SIMD4(0, 0, -near / (far - near), 1)))
            let m = Rain.mirrorCamera(cameraWorld: world, projection: proj)
            var vs = 0.0, ps = 0.0
            for c in 0..<4 { for r in 0..<4 { vs += m.view[c][r] * Double(c * 4 + r + 1); ps += m.projection[c][r] * Double(c * 4 + r + 1) } }
            put("mirror.view", vs); put("mirror.proj", ps)
        }
        if let s = glue.squall {
            put("squall.t", s.state.t); put("squall.clock", s.state.clock); put("squall.running", s.state.running)
            put("squall.crossing", s.state.crossing); put("squall.progress", s.state.progress); put("squall.maxWet", s.state.maxWet)
            put("squall.closed", s.state.closed); put("cell.x", s.cell.x); put("cell.z", s.cell.z); put("cell.on", s.cell.on)
            put("cell.dirX", s.cell.dirX); put("cell.dirZ", s.cell.dirZ); put("cell.strength", s.cell.strength)
            put("squall.wetAt", s.wetAt(taxi.x, taxi.z)); put("squall.rainAt", s.rainAt(taxi.x, taxi.z))
            put("squall.lightAt", s.lightAt(taxi.x, taxi.z)); put("squall.rainSoon", s.rainSoon(0, 0, 12))
            var ws = 0.0; var ts = 0
            let step = 170.0 / 96
            for j in 0..<96 { for i in 0..<96 { ws += s.wetAt((Double(i) + 0.5) * step - 85, (Double(j) + 0.5) * step - 85) } }
            for k in 0..<s.texData.count { ts += Int(s.texData[k]) * (k % 251 + 1) }
            put("squall.wetSum", ws); put("squall.texSum", ts)
            // A lamp at a fixed post, through the CPU twin of the shader's rule.
            let seed = litSeed(8.5, -12.25, at: 0.34)
            put("lit.on", litOn(at: 0.34, level: litLevelAt(8.5, -12.25, level: look.litLevel, squall: s), seed: seed, time: look.litTime))
            put("lit.onFlicker", litOn(at: 0.34, level: litLevelAt(8.5, -12.25, level: look.litLevel, squall: s), seed: 0.1, time: look.litTime))
        }
        if let l = glue.lightning {
            put("bolt.stormy", l.state.stormy); put("bolt.crossing", l.state.crossing); put("bolt.wait", l.state.wait)
            put("bolt.since", l.state.since); put("bolt.flash", l.state.flash); put("bolt.strikes", l.state.strikes)
            put("bolt.at.x", l.state.at.x); put("bolt.at.z", l.state.at.z)
            put("bolt.opacity", look.boltOpacity); put("bolt.visible", look.boltVisible)
            var ps = 0.0
            for k in 0..<l.positions.count { ps += Double(l.positions[k]) * Double(k % 7 + 1) }
            put("bolt.positions", ps)
        }
        if let w = glue.weatherTurn {
            put("turn.kind", WEATHER_KINDS.firstIndex(of: w.state.kind)!); put("turn.until", w.state.until); put("turn.clock", w.state.clock)
            put("turn.running", w.state.running); put("turn.snow", w.state.snow); put("turn.depth", w.state.depth)
            put("turn.closed", w.state.closed); put("turn.opened", w.state.opened)
            put("turn.front.x", w.state.front.x); put("turn.front.z", w.state.front.z); put("turn.coverAt", w.coverAt(taxi.x, taxi.z))
        }
        if let s = glue.snow {
            put("snow.t", s.state.t); put("snow.level", s.state.level); put("snow.fall", s.state.fall); put("snow.fallScale", s.state.fallScale)
            put("snow.stamps", s.state.stamps); put("uSnow", look.snow.uSnow); put("uSnowFront", look.snow.uSnowFront)
            put("uSnowColor", look.snow.uSnowColor)
            put("flake.uTime", look.snow.uTime); put("flake.uCentre", look.snow.uCentre); put("flake.uBox", look.snow.uBox)
            put("flake.uFall", look.snow.uFall); put("flake.uWind", look.snow.uWind); put("flake.uSize", look.snow.uSize)
            put("flake.uDensity", look.snow.uDensity); put("flake.uOpacity", look.snow.uOpacity); put("flake.uColor", look.snow.uColor)
            put("flake.uClear", look.snow.uClear)
            var sum = 0, wsum = 0
            for k in 0..<s.data.count where s.data[k] != 0 { sum += Int(s.data[k]); wsum += Int(s.data[k]) * (k % 251 + 1) }
            put("snow.dataSum", sum); put("snow.dataHash", wsum); put("snow.uploads", s.uploadVersion)
            put("snow.trackAt", s.trackAt(taxi.x, taxi.z))
        }
        if let p = plow {
            put("plow.working", p.state.phase == "working"); put("plow.wait", p.state.wait); put("plow.fade", p.state.fade)
            put("plow.cleared", p.state.cleared); put("plow.sprayDue", p.state.sprayDue); put("plow.puffs", p.state.puffs)
            put("plow.puffCalls", puffs); put("plow.puffSum", puffSum)
            put("plow.shell", p.shellVisible); put("plow.beacon", p.beaconVisible)
        }
        if let r = rink {
            for (i, sk) in r.skaters.enumerated() {
                put("sk\(i).s", sk.s); put("sk\(i).speed", sk.speed); put("sk\(i).phase", sk.phase); put("sk\(i).lean", sk.lean)
                put("sk\(i).x", sk.x); put("sk\(i).z", sk.z); put("sk\(i).yaw", sk.yaw); put("sk\(i).kid", sk.kid)
            }
            put("ice.hx", ICE.hx); put("ice.hz", ICE.hz); put("ice.rc", ICE.rc)
        }
        if glue.holiday {
            put("holiday.tint", look.holidayTint)
        }
        out += line.joined(separator: " ") + "\n"
    }
}

let want = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "story"
guard let sc = scenarios.first(where: { $0.name == want }) else {
    FileHandle.standardError.write("scenarios: \(scenarios.map { $0.name }.joined(separator: " "))\n".data(using: .utf8)!)
    exit(1)
}
run(sc)
FileHandle.standardOutput.write(out.data(using: .utf8)!)
