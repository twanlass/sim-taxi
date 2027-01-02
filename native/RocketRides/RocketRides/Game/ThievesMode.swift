import Foundation
import simd

// Rider Fumble (Fare Thieves until 2026-12-29, and still `thieves` in the code) as a mode of the app: a table of
// controllers on the Apple TV, one player against robots on a phone (src/thieves/main.js and hud.js): the lobby, the round, the
// noise and what is drawn. The rules are ThievesMatch.swift, which runs without any of it; the words and
// cards on top are UI/ThievesView.swift, which reads this.
//
// `Game.enterThieves` makes one over the parked solo run and hands it every step until `leaveThieves`.
// The taxi of the solo game is the first cab; the others are copies of its kit nodes, repainted
// (`KitNode.repaint`), driven as guests in the traffic.

enum ThievesLook {
    /// palette.js `thieves` and `thievesGoal`: one paint a player.
    static let PAINT = ["#F5C130", "#E5483F", "#3E8BFF", "#5BC46A"]
    static let NAMES = ["Yellow", "Red", "Blue", "Green"]
    static let GOAL = "#FFFFFF"
    /// A cab's coat: its paint with the saturation up. The body's gloss and the sun wash the flat paint
    /// out to a pastel, and the yellow one read as cream beside the traffic's white cars.
    static func coat(_ k: Int) -> SIMD3<Float> {
        let c = hexLinear(PAINT[k])
        return SIMD3(powf(c.x, 1.6), powf(c.y, 1.6), powf(c.z, 1.6))
    }
    static let STEAL_SLOW = 0.3                 // the clock's speed as a hard steal lands
    static let STEAL_SLOW_V = 14.0              // how hard, closing u/s: a touch does not stop the game
    static let STEAL_SLOW_FOR = (0.3, 0.6)      // real seconds of it, softest steal to hardest
    static let WAIST = 1.25                     // what a thrown rider turns over about, in figure units
    static let GET_UP = 0.22                    // s to be back on their feet after the last bounce
    static let RIDER_SIZE = 1.35                // over the game's, because this camera stands further back
    static let RIDER_BACK = 0.75                // behind the roof sign, in the taxi's own units
    static let POP = 1.1                        // s a "+$20" is up
}

final class ThievesMode {
    enum Screen { case lobby, play, results }
    /// What a player's button asks for, whatever controller it is on (Platform/Gamepad.swift).
    enum Press { case go, back, less, more, menu }
    struct Pop { let id: Int; let text: String; let x: Double, z: Double; let cab: Int; let born: Double }

    private unowned let game: Game
    private let kit: Kit
    private let city: ThievesCity
    private let ways: ThievesWays
    private let spots: [ThievesSpot]
    private let seed: Int

    private(set) var screen = Screen.lobby { didSet { if screen != oldValue { onScreen(screen) } } }
    private(set) var match: ThievesMatch
    /// One player on a phone against robots: no seats to join, a camera of their own, and `touch` for a controller.
    let solo: Bool
    static let TOUCH = "touch"
    /// The stick and the pedals on the screen (UI/GameBridge.swift).
    var touch = ThievesInput()
    /// `-thieves <n>` on a phone: a robot at the player's own wheel.
    private var selfDriven = false
    /// How far behind its eyes each robot's hands are on a phone, s, by cab: 1 to 3 are the robots. On the couch
    /// they are 0. Against a stand-in for a thumb (a robot 0.25 late, always on the gas; `thievestrace --solo`) one
    /// robot at 0 won 17 rounds of 20, at 0.25 it won 8, at 0.35 4 and at 0.45 1.
    private static let LATE = [0.46, 0.3, 0.38]
    /// Controllers in seat order: the first is P1, in the yellow cab.
    private(set) var joined: [String] = []
    /// How many taxis the next round has; robots drive the ones nobody joined.
    private(set) var cabs = ThievesK.MAX_CABS
    /// Seats whose controller went away: the next one to press a button takes the first.
    private var away: [String] = []
    /// Who is in each cab of this round; nil is a robot.
    private(set) var who: [String?] = []
    /// A controller's stick and pedals now.
    var read: (String) -> ThievesInput = { _ in ThievesInput() }
    /// The mode wants out: the bridge wipes to black and calls `Game.leaveThieves`.
    var onLeave: () -> Void = {}
    /// The radio's cue: on the air for a round, off it in the lobby.
    var onScreen: (Screen) -> Void = { _ in }

    /// Real seconds since the mode opened: the clock the words on top run on.
    private(set) var now = 0.0
    private(set) var pops: [Pop] = []
    private(set) var shout: (text: String, until: Double)?
    private var framing = ThievesFraming()
    private var slow = 0.0, elapsed = 0.0, count = 0, rounds = 0, popped = 0
    private var overAt = Double.infinity
    /// Seconds a results screen ignores a button still being mashed.
    private var holdInput = 0.0

    /// No sound for the robots playing behind the lobby.
    var quiet: Bool { screen == .lobby }
    /// The cab the one engine sound follows.
    var loudest: Car { solo ? game.traffic.taxi : match.cabs.max { abs($0.car.v) < abs($1.car.v) }?.car ?? game.traffic.taxi }

    init?(game: Game, kit: Kit, city: ThievesCity, solo: Bool = false) {
        self.solo = solo
        self.game = game; self.kit = kit; self.city = city
        ways = ThievesWays(game.net)
        spots = thievesSpots(game.net)
        seed = Int(truncatingIfNeeded: game.runSeed)
        deck = LookDeck(Rng(seed + 79), 16, strange: 0)
        guard let first = ThievesMode.deal(game, city, spots, seed + 90, Array(repeating: { _, _ in ThievesInput() }, count: 2)) else { return nil }
        match = first
        if ThievesMode.copiesOf !== kit { ThievesMode.copies = [:]; ThievesMode.copiesOf = kit }
        build()
        if solo { joined = [ThievesMode.TOUCH]; read = { [unowned self] _ in touch } }
        lobby()
    }

    private static func deal(_ game: Game, _ city: ThievesCity, _ spots: [ThievesSpot], _ seed: Int,
                             _ seats: [(ThievesCab, Double) -> ThievesInput]) -> ThievesMatch? {
        // The road can be full round one draw of the dice and clear on the next.
        for k in 0..<5 {
            if let m = ThievesMatch(traffic: game.traffic, net: game.net, rng: Rng(seed + k * 1000), seats: seats, spots: spots, city: city) { return m }
        }
        return nil
    }

    // MARK: A round

    /// `who`: one entry a cab, a controller's id or nil for a robot.
    private func begin(_ list: [String?]) {
        match.leave()
        rounds += 1
        who = list
        let seats = list.enumerated().map { k, id -> (ThievesCab, Double) -> ThievesInput in
            if id != nil && !(selfDriven && k == 0) { return { [unowned self] _, _ in who[k].map(read) ?? ThievesInput() } }
            let bot = ThievesBot(match: { [weak self] in self?.match }, ways: ways, rng: Rng(seed + 700 + rounds * 10 + k), keen: 0.45 + 0.15 * Double(k % 3),
                                 late: solo ? ThievesMode.LATE[k % 3] : 0)
            return { bot.drive($0, $1) }
        }
        guard let next = ThievesMode.deal(game, city, spots, seed + 90 + rounds, seats) else {
            print("[native] thieves: no room on the road for \(list.count) cabs")
            onLeave()
            return
        }
        match = next
        game.hydrants?.restore()
        match.reset()
        for (k, cab) in match.cabs.enumerated() where k > 0 {
            let rig = bodies[k - 1]
            game.traffic.wearSkin(cab.car, { [unowned rig] pos, quat, car in
                rig.pose.position = pos; rig.pose.quaternion = quat
                rig.pose.steer = car.driftAmt != 0 ? car.driftSteer ?? car.wheelAngle : car.wheelAngle
                rig.pose.brake = car.brakeLevel
            }, rig)
        }
        wear = match.cabs.map { Wear(skid: $0.car.travelled, dust: $0.car.travelled) }
        count = 0
        slow = 0
        pops = []
        shout = nil
        for f in figures { f.looks = -1 }
        if following { framing.snap(to: ThievesFraming.follow(match.cabs[0])) } else { framing.snap(ThievesFraming.points(match.cabs, []), game.aspect) }
        look()
    }

    /// The lobby's robots are watched from the shared camera, on a phone too.
    private var following: Bool { solo && screen != .lobby }

    private func lobby() {
        screen = .lobby
        game.paused = false
        joined.removeAll { away.contains($0) }
        away = []
        begin(Array(repeating: nil, count: ThievesK.MAX_CABS))
        cabs = max(cabs, joined.count, 2)
    }
    private func start() {
        screen = .play
        overAt = .infinity
        begin((0..<max(cabs, joined.count)).map { $0 < joined.count ? joined[$0] : nil })
    }
    private func results() {
        screen = .results
        holdInput = 1
        shout = nil
    }
    /// Take the cabs off the road and put every copy away.
    func leave() {
        match.leave()
        if let taxi = kit.node("taxi") { dress(taxi, false) }
        for b in bodies { b.mesh.group.visible = false; b.flame.node?.visible = false }
        for f in figures { f.node.visible = false; f.ring.group.visible = false }
    }

    /// `-thieves <n>`: straight into a round of robots, for a still or a soak.
    func robots(_ n: Int) { cabs = min(ThievesK.MAX_CABS, max(2, n)); joined = solo ? joined : []; selfDriven = solo; start() }

    // MARK: The buttons

    func press(_ id: String, _ what: Press) {
        if screen == .play, !joined.contains(id), let gone = away.first, let at = joined.firstIndex(of: gone) {
            away.removeFirst()
            joined[at] = id
            who = who.map { $0 == gone ? id : $0 }
        }
        switch screen {
        case .lobby:
            switch what {
            case .go:
                if joined.contains(id) { start() } else if joined.count < ThievesK.MAX_CABS { joined.append(id); cabs = max(cabs, joined.count) }
            case .back, .menu:
                if solo { onLeave() } else if let at = joined.firstIndex(of: id) { joined.remove(at: at) } else { onLeave() }
            case .less: cabs = max(2, joined.count, cabs - 1)
            case .more: cabs = min(ThievesK.MAX_CABS, cabs + 1)
            }
        case .play:
            if game.paused {
                if what == .go || what == .menu { game.paused = false } else if what == .back { lobby() }
            } else if what == .menu { game.paused = true }
        case .results:
            if holdInput > 0 { return }
            if what == .go { start() } else if what == .back || what == .menu { lobby() }
        }
    }
    /// A controller that went away: its seat is free in the lobby, and a round waits for it.
    func lost(_ id: String) {
        guard let at = joined.firstIndex(of: id) else { return }
        if screen != .play { joined.remove(at: at); return }
        away.append(id)
        game.paused = true
    }

    // MARK: The step

    /// One wall step of a sixtieth.
    func step(_ real: Double) {
        now += real
        holdInput = max(0, holdInput - real)
        var dt = real
        if slow > 0 { slow -= real; dt *= ThievesLook.STEAL_SLOW }
        game.thievesTick(dt, cabs: { match.cabs }, drive: { match.update(dt); hear() })
        elapsed += dt
        if match.phase == .ready && screen == .play {
            let n = Int(match.t.rounded(.up))
            if n != count { count = n; shout = ("\(n)", now + 0.9) }
        }
        if screen == .play && elapsed >= overAt { results() }
        // The lobby's robots play on behind the sheet for as long as nobody starts.
        if screen == .lobby && match.phase == .over { begin(Array(repeating: nil, count: ThievesK.MAX_CABS)) }
        if following { framing.update(real, to: ThievesFraming.follow(match.cabs[0])) } else { framing.update(real, ThievesFraming.points(match.cabs, match.goals()), game.aspect) }
        look()
        game.camera.updateShake(real, game.aspect)
        for (k, cab) in match.cabs.enumerated() where k > 0 {
            layRubber(cab, k)
            bodies[k - 1].flame.update(dt, cab.car, cab.burning, cab.car.freeKick > 0)
            bodies[k - 1].mesh.roofSignState.update(dt, cab.car.v)
        }
        stepFigures(dt)
        pops.removeAll { now - $0.born > ThievesLook.POP }
        if let s = shout, now > s.until { shout = nil }
    }

    private func look() {
        let v = framing.view
        game.camera.state.zoom = v.zoom
        game.camera.state.target = SIMD3(v.x, 0, v.z)
        game.camera.state.punch = 1; game.camera.state.yaw = 0; game.camera.state.pitch = nil
        game.camera.apply(game.aspect)
    }

    private func sound(_ name: String, _ gain: Double = 1) { if !quiet { game.onSound?(.play(name, x: nil, z: nil, gain: gain)) } }

    private func hear() {
        for e in match.drain() {
            switch e {
            case let .ram(_, _, x, z, closing), let .bump(_, x, z, closing):
                var size = 0.7
                if case .ram = e { size = 1.1 }
                let hard = min(1, closing / 20)
                game.fx?.impact.fire(x, z, closing, size: size)
                game.camera.kickShake(0.35 + hard * 0.9)
                sound("bump", 0.5 + hard * 0.5)
            case let .steal(thief, _, _, x, z, closing):
                let hard = min(1, max(0, closing / 32))
                let (short, long) = ThievesLook.STEAL_SLOW_FOR
                if closing >= ThievesLook.STEAL_SLOW_V { slow = short + (long - short) * hard }
                game.camera.kickShake(0.6 + hard * 2.6)
                game.fx?.sparks.burst(x, 1.2, z, thief.car.yaw, Int((12 + hard * 16).rounded()), 8)
                sound("crash", 0.3 + hard * 0.7)
                sound("angry")
            case let .bounce(_, x, z): game.fx?.dust.burst(x, z, 0, 7, 0.4)
            case .pickup: sound("doorClose")
            case let .deliver(cab, _, fare, x, z):
                popped += 1
                pops.append(Pop(id: popped, text: "+$\(fare)", x: x, z: z, cab: cab.index, born: now))
                sound("doorOpen")
            case .loco: sound("locoLaunch", 0.6)
            case .go:
                if screen == .play { shout = ("Go!", now + 0.8) }
                if !quiet { game.onSound?(.horn) }
            case .over:
                guard screen == .play else { break }
                shout = ("Time!", now + 1.6)
                game.onSound?(.horn)
                overAt = elapsed + 1.7
            case .call: break
            }
        }
    }

    // MARK: What is drawn

    /// One of the other cabs: a copy of the taxi and of its plume.
    private final class Body {
        let mesh: TaxiMesh
        let flame: LocoFlame
        let headlights: [KitNode]
        var pose = TaxiPose()
        init(mesh: TaxiMesh, flame: LocoFlame, headlights: [KitNode]) { self.mesh = mesh; self.flame = flame; self.headlights = headlights }
    }
    private struct Wear { var skid: Double, dust: Double }
    private var bodies: [Body] = []
    private var wear: [Wear] = []

    /// A rider: feet, waist, figure. A tumble turns about the middle of the body.
    private final class Figure {
        let person: Person
        let node: KitNode
        let ring: RingNodes
        let disc = TargetRing(ThievesLook.GOAL)
        var looks = -1
        var spin = 0.0, yaw = 0.0
        var at = SIMD3<Double>(0, 0, 0)
        /// The cab they ride on, whose drawn pose is only known at the end of the frame.
        var on: Int?
        init(person: Person, node: KitNode, ring: RingNodes) { self.person = person; self.node = node; self.ring = ring }
    }
    private var figures: [Figure] = []
    private let deck: LookDeck

    /// The copies, made once a visit to the mode and kept by the kit after it.
    private func build() {
        if let taxi = kit.node("taxi"), let flame = kit.node("loco-flame"), let fx = game.fx {
            dress(taxi, true)
            for k in 1..<ThievesK.MAX_CABS {
                let name = "thieves-cab-\(k)"
                let colour = ThievesLook.coat(k)
                let group = ThievesMode.copies[name] ?? kit.cloneTreeToTop(taxi)
                ThievesMode.copies[name] = group
                guard let mesh = TaxiMesh(kit: kit, group: group) else { continue }
                for n in kit.descendants(of: group) {
                    if n.name == "ghostRim" { n.materialColor = colour } else if n.draw != nil { n.repaint = colour }
                }
                mesh.setGhostOutlines(true)
                mesh.bare = true
                let plume = LocoFlame(palette: fx.ambient, name: name + "-flame")
                plume.node = ThievesMode.copies[name + "-flame"] ?? kit.cloneTreeToTop(flame)
                ThievesMode.copies[name + "-flame"] = plume.node
                plume.node?.visible = false
                group.visible = false
                bodies.append(Body(mesh: mesh, flame: plume, headlights: kit.node("taxiHeadlights", under: group).map { kit.children(of: $0) } ?? []))
            }
        }
        if let slot = kit.node("fareSlot0"), let person = kit.node("person", under: slot), let ring = kit.node("targetRing", under: slot) {
            for k in 0..<2 {
                let name = "thieves-rider-\(k)"
                let node = ThievesMode.copies[name] ?? kit.cloneTreeToTop(person)
                let disc = ThievesMode.copies[name + "-ring"] ?? kit.cloneTreeToTop(ring)
                ThievesMode.copies[name] = node
                ThievesMode.copies[name + "-ring"] = disc
                node.visible = false; disc.visible = false
                let who = Person(look: deck.next())
                if let rig = kit.node("person-rig", under: node) { who.skin = BlockSkin(who, kit: kit, rig: rig) }
                figures.append(Figure(person: who, node: node, ring: RingNodes(kit, disc)))
            }
        }
        if bodies.count < ThievesK.MAX_CABS - 1 || figures.count < 2 { print("[native] thieves: the kit lacks the taxi, its flame or a rider: re-bake it") }
    }
    /// The solo game's own taxi into the first cab's coat, and out of it.
    private func dress(_ taxi: KitNode, _ on: Bool) {
        game.taxiMesh?.bare = on
        for n in kit.descendants(of: taxi) where n.name != "ghostRim" && n.draw != nil { n.repaint = on ? ThievesLook.coat(0) : nil }
    }
    /// The kit keeps a copy for good, so a second visit wears the first one's.
    nonisolated(unsafe) private static var copies: [String: KitNode] = [:]
    nonisolated(unsafe) private static weak var copiesOf: Kit?

    private func layRubber(_ cab: ThievesCab, _ k: Int) {
        guard let fx = game.fx else { return }
        let car = cab.car
        let sliding = car.freeDrift || abs(car.freeSlip) > 3
        let f = SIMD2(cos(car.yaw), -sin(car.yaw)), axles = fx.taxiFx.axles
        func each(_ lay: (Double, Double) -> Void) {
            for side in [-1.0, 1.0] {
                lay(car.x - f.x * axles.rearAxleBack - f.y * side * axles.rearTrack, car.z - f.y * axles.rearAxleBack + f.x * side * axles.rearTrack)
            }
        }
        // Measured on the odometer, which a round's line-up can move backwards.
        if abs(car.travelled - wear[k].skid) > 0.42 {
            wear[k].skid = car.travelled
            if sliding { each { x, z in fx.skids.add(x, z, car.yaw) } }
        }
        if abs(car.travelled - wear[k].dust) > 0.6 {
            wear[k].dust = car.travelled
            if sliding || cab.burning { each { x, z in fx.dust.add(x, z, car.yaw) } }
        }
    }

    private func stepFigures(_ dt: Double) {
        for (k, f) in figures.enumerated() {
            let r = k < match.riders.count ? match.riders[k] : nil
            let show = r != nil && r!.state != .off
            f.node.visible = show
            f.disc.visible = show && r!.state != .air
            f.on = nil
            guard show, let r else { continue }
            if r.looks != f.looks { f.looks = r.looks; f.person.setLook(deck.next()) }
            f.disc.setColor(r.state == .ride ? ThievesLook.PAINT[r.holder?.index ?? 0] : ThievesLook.GOAL)
            f.disc.position = r.state == .ride ? SIMD3(r.to.x, FareConsts.KERB_H + RING_Y, r.to.z) : SIMD3(r.x, FareConsts.KERB_H + RING_Y, r.z)
            f.disc.settle()
            f.disc.update(elapsed)
            // The disc is a mark to aim at, so it holds its size on screen as the camera pulls back.
            f.disc.scale = max(1, framing.view.zoom / 38)
            if r.state == .air {
                f.person.tumble(r.t)
                f.at = SIMD3(r.x, r.y, r.z)
                f.yaw = atan2(r.vx, r.vz)
                f.spin = r.spin
                continue
            }
            f.person.wave(elapsed + Double(k), r.state == .ride ? 1 : 0)
            // On their feet again the short way round.
            f.spin = r.state == .wait && r.t < ThievesLook.GET_UP ? atan2(sin(f.spin), cos(f.spin)) * exp(-dt * 14) : 0
            if r.state == .ride { f.on = r.holder?.index } else {
                // Up on the pavement, where they come to rest off the road.
                let kerb = match.cabs[0].drive.collider.onRoad(r.x, r.z) ? 0 : FareConsts.KERB_H
                f.at = SIMD3(r.x, r.y + kerb, r.z)
                f.yaw = Double.pi / 4
            }
        }
    }

    /// Onto the kit's nodes, after everything of the solo game has been posed.
    func pose() {
        let lights = Float(game.weather?.look.taxiHeadlights ?? 0)
        for (k, b) in bodies.enumerated() {
            let on = k + 1 < match.cabs.count
            b.mesh.group.visible = on
            if on {
                b.mesh.pose(b.pose)
                for part in b.headlights { part.scale = SIMD3(repeating: lights); part.visible = lights > 0 }
                b.flame.pose(kit: kit)
            } else { b.flame.node?.visible = false }
        }
        for f in figures {
            f.ring.pose(f.disc, baked: fareColor(URGENCY_SEGMENTS))
            guard f.node.visible else { continue }
            if let k = f.on {
                let p = k == 0 ? game.traffic.taxiPose : bodies[k - 1].pose
                let q = simd_quatf(ix: Float(p.quaternion.x), iy: Float(p.quaternion.y), iz: Float(p.quaternion.z), r: Float(p.quaternion.w))
                let up = q.act(SIMD3(Float(-ThievesLook.RIDER_BACK * TAXI_SCALE), Float(TAXI_ROOF_Y * TAXI_SCALE), 0))
                f.at = p.position + SIMD3(Double(up.x), Double(up.y), Double(up.z))
                f.yaw = match.cabs[k].car.yaw + Double.pi / 2
            }
            // root · T(waist) · Rx(spin) · T(-waist) · the figure's own group.
            let g = f.person.group
            let turn = simd_quatf(angle: Float(f.yaw), axis: SIMD3(0, 1, 0)), tip = simd_quatf(angle: Float(f.spin), axis: SIMD3(1, 0, 0))
            let own = simd_quatf(ix: Float(g.quaternion.x), iy: Float(g.quaternion.y), iz: Float(g.quaternion.z), r: Float(g.quaternion.w))
            let waist = SIMD3<Float>(0, Float(ThievesLook.WAIST), 0), s = ThievesLook.RIDER_SIZE
            let feet = SIMD3(Float(g.position.x), Float(g.position.y), Float(g.position.z))
            f.node.position = SIMD3(Float(f.at.x), Float(f.at.y), Float(f.at.z)) + turn.act((waist + tip.act(feet - waist)) * Float(s))
            f.node.quaternion = turn * tip * own
            f.node.scale = SIMD3(Float(g.scale.x * s), Float(g.scale.y * s), Float(g.scale.z * s))
        }
    }

    // MARK: What the words on top read (UI/ThievesView.swift)

    /// The player alone on a phone sets how many robots they are up against.
    func rivals(_ n: Int) { if screen == .lobby { cabs = min(ThievesK.MAX_CABS, max(2, n + 1)) } }
    /// "P1", or nil for a robot. "You" on a phone.
    func name(_ k: Int) -> String? {
        if solo { return k == 0 ? "You" : nil }
        guard k < who.count, let id = who[k] else { return nil }
        return joined.firstIndex(of: id).map { "P\($0 + 1)" }
    }
    /// The clock: two minutes until the round is on, then what is left of it.
    var clock: Double { match.phase == .ready ? ThievesK.ROUND_SECONDS : match.t }
    var ending: Bool { match.phase == .play && match.t < 15 }
    /// Who won, nil for a tie.
    var winner: ThievesCab? {
        let order = match.standing()
        guard let first = order.first else { return nil }
        return order.filter { $0.cash == first.cash && $0.steals == first.steals }.count > 1 ? nil : first
    }
    /// Where each rider's tag stands in the world and what it says.
    struct Tag { let id: Int; let x: Double, y: Double, z: Double; let text: String; let paint: String; var rival = false }
    func tags() -> [Tag] {
        match.riders.filter { $0.state != .off }.map { r in
            r.state == .ride
                ? Tag(id: r.id, x: r.to.x, y: 2.5, z: r.to.z, text: "Drop $\(r.fare)", paint: ThievesLook.PAINT[r.holder?.index ?? 0], rival: r.holder?.index != 0)
                : Tag(id: r.id, x: r.x, y: r.y + 4.8, z: r.z, text: "$\(r.fare)", paint: ThievesLook.GOAL)
        }
    }
}
