import Foundation

// game/squall.js: the default weather. One rain cell crossing a sunny city corner to corner in
// CROSS seconds, GAP seconds of quiet, then the next from a different corner. File for file.
//
// The cell's footprint exists twice on the web: here on the CPU (`cellFront`/`cellMask`/
// `cellShade`: the grip, the headlights, the wet map) and in the shaders (util/gpuclouds.js:
// Render/Weather/Cell.metal), built from the same hash. Keep the two in step.

/// Seconds a cell takes to cross, and the quiet between two.
let SQUALL_CROSS = 75.0
let SQUALL_GAP = 25.0
/// The first cell sets off this long after `begin()`.
private let FIRST = 20.0
/// The cell's core radius and soft edge.
let CELL_R = 20.0
let CELL_EDGE = 10.0

/// How the front arrives, in edges past the core (`RAMP`, squall.js L61): to the shaders as
/// `uCellShape` (drizzleReach, drizzle, shadeIn, shadeOut) and `uCellLight` (lightLo, lightSpan, density, strength).
struct SquallRamp {
    var drizzleReach = 1.6, drizzle = 0.25, shadeIn = 0.6, shadeOut = 3.2
    var lightLo = 0.15, lightSpan = 0.8, density = 1.0, fade = 0.1
}
let SQUALL_RAMP = SquallRamp()
// RAMP_CLASSIC (`?squallramp=classic`): dead on the default path.

private let SQUALL_OVERSHOOT = 30.0
/// The wet map: a square of ground centred on the origin, bigger than the island's fade skirt.
let WET_RES = 96
let WET_EXTENT = 170.0
/// The trail soaks in with this time constant and dries with DRY: any faster a dry and the trail
/// is half gone by the time the cell is halfway across.
private let WET_UP = 3.0
private let DRY = 45.0

private func squallHash(_ x: Double, _ y: Double) -> Double { wFract(sin(x * 127.1 + y * 311.7) * 43758.5453) }
private func squallNoise(_ x: Double, _ y: Double) -> Double {
    let ix = x.rounded(.down), iy = y.rounded(.down)
    var fx = x - ix, fy = y - iy
    fx = fx * fx * (3 - 2 * fx)
    fy = fy * fy * (3 - 2 * fy)
    let a = squallHash(ix, iy) + (squallHash(ix + 1, iy) - squallHash(ix, iy)) * fx
    let b = squallHash(ix, iy + 1) + (squallHash(ix + 1, iy + 1) - squallHash(ix, iy + 1)) * fx
    return a + (b - a) * fy
}

struct SquallCell {
    var x = 0.0, z = 0.0, r = CELL_R
    var on = false
    var dirX = 1.0, dirZ = 0.0
    var strength = 1.0
}

/// Signed distance past the cell's ragged edge: the radius is noised, slowly, over time.
private func cellFront(_ cell: SquallCell, _ x: Double, _ z: Double, _ t: Double) -> Double {
    let d = hypot(x - cell.x, z - cell.z)
    return d - cell.r * (0.82 + 0.36 * squallNoise(x / 16 + t * 0.04, z / 16 - t * 0.03))
}

/// How hard it is raining at a point, 0..1: the downpour, or the drizzle ahead of it.
func cellMask(_ cell: SquallCell, _ x: Double, _ z: Double, _ t: Double, _ ramp: SquallRamp = SQUALL_RAMP) -> Double {
    if !cell.on { return 0 }
    let f = cellFront(cell, x, z, t)
    let heavy = 1 - wSmooth(0, CELL_EDGE, f)
    let drizzle = ramp.drizzle * (1 - wSmooth(0, CELL_EDGE * ramp.drizzleReach, f))
    return cell.strength * max(heavy, drizzle)
}

/// How far the cloud's shade has come at a point, 0..1. Wider than the rain.
func cellShade(_ cell: SquallCell, _ x: Double, _ z: Double, _ t: Double, _ ramp: SquallRamp = SQUALL_RAMP) -> Double {
    if !cell.on { return 0 }
    let f = cellFront(cell, x, z, t)
    return cell.strength * (1 - wSmooth(CELL_EDGE * ramp.shadeIn, CELL_EDGE * ramp.shadeOut, f))
}

private let CORNERS: [(Double, Double)] = [(-1, -1), (1, -1), (1, 1), (-1, 1)]

final class Squall {
    struct State {
        var t = 0.0
        /// The crossing clock: held until `begin()`, so the title and the vignette do not spend it.
        var clock = 0.0
        var running = false
        var crossing = -1
        var progress = 0.0
        var maxWet = 0.0
        var closed = false
    }
    private(set) var state = State()
    private(set) var cell = SquallCell()
    /// The cell's soft edge, for the shaders' copy of its footprint.
    let edge = CELL_EDGE
    let ramp: SquallRamp
    /// The wet map, 0..1, row j (z) by column i (x). Float32 as on the web (`Float32Array`).
    private(set) var wet = [Float](repeating: 0, count: WET_RES * WET_RES)
    /// The same as bytes: the R8 texture the ground reads (`tWetMap`), re-uploaded every frame.
    private(set) var texData = [UInt8](repeating: 0, count: WET_RES * WET_RES)

    private let rng: () -> Double
    private var from = (0.0, 0.0)
    private var to = (0.0, 0.0)
    private var corner: Int

    /// `rng` is `() => squallRng.next()`, `squallRng = makeRng(runSeed + 733)` (main.js L585-592).
    /// A pinned cell (`?squall=0.45`) is a still's and is not ported.
    init(rng: @escaping () -> Double, ramp: SquallRamp = SQUALL_RAMP) {
        self.rng = rng
        self.ramp = ramp
        corner = Int((rng() * 4).rounded(.down))
        newCrossing()
    }

    private func mask(_ c: SquallCell, _ x: Double, _ z: Double, _ t: Double) -> Double { cellMask(c, x, z, t, ramp) }

    private func newCrossing() {
        // Never the same corner twice running.
        corner = (corner + 1 + Int((rng() * 3).rounded(.down))) % 4
        let (sx, sz) = CORNERS[corner]
        // A sideways slip, so two crossings from one corner do not take one line.
        let slip = (rng() - 0.5) * 40
        from = (sx * (HALF_SPAN_X + SQUALL_OVERSHOOT) - sz * slip, sz * (HALF_SPAN_Z + SQUALL_OVERSHOOT) + sx * slip)
        to = (-sx * (HALF_SPAN_X + SQUALL_OVERSHOOT) - sz * slip, -sz * (HALF_SPAN_Z + SQUALL_OVERSHOOT) + sx * slip)
        let len = hypot(to.0 - from.0, to.1 - from.1)
        cell.dirX = (to.0 - from.0) / len
        cell.dirZ = (to.1 - from.1) / len
    }

    private func place(_ t: Double) {
        let u = t - FIRST
        let n = Int((u / (SQUALL_CROSS + SQUALL_GAP)).rounded(.down))
        let into = u - Double(n) * (SQUALL_CROSS + SQUALL_GAP)
        if u < 0 || into > SQUALL_CROSS {
            cell.on = false
            return
        }
        if n != state.crossing {
            // Closed (game/weather.js): this crossing does not set off. One already under way finishes.
            if state.closed {
                cell.on = false
                return
            }
            state.crossing = n
            newCrossing()
        }
        state.progress = into / SQUALL_CROSS
        cell.on = true
        let p = state.progress
        // Up to strength over the first tenth of the crossing, away over the last.
        cell.strength = ramp.fade > 0 ? wSmooth(0, ramp.fade, p) * (1 - wSmooth(1 - ramp.fade, 1, p)) : 1
        cell.x = from.0 + (to.0 - from.0) * state.progress
        cell.z = from.1 + (to.1 - from.1) * state.progress
    }

    private func soak(_ dt: Double) {
        let ku = 1 - exp(-dt / WET_UP)
        let kd = 1 - exp(-dt / DRY)
        let step = WET_EXTENT / Double(WET_RES)
        var mx = 0.0
        for j in 0..<WET_RES {
            let z = (Double(j) + 0.5) * step - WET_EXTENT / 2
            for i in 0..<WET_RES {
                let k = j * WET_RES + i
                let x = (Double(i) + 0.5) * step - WET_EXTENT / 2
                let target = mask(cell, x, z, state.t)
                let w = Double(wet[k])
                let next = target > w ? w + (target - w) * ku : w - w * kd
                wet[k] = Float(next)
                texData[k] = UInt8(jsRound(next * 255))
                if next > mx { mx = next }
            }
        }
        state.maxWet = mx
    }

    @discardableResult
    func update(_ dt: Double) -> State {
        state.t += dt
        if state.running { state.clock += dt }
        place(state.clock)
        soak(dt)
        return state
    }

    /// Wetness at a world point, 0..1, bilinear over the map: the grip under a car.
    func wetAt(_ x: Double, _ z: Double) -> Double {
        let fx = ((x + WET_EXTENT / 2) / WET_EXTENT) * Double(WET_RES) - 0.5
        let fz = ((z + WET_EXTENT / 2) / WET_EXTENT) * Double(WET_RES) - 0.5
        let i = max(0, min(WET_RES - 2, Int(fx.rounded(.down))))
        let j = max(0, min(WET_RES - 2, Int(fz.rounded(.down))))
        let u = min(1, max(0, fx - Double(i)))
        let v = min(1, max(0, fz - Double(j)))
        let k = j * WET_RES + i
        let a = Double(wet[k]) + (Double(wet[k + 1]) - Double(wet[k])) * u
        let b = Double(wet[k + WET_RES]) + (Double(wet[k + WET_RES + 1]) - Double(wet[k + WET_RES])) * u
        return a + (b - a) * v
    }

    /// The most rain a point gets between now and `ahead` seconds on (game/fire.js asks).
    func rainSoon(_ x: Double, _ z: Double, _ ahead: Double) -> Double {
        var most = mask(cell, x, z, state.t)
        if !cell.on { return most }
        var probe = SquallCell(x: 0, z: 0, r: cell.r, on: true, strength: 1)
        var dt = 3.0
        while dt <= ahead + 1e-9 {
            let p = state.progress + dt / SQUALL_CROSS
            if p > 1 { break }
            probe.x = from.0 + (to.0 - from.0) * p
            probe.z = from.1 + (to.1 - from.1) * p
            most = max(most, mask(probe, x, z, state.t + dt))
            dt += 3
        }
        return most
    }

    /// How hard it is raining at a point, 0..1.
    func rainAt(_ x: Double, _ z: Double) -> Double { mask(cell, x, z, state.t) }
    /// `rainAt` for a cell grown by `reach` units: the same ragged edge, further out.
    func rainNear(_ x: Double, _ z: Double, _ reach: Double) -> Double {
        var c = cell
        c.r = cell.r + reach
        return mask(c, x, z, state.t)
    }
    /// How far the city's lights are on at a point, 0..1: `litLevelAt` in game/citylights.js.
    func lightAt(_ x: Double, _ z: Double) -> Double {
        min(1, max(0, (cellShade(cell, x, z, state.t, ramp) - ramp.lightLo) / ramp.lightSpan))
    }
    /// Jump the crossing clock (`__taxi.squall.seek`, for looking at one).
    func seek(_ t: Double) { state.clock = t; state.running = true }
    /// Let no new crossing set off (true) or let them again (false): game/weather.js.
    func close(_ v: Bool) { state.closed = v }
    /// Start the crossing clock: the taxi is on the road. Idempotent.
    func begin() { state.running = true }
    /// Back to before the first crossing, clock stopped. The wet left behind dries on its own.
    func restart() {
        state.clock = 0
        state.running = false
        state.crossing = -1
        state.closed = false
        cell.on = false
    }
}
