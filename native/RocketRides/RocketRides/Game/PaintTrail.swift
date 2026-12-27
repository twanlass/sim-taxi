import Foundation
import simd

// game/painttrail.js: the paint exhaust (shop part `paint`). The taxi lays a wet stripe of paint wherever it
// drives, a new color every shift, and the last shift's breaks up while the new one goes down.
//
// The paint is a TRAIL_RES² map of two bytes over the ground, red this shift's and green the last one's, each
// how far inside the paint a texel is: 0.5 at the edge, 1 from SOFT units in. The shader's half is
// `trailPaint` (Render/Weather/WeatherSnow.h), over the snow. Rows are z and columns x, as the snow's tracks.

let TRAIL_RES = 640
let TRAIL_EXTENT = TRACK_EXTENT
private let SOFT = 0.6
private let MELT = 0.22
private let UPLOAD = 1.0 / 15
private let WIDE = 0.85, WANDER = 0.2, LOCO = 1.3
private let SPIT = (1.6, 3.4)
private let JUMP = 4.0
private let DRY = 40.0
private let DROPS = 96
private let GRAVITY = 20.0
private let DROP_SIZE = (0.13, 0.27)
/// `PIPES`: where the mouths are, car-local in world units.
private let PIPE_BACK = 2.75, PIPE_HEIGHT = 0.95, PIPE_SIDE = 0.62
/// palette.js `trailInks`.
let TRAIL_INKS = [0xFF1FA8, 0x8A3DFF, 0xFF7A1A].map(colorHex)

final class PaintTrail {
    static let poolName = "paint-drops"
    /// `TRAIL_UNIFORMS` (util/geo.js) beside the map: `on` while anything is painted, `old` how much of the last
    /// shift's paint is left.
    struct Uniforms {
        var on = false, old = 0.0
        var ink = TRAIL_INKS[0], oldInk = TRAIL_INKS[0]
    }
    private(set) var uniforms = Uniforms()
    /// Two bytes a texel.
    private(set) var data = [UInt8](repeating: 0, count: TRAIL_RES * TRAIL_RES * 2)
    /// Moves when the map should go to the GPU (`texture.needsUpdate`).
    private(set) var uploadVersion = 0
    private(set) var set = InstanceSet()
    /// Which of TRAIL_INKS is coming out, and a count that moves with it (the pipes' own paint).
    private(set) var ink = 0, inkVersion = 0
    var color: V3 { TRAIL_INKS[ink] }

    private struct Drop { var live = false, p = V3(0, 0, 0), v = V3(0, 0, 0), r = 0.0, floor = 0.0, lands = 0.0 }
    private struct Capsule { let ax, az, bx, bz, r: Double }
    private let rng: Rng
    private var drops = [Drop](repeating: Drop(), count: DROPS)
    private var next = 0
    private var dummy = Dummy()
    private var shift: Int? = nil
    private var painted = false, dirty = false
    private var sinceUpload = 0.0
    private var last: XZ? = nil
    private var nextSpit = 0.0, wander = 0.0, side = 1.0, wasUp = 0.0

    init(rng: Rng) {
        self.rng = rng
        set.count = DROPS
        hide()
        ink = rng.int(0, TRAIL_INKS.count - 1)
        wear()
    }

    private func toTexel(_ w: Double) -> Double { (w / TRAIL_EXTENT + 0.5) * Double(TRAIL_RES) - 0.5 }

    /// One body of paint: capsules that run together where they meet.
    private func stamp(_ parts: [Capsule]) {
        var x0 = Double.infinity, x1 = -Double.infinity, z0 = Double.infinity, z1 = -Double.infinity
        for p in parts {
            x0 = min(x0, p.ax - p.r, p.bx - p.r); x1 = max(x1, p.ax + p.r, p.bx + p.r)
            z0 = min(z0, p.az - p.r, p.bz - p.r); z1 = max(z1, p.az + p.r, p.bz + p.r)
        }
        // Never the outermost texels, which the clamped texture draws to the horizon.
        func lo(_ w: Double) -> Int { Int(max(1, toTexel(w - SOFT).rounded(.down))) }
        func hi(_ w: Double) -> Int { Int(min(Double(TRAIL_RES - 2), toTexel(w + SOFT).rounded(.up))) }
        let i0 = lo(x0), i1 = hi(x1), j0 = lo(z0), j1 = hi(z1)
        painted = true
        if i0 > i1 || j0 > j1 { return }
        var touched = false
        data.withUnsafeMutableBufferPointer { map in
            for j in j0...j1 {
                let z = ((Double(j) + 0.5) / Double(TRAIL_RES) - 0.5) * TRAIL_EXTENT
                for i in i0...i1 {
                    let x = ((Double(i) + 0.5) / Double(TRAIL_RES) - 0.5) * TRAIL_EXTENT
                    var d = 1e3
                    for p in parts {
                        let dx = p.bx - p.ax, dz = p.bz - p.az
                        let len2 = dx * dx + dz * dz
                        let u = len2 > 0 ? min(1, max(0, ((x - p.ax) * dx + (z - p.az) * dz) / len2)) : 0
                        let ex = x - p.ax - u * dx, ez = z - p.az - u * dz
                        let e = (ex * ex + ez * ez).squareRoot() - p.r
                        let h = max(0, MELT - abs(d - e)) / MELT
                        d = min(d, e) - h * h * MELT * 0.25
                    }
                    let byte = UInt8(jsRound(255 * min(1, max(0, 0.5 - d / (2 * SOFT)))))
                    let k = (j * TRAIL_RES + i) * 2
                    if byte > map[k] { map[k] = byte; touched = true }
                }
            }
        }
        if touched { dirty = true }
    }

    /// A splat: a body, arms thrown out of it, and loose drops past the ends of some of them.
    private func splat(_ x: Double, _ z: Double, _ size: Double) {
        var parts = [Capsule(ax: x, az: z, bx: x, bz: z, r: size)]
        let arms = 5 + rng.int(0, 3)
        let from = rng.range(0, Double.pi * 2)
        for k in 0..<arms {
            let a = from + ((Double(k) + rng.jitter(0.3)) / Double(arms)) * Double.pi * 2
            let reach = size * rng.range(1.15, 1.75)
            let tip = size * rng.range(0.2, 0.38)
            let c = cos(a), s = sin(a)
            parts.append(Capsule(ax: x + c * size * 0.7, az: z + s * size * 0.7, bx: x + c * reach, bz: z + s * reach, r: tip))
            if rng.chance(0.45) {
                let out = reach + tip + size * rng.range(0.3, 0.7)
                parts.append(Capsule(ax: x + c * out, az: z + s * out, bx: x + c * out, bz: z + s * out, r: max(0.17, tip * 0.8)))
            }
        }
        stamp(parts)
    }

    // MARK: The paint in the air

    private func hide() {
        dummy.scaleSetScalar(0)
        for i in 0..<DROPS { drops[i].live = false; set.put(i, dummy.matrix) }
    }

    private func fly(_ dt: Double) {
        for i in 0..<DROPS where drops[i].live {
            var d = drops[i]
            d.v.y -= GRAVITY * dt
            d.p += d.v * dt
            if d.p.y <= d.floor {
                d.live = false
                dummy.scaleSetScalar(0)
                if d.lands > 0 { splat(d.p.x, d.p.z, d.lands) }
            } else {
                // Drawn out along the way it is going, and thinner for it.
                let speed = simd_length(d.v)
                let long = 1 + min(0.9, speed * 0.06)
                dummy.position = d.p
                dummy.quaternion = quatFromUnitVectors(V3(1, 0, 0), d.v / (speed == 0 ? 1 : speed))
                dummy.scale = V3(d.r * long, d.r / long.squareRoot(), d.r / long.squareRoot())
            }
            drops[i] = d
            set.put(i, dummy.matrix)
        }
    }

    /// Out of the pipes: blobs back and up, one of them big enough to splat where it comes down.
    private func spit(_ car: Car, _ fx: Double, _ fz: Double, _ floor: Double, _ hard: Double) {
        let rx = -fz, rz = fx
        for k in 0..<(hard > 1 ? 3 : 2) {
            side = -side
            let out = side * rng.range(0.6, 2.6) * hard
            let back = rng.range(1, 4.5) * hard
            let keep = car.v * 0.45
            let r = rng.range(DROP_SIZE.0, DROP_SIZE.1)
            let up = rng.range(2.5, 5.5)
            let at = V3(car.x - fx * PIPE_BACK + rx * side * PIPE_SIDE, floor + PIPE_HEIGHT, car.z - fz * PIPE_BACK + rz * side * PIPE_SIDE)
            drops[next] = Drop(live: true, p: at, v: V3(fx * (keep - back) + rx * out, up, fz * (keep - back) + rz * out),
                               r: r, floor: floor, lands: k == 0 ? r * rng.range(2.4, 3.6) : 0)
            next = (next + 1) % DROPS
        }
    }

    // MARK: The taxi

    /// A frame. `on`: the part is fitted and the taxi is out driving; `up` how far it is off the ground, `floor`
    /// the height of what is under it, `shift` which shift this is.
    func update(_ dt: Double, _ car: Car, on: Bool, up: Double, floor: Double, shift now: Int) {
        if shift == nil { shift = now } else if now != shift { shift = now; recolor() }
        if on {
            let fx = cos(car.yaw), fz = -sin(car.yaw)
            let x = car.x - fx * PIPE_BACK * 0.85, z = car.z - fz * PIPE_BACK * 0.85
            let down = up < 0.1
            // Off a jump: everything the pipes held on to on the way over, at once.
            if down && wasUp > 0.9 { splat(car.x, car.z, min(2.1, 1.1 + wasUp * 0.3)) }
            wasUp = down ? 0 : max(wasUp, up)
            if let from = last, down {
                let moved = jsHypot(x - from.x, z - from.z)
                if moved > 1e-3 && moved < JUMP {
                    wander += moved
                    let hard = car.boost ? LOCO : 1
                    let r = hard * (WIDE + WANDER * sin(wander * 0.83) * sin(wander * 0.37 + 1.1))
                    stamp([Capsule(ax: from.x, az: from.z, bx: x, bz: z, r: r)])
                    nextSpit -= moved
                    if nextSpit <= 0 {
                        nextSpit = rng.range(SPIT.0, SPIT.1)
                        spit(car, fx, fz, floor, hard)
                    }
                }
            }
            last = down ? XZ(x: x, z: z) : nil
        } else { last = nil; wasUp = 0 }
        fly(dt)
        if uniforms.old > 0 {
            uniforms.old = max(0, uniforms.old - dt / DRY)
            if uniforms.old == 0 {
                data.withUnsafeMutableBufferPointer { p in for k in stride(from: 1, to: p.count, by: 2) { p[k] = 0 } }
                dirty = true
            }
        }
        uniforms.on = painted
        sinceUpload += dt
        if dirty && sinceUpload >= UPLOAD { uploadVersion += 1; dirty = false; sinceUpload = 0 }
    }

    private func wear() {
        uniforms.ink = color
        inkVersion += 1
    }
    /// The next color. What is down becomes the last shift's, over anything older.
    private func recolor() {
        uniforms.oldInk = color
        data.withUnsafeMutableBufferPointer { p in for k in stride(from: 0, to: p.count, by: 2) { p[k + 1] = p[k]; p[k] = 0 } }
        uniforms.old = painted ? 1 : 0
        ink = (ink + 1) % TRAIL_INKS.count
        dirty = true
        wear()
    }
    /// A new run: a clean city, and a color to start on.
    func reset() {
        data.withUnsafeMutableBufferPointer { p in for k in p.indices { p[k] = 0 } }
        shift = nil
        ink = rng.int(0, TRAIL_INKS.count - 1)
        painted = false
        uniforms.old = 0
        last = nil; wasUp = 0; nextSpit = 0; dirty = true; sinceUpload = UPLOAD
        hide()
        wear()
    }

    /// How far inside the paint a point on the ground is, 0...1 with the edge at 0.5. For the tools.
    func paintAt(_ x: Double, _ z: Double, channel: Int = 0) -> Double {
        let i = Int(jsRound(toTexel(x))), j = Int(jsRound(toTexel(z)))
        if i < 0 || j < 0 || i >= TRAIL_RES || j >= TRAIL_RES { return 0 }
        return Double(data[(j * TRAIL_RES + i) * 2 + channel]) / 255
    }
}
