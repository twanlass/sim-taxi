import Foundation
import simd

// game/fakesiren.js and game/furymark.js: the shop's stick-on siren, which runs only while Loco is held, and the
// angry mark over a cop that has seen it. The cars pulling over are Sim/TrafficUpdate.swift's (`sirenAsks`),
// the cops Patrol.swift's, and the light on the roof PartsMesh.swift's.

final class FakeSiren {
    private static let TURN = 2 * Double.pi * 1.15, FLASH_HZ = 4.6, COAST = 0.35
    private let taxi: Car
    private let fitted: () -> Bool, held: () -> Bool
    private let pose: ((lamp: Double, turn: Double, level: Double)) -> Void
    private var clock = 0.0, level = 0.0, turn = 0.0

    init(taxi: Car, fitted: @escaping () -> Bool, held: @escaping () -> Bool,
         pose: @escaping ((lamp: Double, turn: Double, level: Double)) -> Void) {
        self.taxi = taxi; self.fitted = fitted; self.held = held; self.pose = pose
    }
    static func beaconOn(_ clock: Double) -> Bool { (clock * FLASH_HZ).truncatingRemainder(dividingBy: 1) < 0.6 }
    /// The lamp is in the lit half of its flash.
    var lit: Bool { taxi.fakeSiren && FakeSiren.beaconOn(clock) }

    func update(_ dt: Double) {
        if !fitted() {
            if level > 0 || taxi.fakeSiren { reset() }
            return
        }
        let on = held() && !taxi.crashed && !taxi.staged
        // From the top of a flash every time, so a tap of Loco always shows a light.
        if on && !taxi.fakeSiren { clock = 0 }
        taxi.fakeSiren = on
        clock += dt
        level = on ? 1 : max(0, level - dt / FakeSiren.COAST)
        turn -= FakeSiren.TURN * dt
        pose((lamp: lit ? 1 : 0, turn: turn, level: level))
    }
    func reset() {
        level = 0
        clock = 0
        taxi.fakeSiren = false
        pose((lamp: 0, turn: turn, level: 0))
    }
}

/// The vein over a furious cop: in with an overshoot, two throbs, and out.
final class FuryMark {
    private static let LIFE = 1.7, SIZE = 1.1, UP = 3.4
    private weak var on: Car? = nil
    private var age = 0.0
    private(set) var position = V3(0, 0, 0)
    /// 0 with nobody angry.
    private(set) var scale = 0.0

    func show(_ car: Car) {
        on = car
        age = 0
    }
    func update(_ dt: Double) {
        guard let car = on else { scale = 0; return }
        age += dt
        if age >= FuryMark.LIFE || car.crashed { reset(); return }
        let land = min(1, age / 0.16)
        let pop = land < 1 ? 1.35 * land : 1 + 0.35 * exp(-(age - 0.16) * 14)
        let beat = max(0, sin((age - 0.16) * Double.pi * 2 * 1.6))
        let away = min(1, (FuryMark.LIFE - age) / 0.15)
        scale = FuryMark.SIZE * pop * (1 + 0.16 * beat * beat) * away
        position = V3(car.x, 1.5, car.z) + VIEW_UP * FuryMark.UP
    }
    func reset() {
        on = nil
        scale = 0
    }
}
