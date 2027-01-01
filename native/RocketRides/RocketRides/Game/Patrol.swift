import Foundation

// game/patrol.js: the patrol cruiser's life, and the capture pin.
//
// One cruiser at a time crosses the map: in from an edge near the taxi, a lap of the corners around
// it, out of the opposite edge. Loco Mode inside SPOT_RANGE of it starts a chase; the chase ends in
// a catch (the taxi pinned: touching and slower than PIN_SPEED for PIN_HOLD), or in the taxi getting
// ESCAPE_BLOCKS clear or out of sight, or after CHASE_MAX.

private let PATROL_TIME = 25.0
private let PATROL_REACH = 1
let ESCAPE_BLOCKS = 2.5
private let ESCAPE_RANGE = ESCAPE_BLOCKS * PITCH
let ESCAPE_HOLD = 1.5
let SIGHT_HOLD = 4.5
private let SIGHT_Y = 1.6
private let PURSUIT_FROM = 14.0
private let PURSUIT_FULL = 34.0
let TOUCH_SLACK = 0.15
private let CHASE_MAX = 40.0
private let HANDOFF_GRACE = 1.5
private let RAMMED_GRACE = 1.5
let PIN_SPEED = 3.0
let PIN_HOLD = 0.75
private let RAM_BACKOFF = 1.5
private let PATROL_UTURN_SETTLE = 4.0
// city/ground.js `SLAB_X`/`SLAB_Z` (= SPAN + city/grid.js `SLAB_MARGIN`, ROAD_W * 3).
private let PATROL_SLAB_X = SPAN_X + ROAD_W * 3
private let PATROL_SLAB_Z = SPAN_Z + ROAD_W * 3

/// `createPin(taxi)`: the taxi held still against a cop for PIN_HOLD is caught.
final class Pin {
    private let taxi: Car
    private(set) var held = 0.0
    init(_ taxi: Car) { self.taxi = taxi }
    func reset() { held = 0 }
    func update(_ dt: Double, _ cops: [Car]) -> Car? {
        // A new taxi still flashing in appears stopped, often with a cop alongside: that is not being pinned.
        if taxi.untouchable { held = 0; return nil }
        var on: Car? = nil
        if !taxi.crashed && !taxi.staged && abs(taxi.v) < PIN_SPEED {
            for cop in cops where !cop.crashed && touching(taxi, cop, TOUCH_SLACK) {
                on = cop
                break
            }
        }
        held = on != nil ? held + dt : max(0, held - dt)
        return on != nil && held >= PIN_HOLD ? on : nil
    }
}

struct Ram { var x: Double, z: Double, nx: Double, nz: Double, closing: Double }
/// Where and how hard `cop` is into the taxi: the seam between the two, and the closing speed along it.
func ramOf(_ cop: Car, _ taxi: Car) -> Ram {
    let seam = contact(cop, taxi)!
    let rvx = cos(cop.yaw) * cop.v - cos(taxi.yaw) * taxi.v
    let rvz = -sin(cop.yaw) * cop.v + sin(taxi.yaw) * taxi.v
    return Ram(x: seam.cx, z: seam.cz, nx: seam.nx, nz: seam.nz, closing: max(0, rvx * seam.nx + rvz * seam.nz))
}
func holdArrest(_ cop: Car) {
    cop.v = 0
    cop.roadblock = .infinity
    cop.pursuit = 0
    cop.ram = false
    cop.uturnWanted = false
}

final class Patrol {
    struct Spot2: Equatable { var i: Int, j: Int }
    final class State {
        var phase = "off"
        /// Seconds until the next patrol comes in. The first is short: a run opens with a patrol due.
        var cooldown = 0.0
        var cooldownRange: (Double, Double) = (16, 30)
        /// Seconds this patrol has been on its way in (PATROL_TIME).
        var legTime = 0.0
        /// "in": heading for a corner near the taxi; "out": heading for `exit`.
        var leg = "in"
        var entry: Spot2? = nil
        var exit: Spot2? = nil
        /// The grid direction that points off the map at `exit`.
        var exitD: Int? = nil
        var cop: Car? = nil
        var elapsed = 0.0
        /// Seconds left of HANDOFF_GRACE or RAMMED_GRACE.
        var grace = 0.0
        /// RAMMED_GRACE owed by a ram this frame, spent by the next `update`.
        var rammedGrace = 0.0
        /// The escape clock: seconds of the taxi ESCAPE_BLOCKS clear (ESCAPE_HOLD).
        var clear = 0.0
        /// The other escape clock: seconds of the taxi out of the cop's sight (SIGHT_HOLD).
        var unseen = 0.0
        /// Where a cop that has lost sight of the taxi is driving.
        var searchAt: Spot2? = nil
        var standingDown = 0.0
        var patrols = 0, spotted = 0, caught = 0, lost = 0, hid = 0, rams = 0
    }
    let state = State()
    private let rng: Rng
    private let police: Police
    private let traffic: Traffic
    private let taxi: Car
    private let blocked: () -> Bool
    private let capture: Bool, resume: Bool
    var onSpotted: (Car) -> Void
    var onCaught: (Car, Ram) -> Void
    var onRammed: (Car) -> Void
    var onLost: (Car) -> Void
    var onHid: (Car) -> Void
    private let pin: Pin
    private var aimedAt: String? = nil
    private var cruisingTo: Spot2? = nil
    private struct Sighting { var i: Int, j: Int, d: Int; var ahead: (i: Int, j: Int); var blind = false }
    private var lastSeen: Sighting? = nil
    private var searched = false
    private var turnRoundKey: String? = nil
    private var turnRoundAnswer = false
    private var turnedAt = -Double.infinity

    /// main.js L2125: `createPatrol({rng: makeRng(k === 0 ? runSeed + 66 : runSeed + 6600 + k), police: cruiser,
    /// traffic, taxi, blocked, onSpotted, onCaught, capture: true, resume: true, onRammed, onLost, onHid})`.
    init(rng: Rng, police: Police, traffic: Traffic, taxi: Car, blocked: @escaping () -> Bool = { false },
         capture: Bool = false, resume: Bool = false,
         onSpotted: @escaping (Car) -> Void = { _ in }, onCaught: @escaping (Car, Ram) -> Void = { _, _ in },
         onRammed: @escaping (Car) -> Void = { _ in }, onLost: @escaping (Car) -> Void = { _ in },
         onHid: @escaping (Car) -> Void = { _ in }) {
        self.rng = rng; self.police = police; self.traffic = traffic; self.taxi = taxi; self.blocked = blocked
        self.capture = capture; self.resume = resume
        self.onSpotted = onSpotted; self.onCaught = onCaught; self.onRammed = onRammed; self.onLost = onLost; self.onHid = onHid
        pin = Pin(taxi)
        state.cooldown = rng.range(5, 12)
    }

    /// How fast the two escape clocks run up, 1 for an ordinary taxi (the chameleon paint, `Gear.slip`).
    var slip: () -> Double = { 1 }
    private func gap(_ cop: Car) -> Double { hypot(cop.x - taxi.x, cop.z - taxi.z) }
    private func inSight(_ cop: Car) -> Bool { Sightline.groundLineClear(cop.x, cop.z, taxi.x, taxi.z, SIGHT_Y) }
    private func clampI(_ i: Int) -> Int { max(0, min(GRID_I, i)) }
    private func clampJ(_ j: Int) -> Int { max(0, min(GRID_J, j)) }
    @discardableResult private func routeTo(_ cop: Car, _ target: Spot2) -> Bool {
        let route = findRoute(planOrigin(cop), (target.i, target.j), .service)
        if let route, !route.isEmpty {
            cop.route = route
            cop.routeConsumed = false
            return true
        }
        return false
    }

    /// The junction on `edge` nearest `along` that has a lane driving off the map.
    private func openExit(_ acrossI: Bool, _ edge: Int, _ along: Int) -> (exit: Spot2, exitD: Int) {
        let last = (acrossI ? GRID_J : GRID_I) - 1
        let d = acrossI ? (edge == GRID_I ? DIR.PX : DIR.NX) : (edge == GRID_J ? DIR.PZ : DIR.NZ)
        let net = cityNet!
        func at(_ k: Int) -> Spot2 { acrossI ? Spot2(i: edge, j: k) : Spot2(i: k, j: edge) }
        let from = max(1, min(last, along))
        for off in 0...max(0, last) {
            for k in (off != 0 ? [from - off, from + off] : [from]) {
                if k < 1 || k > last { continue }
                let exit = at(k)
                if net.laneByGrid(d, exit.i, exit.j) != nil { return (exit, d) }
            }
        }
        return (at(from), d)
    }

    private func enter() {
        let acrossI = rng.chance(0.5)
        // JS evaluates only the taken branch of the ternary, so only its rng.int is drawn.
        let entry = acrossI
            ? Spot2(i: Double(taxi.i) > Double(GRID_I) / 2 ? 0 : GRID_I, j: clampJ(taxi.j + rng.int(-1, 1)))
            : Spot2(i: clampI(taxi.i + rng.int(-1, 1)), j: Double(taxi.j) > Double(GRID_J) / 2 ? 0 : GRID_J)
        let (exit, exitD) = openExit(acrossI, acrossI ? GRID_I - entry.i : GRID_J - entry.j,
                                     acrossI ? rng.int(1, GRID_J - 1) : rng.int(1, GRID_I - 1))
        if traffic.enterPolice(1, near: XZ(x: nodeX(entry.i, entry.j), z: nodeZ(entry.i, entry.j))) == 0 {
            state.cooldown = 3
            return
        }
        let cop = traffic.policeCars[traffic.policeCars.count - 1]
        cop.patrol = true
        cop.siren = false
        cop.chase = 0
        cop.route = []
        police.wear(cop, traffic)
        police.setBar("patrol")
        state.cop = cop
        state.phase = "patrol"
        state.leg = "in"
        state.legTime = 0
        state.entry = entry
        state.exit = exit
        state.exitD = exitD
        state.patrols += 1
        cruisingTo = nil
    }

    /// The lap: a corner within PATROL_REACH of the taxi, the shortest of six draws.
    private func cruise(_ cop: Car) {
        let stale = cruisingTo != nil && max(abs(cruisingTo!.i - taxi.i), abs(cruisingTo!.j - taxi.j)) > PATROL_REACH + 1
        if !cop.route.isEmpty && !stale { return }
        if cop.route.isEmpty && cruisingTo != nil && !stale {
            headOut(cop)
            return
        }
        var best: (target: Spot2, route: [Int])? = nil
        for _ in 0..<6 {
            // Object literal: `i` is drawn before `j`.
            let ti = clampI(taxi.i + rng.int(-PATROL_REACH, PATROL_REACH))
            let tj = clampJ(taxi.j + rng.int(-PATROL_REACH, PATROL_REACH))
            let target = Spot2(i: ti, j: tj)
            if let route = findRoute(planOrigin(cop), (target.i, target.j), .service), !route.isEmpty,
               best == nil || route.count < best!.route.count { best = (target, route) }
        }
        guard let best else { return }
        cop.route = best.route
        cop.routeConsumed = false
        cruisingTo = best.target
    }

    private func onExitLane(_ cop: Car) -> Bool { cop.d == state.exitD && cop.i == state.exit!.i && cop.j == state.exit!.j }
    private func headOut(_ cop: Car) {
        state.leg = "out"
        if onExitLane(cop) {
            cop.route = []
            return
        }
        if let route = findRouteOnto(planOrigin(cop), (state.exit!.i, state.exit!.j), state.exitD!, .service), !route.isEmpty {
            cop.route = route
            cop.routeConsumed = false
        } else { routeTo(cop, state.exit!) }
    }
    /// On the exit lane and into the edge junction: the traffic car is retired and the skin drives on alone.
    private func crossOut(_ cop: Car) {
        if onExitLane(cop) {
            if cop.state == "turn" && traffic.retirePolice(cop) {
                police.release(state.exitD!, (isXAxis(state.exitD!) ? PATROL_SLAB_X : PATROL_SLAB_Z) / 2)
                state.cop = nil
                state.phase = "exiting"
            }
            return
        }
        if cop.route.isEmpty { headOut(cop) }
    }

    private func sighting() -> Sighting {
        let d = taxi.state == "turn" ? taxi.dOut : (taxi.route.first ?? taxi.d)
        return Sighting(i: taxi.i, j: taxi.j, d: d, ahead: junctionAhead(taxi, 1))
    }
    /// The junction to drive at: the quarry's, or, already there, the next one the way it was heading.
    private func aimFor(_ cop: Car, _ quarry: Sighting) -> Spot2 {
        var at = Spot2(i: quarry.i, j: quarry.j)
        let origin = planOrigin(cop)
        if origin.i != at.i || origin.j != at.j { return at }
        if isXAxis(quarry.d) { at.i += Int(dirSign(quarry.d)) } else { at.j += Int(dirSign(quarry.d)) }
        return Spot2(i: clampI(at.i), j: clampJ(at.j))
    }

    private func turnRound(_ cop: Car) -> Bool {
        if cop.state != "drive" || cop.uturn != nil { return false }
        if state.elapsed - turnedAt < PATROL_UTURN_SETTLE { return false }
        let target = lastSeen?.blind == true ? lastSeen!.ahead : junctionAhead(taxi, 1)
        let key = "\(cop.lane.id)|\(target.i),\(target.j)"
        if key != turnRoundKey {
            turnRoundKey = key
            turnRoundAnswer = turnsRound(cop, target)
        }
        return turnRoundAnswer
    }

    private func steer(_ cop: Car, _ seen: Bool) {
        if seen {
            lastSeen = sighting()
            state.searchAt = nil
            let key2 = "\(taxi.i),\(taxi.j),\(taxi.route.first.map(String.init) ?? "")"
            if key2 == aimedAt && !cop.route.isEmpty { return }
            if cop.pass > 0 { return }
            routeTo(cop, aimFor(cop, sighting()))
            aimedAt = key2
            return
        }
        // Out of sight: once to where it was last seen heading, then nothing.
        let key = "blind:\(lastSeen!.i),\(lastSeen!.j),\(lastSeen!.d)"
        if key != aimedAt {
            if cop.pass > 0 { return }
            lastSeen!.blind = true
            state.searchAt = aimFor(cop, lastSeen!)
            searched = false
            routeTo(cop, state.searchAt!)
            aimedAt = key
            return
        }
        if searched || !cop.route.isEmpty || cop.pass > 0 { return }
        let origin = planOrigin(cop)
        if origin.i == state.searchAt!.i && origin.j == state.searchAt!.j {
            searched = true
            return
        }
        routeTo(cop, state.searchAt!)
    }

    private func spot(_ cop: Car, _ grace: Double = 0) {
        pin.reset()
        cop.siren = true
        police.setBar("strobe")
        cop.chase = 1
        cop.ram = grace <= 0
        cop.route = []
        state.phase = "chase"
        state.elapsed = 0
        state.clear = 0
        state.unseen = 0
        state.grace = grace
        state.spotted += 1
        aimedAt = nil
        turnedAt = -.infinity
        steer(cop, true)
        onSpotted(cop)
    }
    private func leave(_ cop: Car) {
        cop.siren = false
        police.setBar("off")
        cop.chase = 0
        cop.pursuit = 0
        cop.ram = false
        cop.roadblock = 0
        cop.uturnWanted = false
        cop.route = []
        routeTo(cop, Spot2(i: Double(taxi.i) > Double(GRID_I) / 2 ? 0 : GRID_I, j: Double(taxi.j) > Double(GRID_J) / 2 ? 0 : GRID_J))
        state.phase = "leaving"
        state.standingDown = 0
        state.searchAt = nil
        aimedAt = nil
    }
    /// A chase lost: back on patrol, out by the edge on the far side of the taxi.
    private func resumePatrol(_ cop: Car) {
        leave(cop)
        cop.route = []
        let acrossI = abs(cop.i - taxi.i) >= abs(cop.j - taxi.j)
        let (exit, exitD) = acrossI ? openExit(true, cop.i >= taxi.i ? GRID_I : 0, cop.j) : openExit(false, cop.j >= taxi.j ? GRID_J : 0, cop.i)
        state.exit = exit
        state.exitD = exitD
        police.setBar("patrol")
        state.phase = "patrol"
        headOut(cop)
    }
    private func catchTaxi(_ cop: Car) {
        state.caught += 1
        let ram = ramOf(cop, taxi)
        holdArrest(cop)
        pin.reset()
        state.phase = "arrest"
        onCaught(cop, ram)
    }
    private func retire() {
        state.cop = nil
        state.phase = "off"
        state.cooldown = rng.range(state.cooldownRange.0, state.cooldownRange.1)
        police.shed()
    }
    private func driveOff(_ cop: Car, _ dt: Double) {
        state.standingDown += dt
        let bar = state.standingDown >= STAND_DOWN_TIMEOUT ? SPAWN_CLEARANCE : STAND_DOWN_RANGE
        if gap(cop) < bar {
            if cop.route.isEmpty {
                routeTo(cop, Spot2(i: Double(cop.i) > Double(GRID_I) / 2 ? 0 : GRID_I, j: Double(cop.j) > Double(GRID_J) / 2 ? 0 : GRID_J))
            }
            return
        }
        if traffic.retirePolice(cop) { retire() }
    }

    /// main.js L9654: `patrol.update(dt, {boosting: boost.isEngaged() && !gameOver})`, after the collision pass.
    func update(_ dt: Double, boosting: Bool = false) {
        let rammedGrace = state.rammedGrace
        state.rammedGrace = 0
        if state.phase == "off" {
            if blocked() { return }
            state.cooldown -= dt
            if state.cooldown <= 0 { enter() }
            return
        }
        if state.phase == "exiting" {
            if police.state.loose == nil || police.state.loose!.done { retire() }
            return
        }
        guard let cop = state.cop, !cop.crashed || cop.flat, cop.police else {
            retire()
            return
        }
        // Under the monster wheels: it carries on where it left off once it is up again.
        if cop.flat { return }
        if state.phase == "arrest" { return }
        if taxi.crashed { return }
        let near = gap(cop)
        let sees = boosting && near <= SPOT_RANGE && !taxi.staged && !taxi.fakeSiren   // the fake siren fools them
        if state.phase == "patrol" {
            if blocked() {
                leave(cop)
                return
            }
            if sees {
                spot(cop, rammedGrace)
                return
            }
            if state.leg == "in" {
                state.legTime += dt
                if state.legTime > PATROL_TIME { headOut(cop) } else { cruise(cop) }
            }
            if state.leg == "out" { crossOut(cop) }
            return
        }
        if state.phase == "leaving" {
            driveOff(cop, dt)
            return
        }
        // The fake siren went on: the chase is off, as if the taxi had got clear.
        if taxi.fakeSiren {
            lose(cop)
            return
        }
        state.elapsed += dt
        if rammedGrace > state.grace {
            state.grace = rammedGrace
            cop.ram = false
        }
        let seen = inSight(cop)
        let slips = slip()
        steer(cop, seen)
        if cop.uturn != nil { turnedAt = state.elapsed }
        cop.uturnWanted = turnRound(cop)
        cop.pursuit = max(0, min(1, (near - PURSUIT_FROM) / (PURSUIT_FULL - PURSUIT_FROM)))
        if state.grace > 0 {
            state.grace -= dt
            cop.ram = state.grace <= 0
        }
        if capture {
            if state.grace <= 0 && abs(taxi.v) >= PIN_SPEED && touching(taxi, cop, TOUCH_SLACK) {
                state.rams += 1
                state.grace = RAM_BACKOFF
                cop.ram = false
                onRammed(cop)
                if taxi.crashed { return }
            }
            if pin.update(dt, state.grace <= 0 ? [cop] : []) === cop {
                catchTaxi(cop)
                return
            }
        } else if state.grace <= 0 && touching(taxi, cop, TOUCH_SLACK) {
            catchTaxi(cop)
            return
        }
        state.clear = near > ESCAPE_RANGE ? state.clear + dt * slips : max(0, state.clear - dt)
        state.unseen = seen ? max(0, state.unseen - dt) : state.unseen + dt * slips
        if state.clear >= ESCAPE_HOLD || state.unseen >= SIGHT_HOLD || state.elapsed > CHASE_MAX {
            lose(cop)
        }
    }
    /// The taxi has got away from it.
    private func lose(_ cop: Car) {
        state.lost += 1
        pin.reset()
        if resume { resumePatrol(cop) } else { leave(cop) }
        onLost(cop)
    }

    /// Start the run over (main.js `rerun`): the cruiser off the road, a fresh opening cooldown. The
    /// cooldown range is the difficulty curve's and stays as main.js last pushed it.
    func reset() {
        if let cop = state.cop { traffic.retirePolice(cop) }
        police.shed()
        pin.reset()
        aimedAt = nil
        // `Object.assign(state, freshState, ...)`: every field back to what it was at construction
        // (the tallies were 0 then), with the range kept and a new cooldown drawn.
        state.phase = "off"; state.legTime = 0; state.leg = "in"; state.entry = nil; state.exit = nil; state.exitD = nil
        state.cop = nil; state.elapsed = 0; state.grace = 0; state.rammedGrace = 0; state.clear = 0; state.unseen = 0
        state.searchAt = nil; state.standingDown = 0
        state.patrols = 0; state.spotted = 0; state.caught = 0; state.lost = 0; state.hid = 0; state.rams = 0
        state.cooldown = rng.range(5, 12)
    }
    /// `[min, max]` seconds between patrols, off the difficulty curve; takes effect from the next draw.
    func setCooldownRange(_ min: Double, _ max: Double) { state.cooldownRange = (min, max) }
    /// Take over the nearest of `cops` (inside ESCAPE_RANGE) as a chase: the robbery's getaway is over
    /// and one of the cars that was after the robber comes after the taxi instead (robbery `handOff`).
    @discardableResult func pursueNearest(_ cops: [Car]) -> Car? {
        if taxi.crashed || taxi.staged || taxi.fakeSiren || state.phase == "chase" || state.phase == "arrest" { return nil }
        var best: Car? = nil
        var bestD = ESCAPE_RANGE
        for cop in cops {
            if cop.crashed || cop.staged || !cop.police { continue }
            let d = gap(cop)
            if d < bestD {
                best = cop
                bestD = d
            }
        }
        guard let best else { return nil }
        if let own = state.cop {
            if !traffic.retirePolice(own) { return nil }
            retire()
        }
        best.patrol = true
        police.wear(best, traffic, fade: false)
        state.cop = best
        spot(best)
        state.grace = HANDOFF_GRACE
        best.ram = false
        return best
    }
    /// The taxi has just rammed `cop`: a bump, not an arrest. Called from the collision pass, before `update`.
    func rammed(_ cop: Car) { if cop === state.cop { state.rammedGrace = RAMMED_GRACE } }
    /// The taxi has pulled into the depot: a chase in progress is called off as if it had got clear.
    @discardableResult func hideout() -> Bool {
        guard state.phase == "chase", let cop = state.cop else { return false }
        state.hid += 1
        if resume { resumePatrol(cop) } else { leave(cop) }
        onHid(cop)
        return true
    }
    /// `cop` has spun on the taxi's oil (OilSlick.swift): out of the chase for good. Bar dark, and once it has
    /// collected itself it drives off the map rather than back on patrol, so it cannot spot the taxi again round
    /// the next corner. Answers whether it was this patrol's, and chasing.
    func spunOut(_ cop: Car) -> Bool {
        guard cop === state.cop, state.phase == "chase" else { return false }
        state.lost += 1
        pin.reset()
        leave(cop)
        onLost(cop)
        return true
    }
    /// Is a patrol after the taxi, or has it just caught it? The robbery waits for both.
    func busy() -> Bool { state.phase == "chase" || state.phase == "arrest" }
}
