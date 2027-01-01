import Foundation

// main.js's sound glue, in one place: what each game event plays (and the haptic main.js fires at
// the same site, where the pairing is unconditional), the placed sounds' distance and pan, the
// siren's level, the city's one-shots read off each system's own counters, and the per-frame call.
//
// Foundation only. It owns an `Sfx` and is handed closures for everything it cannot know: the
// haptic engine (`Haptics.shared.tap` on the phone), the camera's projection, the listener.
//
// Line numbers are src/main.js at the commit this was ported from (see docs/native.md's ledger).

/// The game's sound, as the app shell drives it.
final class GameAudio {
    let sfx: Sfx

    /// `haptic(name)`: `Haptics.shared.tap` on the phone. Does nothing until set.
    var haptic: (String) -> Void = { _ in }
    /// `Math.random()`, for the two pitch spreads main.js draws (a roadwork bump, a cop's squeal).
    var random: () -> Double = { Double.random(in: 0..<1) }
    /// The listener: `controller.state.target`, the middle of the screen on the ground. **Not the
    /// taxi** (Tyler, October 2026): the player pans away to look at things, and panning over to the
    /// court should bring the court up. The camera follows the taxi while nobody is panning, so in
    /// play the two are nearly the same point.
    var ear: () -> (x: Double, z: Double) = { (0, 0) }
    /// A world point's x in normalised device coordinates (-1 at the left edge of the screen, 1 at
    /// the right): `Vector3(x, y, z).project(camera).x`.
    var screenX: (_ x: Double, _ y: Double, _ z: Double) -> Double = { _, _, _ in 0 }

    init(sfx: Sfx) { self.sfx = sfx }

    // MARK: - Constants main.js keeps beside these calls

    /// A rider getting in: the run from the kerb (game/fares.js `BOARD_SECONDS`).
    static let BOARD_SECONDS = 0.9
    static let SPEED = 8.5
    /// Below this the brake pedal is silent: nothing to skid off (L6952).
    static let BRAKE_SKID_V = 2.5
    /// Free driving: a wall hit this hard is a bump, this hard a scrape (`FREE_BUMP_V`, `FREE_SCRAPE_V`).
    static let FREE_BUMP_V = 7.0
    static let FREE_SCRAPE_V = 2.0
    // The siren, heard from where the taxi is: louder than the squeal's silence past the edge of
    // the frame, because a siren is the one sound that should carry: a chase on the far side of the
    // map is still after *you* (L7745).
    static let SIREN_NEAR = 18.0
    static let SIREN_FAR = 70.0
    static let SIREN_FLOOR = 0.35
    // A police squeal: full level inside NEAR, gone by FAR, which is about where a car leaves the
    // frame on a phone at play zoom (L7725).
    static let COP_SQUEAL_NEAR = 18.0
    static let COP_SQUEAL_FAR = 55.0
    // The aeroplane's run is ~10s of which the middle ~6 are on screen; the master is 7.25s, so it
    // starts this far in, which centres it on the pass (L7880).
    static let PLANE_LEAD = 1.4
    // The drawbridge master is the whole cycle in one (26s), from the arms starting down.
    static let BRIDGE_SECONDS = 26.0
    // The fade when the gates start rising: a time constant, so it is all but silent by ~0.75s.
    static let BRIDGE_CUT = 0.15

    // MARK: - Events

    /// What happened. Each case names the main.js site it stands for.
    enum Event {
        /// A rider climbing in (`boardSound`, L2029; the fare loop's `pickup`, L9953).
        case board
        /// The bank robber's door opening (L2005) and slamming as the getaway starts (L9220).
        case robberDoorOpen, robberDoorSlam
        /// A fare delivered (L9999).
        case delivered
        /// A rider gave up or walked: heard from the taxi if they were riding, else their kerb (L10096).
        case riderAngry(x: Double, z: Double)
        /// The taxi tapped (L4949).
        case horn
        /// Loco Mode pressed (`kickLocoMode`, L6832). Haptic `loco`; the sound unless the taxi is wrecked.
        /// `jet` with the rocket engine on.
        case loco(crashed: Bool, jet: Bool = false)
        /// A drift paid, a spin's kick, the race's rocket start (L9549, L9582, L3772). Haptic `drift-kick`.
        case kick
        /// The brake pedal going down at speed `v` (L7027). Haptic `brake`.
        case brakePedal(v: Double)
        /// A drift starting: Loco and a brake tap on rails (L6777), or free driving's slide (L7495).
        /// Haptic `drift`. Free driving fires `driftBuzz` again every 0.48 s while it lasts.
        case drift, driftBuzz
        /// The bootleg U-turn (L2224, L7506). Haptic `uturn`.
        case uturn
        /// A cornering slide starting (L7520); the race's fishtail (L3785, haptic `snap`); the
        /// burnout's squeal every 1.1 s (L8313); the losing racer's skid, heard from the car (L3810).
        case slide, fishtail, burnoutSqueal, raceSkid(x: Double, z: Double)
        /// A non-fatal contact (`collisions.onBump`, L4155). `comboLost`: the bump emptied the combo
        /// meter, which the hand is told instead (`perfect-lost` for `bump`).
        case bump(closing: Double, comboLost: Bool)
        /// The bump's sound alone, at `gain`: the boxing glove landing, and what it throws (main.js `glove.onPunch`).
        case thump(gain: Double)
        /// Free driving into a wall, a building or a tree at `hit` u/s: the thump (L7383, L7396) ...
        case wallSound(hit: Double)
        /// ... and the hand (`layRubber`: `bump` at FREE_BUMP_V, `scrape` at FREE_SCRAPE_V).
        case wallFeel(hit: Double)
        /// A cruiser's ram that ends the run (L4423).
        case bustRam
        /// The wreck (`collisions.onImpact`, L4295).
        case wreck
        /// A car flattened or popped in a pile-up (`crushBang`, L4214). Haptic `crush`.
        case crushBang(gain: Double = 0.8, rate: Double = 1)
        /// The crash replay reaching the impact (L3080).
        case replayImpact
        /// The taxi landing (`traffic.onTaxiLand`, L3458): `hit` is `clamp((v - SPEED) / (top - SPEED))`.
        case land(big: Bool, hit: Double)
        /// The driver thrown from the wreck coming down (L3048).
        case ejectionLand(hard: Double)
        /// Through the roadworks' barriers (L3389), over its ramp (L3398).
        case roadworkSmash, roadworkBump(amp: Double)
        /// A hot-dog cart or a mailbox (L3408). Haptic `smash`.
        case propSmash(cart: Bool)
        case propLand(Double)
        case hydrantSmash
        /// Boards going (main.js `fences.onSmash`), haptic `smash`; a cone going (`rampTrucks.onKnock`).
        case fenceSmash(boards: Int), coneKnock(v: Double)
        /// The flatbed's load, hit by the taxi (L3519); a spilled box punted by it (L3537).
        case flatbedSmash, boxPunt
        /// A drawbridge gate arm snapped by the taxi (main.js `onSnap`).
        case armSnap
        /// Through the graveyard wall (main.js `smashGraveWall`): lower and heavier than a pole going.
        case graveSmash(into: Double)
        /// A headstone or the statue knocked over (main.js `knockGraveMarkers`).
        case graveKnock(statue: Bool)
        /// A patrol car lighting up (`onSpotted`, L2137). Haptic `pick`.
        case copSpotted(x: Double, z: Double)
        /// A cop starting to slide at (x, z), heard from the taxi (`copSquealAt`, L7736).
        case copSkid(x: Double, z: Double, taxiX: Double, taxiZ: Double)
    }

    func handle(_ event: Event) {
        switch event {
        case .board:
            // Scheduled on the audio clock, so a pause mid-boarding holds the door open with the world.
            sfx.play("doorOpen")
            sfx.play("doorClose", SfxPlayOptions(delay: GameAudio.BOARD_SECONDS))
        case .robberDoorOpen: sfx.play("doorOpen")
        case .robberDoorSlam: sfx.play("doorClose")
        case .delivered:
            sfx.play("doorOpen")
            sfx.play("doorClose", SfxPlayOptions(delay: 0.7))
        case .riderAngry(let x, let z): sfx.play("angry", SfxPlayOptions(at: placeAt(x, z)))
        case .horn: sfx.play("horn")
        case .loco(let crashed, let jet):
            haptic(jet ? "jet" : "loco")
            if !crashed { sfx.locoOn() }
        case .kick:
            haptic("drift-kick")
            sfx.locoOn()
        case .brakePedal(let v):
            haptic("brake")
            if v > GameAudio.SPEED * 1.1 { sfx.play("locoBrake") } else if v > GameAudio.BRAKE_SKID_V { sfx.play("brake") }
        case .drift:
            sfx.play("skid")
            haptic("drift")
        case .driftBuzz: haptic("drift")
        case .uturn:
            sfx.play("skid")
            haptic("uturn")
        case .slide: sfx.play("skid")
        case .fishtail:
            haptic("snap")
            sfx.play("skid")
        case .burnoutSqueal: sfx.play("skid", SfxPlayOptions(gain: 0.7))
        case .raceSkid(let x, let z): sfx.play("skid", SfxPlayOptions(at: placeAt(x, z)))
        case .bump(let closing, let comboLost):
            haptic(comboLost ? "perfect-lost" : "bump")
            sfx.play("bump", SfxPlayOptions(gain: min(1, 0.3 + closing * 0.04)))
        case .thump(let gain): sfx.play("bump", SfxPlayOptions(gain: gain))
        case .wallSound(let hit):
            if hit >= GameAudio.FREE_BUMP_V { sfx.play("bump", SfxPlayOptions(gain: min(1, 0.3 + hit * 0.04))) }
        case .wallFeel(let hit):
            if hit >= GameAudio.FREE_BUMP_V { haptic("bump") } else if hit >= GameAudio.FREE_SCRAPE_V { haptic("scrape") }
        case .bustRam:
            haptic("bust")
            sfx.play("bump", SfxPlayOptions(gain: 1))
        case .wreck:
            haptic("wreck")
            sfx.play("crash")
            sfx.locoOff()
        case .crushBang(let gain, let rate):
            sfx.play("crash", SfxPlayOptions(gain: gain, rate: rate))
            haptic("crush")
        case .replayImpact: sfx.play("crash", SfxPlayOptions(gain: 0.75))
        case .land(let big, let hit):
            if big {
                sfx.play("land", SfxPlayOptions(gain: 1))
                sfx.play("crash", SfxPlayOptions(gain: 0.35, rate: 0.7))
            } else {
                sfx.play("land", SfxPlayOptions(gain: 0.7 + hit * 0.3))
            }
        case .ejectionLand(let hard): sfx.play("land", SfxPlayOptions(gain: 0.25 + hard * 0.45))
        case .roadworkSmash:
            haptic("smash")
            sfx.play("crash", SfxPlayOptions(gain: 0.5, rate: 1.25))
        case .roadworkBump(let amp):
            haptic("scrape")
            sfx.play("bump", SfxPlayOptions(gain: 0.35 + 0.25 * amp, rate: 0.9 + random() * 0.2))
        case .propSmash(let cart):
            haptic("smash")
            sfx.play("crash", SfxPlayOptions(gain: 0.42, rate: cart ? 1.35 : 1.6))
        case .propLand(let k): sfx.play("bump", SfxPlayOptions(gain: 0.3 * k, rate: 1.3))
        case .hydrantSmash:
            haptic("hydrant")
            // The water has no sound: there is no recording of one yet.
            sfx.play("crash", SfxPlayOptions(gain: 0.42, rate: 1.3))
        case .fenceSmash(let boards):
            haptic("smash")
            sfx.play("crash", SfxPlayOptions(gain: 0.2 + 0.2 * min(1, Double(boards) / 4), rate: 1.45))
        case .coneKnock(let v):
            haptic("knock")
            sfx.play("bump", SfxPlayOptions(gain: min(0.35, 0.12 + v * 0.008), rate: 1.25 + random() * 0.2))
        case .flatbedSmash:
            haptic("knock")
            sfx.play("crash", SfxPlayOptions(gain: 0.3, rate: 1.6))
        case .boxPunt:
            haptic("knock")
            sfx.play("bump", SfxPlayOptions(gain: 0.18))
        case .armSnap:
            haptic("smash")
            sfx.play("crash", SfxPlayOptions(gain: 0.35, rate: 1.45))
        case .graveSmash(let into):
            haptic("bump")
            sfx.play("crash", SfxPlayOptions(gain: min(0.8, 0.35 + into * 0.02), rate: 0.85))
            sfx.play("bump", SfxPlayOptions(gain: min(1, 0.3 + into * 0.04)))
        case .graveKnock(let statue):
            haptic("smash")
            sfx.play("crash", SfxPlayOptions(gain: statue ? 0.45 : 0.3, rate: statue ? 0.9 : 1.2))
        case .copSpotted(let x, let z):
            haptic("pick")
            sfx.play("chirp", SfxPlayOptions(at: placeAt(x, z)))
        case .copSkid(let x, let z, let taxiX, let taxiZ):
            // A touch of pitch spread so a fleet cornering in turn is four cars rather than one sample.
            let level = GameAudio.copSquealLevel(hypot(x - taxiX, z - taxiZ))
            if level > 0 { sfx.play("copSkid", SfxPlayOptions(gain: level, rate: 0.94 + random() * 0.12)) }
        }
    }

    /// One line of the backstory read out (`speakBackstory`, L8370): nil when there is nothing to
    /// hear (muted, the file missing), and the line is told in text alone. `seconds` is how long it
    /// runs; `stop` cuts it; `ended` says when it has played out.
    func speakBackstory(_ i: Int) -> (seconds: Double, stop: () -> Void, ended: () -> Bool)? {
        let names = ["dispatch1", "dispatch2", "dispatch3", "dispatch4"]
        guard names.indices.contains(i), let voice = sfx.play(names[i]) else { return nil }
        return (voice.src.buffer.duration, { [sfx] in sfx.release(voice, 0.08) }, { voice.ended })
    }

    // MARK: - Placed sounds

    /// How far a point is from the listener and where it sits across the screen (`placeAt`, L7775).
    /// The falloff itself is in mix.json's `place` (`Sfx.falloff`).
    func placeAt(_ x: Double, _ z: Double, _ y: Double = 0) -> SfxPlace {
        let e = ear()
        return SfxPlace(d: hypot(x - e.x, z - e.z), pan: screenX(x, y, z))
    }

    /// How loud the nearest running siren is from the taxi, 0...1 (`sirenLevel`, L7752): pass the
    /// position of every car with `car.siren && !car.crashed`.
    static func sirenLevel(taxiX: Double, taxiZ: Double, sirens: [(x: Double, z: Double)]) -> Double {
        var d = Double.infinity
        for car in sirens { d = min(d, hypot(car.x - taxiX, car.z - taxiZ)) }
        if d == .infinity { return 0 }
        let k = min(1, max(0, (SIREN_FAR - d) / (SIREN_FAR - SIREN_NEAR)))
        return SIREN_FLOOR + (1 - SIREN_FLOOR) * k
    }

    static func copSquealLevel(_ d: Double) -> Double {
        min(1, max(0, (COP_SQUEAL_FAR - d) / (COP_SQUEAL_FAR - COP_SQUEAL_NEAR)))
    }

    /// Where the city's beds are this frame (`ambientLevels`, L7848). Nil is "not there".
    struct Ambient {
        /// The street works: the middle of its closed block while it stands, and `roadwork.state.alpha`.
        var works: (x: Double, z: Double, level: Double)?
        var court: (x: Double, z: Double)?
        /// The barge carrying gulls nearest the listener, while it is on the river.
        var gulls: (x: Double, z: Double)?
        /// The L's rumble, from the middle of the train (`ltrain.emitter()`).
        var ltrain: (x: Double, y: Double, z: Double, level: Double)?
        /// Rain is where the taxi is: `squall.rainNear(taxi.x, taxi.z, LENS_REACH)`, or the storm's.
        var rain = 0.0
        init() {}
    }

    func ambientLevels(_ a: Ambient) -> [String: SfxPlace] {
        var out: [String: SfxPlace] = ["city": SfxPlace(level: 1)]
        if let w = a.works { var p = placeAt(w.x, w.z); p.level = w.level; out["construction"] = p }
        if let c = a.court { out["court"] = placeAt(c.x, c.z) }
        if let g = a.gulls { out["seagulls"] = placeAt(g.x, g.z, 4) }
        if let el = a.ltrain { var p = placeAt(el.x, el.z, el.y); p.level = el.level; out["ltrain"] = p }
        // Not placed: it is all around.
        out["rain"] = SfxPlace(level: a.rain)
        return out
    }

    // MARK: - The city's one-shots

    /// What `cityOneShots` reads off the other systems each frame (L7896). Leave a part nil until
    /// the system behind it exists.
    struct City {
        /// `cityEntry.time()` and `.running()`: the city building itself.
        var entryTime = 0.0
        var entryRunning = false
        /// `opening.phase()`, and the depot door (`garage.entrySite`).
        var openingPhase: String?
        var garage: (x: Double, z: Double)?
        /// Each flock: `state.flights`, `state.landings`, `state.launch`, `centre()`.
        var flocks: [(flights: Int, landings: Int, launch: (x: Double, z: Double), centre: (x: Double, z: Double))] = []
        /// The drawbridge: `state.phase`, and `span.cx`, `(span.z0 + span.z1) / 2`.
        var bridge: (phase: String, x: Double, z: Double)?
        /// The aeroplane: `flyover.state.flights`, `.active`, and `flyover.group.position`.
        var flyover: (flights: Int, active: Bool, x: Double, y: Double, z: Double)?
        /// The rooftop helicopter: `chopper.state.visits`, `.mode`, `.x/.y/.z`.
        var chopper: (visits: Int, mode: String, x: Double, y: Double, z: Double)?
        init() {}
    }

    private var birdCounts: [(up: Int, down: Int)]?
    private var lastBridgePhase: String?
    private var bridgeSeen = false
    private var bridgeVoice: SfxVoice?
    private var bridgeSince = 0.0
    private var lastFlights: Int?
    private var planeVoice: SfxVoice?
    private var lastVisits: Int?
    private var heliVoice: SfxVoice?
    private var lastOpeningPhase: String?
    private var spawnHeard = false
    private var lastEntryT = 0.0

    // The one-shots: read off each system's own counters and phases, so none of them needs a
    // callback it did not already have. (main.js takes its first counts when it is built; this
    // takes them on its first frame, which is the same unless something fires on that frame.)
    func cityOneShots(_ dt: Double, _ c: City) {
        // The city building itself, once per entrance, on the first frame of it there is a decoded
        // spawn take: `play` answers nil until then, so this keeps asking for as long as the city is
        // still rising and gives up once it has risen. Re-armed when the entrance's clock goes back.
        if c.entryTime < lastEntryT { spawnHeard = false }
        lastEntryT = c.entryTime
        if !spawnHeard && c.entryRunning && sfx.play("spawn") != nil { spawnHeard = true }

        // The depot's door going up at the start of a run. Only out of 'settle': the repair visit's
        // second 'door' is the same door already running.
        if c.openingPhase == "door" && lastOpeningPhase == "settle", let g = c.garage {
            sfx.play("gate", SfxPlayOptions(at: placeAt(g.x, g.z)))
        }
        lastOpeningPhase = c.openingPhase

        // Pigeons: the frame a flock scatters, and the frame the last of it is down.
        if birdCounts == nil || birdCounts!.count != c.flocks.count { birdCounts = c.flocks.map { ($0.flights, $0.landings) } }
        for (n, flock) in c.flocks.enumerated() {
            if flock.flights != birdCounts![n].up { sfx.play("birdsUp", SfxPlayOptions(at: placeAt(flock.launch.x, flock.launch.z))) }
            if flock.landings != birdCounts![n].down { sfx.play("birdsDown", SfxPlayOptions(at: placeAt(flock.centre.x, flock.centre.z))) }
            birdCounts![n] = (flock.flights, flock.landings)
        }

        // The drawbridge: the whole cycle in one file, from the barriers starting down.
        if let b = c.bridge {
            if !bridgeSeen { bridgeSeen = true; lastBridgePhase = b.phase }
            let at = placeAt(b.x, b.z)
            if b.phase == "closing" && lastBridgePhase != "closing" {
                bridgeVoice = sfx.play("bridge", SfxPlayOptions(at: at, steered: true))
                bridgeSince = 0
            }
            // Cut it as the gates start back up. The file runs the full 26s, and a lift that a boat
            // releases early has the deck home and the arms rising while the bell is still ringing.
            if b.phase == "raising" && lastBridgePhase != "raising" && bridgeVoice != nil {
                sfx.release(bridgeVoice, GameAudio.BRIDGE_CUT)
                bridgeVoice = nil
            }
            lastBridgePhase = b.phase
            if bridgeVoice != nil {
                bridgeSince += dt
                sfx.steer(bridgeVoice, "bridge", at)
                if bridgeSince > GameAudio.BRIDGE_SECONDS { bridgeVoice = nil }
            }
        }

        // The aeroplane, from its launch, steered as it crosses.
        if let p = c.flyover {
            if lastFlights == nil { lastFlights = p.flights }
            if p.flights != lastFlights {
                lastFlights = p.flights
                planeVoice = sfx.play("plane", SfxPlayOptions(delay: GameAudio.PLANE_LEAD, at: placeAt(p.x, p.z, p.y), steered: true))
            }
            if planeVoice != nil {
                sfx.steer(planeVoice, "plane", placeAt(p.x, p.z, p.y))
                if !p.active { planeVoice = nil }
            }
        }

        // The rooftop helicopter, from the start of a visit to the moment it is gone.
        if let h = c.chopper {
            if lastVisits == nil { lastVisits = h.visits }
            if h.visits != lastVisits {
                lastVisits = h.visits
                heliVoice = sfx.play("heli", SfxPlayOptions(at: placeAt(h.x, h.z, h.y), steered: true))
            }
            if heliVoice != nil {
                sfx.steer(heliVoice, "heli", placeAt(h.x, h.z, h.y))
                if h.mode == "away" { sfx.release(heliVoice, 0.6); heliVoice = nil }
            }
        }
    }

    // The drive-through's speaker, once per visit (the player's, never an ambient car's): on the
    // frame the lot takes the taxi, faded out on the frame it hands it back. The radio ducks for
    // the length of it, or the speaker is under the music (`driveThruSpeaker`, L8202).
    private var driveThruOn = false
    private var driveThruVoice: SfxVoice?

    /// Every frame, with `burgerRun.holdsTaxi()`. Answers "start" or "stop" on the frame it changes,
    /// for the order's captions (`orderTalk.start()` / `.stop()`), else nil.
    /// `from`: seconds into the clip, for the lunch rush's visit (only the handing over).
    @discardableResult
    func driveThruSpeaker(inLot: Bool, from: Double = 0) -> String? {
        if inLot && !driveThruOn {
            driveThruOn = true
            driveThruVoice = sfx.play("driveThru", SfxPlayOptions(from: from))
            sfx.duckMusic(true)
            return "start"
        }
        if !inLot && driveThruOn {
            if driveThruVoice != nil { sfx.release(driveThruVoice, 0.4) }
            sfx.duckMusic(false)
            driveThruOn = false
            driveThruVoice = nil
            return "stop"
        }
        return nil
    }

    // MARK: - The frame

    /// What the frame knows that the sound needs (the `sfx.update` call, L9603).
    struct Frame {
        var taxi = SfxTaxi()
        /// The taxi's place, for the siren.
        var taxiX = 0.0, taxiZ = 0.0
        /// `boostCruise()`.
        var top = 14.45
        /// `boost.isEngaged() && !boost.isCoolingDown()`.
        var holding = false
        /// `fares.state.gameOver`.
        var over = false
        /// `!runBegun`.
        var menu = false
        /// Every car with `car.siren && !car.crashed`.
        var sirens: [(x: Double, z: Double)] = []
        /// The taxi's own stick-on siren is running (shop part `siren`).
        var fakeSiren = false
        /// `policeHeli.loudness(taxi.x, taxi.z)`, or 0.
        var rotor = 0.0
        var ambient = Ambient()
        var city = City()
        init() {}
    }

    /// Once per live tick, after the traffic has moved the taxi: steer the beds, then the city's
    /// one-shots. Not called while the world is frozen (see `still` and `cityAudio`).
    func frame(_ dt: Double, _ f: Frame) {
        var o = SfxFrame()
        o.cruise = GameAudio.SPEED
        o.top = f.top
        o.holding = f.holding
        o.over = f.over
        o.menu = f.menu
        o.siren = GameAudio.sirenLevel(taxiX: f.taxiX, taxiZ: f.taxiZ, sirens: f.sirens)
        // main.js `sirenBed`: with no cop's on the map the fake one has the voice, quicker and quieter.
        if o.siren == 0 && f.fakeSiren {
            o.siren = 0.75
            o.sirenRate = 1.4
        }
        o.rotor = f.rotor
        o.ambient = ambientLevels(f.ambient)
        sfx.update(dt, f.taxi, o)
        cityOneShots(dt, f.city)
    }

    /// The city's beds alone, with the run over and the taxi silent: under the New Move card after
    /// the run, which otherwise returns before `frame` (`cityAudio`, L7840).
    func cityAudio(_ dt: Double, taxi: SfxTaxi, top: Double, ambient: Ambient) {
        var o = SfxFrame()
        o.cruise = GameAudio.SPEED
        o.top = top
        o.holding = false
        o.over = true
        o.city = true
        o.ambient = ambientLevels(ambient)
        sfx.update(dt, taxi, o)
    }
}
