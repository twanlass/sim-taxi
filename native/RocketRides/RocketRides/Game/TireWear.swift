import Foundation
import simd

// game/tirewear.js: the monster wheels wearing out. A set flattens so many cars (`Part.lasts`). Over the last
// WORN of them the wheels go soft one after another, wobble, thump, smoke and let the taxi down on its left side;
// after the last one, once the taxi is back on the road, all four fly off and it drops onto the wheels they went
// on over. Drawn only. The reasons are in the web file.
//
// The wheels are the kit's nodes (`TaxiPartsRig`), under the taxi, so the replay's tape has all of it.

let WORN = 5
private let DROP = 0.46, THUMP = 0.09, WOBBLE = 0.4, BULGE = 0.28
/// Which goes first, and how far down each goes in the end.
private let ORDER: [(front: Bool, side: Double, sink: Double)] = [
    (false, -1, 1), (true, 1, 0.3), (true, -1, 0.85), (false, 1, 0.2),
]
private let PUFF_EVERY = 1.7
private let WAIT = 1.2
private let G = 34.0, HOP = 5.0, BOUNCE = 0.3
private let LIFE = 1.9, SHRINK = 0.3
private let R = MONSTER.r * TAXI_SCALE
private let ALONG = MONSTER.axle * TAXI_SCALE
private let ACROSS = MONSTER.z * TAXI_SCALE

/// How soft the `k`th wheel to go is, 0 to 1, with `left` cars left in the set.
func tireSoftness(_ left: Int, _ k: Int) -> Double { max(0, min(1, Double(WORN + 1 - left - k) / 2)) }

final class TireWear {
    /// The wheels as this moves them, by which corner they are at (`TaxiPartsRig` in the app).
    struct Wheels {
        /// On the taxi and showing.
        var shown: () -> Bool
        /// How far one has rolled, rad.
        var turn: (_ front: Bool) -> Double
        /// One bent off its axle and swollen.
        var bend: (_ front: Bool, _ side: Double, _ x: Double, _ y: Double, _ wide: Double) -> Void
        /// Where one is in the taxi's own space.
        var pose: (_ front: Bool, _ side: Double) -> (at: V3, turn: Q4)
        /// The four that fly, in the taxi's own space; nil puts one away.
        var fly: (_ front: Bool, _ side: Double, _ pose: (at: V3, turn: Q4, scale: Double)?) -> Void
    }
    private struct Body { let k: Int; var at: V3, turn: Q4, v: V3, spin: V3, t = 0.0 }

    private let taxi: Car
    private let group: CrNode
    private let wheels: Wheels
    private let left: () -> Int
    private let rng: () -> Double
    var onPuff: (_ x: Double, _ z: Double, _ soft: Double) -> Void = { _, _, _ in }
    /// All four gone, `at` where each was. Take the part off here.
    var onBurst: (_ at: [V3]) -> Void = { _ in }
    var onBounce: (V3) -> Void = { _ in }
    private var due = 0.0
    private var fall: (y: Double, v: Double)? = nil
    private var bodies: [Body] = []
    private var gone = 0.0
    var flying: Bool { !bodies.isEmpty }

    /// `left`: cars left in the set, 0 without one.
    init(taxi: Car, group: CrNode, wheels: Wheels, left: @escaping () -> Int, rng: @escaping () -> Double = { mathRandom() }) {
        self.taxi = taxi; self.group = group; self.wheels = wheels; self.left = left; self.rng = rng
    }

    /// The last car in the set is under the wheels.
    func spent() { if due == 0 { due = WAIT } }
    /// Back on the road with all four, off a car (`Rollover.onLand`).
    func landed() { if due > 0 { due = min(due, 1e-3) } }

    /// Every frame, after the sim has placed the taxi.
    func update(_ dt: Double) {
        if due > 0, !taxi.crashed, !taxi.staged {
            due -= dt
            if due <= 0 {
                due = 0
                if wheels.shown() { burst() }
            }
        }
        if fall != nil { settle(dt) } else { sag(dt) }
        if !bodies.isEmpty { fly(dt) }
    }

    /// A new run, or a new taxi.
    func reset() {
        due = 0; gone = 0; fall = nil
        putAway()
        limp(0, 0, 0)
    }

    private func limp(_ lift: Double, _ roll: Double, _ pitch: Double) { taxi.limpLift = lift; taxi.limpRoll = roll; taxi.limpPitch = pitch }
    private func putAway() {
        for b in bodies { wheels.fly(ORDER[b.k].front, ORDER[b.k].side, nil) }
        bodies = []
    }

    private func sag(_ dt: Double) {
        let n = left(), on = wheels.shown()
        var l = 0.0, r = 0.0, f = 0.0, b = 0.0
        for (k, o) in ORDER.enumerated() where on {
            // Right down between the last car and the burst.
            let soft = n > 0 || due > 0 ? tireSoftness(n, k) : 0
            if soft == 0 { continue }
            // A tilt that goes round with the wheel's own roll is a bent hub.
            let turn = wheels.turn(o.front)
            wheels.bend(o.front, o.side, WOBBLE * soft * cos(turn), WOBBLE * soft * sin(turn), 1 + BULGE * soft)
            let down = soft * (DROP * o.sink - THUMP * abs(sin(turn / 2 + Double(k))))
            if o.side < 0 { l += down } else { r += down }
            if o.front { f += down } else { b += down }
        }
        limp(-(l + r) / 4, atan2(r - l, 4 * ACROSS), atan2(b - f, 4 * ALONG))
        if n <= 0 || tireSoftness(n, 0) < 1 || taxi.staged { return }
        gone += taxi.v * dt
        if gone < PUFF_EVERY { return }
        gone = 0
        let o = ORDER[rng() < 0.65 || tireSoftness(n, 2) < 0.5 ? 0 : 2]
        let c = cos(taxi.yaw), s = -sin(taxi.yaw), a = o.front ? ALONG : -ALONG
        onPuff(taxi.x + c * a - s * o.side * ACROSS, taxi.z + s * a + c * o.side * ACROSS, tireSoftness(n, 1))
    }

    private func burst() {
        let fx = cos(taxi.yaw), fz = -sin(taxi.yaw)
        bodies = ORDER.indices.map { k in
            let o = ORDER[k], from = wheels.pose(o.front, o.side)
            // Off its own side, the front pair on ahead and the back pair left behind.
            let out = o.side * (5.5 + 2.5 * rng())
            let on = taxi.v * (o.front ? 0.95 : 0.45) + (o.front ? 3 : -2)
            let up = 9 + 5 * rng()
            return Body(k: k, at: group.position + applyQuaternion(from.at * group.scale.x, group.quaternion),
                        turn: multiplyQuaternions(group.quaternion, from.turn),
                        v: V3(fx * on - fz * out, up, fz * on + fx * out),
                        spin: V3(fz * o.side * 5 - fx * 2, 3 * o.side, -fx * o.side * 5 - fz * 2) + V3(fz, 0, -fx) * 8)
        }
        let rise = MONSTER.lift * TAXI_SCALE + taxi.limpLift
        fall = (rise, HOP)
        onBurst(bodies.map { $0.at })
        // The part is off now, and `ride` with it: held up by this instead, from the same height.
        limp(rise, 0, 0)
        place()
    }

    /// Each wheel where it is in the world, in the frame of a taxi the sim has already moved.
    private func place() {
        let q = group.quaternion, back = Q4(-q.x, -q.y, -q.z, q.w)
        for b in bodies {
            let k = min(1, max(0.001, (LIFE - b.t) / SHRINK))
            wheels.fly(ORDER[b.k].front, ORDER[b.k].side,
                       (applyQuaternion(b.at - group.position, back) / group.scale.x, multiplyQuaternions(back, b.turn), k))
        }
    }

    private func fly(_ dt: Double) {
        for i in bodies.indices {
            var b = bodies[i]
            b.t += dt
            b.v.y -= G * dt
            b.at += b.v * dt
            // Low enough that one lying down is not left hanging.
            let floor = ROAD_Y + R * 0.7
            if b.at.y < floor && b.v.y < 0 {
                if b.v.y < -4 { onBounce(b.at) }
                b.at.y = floor
                b.v.y = b.v.y < -3 ? -b.v.y * 0.55 : 0
                b.v.x *= 0.8; b.v.z *= 0.8
                b.spin *= 0.8
            }
            let w = v3Length(b.spin)
            if w > 1e-4 { b.turn = multiplyQuaternions(axisAngle(b.spin / w, w * dt), b.turn) }
            bodies[i] = b
        }
        if bodies[0].t >= LIFE { putAway(); return }
        place()
    }

    private func settle(_ dt: Double) {
        guard var f = fall else { return }
        f.v -= G * dt
        f.y += f.v * dt
        if f.y <= 0 {
            f.y = 0
            if f.v > -3 { fall = nil; taxi.limpLift = 0; return }
            f.v *= -BOUNCE
        }
        fall = f
        taxi.limpLift = f.y
    }
}
