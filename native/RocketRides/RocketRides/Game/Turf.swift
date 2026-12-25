import Foundation
import simd

// game/turf.js: turf thrown off the taxi's tyres on a lawn. Two kinds of particle in one
// instanced pool (`turf`): clods of sod and soil that arc off the tread, hit the grass, skip once
// and lie there, and clippings, long thin slivers of the lawn's greens that flutter down behind
// the car. Laid by `TaxiFx.turfTyres` off the rear contact patches. State in Float32Arrays, as on
// the web, and the rng drawn in the same order.
//
// LOOK: smooth-lit IcosahedronGeometry(0.5, 1), MeshLambertMaterial transparent, depthWrite off,
// renderOrder 3; instance colour per slot (sod / soil / mud, the blade greens) and the per-instance
// alpha (`aAlpha`) multiplying the fragment's alpha.

private let MAX = 640
private let LIFE = (0.7, 1.2)
private let CLOD_SIZE = (0.25, 0.5)
private let DIVOT_CHANCE = 0.12
private let DIVOT_SCALE = 1.6
private let GRAVITY = 17.0
private let BOUNCE = 0.28
private let FRICTION = 0.25
private let FADE = 0.35
private let SQUASH = 0.7
private let BLADE_LEN = (0.55, 0.9)
private let BLADES_PER_CLOD = 1.5
private let BLADE_GRAVITY = 7.0
private let BLADE_DRAG = 3.0
private let BLADE_LIFE = (0.8, 1.4)
private let SOIL_SHARE = 0.3

final class Turf {
    static let poolName = "turf"
    let rng: Rng
    private(set) var set = InstanceSet()
    private let sod: V3, soil: V3, mud: V3, blades: [V3]
    private var life = F32Array(MAX), span = F32Array(MAX)
    private var px = F32Array(MAX), py = F32Array(MAX), pz = F32Array(MAX)
    private var vx = F32Array(MAX), vy = F32Array(MAX), vz = F32Array(MAX)
    private var rx = F32Array(MAX), ry = F32Array(MAX), rz = F32Array(MAX)
    private var wx = F32Array(MAX), wz = F32Array(MAX)
    private var sx = F32Array(MAX), sy = F32Array(MAX), sz = F32Array(MAX)
    private var floor = F32Array(MAX)
    private var bounced = [UInt8](repeating: 0, count: MAX)
    private var blade = [UInt8](repeating: 0, count: MAX)
    private var dummy = Dummy()
    private var next = 0

    init(rng: Rng, palette: AmbientData) {
        self.rng = rng
        sod = palette.color("turfClod")
        soil = palette.color("turfSoil")
        mud = palette.color("turfMud")
        blades = [palette.color("turfBlade"), palette.color("turfBladeLight"), palette.color("park")]
        set.count = MAX
        set.alphas = [Float](repeating: 0, count: MAX)
        dummy.scaleSetScalar(0)
        for slot in 0..<MAX { set.put(slot, dummy.matrix); set.paint(slot, sod) }
    }

    /// One stamp of turf off a tyre at (x, z) on a lawn at height `y`, for a car heading `yaw` at
    /// `speed` u/s. `amount` (0...~1.5) is how hard the tyre is tearing; `side` −1/+1 fans it
    /// outward; `wet` (0...1) turns the soil to mud, darker and thrown lower.
    func add(_ x: Double, _ z: Double, _ yaw: Double, _ speed: Double, _ amount: Double, _ side: Double = 0, _ y: Double = 0, _ wet: Double = 0) {
        if amount <= 0 { return }
        let fx = cos(yaw), fz = -sin(yaw)
        let ox = sin(yaw), oz = cos(yaw)
        let keep = speed * 0.4
        let count = max(1, Int(jsRound(1 + 2.6 * amount)))
        for _ in 0..<count {
            let slot = next
            next = (next + 1) % MAX
            life[slot] = rng.range(LIFE.0, LIFE.1)
            span[slot] = life[slot]
            px[slot] = x + rng.jitter(0.2)
            py[slot] = y + 0.12
            pz[slot] = z + rng.jitter(0.2)
            let back = rng.range(1.5, 4.5) * (0.5 + 0.6 * amount)
            let out = side * rng.range(0.2, 1.6) + rng.jitter(0.6)
            vx[slot] = fx * (keep - back) + ox * out
            vz[slot] = fz * (keep - back) + oz * out
            vy[slot] = rng.range(3.2, 6.5) * (0.55 + 0.45 * min(1.3, amount)) * (1 - 0.3 * wet)
            rx[slot] = rng.range(0, Double.pi * 2)
            ry[slot] = rng.range(0, Double.pi * 2)
            rz[slot] = rng.range(0, Double.pi * 2)
            wx[slot] = rng.jitter(14)
            wz[slot] = rng.jitter(14)
            let s = rng.range(CLOD_SIZE.0, CLOD_SIZE.1) * (rng.chance(DIVOT_CHANCE) ? DIVOT_SCALE : 1)
            sx[slot] = s * rng.range(0.8, 1.25)
            sy[slot] = s * SQUASH * rng.range(0.8, 1.2)
            sz[slot] = s * rng.range(0.8, 1.25)
            floor[slot] = y
            bounced[slot] = 0
            set.alphas[slot] = 1
            blade[slot] = 0
            set.paint(slot, colorLerp(rng.chance(SOIL_SHARE) ? soil : sod, mud, wet * 0.7))
        }
        let n = Int(jsRound(Double(count) * BLADES_PER_CLOD))
        for _ in 0..<n {
            let slot = next
            next = (next + 1) % MAX
            life[slot] = rng.range(BLADE_LIFE.0, BLADE_LIFE.1)
            span[slot] = life[slot]
            px[slot] = x + rng.jitter(0.3)
            py[slot] = y + 0.15
            pz[slot] = z + rng.jitter(0.3)
            let back = rng.range(1.0, 3.5) * (0.5 + 0.6 * amount)
            let out = side * rng.range(0.3, 2.0) + rng.jitter(0.9)
            vx[slot] = fx * (keep - back) + ox * out
            vz[slot] = fz * (keep - back) + oz * out
            vy[slot] = rng.range(2.5, 5.5) * (0.6 + 0.4 * min(1.3, amount))
            rx[slot] = rng.range(0, Double.pi * 2)
            ry[slot] = rng.range(0, Double.pi * 2)
            rz[slot] = rng.range(0, Double.pi * 2)
            wx[slot] = rng.jitter(22)
            wz[slot] = rng.jitter(22)
            let len = rng.range(BLADE_LEN.0, BLADE_LEN.1)
            sx[slot] = len
            sy[slot] = 0.06
            sz[slot] = len * rng.range(0.16, 0.24)
            floor[slot] = y
            bounced[slot] = 1
            blade[slot] = 1
            set.alphas[slot] = 1
            set.paint(slot, colorLerp(blades[rng.int(0, blades.count - 1)], mud, wet * 0.35))
        }
    }

    func update(_ dt: Double) {
        for slot in 0..<MAX {
            if life[slot] <= 0 { continue }
            life[slot] -= dt
            let t = 1 - max(0, life[slot]) / span[slot]
            let flying = py[slot] > floor[slot] + 0.001 || vy[slot] > 0
            if flying {
                if blade[slot] != 0 {
                    vy[slot] -= BLADE_GRAVITY * dt
                    let k = exp(-BLADE_DRAG * dt)
                    vx[slot] *= k
                    vz[slot] *= k
                    if vy[slot] < -2.2 { vy[slot] = -2.2 }
                } else {
                    vy[slot] -= GRAVITY * dt
                }
                px[slot] += vx[slot] * dt
                py[slot] += vy[slot] * dt
                pz[slot] += vz[slot] * dt
                rx[slot] += wx[slot] * dt
                rz[slot] += wz[slot] * dt
                if py[slot] <= floor[slot] {
                    py[slot] = floor[slot]
                    if bounced[slot] == 0 && vy[slot] < -2 {
                        bounced[slot] = 1
                        vy[slot] = -vy[slot] * BOUNCE
                        vx[slot] *= FRICTION
                        vz[slot] *= FRICTION
                        wx[slot] *= 0.4
                        wz[slot] *= 0.4
                    } else {
                        vy[slot] = 0; vx[slot] = 0; vz[slot] = 0
                    }
                }
            }
            dummy.position = V3(px[slot], py[slot] + sy[slot] * 0.35, pz[slot])
            dummy.rotationSet(rx[slot], ry[slot], rz[slot])
            dummy.scale = V3(sx[slot], sy[slot], sz[slot])
            set.alphas[slot] = Float(min(1, (1 - t) / FADE))
            if life[slot] <= 0 {
                dummy.scaleSetScalar(0)
                set.alphas[slot] = 0
            }
            set.put(slot, dummy.matrix)
        }
    }

    func live() -> Int {
        var n = 0
        for slot in 0..<MAX where life[slot] > 0 { n += 1 }
        return n
    }

    func clear() {
        for slot in 0..<MAX { life[slot] = 0; set.alphas[slot] = 0 }
        dummy.scaleSetScalar(0)
        for slot in 0..<MAX { set.put(slot, dummy.matrix) }
    }

    func instances() -> [String: InstanceSet] { [Turf.poolName: set] }
}

/// main.js `onGrass`: every surface the lawn shader paints (city/grass.js `lawnMask`) or a hand-listed
/// lawn paints (`lawnTest`), sampled off the live game by tools/lawnstate.mjs at the centre of every
/// cell of `lawnMask`'s own grid: ambient.json `turf`, row runs `[row, firstCol, count, ...]`.
struct LawnMap {
    let cell: Double, half: Double, n: Int
    private var bits: [UInt8]
    init?(_ s: AmbientSection) {
        guard s.exists else { return nil }
        cell = s["cell"].num; half = s["half"].num; n = s["n"].int
        bits = [UInt8](repeating: 0, count: n * n)
        let runs = s["runs"].nums
        var i = 0
        while i + 2 < runs.count {
            let row = Int(runs[i]), c0 = Int(runs[i + 1]), count = Int(runs[i + 2])
            for c in c0..<(c0 + count) { bits[row * n + c] = 1 }
            i += 3
        }
    }
    func onGrass(_ x: Double, _ z: Double) -> Bool {
        let gx = Int(((x + half) / cell).rounded(.down)), gz = Int(((z + half) / cell).rounded(.down))
        if gx < 0 || gz < 0 || gx >= n || gz >= n { return false }
        return bits[gz * n + gx] != 0
    }
}
