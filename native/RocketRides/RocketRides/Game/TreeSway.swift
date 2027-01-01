import Foundation
import simd

// game/treesway.js: a park tree shakes when the taxi drives through it. The CPU side is four
// slots of "this trunk was hit at this time, this hard, along this heading" and a clock; all the
// motion is in the vertex shader of the two meshes every tree is drawn in (the props mesh and the
// canopy fuzz's leaf cards), which the renderer runs (Shaders.metal, the SWAY flag, fed by
// `ShaderState.sway*` from `uniforms()`).
//
// The vertex shader as the web writes it, the record the renderer's was ported from (WebGPU node
// path, `nodes()` in treesway.js), applied to every vertex of the props mesh and the canopy-fuzz mesh AFTER any other position change. Per vertex it reads the
// attribute `aEntry` (vec3: xy = the ground anchor of the thing the vertex belongs to, which for a
// tree is its trunk's (x, z) exactly as `plantedCrowns` records `tx, tz`; z is the entrance jitter,
// unused here). With P = the local position (the meshes sit at the identity, so local = world):
//   h = max(P.y - KERB_H (0.35), 0)
//   off = (0, 0)
//   for each slot i in 0..<4, with w = sway[i] (x, z, t0, strength) and dir = swayDir[i] (unit, xz):
//     age  = time - w.z
//     near = (aEntry.x - w.x)^2 + (aEntry.y - w.y)^2 <= MATCH2 (0.0025)        // step(d2, MATCH2)
//     live = age >= 0 && age <= LIFE (2.0)
//     amp  = exp(-age * SWAY_DECAY (2.6)) * w.w * h * h * SWAY_K (0.08), or 0 unless near && live
//     s = sin(age * SWAY_FREQ (11)) * amp
//     c = sin(age * SWAY_FREQ * CROSS_RATIO (18.7)) * amp * CROSS_AMP (0.3)
//     off += (dir.x * s - dir.y * c, dir.y * s + dir.x * c)                     // (x, z)
//   P.x += off.x;  P.z += off.y;  P.y -= 0.5 * dot(off, off) / max(h, 0.5)
// Uniforms: `time` (seconds, `uTime`), `sway[4]` (vec4) and `swayDir[4]` (vec2), from `uniforms()`
// below, uploaded every frame. An idle slot is (0, 0, -99, 0) with dir (1, 0): its age is far past
// LIFE, so it contributes nothing. The shadow and AO depth passes must apply the same offset.

private let SLOTS = 4
/// The crown's sideways travel at full strength, for a tree REF_H tall, on the first swing.
private let SWAY_PEAK = 2.0
private let REF_H = 5.0
private let SWAY_K = SWAY_PEAK / (REF_H * REF_H)
private let SWAY_FREQ = 11.0
private let SWAY_DECAY = 2.6
private let CROSS_AMP = 0.3
private let CROSS_RATIO = 1.7
let STRENGTH_MAX = 4.0
/// A big hit's swing at the gas top, in SWAY_PEAKs.
private let BIG_SWING = 1.8
private let MATCH2 = 0.05 * 0.05
private let LIFE = 2.0
/// `?treesway=classic` turns it off; on by default.
let TREE_SWAY = true

final class TreeSway {
    private(set) var uTime = 0.0
    /// (trunk x, trunk z, the clock when it was hit, strength).
    private(set) var uSway = [SIMD4<Double>](repeating: SIMD4(0, 0, -99, 0), count: SLOTS)
    private(set) var uSwayDir = [SIMD2<Double>](repeating: SIMD2(1, 0), count: SLOTS)
    private var next = 0

    /// The shader's constants, for whoever writes it (see LOOK above).
    static let shader = (slots: SLOTS, kerbH: KERB_H, match2: MATCH2, life: LIFE, decay: SWAY_DECAY,
                         k: SWAY_K, freq: SWAY_FREQ, crossFreq: SWAY_FREQ * CROSS_RATIO, crossAmp: CROSS_AMP)

    /// Shake the tree whose trunk is at (x, z): along (dirX, dirZ), the car's travel, at `strength`
    /// 0...STRENGTH_MAX of SWAY_PEAK. (x, z) must be the trunk's own coordinates.
    func kick(_ x: Double, _ z: Double, _ dirX: Double, _ dirZ: Double, _ strength: Double = 1) {
        let h = jsHypot(dirX, dirZ)
        let l = h == 0 ? 1 : h
        uSway[next] = SIMD4(x, z, uTime, min(strength, STRENGTH_MAX))
        uSwayDir[next] = SIMD2(dirX / l, dirZ / l)
        next = (next + 1) % SLOTS
    }

    /// The big hit's shake (game/bighits.js): `force` (`hitForce`) of a swing sized to the tree, whose top is at `top`.
    func shake(_ x: Double, _ z: Double, _ dirX: Double, _ dirZ: Double, _ force: Double, _ top: Double) {
        let h = max(top - KERB_H, 1.6)
        kick(x, z, dirX, dirZ, BIG_SWING * force * max(1, REF_H / h))
    }

    func update(_ dt: Double) { uTime += dt }

    /// `offsetAt(x, z, y)`: the shader's offset on the CPU, for one thing hung on the tree whose trunk
    /// is at (x, z), at height `y`: the holiday fir's star, a kit node of its own (Game/SnowDay.swift).
    func offsetAt(_ x: Double, _ z: Double, _ y: Double) -> SIMD3<Double> {
        let h = max(y - KERB_H, 0)
        var ox = 0.0, oz = 0.0
        for i in 0..<SLOTS {
            let w = uSway[i]
            let age = uTime - w.z
            let dx = x - w.x, dz = z - w.y
            if age < 0 || age > LIFE || dx * dx + dz * dz > MATCH2 { continue }
            let dir = uSwayDir[i]
            let amp = exp(-age * SWAY_DECAY) * w.w * h * h * SWAY_K
            let s = sin(age * SWAY_FREQ) * amp
            let c = sin(age * SWAY_FREQ * CROSS_RATIO) * amp * CROSS_AMP
            ox += dir.x * s - dir.y * c
            oz += dir.y * s + dir.x * c
        }
        return SIMD3(ox, -0.5 * (ox * ox + oz * oz) / max(h, 0.5), oz)
    }

    /// Slots still ringing, for the checks.
    func live() -> Int { uSway.filter { uTime - $0.z <= LIFE }.count }

    /// What the vertex shader is handed each frame: the clock, four vec4 and four vec2, as floats.
    func uniforms() -> (time: Float, sway: [Float], swayDir: [Float]) {
        (Float(uTime),
         uSway.flatMap { [Float($0.x), Float($0.y), Float($0.z), Float($0.w)] },
         uSwayDir.flatMap { [Float($0.x), Float($0.y)] })
    }
}
