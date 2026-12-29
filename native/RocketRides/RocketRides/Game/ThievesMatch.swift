import Foundation

// Fare Thieves (src/thieves/match.js): two to four cabs, fewer riders than cabs, and a rider belongs to
// whoever is still holding them at the drop-off. The rules alone, with nothing drawn: tools/thievestrace
// plays whole rounds of it, and Game/ThievesMode.swift is what a player sees.
//
// Each cab is Joystick mode itself (`FreeDrive`) on a car of its own. Player one is the traffic's taxi;
// the rest are guests in traffic (`enterGuest`), so ambient cars queue behind all of them.

enum ThievesK {
    static let ROUND_SECONDS = 120.0
    static let COUNTDOWN = 3.0
    static let MAX_CABS = 4
    /// Any touch between two cabs fumbles whoever is aboard either of them (Tyler, 2026-12-26, after the
    /// first game on the TV: "you really have to hit another taxi hard … we should fumble on contact"), but
    /// not in this long after they got in, s, or a scrum passes one rider round on the spot.
    static let HOLD = 0.7
    static let BASE_FARE = 20
    static let STEAL_BONUS = 10
    static let PICKUP_R = 4.6
    static let DROP_R = 5.6
    // The fumble (Tyler, 2026-12-26: "kinda like a fumbled football"). The harder the hit the farther they
    // go, each bounce kicks off its own way, and they are a loose ball from the first one.
    static let FUMBLE_MIN = 9.0         // units they travel off a touch
    static let FUMBLE_MAX = 27.0        // and the hardest, a block and a bit
    static let FUMBLE_PER = 0.5         // units more for each u/s of closing speed
    static let FUMBLE_BOUNCES = 3       // the touch-downs, the last of which they stay on
    static let FUMBLE_G = 34.0
    static let FUMBLE_KEEP = 0.62       // of the way they were going, kept by a bounce
    static let FUMBLE_HOP = 0.58        // and of the way up
    static let FUMBLE_FAN = 0.6         // rad either side of the hit they set off
    static let FUMBLE_KINK = (0.35, 1.1)
    /// The island's edge, units past the ring road's centre line: nearer than the solo game's, whose
    /// camera follows one taxi out into the fog. Here one lost in it is lost to everybody.
    static let EDGE_REACH = 5.5
    static let FUMBLE_ROOM = 1.6        // clear of a wall, so a cab can always get to them
    static let CATCH_Y = 3.0
    static let ROOF = 2.2
    static let RESPAWN = 1.2
    static let LOCO_V = 24.2
    static let REHIT = 0.4
    static let BOUNCE = 0.45
    static let RAM_KICK = 0.35          // extra throw for the cab that was hit, of the closing speed
    static let RAM_STUN = 0.25
    static let STUN_V = 8.0             // what the other cab has to bring, u/s, to stun
    static let LAUNCH_EVERY = 1.5       // s between launch sounds of one cab
}

/// Ground to screen, any scale: the view never turns, so it is two dot products (y is down).
func thievesToScreen(_ dx: Double, _ dz: Double) -> ScreenXY {
    ScreenXY(x: (dx * CAM_RIGHT.x + dz * CAM_RIGHT.z) * 8, y: -(dx * CAM_UP.x + dz * CAM_UP.z) * VIEW_DIR.y * 8)
}

/// What a seat is holding down: a player's controller or a robot's. `loco` is the solo game's gas pedal,
/// flames and all, and is what every controller's gas is; `gas` alone is a robot taking a corner.
struct ThievesInput { var stick: StickVector? = nil; var gas = false, loco = false, brake = false }

struct ThievesSpot { var x: Double, z: Double; var i: Int, j: Int }

final class ThievesCab {
    let index: Int
    let car: Car
    let seat: (ThievesCab, Double) -> ThievesInput
    fileprivate(set) var drive: FreeDrive!
    fileprivate var hits: Collisions!
    fileprivate(set) var input = ThievesInput()
    fileprivate(set) var burning = false
    fileprivate var launched = -9.0
    fileprivate(set) var cash = 0, steals = 0, fares = 0
    var rider: ThievesRider?
    init(index: Int, car: Car, seat: @escaping (ThievesCab, Double) -> ThievesInput) { self.index = index; self.car = car; self.seat = seat }
    fileprivate func clear() { burning = false; launched = -9; cash = 0; rider = nil; steals = 0; fares = 0 }
}

final class ThievesRider {
    enum State { case off, wait, air, ride }
    let id: Int
    var state = State.off
    /// Seconds in this state.
    var t = 0.0
    var x = 0.0, z = 0.0, y = 0.0
    var vx = 0.0, vz = 0.0, vy = 0.0, hop = 0.0, spin = 0.0
    var bounces = 0
    var to = ThievesSpot(x: 0, z: 0, i: 0, j: 0)
    var fare = ThievesK.BASE_FARE
    weak var holder: ThievesCab?
    /// The cab that fumbled them, until somebody has them again.
    weak var lost: ThievesCab?
    /// Counts the people this has been: each new one wears a new look.
    var looks = -1
    init(id: Int) { self.id = id }
}

enum ThievesEvent {
    case bump(cab: ThievesCab, x: Double, z: Double, closing: Double)
    case ram(thief: ThievesCab, victim: ThievesCab, x: Double, z: Double, closing: Double)
    case steal(thief: ThievesCab, victim: ThievesCab, rider: ThievesRider, x: Double, z: Double, closing: Double)
    case call(ThievesRider)
    case bounce(ThievesRider, x: Double, z: Double)
    case pickup(cab: ThievesCab, rider: ThievesRider, back: Bool)
    case deliver(cab: ThievesCab, rider: ThievesRider, fare: Int, x: Double, z: Double)
    case loco(ThievesCab)
    case go, over
}

/// Where riders stand and are taken to: the game's own kerb corners at every junction with somewhere to
/// go, less the ones a building hides from the camera (src/thieves/spots.js).
func thievesSpots(_ net: RoadNet) -> [ThievesSpot] {
    net.nodes.compactMap { node in
        guard node.gi >= 0, node.gj >= 0, node.gi <= GRID_I, node.gj <= GRID_J,
              net.nodeByGrid(node.gi, node.gj) === node,
              Set(node.inbound.compactMap { net.laneById[$0]?.edge } + node.outbound.compactMap { net.laneById[$0]?.edge }).count >= 3,
              // A bent junction (the Y and the V) has moved off its lines, and its corner with it.
              jsHypot(node.x - lineX(node.gi), node.z - lineZ(node.gj)) <= 0.5,
              cornerSeen(node.gi, node.gj) else { return nil }
        let c = cornerFor(node.gi, node.gj)
        return ThievesSpot(x: c.x, z: c.z, i: node.gi, j: node.gj)
    }
}

/// What `FreeDrive` needs to know about the city, the same for every cab.
struct ThievesCity {
    var edges: [FreeEdge]
    var boxes: [FreeBox] = []
    var posts: [FreePost] = [], nudgePosts: [FreePost] = []
    var capsules: [FreeCapsule] = []
    var groundAt: (Double, Double) -> Double? = { _, _ in nil }
    var drawbridge: () -> FreeDrawbridge? = { nil }

    /// Off Data/game.json. The graveyard's wall stands as a solid: a hole in it is a solo run's.
    init(_ g: GameData) {
        edges = g.edges; posts = g.posts; nudgePosts = g.nudgePosts; capsules = g.capsules
        boxes = g.boxes + (g.graveWall?.freeBreakables().chunks.map(\.box) ?? [])
    }
}

final class ThievesMatch {
    enum Phase { case ready, play, over }
    private(set) var phase = Phase.ready
    /// Seconds left of the phase.
    private(set) var t = ThievesK.COUNTDOWN
    private(set) var cabs: [ThievesCab] = []
    private(set) var riders: [ThievesRider] = []
    private let traffic: Traffic
    private let net: RoadNet
    private let rng: Rng
    private let spots: [ThievesSpot]
    private let seconds: Double
    private var clock = 0.0
    private var events: [ThievesEvent] = []
    private var lastHit: [Int: Double] = [:]

    /// `seats`: one a cab. Nil where the road has no room for that many.
    init?(traffic: Traffic, net: RoadNet, rng: Rng, seats: [(ThievesCab, Double) -> ThievesInput], spots: [ThievesSpot],
          city: ThievesCity, seconds: Double = ThievesK.ROUND_SECONDS) {
        self.traffic = traffic; self.net = net; self.rng = rng; self.spots = spots; self.seconds = seconds
        for (index, seat) in seats.enumerated() {
            guard let car = index == 0 ? traffic.taxi
                    : traffic.enterGuest(near: XZ(x: 0, z: 0), isTruck: false, tries: 6, clearance: 6) else { leave(); return nil }
            cabs.append(ThievesCab(index: index, car: car, seat: seat))
        }
        for cab in cabs {
            let car = cab.car
            car.hp = TAXI_HP
            cab.drive = FreeDrive(taxi: car, stick: { [unowned cab] in cab.input.stick }, toScreen: thievesToScreen, live: { true },
                                  net: net, edges: city.edges, boxes: city.boxes, posts: city.posts, capsules: city.capsules,
                                  locoSpeed: { ThievesK.LOCO_V }, locoHeld: { [unowned cab] in cab.burning },
                                  gasHeld: { [unowned cab] in cab.input.gas || cab.input.loco }, drawbridge: city.drawbridge,
                                  groundAt: city.groundAt, edgeReach: ThievesK.EDGE_REACH, nearby: { [unowned traffic] in traffic.cars })
            cab.drive.nudgePosts = city.nudgePosts
            // The game's own cab-against-traffic collisions. A cab on another cab is this file's (`ram`).
            cab.hits = Collisions(traffic, taxi: car, hitType: true, against: { [unowned self] other in !self.cabs.contains { $0.car === other } })
            cab.hits.onBump { [unowned self, unowned cab] e in events.append(.bump(cab: cab, x: e.x, z: e.z, closing: e.closing)) }
        }
    }

    private func dist(_ ax: Double, _ az: Double, _ bx: Double, _ bz: Double) -> Double { jsHypot(ax - bx, az - bz) }

    /// Line the cabs up on roads near the middle of the map, a block or so apart.
    private func lineUp() {
        let lanes = net.lanes.filter { !$0.degenerate && $0.path.kind == "line" && $0.length > 9 }
            .map { (lane: $0, p: $0.path.at($0.length / 2)) }
            .sorted { jsHypot($0.p.x, $0.p.z) < jsHypot($1.p.x, $1.p.z) }
        var taken: [XZ] = []
        func put(_ car: Car, _ lane: Lane, _ p: XZ) {
            let node = net.nodeById[lane.to]!
            placeCar(car, net.dirOfLane(lane), node.gi, node.gj, lane.length / 2)
            car.x = p.x; car.z = p.z
        }
        for cab in cabs {
            let spot = lanes.first { s in taken.allSatisfy { dist(s.p.x, s.p.z, $0.x, $0.z) > 13 } } ?? lanes[cab.index]
            taken.append(spot.p)
            put(cab.car, spot.lane, spot.p)
            let t = spot.lane.path.tangentAt(spot.lane.length / 2)
            cab.car.stun = 0
            cab.car.free = true
            cab.drive.place(x: spot.p.x, z: spot.p.z, yaw: jsAtan2(-t.z, t.x), v: 0)
            cab.clear()
        }
        // Nobody starts the round parked inside a car: whatever is standing where a cab goes moves on.
        let cars = cabs.map(\.car)
        let ambient = traffic.cars.filter { c in !cars.contains { $0 === c } }
        for other in ambient where cars.contains(where: { dist($0.x, $0.z, other.x, other.z) < 7 }) {
            let free = lanes.filter { s in (cars + ambient).allSatisfy { $0 === other || dist($0.x, $0.z, s.p.x, s.p.z) > 9 } }
            if let to = free.last { put(other, to.lane, to.p) }
        }
    }

    /// A new rider: on a kerb as near as can be to the same distance from every cab, so nobody is handed
    /// it, and off to a drop-off two to four blocks on, so there is time to be robbed.
    private func call(_ rider: ThievesRider) {
        let n = Double(cabs.count)
        let mid = XZ(x: cabs.reduce(0) { $0 + $1.car.x } / n, z: cabs.reduce(0) { $0 + $1.car.z } / n)
        func busy(_ s: ThievesSpot) -> Bool {
            riders.contains { r in r !== rider && (dist(r.x, r.z, s.x, s.z) < 20 || (r.looks >= 0 && dist(r.to.x, r.to.z, s.x, s.z) < 14)) }
        }
        var best: (s: ThievesSpot, score: Double)?
        for s in spots where !busy(s) {
            let ds = cabs.map { dist($0.car.x, $0.car.z, s.x, s.z) }
            let lo = ds.min()!, hi = ds.max()!
            if lo < 16 { continue }
            let score = (hi - lo) + abs(dist(mid.x, mid.z, s.x, s.z) - 34) * 0.6 + rng.next() * 14
            if best == nil || score < best!.score { best = (s, score) }
        }
        let at = best?.s ?? rng.pick(spots)
        let far = spots.filter { let d = dist(at.x, at.z, $0.x, $0.z); return d > 45 && d < 88 && !busy($0) }
        rider.x = at.x; rider.z = at.z; rider.y = 0
        rider.to = far.isEmpty ? rng.pick(spots.filter { dist(at.x, at.z, $0.x, $0.z) > 30 }) : rng.pick(far)
        rider.fare = ThievesK.BASE_FARE
        rider.state = .wait
        rider.holder = nil
        rider.lost = nil
        rider.t = 0
        rider.looks += 1
        events.append(.call(rider))
    }

    func reset() {
        lineUp()
        // Always one fewer rider than cabs, up to two: somebody has to steal.
        riders = (0..<max(0, min(2, cabs.count - 1))).map { ThievesRider(id: $0) }
        for r in riders { call(r) }
        lastHit = [:]
        events = []
        phase = .ready
        t = ThievesK.COUNTDOWN
    }

    /// Out of the roof and down the road: which way they were hit, give or take, and as far as the hit was hard.
    private func spill(_ r: ThievesRider, _ from: ThievesCab, _ nx: Double, _ nz: Double, _ closing: Double) {
        let g = ThievesK.FUMBLE_G
        let reach = min(ThievesK.FUMBLE_MAX, ThievesK.FUMBLE_MIN + max(0, closing) * ThievesK.FUMBLE_PER)
        let up = 8 + min(9, closing * 0.3)
        // How long the whole thing takes, and so how fast they set off to cover `reach` in it.
        var vy = up, share = 1.0
        var time = (up + (up * up + 2 * g * ThievesK.ROOF).squareRoot()) / g
        for _ in 1..<ThievesK.FUMBLE_BOUNCES {
            vy *= ThievesK.FUMBLE_HOP
            share *= ThievesK.FUMBLE_KEEP
            time += (share * 2 * vy) / g
        }
        let a = jsAtan2(nz, nx) + rng.range(-ThievesK.FUMBLE_FAN, ThievesK.FUMBLE_FAN)
        let v = reach / time
        r.state = .air; r.t = 0; r.holder = nil; r.bounces = 0; r.spin = 0
        r.x = from.car.x; r.z = from.car.z; r.y = ThievesK.ROOF
        r.vx = cos(a) * v; r.vz = sin(a) * v; r.vy = up; r.hop = up
        from.rider = nil
    }

    /// One step of a loose rider: a bouncing ball that walls send back.
    private func tumble(_ r: ThievesRider, _ dt: Double) {
        let roads = cabs[0].drive.collider!
        let ROOM = ThievesK.FUMBLE_ROOM
        let room = roads.distance(r.x, r.z)
        let x = r.x + r.vx * dt, z = r.z + r.vz * dt
        let next = roads.distance(x, z)
        if next < ROOM && next < room {
            let e = 0.2
            var gx = roads.distance(r.x + e, r.z) - roads.distance(r.x - e, r.z)
            var gz = roads.distance(r.x, r.z + e) - roads.distance(r.x, r.z - e)
            let h = jsHypot(gx, gz), l = h != 0 ? h : 1
            gx /= l; gz /= l
            let into = r.vx * gx + r.vz * gz
            if into < 0 { r.vx -= 1.8 * into * gx; r.vz -= 1.8 * into * gz }
            // Knocked out over a kerb already too tight for a cab: walked back out to where one fits.
            if room < ROOM { r.x += gx * 8 * dt; r.z += gz * 8 * dt }
        } else { r.x = x; r.z = z }
        r.vy -= ThievesK.FUMBLE_G * dt
        r.y += r.vy * dt
        r.spin += dt * (5 + jsHypot(r.vx, r.vz) * 0.5)
        if r.y > 0 { return }
        r.y = 0
        r.bounces += 1
        events.append(.bounce(r, x: r.x, z: r.z))
        // A last touch-down somewhere a cab cannot go is not the last one.
        if r.bounces >= ThievesK.FUMBLE_BOUNCES && roads.distance(r.x, r.z) >= ROOM - 0.4 {
            r.state = .wait
            r.t = 0
            return
        }
        let kink = rng.range(ThievesK.FUMBLE_KINK.0, ThievesK.FUMBLE_KINK.1) * (rng.chance(0.5) ? 1 : -1)
        let c = cos(kink) * ThievesK.FUMBLE_KEEP, s = sin(kink) * ThievesK.FUMBLE_KEEP
        (r.vx, r.vz) = (r.vx * c - r.vz * s, r.vx * s + r.vz * c)
        r.hop *= ThievesK.FUMBLE_HOP
        r.vy = max(3, r.hop)
    }

    private func ram(_ a: ThievesCab, _ b: ThievesCab) {
        if airborneHeight(a.car) > 1 || airborneHeight(b.car) > 1 { return }
        if abs(a.car.x - b.car.x) > 6 || abs(a.car.z - b.car.z) > 6 { return }
        guard let pen = penetration(a.car, b.car) else { return }
        let (nx, nz, depth) = (pen.nx, pen.nz, pen.depth)        // from a into b
        let va = a.drive.velocity(), vb = b.drive.velocity()
        let inA = va.x * nx + va.z * nz                          // a's speed into b
        let inB = -(vb.x * nx + vb.z * nz)                       // b's into a
        let closing = inA + inB
        let key = a.index * 4 + b.index
        let fresh = clock - (lastHit[key] ?? -9) > ThievesK.REHIT
        lastHit[key] = clock
        var ja = 0.0, jb = 0.0
        if closing > 0 {
            // Equal weights, a springy knock, and a cartoon extra for whoever was hit rather than hitting.
            let j = (closing * (1 + ThievesK.BOUNCE)) / 2
            let extra = fresh && closing > 4 ? closing * ThievesK.RAM_KICK : 0
            ja = j + (inB > inA ? extra : 0)
            jb = j + (inA >= inB ? extra : 0)
        }
        a.drive.shove(-nx * depth / 2, -nz * depth / 2, va.x - nx * ja, va.z - nz * ja)
        b.drive.shove(nx * depth / 2, nz * depth / 2, vb.x + nx * jb, vb.z + nz * jb)
        fumble(a, b, nx, nz, closing, struck: inB > inA, pen.cx, pen.cz)
        fumble(b, a, -nx, -nz, closing, struck: inA >= inB, pen.cx, pen.cz)
        if !fresh || closing < 3 { return }
        let aHits = inA >= inB
        let thief = aHits ? a : b, victim = aHits ? b : a
        let bring = aHits ? inA : inB, own = aHits ? inB : inA
        events.append(.ram(thief: thief, victim: victim, x: pen.cx, z: pen.cz, closing: closing))
        if bring >= ThievesK.STUN_V && bring > own { victim.car.stun = max(victim.car.stun, ThievesK.RAM_STUN) }
    }

    /// Whoever is aboard `cab` is knocked loose by `other`, which lies along (nx, nz) from it. Struck, they
    /// go away from the hit; having done the striking, they carry on over the front.
    private func fumble(_ cab: ThievesCab, _ other: ThievesCab, _ nx: Double, _ nz: Double, _ closing: Double, struck: Bool,
                        _ x: Double, _ z: Double) {
        // The cabs roll on for a moment after the whistle, and a steal then would break a tie.
        guard phase == .play, let rider = cab.rider, rider.t >= ThievesK.HOLD else { return }
        let s: Double = struck ? -1 : 1
        spill(rider, cab, nx * s, nz * s, closing)
        rider.fare += ThievesK.STEAL_BONUS
        other.steals += 1
        rider.lost = cab
        events.append(.steal(thief: other, victim: cab, rider: rider, x: x, z: z, closing: closing))
    }

    private func stepRiders(_ dt: Double) {
        for r in riders {
            r.t += dt
            if r.state == .off {
                if r.t > ThievesK.RESPAWN { call(r) }
                continue
            }
            if r.state == .air { tumble(r, dt) }
            if r.state == .wait || (r.state == .air && r.bounces > 0 && r.y < ThievesK.CATCH_Y) {
                var near: (c: ThievesCab, d: Double)?
                for c in cabs where c.rider == nil && airborneHeight(c.car) <= 1 {
                    let d = dist(c.car.x, c.car.z, r.x, r.z)
                    if d < ThievesK.PICKUP_R && (near == nil || d < near!.d) { near = (c, d) }
                }
                if let c = near?.c {
                    let back = r.lost === c
                    r.state = .ride; r.t = 0; r.holder = c; r.lost = nil
                    c.rider = r
                    events.append(.pickup(cab: c, rider: r, back: back))
                }
                continue
            }
            if r.state == .ride, let cab = r.holder {
                r.x = cab.car.x; r.z = cab.car.z
                if dist(r.x, r.z, r.to.x, r.to.z) < ThievesK.DROP_R && airborneHeight(cab.car) < 1 {
                    cab.cash += r.fare
                    cab.fares += 1
                    cab.rider = nil
                    events.append(.deliver(cab: cab, rider: r, fare: r.fare, x: r.to.x, z: r.to.z))
                    r.state = .off; r.t = 0; r.holder = nil
                }
            }
        }
    }

    func update(_ dt: Double) {
        clock += dt
        t -= dt
        if phase == .ready && t <= 0 {
            phase = .play
            t = seconds
            events.append(.go)
        } else if phase == .play && t <= 0 {
            phase = .over
            t = 0
            events.append(.over)
        }
        let play = phase == .play
        for cab in cabs {
            let car = cab.car
            car.stun = max(0, car.stun - dt)
            cab.input = play ? cab.seat(cab, dt) : ThievesInput(brake: phase == .over)
            // Bottomless, as the solo game's is: a tank of it ran dry in 2.4 s and read as a broken button.
            let was = cab.burning
            cab.burning = cab.input.loco && !cab.input.brake
            if cab.burning && !was && clock - cab.launched > ThievesK.LAUNCH_EVERY { cab.launched = clock; events.append(.loco(cab)) }
            car.boost = cab.burning
            car.braking = cab.input.brake
            car.hp = TAXI_HP                    // traffic dents nobody in a two minute round
            cab.drive.update(dt)
        }
        for a in 0..<cabs.count { for b in (a + 1)..<max(a + 1, cabs.count) { ram(cabs[a], cabs[b]) } }
        traffic.update(dt)
        for cab in cabs { cab.hits.update(dt) }
        if play { stepRiders(dt) }
    }

    /// Take the cabs that are not the taxi off the road, so another match can be made on the same traffic.
    func leave() {
        for cab in cabs where cab.index > 0 { traffic.retireGuest(cab.car) }
    }

    /// What happened since the last call: rams, steals, pickups, deliveries.
    func drain() -> [ThievesEvent] { defer { events = [] }; return events }
    /// The goals on the board: each waiting or tumbling rider, and each carried rider's drop-off.
    func goals() -> [XZ] {
        riders.filter { $0.state != .off }.map { $0.state == .ride ? XZ(x: $0.to.x, z: $0.to.z) : XZ(x: $0.x, z: $0.z) }
    }
    /// Best first. Equal cash is a tie, whatever order they come in.
    func standing() -> [ThievesCab] { cabs.sorted { $0.cash != $1.cash ? $0.cash > $1.cash : $0.steals != $1.steals ? $0.steals > $1.steals : $0.index < $1.index } }
}
