import Foundation
import simd

// game/magnet.js: the rider magnet (shop part `magnet`). Riders fly off the kerb, snap to the horseshoe
// on the trunk and flail about as the taxi drives; at the drop-off it switches off, and they fall, get up
// and walk away.
//
// The figure is the fare's own, off its pooled slot. The fare board still owns the ride and calls in at
// three points: `reaches` widens the pickup, `grab` takes the figure in place of the run to the door, and
// `release` hands it back at the far end with the way out for it to step. Everything between is `update`,
// called once the taxi's transform is final for the frame, so the rider cannot trail a frame behind.

/// How far from the taxi a rider's kerb can be and still fly, in units.
let MAGNET_REACH = 13.0
private let GRIP = 0.34            // s
private let GRIP_UP = 0.75         // units off the ground by the end of it
private let FLY = 0.34             // s from there to the magnet
private let FLY_ARC = 1.1          // units of hop over the straight line there
private let STRETCH = 0.55         // how much longer they are drawn along the way they are going, mid-flight
private let HIT_ROCK = 7.5         // rad/s
private let HIT_SQUASH = 9.0       // 1/s
private let FULL_FLAIL_V = 16.0    // u/s at which the legs are streaming flat out
private let BACK = 0.3             // the figure's back, behind its own axis
private let OFF_TIPS = 0.36        // held off the tips by the arc rather than on them
private let SWING_K = 60.0
private let SWING_DAMP = 3.2
private let SWING_PER_YAW = 0.3    // rad of swing per rad/s the taxi turns
private let SWING_MAX = 0.75
private let FIZZLE = 0.9           // s the arc takes to die at a drop-off
private let OFF = 0.5              // s it then stays dead
private let FLARE = 0.35           // s
private let BOLT_HZ = 16.0
private let GRAVITY = 30.0
private let CARRY = 0.3            // share of the taxi's speed they keep, letting go

private let X = V3(1, 0, 0), Y = V3(0, 1, 0), Z = V3(0, 0, 1)
private func smooth(_ t: Double) -> Double { t * t * (3 - 2 * t) }
/// The hang, in the taxi's frame: back to the prongs, face the way they point.
private let HANG: Q4 = {
    let face = V3(-cos(MAGNET.lift), sin(MAGNET.lift), 0), up = V3(sin(MAGNET.lift), cos(MAGNET.lift), 0)
    return quatFromRotationMatrix(makeBasis(v3Cross(up, face), up, face))
}()

final class Magnet: RiderHold {
    private struct Rider {
        let person: FarePerson, home: V3, from: V3, turn: Q4
        var t = 0.0, stuck = false
    }
    final class Fall: RiderDrop {
        let turn: Q4
        var vy = 1.5
        let vx: Double, vz: Double
        private unowned let magnet: Magnet
        init(_ magnet: Magnet, person: FarePerson, home: V3, at: V3, turn: Q4, vx: Double, vz: Double) {
            self.magnet = magnet; self.turn = turn; self.vx = vx; self.vz = vz
            // Face down pointing at the kerb, so getting up is the first step of walking there.
            super.init(person: person, home: home, at: at, yaw: atan2(home.x - at.x, home.z - at.z), phase: "fall")
        }
        override func step(_ dt: Double) -> Bool { magnet.fall(self, dt) }
    }
    /// A bolt as it is drawn: which of the eight shapes, where, how turned and how big.
    struct Bolt { var shape = 0, position = V3(0, 0, 0), quaternion = identityQ, scale = V3(1, 1, 1) }
    /// The arc between the tips, in the magnet's own frame; nil while it is out.
    private(set) var zap: Bolt? = nil
    /// The bolt that pulls a rider in, in the world; nil while there is none.
    private(set) var beam: Bolt? = nil
    /// A rider has just hit the magnet.
    var onSnap: [(V3) -> Void] = []

    private let taxi: Car
    private let rig: PartsRig
    private let fitted: () -> Bool
    private var rider: Rider? = nil
    private var clock = 0.0, swing = 0.0, swingV = 0.0, lastYaw: Double
    private var sinceDrop = Double.infinity, sinceSnap = Double.infinity
    private let forces: CarForces
    private let tilt = PartSpring(k: 75, c: 3.4, min: -0.5, max: 0.34)
    private let lean = PartSpring(k: 75, c: 3.4, min: -0.5, max: 0.5)
    private let squash = PartSpring(k: 420, c: 13, min: -0.35, max: 0.3)

    init(taxi: Car, rig: PartsRig, fitted: @escaping () -> Bool) {
        self.taxi = taxi; self.rig = rig; self.fitted = fitted
        lastYaw = taxi.yaw
        forces = CarForces(taxi, height: { rig.pose().position.y })
    }

    /// Turned so a figure's back leads along `dir`, head up.
    private func faceAway(_ dir: V3) -> Q4 {
        let face = -dir
        var right = v3Cross(Y, face)
        if simd_length_squared(right) < 1e-6 { right = X }
        right = v3Normalize(right)
        return quatFromRotationMatrix(makeBasis(right, v3Cross(face, right), face))
    }

    /// Whether anybody is on it, or on their way.
    var busy: Bool { rider != nil }
    func on() -> Bool { fitted() && !taxi.crashed && !taxi.staged }

    /// Where a hanging figure's own origin (its feet) is this frame, in the world, and how it is turned.
    private func hangPose() -> (V3, Q4) {
        let q = multiplyQuaternions(multiplyQuaternions(rig.magnetQuaternion, HANG), axisAngle(Z, swing))
        // Held by the small of the back, a little over the hips, so the legs have something to swing from.
        let v = applyQuaternion(V3(0, PERSON_HIP * 1.15, -BACK - OFF_TIPS), q)
        return (rig.magnetToWorld(MAGNET.tip) - v, q)
    }

    private func carry(_ dt: Double) {
        rider!.t += dt
        let r = rider!
        let person = r.person
        var (spot, q) = hangPose()
        let u = min(1, (r.t - GRIP) / FLY)
        person.dangle(clock * (u < 1 ? 1.5 : 1), u < 1 ? 0.6 : min(1, abs(taxi.v) / FULL_FLAIL_V))
        var long = 0.0
        if u < 1 {
            // Back first, so the arms and legs are left behind reaching for the kerb.
            let way = v3Normalize(spot - r.from)
            lastWay = way
            let backFirst = faceAway(way)
            let g = min(1, r.t / GRIP)
            if u <= 0 {
                spot = r.from + way * (0.7 * g * g)
                spot.y = r.from.y + GRIP_UP * smooth(g)
                let shake = 0.09 * g
                spot.x += sin(clock * 71) * shake
                spot.z += cos(clock * 59) * shake
                q = quatSlerp(r.turn, backFirst, smooth(g) * 0.7)
            } else {
                var v = r.from + way * 0.7
                v.y = r.from.y + GRIP_UP
                let k = u * u * (0.5 + 0.5 * u)
                spot = v + (spot - v) * k
                spot.y += sin(u * Double.pi) * FLY_ARC
                let s = smooth(max(0, (u - 0.6) / 0.4))
                let flown = quatSlerp(r.turn, backFirst, 0.7 + 0.3 * min(1, u * 3))
                q = quatSlerp(flown, q, s)
                long = STRETCH * sin(u * Double.pi)
            }
        } else if !r.stuck {
            rider!.stuck = true
            sinceSnap = 0
            swingV += 7
            // The way they came in, in the taxi's own frame, is the way the magnet is knocked.
            let fx = cos(taxi.yaw)
            let fz = -sin(taxi.yaw)
            tilt.v -= (lastWay.x * fx + lastWay.z * fz) * HIT_ROCK
            lean.v += (lastWay.x * -fz + lastWay.z * fx) * HIT_ROCK
            squash.v -= HIT_SQUASH
            for cb in onSnap { cb(V3(spot.x, spot.y + PERSON_HIP, spot.z)) }
        }
        putFigure(person, r.home, spot, q)
        // Drawn out along their own back on the way in, flattened against it on the hit.
        let thin = 1 - long * 0.35 - squash.x * 0.5
        person.scale = thin
        person.depth = 1 + long + squash.x
        beam = u < 1 ? drawBeam(spot, q, r.t) : nil
    }
    private var lastWay = X

    /// The bolt that has hold of them, from between the tips to the small of their back.
    private func drawBeam(_ spot: V3, _ q: Q4, _ t: Double) -> Bolt {
        let from = rig.magnetToWorld(MAGNET.tip)
        let v = applyQuaternion(V3(0, PERSON_HIP, 0), q) + spot - from
        let far = v3Length(v)
        let wide = 0.7 + 0.5 * min(1, t / GRIP)
        return Bolt(shape: (Int((clock * BOLT_HZ * 1.6).rounded(.down)) * 3) % MAGNET.zapShapes, position: from,
                    quaternion: quatFromUnitVectors(X, v * (1 / (far != 0 ? far : 1))), scale: V3(far, wide, wide))
    }

    /// How the magnet stands this frame: the drive's push on it, and a rider it is straining after.
    private func standUp(_ dt: Double) {
        forces.update(dt)
        let going = min(1, abs(taxi.v) / 12)
        var back = forces.along * 0.0095 + going * 0.035 * sin(clock * 8.3)
        var right = forces.side * 0.013 + going * 0.03 * sin(clock * 6.1)
        if let rider, !rider.stuck {
            let dx = rider.from.x - taxi.x
            let dz = rider.from.z - taxi.z
            let h = jsHypot(dx, dz)
            let d = h != 0 ? h : 1
            let fx = cos(taxi.yaw)
            let fz = -sin(taxi.yaw)
            let strain = 0.42 + 0.08 * sin(clock * 47)
            back -= (dx * fx + dz * fz) / d * strain
            right += (dx * -fz + dz * fx) / d * strain
        }
        // Slower with somebody hanging off the end of it.
        let k: Double = rider?.stuck == true ? 48 : 75
        tilt.k = k
        lean.k = k
        tilt.v += forces.jolt * 0.35
        tilt.step(back, dt)
        lean.step(right, dt)
        squash.step(0, dt)
        rig.rockMagnet(tilt.x, lean.x, 1 + squash.x)
    }

    /// One frame of the way out. True once the rider is gone.
    fileprivate func fall(_ d: Fall, _ dt: Double) -> Bool {
        d.t += dt
        if d.phase != "fall" { return walkItOff(d, dt) }
        d.vy -= GRAVITY * dt
        d.at.x += d.vx * dt
        d.at.z += d.vz * dt
        d.at.y = max(d.home.y, d.at.y + d.vy * dt)
        d.person.dangle(clock, 0.5)
        // Turning over onto their front as they come down: what they land in is `dive`'s own lie.
        let down = multiplyQuaternions(axisAngle(Y, d.yaw), axisAngle(X, 1.4))
        putFigure(d.person, d.home, d.at, quatSlerp(d.turn, down, min(1, d.t / 0.35)))
        if d.at.y <= d.home.y { landRider(d) }
        return false
    }

    private func drawZap() {
        var size = 0.0
        if on() {
            if sinceDrop < FIZZLE { size = fizzle(sinceDrop) } else if sinceDrop > FIZZLE + OFF { size = 1 }
            if rider != nil { size = 1 }
            if sinceSnap < FLARE { size = 1 + 0.9 * (1 - sinceSnap / FLARE) }
        }
        strike(size)
    }
    /// Dying, `s` seconds in: thinner, and out for more of each stutter as it goes.
    private func fizzle(_ s: Double) -> Double {
        let left = 1 - s / FIZZLE
        return sin(s * 55) + sin(s * 23) < 2 * left - 0.9 ? 0.45 + 0.55 * left : 0
    }
    /// In the garage, `s` seconds after it was switched on there: a flare between the tips that dies away.
    func test(_ dt: Double, _ s: Double) {
        clock += dt
        strike(s < 0 || s > FLARE + FIZZLE ? 0 : s < FLARE ? 1 + 0.9 * (1 - s / FLARE) : fizzle(s - FLARE))
    }
    private func strike(_ size: Double) {
        // A step of 3 round 8 shapes visits them all and never shows two neighbours running.
        zap = size > 0 ? Bolt(shape: (Int((clock * BOLT_HZ).rounded(.down)) * 3) % MAGNET.zapShapes, position: MAGNET.tip,
                              scale: V3(size, size, 1)) : nil
    }

    /// Whether a rider at `kerb` is close enough to be pulled off it.
    func reaches(_ car: Car, _ kerb: XZ) -> Bool { on() && jsHypot(car.x - kerb.x, car.z - kerb.z) < MAGNET_REACH }
    /// Take a rider's figure off their kerb. `home` is the world point their slot is parked at.
    func letGo(_ person: FarePerson?) { release(person) }
    func grab(_ person: FarePerson, _ home: V3, show: @escaping (Bool) -> Void = { _ in }) {
        rider = Rider(person: person, home: home, from: person.position + home, turn: person.quaternion)
        sinceDrop = .infinity
    }
    func holding(_ person: FarePerson) -> Bool { rider?.person === person }
    /// Let go, and answer the fall, for the caller to `step`: from where they are to `home`, the point the
    /// slot has just been parked at. With no `home` they are simply off it: a wreck, a cleared board.
    @discardableResult func release(_ person: FarePerson?, _ home: V3? = nil) -> Fall? {
        guard let person, rider?.person === person else { return nil }
        rider = nil
        beam = nil
        person.scale = 1
        // Rid of the weight, it springs up.
        tilt.v -= 3
        sinceDrop = 0
        sinceSnap = .infinity
        guard let home else { return nil }
        let (from, turn) = hangPose()
        let push = taxi.v * CARRY - 1.2
        return Fall(self, person: person, home: home, at: from, turn: turn, vx: cos(taxi.yaw) * push, vz: -sin(taxi.yaw) * push)
    }
    /// Every frame, once the taxi is where it will be drawn.
    func update(_ dt: Double) {
        clock += dt
        sinceDrop += dt
        sinceSnap += dt
        if dt > 0 {
            let turn = atan2(sin(taxi.yaw - lastYaw), cos(taxi.yaw - lastYaw)) / dt
            lastYaw = taxi.yaw
            let to = max(-SWING_MAX, min(SWING_MAX, turn * SWING_PER_YAW))
            swingV += ((to - swing) * SWING_K - swingV * SWING_DAMP) * dt
            swing = max(-1.1, min(1.1, swing + swingV * dt))
        }
        if fitted() { standUp(dt) }
        if rider != nil { carry(dt) }
        drawZap()
    }
    func reset() {
        for s in [tilt, lean, squash] { s.reset() }
        forces.reset()
        rig.rockMagnet(0, 0, 1)
        beam = nil
        rider = nil
        sinceDrop = .infinity
        sinceSnap = .infinity
        swing = 0
        swingV = 0
        lastYaw = taxi.yaw
    }
}
