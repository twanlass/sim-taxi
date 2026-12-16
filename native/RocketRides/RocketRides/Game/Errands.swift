import Foundation
import simd

// main.js's glue round the errands: the burger joint's drive-through and the gas station's pump
// lane (game/drivethru.js + game/burgerrun.js, twice), the repair visit at the depot
// (game/depotrun.js and `opening.enter`), and the courier (game/parcels.js). The modules under it
// were ported and traced first (tools/openingtrace.mjs); this is what main.js does with them, line
// for line where the line numbers say so: `routeTo` and `scriptedRouteTo` (L392, L4622),
// `freeStops`, `canRepair`, `canFuel` and `resumeJob` (L4846-4905), the depot's `onArrive`
// (L1818), the lots' `onServed` (L1712, L1765), the pick handler's errand branches (L4945-4990),
// the `detoured` re-plan (L9597), the trip resent when a rider boards (L9975) and the courier's
// event block (L10148). Traced against the web by tools/errandtrace.mjs (the stick drives the taxi
// to a package, the drive-through, the pump and, knocked about, the depot).
//
// Kept apart from `Game` so the trace tool can build it: everything it reads of the rest of the
// game comes in through `Hooks` and `Board`, and everything it asks of the ear, the hand and the
// HUD goes out as a `Cue`.

final class Errands {
    /// What main.js asks of the screen, the ear and the hand here.
    enum Cue {
        /// `haptic(name)`: `pick` (a stop taken), `burger` (served), `parcel-in`, `parcel-out`.
        case haptic(String)
        /// `popEarning(amount)` off the taxi: a parcel's pay, or (negative) the burger, the fill or
        /// the repair.
        case earning(Double)
        /// `cargoChip.flyIn` (with where the lifted load had got to) / `setCarrying(false)`.
        case cargo(kind: String?, from: ParcelSystem.Landed?)
        /// `flashTaxi()`: a package collected. LOOK: the app draws no taxi highlight yet.
        case flash
        /// `depotCall.hide(); repairUsed.set()`: the repair tip has been taken.
        case repairTaken
        /// A package went up on the board (nothing in main.js answers it; the trace logs it).
        case spawned(ParcelSystem.Parcel)
    }

    /// The fare board, as the errands read it (FareSystem's, in the app).
    struct Board {
        var money: () -> Double = { 0 }
        var delivered: () -> Int = { 0 }
        var over: () -> Bool = { false }
        var concealed: () -> Bool = { false }
        var fareSpots: () -> [Spot] = { [] }
        /// `fares.charge(amount)`: what was actually taken (a till can only give what it has).
        var charge: (Double) -> Double = { _ in 0 }
        var credit: (Double) -> Void = { _ in }
        /// `fares.carrying() != null`.
        var riding: () -> Bool = { false }
        /// `fares.markDirected(riding, { pop: false })` (`resumeJob`).
        var directRider: () -> Void = {}
    }
    struct Hooks {
        /// `freeDrive.active()`: the stick has the car.
        var freeActive: () -> Bool = { false }
        var getaway: () -> Bool = { false }
        var raceBusy: () -> Bool = { false }
        /// The opening, which the run flow builds again for every run.
        var opening: () -> Opening? = { nil }
        /// `tankMissing()`, and `boost.topUp` (the gas station's fill).
        var tankMissing: () -> Double = { 0 }
        var topUp: (Double) -> Void = { _ in }
        /// The repair itself, beyond the hp (`taxiDamage.reset()`, `hitCue.clear()`).
        var repaired: () -> Void = {}
        /// `holdFareClocks()`: a visit holds every clock on the board.
        var holdFareClocks: () -> Void = {}
        /// `patrol.hideout()`: a patrol after the taxi loses it in the garage.
        var hideout: () -> Void = {}
    }

    let taxi: Car
    var board = Board()
    var hooks = Hooks()
    var onCue: (Cue) -> Void = { _ in }

    let burgerLot: DriveThru?
    let gasLot: DriveThru?
    private(set) var burgerRun: BurgerRun?
    private(set) var gasRun: BurgerRun?
    private(set) var depotRun: DepotRun?
    let parcels: ParcelSystem
    let burgerSite: LotSite?
    let gasSite: LotSite?
    let garageSite: GarageSite?
    private var lotRuns: [BurgerRun] { [burgerRun, gasRun].compactMap { $0 } }

    // main.js L4851-4853.
    static let FREE_LOT_NEAR = 24.0
    static let FREE_BECKON = 18.0
    static let FREE_CATCH_IN = 1.6
    // L1749-1751, L1760.
    static let GAS_ENTER_CHANCE = 0.2
    static let GAS_DWELL = 4.0
    static let GAS_TAXI_DWELL = 2.4
    static let GAS_FULL = 0.02

    /// main.js L1669 (parcels, run + 255), L1698 (the burger lot, run + 311), L1753 (the gas lot,
    /// run + 319), L1810 (the depot run). `cars` is the traffic's live list.
    init(runSeed: Int, taxi: Car, cars: @escaping () -> [Car], garage: GarageSite?, burger: LotSite?, gas: LotSite?,
         foodPickups: [String: Spot]) {
        self.taxi = taxi
        garageSite = garage
        burgerSite = burger
        gasSite = gas
        parcels = ParcelSystem(rng: Rng(runSeed + 255), foodPickups: foodPickups)
        burgerLot = burger.map { DriveThru(site: $0, cars: cars, rng: Rng(runSeed + 311)) }
        gasLot = gas.map {
            DriveThru(site: $0, cars: cars, rng: Rng(runSeed + 319), enterChance: Errands.GAS_ENTER_CHANCE,
                      dwells: DriveThru.Dwells(ambient: [Errands.GAS_DWELL], taxi: [Errands.GAS_TAXI_DWELL]), serveOnArrival: true)
        }
        let routed: RouteTo = { [unowned self] target, onto, via in self.scriptedRouteTo(target, onto: onto, via: via) }
        if let burger, let lot = burgerLot {
            burgerRun = BurgerRun(site: burger, lot: lot, taxi: taxi, routeTo: routed, onServed: { [unowned self] in
                // L1712: a burger is a tenth of a tank and ten dollars. The energy's flight to the
                // tank is skipped: Joystick mode's tank is bottomless.
                self.hooks.topUp(BOOST_BURGER_REWARD)
                let paid = self.board.charge(BURGER_PRICE)
                if paid > 0 { self.onCue(.earning(-paid)) }
                self.onCue(.haptic("burger"))
            }, onFinish: { [unowned self] back in self.resumeJob(back) })
        }
        if let gas, let lot = gasLot {
            gasRun = BurgerRun(site: gas, lot: lot, taxi: taxi, routeTo: routed, onServed: { [unowned self] in
                // L1765: what the tank is missing, as far as the till runs to it. On the default
                // path the tank is bottomless, so this is never more than a lap through the lane.
                let money = self.board.money()
                let missing = min(self.hooks.tankMissing(), money / GAS_PRICE)
                if missing < Errands.GAS_FULL / 2 { return }
                self.hooks.topUp(missing)
                let paid = self.board.charge(min(gasPriceFor(missing), money))
                if paid > 0 { self.onCue(.earning(-paid)) }
                self.onCue(.haptic("burger"))
            }, onFinish: { [unowned self] back in self.resumeJob(back) })
        }
        if let garage, let mouth = entryPath(garage)?.mouth {
            depotRun = DepotRun(site: garage, mouth: mouth, farMouth: entryPath(garage, "far")?.mouth, cars: cars, taxi: taxi,
                                routeTo: routed, onArrive: { [unowned self] s0, back, side, free in self.arrive(s0, back, side, free) })
        }
    }

    // MARK: Routing

    /// main.js `routeTo` (L4622), without `along` (the street tap, dead in Joystick mode). In
    /// Joystick mode a target that is not scripted answers true without routing: the stick drives.
    @discardableResult
    func routeTo(_ target: RouteTarget, onto: Int? = nil, via: (i: Int, j: Int)? = nil, maxDetour: Int = MAX_VIA_DETOUR,
                 scripted: Bool = false) -> Bool {
        let car = taxi
        if !scripted && !(car.pendingRoute != nil && target === car.pendingRoute) { return true }
        let onto = onto ?? target.onto
        let goal = (i: target.i, j: target.j)
        func plan(_ from: RouteFrom) -> [Int]? {
            if let via { return findRouteVia(from, via, goal, maxDetour: maxDetour, onto: onto) }
            if let onto { return findRouteOnto(from, goal, onto) }
            return findRoute(from, goal)
        }
        let origin = planOrigin(car)
        guard let r = plan(origin) else { return false }
        let crossing = crossingOrigin(car)
        let late = crossing.flatMap { plan($0) }
        // `late[0] !== car.d`: an empty route's first step is undefined, which is never a heading.
        let takeLate = late != nil && late!.first != car.d && late!.count < r.count + 1
        // `onwardFrom(target)`: a waiting fare's own target. The fare board's targets are not these
        // (a lot's, the depot's or a package's), so there is never an onward leg here.
        let c = carryOn(r, goal, nil, origin.d)
        car.route = c.route
        car.routeOnward = c.onward
        car.routeConsumed = false
        car.lateTurn = takeLate ? LateTurn(route: carryOn(late!, goal, nil, crossing!.d).route) : nil
        car.pendingRoute = target
        car.parked = false
        return true
    }
    /// main.js `scriptedRouteTo` (L392): a lot's or the depot's own trip routes for real; a job's
    /// target is the stick's.
    @discardableResult
    func scriptedRouteTo(_ target: RouteTarget, onto: Int? = nil, via: (i: Int, j: Int)? = nil) -> Bool {
        let job = parcels.state.parcels.contains { $0.pickupTarget === target || $0.dropoffTarget === target }
        return routeTo(target, onto: onto, via: via, scripted: !job)
    }
    /// main.js `resumeJob` (L4891): back to the rider in the car, or to what the trip interrupted.
    /// Both are `routeTo` calls that are not scripted, so in Joystick mode the second is a no-op that
    /// answers true and the first only marks the rider directed again.
    private func resumeJob(_ handBack: RouteTarget?) {
        if board.riding() { board.directRider(); return }
    }

    // MARK: The gates

    /// main.js `canRepair` (L4868).
    func canRepair() -> Bool {
        guard depotRun != nil, let opening = hooks.opening(), !opening.running(), !opening.visiting() else { return false }
        if hooks.getaway() || hooks.raceBusy() { return false }
        if taxi.staged || (taxi.hp ?? TAXI_HP) >= TAXI_HP { return false }
        return !board.riding()
    }
    /// main.js `canFuel` (L4812).
    func canFuel() -> Bool {
        gasRun != nil && !hooks.getaway() && !hooks.raceBusy() && hooks.tankMissing() >= Errands.GAS_FULL && board.money() >= 1
    }
    func lotRunActive() -> Bool { lotRuns.contains { $0.active() } }
    private func activeLotRun() -> BurgerRun? { lotRuns.first { $0.active() } }
    /// `burgerRun.holdsTaxi()`: the drive-through has the wheel (the speaker, the order's subtitles).
    func burgerHoldsTaxi() -> Bool { burgerRun?.holdsTaxi() ?? false }
    /// `lotRunHolds()`: either lot has the wheel (the gas pedal is refused, L6930).
    func lotHoldsTaxi() -> Bool { lotRuns.contains { $0.holdsTaxi() } }
    /// main.js L9370: the depot run holds the taxi short of the far mouth for a gap.
    func depotHoldsTaxi() -> Bool { depotRun?.holdsTaxi() ?? false }

    // MARK: The tick

    /// main.js `freeStops` (L4855), then the lots and the trips (L9493-9504): after
    /// `opening.update`, before free driving.
    func beforeTraffic(_ dt: Double) {
        freeStops()
        burgerLot?.update(dt)
        gasLot?.update(dt)
        burgerRun?.update(dt)
        gasRun?.update(dt)
        depotRun?.update(dt)
    }
    private func freeStops() {
        let t = taxi
        let free = hooks.freeActive() && !t.staged && !t.crashed && !board.over()
        func near(_ site: LotSite) -> Bool { jsHypot(t.x - site.entry.x, t.z - site.entry.z) < Errands.FREE_LOT_NEAR }
        let lotsOpen = free && !hooks.getaway() && !hooks.raceBusy() && !lotRunActive()
        if let run = burgerRun, let site = burgerSite { run.arm(lotsOpen && near(site)) }
        if let run = gasRun, let site = gasSite { run.arm(lotsOpen && near(site)) }
        guard let depotRun, let opening = hooks.opening(), let site = garageSite else { return }
        let close = free && canRepair() && jsHypot(t.x - site.kerbX, t.z - site.doorZ) < Errands.FREE_BECKON
        opening.beckon(close)
        depotRun.arm(close)
        if close, let n = opening.nearIn(t.x, t.z), n.dist < Errands.FREE_CATCH_IN && n.s >= n.kerb {
            depotRun.arrive(n.s, n.side)
        }
    }
    /// The depot run's `onArrive` (main.js L1818): into the garage for the visit.
    private func arrive(_ s0: Double, _ handBack: RouteTarget?, _ side: String, _ free: Bool) -> Bool {
        guard let opening = hooks.opening() else { return false }
        if free && !opening.visiting() && opening.phase() == "done" {
            // Driven in rather than tapped: the tap's buzz and its tip taken, here instead.
            onCue(.haptic("pick"))
            onCue(.repairTaken)
        }
        let entered = opening.enter(s0, onRepair: { [unowned self] in
            self.taxi.hp = TAXI_HP
            self.hooks.repaired()
        }, onRelease: { [unowned self] in
            if self.taxi.pendingTarget == nil { self.resumeJob(handBack) }
            let paid = self.board.charge(REPAIR_PRICE)
            if paid > 0 { self.onCue(.earning(-paid)) }
        }, onDone: { [unowned self] in self.hooks.holdFareClocks() }, side: side)
        if !entered { return false }
        taxi.pendingRoute = nil
        hooks.holdFareClocks()
        hooks.hideout()
        return true
    }
    /// main.js L9597, after the traffic: a pass carried the taxi through a junction its route
    /// turned at, so the trip is laid again from the far side, by its owner. A destination with no
    /// identity (`pendingTarget` set by something else) is left to whatever set it.
    func afterTraffic() {
        guard taxi.detoured else { return }
        taxi.detoured = false
        guard taxi.pendingTarget != nil else { return }
        if let run = activeLotRun() { run.reroute(nil) }
        else if let depotRun, depotRun.active() { depotRun.reroute(nil) }
        else if let target = taxi.pendingRoute { routeTo(target) }
    }
    /// main.js L9975: a rider got in during a trip to a lot, so the trip is laid again from here
    /// (the fare's own pickup handling has just cleared the route).
    func fareBoarded() {
        if let run = burgerRun, run.active() { run.send() }
        else if let run = gasRun, run.active() { run.send() }
    }
    /// main.js L10148, after the fare loop (and not while it is held): the courier.
    func afterFares(_ dt: Double) {
        for e in parcels.update(dt, taxi, fareSpots: board.fareSpots(), delivered: board.delivered(), over: board.over(),
                                concealed: board.concealed()) {
            switch e {
            case .spawned(let parcel): onCue(.spawned(parcel))
            case .pickup(let parcel):
                if taxi.pendingRoute === parcel.pickupTarget { taxi.route = []; taxi.pendingRoute = nil }
                onCue(.flash)
                onCue(.haptic("parcel-in"))
            case .loaded(let at):
                onCue(.cargo(kind: at.cargo, from: at))
            case .delivered(let parcel):
                if taxi.pendingRoute === parcel.dropoffTarget { taxi.route = []; taxi.pendingRoute = nil }
                onCue(.cargo(kind: nil, from: nil))
                onCue(.haptic("parcel-out"))
                board.credit(parcel.value)
                onCue(.earning(parcel.value))
                // Half a fare's fuel (BOOST_PARCEL_REWARD); its flight to the bottomless tank is skipped.
                hooks.topUp(BOOST_PARCEL_REWARD)
            }
        }
    }
    /// main.js `resetRun` (L8791-8796), a step at a time as the run flow names them:
    /// `lotRuns.forEach(abandon)`, `depotRun.abandon()`, `parcels.reset()`, `cargoChip.setCarrying(false)`.
    func abandonLots() { for run in lotRuns { run.abandon() } }
    func abandonDepot() { depotRun?.abandon() }
    func resetParcels() { parcels.reset() }
    func cargoOff() { onCue(.cargo(kind: nil, from: nil)) }

    // MARK: Taps

    /// What a tap landed on among the errands: a building (by its baked tap box, `kind` "depot",
    /// "burger" or "gas") or a package's pin (`parcel` / `parcel-dropoff`, a stand-in quad).
    struct Hit { let kind: String; let depth: Double; let parcel: ParcelSystem.Parcel?; var drawn: Bool { parcel == nil } }

    /// The errand pickables under a tap's ray (`p` any point on it, `look` the camera's unit
    /// direction), nearest first. APPROX: the web casts against the buildings' own meshes; here a
    /// building is its baked box (Data/fares.json `tapBoxes`, the same boxes the fare board keeps
    /// its pins off), a little kinder at the corners. A package's pin is the same billboard quad a
    /// drop-off pin is (geometry/marker.js, `HIT_TOP_BARE`), tested as Pick.swift tests a fare's.
    func hits(at p: SIMD3<Double>, look: SIMD3<Double>) -> [Hit] {
        var out: [Hit] = []
        func dot(_ a: SIMD3<Double>, _ b: SIMD3<Double>) -> Double { a.x * b.x + a.y * b.y + a.z * b.z }
        for box in FareCity.tapBoxes {
            guard let kind = box.kind, let t = rayBox(p, look, box.min, box.max) else { continue }
            if kind == "burger" && burgerRun == nil || kind == "gas" && gasRun == nil || kind == "depot" && depotRun == nil { continue }
            let at = p + look * t
            out.append(Hit(kind: kind, depth: dot(at, look), parcel: nil))
        }
        let right = FareMarkerConsts.RIGHT, up = FareConsts.VIEW_UP
        let sx = dot(p, right), sy = dot(p, up)
        for (slot, pin) in parcels.pickables() where pin.visible {
            guard let parcel = parcels.parcelFor(slot: slot) else { continue }
            let post = pin.position + pin.postPosition
            let hit = FareConsts.PASSENGER_HIT
            let k = pin.postScale
            let cx = dot(post, right), cy = dot(post, up)
            if abs(sx - cx) > hit.halfW * k { continue }
            if sy < cy + hit.bottom * k || sy > cy + 5 * k { continue }
            out.append(Hit(kind: pin.name, depth: dot(post, look), parcel: parcel))
        }
        return out.sorted { $0.depth < $1.depth }
    }
    /// The picker's `claims` (L5023): a drawn building outranks a stand-in in front of it only while
    /// it would take the tap.
    func claims(_ kind: String) -> Bool {
        switch kind {
        case "depot": return canRepair()
        case "gas": return canFuel()
        case "burger": return burgerRun != nil && !hooks.getaway()
        default: return false
        }
    }
    /// The pick handler's errand branches (L4966-4985).
    func tapped(_ hit: Hit) {
        switch hit.kind {
        case "burger":
            // sendForBurger (L4797).
            guard let run = burgerRun, !hooks.getaway(), !hooks.raceBusy() else { return }
            if run.send() { onCue(.haptic("pick")) }
        case "gas":
            // sendForGas (L4808).
            if !canFuel() { return }
            if gasRun!.send() { onCue(.haptic("pick")) }
        case "depot":
            // sendForRepairs (L4823).
            guard canRepair(), depotRun!.send() else { return }
            onCue(.haptic("pick"))
            onCue(.repairTaken)
        default:
            if let parcel = hit.parcel { divertToParcel(parcel) }
        }
    }
    /// main.js `divertToParcel` (L4736): with a rider aboard and a trip laid, a detour through the
    /// package; otherwise the package is the destination (in Joystick mode: the stick's).
    private func divertToParcel(_ parcel: ParcelSystem.Parcel) {
        let target = parcel.stage == "waiting" ? parcel.pickupTarget : parcel.dropoffTarget
        let via = (i: parcel.target.i, j: parcel.target.j)
        let taken: Bool
        if let current = taxi.pendingRoute, board.riding() {
            // TAP_MAX_DETOUR is Infinity: a tap means the box, whatever the detour.
            taken = routeTo(current, via: via, maxDetour: TAP_MAX_DETOUR.isFinite ? Int(TAP_MAX_DETOUR) : Int.max / 4)
        } else {
            taken = routeTo(target)
        }
        if taken { onCue(.haptic("pick")) }
        parcels.acknowledge(parcel, taken)
    }

    /// The kit's courier nodes (`ParcelSystem.pose`).
    func pose(kit: Kit) { parcels.pose(kit: kit) }
}

/// The slab method: where a ray first enters an axis-aligned box, or nil.
private func rayBox(_ o: SIMD3<Double>, _ d: SIMD3<Double>, _ lo: SIMD3<Double>, _ hi: SIMD3<Double>) -> Double? {
    var t0 = -Double.infinity, t1 = Double.infinity
    for k in 0..<3 {
        if abs(d[k]) < 1e-12 { if o[k] < lo[k] || o[k] > hi[k] { return nil }; continue }
        let a = (lo[k] - o[k]) / d[k], b = (hi[k] - o[k]) / d[k]
        t0 = max(t0, min(a, b)); t1 = min(t1, max(a, b))
    }
    return t0 <= t1 ? t0 : nil
}
