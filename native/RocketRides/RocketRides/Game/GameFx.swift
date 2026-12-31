import Foundation
import simd

/// The taxi's trail and the city's ambient motion, built and ticked as main.js does (Data/ambient.json).
/// One owner for the lot, so Game.swift's tick reads in main.js's order without twenty optionals.
final class GameFx {
    let ambient: AmbientData
    let skids: SkidMarks, wetTracks: SkidMarks, turfTracks: SkidMarks
    let dust: Dust, spray: Spray, sparks: Sparks, flames: Flames, turf: Turf
    let taxiFx: TaxiFx
    let locoFlame: LocoFlame
    /// The street racer's plume (main.js L3026 `racerFlame`): off an ordinary car body, so the pipe
    /// is at the back of CAR_LEN. Ticked by the story (`StoryWire.streetFx`), drawn here.
    let racerFlame: LocoFlame
    /// The wind off the taxi through Big Air; nil under `-airtrails classic`.
    let airTrails: AirTrails? = UserDefaults.standard.string(forKey: "airtrails") == "classic" ? nil : AirTrails()
    let impact = Impact()
    let glint: Glint
    /// game/repairfx.js (main.js L2968): built by `Game` once the garage's site is known, and handed
    /// to the opening as its `workshop`.
    var repairFx: RepairFx?
    let clouds: Clouds
    let flyover: Flyover
    let chopper: Chopper
    let crane: Crane?
    let flag = CityFlag()
    let burger: BurgerJoint?, vet: VetClinic?, garage: Garage?, graveyard: Graveyard?
    /// The gas station's pylon, which the free-driven taxi goes through and sets leaning.
    let gasSign: GasSign?
    let manholeSteam: ManholeSteam?
    let burgerSmoke: VentSmoke?
    /// `CLOUDS_CLASSIC` (game/clouds.js): the clouds round the island, put away by default. `-clouds classic` flies them.
    let cloudsFlown = UserDefaults.standard.string(forKey: "clouds") == "classic"
    let leaves: Leaves
    let treeSway = TreeSway()
    /// `-treekick <s>`: the crowns shake every `s` seconds, as if a big tree had been hit, for a drive
    /// that never leaves the road (docs/native.md, "The picture froze and the game went on").
    private let kickEvery = UserDefaults.standard.double(forKey: "treekick")
    private var kickIn = 0.0
    private func shakeOnCue(_ dt: Double) {
        guard kickEvery > 0 else { return }
        if kickIn == 0 { kickIn = kickEvery }
        kickIn -= dt
        guard kickIn <= 0 else { return }
        kickIn = kickEvery
        treeSway.kick(0, 0, 1, 0)
        print("[tree] kicked")
    }
    let foliage: Foliage
    /// Shake the camera by this much: the taxi's effects ask (main.js `controller.kickShake`).
    var onShake: (Double) -> Void = { _ in }

    init(url: URL, citySeed: Int, runSeed: Int) throws {
        let a = try AmbientData(url)
        ambient = a
        (skids, wetTracks) = TaxiFx.makeSkids(a)
        let d = Dust(rng: Rng(citySeed + 77), wreckSmoke: a.color("wreckSmoke"))
        dust = d
        spray = Spray(rng: Rng(citySeed + 78))
        turf = Turf(rng: Rng(citySeed + 79), palette: a)
        turfTracks = TaxiFx.makeTurfTracks(a)
        sparks = Sparks(rng: Rng(runSeed + 134), palette: a)
        flames = Flames(rng: Rng(runSeed + 133))
        taxiFx = TaxiFx(skids: skids, wetTracks: wetTracks, turfTracks: turfTracks, dust: dust, spray: spray, sparks: sparks, turf: turf, ambient: a)
        locoFlame = LocoFlame(palette: a)
        racerFlame = LocoFlame(palette: a, back: (CAR_LEN / 2 + 0.05) * CAR_SCALE, name: "racer-flame")
        glint = Glint(color: a.color("glint"))
        clouds = Clouds(a.section("clouds"))
        flyover = Flyover(rng: Rng(runSeed + 155))
        let padR = a.section("chopper")["pad"]["r"].num
        // main.js L3109-3120.
        chopper = Chopper(rng: Rng(runSeed + 233), section: a.section("chopper"), onWash: { x, z, y, yaw, power, count, startSize in
            if count > 1 {
                if let startSize { d.burst(x, z, yaw, count, power, ring: padR * 0.8, linger: 1.25, startSize: startSize, y: y) }
                else { d.burst(x, z, yaw, count, power, ring: padR * 0.8, linger: 1.25, y: y) }
            }
            else { d.add(x, z, yaw, power, 0.3, tint: nil, y: y) }
        })
        crane = Crane(site: a.section("crane"), rng: Rng(runSeed + 547))
        let signs = a.section("signs")
        burger = BurgerJoint(signs["burger"])
        gasSign = GasSign(signs["gasSign"])
        vet = VetClinic(signs["vet"])
        garage = Garage(signs["garage"], depotNeon: a.color("depotNeon"))
        graveyard = Graveyard(signs["graveyard"])
        manholeSteam = ManholeSteam(site: a.section("manholesteam"), rng: Rng(citySeed + 194), steam: a.color("steam"))
        burgerSmoke = VentSmoke(signs["burger"], wind: manholeSteam?.wind ?? 1)
        leaves = Leaves(rng: Rng(runSeed + 337), section: a.section("leaves"), squall: nil, burstRng: Rng(runSeed + 383))
        foliage = Foliage(a)
        foliage.dust = { [unowned self] x, z, yaw, count, power in self.dust.burst(x, z, yaw, count, power) }
        foliage.kickShake = { [unowned self] k in self.onShake(k) }
        taxiFx.onEvent = { [unowned self] e in if case .shake(let k) = e { self.onShake(k) } }
    }

    /// main.js L9372-9446: the pools and the ambient things, before the taxi moves.
    func updateEarly(_ dt: Double, taxi: Car, taxiWorld: M4, free: Bool, dark: Double) {
        skids.update(dt); wetTracks.update(dt); turfTracks.update(dt)
        dust.update(dt); spray.update(dt); turf.update(dt); flames.update(dt); sparks.update(dt)
        repairFx?.update(dt)                            // L9397
        glint.update(dt, taxiWorld: taxiWorld)
        flyover.update(dt)
        chopper.update(dt)
        if cloudsFlown { clouds.update(dt) }
        foliage.driveThroughFoliage(car: taxi, active: free, leaves: leaves, treeSway: treeSway)
        gasSign?.driveThrough(car: taxi, active: free, bodyR: foliage.bodyR)
        gasSign?.update(dt)
        treeSway.update(dt)
        shakeOnCue(dt)
        leaves.update(dt)
        burger?.update(dt)
        vet?.update(dt)
        flag.update(dt)
        crane?.update(dt)
        manholeSteam?.update(dt, XZ(x: taxi.x, z: taxi.z), dark)
        burgerSmoke?.update(dt, dark)
        garage?.update(dt)
        graveyard?.update(dt, dark)
    }

    /// main.js L9638 and L10265-10276: what is pinned to the car's position this frame, after it moved.
    func updateLate(_ dt: Double, taxi: Car, boosting: Bool, clock: Double) {
        impact.update(dt)
        taxiFx.layRubber(taxi, dt)
        taxiFx.wetTyres(taxi)
        taxiFx.pondSplash(taxi)
        taxiFx.turfTyres(taxi)
        taxiFx.kickDust(taxi)
        let tier = max(0, taxi.driftTier - 1)
        locoFlame.update(dt, taxi, boosting, taxi.drift?.phase == "carry" || taxi.freeKick > 0, DRIFT_CHAIN.flame[tier], Double(tier))
        airTrails?.update(clock, taxi)
    }

    /// The pools' nodes are shown once (`pose`).
    private var poolsShown = false

    func pose(kit: Kit) {
        if !poolsShown {
            // The pools were baked hidden: util/emptypools.js `skipWhenEmpty` hides a pool with no
            // live slot, and the bake caught them empty, so they never drew here, however much the
            // game filled them (the opening's kerb dust, a landing's ring, the wreck's collar). The
            // renderer already skips a pool whose count is 0, which is the web's skip. The snowplow's
            // spray is a second createDust, `plow-spray` (main.js L2831): Game/SnowDay.swift's.
            for name in [Dust.poolName, Spray.poolName, Turf.poolName, "sparks", "flames", "leaves"] { kit.node(name)?.visible = true }
            poolsShown = true
        }
        locoFlame.pose(kit: kit)
        racerFlame.pose(kit: kit)
        airTrails?.pose(kit: kit)
        impact.pose(kit: kit)
        glint.pose(kit: kit)
        if let r = repairFx {
            for n in [r.pool, r.gap] {
                guard let k = kit.node(n.name) else { continue }
                k.visible = n.visible
                // Additive and vertex-coloured, as the bake carries them (blending 2, vertexColors);
                // the web's `material.opacity` is the arc's level, and the bake caught it at 0, so it
                // goes in as the material's own opacity rather than a multiplier of nothing.
                k.materialOpacity = Float(n.opacity)
            }
        }
        if cloudsFlown { clouds.pose(kit: kit) } else { kit.node("clouds")?.visible = false }
        flyover.pose(kit: kit)
        chopper.pose(kit: kit)
        crane?.pose(kit: kit)
        burger?.pose(kit: kit); gasSign?.pose(kit: kit); vet?.pose(kit: kit); garage?.pose(kit: kit); graveyard?.pose(kit: kit)
        manholeSteam?.pose(kit: kit)
        burgerSmoke?.pose(kit: kit)
    }

    /// The kit names these pose, fill or rewrite. A name missing here means a kit baked before the web
    /// gained it: `tools/kit.mjs` again. (Tube man, chopper and crane are absent on cities without them.)
    static let kitNames = ["clouds", "plane", "plane-trails", "helicopter", "impact-spin", "burger-sign", "burger-smoke",
                           "garage-sign-pivot", "garage-exit-lamp", "graveyard-mist", "vet-dog-head",
                           "dust", "spray", "sparks", "flames", "leaves", "skid-marks", "wet-tracks",
                           "turf", "turf-tracks"]
    func missing(kit: Kit) -> [String] { GameFx.kitNames.filter { kit.node($0) == nil } }

    func instances() -> [String: InstanceSet] {
        var out: [String: InstanceSet] = [:]
        for part in [dust.instances(), spray.instances(), turf.instances(), sparks.instances(), flames.instances(), leaves.instances()] {
            out.merge(part) { a, _ in a }
        }
        return out
    }

    func geometries() -> [String: DynamicGeometry] {
        var out = taxiFx.geometries().merging(flyover.geometries()) { a, _ in a }
        if let airTrails { out.merge(airTrails.geometries()) { a, _ in a } }
        return out
    }
}
