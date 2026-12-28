import Foundation
import simd

// game/fakesiren.js and game/furymark.js: the shop's stick-on siren, an item, and the angry mark over a cop that has
// seen it. It goes off on a tap of the item slot, once, runs for RUN seconds, whatever the thumb on Loco does, and
// falls off the roof. The cars pulling over are Sim/TrafficUpdate.swift's
// (`sirenAsks`), the cops Patrol.swift's, and the light on the roof PartsMesh.swift's.

final class FakeSiren {
    static let RUN = 15.0
    private static let TURN = 2 * Double.pi * 1.15, FLASH_HZ = 4.6, RISE = 0.25
    private let taxi: Car
    private let fitted: () -> Bool
    private let pose: ((lamp: Double, turn: Double, level: Double)) -> Void
    private var clock = 0.0, left = 0.0, turn = 0.0
    /// The cop paint: s it takes over the car, how far it has spread, and how far it has gone again.
    private static let WASH = 0.55
    private var blue = 0.0, gone = 0.0
    var setWash: (Double, Double) -> Void = { _, _ in }
    /// It has just gone off; it is running, with 1 down to 0 of it left; it is over, and the light is off the roof.
    var onStart: () -> Void = {}, onRun: (Double) -> Void = { _ in }, onSpent: () -> Void = {}

    init(taxi: Car, fitted: @escaping () -> Bool,
         pose: @escaping ((lamp: Double, turn: Double, level: Double)) -> Void) {
        self.taxi = taxi; self.fitted = fitted; self.pose = pose
    }
    static func beaconOn(_ clock: Double) -> Bool { (clock * FLASH_HZ).truncatingRemainder(dividingBy: 1) < 0.6 }
    /// The lamp is in the lit half of its flash.
    var lit: Bool { taxi.fakeSiren && FakeSiren.beaconOn(clock) }

    /// Set it off. False, and nothing spent, with none on the roof, one already going, or nobody driving.
    @discardableResult func fire() -> Bool {
        if left > 0 || !fitted() || taxi.crashed || taxi.staged { return false }
        left = FakeSiren.RUN
        clock = 0
        onStart()
        return true
    }
    func update(_ dt: Double) {
        light(dt)
        // A wreck keeps the color it was wrecked in.
        if !taxi.crashed { washing(dt) }
    }
    private func washing(_ dt: Double) {
        if taxi.fakeSiren ? blue == 1 && gone == 0 : blue == 0 { return }
        if gone == 0 && blue < 1 { blue = min(1, blue + dt / FakeSiren.WASH) } else { gone = min(1, gone + dt / FakeSiren.WASH) }
        if gone == 1 { blue = 0; gone = 0 }
        setWash(blue, gone)
    }
    private func light(_ dt: Double) {
        if !fitted() || taxi.crashed {
            if left > 0 || taxi.fakeSiren { out() }
            return
        }
        // In the garage, or being driven by somebody else: it waits, and keeps what is left of it.
        if taxi.staged { dark(); return }
        if left <= 0 { return }
        taxi.fakeSiren = true
        clock += dt
        left -= dt
        if left <= 0 { out(); onSpent(); return }
        onRun(left / FakeSiren.RUN)
        turn -= FakeSiren.TURN * dt
        pose((lamp: lit ? 1 : 0, turn: turn, level: min(1, clock / FakeSiren.RISE, left / FakeSiren.RISE)))
    }
    private func dark() {
        taxi.fakeSiren = false
        pose((lamp: 0, turn: turn, level: 0))
    }
    private func out() {
        left = 0
        clock = 0
        dark()
    }
    func reset() {
        out()
        blue = 0
        gone = 0
        setWash(0, 0)
    }
}

/// `createSirenDrop`: the light after it is spent, off the back of the roof, a couple of bounces, and gone.
final class SirenDrop {
    private static let G = 30.0, LIFE = 1.8, SHRINK = 0.25, FLOOR = ROAD_Y + 0.3
    private(set) var at = V3(0, 0, 0), quaternion = identityQ, scale = 0.0
    private var v = V3(0, 0, 0), axis = V3(0, 0, 1), spin = 0.0, size = 1.0, age = LIFE
    var shown: Bool { age < SirenDrop.LIFE }

    func drop(at: V3, quaternion q: Q4, size: Double, taxi: Car) {
        self.at = at; quaternion = q; self.size = size; scale = size
        let fx = cos(taxi.yaw), fz = -sin(taxi.yaw)
        // Left behind, and over the driver's side: +z is their right.
        v = V3(fx * taxi.v * 0.4 + fz * 3, 9, fz * taxi.v * 0.4 - fx * 3)
        axis = V3(-fz, 0, fx)
        spin = 10
        age = 0
    }
    func update(_ dt: Double) {
        if !shown { return }
        age += dt
        v.y -= SirenDrop.G * dt
        at += v * dt
        if at.y < SirenDrop.FLOOR && v.y < 0 {
            at.y = SirenDrop.FLOOR
            v.y = v.y < -2.5 ? -v.y * 0.42 : 0
            v.x *= 0.55; v.z *= 0.55; spin *= 0.55
        }
        quaternion = multiplyQuaternions(axisAngle(axis, spin * dt), quaternion)
        scale = size * max(0, min(1, (SirenDrop.LIFE - age) / SirenDrop.SHRINK))
    }
    func reset() { age = SirenDrop.LIFE }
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
