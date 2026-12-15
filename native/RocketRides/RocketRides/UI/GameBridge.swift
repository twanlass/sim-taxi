// The first wiring of the UI to the game: the stick and the pedals drive `Game` (Game/Game.swift),
// which is all of the game the interface can reach today. The rest of GameUIActions stays unanswered
// until the fare loop, the title and the run end are ported; then this is where they are wired.
import Foundation

final class GameDriveActions: GameUIActions {
    private weak var game: Game?
    private var down: Pedal?

    init(game: Game) { self.game = game }

    func stick(_ vector: StickVector?) { game?.stick = vector }

    /// main.js `holdLocoMode` / `holdBrake` through `game.setPedal`. The press always takes here:
    /// Joystick mode's tank is bottomless, so there is no dead pill to report.
    func pedalHold(_ pedal: Pedal) -> Bool {
        down = pedal
        game?.setPedal(pedal == .boost ? "gas" : "brake")
        return true
    }

    func pedalRelease(_ pedal: Pedal) {
        guard down == pedal else { return }
        down = nil
        game?.setPedal(nil)
    }
}

extension GameUI {
    /// Called once the game exists (App.swift): the controls come up and drive it. Under
    /// `-uipreview` the preview keeps the overlay and the game is left alone.
    func attach(_ game: Game) {
        guard preview == nil else { return }
        actions = GameDriveActions(game: game)
        model.screen = .playing
        model.pedalsReady = true
    }
}
