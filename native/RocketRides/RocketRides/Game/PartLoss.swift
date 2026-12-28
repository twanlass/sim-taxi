import Foundation
import simd

// game/partloss.js: the rider magnet, the ejector seat or the rocket engine, torn off the trunk's lid by a hit that leaves the
// taxi in its last third. The lid flaps with the part on it from 80% of the HP; this takes the part off it.
// It takes a hit down there and not just the HP, or a part bought without the repair would fall off on the
// garage's driveway; and a rider who has hold of it is delivered first. It is gone from the taxi and for sale
// again, with nothing back for it.
//
// What flies is `TaxiDamageRig.trunkLoad`, the transform everything on the lid is drawn through
// (PartsRig.swift), so the crash replay's tape has it.

private let G = 30.0, UP = 13.0
private let KEEP = 0.45             // of the taxi's speed it leaves with, so it is left behind
private let ASIDE = 3.5, SPIN = 9.0
private let BOUNCE = 0.42, DRAG = 0.55, REST = 0.45
private let LIFE = 2.2, SHRINK = 0.3
/// geometry/taxi.js `TRUNK_LOAD`: the middle of what stands on the trunk, in the car's own space.
private let TRUNK_LOAD = V3(SEAT.x, SEAT.y + 0.7, 0)

final class PartLoss {
    struct Body { var at: V3, turn: Q4, v: V3, spin: V3, t = 0.0 }
    private let taxi: Car
    private let damage: TaxiDamageRig
    private let carried: () -> String?
    private let busy: () -> Bool
    private let lose: (String) -> Void
    private let done: () -> Void
    private let rng: () -> Double
    var onTear: (V3) -> Void = { _ in }
    var onLand: (_ at: V3, _ speed: Double) -> Void = { _, _ in }
    private var due = false
    private var body: Body? = nil
    var flying: Bool { body != nil }

    /// `carried`: the part on the trunk. `busy`: a rider has hold of it. `lose`: it is off the taxi, so stop it
    /// working and leave it drawn. `done`: it has been and gone.
    init(taxi: Car, damage: TaxiDamageRig, carried: @escaping () -> String?, busy: @escaping () -> Bool,
         lose: @escaping (String) -> Void, done: @escaping () -> Void, rng: @escaping () -> Double = { mathRandom() }) {
        self.taxi = taxi; self.damage = damage; self.carried = carried; self.busy = busy
        self.lose = lose; self.done = done; self.rng = rng
    }

    /// The taxi has been hit, and its HP already says so.
    func hit() { if carried() != nil, body == nil, (taxi.hp ?? TAXI_HP) / TAXI_HP <= CRITICAL { due = true } }

    /// Every frame, after the damage has leaned the taxi.
    func update(_ dt: Double) {
        if due, !taxi.crashed, !taxi.staged, !busy() {
            due = false
            if let id = carried() { tear(id) }
        }
        if body != nil { fly(dt) }
    }
    /// A repair, or a new run.
    func reset() { due = false; finish() }

    private func tear(_ id: String) {
        let load = damage.trunkLoad, group = damage.group
        let at = load.localToWorld(TRUNK_LOAD)
        let side = rng() < 0.5 ? -1.0 : 1.0
        let fx = cos(taxi.yaw), fz = -sin(taxi.yaw)
        // End over end, off the back of the car, with a bit of everything else in it.
        let odd = V3(rng() - 0.5, rng() - 0.5, rng() - 0.5) * 4
        body = Body(at: at, turn: multiplyQuaternions(group.quaternion, load.quaternion),
                    v: V3(fx * taxi.v * KEEP - fz * side * ASIDE, UP, fz * taxi.v * KEEP + fx * side * ASIDE),
                    spin: V3(-fz, 0, fx) * -SPIN + odd)
        lose(id)
        damage.setTrunkLoose(true)
        onTear(at)
    }

    private func fly(_ dt: Double) {
        guard var b = body else { return }
        b.t += dt
        b.v.y -= G * dt
        b.at += b.v * dt
        let floor = ROAD_Y + REST
        if b.at.y < floor && b.v.y < 0 {
            if b.v.y < -3 { onLand(b.at, -b.v.y) }
            b.at.y = floor
            b.v.y = b.v.y < -2.5 ? -b.v.y * BOUNCE : 0
            b.v.x *= DRAG; b.v.z *= DRAG
            b.spin *= DRAG
        }
        let w = v3Length(b.spin)
        if w > 1e-4 { b.turn = multiplyQuaternions(axisAngle(b.spin / w, w * dt), b.turn) }
        body = b
        if b.t >= LIFE { finish(); return }
        // The load's own origin, put where its middle comes out at `at`; then all of that in the taxi's frame,
        // whose transform the sim has just written and the damage has just leaned.
        let k = min(1, (LIFE - b.t) / SHRINK)
        let load = damage.trunkLoad, group = damage.group
        let q = group.quaternion, back = Q4(-q.x, -q.y, -q.z, q.w)
        let origin = b.at - applyQuaternion(TRUNK_LOAD * (k * group.scale.x), b.turn)
        load.position = applyQuaternion(origin - group.position, back) / group.scale.x
        load.quaternion = multiplyQuaternions(back, b.turn)
        load.scale = V3(repeating: k)
    }

    private func finish() {
        guard body != nil else { return }
        body = nil
        done()
        damage.setTrunkLoose(false)
    }
}
