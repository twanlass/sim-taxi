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
// The look is the renderer's (DrawU flag 268435456, `Renderer.GLINT`; Shaders.metal `glintStreak`):
// the web's ShaderMaterial / its TSL twin `glintNodes`, transparent, depthWrite off, additive,
// renderOrder 6, written in display space. `pose` hands it `uColor` (`color('glint')`) and
// `uStrength` (the star's `level`, 0...1 over its life) as the node's params; the star's
// `material.visible` is the node's `visible`.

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
        /// uStrength.
        var level = 0.0
    }
    private(set) var stars = [Star](repeating: Star(), count: STARS.count)
    private let END = STARS.map { $0.delay }.max()! + LIFE
    private var t = Double.infinity
    private static let axis = V3(0, 0, 1)

    /// `color('glint')`, linear, as the uniform holds it (the shader writes it raw).
    let color: SIMD3<Double>

    init(color: SIMD3<Double> = SIMD3(1, 0.9046611743890203, 0.6724431569510133)) { self.color = color }

    /// Toward the camera, and the way a star turns to face it: the city's, or the garage's room's.
    private var towards = VIEW_DIR, facing = BILLBOARD

    func fire(towards dir: V3 = VIEW_DIR, facing q: Q4 = BILLBOARD) {
        t = 0
        towards = dir
        facing = q
    }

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
            stars[n].position = at + towards * STANDOFF
            let tilt = TILT + TILT_STEP * Double(n)
            stars[n].quaternion = multiplyQuaternions(facing, axisAngle(Glint.axis, tilt + SPIN * (local / LIFE)))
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
            mesh.shade = 268435456           // Renderer.GLINT (the trace tools build without Render/)
            mesh.params[0] = SIMD4(Float(color.x), Float(color.y), Float(color.z), Float(star.level))
        }
    }
}
