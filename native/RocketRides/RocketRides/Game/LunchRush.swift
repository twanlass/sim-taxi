import Foundation
import simd

// game/lunchrush.js: the lunch rush, an off-duty event (BreakEvents.swift). A food order stands on the
// burger joint's own corner; reaching it, turning into the lot or tapping any of it puts the taxi in the
// drive-through (`order`; OffDuty.swift makes the cut and `BurgerRun.express` the visit), where
// `LUNCH_BAGS` orders fly in at the window. Then that many people stand on corners over the whole map,
// each under the burger they are waiting for, on one clock that starts as the lot lets the taxi go. Each
// pays, the full set pays a bonus, and running out of clock costs nothing. The pads are the courier's
// (`ParcelPin`). OffDuty.swift turns the events into cash and cards. The numbers' reasons are in the web
// file. `-lunchdrive classic` (`?lunchdrive=classic`): the first build, three orders on the corner to bare pads.

let LUNCH_BAGS = 5
private let CLASSIC_BAGS = 3
let LUNCH_BAG_PAY = 20.0
let LUNCH_CLEAR_BONUS = 40.0
private let SECONDS_PER_BLOCK = 3.5
private let SECONDS_FLAT = 10.0
private let CLASSIC_SECONDS = 60.0
private let MIN_FROM_JOINT = 2
private let CLASSIC_MAX_FROM_JOINT = 5
private let MIN_APART = 2
/// The visit: the lot's pace and the one stop, at the window.
let LUNCH_VISIT = DriveThru.Visit(rush: DriveThru.Rush(cap: 6.5, lane: 7, exit: 9, accel: 16, brake: 18, behind: 8, ahead: 7), dwell: 1.9)
private let LOAD_EVERY = 0.36
private let LOAD_FLY = 0.34
private let LOAD_ARC = 5.0
private let LOAD_OUT = 2.6
private let LOAD_SCALE = 1.3
private let THROW_FLY = 0.45
private let THROW_ARC = 2.6
private let HAPPY = 1.8
private let CROSS = 1.8
private let LEAVE = 0.3
private let ARRIVE = 0.35
private let WISH_Y = PERSON_TOP_Y + 0.55
private let WISH_SCALE = 1.25
private let WISH_BOB = 0.16
private let HELD_SCALE = 0.7
private let HELD_Y = PERSON_TOP_Y * 0.5
private let HELD_OUT = 0.55
private let LUNCH_TEMPER_FROM = 0.45

private func ease(_ k: Double) -> Double { k * k * (3 - 2 * k) }
private func pop(_ k: Double) -> Double { let c = min(1, k) - 1; return 1 + 2.7 * c * c * c + 1.7 * c * c }

/// lunchrush.js `offDutyCorner`: may an off-duty event put a mark on this corner? The courier's corner
/// rules (Parcels.swift `spotLegal`) less its taxi test. Santa's present uses it too.
func offDutyCorner(_ spot: Spot, _ taken: [Spot] = []) -> Bool {
    if onParkBlock(spot) || onWaterBlock(spot) { return false }
    if isCornerBent(spot.i, spot.j) || FareCity.isParkwayMid(spot.i, spot.j) { return false }
    if !cornerSeen(spot.i, spot.j) { return false }
    return !taken.contains { ($0.i == spot.i && $0.j == spot.j) || onSameBlock(spot, $0) }
}

/// Blocks driven taking the nearest next each time, from `from`.
func tourBlocks(_ from: Spot, _ spots: [Spot]) -> Int {
    var left = spots, at = from, total = 0
    while !left.isEmpty {
        var best = 0
        for k in 1..<max(1, left.count) where blockDistance(at, left[k]) < blockDistance(at, left[best]) { best = k }
        total += blockDistance(at, left[best])
        at = left.remove(at: best)
    }
    return total
}
/// The clock for a deal of corners, on the 5 s.
func lunchSeconds(_ from: Spot, _ spots: [Spot]) -> Double {
    ((Double(tourBlocks(from, spots)) * SECONDS_PER_BLOCK + SECONDS_FLAT) / 5).rounded(.up) * 5
}

final class LunchRush {
    enum Event {
        case offered, withdrawn, reached
        case loaded(count: Int)
        case started(bags: Int)
        case delivered(value: Double, left: Int)
        case finished(cleared: Bool, bonus: Double, delivered: Int, cold: Int)
    }
    /// An order in the air, over a head or in somebody's hands: createFoodOrder's group.
    struct Bag { var visible = false, at = SIMD3<Double>(0, 0, 0), turn = 0.0, scale = 1.0 }
    /// A corner's pad, whoever waits on it and their order.
    final class Pad {
        let pin: ParcelPin
        let person: FarePerson?
        var bag = Bag()
        init(_ k: Int, classic: Bool) {
            pin = ParcelPin("lunch-pad-\(k)", standing: nil)
            person = classic ? nil : FarePerson()
            person?.visible = false
        }
        func hide() { pin.hideNow(); person?.visible = false; bag.visible = false }
    }
    final class Drop {
        let spot: Spot, pad: Pad, at: XZ
        var age: Double
        /// Once they have been fed or let down: how long ago, which, and where the throw came from.
        var since = 0.0, fed = false, from = XZ(x: 0, z: 0)
        init(_ spot: Spot, _ pad: Pad, age: Double) { self.spot = spot; self.pad = pad; at = cornerFor(spot.i, spot.j); self.age = age }
    }
    struct State {
        /// "idle" | "offer" (pin up, waiting for the taxi) | "order" (in the drive-through) | "run" (bags aboard).
        var phase = "idle"
        var clock = 0.0
        /// What the clock started on.
        var limit = 0.0
        var drops: [Drop] = []
        /// Fed or let down, and not gone yet.
        var leaving: [Drop] = []
        var delivered = 0
        /// How many orders went out, and when the time ran out: for `timer`.
        var total = 0
        var over = -Double.infinity
        /// Seconds since the taxi stopped at the window, or nil; and how many orders are in the car.
        var loading: Double? = nil
        var loaded = 0
        var elapsed = 0.0
    }
    private(set) var state = State()
    let classic: Bool
    private let rng: Rng
    /// The joint's own corner junction, the courier's food pickup.
    private let pickup: Spot
    /// Where the orders come out: the pickup window.
    private let hatch: XZ?
    /// Who is waiting (People.swift).
    private let look: (() -> PersonLook)?
    let offer = ParcelPin("lunch-order", standing: Cargo())
    let pads: [Pad]

    init(rng: Rng, pickup: Spot, window: XZ? = nil, look: (() -> PersonLook)? = nil, classic: Bool = false) {
        self.rng = rng; self.pickup = pickup; hatch = window; self.look = look; self.classic = classic
        pads = (0..<(classic ? CLASSIC_BAGS : LUNCH_BAGS)).map { Pad($0, classic: classic) }
        offer.standing!.setKind("food")
    }

    private func near(_ spot: Spot, _ taxi: XZ) -> Bool {
        let c = intersectionCentre(spot.i, spot.j)
        return hypot(taxi.x - c.x, taxi.z - c.z) < ARRIVE_RADIUS
    }
    /// As many corners as there are orders, spread out; fewer if the city is short of them.
    private func chooseDrops(_ avoid: [Spot]) -> [Spot] {
        var out: [Spot] = []
        let pool = allIntersections().map { Spot(i: $0.i, j: $0.j) }.filter {
            let b = blockDistance($0, pickup)
            return b >= MIN_FROM_JOINT && (!classic || b <= CLASSIC_MAX_FROM_JOINT)
        }
        for _ in pads {
            let taken = [pickup] + avoid + out
            let open = pool.filter { offDutyCorner($0, taken) }
            var ok = open.filter { s in out.allSatisfy { blockDistance(s, $0) >= MIN_APART } }
            if !classic && !out.isEmpty && !ok.isEmpty {
                // Over the whole map: as far from everybody already placed as there is, give or take a block.
                let room = { (s: Spot) -> Int in out.map { blockDistance(s, $0) }.min()! }
                let most = ok.map(room).max()!
                ok = ok.filter { room($0) >= most - 1 }
            }
            let any = ok.isEmpty ? open : ok
            if any.isEmpty { break }
            out.append(rng.pick(any))
        }
        return out
    }
    /// Everybody turns up on their corners.
    private func deal(_ taken: [Spot]) {
        let spots = chooseDrops(taken)
        state.drops = spots.enumerated().map { k, s in
            let pad = pads[k]
            pad.pin.stand(s.i, s.j)
            if let person = pad.person {
                if let look { person.setLook(look()) }
                person.rest()
                person.visible = true
            }
            return Drop(s, pad, age: -0.12 * Double(k))
        }
        state.total = spots.count
        state.limit = classic ? CLASSIC_SECONDS : lunchSeconds(pickup, spots)
        state.clock = state.limit
        state.delivered = 0
    }
    private func end() {
        for d in state.drops { d.pad.hide() }
        state.drops = []
        offer.hideNow()
        state.phase = "idle"
        state.loading = nil
    }
    /// Off the list, and off the corner once they have had their moment.
    private func dismiss(_ d: Drop, fed: Bool, _ taxi: XZ?) {
        state.drops.removeAll { $0 === d }
        d.pad.pin.ring.vanish()
        guard d.pad.person != nil else { return }
        d.since = 0
        d.fed = fed && taxi != nil
        d.from = taxi ?? d.at
        state.leaving.append(d)
    }

    /// An order along its arc, `k` 0 to 1; `out`: how far it swings toward the camera on the way.
    private func fly(_ pad: Pad, _ from: XZ, _ fromY: Double, _ to: XZ, _ toY: Double, _ k: Double, _ arc: Double, _ s0: Double, _ s1: Double, _ out: Double = 0) {
        let e = ease(k), swing = sin(Double.pi * k) * out
        pad.bag = Bag(visible: true,
                      at: SIMD3(from.x + (to.x - from.x) * e + swing, fromY + (toY - fromY) * e + sin(Double.pi * k) * arc, from.z + (to.z - from.z) * e + swing),
                      turn: k * 5, scale: s0 + (s1 - s0) * e)
    }
    /// The window: orders into the car one after another.
    private func load(_ dt: Double, _ taxi: XZ, _ events: inout [Event]) {
        state.loading! += dt
        for (k, pad) in pads.enumerated() {
            let t = (state.loading! - Double(k) * LOAD_EVERY) / LOAD_FLY
            if t < 0 || k < state.loaded { continue }
            if t >= 1 {
                pad.bag.visible = false
                state.loaded = k + 1
                events.append(.loaded(count: state.loaded))
            } else { fly(pad, hatch ?? taxi, KERB_H + 1.4, taxi, TAXI_DECK_Y, t, LOAD_ARC, LOAD_SCALE, HELD_SCALE, LOAD_OUT) }
        }
    }
    /// Waiting: waving the taxi down under a burger, and less politely as the clock runs down.
    private func wait(_ d: Drop, _ dt: Double) {
        d.age += dt
        guard let person = d.pad.person else { return }
        let up = max(0.001, pop(max(0, d.age) / ARRIVE))
        let k = Double(pads.firstIndex { $0 === d.pad }!)
        let left = state.limit > 0 ? state.clock / state.limit : 1
        person.wave(state.elapsed + k * 0.37, max(0, 1 - left / LUNCH_TEMPER_FROM))
        person.scale = up
        d.pad.bag = Bag(visible: d.age > 0,
                        at: SIMD3(d.at.x, KERB_H + 0.12 + WISH_Y * up + sin(state.elapsed * 2.6 + k) * WISH_BOB, d.at.z),
                        turn: state.elapsed * 1.6 + k, scale: WISH_SCALE * up)
    }
    /// Fed: catch it, dance, go. Let down: shake a fist, go.
    private func leave(_ d: Drop, _ dt: Double) {
        d.since += dt
        guard let person = d.pad.person else { return }
        let catchAt = d.fed ? THROW_FLY : 0
        let goAt = catchAt + (d.fed ? HAPPY : CROSS)
        let out = min(1, max(0, 1 - (d.since - goAt) / LEAVE))
        if d.since >= goAt + LEAVE {
            d.pad.hide()
            state.leaving.removeAll { $0 === d }
            return
        }
        // Held out toward the camera, which is +x +z of everything.
        let hands = XZ(x: d.at.x + HELD_OUT, z: d.at.z + HELD_OUT)
        let handsY = KERB_H + 0.12 + HELD_Y
        if !d.fed {
            person.wave(state.elapsed, 1)
            d.pad.bag.visible = false
        } else if d.since < catchAt {
            person.wave(state.elapsed)
            fly(d.pad, d.from, TAXI_DECK_Y, hands, handsY, d.since / catchAt, THROW_ARC, HELD_SCALE, HELD_SCALE * 1.3)
        } else {
            person.dance(d.since - catchAt)
            let hop = abs(sin((d.since - catchAt) * 7)) * 0.18
            d.pad.bag = Bag(visible: true, at: SIMD3(hands.x, handsY + hop, hands.z), turn: 0.6, scale: HELD_SCALE * 1.3 * out)
        }
        person.scale = max(0.001, out)
        // The pad has shrunk away under them by now; the pin stays up for the figure.
        d.pad.pin.visible = true
        d.pad.pin.ring.update(state.elapsed)
    }

    /// `open`: may the event be offered right now? `taken`: corners other marks stand on. `over`: the
    /// run has ended, everything off the board. `lot`: is the taxi in the drive-through, and at its
    /// window or past it.
    func update(_ dt: Double, _ taxi: XZ?, open: Bool = false, taken: [Spot] = [], over: Bool = false,
                lot: (holds: Bool, window: Bool) = (false, false)) -> [Event] {
        var events: [Event] = []
        state.elapsed += dt
        if over {
            if state.phase != "idle" { end(); events.append(.withdrawn) }
            state.leaving = []
            for pad in pads { pad.hide() }
            return events
        }
        for d in state.leaving { leave(d, dt) }
        if state.phase == "idle" && open && state.leaving.isEmpty {
            offer.stand(pickup.i, pickup.j)
            offer.standing!.rest()
            state.phase = "offer"
            events.append(.offered)
        } else if state.phase == "offer" {
            // Turned into the lot on their own: that is the drive-up, whatever else the lot blocks.
            if !classic && lot.holds { events.append(.reached) }
            else if !open {
                end()
                events.append(.withdrawn)
            } else if let taxi, near(pickup, taxi) {
                if !classic { events.append(.reached) }
                else {
                    deal(taken)
                    if !state.drops.isEmpty {
                        offer.hideNow()
                        state.phase = "run"
                        events.append(.started(bags: state.drops.count))
                    }
                }
            }
        } else if state.phase == "order" {
            if lot.window && state.loading == nil { state.loading = 0 }
            if let taxi, state.loading != nil, state.loaded < pads.count {
                load(dt, taxi, &events)
                if state.loaded == pads.count {
                    deal(taken)
                    events.append(.started(bags: state.drops.count))
                }
            }
            for d in state.drops { wait(d, dt) }
            // The clock is the drive, so it starts as the taxi is the player's again.
            if state.loaded == pads.count && !lot.holds {
                if !state.drops.isEmpty { state.phase = "run" } else { end(); events.append(.withdrawn) }
            }
        } else if state.phase == "run" {
            state.clock = max(0, state.clock - dt)
            for d in state.drops {
                guard let taxi, near(d.spot, taxi) else { wait(d, dt); continue }
                dismiss(d, fed: true, taxi)
                state.delivered += 1
                events.append(.delivered(value: LUNCH_BAG_PAY, left: state.drops.count))
            }
            if state.drops.isEmpty {
                end()
                state.over = state.elapsed
                events.append(.finished(cleared: true, bonus: LUNCH_CLEAR_BONUS, delivered: state.delivered, cold: 0))
            } else if state.clock <= 0 {
                let cold = state.drops.count
                state.over = state.elapsed
                for d in state.drops { dismiss(d, fed: false, taxi) }
                end()
                events.append(.finished(cleared: false, bonus: 0, delivered: state.delivered, cold: cold))
            }
        }
        if offer.visible {
            offer.standing!.idle(state.elapsed)
            offer.ring.update(state.elapsed)
        }
        for pad in pads where pad.pin.visible && !state.leaving.contains(where: { $0.pad === pad }) { pad.pin.step(state.elapsed) }
        return events
    }

    /// The taxi is in the drive-through for it.
    @discardableResult func order() -> Bool {
        if state.phase != "offer" || classic { return false }
        offer.hideNow()
        state.phase = "order"
        state.loading = nil
        state.loaded = 0
        state.delivered = 0
        return true
    }
    /// It has the taxi: the break's countdown holds.
    func active() -> Bool { state.phase == "order" || state.phase == "run" }
    func ordering() -> Bool { state.phase == "order" }
    func offering() -> Bool { state.phase == "offer" }
    /// The order's corner, for the "!" over it.
    func offerAt() -> XZ { cornerFor(pickup.i, pickup.j) }
    /// The nearest pad still owed, for the edge arrow.
    func nearestDrop(_ taxi: XZ) -> Spot? {
        var best: Spot? = nil
        var bestD = Double.infinity
        for d in state.drops {
            let c = intersectionCentre(d.spot.i, d.spot.j)
            let dist = hypot(taxi.x - c.x, taxi.z - c.z)
            if dist < bestD { bestD = dist; best = d.spot }
        }
        return best
    }
    /// What the shift bar counts down and up, in a shift's own place, and the last of both once it is over (lunchrush.js).
    func timer() -> EventTimer? {
        let on = state.phase == "run" || (state.phase == "order" && !state.drops.isEmpty)
        let since = state.elapsed - state.over
        guard on || since < KEPT_SECS else { return nil }
        return EventTimer(name: "Lunch rush", left: state.clock, done: state.delivered, goal: state.total, mark: "food",
                          spent: !on && (state.delivered == state.total || since >= BUZZ_SECS))
    }
    /// The old bars' words while it runs.
    func label() -> String? {
        if state.phase == "order" && state.drops.isEmpty { return "Lunch rush · Order up!" }
        return state.phase == "run" || state.phase == "order" ? "Lunch rush" : nil
    }
    /// Its clock beside them, in whole seconds.
    func seconds() -> Int? { state.phase == "run" || (state.phase == "order" && !state.drops.isEmpty) ? Int(state.clock.rounded(.up)) : nil }
    func reset() {
        _ = update(0, nil, over: true)
        state.elapsed = 0
        state.over = -Double.infinity
    }

    // The courier's own two pins and a rider, copied once: the same meshes the web builds again for these.
    private struct PadNodes { let pin: KitNode, figure: FigureNodes?, bag: KitNode }
    private var nodes: (offer: KitNode, pads: [PadNodes])? = nil
    func pose(kit: Kit) {
        if nodes == nil {
            guard state.phase != "idle", let board = kit.node("parcel-board"),
                  let order = kit.node("parcel", under: board), let pad = kit.node("parcel-dropoff", under: board) else { return }
            let rider = kit.node("fareSlot0").flatMap { kit.node("passenger", under: $0) }.flatMap { kit.node("person", under: $0) }
            // A top of their own: the courier's board is hidden while the rush has the street (`lunchHasBoard`).
            let top = kit.cloneToTop(board)
            top.visible = true
            nodes = (kit.clone(order, under: top), pads.map { _ in
                let pin = kit.clone(pad, under: top), bag = kit.clone(order, under: top)
                var figure: FigureNodes? = nil
                if !classic, let rider, let post = kit.node("post", under: pin) { figure = FigureNodes(kit, kit.clone(rider, under: post)) }
                // The courier's pickup with nothing of it showing but the load.
                kit.node("parcel-pad", under: bag)?.visible = false
                return PadNodes(pin: pin, figure: figure, bag: bag)
            })
        }
        offer.pose(kit: kit, nodes!.offer)
        for (pad, n) in zip(pads, nodes!.pads) {
            pad.pin.pose(kit: kit, n.pin)
            if let person = pad.person, let figure = n.figure {
                figure.pose(person, at: n.pin.position + (kit.node("post", under: n.pin)?.position ?? .zero))
            }
            n.bag.visible = pad.bag.visible
            guard pad.bag.visible, let post = kit.node("post", under: n.bag) else { continue }
            n.bag.setPosition(pad.bag.at.x, pad.bag.at.y, pad.bag.at.z)
            post.setPosition(0, 0, 0)
            post.setScale(pad.bag.scale)
            kit.node("parcel-pad", under: post)?.visible = false
            guard let load = kit.node("cargo", under: post) else { continue }
            load.setPosition(0, 0, 0)
            load.setEuler(0, pad.bag.turn, 0)
            for (rig, on) in [("parcel", false), ("food-order", true), ("donut-order", false)] { kit.node(rig, under: load)?.visible = on }
            for m in kit.descendants(of: load) { m.opacity = 1 }
        }
    }
}
