import Foundation

// geometry/santahat.js, the part that moves: the taxi's Santa hat on a Snow Day leans on a soft
// spring with the car's speed changes (back under a boost, forward under a brake, overshooting so it
// reads as cloth), sways a little at a standstill, and a hard speed change knocks the whole hat into
// a squash that rings out. The meshes are the kit's (tools/kit.mjs grafts the web's own hat as
// `taxi-santa-hat`; Game/TaxiMesh.swift wears it); this is the spring alone, with no kit in it, so
// tools/freetrace builds it and traces it against the web's frame for frame.

final class SantaHat {
    // The lean: a soft spring toward a target set by the car's acceleration, underdamped so a brake
    // throws the tip forward and it swings back past upright before it settles.
    static let LEAN_PER_ACCEL = 0.018
    static let LEAN_MAX = 0.25
    static let LEAN_K = 70.0
    static let LEAN_DAMP = 6.0
    /// The idle sway at a standstill, so a parked hat is still a hat and not a traffic cone.
    static let SWAY_AMP = 0.035
    static let SWAY_HZ = 0.7
    // The bounce: a hard speed change (Loco's kick, a brake) squashes the hat, volume preserved,
    // standing on its band. Fires on the rising edge past BOUNCE_AT and re-arms below BOUNCE_REARM,
    // so holding the brake is one bounce, not a buzz.
    static let BOUNCE_AT = 12.0
    static let BOUNCE_REARM = 6.0
    static let BOUNCE_PER_ACCEL = 0.045
    static let BOUNCE_KICK_MAX = 2.6
    static let BOUNCE_K = 190.0
    static let BOUNCE_DAMP = 7.0
    static let BOUNCE_MAX = 0.3

    var t = 0.0, lean = 0.0, leanV = 0.0, bounce = 0.0, bounceV = 0.0
    var armed = true
    var lastSpeed: Double? = nil

    /// The cone's turn about its pivot's z (`pivot.rotation.z`): the lean and the sway.
    var coneTilt: Double { lean + SantaHat.SWAY_AMP * sin(t * Double.pi * 2 * SantaHat.SWAY_HZ) }
    /// The squash on the hat's body (`body.scale`): (xz, y), volume kept.
    var bodyScale: (xz: Double, y: Double) {
        let sy = 1 + bounce
        return (1 / sy.squareRoot(), sy)
    }

    /// `(dt, speed)` from the traffic write, beside the roof sign's (traffic.js `updateTaxiSign`).
    func update(_ dt: Double, _ speed: Double) {
        if !(dt > 0) { return }
        t += dt
        // Clamped: a crash's one-frame stop is hundreds of u/s².
        let accel = lastSpeed == nil ? 0 : (speed - lastSpeed!) / dt
        lastSpeed = speed
        // Positive about local z leans the top back toward the boot: speeding up leaves it behind.
        let target = min(max(accel * SantaHat.LEAN_PER_ACCEL, -SantaHat.LEAN_MAX), SantaHat.LEAN_MAX)
        let jolt = abs(accel)
        if armed && jolt > SantaHat.BOUNCE_AT {
            armed = false
            // Down first: the hat is thrown into the roof, then springs up tall and settles.
            bounceV -= min(SantaHat.BOUNCE_KICK_MAX, jolt * SantaHat.BOUNCE_PER_ACCEL)
        } else if jolt < SantaHat.BOUNCE_REARM { armed = true }
        let steps = Int((dt / (1.0 / 120)).rounded(.up))
        let h = dt / Double(steps)
        for _ in 0..<steps {
            leanV += (-SantaHat.LEAN_K * (lean - target) - SantaHat.LEAN_DAMP * leanV) * h
            lean += leanV * h
            bounceV += (-SantaHat.BOUNCE_K * bounce - SantaHat.BOUNCE_DAMP * bounceV) * h
            bounce += bounceV * h
        }
        bounce = min(max(bounce, -SantaHat.BOUNCE_MAX), SantaHat.BOUNCE_MAX)
        lean = min(max(lean, -SantaHat.LEAN_MAX), SantaHat.LEAN_MAX)
    }

    /// Upright and still (shot mode, a run reset). The sway's clock is left running, as the web's is.
    func settle() {
        lean = 0; leanV = 0
        bounce = 0; bounceV = 0
        armed = true
        lastSpeed = nil
    }
}
