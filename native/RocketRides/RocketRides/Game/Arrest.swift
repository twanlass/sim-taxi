import Foundation

// game/arrest.js: the drop-off's scene once the robber is delivered. The cops near enough converge
// on the junction, slide into a fan round the figure on the corner, hold a stand-off, take the
// robber aboard and drive off one at a time. Phases: 'off' | 'converge' | 'standoff' | 'board' |
// 'leave'. A cop is `inbound` (the traffic model drives it, routed to the junction), `in` (staged,
// driving up the far side of its arm because it could not slide straight in), `arrive` (on its
// slide into a slot), `parked`, `backup` (reversing out of a jam), `out` (on its curve to an exit
// lane) or `gone` (handed back to traffic, or retired).
//
// What the web takes from elsewhere is passed in: the router (game/route.js `findRoute` with
// `serviceLaneCost` bound, and `planOrigin`), `inShot`, and the robber's figure as a protocol.
// The web tags each car `car.arrest = true` while the scene has it (game/robbery.js and main.js
// read it to leave those cars alone); `Car` has no such field here, so `holds(car)` answers it.

private let FAN_R = 5.5
private let FAN_SPREAD = 0.7
private let SLOT_INSET = 0.5
private let SCREECH_V = 11.0
private let SCREECH_DECEL = 14.0
private let SLIDE_FROM = 0.4
private let OUT_V = 9.0
private let OUT_DECEL = 6.0
private let ARREST_ACCEL = 12.0   // the web's ACCEL; Sim/ has a global of that name
private let DECEL = 18.0
private let TURN_R = 3.2
private let OUT_TURN_MAX = 1.85
private let BACK_UP = 2.5
private let CLEAR = 2.6
private let ENTER_R = PITCH + 3.5
private let TAXI_CLEAR = 11.0
private let STANDOFF_TIME = 3.0
private let LATE_WAIT = 3.0
private let BOARD_TIME = 1.3
private let LEAVE_GAP = 0.7
// Two seconds of it for the extra road at the two ends of a bridge, which a cop from the far bank drives.
private let ARREST_WAIT = 14.0 + (2 * BANK_LAND) / 7
private let SCENE_MAX = 40.0
private let PULL_OUT = 1.6
private let STUCK = 1.5
private let RELEASE_S = 4.0

// `Math.atan2` as V8 computes it (fdlibm's e_atan2.c and s_atan.c, which V8's ieee754.cc carries),
// not the platform's: the two differ by one ulp on about one input in a few dozen here, and this
// scene has a branch that turns on that ulp. A car parked on its slot faces the figure exactly
// (`slot.yaw` is `yawOf(figure - slot)`), so the side-of-the-car test at the board,
// `(figure - car) . side < 0`, is a dot product that is zero on paper and rounding noise in
// practice: its sign, and so which door the robber goes to, hangs on the last bit of that atan2.
// Measured with the platform atan2: 2 of 48 traced scenes boarded on the other side.
private let atanhi = [4.63647609000806093515e-01, 7.85398163397448278999e-01, 9.82793723247329054082e-01, 1.57079632679489655800e+00]
private let atanlo = [2.26987774529616870924e-17, 3.06161699786838301793e-17, 1.39033110312309984516e-17, 6.12323399573676603587e-17]
private let aT = [3.33333333333329318027e-01, -1.99999999998764832476e-01, 1.42857142725034663711e-01,
                  -1.11111104054623557880e-01, 9.09088713343650656196e-02, -7.69187620504482999495e-02,
                  6.66107313738753120669e-02, -5.83357013379057348645e-02, 4.97687799461593236017e-02,
                  -3.65315727442169155270e-02, 1.62858201153657823623e-02]
private func fdAtan(_ xIn: Double) -> Double {
    var x = xIn
    let hx = Int32(truncatingIfNeeded: x.bitPattern >> 32)
    let ix = hx & 0x7fffffff
    var id: Int
    if ix >= 0x44100000 {
        if x.isNaN { return x + x }
        return hx > 0 ? atanhi[3] + atanlo[3] : -atanhi[3] - atanlo[3]
    }
    if ix < 0x3fdc0000 {
        if ix < 0x3e200000 { return x }
        id = -1
    } else {
        x = abs(x)
        if ix < 0x3ff30000 {
            if ix < 0x3fe60000 { id = 0; x = (2.0 * x - 1.0) / (2.0 + x) }
            else { id = 1; x = (x - 1.0) / (x + 1.0) }
        } else {
            if ix < 0x40038000 { id = 2; x = (x - 1.5) / (1.0 + 1.5 * x) }
            else { id = 3; x = -1.0 / x }
        }
    }
    let z = x * x
    let w = z * z
    let s1 = z * (aT[0] + w * (aT[2] + w * (aT[4] + w * (aT[6] + w * (aT[8] + w * aT[10])))))
    let s2 = w * (aT[1] + w * (aT[3] + w * (aT[5] + w * (aT[7] + w * aT[9]))))
    if id < 0 { return x - x * (s1 + s2) }
    let r = atanhi[id] - ((x * (s1 + s2) - atanlo[id]) - x)
    return hx < 0 ? -r : r
}
private func fdAtan2(_ y: Double, _ x: Double) -> Double {
    let tiny = 1.0e-300
    let pi_o_4 = 7.8539816339744827900e-01, pi_o_2 = 1.5707963267948965580e+00
    let pi = 3.1415926535897931160e+00, pi_lo = 1.2246467991473531772e-16
    if x.isNaN || y.isNaN { return x + y }
    let hx = Int32(truncatingIfNeeded: x.bitPattern >> 32), lx = UInt32(truncatingIfNeeded: x.bitPattern)
    let hy = Int32(truncatingIfNeeded: y.bitPattern >> 32), ly = UInt32(truncatingIfNeeded: y.bitPattern)
    let ix = hx & 0x7fffffff, iy = hy & 0x7fffffff
    if hx == 0x3ff00000 && lx == 0 { return fdAtan(y) }
    let m = Int((hy >> 31) & 1) | Int((hx >> 30) & 2)
    if iy == 0 && ly == 0 {
        switch m {
        case 0, 1: return y
        case 2: return pi + tiny
        default: return -pi - tiny
        }
    }
    if ix == 0 && lx == 0 { return hy < 0 ? -pi_o_2 - tiny : pi_o_2 + tiny }
    if ix == 0x7ff00000 {
        if iy == 0x7ff00000 {
            switch m {
            case 0: return pi_o_4 + tiny
            case 1: return -pi_o_4 - tiny
            case 2: return 3.0 * pi_o_4 + tiny
            default: return -3.0 * pi_o_4 - tiny
            }
        } else {
            switch m {
            case 0: return 0.0
            case 1: return -0.0
            case 2: return pi + tiny
            default: return -pi - tiny
            }
        }
    }
    if iy == 0x7ff00000 { return hy < 0 ? -pi_o_2 - tiny : pi_o_2 + tiny }
    let k = (iy - ix) >> 20
    var z: Double
    if k > 60 { z = pi_o_2 + 0.5 * pi_lo }
    else if hx < 0 && k < -60 { z = 0.0 }
    else { z = fdAtan(abs(y / x)) }
    switch m {
    case 0: return z
    case 1: return -z
    case 2: return pi - (z - pi_lo)
    default: return (z - pi_lo) - pi
    }
}

private func wrap(_ a: Double) -> Double { fdAtan2(sin(a), cos(a)) }
private func yawOf(_ x: Double, _ z: Double) -> Double { fdAtan2(-z, x) }
private func unit(_ d: Int) -> XZ { XZ(x: isXAxis(d) ? dirSign(d) : 0, z: isXAxis(d) ? 0 : dirSign(d)) }
private func clamp(_ v: Double, _ lo: Double, _ hi: Double) -> Double { max(lo, min(hi, v)) }

/// The robber's standing figure (geometry/person.js): the two poses the scene asks for.
protocol ArrestStanding: AnyObject {
    func surrender(_ t: Double, _ dx: Double, _ dz: Double)
    func board(_ t: Double, _ dx: Double, _ dz: Double, _ inX: Double, _ inZ: Double)
}
/// The figure the fare loop hands over at the drop-off (`drop.figure` in game/robbery.js).
protocol ArrestFigure: AnyObject {
    var x: Double { get }
    var z: Double { get }
    func settled() -> Bool
    func release(fade: Bool)
    var standing: ArrestStanding? { get }
}
/// `planOrigin(car)`'s answer (game/route.js): the junction a plan starts from and the heading into it.
struct ArrestOrigin: Equatable { var i: Int; var j: Int; var d: Int }

final class Arrest {
    struct State {
        /// 'off' | 'converge' | 'standoff' | 'board' | 'leave'.
        var phase = "off"
        /// Seconds in this scene, and in this phase.
        var time = 0.0
        var phaseTime = 0.0
        /// Seconds since the first car pulled up in the fan, or -1.
        var fanTime = -1.0
        /// Tallies, for the tools.
        var scenes = 0
        var arrests = 0
    }
    final class Arm {
        let e: Int; let u: XZ; let leave: Lane?; let arrive: Lane?; let exists: Bool
        init(e: Int, u: XZ, leave: Lane?, arrive: Lane?) {
            self.e = e; self.u = u; self.leave = leave; self.arrive = arrive; exists = leave != nil || arrive != nil
        }
    }
    final class Slot {
        let x: Double, z: Double, yaw: Double
        fileprivate(set) weak var by: Member?
        init(x: Double, z: Double, yaw: Double) { self.x = x; self.z = z; self.yaw = yaw }
    }
    struct Pt { var x: Double, z: Double, yaw: Double, at: Double, body: Double }
    final class Path {
        var pts: [Pt]; var len: Double; var s = 0.0; var yaw: Double
        var slide = false, reverse = false
        init(pts: [Pt], len: Double, yaw: Double) { self.pts = pts; self.len = len; self.yaw = yaw }
    }
    struct Exit { var arm: Arm; var lane: Lane; var s: Double }
    final class Member {
        let car: Car
        fileprivate(set) var mode = "inbound"
        fileprivate(set) var v = 0.0
        fileprivate(set) var heading: Double
        fileprivate(set) var slip = 0.0
        fileprivate var routedAt: String? = nil
        fileprivate(set) var slot: Slot? = nil
        fileprivate(set) var path: Path? = nil
        fileprivate(set) var arm: Arm? = nil
        fileprivate(set) var exit: Exit? = nil
        fileprivate var stuck = 0.0
        init(_ car: Car) { self.car = car; heading = car.yaw }
    }
    private struct Junction { var i: Int; var j: Int; var sealed = false }

    private(set) var state = State()
    let traffic: Traffic
    let taxi: Car
    private let inShot: ((Double, Double) -> Bool)?
    private let planOrigin: (Car) -> ArrestOrigin
    private let findRoute: (ArrestOrigin, _ i: Int, _ j: Int) -> [Int]?

    private var J: Junction? = nil
    private var centre = XZ(x: 0, z: 0)
    private var box = (hx: 0.0, hz: 0.0)
    private var figureHeld: ArrestFigure? = nil
    private var crewList: [Member] = []
    private var arms: [Arm] = []
    private var slots: [Slot] = []
    private var boarderMember: Member? = nil
    private var sinceLeave = 0.0
    private var leaveStuck = 0.0
    private var tagged = Set<ObjectIdentifier>()     // the web's `car.arrest`

    /// createArrest({ traffic, taxi, inShot }). `findRoute` is game/route.js's with
    /// `serviceLaneCost` bound; `planOrigin` is its `planOrigin`.
    init(traffic: Traffic, taxi: Car, inShot: ((Double, Double) -> Bool)? = nil,
         planOrigin: @escaping (Car) -> ArrestOrigin,
         findRoute: @escaping (ArrestOrigin, _ i: Int, _ j: Int) -> [Int]?) {
        self.traffic = traffic; self.taxi = taxi; self.inShot = inShot
        self.planOrigin = planOrigin; self.findRoute = findRoute
    }

    /// The web's `car.arrest`: is this car in the scene's hands?
    func holds(_ car: Car) -> Bool { tagged.contains(ObjectIdentifier(car)) }
    private func tag(_ car: Car, _ on: Bool) {
        if on { tagged.insert(ObjectIdentifier(car)) } else { tagged.remove(ObjectIdentifier(car)) }
    }

    private func armsAt(_ i: Int, _ j: Int) -> [Arm] {
        let net = cityNet!
        var out: [Arm] = []
        for e in 0..<4 {
            let leave = net.laneOutByGrid(e, i, j)
            let arrive = net.laneByGrid(opposite(e), i, j)
            out.append(Arm(e: e, u: unit(e), leave: leave, arrive: arrive))
        }
        return out
    }
    private func lateralOf(_ arm: Arm) -> (x: Double, z: Double, off: Double) {
        let p = arm.leave!.path.at(min(1, arm.leave!.length))
        let vx = p.x - centre.x
        let vz = p.z - centre.z
        let along = vx * arm.u.x + vz * arm.u.z
        let lx = vx - along * arm.u.x
        let lz = vz - along * arm.u.z
        let h = hypot(lx, lz)
        let off = h != 0 ? h : 1
        return (lx / off, lz / off, off)
    }
    private func armHalf(_ arm: Arm) -> Double { isXAxis(arm.e) ? box.hx : box.hz }
    private func fanSlots() -> [Slot] {
        let figure = figureHeld!
        let base = fdAtan2(centre.z - figure.z, centre.x - figure.x)
        var out: [Slot] = []
        for k in [0.0, -1.0, 1.0] {
            let a = base + k * FAN_SPREAD
            let x = clamp(figure.x + cos(a) * FAN_R, centre.x - box.hx + SLOT_INSET, centre.x + box.hx - SLOT_INSET)
            let z = clamp(figure.z + sin(a) * FAN_R, centre.z - box.hz + SLOT_INSET, centre.z + box.hz - SLOT_INSET)
            out.append(Slot(x: x, z: z, yaw: yawOf(figure.x - x, figure.z - z)))
        }
        return out
    }
    private func onRoad(_ px: Double, _ pz: Double) -> Bool {
        let dx = px - centre.x
        let dz = pz - centre.z
        if abs(dx) > box.hx && abs(dz) > box.hz { return false }
        for arm in arms {
            if arm.exists { continue }
            if dx * arm.u.x + dz * arm.u.z > armHalf(arm) - 0.2 { return false }
        }
        return true
    }
    private func poseOk(_ x: Double, _ z: Double, _ yaw: Double, _ me: Member) -> Bool {
        let fx = cos(yaw)
        let fz = -sin(yaw)
        for a in [1.0, -1.0] {
            for b in [1.0, -1.0] {
                let px = x + fx * a * (CAR_LEN / 2) - fz * b * (CAR_W / 2)
                let pz = z + fz * a * (CAR_LEN / 2) + fx * b * (CAR_W / 2)
                if !onRoad(px, pz) { return false }
            }
        }
        for c in traffic.cars {
            if c === me.car || c.crashed || c.isTaxi { continue }
            if hypot(c.x - x, c.z - z) < CLEAR { return false }
        }
        if hypot(taxi.x - x, taxi.z - z) < CLEAR + 1 { return false }
        for o in crewList {
            guard o !== me, o.mode == "arrive", let slot = o.slot else { continue }
            if hypot(slot.x - x, slot.z - z) < CLEAR { return false }
        }
        return true
    }
    private func curve(_ x0: Double, _ z0: Double, _ yaw0: Double, _ x1: Double, _ z1: Double, _ yaw1: Double) -> Path {
        let reach = 0.45 * hypot(x1 - x0, z1 - z0)
        let p1 = XZ(x: x0 + cos(yaw0) * reach, z: z0 - sin(yaw0) * reach)
        let p2 = XZ(x: x1 - cos(yaw1) * reach, z: z1 + sin(yaw1) * reach)
        var pts: [Pt] = []
        var len = 0.0
        for k in 0...24 {
            let u = Double(k) / 24
            let a = pow(1 - u, 3)
            let b = 3 * pow(1 - u, 2) * u
            let c = 3 * (1 - u) * u * u
            let d = pow(u, 3)
            let px = a * x0 + b * p1.x + c * p2.x + d * x1
            let pz = a * z0 + b * p1.z + c * p2.z + d * z1
            var yaw = yaw0
            if let q = pts.last {
                len += hypot(px - q.x, pz - q.z)
                yaw = yawOf(px - q.x, pz - q.z)
            }
            pts.append(Pt(x: px, z: pz, yaw: yaw, at: len, body: yaw))
        }
        return Path(pts: pts, len: len, yaw: yaw1)
    }
    private func slideIn(_ x0: Double, _ z0: Double, _ yaw0: Double, _ slot: Slot) -> Path {
        let path = curve(x0, z0, yaw0, slot.x, slot.z, yawOf(slot.x - x0, slot.z - z0))
        for k in path.pts.indices {
            let p = path.pts[k]
            let u = path.len > 0 ? p.at / path.len : 1
            let w = clamp((u - SLIDE_FROM) / (1 - SLIDE_FROM), 0, 1)
            path.pts[k].body = wrap(p.yaw + wrap(slot.yaw - p.yaw) * w * w * (3 - 2 * w))
        }
        path.slide = true
        path.yaw = slot.yaw
        return path
    }
    private func reverseLine(_ m: Member, _ dist: Double) -> Path {
        let car = m.car
        var pts: [Pt] = []
        for k in 0...4 {
            let at = dist * Double(k) / 4
            pts.append(Pt(x: car.x - cos(m.heading) * at, z: car.z + sin(m.heading) * at, yaw: m.heading, at: at, body: m.heading))
        }
        let path = Path(pts: pts, len: dist, yaw: m.heading)
        path.reverse = true
        return path
    }
    private func pathOk(_ path: Path, _ me: Member) -> Bool {
        for (k, p) in path.pts.enumerated() where k >= 2 {
            if !poseOk(p.x, p.z, p.body, me) { return false }
        }
        return true
    }
    private func boxBusy() -> Bool {
        let reachX = box.hx + CAR_LEN / 2
        let reachZ = box.hz + CAR_LEN / 2
        let J = self.J!
        return traffic.cars.contains { c in
            !c.crashed && !c.staged && ((c.state == "turn" && c.i == J.i && c.j == J.j)
                || (abs(c.x - centre.x) < reachX && abs(c.z - centre.z) < reachZ))
        }
    }
    private func taxiNear() -> Bool { hypot(taxi.x - centre.x, taxi.z - centre.z) < TAXI_CLEAR }

    /// Start a scene at junction `at` round `held` (nil: no robber) with these police cars.
    func begin(_ at: (i: Int, j: Int), _ held: ArrestFigure?, _ cops: [Car]) {
        abandon()
        J = Junction(i: at.i, j: at.j)
        centre = XZ(x: nodeX(at.i, at.j), z: nodeZ(at.i, at.j))
        box = (halfRoadZ(at.i), halfRoadX(at.j))
        figureHeld = held
        arms = armsAt(at.i, at.j)
        slots = figureHeld != nil ? fanSlots() : []
        boarderMember = nil
        state.phase = "converge"
        state.time = 0
        state.phaseTime = 0
        state.fanTime = -1
        state.scenes += 1
        sinceLeave = 0
        leaveStuck = 0
        crewList = cops.map { car in
            tag(car, true)
            car.holdAt = "\(at.i),\(at.j)"
            car.siren = true
            car.chase = 1
            car.uturnWanted = false
            return Member(car)
        }
        for m in crewList { routeIn(m) }
    }
    private func routeIn(_ m: Member) {
        let from = planOrigin(m.car)
        let key = "\(from.i),\(from.j),\(from.d)"
        if m.routedAt == key && !m.car.route.isEmpty { return }
        m.routedAt = key
        let route = findRoute(from, J!.i, J!.j)
        m.car.route = route ?? []
        m.car.routeOnward = nil
        m.car.routeConsumed = false
    }
    private func slotRun(_ m: Member, _ x: Double, _ z: Double, _ yaw: Double) -> (slot: Slot, path: Path)? {
        var best: (slot: Slot, path: Path)? = nil
        var bestD = -Double.infinity
        for slot in slots {
            if slot.by != nil { continue }
            let d = mouthRoom(slot)
            if d <= bestD { continue }
            if !poseOk(slot.x, slot.z, slot.yaw, m) { continue }
            let path = slideIn(x, z, yaw, slot)
            if !pathOk(path, m) { continue }
            best = (slot, path)
            bestD = d
        }
        return best
    }
    private func mouthRoom(_ slot: Slot) -> Double {
        var room = Double.infinity
        for arm in arms {
            guard let lane = arm.arrive else { continue }
            let p = lane.path.at(lane.length)
            room = min(room, hypot(slot.x - p.x, slot.z - p.z))
        }
        return room
    }
    private func arrive(_ m: Member, _ run: (slot: Slot, path: Path)) {
        m.mode = "arrive"
        m.slot = run.slot
        run.slot.by = m
        m.path = run.path
    }
    private func tryStage(_ m: Member) {
        let car = m.car
        guard let J = self.J else { return }
        if car.state != "drive" || car.pass > 0 || car.uturn != nil { return }
        if car.i != J.i || car.j != J.j { return }
        if !slots.contains(where: { $0.by == nil }) { return }
        guard let arm = arms.first(where: { $0.e == opposite(car.d) }) else { return }
        let along = (car.x - centre.x) * arm.u.x + (car.z - centre.z) * arm.u.z
        if along > ENTER_R { return }
        if taxiNear() || boxBusy() { return }
        if crewList.contains(where: { $0.mode == "arrive" }) { return }
        let laneAt = { (c: Car) in (c.x - self.centre.x) * -arm.u.z + (c.z - self.centre.z) * arm.u.x }
        var lead = Double.infinity
        for c in traffic.cars {
            if c === car || c.crashed { continue }
            let a = (c.x - centre.x) * arm.u.x + (c.z - centre.z) * arm.u.z
            if a < along && a > armHalf(arm) + 0.5 && abs(laneAt(c) - laneAt(car)) < 1.5 {
                lead = min(lead, along - a)
            }
        }
        let ahead = lead < .infinity
        for c in traffic.cars {
            if c === car || c.crashed || c.staged || c.isTaxi { continue }
            let a = (c.x - centre.x) * arm.u.x + (c.z - centre.z) * arm.u.z
            if a <= along || abs(laneAt(c) - laneAt(car)) >= 1.5 { continue }
            if c.v * c.v / (2 * hardBrake()) > a - along - CAR_LEN - 0.5 { return }
        }
        // The same for one still coming round the corner onto this road: out in the turn it is off this
        // lane's line, so the test above misses it.
        let from = cityNet.nodeById[car.lane.from]!
        func turningIn(_ c: Car) -> Bool {
            c.state == "turn" && !c.crashed && !c.staged && !c.isTaxi && c.dOut == car.d && c.i == from.gi && c.j == from.gj
        }
        func roomTo(_ c: Car) -> Double { jsHypot(c.x - car.x, c.z - car.z) - CAR_LEN - 0.5 }
        if traffic.cars.contains(where: { turningIn($0) && $0.v * $0.v / (2 * hardBrake()) > roomTo($0) }) { return }
        var run: (slot: Slot, path: Path)? = nil
        if !ahead && along < armHalf(arm) + STOP_SETBACK + 2 {
            if car.v > 3 { return }
            run = slotRun(m, car.x, car.z, car.yaw)
            if run == nil { return }
        } else {
            if arm.leave == nil || !J.sealed { return }
            if crewList.contains(where: { $0.mode == "in" && $0.arm === arm }) { return }
            if lead < 2 * TURN_R + CAR_LEN { return }
            let side = lateralOf(arm)
            let blocked = traffic.cars.contains { c in
                if c === car || c.crashed { return false }
                let a = (c.x - centre.x) * arm.u.x + (c.z - centre.z) * arm.u.z
                let l = (c.x - centre.x) * side.x + (c.z - centre.z) * side.z
                return a > armHalf(arm) && a < along + CAR_LEN && abs(l - side.off) < 2.2
            } || crewList.contains { $0.exit?.arm === arm && $0.mode != "gone" }
            if blocked { return }
            let edge = armHalf(arm) + STOP_SETBACK + 0.6
            if along - edge < max(car.v * car.v / (2 * DECEL) + 1, 2 * TURN_R + CAR_LEN) { return }
        }
        let v = car.v
        traffic.sealJunction(J.i, J.j, true)
        self.J!.sealed = true
        car.holdAt = nil
        stageCar(car, car.x, car.z, car.yaw)
        car.v = v
        m.v = v
        m.heading = car.yaw
        m.slip = 0
        m.arm = arm
        m.stuck = 0
        if let run { arrive(m, run) } else { m.mode = "in" }
        for c in traffic.cars {
            if c === car || c.crashed || c.staged { continue }
            let behind = turningIn(c) ? roomTo(c) < 10
                : c.lane === car.lane && c.state == "drive" && c.s < car.s && car.s - c.s < 14
            if behind { c.stun = max(c.stun, PULL_OUT) }
        }
    }
    private func follow(_ m: Member, _ dt: Double, vmax: Double, decel: Double, stop: Bool) -> Bool {
        let car = m.car
        let path = m.path!
        let left = path.len - path.s
        let want = stop ? min(vmax, (2 * decel * max(0, left)).squareRoot()) : vmax
        let braking = stop && want < m.v - 0.5
        m.v += max(-max(DECEL, decel) * dt, min(ARREST_ACCEL * dt, want - m.v))
        if stop && left < 0.05 { m.v = 0 }
        path.s = min(path.len, path.s + max(m.v, stop ? 0.3 : 0) * dt)
        var k = 1
        while k < path.pts.count - 1 && path.pts[k].at < path.s { k += 1 }
        let a = path.pts[k - 1]
        let b = path.pts[k]
        let f = b.at > a.at ? (path.s - a.at) / (b.at - a.at) : 1
        car.x = a.x + (b.x - a.x) * f
        car.z = a.z + (b.z - a.z) * f
        let done = path.s >= path.len
        let body = done ? path.yaw : wrap(a.body + wrap(b.body - a.body) * f)
        m.heading = body
        m.slip *= exp(-dt * 6)
        car.yaw = wrap(body + m.slip)
        car.skid = path.slide && braking
        car.v = m.v
        car.travelled += m.v * dt
        return done
    }
    private func onLine(_ m: Member, _ dt: Double, _ ox: Double, _ oz: Double, _ tx: Double, _ tz: Double, _ s: Double, _ stop: Bool) -> Bool {
        let car = m.car
        let dx = car.x - ox
        let dz = car.z - oz
        let along = dx * tx + dz * tz
        let across = dx * -tz + dz * tx
        let pull = max(-1.2, min(1.2, 0.9 * across))
        let left = s - along
        let want = stop ? min(OUT_V, (2 * 6 * max(0, left - 0.1)).squareRoot()) : OUT_V + 2
        drive(m, yawOf(tx + pull * tz, tz - pull * tx), want, dt)
        return left <= (stop ? 0.2 : 0) && abs(across) < (stop ? 1.2 : 0.6)
    }
    private func upFarSide(_ m: Member, _ dt: Double) -> Bool {
        let arm = m.arm!
        let side = lateralOf(arm)
        let ox = centre.x + side.x * side.off
        let oz = centre.z + side.z * side.off
        let edge = armHalf(arm) + STOP_SETBACK + 0.6
        return onLine(m, dt, ox + arm.u.x * 100, oz + arm.u.z * 100, -arm.u.x, -arm.u.z, 100 - edge, true)
    }
    private func drive(_ m: Member, _ desired: Double, _ wantIn: Double, _ dt: Double) {
        var want = wantIn
        let car = m.car
        car.skid = false
        let fx = cos(m.heading)
        let fz = -sin(m.heading)
        for o in crewList {
            if o === m || !o.car.staged || o.mode == "inbound" { continue }
            let dx = o.car.x - car.x
            let dz = o.car.z - car.z
            let ahead = dx * fx + dz * fz
            let across = abs(dx * fz - dz * fx)
            if ahead <= 0 || ahead > CAR_LEN + 2.5 || across > 2.2 { continue }
            want = min(want, max(0, o.v * 0.9 + (ahead - CAR_LEN - 0.6) * 2))
        }
        let off = abs(wrap(desired - m.heading))
        if off > 0.7 { want = min(want, 1.5 + 4 * max(0, 1.6 - off)) }
        m.v += max(-DECEL * dt, min(ARREST_ACCEL * dt, want - m.v))
        let rate = max(m.v, 3) / TURN_R
        let turn = max(-rate * dt, min(rate * dt, wrap(desired - m.heading)))
        m.heading = wrap(m.heading + turn)
        car.x += cos(m.heading) * m.v * dt
        car.z -= sin(m.heading) * m.v * dt
        m.slip *= exp(-dt * 6)
        car.yaw = wrap(m.heading + m.slip)
        car.v = m.v
        car.travelled += m.v * dt
    }
    @discardableResult private func handBack(_ m: Member, _ lane: Lane, _ s: Double) -> Bool {
        let car = m.car
        let to = cityNet.nodeById[lane.to]!
        let d = cityNet.dirOfLane(lane)
        let v = m.v
        if !releaseCar(car, d, to.gi, to.gj, lane.length - s) { return false }
        car.v = v
        standDown(car)
        m.mode = "gone"
        return true
    }
    private func standDown(_ car: Car) {
        tag(car, false)
        car.skid = false
        car.holdAt = nil
        car.siren = false
        car.chase = 0
        car.uturnWanted = false
        let outI = Double(taxi.i) > Double(GRID_I) / 2 ? 0 : GRID_I
        let outJ = Double(taxi.j) > Double(GRID_J) / 2 ? 0 : GRID_J
        car.route = findRoute(planOrigin(car), outI, outJ) ?? []
        car.routeOnward = nil
        car.routeConsumed = false
    }
    private func retire(_ m: Member) {
        m.car.skid = false
        m.car.staged = false
        tag(m.car, false)
        m.car.holdAt = nil
        traffic.retirePolice(m.car)
        m.slot?.by = nil
        m.mode = "gone"
    }
    private func outOfShot(_ p: Car) -> Bool {
        if let inShot { return !inShot(p.x, p.z) }
        return hypot(p.x - taxi.x, p.z - taxi.z) >= SPAWN_CLEARANCE
    }
    private func setPhase(_ phase: String) {
        state.phase = phase
        state.phaseTime = 0
    }
    private func laneClear(_ lane: Lane, _ s: Double, _ me: Member) -> Bool {
        let p = lane.path.at(s)
        return !traffic.cars.contains { c in
            !c.crashed && c !== me.car && ((c.lane === lane && c.state == "drive" && !c.staged && abs(c.s - s) < CAR_LEN * 2)
                || hypot(c.x - p.x, c.z - p.z) < 3)
        } && !crewList.contains { o in o !== me && o.mode != "gone" && o.exit?.lane === lane }
    }
    private func exitFor(_ m: Member) -> (arm: Arm, lane: Lane, s: Double, path: Path)? {
        var best: (arm: Arm, lane: Lane, s: Double, path: Path)? = nil
        var bestTurn = Double.infinity
        for arm in arms {
            guard let lane = arm.leave else { continue }
            let s = min(RELEASE_S, lane.length - STOP_SETBACK - 2)
            if s <= 0 { continue }
            let end2 = lane.path.at(s)
            let t = lane.path.tangentAt(s)
            let yaw = yawOf(t.x, t.z)
            let turn = abs(wrap(yaw - m.heading))
            if turn > OUT_TURN_MAX || turn >= bestTurn { continue }
            if !laneClear(lane, s, m) || crewList.contains(where: { $0.mode == "in" && $0.arm === arm }) { continue }
            let path = curve(m.car.x, m.car.z, m.heading, end2.x, end2.z, yaw)
            if !pathOk(path, m) { continue }
            best = (arm, lane, s, path)
            bestTurn = turn
        }
        return best
    }
    private func pullOut(_ m: Member) -> Bool {
        guard let exit = exitFor(m) else { return false }
        m.slot?.by = nil
        m.slot = nil
        m.exit = Exit(arm: exit.arm, lane: exit.lane, s: exit.s)
        m.path = exit.path
        m.mode = "out"
        return true
    }
    private func end() {
        if let J { traffic.sealJunction(J.i, J.j, false) }
        J = nil
        crewList = []
        slots = []
        figureHeld = nil
        boarderMember = nil
        state.phase = "off"
    }

    func update(_ dt: Double) {
        if state.phase == "off" { return }
        state.time += dt
        state.phaseTime += dt
        crewList = crewList.filter { m in
            let keep = m.mode == "gone" || (traffic.policeCars.contains { $0 === m.car } && !m.car.crashed)
            if !keep { m.slot?.by = nil }
            return keep
        }
        for m in crewList {
            if m.mode == "inbound" {
                if state.phase == "converge" || state.phase == "standoff" {
                    routeIn(m)
                    tryStage(m)
                }
            } else if m.mode == "in" {
                m.stuck = m.v < 0.3 ? m.stuck + dt : 0
                let there = upFarSide(m, dt) || m.stuck > STUCK
                if there && !taxiNear() && !crewList.contains(where: { $0.mode == "arrive" }) {
                    if let run = slotRun(m, m.car.x, m.car.z, m.heading) { arrive(m, run) }
                }
            } else if m.mode == "arrive" {
                if follow(m, dt, vmax: SCREECH_V, decel: SCREECH_DECEL, stop: true) {
                    m.mode = "parked"
                    m.v = 0
                    m.car.v = 0
                    if state.fanTime < 0 { state.fanTime = 0 }
                }
            } else if m.mode == "parked" {
                m.slip *= exp(-dt * 8)
                m.car.yaw = wrap(m.heading + m.slip)
                m.car.skid = false
                m.car.v = 0
            } else if m.mode == "backup" {
                if follow(m, dt, vmax: 3, decel: 6, stop: true) {
                    m.mode = "parked"
                    m.v = 0
                    m.car.v = 0
                }
            } else if m.mode == "out" {
                if follow(m, dt, vmax: OUT_V, decel: OUT_DECEL, stop: false) { handBack(m, m.exit!.lane, m.exit!.s) }
            }
        }
        if state.fanTime >= 0 { state.fanTime += dt }
        let parked = crewList.filter { $0.mode == "parked" }
        // One stood at the edge of the box with no slot it can get to is not on its way in: waited for, it held the
        // standoff until SCENE_MAX, and the robber walked off with a police car parked beside them.
        let moving = crewList.filter { $0.mode == "arrive" || ($0.mode == "in" && $0.stuck < LATE_WAIT) }
        let coming = crewList.filter { $0.mode == "inbound" }
        if let figure = figureHeld, figure.settled(), state.phase == "converge" || state.phase == "standoff" {
            figure.standing?.surrender(state.time, centre.x - figure.x, centre.z - figure.z)
        }
        if state.phase == "converge" {
            if !parked.isEmpty { setPhase("standoff") }
            // Not with one already pulling in.
            else if crewList.isEmpty || (state.time > ARREST_WAIT && crewList.allSatisfy { $0.mode == "inbound" || $0.mode == "gone" }) {
                giveUp()
                return
            }
        }
        if state.phase == "standoff" {
            let late = coming.count > 0 && state.fanTime < STANDOFF_TIME + LATE_WAIT
            if state.fanTime >= STANDOFF_TIME && !late && moving.isEmpty && (figureHeld == nil || figureHeld!.settled()) {
                for m in coming {
                    standDown(m.car)
                    m.mode = "gone"
                }
                if let figure = figureHeld, var a = parked.first {
                    for b in parked.dropFirst() {
                        a = hypot(a.car.x - figure.x, a.car.z - figure.z) <= hypot(b.car.x - figure.x, b.car.z - figure.z) ? a : b
                    }
                    boarderMember = a
                } else {
                    boarderMember = nil
                }
                if boarderMember != nil {
                    setPhase("board")
                } else {
                    figureHeld?.release(fade: true)
                    figureHeld = nil
                    setPhase("leave")
                }
            }
        }
        if state.phase == "board" {
            let m = boarderMember.flatMap { b in crewList.contains { $0 === b } && b.mode == "parked" ? b : nil }
            let t = min(1, state.phaseTime / BOARD_TIME)
            if let figure = figureHeld, let m {
                let fx = cos(m.heading)
                let fz = -sin(m.heading)
                var sx = -fz
                var sz = fx
                if (figure.x - m.car.x) * sx + (figure.z - m.car.z) * sz < 0 {
                    sx = -sx
                    sz = -sz
                }
                let dx = m.car.x - fx * 0.5 + sx * (CAR_W / 2 + 0.25) - figure.x
                let dz = m.car.z - fz * 0.5 + sz * (CAR_W / 2 + 0.25) - figure.z
                figure.standing?.board(t, dx, dz, dx - sx * 0.6, dz - sz * 0.6)
            }
            if t >= 1 || m == nil {
                figureHeld?.release(fade: false)
                figureHeld = nil
                state.arrests += 1
                setPhase("leave")
            }
        }
        if state.phase == "leave" {
            sinceLeave += dt
            for m in crewList {
                if m.mode != "gone" && m.car.staged && m.mode != "out" && outOfShot(m.car) { retire(m) }
            }
            let busy = crewList.contains { $0.mode == "out" || $0.mode == "backup" || $0.mode == "arrive" }
            if sinceLeave >= LEAVE_GAP && !busy {
                // The boarder first, the rest in the crew's order (a stable sort on one key).
                let parkedNow = crewList.filter { $0.mode == "parked" }
                let order = parkedNow.filter { $0 === boarderMember } + parkedNow.filter { $0 !== boarderMember }
                let went = order.first { pullOut($0) }
                if went != nil {
                    sinceLeave = 0
                    leaveStuck = 0
                } else if !order.isEmpty {
                    leaveStuck += dt
                    if leaveStuck > STUCK {
                        if let m = order.first(where: { pathOk(reverseLine($0, BACK_UP), $0) }) {
                            m.path = reverseLine(m, BACK_UP)
                            m.mode = "backup"
                            m.slot?.by = nil
                            m.slot = nil
                        }
                        leaveStuck = 0
                    }
                }
            }
            if !crewList.contains(where: { $0.mode != "gone" && $0.car.staged }) {
                end()
                return
            }
        }
        if state.time > SCENE_MAX {
            if let figure = figureHeld {
                figure.release(fade: true)
                figureHeld = nil
            }
            if state.phase != "leave" { setPhase("leave") }
            for m in crewList {
                if m.mode == "inbound" {
                    standDown(m.car)
                    m.mode = "gone"
                } else if m.mode != "gone" && outOfShot(m.car) { retire(m) }
            }
        }
    }
    private func giveUp() {
        figureHeld?.release(fade: true)
        figureHeld = nil
        for m in crewList {
            if m.mode == "inbound" {
                standDown(m.car)
                m.mode = "gone"
            }
        }
        if crewList.contains(where: { $0.mode != "gone" && $0.car.staged }) { setPhase("leave") }
        else { end() }
    }
    /// Drop the scene where it stands (a new run, the event cleared): staged cars are retired.
    func abandon() {
        if state.phase == "off" { return }
        for m in crewList {
            if m.mode == "gone" { continue }
            tag(m.car, false)
            m.car.holdAt = nil
            if m.car.staged { retire(m) }
        }
        figureHeld?.release(fade: false)
        end()
    }

    /// Is a scene on?
    func active() -> Bool { state.phase != "off" }
    /// The cars in it and what each is doing, for the tools.
    func crew() -> [Member] { crewList }
    /// The robber's figure while the scene has one, for the tools.
    func figure() -> XZ? { figureHeld.map { XZ(x: $0.x, z: $0.z) } }
    /// The junction it is at, or nil.
    func junction() -> (i: Int, j: Int)? { J.map { ($0.i, $0.j) } }
    /// The car the robber gave themselves up to, while the scene still has it: the police
    /// helicopter (game/policeheli.js) follows it away. Nil before the board and once it is back
    /// in traffic.
    func boarder() -> Car? {
        guard let b = boarderMember, crewList.contains(where: { $0 === b }), b.mode != "gone" else { return nil }
        return b.car
    }
}
