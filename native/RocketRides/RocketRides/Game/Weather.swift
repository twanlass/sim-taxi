import Foundation

// game/weather.js: an Arcade run's weather, a chain of rolled spells (sun, squall, snow).
// File for file; the clock only runs in Arcade (`beginWeatherTurn`, main.js L994). In Story the
// turn exists, never begins, and answers its idle state every frame.

let WEATHER_KINDS = ["sun", "squall", "snow"]
/// What follows each kind, as weights in `KINDS` order (untuned first guesses, as on the web).
let WEATHER_NEXT: [String: [Double]] = [
    "sun": [0.45, 0.4, 0.15],
    "squall": [0.5, 0.3, 0.2],
    "snow": [0.6, 0.3, 0.1],
]
let SPELL_MIN = 70.0
let SPELL_MAX = 130.0
/// A snow spell's own length: long enough to finish building.
let SNOW_MIN = 180.0
let SNOW_MAX = 240.0
/// Seconds for the snowstorm's sky, flakes and lights to come in, and to go.
let SNOW_IN = 30.0
let SNOW_OUT = 12.0
/// How fast the snow's edge travels out from where it starts, units a second.
let SNOW_SPREAD = 2.4
/// How fast it deepens where it has been lying, per second of snowfall.
let SNOW_RATE = 0.0035
/// The depth a snow opens on: still nothing to see, but not 45 s of flakes over bare ground first.
let SNOW_LAID = 0.15
let SNOW_COVER_MAX = 1.1
let SNOW_MELT = 0.012
private let START_OUT = 0.7
/// Santa's snow (`snowIn`): the depth builds this many times faster and the sky comes in over
/// `RUSH_SKY` seconds, so it builds through the break and the collecting.
private let RUSH = 3.5
private let RUSH_SKY = 9.0
private let DEPTH_MAX = SNOW_COVER_MAX + (SNOW_RATE / SNOW_SPREAD) * 2 * hypot(HALF_SPAN_X, HALF_SPAN_Z)
/// The Settings page's hidden Fast weather row: the clock at 4x.
let WEATHER_FAST = 4.0

/// The cover at a point: the depth at the start less what the distance has not had time to lay.
/// One line serves the shader and the CPU (`uSnow.x - uSnowFront.z * distance`, capped).
func coverAt(_ front: XZ, _ depth: Double, _ x: Double, _ z: Double) -> Double {
    let d = depth - (SNOW_RATE / SNOW_SPREAD) * hypot(x - front.x, z - front.z)
    return min(SNOW_COVER_MAX, max(0, d))
}

final class WeatherTurn {
    struct State {
        /// The spell under way, one of `WEATHER_KINDS`.
        var kind = "sun"
        /// Seconds on the clock when it runs out.
        var until = 0.0
        var clock = 0.0
        var running = false
        /// 0..1: the snowstorm's sky, flakes and lights, city-wide.
        var snow = 0.0
        /// The depth at the snow's start: what the shader's `uSnow.x` is handed.
        var depth = 0.0
        /// No new squall cell.
        var closed = false
        /// How many times a squall spell has begun this run.
        var opened = 0
        var front = XZ(x: 0, z: 0)
        /// A snow spell called in for Santa (`snowIn`): it builds at `RUSH` times the rate.
        var rush = false
    }
    private(set) var state = State()
    var front: XZ { state.front }
    private let fast: () -> Bool
    private let pick: () -> Double
    private let kind: String?

    /// `pick` is `() => weatherRng.next()` with `weatherRng = makeRng(runSeed + 367)` (main.js L608).
    init(fast: @escaping () -> Bool = { false }, pick: @escaping () -> Double, kind: String? = nil) {
        self.fast = fast
        self.pick = pick
        self.kind = kind
        first()
    }

    private func choose(_ weights: [Double]) -> String {
        var r = pick()
        for i in 0..<WEATHER_KINDS.count {
            r -= weights[i]
            if r < 0 { return WEATHER_KINDS[i] }
        }
        return WEATHER_KINDS[WEATHER_KINDS.count - 1]
    }

    /// Where a snow starts: 0.7 of the way out toward one of the four corners.
    private func aim() {
        let k = Int((pick() * 4).rounded(.down)) % 4
        state.front.x = ((k & 1) != 0 ? 1 : -1) * HALF_SPAN_X * START_OUT
        state.front.z = ((k & 2) != 0 ? 1 : -1) * HALF_SPAN_Z * START_OUT
    }

    private func start(_ next: String) {
        let was = state.kind
        state.kind = next
        let (lo, hi) = next == "snow" ? (SNOW_MIN, SNOW_MAX) : (SPELL_MIN, SPELL_MAX)
        state.until = state.clock + lo + pick() * (hi - lo)
        // A fresh start only on bare ground: snow coming back builds on what is still lying.
        if next == "snow" && state.depth <= 0 { aim() }
        if next == "squall" && was != "squall" { state.opened += 1 }
        state.rush = false
    }

    private func step(_ dt: Double) {
        state.clock += dt
        if state.clock >= state.until { start(choose(WEATHER_NEXT[state.kind]!)) }
        let snowing = state.kind == "snow"
        state.depth = snowing ? min(DEPTH_MAX, max(SNOW_LAID, state.depth) + (state.rush ? SNOW_RATE * RUSH : SNOW_RATE) * dt) : max(0, state.depth - SNOW_MELT * dt)
        state.snow = snowing ? min(1, state.snow + dt / (state.rush ? RUSH_SKY : SNOW_IN)) : max(0, state.snow - dt / SNOW_OUT)
        state.closed = state.kind != "squall"
    }

    private func first() {
        state.clock = 0
        state.depth = 0
        state.snow = 0
        state.opened = 0
        state.closed = false
        state.kind = "sun"
        if let kind, WEATHER_KINDS.contains(kind) { start(kind) } else { start(choose([1.0 / 3, 1.0 / 3, 1.0 / 3])) }
        aim()
    }

    @discardableResult
    func update(_ dt: Double) -> State {
        if state.running { step(dt * (fast() ? WEATHER_FAST : 1)) }
        return state
    }

    /// The cover at a point now: the grip under the taxi.
    func coverAt(_ x: Double, _ z: Double) -> Double { RocketRidesCoverAt(state.front, state.depth, x, z) }

    /// Start the clock: the taxi is on the road. Idempotent.
    func begin() {
        if state.running { return }
        state.running = true
        state.closed = state.kind != "squall"
    }

    /// Snow now, for Santa: a snow spell of at least `hold` seconds that builds `RUSH` times as fast.
    /// A spell already snowing keeps its corner and is only lengthened and hurried.
    func snowIn(_ hold: Double = 60) {
        if state.kind != "snow" { start("snow") }
        state.until = max(state.until, state.clock + hold)
        state.rush = true
        state.closed = true
    }

    /// Clock stopped, bare ground and a fresh first roll, for the next run.
    func reset() {
        state.running = false
        first()
    }

    /// Step the clock forward to `t` (`?weatherat=`, for looking at a moment).
    func seek(_ t: Double) {
        state.running = true
        while state.clock < t { step(min(0.5, t - state.clock)) }
        state.closed = state.kind != "squall"
    }
}

/// The free function under a second name, so the method of the same name can call it.
@inline(__always) private func RocketRidesCoverAt(_ front: XZ, _ depth: Double, _ x: Double, _ z: Double) -> Double {
    coverAt(front, depth, x, z)
}
