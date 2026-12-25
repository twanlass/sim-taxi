import Foundation
import simd

// game/skidmarks.js: rubber on the road. Each mark is a soft-edged 4x4 grid of vertices stamped
// under a wheel; a chain of them down a slide ramps in at its head and out at its tail, and the lot
// fades over its life. The web keeps one BufferGeometry and rewrites it: a mark's sixteen positions
// when it is stamped, every live mark's sixteen alphas each frame. This produces the same arrays.
//
// LOOK: geometry rewritten per frame (`geometries()` hands it over as a `DynamicGeometry`). One mesh per pool (`skid-marks`, and `wet-tracks` for the wet
// tyres' pool), `unlitMaterial({vertexColors, transparent, depthWrite: false, DoubleSide,
// forceSinglePass})`, renderOrder 2, never frustum-culled. Upload `positions` (xyz per vertex) when
// `positionsDirty`, `colors` (rgba per vertex; the alpha is the fade) when `colorsDirty`, and draw
// with `indices` (static). A mark with zero alpha is still in the buffers and draws nothing.

private let RUBBER_MAX = 320
private let RUBBER_LIFE = 3.6            // seconds
private let MARK_LENGTH = 1.5
private let RUBBER_WIDTH = 0.58
// The mark's grid: where each row and column sits (-1...1 of the half extent) and how much of the
// alpha it carries, so a mark has soft ends and soft sides.
private let ALONG: [Double] = [-1, -0.4, 0.4, 1]
private let ALONG_W: [Double] = [0, 1, 1, 0]
private let ACROSS: [Double] = [-1, -0.45, 0.45, 1]
private let ACROSS_W: [Double] = [0.25, 1, 1, 0.25]
private let VERTS = 16                   // ALONG.count * ACROSS.count
private let RUBBER_ALPHA = 0.5
private let STAMP_JITTER = 0.2
private let WIDTH_JITTER = 0.08
// A stamp joins the chain of a mark laid within this long, this near.
private let CHAIN_WINDOW = 0.3
private let CHAIN_REACH = 1.1
private let HEAD_RAMP: [Double] = [0.3, 0.55, 0.8]
private let TAIL_RAMP: [Double] = [0.3, 0.55, 0.8]
private let TAIL_EASE = 4.0

/// skidmarks.js `MARK_Y`: where a mark lies on the road, just clear of the road markings.
let MARK_Y = 0.035

final class SkidMarks {
    let name: String
    let MAX_MARKS: Int
    private let LIFE: Double, STAMP_ALPHA: Double, MARK_WIDTH: Double
    private let tint: V3
    /// xyz per vertex, 16 vertices a mark.
    private(set) var positions: [Float]
    /// rgba per vertex.
    private(set) var colors: [Float]
    /// Six indices per cell, nine cells a mark: static.
    let indices: [UInt32]
    /// Set when the matching array changed; the renderer clears them when it uploads.
    var positionsDirty = false, colorsDirty = false

    private var life: F32Array, level: F32Array, target: F32Array, centre: F32Array
    private var chain: [Int32], prev: [Int32], prevId: [Int32], id: [Int32]
    private var open: [UInt8]
    private var next = 0
    private var serial: Int32 = 0
    private var tinted = false

    /// `tint` is the pool's colour (`color('skidRubber')`, or `wetTrack` for the wet pool), linear.
    init(tint: V3, max: Int = RUBBER_MAX, life: Double = RUBBER_LIFE, alpha: Double = RUBBER_ALPHA, width: Double = RUBBER_WIDTH,
         name: String = "skid-marks") {
        self.name = name
        self.tint = tint
        MAX_MARKS = max; LIFE = life; STAMP_ALPHA = alpha; MARK_WIDTH = width
        positions = [Float](repeating: 0, count: max * VERTS * 3)
        colors = [Float](repeating: 0, count: max * VERTS * 4)
        self.life = F32Array(max); level = F32Array(max); target = F32Array(max); centre = F32Array(max * 2)
        chain = [Int32](repeating: 0, count: max)
        prev = [Int32](repeating: -1, count: max)
        prevId = [Int32](repeating: 0, count: max)
        id = [Int32](repeating: 0, count: max)
        open = [UInt8](repeating: 0, count: max)
        let cells = ALONG.count - 1
        var index: [UInt32] = []
        index.reserveCapacity(max * 54)
        for m in 0..<max {
            let base = m * VERTS
            for a in 0..<cells {
                for c in 0..<(ACROSS.count - 1) {
                    let v0 = UInt32(base + a * ACROSS.count + c)
                    let v1 = v0 + UInt32(ACROSS.count)
                    index += [v0, v1 + 1, v1, v0, v0 + 1, v1 + 1]
                }
            }
        }
        indices = index
        for v in 0..<(max * VERTS) {
            colors[v * 4] = Float(tint.x); colors[v * 4 + 1] = Float(tint.y); colors[v * 4 + 2] = Float(tint.z)
        }
    }

    /// The freshest mark near (x, z): the one this stamp carries on from.
    private func predecessor(_ x: Double, _ z: Double) -> Int {
        var best = -1
        var bestD = CHAIN_REACH * CHAIN_REACH
        for s in 0..<MAX_MARKS {
            if life[s] <= LIFE - CHAIN_WINDOW { continue }
            let dx = centre[s * 2] - x
            let dz = centre[s * 2 + 1] - z
            let d = dx * dx + dz * dz
            if d < bestD { bestD = d; best = s }
        }
        return best
    }

    /// One mark at (x, z) along `yaw`. `colour` (linear) overrides the pool's tint for this mark.
    /// `y` is the surface it lies on plus its lift (skidmarks.js `MARK_Y` on the road; a lawn's for
    /// the turf tracks, a kerb up).
    func add(_ x: Double, _ z: Double, _ yaw: Double, _ strength: Double = 1, colour: V3? = nil, y: Double = MARK_Y) {
        let before = predecessor(x, z)
        let slot = next
        next = (next + 1) % MAX_MARKS
        life[slot] = LIFE
        serial += 1
        id[slot] = serial
        centre[slot * 2] = x
        centre[slot * 2 + 1] = z
        open[slot] = 1
        if before >= 0 {
            open[before] = 0
            prev[slot] = Int32(before)
            prevId[slot] = id[before]
            chain[slot] = chain[before] + 1
        } else {
            prev[slot] = -1
            chain[slot] = 0
        }
        let head = Int(chain[slot]) < HEAD_RAMP.count ? HEAD_RAMP[Int(chain[slot])] : 1
        level[slot] = head * strength * (1 - STAMP_JITTER * mathRandom())
        target[slot] = level[slot]     // `target[slot] = level[slot] = ...`: both hold the rounded value
        let halfL = MARK_LENGTH / 2
        let halfW = MARK_WIDTH / 2 * (1 + WIDTH_JITTER * (mathRandom() * 2 - 1))
        let fx = cos(yaw), fz = -sin(yaw)
        let rx = sin(yaw), rz = cos(yaw)
        var p = slot * VERTS * 3
        for a in ALONG {
            for c in ACROSS {
                positions[p] = Float(x + fx * a * halfL + rx * c * halfW); p += 1
                positions[p] = Float(y); p += 1
                positions[p] = Float(z + fz * a * halfL + rz * c * halfW); p += 1
            }
        }
        positionsDirty = true
        if colour != nil || tinted {
            let c = colour ?? tint
            for v in (slot * VERTS)..<((slot + 1) * VERTS) {
                colors[v * 4] = Float(c.x); colors[v * 4 + 1] = Float(c.y); colors[v * 4 + 2] = Float(c.z)
            }
            tinted = true
        }
    }

    /// A chain has stopped growing: taper its last marks out.
    private func closeTail(_ slot: Int) {
        var s = slot
        var k = 0
        while k < TAIL_RAMP.count && s >= 0 && life[s] > 0 {
            target[s] = min(target[s], level[s] * TAIL_RAMP[k])
            let back = Int(prev[s])
            if back < 0 || id[back] != prevId[s] { break }
            s = back
            k += 1
        }
    }

    func update(_ dt: Double) {
        var touched = false
        for slot in 0..<MAX_MARKS {
            if life[slot] <= 0 { continue }
            life[slot] -= dt
            if open[slot] != 0 && life[slot] <= LIFE - CHAIN_WINDOW {
                open[slot] = 0
                closeTail(slot)
            }
            if level[slot] > target[slot] { level[slot] = max(target[slot], level[slot] - TAIL_EASE * dt) }
            let alpha = max(0, life[slot] / LIFE) * STAMP_ALPHA * level[slot]
            var c = slot * VERTS * 4 + 3
            for wa in ALONG_W {
                for wc in ACROSS_W {
                    colors[c] = Float(alpha * wa * wc)
                    c += 4
                }
            }
            touched = true
        }
        if touched { colorsDirty = true }
    }

    func live() -> Int {
        var n = 0
        for slot in 0..<MAX_MARKS where life[slot] > 0 { n += 1 }
        return n
    }

    /// The mesh as the renderer uploads it, keyed by its node name: the web's rgba vertex colour
    /// split into colours (3 a vertex) and alphas (1). Normals empty: straight up.
    func geometries() -> [String: DynamicGeometry] {
        let n = MAX_MARKS * VERTS
        var g = DynamicGeometry(positions: positions, indices: indices)
        g.colors = [Float](repeating: 0, count: n * 3)
        g.alphas = [Float](repeating: 0, count: n)
        for v in 0..<n {
            g.colors[v * 3] = colors[v * 4]; g.colors[v * 3 + 1] = colors[v * 4 + 1]; g.colors[v * 3 + 2] = colors[v * 4 + 2]
            g.alphas[v] = colors[v * 4 + 3]
        }
        return [name: g]
    }
}

/// The spacing of a tyre trail's stamps.
let TYRE_MARK_STEP = 0.4

/// `createTyreTrail`: marks laid along each tyre's own path through a spin (the handbrake U-turn),
/// where the car's heading is no guide to where a wheel is going. `tyres` is (along, across,
/// strength) per wheel; the default is `SPIN_TYRES`, off the taxi's own axles.
final class TyreTrail {
    private let tyres: [(along: Double, across: Double, strength: Double)]
    private var last: [XZ]? = nil
    init(tyres: [(along: Double, across: Double, strength: Double)]) { self.tyres = tyres }
    /// `SPIN_TYRES` (geometry/taxi.js's axle constants, from ambient.json's `taxifx` section).
    convenience init(_ k: TaxiAxles) {
        self.init(tyres: [(-k.rearAxleBack, -k.rearTrack, 1), (-k.rearAxleBack, k.rearTrack, 1),
                          (k.frontAxleFwd, -k.frontTrack, 0.65), (k.frontAxleFwd, k.frontTrack, 0.65)])
    }
    var active: Bool { last != nil }
    func reset() { last = nil }
    func update(x carX: Double, z carZ: Double, yaw carYaw: Double, _ add: (Double, Double, Double, Double) -> Void) {
        let fx = cos(carYaw), fz = -sin(carYaw)
        let rx = sin(carYaw), rz = cos(carYaw)
        let first = last == nil
        if last == nil { last = tyres.map { _ in XZ(x: 0, z: 0) } }
        for (k, tyre) in tyres.enumerated() {
            let x = carX + fx * tyre.along + rx * tyre.across
            let z = carZ + fz * tyre.along + rz * tyre.across
            let at = last![k]
            if first {
                last![k] = XZ(x: x, z: z)
                continue
            }
            let dx = x - at.x, dz = z - at.z
            let len = hypot(dx, dz)
            if len < TYRE_MARK_STEP { continue }
            let yaw = atan2(-dz, dx)
            let n = (len / TYRE_MARK_STEP).rounded(.down)
            var i = 1.0
            while i <= n {
                let f = i * TYRE_MARK_STEP / len
                add(at.x + dx * f, at.z + dz * f, yaw, tyre.strength)
                i += 1
            }
            last![k].x += dx * n * TYRE_MARK_STEP / len
            last![k].z += dz * n * TYRE_MARK_STEP / len
        }
    }
}

/// geometry/taxi.js's axle constants (`TAXI_REAR_AXLE_BACK`, `TAXI_REAR_TRACK`,
/// `TAXI_FRONT_AXLE_FWD`, `TAXI_FRONT_TRACK`): read off the wheel anchors the mesh is built at, so
/// they are baked (ambient.json `taxifx`) rather than retyped.
struct TaxiAxles {
    var rearAxleBack: Double, rearTrack: Double, frontAxleFwd: Double, frontTrack: Double
    init(_ s: AmbientSection) {
        rearAxleBack = s["TAXI_REAR_AXLE_BACK"].num; rearTrack = s["TAXI_REAR_TRACK"].num
        frontAxleFwd = s["TAXI_FRONT_AXLE_FWD"].num; frontTrack = s["TAXI_FRONT_TRACK"].num
    }
}
