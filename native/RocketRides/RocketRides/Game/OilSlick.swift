import Foundation
import simd

// game/oilslick.js: the oil slick (shop part `oil`). A cop close on the tail, and the license plate flips up,
// a nozzle comes out and pours one slick, the plate snaps shut, and it is used up (`onSpent`). Whatever drives onto the slick
// spins: the cop it was for, ordinary traffic, and the taxi, if it comes back round. A cop that spins is out of
// the chase for good (`onOut`), which is what makes this a different part from the roof goose.
// `OilSlick` is the logic, `OilPuddles` the drawing.

// --- The plate ---
private let FLIP = 0.16            // s up, and the nozzle out behind it
private let SHUT = 0.24            // s home
private let RELOAD = 1.5           // s before it tries again, after a pour that never landed
private let POUR_MAX = 0.9         // s, for a taxi too slow to lay a whole slick
private let FIRE_NEAR = 3.6        // units behind, middle to middle: any nearer and it is over the oil already
private let FIRE_FAR = 15.0
private let FIRE_CONE = 0.55       // rad either side of dead astern
private let FIRE_MIN_V = 4.0       // u/s: poured standing still it is a puddle under the taxi's own bumper
// --- The slick ---
private let SLICK_LEN = 5.0        // units along the road, before its round ends
private let SLICK_HALF = 1.45      // half its width
private let LAY = 0.4              // units between the points it is laid through
private let SLICK_LIFE = 22.0      // s
private let SLICK_FADE = 2.5       // s of that, drying up
private let MAX_SLICKS = 4
private let ARM = 2.6              // units off a new slick the taxi has to get before it can spin on it
// --- The spin ---
private let SLIDE = 1.25           // s
private let CARRY = 0.36           // of its speed times SLIDE: how far it slides
private let SLIDE_MAX = 8.5        // units
private let SPIN_MIN_V = 3.0       // u/s: a car creeping over it only gets its tires dirty
private let PAST_LINE = 1.6        // units past its stop line a car may come to rest
private let BUMPER = 2.9           // middle to middle, where a slide runs into the car ahead
private let COP_STUN = 3.4         // s sat there afterwards
private let CAR_STUN = 1.1
private let OWN_SPIN = 0.95       // s, and it keeps rolling the whole way round
private let TAXI_KEEP = 0.72       // of its speed

private func wrap(_ a: Double) -> Double { atan2(sin(a), cos(a)) }
private func smooth(_ u: Double) -> Double { u * u * (3 - 2 * u) }

final class OilSlick {
    /// One on the road. `points` are LAY apart; `length` is how much has been poured.
    final class Slick {
        fileprivate(set) var points: [XZ] = []
        fileprivate(set) var length = 0.0, age = 0.0
        let seed: Double
        fileprivate var met = Set<ObjectIdentifier>()
        fileprivate var armed = false
        init(seed: Double) { self.seed = seed }

        /// How far (x, z) is from the line it was poured along.
        fileprivate func off(_ x: Double, _ z: Double) -> Double {
            var best = Double.infinity
            for i in points.indices {
                let a = points[i], b = points[min(points.count - 1, i + 1)]
                let dx = b.x - a.x, dz = b.z - a.z
                let l = dx * dx + dz * dz
                let t = l > 0 ? max(0, min(1, ((x - a.x) * dx + (z - a.z) * dz) / l)) : 0
                best = min(best, jsHypot(x - a.x - dx * t, z - a.z - dz * t))
            }
            return best
        }
        /// Whether `car`, or either end of it, is on this.
        fileprivate func under(_ car: Car) -> Bool {
            let fx = cos(car.yaw) * CAR_LEN * 0.3
            let fz = -sin(car.yaw) * CAR_LEN * 0.3
            let reach = SLICK_HALF * 0.8
            return off(car.x + fx, car.z + fz) < reach || off(car.x - fx, car.z - fz) < reach
        }
    }
    private enum Kind { case flip, pour, shut }
    private final class Spin {
        let car: Car, cop: Bool, dir: Double, far: Double, way: XZ, side: Double, to: Double
        var t = 0.0, gone = 0.0, yaw = 0.0, over = 0.0, held = false
        init(car: Car, cop: Bool, dir: Double, far: Double, way: XZ, side: Double, to: Double) {
            self.car = car; self.cop = cop; self.dir = dir; self.far = far; self.way = way; self.side = side; self.to = to
        }
    }

    var onFire: [(Car) -> Void] = []
    /// The slick is down and the plate is shut: it is used up.
    var onSpent: [() -> Void] = []
    /// A car starts going round, at this speed.
    var onSpin: [(Car, Double) -> Void] = []
    var onStop: [(Car) -> Void] = []
    /// A sliding car runs into something: where, and the car it hit (nil: a wall).
    var onHit: [(Car, XZ, Car?) -> Void] = []

    private let cars: () -> [Car]
    private let taxi: Car
    private let fitted: () -> Bool
    private let chasers: () -> [Car]
    private let road: (Double, Double) -> Bool
    private let room: (Double, Double) -> Bool
    private let pose: (OilPose) -> Void
    private let onOut: (Car) -> Void
    private var clock = 0.0
    private var act: (kind: Kind, t: Double)? = nil
    private var reload = 0.0
    private(set) var slicks: [Slick] = []
    private var laying: Slick? = nil
    /// Whether this pour laid anything.
    private var poured = false
    private var spins: [Spin] = []
    private var turn = 1.0
    /// The taxi's own spin.
    private var mine: (t: Double, dir: Double)? = nil
    private var shown = false

    /// `road`: oil can lie there. `room`: a sliding car could be there. `onOut`: a cop has spun.
    init(cars: @escaping () -> [Car], taxi: Car, fitted: @escaping () -> Bool, chasers: @escaping () -> [Car],
         road: @escaping (Double, Double) -> Bool, room: @escaping (Double, Double) -> Bool,
         pose: @escaping (OilPose) -> Void, onOut: @escaping (Car) -> Void = { _ in }) {
        self.cars = cars; self.taxi = taxi; self.fitted = fitted; self.chasers = chasers
        self.road = road; self.room = room; self.pose = pose; self.onOut = onOut
    }

    private func tip() -> XZ {
        let back = OIL.tipX * TAXI_SCALE
        return XZ(x: taxi.x + cos(taxi.yaw) * back, z: taxi.z - sin(taxi.yaw) * back)
    }
    private func spinning(_ car: Car) -> Bool { spins.contains { $0.car === car } }

    /// The cop this would be for: close behind, coming the same way.
    private func onTail() -> Car? {
        if taxi.v < FIRE_MIN_V || taxi.crashed || taxi.staged || airborneHeight(taxi) > 0.05 { return nil }
        let at = tip()
        if !road(at.x, at.z) { return nil }
        for c in chasers() {
            if c.crashed || c.staged || c.stun > 0 || spinning(c) { continue }
            let dx = c.x - taxi.x, dz = c.z - taxi.z
            let far = jsHypot(dx, dz)
            if far < FIRE_NEAR || far > FIRE_FAR { continue }
            if abs(wrap(atan2(-dz, dx) - taxi.yaw - Double.pi)) > FIRE_CONE { continue }
            if cos(c.yaw - taxi.yaw) > 0.5 { return c }
        }
        return nil
    }

    /// Whether there is more of this one to come.
    private func lay(_ slick: Slick) -> Bool {
        let at = tip()
        if !road(at.x, at.z) || airborneHeight(taxi) > 0.05 { return false }
        guard let last = slick.points.last else {
            slick.points.append(at)
            return slick.length < SLICK_LEN
        }
        let step = jsHypot(at.x - last.x, at.z - last.z)
        if step < LAY { return true }
        // Evenly spaced however far the taxi went this frame.
        let n = Int((step / LAY).rounded(.down))
        var k = 1
        while k <= n && slick.length < SLICK_LEN {
            let u = Double(k) * LAY / step
            slick.points.append(XZ(x: last.x + (at.x - last.x) * u, z: last.z + (at.z - last.z) * u))
            slick.length += LAY
            k += 1
        }
        return slick.length < SLICK_LEN
    }

    private func plate(_ dt: Double) {
        reload -= dt
        if act == nil {
            if !fitted() || reload > 0 { return }
            guard let cop = onTail() else { return }
            act = (.flip, 0)
            for cb in onFire { cb(cop) }
        }
        act!.t += dt
        if act!.kind == .flip && act!.t >= FLIP {
            act = (.pour, 0)
            let slick = Slick(seed: jsFmod(clock * 13.7, 100))
            laying = slick
            slicks.append(slick)
            if slicks.count > MAX_SLICKS { slicks.removeFirst() }
        }
        if act!.kind == .pour, let slick = laying {
            let more = lay(slick)
            if !more || act!.t >= POUR_MAX || taxi.crashed || taxi.staged || !fitted() {
                poured = !slick.points.isEmpty
                slicks.removeAll { $0.points.isEmpty }
                laying = nil
                act = (.shut, 0)
            }
        }
        if act!.kind == .shut && act!.t >= SHUT {
            act = nil
            reload = RELOAD
            if poured { for cb in onSpent { cb() } }
        }
    }

    private func start(_ car: Car, _ slick: Slick) {
        slick.met.insert(ObjectIdentifier(car))
        turn = -turn
        let v = abs(car.v)
        let cop = car.police
        // Round twice and left askew. A truck only fishtails: right round, it would have to be turned about
        // again in the road before it could drive off.
        let askew = 0.45 + 0.4 * abs(sin(clock * 37.1 + car.x))
        spins.append(Spin(car: car, cop: cop, dir: turn, far: min(SLIDE_MAX, v * SLIDE * CARRY),
                          way: XZ(x: cos(car.yaw), z: -sin(car.yaw)), side: turn * 0.16,
                          to: car.isTruck ? 0 : Double.pi * 2 * (cop ? 2 : 1) + askew))
        knockCar(car, 0, 0, 0, SLIDE)
        if cop { onOut(car) }
        for cb in onSpin { cb(car, v) }
    }

    /// One car sliding. Along its own lane it is real road, so the queue behind it knows where it is; the rest,
    /// and whatever would carry it over its stop line, is the knock's offset, which it drives out of afterwards
    /// (`applyKnock`). False once it is done.
    private func slide(_ s: Spin, _ dt: Double) -> Bool {
        let car = s.car, all = cars()
        guard !car.crashed, !car.staged, !car.gloved, var k = car.knock, all.contains(where: { $0 === car }) else { return false }
        s.t += dt
        let u = min(1, s.t / SLIDE)
        k.t = 0
        k.vx = 0; k.vz = 0; k.spin = 0
        let swung = car.isTruck ? 0.75 * sin(u * Double.pi * 3) * (1 - u) : s.to * (1 - pow(1 - u, 2.4))
        k.yaw += s.dir * (swung - s.yaw)
        s.yaw = swung
        car.joltRoll = -s.dir * 0.16 * sin(min(1, u * 1.15) * Double.pi) * (1 + 0.4 * sin(s.t * 19))
        let gone = s.far * (1 - (1 - u) * (1 - u))
        let step = gone - s.gone
        s.gone = gone
        if step > 0 && !s.held {
            let dx = (s.way.x - s.way.z * s.side) * step
            let dz = (s.way.z + s.way.x * s.side) * step
            let nose = 1.5
            let ahead = all.first { c in
                c !== car && !c.crashed && !c.staged
                    && (c.x - car.x) * s.way.x + (c.z - car.z) * s.way.z > 0
                    && jsHypot(c.x - car.x, c.z - car.z) < BUMPER
            }
            if let ahead {
                s.held = true
                if ahead !== taxi { knockCar(ahead, s.way.x * 5, s.way.z * 5, s.dir * 1.6, 0.8) }
                for cb in onHit { cb(car, XZ(x: (car.x + ahead.x) / 2, z: (car.z + ahead.z) / 2), ahead) }
            } else if !room(car.x + dx + s.way.x * nose, car.z + dz + s.way.z * nose) {
                s.held = true
                for cb in onHit { cb(car, XZ(x: car.x + s.way.x * nose, z: car.z + s.way.z * nose), nil) }
            } else {
                var ox = dx, oz = dz
                if car.state == "drive" {
                    let t = car.lane.path.tangentAt(car.s)
                    let along = max(0, dx * t.x + dz * t.z)
                    let ds = min(along, max(0, car.lane.length - STOP_SETBACK - 0.3 - car.s))
                    car.s += ds
                    ox -= t.x * ds
                    oz -= t.z * ds
                    let over = along - ds
                    s.over += over
                    if s.over > PAST_LINE { ox -= t.x * over; oz -= t.z * over }
                }
                k.x += ox
                k.z += oz
            }
        }
        // A struct here and an object on the web, so it has to go back.
        car.knock = k
        car.v = 0
        car.stun = max(car.stun, 0.3)
        if u < 1 { return true }
        car.joltRoll = 0
        car.stun = s.cop ? COP_STUN : CAR_STUN
        for cb in onStop { cb(car) }
        return false
    }

    /// The taxi's own: once round while it rolls on, with nobody steering (`oilYaw`, FreeDrive.swift).
    private func spinTaxi(_ dt: Double) {
        guard var m = mine else { return }
        m.t += dt
        let u = min(1, m.t / OWN_SPIN)
        let over = u >= 1 || taxi.crashed || taxi.staged
        taxi.oilYaw = over ? 0 : m.dir * Double.pi * 2 * smooth(u)
        mine = over ? nil : m
        if over { for cb in onStop { cb(taxi) } }
    }

    func update(_ dt: Double) {
        clock += dt
        plate(dt)
        for slick in slicks {
            slick.age += dt
            if slick.age > SLICK_LIFE - SLICK_FADE * 0.5 { continue }
            for car in cars() {
                if car === taxi {
                    if slick === laying { continue }
                    if slick.off(taxi.x, taxi.z) > SLICK_HALF + ARM { slick.armed = true }
                    if !slick.armed || mine != nil || taxi.crashed || taxi.staged || airborneHeight(taxi) > 0.05 { continue }
                    if abs(taxi.v) < FIRE_MIN_V || !slick.under(taxi) { continue }
                    slick.armed = false
                    turn = -turn
                    mine = (0, turn)
                    taxi.v *= TAXI_KEEP
                    for cb in onSpin { cb(taxi, taxi.v) }
                    continue
                }
                if slick.met.contains(ObjectIdentifier(car)) || car.crashed || car.staged || car.gloved || car.v < SPIN_MIN_V { continue }
                guard let first = slick.points.first, abs(car.x - first.x) <= 14, abs(car.z - first.z) <= 14 else { continue }
                if spinning(car) || !slick.under(car) { continue }
                start(car, slick)
            }
        }
        slicks.removeAll { $0.age >= SLICK_LIFE }
        spins = spins.filter { slide($0, dt) }
        spinTaxi(dt)
        let t = act?.t ?? 0
        var next = OilPose()
        next.t = clock
        switch act?.kind {
        case .flip:
            next.flip = smooth(min(1, t / FLIP))
            next.out = next.flip * next.flip
        case .pour:
            next.flip = 1; next.out = 1
            next.pour = min(1, t / 0.06)
        case .shut:
            let u = min(1, t / SHUT)
            next.flip = 1 - u * u
            next.out = next.flip
        case nil: break
        }
        if act != nil || shown { pose(next) }
        shown = act != nil
    }

    func reset() {
        for s in spins { s.car.joltRoll = 0 }
        spins = []
        slicks = []
        laying = nil
        act = nil
        mine = nil
        shown = false
        reload = 0
        taxi.oilYaw = 0
        pose(OilPose())
    }
}

// --- The drawing ---
//
// One mesh, MAX_SLICKS patches of ROWS x COLS vertices with their color and alpha in the vertex, written into
// the kit's `oil-slicks` like the tire marks (Skidmarks.swift). What says oil is the rainbow round its rim, and
// a pale glint on the side toward the sun.
private let ROWS = 60
private let COLS = 23
private let DROPS = 5              // loose ones round the edge
private let DROP_N = 10
private let VERTS = ROWS * COLS + DROPS * (DROP_N * 2 + 1)
private let Y: Float = 0.047       // over the tire marks and the mud, under everything that stands up
private let SPREAD = 0.45          // s a stretch of it takes to run out to its full width
private let SUN = (x: -0.62, z: -0.78) // up-screen, where the glint sits
private let ACROSS: [Double] = (0..<COLS).map { i in
    let u = Double(i) / Double(COLS - 1) * 2 - 1
    return jsSign(u) * pow(abs(u), 0.72)
}
private func wave(_ a: Double, _ s: Double) -> Double { sin(a * 1.9 + s) * 0.58 + sin(a * 4.3 + s * 2.3) * 0.42 }

final class OilPuddles {
    static let name = "oil-slicks"
    /// palette.js `oilInk`, `oilFilm*`, `oilShine`.
    private let ink = colorHex(0x0E0F16), shine = colorHex(0xDCE8F4)
    private let film = [colorHex(0xE0A63C), colorHex(0xD8479A), colorHex(0x5B45D6), colorHex(0x1E9C9C)]
    private var mesh = DynamicGeometry()
    private var last = [OilSlick.Slick?](repeating: nil, count: MAX_SLICKS)
    /// Done running, and not drying yet: nothing to redraw.
    private var still = [Bool](repeating: false, count: MAX_SLICKS)
    private(set) var visible = false

    init() {
        let total = MAX_SLICKS * VERTS
        mesh.positions = [Float](repeating: 0, count: total * 3)
        mesh.colors = [Float](repeating: 0, count: total * 3)
        mesh.alphas = [Float](repeating: 0, count: total)
        var index: [UInt32] = []
        for m in 0..<MAX_SLICKS {
            let base = m * VERTS
            for r in 0..<(ROWS - 1) {
                for c in 0..<(COLS - 1) {
                    let a = UInt32(base + r * COLS + c), b = a + UInt32(COLS)
                    index += [a, b + 1, b, a, a + 1, b + 1]
                }
            }
            let n = UInt32(DROP_N)
            for d in 0..<DROPS {
                let mid = UInt32(base + ROWS * COLS + d * (DROP_N * 2 + 1))
                for i in 0..<n {
                    let a = mid + 1 + i, b = mid + 1 + (i + 1) % n
                    index += [mid, b, a, a, b, b + n, a, b + n, a + n]
                }
            }
        }
        mesh.indices = index
    }

    /// Its color and alpha `e` units in from the edge; `n` wanders the bands, `lit` is how far it faces the sun.
    private func shade(_ v: Int, _ e: Double, _ n: Double, _ lit: Double, _ alpha: Double) {
        // Round the rim the film is thin and runs through its colors; further in it is black.
        let band = max(0, min(Double(film.count) - 1.001, (e - 0.1) / 0.13 + n * 0.9))
        let i = Int(band)
        let rim = film[i] + (film[i + 1] - film[i]) * (band - Double(i))
        let thin = max(0, 1 - abs(e - 0.32 - n * 0.08) / 0.3)
        var tone = ink + (rim - ink) * (0.78 * thin * (0.7 + 0.5 * n))
        let glint = max(0, 1 - abs(e - 0.5) / 0.17) * max(0, lit - 0.55) / 0.45
        tone += (shine - tone) * (0.85 * glint)
        mesh.colors[v * 3] = Float(tone.x); mesh.colors[v * 3 + 1] = Float(tone.y); mesh.colors[v * 3 + 2] = Float(tone.z)
        mesh.alphas[v] = Float(alpha * min(1, e / 0.1) * 0.95)
    }

    /// The point `s` units along a poured line, past either end of it too, and which way it runs there.
    private func along(_ points: [XZ], _ s: Double) -> (x: Double, z: Double, tx: Double, tz: Double) {
        let n = points.count
        if n < 2 { return (points[0].x, points[0].z, 1, 0) }
        let at = max(0, min(Double(n) - 1.0001, s / LAY))
        let i = Int(at)
        let a = points[i], b = points[i + 1]
        let h = jsHypot(b.x - a.x, b.z - a.z)
        let l = h != 0 ? h : 1
        let tx = (b.x - a.x) / l, tz = (b.z - a.z) / l
        let past = s < 0 ? s : max(0, s - Double(n - 1) * LAY)
        let u = at - Double(i)
        return (a.x + (b.x - a.x) * u + tx * past, a.z + (b.z - a.z) * u + tz * past, tx, tz)
    }

    private func put(_ v: Int, _ x: Double, _ z: Double) {
        mesh.positions[v * 3] = Float(x); mesh.positions[v * 3 + 1] = Y; mesh.positions[v * 3 + 2] = Float(z)
    }

    private func draw(_ m: Int, _ slick: OilSlick.Slick) {
        let base = m * VERTS
        let points = slick.points, seed = slick.seed, age = slick.age
        let length = Double(points.count - 1) * LAY
        // The near end was laid first, and has had longest to run.
        let run = min(1, age / SPREAD)
        let cap = SLICK_HALF * (0.35 + 0.65 * run)
        let fade = min(1, max(0, (SLICK_LIFE - age) / SLICK_FADE))
        let grown = (0.4 + 0.6 * run) * (0.94 + 0.06 * min(1, age / 3)) * (0.75 + 0.25 * fade)
        for r in 0..<ROWS {
            // More rows at the round ends, where the outline turns.
            let u = Double(r) / Double(ROWS - 1) * 2 - 1
            let s = length / 2 + jsSign(u) * (1 - pow(1 - abs(u), 1.5)) * (length / 2 + cap)
            let end = min(s + cap, length + cap - s)
            let in01 = (cap - end) / cap
            let round = end >= cap ? 1 : max(0, 1 - in01 * in01).squareRoot()
            let p = along(points, s)
            let toEnd = (s < length / 2 ? -1.0 : 1.0) * (1 - round) * 1.5
            for c in 0..<COLS {
                let w = ACROSS[c]
                let side = w < 0 ? -1.0 : 1.0
                let half = SLICK_HALF * grown * round * (1 + 0.2 * wave(s, seed + side * 9))
                let x = p.x - p.tz * w * half
                let z = p.z + p.tx * w * half
                let v = base + r * COLS + c
                put(v, x, z)
                // In from the nearer of its side and its end.
                let e = min(half * (1 - abs(w)), max(0, end) * 0.9)
                let ox = side * -p.tz * abs(w) + toEnd * p.tx
                let oz = side * p.tx * abs(w) + toEnd * p.tz
                let h = jsHypot(ox, oz)
                let lit = (ox * SUN.x + oz * SUN.z) / (h != 0 ? h : 1)
                shade(v, e, wave(x * 0.7 + z * 1.1, seed), lit, fade)
            }
        }
        for d in 0..<DROPS {
            let mid = base + ROWS * COLS + d * (DROP_N * 2 + 1)
            func roll(_ k: Double) -> Double {
                let n = sin(seed * 7.3 + Double(d) * 41.7 + k * 17.1) * 4375.8
                return n - n.rounded(.down)
            }
            let p = along(points, roll(1) * length)
            let off = (roll(2) < 0.5 ? -1.0 : 1.0) * SLICK_HALF * (1.12 + 0.3 * roll(3))
            // Thrown out as that stretch lands.
            let size = (0.12 + 0.2 * roll(4)) * min(1, max(0, age - 0.12) / 0.2) * (0.6 + 0.4 * fade)
            let x = p.x - p.tz * off
            let z = p.z + p.tx * off
            put(mid, x, z)
            shade(mid, 0.9, 0, 0, fade)
            for i in 0..<DROP_N {
                let a = Double(i) / Double(DROP_N) * Double.pi * 2
                put(mid + 1 + i, x + cos(a) * size * 0.75, z + sin(a) * size * 0.75)
                shade(mid + 1 + i, 0.34, wave(a, seed), 0, fade)
                put(mid + 1 + DROP_N + i, x + cos(a) * size, z + sin(a) * size)
                shade(mid + 1 + DROP_N + i, 0, 0, 0, fade)
            }
        }
    }

    func update(_ slicks: [OilSlick.Slick]) {
        visible = !slicks.isEmpty
        if !visible {
            for m in 0..<MAX_SLICKS { clear(m) }
            return
        }
        for m in 0..<MAX_SLICKS {
            guard m < slicks.count, !slicks[m].points.isEmpty else { clear(m); continue }
            let slick = slicks[m], drying = slick.age >= SLICK_LIFE - SLICK_FADE
            if last[m] === slick && still[m] && !drying { continue }
            draw(m, slick)
            last[m] = slick
            still[m] = slick.age > 3.2 && !drying
        }
    }
    private func clear(_ m: Int) {
        if last[m] == nil { return }
        for k in (m * VERTS * 3)..<((m + 1) * VERTS * 3) { mesh.positions[k] = 0 }
        last[m] = nil
        still[m] = false
    }

    func geometries() -> [String: DynamicGeometry] { visible ? [OilPuddles.name: mesh] : [:] }
}
