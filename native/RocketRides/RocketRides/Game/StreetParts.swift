import Foundation
import simd

// game/streetparts.js: the shop's parts on the street, what each one does once it is on the taxi. The
// boxing glove is here; the magnet, the ejector seat, the rocket, the goose and the mirror ball have a
// file each, and the ram bar, the hot rod and the wheels are numbers on the drive (Upgrades.swift `gearFor`).
// Pure of the renderer, so tools/partstrace runs it against the web's.

/// `disco` shares the goose's spot on the roof, `jet` and `eject` and `spoiler` the magnet's on the trunk, and there is
/// one hat and one item at a time, so `all` is the goose, the magnet, the sombrero and the oil.
private let NOT_IN_ALL: Set<String> = ["monster", "jet", "eject", "spoiler", "disco", "siren", "beanie", "cowboy", "dog", "mohawk", "shark", "fin", "life"]
let PART_IDS = ["bar", "engine", "jet", "tyres", "monster", "cham", "glove", "magnet", "oil", "eject", "spoiler", "goose", "disco", "siren", "paint", "sombrero", "beanie", "cowboy", "dog", "mohawk", "shark", "fin", "life"]
/// geometry/rooftoys.js `HATS`.
let HAT_IDS = ["sombrero", "beanie", "cowboy", "dog", "mohawk", "shark", "fin"]
/// `?parts=glove,magnet` (or `all`), here `-parts`: parts on the taxi without going to the shop, in the
/// order they were named. Unknown names are dropped; nil when it is absent.
func partsNamed(_ raw: String?) -> [String]? {
    guard let raw else { return nil }
    if raw == "all" { return PART_IDS.filter { !NOT_IN_ALL.contains($0) } }
    return raw.split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) }.filter { PART_IDS.contains($0) }
}

private let LAND_HOP = 0.35
/// What the spoiler gives a landing: the drift's own first kick, or nil for one too slow to be a jump. A hop off
/// a barricade or a kerb gets a shorter one than Big Air. `top` is the taxi's Loco speed, `cruise` its speed off it.
func landingKick(v: Double, big: Bool, top: Double, cruise: Double) -> (seconds: Double, speed: Double)? {
    if !big && v <= cruise { return nil }
    return (big ? DRIFT_CHAIN.carry[0] : LAND_HOP, max(v, top * DRIFT_CHAIN.exit[0]))
}

// A car about to be hit nose first is punched clear of the taxi's line instead, and the taxi pays
// nothing and keeps its speed. Fired off the gap that will be left when the glove lands, so it reaches
// out further the faster the two are closing. The punched car is a loose body from then on
// (Tumble.swift), and `gloved`: Collisions still keeps the bodies apart, but neither charges the taxi
// nor slows it. It turns up to AIM_MAX to either side for a car it can touch, and each punch costs a
// wind-up; a car on its way into the nose is worth saving that for, so nothing off to the side is
// punched while one is coming.

/// How far ahead of the nose the glove reaches at full stretch, in world units.
let GLOVE_REACH = (GLOVE.mountX + GLOVE.reach + GLOVE.depth) * TAXI_SCALE - CAR_LEN / 2
private let GLOVE_OUT = 0.07       // s from rest to full stretch
private let GLOVE_HOLD = 0.06      // s held out
private let GLOVE_BACK = 0.14      // s snapping back past rest
private let GLOVE_LOOSE = 0.4      // s springing out of the cock to rest, once it is ready
private let GLOVE_REARM = 0.8      // s from one punch to the next can fire: the cool down
private let GLOVE_MIN_V = 2.5      // u/s the taxi has to be going: a parked taxi does not punch the kerb
private let GLOVE_LEAD = 0.12      // s ahead the gap is judged at, on top of GLOVE_OUT
private let GLOVE_SIDE = CAR_W * 1.15 // how far off the taxi's line a car still counts as in front of it
private let AIM_MAX = 0.82         // rad either side of the nose
private let AIM_FAT = 1.4          // half the fist and half a car
// The throw, in u/s and rad/s, for a car; a truck is heavier and takes less.
private let THROW_SIDE = 12.5
private let THROW_ON = 6.0
private let THROW_ON_SHARE = 0.36
private let THROW_ON_MAX = 14.0
private let THROW_UP = 11.5
private let THROW_ROLL = 7.5
private let THROW_TWIST = 4.0
private let SKITTLE = 9.0          // units on that a car behind the punched one is worth throwing it at
private let TRUCK = (side: 1.1, on: 0.6, up: 0.42, roll: 0.2)
private let PUNCH_STUN = 2.0       // s

/// The glove's stretch, 0..1, `t` seconds after it fired: out fast, held, and snapped back to rest.
func gloveStretch(_ t: Double) -> Double {
    if t < 0 { return 0 }
    if t < GLOVE_OUT { return sin((t / GLOVE_OUT) * Double.pi / 2) }
    if t < GLOVE_OUT + GLOVE_HOLD { return 1 }
    let u = (t - GLOVE_OUT - GLOVE_HOLD) / GLOVE_BACK
    return u >= 1 ? 0 : cos(u * Double.pi / 2)
}
/// How far back it is cocked, 1 all the way and 0 ready, `t` seconds after it fired. Springs past 0 once.
func gloveCock(_ t: Double) -> Double {
    let back = GLOVE_OUT + GLOVE_HOLD + GLOVE_BACK * 0.5
    if t < back || t >= GLOVE_REARM + GLOVE_LOOSE { return 0 }
    if t < GLOVE_REARM {
        let u = min(1, (t - back) / 0.2)
        return u * u * (3 - 2 * u)
    }
    let u = (t - GLOVE_REARM) / GLOVE_LOOSE
    return cos(u * 9.5) * (1 - u) * (1 - u)
}

final class Glove {
    struct Punch { let other: Car; let closing, x, z, nx, nz: Double }
    let tumble: Tumble
    var onPunch: [(Punch) -> Void] = []
    /// How it hangs off its spring this frame: the mesh's second half.
    private(set) var hang = GloveHang()
    /// How far out the glove is right now, for the mesh.
    var stretch: Double { gloveStretch(since) }

    private let cars: () -> [Car]
    private let taxi: Car
    private let fitted: () -> Bool
    private var since = Double.infinity
    /// Where it is swung to, + the right, and where it is being drawn.
    private var aim = 0.0, aimed = 0.0
    private var rolls = 0.0, clock = 0.0
    private let forces: CarForces
    private let sway = PartSpring(k: 130, c: 4.2, min: -0.6, max: 0.6)
    private let nod = PartSpring(k: 170, c: 4.5, min: -0.32, max: 0.5)
    private let push = PartSpring(k: 210, c: 5, min: -0.24, max: 0.5)

    /// - height: the drawn taxi's y, for the kerbs and landings it bounces over.
    init(cars: @escaping () -> [Car], taxi: Car, fitted: @escaping () -> Bool, height: @escaping () -> Double,
         room: @escaping (Double, Double) -> Bool, ground: @escaping (Double, Double) -> Double) {
        self.cars = cars; self.taxi = taxi; self.fitted = fitted
        tumble = Tumble(cars: cars, taxi: taxi, ground: ground, room: room)
        forces = CarForces(taxi, height: height)
    }

    private func wobble(_ dt: Double) {
        clock += dt
        forces.update(dt)
        let (along, side, jolt) = (forces.along, forces.side, forces.jolt)
        let going = min(1, abs(taxi.v) / 12)
        nod.v -= jolt * 0.9
        push.v -= jolt * 0.25
        hang.sway = sway.step(-side * 0.021 + going * 0.05 * sin(clock * 7.3), dt)
        hang.nod = nod.step(along * 0.007 + going * 0.07 * sin(clock * 11.7), dt)
        hang.push = push.step(-along * 0.011 + going * 0.04 * sin(clock * 9.1 + 1), dt)
        // On the car while it is out, and home with it.
        let out = since < GLOVE_OUT + GLOVE_HOLD
        aimed += ((out ? aim : 0) - aimed) * (1 - exp(-dt * (out ? 60 : 12)))
        hang.aim = aimed
        let cock = gloveCock(since)
        // Straining at it: a tremble that builds as it comes ready.
        hang.cock = cock > 0.95 ? cock - 0.07 * (since / GLOVE_REARM) * (0.5 + 0.5 * sin(clock * 70)) : cock
    }

    private func punchable(_ other: Car) -> Bool { other !== taxi && !other.crashed && !other.staged && !other.gloved }

    @discardableResult func update(_ dt: Double) -> Punch? {
        since += dt
        wobble(dt)
        tumble.update(dt)
        if !fitted() || taxi.crashed || taxi.staged { return nil }
        if since < GLOVE_REARM || taxi.v < GLOVE_MIN_V || airborneHeight(taxi) > 0.4 { return nil }
        let fx = cos(taxi.yaw)
        let fz = -sin(taxi.yaw)
        struct Mark { let other: Car; let side, closing, angle: Double }
        let list = cars()
        var best: Mark? = nil
        var bestGap = Double.infinity
        // Off to the side, for when nothing is coming; and whether something is.
        var wide: Mark? = nil
        var wideFar = Double.infinity
        var coming = false
        for other in list {
            if !punchable(other) { continue }
            let dx = other.x - taxi.x
            let dz = other.z - taxi.z
            if abs(dx) > 14 || abs(dz) > 14 { continue }
            let ahead = dx * fx + dz * fz
            let side = dx * -fz + dz * fx
            let on = cos(other.yaw) * fx - sin(other.yaw) * fz
            let over = cos(other.yaw) * -fz - sin(other.yaw) * fx
            if ahead <= 0 { continue }
            if abs(side) > GLOVE_SIDE {
                // Where it will be when the glove gets there, from the glove's own bolts.
                let out = ahead + (other.v * on - taxi.v) * GLOVE_OUT - CAR_LEN / 2
                let off = side + other.v * over * GLOVE_OUT
                let far = jsHypot(out, off) - AIM_FAT
                if out > 0.2 && abs(atan2(off, out)) < AIM_MAX && far < GLOVE_REACH && far < wideFar {
                    wideFar = far
                    wide = Mark(other: other, side: side, closing: max(6, taxi.v - other.v * on), angle: atan2(off, out))
                }
                continue
            }
            // Nose to the near end of the other car, roughly: its length along the taxi's line.
            let otherHalf = (other.isTruck ? TRUCK_LEN : CAR_LEN) / 2
            let along = abs(on)
            let reach = CAR_LEN / 2 + otherHalf * along + (CAR_W / 2) * (1 - along)
            let gap = ahead - reach
            // How fast the gap is closing: the taxi's speed less the other car's along the same line.
            let closing = taxi.v - other.v * on
            if closing <= 0 { continue }
            if gap > -0.6 && gap < closing * GLOVE_REARM * 1.1 { coming = true }
            let landsAt = gap - closing * (GLOVE_OUT + GLOVE_LEAD)
            if landsAt > GLOVE_REACH * 0.5 || gap < -0.6 { continue }
            if gap < bestGap {
                bestGap = gap
                best = Mark(other: other, side: side, closing: closing, angle: atan2(side, ahead - CAR_LEN / 2 + 0.6))
            }
        }
        let isWide = best == nil && !coming
        if isWide { best = wide }
        guard let best else { return nil }
        let (other, side, closing) = (best.other, best.side, best.closing)
        since = 0
        aim = max(-AIM_MAX, min(AIM_MAX, best.angle))
        // Crossing traffic is thrown on the way it was going, and a car off to one side goes further that
        // way. Anything square in front goes right, to the kerb: left is the oncoming lane.
        let across = other.v * (cos(other.yaw) * -fz - sin(other.yaw) * fx)
        let dir = abs(across) > 2 ? jsSign(across) : abs(side) > 0.6 ? jsSign(side) : 1
        let rx = -fz * dir
        let rz = fx * dir
        let k = other.isTruck ? TRUCK : (side: 1.0, on: 1.0, up: 1.0, roll: 1.0)
        // No two the same: a car is hit where it happens to be, and a little of it is luck.
        func luck() -> Double {
            rolls += 1
            return 0.82 + 0.36 * abs(sin((clock * 91.7 + other.x * 12.9 + rolls) * 43.7))
        }
        // With another car queued in front of it, it goes into the back of that one rather than round it.
        let queued = list.contains { c in
            if c === other || !punchable(c) { return false }
            let on = (c.x - other.x) * fx + (c.z - other.z) * fz
            return abs((c.x - other.x) * -fz + (c.z - other.z) * fx) < 1.4 && on > 0 && on < SKITTLE
        }
        let out = THROW_SIDE * k.side * (queued ? 0.3 : 1)
        let onward = min(THROW_ON_MAX, THROW_ON + closing * THROW_ON_SHARE) * k.on * (queued ? 1.7 : luck())
        let up = THROW_UP * k.up * (queued ? 0.6 : luck())
        let v = V3(rx * out + fx * onward, up, rz * out + fz * onward)
        // Turning over about the line across the way it is thrown, and round by where the fist met it.
        let flat = jsHypot(v.x, v.z)
        let roll = THROW_ROLL * k.roll * luck() / flat
        let hitAt = max(-1, min(1, -side * 0.5)) + (luck() - 1)
        let w = V3(v.z * roll, (hitAt * THROW_TWIST - dir * 1.5) * k.roll.squareRoot(), -v.x * roll)
        tumble.launch(other, v, w, stun: PUNCH_STUN)
        // The fist jars on it, and comes home swinging.
        nod.v += 5
        sway.v -= dir * 7
        let reach = CAR_LEN / 2 + max(0, isWide ? wideFar : bestGap)
        let ax = fx * cos(aim) - fz * sin(aim)
        let az = fz * cos(aim) + fx * sin(aim)
        let punch = Punch(other: other, closing: closing, x: taxi.x + ax * reach, z: taxi.z + az * reach, nx: rx, nz: rz)
        for cb in onPunch { cb(punch) }
        return punch
    }

    func reset() {
        for s in [sway, nod, push] { s.reset() }
        forces.reset()
        tumble.reset()
        since = .infinity
        aim = 0
        aimed = 0
    }
}

// --- Where a thrown car can go, and what it comes down on (main.js) ---

private let KERB_TOP = 0.35
/// Over the river and off its bridges, where a thrown car comes back off the railing.
func overRiver(_ x: Double, _ z: Double) -> Bool {
    guard let banks = riverBanks(), z >= banks.z0, z <= banks.z1 else { return false }
    return !River.bridgeLines().contains { i in River.bridgeSpan(i).map { abs(x - $0.cx) < $0.outer } ?? false }
}
/// Not in a shop front, or the river.
func tossRoom(_ x: Double, _ z: Double) -> Bool { Sightline.heightAt(x, z) < 0.8 && !overRiver(x, z) }
/// The pavement or the road: a bench or a bin under it is not somewhere to stand.
func tossGround(_ x: Double, _ z: Double) -> Double {
    (Sightline.heightAt(x, z) > 0.2 ? KERB_TOP : 0) + deckHeightAt(x, z).y
}
