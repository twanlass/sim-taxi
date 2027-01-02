import Foundation
import simd
#if canImport(UIKit)
import UIKit      // UIAccessibility.isReduceMotionEnabled, for `reducedMotion()` alone
#endif

/// The game the app runs: main.js's `tick()` in the web's order (docs/native.md), over the baked
/// network (Data/sim.json) and the kit's nodes. Stepped at the web's fixed 1/60 whatever the display
/// does, so a run is the run the trace tools trace.
final class Game {
    let net: RoadNet
    let rig: Rig
    let traffic: Traffic
    let camera: CityCamera
    let kit: Kit?
    private(set) var taxiMesh: TaxiMesh?
    /// The cargo dock's resting centre in viewport points (the UI's layout), or nil with no HUD.
    var cargoDockCentre: () -> SIMD2<Double>? = { nil }
    /// main.js `projectToScreen(x, y, z)`: a world point in viewport points (y down).
    func screenPoint(_ x: Double, _ y: Double, _ z: Double) -> SIMD2<Double> {
        let p = camera.project(SIMD3(x, y, z))
        return SIMD2((p.x + 1) / 2 * viewSize.x, (1 - p.y) / 2 * viewSize.y)
    }
    /// main.js `flashTaxi()` (L1691): a package collected, a tap on the car.
    let taxiFlash = TaxiFlash()
    /// `-taxiflash <level>`: a stills aid, the highlight held there (`__taxi.traffic.setTaxiHighlight`).
    private let taxiFlashPin: Double? = UserDefaults.standard.object(forKey: "taxiflash").map { _ in UserDefaults.standard.double(forKey: "taxiflash") }
    /// game/taxidoor.js (main.js L4120): the rear door a rider climbs in through, swung on the flank
    /// the fare loop latched and slammed behind them; drawn by `TaxiMesh.setDoor`.
    private lazy var taxiDoor = TaxiDoor(setDoor: { [unowned self] side, angle in self.traffic.setTaxiDoor(side, angle) })
    // The world's moving parts (Data/world.json; docs/native.md).
    private(set) var world: WorldState?
    private(set) var drawbridge: Drawbridge?
    private(set) var boats: Boats?
    private(set) var ltrain: LTrain?
    private(set) var streetProps: StreetProps?
    /// The buildings the free drive stops on (main.js `freeBoxes`).
    private var solidBoxes: [FreeBox] = []
    private(set) var hydrants: Hydrants?
    /// The wooden fences (FenceSmash.swift) and the parked ramp trucks' cones (RampTrucks.swift).
    private(set) var fences: FenceSmash?
    private(set) var rampTrucks: RampTrucks?
    // The street's life (Data/street.json; slice 5, native-street): the two flocks, the ducks, the
    // roadworks, the flatbed, the box truck's spill, the building fire and the garbage round.
    private(set) var flocks: [Birds] = []
    private(set) var ducks: Ducks?
    private(set) var roadwork: Roadwork?
    private(set) var flatbed: Flatbed?
    private(set) var boxSpill: BoxSpill?
    /// The graveyard wall that breaks, and the stones that go over (main.js `graveWall`, `graveMarkers`).
    private(set) var graveSmash: GraveSmash?
    /// The debris pools were baked hidden (util/emptypools.js `skipWhenEmpty` caught them empty), as
    /// GameFx's were: shown once, and the renderer skips them while their slots are parked at zero.
    private var debrisShown = false
    /// main.js's glue round the street's smashes: the combo, the fuel, the shake, the dust (Game/SmashWire.swift).
    private(set) lazy var smashPay = makeSmashPay()
    private(set) var fire: Fire?
    /// The hospital's ambulance and the skater it comes for (Game/Ambulance.swift).
    private(set) var ambulance: Ambulance?
    private(set) var garbage: Garbage?
    /// The robo-taxis (Game/RoboTaxis.swift). Which rider one is after goes unmarked, as the web's
    /// default does (main.js `roboClaimShown`).
    private(set) var robotaxis: RoboTaxis?
    /// A celebrity's photographers (Game/Paparazzi.swift).
    private(set) var paparazzi: Paparazzi?
    /// The taxi's trail and the ambient motion (Data/ambient.json).
    private(set) var fx: GameFx?
    /// The fare loop (Data/fares.json), configured by the run flow below.
    private(set) var fares: FareSystem?
    /// The run's flow (Game/RunFlow.swift): the mode, Story's day or Arcade's waves, the title, the
    /// run's end and the restart. It drives the fare loop's shift; the commands it queues are
    /// answered here (the taxi's part) and handed on through `onFlow` (the screens' part).
    private(set) var flow: RunFlow?
    /// The shop's parts, fitted and at work (Game/PartsWire.swift).
    private(set) var parts: PartsWire? = nil
    /// `-wave N` opens Arcade on shift N (the web's `?wave=`), unranked.
    let waves = Waves(timed: true, start: max(1, UserDefaults.standard.integer(forKey: "wave")))
    /// setTimeout's clock for the flow and its cards: ms, advanced by the sim's own steps.
    let timers = Timers()
    /// The pause screen is up: nothing steps (main.js's loop skips the tick while paused).
    var paused = false
    /// The end of a shift and the off-duty Shop button (Game/ShiftDone.swift): the screen's clock,
    /// whether the button is up, its press waiting on a landing, the shift whose break has had its visit
    /// (one a break), and what the run had earned when the last shift ended.
    let shiftDone = ShiftDone()
    var shopUp = false
    /// The start of one (Game/ShiftStart.swift), and when it may come up, on the flow's clock.
    let shiftStart = ShiftStart()
    var shiftStartDue: Double? = nil
    /// ...started on the way out of the garage, so it comes up over its shut door (`leaveForShift`).
    var shiftAtDoor = false
    /// Shift 1 has been started by `beginFirstShift` and its strips are not up yet (`firstShiftComing`).
    var firstShiftCued = false
    /// The torn strips that say both now, and a miss (Game/ShiftStrips.swift), with when that one is due.
    let shiftStrips = ShiftStrips()
    var failStripAt: Double? = nil
    /// Has this player ever finished a ride? A saved score says so for anyone who played before the flag.
    lazy var rideFlag = SeenFlag(key: "simTaxi.firstRideDone")
    lazy var scoredBefore = [HighScores.KEY, HighScores.SHIFT_TABLE].contains { HighScores.loadScores(Progress.pageStore, $0).contains { $0.fares > 0 } }
    var shopDue = false
    var shopVisited = 0
    var shiftCleared = false            // `-shiftclear` has had its shift
    var shiftEarnedFrom = 0.0
    /// A shift missed by a few feet, while its ending plays (Game/NearMiss.swift).
    var nearMiss: NearMissShot?
    /// This step's wall time, before the slow motion.
    private(set) var wallStep = 0.0
    /// A kit node's mesh as the renderer holds it (`Renderer.bakedMesh`): what the extra life's ghost is cut from.
    var bake: ((KitNode) -> BakedMesh?)? = nil
    /// wipe.js `covering()`, from the UI: the fare loop holds while a cut is black.
    var wipeCovering: () -> Bool = { false }
    /// Every command the flow queued, after the game has done its part of it (UI/GameBridge.swift).
    var onFlow: ((RunFlow.Command) -> Void)? = nil
    private var faresPose: FaresPose?
    let combo = ComboMeter()
    /// The route band (game/routeline.js) and Joystick mode's guide to the drop-off (main.js `steerGuide`).
    let routeLine = RouteLine()
    /// The Drop-off path look last drawn (`repaintRidePath`).
    private var drawnPath = DropPath.look
    /// The street racer's route (main.js L4482 `rivalLine`): the same band in the racer's violet at
    /// RIVAL_LINE_OPACITY 0.22, drawn by a clone of the kit's `route-line` (the bake has one).
    let rivalLine: RouteLine = { let l = RouteLine(); l.setColor("#7B3CFF"); l.setOpacity(0.22); return l }()
    private var rivalLineNode: KitNode? = nil
    /// game/carghosts.js (main.js L3912): the occluded traffic near the taxi, outlined.
    private(set) lazy var carGhosts = CarGhosts(wheelsPerCar: traffic.frontCount, truckWheelsPerCar: traffic.truckFrontCount)
    private var rideGuide: RideGuide? = nil
    /// The HUD's hook (UI/GameBridge.swift): each fare event as main.js's loop meets it.
    var onFareEvent: ((FareEvent) -> Void)? = nil
    /// After each sim step, once the traffic has moved (the sound's frame, UI/GameSound.swift).
    var onTick: ((Double) -> Void)? = nil
    /// The taxi trail's sounds and buzzes (game/taxifx.js's `sfx`/`haptic` calls), for the sound.
    var onTaxiFx: ((TaxiFxEvent) -> Void)? = nil
    /// The crash: the collisions, the wreck, the replay and the iris (Game/CrashWire.swift).
    private(set) var crash: CrashWire?
    /// What a crash asks of the sound and the hand (`sfx` and `haptic` in main.js's hooks).
    var onCrashCue: ((CrashCue) -> Void)? = nil
    /// Everything else main.js plays or buzzes: the pedals, the picker, the street's smashes, the
    /// story, the run flow (Game/SoundCue.swift). Fire and forget: nothing comes back.
    var onSound: ((SoundCue) -> Void)? = nil
    /// `sfx.bass()`: the music's low end, 0...1, for the street racer's underglow (main.js L3588).
    /// The app sets it to the sound engine's; the trace tools leave it at 0.
    var musicBass: () -> Double = { 0 }
    /// The opening vignette (Data/opening.json; game/opening.js): the garage door rolls up and the
    /// taxi creeps out onto the street, then hands over. `-vignette 0`, `-pickup` and `-steps` land
    /// it at once, as `?vignette=off` does.
    private(set) var opening: Opening?
    // The people (Data/people.json): the taxi watch they scatter from, the court, the boombox, the park.
    private let watch = createTaxiWatch()
    private(set) var hoopers: Hoopers?
    private(set) var boombox: Boombox?
    private(set) var skaters: Skaters?
    private var peopleRig: T3Rig?
    /// The people who live here (Game/Neighbors.swift): nil under `-neighbors classic`.
    private(set) var neighbors: Neighbors?
    /// The keeper and the birds on the pigeon roof (Game/PigeonKeeper.swift).
    private(set) var pigeons: PigeonKeeper?
    /// The Snow Day's city, rink, plow and lights (Game/SnowDay.swift), rebuilt with the weather.
    private(set) var snowScene: SnowDay?
    private var people: PeopleState?
    /// The pond TaxiFx splashes through on a dry day; a Snow Day's is ice (main.js `pondSplash`).
    private var dryPond: PondShape?
    // Free driving (Joystick mode, the default): game/freedrive.js, game/boost.js.
    private(set) var freeDrive: FreeDrive?
    let boost = Boost()
    /// What a stop at the gas station bought (game/gasboost.js).
    let gasBoost = GasBoost()
    private var pedal: String?
    private var pending = 0.0
    static let step = 1.0 / 60
    /// The frame, in points: the camera's fit and the stick's projection read it.
    var viewSize = SIMD2<Double>(874, 402) { didSet { camera.apply(aspect) } }
    var aspect: Double { viewSize.x / viewSize.y }
    /// main.js `quarterScale`: the 3/4 views' zoom, eased in while the taxi is driven freely.
    var quarterScale = 1.0
    #if os(tvOS)
    private var tvFitEased: Double?
    #endif
    /// The player's hand on the map and the camera's way back from it (Game/MapPan.swift): the drag
    /// pan, `cameraTakenOver`, the idle return, the rides home and the lower rungs of the camera list.
    /// main.js's title rungs: the slide behind the menu and the backstory's shot (Game/TitleCam.swift).
    let titleCam = TitleCam()
    var titleWords: TitleWords? { titleCam.words }
    private(set) lazy var mapCamera = MapCamera(
        controller: camera, clientHeight: { [unowned self] in self.viewSize.y }, aspect: { [unowned self] in self.aspect },
        taxi: { [unowned self] in XZ(x: self.traffic.taxi.x, z: self.traffic.taxi.z) },
        flashTaxi: { [unowned self] in self.taxiFlash.flash() },
        releaseTutorial: { [unowned self] in self.shell?.releaseTutorialCamera() })
    /// `-drag "x0,y0,x1,y1[,at[,dur]]"`: a scripted finger on the map (Game/MapPan.swift `DragAid`).
    private let dragAid = DragAid(UserDefaults.standard.string(forKey: "drag"))
    /// main.js `cameraTakenOver` (the story's race peek sets it too).
    var cameraTakenOver: Bool {
        get { mapCamera.takenOver }
        set { mapCamera.takenOver = newValue }
    }
    /// The story events (Game/GameStory.swift): the patrols, the robbery, the helicopter, the race.
    private(set) var story: StoryWire?
    /// The shell's game half (Game/ShellWire.swift): the tutorial, the depot's line, the order talk,
    /// the combo meter's lands.
    private(set) var shell: ShellWire?
    /// newmove.js: the cards after the run, without their clips (Game/MoveKeys.swift). None in
    /// shot mode, as on the web (`shot ? null`).
    private(set) var newMove: NewMove?
    /// The New Move cards' clips (Game/MoveClipWire.swift): the reels, the stand-in, the clip filming.
    let clips = MoveClips()
    /// A frame the New Move card holds the world still under (main.js L9224): `cityAudio` (L7841).
    var onCardFrame: ((Double) -> Void)? = nil
    /// The city seed the app ships (the bake), and this launch's run seed (Sim/Rng.swift `RunSeed`).
    static let citySeed: UInt32 = 296
    let runSeed: UInt32

    // Input, set by the controls.
    /// The knob's push from the stick's centre in points, or nil with no thumb down.
    var stick: StickVector?
    private(set) var brakeHeld = false

    /// The shift strips take the controls off the screen, and what cannot be seen takes no input (main.js
    /// `followControlsHidden`): the pedal comes up as they land and the stick reads as let go, a thumb's or a
    /// pad's. One still held when the controls come back takes hold there.
    private var controlsHidden = false
    private var askedPedal: String?
    private func followControlsHidden() {
        if (shiftStrips.hidesControls || firstShiftComing) == controlsHidden { return }
        controlsHidden.toggle()
        movePedal(controlsHidden ? nil : askedPedal)
    }

    /// The pedals, as main.js `holdLocoMode` / `holdBrake` take them: "gas", "brake" or nil. One
    /// thumb slides between the two, so pressing one lets go of the other.
    func setPedal(_ p: String?) {
        askedPedal = p
        movePedal(controlsHidden ? nil : p)
    }
    private func movePedal(_ p: String?) {
        if p == pedal { return }
        if p != nil && (flow?.parked() ?? false) { return }      // the title is up: pedalsLive() is false
        let taxi = traffic.taxi
        if pedal == "gas" { boost.release() }
        if pedal == "brake" { brakeHeld = false }
        pedal = p
        if p == "gas" {
            brakeHeld = false
            taxi.stalled = false
            shell?.gasPressed()                               // L6770: the press answers the tutorial's first beats
            if boost.press() {
                onSound?(.loco(crashed: taxi.crashed, jet: parts?.rig.has("jet") ?? false))        // kickLocoMode (L6831): the buzz even wrecked
                if !taxi.crashed {
                    taxi.wheelieT = 0
                    fx?.flames.bark(taxi)
                }
            }
            story?.locoPressed()                              // story: L6846
        } else if p == "brake" {
            brakeHeld = true
            // holdBrake (L6992-7030): the detent always, the skid by speed. Not on a run that is over.
            if !(fares?.state.gameOver ?? false) { onSound?(.brakePedal(v: taxi.v)) }
            boost.release()
        }
    }

    /// main.js `steerToScreen` in closed form (tools/freetrace.mjs): a ground offset as it lies on screen, in points.
    private func steerToScreen(_ dx: Double, _ dz: Double) -> ScreenXY {
        let inv = 1 / 2.0.squareRoot()
        let sinElev = 0.92 / (1 + 0.92 * 0.92 + 1).squareRoot()
        let ppu = viewSize.y / (2 * camera.viewZoom())
        return ScreenXY(x: (dx - dz) * inv * ppu, y: (dx + dz) * (sinElev * inv) * ppu)
    }

    init(kit: Kit?, runSeed: UInt32) throws {
        // `prefers-reduced-motion` for the fare markers' slice knock and the speech cards.
        FareMarker.reducedMotion = { Game.reducedMotion() }
        SpeechModel.reducedMotion = { Game.reducedMotion() }
        guard let url = Bundle.main.url(forResource: "sim", withExtension: "json") else {
            throw NSError(domain: "RocketRides", code: 3, userInfo: [NSLocalizedDescriptionKey: "sim.json is not in the bundle: run tools/simstate.mjs"])
        }
        self.kit = kit
        self.runSeed = runSeed
        net = try RoadNet.load(url)
        cityNet = net
        rig = try Rig.load(url)
        // The traffic draws from run + 44 (main.js L1512).
        // Density is on the difficulty curve (main.js L1507-1523): the run opens at its bottom and the
        // pools are sized for its top. Read before the run flow sets the day's floor, as the web's
        // construction is, so this is 12 and 22 whatever the day; `applyCarRamp` grows it from there.
        traffic = Traffic(net: net, rng: Rng(Int(runSeed) + 44), count: Difficulty.carCount(0), maxCars: Difficulty.carCount(.infinity),
                          truckChance: TRUCK_CHANCE, minTrucks: 1, classicChance: CLASSIC_CHANCE)
        camera = CityCamera(aspect: 874.0 / 402, zoom: PLAY_ZOOM, target: XZ(x: 0, z: 0))
        camera.fit = { [unowned self] in self.thieves == nil ? self.landscapeFit() * self.quarterScale : 1 }
        let partsRig = PartsRig(pose: { [unowned traffic] in (traffic.taxiPose.position, traffic.taxiPose.quaternion) })
        if let kit { taxiMesh = TaxiMesh(kit: kit, rig: partsRig) }
        // traffic.js L8828 `updateTaxiSign(dt, car.v)`: the Santa hat's spring (geometry/santahat.js).
        traffic.updateSign = { [weak m = taxiMesh] dt, v in
            m?.parts.roll(v * dt)                             // `rollTaxiWheels(car.v * dt)`
            m?.roofSignState.update(dt, v)
            if TaxiMesh.holiday { m?.santaHat.update(dt, v) }
        }
        // geometry/taxi.js hands these to the roof sign (geometry/roofsign.js): Game/RoofSign.swift.
        traffic.onTaxiOccupied = { [weak m = taxiMesh] on, instant in m?.roofSignState.setOccupied(on, instant: instant) }
        traffic.onSignDouse = { [weak m = taxiMesh] in m?.roofSignState.douse() }
        traffic.onSignSettle = { [weak m = taxiMesh] in m?.roofSignState.settle() }
        if let gurl = Bundle.main.url(forResource: "game", withExtension: "json") {
            let g = try GameData.load(gurl)
            streets = g
            let taxi = traffic.taxi
            // main.js L4493: the wall's lengths go into the collider as `breakables`. The rubble's throws
            // are `Math.random` on the web; a stream of their own here.
            let grave = g.graveWall.map { GraveSmash($0, rng: Rng(Int(runSeed) + 961)) }
            // The skate park the taxi rides (`groundAt`, main.js `SKATE_RIDE`): its ramps are the
            // wheels' ground, read from Data/people.json whether or not the riders are drawn.
            let park = Bundle.main.url(forResource: "people", withExtension: "json").flatMap { try? PeopleState.load($0).skatepark }
            skateGround = { x, z in park.flatMap { skateHeight($0, x, z) } }
            solidBoxes = g.boxes
            // main.js L2688.
            freeDrive = FreeDrive(
                taxi: taxi,
                stick: { [unowned self] in
                    self.stick == nil || self.stick!.len < STICK_DEAD_ZONE || self.controlsHidden || (self.flow?.parked() ?? false) ? nil : self.stick },
                toScreen: { [unowned self] dx, dz in self.steerToScreen(dx, dz) },
                live: { [unowned self] in taxi.pendingTarget == nil && !taxi.crashed && !(self.story?.race?.holdsTaxi() ?? false) },
                assist: true, net: net, edges: g.edges, boxes: g.boxes, posts: g.posts, capsules: g.capsules,
                locoHeld: { [unowned self] in self.boost.isActive() && !taxi.staged },
                gasHeld: { [unowned self] in self.boost.state.held && !taxi.staged },
                drawbridge: { [unowned self] in self.drawbridge },
                breakables: grave?.breakables,
                groundAt: skateGround,
                // Read only, for the corner pilot to pick an opening past (`PILOT_RUN`).
                nearby: { [unowned traffic] in traffic.cars })
            // main.js `nudgePosts`: the L's columns, steered round.
            freeDrive?.nudgePosts = g.nudgePosts
            // The Pass assist row in Settings; UI/GameBridge.swift `settingsChanged` keeps it live.
            freeDrive?.tune.passAssist = GameSettings.shared.get().passAssist ? 1 : 0
            // The parked ramp trucks, that traffic goes round and the taxi goes up and off.
            freeDrive?.ramps = g.ramps
            parkedRigs = g.ramps.map { ParkedRig(lane: $0.lane, s0: $0.s0, s1: $0.s1, skirt: $0.skirt) }
            rampTrucks = RampTrucks(plan: g.ramps, rng: Rng(Int(runSeed) + 813))
            rampTrucks?.onKnock = { [unowned self] v in self.onSound?(.coneKnock(v: v)) }
            if let grave {
                freeDrive?.onSmash = { [unowned self, unowned grave] hit in grave.smash(hit, game: self) }
                graveSmash = grave
            }
            camera.setFollowMargin(g.edgeReach * 0.5)   // L2723
        }
        if let kit, let purl = Bundle.main.url(forResource: "people", withExtension: "json") {
            let people = try PeopleState.load(purl)
            // main.js L1276-1304.
            let h = Hoopers(Rng(Int(runSeed) + 313), people.court, watch: watch)
            let b = Boombox(Rng(Int(runSeed) + 317), people.boombox)
            // `ramps`: the taxi rides the park (`groundAt`), so every rider on the slab is in its reach.
            let k = Skaters(Rng(Int(runSeed) + 349), people.skatepark, stiff: false, push: true, deep: true, watch: watch,
                            ramps: FREE_TUNING.skateRide != 0)
            let rig = T3Rig(kit: kit)
            let missing = h.bind(rig) + b.bind(rig) + k.bind(rig)
            if !missing.isEmpty { print("[native] people: the kit lacks \(missing.prefix(6)) (\(missing.count)): re-bake it") }
            hoopers = h; boombox = b; skaters = k; peopleRig = rig; self.people = people
        }
        if let aurl = Bundle.main.url(forResource: "ambient", withExtension: "json") {
            let f = try GameFx(url: aurl, citySeed: Int(Game.citySeed), runSeed: Int(runSeed))
            f.taxiFx.freeDriveActive = { [unowned self] in self.thieves != nil || self.freeDrive?.active() ?? false }
            // main.js `groundWetAt`: the squall's wet trail under the taxi (`?storm` is not ported).
            // Left at its stub (always 0) the wet tracks and the spray never laid a mark.
            f.taxiFx.groundWetAt = { [unowned self] x, z in self.weather?.squall?.wetAt(x, z) ?? 0 }
            // main.js `turfTyres`: the snow's depth turns the turf off, and the treads' mud lies on
            // the road or a kerb up on the pavement.
            f.taxiFx.snowLevel = { [unowned self] in self.weather?.snow?.state.level ?? 0 }
            f.taxiFx.onRoad = { [unowned self] x, z in self.freeDrive?.collider?.onRoad(x, z) ?? true }
            f.onShake = { [unowned self] k in self.camera.kickShake(k) }
            f.taxiFx.onEvent = { [unowned self] e in
                if case .shake(let k) = e { self.camera.kickShake(k) }
                if self.thieves?.quiet ?? false { return }
                self.onTaxiFx?(e)
            }
            // main.js L3424: a landing's dust and marks.
            traffic.onTaxiLand { e in f.taxiFx.landed(x: e.x, z: e.z, yaw: e.yaw, v: e.v, deck: e.deck, big: e.big) }
            if let kit { let m = f.missing(kit: kit); if !m.isEmpty { print("[native] fx: the kit lacks \(m): re-bake it") } }
            fx = f
            // main.js `createPigeonKeeper`.
            if let kit, !PIGEONS_CLASSIC { pigeons = PigeonKeeper(site: f.ambient.section("pigeons"), rng: Rng(Int(runSeed) + 971)); pigeons?.bind(kit) }
            else { kit?.node("pigeon-keeper")?.visible = false }
        }
        if let furl = Bundle.main.url(forResource: "fares", withExtension: "json") {
            try FareCity.load(furl)
            // main.js L403 and L1625-1650. The shift, the target and the floor are the run flow's
            // (it plans the day at boot, and again on each pick and reset). The bank rider is the
            // story's (GameStory.swift); the courier's corners are reserved (Errands). Joystick mode collects by driving up.
            _ = Difficulty.setMode(GameSettings.shared.get().difficulty)
            let worn = PartsWire(game: self, rig: partsRig)
            parts = worn
            freeDrive?.gear = { [unowned self] in self.gasBoost.gear(worn.owned.gear()) }
            hoopers?.dancing = dancingAt
            var o = FareSystem.Options()
            o.magnet = worn.magnet
            o.ejector = worn.ejector
            o.dancingAt = dancingAt
            o.taxiHealth = { [unowned self] in max(0, (self.traffic.taxi.hp ?? TAXI_HP) / TAXI_HP) }
            o.rating = true
            o.beatRng = Rng(Int(runSeed) + 57)
            o.luggageRng = Rng(Int(runSeed) + 58)
            o.looksRng = Rng(Int(runSeed) + 60)
            o.specialRng = Rng(Int(runSeed) + 59)
            o.chromies = { worn.owned.gear().kick }
            // story: the bank rider (L1639-1647), behind GameStory's gates.
            o.bankOpen = { [unowned self] in self.story?.bankOpen() ?? false }
            o.forceRob = { [unowned self] in self.story?.bankForced() ?? false }
            o.forceBank = { [unowned self] in self.story?.bankForced() ?? false }
            o.race = { [unowned self] in self.flow?.riderRace() ?? false }       // L1626
            o.waves = { [unowned self] in self.flow?.wavesForFares() }
            o.breakBank = { [unowned self] in self.offDuty?.events.open("bank") ?? false }
            // The race from the tap to the line, the getaway to its drop-off, the garage from the door
            // in, and the off-duty events on a clock.
            o.errand = { [unowned self] in
                (self.offDuty?.eventOn() ?? false) || (self.offDuty?.arrestWatch ?? 0) > 0 || (self.opening?.visiting() ?? false)
            }
            // main.js `clockHeld`: a rider a robo-taxi has locked on to keeps their clock.
            o.clockHeld = { [unowned self] in self.robotaxis?.claimOf($0) != nil }
            o.hailer = { [unowned self] in self.robotaxis?.hailer() }
            o.judgeRun = { [unowned self] _ in self.combo.judge() }
            o.reserved = { [unowned self] in self.errands?.parcels.occupiedSpots() ?? [] }   // L1648
            o.santaOn = { [unowned self] in self.weather?.holiday ?? false }                  // L1645: the holidays
            let f = FareSystem(Rng(Int(runSeed) + 55), o)
            f.setSteered(true)                                     // L2622
            fares = f
            makeFlow(skipTitle: Game.skipsTitle())
            makeRoboTaxis(kit: kit, fares: f)
            // main.js `createNeighbors`: after the sightline field they keep off (FareCity.load).
            if let kit, !NEIGHBORS_CLASSIC, let city = people?.neighbors {
                let n = Neighbors(rng: Rng(Int(runSeed) + 941), city: city, watch: watch)
                n.reachable = { [unowned self] in
                    self.freeDrive != nil || city.onBlock(self.traffic.taxi.x, self.traffic.taxi.z)
                }
                n.ridersAt = { [unowned f] in f.waitingAll().map { XZ(x: $0.slot.passenger.groupPosition.x, z: $0.slot.passenger.groupPosition.z) } }
                n.dancingAt = dancingAt
                n.benchUp = { [unowned self] x, z in self.streetProps?.benchUp(x, z) ?? true }
                n.bind(kit)
                neighbors = n
            }
            // Four black cars round the star at the kerb, then on the taxi's tail for a celebrity's ride. Shaken off, the celebrity tips,
            // paid at the drop-off with the fare.
            paparazzi = Paparazzi(traffic: traffic, rng: Rng(Int(runSeed) + 61),
                                  seen: { [unowned self] x, z, margin in self.story?.inShot(x, z, margin) ?? true },
                                  onLost: { [unowned self, unowned f] _ in
                let tip = f.tipAboard(CELEB_TIP)
                self.onSound?(.haptic("perfect"))
                self.onFlow?(.popLabel(tip > 0 ? "Lost them! Tip +$\(Int(tip))" : "Lost them!"))
            })
            if let kit {
                let p = FaresPose(kit: kit)
                if !p.missing.isEmpty { print("[native] fares: the kit lacks slots \(p.missing): re-bake it") }
                faresPose = p
            }
        }
        if let wurl = Bundle.main.url(forResource: "world", withExtension: "json") {
            let w = try WorldState.load(wurl)
            let bad = w.verify(net: net)
            if bad.isEmpty {
                world = w
                // main.js L3317-3348, L1316, L2815: the seeds are the web's offsets from the run seed.
                drawbridge = Drawbridge(net: net)
                if let drawbridge { setBridgeStunt(drawbridge.stunt) }
                // main.js `onSnap`: a pole going, not a trestle — the crash, half a smash's shake, a puff.
                drawbridge?.onSnap = { [unowned self] x, z, dir, arms in
                    // The first arm of a lift is a half step on the meter.
                    if arms == 1 && !(self.fares?.state.gameOver ?? false) { self.shell?.landCombo("gate") }
                    self.shell?.smashed("gate")
                    self.onSound?(.armSnap)
                    self.camera.kickShake(0.55)
                    self.fx?.dust.burst(x, z, dir > 0 ? -Double.pi / 2 : Double.pi / 2, 8, 0.6)
                }
                boats = Boats(rng: Rng(Int(runSeed) + 401), drawbridge: drawbridge)
                ltrain = LTrain(rng: Rng(Int(runSeed) + 421))
                streetProps = StreetProps(plan: w.streetProps.plan, halves: w.streetProps.halves, rng: Rng(Int(runSeed) + 212))
                // L2817 `{ dust }`, and L3405-3414: the buzz and the crash of a box or a cart, its half
                // step on the meter and its shake (Game/SmashPay.swift).
                streetProps?.dust = { [unowned self] x, z, yaw, count, power in self.fx?.dust.burst(x, z, yaw, count, power) }
                // main.js `solidAt`: not down on top of a building.
                let solid = self.solidBoxes
                streetProps?.solidAt = { x, z in solid.contains { boxDistance(x, z, $0) < 0.6 } }
                streetProps?.dustCloud = { [unowned self] x, z, yaw, count, power, linger, size in
                    self.fx?.dust.burst(x, z, yaw, count, power, linger: linger, startSize: size)
                }
                // main.js `streetProps.onLand`: the bump, and sparks off the steel boxes on both bounces.
                streetProps?.onLand.append { [unowned self] e in
                    if e.first && !(self.thieves?.quiet ?? false) { self.onSound?(.propLand(e.k)) }
                    if e.kind != "mailbox" && e.kind != "newsbox" { return }
                    let n = (e.first ? 22 : 10) * e.k, lift = e.first ? 2.4 : 1.6
                    self.fx?.sparks.burst(e.x, e.y, e.z, e.yaw + Double.pi, Int(jsRound(n * 0.65)), 0, reach: 1.1, lift: lift)
                    self.fx?.sparks.burst(e.x, e.y, e.z, e.yaw, Int(jsRound(n * 0.35)), 0, reach: 1.1, lift: lift)
                }
                streetProps?.onSmash.append { [unowned self] kind, _, _ in
                    if self.thieves?.quiet ?? false { return }
                    self.onSound?(.propSmash(cart: kind == "cart"))
                    if self.thieves == nil { self.smashPay.propSmash(kind: kind) }
                }
                // main.js `createHydrants`, and its `onSmash`.
                hydrants = Hydrants(plan: w.hydrants, rng: Rng(Int(runSeed) + 829))
                let blocks = people?.neighbors
                hydrants?.groundAt = { x, z in Sandbar.bankFloor(x, z) ?? (blocks?.onBlock(x, z) ?? true ? KERB_H + 0.01 : ROAD_Y) }
                hydrants?.onSmash.append { [unowned self] x, z, v in
                    if self.thieves?.quiet ?? false { return }
                    if self.thieves == nil { self.smashPay.hydrantSmash(v: v) }
                    self.neighbors?.startle(x, z, HYDRANT_SCARE)
                    self.fx?.dust.burst(x, z, self.traffic.taxi.yaw, Int(jsRound(14 * hitForce(v))), 0.6)
                    self.onSound?(.hydrantSmash)
                }
                fences = FenceSmash(plan: w.fences, rng: Rng(Int(runSeed) + 963))
                fences?.onSmash = { [unowned self] hit in
                    self.smashPay.fenceSmash(hit)
                    if hit.boards > 0 { self.onSound?(.fenceSmash(boards: hit.boards)) }
                }
            } else {
                print("[native] world.json does not match this port: \(bad.prefix(4))")
            }
        }
        buildStreetLife(kit: kit, simURL: url)
        // After the effects and the box spill, which its hooks fire (main.js L2958-3087, L4074-4404).
        crash = CrashWire(game: self, kit: kit)
        fitSavedParts()
        if let ourl = Bundle.main.url(forResource: "opening", withExtension: "json") {
            let data = try OpeningData.load(ourl)
            burgerSite = data.burger
            if let kit, !Days.storyKept {
                titleCam.words = TitleWords(kit: kit, traffic: traffic, plans: data.title, reducedMotion: Game.reducedMotion())
            }
            if let site = data.garage {
                fx?.garage?.useDoor(rest: data.doorRest, head: data.doorHead)
                garageSite = site
                // main.js L2968: the welder behind the shut door on a repair visit, off the same
                // dust and sparks as everything else. city/garage.js APRON_Y is PAVEMENT_Y + 0.01.
                if let fx {
                    fx.repairFx = RepairFx(site: RepairFx.Site(curtainX: site.curtainX, doorZ: site.doorZ, doorW: site.doorW),
                                           apronY: data.PAVEMENT_Y + 0.01,
                                           fx: CrashFx(dustAdd: { x, z, yaw, scale, spread, tint, y, drift in
                                                           fx.dust.add(x, z, yaw, scale, spread, tint: tint, y: y, drift: drift ?? 1) },
                                                       sparksBurst: { x, y, z, yaw, count, speed, reach, lift in
                                                           fx.sparks.burst(x, y, z, yaw, count, speed, reach: reach ?? 1, lift: lift ?? 1) }),
                                           rng: Rng(Int(runSeed) + 135))
                }
                stageOpening()
            }
            makeErrands(data)
        }
        camera.cutTo(traffic.taxi.x, traffic.taxi.z, PLAY_ZOOM, 0, aspect)
        makeWeather(snowDay: flow?.snowDay ?? false)
        prerollWeather()
        // story: built last, over the fare loop, the flow and the camera.
        if fares != nil {
            let surl = Bundle.main.url(forResource: "story", withExtension: "json")
            let json = surl.flatMap { try? Data(contentsOf: $0) }.flatMap { try? JSONSerialization.jsonObject(with: $0) } as? [String: Any]
            story = StoryWire(game: self, story: json)
            // patrol.js `onRammed`: a cruiser that rams the taxi is a collision (main.js L2145).
            story?.onPatrolRammed = { [unowned self] cop in _ = self.crash?.collisions.strike(cop) }
            shell = ShellWire(game: self, garage: garageSite, burger: burgerSite)
            offDuty = OffDuty(game: self, lunchPickup: OpeningData.shared.foodPickups["food"])
            // The depot's line waits on `canRepair`, the order's subtitles on the lot holding the taxi
            // (`-depotcall 1` keeps the line forced, for a still).
            if let errands, let shell {
                if !UserDefaults.standard.bool(forKey: "depotcall") { shell.canRepair = { errands.canRepair() } }
                // Not on the lunch rush's visit: the words would sit over the orders coming out of the window.
                shell.holdsTaxiInLot = { [unowned self] in errands.burgerHoldsTaxi() && !(self.offDuty?.lunch?.ordering() ?? false) }
            }
        }
    }

    private var burgerSite: LotSite?
    /// The events of the breaks between shifts (Game/OffDuty.swift).
    private(set) var offDuty: OffDuty?

    /// The garage shop: what it sells (`shopStock`, set by whoever has the taxi's parts), the room it is sold in
    /// and the menu that works it (`garageMenu`, the UI's). A visit goes inside when all three are there; on the
    /// Apple TV, or with a kit baked before the room, it is the flat repair behind the door.
    var shopStock: ShopStock?
    /// `garageShop.isOpen()`: nothing in the game steps under the room.
    private(set) var shopOpen = false
    /// The room in the city's own scene (Game/GarageRoom.swift).
    private(set) lazy var garageRoom: GarageRoom? = makeGarageRoom()
    /// The deck of cards (GarageDeck.swift), once there is a view to draw it.
    var garageMenu: GarageDeck? {
        didSet {
            guard let deck = garageMenu, let room = garageRoom else { return }
            room.menu = deck
            deck.onWear = { [unowned room] in room.wear($0) }
            deck.onPay = { [unowned room] in room.pay() }
            deck.onRoll = { [unowned room] in room.reroll() }
            deck.onExit = { [unowned room] in room.leave() }
            deck.onDrag = { [unowned room] in room.drag($0, held: $1) }
            deck.onFeel = { [unowned self] in self.onSound?(.haptic($0)) }
            room.onFeel = deck.onFeel
        }
    }
    /// The room is up, or gone: the rest of the HUD goes and comes back with it.
    var onGarage: ((Bool) -> Void)?
    /// main.js `wipe.cut(atBlack)`: the UI's.
    var cutToBlack: ((@escaping () -> Void) -> Void)?
    private func makeGarageRoom() -> GarageRoom? {
        guard let kit, let taxiMesh, let fx, let parts else { return nil }
        var was: (pose: TaxiPose, position: V3, quaternion: Q4)?
        let floor = GarageRoom.UP + 0.05
        return GarageRoom(kit: kit, taxi: taxiMesh.group, hooks: GarageRoom.Hooks(
            wear: { [unowned parts] in parts.tryOn($0) },
            dog: { [unowned parts] in parts.rig.dog = $0 },
            mohawk: { [unowned parts] in parts.rig.crest = $0 },
            fez: { [unowned parts] in parts.rig.tassel = $0 },
            bobbles: { [unowned parts] in parts.rig.bobbles = $0 },
            mended: { [unowned self] in self.crash?.taxiDamage.preview($0) },
            place: { [unowned self] at in
                // The traffic's pose and the damage rig's copy of it, which leans with the damage.
                let group = self.crash?.taxiGroup
                if let at {
                    if was == nil { was = (self.traffic.taxiPose, group?.position ?? at.position, group?.quaternion ?? at.quaternion) }
                    self.traffic.taxiPose = TaxiPose(position: at.position, quaternion: at.quaternion)
                    group?.position = at.position
                    group?.quaternion = at.quaternion
                } else if let old = was {
                    self.traffic.taxiPose = old.pose
                    group?.position = old.position
                    group?.quaternion = old.quaternion
                    was = nil
                }
            },
            sparks: { [unowned fx] p, yaw, count, speed, tint in fx.sparks.burst(p.x, p.y, p.z, yaw, count, speed, reach: 0.75, lift: 1.3, floor: floor, tint: tint) },
            puff: { [unowned fx] p, yaw, scale in fx.dust.add(p.x, p.z, yaw, scale, 0.1, y: p.y, drift: 0.4) },
            ring: { [unowned fx] p in fx.dust.burst(p.x, p.z, 0, 10, 0.25, ring: 0.6, y: p.y) },
            smoke: { [unowned self] dt, health, foot, yaw in self.crash?.taxiDamage.smoke(dt, health, foot, yaw) },
            flash: { [unowned self] in self.crash?.taxiDamage.flash($0) },
            flames: { [unowned fx] dt, car, on in
                fx.locoFlame.update(dt, car, on)
                fx.sparks.update(dt)
                fx.dust.update(dt)
            },
            test: { [unowned parts] dt, lit, zapped in
                parts.jet.test(dt, lit)
                parts.magnet.test(dt, zapped)
            },
            shine: { [unowned fx] in fx.glint.fire(towards: $0, facing: $1) },
            glint: { [unowned fx] in fx.glint.update($0, taxiWorld: $1) },
            cut: { [unowned self] in if let cut = self.cutToBlack { cut($0) } else { $0() } },
            viewport: { [unowned self] in self.viewSize },
            calm: { [unowned self] in self.garageMenu?.calm() ?? false }))
    }
    /// In the room right now: its camera and light, for the renderer.
    var garageShot: GarageShot? { shopOpen && garageRoom?.isOpen == true ? garageRoom?.shot : nil }
    /// `-garageroom 1`: stood in the garage with made-up money, for trying its menu (the web's `?shop`). Leaving
    /// opens the next offer.
    func garageRoomAid() {
        guard UserDefaults.standard.bool(forKey: "garageroom"), !shopOpen, garageMenu != nil, let room = garageRoom else { return }
        shopOpen = true
        onGarage?(true)
        let own = TaxiParts(nil), rng = Rng(Int(runSeed) + 751)
        func show(_ s: TaxiParts.Showing) -> ShopOffer { ShopOffer(ids: s.ids, reroll: s.reroll) }
        var no = 0
        func visit() {
            no += 1
            own.load(false)
            // `-parts monster` drives in with them on, a shift old.
            own.put((parts?.named ?? []).map { (id: $0, level: 1) })
            let worn = own.wearOut("bench \(no)")
            room.open(ShopVisit(cash: 600, parts: own.parts(), offer: show(own.offer("bench \(no)", rng)), health: 0.5, flat: nil, worn: worn),
                      ShopTill(onPay: { own.fit($0) }, onReroll: { _ in show(own.reroll(rng)) }, onLeave: visit, onFail: {},
                               onLesson: { $0.filter { PartsWire.hasLesson($0) } }))
        }
        visit()
    }

    private func enterShop(_ visit: ShopVisit, _ till: ShopTill) {
        guard garageMenu != nil, let room = garageRoom else { return till.onFail() }
        shopOpen = true
        onSound?(.still)
        var inside = till
        inside.onLesson = { [unowned self] in parts?.shopLesson($0) ?? [] }
        inside.onLeave = { [unowned self] in
            self.shopOpen = false
            self.onGarage?(false)
            till.onLeave()
        }
        let go = { [unowned self] in
            self.onGarage?(true)
            room.open(visit, inside)
        }
        if let cutToBlack { cutToBlack(go) } else { go() }
    }

    /// main.js L1669-1855: the courier, the two lots and their trips, the depot run, over the fare
    /// board and the opening (which `stageOpening` builds again every run, so it is read late).
    private func makeErrands(_ data: OpeningData) {
        guard let fares else { return }
        let taxi = traffic.taxi
        let e = Errands(runSeed: Int(runSeed), taxi: taxi, cars: { [unowned self] in self.traffic.cars }, garage: data.garage,
                        burger: data.burger, gas: data.gas, foodPickups: data.foodPickups)
        e.board = Errands.Board(
            money: { fares.state.money }, delivered: { fares.state.delivered }, over: { fares.state.gameOver },
            // main.js `lunchHasBoard`: no packages from the lunch rush's offer to its last bag.
            concealed: { [unowned self] in fares.concealed() || (self.offDuty?.lunchHasBoard() ?? false) }, fareSpots: { fares.occupiedSpots() },
            charge: { fares.charge($0) }, credit: { fares.credit($0) }, riding: { fares.carrying() != nil },
            directRider: {
                if let riding = fares.carrying(), !riding.veiled, !riding.hot { fares.markDirected(riding, pop: false) }
            })
        // `-parcel 1`: the courier's gate opened at once, as shot mode's `untilParcel` does
        // (`delivered` faked past PARCEL_MIN_DELIVERED), for a still of a package on its pad.
        if UserDefaults.standard.bool(forKey: "parcel") { e.board.delivered = { max(9, fares.state.delivered) } } else {
            e.board.parcelRate = { [unowned self] in    // main.js `parcelRate`: a timed shift's own
                guard let flow = self.flow, flow.wavesOn(), flow.waves.timed else { return 1 }
                // The break goes by the shift behind it: `wave` has already moved on.
                return Double(ShiftPlan.planned(.parcels, flow.waves.state.wave - (flow.waves.breakLeft(fares.state.elapsed) > 0 ? 1 : 0)))
            }
        }
        e.hooks = Errands.Hooks(
            freeActive: { [unowned self] in self.freeDrive?.active() ?? false },
            getaway: { [unowned self] in self.story?.getaway() ?? false },
            raceBusy: { [unowned self] in self.story?.race?.busy() ?? false },
            opening: { [unowned self] in self.opening },
            tankMissing: { [unowned self] in max(0, 1 - (self.boost.state.fuel + self.boost.state.pending) / BOOST_DURATION) },
            topUp: { [unowned self] in self.boost.topUp($0) },
            gasBoost: { [unowned self] in self.gasBoost.start() },
            flyEnergy: { [unowned self] amount in       // energybits.js HANDOFF, no sparks (bottomless)
                _ = self.timers.setTimeout({ [weak self] in self?.boost.topUp(amount) }, 1000)
            },
            towardHud: { [unowned self] x, y, z in      // main.js towardCargoDock (L6018)
                guard let dock = self.cargoDockCentre() else { return nil }
                let p = self.screenPoint(x, y, z)
                return SIMD2(dock.x - p.x, dock.y - p.y)
            },
            tapMeshPlace: { [unowned self] name in      // a building's mesh where the kit draws it
                guard let n = self.kit?.all(name).first(where: { $0.draw != nil }) else { return nil }
                let w = n.world
                func c(_ v: SIMD4<Float>) -> SIMD4<Double> { SIMD4(Double(v.x), Double(v.y), Double(v.z), Double(v.w)) }
                return (simd_double4x4(columns: (c(w.columns.0), c(w.columns.1), c(w.columns.2), c(w.columns.3))), n.shown)
            },
            repaired: { [unowned self] in                       // L1830-1834
                self.crash?.taxiDamage.reset()
                self.crash?.hitCue.clear()
            },
            holdFareClocks: { [unowned self] in self.holdFareClocks() },
            hideout: { [unowned self] in self.story?.hideout() },
            stock: { [unowned self] in self.garageMenu == nil || self.garageRoom == nil ? nil : self.shopStock },
            shopHours: { [unowned self] in                      // open all run where there are no breaks (Story)
                guard UserDefaults.standard.string(forKey: "shophours") != "classic", let flow = self.flow, flow.wavesOn() else { return true }
                return flow.waves.breakLeft(fares.state.elapsed) > 0 && !flow.waves.closing(fares.state.elapsed)
            },
            boughtOut: { [unowned self] in self.offDuty?.callBreak(0) },
            leaveForShift: { [unowned self] in self.leaveForShift() },
            holdDoor: { [unowned self] in self.shiftHoldsDoor },
            visitDone: { [unowned self] in self.shiftAtDoor = false },
            openShop: { [unowned self] visit, till in
                self.shopVisited = self.waves.state.wave
                self.enterShop(visit, till)
            },
            shopBreak: { [unowned self] in                      // L1628
                guard let flow = self.flow else { return "" }
                return flow.today.map { "day \($0.index)" } ?? "shift \(flow.waves.state.wave)"
            },
            bankedCash: { [unowned self] in self.flow?.bankedCash() ?? 0 },
            payGarage: { [unowned self] amount in               // L1633: banked cash first
                fares.invest(amount - (self.flow?.spendBank(amount) ?? 0))
            })
        e.onCue = { [unowned self] c in
            switch c {
            case .haptic(let name): self.onSound?(.haptic(name))
            case .repairTaken:                                  // depotCall.hide(); repairUsed.set() (L4826)
                self.shell?.depotCall?.hide()
                Progress.pageStore?.setItem("simTaxi.used.repair", "1")
            case .earning, .label, .cargo: self.onErrandCue?(c)
            case .spawned(let p):
                let c = cornerFor(p.pickup.i, p.pickup.j)
                print("[parcels] t=\(Int((self.errands?.parcels.state.elapsed ?? 0) * 60)) \(p.kind) at \(p.pickup.i),\(p.pickup.j) (kerb \(Int(c.x)),\(Int(c.z))) to \(p.dropoff.i),\(p.dropoff.j) $\(Int(p.value))")
            case .flash: self.taxiFlash.flash()
            }
        }
        errands = e
    }

    /// main.js `holdFareClocks` (L2476): the tutorial while it talks, and a repair visit.
    func holdFareClocks() {
        fares?.setPaused((shell?.tutorialTalking ?? false) || (opening?.visiting() ?? false) || (crash?.extraLife.waiting ?? false))
    }

    /// main.js's street modules, each at its own seed offset from the run (L1316-L2843, L3357).
    private func buildStreetLife(kit: Kit?, simURL: URL) {
        let run = Int(runSeed)
        let traffic = traffic
        let street: [String: Any]? = Bundle.main.url(forResource: "street", withExtension: "json")
            .flatMap { try? Data(contentsOf: $0) }.flatMap { (try? JSONSerialization.jsonObject(with: $0)) as? [String: Any] }
        // Roadworks reads the network and keeps off the donut shop's parked cruiser (L3364,
        // `donutSite.carPoints`, Data/street.json `donut`). The crew is Game/RoadworkCrew.swift.
        let keepClear = ((street?["donut"] as? [String: Any])?["carPoints"] as? [[String: Any]] ?? []).map {
            XZ(x: ($0["x"] as? NSNumber)?.doubleValue ?? 0, z: ($0["z"] as? NSNumber)?.doubleValue ?? 0)
        }
        if let edges = try? RoadworkEdge.load(simURL) {
            let rw = Roadwork(rng: Rng(run + 177), kit: kit, net: net, edges: edges, keepClear: keepClear,
                              project: { [unowned self] p in let s = self.camera.project(p); return SIMD3(s.x, s.y, 0) },
                              setRoadworkLanes: { setRoadworkLanes($0) },
                              makePerson: { n, holder in RoadworkFigure(n, kit: kit, holder: holder) })
            rw.onBump { [unowned self] amp in
                self.camera.kickShake(0.35 * amp)                                    // L3396
                self.onSound?(.roadworkBump(amp: amp))
            }
            // L3376-3392: the trestle's crash and its buzz; the Stuntman's combo step, its fuel, the shake and the dust are Game/SmashPay.swift's.
            rw.onSmash { [unowned self] e in
                self.onSound?(.roadworkSmash)
                if !e.exit, let crash = self.crash { crash.reels?.spotter.smashed(crash.simClock, "Roadworks", self.traffic.taxi.v, 0.5) }
                self.smashPay.roadworkSmash(e)
            }
            // For stills (`-close`): where the zone went and where its crew stands.
            rw.onPlaced { [unowned rw] e in
                let crew = rw.workers.map { String(format: "%.2f,%.2f", $0.x, $0.z) }.joined(separator: " ")
                print("[native] roadworks placed on \(e.edge.id); crew at \(crew)")
            }
            roadwork = rw
        }
        flatbed = Flatbed(rng: Rng(run + 523), kit: kit, traffic: traffic, offScreen: { [unowned self] x, z in
            let s = self.camera.project(SIMD3(x, 1, z)); return abs(s.x) > 1.05 || abs(s.y) > 1.05
        })
        flatbed?.onSmash { [unowned self] e in                                                  // L3521
            if e.byTaxi { self.onSound?(.flatbedSmash) }
            self.smashPay.flatbedSmash(e)
        }
        flatbed?.onLand { [unowned self] e in self.smashPay.flatbedLand(e) }                    // L3532
        boxSpill = BoxSpill(rng: Rng(run + 529), traffic: traffic)
        boxSpill?.onLand { [unowned self] e in self.smashPay.boxLand(e) }                       // L3538
        boxSpill?.onPunt { [unowned self] e in                                                  // L3539
            if e.byTaxi { self.onSound?(.boxPunt) }
            self.smashPay.boxPunt(e)
        }
        guard let street else {
            print("[native] street.json is not in the bundle: run tools/streetstate.mjs"); return
        }
        if let f = street["field"] as? [String: Any], let b64 = f["heights"] as? String, let bytes = Data(base64Encoded: b64) {
            let heights: [Float] = bytes.withUnsafeBytes { Array($0.bindMemory(to: Float.self)) }
            func d(_ v: Any?) -> Double { (v as? NSNumber)?.doubleValue ?? 0 }
            Sightline.setHeightField(SightField(x0: d(f["x0"]), z0: d(f["z0"]), nx: Int(d(f["nx"])), nz: Int(d(f["nz"])), cell: d(f["cell"]), heights: heights))
        }
        let plan = BirdPlan.load(street)
        final class Box { var flocks: [Birds] = [] }
        let box = Box()
        for (n, offset) in [199, 211].enumerated() {
            box.flocks.append(Birds(kit: kit, index: n, rng: Rng(run + offset), plan: plan,
                                    avoid: { state in box.flocks.filter { $0.state !== state }.map { $0.state.area } }))
        }
        flocks = box.flocks
        ducks = Ducks(rng: Rng(run + 299), pond: DuckPond.load(street))
        // L3551: the squall's rain puts a fire out and keeps one from starting. The weather is built after this, so both are read late.
        fire = Fire(kit: kit, data: FireData.load(street), rng: Rng(run + 611), traffic: traffic,
                    blocked: { [unowned self] in traffic.taxi.staged || (self.story?.getaway() ?? false) || (self.fares?.state.gameOver ?? false) },
                    soon: UserDefaults.standard.string(forKey: "fire") == "soon",   // `?fire=soon`
                    rainAt: { [unowned self] x, z in self.weather?.squall?.rainAt(x, z) ?? 0 },
                    rainSoon: { [unowned self] x, z, ahead in self.weather?.squall?.rainSoon(x, z, ahead) ?? 0 })
        // After the fire, on the same terms, and never while one is out. `-ambulance classic|soon` is the web's `?ambulance=`.
        let ambulanceMode = UserDefaults.standard.string(forKey: "ambulance")
        if ambulanceMode != "classic", let skaters, let rig = peopleRig {
            let a = Ambulance(kit: kit, data: AmbulanceData.load(street), rng: Rng(run + 617), traffic: traffic, skaters: skaters, watch: watch,
                              blocked: { [unowned self] in
                                  traffic.taxi.staged || (self.story?.getaway() ?? false) || (self.fares?.state.gameOver ?? false)
                                      || (self.fire?.active() ?? false) || self.story?.race?.state.phase == "racing"
                              },
                              soon: ambulanceMode == "soon")
            if a.plan != nil {
                let missing = a.bind(rig)
                if !missing.isEmpty { print("[native] ambulance: the kit lacks \(missing.prefix(6)) (\(missing.count)): re-bake it") }
                ambulance = a
            }
        }
        if ambulance == nil { for name in ["ambulance", "ambulance-crew"] { kit?.node(name)?.visible = false } }
        // main.js L2850: the diesel puffs out of the stack, off the shared dust pool (its own stream).
        garbage = Garbage(kit: kit, rng: Rng(run + 731), traffic: traffic, plan: GarbagePlan.load(street), rig: GarbageRig.load(street),
                          routing: GarbageRouting(
                            findRoute: { car, to in findRoute(planOrigin(car), to, .service) },
                            findRouteOnto: { car, to, d in findRouteOnto(planOrigin(car), to, d, .service) },
                            setHazardLanes: { setHazardLanes($0, "garbage") }),
                          blocked: { [unowned self] in self.fares?.state.gameOver ?? false },
                          soon: UserDefaults.standard.string(forKey: "garbage") == "soon",   // `?garbage=soon`
                          exhaust: { [unowned self] x, z, yaw, size, spread, y, drift, opacity in
                              self.fx?.dust.add(x, z, yaw, size, spread, tint: colorHex(GARBAGE_PUFF_TINT), y: y, drift: drift, opacity: opacity) },
                          exhaustRng: Rng(run + 737))
    }

    /// The depot (the sound places its door's gate there).
    private(set) var garageSite: GarageSite?
    /// main.js `setTaxiHeadlights`: how far the taxi's nose is inside the depot, 1 parked behind the
    /// curtain to 0 once it is 1.5 units out. The cones are additive and write no depth, so a taxi
    /// in for repairs shone them straight through the shut door onto the forecourt. Read off the
    /// site rather than the door's state, so it holds whichever of the opening, the repair visit or
    /// the tip is driving the door.
    private func taxiInDepot() -> Double {
        guard let site = garageSite else { return 0 }
        let car = traffic.taxi
        guard abs(car.z - site.doorZ) < site.doorW / 2 + 1 && car.x > site.bayX - 1 else { return 0 }
        let noseX = car.x + cos(car.yaw) * TAXI_TAILPIPE_BACK
        let k = min(1, max(0, (noseX - site.curtainX) / 1.5))
        return 1 - k * k * (3 - 2 * k)
    }
    /// The errands (Game/Errands.swift): the drive-through, the pump, the depot's repair visit and
    /// the courier, and main.js's glue round them.
    private(set) var errands: Errands?
    /// What the errands ask of the HUD: an earning or a charge to pop, the cargo chip (UI/GameBridge.swift).
    var onErrandCue: ((Errands.Cue) -> Void)? = nil

    // MARK: The weather (docs/native.md slice 8)

    /// main.js's weather (Game/LookState.swift `WeatherGlue`): the squall, the rain, Arcade's
    /// turning weather, the snow, lightning, the daylight and the city's lights. Stepped in `tick`
    /// where main.js steps it (L9408-9409); the renderer draws its `look`.
    private(set) var weather: WeatherGlue?
    /// The ⚙️ panel's hidden Fast weather row (`settings.get().fastWeather`), set by the app: `Game/`
    /// reads no settings store of its own, so the Mac trace tools build without one.
    var fastWeatherSetting: () -> Bool = { false }
    /// main.js `pedalsShown`'s weather half: the squall's crossings and Arcade's clock have started.
    private var weatherBegun = false

    /// Builds the weather for a Snow Day or a dry one (a boot-time decision on the web; a rebuild
    /// here when the flow's day disagrees, as the web's `snowMismatch` reload does).
    /// `-snow <depth>` is `?snow=0.8`: the Snow Day's snow on any run, its cover held there.
    /// `-weather sun|squall|snow` is `?weather=`: an Arcade run's first spell pinned.
    private func makeWeather(snowDay: Bool) {
        let d = UserDefaults.standard
        let pin: Double? = d.object(forKey: "snow") != nil ? d.double(forKey: "snow") : nil
        let kind = d.string(forKey: "weather").flatMap { WEATHER_KINDS.contains($0) ? $0 : nil }
        // main.js L604 `holiday = getHoliday()`: the dressing by the calendar, apart from the snow.
        let w = WeatherGlue(runSeed: Int(runSeed), snowDay: snowDay || pin != nil, holiday: Holiday.season(xmas: GameSettings.shared.get().xmas), kind: kind, snowPin: pin)
        let taxi = traffic.taxi
        // main.js L2287 `snowTracks`: every car's tyres in the cover, the taxi's lifted while airborne.
        // `airborneHeight`, as on the web, and not the drawn pose's height: that height is the whole
        // body above the road (ROAD_Y 0.04 + the bob + the lean + the kerb), which passes stamp's 0.1
        // cut on an ordinary drive and so dropped the taxi's tracks in and out on flat road.
        w.snowTracks = { [unowned self, unowned w] in
            let cars: [SnowTreader] = [taxi] + self.traffic.cars
            w.snow?.stamp(cars, airborne: { c in (c as? Car).map(airborneHeight) ?? 0 })
        }
        w.taxiPlowed = { [unowned w] in (w.snow?.trackAt(taxi.x, taxi.z) ?? 0) >= PLOWED }   // L2841
        let fast = d.bool(forKey: "weatherfast")                                            // ?weatherfast
        w.fastWeather = { [unowned self] in fast || self.fastWeatherSetting() }
        weather = w
        weatherBegun = false
        // main.js L606 `setSantaHat(holiday)`: the taxi dressed for the season. The web reloads into
        // a fresh hat; a season turned here settles it.
        if TaxiMesh.holiday != w.holiday { taxiMesh?.santaHat.settle() }
        TaxiMesh.holiday = w.holiday
        Holiday.built = w.holiday
        // The holidays' and the snow's half of the boot (main.js L1286 the rink, L2827 the plow): no
        // ducks on the ice (`frozenPond ? null`) and no splash through it, at the holidays.
        snowScene?.reset()
        if let fx {
            if dryPond == nil { dryPond = fx.taxiFx.pond }
            fx.taxiFx.pond = w.holiday ? nil : dryPond
            // The fir where the statue stood is a tree the taxi goes through and shakes (main.js
            // `foliageHits` off the holiday city's `plantedCrowns`).
            fx.foliage.setHoliday(w.holiday, fx.ambient)
        }
        snowScene = SnowDay(kit: kit, weather: w, runSeed: Int(runSeed), traffic: traffic, watch: watch,
                          pond: people?.pond, waterY: people?.constants["POND_WATER_Y"] ?? 0.367,
                          plowSpray: fx?.ambient.color("plowSpray") ?? V3(1, 1, 1),
                          wreckSmoke: fx?.ambient.color("wreckSmoke") ?? V3(1, 1, 1),
                          blocked: { taxi.staged })
    }

    /// The Xmas mode row was flipped since the city was dressed (main.js `holidayMismatch`). The web reloads;
    /// here the weather is built again with everything that hangs off the season, and the breaks' events, which
    /// have Santa's sleigh among them only then. Under the title at once, and otherwise as a new run is staged.
    func turnHoliday() {
        guard let w = weather, w.holiday != Holiday.season(xmas: GameSettings.shared.get().xmas) else { return }
        makeWeather(snowDay: w.snowDay)
        if offDuty != nil {
            offDuty?.reset()
            offDuty = OffDuty(game: self, lunchPickup: OpeningData.shared.foodPickups["food"])
        }
    }

    /// What the renderer draws the weather from (Render/WeatherRender.swift): the look, and the
    /// maps and the bolt only while something would read them, so a fair day hands over no bytes.
    func weatherInputs() -> WeatherInputs? {
        guard let w = weather else { return nil }
        let look = w.look
        var out = WeatherInputs(look: look)
        if let squall = w.squall, look.wet.uRainWet > 0 || look.clouds.uCell.w > 0.5 { out.wetMap = squall.texData }
        if let snow = w.snow, look.snow.uSnow.x > 0 { out.tracks = snow.data; out.tracksVersion = snow.uploadVersion }
        if let t = parts?.trail, t.uniforms.on { out.trail = t.data; out.trailVersion = t.uploadVersion; out.paint = t.uniforms }
        if look.boltVisible, let l = w.lightning { out.bolt = l.positions }
        if let rain = w.rain {
            out.mirrorSky = SIMD3(Float(rain.skyClear.r), Float(rain.skyClear.g), Float(rain.skyClear.b))
        }
        out.cityVariant = Holiday.cityVariant(holiday: w.holiday, snowDay: w.snowDay)
        return out
    }

    /// The frame's camera as the weather reads it (three's camera: last frame's, as on the web).
    private func weatherCamera() -> WeatherCamera {
        let p = camera.position, t = camera.state.target
        let z = simd_normalize(p - t)
        let x = simd_normalize(simd_cross(SIMD3<Double>(0, 1, 0), z))
        let y = simd_cross(z, x)
        return WeatherCamera(position: p, direction: -z, right: x, up: y,
                             halfWidth: camera.halfHeight * camera.aspect, halfHeight: camera.halfHeight)
    }

    /// `-squall <0..1>` (`?squall=0.45`) and `-weather rain` (the same at 0.5): the cell that far
    /// along a crossing before the first frame. The web pins the cell; here the crossing clock is
    /// set 30 s short of it and the weather alone is run up to it, so the wet map, the lens and
    /// the city's lights are where they would be.
    private func prerollWeather() {
        let d = UserDefaults.standard
        guard let w = weather, let squall = w.squall else { return }
        var at: Double? = d.object(forKey: "squall") != nil ? d.double(forKey: "squall") : nil
        if d.string(forKey: "weather") == "rain" { at = at ?? 0.5 }
        guard let at else { return }
        let lead = 30.0
        squall.seek(max(0, 20 + min(1, max(0, at)) * SQUALL_CROSS - lead))   // squall.js FIRST = 20
        let cam = weatherCamera(), taxi = XZ(x: traffic.taxi.x, z: traffic.taxi.z)
        for _ in 0..<Int(lead / Game.step) { w.update(Game.step, camera: cam, taxi: taxi, viewH: viewSize.y) }
        weatherBegun = true   // the clock is running: the pedals do not start it again
    }

    /// `-strike 1`: lightning now (lightning.js `strike`), for a still of the bolt and its flash. The
    /// app calls it after `-steps`, so the bolt is on the frame the still draws.
    func strikeNow() {
        guard let w = weather, let l = w.lightning else { return }
        let cam = weatherCamera()
        l.strike(cameraDirection: cam.direction)
        w.update(Game.step, camera: cam, taxi: XZ(x: traffic.taxi.x, z: traffic.taxi.z), viewH: viewSize.y)
    }
    /// main.js L11109 `stageOpening`, with a phone's framing (`isNarrow`): the car. At boot and
    /// again for every Play again (the flow's `stageOpening` step), which parks the taxi in the garage.
    private func stageOpening() {
        guard let site = garageSite else { return }
        let taxi = traffic.taxi
        let o = Opening(site: site, setDoor: { [unowned self] in self.fx?.garage?.setDoor($0) }, taxi: taxi,
                        cars: { [unowned self] in self.traffic.cars }, controller: camera,
                        aspect: { [unowned self] in self.aspect }, playZoom: PLAY_ZOOM,
                        restFraming: { XZ(x: taxi.x, z: taxi.z) },
                        // The title (and the backstory) go first: `parked()`.
                        isBlocked: { [unowned self] in self.flow?.parked() ?? false },
                        // Off the kerb: the boost trail's pool and call at about half a barricade's
                        // power (main.js L11132), then the day's name as it lands.
                        onDrop: { [unowned self] in
                            self.fx?.dust.burst(taxi.x, taxi.z, taxi.yaw, 7, 0.5)
                            if self.opening?.running() == true, let flow = self.flow { self.perform(flow.openingDropped()) }
                        },
                        // The nose out into daylight: the fender catches the sun (game/glint.js).
                        onClear: { [unowned self] in self.fx?.glint.fire() },
                        // What a repair visit shows while the door is down to its gap (game/repairfx.js).
                        workshop: fx?.repairFx.map { r in (start: { r.start() }, stop: { r.stop() }) },
                        // game/opening.js: the taxi's seen-through outline is off in the garage.
                        setGhostOutlines: { [unowned self] in self.taxiMesh?.setGhostOutlines($0) })
        let d = UserDefaults.standard
        // `-vignette 1` with `-steps` keeps it running, for a still partway through it (the dust, the glint).
        let keep = d.string(forKey: "vignette") == "1"
        if d.string(forKey: "vignette") == "0" || debugPickup || (d.integer(forKey: "steps") > 0 && !keep) { o.settle() }
        opening = o
    }

    /// Is the vignette still the taxi's? main.js `fareLoopHeld`'s opening half: the board stays
    /// empty and the clocks still while it runs.
    var openingBusy: Bool { opening?.running() ?? false }
    /// main.js `pedalsDue`'s opening half: the pedals come up at the handover.
    var pedalsDue: Bool { !(opening?.running() ?? false) || opening?.phase() == "release" }
    /// main.js `pedalsLive`'s visit half: a repair visit takes the pedals and the HUD away until it
    /// hands the car back (`setHudAway(!pedalsLive())`, L9489).
    var visitAway: Bool { (opening?.visiting() ?? false) && opening?.phase() != "release" }

    /// A tap on the city while the vignette owns the camera skips it (main.js `skipVignette`).
    /// Answers whether it took the tap.
    /// A repair visit is skipped the same way once it holds the camera, unless the tap lands on a
    /// rider or a package (`JOB_KINDS`, L4934): the board is live through a visit.
    func skipOpening(at ndc: SIMD2<Double>? = nil) -> Bool {
        guard let opening, opening.holdsCamera() else { return false }
        // A tap that sends the next shift's screen off, over the garage door, is not also the skip.
        if shiftHoldsDoor || (opening.visiting() && (shiftStrips.card != nil || shiftStart.card != nil)) { return false }
        // The Shop button's drive in is on its way to the shop, so a tap there goes inside instead.
        if opening.cutIn() { return true }
        if opening.visiting(), let ndc, isJobTap(ndc) { return false }
        guard opening.running() || opening.visiting() else { return false }
        opening.skip()
        return true
    }

    /// main.js `lookAtTalker` (L5340): a talker's tag tapped at the screen edge. Not once the run is over.
    @discardableResult
    func lookAtTalker(_ at: XZ, chase: (() -> XZ)? = nil, stillUp: @escaping () -> Bool, then: () -> Void = {}) -> Bool {
        if fares?.state.gameOver ?? false { return false }
        if !mapCamera.lookAtTalker(at, chase: chase, stillUp: stillUp) { return false }
        then()
        return true
    }

    /// main.js `lookAtMark` (L5317), the fare pointers' `onTap`: the camera rides out to the mark.
    func lookAtMark(_ x: Double, _ z: Double) { mapCamera.lookAtMark(x, z) }

    /// Whether a touch going down here is a tap on a rider or a package (`pickFare`, or a package's
    /// pin): those win over the controls under them, as game/pick.js answers first on the web.
    func isJobTap(_ ndc: SIMD2<Double>) -> Bool {
        let r = camera.ray(ndc)
        if let fares, pickFare(fares, at: r.point, viewDir: r.look) != nil { return true }
        return errands?.hits(at: r.point, look: r.look).contains { !$0.drawn } ?? false
    }

    /// The garage door's rewritten vertices, and a version that moves when they do.
    /// The baked meshes the graveyard's smash writes into (GraveWall.swift): each bound to the bake's
    /// own positions the first time (`bake` reads them off the renderer), then handed back whenever
    /// its version moves.
    func positionPatches(bake: (String) -> [Float]?) -> [PatchedMesh] {
        guard let gs = graveSmash else { return [] }
        return gs.meshes.filter { m in
            if !m.bound && !m.tried {
                m.tried = true
                if let p = bake(m.name) { _ = m.bind(p) }
            }
            return m.bound
        }
    }

    /// The taxi's meshes the garage's parts rewrite (Game/TaxiParts.swift), for the renderer.
    func taxiPatches(bake: (String) -> BakedMesh?) -> [TaxiPatch] {
        var out = taxiMesh?.parts.patches(bake: bake) ?? []
        out += taxiMesh?.street?.patches(bake: bake) ?? []
        out += parts?.patches() ?? []
        if let flag = fx?.flag.patch(bake: bake) { out.append(flag) }
        // What wore out over the shift, rusty in the garage.
        if garageMenu != nil, let room = garageRoom { out += room.fall.patches(bake: bake) }
        return out
    }

    /// main.js `fitSavedParts()`: the parts this run starts with.
    private func fitSavedParts() {
        parts?.fitSaved(arcade: flow?.runMode == "arcade", saves: flow?.today.map { !$0.pinned } ?? false)
    }

    /// main.js `wearParts()`: what is bolted to the taxi. Its look, how it comes apart and where the
    /// flame leaves it; what it does to the driving is the driving's to read.
    func setTaxiFit(_ fit: TaxiFit) {
        taxiMesh?.parts.set(fit)
        crash?.taxiRig.fit(bar: fit.bar, engine: fit.motor, rocket: fit.jet)
        traffic.taxi.ride = fit.ride * TAXI_SCALE
        traffic.taxi.sidePipes = fit.jet ? TAXI_ROCKET_PIPE : fit.engine ? TAXI_SIDE_PIPES : nil
        traffic.taxi.noseReach = fit.bar ? TAXI_NOSE_BAR : TAXI_NOSE
    }
    var taxiFit: TaxiFit { taxiMesh?.parts.fit ?? TaxiFit() }

    func doorPatch() -> (positions: [Float], version: Int)? {
        guard let g = fx?.garage, !g.doorPositions.isEmpty else { return nil }
        return (g.doorPositions, g.doorVersion)
    }

    /// Builds the run flow over the fare loop: boot (main.js L1562-1590), or the web's reload into
    /// the run after a Snow Day mismatch (`skipTitle`).
    func makeFlow(skipTitle: Bool) {
        guard let fares else { return }
        var h = RunFlow.Hooks()
        h.comboBest = { [unowned self] in self.combo.state.best }
        h.tutorialStep = { [unowned self] in self.shell?.tutorialStep }
        h.taxiHurt = { [unowned self] in (self.traffic.taxi.hp ?? TAXI_HP) < TAXI_HP }
        h.taxiCrashed = { [unowned self] in self.traffic.taxi.crashed }
        // L6501: the iris closes on the taxi's wreck, or on the ending's spot; not under reduced motion.
        h.irisWanted = { [unowned self] in !Game.reducedMotion() && (self.crash?.irisWanted ?? false) }
        h.irisDone = { [unowned self] in self.crash?.iris.done() ?? true }
        h.irisActive = { [unowned self] in self.crash?.iris.active() ?? false }
        h.irisStart = { [unowned self] in self.nearMissIris(); self.crash?.irisStart() }
        h.modeChosen = { [unowned self] in self.fitSavedParts() }
        h.offDutyLabel = { [unowned self] in self.offDuty?.label() }
        h.offDutyClock = { [unowned self] in self.offDuty?.seconds() }
        h.irisTick = { [unowned self] in self.crash?.irisTick() }
        let stills = ["still", "steps", "pickup", "drive"].contains { UserDefaults.standard.object(forKey: $0) != nil }
        // The stills aids stand in for the web's shot mode, which is unranked: no Game Center score.
        h.unranked = { stills || dollarStore() }
        newMove = stills ? nil : NewMove(timers: timers, bubble: CoachBubble(onDismiss: {}), onClose: { [unowned self] in
            if let flow = self.flow { self.perform(flow.newMoveClosed()) }
        }, format: formatMult, tier: { max(0, min(4, Int($0.rounded(.down)) - 1)) })   // main.js `comboFlameTier`
        flow = RunFlow(store: Progress.pageStore, settings: GameSettings.shared, fares: fares, waves: waves, timers: timers,
                       gameCenter: Game.gameCenter,
                       moves: newMove == nil ? [] : MoveKeys.cards(makeClip: makeMoveClip), newMove: newMove, hooks: h, skipTitle: skipTitle)
        flow?.ownShiftScreen = ShiftDone.on
        flow?.ownShiftStart = ShiftStart.on
        flow?.paperLands = { [unowned self] in RunNews.on && self.waves.timed && self.fares?.state.shiftMissed != nil }
        // The web reloads into a Snow Day (or out of one); the app rebuilds the weather instead.
        if let w = weather, let f = flow, w.snowDay != f.snowDay, UserDefaults.standard.object(forKey: "snow") == nil {
            makeWeather(snowDay: f.snowDay)
        }
    }

    /// util/gamecenter.js's state: one for the app's life, as the web's is one per page, so a fresh
    /// flow (Play Again, a Snow Day rebuild) keeps the sign-in it already heard. The app attaches
    /// GameKit to it (Platform/GameCenter.swift); with nothing attached `submitArcadeRun` sends nothing.
    static let gameCenter = GameCenterLink()

    /// main.js `reducedMotion()`: `prefers-reduced-motion: reduce`, which a WKWebView answers from the
    /// system's Reduce Motion (Settings > Accessibility > Motion). Under it the iris never closes:
    /// the card comes straight up. `-reducedmotion 1` forces it on for a still.
    static func reducedMotion() -> Bool {
        if UserDefaults.standard.bool(forKey: "reducedmotion") { return true }
        #if canImport(UIKit)
        return UIAccessibility.isReduceMotionEnabled
        #else
        return false
        #endif
    }

    /// Stills aid: `-titleat <t>` runs the title's first `t` seconds (fixed steps, the slide's clock at
    /// t, the traffic running), and `-titleplay <p>` then presses Arcade (with no backstory) and runs
    /// the camera's ease from the slide down onto the depot door until it has covered `p` of the
    /// distance (0 to 1), or until the opening's approach hands over, whichever comes first. The web's
    /// twin is tools/titlestills.mjs, which counts frames the same way. Prints a `[title]` line.
    func titleAid() {
        let d = UserDefaults.standard
        guard let t = d.string(forKey: "titleat").flatMap(Double.init), let flow, flow.parked() else { return }
        for _ in 0..<Int((t * 60).rounded()) { frame(Game.step) }
        func say(_ what: String) {
            let s = camera.state
            print("[title] \(what) clock \(titleCam.title.clock) cam \(s.target.x), \(s.target.z) zoom \(s.zoom) phase \(opening?.phase() ?? "-") cars \(traffic.cars.count) first \(traffic.cars[0].x), \(traffic.cars[0].z)")
        }
        guard let p = d.string(forKey: "titleplay").flatMap(Double.init), let opening else { say("at"); return }
        perform(flow.titlePick("arcade"))
        if flow.telling { perform(flow.backstoryDone()) }
        let door = opening.doorAt()
        let dist = { hypot(self.camera.state.target.x - door.x, self.camera.state.target.z - door.z) }
        let d0 = dist()
        var n = 0
        repeat {
            frame(Game.step)
            n += 1
        } while d0 > 0 && 1 - dist() / d0 < p && opening.phase() == "approach" && n < 600
        say("play +\(n) progress \(d0 > 0 ? 1 - dist() / d0 : 1)")
    }

    /// Whether the app opens straight into a run, with no title: `-play [story|arcade]`, and the
    /// stills aids (`-still`, `-steps`, `-pickup`, `-drive`), which want a run under way. `-play`
    /// with a mode stores it as the title's pick would (`simtaxi.mode`).
    static func skipsTitle() -> Bool {
        let d = UserDefaults.standard
        // `-titleat` is a still of the title itself.
        if d.object(forKey: "titleat") != nil { return false }
        if let mode = d.string(forKey: "play"), mode == "story" || mode == "arcade" { Progress.pageStore?.setItem(RunFlow.MODE_KEY, mode) }
        return d.object(forKey: "play") != nil || d.string(forKey: "still") != nil || d.integer(forKey: "steps") > 0
            || d.bool(forKey: "pickup") || d.string(forKey: "drive") != nil
    }

    /// The game's part of each command (the taxi, the boost, the combo, the crash), then the UI's
    /// through `onFlow`. The story's and the crash's reset steps are theirs (`story.perform`,
    /// `crash.reset`); a step nothing here names is the UI's, or has nothing in the app to reset.
    func perform(_ commands: [RunFlow.Command]) {
        let taxi = traffic.taxi
        for c in commands {
            if case .reset = c { crash?.reels?.reset() }     // main.js L10075, before anything is put back
            story?.perform(c)                                // story: its reset steps
            switch c {
            case .startBackstory:                            // L8386 `startBackstory`: the camera to the garage
                titleCam.startBackstory(camera, hasOpening: opening != nil, reducedMotion: Game.reducedMotion())
            case .storyCamOff:                               // L8461 `onPlay`: the approach eases in from the story's shot
                titleCam.storyOff()
            case .end(let ending, let vacate):
                taxi.crashed = true
                taxi.v = 0
                boost.release()
                if vacate { traffic.setTaxiOccupied(false) }
                crash?.ended(ending)
            case .startReplay:
                crash?.startReplay()
            case .shiftStart:
                cueShiftStart()
            case .clearRoute:
                taxi.route = []; taxi.pendingTarget = nil
            case .releaseControls:
                setPedal(nil)
            case .dropTutorial:
                shell?.dropTutorial()
            case .reset(let step):
                crash?.reset(step)
                switch step {
                case .boostRelease: boost.release()
                case .releaseBrake, .releaseGas, .dropPedalGesture: setPedal(nil); stick = nil
                case .taxiReset:
                    taxi.crashed = false; taxi.boost = false; taxi.boostEasing = false; taxi.braking = false
                    taxi.stalled = false; taxi.hp = TAXI_HP; taxi.pendingTarget = nil; taxi.route = []
                    rideGuide = nil
                    routeLine.hide()
                case .taxiVacant: traffic.setTaxiOccupied(false, instant: true)   // L8868
                case .taxiHighlightOff: traffic.setTaxiHighlight(false); taxiFlash.off()
                case .comboReset: combo.reset(); parts?.reset(); fx?.airTrails?.reset()
                case .raceReset: paparazzi?.reset()          // main.js resetRun: right after `race.reset()`
                case .holdFareClocks: holdFareClocks()
                case .taxiRebaseline: shell?.rebaseline()
                case .runVarsZero: shell?.resetRun(); mapCamera.reset(); resetShiftDone(); resetShiftStart(); shiftStrips.reset(); failStripAt = nil; nearMiss = nil
                case .stageOpening: turnHoliday(); stageOpening()
                case .cutToDoor: opening?.cutToDoor()
                case .offAir: titleCam.backToTitle()         // L8941: `titleFramed = false; storyCam = null`
                case .titleReopen: titleCam.title.reopen()   // titlescreen.js `reopen`: the drift's clock from 0
                case .boostReset: boost.reset(); gasBoost.reset()
                case .weatherTurnReset: weather?.reset()   // the tick begins it again (main.js L9482)
                case .plowReset: snowScene?.reset()
                // main.js L8830-8833: the cars the run spawned (the extra cruisers, the guests' ambient
                // and trucks) off the map, then the page's roadworks zone back on a fresh cooldown.
                case .trimToStart: traffic.trimToStart()
                case .roadworkReset: roadwork?.reset(); rampTrucks?.reset()
                case .lotRunsAbandon: errands?.abandonLots()
                case .depotRunAbandon: errands?.abandonDepot()
                case .parcelsReset:
                    errands?.resetParcels()
                    offDuty?.reset()
                case .cargoChipOff: errands?.cargoOff()
                case .graveWallRestore: graveSmash?.restore(); hydrants?.restore(); fences?.restore()
                default: break
                }
            default: break
            }
            if case .haptic(let name) = c { onSound?(.haptic(name)) }
            onFlow?(c)
        }
    }

    #if os(tvOS)
    /// The TV's own framing: its 1080 points are past `LANDSCAPE_MAX_H`, so it drew twice the city a
    /// phone on its side does (0.48 there). The Camera row sets it; `-tvfit <0..1>` starts on another;
    /// smaller is closer.
    static var tvFit: Double = { let d = UserDefaults.standard.double(forKey: "tvfit"); return d > 0 ? d : GameSettings.shared.tvFit() }()
    /// What the camera frames now: it eases to `tvFit`, on the wall clock, since the row is picked
    /// from the pause menu where nothing steps.
    private var tvFitNow: Double { get { tvFitEased ?? Game.tvFit } set { tvFitEased = newValue } }

    private func stepTVFit(_ seconds: Double) {
        let gap = Game.tvFit - tvFitNow
        guard gap != 0 else { return }
        tvFitNow = abs(gap) < 1e-3 ? Game.tvFit : tvFitNow + gap * (1 - exp(-max(0, seconds) * 9))
        camera.apply(aspect)
    }
    #endif

    /// main.js `landscapeFit`: a phone held sideways frames the same slice of city as one held upright.
    func landscapeFit() -> Double {
        #if os(tvOS)
        return tvFitNow
        #else
        return viewSize.x > viewSize.y && viewSize.y < LANDSCAPE_MAX_H ? viewSize.y / (2 * PLAY_ZOOM * PHONE_PX_PER_UNIT) : 1
        #endif
    }

    /// Real time in, whole sim steps out; a long hitch is not caught up on.
    func advance(_ seconds: Double) {
        #if os(tvOS)
        stepTVFit(seconds)
        #endif
        if shopOpen {
            if let room = garageRoom, room.isOpen { room.frame(seconds); pose() }
            return
        }
        repaintRidePath()
        if paused { pose(); return }
        if thieves != nil {
            pending = min(pending + max(0, seconds), 0.1)
            while pending >= Game.step - 1e-9, let round = thieves {
                timers.advance(by: Game.step * 1000)
                round.step(Game.step)
                pending -= Game.step
            }
            pose()
            return
        }
        pending = min(pending + max(0, seconds), 0.25)
        while pending >= Game.step - 1e-9 && !shopOpen {
            frame(Game.step)
            pending -= Game.step
        }
        pose()
    }

    /// main.js `frame()`'s head (L9238-9297), one fixed step of wall time: the flow's timers and its
    /// cue, then the crash replay (which holds the frame outright: nothing steps under it), then the
    /// slow motion, which hands `tick` fewer sim seconds than the wall step.
    func frame(_ wallDt: Double) {
        // The web's timers run on the wall clock (`performance.now()`): these on the steps of it.
        timers.advance(by: wallDt * 1000)
        shiftDone.step(wallDt * 1000)
        shiftStart.step(wallDt * 1000)
        // A wreck on the way down to black is the run's end, and that has its own screen.
        if (traffic.taxi.crashed && crash?.extraLife.waiting != true) || fares?.state.gameOver ?? false {
            shiftDone.reset()
            shiftStart.reset()
            if !shiftStrips.isUp(.failed) { shiftStrips.reset() }
        }
        stepStrips(wallDt * 1000)
        followControlsHidden()
        if story?.frozen(wallDt) == true {                   // story: the robber's line, the bank job's cut, the racer's question (L9185-9214)
            onSound?(.still)
            return
        }
        if story?.doorSlamDue() == true { onSound?(.robberDoorSlam) }   // story: L9220
        // L9224: the New Move card holds the world still; the clip ticks on the card's own clock.
        if newMove?.isOpen() == true { onCardFrame?(wallDt); return }
        if let flow { perform(flow.frame()) }                // L9245, before the tick
        if let crash, crash.replayFrame(wallDt) { return }
        // The highlight reel in the run-end card (main.js L10648): the replay's freeze again.
        if crash?.reels?.frame(wallDt) == true { onCardFrame?(wallDt); return }
        // A finished or starting shift, once it is black: nothing steps. The radio plays on; the engine does not.
        let slow = shiftDone.scale() * shiftStart.scale() * shiftStrips.scale()
        if slow == 0 && shiftStrips.isUp(.event) {
            // An event's bad news: the same freeze, with nothing wiped.
            onSound?(.still)
            return
        }
        if slow == 0 {
            // Last shift's paint, and at the start of the next what the break laid.
            parts?.trail.wipe()
            // And a crew has been round the hydrants.
            hydrants?.restore()
            if shiftStart.scale() == 0 || shiftStrips.isUp(.next) { story?.callOffPolice() }
            onSound?(.still)
            return
        }
        updateShop()
        beginFirstShift()
        updateShiftStart()
        wallStep = wallDt
        let near = nearMiss.map { nearMissScale(timers.now - $0.since) } ?? 1
        let dt = (crash?.dilate(wallDt) ?? wallDt) * slow * near
        updateNearMiss(dt)
        tick(dt)
    }

    /// A tap while the crash replay plays skips it (main.js `skipReplay`). Answers whether it took it.
    func skipReplay() -> Bool { crash?.skipReplay() ?? false }
    /// The iris was tapped (iris.js `onSkip`): straight to its end.
    func skipIris() { crash?.iris.tap() }
    /// `body.replaying`.
    var replaying: Bool { crash?.replaying ?? false }

    /// main.js `tickRiverWater` and `edgeFogTime`: the water's and the fog bank's clocks.
    private(set) var waterTime = 0.0
    private(set) var edgeFogTime = 0.0

    /// Night, off the sun's own power (main.js `1 - smoothstep(sun.intensity, 0.3, 2.6)`): this
    /// frame's, and the one before the weather stepped (what the helicopter's searchlight reads).
    private(set) var darkNow = 0.0
    private(set) var darkBefore = 0.0

    /// One step of the world at `dt` sim seconds (main.js `frame()` from L9297 on). `frame(_:)` is the
    /// way in: it runs the flow and the replay first.
    func tick(_ dt: Double) {
        let taxi = traffic.taxi
        // main.js L9408-9409: `rain.update(dt, camera)`, `applyWeather(dt)`, on last frame's camera.
        // Night, for the searchlight, the steam and the mist: off the sun's own power (L9405).
        var dark = 0.0
        // The helicopter reads it before the weather steps (main.js L9407, ahead of `applyWeather`
        // at L9409): last frame's sun.
        darkBefore = darkNow
        if let w = weather {
            let look = w.update(dt, camera: weatherCamera(), taxi: XZ(x: taxi.x, z: taxi.z), viewH: viewSize.y)
            dark = 1 - wSmoothstep(look.sunIntensity, 0.3, 2.6)
        }
        darkNow = dark
        fx?.updateEarly(dt, taxi: taxi, taxiWorld: compose(traffic.taxiPose.position, traffic.taxiPose.quaternion, SIMD3(repeating: TAXI_SCALE)),
                        free: freeDrive?.active() ?? false, dark: dark)
        crash?.updateEarly(dt)                               // L9394-9403
        watch.update(dt, taxi, airborneHeight(taxi))         // main.js L9684
        hoopers?.update(dt)
        boombox?.update(dt)
        skaters?.update(dt)
        // A sphere against the frame, as the web tests each against the camera's frustum.
        let up = camera.viewZoom(), across = up * viewSize.x / max(1, viewSize.y)
        neighbors?.update(dt) { [camera] at, r in
            let p = camera.project(at)
            return abs(p.x) < 1 + r / across && abs(p.y) < 1 + r / up
        }
        pigeons?.update(dt) { [camera] at, r in
            let p = camera.project(at)
            return abs(p.x) < 1 + r / across && abs(p.y) < 1 + r / up
        }
        snowScene?.updatePeople(dt)                            // the rink (L9422 on a Snow Day)
        ltrain?.update(dt)                                   // main.js L9426
        ltrain?.setFadePoints(ltrainFadePoints())            // L9431 (GameShaders.swift)
        if let l = ltrain {                                  // L9433: in the rain, and after dark, where the train is
            let at = l.plan.world(l.state.x)
            l.setBeams(max(runningLightsAt(at.x, at.z), dark))
        }
        taxi.swipeOffset = 0; taxi.swipeSlope = 0
        streetProps?.update(dt, StreetPropsTaxi(x: taxi.x, z: taxi.z, yaw: taxi.yaw, v: taxi.v, free: true,
                                                crashed: taxi.crashed, staged: taxi.staged, passOffset: taxi.passOffset))  // L9515
        smashAid(dt)                                         // `-smash <s>` (Game/SmashWire.swift)
        taxiAtAidStep()                                      // `-taxiat "@x,z,yaw[,v]"` (Game/SmashWire.swift)
        graveSmashAid(dt)                                    // `-gravesmash <s>` (Game/GraveSmash.swift)
        // main.js L9306-9535: the pedals, then the taxi's flags, then the wheel.
        boost.update(dt)
        boost.state.fuel = BOOST_DURATION     // Joystick mode's tank is bottomless
        // main.js `tickGasBoost`: its clock stands while something else has the wheel.
        if !taxi.staged { gasBoost.update(dt) }
        let gear = gasBoost.gear(parts?.owned.gear() ?? Gear())
        taxi.motor = gear.top * gear.loco
        taxi.gasBoost = gasBoost.active()
        boost.setTrickle(false)
        taxi.boost = boost.isEngaged() && !taxi.staged
        taxi.boostEasing = boost.isCoolingDown()
        taxi.braking = brakeHeld || (errands?.depotHoldsTaxi() ?? false)   // L9370: the depot run's hold too
        for flock in flocks { flock.update(dt, taxi) }       // L9414, before the traffic
        if !(weather?.holiday ?? false) { ducks?.update(dt) }     // the ice has none
        // main.js L9477-9482: the squall's crossings, and an Arcade run's weather clock, start with
        // the pedals; after Play again (which stops them) once the taxi is out of the garage.
        if let w = weather, pedalsDue, !(flow?.parked() ?? false) {
            let arcade = flow?.runMode == "arcade"
            if !weatherBegun {
                weatherBegun = true
                w.begin(arcade: arcade)
                // `-weatherat <s>` (`?weatherat=`): the Arcade weather clock started that far in.
                let at = UserDefaults.standard.double(forKey: "weatherat")
                if at > 0 { w.weatherTurn?.seek(at) }
            } else if let turn = w.weatherTurn, !turn.state.running {
                w.squall?.begin()
                w.beginWeatherTurn(arcade: arcade)
            }
        }
        // main.js L9461 `applyWorldPressure()`: the car count and the patrol's cooldown off the curve.
        var shiftCars: Int? = nil
        if !ShiftPlan.classic, let flow, flow.wavesOn(), flow.waves.timed {
            let n = flow.waves.state.wave
            shiftCars = ShiftPlan.cars(total: Int(Difficulty.TUNING.carsStart), cops: patrolsFor(n),
                                       robos: shiftRobos(n).count + (paparazzi?.room() ?? 0))
        }
        applyCarRamp(traffic, delivered: fares?.state.delivered ?? 0, shiftCars: shiftCars)
        story?.applyPressure()
        // Before the traffic: the vignette *is* the taxi's physics while it runs (main.js L9457).
        opening?.update(dt)
        errands?.beforeTraffic(dt)                           // L9493-9504: freeStops, the lots, the trips
        if !debugPickup { freeDrive?.update(dt) }   // -pickup drives the taxi itself until the rider boards
        crash?.forceCrash(dt)                                // -crash
        taxi.stickNudge = 0
        story?.beforeTraffic(dt)                             // story: the bust's shove, the race's brake, the helicopter
        traffic.update(dt)
        parts?.afterTraffic(dt)                              // main.js `glove.update`, ahead of the collisions
        story?.spook?.update(dt)                             // ...and so is a scared cop the taxi has just caught
        crash?.afterTraffic(dt)                              // L9639-9644: the collisions, the damage
        shell?.afterTraffic()                                // L9575: a drift's kick lands on the combo meter
        errands?.afterTraffic()                              // L9597: a detour re-planned by its owner
        taxiDoor.update(dt, fares?.state.fares.first { $0.boarding != nil })   // L9645
        story?.afterTraffic(dt)                              // story: the patrols, the getaway's pin, the cruisers (L9654-9671)
        carGhosts.update(dt, traffic)                        // L9683: last of the three, off this frame's matrices
        boats?.update(dt)                                    // L9693
        drawbridge?.update(dt, traffic.cars)                 // L9695
        snapArmsOnCue(dt)
        let titleHolds = flow?.parked() ?? false
        titleWords?.hold(titleHolds)
        titleWords?.update(dt)
        // Not under the title's words: a trench has no business opening through a letter (main.js).
        if titleWords == nil || !titleHolds {
            roadwork?.update(dt, taxi, traffic.cars, fares?.occupiedSpots().map { (i: $0.i, j: $0.j) } ?? [])   // L9699-9708
        }
        flatbed?.update(dt, taxi, traffic.cars)
        boxSpill?.update(dt, traffic.cars)
        rampTrucks?.update(dt, taxi)
        if let gs = graveSmash {                             // main.js `knockGraveMarkers`, `wallRubble.update`
            gs.knock(game: self)
            gs.update(dt) { [unowned self] x, z in self.freeDrive?.collider.onRoad(x, z) ?? false }
        }
        let body = HydrantTaxi(x: taxi.x, z: taxi.z, yaw: taxi.yaw, v: taxi.v, air: airborneHeight(taxi),
                               crashed: taxi.crashed, staged: taxi.staged)
        fences?.update(dt, freeDrive?.active() ?? false ? body : nil) { [unowned self] x, z in
            self.freeDrive?.collider.onRoad(x, z) ?? false ? ROAD_Y : KERB_H + 0.01
        }
        hydrants?.update(dt, body,
                         1 - wSmoothstep(weather?.look.sunIntensity ?? 2.6, 0.3, 2.6))
        fire?.update(dt)
        ambulance?.update(dt)
        garbage?.update(dt)
        snowScene?.updatePlow(dt)                              // L9716
        robotaxis?.update(dt)                                // main.js L10427: its skins are posed by the traffic step
        offDuty?.update(dt)                                  // the breaks' events (main.js L10867), before the race they may offer
        story?.afterStreet(dt)                               // story: the race (L9715)
        let star = fares.flatMap { $0.state.gameOver ? nil : $0.state.fares.first { $0.special == .celeb && $0.stage == "waiting" } }
        paparazzi?.update(dt, fares.flatMap { $0.state.gameOver ? nil : $0.carrying() }, star, star.map(kerbFor))
        if debugPickup { debugDriveToRider(dt) }
        onTick?(dt)
        shell?.update(dt)                                    // L9728, L9895-9925: the tutorial, the depot's line, the order talk
        updateFares(dt)                                      // L9941-10060
        parts?.afterFares(dt)                                // the magnet, the seat, the goose, the ball
        crash?.updateLate(dt)                                // L9896
        updateRouteBand(dt)                                  // L10245-10257
        story?.lateFx(dt)                                    // story: cop lights, cash trail, glows (L10286-10348)
        fx?.updateLate(dt, taxi: taxi, boosting: boost.isActive(), clock: crash?.simClock ?? waterTime)
        parts?.updateJet(dt, boosting: boost.isActive())
        parts?.layPaint(dt)                                  // the paint exhaust
        parts?.updateSlides(dt)
        story?.streetFx(dt)                                  // L10284-10288: the racer's plume, the cops' and the race's rubber
        waterTime += dt
        edgeFogTime += dt
        updateCamera(dt)
        // L10230, held fare loop or not: after the camera (L9760), whose rides home fire it on the
        // frame they land, as the web's does.
        taxiFlash.update(dt)
        story?.afterCamera(dt)                               // story: the bank job on game time (L9851)
        crash?.record()                                      // L10353, last
        crash?.reels?.tick()                                 // main.js L11820
    }

    // MARK: Fare Thieves (Game/ThievesMode.swift)

    /// Two to four cabs on this city, from the title menu; nil in a solo game and on the title.
    private(set) var thieves: ThievesMode?
    /// What the free-driven taxi may not drive through, kept for the other cabs' own driving.
    private var streets: GameData?
    private var skateGround: (Double, Double) -> Double? = { _, _ in nil }

    /// Off the title and into Fare Thieves' lobby. The run is left parked behind it, so nothing of the
    /// solo game (the fares, the weather clock, the shifts) moves until `leaveThieves` puts it back.
    @discardableResult
    func enterThieves(solo: Bool = false) -> Bool {
        guard thieves == nil, let kit, let streets, flow?.parked() ?? false else { return false }
        var city = ThievesCity(streets)
        city.groundAt = skateGround
        city.drawbridge = { [unowned self] in self.drawbridge }
        traffic.trimToStart()
        roadwork?.reset()
        parts?.reset()
        setTaxiFit(TaxiFit())
        let taxi = traffic.taxi
        taxi.staged = false; taxi.crashed = false; taxi.route = []; taxi.pendingTarget = nil; taxi.hp = TAXI_HP
        traffic.setTaxiOccupied(false, instant: true)
        taxiFlash.off()
        taxiMesh?.setGhostOutlines(true)
        routeLine.hide()
        boats?.mayAsk = false
        drawbridge?.release()
        carGhosts.off = true
        fx?.airTrails?.reset()
        pending = 0
        guard let mode = ThievesMode(game: self, kit: kit, city: city, solo: solo) else { leaveThieves(); return false }
        thieves = mode
        camera.apply(aspect)
        return true
    }

    /// Back to the title: the other cabs off the road, and the run's own reset for everything else.
    func leaveThieves() {
        thieves?.leave()
        thieves = nil
        watch.others = []
        boats?.mayAsk = true
        carGhosts.off = false
        paused = false
        pending = 0
        if let flow { perform(flow.resetRun(toTitle: true)) }
        camera.apply(aspect)
    }

    /// The city round the cabs, one step: the same calls as `tick`, less everything that belongs to a
    /// solo run. `drive` moves the cabs and the traffic.
    func thievesTick(_ dt: Double, cabs: () -> [ThievesCab], drive: () -> Void) {
        let taxi = traffic.taxi
        var dark = 0.0
        darkBefore = darkNow
        if let w = weather {
            let look = w.update(dt, camera: weatherCamera(), taxi: XZ(x: camera.state.target.x, z: camera.state.target.z), viewH: viewSize.y)
            dark = 1 - wSmoothstep(look.sunIntensity, 0.3, 2.6)
        }
        darkNow = dark
        fx?.updateEarly(dt, taxi: taxi, taxiWorld: compose(traffic.taxiPose.position, traffic.taxiPose.quaternion, SIMD3(repeating: TAXI_SCALE)),
                        free: true, dark: dark)
        watch.update(dt, taxi, airborneHeight(taxi))
        let rest = cabs().dropFirst()
        while watch.others.count < rest.count { watch.others.append(TaxiWatch()) }
        if watch.others.count > rest.count { watch.others.removeLast(watch.others.count - rest.count) }
        for (w, cab) in zip(watch.others, rest) { w.update(dt, cab.car, airborneHeight(cab.car)) }
        hoopers?.update(dt)
        boombox?.update(dt)
        skaters?.update(dt)
        let up = camera.viewZoom(), across = up * aspect
        neighbors?.update(dt) { [camera] at, r in
            let p = camera.project(at)
            return abs(p.x) < 1 + r / across && abs(p.y) < 1 + r / up
        }
        snowScene?.updatePeople(dt)
        ltrain?.update(dt)
        ltrain?.setFadePoints(cabs().map { (x: $0.car.x, z: $0.car.z, strength: nil) })
        if let l = ltrain {
            let at = l.plan.world(l.state.x)
            l.setBeams(max(runningLightsAt(at.x, at.z), dark))
        }
        taxi.swipeOffset = 0; taxi.swipeSlope = 0
        for (k, cab) in cabs().enumerated() {
            let c = cab.car
            let box = StreetPropsTaxi(x: c.x, z: c.z, yaw: c.yaw, v: c.v, free: true, crashed: false, staged: false, passOffset: c.passOffset)
            if k == 0 { streetProps?.update(dt, box) } else { streetProps?.alsoHit(box) }
            let bumper = HydrantTaxi(x: c.x, z: c.z, yaw: c.yaw, v: c.v, air: airborneHeight(c))
            if k == 0 { hydrants?.update(dt, bumper, dark) } else { hydrants?.alsoHit(bumper) }
        }
        for flock in flocks { flock.update(dt, taxi) }
        if !(weather?.holiday ?? false) { ducks?.update(dt) }
        drive()
        crash?.followTaxi()
        carGhosts.update(dt, traffic)
        boats?.update(dt)
        drawbridge?.update(dt, traffic.cars)
        flatbed?.update(dt, taxi, traffic.cars)
        boxSpill?.update(dt, traffic.cars)
        garbage?.update(dt)
        snowScene?.updatePlow(dt)
        onTick?(dt)
        fx?.updateLate(dt, taxi: taxi, boosting: taxi.boost, clock: waterTime)
        waterTime += dt
        edgeFogTime += dt
    }

    /// main.js L9941-10060, the part of each event that is the game's rather than the sound's
    /// (slice 6); the flow answers the events that end or shape the run, and `updateHud` (L10292)
    /// follows, which puts the day card up and, once an ending has played, the run-end card.
    /// The fare loop holds while the title is up or a cut is black (`fareLoopHeld`, L8580).
    private func updateFares(_ dt: Double) {
        guard let fares, let flow else { return }
        let taxi = traffic.taxi
        if flow.fareLoopHeld(openingRunning: openingBusy, wipeCovering: wipeCovering()) { return }
        story?.beforeFares(dt)                               // story: the robbery, before the board (L9889)
        for e in fares.update(dt, taxi) {
            if story?.fareEvent(e) == true { continue }      // story: `swapped`
            switch e.type {
            case "pickup":
                // Picking up a rider the taxi bumped out of a robo-taxi (`spilled`) is Snatched!.
                if flow.riderRace(), e.fare?.spilled == true { shell?.landCombo("snatch") }
                taxi.route = []; taxi.pendingTarget = nil
                traffic.setTaxiOccupied(true)
                errands?.fareBoarded()                       // L9975: a trip to a lot, laid again from here
                // Special riders say what they want on the way in (Game/SpecialRiders.swift).
                if let fare = e.fare, fare.special != nil {
                    if fare.party > 1 { onFlow?(.popLabel("Party of \(fare.party)!")) }
                    if let move = fare.thrill { onFlow?(.popLabel(move.ask)) }
                    if fare.special == .celeb { onFlow?(.popLabel("Lose the paparazzi!")) }
                    // `dispatchToDropoff`: directed, so the band wears their hue. Not while a thrill
                    // seeker still keeps the drop-off to themselves.
                    if !fare.veiled { fares.markDirected(fare) }
                }
            case "thrill-landed", "thrill-gave-up":
                // They named the drop-off: landed, they tip; out of patience, they don't.
                if e.type == "thrill-landed" {
                    onSound?(.haptic("perfect"))
                    onFlow?(.popLabel("Woo! Tip +$\(Int(e.fare?.tip ?? 0))"))
                } else { onFlow?(.popLabel("Boring. Just drive.")) }
                fares.markDirected(e.fare)
            case "thrill-step":
                // One smashed, more to go. After the smash's own combo word, off the same queue.
                onSound?(.haptic("knock"))
                if let fare = e.fare, let move = fare.thrill { onFlow?(.popLabel("\(move.need - fare.thrillDone) to go!")) }
            case "delivered":
                if let fare = e.fare { crash?.reels?.dropped(fare) }
                if !rideFlag.get() { rideFlag.set() }
                // The bank rider who was only a rider is the break's event too.
                if e.fare?.offDuty == true { offDuty?.callBreak(OffDuty.EVENT_BEAT) }
                taxi.route = []; taxi.pendingTarget = nil
                traffic.setTaxiOccupied(false)
            case "checkpoint":
                taxi.route = []; taxi.pendingTarget = nil
            case "stolen":                                    // the taxi was on its way to them: nobody to collect
                if e.fare?.directed == true { taxi.route = []; taxi.pendingTarget = nil }
            case "wave":
                // The rider still aboard went with the shift, so the taxi is free. A trip to a lot or the
                // garage keeps its own route.
                if let lost = e.fare {
                    if let to = taxi.pendingTarget, to.i == lost.target.i, to.j == lost.target.j { taxi.route = []; taxi.pendingTarget = nil }
                    traffic.setTaxiOccupied(false)
                }
                showShiftDone()
            case "failed":
                traffic.setTaxiOccupied(false)
            default: break
            }
            shell?.fareEvent(e)                              // L10089-10107: a walkout breaks the combo
            onFareEvent?(e)
            let rolling = taxi.v                             // the ending stops the taxi
            if let fe = Game.flowEvent(e) { perform(flow.fareEvent(fe)) }
            if e.type == "shift-over", let near = fares.state.nearMiss { beginNearMiss(near, v: rolling) }
            if e.type == "shift-over", fares.state.shiftMissed != nil { holdForStrip() }
            print("[fares] t=\(Int(fares.state.elapsed * 60)) \(e.type) slot \(e.fare?.slot.index ?? -1) $\(Int(fares.state.money)) delivered \(fares.state.delivered) strikes \(fares.state.strikes)")
        }
        errands?.afterFares(dt)                              // L10148: the courier
        perform(flow.updateHud(openingDone: opening == nil || opening!.phase() == "done"))
    }

    /// The events the flow answers, as it takes them (main.js L9979-10094).
    private static func flowEvent(_ e: FareEvent) -> RunFlow.FareEvent? {
        switch e.type {
        case "wave": return e.wave.map { .wave(next: $0) }
        case "delivered": return .delivered(mults: e.fare?.runs?.map(\.mult) ?? [])
        case "failed": return .failed
        case "missed": return .missed
        case "shift-buzzer": return .shiftBuzzer(carrying: e.fare != nil)
        case "shift-over": return .shiftOver
        default: return nil
        }
    }

    /// A tap at a point of the frame (-1...1, y up): main.js's pick handler (L4945-5014), the fares'
    /// branches. In Joystick mode `routeTo` answers true without routing (L4623), so a tap on a rider
    /// directs them (the select pop, the band's colour) and the driving stays the player's; a tap on
    /// a waiting rider with someone aboard turns them down. Answers whether the tap hit a fare.
    ///
    /// The errands' pickables are in the same pick (L4912): a package's pin is a stand-in quad like
    /// a rider's; the depot, the burger joint and the gas station are drawn, hide a pin behind them, and
    /// do nothing with a tap of their own (`Errands.tapped`).
    func tap(_ ndc: SIMD2<Double>) -> Bool {
        guard let fares, !fares.state.gameOver, !(flow?.parked() ?? false) else { return false }
        if story?.tap(ndc) == true { return true }   // story: the racer (L4922-4925, L4962)
        let r = camera.ray(ndc)
        if let offDuty, offDuty.lunchHit(r.point, r.look), offDuty.startLunch() { onSound?(.haptic("pick")); return true }
        var hit = pickFare(fares, at: r.point, viewDir: r.look)
        let errandHits = errands?.hits(at: r.point, look: r.look) ?? []
        var parcel = errandHits.first { !$0.drawn }
        let building = errandHits.first { $0.drawn }
        let taxiDepth = taxiHitDepth(r.point, r.look)
        // The nearest stand-in (a rider's quad or a package's), and the nearest drawn thing.
        if let p = parcel, let h = hit { if p.depth < h.depth { hit = nil } else { parcel = nil } }
        let standDepth = hit?.depth ?? parcel?.depth
        let drawnTaxi = taxiDepth != nil && (building == nil || taxiDepth! < building!.depth)
        let drawnDepth = drawnTaxi ? taxiDepth : building?.depth
        var pickBuilding = false
        if let d = drawnDepth, standDepth == nil || d < standDepth! {
            pickBuilding = !drawnTaxi
        } else if standDepth == nil {
            return false
        }
        // The joint, while the lunch rush is offered there: the one building a tap sends the taxi to.
        if pickBuilding {
            if building?.kind == "burger", offDuty?.startLunch() ?? false { onSound?(.haptic("pick")) }
            return true
        }
        // **A tap on the taxi honks it** (L4940-4954), and the car flashes the way a tapped rider
        // does: the picker takes the nearest hit, so the taxi wins only over a pin behind it. Not
        // while the opening runs: a tap there is the skip.
        if drawnTaxi, let d = taxiDepth, standDepth == nil || d < standDepth! {
            if !openingBusy { onSound?(.horn); taxiFlash.flash() }
            return true
        }
        if let p = parcel { errands?.tapped(p); return true }  // L4977: `divertToParcel`
        guard let hit else { return false }
        let fare = hit.fare
        if fare.stage == "waiting" && fares.carrying() != nil {
            print("[fares] tap: turned down slot \(fare.slot.index)")
            _ = fares.refuse(fare)
            return true
        }
        print("[fares] tap: \(hit.kind) slot \(fare.slot.index) directed")
        // Joystick mode's `routeTo` answers true, so the buzz always goes (L5011).
        onSound?(.haptic("pick"))
        _ = fares.markDirected(fare)
        if fare.stage == "waiting" { mapCamera.rideHomeAfterPick() }   // L5014: an arrow's look-out rides home
        return true
    }

    /// The picker's ray against the taxi (`traffic.taxiGroup`, L4914), as the box the drawn body
    /// fills: `TAXI_SCALE` times the sim's car, roof included. The depth is the hit's along the
    /// view (`dir`, the camera's), as `pickFare`'s is. APPROX: the web casts against the mesh's own
    /// triangles; a box is a little kinder at the corners, by less than the gap to any pin beside it.
    private func taxiHitDepth(_ o: SIMD3<Double>, _ dir: SIMD3<Double>) -> Double? {
        let taxi = traffic.taxi
        let c = cos(taxi.yaw), s = sin(taxi.yaw)
        // Into the car's frame: forward is (cos yaw, -sin yaw) on the ground (main.js's convention).
        func local(_ v: SIMD3<Double>) -> SIMD3<Double> { SIMD3(v.x * c - v.z * s, v.y, v.x * s + v.z * c) }
        let base = deckHeightAt(taxi.x, taxi.z).y
        let lo = local(o - SIMD3(taxi.x, base, taxi.z)), ld = local(dir)
        let half = SIMD3(TAXI_TAILPIPE_BACK, 0, CAR_W / 2 * TAXI_SCALE)
        let top = 1.6 * TAXI_SCALE
        var t0 = -Double.infinity, t1 = Double.infinity
        for (p, d, a, b) in [(lo.x, ld.x, -half.x, half.x), (lo.y, ld.y, 0.0, top), (lo.z, ld.z, -half.z, half.z)] {
            if abs(d) < 1e-12 { if p < a || p > b { return nil }; continue }
            let ta = (a - p) / d, tb = (b - p) / d
            t0 = max(t0, min(ta, tb)); t1 = min(t1, max(ta, tb))
        }
        guard t0 <= t1 && t1 >= 0 else { return nil }
        let at = o + dir * max(t0, 0)
        return at.x * dir.x + at.y * dir.y + at.z * dir.z
    }

    /// `-pickup 1`, a test aid with no web equivalent: until a rider is aboard, the taxi hops
    /// junction to junction toward the first waiting one, the way tools/faretrace's scripted driver
    /// does, so a still can show a ride under way. Off once the rider boards.
    var debugPickup = UserDefaults.standard.bool(forKey: "pickup")
    /// `-armsnap <s>`: the drawbridge's two gate arms come apart beside the taxi every `s` seconds, for
    /// the pools they fill without a drive to the bridge (docs/native.md, "The picture froze and the
    /// game went on").
    private let armSnapEvery = UserDefaults.standard.double(forKey: "armsnap")
    private var armSnapIn = 0.0
    private func snapArmsOnCue(_ dt: Double) {
        guard armSnapEvery > 0, let bridge = drawbridge else { return }
        armSnapIn -= dt
        guard armSnapIn <= 0 else { return }
        armSnapIn = armSnapEvery
        let t = traffic.taxi
        for k in 0..<2 {
            bridge.debris.snap(k, post: V3(t.x - 4, 1, t.z + Double(k) * 3), angle: 0, len: 8, hit: ArmHit(dir: 1, v: 12, x: t.x))
        }
        print("[arm] snapped beside the taxi")
    }
    private var debugHop = 0.0
    private func debugDriveToRider(_ dt: Double) {
        guard let fares, fares.carrying() == nil, let job = fares.waitingAll().first else {
            if fares?.carrying() != nil { debugPickup = false }
            return
        }
        let taxi = traffic.taxi
        let hop = 0.5
        debugHop += dt
        var d = taxi.d, at = (i: taxi.i, j: taxi.j)
        if debugHop >= hop {
            debugHop -= hop
            let way = findRoute(planOrigin(taxi), (job.target.i, job.target.j))
            if let way, !way.isEmpty, let next = nextIntersection(way[0], taxi.i, taxi.j) { d = way[0]; at = next }
        }
        let back = max(1, 14 - 13 * (debugHop / hop))
        placeCar(taxi, d, at.i, at.j, back)
        let e = entryPoint(d, at.i, at.j)
        taxi.x = e.x - (isXAxis(d) ? dirSign(d) * back : 0)
        taxi.z = e.z - (isXAxis(d) ? 0 : dirSign(d) * back)
        taxi.yaw = dirYaw(d)
        taxi.v = 13 / hop
    }

    /// main.js L10245-10257, Joystick mode's branch: the band runs from the taxi to the drop-off
    /// while a rider is aboard. The tapped-route branch above it waits on taps (`selected`).
    private func updateRouteBand(_ dt: Double) {
        guard let fares else { routeLine.hide(); return }
        let taxi = traffic.taxi
        let live = !fares.state.gameOver && taxi.pendingTarget == nil   // steerLive (L2514), the parts that exist
        if live, let guide = steerGuide(dt), let path = guide.path {
            drawRidePath(fares, guide, path, dt)
        } else {
            routeLine.hide()
        }
        // L10266-10269: the racer's line while it races, not in the finale.
        if let race = story?.race, race.state.phase == "racing", let rival = race.state.car, !fares.state.gameOver {
            rivalLine.update(pendingTarget: rival.pendingTarget.map { Spot(i: $0.i, j: $0.j) }, path: routePath(rival, rival.route), dt)
        } else {
            rivalLine.hide()
        }
    }

    /// main.js `drawRidePath`: the painted line, or the band with its arrowheads.
    private func drawRidePath(_ fares: FareSystem, _ guide: RideGuide, _ path: RoutePath, _ dt: Double) {
        drawnPath = DropPath.look
        // paintRouteBand (L4545): the directed job's urgency colour, or the taxi's yellow.
        // Santa's trip is a candy cane, its stripes multiplied into a white band.
        let candy = CANDY_BAND && (fares.job()?.santa ?? false)
        routeLine.setPaint(DropPath.paint)
        routeLine.setCandy(candy)
        if candy { routeLine.setColor("#FFFFFF") }
        // The paper is always yellow; the disc it runs to still wears the rider's own colour.
        else if drawnPath == "paper" { routeLine.setColor(PAPER_ROUTE) }
        // The line is always the rider's aboard. `directed` marks only the special ones here (the pickup event), so
        // by it alone an ordinary rider's line came out the fallback yellow over a green disc; the old band keeps that.
        else if let job = fares.directed() ?? (drawnPath == "band" ? nil : guide.rider) { routeLine.setColor(fares.colorOf(job)) }
        else { routeLine.setColor("#FFE873") }
        routeLine.setChevrons(true)                       // ROUTE_CHEVRONS
        // Off the lane at the end and up to the disc's rim, which stands on the pavement corner.
        // The race's ring is the junction itself.
        let (i, j) = (guide.target.i, guide.target.j)
        let corner = guide.rider == nil ? XZ(x: nodeX(i, j), z: nodeZ(i, j)) : cornerFor(i, j)
        routeLine.update(pendingTarget: guide.target, owner: guide.rider, path: path, dt, to: (corner, RING_R))
    }

    /// The Drop-off path row, live: the ride on screen changes at once, under the pause screen too.
    private func repaintRidePath() {
        if drawnPath == DropPath.look { return }
        drawnPath = DropPath.look
        guard let fares else { return }
        fares.repaintDropoffs()
        if routeLine.visible, let guide = rideGuide, let path = guide.path { drawRidePath(fares, guide, path, 0) }
    }

    /// main.js L3126-3184: the robo-taxis, built for the biggest shift. Arcade's shifts bring them
    /// (`shiftRobos`); Story and the demo keep them off the road. `-robotaxi soon` is `?robotaxi=soon`.
    private func makeRoboTaxis(kit: Kit?, fares: FareSystem) {
        let run = Int(runSeed)
        let sparkRng = Rng(run + 762)
        let soon = UserDefaults.standard.string(forKey: "robotaxi") == "soon"
        let fleet = { [unowned self] () -> ShiftFleet? in
            guard let flow = self.flow, flow.wavesOn() else { return nil }
            return shiftRobos(flow.waves.state.wave)
        }
        var o = RoboTaxis.Options()
        o.blocked = { [unowned self] in self.traffic.taxi.staged || (fleet() == nil && !soon) }
        o.soon = soon
        o.race = { [unowned self] in self.flow?.riderRace() ?? false }
        o.fleetSize = { [unowned self] in self.flow?.rideShare.fleet() ?? 0 }
        o.spawnGap = { [unowned self] in self.flow?.rideShare.spawnGap() ?? SHARE.gap.0 }
        o.shiftFleet = fleet
        // Off duty between shifts the board is the break's, not theirs.
        o.offDuty = { [unowned self, unowned fares] in
            fleet() != nil && (self.flow?.waves.breakLeft(fares.state.elapsed) ?? 0) > 0
        }
        o.onDelivered = { [unowned self] _ in if self.flow?.shareOn() == true { self.flow?.rideShare.roboDelivered() } }
        o.looks = FleetLook.shuffled(Rng(run + 763))
        // Down after a ram: out of the sign, up and over, and bouncing on the road. A fountain all the way
        // round on the hit, then a spit one way or another as it shorts, and some of the arc's own colour.
        func linear(_ hex: String) -> V3 { let c = hexLinear(hex); return V3(Double(c.x), Double(c.y), Double(c.z)) }
        let hot = linear(RoboK.DOWN_HEX), arc = linear(RoboK.ARC_HEX)
        o.onSpark = { [unowned self] car, robo, big in
            let yaw = sparkRng.next() * Double.pi * 2
            let y = ROAD_Y + robo.look.signY
            let x = car.x + cos(car.yaw) * robo.look.signX
            let z = car.z - sin(car.yaw) * robo.look.signX
            let jets = big ? 8 : 2
            for k in 0..<jets {
                let way = yaw + (big ? Double(k) / Double(jets) : sparkRng.next()) * Double.pi * 2
                self.fx?.sparks.burst(x, y, z, way, big ? 10 : 8, 0, reach: big ? 1.05 : 0.7, lift: big ? 2.6 : 2.1,
                                      floor: ROAD_Y + 0.05, tint: k % 2 == 1 ? hot : nil, fine: 0.62)
            }
            self.fx?.sparks.burst(x, y, z, yaw, big ? 14 : 4, 0, reach: 0.5, lift: 3, floor: ROAD_Y + 0.05, tint: arc, fine: 0.62)
        }
        let r = RoboTaxis(kit: kit, rng: Rng(run + 761), traffic: traffic, fares: fares, options: o)
        if kit != nil, r.missing > 0 { print("[native] robo-taxis: the kit lacks \(r.missing) of the rigs: re-bake it") }
        robotaxis = r
    }

    /// main.js `pointerColour`: the colour of a fare's off-screen mark.
    func pointerColour(_ f: Fare) -> String {
        fares?.colorOf(f) ?? UrgencyPalette.roboGlow
    }

    /// main.js `steerGuide` (L2542): the route to the drop-off, re-planned once the taxi has held a
    /// new origin for GUIDE_SETTLE, and trimmed to the taxi's place along it every frame.
    struct RideGuide {
        var target: Spot
        /// The fare riding: the web keys the guide on `riding.target`'s identity, one object per fare.
        var rider: Fare? = nil
        var key: String
        var pending: String? = nil
        var held = 0.0
        var path: RoutePath?
        var full: RoutePath? = nil
        var at = 0
    }
    private static let GUIDE_SETTLE = 0.35
    private func steerGuide(_ dt: Double) -> RideGuide? {
        // No drop-off to guide to: a thrill seeker keeping it to themselves, a robber still hot (`FareSystem.reveal`).
        // In the street race, the way to the flag and then home: the cab is empty, and nothing drives it there.
        let goal = story?.race?.goal().map { Spot(i: $0.i, j: $0.j) }
        let riding = goal == nil ? fares?.carrying() : nil
        if let riding, riding.veiled || riding.hot { rideGuide = nil; return nil }
        guard let target = goal ?? riding?.target else { rideGuide = nil; return nil }
        let taxi = traffic.taxi
        if rideGuide == nil || rideGuide!.rider !== riding || rideGuide!.target != target || rideGuide!.target.onto != target.onto {
            let origin = planOrigin(taxi)
            let route = findRoute(origin, (target.i, target.j))
            rideGuide = RideGuide(target: target, rider: riding, key: "\(origin.i),\(origin.j),\(origin.d)",
                                  path: route.map { routePath(taxi, $0, onward: false) })
        } else if freeDrive?.active() ?? false, !taxi.staged, var g = rideGuide {
            let origin = planOrigin(taxi)
            let key = "\(origin.i),\(origin.j),\(origin.d)"
            if key == g.key { g.pending = nil }
            else if key != g.pending { g.pending = key; g.held = 0 }
            else {
                g.held += dt
                if g.held >= Game.GUIDE_SETTLE {
                    if let route = findRoute(origin, (target.i, target.j)) {
                        g.key = key
                        g.full = routePath(taxi, route, onward: false)
                        g.at = 0
                    }
                    g.pending = nil
                }
            }
            if g.full == nil { g.full = g.path }
            if let full = g.full {
                let cut = trimPathFrom(full.pts, taxi.x, taxi.z, g.at)
                g.at = cut.at
                g.path = RoutePath(pts: cut.path)
            }
            rideGuide = g
        }
        return rideGuide?.path != nil ? rideGuide : nil
    }

    /// main.js L9758-9864: the idle return, then the camera's priority list. The title's slide and
    /// the backstory's shot (Game/TitleCam.swift), the vignette, the ending and the story's shots are
    /// the rungs above Loco's follow; the rest is `MapCamera.frame` (Game/MapPan.swift).
    private func updateCamera(_ dt: Double) {
        let taxi = traffic.taxi
        // L9779: `freeDrive?.active() && !crashed`. Not while the taxi is staged: the title, the story
        // and the vignette frame at the zoom they name, and the 3/4 view's eases in at the handover.
        let free = (freeDrive?.active() ?? false) && !taxi.crashed
        quarterScale += ((free ? 1 / QUARTER_VIEW.zoom : 1) - quarterScale) * min(1, dt * 4)
        let openingHolds = opening?.holdsCamera() ?? false
        let endSpot = crash?.endSpot
        if pedalsDue && !(flow?.parked() ?? false) { dragAid?.step(dt, mapCamera) }
        var f = MapCamera.Frame()
        f.taxiX = taxi.x; f.taxiZ = taxi.z; f.taxiYaw = taxi.yaw; f.taxiV = taxi.v
        f.cruise = boostCruise()
        f.boosting = boost.isActive(); f.engaged = boost.isEngaged(); f.heldSeconds = boost.heldSeconds()
        f.carry = taxi.drift?.phase == "carry"
        f.freeActive = freeDrive?.active() ?? false
        f.crashed = taxi.crashed
        f.gameOver = fares?.state.gameOver ?? false
        f.returnBlocked = endSpot != nil || (flow?.parked() ?? false) || openingHolds || (shell?.tutorialHoldsCamera ?? false)
        f.punchBlocked = endSpot != nil || openingHolds
        mapCamera.frame(dt, aspect, f, upper: {
            // L9782-9806: the title's drift, or the backstory's shot, above even the vignette.
            if self.titleCam.frame(dt, self.aspect, holding: self.flow?.parked() ?? false, opening: self.opening, controller: self.camera) {
                return true
            }
            if let opening, opening.holdsCamera() {           // main.js L9800
                opening.frameCamera(dt)
                return true
            }
            if let crash, let spot = endSpot {                 // L9804: the ending, closing with the iris
                camera.focusOn(spot.x, spot.z, crash.endZoom * crash.iris.zoom(),
                                 self.nearMiss == nil ? dt : self.wallStep, aspect,
                                 crash.iris.active() ? 4.5 : self.nearMiss == nil ? 2.4 : NEAR_EASE)
                return true
            }
            return story?.frameCamera(dt) == true             // story: the bust's pull-in, the race's shots
        }, tutorial: { shell?.frameCamera(dt) == true })      // L9836: the tutorial, under free driving's follow
        camera.updateShake(dt, aspect)
    }

    /// Writes the frame's state to the kit's nodes.
    func pose() {
        guard let kit else { return }
        taxiMesh?.pose(traffic.taxiPose, doorSide: traffic.taxiDoorSide, door: traffic.taxiDoor)
        // In the garage's room the car turns on its lift, with its lights off.
        let lift = garageShot == nil ? nil : garageRoom?.plate.spin
        taxiMesh?.parts.paint.update(lift ?? traffic.taxi.yaw)
        taxiMesh?.setHighlight(taxiFlashPin ?? taxiFlash.level)
        crash?.pose(kit: kit)                // the taxi's group off the wreck's stand-in, its parts, the driver
        if lift != nil, garageRoom?.hidesTaxi == true { taxiMesh?.group.visible = false }
        parts?.pose(dark: lift == nil ? darkNow : 0)
        drawbridge?.pose(kit: kit, lampOn: world?.lampOn, lampOff: world?.lampOff)
        boats?.pose(kit: kit)
        ltrain?.pose(kit: kit)
        streetProps?.pose(kit: kit)
        hydrants?.pose(kit: kit)
        if !debrisShown {
            for name in ["graveyard-wall-blocks", "graveyard-wall-grit", "drawbridge-arm-chunks", "drawbridge-arm-splinters"] {
                kit.node(name)?.visible = true
            }
            debrisShown = true
        }
        roadwork?.pose(); flatbed?.pose(); fire?.pose(); ambulance?.pose(); garbage?.pose(); robotaxis?.pose()
        if let rampTrucks { for lamp in kit.all("ramp-truck-beacon") { lamp.visible = rampTrucks.lit } }
        peopleRig?.write()
        skaters?.poseCasts()
        boombox?.write()
        if let look = weather?.look {
            snowScene?.pose(look: look, sway: fx?.treeSway)
            // daylight.js `apply` -> `clouds.setLight(top, bottom)`: the clouds take the sky's colour,
            // the squall's grey included.
            fx?.clouds.setTint(V3(look.cloudTint.r, look.cloudTint.g, look.cloudTint.b))
        }
        fx?.airTrails?.aside = crash?.replaying ?? false         // main.js: the crash replay's `hide`
        fx?.pose(kit: kit)
        pigeons?.pose(kit: kit)
        if let fares { faresPose?.pose(fares) }
        errands?.pose(kit: kit)
        paparazzi?.pose(kit: kit, aside: crash?.replaying ?? false)   // the photographers and their flashes
        offDuty?.pose(kit: kit)
        if let look = weather?.look {
            // The city's lights (main.js `rainLightsOn`, L2949), the panes included: only in a city with
            // rain. A Snow Day builds none of them (`collectPanes` runs only under `rain.enabled`,
            // L1168), and the panes left standing there lit at noon under its SNOW_DARK level.
            for name in ["litWindows", "lampPosts", "lampHeads", "lampPools", "depotWindows"] { kit.node(name)?.visible = look.rainEnabled }
            // `setTaxiHeadlights(level)` (citylights.js L530): every part scaled by the level, hidden at
            // 0, and the whole group off while the taxi is wrecked (main.js L9410).
            if let group = kit.node("taxiHeadlights") {
                group.visible = !traffic.taxi.crashed
                let level = lift != nil ? 0 : Float(look.taxiHeadlights * (1 - taxiInDepot()))
                for part in kit.children(of: group) { part.scale = SIMD3(repeating: level); part.visible = level > 0 }
            }
        }
        story?.pose(kit: kit)                                // story: after the board, which it overrides in the cut
        poseClip(kit)                                        // the New Move card's stand-in
        thieves?.pose()                                      // after everything it stands in for
        func poseBand(_ band: KitNode, _ line: RouteLine) {
            band.visible = line.visible
            let u = line.u
            band.shade = 131072
            let a = SIMD4<Float>(Float(u.length), Float(u.headGap), Float(u.fadeHead), Float(u.fadeTail))
            let b = SIMD4<Float>(Float(u.time), Float(u.reveal), Float(u.grab), Float(u.grabDist))
            let c = SIMD4<Float>(u.color, Float(u.opacity))
            let d = SIMD4<Float>(Float(u.stop), Float(u.chevron), Float(u.candy), Float(u.paint))
            band.params = [a, b, c, d]
        }
        if let band = kit.node("route-line") {
            poseBand(band, routeLine)
            if rivalLineNode == nil, story?.race != nil {
                rivalLineNode = kit.clone(band)
                rivalLineNode!.geometryKey = "rival-line"
            }
        }
        if let band = rivalLineNode { poseBand(band, rivalLine) }
        // The skins' outlines (carghosts.js `updateSkins`), after every owner's and wreck's pose.
        var ghostGroups: [(root: AnyObject, group: KitNode)] = []
        if let r = story?.race, let g = kit.node("race-rival") { ghostGroups.append((r.tapeRoot, g)) }
        if let o = garbage, let g = kit.node("garbage-truck") { ghostGroups.append((o.tapeRoot, g)) }
        if let o = fire, let g = kit.node("fire-engine") { ghostGroups.append((o.tapeRoot, g)) }
        if let o = ambulance, let g = o.group { ghostGroups.append((o.tapeRoot, g)) }
        if let o = snowScene, let g = kit.node("snowplow") { ghostGroups.append((o.tapeRoot, g)) }
        for robo in robotaxis?.robos ?? [] { if let g = robo.kitGroup { ghostGroups.append((robo.tapeRoot, g)) } }
        carGhosts.pose(kit: kit, groups: ghostGroups)
        PeopleSkins.pose(kit)
        crash?.reels?.wear()
        kit.update()
        crash?.reels?.takeOff()
    }

    /// The frame's point lights (Renderer.swift `PointLight`): the cop cars' and the cruiser's.
    func pointLights() -> [PointLight] { story?.pointLights() ?? [] }

    /// The meshes the game rewrites this frame, by node name.
    func geometries() -> [String: DynamicGeometry] {
        var out = fx?.geometries() ?? [:]
        if let roadwork { out.merge(roadwork.drawGeometries()) { a, _ in a } }
        if let parts { out.merge(parts.puddles.geometries()) { a, _ in a } }
        if let hydrants { out.merge(hydrants.geometries()) { a, _ in a } }
        if let crash, !crash.replaying { out.merge(crash.extraLife.geometries()) { a, _ in a } }
        if routeLine.visible { out["route-line"] = routeLine.geometry }
        if rivalLine.visible { out["rival-line"] = rivalLine.geometry }
        if let kit { PeopleSkins.geometries(kit, into: &out) }
        if let neighbors { out[Neighbors.KEY] = neighbors.geometry() }
        if paparazzi?.shooting ?? false { out[Shooter.KEY] = Shooter.geometry }
        if let pigeons { out[PigeonKeeper.KEY] = pigeons.geometry() }
        if skaters?.castShown ?? false { out[Skaters.CAST_KEY] = Skaters.castGeometry }
        // The special riders' glyphs, while one is up (Game/RiderGlyph.swift).
        for slot in fares?.slots ?? [] {
            guard slot.marker.groupVisible, let kind = slot.marker.glyph else { continue }
            for rim in [false, true] { out[RiderGlyph.key(kind, rim: rim)] = RiderGlyph.geometry(kind, rim: rim) }
        }
        for kind in robotaxis?.robos.compactMap(\.glyph) ?? [] {
            for rim in [false, true] { out[RiderGlyph.key(kind, rim: rim)] = RiderGlyph.geometry(kind, rim: rim) }
        }
        clipGeometries(&out)
        return out
    }

    /// Every pool the game fills this frame, by its mesh's name: the replay's frame while it plays.
    func vehicles() -> [String: InstanceSet] {
        if let crash, crash.replaying || crash.reels?.active == true { return crash.replayVehicles() }
        var out = liveVehicles()
        clipVehicles(&out)
        return out
    }

    /// The live pools, as the tape samples them.
    func liveVehicles() -> [String: InstanceSet] {
        var out = traffic.vehicleInstances(rig: rig)
        if let crash { out.merge(crash.instances()) { a, _ in a } }
        if let fx { out.merge(fx.instances()) { a, _ in a } }
        if let parts { out.merge(parts.instances()) { a, _ in a } }
        if let wake = boats?.wake {
            out["boat-wake"] = InstanceSet(count: wake.alphas.count, matrices: wake.matrices, colors: [], alphas: wake.alphas)
        }
        for flock in flocks { out.merge(flock.instances()) { a, _ in a } }
        if let pigeons { out.merge(pigeons.instances()) { a, _ in a } }
        if let parts { out.merge(parts.slobber.instances()) { a, _ in a } }
        if let story { out.merge(story.instances()) { a, _ in a } }   // story: the cash trail
        if let offDuty { out.merge(offDuty.instances()) { a, _ in a } }   // Santa's presents
        out.merge(carGhosts.instances()) { a, _ in a }
        if garageShot != nil, let room = garageRoom {
            out[GaragePuffs.poolName] = room.puffs.set
            if let storm = room.storm { out[RepairStorm.poolName] = storm.set }
        }
        // Cars fading in the traffic's own pools: a crushed car's shell (game/vanish.js) and the
        // cruiser's skin (sim/police.js), each dissolved by instance alpha on its slots.
        // The cruiser's shadow goes at half (sim/police.js: the shadow pass cannot dissolve); a
        // crushed shell's stays whole, as the web's does (three's shadow map ignores opacity).
        for (car, alpha) in crash?.fadingShells() ?? [] {
            for (mesh, slot) in traffic.slotsOf(car) { out[mesh.name]?.fade(slot, alpha) }
        }
        for (car, alpha) in story?.cruiserFades() ?? [] {
            for (mesh, slot) in traffic.slotsOf(car) { out[mesh.name]?.fade(slot, alpha, cast: alpha >= 0.5) }
        }
        paparazzi?.draw(into: &out)
        // No ducks on the ice: an empty set rather than none, which would draw the baked flock.
        let frozen = (weather?.holiday ?? false) ? ["ducks-body": InstanceSet()] : nil
        for m in [frozen ?? ducks?.instances(), snowScene?.instances(), roadwork?.instances(), flatbed?.instances(), boxSpill?.instances(),
                  fire?.instances(), garbage?.instances(), drawbridge?.debris.instances(), graveSmash?.rubble.instances()] {
            if let m { out.merge(m) { a, _ in a } }
        }
        if let hydrants { out.merge(hydrants.instances()) { a, _ in a } }
        if let fences { out.merge(fences.instances()) { a, _ in a } }
        if let rampTrucks { out.merge(rampTrucks.instances()) { a, _ in a } }
        if let sp = streetProps {
            for (kind, name) in StreetPropsK.POOL_NAMES {
                if let pool = sp.pools[kind] { out[name] = InstanceSet(count: pool.count, matrices: pool.matrices, colors: [], alphas: []) }
            }
        }
        return out
    }
}

/// The drawbridge as free driving meets it (main.js L3342 `freeBridge = drawbridge`).
extension Drawbridge: FreeDrawbridge {
    var phase: String { state.phase }
    var freeArms: (cx: Double, half: Double, z0: Double, z1: Double) { (arms.cx, arms.half, arms.z0, arms.z1) }
    var freeStunt: FreeBridgeStunt? { stuntObject }
}
extension DrawbridgeStunt: FreeBridgeStunt {}

/// The fare loop as the run flow reads and drives it (RunFlow.swift `RunFares`).
extension FareSystem: RunFares {
    var money: Double { state.money }
    var earned: Double { state.money + state.invested }
    var delivered: Int { state.delivered }
    var elapsed: Double { state.elapsed }
    var strikes: Int { state.strikes }
    var shiftLeft: Double? { state.shiftLeft }
    var gameOver: Bool { state.gameOver }
    var failTitle: String { state.failTitle }
    var failReason: String? { state.failReason }
    var cleared: Bool? { state.cleared }
}

extension Traffic {
    /// Every (pool, slot) a car's body is drawn at by `writeAmbient`/`writeWreckShell`: the body
    /// meshes, the wheels, the bumpers and, for a car, the police cab and siren housing. The lamps
    /// are left out: their level already carries a fade (`skinLamps`). None for a guest, which has no slot:
    /// its owner fades its wreck (Game/GuestWreck.swift). Fading slot -1 crashed the app on every guest crushed.
    func slotsOf(_ car: Car) -> [(Mesh, Int)] {
        let i = car.instanceIndex
        guard i >= 0 else { return [] }
        var out: [(Mesh, Int)] = []
        if car.isTruck {
            out += [(.trucks, i), (.truckBoxes, i)]
            for w in 0..<truckFrontCount { out.append((.truckWheels, i * truckFrontCount + w)) }
            for e in 0..<2 { out.append((.truckBumpers, i * 2 + e)) }
        } else {
            for m in [Mesh.cars, .carConvertible, .carWestfalia, .carConvertibleInterior, .carSirenHousing, .carPoliceCab, .carPolice] { out.append((m, i)) }
            for w in 0..<frontCount { out.append((.carWheels, i * frontCount + w)); out.append((.carPoliceWheels, i * frontCount + w)) }
            for e in 0..<2 { out.append((.carBumpers, i * 2 + e)) }
        }
        return out
    }
}
