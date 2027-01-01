import Foundation

// The game's sound and feel, wired: main.js's `sfx` and `haptic` calls (docs/native.md, slice 6).
// `Game` knows nothing of audio or UIKit (the Mac trace tools compile Game/ without Audio/), so this
// hangs off its hooks and only ever reads it:
//   - `onTick`, after each step: `sfx.update` with the beds, the siren and the rotor (L9603-9614),
//     the city's one-shots (L7896), the counters main.js catches up on beside `traffic.update`
//     (overtakes, spin kicks, drift kicks, L9536-9590), the cops' squeals (L8322) and the burnout's
//     (L8313);
//   - `onTaxiFx`, the trail's sounds and buzzes (L7375-7682); `onCrashCue`, the crash's;
//   - `onSound`, everything else a moment asks for (Game/SoundCue.swift): the pedals, the horn, the
//     street's smashes, the story and the run flow's buzzes;
//   - the fare events (L9941-10106), from `GameBridge`'s `onFareEvent`;
//   - `display()`, every drawn frame whether or not the world stepped: `sfx.hold` and the duck under
//     the robber's line (L9159-9162).
// `-soundlog 1` prints a `[sound]` line for every `sfx.play` asked for (with `-` where it was
// refused: muted, inside its gap, out of earshot) and a `[haptic]` line for every buzz.
final class GameSound {
    let sound: AppAudio
    private weak var game: Game?

    // main.js's catch-up counters (L9314-9316 `driftsPaid`, `spinKicksFelt`, `overtakesFelt`).
    private var driftsPaid = 0
    private var spinKicksFelt = 0
    private var overtakesFelt = 0
    /// `copWasSliding` (L8318).
    private var copWasSliding = Set<ObjectIdentifier>()
    /// `burnout.on` / `burnout.squeal` (L8266).
    private var burnoutOn = false
    private var burnoutSqueal = 0.0
    static let BURNOUT_SQUEAL_EVERY = 1.1
    /// `robberDucked` (L9162).
    private var robberDucked = false
    /// The backstory line being read out, so the next one cuts it.
    private var backstoryStop: (() -> Void)?
    /// `-soundscript`: scripted thumbs, to compare the log with the web's (Audio/SoundScript.swift).
    private let script = SoundScript(UserDefaults.standard.string(forKey: "soundscript"))

    init?(game: Game) {
        guard let sound = AppAudio() else { return nil }
        self.sound = sound
        self.game = game
        let audio = sound.audio
        // The listener is the middle of the screen on the ground, and a sound's pan is where it
        // sits across the screen (main.js `placeAt`, L7775).
        audio.ear = { [weak game] in
            guard let t = game?.camera.state.target else { return (0, 0) }
            return (t.x, t.z)
        }
        audio.screenX = { [weak game] x, y, z in game?.camera.project(SIMD3(x, y, z)).x ?? 0 }
        game.onTick = { [weak self] dt in self?.frame(dt) }
        // main.js L7841 `cityAudio`: the beds go on under the New Move card, which holds the world.
        game.onCardFrame = { [weak self, weak game] dt in
            guard let self, let game else { return }
            let t = game.traffic.taxi
            self.sound.cityAudio(dt, taxi: SfxTaxi(v: t.v, crashed: t.crashed, air: t.hopFrom != nil, signalHand: nil, boost: t.boost),
                                 top: boostCruise(), ambient: self.ambient(game))
        }
        game.onTaxiFx = { [weak self] e in self?.sound.taxiFx(e) }
        game.onCrashCue = { [weak self] c in self?.crashCue(c) }
        game.onSound = { [weak self] c in self?.cue(c) }
        game.musicBass = { [weak sound] in sound?.engine.bass() ?? 0 }
        // The saved sliders and the haptics switch, as main.js reads them at boot (L2064).
        sound.settingsChanged(GameSettings.shared.get())
        let clock = { [weak game] in (game?.timers.now ?? 0) / 1000 }
        Haptics.clock = clock
        if UserDefaults.standard.bool(forKey: "soundlog") {
            sound.sfx.onPlay = { name, played in print("[sound] t=\(String(format: "%.2f", clock())) \(name)\(played ? "" : " -")") }
        }
    }

    /// The crash's sounds and buzzes (main.js L3048, L3080, L4150-4157, L4216, L4297).
    private func crashCue(_ c: CrashCue) {
        switch c {
        case .bump(let closing, let lost): sound.event(.bump(closing: closing, comboLost: lost))
        case .thump(let gain): sound.event(.thump(gain: gain))
        case .wreck: sound.event(.wreck)
        case .crushBang(let gain, let rate): sound.event(.crushBang(gain: gain, rate: rate))
        case .replayImpact: sound.event(.replayImpact)
        case .ejectionLand(let hard): sound.event(.ejectionLand(hard: hard))
        }
    }

    /// What a moment asks for (Game/SoundCue.swift), at its main.js line.
    private func cue(_ c: SoundCue) {
        switch c {
        case .haptic(let name): sound.haptic(name)
        case .horn: sound.event(.horn)
        case .loco(let crashed, let jet): sound.event(.loco(crashed: crashed, jet: jet))
        case .brakePedal(let v): sound.event(.brakePedal(v: v))
        case .kick: sound.event(.kick)
        case .copSpotted(let x, let z): sound.event(.copSpotted(x: x, z: z))
        case .copSkid(let x, let z):
            guard let taxi = game?.traffic.taxi else { return }
            sound.event(.copSkid(x: x, z: z, taxiX: taxi.x, taxiZ: taxi.z))
        case .bustRam: sound.event(.bustRam)
        case .robberDoorSlam: sound.event(.robberDoorSlam)
        case .play(let name, let x, let z, let gain):
            if let x, let z { sound.sfx.play(name, SfxPlayOptions(gain: gain, at: sound.audio.placeAt(x, z))) } else { sound.play(name, gain: gain) }
        case .raceSkid(let x, let z): sound.event(.raceSkid(x: x, z: z))
        case .roadworkSmash: sound.event(.roadworkSmash)
        case .roadworkBump(let amp): sound.event(.roadworkBump(amp: amp))
        case .propSmash(let cart): sound.event(.propSmash(cart: cart))
        case .propLand(let k): sound.event(.propLand(k))
        case .hydrantSmash: sound.event(.hydrantSmash)
        case .fenceSmash(let boards): sound.event(.fenceSmash(boards: boards))
        case .coneKnock(let v): sound.event(.coneKnock(v: v))
        case .flatbedSmash: sound.event(.flatbedSmash)
        case .boxPunt: sound.event(.boxPunt)
        case .armSnap: sound.event(.armSnap)
        case .graveSmash(let into): sound.event(.graveSmash(into: into))
        case .graveKnock(let statue): sound.event(.graveKnock(statue: statue))
        case .still: sound.still()
        }
    }

    /// Every drawn frame, stepped or not (main.js L9159-9162): the pause holds the sound with the
    /// world, and the radio ducks under the robber's line and in the garage's shop.
    func display() {
        guard let game else { return }
        script?.step(game)
        sound.hold(game.paused)
        let talking = game.story?.robberLineOpen ?? false || game.shopOpen
        if talking != robberDucked { robberDucked = talking; sound.duckMusic(talking) }
    }

    /// main.js L9460 and L9536-9614, after the step.
    private func frame(_ dt: Double) {
        guard let game else { return }
        // Fare Thieves: one engine for the table, whichever cab is going fastest, and none in its lobby.
        let thieves = game.thieves
        let taxi = thieves?.loudest ?? game.traffic.taxi
        let over = game.fares?.state.gameOver ?? false
        if !(thieves?.quiet ?? false) { catchUp(game.traffic.taxi, over: over) }
        copRubber(game)
        raceBurnout(dt, game, over: over)

        sound.openDashIfDue(openingBusy: game.openingBusy)
        // `driveThruSpeaker` (L8204): the speaker and the radio's duck while the lot has the taxi.
        // (Its subtitles are the shell's, off the same `burgerHoldsTaxi`.)
        // The lunch rush orders for you, so there is only the handing over to say, at the window.
        let lunch = game.offDuty?.lunch?.ordering() ?? false
        sound.audio.driveThruSpeaker(inLot: (game.errands?.burgerHoldsTaxi() ?? false) && (!lunch || game.errands?.burgerRun?.atWindow() ?? false),
                                     from: lunch ? ORDER_HANDOVER_AT : 0)
        var f = GameAudio.Frame()
        f.taxi = SfxTaxi(v: taxi.v, crashed: taxi.crashed, air: taxi.hopFrom != nil,
                         signalHand: taxi.signalHand.flatMap { $0 == .straight ? nil : $0.rawValue }, boost: taxi.boost)
        f.taxiX = taxi.x
        f.taxiZ = taxi.z
        f.top = boostCruise()
        f.holding = thieves == nil && game.boost.isEngaged() && !game.boost.isCoolingDown()
        f.over = over
        f.menu = thieves?.quiet ?? game.flow?.parked() ?? false          // `!runBegun`
        f.sirens = game.traffic.cars.filter { $0.siren && !$0.crashed }.map { (x: $0.x, z: $0.z) }
        f.fakeSiren = taxi.fakeSiren
        f.rotor = game.story?.heli?.loudness(taxi.x, taxi.z) ?? 0
        f.ambient = ambient(game)
        f.city = city(game)
        sound.frame(dt, f)
    }

    /// L9536-9590: the overtake's buzz, and the spin's and the drift's kick (buzz and whoosh), each
    /// caught up from the taxi's own counter. The combo steps, the fuel and the flame that go with
    /// them are the game's, not the sound's.
    private func catchUp(_ taxi: Car, over: Bool) {
        // A counter that went back is a fresh taxi (`taxiRebaseline`): start again from it.
        if taxi.overtakes < overtakesFelt { overtakesFelt = taxi.overtakes }
        if taxi.spinKicks < spinKicksFelt { spinKicksFelt = taxi.spinKicks }
        if taxi.drifts < driftsPaid { driftsPaid = taxi.drifts }
        if taxi.overtakes > overtakesFelt {
            overtakesFelt = taxi.overtakes
            if !over { sound.haptic("overtake") }
        }
        if taxi.spinKicks > spinKicksFelt {
            spinKicksFelt = taxi.spinKicks
            if !over { sound.event(.kick) }
        }
        if taxi.drifts > driftsPaid {
            driftsPaid = taxi.drifts
            if !over { sound.event(.kick) }
        }
    }

    /// `copRubber` (L8318-8323): a cruiser that starts to slide squeals, heard from the taxi.
    private func copRubber(_ game: Game) {
        let taxi = game.traffic.taxi
        var now = Set<ObjectIdentifier>()
        for car in game.traffic.policeCars where copLaysRubber(car) {
            let id = ObjectIdentifier(car)
            now.insert(id)
            if !copWasSliding.contains(id) {
                sound.event(.copSkid(x: car.x, z: car.z, taxiX: taxi.x, taxiZ: taxi.z))
            }
        }
        copWasSliding = now
    }

    /// `raceBurnout`'s squeal (L8268-8316): on the press and every BURNOUT_SQUEAL_EVERY while the
    /// pill is held through the count.
    private func raceBurnout(_ dt: Double, _ game: Game, over: Bool) {
        let on = (game.story?.race?.burningOut() ?? false) && !over
        if !on { burnoutOn = false; return }
        if !burnoutOn { burnoutOn = true; burnoutSqueal = 0 }
        burnoutSqueal -= dt
        if burnoutSqueal <= 0 {
            burnoutSqueal += GameSound.BURNOUT_SQUEAL_EVERY
            sound.event(.burnoutSqueal)
        }
    }

    /// `ambientLevels` (L7850): where the city's beds are this frame.
    private func ambient(_ game: Game) -> GameAudio.Ambient {
        var a = GameAudio.Ambient()
        let taxi = game.traffic.taxi
        // `roadworkSpot` (L7785): the middle of the closed street, from the zone's placing to its packing up.
        if let rw = game.roadwork, let edge = rw.state.edge, rw.state.phase != "waiting", rw.state.phase != "gone",
           let na = game.net.nodeById[edge.a], let nb = game.net.nodeById[edge.b] {
            a.works = ((na.x + nb.x) / 2, (na.z + nb.z) / 2, rw.state.alpha)
        }
        if let court = game.hoopers?.court { a.court = (court.x, court.z) }
        // `nearestGulls` (L7799): the barge carrying gulls nearest the listener.
        let ear = game.camera.state.target
        var best: (d: Double, x: Double, z: Double)?
        for b in game.boats?.boats ?? [] where b.gullSeed != nil {
            let d = hypot(b.x - ear.x, b.z - ear.z)
            if best == nil || d < best!.d { best = (d, b.x, b.z) }
        }
        if let best { a.gulls = (best.x, best.z) }
        if let el = game.ltrain?.emitter() { a.ltrain = el }
        a.rain = game.weather?.squall?.rainNear(taxi.x, taxi.z, LENS_REACH) ?? 0
        return a
    }

    /// What `cityOneShots` reads (L7896): the depot door, the pigeons, the drawbridge, the plane and
    /// the rooftop chopper. Not the city's entrance (`spawn`): the app has no entrance wave.
    private func city(_ game: Game) -> GameAudio.City {
        var c = GameAudio.City()
        c.openingPhase = game.opening?.phase()
        // APPROX: `garage.entrySite` is the depot's entrance anchor, the middle of its block's
        // building; the block's own middle is within a few units of it.
        if let g = game.garageSite {
            c.garage = ((lineX(g.bi) + lineX(g.bi + 1)) / 2, (lineZ(g.bj) + lineZ(g.bj + 1)) / 2)
        }
        c.flocks = game.flocks.map { f in
            let m = f.centre()
            return (f.state.flights, f.state.landings, (f.state.launch.x, f.state.launch.z), (m.x, m.z))
        }
        // The rooftop's, in the same two recordings.
        if let p = game.pigeons { c.flocks.append((p.state.flights, p.state.landings, (p.anchor.x, p.anchor.z), (p.anchor.x, p.anchor.z))) }
        if let b = game.drawbridge { c.bridge = (b.state.phase, b.span.cx, (b.span.z0 + b.span.z1) / 2) }
        if let fx = game.fx {
            let p = fx.flyover
            c.flyover = (p.state.flights, p.state.active, p.position.x, p.position.y, p.position.z)
            let h = fx.chopper.state
            c.chopper = (h.visits, h.mode, h.x, h.y, h.z)
        }
        return c
    }

    /// The fare loop's sounds and buzzes (main.js L9953 board, L9999 delivered, L10035 a checkpoint,
    /// L10096 a rider storming off).
    func fareEvent(_ e: FareEvent) {
        guard let game else { return }
        switch e.type {
        case "pickup":
            sound.event(.board)
            sound.haptic("fare-in")
        case "delivered":
            sound.event(.delivered)
            // With a combo on it the tally has the buzz (`comboPayout`).
            if (e.fare?.runs ?? []).isEmpty { sound.haptic("fare-out") }
        case "checkpoint": sound.haptic("pick")
        case "vip-missed", "robber-missed", "missed", "walked":
            guard let fare = e.fare else { break }
            let taxi = game.traffic.taxi
            let at = fare.stage == "riding" ? (taxi.x, taxi.z) : (nodeX(fare.pickup.i, fare.pickup.j), nodeZ(fare.pickup.i, fare.pickup.j))
            sound.event(.riderAngry(x: at.0, z: at.1))
        default: break
        }
    }

    /// A drop-off paid at the combo meter: the tally's buzz (`popComboPayout`, L6346). The meter is
    /// not on screen on the default path, so the tally runs at once.
    func comboPayout() { sound.haptic("perfect") }

    /// One line of the backstory read out (`speakBackstory`, L8371): the voice's length, or nil to
    /// tell it in text alone. The line before it is cut.
    func backstoryLine(_ i: Int) -> Double? {
        backstoryStop?()
        backstoryStop = nil
        guard let v = sound.audio.speakBackstory(i) else { return nil }
        backstoryStop = v.stop
        return v.seconds
    }

    /// Play again (L8943).
    func newRun() { sound.newRun() }
}
