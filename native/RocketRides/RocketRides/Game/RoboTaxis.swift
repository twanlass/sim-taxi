import Foundation
import simd

// game/robotaxi.js: the robo-taxis, the driverless cabs that take the taxi's riders. Each is a guest
// in the traffic with `car.robo` set, drawn here through `wearSkin`. While its seat is empty it
// drives at the waiting rider it can reach soonest by road; if it stands at their corner first the
// rider gets in (`fares.steal`) and is driven to their drop-off. Ramming one stands it down for
// DOWN_SECONDS and pops the rider aboard out onto the nearest free kerb (`fares.robotSpill`).
//
//   off / hunt / board / ride / drop / down / leaving, as the web's file describes them.
//
// The default path only: Arcade's shifts bring them (`shiftFleet`), nothing in Story does. Not
// ported: the claim ring under a marked rider (never drawn in the race, where the rider's own disc
// turns cyan) and the spawn beside a rider for the first lock's follow-cam (`?lockbeat=`, off by
// default), whose draws from the stream are only ever made under it.

enum RoboK {
    /// ROBO_COUNT: how many are about outside the race.
    static let COUNT = 2
    /// RACE: the rider race's fleet, the drop-offs each comes on after, and how they drive.
    static let RACE_COUNT = 3
    static let RACE_RAMP = [1, 4, 8]
    static let RACE_PACE = 0.78 / 0.55
    static let RACE_DWELL = STOP_DWELL
    /// DOWN_SECONDS: how long a ram stands one down.
    static let DOWN_SECONDS = 10.0
    /// BALL_R and ROBO_SCALE (geometry/robotaxi.js).
    static let BALL_R = 0.5
    static let SCALE = 1.18
    /// main.js ROBO_LINE_HALF, ROBO_LINE_OPACITY: the thin route line each one draws.
    static let LINE_HALF = 0.25
    static let LINE_OPACITY = 0.7
    /// PALETTE.roboDown (palette.js); `roboGlow` is UrgencyPalette's.
    static let DOWN_HEX = "#FF8A1F"
}

/// SHIFT_ROBOS: they roll out at shift `from`, and every shift after brings one more and makes them
/// all quicker and shorter at the all-way stops.
enum SHIFT_ROBOS {
    static let from = 4, max = 4
    static let paceStep = 0.12, paceMax = 1.8, dwellStep = 0.15, dwellMin = 0.4
}
struct ShiftFleet { var count: Int; var pace: Double; var dwell: Double }
/// How many robo-taxis shift `n` has out, and how they drive.
func shiftRobos(_ n: Int) -> ShiftFleet {
    let past = n - SHIFT_ROBOS.from
    if past < 0 { return ShiftFleet(count: 0, pace: RoboK.RACE_PACE, dwell: RoboK.RACE_DWELL) }
    return ShiftFleet(count: min(SHIFT_ROBOS.max, 1 + past),
                      pace: min(SHIFT_ROBOS.paceMax, RoboK.RACE_PACE + SHIFT_ROBOS.paceStep * Double(past)),
                      dwell: RoboK.RACE_DWELL * max(SHIFT_ROBOS.dwellMin, 1 - SHIFT_ROBOS.dwellStep * Double(past)))
}

private let DOWN_BLINK = 0.5
private let SPARK_EVERY = 0.45
private let LURCH_ROLL = 0.16
private let LURCH_TWITCH = 0.06
private let LURCH_STIFF = 260.0
private let LURCH_DAMP = 9.0
private let DROP_HOLD = 1.6
private let ENTER_GAP = 8.0
private let ROBO_RESPAWN_WAIT = 25.0
private let BOARD_HOLD = BOARD_SECONDS + 0.4
private let ROBO_FADE_TIME = 0.8
private let DOOR_OPEN = 1.25
private let DOOR_BOARD_FROM = 0.3 * BOARD_SECONDS
private let DOOR_BOARD_TO = 0.6 * BOARD_SECONDS
private let DOOR_SHUT = 0.25
private let DOOR_DROP_OPEN = 0.25
private let DOOR_DROP_SHUT_AT = 1.1

/// What `guestWreck` hands the crash: the shell where it stood. A wreck's lamps are dark.
final class RoboWreck: GuestWreck {}

/// One robo-taxi: its state, its rig, and its place on the crash replay's tape.
final class RoboTaxi: TapedGuest {
    let k: Int
    fileprivate(set) var car: Car? = nil
    fileprivate(set) var phase = "off"
    /// Seconds in the current phase.
    fileprivate(set) var t = 0.0
    /// The rider it is after.
    fileprivate(set) var target: Fare? = nil
    fileprivate(set) var ride: FareRide? = nil
    fileprivate var arrived = false
    fileprivate(set) var goal: XZ? = nil
    fileprivate(set) var claimedAt = 0.0
    fileprivate(set) var fade = 0.0
    fileprivate var fading = 0.0
    fileprivate(set) var wait: Double
    fileprivate var resume = "hunt"
    fileprivate(set) var down = 0.0
    fileprivate var sparkIn = 0.0
    fileprivate(set) var lurch = 0.0
    fileprivate var lurchV = 0.0, lurchSide = 1.0, twitch = 0.0
    fileprivate var door = (side: 0, angle: 0.0)
    fileprivate var roll = 0.0
    fileprivate var lastPos: SIMD3<Double>? = nil

    // The rig: the group the skin poses, and what moves inside it.
    fileprivate(set) var rigPosition = SIMD3<Double>(0, 0, 0)
    fileprivate(set) var rigQuaternion = identityQ
    fileprivate(set) var shellVisible = false
    /// The four balls in `roboWheelAnchors`' order, each `rotation` (0, steer, roll) in 'YZX'.
    fileprivate(set) var wheelQ = [SIMD4<Double>](repeating: identityQ, count: 4)
    fileprivate let steers: [Bool]
    /// The gull-wing doors' opening, the -z flank's then the +z's; 0 is shut, and hidden.
    fileprivate(set) var doorAngle = [0.0, 0.0]
    fileprivate(set) var lampHex = UrgencyPalette.roboGlow
    fileprivate(set) var glowLevel = 1.0, bandLevel = 1.0
    fileprivate(set) var pieVisible = false
    fileprivate(set) var piePosition = SIMD3<Double>(0, 0, 0)
    fileprivate(set) var lastWreck: RoboWreck? = nil

    fileprivate let group: KitNode?, shell: KitNode?, body: KitNode?, glow: KitNode?, band: KitNode?, pie: KitNode?
    fileprivate let wheels: [KitNode], hinges: [KitNode], gaps: [KitNode], faders: [KitNode]
    private let painter: GuestWreckPainter?
    var kitGroup: KitNode? { group }

    /// `rig` is the kit's group and pie for this one; the parts under the group carry no names on the
    /// web, so they are taken in the order `createRoboTaxiMesh` adds them: the body, the lamps, four
    /// balls, the belly band, then the two flanks (each a hinge holding the panel, and the gap).
    fileprivate init(k: Int, wait: Double, kit: Kit?, rig: (group: KitNode, pie: KitNode?)?) {
        self.k = k; self.wait = wait
        let g = rig?.group
        let sh = g.flatMap { kit?.children(of: $0).first }
        let parts = sh.flatMap { kit?.children(of: $0) } ?? []
        let whole = parts.count >= 9
        group = g; shell = sh; pie = rig?.pie
        body = whole ? parts[0] : nil
        glow = whole ? parts[1] : nil
        wheels = whole ? Array(parts[2...5]) : []
        band = whole ? parts[6] : nil
        let flanks = whole ? parts[7...8].map { kit!.children(of: $0) } : []
        hinges = flanks.compactMap { $0.first }
        gaps = flanks.compactMap { $0.count > 1 ? $0[1] : nil }
        let panels = hinges.compactMap { kit!.children(of: $0).first }
        faders = whole ? [parts[0], parts[1]] + wheels + [parts[6]] + panels + gaps : []
        // `roboWheelAnchors`: the front pair (+x) steers.
        steers = wheels.isEmpty ? [false, false, true, true] : wheels.map { $0.rest.position.x > 0 }
        painter = GuestWreckPainter(kit: kit, group: g, shell: sh, hidden: [glow, band].compactMap { $0 })
    }
    var bound: Bool { !faders.isEmpty && pie != nil }

    /// `skinFor(robo)`: the traffic's render pass hands the pose here in place of an instance.
    fileprivate func skin(_ pos: SIMD3<Double>, _ quat: SIMD4<Double>, _ car: Car) {
        rigPosition = pos
        rigQuaternion = lurch == 0 ? quat : multiplyQuaternions(quat, streetAxisAngle(SIMD3(1, 0, 0), lurch))
        let moved = lastPos.map { min(simd_length(pos - $0), 1) } ?? 0
        lastPos = pos
        roll -= (car.v < 0 ? -1 : 1) * moved / (RoboK.BALL_R * RoboK.SCALE)
        for n in wheelQ.indices { wheelQ[n] = streetQuat(0, steers[n] ? car.wheelAngle : 0, roll, order: "YZX") }
    }

    /// `wreckFor(robo)`: the shell where it stands, for the crash to keep; the live one hides.
    fileprivate func wreck() -> RoboWreck {
        let w = RoboWreck(position: rigPosition, quaternion: rigQuaternion)
        shellVisible = false
        lastWreck = w
        return w
    }

    /// Which flank of the pod faces world point `p`: +1 its +z flank, -1 the other.
    fileprivate func sideToward(_ p: XZ) -> Int {
        let q = rigQuaternion
        return applyQuaternion(SIMD3(p.x, 0, p.z) - rigPosition, SIMD4(-q.x, -q.y, -q.z, q.w)).z < 0 ? -1 : 1
    }

    /// geometry/robotaxi.js `setDoor`.
    fileprivate func setDoor(_ side: Int, _ angle: Double) {
        for (n, s) in [-1, 1].enumerated() { doorAngle[n] = s == side && angle > 0 ? angle : 0 }
    }

    /// What the web writes to its objects each frame. `clock` drives the belly band's chase.
    fileprivate func pose(_ clock: Double) {
        group?.streetSet(position: rigPosition)
        group?.streetSet(quaternion: rigQuaternion)
        group?.streetSet(scale: SIMD3(repeating: RoboK.SCALE))
        shell?.visible = shellVisible
        for (n, w) in wheels.enumerated() { w.streetSet(quaternion: wheelQ[n]) }
        for (n, hinge) in hinges.enumerated() {
            let open = doorAngle[n] > 0
            hinge.visible = open
            hinge.setScale(open ? 1 : 0)
            if open { hinge.setEuler(-doorAngle[n], 0, 0) }
            if n < gaps.count { gaps[n].visible = open; gaps[n].setScale(open ? 1 : 0) }
        }
        let lamp = hexLinear(lampHex)
        glow?.visible = true
        glow?.materialColor = lamp * Float(glowLevel)
        if let band {
            band.visible = true
            band.materialColor = lamp * Float(bandLevel)
            band.shade = ShaderFX.EFFECT
            band.params[0] = SIMD4(ShaderFX.Kind.roboBand.rawValue, Float(clock.truncatingRemainder(dividingBy: 1 / 0.45)), 0, 0)
        }
        for part in faders { part.dissolve = true; part.opacity = Float(fade) }
        if let pie {
            pie.visible = pieVisible
            pie.streetSet(position: piePosition)
            pie.fill = 0                       // `setFill(1)`: always full
        }
        // The wreck's clone is the live group posed as it; the group's own scale rides on the pose.
        if painter?.pose(lastWreck) == true, let g = group { g.scale *= Float(RoboK.SCALE) }
    }

    var tapeRoot: AnyObject { group ?? self }
    private(set) lazy var tapeParts: [GuestTapePart] = {
        var out: [GuestTapePart] = [
            .pose({ [unowned self] in rigPosition }, { [unowned self] in rigPosition = $0 },
                  { [unowned self] in rigQuaternion }, { [unowned self] in rigQuaternion = $0 }),
            .shown({ [unowned self] in shellVisible }, { [unowned self] in shellVisible = $0 }),
        ]
        for n in wheelQ.indices {
            out.append(GuestTapePart(quaternion: { [unowned self] in wheelQ[n] }, setQuaternion: { [unowned self] in wheelQ[n] = $0 }))
        }
        for n in doorAngle.indices {
            out.append(.turn(0, { [unowned self] in -doorAngle[n] }, { [unowned self] in doorAngle[n] = max(0, -$0) }))
        }
        return out
    }()
}

final class RoboTaxis {
    struct State { var stolen = 0, delivered = 0, spilled = 0; var clock = 0.0 }
    struct Options {
        /// True while nothing should come on.
        var blocked: () -> Bool = { false }
        /// `-robotaxi soon`: on the map from the start, the whole race fleet, no ramp.
        var soon = false
        var race: () -> Bool = { false }
        /// The ride share's fleet and gap (Game/RideShare.swift), for a race with no shift.
        var fleetSize: (() -> Int)? = nil
        var spawnGap: (() -> Double)? = nil
        var onDelivered: (RoboTaxi) -> Void = { _ in }
        /// A shower as one goes down (`true`), then a pop every half second or so.
        var onSpark: (Car, Bool) -> Void = { _, _ in }
        /// The shift's own count and drive, or nil when no shift is running.
        var shiftFleet: () -> ShiftFleet? = { nil }
        /// Off duty between shifts: nobody is theirs to take, so they cruise.
        var offDuty: () -> Bool = { false }
    }
    let robos: [RoboTaxi]
    private(set) var state = State()
    private let rng: Rng
    private let traffic: Traffic
    private let fares: FareSystem
    private let o: Options

    /// `createRoboTaxis`. The kit holds each rig as a top-level `robotaxi` group followed by its claim
    /// ring and its pie, both unnamed; the ones past what the bake has are cloned off the first.
    init(kit: Kit?, rng: Rng, traffic: Traffic, fares: FareSystem, options: Options) {
        self.rng = rng; self.traffic = traffic; self.fares = fares; o = options
        let built = max(RoboK.COUNT, RoboK.RACE_COUNT, SHIFT_ROBOS.max)
        var rigs: [(group: KitNode, pie: KitNode?)] = []
        if let kit {
            for (at, i) in kit.roots.enumerated() where kit.nodes[i].name == "robotaxi" && rigs.count < built {
                let after = kit.roots[(at + 1)...].prefix(2).map { kit.nodes[$0] }
                let pie = after.count == 2 && after.allSatisfy({ $0.name.isEmpty && $0.type == "Mesh" }) ? after[1] : nil
                rigs.append((kit.nodes[i], pie))
            }
            if let first = rigs.first {
                while rigs.count < built { rigs.append((kit.clone(first.group), first.pie.map { kit.clone($0) })) }
            }
        }
        let soon = options.soon
        robos = (0..<built).map { k in
            RoboTaxi(k: k, wait: soon ? 1 + Double(k) * 3 : Double(k) * ENTER_GAP, kit: kit, rig: k < rigs.count ? rigs[k] : nil)
        }
        pose()
    }
    /// The rigs the kit could not dress, for the app's log.
    var missing: Int { robos.filter { !$0.bound }.count }

    private func shiftNow() -> ShiftFleet? { o.race() ? o.shiftFleet() : nil }
    private func fleet() -> Int {
        if !o.race() { return RoboK.COUNT }
        if o.soon { return RoboK.RACE_COUNT }
        if let s = shiftNow() { return min(robos.count, s.count) }
        if let f = o.fleetSize { return min(robos.count, f()) }
        return RoboK.RACE_RAMP.filter { fares.state.delivered >= $0 }.count
    }
    private func respawnWait() -> Double { o.race() ? o.spawnGap?() ?? ROBO_RESPAWN_WAIT : ROBO_RESPAWN_WAIT }
    private func surplus(_ robo: RoboTaxi) -> Bool {
        o.race() && (o.fleetSize != nil || shiftNow() != nil) && !o.soon && robo.k >= fleet()
    }

    @discardableResult private func spawn(_ robo: RoboTaxi) -> Bool {
        let riders = fares.stealable()
        let near: XZ
        if riders.isEmpty { near = randomJunction().at } else { near = kerbFor(rng.pick(riders)) }
        guard let car = traffic.enterGuest(near: near, isTruck: false) else { return false }
        car.robo = true
        if o.race() {
            let shift = shiftNow()
            car.roboPace = shift?.pace ?? RoboK.RACE_PACE
            car.roboDwell = shift?.dwell ?? RoboK.RACE_DWELL
        }
        car.v = ROBO_SPEED * (car.roboPace ?? 1)
        car.prevV = car.v
        car.route = []
        traffic.wearSkin(car, { [unowned robo] p, q, c in robo.skin(p, q, c) }, robo.tapeRoot)
        car.guestWreck = { [unowned robo] in robo.wreck() }
        car.guestMend = { [unowned robo] in robo.lastWreck = nil; robo.shellVisible = true }
        robo.lastWreck = nil      // one group: a new car takes it back from a wreck still lying
        robo.car = car
        robo.rigPosition = SIMD3(car.x, 0, car.z)
        robo.shellVisible = true
        robo.fade = 0
        robo.fading = 1
        setPhase(robo, "hunt")
        return true
    }

    private func randomJunction() -> (at: XZ, i: Int, j: Int) {
        let n = rng.pick(traffic.net.nodes.filter { $0.gi >= 0 })     // `n.gi != null`: RoadNet loads a null as -1
        return (XZ(x: lineX(n.gi), z: lineZ(n.gj)), n.gi, n.gj)
    }

    private func dropRoute(_ car: Car) { car.route = []; car.routeConsumed = false }
    private func setPhase(_ robo: RoboTaxi, _ phase: String) {
        robo.phase = phase
        robo.t = 0
        robo.target = nil
        robo.arrived = false
        robo.goal = nil
        if let car = robo.car { dropRoute(car) }
    }

    /// The rider this one can reach soonest, by road, that no other has claimed. They never turn round.
    private func choose(_ robo: RoboTaxi, _ car: Car) -> Fare? {
        let taken = robos.filter { $0 !== robo }.compactMap { $0.target }
        var best: Fare? = nil
        var bestLegs = Int.max
        var bestD = Double.infinity
        for fare in fares.stealable() where !taken.contains(where: { $0 === fare }) {
            let legs = findRoute(planOrigin(car), (fare.pickup.i, fare.pickup.j), .service)?.count ?? Int.max
            let kerb = kerbFor(fare)
            let d = hypot(kerb.x - car.x, kerb.z - car.z)
            if legs < bestLegs || (legs == bestLegs && d < bestD) { bestLegs = legs; bestD = d; best = fare }
        }
        return best
    }

    /// Re-plan only once it has run out of route, never per frame.
    private func steer(_ car: Car, _ i: Int, _ j: Int) {
        if !car.route.isEmpty { return }
        if let route = findRoute(planOrigin(car), (i, j), .service), !route.isEmpty {
            car.route = route
            car.routeConsumed = false
        }
    }
    private func wander(_ robo: RoboTaxi, _ car: Car) {
        if !car.route.isEmpty { return }
        let to = randomJunction()
        robo.goal = to.at
        steer(car, to.i, to.j)
    }
    private func letGo(_ robo: RoboTaxi, _ car: Car) {
        robo.target = nil
        dropRoute(car)
        car.roadblock = 0
        robo.arrived = false
    }

    private func hunt(_ robo: RoboTaxi, _ car: Car, _ dt: Double) {
        // A claim lapses when the rider leaves the board any way at all.
        if let t = robo.target, !fares.stealable().contains(where: { $0 === t }) { letGo(robo, car) }
        if o.offDuty() {
            if robo.target != nil { letGo(robo, car) }
            wander(robo, car)
            return
        }
        if robo.target == nil {
            robo.target = choose(robo, car)
            if robo.target != nil { robo.claimedAt = state.clock }
        }
        guard let fare = robo.target else { wander(robo, car); return }
        robo.goal = kerbFor(fare)
        if stoppedAt(robo, car, fare.pickup.i, fare.pickup.j) {
            if let ride = fares.steal(fare, car) {
                robo.door.side = robo.sideToward(kerbFor(fare))
                robo.target = nil
                robo.arrived = false
                robo.ride = ride
                state.stolen += 1
                robo.phase = "board"
                robo.t = 0
            }
            return
        }
        robo.t += dt
    }

    /// Drive at junction (i, j) and stop at its hold line; true once standing there.
    private func stoppedAt(_ robo: RoboTaxi, _ car: Car, _ i: Int, _ j: Int) -> Bool {
        let left = car.lane.length - car.s
        if !robo.arrived {
            robo.arrived = car.state == "drive" && car.i == i && car.j == j && left - stopDistance(car.v) < STOP_SETBACK + 1
        }
        if !robo.arrived { steer(car, i, j); return false }
        car.roadblock = .infinity
        return car.v < 0.1
    }

    private func rideOn(_ robo: RoboTaxi, _ car: Car) {
        guard let ride = robo.ride else { return }
        let (i, j) = (ride.dropoff.i, ride.dropoff.j)
        let kerb = cornerFor(i, j)
        robo.goal = kerb
        if !stoppedAt(robo, car, i, j) { return }
        fares.robotDropoff(ride, car)
        robo.door.side = robo.sideToward(kerb)
        robo.ride = nil
        robo.phase = "drop"
        robo.t = 0
        state.delivered += 1
        o.onDelivered(robo)
    }

    /// The door's angle for this frame, off the phase clock.
    private func doorAngle(_ robo: RoboTaxi) -> Double {
        let t = robo.t
        func ease(_ u: Double) -> Double { 1 - (1 - u) * (1 - u) }
        func shut(_ since: Double) -> Double { let u = max(0, 1 - since / DOOR_SHUT); return DOOR_OPEN * (u * u) }
        if robo.phase == "board" {
            if t < DOOR_BOARD_FROM { return 0 }
            if t < BOARD_SECONDS { return DOOR_OPEN * ease(min(1, (t - DOOR_BOARD_FROM) / (DOOR_BOARD_TO - DOOR_BOARD_FROM))) }
            return shut(t - BOARD_SECONDS)
        }
        if robo.phase == "drop" {
            if t < DOOR_DROP_SHUT_AT { return DOOR_OPEN * ease(min(1, t / DOOR_DROP_OPEN)) }
            return shut(t - DOOR_DROP_SHUT_AT)
        }
        return 0
    }

    /// Rammed: stand still for DOWN_SECONDS, letting go of any claim and any rider.
    @discardableResult func disable(_ car: Car, seconds: Double = RoboK.DOWN_SECONDS) -> Bool {
        guard let robo = robos.first(where: { $0.car === car }), !car.crashed || car.flat, robo.phase != "off", robo.phase != "leaving" else { return false }
        // Hit again while down: the clock starts over.
        if robo.phase != "down" { robo.resume = robo.ride != nil ? "ride" : "hunt" }
        if let ride = robo.ride, fares.robotSpill(ride, car, traffic.taxi) != nil {
            robo.ride = nil
            robo.resume = "hunt"
            state.spilled += 1
        }
        robo.phase = "down"
        robo.t = 0
        robo.down = seconds
        robo.target = nil
        robo.arrived = false
        robo.sparkIn = SPARK_EVERY
        robo.lurchSide = rng.chance(0.5) ? 1 : -1
        robo.lurchV += robo.lurchSide * 2.5
        o.onSpark(car, true)
        dropRoute(car)
        car.roadblock = .infinity
        return true
    }

    private func downTick(_ robo: RoboTaxi, _ car: Car, _ dt: Double) {
        // Under the monster wheels it is down for as long as it is flat, and off as it pops up.
        if !car.flat { robo.down -= dt }
        robo.sparkIn -= dt
        if robo.sparkIn <= 0 {
            robo.sparkIn = SPARK_EVERY * (0.5 + rng.next())
            robo.twitch = LURCH_TWITCH * (0.5 + rng.next())
            o.onSpark(car, false)
        }
        if robo.down > 0 { return }
        robo.down = 0
        car.roadblock = 0
        setPhase(robo, robo.resume)
    }

    /// One too many: fade out where it is, then off the road.
    private func leave(_ robo: RoboTaxi, _ car: Car) {
        robo.target = nil
        dropRoute(car)
        robo.phase = "leaving"
        robo.fading = -1
    }
    private func retire(_ robo: RoboTaxi) {
        traffic.retireGuest(robo.car)
        robo.car = nil
        robo.phase = "off"
        robo.fading = 0
        robo.shellVisible = false
        robo.wait = respawnWait()
    }

    /// After `traffic.update` (main.js L10427): the skins are posed by it.
    func update(_ dt: Double) {
        state.clock += dt
        let shift = shiftNow()
        for robo in robos {
            if let shift, let car = robo.car, !car.crashed {
                car.roboPace = shift.pace
                car.roboDwell = shift.dwell
            }
            // The taxi wrote it off: the wreck path has the body, another one comes along later.
            if let car = robo.car, car.crashed, !car.flat {
                if let ride = robo.ride {
                    if fares.robotSpill(ride, car, traffic.taxi) != nil { state.spilled += 1 } else { fares.robotLose(ride) }
                }
                robo.ride = nil
                robo.car = nil
                robo.target = nil
                robo.phase = "off"
                robo.wait = respawnWait()
                robo.down = 0
            }
            if robo.phase == "off" {
                let ready = (o.soon || fares.state.delivered >= 1) && robo.k < fleet()
                if ready && !o.blocked() && !fares.state.gameOver {
                    robo.wait -= dt
                    if robo.wait <= 0 && !spawn(robo) { robo.wait = 1 }
                }
            } else if let car = robo.car {
                robo.t += robo.phase == "hunt" ? 0 : dt
                switch robo.phase {
                case "down": downTick(robo, car, dt)
                case _ where car.flat: break     // not going anywhere until it is up again
                case "leaving":
                    wander(robo, car)
                    if robo.fade == 0 { retire(robo) }
                case "hunt": if surplus(robo) { leave(robo, car) } else { hunt(robo, car, dt) }
                case "board": if robo.t >= BOARD_HOLD { car.roadblock = 0; setPhase(robo, "ride") }
                case "ride": rideOn(robo, car)
                case "drop": if robo.t >= DROP_HOLD { car.roadblock = 0; setPhase(robo, "hunt") }
                default: break
                }
            }

            if robo.fading != 0 {
                robo.fade = min(1, max(0, robo.fade + robo.fading * dt / ROBO_FADE_TIME))
                if robo.fade == 1 { robo.fading = 0 }
            }
            robo.car?.skinLamps = robo.fade
            if robo.car == nil && robo.phase == "off" { robo.shellVisible = false }

            let angle = robo.car != nil ? doorAngle(robo) : 0
            if angle != robo.door.angle {
                robo.door.angle = angle
                robo.setDoor(robo.door.side, angle)
            }
            // The cyan pie over a car with a rider aboard, from boarding to the drop-off.
            if let car = robo.car, !fares.state.gameOver,
               robo.phase == "board" || robo.phase == "ride" || (robo.phase == "down" && robo.ride != nil) {
                robo.pieVisible = true
                robo.piePosition = SIMD3(car.x, FareMarkerConsts.MARKER_BASE + Diamond.DIAMOND_HALF_H, car.z)
            } else { robo.pieVisible = false }

            // The lurch's spring: toward its side (plus the latest twitch) while down, upright otherwise.
            robo.twitch *= exp(-8 * dt)
            let lean = robo.phase == "down" ? robo.lurchSide * (LURCH_ROLL + robo.twitch) : 0
            robo.lurchV += (lean - robo.lurch) * LURCH_STIFF * dt
            robo.lurchV *= exp(-LURCH_DAMP * dt)
            robo.lurch += robo.lurchV * dt
            if robo.car == nil || (lean == 0 && abs(robo.lurch) < 1e-4 && abs(robo.lurchV) < 1e-3) {
                robo.lurch = 0
                robo.lurchV = 0
            }

            // The lamps: a slow breathe while it hunts, steady with someone aboard, blinking orange down.
            if robo.phase == "down" {
                let on = robo.t.truncatingRemainder(dividingBy: 2 * DOWN_BLINK) < DOWN_BLINK
                robo.lampHex = RoboK.DOWN_HEX
                robo.glowLevel = on ? 1 : 0.12
                robo.bandLevel = on ? 1 : 0.25
            } else {
                robo.lampHex = UrgencyPalette.roboGlow
                robo.glowLevel = robo.phase == "hunt" ? 0.55 + 0.45 * sin(state.clock * 3 + Double(robo.k) * 1.7) : 0.85
                robo.bandLevel = 1
            }
        }
        pose()
    }

    /// The kit's nodes, after each step and after the replay has written the tape's frame back.
    func pose() { for robo in robos { robo.pose(state.clock) } }

    /// Whether this traffic car is a robo-taxi standing down after a ram.
    func isDown(_ car: Car) -> Bool { robos.contains { $0.car === car && $0.phase == "down" } }
    /// The robo-taxi hunting `fare`, or nil.
    func claimOf(_ fare: Fare) -> RoboTaxi? { robos.first { $0.phase == "hunt" && $0.target === fare && $0.car != nil } }
}
