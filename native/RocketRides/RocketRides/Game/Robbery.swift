import Foundation

// game/robbery.js: the bank robbery. A robber boards at the bank, the police come out for it, and
// the getaway is a heat chase: the drop-off only appears once the taxi has lost them, and is taken
// back if they see it again (`runHeat`; `-getaway classic` is the run of checkpoints it replaced). A
// fleet of cruisers steers to cut the taxi off, throwing junction roadblocks (alone and in pairs) and being recycled from behind.
//
// The scene at the drop-off (game/arrest.js) is the crash agent's port: it is handed in as
// `RobberyArrest`. The fields the web hangs on a cop car for the robbery alone (`summoned`,
// `blocking`, `blockSpent`, `partnerOf`, `partnerStop`, `partnerYaw`, and arrest.js's `arrest`) are
// not on `Car`: they live in `CopNotes`, keyed by the car.

let TRIGGER_RANGE = 12.0
private let COOLDOWN = 70.0
private let CALM_LEVEL = URGENCY_SEGMENTS / 2 + 1
private let MIN_DELIVERED = 2
private let POLICE_CARS = POLICE_FLEET
let LOST_RANGE = 56.0
private let REENTRY_GAP = 1.1
let STAND_DOWN_RANGE = 62.0
let STAND_DOWN_TIMEOUT = 12.0
private let BLOCK_AHEAD = 4
private let BLOCK_REACH = 60.0
private let BLOCK_NEAR = 12.0
private let BLOCK_HOLD = 4.0
private let BLOCK_ACROSS = 1.0
private let BLOCK_GAP = 5.0
private let PAIR_REACH = 80.0
private let PAIR_WAIT = 3.0
private let PAIR_MARGIN = 0.6
private let PAIR_OVERSHOOT = 0.75
private let ARREST_REACH = 6 * PITCH
private let ARREST_CREW = 3
private let ARREST_MIN = 2
private let CUT_OFF_AHEAD = [0, 0, 3, 5]
private let ROBBERY_UTURN_REACH = 2 * PITCH
private let ROBBERY_UTURN_SETTLE = 4.0

// The heat chase. Every number here is measured in game/robbery.js, where the tables are.
/// How far a cop can see the taxi down a clear street: one block.
let SIGHT_RANGE = PITCH
private let SIGHT_Y = 1.6
/// Seconds out of every cop's sight that take the heat from full to nothing.
let HEAT_COOL = 7.0
/// Heat gained per second in sight, while the robber is still hot.
let HEAT_RISE = 0.05
/// ...and once the drop-off is showing, divided by one more each time it has been taken back; at
/// HEAT_RESCIND the drop-off is gone again.
let HEAT_RESPOT = 0.5
let HEAT_RESCIND = 0.5
/// The corners a blind fleet works round while the drop-off is showing, as steps from it.
private let SEARCH = [(1, 0), (-1, 1), (0, -2), (2, 1), (-1, -1), (0, 1), (-2, 0), (1, -1), (1, 2)]
/// Seconds between lost cops being swapped for one joining the search.
private let SEARCH_GAP = 2.0
/// Seconds between cops coming in during a heat chase, in place of REENTRY_GAP.
let HEAT_ENTRY_GAP = 7.0
/// The heat holds until a cop has first seen the taxi, and this many seconds at the most.
let HEAT_ARRIVE = 12.0
/// A scared cop's `chase`: how hard it drives while it runs from the taxi (Game/Spook.swift).
private let SPOOK_CHASE = 0.45
/// How fast the heat falls while a scared cop is looking at the taxi, against out of sight.
private let SPOOK_COOL = 0.5

/// What the web keeps on a cop car object for the robbery and the arrest scene.
final class CopNote {
    /// The junction key a partner has been called to.
    var summoned: String? = nil
    /// The junction key this cop is standing across.
    var blocking: String? = nil
    /// The junction it has already had its one chance to block.
    var blockSpent: String? = nil
    /// The lead a partner stands beside.
    var partnerOf: Car? = nil
    var partnerStop: Double? = nil
    var partnerYaw: Double? = nil
    /// The drop-off this cop is searching round (`Robbery.drawn` when it was drawn).
    var searching: Int? = nil
    /// game/arrest.js: this car belongs to the scene at the drop-off.
    var arrest = false
    /// `turning` (a WeakMap in the JS): the U-turn memo.
    var turnAt = -Double.infinity
    var turnKey: String? = nil
    var turnAnswer = false
}
enum CopNotes {
    private static var table: [ObjectIdentifier: (car: Car, note: CopNote)] = [:]
    static func of(_ car: Car) -> CopNote {
        if let e = table[ObjectIdentifier(car)] { return e.note }
        let note = CopNote()
        table[ObjectIdentifier(car)] = (car, note)
        return note
    }
    /// Drop the notes of cars that have left the road (a JS car object simply goes away).
    static func prune(_ live: [Car]) {
        if table.count <= live.count { return }
        let keep = Set(live.map { ObjectIdentifier($0) })
        table = table.filter { keep.contains($0.key) }
    }
    static func reset() { table = [:] }
}

/// game/arrest.js, as game/robbery.js uses it.
protocol RobberyArrest: AnyObject {
    func abandon()
    func begin(_ at: Spot, _ figure: FareFigure, _ crew: [Car])
    func active() -> Bool
    func update(_ dt: Double)
}

/// `city.bank` as the robbery reads it (city/bank.js `bankSite`; baked by tools/storystate.mjs).
struct RobberySite { var door: XZ }

private struct RobberyPose { var x: Double, z: Double, yaw: Double; var travelled = 0.0 }

/// Two cars' circles further apart than `margin`?
private func apart(_ a: RobberyPose, _ b: RobberyPose, _ margin: Double) -> Bool {
    let reach = 2 * CIRCLE_R + margin
    for sa in [1.0, -1.0] {
        for sb in [1.0, -1.0] {
            let dx = b.x + sb * cos(b.yaw) * CIRCLE_OFFSET - (a.x + sa * cos(a.yaw) * CIRCLE_OFFSET)
            let dz = b.z - sb * sin(b.yaw) * CIRCLE_OFFSET - (a.z - sa * sin(a.yaw) * CIRCLE_OFFSET)
            if dx * dx + dz * dz < reach * reach { return false }
        }
    }
    return true
}
func robberyNearestJunction(_ x: Double, _ z: Double) -> Spot {
    var best = Spot(i: 0, j: 0)
    var bestD = Double.infinity
    for i in 0...GRID_I {
        for j in 0...GRID_J {
            let d = abs(nodeX(i, j) - x) + abs(nodeZ(i, j) - z)
            if d < bestD {
                bestD = d
                best = Spot(i: i, j: j)
            }
        }
    }
    return best
}

final class Robbery {
    struct State {
        /// Is one running right now?
        var active = false
        /// ...and are the police out for it yet? Lags `active` by the robber's line (holdAlarm).
        var alarmed = false
        /// Sim seconds since the last one ended. Starts clear.
        var since = COOLDOWN
        /// Seconds since a cop last came onto the map (REENTRY_GAP).
        var sinceEntry = 0.0
        /// Seconds since the last event ended, while its cop cars are still driving off.
        var standingDown = 0.0
        var count = 0
        var roadblocks = 0
        /// Seconds since a roadblock last went up (BLOCK_GAP). Starts clear.
        var sinceBlock = BLOCK_GAP
        var pairs = 0
        /// Is this getaway a heat chase? Latched at the bank.
        var heatChase = false
        /// The heat, 1..0: the robber fare's, for the HUD.
        var heat = 0.0
        /// Can a cop see the taxi this frame? Always true outside a heat chase.
        var seen = true
        /// The junction the taxi was last seen heading into: where a blind fleet goes.
        var lastSeen: (i: Int, j: Int)? = nil
        /// Has any cop seen the taxi yet this event, and seconds since the alarm (HEAT_ARRIVE).
        var spotted = false
        var sinceAlarm = 0.0
        /// How many times a drop-off has appeared, this run.
        var lost = 0
        /// How many times a cop has taken this getaway's drop-off back.
        var respotted = 0
        /// Are the police running scared? See `spook`.
        var spook = false
        /// Has the taxi cleared every one of them off the road since? Nobody else is sent this getaway.
        var cleared = false
    }
    var state = State()
    let site: RobberySite
    let junction: Spot
    let arrest: RobberyArrest?
    private let taxi: Car
    private let fares: FareSystem
    private let traffic: Traffic
    private let onBoard: (Fare) -> Void
    private let holdAlarm: Bool
    private let busy: () -> Bool
    private let handOff: ([Car]) -> Void
    private let inShot: ((Double, Double) -> Bool)?
    private let scripted: Bool
    private let trigger: String
    private let forced: () -> Bool
    /// The frame the heat runs out and the drop-off appears, and the frame a cop takes it away again.
    private let onCooled: (Fare) -> Void
    private let onRespotted: (Fare) -> Void
    /// How fast the heat runs down out of sight, 1 for an ordinary taxi (the chameleon paint, `Gear.slip`).
    private let slip: () -> Double
    private var partner: Car? = nil
    private var partnerLead: Car? = nil
    private var robber: Fare? = nil
    private struct Aim: Equatable { var i: Int, j: Int; var plan: String }
    private var aimedAt: Aim? = nil
    private var clock = 0.0
    private var searchAt = 0
    /// How many drop-offs have been drawn, never reset: which one a cop is searching round.
    private var drawn = 0

    /// main.js L1946: `createRobbery({site: city.bank, taxi, fares, traffic, scripted: true, trigger: 'fare',
    /// holdAlarm: true, busy, forced, inShot, handOff, onBoard})`.
    init(site: RobberySite, taxi: Car, fares: FareSystem, traffic: Traffic, arrest: RobberyArrest? = nil,
         onBoard: @escaping (Fare) -> Void = { _ in }, holdAlarm: Bool = false, busy: @escaping () -> Bool = { false },
         handOff: @escaping ([Car]) -> Void = { _ in }, inShot: ((Double, Double) -> Bool)? = nil,
         scripted: Bool = false, trigger: String = "drive", forced: @escaping () -> Bool = { false },
         onCooled: @escaping (Fare) -> Void = { _ in }, onRespotted: @escaping (Fare) -> Void = { _ in },
         slip: @escaping () -> Double = { 1 }) {
        self.site = site; self.taxi = taxi; self.fares = fares; self.traffic = traffic; self.arrest = arrest
        self.onBoard = onBoard; self.holdAlarm = holdAlarm; self.busy = busy; self.handOff = handOff
        self.inShot = inShot; self.scripted = scripted; self.trigger = trigger; self.forced = forced
        self.onCooled = onCooled; self.onRespotted = onRespotted; self.slip = slip
        junction = robberyNearestJunction(site.door.x, site.door.z)
    }

    /// The robbery's own cars: every cop that is not a patrol's.
    func fleet() -> [Car] { traffic.policeCars.filter { !$0.patrol } }
    /// ...and the ones still after the taxi: not one it has caught while it was scared (`beaten`), nor one that has
    /// spun on its oil (`spunOut` below), which stays in the fleet until it is out of the picture, so nobody is sent
    /// in to replace it on the spot.
    private func hunters() -> [Car] { fleet().filter { !$0.beaten && !$0.spunOut } }
    /// `cop` has spun on the taxi's oil (OilSlick.swift) and is out of this getaway: bar dark, no longer looking,
    /// and off to the far side of town as if it had been stood down (`stop`). Once it is out of the picture the
    /// fleet's own recycling sends a fresh one, so oil buys a gap and not the whole getaway.
    @discardableResult func spunOut(_ cop: Car) -> Bool {
        let note = CopNotes.of(cop)
        guard state.active, fleet().contains(where: { $0 === cop }), !note.arrest else { return false }
        cop.spunOut = true
        cop.siren = false
        cop.chase = 0
        cop.pursuit = 0
        letGo(cop)
        if partner === cop { partner = nil; partnerLead = nil }
        cop.route = findRoute(planOrigin(cop), farCorner(), .service) ?? []
        cop.routeConsumed = false
        return true
    }
    /// The corner of the map furthest from the taxi.
    private func farCorner() -> (i: Int, j: Int) {
        (Double(taxi.i) > Double(GRID_I) / 2 ? 0 : GRID_I, Double(taxi.j) > Double(GRID_J) / 2 ? 0 : GRID_J)
    }
    /// Off whatever block, brake check or summons it was on, so it can be sent somewhere else.
    private func letGo(_ cop: Car) {
        let note = CopNotes.of(cop)
        cop.roadblock = 0
        note.blocking = nil
        note.partnerOf = nil
        note.summoned = nil
        cop.joinBlock = nil
        note.partnerStop = nil
        cop.uturnWanted = false
    }

    // MARK: running scared (Game/Spook.swift)

    /// One cop running scared: bar dark, off its route and any roadblock, and painted for it.
    private func scare(_ cop: Car) {
        letGo(cop)
        cop.spooked = true
        cop.siren = false
        cop.route = []
        cop.routeConsumed = false
        traffic.scareCop(cop, true)
    }
    /// The taxi has the pill: every cop in the chase runs from it until there are none left or the robber is
    /// dropped off. Answers how many are running.
    @discardableResult func spook() -> Int {
        if !state.active || !state.alarmed { return 0 }
        state.spook = true
        partner = nil
        partnerLead = nil
        aimedAt = nil
        let scared = hunters().filter { !$0.crashed }
        scared.forEach(scare)
        return scared.count
    }
    /// Over it: the livery back, and the bar and the chase with it for all but those out of it for good.
    private func calm() {
        state.spook = false
        aimedAt = nil
        for cop in fleet() where cop.spooked {
            cop.spooked = false
            // One that went round on the oil while it ran is as out of the chase as one that was caught.
            let out = cop.beaten || cop.spunOut || cop.crashed
            cop.siren = !out
            cop.chase = out ? 0 : 1
            cop.uturnWanted = false
            traffic.scareCop(cop, false)
        }
    }
    /// The boxing glove has punched one while it was scared (`eat` is the taxi's own way). It is out of the
    /// chase for good: its own paint back, its bar dark, off across town, and gone once nobody can see it go.
    @discardableResult func beat(_ cop: Car) -> Bool {
        if !cop.spooked || cop.beaten { return false }
        letGo(cop)
        cop.beaten = true
        cop.spooked = false
        cop.siren = false
        cop.chase = 0
        traffic.scareCop(cop, false)
        cop.route = findRoute(planOrigin(cop), farCorner(), .service) ?? []
        cop.routeConsumed = false
        return true
    }
    /// The taxi has flattened one: off the map on this frame.
    func eat(_ cop: Car) -> Bool {
        if !cop.spooked || cop.beaten { return false }
        letGo(cop)
        return traffic.retirePolice(cop)
    }
    /// Somewhere to run: of the junctions within three blocks of this cop, the route whose nearest pass to
    /// the taxi is furthest from it, with the far end breaking ties.
    private func boltHole(_ cop: Car) -> [Int]? {
        let from = planOrigin(cop)
        func off(_ i: Int, _ j: Int) -> Double { jsHypot(nodeX(i, j) - taxi.x, nodeZ(i, j) - taxi.z) }
        var spots: [(i: Int, j: Int, d: Double)] = []
        for i in stride(from: max(0, from.i - 3), through: min(GRID_I, from.i + 3), by: 1) {
            for j in stride(from: max(0, from.j - 3), through: min(GRID_J, from.j + 3), by: 1) {
                let steps = abs(i - from.i) + abs(j - from.j)
                if steps >= 2 && steps <= 3 { spots.append((i, j, off(i, j))) }
            }
        }
        var best: (route: [Int], score: Double)? = nil
        // The six furthest, since each one is a route to plan.
        let far = spots.enumerated().sorted { $0.element.d != $1.element.d ? $0.element.d > $1.element.d : $0.offset < $1.offset }
        for (_, spot) in far.prefix(6) {
            guard let route = findRoute(from, (spot.i, spot.j), .service), !route.isEmpty else { continue }
            var i = from.i, j = from.j
            var near = Double.infinity
            for d in route {
                if isXAxis(d) { i += Int(dirSign(d)) } else { j += Int(dirSign(d)) }
                near = min(near, off(i, j))
            }
            let score = near + 0.25 * spot.d
            if best == nil || score > best!.score { best = (route, score) }
        }
        return best?.route
    }
    /// One frame of running away. Keyed like the chase, on the junction the taxi is heading into, and left
    /// alone in between. One pointed at a taxi close by turns round in the road first.
    private func steerScared() {
        let at = Aim(i: taxi.i, j: taxi.j, plan: "scared")
        let moved = aimedAt != at
        for cop in hunters() {
            if cop.crashed { continue }
            // One the monster wheels had flattened when the pill was taken, back up on its own.
            if !cop.spooked { scare(cop) }
            cop.chase = SPOOK_CHASE
            let note = CopNotes.of(cop)
            let dx = taxi.x - cop.x
            let dz = taxi.z - cop.z
            let away = jsHypot(dx, dz)
            let facing = (cos(cop.yaw) * dx - sin(cop.yaw) * dz) / max(1e-6, away)
            let settled = clock - note.turnAt >= ROBBERY_UTURN_SETTLE
            if cop.uturn != nil { note.turnAt = clock }
            cop.uturnWanted = cop.state == "drive" && cop.uturn == nil && settled && facing > 0.5 && away < ROBBERY_UTURN_REACH
            if cop.pass > 0 || (!moved && !cop.route.isEmpty) { continue }
            if let route = boltHole(cop) {
                cop.route = route
                cop.routeConsumed = false
            }
        }
        aimedAt = at
    }
    private func clearFleet() {
        arrest?.abandon()
        for cop in fleet() { traffic.retirePolice(cop) }
        CopNotes.prune(traffic.policeCars)
    }
    private func seen(_ car: Car) -> Bool { inShot?(car.x, car.z) ?? false }
    func range() -> Double { hypot(taxi.x - site.door.x, taxi.z - site.door.z) }

    /// The junction `steps` of the taxi's plan ahead of it.
    private func cutOffFor(_ steps: Int) -> (i: Int, j: Int) {
        let route = taxi.route
        if steps <= 0 || route.isEmpty { return (taxi.i, taxi.j) }
        var i = taxi.i, j = taxi.j
        for k in 0..<min(steps, route.count) {
            let d = route[k]
            if isXAxis(d) { i += Int(dirSign(d)) } else { j += Int(dirSign(d)) }
        }
        return (max(0, min(GRID_I, i)), max(0, min(GRID_J, j)))
    }

    private func wantsToTurnRound(_ car: Car, _ steps: Int) -> Bool {
        let note = CopNotes.of(car)
        if car.state != "drive" || car.uturn != nil {
            if car.uturn != nil { note.turnAt = clock }
            return false
        }
        if note.summoned != nil || car.roadblock > 0 || note.blocking != nil || car.joinBlock != nil || note.partnerStop != nil { return false }
        if hypot(car.x - taxi.x, car.z - taxi.z) > ROBBERY_UTURN_REACH { return false }
        if clock - note.turnAt < ROBBERY_UTURN_SETTLE { return false }
        let target = junctionAhead(taxi, max(1, steps))
        let key = "\(car.lane.id)|\(target.i),\(target.j)"
        if note.turnKey != key {
            note.turnKey = key
            note.turnAnswer = turnsRound(car, target)
        }
        return note.turnAnswer
    }

    /// Each cop is routed at a junction a different number of steps down the taxi's plan, re-planned
    /// only when the taxi's junction or plan moves.
    private func steerChase() {
        if state.heatChase && !state.seen && state.lastSeen != nil { steerBlind(); return }
        let at = Aim(i: taxi.i, j: taxi.j, plan: taxi.route.prefix(CUT_OFF_AHEAD.max()!).map(String.init).joined(separator: ","))
        let moved = aimedAt == nil || aimedAt != at
        var nth = 0
        for car in hunters() {
            if car.crashed { continue }
            car.chase = 1
            let steps = CUT_OFF_AHEAD[nth % CUT_OFF_AHEAD.count]
            nth += 1
            car.uturnWanted = wantsToTurnRound(car, steps)
            if !moved && !car.route.isEmpty { continue }
            if car.pass > 0 { continue }
            if CopNotes.of(car).summoned != nil { continue }
            var route = findRoute(planOrigin(car), cutOffFor(steps), .service)
            if let r = route, r.isEmpty {
                route = findRoute(planOrigin(car), cutOffFor(steps + CUT_OFF_AHEAD.count), .service)
            }
            if let route, !route.isEmpty { car.route = route }
            car.routeConsumed = false
        }
        aimedAt = at
    }

    /// Out of sight, the fleet goes to where the taxi was last seen, planned once per sighting. A cop
    /// that gets there with nothing more to go on rolls the ordinary dice at each junction.
    private func steerBlind() {
        let to = state.lastSeen!
        let at = Aim(i: to.i, j: to.j, plan: "blind")
        if aimedAt == at { return }
        for car in hunters() {
            if car.crashed { continue }
            car.chase = 1
            car.uturnWanted = false
            let note = CopNotes.of(car)
            if car.pass > 0 || note.summoned != nil || car.roadblock > 0 || note.blocking != nil { continue }
            car.route = findRoute(planOrigin(car), to, .service) ?? []
            car.routeConsumed = false
        }
        aimedAt = at
    }
    /// The search, once the drop-off is showing: each cop drives to a corner near it and on to the next.
    /// One too far off to matter is swapped for one coming in on that side of town.
    private func search(_ robber: Fare) {
        let i = robber.target.i, j = robber.target.j
        if state.sinceEntry >= SEARCH_GAP {
            let near = XZ(x: nodeX(i, j), z: nodeZ(i, j))
            let gone = fleet().first { c in
                (c.crashed && !c.flat) || (!seen(c) && hypot(c.x - taxi.x, c.z - taxi.z) > LOST_RANGE && hypot(c.x - near.x, c.z - near.z) > LOST_RANGE)
            }
            if gone != nil ? traffic.retirePolice(gone!) : fleet().count < wanted() {
                state.sinceEntry = 0
                traffic.enterPolice(1, near: near)
            }
        }
        for car in hunters() {
            if car.crashed { continue }
            car.chase = 1
            car.uturnWanted = false
            let note = CopNotes.of(car)
            if car.pass > 0 || note.summoned != nil || car.roadblock > 0 || note.blocking != nil { continue }
            if note.searching == drawn && !car.route.isEmpty { continue }
            let (di, dj) = SEARCH[searchAt % SEARCH.count]
            searchAt += 1
            let to = (i: max(0, min(GRID_I, i + di)), j: max(0, min(GRID_J, j + dj)))
            car.route = findRoute(planOrigin(car), to, .service) ?? []
            car.routeConsumed = false
            note.searching = drawn
        }
        aimedAt = nil
    }
    private func entryGap() -> Double { state.heatChase ? HEAT_ENTRY_GAP : REENTRY_GAP }
    /// Does any cop in the fleet see the taxi? The patrol's own test, within SIGHT_RANGE.
    private func anyCopSees() -> Bool {
        hunters().contains { cop in
            if cop.crashed { return false }
            let dx = cop.x - taxi.x, dz = cop.z - taxi.z
            if dx * dx + dz * dz > SIGHT_RANGE * SIGHT_RANGE { return false }
            return Sightline.groundLineClear(cop.x, cop.z, taxi.x, taxi.z, SIGHT_Y)
        }
    }
    /// One frame of the heat chase: who can see the taxi, the meter, and the drop-off appearing once it
    /// is empty. Seen on the way there, the heat climbs again, and at HEAT_RESCIND the drop-off is gone.
    private func runHeat(_ dt: Double) {
        state.sinceAlarm += dt
        // The fake siren: they are all looking at a cop car, from the first second of the getaway.
        let fooled = taxi.fakeSiren
        let eyes = !fooled && anyCopSees()
        if eyes || state.sinceAlarm >= HEAT_ARRIVE { state.spotted = true }
        // A cop driving for its life is not looking for anybody, so a scared fleet has lost the taxi, only
        // slower than one that really has (SPOOK_COOL).
        let scared = state.spook
        let sees = !scared && !fooled && (eyes || !state.spotted)
        if sees || scared || state.lastSeen == nil { state.lastSeen = (taxi.i, taxi.j) }
        // A fresh sighting re-aims the chase at the taxi on this frame rather than at the next junction.
        if sees && !state.seen { aimedAt = nil }
        state.seen = sees
        guard let robber else { state.heat = 0; return }
        if sees { robber.heat = min(1, robber.heat + (robber.hot ? HEAT_RISE : HEAT_RESPOT / Double(1 + state.respotted)) * dt) }
        else { robber.heat = max(0, robber.heat - dt * slip() * (scared && eyes ? SPOOK_COOL : 1) / HEAT_COOL) }
        state.heat = robber.heat
        if !robber.hot {
            if robber.heat < HEAT_RESCIND || !fares.rescind(robber) { return }
            state.respotted += 1
            onRespotted(robber)
            return
        }
        if robber.heat > 0 { return }
        guard fares.reveal(robber, taxi, fleet().filter { !$0.crashed }.map { XZ(x: $0.x, z: $0.z) }) != nil else { return }
        drawn += 1
        state.lost += 1
        state.heat = 0
        onCooled(robber)
    }

    private struct PathAt { var i: Int, j: Int, enter: Int, inside: Bool }
    /// The junctions the taxi is about to cross, with the heading it enters each on.
    private func upcoming() -> [PathAt] {
        var i = taxi.i, j = taxi.j
        var out = [PathAt(i: i, j: j, enter: taxi.d, inside: taxi.state == "turn")]
        var steps: [Int] = []
        if taxi.state == "turn" { steps.append(taxi.dOut) }
        steps += taxi.route
        for k in 0..<min(BLOCK_AHEAD, steps.count) {
            let d = steps[k]
            if isXAxis(d) { i += Int(dirSign(d)) } else { j += Int(dirSign(d)) }
            out.append(PathAt(i: i, j: j, enter: d, inside: false))
        }
        return out
    }
    /// How far along its turn `cop` is square across the lane the taxi comes in on, or nil.
    private func acrossPoint(_ cop: Car, _ at: PathAt) -> Double? {
        guard let lane = cityNet.laneByGrid(at.enter, at.i, at.j) else { return nil }
        let end = lane.path.at(lane.length)
        let centre = isXAxis(at.enter) ? nodeZ(at.i, at.j) : nodeX(at.i, at.j)
        let laneLine = isXAxis(at.enter) ? end.z : end.x
        let mid = laneOffsetFor(at.enter, at.i, at.j) <= LANE + 1e-9 ? centre : (laneLine + centre) / 2
        var best: (off: Double, travelled: Double)? = nil
        for n in 1...11 {
            let p = turnPointAt(cop, Double(n) / 16)
            let off = abs(isXAxis(at.enter) ? p.z - mid : p.x - mid)
            if best == nil || off < best!.off { best = (off, p.travelled) }
        }
        return best != nil && best!.off <= BLOCK_ACROSS ? best!.travelled : nil
    }
    private func key(_ car: Car) -> String { "\(car.i),\(car.j)" }
    private func inBox(_ car: Car, _ k: String) -> Bool { !car.crashed && car.state == "turn" && key(car) == k }

    private func holdRoadblocks(_ dt: Double) {
        state.sinceBlock += dt
        let path = state.heatChase && !state.seen ? [] : upcoming()
        var onPath: [String: PathAt] = [:]
        for at in path { onPath["\(at.i),\(at.j)"] = at }
        for cop in hunters() {
            if cop.crashed { continue }
            let note = CopNotes.of(cop)
            if let blocking = note.blocking {
                let lead = note.partnerOf
                let over = onPath[blocking] == nil || cop.roadblock <= 0 || taxi.crashed || cop.state != "turn"
                    || (lead != nil && CopNotes.of(lead!).blocking == nil)
                if over, let lead, cop.state == "turn", inBox(lead, blocking) {
                    // A partner holds for as long as its lead is still in the box.
                    cop.roadblock = max(cop.roadblock, 2 * dt)
                } else if over {
                    cop.roadblock = 0
                    note.blocking = nil
                    note.partnerOf = nil
                }
                continue
            }
            if note.summoned != nil { continue }
            if cop.state != "turn" {
                note.blockSpent = nil
                continue
            }
            let k = key(cop)
            if note.blockSpent == k || cop.roadblock > 0 { continue }
            if state.sinceBlock < BLOCK_GAP || fleet().contains(where: { CopNotes.of($0).blocking != nil }) { continue }
            guard let at = onPath[k], !at.inside else { continue }
            if cop.turn?.hand == "straight" && cop.d == opposite(at.enter) { continue }
            if cop.d == at.enter { continue }
            if cop.pass > 0 { continue }
            let reach = abs(nodeX(at.i, at.j) - taxi.x) + abs(nodeZ(at.i, at.j) - taxi.z)
            if reach > BLOCK_REACH || reach < BLOCK_NEAR { continue }
            let stopAt = acrossPoint(cop, at)
            let travelled = cop.turnT * cop.turnLen
            let late = travelled + stopDistance(cop.v) - (stopAt ?? 0)
            if stopAt == nil || late > 2 * cop.v * dt {
                note.blockSpent = k
                continue
            }
            if late < 0 { continue }
            if traffic.cars.contains(where: { $0 !== cop && !$0.crashed && $0.state == "turn" && $0.i == cop.i && $0.j == cop.j }) { continue }
            let cx = nodeX(cop.i, cop.j)
            let cz = nodeZ(cop.i, cop.j)
            if traffic.cars.contains(where: { $0 !== cop && !$0.crashed && abs($0.x - cx) < halfRoadZ(cop.i) + CAR_LEN / 2 && abs($0.z - cz) < halfRoadX(cop.j) + CAR_LEN / 2 }) { continue }
            cop.roadblock = BLOCK_HOLD
            cop.blockAxis = at.enter
            note.blocking = k
            note.blockSpent = k
            note.partnerOf = nil
            state.roadblocks += 1
            state.sinceBlock = 0
            summonPartner(cop, at)
        }
        pairUp(onPath)
    }
    private func turnYaw(_ d: Int, _ dOut: Int, _ t: Double) -> Double {
        let a = dirYaw(d)
        let delta = (dirYaw(dOut) - a + .pi * 3).truncatingRemainder(dividingBy: .pi * 2) - .pi
        return a + delta * t
    }
    private func dismiss(_ cop: Car) {
        let note = CopNotes.of(cop)
        note.summoned = nil
        cop.joinBlock = nil
        note.partnerStop = nil
        if partner === cop {
            partner = nil
            partnerLead = nil
        }
        aimedAt = nil
    }
    /// A second cop for the roadblock `lead` has just thrown: the nearest free one that can reach the
    /// junction by another arm and carry on out of it.
    private func summonPartner(_ lead: Car, _ at: PathAt) {
        let J = (i: at.i, j: at.j)
        let jx = nodeX(J.i, J.j)
        let jz = nodeZ(J.i, J.j)
        let free = hunters()
            .filter { c in c !== lead && !c.crashed && CopNotes.of(c).blocking == nil && !c.passing && c.pass == 0 && c.roadblock == 0 && c.state == "drive" }
            .map { (c: $0, d: abs($0.x - jx) + abs($0.z - jz)) }
            .filter { $0.d <= PAIR_REACH }
            .enumerated().sorted { $0.element.d != $1.element.d ? $0.element.d < $1.element.d : $0.offset < $1.offset }
            .map { $0.element }
        for (c, _) in free {
            let from = planOrigin(c)
            var best: (toJ: [Int], last: Int)? = nil
            for last2 in [0, 1, 2, 3] {
                if last2 == at.enter || cityNet.laneByGrid(last2, J.i, J.j) == nil { continue }
                let toJ2: [Int]? = from.i == J.i && from.j == J.j && from.d == last2 ? [] : findRouteOnto(from, J, last2, .service)
                if let toJ2, best == nil || toJ2.count < best!.toJ.count { best = (toJ2, last2) }
            }
            guard let best else { continue }
            for e in [best.last, leftOf(best.last), rightOf(best.last)] {
                let nb = (i: J.i + (isXAxis(e) ? Int(dirSign(e)) : 0), j: J.j + (isXAxis(e) ? 0 : Int(dirSign(e))))
                if nb.i < 0 || nb.i > GRID_I || nb.j < 0 || nb.j > GRID_J { continue }
                let onward = findRoute(RouteFrom(i: J.i, j: J.j, d: best.last), nb, .service)
                if onward?.first != e { continue }
                c.route = best.toJ + onward!
                c.routeConsumed = false
                CopNotes.of(c).summoned = CopNotes.of(lead).blocking
                lead.roadblock += PAIR_WAIT
                partner = c
                partnerLead = lead
                return
            }
        }
    }
    /// Where on its coming turn the partner can stand across the other lane without touching the lead.
    private func partnerStop(_ g: PlannedTurn?, _ lead: Car, _ at: PathAt, _ d: Int) -> (travelled: Double, yaw: Double)? {
        guard let g else { return nil }
        let x = isXAxis(at.enter)
        let centre = x ? nodeZ(at.i, at.j) : nodeX(at.i, at.j)
        func lat(_ px: Double, _ pz: Double) -> Double { (x ? pz : px) - centre }
        let aLat = lat(lead.x, lead.z)
        let laneOff = laneOffsetFor(at.enter, at.i, at.j)
        let lines = abs(aLat) < 0.5 ? [laneOff, -laneOff] : [-aLat]
        let dOut = cityNet.dirOfLane(cityNet.laneById[g.turn.outLane]!)
        func poseLead(_ t: Double) -> RobberyPose {
            let p = turnPointAt(lead, t)
            return RobberyPose(x: p.x, z: p.z, yaw: turnYaw(lead.d, lead.dOut, t), travelled: p.travelled)
        }
        // `{ ...g, d, dOut }`: the planned turn standing in for a car mid-turn.
        func poseArc(_ t: Double) -> RobberyPose {
            let p = curvedTurn(g.turn) ? g.turn.path.at(t * g.turn.path.length) : bezier(g.entry, g.control, g.exit, t)
            return RobberyPose(x: p.x, z: p.z, yaw: turnYaw(d, dOut, t), travelled: g.leadIn + t * (g.turnLen - g.leadIn))
        }
        let road = dirYaw(at.enter)
        let diagonals = [road + .pi / 4, road - .pi / 4]
        func hits(_ a: RobberyPose, _ b: RobberyPose) -> Bool { !apart(a, b, PAIR_MARGIN) }
        let leadAt = (lead.slewTarget != nil ? [lead.slewTarget!] : diagonals).map { RobberyPose(x: lead.x, z: lead.z, yaw: $0) }
        let span = lead.turnLen - lead.leadIn
        let from = max(0, (lead.turnT * lead.turnLen - lead.leadIn) / span)
        var leadOut: [RobberyPose] = []
        for k in 0...16 { leadOut.append(poseLead(from + (1 - from) * (Double(k) / 16))) }
        for n in 1...22 {
            let p = poseArc(Double(n) / 32)
            if leadAt.contains(where: { hits(p, $0) }) { return nil }
            let off = lines.map { abs(lat(p.x, p.z) - $0) }.min()!
            if off > BLOCK_ACROSS { continue }
            let past = poseArc(Double(n) / 32 + PAIR_OVERSHOOT / (g.turnLen - g.leadIn))
            for yaw in diagonals {
                let stood = [RobberyPose(x: p.x, z: p.z, yaw: yaw), RobberyPose(x: past.x, z: past.z, yaw: yaw)]
                if stood.contains(where: { a in leadAt.contains { hits(a, $0) } || leadOut.contains { hits(a, $0) } }) { continue }
                func off2(_ b: Double) -> Double { abs(atan2(sin(b - p.yaw), cos(b - p.yaw))) }
                var toward = yaw
                for k in 1...3 {
                    let b = yaw + Double(k) * .pi
                    if off2(b) < off2(toward) { toward = b }
                }
                return (p.travelled, toward)
            }
        }
        return nil
    }
    private func pairUp(_ onPath: [String: PathAt]) {
        guard let cop = partner else { return }
        let note = CopNotes.of(cop)
        let key = note.summoned
        guard traffic.policeCars.contains(where: { $0 === cop }), !cop.crashed, let lead = partnerLead, !taxi.crashed else {
            dismiss(cop)
            return
        }
        let leadNote = CopNotes.of(lead)
        let at = key != nil ? onPath[key!] : nil
        if cop.state == "drive" {
            if leadNote.blocking == nil || leadNote.blocking != key || at == nil || !inBox(lead, key!) {
                dismiss(cop)
                return
            }
            if cop.joinBlock != nil || self.key(cop) != key || lead.v > 0.05 { return }
            let stop2 = cop.d == at!.enter ? nil : partnerStop(plannedTurn(cop), lead, at!, cop.d)
            guard let stop2 else {
                dismiss(cop)
                return
            }
            note.partnerStop = stop2.travelled
            note.partnerYaw = stop2.yaw
            cop.joinBlock = key
            return
        }
        if self.key(cop) != key {
            if leadNote.blocking == nil || leadNote.blocking != key { dismiss(cop) }
            return
        }
        guard let stopAt = note.partnerStop else {
            dismiss(cop)
            return
        }
        let travelled = cop.turnT * cop.turnLen
        if travelled + stopDistance(cop.v) < stopAt { return }
        cop.roadblock = max(lead.roadblock, 1)
        cop.blockAxis = lead.blockAxis
        cop.slewTarget = note.partnerYaw
        cop.slewLat = 0
        note.blocking = key
        note.blockSpent = key
        note.partnerOf = lead
        state.pairs += 1
        dismiss(cop)
    }

    private func eligible(_ promised: Bool = false) -> Bool {
        if state.active || fares.state.gameOver { return false }
        if forced() || promised {
            return fares.carrying() == nil && !taxi.crashed && !taxi.staged && !busy() && (trigger == "fare" || range() <= TRIGGER_RANGE)
        }
        if state.since < COOLDOWN { return false }
        if fares.state.delivered < MIN_DELIVERED { return false }
        if fares.carrying() != nil { return false }
        if fares.state.fares.contains(where: { $0.vip }) { return false }
        if fares.state.fares.contains(where: { $0.stage == "waiting" && !$0.bank && urgencyLevel($0.timeLeft / $0.limit) < CALM_LEVEL }) { return false }
        if taxi.crashed || taxi.staged { return false }
        if busy() { return false }
        return trigger == "fare" || range() <= TRIGGER_RANGE
    }
    private func start() {
        guard let fare = fares.spawnRobber(taxi, junction, site.door, scripted: scripted) else { return }
        state.active = true
        state.alarmed = false
        state.count += 1
        robber = fare
        state.sinceEntry = 0
        state.standingDown = 0
        state.heatChase = fare.hot
        state.heat = fare.hot ? 1 : 0
        state.seen = true
        state.lastSeen = nil
        state.spotted = false
        state.respotted = 0
        state.sinceAlarm = 0
        onBoard(fare)
        if !holdAlarm { raiseAlarm() }
    }
    /// The police come out: main.js calls this when the robber's line closes (`robberLine.onDone`).
    func raiseAlarm() {
        if !state.active || state.alarmed { return }
        state.alarmed = true
        state.sinceEntry = 0
        state.sinceAlarm = 0
        clearFleet()
        traffic.enterPolice(POLICE_CARS, near: site.door)
        steerChase()
    }
    private func stop() {
        if !state.active { return }
        state.active = false
        state.alarmed = false
        state.since = 0
        state.standingDown = 0
        state.heatChase = false
        state.heat = 0
        state.seen = true
        state.lastSeen = nil
        aimedAt = nil
        partner = nil
        partnerLead = nil
        let out = farCorner()
        let drop: (at: Spot, figure: FareFigure)? = robber?.figure != nil ? (robber!.target, robber!.figure!) : nil
        robber = nil
        calm()
        state.cleared = false
        for cop in fleet() { letGo(cop) }
        if let drop, !taxi.crashed {
            // One of the cars that was after the robber comes after the taxi (patrol.pursueNearest);
            // the nearest of the rest make the arrest.
            handOff(hunters())
            let at = XZ(x: nodeX(drop.at.i, drop.at.j), z: nodeZ(drop.at.i, drop.at.j))
            var crew = Array(hunters()
                .filter { !$0.crashed && hypot($0.x - at.x, $0.z - at.z) <= ARREST_REACH }
                .enumerated().sorted {
                    let a = hypot($0.element.x - at.x, $0.element.z - at.z), b = hypot($1.element.x - at.x, $1.element.z - at.z)
                    return a != b ? a < b : $0.offset < $1.offset
                }
                .map { $0.element }.prefix(ARREST_CREW))
            if crew.count < ARREST_MIN {
                let n = traffic.enterPolice(ARREST_MIN - crew.count, near: at)
                crew += traffic.policeCars.suffix(n)
            }
            arrest?.begin(drop.at, drop.figure, crew)
        } else {
            drop?.figure.release(fade: true)
        }
        for cop in fleet() {
            if CopNotes.of(cop).arrest { continue }
            cop.siren = false
            cop.chase = 0
            let route = findRoute(planOrigin(cop), out, .service)
            cop.route = route ?? []
            cop.routeConsumed = false
        }
    }
    /// After the event: each cop goes once it is STAND_DOWN_RANGE from the taxi and out of shot.
    private func driveOff(_ dt: Double) {
        state.standingDown += dt
        let bar = state.standingDown >= STAND_DOWN_TIMEOUT ? SPAWN_CLEARANCE : STAND_DOWN_RANGE
        for cop in fleet() {
            if CopNotes.of(cop).arrest { continue }
            if hypot(cop.x - taxi.x, cop.z - taxi.z) < bar || seen(cop) { continue }
            traffic.retirePolice(cop)
        }
        if state.standingDown >= STAND_DOWN_TIMEOUT {
            for cop in fleet() {
                if !cop.route.isEmpty || cop.crashed || CopNotes.of(cop).arrest { continue }
                let out = (i: Double(cop.i) > Double(GRID_I) / 2 ? 0 : GRID_I, j: Double(cop.j) > Double(GRID_J) / 2 ? 0 : GRID_J)
                if let route = findRoute(planOrigin(cop), out, .service), !route.isEmpty {
                    cop.route = route
                    cop.routeConsumed = false
                }
            }
        }
        CopNotes.prune(traffic.policeCars)
    }
    /// A cop wrecked, or LOST_RANGE behind and out of shot, is swapped for one entering behind the taxi.
    private func recyclePolice() {
        if state.sinceEntry < entryGap() { return }
        var worst: Car? = nil
        var worstD = LOST_RANGE
        for cop in fleet() {
            let d = hypot(cop.x - taxi.x, cop.z - taxi.z)
            // Not a flat one: that gets up again (Game/Rollover.swift).
            let gone = cop.crashed && !cop.flat
            if gone || (d > worstD && !seen(cop)) {
                worst = cop
                worstD = gone ? .infinity : d
            }
        }
        guard let worst else { return }
        if !traffic.retirePolice(worst) { return }
        state.sinceEntry = 0
        traffic.enterPolice(1, near: XZ(x: taxi.x, z: taxi.z), behind: true)
        aimedAt = nil
    }
    /// The fleet grows by one for each checkpoint made, up to POLICE_REINFORCEMENTS more.
    private func wanted() -> Int {
        let reached = robber != nil ? robber!.checkpointsTotal - (robber!.checkpoints?.count ?? 0) : 0
        return POLICE_CARS + min(POLICE_REINFORCEMENTS, max(0, reached))
    }

    /// main.js L9889: `if (!fareLoopHeld()) robbery.update(dt)`, before `fares.update`.
    func update(_ dt: Double) {
        state.since += dt
        clock += dt
        if state.active {
            if !fares.robbing() {
                stop()
                return
            }
            if !state.alarmed { return }
            state.sinceEntry += dt
            if state.heatChase { runHeat(dt) }
            // The ones the taxi has caught, once they have driven out of sight.
            for cop in fleet() where (cop.beaten || state.cleared) && !seen(cop) && jsHypot(cop.x - taxi.x, cop.z - taxi.z) > SPAWN_CLEARANCE {
                traffic.retirePolice(cop)
            }
            if state.spook {
                if hunters().contains(where: { !$0.crashed || $0.flat }) {
                    steerScared()
                    return
                }
                calm()
                state.cleared = true
            }
            // Every one of them eaten, punched or oiled: the taxi has beaten the police.
            if state.cleared { return }
            if state.heatChase && !state.seen {
                if let robber, !robber.hot { search(robber) } else { steerChase() }
                holdRoadblocks(dt)
                return
            }
            if fleet().count < wanted() && state.sinceEntry >= entryGap() {
                if traffic.enterPolice(1, near: XZ(x: taxi.x, z: taxi.z), behind: true) != 0 {
                    state.sinceEntry = 0
                    aimedAt = nil
                }
            }
            recyclePolice()
            steerChase()
            holdRoadblocks(dt)
            return
        }
        if let arrest, arrest.active() {
            arrest.update(dt)
            state.standingDown = 0
        }
        if !fleet().isEmpty { driveOff(dt) }
        if trigger == "drive" && eligible() { start() }   // dead on the default path (trigger 'fare')
    }

    /// May the robbery take the arriving bank rider's seat? Every gate the drive-past had but the range.
    func swapReady(promised: Bool = false) -> Bool { trigger == "fare" && eligible(promised) }
    /// May a bank rider who is the robbery turn up now?
    func canOffer() -> Bool { !state.active && !busy() && (forced() || state.since >= COOLDOWN) }
    /// ...and this starts it, once the fare loop has taken the rider off the board (the `swapped` event).
    @discardableResult func swap() -> Bool {
        if !state.active && fares.carrying() == nil && !taxi.crashed { start() }
        return state.active
    }
    /// For the tools: start one now, past the cooldown and the delivered count.
    @discardableResult func force() -> Bool {
        if !state.active && fares.carrying() == nil && !taxi.crashed { start() }
        return state.active
    }
    /// Called off a run ending. Immediate, unlike `stop`: a retry screen is over the city.
    func abandon() {
        stop()
        clearFleet()
    }
    /// A new shift is starting (`Game.callOffPolice`): the arrest and every car still about, at once.
    func callOff() { if !state.active { clearFleet() } }
    /// Play again on the same page (main.js `rerun`).
    func reset() {
        stop()
        clearFleet()
        state = State()
        robber = nil
        aimedAt = nil
        partner = nil
        partnerLead = nil
    }
}
