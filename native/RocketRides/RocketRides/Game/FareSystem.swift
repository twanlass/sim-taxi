import Foundation

// game/fares.js `createFareSystem`: the board itself. See Fares.swift for the module level.
// Function for function and in the JS's order; every rng draw is where the JS makes it.

final class FareSystem {
    /// `createFareSystem`'s options. main.js L1625-1650 says what the game passes for each.
    struct Options {
        /// Junctions someone else has staked (the courier's parcels).
        var reserved: () -> [Spot] = { [] }
        /// The combo meter's verdict at a drop-off (`combo.judge()`).
        var judgeRun: (Fare) -> (runs: [ComboRun], mult: Double) = { _ in ([], 1) }
        /// The hidden five-star rating's wording at the run end, rather than "Three riders gave up".
        var rating = true
        var risingOdds = true
        var alwaysRob = BANK_ROBBER_ALWAYS
        var forceRob: () -> Bool = { false }
        var forceBank: () -> Bool = { false }
        /// Is Santa about today (Story's Snow Day)?
        var santaOn: () -> Bool = { false }
        /// The purple "!" (`?questmark=classic` turns it off; on by default in the browser).
        var quest: () -> Bool = { true }
        /// Seconds, or nil for no shift. The day's earnings target, or nil for a shift with none.
        var shift: Double? = nil
        var target: Double? = nil
        /// Whether a bank rider may turn up at all.
        var bankOpen: () -> Bool = { true }
        /// Arcade's rider race, read live.
        var race: () -> Bool = { false }
        /// Arcade survival's waves, or nil. Only consulted while `race()` holds.
        var waves: () -> Waves? = { nil }
        /// The garage has the taxi, which stops a timed shift's break counting down.
        var errand: () -> Bool = { false }
        /// Off duty in Arcade's timed shifts: may the bank rider turn up (Game/BreakEvents.swift)?
        var breakBank: () -> Bool = { false }
        /// The taxi's health as a 0..1 fraction, for the waves' tuner.
        var taxiHealth: () -> Double = { 1 }
        /// The rider magnet (Magnet.swift): it stands in for the run to the door and the hop out.
        var magnet: Magnet? = nil
        /// The ejector seat (Ejector.swift): they ride on the trunk, and are fired off it from further away.
        var ejector: Ejector? = nil
        /// Whether the disco ball is near enough to (x, z) to dance to (Disco.swift).
        var dancingAt: ((Double, Double) -> Bool)? = nil
        /// A waiting rider whose clock is held: a robo-taxi has locked on to them.
        var clockHeld: (Fare) -> Bool = { _ in false }
        /// The junction ahead of a robo-taxi with nobody to go for (RoboTaxis.hailer). Nil where no robo-taxis
        /// come, and the street is not rationed for them.
        var hailer: (() -> Spot?)? = nil
        /// The hand-off beat's own stream (run seed + 57) and the luggage's (run seed + 58).
        var beatRng = Rng(57)
        var luggageRng = Rng(58)
        /// Who each rider is (People.swift): Game.swift hands in one off the run seed.
        var looksRng = Rng(60)
        /// Who is a special rider (run seed + 59), and a kind to force on every eligible spawn.
        var specialRng = Rng(59)
        var forceSpecial = SpecialRiders.argForced
        /// Whether the taxi wears the Chromies: a thrill seeker only asks for a drift if it does.
        var chromies: () -> Bool = { false }
    }

    var state: FareState
    private let freshState: FareState
    let slots: [FareSlot]
    private let rng: Rng
    private let o: Options
    private var exits: [FareExit] = []
    private var pendingEvents: [FareEvent] = []
    private var dropoffHint: [Spot]? = nil
    private var steered = false
    private var held: () -> Bool = { false }
    private var lastVipAt = -Double.infinity
    private var santaSeen = false
    private var bankStop: BankStop? = nil
    private var lastBankAt = -Double.infinity
    /// Who the next rider is (People.swift).
    private let looks: LookDeck
    /// The special riders' spawn policy.
    let specials: SpecialRiders

    init(_ rng: Rng, _ options: Options = Options()) {
        self.rng = rng
        o = options
        specials = SpecialRiders(rng: options.specialRng, forced: options.forceSpecial)
        var s = FareState()
        s.shiftLeft = options.shift
        s.target = options.shift == nil ? nil : options.target
        state = s
        freshState = s
        looks = LookDeck(options.looksRng, RIDER_LOOKS)
        slots = (0..<(MAX_FARES + RACE_SPARE_SLOTS)).map { FareSlot(index: $0) }
    }

    /// The pin on a spot of its own rather than a junction's corner (`fare.stand`).
    private func placeAtStand(_ pin: PinView, _ stand: XZ) {
        pin.groupPosition = SIMD3(stand.x, 0.12, stand.z)
        pin.postPosition = SIMD3(0, FareConsts.KERB_H, 0)
        pin.postScale = 1
        pin.groupVisible = true
    }
    /// The pin's group at the junction's centre, its post at the kerb corner.
    private func place(_ pin: PinView, _ i: Int, _ j: Int) {
        let centre = intersectionCentre(i, j)
        let corner = cornerFor(i, j)
        pin.groupPosition = SIMD3(centre.x, 0.12, centre.z)
        pin.postPosition = SIMD3(corner.x - centre.x, FareConsts.KERB_H, corner.z - centre.z)
        pin.postScale = 1
        pin.groupVisible = true
    }

    /// The signs of a kerb corner's offset from its junction: which way its two kerbs run.
    private func cornerSigns(_ i: Int, _ j: Int) -> (sx: Double, sz: Double) {
        let centre = intersectionCentre(i, j), corner = cornerFor(i, j)
        let sign = { (v: Double) -> Double in v > 0 ? 1 : v < 0 ? -1 : 0 }
        return (sign(corner.x - centre.x), sign(corner.z - centre.z))
    }

    /// The run's first pickup: a free junction one block past the taxi's next one along an exit it
    /// may legally take there (straight, right, left), else one legal move further on, else nil.
    private func pickAhead(_ taxiCar: Car) -> Spot? {
        let free = freeCorner(taxiCar)
        func ways(_ dIn: Int, _ i: Int, _ j: Int) -> [(d: Int, i: Int, j: Int)] {
            let legal = legalExits(dIn, i, j)
            return [dIn, rightOf(dIn), leftOf(dIn)].filter { legal.contains($0) }.compactMap { e in
                nextIntersection(e, i, j).map { (d: e, i: $0.i, j: $0.j) }
            }
        }
        let first = ways(taxiCar.d, taxiCar.i, taxiCar.j)
        for w in first where free(w.i, w.j) { return Spot(i: w.i, j: w.j) }
        for w in first {
            for v in ways(w.d, w.i, w.j) where free(v.i, v.j) { return Spot(i: v.i, j: v.j) }
        }
        return nil
    }

    private func pickIntersection(_ taxiCar: Car, _ near: Spot? = nil, _ maxBlocks: Int? = nil, _ avoidBlockOf: Spot? = nil) -> Spot {
        let free = freeCorner(taxiCar, avoidBlockOf)
        if let near {
            var options: [Spot] = []
            var closest = Int.max
            let radius = SPAWN_RADIUS
            let lo = { (v: Int) in max(0, v - radius) }
            let hi = { (v: Int, top: Int) in min(top, v + radius) }
            var i = lo(near.i)
            while i <= hi(near.i, GRID_I) {
                var j = lo(near.j)
                while j <= hi(near.j, GRID_J) {
                    defer { j += 1 }
                    if !free(i, j) { continue }
                    // None free within `maxBlocks`: the nearest there is, not any in town.
                    let away = maxBlocks.map { max($0, blockDistance(Spot(i: i, j: j), near)) } ?? 0
                    if away > closest { continue }
                    if away < closest { options.removeAll() }
                    closest = away
                    options.append(Spot(i: i, j: j))
                }
                i += 1
            }
            if !options.isEmpty { return options[rng.int(0, options.count - 1)] }
        }
        for _ in 0..<60 {
            let i = rng.int(0, GRID_I)
            let j = rng.int(0, GRID_J)
            if free(i, j) { return Spot(i: i, j: j) }
        }
        for i in 0...GRID_I { for j in 0...GRID_J where free(i, j) { return Spot(i: i, j: j) } }
        let held2 = o.reserved()
        let avoid = spokenFor(taxiCar)
        for i in 0...GRID_I {
            for j in 0...GRID_J {
                if !avoid.contains(where: { $0.i == i && $0.j == j })
                    && !held2.contains(where: { $0.i == i && $0.j == j || onSameBlock(Spot(i: i, j: j), $0) }) { return Spot(i: i, j: j) }
            }
        }
        return Spot(i: 0, j: 0)
    }
    /// The robber's drop-off: as far from the bank as the map goes, within `spread` blocks of that.
    private func pickFarthest(_ taxiCar: Car, _ from: Spot, _ spread: Int = 0) -> Spot? {
        let free = freeCorner(taxiCar, from)
        var options: [(spot: Spot, d: Int)] = []
        for i2 in 0...GRID_I { for j2 in 0...GRID_J where free(i2, j2) { options.append((Spot(i: i2, j: j2), blockDistance(Spot(i: i2, j: j2), from))) } }
        if options.isEmpty { return nil }
        let far = options.map { $0.d }.max()!
        let pool = options.filter { $0.d >= far - spread }
        return pool[rng.int(0, pool.count - 1)].spot
    }
    /// The getaway's checkpoints: `n` junctions, each a real leg from the last, inside a budget of
    /// extra blocks over the direct run; fewer when the map cannot fit that many.
    private func pickCheckpoints(_ taxiCar: Car, _ from: Spot, _ to: Spot, _ n: Int) -> [Spot] {
        let free = freeCorner(taxiCar, from)
        var options: [Spot] = []
        for i in 0...GRID_I {
            for j in 0...GRID_J {
                let at = Spot(i: i, j: j)
                if free(i, j) && !onSameBlock(at, to) && !(i == to.i && j == to.j) { options.append(at) }
            }
        }
        let direct = blockDistance(from, to)
        var k = n
        while k > 0 {
            let budget = direct + CHECKPOINT_EXTRA_EACH * k
            for _ in 0..<400 {
                var chain: [Spot] = []
                var at = from
                var total = 0
                for c in 0..<k {
                    let reach = options.filter { opt in
                        !chain.contains(opt) && !chain.contains(where: { onSameBlock($0, opt) })
                            && blockDistance(at, opt) >= CHECKPOINT_MIN_LEG
                            && total + blockDistance(at, opt) + CHECKPOINT_MIN_LEG * (k - c - 1) + max(CHECKPOINT_MIN_LEG, blockDistance(opt, to)) <= budget
                    }
                    if reach.isEmpty { break }
                    let next = reach[rng.int(0, reach.count - 1)]
                    total += blockDistance(at, next)
                    chain.append(next)
                    at = next
                }
                if chain.count == k && blockDistance(at, to) >= CHECKPOINT_MIN_LEG && total + blockDistance(at, to) <= budget { return chain }
            }
            k -= 1
        }
        return []
    }
    /// The taxi's next junction (nil for no taxi) and both ends of every live fare.
    private func spokenFor(_ taxiCar: Car?) -> [Spot] {
        var avoid = taxiCar.map { [Spot(i: $0.i, j: $0.j)] } ?? []
        for f in state.fares {
            avoid.append(f.target)
            if let d = f.dropoff { avoid.append(d) }
            if let c = f.checkpoints { avoid.append(contentsOf: c) }
        }
        // A rider still tumbling out of a rammed robo-taxi is off the board until they land, but their
        // corner is taken: without this a second rider got it too, two heads over what looked like one person.
        for e in exits {
            guard let f = e.spill else { continue }
            avoid.append(f.target)
            if let d = f.dropoff { avoid.append(d) }
        }
        return avoid
    }
    /// Is a junction free to stake a pin on? Not spoken for, not reserved (or on a reserved block),
    /// not on a block a rider already waits on, not on the water, not mid-parkway, and seen.
    private func freeCorner(_ taxiCar: Car?, _ avoidBlockOf: Spot? = nil) -> (Int, Int) -> Bool {
        let avoid = spokenFor(taxiCar)
        let held2 = o.reserved()
        let taken = state.fares.filter { $0.stage == "waiting" }.map(riderBlock)
        let onTaken = { (i: Int, j: Int) in taken.contains(blockFor(i, j)) }
        return { i, j in
            !avoid.contains(where: { $0.i == i && $0.j == j })
                && !held2.contains(where: { $0.i == i && $0.j == j || onSameBlock(Spot(i: i, j: j), $0) })
                && (avoidBlockOf == nil || !onSameBlock(Spot(i: i, j: j), avoidBlockOf!))
                && !onTaken(i, j) && !onWaterBlock(Spot(i: i, j: j)) && !FareCity.isParkwayMid(i, j)
                // Nor at the Y: `cornerFor`'s corner is square, and there it is out in the road or in the green.
                && !isCornerBent(i, j) && cornerSeen(i, j) && !onTapSite(i, j)
        }
    }
    /// The roadworks ask for the next drop-off beyond them (`aimNextDropoff`), once.
    private func takeDropoffHint(_ taxiCar: Car, _ spot: Spot) -> Spot? {
        let hint = dropoffHint
        dropoffHint = nil
        guard let hint else { return nil }
        let avoid = spokenFor(taxiCar)
        let onMap = { (at: Spot) in at.i >= 0 && at.i <= GRID_I && at.j >= 0 && at.j <= GRID_J }
        let usable = hint.filter { at in
            onMap(at) && !avoid.contains(where: { $0.i == at.i && $0.j == at.j }) && !onSameBlock(at, spot)
                && cornerSeen(at.i, at.j) && !onTapSite(at.i, at.j)
        }
        if usable.isEmpty { return nil }
        var best = usable[0]
        for at in usable.dropFirst() where blockDistance(at, spot) > blockDistance(best, spot) { best = at }
        return best
    }

    func carrying() -> Fare? { state.fares.first { $0.stage == "riding" } }
    /// A getaway is running (or the street race holds the board): the rest of the board is off the map.
    func concealed() -> Bool { state.fares.contains { $0.robber && $0.stage == "riding" } || held() }
    /// The most urgent waiting rider.
    func waiting() -> Fare? {
        var best: Fare? = nil
        for f in state.fares where f.stage == "waiting" {
            if best == nil || urgencyOf(f) < urgencyOf(best!) { best = f }
        }
        return best
    }
    func waitingAll() -> [Fare] { concealed() ? [] : state.fares.filter { $0.stage == "waiting" } }
    func occupiedSpots() -> [Spot] {
        state.fares.flatMap { f in [f.target] + (f.dropoff != nil ? [f.dropoff!] : []) + (f.checkpoints ?? []) }
    }
    func focus() -> Fare? { state.fares.first { $0.directed } ?? carrying() ?? waiting() }

    private func bankApproach() -> Int {
        let stop = bankStop!
        let c = intersectionCentre(stop.junction.i, stop.junction.j)
        let away = stop.away
        let dotv = (c.x - stop.x) * away.x + (c.z - stop.z) * away.z
        let sign: Double = dotv > 0 ? 1 : dotv < 0 ? -1 : 1         // `Math.sign(..) || 1`
        let hx = away.x * sign
        let hz = away.z * sign
        return abs(hx) > abs(hz) ? (hx > 0 ? 0 : 2) : (hz > 0 ? 1 : 3)
    }
    private func atBankSteps(_ taxiCar: Car) -> Bool {
        let stop = bankStop!
        let dx = taxiCar.x - stop.x
        let dz = taxiCar.z - stop.z
        let u = dx * stop.away.x + dz * stop.away.z
        let v = dx * stop.away.z - dz * stop.away.x
        return abs(u) <= BANK_REACH_ALONG && abs(v) <= BANK_REACH_ACROSS
    }
    func robberOdds() -> Double {
        o.alwaysRob || o.forceRob() ? 1 : min(BANK_ROBBER_MAX, BANK_ROBBER_ODDS + BANK_ROBBER_STEP * Double(state.bankRides))
    }
    private func wantsBank(_ taxiCar: Car, _ near: Spot) -> Bool {
        guard let stop = bankStop, o.bankOpen(), state.delivered >= BANK_MIN_DELIVERED else { return false }
        if state.fares.contains(where: { $0.bank || $0.robber }) { return false }
        if state.elapsed - lastBankAt < BANK_COOLDOWN { return false }
        if let canOffer = stop.canOffer, !canOffer() { return false }
        let junction = stop.junction
        // Off duty the break is short and the bank is its one event, so it is there from the start of it.
        let forced = o.forceBank() || o.breakBank()
        if !forced && (abs(junction.i - near.i) > SPAWN_RADIUS || abs(junction.j - near.j) > SPAWN_RADIUS) { return false }
        // In a break a package or a parked taxi could cost them all of it, so only a taxi level with
        // the steps holds them back.
        if o.breakBank() {
            if atBankSteps(taxiCar) { return false }
        } else if spokenFor(taxiCar).contains(where: { $0.i == junction.i && $0.j == junction.j }) { return false }
        if !o.breakBank() && o.reserved().contains(where: { $0.i == junction.i && $0.j == junction.j || onSameBlock(junction, $0) }) { return false }
        let bank = blockAt(stop.x, stop.z)
        if state.fares.contains(where: { $0.stage == "waiting" && riderBlock($0) == bank }) { return false }
        return forced || rng.chance(BANK_CHANCE)
    }
    private func wantsSanta() -> Bool {
        if santaSeen || !o.santaOn() { return false }
        if state.delivered < SANTA_MIN_DELIVERED { return false }
        if state.fares.contains(where: { $0.vip || $0.bank || $0.robber }) { return false }
        return rng.chance(SANTA_CHANCE)
    }
    private func wantsVip() -> Bool {
        if !VIP_SPAWNS { return false }       // `?vip=classic`: off on the default path
        if state.delivered < VIP_MIN_DELIVERED { return false }
        if state.fares.contains(where: { $0.vip }) { return false }
        if state.elapsed - lastVipAt < VIP_COOLDOWN { return false }
        return rng.chance(VIP_CHANCE)
    }
    private func vipLimitFor(_ work: Double) -> Double {
        let mul = max(VIP_MIN_PACE, Difficulty.pace(Double(state.delivered)) * VIP_PACE_FACTOR)
        let reaction = Difficulty.getTuning().reactionAllowance
        return max(VIP_CLOCK_FLOOR, ((work + reaction) * mul).rounded(.up))
    }
    private func robberLimitFor(_ work: Double) -> Double {
        let mul = max(ROBBER_MIN_PACE, Difficulty.pace(Double(state.delivered)) * ROBBER_PACE_FACTOR)
        let reaction = Difficulty.getTuning().reactionAllowance
        return max(ROBBER_CLOCK_FLOOR, ((work + reaction) * mul).rounded(.up))
    }
    private func stop(_ s: Spot) -> (i: Int, j: Int, onto: Int?) { (s.i, s.j, s.onto) }
    /// A clock budgeted from the trip's own driving: whatever is aboard first, then this rider.
    private func budgetFor(_ taxiCar: Car, _ pickup: Spot, _ dropoff: Spot, vip: Bool = false, via: [Spot] = []) -> (work: Double, limit: Double) {
        var stops: [Spot] = []
        if let riding = carrying() { stops.append(contentsOf: riding.checkpoints ?? []); stops.append(riding.dropoff!) }
        stops.append(pickup)
        stops.append(contentsOf: via)
        stops.append(dropoff)
        let work = chainSeconds(planOrigin(taxiCar), stops.map(stop)) ?? FARE_SECONDS
        let limit = isFareClockPinned() ? getFareSeconds() : vip ? vipLimitFor(work) : Difficulty.fareLimit(work, Double(state.delivered))
        return (work, limit)
    }
    private func freeSlot() -> FareSlot? {
        slots.first { s in !state.fares.contains { $0.slot === s } && !exits.contains { $0.slot === s } }
    }

    private func spawnFare(_ taxiCar: Car, _ near: Spot? = nil, _ vip: Bool = false, _ bank: Bool = false, _ santa: Bool = false,
                           hailed: Bool = false) -> Fare? {
        guard let slot = freeSlot() else { return nil }
        let isFirstEver = state.lastSpawnAt == -Double.infinity
        let spot: Spot = bank
            ? Spot(i: bankStop!.junction.i, j: bankStop!.junction.j, onto: bankStop!.tight ? bankApproach() : nil)
            : (isFirstEver && FIRST_PICKUP_AHEAD ? pickAhead(taxiCar) : nil)
                ?? pickIntersection(taxiCar, near, isFirstEver ? FIRST_FARE_MAX_BLOCKS : hailed ? HAIL_BLOCKS : nil)
        let robberRoll = bank && rng.chance(robberOdds())
        let fare = Fare(slot: slot, stage: "waiting", target: spot, pickup: spot)
        fare.vip = vip
        fare.bank = bank
        fare.stand = bank ? XZ(x: bankStop!.x, z: bankStop!.z) : nil
        fare.robberRoll = robberRoll
        fare.quest = robberRoll && o.quest()
        fare.santa = santa
        // Timed Arcade shifts only, and never over an event of its own. Off its own stream, so a
        // special turning up does not move where anyone spawns.
        if !vip && !bank && !santa && !hailed && o.race() {
            fare.special = specials.draw(wave: o.waves(), first: isFirstEver, board: state.fares)
        }
        if fare.special == .group { fare.party = specials.partySize() }
        if fare.special == .thrill { fare.thrill = specials.thrillMove(chromies: o.chromies()) }
        state.fares.append(fare)
        fare.dropoff = takeDropoffHint(taxiCar, spot)
            ?? pickIntersection(taxiCar, isFirstEver ? spot : nil, isFirstEver ? FIRST_FARE_MAX_TRIP_BLOCKS : nil, spot)
        fare.blocks = blockDistance(spot, fare.dropoff!)
        fare.vipMultiplier = vip ? VIP_PAYOUT : santa ? SANTA_PAYOUT : 1
        fare.value = jsRound(priceFor(spot, fare.dropoff!) * fare.vipMultiplier)
        // A group pays per seat.
        if fare.party > 1 { fare.value = partyPay(fare.value, fare.party) }
        let budget = budgetFor(taxiCar, spot, fare.dropoff!, vip: vip)
        fare.work = budget.work
        // The very first rider is never a panic: at least FIRST_FARE_MIN_CLOCK.
        fare.limit = isFirstEver && !isFareClockPinned() ? max(budget.limit, FIRST_FARE_MIN_CLOCK) : budget.limit
        if o.race() && !isFirstEver && !isFareClockPinned() && !vip && !bank {
            if let wave = o.waves() {
                // A wave's clock covers the whole queue in front of this rider.
                let tuning = Difficulty.getTuning()
                var queue: [Spot] = []
                if let riding = carrying() { queue.append(contentsOf: riding.checkpoints ?? []); queue.append(riding.dropoff!) }
                for other in state.fares where other !== fare && other.stage == "waiting" {
                    queue.append(other.pickup)
                    queue.append(other.dropoff!)
                }
                queue.append(spot)
                queue.append(fare.dropoff!)
                let work = chainSeconds(planOrigin(taxiCar), queue.map(stop)) ?? budget.work
                let r = wave.limitFor(work, rng: rng, reaction: tuning.reactionAllowance, floor: tuning.clockFloor,
                                      ceiling: tuning.clockCeiling, hp: o.taxiHealth())
                fare.patience = r.patience
                fare.limit = r.limit
            } else {
                fare.patience = rng.range(RACE_PATIENCE.0, RACE_PATIENCE.1)
                fare.limit = max(Difficulty.getTuning().clockFloor, jsRound(fare.limit * fare.patience!))
            }
        }
        fare.timeLeft = fare.limit
        if bank {
            placeAtStand(slot.passenger, fare.stand!)
            lastBankAt = state.elapsed
        } else { place(slot.passenger, spot.i, spot.j) }
        slot.passenger.standing?.rest()
        slot.passenger.standing?.setRobber(false)
        // A new person every time, and an object head for the two who are somebody. The deck is dealt
        // from either way, so a special rider does not change who everybody after them is.
        let look = looks.next()
        slot.passenger.standing?.setLook(fare.special == .thrill ? ObjectHeads.toaster : fare.special == .celeb ? ObjectHeads.tv : look)
        slot.passenger.standing?.setSanta(santa)
        if santa { santaSeen = true }
        // Three draws whoever the rider is, so the bag stream does not shift with the board.
        let bagRoll = o.luggageRng.next()
        let bagKind = o.luggageRng.pick(FareConsts.LUGGAGE_ODDS)
        let bagColor = o.luggageRng.pick(FareConsts.LUGGAGE_COLORS)
        let bagged = LUGGAGE_ON && !santa && !bank && !vip && fare.special == nil && bagRoll < LUGGAGE_SHARE
        slot.passenger.standing?.setLuggage(bagged ? bagKind : nil, bagColor)
        fare.luggage = bagged ? bagKind : nil
        slot.destination.groupVisible = false
        let corner = kerbFor(fare)
        slot.marker.showAt(URGENCY_SEGMENTS, corner.x, corner.z, vip, carrying() != nil, fare.quest, pinOf(fare))
        // The group's friends stand beside the leader; on any other rider a slot's friends stay hidden.
        if fare.party > 1 {
            let s = cornerSigns(spot.i, spot.j)
            slot.party.show(fare.party - 1, s.sx, s.sz, looks.next)
        } else { slot.party.hide() }
        return fare
    }

    /// A robber gets into the taxi outside the bank (game/robbery.js): a fare that starts riding,
    /// with nowhere to go until the police are lost (`reveal`) and, by default, no clock. Under
    /// `heatGetaway() == false`, checkpoints to touch on the way to a far drop-off.
    @discardableResult
    func spawnRobber(_ taxiCar: Car, _ at: Spot, _ from: XZ, scripted: Bool = false) -> Fare? {
        if carrying() != nil || state.gameOver { return nil }
        guard let slot = freeSlot() else { return nil }
        let dropoff = pickFarthest(taxiCar, at, ROBBER_DROPOFF_SPREAD) ?? pickIntersection(taxiCar, nil, nil, at)
        // The heat chase: the far drop-off above only budgets the clock; the real one is `reveal`'s.
        let hot = heatGetaway()
        let checkpoints = hot ? [] : pickCheckpoints(taxiCar, at, dropoff, ROBBER_CHECKPOINTS)
        let budget = budgetFor(taxiCar, at, dropoff, via: checkpoints)
        let fare = Fare(slot: slot, stage: "riding", target: hot ? at : checkpoints.first ?? dropoff, pickup: at)
        fare.robber = true
        fare.hot = hot
        fare.heat = hot ? 1 : 0
        // No clock (`?robberclock=classic` gives it one): the seconds stay full, so the bonus pays
        // in full and the timeout branch never sees them.
        fare.clockless = true
        fare.checkpoints = checkpoints
        fare.checkpointsTotal = checkpoints.count
        fare.dropoff = dropoff
        fare.blocks = blockDistance(at, dropoff)
        fare.work = budget.work
        fare.limit = isFareClockPinned() ? budget.limit : robberLimitFor(budget.work)
        // True from the first frame: the player has a rider aboard and the drop-off dispatches itself.
        fare.directed = true
        fare.vipMultiplier = 1
        fare.value = ROBBER_PAYOUT
        fare.bonusMax = ROBBER_BONUS
        fare.boardingFrom = XZ(x: from.x, z: from.z)
        fare.boarding = 0
        fare.scripted = scripted
        fare.ringLevel = nil
        fare.timeLeft = fare.limit
        for other in state.fares { other.directed = false }
        state.fares.append(fare)
        let passenger = slot.passenger, destination = slot.destination
        passenger.groupPosition = SIMD3(from.x, 0.12, from.z)
        passenger.postPosition = SIMD3(0, FareConsts.KERB_H, 0)
        passenger.postScale = 1
        passenger.groupVisible = true
        passenger.standing?.rest()
        passenger.standing?.setSanta(false)
        passenger.standing?.setLuggage(nil)
        passenger.standing?.setRobber(true)
        paintDropoff(fare, urgencyLevel(1))
        place(destination, fare.target.i, fare.target.j)
        destination.ring!.setWaypoint(!checkpoints.isEmpty)
        destination.ring!.appear()
        // Hot: no ring until there is somewhere to go.
        if hot { destination.groupVisible = false }
        // `!scripted && !fare.clockless`: never on the default path (clockless), kept for the pin.
        if !scripted && !fare.clockless {
            slot.marker.showAt(URGENCY_SEGMENTS, from.x, from.z, false, false)
            slot.marker.beginTransfer()
        }
        return fare
    }
    /// The heat is gone (Robbery.swift): draw the robber's drop-off and put its ring on the map. A free
    /// corner HIDEOUT_MIN to HIDEOUT_MAX blocks from the taxi, off the bank's block, one of the three
    /// furthest from the nearest cop in `away`; a board too full for that widens the band.
    @discardableResult
    func reveal(_ fare: Fare?, _ taxiCar: Car, _ away: [XZ] = []) -> Spot? {
        guard let fare, fare.hot else { return nil }
        let free = freeCorner(taxiCar, fare.pickup)
        let from = Spot(i: taxiCar.i, j: taxiCar.j)
        var options: [(spot: Spot, d: Int, room: Double)] = []
        for i in 0...GRID_I {
            for j in 0...GRID_J where free(i, j) {
                let at = Spot(i: i, j: j)
                let x = nodeX(i, j), z = nodeZ(i, j)
                options.append((at, blockDistance(at, from), away.map { hypot($0.x - x, $0.z - z) }.min() ?? 0))
            }
        }
        var pool = options.filter { $0.d >= HIDEOUT_MIN && $0.d <= HIDEOUT_MAX }
        if pool.isEmpty { pool = options.filter { $0.d >= 1 } }
        // A stable sort, as the web's is.
        pool = pool.enumerated().sorted {
            $0.element.room != $1.element.room ? $0.element.room > $1.element.room : $0.offset < $1.offset
        }.map { $0.element }
        let dropoff = pool.isEmpty ? pickIntersection(taxiCar, nil, nil, fare.pickup) : pool[rng.int(0, min(3, pool.count) - 1)].spot
        fare.hot = false
        fare.heat = 0
        fare.dropoff = dropoff
        fare.target = dropoff
        fare.blocks = blockDistance(fare.pickup, dropoff)
        let destination = fare.slot.destination
        place(destination, dropoff.i, dropoff.j)
        destination.ring!.setWaypoint(false)
        destination.ring!.appear()
        return dropoff
    }
    /// Spotted on the way to it: the drop-off comes off the map, and the robber is hot again until
    /// `reveal` draws a fresh corner. `heat` stays where the sighting put it.
    func rescind(_ fare: Fare?) -> Bool {
        guard let fare, fare.robber, !fare.hot, state.fares.contains(where: { $0 === fare }) else { return false }
        fare.hot = true
        fare.slot.destination.groupVisible = false
        return true
    }
    /// The bank job's robber is in: the figure and the crystal are handed back.
    func boardScripted(_ fare: Fare?, _ x: Double, _ z: Double) {
        guard let fare, fare.scripted else { return }
        fare.scripted = false
        fare.boarding = nil
        fare.slot.passenger.groupVisible = false
        if fare.clockless { return }
        fare.slot.marker.showAt(URGENCY_SEGMENTS, x, z, false, false)
        fare.slot.marker.beginTransfer()
    }
    private func urgencyOf(_ fare: Fare) -> Double { max(0, min(1, fare.timeLeft / fare.limit)) }
    /// A special rider's fixed hue wherever their colour is read: the route band, the off-screen
    /// arrow, the drop-off's disc.
    /// What stands over them: a special rider's glyph, one head for anybody else in a timed shift, and
    /// nil for the pie (or the VIP's question mark, or the bank's "!").
    private func pinOf(_ fare: Fare) -> SpecialMark? {
        if let mark = markOf(fare) { return mark }
        return headsWorn && !fare.vip && !fare.quest ? PLAIN_MARK : nil
    }
    /// An ordinary rider wears a head and not the pie, so whoever is in a robo-taxi does too.
    var headsWorn: Bool { PLAIN_HEADS && o.race() && o.waves()?.timed == true }
    /// Aboard in a timed shift there is no clock to wear, so the line, the disc it runs to and the arrow keep the
    /// colour of the head or glyph the rider had on the kerb, or one yellow, as the Drop-off path row has it. nil
    /// leaves the fare to its clock.
    private func tripHue(_ fare: Fare) -> String? {
        if DropPath.look == "band" || fare.stage != "riding" || o.waves()?.timed != true || fare.quest || fare.santa { return nil }
        return DropPath.look == "yellow" ? UrgencyPalette.dropLine : pinOf(fare)?.colour
    }
    func colorOf(_ fare: Fare) -> String { tripHue(fare) ?? markOf(fare)?.colour ?? fareColor(urgencyLevel(urgencyOf(fare)), fare.vip) }
    private func paintDropoff(_ fare: Fare, _ level: Int) {
        if fare.ringLevel == level { return }
        fare.ringLevel = level
        fare.slot.destination.ring!.setColor(tripHue(fare) ?? markOf(fare)?.colour ?? fareColor(level, fare.vip))
    }
    /// Settings changed how the path is drawn: the disc at the end of a ride takes its new colour at once.
    func repaintDropoffs() {
        for fare in state.fares where fare.stage == "riding" {
            guard let level = fare.ringLevel else { continue }
            fare.ringLevel = nil
            paintDropoff(fare, level)
        }
    }
    private func beginRide(_ fare: Fare) {
        fare.boardingFrom = kerbFor(fare)
        fare.stand = nil
        fare.boarding = 0
        fare.popAt = nil
        fare.popPending = false
        fare.slot.passenger.postScale = 1
        fare.slot.passenger.standing?.highlight(0)
        fare.stage = "riding"
        fare.target = fare.dropoff!
        fare.directed = false
        fare.ridingFor = 0
        fare.beat = drawBeat()
        fare.beatSpent = false
        fare.ringLevel = nil
        // A thrill seeker keeps it to themselves until the move lands: no ring, no arrow, no
        // arrival. `nameDropoff` puts it down when they name it.
        if fare.thrill != nil {
            fare.veiled = true
            fare.thrillLeft = THRILL_PATIENCE
        } else { showDropoff(fare) }
        fare.slot.marker.beginTransfer()
        // Into the ejector seat or off the kerb by the rider magnet, and the door stays shut. A group
        // still walks on: either part holds one.
        let takes = ([o.ejector, o.magnet] as [RiderHold?]).compactMap { $0 }.first { $0.on() }
        if let takes, !fare.scripted, fare.party == 1, let standing = fare.slot.passenger.standing {
            fare.held = takes
            fare.boarding = nil
            let pin = fare.slot.passenger
            takes.grab(standing, homeOf(fare.slot), show: { [weak pin] in pin?.groupVisible = $0 })
        }
    }
    /// The drop-off's disc down for the fare aboard.
    private func showDropoff(_ fare: Fare) {
        paintDropoff(fare, urgencyLevel(urgencyOf(fare)))
        place(fare.slot.destination, fare.dropoff!.i, fare.dropoff!.j)
        fare.slot.destination.ring!.setWaypoint(false)
        fare.slot.destination.ring!.appear()
    }
    /// A thrill seeker names their drop-off: the move `landed` (the tip goes on the fare), or they
    /// gave up waiting for it. Raised as an event on the next update.
    private func nameDropoff(_ fare: Fare, landed: Bool) {
        if !fare.veiled { return }
        fare.veiled = false
        if landed {
            fare.tip = jsRound(fare.value * THRILL_TIP)
            fare.value += fare.tip
        }
        showDropoff(fare)
        pendingEvents.append(FareEvent(type: landed ? "thrill-landed" : "thrill-gave-up", fare: fare))
    }
    /// Tip the rider aboard `share` of their fare (a celebrity who lost the photographers), paid at
    /// the drop-off with the rest. Answers the tip, 0 with nobody aboard.
    @discardableResult
    func tipAboard(_ share: Double) -> Double {
        guard let fare = carrying() else { return 0 }
        let tip = jsRound(fare.value * share)
        fare.tip += tip
        fare.value += tip
        return tip
    }
    /// A combo move landed, or something broke (key "smash"): a thrill seeker aboard who asked for it
    /// names their drop-off once it has landed `need` times, and counts down until then.
    @discardableResult
    func moveLanded(_ key: String) -> Bool {
        guard let fare = carrying(), fare.veiled, let move = fare.thrill, move.accepts.contains(key) else { return false }
        fare.thrillDone += 1
        // Several in one frame (a line through the café tables) are one count, the last.
        pendingEvents.removeAll { $0.type == "thrill-step" }
        if fare.thrillDone >= move.need { nameDropoff(fare, landed: true) }
        else { pendingEvents.append(FareEvent(type: "thrill-step", fare: fare)) }
        return true
    }
    /// The world point a slot's figure is posed about: its kerb corner, at pavement height.
    private func homeOf(_ slot: FareSlot) -> SIMD3<Double> { slot.passenger.groupPosition + slot.passenger.postPosition }

    // --- the robo-taxis' side of the board (Game/RoboTaxis.swift, Arcade from shift 4).
    /// `groups` lets in a group fare, which only the Prism has the seats for.
    func stealable(groups: Bool = false) -> [Fare] {
        if state.gameOver || concealed() || state.delivered < 1 { return [] }
        return state.fares.filter {
            $0.stage == "waiting" && !$0.vip && !$0.bank && !$0.robber && !$0.quest && !$0.santa && $0.stand == nil && !$0.scripted
                && ($0.special == nil || (groups && $0.special == .group))
        }
    }
    func steal(_ fare: Fare, _ car: Car) -> FareRide? {
        guard let at = state.fares.firstIndex(where: { $0 === fare }), fare.stage == "waiting" else { return nil }
        state.fares.remove(at: at)
        let slot = fare.slot
        let kerb = kerbFor(fare)
        slot.marker.hide()
        slot.destination.groupVisible = false
        slot.passenger.postScale = 1
        slot.passenger.standing?.highlight(0)
        slot.passenger.standing?.rest()
        let dx = car.x - kerb.x
        let dz = car.z - kerb.z
        let h = hypot(dx, dz)
        let len = h == 0 ? 1 : h
        let run = max(0, len - 1.3) / len
        let hop = max(0, len - 0.4) / len
        let ride = FareRide(fare: fare, dropoff: fare.dropoff!)
        let e = FareExit(slot: slot)
        e.stolen = (dx * run, dz * run, dx * hop, dz * hop)
        e.ride = ride
        exits.append(e)
        pendingEvents.append(FareEvent(type: "stolen", fare: fare))
        return ride
    }
    @discardableResult
    func robotDropoff(_ ride: FareRide, _ car: Car) -> Bool {
        guard let at = exits.firstIndex(where: { $0.ride === ride }) else { return false }
        let slot = exits[at].slot
        exits.remove(at: at)
        _ = beginExit(slot, ride.dropoff, car, own: false)
        return true
    }
    /// The robo-taxi carrying (or boarding) this ride was rammed: the rider pops out and lands on the
    /// pavement ahead of the taxi, back on the board as an ordinary waiting fare with the same trip.
    /// Off the board for the hop, on it once they land. nil if there was nowhere free to put them.
    @discardableResult
    func robotSpill(_ ride: FareRide, _ car: Car, _ yaw: Double) -> Fare? {
        guard let at = exits.firstIndex(where: { $0.ride === ride }), !state.gameOver, let dropoff = ride.fare.dropoff else { return nil }
        let fare = ride.fare
        // With no road ahead (the edge of the map), the nearest free corner, the one the taxi is at too (nil).
        let landing = landingAhead(car, yaw, dropoff)
        let free = freeCorner(nil, dropoff)
        var spot: Spot? = landing?.spot
        var best = Double.infinity
        for i in 0...GRID_I where landing == nil {
            for j in 0...GRID_J {
                if !free(i, j) || (i == dropoff.i && j == dropoff.j) { continue }
                let kerb = cornerFor(i, j)
                let d = hypot(kerb.x - car.x, kerb.z - car.z)
                if d < best { best = d; spot = Spot(i: i, j: j) }
            }
        }
        guard let spot else { return nil }
        let slot = exits[at].slot
        exits.remove(at: at)
        fare.stage = "waiting"
        fare.target = spot
        fare.pickup = spot
        fare.stand = landing?.stand
        fare.directed = false
        fare.spilled = true
        fare.timeLeft = fare.limit
        fare.blocks = blockDistance(spot, dropoff)
        if let stand = fare.stand { placeAtStand(slot.passenger, stand) } else { place(slot.passenger, spot.i, spot.j) }
        slot.passenger.standing?.rest()
        slot.passenger.groupVisible = true
        let kerb = kerbFor(fare)
        let dx = car.x - kerb.x, dz = car.z - kerb.z
        // A group comes out together, each to their own spot on this kerb.
        if fare.party > 1 {
            let s = cornerSigns(spot.i, spot.j)
            slot.party.show(fare.party - 1, landing?.sx ?? s.sx, landing?.sz ?? s.sz)
        }
        // The somersault and the run (Game/SpillRun.swift). Posed now, so they do not stand on the kerb for a frame.
        let e = FareExit(slot: slot)
        e.spill = fare
        e.run = (dx, dz)
        e.spillSeconds = max(spillRunSeconds(dx, dz), fare.party > 1 ? slot.party.spillSeconds(dx, dz) : 0)
        exits.append(e)
        if let standing = slot.passenger.standing { poseSpill(standing, 0, dx, dz) }
        if fare.party > 1 { slot.party.spill(0, dx, dz) }
        return fare
    }
    /// fares.js `landingAhead`: the pavement a rider thrown from `car` the way `yaw` points comes down on, the junction
    /// their lane runs into, and the signs the way their friends step off. Nil with none in sight, off the bridges and
    /// clear of everybody else.
    private func landingAhead(_ car: Car, _ yaw: Double, _ dropoff: Spot) -> (stand: XZ, spot: Spot, sx: Double, sz: Double)? {
        guard let net = cityNet else { return nil }
        let banks = riverBanks()
        var others = [cornerFor(dropoff.i, dropoff.j)] + o.reserved().map { cornerFor($0.i, $0.j) }
        for f in state.fares { others.append(f.stage == "waiting" ? kerbFor(f) : cornerFor(f.target.i, f.target.j)) }
        for e in exits { if let f = e.spill { others.append(kerbFor(f)) } }
        var found: (stand: XZ, spot: Spot, sx: Double, sz: Double)? = nil
        var best = Double.infinity
        func inLane(_ at: XZ) -> Bool {
            for lane in net.lanes where !lane.degenerate {
                var s = 0.0
                while s <= lane.length {
                    let p = lane.path.at(s)
                    if hypot(p.x - at.x, p.z - at.z) < SPILL_CLEAR { return true }
                    s += SPILL_STEP
                }
            }
            return false
        }
        for lane in net.lanes where !lane.degenerate {
            var s = 1.0
            while s < lane.length {
                defer { s += SPILL_STEP }
                let p = lane.path.at(s), t = lane.path.tangentAt(s)
                // Right of the way the lane runs: the near kerb.
                let nx = -t.z, nz = t.x
                let stand = XZ(x: p.x + nx * SPILL_KERB, z: p.z + nz * SPILL_KERB)
                let x = stand.x - car.x, z = stand.z - car.z
                let on = x * cos(yaw) - z * sin(yaw)
                let off = abs(x * sin(yaw) + z * cos(yaw))
                if on < SPILL_NEAR || on > SPILL_FAR || off > SPILL_OFF { continue }
                let cost = abs(on - SPILL_ON) + SPILL_SIDE * off
                if cost >= best { continue }
                if let banks, stand.z > banks.z0 - 1, stand.z < banks.z1 + 1 { continue }
                if others.contains(where: { hypot($0.x - stand.x, $0.z - stand.z) < SPILL_APART }) { continue }
                // The river banks' rounded corners and the lay-by are road outside every lane.
                if LayBy.contains(stand.x, stand.z) || [-2.0, 0, 2].contains(where: { Sandbar.onCutCorner(stand.x + t.x * $0, stand.z + t.z * $0) }) { continue }
                if !pointSeen(stand) || pointOnTapSite(stand) || inLane(stand) { continue }
                let to = net.nodeById[lane.to]!
                let onto = abs(t.x) > abs(t.z) ? (t.x > 0 ? 0 : 2) : (t.z > 0 ? 1 : 3)
                if net.laneByGrid(onto, to.gi, to.gj) !== lane { continue }
                best = cost
                found = (stand, Spot(i: to.gi, j: to.gj, onto: onto), nx < 0 ? -1 : 1, nz < 0 ? -1 : 1)
            }
        }
        return found
    }
    /// The spilled rider has landed: on the board, marker up, waiting.
    private func landSpill(_ e: FareExit, _ fare: Fare) {
        e.slot.passenger.standing?.rest()
        e.slot.party.rest()
        if state.gameOver { e.slot.passenger.groupVisible = false; e.slot.party.hide(); return }
        state.fares.append(fare)
        let kerb = kerbFor(fare)
        e.slot.marker.showAt(URGENCY_SEGMENTS, kerb.x, kerb.z, fare.vip, carrying() != nil, fare.quest, pinOf(fare))
        pendingEvents.append(FareEvent(type: "spilled", fare: fare))
    }
    func robotLose(_ ride: FareRide) {
        guard let at = exits.firstIndex(where: { $0.ride === ride }) else { return }
        let slot = exits[at].slot
        slot.passenger.groupVisible = false
        slot.party.hide()
        slot.passenger.standing?.rest()
        exits.remove(at: at)
    }

    private func clear(_ fare: Fare) {
        fare.held?.letGo(fare.slot.passenger.standing)
        fare.slot.passenger.groupVisible = false
        fare.slot.party.hide()
        fare.slot.destination.groupVisible = false
        fare.slot.marker.hide()
        if let at = state.fares.firstIndex(where: { $0 === fare }) { state.fares.remove(at: at) }
    }
    /// The rider gets out at the drop-off and walks to the kerb; a robber (`hold`) stays there. `own` is
    /// false for one leaving a robo-taxi, which has none of the taxi's parts.
    private func beginExit(_ slot: FareSlot, _ target2: Spot, _ taxiCar: Car, hold: Bool = false, own: Bool = true) -> FareFigure? {
        place(slot.passenger, target2.i, target2.j)
        // Switched off, they drop off the back and walk from where they land.
        // With the ejector seat they go up instead. Not a group, whose friends the parts don't carry,
        // nor a rider getting out of a robo-taxi.
        var drop: RiderDrop? = own ? o.magnet?.release(slot.passenger.standing, homeOf(slot)) : nil
        if own, slot.party.count == 0, !hold, let ejector = o.ejector, ejector.on(), let standing = slot.passenger.standing {
            let centre = intersectionCentre(target2.i, target2.j)
            let corner = cornerFor(target2.i, target2.j)
            let inward = XZ(x: jsSign(corner.x - centre.x), z: jsSign(corner.z - centre.z))
            drop = ejector.launch(standing, homeOf(slot), inward)
        } else {
            o.ejector?.letGo(slot.passenger.standing)
        }
        if drop == nil { slot.passenger.standing?.rest() }
        slot.passenger.standing?.stowLuggage(0)   // a trip shorter than STOW_SECONDS
        // A group's friends get out with the leader and run to their own spots on this kerb.
        if slot.party.count > 0 {
            let s = cornerSigns(target2.i, target2.j)
            slot.party.show(slot.party.count, s.sx, s.sz)
        }
        slot.passenger.groupVisible = true
        slot.destination.groupVisible = false
        slot.marker.hide()
        let kerb = cornerFor(target2.i, target2.j)
        let entry = FareExit(slot: slot)
        // Captured now: the taxi is about to drive off, and the rider lands where the drop-off happened.
        entry.run = (taxiCar.x - kerb.x, taxiCar.z - kerb.z)
        entry.hold = hold ? (false, false, false, 0) : nil
        entry.drop = drop
        exits.append(entry)
        if !hold { return nil }
        return FareFigure(standing: slot.passenger.standing, x: kerb.x, z: kerb.z, entry: entry)
    }
    /// A rider who gave up storms off swearing: out of the cab toward the kerb, or along the kerb.
    private func beginBail(_ fare: Fare, _ taxiCar: Car, keepDestination: Bool = false) {
        let slot = fare.slot
        fare.held?.letGo(slot.passenger.standing)
        let run: (dx: Double, dz: Double)
        if fare.stage == "riding" {
            slot.passenger.groupPosition = SIMD3(taxiCar.x, 0.12, taxiCar.z)
            slot.passenger.postPosition = SIMD3(0, 0, 0)
            slot.passenger.postScale = 1
            slot.passenger.groupVisible = true
            let kerb = cornerFor(taxiCar.i, taxiCar.j)
            let dx = kerb.x - taxiCar.x
            let dz = kerb.z - taxiCar.z
            let h = hypot(dx, dz)
            let len = h == 0 ? 1 : h
            let reach = min(BAIL_RUN, len)
            run = (dx / len * reach, dz / len * reach)
        } else {
            let centre = intersectionCentre(fare.pickup.i, fare.pickup.j)
            let corner = cornerFor(fare.pickup.i, fare.pickup.j)
            if fare.bank, fare.stand != nil, let stop = bankStop { run = (stop.away.x * BAIL_RUN, stop.away.z * BAIL_RUN) }
            else {
                let sgn = { (v: Double) -> Double in v > 0 ? 1 : v < 0 ? -1 : v }
                run = (fare.pickup.i + fare.pickup.j) % 2 == 0
                    ? (sgn(corner.x - centre.x) * BAIL_RUN, 0)
                    : (0, sgn(corner.z - centre.z) * BAIL_RUN)
            }
        }
        slot.passenger.standing?.rest()
        if !keepDestination { slot.destination.groupVisible = false }
        slot.marker.hide()
        slot.curse.show()
        let e = FareExit(slot: slot)
        e.bail = true
        e.run = run
        exits.append(e)
    }
    private func updateExits(_ dt: Double) {
        var i = exits.count - 1
        while i >= 0 {
            defer { i -= 1 }
            let e = exits[i]
            e.elapsed += dt
            let t = min(1, e.elapsed / (e.bail ? BAIL_SECONDS : e.stolen != nil ? BOARD_SECONDS : EXIT_SECONDS))
            let standing = e.slot.passenger.standing
            if e.ride?.aboard == true { continue }
            if let d = e.drop {
                if !d.step(dt) { continue }
                e.slot.passenger.groupVisible = false
                standing?.rest()
                exits.remove(at: i)
                continue
            }
            if let fare = e.spill {
                if let standing { poseSpill(standing, e.elapsed, e.run.dx, e.run.dz) }
                if fare.party > 1 { e.slot.party.spill(e.elapsed, e.run.dx, e.run.dz) }
                if e.elapsed >= e.spillSeconds {
                    exits.remove(at: i)
                    landSpill(e, fare)
                }
                continue
            }
            if let s = e.stolen {
                standing?.stowLuggage(1 - e.elapsed / STOW_SECONDS)
                standing?.board(t, s.rx, s.rz, s.ix, s.iz)
                if e.slot.party.count > 0 { e.slot.party.board(t, s.rx, s.rz, s.ix, s.iz) }
                if t >= 1, let ride = e.ride {
                    e.slot.passenger.groupVisible = false
                    standing?.rest()
                    ride.aboard = true
                    continue
                }
            } else if e.bail {
                standing?.bail(t, e.run.dx, e.run.dz)
                if let at = standing?.position { e.slot.curse.position = SIMD3(at.x, CURSE_LIFT, at.z) }
                e.slot.curse.update(t)
            } else if e.hold != nil && !e.hold!.fade {
                let at = min(t, EXIT_HOLD_AT)
                if !e.hold!.settled { standing?.exit(at, e.run.dx, e.run.dz) }
                if t >= EXIT_HOLD_AT { e.hold!.settled = true }
                e.hold!.since += dt
                if e.hold!.since > EXIT_HOLD_MAX { e.hold!.done = true }
                if !e.hold!.done { continue }
            } else {
                standing?.exit(t, e.run.dx, e.run.dz)
                if e.slot.party.count > 0 { e.slot.party.exit(t, e.run.dx, e.run.dz) }
            }
            if t >= 1 || e.hold?.done == true {
                e.slot.passenger.groupVisible = false
                e.slot.party.hide()
                e.slot.curse.hide()
                standing?.rest()
                exits.remove(at: i)
            }
        }
    }
    private func distanceToTarget(_ fare: Fare, _ taxiCar: Car) -> Double {
        // Someone thrown out of a robo-taxi is where they landed, not at the junction.
        let c = (fare.bank ? nil : fare.stand) ?? intersectionCentre(fare.target.i, fare.target.j)
        return hypot(taxiCar.x - c.x, taxiCar.z - c.z)
    }
    /// Bookings a robo-taxi has: climbing in, aboard, or just knocked out of one and not on the kerb yet.
    private func withRobots() -> Int { exits.reduce(0) { $0 + ($1.ride != nil || $1.spill != nil ? 1 : 0) } }
    /// This refill is a robo-taxi's own rider (the web's 'hail').
    private var hailing = false
    private func shouldRefill(_ taxiCar: Car) -> Bool {
        hailing = false
        if state.closing { return false }
        if concealed() { return false }
        // Not before the first drop-off, which is a new player's lesson, unless the shift is already on.
        if o.race() && (state.delivered >= 1 || o.waves()?.begun() == true) {
            if let wave = o.waves() {
                if wave.holding(state.elapsed) { return false }
                // A shift with robo-taxis rations the street: a robo-taxi with nobody to go for gets a rider of
                // its own (`hailing`), and one for the taxi turns up only now and then.
                if let hailer = o.hailer, let street = wave.street() {
                    // One thrown out of a robo-taxi is over and above the street's: only the taxi can take them.
                    let waiting = waitingAll().filter { !$0.spilled }.count
                    if waiting >= wave.kerb() { return false }
                    if state.delivered >= 1 && hailer() != nil { hailing = true; return true }
                    if state.fares.count + withRobots() == 0 { return true }
                    return waiting < street.kerb && state.elapsed - state.lastStreetAt >= street.gap
                }
                if state.fares.isEmpty { return true }
                if waitingAll().count >= wave.kerb() { return false }
                return state.elapsed - state.lastSpawnAt >= wave.gap(o.taxiHealth())
            }
            if waitingAll().count >= RACE_WAITING { return false }
            return state.elapsed - state.lastSpawnAt >= RACE_GAP
        }
        if state.elapsed < state.refillHold { return false }
        let count = state.fares.count - (leavingSoon(taxiCar) ? 1 : 0)
        if count == 0 { return true }
        if count >= min(MAX_FARES, Difficulty.maxFares(Double(state.delivered))) { return false }
        return state.elapsed - state.lastSpawnAt >= Difficulty.spawnGap(Double(state.delivered))
    }
    private func drawBeat() -> FareBeat {
        let roll = o.beatRng.next()
        var kind = roll < BEAT_WEIGHTS.early ? "early" : roll < BEAT_WEIGHTS.early + BEAT_WEIGHTS.on ? "on" : "late"
        if kind == "early" && state.delivered < 1 { kind = "on" }
        let (lo, hi) = kind == "early" ? BEAT_EARLY_ETA : BEAT_LATE_HOLD
        return FareBeat(kind: kind, secs: kind == "on" ? 0 : o.beatRng.range(lo, hi))
    }
    /// An `early` beat: the next rider appears a second or two before the drop-off lands.
    private func leavingSoon(_ taxiCar: Car) -> Bool {
        guard let riding = carrying(), !riding.beatSpent, riding.beat?.kind == "early" else { return false }
        if riding.hot || !(riding.checkpoints ?? []).isEmpty { return false }
        if taxiCar.i != riding.target.i || taxiCar.j != riding.target.j { return false }
        let speed = max(BEAT_ETA_MIN_SPEED, abs(taxiCar.v))
        return (distanceToTarget(riding, taxiCar) - ARRIVE_RADIUS) / speed <= riding.beat!.secs
    }
    /// Where the next rider should appear near: the drop-off the taxi is headed for, once the ride
    /// is settled and close; else the taxi.
    private func spawnBias(_ taxiCar: Car) -> Spot {
        if let riding = state.fares.first(where: { $0.stage == "riding" }),
           riding.ridingFor >= SECOND_FARE_DELAY, distanceToTarget(riding, taxiCar) <= SECOND_FARE_RANGE, riding.timeLeft > SECOND_FARE_MIN_CLOCK {
            return riding.target
        }
        return Spot(i: taxiCar.i, j: taxiCar.j)
    }

    /// One step of the fare loop. Returns the frame's events, in order.
    func update(_ dt: Double, _ taxiCar: Car) -> [FareEvent] {
        if state.gameOver {
            updateExits(dt)
            return []
        }
        var events: [FareEvent] = []
        func emit(_ type: String, _ fare: Fare?) { events.append(FareEvent(type: type, fare: fare)) }
        while !pendingEvents.isEmpty { events.append(pendingEvents.removeFirst()) }
        let live = state.fares
        let occupied = carrying() != nil
        let hush = concealed()
        for slot in slots {
            slot.rootVisible = !(hush && state.fares.contains { $0.slot === slot && $0.stage == "waiting" })
        }
        if shouldRefill(taxiCar) {
            let early = leavingSoon(taxiCar)
            // A robo-taxi's own rider is an ordinary one: the special ones are the street's, which it may not take.
            let robot = hailing ? o.hailer?() : nil
            let near = robot ?? spawnBias(taxiCar)
            let bank = robot == nil && wantsBank(taxiCar, near)
            let vip = robot == nil && !bank && wantsVip()
            let santa = robot == nil && !bank && !vip && wantsSanta()
            if let spawned = spawnFare(taxiCar, near, vip, bank, santa, hailed: robot != nil) {
                state.lastSpawnAt = state.elapsed
                if robot == nil { state.lastStreetAt = state.elapsed }
                if early { carrying()!.beatSpent = true }
                if spawned.vip { lastVipAt = state.elapsed }
                emit("spawned", spawned)
            }
        } else if o.breakBank() && !concealed() {
            // Off duty the kerb is shut (`shouldRefill`), and the bank rider is the one who still turns up.
            let near = spawnBias(taxiCar)
            if wantsBank(taxiCar, near), let spawned = spawnFare(taxiCar, near, false, true) {
                spawned.offDuty = true
                emit("spawned", spawned)
            }
        }
        state.elapsed += dt
        if o.race(), let shifts = o.waves(), shifts.timed {
            if state.paused || o.errand() { shifts.holdBreak(dt, state.elapsed) }
            // Nobody came for the bank rider: they go as the next shift starts, at no cost.
            else if !shifts.holding(state.elapsed) { for fare in live where fare.offDuty && fare.stage == "waiting" { clear(fare) } }
        }
        for fare in live {
            let passenger = fare.slot.passenger, marker = fare.slot.marker
            if fare.stage == "waiting", let standing = passenger.standing {
                // Hailing, unless the disco ball is going by.
                let kerb = kerbFor(fare)
                if let dancingAt = o.dancingAt, dancingAt(kerb.x, kerb.z) {
                    standing.dance(state.elapsed + Double(fare.slot.index) * 0.13)
                    passenger.dancing = true
                } else {
                    // `wave` sets the arms and leaves the chest and shins where the last dance step had them.
                    if passenger.dancing { standing.rest() }
                    passenger.dancing = false
                    // Out of step with one another, and out of patience as the clock runs down. Everybody hops
                    // every few seconds, and a board of riders hopping on the same frame is a chorus line.
                    let left = fare.timeLeft / fare.limit
                    standing.wave(state.elapsed + Double(fare.slot.index) * WAVE_STAGGER, fare.vip ? 0 : 1 - left / TEMPER_FROM)
                }
                if fare.popPending {
                    fare.popAt = state.elapsed
                    fare.popPending = false
                }
                var pop = 0.0
                var glow = 0.0
                if let at = fare.popAt {
                    let since = state.elapsed - at
                    if since >= POP_TIME { fare.popAt = nil }
                    else {
                        pop = popEnvelope(since)
                        glow = popHighlight(since)
                    }
                }
                passenger.postScale = 1 + pop * POP_SCALE_RIDER
                standing.highlight(glow)
                if fare.party > 1 {
                    fare.slot.party.wave(state.elapsed)
                    fare.slot.party.highlight(glow)
                }
            }
            if fare.stage == "riding" {
                fare.slot.destination.ring!.update(state.elapsed)
                fare.ridingFor += dt
                passenger.standing?.stowLuggage(1 - fare.ridingFor / STOW_SECONDS)
                // Out of patience, a thrill seeker names it anyway, untipped. Held with the clocks.
                if fare.veiled && !state.paused {
                    fare.thrillLeft -= dt
                    if fare.thrillLeft <= 0 { nameDropoff(fare, landed: false) }
                }
                if fare.boarding != nil, !fare.scripted, let standing = passenger.standing {
                    // Not while the taxi is in the air (fares.js): they set off from the kerb when it lands.
                    if taxiCar.hopFrom == nil { fare.boarding! += dt }
                    let t = min(1, fare.boarding! / BOARD_SECONDS)
                    let kerb = fare.boardingFrom!
                    // Latched once, so the figure and the door it climbs through agree (TaxiDoor.swift).
                    if fare.boardingSide == nil { fare.boardingSide = taxiSideToward(taxiCar, kerb.x, kerb.z) }
                    let doorRun = taxiDoorPoint(taxiCar, fare.boardingSide!, DOOR_STANDOFF)
                    let doorIn = taxiDoorPoint(taxiCar, fare.boardingSide!, -DOOR_REACH)
                    standing.board(t, doorRun.x - kerb.x, doorRun.z - kerb.z, doorIn.x - kerb.x, doorIn.z - kerb.z)
                    if fare.party > 1 {
                        fare.slot.party.board(t, doorRun.x - kerb.x, doorRun.z - kerb.z, doorIn.x - kerb.x, doorIn.z - kerb.z)
                    }
                    if t >= 1 {
                        passenger.groupVisible = false
                        fare.boarding = nil
                    }
                }
            }
            let held2 = fare.stage == "waiting" && o.clockHeld(fare) || o.race() && !fare.robber && (o.waves()?.clocksHeld(state.elapsed) ?? false)
            if !state.paused && !fare.clockless && !(hush && fare.stage == "waiting") && !held2 { fare.timeLeft -= dt }
            let left = urgencyOf(fare)
            let level = urgencyLevel(left)
            marker.setUrgency(level)
            marker.setFill(left)
            if fare.stage == "riding" { paintDropoff(fare, level) }
            marker.setBackgrounded(occupied && fare.stage == "waiting")
            if fare.stage == "waiting" {
                marker.update(state.elapsed, nil, fare.timeLeft)
            } else {
                marker.update(state.elapsed, XZ(x: taxiCar.x, z: taxiCar.z), fare.timeLeft)
            }
            if fare.timeLeft <= 0 {
                let drop = { if let missed = self.state.fares.firstIndex(where: { $0 === fare }) { self.state.fares.remove(at: missed) } }
                if fare.robber {
                    drop()
                    beginBail(fare, taxiCar)
                    emit("robber-missed", fare)
                    continue
                }
                if fare.vip || (fare.quest || fare.santa) && fare.stage == "waiting" {
                    drop()
                    beginBail(fare, taxiCar)
                    emit("vip-missed", fare)
                    continue
                }
                // The continuous rider race (`?arcade=classic`): an untapped rider just walks.
                if o.race() && o.waves() == nil && fare.stage == "waiting" && !fare.directed {
                    drop()
                    beginBail(fare, taxiCar)
                    emit("walked", fare)
                    continue
                }
                if o.race() { o.waves()?.struck() }
                if state.strikes + 1 < MAX_STRIKES {
                    state.strikes += 1
                    drop()
                    beginBail(fare, taxiCar)
                    emit("missed", fare)
                    continue
                }
                state.strikes += 1
                state.gameOver = true
                if o.rating {
                    state.failTitle = "Fired!"
                    state.failReason = "Your rating fell to \(String(format: "%.1f", ratingFor(state.strikes))) stars."
                } else {
                    state.failReason = "Three riders gave up on you."
                }
                state.failSpot = fare.stage == "riding" ? XZ(x: taxiCar.x, z: taxiCar.z) : kerbFor(fare)
                for other in state.fares where other !== fare { clear(other) }
                drop()
                for e in exits {
                    e.slot.passenger.groupVisible = false
                    e.slot.passenger.standing?.rest()
                }
                exits.removeAll()
                beginBail(fare, taxiCar, keepDestination: true)
                emit("failed", fare)
                return events
            }
            if !fare.directed && !(steered && (fare.stage == "riding" || carrying() == nil)) { continue }
            // Nowhere to arrive at yet: a robber still hot (`reveal`), a thrill seeker who has not named it.
            if fare.hot || fare.veiled { continue }
            if fare.stage == "waiting" && fare.bank && fare.stand != nil && bankStop?.tight == true {
                if !atBankSteps(taxiCar) { continue }
            } else if distanceToTarget(fare, taxiCar) >= ARRIVE_RADIUS {
                let pulled = fare.stage == "waiting" && o.magnet?.reaches(taxiCar, kerbFor(fare)) == true
                let fired = fare.stage == "riding" && !fare.robber && (fare.checkpoints ?? []).isEmpty
                    && o.ejector?.on() == true && distanceToTarget(fare, taxiCar) < EJECT_REACH
                if !pulled && !fired { continue }
            }
            if fare.stage == "waiting" {
                if fare.robberRoll, let stop = bankStop, stop.swapReady(fare) {
                    clear(fare)
                    lastBankAt = state.elapsed
                    state.bankRides = 0
                    emit("swapped", fare)
                    continue
                }
                if fare.bank && o.risingOdds { state.bankRides += 1 }
                beginRide(fare)
                emit("pickup", fare)
            } else if !(fare.checkpoints ?? []).isEmpty {
                fare.checkpoints!.removeFirst()
                fare.target = fare.checkpoints!.first ?? fare.dropoff!
                place(fare.slot.destination, fare.target.i, fare.target.j)
                fare.slot.destination.ring!.setWaypoint(!fare.checkpoints!.isEmpty)
                fare.slot.destination.ring!.appear()
                emit("checkpoint", fare)
            } else {
                if let bonus = fare.bonusMax, bonus != 0 { fare.value += jsRound(bonus * urgencyOf(fare)) }
                let verdict = o.judgeRun(fare)
                fare.runs = verdict.runs
                fare.basePay = fare.value
                fare.value = jsRound(fare.value * verdict.mult)
                state.money += fare.value
                state.delivered += 1
                if let at = state.fares.firstIndex(where: { $0 === fare }) { state.fares.remove(at: at) }
                if fare.beat?.kind == "late" { state.refillHold = state.elapsed + fare.beat!.secs }
                fare.figure = beginExit(fare.slot, fare.target, taxiCar, hold: fare.robber)
                emit("delivered", fare)
                if let wave = o.race() ? o.waves() : nil, !(wave.timed && fare.robber) {
                    let next = wave.delivered(margin: fare.limit > 0 ? fare.timeLeft / fare.limit : 0, mult: verdict.mult, elapsed: state.elapsed,
                                              count: fare.party)   // a group counts once per rider
                    if let next { events.append(FareEvent(type: "wave", fare: nil, wave: next)) }
                }
            }
        }
        // Arcade's timed shift, after the fares so a drop-off on the buzzer's own frame counts.
        if o.race() && !state.gameOver && !state.paused, let shift = o.waves(), shift.timed, shift.tick(dt, state.elapsed) {
            let aboard = carrying()
            let outcome = shift.buzzer(elapsed: state.elapsed)
            // Whatever the outcome, the kerb empties: the shift ended on them, so nobody is struck. The
            // rider aboard goes too, unpaid and uncounted: the taxi comes out of the fade to black empty.
            for fare in state.fares where fare.stage == "waiting" { clear(fare) }
            // Just short of the quota with the drop-off in sight, their ring stays for the shot to be about.
            var feet: Int? = nil
            if let aboard, !aboard.veiled, !aboard.hot, outcome == .missed, nearMissOn {   // neither has a ring to be short of
                feet = feetShort(need: shift.quota(), got: shift.state.cleared, seats: aboard.party, gap: distanceToTarget(aboard, taxiCar) - ARRIVE_RADIUS)
            }
            // Off the board either way, with whatever still showed them: a figure caught climbing in, the
            // clock over the roof, which would hang in the air as the taxi rolls on from under it.
            if let aboard { clear(aboard) }
            if let feet, let aboard {
                state.nearMiss = NearMissResult(feet: feet, i: aboard.target.i, j: aboard.target.j, reach: ARRIVE_RADIUS)
                aboard.slot.destination.groupVisible = true
            }
            switch outcome {
            case .cleared: events.append(FareEvent(type: "wave", fare: aboard, wave: shift.state.wave))
            case .missed:
                let need = shift.quota()
                state.gameOver = true
                state.shiftMissed = (need, shift.state.cleared)
                state.failTitle = "Shift Missed!"
                state.failReason = "\(shift.state.cleared) of the \(need) \(need == 1 ? "rider" : "riders") shift \(shift.state.wave) needed." + (feet.map { " The last was \($0) ft away." } ?? "")
                emit("shift-over", nil)
            }
        }
        if state.shiftLeft != nil && !state.closing && !state.paused {
            state.shiftLeft = max(0, state.shiftLeft! - dt)
            if state.shiftLeft == 0 { closeShift(emit) }
        }
        if state.closing && !state.gameOver && carrying() == nil {
            state.gameOver = true
            if let target = state.target {
                let earned = state.money + state.invested
                state.cleared = earned >= target
                state.failTitle = state.cleared! ? "Day Cleared!" : "Came Up Short!"
                state.failReason = state.cleared!
                    ? "$\(jsNumber(earned)) against a $\(jsNumber(target)) target."
                    : "$\(jsNumber(earned)) of the $\(jsNumber(target)) you needed."
            } else {
                state.failTitle = "Shift Over!"
                state.failReason = "You drove \(state.delivered) \(state.delivered == 1 ? "rider" : "riders") this shift."
            }
            emit("shift-over", nil)
        }
        updateExits(dt)
        return events
    }
    /// The buzzer: nobody new appears, the kerb empties, and the shift ends when the seat is empty.
    private func closeShift(_ emit: (String, Fare?) -> Void) {
        state.closing = true
        for fare in state.fares where fare.stage == "waiting" { clear(fare) }
        emit("shift-buzzer", carrying())
    }
    /// The player has sent the taxi at this fare (a tap; `dispatchToDropoff` after a pickup).
    @discardableResult
    func markDirected(_ fare: Fare? = nil, pop: Bool = true) -> Bool {
        guard let fare = fare ?? focus(), state.fares.contains(where: { $0 === fare }) else { return false }
        if fare.stage == "waiting" && carrying() != nil { return false }
        for other in state.fares where other !== fare && other.directed { other.directed = false }
        fare.directed = true
        if pop && fare.stage == "waiting" {
            fare.popPending = true
            fare.slot.marker.pop()
        }
        return true
    }
    /// A tap on a kerbside rider while carrying: shake their crystal, swell the drop-off's disc.
    @discardableResult
    func refuse(_ fare: Fare?) -> Bool {
        guard let fare, state.fares.contains(where: { $0 === fare }), fare.stage == "waiting" else { return false }
        guard let riding = carrying() else { return false }
        fare.slot.marker.refuse()
        riding.slot.destination.ring!.pulse()
        return true
    }
    /// What a tap can land on: a waiting rider's pin, crystal and disc (none while concealed), a
    /// riding fare's drop-off pin. As slots and kinds, for Pick.swift.
    func pickables() -> [(slot: FareSlot, kind: String)] {
        let hush = concealed()
        return state.fares.flatMap { f -> [(slot: FareSlot, kind: String)] in
            f.stage == "waiting" ? (hush ? [] : [(f.slot, "passenger")]) : [(f.slot, "destination")]
        }
    }
    /// The run ends on a wreck (the default wording) or a bust.
    func crash(_ reason: String = "That's coming out of your paycheck.", _ title: String = "Wrecked!") {
        if state.gameOver { return }
        state.gameOver = true
        state.failTitle = title
        state.failReason = reason
        state.busted = title == "Busted!"
        for other in state.fares { clear(other) }
        for e in exits {
            e.slot.passenger.groupVisible = false
            e.slot.party.hide()
            e.slot.passenger.standing?.rest()
        }
        exits.removeAll()
        pendingEvents.removeAll()
    }
    func reset() {
        for slot in slots {
            slot.passenger.groupVisible = false
            slot.destination.groupVisible = false
            slot.passenger.postScale = 1
            slot.passenger.standing?.highlight(0)
            slot.passenger.standing?.rest()
            slot.marker.hide()
            slot.curse.hide()
        }
        exits.removeAll()
        pendingEvents.removeAll()
        state = freshState
        dropoffHint = nil
        lastVipAt = -Double.infinity
        lastBankAt = -Double.infinity
        santaSeen = false
        specials.reset()
        for slot in slots { slot.party.hide() }
        o.waves()?.reset()
    }
    /// `fareFor(object)`: the fare a picked slot belongs to.
    func fareFor(slot index: Int) -> Fare? { state.fares.first { $0.slot.index == index } }

    /// Freeze/unfreeze every fare's countdown (the tutorial talking, a repair visit).
    func setPaused(_ paused: Bool) { state.paused = paused }
    /// Re-plan the shift before the run starts (main.js `chooseMode`): seconds or nil for the endless run.
    func setShift(_ seconds: Double?, _ target2: Double? = nil) {
        state.shiftLeft = seconds
        state.target = seconds == nil ? nil : target2
    }
    /// Add to the run's cash without a fare behind it: the courier's payout, a race won.
    func credit(_ amount: Double) { state.money += amount }
    /// Take money back out (the burger run, gas, repairs, a race lost). Clamped at the till;
    /// returns what was actually taken.
    @discardableResult
    func charge(_ amount: Double) -> Double {
        let taken = min(amount, state.money)
        state.money -= taken
        return taken
    }
    /// `charge`, for the garage: what it takes still counts toward the target and the score.
    @discardableResult
    func invest(_ amount: Double) -> Double {
        let taken = charge(amount)
        state.invested += taken
        return taken
    }
    // demoBail (the ⚙️ panel's ⚡ on `angry`) and settleMarkers (shot mode) are not ported.
    /// Arcade's rider race is on.
    func racing() -> Bool { o.race() }
    func setBankStop(_ stop: BankStop?) { bankStop = stop }
    /// Is a robber in the car right now?
    func robbing() -> Bool { state.fares.contains { $0.robber } }
    /// The fare the taxi has actually been sent at, if any: the one the route band belongs to.
    func directed() -> Fare? { state.fares.first { $0.directed } }
    /// The job in hand: the rider the taxi has been sent at, or the one it is carrying.
    func job() -> Fare? { state.fares.first { $0.directed } ?? carrying() }
    /// Hold the board the way a getaway does, while `fn()` says so (the street race).
    func setHold(_ fn: (() -> Bool)?) { held = fn ?? { false } }
    /// Nobody is the taxi's errand any more (the street race taking it, on the tap).
    func undirect() { for f in state.fares { f.directed = false } }
    /// Steering mode: any rider the taxi drives past is collected, and any drop-off delivered.
    func setSteered(_ on: Bool) { steered = on }
    /// Aim the next drop-off at one of `spots`, if either is free (the roadworks' ends).
    func aimNextDropoff(_ spots: [Spot]?) { dropoffHint = (spots?.isEmpty ?? true) ? nil : spots }
    /// For a tool: the exits in flight (riders walking off, bailing).
    var exitCount: Int { exits.count }
}
