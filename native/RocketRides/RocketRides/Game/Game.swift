import Foundation
import simd

/// The game the app runs: main.js's `tick()` in the web's order (docs/native.md), over the baked
/// network (Data/sim.json) and the kit's nodes. Stepped at the web's fixed 1/60 whatever the display
/// does, so a run is the run the trace tools trace.
final class Game {
    let net: RoadNet
    let rig: Rig
    let traffic: Traffic
    let camera: CityCamera
    let kit: Kit?
    private var taxiMesh: TaxiMesh?
    // The world's moving parts (Data/world.json; docs/native.md).
    private(set) var world: WorldState?
    private(set) var drawbridge: Drawbridge?
    private(set) var boats: Boats?
    private(set) var ltrain: LTrain?
    private(set) var streetProps: StreetProps?
    /// The taxi's trail and the ambient motion (Data/ambient.json).
    private(set) var fx: GameFx?
    /// The fare loop (Data/fares.json): Story's Friday, as a fresh install opens on.
    private(set) var fares: FareSystem?
    private var faresPose: FaresPose?
    let combo = ComboMeter()
    /// The route band (game/routeline.js) and Joystick mode's guide to the drop-off (main.js `steerGuide`).
    let routeLine = RouteLine()
    private var rideGuide: RideGuide? = nil
    /// Seconds since the run ended; the run-end card is the shell's (slice 7), so for now a new run follows.
    private var overFor = 0.0
    /// The HUD's hooks (UI/GameBridge.swift): each fare event as main.js's loop meets it, and a new run.
    var onFareEvent: ((FareEvent) -> Void)? = nil
    var onNewRun: (() -> Void)? = nil
    /// After each sim step, once the traffic has moved (the sound's frame, UI/GameSound.swift).
    var onTick: ((Double) -> Void)? = nil
    /// The taxi trail's sounds and buzzes (game/taxifx.js's `sfx`/`haptic` calls), for the sound.
    var onTaxiFx: ((TaxiFxEvent) -> Void)? = nil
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
    // Free driving (Joystick mode, the default): game/freedrive.js, game/boost.js.
    private(set) var freeDrive: FreeDrive?
    let boost = Boost()
    private var pedal: String?
    private var pending = 0.0
    static let step = 1.0 / 60
    /// The frame, in points: the camera's fit and the stick's projection read it.
    var viewSize = SIMD2<Double>(874, 402) { didSet { camera.apply(aspect) } }
    var aspect: Double { viewSize.x / viewSize.y }
    /// main.js `quarterScale`: the 3/4 views' zoom, eased in while the taxi is driven freely.
    private var quarterScale = 1.0
    private var cameraTakenOver = false
    /// The city seed the app ships (the bake) and this run's seed.
    static let citySeed: UInt32 = 71624
    let runSeed: UInt32

    // Input, set by the controls.
    /// The knob's push from the stick's centre in points, or nil with no thumb down.
    var stick: StickVector?
    private(set) var brakeHeld = false

    /// The pedals, as main.js `holdLocoMode` / `holdBrake` take them: "gas", "brake" or nil. One
    /// thumb slides between the two, so pressing one lets go of the other.
    func setPedal(_ p: String?) {
        if p == pedal { return }
        let taxi = traffic.taxi
        if pedal == "gas" { boost.release() }
        if pedal == "brake" { brakeHeld = false }
        pedal = p
        if p == "gas" {
            brakeHeld = false
            taxi.stalled = false
            if boost.press() && !taxi.crashed { taxi.wheelieT = 0 }
        } else if p == "brake" {
            brakeHeld = true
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

    init(kit: Kit?, runSeed: UInt32 = Game.citySeed) throws {
        guard let url = Bundle.main.url(forResource: "sim", withExtension: "json") else {
            throw NSError(domain: "RocketRides", code: 3, userInfo: [NSLocalizedDescriptionKey: "sim.json is not in the bundle: run tools/simstate.mjs"])
        }
        self.kit = kit
        self.runSeed = runSeed
        net = try RoadNet.load(url)
        cityNet = net
        rig = try Rig.load(url)
        // The traffic draws from run + 44 (main.js L1512).
        traffic = Traffic(net: net, rng: Rng(Int(runSeed) + 44), count: 24, truckChance: TRUCK_CHANCE, minTrucks: 1, classicChance: CLASSIC_CHANCE)
        camera = CityCamera(aspect: 874.0 / 402, zoom: PLAY_ZOOM, target: XZ(x: 0, z: 0))
        camera.fit = { [unowned self] in self.landscapeFit() * self.quarterScale }
        if let kit { taxiMesh = TaxiMesh(kit: kit) }
        if let gurl = Bundle.main.url(forResource: "game", withExtension: "json") {
            let g = try GameData.load(gurl)
            let taxi = traffic.taxi
            // main.js L2688.
            freeDrive = FreeDrive(
                taxi: taxi,
                stick: { [unowned self] in self.stick == nil || self.stick!.len < STICK_DEAD_ZONE ? nil : self.stick },
                toScreen: { [unowned self] dx, dz in self.steerToScreen(dx, dz) },
                live: { taxi.pendingTarget == nil && !taxi.crashed },
                assist: true, net: net, edges: g.edges, boxes: g.boxes, posts: g.posts, capsules: g.capsules,
                locoHeld: { [unowned self] in self.boost.isActive() && !taxi.staged },
                gasHeld: { [unowned self] in self.boost.state.held && !taxi.staged },
                drawbridge: { [unowned self] in self.drawbridge })
            camera.setFollowMargin(g.edgeReach * 0.5)   // L2723
        }
        if let kit, let purl = Bundle.main.url(forResource: "people", withExtension: "json") {
            let people = try PeopleState.load(purl)
            // main.js L1276-1304.
            let h = Hoopers(Rng(Int(runSeed) + 313), people.court, watch: watch)
            let b = Boombox(Rng(Int(runSeed) + 317), people.boombox)
            let k = Skaters(Rng(Int(runSeed) + 349), people.skatepark, stiff: false, push: true, deep: true, watch: watch)
            let rig = T3Rig(kit: kit)
            let missing = h.bind(rig) + b.bind(rig) + k.bind(rig)
            if !missing.isEmpty { print("[native] people: the kit lacks \(missing.prefix(6)) (\(missing.count)): re-bake it") }
            hoopers = h; boombox = b; skaters = k; peopleRig = rig
        }
        if let aurl = Bundle.main.url(forResource: "ambient", withExtension: "json") {
            let f = try GameFx(url: aurl, citySeed: Int(Game.citySeed), runSeed: Int(runSeed))
            f.taxiFx.freeDriveActive = { [unowned self] in self.freeDrive?.active() ?? false }
            f.onShake = { [unowned self] k in self.camera.kickShake(k) }
            f.taxiFx.onEvent = { [unowned self] e in
                if case .shake(let k) = e { self.camera.kickShake(k) }
                self.onTaxiFx?(e)
            }
            // main.js L3424: a landing's dust and marks.
            traffic.onTaxiLand { e in f.taxiFx.landed(x: e.x, z: e.z, yaw: e.yaw, v: e.v, deck: e.deck, big: e.big) }
            if let kit { let m = f.missing(kit: kit); if !m.isEmpty { print("[native] fx: the kit lacks \(m): re-bake it") } }
            fx = f
        }
        if let furl = Bundle.main.url(forResource: "fares", withExtension: "json") {
            try FareCity.load(furl)
            // main.js L1564-1586 and L1625-1650, for Story's first day (game/days.js DAYS[0]): no
            // bank, no race, no waves, no parcels, no robo-taxis. Joystick mode collects by driving up.
            let day = (seconds: 150.0, target: 150.0, floor: 0.0)
            _ = Difficulty.setMode("regular")
            Difficulty.setFloor(day.floor)
            var o = FareSystem.Options()
            o.taxiHealth = { [unowned self] in max(0, (self.traffic.taxi.hp ?? TAXI_HP) / TAXI_HP) }
            o.rating = true
            o.beatRng = Rng(Int(runSeed) + 57)
            o.luggageRng = Rng(Int(runSeed) + 58)
            o.shift = day.seconds
            o.target = day.target
            o.bankOpen = { false }
            o.judgeRun = { [unowned self] _ in self.combo.judge() }
            let f = FareSystem(Rng(Int(runSeed) + 55), o)
            f.setSteered(true)                                     // L2622
            fares = f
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
                boats = Boats(rng: Rng(Int(runSeed) + 401), drawbridge: drawbridge)
                ltrain = LTrain(rng: Rng(Int(runSeed) + 421))
                streetProps = StreetProps(plan: w.streetProps.plan, halves: w.streetProps.halves, rng: Rng(Int(runSeed) + 212))
            } else {
                print("[native] world.json does not match this port: \(bad.prefix(4))")
            }
        }
        if let ourl = Bundle.main.url(forResource: "opening", withExtension: "json") {
            let data = try OpeningData.load(ourl)
            if let site = data.garage {
                fx?.garage?.useDoor(rest: data.doorRest, head: data.doorHead)
                let taxi = traffic.taxi
                // main.js L11109 `stageOpening`, with a phone's framing (`isNarrow`): the car.
                let o = Opening(site: site, setDoor: { [unowned self] in self.fx?.garage?.setDoor($0) }, taxi: taxi,
                                cars: { [unowned self] in self.traffic.cars }, controller: camera,
                                aspect: { [unowned self] in self.aspect }, playZoom: PLAY_ZOOM,
                                restFraming: { XZ(x: taxi.x, z: taxi.z) },
                                // LOOK: the kerb's dust (`dust.burst`) and the fender's glint wait on their effects.
                                onDrop: {}, onClear: {})
                let d = UserDefaults.standard
                if d.string(forKey: "vignette") == "0" || debugPickup || d.integer(forKey: "steps") > 0 { o.settle() }
                opening = o
            }
        }
        camera.cutTo(traffic.taxi.x, traffic.taxi.z, PLAY_ZOOM, 0, aspect)
        if let opening, opening.running() { opening.cutToDoor() }
    }

    /// Is the vignette still the taxi's? main.js `fareLoopHeld`'s opening half: the board stays
    /// empty and the clocks still while it runs.
    var openingBusy: Bool { opening?.running() ?? false }
    /// main.js `pedalsDue`'s opening half: the pedals come up at the handover.
    var pedalsDue: Bool { !(opening?.running() ?? false) || opening?.phase() == "release" }

    /// A tap on the city while the vignette owns the camera skips it (main.js `skipVignette`).
    /// Answers whether it took the tap.
    func skipOpening() -> Bool {
        guard let opening, opening.running(), opening.holdsCamera() else { return false }
        opening.skip()
        return true
    }

    /// The garage door's rewritten vertices, and a version that moves when they do.
    func doorPatch() -> (positions: [Float], version: Int)? {
        guard let g = fx?.garage, !g.doorPositions.isEmpty else { return nil }
        return (g.doorPositions, g.doorVersion)
    }

    /// main.js `landscapeFit`: a phone held sideways frames the same slice of city as one held upright.
    func landscapeFit() -> Double {
        viewSize.x > viewSize.y && viewSize.y < LANDSCAPE_MAX_H ? viewSize.y / (2 * PLAY_ZOOM * PHONE_PX_PER_UNIT) : 1
    }

    /// Real time in, whole sim steps out; a long hitch is not caught up on.
    func advance(_ seconds: Double) {
        pending = min(pending + max(0, seconds), 0.25)
        while pending >= Game.step - 1e-9 {
            tick(Game.step)
            pending -= Game.step
        }
        pose()
    }

    /// main.js `tickRiverWater` and `edgeFogTime`: the water's and the fog bank's clocks.
    private(set) var waterTime = 0.0
    private(set) var edgeFogTime = 0.0

    func tick(_ dt: Double) {
        let taxi = traffic.taxi
        fx?.updateEarly(dt, taxi: taxi, taxiWorld: compose(traffic.taxiPose.position, traffic.taxiPose.quaternion, SIMD3(repeating: TAXI_SCALE)),
                        free: freeDrive?.active() ?? false, dark: 0)   // LOOK: `dark` waits on LookState
        watch.update(dt, taxi, max(0, traffic.taxiPose.position.y))   // main.js L9419-9425
        hoopers?.update(dt)
        boombox?.update(dt)
        skaters?.update(dt)
        ltrain?.update(dt)                                   // main.js L9426
        ltrain?.setBeams(runningLightsAt(taxi.x, taxi.z))    // LOOK: the sun's share (L9430) waits on LookState
        taxi.swipeOffset = 0; taxi.swipeSlope = 0
        streetProps?.update(dt, StreetPropsTaxi(x: taxi.x, z: taxi.z, yaw: taxi.yaw, v: taxi.v, free: true,
                                                crashed: taxi.crashed, staged: taxi.staged, passOffset: taxi.passOffset))  // L9515
        // main.js L9306-9535: the pedals, then the taxi's flags, then the wheel.
        boost.update(dt)
        boost.state.fuel = BOOST_DURATION     // Joystick mode's tank is bottomless
        boost.setTrickle(false)
        taxi.boost = boost.isEngaged() && !taxi.staged
        taxi.boostEasing = boost.isCoolingDown()
        taxi.braking = brakeHeld
        // Before the traffic: the vignette *is* the taxi's physics while it runs (main.js L9457).
        opening?.update(dt)
        if !debugPickup { freeDrive?.update(dt) }   // -pickup drives the taxi itself until the rider boards
        taxi.stickNudge = 0
        traffic.update(dt)
        boats?.update(dt)                                    // L9693
        drawbridge?.update(dt, traffic.cars)                 // L9695
        if debugPickup { debugDriveToRider(dt) }
        onTick?(dt)
        if !openingBusy { updateFares(dt) }                  // L9941-10060; held through the vignette
        updateRouteBand(dt)                                  // L10245-10257
        fx?.updateLate(dt, taxi: taxi, boosting: boost.isActive())
        waterTime += dt
        edgeFogTime += dt
        updateCamera(dt)
    }

    /// main.js L9941-10060, the part of each event that is the game's rather than the HUD's or the
    /// sound's (those land with slices 6 and 7). `failed` does not wreck the taxi yet: the crash
    /// sequence is slice 5's. The run end is the shell's, so a run that ends starts again 4 s later.
    private func updateFares(_ dt: Double) {
        guard let fares else { return }
        let taxi = traffic.taxi
        if fares.state.gameOver {
            overFor += dt
            if overFor > 4 { fares.reset(); combo.reset(); overFor = 0; print("[fares] new run"); onNewRun?() }
            return
        }
        for e in fares.update(dt, taxi) {
            switch e.type {
            case "pickup":
                taxi.route = []; taxi.pendingTarget = nil
                traffic.setTaxiOccupied(true)
            case "delivered":
                taxi.route = []; taxi.pendingTarget = nil
                traffic.setTaxiOccupied(false)
            case "checkpoint":
                taxi.route = []; taxi.pendingTarget = nil
            case "failed":
                traffic.setTaxiOccupied(false)
            default: break
            }
            onFareEvent?(e)
            print("[fares] t=\(Int(fares.state.elapsed * 60)) \(e.type) slot \(e.fare?.slot.index ?? -1) $\(Int(fares.state.money)) delivered \(fares.state.delivered) strikes \(fares.state.strikes)")
        }
    }

    /// A tap at a point of the frame (-1...1, y up): main.js's pick handler (L4945-5014), the fares'
    /// branches. In Joystick mode `routeTo` answers true without routing (L4623), so a tap on a rider
    /// directs them (the select pop, the band's colour) and the driving stays the player's; a tap on
    /// a waiting rider with someone aboard turns them down. Answers whether the tap hit a fare.
    func tap(_ ndc: SIMD2<Double>) -> Bool {
        guard let fares, !fares.state.gameOver else { return false }
        let r = camera.ray(ndc)
        guard let hit = pickFare(fares, at: r.point, viewDir: r.look) else { return false }
        let fare = hit.fare
        if fare.stage == "waiting" && fares.carrying() != nil {
            print("[fares] tap: turned down slot \(fare.slot.index)")
            _ = fares.refuse(fare)
            return true
        }
        print("[fares] tap: \(hit.kind) slot \(fare.slot.index) directed")
        _ = fares.markDirected(fare)        // haptic('pick') is slice 6's; rideHomeAfterPick is a narrow screen's peek
        return true
    }

    /// `-pickup 1`, a test aid with no web equivalent: until a rider is aboard, the taxi hops
    /// junction to junction toward the first waiting one, the way tools/faretrace's scripted driver
    /// does, so a still can show a ride under way. Off once the rider boards.
    var debugPickup = UserDefaults.standard.bool(forKey: "pickup")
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
            // paintRouteBand (L4545): the directed job's urgency colour, or the taxi's yellow.
            if let job = fares.directed() { routeLine.setColor(fares.colorOf(job)) } else { routeLine.setColor("#FFE873") }
            routeLine.setChevrons(true)                       // ROUTE_CHEVRONS
            routeLine.update(pendingTarget: guide.target, path: path, dt)
        } else {
            routeLine.hide()
        }
    }

    /// main.js `steerGuide` (L2542): the route to the drop-off, re-planned once the taxi has held a
    /// new origin for GUIDE_SETTLE, and trimmed to the taxi's place along it every frame.
    struct RideGuide {
        var target: Spot
        var key: String
        var pending: String? = nil
        var held = 0.0
        var path: RoutePath?
        var full: RoutePath? = nil
        var at = 0
    }
    private static let GUIDE_SETTLE = 0.35
    private func steerGuide(_ dt: Double) -> RideGuide? {
        guard let riding = fares?.carrying() else { rideGuide = nil; return nil }
        let taxi = traffic.taxi
        if rideGuide == nil || rideGuide!.target != riding.target || rideGuide!.target.onto != riding.target.onto {
            let origin = planOrigin(taxi)
            let route = findRoute(origin, (riding.target.i, riding.target.j))
            rideGuide = RideGuide(target: riding.target, key: "\(origin.i),\(origin.j),\(origin.d)",
                                  path: route.map { routePath(taxi, $0, onward: false) })
        } else if freeDrive?.active() ?? false, !taxi.staged, var g = rideGuide {
            let origin = planOrigin(taxi)
            let key = "\(origin.i),\(origin.j),\(origin.d)"
            if key == g.key { g.pending = nil }
            else if key != g.pending { g.pending = key; g.held = 0 }
            else {
                g.held += dt
                if g.held >= Game.GUIDE_SETTLE {
                    if let route = findRoute(origin, (riding.target.i, riding.target.j)) {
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

    /// main.js L9775-9847, the rungs that exist so far: free driving's follow.
    private func updateCamera(_ dt: Double) {
        let taxi = traffic.taxi
        let free = !taxi.crashed
        quarterScale += ((free ? 1 / QUARTER_VIEW.zoom : 1) - quarterScale) * min(1, dt * 4)
        if let opening, opening.holdsCamera() {           // main.js L9800
            opening.frameCamera(dt)
            camera.updateShake(dt, aspect)
            return
        }
        if free && !cameraTakenOver {
            let gain = min(taxi.v / 20, 1)
            camera.followXZ(taxi.x, taxi.z, dt, START_FOLLOW_SMOOTHING, aspect,
                            FollowAim(x: cos(taxi.yaw), z: -sin(taxi.yaw), gain: gain * QUARTER_VIEW.lead, speed: taxi.v))
        } else {
            camera.updateGlide(dt, aspect)
        }
        camera.updateShake(dt, aspect)
    }

    /// Writes the frame's state to the kit's nodes.
    func pose() {
        guard let kit else { return }
        taxiMesh?.pose(traffic.taxiPose)
        drawbridge?.pose(kit: kit, lampOn: world?.lampOn, lampOff: world?.lampOff)
        boats?.pose(kit: kit)
        ltrain?.pose(kit: kit)
        streetProps?.pose(kit: kit)
        peopleRig?.write()
        boombox?.write()
        fx?.pose(kit: kit)
        if let fares { faresPose?.pose(fares) }
        if let band = kit.node("route-line") {
            band.visible = routeLine.visible
            let u = routeLine.u
            band.shade = 131072
            let a = SIMD4<Float>(Float(u.length), Float(u.headGap), Float(u.fadeHead), Float(u.fadeTail))
            let b = SIMD4<Float>(Float(u.time), Float(u.reveal), Float(u.grab), Float(u.grabDist))
            let c = SIMD4<Float>(u.color, Float(u.opacity))
            let d = SIMD4<Float>(Float(u.stop), Float(u.chevron), 0, 0)
            band.params = [a, b, c, d]
        }
        kit.update()
    }

    /// The meshes the game rewrites this frame, by node name.
    func geometries() -> [String: DynamicGeometry] {
        var out = fx?.geometries() ?? [:]
        if routeLine.visible { out["route-line"] = routeLine.geometry }
        return out
    }

    /// Every pool the game fills this frame, by its mesh's name.
    func vehicles() -> [String: InstanceSet] {
        var out = traffic.vehicleInstances(rig: rig)
        if let fx { out.merge(fx.instances()) { a, _ in a } }
        if let wake = boats?.wake {
            out["boat-wake"] = InstanceSet(count: wake.alphas.count, matrices: wake.matrices, colors: [], alphas: wake.alphas)
        }
        if let sp = streetProps {
            for (kind, name) in [("mailbox", "streetprop-letters"), ("cart", "streetprop-hotdogs")] {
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
