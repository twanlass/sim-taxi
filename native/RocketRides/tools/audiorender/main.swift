import AVFoundation

// Plays the game's sounds through Audio/SfxEngine.swift into a buffer and checks what came out.
// Offline: AVAudioEngine's manual rendering mode, so no speakers and no audio hardware.
//   tools/audiorender/build.sh && build/audio/audiorender [assets/audio] [--realtime]
// `--realtime` also starts a real engine for two seconds with its output turned off, to check that
// a sound scheduled against the host clock starts when it was asked to.

let args = CommandLine.arguments
// The repo's own files, found from wherever this is run: the first `assets/audio` above the working folder.
let root: URL = {
    var dir = URL(fileURLWithPath: FileManager.default.currentDirectoryPath)
    for _ in 0..<6 {
        let at = dir.appendingPathComponent("assets/audio")
        if FileManager.default.fileExists(atPath: at.appendingPathComponent("mix.json").path) { return at }
        dir = dir.deletingLastPathComponent()
    }
    return dir
}()
let folder = args.dropFirst().first { !$0.hasPrefix("--") }.map { URL(fileURLWithPath: $0) } ?? root
let SR = 48000.0
let LEAD = Int((SfxEngine.LEAD * SR).rounded())

setvbuf(stdout, nil, _IONBF, 0)
var failures = 0
func check(_ ok: Bool, _ what: String) {
    print("\(ok ? "ok  " : "FAIL") \(what)")
    if !ok { failures += 1 }
}
func f(_ x: Double, _ n: Int = 4) -> String { String(format: "%.\(n)f", x) }

final class Memory: SfxStore {
    var items: [String: String] = [:]
    func getItem(_ key: String) -> String? { items[key] }
    func setItem(_ key: String, _ value: String) { items[key] = value }
}

/// An engine and the game's Sfx on it, started the way the app starts it.
func rig(offline: Bool = true, seed: Int = 1234) -> (SfxEngine, Sfx) {
    let engine = SfxEngine(folder: folder, offline: offline)
    let ctx = SfxContext(backend: engine)
    let rng = Rng(seed)
    let sfx = Sfx(ctx: ctx, mix: SfxMix.load(try? Data(contentsOf: folder.appendingPathComponent("mix.json"))),
                  random: rng.next, decode: engine.decode, store: Memory(),
                  menuMusic: true, menuSongs: false, radioFade: true, radioSwell: true)
    engine.sfx = sfx
    sfx.start()
    return (engine, sfx)
}

func file(_ name: String) -> AVAudioPCMBuffer {
    let file = try! AVAudioFile(forReading: folder.appendingPathComponent(name + ".m4a"))
    let b = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: AVAudioFrameCount(file.length))!
    try! file.read(into: b)
    return b
}
func rms(_ b: AVAudioPCMBuffer, _ ch: Int, _ from: Int, _ to: Int) -> Double {
    let a = max(0, from), z = min(Int(b.frameLength), to)
    if z <= a { return 0 }
    var s = 0.0
    for i in a..<z { let x = Double(b.floatChannelData![ch][i]); s += x * x }
    return (s / Double(z - a)).squareRoot()
}
func first(_ b: AVAudioPCMBuffer, over: Float = 1e-5) -> Int {
    for i in 0..<Int(b.frameLength) where abs(b.floatChannelData![0][i]) + abs(b.floatChannelData![1][i]) > over { return i }
    return -1
}
func last(_ b: AVAudioPCMBuffer, over: Float = 1e-5) -> Int {
    var i = Int(b.frameLength) - 1
    while i >= 0 { if abs(b.floatChannelData![0][i]) + abs(b.floatChannelData![1][i]) > over { return i }; i -= 1 }
    return -1
}
/// The gain the web's graph gives a voice: its own gain and every bus above it.
func webGain(_ node: SfxNode?) -> Double {
    var g = 1.0
    var node = node
    while let n = node, n.id != 0 {
        if let gn = n as? SfxGain { g *= gn.gain.value }
        node = n.outs.first
    }
    return g
}
/// The worst difference between `out` from `at` and `src * gain`, over `count` frames, both sides.
func worst(_ out: AVAudioPCMBuffer, at: Int, _ src: AVAudioPCMBuffer, from: Int = 0, count: Int, gain: Double) -> Double {
    var w = 0.0
    for c in 0..<2 {
        for i in 0..<count {
            w = max(w, abs(Double(out.floatChannelData![c][at + i]) - Double(src.floatChannelData![c][from + i]) * gain))
        }
    }
    return w
}
/// A quiet taxi on the title menu with nothing around it: only what a test plays is heard.
func quiet(_ sfx: Sfx) {
    var o = SfxFrame()
    o.menu = true
    o.ambient = [:]
    sfx.update(1.0 / 60, SfxTaxi(), o)
}

// MARK: - 1. A one-shot, sample for sample

do {
    let (engine, sfx) = rig()
    check(sfx.state.loaded == sfx.state.total, "every file decodes: \(sfx.state.loaded) of \(sfx.state.total)")
    // The beds start at 0 and nothing has steered them up: silence until something is played.
    let idle = try engine.render(seconds: 0.25)
    check(rms(idle, 0, 0, 12000) < 1e-6, "silent before anything plays (rms \(rms(idle, 0, 0, 12000)))")

    let voice = sfx.play("horn")!
    let gain = webGain(voice.src.outs.first)
    let src = file(voice.file!)
    let out = try engine.render(seconds: 1.5)
    let on = first(out)
    check(abs(on - LEAD) <= 1, "horn starts \(on) frames after the call (LEAD is \(LEAD))")
    let n = Int(src.frameLength)
    let w = worst(out, at: LEAD, src, count: n, gain: gain)
    check(w < 2e-4, "horn is the file times the mix's gain (\(f(gain))) sample for sample: worst \(w)")
    let end = last(out)
    check(end < LEAD + n + 8 && end > LEAD + n / 2, "horn lasts its file: last sound at \(end), file \(n) frames")
    check(voice.ended && engine.playing == 9, "horn has ended and its voice is back (\(engine.playing) beds left playing)")

    // Scheduled ahead, the way a rider's door shuts BOARD_SECONDS after it opens.
    let door = sfx.play("doorClose", SfxPlayOptions(delay: 0.9))!
    let doorOut = try engine.render(seconds: 1.2)
    let at = first(doorOut)
    check(abs(at - (43200 + LEAD)) <= 1, "a sound delayed 0.9 s starts at frame \(at) (wanted \(43200 + LEAD))")
    let doorSrc = file(door.file!)
    let dw = worst(doorOut, at: 43200 + LEAD, doorSrc, count: min(Int(doorSrc.frameLength), 12000), gain: webGain(door.src.outs.first))
    check(dw < 2e-4, "and is its file sample for sample: worst \(dw)")
    _ = try engine.render(seconds: 2)

    // Off pitch: slower is longer and lower.
    let crash = sfx.play("crash", SfxPlayOptions(gain: 0.35, rate: 0.7))!
    let crashSrc = file(crash.file!)
    let want = Double(crashSrc.frameLength) / (0.7 * sfx.mix.sounds["crash"]!.rate)
    let crashOut = try engine.render(seconds: want / SR + 0.5)
    let wantRms = rms(crashSrc, 0, 0, Int(crashSrc.frameLength)) * webGain(crash.src.outs.first)
    let gotRms = rms(crashOut, 0, LEAD, LEAD + Int(want))
    check(abs(gotRms / wantRms - 1) < 0.05, "crash at rate 0.7 has its level: rms \(f(gotRms, 5)) against \(f(wantRms, 5))")
    // Its length: where the energy stops. The file's own tail is quiet, so by energy, not by peak.
    func energyEnd(_ b: AVAudioPCMBuffer, _ from: Int) -> Int {
        var total = 0.0, run = 0.0
        for i in from..<Int(b.frameLength) { let x = Double(b.floatChannelData![0][i]); total += x * x }
        for i in from..<Int(b.frameLength) { let x = Double(b.floatChannelData![0][i]); run += x * x; if run >= total * 0.999 { return i - from } }
        return 0
    }
    let srcEnd = Double(energyEnd(crashSrc, 0)) / (0.7 * sfx.mix.sounds["crash"]!.rate)
    let outEnd = Double(energyEnd(crashOut, LEAD))
    check(abs(outEnd / srcEnd - 1) < 0.02, "and is 1/0.7 as long: 99.9% of its energy by frame \(Int(outEnd)), the file's stretched is \(Int(srcEnd))")
    check(engine.stolen == 0, "no voice was stolen")
}

// MARK: - 2. A placed sound: the web's panner on a balance control

do {
    let (engine, sfx) = rig()
    for pan in [-1.0, -0.5, 0.4] {
        let voice = sfx.play("gate", SfxPlayOptions(at: SfxPlace(d: 0, pan: pan)))!
        let p = voice.pan!.pan.value
        let src = file(voice.file!)
        let n = min(Int(src.frameLength), 96000)
        let out = try engine.render(seconds: Double(src.frameLength) / SR + 0.3)
        // What a StereoPannerNode does to a stereo input, on the file itself.
        let g = webGain(voice.src.outs.first)
        let x = (p <= 0 ? p + 1 : p) * Double.pi / 2
        var wl = 0.0, wr = 0.0
        for i in 0..<n {
            let l = Double(src.floatChannelData![0][i]), r = Double(src.floatChannelData![1][i])
            let ol = p <= 0 ? l + r * cos(x) : l * cos(x)
            let or = p <= 0 ? r * sin(x) : r + l * sin(x)
            wl += ol * ol; wr += or * or
        }
        wl = (wl / Double(n)).squareRoot() * g; wr = (wr / Double(n)).squareRoot() * g
        let gl = rms(out, 0, LEAD, LEAD + n), gr = rms(out, 1, LEAD, LEAD + n)
        let dl = 20 * log10(gl / wl), dr = wr > 1e-7 ? 20 * log10(gr / wr) : 0
        check(abs(dl) < 0.5 && abs(dr) < 0.5,
              "gate panned \(f(p, 2)): left \(f(gl, 5)) (web \(f(wl, 5)), \(f(dl, 2)) dB), right \(f(gr, 5)) (web \(f(wr, 5)), \(f(dr, 2)) dB)")
    }
    // Out of earshot: not played at all.
    check(sfx.play("gate", SfxPlayOptions(at: SfxPlace(d: 1e6, pan: 0))) == nil, "a placed sound out of earshot is not played")
}

// MARK: - 3. The beds: loops, a steered rate, the hold and the mute

do {
    let (engine, sfx) = rig()
    var taxi = SfxTaxi()
    taxi.v = 8.5
    var o = SfxFrame()
    o.ambient = ["city": SfxPlace(level: 1)]
    // Twenty seconds of driving: longer than the idle loop and the city loop both.
    var peak = 0.0
    var gaps = 0
    let out = try engine.render(seconds: 20) { _ in sfx.update(256 / SR, taxi, o) }
    for w in stride(from: 48000, to: Int(out.frameLength) - 2400, by: 2400) {
        let r = rms(out, 0, w, w + 2400)
        peak = max(peak, r)
        if r < 1e-4 { gaps += 1 }
    }
    check(gaps == 0 && peak > 0.005, "engine and city beds run 20 s with no 50 ms window silent (loudest window rms \(f(peak)))")
    check(engine.stolen == 0, "no voice was stolen")

    // The pause: the clock stops and nothing comes out; then it carries on.
    let before = engine.currentTime
    sfx.hold(true)
    let held = try engine.render(seconds: 0.5)
    check(rms(held, 0, 0, 24000) == 0 && engine.currentTime == before, "held: silent, and the clock stands at \(f(before, 3))")
    check(sfx.play("horn") == nil || true, "a play while held does not trap")
    sfx.hold(false)
    let after = try engine.render(seconds: 0.5) { _ in sfx.update(256 / SR, taxi, o) }
    check(rms(after, 0, 2400, 24000) > 0.003, "released: the beds are back (rms \(f(rms(after, 0, 2400, 24000))))")

    sfx.setMuted(true)
    _ = try engine.render(seconds: 0.3) { _ in sfx.update(256 / SR, taxi, o) }
    let muted = try engine.render(seconds: 0.3) { _ in sfx.update(256 / SR, taxi, o) }
    check(rms(muted, 0, 0, 14400) < 1e-6, "muted: silent (rms \(rms(muted, 0, 0, 14400)))")
    sfx.setMuted(false)

    // The rotor: the synth, at the level the frame asks for, chopping at ROTOR_CHOP.
    taxi.v = 0
    o = SfxFrame()
    o.menu = true
    o.rotor = 1
    _ = try engine.render(seconds: 2) { _ in sfx.update(256 / SR, taxi, o) }
    let rotor = try engine.render(seconds: 2) { _ in sfx.update(256 / SR, taxi, o) }
    // The envelope at the blade-pass rate: correlate the rectified signal with an 11 Hz sine and cosine.
    var re = 0.0, im = 0.0, mean = 0.0
    for i in 0..<96000 {
        let e = abs(Double(rotor.floatChannelData![0][i]))
        mean += e
        re += e * cos(2 * Double.pi * ROTOR_CHOP * Double(i) / SR)
        im += e * sin(2 * Double.pi * ROTOR_CHOP * Double(i) / SR)
    }
    let depth = 2 * (re * re + im * im).squareRoot() / mean
    check(rms(rotor, 0, 0, 96000) > 0.002 && depth > 0.5,
          "the rotor is heard (rms \(f(rms(rotor, 0, 0, 96000)))) and chops at \(Int(ROTOR_CHOP)) Hz (depth \(f(depth, 2)))")
}

// MARK: - 4. The radio: through the dash speaker, then open, and track to track

do {
    let (engine, sfx) = rig()
    quiet(sfx)
    sfx.goOnAir(dash: true)
    // In the car: one speaker (both sides the same), nothing much above the low-pass.
    let car = try engine.render(seconds: 5) { _ in quiet(sfx) }
    var diff = 0.0
    for i in 0..<Int(car.frameLength) { diff = max(diff, abs(Double(car.floatChannelData![0][i] - car.floatChannelData![1][i]))) }
    let carRms = rms(car, 0, 48000, 240000)
    check(carRms > 0.001 && diff < 1e-6, "in the car the station is heard (rms \(f(carRms, 5))) from one speaker (sides differ by \(diff))")
    // How much of it is above 8 kHz, two octaves past the speaker's low-pass (DASH.highCut).
    func bright(_ b: AVAudioPCMBuffer, _ from: Int, _ to: Int) -> Double {
        var hp = SfxBiquadFilter()
        hp.set(.highpass, frequency: 8000, q: 0, sampleRate: SR)
        var hi = 0.0, all = 0.0
        for i in from..<to {
            let x = Double(b.floatChannelData![0][i]), y = hp.run(hp.run(x, 0), 1)
            hi += y * y; all += x * x
        }
        return (hi / max(all, 1e-20)).squareRoot()
    }
    let carBright = bright(car, 48000, 240000)

    sfx.openDash()
    _ = try engine.render(seconds: DASH.open + 1) { _ in quiet(sfx) }
    // Open: the file itself, times the track's gain and the music bus. Find where in the schedule we are.
    let now = engine.currentTime
    let playing = sfx.radioVoices.last { $0.at <= now }!
    let src = file(playing.key)
    // Open is not a wire: the dash's high-pass is still there, at DASH_OPEN_LOW (10 Hz), as on the
    // web, and it turns the phase of the bass. So the file goes through the same filter here.
    var hp = SfxBiquadFilter()
    hp.set(.highpass, frequency: DASH_OPEN_LOW, q: DASH.Q, sampleRate: SR)
    for c in 0..<2 { for i in 0..<Int(src.frameLength) { src.floatChannelData![c][i] = Float(hp.run(Double(src.floatChannelData![c][i]), c)) } }
    // Its own gain and the radio bus, then (the dash open: the clean path at 1) everything from the dash's level on.
    let g = playing.gain.gain.value * sfx.radioBus.gain.value * sfx.dash!.clean.gain.value * webGain(sfx.dash!.level)
    let open = try engine.render(seconds: 2) { _ in quiet(sfx) }
    let w0 = loopWindow(SfxBuffer(name: playing.key, duration: Double(src.frameLength) / SR), RADIO.seconds[playing.key]!).start
    let from = Int(((now - playing.at + w0) * SR).rounded()) - LEAD
    var w = 1.0
    // The clock is on a block boundary and the track's start was not: try the frames either side.
    var shift = 0
    for s in -2...2 {
        let x = worst(open, at: 4800, src, from: from + 4800 + s, count: 48000, gain: g)
        if x < w { w = x; shift = s }
    }
    check(w < 1e-3, "open, the station is \(playing.key) (through the 10 Hz high-pass) times its gain (\(f(g))) sample for sample: worst \(w) at \(shift) frames")
    let openBright = bright(open, 4800, 90000)
    check(carBright < openBright * 0.2, "and the car's speaker had less top: \(f(carBright, 4)) against \(f(openBright, 4)) open")
    check(engine.bass() > 0, "the bass meter reads \(f(engine.bass(), 3))")

    // Track to track: run to the next join and look for a hole in it.
    let next = sfx.radioVoices.first { $0.at > engine.currentTime }
    if let next {
        let lead = next.at - engine.currentTime
        let join = try engine.render(seconds: lead + 1) { _ in quiet(sfx) }
        let at = Int((lead * SR).rounded()) + LEAD
        var hole = 0, run = 0
        for i in (at - 4800)..<(at + 4800) {
            if abs(join.floatChannelData![0][i]) + abs(join.floatChannelData![1][i]) < 1e-6 { run += 1; hole = max(hole, run) } else { run = 0 }
        }
        check(hole < 480, "\(playing.key) into \(next.key): the longest silence across the join is \(hole) frames")
        check(rms(join, 0, at + 2400, at + 24000) > 1e-4, "and \(next.key) is playing after it")
    } else {
        check(false, "the station has a next track queued")
    }
    check(engine.stolen == 0, "no radio voice was stolen")

    // The run ends: the music fades out and stays out.
    sfx.fadeOutMusic(0.5)
    _ = try engine.render(seconds: 0.7) { _ in quiet(sfx) }
    let gone = try engine.render(seconds: 0.3) { _ in quiet(sfx) }
    check(rms(gone, 0, 0, 14400) < 1e-6, "after fadeOutMusic the station is silent")
}

// MARK: - 5. The dash radio's filters are Web Audio's

do {
    // A biquad's measured response against the Web Audio spec's own transfer function.
    func measured(_ kind: SfxBiquadFilter.Kind, _ f0: Double, _ q: Double, _ gainDb: Double, at hz: Double) -> Double {
        var filter = SfxBiquadFilter()
        filter.set(kind, frequency: f0, q: q, gainDb: gainDb, sampleRate: SR)
        var peak = 0.0
        for i in 0..<48000 {
            let y = filter.run(sin(2 * Double.pi * hz * Double(i) / SR), 0)
            if i > 24000 { peak = max(peak, abs(y)) }
        }
        return 20 * log10(peak)
    }
    // A 1.8 kHz bump of +6 dB is +6 dB at 1.8 kHz; a high-pass and a low-pass with Q in dB are that
    // many dB up at their corner (the spec's definition, which is not the textbook's).
    let bump = measured(.peaking, DASH.peakHz, 1, 6, at: DASH.peakHz)
    let hp = measured(.highpass, 400, 3, 0, at: 400)
    let lp = measured(.lowpass, 3000, 3, 0, at: 3000)
    let lpFar = measured(.lowpass, 3000, 3, 0, at: 12000)
    check(abs(bump - 6) < 0.05 && abs(hp - 3) < 0.05 && abs(lp - 3) < 0.05 && lpFar < -20,
          "biquads: peaking +\(f(bump, 2)) dB at its centre, high-pass +\(f(hp, 2)) and low-pass +\(f(lp, 2)) at their corners for Q = 3 dB, \(f(lpFar, 1)) dB two octaves past")
    let curve = sfxCrushCurve()
    check(Set(curve).count <= Int(2 * DASH.steps) + 1, "the crush has \(Set(curve).count) levels")
}

// MARK: - 6. A whole run, for anything that traps

do {
    let (engine, sfx) = rig(seed: 99)
    let audio = GameAudio(sfx: sfx)
    var k = 0
    audio.random = { k += 1; return Double(k % 7) / 7 }
    var taxi = SfxTaxi()
    var frame = GameAudio.Frame()
    frame.menu = true
    var city = GameAudio.City()
    city.entryRunning = true
    city.garage = (10, 10)
    city.flocks = [(0, 0, (5, 5), (6, 6))]
    city.bridge = ("open", 0, 0)
    city.flyover = (0, false, 0, 30, 0)
    city.chopper = (0, "away", 0, 20, 0)
    var events: [(Double, () -> Void)] = [
        (0.5, { city.openingPhase = "settle" }),
        (1.0, { sfx.goOnAir(dash: true); frame.menu = false; city.openingPhase = "door" }),
        (2.0, { sfx.openDash(); city.openingPhase = nil; taxi.v = 6 }),
        (2.5, { audio.handle(.board); audio.handle(.horn) }),
        (3.5, { audio.handle(.loco(crashed: false)); frame.holding = true; taxi.boost = true; taxi.v = 14 }),
        (4.5, { audio.handle(.drift); audio.handle(.bump(closing: 6, comboLost: true)) }),
        (5.0, { audio.handle(.brakePedal(v: 12)); frame.holding = false; taxi.boost = false; taxi.v = 5 }),
        (5.5, { city.flocks[0].flights = 1; city.bridge!.phase = "closing"; city.flyover = (1, true, 20, 30, 0); city.chopper = (1, "in", 5, 20, 5) }),
        (6.0, { audio.handle(.copSpotted(x: 4, z: 4)); frame.sirens = [(20, 0)]; frame.rotor = 0.6 }),
        (6.5, { audio.handle(.land(big: true, hit: 1)); audio.handle(.crushBang()); audio.handle(.propSmash(cart: true)) }),
        (7.0, { audio.handle(.copSkid(x: 10, z: 0, taxiX: 0, taxiZ: 0)); audio.handle(.roadworkBump(amp: 0.5)); audio.handle(.riderAngry(x: 2, z: 2)) }),
        (7.5, { _ = audio.driveThruSpeaker(inLot: true); taxi.signalHand = "left" }),
        (8.5, { _ = audio.driveThruSpeaker(inLot: false); city.bridge!.phase = "raising"; city.chopper!.mode = "away"; city.flocks[0].landings = 1 }),
        (9.0, { audio.handle(.delivered); taxi.signalHand = nil; _ = audio.speakBackstory(0) }),
        (10.0, { audio.handle(.wreck); taxi.crashed = true; frame.over = true; sfx.fadeOutMusic() }),
        (11.0, { sfx.newRun(dash: false); taxi.crashed = false; frame.over = false }),
    ]
    var haptics: [String] = []
    audio.haptic = { haptics.append($0) }
    var most = 0
    let out = try engine.render(seconds: 13) { now in
        while let e = events.first, e.0 <= now { e.1(); events.removeFirst() }
        frame.taxi = taxi
        frame.city = city
        frame.city.entryTime = now
        audio.frame(256 / SR, frame)
        most = max(most, engine.playing)
    }
    var peak: Float = 0
    for c in 0..<2 { for i in 0..<Int(out.frameLength) { peak = max(peak, abs(out.floatChannelData![c][i])) } }
    check(peak > 0.05 && peak.isFinite, "a scripted run renders 13 s: peak \(f(Double(peak), 3)), at most \(most) voices at once, \(engine.stolen) stolen")
    check(haptics == ["loco", "drift", "perfect-lost", "brake", "pick", "crush", "smash", "scrape", "wreck"], "its haptics: \(haptics.joined(separator: " "))")
    if let path = args.first(where: { $0.hasPrefix("--wav=") })?.dropFirst(6) {
        let settings: [String: Any] = [AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: SR, AVNumberOfChannelsKey: 2,
                                       AVLinearPCMBitDepthKey: 16, AVLinearPCMIsFloatKey: false]
        let wav = try AVAudioFile(forWriting: URL(fileURLWithPath: String(path)), settings: settings)
        try wav.write(from: out)
        print("     wrote \(path)")
    }
}

// MARK: - 7. On a real engine, with its output off

if args.contains("--realtime") {
    let (engine, sfx) = rig(offline: false)
    engine.engine.mainMixerNode.outputVolume = 0
    check(engine.engine.isRunning, "a real engine starts")
    // Two horns, 1.5 s apart: whatever the device's own latency is, it is the same for both, so the
    // second should reach the mixer as long after the first as it was asked for after the first.
    var onsets: [Double] = []
    var quietFor = 1e9
    engine.tapEffects { buffer, when in
        let t = AVAudioTime.seconds(forHostTime: when.hostTime)
        for i in 0..<Int(buffer.frameLength) {
            if abs(buffer.floatChannelData![0][i]) > 1e-4 {
                if quietFor > 0.2 { onsets.append(t + Double(i) / SR) }
                quietFor = 0
            } else {
                quietFor += 1 / SR
            }
        }
    }
    RunLoop.main.run(until: Date().addingTimeInterval(0.4))
    let asked1 = AVAudioTime.seconds(forHostTime: mach_absolute_time())
    let voice = sfx.play("horn")
    RunLoop.main.run(until: Date().addingTimeInterval(1.5))
    let asked2 = AVAudioTime.seconds(forHostTime: mach_absolute_time())
    sfx.play("horn", SfxPlayOptions(delay: 0.1))
    RunLoop.main.run(until: Date().addingTimeInterval(1.5))
    if onsets.count == 2 {
        let off = ((onsets[1] - onsets[0]) - (asked2 + 0.1 - asked1)) * 1000
        check(abs(off) < 0.5, "two horns reached the mixer \(f((onsets[1] - onsets[0]) * 1000, 2)) ms apart, asked for \(f((asked2 + 0.1 - asked1) * 1000, 2)) (the first \(f((onsets[0] - asked1) * 1000, 1)) ms after its call: LEAD and a measured pipeline of \(f(engine.pipeline * 1000, 1)) ms)")
    } else {
        check(false, "two horns reached the mixer (heard \(onsets.count))")
    }
    check(voice?.ended == true, "and ended on the clock")
    sfx.hold(true)
    let t0 = engine.currentTime
    RunLoop.main.run(until: Date().addingTimeInterval(0.3))
    check(engine.currentTime == t0 && !engine.engine.isRunning, "held: the engine is paused and the clock stands still")
    sfx.hold(false)
    RunLoop.main.run(until: Date().addingTimeInterval(0.2))
    check(engine.engine.isRunning && engine.currentTime - t0 < 0.25 && engine.currentTime > t0, "released: running again, \(f(engine.currentTime - t0, 3)) s on")
}

print(failures == 0 ? "audiorender: all checks passed" : "audiorender: \(failures) FAILED")
exit(failures == 0 ? 0 : 1)
