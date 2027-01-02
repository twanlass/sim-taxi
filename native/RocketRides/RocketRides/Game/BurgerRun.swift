import Foundation

// game/burgerrun.js: the player's own trip through a lot (the burger joint's drive-through, or the
// gas station with the same code and another site). A tap routes the taxi to the lot's mouth on the
// lane that passes it; the lot takes the wheel; the taxi comes out fed and is handed back to
// whatever it was doing.

private let PAST_MOUTH = 1.0
private let TRIP_MAX = 75.0
private let MAX_TRIES = 1

/// main.js `routeTo(target, { via, onto })` (L4621): lay a route to `target`; false if there is none.
typealias RouteTo = (_ target: RouteTarget, _ onto: Int?, _ via: (i: Int, j: Int)?) -> Bool

final class BurgerRun {
    struct State {
        /// "off": nothing running. "driving": on the road, heading for the mouth. "inlot": the lot
        /// has the wheel. "free": held open for a free-driven taxi nearby, with no route (`arm`).
        var stage = "off"
        var clock = 0.0
        var tries = 0
        var paid = false
        /// An event's visit (`express`): nothing is bought, so `onServed` stays out of it.
        var treat = false
        /// What the taxi was doing before the tap, to be handed back on the way out.
        var handBack: RouteTarget? = nil
        var ticket: DriveThru.Ticket? = nil
    }
    let site: LotSite
    let lot: DriveThru
    let taxi: Car
    let routeTo: RouteTo
    /// Driven up to by hand, whether the taxi wants what is sold here: asked while it is on the lot. Nil takes it as it comes.
    var willing: (() -> Bool)? = nil
    /// main.js L1712 (burger) / L1765 (gas): the taxi has been served.
    let onServed: () -> Void
    /// The trip is over and the taxi had somewhere to be: main.js routes it back there.
    let onFinish: (RouteTarget) -> Void
    let target: RouteTarget
    private(set) var state = State()

    init(site: LotSite, lot: DriveThru, taxi: Car, routeTo: @escaping RouteTo,
         onServed: @escaping () -> Void = {}, onFinish: @escaping (RouteTarget) -> Void = { _ in }) {
        self.site = site; self.lot = lot; self.taxi = taxi; self.routeTo = routeTo; self.onServed = onServed; self.onFinish = onFinish
        target = RouteTarget(i: site.approach.i, j: site.approach.j, endAt: site.entry)
    }

    private func plan() -> Bool {
        let origin = planOrigin(taxi)
        let onLane = origin.i == target.i && origin.j == target.j && origin.d == site.approach.d
        // Already on the lane and short of the mouth: a plain route (an empty one) is right.
        if onLane && shortOfMouth(site, taxi) > PAST_MOUTH { return routeTo(target, nil, nil) }
        return routeTo(target, site.approach.d, nil)
    }
    private func reset() { state = State() }
    private func stop(_ resume: Bool) {
        lot.dismissTaxi()
        let back = resume ? state.handBack : nil
        reset()
        if let back { onFinish(back) }
    }
    /// The tap on the lot. False if the lot already has the taxi, or there is no way there.
    @discardableResult func send() -> Bool {
        if state.stage == "inlot" { return false }
        let back = taxi.pendingRoute
        if !plan() { return false }
        if let back, back !== target { state.handBack = back }
        if state.stage == "off" {
            state.stage = "driving"
            state.clock = 0
            state.tries = 0
            state.paid = false
        }
        if state.ticket == nil || state.ticket!.stage == "out" || state.ticket!.missed {
            state.ticket = lot.inviteTaxi(taxi)
        }
        return true
    }
    /// Free driving (the default): hold the lot open while the taxi is near and wants it, with no
    /// route laid (main.js `freeStops`, L9491).
    func arm(_ want: Bool) {
        if !want {
            if state.stage == "free" { stop(false) }
            return
        }
        if state.stage == "off" {
            reset()
            state.stage = "free"
        }
        if state.stage == "free" && (state.ticket == nil || state.ticket!.stage == "out" || state.ticket!.missed) {
            state.ticket = lot.inviteTaxi(taxi, free: true, willing: willing)
        }
    }
    /// The lunch rush (LunchRush.swift): the taxi is in the lot now, at `visit`'s pace, for the event's orders
    /// rather than one of its own. From wherever it was, unless it had already turned in.
    func express(_ visit: DriveThru.Visit) {
        if state.stage == "inlot" { lot.express(visit) } else {
            reset()
            taxi.route = []
            taxi.pendingRoute = nil
            state.ticket = lot.admit(taxi, visit)
            state.stage = "inlot"
        }
        state.treat = true
    }
    /// At the window on an event's visit, or past it.
    func atWindow() -> Bool { state.treat && (state.ticket?.served ?? false) }
    private func retry() {
        state.tries += 1
        if state.tries > MAX_TRIES {
            stop(true)
            return
        }
        state.clock = 0
        state.ticket = lot.inviteTaxi(taxi)
        if !plan() { stop(true) }
    }
    /// main.js L9497, after the lot's own update.
    func update(_ dt: Double) {
        if state.stage == "off" { return }
        state.clock += dt
        let ticket = state.ticket!
        if ticket.served && !state.paid {
            state.paid = true
            if !state.treat { onServed() }
        }
        if ticket.stage == "inlot" {
            state.stage = "inlot"
            return
        }
        if ticket.stage == "out" {
            stop(true)
            return
        }
        if state.stage == "free" { return }
        if taxi.crashed {
            stop(false)
            return
        }
        if taxi.pendingRoute !== target {
            stop(false)
            return
        }
        if ticket.missed || state.clock > TRIP_MAX { retry() }
    }
    /// The route band, dragged (game/pathdrag.js; dead on the default path), or with no `via` the
    /// trip laid again after a detour (main.js L9597, `activeLotRun().reroute(null)`).
    @discardableResult func reroute(_ via: (i: Int, j: Int)?) -> Bool { routeTo(target, site.approach.d, via) }
    /// Is a trip running at all? Not a lot merely held open for a free taxi (`arm`).
    func active() -> Bool { state.stage != "off" && state.stage != "free" }
    /// Is the lot driving the taxi right now? The Loco pill reads this.
    func holdsTaxi() -> Bool { state.stage == "inlot" }
    /// Called off a run ending.
    func abandon() { if state.stage != "off" { stop(false) } }
}
