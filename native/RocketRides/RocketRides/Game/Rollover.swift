import Foundation

// game/rollover.js: the monster wheels driving over cars (shop part `monster`). Sim/Collisions.swift
// decides which contact is one (`rolls`) and takes the car out of the traffic; this flattens it, climbs the
// taxi over it a wheel at a time, and a moment later has the car rattle, spring up and drive on. The climb is
// drawn only (`Car.overLift` and its roll and pitch). The reasons are in the web file.

/// geometry/streettaxi.js `MONSTER`, car-local.
enum MONSTER {
    static let r = 0.8, lift = 0.76, axle = 1.04, z = 0.98, tread = 0.56
}

private let TALL = 1.25
private let FLAT = 0.4
private let SETTLE = 0.42
let FLAT_FOR = 2.2
private let RATTLE = 0.75, SPRING = 0.85, GIVE_UP = 2.0
private let BACK_AFTER = 3.0
private let NEAR = 5.0, SHAKE = 0.09, HOP = 0.55
private let LOW = FLAT / TALL
/// At the 1.18 the climb was tuned at, not TAXI_SCALE (game/rollover.js).
private let ALONG = MONSTER.axle * 1.18
private let ACROSS = MONSTER.z * 1.18
private let CLIMB = 17.0
private let POP = 14.0
private let KICK = 13.0
private let GRAVITY = 34.0
private let SLACK = 0.02
private let REACH = 0.15

private func smooth(_ u: Double) -> Double { let k = max(0, min(1, u)); return k * k * (3 - 2 * k) }

/// How tall the car still stands `t` seconds after the wheels reached it, `from` to LOW, with a shudder.
func squashAt(_ t: Double, _ from: Double = 1) -> Double {
    let down = from - (from - LOW) * smooth(t / SETTLE)
    return down * (1 + 0.16 * exp(-t * 7) * sin(t * 34))
}

/// The getting up, `t` seconds into it: how tall it stands, how hard it is shaking, and how far off the road it is.
func riseAt(_ t: Double) -> (tall: Double, shake: Double, hop: Double) {
    if t < RATTLE {
        let r = t / RATTLE
        return (LOW * (1 + 0.45 * r * abs(sin(t * 30))), SHAKE * (0.3 + 0.7 * r), 0)
    }
    let p = t - RATTLE
    if p >= SPRING { return (1, 0, 0) }
    let rest = 1 - smooth((p - 0.55) / (SPRING - 0.55))
    let wobble = (1 - LOW) * exp(-3.4 * p) * cos(15 * p) * rest
    return (1 - wobble, 0, HOP * max(0, sin(min(1, p / 0.42) * Double.pi)))
}

final class Rollover {
    struct Flat {
        let car: Car; let shell: CrNode?; let x, z, yaw: Double
        /// Where the shell lay, before any shaking.
        let at: CV3
        /// ...and the size it was handed over at.
        let scale: CV3
        var t = 0.0, from = 1.0
        var up: Double? = nil
        var kicked = [false, false, false, false]
        var tall: Double { up.map { riseAt($0).tall } ?? squashAt(t, from) }
    }
    /// Whether a flat car can drive on from where it lies.
    enum Room { case yes, wait, never }
    private let taxi: Car
    private let room: (Car) -> Room
    private let onPop: (Car) -> Void
    private let onUp: (Car) -> Void
    private let onGone: (Car, CrNode?) -> Void
    private let onLand: () -> Void
    private let revive: (Car) -> Bool
    private(set) var flats: [Flat] = []
    private var owed: [(car: Car, t: Double)] = []
    private var wheels = [(y: Double, v: Double)](repeating: (0, 0), count: 4)
    /// Whether the taxi has a wheel up on something.
    private(set) var climbing = false
    private var cap = Double.infinity, reach = 0.0

    /// - onPop: the moment one springs up. onUp: whole again, back to the traffic on the spot.
    /// - onGone: one taken off the road while it lay there is going. onLand: the taxi back on the road with all four.
    /// - revive: back into the traffic; asked again until it says yes.
    init(taxi: Car, room: @escaping (Car) -> Room, onPop: @escaping (Car) -> Void, onUp: @escaping (Car) -> Void,
         onGone: @escaping (Car, CrNode?) -> Void, onLand: @escaping () -> Void, revive: @escaping (Car) -> Bool) {
        self.taxi = taxi; self.room = room; self.onPop = onPop; self.onUp = onUp; self.onGone = onGone; self.onLand = onLand; self.revive = revive
    }

    /// The height of a car flattened at `f` under the point (x, z).
    static func heightOver(_ f: Flat, _ x: Double, _ z: Double) -> Double {
        let dx = x - f.x, dz = z - f.z
        let u = abs(dx * cos(f.yaw) - dz * sin(f.yaw))
        let w = abs(dx * sin(f.yaw) + dz * cos(f.yaw))
        let along = 1 - smooth((u - (CAR_LEN / 2 - 0.3)) / 0.95)
        let across = 1 - smooth((w - (CAR_W / 2 - 0.15)) / 0.75)
        return TALL * f.tall * along * across
    }

    func flatten(_ car: Car, _ shell: CrNode?) {
        flats.append(Flat(car: car, shell: shell, x: car.x, z: car.z, yaw: car.yaw, at: shell?.position ?? CV3(0, 0, 0), scale: shell?.scale ?? CV3(1, 1, 1)))
        cap = taxi.v
        reach = REACH
    }

    /// The shell as it stands: squashed, shaking, or in the air.
    private func pose(_ f: Flat) {
        guard let shell = f.shell else { return }
        let k = f.tall
        // Squashed it spreads, and blown up past its own size it swells every way at once.
        let wide = k < 1 ? (1 - k) * 0.34 : (k - 1) * 0.6
        let long = k < 1 ? (1 - k) * 0.16 : (k - 1) * 0.35
        shell.scale = CV3(f.scale.x * (1 + long), f.scale.y * k, f.scale.z * (1 + wide))
        let (shake, hop) = f.up.map { up -> (Double, Double) in let r = riseAt(up); return (r.shake, r.hop) } ?? (0, 0)
        shell.position = CV3(f.at.x + shake * sin(f.t * 71), f.at.y + hop, f.at.z + shake * sin(f.t * 83 + 1))
        shell.setEuler(shake * sin(f.t * 62), f.yaw + shake * 0.7 * sin(f.t * 53), 0, "YXZ")
    }

    func update(_ dt: Double) {
        var still: [Flat] = []
        for var f in flats {
            f.t += dt
            let under = hypot(taxi.x - f.x, taxi.z - f.z) < NEAR
            if let was = f.up {
                f.up = was + dt
                // Driven over again on its way up: flat again, from however tall it had got.
                if under {
                    f.from = riseAt(was).tall; f.up = nil; f.t = 0; f.kicked = [false, false, false, false]
                } else if was < RATTLE && was + dt >= RATTLE { onPop(f.car) }
            } else if f.t >= FLAT_FOR {
                let can = room(f.car)
                if can != .never {
                    // Blocked for long enough, it gets up regardless.
                    if !under && (can == .yes || f.t >= FLAT_FOR + GIVE_UP) { f.up = 0 }
                } else {
                    onGone(f.car, f.shell)
                    owed.append((f.car, BACK_AFTER))
                    continue
                }
            }
            pose(f)
            // Something may have pulled up over it in the meantime: it stands there until that has gone.
            if let up = f.up, up >= RATTLE + SPRING, room(f.car) == .yes || up >= RATTLE + SPRING + GIVE_UP { onUp(f.car); continue }
            still.append(f)
        }
        flats = still
        var waiting: [(car: Car, t: Double)] = []
        for o in owed {
            let t = o.t - dt
            if t > 0 || !revive(o.car) { waiting.append((o.car, t)) }
        }
        owed = waiting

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
            var w = wheels[k]
            for i in flats.indices {
                let h = Rollover.heightOver(flats[i], x, z)
                ground = max(ground, h)
                if h > 0.25 && !flats[i].kicked[k] { flats[i].kicked[k] = true; w.v = KICK }
            }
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
