import Foundation

// game/goose.js: the roof goose (shop part `goose`). It honks at riders on the kerb as the taxi goes by,
// which does nothing, and it squawks at whatever is chasing the taxi and gets close: the neck stretches
// out, the head swells, and the noise stuns everything in front of it.

let SQUAWK_REACH = 10.0            // units from the taxi's middle to the middle of whatever it squawks at
let SQUAWK_REACH_UP = 24.0         // ...and over the ground to a helicopter, which holds off behind
private let SQUAWK_CONE = 0.65     // rad either side of where it is facing that the noise catches
private let HONK_REACH = 12.0
private let HONK_TIME = 0.62
private let HONK_REST = 1.6        // s between honks
private let WIND = 0.2             // s drawn back, swelling
private let SQUAWK = 0.8           // s of noise
private let BACK = 0.35            // s home
private let SQUAWK_REST = 0.7      // s before the next
private let SWELL = 2.9            // times the size its head and bill are while it does it
private let STRETCH = 1.75         // the neck, before `GOOSE.size`
private let SHOVE = 4.0            // u/s, away from the taxi
private let SPIN = 2.2             // rad/s
private let STUN = 2.6             // s
private let RATTLE = 0.9           // s a stunned car shakes on its springs
private let EASY = 1.25            // rad the neck stands up from level when nothing is going on
private func wrap(_ a: Double) -> Double { atan2(sin(a), cos(a)) }

final class Goose {
    /// Something after the taxi overhead: the getaway's helicopter.
    struct Flyer { let x, y, z: Double; let stunned: Bool; let stun: (Double) -> Void }
    private enum Target {
        case spot(XZ), car(Car), flyer(() -> Flyer?, Flyer)
        /// Where it is now: a chased car and a helicopter move on under the squawk.
        var at: (x: Double, y: Double?, z: Double) {
            switch self {
            case .spot(let p): return (p.x, nil, p.z)
            case .car(let c): return (c.x, nil, c.z)
            case .flyer(let now, let was): let f = now() ?? was; return (f.x, f.y, f.z)
            }
        }
    }
    private struct Act { let squawk: Bool; var t = 0.0; let target: Target; var done = false }

    var onHonk: [() -> Void] = []
    var onSquawk: [() -> Void] = []
    /// Stunned: a car, or nil for the helicopter.
    var onStun: [(Car?) -> Void] = []

    private let taxi: Car
    private let fitted: () -> Bool
    private let riders: () -> [XZ]
    private let chasers: () -> [Car]
    private let flyer: () -> Flyer?
    private let pose: (GoosePose) -> Void
    private var clock = 0.0
    private var act: Act? = nil
    private var honkRest = 0.0, squawkRest = 0.0, yaw = 0.0
    private var rattles: [(car: Car, t: Double)] = []

    init(taxi: Car, fitted: @escaping () -> Bool, riders: @escaping () -> [XZ], chasers: @escaping () -> [Car],
         flyer: @escaping () -> Flyer?, pose: @escaping (GoosePose) -> Void) {
        self.taxi = taxi; self.fitted = fitted; self.riders = riders; self.chasers = chasers; self.flyer = flyer; self.pose = pose
    }

    private func stand() -> XZ {
        XZ(x: taxi.x + cos(taxi.yaw) * ROOF_BACK * TAXI_SCALE, z: taxi.z - sin(taxi.yaw) * ROOF_BACK * TAXI_SCALE)
    }
    private func far(_ x: Double, _ z: Double) -> Double { jsHypot(x - taxi.x, z - taxi.z) }
    private func free(_ c: Car) -> Bool { !c.crashed && !c.staged && !(c.stun > 0) }

    /// Everything it can hear itself catch, not only what it is looking at.
    private func squawk(_ x: Double, _ z: Double) {
        let facing = atan2(-(z - taxi.z), x - taxi.x)
        func caught(_ x: Double, _ z: Double, _ reach: Double) -> Bool {
            far(x, z) < reach && abs(wrap(atan2(-(z - taxi.z), x - taxi.x) - facing)) < SQUAWK_CONE
        }
        for car in chasers() {
            if !free(car) || !caught(car.x, car.z, SQUAWK_REACH + 1.5) { continue }
            let dx = car.x - taxi.x
            let dz = car.z - taxi.z
            let h = jsHypot(dx, dz)
            let d = h != 0 ? h : 1
            let s = jsSign(cos(car.yaw) * dz + sin(car.yaw) * dx)
            let side = s != 0 ? s : 1
            knockCar(car, dx / d * SHOVE, dz / d * SHOVE, side * SPIN, STUN)
            rattles.append((car, 0))
            for cb in onStun { cb(car) }
        }
        if let f = flyer(), !f.stunned, caught(f.x, f.z, SQUAWK_REACH_UP + 2) {
            f.stun(STUN + 0.6)
            for cb in onStun { cb(nil) }
        }
    }
    /// `joltRoll` is the pose's own way in for a car shaken from outside (Flatbed.swift uses it).
    private func shake(_ dt: Double) {
        for i in rattles.indices {
            rattles[i].t += dt
            let left = 1 - rattles[i].t / RATTLE
            rattles[i].car.joltRoll = left > 0 ? 0.2 * left * sin(rattles[i].t * 46) : 0
        }
        rattles.removeAll { 1 - $0.t / RATTLE <= 0 }
    }

    private func nearest<T>(_ list: [T], _ reach: Double, _ at: (T) -> (Double, Double)) -> T? {
        var best: T? = nil
        var d = reach
        for c in list {
            let (x, z) = at(c)
            let h = far(x, z)
            if h < d { d = h; best = c }
        }
        return best
    }

    func update(_ dt: Double) {
        clock += dt
        honkRest -= dt
        squawkRest -= dt
        shake(dt)
        if !fitted() { act = nil; return }
        let awake = !taxi.crashed && !taxi.staged
        if !awake { act = nil }
        if awake && act?.squawk != true && squawkRest <= 0 {
            var target: Target? = nearest(chasers().filter(free), SQUAWK_REACH) { ($0.x, $0.z) }.map { .car($0) }
            if target == nil, let f = flyer(), !f.stunned, far(f.x, f.z) < SQUAWK_REACH_UP { target = .flyer(flyer, f) }
            if let target { act = Act(squawk: true, target: target); for cb in onSquawk { cb() } }
        }
        if awake && act == nil && honkRest <= 0, let rider = nearest(riders(), HONK_REACH, { ($0.x, $0.z) }) {
            act = Act(squawk: false, target: .spot(rider))
            for cb in onHonk { cb() }
        }

        // Standing easy: looking about, and the neck nodding along with the drive.
        var toYaw = sin(clock * 0.7) * 0.7 + sin(clock * 1.9) * 0.25
        var pitch = EASY + 0.08 * sin(clock * 5)
        var neck = GOOSE.rest + 0.03 * sin(clock * 5 + 1)
        var jaw = 0.0
        var level = 1.0
        var head = 1.0
        var rate = 6.0
        if act != nil {
            act!.t += dt
            let a = act!
            let p = stand()
            let to = a.target.at
            toYaw = wrap(atan2(-(to.z - p.z), to.x - p.x) - taxi.yaw)
            let t = a.t
            if !a.squawk {
                // Three jabs, bill open on each.
                let jab = abs(sin((t / HONK_TIME) * Double.pi * 3))
                pitch = EASY - 0.45 - 0.2 * jab
                neck = GOOSE.rest * (1.1 + 0.35 * jab)
                jaw = 0.75 * jab
                rate = 16
                if t >= HONK_TIME { act = nil; honkRest = HONK_REST }
            } else {
                // Straight at them: flat for a car, up for the helicopter.
                let at = to.y.map { atan2($0 - 4, jsHypot(to.x - p.x, to.z - p.z)) } ?? 0.02
                // Drawn back first, then out in a few frames, held shaking, and home.
                let wind = min(1, t / WIND)
                let out = t < WIND ? -0.35 * sin(wind * Double.pi / 2)
                    : t < WIND + SQUAWK ? 1 - 1.35 * exp(-(t - WIND) * 30)
                    : max(0, 1 - (t - WIND - SQUAWK) / BACK)
                let loud = t >= WIND && t < WIND + SQUAWK
                let shiver = loud ? sin(t * 74) : 0
                pitch = EASY + (at - EASY) * max(0, out) + (out < 0 ? 0.3 * -out : 0) + 0.03 * shiver
                neck = GOOSE.rest + (STRETCH - GOOSE.rest) * out + 0.05 * shiver
                jaw = loud ? 1.05 + 0.18 * shiver : 0.1
                level = 1 - max(0, out)
                let swell = t < WIND ? 0.45 * wind : t < WIND + SQUAWK ? 1 + 0.06 * shiver : max(0, 1 - (t - WIND - SQUAWK) / BACK)
                head = 1 + (SWELL - 1) * swell
                rate = 40
                if !a.done && t >= WIND + 0.05 { act!.done = true; squawk(to.x, to.z) }
                if t >= WIND + SQUAWK + BACK { act = nil; squawkRest = SQUAWK_REST }
            }
        }
        yaw = wrap(yaw + wrap(toYaw - yaw) * (1 - exp(-rate * dt)))
        pose(GoosePose(yaw: yaw, pitch: pitch, neck: neck, jaw: jaw, level: level, head: head))
    }

    /// In full voice, for the notes (Squawk.swift).
    var loud: Bool { act.map { $0.squawk && $0.t >= WIND + 0.05 && $0.t < WIND + SQUAWK } ?? false }
    func reset() {
        act = nil
        honkRest = 0
        squawkRest = 0
        for r in rattles { r.car.joltRoll = 0 }
        rattles = []
    }
}
