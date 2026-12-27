import Foundation
import simd

// The dog (shop part `dog`): geometry/dogears.js, the ears' and the tongue's curves, and game/dog.js, what
// flaps them. The hat itself is one of the shop's hats. Like PartsRig.swift there is no kit in here, so
// tools/partstrace builds it and traces it against the web's. PartsMesh.swift bends the meshes.

/// geometry/dogears.js `EAR`, `TONGUE`.
enum EAR { static let length = 1.34, x = -0.06, y = 0.43, z = 0.43 }
enum TONGUE { static let x = 1.6, y = 1.15, length = 1.2, hang = 0.9 }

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

/// `earCurve`: an ear's curve off its own root. `side` is the hat's side, +1 right; `way` -1 for a hat facing
/// the back of the car, on the ejector seat.
func earCurve(_ side: Double, _ ear: DogPose.Ear, way: Double) -> FlexCurve {
    let L = EAR.length, out = ear.out
    func aim(_ k: Double) -> V3 { V3(-sin(k) * cos(out) * way, -cos(k) * cos(out), side * sin(out)) }
    let lift = max(0, min(1, ear.back / 1.6))
    // It leaves the hat sideways and folds over, and never quite along z, where a strap has no up.
    let leave = V3(-0.6 * lift * way, mix(-0.3, 0.22, lift), side * mix(0.8, 0.5, lift))
    let root: Double = L * mix(0.36, 0.27, lift), share: Double = mix(0.82, 0.62, lift)
    let b = v3Normalize(leave) * root
    let d = aim(ear.back) * (L * 0.82) + b * share
    let c = aim(ear.back + ear.tip) * (-L * 0.36) + d
    return FlexCurve(a: V3(0, 0, 0), b: b, c: c, d: d)
}

/// `tongueCurve`, car-local: over the ram bar's rail with a `bar` on, and round the motor with an `engine`.
func tongueCurve(_ t: DogPose.Tongue, bar: Bool, engine: Bool) -> FlexCurve {
    let back = t.back, hung = 1 - back
    // Swung round a pivot in front of the lip, down past straight ahead and over.
    let turn = mix(-1.48, 2.62, back)
    let reach = mix(TONGUE.hang, engine ? 0.86 : 1.02, back) * t.len
    let px = TONGUE.x + 0.33 + (bar ? 0.34 * hung : 0)
    let py = TONGUE.y + 0.1 + (bar ? 0.12 : 0) * hung + 0.1 * back
    let a = V3(TONGUE.x, TONGUE.y, 0)
    var d = V3(px + cos(turn) * reach, py + sin(turn) * reach, t.side * mix(0.5, engine ? 0.95 : 0.62, back))
    let end = turn + t.tip + 0.3 * back
    var c = V3(-cos(end), -sin(end), 0) * (reach * 0.5) + d
    c.z = d.z * mix(0.45, engine ? 0.95 : 0.6, back)
    var b = V3(TONGUE.x + 0.36 + (bar ? 0.3 * hung : 0), TONGUE.y + 0.12 * back + (bar ? 0.2 * hung : 0), t.side * 0.08)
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
    private let blown = PartSpring(k: 70, c: 8.5, min: 0, max: 1.06)
    private let swing = PartSpring(k: 62, c: 3.6, min: -1.25, max: 1.25)
    private var shown = dogIdle(0)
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
            let streaming = 0.1 + 1.42 * wind + 0.12 * fast + 0.45 * air
            ear.back.step(streaming + along * 0.017 + 0.07 * wind * flap, dt)
            let spread = 0.12 + 0.3 * wind + 0.55 * air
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
