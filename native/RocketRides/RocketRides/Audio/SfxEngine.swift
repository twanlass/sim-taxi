import AVFoundation

// The backend that makes a sound: `SfxBackend` (SfxGraph.swift) on AVAudioEngine.
//
// Sfx.swift builds the web's graph out of plain objects and schedules the web's curves on their
// params. This plays the *sources* of that graph and reads everything else off it:
//
//     effect players ─(varispeed)─┐
//     rotor synth ────────────────┴─ effects mixer ─ make-up (x8) ─┐
//     radio players ── radio mixer ── dash radio unit ─────────────┴─ main mixer ─ speakers
//
// **Where AVAudioEngine is not Web Audio, and what is done about each:**
//
//  - **No gain nodes, no automation.** A Web Audio GainNode is free and its param is sample
//    accurate; an AVAudioEngine node per gain would be hundreds of mixers, and nothing has a
//    timeline. So the gain tree is not built at all: a voice's level is the product of every gain
//    param on its path to the destination, read off the params' own timelines (`SfxParam.valueAt`)
//    by `update`, a hundred times a second, and set as the player's volume. The mixer eases each
//    change across one render block (measured: a linear ramp over the block, 512 frames offline),
//    so a curve arrives as ~10 ms straight pieces. The shortest curve in the game is a 20 ms time
//    constant.
//  - **A mixer input's volume stops at 1**, and the mix's product does not (Loco's launch is over 2
//    as shipped). Every player is turned down by `HEADROOM` and the effects mixer is followed by a
//    fixed gain that puts it back (measured: 0.125 in, +18.06 dB after, comes out at 1.0000003).
//  - **A volume set on the frame a sound starts ramps from the player's old volume** across the
//    first block the player has anything in (measured: 0.2 to 1 reached 0.63 by frame 511; and the
//    ramp does not run while the player is idle, so setting it early buys nothing: a horn asked for
//    at 0.067 came out at 1 for its first block). A pooled player's old volume is whatever its last
//    sound ended at, so every sound is led in by `LEAD` of silence (12 ms), which the ramp is spent
//    on. The ramp is a slew, not a time: at 256-frame blocks a step of 0.9 took ~1080 frames, so 576
//    frames cover a step of about 0.45, and with `HEADROOM` no voice's volume is ever that far from
//    another's. For the same reason every player starts at 0 rather than the mixer's own 1: set
//    before the engine first runs, a volume lands with no ramp at all. Everything is late by the
//    same amount, so nothing moves against anything else.
//  - **The pan is a balance, not Web Audio's panner.** A StereoPannerNode moves the far channel
//    *into* the near one; AVAudioMixing's pan only turns the far one down (measured: at -0.7, left
//    1.0, right 0.3). `aimed` converts: the pan and level that give each side the power the web's
//    panner would, given how alike the file's two channels are (`likeness`, measured at decode).
//  - **A source's rate is a varispeed unit**, 31 frames of latency and its own node, so only the
//    voices that need one get one: the two engine beds, and any one-shot started off 1.
//  - **Ended is the clock's doing**, not a callback's: `SfxSource.endAt` is known when a source
//    starts or is stopped, and `update` ends it then. The station's queue is driven off this.
//  - **The dash radio is one audio unit** (DashRadioUnit.swift) doing the web's filters and its
//    crush sample for sample, and the rotor is one synth. Their nodes exist in the graph (so the
//    trace lines up) and are read for their params.
//
// Everything here is called on the main thread, except `preload`.

final class SfxEngine: SfxBackend {
    /// What every player is turned down by, and the make-up gain after the mixer.
    static let HEADROOM = 8.0
    /// How long after it is asked for a sound starts: the silence it is led in by. See the top of the file.
    static let LEAD = 0.012
    /// A one-shot longer than this is read off disk as it plays instead of being held decoded: the
    /// 90 files are ~7 minutes, which is ~160 MB as float stereo and most of it in a dozen long ones.
    static let STREAM_OVER = 8.0

    let sampleRate = 48000.0
    let format: AVAudioFormat
    let engine = AVAudioEngine()
    /// Rendering to a buffer (`render`) instead of the speakers: the Mac tool, and any test.
    let offline: Bool
    /// The Sfx this plays for: where the dash radio's nodes and the bed list are read from.
    weak var sfx: Sfx? { didSet { if let sfx { pcmOnly = Set(sfx.bedFiles) } } }

    private let folder: URL
    private let effects = AVAudioMixerNode()
    private let makeup = AVAudioUnitEQ(numberOfBands: 1)
    private let radio = AVAudioMixerNode()
    private var dash: (node: AVAudioUnitEffect, kernel: DashRadioKernel)?
    private let rotorSynth: RotorSynth
    private var rotorNode: AVAudioSourceNode!
    private let leadIn: AVAudioPCMBuffer

    // MARK: Files

    private struct Sound {
        var buffer: AVAudioPCMBuffer?
        /// Read off disk as it plays: the file's place and its length in frames.
        var stream: (url: URL, frames: AVAudioFramePosition)?
        /// How alike its two channels are, -1...1 (1 for a mono master in a stereo file).
        var likeness = 1.0
    }
    private let lock = NSLock()
    private var sounds: [String: Sound] = [:]
    private var info: [String: SfxBuffer] = [:]
    /// Files that loop, which have to be held decoded whatever their length.
    private var pcmOnly: Set<String> = []

    // MARK: Voices

    private final class Voice {
        let player = AVAudioPlayerNode()
        let vari: AVAudioUnitVarispeed?
        /// A free voice's varispeed is bypassed: one with nothing to play still costs what a sounding one
        /// does, and ten of them were half of everything the sound engine rendered (measured offline on a Mac).
        var busy = false { didSet { if busy != oldValue { vari?.bypass = !busy } } }
        var volume: Float = -1, pan: Float = -2, rate: Float = -1
        init(pitched: Bool) { vari = pitched ? AVAudioUnitVarispeed() : nil; vari?.bypass = true }
    }
    private struct Request {
        let src: SfxSource
        let when: Double, offset: Double
        let duration: Double?
    }
    /// A source between its `start` and its end. `voice` is nil while it waits for the engine, and
    /// for one that has nothing to play with (no free voice, no file): it still ends on time.
    private final class Active {
        let req: Request
        var voice: Voice?
        var begun = false
        var likeness = 1.0
        var viaDash = false
        init(_ req: Request) { self.req = req }
    }
    private var plain: [Voice] = []
    private var pitched: [Voice] = []
    private var radioVoices: [Voice] = []
    private var actives: [Active] = []
    /// Voices taken from a sound still playing because the pool was empty. Should stay 0.
    private(set) var stolen = 0

    // The two sources that are synthesised rather than played.
    private var rotorSrc: SfxSource?
    private var rotorFrom: SfxNode?
    private var staticSrc: SfxSource?
    private var staticGain: SfxGain?

    // MARK: The clock

    private var startHost = 0.0
    private var heldTotal = 0.0
    private var heldSince: Double?
    /// Why the clock is stopped, if it is: the game's own hold, the app in the background, a phone call.
    private var frozen: Set<String> = []
    /// The engine was stopped under us (a route change, an interruption): every player lost what it
    /// was playing and has to be given it again.
    private var needsRestore = false
    private var lastStartTry = -Double.infinity
    /// Another app may have taken the audio session: it has to be made active again before the
    /// engine will start. Stays set until that works, so a refusal (a call still going) is retried.
    private var sessionLost = false
    /// When the app last came back to the front, on the host clock. See `STALE_INTERRUPTION`.
    private var frontAt = -Double.infinity
    /// An interruption reported this soon after the app comes back (seconds) happened while it was
    /// away: iOS holds the notification until the app runs again, and may never send its end. A
    /// guess at comfortably longer than the delivery takes, not measured.
    private static let STALE_INTERRUPTION = 2.0
    private var timer: Timer?
    private var observers: [NSObjectProtocol] = []

    /// How far ahead of the host clock the engine is already rendering. See `begin`.
    private(set) var pipeline = 0.0

    private var lastRenderHost = 0.0
    private var blockSeconds = 0.025

    /// The engine renders each block some way ahead of when it is heard, and stamps it with when
    /// that will be. A player told to start at a host time nearer than that starts late, by however
    /// much it missed by (measured on a Mac: 29 ms late for "now", exact for 100 ms ahead), which
    /// would put a sound asked for now out of step with one scheduled behind it. So everything is
    /// started this far ahead: the furthest ahead a block has been seen stamped, and a block more
    /// (37 to 43 ms on that Mac, at 512-frame blocks; it settles within the first few ticks).
    /// (`presentationLatency` is not this number: it read 1.25 ms on the same Mac.)
    private func measurePipeline() {
        guard let t = engine.outputNode.lastRenderTime, t.isHostTimeValid else { return }
        let host = AVAudioTime.seconds(forHostTime: t.hostTime)
        if host == lastRenderHost { return }
        // The tick sees every block or every few: the shortest step between two stamps is one block.
        if lastRenderHost > 0, host > lastRenderHost + 0.001 { blockSeconds = min(blockSeconds, host - lastRenderHost) }
        lastRenderHost = host
        let ahead = host - SfxEngine.hostNow() + blockSeconds
        if ahead > pipeline { pipeline = min(0.2, ahead) }
    }

    private static func hostNow() -> Double { AVAudioTime.seconds(forHostTime: mach_absolute_time()) }

    var currentTime: Double {
        if offline { return Double(engine.manualRenderingSampleTime) / sampleRate }
        return (heldSince ?? SfxEngine.hostNow()) - startHost - heldTotal
    }

    /// - Parameters:
    ///   - folder: where the `.m4a` files are (`Bundle.main.resourceURL/audio` in the app).
    ///   - offline: render to a buffer with `render` instead of playing.
    ///   - voices: how many one-shots and beds can sound at once, and how many of them off pitch.
    init(folder: URL, offline: Bool = false, voices: Int = 22, pitchedVoices: Int = 10) {
        self.folder = folder
        self.offline = offline
        format = AVAudioFormat(standardFormatWithSampleRate: sampleRate, channels: 2)!
        rotorSynth = RotorSynth(sampleRate: sampleRate)
        let lead = AVAudioFrameCount((SfxEngine.LEAD * sampleRate).rounded())
        leadIn = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: lead)!
        leadIn.frameLength = lead     // a new buffer is zeroed
        rotorNode = rotorSynth.node(format: format)
        if offline {
            // 256 frames, the phone's block: what `LEAD` is sized against.
            try? engine.enableManualRenderingMode(.offline, format: format, maximumFrameCount: 256)
        } else {
            SfxEngine.session()
        }

        engine.attach(effects)
        engine.attach(makeup)
        engine.attach(radio)
        engine.attach(rotorNode)
        makeup.bands[0].bypass = true
        makeup.globalGain = Float(20 * log10(SfxEngine.HEADROOM))
        engine.connect(effects, to: makeup, format: format)
        engine.connect(makeup, to: engine.mainMixerNode, format: format)
        engine.connect(rotorNode, to: effects, format: format)
        rotorNode.volume = 0
        dash = DashRadioUnit.make()
        if let dash {
            engine.attach(dash.node)
            engine.connect(radio, to: dash.node, format: format)
            engine.connect(dash.node, to: engine.mainMixerNode, format: format)
            dash.kernel.target.inGain = Float(SfxEngine.HEADROOM)
        } else {
            // No unit: the station plays clean, with no speaker in the car and no gain over 1.
            NSLog("[sfx] the dash radio unit would not load: the radio plays clean")
            engine.connect(radio, to: engine.mainMixerNode, format: format)
        }
        func pool(_ n: Int, pitched: Bool, into mixer: AVAudioMixerNode) -> [Voice] {
            (0..<n).map { _ in
                let v = Voice(pitched: pitched)
                engine.attach(v.player)
                v.player.volume = 0
                v.volume = 0
                if let vari = v.vari {
                    engine.attach(vari)
                    engine.connect(v.player, to: vari, format: format)
                    engine.connect(vari, to: mixer, format: format)
                } else {
                    engine.connect(v.player, to: mixer, format: format)
                }
                return v
            }
        }
        plain = pool(voices, pitched: false, into: effects)
        pitched = pool(pitchedVoices, pitched: true, into: effects)
        // The station: a track, the one scheduled behind it, and the DJ talking over the join.
        radioVoices = pool(4, pitched: false, into: radio)

        startHost = SfxEngine.hostNow()
        engine.prepare()
        startEngine()
        if !offline {
            let t = Timer(timeInterval: 0.01, repeats: true) { [weak self] _ in self?.update() }
            RunLoop.main.add(t, forMode: .common)
            timer = t
            observe()
        }
    }

    deinit {
        timer?.invalidate()
        for o in observers { NotificationCenter.default.removeObserver(o) }
        engine.stop()
    }

    // MARK: - The session, and the engine being stopped under us

    private static func session() {
        #if os(iOS) || os(tvOS)
        // `.playback`, as the web asks for (`navigator.audioSession.type = 'playback'`): the game
        // plays through the silent switch, since it carries its own music, and stops the player's
        // own rather than mixing with it. 5 ms blocks: 256 frames, which `LEAD` is sized against.
        let s = AVAudioSession.sharedInstance()
        try? s.setCategory(.playback, mode: .default)
        try? s.setPreferredSampleRate(48000)
        try? s.setPreferredIOBufferDuration(0.005)
        try? s.setActive(true)
        #endif
    }

    private func observe() {
        let nc = NotificationCenter.default
        // A route change (headphones in or out) stops the engine and leaves every player empty.
        observers.append(nc.addObserver(forName: .AVAudioEngineConfigurationChange, object: engine, queue: .main) { [weak self] _ in
            self?.needsRestore = true
        })
        #if os(iOS) || os(tvOS)
        observers.append(nc.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { [weak self] note in
            guard let self, let raw = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
                  let type = AVAudioSession.InterruptionType(rawValue: raw) else { return }
            self.sessionLost = true
            self.needsRestore = true
            if type == .began {
                if !self.frozen.contains("background") && SfxEngine.hostNow() - self.frontAt < SfxEngine.STALE_INTERRUPTION {
                    // Held (the pause)? The session is taken back when the hold lifts, in `startEngine`.
                    if self.frozen.isEmpty { self.restart() }
                } else {
                    self.freeze("interrupted", true)
                }
            } else {
                // Taken back by `startEngine`, which waits for the app to be in front: making the
                // session active from the background would cut off whatever the player went to.
                self.freeze("interrupted", false)
            }
        })
        observers.append(nc.addObserver(forName: AVAudioSession.mediaServicesWereResetNotification, object: nil, queue: .main) { [weak self] _ in
            SfxEngine.session()
            self?.sessionLost = true
            self?.needsRestore = true
        })
        #endif
    }

    /// The app going to the background and coming back. The audio clock stops with it, the way the
    /// web's context does under a hidden page, so the station carries on from where it was.
    ///
    /// **Coming back does not wait to be told an interruption is over.** An app that plays sound takes
    /// the session while this one is away, and iOS does not promise the `.ended` that goes with the
    /// `.began`: waiting for it left the game silent until it was relaunched (Tyler, December 2026).
    /// So the return clears the interruption itself, and takes the session back in `startEngine`.
    func setBackgrounded(_ on: Bool) {
        if on { freeze("background", true); return }
        guard frozen.contains("background") else { return }
        frontAt = SfxEngine.hostNow()
        sessionLost = true
        needsRestore = true
        // Stopped, not left paused: the hardware it was paused on may have been given away.
        engine.stop()
        frozen.remove("interrupted")
        freeze("background", false)
    }

    /// The app is frontmost again. After a trip to the background `setBackgrounded` has done the work;
    /// this is for what covers the app without backgrounding it (Control Center, Siri, a declined
    /// call), and for a start that was refused a moment ago on the way in.
    func becameActive() {
        frontAt = SfxEngine.hostNow()
        if frozen.contains("interrupted") {
            sessionLost = true
            needsRestore = true
            freeze("interrupted", false)
        } else if frozen.isEmpty && !engine.isRunning {
            restart()
        }
    }

    /// Stop whatever is left of the engine, start it again and give every player its sound back.
    private func restart() {
        engine.stop()
        needsRestore = true
        startEngine()
        rearm()
    }

    // SfxBackend: the game's own hold (the pause, the New Move card).
    func suspend() { freeze("hold", true) }
    func resume() { freeze("hold", false) }

    private func freeze(_ why: String, _ on: Bool) {
        let was = !frozen.isEmpty
        if on { frozen.insert(why) } else { frozen.remove(why) }
        let now = !frozen.isEmpty
        if was == now { return }
        if now {
            if !offline {
                heldSince = SfxEngine.hostNow()
                engine.pause()
            }
        } else {
            if !offline, let since = heldSince {
                heldTotal += SfxEngine.hostNow() - since
                heldSince = nil
            }
            startEngine()
            rearm()
            update()
        }
    }

    private func startEngine() {
        if engine.isRunning || !frozen.isEmpty { return }
        lastStartTry = SfxEngine.hostNow()
        #if os(iOS) || os(tvOS)
        if sessionLost {
            // Refused while something with a better claim has it (a phone call): `update` tries again.
            do { try AVAudioSession.sharedInstance().setActive(true) } catch {
                NSLog("[sfx] the audio session was refused: \(error)")
                return
            }
            sessionLost = false
        }
        #endif
        do { try engine.start() } catch { NSLog("[sfx] the audio engine would not start: \(error)") }
        pipeline = 0
        lastRenderHost = 0
    }

    /// After the clock has stood still: anything that had not reached the speakers yet was started
    /// against a host time that has since gone by, so it is started again from the clock. After the
    /// engine was stopped under us, that is everything.
    private func rearm() {
        if offline && !needsRestore { return }
        guard engine.isRunning else { return }
        let now = currentTime
        for a in actives where a.begun {
            if !needsRestore && a.req.src.startAt + SfxEngine.LEAD + pipeline <= now { continue }
            if let v = a.voice { v.player.stop(); v.busy = false }
            a.voice = nil
            a.begun = false
        }
        needsRestore = false
    }

    // MARK: - Files

    /// Decode files ahead of `Sfx` asking for them. Safe on a background queue: this is where the
    /// time goes (~1 s for the lot on a phone), and `decode` then answers from what is here.
    func preload(_ names: [String]) {
        for name in names { _ = load(name) }
    }

    /// `Sfx`'s `decode`: the file as the logic sees it (its name and its length), or nil if it is
    /// not there. AVAudioFile takes the AAC priming off the front, so a buffer is its master's
    /// length and `loopWindow` starts it at 0 (decodeAudioData in Safari leaves it on).
    func decode(_ name: String) -> SfxBuffer? { load(name) }

    private func load(_ name: String) -> SfxBuffer? {
        lock.lock()
        let known = info[name]
        let held = pcmOnly.contains(name)
        lock.unlock()
        if let known { return known }
        let url = folder.appendingPathComponent(name + ".m4a")
        guard let file = try? AVAudioFile(forReading: url), file.length > 0 else { return nil }
        let native = file.processingFormat
        let same = native.sampleRate == sampleRate && native.channelCount == 2
        let seconds = Double(file.length) / native.sampleRate
        var sound = Sound()
        var frames = Double(file.length)
        if same && seconds > SfxEngine.STREAM_OVER && !held {
            sound.stream = (url, file.length)
            // Its first four seconds, for how alike the two sides are.
            if let head = AVAudioPCMBuffer(pcmFormat: native, frameCapacity: AVAudioFrameCount(min(file.length, 192000))),
               (try? file.read(into: head, frameCount: head.frameCapacity)) != nil {
                sound.likeness = SfxEngine.likeness(head)
            }
        } else {
            guard let buffer = SfxEngine.read(file, as: format) else { return nil }
            sound.buffer = buffer
            sound.likeness = SfxEngine.likeness(buffer)
            frames = Double(buffer.frameLength)
        }
        let out = SfxBuffer(name: name, duration: frames / sampleRate)
        lock.lock()
        defer { lock.unlock() }
        if let raced = info[name] { return raced }
        sounds[name] = sound
        info[name] = out
        return out
    }

    private static func read(_ file: AVAudioFile, as format: AVAudioFormat) -> AVAudioPCMBuffer? {
        let native = file.processingFormat
        file.framePosition = 0
        guard let raw = AVAudioPCMBuffer(pcmFormat: native, frameCapacity: AVAudioFrameCount(file.length)),
              (try? file.read(into: raw)) != nil else { return nil }
        if native.sampleRate == format.sampleRate && native.channelCount == format.channelCount { return raw }
        // Not 48 kHz stereo (none of the shipped files): made so, so that every player has one format.
        guard let converter = AVAudioConverter(from: native, to: format) else { return nil }
        let cap = AVAudioFrameCount(Double(raw.frameLength) * format.sampleRate / native.sampleRate) + 64
        guard let out = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: cap) else { return nil }
        var fed = false
        var error: NSError?
        converter.convert(to: out, error: &error) { _, status in
            if fed { status.pointee = .endOfStream; return nil }
            fed = true
            status.pointee = .haveData
            return raw
        }
        return error == nil ? out : nil
    }

    /// The correlation of a buffer's two channels, on every 16th frame.
    private static func likeness(_ b: AVAudioPCMBuffer) -> Double {
        guard b.format.channelCount >= 2, let d = b.floatChannelData else { return 1 }
        var ll = 0.0, rr = 0.0, lr = 0.0
        var i = 0
        let n = Int(b.frameLength)
        while i < n {
            let l = Double(d[0][i]), r = Double(d[1][i])
            ll += l * l; rr += r * r; lr += l * r
            i += 16
        }
        let den = (ll * rr).squareRoot()
        return den > 1e-12 ? max(-1, min(1, lr / den)) : 1
    }

    /// `count` frames of a buffer from `from`, without copying them.
    private static func slice(_ b: AVAudioPCMBuffer, _ from: Int, _ count: Int) -> AVAudioPCMBuffer? {
        if from == 0 && count == Int(b.frameLength) { return b }
        guard count > 0, from >= 0, from + count <= Int(b.frameLength), let d = b.floatChannelData else { return nil }
        let channels = Int(b.format.channelCount)
        let list = AudioBufferList.allocate(maximumBuffers: channels)
        for c in 0..<channels {
            list[c] = AudioBuffer(mNumberChannels: 1, mDataByteSize: UInt32(count * 4), mData: UnsafeMutableRawPointer(d[c] + from))
        }
        // The slice keeps the whole buffer alive for as long as a player holds it.
        return AVAudioPCMBuffer(pcmFormat: b.format, bufferListNoCopy: list.unsafePointer) { _ in
            _ = b
            free(list.unsafeMutablePointer)
        }
    }

    // MARK: - SfxBackend: sources

    func start(_ src: SfxSource, when: Double, offset: Double, duration: Double?) {
        if src.buffer.name.hasPrefix("synth:") {
            // The rotor's noise (two seconds of it) or the dash radio's static (six): both are made
            // here, so the source only says that it is running and where its level is read from.
            if src.buffer.duration < 4 {
                rotorSrc = src
                // noise -> lowpass -> chop -> the gain `makeRotor` answers with.
                rotorFrom = src.outs.first?.outs.first?.outs.first
            } else {
                staticSrc = src
                staticGain = src.outs.first as? SfxGain
            }
            return
        }
        actives.append(Active(Request(src: src, when: when, offset: offset, duration: duration)))
        begin()
    }

    func stop(_ src: SfxSource, when: Double) {
        // `src.endAt` has it; `update` ends the source then. Now, if that is now.
        if when <= currentTime { sweep() }
    }

    /// Start every source that is waiting, if the engine is there to start it on.
    private func begin() {
        guard engine.isRunning, frozen.isEmpty else { return }
        for a in actives where !a.begun { begin(a) }
    }

    private func begin(_ a: Active) {
        a.begun = true
        let src = a.req.src
        lock.lock()
        let sound = sounds[src.buffer.name]
        lock.unlock()
        guard var sound else { return }
        let now = currentTime
        let to = path(src.outs.first)
        a.viaDash = to.dash
        a.likeness = sound.likeness
        let rate = src.playbackRate.value
        // How far in it already is: a source started again after the engine was stopped under us.
        let late = max(0, now - src.startAt) * rate
        let delay = max(0, src.startAt - now)

        let sr = sampleRate
        func frame(_ seconds: Double) -> Int { Int((seconds * sr).rounded()) }
        if src.loop && sound.buffer == nil, let stream = sound.stream, let file = try? AVAudioFile(forReading: stream.url) {
            // A loop of a file that was left on disk (no shipped bed is: see `pcmOnly`).
            sound.buffer = SfxEngine.read(file, as: format)
        }
        let total = sound.buffer.map { Int($0.frameLength) } ?? Int(sound.stream?.frames ?? 0)
        var from = frame(a.req.offset)
        var count = 0
        var loopFrom = 0, loopCount = 0
        if src.loop {
            loopFrom = min(total, max(0, frame(src.loopStart)))
            loopCount = min(total, frame(src.loopEnd)) - loopFrom
            if loopCount <= 0 { loopFrom = 0; loopCount = total }
            if loopCount <= 0 { return }
            from = max(0, from) + frame(late)
            if from >= loopFrom + loopCount { from = loopFrom + (from - loopFrom) % loopCount }
            count = loopFrom + loopCount - from
        } else {
            from += frame(late)
            let length = a.req.duration.map { frame(a.req.offset + $0) } ?? total
            count = min(total, length) - from
            if from < 0 || count <= 0 { return }
        }

        guard let voice = take(pitched: src.steersRate || rate != 1, radio: to.dash) else { return }
        a.voice = voice
        voice.busy = true
        set(voice, a, to)
        if let vari = voice.vari { vari.rate = Float(rate); voice.rate = Float(rate) }

        let player = voice.player
        // Offline, a player's own clock starts on the block after `play`, which is now: the delay is
        // a place on it. On the speakers the player is started *at* a host time instead, which is
        // the same clock `currentTime` reads, so two tracks scheduled end to end meet on the sample.
        let at: AVAudioTime? = nil
        // The lead-in: silence for the volume's ramp to happen in (see the top of the file).
        player.scheduleBuffer(leadIn, at: offline ? AVAudioTime(sampleTime: AVAudioFramePosition(frame(delay)), atRate: sr) : nil, options: [])
        if let buffer = sound.buffer {
            if src.loop {
                if from != loopFrom, let head = SfxEngine.slice(buffer, from, count) {
                    player.scheduleBuffer(head, at: at, options: [])
                    if let body = SfxEngine.slice(buffer, loopFrom, loopCount) { player.scheduleBuffer(body, at: nil, options: [.loops]) }
                } else if let body = SfxEngine.slice(buffer, loopFrom, loopCount) {
                    player.scheduleBuffer(body, at: at, options: [.loops])
                }
            } else if let part = SfxEngine.slice(buffer, from, count) {
                player.scheduleBuffer(part, at: at, options: [])
            }
        } else if let stream = sound.stream, let file = try? AVAudioFile(forReading: stream.url) {
            // A file of its own for each play: a player reads it from its own thread.
            player.scheduleSegment(file, startingFrame: AVAudioFramePosition(from), frameCount: AVAudioFrameCount(count), at: at)
        }
        if offline {
            player.play()
        } else {
            player.play(at: AVAudioTime(hostTime: AVAudioTime.hostTime(forSeconds: SfxEngine.hostNow() + delay + pipeline)))
        }
    }

    /// A free voice of the right kind; failing that, the one whose sound has the least left to play.
    private func take(pitched wantPitched: Bool, radio: Bool) -> Voice? {
        let pool = radio ? radioVoices : wantPitched ? pitched : plain
        if let free = pool.first(where: { !$0.busy }) { return free }
        // An unpitched sound can sit on a pitched voice at rate 1.
        if !radio && !wantPitched, let free = pitched.first(where: { !$0.busy }) { return free }
        var victim: Active?
        for a in actives where a.voice != nil && !a.req.src.loop && pool.contains(where: { $0 === a.voice }) {
            if victim == nil || a.req.src.endAt < victim!.req.src.endAt { victim = a }
        }
        guard let victim, let voice = victim.voice else { return nil }
        stolen += 1
        voice.player.stop()
        victim.voice = nil
        return voice
    }

    // MARK: - Reading the graph

    /// The product of the gains from `node` to the destination, the pan on the way, and whether the
    /// way goes through the dash radio (in which case it is the product up to there).
    private func path(_ node: SfxNode?) -> (gain: Double, pan: Double, dash: Bool) {
        var gain = 1.0, pan = 0.0
        var node = node
        while let n = node, n.id != 0 {
            if let g = n as? SfxGain {
                gain *= g.gain.value
            } else if let p = n as? SfxPanner {
                pan = p.pan.value
            } else if n is SfxBiquad {
                return (gain, pan, true)
            }
            node = n.outs.first
        }
        return (gain, pan, false)
    }

    /// Web Audio's stereo panner, on a balance control. The panner at `pan` leaves the near side
    /// alone, adds `cos` of the far side to it and leaves `sin` of the far side where it was; a
    /// balance can only turn the far side down. So: turn the whole voice up to the level the near
    /// side would have reached, and the far side down to its share. Exact in power for a file whose
    /// two sides are as loud as each other and `likeness` alike.
    static func aimed(pan: Double, likeness: Double) -> (pan: Double, gain: Double) {
        let p = max(-1, min(1, pan))
        if p == 0 { return (0, 1) }
        let x = (1 - abs(p)) * Double.pi / 2
        let near = (1 + cos(x) * cos(x) + 2 * cos(x) * likeness).squareRoot()
        if near < 1e-6 { return (p, 1) }
        let far = sin(x) / near
        return ((p < 0 ? -1 : 1) * (1 - min(1, far)), near)
    }

    private func set(_ voice: Voice, _ a: Active, _ to: (gain: Double, pan: Double, dash: Bool)) {
        var gain = to.gain / SfxEngine.HEADROOM
        var pan = 0.0
        if to.dash {
            // With no dash unit there is nothing after the radio's mixer to carry the rest of the way.
            if dash == nil, let sfx, let level = sfx.dash?.level { gain = to.gain * path(level).gain }
        } else if to.pan != 0 {
            let aim = SfxEngine.aimed(pan: to.pan, likeness: a.likeness)
            pan = aim.pan
            gain *= aim.gain
        }
        let volume = Float(max(0, min(1, gain)))
        if volume != voice.volume { voice.player.volume = volume; voice.volume = volume }
        if Float(pan) != voice.pan { voice.player.pan = Float(pan); voice.pan = Float(pan) }
        if let vari = voice.vari {
            let rate = Float(max(0.25, min(4, a.req.src.playbackRate.value)))
            if rate != voice.rate { vari.rate = rate; voice.rate = rate }
        }
    }

    // MARK: - The tick

    /// End what has ended.
    private func sweep() {
        let now = currentTime
        var ended: [SfxSource] = []
        // A voice is kept until its last sample is out: `LEAD` late, and the varispeed's own latency.
        actives.removeAll { a in
            let src = a.req.src
            guard src.endAt + (a.voice != nil ? SfxEngine.LEAD + pipeline + 0.002 : 0) <= now else { return false }
            if let v = a.voice { v.player.stop(); v.busy = false }
            ended.append(src)
            return true
        }
        if let s = staticSrc, s.endAt <= now { staticSrc = nil; staticGain = nil; ended.append(s) }
        if let s = rotorSrc, s.endAt <= now { rotorSrc = nil; rotorFrom = nil; ended.append(s) }
        // After the list is settled: `onended` is the station queueing its next track.
        for src in ended {
            src.done = true
            let fn = src.onended
            src.onended = nil
            fn?()
        }
    }

    /// Read the graph into the engine: every voice's level, pan and rate, the dash radio, the
    /// rotor, and whatever has ended. A timer calls it a hundred times a second while the engine is
    /// on the speakers; calling it from the frame as well is harmless.
    func update() {
        if !frozen.isEmpty { return }
        if !engine.isRunning && !offline && SfxEngine.hostNow() - lastStartTry > 1 {
            // Stopped under us and not by us (a route change), or refused the session: try again, a
            // second apart.
            needsRestore = true
            startEngine()
            rearm()
        }
        if !offline { measurePipeline() }
        sweep()
        begin()
        for a in actives {
            guard let voice = a.voice else { continue }
            set(voice, a, path(a.req.src.outs.first))
        }
        if rotorSrc != nil, let from = rotorFrom {
            let level = path(from).gain
            rotorSynth.on = level > 1e-5
            rotorNode.volume = Float(max(0, min(1, level / SfxEngine.HEADROOM)))
        } else {
            rotorSynth.on = false
        }
        if let dash, let nodes = sfx?.dash {
            var p = DashRadioParams()
            p.inGain = Float(SfxEngine.HEADROOM)
            p.lowHz = Float(nodes.low.frequency.value)
            p.bumpDb = Float(nodes.bump.gain.value)
            p.highHz = Float(nodes.high.frequency.value)
            p.crushOut = Float(nodes.crushOut.gain.value)
            p.clean = Float(nodes.clean.gain.value)
            p.outGain = Float(path(nodes.level).gain)
            p.staticGain = staticSrc != nil && (staticSrc?.startAt ?? 0) <= currentTime ? Float(staticGain?.gain.value ?? 0) : 0
            dash.kernel.target = p
        }
    }

    /// How much low end the music has right now, 0...1, for the street racer's underglow
    /// (`sfx.bass()` on the web). **Not the web's number**: that is three bins of a 1024-point FFT
    /// on a dB scale; this is the power under 150 Hz on the same -100...-30 dB scale, moved by what a
    /// Blackman window takes off a bin. It rises and falls with the kick the same way.
    func bass() -> Double {
        guard let power = dash?.kernel.bassPower, power > 0 else { return 0 }
        let db = 10 * log10(Double(power)) - 18.6
        return max(0, min(1, (db + 100) / 70))
    }

    /// What the effects mixer is putting out (after the make-up gain), for a test to listen to.
    func tapEffects(_ block: @escaping (AVAudioPCMBuffer, AVAudioTime) -> Void) {
        makeup.installTap(onBus: 0, bufferSize: 256, format: format, block: block)
    }

    /// How many sounds are playing, for a test.
    var playing: Int { actives.filter { $0.voice != nil }.count }

    // MARK: - Offline

    /// Offline only: run the clock on `seconds` and answer what came out. `each` is called before
    /// every block with the clock, for whatever the test wants to do at that moment.
    func render(seconds: Double, each: ((Double) -> Void)? = nil) throws -> AVAudioPCMBuffer {
        precondition(offline, "render is for an offline engine")
        let total = AVAudioFrameCount((seconds * sampleRate).rounded())
        let out = AVAudioPCMBuffer(pcmFormat: engine.manualRenderingFormat, frameCapacity: max(1, total))!
        let block = AVAudioPCMBuffer(pcmFormat: engine.manualRenderingFormat, frameCapacity: engine.manualRenderingMaximumFrameCount)!
        while out.frameLength < total {
            let n = min(block.frameCapacity, total - out.frameLength)
            each?(currentTime)
            update()
            let at = Int(out.frameLength)
            if !frozen.isEmpty || !engine.isRunning {
                // Held: the clock stands still and nothing comes out.
                for c in 0..<Int(out.format.channelCount) { memset(out.floatChannelData![c] + at, 0, Int(n) * 4) }
                out.frameLength += n
                continue
            }
            let status = try engine.renderOffline(n, to: block)
            guard status == .success else { throw NSError(domain: "SfxEngine", code: Int(status.rawValue)) }
            for c in 0..<Int(out.format.channelCount) {
                memcpy(out.floatChannelData![c] + at, block.floatChannelData![c], Int(block.frameLength) * 4)
            }
            out.frameLength += block.frameLength
        }
        return out
    }
}
