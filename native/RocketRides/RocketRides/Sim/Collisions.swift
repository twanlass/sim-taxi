import Foundation

// sim/collisions.js: the taxi against everything else, as circles. A hit with a health bar is a
// bump (damage, a knock, maybe a stall); without one, or at zero, it is the crash.

let TAXI_HP = 100.0
let BUMP_BASE = 10.0
let BUMP_PER_UNIT = 1.3
let BUMP_MIN = 12.0
let BUMP_MAX = 60.0
func bumpDamage(_ closing: Double) -> Double { jsRound(max(BUMP_MIN, min(BUMP_MAX, BUMP_BASE + closing * BUMP_PER_UNIT))) }
let GLANCE_MIN = 4.0
let SOFT_IMPACT = 6.0
func hitImpact(_ closing: Double, _ along: Double) -> Double { closing > 1e-6 ? along * along / closing : 0 }
func impactDamage(_ impact: Double) -> Double {
    jsRound(max(GLANCE_MIN, min(BUMP_MAX, BUMP_BASE * min(1, impact / SOFT_IMPACT) + impact * BUMP_PER_UNIT)))
}
let GLANCE_STALL = 8.0

// The ram bar (game/upgrades.js `armored`), here because Sim/ builds without Game/. Double the hit
// points, kept as half the damage of every hit, and a quarter for a graveyard wall. Not rounded, as there.
private let ARMOR = 0.5
private let WALL_ARMOR = 0.25
/// A robo-taxi costs the taxi next to nothing: ramming them is how a shift with them is won.
let ROBO_DAMAGE = 4.0
func armored(_ damage: Double, _ bar: Double) -> Double { bar != 0 ? damage * ARMOR : damage }
func wallArmored(_ damage: Double, _ bar: Double) -> Double { bar != 0 ? damage * WALL_ARMOR : damage }
let BUMP_KEEP = 0.45
let STRUCK_STUN = 1.4
let REAR_END = 0.7
let LAUNCH = 0.9
let SHOVE_BASE = 2.5
let SHOVE_PER_UNIT = 0.3
let STRUCK_SPIN_BASE = 1.6
let STRUCK_SPIN_PER_UNIT = 0.1
let TAXI_RECOIL = 0.25
let TAXI_SPIN = 0.9
let TRUCK_MASS = 2.5
let PUSH_V = 1.5
let LEAN_MIN = 0.3
// The ram bar's plow: a car met nose first is thrown sideways off the taxi's line (collisions.js `plow`).
private let PLOW_MIN = 4.0
private let PLOW_NOSE = 0.5
private let PLOW_KEEP = 0.8
private let PLOW_CLEAR = 0.7
private let PLOW_SIDE = 2.2
private let PLOW_SIDE_ACROSS = 3.2
private let PLOW_LEAST = 1.0
private let PLOW_STUN = 1.6
private let BAR_SHOVE = 1.6
// The monster wheels drive over a car met nose first (collisions.js `rolls`): no HP, but ROLL_KEEP of the
// speed, and under ROLL_MIN it is an ordinary hit.
let ROLL_MIN = 12.0
let ROLL_KEEP = 0.68
private let ROLL_NOSE = 0.6

func carCircles(_ car: Car) -> [XZ] {
    let off = circleOffsetOf(car)
    let fx = cos(car.yaw) * off
    let fz = -sin(car.yaw) * off
    var circles = [XZ(x: car.x + fx, z: car.z + fz), XZ(x: car.x - fx, z: car.z - fz)]
    if isLongBody(car) { circles.append(XZ(x: car.x, z: car.z)) }
    return circles
}
struct Penetration { var depth: Double, nx: Double, nz: Double, cx: Double, cz: Double }
func penetration(_ a: Car, _ b: Car) -> Penetration? {
    let reach = CIRCLE_R * 2
    var best: Penetration? = nil
    for p in carCircles(a) {
        for q in carCircles(b) {
            let dx = q.x - p.x
            let dz = q.z - p.z
            let d2 = dx * dx + dz * dz
            if d2 >= reach * reach { continue }
            let d = d2.squareRoot()
            let depth = reach - d
            if let best, depth <= best.depth { continue }
            let nx = d > 1e-6 ? dx / d : cos(a.yaw)
            let nz = d > 1e-6 ? dz / d : -sin(a.yaw)
            let reachIn = CIRCLE_R - depth / 2
            best = Penetration(depth: depth, nx: nx, nz: nz, cx: p.x + nx * reachIn, cz: p.z + nz * reachIn)
        }
    }
    return best
}
func touching(_ a: Car, _ b: Car, _ slack: Double = 0) -> Bool {
    let reach = CIRCLE_R * 2 + slack
    for p in carCircles(a) {
        for q in carCircles(b) {
            if (q.x - p.x) * (q.x - p.x) + (q.z - p.z) * (q.z - p.z) < reach * reach { return true }
        }
    }
    return false
}
struct Contact { var d: Double, nx: Double, nz: Double, cx: Double, cz: Double }
func contact(_ a: Car, _ b: Car) -> Contact? {
    var best: Contact? = nil
    for p in carCircles(a) {
        for q in carCircles(b) {
            let dx = q.x - p.x
            let dz = q.z - p.z
            let d = hypot(dx, dz)
            if let best, d >= best.d { continue }
            let nx = d > 1e-6 ? dx / d : cos(a.yaw)
            let nz = d > 1e-6 ? dz / d : -sin(a.yaw)
            best = Contact(d: d, nx: nx, nz: nz, cx: (p.x + q.x) / 2, cz: (p.z + q.z) / 2)
        }
    }
    return best
}
let REHIT = 0.35
let CRUSH_AFTER = CAR_LEN
var crushOn = true
let CRUSH_SPLASH = 3 * TAXI_TAILPIPE_BACK
var splashOn = true
func setCrush(_ name: String) { crushOn = name != "classic" }
func setCrushSplash(_ name: String) { splashOn = name != "classic" }
func crushing(_ taxi: Car) -> Bool {
    if !crushOn { return false }
    if onDriftLaunch(taxi) { return (hopProgress(taxi) ?? 0) > 0.5 }
    return taxi.slamAt != nil && taxi.travelled - taxi.slamAt! < CRUSH_AFTER
}
func crushable(_ car: Car) -> Bool { !car.staged && !car.isTaxi && !car.crashed }

struct ImpactEvent { var x: Double, z: Double, speed: Double, closing: Double; var taxi: Car, other: Car }
struct BumpEvent {
    var x: Double, z: Double, speed: Double, closing: Double, damage: Double; var hp: Double?
    var taxi: Car, other: Car; var nx: Double, nz: Double; var rearEnd: Bool, taxiStruck: Bool, stalled: Bool
}
struct CrushEvent {
    var x: Double, z: Double, speed: Double; var taxi: Car, other: Car; var airborne: Bool
    var splash: [(car: Car, dist: Double)]
}

struct RollEvent { var x: Double, z: Double, speed: Double; var taxi: Car, other: Car }

/// createCollisions(cars, taxi, options). `cars` is the traffic's live list.
final class Collisions {
    let traffic: Traffic
    let taxi: Car
    let lethalPolice: Bool, bumpStop: Bool, hitType: Bool
    private var listeners: [(ImpactEvent) -> Void] = []
    private var bumpListeners: [(BumpEvent) -> Void] = []
    private var crushListeners: [(CrushEvent) -> Void] = []
    private var rollListeners: [(RollEvent) -> Void] = []
    private var clock = 0.0
    private var lastTouch: [ObjectIdentifier: (car: Car, at: Double)] = [:]   // a Map keyed on the car: it holds the car
    private var stalledOn: Car? = nil
    /// Each car the ram bar has plowed: until when, and the line it is being cleared off.
    private struct Plowed { let car: Car; let until, x, z, nx, nz, far: Double }
    private var plowed: [ObjectIdentifier: Plowed] = [:]
    /// Where the ram bar can shove a car: not into a shop front, or the river.
    private let room: (Double, Double) -> Bool

    /// Who the taxi can hit. Fare Thieves' cabs settle hits on each other themselves (ThievesMatch.swift).
    private let against: (Car) -> Bool

    /// `taxi`: another player's cab, in Fare Thieves; the traffic's own otherwise.
    init(_ traffic: Traffic, taxi: Car? = nil, lethalPolice: Bool = false, bumpStop: Bool = false, hitType: Bool = false,
         room: @escaping (Double, Double) -> Bool = { _, _ in true }, against: @escaping (Car) -> Bool = { _ in true }) {
        self.traffic = traffic; self.taxi = taxi ?? traffic.taxi; self.room = room; self.against = against
        self.lethalPolice = lethalPolice; self.bumpStop = bumpStop; self.hitType = hitType
    }
    func onImpact(_ cb: @escaping (ImpactEvent) -> Void) { listeners.append(cb) }
    func onBump(_ cb: @escaping (BumpEvent) -> Void) { bumpListeners.append(cb) }
    func onCrush(_ cb: @escaping (CrushEvent) -> Void) { crushListeners.append(cb) }
    func onRoll(_ cb: @escaping (RollEvent) -> Void) { rollListeners.append(cb) }

    func update(_ dt: Double = 1.0 / 60) {
        clock += dt
        if taxi.crashed { return }
        for (id, p) in plowed {
            if p.until <= clock {
                plowed[id] = nil
            } else if p.car.knock != nil, (p.car.x - p.x) * p.nx + (p.car.z - p.z) * p.nz >= p.far {
                p.car.knock!.vx = 0
                p.car.knock!.vz = 0
            }
        }
        let armed = taxi.boost && !taxi.untouchable
        if !armed && taxi.staged { return }
        if onDriftLaunch(taxi) && airborneHeight(taxi) > DRIFT_LAUNCH_CLEAR { return }
        // On the ramp truck's ramp the taxi is off the road, and the lane going round is clear of them.
        if onRamp(taxi) { return }
        var stillOn = false
        for other in traffic.cars {
            if other === taxi { continue }
            if other.crashed || !against(other) { continue }
            let reach = (CAR_LEN + TRUCK_LEN) / 2 + CIRCLE_R
            if abs(other.x - taxi.x) > reach || abs(other.z - taxi.z) > reach { continue }
            guard let pen = penetration(taxi, other) else { continue }
            if other === stalledOn { stillOn = true }
            if crushing(taxi) && crushable(other) {
                crush(other, pen)
                continue
            }
            // A car the boxing glove has just punched (Game/StreetParts.swift) is on its way out of the
            // taxi's line: kept apart while it goes, but never charged, and never `lean`ed on.
            if other.gloved {
                shoveCar(other, pen.nx * pen.depth, pen.nz * pen.depth)
                continue
            }
            // And one the ram bar has just plowed, until it has had time to get clear.
            if plowed[ObjectIdentifier(other)] != nil {
                shoveCar(other, pen.nx * pen.depth, pen.nz * pen.depth)
                lastTouch[ObjectIdentifier(other)] = (other, clock)
                continue
            }
            // Before the boost is asked about: speed is what takes the monster wheels over a car, a drift kick's too.
            if rolls(other, pen) {
                let speed = taxi.v
                other.crashed = true
                other.v = 0
                taxi.v *= ROLL_KEEP
                for cb in rollListeners { cb(RollEvent(x: pen.cx, z: pen.cz, speed: speed, taxi: taxi, other: other)) }
                continue
            }
            if !armed {
                // Met while the new taxi was flashing: not a fresh hit on the frame that ends.
                if taxi.untouchable { lastTouch[ObjectIdentifier(other)] = (other, clock) }
                if !other.staged {
                    shoveCar(other, pen.nx * pen.depth, pen.nz * pen.depth)
                    lean(other, pen)
                }
                continue
            }
            let touched = lastTouch[ObjectIdentifier(other)]?.at
            lastTouch[ObjectIdentifier(other)] = (other, clock)
            let fresh = (touched == nil || clock - touched! > REHIT) && other !== stalledOn
            if !fresh && taxi.hp != nil {
                shoveCar(other, pen.nx * pen.depth, pen.nz * pen.depth)
                lean(other, pen)
                continue
            }
            if charge(other, pen) { return }
        }
        if !stillOn && !taxi.stalled { stalledOn = nil }
    }
    private func charge(_ other: Car, _ pen: Penetration) -> Bool {
        let px = (taxi.x + other.x) / 2
        let pz = (taxi.z + other.z) / 2
        let speed = taxi.v
        let rvx = cos(taxi.yaw) * taxi.v - cos(other.yaw) * other.v
        let rvz = -sin(taxi.yaw) * taxi.v + sin(other.yaw) * other.v
        let closing = hypot(rvx, rvz)
        let impact = hitType ? hitImpact(closing, abs(rvx * pen.nx + rvz * pen.nz)) : closing
        if let hp = taxi.hp {
            // No car costs the monster wheels anything, met at any angle or speed. A truck does.
            let damage = taxi.monster && !other.isTruck ? 0 : lethalPolice && other.police ? hp : armored(min(other.robo ? ROBO_DAMAGE : .infinity, hitType ? impactDamage(impact) : bumpDamage(closing)), taxi.armor)
            taxi.hp = max(0, hp - damage)
            if taxi.hp! > 0 {
                bump(other, closing, damage, pen.cx, pen.cz, pen, impact)
                return false
            }
        }
        taxi.crashed = true
        taxi.boost = false
        taxi.v = 0
        other.crashed = true
        other.v = 0
        let event = ImpactEvent(x: px, z: pz, speed: speed, closing: closing, taxi: taxi, other: other)
        for cb in listeners { cb(event) }
        return true
    }
    @discardableResult func strike(_ other: Car) -> Bool {
        if taxi.crashed || other.crashed || taxi.untouchable { return false }
        lastTouch[ObjectIdentifier(other)] = (other, clock)
        let c = contact(taxi, other)!
        let pen = penetration(taxi, other) ?? Penetration(depth: 0, nx: c.nx, nz: c.nz, cx: c.cx, cz: c.cz)
        return charge(other, pen)
    }
    private func lean(_ other: Car, _ pen: Penetration) {
        let along = cos(other.yaw) * pen.nx - sin(other.yaw) * pen.nz
        let into = cos(taxi.yaw) * pen.nx - sin(taxi.yaw) * pen.nz
        if into < LEAN_MIN { return }
        taxi.v = min(taxi.v, (max(0, along * other.v) + PUSH_V) / into)
    }
    /// Whether the taxi goes up and over `other` rather than into it.
    private func rolls(_ other: Car, _ pen: Penetration) -> Bool {
        if !taxi.monster || taxi.untouchable || other.isTruck || other.spooked || !crushable(other) { return false }
        // Drifting, it is going sideways as well, and a car it slides into goes under too.
        let slip = taxi.freeSlip, speed = hypot(taxi.v, slip)
        if taxi.v < 0 || speed < ROLL_MIN { return false }
        let nose = cos(taxi.yaw) * pen.nx - sin(taxi.yaw) * pen.nz
        let side = -sin(taxi.yaw) * pen.nx - cos(taxi.yaw) * pen.nz
        return max(nose, (nose * taxi.v + side * slip) / speed) > ROLL_NOSE
    }
    private func crush(_ other: Car, _ pen: Penetration) {
        let speed = taxi.v
        other.crashed = true
        other.v = 0
        let airborne = onDriftLaunch(taxi)
        var splash: [(car: Car, dist: Double)] = []
        if splashOn {
            for car in traffic.cars {
                if car === other || !crushable(car) { continue }
                let dist = hypot(car.x - other.x, car.z - other.z)
                if dist > CRUSH_SPLASH { continue }
                splash.append((car, dist))
            }
            splash = splash.enumerated().sorted { a, b in
                a.element.dist != b.element.dist ? a.element.dist < b.element.dist : a.offset < b.offset
            }.map { $0.element }
            for s in splash {
                s.car.crashed = true
                s.car.v = 0
            }
        }
        let event = CrushEvent(x: pen.cx, z: pen.cz, speed: speed, taxi: taxi, other: other, airborne: airborne, splash: splash)
        for cb in crushListeners { cb(event) }
    }
    /// Throw `other` sideways out of the taxi's line, to whichever side it is on or going. False if there is no room.
    private func plow(_ other: Car, _ closing: Double) -> Bool {
        let fx = cos(taxi.yaw)
        let fz = -sin(taxi.yaw)
        let side = (other.x - taxi.x) * -fz + (other.z - taxi.z) * fx
        let on = cos(other.yaw) * fx - sin(other.yaw) * fz
        let over = cos(other.yaw) * -fz - sin(other.yaw) * fx
        var dir = abs(side) > 0.6 ? jsSign(side) : abs(other.v * over) > 2 ? jsSign(other.v * over) : 1
        let lined = abs(on) > REAR_END
        let want = lined ? PLOW_SIDE : PLOW_SIDE_ACROSS
        func goes(_ d: Double) -> Double { max(PLOW_LEAST, want - side * d) }
        func open(_ d: Double) -> Bool { room(other.x - fz * d * (goes(d) + 0.9), other.z + fx * d * (goes(d) + 0.9)) }
        if !open(dir) { dir = -dir }
        if !open(dir) { return false }
        let v = goes(dir) * KNOCK_TRAVEL * min(1, closing / 8)
        if on < REAR_END { other.v = 0 }
        let spin = dir * (STRUCK_SPIN_BASE + closing * STRUCK_SPIN_PER_UNIT) * (lined ? 0.4 : 1)
        knockCar(other, -fz * dir * v, fx * dir * v, spin, PLOW_STUN, maxV: v)
        plowed[ObjectIdentifier(other)] = Plowed(car: other, until: clock + PLOW_CLEAR, x: taxi.x, z: taxi.z,
                                                  nx: -fz * dir, nz: fx * dir, far: want)
        return true
    }
    private func bump(_ other: Car, _ closing: Double, _ damage: Double, _ px: Double, _ pz: Double, _ pen: Penetration, _ impact: Double) {
        let (nx, nz) = (pen.nx, pen.nz)
        let taxiIn = (cos(taxi.yaw) * nx - sin(taxi.yaw) * nz) * taxi.v
        let otherIn = -(cos(other.yaw) * nx - sin(other.yaw) * nz) * other.v
        let taxiStruck = taxiIn >= otherIn
        shoveCar(other, nx * pen.depth, nz * pen.depth)
        let fx = cos(taxi.yaw)
        let fz = -sin(taxi.yaw)
        let sg = jsSign(fx * (other.z - taxi.z) - fz * (other.x - taxi.x))
        let side = sg != 0 ? sg : 1
        let speed = taxi.v
        let ofx = cos(other.yaw)
        let ofz = -sin(other.yaw)
        let rearEnd = fx * ofx + fz * ofz > REAR_END && (other.x - taxi.x) * ofx + (other.z - taxi.z) * ofz > 0
        let square = max(0, nx * ofx + nz * ofz)
        let mass = other.isTruck ? TRUCK_MASS : 1
        let bar = taxi.armor != 0
        let plows = bar && taxiStruck && !other.isTruck && closing >= PLOW_MIN && fx * nx + fz * nz > PLOW_NOSE
            && plow(other, closing)
        if rearEnd && !plows { other.v = max(other.v, speed * LAUNCH / mass) }
        let shove = (SHOVE_BASE + closing * SHOVE_PER_UNIT) * (bar ? BAR_SHOVE : 1)
        let lx = rearEnd ? nx - ofx * square : nx
        let lz = rearEnd ? nz - ofz * square : nz
        if !plows {
            let spin = side * (STRUCK_SPIN_BASE + closing * STRUCK_SPIN_PER_UNIT) * (rearEnd ? 0.4 : 1) / mass
            knockCar(other, lx * shove / mass, lz * shove / mass, spin, rearEnd ? 0 : STRUCK_STUN)
            let recoil = shove / (bar ? BAR_SHOVE : 1) * TAXI_RECOIL * mass
            knockCar(taxi, -nx * recoil, -nz * recoil, -side * TAXI_SPIN * mass)
        }
        let stalled = bumpStop && !plows && taxiStruck && !other.police && !(hitType && impact < GLANCE_STALL)
        if stalled {
            stalledOn = other
            taxi.v = 0
            taxi.stalled = true
            taxi.boost = false
        } else {
            taxi.v *= plows ? PLOW_KEEP : BUMP_KEEP / mass
        }
        let event = BumpEvent(x: px, z: pz, speed: speed, closing: closing, damage: damage, hp: taxi.hp, taxi: taxi, other: other,
                              nx: nx, nz: nz, rearEnd: rearEnd, taxiStruck: taxiStruck, stalled: stalled)
        for cb in bumpListeners { cb(event) }
    }
}
