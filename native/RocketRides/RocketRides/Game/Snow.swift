import Foundation
import simd

// game/snow.js: the snowstorm. The cover's depth, the tyre-track map (painted on the CPU), the
// flakes' uniforms and the storm's grade. File for file. The cover's shader is
// Render/Weather/SnowCover.metal (util/gpusnow.js), the flakes' Render/Weather/SnowFall.metal
// (game/gpusnowfall.js).
//
// Two lives on the default path:
//  - Story's Sunday (`snowDay`): `createSnow({ pin: null })`, cover opening on START and building.
//  - every other run: `createSnow({ held: true })`, bare and still until Arcade's weather turn
//    writes `state.level` and `state.fallScale` (main.js L971).

/// Brakes at full cover: `setGrip(lerp(1, GRIP, cover))`.
let SNOW_GRIP = 0.55
/// A Snow Day's opening cover, and the seconds of full snowfall that add 1 to it.
private let START = 0.6
private let BUILD = 150.0
private let LEVEL_MAX = 1.1
/// The track map: a square of ground centred on the origin, out past the ring road to everywhere a
/// wheel can get to (`EDGE_REACH`), since the texture clamps and would streak a track off its edge.
let TRACK_RES = 704
let TRACK_EXTENT = MAX_SPAN + 2 * (EDGE_REACH + 3)
private let TEXEL = TRACK_EXTENT / Double(TRACK_RES)
/// A tread's width, in units.
private let TREAD = 0.5
/// Seconds of full snowfall for a track to fill back in.
let SNOW_REFILL = 60.0
/// The map goes to the GPU at most this often.
private let UPLOAD = 1.0 / 12
/// A wheel that moved further than this in a frame was respawned, not driven.
private let JUMP = 4.0
/// The axles, as a share of the body's length either side of its middle; half the track width.
private let AXLE = 0.31
private let HALF_TRACK = 0.7
let SNOW_FLAKES = 9000
private let BOX = SIMD3<Double>(140, 45, 140)
private let FALL = 3.4
private let WIND = SIMD2<Double>(2.6, 1.3)
private let FLAKE_SIZE = 0.24
private let FLAKE_OPACITY = 0.9
/// The clearing round the taxi: the flakes fade to CLEAR_KEEP of their alpha within CLEAR_IN of
/// the frame's shorter half-side, and are back to full by SNOW_CLEAR_OUT.
let CLEAR_IN = 0.3
let SNOW_CLEAR_OUT = 0.8
let CLEAR_KEEP = 0.15
/// The city's lights under a snowstorm (`setCityLights`), the route band's opacity, the haze.
let SNOW_DARK = 0.42
let SNOW_ROUTE_OPACITY = 0.62
let SNOW_HAZE = 0.3

/// `SNOW_UNIFORMS` (util/geo.js L1057) and the flakes' own bag (snow.js L231).
struct SnowUniforms: Equatable {
    /// x the cover 0..~1.1; y 1 while the track map is live; z the side of the map's square; w unused.
    var uSnow = SIMD4<Double>(0, 0, 160, 0)
    var uSnowColor = WColor(hex: WPalette.snowCover)
    /// A spreading snow: xy where it started, z the depth lost per unit away, w the deepest it gets.
    var uSnowFront = SIMD4<Double>(0, 0, 0, 1.1)
    // tSnowTracks: `Snow.data`, R8, linear filter, re-uploaded when `uploadVersion` moves.
    var uTime = 0.0
    var uCentre = SIMD3<Double>()
    var uBox = BOX
    var uFall = FALL
    var uWind = WIND
    var uSize = FLAKE_SIZE
    var uDensity = 1.0
    var uOpacity = FLAKE_OPACITY
    /// Display values, dimmed with the light.
    var uColor = WColor(hex: WPalette.snowFlake)
    /// The taxi's view-space x, y, then the two radii in view units (z 0: none).
    var uClear = SIMD4<Double>(0, 0, 0, 1)
}

/// What `stamp` reads of a car (sim/traffic.js's car object). `Car` conforms as it stands.
protocol SnowTreader: AnyObject {
    var x: Double { get }
    var z: Double { get }
    var yaw: Double { get }
    var isTruck: Bool { get }
    var crashed: Bool { get }
    var parked: Bool { get }
}
extension Car: SnowTreader {}

final class Snow {
    struct State {
        var t = 0.0
        var level: Double
        var fall = 1.0
        /// The share of the fall that is coming down at all: 1 on a Snow Day, eased in by the weather.
        var fallScale: Double
        var pinned: Bool
        var held: Bool
        var stamps = 0
    }
    var state: State
    private(set) var uniforms = SnowUniforms()
    /// The track map, one byte a texel, row j (z) by column i (x).
    private(set) var data = [UInt8](repeating: 0, count: TRACK_RES * TRACK_RES)
    /// Bumped when the map should go to the GPU (`texture.needsUpdate`).
    private(set) var uploadVersion = 0
    private let clear: Bool
    private var dirty = false
    private var sinceUpload = 0.0
    private var refillDebt = 0.0
    private(set) var centre = SIMD3<Double>()
    private var last: [ObjectIdentifier: [Float]] = [:]
    private var wheels = [Float](repeating: 0, count: 8)

    private let top = WColor(hex: WPalette.snowSkyTop)
    private let bottom = WColor(hex: WPalette.snowSkyBottom)
    private let sun = WColor(hex: WPalette.snowSun)
    private let hemiSky = WColor(hex: WPalette.snowHemiSky)
    private let hemiGround = WColor(hex: WPalette.snowHemiGround)

    /// `pin`: hold the cover at this depth (`?snow=0.8`, a still: nil on the default path).
    init(pin: Double? = nil, held: Bool = false, clear: Bool = true) {
        state = State(level: held ? 0 : pin ?? START, fallScale: held ? 0 : 1, pinned: pin != nil, held: held)
        self.clear = clear
        uniforms.uSnow = SIMD4(state.level, 1, TRACK_EXTENT, 0)
    }

    private func toTexel(_ w: Double) -> Double { (w / TRACK_EXTENT + 0.5) * Double(TRACK_RES) - 0.5 }

    /// One tread from (ax, az) to (bx, bz): a soft-edged capsule, max-blended into the map. Never the
    /// outermost texels, which the clamped texture draws to the horizon.
    private func tread(_ ax: Double, _ az: Double, _ bx: Double, _ bz: Double, _ width: Double = TREAD) {
        let r = width / 2 / TEXEL
        let x0 = toTexel(ax), z0 = toTexel(az), x1 = toTexel(bx), z1 = toTexel(bz)
        func lo(_ a: Double, _ b: Double) -> Int { Int(max(1, (min(a, b) - r - 1).rounded(.down))) }
        func hi(_ a: Double, _ b: Double) -> Int { Int(min(Double(TRACK_RES - 2), (max(a, b) + r + 1).rounded(.up))) }
        let dx = x1 - x0, dz = z1 - z0
        let len2 = dx * dx + dz * dz
        let jLo = lo(z0, z1), jHi = hi(z0, z1), iLo = lo(x0, x1), iHi = hi(x0, x1)
        if jLo > jHi || iLo > iHi { return }
        for j in jLo...jHi {
            for i in iLo...iHi {
                let u = len2 > 0 ? min(1, max(0, ((Double(i) - x0) * dx + (Double(j) - z0) * dz) / len2)) : 0
                let d = hypot(Double(i) - (x0 + u * dx), Double(j) - (z0 + u * dz))
                let v = min(1, max(0, r + 0.5 - d))
                if v <= 0 { continue }
                let k = j * TRACK_RES + i
                let byte = UInt8(jsRound(255 * v))
                if byte > data[k] {
                    data[k] = byte
                    dirty = true
                }
            }
        }
    }

    /// Press this frame's tyre tracks: a tread from where each wheel was to where it is. Crashed,
    /// parked and airborne cars leave nothing (`airborne`: `airborneHeight`, sim/traffic.js).
    func stamp(_ cars: [SnowTreader], airborne: (SnowTreader) -> Double = { _ in 0 }, lift: (SnowTreader) -> Double = { _ in 0 }) {
        for car in cars {
            let id = ObjectIdentifier(car)
            if car.crashed || car.parked || airborne(car) > 0.1 || lift(car) > 0.3 {
                last[id] = nil
                continue
            }
            let half = (car.isTruck ? 5.6 : 3.4) * AXLE
            let fx = cos(car.yaw), fz = -sin(car.yaw)
            let rx = sin(car.yaw), rz = cos(car.yaw)
            var n = 0
            for along in [half, -half] {
                for side in [HALF_TRACK, -HALF_TRACK] {
                    wheels[n] = Float(car.x + fx * along + rx * side); n += 1
                    wheels[n] = Float(car.z + fz * along + rz * side); n += 1
                }
            }
            let prev = last[id]
            if let prev, hypot(Double(prev[0]) - Double(wheels[0]), Double(prev[1]) - Double(wheels[1])) < JUMP {
                var w = 0
                while w < 8 {
                    tread(Double(prev[w]), Double(prev[w + 1]), Double(wheels[w]), Double(wheels[w + 1]))
                    w += 2
                }
                state.stamps += 1
            }
            last[id] = wheels
        }
    }

    /// How deep the track is at a world point, 0..1.
    func trackAt(_ x: Double, _ z: Double) -> Double {
        let i = Int(jsRound(toTexel(x))), j = Int(jsRound(toTexel(z)))
        if i < 0 || j < 0 || i >= TRACK_RES || j >= TRACK_RES { return 0 }
        return Double(data[j * TRACK_RES + i]) / 255
    }

    /// Snowfall fills the tracks back in: a whole number of bytes at a time, the rest carried.
    private func refill(_ dt: Double) {
        refillDebt += (255 * dt * state.fall) / SNOW_REFILL
        if refillDebt < 1 { return }
        let step = Int(refillDebt.rounded(.down))
        refillDebt -= Double(step)
        var changed = false
        data.withUnsafeMutableBufferPointer { p in
            for k in 0..<p.count {
                let v = Int(p[k])
                if v != 0 {
                    p[k] = v > step ? UInt8(v - step) : 0
                    changed = true
                }
            }
        }
        if changed { dirty = true }
    }

    /// The storm's grade, for `daylight.setGrade`: a pale low overcast. `mix` eases it in (game/weather.js).
    func grade(_ look: inout DayLook, _ mix: Double = 1) {
        if mix <= 0 { return }
        let bright = min(1, look.fill / 1.2)
        let sky = (0.3 + 0.7 * bright) * 0.85
        look.top = look.top.lerp(top.multiplyScalar(sky), 0.7 * mix)
        look.bottom = look.bottom.lerp(bottom.multiplyScalar(sky), 0.7 * mix)
        look.sun = look.sun.lerp(sun, 0.5 * mix)
        look.hemiSky = look.hemiSky.lerp(hemiSky.multiplyScalar(sky), 0.65 * mix)
        look.hemiGround = look.hemiGround.lerp(hemiGround.multiplyScalar(sky), 0.7 * mix)
        look.power *= 1 - 0.58 * mix
        look.fill *= 1 - 0.05 * mix
    }

    /// Gusts thin the fall to a flurry and back, on two slow unrelated sines.
    private func gust(_ t: Double) -> Double { wClamp(0.62 + 0.38 * sin(t * 0.09) * sin(t * 0.037 + 1.3), 0.3, 1) }

    /// `light`: how bright a flake is (main.js: `clamp(0.35 + 0.5 * hemi.intensity + 0.1 * sun.intensity, 0.35, 1)`).
    /// `taxi`: the clearing's middle. `viewH`: the viewport's height in CSS px (`viewport.height()`).
    func update(_ dt: Double, _ camera: WeatherCamera? = nil, _ light: Double = 1, _ taxi: XZ? = nil, _ viewH: Double = 0) {
        state.t += dt
        state.fall = (state.pinned ? 1 : gust(state.t)) * state.fallScale
        if !state.pinned && !state.held { state.level = min(LEVEL_MAX, state.level + (dt * state.fall) / BUILD) }
        uniforms.uSnow.x = state.level
        refill(dt)
        sinceUpload += dt
        if dirty && sinceUpload >= UPLOAD {
            uploadVersion += 1
            dirty = false
            sinceUpload = 0
        }
        uniforms.uTime = state.t
        uniforms.uDensity = state.fall
        uniforms.uColor = WColor(hex: WPalette.snowFlake).convertLinearToSRGB().multiplyScalar(light)
        if let camera {
            let camDir = camera.direction
            if abs(camDir.y) > 1e-4 { centre = camera.position + camDir * (-camera.position.y / camDir.y) }
            uniforms.uCentre = centre
        }
        if clear, let taxi, let camera {
            let v = camera.viewXY(SIMD3(taxi.x, 1, taxi.z))
            let half = min(2 * camera.halfWidth, 2 * camera.halfHeight) / 2
            uniforms.uClear = SIMD4(v.x, v.y, CLEAR_IN * half, SNOW_CLEAR_OUT * half)
        } else { uniforms.uClear.z = 0 }
        // A flake keeps the px it measures on a portrait phone at play zoom, at any zoom.
        if clear, viewH > 0, let camera {
            uniforms.uSize = FLAKE_SIZE * PHONE_PX_PER_UNIT * ((2 * camera.halfHeight) / viewH)
        } else { uniforms.uSize = FLAKE_SIZE }
    }

    /// A swath `width` across, cleared to the slush a tread leaves: the snowplow's blade.
    func plow(_ ax: Double, _ az: Double, _ bx: Double, _ bz: Double, _ width: Double) { tread(ax, az, bx, bz, width) }

    /// `SNOW_UNIFORMS.uSnowFront.value.set(...)`, main.js L972.
    func setFront(_ x: Double, _ z: Double, _ slope: Double, _ cap: Double) { uniforms.uSnowFront = SIMD4(x, z, slope, cap) }

    /// Back to bare ground with nothing falling: a held snow, for the next run.
    func reset() {
        state.level = 0
        state.fallScale = 0
        uniforms.uSnow.x = 0
        for k in 0..<data.count { data[k] = 0 }
        dirty = true
    }

    /// Fill every track in at once.
    func clearTracks() {
        for k in 0..<data.count { data[k] = 0 }
        dirty = true
    }
}
