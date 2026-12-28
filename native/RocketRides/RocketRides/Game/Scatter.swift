import Foundation

// game/scatter.js: the people in the parks get out of the taxi's way. One watch on the taxi,
// measured once a frame (`createTaxiWatch`), shared by the hoopers and the skaters; each figure
// carries a dodger (`createDodger`) that runs clear when there is time and dives when there is not,
// lies there, gets up, watches the taxi go, and walks back. Same names, numbers and order as the web.

/// `?scatter=classic` is not the default path: the watch always exists.
let SCATTER = true

private let TAXI_SCALE_ = 1.18   // geometry/taxi.js TAXI_SCALE
/// The drawn taxi's half extents (the group is scaled, so it is longer than CAR_LEN).
let TAXI_HALF_L = CAR_LEN / 2 * TAXI_SCALE_
let TAXI_HALF_W = CAR_W / 2 * TAXI_SCALE_

private let BODY_R = 0.45
private let MARGIN = 0.6
/// How far ahead a figure looks, seconds.
let HORIZON = 1.2
private let NEAR = TAXI_HALF_L + BODY_R + 0.5
private let STILL = 0.4
private let RUN_SPEED = 5.2
private let RUN_PAST = 1.3
private let DIVE_SPEED = 9.0
private let DIVE_MIN = 1.6
private let DIVE_MAX = 3.4
private let DOWN_TIME = 0.55
private let RISE_TIME = 0.5
private let CLEAR = 5.5
private let CLEAR_HOLD = 0.8
private let WALK_SPEED = 1.7
private let SHOCK_TIME = 1.1
/// A taxi this far up is over their heads (a Big Air), not among them.
private let OVERHEAD = 3.6

private func ease(_ t: Double) -> Double { t * t * (3 - 2 * t) }

/// `createTaxiWatch()`: where the taxi is and how it is moving, measured once a frame.
final class TaxiWatch {
    var live = false
    var x = 0.0, z = 0.0, vx = 0.0, vz = 0.0, speed = 0.0
    var fx = 1.0, fz = 0.0, y = 0.0
    var dt = 1.0 / 60
    /// How many times the guard has had to put a figure outside the taxi.
    var guarded = 0
    /// Every dive and every run started, for the probe.
    var dives = 0, runs = 0
    var lastGuard: String? = nil
    /// The other players' cabs, in Fare Thieves: people get out of the way of all of them.
    var others: [TaxiWatch] = []
    private var px: Double? = nil
    private var pz = 0.0

    /// main.js: `scatterWatch.update(dt, traffic.taxi, airborneHeight(traffic.taxi))`. `taxi` nil is
    /// no taxi (the watch goes dead).
    func update(_ dt: Double, _ taxi: (x: Double, z: Double, yaw: Double)?, _ height: Double = 0) {
        guard let taxi = taxi, dt > 0 else { live = false; return }
        if let px = px {
            let vx = (taxi.x - px) / dt
            let vz = (taxi.z - pz) / dt
            // A teleport (a restart, a respawn) is not a speed.
            if t3Hypot(vx, vz) < 60 { self.vx = vx; self.vz = vz } else { self.vx = 0; self.vz = 0 }
        }
        px = taxi.x
        pz = taxi.z
        x = taxi.x
        z = taxi.z
        self.dt = dt
        speed = t3Hypot(vx, vz)
        // V8's cosine, to the bit (Game/JSMath.swift): `assess` takes sqrt(1 - c * c) of a c that is
        // nearly 1, which turns a last place here into 3e-8 of a run's length.
        fx = jsCos(taxi.yaw)
        fz = -jsSin(taxi.yaw)
        y = height
        live = true
    }

    func update(_ dt: Double, _ taxi: Car?, _ height: Double = 0) {
        update(dt, taxi.map { (x: $0.x, z: $0.z, yaw: $0.yaw) }, height)
    }

    func set(x: Double, z: Double, yaw: Double, vx: Double = 0, vz: Double = 0, y: Double = 0, dt: Double = 1.0 / 60) {
        self.x = x; self.z = z; self.vx = vx; self.vz = vz; self.y = y; self.dt = dt; live = true
        speed = t3Hypot(vx, vz)
        fx = jsCos(yaw)
        fz = -jsSin(yaw)
        px = x
        pz = z
    }
}

func createTaxiWatch() -> TaxiWatch { TaxiWatch() }

/// What the taxi is about to do to a figure standing at a point (`assess`).
struct ScatterThreat {
    var tc = 0.0, need = 0.0, nx = 0.0, nz = 0.0, lat = 0.0, ax = 0.0, az = 0.0, reach = 0.0
}

/// Is the taxi going to sweep over (px, pz) within the horizon, and which way is out?
func assess(_ px: Double, _ pz: Double, _ w: TaxiWatch, _ horizon: Double = HORIZON) -> ScatterThreat? {
    var soonest = assessOne(px, pz, w, horizon)
    for o in w.others {
        if let t = assessOne(px, pz, o, horizon), t.tc < soonest?.tc ?? .infinity { soonest = t }
    }
    return soonest
}
private func assessOne(_ px: Double, _ pz: Double, _ w: TaxiWatch, _ horizon: Double) -> ScatterThreat? {
    if !w.live || w.speed < STILL { return nil }
    let rx = px - w.x
    let rz = pz - w.z
    var best: ScatterThreat? = nil
    // The swept corridor along the velocity, and along the nose as well when the two disagree (a
    // drift): a sliding taxi is wide.
    var lines: [(Double, Double, Double)] = [(w.vx / w.speed, w.vz / w.speed, w.speed)]
    let along = w.vx * w.fx + w.vz * w.fz
    if along > STILL { lines.append((w.fx, w.fz, along)) }
    else if along < -STILL { lines.append((-w.fx, -w.fz, -along)) }
    for (ax, az, v) in lines {
        let c = abs(ax * w.fx + az * w.fz)
        let sn = max(0, 1 - c * c).squareRoot()
        let halfLat = TAXI_HALF_W * c + TAXI_HALF_L * sn
        let halfAlong = TAXI_HALF_L * c + TAXI_HALF_W * sn
        let reach = halfLat + BODY_R + MARGIN
        let a = rx * ax + rz * az
        let lat = -rx * az + rz * ax
        if abs(lat) >= reach { continue }
        let front = a - halfAlong - BODY_R
        if a < -halfAlong - BODY_R { continue }
        let tc = front <= 0 ? 0 : front / v
        if tc > horizon { continue }
        if let b = best, b.tc <= tc { continue }
        let side: Double = lat >= 0 ? 1 : -1
        best = ScatterThreat(tc: tc, need: reach - abs(lat), nx: -az * side, nz: ax * side, lat: lat, ax: ax, az: az, reach: reach)
    }
    // Already on top of them, whatever the corridor says.
    let d = t3Hypot(rx, rz)
    if best == nil && d < NEAR {
        let k = d > 1e-6 ? 1 / d : 0
        let nx = rx * k
        best = ScatterThreat(tc: 0, need: NEAR - d, nx: (nx == 0 || nx.isNaN) ? 1 : nx, nz: rz * k, lat: d, ax: 0, az: 0, reach: NEAR)
    }
    return best
}

/// The guarantee: a point inside the drawn taxi's box (now, or where it will be next frame) is
/// put outside it by the shortest way. Nil if it was never inside.
func underTaxi(_ px: Double, _ pz: Double, _ w: TaxiWatch) -> (x: Double, z: Double)? {
    for o in w.others { if let out = underTaxi(px, pz, o) { return out } }
    if !w.live || w.y > OVERHEAD { return nil }
    let hx = TAXI_HALF_L + BODY_R
    let hz = TAXI_HALF_W + BODY_R
    var x = px
    var z = pz
    var hit = false
    for lead in [0.0, 1.0, 0.0] {
        let cx = w.x + w.vx * w.dt * lead
        let cz = w.z + w.vz * w.dt * lead
        let rx = x - cx
        let rz = z - cz
        let a = rx * w.fx + rz * w.fz
        let l = -rx * w.fz + rz * w.fx
        if abs(a) >= hx || abs(l) >= hz { continue }
        hit = true
        let sl: Double = l >= 0 ? 1 : -1
        let sa: Double = a >= 0 ? 1 : -1
        var na = a
        var nl = l
        if hz - abs(l) <= hx - abs(a) { nl = sl * (hz + 0.02) } else { na = sa * (hx + 0.02) }
        x = cx + na * w.fx - nl * w.fz
        z = cz + na * w.fz + nl * w.fx
    }
    return hit ? (x, z) : nil
}

/// What a dodger asks of whoever owns the figure (`env`).
struct DodgeEnv {
    /// Is there ground to run to there?
    var free: ((Double, Double) -> Bool)? = nil
    /// Where they walk back to.
    var home: (() -> (x: Double, z: Double))? = nil
    /// Can the taxi get at them where they are at all?
    var reachable: (() -> Bool)? = nil
    /// How many seconds of warning this one gets.
    var horizon = HORIZON
}

struct DodgerState {
    /// nil, "run", "fly", "down", "rise", "look", "back".
    var phase: String? = nil
    var t = 0.0, x = 0.0, z = 0.0, yaw = 0.0, y = 0.0
    var tx = 0.0, tz = 0.0, fromX = 0.0, fromZ = 0.0
    var dirX = 1.0, dirZ = 0.0, len = 0.0, dur = 0.0
    var clearFor = 0.0, cadence = 0.0, lookYaw = 0.0, shock = 0.0
}

/// `createDodger({ person, onBegin, onEnd })`.
final class Dodger {
    let person: Person
    var onBegin: () -> Void
    var onEnd: ((x: Double, z: Double, yaw: Double)) -> Void
    private(set) var d = DodgerState()
    var state: DodgerState { d }

    init(person: Person, onBegin: @escaping () -> Void = {}, onEnd: @escaping ((x: Double, z: Double, yaw: Double)) -> Void = { _ in }) {
        self.person = person
        self.onBegin = onBegin
        self.onEnd = onEnd
    }

    func active() -> Bool { d.phase != nil }
    func position() -> (x: Double, z: Double) { (d.x, d.z) }

    private func startRun(_ threat: ScatterThreat) {
        let len = threat.need + RUN_PAST
        d.phase = "run"
        d.t = 0
        d.dirX = threat.nx
        d.dirZ = threat.nz
        d.tx = d.x + threat.nx * len
        d.tz = d.z + threat.nz * len
        d.yaw = atan2(threat.nx, threat.nz)
    }

    private func startDive(_ threat: ScatterThreat, _ w: TaxiWatch) {
        w.dives += 1
        let len = min(DIVE_MAX, max(DIVE_MIN, threat.need + 0.3))
        d.phase = "fly"
        d.t = 0
        d.fromX = d.x
        d.fromZ = d.z
        d.dirX = threat.nx
        d.dirZ = threat.nz
        d.len = len
        d.dur = len / DIVE_SPEED
        d.yaw = atan2(threat.nx, threat.nz)
    }

    /// Run if there is time to, dive if there is not; and the long way round if the short way is
    /// off the ground they are allowed.
    private func react(_ threat: ScatterThreat, _ w: TaxiWatch, _ env: DodgeEnv) {
        var t = threat
        if let free = env.free, !free(d.x + t.nx * (t.need + RUN_PAST), d.z + t.nz * (t.need + RUN_PAST)) {
            let across = t.reach + abs(t.lat)
            let ox = -t.nx
            let oz = -t.nz
            if free(d.x + ox * (across + RUN_PAST), d.z + oz * (across + RUN_PAST)) && across / RUN_SPEED < t.tc * 0.8 {
                t.need = across; t.nx = ox; t.nz = oz
            }
        }
        if t.need / RUN_SPEED <= t.tc * 0.85 {
            w.runs += 1
            startRun(t)
        } else { startDive(t, w) }
    }

    private func begin(_ x: Double, _ z: Double, _ yaw: Double) {
        d.x = x
        d.z = z
        d.yaw = yaw
        d.clearFor = 0
        d.shock = 0
        onBegin()
    }

    /// Something other than the taxi, coming from (-nx, -nz): run from it, as from a car.
    func startle(_ x: Double, _ z: Double, _ yaw: Double, _ nx: Double, _ nz: Double, _ far: Double) {
        if d.phase != nil { return }
        begin(x, z, yaw)
        startRun(ScatterThreat(need: far, nx: nx, nz: nz))
    }

    private func isClear(_ w: TaxiWatch, _ env: DodgeEnv) -> Bool {
        for o in w.others where !isClear(o, env) { return false }
        if !w.live { return true }
        if t3Hypot(w.x - d.x, w.z - d.z) < CLEAR { return false }
        if let h = env.home?(), t3Hypot(w.x - h.x, w.z - h.z) < CLEAR { return false }
        return true
    }

    /// One frame. (x, z, yaw) is where the owner has the figure while it is not dodging. Returns
    /// whether the dodger has it this frame.
    func update(_ dt: Double, _ x: Double, _ z: Double, _ yaw: Double, _ w: TaxiWatch, _ env: DodgeEnv = DodgeEnv()) -> Bool {
        if d.phase == nil {
            if let reachable = env.reachable, !reachable() { return false }
            if let under = underTaxi(x, z, w) {
                w.guarded += 1
                w.lastGuard = "idle"
                begin(under.x, under.z, yaw)
                let threat2 = assess(under.x, under.z, w) ?? ScatterThreat(need: DIVE_MIN, nx: sin(yaw), nz: cos(yaw))
                startDive(threat2, w)
                return true
            }
            guard let threat = assess(x, z, w, env.horizon) else { return false }
            begin(x, z, yaw)
            react(threat, w, env)
        } else {
            step(dt, w, env)
        }
        if d.phase != nil {
            if let under = underTaxi(d.x, d.z, w) {
                w.guarded += 1
                w.lastGuard = d.phase
                d.x = under.x
                d.z = under.z
                if d.phase != "fly" {
                    let threat = assess(d.x, d.z, w) ?? ScatterThreat(need: DIVE_MIN, nx: d.dirX, nz: d.dirZ)
                    startDive(threat, w)
                } else {
                    // Mid-dive: the dive carries on from where the guard put them.
                    d.fromX = d.x - d.dirX * d.len * ease(min(1, d.t / d.dur))
                    d.fromZ = d.z - d.dirZ * d.len * ease(min(1, d.t / d.dur))
                }
            }
        }
        return d.phase != nil
    }

    private func step(_ dt: Double, _ w: TaxiWatch, _ env: DodgeEnv) {
        d.t += dt
        if d.phase == "run" || d.phase == "look" || d.phase == "back" || d.phase == "down" {
            if let threat = assess(d.x, d.z, w, env.horizon) {
                let goal = d.phase == "run" ? assess(d.tx, d.tz, w, env.horizon) : threat
                if d.phase != "run" || goal != nil || threat.need / RUN_SPEED > threat.tc * 0.85 {
                    if d.phase == "down" { startDive(threat, w) } else { react(threat, w, env) }
                }
                d.clearFor = 0
            }
        }
        if d.phase == "run" {
            d.cadence += dt * 24
            let dx = d.tx - d.x
            let dz = d.tz - d.z
            let l = t3Hypot(dx, dz)
            let s = RUN_SPEED * min(1, 0.45 + d.t * 4) * dt
            if l <= s {
                d.x = d.tx
                d.z = d.tz
                toLook(w)
            } else {
                d.x += dx / l * s
                d.z += dz / l * s
                d.yaw = atan2(dx, dz)
            }
        } else if d.phase == "fly" {
            let k = min(1, d.t / d.dur)
            let e = 1 - (1 - k) * (1 - k)
            d.x = d.fromX + d.dirX * d.len * e
            d.z = d.fromZ + d.dirZ * d.len * e
            if k >= 1 {
                d.phase = "down"
                d.t = 0
            }
        } else if d.phase == "down" {
            if d.t >= DOWN_TIME {
                d.phase = "rise"
                d.t = 0
            }
        } else if d.phase == "rise" {
            if d.t >= RISE_TIME {
                d.x += d.dirX * DIVE_RISE_SHIFT
                d.z += d.dirZ * DIVE_RISE_SHIFT
                toLook(w)
            }
        } else if d.phase == "look" {
            if w.live { d.lookYaw = atan2(w.x - d.x, w.z - d.z) }
            d.shock = min(SHOCK_TIME, d.shock + dt)
            d.clearFor = isClear(w, env) ? d.clearFor + dt : 0
            if d.clearFor >= CLEAR_HOLD && d.shock >= SHOCK_TIME {
                d.phase = "back"
                d.t = 0
            }
        } else if d.phase == "back" {
            if !isClear(w, env) {
                d.phase = "look"
                d.clearFor = 0
                return
            }
            let h = env.home?()
            let dx = h != nil ? h!.x - d.x : 0
            let dz = h != nil ? h!.z - d.z : 0
            let l = t3Hypot(dx, dz)
            let s = WALK_SPEED * dt
            if l <= s {
                if let h = h {
                    d.x = h.x
                    d.z = h.z
                }
                d.phase = nil
                onEnd((x: d.x, z: d.z, yaw: d.yaw))
            } else {
                d.cadence += dt * 8
                d.x += dx / l * s
                d.z += dz / l * s
                d.yaw = atan2(dx, dz)
            }
        }
    }

    private func toLook(_ w: TaxiWatch) {
        d.phase = "look"
        d.t = 0
        d.clearFor = 0
        d.lookYaw = w.live ? atan2(w.x - d.x, w.z - d.z) : d.yaw
    }

    /// Poses the figure: `root` is what the owner moves it by (a holder, a body root).
    func apply(_ root: T3Object, _ groundY: Double = 0) {
        root.position = T3Vec(d.x, groundY, d.z)
        var yaw = d.yaw
        if d.phase == "run" {
            root.position.y += person.run(d.cadence)
        } else if d.phase == "fly" {
            person.dive("fly", min(1, d.t / d.dur))
        } else if d.phase == "down" {
            person.dive("down", d.t)
        } else if d.phase == "rise" {
            person.dive("rise", min(1, d.t / RISE_TIME))
        } else if d.phase == "look" {
            let k = min(1, d.t / 0.3)
            var dy = d.lookYaw - d.yaw
            dy = atan2(sin(dy), cos(dy))
            yaw = d.yaw + dy * ease(k)
            if k >= 1 { d.yaw = d.lookYaw }
            let hands = d.shock < SHOCK_TIME ? sin(Double.pi * d.shock / SHOCK_TIME) : 0
            person.stand(d.t, PersonStand(hands: hands))
        } else if d.phase == "back" {
            root.position.y += person.walk(d.cadence)
        }
        root.rotation = T3Vec(0, yaw, 0)
    }
}
