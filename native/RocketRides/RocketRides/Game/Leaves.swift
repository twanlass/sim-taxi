import Foundation
import simd

// game/leaves.js: leaves. Two sources feed one instanced pool (`leaves`):
//  - the squall strips them off the park trees: a crown under the rain cell sheds at a rate that
//    peaks on the cell's rim, and each leaf rides the cell's wind down to the lawn or the road;
//  - `burst`: a handful thrown up out of a tree or a flower bed the taxi drives through
//    (main.js `driveThroughFoliage`, Game/Foliage.swift), on a stream of its own (`burstRng`).
// A leaf falls (alive 1), lies for a while (alive 2), shrinks away and frees its slot. Its state is
// in Float32Arrays on the web, so it is `F32Array` here, and its matrix is `dummy.updateMatrix()`
// with the Euler order 'YXZ'.
//
// LOOK: one six-triangle leaf (LEAF_LEN 0.75 by LEAF_WID 0.48, flat on XZ, normal +Y) under
// `propMaterial({ ao: false, smooth: true })`, DoubleSide, white vertex colour: the per-instance
// colour is the whole tint. It receives shadow and casts none. No shader of its own.

private let MAX_LEAVES = 960
private let SHED_RATE = 0.85          // leaves a second off one crown at full weight
private let CORE_SHED = 0.3           // what the cell's soaked middle still sheds, of the rim's rate
private let GREEN_SHED = 0.25         // a crown still green holds on to most of its leaves
private let FALL = (0.75, 1.1)        // u/s down
private let WIND = 1.8                // u/s along the cell's heading
private let WIND_SCATTER = 0.6
private let SWAY = (0.35, 0.7)
private let SWAY_RATE = (2.2, 3.6)
private let TILT = 0.9
private let REST = (5.0, 8.0)         // seconds lying before it goes
private let SHRINK = 1.2              // the last of the rest is spent shrinking
// A burst's own numbers.
private let BURST_UP = (2.5, 5.0)
private let BURST_GRAVITY = 9.0
private let BURST_OUT = (1.2, 3.5)
private let BURST_CARRY = 0.35
private let BURST_DRAG = 1.6
private let BURST_REST = (2.0, 3.5)
/// On the lawn: the pavement's own height (`KERB_H + 0.01`) and a little over it.
private let PARK_REST_Y = KERB_H + 0.01 + 0.08
private let ROAD_REST_Y = 0.04
/// game/squall.js `CELL_EDGE`.
private let LEAF_CELL_EDGE = 10.0
/// Most at the rim, a little in the core: m is the cell's rain mask, 0 outside to 1 in the middle.
private func edgeWeight(_ m: Double) -> Double { 4 * m * (1 - m) * (1 - CORE_SHED) + CORE_SHED * m }

// Color.getHSL / setHSL / offsetHSL (three r180, working space: no conversion either way).
private func leafHue2rgb(_ p: Double, _ q: Double, _ tIn: Double) -> Double {
    var t = tIn
    if t < 0 { t += 1 }
    if t > 1 { t -= 1 }
    if t < 1.0 / 6 { return p + (q - p) * 6 * t }
    if t < 1.0 / 2 { return q }
    if t < 2.0 / 3 { return p + (q - p) * 6 * (2.0 / 3 - t) }
    return p
}
private func colorGetHSL(_ c: V3) -> (h: Double, s: Double, l: Double) {
    let r = c.x, g = c.y, b = c.z
    let mx = max(r, g, b), mn = min(r, g, b)
    var hue = 0.0, saturation = 0.0
    let lightness = (mn + mx) / 2.0
    if mn != mx {
        let delta = mx - mn
        saturation = lightness <= 0.5 ? delta / (mx + mn) : delta / (2 - mx - mn)
        // `switch (max)`: r is tried first, then g, then b.
        if mx == r { hue = (g - b) / delta + (g < b ? 6 : 0) }
        else if mx == g { hue = (b - r) / delta + 2 }
        else { hue = (r - g) / delta + 4 }
        hue /= 6
    }
    return (hue, saturation, lightness)
}
private func colorSetHSL(_ hIn: Double, _ sIn: Double, _ lIn: Double) -> V3 {
    let h = threeEuclideanModulo(hIn, 1)
    let s = threeClamp(sIn, 0, 1)
    let l = threeClamp(lIn, 0, 1)
    if s == 0 { return V3(l, l, l) }
    let p = l <= 0.5 ? l * (1 + s) : l + s - (l * s)
    let q = (2 * l) - p
    return V3(leafHue2rgb(q, p, h + 1.0 / 3), leafHue2rgb(q, p, h), leafHue2rgb(q, p, h - 1.0 / 3))
}
private func colorOffsetHSL(_ c: V3, _ h: Double, _ s: Double, _ l: Double) -> V3 {
    let a = colorGetHSL(c)
    return colorSetHSL(a.h + h, a.s + s, a.l + l)
}

/// A tree crown as main.js hands it over (`props.crowns`): the lobe's centre, radius and colour.
struct LeafCrown { var x: Double, y: Double, z: Double, r: Double; var color: V3 }
struct LeafPlot { var x0: Double, z0: Double, x1: Double, z1: Double }
/// What `update` reads off the squall (game/squall.js): its cell, the ramp's drizzle reach
/// (`squall.ramp?.drizzleReach`, nil when there is none) and the rain mask at a point.
struct LeafCell { var on: Bool; var x: Double, z: Double, r: Double; var dirX: Double, dirZ: Double }
struct LeafSquall {
    var cell: () -> LeafCell?
    var drizzleReach: () -> Double?
    var rainAt: (Double, Double) -> Double
}

final class Leaves {
    static let poolName = "leaves"
    private struct Source { var x: Double, y: Double, z: Double, r: Double; var color: V3; var shed: Double; var owed: Double }
    let rng: Rng
    let burstRng: Rng
    /// nil with `?fall=off` or no squall: nothing sheds, bursts still fly.
    var squall: LeafSquall?
    private let plots: [LeafPlot]
    private var sources: [Source]
    private(set) var set = InstanceSet()
    private var alive = [UInt8](repeating: 0, count: MAX_LEAVES)
    private var px = F32Array(MAX_LEAVES), py = F32Array(MAX_LEAVES), pz = F32Array(MAX_LEAVES)
    private var vx = F32Array(MAX_LEAVES), vz = F32Array(MAX_LEAVES)
    private var fall = F32Array(MAX_LEAVES)
    private var restY = F32Array(MAX_LEAVES)    // where it comes to rest; < 0 means "ask inPark"
    private var sway = F32Array(MAX_LEAVES), rate = F32Array(MAX_LEAVES), phase = F32Array(MAX_LEAVES)
    private var yaw = F32Array(MAX_LEAVES), spin = F32Array(MAX_LEAVES)
    private var age = F32Array(MAX_LEAVES), rest = F32Array(MAX_LEAVES), size = F32Array(MAX_LEAVES)
    private var lift = F32Array(MAX_LEAVES), drag = F32Array(MAX_LEAVES)
    private var next = 0
    private var live = 0
    private var shed = 0
    private var dummy = Dummy()

    /// `createLeaves(parent, rng, crowns, plots, squall, { burstRng })`. main.js: `rng` is
    /// `makeRng(runSeed + 337)`, `burstRng` `makeRng(runSeed + 383)`.
    init(rng: Rng, crowns: [LeafCrown], plots: [LeafPlot], squall: LeafSquall?, burstRng: Rng? = nil) {
        self.rng = rng
        self.burstRng = burstRng ?? rng
        self.plots = plots
        self.squall = squall
        set.count = MAX_LEAVES
        dummy.scaleSetScalar(0)
        for slot in 0..<MAX_LEAVES {
            set.put(slot, dummy.matrix)
            set.paint(slot, V3(1, 1, 1))
        }
        let green: (V3) -> Bool = { c in c.y > c.x * 1.15 }
        sources = crowns.map { c in
            Source(x: c.x, y: c.y, z: c.z, r: c.r, color: colorOffsetHSL(c.color, 0, 0.04, 0.05),
                   shed: green(c.color) ? GREEN_SHED : 1,
                   owed: rng.next())   // a fractional leaf in hand, so every crown doesn't drop its first on one frame
        }
    }

    /// From Data/ambient.json's `leaves` section (tools/ambientstate/leaves.mjs).
    convenience init(rng: Rng, section: AmbientSection, squall: LeafSquall?, burstRng: Rng? = nil, shedding: Bool = true) {
        let crowns = shedding && squall != nil
            ? section["crowns"].list.map { LeafCrown(x: $0["x"].num, y: $0["y"].num, z: $0["z"].num, r: $0["r"].num, color: $0["color"].vec3) }
            : []
        let plots = section["plots"].list.map { LeafPlot(x0: $0["x0"].num, z0: $0["z0"].num, x1: $0["x1"].num, z1: $0["z1"].num) }
        self.init(rng: rng, crowns: crowns, plots: plots, squall: squall, burstRng: burstRng)
    }

    private func inPark(_ x: Double, _ z: Double) -> Bool {
        plots.contains { x >= $0.x0 && x <= $0.x1 && z >= $0.z0 && z <= $0.z1 }
    }

    private func spawn(_ src: Source, _ cell: LeafCell) {
        let slot = next
        next = (next + 1) % MAX_LEAVES
        if alive[slot] == 0 { live += 1 }
        shed += 1
        let a = rng.range(0, Double.pi * 2)
        let out = src.r * rng.range(0.7, 1)
        px[slot] = src.x + cos(a) * out
        pz[slot] = src.z + sin(a) * out
        py[slot] = src.y - src.r * rng.range(0, 0.5)
        let scatter = rng.range(-WIND_SCATTER, WIND_SCATTER)
        vx[slot] = cell.dirX * WIND - cell.dirZ * scatter
        vz[slot] = cell.dirZ * WIND + cell.dirX * scatter
        fall[slot] = rng.range(FALL.0, FALL.1)
        sway[slot] = rng.range(SWAY.0, SWAY.1)
        rate[slot] = rng.range(SWAY_RATE.0, SWAY_RATE.1)
        phase[slot] = rng.range(0, Double.pi * 2)
        yaw[slot] = rng.range(0, Double.pi * 2)
        spin[slot] = rng.range(-2.5, 2.5)
        age[slot] = 0
        rest[slot] = rng.range(REST.0, REST.1)
        size[slot] = rng.range(0.8, 1.2)
        lift[slot] = 0
        drag[slot] = 0
        restY[slot] = -1
        alive[slot] = 1
        set.paint(slot, src.color)
    }

    /// `count` leaves thrown up out of a canopy at (x, y, z) of radius `r`, in `color` (linear),
    /// carried a little along (`vx`, `vz`) and landing at `groundY`.
    func burst(_ x: Double, _ y: Double, _ z: Double, _ r: Double, _ color: V3, _ count: Int,
               vx cvx: Double = 0, vz cvz: Double = 0, groundY: Double = ROAD_REST_Y, power: Double = 1) {
        let R = burstRng
        for _ in 0..<max(0, count) {
            let slot = next
            next = (next + 1) % MAX_LEAVES
            if alive[slot] == 0 { live += 1 }
            let a = R.range(0, Double.pi * 2)
            let out = R.range(BURST_OUT.0, BURST_OUT.1) * power
            let at = r * R.range(0.3, 0.9)
            px[slot] = x + cos(a) * at
            pz[slot] = z + sin(a) * at
            py[slot] = y + r * R.range(-0.4, 0.5)
            vx[slot] = cos(a) * out + cvx * BURST_CARRY
            vz[slot] = sin(a) * out + cvz * BURST_CARRY
            lift[slot] = R.range(BURST_UP.0, BURST_UP.1) * power
            drag[slot] = BURST_DRAG
            fall[slot] = R.range(FALL.0, FALL.1)
            sway[slot] = R.range(SWAY.0, SWAY.1)
            rate[slot] = R.range(SWAY_RATE.0, SWAY_RATE.1)
            phase[slot] = R.range(0, Double.pi * 2)
            yaw[slot] = R.range(0, Double.pi * 2)
            spin[slot] = R.range(-4, 4)
            age[slot] = 0
            rest[slot] = R.range(BURST_REST.0, BURST_REST.1)
            size[slot] = R.range(0.75, 1.15)
            restY[slot] = groundY
            alive[slot] = 1
            let dh = R.jitter(0.015)
            let dl = 0.05 + R.jitter(0.06)
            set.paint(slot, colorOffsetHSL(color, dh, 0.04, dl))
        }
    }

    /// Trees still shaking: what comes off them after the hit, falling and not thrown.
    private struct Shedding {
        let x: Double, y: Double, z: Double, r: Double, color: V3, count: Int, seconds: Double
        let vx: Double, vz: Double, groundY: Double
        var t = 0.0, out = 0
    }
    private var shedding: [Shedding] = []
    /// `count` more leaves out of the crown over `seconds`, most of them early, as it swings itself still.
    func shake(_ x: Double, _ y: Double, _ z: Double, _ r: Double, _ color: V3, _ count: Int, _ seconds: Double,
               vx: Double, vz: Double, groundY: Double) {
        shedding.append(Shedding(x: x, y: y, z: z, r: r, color: color, count: count, seconds: seconds, vx: vx, vz: vz, groundY: groundY))
    }
    private func stepShedding(_ dt: Double) {
        for i in shedding.indices.reversed() {
            shedding[i].t += dt
            let s = shedding[i]
            let k = min(1, s.t / s.seconds)
            let due = Int((Double(s.count) * (1 - (1 - k) * (1 - k))).rounded(.down))
            if due > s.out { burst(s.x, s.y, s.z, s.r, s.color, due - s.out, vx: s.vx, vz: s.vz, groundY: s.groundY, power: 0.3) }
            shedding[i].out = due
            if k >= 1 { shedding.remove(at: i) }
        }
    }

    func update(_ dt: Double) {
        if !shedding.isEmpty { stepShedding(dt) }
        if let squall, let cell = squall.cell(), cell.on {
            let reach = cell.r * 1.18 + LEAF_CELL_EDGE * max(1, squall.drizzleReach() ?? 1)
            for k in sources.indices {
                let src = sources[k]
                if abs(src.x - cell.x) > reach || abs(src.z - cell.z) > reach { continue }
                let m = squall.rainAt(src.x, src.z)
                if m <= 0.02 { continue }
                sources[k].owed += SHED_RATE * src.shed * edgeWeight(m) * dt
                while sources[k].owed >= 1 {
                    sources[k].owed -= 1
                    spawn(sources[k], cell)
                }
            }
        }
        if live == 0 { return }
        var q = identityQ
        for slot in 0..<MAX_LEAVES {
            if alive[slot] == 0 { continue }
            age[slot] += dt
            var scale = size[slot]
            if alive[slot] == 1 {
                let s = age[slot] * rate[slot] + phase[slot]
                let swing = cos(s) * sway[slot] * rate[slot] * dt
                let sideX = -vz[slot]
                let sideZ = vx[slot]
                let h = jsHypot(sideX, sideZ)
                let side = h == 0 ? 1 : h
                px[slot] += vx[slot] * dt + sideX / side * swing
                pz[slot] += vz[slot] * dt + sideZ / side * swing
                py[slot] -= fall[slot] * (1 - 0.6 * cos(2 * s)) * dt
                yaw[slot] += spin[slot] * dt
                if lift[slot] > 0 {
                    py[slot] += lift[slot] * dt
                    lift[slot] = max(0, lift[slot] - BURST_GRAVITY * dt)
                }
                if drag[slot] > 0 {
                    let keep = exp(-drag[slot] * dt)
                    vx[slot] *= keep
                    vz[slot] *= keep
                }
                let ground = restY[slot] >= 0 ? restY[slot] : inPark(px[slot], pz[slot]) ? PARK_REST_Y : ROAD_REST_Y
                if py[slot] <= ground {
                    py[slot] = ground
                    alive[slot] = 2
                    q = quatEuler(0, yaw[slot], 0, "YXZ")
                } else {
                    q = quatEuler(sin(s) * TILT, yaw[slot], cos(s) * TILT * 0.5, "YXZ")
                }
            } else {
                rest[slot] -= dt
                if rest[slot] <= 0 {
                    alive[slot] = 0
                    live -= 1
                    scale = 0
                } else if rest[slot] < SHRINK {
                    scale *= rest[slot] / SHRINK
                }
                q = quatEuler(0, yaw[slot], 0, "YXZ")
            }
            dummy.position = V3(px[slot], py[slot], pz[slot])
            dummy.quaternion = q
            dummy.scaleSetScalar(scale)
            set.put(slot, dummy.matrix)
        }
    }

    /// Leaves in the air or on the ground right now, and ever let go: for the checks.
    func stats() -> (falling: Int, lying: Int, shed: Int) {
        var falling = 0, lying = 0
        for slot in 0..<MAX_LEAVES {
            if alive[slot] == 1 { falling += 1 } else if alive[slot] == 2 { lying += 1 }
        }
        return (falling, lying, shed)
    }
    /// Where each live leaf is, for the checks.
    func positions() -> [(slot: Int, x: Double, y: Double, z: Double, lying: Bool)] {
        var out: [(slot: Int, x: Double, y: Double, z: Double, lying: Bool)] = []
        for slot in 0..<MAX_LEAVES where alive[slot] != 0 {
            out.append((slot, px[slot], py[slot], pz[slot], alive[slot] == 2))
        }
        return out
    }

    func instances() -> [String: InstanceSet] { [Leaves.poolName: set] }
}
