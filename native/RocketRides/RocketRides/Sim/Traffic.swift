import Foundation

// sim/traffic.js, the ambient model: spawning, car following, the all-way stops the signalised
// junctions run as by default (`SIGNAL.stopSigns`), the ring roads' give-way, left-turn yielding,
// full exit lanes, the turn through a junction and the pose each car is drawn at. Ported line for
// line from the JS so a seeded run traces the same; `tools/trace.mjs` and `simtrace` (Sim/Trace)
// diff the two.
//
// Not here yet, and inert in an ambient run because nothing sets them: the taxi's boost and
// everything it gates (Loco Mode's weave, the overtake, the dodge, the hops, Big Air, the drift),
// police and racers (the pass, roadblocks, the siren hold), U-turns, the pull-over, knocks and
// crashes. Their fields exist so the guards read the same as the JS; slices 3 and 5 fill them in.

let SPEED = 8.5
let STOP_SETBACK = 3.4
let STOP_DWELL = 0.8
let STOP_PATIENCE = 3.0
let ROBO_STOP_DWELL = 2.0
let RING_YIELD = 24.0
let RIGHT_ON_RED_YIELD = 15.0
let CAR_LEN = 3.4
let CAR_W = 1.7
let MIN_GAP = CAR_LEN + 1.9
let CIRCLE_OFFSET = CAR_LEN * 0.28
let CIRCLE_R = CAR_W * 0.68
let ENVELOPE = CIRCLE_R * 2
let TRUCK_LEN = 5.6
let TRUCK_W = 2.0
let TRUCK_CHANCE = 1.0 / 12
let TRUCK_SPEED = SPEED * 0.65
let TRUCK_CORNER_SPEED = TRUCK_SPEED * 0.7
let TRUCK_RIGHT_TURN_SPEED = TRUCK_CORNER_SPEED * 0.6
let ROBO_SPEED = SPEED * 0.55
let ROBO_CORNER_SPEED = ROBO_SPEED * 0.6
let ROBO_ACCEL_SCALE = 0.45
let TRUCK_PITCH_SCALE = 0.5
let TRUCK_PITCH_DAMPING_MULT = 1.8
let BUMPER_GAP = MIN_GAP - CAR_LEN
let RAM_GAP = 3.9
let YIELD_RANGE = 15.0
let TURN_WEIGHTS = [0.62, 0.24, 0.14]
let ACCEL = 6.0
let BRAKE = 17.5
let HARD_BRAKE = 2 * BRAKE
let CORNER_SPEED = SPEED * 0.7
let CHASE_CORNER_SPEED = 0.72
let CHASE_ACCEL = 15.0
let PURSUIT_ACCEL = 24.0
let PURSUIT_LIFT = 1.15
let SCATTER_SPEED = 2.0
let SCATTER_STRAIGHT_W = 0.04
let SCATTER_RANGE = 40.0
let CHASE_SPEED = 2.55
let PULLOVER_BRAKE = 0.5
let PULLOVER_RISE = 5.0
let PULLOVER_FALL = 2.2
let PULLOVER_LATERAL = 1.5
let LOOKAHEAD = 40.0
let BRAKE_ACCEL = 1.5
let BRAKE_STOP_V = 0.2
let BRAKE_LIGHT_RISE = 20.0
let BRAKE_LIGHT_FALL = 4.0
let TURN_SIGNAL_HZ = 1.1
let TURN_SIGNAL_DUTY = 0.6
let SIGNAL_LEAD = 7.0
let SIGNAL_LINGER = 0.7
let WHEELBASE = CAR_LEN * 0.6
let STEER_GAIN = 1.6
let STEER_MAX = 0.6
let STEER_EASE = 1.2
let CLASSIC_CHANCE = 1.0 / 40
let CLASSIC_MODELS = ["convertible", "westfalia"]
/// PALETTE.carBody's length, and the indices a box truck's cab may not wear (truckCabBarred).
let CAR_BODY_COUNT = 8
let TRUCK_CAB_BARRED: Set<Int> = [4]

/// LOCO_DEFAULTS. Only `brake` and `accel` reach an ambient car (through `brake()` and the scatter).
struct Loco {
    var kick = 1.25, speed = 2.6, accel = 24.0, overdriveSpeed = 4.0, overdriveAccel = 4.7, brake = 17.5
    var sway = 0.40, swayWave = 18.0, chop = 0.12, chopWave = 9.5, fade = 7.0
}

enum Hand: String { case straight, left, right }

final class Car {
    var d: Int, i: Int, j: Int, s: Double
    var lane: Lane
    var turn: Turn? = nil
    var state = "drive"
    var turnT = 0.0, turnLen = 1.0
    var entry: XZ? = nil, control: XZ? = nil, exit: XZ? = nil, hold: XZ? = nil
    var leadIn = 0.0
    var dOut: Int
    var isTruck: Bool
    var police = false, racer = false, robo = false, guest = false
    var roboPace: Double? = nil, roboDwell: Double? = nil
    var colorIndex: Int
    var model: String?
    var travelled = 0.0, prevTravelled = 0.0
    var phase: Double
    var speedFactor = 0.0
    var v = SPEED, prevV = SPEED
    var pitch = 0.0, pitchV = 0.0
    var brakeLevel = 0.0, turnLeftLevel = 0.0, turnRightLevel = 0.0
    var signalHand: Hand? = nil
    var signalT = 0.0, signalHold = 0.0
    var intentLane: String? = nil, intentTurn: String? = nil
    var boost = false, boostEasing = false, wasBoosting = false
    var lateral = 0.0, steer = 0.0, wheelAngle = 0.0, prevSteerYaw: Double
    var pass = 0.0, passing = false, passOffset = 0.0, passSlope = 0.0, passBank = 0.0, passCredit = 0.0
    var route: [Int] = []
    var routeConsumed = false
    var parked = false, braking = false, stalled = false, crashed = false, staged = false, free = false
    var holdsLine = false
    var joinBlock: String? = nil, holdAt: String? = nil
    var stun = 0.0, roadblock = 0.0
    var pullover = 0.0, pulloverSlope = 0.0
    var scatter = 0.0, chase = 0.0, pursuit = 0.0
    var ram = false, siren = false, patrol = false
    var isTaxi = false
    var instanceIndex = -1
    var x = 0.0, z = 0.0, yaw: Double
    var stopAt: (node: String, t: Double)? = nil
    var shownLift = 0.0

    init(d: Int, i: Int, j: Int, s: Double, lane: Lane, isTruck: Bool, colorIndex: Int, model: String?, phase: Double) {
        self.d = d; self.i = i; self.j = j; self.s = s; self.lane = lane
        self.dOut = d; self.isTruck = isTruck; self.colorIndex = colorIndex; self.model = model; self.phase = phase
        self.yaw = dirYaw(d); self.prevSteerYaw = dirYaw(d)
    }
}

struct TrafficStats {
    var time = 0.0, violations = 0, minGap = Double.infinity, moving = 0, waiting = 0, distance = 0.0
    var routeDesync = 0, routeRefused = 0, rightOnRed = 0, chaseOnRed = 0, uturns = 0
}

func truckPaint(_ index: Int) -> Int {
    for k in 0..<CAR_BODY_COUNT {
        let at = (index + k) % CAR_BODY_COUNT
        if !TRUCK_CAB_BARRED.contains(at) { return at }
    }
    return index
}
func classicModel(_ phase: Double, _ chance: Double) -> String? {
    if !(chance > 0) { return nil }
    let u = jsMod((phase / (Double.pi * 2)) * 997, 1)
    let k = Int((u / chance).rounded(.down))
    return k < CLASSIC_MODELS.count ? CLASSIC_MODELS[k] : nil
}
private func vehicleHalfLen(_ car: Car?) -> Double { (car?.isTruck == true ? TRUCK_LEN : CAR_LEN) / 2 }
private func followGap(_ follower: Car, _ leader: Car?) -> Double {
    follower.ram && leader?.isTaxi == true ? RAM_GAP : vehicleHalfLen(follower) + vehicleHalfLen(leader) + BUMPER_GAP
}
private func followGapFor(isTruck: Bool, _ leader: Car) -> Double {
    (isTruck ? TRUCK_LEN : CAR_LEN) / 2 + vehicleHalfLen(leader) + BUMPER_GAP
}
private func yawOf(_ t: XZ) -> Double { atan2(-t.z, t.x) }
private func lerpAngle(_ a: Double, _ b: Double, _ t: Double) -> Double {
    let delta = jsMod(b - a + .pi * 3, .pi * 2) - .pi
    return a + delta * t
}
private func bezierAt(_ p0: XZ, _ p1: XZ, _ p2: XZ, _ t: Double) -> XZ {
    let mt = 1 - t
    return XZ(x: mt * mt * p0.x + 2 * mt * t * p1.x + t * t * p2.x, z: mt * mt * p0.z + 2 * mt * t * p1.z + t * t * p2.z)
}
func steerToward(_ angle: Double, _ yaw: Double, _ prevYaw: Double, _ ds: Double, _ wheelbase: Double = WHEELBASE) -> Double {
    if !(ds > 1e-4) { return angle }
    let dYaw = jsMod(yaw - prevYaw + .pi * 3, .pi * 2) - .pi
    let target = max(-STEER_MAX, min(STEER_MAX, atan((wheelbase * dYaw) / ds) * STEER_GAIN))
    return angle + (target - angle) * min(1, ds / STEER_EASE)
}

final class Traffic {
    let net: RoadNet
    let rng: Rng
    var cars: [Car] = []
    let taxi: Car
    var stats = TrafficStats()
    var loco = Loco()
    var grip = 1.0
    var stopSigns = true
    var sealed = Set<String>()
    var closedLanes = Set<String>()
    private var indexOf: [ObjectIdentifier: Int] = [:]

    init(net: RoadNet, rng: Rng, count: Int = 24, truckChance: Double = 0, minTrucks: Int = 0, classicChance: Double = 0) {
        self.net = net; self.rng = rng
        var cars = Traffic.spawnCars(net: net, rng: rng, count: count, truckChance: truckChance, classicChance: classicChance)
        var taxiIndex = 0
        var centreDist = Double.infinity
        for k in cars.indices {
            let dist = abs(Double(cars[k].i) - Double(GRID_I) / 2) + abs(Double(cars[k].j) - Double(GRID_J) / 2)
            if dist < centreDist { centreDist = dist; taxiIndex = k }
        }
        if taxiIndex != 0 { cars.swapAt(0, taxiIndex) }
        taxi = cars[0]
        taxi.isTaxi = true
        taxi.isTruck = false
        if truckChance > 0 {
            var short = minTrucks - cars.filter { $0.isTruck }.count
            var k = cars.count - 1
            while k > 0 && short > 0 {
                if !cars[k].isTruck {
                    cars[k].isTruck = true
                    cars[k].colorIndex = truckPaint(cars[k].colorIndex)
                    short -= 1
                }
                k -= 1
            }
        }
        var ambientN = 0, truckN = 0
        for car in cars where !car.isTaxi {
            if car.isTruck { car.instanceIndex = truckN; truckN += 1 } else { car.instanceIndex = ambientN; ambientN += 1 }
        }
        self.cars = cars
    }

    static func spawnCars(net: RoadNet, rng: Rng, count: Int, truckChance: Double, classicChance: Double) -> [Car] {
        var cars: [Car] = []
        let want = count
        let attempts = count * 12
        var n = 0
        while n < attempts && cars.count < want {
            defer { n += 1 }
            let d = rng.int(0, 3)
            let alongX = isXAxis(d)
            let line = rng.int(0, alongX ? GRID_J : GRID_I)
            let seg = rng.int(0, (alongX ? GRID_I : GRID_J) - 1)
            let targetIndex = dirSign(d) > 0 ? seg + 1 : seg
            let i = alongX ? targetIndex : line
            let j = alongX ? line : targetIndex
            guard let lane = net.laneByGrid(d, i, j), !lane.degenerate else { continue }
            let t = rng.range(0.5, lane.length - 0.5)
            let s = dirSign(d) > 0 ? t : lane.length - t
            let clash = cars.contains { $0.lane === lane && abs($0.s - s) < followGapFor(isTruck: truckChance > 0, $0) + 1 }
            if clash { continue }
            let isTruck = rng.range(0, 1) < truckChance
            let rolled = rng.int(0, CAR_BODY_COUNT - 1)
            let colorIndex = isTruck ? truckPaint(rolled) : rolled
            let phase = rng.range(0, Double.pi * 2)
            cars.append(Car(d: d, i: i, j: j, s: s, lane: lane, isTruck: isTruck, colorIndex: colorIndex,
                            model: isTruck ? nil : classicModel(phase, classicChance), phase: phase))
        }
        return cars
    }

    // --- The car's capabilities ---------------------------------------------------------------------

    private func brake() -> Double { loco.brake * grip }
    private func hardBrake() -> Double { max(HARD_BRAKE, loco.brake) * grip }
    private func cruiseCapFor(_ car: Car) -> Double {
        (car.isTruck ? TRUCK_SPEED : car.robo ? ROBO_SPEED * (car.roboPace ?? 1) : SPEED)
            * (1 + (SCATTER_SPEED - 1) * car.scatter)
            * (1 + (CHASE_SPEED - 1) * car.chase)
            * (1 + (PURSUIT_LIFT - 1) * car.pursuit)
            * (1 - PULLOVER_BRAKE * car.pullover)
    }
    private func chaseAccelFor(_ car: Car) -> Double {
        (car.robo ? ROBO_ACCEL_SCALE : 1) * max(
            ACCEL + (loco.accel - ACCEL) * car.scatter,
            ACCEL + (CHASE_ACCEL - ACCEL) * car.chase + (PURSUIT_ACCEL - CHASE_ACCEL) * car.pursuit)
    }
    private func seesLeader(_ car: Car) -> Bool {
        car.passOffset < max(ENVELOPE, laneOffsetFor(car.d, car.i, car.j)) && car.passOffset > -ENVELOPE
    }
    private func outOfLane(_ car: Car) -> Bool { car.police && car.passing && !seesLeader(car) }
    private func followsLeader(_ car: Car) -> Bool { seesLeader(car) || (car.police && !car.passing) }
    private func rams(_ car: Car, _ leader: Car?) -> Bool { false }            // taxi boost only (slice 3)
    private func truckHoldsForPhantom(_ car: Car, _ leader: Car?) -> Bool { false } // likewise
    private func swingCap(_ car: Car, _ leader: Car?, _ ahead: Double) -> Double { 0 } // passing only
    private func bargesThrough(_ car: Car) -> Bool { car.boost }
    private func exitToward(_ lane: Lane, _ d: Int) -> Turn? {
        for id in lane.exits {
            let turn = net.turnById[id]!
            if net.dirOfLane(net.laneById[turn.outLane]!) == d { return turn }
        }
        return nil
    }
    private func syncGrid(_ car: Car) {
        let to = net.nodeById[car.lane.to]!
        car.i = to.gi; car.j = to.gj
        car.d = net.dirOfLane(car.lane)
    }
    private func curvedTurn(_ turn: Turn?) -> Bool { turn?.curved ?? false }
    private func isCurvedLane(_ lane: Lane) -> Bool { lane.path.kind != "line" }
    private func arcLength(_ entry: XZ, _ control: XZ, _ exit: XZ, _ turn: Turn) -> Double {
        if curvedTurn(turn) { return max(0.1, turn.path.length) }
        return max(0.1, hypot(control.x - entry.x, control.z - entry.z) + hypot(exit.x - control.x, exit.z - control.z))
    }
    private func turnPosition(_ car: Car, _ u: Double) -> XZ {
        if curvedTurn(car.turn) { return car.turn!.path.at(u * car.turn!.path.length) }
        return bezierAt(car.entry!, car.control!, car.exit!, u)
    }

    struct Approach { let signalised: Bool; let stop: Bool; let open: Bool; let yellow: Bool; let remaining: Double; let street: Int }

    private func approachSignal(_ car: Car, _ t: Double) -> Approach {
        let node = net.nodeById[car.lane.to]!
        if stopSigns && node.signal != nil {
            return Approach(signalised: false, stop: true, open: false, yellow: false, remaining: .infinity, street: car.lane.phase)
        }
        let s = net.laneSignal(car.lane, t)
        return Approach(signalised: s.signalised, stop: false, open: s.open, yellow: s.yellow, remaining: s.remaining, street: s.street)
    }
    private func taxiClearsYellow(_ car: Car, _ sig: Approach, _ distToLine: Double) -> Bool {
        if !car.isTaxi || !sig.yellow { return false }
        let clearDist = max(0, distToLine) + STOP_SETBACK + HALF_ROAD * 2
        let v = max(car.v, SPEED * 0.7)
        return clearDist / v <= sig.remaining + net.signal.yellow * 0.5
    }

    private func rollExit(_ car: Car, _ options: [Turn]) -> Turn? {
        let weighted: [(turn: Turn, w: Double)] = options.map { turn in
            let kind = turn.hand == "straight" ? 0 : turn.hand == "left" ? 2 : 1
            let w = kind == 0 && car.scatter > 0.5 ? SCATTER_STRAIGHT_W : TURN_WEIGHTS[kind]
            return (turn, closedLanes.contains(turn.outLane) ? 0 : w)
        }
        let total = weighted.reduce(0) { $0 + $1.w }
        var roll = rng.next() * total
        for option in weighted {
            roll -= option.w
            if roll <= 0 { return option.turn }
        }
        return options.first
    }
    private func intentFor(_ car: Car) -> Turn? {
        if !car.route.isEmpty { return exitToward(car.lane, car.route[0]) }
        if car.intentLane != car.lane.id {
            car.intentLane = car.lane.id
            let turn = rollExit(car, car.lane.exits.map { net.turnById[$0]! })
            car.intentTurn = turn?.id
        }
        return car.intentTurn.flatMap { net.turnById[$0] }
    }

    // --- The step -----------------------------------------------------------------------------------

    private struct Member { let car: Car; let laneS: Double }

    func update(_ dt: Double) {
        stats.time += dt
        let t = stats.time
        for (k, car) in cars.enumerated() { indexOf[ObjectIdentifier(car)] = k }
        taxi.wasBoosting = taxi.boost

        var lanes: [String: [Member]] = [:]
        var laneOrder: [String] = []
        var approaching: [String: [Car]] = [:]
        var heldAt = Set<String>()
        for car in cars where car.state == "turn" && !car.staged && !car.free {
            if car.turnT >= 0.95 || car.braking || car.roadblock > 0 { heldAt.insert("\(car.i),\(car.j)") }
        }
        func straightThrough(_ car: Car) -> Bool { car.turn?.hand == "straight" }
        for car in cars {
            if car.crashed || car.staged || car.free { continue }
            var lane = car.lane
            var laneS = car.s
            if car.state == "drive" {
                approaching[car.lane.id, default: []].append(car)
            } else if car.turnT < 0.6 {
                laneS = straightThrough(car)
                    ? car.lane.length - car.leadIn + min(car.turnT, 1) * car.turnLen
                    : car.lane.length - car.leadIn + car.turnT * (car.leadIn + 5)
            } else {
                lane = net.laneById[car.turn!.outLane]!
                laneS = straightThrough(car) ? (min(car.turnT, 1) - 1) * car.turnLen : -(1 - car.turnT) * 5
            }
            if lanes[lane.id] == nil { laneOrder.append(lane.id) }
            lanes[lane.id, default: []].append(Member(car: car, laneS: laneS))
        }
        for id in laneOrder {
            // Stable, as Array.prototype.sort is: ties keep their insertion order.
            lanes[id] = lanes[id]!.enumerated().sorted { a, b in
                a.element.laneS != b.element.laneS ? a.element.laneS > b.element.laneS : a.offset < b.offset
            }.map { $0.element }
        }
        func straightOn(_ lane: Lane) -> Turn? {
            guard let first = lane.exits.first.flatMap({ net.turnById[$0] }) else { return nil }
            return first.hand == "straight" ? first : nil
        }
        func ahead(_ lane: Lane, _ s: Double, _ range: Double) -> [(car: Car, gap: Double)] {
            var out: [(car: Car, gap: Double)] = []
            var base = -s
            var cur = lane
            for _ in 0...2 {
                for m in lanes[cur.id] ?? [] {
                    let gap = base + m.laneS
                    if gap > 0 && gap <= range { out.append((m.car, gap)) }
                }
                guard let turn = straightOn(cur) else { break }
                base += cur.length + turn.length
                if base > range { break }
                cur = net.laneById[turn.outLane]!
            }
            return out.enumerated().sorted { a, b in
                a.element.gap != b.element.gap ? a.element.gap < b.element.gap : a.offset < b.offset
            }.map { $0.element }
        }
        var leaderDist: [ObjectIdentifier: Double] = [:]
        var leaderOf: [ObjectIdentifier: Car] = [:]
        for id in laneOrder {
            let members = lanes[id]!
            var front: Member? = nil
            for behind in members {
                if let front {
                    let gap = front.laneS - behind.laneS
                    if behind.car.state == "drive" && front.car.state == "drive" && !outOfLane(behind.car) && gap < stats.minGap {
                        stats.minGap = gap
                    }
                    leaderDist[ObjectIdentifier(behind.car)] = gap
                    leaderOf[ObjectIdentifier(behind.car)] = front.car
                } else if let next = ahead(net.laneById[id]!, behind.laneS, LOOKAHEAD).first(where: { !outOfLane($0.car) }) {
                    leaderDist[ObjectIdentifier(behind.car)] = next.gap
                    leaderOf[ObjectIdentifier(behind.car)] = next.car
                }
                if !outOfLane(behind.car) { front = behind }
            }
        }
        func exitLaneFull(_ car: Car, _ exitLane: Lane) -> Bool {
            (lanes[exitLane.id] ?? []).contains { m in
                if m.car === car || m.car.state != "drive" { return false }
                let clearance = followGap(car, m.car) * (car.boost ? 1 : 1.5)
                return abs(m.laneS) < clearance
            }
        }
        func leftYieldBlocked(_ car: Car) -> Bool {
            let facing = net.laneByGrid(opposite(car.d), car.i, car.j)
            let oncoming = facing.flatMap { approaching[$0.id] } ?? []
            return oncoming.contains { other in
                if other.holdsLine && other.v < 0.05 { return false }
                let otherDist = other.lane.length - other.s
                return otherDist >= 0 && otherDist < YIELD_RANGE
            }
        }
        func joinsBlock(_ car: Car) -> Bool {
            car.joinBlock != nil && car.joinBlock == "\(car.i),\(car.j)" && heldAt.contains(car.joinBlock!)
        }
        func sealedFor(_ car: Car) -> Bool {
            let key = "\(car.i),\(car.j)"
            return (sealed.contains(key) && !bargesThrough(car)) || car.holdAt == key
        }
        func entryRefused(_ car: Car) -> Bool {
            if bargesThrough(car) { return false }
            if heldAt.contains("\(car.i),\(car.j)") && !joinsBlock(car) { return true }
            if sealedFor(car) { return true }
            if let routed = car.route.isEmpty ? nil : exitToward(car.lane, car.route[0]) {
                if routed.hand == "left" && leftYieldBlocked(car) { return true }
                return exitLaneFull(car, net.laneById[routed.outLane]!)
            }
            return car.lane.exits.allSatisfy { exitLaneFull(car, net.laneById[net.turnById[$0]!.outLane]!) }
        }
        func streetIsClear(_ car: Car, _ street: Int, _ clearance: Double) -> Bool {
            let node = net.nodeById[car.lane.to]!
            for laneId in node.inbound {
                guard let lane = net.laneById[laneId], lane.phase == street else { continue }
                for other in approaching[lane.id] ?? [] {
                    let gap = other.lane.length - other.s
                    if gap >= 0 && gap < clearance { return false }
                }
            }
            return true
        }
        func stopSignClear(_ car: Car) -> Bool {
            let node = net.nodeById[car.lane.to]!
            if let at = car.stopAt, at.node != node.id { car.stopAt = nil }
            if car.v > 0.05 { return false }
            if car.stopAt == nil { car.stopAt = (node.id, t) }
            let dwell = car.police || car.racer ? 0 : car.robo ? (car.roboDwell ?? ROBO_STOP_DWELL) : STOP_DWELL
            if t - car.stopAt!.t < dwell { return false }
            let street = car.lane.phase
            for other in cars {
                if other === car || other.crashed || other.staged { continue }
                if other.state != "turn" || other.turn?.node != node.id { continue }
                if net.laneById[other.turn!.inLane]?.phase != street { return false }
            }
            for laneId in node.inbound {
                guard let lane = net.laneById[laneId], lane.phase != street else { continue }
                var front: Car? = nil
                for other in approaching[lane.id] ?? [] where front == nil || other.s > front!.s { front = other }
                let since = (front?.stopAt?.node == node.id) ? front!.stopAt!.t : .infinity
                if t - since > STOP_DWELL + STOP_PATIENCE { continue }
                if since < car.stopAt!.t { return false }
                if since == car.stopAt!.t && indexOf[ObjectIdentifier(front!)]! < indexOf[ObjectIdentifier(car)]! { return false }
            }
            return true
        }
        func ringGapClear(_ car: Car) -> Bool {
            streetIsClear(car, net.nodeById[car.lane.to]!.priorityStreet, RING_YIELD)
        }

        // The scatter eases back to zero: nothing flees in an ambient run (no boosting taxi, no chase).
        for car in cars {
            let target = 0.0
            car.scatter += (target - car.scatter) * min(1, dt * (target > car.scatter ? 12 : 1.2))
        }

        stats.moving = 0
        stats.waiting = 0
        for car in cars {
            if car.crashed || car.staged || car.free { continue }
            if !car.isTaxi && (car.stun > 0 || car.roadblock > 0 || car.braking) {
                car.stun = max(0, car.stun - dt)
                car.roadblock = max(0, car.roadblock - dt)
                car.braking = car.stun > 0 || car.roadblock > 0
            }
            let pulloverTarget = 0.0
            let before = car.pullover
            car.pullover += (pulloverTarget - car.pullover) * min(1, dt * (pulloverTarget > car.pullover ? PULLOVER_RISE : PULLOVER_FALL))
            let pulloverStep = (car.pullover - before) * -PULLOVER_LATERAL
            let pulloverDs = car.state == "drive" ? car.v * dt : 0
            car.pulloverSlope = pulloverDs > 1e-4 ? pulloverStep / pulloverDs : 0
            if car.stalled { car.braking = true }

            if car.state == "drive" {
                let holdS = car.lane.length - STOP_SETBACK
                let distToLine = holdS - car.s
                var allowed = Double.infinity
                var stopRoom = Double.infinity
                let sig = approachSignal(car, t)
                if !sig.open && !taxiClearsYellow(car, sig, distToLine) {
                    allowed = min(allowed, max(0, distToLine))
                    stopRoom = min(stopRoom, max(0, distToLine))
                }
                var leadCap = Double.infinity
                let leaderCar = leaderOf[ObjectIdentifier(car)]
                let ahead2 = followsLeader(car) && !rams(car, leaderCar) && !truckHoldsForPhantom(car, leaderCar)
                    ? leaderDist[ObjectIdentifier(car)] : nil
                if let ahead2 {
                    let gap = followGap(car, leaderCar)
                    let room = max(0, ahead2 - gap)
                    allowed = min(allowed, room)
                    leadCap = max((leaderCar?.v ?? 0) + sqrt(2 * brake() * room), swingCap(car, leaderCar, ahead2))
                }
                if distToLine <= car.v * car.v / (2 * brake()) + 2 && entryRefused(car) {
                    allowed = min(allowed, max(0, distToLine))
                    stopRoom = min(stopRoom, max(0, distToLine))
                }
                if car.parked {
                    if !car.route.isEmpty { car.parked = false } else { allowed = 0; stopRoom = 0 }
                }
                let cruiseCap = cruiseCapFor(car)
                let topSpeed = cruiseCap
                let accel = chaseAccelFor(car)
                let desired = car.braking ? 0 : min(topSpeed, leadCap, sqrt(2 * brake() * max(0, stopRoom)))
                car.v = desired > car.v ? min(desired, car.v + accel * dt) : max(desired, car.v - (car.braking ? hardBrake() : brake()) * dt)
                var step = min(car.v * dt, max(0, allowed))
                if stopRoom < 0.05 { step = max(0, allowed); car.v = 0 }
                if distToLine - step <= 0 {
                    let arrive = approachSignal(car, t)
                    var green: Bool
                    var viaRightOnRed = false
                    let held = (heldAt.contains("\(car.i),\(car.j)") && !bargesThrough(car) && !joinsBlock(car)) || sealedFor(car)
                    if arrive.stop {
                        green = stopSignClear(car) && !held
                    } else if !arrive.signalised {
                        green = (arrive.open || ringGapClear(car)) && !held
                    } else {
                        green = (arrive.open || taxiClearsYellow(car, arrive, distToLine)) && !held
                        let rightTurn = exitToward(car.lane, rightOf(car.d))
                        if !green && !held, let rightTurn, !closedLanes.contains(rightTurn.outLane),
                           streetIsClear(car, arrive.street, RIGHT_ON_RED_YIELD) {
                            viaRightOnRed = true
                        }
                    }
                    if !green && joinsBlock(car) { green = true; viaRightOnRed = false }
                    var chosen: Turn? = nil
                    var vetoed = false
                    if viaRightOnRed {
                        let turn = exitToward(car.lane, rightOf(car.d))
                        let indicatingLeft = car.route.isEmpty && car.signalHand == .left
                        if let turn, !indicatingLeft, car.route.isEmpty || car.route[0] == rightOf(car.d) {
                            chosen = turn
                            if !car.route.isEmpty { car.routeConsumed = true }
                        }
                    } else if green {
                        let options = car.lane.exits.map { net.turnById[$0]! }
                        let routed = car.route.isEmpty ? nil
                            : options.first { net.dirOfLane(net.laneById[$0.outLane]!) == car.route[0] }
                        if let routed {
                            chosen = routed
                            car.routeConsumed = true
                        } else {
                            if !car.route.isEmpty { stats.routeDesync += 1; car.route.removeAll() }
                            let intent = car.scatter > 0.5 ? nil : intentFor(car)
                            chosen = intent != nil && !closedLanes.contains(intent!.outLane) ? intent : rollExit(car, options)
                        }
                        if !bargesThrough(car) {
                            if chosen?.hand == "left" && leftYieldBlocked(car) { chosen = nil; vetoed = true }
                            if let c = chosen, exitLaneFull(car, net.laneById[c.outLane]!) { chosen = nil; vetoed = true }
                        }
                    }
                    guard let chosen else {
                        car.routeConsumed = false
                        if vetoed { car.intentLane = nil }
                        car.s = holdS - 0.02
                        car.v = max(0, car.v - brake() * dt)
                        car.speedFactor = car.v / SPEED
                        stats.waiting += 1
                        continue
                    }
                    if car.routeConsumed { car.route.removeFirst(); car.routeConsumed = false }
                    if viaRightOnRed { stats.rightOnRed += 1 }
                    else if arrive.signalised && !arrive.open && !taxiClearsYellow(car, arrive, distToLine) { stats.violations += 1 }
                    let exitLane = net.laneById[chosen.outLane]!
                    car.turn = chosen
                    car.entry = car.lane.path.at(car.lane.length)
                    car.exit = exitLane.path.at(0)
                    car.control = chosen.control
                    car.dOut = net.dirOfLane(exitLane)
                    car.turnT = 0
                    car.hold = car.lane.path.at(holdS)
                    car.leadIn = STOP_SETBACK
                    car.turnLen = car.leadIn + arcLength(car.entry!, car.control!, car.exit!, chosen)
                    car.turnT = min(0.999, max(0, min(step, step - distToLine)) / car.turnLen)
                    car.state = "turn"
                    car.stopAt = nil
                    stats.moving += 1
                    continue
                }
                car.s += step
                car.travelled += step
                car.speedFactor = car.v / SPEED
                stats.distance += step
                if step > 1e-4 { stats.moving += 1 } else { stats.waiting += 1 }
            } else {
                let turn = car.turn!
                let straightOn2 = turn.hand == "straight"
                let cruise = cruiseCapFor(car)
                let straightTop = cruise
                let isRight = turn.hand == "right"
                let chaseTurn = CORNER_SPEED + (cruise * CHASE_CORNER_SPEED - CORNER_SPEED) * car.chase
                let boostTurn = car.isTruck ? (isRight ? TRUCK_RIGHT_TURN_SPEED : TRUCK_CORNER_SPEED)
                    : car.robo ? ROBO_CORNER_SPEED * (car.roboPace ?? 1) : chaseTurn
                var target = straightOn2 ? straightTop : boostTurn
                let leaderCar = leaderOf[ObjectIdentifier(car)]
                let lead = followsLeader(car) && !rams(car, leaderCar) && !truckHoldsForPhantom(car, leaderCar) ? leaderCar : nil
                if let lead, let leadGap = leaderDist[ObjectIdentifier(car)] {
                    let room = max(0, leadGap - followGap(car, lead))
                    target = min(target, max(lead.v + sqrt(2 * brake() * room), swingCap(car, lead, leadGap)))
                }
                if car.braking { target = 0 }
                let accel = chaseAccelFor(car)
                car.v = car.v > target ? max(target, car.v - (car.braking ? hardBrake() : brake()) * dt) : min(target, car.v + accel * dt)
                car.turnT += car.v * dt / car.turnLen
                car.travelled += car.v * dt
                car.speedFactor = car.v / SPEED
                if car.turnT < 1 { stats.distance += SPEED * dt }
                if car.turnT >= 1 {
                    let exitLane = net.laneById[turn.outLane]!
                    let blocked = (lanes[exitLane.id] ?? []).contains { m in
                        if m.car === car || m.car.state != "drive" { return false }
                        return m.laneS > -0.1 && m.laneS < followGap(car, m.car)
                    }
                    if blocked && !bargesThrough(car) {
                        car.turnT = 0.999
                        stats.waiting += 1
                        continue
                    }
                    car.lane = exitLane
                    car.s = min((car.turnT - 1) * car.turnLen, exitLane.length)
                    car.turn = nil
                    syncGrid(car)
                    car.state = "drive"
                    car.turnT = 0
                }
                stats.moving += 1
            }
        }

        // The pose, and what the car's lamps say.
        for car in cars {
            if car.crashed || car.staged || car.free { continue }
            if car.state == "drive" {
                let p = car.lane.path.at(car.s)
                car.x = p.x; car.z = p.z
                car.yaw = yawOf(car.lane.path.tangentAt(car.s))
            } else {
                let travelled = min(car.turnT, 1) * car.turnLen
                if travelled < car.leadIn {
                    let u = travelled / car.leadIn
                    if isCurvedLane(car.lane) {
                        let s = car.lane.length - car.leadIn + travelled
                        let p = car.lane.path.at(s)
                        car.x = p.x; car.z = p.z
                        car.yaw = yawOf(car.lane.path.tangentAt(s))
                    } else {
                        car.x = car.hold!.x + (car.entry!.x - car.hold!.x) * u
                        car.z = car.hold!.z + (car.entry!.z - car.hold!.z) * u
                        car.yaw = dirYaw(car.d)
                    }
                } else {
                    let u = (travelled - car.leadIn) / (car.turnLen - car.leadIn)
                    let p = turnPosition(car, u)
                    car.x = p.x; car.z = p.z
                    if curvedTurn(car.turn) { car.yaw = yawOf(car.turn!.path.tangentAt(u * car.turn!.path.length)) }
                    else { car.yaw = lerpAngle(dirYaw(car.d), dirYaw(car.dOut), u) }
                }
            }
            let lateral = car.lateral + car.passOffset
            if abs(lateral) > 0.001 {
                car.x -= sin(car.yaw) * lateral
                car.z -= cos(car.yaw) * lateral
            }
            let steer = car.steer + (car.passSlope != 0 ? atan(car.passSlope) : 0) + (car.pulloverSlope != 0 ? atan(car.pulloverSlope) : 0)
            if steer != 0 { car.yaw += steer }
            let ds = car.travelled - car.prevTravelled + car.passCredit
            car.prevTravelled = car.travelled
            car.wheelAngle = steerToward(car.wheelAngle, car.yaw, car.prevSteerYaw, ds)
            car.prevSteerYaw = car.yaw

            let accel = dt > 1e-6 ? (car.v - car.prevV) / dt : 0
            car.prevV = car.v
            let brakeTarget = accel < -BRAKE_ACCEL || car.v < BRAKE_STOP_V ? 1.0 : 0.0
            car.brakeLevel += (brakeTarget - car.brakeLevel) * min(1, dt * (brakeTarget > car.brakeLevel ? BRAKE_LIGHT_RISE : BRAKE_LIGHT_FALL))
            var hand: Hand?
            if car.state == "turn" {
                hand = car.turn != nil && car.turn!.hand != "straight" ? Hand(rawValue: car.turn!.hand) : nil
            } else if !car.parked && car.lane.length - STOP_SETBACK - car.s <= SIGNAL_LEAD {
                let intent = intentFor(car)
                hand = intent != nil && intent!.hand != "straight" ? Hand(rawValue: intent!.hand) : nil
            } else {
                hand = nil
            }
            if hand != nil { car.signalHold = SIGNAL_LINGER }
            else if car.signalHold > 0 {
                car.signalHold = max(0, car.signalHold - dt)
                hand = car.signalHand
            }
            if hand != car.signalHand { car.signalHand = hand; car.signalT = 0 }
            let lit = hand != nil && jsMod(car.signalT * TURN_SIGNAL_HZ, 1) < TURN_SIGNAL_DUTY
            car.signalT = hand == nil ? 0 : car.signalT + dt
            car.turnLeftLevel = lit && hand == .left ? 1 : 0
            car.turnRightLevel = lit && hand == .right ? 1 : 0
            let pitchScale = car.isTruck ? TRUCK_PITCH_SCALE : 1
            let targetPitch = max(-0.13, min(0.13, accel * 0.014 * pitchScale))
            let pitchDamping = car.isTruck ? 6 * TRUCK_PITCH_DAMPING_MULT : 6
            car.pitchV += ((targetPitch - car.pitch) * 60 - car.pitchV * pitchDamping) * dt
            car.pitch += car.pitchV * dt
        }
    }

    func warmup(_ seconds: Double, step: Double = 1.0 / 60) {
        var elapsed = 0.0
        while elapsed < seconds { update(step); elapsed += step }
    }
}
