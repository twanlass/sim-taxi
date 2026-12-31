import Foundation

// game/jet.js: the rocket engine burning (shop part `jet`): the fire out of the nozzle whenever Loco Mode is
// on, or a drift's kick, and the engine shaking on its bolts. What it does to the drive is `gearFor`
// (Upgrades.swift). It lights with a bang and settles back. The pose alone, on `PartsRig.jet`; the meshes
// are PartsMesh.swift's.

private let ATTACK = 0.05          // s to full burn, and to nothing: the Loco plume's own
private let RELEASE = 0.2
private let BANG = 0.55            // how much longer it is as it lights
private let BANG_FADE = 7.0        // 1/s
/// The flame's flat width against its length as it comes up: never a full-length needle.
private let THIN = 0.35
/// geometry/jetengine.js `JET_FLAMES`, a mesh for each silhouette.
let JET_FLAMES = FLAME_FRAMES

/// `jetFlame`: which silhouette (-1 for none), and how long and wide, times its own size.
struct JetFlame: Equatable { var n = -1, long = 1.0, wide = 1.0 }
func jetFlame(_ clock: Double, _ heat: Double, _ bang: Double) -> JetFlame {
    let pulse = 1 + 0.08 * sin(clock * 23) + 0.05 * sin(clock * 41)
    let wide = (THIN + (1 - THIN) * heat) * (2 - pulse) * (1 + 0.18 * bang)
    return JetFlame(n: Int(clock / FLAME_FRAME_TIME) % JET_FLAMES, long: heat * pulse * (1 + BANG * bang), wide: wide)
}
/// `jetLit`: the same `s` seconds after it lit, for whoever has no frames to run it on: the startup screen's.
func jetLit(_ s: Double) -> JetFlame {
    s <= 0 ? JetFlame() : jetFlame(s, min(1, s / ATTACK), exp(-s * BANG_FADE))
}

final class Jet {
    private let taxi: Car
    private let rig: PartsRig
    private let fitted: () -> Bool
    private let forces: CarForces
    private let lean = PartSpring(k: 240, c: 9, min: -0.05, max: 0.05)
    private(set) var heat = 0.0, bang = 0.0
    private var clock = 0.0

    init(taxi: Car, rig: PartsRig, fitted: @escaping () -> Bool) {
        self.taxi = taxi; self.rig = rig; self.fitted = fitted
        forces = CarForces(taxi, height: { rig.pose().position.y })
    }

    private func out() {
        heat = 0
        bang = 0
        rig.jet = JetPose()
    }
    private func heatUp(_ dt: Double, _ want: Bool) {
        if want && heat == 0 { bang = 1 }
        heat = want ? min(1, heat + dt / ATTACK) : max(0, heat - dt / RELEASE)
        bang *= exp(-dt * BANG_FADE)
        clock += dt
    }
    /// In the garage, whose animations have hold of the engine: the fire alone.
    func test(_ dt: Double, _ on: Bool) {
        heatUp(dt, on)
        rig.jet = JetPose(flame: heat == 0 ? JetFlame() : jetFlame(clock, heat, bang))
    }
    /// `on`: is Loco Mode, or a drift's kick, pushing right now. Every frame, once the taxi is posed.
    func update(_ dt: Double, _ on: Bool) {
        if !fitted() { if rig.jet != JetPose() { out() }; return }
        forces.update(dt)
        heatUp(dt, on && !taxi.crashed)
        lean.v -= forces.jolt * 0.12
        let tilt = lean.step(forces.along * 0.0012, dt)
        // A tremble too quick to follow, up and down only: it is bolted on.
        rig.jet = JetPose(lean: tilt, lift: heat * 0.016 * sin(clock * 97), flame: heat == 0 ? JetFlame() : jetFlame(clock, heat, bang))
    }
    func reset() { lean.reset(); forces.reset(); out() }
}
