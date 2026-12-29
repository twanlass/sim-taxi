import Foundation

// The robot in an empty Fare Thieves seat (src/thieves/bots.js). It drives through the same stick and
// pedals a player holds, off the road network: go to the rider, take them to the drop-off, and ram
// whoever has them.

/// Shortest way along the lanes, as points.
final class ThievesWays {
    private struct Hit { let lane: Lane; let d: Double; let s: Double }
    private final class Step {
        let c: Double; let node: String?; let lane: Lane; let s: Double; let prev: Step?; let goal: Bool
        init(c: Double, node: String?, lane: Lane, s: Double, prev: Step?, goal: Bool = false) {
            self.c = c; self.node = node; self.lane = lane; self.s = s; self.prev = prev; self.goal = goal
        }
    }
    private let lanes: [Lane]
    private var out: [String: [Lane]] = [:]
    /// Each lane's points every three units: `closest` reads them all, twice a plan.
    private let marks: [[(s: Double, p: XZ)]]

    init(_ net: RoadNet) {
        lanes = net.lanes.filter { !$0.degenerate }
        marks = lanes.map { l in
            let n = max(2, Int((l.length / 3).rounded(.up)))
            return (0...n).map { let s = l.length * Double($0) / Double(n); return (s, l.path.at(s)) }
        }
        for l in lanes { out[l.from, default: []].append(l) }
    }

    private func closest(_ x: Double, _ z: Double, _ slack: Double) -> [Hit] {
        let all = zip(lanes, marks).map { lane, pts -> Hit in
            var best = (d: Double.infinity, s: 0.0)
            for m in pts { let d = hypot(m.p.x - x, m.p.z - z); if d < best.d { best = (d, m.s) } }
            return Hit(lane: lane, d: best.d, s: best.s)
        }
        let nearest = all.map(\.d).min() ?? 0
        return all.filter { $0.d <= nearest + slack }.sorted { $0.d < $1.d }
    }
    private func samples(_ l: Lane, _ a: Double, _ b: Double) -> [XZ] {
        let n = max(1, Int((abs(b - a) / 5).rounded(.up)))
        return (0...n).map { l.path.at(a + (b - a) * Double($0) / Double(n)) }
    }

    func way(_ car: Car, _ to: XZ) -> [XZ] {
        let goals = closest(to.x, to.z, 5)
        var seen = Set<String>()
        var open: [Step] = []
        for h in closest(car.x, car.z, 5) {
            let t = h.lane.path.tangentAt(h.s)
            let len = hypot(t.x, t.z), l = len != 0 ? len : 1
            let along = (cos(car.yaw) * t.x - sin(car.yaw) * t.z) / l
            let turn = (1 - along) * 9          // facing the other way costs the turn round
            for g in goals where g.lane === h.lane && g.s >= h.s - 2 { return samples(h.lane, h.s, max(h.s, g.s)) + [to] }
            open.append(Step(c: turn + h.lane.length - h.s, node: h.lane.to, lane: h.lane, s: h.s, prev: nil))
        }
        var done: Step?
        while !open.isEmpty {
            var at = 0
            for k in 1..<max(1, open.count) where open[k].c < open[at].c { at = k }
            let n = open.remove(at: at)
            if n.goal { done = n; break }
            guard let node = n.node, seen.insert(node).inserted else { continue }
            for lane in out[node] ?? [] {
                if lane.to == n.lane.from && lane.from == n.lane.to { continue }
                if let g = goals.first(where: { $0.lane === lane }) {
                    open.append(Step(c: n.c + 6 + g.s, node: nil, lane: lane, s: g.s, prev: n, goal: true))
                }
                open.append(Step(c: n.c + 6 + lane.length, node: lane.to, lane: lane, s: 0, prev: n))
            }
        }
        guard done != nil else { return [to] }
        var legs: [Step] = []
        var n = done
        while let s = n { legs.insert(s, at: 0); n = s.prev }
        var path: [XZ] = []
        for (k, s) in legs.enumerated() {
            path += k == 0 ? samples(s.lane, s.s, s.lane.length) : samples(s.lane, 0, s.goal ? s.s : s.lane.length)
        }
        return path + [to]
    }
}

final class ThievesBot {
    private static let TRAVEL = 40.0        // points of stick, a full push
    private static let LOOK = 8.0           // units ahead along the path it steers for
    private static let THINK = 0.4          // s between plans
    private static let DIRECT = 15.0        // this near with a clear run, it drives straight at the thing
    private enum Kind { case drop, rider, ram }

    /// Read late: the match is built from the seats, so it does not exist yet when the robot does.
    private let match: () -> ThievesMatch?
    private let ways: ThievesWays
    /// 0...1, how often it lights Loco.
    private let keen: Double
    /// Steps its hands are behind its eyes: what makes one beatable. `keen` hardly moves the score.
    private let late: Int
    private var queue: [ThievesInput] = []
    private var path: [XZ] = []
    private var plan = 0.0, stuck = 0.0, back = 0.0, side = 1.0, t = 0.0
    private var spell = 0.0, burn = false
    private let wait: Double

    init(match: @escaping () -> ThievesMatch?, ways: ThievesWays, rng: Rng, keen: Double = 0.6, late: Double = 0) {
        self.match = match; self.ways = ways; self.keen = keen; self.late = Int((late * 60).rounded())
        wait = rng.range(0.1, 0.5)
    }

    private func target(_ cab: ThievesCab) -> (x: Double, z: Double, kind: Kind)? {
        if let r = cab.rider { return (r.to.x, r.to.z, .drop) }
        guard let m = match() else { return nil }
        var best: (d: Double, r: ThievesRider, x: Double, z: Double)?
        for r in m.riders where r.state != .off {
            // A loose one is met where the next bounce or so will put it.
            let x = r.state == .air ? r.x + r.vx * 0.35 : r.x, z = r.state == .air ? r.z + r.vz * 0.35 : r.z
            var d = hypot(x - cab.car.x, z - cab.car.z)
            // A rider somebody else is nearer to is worth less; a carrier is worth chasing.
            if r.state == .wait, m.cabs.contains(where: { $0 !== cab && $0.rider == nil && hypot(x - $0.car.x, z - $0.car.z) < d }) { d += 12 }
            if best == nil || d < best!.d { best = (d, r, x, z) }
        }
        guard let best else { return nil }
        guard best.r.state == .ride, let holder = best.r.holder else { return (best.x, best.z, .rider) }
        // Where the carrier will be, not where it is.
        let v = holder.drive.velocity(), lead = min(0.7, best.d / 30)
        return (best.r.x + v.x * lead, best.r.z + v.z * lead, .ram)
    }

    func drive(_ cab: ThievesCab, _ dt: Double) -> ThievesInput {
        if late == 0 { return think(cab, dt) }
        queue.append(think(cab, dt))
        return queue.count > late ? queue.removeFirst() : ThievesInput()
    }

    private func think(_ cab: ThievesCab, _ dt: Double) -> ThievesInput {
        let car = cab.car
        t += dt
        cab.drive.tune.reverseStick = 0
        if t < wait { return ThievesInput() }
        guard let go = target(cab) else { return ThievesInput() }
        let d = hypot(go.x - car.x, go.z - car.z)
        plan -= dt
        if plan <= 0 { plan = ThievesBot.THINK; path = ways.way(car, XZ(x: go.x, z: go.z)) }

        let roads = cab.drive.collider!
        var clear = d < ThievesBot.DIRECT * (go.kind == .ram ? 1.5 : 1)
        for k in 1..<8 where clear {
            if roads.distance(car.x + (go.x - car.x) * Double(k) / 8, car.z + (go.z - car.z) * Double(k) / 8) < 1.3 { clear = false }
        }
        var aim = XZ(x: go.x, z: go.z)
        if !clear && path.count > 1 {
            // The point `LOOK` further down the path than the car has got.
            var at = 0, near = Double.infinity
            for (k, p) in path.enumerated() { let q = hypot(p.x - car.x, p.z - car.z); if q < near { near = q; at = k } }
            var left = ThievesBot.LOOK
            aim = path[at]
            while at < path.count - 1 && left > 0 {
                left -= hypot(path[at + 1].x - path[at].x, path[at + 1].z - path[at].z)
                at += 1
                aim = path[at]
            }
        }
        let yaw = atan2(-(aim.z - car.z), aim.x - car.x)
        let off = abs(atan2(sin(yaw - car.yaw), cos(yaw - car.yaw)))
        func push(_ yaw: Double) -> StickVector {
            let p = headingToStick(yaw, thievesToScreen, cab.drive.tune.stickCorrect)
            return StickVector(dx: p.x * ThievesBot.TRAVEL, dy: p.y * ThievesBot.TRAVEL, len: ThievesBot.TRAVEL)
        }

        // Nose in a wall: back out, swinging one way and then the other if that did not do it.
        if back > 0 {
            back -= dt
            return ThievesInput(stick: push(car.yaw + Double.pi + side * 0.7), brake: true)
        }
        stuck = abs(car.v) < 1.5 && car.stun <= 0 ? stuck + dt : 0
        if stuck > 0.7 { stuck = 0; back = 0.8; side = -side }

        // Flat out in spells, so that a player who holds the gas down gets away from one.
        spell += dt
        if spell > (burn ? 2.4 : (1 - keen) * 5) { spell = 0; burn.toggle() }
        let loco = off < 0.3 && d > 7 && burn
            && (go.kind == .ram ? d < 40 : go.kind == .drop || d > 25)
        // Off the gas round a tight corner, or it runs wide into the far wall.
        return ThievesInput(stick: push(yaw), gas: off < 0.9 || car.v < 7, loco: loco)
    }
}
