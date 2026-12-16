import Foundation

// game/citylights.js: the lights weather switches on. Lit windows, street lamps, the taxi's
// headlights.
//
// What is ported here is everything that changes over time: the city-wide level and the flicker
// clock (`setCityLights`), and the rule that turns a level into one light's brightness
// (`litLevelAt`, `litOn`), as a CPU twin of the shader in Render/Weather/CityLights.metal
// (game/gpulit.js), for the integrator's checks and for anything that wants to ask whether a lamp
// is lit.
//
// What is NOT ported, because it is static geometry the bake carries: `litWindows`
// (seed + 391), `streetLamps` (seed + 392), `switchedLights` (the depot's windows), `entrances`,
// `lampKeepOff`. They build four meshes, `litWindows`, `lampHeads`, `lampPools` (instanced) and
// `depotWindows`, each with two vertex attributes the shader cannot do without:
//   - `aLitAt`  (float): this light's threshold, the level at which it comes on;
//   - `aLitXZ`  (vec2):  its anchor in the world (a pane's centre, a lamp's post), where the level
//     is read. Per anchor, never per vertex: read per corner, every window wiped on from one side.
// On `lampPools` both are per INSTANCE. See Render/Weather/README.md for what the bake must carry.

/// `LIT_RAMP`, `FLICKER_SHARE`, `FLICKER_SPAN` (citylights.js L62-70).
let LIT_RAMP = 0.08
/// A quarter of the lights sputter for the first 0.14 past their threshold.
let FLICKER_SHARE = 0.25
let FLICKER_SPAN = 0.14
/// When each kind of pane comes on, as a range of the level (`LIT_AT`), and the lamps' (L466).
let LIT_AT: [String: (Double, Double)] = ["punched": (0.2, 0.92), "ribbon": (0.25, 0.95), "shop": (0.08, 0.5)]
let LAMP_LIT_AT = (0.28, 0.5)
/// The lamp pool: an additive disc of this radius at this height, `PALETTE.lampPool` at 0.45.
let LAMP_POOL_R = 3.4
let LAMP_POOL_Y = 0.026
let LAMP_POOL_STRENGTH = 0.45
/// `SNOW_LAMP` (util/geo.js L1089): what the additive lamps on the ground are worth over snow.
private let SNOW_LAMP = 0.3

/// `LIT_LEVEL` and `LIT_TIME`: one shared uniform pair for every switched light.
struct CityLights: Equatable {
    /// `uLitLevel`. Starts at 1: a bare `?rain` has them all on. The squall sets 0 every frame.
    var level = 1.0
    /// `uLitTime`: the flicker's clock, advanced by the game's `dt` so a paused game holds it.
    var time = 0.0
    /// `lampSnow` (util/geo.js L1092): how far the snow is in, for the lamps. nil until set.
    var lampSnow: Double?
    /// Whether this page load is a Snow Day (`snowEnabled`, util/geo.js `setSnow`).
    var snowEnabled = false

    /// `setCityLights(level, dt)`.
    mutating func setCityLights(_ level: Double, _ dt: Double = 0) {
        self.level = level
        time += dt
    }
    /// `setLampSnow(v)`.
    mutating func setLampSnow(_ v: Double) { lampSnow = v }
    /// `lampOverSnow()`: the multiplier on every `lampStrength(base)` uniform (headlight cones,
    /// lamp pools, the L train's and the helicopter's beams).
    func lampOverSnow() -> Double { 1 - (1 - SNOW_LAMP) * (lampSnow ?? (snowEnabled ? 1 : 0)) }
}

private func cloudHash(_ x: Double, _ y: Double) -> Double { wFract(sin(x * 127.1 + y * 311.7) * 43758.5453) }

/// `litLevelAt(xz)`: the larger of the city-wide level and the squall's shade where the light stands.
func litLevelAt(_ x: Double, _ z: Double, level: Double, squall: Squall?) -> Double {
    max(level, squall?.lightAt(x, z) ?? 0)
}

/// `litOn(at, level, seed)`: one light's brightness, 0..1. `seed` is
/// `cloudHash(litXZ * 0.731 + aLitAt * 13.7)`, which `litSeed` answers.
func litOn(at: Double, level: Double, seed: Double, time: Double) -> Double {
    var on = wSmooth(at, at + LIT_RAMP, level)
    if seed < FLICKER_SHARE {
        let w = wClamp((level - at) / FLICKER_SPAN, 0, 1)
        let n = cloudHash((time * 13.0 + seed * 40.0).rounded(.down), seed * 97.0)
        on *= n >= 0.7 * (1.0 - w) ? 1 : 0
    }
    return on
}
func litSeed(_ x: Double, _ z: Double, at: Double) -> Double { cloudHash(x * 0.731 + at * 13.7, z * 0.731 + at * 13.7) }

/// `createTaxiHeadlights().setLevel(level)` (citylights.js L530): every child of the
/// `taxiHeadlights` group (the two cones, then the pods' group) is scaled by the level and hidden
/// at 0. Pose: `for part in kit.children(of: "taxiHeadlights") { part.scale = level; part.visible = level > 0 }`.
struct TaxiHeadlightsPose: Equatable {
    var scale = 0.0
    var visible = false
    init(level: Double = 0) { scale = level; visible = level > 0 }
}
