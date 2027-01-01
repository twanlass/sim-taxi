import Foundation
import simd

// game/spillrun.js: the rider knocked out of a rammed robo-taxi: up through the roof, two somersaults
// in a ball, down on their feet, and off to the corner at a sprint.

private let ROOF = 2.7            // units up, about the roof they come out of
private let APEX = 3.4            // units over that at the top
private let AIR = 1.05            // s
private let FLIPS = 2.0
private let LEAP = 16.0           // units of ground the flight covers, at most...
private let LEAP_SHARE = 0.85      // ...and never more of the way to the corner than this
private let GIVE = 0.14           // s crouched on the landing
private let RUN_SPEED = 11.0      // units/s
private let RUN_MOST = 1.5        // s: someone a long way from a corner sprints harder

private func plan(_ dx: Double, _ dz: Double) -> (far: Double, leap: Double, run: Double) {
    let far = hypot(dx, dz)
    let leap = min(LEAP, far * LEAP_SHARE)
    return (far, leap, min(RUN_MOST, (far - leap) / RUN_SPEED))
}

/// `spillSeconds`: from the roof to the kerb, for a car (dx, dz) from the corner.
func spillRunSeconds(_ dx: Double, _ dz: Double) -> Double { AIR + GIVE + plan(dx, dz).run }

/// Pose `figure` `t` seconds after it left a car standing at (dx, dz) from the figure's own spot on the
/// kerb. Holds at the kerb once it is there.
func poseSpill(_ figure: FarePerson, _ t: Double, _ dx: Double, _ dz: Double) {
    let (far, leap, run) = plan(dx, dz)
    let yaw = atan2(-dx, -dz)
    // `left` 1 at the car, 0 on the kerb.
    func at(_ gone: Double) -> Double { 1 - gone / (far == 0 ? 1 : far) }
    if t < AIR {
        let u = max(0, t) / AIR
        // Opens out for the take-off and the landing, a ball in between, and turns fastest in the ball.
        let tuck = pow(max(0, sin(Double.pi * u)), 0.6)
        figure.perch(t, 1, tuck)
        let turn = u - sin(2 * Double.pi * u) / (2 * Double.pi) * 0.6
        let q = multiplyQuaternions(streetAxisAngle(SIMD3(0, 1, 0), yaw), streetAxisAngle(SIMD3(1, 0, 0), FLIPS * 2 * Double.pi * turn))
        figure.quaternion = q
        // About the hips, or the feet stay put and the head draws the circle.
        let left = at(leap * u)
        let y = ROOF * (1 - u) + 4 * APEX * u * (1 - u)
        let hip = applyQuaternion(SIMD3(0, PERSON_HIP, 0), q)
        figure.position = SIMD3(dx * left - hip.x, y + PERSON_HIP - hip.y, dz * left - hip.z)
        figure.scale = min(1, 0.35 + u * 5)
        return
    }
    let since = t - AIR
    if since < GIVE {
        let k = sin(Double.pi * min(1, since / GIVE))
        _ = figure.run(0)
        figure.rotation = SIMD3(0, yaw, 0)
        figure.position = SIMD3(dx * at(leap), 0, dz * at(leap))
        figure.scale = 1 + 0.16 * k
        figure.height = 1 - 0.28 * k
        return
    }
    let k = run > 0 ? min(1, (since - GIVE) / run) : 1
    let bob = figure.run((since - GIVE) * 24)
    figure.rotation.y = yaw
    let left = at(leap + (far - leap) * k)
    figure.position = SIMD3(dx * left, bob, dz * left)
}
