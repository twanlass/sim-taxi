import Foundation

// util/gamecenter.js: Arcade's online leaderboard. This is the only remote score path the game has:
// the web posts three messages to the iOS shell (`hello`, `submit {score}`, `show`) and hears one
// back (`__gameCenterState(on)`). Here the shell is a protocol, so this file and the run flow that
// calls it build without GameKit for the Mac trace tools; the GameKit side behind it (signing in the
// local player, `GKLeaderboard.submitScore`, Apple's board) is Platform/GameCenter.swift, which the
// app attaches as `shell` at launch. One link for the app's life (`Game.gameCenter`), as the web's
// module-level state is one per page.

/// The three things the web asks of the shell (`window.webkit.messageHandlers.gamecenter`).
/// Each answers whether the message could be posted at all.
protocol GameCenterShell: AnyObject {
    /// `{type: 'hello'}`: ask whether the player is signed in. The shell answers through `GameCenterLink.setState`.
    func hello() -> Bool
    /// `{type: 'submit', score}`: one finished Arcade run's cash, whole dollars.
    func submit(score: Int) -> Bool
    /// `{type: 'show'}`: open Apple's own leaderboard screen.
    func show() -> Bool
}

final class GameCenterLink {
    private var ready = false
    private var listeners: [(Bool) -> Void] = []
    /// Weak, as the web's handler lookup is: the shell is the app's (`GameCenter.shared`), and with
    /// none attached (the trace tools, `-gamecenter 0`) every call is the web's no-op outside the app.
    weak var shell: GameCenterShell?

    init(shell: GameCenterShell? = nil) { self.shell = shell }

    /// `initGameCenter`: say hello. A no-op with no shell (the web outside the app).
    func initGameCenter() { _ = shell?.hello() }

    /// `window.__gameCenterState(on)`: the shell reporting sign-in. Listeners hear a change only.
    func setState(_ on: Bool) {
        if on == ready { return }
        ready = on
        for fn in listeners { fn(ready) }
    }

    func gameCenterReady() -> Bool { ready }
    func onGameCenterChange(_ fn: @escaping (Bool) -> Void) { listeners.append(fn) }

    /// Send one Arcade run. `Math.floor(Number(cash))`; nothing is sent for a score of zero or less,
    /// or while signed out. Answers whether it was posted.
    @discardableResult
    func submitArcadeScore(_ cash: Double) -> Bool {
        let score = cash.rounded(.down)
        if !ready || !score.isFinite || score <= 0 { return false }
        return shell?.submit(score: Int(score)) ?? false
    }

    @discardableResult
    func showGameCenterBoard() -> Bool {
        if !ready { return false }
        return shell?.show() ?? false
    }
}
