import Foundation
import CoreGraphics
import simd

// main.js's crash, wired (docs/native.md, the crash section): the taxi's collisions
// (`createCollisions`, L4074) and what their three hooks fire (`onBump` L4135, `onCrush` L4222,
// `onImpact` L4281), every crash module built, stepped and reset at its main.js place, the replay's
// tape and director, the closing iris, and the bridge that puts the result on the kit.
//
// The bridge. The crash modules work on `CrNode` stand-ins and `CrashPool`s, as their traces do;
// once a frame (`pose(kit:)`) this copies them onto what the renderer draws:
// - the taxi is a CrNode tree (`taxiGroup`, the rig's damage parts under it) posed from the
//   traffic's `taxiPose` until it is wrecked, then by the wreckage; it is copied onto the kit's
//   `taxi` group and its named parts, the scorch going on as a tint over every draw under it;
// - a struck car's shell is a CrNode the wreckage slides and crumples; its instances are written
//   back into the traffic's own pools at that pose (`writeWreckShell`) after the traffic's render
//   pass, which skips a crashed car, so no new mesh is needed and the replay tapes it for free;
// - the blast, the glass and the struck cars' damage rigs are instanced pools filled by name;
// - the thrown driver's three groups and limbs are copied onto `ejection` and its person.
// The tape reads every pool through `store` (the frame's `vehicles()`), refreshed only on a frame
// the tape samples; while the replay plays, the renderer is handed the store instead of the live
// pools, so the replay never writes into a live system.

/// What a crash asks of the sound and the hand (Audio/GameSound.swift answers).
enum CrashCue {
    /// `onBump` (L4150-4157): `comboLost`, the bump emptied the combo meter.
    case bump(closing: Double, comboLost: Bool)
    /// The bump's sound at a gain of its own, and no buzz: the boxing glove's punch and what it throws.
    case thump(gain: Double)
    /// `onImpact` (L4297): `sfx crash`, Loco's loop off.
    case wreck
    /// `crushBang` (L4216).
    case crushBang(gain: Double, rate: Double)
    /// The replay reaching the impact on each cut (L3080).
    case replayImpact
    /// The thrown driver coming down (L3048).
    case ejectionLand(hard: Double)
    /// The airbag going off, and the ball it makes of the taxi coming down (Game/Airbag.swift).
    case airbag, ballLand(gain: Double, rate: Double)
}

// main.js L4061-4075: what the two shells keep of the taxi's speed, and how hard each is slewed.
private let SHELL_CARRY = 0.26
private let STRUCK_SHOVE = 1.25
private let TAXI_KEEP = 0.8
private let SHELL_SPIN = 0.6
private let STRUCK_SPIN = 1.9
// L4127.
private let HIT_SHAKE = 0.35
private let HIT_SHAKE_PER_UNIT = 0.03
// L4195-4198.
private let CRUSH_POP_FIRST = 0.14
private let CRUSH_POP_GAP = 0.12
private let CRUSH_POP_THROW = 7.0
private let CRUSH_POP_SPIN = 3.0
// L8732.
private let BURN_OUT_STEP = 15.0
/// `-crash`: how far in front of the car it picks the taxi is put, facing it, and how fast.
private let FORCE_GAP = 9.0
private let FORCE_SPEED = 20.0

extension CityCamera: ReplayCamera {
    var replayTarget: XZ { XZ(x: state.target.x, z: state.target.z) }
    var replayZoom: Double { state.zoom }
    func replaySetShake(_ amount: Double) { state.shake = amount }
}
extension CityCamera: ReelCamera {}

/// main.js `BUMP_SHAKE`.
private let ROLL_SHAKE = 0.35

final class CrashWire {
    private unowned let game: Game
    let collisions: Collisions
    let blast: Blast
    let wreckage: Wreckage
    let crushVanish = Vanish()
    let crushSlowMo = CrushSlowMo(enabled: true)
    let ejection: Ejection
    let windshield: Windshield
    let struckGlass: Windshield
    /// `-hitcue chip|edge|both` is `?hitcue=`: off by default, as on the web.
    let hitCue = HitCue(mode: HitCue.Mode(arg: UserDefaults.standard.string(forKey: "hitcue")),
                        maxHp: TAXI_HP, lowAt: SMOKE_FRACTION, midAt: BOOT_FRACTION)
    /// `traffic.taxiGroup`: the taxi's own group, and the damage parts under it.
    let taxiGroup = CrNode("taxi")
    let taxiRig: TaxiDamageRig
    let taxiDamage: TaxiDamage
    let carDamage: CarDamage
    /// The shop's airbag, blown up or not (Game/Airbag.swift).
    let airbag: Airbag
    /// The shop's extra life: the ghost, and the new taxi's flash (Game/ExtraLife.swift).
    let extraLife: ExtraLife
    /// The ghost's own beat of the crash's slow motion, wall ms.
    private var lifeSlowUntil = -Double.infinity
    private(set) var tape: Tape!
    private(set) var replay: CrashReplay!
    private(set) var iris: IrisOut!
    /// The highlight reel (Game/ReelWire.swift), nil under `-reel classic`.
    private(set) var reels: ReelWire?
    /// What both replays take out of the picture.
    private(set) var cloudsNode: TapeNode?
    /// Where the ending's camera settles, and how close (L3970-3971).
    private(set) var endSpot: XZ? = nil
    private(set) var endZoom = RunFlow.WRECK_ZOOM
    /// `irisSpot = irisOnTaxi` (L4389): the iris closes on the taxi's group rather than `endSpot`.
    private(set) var irisOnTaxi = false
    /// main.js `simClock`: the sim seconds the tape is stamped with.
    private(set) var simClock = 0.0
    private var tapeImpact = false
    /// `body.replaying`: the HUD hides while the replay plays. And the cuts' white flash (LOOK).
    private(set) var replaying = false
    private(set) var cutFlashes = 0

    private final class Shell {
        let car: Car
        let node: CrNode
        /// What a guest's owner handed over (`guestWreck`): its live group draws the clone
        /// (Game/GuestWreck.swift).
        var guest: AnyObject? = nil
        init(car: Car, node: CrNode) { self.car = car; self.node = node }
    }
    /// The struck cars' shells under the wreckage, and the ones Crushin' It is vanishing.
    private var shells: [Shell] = []
    private var crushShells: [Shell] = []
    /// The cars lying flat after the monster wheels (Game/Rollover.swift), until they go the way of `crushShells`.
    private var flatShells: [Shell] = []
    private var rollover: Rollover!
    /// Every car a shell was drawn for this run: their paint is put back when they are revived.
    private var scorched: [Car] = []
    private struct Pop {
        var car: Car
        var at: Double
        var last: Bool
        var count: Int
        var speed: Double
        var yaw: Double
        var driftX: Double, driftZ: Double, spin: Double, shake: Double, gain: Double, rate: Double
    }
    private var crushPops: [Pop] = []
    private var crushOwed = false
    private var pileupOwed = 0

    /// The frame's pools as the tape reads them, and what it writes back while the replay plays.
    var store: [String: InstanceSet] = [:]
    private var tracks: [String: TapeSetTrack] = [:]
    private var trackOrder: [String] = []
    /// The tape's nodes (main.js L3075 `roots: traffic.drawnRoots`): the taxi's tree, then every
    /// group a guest has worn (`wearSkin`), in the order they were first dressed, each as its
    /// owner's state (Game/GuestWreck.swift). Asked every sample, so a guest dressed mid-run is
    /// taped from its first frame, and one wrecked or retired stays on.
    private lazy var taxiTapeNodes: [TapeNode] = {
        var out: [TapeNode] = []
        func walk(_ n: CrNode) { out.append(n); for c in n.children { walk(c) } }
        walk(taxiGroup)
        return out
    }()
    /// Whoever is in the ejector seat. The web hangs them off the taxi, whose whole tree is on the tape.
    private lazy var seatedRider = SeatedRiderNode { [unowned self] in self.game.parts?.ejector }
    /// The taxi's plume and the racer's.
    private lazy var plumes: [TapeNode] = game.fx.map { PlumeTapeNode.all($0.locoFlame) + PlumeTapeNode.all($0.racerFlame) } ?? []
    /// The rocket engine's fire, which is on the taxi's own tree on the web.
    private lazy var jetFire: TapeNode? = game.parts.map { JetTapeNode($0.rig) }
    private var guestTapeNodes: [ObjectIdentifier: [TapeNode]] = [:]
    private var tapeRoots: [TapeNode] {
        var out = taxiTapeNodes
        for id in game.traffic.drawnRoots {
            if guestTapeNodes[id] == nil, let g = guestTapeSources().first(where: { ObjectIdentifier($0.root) == id }) {
                guestTapeNodes[id] = g.parts.map(GuestTapeNode.init)
            }
            out += guestTapeNodes[id] ?? []
        }
        out += plumes
        out.append(seatedRider)
        if let jetFire { out.append(jetFire) }
        out += [airbag.root, airbag.ball]
        if let reels { out += reels.tapeRoots() }
        return out
    }
    /// Every owner that dresses a car in a group of its own: the racer, the garbage truck, the fire
    /// engine, the plow, the robo-taxis, and the cruisers (sim/police.js; drawn in the traffic's pools while worn,
    /// which the tape has already, and by their own shell once let loose).
    private func guestTapeSources() -> [(root: AnyObject, parts: [GuestTapePart])] {
        var out: [(root: AnyObject, parts: [GuestTapePart])] = []
        let owners: [TapedGuest?] = [game.story?.race, game.garbage, game.fire, game.snowScene]
        for case let o? in owners { out.append((o.tapeRoot, o.tapeParts)) }
        for robo in game.robotaxis?.robos ?? [] { out.append((robo.tapeRoot, robo.tapeParts)) }
        for c in game.story?.cruisers ?? [] {
            out.append((c, [
                .pose({ [unowned c] in c.position }, { [unowned c] in c.position = $0 },
                      { [unowned c] in c.quaternion }, { [unowned c] in c.quaternion = $0 }),
                .shown({ [unowned c] in c.shellVisible }, { [unowned c] in c.shellVisible = $0 }),
                .turn(1, { [unowned c] in c.wheelAngle }, { [unowned c] in c.wheelAngle = $0 }),
            ]))
        }
        return out
    }

    /// `-crash <seconds>`: that long into the run, drive the taxi into the nearest car.
    private var forceAt: Double?
    /// `-crashguest <1|race|garbage|fire|plow|robo|paparazzi>`: `-crash` picks only a guest car, any one or that one.
    private var forceGuest: String? = nil
    private var runTime = 0.0
    private var forced = false

    // The kit's side of the bridge, found once.
    private var kitTaxi: KitNode?
    private var kitTaxiDraws: [KitNode] = []
    /// What the hit flashes: every draw in the shell's material (the bumpers, mirrors, doors, chequers
    /// and stock wheels wear it too) and the two lids' (geometry/taxi.js `paint`).
    private var whitened = false
    private var kitTaxiPaint: [KitNode] = []
    private static let FLASHED: Set<String> = Set(TaxiPartsRig.PAINTED.map(\.name)
        + ["taxi-bumper-front", "taxi-bumper-rear", "taxi-bumper-bar", "taxi-wheel-left", "taxi-wheel-right"])
    private var kitParts: [(CrNode, KitNode, Bool)] = []         // (stand-in, kit node, whole transform)
    /// The kit nodes under the taxi whose whole pose is a stand-in's, which is on the tape itself.
    private(set) var riggedNodes: Set<Int> = []
    private var kitPods: [(lamp: TaxiDamageRig.Lamp, node: KitNode)] = []
    private var kitEjection: [(CrNode, KitNode)] = []
    private var kitPerson: KitNode?
    /// The block person who is thrown (`driverShirt`, `driverCap`); nil on `-people classic`, whose limbs `Ejection` works out.
    private var driver: Person?
    private var driverRig: T3Rig?
    /// The windscreen's starburst (windshield.js `makeFlash`): standing city in the bake (it is
    /// parked at zero scale from load), so the kit holds a copy of its own to move (tools/kit.mjs).
    private var kitFlash: KitNode?
    private var kitLimbs: [String: KitNode] = [:]

    init(game: Game, kit: Kit?) {
        self.game = game
        let traffic = game.traffic
        let run = Int(game.runSeed)
        let fx = game.fx
        // main.js L4074: `?capture`, `?bumpstop` and `?hits` at their defaults.
        collisions = Collisions(traffic, lethalPolice: false, bumpStop: true, hitType: true, room: tossRoom)
        traffic.taxi.hp = TAXI_HP                                         // L4090
        blast = Blast(Rng(run + 88))                                      // L2958
        blast.setStyle(DEFAULT_WRECK_STYLE)
        wreckage = Wreckage(smoke: { x, y, z in                           // L3035
            fx?.dust.add(x, z, traffic.taxi.yaw, 0.5, 0.45, tint: CrashPalette.wreckSmoke, y: y)
        })
        var land: ((Double, Double, Double) -> Void)? = nil
        ejection = Ejection(roadY: ROAD_Y, onLand: { x, z, hard in land?(x, z, hard) })   // L3043
        windshield = Windshield(rng: Rng(run + 919), roadY: ROAD_Y)                         // L3053
        struckGlass = Windshield(rng: Rng(run + 921), roadY: ROAD_Y, withFlash: false)      // L3057
        // L4095 and L4112: the effects both damage rigs throw.
        let crashFx = CrashFx(
            dustAdd: { x, z, yaw, scale, spread, tint, y, drift in
                fx?.dust.add(x, z, yaw, scale, spread, tint: tint, y: y, drift: drift ?? 1) },
            sparksBurst: { x, y, z, yaw, count, speed, reach, lift in
                fx?.sparks.burst(x, y, z, yaw, count, speed, reach: reach ?? 1, lift: lift ?? 1) })
        // The taxi's light pods where the kit has them (geometry/taxi.js): the rig hangs them.
        var pods: [(name: String, position: CV3)] = []
        let kitTaxi = kit?.node("taxi")
        if let kit, let kitTaxi {
            for name in ["taxi-brake-0", "taxi-brake-1", "taxi-turn-left-0", "taxi-turn-left-1", "taxi-turn-right-0", "taxi-turn-right-1"] {
                if let n = kit.node(name, under: kitTaxi) {
                    pods.append((name, CV3(Double(n.rest.position.x), Double(n.rest.position.y), Double(n.rest.position.z))))
                }
            }
        }
        taxiGroup.scale = CV3(repeating: TAXI_SCALE)
        taxiGroup.position = traffic.taxiPose.position                    // for a frame drawn before the first step
        taxiGroup.quaternion = traffic.taxiPose.quaternion
        taxiRig = TaxiDamageRig(group: taxiGroup, pods: pods)
        taxiDamage = TaxiDamage(damage: taxiRig, taxi: traffic.taxi, maxHp: TAXI_HP, fx: crashFx, roadY: ROAD_Y)
        airbag = Airbag(cars: { [unowned traffic] in traffic.cars }, taxi: traffic.taxi, group: taxiGroup)
        extraLife = ExtraLife(group: taxiGroup)
        let carDamageRng = Rng(run + 137)
        carDamage = CarDamage(traffic: traffic, fx: crashFx, roadY: ROAD_Y, rng: { carDamageRng.next() })
        land = { [unowned game] x, z, hard in
            game.fx?.dust.burst(x, z, traffic.taxi.yaw, 4 + Int(jsRound(hard * 6)), 0.35 + hard * 0.3,
                                tint: CrashPalette.wreckSmoke, linger: 0.6)
            game.onCrashCue?(.ejectionLand(hard: hard))
        }

        // L3064-3087: the tape (everything but the boats' wake, unless the boats are on it) and its director.
        cloudsNode = game.fx.map { CloudsGroup($0.clouds) }
        tape = Tape(pools: { [unowned self] in self.tapeTracks() }, roots: { [unowned self] in self.tapeRoots })
        replay = CrashReplay(tape: tape, controller: game.camera, aspect: { [unowned game] in game.aspect },
                             wreckage: wreckage, taxiGroup: taxiGroup,
                             overlay: { [unowned self] o in self.overlay(o) },
                             onImpact: { [unowned game] _ in game.onCrashCue?(.replayImpact) },
                             hide: cloudsNode.map { [$0] } ?? [], scrub: [ejection, windshield, struckGlass],
                             lastHold: (Iris.HOLD_MS + Iris.SHUT_MS + Iris.BLACK_MS) / 1000,
                             heightAt: Sightline.heightAt)
        // The iris (L3072): the frame in points, as the HUD's IrisView draws it.
        iris = IrisOut(project: { [unowned game] x, y, z in
                           let p = game.camera.project(SIMD3(x, y, z))
                           return ((p.x + 1) / 2 * game.viewSize.x, (1 - p.y) / 2 * game.viewSize.y)
                       },
                       pxPerUnit: { [unowned game] in game.viewSize.y / (2 * game.camera.viewZoom()) },
                       size: { [unowned game] in (game.viewSize.x, game.viewSize.y) })

        collisions.onBump { [unowned self] e in self.bumped(e) }
        collisions.onCrush { [unowned self] e in self.crushLanding(e) }
        collisions.onRoll { [unowned self] e in self.rolledOver(e) }
        rollover = Rollover(taxi: game.traffic.taxi, onGone: { [unowned self] car, node in
            guard let at = flatShells.firstIndex(where: { $0.car === car }) else { return }
            let shell = flatShells.remove(at: at)
            game.fx?.dust.burst(shell.node.position.x, shell.node.position.z, car.yaw, 10, 0.6)
            crushVanish.take(shell.node)
            crushShells.append(shell)
        }, onLand: { [unowned self] in
            let taxi = game.traffic.taxi
            game.fx?.dust.burst(taxi.x, taxi.z, taxi.yaw + Double.pi, 10, 0.55)
            game.camera.kickShake(ROLL_SHAKE * 1.3)
            game.onSound?(.haptic("bump"))
        }, revive: { [unowned self] car in
            if car.police || car.guest { return true }
            guard game.traffic.reviveCar(car) else { return false }
            game.traffic.restorePaint(car)
            scorched.removeAll { $0 === car }
            return true
        })
        collisions.onImpact { [unowned self] e in self.impact(e) }
        wireAirbag()
        extraLife.onRespawn = { [unowned self] in self.newTaxi() }
        // L3438-3457: a Big Air that came down on a car pays Crushin' It on landing.
        traffic.onTaxiLand { [unowned self] e in
            // L3438: Big Air (or Mega Air, off the rising drawbridge) lands on the combo meter first.
            if e.big && !self.gameOver { self.game.shell?.landCombo(e.kind == "bridge" ? "megaair" : "launch") }
            guard e.big, self.crushOwed else { return }
            self.crushOwed = false
            if !self.gameOver { self.landCombo("crush") }
            if self.pileupOwed > 0 {
                if !self.gameOver { self.landCombo("pileup", self.pileupOwed) }
                self.pileupOwed = 0
            }
        }

        let d = UserDefaults.standard
        if d.object(forKey: "crash") != nil { forceAt = max(0, d.double(forKey: "crash")) }
        if let g = d.string(forKey: "crashguest"), g != "0" { forceGuest = g }
        if let kit { bind(kit) }
        reels = ReelWire(game: game, crash: self, kit: kit)
    }

    private var gameOver: Bool { game.fares?.state.gameOver ?? false }
    private var nowMs: Double { game.timers.now }

    /// main.js `landCombo` (L5941): the meter only counts while there is a job.
    private func landCombo(_ key: String, _ tier: Int = 1) {
        game.shell?.landCombo(key, tier)                     // the meter's step and its label (Game/ShellWire.swift)
    }

    // MARK: - The three hooks

    /// `collisions.onBump` (L4135-4173).
    private func bumped(_ e: BumpEvent) {
        let traffic = game.traffic
        reels?.spotter.bumped(simClock, v: e.speed, slant: abs(cos(traffic.taxi.yaw) * e.nx - sin(traffic.taxi.yaw) * e.nz),
                              stalled: e.stalled || e.rearEnd)
        hitCue.hit(damage: e.damage, hp: e.hp ?? 0, taxiX: e.taxi.x, taxiZ: e.taxi.z)
        game.story?.copBumped(e.other)                       // L4143 `patrol.rammed(other)`
        // Ramming a robo-taxi takes it offline and frees its rider (Game/RoboTaxis.swift `disable`).
        if e.other.robo, game.flow?.shareOn() == true, let robotaxis = game.robotaxis {
            let spilled = robotaxis.state.spilled
            robotaxis.disable(e.other)
            if robotaxis.state.spilled > spilled { reels?.spotter.smashed(simClock, "Rider knocked loose", e.speed, 0.95) }
        }
        if e.stalled { game.boost.cut() }
        let yaw = traffic.taxi.yaw
        // Native is Joystick mode only, so a hit leaves the combo meter alone (web main.js bump
        // handler, `?combohits=classic` there; Tyler 2026-12-18).
        let lost = false
        if lost { game.shell?.comboLost() }                  // L4151 `comboTag.lost = true`
        game.onCrashCue?(.bump(closing: e.closing, comboLost: lost))
        game.camera.kickShake(HIT_SHAKE + e.closing * HIT_SHAKE_PER_UNIT)
        if let fx = game.fx {
            fx.impact.fire(e.x, e.z, e.closing)
            let normalYaw = atan2(-e.nz, e.nx)
            let count = 8 + Int(jsRound(e.closing * 0.5))
            fx.sparks.burst(e.x, ROAD_Y + 0.6, e.z, normalYaw + Double.pi / 2, count, e.speed * 0.5)
            fx.sparks.burst(e.x, ROAD_Y + 0.6, e.z, normalYaw - Double.pi / 2, count, e.speed * 0.5)
            fx.dust.burst(e.x, e.z, yaw, 8, 0.5, tint: CrashPalette.wreckSmoke, linger: 0.7)
        }
        taxiDamage.hit(e.x, e.z, rearEnd: e.rearEnd)
        carDamage.hit(e.other, e.x, e.z, closing: e.closing)
        if e.taxiStruck {
            if e.other.flatbed, let flatbed = game.flatbed {
                game.boxSpill?.fling(e.other, flatbed.knockOff(e.other, boxesFor(e.closing)), closing: e.closing, nx: e.nx, nz: e.nz)
            } else {
                _ = game.boxSpill?.hit(e.other, e.closing, e.nx, e.nz)
            }
        }
    }

    // MARK: The airbag

    /// main.js `airbagSave`: the hit that would have been the wreck, off a car or a wall, blows the taxi up into a
    /// beach ball instead. The bump's star and noise, a beat of slow motion, and it is off the car's books.
    func airbagSave(x: Double, z: Double, nx: Double, nz: Double, closing: Double) {
        let taxi = game.traffic.taxi
        game.parts?.owned.lose("airbag")
        game.parts?.wear()
        taxi.airbag = false
        game.camera.kickShake(1.6)
        game.onSound?(.haptic("bump"))
        // No recording of an airbag or a rubber ball yet: the crash, and the jump's takes for the bounces.
        game.onCrashCue?(.airbag)
        if let fx = game.fx {
            fx.impact.fire(x, z, closing)
            let across = atan2(-nz, nx)
            fx.sparks.burst(x, ROAD_Y + 0.6, z, across + Double.pi / 2, 12, 8)
            fx.sparks.burst(x, ROAD_Y + 0.6, z, across - Double.pi / 2, 12, 8)
            fx.dust.burst(taxi.x, taxi.z, taxi.yaw, 20, 0.8, ring: 1, linger: 0.9)
        }
        taxiDamage.hit(x, z)
        game.onFlow?(.popLabel("Airbag!"))
        airbag.start(at: nowMs)
    }
    private func wireAirbag() {
        let game = self.game, taxi = game.traffic.taxi
        func offline(_ other: Car) { if other.robo, game.flow?.shareOn() == true { game.robotaxis?.disable(other) } }
        collisions.onSave { [unowned self] e in
            airbagSave(x: e.x, z: e.z, nx: e.nx, nz: e.nz, closing: e.closing)
            carDamage.hit(e.other, e.x, e.z, closing: e.closing)
            game.story?.copBumped(e.other)
            offline(e.other)
        }
        // Whoever is in the ejector seat is posed in the world, so shrinking the taxi does not put them away.
        airbag.bounce.onStart.append { [unowned game] in game.parts?.ejector.seated?.show(false) }
        airbag.bounce.onBounce.append { [unowned game] speed in
            game.onCrashCue?(.ballLand(gain: min(0.8, 0.25 + speed * 0.03), rate: 1.25))
            game.fx?.dust.burst(taxi.x, taxi.z, taxi.yaw, 10, 0.5, ring: 0.8)
            game.camera.kickShake(0.25)
            game.onSound?(.haptic("bump"))
        }
        airbag.bounce.onCar.append { [unowned self, unowned game] other, at in
            game.onCrashCue?(.thump(gain: min(0.9, 0.4 + at.hit * 0.03)))
            game.fx?.impact.fire(other.x, other.z, 12, size: 0.6, y: ROAD_Y + max(1.2, at.y))
            game.camera.kickShake(0.5)
            game.onSound?(.haptic("bump"))
            carDamage.hit(other, taxi.x, taxi.z, closing: 10)
            offline(other)
        }
        airbag.bounce.onPop.append { [unowned self, unowned game] in
            if let e = game.parts?.ejector, e.riding { e.seated?.show(true) }
            game.onCrashCue?(.ballLand(gain: 0.9, rate: 1))
            taxiDamage.calm()
            game.fx?.dust.burst(taxi.x, taxi.z, taxi.yaw, 18, 0.8, ring: 1, linger: 0.7)
            game.camera.kickShake(0.9)
            game.onSound?(.haptic("bump"))
        }
    }

    /// `collisions.onImpact` (L4281-4404): the taxi is wrecked.
    private func impact(_ e: ImpactEvent) {
        let traffic = game.traffic
        let taxi = traffic.taxi
        let other = e.other
        _ = game.boxSpill?.wreck(other, e.closing)
        if other.flatbed, let flatbed = game.flatbed {
            game.boxSpill?.fling(other, flatbed.knockOff(other, Int.max), closing: e.closing, wreck: true)
        }
        let yaw = taxi.yaw
        blast.fire(e.x, e.z, CrashPalette.taxiBody, yaw, e.speed)
        game.camera.kickShake(2.4)
        game.onCrashCue?(.wreck)
        blast.fire(other.x, other.z, traffic.bodyColor(other), yaw, e.speed * STRUCK_SHOVE)
        if blast.wantsCollar() { game.fx?.dust.wreckSmoke((e.x + other.x) / 2, (e.z + other.z) / 2, yaw, e.speed) }
        let carry = crashCarrySpeed(e.speed)
        let fx = cos(yaw)
        let fz = -sin(yaw)
        let sign = CM.sign(fx * (other.z - taxi.z) - fz * (other.x - taxi.x))
        let struckSide = sign == 0 ? 1 : sign
        if spendLife(x: e.x, z: e.z, side: struckSide) {
            // Consumed in its own fireball, as a crushed car is: the run goes on, and through it.
            struckGlass.fire(x: other.x, z: other.z, yaw: yaw, scale: 0.6, ahead: 0, drop: 0.15)
            let shell = shellOf(other)
            crushShells.append(shell)
            crushVanish.take(shell.node, driftX: fx * carry * SHELL_CARRY * STRUCK_SHOVE, driftZ: fz * carry * SHELL_CARRY * STRUCK_SHOVE,
                             spin: struckSide * STRUCK_SPIN)
            return
        }
        taxiDamage.scuff(e.x, e.z)
        traffic.wreckShell(taxi)
        var mine = Wreckage.Options()
        mine.driftX = fx * carry * SHELL_CARRY * TAXI_KEEP
        mine.driftZ = fz * carry * SHELL_CARRY * TAXI_KEEP
        mine.spin = -struckSide * SHELL_SPIN
        mine.lean = -struckSide
        wreckage.take(taxiGroup, mine)
        if e.closing >= EJECT_CLOSING {
            ejection.fire(x: taxi.x, z: taxi.z, yaw: yaw, closing: e.closing, side: struckSide)
            windshield.fire(x: taxi.x, z: taxi.z, yaw: yaw, scale: ejection.throwScale())
            taxiRig.breakScreen()
        }
        struckGlass.fire(x: other.x, z: other.z, yaw: yaw, scale: 0.6, ahead: 0, drop: 0.15)
        let struck = shellOf(other)
        var theirs = Wreckage.Options()
        theirs.hideBefore = true
        theirs.driftX = fx * carry * SHELL_CARRY * STRUCK_SHOVE
        theirs.driftZ = fz * carry * SHELL_CARRY * STRUCK_SHOVE
        theirs.spin = struckSide * STRUCK_SPIN
        theirs.lean = struckSide
        if other.isTruck { theirs.len = TRUCK_LEN; theirs.width = TRUCK_W }
        wreckage.take(struck.node, theirs)
        shells.append(struck)
        blast.burn(taxiGroup)
        blast.burn(struck.node, scale: 0.85)
        let landing = ejection.active() ? ejection.landing() : nil
        endSpot = landing.map { XZ(x: (e.x + $0.x) / 2, z: (e.z + $0.z) / 2) } ?? XZ(x: e.x, z: e.z)
        irisOnTaxi = true
        endZoom = RunFlow.WRECK_ZOOM
        replay.arm(t0: simClock, x: e.x, z: e.z, yaw: yaw)
        tapeImpact = true
        // replayAt, crashBannerAt, the slow motion, `boost.release()` (in `.end`) and `fares.crash()`.
        if let flow = game.flow { game.perform(flow.wrecked(hasReplay: true)) }
    }

    /// main.js `wreckOnWall`: the taxi wrecked on the graveyard wall. `impact`'s wreck with no car on
    /// the other end of it: the blast, the shell left lying in the hole, the driver through the
    /// screen on a hard enough hit, the replay and the run-end card.
    func wreckOnWall(x: Double, z: Double, speed: Double, closing: Double) {
        let traffic = game.traffic
        let taxi = traffic.taxi
        taxi.crashed = true
        taxi.boost = false
        taxi.v = 0
        let yaw = taxi.yaw
        blast.fire(x, z, CrashPalette.taxiBody, yaw, speed)
        game.camera.kickShake(2.4)
        game.onCrashCue?(.wreck)
        if blast.wantsCollar() { game.fx?.dust.wreckSmoke(x, z, yaw, speed) }
        let carry = crashCarrySpeed(speed)
        let fx = cos(yaw)
        let fz = -sin(yaw)
        if spendLife(x: x, z: z, side: 1) { return }
        taxiDamage.scuff(x, z)
        traffic.wreckShell(taxi)
        var mine = Wreckage.Options()
        mine.driftX = fx * carry * SHELL_CARRY * TAXI_KEEP
        mine.driftZ = fz * carry * SHELL_CARRY * TAXI_KEEP
        mine.spin = SHELL_SPIN
        mine.lean = 1
        wreckage.take(taxiGroup, mine)
        if closing >= EJECT_CLOSING {
            ejection.fire(x: taxi.x, z: taxi.z, yaw: yaw, closing: closing, side: 1)
            windshield.fire(x: taxi.x, z: taxi.z, yaw: yaw, scale: ejection.throwScale())
            taxiRig.breakScreen()
        }
        blast.burn(taxiGroup)
        let landing = ejection.active() ? ejection.landing() : nil
        endSpot = landing.map { XZ(x: (x + $0.x) / 2, z: (z + $0.z) / 2) } ?? XZ(x: x, z: z)
        irisOnTaxi = true
        endZoom = RunFlow.WRECK_ZOOM
        replay.arm(t0: simClock, x: x, z: z, yaw: yaw)
        tapeImpact = true
        if let flow = game.flow { game.perform(flow.wrecked(hasReplay: true)) }
    }

    // MARK: The extra life

    /// main.js `LIFE_ZOOM`, wider than a wreck's own 26: there is a ghost to follow up out of it. And `LIFE_SLOW`.
    private static let LIFE_ZOOM = 32.0, LIFE_SLOW = 1500.0

    /// main.js `spendLife`: the taxi has just been wrecked (`crashed` is set) at (x, z). True if it had a life in
    /// hand, and the ghost is on its way.
    private func spendLife(x: Double, z: Double, side: Double) -> Bool {
        guard let parts = game.parts, parts.rig.has("life"), !gameOver else { return false }
        let taxi = game.traffic.taxi
        // Before the wreck crumples it: the nodes are as the last frame posed them.
        extraLife.start(kit: game.kit, bake: game.bake)
        parts.owned.lose("life")
        parts.wear()
        taxiDamage.scuff(x, z)
        game.traffic.wreckShell(taxi)
        // Left where it was hit, with a turn on it and no slide: the new one appears on the same spot.
        var mine = Wreckage.Options()
        mine.spin = -side * SHELL_SPIN
        mine.lean = -side
        wreckage.take(taxiGroup, mine)
        endSpot = XZ(x: taxi.x, z: taxi.z)
        game.story?.rememberZoom()
        endZoom = CrashWire.LIFE_ZOOM
        lifeSlowUntil = nowMs + CrashWire.LIFE_SLOW
        taxi.untouchable = true
        game.boost.release()
        game.holdFareClocks()
        game.onSound?(.haptic("perfect-lost"))
        return true
    }
    /// main.js `newTaxi`: another taxi where that one was, whole, stopped, and pointing the same way.
    private func newTaxi() {
        let traffic = game.traffic, taxi = traffic.taxi
        wreckage.release(taxiGroup)
        taxi.crashed = false; taxi.boost = false; taxi.boostEasing = false; taxi.braking = false
        taxi.stalled = false; taxi.stun = 0; taxi.knock = nil; taxi.v = 0; taxi.hp = TAXI_HP
        taxi.jolt = 0; taxi.joltRoll = 0; taxi.joltPitch = 0
        game.parts?.loss?.reset()
        taxiDamage.reset()
        hitCue.clear()
        game.parts?.wear()
        // The wreck put its roof sign out.
        traffic.setTaxiOccupied(game.fares?.carrying() != nil, instant: true)
        traffic.settleTaxiSign()
        taxiGroup.position = traffic.taxiPose.position
        taxiGroup.quaternion = traffic.taxiPose.quaternion
        endSpot = nil
        endZoom = RunFlow.WRECK_ZOOM
        game.holdFareClocks()
        game.fx?.dust.burst(taxi.x, taxi.z, taxi.yaw, 18, 0.7, ring: 1, linger: 0.8)
        game.camera.kickShake(0.5)
        // The landing's take at 0.6, until there is a recording of a taxi appearing.
        game.onCrashCue?(.ejectionLand(hard: 0.78))
        game.onSound?(.haptic("perfect"))
        game.onFlow?(.popLabel("New taxi!"))
    }

    /// `traffic.wreckShell(car)` for a struck car: its instances collapse and a shell stands in.
    private func shellOf(_ car: Car) -> Shell {
        let ws = game.traffic.wreckShell(car)
        let node = CrNode("wreck-shell")
        node.position = ws.position
        node.quaternion = ws.quaternion
        if !scorched.contains(where: { $0 === car }) { scorched.append(car) }
        let shell = Shell(car: car, node: node)
        shell.guest = ws.guest
        return shell
    }

    /// `crushLanding` (L4222-4255): Big Air came down on a car.
    private func crushLanding(_ e: CrushEvent) {
        if e.airborne { crushOwed = true } else if !gameOver { landCombo("crush") }
        crushSlowMo.start(nowMs)
        reels?.spotter.crushed(simClock, 1 + e.splash.count)
        let yaw = game.traffic.taxi.yaw
        let carry = crashCarrySpeed(e.speed)
        let fx = cos(yaw) * carry * SHELL_CARRY * STRUCK_SHOVE
        let fz = -sin(yaw) * carry * SHELL_CARRY * STRUCK_SHOVE
        crushBang(e.other, e.speed, yaw, driftX: fx, driftZ: fz, spin: 0, shake: e.splash.isEmpty ? 1.8 : 2, gain: 0.8, rate: 1)
        for (k, s) in e.splash.enumerated() {
            let ux = s.dist > 1e-3 ? (s.car.x - e.other.x) / s.dist : cos(yaw)
            let uz = s.dist > 1e-3 ? (s.car.z - e.other.z) / s.dist : -sin(yaw)
            let sign = CM.sign(cos(yaw) * uz + sin(yaw) * ux)
            let side = sign == 0 ? 1 : sign
            crushPops.append(Pop(car: s.car, at: CRUSH_POP_FIRST + Double(k) * CRUSH_POP_GAP, last: k == e.splash.count - 1,
                                 count: e.splash.count, speed: e.speed, yaw: yaw,
                                 driftX: ux * CRUSH_POP_THROW + fx * 0.5, driftZ: uz * CRUSH_POP_THROW + fz * 0.5,
                                 spin: side * CRUSH_POP_SPIN, shake: min(2.4, 2.1 + 0.15 * Double(k)), gain: 0.7,
                                 rate: max(0.75, 1.05 - 0.08 * Double(k))))
        }
    }

    /// main.js `collisions.onRoll`: the monster wheels went up a car. No fireball: it goes flat and lies there.
    private func rolledOver(_ e: RollEvent) {
        if e.other.robo, game.flow?.shareOn() == true { game.robotaxis?.disable(e.other) }
        let shell = shellOf(e.other)
        flatShells.append(shell)
        rollover.flatten(e.other, shell.node)
        let yaw = game.traffic.taxi.yaw
        struckGlass.fire(x: e.other.x, z: e.other.z, yaw: yaw, scale: 0.7, ahead: 0, drop: 0.15)
        if let fx = game.fx {
            fx.sparks.burst(e.x, ROAD_Y + 0.4, e.z, yaw + Double.pi / 2, 9, 6)
            fx.sparks.burst(e.x, ROAD_Y + 0.4, e.z, yaw - Double.pi / 2, 9, 6)
            fx.dust.burst(e.other.x, e.other.z, yaw, 6, 0.4, linger: 0.5)
        }
        game.camera.kickShake(ROLL_SHAKE * 2)
        // The crash's crunch, short of a wreck's, with the crush's own haptic.
        game.onCrashCue?(.crushBang(gain: 0.4, rate: 1.25))
    }

    /// `crushBang` (L4208-4221).
    private func crushBang(_ car: Car, _ speed: Double, _ yaw: Double, driftX: Double, driftZ: Double, spin: Double,
                           shake: Double, gain: Double, rate: Double) {
        blast.fire(car.x, car.z, game.traffic.bodyColor(car), yaw, speed * STRUCK_SHOVE)
        if blast.wantsCollar() { game.fx?.dust.wreckSmoke(car.x, car.z, yaw, speed) }
        struckGlass.fire(x: car.x, z: car.z, yaw: yaw, scale: 0.6, ahead: 0, drop: 0.15)
        if car.isTruck { _ = game.boxSpill?.wreck(car, speed) }
        if car.flatbed, let flatbed = game.flatbed {
            game.boxSpill?.fling(car, flatbed.knockOff(car, Int.max), closing: speed, wreck: true)
        }
        game.camera.kickShake(shake)
        game.onCrashCue?(.crushBang(gain: gain, rate: rate))
        let shell = shellOf(car)
        crushShells.append(shell)
        crushVanish.take(shell.node, driftX: driftX, driftZ: driftZ, spin: spin)
    }

    /// `landPileup` (L4257).
    private func landPileup(_ count: Int) {
        if crushOwed { pileupOwed = count; return }
        if !gameOver { landCombo("pileup", count) }
    }

    /// `updateCrushShells` (L4261-4279).
    private func updateCrushShells(_ dt: Double) {
        var k = crushPops.count - 1
        while k >= 0 {
            crushPops[k].at -= dt
            if crushPops[k].at <= 0 {
                let pop = crushPops.remove(at: k)
                crushBang(pop.car, pop.speed, pop.yaw, driftX: pop.driftX, driftZ: pop.driftZ, spin: pop.spin,
                          shake: pop.shake, gain: pop.gain, rate: pop.rate)
                if pop.last { landPileup(pop.count) }
            }
            k -= 1
        }
        if crushShells.isEmpty { return }
        crushVanish.update(dt)
        crushShells.removeAll { shell in
            if shell.node.visible { return false }
            game.traffic.collapseWreck(shell.car)
            (shell.guest as? GuestWreck)?.draw = nil
            return true
        }
    }

    // MARK: - The frame

    /// L9392-9403, after the dust: the wreck's own effects.
    func updateEarly(_ dt: Double) {
        blast.update(dt)
        wreckage.update(dt)
        updateCrushShells(dt)
        rollover.update(dt)
        ejection.update(dt)
        windshield.update(dt)
        struckGlass.update(dt)
    }

    /// After `traffic.update` (L9535-9644): the traffic's pose into the taxi's group, the collision
    /// check, then the two damage rigs on top of the poses the traffic wrote. Then the shells, over
    /// the instances the traffic's render pass left.
    func afterTraffic(_ dt: Double) {
        let traffic = game.traffic
        if !traffic.taxi.crashed {
            taxiGroup.position = traffic.taxiPose.position
            taxiGroup.quaternion = traffic.taxiPose.quaternion
        }
        // On the wall clock, whatever the crash has done to the sim's.
        extraLife.update(game.wallStep)
        traffic.taxi.untouchable = extraLife.safe
        collisions.update(dt)
        // Inside its airbag there is no car to lean or to smoke.
        if !airbag.active { taxiDamage.update(dt) }
        game.parts?.loss?.update(dt)
        airbag.update(dt)
        carDamage.update(dt)
        for shell in shells + crushShells + flatShells where !(shell.guest is GuestWreck) {
            traffic.writeWreckShell(shell.car, shell.node.visible ? shell.node.matrix : zeroMatrix, keep: shell.node.tint.x,
                                    mix: scorchMix(shell.node), soot: CrashPalette.wreckChar)
        }
        drawGuestWrecks()
    }

    /// A guest has no ambient slot to write: its wreck is drawn by its owner's own group
    /// (Game/GuestWreck.swift), so the stand-in's pose, scorch and fade go to the owner. Also after
    /// each replay step, whose `wreckage.seek` moves the stand-ins while nothing else runs.
    func drawGuestWrecks() {
        for shell in shells + crushShells + flatShells {
            guard let gw = shell.guest as? GuestWreck else { continue }
            gw.draw = guestWreckDraw(shell.node, mix: scorchMix(shell.node))
        }
    }


    /// How far a shell's paint has gone toward `wreckChar` (game/wreckage.js `SCORCH_MIX * burn`).
    private func scorchMix(_ node: CrNode) -> Double { wreckage.entries.first { $0.object === node }?.mix ?? 0 }

    /// The shells fading out this frame and their opacity (game/vanish.js: a crushed car's shell,
    /// `FADED_SHELL`), for `Game.liveVehicles` to write into the traffic's pools as instance alpha.
    func fadingShells() -> [(Car, Double)] {
        crushShells.compactMap { $0.node.visible && $0.node.opacity < 1 ? ($0.car, $0.node.opacity) : nil }
    }

    /// L9896: the hit cue, after the fare loop.
    func updateLate(_ dt: Double) {
        let taxi = game.traffic.taxi
        hitCue.update(dt, taxi: (taxi.x, taxi.z))
    }

    /// L10353: the tape samples while the run is live or a replay is armed.
    func record() {
        defer { tapeImpact = false }
        guard !gameOver || replay.armed() else { return }
        if tape.due(simClock, tapeImpact) {
            store = game.liveVehicles()
            tape.record(simClock, tapeImpact)
        }
    }

    /// L9287-9297: the crush's slow motion, the Big Air's hang, under the ending's when there is one. Answers the sim
    /// seconds this wall step is worth, and stamps them on `simClock`.
    /// main.js `leafHop`: a hop off a leaf too low for the flip gets no slow-mo hang.
    private func leafHop(_ car: Car) -> Bool {
        guard car.hopKind == "bridge" else { return false }
        if let plan = car.jumpPlan { return !plan.flip }
        if let plan = car.megaPlan { return !plan.flip }
        return !megaFlipsAt(game.drawbridge?.angle() ?? .pi)
    }

    /// main.js `jumpFlown`: a bridge jump on `planJump`, the climb up the leaf included.
    private func jumpFlown(_ car: Car) -> Bool { car.stuntFree && car.hopKind == "bridge" }

    func dilate(_ wallDt: Double) -> Double {
        let now = nowMs
        let crushScale = min(crushSlowMo.scale(now, !crushPops.isEmpty), airbag.beat(now))
        var dt = wallDt
        if let e = game.flow?.ending, now < e.slowMoUntil {
            let t = 1 - (e.slowMoUntil - now) / RunFlow.SLOW_MO_DURATION
            dt *= min(crushScale, e.slowMoMin + (1 - e.slowMoMin) * t)
        } else if onDriftLaunch(game.traffic.taxi), jumpFlown(game.traffic.taxi), !leafHop(game.traffic.taxi) {
            dt *= min(crushScale, launchTimeScale(airProgress(game.traffic.taxi), JUMP_SLOW_MO_MIN))
        } else if onDriftLaunch(game.traffic.taxi), let u = hopProgress(game.traffic.taxi), !leafHop(game.traffic.taxi) {
            // The drift launch's hang (L9292): slowed toward the apex, full speed at both ends.
            let taxi = game.traffic.taxi
            dt *= min(crushScale, launchTimeScale(u, taxi.hopKind == "bridge" ? MEGA_SLOW_MO_MIN : LAUNCH_SLOW_MO_MIN))
        } else if now < lifeSlowUntil {
            let t = 1 - (lifeSlowUntil - now) / RunFlow.SLOW_MO_DURATION
            dt *= min(crushScale, RunFlow.SLOW_MO_MIN + (1 - RunFlow.SLOW_MO_MIN) * t)
        } else {
            dt *= crushScale
        }
        simClock += dt
        return dt
    }

    /// The replay's block of `frame()` (L9248-9284), on the wall clock. True while it holds the
    /// frame: nothing in the world steps.
    func replayFrame(_ wallDt: Double) -> Bool {
        guard replay.active() else { return false }
        replay.update(wallDt)
        drawGuestWrecks()
        if !replay.active() {
            if let flow = game.flow { game.perform(flow.replayEnded()) }
        } else if irisOnTaxi, !Game.reducedMotion(), let at = replay.progress(), at.shot == REPLAY_SHOTS - 1 {
            if at.u < at.to { iris.track(irisSpot, (at.u - at.from) / (at.to - at.from), now: nowMs) }
            else { iris.tick(now: nowMs) }
        }
        return true
    }

    /// `.startReplay` (L9249-9256).
    func startReplay() {
        store = game.liveVehicles()
        reels?.bare()
        let ok = replay.start()
        if let flow = game.flow { game.perform(flow.replayStarted(ok)) }
    }

    /// A tap while the replay plays skips to the card (`skipReplay`, L3083). Answers whether it took it.
    func skipReplay() -> Bool {
        guard replay.active() else { return false }
        replay.skip()
        if let flow = game.flow { game.perform(flow.replaySkipped()) }
        return true
    }

    private func overlay(_ o: ReplayOverlay) {
        switch o {
        case .show: replaying = true
        case .hide: replaying = false
        case .cutFlash: cutFlashes += 1
        }
    }

    /// `irisOnTaxi` (L4030).
    private func irisSpot() -> IrisOut.Spot {
        let w = taxiGroup.getWorldPosition()
        return IrisOut.Spot(x: w.x, y: w.y + 0.6, z: w.z)
    }
    // MARK: The run-end still (game/polaroid.js `wide`, PHOTO.HOLD)

    /// The frame the iris closed down onto, cropped 16:10 round its circle: the picture under the
    /// run-end card's title (Tyler, 2026-12-21). Filled in by the renderer a frame after it is asked
    /// for (App.swift), read by the bridge as the card goes up. Nil when the iris never got there
    /// (tapped past, Reduce Motion): the card then has no picture, where the web falls back to the
    /// replay's centred frame.
    var still: CGImage? = nil
    private var stillAsked = false
    /// The circle to frame, once, on the first frame the iris is down on its subject and still
    /// open. App.swift turns it into the renderer's `stillRequest`.
    func takeStillRequest() -> IrisOut.Painted? {
        guard !stillAsked, iris.held(), !iris.painted.black, iris.painted.hold > 0 else { return nil }
        stillAsked = true
        return iris.painted
    }

    /// The run flow's iris hooks (L6501-6503).
    var irisWanted: Bool { irisOnTaxi || endSpot != nil }
    func irisStart() {
        if irisOnTaxi { iris.start(irisSpot, now: nowMs) }
        else if let s = endSpot { iris.start({ IrisOut.Spot(x: s.x, y: 0.6, z: s.z) }, now: nowMs) }
    }
    func irisTick() { iris.tick(now: nowMs) }

    /// `bustByPolice` (L4444-4447): the bust's ending looks at where the ram's shove leaves the taxi,
    /// at WRECK_ZOOM, as a wreck's does.
    func bustEnding(_ spot: XZ) {
        endSpot = spot
        endZoom = RunFlow.WRECK_ZOOM
    }

    /// A missed shift's own shot (Game/NearMiss.swift).
    func look(at spot: XZ, zoom: Double) {
        endSpot = spot
        endZoom = zoom
    }

    /// The run ended (the flow's `.end`): a timeout looks at the corner the fare was lost on, the
    /// shift's end at the taxi (L10050, L10074); the wreck set its own spot in `impact`.
    func ended(_ e: RunFlow.Ending) {
        let taxi = game.traffic.taxi
        switch e.kind {
        case .timeout:
            endSpot = game.fares?.state.failSpot ?? XZ(x: taxi.x, z: taxi.z)
            endZoom = RunFlow.TIMEOUT_ZOOM
        case .shift:
            endSpot = XZ(x: taxi.x, z: taxi.z)
            endZoom = RunFlow.TIMEOUT_ZOOM
        case .wreck, .bust:
            break
        }
    }

    // MARK: - resetRun's steps (L8768-8892)

    func reset(_ step: RunFlow.ResetStep) {
        let traffic = game.traffic
        switch step {
        case .replayReset:
            replay.reset()
            replaying = false
        case .tapeReset: tape.reset()
        case .irisReset:
            iris.reset()
            irisOnTaxi = false
            still = nil
            stillAsked = false
        case .wreckageClear:
            wreckage.clear()                         // the taxi's group is put back, and kept
            for shell in shells { (shell.guest as? GuestWreck)?.draw = nil }   // the clone off the scene
            shells.removeAll()
        case .crushClear:
            for shell in crushShells + flatShells { traffic.collapseWreck(shell.car); (shell.guest as? GuestWreck)?.draw = nil }
            crushShells.removeAll()
            flatShells.removeAll()
            rollover.reset()
            crushPops.removeAll()
            crushSlowMo.reset()
        case .fxBurnOut:
            for _ in 0..<4 {
                blast.update(BURN_OUT_STEP)
                if let fx = game.fx {
                    fx.flames.update(BURN_OUT_STEP)
                    fx.sparks.update(BURN_OUT_STEP)
                    fx.dust.update(BURN_OUT_STEP)
                    fx.spray.update(BURN_OUT_STEP)
                    fx.impact.update(BURN_OUT_STEP)
                }
                game.boxSpill?.update(BURN_OUT_STEP, traffic.cars)
            }
        case .ejectionClear: ejection.clear()
        case .windshieldClear: windshield.clear()
        case .struckGlassClear: struckGlass.clear()
        case .carDamageReset: carDamage.reset()
        case .reviveWrecks:
            traffic.reviveWrecks()
            for car in scorched where !car.crashed && traffic.cars.contains(where: { $0 === car }) { traffic.restorePaint(car) }
            scorched.removeAll { !$0.crashed }
        case .taxiDamageReset:
            taxiDamage.reset(); airbag.reset()
            extraLife.reset()
            lifeSlowUntil = -.infinity
            traffic.taxi.untouchable = false
        case .hitCueClear: hitCue.clear()
        case .runVarsZero:
            endSpot = nil
            endZoom = RunFlow.WRECK_ZOOM
            tapeImpact = false
            crushOwed = false
            pileupOwed = 0
            runTime = 0
            forced = false
        default: break
        }
    }

    // MARK: - The tape's pools

    private func tapeTracks() -> [TapeTrack] {
        for name in store.keys.sorted() where (name != "boat-wake" || reels != nil) && tracks[name] == nil {
            tracks[name] = TapeSetTrack(get: { [unowned self] in self.store[name] ?? InstanceSet() },
                                        put: { [unowned self] in self.store[name] = $0 })
            trackOrder.append(name)
        }
        return trackOrder.compactMap { tracks[$0] }
    }

    /// The crash's own pools, by their names in the kit.
    func instances() -> [String: InstanceSet] {
        var out = blast.instances()
        out.merge(windshield.instances()) { a, _ in a }
        out["struck-glass"] = struckGlass.mesh.set()
        out.merge(carDamage.instances()) { a, _ in a }
        return out
    }

    /// What the renderer draws while the replay plays: the tape's frame, with the glass the
    /// director scrubs (`scrub` runs after the tape, so it wins).
    func replayVehicles() -> [String: InstanceSet] {
        var out = store
        out["windscreen-glass"] = windshield.mesh.set()
        out["struck-glass"] = struckGlass.mesh.set()
        game.paparazzi?.drawWrecks(into: &out)
        return out
    }

    // MARK: - `-crash`

    /// `-crash <seconds>`: that long into the run (the vignette done, free driving), the taxi is put
    /// FORCE_GAP in front of the nearest car with that much of its lane left, off the bridges,
    /// facing it at FORCE_SPEED with the
    /// gas down and one hit point left. The collision check does the rest: the crash is a real
    /// impact, so the closing speed (and so whether the driver is thrown) is the run's own.
    func forceCrash(_ dt: Double) {
        guard let at = forceAt, !forced, let flow = game.flow, flow.runBegun, !game.openingBusy,
              !gameOver, game.freeDrive?.active() ?? false else { return }
        let taxi = game.traffic.taxi
        runTime += dt
        if runTime < at { return }
        var best: Car? = nil
        var bestD = Double.infinity
        for car in game.traffic.cars where car !== taxi && !car.crashed && !car.staged && car.state == "drive" && (forceGuest == nil || car.guest && guestKind(car) != nil && (forceGuest == "1" || guestKind(car) == forceGuest)) {
            if car.lane.length - car.s < FORCE_GAP { continue }         // room ahead of it on its own lane
            // On the flat: an arched bridge's deck would put the wreck four units up in the air.
            let ax = car.x + cos(car.yaw) * FORCE_GAP, az = car.z - sin(car.yaw) * FORCE_GAP
            if abs(deckHeightAt(car.x, car.z).y) > 0.01 || abs(deckHeightAt(ax, az).y) > 0.01 { continue }
            let d = hypot(car.x - taxi.x, car.z - taxi.z)
            if d < bestD { bestD = d; best = car }
        }
        guard let victim = best else { return }
        forced = true
        let x = victim.x + cos(victim.yaw) * FORCE_GAP
        let z = victim.z - sin(victim.yaw) * FORCE_GAP
        taxi.hp = 1
        game.freeDrive?.place(x: x, z: z, yaw: victim.yaw + Double.pi, v: FORCE_SPEED)
        game.setPedal("gas")
        print("[crash] -crash: the taxi put \(Int(FORCE_GAP)) in front of car \(victim.instanceIndex)\(guestKind(victim).map { " (the \($0))" } ?? ""), facing it")
    }

    /// Which owner dressed a guest, for `-crashguest`: race, garbage, fire, plow, robo or paparazzi.
    private func guestKind(_ car: Car) -> String? {
        guard car.guest, let root = car.skinRoot else { return nil }
        if car.robo { return "robo" }
        if car.paparazzi { return "paparazzi" }
        let id = ObjectIdentifier(root)
        if let r = game.story?.race, ObjectIdentifier(r.tapeRoot) == id { return "race" }
        if let g = game.garbage, ObjectIdentifier(g.tapeRoot) == id { return "garbage" }
        if let f = game.fire, ObjectIdentifier(f.tapeRoot) == id { return "fire" }
        if let p = game.snowScene, ObjectIdentifier(p.tapeRoot) == id { return "plow" }
        return nil
    }

    // MARK: - The kit bridge

    private func bind(_ kit: Kit) {
        guard let taxi = kit.node("taxi") else { print("[native] crash: the kit has no taxi"); return }
        kitTaxi = taxi
        // The scorch tints every draw under the group (wreckage.js writes each material's colour).
        kitTaxiDraws = kit.descendants(of: taxi).filter { $0.draw != nil && !$0.name.hasPrefix("ghost") }
        kitTaxiPaint = kitTaxiDraws.filter { CrashWire.FLASHED.contains($0.name) }
        var missing: [String] = []
        func part(_ n: CrNode, _ whole: Bool) {
            if let k = kit.node(n.name, under: taxi) { kitParts.append((n, k, whole)) } else { missing.append(n.name) }
        }
        for n in taxiRig.nodes { part(n, true) }
        if let barNode = taxiRig.bumperHingeNode.children.first { part(barNode, true) }
        for b in taxiRig.bumpers { part(b.node, false) }
        for m in taxiRig.mirrors { part(m.node, false) }
        for lamp in taxiRig.lamps {
            for name in lamp.pods { if let k = kit.node(name, under: taxi) { kitPods.append((lamp, k)) } }
        }
        if let root = kit.node("ejection") {
            kitEjection.append((ejection.root, root))
            for n in [ejection.pivot, ejection.holder] {
                if let k = kit.node(n.name, under: root) { kitEjection.append((n, k)) } else { missing.append(n.name) }
            }
            kitPerson = kit.node("person", under: root)
            if !PEOPLE_CLASSIC, let node = kitPerson {
                let figure = Person(look: standardLook(body: "#4F7BC0", legs: "#3C3A45", hair: "#4A3A2E", hat: "#33333C", hatKind: "cap"))
                let rig = T3Rig(kit: kit)
                missing += rig.bind(figure.group, to: node)
                ejection.onTumble = { t, limp in figure.tumble(t, limp) }
                driver = figure
                driverRig = rig
            }
            for name in ["legL", "legR", "armL", "armR", "shinL", "shinR", "foreL", "foreR"] {
                kitLimbs[name] = kit.node(name, under: root)
            }
        } else {
            missing.append("ejection")
        }
        // The pools are baked hidden (`skipWhenEmpty` had them empty at the bake): an empty one
        // draws nothing anyway (the renderer skips a count of 0).
        for name in ["blast-rings", "blast-glows", "blast-shards", "blast-tyres", "blast-puffs", "windscreen-glass",
                     "struck-glass", "carDamageLids", "carDamageOpenings", "carDamageLamps", "carDamageWires"] {
            if let n = kit.node(name) { n.visible = true } else { missing.append(name) }
        }
        kitFlash = kit.node("windscreen-flash")
        if kitFlash?.draw == nil { missing.append("windscreen-flash") }
        // Transparent casters: three's shadow map draws a caster whatever its material's opacity,
        // and the web's shards and tyres cast (blast.js: "the shadow is half of what sells the
        // bounce"). The renderer leaves a transparent material out unless its node says so; a slot
        // emptied to alpha 0 is parked at zero scale, so it casts nothing.
        for name in ["blast-shards", "blast-tyres"] { kit.node(name)?.castShadow = true }
        // The ground glow's radial falloff (blast.js glowMat's patch), a shader of the renderer's.
        if let g = kit.node("blast-glows") {
            g.shade = ShaderFX.EFFECT
            g.params[0] = SIMD4(ShaderFX.Kind.glow.rawValue, 0, 0, 0)
        }
        riggedNodes = Set(kitParts.filter(\.2).map(\.1.index))
        if !missing.isEmpty { print("[native] crash: the kit lacks \(missing.prefix(6)) (\(missing.count)): re-bake it") }
    }

    /// Copies the stand-ins onto the kit, after `TaxiMesh.pose` (the steer and the lamps' levels).
    func pose(kit: Kit) {
        func q(_ c: CQ) -> simd_quatf { simd_quatf(ix: Float(c.x), iy: Float(c.y), iz: Float(c.z), r: Float(c.w)) }
        func v(_ c: CV3) -> SIMD3<Float> { SIMD3(Float(c.x), Float(c.y), Float(c.z)) }
        airbag.pose(kit: kit)
        if let k = kitTaxi {
            k.position = v(taxiGroup.position)
            k.quaternion = q(taxiGroup.quaternion)
            k.scale = v(taxiGroup.scale)
            k.visible = taxiGroup.visible
            let tint = v(taxiGroup.tint)
            // The scorch's other half, `lerp(base * keep, wreckChar, mix)`: the node's `toward`.
            let toward = SIMD4(v(CrashPalette.wreckChar), Float(scorchMix(taxiGroup)))
            for n in kitTaxiDraws { n.tint = tint; n.toward = toward }
            let flash = v(CrashPalette.taxiHitFlash) * Float(taxiRig.flash)
            for n in kitTaxiPaint { n.lift = flash }
            // The new taxi's flash: three of the pick flourish's lifts is white (main.js `setWhite`).
            if extraLife.white > 0 || whitened {
                let white = SIMD3<Float>(repeating: Float(TaxiMesh.HIGHLIGHT * 3 * extraLife.white))
                for n in kitTaxiDraws { n.lift = simd_max(white, kitTaxiPaint.contains { $0 === n } ? flash : .zero) }
                whitened = extraLife.white > 0
            }
        }
        extraLife.pose(kit: kit)
        for (n, k, whole) in kitParts {
            k.visible = n.visible
            if whole {
                k.position = v(n.position)
                k.quaternion = q(n.quaternion)
                k.scale = v(n.scale)
            }
        }
        for (lamp, k) in kitPods {
            k.position = v(lamp.podPosition)
            k.setEuler(0, 0, lamp.podRotZ)
        }
        if let k = kitFlash, let f = windshield.flash {
            // Unlit, additive, no depth test (drawn over the cab it came out of); its material's
            // opacity is FLASH_PEAK x (1 - f)^2, which the kit caught at 1.
            k.position = v(f.position)
            k.scale = v(f.scale)
            k.visible = f.visible && f.scale.x > 0
            k.materialOpacity = Float(f.opacity)
        }
        for (n, k) in kitEjection {
            k.position = v(n.position)
            k.quaternion = q(n.quaternion)
            k.scale = v(n.scale)
            k.visible = n.visible
        }
        // The figure's own group stays where `createPerson` and `tumble` both leave it (identity at
        // scale 1: `wave(0)`'s sway is sin(0)), and every joint is written whether or not it is in
        // the air, from createPerson's default pose until the first throw (Ejection.Limbs).
        if let driverRig {
            driverRig.write()
            return
        }
        if let p = kitPerson {
            p.position = .zero
            p.quaternion = simd_quatf(ix: 0, iy: 0, iz: 0, r: 1)
            p.scale = SIMD3(1, 1, 1)
        }
        let l = ejection.limbs
        for (name, e) in [("legL", l.legL), ("legR", l.legR), ("armL", l.armL), ("armR", l.armR),
                          ("shinL", l.shinL), ("shinR", l.shinR), ("foreL", l.foreL), ("foreR", l.foreR)] {
            kitLimbs[name]?.setEuler(e.x, e.y, e.z)
        }
    }
}

/// `clouds.group` as the replay's `hide` list holds it (main.js L3083): only its visibility is read
/// and written.
private final class CloudsGroup: TapeNode {
    let clouds: Clouds
    init(_ clouds: Clouds) { self.clouds = clouds }
    var tapePosition: CV3 { get { CV3(0, 0, 0) } set {} }
    var tapeQuaternion: CQ { get { CQ(0, 0, 0, 1) } set {} }
    var tapeScale: CV3 { get { CV3(1, 1, 1) } set {} }
    var tapeVisible: Bool { get { clouds.groupVisible } set { clouds.groupVisible = newValue } }
}
