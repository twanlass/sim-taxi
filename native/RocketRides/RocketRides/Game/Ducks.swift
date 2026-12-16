import Foundation
import simd

// game/ducks.js: the birds on the pond. They paddle from one end of it to the other, sit for a
// while, tip forward to dabble, and never leave. The model is the flock's own bird body (one
// instanced pool, `ducks-body`, no wings); the plumage is the flock's `birdTint`, mostly pale.
// Only the motion is here: the pool's geometry and material are the kit's.

/// The constants of game/ducks.js, under one name so none of them can clash with another file's.
private enum DK {
    static let DUCK_MIN = 2
    static let DUCK_MAX = 4
    /// The rink-shaped pond is up to 17 long, and four birds on it look like a pond nobody visits.
    static let DUCK_MAX_RINK = 6
    /// Ducks per unit of swimming radius: 2 birds on a tight pond, 3 or 4 on a roomy one.
    static let DUCK_DENSITY = 2.2
    /// How many of them wear the flock's pale morph, against the 0.2 of a flock (see `birdTint`).
    static let DUCK_PALE = 0.55
    // How high the body's origin floats above the surface: the waterline a third of the way up the
    // torso. The feet hang 0.40 below the origin, so they are 0.31 under (see SHORE).
    static let FLOAT = 0.09
    // The bob, and how fast. Slow and small: this is a pond, not a swell.
    static let BOB = 0.022
    static let BOB_RATE = (0.7, 1.15)
    // A little roll on the same clock, a quarter turn out of phase, so a duck rocks rather than lifts.
    static let ROCK = 0.05
    static let PADDLE = (0.20, 0.38)     // units/s: a third of the flock's walking pace
    static let TURN = 1.1                // rad/s
    static let WANDER = 1.6              // how far the next spot may be from the last
    static let DWELL = (1.6, 6.0)        // s sitting still before choosing another
    // The dabble: nose down, tail up, and back.
    static let DABBLE_RATE = 0.28        // expected dabbles per second of sitting
    static let DABBLE_TIME = 1.5
    static let DABBLE_DIP = 0.95         // radians, nose down
    // How far a duck stays off the water's edge: half a bird, plus the water the 33° sightline
    // needs in order to swallow its legs.
    static let SHORE = BIRD_LEN * 0.5 + 0.48
    // How far apart two of them try to settle, enforced on the target rather than the position.
    static let APART = 1.1
    static let APART_TRIES = 6

    static func clamp(_ v: Double, _ lo: Double, _ hi: Double) -> Double { min(hi, max(lo, v)) }
    /// Signed shortest way round from an angle to another.
    static func wrapAngle(_ a: Double) -> Double { atan2(sin(a), cos(a)) }
}

/// city/pond.js's water level (`GRASS_Y + 0.007`).
let DUCK_POND_WATER_Y = 0.367

/// The pond plan from city/pond.js, as street.json's `ducks.pond` carries it (tools/streetstate/ducks.mjs):
/// null on a city without one, and on a Snow Day, when it is the rink's.
struct DuckPond {
    var shape: String?
    var x: Double, z: Double
    var hx: Double, hz: Double, rc: Double, bank: Double
    var r: Double, water: Double

    /// street.json's `ducks` section, or nil where it has no pond.
    static func load(_ street: [String: Any]) -> DuckPond? {
        typealias J = StreetJSON
        guard let p = J.o(street["ducks"])["pond"] as? [String: Any] else { return nil }
        return DuckPond(shape: p["shape"] as? String, x: J.d(p["x"]), z: J.d(p["z"]), hx: J.d(p["hx"]), hz: J.d(p["hz"]),
                        rc: J.d(p["rc"]), bank: J.d(p["bank"]), r: J.d(p["r"]), water: J.d(p["water"]))
    }
}

final class Duck {
    var x: Double, z: Double, y: Double
    var yaw: Double, pitch = 0.0, roll = 0.0
    var speed: Double, phase: Double, bobRate: Double, dwell: Double
    var dabble = 0.0
    var tx: Double, tz: Double
    init(x: Double, z: Double, y: Double, yaw: Double, speed: Double, phase: Double, bobRate: Double, dwell: Double) {
        self.x = x; self.z = z; self.y = y; self.yaw = yaw; self.speed = speed; self.phase = phase
        self.bobRate = bobRate; self.dwell = dwell; tx = x; tz = z
    }
}

/// `createDucks(scene, rng, pond)` (main.js L3214: `makeRng(runSeed + 299)`, and `null` for the
/// pond on a Snow Day). With no pond, or one too small to float anything, it has no ducks and its
/// `update` does nothing; the web then never adds the `ducks` group to the scene (`inScene`).
final class Ducks {
    private let rng: Rng
    let pond: DuckPond?
    private(set) var ducks: [Duck] = []
    /// Whether the web added the `ducks` group to the scene at all.
    let inScene: Bool
    private let rink: Bool
    private let box: (hx: Double, hz: Double, rc: Double)
    private let swim: Double
    private var body = InstanceSet()
    private var t = 0.0

    init(rng: Rng, pond: DuckPond?) {
        self.rng = rng
        self.pond = pond
        // The disc a duck's centre may be in. The rink-shaped pond swims inside its own rounded
        // rectangle instead, inset by the shore band and the same SHORE; `swim` is then the disc of
        // equal area, which is all the count below wants of it.
        rink = pond?.shape == "rink"
        let inset = rink ? pond!.bank + DK.SHORE : 0
        box = rink ? (hx: pond!.hx - inset, hz: pond!.hz - inset, rc: max(pond!.rc - inset, 0.05)) : (0, 0, 0)
        if let pond {
            swim = rink ? ((4 * box.hx * box.hz - (4 - Double.pi) * box.rc * box.rc) / Double.pi).squareRoot() : pond.water - DK.SHORE
        } else {
            swim = 0
        }
        guard let pond, swim > 0.15 else { inScene = false; return }
        inScene = true

        let count = Int(DK.clamp((swim * DK.DUCK_DENSITY + 0.5).rounded(.down), Double(DK.DUCK_MIN), Double(rink ? DK.DUCK_MAX_RINK : DK.DUCK_MAX)))
        // The flock's own plumage draw, mostly pale: the water is darker than the lawn.
        for i in 0..<count { body.paint(i, birdTint(rng, pale: DK.DUCK_PALE)) }

        for _ in 0..<count {
            let at = spot(pond)
            let duck = Duck(x: at.x, z: at.z, y: DUCK_POND_WATER_Y + DK.FLOAT, yaw: rng.range(0, Double.pi * 2),
                            speed: rng.range(DK.PADDLE.0, DK.PADDLE.1), phase: rng.range(0, Double.pi * 2),
                            bobRate: rng.range(DK.BOB_RATE.0, DK.BOB_RATE.1), dwell: rng.range(0, DK.DWELL.1))
            newTarget(duck)
            ducks.append(duck)
        }
        // Posed at construction, not on the first frame (shot mode ticks once and freezes).
        pose()
    }

    /// The nearest point on the rink's swimming area to (x, z), or (x, z) itself if it is on it.
    private func intoRink(_ x: Double, _ z: Double) -> XZ {
        let pond = self.pond!
        var dx = DK.clamp(x - pond.x, -box.hx, box.hx)
        var dz = DK.clamp(z - pond.z, -box.hz, box.hz)
        if duckRoundRectDist(dx, dz, box.hx, box.hz, box.rc) > 0 {
            // Off a rounded corner: back onto that corner's arc.
            let cx = jsSign(dx) * (box.hx - box.rc)
            let cz = jsSign(dz) * (box.hz - box.rc)
            let d = hypot(dx - cx, dz - cz)
            dx = cx + ((dx - cx) / d) * box.rc
            dz = cz + ((dz - cz) / d) * box.rc
        }
        return XZ(x: pond.x + dx, z: pond.z + dz)
    }

    /// A spot on the open water, clear of the ducks already floating there. `sqrt` on the radial
    /// draw spreads them by area.
    private func spot(_ pond: DuckPond) -> XZ {
        var at = XZ(x: pond.x, z: pond.z)
        for _ in 0..<DK.APART_TRIES {
            if rink {
                at = intoRink(pond.x + rng.jitter(box.hx), pond.z + rng.jitter(box.hz))
            } else {
                let angle = rng.range(0, Double.pi * 2)
                let reach = swim * rng.next().squareRoot()
                at = XZ(x: pond.x + cos(angle) * reach, z: pond.z + sin(angle) * reach)
            }
            if ducks.allSatisfy({ hypot(at.x - $0.x, at.z - $0.z) > DK.APART }) { break }
        }
        return at
    }

    /// The next place to paddle to: near the last one, pulled back onto the water if it wandered
    /// off the edge, and re-drawn a few times if it landed on another bird's spot.
    private func newTarget(_ duck: Duck) {
        let pond = self.pond!
        var tx = duck.x
        var tz = duck.z
        for _ in 0..<DK.APART_TRIES {
            // On the rink-shaped pond, anywhere on it.
            tx = rink ? pond.x + rng.jitter(box.hx) : duck.x + rng.jitter(DK.WANDER)
            tz = rink ? pond.z + rng.jitter(box.hz) : duck.z + rng.jitter(DK.WANDER)
            let d = hypot(tx - pond.x, tz - pond.z)
            if rink {
                let p = intoRink(tx, tz)
                tx = p.x; tz = p.z
            } else if d > swim {
                let s = swim / d
                tx = pond.x + (tx - pond.x) * s
                tz = pond.z + (tz - pond.z) * s
            }
            if ducks.allSatisfy({ $0 === duck || hypot(tx - $0.tx, tz - $0.tz) > DK.APART }) { break }
        }
        duck.tx = tx
        duck.tz = tz
    }

    private func pose() {
        let one = SIMD3<Double>(1, 1, 1)
        body.count = ducks.count
        for (i, duck) in ducks.enumerated() {
            // BODY_EULER_ORDER, via the flock's own helper.
            body.put(i, compose(SIMD3(duck.x, duck.y, duck.z), birdBodyQuaternion(duck.roll, duck.yaw, duck.pitch), one))
        }
    }

    /// main.js L9415: `ducks.update(dt)`.
    func update(_ dt: Double) {
        guard inScene else { return }
        t += dt
        for duck in ducks {
            if duck.dwell > 0 {
                duck.dwell -= dt
                if duck.dabble > 0 { duck.dabble -= dt }
                else if duck.dwell > DK.DABBLE_TIME && rng.chance(DK.DABBLE_RATE * dt) { duck.dabble = DK.DABBLE_TIME }
            } else {
                let dx = duck.tx - duck.x
                let dz = duck.tz - duck.z
                if hypot(dx, dz) < 0.1 {
                    duck.dwell = rng.range(DK.DWELL.0, DK.DWELL.1)
                    newTarget(duck)            // chosen now, paddled to when the sit runs out
                } else {
                    // A bird on water turns before it moves, so the heading is chased at a rate.
                    let want = atan2(-dz, dx)
                    duck.yaw += DK.clamp(DK.wrapAngle(want - duck.yaw), -DK.TURN * dt, DK.TURN * dt)
                    // `heading(yaw)`: yaw 0 points down +X.
                    duck.x += cos(duck.yaw) * duck.speed * dt
                    duck.z += -sin(duck.yaw) * duck.speed * dt
                }
            }
            let swell = t * duck.bobRate + duck.phase
            duck.y = DUCK_POND_WATER_Y + DK.FLOAT + DK.BOB * sin(swell)
            duck.roll = DK.ROCK * sin(swell + Double.pi / 2)
            // One dip and back up over DABBLE_TIME, landing on zero at both ends.
            duck.pitch = duck.dabble > 0 ? -DK.DABBLE_DIP * sin(Double.pi * (1 - duck.dabble / DK.DABBLE_TIME)) : 0
        }
        pose()
    }

    /// The one pool, by its name in the scene (absent where there are no ducks).
    func instances() -> [String: InstanceSet] { inScene ? ["ducks-body": body] : [:] }
}

/// city/pond.js `roundRectDist`: signed distance to a rounded rectangle about the origin. The app's
/// copy is in Game/TaxiFx.swift, which this file does not otherwise need (it is traced alone).
private func duckRoundRectDist(_ dx: Double, _ dz: Double, _ hx: Double, _ hz: Double, _ rc: Double) -> Double {
    let qx = abs(dx) - hx + rc
    let qz = abs(dz) - hz + rc
    return hypot(max(qx, 0), max(qz, 0)) + min(max(qx, qz), 0) - rc
}
