import Foundation
import simd

// game/riderfall.js: a rider getting down off the taxi the hard way: flat on the road, up, and on foot
// to the kerb. The end of both the rider magnet's drop (Magnet.swift) and an ejection over open ground
// (Ejector.swift).

private let LIE = 0.28             // s flat on the road
private let RISE = 0.36            // s getting up
private let RUN_V = 8.5            // u/s to the kerb
private let FADE = 0.35            // s
private let Y = V3(0, 1, 0)

/// The way out both of them build, for the fare board to step. `home` is the world point the figure's
/// slot is parked at (their kerb), `at` where the figure is.
class RiderDrop {
    let person: FarePerson
    let home: V3
    var at: V3
    var yaw: Double
    var t = 0.0
    var phase: String
    var cadence = 0.0
    init(person: FarePerson, home: V3, at: V3, yaw: Double, phase: String) {
        self.person = person; self.home = home; self.at = at; self.yaw = yaw; self.phase = phase
    }
    /// Where they are hanging, and how they are turned, for the seat to fire them from there.
    var start: V3 { at }
    /// One frame. True once the rider is gone.
    func step(_ dt: Double) -> Bool { walkItOff(self, dt) }
}

/// The figure to a world pose, through the kerb point its slot is parked at.
func putFigure(_ person: FarePerson, _ home: V3, _ position: V3, _ quaternion: Q4) {
    person.position = position - home
    person.quaternion = quaternion
}
/// They have just hit the ground at `d.at`. Pointing at the kerb, so getting up is the first step there.
func landRider(_ d: RiderDrop) {
    d.phase = "down"
    d.t = 0
    d.cadence = 0
    d.at.y = d.home.y
    d.yaw = atan2(d.home.x - d.at.x, d.home.z - d.at.z)
}
/// One frame from the landing on. True once they are gone.
func walkItOff(_ d: RiderDrop, _ dt: Double) -> Bool {
    let person = d.person
    if d.phase == "down" || d.phase == "rise" {
        let rising = d.phase == "rise"
        person.dive(d.phase, rising ? min(1, d.t / RISE) : d.t)
        // `dive` poses along the figure's own +z; turn that to the kerb and stand it where they fell.
        let turn = axisAngle(Y, d.yaw)
        person.quaternion = multiplyQuaternions(turn, person.quaternion)
        person.position = d.at - d.home + applyQuaternion(person.position, turn)
        if !rising && d.t >= LIE { d.phase = "rise"; d.t = 0 }
        else if rising && d.t >= RISE {
            d.at = person.position + d.home
            d.phase = "run"
            d.t = 0
        }
        return false
    }
    if d.phase == "run" {
        let dx = d.home.x - d.at.x
        let dz = d.home.z - d.at.z
        let left = jsHypot(dx, dz)
        if left > 0.05 {
            let step = min(left, RUN_V * dt)
            d.at.x += dx / left * step
            d.at.z += dz / left * step
            d.cadence += dt * 20
            person.rotation = SIMD3(0, atan2(dx, dz), 0)
            person.position = d.at - d.home
            person.position.y = person.run(d.cadence)
            return false
        }
        let y = person.rotation.y
        person.rest()
        person.rotation.y = y
        d.phase = "fade"
        d.t = 0
    }
    person.setOpacity(max(0, 1 - d.t / FADE))
    return d.t >= FADE
}
