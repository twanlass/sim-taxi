import Foundation

// game/sfx.js, the radio: an intro, then songs back to back for as long as the app is open, with an
// ad break after every second song and the station ID after every third; and the dash radio the
// station is heard through from Play until the car rolls out of its garage. Kept apart from the
// effects because it is not the taxi: it plays into the music bus, under the Music slider, and
// nothing steers it from the frame.
//
// Where the web awaits a decode (`decodeRadio`), this carries straight on: the engine streams the
// station's files rather than decoding them, so a track is "in" as soon as its file opens. The
// order of everything else is the web's.

/// The dash radio's nodes, between `radioBus` and the music bus:
///
///     radioBus ─┐                  ┌─ mono ─ drive ─ crush ─ crushOut ─┐
///     static ───┴─ highpass ─ bump ┤                                   ├─ lowpass ─ level ─ musicBus
///                                  └─ clean ───────────────────────────┘
///
/// In the car `crushOut` is up, `clean` is shut and `level` is down; the open sweeps the filters,
/// swaps the two and cranks the level.
final class SfxDash {
    let low: SfxBiquad
    let bump: SfxBiquad
    let high: SfxBiquad
    let crushOut: SfxGain
    let clean: SfxGain
    let level: SfxGain
    var staticGain: SfxGain?
    var staticSrc: SfxSource?
    init(low: SfxBiquad, bump: SfxBiquad, high: SfxBiquad, crushOut: SfxGain, clean: SfxGain, level: SfxGain) {
        self.low = low; self.bump = bump; self.high = high
        self.crushOut = crushOut; self.clean = clean; self.level = level
    }
}

/// tanh, quantised to `DASH.steps` levels a side: the soft clip and the bit depth in one curve.
func sfxCrushCurve() -> [Float] {
    let n = 2048
    var curve = [Float](repeating: 0, count: n)
    for i in 0..<n {
        let x = (Double(i) / Double(n - 1)) * 2 - 1
        curve[i] = Float(sfxRound(tanh(x * 2) * DASH.steps) / DASH.steps)
    }
    return curve
}

extension Sfx {
    func buildDash() {
        func filter(_ type: String, _ freq: Double, _ q: Double) -> SfxBiquad {
            let f = ctx.createBiquadFilter()
            f.filterType = type
            f.frequency.value = freq
            f.Q.value = q
            return f
        }
        func gain(_ v: Double) -> SfxGain { let g = ctx.createGain(); g.gain.value = v; return g }
        let low = filter("highpass", DASH_OPEN_LOW, DASH.Q)
        let bump = filter("peaking", DASH.peakHz, 1)
        let high = filter("lowpass", ctx.sampleRate / 2, DASH.Q)
        // One speaker: a gain node held to one channel down-mixes whatever reaches it, and the
        // low-pass up-mixes it back to both sides.
        let mono = gain(1)
        mono.channelCount = 1
        mono.channelCountMode = "explicit"
        let drive = gain(DASH.drive)
        let crush = ctx.createWaveShaper()
        crush.curve = sfxCrushCurve()
        let crushOut = gain(0)
        let clean = gain(1)
        radioBus.connect(low).connect(bump)
        bump.connect(mono).connect(drive).connect(crush).connect(crushOut).connect(high)
        bump.connect(clean).connect(high)
        let level = gain(1)
        high.connect(level).connect(musicBus)
        dash = SfxDash(low: low, bump: bump, high: high, crushOut: crushOut, clean: clean, level: level)
    }

    /// In the car (`true`) or open, on the spot.
    func setDash(_ inCar: Bool, _ at: Double) {
        guard let dash else { return }
        func set(_ param: SfxParam, _ v: Double) { param.cancelScheduledValues(0); param.setValueAtTime(v, at) }
        set(dash.low.frequency, inCar ? DASH.lowCut : DASH_OPEN_LOW)
        set(dash.bump.gain, inCar ? DASH.peakDb : 0)
        set(dash.high.frequency, inCar ? DASH.highCut : ctx.sampleRate / 2)
        set(dash.crushOut.gain, inCar ? DASH.crushLevel : 0)
        set(dash.clean.gain, inCar ? 0 : 1)
        set(dash.level.gain, inCar && swellOn ? DASH.carLevel : 1)
        if inCar && dash.staticSrc == nil {
            // Six seconds of AM static: hiss, crackles at about 14 a second, and a louder pop about
            // one second in two (`staticBuffer` on the web; the engine makes its own, SfxEngine).
            let src = ctx.createBufferSource()
            src.buffer = ctx.createBuffer(length: Int(sfxRound(ctx.sampleRate * 6)))
            src.loop = true
            let staticGain = ctx.createGain()
            staticGain.gain.value = DASH.staticLevel
            dash.staticGain = staticGain
            src.connect(staticGain).connect(dash.low)
            src.start(at)
            dash.staticSrc = src
        }
    }

    // --- the radio ---

    func trackBuffer(_ key: String) -> SfxBuffer? { radioBuffers[key] }
    // What a track is played for: the master's true length.
    func trackSeconds(_ key: String) -> Double { RADIO.seconds[key]! }
    func trackLevel(_ key: String) -> Double { RADIO.gain[key]! * mix.musicTracks[key]! * 1 }

    func decodeRadio(_ key: String) {
        if radioBuffers[key] == nil { radioBuffers[key] = decode(key) }
    }

    private func opened(_ song: String) {
        openers.append(song)
        if let data = try? JSONSerialization.data(withJSONObject: openers), let text = String(data: data, encoding: .utf8) {
            store?.setItem(OPENERS_KEY, text)
        }
    }

    /// Play `key` into the music bus from `when`, calling `onEnd` once it has finished.
    private func playTrack(_ key: String, _ when: Double, _ onEnd: @escaping () -> Void) -> Double {
        let buffer = trackBuffer(key)!
        let w = loopWindow(buffer, trackSeconds(key))
        let src = ctx.createBufferSource()
        src.buffer = buffer
        let g = ctx.createGain()
        g.gain.value = trackLevel(key)
        src.connect(g).connect(radioBus)
        let voice = SfxRadioVoice(key: key, gain: g, src: src, at: when)
        radioVoices.append(voice)
        src.onended = { [weak self, weak voice] in
            self?.radioVoices.removeAll { $0 === voice }
            onEnd()
        }
        src.start(when, w.start, w.end - w.start)
        lastVoice = voice
        return when + (w.end - w.start)
    }

    func queue(_ key: String) {
        let now = ctx.currentTime
        var when = max(queuedEnd, now)
        // Overlap the track before (`RADIO_FADE`), if it is still on the clock. A song that arrived
        // too late to go in under the voice, or a voice too late for the song's tail, just follows it.
        let talksIntoSong = [RADIO.intro, RADIO.breakOut, RADIO.stationId]
        let talksOverSong = [RADIO.breakIn, RADIO.stationId]
        let live = radioFade && prev != nil && prev!.end > now
        let intoSong = live && songs.contains(key) && talksIntoSong.contains(prev!.key)
        let overSong = live && talksOverSong.contains(key) && songs.contains(prev!.key)
        if intoSong { when = max(prev!.at + RADIO_FADE.under, now) }
        if overSong { when = max(prev!.end - RADIO_FADE.over, now) }
        let gen = generation
        ahead += 1
        if onAir && state.dashRadio && key != RADIO.intro && state.dashSongAt == nil { state.dashSongAt = when }
        let end = playTrack(key, when) { [weak self] in
            guard let self, gen == self.generation else { return }
            self.ahead -= 1
            self.topUp()
        }
        if intoSong && when < prev!.end {
            // Under the voice, then up to its own level as the voice finishes.
            let g = lastVoice!.gain.gain, level = trackLevel(key)
            g.setValueAtTime(level * RADIO_FADE.duck, when)
            g.setValueAtTime(level * RADIO_FADE.duck, max(when, prev!.end - RADIO_FADE.rise))
            g.linearRampToValueAtTime(level, prev!.end)
        }
        if overSong && when < prev!.end {
            // The song's last bars dip under the voice and play out there.
            let g = prev!.voice.gain.gain, level = trackLevel(prev!.key)
            g.setValueAtTime(level, when)
            g.linearRampToValueAtTime(level * RADIO_FADE.duck, min(prev!.end, when + RADIO_FADE.dip))
        }
        // The queue carries on from the later of the two ends: a song that went in under a voice ends
        // after it, and a voice over a song's tail ends after the song.
        queuedEnd = max(end, queuedEnd)
        prev = (key, when, end, lastVoice!)
        state.radio = Array(state.radio.suffix(7)) + [(key, when)]
    }

    /// Keep **two** tracks on the clock: the one playing and the one after it. So the next song is
    /// always already scheduled when the current one ends, where starting each song as the last one
    /// ends would leave a gap of however late that lands. The clock stops with a hold, so a pause
    /// stops the radio mid-song, queue and all.
    func topUp() {
        if introPending { return }
        func freshPick(_ keys: [String], _ last: String?, _ avoid: [String] = []) -> String? {
            let loaded = keys.filter { trackBuffer($0) != nil }
            if loaded.isEmpty { return nil }
            var fresh = loaded.count > 1 ? loaded.filter { $0 != last } : loaded
            let away = fresh.filter { !avoid.contains($0) }
            if !away.isEmpty { fresh = away }
            return fresh[Int((random() * Double(fresh.count)).rounded(.down))]
        }
        while ahead < 2 {
            if !between.isEmpty {
                let next = between.removeFirst()
                if trackBuffer(next) != nil { queue(next) }
                continue
            }
            // The run's first song is not one the last session opened on.
            let opening = onAir && songsPlayed == 0
            guard let song = freshPick(songs, lastSong, opening ? lastOpeners : []) else { return }
            lastSong = song
            if opening { opened(song) }
            queue(song)
            // The menu is songs alone: the station only talks once it is on the air.
            if !onAir { continue }
            // Count the song, then line up what follows it. A break with no ad in is skipped whole:
            // a tee-up into nothing is worse than no break.
            songsPlayed += 1
            for slot in radioBetween(songsPlayed) {
                if slot == "id" { between.append(RADIO.stationId); continue }
                if let ad = freshPick(RADIO.ads, lastAd) {
                    lastAd = ad
                    between.append(contentsOf: [RADIO.breakIn, ad, RADIO.breakOut])
                }
            }
        }
    }

    /// On the air: the intro, then songs for as long as the app is open. Off the air (the title
    /// menu) the menu is effects only, so the music is something Play gives you; the tracks are
    /// still opened here, so the cut to the intro is not waiting on anything.
    func startRadio() {
        if onAir { if !stationOpen { openStation() }; return }
        // `?titlemusic=classic` (songs under the menu) is not ported.
        decodeRadio(RADIO.intro)
        for key in playlist { decodeRadio(key) }
    }

    /// Cut whatever is playing and open the station on its intro.
    func openStation() {
        stationOpen = true
        generation += 1
        let t = ctx.currentTime
        // The first song after the intro is never the one that was playing. `lastSong` alone is the
        // *next* song, already queued behind it, so read the one actually sounding.
        if let sounding = radioVoices.last(where: { $0.at <= t }), songs.contains(sounding.key) { lastSong = sounding.key }
        for v in radioVoices {
            // A cut, but not a click: 60ms down, then stopped.
            v.gain.gain.cancelScheduledValues(t)
            v.gain.gain.setTargetAtTime(0, t, 0.02)
            v.src.stop(t + 0.1)
        }
        radioVoices.removeAll()
        ahead = 0
        queuedEnd = 0
        between.removeAll()
        songsPlayed = 0
        state.dashSongAt = nil
        prev = nil
        decodeRadio(RADIO.intro)
        if trackBuffer(RADIO.intro) != nil { queue(RADIO.intro) }
        for key in playlist { decodeRadio(key) }
        topUp()
    }

    /// Play: the menu gives way to the announcer.
    func goOnAir(dash inCar: Bool = false) {
        if onAir { return }
        onAir = true
        state.dashRadio = inCar
        if out != nil { setDash(inCar, ctx.currentTime); openStation() }
    }

    /// Out of the car: sweep the dash radio open into the full mix over `seconds` (`DASH`). Once,
    /// and a no-op if the run did not start in the car.
    func openDash(_ seconds: Double = DASH.open) {
        if !state.dashRadio { return }
        state.dashRadio = false
        guard out != nil, let dash else { return }
        let t = ctx.currentTime
        func ramp(_ param: SfxParam, _ v: Double, exp: Bool = false, end: Double? = nil) {
            let end = end ?? t + seconds
            param.cancelScheduledValues(t)
            param.setValueAtTime(param.value, t)
            if exp { param.exponentialRampToValueAtTime(v, end) } else { param.linearRampToValueAtTime(v, end) }
        }
        // Exponential on the two frequencies, so the sweep moves through the octaves at an even pace
        // rather than spending most of its time above 10 kHz; the bump's gain is in dB, so linear.
        ramp(dash.low.frequency, DASH_OPEN_LOW, exp: true)
        ramp(dash.high.frequency, ctx.sampleRate / 2, exp: true)
        ramp(dash.bump.gain, 0)
        ramp(dash.crushOut.gain, 0)
        ramp(dash.clean.gain, 1)
        ramp(dash.level.gain, 1, exp: true, end: t + DASH.swell)
        if let staticSrc = dash.staticSrc, let staticGain = dash.staticGain {
            let gone = t + seconds * DASH.staticOut
            ramp(staticGain.gain, 0, end: gone)
            staticSrc.stop(gone + 0.05)
            dash.staticSrc = nil
        }
    }

    /// Play again without relaunching (main.js `rerun`): the music the run-end card faded brought
    /// back up, and the station opened on its intro again, in the dash if the run starts in the car.
    func newRun(dash inCar: Bool = false) {
        state.musicOut = false
        onAir = true
        state.dashRadio = inCar
        if out == nil { return }
        let t = ctx.currentTime
        musicBus.gain.cancelScheduledValues(t)
        musicBus.gain.setTargetAtTime(musicLevel(), t, 0.02)
        setDash(inCar, t)
        openStation()
    }

    /// Quit to the title (main.js `rerun`): the station off the air, the way the menu found it at
    /// launch, so the next Play's `goOnAir` opens it on the intro again.
    func offAir() {
        onAir = false
        stationOpen = false
        state.musicOut = false
        state.dashRadio = false
        generation += 1
        if out == nil { return }
        let t = ctx.currentTime
        for v in radioVoices {
            v.gain.gain.cancelScheduledValues(t)
            v.gain.gain.setTargetAtTime(0, t, 0.05)
            v.src.stop(t + 0.3)
        }
        radioVoices.removeAll()
        ahead = 0
        queuedEnd = 0
        between.removeAll()
        musicBus.gain.cancelScheduledValues(t)
        musicBus.gain.setTargetAtTime(musicLevel(), t, 0.02)
    }

    /// How long the first song after the intro has been playing through the dash, in seconds: 0
    /// before it starts (negative while it is only scheduled reads as 0 too).
    func dashMusicSeconds() -> Double {
        if out == nil { return .infinity }
        guard let at = state.dashSongAt else { return 0 }
        return max(0, ctx.currentTime - at)
    }
}
