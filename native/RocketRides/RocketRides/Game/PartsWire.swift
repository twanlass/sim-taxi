import Foundation
import simd

// main.js's wiring of the shop's parts: what is on the taxi (`garageParts`, `wearParts`), each part's
// logic built over the taxi and the board, and what they shake, throw, buzz and sound. The logic is
// StreetParts, Magnet, Ejector, Jet, Goose, Squawk, Disco, Dog, Mohawk, Fez and SlideSparks.swift; the meshes PartsMesh.swift.
//
// Nothing here acts on a celebrity's photographers or a special rider: those are not in the app.

private let BUMP_SHAKE = 0.35
private let BUMP_SHAKE_PER_UNIT = 0.03
/// `color('magnetZap')`.
private let MAGNET_SPARK = colorHex(0x8FE3FF)

/// `COP_SQUEAL_FAR`: past here a bump is not heard.
private let HEARD_FAR = 55.0
/// `OIL_TYRES`: a car's four (`COP_REAR`, and the front pair as far ahead), the front ones lighter.
private let OIL_TYRES = [(-1.0, 1.0), (1.0, 0.6)].flatMap { end, strength in
    [-1.0, 1.0].map { (along: -end * COP_REAR.x, across: $0 * COP_REAR.z, strength: strength) }
}

extension ShopStock {
    /// The garage's counter over the taxi's own parts. `wear` puts what is fitted on the car.
    init(_ parts: TaxiParts, wear: @escaping () -> Void) {
        func sold(_ s: TaxiParts.Showing) -> ShopOffer { ShopOffer(ids: s.ids, reroll: s.reroll) }
        self.init(parts: { parts.parts() },
                  wearOut: { key in
                      let worn = parts.wearOut(key)
                      if !worn.isEmpty { wear() }
                      return worn
                  },
                  offer: { sold(parts.offer($0, $1)) }, reroll: { sold(parts.reroll($0)) },
                  bill: { parts.bill($0, $1) }, fit: { parts.fit($0); wear() }, flat: { dollarStore() ? 1 : nil })
    }
}

final class PartsWire {
    /// The parts on this taxi and what the garage sells it (game/upgrades.js). The shop's own.
    let owned: TaxiParts
    let rig: PartsRig
    let magnet: Magnet
    let ejector: Ejector
    let jet: Jet
    let glove: Glove
    let goose: Goose
    let squawk = Squawk()
    let oil: OilSlick
    let puddles = OilPuddles()
    /// Rubber along each tire of whatever is going round on the oil.
    private var oilTrails: [(car: Car, trail: TyreTrail)] = []
    let disco: Disco
    let siren: FakeSiren
    let sirenDrop = SirenDrop()
    let dog: Dog
    let slobber = Slobber()
    let mohawk: Mohawk
    let fez: Fez
    /// The drive-through's hat (BurgerHat.swift).
    let burgerHat = BurgerHat()
    let bobbles: BobbleRide
    let trail: PaintTrail
    private(set) var slides: SlideSparks! = nil
    /// Nil under `-partdamage classic`, and until there is a taxi to damage.
    private(set) var loss: PartLoss? = nil
    private var fx: PartsFx? = nil
    private let drops: KitNode?
    private unowned let game: Game
    /// `-parts glove,magnet` (or `all`; the web's `?parts=`): on the taxi without going to the shop,
    /// laid over what it fitted every run.
    let named: [String]

    /// Before the fare board, which rides with the magnet and the seat.
    init(game: Game, rig: PartsRig) {
        self.game = game
        self.rig = rig
        owned = TaxiParts(Progress.pageStore)
        named = partsNamed(UserDefaults.standard.string(forKey: "parts")) ?? []
        let traffic = game.traffic, taxi = traffic.taxi
        magnet = Magnet(taxi: taxi, rig: rig, fitted: { rig.has("magnet") })
        ejector = Ejector(taxi: taxi, rig: rig, fitted: { rig.has("eject") }, heightAt: { Sightline.heightAt($0, $1) })
        jet = Jet(taxi: taxi, rig: rig, fitted: { rig.has("jet") })
        rig.fireInk = { [weak game] in game?.fx?.locoFlame.layerColors }
        glove = Glove(cars: { traffic.cars }, taxi: taxi, fitted: { rig.has("glove") },
                      height: { rig.pose().position.y }, room: tossRoom, ground: tossGround)
        goose = Goose(taxi: taxi, fitted: { rig.has("goose") },
                      riders: { [unowned game] in
                          (game.fares?.waitingAll() ?? []).map { let k = kerbFor($0); return XZ(x: k.x, z: k.z) }
                      },
                      // Cops, and a celebrity's photographers. A fire engine and a street racer drive on `chase`
                      // too, and neither is after the taxi.
                      chasers: { traffic.cars.filter { $0.chase > 0 && !$0.spooked && ($0.police || $0.paparazzi) } },
                      flyer: { [unowned game] in
                          // The getaway's helicopter, while it has the taxi in its light. For show, so this is too.
                          guard let heli = game.story?.heli, heli.state.mode == "track", heli.state.light > 0.5 || heli.state.stun > 0 else { return nil }
                          let p = heli.state
                          return Goose.Flyer(x: p.x, y: p.y, z: p.z, stunned: p.stun > 0, stun: { heli.stun($0) })
                      },
                      pose: { rig.goose = $0 })
        oil = OilSlick(cars: { traffic.cars }, taxi: taxi, fitted: { rig.has("oil") },
                       // Flat road only: not a lawn, a kerb, or an arched bridge, which it would lie through.
                       road: { [unowned game] x, z in
                           Sightline.heightAt(x, z) < 0.05 && !(game.fx?.taxiFx.onGrass(x, z) ?? false)
                               && abs(deckHeightAt(x, z).y) < 0.02 && !overRiver(x, z)
                       },
                       room: tossRoom, pose: { rig.oil = $0 },
                       onOut: { [unowned game] cop in
                           guard let story = game.story else { return }
                           if !story.patrols.contains(where: { $0.spunOut(cop) }) { story.robbery?.spunOut(cop) }
                           if let crash = game.crash {
                               crash.reels?.spotter.lost(crash.simClock, 1)
                               // The spin itself is the better picture, with the cop in it.
                               crash.reels?.spotter.smashed(crash.simClock + 0.35, "Oiled a cop", taxi.v, 1.15, also: XZ(x: cop.x, z: cop.z))
                           }
                       })
        disco = Disco(taxi: taxi, rig: rig, fitted: { rig.has("disco") })
        siren = FakeSiren(taxi: taxi, fitted: { rig.has("siren") },
                          pose: { rig.beacon = $0 })
        dog = Dog(taxi: taxi, height: { rig.pose().position.y }, fitted: { rig.has("dog") }, pose: { rig.dog = $0 })
        mohawk = Mohawk(taxi: taxi, height: { rig.pose().position.y }, fitted: { rig.has("mohawk") }, pose: { rig.crest = $0 })
        fez = Fez(taxi: taxi, height: { rig.pose().position.y }, fitted: { rig.has("fez") }, pose: { rig.tassel = $0 })
        bobbles = BobbleRide(taxi: taxi, height: { rig.pose().position.y }, fitted: { rig.has("sombrero") }, way: { rig.crestWay }, pose: { rig.bobbles = $0 })
        trail = PaintTrail(rng: Rng(Int(game.runSeed) + 877))
        drops = game.kit?.node(PaintTrail.poolName)
        drops?.visible = true   // baked hidden, empty
        slides = SlideSparks(throwing: { [unowned game] t in
            game.fx?.sparks.burst(t.x, t.y, t.z, t.yaw, t.count, t.v, reach: t.reach, lift: t.lift, floor: t.floor, tint: t.tint)
        }, onStep: { [unowned game] in game.onSound?(.haptic("charge")) })
        // Baked hidden, as every empty pool is (GameFx `pose`).
        if let pool = game.kit?.node(Slobber.poolName) { pool.visible = true } else { print("[native] parts: the kit lacks \(Slobber.poolName): re-bake it") }
        if let kit = game.kit, let group = game.taxiMesh?.group {
            let f = PartsFx(kit: kit, taxi: group)
            let lost = f.missing + (game.taxiMesh?.street?.missing ?? [])
            if !lost.isEmpty { print("[native] parts: the kit lacks \(lost): re-bake it") }
            fx = f
        }
        listen()
        game.shopStock = ShopStock(owned) { [unowned self] in wear() }
    }

    // MARK: What is on the taxi

    /// main.js `fitSavedParts`: the parts this run starts with. The saved car in Story, a stock one in Arcade.
    func fitSaved(arcade: Bool, saves: Bool) {
        driftTaught = false
        owned.load(!arcade, save: !arcade && saves)
        owned.put(named.map { (id: $0, level: 1) })
        wear()
    }
    /// main.js `shopLesson`: which of `ids`, just bought, bring up a page on what they do. The chrome wheels once a run,
    /// and not where they change nothing: every drift pays, or the taxi drives by the route, whose drift never asked
    /// for them. The two items the player taps, the first time each is ever bought on this device.
    func shopLesson(_ ids: [String]) -> [String] {
        let store = UserDefaults.standard
        return ids.filter { id in
            guard PartsWire.hasLesson(id) else { return false }
            if id == "tyres" {
                guard !driftTaught, game.freeDrive != nil, store.string(forKey: "driftboost") != "classic" else { return false }
                driftTaught = true
                return true
            }
            let taught = store.stringArray(forKey: PartsWire.ITEMS_TAUGHT) ?? []
            guard !taught.contains(id) else { return false }
            store.set(taught + [id], forKey: PartsWire.ITEMS_TAUGHT)
            return true
        }
    }
    /// `-driftpage classic` and `-itemhelp classic` buy them with nothing said.
    static func hasLesson(_ id: String) -> Bool {
        switch id {
        case "tyres": return UserDefaults.standard.string(forKey: "driftpage") != "classic"
        case "oil", "siren": return UserDefaults.standard.string(forKey: "itemhelp") != "classic"
        default: return false
        }
    }
    private static let ITEMS_TAUGHT = "simtaxi.itemstaught"
    private var driftTaught = false

    // MARK: The item slot

    /// itemslot.js: the one-use item in hand, `left` of it (1...0) while it is going, and how many have been used, with
    /// the last of them, which is what the slot pops on (UI/HUDView.swift).
    struct Item: Equatable {
        var id: String? = nil
        var left: Double? = nil
        var spent = 0
        var last: String? = nil
    }
    private(set) var item = Item()
    /// main.js `tapItem`: the slot was tapped, or the pad's △ pressed. What each item with `tap` in the stock does, and
    /// whether it went off; a no keeps the item.
    func tapItem() -> Bool {
        guard !game.replaying, !(game.fares?.state.gameOver ?? false) else { return false }
        switch item.id {
        case "oil": return oil.fire()
        case "siren": return siren.fire()
        default: return false
        }
    }
    /// main.js `startItem`: it has gone off, and goes on for a while. Call it as `left` runs down.
    func startItem(_ id: String, left: Double = 1) {
        if item.id == id { item.left = (max(0, min(1, left)) * 100).rounded() / 100 }
    }
    /// main.js `useItem`: it is used up, and off the taxi.
    func useItem(_ id: String) {
        guard item.id == id else { return }
        item.spent += 1
        item.last = id
        owned.lose(id)
        wear()
    }

    /// main.js `wearParts`: what is fitted, on the drawn taxi and in the places the sim reads it off the
    /// car. Whoever changes `owned` calls this after.
    func wear() {
        if loss == nil, let crash = game.crash { breakable(crash) }
        rig.fitted = owned.parts()
        let carried = itemOn(rig.fitted)
        if carried != item.id { item.id = carried; item.left = nil }
        let gear = owned.gear(), taxi = game.traffic.taxi
        taxi.armor = gear.armor
        taxi.motor = gear.top * gear.loco
        taxi.archAir = gear.archAir
        taxi.monster = rig.has("monster")
        game.crash?.taxiRig.hold(glove: rig.has("glove"), trunk: PartsWire.TRUNK.contains { rig.has($0) })
        game.setTaxiFit(TaxiFit(rig.has))
        if rig.has("life") { game.crash?.extraLife.warm(kit: game.kit, bake: game.bake) }
    }

    /// What goes on the trunk, one at a time.
    private static let TRUNK = ["magnet", "eject", "spoiler", "jet"]
    /// main.js `partLoss`: a hit hard enough, low enough, and whichever of them is on the trunk comes off.
    private func breakable(_ crash: CrashWire) {
        let node = crash.taxiRig.trunkLoad
        rig.load = { (node.position, node.quaternion, node.scale.x, node.visible) }
        if TaxiDamageRig.PARTS_HOLD { return }
        let game = self.game, rig = self.rig
        let l = PartLoss(taxi: game.traffic.taxi, damage: crash.taxiRig,
                         carried: { PartsWire.TRUNK.first { rig.has($0) } },
                         busy: { [unowned self] in magnet.busy || ejector.busy },
                         // Off the car's books at once, and drawn until it has landed.
                         lose: { [unowned self] id in owned.lose(id); wear(); rig.torn = id },
                         done: {})
        l.onTear = { [unowned game] at in
            let back = game.traffic.taxi.yaw + Double.pi
            game.fx?.sparks.burst(at.x, at.y - 0.5, at.z, back, 14, 7)
            game.fx?.dust.burst(at.x, at.z, back, 8, 0.5)
            game.onSound?(.haptic("smash"))
        }
        l.onLand = { [unowned game] at, speed in
            game.fx?.sparks.burst(at.x, ROAD_Y + 0.1, at.z, speed, 6, 4)
            game.fx?.dust.burst(at.x, at.z, 0, 6, 0.35)
        }
        crash.taxiDamage.onHit = { [unowned l] in l.hit() }
        crash.taxiDamage.onReset = { [unowned l, rig] in l.reset(); rig.torn = nil }
        loss = l
    }

    /// The garage's lift: `ids` on the drawn taxi, the glove out where it can be seen, and nothing the car
    /// drives by. `wear` puts back what is really fitted.
    func tryOn(_ ids: PartLevels) {
        rig.fitted = ids
        rig.gloveOut = 0
        game.crash?.taxiRig.hold(glove: rig.has("glove"), trunk: PartsWire.TRUNK.contains { rig.has($0) })
        game.setTaxiFit(TaxiFit(rig.has))
    }

    // MARK: The frame

    /// After the traffic and before the collisions, which leave a punched car alone.
    func afterTraffic(_ dt: Double) {
        glove.update(dt)
        // Put away for a cut scene: the garage bay has no room for it in front of the nose.
        rig.gloveOut = game.traffic.taxi.staged ? -1 : glove.stretch
        rig.hang = glove.hang
    }
    /// After the fares, which hand the magnet and the seat their riders.
    func afterFares(_ dt: Double) {
        let taxi = game.traffic.taxi
        magnet.update(dt)
        ejector.update(dt)
        goose.update(dt)
        if goose.loud {
            let bill = rig.gooseBill()
            squawk.update(dt, from: (at: bill.at, way: bill.way, carry: V3(cos(taxi.yaw) * taxi.v, 0, -sin(taxi.yaw) * taxi.v)))
        } else { squawk.update(dt) }
        updateOil(dt)
        disco.update(dt)
        siren.update(dt)
        sirenDrop.update(dt)
        dog.update(dt)
        slobber.update(dt, from: rig.drool(taxi, dog.push))
        mohawk.update(dt)
        fez.update(dt)
        if let errands = game.errands, let site = errands.burgerSite {
            let out = site.path.at(site.holdS)
            if burgerHat.update(dt, inLot: errands.burgerHoldsTaxi(), toExit: hypot(taxi.x - out.x, taxi.z - out.z)) {
                owned.fit(["burger"])
                wear()
                errands.onCue(.label("Burger hat!"))
                errands.onCue(.haptic("card"))
            }
            game.taxiMesh?.street?.hatUp = burgerHat.up
        }
        bobbles.update(dt)
        // The chameleon paint: new colours every shift.
        game.taxiMesh?.parts.paint.setCoat(game.waves.state.wave)
    }
    /// After the Loco plume, which it burns with.
    func updateJet(_ dt: Double, boosting: Bool) {
        let taxi = game.traffic.taxi
        jet.update(dt, boosting || taxi.drift?.phase == "carry" || taxi.freeKick > 0)
    }
    private func updateOil(_ dt: Double) {
        oil.update(dt)
        let cars = game.traffic.cars
        oilTrails.removeAll { t in t.car.crashed || !cars.contains { $0 === t.car } }
        for t in oilTrails {
            t.trail.update(x: t.car.x, z: t.car.z, yaw: t.car.yaw) { [unowned game] x, z, yaw, strength in
                game.fx?.skids.add(x, z, yaw, strength)
            }
        }
        puddles.update(oil.slicks)
    }
    /// main.js `layPaint`, after the taxi has been posed for the frame.
    func layPaint(_ dt: Double) {
        let taxi = game.traffic.taxi
        trail.update(dt, taxi, on: owned.level("paint") > 0 && !taxi.crashed && !taxi.staged, up: airborneHeight(taxi),
                     floor: tossGround(taxi.x, taxi.z), shift: game.waves.state.wave,
                     // The shift's own black wipes it (`Game.frame`). A run that ends on the way there keeps its paint for the wreck.
                     held: game.shiftDone.card != nil || game.shiftStrips.isUp(.done) || game.fares?.state.gameOver ?? false)
    }
    /// The paint in the air, by its node in the kit.
    func instances() -> [String: InstanceSet] { [PaintTrail.poolName: trail.set] }
    func updateSlides(_ dt: Double) { slides.update(game.traffic.taxi, dt, game.freeDrive?.active() ?? false) }

    /// A drift's kick: harder up a chain, as the plume is. The tier has to be felt, since nothing writes it on screen.
    func driftKick() {
        let taxi = game.traffic.taxi
        let tier = max(0, min(DRIFT_CHAIN.flame.count - 1, taxi.driftTier - 1))
        game.camera.kickShake((0.5 + 0.12 * Double(taxi.kickCharge)) * DRIFT_CHAIN.flame[tier])
        slides.fire(taxi)
    }

    /// The air behind an ejected rider, for the renderer: laid out in the world, a new shape every frame.
    private var streamVersion = 0
    func patches() -> [TaxiPatch] {
        guard let laid = ejector.stream else { return [] }
        streamVersion += 1
        return [TaxiPatch(name: "eject-stream", positions: laid, version: streamVersion)]
    }

    func reset() {
        magnet.reset()
        ejector.reset()
        jet.reset()
        goose.reset()
        squawk.reset()
        oil.reset()
        oilTrails = []
        puddles.update([])
        glove.reset()
        disco.reset()
        siren.reset()
        sirenDrop.reset()
        dog.reset()
        slobber.reset()
        mohawk.reset()
        fez.reset()
        burgerHat.reset()
        game.taxiMesh?.street?.hatUp = 0
        bobbles.reset()
        trail.reset()
    }

    /// `dark`: 0 in full sun to 1 at night or under a storm, for the ball.
    func pose(dark: Double) {
        drops?.materialColor = SIMD3(Float(trail.color.x), Float(trail.color.y), Float(trail.color.z))
        game.taxiMesh?.street?.ink = (trail.color, trail.inkVersion)
        rig.hood = game.crash?.taxiRig.hoodAngle ?? 0
        let taxi = game.traffic.taxi
        game.taxiMesh?.street?.haloOut = game.shopOpen
        game.taxiMesh?.street?.holiday = TaxiMesh.holiday
        game.taxiMesh?.street?.pose(zap: magnet.zap, beam: magnet.beam, sun: game.weather?.look.sunDirection ?? V3(0, 1, 0), dark: max(dark, runningLightsAt(taxi.x, taxi.z)))
        fx?.pose(ejector: ejector, squawk: squawk, disco: disco, slides: slides,
                 oil: (puddles.visible, 0.35 + 0.65 * wSmoothstep(game.weather?.look.sunIntensity ?? 2.6, 0.3, 2.6)), light: sirenDrop)
    }

    // MARK: What it looks, feels and sounds like

    private func listen() {
        let game = self.game
        siren.setWash = { [unowned game] in game.taxiMesh?.parts.paint.setWash($0, $1) }
        siren.onStart = { [unowned game] in game.onSound?(.haptic("siren")) }
        siren.onRun = { [unowned self] in startItem("siren", left: $0) }
        siren.onSpent = { [unowned self] in
            sirenDrop.drop(at: rig.toWorld(rig.beaconRoot), quaternion: rig.pose().quaternion, size: TAXI_SCALE * rig.beaconSize, taxi: self.game.traffic.taxi)
            useItem("siren")
        }
        // main.js `traffic.onTaxiLand`: with the spoiler on, a landing comes down on the drift's first kick.
        game.traffic.onTaxiLand { [unowned self] e in
            let taxi = game.traffic.taxi
            guard owned.level("spoiler") > 0, !(game.fares?.state.gameOver ?? false), !taxi.crashed,
                  let k = landingKick(v: e.v, big: e.big, top: game.freeDrive?.tune.loco ?? boostCruise(), cruise: SPEED) else { return }
            if let drive = game.freeDrive {
                drive.kick(k.seconds, k.speed)
                taxi.v = max(taxi.v, k.speed)
                game.onSound?(.haptic("drift-kick"))
            } else { game.boost.topUp(DRIFT_CHAIN.fuel[0]) }
        }
        // A rider landing on the magnet: a small thump. No sound until there is a recording of one.
        magnet.onSnap.append { [unowned game] at in
            game.fx?.sparks.burst(at.x, at.y, at.z, game.traffic.taxi.yaw + Double.pi, 10, 6, floor: ROAD_Y, tint: MAGNET_SPARK)
            game.camera.kickShake(BUMP_SHAKE * 0.7)
            game.onSound?(.haptic("magnet"))
        }
        // Somebody lands in the seat: a small thump. No sound until there is a recording of one.
        ejector.onSit.append { [unowned game] at in
            game.fx?.dust.burst(at.x, at.z, 0, 5, 0.3, y: at.y - 0.3)
            game.camera.kickShake(BUMP_SHAKE * 0.5)
            game.onSound?(.haptic("fit"))
        }
        // It fires: a ring of smoke and sparks round the bang, a kick, smoke under them, and dust where they go in.
        ejector.onLaunch.append { [unowned game] at in
            game.fx?.dust.burst(at.x, at.z, 0, 22, 0.95, ring: 0.8, linger: 1.1, y: at.y)
            game.fx?.sparks.burst(at.x, at.y + 0.2, at.z, game.traffic.taxi.yaw + Double.pi, 14, 8, floor: ROAD_Y)
            game.camera.kickShake(BUMP_SHAKE * 1.5)
            game.onSound?(.haptic("eject"))
        }
        ejector.onPuff.append { [unowned game] at in game.fx?.dust.burst(at.x, at.z, 0, 1, 0.22, linger: 0.7, y: at.y - 0.4) }
        ejector.onLand.append { [unowned game] at, building in
            game.fx?.dust.burst(at.x, at.z, 0, building ? 16 : 8, building ? 0.7 : 0.4, y: at.y)
        }
        // Silent until there are recordings of a honk and a squawk (docs/audio.md).
        goose.onStun.append { [unowned game] car in
            if let car { game.fx?.dust.burst(car.x, car.z, 0, 10, 0.5) }
            game.camera.kickShake(BUMP_SHAKE)
            game.onSound?(.haptic("honk"))
        }
        // The oil slick: a squeal and rubber from whatever goes round on it, and dust where it stops. The plate and
        // the pour are silent until there are recordings of them.
        oil.onFire.append { [unowned self, unowned game] in startItem("oil"); game.onSound?(.haptic("oil")) }
        oil.onSpent.append { [unowned self] in useItem("oil") }
        oil.onSpin.append { [unowned self, unowned game] car, _ in
            oilTrails.removeAll { $0.car === car }
            if car.isTaxi {
                if let fx = game.fx { oilTrails.append((car, TyreTrail(fx.taxiFx.axles))) }
                game.onSound?(.play("skid", x: nil, z: nil))
                game.camera.kickShake(BUMP_SHAKE)
                game.onSound?(.haptic("uturn"))
            } else {
                oilTrails.append((car, TyreTrail(tyres: OIL_TYRES)))
                game.onSound?(.copSkid(x: car.x, z: car.z))
            }
        }
        oil.onStop.append { [unowned self, unowned game] car in
            oilTrails.removeAll { $0.car === car }
            if !car.isTaxi { game.fx?.dust.burst(car.x, car.z, car.yaw, 10, 0.5) }
        }
        oil.onHit.append { [unowned game] car, at, other in
            let taxi = game.traffic.taxi
            if jsHypot(at.x - taxi.x, at.z - taxi.z) < HEARD_FAR { game.onCrashCue?(.thump(gain: 0.4)) }
            game.fx?.impact.fire(at.x, at.z, 8, size: 0.5, y: ROAD_Y + 1)
            game.fx?.dust.burst(at.x, at.z, 0, 8, 0.5)
            if let other, other !== taxi { game.crash?.carDamage.hit(other, at.x, at.z, closing: 8) }
            game.crash?.carDamage.hit(car, at.x, at.z, closing: 8)
        }
        // A punch is a bump for everything but the HP and the star: the bump's sound, a smaller shake, the
        // dent on the car it lands on, a box truck's load.
        glove.onPunch.append { [unowned game] p in
            game.onCrashCue?(.thump(gain: min(1, 0.45 + p.closing * 0.03)))
            let across = atan2(-p.nz, p.nx)
            if let fx = game.fx {
                // The bump's comic star, small enough that the glove is still the thing you see, on the knuckles.
                fx.impact.fire(p.x, p.z, p.closing, size: 0.62, y: ROAD_Y + 1.25)
                fx.sparks.burst(p.x, ROAD_Y + 0.6, p.z, across, 10, 8)
                fx.dust.burst(p.other.x, p.other.z, across, 8, 0.5)
            }
            game.camera.kickShake((BUMP_SHAKE + p.closing * BUMP_SHAKE_PER_UNIT) * 0.6)
            game.onSound?(.haptic("punch"))
            game.crash?.carDamage.hit(p.other, p.x, p.z, closing: p.closing)
            if p.other.robo, game.flow?.shareOn() == true { game.robotaxis?.disable(p.other) }
            if p.other.isTruck, !p.other.flatbed { _ = game.boxSpill?.hit(p.other, p.closing, p.nx, p.nz) }
        }
        // What becomes of it after that (Tumble.swift): a thump for each corner it lands on, sparks and grit
        // as it skids, and a smaller star for each car it bowls over.
        glove.tumble.onLand.append { [unowned game] car, speed in
            let hard = min(1, speed / 12)
            game.fx?.dust.burst(car.x, car.z, 0, Int(jsRound(5 + 8 * hard)), 0.3 + 0.35 * hard)
            game.camera.kickShake(BUMP_SHAKE * 0.5 * hard)
        }
        glove.tumble.onScrape.append { [unowned game] car, v in
            let way = atan2(-v.z, v.x)
            game.fx?.sparks.burst(car.x, ROAD_Y + 0.15, car.z, way, 2, jsHypot(v.x, v.z) * 0.5)
            game.fx?.dust.burst(car.x, car.z, way, 1, 0.3)
        }
        glove.tumble.onWall.append { [unowned game] _, speed, at in
            game.fx?.dust.burst(at.x, at.z, 0, 8, 0.4, y: ROAD_Y + 0.8)
            game.onCrashCue?(.thump(gain: min(0.6, speed * 0.05)))
        }
        glove.tumble.onBowl.append { [unowned game] other, speed, at in
            game.onCrashCue?(.thump(gain: min(0.8, 0.3 + speed * 0.03)))
            game.fx?.impact.fire(at.x, at.z, speed, size: 0.45, y: ROAD_Y + 1.1)
            game.fx?.sparks.burst(at.x, ROAD_Y + 0.6, at.z, atan2(-at.nz, at.nx), 6, 6)
            game.crash?.carDamage.hit(other, at.x, at.z, closing: speed)
            if other.isTruck, !other.flatbed { _ = game.boxSpill?.hit(other, speed, at.nx, at.nz) }
        }
    }
}
