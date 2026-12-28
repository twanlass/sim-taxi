import Foundation
import simd

// game/airbag.js: the airbag (shop part `airbag`). The hit that would have wrecked the taxi blows it up into a
// giant beach ball instead: it bounces on down the street over whatever is in the way, then pops, and the taxi
// drops back onto its wheels. One use. Who is saved, and when, is Sim/Collisions.swift (`onSave`) for a car and
// Game/GraveSmash.swift for a wall; `CrashWire.airbagSave` is what they both end in. While it is up the car wears
// `taxi.ball`, which the collisions, the cops and Game/FreeDrive.swift ask about.
//
// `BallBounce` is the bounce on its own, compared with the web's by tools/partstrace.mjs. `Airbag` is the drawing.

/// How long it is up before it looks for somewhere to pop, s, and how long it will go on looking.
let BALL_TIME = 3.4
private let BALL_LONGEST = 6.0
/// After the pop, how long nothing can be a hit, s: it may have come down beside something.
let BALL_GRACE = 1.2
/// geometry/airbagball.js.
let AIRBAG_R = 2.45

private let G = 27.0                // u/s²
private let POP_UP = 13.0           // u/s it goes up at as it inflates: 3.1 units, clear of a car's roof
private let BOUNCE = 0.86           // of the speed kept over a bounce...
private let BOUNCE_MIN = 8.5        // ...and never under this, or it would be a ball rolling
private let OFF_CAR = 12.0          // u/s off a car's roof
private let OFF_TRUCK = 14.5
private let CAR_TOP = 1.75
private let TRUCK_TOP = 2.7
private let AGAIN = 0.45            // s before the same car counts again
private let KNOCK = 6.5             // u/s a car it lands beside is pushed away at
private let STUN = 1.3              // s
private let CLEAR = 3.6             // units to the nearest car, to pop beside
private let INFLATE = 0.24          // s
private let RETURN = 0.32           // s the taxi takes to come back
private let TINY = 0.02             // the taxi's scale inside it
private let SQUASH = 0.34           // how flat a hard landing gets it
private let SHREDS = 42
private let SHRED_LIFE = 1.5
/// The scraps' paint: `taxiBody`, `ballWhite`, `ballRed`, `ballBlue`.
private let PAINTS = [0xF5C130, 0xFBF7EC, 0xE2402F, 0x2C7BE0].map(colorHex)

// main.js: the beat of slow motion to see what just happened.
private let AIRBAG_SLOW = 0.28
private let AIRBAG_HOLD = 420.0     // ms at that, wallclock...
private let AIRBAG_EASE = 380.0     // ...and back up to speed

private func smooth(_ u: Double) -> Double { let t = max(0, min(1, u)); return t * t * (3 - 2 * t) }
/// Past 1 and back: how anything filled with air arrives.
private func swell(_ u: Double) -> Double { let t = min(1, u) - 1; return 1 + 3.2 * t * t * t + 2.2 * t * t }

/// `createBallBounce`: height, landings, and the cars it lands on.
final class BallBounce {
    struct State { var t = 0.0, y = 0.0, v = POP_UP, squash = 0.0, squashV = 0.0; var bounces = 0 }
    private(set) var state: State? = nil
    private let cars: () -> [Car]
    private let taxi: Car
    private var last: [ObjectIdentifier: Double] = [:]

    var onStart: [() -> Void] = []
    /// How hard, u/s.
    var onBounce: [(Double) -> Void] = []
    var onCar: [(Car, (hit: Double, onRoof: Bool, y: Double)) -> Void] = []
    var onPop: [() -> Void] = []

    init(cars: @escaping () -> [Car], taxi: Car) { self.cars = cars; self.taxi = taxi }

    /// The nearest point of `other`'s body to the ball's middle, on the flat.
    private func gapTo(_ other: Car) -> Double {
        let c = cos(other.yaw), s = -sin(other.yaw)
        let dx = taxi.x - other.x, dz = taxi.z - other.z
        let along = dx * c + dz * s, over = -dx * s + dz * c
        let l = (other.isTruck ? TRUCK_LEN : CAR_LEN) / 2, w = (other.isTruck ? TRUCK_W : CAR_W) / 2
        return hypot(max(0, abs(along) - l), max(0, abs(over) - w))
    }

    func start() {
        state = State()
        last.removeAll()
        taxi.ball = true
        taxi.stalled = false
        taxi.stun = 0
        for cb in onStart { cb() }
    }

    /// Down on something: back up off it, harder or softer.
    private func rebound(_ s: inout State, _ speed: Double, _ hit: Double) {
        s.v = speed
        s.squashV -= min(9, 3 + hit * 0.35)
        s.bounces += 1
    }

    private func step(_ dt: Double) {
        guard var s = state else { return }
        s.t += dt
        s.v -= G * dt
        s.y += s.v * dt
        // A stiff spring, so each landing rings for a wobble or two.
        s.squashV += (-420 * s.squash - 13 * s.squashV) * dt
        s.squash += s.squashV * dt

        let cars = self.cars()
        for other in cars {
            if other === taxi || other.crashed || other.staged { continue }
            if abs(other.x - taxi.x) > 8 || abs(other.z - taxi.z) > 8 { continue }
            let top = other.isTruck ? TRUCK_TOP : CAR_TOP
            if s.y > top { continue }
            // How wide the ball is at the height of its roof.
            let rise = s.y + AIRBAG_R - top
            let reach = rise <= 0 ? AIRBAG_R : sqrt(max(0, AIRBAG_R * AIRBAG_R - rise * rise))
            let gap = gapTo(other)
            if gap >= reach || s.t - (last[ObjectIdentifier(other)] ?? -1) < AGAIN { continue }
            last[ObjectIdentifier(other)] = s.t
            let hit = max(0, -s.v)
            let onRoof = s.v < 0 && gap < reach * 0.5
            if !onRoof {
                let dx = other.x - taxi.x, dz = other.z - taxi.z
                let far = hypot(dx, dz), d = far == 0 ? 1 : far
                let k = (KNOCK + abs(taxi.v) * 0.12) / (other.isTruck ? 2 : 1)
                let sg = jsSign(cos(other.yaw) * dz + sin(other.yaw) * dx), side = sg != 0 ? sg : 1
                knockCar(other, dx / d * k, dz / d * k, side * 1.4, STUN)
            } else { other.stun = max(other.stun, STUN * 0.6) }
            rebound(&s, other.isTruck ? OFF_TRUCK : OFF_CAR, hit)
            for cb in onCar { cb(other, (hit: hit, onRoof: onRoof, y: s.y)) }
        }

        if s.y > 0 || s.v > 0 { state = s; return }
        let hit = -s.v
        s.y = 0
        let open = !cars.contains { $0 !== taxi && !$0.crashed && hypot($0.x - taxi.x, $0.z - taxi.z) < CLEAR }
        if (s.t >= BALL_TIME && open && taxi.hopFrom == nil) || s.t >= BALL_LONGEST { pop(); return }
        rebound(&s, max(BOUNCE_MIN, hit * BOUNCE), hit)
        state = s
        for cb in onBounce { cb(hit) }
    }

    func pop() {
        if state == nil { return }
        state = nil
        taxi.ball = false
        taxi.ballGrace = BALL_GRACE
        for cb in onPop { cb() }
    }

    func update(_ dt: Double) {
        if taxi.ballGrace > 0 { taxi.ballGrace -= dt }
        // In small steps, so a slow frame does not carry it into the road or through a roof.
        let n = max(1, Int((dt / (1.0 / 120)).rounded(.up)))
        for _ in 0..<n where state != nil { step(dt / Double(n)) }
    }

    /// A new run: down, and no pop.
    func reset() { state = nil; taxi.ball = false; taxi.ballGrace = 0; last.removeAll() }
}

/// `createAirbag`: the ball, the taxi inside it, and what is left when it goes.
final class Airbag {
    static let poolName = "airbag-shreds"
    let bounce: BallBounce
    /// The web's `root` and `ball` in one: where it is, how it has rolled, and how squashed it is. The squash is
    /// along the world's axes and the roll is the ball's own, so they are two nodes, as there. On the crash tape.
    let root = CrNode("airbag"), ball = CrNode("airbag-ball")
    private let taxi: Car
    /// The drawn taxi, shrunk away inside the ball while it is up.
    private let group: CrNode
    private let full: CV3
    /// s since the pop, while the taxi comes back.
    private var back = Double.infinity
    private var lastX = 0.0, lastZ = 0.0
    private var firedAt = -Double.infinity

    private struct Bit { var age = Double.infinity, at = V3(0, 0, 0), v = V3(0, 0, 0), q = identityQ, axis = V3(0, 1, 0), spin = 0.0, size = 1.0 }
    private var bits = [Bit](repeating: Bit(), count: SHREDS)
    private(set) var shreds = InstanceSet()

    init(cars: @escaping () -> [Car], taxi: Car, group: CrNode) {
        self.taxi = taxi
        self.group = group
        full = group.scale
        bounce = BallBounce(cars: cars, taxi: taxi)
        root.add(ball)
        root.visible = false
        for i in 0..<SHREDS { shreds.paint(i, PAINTS[i % PAINTS.count]) }
        bounce.onStart.append { [unowned self] in
            root.visible = true
            back = .infinity
            // Lying across the way it is going, so the panels turn over as it rolls.
            ball.quaternion = axisAngle(V3(0, 1, 0), taxi.yaw)
            lastX = taxi.x
            lastZ = taxi.z
        }
        bounce.onPop.append { [unowned self] in
            root.visible = false
            back = 0
            // Onto its springs, as off any drop.
            taxi.bounceT = 0
            taxi.bounceGain = 1.5
            burst()
        }
    }

    var active: Bool { bounce.state != nil }
    /// How far over the taxi's roof what floats above it has to go, world units.
    var headroom: Double { bounce.state.map { $0.y + AIRBAG_R * 2 - 1.6 } ?? 0 }

    func start(at now: Double) { firedAt = now; bounce.start() }

    /// main.js `airbagBeat`: what the frame's time is multiplied by.
    func beat(_ now: Double) -> Double {
        let u = (now - firedAt - AIRBAG_HOLD) / AIRBAG_EASE
        return u <= 0 ? AIRBAG_SLOW : u >= 1 ? 1 : AIRBAG_SLOW + (1 - AIRBAG_SLOW) * u * u * (3 - 2 * u)
    }

    private func burst() {
        func random() -> Double { Double.random(in: 0..<1) }
        for i in bits.indices {
            let a = random() * Double.pi * 2, e = random() * 1.5 - 0.25
            let out = V3(cos(a) * cos(e), sin(e), sin(a) * cos(e))
            var b = Bit()
            b.at = V3(taxi.x, ROAD_Y + taxi.shownLift + AIRBAG_R, taxi.z) + out * (AIRBAG_R * 0.9)
            b.v = out * (6 + random() * 7) + V3(cos(taxi.yaw) * taxi.v * 0.5, 4, -sin(taxi.yaw) * taxi.v * 0.5)
            let axis = V3(random() - 0.5, random() - 0.5, random() - 0.5), l = simd_length(axis)
            b.axis = l > 0 ? axis / l : V3(0, 1, 0)
            b.spin = 6 + random() * 10
            b.size = 0.6 + random() * 0.8
            b.age = -random() * 0.03
            bits[i] = b
        }
        shreds.count = SHREDS
    }
    private func flutter(_ dt: Double) {
        if shreds.count == 0 { return }
        var live = false
        for i in bits.indices {
            bits[i].age += dt
            if bits[i].age >= SHRED_LIFE { shreds.put(i, compose(V3(0, 0, 0), identityQ, V3(0, 0, 0))); continue }
            live = true
            var b = bits[i]
            // Thrown hard, then it is a scrap of vinyl in the air.
            b.v *= exp(-dt * 2.6)
            b.v.y -= 11 * dt
            b.at += b.v * dt
            if b.at.y < ROAD_Y + 0.05 { b.at.y = ROAD_Y + 0.05; b.v = V3(0, 0, 0); b.spin = 0 }
            b.q = multiplyQuaternions(axisAngle(b.axis, b.spin * dt), b.q)
            shreds.put(i, compose(b.at, b.q, V3(repeating: b.size * min(1, (SHRED_LIFE - b.age) / 0.3))))
            bits[i] = b
        }
        if !live { shreds.count = 0 }
    }

    /// Every tick, after `CrashWire` has put the taxi's group where the traffic has it.
    func update(_ dt: Double) {
        let was = active
        bounce.update(dt)
        flutter(dt)
        if let s = bounce.state {
            let deck = ROAD_Y + taxi.shownLift + taxi.kerbLift
            let grown = swell(s.t / INFLATE)
            // Flatter and wider on the road, longer in the air, and its foot always where the bounce says.
            let flat = 1 + max(-SQUASH, min(SQUASH * 0.6, s.squash))
            let wide = 1 / sqrt(flat)
            root.scale = CV3(grown * wide, grown * flat, grown * wide)
            let middle = deck + s.y + AIRBAG_R * grown * flat
            root.position = CV3(taxi.x, middle, taxi.z)
            let dx = taxi.x - lastX, dz = taxi.z - lastZ, d = hypot(dx, dz)
            if d > 1e-5 { ball.quaternion = multiplyQuaternions(axisAngle(V3(dz / d, 0, -dx / d), d / AIRBAG_R), ball.quaternion) }
            lastX = taxi.x
            lastZ = taxi.z
            group.scale = full * max(TINY, 1 - smooth(s.t / (INFLATE * 0.7)))
            group.position.y = deck + (middle - deck) * smooth(s.t / INFLATE)
        } else if back < RETURN || was {
            back = min(RETURN, back + dt)
            group.scale = full * max(TINY, swell(back / RETURN))
        }
        taxi.headroom = headroom
    }

    private var shown = false
    func pose(kit: Kit) {
        if !shown { kit.node(Airbag.poolName)?.visible = true; shown = true }   // baked hidden, as every empty pool is
        guard let r = kit.node("airbag"), let b = kit.node("airbag-ball") else { return }
        r.visible = root.visible
        r.position = SIMD3(Float(root.position.x), Float(root.position.y), Float(root.position.z))
        r.scale = SIMD3(Float(root.scale.x), Float(root.scale.y), Float(root.scale.z))
        let q = ball.quaternion
        b.quaternion = simd_quatf(ix: Float(q.x), iy: Float(q.y), iz: Float(q.z), r: Float(q.w))
    }

    /// Put it down where it is, whole, for a new run.
    func reset() {
        bounce.reset()
        root.visible = false
        back = .infinity
        firedAt = -.infinity
        shreds.count = 0
        taxi.headroom = 0
        group.scale = full
    }
}
