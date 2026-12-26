import Foundation
import simd

// game/ejector.js: the ejector seat (shop part `eject`). Riders ride on the trunk, in it, looking back: they run, jump,
// somersault and sit, and at the drop-off, from further away than usual, it goes off under them. Up on the
// spring, over in an arc and down through the roof of the building on their corner. Where the corner has
// none, they come down on the kerb and walk off (RiderFall.swift).
//
// The figure is the fare's own. The fare board owns the ride and calls in: `grab` in place of the run to
// the door, `launch` for the way out. Everything between is `update`, once the taxi is where it is drawn.

/// How far from the drop-off's junction the seat fires, in units. The ordinary drop-off is 9.6.
let EJECT_REACH = 14.0
private let RUN = 0.34             // s
private let RUN_MOST = 4.5         // units
private let TAKE_OFF = 2.4         // units short of the seat
private let LEAP = 0.6             // s in the air
private let LEAP_UP = 2.6          // units over the straight line there, at the top
private let LAND_DIP = 3.4         // units/s down the seat is knocked
private let SETTLE = 0.3           // s of the rider's own give, landing
private let FLY_BASE = 1.25        // s in the air...
private let FLY_PER_UNIT = 0.02    // ...and per unit of ground covered
private let OVER = 11.5            // units the arc clears the higher of its two ends by
private let SINK = 3.0             // units past the roof they carry on, which is out of sight
private let INTO = 5.0             // units in from the kerb corner on each axis
private let MIN_ROOF = 2.5         // anything lower than this is not a building to go into
private let PUFF_EVERY = 0.035     // s between puffs of smoke
private let STOW = -1.3            // rad the seat folds, face down over the trunk, to go in under the garage door
private let POP = 1.5              // units, car-local, the seat goes up on its spring
private let POP_UP = 0.05          // s
private let POP_HOLD = 0.4
private let POP_DOWN = 1.05
private let BLAST = 0.42           // s
private let STREAM = 0.42          // s of flight the air behind them is long
private let STREAM_GAP = 0.05      // s behind them it starts
private let STREAM_R = 0.55        // units off the line of flight each strand winds
private let STREAM_THICK = 0.13
private let STREAM_TURN = 17.0     // rad/s
/// geometry/ejectorseat.js `TRAIL`.
enum TRAIL { static let strands = 3, rings = 30, sides = 5 }
private let Y = V3(0, 1, 0), X = V3(1, 0, 0)
/// A seated figure in the seat's frame: its face, +z, the way the seat's is.
private let FACE = axisAngle(Y, Double.pi / 2)
private func smooth(_ t: Double) -> Double { t * t * (3 - 2 * t) }

/// The seat on its spring `t` seconds after it fired: units up, and radians it is wagging.
func seatPop(_ t: Double) -> (up: Double, wag: Double) {
    if !(t < POP_DOWN) { return (0, 0) }
    let held = t < POP_HOLD ? 1 : 1 - smooth((t - POP_HOLD) / (POP_DOWN - POP_HOLD))
    let boing = 0.3 * exp(-3.5 * t) * sin(t * 34)
    return (POP * min(1, t / POP_UP) * (held + boing * held), 0.4 * exp(-2.2 * t) * sin(t * 21) * held)
}
/// The bang `t` seconds in: how wide and how tall it is drawn, 0 when it is over.
func blastSize(_ t: Double) -> (wide: Double, tall: Double) {
    if !(t < BLAST) { return (0, 0) }
    let u = t / BLAST
    let o = 1 - min(1, u * 3.2)
    let out = 1 - o * o
    let left = 1 - smooth(max(0, (u - 0.3) / 0.7))
    return ((0.35 + 0.65 * out + 0.25 * u) * left, (0.5 + 0.5 * out) * left)
}

final class Ejector: RiderHold {
    final class Flight: RiderDrop {
        let from: V3, to: V3, turn: Q4, roof: Double, building: Bool, secs: Double, peak: Double
        var puff = 0.0, landed = false
        private unowned let ejector: Ejector
        init(_ ejector: Ejector, person: FarePerson, home: V3, from: V3, to: V3, turn: Q4, roof: Double, building: Bool) {
            self.ejector = ejector; self.from = from; self.to = to; self.turn = turn; self.roof = roof; self.building = building
            secs = FLY_BASE + jsHypot(to.x - from.x, to.z - from.z) * FLY_PER_UNIT
            // The parabola's own height over the line, near enough `OVER` clear of the higher end.
            peak = OVER + abs(to.y - from.y) / 2
            super.init(person: person, home: home, at: from, yaw: atan2(to.x - from.x, to.z - from.z), phase: "fly")
        }
        override func step(_ dt: Double) -> Bool { ejector.fly(self, dt) }
    }
    private struct Rider {
        let person: FarePerson, home: V3, from: V3, show: (Bool) -> Void
        var at: V3, yaw = 0.0, t = 0.0, sat = false
    }
    private struct Air { let from: V3, to: V3, peak: Double, secs: Double; var t = 0.0 }

    /// One flame, handed to whoever was launched last: under the seat of their trousers, in the figure's
    /// own frame. nil scale: burnt out, but still theirs.
    private(set) var flame: (person: FarePerson, home: V3, scale: V3?)? = nil
    static let flameAt = V3(0, PERSON_HIP * 0.95, -0.12)
    /// The bang under the seat, 0 when there is none.
    private(set) var blast = (wide: 0.0, tall: 0.0)
    /// The air behind whoever is flying: three strands of rings, every corner in the world; nil for none.
    private(set) var stream: [Float]? = nil
    /// Whoever is sitting there. In a wreck it stays theirs, out of sight, until the reset: the replay wants
    /// them in the seat up to the bang (`SeatedRiderNode`, CrashWire.swift).
    private(set) var seated: (person: FarePerson, home: V3, show: (Bool) -> Void)? = nil

    var onSit: [(V3) -> Void] = []
    var onLaunch: [(V3) -> Void] = []
    var onPuff: [(V3) -> Void] = []
    var onLand: [(V3, Bool) -> Void] = []

    private let taxi: Car
    private let rig: PartsRig
    private let fitted: () -> Bool
    private let heightAt: (Double, Double) -> Double
    private var rider: Rider? = nil
    private var air: Air? = nil
    private var since = Double.infinity, clock = 0.0, wind = 0.0, stow = 0.0, hat = 0.0
    private let forces: CarForces
    private let bob = PartSpring(k: 260, c: 9, min: -0.1, max: 0.3)
    // Hardly at all toward its own back, which has the edge of the roof behind it.
    private let lean = PartSpring(k: 110, c: 5, min: -0.26, max: 0.04)
    private let sway = PartSpring(k: 110, c: 5, min: -0.22, max: 0.22)

    init(taxi: Car, rig: PartsRig, fitted: @escaping () -> Bool, heightAt: @escaping (Double, Double) -> Double) {
        self.taxi = taxi; self.rig = rig; self.fitted = fitted; self.heightAt = heightAt
        forces = CarForces(taxi, height: { rig.pose().position.y })
    }
    /// Somebody is sitting there and the ride is still on.
    var riding: Bool { rider?.sat == true }
    /// Whether anybody is in it or on their way, or it is still up on its spring from the last one.
    var busy: Bool { rider != nil || since < POP_DOWN }
    func on() -> Bool { fitted() && !taxi.crashed && !taxi.staged }

    /// Where a rider's hips are in the seat this frame, in the world, and how they are turned.
    private func seatPose() -> (hips: V3, turn: Q4) {
        let s = rig.seatToWorld(V3(SEAT.hipX, SEAT.hipY, 0))
        return (s.at, multiplyQuaternions(s.turn, FACE))
    }
    /// The figure by its hips, since that is what it flips about and what lands on the cushion.
    private func putHips(_ person: FarePerson, _ home: V3, _ hips: V3, _ q: Q4) {
        putFigure(person, home, hips - applyQuaternion(V3(0, PERSON_HIP, 0), q), q)
    }

    private func carry(_ dt: Double) {
        rider!.t += dt
        let r = rider!
        let person = r.person
        let (spot, seat) = seatPose()
        if r.t < RUN {
            let dx = spot.x - r.from.x
            let dz = spot.z - r.from.z
            let h = jsHypot(dx, dz)
            let d = h != 0 ? h : 1
            let go = min(RUN_MOST, max(0, d - TAKE_OFF)) * (r.t / RUN)
            let bounce = person.run(r.t * 24)
            let at = V3(r.from.x + dx / d * go, r.from.y, r.from.z + dz / d * go)
            rider!.at = at
            rider!.yaw = atan2(dx, dz)
            // The old figure leaned back into its run; the block people carry their own lean.
            putFigure(person, r.home, V3(at.x, r.from.y + bounce, at.z), quatEuler(PEOPLE_CLASSIC ? -0.22 : 0, rider!.yaw, 0, "YXZ"))
            return
        }
        let u = (r.t - RUN) / LEAP
        if u < 1 {
            // One somersault, tucked, between leaving the road and sitting down.
            var at = r.at
            at.y += PERSON_HIP
            at += (spot - at) * u
            at.y += 4 * LEAP_UP * u * (1 - u)
            let flip = smooth(min(1, max(0, (u - 0.08) / 0.8)))
            person.perch(clock, 0.6 * (1 - u), sin(Double.pi * flip))
            let facing = quatSlerp(axisAngle(Y, r.yaw), seat, smooth(max(0, (u - 0.35) / 0.65)))
            putHips(person, r.home, at, multiplyQuaternions(facing, axisAngle(X, Double.pi * 2 * flip)))
            return
        }
        if !r.sat {
            rider!.sat = true
            bob.v -= LAND_DIP
            seated = (person, r.home, r.show)
            for cb in onSit { cb(spot) }
        }
        let give = max(0, 1 - (r.t - RUN - LEAP) / SETTLE)
        person.perch(clock, max(wind, give * 0.7), 0.35 * sin(Double.pi * give))
        putHips(person, r.home, spot, seat)
    }

    /// A flight's own line, `u` of the way along it.
    private static func along(_ from: V3, _ to: V3, _ peak: Double, _ u: Double) -> V3 {
        var at = from + (to - from) * u
        at.y += 4 * peak * u * (1 - u)
        return at
    }

    fileprivate func fly(_ e: Flight, _ dt: Double) -> Bool {
        let person = e.person
        e.t += dt
        if e.phase != "fly" { return walkItOff(e, dt) }
        let u = min(1, e.t / e.secs)
        var at = Ejector.along(e.from, e.to, e.peak, u)
        person.dangle(e.t * 1.2, 0)
        // Up feet first, over, and down head first: pitched along the arc, with the figure's face to it.
        let climb = (e.to.y - e.from.y + 4 * e.peak * (1 - 2 * u)) / e.secs
        let level = jsHypot(e.to.x - e.from.x, e.to.z - e.from.z) / e.secs
        let pitch = max(0, Double.pi / 2 - atan2(climb, level))
        var q = multiplyQuaternions(axisAngle(Y, e.yaw), axisAngle(X, pitch))
        // Out of the seat facing the way they sat in it.
        if e.t < 0.2 { q = quatSlerp(q, e.turn, 1 - e.t / 0.2) }
        putFigure(person, e.home, at, q)
        let lick = 0.85 + 0.25 * sin(e.t * 61) + 0.15 * sin(e.t * 37)
        if flame?.person === person {
            // It burns out at the top: up is the rocket, down is only falling.
            let left = max(0, min(1, (0.55 - u) * 6))
            flame!.scale = left > 0 ? V3(0.6 + 0.4 * left, lick * left, 0.6 + 0.4 * left) : nil
        }
        e.puff += dt
        if u < 0.2 && e.puff > PUFF_EVERY { e.puff = 0; for cb in onPuff { cb(at) } }
        // `u` too: down on a kerb the last frame is the ground give or take a rounding.
        if !e.landed && ((at.y <= e.roof && climb < 0) || u >= 1) {
            e.landed = true
            at.y = e.roof
            for cb in onLand { cb(at, e.building) }
        }
        if u < 1 { return false }
        if flame?.person === person { flame = nil }
        if e.building { return true }
        e.at = e.to
        landRider(e)
        return false
    }

    /// Lay the three strands along the last of the flight, winding round it, a point at both ends.
    private func drawStream(_ dt: Double) {
        if air != nil {
            air!.t += dt
            // Gone once its tail is where they came down.
            if air!.t - STREAM_GAP - STREAM >= air!.secs { air = nil }
        }
        guard let air, air.t > STREAM_GAP else { stream = nil; return }
        var n = V3(air.to.z - air.from.z, 0, air.from.x - air.to.x)
        if simd_length_squared(n) < 1e-6 { n = V3(0, 0, 1) }
        n = v3Normalize(n)
        var out = [Float](repeating: 0, count: TRAIL.strands * TRAIL.rings * TRAIL.sides * 3)
        var i = 0
        for s in 0..<TRAIL.strands {
            for k in 0..<TRAIL.rings {
                let back = Double(k) / Double(TRAIL.rings - 1)
                let t = min(air.secs, max(0, air.t - STREAM_GAP - back * STREAM))
                let at = Ejector.along(air.from, air.to, air.peak, t / air.secs)
                let phase = Double(s) / Double(TRAIL.strands) * Double.pi * 2 + t * STREAM_TURN
                // Tight behind them and opening out, about the line their middle flies.
                let r = STREAM_R * (0.5 + 0.8 * back)
                let cx = at.x + n.x * cos(phase) * r
                let cy = at.y + PERSON_HIP + sin(phase) * r
                let cz = at.z + n.z * cos(phase) * r
                let thick = STREAM_THICK * sin(Double.pi * back.squareRoot())
                for j in 0..<TRAIL.sides {
                    let a = Double(j) / Double(TRAIL.sides) * Double.pi * 2
                    let c = cos(a) * thick
                    out[i] = Float(cx + n.x * c)
                    out[i + 1] = Float(cy + sin(a) * thick * 0.7)
                    out[i + 2] = Float(cz + n.z * c)
                    i += 3
                }
            }
        }
        stream = out
    }

    func grab(_ person: FarePerson, _ home: V3, show: @escaping (Bool) -> Void) {
        let from = person.position + home
        person.rest()
        rider = Rider(person: person, home: home, from: from, show: show, at: from)
    }
    func letGo(_ person: FarePerson?) {
        guard let person, rider?.person === person else { return }
        rider = nil
        if seated != nil && taxi.crashed { return }
        seated = nil
        person.rest()
    }

    /// Fire. Answers the way out for the fare board to step. `home` is the kerb the figure's slot has just
    /// been parked at, and `inward` the way into the block from it.
    func launch(_ person: FarePerson, _ home: V3, _ inward: XZ) -> Flight {
        rider = nil
        seated = nil
        let (hips, turn) = seatPose()
        let from = hips - applyQuaternion(V3(0, PERSON_HIP, 0), turn)
        since = 0
        var to = V3(home.x + inward.x * INTO, 0, home.z + inward.z * INTO)
        let roof = heightAt(to.x, to.z)
        let building = roof >= MIN_ROOF
        if building { to.y = roof - SINK } else { to = home }
        let e = Flight(self, person: person, home: home, from: from, to: to, turn: turn, roof: building ? roof : home.y, building: building)
        air = Air(from: from, to: to, peak: e.peak, secs: e.secs)
        person.rest()
        flame = (person, home, V3(1, 1, 1))
        for cb in onLaunch { cb(from) }
        _ = e.step(0)
        return e
    }

    /// Every frame, once the taxi is where it will be drawn.
    func update(_ dt: Double) {
        clock += dt
        since += dt
        forces.update(dt)
        if fitted() {
            let going = min(1, abs(taxi.v) / 12)
            bob.v -= forces.jolt * 0.3
            bob.step(going * 0.012 * sin(clock * 17), dt)
            // The other way round to everything else on the car, since the seat is.
            lean.step(-forces.along * 0.006, dt)
            sway.step(-forces.side * 0.008, dt)
            let (up, wag) = seatPop(since)
            stow += ((taxi.staged ? 1 : 0) - stow) * (1 - exp(-dt * 4))
            hat += ((rider?.sat == true ? 1 : 0) - hat) * (1 - exp(-dt * 14))
            rig.seat = (up + bob.x, lean.x + wag * 0.6 + STOW * stow, sway.x + wag, hat)
        }
        // Hands down on the seat round town, up in the air flat out.
        let fast = min(1, max(0, (abs(taxi.v) - 14) / 5))
        wind += (smooth(fast) - wind) * (1 - exp(-dt * 5))
        if rider != nil { carry(dt) }
        blast = blastSize(since)
        drawStream(dt)
    }
    func reset() {
        for s in [bob, lean, sway] { s.reset() }
        forces.reset()
        since = .infinity
        rider = nil
        air = nil
        wind = 0
        stow = 0
        hat = 0
        blast = (0, 0)
        stream = nil
        rig.seat = (0, 0, 0, 0)
        flame = nil
        if let seated { seated.person.rest() }
        seated = nil
    }
}
