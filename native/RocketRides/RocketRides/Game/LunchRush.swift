import Foundation
import simd

// game/lunchrush.js: the lunch rush, an off-duty event (BreakEvents.swift). A food order stands on the
// burger joint's own corner; driving onto it takes `LUNCH_BAGS` orders at once, and that many pads
// light up round town, all on one clock. Each pays, the full set pays a bonus, and running out of
// clock costs nothing. The pins are the courier's (`ParcelPin`). OffDuty.swift turns the events into
// cash and cards.

let LUNCH_BAGS = 3
let LUNCH_COLD_SECONDS = 60.0
let LUNCH_BAG_PAY = 20.0
let LUNCH_CLEAR_BONUS = 40.0
private let MIN_FROM_JOINT = 2
private let MAX_FROM_JOINT = 5
private let MIN_APART = 2

/// lunchrush.js `offDutyCorner`: may an off-duty event put a mark on this corner? The courier's corner
/// rules (Parcels.swift `spotLegal`) less its taxi test. Santa's present uses it too.
func offDutyCorner(_ spot: Spot, _ taken: [Spot] = []) -> Bool {
    if onParkBlock(spot) || onWaterBlock(spot) { return false }
    if isCornerBent(spot.i, spot.j) || FareCity.isParkwayMid(spot.i, spot.j) { return false }
    if !cornerSeen(spot.i, spot.j) { return false }
    return !taken.contains { ($0.i == spot.i && $0.j == spot.j) || onSameBlock(spot, $0) }
}

final class LunchRush {
    enum Event {
        case offered, withdrawn
        case started(bags: Int)
        case delivered(value: Double, left: Int)
        case finished(cleared: Bool, bonus: Double, delivered: Int, cold: Int)
    }
    final class Drop {
        let spot: Spot, pin: ParcelPin
        init(_ spot: Spot, _ pin: ParcelPin) { self.spot = spot; self.pin = pin }
    }
    struct State {
        /// "idle" | "offer" (pin up, waiting for the taxi) | "run" (bags aboard).
        var phase = "idle"
        var clock = 0.0
        var drops: [Drop] = []
        var delivered = 0
        var elapsed = 0.0
    }
    private(set) var state = State()
    private let rng: Rng
    /// The joint's own corner junction, the courier's food pickup.
    private let pickup: Spot
    let offer = ParcelPin("lunch-order", standing: Cargo())
    let pads = (0..<LUNCH_BAGS).map { ParcelPin("lunch-pad-\($0)", standing: nil) }

    init(rng: Rng, pickup: Spot) {
        self.rng = rng; self.pickup = pickup
        offer.standing!.setKind("food")
    }

    private func near(_ spot: Spot, _ taxi: XZ) -> Bool {
        let c = intersectionCentre(spot.i, spot.j)
        return hypot(taxi.x - c.x, taxi.z - c.z) < ARRIVE_RADIUS
    }
    /// `LUNCH_BAGS` corners round town, spread out; fewer if the city is short of them.
    private func chooseDrops(_ avoid: [Spot]) -> [Spot] {
        var out: [Spot] = []
        let pool = allIntersections().map { Spot(i: $0.i, j: $0.j) }.filter {
            let b = blockDistance($0, pickup)
            return b >= MIN_FROM_JOINT && b <= MAX_FROM_JOINT
        }
        for _ in 0..<LUNCH_BAGS {
            let taken = [pickup] + avoid + out
            let legal = pool.filter { offDutyCorner($0, taken) }
            let ok = legal.filter { s in out.allSatisfy { blockDistance(s, $0) >= MIN_APART } }
            let any = ok.isEmpty ? legal : ok
            if any.isEmpty { break }
            out.append(rng.pick(any))
        }
        return out
    }
    private func end() {
        for d in state.drops { d.pin.hideNow() }
        state.drops = []
        offer.hideNow()
        state.phase = "idle"
    }

    /// `open`: may the event be offered right now? `taken`: corners other marks stand on. `over`: the
    /// run has ended, everything off the board.
    func update(_ dt: Double, _ taxi: XZ?, open: Bool = false, taken: [Spot] = [], over: Bool = false) -> [Event] {
        var events: [Event] = []
        state.elapsed += dt
        if over {
            if state.phase != "idle" { end(); events.append(.withdrawn) }
            return events
        }
        if state.phase == "idle" && open {
            offer.stand(pickup.i, pickup.j)
            offer.standing!.rest()
            state.phase = "offer"
            events.append(.offered)
        } else if state.phase == "offer" {
            if !open {
                end()
                events.append(.withdrawn)
            } else if let taxi, near(pickup, taxi) {
                let drops = chooseDrops(taken)
                if !drops.isEmpty {
                    offer.hideNow()
                    state.drops = drops.enumerated().map { k, s in
                        pads[k].stand(s.i, s.j)
                        return Drop(s, pads[k])
                    }
                    state.phase = "run"
                    state.clock = LUNCH_COLD_SECONDS
                    state.delivered = 0
                    events.append(.started(bags: drops.count))
                }
            }
        } else if state.phase == "run" {
            state.clock = max(0, state.clock - dt)
            for d in state.drops {
                guard let taxi, near(d.spot, taxi) else { continue }
                d.pin.ring.vanish()
                state.drops.removeAll { $0 === d }
                state.delivered += 1
                events.append(.delivered(value: LUNCH_BAG_PAY, left: state.drops.count))
            }
            if state.drops.isEmpty {
                end()
                events.append(.finished(cleared: true, bonus: LUNCH_CLEAR_BONUS, delivered: state.delivered, cold: 0))
            } else if state.clock <= 0 {
                let cold = state.drops.count
                end()
                events.append(.finished(cleared: false, bonus: 0, delivered: state.delivered, cold: cold))
            }
        }
        if offer.visible {
            offer.standing!.idle(state.elapsed)
            offer.ring.update(state.elapsed)
        }
        for pin in pads where pin.visible { pin.step(state.elapsed) }
        return events
    }

    /// Bags aboard: the break's countdown holds.
    func active() -> Bool { state.phase == "run" }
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
    /// The shift bar's words while it runs.
    func label() -> String? {
        if state.phase != "run" { return nil }
        let n = state.drops.count
        return "Lunch rush · \(n) \(n == 1 ? "bag" : "bags") · \(Int(state.clock.rounded(.up)))"
    }
    func reset() {
        _ = update(0, nil, over: true)
        state.elapsed = 0
    }

    // The courier's own two pins, copied once: the same meshes the web builds again for these.
    private var nodes: (offer: KitNode, pads: [KitNode])? = nil
    func pose(kit: Kit) {
        if nodes == nil {
            guard offer.visible || pads.contains(where: { $0.visible }), let board = kit.node("parcel-board"),
                  let order = kit.node("parcel", under: board), let pad = kit.node("parcel-dropoff", under: board) else { return }
            nodes = (kit.clone(order), pads.map { _ in kit.clone(pad) })
        }
        offer.pose(kit: kit, nodes!.offer)
        for (pin, node) in zip(pads, nodes!.pads) { pin.pose(kit: kit, node) }
    }
}
