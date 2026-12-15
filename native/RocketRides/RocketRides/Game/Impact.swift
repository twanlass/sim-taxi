import Foundation
import simd

// game/impact.js: the comic starburst on a bump. Four pooled groups (`impact-0` ... `impact-3` in
// the web scene), each a `impact-spin` child holding three star layers (`impact-rim`,
// `impact-body`, `impact-core`), billboarded to the camera.
//
// LOOK: each layer is a ShapeGeometry star (9 spikes) on an unlit material in impactRim /
// impactBody / impactCore, transparent, depthTest off, depthWrite off, DoubleSide, renderOrder
// 20/21/22; `opacity` is written each frame (the group's `opacity` here).

private let IMPACT_POOL = 4
private let IMPACT_LIFE = 0.32
private let IMPACT_POP = 0.06
private let BASE_R = 1.6
private let R_PER_UNIT = 0.035
private let MAX_R = 2.6
private let IMPACT_LIFT = 1.4

final class Impact {
    final class Slot {
        let group: CrNode
        let spin: CrNode
        var spinZ = 0.0      // spin.rotation.z
        var age = IMPACT_LIFE
        var r = BASE_R
        init(_ n: Int) {
            group = CrNode("impact-\(n)")
            spin = group.add(CrNode("impact-spin"))
            group.visible = false
        }
    }
    let slots: [Slot] = (0..<IMPACT_POOL).map { Slot($0) }
    private var next = 0
    private let cameraQuaternion: () -> CQ
    private let random: () -> Double

    /// `createImpact(scene, camera)`; `random` is `Math.random`.
    init(cameraQuaternion: @escaping () -> CQ, random: @escaping () -> Double = { mathRandom() }) {
        self.cameraQuaternion = cameraQuaternion
        self.random = random
    }
    func fire(_ x: Double, _ z: Double, _ closing: Double = 0) {
        let slot = slots[next]
        next = (next + 1) % IMPACT_POOL
        slot.age = 0
        slot.r = min(MAX_R, BASE_R + closing * R_PER_UNIT)
        slot.group.position = CV3(x, IMPACT_LIFT, z)
        slot.spinZ = random() * Double.pi * 2
        slot.spin.setEuler(0, 0, slot.spinZ)
        slot.group.visible = true
    }
    func update(_ dt: Double) {
        for slot in slots {
            if slot.age >= IMPACT_LIFE { continue }
            slot.age += dt
            if slot.age >= IMPACT_LIFE {
                slot.group.visible = false
                continue
            }
            let t = slot.age
            let k = t < IMPACT_POP ? 1.2 * (t / IMPACT_POP) : 1.2 - 0.35 * ((t - IMPACT_POP) / (IMPACT_LIFE - IMPACT_POP))
            slot.group.scale = CV3(repeating: slot.r * k)
            slot.group.quaternion = cameraQuaternion()
            slot.spinZ += dt * 1.5
            slot.spin.setEuler(0, 0, slot.spinZ)
            let fade = min(1, (IMPACT_LIFE - t) / (IMPACT_LIFE * 0.4))
            slot.group.opacity = fade
        }
    }
}
