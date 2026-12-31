import Foundation
import simd

// game/tumble.js: cars thrown through the air. A small rigid body for each one the boxing glove
// punches (StreetParts.swift): a box with a mass and a spin that is thrown, comes down on whichever
// corner is lowest, bounces, skids, comes back off a wall and bowls over the cars it lands on. Then
// one left on its back hops upright.
//
// The lane model never hears about any of it: the car stays stunned at its own place on its lane, the
// body's place is its `knock` offset, and how it lies is `car.toss`, drawn only.

private let G = 30.0                 // u/s², toy gravity: a real 9.8 at this scale hangs
private let AIR_DRAG = 2.4           // 1/s on the flat, so a throw lands near instead of a block away
private let SPIN_DRAG = 0.35         // 1/s
private let BOUNCE = 0.34
private let BOUNCE_MIN = 2.2         // u/s under which a corner just stays down
private let GRIP = 0.5               // friction, bodywork on road
private let STEP = 1.0 / 240
private let WALL_BOUNCE = 0.45
private let REACH = 1.3              // from the middle to where a wall is felt
private let BOWL = 2.35              // between two middles, near enough to hit
private let BOWL_MIN = 4.0           // u/s closing, under which it is only a nudge
private let BOWL_BOUNCE = 0.4
private let FAN = 8.5                // u/s sideways it gets as well, which clears it out of a lane
private let MAX_CHAIN = 2            // a car hit by a car hit by the punched car, and no further
private let STILL = 0.22             // s nearly still before it counts as down
private let LONGEST = 3.0            // s, whatever it is doing
private let HOP_T = 0.5              // s, back onto its wheels
private let HOP_UP = 1.7
private let CLEAR = 4.2              // units off the taxi before a car that has come down can be hit again
private let CLEAR_MAX = 1.5          // s, for a taxi that has stopped beside it
private let SQUARE = 0.6             // rad off its lane it may be left at

private let UP = V3(0, 1, 0)
private func wrap(_ a: Double) -> Double { atan2(sin(a), cos(a)) }

/// Half length, height and width (the sim's, not CAR_SCALE's: game/tumble.js), and how much heavier than a car.
private struct Shape {
    let l: Double, h: Double, w: Double, mass: Double
    static let car = Shape(l: CAR_LEN / 2, h: 0.72, w: CAR_W / 2, mass: 1)
    static let truck = Shape(l: TRUCK_LEN / 2, h: 1.35, w: TRUCK_W / 2, mass: 2.4)
}

/// Where a wall was met, or two cars.
struct TumbleHit { var x: Double, z: Double, nx = 0.0, nz = 0.0 }

final class Tumble {
    enum Phase { case loose, hop, home }
    final class Body {
        let car: Car
        fileprivate let shape: Shape
        var p: V3, q: Q4, v = V3(0, 0, 0), w = V3(0, 0, 0)
        fileprivate let inv: V3
        var phase = Phase.loose
        var t = 0.0, still = 0.0, thud = 0.0, scrape = 0.0, chain: Int, peak = 0.0
        fileprivate var floor = 0.0, lane = 0.0, high = 0.0, y0 = 0.0, lift = 0.0
        fileprivate var from = identityQ, to = identityQ
        fileprivate var met = Set<ObjectIdentifier>()
        fileprivate var gone = false
        fileprivate init(_ car: Car, _ shape: Shape, p: V3, chain: Int) {
            self.car = car; self.shape = shape; self.p = p; self.chain = chain
            q = quatYXZ(0, car.yaw, 0)
            let (l, h, half, mass) = (shape.l, shape.h, shape.w, shape.mass)
            inv = V3(3 / (mass * (h * h + half * half)), 3 / (mass * (l * l + half * half)), 3 / (mass * (l * l + h * h)))
        }
    }

    private let cars: () -> [Car]
    private let taxi: Car
    private let ground: (Double, Double) -> Double
    private let room: (Double, Double) -> Bool
    private(set) var bodies: [Body] = []
    /// `listen('land' | 'scrape' | 'wall' | 'bowl', ...)`.
    var onLand: [(Car, Double) -> Void] = []
    var onScrape: [(Car, V3) -> Void] = []
    var onWall: [(Car, Double, TumbleHit) -> Void] = []
    var onBowl: [(Car, Double, TumbleHit) -> Void] = []

    /// - cars: the sim's live car list. taxi: never bowled over. ground: the height of whatever a car
    ///   would land on. room: false where there is a wall, or a river.
    init(cars: @escaping () -> [Car], taxi: Car, ground: @escaping (Double, Double) -> Double = { _, _ in 0 },
         room: @escaping (Double, Double) -> Bool = { _, _ in true }) {
        self.cars = cars; self.taxi = taxi; self.ground = ground; self.room = room
    }
    private func bodyOf(_ car: Car) -> Body? { bodies.first { $0.car === car && $0.phase != .home } }

    /// The world inverse inertia of `b` on `v`.
    private func spinFrom(_ b: Body, _ v: V3) -> V3 {
        let inverse = Q4(-b.q.x, -b.q.y, -b.q.z, b.q.w)
        return applyQuaternion(applyQuaternion(v, inverse) * b.inv, b.q)
    }
    /// A push of `impulse` at `at` from the middle.
    private func push(_ b: Body, _ at: V3, _ impulse: V3) {
        b.v += impulse * (1 / b.shape.mass)
        b.w += spinFrom(b, v3Cross(at, impulse))
    }

    /// Throw `car` at `v` u/s, turning at `w` rad/s about the world axes, and hold it for `stun`
    /// seconds. A car already in the air is hit again where it is.
    @discardableResult func launch(_ car: Car, _ v: V3, _ w: V3, stun: Double = 2, chain: Int = 0) -> Body {
        let b: Body
        if let had = bodyOf(car) { b = had } else {
            bodies.removeAll { $0.car === car }
            let shape = car.isTruck ? Shape.truck : Shape.car
            b = Body(car, shape, p: V3(car.x, ground(car.x, car.z) + shape.h, car.z), chain: chain)
            bodies.append(b)
        }
        b.phase = .loose
        b.t = 0
        b.still = 0
        b.chain = min(b.chain, chain)
        b.v = v
        b.w = w
        knockCar(car, 0, 0, 0, stun)
        car.v = 0
        car.gloved = true
        return b
    }

    private func corners(_ b: Body, _ dt: Double) -> Int {
        let (l, h, w) = (b.shape.l, b.shape.h, b.shape.w)
        var touching = 0
        for k in 0..<8 {
            let r = applyQuaternion(V3(k & 1 != 0 ? l : -l, k & 2 != 0 ? h : -h, k & 4 != 0 ? w : -w), b.q)
            let under = b.floor - (b.p.y + r.y)
            if under < 0 { continue }
            touching += 1
            let u = v3Cross(b.w, r) + b.v
            // Out of the road a little at a time: all at once is a kick of its own.
            b.p.y += under * 0.25
            if u.y >= 0 { continue }
            let hit = -u.y
            if hit > 3.5 && b.thud <= 0 { b.thud = 0.16; for cb in onLand { cb(b.car, hit) } }
            // How hard this corner is to turn aside, up and along.
            let give = 1 / b.shape.mass + v3Cross(spinFrom(b, v3Cross(r, UP)), r).y
            let n = (hit * (1 + (hit > BOUNCE_MIN ? BOUNCE : 0))) / give
            let slide = hypot(u.x, u.z)
            let rub = slide > 1e-4 ? min(GRIP * n, slide / give) / slide : 0
            push(b, r, V3(-u.x * rub, n, -u.z * rub))
        }
        if touching > 0 {
            // What is left of a roll or a skid once it is on the ground.
            b.w *= exp(-dt * 1.6)
            let skid = hypot(b.v.x, b.v.z)
            if skid > 3 && b.scrape <= 0 { b.scrape = 0.05; for cb in onScrape { cb(b.car, b.v) } }
        } else {
            let slow = exp(-dt * AIR_DRAG)
            b.v.x *= slow
            b.v.z *= slow
        }
        return touching
    }

    /// Back off a wall. The two axes are tried apart, since the city's walls all run along one.
    private func walls(_ b: Body) {
        if !room(b.p.x, b.p.z) { return }
        for axis in [0, 2] {
            let way = jsSign(b.v[axis])
            if way == 0 { continue }
            let x = b.p.x + (axis == 0 ? way * REACH : 0)
            let z = b.p.z + (axis == 2 ? way * REACH : 0)
            if room(x, z) { continue }
            let hit = abs(b.v[axis])
            b.v[axis] *= -WALL_BOUNCE
            // Its top keeps going when its middle stops, so it rolls back off what it hit.
            b.w[axis == 0 ? 2 : 0] *= -0.6
            b.w.y += (axis == 0 ? 1 : -1) * way * hit * 0.12
            if hit > 3 { for cb in onWall { cb(b.car, hit, TumbleHit(x: x, z: z)) } }
        }
    }

    /// Into another car: it takes most of the speed and goes flying too, for a couple of links.
    private func bowl(_ b: Body) {
        for other in cars() {
            if other === b.car || other === taxi || other.crashed || other.staged || b.met.contains(ObjectIdentifier(other)) { continue }
            let dx = other.x - b.p.x
            let dz = other.z - b.p.z
            let d = hypot(dx, dz)
            if d > BOWL || d < 1e-3 || b.p.y - b.shape.h - b.floor > 1.4 { continue }
            let nx = dx / d
            let nz = dz / d
            let theirs: Double
            if let them = bodyOf(other) { theirs = them.v.x * nx + them.v.z * nz }
            else { theirs = other.v * (cos(other.yaw) * nx - sin(other.yaw) * nz) }
            let closing = b.v.x * nx + b.v.z * nz - theirs
            if closing < BOWL_MIN { continue }
            let heavy = other.isTruck ? Shape.truck.mass : 1
            let blow = (1 + BOWL_BOUNCE) * closing / (1 / b.shape.mass + 1 / heavy)
            let share = blow / heavy
            b.v.x -= nx * blow / b.shape.mass
            b.v.z -= nz * blow / b.shape.mass
            b.met.insert(ObjectIdentifier(other))
            if b.chain >= MAX_CHAIN { knockCar(other, nx * share, nz * share, 1.5, 1); continue }
            let up = min(8, 2 + share * 0.45) / heavy
            let roll = min(5, share * 0.5) / heavy
            // Out to whichever side it was caught on, so a row of them fans out instead of stacking up.
            let caught = jsSign(-nz * b.v.x + nx * b.v.z)
            let off = caught != 0 ? caught : 1
            let wide = max(FAN, share * 0.6) / heavy
            let round = nx * sin(other.yaw) + nz * cos(other.yaw)
            let o = launch(other, V3(nx * share - nz * off * wide, up, nz * share + nx * off * wide),
                           V3(nz * roll, jsSign(round != 0 ? round : 1) * 1.6 / heavy, -nx * roll),
                           stun: 1.6, chain: b.chain + 1)
            o.met.insert(ObjectIdentifier(b.car))
            for cb in onBowl { cb(other, share, TumbleHit(x: b.p.x + nx * d / 2, z: b.p.z + nz * d / 2, nx: nx, nz: nz)) }
        }
    }

    private func upright(_ b: Body) -> Double { applyQuaternion(UP, b.q).y }
    private func headingOf(_ q: Q4) -> Double { let f = applyQuaternion(V3(1, 0, 0), q); return atan2(-f.z, f.x) }

    private func loose(_ b: Body, _ dt: Double) {
        let n = max(1, Int((dt / STEP).rounded(.up)))
        let h = dt / Double(n)
        var touching = 0
        for _ in 0..<n {
            b.v.y -= G * h
            b.p += b.v * h
            let spin = v3Length(b.w)
            if spin > 1e-5 { b.q = quatNormalize(multiplyQuaternions(axisAngle(b.w / spin, spin * h), b.q)) }
            b.w *= exp(-h * SPIN_DRAG)
            touching = corners(b, h)
        }
        walls(b)
        bowl(b)
        b.peak = max(b.peak, b.p.y - b.shape.h - b.floor)
        b.still = touching > 0 && simd_length_squared(b.v) < 1.4 && simd_length_squared(b.w) < 1.6 ? b.still + dt : 0
        if b.still < STILL && b.t < LONGEST { return }
        // Down. On its wheels and near enough straight it can drive from here; else it hops round.
        b.from = b.q
        let off = wrap(headingOf(b.q) - b.lane)
        let level = upright(b) > 0.9
        b.to = quatYXZ(0, b.lane + (level && abs(off) < SQUARE ? off : max(-0.35, min(0.35, off))), 0)
        b.lift = level && abs(off) < SQUARE ? 0 : HOP_UP * (b.car.isTruck ? 0.6 : 1)
        b.y0 = b.p.y
        b.phase = .hop
        b.t = 0
    }

    private func hop(_ b: Body, _ dt: Double) {
        let k = min(1, b.t / (b.lift != 0 ? HOP_T : 0.15))
        let e = k * k * (3 - 2 * k)
        b.q = quatSlerp(b.from, b.to, e)
        b.p.y = b.y0 + (b.floor + b.shape.h - b.y0) * e + b.lift * 4 * k * (1 - k)
        if k < 1 { return }
        if b.lift != 0 { for cb in onLand { cb(b.car, 3.6) } }
        b.phase = .home
        b.t = 0
        b.high = b.floor
        b.car.stun = max(b.car.stun, 0.35)
    }

    func update(_ dt: Double) {
        if !(dt > 0) { return }
        // By index: a car bowled over joins the list as it is walked, and moves from the next frame.
        let count = bodies.count
        for i in 0..<count {
            let b = bodies[i]
            let car = b.car
            guard !car.crashed, !car.staged, let knock = car.knock else {
                car.toss = nil
                car.gloved = false
                b.gone = true
                continue
            }
            b.t += dt
            b.thud -= dt
            b.scrape -= dt
            let base = ground(car.x, car.z)
            if b.phase == .home {
                // Down with the taxi still on top of it: that was the punch's doing, and not a crash.
                if car.gloved && (b.t > CLEAR_MAX || hypot(car.x - taxi.x, car.z - taxi.z) > CLEAR) { car.gloved = false }
                // Driving back to its lane, off the pavement it came down on.
                b.high += (base - b.high) * (1 - exp(-dt * 14))
                car.toss = b.high > 0.01 ? Toss(y: b.high) : nil
                continue
            }
            // `Collisions` may have nudged it since, and that nudge is in the car's place already.
            let x0 = car.x - knock.x
            let z0 = car.z - knock.z
            b.p.x = car.x
            b.p.z = car.z
            b.lane = car.yaw - knock.yaw
            b.floor = base
            if b.phase == .loose { loose(b, dt) }
            else { hop(b, dt) }
            var k = car.knock!
            k.x = b.p.x - x0
            k.z = b.p.z - z0
            // Its heading for the hit test, unless it is stood on its nose and has none.
            let f = applyQuaternion(V3(1, 0, 0), b.q)
            if hypot(f.x, f.z) > 0.35 { k.yaw = wrap(headingOf(b.q) - b.lane) }
            k.vx = 0
            k.vz = 0
            k.spin = 0
            k.t = 0
            car.knock = k
            car.v = 0
            if b.phase != .home { car.stun = max(car.stun, 0.3) }
            // The mesh hangs off the road under the car's middle, the body off the middle itself.
            let r = applyQuaternion(V3(0, -b.shape.h, 0), b.q)
            car.toss = Toss(x: r.x, y: b.p.y + r.y, z: r.z, q: b.q)
        }
        bodies.removeAll { $0.gone }
    }

    /// Is this car off its wheels, or on its way back to them?
    func isLoose(_ car: Car) -> Bool { bodyOf(car) != nil }
    func reset() {
        for b in bodies { b.car.toss = nil; b.car.gloved = false }
        bodies = []
    }
}
