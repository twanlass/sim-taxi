import Foundation
import simd

// The dog (shop part `dog`): geometry/dogears.js, the ears' and the tongue's curves, and game/dog.js, what
// flaps them. The hat itself is one of the shop's hats. Like PartsRig.swift there is no kit in here, so
// tools/partstrace builds it and traces it against the web's. PartsMesh.swift bends the meshes.

/// geometry/dogears.js `EAR`, `TONGUE`.
enum EAR { static let length = 1.24, x = 0.0, y = 0.52, z = 0.34 }
enum TONGUE { static let x = 1.6, y = 1.15, length = 1.35 }

/// How the ears (left, then right) and the tongue hang this frame.
struct DogPose {
    struct Ear { var back = 0.0, out = 0.0, tip = 0.0 }
    struct Tongue { var back = 0.0, side = 0.0, tip = 0.0, len = 1.0, out = 1.0 }
    var ears = [Ear(), Ear()]
    var tongue = Tongue()
}

/// Breaths a second.
private let PANT = 2.6
/// Sitting still, `clock` seconds in: ears down, tongue out and panting.
func dogIdle(_ clock: Double, out: Double = 1) -> DogPose {
    let breath = sin(clock * Double.pi * 2 * PANT)
    // An ear goes now and then, as they do.
    let twitch = max(0, sin(clock * 1.3) - 0.9) * 10 * sin(clock * 34)
    return DogPose(ears: [.init(back: 0.1, out: 0.12 + 0.02 * breath, tip: 0.1),
                          .init(back: 0.1 + 0.16 * twitch, out: 0.12 - 0.02 * breath + 0.1 * abs(twitch), tip: 0.1)],
                   tongue: .init(back: 0.02 + 0.012 * breath, side: 0.34, tip: -0.12 * breath, len: 1 + 0.12 * breath, out: out))
}

private func mix(_ a: Double, _ b: Double, _ t: Double) -> Double { a + (b - a) * t }

/// `earCurve`: an ear's curve off its own root, and the way its width lies. `side` is the hat's side, +1 right;
/// `way` -1 for a hat facing the back of the car, on the ejector seat.
func earCurve(_ side: Double, _ ear: DogPose.Ear, way: Double) -> FlexCurve {
    let L = EAR.length, out = ear.out, back = ear.back
    func aim(_ k: Double) -> V3 { V3(-sin(k) * cos(out) * way, -cos(k) * cos(out), side * sin(out)) }
    let lift = max(0, min(1, back / 1.6))
    // Up and out of the top of the head and folded over, which is most of what says dog.
    let leave = V3(-0.35 * lift * way, mix(0.62, 0.3, lift), side * mix(0.8, 0.9, lift))
    let b = v3Normalize(leave) * (L * 0.4)
    let d = aim(back) * (L * 0.78) + b * 0.9
    let c = aim(back + ear.tip) * (-L * 0.42) + d
    // Rolled flat as it lifts: the camera is above, and an ear edge on to it is a rabbit's.
    let roll = lift * 1.5
    let across = V3(cos(back) * cos(roll), -sin(back) * cos(roll) * way, side * sin(roll) * way)
    return FlexCurve(a: V3(0, 0, 0), b: b, c: c, d: d, across: across)
}

/// Where the end of the tongue is, hung and blown back: geometry/dogears.js `HUNG` to `BLOWN_BAR`.
private struct Lie { var px, py, turn, reach, end, pull, z, bx, by: Double }
private let HUNG = Lie(px: 2.12, py: 1.24, turn: -1.52, reach: 0.95, end: 0, pull: 0.5, z: 0.5, bx: 2.12, by: 1.25)
private let HUNG_BAR = Lie(px: 2.44, py: 1.3, turn: -1.52, reach: 0.95, end: 0, pull: 0.5, z: 0.5, bx: 2.42, by: 1.3)
private let BLOWN = Lie(px: 2.02, py: 1.36, turn: 2.72, reach: 1.1, end: 0.62, pull: 0.86, z: 0.62, bx: 2.3, by: 1.06)
private let BLOWN_ENGINE = Lie(px: 2.04, py: 1.34, turn: 1.94, reach: 1, end: 0.1, pull: 0.5, z: 0.5, bx: 2.2, by: 1.08)
private let BLOWN_BAR = Lie(px: 2.42, py: 1.32, turn: 1.74, reach: 1, end: 0.1, pull: 0.5, z: 0.5, bx: 2.5, by: 1.14)

/// `tongueCurve`, car-local: out through the ram bar with a `bar` on, up in front of the motor with an `engine`,
/// and thrown off a `hood` sprung that many radians.
func tongueCurve(_ t: DogPose.Tongue, bar: Bool, engine: Bool, hood: Double) -> FlexCurve {
    let from = bar ? HUNG_BAR : HUNG
    let to = bar ? BLOWN_BAR : engine ? BLOWN_ENGINE : BLOWN
    let lie = bar || engine ? t.back : t.back * (1 - min(1, abs(hood) * 5))
    func at(_ k: KeyPath<Lie, Double>) -> Double { mix(from[keyPath: k], to[keyPath: k], lie) }
    // Swung round the pivot, down past straight ahead and over: a straight mix goes through the grille.
    let turn = at(\.turn) + t.tip * 0.3
    let reach = at(\.reach) * t.len
    let end = turn + at(\.end) + t.tip * 0.3
    let across = t.side * at(\.z), pull = reach * at(\.pull)
    let a = V3(TONGUE.x, TONGUE.y, 0)
    var b = V3(at(\.bx), at(\.by), 0)
    var d = V3(at(\.px) + cos(turn) * reach, at(\.py) + sin(turn) * reach, across)
    var c = V3(d.x - cos(end) * pull, d.y - sin(end) * pull, across * 0.5)
    if t.out < 1 {
        let k = max(0.02, t.out)
        b = (b - a) * k + a
        c = (c - a) * k + a
        d = (d - a) * k + a
    }
    return FlexCurve(a: a, b: b, c: c, d: d)
}

/// An ear and the tongue, straight as geometry/dogears.js builds them.
func dogEarStrap(_ positions: [Float], _ normals: [Float]) -> Flexible { strap(positions, normals, EAR.length) }
func dogTongueStrap(_ positions: [Float], _ normals: [Float]) -> Flexible { strap(positions, normals, TONGUE.length) }
private func strap(_ positions: [Float], _ normals: [Float], _ length: Double) -> Flexible {
    Flexible(positions: positions, normals: normals,
             along: { max(0, min(1, Double(positions[$0 * 3]) / length)) }, mid: { $0 * length })
}

/// game/dog.js `createDog`: the ears stream back with speed, the tongue blows up over the hood, whips in a
/// drift, and hangs there panting when the car stops. It does nothing else.
final class Dog {
    private let taxi: Car
    private let fitted: () -> Bool
    private let pose: (DogPose) -> Void
    private let forces: CarForces
    // Left, then right. The two are never quite in step.
    private let ears = [0.0, 1.0].map { n in
        (back: PartSpring(k: 95 + n * 14, c: 6.5, min: -0.75, max: 2.3), out: PartSpring(k: 80 + n * 12, c: 5.5, min: 0.06, max: 1.05),
         tip: PartSpring(k: 60, c: 5, min: -1, max: 1))
    }
    private let blown = PartSpring(k: 70, c: 8.5, min: 0, max: 1)
    private let swing = PartSpring(k: 62, c: 3.6, min: -1.25, max: 1.25)
    private var shown = dogIdle(0)
    /// For the slobber (Slobber.swift): how stopped it is, and how hard the tongue is thrown about.
    struct Push { var calm = 1.0, back = 0.0, whip = 0.0, brake = 0.0 }
    private(set) var push = Push()
    private var clock = 0.0
    private var loll = 1.0            // the side it was last thrown to, where it stays
    private var calm = 1.0

    /// - height: the drawn taxi's y, for the kerbs and landings.
    init(taxi: Car, height: @escaping () -> Double, fitted: @escaping () -> Bool, pose: @escaping (DogPose) -> Void) {
        self.taxi = taxi; self.fitted = fitted; self.pose = pose
        forces = CarForces(taxi, height: height)
    }

    private static func smooth(_ x: Double, _ a: Double, _ b: Double) -> Double {
        let t = max(0, min(1, (x - a) / (b - a)))
        return t * t * (3 - 2 * t)
    }

    func update(_ dt: Double) {
        if !fitted() || !(dt > 0) { return }
        clock += dt
        forces.update(dt)
        let (along, side, jolt) = (forces.along, forces.side, forces.jolt)
        let v = abs(taxi.v), limp = taxi.crashed
        let wind = limp ? 0 : Dog.smooth(v, 1.5, 17), fast = limp ? 0 : Dog.smooth(v, 15, 25)
        let air = airborneHeight(taxi) > 0.25 ? 1.0 : 0
        let drift = taxi.drift != nil && !limp ? 1.0 : 0
        calm += ((v < 1.2 && !limp ? 1 : 0) - calm) * (1 - exp(-dt * 5))
        for (n, ear) in ears.enumerated() {
            let s = n == 1 ? 1.0 : -1, late = Double(n)
            let flap = sin(clock * (19 + 5 * fast) + late * 2.1)
            ear.back.v += abs(jolt) * 0.55
            ear.out.v += abs(jolt) * 0.8
            // Thrown back by the gas and forward by the brakes; turning left throws both of them right.
            let streaming = 0.1 + 0.9 * wind + 0.1 * fast + 0.45 * air
            ear.back.step(streaming + along * 0.017 + 0.07 * wind * flap, dt)
            let spread = 0.12 + 0.38 * wind + 0.45 * air
            ear.out.step(spread + s * side * 0.02 + 0.06 * wind * sin(clock * 13 + late), dt)
            ear.tip.step(0.1 - ear.back.v * 0.06 + (0.2 + 0.2 * fast) * wind * flap, dt)
            shown.ears[n] = .init(back: ear.back.x, out: ear.out.x, tip: ear.tip.x)
        }
        if abs(side) > 9 { loll = side > 0 ? 1 : -1 }
        let breath = sin(clock * Double.pi * 2 * PANT) * calm
        blown.step(Dog.smooth(v, 7, 12) * (limp ? 0 : 1) + 0.012 * breath, dt)
        // The whip: in a drift it is thrown out and cracks back across, about twice a second.
        let whip = drift * 0.95 * sin(clock * Double.pi * 2 * 2.1)
        swing.step(loll * 0.34 + side * 0.022 + whip + 0.1 * wind * sin(clock * 9), dt)
        let back = blown.x
        let flick = back * (0.3 + 0.2 * fast) * sin(clock * 21)
        shown.tongue = .init(back: back, side: swing.x, tip: -0.12 * breath + flick - blown.v * 0.05,
                             len: 1 + 0.12 * breath + 0.05 * back * sin(clock * 17), out: 1)
        push = Push(calm: limp ? 0 : calm, back: back, whip: swing.v, brake: limp ? 0 : -along)
        pose(shown)
    }

    func reset() {
        forces.reset()
        for ear in ears { ear.back.reset(); ear.out.reset(); ear.tip.reset() }
        blown.reset()
        swing.reset()
        loll = 1
        calm = 1
    }
}
