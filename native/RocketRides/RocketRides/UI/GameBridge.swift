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
        startRun()
        gameSound = GameSound(game: game)
        game.onNewRun = { [weak self] in self?.startRun(); gameSound?.newRun() }
        game.onFareEvent = { [weak self, weak game] e in
            guard let self, let game, let fares = game.fares else { return }
            gameSound?.fareEvent(e)
            self.model.money = Int(fares.state.money)
            // main.js L9989-10003: a delivery pops its pay, a combo's as a tally; the counter rolls
            // when the pop lands (the earnings layer calls rollMoney).
            if e.type == "delivered", let fare = e.fare {
                if let runs = fare.runs, !runs.isEmpty, let base = fare.basePay {
                    self.model.popComboPayout(base: Int(base), total: Int(fare.value), size: self.size)
                } else {
                    self.model.popEarning(Int(fare.value), size: self.size)
                }
            }
        }
    }

    /// The HUD at the start of a Story run on Friday (game/days.js DAYS[0]), as main.js's
    /// `showModeHud` and `resetRun` leave it. Arcade and the other days wait on the modes port.
    private func startRun() {
        model.runMode = .story
        model.hudReady = true
        model.hudAway = false
        model.money = 0
        model.resetMoney()
        model.strikes = 0
        model.dayName = "Fri"
        model.dayTarget = 150
        model.shiftLeft = 150
        model.shiftBar = nil
    }

    /// The view's size in points, for the pops' placement; App.swift keeps it current.
    var size: CGSize {
        get { CGSize(width: lastSize.width, height: lastSize.height) }
    }

    /// Each frame, after the game stepped: the live numbers (`showShiftClock`, `showStrikes`, the
    /// money the day goal reads), the taxi's place on screen, and the fare pointers (main.js
    /// `updateFarePointers`: a waiting rider's kerb, or the drop-off of the one aboard).
    func feed(_ game: Game, size: CGSize) {
        guard preview == nil, let fares = game.fares else { return }
        lastSize = size
        // The HUD and the pedals arrive at the vignette's handover (main.js `pedalsDue`).
        model.put(\.hudReady, !game.openingBusy)
        model.put(\.pedalsReady, game.pedalsDue)
        let s = fares.state
        model.put(\.money, Int(s.money))
        model.put(\.shiftLeft, s.shiftLeft)
        model.put(\.strikes, s.strikes)
        func screen(_ x: Double, _ y: Double, _ z: Double) -> CGPoint {
            let p = game.camera.project(SIMD3(x, y, z))
            return CGPoint(x: (p.x + 1) / 2 * size.width, y: (1 - p.y) / 2 * size.height)
        }
        let taxi = game.traffic.taxi
        model.put(\.taxiScreen, screen(taxi.x, 0, taxi.z))
        var pointers: [HUDModel.FarePointer] = []
        for f in fares.waitingAll() {
            let k = kerbFor(f)
            pointers.append(.init(id: f.slot.index, screen: screen(k.x, 0, k.z), dropoff: false,
                                  color: UInt32(fares.colorOf(f).dropFirst(), radix: 16) ?? 0xFFFFFF,
                                  slicesLeft: f.slot.marker.slicesLeft(), knocks: f.slot.marker.knockCount()))
        }
        if let r = fares.carrying() {
            let c = cornerFor(r.target.i, r.target.j)
            pointers.append(.init(id: r.slot.index, screen: screen(c.x, 0, c.z), dropoff: true,
                                  color: UInt32(fares.colorOf(r).dropFirst(), radix: 16) ?? 0xFFFFFF))
        }
        model.put(\.farePointers, pointers)
    }
}

private var lastSize = CGSize(width: 874, height: 402)
/// The game's sound (Audio/GameSound.swift), once the game exists; nil without `audio/` in the bundle.
private var gameSound: GameSound?
