import Foundation
import simd

// game/ejector.js: the ejector seat (shop part `eject`). It stands in for the ordinary way out at a
// drop-off, and lets the drop-off happen from further away. The figure is the fare's own. They leave
// through the roof, or off the rider magnet if that is what they were riding, go over in an arc and down
// through the roof of the building on their corner. Where the corner has none, they come down on the kerb
// and walk off (RiderFall.swift).

/// How far from the drop-off's junction the seat fires, in units. The ordinary drop-off is 9.6.
let EJECT_REACH = 14.0
private let FLY_BASE = 0.95        // s in the air...
private let FLY_PER_UNIT = 0.022   // ...and per unit of ground covered
private let OVER = 7.0             // units the arc clears the higher of its two ends by
private let SINK = 3.0             // units past the roof they carry on, which is out of sight
private let INTO = 5.0             // units in from the kerb corner on each axis
private let MIN_ROOF = 2.5         // anything lower than this is not a building to go into
private let HATCH_OPEN = 1.9       // rad
private let HATCH_UP = 0.05        // s
private let HATCH_HOLD = 0.35
private let HATCH_SHUT = 0.25
private let PUFF_EVERY = 0.035     // s between puffs of smoke
private let Y = V3(0, 1, 0), X = V3(1, 0, 0)

/// How far open the hatch is, 0..1, `t` seconds after it fired.
func hatchSwing(_ t: Double) -> Double {
    if t < HATCH_UP { return max(0, t / HATCH_UP) }
    if t < HATCH_UP + HATCH_HOLD { return 1 }
    let u = (t - HATCH_UP - HATCH_HOLD) / HATCH_SHUT
    return u >= 1 ? 0 : 1 - u * u
}

final class Ejector {
    final class Flight: RiderDrop {
        let from: V3, to: V3, roof: Double, building: Bool, secs: Double, peak: Double
        var puff = 0.0, landed = false
        private unowned let ejector: Ejector
        init(_ ejector: Ejector, person: FarePerson, home: V3, from: V3, to: V3, roof: Double, building: Bool) {
            self.ejector = ejector; self.from = from; self.to = to; self.roof = roof; self.building = building
            secs = FLY_BASE + jsHypot(to.x - from.x, to.z - from.z) * FLY_PER_UNIT
            // The parabola's own height over the line, near enough `OVER` clear of the higher end.
            peak = OVER + abs(to.y - from.y) / 2
            super.init(person: person, home: home, at: from, yaw: atan2(to.x - from.x, to.z - from.z), phase: "fly")
        }
        override func step(_ dt: Double) -> Bool { ejector.fly(self, dt) }
    }
    /// One flame, handed to whoever was launched last: under the seat of their trousers, in the figure's
    /// own frame. nil scale: burnt out, but still theirs.
    private(set) var flame: (person: FarePerson, home: V3, scale: V3?)? = nil
    static let flameAt = V3(0, PERSON_HIP * 0.95, -0.12)

    var onLaunch: [(V3) -> Void] = []
    var onPuff: [(V3) -> Void] = []
    var onLand: [(V3, Bool) -> Void] = []

    private let taxi: Car
    private let rig: PartsRig
    private let fitted: () -> Bool
    private let heightAt: (Double, Double) -> Double
    private var since = Double.infinity

    init(taxi: Car, rig: PartsRig, fitted: @escaping () -> Bool, heightAt: @escaping (Double, Double) -> Double) {
        self.taxi = taxi; self.rig = rig; self.fitted = fitted; self.heightAt = heightAt
    }
    func on() -> Bool { fitted() && !taxi.crashed && !taxi.staged }

    fileprivate func fly(_ e: Flight, _ dt: Double) -> Bool {
        let person = e.person
        e.t += dt
        if e.phase != "fly" { return walkItOff(e, dt) }
        let u = min(1, e.t / e.secs)
        // Level across the ground, and a parabola over the straight line between the two ends.
        var at = e.from + (e.to - e.from) * u
        at.y += 4 * e.peak * u * (1 - u)
        person.dangle(e.t * 1.2, 0)
        // Up feet first, over, and down head first: pitched along the arc, with the figure's face to it.
        let climb = (e.to.y - e.from.y + 4 * e.peak * (1 - 2 * u)) / e.secs
        let along = jsHypot(e.to.x - e.from.x, e.to.z - e.from.z) / e.secs
        let pitch = max(0, Double.pi / 2 - atan2(climb, along))
        putFigure(person, e.home, at, multiplyQuaternions(axisAngle(Y, e.yaw), axisAngle(X, pitch)))
        let lick = 0.85 + 0.25 * sin(e.t * 61) + 0.15 * sin(e.t * 37)
        if flame?.person === person {
            // It burns out at the top: up is the rocket, down is only falling.
            let left = max(0, min(1, (0.62 - u) * 6))
            flame!.scale = left > 0 ? V3(0.6 + 0.4 * left, lick * left, 0.6 + 0.4 * left) : nil
        }
        e.puff += dt
        if u < 0.55 && e.puff > PUFF_EVERY { e.puff = 0; for cb in onPuff { cb(at) } }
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

    /// Fire. Answers the way out for the fare board to step. `home` is the kerb the figure's slot has just
    /// been parked at, `inward` the way into the block from it, and `start` where they are if that is not
    /// the seat: the drop off the magnet.
    func launch(_ person: FarePerson, _ home: V3, _ inward: XZ, _ start: RiderDrop? = nil) -> Flight {
        let from: V3
        if let start { from = start.start }
        else {
            from = rig.toWorld(V3(HATCH.x, TAXI_ROOF_Y - 1.2, 0))
            since = 0
        }
        var to = V3(home.x + inward.x * INTO, 0, home.z + inward.z * INTO)
        let roof = heightAt(to.x, to.z)
        let building = roof >= MIN_ROOF
        if building { to.y = roof - SINK } else { to = home }
        let e = Flight(self, person: person, home: home, from: from, to: to, roof: building ? roof : home.y, building: building)
        person.rest()
        flame = (person, home, V3(1, 1, 1))
        for cb in onLaunch { cb(from) }
        _ = e.step(0)
        return e
    }
    func update(_ dt: Double) {
        since += dt
        rig.hatch = hatchSwing(since) * HATCH_OPEN
    }
    func reset() { since = .infinity; flame = nil }
}
