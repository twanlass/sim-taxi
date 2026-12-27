import Foundation
import simd

// game/disco.js and game/sparkles.js: the mirror ball (shop part `disco`) leaning off the back of the
// roof. It turns, its tiles flash (Shaders.metal `mirrorBall`) and throw stars, and everybody it passes
// dances: riders on the kerb (FareSystem.swift) and whoever is playing on the courts (Hoopers.swift).

let DANCE_REACH = 15.0
private let SPIN = 1.5             // rad/s
private let STAR = 4.0             // the long arms of a big star, world units

/// `floor`: the ball while it is on, for everyone who might dance.
private var floorAt: XZ? = nil
/// Is this spot within sight of the music?
func dancingAt(_ x: Double, _ z: Double) -> Bool { floorAt.map { jsHypot(x - $0.x, z - $0.z) < DANCE_REACH } ?? false }

/// Four-point stars popping off something shiny. Few and slow beats many and quick: one flashes about
/// every half second and lingers, a big one and a small one in turn. A star's life is its size.
final class Sparkles {
    struct Star {
        var t = Double.infinity, x = 0.0, y = 0.0, size = 1.0, tilt = 0.0
        /// As drawn: `scale` 0 is out.
        var position = V3(0, 0, 0), quaternion = identityQ, scale = 0.0
    }
    private static let LIFE = 0.7, PEAK = 0.14, SPIN = 0.45
    private let every: Double
    init(every: Double = 0.45) { self.every = every }
    private(set) var stars = [Star](repeating: Star(), count: 4)
    private var next = 0.0, turn = 0, seed = 1
    /// Its own stream: a sparkle is not a reason to reshuffle a run.
    private func roll() -> Double { seed = (seed * 16807) % 2147483647; return Double(seed) / 2147483647 }

    /// `at` and `radius` are the ball's, `face` turns +Z to the camera, `size` is a full-size star's long arms.
    func update(_ dt: Double, at: V3, radius: Double, face: Q4, size: Double) {
        next -= dt
        if next <= 0 {
            next = every * (0.75 + 0.5 * roll())
            let n = turn % stars.count
            // Anywhere on the half of the ball that faces the camera, thinning toward the rim.
            let a = roll() * Double.pi * 2
            let r = roll().squareRoot() * 0.75
            stars[n].t = 0
            stars[n].x = cos(a) * r
            stars[n].y = sin(a) * r
            stars[n].size = turn % 2 == 1 ? 0.55 : 1
            turn += 1
            stars[n].tilt = 0.3 + (roll() - 0.5) * 0.5
        }
        let right = applyQuaternion(V3(1, 0, 0), face)
        let up = applyQuaternion(V3(0, 1, 0), face)
        let out = applyQuaternion(V3(0, 0, 1), face)
        for n in stars.indices {
            stars[n].t += dt
            let s = stars[n]
            let level = s.t >= Sparkles.LIFE ? 0
                : s.t < Sparkles.PEAK ? 1 - pow(1 - s.t / Sparkles.PEAK, 2)
                : pow(1 - (s.t - Sparkles.PEAK) / (Sparkles.LIFE - Sparkles.PEAK), 1.6)
            stars[n].scale = size * s.size * level
            if level == 0 { continue }
            stars[n].position = at + right * (s.x * radius) + up * (s.y * radius) + out * (radius * 1.2)
            stars[n].quaternion = multiplyQuaternions(face, axisAngle(V3(0, 0, 1), s.tilt + Sparkles.SPIN * (s.t / Sparkles.LIFE)))
        }
    }
}

final class Disco {
    let stars = Sparkles()
    private(set) var shown = false
    private let taxi: Car
    private let rig: PartsRig
    private let fitted: () -> Bool
    private var clock = 0.0
    /// How far behind the taxi's middle the ball is.
    private let back = -(DISCO.x - sin(DISCO.tilt) * DISCO.up) * TAXI_SCALE

    init(taxi: Car, rig: PartsRig, fitted: @escaping () -> Bool) { self.taxi = taxi; self.rig = rig; self.fitted = fitted }

    func update(_ dt: Double) {
        clock += dt
        shown = fitted() && !taxi.crashed && !taxi.staged
        floorAt = shown ? XZ(x: taxi.x - cos(taxi.yaw) * back, z: taxi.z + sin(taxi.yaw) * back) : nil
        if !shown { return }
        rig.discoSpin = clock * SPIN
        stars.update(dt, at: rig.discoBall(), radius: DISCO_R * 1.18, face: BILLBOARD, size: STAR)
    }
    func reset() { floorAt = nil }
}
