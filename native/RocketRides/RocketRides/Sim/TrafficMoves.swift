import Foundation

// sim/traffic.js: the moves a car makes off its lane. The U-turn, the taxi's spin and handbrake
// turn, the drift and its chain, the fishtail and slip, staging and placing, knocks and recovery.

let UTURN_SPEED = 6.0
let UTURN_MARGIN = 1.0
let UTURN_SLACK = 2.0
let UTURN_PATIENCE = 1.0
let SPIN_TIME = 0.76
let SPIN_KEEP = 0.55
let SPIN_SLIDE = 0.5
let SPIN_KEYS: [(Double, Double)] = [(0, 0), (0.14, 0), (0.32, -0.28), (0.74, Double.pi + 0.22), (1, Double.pi)]
let SPIN_CROSS = (0.3, 0.9)
let SPIN_REACH = 0.6
let SPIN_PEAK = 0.7
let SPIN_FLICK_SHIFT = 1.1
let SPIN_TILT = 0.14
let SPIN_TILT_RATE = 6.0
let HB_REACH = 0.35
let HB_REACH_MIN = 5.0
let HB_OVERRUN = HALF_ROAD + 1
let HB_BULB = 1.7
let HB_EXIT = 0.3
let HB_SLIP = 0.85
let HB_SLIP_IN = (0.05, 0.35)
let HB_SLIP_OUT = (0.6, 0.95)
let HB_ENTRY = 0.6
let HB_KEEP = 1.0
let HB_FLOOR = 1.25
let HB_SLOW = 1.0
let HB_TIME = (0.5, 1.0)
let HB_TILT = 0.2
let HB_TILT_RATE = 5.0
let HB_YAW_STEPS = 96
let FISHTAIL_TIME = 0.9
let FISHTAIL_YAW = 0.3
let FISHTAIL_SWINGS = 2.0
let FISHTAIL_PIVOT = CAR_LEN / 2
let FISHTAIL_CREEP = 2.0
let SLIP_GAIN = 0.02
let SLIP_MAX = 0.24
let SLIP_STIFF = 26.0
let SLIP_DAMP = 4.2
let DRIFT_MIN_V = 13.0
let DRIFT_LEAD = 0.6
let DRIFT_LATE = 0.35
struct DriftChain {
    let window = 2.5
    let exit = [1.4, 1.55, 1.7]
    let carry = [0.6, 0.75, 0.9]
    let fuel = [1.0 / 6, 1.0 / 9, 1.0 / 12]
    let flame = [1, 1.3, 1.6]
}
let DRIFT_CHAIN = DriftChain()
let DRIFT_TIERS = DRIFT_CHAIN.exit.count
let DRIFT_EXIT = DRIFT_CHAIN.exit[0]
let DRIFT_MAX = 2.5
let DRIFT_KICK_WINDOW = 0.6
let DRIFT_ANGLE = 0.55
let DRIFT_OMEGA = 11.0
let DRIFT_DAMP = 2 * 0.42 * DRIFT_OMEGA
let KNOCK_DRAG = 3.5
let KNOCK_MAX_V = 8.0
let KNOCK_MAX_SPIN = 4.0
let KNOCK_SLIDE = 0.45
let RECOVER_LOOK = 3.5
let RECOVER_MAX_HEADING = 0.6
let RECOVER_RADIUS = 3.0
let RECOVER_LON = 5.0

// --- The U-turn ----------------------------------------------------------------------------------

struct UturnWindow { var back: Lane; var c: Double, r: Double; var h: XZ; var lo: Double, hi: Double }
func uturnWindow(_ car: Car) -> UturnWindow? {
    if car.state != "drive" || car.pass > 0 || car.passing || car.roadblock > 0 || car.slew > 0 || car.pullover > 0.05 || car.knock != nil { return nil }
    if !blocksOnCentreline(car) { return nil }
    let net = cityNet!
    let lane = car.lane
    let from = net.nodeById[lane.from]!
    guard let back = net.laneByGrid(opposite(car.d), from.gi, from.gj),
          !back.degenerate, back.from == lane.to, !closedLanes.contains(back.id) else { return nil }
    let h = lane.path.tangentAt(0)
    let end = lane.path.tangentAt(lane.length)
    if abs(h.x - end.x) + abs(h.z - end.z) > 1e-6 { return nil }
    if let banks = riverBanks() {
        let z0 = lane.path.at(0).z
        let z1 = lane.path.at(lane.length).z
        if max(z0, z1) > banks.z0 && min(z0, z1) < banks.z1 { return nil }
    }
    let p = lane.path.at(car.s)
    let o = back.path.at(0)
    let t = back.path.tangentAt(0)
    let across = (p.x - o.x) * t.x + (p.z - o.z) * t.z
    let c = car.s + across
    let r = abs((p.x - o.x) * t.z - (p.z - o.z) * t.x) / 2
    let hi = min(lane.length - r - CAR_LEN / 2, c - CAR_LEN / 2) - UTURN_MARGIN
    let lo = c - (back.length - STOP_SETBACK - UTURN_SPEED * UTURN_SPEED / (2 * brake()) - UTURN_MARGIN)
    if car.s > hi || lo > hi { return nil }
    return UturnWindow(back: back, c: c, r: r, h: h, lo: lo, hi: hi)
}
func uturnClear(_ car: Car, _ sw: UturnWindow, _ cars: [Car]) -> Bool {
    let p = car.lane.path.at(car.s)
    var n = XZ(x: -sw.h.z, z: sw.h.x)
    let toBack = sw.back.path.at(max(0, min(sw.back.length, sw.c - car.s)))
    if (toBack.x - p.x) * n.x + (toBack.z - p.z) * n.z < 0 {
        n.x = -n.x
        n.z = -n.z
    }
    let time = Double.pi * sw.r / UTURN_SPEED + 0.3
    let body = CAR_LEN + UTURN_MARGIN
    for other in cars {
        if other === car || other.crashed || other.staged { continue }
        let dx = other.x - p.x
        let dz = other.z - p.z
        let along2 = dx * sw.h.x + dz * sw.h.z
        let side = dx * n.x + dz * n.z
        let reach = other.v * time + (other.isTaxi ? 2 : 0)
        if side < -sw.r - CAR_W || side > 3 * sw.r + CAR_W {
            if other.state != "turn" || hypot(dx, dz) > 2 * sw.r + body + reach { continue }
            return false
        }
        let heading = cos(other.yaw) * sw.h.x - sin(other.yaw) * sw.h.z
        if abs(heading) < 0.7 {
            if hypot(dx, dz) < 2 * sw.r + body + reach { return false }
        } else if heading > 0 {
            if along2 < 0 ? -along2 < body + reach : along2 < sw.r + body { return false }
        } else if along2 > 0 ? along2 < sw.r + body + reach : -along2 < body {
            return false
        }
    }
    return true
}
func startUturn(_ car: Car, _ sw: UturnWindow) {
    let p = car.lane.path.at(car.s)
    let s = sw.c - car.s
    let q = sw.back.path.at(s)
    let r = hypot(q.x - p.x, q.z - p.z) / 2
    let n = XZ(x: (q.x - p.x) / (2 * r), z: (q.z - p.z) / (2 * r))
    let dir: Double = n.x * -sw.h.z + n.z * sw.h.x > 0 ? 1 : -1
    car.uturn = Uturn(p: p, n: n, h: sw.h, r: r, len: .pi * r, t: 0, dir: dir)
    car.uturnWanted = false
    car.lane = sw.back
    car.s = s
    car.turn = nil
    car.stopAt = nil
    syncGrid(car)
    car.dOut = car.d
    car.intentLane = nil
    car.intentTurn = nil
    car.lateTurn = nil
    car.route = []
    car.routeOnward = nil
    car.routeConsumed = false
    car.v = min(car.v, UTURN_SPEED)
}

// --- The spin and the handbrake turn -------------------------------------------------------------

func spinAngle(_ t: Double) -> (a: Double, rate: Double) {
    let u = max(0, min(1, t))
    for k in 1..<SPIN_KEYS.count {
        let (t1, a1) = SPIN_KEYS[k]
        if u > t1 && k < SPIN_KEYS.count - 1 { continue }
        let (t0, a0) = SPIN_KEYS[k - 1]
        let f = (u - t0) / (t1 - t0)
        return (a0 + (a1 - a0) * f * f * (3 - 2 * f), (a1 - a0) * 6 * f * (1 - f) / (t1 - t0))
    }
    return (Double.pi, 0)
}
func handbrakePath(_ reach: Double, _ w: Double, _ down: Double) -> [(x: Double, y: Double, len: Double, heading: Double)] {
    let k2 = HB_BULB * w
    let spans: [[Double]] = [
        [0, 0, max(reach * HB_ENTRY, 1), 0, reach, w / 2, 0, k2],
        [reach, w / 2, 0, k2, down, w, -max(reach - down, 1), 0],
    ]
    let N = 40
    var rows: [(x: Double, y: Double, len: Double, heading: Double)] = []
    var len = 0.0
    var heading = 0.0
    var px = 0.0, pz = 0.0
    for sp in spans {
        let (x0, y0, a0, b0, x1, y1, a1, b1) = (sp[0], sp[1], sp[2], sp[3], sp[4], sp[5], sp[6], sp[7])
        for i in (rows.isEmpty ? 0 : 1)...N {
            let u = Double(i) / Double(N)
            let u3 = pow(u, 3)
            let h00 = 2 * u3 - 3 * u * u + 1, h10 = u3 - 2 * u * u + u
            let h01 = -2 * u3 + 3 * u * u, h11 = u3 - u * u
            let x = h00 * x0 + h10 * a0 + h01 * x1 + h11 * a1
            let y = h00 * y0 + h10 * b0 + h01 * y1 + h11 * b1
            let d00 = 6 * u * u - 6 * u, d10 = 3 * u * u - 4 * u + 1, d11 = 3 * u * u - 2 * u
            let dx = d00 * x0 + d10 * a0 - d00 * x1 + d11 * a1
            let dy = d00 * y0 + d10 * b0 - d00 * y1 + d11 * b1
            if !rows.isEmpty { len += hypot(x - px, y - pz) }
            let raw = atan2(dy, dx)
            heading = !rows.isEmpty ? heading + atan2(sin(raw - heading), cos(raw - heading)) : 0
            rows.append((x, y, len, heading))
            px = x
            pz = y
        }
    }
    return rows
}
func handbrakeAlong(_ sp: Handbrake, _ t: Double) -> (along: Double, v: Double) {
    let u = max(0, min(1, t))
    let u3 = pow(u, 3)
    let along2 = sp.len * (-2 * u3 + 3 * u * u) + sp.m0 * (u3 - 2 * u * u + u) + sp.m1 * (u3 - u * u)
    let rate = sp.len * (6 * u - 6 * u * u) + sp.m0 * (3 * u * u - 4 * u + 1) + sp.m1 * (3 * u * u - 2 * u)
    return (along2, rate / sp.time)
}
func launchKick(_ car: Car) {
    let v = boostCruise() * DRIFT_EXIT
    car.drift = Drift(phase: "carry", lane: car.lane.id, v: v, t: 0, carry: DRIFT_CHAIN.carry[0], kicked: true)
    car.v = max(car.v, v)
}
func launchFishtail(_ car: Car) { car.fishtail = Fishtail(t: 0) }
func slipPose(_ car: Car, _ dt: Double) {
    if car.slip == nil { car.slip = SlipState(base: car.yaw) }
    var st = car.slip!
    defer { car.slip = st }
    var turn = car.yaw - st.base
    turn = atan2(sin(turn), cos(turn))
    st.base = car.yaw
    if slip <= 0 || dt <= 0 || car.crashed || car.parked || car.uturn != nil || car.fishtail != nil || car.hopFrom != nil || car.drift != nil || abs(turn) > 0.5 {
        st.off = 0
        st.vel = 0
        return
    }
    let target = max(-SLIP_MAX, min(SLIP_MAX, turn / dt * car.v * SLIP_GAIN)) * slip
    st.vel += (SLIP_STIFF * (target - st.off) - SLIP_DAMP * st.vel) * dt
    st.off += st.vel * dt
    if abs(st.off) < 1e-4 { return }
    let px = car.x + cos(car.yaw) * FISHTAIL_PIVOT
    let pz = car.z - sin(car.yaw) * FISHTAIL_PIVOT
    car.yaw += st.off
    car.x = px - cos(car.yaw) * FISHTAIL_PIVOT
    car.z = pz + sin(car.yaw) * FISHTAIL_PIVOT
}
func fishtailAt(_ t: Double) -> (yaw: Double, cap: Double) {
    let u = min(1, t / FISHTAIL_TIME)
    let yaw = FISHTAIL_YAW * sin(.pi * FISHTAIL_SWINGS * u) * (1 - u)
    let cap = FISHTAIL_CREEP + (boostCruise() - FISHTAIL_CREEP) * u * u
    return (yaw, cap)
}
func powerOut(_ car: Car) {
    launchKick(car)
    car.spinKicks += 1
}
func handbrakePoint(_ sp: Handbrake, _ t: Double) -> (x: Double, y: Double, heading: Double, v: Double) {
    let (along2, v) = handbrakeAlong(sp, t)
    let rows = sp.path
    var k = 1
    while k < rows.count - 1 && rows[k].len < along2 { k += 1 }
    let (x0, y0, l0, h0) = rows[k - 1]
    let (x1, y1, l1, h1) = rows[k]
    let f = max(0, min(1, (along2 - l0) / max(1e-6, l1 - l0)))
    return (x0 + (x1 - x0) * f, y0 + (y1 - y0) * f, h0 + (h1 - h0) * f, v)
}
func smooth01(_ t: Double, _ ab: (Double, Double)) -> Double {
    let f = max(0, min(1, (t - ab.0) / (ab.1 - ab.0)))
    return f * f * (3 - 2 * f)
}
func handbrakeYaw(_ sp: Handbrake) -> [Double] {
    var out: [Double] = []
    var most = 0.0
    for i in 0...HB_YAW_STEPS {
        let t = Double(i) / Double(HB_YAW_STEPS)
        let slip2 = HB_SLIP * smooth01(t, HB_SLIP_IN) * (1 - smooth01(t, HB_SLIP_OUT))
        most = min(Double.pi, max(most, handbrakePoint(sp, t).heading + slip2))
        out.append(most)
    }
    out[HB_YAW_STEPS] = Double.pi
    return out
}
func handbrakeAt(_ sp: Handbrake, _ t: Double) -> (x: Double, y: Double, heading: Double, v: Double, a: Double) {
    let at = handbrakePoint(sp, t)
    let f = max(0, min(1, t)) * Double(HB_YAW_STEPS)
    let i = min(HB_YAW_STEPS - 1, Int(f.rounded(.down)))
    let a = sp.yaw[i] + (sp.yaw[i + 1] - sp.yaw[i]) * (f - Double(i))
    return (at.x, at.y, at.heading, at.v, a)
}
/// spinTaxi: nil when the spin started, else why not ("road", "median", "bridge", "short").
@discardableResult func spinTaxi(_ car: Car, _ entry: Double? = nil) -> String? {
    let entry = entry ?? car.v
    if car.crashed || car.staged || car.uturn != nil || onDriftLaunch(car) { return "road" }
    if car.state != "drive" || car.pass > 0 || car.passing { return "road" }
    if !blocksOnCentreline(car) { return "median" }
    let net = cityNet!
    let lane = car.lane
    let from = net.nodeById[lane.from]!
    guard let back = net.laneByGrid(opposite(car.d), from.gi, from.gj),
          !back.degenerate, back.from == lane.to, !closedLanes.contains(back.id) else { return "road" }
    let h = lane.path.tangentAt(0)
    let end = lane.path.tangentAt(lane.length)
    if abs(h.x - end.x) + abs(h.z - end.z) > 1e-6 { return "road" }
    if let banks = riverBanks() {
        let z0 = lane.path.at(0).z
        let z1 = lane.path.at(lane.length).z
        if max(z0, z1) > banks.z0 && min(z0, z1) < banks.z1 { return "bridge" }
    }
    let p = lane.path.at(car.s)
    let o = back.path.at(0)
    let t = back.path.tangentAt(0)
    let c = car.s + ((p.x - o.x) * t.x + (p.z - o.z) * t.z)
    let handbrake = spinStyle == "handbrake"
    let v0 = handbrake ? max(car.v, entry) : car.v
    let v1 = handbrake ? max(SPEED * HB_FLOOR, v0 * HB_KEEP) : max(SPEED, v0 * SPIN_KEEP)
    let bulb = min(max(HB_REACH_MIN, v0 * HB_REACH), lane.length - car.s + HB_OVERRUN)
    let slide = handbrake ? max(0, bulb - max(3, v1 * HB_EXIT)) : min(car.v * SPIN_TIME * SPIN_SLIDE, 7)
    let hi = back.length - STOP_SETBACK - 1
    let lo = CAR_LEN / 2 + 1
    if hi < lo { return "short" }
    let s = max(lo, min(hi, c - car.s - slide))
    let q = back.path.at(s)
    let n = XZ(x: q.x - p.x, z: q.z - p.z)
    let dir: Double = n.x * -h.z + n.z * h.x > 0 ? 1 : -1
    let down = (q.x - p.x) * h.x + (q.z - p.z) * h.z
    let reach = max(down, min(v0 * SPIN_TIME * SPIN_REACH, lane.length - car.s - 0.5))
    var u = Uturn(kind: "spin", p: p, h: h)
    u.q = q; u.dir = dir; u.t = 0; u.yaw0 = yawOf(h); u.v0 = v0; u.v1 = v1; u.reach = reach; u.time = SPIN_TIME
    if handbrake {
        let w = abs((q.x - p.x) * -h.z + (q.z - p.z) * h.x)
        let path = handbrakePath(max(bulb, down + 2), w, down)
        let len = path[path.count - 1].len
        let time = max(HB_TIME.0, min(HB_TIME.1, HB_SLOW * 2 * len / (v0 + v1)))
        let ends = min(1, 2.8 * len / ((v0 + v1) * time))
        let sp = Handbrake(path: path, len: len, time: time, m0: v0 * time * ends, m1: v1 * time * ends)
        sp.yaw = handbrakeYaw(sp)
        u.time = time
        u.sp = sp
    }
    car.uturn = u
    car.uturnWanted = false
    car.lane = back
    car.s = s
    car.turn = nil
    car.stopAt = nil
    syncGrid(car)
    car.dOut = car.d
    car.intentLane = nil
    car.intentTurn = nil
    car.lateTurn = nil
    car.route = []
    car.routeOnward = nil
    car.routeConsumed = false
    return nil
}

// --- The drift -----------------------------------------------------------------------------------

func turnYawSign(_ d: Int, _ dOut: Int) -> Double {
    let from = dirYaw(d)
    let to = dirYaw(dOut)
    return atan2(sin(to - from), cos(to - from)) >= 0 ? 1 : -1
}
/// driftTaxi: nil when the drift started, else why not ("busy", "slow", "straight").
@discardableResult func driftTaxi(_ car: Car) -> String? {
    if car.crashed || car.staged || car.uturn != nil || car.drift != nil || onDriftLaunch(car) { return "busy" }
    if car.v < DRIFT_MIN_V { return "slow" }
    let net = cityNet!
    var turn: Turn? = nil
    var phase = "approach"
    if car.state == "turn" {
        let into = min(car.turnT, 1) * car.turnLen - car.leadIn
        if into > DRIFT_LATE * (car.turnLen - car.leadIn) { return "straight" }
        turn = car.turn
        phase = "arc"
    } else if car.state == "drive" {
        if car.pass > 0 || car.passing { return "busy" }
        let toLine = car.lane.length - STOP_SETBACK - car.s
        if toLine > max(8, car.v * DRIFT_LEAD) { return "straight" }
        if !car.route.isEmpty { turn = exitToward(net, car.lane, car.route[0]) }
        else if car.intentLane == car.lane.id, let it = car.intentTurn { turn = net.turnById[it] }
    }
    guard let turn, turn.hand != "straight" else { return "straight" }
    car.drift = Drift(phase: phase, lane: car.lane.id, v: boostCruise(), t: 0, carry: 0, kicked: false)
    car.driftSign = turnYawSign(car.d, net.dirOfLane(net.laneById[turn.outLane]!))
    return nil
}
func driftHolds(_ car: Car) -> Bool { car.drift?.kicked ?? false }
@discardableResult func kickDrift(_ car: Car) -> Bool {
    if car.drift == nil || car.drift!.phase == "carry" { return false }
    car.drift!.kicked = true
    return true
}
func stepDrift(_ car: Car, _ dt: Double) {
    guard car.drift != nil else {
        if car.driftTier > 0 {
            car.driftLapse -= dt
            if car.driftLapse <= 0 { car.driftTier = 0 }
        }
        return
    }
    car.drift!.t += dt
    func drop() {
        car.kickSpentAt = nil
        if car.drift!.phase == "carry" { car.driftLapse = DRIFT_CHAIN.window }
        else { car.driftTier = 0 }
        car.drift = nil
    }
    let d = car.drift!
    if car.crashed || car.staged || car.uturn != nil || d.t > DRIFT_MAX { return drop() }
    if !d.kicked && d.t > DRIFT_KICK_WINDOW { return drop() }
    if d.phase == "approach" {
        if car.state == "turn" {
            if car.turn!.hand == "straight" { return drop() }
            car.drift!.phase = "arc"
        } else if car.lane.id != d.lane || car.v < DRIFT_MIN_V / 2 {
            return drop()
        }
    } else if d.phase == "arc" {
        if car.state != "drive" { return }
        if !d.kicked { return drop() }
        let hp = car.hp ?? 0
        let chained = car.driftTier > 0 && hp >= car.driftHp
        car.driftTier = chained ? min(car.driftTier + 1, DRIFT_TIERS) : 1
        car.driftHp = hp
        car.drift!.phase = "carry"
        car.drift!.carry = DRIFT_CHAIN.carry[car.driftTier - 1]
        car.drift!.v = boostCruise() * DRIFT_CHAIN.exit[car.driftTier - 1]
        car.v = max(car.v, car.drift!.v)
        car.drifts += 1
    } else {
        car.drift!.carry -= dt
        let turning = car.state == "turn" && car.turn!.hand != "straight"
        if car.braking || turning || (car.state != "drive" && car.state != "turn") { return drop() }
        if car.drift!.carry <= 0 {
            drop()
            car.kickSpentAt = car.travelled
        }
    }
}

// --- Staging and placing -------------------------------------------------------------------------

@discardableResult func placeCar(_ car: Car, _ d: Int, _ i: Int, _ j: Int, _ back: Double) -> Bool {
    let net = cityNet!
    var lane = net.laneByGrid(d, i, j)
    var remaining = back
    while let cur = lane, remaining > cur.length {
        let g = gridOf(net, cur.from)
        guard let prev = net.laneByGrid(d, g.0, g.1), let first = prev.exits.first, let turn = net.turnById[first],
              turn.hand == "straight" else { break }
        let across = cur.length + turn.length
        if remaining < across { break }
        remaining -= across
        lane = prev
    }
    guard let lane else { return false }
    car.lane = lane
    car.s = max(0, lane.length - min(remaining, lane.length))
    car.turn = nil
    car.state = "drive"
    car.turnT = 0
    car.stopAt = nil
    car.uturn = nil
    syncGrid(car)
    car.dOut = car.d
    return true
}
func stageCar(_ car: Car, _ x: Double, _ z: Double, _ yaw: Double) {
    car.staged = true
    car.stagings += 1
    car.x = x
    car.z = z
    car.yaw = yaw
    car.v = 0
    car.prevV = 0
    car.speedFactor = 0
    car.state = "drive"
    car.turn = nil
    car.turnT = 0
    car.route = []
    car.routeOnward = nil
    car.lateTurn = nil
    car.parked = false
    car.stalled = false
    car.lateral = 0
    car.nudge = 0
    car.steer = 0
    car.pass = 0
    car.passing = false
    car.passTarget = nil
    car.dodgeLateral = nil
    car.passOffset = 0
    car.passSlope = 0
    car.passBank = 0
    car.passCredit = 0
    car.dragStart = false
    car.racePass = false
    car.parkedOut = false
    car.pullover = 0
    car.pulloverSlope = 0
    car.aside = 0
    car.asideV = 0
    car.asideSlope = 0
    car.asideT = 0
    car.brakeLevel = 0
    car.turnLeftLevel = 0
    car.turnRightLevel = 0
    car.signalHand = nil
    car.signalT = 0
    car.signalHold = 0
    car.intentLane = nil
    car.intentTurn = nil
    car.pitch = 0
    car.pitchV = 0
    car.cornerRoll = 0
    car.cornerRollV = 0
    car.drift = nil
    car.driftTier = 0
    car.driftAmt = 0
    car.driftAmtV = 0
    car.wheelAngle = 0
    car.prevTravelled = car.travelled
    car.prevSteerYaw = yaw
    car.kerbLift = 0
    car.kerbRoll = 0
    car.kerbPitch = 0
    car.stageSignal = nil
    car.stageLampsOff = false
    car.knock = nil
    if car.stun != 0 || car.roadblock != 0 {
        car.stun = 0
        car.roadblock = 0
        car.braking = false
    }
}
@discardableResult func releaseCar(_ car: Car, _ d: Int, _ i: Int, _ j: Int, _ back: Double) -> Bool {
    if !placeCar(car, d, i, j, back) { return false }
    car.staged = false
    car.kerbLift = 0
    car.kerbRoll = 0
    car.kerbPitch = 0
    car.stageSignal = nil
    car.stageLampsOff = false
    return true
}
func approachRoom(_ d: Int, _ i: Int, _ j: Int) -> Double {
    let net = cityNet!
    var lane = net.laneByGrid(d, i, j)
    var room = 0.0
    while let cur = lane {
        room += cur.length
        let g = gridOf(net, cur.from)
        guard let prev = net.laneByGrid(d, g.0, g.1), let first = prev.exits.first, let turn = net.turnById[first],
              turn.hand == "straight" else { break }
        room += turn.length
        lane = prev
    }
    return room
}

// --- Knocks --------------------------------------------------------------------------------------

/// The speed that slides a knocked car one unit, all told, before its driver has it back.
let KNOCK_TRAVEL = KNOCK_DRAG / (1 - exp(-KNOCK_DRAG * KNOCK_SLIDE))

func knockCar(_ car: Car, _ vx: Double, _ vz: Double, _ spin: Double, _ stun: Double = 0, maxV: Double = KNOCK_MAX_V) {
    var k = car.knock ?? Knock()
    k.vx += vx
    k.vz += vz
    let v = hypot(k.vx, k.vz)
    let cap = max(maxV, KNOCK_MAX_V)
    if v > cap {
        k.vx *= cap / v
        k.vz *= cap / v
    }
    k.spin = max(-KNOCK_MAX_SPIN, min(KNOCK_MAX_SPIN, k.spin + spin))
    k.t = 0
    car.knock = k
    car.stun = max(car.stun, stun)
}
func shoveCar(_ car: Car, _ dx: Double, _ dz: Double) {
    var dx = dx, dz = dz
    if car.state == "drive" && !car.staged {
        let t = car.lane.path.tangentAt(car.s)
        let along2 = dx * t.x + dz * t.z
        if along2 > 0 {
            let ds = min(along2, car.lane.length - car.s)
            car.s += ds
            dx -= t.x * ds
            dz -= t.z * ds
        }
    }
    var k = car.knock ?? Knock()
    k.x += dx
    k.z += dz
    k.t = 0
    car.knock = k
}
func applyKnock(_ car: Car, _ dt: Double) {
    var k = car.knock!
    k.t += dt
    if k.t < KNOCK_SLIDE {
        let drag = exp(-KNOCK_DRAG * dt)
        k.vx *= drag
        k.vz *= drag
        k.spin *= drag
        k.x += k.vx * dt
        k.z += k.vz * dt
        k.yaw += k.spin * dt
    } else {
        k.vx = 0
        k.vz = 0
        k.spin = 0
        let fx = cos(car.yaw)
        let fz = -sin(car.yaw)
        let rx = sin(car.yaw)
        let rz = cos(car.yaw)
        var lat = k.x * rx + k.z * rz
        var lon = k.x * fx + k.z * fz
        let ds = max(0, car.v) * dt
        if ds > 1e-5 {
            var h = atan2(sin(k.yaw), cos(k.yaw))
            let aim = max(-RECOVER_MAX_HEADING, min(RECOVER_MAX_HEADING, atan(lat / RECOVER_LOOK)))
            let turn = max(-ds / RECOVER_RADIUS, min(ds / RECOVER_RADIUS, aim - h))
            h += turn
            lat -= sin(h) * ds
            // Never faster than the car is going, or one thrown a long way up its lane rolls backwards.
            lon -= jsSign(lon) * min(abs(lon) * min(1, ds / RECOVER_LON), ds * 0.6)
            k.yaw = h
            car.wheelAngle = max(-STEER_MAX, min(STEER_MAX, atan(WHEELBASE * turn / ds)))
        }
        k.x = rx * lat + fx * lon
        k.z = rz * lat + fz * lon
        if abs(lat) < 0.1 && abs(lon) < 0.2 && abs(k.yaw) < 0.035 {
            car.knock = nil
            return
        }
    }
    car.knock = k
    car.x += k.x
    car.z += k.z
    car.yaw += k.yaw
}
