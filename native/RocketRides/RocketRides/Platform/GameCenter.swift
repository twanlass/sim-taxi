import Foundation

// util/gamecenter.js and ios/SimTaxi/GameCenterBridge.swift in one: Game Center without the bridge.
// One leaderboard: Arcade's cash per run, all-time (Tyler, 2026-11-21). Apple's own screen shows
// it; there is no in-game table for it.
//
// **Under the native app's development bundle id (`com.twanlass.rocketrides.native`) none of this
// reaches a leaderboard**: that id has no App Store Connect record, so sign-in answers with an
// error, `gameCenterReady()` stays false, and `submitArcadeScore` and `showGameCenterBoard` return
// false without a word. Every failure here is silent on purpose (a lost submit is never worth an
// error), so the title menu simply has no leaderboard button until the app ships under an id that
// has the leaderboard and the Game Center entitlement.

/// The score Game Center is sent for an Arcade run's cash: whole dollars, or nil for a run that
/// earned nothing (or a number that is not one). Game Center keeps each player's best, so every
/// run can go.
func gameCenterScore(_ cash: Double) -> Int? {
    guard cash.isFinite else { return nil }
    let score = cash.rounded(.down)
    guard score > 0, score < 9e15 else { return nil }
    return Int(score)
}

#if os(iOS)
import GameKit
import UIKit

final class GameCenter: NSObject, GKGameCenterControllerDelegate {
    static let shared = GameCenter()

    /// The leaderboard's ID as created in App Store Connect (Features ▸ Game Center ▸ Leaderboards).
    /// Must match it exactly; a mismatch fails silently at submit and the screen opens on an empty
    /// list. See docs/ios.md.
    static let arcadeLeaderboard = "rocketrides.arcade.cash"

    /// The controller that presents Apple's sheets (sign-in, leaderboard).
    weak var host: UIViewController?

    private var ready = false
    private var listeners: [(Bool) -> Void] = []
    private var started = false

    /// Start Game Center sign-in and start listening for its state. Call once, at launch: Apple's
    /// guidance is to authenticate as early as possible, and the only screen up at launch is the
    /// title menu, which a sign-in sheet can cover without costing anybody a run.
    ///
    /// Setting the handler is what starts it. GameKit calls it again whenever the state changes
    /// (signed out in Settings, say). Apple asks a player who cancels the sign-in sheet at most a
    /// couple of times before it stops offering it, and then the game simply has no leaderboard
    /// button: nothing here needs to remember a refusal.
    func initGameCenter(host: UIViewController?) {
        self.host = host
        guard !started else { return }
        started = true
        // GameKit documents no queue for this handler, so it hops to the main one itself.
        GKLocalPlayer.local.authenticateHandler = { [weak self] viewController, _ in
            DispatchQueue.main.async {
                guard let self else { return }
                if let viewController {
                    self.host?.present(viewController, animated: true)
                    return
                }
                // An error here is a player who is not signed in, or an app Game Center does not
                // know (the development bundle id). Either way: no leaderboard, and no noise.
                self.report()
            }
        }
    }

    private func report() {
        let next = GKLocalPlayer.local.isAuthenticated
        if next == ready { return }
        ready = next
        for fn in listeners { fn(ready) }
    }

    /// True while the player is signed in to Game Center inside the app.
    func gameCenterReady() -> Bool { ready }

    /// Hear every change of `gameCenterReady()`: how the title menu shows its button only while
    /// there is a leaderboard to open.
    func onGameCenterChange(_ fn: @escaping (Bool) -> Void) { listeners.append(fn) }

    /// Send an Arcade run's cash. False when nothing was sent.
    @discardableResult
    func submitArcadeScore(_ cash: Double) -> Bool {
        guard ready, let score = gameCenterScore(cash) else { return false }
        GKLeaderboard.submitScore(score, context: 0, player: GKLocalPlayer.local,
                                  leaderboardIDs: [GameCenter.arcadeLeaderboard]) { _ in
            // Silent: an unknown leaderboard (the development bundle id) or no network lands here.
        }
        return true
    }

    /// Open Apple's leaderboard screen.
    @discardableResult
    func showGameCenterBoard() -> Bool {
        guard ready, let host, host.presentedViewController == nil else { return false }
        let board = GKGameCenterViewController(leaderboardID: GameCenter.arcadeLeaderboard,
                                               playerScope: .global, timeScope: .allTime)
        board.gameCenterDelegate = self
        host.present(board, animated: true)
        return true
    }

    func gameCenterViewControllerDidFinish(_ gameCenterViewController: GKGameCenterViewController) {
        gameCenterViewController.dismiss(animated: true)
    }
}
#endif
