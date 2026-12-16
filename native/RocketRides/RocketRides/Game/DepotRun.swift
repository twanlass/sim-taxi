import Foundation

// game/depotrun.js: the trip to the garage for a repair. A tap on the garage routes the taxi to
// one of the two ways in (a right off the near lane, or a left across the road off the far one);
// at the mouth it is handed to the opening's `enter` (main.js `onArrive`, L1818).

private let LANE_TOL = 1.3
private let CATCH = 1.0
private let PAST_MOUTH = 1.0
private let TRIP_MAX = 75.0
private let MAX_TRIES = 1
private let GAP_LATERAL = 2.6
private let GAP_BEHIND = 22.0
private let GAP_AHEAD = 3.0
private let HOLD_MAX = 6.0
private let LEFT_PENALTY = 0.25

/// game/route.js `findRouteOnto(...).cost`. The fares branch's `findRouteOnto` returns the steps
/// alone, so the cost is summed again along them, in the search's own order of operations (lane
/// cost added, then the arched deck's tilt taken off), which gives the same double.
/// (An integrator with a `findRouteOntoCosted` in Route.swift should call that instead.)
func routeOntoCost(_ from: RouteFrom, _ steps: [Int]) -> Double {
    let net = cityNet!
    var cost = 0.0
    var onto: Lane? = net.laneByGrid(from.d, from.i, from.j)
    var cur: Lane? = nil
    for d in steps {
        let next: Lane
        if let cur {
            guard let n = cur.onward.compactMap({ net.laneById[$0] }).first(where: { net.dirOfLane($0) == d }) else { return cost }
            next = n
        } else {
            guard let n = net.laneOutByGrid(d, from.i, from.j) else { return cost }
            next = n
        }
        var nd = cost + laneCost(next)
        if let onto, isArchedDeck(onto), net.dirOfLane(next) == net.dirOfLane(onto) { nd -= BIG_AIR_TILT }
        cost = nd
        cur = next
        onto = next
    }
    return cost
}

final class DepotRun {
    struct Way {
        let side: String
        let lane: (d: Int, i: Int, j: Int)
        let mouth: XZ
        let target: RouteTarget
        let penalty: Double
    }
    struct State {
        var active = false
        var clock = 0.0
        var tries = 0
        var approached = false
        var handBack: RouteTarget? = nil
        var holding = false
        var held = 0.0
    }
    let site: GarageSite
    let cars: () -> [Car]
    let taxi: Car
    let routeTo: RouteTo
    /// main.js L1818: `(s0, back, side, free) -> Bool`. Start the repair visit `s0` along the `side`
    /// way in; `back` is what the taxi was doing; `free` when a free-driven taxi was caught.
    let onArrive: (_ s0: Double, _ back: RouteTarget?, _ side: String, _ free: Bool) -> Bool
    let ways: [Way]
    private(set) var chosen: Way
    private(set) var state = State()
    private var freeArmed = false
    private let nearX: Double

    /// `mouth`: `opening.mouth`; `farMouth`: `entryPath(site, "far")?.mouth`.
    init(site: GarageSite, mouth: XZ, farMouth: XZ? = nil, cars: @escaping () -> [Car], taxi: Car, routeTo: @escaping RouteTo,
         onArrive: @escaping (Double, RouteTarget?, String, Bool) -> Bool) {
        self.site = site; self.cars = cars; self.taxi = taxi; self.routeTo = routeTo; self.onArrive = onArrive
        func way(_ side: String, _ d: Int, _ i: Int, _ j: Int, _ at: XZ, _ penalty: Double) -> Way {
            Way(side: side, lane: (d, i, j), mouth: at, target: RouteTarget(i: i, j: j, endAt: at), penalty: penalty)
        }
        var ways = [way("near", DIR.PZ, site.merge.i, site.merge.j, mouth, 0)]
        if let farMouth, let far = site.far { ways.append(way("far", far.d, far.i, far.j, farMouth, LEFT_PENALTY)) }
        self.ways = ways
        chosen = ways[0]
        nearX = site.kerbX + site.turnR
    }

    private func ahead(_ w: Way) -> Double { w.lane.d == DIR.PZ ? w.mouth.z - taxi.z : taxi.z - w.mouth.z }
    private func onLane() -> Bool {
        !taxi.staged && !taxi.crashed && taxi.state == "drive" && taxi.d == chosen.lane.d && taxi.i == chosen.lane.i
            && taxi.j == chosen.lane.j && abs(taxi.x - chosen.mouth.x) < LANE_TOL
    }
    /// The near lane the left turn has to cross: a gap in it.
    private func crossClear() -> Bool {
        !cars().contains { car in
            car !== taxi && !car.crashed && !car.staged && abs(car.x - nearX) < GAP_LATERAL
                && car.z > site.doorZ - GAP_BEHIND && car.z < site.doorZ + GAP_AHEAD
        }
    }
    private func plan() -> Bool {
        let origin = planOrigin(taxi)
        for w in ways {
            let same = origin.i == w.lane.i && origin.j == w.lane.j && origin.d == w.lane.d
            if same && taxi.state == "drive" && ahead(w) > PAST_MOUTH {
                chosen = w
                return routeTo(w.target, nil, nil)
            }
        }
        var best: (w: Way, cost: Double)? = nil
        for w in ways {
            guard let route = findRouteOnto(origin, (w.target.i, w.target.j), w.lane.d) else { continue }
            let cost = routeOntoCost(origin, route) + w.penalty
            if best == nil || cost < best!.cost { best = (w, cost) }
        }
        chosen = best?.w ?? ways[0]
        return routeTo(chosen.target, chosen.lane.d, nil)
    }
    private func reset() { state = State() }
    /// The tap on the garage (main.js `sendToDepot`). False if there is no way there.
    @discardableResult func send() -> Bool {
        let back = taxi.pendingRoute
        if !plan() { return false }
        if let back, !ways.contains(where: { $0.target === back }) { state.handBack = back }
        if !state.active {
            state.active = true
            state.clock = 0
            state.tries = 0
        }
        state.approached = false
        state.holding = false
        state.held = 0
        return true
    }
    private func retry() {
        state.tries += 1
        state.clock = 0
        state.approached = false
        state.holding = false
        state.held = 0
        if state.tries > MAX_TRIES || !plan() { reset() }
    }
    /// Free driving: the garage will take a damaged taxi that drives to it (main.js `freeStops`).
    func arm(_ want: Bool) { freeArmed = want && !state.active }
    /// main.js L9502.
    func update(_ dt: Double) {
        if !state.active { return }
        state.clock += dt
        if taxi.crashed || taxi.pendingRoute !== chosen.target {
            reset()
            return
        }
        state.holding = false
        if onLane() {
            let ahead = self.ahead(chosen)
            let blocked = chosen.side == "far" && ahead > -CATCH && !crossClear()
            if blocked && state.held < HOLD_MAX && ahead - stopDistance(taxi.v) <= 0.3 {
                state.holding = true
                state.held += dt
            } else if !blocked && ahead > -CATCH && ahead <= 0 {
                let back = state.handBack
                if onArrive(-ahead, back, chosen.side, false) {
                    reset()
                    return
                }
            }
            if ahead > 0 {
                state.approached = true
            } else if state.approached && ahead <= -CATCH {
                retry()
                return
            }
        }
        if state.clock > TRIP_MAX { retry() }
    }
    /// A free taxi caught `s0` along the `side` way in off the lane (main.js, `opening.nearIn`).
    func arrive(_ s0: Double, _ side: String) {
        if freeArmed && !state.active && onArrive(s0, nil, side, true) { freeArmed = false }
    }
    /// The route band, dragged (dead on the default path), or with no `via` the trip laid again
    /// after a detour (main.js L9597).
    @discardableResult func reroute(_ via: (i: Int, j: Int)?) -> Bool { routeTo(chosen.target, chosen.lane.d, via) }
    func active() -> Bool { state.active }
    /// Holding the taxi short of the far mouth for a gap: main.js puts it on the brake.
    func holdsTaxi() -> Bool { state.active && state.holding }
    func abandon() { reset() }
}
