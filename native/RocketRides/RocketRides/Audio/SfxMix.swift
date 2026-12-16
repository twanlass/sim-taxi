import Foundation

// game/sfx.js, the mix: every number a sound designer might want to move, kept in
// `assets/audio/mix.json` rather than in code. The app reads the very file the web ships, so a new
// mix from the web's ⚙️ panel lands in both. `cleanMix` is the web's: only known keys, only finite
// numbers, clamped, so a hand-edited file can only ever move a known number to a sane value.
//
// Not ported: `tune`, `reset`, `tuning` and the monitor's mute and solo, which are the panel's.

struct SfxSoundMix {
    var file: String
    var gain: Double
    var rate: Double
    var pick: Int?
}

struct SfxEngineMix {
    // The shipped values, so a bundle with no mix.json still has an engine that behaves.
    /// The idle's playback rate standing still and at cruise. A rate is pitch and tempo together,
    /// which is exactly what an engine note does as it revs.
    var idleRateLo = 0.9, idleRateHi = 1.35
    /// The Loco loop's, across the overdrive band (cruise to Loco top).
    var locoRateLo = 0.9, locoRateHi = 1.15
    /// How far the idle ducks while the Loco engine is up.
    var idleUnderLoco = 0.25
    /// When the Loco loop comes in under the activate, and over how long. The activate is 12s: level
    /// for about 5.5s, then a tail, so a hold that outlasts it needs something to carry on with.
    var locoLoopAt = 6.0, locoLoopFade = 2.0
    /// Time constants for `setTargetAtTime`, in seconds (~95% of the way in 3x).
    var pitchGlide = 0.08, release = 0.12
    /// How long the taxi has to stand still before pulling away plays `accel`.
    var pullAwayHold = 0.35

    static let keys = ["idleRateLo", "idleRateHi", "locoRateLo", "locoRateHi", "idleUnderLoco",
                       "locoLoopAt", "locoLoopFade", "pitchGlide", "release", "pullAwayHold"]
    subscript(key: String) -> Double {
        get {
            switch key {
            case "idleRateLo": return idleRateLo
            case "idleRateHi": return idleRateHi
            case "locoRateLo": return locoRateLo
            case "locoRateHi": return locoRateHi
            case "idleUnderLoco": return idleUnderLoco
            case "locoLoopAt": return locoLoopAt
            case "locoLoopFade": return locoLoopFade
            case "pitchGlide": return pitchGlide
            case "release": return release
            default: return pullAwayHold
            }
        }
        set {
            switch key {
            case "idleRateLo": idleRateLo = newValue
            case "idleRateHi": idleRateHi = newValue
            case "locoRateLo": locoRateLo = newValue
            case "locoRateHi": locoRateHi = newValue
            case "idleUnderLoco": idleUnderLoco = newValue
            case "locoLoopAt": locoLoopAt = newValue
            case "locoLoopFade": locoLoopFade = newValue
            case "pitchGlide": pitchGlide = newValue
            case "release": release = newValue
            case "pullAwayHold": pullAwayHold = newValue
            default: break
            }
        }
    }
}

struct SfxMix {
    /// The SFX bus's level, under the mute and the player's slider.
    var master = 1.0
    var buses: [String: Double] = [:]
    var groups: [String: Double] = [:]
    var sounds: [String: SfxSoundMix] = [:]
    /// Seconds before the same one-shot may fire again: a second skid inside 0.45s is the same skid.
    var minGap: [String: Double] = [:]
    var place: [String: (near: Double, far: Double)] = [:]
    var engine = SfxEngineMix()
    var musicMaster = 1.0
    var musicTracks: [String: Double] = [:]

    // What each knob may hold. A gain of zero is silence and is fine; a rate of zero stops the clock.
    private static let LIMITS = (master: (0.0, 4.0), gain: (0.0, 8.0), rate: (0.25, 4.0),
                                 minGap: (0.0, 10.0), engine: (0.0, 30.0), place: (0.0, 300.0))
    private static func clamp(_ v: Double, _ r: (Double, Double)) -> Double { min(r.1, max(r.0, v)) }
    private static func num(_ v: Any?) -> Double? {
        // JSONSerialization hands booleans back as NSNumber too; JS's `typeof v === 'number'` does not take them.
        guard let n = v as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID() else { return nil }
        let d = n.doubleValue
        return d.isFinite ? d : nil
    }

    /// `cleanMix(raw, null)`: the shipped file, cleaned onto its own shape.
    static func clean(_ raw: Any?) -> SfxMix {
        let src = raw as? [String: Any] ?? [:]
        func dict(_ a: Any?, _ key: String) -> [String: Any] { (a as? [String: Any])?[key] as? [String: Any] ?? [:] }
        var out = SfxMix()
        out.master = clamp(num(src["master"]) ?? 1, LIMITS.master)
        let buses = src["buses"]
        for key in OWN_FADER { out.buses[key] = clamp(num(dict(buses, key)["gain"]) ?? 1, LIMITS.master) }
        let groups = src["groups"]
        for g in GROUPS { out.groups[g.key] = clamp(num(dict(groups, g.key)["gain"]) ?? 1, LIMITS.gain) }
        let sounds = src["sounds"]
        for (key, files) in SFX_SOUND_LIST {
            let from = dict(sounds, key)
            var s = SfxSoundMix(file: from["file"] as? String ?? key,
                                gain: clamp(num(from["gain"]) ?? 1, LIMITS.gain),
                                rate: clamp(num(from["rate"]) ?? 1, LIMITS.rate))
            if PICKED.contains(key) {
                let pick = sfxRound(num(from["pick"]) ?? 0)
                s.pick = Int(clamp(pick, (0, Double(files.count - 1))))
            }
            out.sounds[key] = s
        }
        let place = src["place"]
        for key in PLACED_LIST {
            let from = dict(place, key)
            let near = clamp(num(from["near"]) ?? 10, LIMITS.place)
            out.place[key] = (near, max(near + 1, clamp(num(from["far"]) ?? 60, LIMITS.place)))
        }
        let minGap = src["minGap"] as? [String: Any] ?? [:]
        for key in SFX_EVENT_LIST { out.minGap[key] = clamp(num(minGap[key]) ?? 0, LIMITS.minGap) }
        let engine = src["engine"] as? [String: Any] ?? [:]
        for key in SfxEngineMix.keys {
            if let v = num(engine[key]) { out.engine[key] = clamp(v, LIMITS.engine) }
        }
        // The radio: a level for the music as a whole, and a trim per track on top of its measured
        // `RADIO.gain`: 1 is the -24 LUFS the tracks were levelled to.
        let music = src["music"] as? [String: Any] ?? [:]
        out.musicMaster = clamp(num(music["master"]) ?? 1, LIMITS.master)
        let tracks = music["tracks"]
        for key in RADIO.all { out.musicTracks[key] = clamp(num(dict(tracks, key)["gain"]) ?? 1, LIMITS.gain) }
        return out
    }

    /// The mix as shipped, from mix.json's bytes. A file that will not parse is every level at 1.
    static func load(_ data: Data?) -> SfxMix {
        clean(data.flatMap { try? JSONSerialization.jsonObject(with: $0) })
    }
}

/// `Math.round`: halves go up. (Sim/Grid.swift has `jsRound`; this file compiles without Sim/.)
func sfxRound(_ x: Double) -> Double { (x + 0.5).rounded(.down) }
