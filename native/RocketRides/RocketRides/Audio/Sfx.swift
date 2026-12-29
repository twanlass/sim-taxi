import Foundation

// game/sfx.js: the game's sound. The taxi's engine, Loco Mode, the doors, the crash, the jump and
// the blinker, the city's beds and one-shots, and the radio (SfxRadio.swift).
//
// **Everything is the taxi.** Ambient traffic is silent on purpose: twenty-odd engines and their
// blinkers under one fixed overhead camera would be a wash, and every sound here is feedback about
// the one car the player is driving.
//
// Two kinds of sound, and the split is the design:
//
// - **Beds**, which run continuously and are *steered* every frame by `update()` off the taxi's
//   state: the engine idle (pitched by speed), the Loco engine (crossfaded in while the pill is
//   held), and the blinker (running while `taxi.signalHand` is set). A bed is never started by an
//   event, so nothing can leave one stuck on: whatever the frame says is what plays.
// - **One-shots**, fired by `play(name)` from the site that already knows the thing happened, the
//   same sites `haptic()` fires from.
//
// **This file is the decisions, and makes no sound.** It is sfx.js line for line, written against
// the Web Audio shaped nodes of SfxGraph.swift: the same nodes in the same order, the same param
// calls with the same times and constants. What plays them is a backend (SfxEngine.swift on
// AVAudioEngine; a bare clock in the trace). tools/audiotrace diffs this file's schedule against
// the web's for a scripted run.
//
// What sfx.js has that this does not, all of it off the default path:
//  - the unlock on a first gesture, `revive`, the `visibilitychange` wake: a browser's rules. The
//    app's audio runs from boot; the engine handles interruptions itself.
//  - the ⚙️ panel: `tune`, mute and solo (`monitorPass`), auditions, Replace…, the meter.
//  - `play({ loop: true })` and `unloop`, which only the panel's ⏸ Hold asks for.
//  - `?titlemusic=classic` (songs under the title menu).

/// Where a placed sound is: `d` world units from the listener, `pan` across the screen (-1...1 at
/// the edges), `level` a multiplier. Any part may be missing, as on the web.
struct SfxPlace {
    var d: Double?
    var pan: Double?
    var level: Double?
    init(d: Double? = nil, pan: Double? = nil, level: Double? = nil) {
        self.d = d; self.pan = pan; self.level = level
    }
}

/// `play`'s options.
struct SfxPlayOptions {
    var gain = 1.0
    var rate = 1.0
    /// Seconds from now on the audio clock, which stops with a hold, so a door scheduled to close
    /// after the rider climbs in waits through a pause with the rest.
    var delay = 0.0
    var at: SfxPlace?
    /// A long sound on something that moves, re-aimed every frame (`steer`): played even when it
    /// starts out of earshot.
    var steered = false
    /// Seconds into the file to start at.
    var from = 0.0
    init(gain: Double = 1, rate: Double = 1, delay: Double = 0, at: SfxPlace? = nil, steered: Bool = false, from: Double = 0) {
        self.gain = gain; self.rate = rate; self.delay = delay; self.at = at; self.steered = steered; self.from = from
    }
}

/// What `update` reads off `traffic.taxi`.
struct SfxTaxi {
    var v = 0.0
    var crashed = false
    /// `taxi.hopFrom != null`: off a ramp.
    var air = false
    /// `taxi.signalHand`: "left", "right" or nil.
    var signalHand: String?
    /// `taxi.boost`.
    var boost = false
}

/// `update`'s options.
struct SfxFrame {
    /// The ordinary top speed (SPEED).
    var cruise = 8.5
    /// The Loco top (`boostCruise()`).
    var top = 14.45
    /// The pill is held (not the cooldown tail).
    var holding = false
    /// The run has ended.
    var over = false
    /// The title menu is up and Play has not been pressed. The taxi is not the player's yet, so it
    /// makes no sound at all; the city's beds and one-shots carry on.
    var menu = false
    /// Keep the city's beds up through `over`: the New Move card after the run.
    var city = false
    /// 0...1, how loud the nearest running siren is from where the taxi is.
    var siren = 0.0
    /// How fast it runs: 1 a cop's, more for the taxi's fake one.
    var sirenRate = 1.0
    var rotor = 0.0
    var ambient: [String: SfxPlace] = [:]
}

/// A voice: a source, its gain, its panner.
final class SfxVoice {
    let src: SfxSource
    let gain: SfxGain
    let pan: SfxPanner?
    var file: String?
    var scale = 1.0
    var ended = false
    init(src: SfxSource, gain: SfxGain, pan: SfxPanner?) { self.src = src; self.gain = gain; self.pan = pan }
}

/// A radio track on the clock.
final class SfxRadioVoice {
    let key: String
    let gain: SfxGain
    let src: SfxSource
    let at: Double
    init(key: String, gain: SfxGain, src: SfxSource, at: Double) { self.key = key; self.gain = gain; self.src = src; self.at = at }
}

struct SfxState {
    var muted = false
    // The player's two volume sliders on the title screen's Settings. 0..1 as the slider reads,
    // squared on the way to the gain node, because a linear gain spends the whole bottom half of a
    // slider on "loud".
    var effects = 1.0
    var music = 1.0
    // The radio pulled down under the drive-through speaker (`duckMusic`).
    var ducked = false
    var musicOut = false
    // The station heard through the taxi's dash speakers, until `openDash` (see `DASH`).
    var dashRadio = false
    // When the first track after the intro starts, on the audio clock, while `dashRadio`.
    var dashSongAt: Double?
    var ready = false
    var loaded = 0
    var total = SFX_FILES.count
    var held = false
    // The radio's last few tracks as scheduled, in clock seconds: for checking the rotation.
    var radio: [(track: String, at: Double)] = []
}

/// Where the mute and the last session's opening songs are remembered (the web's `localStorage`).
protocol SfxStore: AnyObject {
    func getItem(_ key: String) -> String?
    func setItem(_ key: String, _ value: String)
}

/// `UserDefaults`, under the web's own keys.
final class SfxDefaultsStore: SfxStore {
    func getItem(_ key: String) -> String? { UserDefaults.standard.string(forKey: key) }
    func setItem(_ key: String, _ value: String) { UserDefaults.standard.set(value, forKey: key) }
}

// The taxi pulling away from a standstill: below `STOP_V`, then over `GO_V`.
private let STOP_V = 0.4
private let GO_V = 1.2

final class Sfx {
    let ctx: SfxContext
    var state = SfxState()
    // Live, and read every frame.
    var mix: SfxMix
    let store: SfxStore?
    /// Draws each trigger's take (`pickTake`) and the radio's songs: `makeRng(runSeed + 811).next`.
    let random: () -> Double
    /// A file's buffer, or nil if it is not there. The engine decodes; the trace hands back lengths.
    let decode: (String) -> SfxBuffer?

    // The dash radio turned down until the open cranks it (`DASH.carLevel`); false is `?radioswell=classic`.
    let swellOn: Bool
    let radioFade: Bool
    let menuSongs: Bool
    // Every file the station can schedule.
    let songs = RADIO.songs
    let playlist = RADIO.all

    // The tree above the groups: `out` is Master and the one node that reaches the speakers;
    // `master` is the SFX bus (named before there was a Master over it) and `musicBus` the Music
    // bus, each with a monitor node after it. Player and World are `busNode`.
    var out: SfxGain!
    var master: SfxGain!
    var musicBus: SfxGain!
    // The radio's own fader inside the music bus.
    var radioBus: SfxGain!
    var busNode: [String: SfxGain] = [:]
    var monitorNode: [String: SfxGain] = [:]
    // One gain node per group, between its voices and its bus, and one per sound between its voices
    // and its group. In the order they were made, which `setLevels` walks.
    var groupBus: [String: SfxGain] = [:]
    var soundBus: [String: SfxGain] = [:]
    var soundBusKeys: [String] = []

    var buffers: [String: SfxBuffer] = [:]    // by file name
    var lastAt: [String: Double] = [:]
    var lastTake: [String: String] = [:]      // by sound name: the file it played last

    // --- the beds ---
    var idle: SfxVoice?
    var loco: SfxVoice?        // the Loco loop bed
    var signal: SfxVoice?      // the blinker; recreated per indicating window so each opens on a tick
    var siren: SfxVoice?       // the police siren; always running, its level steered by `update`
    var rotor: SfxGain?        // the police helicopter's rotor, synthesised; level steered by `update`
    var ambient: [String: SfxVoice] = [:]    // Block 2's beds, by key
    var activate: SfxVoice?    // the current Loco activate voice, or nil
    var locoSince = -1.0       // clock time the current hold began, or -1
    var locoStilled = false    // `still()` cut a hold the pill may still be down on
    var signalHand: String?
    var stoppedFor = 0.0
    var wasAir = false

    // --- the dash radio and the radio: see SfxRadio.swift ---
    var dash: SfxDash?
    var radioBuffers: [String: SfxBuffer] = [:]
    var lastSong: String?
    var lastAd: String?
    var songsPlayed = 0
    // What plays after the song just queued and before the next one: the ad break and the ID.
    var between: [String] = []
    // Tracks on the clock right now.
    var radioVoices: [SfxRadioVoice] = []
    // The station proper, or off the air until Play when there is a title screen (`goOnAir`).
    var onAir: Bool
    // Bumped on a cut, so the cut tracks cannot top the queue back up as they end.
    var generation = 0
    var introPending = false
    // The intro runs once a station opening.
    var stationOpen = false
    // The track last put on the clock, which the next one may overlap (`RADIO_FADE`). Nil after a cut.
    var prev: (key: String, at: Double, end: Double, voice: SfxRadioVoice)?
    var lastVoice: SfxRadioVoice?
    // Tracks scheduled on the audio clock and not yet ended, and when the last of them ends.
    var ahead = 0
    var queuedEnd = 0.0
    // The songs that opened the last session: the first song this session plays is neither of them
    // while there is any other to pick.
    var lastOpeners: [String] = []
    var openers: [String] = []

    /// - Parameters:
    ///   - menuMusic: Hold the station off the air until `goOnAir`: the title menu is silent until
    ///     then. False opens on the intro.
    ///   - radioFade: The station talks over the edges of the songs (`RADIO_FADE`).
    init(ctx: SfxContext, mix: SfxMix, random: @escaping () -> Double, decode: @escaping (String) -> SfxBuffer?,
         store: SfxStore? = nil, menuMusic: Bool = true, menuSongs: Bool = false, radioFade: Bool = true,
         radioSwell: Bool = true) {
        self.ctx = ctx
        self.mix = mix
        self.random = random
        self.decode = decode
        self.store = store
        self.swellOn = radioSwell
        self.radioFade = radioFade
        self.menuSongs = menuSongs
        onAir = !menuMusic
        state.muted = store?.getItem(SFX_MUTE_KEY) == "1"
        if let text = store?.getItem(OPENERS_KEY), let data = text.data(using: .utf8),
           let list = try? JSONSerialization.jsonObject(with: data) as? [String] {
            lastOpeners = list
        }
    }

    /// What the SFX bus gain should read: the mix's level, under the player's slider and the mute.
    func masterLevel() -> Double { state.muted ? 0 : mix.master * state.effects * state.effects }
    func musicLevel() -> Double {
        state.muted || state.musicOut ? 0
            : mix.musicMaster * (state.music * state.music) * (state.ducked ? MUSIC_DUCK : 1)
    }

    /// One of `name`'s takes, at random, but never the one it played last, so a run of three bumps
    /// cannot be the same recording three times, which a plain pick does one time in nine. Only
    /// takes that actually decoded are drawn from, so a missing file thins the set rather than
    /// silencing it.
    func pickTake(_ name: String) -> String? {
        if PICKED.contains(name) {
            let file = SOUNDS[name]![mix.sounds[name]!.pick ?? 0]
            return buffers[file] != nil ? file : nil
        }
        let loaded = SOUNDS[name]!.filter { buffers[$0] != nil }
        if loaded.isEmpty { return nil }
        let fresh = loaded.count > 1 ? loaded.filter { $0 != lastTake[name] } : loaded
        let file = fresh[Int((random() * Double(fresh.count)).rounded(.down))]
        lastTake[name] = file
        return file
    }

    /// The file a bed plays: its one file, or for a PICK the one chosen.
    func bedFile(_ key: String) -> String {
        SOUNDS[key]![PICKED.contains(key) ? (mix.sounds[key]!.pick ?? 0) : 0]
    }

    /// A gain, then a stereo panner, into `key`'s sound bus and so its group and the master. Every
    /// voice gets the panner so a placed sound and an unplaced one are one shape.
    func chain(_ src: SfxSource, _ gain: Double, _ key: String) -> SfxVoice {
        let g = ctx.createGain()
        g.gain.value = gain
        let pan = ctx.createStereoPanner()
        src.connect(g)
        g.connect(pan).connect(soundBus[key] ?? groupBus[GROUP_OF[key] ?? ""] ?? master)
        return SfxVoice(src: src, gain: g, pan: pan)
    }

    /// Every fader in the tree, moved to what the mix says. (The web multiplies each by the panel's
    /// mute and solo; with no panel every node passes.)
    func setLevels(_ tau: Double = 0.02) {
        let t = ctx.currentTime
        out.gain.setTargetAtTime(mix.buses["master"]! * 1, t, tau)
        monitorNode["sfx"]!.gain.setTargetAtTime(1, t, tau)
        monitorNode["music"]!.gain.setTargetAtTime(1, t, tau)
        for key in ["player", "world"] { busNode[key]!.gain.setTargetAtTime(mix.buses[key]! * 1, t, tau) }
        for g in GROUPS { groupBus[g.key]!.gain.setTargetAtTime(mix.groups[g.key]! * 1, t, tau) }
        for key in soundBusKeys { soundBus[key]!.gain.setTargetAtTime(1, t, tau) }
        for v in radioVoices { v.gain.gain.setTargetAtTime(trackLevel(v.key), t, tau) }
    }

    func makeLoop(_ key: String, _ gain: Double = 0) -> SfxVoice {
        let file = bedFile(key)
        let src = ctx.createBufferSource()
        src.buffer = buffers[file]
        src.loop = true
        let w = loopWindow(src.buffer, LOOP_SECONDS[file] ?? src.buffer.duration)
        src.loopStart = w.start
        src.loopEnd = w.end
        // The two engine beds are the ones whose rate moves while they play.
        src.steersRate = key == "idle" || key == "locoLoop"
        let voice = chain(src, gain, key)
        voice.file = file
        voice.scale = 1
        src.start(0, w.start)
        return voice
    }

    /// A bed whose file is in, or nil, so a missing master is a quiet bed, not a trap.
    func tryLoop(_ key: String, _ gain: Double = 0) -> SfxVoice? {
        buffers[bedFile(key)] != nil ? makeLoop(key, gain) : nil
    }

    /// The PICK moved: start the new file and let the old one go. (Nothing moves it without the
    /// panel; kept because `update` calls it every frame on the web and it costs nothing.)
    func repick(_ key: String, _ voice: SfxVoice?) -> SfxVoice? {
        guard let voice, voice.file != bedFile(key) else { return voice }
        let level = voice.gain.gain.value
        stopVoice(voice, 0.05)
        return tryLoop(key, level)
    }

    /// How loud a placed sound is from `d` units off the listener: whole inside `near`, nothing past
    /// `far`, and squared between, which is closer to how a source fades than a straight line and
    /// keeps it from hanging around at half level across a whole block.
    func falloff(_ key: String, _ d: Double?) -> Double {
        guard let p = mix.place[key], let d else { return 1 }
        let k = max(0, min(1, (p.far - d) / max(1e-3, p.far - p.near)))
        return k * k
    }

    /// Point a voice at `{ d, pan, level }`: gain from the falloff, then the pan.
    func aim(_ voice: SfxVoice, _ key: String, _ at: SfxPlace, _ tau: Double) {
        let t = ctx.currentTime
        let level = (at.level ?? 1) * falloff(key, at.d)
        voice.gain.gain.setTargetAtTime(mix.sounds[key]!.gain * voice.scale * level, t, tau)
        if let pan = voice.pan {
            let p = max(-1, min(1, at.pan ?? 0)) * PAN_WIDTH
            pan.pan.setTargetAtTime(p, t, tau)
        }
    }

    func stopVoice(_ v: SfxVoice?, _ tau: Double? = nil) {
        guard let v else { return }
        let tau = tau ?? mix.engine.release
        let t = ctx.currentTime
        v.gain.gain.cancelScheduledValues(t)
        v.gain.gain.setTargetAtTime(0, t, tau)
        v.src.stop(t + tau * 6)
    }

    /// The police helicopter's rotor (game/policeheli.js). **Synthesised, as a stand-in**: there is
    /// no recording of one in the designer's set. Low-passed noise for the wash, chopped by a
    /// ROTOR_CHOP Hz tremolo for the blade slap, with a low sine under it for the thump. Runs silent
    /// all run like the siren, and the frame says how loud.
    ///
    /// The nodes are the web's, so the trace lines up; the engine does not build this graph, it
    /// plays one synth with these numbers under the gain returned here (SfxEngine `rotor`).
    func makeRotor() -> SfxGain {
        let length = Int(ctx.sampleRate * 2)
        let buffer = ctx.createBuffer(length: length)
        let noise = ctx.createBufferSource()
        noise.buffer = buffer
        noise.loop = true
        let lowpass = ctx.createBiquadFilter()
        lowpass.filterType = "lowpass"
        lowpass.frequency.value = 520
        lowpass.Q.value = 0.9
        let thump = ctx.createOscillator()
        thump.frequency.value = 58
        let thumpGain = ctx.createGain()
        thumpGain.gain.value = 0.55
        // The chop: a gain swung between 0.08 and 1 by a sine at the blade-pass rate.
        let chop = ctx.createGain()
        chop.gain.value = 0.54
        let lfo = ctx.createOscillator()
        lfo.frequency.value = ROTOR_CHOP
        let depth = ctx.createGain()
        depth.gain.value = 0.46
        lfo.connect(depth).connect(chop.gain)
        let g = ctx.createGain()
        g.gain.value = 0
        noise.connect(lowpass).connect(chop)
        thump.connect(thumpGain).connect(chop)
        chop.connect(g).connect(soundBus["rotor"]!)
        noise.start()
        thump.start()
        lfo.start()
        return g
    }

    /// The whole mix tree, up to the dash radio: everything but the voices.
    func buildGraph() {
        func gainNode(_ to: SfxNode) -> SfxGain { let g = ctx.createGain(); g.connect(to); return g }
        out = gainNode(ctx.destination)
        monitorNode["sfx"] = gainNode(out)
        master = gainNode(monitorNode["sfx"]!)
        master.gain.value = masterLevel()
        for key in ["player", "world"] { busNode[key] = gainNode(master) }
        for g in GROUPS { groupBus[g.key] = gainNode(busNode[g.bus]!) }
        for (key, parent) in GROUP_OF_LIST {
            soundBus[key] = gainNode(groupBus[parent]!)
            soundBusKeys.append(key)
        }
        soundBus["rotor"] = gainNode(groupBus["police"]!)
        soundBusKeys.append("rotor")
        monitorNode["music"] = gainNode(out)
        musicBus = gainNode(monitorNode["music"]!)
        musicBus.gain.value = musicLevel()
        setLevels(0.001)
        radioBus = ctx.createGain()
        buildDash()
        setDash(state.dashRadio, ctx.currentTime)
    }

    /// Any bed not running yet whose file has now decoded, so each starts the moment it can.
    func fillBeds() {
        if idle == nil { idle = tryLoop("idle") }
        if siren == nil { siren = tryLoop("siren") }
        if loco == nil { loco = tryLoop("locoLoop") }
        for key in AMBIENT where ambient[key] == nil { ambient[key] = tryLoop(key) }
        if rotor == nil { rotor = makeRotor() }
    }

    func decodeAll(_ keys: [String]) {
        for key in keys {
            if buffers[key] != nil || !SFX_FILE_SET.contains(key) { continue }
            if let buf = decode(key) {
                buffers[key] = buf
                state.loaded += 1
            }
        }
    }

    // In three waves, because the title menu's sound is the city's beds and on the web they used to
    // be the *last* thing it got: the spawn's takes go first (the one sound with a deadline, see
    // `play`) with the city bed and the dispatch lines, then the rest of the beds, then everything
    // else. Each wave is its own call so the app can decode on a background queue between them
    // (`start()` runs all three in a row, which is what the trace and a test do).

    /// The graph, and the first files: the spawn, the city bed, the backstory's lines.
    func startFirst() {
        buildGraph()
        rotor = makeRotor()
        decodeAll(SOUNDS["spawn"]! + [bedFile("city")] + SOUNDS["dispatch1"]! + SOUNDS["dispatch2"]!
            + SOUNDS["dispatch3"]! + SOUNDS["dispatch4"]!)
        fillBeds()
        // The station goes behind the effects while it is off the air (the title menu); on the air
        // already (no title screen) it waits only for the spawn and the city.
        startedRadioEarly = onAir || menuSongs
        if startedRadioEarly { startRadio() }
    }
    /// The files `startFirst` wants decoded before it runs.
    var firstFiles: [String] {
        SOUNDS["spawn"]! + [bedFile("city")] + SOUNDS["dispatch1"]! + SOUNDS["dispatch2"]!
            + SOUNDS["dispatch3"]! + SOUNDS["dispatch4"]!
    }
    /// The beds.
    func startBeds() {
        decodeAll(bedFiles)
        fillBeds()
    }
    var bedFiles: [String] { (["idle", "siren", "locoLoop"] + AMBIENT).map(bedFile) }
    /// Everything else, and the radio if it has not opened.
    func startRest() {
        decodeAll(SFX_FILES)
        fillBeds()
        if !startedRadioEarly && !onAir { startRadio() }
        state.ready = true
        if state.held { ctx.suspend() }
    }
    private var startedRadioEarly = false

    func start() {
        startFirst()
        startBeds()
        startRest()
    }

    /// Fire a one-shot. Answers the voice, or nil when nothing played (muted, inside the sound's
    /// `minGap`, the file missing, or a placed sound out of earshot).
    @discardableResult
    func play(_ name: String, _ o: SfxPlayOptions = SfxPlayOptions()) -> SfxVoice? {
        let voice = fire(name, o)
        onPlay?(name, voice != nil)
        return voice
    }

    /// Every `play`, as it is asked for and whether it sounded: the app's `-soundlog 1` (no web
    /// equivalent in the game; tools put the same hook on sfx.js's `play` to compare the two).
    var onPlay: ((_ name: String, _ played: Bool) -> Void)?

    private func fire(_ name: String, _ o: SfxPlayOptions) -> SfxVoice? {
        precondition(SFX_EVENTS.contains(name), "unknown sound: \(name)")
        // Gated on the graph, not on `ready`: `ready` waits for every file, and a one-shot only needs
        // its own. The spawn is why: it has the length of the city's entrance to land in.
        if out == nil || state.muted { return nil }
        let now = ctx.currentTime
        let gap = mix.minGap[name] ?? 0
        if gap != 0, let last = lastAt[name], now + o.delay - last < gap { return nil }
        guard let file = pickTake(name) else { return nil }
        // A placed one-shot too far away to hear is not played, and does not spend its gap, unless
        // it is `steered`: the plane and the rooftop chopper both *start* off the edge of the map,
        // past any sane `far`, and skipping them there meant they were never heard at all.
        if let at = o.at, !o.steered, PLACED.contains(name), (at.level ?? 1) * falloff(name, at.d) <= 0 { return nil }
        lastAt[name] = now + o.delay
        let src = ctx.createBufferSource()
        src.buffer = buffers[file]
        src.playbackRate.value = o.rate * mix.sounds[name]!.rate
        let voice = chain(src, o.gain * mix.sounds[name]!.gain, name)
        voice.file = file
        voice.scale = o.gain
        src.onended = { [weak voice] in voice?.ended = true }
        if let at = o.at {
            voice.gain.gain.value = o.gain * mix.sounds[name]!.gain * (at.level ?? 1) * falloff(name, at.d)
            voice.pan?.pan.value = max(-1, min(1, at.pan ?? 0)) * PAN_WIDTH
        }
        if o.from > 0 { src.start(now + o.delay, o.from) } else { src.start(now + o.delay) }
        return voice
    }

    /// Re-aim a placed one-shot that is still playing: the drawbridge, the chopper and the aeroplane
    /// are long sounds on things that move, or that the taxi moves past.
    func steer(_ voice: SfxVoice?, _ name: String, _ at: SfxPlace) {
        guard let voice, out != nil else { return }
        aim(voice, name, at, 0.15)
    }

    /// Fade out a voice `play()` returned: the drive-through speaker as the taxi leaves the lot.
    func release(_ voice: SfxVoice?, _ tau: Double = 0.3) { stopVoice(voice, tau) }

    /// The pill went down: the frame `boost.press()` answered true.
    func locoOn() {
        if !state.ready { return }
        play("locoLaunch")
        stopVoice(activate)
        activate = play("locoActivate")
        locoSince = ctx.currentTime
    }

    /// The hold ended: released, braked, run out, or the run over. Idempotent.
    func locoOff() {
        if !state.ready || locoSince < 0 { return }
        locoSince = -1
        stopVoice(activate, 0.15)
        activate = nil
    }

    /// The world has stopped with the clock still running: the bank job's cut and the robber's
    /// line, which keep the city's hum rather than suspending. Nothing calls `update` under those,
    /// so without this the engine beds hold whatever the last live frame set them to: a taxi that
    /// Loco'd into the bank kept revving its overdrive loop, at full pitch, the whole time the
    /// robber ran down the steps (Tyler, 2026-11-07). Settle the engine to a cab standing at the
    /// kerb instead. Every frame of the freeze; idempotent.
    func still() {
        if out == nil { return }
        let t = ctx.currentTime
        let e = mix.engine
        if locoSince >= 0 { locoOff(); locoStilled = true }
        if let loco { loco.gain.gain.setTargetAtTime(0, t, e.release) }
        if let idle { idle.src.playbackRate.setTargetAtTime(e.idleRateLo * mix.sounds["idle"]!.rate, t, e.pitchGlide) }
        stopVoice(signal, 0.03)
        signal = nil
        signalHand = nil
        stoppedFor = 0
    }

    /// Steer the beds off this frame's taxi.
    func update(_ dt: Double, _ taxi: SfxTaxi, _ o: SfxFrame) {
        // Not `ready`: that waits for every file, and the beds start as their own files land.
        if out == nil { return }
        let t = ctx.currentTime
        let v = max(0, taxi.v)
        let alive = !o.over && !o.menu && !taxi.crashed

        if !o.holding && locoSince >= 0 { locoOff() }
        // A pill still down when a `still()` freeze lets go: the overdrive is still on, so its loop
        // comes back, glided in from its `locoLoopAt` point rather than replaying the activate,
        // which is the press, and nobody pressed anything.
        if locoStilled {
            if o.holding && locoSince < 0 && state.ready { locoSince = t - mix.engine.locoLoopAt }
            locoStilled = false
        }

        // The engine. Pitched off speed, ducked under Loco, and gone with the run.
        let s = min(1, v / o.cruise)
        let locoUp = alive && locoSince >= 0
        let e = mix.engine
        idle = repick("idle", idle)
        loco = repick("locoLoop", loco)
        if let idle {
            let rate = (e.idleRateLo + (e.idleRateHi - e.idleRateLo) * s) * mix.sounds["idle"]!.rate
            idle.src.playbackRate.setTargetAtTime(rate, t, e.pitchGlide)
            let g = !alive ? 0 : mix.sounds["idle"]!.gain * (locoUp ? e.idleUnderLoco : 1)
            idle.gain.gain.setTargetAtTime(g, t, alive ? e.pitchGlide * 2 : 0.4)
        }
        if let loco {
            let over01 = max(0, min(1, (v - o.cruise) / max(1e-6, o.top - o.cruise)))
            let rate = (e.locoRateLo + (e.locoRateHi - e.locoRateLo) * over01)
                * mix.sounds["locoLoop"]!.rate
            loco.src.playbackRate.setTargetAtTime(rate, t, e.pitchGlide)
            let held = locoUp ? t - locoSince : 0
            let k = locoUp
                ? max(0, min(1, (held - e.locoLoopAt) / max(1e-3, e.locoLoopFade))) : 0
            loco.gain.gain.setTargetAtTime(mix.sounds["locoLoop"]!.gain * k, t, locoUp ? 0.3 : e.release)
        }

        // Pulling away from a stop. Not while the pill is up: the launch is that car's pull-away.
        if v < STOP_V { stoppedFor += dt } else {
            if v > GO_V && stoppedFor >= e.pullAwayHold && alive && !taxi.boost { play("accel") }
            if v > GO_V { stoppedFor = 0 }
        }

        // No brake sound when the taxi slows on its own. There used to be one, off the brake
        // *lamp*'s rising edge, and the lamp lights on any deceleration, so letting go of Loco
        // Mode screeched every time (Tyler, October 2026). The rule now is that a tyre sound means
        // rubber on the road: the pedal, the drift, the bootleg and the cornering slide.

        // Off a ramp. The landing has its own event (`traffic.onTaxiLand`); the takeoff is only
        // visible as `hopFrom` turning non-null, so it is read off the edge here.
        let air = taxi.air
        if air && !wasAir && alive { play("takeoff") }
        wasAir = air

        // The blinker. A fresh voice per window, so it opens on its first tick exactly as the lamp
        // opens lit (the sim restarts `signalT` on every change of hand). The master's ticks are
        // 0.9s apart, which is the sim's 1.1 Hz: they stay in step with the lamp.
        let hand = alive ? taxi.signalHand : nil
        if hand != signalHand {
            stopVoice(signal, 0.03)
            signal = hand != nil && buffers[SOUNDS["signal"]![0]] != nil && !state.muted
                ? makeLoop("signal", mix.sounds["signal"]!.gain) : nil
            signalHand = hand
        }
        if let signal {
            signal.gain.gain.setTargetAtTime(mix.sounds["signal"]!.gain, t, 0.02)
            signal.src.playbackRate.setTargetAtTime(mix.sounds["signal"]!.rate, t, 0.02)
        }

        // The siren. A bed like the idle rather than a voice started per chase: it runs silent all
        // run and the frame says how loud, so a chase that ends any of the ways one can (lost, bust,
        // the depot, a wreck) can never leave it wailing. A quarter-second glide, so a cop passing
        // the falloff's edge swells in rather than switching on. Gone with the run, like the engine.
        siren = repick("siren", siren)
        if let siren {
            let g = o.over ? 0 : mix.sounds["siren"]!.gain * siren.scale * max(0, min(1, o.siren))
            siren.gain.gain.setTargetAtTime(g, t, o.over ? 0.4 : 0.25)
            siren.src.playbackRate.setTargetAtTime(mix.sounds["siren"]!.rate * o.sirenRate, t, 0.02)
        }
        if let rotor {
            let g = o.over ? 0 : ROTOR_GAIN * max(0, min(1, o.rotor))
            rotor.gain.setTargetAtTime(g, t, o.over ? 0.4 : 0.3)
        }

        // The city's beds. Half a second's glide: a bed swelling as the taxi rounds the corner onto
        // the court reads as arriving, and a frame's worth of distance is never a step.
        for key in AMBIENT {
            ambient[key] = repick(key, ambient[key])
            guard let bed = ambient[key] else { continue }
            bed.src.playbackRate.setTargetAtTime(mix.sounds[key]!.rate, t, 0.02)
            var at = o.ambient[key] ?? SfxPlace(level: 0)
            let quiet = o.over && !o.city
            if quiet { at.level = 0 }
            aim(bed, key, at, quiet ? 0.6 : 0.5)
        }
    }

    /// Stop the clock under everything: the pause, which stops the world.
    func hold(_ on: Bool) {
        if on == state.held { return }
        state.held = on
        if out == nil { return }
        if on { ctx.suspend() } else { ctx.resume() }
    }

    func setMuted(_ on: Bool) {
        state.muted = on
        store?.setItem(SFX_MUTE_KEY, on ? "1" : "0")
        if out == nil { return }
        master.gain.setTargetAtTime(masterLevel(), ctx.currentTime, 0.02)
        musicBus.gain.setTargetAtTime(musicLevel(), ctx.currentTime, 0.02)
        if state.muted { stopVoice(signal, 0.02); signal = nil; signalHand = nil }
    }

    @discardableResult
    func toggleMuted() -> Bool { setMuted(!state.muted); return state.muted }

    /// The player's sliders, 0..1 each; either may be omitted. Applied at once.
    func setVolumes(effects: Double? = nil, music: Double? = nil) {
        func unit(_ v: Double?, _ was: Double) -> Double { v.map { $0.isFinite ? min(1, max(0, $0)) : was } ?? was }
        state.effects = unit(effects, state.effects)
        state.music = unit(music, state.music)
        if out == nil { return }
        master.gain.setTargetAtTime(masterLevel(), ctx.currentTime, 0.02)
        musicBus.gain.setTargetAtTime(musicLevel(), ctx.currentTime, 0.02)
    }

    /// Pull the radio down under a voice that has to be heard (true), or let it back up (false).
    func duckMusic(_ on: Bool) {
        if on == state.ducked { return }
        state.ducked = on
        if out == nil { return }
        // Slower back up than down: the speaker's first word should not be under the chorus, and the
        // song coming back over half a second reads as a fade rather than a switch.
        musicBus.gain.setTargetAtTime(musicLevel(), ctx.currentTime, on ? 0.12 : 0.5)
    }

    /// Fade the radio out for good: the game-over screen. Latched in `musicLevel`, so a slider or a
    /// duck released afterwards cannot bring it back; `newRun` and `offAir` are what undo it.
    func fadeOutMusic(_ seconds: Double = MUSIC_FADE_OUT) {
        if state.musicOut { return }
        state.musicOut = true
        if out == nil { return }
        let g = musicBus.gain, t = ctx.currentTime
        g.cancelScheduledValues(t)
        g.setValueAtTime(g.value, t)
        g.linearRampToValueAtTime(0, t + seconds)
    }
}
