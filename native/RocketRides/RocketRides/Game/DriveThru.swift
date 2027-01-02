import Foundation

// game/drivethru.js: a lot traffic turns into, queues through and leaves (the burger joint's
// drive-through, and the gas station's pump lane with other numbers). Cars it takes are staged
// (the traffic model lets go) and ride the lot's baked path by arc length.

private let ENTER_CHANCE = 0.4
private let FED_COOLDOWN = 40.0
private let CAPACITY = 3
private let GAP = CAR_LEN + 0.8
private let DECIDE_AHEAD = 6.0
private let CATCH = 1.0
private let LANE_TOL = 1.3
private let FREE_ON_LOT = 1.6
private let FREE_KERB_BEFORE = 1.0
private let FREE_KERB_AFTER = 3.0
private let ENTRY_V = 4.6
private let LANE_V = 3.0
private let EXIT_V = 6.0
private let LOT_ACCEL = 4.5
private let LOT_BRAKE = 7.0
private let ENTRY_CAP = 5.2
private let ORDER_DWELL = 2.6
private let PICKUP_DWELL = 3.8
private let DWELL_JITTER = 1.1
private let TAXI_ORDER_DWELL = 2.6
private let TAXI_PICKUP_DWELL = 2.0
private let MERGE_LATERAL = 2.6
private let MERGE_BEHIND = 10.0
private let MERGE_AHEAD = 4.0
private let HOLD_MAX = 8.0
private let KERB_BEFORE = 0.4
private let KERB_AFTER = 1.3
private let KERB_PITCH = 0.45
/// `shortOfMouth`: how far short of a lot's mouth a car on the mouth's lane is, along that lane;
/// negative once past it.
func shortOfMouth(_ site: LotSite, _ car: Car) -> Double {
    let v = laneVec(site.approach.d)
    return (site.entry.x - car.x) * v.x + (site.entry.z - car.z) * v.z
}
/// The unit vector a lane of direction `d` runs along.
private func laneVec(_ d: Int) -> (x: Double, z: Double) {
    d == DIR.PX ? (1, 0) : d == DIR.PZ ? (0, 1) : d == DIR.NX ? (-1, 0) : (0, -1)
}
private func smoothstep(_ k: Double) -> Double { k <= 0 ? 0 : k >= 1 ? 1 : k * k * (3 - 2 * k) }

/// game/gasboost.js: what a stop at the gas station buys. The numbers' reasons are there. What it does to
/// the drive (`GasBoost`, its clock and its `gear`) is in Upgrades.swift beside the hot rod's.
let GAS_BOOST_PRICE = 5.0
let GAS_RUSH = DriveThru.Rush(cap: 11, lane: 11, exit: 14, accel: 26, brake: 30, behind: 8, ahead: 9)
let GAS_RUSH_DWELL = 0.45

final class DriveThru {
    /// How fast the lot runs for the taxi, and for whoever is in front of it (drivethru.js `rush`).
    struct Rush { let cap, lane, exit, accel, brake, behind, ahead: Double }
    /// An event's own visit: its pace, and the one stop it makes, at the last window.
    struct Visit { let rush: Rush, dwell: Double }
    /// The player's place in the lot: `invited` (expected at the mouth), `inlot`, `out`.
    final class Ticket {
        let car: Car
        var stage = "invited"
        var approached = false
        var served = false
        var missed = false
        let free: Bool
        let willing: (() -> Bool)?
        /// An event's visit (`admit`, `express`), in place of the lot's own pace.
        var visit: Visit?
        init(car: Car, free: Bool, willing: (() -> Bool)? = nil, visit: Visit? = nil) { self.car = car; self.free = free; self.willing = willing; self.visit = visit }
    }
    final class Entry {
        let car: Car
        var s: Double
        var v: Double
        var next: Int
        var wait = 0.0
        var dwell: Double
        var held = 0.0
        var mounted: Bool
        var dropped = false
        var ticket: Ticket?
        /// Which way through the lot: the lane, or the lane reversed.
        let way: LotWay
        init(car: Car, way: LotWay, s: Double, v: Double, next: Int, dwell: Double, mounted: Bool, ticket: Ticket?) {
            self.car = car; self.way = way; self.s = s; self.v = v; self.next = next; self.dwell = dwell; self.mounted = mounted; self.ticket = ticket
        }
    }
    struct Dwells { var ambient = [ORDER_DWELL, PICKUP_DWELL]; var taxi = [TAXI_ORDER_DWELL, TAXI_PICKUP_DWELL] }

    let site: LotSite
    let cars: () -> [Car]
    let rng: Rng
    let enterChance: Double
    let dwells: Dwells
    let serveOnArrival: Bool
    let rush: Rush?
    private let APRON_Y: Double
    private let main: LotWay
    /// The same lane the other way, for a free taxi in over the far kerb; it has the lot to itself.
    private let back: LotWay?
    private let stops: [Double]
    private let lastStop: Double
    private(set) var queue: [Entry] = []
    private var decided: [ObjectIdentifier: Bool] = [:]
    private var fed: [ObjectIdentifier: Double] = [:]
    private(set) var served = 0
    private(set) var clock = 0.0
    private(set) var ticket: Ticket? = nil
    /// drivethru.js `haste`: the pace for the taxi's visit, its own where it brought one.
    private var haste: Rush? { ticket?.visit?.rush ?? rush }
    /// Take no more ambient cars while on: the lunch rush is offered, and the taxi is wanted in here.
    var held = false

    /// main.js L1700 (burger: defaults, rng `run + 311`) and L1750 (gas: `enterChance: 0.2`,
    /// `dwells: Dwells(ambient: [4.0], taxi: [2.4])`, `serveOnArrival: true`, rng `run + 319`).
    init(site: LotSite, cars: @escaping () -> [Car], rng: Rng, enterChance: Double = ENTER_CHANCE, dwells: Dwells = Dwells(),
         serveOnArrival: Bool = false, rush: Rush? = nil, apronY: Double = OpeningData.shared.APRON_Y) {
        self.site = site; self.cars = cars; self.rng = rng; self.enterChance = enterChance; self.dwells = dwells
        self.serveOnArrival = serveOnArrival; self.rush = rush; APRON_Y = apronY
        main = LotWay(path: site.path, enterS: site.enterS, exitS: site.exitS, holdS: site.holdS, stops: site.stops, merge: site.merge)
        back = site.reverse
        stops = site.stops
        lastStop = site.stops[site.stops.count - 1]
    }

    /// A free-driven taxi that has turned in by hand: where along the path it is, or nil.
    private func onTheLot(_ car: Car, _ way: LotWay, past: Double = FREE_KERB_AFTER) -> Double? {
        if car.staged || car.crashed { return nil }
        var best: (s: Double, d: Double)? = nil
        var s = max(0, way.enterS - FREE_KERB_BEFORE)
        while s <= way.enterS + past {
            let p = way.path.at(s)
            let d = hypot(p.x - car.x, p.z - car.z)
            if best == nil || d < best!.d { best = (s, d) }
            s += 0.1
        }
        guard let best, best.d <= FREE_ON_LOT else { return nil }
        let t = way.path.tangentAt(best.s)
        return cos(car.yaw) * t.x - sin(car.yaw) * t.z > 0.5 ? best.s : nil
    }
    private func atTheMouth(_ car: Car) -> Bool {
        if car.isTruck || car.crashed || car.staged || car.state != "drive" || car.d != site.approach.d { return false }
        let v = laneVec(site.approach.d)
        return abs((car.x - site.entry.x) * v.z - (car.z - site.entry.z) * v.x) < LANE_TOL
    }
    // drivethru.js L256/L531: a guest (the street race's rival, the garbage truck, the fire engine,
    // the plow, a robotaxi) is never pulled into the lot. Its stub used to answer false, which let one in.
    var isGuest: (Car) -> Bool = { $0.guest }
    private func eligible(_ car: Car) -> Bool { !car.isTaxi && !car.police && !isGuest(car) && atTheMouth(car) }
    private func fedRecently(_ car: Car) -> Bool { clock - (fed[ObjectIdentifier(car)] ?? -Double.infinity) < FED_COOLDOWN }
    private func mergeClear(_ way: LotWay, _ behind: Double, _ ahead: Double) -> Bool {
        let m = way.merge.point
        let v = laneVec(way.merge.d)
        return !cars().contains { car in
            if car.crashed || car.staged { return false }
            let dx = car.x - m.x
            let dz = car.z - m.z
            let along = dx * v.x + dz * v.z
            return abs(dx * v.z - dz * v.x) < MERGE_LATERAL && along > -behind && along < ahead
        }
    }
    private func dwellFor(_ index: Int, _ taxi: Bool = false) -> Double {
        let list = taxi ? dwells.taxi : dwells.ambient
        let base = list[min(index, list.count - 1)]
        return taxi ? base : base + rng.range(0, DWELL_JITTER)
    }
    private func liftAt(_ s: Double, _ way: LotWay) -> Double {
        let up = smoothstep((s - (way.enterS - KERB_BEFORE)) / (KERB_BEFORE + KERB_AFTER))
        let down = smoothstep((s - (way.exitS - KERB_AFTER)) / (KERB_BEFORE + KERB_AFTER))
        return APRON_Y * (up - down)
    }
    private func cruiseAt(_ s: Double, _ way: LotWay, _ taxi: Bool) -> Double {
        // An ambient car in a hurry still pulls out at its own pace: it is landing among cars at theirs.
        if let rush = haste, ticket != nil, taxi || s < way.holdS { return s < way.holdS ? rush.lane : rush.exit }
        if s < way.enterS { return ENTRY_V }
        if s < way.holdS { return LANE_V }
        return EXIT_V
    }
    private func poseAt(_ s: Double, _ way: LotWay) -> (x: Double, z: Double, yaw: Double) {
        let p = way.path.at(s)
        let t = way.path.tangentAt(s)
        return (p.x, p.z, atan2(-t.z, t.x))
    }
    private func take(_ car: Car, _ s0: Double, _ forTicket: Ticket? = nil, _ along: LotWay? = nil) {
        let way = along ?? main
        let v = min(car.v, forTicket != nil ? haste?.cap ?? ENTRY_CAP : ENTRY_CAP)
        let pose = poseAt(s0, way)
        stageCar(car, pose.x, pose.z, pose.yaw)
        car.v = v
        car.prevV = v
        car.stageSignal = "right"
        queue.append(Entry(car: car, way: way, s: s0, v: v, next: 0, dwell: dwellFor(0, forTicket != nil), mounted: false, ticket: forTicket))
        if let forTicket { forTicket.stage = "inlot" }
    }
    private func place(_ entry: Entry, _ dt: Double) {
        let car = entry.car
        let way = entry.way
        let p = way.path.at(entry.s)
        let t = way.path.tangentAt(entry.s)
        car.x = p.x
        car.z = p.z
        car.yaw = atan2(-t.z, t.x)
        car.v = entry.v
        car.travelled += entry.v * dt
        car.speedFactor = entry.v / SPEED
        car.kerbLift = liftAt(entry.s, way)
        car.stageSignal = entry.s < way.enterS || entry.s >= way.holdS ? "right" : nil
        if !entry.mounted && entry.s > way.enterS {
            entry.mounted = true
            car.pitchV += KERB_PITCH
        }
        if !entry.dropped && entry.s > way.exitS {
            entry.dropped = true
            car.pitchV -= KERB_PITCH
        }
    }

    /// main.js L9492, before the traffic update.
    func update(_ dt: Double) {
        clock += dt
        func room() -> Bool { queue.count < CAPACITY && (queue.isEmpty || queue[queue.count - 1].s >= GAP) }
        if let t = ticket, t.stage == "invited", t.free, t.willing?() ?? true {
            // One that is asked may make its mind up anywhere from the kerb to the menu board.
            if let s0 = onTheLot(t.car, main, past: t.willing == nil ? FREE_KERB_AFTER : stops[0] - main.enterS - 0.5) {
                if queue.count < CAPACITY && (queue.isEmpty || queue[queue.count - 1].s >= s0 + GAP) { take(t.car, s0, t) }
            } else if let back, queue.isEmpty, let s1 = onTheLot(t.car, back) {
                // In over the far kerb: the lane driven the other way.
                take(t.car, s1, t, back)
            }
        }
        if let t = ticket, t.stage == "invited", !t.free, atTheMouth(t.car) {
            let ahead = shortOfMouth(site, t.car)
            if ahead <= DECIDE_AHEAD && ahead > -CATCH {
                t.approached = true
                if ahead <= 0 && room() { take(t.car, -ahead, t) }
            } else if t.approached && ahead <= -CATCH {
                t.missed = true
                ticket = nil
            }
        }
        if ticket != nil || held { decided.removeAll() }
        for car in cars() {
            if ticket != nil || held { break }
            let key = ObjectIdentifier(car)
            if !eligible(car) {
                decided[key] = nil
                continue
            }
            let ahead = shortOfMouth(site, car)
            if ahead > DECIDE_AHEAD || ahead < -CATCH {
                decided[key] = nil
                continue
            }
            if decided[key] == nil { decided[key] = !fedRecently(car) && rng.chance(enterChance) }
            if ahead > 0 { continue }
            let wants = decided[key]!
            decided[key] = nil
            if !wants { continue }
            if !room() { continue }
            take(car, -ahead)
        }
        for index in 0..<queue.count {
            let entry = queue[index]
            let way = entry.way
            let stops = way.stops
            let taxi = entry.ticket != nil
            let rush = haste
            let hurry = ticket != nil ? rush : nil
            let brake = hurry?.brake ?? LOT_BRAKE
            let accel = hurry?.accel ?? LOT_ACCEL
            // In the taxi's way with nothing left to do but stand there: off it goes.
            if hurry != nil && !taxi { entry.dwell = 0 }
            if entry.car.crashed {
                entry.v = 0
                entry.car.v = 0
                continue
            }
            var limit = way.path.total
            if entry.next < stops.count {
                limit = stops[entry.next]
            } else if entry.s < way.holdS {
                let gap = taxi ? rush : nil
                if !mergeClear(way, gap?.behind ?? MERGE_BEHIND, gap?.ahead ?? MERGE_AHEAD) && entry.held < HOLD_MAX {
                    entry.held += dt
                    limit = way.holdS
                }
            }
            if index > 0 { limit = min(limit, queue[index - 1].s - GAP) }
            let room2 = max(0, limit - entry.s)
            // The end of the path is not a stop to a taxi in a hurry: it goes out onto the road rolling.
            let rolling = rush != nil && taxi && limit == way.path.total
            let cap = min(cruiseAt(entry.s, way, taxi), rolling ? Double.infinity : (2 * brake * room2).squareRoot())
            entry.v = cap < entry.v ? max(cap, entry.v - brake * dt) : min(cap, entry.v + accel * dt)
            entry.s = min(limit, entry.s + entry.v * dt)
            if entry.next < stops.count && entry.s >= stops[entry.next] - 0.06 && entry.v < 0.25 {
                if let t = entry.ticket, serveOnArrival || t.visit != nil, entry.next == stops.count - 1 { t.served = true }
                entry.wait += dt
                if entry.wait >= entry.dwell {
                    entry.next += 1
                    entry.wait = 0
                    entry.dwell = entry.next < stops.count ? dwellFor(entry.next, entry.ticket != nil) : 0
                    if entry.next >= stops.count {
                        served += 1
                        entry.ticket?.served = true
                    }
                }
            }
            place(entry, dt)
        }
        while let entry = queue.first, entry.s >= entry.way.path.total {
            let v = entry.v
            let m = entry.way.merge
            if !releaseCar(entry.car, m.d, m.i, m.j, m.back) { break }
            entry.car.v = v
            entry.car.prevV = v
            if let t = entry.ticket {
                t.stage = "out"
                if ticket === t { ticket = nil }
            } else {
                fed[ObjectIdentifier(entry.car)] = clock
            }
            queue.removeFirst()
        }
    }

    /// Shot mode's start: a lot with cars already in it (not on the default path's live run).
    func settle() {
        let at: [(s: Double, next: Int)] = [
            (site.holdS - 1.2, stops.count),
            (lastStop, stops.count - 1),
            (lastStop - GAP, max(0, stops.count - 2)),
        ]
        for spot in at {
            if spot.s < site.enterS || queue.count >= CAPACITY { break }
            guard let car = cars().first(where: { c in
                !c.isTaxi && !c.isTruck && !c.police && !isGuest(c) && !c.crashed && !c.staged && c.state == "drive"
            }) else { break }
            let pose = poseAt(spot.s, main)
            stageCar(car, pose.x, pose.z, pose.yaw)
            queue.append(Entry(car: car, way: main, s: spot.s, v: 0, next: spot.next, dwell: dwellFor(spot.next), mounted: true, ticket: nil))
        }
        for entry in queue { place(entry, 0) }
    }
    /// Expect the player's taxi at the mouth. `free`: it is being driven by hand and will turn in
    /// itself (game/burgerrun.js `arm`).
    func inviteTaxi(_ car: Car, free: Bool = false, willing: (() -> Bool)? = nil) -> Ticket {
        if let t = ticket, t.stage == "inlot" { return t }
        let t = Ticket(car: car, free: free, willing: willing)
        ticket = t
        return t
    }
    /// Straight to the last window, for as long as the visit says.
    private func hurry(_ entry: Entry) {
        entry.next = max(entry.next, stops.count - 1)
        if entry.next == stops.count - 1 { entry.dwell = entry.ticket!.visit!.dwell }
    }
    /// Put the taxi in the lot from wherever it is, just off the road: the lunch rush's cut
    /// (OffDuty.swift), made under black. Whoever is still in the lane is moved along to make room,
    /// which nobody can see.
    func admit(_ car: Car, _ visit: Visit) -> Ticket {
        if let t = ticket, t.stage == "inlot" { return express(visit) }
        let t = Ticket(car: car, free: false, visit: visit)
        t.approached = true
        ticket = t
        let s0 = main.enterS - KERB_BEFORE
        var floor = s0 + GAP
        for entry in queue.reversed() {
            entry.s = min(main.path.total, max(entry.s, floor))
            floor += GAP
        }
        take(car, s0, t)
        hurry(queue[queue.count - 1])
        return t
    }
    /// The taxi is in already, having driven in: the rest of its visit goes at `visit`'s pace.
    @discardableResult func express(_ visit: Visit) -> Ticket {
        let t = ticket!
        t.visit = visit
        t.served = false
        for entry in queue where entry.ticket === t { hurry(entry) }
        return t
    }
    func dismissTaxi() {
        if ticket?.stage == "invited" { ticket = nil }
    }
}
