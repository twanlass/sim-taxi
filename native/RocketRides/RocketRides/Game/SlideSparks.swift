import Foundation

// game/slidesparks.js: what a power slide on the chrome wheels has charged (`DRIFT_CHARGE`,
// FreeDrive.swift), off both rear wheels: nothing at first, then orange, blue and pink sparks, thicker each time,
// with a pop as each step lands. The sparks are additive and bloomed and read near white at play zoom, so
// a flat flare in the plain colour stands at each wheel as well (`taxi-slide-flare-left` / `-right`).

/// palette.js `slideCharge1...3`.
let SLIDE_TINTS: [V3?] = [nil, colorHex(0xFF6A00), colorHex(0x0A78FF), colorHex(0xFF1FA8)]
private let PER_S = [0.0, 60, 80, 110]       // sparks, both wheels together
private let BACK = 1.15                      // the rear wheels, world units off the taxi's middle
private let SIDE = 0.95
private let FLARE = [0, 0.8, 1.05, 1.35]     // the flare's size at each step

final class SlideSparks {
    struct Flare { var visible = false, level = 0, scale = V3(1, 1, 1) }
    private(set) var flares = [Flare(), Flare()]
    /// One throw of `Sparks.burst`, kept apart from it so tools/partstrace can count them.
    struct Throw { let x, y, z, yaw: Double, count: Int, v, reach, lift, floor: Double, tint: V3? }
    private let throwing: (Throw) -> Void
    private let onStep: () -> Void
    private var owed = 0.0, was = 0, clock = 0.0, pop = 0.0

    init(throwing: @escaping (Throw) -> Void, onStep: @escaping () -> Void) { self.throwing = throwing; self.onStep = onStep }

    private func throwAt(_ car: Car, _ side: Double, _ count: Int, _ reach: Double, _ level: Int) {
        let fx = cos(car.yaw)
        let fz = -sin(car.yaw)
        let y = ROAD_Y + car.kerbLift
        throwing(Throw(x: car.x - fx * BACK - fz * side * SIDE, y: y + 0.1, z: car.z - fz * BACK + fx * side * SIDE,
                       yaw: car.yaw, count: count, v: car.v, reach: reach, lift: 1.2 + 0.25 * Double(level), floor: y,
                       tint: SLIDE_TINTS[level]))
    }

    func update(_ car: Car, _ dt: Double, _ live: Bool) {
        let on = live && car.slideCharging
        let level = on ? car.slideLevel : 0
        clock += dt
        pop = max(0, pop - dt * 5)
        if on {
            if level > was {
                for side in [-1.0, 1.0] { throwAt(car, side, 8, 1.2, level) }
                pop = 1
                onStep()
            }
            owed += PER_S[level] * dt
            while owed >= 1 { throwAt(car, mathRandom() < 0.5 ? -1 : 1, 1, 0.8, level); owed -= 1 }
        } else { owed = 0 }
        was = level
        for n in flares.indices {
            flares[n].visible = level > 0
            if level == 0 { continue }
            let i = Double(n)
            let lick = 1 + 0.22 * sin(clock * 53 + i * 2) + 0.12 * sin(clock * 31 + i)
            let size = FLARE[level] * (1 + 0.6 * pop)
            flares[n].level = level
            flares[n].scale = V3(size * lick, size, size)
        }
    }
    /// The kick: a charged slide goes off in the colour it had reached.
    func fire(_ car: Car) {
        if car.kickCharge == 0 { return }
        for side in [-1.0, 1.0] { throwAt(car, side, 5 + 4 * car.kickCharge, 1.5, car.kickCharge) }
    }
}
