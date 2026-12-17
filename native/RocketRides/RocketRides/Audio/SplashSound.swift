import AVFoundation

// game/splashsound.js: the startup screen's own few sounds. The game's audio (AppAudio, built in
// `GameUI.attach`) is not up yet when the drop plays, and the web does not use it either: it opens a
// context of its own for six fixed takes, the slam, the landing, a bounce, the Loco launch and roar
// and a tyre squeal, at the shipped mix's gain and rate, under the master and the player's effects
// slider (squared, as the slider is everywhere), and nothing at all when muted.
//
// LOOK: AVAudioPlayer per voice rather than the game's SfxEngine graph (which is being built behind
// the splash on another thread): a player's volume stops at 1, so a take whose gain x level is over
// 1 plays at 1, and its rate is AVAudioPlayer's (0.5-2), which every shipped rate is inside.

final class SplashSound: SplashSoundSink {
    /// splashsound.js TAKES: each event's fixed take (SOUNDS[name][k]).
    private static let TAKES: [String: (String, Int)] = [
        "crash": ("crash", 0), "land": ("land", 0), "bump": ("bump", 1),
        "locoLaunch": ("locoLaunch", 0), "locoActivate": ("locoActivate", 0), "skid": ("skid", 0),
    ]
    private var players: [String: Data] = [:]
    private var mix: [String: SfxSoundMix] = [:]
    private var level = 0.0
    private var voices: [AVAudioPlayer] = []
    private var loco: AVAudioPlayer?
    private var closed = false

    /// Nil when muted, silent at the slider's bottom, or without the bundle's audio.
    init?(bundle: Bundle = .main) {
        guard GameSettings.shared.soundOn() else { return nil }
        guard let folder = bundle.resourceURL?.appendingPathComponent("audio"),
              let mixData = try? Data(contentsOf: folder.appendingPathComponent("mix.json")) else { return nil }
        let m = SfxMix.load(mixData)
        let effects = GameSettings.shared.get().effects
        level = m.master * effects * effects
        if level <= 0 { return nil }
        mix = m.sounds
        // The same session the game's engine asks for (Audio/SfxEngine.swift), so the handover is seamless.
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .default)
        try? AVAudioSession.sharedInstance().setActive(true)
        for (name, take) in SplashSound.TAKES {
            guard let files = SOUNDS[take.0], take.1 < files.count,
                  let data = try? Data(contentsOf: folder.appendingPathComponent(files[take.1] + ".m4a")) else { continue }
            players[name] = data
        }
    }

    func play(_ name: String, _ gain: Double) {
        guard !closed, let data = players[name], let p = try? AVAudioPlayer(data: data) else { return }
        let s = mix[name]
        p.enableRate = true
        p.rate = Float(s?.rate ?? 1)
        p.volume = Float(min(1, level * (s?.gain ?? 1) * gain))
        p.prepareToPlay()
        p.play()
        voices.removeAll { !$0.isPlaying }
        voices.append(p)
        if name == "locoActivate" { loco = p }
    }

    private func fade(_ p: AVAudioPlayer, _ seconds: Double) {
        // setTargetAtTime(0, t, seconds / 3) then stop at t + seconds: near enough a linear fade over it.
        p.setVolume(0, fadeDuration: seconds)
        DispatchQueue.main.asyncAfter(deadline: .now() + seconds) { p.stop() }
    }

    /// The roar goes with the car (twelve seconds written for a held pill).
    func fadeLoco(_ seconds: Double) {
        guard !closed, let loco else { return }
        fade(loco, seconds)
        self.loco = nil
    }

    /// A skip: everything out with the picture.
    func fadeAll(_ seconds: Double) {
        guard !closed else { return }
        for v in voices where v.isPlaying { fade(v, seconds) }
    }

    /// The screen is gone; whatever is still ringing plays out.
    func close() { closed = true }
}
