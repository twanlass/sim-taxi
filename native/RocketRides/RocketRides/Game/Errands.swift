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
        /// `popLabel(text)`: a word off the taxi's roof.
        case label(String)
        /// `cargoChip.flyIn` (with where the lifted load had got to) / `setCarrying(false)`.
        case cargo(kind: String?, from: ParcelSystem.Landed?, count: Int = 1)
        /// `flashTaxi()`: a package collected (`TaxiFlash`).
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
        /// main.js `parcelRate`: how fast the courier's jobs come, 0 for none.
        var parcelRate: () -> Double = { 1 }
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
        /// Either pedal is down.
        var onGas: () -> Bool = { false }
        /// The burger hat is on the taxi, and the drive-through has just sold one.
        var burgerHat: () -> Bool = { false }
        var burgerHatBought: () -> Void = {}
        var getaway: () -> Bool = { false }
        var raceBusy: () -> Bool = { false }
        /// The opening, which the run flow builds again for every run.
        var opening: () -> Opening? = { nil }
        /// `tankMissing()`, and `boost.topUp` (the gas station's fill, poured straight in at the pump).
        var tankMissing: () -> Double = { 0 }
        var topUp: (Double) -> Void = { _ in }
        /// `gasBoost.start()` (game/gasboost.js).
        var gasBoost: () -> Void = {}
        /// `flyEnergyToBoost({ onArrive: () => boost.topUp(amount) })` (game/energybits.js): the
        /// burger's and a delivered package's fuel. Into a bottomless tank (the default path,
        /// `fuel-bottomless`) the web flies no sparks, since the gauge they fly at is hidden: it
        /// waits out the payout's `HANDOFF` (1 s of wall time) and hands the fuel over. The app is
        /// always bottomless, so its hook is that timer and nothing is drawn.
        var flyEnergy: (Double) -> Void = { _ in }
        /// main.js `towardCargoDock(x, y, z)`: the screen direction (x right, y down, points) from a
        /// world point to the cargo dock's resting centre, or nil (no dock laid out: the courier's
        /// own down-and-right). Asked once per pickup, when the lifted box sets off.
        var towardHud: (Double, Double, Double) -> SIMD2<Double>? = { _, _, _ in nil }
        /// Where a building's mesh stands now, by name (its kit node's world matrix), and whether it
        /// is drawn; nil keeps the bake's matrix (no kit: the trace tools).
        var tapMeshPlace: (String) -> (world: simd_double4x4, shown: Bool)? = { _ in nil }
        /// The repair itself, beyond the hp (`taxiDamage.reset()`, `hitCue.clear()`).
        var repaired: () -> Void = {}
        /// `holdFareClocks()`: a visit holds every clock on the board.
        var holdFareClocks: () -> Void = {}
        /// `patrol.hideout()`: a patrol after the taxi loses it in the garage.
        var hideout: () -> Void = {}
        /// The garage shop (Game/GarageVisit.swift). `stock` nil: the flat repair behind the door.
        var stock: () -> ShopStock? = { nil }
        /// main.js `shopHours`, the garage opens between shifts only, repairs and all.
        var shopHours: () -> Bool = { true }
        /// main.js `callBreak(0)`: out of the garage with something bought, a repair included.
        var boughtOut: () -> Void = {}
        /// main.js `leaveForShift`: Exit with something bought. True when the next shift's screen comes up over
        /// the shut door, which then waits on `holdDoor`; `visitDone` is the taxi handed back.
        var leaveForShift: () -> Bool = { false }
        var holdDoor: () -> Bool = { false }
        var visitDone: () -> Void = {}
        var openShop: (ShopVisit, ShopTill) -> Void = { _, till in till.onFail() }
        /// `shopBreak()`, and the day's name for the invoice.
        var shopBreak: () -> String = { "" }
        /// `bankedCash()` and `payGarage(amount)`, which answers what the till paid.
        var bankedCash: () -> Double = { 0 }
        var payGarage: (Double) -> Double = { _ in 0 }
    }

    let taxi: Car
    var board = Board()
    var hooks = Hooks() { didSet { towardBox.fn = hooks.towardHud } }
    /// The courier's `towardHud`, late-bound (the parcels are built before the hooks are set).
    private final class TowardBox { var fn: (Double, Double, Double) -> SIMD2<Double>? = { _, _, _ in nil } }
    private let towardBox: TowardBox
    var onCue: (Cue) -> Void = { _ in }

    let burgerLot: DriveThru?
    let gasLot: DriveThru?
    private(set) var burgerRun: BurgerRun?
    private(set) var gasRun: BurgerRun?
    private(set) var depotRun: DepotRun?
    let parcels: ParcelSystem
    let burgerSite: LotSite?
    /// game/burgerhat.js; `-burgerhat classic` is the stop that sold fuel.
    static let BURGER_HATS = UserDefaults.standard.string(forKey: "burgerhat") != "classic"
    let gasSite: LotSite?
    let garageSite: GarageSite?
    /// main.js `shopRng` (run + 751).
    private let shopRng: Rng
    /// main.js `garageLeft`: the taxi has been clear of the door since it last came out of it.
    private var garageLeft = false
    private var lotRuns: [BurgerRun] { [burgerRun, gasRun].compactMap { $0 } }

    // main.js L4851-4853.
    static let FREE_LOT_NEAR = 24.0
    static let FREE_BECKON = 18.0
    static let FREE_CATCH_IN = 1.6
    // L1749-1751, L1760.
    static let GAS_ENTER_CHANCE = 0.2
    static let GAS_DWELL = 4.0

    /// main.js L1669 (parcels, run + 255), L1698 (the burger lot, run + 311), L1753 (the gas lot,
    /// run + 319), L1810 (the depot run). `cars` is the traffic's live list.
    init(runSeed: Int, taxi: Car, cars: @escaping () -> [Car], garage: GarageSite?, burger: LotSite?, gas: LotSite?,
         foodPickups: [String: Spot]) {
        self.taxi = taxi
        shopRng = Rng(runSeed + 751)
        garageSite = garage
        burgerSite = burger
        gasSite = gas
        // `towardHud` is read through `hooks` when a box lifts, so it can be set after this.
        let toward = TowardBox()
        towardBox = toward
        parcels = ParcelSystem(rng: Rng(runSeed + 255), foodPickups: foodPickups, towardHud: { toward.fn($0, $1, $2) })
        burgerLot = burger.map { DriveThru(site: $0, cars: cars, rng: Rng(runSeed + 311)) }
        gasLot = gas.map {
            DriveThru(site: $0, cars: cars, rng: Rng(runSeed + 319), enterChance: Errands.GAS_ENTER_CHANCE,
                      dwells: DriveThru.Dwells(ambient: [Errands.GAS_DWELL], taxi: [GAS_RUSH_DWELL]), serveOnArrival: true, rush: GAS_RUSH)
        }
        let routed: RouteTo = { [unowned self] target, onto, via in self.scriptedRouteTo(target, onto: onto, via: via) }
        if let burger, let lot = burgerLot {
            burgerRun = BurgerRun(site: burger, lot: lot, taxi: taxi, routeTo: routed, onServed: { [unowned self] in
                // L1712: a burger is a tenth of a tank and ten dollars, the fuel on the energy's
                // flight (`flyEnergy`: on the default path, its delay and no sparks).
                self.hooks.flyEnergy(BOOST_BURGER_REWARD)
                let paid = self.board.charge(BURGER_PRICE)
                if paid > 0 { self.onCue(.earning(-paid)) }
                self.onCue(.haptic("burger"))
                if Errands.BURGER_HATS && !self.hooks.burgerHat() { self.hooks.burgerHatBought() }
            }, onFinish: { [unowned self] back in self.resumeJob(back) })
            if Errands.BURGER_HATS { burgerRun!.willing = { [unowned self] in !self.hooks.onGas() } }
        }
        if let gas, let lot = gasLot {
            gasRun = BurgerRun(site: gas, lot: lot, taxi: taxi, routeTo: routed, onServed: { [unowned self] in
                // The boost (game/gasboost.js), $5 and never on credit; `?gasboost=classic` is not here.
                if self.board.money() < GAS_BOOST_PRICE { return }
                self.hooks.gasBoost()
                self.hooks.topUp(self.hooks.tankMissing())
                self.onCue(.earning(-self.board.charge(GAS_BOOST_PRICE)))
                self.onCue(.label("Turbo gas!"))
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

    /// main.js `shopHours`: is the garage open at all? No repairs until the shift is cleared either.
    func shopHours() -> Bool { hooks.shopHours() }
    /// main.js `canRepair` (L4868).
    func canRepair() -> Bool {
        guard depotRun != nil, let opening = hooks.opening(), !opening.running(), !opening.visiting() else { return false }
        if !shopHours() || hooks.getaway() || hooks.raceBusy() { return false }
        if taxi.staged || ((taxi.hp ?? TAXI_HP) >= TAXI_HP && hooks.stock() == nil) { return false }
        return !board.riding()
    }
    /// main.js `canFuel` (L4812).
    func canFuel() -> Bool {
        gasRun != nil && !hooks.getaway() && !hooks.raceBusy() && board.money() >= GAS_BOOST_PRICE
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
        // Sent in off duty, and the next shift started on the way: the garage has shut and the trip is off.
        if let run = depotRun, run.active(), !shopHours() {
            let back = run.state.handBack
            run.abandon()
            taxi.route = []
            taxi.pendingRoute = nil
            resumeJob(back)
        }
        depotRun?.update(dt)
    }
    private func freeStops() {
        let t = taxi
        let free = hooks.freeActive() && !t.staged && !t.crashed && !board.over()
        func near(_ site: LotSite) -> Bool { jsHypot(t.x - site.entry.x, t.z - site.entry.z) < Errands.FREE_LOT_NEAR }
        let lotsOpen = free && !hooks.getaway() && !hooks.raceBusy() && !lotRunActive()
        if let run = burgerRun, let site = burgerSite { run.arm(lotsOpen && near(site) && !(Errands.BURGER_HATS && hooks.burgerHat())) }
        // (The hat is what it is for, so a taxi with it on drives across.) Not held for a taxi that cannot pay: it drives across the forecourt like anywhere else.
        if let run = gasRun, let site = gasSite { run.arm(lotsOpen && near(site) && canFuel()) }
        guard let depotRun, let opening = hooks.opening(), let site = garageSite else { return }
        let range = jsHypot(t.x - site.kerbX, t.z - site.doorZ)
        // Not for the car that has just come out of it: an undamaged taxi is wanted in now, and the door
        // would go back up behind every drive-out, the run's own included.
        if opening.running() || opening.visiting() { garageLeft = false }
        else if range > Errands.FREE_BECKON + 6 { garageLeft = true }
        let close = free && canRepair() && garageLeft && range < Errands.FREE_BECKON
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
        let stock = hooks.stock()
        // What the visit took out of this shift's till, popped once the car is back outside.
        var bill = 0.0
        // Anything bought, a repair included: the break ends as the taxi is handed back.
        var bought = false
        let entered = opening.enter(s0, onRepair: { [unowned self] in
            // With the shop it is bought in there.
            if stock == nil { self.mend(); bought = true }
        }, onShop: stock.map { stock in { [unowned self] resume in self.shop(stock, resume) { bill += $0; bought = true } } }, onRelease: { [unowned self] in
            if self.taxi.pendingTarget == nil { self.resumeJob(handBack) }
            let paid = stock == nil ? self.board.charge(REPAIR_PRICE) : bill
            if paid > 0 { self.onCue(.earning(-paid)) }
        }, onDone: { [unowned self] in
            self.hooks.visitDone()
            self.hooks.holdFareClocks()
            if bought { self.hooks.boughtOut() }
        }, holdDoor: { [unowned self] in self.hooks.holdDoor() }, side: side)
        if !entered { return false }
        taxi.pendingRoute = nil
        hooks.holdFareClocks()
        hooks.hideout()
        return true
    }
    /// main.js `mendTaxi`: as good as new.
    private func mend() {
        taxi.hp = TAXI_HP
        hooks.repaired()
    }
    /// main.js `onShop`: inside, with the door down. `spent` hears what each purchase took from the till.
    private func shop(_ stock: ShopStock, _ resume: @escaping (Bool) -> Void, _ spent: @escaping (Double) -> Void) {
        let health = max(0, (taxi.hp ?? TAXI_HP) / TAXI_HP)
        var worked = false, bought = false
        // The strips stand in for the welding: they are what is over the door while the player finds the street again.
        let out = { [unowned self] in resume(!(bought && self.hooks.leaveForShift()) && worked) }
        let buy: ([String]) -> Void = { [unowned self] ids in
            worked = true
            bought = true
            spent(self.hooks.payGarage(stock.bill(ids, health)))
            if ids.contains(ShopStock.REPAIR) { self.mend() }
            stock.fit(ids.filter { $0 != ShopStock.REPAIR })
        }
        // What was good for one shift comes off first, so it can be dealt again.
        let worn = stock.wearOut(hooks.shopBreak())
        let visit = ShopVisit(cash: hooks.bankedCash() + board.money(), parts: stock.parts(),
                              offer: stock.offer(hooks.shopBreak(), shopRng), health: health,
                              flat: stock.flat(), worn: worn)
        hooks.openShop(visit, ShopTill(onPay: buy, onReroll: { [unowned self] price in
            bought = true
            spent(self.hooks.payGarage(price))
            return stock.reroll(self.shopRng)
        }, onLeave: out, onFail: {
            // No room to show: the garage does what it did before it had one.
            if health < 1 { buy([ShopStock.REPAIR]) }
            out()
        }))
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
                                concealed: board.concealed(), rate: board.parcelRate()) {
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
                // Half a fare's fuel (BOOST_PARCEL_REWARD), on the energy's flight (`flyEnergy`).
                hooks.flyEnergy(BOOST_PARCEL_REWARD)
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
    /// direction), nearest first. A building is hit on its own meshes, as the web's picker casts
    /// against the groups (Data/fares.json `tapMeshes`, each placed by `hooks.tapMeshPlace`: the
    /// raised door and the turning burger are hit where they are drawn), one hit per building at its
    /// nearest face. A data file with no meshes falls back to the baked boxes (`tapBoxes`). A
    /// package's pin is the same billboard quad a drop-off pin is (geometry/marker.js,
    /// `HIT_TOP_BARE`), tested as Pick.swift tests a fare's.
    func hits(at p: SIMD3<Double>, look: SIMD3<Double>) -> [Hit] {
        var out: [Hit] = []
        func dot(_ a: SIMD3<Double>, _ b: SIMD3<Double>) -> Double { a.x * b.x + a.y * b.y + a.z * b.z }
        func open(_ kind: String) -> Bool {
            !(kind == "burger" && burgerRun == nil || kind == "gas" && gasRun == nil || kind == "depot" && depotRun == nil)
        }
        if FareCity.tapMeshes.isEmpty {
            for box in FareCity.tapBoxes {
                guard let kind = box.kind, open(kind), let t = rayBox(p, look, box.min, box.max) else { continue }
                let at = p + look * t
                out.append(Hit(kind: kind, depth: dot(at, look), parcel: nil))
            }
        } else {
            for (kind, depth) in Errands.buildingHits(p, look, place: hooks.tapMeshPlace) where open(kind) {
                out.append(Hit(kind: kind, depth: depth, parcel: nil))
            }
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
    /// The pick handler's errand branches: a package's. A tap on the depot, the burger joint or the gas
    /// station does nothing, as on the web in free driving (main.js `tapsDrive`): it drove the taxi there
    /// by route, out of the player's hands (Tyler, 2026-12-26). The player drives up to them (`freeStops`).
    func tapped(_ hit: Hit) {
        if let parcel = hit.parcel { divertToParcel(parcel) }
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

extension Errands {
    /// The three buildings' meshes under a ray, as three's `Mesh.raycast` takes them: a FrontSide
    /// triangle only from the side its winding faces (`Ray.intersectTriangle(a, b, c, true)`),
    /// nearest first by depth along `look`; one entry per building. A mesh that is not drawn is
    /// skipped (APPROX: three's Raycaster hits hidden meshes too and the picker's stand-in rule
    /// then sorts them out; every mesh of these three is drawn on the default path).
    static func buildingHits(_ o: SIMD3<Double>, _ d: SIMD3<Double>,
                             place: (String) -> (world: simd_double4x4, shown: Bool)? = { _ in nil }) -> [(kind: String, depth: Double)] {
        var best: [String: Double] = [:]
        for m in FareCity.tapMeshes {
            let at = place(m.name)
            if let at, !at.shown { continue }
            let w = at?.world ?? m.world
            func world(_ v: SIMD3<Double>) -> SIMD3<Double> { let r = w * SIMD4(v, 1); return SIMD3(r.x, r.y, r.z) }
            var near = best[m.kind] ?? .infinity
            var k = 0
            while k + 2 < m.tris.count {
                defer { k += 3 }
                let a = world(m.tris[k]), b = world(m.tris[k + 1]), c = world(m.tris[k + 2])
                // three's Ray.intersectTriangle, backface culled.
                let e1 = b - a, e2 = c - a, n = simd_cross(e1, e2)
                let dn = simd_dot(d, n)
                if !(dn < 0) { continue }
                let diff = o - a
                // Written out as three does, with its sign convention (sign = -1, DdN = -dn).
                let DdN = -dn
                let DdQxE2 = -simd_dot(d, simd_cross(diff, e2))
                if DdQxE2 < 0 { continue }
                let DdE1xQ = -simd_dot(d, simd_cross(e1, diff))
                if DdE1xQ < 0 || DdQxE2 + DdE1xQ > DdN { continue }
                let QdN = simd_dot(diff, n)       // -sign * QdN = QdN
                if QdN < 0 { continue }
                let t = QdN / DdN
                let depth = simd_dot(o + d * t, d)
                if depth < near { near = depth }
            }
            if near.isFinite { best[m.kind] = near }
        }
        return best.map { (kind: $0.key, depth: $0.value) }.sorted { $0.depth < $1.depth }
    }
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
