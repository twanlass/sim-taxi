#if os(iOS) || os(tvOS)
import UIKit

// The app's one handle on sound and feel: what Game.swift holds and calls, in main.js's places.
//
// It builds the four pieces the way main.js's boot does (L2041–2080): the AVAudioEngine backend on
// the bundled `audio/` folder (the same `assets/audio/*.m4a` and `mix.json` the web serves, bundled
// by reference in project.yml), sfx.js's decisions (`Sfx`) on it, main.js's sound glue
// (`GameAudio`) on that, and the haptics. Everything else is a pass-through to one of them, named
// for the main.js call it stands for, so the integration reads line for line against the web.
//
// **The calls, per frame** (in `tick`, after `traffic.update` has settled the taxi):
//   - `openDashIfDue(openingBusy:)`                     L9460, after `opening.update`
//   - `frame(dt, GameAudio.Frame)`                      L9603–9613: `sfx.update` + `cityOneShots`
//   - `hold(_:)`                                        L9157, every frame, before the early returns
//   - `still()`                                         L9191/L9200/L9212, on the frames the world is frozen
//   - `cityAudio(...)`                                  L7841, the New Move card after the run
//   - `audio.driveThruSpeaker(inLot:)`                  L8202, every frame
//
// **The calls, per event**: `event(.board)`, `event(.delivered)`, `event(.bump(...))` and the rest
// of `GameAudio.Event`, each of which names its main.js line; `taxiFx(_:)` for TaxiFx's own events
// (free driving's rubber, sparks, landings); `haptic(_:)` for a bare `haptic(name)` main.js fires
// with no sound beside it (`pick` on a fare tap, L4743;
// `perfect` on a combo, L9983; `parcel-in`/`parcel-out`, L10175/L10204; `dry`, L9324; `overtake`, L9537).
//
// **The shell**: `goOnAir` (Play, L8531), `newRun` / `offAir` (play again / quit to title,
// L8943 / L8936), `settingsChanged` (L2064–2067), `soundChanged` (L2074), `runEndStatsShown`
// (L6558), `duckMusic` (the robber's line, L9160).
final class AppAudio {
    let audio: GameAudio
    let engine: SfxEngine
    var sfx: Sfx { audio.sfx }
    private var observers: [NSObjectProtocol] = []

    /// The `?radiointro` default (main.js L2054): the radio opens in the car's dash speaker.
    static let DASH_RADIO = true

    /// Nil when the bundle has no `audio/` folder (a build without the reference): the game runs silent.
    init?(bundle: Bundle = .main) {
        guard let folder = bundle.resourceURL?.appendingPathComponent("audio"),
              let mixData = try? Data(contentsOf: folder.appendingPathComponent("mix.json")) else {
            NSLog("[sfx] no audio/ in the bundle: the game runs silent")
            return nil
        }
        engine = SfxEngine(folder: folder)
        let sfx = Sfx(ctx: SfxContext(backend: engine), mix: SfxMix.load(mixData),
                      random: { Double.random(in: 0..<1) }, decode: engine.decode, store: SfxDefaultsStore())
        engine.sfx = sfx
        audio = GameAudio(sfx: sfx)
        audio.haptic = { Haptics.shared.tap($0) }
        sfx.start()
        // The audio clock stops with the app, as the web's context does under a hidden page.
        let nc = NotificationCenter.default
        observers.append(nc.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { [weak self] _ in
            self?.engine.setBackgrounded(true)
        })
        observers.append(nc.addObserver(forName: UIApplication.willEnterForegroundNotification, object: nil, queue: .main) { [weak self] _ in
            self?.engine.setBackgrounded(false)
        })
        observers.append(nc.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in
            self?.engine.becameActive()
        })
    }

    deinit { for o in observers { NotificationCenter.default.removeObserver(o) } }

    // MARK: - Per frame

    /// `sfx.update(...)` then `cityOneShots(dt)` (L9603–9614).
    func frame(_ dt: Double, _ f: GameAudio.Frame) { audio.frame(dt, f) }
    /// `sfx.hold(paused || newMoveMidRun || ...)` (L9157).
    func hold(_ on: Bool) { sfx.hold(on) }
    /// `sfx.still()`: a frame the world is frozen for (the robber's line, the bank job, the race ask).
    func still() { sfx.still() }
    /// `if (sfx.state.dashRadio && !(opening.running() && DASH_PHASES.has(opening.phase()))) sfx.openDash()` (L9460).
    func openDashIfDue(openingBusy: Bool) { if sfx.state.dashRadio && !openingBusy { sfx.openDash() } }
    /// The beds alone under the New Move card after the run (L7841).
    func cityAudio(_ dt: Double, taxi: SfxTaxi, top: Double, ambient: GameAudio.Ambient) {
        audio.cityAudio(dt, taxi: taxi, top: top, ambient: ambient)
    }

    // MARK: - Per event

    func event(_ e: GameAudio.Event) { audio.handle(e) }
    /// A bare `haptic(name)` with no sound beside it.
    func haptic(_ name: String) { audio.haptic(name) }
    /// A bare `sfx.play(name, {gain, rate})`.
    @discardableResult
    func play(_ name: String, gain: Double = 1, rate: Double = 1) -> SfxVoice? {
        sfx.play(name, SfxPlayOptions(gain: gain, rate: rate))
    }
    /// TaxiFx's events: its sounds and buzzes go here; `shake` and `shock` stay with the caller.
    func taxiFx(_ e: TaxiFxEvent) {
        switch e {
        case .sfx(let name, let gain, let rate): play(name, gain: gain ?? 1, rate: rate ?? 1)
        case .haptic(let name): haptic(name)
        case .shake, .shock: break
        }
    }

    // MARK: - The shell

    /// Play pressed (`beginRun`, L8531).
    func goOnAir() { sfx.goOnAir(dash: AppAudio.DASH_RADIO) }
    /// Play again (L8943).
    func newRun() { sfx.newRun(dash: AppAudio.DASH_RADIO) }
    /// Back to the title (L8936).
    func offAir() { sfx.offAir() }
    /// The robber's line up or down (L9160), or anything else that has to be heard over the radio.
    func duckMusic(_ on: Bool) { sfx.duckMusic(on) }
    /// The run end's stats have landed (`onStatsShown`, L6558).
    func runEndStatsShown() { sfx.fadeOutMusic(MUSIC_FADE_AT_HINT) }
    /// The settings sheet (L2064–2067): the two sliders and the haptics switch.
    func settingsChanged(_ v: GameSettingsValues) {
        sfx.setVolumes(effects: v.effects, music: v.music)
        Haptics.shared.setHapticPrefs(haptics: v.haptics)
    }
    /// The Sound switch (`sound.set`, L2074).
    func soundChanged(_ on: Bool) { sfx.setMuted(!on) }
}
#endif
