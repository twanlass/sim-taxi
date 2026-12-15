import Foundation
import simd

// game/glint.js: the glint off the fender. Three four-point stars on the taxi's bodywork as it
// noses out of the garage (and after every repair), each flaring up in 0.14 s and dying over the
// rest of 0.7 s, staggered, turning a little as they go. Screen-facing quads pinned to points on
// the taxi's own frame and stood off toward the camera so the body cannot hide them.
//
// The kit holds the three quads (`taxi-glint-0...2`, a 2x2 PlaneGeometry each), at the scene's top
// level.
//
// LOOK: a shader of its own (ShaderMaterial / its TSL twin `glintNodes`), transparent, depthWrite
// off, AdditiveBlending, renderOrder 6, output in display space. With p = uv * 2 - 1 and
// d = (p.x - p.y, p.x + p.y) * 0.7071:
//   streak(q, len, width) = along^2 * across,
//     along  = 1 - smoothstep(0, len, |q.x|),
//     across = 1 - smoothstep(0, max(width * (1 - |q.x| / len), 1e-5), |q.y|)
//   a = streak(p, 1, 0.07) + streak(p.yx, 1, 0.07) + 0.55 * (streak(d, 0.45, 0.05) + streak(d.yx, 0.45, 0.05))
//     + 0.9 * (1 - smoothstep(0, 0.16, |p|)) + 0.25 * (1 - smoothstep(0, 0.42, |p|))
//   colour = uColor * min(a, 1.4) * uStrength, alpha 1 (additive)
// `uColor` is `color('glint')`; `uStrength` is the star's `level` below, 0...1 over its life.
// `material.visible` is `level > 0` (`visible` below). `pose` writes the level as the node's `tint`
// until the renderer has the shader.

private struct GlintStar { let at: V3; let delay: Double; let size: Double }
private let STARS = [
    GlintStar(at: V3(1.62, 1.12, 0.78), delay: 0, size: 1),
    GlintStar(at: V3(1.35, 1.18, 0.05), delay: 0.24, size: 0.62),
    GlintStar(at: V3(0.45, 1.20, 0.82), delay: 0.46, size: 0.8),
]
private let STANDOFF = 1.5     // toward the camera, clear of the body
private let LIFE = 0.7
private let PEAK = 0.14
private let SIZE = 1.7
private let SPIN = 0.45
private let TILT = 0.3
private let TILT_STEP = 0.35

final class Glint {
    struct Star {
        var visible = false
        var position = V3(0, 0, 0)
        var quaternion = identityQ
        var scale = 1.0
        /// uStrength. LOOK: see the header.
        var level = 0.0
    }
    private(set) var stars = [Star](repeating: Star(), count: STARS.count)
    private let END = STARS.map { $0.delay }.max()! + LIFE
    private var t = Double.infinity
    private static let axis = V3(0, 0, 1)

    init() {}

    func fire() { t = 0 }

    /// `taxiWorld` is the taxi group's world matrix (`taxiGroup.matrixWorld`) this frame.
    func update(_ dt: Double, taxiWorld: M4) {
        if t >= END {
            for n in stars.indices { stars[n].visible = false }
            return
        }
        t += dt
        for (n, star) in STARS.enumerated() {
            let local = t - star.delay
            let level = local <= 0 || local >= LIFE ? 0
                : local < PEAK ? 1 - pow(1 - local / PEAK, 2)
                : pow(1 - (local - PEAK) / (LIFE - PEAK), 1.6)
            stars[n].visible = level > 0
            if !(level > 0) { continue }
            let at = v3ApplyMatrix4(star.at, taxiWorld)
            stars[n].position = at + VIEW_DIR * STANDOFF
            let tilt = TILT + TILT_STEP * Double(n)
            stars[n].quaternion = multiplyQuaternions(BILLBOARD, axisAngle(Glint.axis, tilt + SPIN * (local / LIFE)))
            stars[n].scale = SIZE * star.size * (0.35 + 0.65 * level)
            stars[n].level = level
        }
    }

    /// True while any star is up.
    func active() -> Bool { t < END }

    func pose(kit: Kit) {
        for (n, star) in stars.enumerated() {
            guard let mesh = kit.node("taxi-glint-\(n)") else { continue }
            mesh.visible = star.visible
            if !star.visible { continue }
            mesh.setPosition(star.position.x, star.position.y, star.position.z)
            mesh.quaternion = simd_quatf(ix: Float(star.quaternion.x), iy: Float(star.quaternion.y), iz: Float(star.quaternion.z), r: Float(star.quaternion.w))
            mesh.setScale(star.scale)
            mesh.tint = SIMD3(repeating: Float(star.level))
        }
    }
}
