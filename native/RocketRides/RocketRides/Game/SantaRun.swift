import Foundation
import simd

// game/santarun.js: Santa's sleigh, the holidays' off-duty event (BreakEvents.swift). A present stands
// on a corner a couple of blocks from the taxi; drive onto it and the sleigh comes in low over the
// taxi, throwing presents that bounce into the streets round it, and Santa turns up on a corner two or
// three blocks off. The taxi picks up what it drives through and is paid when it hands them back.
// Presents land on lanes, never on a roof or in the river. OffDuty.swift turns the events into cash
// and cards.
//
// The meshes are the web's own `santa-run` group (geometry/sleigh.js and the courier's two pins),
// grafted into the kit whole.

let SANTA_PRESENTS = 12
let PRESENT_PAY = 10.0
let COLLECT_SECONDS = 40.0
let COLLECT_R = 2.6
private let ALT = 19.0
private let SLEIGH_SPEED = 30.0
private let RUN_IN = 95.0
private let DROP_HALF = 26.0
private let LAND_R = 34.0
private let LAND_APART = 3.2
private let FALL_T = (1.0, 1.5)
private let GRAVITY = 30.0
private let BOUNCES = 2
private let BOUNCE = 0.42
private let BOUNCE_MIN_VY = 1.5
private let BOUNCE_SCATTER = 1.4
private let TUMBLE = (5.0, 11.0)
private let SETTLE = 0.25
private let POP_T = 0.3
private let MELT_T = 0.6
private let OFFER_NEAR = 2
private let OFFER_FAR = 3
/// geometry/sleigh.js.
private let PRESENT_SIZE = 1.05
private let PRESENT_H = 0.78
/// palette.js `presentWraps`: the paper's colour per slot, and the edge arrow's.
let PRESENT_WRAPS = [0xD8323C, 0x2F8F5B, 0x3C6BD8, 0x9B4FD0]

private func smoothstep(_ t: Double) -> Double { t * t * (3 - 2 * t) }
private func clamp01(_ t: Double) -> Double { min(1, max(0, t)) }
private func ground(_ x: Double, _ z: Double) -> Double { deckHeightAt(x, z).y }

final class SantaPresent {
    var phase = "free"          // free | air | rest | pop | melt
    var x = 0.0, y = 0.0, z = 0.0, vx = 0.0, vy = 0.0, vz = 0.0
    var bounces = 0, age = 0.0, yaw = 0.0, spin = 0.0
    var axis = SIMD3<Double>(1, 0, 0)
    var quat = identityQ, qLand = identityQ
}

final class SantaRun {
    enum Event {
        case offered, withdrawn
        case started(presents: Int)
        case thrown(left: Int)
        case collected(held: Int, x: Double, z: Double)
        case returned(count: Int, value: Double)
        case finished(returned: Int, lost: Int, thrown: Int)
    }
    struct State {
        /// "idle" | "offer" | "run"
        var phase = "idle"
        /// The offer's corner.
        var spot: Spot? = nil
        var clock = 0.0
        var collected = 0
        /// Presents in the cab, not yet handed back.
        var held = 0
        var returned = 0
        /// Santa's corner.
        var home: Spot? = nil
        var thrown = 0
        var elapsed = 0.0
        /// When the last one finished, for `timer`.
        var over = -Double.infinity
        // The pass: where it is aimed (the taxi when the present was taken), its heading, how far along.
        var cx = 0.0, cz = 0.0, dx = 1.0, dz = 0.0, s = 0.0, yaw = 0.0
        var targets: [XZ] = []
    }
    private(set) var state = State()
    private let rng: Rng
    private(set) var presents = (0..<SANTA_PRESENTS).map { _ in SantaPresent() }
    let offer = ParcelPin("santa-offer", standing: nil)
    let home = ParcelPin("santa-home", standing: nil)
    private(set) var sleighUp = false
    private(set) var sleigh = SIMD3<Double>(0, 0, 0)
    private(set) var paper = InstanceSet()
    private(set) var ribbon = InstanceSet()

    init(rng: Rng) {
        self.rng = rng
        paper.count = SANTA_PRESENTS
        for n in 0..<SANTA_PRESENTS { paper.paint(n, colorHex(PRESENT_WRAPS[n % PRESENT_WRAPS.count])) }
        ribbon.count = SANTA_PRESENTS
        write()
    }

    /// A corner two or three blocks from the taxi that an off-duty mark may stand on.
    private func chooseOffer(_ taxi: XZ, _ taken: [Spot]) -> Spot? {
        var here = Spot(i: 0, j: 0)
        var best = Double.infinity
        let all = allIntersections().map { Spot(i: $0.i, j: $0.j) }
        for s in all {
            let c = intersectionCentre(s.i, s.j)
            let d = hypot(c.x - taxi.x, c.z - taxi.z)
            if d < best { best = d; here = s }
        }
        let ok = all.filter {
            let b = blockDistance($0, here)
            return b >= OFFER_NEAR && b <= OFFER_FAR && offDutyCorner($0, taken)
        }
        return ok.isEmpty ? nil : rng.pick(ok)
    }
    /// `SANTA_PRESENTS` points on lanes within `LAND_R` of (x, z), spread apart.
    private func chooseTargets(_ x: Double, _ z: Double) -> [XZ] {
        var candidates: [XZ] = []
        for lane in cityNet.lanes where lane.length > 2 {
            var s = 1.0
            while s < lane.length - 1 {
                let p = lane.path.at(s)
                if hypot(p.x - x, p.z - z) < LAND_R { candidates.append(p) }
                s += 2.5
            }
        }
        var out: [XZ] = []
        var tries = 0
        while out.count < SANTA_PRESENTS && tries < 400 && !candidates.isEmpty {
            let p = rng.pick(candidates)
            if out.allSatisfy({ hypot($0.x - p.x, $0.z - p.z) >= LAND_APART }) { out.append(p) }
            tries += 1
        }
        return out
    }
    private func sleighAt(_ s: Double) -> SIMD3<Double> { SIMD3(state.cx + state.dx * s, ALT, state.cz + state.dz * s) }

    private func throwPresent(_ p: SantaPresent, _ from: SIMD3<Double>, _ target: XZ) {
        let T = rng.range(FALL_T.0, FALL_T.1)
        let gy = ground(target.x, target.z)
        p.phase = "air"
        p.x = from.x; p.y = from.y - 1; p.z = from.z
        p.vx = (target.x - p.x) / T
        p.vz = (target.z - p.z) / T
        p.vy = (gy - p.y + 0.5 * GRAVITY * T * T) / T
        p.bounces = BOUNCES
        p.age = 0
        let ax = rng.range(-1, 1), ay = rng.range(-1, 1), az = rng.range(-1, 1)
        p.axis = v3Normalize(SIMD3(ax, ay, az))
        p.spin = rng.range(TUMBLE.0, TUMBLE.1)
        p.quat = identityQ
        p.yaw = rng.range(0, Double.pi * 2)
    }
    private func land(_ p: SantaPresent, _ g: Double) {
        p.y = g
        if p.bounces > 0 && -p.vy > BOUNCE_MIN_VY {
            p.bounces -= 1
            p.vy = -p.vy * BOUNCE
            // A bounce keeps a present near where it was thrown: a little scatter, not the throw's speed.
            p.vx = rng.range(-BOUNCE_SCATTER, BOUNCE_SCATTER)
            p.vz = rng.range(-BOUNCE_SCATTER, BOUNCE_SCATTER)
            p.spin *= 0.5
            return
        }
        p.phase = "rest"
        p.age = 0
        p.qLand = p.quat
    }
    private func step(_ p: SantaPresent, _ dt: Double) {
        p.age += dt
        if p.phase == "air" {
            p.vy -= GRAVITY * dt
            p.x += p.vx * dt
            p.y += p.vy * dt
            p.z += p.vz * dt
            p.quat = multiplyQuaternions(axisAngle(p.axis, p.spin * dt), p.quat)
            let g = ground(p.x, p.z)
            if p.vy < 0 && p.y <= g { land(p, g) }
        } else if p.phase == "rest" {
            p.y = ground(p.x, p.z)
            p.quat = quatSlerp(p.qLand, axisAngle(SIMD3(0, 1, 0), p.yaw), smoothstep(clamp01(p.age / SETTLE)))
        } else if (p.phase == "pop" && p.age >= POP_T) || (p.phase == "melt" && p.age >= MELT_T) {
            p.phase = "free"
        }
    }
    private func write() {
        for (n, p) in presents.enumerated() {
            if p.phase == "free" {
                paper.put(n, zeroMatrix)
                ribbon.put(n, zeroMatrix)
                continue
            }
            var k = 1.0, lift = 0.0
            // A collected present jumps up and shrinks away; a missed one sinks into the snow.
            if p.phase == "pop" { let t = clamp01(p.age / POP_T); k = 1 + 0.6 * t - 1.6 * t * t; lift = 1.6 * t }
            if p.phase == "melt" { k = 1 - smoothstep(clamp01(p.age / MELT_T)) }
            // The geometry stands on y = 0; tumbling in the air it turns about its own middle.
            let mid = (PRESENT_H * PRESENT_SIZE) / 2
            let at = applyQuaternion(SIMD3(0, -mid * k, 0), p.quat) + SIMD3(p.x, p.y + mid + lift, p.z)
            let m = compose(at, p.quat, SIMD3(repeating: max(0, k)))
            paper.put(n, m)
            ribbon.put(n, m)
        }
    }

    private func endRun() {
        for p in presents where p.phase == "air" || p.phase == "rest" { p.phase = "melt"; p.age = 0 }
        state.held = 0
        home.ring.vanish()
        state.phase = "idle"
    }

    /// `open`: may the event be offered right now? `taken`: corners other marks stand on. `over`: the
    /// run has ended.
    func update(_ dt: Double, _ taxi: XZ?, open: Bool = false, taken: [Spot] = [], over: Bool = false) -> [Event] {
        var events: [Event] = []
        state.elapsed += dt
        if over {
            if state.phase == "offer" { offer.hideNow(); state.phase = "idle"; events.append(.withdrawn) }
            if state.phase == "run" { endRun(); events.append(.withdrawn) }
        } else if state.phase == "idle", open, let taxi {
            if let spot = chooseOffer(taxi, taken) {
                state.spot = spot
                offer.stand(spot.i, spot.j)
                state.phase = "offer"
                events.append(.offered)
            }
        } else if state.phase == "offer", let spot = state.spot {
            let c = intersectionCentre(spot.i, spot.j)
            if !open {
                offer.ring.vanish()
                state.phase = "idle"
                events.append(.withdrawn)
            } else if let taxi, hypot(taxi.x - c.x, taxi.z - c.z) < ARRIVE_RADIUS {
                offer.ring.vanish()
                state.phase = "run"
                state.clock = COLLECT_SECONDS
                state.collected = 0
                state.held = 0
                state.returned = 0
                state.thrown = 0
                // Santa two or three blocks from where the present was, clear of it and of the other marks.
                let corner = chooseOffer(taxi, [spot] + taken) ?? spot
                state.home = corner
                home.stand(corner.i, corner.j)
                // Aimed at the taxi, on a heading off the street grid so it reads as flying over the city.
                state.cx = taxi.x
                state.cz = taxi.z
                let a = rng.range(0, Double.pi * 2)
                state.dx = cos(a)
                state.dz = sin(a)
                state.yaw = -a
                state.s = -RUN_IN
                state.targets = chooseTargets(taxi.x, taxi.z)
                sleighUp = true
                events.append(.started(presents: state.targets.count))
            }
        }

        if state.phase == "run" {
            state.clock = max(0, state.clock - dt)
            // Throw on the pass, spread evenly over the stretch nearest the taxi.
            let n = state.targets.count
            let along = Int((((state.s + DROP_HALF) / (2 * DROP_HALF)) * Double(n)).rounded(.down))
            let due = min(n, along + (state.s >= -DROP_HALF ? 1 : 0))
            while state.thrown < due {
                throwPresent(presents[state.thrown], sleighAt(state.s), state.targets[state.thrown])
                state.thrown += 1
                events.append(.thrown(left: n - state.thrown))
            }
            if let taxi {
                for p in presents {
                    if (p.phase != "air" && p.phase != "rest") || p.y - ground(p.x, p.z) > 2.2 { continue }
                    if hypot(p.x - taxi.x, p.z - taxi.z) >= COLLECT_R { continue }
                    p.phase = "pop"
                    p.age = 0
                    state.collected += 1
                    state.held += 1
                    events.append(.collected(held: state.held, x: p.x, z: p.z))
                }
                let c = intersectionCentre(state.home!.i, state.home!.j)
                if state.held > 0 && hypot(taxi.x - c.x, taxi.z - c.z) < ARRIVE_RADIUS {
                    events.append(.returned(count: state.held, value: Double(state.held) * PRESENT_PAY))
                    state.returned += state.held
                    state.held = 0
                }
            }
            let lying = presents.contains { $0.phase == "air" || $0.phase == "rest" }
            if (state.thrown >= n && !lying && state.held == 0) || state.clock <= 0 {
                endRun()
                state.over = state.elapsed
                events.append(.finished(returned: state.returned, lost: state.thrown - state.returned, thrown: state.thrown))
            }
        }

        // The sleigh flies its pass whatever the event is doing, and is gone once it is well past.
        if sleighUp {
            state.s += SLEIGH_SPEED * dt
            sleigh = sleighAt(state.s)
            if state.s > RUN_IN * 1.6 { sleighUp = false }
        }
        for p in presents { step(p, dt) }
        write()
        if home.visible { home.step(state.elapsed) }
        if offer.visible { offer.step(state.elapsed) }
        return events
    }

    /// The present has been taken: the break's countdown holds.
    func active() -> Bool { state.phase == "run" }
    func offering() -> Bool { state.phase == "offer" }
    func offerAt() -> XZ? { state.phase == "offer" ? state.spot.map { cornerFor($0.i, $0.j) } : nil }
    /// Santa's corner while there are presents in the cab to hand back, for the "!" over him.
    func homeAt() -> XZ? { state.phase == "run" && state.held > 0 ? state.home.map { cornerFor($0.i, $0.j) } : nil }
    /// Where the edge arrow points: the nearest present still in the road, or Santa once the road is
    /// clear and the cab still has some aboard.
    func nextMark(_ taxi: XZ) -> XZ? { nearestPresent(taxi) ?? homeAt() }
    func nearestPresent(_ taxi: XZ) -> XZ? {
        var best: XZ? = nil
        var bestD = Double.infinity
        for p in presents where p.phase == "rest" || p.phase == "air" {
            let d = hypot(p.x - taxi.x, p.z - taxi.z)
            if d < bestD { bestD = d; best = XZ(x: p.x, z: p.z) }
        }
        return best
    }
    /// As the lunch rush's: the presents picked up, of all that fall, and once it is over the ones Santa got back.
    func timer() -> EventTimer? {
        let on = state.phase == "run"
        let since = state.elapsed - state.over, goal = state.targets.count
        guard on || since < KEPT_SECS else { return nil }
        return EventTimer(name: "Presents", left: state.clock, done: on ? state.collected : state.returned, goal: goal, mark: "present",
                          spent: !on && (state.returned == goal || since >= BUZZ_SECS))
    }
    func label() -> String? {
        state.phase == "run" ? "Presents · \(state.held) aboard" : nil
    }
    func seconds() -> Int? { state.phase == "run" ? Int(state.clock.rounded(.up)) : nil }
    func reset() {
        _ = update(0, nil, over: true)
        for p in presents { p.phase = "free" }
        sleighUp = false
        home.hideNow()
        write()
        state.elapsed = 0
        state.over = -Double.infinity
    }

    func instances() -> [String: InstanceSet] { ["santa-presents": paper, "santa-ribbons": ribbon] }

    /// The grafted group's nodes, found once.
    private struct Nodes {
        let offer: KitNode, present: KitNode?, home: KitNode, santa: KitNode?
        /// The block people who take the two Santas' places. Only the groups they stand in move.
        var figures: [Person] = []
        let sleigh: KitNode, tub: KitNode?, team: KitNode?, driver: KitNode?, pools: [KitNode]
        init?(_ kit: Kit) {
            guard let run = kit.node("santa-run"), let offer = kit.node("parcel", under: run),
                  let home = kit.node("parcel-dropoff", under: run), let sleigh = kit.node("santa-sleigh", under: run) else { return nil }
            self.offer = offer; self.home = home; self.sleigh = sleigh
            // `standingPresent`: the turning, hopping half is the group inside.
            present = kit.node("santa-offer-present", under: offer).flatMap { kit.children(of: $0).first }
            santa = kit.node("person", under: home)
            // sleigh.js `createSleigh`: one rig, holding the tub, the team and Santa in that order.
            let rig = kit.children(of: sleigh).first.map { kit.children(of: $0) } ?? []
            tub = rig.first
            team = rig.count > 1 ? rig[1] : nil
            driver = kit.node("person", under: sleigh)
            if !PEOPLE_CLASSIC {
                figures = [santa, driver].compactMap { node in
                    guard let node, let rig = kit.node("person-rig", under: node) else { return nil }
                    let figure = Person()
                    figure.setSanta(true)
                    figure.skin = BlockSkin(figure, kit: kit, rig: rig)
                    return figure
                }
            }
            pools = ["santa-presents", "santa-ribbons"].compactMap { kit.node($0, under: run) }
        }
    }
    private var nodes: Nodes? = nil
    /// Santa in the sleigh faces +X along with it.
    private static let DRIVER_YAW = Double.pi / 2

    func pose(kit: Kit) {
        if nodes == nil {
            nodes = Nodes(kit)
            if nodes == nil { return }
        }
        let n = nodes!, t = state.elapsed
        offer.pose(kit: kit, n.offer)
        n.present?.setEuler(0, t * 1.2, 0)
        n.present?.setPosition(0, 0.12 + 0.12 * abs(sin(t * 3)), 0)
        home.pose(kit: kit, n.home)
        n.santa?.setEuler(0, Double.pi / 4 + 0.25 * sin(t * 2), 0)
        n.sleigh.visible = sleighUp
        if sleighUp {
            n.sleigh.setPosition(sleigh.x, sleigh.y, sleigh.z)
            n.sleigh.setEuler(0, state.yaw, 0)
            let rock = 0.04 * sin(t * 2.3)
            n.team?.setPosition(0, 0.18 * sin(t * 9), 0)
            n.team?.setEuler(0, 0, 0.03 * sin(t * 9 + 1))
            n.tub?.setEuler(0, 0, rock)
            n.driver?.setEuler(0, SantaRun.DRIVER_YAW, rock, order: PEOPLE_CLASSIC ? "XYZ" : "YXZ")
        }
        let any = presents.contains { $0.phase != "free" }
        for p in n.pools { p.visible = any }
    }
}
