import Foundation
import simd

// game/hydrants.js: the fire hydrants. The taxi takes one off at its bolts and the main lets go: a column
// of water that falls back as rain on a street going dark and wet under it, until somebody at the water
// company finds the valve. Where they stand (city/hydrants.js, city/riverwalk.js) needs the built city, so
// the plan is baked: Data/world.json `hydrants`. The meshes are the kit's: a holder each under `hydrants`
// with its flange and its body, the three wet patches beside them, and the drops' pool `hydrant-water`.
// `?hydrants=classic` (none of them) is not ported.

/// Seconds at full pressure, seconds coughing down to nothing, and seconds to dry.
let HYDRANT_GUSH = 9.0
let HYDRANT_DIE = 2.6
private let DRY = 9.0
/// How high it goes, in world units: a storey and a half, four times the height of the taxi.
private let JET_H = 6.6
private let GRAVITY = 17.0
private let JET_V = (2 * GRAVITY * JET_H).squareRoot()
private let RATE = 260.0
private let MIST_RATE = 34.0
private let MAX_DROPS = 1100
private let PATCHES = 3
private let SCALE = 1.2
private let HYDRANT_R = 0.28
private let FLANGE_H = 0.1
private let DRAWN_HALF_LEN = 2.0
private let DRAWN_HALF_W = 1.0
private let SMASH_V = 1.0
/// A taxi higher than this off the ground goes over it.
private let CLEAR_Y = 1.0
private let BOUNCE = 0.42
private let ROAD_LIFE = 6.0
private let FADE = 0.6
private let FLOOR = KERB_H + 0.01
/// The road lies this far over 0 for a wet patch, and the pavement this far over itself.
private let WET_LIFT = 0.03
/// city/hydrants.js: in from the kerb line.
private let KERB_IN = 0.5
/// main.js: everybody nearer than this runs from the water.
let HYDRANT_SCARE = 4.5

private func clamp01(_ v: Double) -> Double { max(0, min(1, v)) }
private func smooth(_ t: Double) -> Double { t * t * (3 - 2 * t) }
private func hydrantTurn(_ a: V3, _ angle: Double) -> Q4 {
    let s = sin(angle / 2)
    return Q4(a.x * s, a.y * s, a.z * s, cos(angle / 2))
}
/// Quaternion.multiplyQuaternions(a, b).
private func mul(_ a: Q4, _ b: Q4) -> Q4 {
    Q4(a.x * b.w + a.w * b.x + a.y * b.z - a.z * b.y, a.y * b.w + a.w * b.y + a.z * b.x - a.x * b.z,
       a.z * b.w + a.w * b.z + a.x * b.y - a.y * b.x, a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z)
}
/// Vector3.applyQuaternion.
private func turned(_ v: V3, _ q: Q4) -> V3 {
    let tx = 2 * (q.y * v.z - q.z * v.y), ty = 2 * (q.z * v.x - q.x * v.z), tz = 2 * (q.x * v.y - q.y * v.x)
    return V3(v.x + q.w * tx + q.y * tz - q.z * ty, v.y + q.w * ty + q.z * tx - q.x * tz, v.z + q.w * tz + q.x * ty - q.y * tx)
}

/// The main lets go at more than it can hold, and falls back to `JET_H` over the first second and a half.
private let SURGE = 1.0
/// What the hydrant leaves with, straight up: a base and a share of the car's speed, u/s.
private let BLOW = (12.5, 0.3)

/// The pressure `t` seconds after the hit: up in a blink, held, then failing in coughs.
func hydrantPressure(_ t: Double) -> Double {
    if t <= 0 || t >= HYDRANT_GUSH + HYDRANT_DIE { return 0 }
    if t < HYDRANT_GUSH { return smooth(clamp01(t / 0.18)) * (1 + SURGE * exp(-t * 2) + 0.04 * sin(t * 9) + 0.03 * sin(t * 23)) }
    let k = (t - HYDRANT_GUSH) / HYDRANT_DIE
    return (1 - k) * (0.62 + 0.38 * cos(k * k * Double.pi * 9))
}

/// A spot on the kerb, and the way out to its road.
struct HydrantPlan: Decodable { let x: Double, z: Double, nx: Double, nz: Double }

/// What the hydrants read off the taxi.
struct HydrantTaxi {
    var x: Double, z: Double, yaw: Double, v: Double
    var air = 0.0
    var crashed = false, staged = false
}

final class Hydrants {
    enum Stage: String { case up, air, down, gone }
    final class Hydrant {
        let plan: HydrantPlan
        let yaw: Double
        var x: Double { plan.x }
        var z: Double { plan.z }
        fileprivate(set) var state = Stage.up
        fileprivate(set) var t = 0.0
        fileprivate var owed = 0.0, mist = 0.0
        fileprivate var patch: Int? = nil
        fileprivate var vel = V3(0, 0, 0), axis = V3(0, 0, 0), spin = 0.0
        fileprivate var down = identityQ, downFor = 0.0, road = false, rest = 0.0
        /// The body's place and turn from the holder.
        fileprivate(set) var pos = V3(0, FLANGE_H * SCALE, 0)
        fileprivate(set) var quat: Q4
        fileprivate(set) var scale = SCALE
        fileprivate(set) var visible = true
        fileprivate init(_ p: HydrantPlan) { plan = p; yaw = atan2(-p.nz, p.nx); quat = hydrantTurn(V3(0, 1, 0), yaw) }
        fileprivate func restore() {
            state = .up; t = 0; patch = nil
            visible = true; scale = SCALE
            pos = V3(0, FLANGE_H * SCALE, 0)
            quat = hydrantTurn(V3(0, 1, 0), yaw)
        }
    }
    let list: [Hydrant]
    private let rng: Rng
    var onSmash: [(_ x: Double, _ z: Double, _ v: Double) -> Void] = []
    /// The surface at a point: the bank, the pavement or the road.
    var groundAt: (Double, Double) -> Double = { _, _ in FLOOR }

    init(plan: [HydrantPlan], rng: Rng) {
        self.rng = rng
        list = plan.map { Hydrant($0) }
        set.matrices = [Float](repeating: 0, count: MAX_DROPS * 16)
        for i in 0..<MAX_DROPS { set.put(i, Hydrants.nothing) }
        set.alphas = [Float](repeating: 0, count: MAX_DROPS)
        for i in 0..<MAX_DROPS { set.paint(i, pale) }
    }

    // --- The water ----------------------------------------------------------------------------------

    static let poolName = "hydrant-water"
    private static let nothing: M4 = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]
    private enum Kind { case jet, mist, splash }
    private struct Drop {
        var life = 0.0, age = 0.0
        var kind = Kind.jet
        var x = 0.0, y = 0.0, z = 0.0, vx = 0.0, vy = 0.0, vz = 0.0, size = 0.0
    }
    private var pool = [Drop](repeating: Drop(), count: MAX_DROPS)
    private var next = 0
    private(set) var live = 0
    private(set) var set = InstanceSet()
    /// palette.js `waterSpray`, `hydrantWater`.
    private let pale = colorHex(0xDCEAF2), blue = colorHex(0x7FBFE6)

    private func drop(_ kind: Kind, _ x: Double, _ y: Double, _ z: Double, _ vx: Double, _ vy: Double, _ vz: Double, _ r: Double, _ life: Double) {
        if pool[next].life <= 0 { live += 1 }
        pool[next] = Drop(life: life, age: 0, kind: kind, x: x, y: y, z: z, vx: vx, vy: vy, vz: vz, size: r)
        set.paint(next, colorLerp(pale, blue, kind == .jet ? rng.range(0, 0.85) : 0))
        next = (next + 1) % MAX_DROPS
    }

    private func gush(_ h: Hydrant, _ dt: Double, _ taxi: HydrantTaxi?) {
        let p = hydrantPressure(h.t)
        let y = FLOOR + FLANGE_H * SCALE
        // Under the taxi it has nowhere to go but out: a skirt of water from under the sills.
        let under = taxi.map { $0.air < CLEAR_Y && covers($0, h, 0) } ?? false
        h.owed += dt * RATE * min(1, p * 1.4)
        while h.owed >= 1 {
            h.owed -= 1
            let a = rng.range(-Double.pi, Double.pi)
            let c = cos(a), s = sin(a)
            if under {
                let v = rng.range(4, 9) * p
                let up = rng.range(1.5, 4.5) * p
                drop(.jet, h.x + c * 0.9, y + 0.1, h.z + s * 0.9, c * v, up, s * v, rng.range(0.1, 0.24), 3)
                continue
            }
            // Most of it straight up; what is not falls away early, which is what gives the column its skirt.
            let lift = JET_V * p.squareRoot() * (rng.chance(0.72) ? rng.range(0.88, 1.02) : rng.range(0.4, 0.85))
            let out = pow(rng.range(0.05, 1), 1.6) * 2.3
            let rise = rng.range(0, 0.3)
            drop(.jet, h.x + c * 0.07, y + rise, h.z + s * 0.07, c * out, lift, s * out, rng.range(0.1, 0.24), 3)
        }
        h.mist += dt * MIST_RATE * p
        while h.mist >= 1 {
            h.mist -= 1
            let a = rng.range(-Double.pi, Double.pi)
            let top = under ? 0.8 : JET_H * p * rng.range(0.25, 0.95)
            let r = rng.range(0.8, 1.4)
            drop(.mist, h.x + cos(a) * 0.4, y + top, h.z + sin(a) * 0.4, cos(a) * 0.9, 0.3, sin(a) * 0.9, r, rng.range(0.6, 1))
        }
    }

    private func stepDrops(_ dt: Double) {
        if live == 0 { return }
        for i in 0..<MAX_DROPS where pool[i].life > 0 {
            var p = pool[i]
            p.age += dt
            var gone = p.age >= p.life
            if !gone && p.kind != .splash {
                p.vy -= (p.kind == .mist ? 3 : GRAVITY) * dt
                p.x += p.vx * dt
                p.y += p.vy * dt
                p.z += p.vz * dt
                // Only asked about near the ground: the test behind it is a walk over the blocks.
                if p.kind == .jet && p.vy < 0 && p.y < FLOOR + 0.1 {
                    let floor = groundAt(p.x, p.z)
                    if p.y <= floor + 0.05 {
                        if rng.chance(0.5) { p.kind = .splash; p.y = floor + 0.06; p.age = 0; p.life = 0.26 } else { gone = true }
                    }
                }
            }
            if gone {
                pool[i].life = 0
                live -= 1
                set.alphas[i] = 0
                set.put(i, Hydrants.nothing)
                continue
            }
            let t = p.age / p.life
            var q = identityQ
            let size: V3
            switch p.kind {
            case .jet:
                let v = jsHypot(p.vx, p.vy, p.vz)
                q = quatFromUnitVectors(V3(0, 1, 0), V3(p.vx, p.vy, p.vz) / max(v, 1e-3))
                // Fat and round where it hangs at the top, thin and long where it is moving.
                let s = p.size * (0.7 + 0.5 * clamp01(p.age * 6))
                size = V3(s, s * (1 + v * 0.3), s)
                set.alphas[i] = p.vy > 0 ? 0.75 : 0.6
            case .mist:
                let s = p.size * (0.6 + 1.1 * t)
                size = V3(s, s * 0.8, s)
                set.alphas[i] = Float(0.3 * min(1, t * 5) * (1 - t))
            case .splash:
                let s = 0.22 + 0.5 * t
                size = V3(s, 0.07, s)
                set.alphas[i] = Float(0.6 * (1 - t))
            }
            set.put(i, compose(V3(p.x, p.y, p.z), q, size))
            pool[i] = p
        }
    }

    // --- The hit --------------------------------------------------------------------------------------

    private func covers(_ taxi: HydrantTaxi, _ h: Hydrant, _ slack: Double) -> Bool {
        let dx = h.x - taxi.x, dz = h.z - taxi.z
        let fx = cos(taxi.yaw), fz = -sin(taxi.yaw)
        return abs(dx * fx + dz * fz) < DRAWN_HALF_LEN + slack && abs(dx * fz - dz * fx) < DRAWN_HALF_W + slack
    }

    func smash(_ h: Hydrant, _ taxi: HydrantTaxi) {
        let way = taxi.v < 0 ? -1.0 : 1.0
        let dx = cos(taxi.yaw) * way, dz = -sin(taxi.yaw) * way
        let v = min(abs(taxi.v), 22)
        h.state = .air
        h.t = 0
        h.owed = 0
        // Up over the roof, a little slower than the car, so the car goes on under it and out of the way,
        // and out toward the road: the shopfront is a unit behind it.
        h.vel = V3(dx * (3 + v * 0.55) + h.plan.nx * 2.2, BLOW.0 + v * BLOW.1, dz * (3 + v * 0.55) + h.plan.nz * 2.2)
        let ax = dz + rng.jitter(0.35), ay = rng.jitter(0.3), az = -dx + rng.jitter(0.35)
        h.axis = v3Normalize(V3(ax, ay, az))
        h.spin = 9 + v * 0.4
        var spare = 0
        if let free = patches.firstIndex(where: { $0.owner == nil }) { spare = free } else {
            for k in 1..<PATCHES where patches[k].owner!.t >= patches[spare].owner!.t { spare = k }
        }
        patches[spare].owner?.patch = nil
        patches[spare].owner = h
        h.patch = spare
        for fn in onSmash { fn(h.x, h.z, v) }
    }

    /// The hydrant bowling along: tumbling, bouncing, then lying on its side where it stops.
    private func tumble(_ h: Hydrant, _ dt: Double) {
        let up = V3(0, 1, 0)
        if h.state == .air {
            h.vel.y -= 24 * dt
            h.pos += h.vel * dt
            h.quat = mul(hydrantTurn(h.axis, h.spin * dt), h.quat)
            let floor = groundAt(h.x + h.pos.x, h.z + h.pos.z) - FLOOR
            // Its middle is half its height up its own axis; its thin way down is its radius.
            var dir = turned(up, h.quat)
            let low = min(0, dir.y * 0.9 * SCALE) - 0.2 * SCALE * (1 - min(1, dir.y * dir.y)).squareRoot()
            if h.pos.y + low > floor || h.vel.y > 0 { return }
            h.pos.y = floor - low
            if h.vel.y < -3 {
                h.vel.y *= -BOUNCE
                h.vel.x *= 0.6
                h.vel.z *= 0.6
                h.spin *= 0.6
                return
            }
            h.state = .down
            h.downFor = 0
            h.road = floor < -0.1
            // On its side, the way it was already pointing.
            dir.y = 0
            if simd_length_squared(dir) < 1e-4 { dir = V3(1, 0, 0) }
            h.down = mul(quatFromUnitVectors(turned(up, h.quat), v3Normalize(dir)), h.quat)
            h.rest = floor + 0.22 * SCALE
            return
        }
        h.downFor += dt
        let q = h.quat, d = h.down
        if 2 * acos(min(1, abs(q.x * d.x + q.y * d.y + q.z * d.z + q.w * d.w))) > 0.005 {
            h.quat = quatSlerp(q, d, min(1, 12 * dt))
            h.pos.y += (h.rest - h.pos.y) * min(1, 14 * dt)
            let keep = exp(-5 * dt)
            h.vel.x *= keep
            h.vel.z *= keep
            h.pos.x += h.vel.x * dt
            h.pos.z += h.vel.z * dt
        }
        // Off the road before anyone has driven through it for a whole shift; on the pavement it stays.
        if h.road && h.downFor > ROAD_LIFE {
            let k = 1 - (h.downFor - ROAD_LIFE) / FADE
            h.visible = k > 0
            h.scale = SCALE * max(0.01, k)
            if k <= 0 { h.state = .gone }
        }
    }

    /// After the traffic. `dark` is 0 at noon and 1 at night.
    func update(_ dt: Double, _ taxi: HydrantTaxi, _ dark: Double = 0) {
        self.dark = dark
        let able = !taxi.crashed && !taxi.staged
        let hits = able && abs(taxi.v) >= SMASH_V && taxi.air < CLEAR_Y
        for h in list {
            if h.state == .up {
                if hits && covers(taxi, h, HYDRANT_R * 0.7) { smash(h, taxi) }
                continue
            }
            h.t += dt
            if h.t < HYDRANT_GUSH + HYDRANT_DIE { gush(h, dt, able ? taxi : nil) }
            if h.state != .gone { tumble(h, dt) }
        }
        stepDrops(dt)
        for k in patches.indices { paintPatch(k) }
    }

    /// Another player's cab (Fare Thieves), against the same hydrants as this frame's taxi.
    func alsoHit(_ taxi: HydrantTaxi) {
        guard abs(taxi.v) >= SMASH_V && taxi.air < CLEAR_Y else { return }
        for h in list where h.state == .up && covers(taxi, h, HYDRANT_R * 0.7) { smash(h, taxi) }
    }

    /// All bolted back on, and the street dry.
    func restore() {
        if live == 0 && list.allSatisfy({ $0.state == .up }) { return }
        for h in list { h.restore() }
        for i in 0..<MAX_DROPS {
            pool[i].life = 0
            set.alphas[i] = 0
            set.put(i, Hydrants.nothing)
        }
        live = 0
        for k in patches.indices { patches[k].owner = nil }
    }

    // --- The wet street ---------------------------------------------------------------------------------

    private struct Patch { var owner: Hydrant?; var mesh: DynamicGeometry }
    private lazy var patches = [Patch](repeating: Patch(owner: nil, mesh: Hydrants.sheet.mesh), count: PATCHES)
    private var dark = 0.0
    /// palette.js `wetTrack`, `hydrantPuddle`.
    private let damp = colorHex(0x1A2228), sheen = colorHex(0x46606F)
    static func patchKey(_ k: Int) -> String { "hydrant-wet-\(k)" }

    // The patch, in the kerb's own frame: `n` out from the hydrant to the road, `t` along the kerb. The
    // kerb has a row on the pavement and a row on the road at the same `n`, so its face gets wet too and
    // neither surface has a triangle floating over the step.
    private static let sheet: (mesh: DynamicGeometry, reach: [Double], pool: [Double]) = {
        let N_BACK = -2.4, N_OUT = 4.4, HALF_T = 5.0, ROWS_IN = 7, ROWS_OUT = 10, COLS = 24
        var rows: [(n: Double, y: Double)] = []
        for k in 0...ROWS_IN { rows.append((N_BACK + (KERB_IN - N_BACK) * (Double(k) / Double(ROWS_IN)), WET_LIFT)) }
        for k in 0...ROWS_OUT { rows.append((KERB_IN + 0.02 + (N_OUT - KERB_IN) * (Double(k) / Double(ROWS_OUT)), WET_LIFT - FLOOR)) }
        var g = DynamicGeometry()
        var reach: [Double] = [], pool: [Double] = []
        let count = rows.count * (COLS + 1)
        for (n, y) in rows {
            for c in 0...COLS {
                let v = reach.count
                let t = -HALF_T + 2 * HALF_T * Double(c) / Double(COLS)
                g.positions += [Float(n), Float(y), Float(t)]
                // How far out this vertex is, 1 at the edge of a full patch. The water runs along the gutter
                // further than it runs across the road, and the outline wanders.
                let road = n > KERB_IN
                let gutter = road ? exp(-((n - KERB_IN) * (n - KERB_IN)) / 1.2) : 0
                let a = atan2(t, n)
                let wander = 1 + 0.1 * sin(a * 3 + 1) + 0.07 * sin(a * 7 + 2.3) + 0.05 * sin(a * 11)
                reach.append(hypot(n / 3.7, t / (3.5 + 1.3 * gutter)) * wander)
                pool.append(road ? smooth(clamp01(1.25 - hypot((n - KERB_IN - 0.9) / 1.5, t / 3.4) * wander)) : 0)
                if c < COLS && v < count - COLS - 1 {
                    let i = UInt32(v), w = UInt32(v + COLS + 1)
                    // Wound to face up in this frame: +n is x and +t is z.
                    g.indices += [i, i + 1, w, i + 1, w + 1, w]
                }
            }
        }
        g.colors = [Float](repeating: 0, count: count * 3)
        g.alphas = [Float](repeating: 0, count: count)
        return (g, reach, pool)
    }()

    private func paintPatch(_ k: Int) {
        guard let h = patches[k].owner else { return }
        let dry = clamp01((h.t - HYDRANT_GUSH - HYDRANT_DIE) / DRY)
        if dry >= 1 { patches[k].owner = nil; h.patch = nil; return }
        // Nothing lands for the first second: it is still on its way down.
        let r = (1 - exp(-max(0, h.t - 0.7) / 1.8)) * (1 - 0.35 * dry)
        let depth = 0.58 * (1 - smooth(dry))
        // The gutter fills after the street is wet, and is the first of it to drain.
        let fill = smooth(clamp01((h.t - 2) / 4)) * (1 - smooth(clamp01(dry * 2.5)))
        let sheet = Hydrants.sheet
        for i in sheet.reach.indices {
            let tone = colorLerp(damp, sheen, smooth(clamp01((sheet.pool[i] - 1 + fill) / 0.3)) * 0.85) * (1 - 0.8 * dark)
            patches[k].mesh.colors[i * 3] = Float(tone.x)
            patches[k].mesh.colors[i * 3 + 1] = Float(tone.y)
            patches[k].mesh.colors[i * 3 + 2] = Float(tone.z)
            patches[k].mesh.alphas[i] = Float(r > 0.01 ? depth * smooth(clamp01((r - sheet.reach[i]) / 0.22)) : 0)
        }
    }
    /// The live patches' owners and their paint, for the trace.
    var wet: [(h: Hydrant, mesh: DynamicGeometry)?] { patches.map { p in p.owner.map { ($0, p.mesh) } } }

    // --- What goes to the renderer --------------------------------------------------------------------------

    private var nodes: [KitNode]?
    private var sheets: [KitNode] = []
    private var water: KitNode?
    private(set) var missing: [String] = []

    func instances() -> [String: InstanceSet] {
        var out = set
        out.count = live > 0 ? MAX_DROPS : 0
        return [Hydrants.poolName: out]
    }
    func geometries() -> [String: DynamicGeometry] {
        var out: [String: DynamicGeometry] = [:]
        for (k, p) in patches.enumerated() where p.owner != nil { out[Hydrants.patchKey(k)] = p.mesh }
        return out
    }
    func pose(kit: Kit) {
        if nodes == nil {
            let kids = kit.node("hydrants").map { kit.children(of: $0) } ?? []
            let bodies = kids.filter { $0.name == "hydrant" }.compactMap { kit.children(of: $0).last }
            nodes = bodies.count == list.count ? bodies : []
            if bodies.count != list.count { missing.append("hydrants (\(bodies.count) of \(list.count))") }
            sheets = kids.filter { $0.name == "hydrant-wet" }
            for (k, n) in sheets.enumerated() { n.geometryKey = Hydrants.patchKey(k) }
            if sheets.count != PATCHES { missing.append("hydrant-wet") }
            water = kit.node(Hydrants.poolName)
            if water == nil { missing.append(Hydrants.poolName) }
            if !missing.isEmpty { print("[native] hydrants: the kit lacks \(missing): re-bake it") }
        }
        for (n, h) in zip(nodes ?? [], list) {
            n.setPosition(h.pos.x, h.pos.y, h.pos.z)
            n.quaternion = simd_quatf(ix: Float(h.quat.x), iy: Float(h.quat.y), iz: Float(h.quat.z), r: Float(h.quat.w))
            n.setScale(h.scale)
            n.visible = h.visible
        }
        for (k, n) in sheets.enumerated() where k < PATCHES {
            n.visible = patches[k].owner != nil
            guard let h = patches[k].owner else { continue }
            n.setPosition(h.x, FLOOR, h.z)
            n.quaternion = simd_quatf(angle: Float(h.yaw), axis: SIMD3(0, 1, 0))
        }
        water?.visible = live > 0
        // The glow is a floor under the lamps' light, and does not know it is night.
        water?.glow = Float(1 - 0.5 * dark)
    }
}
