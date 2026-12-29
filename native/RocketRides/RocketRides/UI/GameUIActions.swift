// What the UI tells the game. Each call names the web handler it stands for (main.js lines from the
// map, scratchpad/mainjs-map.md), so the integrator can wire it to the port of that handler.
import CoreGraphics

protocol GameUIActions: AnyObject {
    // Controls (map 5c, 5f)

    /// A finger arrived on a pedal: `holdLocoMode()` (L6751) / `holdBrake()` (L6976); in the port,
    /// `game.setPedal("gas" | "brake")`. Answer whether
    /// the press took (the web's `hold()` return): only then is the pedal painted held. The claim
    /// moves either way, as in `engagePedal` (L7121).
    func pedalHold(_ pedal: Pedal) -> Bool
    /// `boost.release()` / `releaseBrake()` (L7043): `game.setPedal(nil)` if this pedal is the one down.
    func pedalRelease(_ pedal: Pedal)
    /// The stick's push from its centre in points (Game/Joystick.swift `vector()`), every move while
    /// held; nil on release. This is `game.stick`.
    func stick(_ vector: StickVector?)

    // Pause (pause.js; main.js L8587)

    /// The ⏸ button: `pause.setPaused(true)` if `canPause()`. The game sets `screen = .paused`.
    func pause()
    /// "Resume" (or ⏸ again): `setPaused(false)`.
    func resume()
    /// "Quit": `onQuit` → `rerun({ toTitle: true })`.
    func quitToTitle()

    // Title (titlescreen.js; main.js L8421–8470)

    /// Story / Arcade tapped: `onChoose(mode)` (L8430) → `chooseMode`.
    func chooseMode(_ mode: RunMode)
    /// titlescreen.js `beforePlay` (L8441): is the dispatch backstory told before this run? The
    /// default answers as backstory.js `wantsBackstory` does: once per device, or always if the
    /// "Always show intro story" setting is on.
    func wantsBackstory() -> Bool
    /// The backstory is about to be told: `startBackstory` (L8380) sets `radioCueDue` and `storyCam`.
    func backstoryBegan()
    /// Line `index` is up: `speakBackstory(index)`. Answer the voice's length in seconds to pace the
    /// typing to it, or nil for no voice.
    func backstoryLine(_ index: Int) -> Double?
    /// The title lets go: `onPlay` (L8448) → `beginRun()`. The game sets `screen = .playing`.
    func play()
    /// The Scores row: `showGameCenterBoard()`.
    func showScores()
    /// The Fare Thieves row (the Apple TV): `Game.enterThieves` behind a cut to black.
    func fareThieves()

    // Settings (menupage.js `settingsRows`)

    /// Any row changed; the store has already been written (`settings.set`).
    func settingsChanged(_ values: GameSettingsValues)
    /// The Sound switch: `sound.set(on)`.
    func soundChanged(_ on: Bool)

    // Flow

    /// The off-duty Shop button: `onShop` (shiftdone.js), straight into the garage.
    func shop()
    /// The item slot was tapped (itemslot.js `tap`), or a controller's △.
    func useItem()
    /// A controller's pick in a run (Platform/Gamepad.swift): the taps the phone's player lands on the city
    /// or on a line. And the racer's "Yep" and "Nope", while `padAsking` is up and the world stands still.
    func padTap()
    func padAsking() -> Bool
    func padAnswer(_ yes: Bool)
    /// The day card closed itself or was tapped (daycard.js `done`).
    func dayCardClosed()
    /// A tap anywhere during the opening vignette: `skipVignette` (L11165).
    func skipOpening()
    /// A finished line was tapped (speech.js `onDismiss`): the tutorial's next step.
    func speechDismissed(_ channel: HUDModel.SpeechChannel)
    /// A reply bubble was tapped (the racer's "Yep" / "Nope").
    func speechReply(_ channel: HUDModel.SpeechChannel, _ index: Int)
    /// The iris was tapped: iris.js `onSkip`.
    func skipIris()
    /// A finger landed anywhere, a control included. Listened for, never taken.
    func touchDown()

    // Run end (runend.js; main.js L6486–6562)

    /// The stats have landed: `onStatsShown` → `sfx.fadeOutMusic`.
    func runEndStatsShown()
    /// The initials were committed (already written to the table through `HUDModel.onScoreName`).
    func initialsEntered(_ name: String)
    /// The board is done: `finale` → `showUnlockedMoves(playAgain)`. Answer true if a New Move card
    /// is coming (the game then sets `screen = .newMove`); false and the UI shows the retry prompt.
    func runEndFinale() -> Bool
    /// The highlight reel in the card was tapped (reelframe.js `onOpen`), and the tap that puts it back.
    func openReel()
    func closeReel()
    /// The New Move card was tapped shut (newmove.js `onClose`).
    func newMoveClosed()
    /// "Play again" / "Play Saturday": `playAgain()` (L8717).
    func playAgain()
}

/// Every action answered with nothing, so a wiring can override only what it has.
extension GameUIActions {
    func pedalHold(_ pedal: Pedal) -> Bool { true }
    func pedalRelease(_ pedal: Pedal) {}
    func stick(_ vector: StickVector?) {}
    func pause() {}
    func resume() {}
    func quitToTitle() {}
    func chooseMode(_ mode: RunMode) {}
    func wantsBackstory() -> Bool {
        GameSettings.shared.get().introAlways || DefaultsStore.shared.getItem(Backstory.SEEN_KEY) != "1"
    }
    func backstoryBegan() {}
    func backstoryLine(_ index: Int) -> Double? { nil }
    func play() {}
    func showScores() {}
    func fareThieves() {}
    func settingsChanged(_ values: GameSettingsValues) {}
    func soundChanged(_ on: Bool) {}
    func shop() {}
    func useItem() {}
    func padTap() {}
    func padAsking() -> Bool { false }
    func padAnswer(_ yes: Bool) {}
    func dayCardClosed() {}
    func skipOpening() {}
    func speechDismissed(_ channel: HUDModel.SpeechChannel) {}
    func speechReply(_ channel: HUDModel.SpeechChannel, _ index: Int) {}
    func skipIris() {}
    func touchDown() {}
    func runEndStatsShown() {}
    func initialsEntered(_ name: String) {}
    func runEndFinale() -> Bool { false }
    func openReel() {}
    func closeReel() {}
    func newMoveClosed() {}
    func playAgain() {}
}

/// The actions when nothing is wired.
final class NoActions: GameUIActions {}
