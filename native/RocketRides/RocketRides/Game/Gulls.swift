import Foundation
import simd

// game/gulls.js: the gulls that work a trash barge. A few standing on the heap and the bow, a few
// wheeling over it, and every so often one dropping in or lifting off.
//
// **They live in the barge's own frame.** The flock is a child of the hull mesh, so everything here
// is in the hull's coordinates: bow toward +Z, the waterline at y = 0.
//
// **The bridges are the one hard constraint.** Take-off and landing are a schedule: a gull only
// changes between perch and circle when the boat says no span is over the hull for the length of
// the move (`clear`, Game/Boats.swift `gullsClear`). And the circle hops the bridges: each bird
// climbs to FLY_HIGH as it nears a span (`lift`, Boats.swift `gullLift`, measured at the bird).
//
// The bird's three pieces are bones of one rigidly skinned mesh on the web (`gull-flock`); here
// they are the kit's nodes `gull-<k>` (the root) with `gull-body`, `gull-wing-left` and
// `gull-wing-right` under it, posed by name (`pose(kit:group:)`). The geometry is the kit's.

/// The constants of game/gulls.js, under one name so none of them can clash with another file's.
enum GullsK {
    /// Flight altitude over a bridge, above the water.
    static let FLY_HIGH = 7.4
    /// ...and the ordinary circle, a band so the flock is not one flat ring.
    static let FLY_LOW = (3.8, 4.9)
    /// How far short of a span's edge a bird starts climbing for it, world units.
    static let LIFT_RAMP = 6.0
    /// How long a take-off or a landing takes, seconds. Boats.swift sizes the bridge margin off it.
    static let MOVE_SECONDS = 1.7
    /// How far past the hull's ends a bird can be while it is below circling height mid-move.
    static let MOVE_REACH = 2.0
    /// The circle they fly: long along the hull, narrow across it.
    static let ORBIT_ALONG = (3.5, 6.5)
    static let ORBIT_ACROSS = (1.6, 3.2)
    // Seconds on a perch, and in the air, before the bird thinks about changing.
    static let PERCH_TIME = (3.0, 9.0)
    static let FLY_TIME = (4.0, 11.0)
    /// Where a wing's bone stands on the body.
    static let SHOULDER = SIMD3<Double>(0.08, 0.24, 0.02)
    /// A flying gull is drawn half as big again as a standing one.
    static let FLY_SCALE = 1.5

    static func smooth(_ t: Double) -> Double { t * t * (3 - 2 * t) }
}
private typealias G = GullsK

final class Gull {
    var state = "fly"            // perch | up | fly | down
    var perch: Int? = nil
    var timer = 0.0
    var t = 0.0
    var from = SIMD3<Double>(0, 0, 0)
    var a: Double
    let spin: Double
    let along: Double, across: Double, cz: Double, alt: Double, phase: Double
    var flap: Double
    var prev = SIMD3<Double>(0, 0, 0)
    var yaw = 0.0
    // What the web writes to the root and the two wing bones.
    var position = SIMD3<Double>(0, 0, 0)
    var quaternion = SIMD4<Double>(0, 0, 0, 1)
    var scale = 1.0
    var wingScaleX = 1.0
    /// Each wing's `rotation` (Euler 'XYZ'): (0, fold, beat), left (side -1) then right.
    var wingRotation = [SIMD3<Double>(0, 0, 0), SIMD3<Double>(0, 0, 0)]
    init(a: Double, spin: Double, along: Double, across: Double, cz: Double, alt: Double, phase: Double, flap: Double) {
        self.a = a; self.spin = spin; self.along = along; self.across = across; self.cz = cz; self.alt = alt
        self.phase = phase; self.flap = flap
    }
}

/// `createGullFlock(rng, perches, material, count = 5)`: a flock for one barge. `perches` are the
/// hull-frame standing points the barge geometry exported (Boat.swift `BoatPerch`); the rng is the
/// flock's own stream (`makeRng(rng.int(0, 0x7fffffff))` off the boats', Boats.swift `gullSeed`).
final class GullFlock {
    private let rng: Rng
    let perches: [BoatPerch]
    private(set) var birds: [Gull] = []
    private var taken = Set<Int>()
    /// `lift(z)`: 0 in open water, 1 within a span's footprint. Kept from the last `update` given one.
    private var lift: (Double) -> Double = { _ in 0 }

    init(rng: Rng, perches: [BoatPerch], count: Int = 5) {
        self.rng = rng
        self.perches = perches
        for k in 0..<count {
            let b = Gull(a: rng.range(0, Double.pi * 2), spin: rng.chance(0.5) ? 1 : -1,
                         along: rng.range(G.ORBIT_ALONG.0, G.ORBIT_ALONG.1), across: rng.range(G.ORBIT_ACROSS.0, G.ORBIT_ACROSS.1),
                         cz: rng.jitter(1.5), alt: rng.range(G.FLY_LOW.0, G.FLY_LOW.1), phase: rng.range(0, Double.pi * 2),
                         flap: rng.range(0, Double.pi * 2))
            // Half of them start on the heap, the rest in the air.
            let k0 = k % 2 == 0 ? freePerch() : nil
            if let k0 {
                b.state = "perch"
                b.perch = k0
                taken.insert(k0)
                b.yaw = rng.range(0, Double.pi * 2)
            }
            b.timer = b.state == "perch" ? rng.range(G.PERCH_TIME.0, G.PERCH_TIME.1) : rng.range(G.FLY_TIME.0, G.FLY_TIME.1)
            birds.append(b)
        }
        // Placed before the first frame, so a shot that renders without ticking has its birds out.
        update(0, clear: false)
    }

    private func freePerch() -> Int? {
        let open = perches.indices.filter { !taken.contains($0) }
        return open.isEmpty ? nil : rng.pick(open)
    }

    /// The circle at angle `a`, climbing to FLY_HIGH by `lift(z)`. The bob rides the low altitude only.
    private func orbitAt(_ b: Gull, _ a: Double) -> SIMD3<Double> {
        let z = b.cz + cos(a) * b.along
        let low = b.alt + sin(a * 2 + b.phase) * 0.3
        let up = lift(z)
        return SIMD3(sin(a) * b.across, low + (G.FLY_HIGH - low) * up, z)
    }

    private func perchPos(_ k: Int) -> SIMD3<Double> { SIMD3(perches[k].x, perches[k].y, perches[k].z) }

    /// boats.js L398: `boat.gulls.update(dt, gullsClear(boat), boat.gullLift)`. `clear` is whether a
    /// bird may change altitude right now; `liftAt(z)` how far up toward FLY_HIGH a bird at hull-z
    /// `z` has to be (nil keeps the last one).
    func update(_ dt: Double, clear: Bool = true, liftAt: ((Double) -> Double)? = nil) {
        if let liftAt { lift = liftAt }
        for b in birds {
            b.timer -= dt
            // The circle keeps turning whatever the bird is doing.
            let rate = (b.spin * 1.6) / max(b.along, b.across)
            b.a += rate * dt

            var pos: SIMD3<Double>
            if b.state == "perch" {
                pos = perchPos(b.perch!)
                if b.timer <= 0 && clear {
                    b.state = "up"
                    b.t = 0
                    b.from = pos
                    taken.remove(b.perch!)
                    b.perch = nil
                }
            } else if b.state == "fly" {
                pos = orbitAt(b, b.a)
                if b.timer <= 0 && clear {
                    if let k = freePerch() {
                        b.state = "down"
                        b.t = 0
                        b.perch = k
                        taken.insert(k)
                        b.from = pos
                    } else {
                        b.timer = rng.range(G.FLY_TIME.0, G.FLY_TIME.1)
                    }
                }
            } else {
                b.t = min(1, b.t + dt / G.MOVE_SECONDS)
                // Up: straight up off the perch first, then out onto the circle. Down: in over the
                // perch first, then straight down onto it.
                if b.state == "up" {
                    let target = orbitAt(b, b.a)
                    let lift = G.smooth(min(1, b.t / 0.55))
                    let out = G.smooth(max(0, (b.t - 0.4) / 0.6))
                    pos = b.from + (target - b.from) * out
                    pos.y = b.from.y + (target.y - b.from.y) * lift
                } else {
                    let target = perchPos(b.perch!)
                    let over = G.smooth(min(1, b.t * 1.6))
                    let drop = G.smooth(max(0, (b.t - 0.5) / 0.5))
                    pos = b.from + (target - b.from) * over
                    pos.y = b.from.y + (target.y - b.from.y) * drop
                }
                if b.t >= 1 {
                    if b.state == "up" {
                        b.state = "fly"
                        b.timer = rng.range(G.FLY_TIME.0, G.FLY_TIME.1)
                    } else {
                        b.state = "perch"
                        b.timer = rng.range(G.PERCH_TIME.0, G.PERCH_TIME.1)
                        // Turn to face somewhere, as a bird that has just landed does.
                        b.yaw += rng.jitter(1.2)
                    }
                }
            }

            // Heading off the frame's own motion. A perched bird keeps the heading it landed with.
            let vx = pos.x - b.prev.x
            let vz = pos.z - b.prev.z
            var roll = 0.0
            if b.state != "perch" && dt > 0 && vx * vx + vz * vz > 1e-8 {
                let yaw = atan2(vx, vz)
                var turn = yaw - b.yaw
                turn = atan2(sin(turn), cos(turn))
                b.yaw = yaw
                roll = max(-0.6, min(0.6, -turn / dt * 0.25))
            }
            b.prev = pos
            b.position = pos
            // BODY_EULER_ORDER ('YXZ').
            b.quaternion = streetQuat(0, b.yaw, roll, order: "YXZ")
            let air = b.state == "perch" ? 0 : b.state == "fly" ? 1 : G.smooth(b.state == "up" ? b.t : 1 - b.t)
            b.scale = 1 + (G.FLY_SCALE - 1) * air

            // Wings: folded on a perch, beating on the way up, gliding with the odd beat in the circle.
            let flying = b.state != "perch"
            b.flap += dt * (b.state == "up" ? 16 : 11)
            let gliding = b.state == "fly" && sin(b.flap * 0.17 + b.phase) > -0.2
            let beat = flying ? (gliding ? 0.12 : 0.15 + sin(b.flap) * 0.65) : 0
            // A folded wing is swung back along the body rather than shrunk in place.
            b.wingScaleX = flying ? 1 : 0.6
            for (w, side) in [-1.0, 1.0].enumerated() {
                b.wingRotation[w] = SIMD3(0, flying ? 0 : side * 1.45, side * beat)
            }
        }
    }

    /// Is any bird mid-move? Probe use: the boat must only have let it start in the clear.
    func moving() -> Bool { birds.contains { $0.state == "up" || $0.state == "down" } }

    /// The state written to the kit's nodes under one flock's `gulls` group: each `gull-<k>` root
    /// (position, the 'YXZ' rotation, a uniform scale) and its two wing bones (scale.x and an
    /// 'XYZ' rotation; their positions are the shoulders, set at build and never moved).
    func pose(kit: Kit, group: KitNode) {
        for (k, b) in birds.enumerated() {
            guard let root = kit.node("gull-\(k)", under: group) else { continue }
            root.streetSet(position: b.position)
            root.streetSet(quaternion: b.quaternion)
            root.streetSet(scale: SIMD3(repeating: b.scale))
            for (w, name) in ["gull-wing-left", "gull-wing-right"].enumerated() {
                guard let wing = kit.node(name, under: root) else { continue }
                let r = b.wingRotation[w]
                wing.streetSet(quaternion: streetQuat(r.x, r.y, r.z))
                wing.streetSet(scale: SIMD3(b.wingScaleX, 1, 1))
            }
        }
    }
}
