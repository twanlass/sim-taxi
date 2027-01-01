import Foundation
import simd

// The story events wired into the game (docs/native.md, "The story events"): main.js's wiring of the
// patrol cruisers and the getaway pin (L2083-2180, L9645-9671), the bank robbery and its cut
// (L1859-2022, L2979-3014, L9185-9205, L9851, L9889-9936), the police helicopter (L3125-3171,
// L9405), the street race (L3557-3900, L9715-9724), the cash trail, the cop lights and the two
// glows (L10286-10348), and `bustByPolice` (L4416-4448). `Game` holds one `StoryWire` and calls it
// from a handful of hook lines in Game.swift, each marked `// story:`.
//
// Foundation only, like the rest of Game/: what the screens need (the racer's and dispatch's
// bubbles, the labels, the money, the wipe, the glows) is left on `talk`, `cues` and the two glows
// for UI/StoryBridge.swift to read each frame.

/// A bubble the story wants up: the racer's (`raceTalk`), dispatch's (`radio`) or the bank rider's
/// "!" (`bankMark`). `at` is the world point its tag pins to, read again every frame.
struct StoryTalk {
    var id: Int
    var title: String
    var line: String
    var at: () -> SIMD3<Double>?
    var tagOnly = false
    var quest = false
    var replies: [String] = []
    /// `typing: true`: a tap clears it (the robber's line).
    var tapDismisses = false
}

/// The one-shot things the screens do for the story, drained by the bridge each frame.
enum StoryCue {
    /// popLabel(text, cls, ms, at): `center` is the label's height as a fraction of the screen,
    /// centred across it; nil pops it where labels go.
    case label(String, cls: Set<String>, ms: Double?, center: Double?)
    /// popEarning: a positive pay rises to the counter, a negative charge flies to `at` (a world point).
    case earning(Int, at: SIMD3<Double>?)
    /// wipe.cut(atBlack, holdMs).
    case wipe(holdMs: Double, atBlack: () -> Void)
    case haptic(String)
}

/// The arrest scene (Game/Arrest.swift) as game/robbery.js holds it. Also keeps the cop notes'
/// `arrest` flag (`car.arrest` on the web) in step with the scene's own tags.
final class StoryArrest: RobberyArrest {
    let scene: Arrest
    private let traffic: Traffic
    init(_ scene: Arrest, traffic: Traffic) { self.scene = scene; self.traffic = traffic }
    func abandon() { scene.abandon(); sync() }
    func begin(_ at: Spot, _ figure: FareFigure, _ crew: [Car]) {
        scene.begin((at.i, at.j), StoryArrestFigure(figure), crew)
        sync()
    }
    func active() -> Bool { scene.active() }
    func update(_ dt: Double) { scene.update(dt); sync() }
    private func sync() { for cop in traffic.policeCars { CopNotes.of(cop).arrest = scene.holds(cop) } }
}

/// The robber at the drop-off, as the arrest scene asks for them.
final class StoryArrestFigure: ArrestFigure, ArrestStanding {
    let figure: FareFigure
    init(_ figure: FareFigure) { self.figure = figure }
    var x: Double { figure.x }
    var z: Double { figure.z }
    func settled() -> Bool { figure.settled() }
    func release(fade: Bool) { figure.release(fade: fade) }
    var standing: ArrestStanding? { figure.standing == nil ? nil : self }
    func surrender(_ t: Double, _ dx: Double, _ dz: Double) { figure.standing?.surrender(t, dx, dz) }
    func board(_ t: Double, _ dx: Double, _ dz: Double, _ inX: Double, _ inZ: Double) { figure.standing?.board(t, dx, dz, inX, inZ) }
}

/// Launch arguments that bring each event on soon after a run starts, for stills (docs/native.md).
struct StoryDebug {
    /// `-robbery 1`: Monday's rules (`today.bank === 'force'`): the bank rider comes after the second
    /// drop-off and is always the robbery. `-robbery now`: that, and the robbery starts a second
    /// after the opening hands over, wherever the taxi is. `-robbery off`: no bank rider at all.
    var robbery: String?
    /// `-race 1`: `?race=soon` (the first racer four seconds in, no drop-offs needed), and the day's
    /// "no racers today" lifted. `-race classic`: no racers (`?race=classic`).
    var race: String?
    /// `-heli 1`: the police helicopter flies over the taxi for the whole run (no web equivalent).
    var heli: Bool
    /// `-patrol 1`: every patrol that is out comes on at once (`patrol.state.cooldown = 0`).
    var patrol: Bool
    /// `-coplight 1`: a cop light's pair held at PEAK 4 units either side of the taxi along x (red
    /// at +x, blue at -x), whatever traffic is doing: the wash on a still. The web's twin is setting
    /// `coplight-red-0`/`coplight-blue-0` there by hand (with their intensity pinned).
    var coplight: Bool
    /// `-bust <s>`: `s` seconds after the opening hands over, the taxi is busted as if a cruiser had
    /// rammed its right flank at 12 u/s (`bustByPolice(ram)`): the dent, the shove, the pull-in under
    /// the iris. No web equivalent (bustByPolice is not on `__taxi`).
    var bust: Double?
    static func read() -> StoryDebug {
        let d = UserDefaults.standard
        return StoryDebug(robbery: d.string(forKey: "robbery"), race: d.string(forKey: "race"),
                          heli: d.bool(forKey: "heli"), patrol: d.bool(forKey: "patrol"), coplight: d.bool(forKey: "coplight"),
                          bust: d.object(forKey: "bust") != nil ? d.double(forKey: "bust") : nil)
    }
}

/// The police talk: cut (Tyler, 2026-12-28, "i think we should cut these from the game"). `-copchat classic`
/// is dispatch's 10-65 call over a cop as a robbery starts.
private let copChat = UserDefaults.standard.string(forKey: "copchat") == "classic"
private let raceOfferClassic = UserDefaults.standard.string(forKey: "raceoffer") == "classic"

final class StoryWire {
    private unowned let game: Game
    let debug = StoryDebug.read()
    private var traffic: Traffic { game.traffic }
    private var taxi: Car { game.traffic.taxi }
    private var fares: FareSystem { game.fares! }
    private var flow: RunFlow? { game.flow }
    private var camera: CityCamera { game.camera }

    // The patrols (main.js L2083-2180): the cruisers, one patrol each, and the getaway's pin.
    let cruisers: [Police]
    private(set) var patrols: [Patrol] = []
    let getawayPin: Pin
    // The robbery and its cut, the helicopter, the race and the effects.
    private(set) var robbery: Robbery? = nil
    /// The getaway's pill (Game/Spook.swift), nil under `-spook classic`.
    private(set) var spook: Spook? = nil
    private(set) var arrest: StoryArrest? = nil
    private(set) var bankJob: BankJob? = nil
    private(set) var heli: PoliceHeli? = nil
    private var spotter: PoliceHeliSpotter? = nil
    private(set) var race: Race? = nil
    let cashTrail: CashTrail
    let copLights = CopLights(enabled: true)
    /// `copRubber`, `raceRubber`, `raceBurnout` (L8224-8340): what the cops and the race lay on the road.
    let rubber = StreetRubber()
    let sirenGlow: SirenGlow
    let robberyGlow: RobberyGlow
    // The bank job's two figures: the bystander (bound to 'bank-bystander-figure') and the robber,
    // posed over the robber's fare slot for the length of the cut.
    private let bystander = Person(look: castLook("suit"))
    private var bystanderRig: T3Rig? = nil
    private var robberFigure: Person? = nil
    private var robberRig: T3Rig? = nil

    /// The screens' part, read by UI/StoryBridge.swift.
    private(set) var talk: [String: StoryTalk] = [:]
    private(set) var cues: [StoryCue] = []
    private var talkIds = 0
    /// main.js `robberDoorOpen` / `robberBoarding` (L1906-1912): the cab door is open from the board
    /// until the getaway starts, when it is slammed (`doorSlamDue`). The sound's alone.
    private var robberDoorOpen = false
    private var robberBoarding = false
    /// robberline.js: the robber's shout once they are in, which stops the world until it is tapped away.
    private(set) var robberLineOpen = false
    private let robberLines: Rng
    static let ROBBER_LINES = ["Get me {outta here!!!}", "LET'S GO! COPS ARE {EVERYWHERE!}",
                               "{Drive!} DRIVE! Step on it!", "Don't just sit there — {floor it!}"]
    static let ROBBER_TIP_Y = 2.8
    #if os(tvOS)
    /// How near the racer the taxi pulls up to be asked (`askByDrivingUp`).
    static let PAD_ASK = 11.0
    #endif

    // main.js's loose state.
    private var radioIn = 0.0
    private var radioLeft = 0.0
    private var raceShot: XZ? = nil
    private var raceWatch: Car? = nil
    private var raceZoomHome: Double? = nil
    private var raceWatchAt: Double? = nil
    private var raceAfter: [(at: Double, fn: () -> Void)] = []
    /// `ramShove` and `endSpot` for a bust (`bustByPolice`).
    private var ramShove: (x: Double, z: Double, vx: Double, vz: Double, age: Double)? = nil
    private(set) var bustSpot: XZ? = nil
    private var debugT = 0.0
    private var debugDone = false
    /// The crash slice's collision pass, when it is wired: patrol.js `onRammed` is `collisions.strike(cop)`.
    var onPatrolRammed: ((Car) -> Void)? = nil

    // main.js's constants for these.
    static let RADIO_DELAY = 1.5
    static let RADIO_LINGER = 3.2
    static let RADIO_TIP_Y = 2.6
    static let RAM_MIN_CLOSING = 10.0
    static let RAM_SHAKE = 1.2
    static let RAM_SHOVE = 0.3
    static let BUMP_SHAKE = 0.35
    static let RACE_CUT_HOLD = 90.0
    static let RACE_CUT_DELAY = 500.0
    static let RACE_LABEL_MS = 2800.0
    static let RACE_COUNT_Y = 0.4
    static let RACE_PEEK_HOLD = 1.4
    static let RACE_DECLINE_MS = 1800.0
    static let RACE_SHOT_ZOOM = 22.0
    static let RACE_WATCH_ZOOM = 30.0
    static let RACE_MONEY_MS = 940.0
    static let MAX_EXTRA_PATROLS = 2       // max(extraPatrols) over Difficulty.MODES

    init(game: Game, story: [String: Any]?) {
        self.game = game
        let run = Int(game.runSeed)
        let traffic = game.traffic
        let taxi = traffic.taxi
        cashTrail = CashTrail(Rng(run + 211))
        robberLines = Rng(run + 419)
        sirenGlow = SirenGlow(camera: game.camera, viewport: { [unowned game] in (game.viewSize.x, game.viewSize.y) })
        robberyGlow = RobberyGlow(viewport: { [unowned game] in (game.viewSize.x, game.viewSize.y) })
        // `createPolice(scene, { patrolLights })` and the extra cruisers, lampless (L2087-2096).
        cruisers = [Police(lamps: true, patrolLights: false)]
            + (0..<StoryWire.MAX_EXTRA_PATROLS).map { _ in Police(lamps: false, patrolLights: false) }
        getawayPin = Pin(taxi)
        CopNotes.reset()
        patrols = cruisers.enumerated().map { k, cruiser in
            Patrol(rng: Rng(k == 0 ? run + 66 : run + 6600 + k), police: cruiser, traffic: traffic, taxi: taxi,
                   blocked: { [unowned self] in (self.robbery?.state.active ?? false) || traffic.policeCars.contains { !$0.patrol } },
                   capture: true, resume: true,
                   onSpotted: { [unowned self] cop in self.game.onSound?(.copSpotted(x: cop.x, z: cop.z)) },   // L2136: pick and the chirp
                   onCaught: { [unowned self] _, ram in self.bust(ram) },
                   onRammed: { [unowned self] cop in self.onPatrolRammed?(cop) },
                   onLost: { [unowned self] _ in self.lostThem(1) }, onHid: { _ in })
        }
        for (k, p) in patrols.enumerated() {
            p.state.cooldown += Double(k) * 12
            p.slip = { [unowned self] in self.game.parts?.owned.gear().slip ?? 1 }   // the chameleon paint
        }
        guard let story, let bank = story["bank"] as? [String: Any], let door = bank["door"] as? [String: Double] else {
            print("[native] story.json is not in the bundle: no robbery (run tools/storystate.mjs)")
            buildRace(story)
            return
        }
        // `-getaway classic`: the four checkpoints, as `?getaway=classic`.
        setGetawayMode(UserDefaults.standard.string(forKey: "getaway"))
        if debug.robbery != "off" { buildRobbery(story, door: XZ(x: door["x"]!, z: door["z"]!)) }
        buildRace(story)
    }

    /// The police have lost the taxi: worth `score` to the highlight reel (Game/Highlights.swift `lost`).
    private func lostThem(_ score: Double) {
        if let crash = game.crash { crash.reels?.spotter.lost(crash.simClock, score) }
    }

    // MARK: building

    private func buildRobbery(_ story: [String: Any], door: XZ) {
        let traffic = traffic, taxi = taxi, fares = fares
        let arrest = StoryArrest(Arrest(traffic: traffic, taxi: taxi, inShot: { [unowned self] x, z in self.inShot(x, z) },
                                        planOrigin: { car in let o = planOrigin(car); return ArrestOrigin(i: o.i, j: o.j, d: o.d) },
                                        findRoute: { from, i, j in findRoute(RouteFrom(i: from.i, j: from.j, d: from.d), (i, j), .service) }),
                                 traffic: traffic)
        self.arrest = arrest
        // main.js L1946.
        let robbery = Robbery(site: RobberySite(door: door), taxi: taxi, fares: fares, traffic: traffic, arrest: arrest,
            onBoard: { [unowned self] fare in self.robberBoarded(fare) },
            holdAlarm: true,
            busy: { [unowned self] in self.patrolBusy() || self.eventShut("bank") },
            // Not between timed shifts: the drop-off is the end of the event, and the next shift is seconds away.
            handOff: { [unowned self] cops in if self.game.flow?.wavesForFares()?.timed != true { _ = self.pursueNearest(cops) } },
            inShot: { [unowned self] x, z in self.inShot(x, z) },
            scripted: true, trigger: "fare",
            forced: { [unowned self] in self.debug.robbery == "1" || self.debug.robbery == "now" },
            // The police have lost the taxi: the drop-off is on the map now, and marked, as at the bank.
            onCooled: { [unowned self] fare in
                self.lostThem(1.25)
                self.cue(.label("Lost them!", cls: [], ms: nil, center: nil))
                self.cue(.haptic("perfect"))
                self.taxi.route = []
                self.taxi.pendingTarget = nil
                _ = self.fares.markDirected(fare)
            },
            // Seen again on the way there: no drop-off any more, so no route to it either.
            onRespotted: { [unowned self] _ in
                self.cue(.label("Spotted!", cls: [], ms: nil, center: nil))
                self.cue(.haptic("bump"))
                self.taxi.route = []
                self.taxi.pendingTarget = nil
            },
            slip: { [unowned self] in self.game.parts?.owned.gear().slip ?? 1 })
        self.robbery = robbery
        if UserDefaults.standard.string(forKey: "spook") != "classic" { buildSpook(robbery) }
        // The cut (L2986) and the bank stop it hands the fare loop (L3000).
        if let url = Bundle.main.url(forResource: "story", withExtension: "json"), let site = BankJobSite.load(url) {
            let job = BankJob(site: site, bystander: bystander, cashTrail: cashTrail, controller: camera,
                              setDoor: { side, angle in traffic.setTaxiDoor(side, angle) },
                              play: { [unowned self] name, at in self.game.onSound?(.play(name, x: at?.x, z: at?.z)) },   // L2992
                              scenery: false, skippable: false, classicFraming: false,
                              cars: { traffic.cars.map { BankJobCar(x: $0.x, z: $0.z, yaw: $0.yaw, isTruck: $0.isTruck, isTaxi: $0.isTaxi, len: $0.len) } })
            bankJob = job
            fares.setBankStop(BankStop(junction: robbery.junction, x: job.home.x, z: job.home.z, away: job.along,
                                       swapReady: { fare in robbery.swapReady(promised: fare.quest) },
                                       canOffer: { robbery.canOffer() }, tight: true))
            if let kit = game.kit, let node = kit.node("bank-bystander-figure") {
                let rig = T3Rig(kit: kit)
                let missing = rig.bind(bystander.group, to: node)
                if !missing.isEmpty { print("[native] story: the bystander lacks \(missing.prefix(4))") }
                bystanderRig = rig
            }
        }
        // The helicopter (L3129) and main.js `heliTarget`.
        var westClear = -Double.infinity
        if let ph = (try? JSONSerialization.jsonObject(with: Data(contentsOf: Bundle.main.url(forResource: "story", withExtension: "json")!))) as? [String: Any],
           let v = (ph["policeheli"] as? [String: Any])?["WEST_CLEAR_X"] as? NSNumber { westClear = v.doubleValue }
        heli = PoliceHeli(rng: Rng(Int(game.runSeed) + 457), groundY: { x, z in deckHeightAt(x, z).y }, westClearX: westClear)
        spotter = PoliceHeliSpotter(.init(
            off: { [unowned self] in self.robbery == nil || fares.state.gameOver },
            active: { robbery.state.active },
            alarmed: { robbery.state.alarmed },
            riding: { fares.state.fares.first { $0.robber && $0.stage == "riding" }.map { (checkpointsTotal: $0.checkpointsTotal, checkpointsLeft: $0.checkpoints?.count ?? 0) } },
            taxi: { PoliceHeliSpotter.Car(x: taxi.x, z: taxi.z, yaw: taxi.yaw, v: taxi.v, crashed: taxi.crashed) },
            arrestActive: { arrest.active() },
            figure: { arrest.scene.figure() },
            boarder: { arrest.scene.boarder() },
            convergeJunction: { arrest.scene.state.phase == "converge" ? arrest.scene.junction().map { XZ(x: nodeX($0.i, $0.j), z: nodeZ($0.i, $0.j)) } : nil },
            car: { o in let c = o as! Car; return PoliceHeliSpotter.Car(x: c.x, z: c.z, yaw: c.yaw, v: c.v, crashed: c.crashed) },
            inFleet: { o in traffic.policeCars.contains { $0 === (o as! Car) } },
            lastSeen: {
                let s = robbery.state
                guard s.heatChase, !s.seen, let at = s.lastSeen else { return nil }
                return XZ(x: nodeX(at.i, at.j), z: nodeZ(at.i, at.j))
            }))
    }

    /// main.js `createSpook` and its four listeners. Silent on the pill until there is a recording for it; a
    /// cop caught has the bump's own sound.
    private func buildSpook(_ robbery: Robbery) {
        let run = Int(game.runSeed), taxi = taxi
        let s = Spook(taxi: taxi, traffic: traffic, robbery: robbery, rng: Rng(run + 947), fxRng: Rng(run + 948),
                      inShot: { [unowned self] x, z in self.inShot(x, z) })
        s.onTake = { [unowned self] x, z in
            self.cue(.label("Boo!", cls: [], ms: nil, center: nil))
            self.game.fx?.sparks.burst(x, ROAD_Y + 1.4, z, taxi.yaw, 26, 10, floor: ROAD_Y, tint: SPOOK_GLOW)
            self.game.fx?.dust.burst(x, z, 0, 18, 0.8, tint: SPOOK_ORB, ring: 1)
            self.camera.kickShake(StoryWire.BUMP_SHAKE * 1.6)
            self.cue(.haptic("perfect"))
        }
        s.onCatch = { [unowned self] pay in
            self.cue(.haptic("bump"))
            self.fares.credit(Double(pay))
            self.cue(.earning(pay, at: nil))
        }
        // The taxi's nose coming down on one, and the cop going pop under it a moment later.
        s.onShut = { [unowned self] x, z in
            self.game.onCrashCue?(.thump(gain: 0.8))
            self.game.fx?.sparks.burst(x, ROAD_Y + 0.6, z, taxi.yaw, 18, 9, floor: ROAD_Y, tint: SPOOK_GLOW)
            self.camera.kickShake(StoryWire.BUMP_SHAKE * 1.5)
            self.cue(.haptic("bump"))
        }
        s.onPop = { [unowned self] x, z in self.game.fx?.dust.burst(x, z, taxi.yaw, 16, 0.6, tint: SPOOK_ORB) }
        spook = s
    }

    private func buildRace(_ story: [String: Any]?) {
        if debug.race == "classic" { return }
        let r = story?["race"] as? [String: Any]
        let traffic = traffic, taxi = taxi
        // main.js L3565, on the default path.
        let race = Race(
            rng: Rng(Int(game.runSeed) + 743), traffic: traffic,
            // Only the finish's staged drive-in: the player drives the race (`steered`).
            routeTo: { target in
                guard let route = findRoute(planOrigin(taxi), (target.i, target.j)) else { return false }
                taxi.route = route
                taxi.routeConsumed = false
                taxi.pendingTarget = target
                taxi.parked = false
                return true
            },
            blocked: { [unowned self] in self.raceBlocked() },
            interrupted: { [unowned self] in taxi.staged || self.getaway() || self.patrolBusy() || self.fares.state.gameOver },
            canStart: { [unowned self] in self.fares.carrying() == nil },
            seen: { [unowned self] car, keep in self.inShot(car.x, car.z, keep ? 2 : -2) },
            delivered: { [unowned self] in self.fares.state.delivered },
            onEvent: { [unowned self] type, detail in self.onRaceEvent(type, detail) },
            soon: debug.race == "1", bass: { [unowned game] in game.musicBass() },   // L3588 `sfx.bass`
            hydraulics: true, readyGate: false, lateReveal: true, snapCut: true, firstDue: nil,
            dueNow: { [unowned self] in self.storyOnly() ? self.game.offDuty?.events.open("race") ?? false : nil },
            // main.js `atOnce`; `-raceoffer classic` waits for the racer to come within reach, as Story does.
            atOnce: { [unowned self] in !raceOfferClassic && self.storyOnly() && (self.game.offDuty?.events.open("race") ?? false) },
            loco: { [unowned game] in game.boost.state.held },
            rocketStart: true, fishtail: true, midFlag: false, steered: true,
            kick: { [unowned game] in
                let v = boostCruise() * DRIFT_CHAIN.exit[0]
                game.freeDrive?.kick(DRIFT_CHAIN.carry[0], v)
                taxi.v = max(taxi.v, v)
            },
            racerGlow: r?["racerGlow"] as? String ?? "#2FE6FF", waypoint: r?["waypoint"] as? String ?? "#FFFFFF")
        self.race = race
        fares.setHold { race.holdsBoard() }
    }

    // MARK: main.js's gates

    /// `storyOnlyEvents()` (L1621): Arcade has no bank rider and no racer.
    func storyOnly() -> Bool { flow?.storyOnlyEvents() ?? false }
    /// `eventShut(name)`: ...except in the break that offers this one (Game/OffDuty.swift).
    func eventShut(_ name: String) -> Bool { game.offDuty?.shut(name) ?? storyOnly() }
    /// `getaway()` (L2108).
    func getaway() -> Bool { robbery?.state.active ?? false }
    /// `heatOn()`: the heat for the meter, from the alarm until it runs out (UI/GameBridge.swift).
    func heatShown() -> (heat: Double, seen: Bool, scared: Bool)? {
        guard let s = robbery?.state, s.alarmed, s.heat > 0, !fares.state.gameOver else { return nil }
        return (s.heat, s.seen, s.spook)
    }
    /// Timed shifts set their own count, by shift (`patrolsFor`).
    private func patrolsOut() -> Int {
        if let w = flow?.wavesForFares(), w.timed { return patrolsFor(w.state.wave) }
        return Difficulty.patrolCount()
    }
    private func patrolOut(_ k: Int) -> Bool { k < patrolsOut() || patrols[k].state.phase != "off" }
    /// `patrol.busy`.
    func patrolBusy() -> Bool { patrols.contains { $0.busy() } }
    /// `patrol.state`: the busy patrol's, else the first's.
    var patrolState: Patrol.State { (patrols.first { $0.busy() } ?? patrols[0]).state }
    /// `patrol.pursueNearest` (L2170): a patrol with no car of its own first.
    @discardableResult func pursueNearest(_ cops: [Car]) -> Car? {
        let free = patrols.indices.filter { patrolOut($0) && patrols[$0].state.cop == nil }
        for k in free.isEmpty ? [0] : free { if let cop = patrols[k].pursueNearest(cops) { return cop } }
        return nil
    }
    /// The collision pass's bump on a cop (main.js L4143, `onBump`): `patrol.rammed(other)`. For the
    /// crash slice to call when it wires `collisions.onBump`.
    func copBumped(_ other: Car) { if other.police { for p in patrols { p.rammed(other) } } }
    /// The depot's `patrol.hideout()` (L1853).
    @discardableResult func hideout() -> Bool { patrols.map { $0.hideout() }.contains(true) }

    /// fares.js `bankOpen` (L1639): Story or the bank's break, and not on a day the bank is shut.
    func bankOpen() -> Bool {
        if robbery == nil || eventShut("bank") { return false }
        if debug.robbery == "1" || debug.robbery == "now" { return true }
        return flow?.today.map { $0.day.bank != "off" } ?? true
    }
    /// `forceRob` / `forceBank` (L1644-1647): Monday, or the launch argument.
    func bankForced() -> Bool {
        debug.robbery == "1" || debug.robbery == "now" || flow?.today?.day.bank == "force"
    }
    private func raceBlocked() -> Bool {
        let dayOff = !(debug.race == "1") && (flow?.today.map { !$0.day.race } ?? false)
        return dayOff || eventShut("race") || taxi.staged || getaway() || patrolBusy() || fares.state.gameOver
            || (flow?.fareLoopHeld(openingRunning: game.openingBusy, wipeCovering: game.wipeCovering()) ?? false)
    }
    /// `raceAsking()` (L3635): "Wanna race?" is up, waiting on its "Yep" or "Nope".
    func raceAsking() -> Bool { (race?.offering() ?? false) && (race?.state.asked ?? false) }
    func brakesTaxi() -> Bool { race?.brakesTaxi() ?? false }

    /// main.js `inShot` (L6031): could the player be looking at (x, z), give or take `margin`?
    func inShot(_ x: Double, _ z: Double, _ margin: Double = 6) -> Bool {
        let p = camera.project(SIMD3(x, 0, z))
        let w = game.viewSize.x, h = game.viewSize.y
        let sx = (p.x + 1) / 2 * w, sy = (1 - p.y) / 2 * h
        let m = margin * h / (2 * camera.viewZoom())
        return sx > -m && sx < w + m && sy > -m && sy < h + m
    }

    // MARK: the screens' part

    private func cue(_ c: StoryCue) {
        // A buzz goes out on the frame it happens, beside the sounds (Game.onSound), rather than
        // waiting for the bridge to drain the screens' cues.
        if case .haptic(let name) = c { game.onSound?(.haptic(name)); return }
        cues.append(c)
    }
    func takeCues() -> [StoryCue] { defer { cues = [] }; return cues }
    private func say(_ channel: String, _ title: String, _ line: String, at: @escaping () -> SIMD3<Double>?,
                     replies: [String] = [], tagOnly: Bool = false, quest: Bool = false, tapDismisses: Bool = false) {
        talkIds += 1
        talk[channel] = StoryTalk(id: talkIds, title: title, line: line, at: at, tagOnly: tagOnly, quest: quest,
                                  replies: replies, tapDismisses: tapDismisses)
    }
    private func hush(_ channel: String) { talk[channel] = nil }
    private func raceTalkAt() -> SIMD3<Double>? { race?.rivalAt().map { SIMD3($0.x, 2.2, $0.z) } }

    /// A sim-time setTimeout for the race's beats (`game.timers` would do, but the race's own are
    /// cancelled by a reset as `raceWatchTimer` is).
    private func after(_ ms: Double, _ fn: @escaping () -> Void) { raceAfter.append((game.timers.now + ms, fn)) }

    // MARK: the robbery

    /// `onBoard` (L1974): the robber took the seat. The bank job's cut plays first, with the world
    /// stopped, and opens the door itself as the robber reaches it.
    private func robberBoarded(_ fare: Fare) {
        taxi.route = []
        taxi.pendingTarget = nil
        traffic.setTaxiOccupied(true)
        // `dispatchToDropoff`: steered, the drop-off is marked and the driving is the player's.
        _ = fares.markDirected(fare)
        // The full tank is Joystick mode's anyway (bottomless).
        cue(.haptic("pick"))
        robberDoorOpen = true
        robberBoarding = true
        guard let job = bankJob else { robberIn(); return }
        // A block person is the one already standing in the slot; the classic robber is a rig of its own.
        let figure = fare.slot.passenger.standing?.block ?? Person()
        robberFigure = figure
        if fare.slot.passenger.standing?.block == nil, let kit = game.kit, let slot = kit.node("fareSlot\(fare.slot.index)"),
           let passenger = kit.node("passenger", under: slot), let post = kit.node("post", under: passenger),
           let node = kit.node("person", under: post) {
            let rig = T3Rig(kit: kit)
            rig.bind(figure.group, to: node)
            robberRig = rig
        }
        let p = fare.slot.passenger
        let fares = fares
        job.begin(BankJobFare(origin: { p.groupPosition }, setVisible: { p.groupVisible = $0 }, standing: figure,
                              setBoardingSide: { fare.boardingSide = $0 }),
                  BankJobCar(x: taxi.x, z: taxi.z, yaw: taxi.yaw, isTaxi: true)) { [unowned self] at in
            fares.boardScripted(fare, at.x, at.z)
            self.robberIn()
        }
    }

    /// `robberIn` (L2017): the robber is in the car. Stop the world and let them speak
    /// (`robberLine.open()`, L1915); the alarm waits for the line to be tapped away.
    private func robberIn() {
        robberBoarding = false
        robberRig = nil
        robberFigure = nil
        if robberLineOpen { return }
        robberLineOpen = true
        let taxi = taxi
        // The dimmed pool round the cab (`#robber-spot`) is UI/StoryBridge.swift's, on `robberLineOpen`.
        say("robberLine", "Bank robber", robberLines.pick(StoryWire.ROBBER_LINES),
            at: { SIMD3(taxi.x, StoryWire.ROBBER_TIP_Y, taxi.z) }, tapDismisses: true)
    }

    /// robberline.js `close` and its `onDone` (L1925): the getaway starts.
    func closeRobberLine() {
        guard robberLineOpen else { return }
        robberLineOpen = false
        hush("robberLine")
        robbery?.raiseAlarm()
        radioIn = StoryWire.RADIO_DELAY
        bankJob?.release()
    }

    /// L9218-9223, on the first frame nothing is frozen: slam the door the robber came in by, if
    /// the getaway is still on. True: play it.
    func doorSlamDue() -> Bool {
        guard robberDoorOpen && !robberBoarding else { return false }
        robberDoorOpen = false
        return (robbery?.state.active ?? false) && !fares.state.gameOver
    }

    /// `copNearestBank` (L6080).
    private func copNearestBank() -> Car? {
        guard let door = robbery?.site.door else { return nil }
        return traffic.policeCars.filter { !$0.patrol }.min { hypot($0.x - door.x, $0.z - door.z) < hypot($1.x - door.x, $1.z - door.z) }
    }

    // MARK: the bust

    /// `bustByPolice(ram)` (L4416): the catch is a ram played as a bump, then the bust's ending.
    func bust(_ ram: Ram?) {
        guard let flow, !fares.state.gameOver, !taxi.crashed, !taxi.untouchable else { return }
        if let ram {
            let closing = max(StoryWire.RAM_MIN_CLOSING, ram.closing)
            camera.kickShake(StoryWire.RAM_SHAKE)
            game.onSound?(.bustRam)                          // L4425
            if let fx = game.fx {
                fx.impact.fire(ram.x, ram.z, closing)
                let normalYaw = atan2(-ram.nz, ram.nx)
                let count = 8 + Int((closing * 0.5).rounded())
                fx.sparks.burst(ram.x, ROAD_Y + 0.6, ram.z, normalYaw + Double.pi / 2, count, closing * 0.5)
                fx.sparks.burst(ram.x, ROAD_Y + 0.6, ram.z, normalYaw - Double.pi / 2, count, closing * 0.5)
                fx.dust.burst(ram.x, ram.z, taxi.yaw, 8, 0.5, tint: fx.dust.wreckSmokeTint, linger: 0.7)
            }
            game.crash?.taxiDamage.hit(ram.x, ram.z)         // L4436: the dent
            let v = closing * StoryWire.RAM_SHOVE
            ramShove = (taxi.x, taxi.z, ram.nx * v, ram.nz * v, 0)
        } else {
            game.onSound?(.haptic("bust"))
            camera.kickShake(0.9)
        }
        bustSpot = ramShove.map { XZ(x: $0.x + $0.vx / CARRY_DRAG, z: $0.z + $0.vz / CARRY_DRAG) } ?? XZ(x: taxi.x, z: taxi.z)
        // main.js has one `endSpot` for every ending: handing it to the crash wire is what puts the
        // pull-in under the iris (`* iris.zoom()`, its quicker ease) and lets the iris close on it.
        game.crash?.bustEnding(bustSpot!)
        // The flow's bust: the hold, `fares.crash("The fuzz caught you slippin'.", 'Busted!')`, and
        // `.end`, which stops the taxi and lets go of the boost.
        game.perform(flow.busted())
    }

    // MARK: the frame

    /// The freezes in `frame()` (L9185-9214): the bank job's cut and the racer's question stop the
    /// world, and only they tick. True: the rest of the tick is skipped.
    func frozen(_ dt: Double) -> Bool {
        if robberLineOpen { return true }
        if let job = bankJob, job.running() {
            job.update(dt, game.aspect)
            // main.js L9206: the L's deck thins over the cut's own subjects (`fadePoints`).
            game.ltrain?.setFadePoints(job.fadePoints().map { ($0.x, $0.z, nil) })
            return true
        }
        if raceAsking() { return true }
        return false
    }

    /// Before `traffic.update`: the bust's shove (L9504), the race's brake (L9367) and the helicopter (L9405).
    func beforeTraffic(_ dt: Double) {
        if var s = ramShove {
            s.age += dt
            let k = carryTravel(s.age)
            taxi.x = s.x + s.vx * k
            taxi.z = s.z + s.vz * k
            ramShove = s
        }
        if brakesTaxi() { taxi.braking = true }
        if let heli {
            var target = spotter?.heliTarget(dt)
            if debug.heli && !fares.state.gameOver && !(flow?.parked() ?? true) {
                target = PoliceHeliTarget(x: taxi.x, z: taxi.z, yaw: taxi.yaw, moving: taxi.v > 1)
            }
            heli.update(dt, target, dark: game.darkBefore)
        }
        debugStart(dt)
    }

    /// After `traffic.update` (L9654-9671): the patrols, the getaway's pin, the cruisers.
    func afterTraffic(_ dt: Double) {
        let over = fares.state.gameOver
        for (k, p) in patrols.enumerated() where patrolOut(k) { p.update(dt, boosting: game.boost.isEngaged() && !over) }
        if getaway() && (robbery?.state.alarmed ?? false) && !over && !taxi.fakeSiren {
            let cops = traffic.policeCars.filter { !$0.patrol && !CopNotes.of($0).arrest && !$0.staged && !$0.spooked && !$0.beaten && !$0.spunOut }
            if let cop = getawayPin.update(dt, cops) {
                let ram = ramOf(cop, taxi)
                holdArrest(cop)
                getawayPin.reset()
                bust(ram)
            }
        } else {
            getawayPin.reset()
        }
        for cruiser in cruisers {
            cruiser.update(dt)
            // While it wears a traffic car, the car is drawn as the ordinary police car it is, where
            // traffic left a hole for the skin, and its fade is that car's instance alpha
            // (`cruiserFades`, a dissolve as the web's alphaHash). Once it is let loose off the map the
            // traffic car is retired and the cruiser's own shell drives on: `pose(kit:)` draws that
            // from the kit, dissolving and dropping its shadow at half as this skin does.
            if let cop = cruiser.state.cop, cruiser.shellVisible, let m = cop.skinMatrix, cruiser.opacity > 0 {
                traffic.writeAmbient(cop, m)
                // writeAmbient lights the lamps full; the skin's own level (the cruiser's lamps) wins.
                traffic.writeLamps(cop, cop.skinLamps, m)
            }
        }
    }

    /// After the street's modules (L9715-9719): the race.
    func afterStreet(_ dt: Double) {
        updateEventMark()
        guard let race else { return }
        if fares.state.gameOver { race.abandon() }
        // Not taken, the racer goes when the break does.
        if eventShut("race") { race.withdraw() }
        race.update(dt)
        #if os(tvOS)
        askByDrivingUp(race)
        #endif
        if race.state.phase == "waiting" && talk["raceTalk"] != nil { hush("raceTalk") }
        let now = game.timers.now
        let due = raceAfter.filter { $0.at <= now }
        raceAfter.removeAll { $0.at <= now }
        for d in due { d.fn() }
        if let at = raceWatchAt, now >= at { raceWatch = nil; raceWatchAt = nil }
    }

    /// Before `fares.update`, inside the fare loop's own hold (L9889): the robbery, and dispatch's call.
    func beforeFares(_ dt: Double) {
        robbery?.update(dt)
        if radioLeft > 0 {
            radioLeft -= dt
            if radioLeft <= 0 || fares.state.gameOver { hush("radio") }
        }
        if radioIn > 0 {
            radioIn -= dt
            if copChat, radioIn <= 0, robbery?.state.alarmed == true, !fares.state.gameOver, let cop = copNearestBank() {
                // radio.js `show(ROBBERY_CALL, cop)`: pinned over the cop, where it last was a cop.
                var last = SIMD3(cop.x, StoryWire.RADIO_TIP_Y, cop.z)
                say("radio", "Police dispatch", "{10-65} in progress!", at: {
                    if cop.police { last = SIMD3(cop.x, StoryWire.RADIO_TIP_Y, cop.z) }
                    return last
                })
                radioLeft = StoryWire.RADIO_LINGER
            }
        }
        updateBankMark()
    }

    /// One fare event, before the game's own handling. True: the event is the story's alone (`swapped`).
    func fareEvent(_ e: FareEvent) -> Bool {
        switch e.type {
        case "swapped":                                      // L9945
            robbery?.swap()
            updateBankMark()
            return true
        case "robber-missed":                                // L10092: a strike, as `missed` is
            if let flow { game.perform(flow.fareEvent(.missed)) }
        case "delivered":                                    // applyWorldPressure (L6406)
            applyPressure()
        default: break
        }
        return false
    }

    /// `patrol.setCooldownRange(difficulty.policeCooldown(delivered))`.
    func applyPressure() {
        let r = Difficulty.policeCooldown(Double(fares.state.delivered))
        for p in patrols { p.setCooldownRange(r.0, r.1) }
    }

    /// The "!" over the bank rider while they wait (`updateBankMark`, L3655), at the marker's
    /// anchor: its group is slid to the frame edge while they are out of frame, and up toward the camera.
    /// StoryBridge takes it down there (`#bank-mark.at-edge`).
    private func updateBankMark() {
        let fare = fares.waitingAll().first { $0.quest && $0.slot.marker.groupVisible }
        if let fare {
            if talk["bankMark"] == nil {
                let m = fare.slot.marker
                say("bankMark", "", "", at: { let a = m.anchorPoint(); return SIMD3(a.x, FareMarkerConsts.MARKER_BASE, a.z) }, tagOnly: true, quest: true)
            }
        } else if talk["bankMark"] != nil { hush("bankMark") }
    }
    /// The "!" over an off-duty event's mark (`updateEventMark`, L4131): Game/OffDuty.swift says where.
    private func updateEventMark() {
        if game.offDuty?.mark() != nil {
            if talk["eventMark"] == nil {
                say("eventMark", "", "", at: { [unowned self] in self.game.offDuty?.mark().map { SIMD3($0.x, FareMarkerConsts.MARKER_BASE, $0.z) } },
                    tagOnly: true, quest: true)
            }
        } else if talk["eventMark"] != nil { hush("eventMark") }
    }

    /// The press of Loco Mode (`holdLocoMode`, L6846): a fistful of notes off a getaway.
    func locoPressed() {
        if fares.robbing() { cashTrail.kick(taxi, TAXI_TAILPIPE_HEIGHT + deckHeightAt(taxi.x, taxi.z).y, CashTrail.TRAIL_SCALE) }
    }

    /// Late in the frame (L10286-10348): the cop lights, the cash trail, the two glows.
    func lateFx(_ dt: Double) {
        copLights.update(traffic.policeCars, XZ(x: taxi.x, z: taxi.z), traffic.stats.time,
                         fake: taxi.fakeSiren ? game.parts?.siren.lit : nil)
        let spilling = game.boost.isActive() && fares.robbing() && !fares.state.gameOver
        cashTrail.feed(dt, spilling, taxi, TAXI_TAILPIPE_HEIGHT + deckHeightAt(taxi.x, taxi.z).y, CashTrail.TRAIL_SCALE)
        cashTrail.update(dt)
        sirenGlow.update(nearestLitCruiser().map { SirenGlowCruiser($0) }, XZ(x: taxi.x, z: taxi.z))
        robberyGlow.update(dt, (robbery?.state.alarmed ?? false) && !(robbery?.state.spook ?? false) && !fares.state.gameOver, traffic.stats.time)
    }

    /// L10284-10288, after the taxi's own rubber and plume (`fx.updateLate`): the racer's tailpipe
    /// flame (`racerFlame`, lit above RACER_FLAME_SPEED), the cops' rubber, the race loser's and the
    /// burnout on the line.
    func streetFx(_ dt: Double) {
        guard let fx = game.fx else { return }
        if !rubberWired {
            rubberWired = true
            rubber.skid = { [unowned fx] x, z, yaw in fx.skids.add(x, z, yaw) }
            rubber.puff = { [unowned fx] x, z, yaw, scale, spread in fx.dust.add(x, z, yaw, scale, spread) }
            rubber.rearRubber = { [unowned fx] car in fx.taxiFx.stampRearRubber(car) }
            rubber.rearAxleBack = fx.taxiFx.axles.rearAxleBack
            rubber.rearTrack = fx.taxiFx.axles.rearTrack
        }
        let racer = race?.state.car
        fx.racerFlame.update(dt, racer.map { LocoFlameCar($0) } ?? StoryWire.noCar, racer.map { $0.racer && $0.v > StoryWire.RACER_FLAME_SPEED } ?? false)
        rubber.copRubber(traffic.policeCars)
        rubber.raceRubber()
        rubber.raceBurnout(dt, taxi, (race?.burningOut() ?? false) && !fares.state.gameOver)
    }
    private var rubberWired = false
    /// 1.5x ordinary cruise (8.5): reached a second or so off every corner on the racer's 21.7 ceiling.
    static let RACER_FLAME_SPEED = 12.75
    /// main.js `NO_CAR`: the plume's car when there is no racer, crashed so it goes out.
    private static let noCar: LocoFlameCar = { var c = LocoFlameCar(); c.crashed = true; return c }()

    /// `nearestLitCruiser` (L5465): the first cruiser when none is lit.
    private func nearestLitCruiser() -> Police? {
        var best = cruisers[0]
        var bestD = Double.infinity
        for c in cruisers where c.state.lit {
            let d = hypot(c.position.x - taxi.x, c.position.z - taxi.z)
            if d < bestD { best = c; bestD = d }
        }
        return best
    }

    /// The camera's claims (L9721-9824) that are the story's: the bust's pull-in (`endSpot`), the
    /// faceoff and the race's finale. True: the camera is taken this frame.
    /// Something else has moved the camera in or out: back to where the player had it once that lets go.
    @discardableResult func rememberZoom() -> Double {
        let home = raceZoomHome ?? camera.state.zoom
        raceZoomHome = home
        return home
    }
    func frameCamera(_ dt: Double) -> Bool {
        if let home = raceZoomHome, raceShot == nil, raceWatch == nil, bustSpot == nil,
           !(game.offDuty?.lunch?.ordering() ?? false) {
            camera.easeZoom(home, dt, game.aspect)
            if abs(camera.state.zoom - home) < 0.05 { raceZoomHome = nil }
        }
        if let s = bustSpot {
            // Only without the crash wire: with it, the bust's spot is the crash wire's `endSpot`, whose
            // rung (Game.updateCamera, L9809) comes first and pushes in under the iris.
            camera.focusOn(s.x, s.z, RunFlow.WRECK_ZOOM, dt, game.aspect, 2.4)
            return true
        }
        if let s = raceShot {
            camera.focusOn(s.x, s.z, StoryWire.RACE_SHOT_ZOOM, dt, game.aspect)
            return true
        }
        if let c = raceWatch, !fares.state.gameOver {
            camera.focusOn(c.x, c.z, StoryWire.RACE_WATCH_ZOOM, dt, game.aspect)
            return true
        }
        return false
    }

    /// After the camera (L9851): the bank job on game time.
    func afterCamera(_ dt: Double) {
        bankJob?.tick(dt, alarm: getaway() && !fares.state.gameOver, aspectRatio: game.aspect, narrow: true)
    }

    // MARK: launch arguments

    private func debugStart(_ dt: Double) {
        guard !debugDone, let flow, !flow.parked(), !game.openingBusy else { return }
        debugT += dt
        if debug.patrol {
            for (k, p) in patrols.enumerated() where patrolOut(k) && p.state.phase == "off" { p.state.cooldown = 0 }
        }
        if let at = debug.bust {
            if debugT < at { return }
            // Struck on the right flank (the side `stampRearRubber`'s +sin/+cos offset reaches), shoved left.
            let rx = sin(taxi.yaw), rz = cos(taxi.yaw)
            bust(Ram(x: taxi.x + rx * 1.1, z: taxi.z + rz * 1.1, nx: -rx, nz: -rz, closing: 12))
            print("[story] -bust: busted at \(String(format: "%.2f, %.2f", taxi.x, taxi.z))")
        }
        if debug.robbery == "now" && debugT < 1 { return }
        if debug.robbery == "now" { robbery?.force() }
        debugDone = true
    }

    // MARK: the race's words and beats (`onRaceEvent`, L3677-3866)

    private func onRaceEvent(_ type: String, _ detail: RaceDetail) {
        let at = { [weak self] in self?.raceTalkAt() }
        switch type {
        case "available":
            say("raceTalk", "", "", at: at, tagOnly: true, quest: true)
        case "asked":
            cue(.haptic("snap"))
            say("raceTalk", "Street racer", "Wanna {race}?", at: at, replies: ["Yep", "Nope"])
        case "unavailable":
            hush("raceTalk")
        case "accepted":
            fares.undirect()
            cue(.haptic("pick"))
            say("raceTalk", "Street racer", "You're {on!}", at: at)
            after(StoryWire.RACE_CUT_DELAY) { [weak self] in
                guard let self, let race = self.race, race.state.phase == "cut" else { return }
                self.cue(.wipe(holdMs: StoryWire.RACE_CUT_HOLD, atBlack: { [weak self] in self?.race?.stage() }))
            }
        case "staged":
            if let x = detail.x, let z = detail.z {
                raceShot = XZ(x: x, z: z)
                if raceZoomHome == nil { raceZoomHome = camera.state.zoom }
                camera.cutTo(x, z, StoryWire.RACE_SHOT_ZOOM, camera.state.yaw, game.aspect)
            }
            say("raceTalk", "Street racer", "Round the flag and back.", at: at)
        case "declined":
            raceShot = nil
            say("raceTalk", "Street racer", "Next time, then.", at: at)
            after(StoryWire.RACE_DECLINE_MS) { [weak self] in
                guard let self, let race = self.race, !race.offering(), !race.busy() else { return }
                self.hush("raceTalk")
            }
        case "lined-up":
            raceShot = nil
            hush("raceTalk")
            game.mapCamera.releaseCameraToPlayer()           // L3733, the tutorial's framing with it
            if let x = detail.x, let z = detail.z {
                let taxi = taxi
                camera.peekAt(x, z, { XZ(x: taxi.x, z: taxi.z) }, { [weak self] in
                    self?.game.cameraTakenOver = false
                    self?.race?.countIn()
                }, onLook: { [weak self] in self?.race?.revealFinish() }, hold: StoryWire.RACE_PEEK_HOLD)
            }
        case "ready":
            cue(.haptic("snap"))
            say("raceTalk", "Street racer", "{Ready}?", at: at)
        case "ready-nag":
            say("raceTalk", "Street racer", "Tap me when you're {ready}!", at: at)
        case "readied":
            cue(.haptic("pick"))
            hush("raceTalk")
        case "count":
            hush("raceTalk")
            cue(.label(String(detail.n ?? 0), cls: ["is-count", "is-countdown"], ms: RaceK.COUNT_STEP * 1000, center: StoryWire.RACE_COUNT_Y))
            cue(.haptic("snap"))
            // The full tank on the "3" is Joystick mode's anyway.
        case "go":
            cue(.label("Go!", cls: ["is-count", "is-countdown"], ms: nil, center: StoryWire.RACE_COUNT_Y))
            cue(.haptic("loco"))
        case "rocket-start":
            game.onSound?(.kick)                             // drift-kick and `sfx.locoOn` (L3772-3774)
            camera.kickShake(0.5)
            if let fx = game.fx {                            // L3780-3786: all four tyres' rubber, the bark of flame
                fx.taxiFx.stampAllRubber(taxi)
                fx.flames.bark(taxi)
            }
        case "fishtail":
            cue(.haptic("snap"))
            game.onSound?(.play("skid", x: nil, z: nil))     // L3792
            if let fx = game.fx {                            // L3793-3794: the rear pair's rubber, the launch window held open
                fx.taxiFx.stampRearRubber(taxi)
                fx.taxiFx.launchSkidT = max(fx.taxiFx.launchSkidT, FISHTAIL_TIME)
            }
        case "rounded":
            cue(.label("Head back!", cls: ["is-count"], ms: StoryWire.RACE_LABEL_MS, center: nil))
            cue(.haptic("snap"))
        case "home":
            cue(.haptic("snap"))
        case "arrival-cut":
            cue(.wipe(holdMs: StoryWire.RACE_CUT_HOLD, atBlack: { [weak self] in self?.race?.stageArrival() }))
        case "arrival":
            if let loser = detail.loser {
                raceWatch = loser
                if raceZoomHome == nil { raceZoomHome = camera.state.zoom }
                game.cameraTakenOver = false
                camera.cutTo(loser.x, loser.z, StoryWire.RACE_WATCH_ZOOM, camera.state.yaw, game.aspect)
            }
        case "skid":                                         // L3812: the loser pulling up, heard from the car
            rubber.raceSkid = detail.car                     // L3816: and rubber off its back wheels (`raceRubber`)
            if let car = detail.car { game.onSound?(.raceSkid(x: car.x, z: car.z)) }
        case "decided":
            rubber.raceSkid = nil                            // L3820
            let won = detail.winner == "taxi"
            cue(.label(won ? "You won!" : "You lost!", cls: ["is-count"], ms: StoryWire.RACE_LABEL_MS, center: StoryWire.RACE_COUNT_Y))
            cue(.haptic(won ? "pick" : "snap"))
            if raceWatch == nil { raceWatch = detail.loser }
            if raceZoomHome == nil { raceZoomHome = camera.state.zoom }
        case "won":
            fares.credit(RaceK.WIN_PAY)
            cue(.earning(Int(RaceK.WIN_PAY), at: nil))
            cue(.haptic("pick"))
            raceWatchAt = game.timers.now + StoryWire.RACE_MONEY_MS
        case "lost":
            let paid = fares.charge(RaceK.LOSE_COST)
            if paid > 0 { cue(.earning(-Int(paid), at: detail.car.map { SIMD3($0.x, 1, $0.z) })) }
            raceWatchAt = game.timers.now + StoryWire.RACE_MONEY_MS
        case "void":
            raceShot = nil
            raceWatch = nil
            rubber.raceSkid = nil                            // L3845
            cue(.label("Race off", cls: [], ms: nil, center: nil))
        default: break
        }
    }

    /// "Yep" (0) or "Nope" (1) under the racer's question.
    func raceReply(_ index: Int) {
        if index == 0 { acceptRace() } else { race?.decline() }
    }

    #if os(tvOS)
    /// With no finger to tap the racer, pulling up beside them asks (`GameUIActions.padAnswer` replies).
    private func askByDrivingUp(_ race: Race) {
        guard race.offering(), !race.state.asked, let at = race.rivalAt() else { return }
        if jsHypot(at.x - taxi.x, at.z - taxi.z) < StoryWire.PAD_ASK && fares.carrying() == nil && !fares.state.gameOver {
            print("[pad] pulled up by the racer"); race.ask()
        }
    }
    #endif

    /// `acceptRace` (L3892): the first tap asks, the second takes it on.
    private func acceptRace() {
        guard let race, !fares.state.gameOver, race.offering() else { return }
        if fares.carrying() != nil {
            say("raceTalk", "Street racer", "Drop your fare off first.", at: { [weak self] in self?.raceTalkAt() })
            return
        }
        if !race.state.asked { race.ask() } else { race.accept() }
    }

    /// A tap on the racer's tag or card (main.js L3624, `raceTalkRoot`'s pointerup): once it has
    /// asked, only "Yep" or "Nope" answer; at the line it readies, otherwise it takes the race on.
    func raceTalkTapped() {
        guard let race, !raceAsking() else { return }
        if race.state.phase == "ready" { _ = race.ready() } else { acceptRace() }
    }

    /// The racer's tag waiting at the screen edge, tapped (main.js L3612 `onEdgeTap`): the camera
    /// chases the racer and holds on it while it offers, and the first tap asks. False hands the
    /// press on to `raceTalkTapped`, as the web's listener does when this one does not stop it.
    func raceEdgeTapped() -> Bool {
        guard let race, race.offering(), !(game.fares?.state.gameOver ?? false), var last = race.rivalAt() else { return false }
        return game.lookAtTalker(last, chase: { [weak self] in
            if let at = self?.race?.rivalAt() { last = at }
            return last
        }, stillUp: { [weak self] in self?.race?.offering() ?? false }) {
            if !race.state.asked { race.ask() }
        }
    }

    /// The picker's race rules (L4922-4925, L4962): answers true if the tap was the race's. A tap on
    /// anything else turns an asked race down and goes on to the rest of the picker.
    func tap(_ ndc: SIMD2<Double>) -> Bool {
        // The robber's line is a full-screen catcher: a tap anywhere clears it.
        if robberLineOpen { closeRobberLine(); return true }
        guard let race else { return false }
        if raceAsking() { return true }
        let onRacer = racerHit(ndc)
        if onRacer && race.ready() { return true }
        if race.locked() { return true }
        if !onRacer { race.decline(); return false }
        acceptRace()
        return true
    }

    /// The 'race-offer' quad (HIT_W x HIT_H in the screen plane, centred VIEW_UP * (HIT_H / 2 - 1.5)
    /// over the racer's feet), tested in screen units since the quad faces the camera.
    private func racerHit(_ ndc: SIMD2<Double>) -> Bool {
        guard let race, race.pickables(), let at = race.rivalAt() else { return false }
        let p = camera.project(SIMD3(at.x, 0, at.z))
        let h = game.viewSize.y, w = game.viewSize.x
        let ppu = h / (2 * camera.viewZoom())
        let sx = (p.x + 1) / 2 * w, sy = (1 - p.y) / 2 * h - (RaceK.HIT_H / 2 - 1.5) * ppu
        let tx = (ndc.x + 1) / 2 * w, ty = (1 - ndc.y) / 2 * h
        return abs(tx - sx) <= RaceK.HIT_W / 2 * ppu && abs(ty - sy) <= RaceK.HIT_H / 2 * ppu
    }

    /// main.js `callOffPolice`: a new shift starts with no police on the road. No chase, no arrest still going on
    /// or junction held for it, no cruiser half way across town, and the helicopter goes home with nothing to
    /// follow. The shift's own patrols come in fresh. Done in the still frame under the shift's strips.
    func callOffPolice() {
        if getaway() { return }
        robbery?.callOff()
        resetPatrols()
        traffic.clearPolice()
        getawayPin.reset()
    }
    private func resetPatrols() {
        for (k, p) in patrols.enumerated() { p.reset(); p.state.cooldown += Double(k) * 12 }
    }
    /// main.js `arrestInShot`: is there a robber on the corner with their hands up, in frame? And has nobody
    /// got to them yet?
    var arrestInShot: Bool { arrest?.scene.figure().map { inShot($0.x, $0.z) } ?? false }
    var arrestConverging: Bool { arrest?.scene.state.phase == "converge" }

    // MARK: resets (rerun, L8790-8905)

    /// The run flow's commands, the story's part.
    func perform(_ c: RunFlow.Command) {
        guard case .reset(let step) = c else { return }
        switch step {
        case .robberyReset:
            robberBoarding = false                           // L8901-8902
            robberDoorOpen = false
            robberLineOpen = false
            hush("robberLine")
            robbery?.reset()
            spook?.reset()
            robberRig = nil
            robberFigure = nil
        case .raceReset: race?.reset()
        case .raceTalkHide: hush("raceTalk")
        case .patrolsReset:
            resetPatrols()
            applyPressure()
        case .clearPolice: traffic.clearPolice()
        case .getawayPinReset: getawayPin.reset()
        case .fxBurnOut: for _ in 0..<4 { cashTrail.update(15) }
        case .runVarsZero:
            raceShot = nil; raceZoomHome = nil; raceWatch = nil; raceWatchAt = nil; raceAfter = []
            radioIn = 0; radioLeft = 0
            ramShove = nil; bustSpot = nil
            rubber.reset()                                   // L8903-8904 `raceSkid`, `raceSkidAt`
            talk = [:]
            debugDone = false; debugT = 0
        default: break
        }
    }

    // MARK: drawing

    func pose(kit: Kit) {
        bankJob?.pose(kit: kit)
        spook?.pose(kit: kit)
        poseLooseCruisers(kit)
        bystanderRig?.write()
        // Over the fare board's own pose of the robber's slot, for as long as the cut has them.
        if bankJob?.running() == true { robberRig?.write() }
        heli?.pose(kit: kit)
        race?.pose(kit: kit)
        // The tap target is a hit quad, never drawn.
        kit.node("race-offer-hit")?.visible = false
        kit.node("cashtrail-notes")?.visible = cashTrail.live() > 0
        kit.node("cashtrail-bundles")?.visible = cashTrail.bundles() > 0
    }

    /// The cruisers' cars mid-fade, and how far (sim/police.js `opacity`, its alphaHash dissolve).
    func cruiserFades() -> [(Car, Double)] {
        cruisers.compactMap { c in
            guard let cop = c.state.cop, c.shellVisible, c.opacity > 0, c.opacity < 1 else { return nil }
            return (cop, c.opacity)
        }
    }

    /// The point lights (`coplight-*`, game/coplights.js, and sim/police.js's `lamp`): the two cop
    /// cars nearest the taxi, a pair each, and the lamped cruiser's two. Dark ones are left out.
    func pointLights() -> [PointLight] {
        var out: [PointLight] = []
        func add(_ p: SIMD3<Double>, _ c: V3, _ intensity: Double, _ distance: Double, _ decay: Double) {
            guard intensity > 0 else { return }
            out.append(PointLight(position: SIMD3(Float(p.x), Float(p.y), Float(p.z)),
                                  color: SIMD3(Float(c.x * intensity), Float(c.y * intensity), Float(c.z * intensity)),
                                  distance: Float(distance), decay: Float(decay)))
        }
        if debug.coplight {
            add(SIMD3(taxi.x + 4, copLights.LAMP_Y, taxi.z), copLights.RED, copLights.PEAK, copLights.RANGE, copLights.DECAY)
            add(SIMD3(taxi.x - 4, copLights.LAMP_Y, taxi.z), copLights.BLUE, copLights.PEAK, copLights.RANGE, copLights.DECAY)
        }
        for lamp in copLights.lights {
            add(lamp.redPosition, copLights.RED, lamp.redIntensity, copLights.RANGE, copLights.DECAY)
            add(lamp.bluePosition, copLights.BLUE, lamp.blueIntensity, copLights.RANGE, copLights.DECAY)
        }
        // The cruiser's lamps hang on its carrier group at (CABIN_X, 2.1 + CHASSIS_LIFT, -/+0.42)
        // (`lightBar`), PALETTE.lightRed / sirenBlue, distance 34, decay 1.7.
        for c in cruisers where c.lamps && (c.redLamp > 0 || c.blueLamp > 0) {
            let q = simd_quatd(ix: c.quaternion.x, iy: c.quaternion.y, iz: c.quaternion.z, r: c.quaternion.w)
            func at(_ z: Double) -> SIMD3<Double> { c.position + q.act(SIMD3(CABIN_X, 2.1 + CHASSIS_LIFT, z)) }
            add(at(-0.42), copLights.RED, c.redLamp, 34, 1.7)
            add(at(0.42), copLights.BLUE, c.blueLamp, 34, 1.7)
        }
        return out
    }

    /// sim/police.js's own group, one per cruiser in main.js's order (`police-cruiser`, its shell,
    /// body, housing, two pods and two front wheels), shown only for a cruiser let loose: the group at
    /// the cruiser's own position and quaternion, wheels straight (`release` zeroes them), the bar's
    /// pods as `update` leaves them.
    private struct CruiserShell {
        let group: KitNode, shell: KitNode, red: KitNode?, blue: KitNode?, wheels: [KitNode]
        /// body, housing, the two pods and the wheels: sim/police.js's `faders`, all dissolved.
        let parts: [KitNode]
        /// body, housing and the wheels: what drops `castShadow` under half.
        let casters: [KitNode]
    }
    private var cruiserShells: [CruiserShell]? = nil
    private func findCruiserShells(_ kit: Kit) -> [CruiserShell] {
        var groups = kit.all("police-cruiser")
        if groups.isEmpty {
            // A kit baked before the names: the cruisers are the scene's unnamed top-level groups
            // whose one shell group holds six meshes (body, housing, red, blue and two wheels).
            groups = kit.roots.map { kit.nodes[$0] }.filter { g in
                guard g.name.isEmpty, g.type == "Group", let first = kit.children(of: g).first else { return false }
                let parts = kit.children(of: first)
                return first.name.isEmpty && first.type == "Group" && parts.count == 6 && parts.allSatisfy { $0.type == "Mesh" }
            }
        }
        let found: [CruiserShell] = groups.compactMap { g in
            guard let shell = kit.children(of: g).first else { return nil }
            let parts = kit.children(of: shell)
            guard parts.count == 6 else { return nil }
            return CruiserShell(group: g, shell: shell, red: parts[2], blue: parts[3], wheels: [parts[4], parts[5]],
                                parts: parts, casters: [parts[0], parts[1], parts[4], parts[5]])
        }
        if found.count < cruisers.count { print("[native] story: the kit has \(found.count) cruiser shells for \(cruisers.count) cruisers: re-bake it") }
        return found
    }
    private func poseLooseCruisers(_ kit: Kit) {
        if cruiserShells == nil { cruiserShells = findCruiserShells(kit) }
        for (k, c) in cruiserShells!.enumerated() {
            guard k < cruisers.count else { c.shell.visible = false; continue }
            let cruiser = cruisers[k]
            let loose = cruiser.state.loose.map { !$0.done } ?? false
            let shown = loose && cruiser.state.cop == nil && cruiser.shellVisible && cruiser.opacity > 0
            c.shell.visible = shown
            guard shown else { continue }
            // The fade off the map's edge: every fader's `opacity`, an alphaHash dissolve, and the
            // shadow dropped at half because the shadow pass cannot dissolve (sim/police.js).
            for n in c.parts { n.opacity = Float(cruiser.opacity); n.dissolve = true }
            for n in c.casters { n.castShadow = cruiser.opacity >= 0.5 }
            c.group.position = SIMD3(Float(cruiser.position.x), Float(cruiser.position.y), Float(cruiser.position.z))
            let q = cruiser.quaternion
            c.group.quaternion = simd_quatf(ix: Float(q.x), iy: Float(q.y), iz: Float(q.z), r: Float(q.w))
            c.group.scale = SIMD3(repeating: Float(CAR_SCALE))
            for w in c.wheels { w.setEuler(0, cruiser.wheelAngle, 0) }
            c.red?.visible = cruiser.redVisible
            c.blue?.visible = cruiser.blueVisible
        }
    }

    func instances() -> [String: InstanceSet] {
        var out = cashTrail.instances()
        if let race { out.merge(race.instances()) { a, _ in a } }
        if let spook { out.merge(spook.instances()) { a, _ in a } }
        return out
    }
}
