import Foundation
import simd

// game/ejection.js: the driver through the windscreen. A planned throw (up to four arcs: the
// flight and its bounces, then a slide to rest), cut short by whatever the street has in the way,
// posed as a closed form of the time since the hit so the replay can `seek` it.
//
// Nodes: `ejection` (root: position, uniform scale, yaw) > `ejection-pivot` (the tumble, about
// the body's middle) > `ejection-holder` (y = -CENTRE) > the person's group. The limbs are
// geometry/person.js's `tumble(t, limp)`, reproduced in `limbs` for whoever owns the figure.

let EJECT_CLOSING = 18.0
private let EJ_SCALE = 0.8
private let EJ_CENTRE = 1.7
let EJECT_START_FWD = CAR_LEN / 2 * TAXI_SCALE * 0.45
private let START_Y = 2.1
private let HARDEST = 34.0
private let UP_MIN = 5.5
private let UP_MAX = 14.0
private let SPIN_MIN = 10.0
private let SPIN_MAX = 20.0
private let REACH_MIN = 9.0
private let REACH_MAX = 18.0
private let EJ_SIDE = 1.1
private let EJ_GRAVITY = 30.0
private let EJ_CONTACT = 0.55
private let EJ_LIE = 0.3
private let BOUNCE_KEEP = 0.35
private let EJ_SKID_KEEP = 0.6
private let EJ_SPIN_KEEP = 0.5
private let MIN_BOUNCE = 2.5
private let MAX_BOUNCES = 3
private let EJ_TWIST = 1.4
private let SLIDE_DRAG = 5.0
private let EJ_CLEAR = 1.8
private let TRACK_STEP = 0.2
private let EJ_SETTLE = 0.3
let EJECT_FADE_IN = 0.25
let EJECT_EMERGE = 0.15
private let EMERGE_SCALE = 0.3
private let EJ_HALF_PI = Double.pi / 2
/// geometry/taxi.js TAXI_DRIVER_SEAT (SCREEN_HOLE_Z is -0.28).
private let TAXI_DRIVER_SEAT = (fwd: -0.35 * TAXI_SCALE, y: (1.45 + CHASSIS_LIFT) * TAXI_SCALE, side: -0.28 * TAXI_SCALE)

/// city/grid.js `blockBounds`.
private func ejectionBlockBounds(_ bi: Int, _ bj: Int) -> (x0: Double, z0: Double, x1: Double, z1: Double) {
    (lineX(bi) + halfRoadZ(bi), lineZ(bj) + halfRoadX(bj), lineX(bi + 1) - halfRoadZ(bi + 1), lineZ(bj + 1) - halfRoadX(bj + 1))
}

final class Ejection {
    struct Arc { var t0: Double, s0: Double, y0: Double, vy: Double, vh: Double, theta0: Double, spin: Double, dur: Double }
    struct Plan { var arcs: [Arc]; var t: Double, s: Double, vh: Double, theta: Double, reach: Double }
    struct Flight {
        var x: Double, z: Double, fx: Double, fz: Double, rx: Double, rz: Double
        var lateral: Double, face: Double, twist: Double
        var arcs: [Arc]
        var air: Double
        var slide: (s0: Double, vh: Double, theta0: Double, rest: Double)
        var scale: Double
        var seat: CV3
    }
    /// The figure's joints, the Euler (XYZ) of each: legL/legR/armL/armR at the hip and shoulder,
    /// shinL/shinR/foreL/foreR at the knee and elbow. They start at `createPerson`'s own pose, which
    /// is `rest()` then `wave(0)` (person.js L740): everything zero but the right arm, raised at
    /// z 1.95 with its forearm at x -0.15 and z 0.25. That is what the figure wears until the first
    /// throw, and `tumble` writes every joint from then on (its `bend` zeroes the forearms' z), so the
    /// web's figure keeps its last tumble after `clear()` hides it, and so does this.
    struct Limbs {
        var legL = CV3(), legR = CV3(), armL = CV3(), armR = CV3(0, 0, 1.95)
        var shinL = CV3(), shinR = CV3(), foreL = CV3(-0.15, 0, 0), foreR = CV3(0, 0, 0.25)
    }
    let root = CrNode("ejection")
    let pivot = CrNode("ejection-pivot")
    let holder = CrNode("ejection-holder")
    private(set) var limbs = Limbs()
    /// A block person poses its own joints (CrashWire.swift): `person.tumble(t, limp)`.
    var onTumble: ((Double, Double) -> Void)?
    private let roadY: Double
    private let onLand: ((Double, Double, Double) -> Void)?
    private(set) var flight: Flight? = nil
    private var age = 0.0
    private var landed = 0

    /// main.js L3043: `roadY: ROAD_Y`, and `onLand(x, z, hard)` is a dust burst
    /// (`4 + round(hard * 6)` puffs, size `0.35 + hard * 0.3`, wreckSmoke, linger 0.6) and
    /// `sfx.play('land', {gain: 0.25 + hard * 0.45})`.
    init(roadY: Double = 0, onLand: ((Double, Double, Double) -> Void)? = nil) {
        self.roadY = roadY
        self.onLand = onLand
        root.scale = CV3(repeating: EJ_SCALE)
        holder.position.y = -EJ_CENTRE
        pivot.add(holder)
        root.add(pivot)
        root.visible = false
        // `fade()` and the AO-layer switch only run under ?eject=classic: dead on the default path.
    }

    func fire(x: Double, z: Double, yaw: Double, closing: Double, side: Double = 1) {
        let fx = cos(yaw)
        let fz = -sin(yaw)
        let rx = -fz
        let rz = fx
        let thrown = throwFor(closing)
        let fwd = thrown.fwd, up = thrown.up, spin = thrown.spin, k = thrown.k
        let x0 = x + fx * EJECT_START_FWD
        let z0 = z + fz * EJECT_START_FWD
        let lateral = -side * EJ_SIDE / fwd
        let seatBack = EJECT_START_FWD - TAXI_DRIVER_SEAT.fwd
        let seat = CV3(-fx * seatBack + rx * TAXI_DRIVER_SEAT.side, TAXI_DRIVER_SEAT.y - START_Y, -fz * seatBack + rz * TAXI_DRIVER_SEAT.side)
        let full = plan(fwd, up, spin)
        let room = roomAlong(x0, z0, fx, fz, rx, rz, lateral, full.reach)
        let scale = room < full.reach ? room / full.reach : 1
        let p = scale < 1 ? plan(fwd * scale, up, spin) : full
        let rest = EJ_HALF_PI + jsRound((p.theta - EJ_HALF_PI) / Double.pi) * Double.pi
        flight = Flight(x: x0, z: z0, fx: fx, fz: fz, rx: rx, rz: rz, lateral: lateral, face: atan2(fx, fz),
                        // The yaw grows with the hit too, a little: a hard throw comes out twisting as well.
                        twist: -side * EJ_TWIST * (1 + k),
                        arcs: p.arcs, air: p.t, slide: (p.s, p.vh, p.theta, rest), scale: scale, seat: seat)
        age = 0
        landed = 0
        root.visible = true
        pose(0)
    }
    private func throwFor(_ closing: Double) -> (fwd: Double, up: Double, spin: Double, k: Double) {
        // ?ejectthrow=classic is not ported.
        let k = min(1, max(0, (closing - EJECT_CLOSING) / (HARDEST - EJECT_CLOSING)))
        let up = UP_MIN + (UP_MAX - UP_MIN) * k
        let spin = SPIN_MIN + (SPIN_MAX - SPIN_MIN) * k
        let reach = REACH_MIN + (REACH_MAX - REACH_MIN) * k
        return (reach / plan(1, up, spin).reach, up, spin, k)
    }
    private func plan(_ fwd: Double, _ up: Double, _ spin0: Double) -> Plan {
        var arcs: [Arc] = []
        var t = 0.0, s = 0.0, y = START_Y, vy = up, vh = fwd, theta = 0.0, spin = spin0
        for _ in 0...MAX_BOUNCES {
            let dur = (vy + (vy * vy + 2 * EJ_GRAVITY * (y - EJ_CONTACT)).squareRoot()) / EJ_GRAVITY
            arcs.append(Arc(t0: t, s0: s, y0: y, vy: vy, vh: vh, theta0: theta, spin: spin, dur: dur))
            t += dur
            s += vh * dur
            theta += spin * dur
            vy = (EJ_GRAVITY * dur - vy) * BOUNCE_KEEP
            vh *= EJ_SKID_KEEP
            spin *= EJ_SPIN_KEEP
            y = EJ_CONTACT
            if vy < MIN_BOUNCE { break }
        }
        return Plan(arcs: arcs, t: t, s: s, vh: vh, theta: theta, reach: s + vh / SLIDE_DRAG)
    }
    /// How far down the throw's line the street is clear: short of the first block, the map's
    /// edge or the river (off a bridge), by CLEAR.
    private func roomAlong(_ x0: Double, _ z0: Double, _ fx: Double, _ fz: Double, _ rx: Double, _ rz: Double, _ lateral: Double, _ reach: Double) -> Double {
        var blocks: [(x0: Double, z0: Double, x1: Double, z1: Double)] = []
        for bi in 0..<GRID_I { for bj in 0..<GRID_J { blocks.append(ejectionBlockBounds(bi, bj)) } }
        let edgeX = HALF_SPAN_X + HALF_ARTERIAL
        let edgeZ = HALF_SPAN_Z + HALF_ARTERIAL
        let banks = riverBanks()
        func overWater(_ px: Double, _ pz: Double) -> Bool {
            guard let banks, let row = riverRow(), !(pz <= banks.z0 || pz >= banks.z1) else { return false }
            let i = Int(jsRound((px + HALF_SPAN_X) / PITCH))
            return isSegmentClosed(i, row, DIR.PZ) || abs(px - lineX(i)) > HALF_ARTERIAL
        }
        func blocked(_ px: Double, _ pz: Double) -> Bool {
            abs(px) > edgeX || abs(pz) > edgeZ || blocks.contains { px > $0.x0 && px < $0.x1 && pz > $0.z0 && pz < $0.z1 } || overWater(px, pz)
        }
        var s = 0.0
        while s <= reach + EJ_CLEAR {
            let side = s * lateral
            if blocked(x0 + fx * s + rx * side, z0 + fz * s + rz * side) { return max(0, s - EJ_CLEAR) }
            s += TRACK_STEP
        }
        return reach
    }
    private func pose(_ at: Double) {
        guard let f = flight else { return }
        var s: Double, y: Double, theta: Double
        var limp = 0.0
        var arc: Arc? = nil
        for a in f.arcs where at >= a.t0 { arc = a }
        if at < f.air {
            let arc = arc!
            let u = at - arc.t0
            s = arc.s0 + arc.vh * u
            y = arc.y0 + arc.vy * u - 0.5 * EJ_GRAVITY * u * u
            theta = arc.theta0 + arc.spin * u
        } else {
            let u = at - f.air
            let k = min(1, u / EJ_SETTLE)
            let ease = 1 - pow(1 - k, 3)
            s = f.slide.s0 + f.slide.vh / SLIDE_DRAG * (1 - exp(-SLIDE_DRAG * u))
            y = EJ_CONTACT + (EJ_LIE - EJ_CONTACT) * ease
            theta = f.slide.theta0 + (f.slide.rest - f.slide.theta0) * ease
            limp = ease
        }
        let side = s * f.lateral
        let out = 1 - pow(1 - min(1, max(0, at / EJECT_EMERGE)), 3)
        let back = 1 - out
        root.position = CV3(f.x + f.fx * s + f.rx * side + f.seat.x * back,
                            roadY + y + f.seat.y * back,
                            f.z + f.fz * s + f.rz * side + f.seat.z * back)
        root.scale = CV3(repeating: EJ_SCALE * (EMERGE_SCALE + (1 - EMERGE_SCALE) * out))
        root.setEuler(0, f.face + f.twist * min(at, f.air), 0)
        pivot.setEuler(theta, 0, 0)
        tumble(at, limp)
    }
    /// geometry/person.js `tumble(t, limp)`: arms windmilling and legs bicycling while airborne,
    /// eased into a sprawled starfish as `limp` goes 0 to 1. (It also zeroes the person group's
    /// own rotation and position and sets its scale to 1.)
    private func tumble(_ t: Double, _ limp: Double) {
        onTumble?(t, limp)
        let live = 1 - limp
        let mill = sin(t * 15)
        let pedal = sin(t * 17)
        let pump = cos(t * 17)
        limbs.legL = CV3(1.1 * pedal * live, 0, -0.35 - 0.25 * limp)
        limbs.legR = CV3(-1.1 * pedal * live, 0, 0.35 + 0.25 * limp)
        limbs.armL = CV3(2.6 * mill * live, 0, -0.5 - 2.3 * limp)
        limbs.armR = CV3(-2.6 * mill * live, 0, 0.5 + 2.3 * limp)
        // bend(kneeL, kneeR, elbowL, elbowR): `rotation.set(k, 0, 0)` on each.
        limbs.shinL = CV3((0.75 + 0.6 * pump) * live + 0.15 * limp, 0, 0)
        limbs.shinR = CV3((0.75 - 0.6 * pump) * live + 0.15 * limp, 0, 0)
        limbs.foreL = CV3(-0.6 * live, 0, 0)
        limbs.foreR = CV3(-0.6 * live, 0, 0)
    }
    func update(_ dt: Double) {
        guard let flight else { return }
        age += dt
        pose(age)
        let hits = flight.arcs.count
        while landed < hits && age >= flight.arcs[landed].t0 + flight.arcs[landed].dur {
            let a = flight.arcs[landed]
            landed += 1
            onLand?(root.position.x, root.position.z, min(1, abs(a.vy - EJ_GRAVITY * a.dur) / 12))
        }
    }
    func seek(_ at: Double? = nil) {
        if flight == nil { return }
        let when = at ?? age
        root.visible = when >= 0
        if when >= 0 { pose(when) }
    }
    func clear() {
        flight = nil
        age = 0
        landed = 0
        root.visible = false
    }
    func active() -> Bool { flight != nil }
    /// Where the figure comes to rest, for framing the end of the beat. Nil until `fire()`.
    func landing() -> XZ? {
        guard let flight else { return nil }
        let s = flight.slide.s0 + flight.slide.vh / SLIDE_DRAG
        let side = s * flight.lateral
        return XZ(x: flight.x + flight.fx * s + flight.rx * side, z: flight.z + flight.fz * s + flight.rz * side)
    }
    /// The share of a full-strength throw the street had room for (1 down an open road), so the
    /// windscreen's glass is cut short by the same wall the driver was.
    func throwScale() -> Double { flight?.scale ?? 1 }
    func airTime() -> Double { flight?.air ?? 0 }
}
