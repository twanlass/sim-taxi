import Foundation
import simd

// game/impact.js: the comic-book star at a bump. A ragged three-layer star (dark rim, yellow body,
// pale core) flat against the screen at the point of contact: pops to 1.2x in 0.06 s, settles and
// fades inside a third of a second, turning slowly. A pool of four, taken round-robin.
//
// The kit holds each slot's group (`impact-0...3`), its spin group (`impact-spin`) and the three
// layer meshes (`impact-layer-0...2`, static ShapeGeometry stars at z = 0, 0.01, 0.02).
//
// LOOK: each layer is unlit `color('impactRim' / 'impactBody' / 'impactCore')`, transparent,
// depthTest OFF, depthWrite off, DoubleSide, renderOrder 20 + layer (a depthTest-off overlay: it
// draws over everything). Each frame the web sets every layer's `material.opacity = fade`
// (`fade` below); `pose` writes it as the node's `opacity`.

private let POOL = 4
private let LIFE = 0.32
private let POP = 0.06
private let BASE_R = 1.6
private let R_PER_UNIT = 0.035      // per u/s of closing speed
private let MAX_R = 2.6
private let LIFT = 1.4

/// game/camera.js BILLBOARD: the orientation that puts a mesh's local XY plane flat against the
/// screen. The camera's own quaternion at yaw 0, which is all of play.
let BILLBOARD = quatFromRotationMatrix(makeBasis(CAM_RIGHT, VIEW_UP, VIEW_DIR))

final class Impact {
    struct Slot {
        var age = LIFE
        var r = BASE_R
        var visible = false
        var position = V3(0, 0, 0)
        var scale = 1.0
        var quaternion = identityQ
        /// spin.rotation.z
        var spin = 0.0
        /// materials[*].opacity. LOOK: see the header.
        var fade = 1.0
    }
    private(set) var slots = [Slot](repeating: Slot(), count: POOL)
    private var next = 0

    init() {}

    /// A star at (x, z); `closing` (u/s) sizes it. The spin's start draws from `Math.random`.
    /// `size` and `y` are for a smaller one somewhere else than two roofs: the boxing glove's.
    func fire(_ x: Double, _ z: Double, _ closing: Double = 0, size: Double = 1, y: Double? = nil) {
        let n = next
        next = (next + 1) % POOL
        slots[n].age = 0
        slots[n].r = min(MAX_R, BASE_R + closing * R_PER_UNIT) * size
        slots[n].position = V3(x, y ?? LIFT, z)
        slots[n].spin = mathRandom() * Double.pi * 2
        slots[n].visible = true
    }

    /// `camera` is `camera.quaternion`: BILLBOARD for the whole of play (the replay swings it).
    func update(_ dt: Double, camera: Q4 = BILLBOARD) {
        for n in 0..<POOL {
            if slots[n].age >= LIFE { continue }
            slots[n].age += dt
            if slots[n].age >= LIFE { slots[n].visible = false; continue }
            let t = slots[n].age
            let k = t < POP ? 1.2 * (t / POP) : 1.2 - 0.35 * ((t - POP) / (LIFE - POP))
            slots[n].scale = slots[n].r * k
            slots[n].quaternion = camera
            slots[n].spin += dt * 1.5
            slots[n].fade = min(1, (LIFE - t) / (LIFE * 0.4))
        }
    }

    func pose(kit: Kit) {
        for (n, slot) in slots.enumerated() {
            guard let group = kit.node("impact-\(n)") else { continue }
            group.visible = slot.visible
            group.setPosition(slot.position.x, slot.position.y, slot.position.z)
            group.setScale(slot.scale)
            group.quaternion = simd_quatf(ix: Float(slot.quaternion.x), iy: Float(slot.quaternion.y), iz: Float(slot.quaternion.z), r: Float(slot.quaternion.w))
            guard let spin = kit.node("impact-spin", under: group) else { continue }
            spin.setEuler(0, 0, slot.spin)
            for k in 0..<3 { kit.node("impact-layer-\(k)", under: spin)?.opacity = Float(slot.fade) }
        }
    }
}
