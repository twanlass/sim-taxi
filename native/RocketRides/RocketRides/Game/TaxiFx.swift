import Foundation
import simd

// main.js's glue between the taxi and its trail effects: the rubber it lays (`layRubber`,
// `stampRearRubber`, `stampAllRubber`, L7411–7531), the sparks off a wall (`freeWallSparks`,
// L7375), the water off wet tyres and the tracks they leave (`wetTyres`, L7570), the pond
// (`pondSplash`, L7641), the dust (`kickDust`, L7682) and what a landing throws (the effects half
// of `traffic.onTaxiLand`, L3424). Pure trigger logic: it reads the taxi `Car` after
// `traffic.update` has settled it and calls into the effect objects. Where main.js plays a sound,
// buzzes or shakes the camera, this calls `onEvent` with the same arguments in the same order.
//
// Called each tick, in main.js's order (L10265–10268):
//   layRubber(car, dt); wetTyres(car); pondSplash(car); kickDust(car)

enum TaxiFxEvent {
    /// `sfx?.play(name, {gain, rate})`.
    case sfx(String, gain: Double?, rate: Double?)
    /// `haptic(name)`.
    case haptic(String)
    /// `controller.kickShake(amount)`.
    case shake(Double)
    /// `blast.shock(x, z, {y, tint: PALETTE.landRing, yaw, speed})` (game/blast.js, not in this slice).
    case shock(x: Double, z: Double, y: Double, yaw: Double, speed: Double)
}

/// `props.pond` (city/pond.js): a round pond or, by default, the rounded-rectangle rink shape.
struct PondShape {
    var shape: String?
    var x: Double, z: Double, r: Double, hx: Double, hz: Double, rc: Double
    init?(_ s: AmbientSection) {
        guard s.exists else { return nil }
        shape = s["shape"].exists ? s["shape"].string : nil
        x = s["x"].num; z = s["z"].num; r = s["r"].num; hx = s["hx"].num; hz = s["hz"].num; rc = s["rc"].num
    }
}
/// Signed distance from (x, z) to the pond's outline: negative inside, in world units.
func pondDist(_ pond: PondShape, _ x: Double, _ z: Double) -> Double {
    if pond.shape != "rink" { return hypot(x - pond.x, z - pond.z) - pond.r }
    return roundRectDist(x - pond.x, z - pond.z, pond.hx, pond.hz, pond.rc)
}

private let LAUNCH_SKID_TIME = 0.5
private let BRAKE_SKID_V = 2.5
// Free driving's own rubber and wall contact.
private let FREE_SKID_SLIP = 2.5
private let FREE_DRIFT_BUZZ = 0.48
private let FREE_SCRAPE_V = 2.0
private let FREE_BUMP_V = 7.0
private let FREE_SPARK_RATE = 36.0
private let FREE_SPARK_MIN_V = 3.0
private let FREE_SPARK_FULL_V = 14.0
private let FREE_SPARK_Y = 0.6
private let BUMP_SHAKE = 0.35
private let BUMP_SHAKE_PER_UNIT = 0.03
// Wet tyres.
private let WET_DUST_OFF = 0.25     // ground this wet throws water rather than dust
private let SPRAY_MIN_V = 3.0       // below this a tyre rolls through the water rather than throwing it
private let SPRAY_STEP = 0.55       // units between stamps; per tyre
private let TRACK_STEP = 0.42       // the rubber's spacing, so the streaks blend the same way
private let TREAD_DRY = 14.0        // units of dry road that take the treads' water down by e
// The pond.
private let POND_IN = 0.4
private let POND_SPLASH_STEP = 0.6
private let POND_SPLASH_STEP_PER_V = 0.03
private let POND_SPLASH_MIN_V = 1.0
private let POND_SPLASH_MAX = 1.5
private let POND_ENTRY: [Double] = [2, 5]
// The lawn (main.js `turfTyres`). `TURF` is on by default (`?turf=classic` is not ported).
private let TURF_MIN_V = 1.5
private let TURF_STEP = 0.5
private let TURF_STEP_PER_V = 0.03
private let TURF_TRACK_STEP = 0.42
private let TURF_SNOW_OFF = 0.3
private let MUD_WIPE = 9.0
private let LAWN_ROUGH = 2.2
private let LAWN_Y = KERB_H + 0.01
private let TURF_MARK_Y = LAWN_Y + 0.025
private let MUD_ROAD_Y = 0.04
private let MUD_PAVE_Y = KERB_H + 0.045

final class TaxiFx {
    let skids: SkidMarks, wetTracks: SkidMarks, turfTracks: SkidMarks
    let dust: Dust, spray: Spray, sparks: Sparks, turf: Turf
    let axles: TaxiAxles
    private let TRACK_DARK: V3, TRACK_SHEEN: V3
    private let TURF_TRACK: V3, TURF_MUD: V3, MUD_TRACK: V3, TURF_DUST: V3
    /// main.js `onGrass` (ambient.json `turf`); nil on a file baked before the lawns were, which
    /// drives a lawn as tarmac.
    let lawn: LawnMap?
    private let POND_WATER_Y: Double
    /// `props.pond`, or nil when the city has none or it is frozen (Snow Day's rink).
    var pond: PondShape?
    /// `freeDrive?.active()`.
    var freeDriveActive: () -> Bool = { true }
    /// `groundWetAt(x, z)`: `squall.wetAt` on the default path (set by `Game`).
    var groundWetAt: (Double, Double) -> Double = { _, _ in 0 }
    /// `snow.state.level`, 0 with no snow (set by `Game`).
    var snowLevel: () -> Double = { 0 }
    /// `freeDrive.collider.onRoad(x, z)`: where the treads' mud lies, road or pavement.
    var onRoad: (Double, Double) -> Bool = { _, _ in true }
    var onEvent: (TaxiFxEvent) -> Void = { _ in }

    // main.js's module state.
    var lastSkidAt = 0.0
    /// Set to `LAUNCH_SKID_TIME` by a Loco launch (`kickLocoMode`, L6851) and to at least
    /// `FISHTAIL_TIME` by the race's fishtail (L3787): `launch()` / `fishtail()` below.
    var launchSkidT = 0.0
    var wasSliding = false
    var freeDriftWas = false, freeUturnWas = false
    var freeDriftBuzz = 0.0
    var freeSparkOwed = 0.0
    var lastDustAt = 0.0
    var roadWet = 0.0, tyreWet = 0.0
    var lastSprayAt = 0.0, lastTrackAt = 0.0, lastTyreAt = 0.0
    var inPond = false
    var lastPondAt = 0.0
    var tyreMud = 0.0
    var onLawnNow = false
    var lastTurfAt = 0.0, lastTurfTrackAt = 0.0, lastMudAt = 0.0
    let spinTrail: TyreTrail

    /// `skids` is `createSkidMarks(scene)`, `wetTracks` the wet pool (L4454–4460); `section` is
    /// ambient.json's `taxifx`.
    init(skids: SkidMarks, wetTracks: SkidMarks, turfTracks: SkidMarks, dust: Dust, spray: Spray, sparks: Sparks, turf: Turf, ambient: AmbientData) {
        self.skids = skids; self.wetTracks = wetTracks; self.turfTracks = turfTracks
        self.dust = dust; self.spray = spray; self.sparks = sparks; self.turf = turf
        lawn = LawnMap(ambient.section("turf"))
        TURF_TRACK = ambient.color("turfTrack")
        TURF_MUD = ambient.color("turfMud")
        MUD_TRACK = ambient.color("mudTrack")
        TURF_DUST = ambient.color("turfDust")
        let section = ambient.section("taxifx")
        axles = TaxiAxles(section)
        POND_WATER_Y = section["POND_WATER_Y"].num
        pond = PondShape(section["pond"])
        TRACK_DARK = ambient.color("wetTrack")
        TRACK_SHEEN = ambient.color("wetSheen")
        spinTrail = TyreTrail(axles)
    }
    /// The two pools as main.js builds them.
    static func makeSkids(_ ambient: AmbientData) -> (skids: SkidMarks, wetTracks: SkidMarks) {
        (SkidMarks(tint: ambient.color("skidRubber")),
         SkidMarks(tint: ambient.color("wetTrack"), max: 512, life: 2.8, alpha: 0.5, width: 0.55, name: "wet-tracks"))
    }

    /// main.js's third pool: the ruts on a lawn and the mud off it (`turfTracks`).
    static func makeTurfTracks(_ ambient: AmbientData) -> SkidMarks {
        SkidMarks(tint: ambient.color("turfTrack"), max: 640, life: 6, alpha: 0.65, width: 0.7, name: "turf-tracks")
    }

    /// The mark pools, by node name (`skid-marks`, `wet-tracks`, `turf-tracks`).
    func geometries() -> [String: DynamicGeometry] {
        skids.geometries().merging(wetTracks.geometries()) { a, _ in a }.merging(turfTracks.geometries()) { a, _ in a }
    }

    func onGrass(_ x: Double, _ z: Double) -> Bool { lawn?.onGrass(x, z) ?? false }

    private func sfx(_ name: String, gain: Double? = nil, rate: Double? = nil) { onEvent(.sfx(name, gain: gain, rate: rate)) }
    private func haptic(_ name: String) { onEvent(.haptic(name)) }

    /// Sparks where the taxi is against a wall: a shower on the hit, a stream while it scrapes.
    func freeWallSparks(_ car: Car, _ hit: Double, _ dt: Double) {
        // `WALL_SPARKS` is on by default (`?wallsparks=classic` is not ported).
        let c = freeDriveActive() ? car.freeContact : nil
        guard let c, c.kind != "edge" else { freeSparkOwed = 0; return }
        if c.kind == "tree" {
            freeSparkOwed = 0
            if hit >= FREE_BUMP_V {
                sfx("bump", gain: min(1, 0.3 + hit * 0.04))
                onEvent(.shake(BUMP_SHAKE + hit * BUMP_SHAKE_PER_UNIT))
            }
            return
        }
        // The graveyard's stone wall (`breakables`): no sparks, which read as cartoon on stone (Tyler,
        // 2026-12-22): a puff of its dust on a hit, and the thump of a hard one.
        if c.kind == "wall" {
            freeSparkOwed = 0
            if hit >= FREE_SCRAPE_V { dust.burst(c.x, c.z, atan2(-c.nz, c.nx), 4 + Int(jsRound(hit * 0.4)), 0.4) }
            if hit >= FREE_BUMP_V {
                sfx("bump", gain: min(1, 0.3 + hit * 0.04))
                onEvent(.shake(BUMP_SHAKE + hit * BUMP_SHAKE_PER_UNIT))
            }
            return
        }
        let floor = ROAD_Y + car.kerbLift
        let y = floor + FREE_SPARK_Y
        if hit >= FREE_SCRAPE_V {
            let normalYaw = atan2(-c.nz, c.nx)
            let count = Int(min(16, 5 + jsRound(hit * 0.8)))
            sparks.burst(c.x, y, c.z, normalYaw + Double.pi / 2, count, 0, floor: floor)
            sparks.burst(c.x, y, c.z, normalYaw - Double.pi / 2, count, 0, floor: floor)
            if hit >= FREE_BUMP_V {
                sfx("bump", gain: min(1, 0.3 + hit * 0.04))
                onEvent(.shake(BUMP_SHAKE + hit * BUMP_SHAKE_PER_UNIT))
            }
        }
        if c.along < FREE_SPARK_MIN_V { freeSparkOwed = 0; return }
        freeSparkOwed += FREE_SPARK_RATE * min(1, (c.along - FREE_SPARK_MIN_V) / (FREE_SPARK_FULL_V - FREE_SPARK_MIN_V)) * dt
        let n = freeSparkOwed.rounded(.down)
        if n <= 0 { return }
        freeSparkOwed -= n
        let travel = car.v < 0 ? car.yaw + Double.pi : car.yaw
        sparks.burst(c.x, y, c.z, travel, Int(n), c.along, reach: 0.8, floor: floor)
    }

    /// One pair of marks under the rear wheels, at the car's current pose.
    func stampRearRubber(_ car: Car) {
        let fx = cos(car.yaw)
        let fz = -sin(car.yaw)
        let rx = sin(car.yaw)
        let rz = cos(car.yaw)
        for side in [-1.0, 1.0] {
            skids.add(car.x - fx * 1.2 + rx * side * 1.04, car.z - fz * 1.2 + rz * side * 1.04, car.yaw)
        }
    }

    /// All four, for the brake: a car standing on its brakes has locked the front pair too. Off the
    /// anchors the wheels are built at, rather than the hand-typed 1.2/1.04 above.
    func stampAllRubber(_ car: Car) {
        let fx = cos(car.yaw)
        let fz = -sin(car.yaw)
        let rx = sin(car.yaw)
        let rz = cos(car.yaw)
        stampRearRubber(car)
        for side in [-1.0, 1.0] {
            skids.add(car.x + fx * axles.frontAxleFwd + rx * side * axles.frontTrack,
                      car.z + fz * axles.frontAxleFwd + rz * side * axles.frontTrack, car.yaw)
        }
    }

    /// The rubber half of `kickLocoMode` (L6850): one pair on the frame the button goes down, so a
    /// standing start still leaves a patch, and the launch window opens.
    func launch(_ car: Car) {
        stampRearRubber(car)
        launchSkidT = LAUNCH_SKID_TIME
    }
    /// The race's fishtail (L3780): the squeal and a patch of rubber, the window held open.
    func fishtail(_ car: Car) {
        haptic("snap")
        sfx("skid")
        stampRearRubber(car)
        launchSkidT = max(launchSkidT, FISHTAIL_TIME)
    }

    func layRubber(_ car: Car, _ dt: Double) {
        if car.uturn?.kind == "spin" {
            spinTrail.update(x: car.x, z: car.z, yaw: car.yaw) { x, z, yaw, strength in skids.add(x, z, yaw, strength) }
            lastSkidAt = car.travelled
            return
        }
        spinTrail.reset()
        if launchSkidT > 0 { launchSkidT = max(0, launchSkidT - dt) }

        // `car.state == "turn"` includes going straight through a junction: a real turn is dOut != d.
        let cornering = car.boost
            && car.state == "turn"
            && car.dOut != car.d
            && min(car.turnT, 1) * car.turnLen > car.leadIn

        let launching = car.boost && launchSkidT > 0

        let swapping = laysPassRubber(car)

        let skidding = (car.braking && car.v > BRAKE_SKID_V) || (driftHolds(car) && car.drift!.phase != "carry")

        let freeSliding = freeDriveActive() && !car.staged
            && (car.freeDrift || abs(car.freeSlip) > FREE_SKID_SLIP)
        if car.freeDrift && !freeDriftWas {
            sfx("skid")
            haptic("drift")
            freeDriftBuzz = FREE_DRIFT_BUZZ
        } else if car.freeDrift {
            freeDriftBuzz -= dt
            if freeDriftBuzz <= 0 {
                haptic("drift")
                freeDriftBuzz = FREE_DRIFT_BUZZ
            }
        }
        freeDriftWas = car.freeDrift
        if car.freeUturn && !freeUturnWas {
            sfx("skid")
            haptic("uturn")
            stampAllRubber(car)
        }
        freeUturnWas = car.freeUturn
        let wallHit = freeDriveActive() ? car.freeWallHit : 0
        if wallHit >= FREE_BUMP_V { haptic("bump") } else if wallHit >= FREE_SCRAPE_V { haptic("scrape") }
        freeWallSparks(car, wallHit, dt)

        let sliding = (cornering || swapping || (freeSliding && !car.freeDrift)) && !driftHolds(car)
        if sliding && !wasSliding { sfx("skid") }
        wasSliding = sliding

        if !cornering && !launching && !swapping && !skidding && !freeSliding { lastSkidAt = car.travelled; return }
        if car.travelled - lastSkidAt < 0.42 { return }
        lastSkidAt = car.travelled

        if skidding { stampAllRubber(car) } else { stampRearRubber(car) }
    }

    /// Water off the rear tyres on a wet road, and the tracks wet treads leave on the dry road after.
    /// `WET_TYRES` is `{spray: true, tracks: true}` by default (`?wet=` is not ported).
    func wetTyres(_ car: Car) {
        roadWet = groundWetAt(car.x, car.z)
        let moved = car.travelled - lastTyreAt
        lastTyreAt = car.travelled
        tyreWet = roadWet >= tyreWet ? roadWet : tyreWet * exp(-max(0, moved) / TREAD_DRY)

        let fx = cos(car.yaw), fz = -sin(car.yaw)
        let rx = sin(car.yaw), rz = cos(car.yaw)
        let y = deckHeightAt(car.x, car.z).y

        if roadWet > 0.15 && car.v > SPRAY_MIN_V {
            if car.travelled - lastSprayAt >= SPRAY_STEP {
                lastSprayAt = car.travelled
                let pace = threeClamp((car.v - SPRAY_MIN_V) / 14, 0, 1)
                let amount = min(1, roadWet * 1.25) * (0.25 + 0.75 * pace) * (car.boost ? 1.25 : 1)
                for side in [-1.0, 1.0] {
                    spray.add(car.x - fx * axles.rearAxleBack + rx * side * axles.rearTrack,
                              car.z - fz * axles.rearAxleBack + rz * side * axles.rearTrack,
                              car.yaw, car.v, min(1, amount), side, 0.25 + y)
                }
            }
        } else {
            lastSprayAt = car.travelled
        }

        if tyreWet > 0.08 && car.v > 0.5 {
            if car.travelled - lastTrackAt >= TRACK_STEP {
                lastTrackAt = car.travelled
                let strength = min(1, tyreWet * 1.4)
                let hue = colorLerp(TRACK_DARK, TRACK_SHEEN, threeSmoothstep(roadWet, 0.1, 0.45))
                for side in [-1.0, 1.0] {
                    wetTracks.add(car.x - fx * axles.rearAxleBack + rx * side * axles.rearTrack,
                                  car.z - fz * axles.rearAxleBack + rz * side * axles.rearTrack,
                                  car.yaw, strength, colour: hue)
                }
            }
        } else {
            lastTrackAt = car.travelled
        }
    }

    /// Driving through the pond: plumes off all four wheels on the way in, a rear pair as it goes,
    /// wet treads on the way out. `POND_SPLASH` is on by default (`?pondsplash=classic` not ported).
    func pondSplash(_ car: Car) {
        let live = pond != nil && freeDriveActive() && !car.staged
        let now = live && pondDist(pond!, car.x, car.z) < -POND_IN
        if !now {
            if inPond { tyreWet = 1 }
            inPond = false
            return
        }
        roadWet = 1
        let speed = abs(car.v)
        let fx = cos(car.yaw), fz = -sin(car.yaw)
        let rx = sin(car.yaw), rz = cos(car.yaw)
        let pace = threeClamp((speed - POND_SPLASH_MIN_V) / 15, 0, 1)
        if !inPond {
            inPond = true
            lastPondAt = car.travelled
            if speed >= POND_SPLASH_MIN_V {
                let plumes = Int(jsRound(POND_ENTRY[0] + (POND_ENTRY[1] - POND_ENTRY[0]) * pace))
                for (along, track) in [(axles.frontAxleFwd, axles.frontTrack), (-axles.rearAxleBack, axles.rearTrack)] {
                    for side in [-1.0, 1.0] {
                        let x = car.x + fx * along + rx * side * track
                        let z = car.z + fz * along + rz * side * track
                        for _ in 0..<plumes { spray.add(x, z, car.yaw, car.v, POND_SPLASH_MAX, side, POND_WATER_Y) }
                    }
                }
            }
            return
        }
        if speed < POND_SPLASH_MIN_V { lastPondAt = car.travelled; return }
        if abs(car.travelled - lastPondAt) < POND_SPLASH_STEP + POND_SPLASH_STEP_PER_V * speed { return }
        lastPondAt = car.travelled
        let amount = POND_SPLASH_MAX * (0.25 + 0.75 * pace)
        for side in [-1.0, 1.0] {
            spray.add(car.x - fx * axles.rearAxleBack + rx * side * axles.rearTrack,
                      car.z - fz * axles.rearAxleBack + rz * side * axles.rearTrack, car.yaw, car.v, amount, side, POND_WATER_Y)
        }
    }

    /// Dust off the rear tyres while the taxi boosts, brakes or slides a U-turn, on a road dry
    /// enough to raise it.
    /// The tyres on a lawn (main.js `turfTyres`): ruts behind the rear tyres (all four through a
    /// slide), clods and clippings off the rears (Game/Turf.swift), mud printed onto the road off it
    /// (`tyreMud`), and the road bumps closer and harder (`car.rough`). Not in snow deeper than
    /// `TURF_SNOW_OFF`, not airborne, not on the rails.
    func turfTyres(_ car: Car) {
        let live = freeDriveActive() && !car.staged && !car.crashed
            && !(snowLevel() > TURF_SNOW_OFF) && airborneHeight(car) < 0.05
        let fx = cos(car.yaw), fz = -sin(car.yaw)
        let rx = sin(car.yaw), rz = cos(car.yaw)
        let rearX = car.x - fx * axles.rearAxleBack, rearZ = car.z - fz * axles.rearAxleBack
        let lawnL = live && onGrass(rearX - rx * axles.rearTrack, rearZ - rz * axles.rearTrack)
        let lawnR = live && onGrass(rearX + rx * axles.rearTrack, rearZ + rz * axles.rearTrack)
        let moved = car.travelled - lastMudAt
        lastMudAt = car.travelled
        onLawnNow = lawnL || lawnR || (live && onGrass(car.x, car.z))
        car.rough = onLawnNow ? LAWN_ROUGH : 1
        tyreMud = onLawnNow ? 1 : tyreMud * exp(-max(0, moved) / MUD_WIPE)
        if !live { tyreMud = 0 }

        let speed = abs(car.v)
        if !live || speed < 0.5 { lastTurfAt = car.travelled; lastTurfTrackAt = car.travelled; return }
        let wet = min(1, groundWetAt(car.x, car.z) * 1.3)
        let sliding = car.freeDrift || abs(car.freeSlip) > FREE_SKID_SLIP || car.freeUturn
        let locked = car.braking && speed > BRAKE_SKID_V
        let pace = threeClamp((speed - TURF_MIN_V) / 14, 0, 1)
        let push = (car.boost ? 1.3 : 1) * (sliding ? 1.5 : 1) * (locked ? 1.3 : 1)
        let work = pace * push

        if abs(car.travelled - lastTurfTrackAt) >= TURF_TRACK_STEP {
            lastTurfTrackAt = car.travelled
            let strength = min(1, 0.5 + 0.4 * work + 0.2 * wet)
            let hue = colorLerp(TURF_TRACK, TURF_MUD, 0.5 * wet)
            let wheels = sliding || locked
                ? [(axles.frontAxleFwd, axles.frontTrack), (-axles.rearAxleBack, axles.rearTrack)]
                : [(-axles.rearAxleBack, axles.rearTrack)]
            for (along, track) in wheels {
                for side in [-1.0, 1.0] {
                    let x = car.x + fx * along + rx * side * track
                    let z = car.z + fz * along + rz * side * track
                    if onGrass(x, z) {
                        turfTracks.add(x, z, car.yaw, strength, colour: hue, y: TURF_MARK_Y)
                    } else if tyreMud > 0.06 && along < 0 {
                        let y = onRoad(x, z) ? MUD_ROAD_Y : MUD_PAVE_Y
                        turfTracks.add(x, z, car.yaw, min(1, tyreMud * 1.2), colour: MUD_TRACK, y: y)
                    }
                }
            }
        }

        if speed < TURF_MIN_V || !(lawnL || lawnR) { lastTurfAt = car.travelled; return }
        if abs(car.travelled - lastTurfAt) < TURF_STEP + TURF_STEP_PER_V * speed { return }
        lastTurfAt = car.travelled
        let amount = (0.2 + 0.8 * pace) * push
        for side in [-1.0, 1.0] {
            if !(side < 0 ? lawnL : lawnR) { continue }
            turf.add(rearX + rx * side * axles.rearTrack, rearZ + rz * side * axles.rearTrack,
                     car.yaw, car.v, amount, side, LAWN_Y, wet)
        }
    }

    func kickDust(_ car: Car) {
        // A wet lawn throws mud, not dust, as a wet road throws water (`turfTyres`).
        let wetOut = roadWet > WET_DUST_OFF || (onLawnNow && groundWetAt(car.x, car.z) > WET_DUST_OFF)
        let sliding = car.uturn?.sp != nil
        if (!car.boost && !car.braking && !sliding) || car.v < 2 || wetOut { lastDustAt = car.travelled; return }
        if car.travelled - lastDustAt < 0.47 { return }
        lastDustAt = car.travelled
        let fx = cos(car.yaw)
        let fz = -sin(car.yaw)
        let rx = sin(car.yaw)
        let rz = cos(car.yaw)
        // Off a lawn the dust is the soil's, a kerb up (`turfTyres`).
        for side in [-1.0, 1.0] {
            dust.add(car.x - fx * axles.rearAxleBack + rx * side * axles.rearTrack,
                     car.z - fz * axles.rearAxleBack + rz * side * axles.rearTrack, car.yaw, 1, 0.35,
                     tint: onLawnNow ? TURF_DUST : nil, y: onLawnNow ? DUST_ROAD_Y + LAWN_Y : DUST_ROAD_Y)
        }
    }

    /// What a landing throws: the effects half of `traffic.onTaxiLand` (L3424). The re-route, the
    /// combos, the fuel fly and the crush bookkeeping in that callback are the game's, not ported.
    func landed(x: Double, z: Double, yaw: Double, v: Double, deck: Double, big: Bool) {
        let hit = max(0, min(1, (v - SPEED) / max(1e-6, boostCruise() - SPEED)))
        if big {
            onEvent(.shake(1.6))
            haptic("land-big")
            sfx("land", gain: 1)
            sfx("crash", gain: 0.35, rate: 0.7)
            dust.burst(x, z, yaw, 30, 1.2, ring: 2.2, linger: 1.3, y: DUST_ROAD_Y + deck)
            onEvent(.shock(x: x, z: z, y: deck, yaw: yaw, speed: v))
        } else {
            onEvent(.shake(0.7 + hit * 0.3))
            haptic("land")
            sfx("land", gain: 0.7 + hit * 0.3)
        }
        dust.burst(x, z, yaw, 14 + Int(jsRound(hit * 6)), 0.7 + hit * 0.25, y: DUST_ROAD_Y + deck)
        let fx = cos(yaw)
        let fz = -sin(yaw)
        let rx = sin(yaw)
        let rz = cos(yaw)
        let perWheel = big ? 12 : 4 + Int(jsRound(hit * 2))
        for (along, track) in [(axles.frontAxleFwd, axles.frontTrack), (-axles.rearAxleBack, axles.rearTrack)] {
            for side in [-1.0, 1.0] {
                sparks.burst(x + fx * along + rx * side * track, ROAD_Y + deck, z + fz * along + rz * side * track, yaw, perWheel, v)
            }
        }
    }
}
