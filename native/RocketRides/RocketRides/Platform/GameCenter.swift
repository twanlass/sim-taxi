import Foundation

// ios/SimTaxi/GameCenterBridge.swift without the bridge: the GameKit half of util/gamecenter.js.
// The web half is Game/GameCenterLink.swift (no GameKit, so the trace tools build it), and this is
// the `GameCenterShell` behind it, attached once at launch (UI/GameBridge.swift). One leaderboard:
// Arcade's cash per run, all-time (Tyler, 2026-11-21). Apple's own screen shows it; there is no
// in-game table for it.
//
// The three messages are the bridge's: `hello` starts the sign-in and reports the state back
// (`GameCenterLink.setState`, the web's `__gameCenterState`), `submit` sends a score, `show` opens
// Apple's board. When the score goes and which runs go are the run flow's (`submitArcadeRun`,
// Game/RunFlow.swift); this file only carries them.
//
// **Every failure is silent, and nothing here can hold a run.** Sign-in and submit are GameKit's
// asynchronous calls and nothing waits on their answers; a player who is not signed in, an app
// Game Center does not know (the native development bundle id has no App Store Connect record: see
// docs/native.md), or no network all end as `ready == false` or a dropped submit, and the title
// simply has no Scores row. One `[gamecenter]` line on stdout per answer is the only trace, which is
// how the simulator check reads it.

#if os(iOS) || os(tvOS)
import GameKit
import UIKit

final class GameCenter: NSObject, GameCenterShell, GKGameCenterControllerDelegate {
    static let shared = GameCenter()

    /// The leaderboard's ID as created in App Store Connect (Features ▸ Game Center ▸ Leaderboards).
    /// Must match it exactly; a mismatch fails silently at submit and the screen opens on an empty
    /// list. See docs/ios.md.
    static let arcadeLeaderboard = "rocketrides.arcade.cash"

    /// The link this reports to (`Game.gameCenter`).
    private weak var link: GameCenterLink?
    private var started = false

    /// Apple's sign-in sheet, held until the title is up. The web shell presents it at
    /// `viewDidAppear`, when the title is the only thing on screen; here a launch straight into a
    /// run (`-play`) would put the sheet over the city mid-run, and a run must never wait on Game
    /// Center. So it goes up over the title only: at once if the title is showing, or the next time
    /// it is (`titleShown`). One sheet per offer, presented once: GameKit itself decides whether to
    /// offer again (at most a couple of times after a cancel), so nothing here remembers a refusal.
    private var pendingSignIn: UIViewController?
    /// Is the title menu on screen? Set by the UI (UI/GameBridge.swift).
    var titleUp: () -> Bool = { false }

    /// Attach to the game's link and say hello, as main.js L8422 `initGameCenter()` does at boot.
    func attach(_ link: GameCenterLink) {
        self.link = link
        link.shell = self
        link.initGameCenter()
    }

    // MARK: GameCenterShell

    /// `hello`: start the sign-in (once; GameKit calls the handler again on every later change, a
    /// sign-out in Settings say) and report the state as it stands.
    func hello() -> Bool {
        if !started {
            started = true
            // Setting the handler is what starts the sign-in. GameKit documents no queue for it,
            // so it hops to the main one itself.
            GKLocalPlayer.local.authenticateHandler = { [weak self] viewController, error in
                DispatchQueue.main.async {
                    guard let self else { return }
                    if let viewController {
                        print("[gamecenter] sign-in offered")
                        self.pendingSignIn = viewController
                        self.titleShown()
                        return
                    }
                    if let error {
                        let e = error as NSError
                        print("[gamecenter] sign-in failed: \(e.domain) \(e.code) \(e.localizedDescription)")
                    } else {
                        print("[gamecenter] signed in: \(GKLocalPlayer.local.isAuthenticated)")
                    }
                    self.report()
                }
            }
        }
        report()
        return true
    }

    /// `submit`: one Arcade run's cash in whole dollars (already floored and guarded by the link).
    /// Game Center keeps each player's best on an all-time best-score board, so every run can go
    /// and a worse one is a no-op on Apple's side.
    func submit(score: Int) -> Bool {
        guard GKLocalPlayer.local.isAuthenticated else { return false }
        GKLeaderboard.submitScore(score, context: 0, player: GKLocalPlayer.local,
                                  leaderboardIDs: [GameCenter.arcadeLeaderboard]) { error in
            // Silent: an unknown leaderboard (the development bundle id) or no network lands here.
            if let error {
                let e = error as NSError
                print("[gamecenter] submit \(score) failed: \(e.domain) \(e.code) \(e.localizedDescription)")
            } else {
                print("[gamecenter] submitted \(score)")
            }
        }
        return true
    }

    /// `show`: Apple's leaderboard screen, over whatever is on top.
    func show() -> Bool {
        guard GKLocalPlayer.local.isAuthenticated, let host = GameCenter.topController() else { return false }
        let board = GKGameCenterViewController(leaderboardID: GameCenter.arcadeLeaderboard,
                                               playerScope: .global, timeScope: .allTime)
        board.gameCenterDelegate = self
        host.present(board, animated: true)
        return true
    }

    func gameCenterViewControllerDidFinish(_ gameCenterViewController: GKGameCenterViewController) {
        gameCenterViewController.dismiss(animated: true)
    }

    // MARK: the sign-in sheet

    /// The title came up: present a sign-in sheet GameKit offered while it was not.
    func titleShown() {
        guard let sheet = pendingSignIn, titleUp() else { return }
        // At launch the window may not be key yet, or the title's own fade may be mid-presentation:
        // try again shortly rather than lose the offer until the next time the title comes up.
        guard let host = GameCenter.topController() else {
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { [weak self] in self?.titleShown() }
            return
        }
        pendingSignIn = nil
        host.present(sheet, animated: true)
    }

    private func report() {
        link?.setState(GKLocalPlayer.local.isAuthenticated)
    }

    /// The SwiftUI app has no controller of its own: the key window's root, then whatever it is
    /// already presenting. Nil while something is mid-presentation, so nothing stacks on it.
    private static func topController() -> UIViewController? {
        let window = UIApplication.shared.connectedScenes
            .compactMap { $0 as? UIWindowScene }
            .flatMap(\.windows)
            .first { $0.isKeyWindow }
        var top = window?.rootViewController
        while let next = top?.presentedViewController {
            if next.isBeingPresented || next.isBeingDismissed { return nil }
            top = next
        }
        return top
    }
}
#endif
