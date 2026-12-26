import Foundation

// game/nearmiss.js: the ending of a shift missed by one drop-off with that rider aboard and nearly
// there. At 0:00 the world drops into slow motion with the taxi and the ring it was making for both in
// frame, the taxi rolls on and stops short of it, and "So close!" comes up over how far it had to go;
// the camera then closes on the empty ring, and the run-end card follows. Any other missed shift ends
// as it did. The words are UI/NearMissView.swift.

/// Furthest from the drop's reach that still counts, in world units: under two blocks, so both fit the shot.
let NEAR_GAP = 36.0
/// Feet a world unit stands for: the drawn taxi is 4 units and a cab is about 16 feet.
private let FEET = 4.0
/// `-nearmiss classic` (`?nearmiss=classic`): every missed shift ends the plain way.
let nearMissOn = UserDefaults.standard.string(forKey: "nearmiss") != "classic"

/// Was that one just short? The feet it was short by, or nil. `gap` is how much further the taxi had to
/// go to have dropped its `seats` riders off.
func feetShort(need: Int, got: Int, seats: Int, gap: Double) -> Int? {
    if got + seats < need || gap > NEAR_GAP { return nil }
    return max(1, Int(jsRound(gap * FEET)))
}

/// Wall-clock ms: the slow motion, the words landing, and the hold before the iris takes the shot.
enum NearBeats { static let slow = 2600.0, words = 650.0, hold = 2900.0 }
private let SLOW_FROM = 0.12
private let SLOW_TO = 0.6
func nearMissScale(_ ms: Double) -> Double {
    if ms >= NearBeats.slow { return 1 }
    let t = max(0, ms) / NearBeats.slow
    return SLOW_FROM + (SLOW_TO - SLOW_FROM) * t * t
}

private let ROLL_BRAKE = 14.0
private let ROLL_SHORT = 0.6
/// One step of the taxi's roll once the clock has run out: the brakes are as hard as the room asks, so it
/// always stops outside the drop's reach rather than being cut off at it.
func rollShort(_ v: Double, _ room: Double, _ dt: Double) -> (v: Double, step: Double) {
    let left = max(0, room - ROLL_SHORT)
    if v <= 0 || left <= 0 { return (0, 0) }
    let brake = max(ROLL_BRAKE, (v * v) / (2 * left))
    let next = max(0, v - brake * dt)
    return (next, min(left, ((v + next) / 2) * dt))
}

/// The camera's stop: both ends of the gap in frame with room round them, `across` units apart.
func nearMissZoom(_ across: Double) -> Double { min(58, max(30, 18 + across * 1.15)) }
/// How far the pair sits above the middle, as a share of the half-height: the words have the foot.
private let LIFT = 0.16
/// Down-screen on the ground is +x and +z alike, and the 33° view shows 0.545 of a unit of it.
private let DOWN = 1 / (0.545 * 2.0.squareRoot())
/// Where the camera looks for a taxi and a ring this far apart.
func nearMissShot(_ taxi: XZ, _ ring: XZ) -> (at: XZ, zoom: Double) {
    let zoom = nearMissZoom(hypot(taxi.x - ring.x, taxi.z - ring.z)), down = zoom * LIFT * DOWN
    return (XZ(x: (taxi.x + ring.x) / 2 + down, z: (taxi.z + ring.z) / 2 + down), zoom)
}
/// The camera's ease into it, faster than an ending's 2.4: it has settled when the words land.
let NEAR_EASE = 5.0
/// Another car this near the taxi's middle stops the roll.
private let NEAR_MISS_CLEAR = 4.2

/// What the fare loop hands over (`fares.state.nearMiss`).
struct NearMissResult {
    var feet: Int
    var i: Int, j: Int
    var reach: Double
}

/// main.js `nearMiss`, from the buzzer until the next run.
struct NearMissShot {
    var feet: Int
    var since: Double
    var v: Double
    /// The drop's mark on the kerb, and the junction its reach is measured from.
    var ring: XZ
    var centre: XZ
    var reach: Double
    /// The iris is closing on the ring: the words go before it reaches them.
    var leaving = false
}

extension Game {
    /// On the frame the run ended; `v` is the speed the taxi had, before the ending stopped it.
    func beginNearMiss(_ r: NearMissResult, v: Double) {
        guard let crash, let flow else { return }
        let taxi = traffic.taxi, ring = cornerFor(r.i, r.j)
        nearMiss = NearMissShot(feet: r.feet, since: timers.now, v: v, ring: ring, centre: intersectionCentre(r.i, r.j), reach: r.reach)
        let shot = nearMissShot(XZ(x: taxi.x, z: taxi.z), ring)
        crash.look(at: shot.at, zoom: shot.zoom)
        flow.holdBanner(NearBeats.hold)
    }

    /// The iris starts: from the gap to the empty ring at the end of it.
    func nearMissIris() {
        guard let n = nearMiss else { return }
        nearMiss?.leaving = true
        crash?.look(at: n.ring, zoom: RunFlow.TIMEOUT_ZOOM)
    }

    /// Each frame of it: the taxi, out of the player's hands, rolls on and stops short.
    func updateNearMiss(_ dt: Double) {
        guard let n = nearMiss, n.v > 0 else { return }
        let taxi = traffic.taxi
        let roll = rollShort(n.v, hypot(taxi.x - n.centre.x, taxi.z - n.centre.z) - n.reach, dt)
        nearMiss?.v = roll.v
        let x = taxi.x + cos(taxi.yaw) * roll.step, z = taxi.z - sin(taxi.yaw) * roll.step
        // Not into a wall, nor into the car in front: it is out of the collisions' hands too.
        let wall = freeDrive.map { $0.collider.distance(x, z) < $0.tune.bodyR } ?? false
        if wall || traffic.cars.contains(where: { $0 !== taxi && !$0.crashed && hypot($0.x - x, $0.z - z) < NEAR_MISS_CLEAR }) {
            nearMiss?.v = 0
            return
        }
        // The pose by hand: a crashed taxi is not one the traffic draws, nor the damage rig follows.
        traffic.taxiPose.position.x += x - taxi.x
        traffic.taxiPose.position.z += z - taxi.z
        crash?.taxiGroup.position.x += x - taxi.x
        crash?.taxiGroup.position.z += z - taxi.z
        taxi.x = x
        taxi.z = z
    }
}
