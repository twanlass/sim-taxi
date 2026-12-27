import Foundation

// game/rollover.js: the monster wheels driving over cars (shop part `monster`). Sim/Collisions.swift
// decides which contact is one (`rolls`) and takes the car out of the traffic; this flattens it, climbs the
// taxi over it a wheel at a time, and hands the car back to the traffic a few seconds later. The climb is
// drawn only (`Car.overLift` and its roll and pitch). The reasons are in the web file.

/// geometry/streettaxi.js `MONSTER`, car-local.
enum MONSTER {
    static let r = 0.82, lift = 0.5, axle = 1.08, z = 0.98
}

private let TALL = 1.25
private let FLAT = 0.4
private let SETTLE = 0.42
let FLAT_FOR = 2.4
private let BACK_AFTER = 3.0
private let ALONG = MONSTER.axle * TAXI_SCALE
private let ACROSS = MONSTER.z * TAXI_SCALE
private let CLIMB = 11.0
private let POP = 4.5
private let GRAVITY = 30.0
private let SLACK = 0.02
private let REACH = 0.15

private func smooth(_ u: Double) -> Double { let k = max(0, min(1, u)); return k * k * (3 - 2 * k) }

/// How tall the car still stands `t` seconds after the wheels reached it, 1 to FLAT / TALL, with a shudder.
func squashAt(_ t: Double) -> Double {
    let down = 1 - (1 - FLAT / TALL) * smooth(t / SETTLE)
    return down * (1 + 0.16 * exp(-t * 7) * sin(t * 34))
}

final class Rollover {
    struct Flat { let car: Car; let shell: CrNode?; let x, z, yaw: Double; var t = 0.0 }
    private let taxi: Car
    private let onGone: (Car, CrNode?) -> Void
    private let onLand: () -> Void
    private let revive: (Car) -> Bool
    private(set) var flats: [Flat] = []
    private var owed: [(car: Car, t: Double)] = []
    private var wheels = [(y: Double, v: Double)](repeating: (0, 0), count: 4)
    /// Whether the taxi has a wheel up on something.
    private(set) var climbing = false
    private var cap = Double.infinity, reach = 0.0

    /// - onGone: the moment a flat car is done lying there. onLand: the taxi back on the road with all four.
    /// - revive: back into the traffic; asked again until it says yes.
    init(taxi: Car, onGone: @escaping (Car, CrNode?) -> Void, onLand: @escaping () -> Void, revive: @escaping (Car) -> Bool) {
        self.taxi = taxi; self.onGone = onGone; self.onLand = onLand; self.revive = revive
    }

    /// The height of a car flattened at `f` under the point (x, z).
    static func heightOver(_ f: Flat, _ x: Double, _ z: Double) -> Double {
        let dx = x - f.x, dz = z - f.z
        let u = abs(dx * cos(f.yaw) - dz * sin(f.yaw))
        let w = abs(dx * sin(f.yaw) + dz * cos(f.yaw))
        let along = 1 - smooth((u - (CAR_LEN / 2 - 0.3)) / 0.95)
        let across = 1 - smooth((w - (CAR_W / 2 - 0.15)) / 0.75)
        return TALL * squashAt(f.t) * along * across
    }

    func flatten(_ car: Car, _ shell: CrNode?) {
        flats.append(Flat(car: car, shell: shell, x: car.x, z: car.z, yaw: car.yaw))
        cap = taxi.v
        reach = REACH
    }

    func update(_ dt: Double) {
        for i in flats.indices {
            flats[i].t += dt
            let k = squashAt(flats[i].t)
            flats[i].shell?.scale = CV3(1 + (1 - k) * 0.16, k, 1 + (1 - k) * 0.34)
        }
        let done = flats.filter { $0.t >= FLAT_FOR }
        if !done.isEmpty {
            flats.removeAll { $0.t >= FLAT_FOR }
            for f in done { onGone(f.car, f.shell); owed.append((f.car, BACK_AFTER)) }
        }
        var still: [(car: Car, t: Double)] = []
        for o in owed {
            let t = o.t - dt
            if t > 0 || !revive(o.car) { still.append((o.car, t)) }
        }
        owed = still

        reach -= dt
        if climbing || reach > 0 { taxi.v = min(taxi.v, cap) } else { cap = .infinity }
        if flats.isEmpty && !climbing { return }
        let c = cos(taxi.yaw), s = -sin(taxi.yaw)
        var high = 0.0
        for k in 0..<4 {
            let along = k < 2 ? ALONG : -ALONG
            let across = k % 2 == 1 ? ACROSS : -ACROSS
            let x = taxi.x + c * along - s * across
            let z = taxi.z + s * along + c * across
            var ground = 0.0
            for f in flats { ground = max(ground, Rollover.heightOver(f, x, z)) }
            var w = wheels[k]
            w.v -= GRAVITY * dt
            let next = w.y + w.v * dt
            if next <= ground {
                let y = min(ground, w.y + CLIMB * dt)
                w.v = max(0, min(POP, (y - w.y) / max(dt, 1e-4)))
                w.y = y
            } else { w.y = next }
            if w.y < SLACK && ground < SLACK { w = (0, 0) }
            wheels[k] = w
            high = max(high, w.y)
        }
        let (fl, fr, rl, rr) = (wheels[0].y, wheels[1].y, wheels[2].y, wheels[3].y)
        taxi.overLift = (fl + fr + rl + rr) / 4
        taxi.overRoll = atan2((fl + rl) - (fr + rr), 4 * ACROSS)
        taxi.overPitch = atan2((fl + fr) - (rl + rr), 4 * ALONG)
        if high > 0.3 { climbing = true } else if climbing && high == 0 { climbing = false; onLand() }
    }

    /// Play again. The shells are whoever clears the wrecks away's, and the cars `reviveWrecks`'s.
    func reset() {
        flats = []
        owed = []
        wheels = [(y: Double, v: Double)](repeating: (0, 0), count: 4)
        climbing = false
        cap = .infinity
        reach = 0
        taxi.overLift = 0; taxi.overRoll = 0; taxi.overPitch = 0
    }
}
