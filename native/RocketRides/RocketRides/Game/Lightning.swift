import Foundation
import simd

// game/lightning.js: lightning in the squall. Each crossing rolls once, at CHANCE, whether it is a
// thunderstorm; a stormy one strikes every 3-9 s while its cell is at 70% strength or more.
// File for file. The flash is a uniform (`uCellFlash`, Render/Weather/Cell.metal); the bolt is a
// ribbon whose vertices are rebuilt per strike (`positions`, for the renderer to upload).

/// The share of crossings that are thunderstorms.
let LIGHTNING_CHANCE = 0.4
/// Seconds between strikes while the storm is overhead.
let LIGHTNING_GAP_MIN = 3.0
let LIGHTNING_GAP_MAX = 9.0
/// No strikes until the cell is this far up to strength, so none over the corner it fades in beside.
private let MIN_STRENGTH = 0.7
/// One strike: the return stroke, then weaker restrikes. `[seconds in, peak]`; each decays over STROKE_FALL.
let LIGHTNING_STROKES: [(Double, Double)] = [(0, 1), (0.09, 0.55), (0.22, 0.8)]
private let STROKE_FALL = 0.06
/// How long the bolt itself shows.
let BOLT_LIFE = 0.3
private let BOLT_TOP = 46.0
private let BOLT_W = 0.8
private let SEGS = 14
private let FORK_SEGS = 6

/// The light of a strike `s` seconds after it began, 0..1.
func strikeLevel(_ s: Double) -> Double {
    var level = 0.0
    for (at, peak) in LIGHTNING_STROKES {
        if s < at { continue }
        level = max(level, peak * exp(-(s - at) / STROKE_FALL))
    }
    return level
}

final class Lightning {
    struct State {
        /// Whether the crossing under way is a thunderstorm.
        var stormy = false
        var crossing = -1
        /// Seconds to the next strike, and since the last one began (infinity: none yet).
        var wait = 0.0
        var since = Double.infinity
        /// The flash, 0..1, for `uCellFlash`.
        var flash = 0.0
        var strikes = 0
        /// Where the last bolt came down.
        var at = XZ(x: 0, z: 0)
    }
    private(set) var state = State()
    private let squall: Squall
    private let rng: Rng

    /// The bolt: `quads * 6` vertices, xyz each, world space, non-indexed (lightning.js L71).
    /// LOOK: unlit, `PALETTE.lightningBolt` (#E4E2FF), additive, depthWrite off, double-sided,
    /// unfogged and ungraded (`toneMapped: false`), renderOrder 5, never culled. The kit names the
    /// mesh `lightning-bolt` (added to the web source); its geometry is this array, re-uploaded
    /// when `boltVersion` moves.
    static let quads = SEGS + FORK_SEGS
    private(set) var positions = [Float](repeating: 0, count: Lightning.quads * 6 * 3)
    /// Bumped once per rebuilt bolt (`geometry.attributes.position.needsUpdate`).
    private(set) var boltVersion = 0
    /// `material.opacity` and `bolt.visible`.
    private(set) var boltOpacity = 0.0
    private(set) var boltVisible = false

    private var view = simd_normalize(SIMD3<Double>(-1, -1, -1))
    private var q = 0

    /// `rng` is `makeRng(runSeed + 739)` (main.js L661).
    init(squall: Squall, rng: Rng) {
        self.squall = squall
        self.rng = rng
    }

    /// One quad from `a` to `b`, its width the segment crossed with the view, so it never shows edge on.
    private func quad(_ a: SIMD3<Double>, _ b: SIMD3<Double>, _ wa: Double, _ wb: Double) {
        var side = simd_cross(b - a, view)
        if simd_length_squared(side) < 1e-9 { side = SIMD3(1, 0, 0) }
        let l = simd_length(side)
        side = side / (l == 0 ? 1 : l)
        let o = q * 18
        let ax = side.x * wa, az = side.z * wa, ay = side.y * wa
        let bx = side.x * wb, bz = side.z * wb, by = side.y * wb
        let v: [Double] = [
            a.x - ax, a.y - ay, a.z - az, a.x + ax, a.y + ay, a.z + az, b.x + bx, b.y + by, b.z + bz,
            a.x - ax, a.y - ay, a.z - az, b.x + bx, b.y + by, b.z + bz, b.x - bx, b.y - by, b.z - bz,
        ]
        for i in 0..<18 { positions[o + i] = Float(v[i]) }
        q += 1
    }

    private func lerp3(_ a: SIMD3<Double>, _ b: SIMD3<Double>, _ u: Double) -> SIMD3<Double> {
        SIMD3(a.x + (b.x - a.x) * u, a.y + (b.y - a.y) * u, a.z + (b.z - a.z) * u)
    }

    /// A jagged channel of `n` quads from `from` to `to`, tapering from `w0` to `w1`.
    private func channel(_ from: SIMD3<Double>, _ to: SIMD3<Double>, _ n: Int, _ w0: Double, _ w1: Double, _ jag: Double) {
        var prev = from
        for i in 1...n {
            let u = Double(i) / Double(n)
            var p = lerp3(from, to, u)
            if i < n {
                p.x += (rng.next() - 0.5) * jag
                p.z += (rng.next() - 0.5) * jag
            }
            quad(prev, p, wLerp(w0, w1, Double(i - 1) / Double(n)), wLerp(w0, w1, u))
            prev = p
        }
    }

    /// `cameraDirection` is `camera.getWorldDirection()`: where the camera looks, unit length.
    private func build(_ x: Double, _ z: Double, _ cameraDirection: SIMD3<Double>?) {
        if let cameraDirection { view = cameraDirection }
        q = 0
        let tx = x + (rng.next() - 0.5) * 12
        let tz = z + (rng.next() - 0.5) * 12
        let top = SIMD3(tx, BOLT_TOP, tz)
        let ground = SIMD3(x, 0, z)
        channel(top, ground, SEGS, BOLT_W, BOLT_W * 0.6, 3.2)
        // A fork a third of the way down, to nowhere in particular.
        let from = lerp3(top, ground, 0.33)
        let ex = (rng.next() - 0.5) * 16
        let ey = -14 - rng.next() * 8
        let ez = (rng.next() - 0.5) * 16
        let end = from + SIMD3(ex, ey, ez)
        channel(from, end, FORK_SEGS, BOLT_W * 0.6, 0.05, 2.2)
        boltVersion += 1
    }

    private func strikeNow(_ cameraDirection: SIMD3<Double>?) {
        let cell = squall.cell
        // Somewhere in the core, where the downpour is.
        let a = rng.next() * Double.pi * 2
        let d = rng.next().squareRoot() * cell.r * 0.8
        state.at.x = cell.x + cos(a) * d
        state.at.z = cell.z + sin(a) * d
        state.since = 0
        state.strikes += 1
        build(state.at.x, state.at.z, cameraDirection)
    }

    @discardableResult
    func update(_ dt: Double, cameraDirection: SIMD3<Double>? = nil) -> State {
        let cell = squall.cell
        let crossing = squall.state.crossing
        if crossing != state.crossing {
            state.crossing = crossing
            state.stormy = crossing >= 0 && rng.next() < LIGHTNING_CHANCE
            state.wait = LIGHTNING_GAP_MIN + rng.next() * (LIGHTNING_GAP_MAX - LIGHTNING_GAP_MIN)
        }
        let overhead = state.stormy && cell.on && cell.strength >= MIN_STRENGTH
        if overhead {
            state.wait -= dt
            if state.wait <= 0 {
                strikeNow(cameraDirection)
                state.wait = LIGHTNING_GAP_MIN + rng.next() * (LIGHTNING_GAP_MAX - LIGHTNING_GAP_MIN)
            }
        }
        state.since += dt
        state.flash = strikeLevel(state.since)
        let life = state.since < BOLT_LIFE ? max(0, 1 - state.since / BOLT_LIFE) : 0
        boltOpacity = life * min(1, 0.35 + state.flash)
        boltVisible = life > 0
        return state
    }

    /// Strike now, wherever the cell is (`__taxi.lightning.strike()`).
    func strike(cameraDirection: SIMD3<Double>? = nil) { if squall.cell.on { strikeNow(cameraDirection) } }

    /// No strike in the air, for a run starting again.
    func reset() {
        state.since = .infinity
        state.flash = 0
        boltVisible = false
        boltOpacity = 0
    }
}
