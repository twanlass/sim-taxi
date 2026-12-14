import Foundation
import simd

// geometry/taxi.js `createTaxiMesh`, the part that moves: the kit holds the taxi's group and its
// named parts, and this poses them the way the web's handle does (setSteer, setLights, setDoor)
// from the pose the traffic write leaves (`Traffic.taxiPose`).

final class TaxiMesh {
    let group: KitNode
    private let steered: [KitNode]
    private let brakeLights: [KitNode]
    private let turnLeftLight: [KitNode]
    private let turnRightLight: [KitNode]

    init?(kit: Kit) {
        guard let g = kit.node("taxi") else { return nil }
        group = g
        steered = ["taxi-wheel-right", "taxi-wheel-left"].compactMap { kit.node($0, under: g) }
        brakeLights = (0..<2).compactMap { kit.node("taxi-brake-\($0)", under: g) }
        turnLeftLight = (0..<2).compactMap { kit.node("taxi-turn-left-\($0)", under: g) }
        turnRightLight = (0..<2).compactMap { kit.node("taxi-turn-right-\($0)", under: g) }
    }

    func setSteer(_ angle: Double) {
        for wheel in steered { wheel.setEuler(0, angle, 0) }
    }

    func setLights(_ brakeLevel: Double, _ turnLeftLevel: Double, _ turnRightLevel: Double) {
        func level(_ pod: KitNode, _ amount: Double) {
            pod.scale = (pod.shape ?? SIMD3(1, 1, 1)) * Float(amount)
            pod.visible = amount > 0
        }
        for pod in brakeLights { level(pod, brakeLevel) }
        for pod in turnLeftLight { level(pod, turnLeftLevel) }
        for pod in turnRightLight { level(pod, turnRightLevel) }
    }

    /// The traffic write's last step for the taxi (sim/traffic.js, the render pass).
    func pose(_ p: TaxiPose) {
        group.position = SIMD3(Float(p.position.x), Float(p.position.y), Float(p.position.z))
        group.quaternion = simd_quatf(ix: Float(p.quaternion.x), iy: Float(p.quaternion.y), iz: Float(p.quaternion.z), r: Float(p.quaternion.w))
        setSteer(p.steer)
        setLights(p.brake, p.turnLeft, p.turnRight)
    }
}
