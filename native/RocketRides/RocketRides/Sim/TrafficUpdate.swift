import Foundation
import simd

// sim/traffic.js `update`, in the JS's order: the priority junction and siren hold, the taxi's
// kick and weave, lane membership and leaders, the truck scan, the taxi's pass, the cops' pass and
// brake checks, the racers, the scatter, the lane blocks, the drive/turn step, then the pose.
// Each JS block is one method here so the type checker sees them one at a time.

extension Traffic {
    /// Who holds which junction this frame: the chasing patrol, the race's rival, and an engine on a call, which
    /// gets the junction after its next one too. The reasons and the measurements are in traffic.js.
    private func takeSirenHolds(_ dt: Double) {
        sirenHolds = []
        func holdFor(_ car: Car) {
            if car.crashed || car.state != "drive" { return }
            if car.lane.length - car.s > SIREN_HOLD_REACH { return }
            if priorityCovers(car.i, car.j) || sirenHoldAt(car.i, car.j) != nil { return }
            let left = car.onCall && !car.route.isEmpty && car.route[0] == leftOf(car.d)
            sirenHolds.append(SirenHold(i: car.i, j: car.j, axis: isXAxis(car.d) ? "x" : "z", block: left ? opposite(car.d) : nil, car: car))
        }
        for cop in policeCars where cop.patrol && cop.siren { holdFor(cop) }
        for car in cars where car.onCall { car.callStood = car.v < 0.1 ? car.callStood + dt : 0 }
        func calling(_ car: Car) -> Bool { car.onCall && !car.route.isEmpty && car.callStood < CALL_PATIENCE }
        for car in cars {
            if car.racer || calling(car) { holdFor(car) }
            // Kept until it is out of the box.
            if car.onCall, car.state == "turn", !car.crashed, !priorityCovers(car.i, car.j), sirenHoldAt(car.i, car.j) == nil {
                sirenHolds.append(SirenHold(i: car.i, j: car.j, axis: isXAxis(car.d) ? "x" : "z", block: car.turn?.hand == "left" ? opposite(car.d) : nil, car: car))
            }
        }
        for car in cars {
            if !calling(car) || car.crashed { continue }
            let turning = car.state == "turn"
            let at = turning ? 0 : 1   // the turn it makes there, in its route: a turn is off it once begun
            if car.route.count <= at { continue }
            guard let turn = turning ? car.turn : exitToward(net, car.lane, car.route[0]),
                  let lane = net.laneById[turn.outLane], let to = net.nodeById[lane.to] else { continue }
            let toTurn = turning ? (1 - car.turnT) * car.turnLen : car.lane.length - car.s + 2 * HALF_ROAD
            if toTurn + lane.length > SIREN_HOLD_REACH { continue }
            if priorityCovers(to.gi, to.gj) || sirenHoldAt(to.gi, to.gj) != nil { continue }
            let d = net.dirOfLane(lane)
            sirenHolds.append(SirenHold(i: to.gi, j: to.gj, axis: isXAxis(d) ? "x" : "z", block: car.route[at] == leftOf(d) ? opposite(d) : nil, car: car))
        }
    }

    func update(_ dt: Double) {
        stats.time += dt
        let t = stats.time
        for (k, car) in cars.enumerated() { car.index = k; car.leadGap = nil; car.leader = nil; car.fleeing = false }
        let taxiActive = !taxi.crashed && !taxi.staged && !taxi.free
        let taxiTurningLeft = !taxi.route.isEmpty && taxi.route[0] == leftOf(taxi.d)
        setPriorityJunction(taxiActive && (taxi.boost || onDriftLaunch(taxi))
            ? PriorityJunction(i: taxi.i, j: taxi.j, axis: isXAxis(taxi.d) ? "x" : "z", block: taxiTurningLeft ? opposite(taxi.d) : nil)
            : nil)
        takeSirenHolds(dt)
        if taxiActive && taxi.boost && !taxi.wasBoosting {
            taxi.v = max(taxi.v, SPEED * loco.kick)
        }
        taxi.wasBoosting = taxi.boost
        sirenRun = taxi.fakeSiren && !taxi.crashed && !taxi.staged && taxi.v > SIREN_MIN_V
            ? SirenRun(x: taxi.x, z: taxi.z, fx: cos(taxi.yaw), fz: -sin(taxi.yaw)) : nil
        if taxiActive { taxiWeave(dt) }
        buildLanes()
        findLeaders()
        scanTruck(taxiActive)
        if taxiActive { taxiPass(dt) }
        policePass(dt, t, taxiActive)
        racerPass(dt, t)
        scatterStep(dt, taxiActive)
        drive(dt, t)
        render(dt, t)
    }

    /// Is the taxi's fake siren asking this car to pull over? One rule: a car on the taxi's street, ahead of it, going either
    /// way. Not a truck, a car in a junction or on a bridge, a cop, or one in the middle of somebody's scene.
    private func sirenAsks(_ car: Car) -> Bool {
        guard let run = sirenRun else { return false }
        if car.isTaxi || car.isTruck || car.police || car.racer || car.gloved || car.uturn != nil || (car.guest && !car.robo)
            || car.crashed || car.staged || car.state != "drive" || car.holdsLine { return false }
        let dx = car.x - run.x, dz = car.z - run.z
        if abs(dx) + abs(dz) > SIREN_RANGE * 1.42 { return false }
        if let banks = riverBanks(), car.z > banks.z0 - CAR_LEN, car.z < banks.z1 + CAR_LEN, !isXAxis(car.d) { return false }
        let t = car.lane.path.tangentAt(car.s)
        let h = hypot(t.x, t.z)
        let l = h != 0 ? h : 1
        let on = (run.fx * t.x + run.fz * t.z) / l
        if abs(on) < SIREN_COS { return false }
        let ahead = ((dx * t.x + dz * t.z) / l) * jsSign(on)
        if ahead > SIREN_RANGE || ahead < -SIREN_PAST { return false }
        return abs(dx * t.z - dz * t.x) / l < 2 * (isXAxis(car.d) ? halfRoadX(car.j) : halfRoadZ(car.i))
    }
    /// Move `car` toward the kerb while it is asked to, and back out as it drives on.
    private func stepAside(_ car: Car, _ dt: Double) {
        if car.state != "drive" { car.asideT = 0 }
        else if sirenAsks(car) { car.asideT = SIREN_HOLD }
        else { car.asideT = max(0, car.asideT - dt) }
        let over = car.asideT > 0
        if !over && car.aside < 0.001 {
            car.aside = 0; car.asideV = 0; car.asideSlope = 0
            return
        }
        let w = over ? SIREN_OVER : SIREN_BACK
        let step = over ? dt : dt * min(1, car.v / 4)
        if step > 0 {
            car.asideV += (w * w * ((over ? 1 : 0) - car.aside) - 2 * w * car.asideV) * step
            let to = max(0, min(1, car.aside + car.asideV * step))
            car.asideSlope = (-(to - car.aside) * SIREN_LATERAL) / (max(car.v, SIREN_STEER_V) * dt)
            car.aside = to
        } else { car.asideSlope = 0 }
    }

    /// The Loco weave and the stick's nudge inside the lane.
    private func taxiWeave(_ dt: Double) {
        if taxi.state == "drive" {
            let ds = taxi.v * dt
            taxi.swervePhase += ds
            let delta = (taxi.boost && taxi.dodgeLateral == nil ? 1 : 0) - taxi.swerve
            taxi.swerve += jsSign(delta) * min(abs(delta), ds / loco.fade)
        } else if taxi.dodgeLateral != nil && taxi.swerve > 0 {
            taxi.swerve = max(0, taxi.swerve - taxi.v * dt / loco.fade)
        }
        let wave = locoWeave(taxi.swervePhase)
        var nudgeSlope = 0.0
        if taxi.state == "drive" {
            let ds = taxi.v * dt
            let want = max(-1, min(1, taxi.stickNudge ?? 0)) * NUDGE_MAX
            let before = taxi.nudge
            taxi.nudge = before + (want - before) * min(1, ds / NUDGE_EASE)
            nudgeSlope = ds > 1e-4 ? (taxi.nudge - before) / ds : 0
        }
        // Running the fake siren it keeps to the middle, off the kerb side its weave would take it to.
        let mid = taxi.sirenMid, wants = sirenRun != nil ? 1.0 : 0.0
        taxi.sirenMid = mid + jsSign(wants - mid) * min(abs(wants - mid), taxi.v * dt / loco.fade)
        taxi.lateral = taxi.swerve * wave.lateral * (1 - 0.65 * mid) + SIREN_MID * mid * (1 - passEase(taxi.pass)) + taxi.nudge
        let slope = taxi.state == "drive" ? taxi.swerve * wave.slope * (1 - 0.65 * mid) + nudgeSlope : 0
        taxi.steer += (atan(slope) - taxi.steer) * min(1, dt / 0.1)
    }

    private func straightThrough(_ car: Car) -> Bool { car.turn?.hand == "straight" }

    /// `lanes`, `approaching`, `heldAt`: who is on which lane this frame, front to back.
    private func buildLanes() {
        lanes.removeAll(keepingCapacity: true)
        laneOrder.removeAll(keepingCapacity: true)
        approaching.removeAll(keepingCapacity: true)
        heldAt.removeAll(keepingCapacity: true)
        for car in cars where car.state == "turn" && !car.staged && !car.free {
            if car.turnT >= 0.95 || car.braking || car.roadblock > 0 { heldAt.insert("\(car.i),\(car.j)") }
        }
        for car in cars {
            // One the monster wheels flattened gets up and drives on from there: the cars behind it wait, and no junction does.
            if (car.crashed && !car.flat) || car.staged || (car.free && !freeInLane(car)) { continue }
            var lane = car.lane
            var laneS = car.s
            if car.free {
            } else if car.state == "drive" {
                if !car.flat { approaching[car.lane.id, default: []].append(car) }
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
    }
    private func straightOn(_ lane: Lane) -> Turn? {
        guard let first = lane.exits.first.flatMap({ net.turnById[$0] }) else { return nil }
        return first.hand == "straight" ? first : nil
    }
    /// Everyone ahead of `s` on `lane` and up to two lanes straight on, nearest first.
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
        if out.count < 2 { return out }
        return out.enumerated().sorted { a, b in
            a.element.gap != b.element.gap ? a.element.gap < b.element.gap : a.offset < b.offset
        }.map { $0.element }
    }
    private func findLeaders() {
        for id in laneOrder {
            let members = lanes[id]!
            // `standing` is the nearest that is neither flat nor up on the kerb for the fake siren, which is all the
            // taxi follows: it goes over the first and past the second.
            var inLane: Member? = nil, standing: Member? = nil
            for behind in members {
                let front = behind.car.isTaxi ? standing : inLane
                if let front {
                    let gap = front.laneS - behind.laneS
                    if behind.car.state == "drive" && front.car.state == "drive" && !outOfLane(behind.car) && gap < stats.minGap {
                        stats.minGap = gap
                    }
                    behind.car.leadGap = gap
                    behind.car.leader = front.car
                } else if let next = ahead(net.laneById[id]!, behind.laneS, LOOKAHEAD).first(where: { !outOfLane($0.car) && !(behind.car.isTaxi && ($0.car.flat || asideNow($0.car))) }) {
                    behind.car.leadGap = next.gap
                    behind.car.leader = next.car
                }
                if !outOfLane(behind.car) {
                    inLane = behind
                    if !behind.car.flat && !asideNow(behind.car) { standing = behind }
                }
            }
        }
    }
    func exitLaneFull(_ car: Car, _ exitLane: Lane) -> Bool {
        (lanes[exitLane.id] ?? []).contains { m in
            if m.car === car || m.car.state != "drive" || (car.isTaxi && asideNow(m.car)) { return false }
            let clearance = followGap(car, m.car) * (car.boost || (car.onCall && m.car.v > 3) ? 1 : 1.5)
            return abs(m.laneS) < clearance
        }
    }
    /// Stopped at its line with a left next on its route.
    private func standingLeft(_ car: Car) -> Bool {
        car.v < 0.05 && car.state == "drive" && !car.route.isEmpty && car.lane.length - car.s < STOP_SETBACK + 0.1
            && exitToward(net, car.lane, car.route[0])?.hand == "left"
    }
    /// Is anything in the box ahead turning across `car`, and still going to be there in `within` seconds?
    private func crossingFor(_ car: Car, _ within: Double = 0) -> Bool {
        cars.contains { other in
            other !== car && !other.crashed && other.state == "turn" && other.i == car.i && other.j == car.j && other.d != car.d
                && !(car.onCall && other.d == opposite(car.d) && other.turn?.hand != "left" && car.route.first != leftOf(car.d))
                && (1 - other.turnT) * other.turnLen >= other.v * within
        }
    }
    func leftYieldBlocked(_ car: Car) -> Bool {
        if car.boost && priorityCovers(car.i, car.j) {
            return cars.contains { other in
                other !== car && other.state == "turn" && other.i == car.i && other.j == car.j && !other.crashed && other.d == opposite(car.d)
            }
        }
        if car.onCall, let h = sirenHoldAt(car.i, car.j), h.car === car { return false }
        let facing = net.laneByGrid(opposite(car.d), car.i, car.j)
        let oncoming = facing.flatMap { approaching[$0.id] } ?? []
        return oncoming.contains { other in
            if other.holdsLine && other.v < 0.05 { return false }
            // Two routed lefts facing each other would yield for good: the first in the fleet's order goes.
            if standingLeft(other), standingLeft(car),
               let mine = cars.firstIndex(where: { $0 === car }), let theirs = cars.firstIndex(where: { $0 === other }), mine < theirs { return false }
            let otherDist = other.lane.length - other.s
            return otherDist >= 0 && otherDist < YIELD_RANGE
        }
    }
    func bargesThrough(_ car: Car) -> Bool { car.boost || onDriftLaunch(car) }
    func joinsBlock(_ car: Car) -> Bool {
        car.joinBlock != nil && car.joinBlock == "\(car.i),\(car.j)" && heldAt.contains(car.joinBlock!)
    }
    func sealedFor(_ car: Car) -> Bool {
        let key = "\(car.i),\(car.j)"
        return (sealed.contains(key) && !bargesThrough(car)) || car.holdAt == key
    }
    /// retakeCrossing: the late turn, swapping the exit while the car is still on its lead-in.
    private func retakeCrossing(_ car: Car) {
        let late = car.lateTurn!
        car.lateTurn = nil
        guard let turn = car.turn else { return }
        if car.hopBig && car.hopFrom != nil { return }
        let travelled = min(car.turnT, 1) * car.turnLen
        if travelled >= car.leadIn { return }
        guard let first = late.route.first, let next = exitToward(net, car.lane, first) else { return }
        if next === turn || next.hand == turn.hand || closedLanes.contains(next.outLane) { return }
        let exitLane = net.laneById[next.outLane]!
        if !bargesThrough(car) && !late.force {
            if next.hand == "left" && leftYieldBlocked(car) { return }
            if exitLaneFull(car, exitLane) { return }
        }
        car.turn = next
        car.exit = exitLane.path.at(0)
        car.control = next.control
        car.dOut = net.dirOfLane(exitLane)
        car.turnLen = car.leadIn + arcLength(car.entry!, car.control!, car.exit!, next)
        car.turnT = travelled / car.turnLen
        car.route = Array(late.route.dropFirst())
        car.routeOnward = late.onward
        car.routeConsumed = false
    }
    func entryRefused(_ car: Car) -> Bool {
        if bargesThrough(car) { return false }
        if car.onCall, let h = sirenHoldAt(car.i, car.j), h.car === car,
           crossingFor(car, (car.lane.length - STOP_SETBACK - car.s) / max(car.v, 1)) { return true }
        if heldAt.contains("\(car.i),\(car.j)") && !joinsBlock(car) { return true }
        if sealedFor(car) { return true }
        if let routed = car.route.isEmpty ? nil : exitToward(net, car.lane, car.route[0]) {
            if routed.hand == "left" && leftYieldBlocked(car) { return true }
            return exitLaneFull(car, net.laneById[routed.outLane]!)
        }
        return car.lane.exits.allSatisfy { exitLaneFull(car, net.laneById[net.turnById[$0]!.outLane]!) }
    }
    func oncomingClearFor(_ car: Car, _ sight: Double, _ lateral: Double, _ turningIn: Bool = false) -> Bool {
        let sign = dirSign(car.d)
        let facing = opposite(car.d)
        for other in cars {
            if other === car || other.crashed { continue }
            let coming = other.d == facing || (turningIn && other.state == "turn" && other.dOut == facing)
            if !coming { continue }
            let along2 = isXAxis(car.d) ? (other.x - car.x) * sign : (other.z - car.z) * sign
            if along2 < 0 || along2 > sight { continue }
            let side = abs(isXAxis(car.d) ? other.z - car.z : other.x - car.x)
            if side <= lateral + CAR_W { return false }
        }
        return true
    }

    /// The truck a boosting taxi with a health bar may not drive through.
    private func scanTruck(_ taxiActive: Bool) {
        taxi.truckAhead = nil
        taxi.truckRoom = .infinity
        guard taxiActive && taxi.boost && taxi.hp != nil else { return }
        for other in cars {
            if !other.isTruck || other === taxi || other.crashed { continue }
            if abs(other.x - taxi.x) + abs(other.z - taxi.z) > TRUCK_SCAN { continue }
            let exit: String? = taxi.state == "turn" ? taxi.turn?.outLane : nil
            let onExit = exit != nil && (seesLeader(taxi) || !passPaced)
                && (other.state == "turn" ? other.turn?.outLane : other.lane.id) == exit
            if onExit {
                if toExit(other) >= toExit(taxi) { continue }
            } else {
                if cos(other.yaw - taxi.yaw) < TRUCK_SAME_WAY { continue }
                let ahead2 = (other.x - taxi.x) * cos(taxi.yaw) - (other.z - taxi.z) * sin(taxi.yaw)
                if ahead2 < vehicleHalfLen(other) { continue }
            }
            let room = onExit ? bodyClearance(taxi, other) : envelopeRoom(taxi, other)
            if room < taxi.truckRoom {
                taxi.truckRoom = room
                taxi.truckAhead = other
            }
        }
    }

    /// The taxi's overtake, dodge and peek: `passing`, and the eased `pass` it drives.
    private func taxiPass(_ dt: Double) {
        let taxi = self.taxi
        let gap = taxi.leadGap
        taxi.passGap = gap ?? .infinity
        taxi.passLeader = taxi.leader
        var cornerTurn: Turn? = nil
        if taxi.state == "turn" {
            if let turn = taxi.turn, turn.hand != "straight", taxi.turnT < 0.6 { cornerTurn = turn }
        } else if taxi.state == "drive" && !taxi.route.isEmpty && taxi.route[0] != taxi.d
                    && !(gap != nil && gap! <= taxi.lane.length - taxi.s) {
            cornerTurn = exitToward(net, taxi.lane, taxi.route[0])
        }
        if let cornerTurn, let roundLane = net.laneById[cornerTurn.outLane] {
            let toCorner = taxi.state == "turn" ? toExit(taxi) : taxi.lane.length - taxi.s + cornerTurn.length
            let round = ahead(roundLane, -toCorner, LOOKAHEAD).first { !outOfLane($0.car) }
            taxi.passGap = round?.gap ?? .infinity
            taxi.passLeader = round?.car
        }
        let locoHeld = taxi.boost && !taxi.boostEasing
        if !taxi.passing && !(taxi.pass > 0) { taxi.dodgeLateral = nil }
        let dodge: Dodge? = dodgeOn && taxi.boost && taxi.state == "drive" && !taxi.passing && !(taxi.pass > 0)
            ? findDodge(cars, taxi, passLateralOn(taxi)) : nil
        taxi.dodgeGap = dodge?.gap ?? .infinity
        let turnsAhead = !taxi.route.isEmpty && taxi.route[0] != taxi.d
        var cornerLane: Lane? = nil
        if taxi.state == "turn", let turn = taxi.turn, turn.hand != "straight", taxi.turnT >= 0.6 {
            cornerLane = net.laneById[turn.outLane]
        }
        let (roadI, roadJ) = cornerLane != nil ? gridOf(net, cornerLane!.to) : (taxi.i, taxi.j)
        let roadD = cornerLane != nil ? net.dirOfLane(cornerLane!) : taxi.d
        let room = exitToward(net, cornerLane ?? taxi.lane, roadD) != nil && net.laneByGrid(opposite(roadD), roadI, roadJ) != nil
        let near = gap != nil && gap! < (taxi.passing && !turnsAhead ? PASS_SUSTAIN : PASS_TRIGGER)
        let leader = taxi.leader
        func alongside() -> Bool {
            guard let mark2 = taxi.passTarget, !mark2.crashed else { return false }
            if peekOn && (taxi.dodgeLateral ?? 0) < 0 && clearOfLane(taxi, mark2) { return false }
            let sign = dirSign(taxi.d)
            let rel = isXAxis(taxi.d) ? (mark2.x - taxi.x) * sign : (mark2.z - taxi.z) * sign
            return rel > -(PASS_CLEAR + truckExtra(mark2))
        }
        let asking = taxi.passArmed == true || taxi.passPending == true || taxi.passGrace == true
        let stickLane = taxi.stickLane
        let stickRoom = net.laneOutByGrid(opposite(roadD), roadI, roadJ) != nil
        if stickLane != nil {
            taxi.canPass = gap != nil && ((stickLane == "out" && stickRoom) || taxi.passGrace == true)
        } else {
            let wants = locoHeld || taxi.passPending == true
            let may = taxi.passArmed != false || taxi.passing || asking
            taxi.canPass = wants && gap != nil && (room || asking) && may
        }
        let thrownInBox = overtakeDumb && taxi.passArmed == true && !taxi.passing && taxi.state == "turn" && taxi.turn?.hand == "straight"
        let cornerLeader = taxi.leader
        let cornerOut = overtakeDumb && taxi.passArmed == true && !taxi.passing && cornerLane != nil && near
            && cornerLeader != nil && cornerLeader === taxi.passArmedFor && cornerLeader!.v < DODGE_CREEP
        if stickLane != nil {
            let decides = taxi.state == "drive" || (taxi.state == "turn" && taxi.turn?.hand == "straight")
            if decides {
                let was = taxi.passing
                taxi.passing = stickLane == "out" && stickRoom
                if taxi.passing && !was {
                    taxi.passTarget = leader
                    if leader != nil { taxi.overtakes += 1 }
                }
                if !taxi.passing { taxi.passTarget = nil }
            }
        } else if taxi.state == "drive" || thrownInBox || cornerOut {
            let was = taxi.passing
            let thrown = overtakeDumb && taxi.passArmed == true
            let inLane: String? = taxi.state == "turn" ? taxi.turn?.inLane : taxi.lane.id
            let turners: [Car] = peekOn && thrown && !was
                ? cars.filter { c in c !== taxi && !c.crashed && turningLeft(c) && (c === leader || c.turn!.inLane == inLane) }
                : []
            let sign = dirSign(taxi.d)
            func aheadOf(_ c: Car) -> Double { (isXAxis(taxi.d) ? c.x - taxi.x : c.z - taxi.z) * sign }
            let turner = turners.first { c in !clearOfLane(taxi, c) && aheadOf(c) < PASS_TRIGGER + CAR_LEN }
            let peekingOut = peekOn && (taxi.dodgeLateral ?? 0) < 0
            let passes = thrown
                ? room && (!was || (near && !peekingOut))
                : room && near && taxi.passArmed != false && !turningAcross(leader)
            var dodges = false
            if !thrown && !passes && room, let dodge, taxi.passArmed == true {
                dodges = dodge.gap < PASS_FADE * (abs(dodge.lateral) / PASS_LATERAL) + DODGE_LEAD
            }
            taxi.passing = locoHeld && ((taxi.passing && alongside()) || passes || dodges)
            if taxi.passing && !was {
                taxi.passTarget = dodges ? dodge!.car : (turner ?? leader ?? dodge?.car)
                if dodges {
                    taxi.dodgeLateral = dodge!.lateral
                    taxi.dodges += 1
                }
                let blinkerPeek = !peekOn && thrown && leader != nil && taxi.passTarget === leader
                    && leader!.signalHand == .left && !leader!.police
                if turner != nil || blinkerPeek {
                    taxi.dodgeLateral = -peekLateral()
                    taxi.peeks += 1
                }
                taxi.overtakes += 1
            }
            if !taxi.passing { taxi.passTarget = nil }
        }
        let crossingStraight = taxi.state == "turn"
            && (taxi.turn?.hand == "straight" || (cornerLane != nil && (taxi.passing || taxi.pass > 0)))
        let rolled = taxi.state == "drive" || crossingStraight ? taxi.v * dt : 0
        let delta = (taxi.passing ? 1 : 0) - taxi.pass
        let ds = delta != 0 && (taxi.state == "drive" || crossingStraight) ? max(rolled, SPEED * dt) : rolled
        taxi.passCredit = ds - rolled
        let stickCorner = taxi.stickLane != nil && taxi.dodgeLateral == nil && taxi.state == "turn"
            && taxi.turn != nil && taxi.turn!.hand != "straight" && taxi.pass > 0
        var stickLateral: Double? = nil
        if stickCorner {
            let exitLane = net.laneById[taxi.turn!.outLane]!
            let (ei, ej) = gridOf(net, exitLane.to)
            let from = passLateralOn(taxi)
            let to = 2 * laneOffsetFor(net.dirOfLane(exitLane), ei, ej)
            let u = min(max(taxi.turnT, 0), 1)
            stickLateral = from + (to - from) * u * u * (3 - 2 * u)
        }
        let passLateral = taxi.dodgeLateral ?? stickLateral
            ?? (cornerLane != nil ? 2 * laneOffsetFor(roadD, roadI, roadJ) : passLateralOn(taxi))
        let passFade = PASS_FADE * (abs(passLateral) / PASS_LATERAL)
        let step = jsSign(delta) * min(abs(delta), ds / passFade)
        taxi.pass += step
        let rate = ds > 1e-4 ? step / ds : 0
        taxi.passOffset = passEase(taxi.pass) * passLateral
        taxi.passSlope = passEaseSlope(taxi.pass) * passLateral * rate
        let bankTarget = rate == 0 ? 0 : (1 - 2 * taxi.pass) * jsSign(passLateral)
        taxi.passBank += (bankTarget - taxi.passBank) * min(1, ds / PASS_BANK_EASE)
    }

    /// The eased swing out and back that a cop or a racer's `passing` drives, and the oncoming
    /// traffic it stops. `racer` is the racers' variant (it spares a turning car while stopped).
    private func easePass(_ car: Car, _ ds: Double, _ lateral: Double, _ fade: Double, _ sign: Double, racer: Bool) {
        let delta = (car.passing ? 1 : 0) - car.pass
        let step = jsSign(delta) * min(abs(delta), ds / fade)
        car.pass += step
        let rate = ds > 1e-4 ? step / ds : 0
        car.passOffset = passEase(car.pass) * lateral
        car.passSlope = passEaseSlope(car.pass) * lateral * rate
        let bankTarget = rate == 0 ? 0 : 1 - 2 * car.pass
        car.passBank += (bankTarget - car.passBank) * min(1, ds / PASS_BANK_EASE)
        if car.passOffset > ENVELOPE {
            let facing = opposite(car.d)
            for other in cars {
                if other === car || other.isTaxi || other.crashed || other.staged { continue }
                if other.d != facing && !(other.state == "turn" && other.dOut == facing) { continue }
                if racer && other.state == "turn" && car.v < 1 { continue }
                let along2 = (isXAxis(car.d) ? other.x - car.x : other.z - car.z) * sign
                if along2 < 0 || along2 > COP_PASS_YIELD { continue }
                let side = abs(isXAxis(car.d) ? other.z - car.z : other.x - car.x)
                if side <= lateral + CAR_W { other.stun = max(other.stun, 0.3) }
            }
        }
    }

    /// The cops: the pass around a dawdling taxi, the brake check and the roadblock ahead of it.
    private func policePass(_ dt: Double, _ t: Double, _ taxiActive: Bool) {
        let taxi = self.taxi
        for cop in policeCars {
            if cop.crashed || cop.staged || cop.uturn != nil { continue }
            let lateral = passLateralOn(cop)
            let fade = PASS_FADE * (lateral / PASS_LATERAL)
            let sign = dirSign(cop.d)
            let rel = cop.d == taxi.d ? (isXAxis(cop.d) ? cop.x - taxi.x : cop.z - taxi.z) * sign : -Double.infinity
            if cop.state == "drive" {
                let was = cop.passing
                let hunting = cop.chase > 0 && !cop.spooked && taxiActive && cop.roadblock == 0
                if cop.passing {
                    let abandon = !hunting || taxi.boost || !approachSignal(cop, t).open || !oncomingClearFor(cop, COP_PASS_ABORT, lateral, true)
                    cop.passing = cop.d == taxi.d && rel < PASS_CLEAR && !(abandon && rel < -CAR_LEN)
                } else if hunting && cop.leader === taxi && cop.leadGap != nil && cop.leadGap! < COP_PASS_TRIGGER {
                    let slow = taxi.v < cruiseCapFor(cop) * COP_PASS_SLOWER && !taxi.boost && taxi.passOffset < 0.5
                    let copOn = cop.route.count >= 2 && cop.route[0] == cop.d && cop.route[1] == cop.d
                    let taxiOn = taxi.route.count >= 2 && taxi.route[0] == taxi.d && taxi.route[1] == taxi.d
                    if slow && approachSignal(cop, t).open && copOn && taxiOn
                        && net.laneByGrid(opposite(cop.d), cop.i, cop.j) != nil
                        && !((taxi.leadGap ?? .infinity) < COP_PASS_CUT_IN)
                        && !policeCars.contains(where: { $0 !== cop && $0.passing })
                        && oncomingClearFor(cop, COP_PASS_SIGHT, lateral, true) {
                        cop.passing = true
                        cop.passTarget = taxi
                    }
                }
                if was && !cop.passing && rel >= PASS_CLEAR {
                    cop.brakeCheckArmed = true
                    cop.brakeCheckHold = BRAKE_CHECK
                    cop.brakeCheckAhead = false
                }
                if hunting && !cop.passing && cop.pass == 0 && !cop.brakeCheckArmed && cop.d == taxi.d && taxi.leader === cop
                    && taxi.leadGap! < COP_AHEAD_REACH && t - cop.brakeCheckAt > COP_AHEAD_GAP {
                    cop.brakeCheckArmed = true
                    cop.brakeCheckHold = BRAKE_CHECK + min(COP_AHEAD_WAIT, taxi.leadGap! / max(taxi.v, SPEED))
                    cop.brakeCheckAhead = true
                }
                if !cop.passing && cop.pass == 0 && cop.brakeCheckArmed {
                    let stopS = cop.s + stopDistance(cop.v)
                    if !hunting || taxi.leader !== cop {
                        cop.brakeCheckArmed = false
                    } else if cop.brakeCheckAhead && (taxi.state != "drive" || taxi.leadGap! < COP_AHEAD_NEAR || stopS < COP_AHEAD_MOUTH) {
                    } else if cop.lane.length - STOP_SETBACK - cop.s > stopDistance(cop.v) + 1 {
                        cop.brakeCheckArmed = false
                        cop.roadblock = cop.brakeCheckHold
                        cop.blockAxis = cop.d
                        cop.brakeCheckAt = t
                    }
                }
                if !cop.passing && cop.pass == 0 { cop.passTarget = nil }
            }
            let straight = cop.state == "drive" || cop.turn?.hand == "straight"
            let moved = max(0, cop.travelled - (cop.passFrom ?? cop.travelled))
            cop.passFrom = cop.travelled
            let ds = straight ? moved : 0
            easePass(cop, ds, lateral, fade, sign, racer: false)
        }
    }

    /// The racers' pass (`racePass`) and the drag start (`dragStart`).
    private func racerPass(_ dt: Double, _ t: Double) {
        let taxi = self.taxi
        for car in cars {
            if car.crashed || car.staged || car.free { continue }
            if !car.dragStart && !car.racePass && car.racer && car.state == "drive" && car.uturn == nil && car.pass == 0,
               let leader = car.leader {
                let ahead2 = leader.state == "drive" || leader.turn?.hand == "straight"
                let slow = ahead2 && !leader.crashed && leader.d == car.d && !leader.passing && leader.passOffset < 0.5
                    && car.leadGap! < RACER_PASS_TRIGGER && leader.v < cruiseCapFor(car) * COP_PASS_SLOWER
                let straightOn2 = leader.signalHand != .left && !(leader.isTaxi && leader.route.first == leftOf(leader.d))
                    && car.route.count >= 1 && car.route[0] == car.d
                if slow && straightOn2 && approachSignal(car, t).open
                    && net.laneByGrid(opposite(car.d), car.i, car.j) != nil
                    && !((leader.leadGap ?? .infinity) < COP_PASS_CUT_IN)
                    && oncomingClearFor(car, COP_PASS_SIGHT, passLateralOn(car), true) {
                    car.racePass = true
                    car.passing = true
                    car.passTarget = leader
                    car.passFrom = car.travelled
                    stats.racePasses += 1
                }
            }
            if !car.dragStart && !car.racePass { continue }
            let lateral = passLateralOn(car)
            let fade = PASS_FADE * (lateral / PASS_LATERAL)
            let sign = dirSign(car.d)
            let target: Car? = car.racePass ? car.passTarget : taxi
            var rel = -Double.infinity
            if car.racePass {
                if let target, !target.crashed, target.d == car.d {
                    rel = (isXAxis(car.d) ? car.x - target.x : car.z - target.z) * sign
                }
            } else if car.state == "drive" && taxi.state == "drive" && car.lane === taxi.lane && !taxi.crashed {
                rel = (isXAxis(car.d) ? car.x - taxi.x : car.z - taxi.z) * sign
            }
            if car.racePass && car.parkedOut {
                car.passing = true
            } else if car.racePass && car.passing {
                let abandon = !approachSignal(car, t).open || !oncomingClearFor(car, COP_PASS_ABORT, lateral, true)
                car.passing = rel < PASS_CLEAR && !(abandon && rel < -CAR_LEN)
            } else if car.state == "drive" && car.passing {
                let room = car.lane.length - STOP_SETBACK - car.s
                let short = room < stopDistance(car.v) + CAR_LEN && car.route.first == rightOf(car.d) && car.racer && taxi.v > 1
                let abandon = short || !oncomingClearFor(car, COP_PASS_ABORT, lateral, true)
                car.passing = rel < PASS_CLEAR && !(abandon && rel < -CAR_LEN)
                if car.passing && short { car.stun = max(car.stun, 0.2) }
            }
            let moved = max(0, car.travelled - (car.passFrom ?? car.travelled))
            car.passFrom = car.travelled
            easePass(car, moved, lateral, fade, sign, racer: true)
            if !car.passing && car.pass == 0 {
                car.dragStart = false
                car.racePass = false
                car.passTarget = nil
            }
        }
    }

    /// Who flees a chase, and the cops parked across a lane that oncoming traffic pulls over for.
    private func scatterStep(_ dt: Double, _ taxiActive: Bool) {
        func mark(_ source: Car, _ lane: Lane, _ fromS: Double, _ range: Double) {
            for (car, _) in ahead(lane, fromS, range) {
                if car === source || car.isTaxi || car.isTruck || car.chase > 0 { continue }
                car.fleeing = true
            }
        }
        func markExit(_ source: Car, _ lane: Lane, _ range: Double) { mark(source, lane, -MIN_GAP * 1.5, range) }
        func clearAhead(_ car: Car, _ range: Double) {
            if car.state == "drive" {
                mark(car, car.lane, car.s, range)
                if car.lane.length - car.s <= range {
                    if let turn = exitToward(net, car.lane, !car.route.isEmpty ? car.route[0] : car.d) {
                        markExit(car, net.laneById[turn.outLane]!, range)
                    }
                }
            } else {
                markExit(car, net.laneById[car.turn!.outLane]!, range)
            }
        }
        if taxiScatter && taxiActive && taxi.boost { clearAhead(taxi, SCATTER_RANGE) }
        for car in policeCars where car.chase > 0 && !car.crashed { clearAhead(car, SCATTER_RANGE / 2) }
        for car in cars where car.guest && car.chase > 0 && !car.crashed && !car.racer && !car.paparazzi { clearAhead(car, SCATTER_RANGE / 2) }
        for car in cars {
            let target = car.fleeing ? 1.0 : 0.0
            if car.asideT > 0 { car.scatter = 0 } else { car.scatter += (target - car.scatter) * min(1, dt * (target > car.scatter ? 12 : 1.2)) }
        }
        laneBlocks = []
        for cop in policeCars {
            if cop.crashed || cop.staged || cop.state != "drive" { continue }
            if cop.roadblock <= 0 && !(cop.slew > 0) { continue }
            if !blocksOnCentreline(cop) { continue }
            laneBlocks.append(LaneBlock(axis: isXAxis(cop.d) ? "x" : "z", line: isXAxis(cop.d) ? cop.j : cop.i,
                                        s: along(cop.d, cop.lane.path.at(cop.s)), dir: dirSign(cop.d)))
        }
    }

    // --- The step ----------------------------------------------------------------------------------

    private func drive(_ dt: Double, _ t: Double) {
        let taxi = self.taxi
        stats.moving = 0
        stats.waiting = 0
        for car in cars {
            if car.crashed || car.staged || car.free { continue }
            if !car.isTaxi && (car.stun > 0 || car.roadblock > 0 || car.braking) {
                car.stun = max(0, car.stun - dt)
                car.roadblock = max(0, car.roadblock - dt)
                car.braking = car.stun > 0 || car.roadblock > 0
            }
            if !car.isTaxi { stepAside(car, dt) }
            let pulloverTarget = blockPulloverFor(car)
            let before = car.pullover
            car.pullover += (pulloverTarget - car.pullover) * min(1, dt * (pulloverTarget > car.pullover ? PULLOVER_RISE : PULLOVER_FALL))
            let pulloverStep = (car.pullover - before) * -PULLOVER_LATERAL
            let pulloverDs = car.state == "drive" ? car.v * dt : 0
            car.pulloverSlope = pulloverDs > 1e-4 ? pulloverStep / pulloverDs : 0
            let fullPower = (car.boost && !car.boostEasing) || onDriftLaunch(car)
            if car.stalled { car.braking = true }
            if hopFloorOn ? car.hopFrom != nil : onDriftLaunch(car) { car.braking = false }
            if car.drift != nil || car.driftTier != 0 { stepDrift(car, dt) }
            if car.state == "drive", car.uturn?.kind == "spin" {
                car.uturn!.t += dt / car.uturn!.time
                let u = car.uturn!
                car.v = u.sp != nil ? handbrakeAlong(u.sp!, u.t).v : u.v0 + (u.v1 - u.v0) * min(1, u.t)
                car.travelled += car.v * dt
                car.speedFactor = car.v / SPEED
                stats.distance += car.v * dt
                stats.moving += 1
                if u.t >= 1 {
                    car.v = u.v1
                    car.uturn = nil
                    if u.sp != nil { powerOut(car) }
                }
                continue
            }
            if car.state == "drive" && car.uturn != nil {
                let target = car.braking ? 0 : UTURN_SPEED
                car.v = car.v > target ? max(target, car.v - hardBrake() * dt) : min(target, car.v + chaseAccelFor(car) * dt)
                car.uturn!.t += car.v * dt / car.uturn!.len
                car.travelled += car.v * dt
                car.speedFactor = car.v / SPEED
                stats.distance += car.v * dt
                if car.v > 1e-4 { stats.moving += 1 } else { stats.waiting += 1 }
                if car.uturn!.t >= 1 { car.uturn = nil }
                continue
            }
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
                let leaderCar = car.leader
                let ahead2: Double? = followsLeader(car) && !rams(car, leaderCar) && !truckHoldsForPhantom(car, leaderCar) ? car.leadGap : nil
                if let ahead2 {
                    let gap = car.boost ? boostGap(car, leaderCar) : followGap(car, leaderCar)
                    let room = max(0, ahead2 - gap)
                    allowed = min(allowed, room)
                    leadCap = max((leaderCar?.v ?? 0) + sqrt(2 * brake() * room), swingCap(car, leaderCar, ahead2))
                }
                if car.isTaxi && car.boost, let truck = car.truckAhead {
                    allowed = min(allowed, car.truckRoom)
                    leadCap = min(leadCap, closingFloor(car, truck) + sqrt(2 * brake() * car.truckRoom))
                }
                if distToLine <= car.v * car.v / (2 * brake()) + 2
                    && (entryRefused(car) || (car === taxi && stuntVerdict(car)?.verdict == "hold")) {
                    allowed = min(allowed, max(0, distToLine))
                    stopRoom = min(stopRoom, max(0, distToLine))
                }
                if car.parked {
                    if !car.route.isEmpty { car.parked = false } else { allowed = 0; stopRoom = 0 }
                }
                var swing: UturnWindow? = car.uturnWanted && !car.braking && car.uturnGaveUp != car.lane.id ? uturnWindow(car) : nil
                if swing == nil { car.uturnWait = 0 }
                if let sw = swing, car.s >= sw.lo {
                    let room = max(0, sw.hi - car.s)
                    if car.v <= UTURN_SPEED + UTURN_SLACK && uturnClear(car, sw, cars) {
                        startUturn(car, sw)
                        stats.uturns += 1
                        stats.moving += 1
                        continue
                    }
                    car.uturnWait = car.v < 0.5 ? car.uturnWait + dt : 0
                    if car.uturnWait > UTURN_PATIENCE {
                        car.uturnGaveUp = car.lane.id
                        swing = nil
                    } else if car.v * car.v <= 2 * hardBrake() * room + 1 {
                        allowed = min(allowed, room)
                        stopRoom = min(stopRoom, room)
                    } else {
                        swing = nil
                    }
                }
                let cruiseCap = cruiseCapFor(car)
                let drifting = driftHolds(car)
                let topSpeed = drifting ? car.drift!.v : fullPower ? overdriveTop() * car.motor : cruiseCap
                let accel = fullPower || drifting ? boostAccel(car.v / car.motor) * car.motor : chaseAccelFor(car)
                let swingCap2 = swing != nil
                    ? sqrt(UTURN_SPEED * UTURN_SPEED + 2 * hardBrake() * max(0, swing!.lo - UTURN_MARGIN / 2 - car.s))
                    : Double.infinity
                let desired = car.braking ? 0 : min(topSpeed, leadCap, sqrt(2 * brake() * max(0, stopRoom)), swingCap2)
                car.v = desired > car.v
                    ? min(desired, car.v + accel * dt)
                    : max(desired, car.v - (car.braking || swing != nil ? hardBrake() : brake()) * dt)
                let held: Double? = car.hopFrom == nil ? nil
                    : car.hopKind == "bridge" ? car.jumpPlan?.v ?? car.megaPlan?.v : car.hopBig == true ? car.airPlan?.v : nil
                let airHold = held != nil
                if airHold { car.v = max(car.v, held!) }
                var step = airHold ? car.v * dt : min(car.v * dt, max(0, allowed))
                if stopRoom < 0.05 && !airHold {
                    step = max(0, allowed)
                    car.v = 0
                }
                if distToLine - step <= 0 {
                    if !enterJunction(car, t, dt, holdS: holdS, distToLine: distToLine, step: step) { continue }
                    stats.moving += 1
                    continue
                }
                car.s += step
                car.travelled += step
                car.speedFactor = car.v / SPEED
                stats.distance += step
                if step > 1e-4 { stats.moving += 1 } else { stats.waiting += 1 }
            } else {
                if car.lateTurn != nil { retakeCrossing(car) }
                let turn = car.turn!
                let straightOn2 = turn.hand == "straight"
                let cruise = fullPower ? boostCruise() * car.motor : cruiseCapFor(car)
                let straightTop = fullPower ? overdriveTop() : cruise
                let isRight = turn.hand == "right"
                let chaseTurn = CORNER_SPEED + (cruise * CHASE_CORNER_SPEED - CORNER_SPEED) * car.chase
                let boostTurn = fullPower ? (isRight ? cruise * 0.75 : cruise)
                    : car.isTruck ? (isRight ? TRUCK_RIGHT_TURN_SPEED : TRUCK_CORNER_SPEED) * (car.onCall ? CALL_CORNER : 1)
                    : car.robo ? ROBO_CORNER_SPEED * (car.roboPace ?? 1) : chaseTurn
                let cornerTarget = driftHolds(car) ? car.drift!.v : straightOn2 ? straightTop : boostTurn
                var target = cornerTarget
                let leaderCar = car.leader
                let lead: Car? = followsLeader(car) && !rams(car, leaderCar) && !truckHoldsForPhantom(car, leaderCar) ? leaderCar : nil
                if let lead, let leadGap = car.leadGap {
                    let room = max(0, leadGap - (car.boost ? boostGap(car, lead) : followGap(car, lead)))
                    target = min(target, max(lead.v + sqrt(2 * brake() * room), swingCap(car, lead, leadGap)))
                }
                if car.isTaxi && car.boost, let truck = car.truckAhead {
                    target = min(target, closingFloor(car, truck) + sqrt(2 * brake() * car.truckRoom))
                }
                if car.braking { target = 0 }
                let accel = fullPower || driftHolds(car) ? boostAccel(car.v) : chaseAccelFor(car)
                car.v = car.v > target ? max(target, car.v - (car.braking ? hardBrake() : brake()) * dt) : min(target, car.v + accel * dt)
                car.turnT += car.v * dt / car.turnLen
                car.travelled += car.v * dt
                car.speedFactor = car.v / SPEED
                if car.turnT < 1 { stats.distance += SPEED * dt }
                if car.turnT >= 1 {
                    let exitLane = net.laneById[car.turn!.outLane]!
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
    }

    /// The hold line: whether the car may go, which exit it takes, and the start of its crossing.
    /// False when it waits (already counted in `stats.waiting`).
    private func enterJunction(_ car: Car, _ t: Double, _ dt: Double, holdS: Double, distToLine: Double, step: Double) -> Bool {
        let taxi = self.taxi
        let arrive = approachSignal(car, t)
        var green: Bool
        var viaRightOnRed = false
        var viaChaseOnRed = false
        let held2 = (heldAt.contains("\(car.i),\(car.j)") && !bargesThrough(car) && !joinsBlock(car)) || sealedFor(car)
        if arrive.stop {
            green = stopSignClear(car, t) && !held2
        } else if !arrive.signalised {
            green = (arrive.open || ringGapClear(car)) && !held2
        } else {
            green = (arrive.open || taxiClearsYellow(car, arrive, distToLine)) && !held2
            if green, let h = sirenHoldAt(car.i, car.j), h.car === car, crossingFor(car) { green = false }
            let rightTurn = exitToward(net, car.lane, rightOf(car.d))
            if !green && !held2, sirenHoldAt(car.i, car.j)?.car.onCall != true, let rightTurn, !closedLanes.contains(rightTurn.outLane), rightOnRedClear(car, arrive) {
                viaRightOnRed = true
            }
            if !green && !held2 && car.chase > 0 && streetIsClear(car, arrive.street, CHASE_RED_YIELD)
                && !cars.contains(where: { other in
                    other !== car && !other.crashed && other.state == "turn" && other.i == car.i && other.j == car.j
                }) {
                green = true
                viaChaseOnRed = true
            }
        }
        // Pulled over for the fake siren at its stop line, it stays there, green or not.
        if car.asideT > 0 && (car.aside > 0.3 || car.v < 4) {
            green = false
            viaRightOnRed = false
            viaChaseOnRed = false
        }
        if !green && joinsBlock(car) {
            green = true
            viaRightOnRed = false
            viaChaseOnRed = arrive.signalised
        }
        let stunt = car === taxi ? stuntVerdict(car) : nil
        if stunt?.verdict == "hold" {
            green = false
            viaRightOnRed = false
            viaChaseOnRed = false
        } else if let stunt, stunt.verdict == "go" || stunt.verdict == "pass" {
            car.stuntLane = stunt.turn.outLane
            car.stuntCycle = bridgeStunt!.cycle()
            if stunt.verdict == "go" {
                green = true
                viaRightOnRed = false
                car.stuntGo = true
                car.route = [car.route[0], net.dirOfLane(net.laneById[stunt.ahead!.outLane]!)]
                car.routeOnward = nil
                bridgeStunt!.knock(stunt.turn.outLane, ArmHit(v: car.v, x: car.x))
            }
        }
        var chosen: Turn? = nil
        var vetoed = false
        if viaRightOnRed {
            let turn = exitToward(net, car.lane, rightOf(car.d))
            let indicatingLeft = car.route.isEmpty && car.signalHand == .left
            let outOfItsLane = car === taxi && (car.pass > 0 || car.launchDetour == car.lane.id)
            if let turn, !indicatingLeft, !outOfItsLane, car.route.isEmpty || car.route[0] == rightOf(car.d) {
                chosen = turn
                if !car.route.isEmpty { car.routeConsumed = true }
            }
        } else if green {
            let options = car.lane.exits.map { net.turnById[$0]! }
            var routed: Turn? = car.route.isEmpty ? nil
                : options.first { net.dirOfLane(net.laneById[$0.outLane]!) == car.route[0] }
            if let r = routed, refusesLane(car, r.outLane) {
                car.route.removeAll()
                routed = nil
                stats.routeRefused += 1
            }
            let launched = car === taxi && car.launchDetour == car.lane.id
            if let r = routed, car === taxi, (car.pass > 0 && car.stickLane == nil) || launched, r.hand != "straight",
               options.contains(where: { $0.hand == "straight" && !closedLanes.contains($0.outLane) }) {
                car.route.removeAll()
                car.detoured = true
                routed = nil
                if launched { stats.launchDetours += 1 } else { stats.passDetours += 1 }
            }
            if launched { car.launchDetour = nil }
            if let routed {
                chosen = routed
                car.routeConsumed = true
            } else {
                if !car.route.isEmpty {
                    stats.routeDesync += 1
                    car.route.removeAll()
                }
                let intent = car.scatter > 0.5 ? nil : intentFor(car)
                chosen = intent != nil && !closedLanes.contains(intent!.outLane) ? intent : rollExit(car, options)
                if car === taxi && car.pass > 0 {
                    if let ahead3 = options.first(where: { $0.hand == "straight" && !closedLanes.contains($0.outLane) }) { chosen = ahead3 }
                }
            }
            let courtesy = !(peekOn && overtakeDumb)
            if courtesy && car === taxi.passTarget && chosen?.hand == "left" && !((taxi.dodgeLateral ?? 0) < 0) {
                chosen = nil
                vetoed = true
            }
            if !bargesThrough(car) {
                if chosen?.hand == "left" && leftYieldBlocked(car) { chosen = nil; vetoed = true }
                if let c = chosen, exitLaneFull(car, net.laneById[c.outLane]!) { chosen = nil; vetoed = true }
            }
        }
        guard let chosen else {
            car.routeConsumed = false
            if vetoed { car.intentLane = nil }
            if holdS > 0 { car.s = holdS - 0.02 }   // else where it is: no room for a line (`runUp`)
            car.v = max(0, car.v - brake() * dt)
            car.speedFactor = car.v / SPEED
            stats.waiting += 1
            return false
        }
        if car.routeConsumed {
            if !car.route.isEmpty { car.route.removeFirst() }
            car.routeConsumed = false
        }
        if viaRightOnRed { stats.rightOnRed += 1 }
        else if viaChaseOnRed { stats.chaseOnRed += 1 }
        else if arrive.signalised && !arrive.open && !taxiClearsYellow(car, arrive, distToLine) { stats.violations += 1 }
        let exitLane = net.laneById[chosen.outLane]!
        car.turn = chosen
        car.entry = car.lane.path.at(car.lane.length)
        car.exit = exitLane.path.at(0)
        car.control = chosen.control
        car.dOut = net.dirOfLane(exitLane)
        car.turnT = 0
        car.leadIn = runUp(car.lane)
        car.hold = car.lane.path.at(car.lane.length - car.leadIn)
        car.turnLen = car.leadIn + arcLength(car.entry!, car.control!, car.exit!, chosen)
        let into = car.leadIn < STOP_SETBACK ? car.s + step : max(0, min(step, step - distToLine))
        car.turnT = min(0.999, into / car.turnLen)
        car.state = "turn"
        car.stopAt = nil
        return true
    }

    // --- The pose ----------------------------------------------------------------------------------

    private func render(_ dt: Double, _ t: Double) {
        let taxi = self.taxi
        for car in cars {
            if car.crashed { continue }
            if car.staged || car.free {
            } else if let u = car.uturn, let sp = u.sp {
                let at = handbrakeAt(sp, min(1, u.t))
                car.x = u.p.x + u.h.x * at.x - u.dir * u.h.z * at.y
                car.z = u.p.z + u.h.z * at.x + u.dir * u.h.x * at.y
                car.yaw = u.yaw0 - u.dir * at.a
            } else if let u = car.uturn, u.kind == "spin" {
                let (p, q, h, dir) = (u.p, u.q, u.h, u.dir)
                let t2 = min(1, u.t)
                let dx = q.x - p.x, dz = q.z - p.z
                let down = dx * h.x + dz * h.z
                let k = u.reach > 0.1 ? max(1.2, min(4, u.v0 * SPIN_TIME * SPIN_PEAK / u.reach)) : 2
                var along2: Double
                if t2 < SPIN_PEAK {
                    along2 = u.reach * (1 - pow(1 - t2 / SPIN_PEAK, k))
                } else {
                    let b = (t2 - SPIN_PEAK) / (1 - SPIN_PEAK)
                    along2 = u.reach + (down - u.reach) * b * b * (3 - 2 * b)
                }
                let c = max(0, min(1, (t2 - SPIN_CROSS.0) / (SPIN_CROSS.1 - SPIN_CROSS.0)))
                let across = c * c * (3 - 2 * c)
                let f = max(0, min(1, (t2 - 0.14) / 0.5))
                let out = SPIN_FLICK_SHIFT * pow(sin(.pi * f), 2)
                car.x = p.x + h.x * along2 + (dx - h.x * down) * across + dir * h.z * out
                car.z = p.z + h.z * along2 + (dz - h.z * down) * across - dir * h.x * out
                car.yaw = u.yaw0 - dir * spinAngle(t2).a
            } else if let u = car.uturn {
                let a = Double.pi * min(1, u.t)
                car.x = u.p.x + u.n.x * u.r * (1 - cos(a)) + u.h.x * u.r * sin(a)
                car.z = u.p.z + u.n.z * u.r * (1 - cos(a)) + u.h.z * u.r * sin(a)
                car.yaw = yawOf(XZ(x: u.h.x * cos(a) + u.n.x * sin(a), z: u.h.z * cos(a) + u.n.z * sin(a)))
            } else if car.state == "drive" {
                let p = car.lane.path.at(car.s)
                car.x = p.x
                car.z = p.z
                car.yaw = yawOf(car.lane.path.tangentAt(car.s))
            } else {
                let travelled = min(car.turnT, 1) * car.turnLen
                if travelled < car.leadIn {
                    let t2 = travelled / car.leadIn
                    if isCurvedLane(car.lane) {
                        let s = car.lane.length - car.leadIn + travelled
                        let p = car.lane.path.at(s)
                        car.x = p.x
                        car.z = p.z
                        car.yaw = yawOf(car.lane.path.tangentAt(s))
                    } else {
                        car.x = car.hold!.x + (car.entry!.x - car.hold!.x) * t2
                        car.z = car.hold!.z + (car.entry!.z - car.hold!.z) * t2
                        car.yaw = dirYaw(car.d)
                    }
                } else {
                    let t2 = (travelled - car.leadIn) / (car.turnLen - car.leadIn)
                    let p = turnPosition(car, t2)
                    car.x = p.x
                    car.z = p.z
                    if curvedTurn(car.turn) {
                        car.yaw = curvedTurnYaw(car, t2)
                    } else {
                        car.yaw = lerpAngle(dirYaw(car.d), dirYaw(car.dOut), t2)
                    }
                }
            }
            if car.fishtail != nil {
                car.fishtail!.t += dt
                if car.fishtail!.t >= FISHTAIL_TIME || car.uturn != nil || car.hopFrom != nil || car.parked {
                    car.fishtail = nil
                } else {
                    let (yaw, cap) = fishtailAt(car.fishtail!.t)
                    car.v = min(car.v, cap)
                    let px = car.x + cos(car.yaw) * FISHTAIL_PIVOT
                    let pz = car.z - sin(car.yaw) * FISHTAIL_PIVOT
                    car.yaw += yaw
                    car.x = px - cos(car.yaw) * FISHTAIL_PIVOT
                    car.z = pz + sin(car.yaw) * FISHTAIL_PIVOT
                }
            }
            if car.isTaxi { slipPose(car, dt) }
            if car === taxi && car.stuntGo && car.state == "drive" && car.hopFrom == nil && car.lane.id == car.stuntLane, let stunt = bridgeStunt {
                car.stuntGo = false
                let hinge = stunt.hingeFor(car.lane.id)
                let beyond = straightExit(net, car.lane).flatMap { net.laneById[$0.outLane] }
                if let hinge, let beyond {
                    let land = beyond.path.at(0).z + hinge.dir * MEGA_AIR_PAST
                    car.v = max(car.v, overdriveTop())
                    launchHop(car, true)
                    car.hopKind = "bridge"
                    car.stuntFree = false
                    car.airPlan = nil
                    car.hopLen = abs(land - car.z)
                    car.stuntHinge = hinge.z
                    car.stuntDir = hinge.dir
                    car.stuntLand = land
                    car.stuntTip = nil
                    car.archHopLane = car.lane.id
                }
            }
            if car.isTaxi && !car.free && car.boost && car.state == "drive" && car.hopFrom == nil && (!hopFloorOn || car.v >= HOP_MIN_V) {
                let ahead3 = deckHeightAt(car.x, car.z).toCrest * dirSign(car.d)
                if ahead3 > 0 && ahead3 <= HOP_LEN / 2 && car.archHopLane != car.lane.id {
                    car.archHopLane = car.lane.id
                    let kicked = car.drift?.phase == "carry" || car.archAir
                        || (car.kickSpentAt != nil && car.travelled - car.kickSpentAt! <= DRIFT_LAUNCH_GRACE)
                    if kicked && car.route.isEmpty {
                        if let on = straightExit(net, car.lane) {
                            car.intentLane = car.lane.id
                            car.intentTurn = on.id
                        }
                    }
                    var big = kicked && intentFor(car)?.hand == "straight"
                    if kicked && !big && bigAirDetour && car === taxi && !car.route.isEmpty {
                        if let on = straightExit(net, car.lane, open: true) {
                            car.intentLane = car.lane.id
                            car.intentTurn = on.id
                            car.launchDetour = car.lane.id
                            big = true
                        }
                    }
                    car.kickSpentAt = nil
                    if big && car.archAir { car.v = max(car.v, boostCruise() * car.motor) }
                    launchHop(car, big, spin: -(car.driftSign != 0 ? car.driftSign : -1))
                }
            }
            let lateral = car.lateral + car.passOffset + car.swipeOffset
            if abs(lateral) > 1e-3 {
                car.x -= sin(car.yaw) * lateral
                car.z -= cos(car.yaw) * lateral
            }
            let steer = car.steer + (car.passSlope != 0 ? atan(car.passSlope) : 0)
                + (car.pulloverSlope != 0 ? atan(car.pulloverSlope) : 0) + (car.asideSlope != 0 ? atan(car.asideSlope) : 0) + (car.swipeSlope != 0 ? atan(car.swipeSlope) : 0)
            if steer != 0 { car.yaw += steer }
            let ds = car.travelled - car.prevTravelled + car.passCredit
            car.prevTravelled = car.travelled
            car.wheelAngle = steerToward(car.wheelAngle, car.yaw, car.prevSteerYaw, ds)
            car.prevSteerYaw = car.yaw
            if car.isTaxi {
                let want: Double = !driftHolds(car) ? 0 : car.drift!.phase == "arc" ? 1 : car.drift!.phase == "approach" ? 0.2 : 0
                car.driftAmtV += ((want - car.driftAmt) * DRIFT_OMEGA * DRIFT_OMEGA - car.driftAmtV * DRIFT_DAMP) * dt
                car.driftAmt += car.driftAmtV * dt
                if car.drift == nil && abs(car.driftAmt) < 1e-3 && abs(car.driftAmtV) < 0.01 {
                    car.driftAmt = 0
                    car.driftAmtV = 0
                }
                let swing = car.driftSign * DRIFT_ANGLE * car.driftAmt
                car.yaw += swing
                car.driftSteer = max(-STEER_MAX, min(STEER_MAX, -swing))
            }
            if car.pullover > 1e-3 || car.aside > 1e-3 {
                let push = max(PULLOVER_LATERAL * car.pullover, SIREN_LATERAL * car.aside)
                car.x += sin(car.yaw) * push
                car.z += cos(car.yaw) * push
            }
            // Round the parked ramp truck (`parkedRigs`). A car already out in the oncoming lane is round it.
            if !parkedRigs.isEmpty && !car.free && !car.staged {
                for rig in parkedRigs {
                    guard let s = rigSpot(car, rig) else { continue }
                    let (level, slope) = skirtAt(s, rig, (car.len ?? CAR_LEN) / 2)
                    if level <= 0 { continue }
                    let skirt = rig.skirt + (car.robo && car.len != nil ? SKIRT_WIDE : 0)
                    let over = skirt * level * (1 - car.pass)
                    car.x -= sin(car.yaw) * over
                    car.z -= cos(car.yaw) * over
                    car.yaw += atan(skirt * slope)
                }
            }
            if car.police && !car.staged {
                if car.roadblock > 0, let axis = car.blockAxis {
                    if car.slewTarget == nil {
                        let road = dirYaw(axis)
                        var best: (target: Double, off: Double)? = nil
                        for k in 0..<4 {
                            let target = road + Double.pi / 4 + Double(k) * Double.pi / 2
                            let off = atan2(sin(target - car.yaw), cos(target - car.yaw))
                            if best == nil || abs(off) < abs(best!.off) - 1e-6 || (abs(abs(off) - abs(best!.off)) <= 1e-6 && off > 0) {
                                best = (target, off)
                            }
                        }
                        car.slewTarget = best!.target
                        let lane = laneOffsetFor(car.d, car.i, car.j)
                        car.slewLat = car.state != "drive" ? 0 : blocksOnCentreline(car) ? lane : lane / 2
                    }
                    car.slew = min(1, car.slew + dt / SLEW_TIME)
                } else {
                    car.slew = max(0, car.slew - ds / SLEW_RECOVER)
                    if car.slew == 0 { car.slewTarget = nil }
                }
                if car.slew > 0, let slewTarget = car.slewTarget {
                    let e = passEase(car.slew)
                    let lat = car.slewLat * e
                    car.x -= sin(car.yaw) * lat
                    car.z -= cos(car.yaw) * lat
                    car.yaw += atan2(sin(slewTarget - car.yaw), cos(slewTarget - car.yaw)) * e
                }
            }
            if car.knock != nil && !car.staged { applyKnock(car, dt) }
            // The taxi going round on its own oil slick. A free one adds this to its own heading.
            if car.isTaxi && car.oilYaw != 0 && !car.free && !car.staged { car.yaw += car.oilYaw }
            let bob = sin(car.travelled * 2.4 + car.phase) * 0.045 * car.speedFactor
            var roll = 0.0
            let hard = car.isTaxi ? car.boost : car.chase > 0
            let early = (car.isTaxi || car.chase > 0) && car.state == "turn" && car.turn!.hand == "right"
            if car.state == "turn" {
                let start = early ? 0 : car.leadIn
                let along01 = (min(car.turnT, 1) * car.turnLen - start) / max(1e-6, car.turnLen - start)
                if along01 > 0 {
                    let turnDir: Double = car.turn!.hand == "right" ? 1 : car.turn!.hand == "left" ? -1 : 0
                    let lean = 0.3 * min(2.2, max(0.7, car.v / SPEED))
                    roll = -turnDir * lean * sin(.pi * min(1, along01))
                }
            } else if let u = car.uturn, let sp = u.sp {
                let e = 1.0 / 120
                let t2 = min(1 - e, max(e, u.t))
                let rate = (handbrakeAt(sp, t2 + e).a - handbrakeAt(sp, t2 - e).a) / (2 * e * u.time)
                roll = -u.dir * HB_TILT * tanh(rate / HB_TILT_RATE)
            } else if let u = car.uturn, u.kind == "spin" {
                let rate = spinAngle(u.t).rate / SPIN_TIME
                roll = -u.dir * SPIN_TILT * tanh(rate / SPIN_TILT_RATE)
            } else if let u = car.uturn {
                let lean = 0.3 * min(2.2, max(0.7, car.v / SPEED))
                roll = -u.dir * lean * sin(.pi * min(1, u.t))
            } else if car.free && suspensionOn {
                // Joystick mode: lean off the turn itself (traffic.js FREE_ROLL).
                let turned = car.leanYaw == nil ? 0 : car.yaw - car.freeLean - car.leanYaw!  // the sidestep lean is not a turn
                let swing = atan2(sin(turned), cos(turned))
                let rate = dt > 1e-6 ? swing / dt : 0
                let lat = car.hopFrom == nil && abs(rate) <= FREE_YAW_RATE_MAX ? car.v * rate : 0
                // Half as much again up on the monster wheels.
                roll = FREE_ROLL * (car.monster ? 1.5 : 1) * tanh(lat / FREE_ROLL_LAT)
            }
            car.leanYaw = car.yaw - car.freeLean
            // Road bumps (traffic.js ROAD_BUMP_GAP): kicks into both springs before either integrates.
            if car.isTaxi && suspensionOn && !car.staged && car.hopFrom == nil && car.bounceT == nil {
                if car.bumpAt == nil || car.bumpN == nil {
                    car.bumpN = 0
                    car.bumpAt = car.travelled + ROAD_BUMP_GAP * (1 + bumpHash(0, 0))
                }
                if car.travelled >= car.bumpAt! {
                    let n = car.bumpN! + 1
                    car.bumpN = n
                    let rough = car.rough
                    let pace = min(ROAD_BUMP_TOP, max(0, car.v) / SPEED)
                    let size = (0.6 + 0.8 * bumpHash(n, 1)) * min(rough, ROUGH_SIZE_MAX)
                    car.pitchV += (bumpHash(n, 2) < 0.5 ? -1 : 1) * ROAD_BUMP_PITCH * pace * size
                    car.cornerRollV += (bumpHash(n, 3) < 0.5 ? -1 : 1) * ROAD_BUMP_ROLL * pace * size
                    car.bumpAt = max(car.bumpAt!, car.travelled) + ROAD_BUMP_GAP * (1 + bumpHash(n, 4)) / rough
                }
            }
            if car.uturn?.kind == "spin" && dt > 0 {
                car.cornerRollV = (roll - car.cornerRoll) / dt
                car.cornerRoll = roll
            } else if car.isTaxi || car.police {
                let target = roll * (early && hard ? CORNER_ROLL_GAIN : 1)
                car.cornerRollV += ((target - car.cornerRoll) * CORNER_ROLL_OMEGA * CORNER_ROLL_OMEGA - car.cornerRollV * CORNER_ROLL_DAMP) * dt
                car.cornerRoll += car.cornerRollV * dt
                roll = max(-CORNER_ROLL_LIMIT, min(CORNER_ROLL_LIMIT, car.cornerRoll))
            }
            if car.passBank != 0 {
                roll -= car.passBank * PASS_BANK * min(2.2, max(0.7, car.v / SPEED))
            }
            let peek = car.isTaxi && car.dodgeLateral == -peekLateral() ? passEase(car.pass) : 0
            let over = max(car.pullover, car.aside > 0.4 ? (car.aside - 0.4) / 0.6 : 0)
            let mount = KERB_H * (PULLOVER_MOUNT * over + peek)
            if over > 1e-3 { roll -= PULLOVER_ROLL * over }
            let accel = dt > 1e-6 ? (car.v - car.prevV) / dt : 0
            car.prevV = car.v
            let brakeTarget: Double = car.staged && car.stageLampsOff ? 0 : accel < -BRAKE_ACCEL || car.v < BRAKE_STOP_V ? 1 : 0
            car.brakeLevel += (brakeTarget - car.brakeLevel) * min(1, dt * (brakeTarget > car.brakeLevel ? BRAKE_LIGHT_RISE : BRAKE_LIGHT_FALL))
            var hand: Hand?
            if car.staged {
                hand = car.stageSignal.flatMap { Hand(rawValue: $0) }
            } else if car.state == "turn" {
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
            if hand != car.signalHand {
                car.signalHand = hand
                car.signalT = 0
            }
            let lit = hand != nil && jsMod(car.signalT * TURN_SIGNAL_HZ, 1) < TURN_SIGNAL_DUTY
            car.signalT = hand == nil ? 0 : car.signalT + dt
            car.turnLeftLevel = lit && hand == .left ? 1 : 0
            car.turnRightLevel = lit && hand == .right ? 1 : 0
            let pitchScale = car.isTruck ? TRUCK_PITCH_SCALE : 1
            let targetPitch = max(-0.13, min(0.13, accel * 0.014 * pitchScale))
            let pitchDamping = car.isTruck ? 6 * TRUCK_PITCH_DAMPING_MULT : 6
            car.pitchV += ((targetPitch - car.pitch) * 60 - car.pitchV * pitchDamping) * dt
            car.pitch += car.pitchV * dt
            var wheelieBoost = 0.0
            if car.chompT != nil {
                car.chompT! += dt
                if car.chompT! >= CHOMP_DUR { car.chompT = nil }
                else { wheelieBoost = chompPitch(car.chompT!) }
            }
            if car.wheelieT != nil {
                car.wheelieT! += dt
                if car.wheelieT! >= WHEELIE_DUR { car.wheelieT = nil }
                else { wheelieBoost = max(wheelieBoost, locoWheelie(car.wheelieT!)) }
            }
            var airY = 0.0
            var airPitch = 0.0
            var barrel = 0.0
            var flip = 0.0
            var rampY = 0.0
            var rampPitch = 0.0
            var rampLean = 0.0
            if car.hopFrom != nil {
                let big = car.hopBig == true
                let bridge = car.hopKind == "bridge"
                // Not a free-driven drawbridge jump's: its speed is its own, and the leaf has a floor of its own.
                if hopFloorOn, !(bridge && car.stuntFree), let seen = car.hopSeenAt {
                    let short = HOP_FLOOR_V * dt - (car.travelled - seen)
                    if short > 0 { car.hopFrom! -= short }
                }
                car.hopSeenAt = car.travelled
                let u = (car.travelled - car.hopFrom!) / hopLenOf(car)
                if u >= 1 {
                    car.hopFrom = nil
                    car.hopBig = false
                    car.hopKind = nil
                    car.hopSeenAt = nil
                    car.stuntAir = 0
                    car.bounceT = 0
                    // A hop off a low leaf (`megaRamp`) lands like any other hop: no slam, no Mega Air.
                    let stunt = big && !(bridge && (car.jumpPlan?.flip ?? car.megaPlan?.flip) == false)
                    car.bounceGain = !stunt ? 1
                        : car.jumpPlan != nil ? DRIFT_SLAM * min(1.4, max(0.5, car.jumpPlan!.vyLand / JUMP_REF_VY))
                        : !bridge && car.airPlan != nil ? DRIFT_SLAM * min(1.4, max(0.75, car.airPlan!.vy / AIR_POP))
                        : bridge && car.megaPlan != nil ? DRIFT_SLAM * min(1.4, max(0.75, car.megaPlan!.vyLand / MEGA_REF_VY_LAND))
                        : DRIFT_SLAM
                    car.airPlan = nil
                    car.megaPlan = nil
                    car.jumpPlan = nil
                    car.pitchV -= BOUNCE_PITCH * car.bounceGain!
                    if stunt { car.slamAt = car.travelled }
                    if car.isTaxi { emitLand(car, stunt, bridge ? "bridge" : nil) }
                } else if bridge {
                    let th = bridgeStunt?.angle() ?? 0
                    let leafLen = bridgeStunt?.leafLen ?? 0
                    let reach = leafLen * cos(th)
                    let h = (car.z - car.stuntHinge!) * car.stuntDir!
                    if car.stuntTip == nil && h < reach {
                        rampY = max(0, h) * tan(th)
                        rampPitch = h > 0 ? th : 0
                    } else {
                        if car.stuntTip == nil {
                            car.stuntTip = StuntTip(h: max(reach, h), y: leafLen * sin(th), th: th)
                            if car.stuntFree {
                                // Free driving (`planJump`): the speed it got up the leaf with and the leaf's
                                // own angle, and it comes down where that puts it.
                                let tip2 = car.stuntTip!
                                var plan2 = planJump(car.rampV, th, tip2.y, car.stuntRunway - tip2.h)
                                let farH = 2 * leafLen
                                // Clear of the far bank and higher than an ordinary hop is the stunt; short of
                                // the bank it comes down on the far leaf.
                                plan2.flip = tip2.h + plan2.len > farH && plan2.apex > HOP_HEIGHT
                                let landH2 = max(tip2.h + plan2.len, farH)
                                car.airFrom = car.travelled - (h - tip2.h)
                                car.hopLen = car.airFrom - car.hopFrom! + landH2 - tip2.h
                                car.stuntLand = car.stuntHinge! + car.stuntDir! * landH2
                                car.jumpPlan = plan2
                            } else if airPhysicsOn {
                                let tip2 = car.stuntTip!
                                let tipZ = car.stuntHinge! + car.stuntDir! * tip2.h
                                let plan2 = planMegaAir(car.v, th, tip2.y, bigAirWindow(car.x, tipZ, car.stuntDir!))
                                let landH2 = max(tip2.h + plan2.len, plan2.flip ? 0 : 2 * leafLen)
                                let was = (car.stuntLand! - car.stuntHinge!) * car.stuntDir!
                                car.hopLen = max(1e-6, car.hopLen + landH2 - was)
                                car.stuntLand = car.stuntHinge! + car.stuntDir! * landH2
                                car.megaPlan = plan2
                            }
                        }
                        let tip = car.stuntTip!
                        let landH = (car.stuntLand! - car.stuntHinge!) * car.stuntDir!
                        let span = max(1e-6, landH - tip.h)
                        let uNow = min(1, (car.travelled - car.hopFrom!) / car.hopLen)
                        let flown = max(h, landH - car.hopLen * (1 - uNow))
                        let v = min(1, max(0, (flown - tip.h) / span))
                        // A hop short of the far bank comes down on the far leaf and rides it down.
                        let fromFar = 2 * leafLen - flown
                        let farLeaf = fromFar >= 0 && fromFar <= leafLen * cos(th) ? fromFar * tan(th) : 0
                        if let plan = car.jumpPlan {
                            let x = max(0, flown - tip.h)
                            airY = jumpHeightAt(plan, x)
                            airPitch = jumpPitchAt(plan, x)
                            if farLeaf >= airY {
                                airY = farLeaf
                                airPitch = farLeaf > 0 ? -th : 0
                            }
                        } else if let plan = car.megaPlan {
                            let x = max(0, flown - tip.h)
                            airY = x <= plan.len ? plan.apex - plan.k * pow(x - plan.xp, 2) : 0
                            let climb = -2 * plan.k * (x - plan.xp)
                            airPitch = max(-AIR_PITCH_MAX, min(AIR_PITCH_MAX, AIR_PITCH_FOLLOW * atan(climb)))
                            let farY = plan.flip ? 0 : farLeaf
                            if farY >= airY {
                                airY = farY
                                airPitch = farY > 0 ? -th : 0
                            }
                            airY = max(0, airY)
                        } else {
                            airY = tip.y * (1 - v) + MEGA_AIR_HEIGHT * sin(.pi * v)
                            airPitch = tip.th * cos(.pi * v)
                        }
                        flip = car.megaPlan == nil || car.megaPlan!.flip ? megaFlipAt(v) : 0
                    }
                    car.stuntAir = airY + rampY
                } else if car.hopKind == "ramp", let plan = car.airPlan {
                    // Up the ramp truck and off it (`planRampAir`). On the deck it is a surface under the
                    // wheels, like the leaf, so it goes in as `rampPitch` and skips the sagitta lift.
                    let at = rampPose(car)
                    if at.up { rampY = at.y; rampPitch = at.pitch } else { airY = at.y; airPitch = at.pitch }
                    // The truck is half up on the kerb, so its deck leans: with it on the way up, level again soon after.
                    if let r = car.rampUp, r.roll != 0 {
                        let up = car.travelled - car.hopFrom!
                        let on = at.up ? min(1, up / max(1e-3, r.run * 0.45)) : 1 - min(1, at.u / RAMP_PITCH_BLEND)
                        rampLean = -r.roll * on
                        rampY += (KERB_H / 2) * on
                    }
                    barrel = airRollAt(turns: plan.turns, spin: plan.spin, at.u)
                } else if big, let plan = car.airPlan {
                    airY = airHeightAt(plan, u)
                    let climb = 4 * plan.apex * (1 - 2 * u) / plan.len
                    airPitch = max(-AIR_PITCH_MAX, min(AIR_PITCH_MAX, AIR_PITCH_FOLLOW * atan(climb)))
                    if car.isTaxi { barrel = airRollAt(turns: plan.turns, spin: plan.spin, u) }
                } else {
                    airY = (big ? DRIFT_LAUNCH_HEIGHT : HOP_HEIGHT) * sin(.pi * u)
                    airPitch = (big ? DRIFT_LAUNCH_PITCH : HOP_PITCH) * cos(.pi * u)
                    if big && car.isTaxi { barrel = barrelRollAt(u) }
                }
            } else if car.bounceT != nil {
                car.bounceT! += dt
                if car.bounceT! >= BOUNCE_DUR { car.bounceT = nil }
                else {
                    let bounce = landingBounce(car.bounceT!)
                    airY = bounce < 0 ? bounce * (car.bounceGain ?? 1) : bounce
                    roll += landingRoll(car.bounceT!) * (car.bounceGain ?? 1)
                }
            }
            let ahead2 = CAR_LEN / 2
            let nose = deckHeightAt(car.x + cos(car.yaw) * ahead2, car.z - sin(car.yaw) * ahead2)
            let tail = deckHeightAt(car.x - cos(car.yaw) * ahead2, car.z + sin(car.yaw) * ahead2)
            let deckY = (nose.y + tail.y) / 2 + rampY
            let deckPitch = atan2(nose.y - tail.y, 2 * ahead2) + rampPitch
            roll += car.joltRoll
            let shownPitch = car.pitch + wheelieBoost + airPitch + deckPitch + car.joltPitch
            // The monster wheels hold the taxi up (`ride`), and take it over cars (`overLift`).
            let ride = car.ride + car.overLift
            car.shownLift = airY + deckY + ride
            car.shownPitch = shownPitch
            car.shownBarrel = barrel
            car.shownFlip = flip
            let lift = abs(sin(roll)) * (CAR_W / 2) + abs(sin(shownPitch - deckPitch)) * (CAR_LEN / 2)
            if car.isTaxi {
                var position = SIMD3(car.x, ROAD_Y + bob + lift + airY + mount + car.kerbLift + deckY + ride, car.z)
                // The kerb lean after the sagitta lift (traffic.js): kerbLift is already the wheels' mean.
                var q = quatYXZ(roll + rampLean + car.kerbRoll + car.overRoll, car.yaw, shownPitch + car.kerbPitch + car.overPitch)
                let pivot = SIMD3<Double>(0, BARREL_PIVOT, 0)
                if barrel != 0 {
                    let up = applyQuaternion(pivot, q)
                    q = multiplyQuaternions(q, axisAngle(SIMD3(1, 0, 0), barrel))
                    position = position + up - applyQuaternion(pivot, q)
                }
                if flip != 0 {
                    let up = applyQuaternion(pivot, q)
                    q = multiplyQuaternions(q, axisAngle(SIMD3(0, 0, 1), flip))
                    position = position + up - applyQuaternion(pivot, q)
                }
                taxiPose.position = position
                taxiPose.quaternion = q
                taxiPose.steer = car.driftAmt != 0 ? car.driftSteer : car.wheelAngle
                taxiPose.signDt = dt
                taxiPose.signV = car.v
                updateSign?(dt, car.v)                              // updateTaxiSign(dt, car.v)
                taxiPose.brake = max(car.brakeLevel, runningFor(car) * TAIL_FLOOR)
                taxiPose.turnLeft = car.turnLeftLevel
                taxiPose.turnRight = car.turnRightLevel
                car.posePosition = position
                car.poseQuaternion = q
                continue
            }
            // `toss.y`: come down on the pavement, and driving off it again (Game/Tumble.swift).
            var pos = SIMD3(car.x, ROAD_Y + bob + lift + mount + car.kerbLift + deckY + car.jolt + (car.toss?.y ?? 0), car.z)
            // A scared cop shakes in its tyres (Game/Spook.swift). Drawn only.
            let shake = car.spooked ? SPOOK_SHAKE * sin(stats.time * SPOOK_SHAKE_RATE + Double(car.instanceIndex) * 1.7) : 0
            var quat = quatYXZ(roll + shake, car.yaw + shake * 0.8, shownPitch)
            // Thrown by the boxing glove: a loose body with its own place and turn, and no springs under it.
            if let toss = car.toss, let q = toss.q {
                pos = SIMD3(car.x + toss.x, ROAD_Y + toss.y, car.z + toss.z)
                quat = q
            }
            car.posePosition = pos
            car.poseQuaternion = quat
            var matrix = compose(pos, quat, SIMD3(repeating: CAR_SCALE))
            if let wear = car.wear { wear.matrix = matrix }
            if car.skin != nil && !(car.skinRoot.map { drawnRoots.contains(ObjectIdentifier($0)) } ?? false) { unrootedSkinCount += 1 }
            if car.guest {
                car.skinPose = SkinPose(position: pos, quaternion: quat)
                car.skin?(pos, quat, car)
                continue
            }
            if let skin = car.skin {
                skin(pos, quat, car)
                car.skinPose = SkinPose(position: pos, quaternion: quat)
                car.skinMatrix = matrix
                matrix = zeroMatrix
            }
            writeAmbient(car, matrix)
            if car.skin != nil && car.skinLamps > 0 {
                writeLamps(car, car.skinLamps, car.skinMatrix!)
            }
        }
        syncLampCounts()
        writeBars(t)
    }
}
