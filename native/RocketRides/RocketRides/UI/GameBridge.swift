// The UI wired to the game, the way main.js wires the web's DOM: the stick and the pedals drive
// `Game` (Game/Game.swift), and the run flow (Game/RunFlow.swift) drives the screens. The flow's
// commands arrive through `game.onFlow` after the game has done its own part of them; this file
// does the screens' part. Taps on the screens go back to the flow as the web's handlers do.
import Foundation
import UIKit

final class GameDriveActions: GameUIActions {
    private weak var game: Game?
    private let model: HUDModel
    private var down: Pedal?

    init(game: Game, model: HUDModel) { self.game = game; self.model = model }

    func stick(_ vector: StickVector?) {
        if let mode = game?.thieves { mode.touch.stick = vector } else { game?.stick = vector }
    }

    /// The racer's "Yep" / "Nope" (main.js `raceTalk` replies, L3700).
    func speechReply(_ channel: HUDModel.SpeechChannel, _ index: Int) {
        if channel == .raceTalk { game?.story?.raceReply(index) }
    }

    /// The robber's line tapped away (robberline.js `onDismiss`).
    func speechDismissed(_ channel: HUDModel.SpeechChannel) {
        if channel == .robberTalk { game?.story?.closeRobberLine() }
    }

    /// main.js `holdLocoMode` / `holdBrake` through `game.setPedal`. The press always takes here:
    /// Joystick mode's tank is bottomless, so there is no dead pill to report.
    func pedalHold(_ pedal: Pedal) -> Bool {
        down = pedal
        if let mode = game?.thieves { mode.touch.loco = pedal == .boost; mode.touch.brake = pedal == .brake; return true }
        game?.setPedal(pedal == .boost ? "gas" : "brake")
        return true
    }

    func pedalRelease(_ pedal: Pedal) {
        guard down == pedal else { return }
        down = nil
        if let mode = game?.thieves { mode.touch.loco = false; mode.touch.brake = false; return }
        game?.setPedal(nil)
    }

    // MARK: the title (titlescreen.js; main.js L8421-8470)

    /// Story / Arcade: `onChoose` and `beforePlay` in one (`RunFlow.titlePick`). With no backstory
    /// to tell, the run begins here and the title's own `play()` that follows finds it begun.
    func chooseMode(_ mode: RunMode) {
        guard let game, let flow = game.flow else { return }
        model.runMode = mode
        game.perform(flow.titlePick(mode.rawValue))
    }

    /// The flow decided it in `titlePick`: the title asks straight after.
    func wantsBackstory() -> Bool { game?.flow?.telling ?? false }

    /// The backstory's `done`, or the title's `go()` with none to tell.
    func play() {
        // A Snow Day mismatch has the cut down and a fresh flow coming at its black.
        guard let game, let flow = game.flow, !model.wipeCovering else { return }
        if flow.telling { Backstory.markSeen() }
        game.perform(flow.backstoryDone())
    }

    // MARK: pause (pause.js; main.js L8587-8600)

    func pause() {
        guard let game, let flow = game.flow, model.screen == .playing, flow.canPause(), !game.shopOpen else { return }
        game.paused = true
        game.setPedal(nil)
        game.stick = nil
        model.pausePage = .menu
        model.screen = .paused
    }

    func resume() {
        guard model.screen == .paused else { return }
        game?.paused = false
        model.screen = .playing
    }

    func shop() { game?.pressShop() }
    /// main.js `tapItem`: the item slot. It shakes for a no.
    func useItem() {
        guard let game, !game.shiftStrips.hidesControls, !game.firstShiftComing, let parts = game.parts, parts.item.id.flatMap({ partOf($0) })?.tap == true, parts.item.left == nil else { return }
        if !parts.tapItem() { model.itemRefused += 1 }
    }
    /// The taps a run answers wherever they land, for a controller's press: past the crash replay, the
    /// robber's line, the opening or a visit's drive out, and the next shift's screen.
    func padTap() {
        guard let game, !game.skipReplay() else { return }
        if game.story?.robberLineOpen == true { print("[pad] past the robber's line"); game.story?.closeRobberLine(); return }
        if game.story?.race?.ready() == true { return }
        if game.skipOpening() { print("[pad] past the opening"); return }
        if game.shiftStart.card != nil { print("[pad] past the shift's start") }
        game.shiftStart.skip()
        game.shiftStrips.tap()
    }
    func padAsking() -> Bool { game?.story?.raceAsking() ?? false }
    func padAnswer(_ yes: Bool) { if padAsking() { game?.story?.raceReply(yes ? 0 : 1) } }

    func quitToTitle() {
        guard let game, let flow = game.flow else { return }
        game.perform(flow.quit())
    }

    func settingsChanged(_ values: GameSettingsValues) {
        game?.freeDrive?.tune.passAssist = values.passAssist ? 1 : 0
        guard let game, let flow = game.flow else { return }
        if flow.parked() { game.turnHoliday() }       // the Xmas mode row: no run to lose under the title
        // main.js L407: a new difficulty takes effect from the next rider to spawn.
        if values.difficulty != Difficulty.getMode() { _ = Difficulty.setMode(values.difficulty) }
        game.perform(flow.settingsChanged(values))
        gameSound?.sound.settingsChanged(values)      // L2064-2067: the sliders and the haptics switch
    }

    // MARK: the sound's part of the screens (main.js L2074, L6560, L8371)

    func soundChanged(_ on: Bool) { gameSound?.sound.soundChanged(on) }
    func runEndStatsShown() { gameSound?.sound.runEndStatsShown() }
    func backstoryLine(_ index: Int) -> Double? { gameSound?.backstoryLine(index) }

    // MARK: the run end (runend.js; main.js L6486-6562, L8717)

    /// The New Move card the run unlocked, if any (newmove.js, without the clip: the keys play on
    /// their own). False and the view goes on to the retry prompt.
    func runEndFinale() -> Bool {
        guard let game, let commands = game.flow?.runEndFinale() else { return false }
        closeReel()
        game.crash?.reels?.stop()                    // the card's clip films the city, so the reel lets go of it
        game.perform(commands)
        return true
    }

    func openReel() {
        guard let reels = game?.crash?.reels, reels.open() else { return }
        model.reelFull = true
    }
    func closeReel() {
        game?.crash?.reels?.close()
        model.reelFull = false
    }

    /// A tap on the card (the view keeps the 300 ms guard): its `onClose` plays the next card or
    /// the next run.
    func newMoveClosed() { game?.newMove?.close() }

    /// The iris was tapped (iris.js `onSkip`): it jumps to black, and the card follows.
    func touchDown() { game?.shiftStart.skip(); game?.shiftStrips.tap() }
    func skipIris() { game?.skipIris() }

    func playAgain() {
        guard let game, let flow = game.flow else { return }
        game.perform(flow.playAgain())
    }

    /// The title's Scores row: `showGameCenterBoard()` (titlescreen.js), Apple's own board.
    func showScores() { Game.gameCenter.showGameCenterBoard() }

    /// Rider Fumble (Game/ThievesMode.swift), in at a cut's black and out at another.
    func fareThieves() { enterThieves(robots: nil) }
    func enterThieves(robots: Int?) {
        guard let game, model.screen == .title, game.thieves == nil else { return }
        _ = model.cut { [weak self] in
            #if os(tvOS)
            let solo = false
            #else
            let solo = true
            #endif
            guard let self, game.enterThieves(solo: solo), let mode = game.thieves else { return }
            #if os(tvOS)
            mode.read = { Gamepad.shared.thievesInput($0) }
            #endif
            mode.onLeave = { [weak self] in _ = self?.model.cut { self?.model.pedalsReady = false; game.leaveThieves() } }
            var played = false
            mode.onScreen = { screen in
                switch screen {
                case .play:
                    if played { gameSound?.newRun() } else { gameSound?.sound.goOnAir() }
                    played = true
                case .lobby: gameSound?.sound.offAir()
                case .results: break
                }
            }
            model.screen = .thieves
            if let robots { mode.robots(robots) }
        }
    }
}

extension GameUI {
    /// Called once the game exists (App.swift): the controls come up and drive it, and the screen
    /// is whatever the flow is on (the title, unless a launch argument skipped it). Under
    /// `-uipreview` the preview keeps the overlay and the game is left alone.
    func attach(_ game: Game) {
        guard preview == nil, let flow = game.flow else { return }
        actions = GameDriveActions(game: game, model: model)
        gameSound = GameSound(game: game)
        ReelShare.shared.game = game
        game.crash?.reels?.onCut = { [weak self] moment in
            reelCuts += 1
            self?.model.reelCut = moment.map { .init(label: $0.label, value: $0.value, serial: reelCuts) }
        }
        game.wipeCovering = { [weak self] in self?.model.wipeCovering ?? false }
        game.onFlow = { [weak self, weak game] c in
            guard let self, let game else { return }
            self.answer(c, game)
        }
        // The garage's deck of cards (UI/GarageMenuView.swift), and the cut to black in and out of the room.
        let deck = GarageDeck()
        deck.calm = { UIAccessibility.isReduceMotionEnabled }
        #if os(tvOS)
        deck.byPad = true       // Platform/Gamepad.swift works it
        #endif
        deck.onCover = { [weak self] part in self?.model.shopPage = part }
        game.garageMenu = deck
        game.onGarage = { [weak self] up in self?.model.garage = up ? deck : nil }
        game.cutToBlack = { [weak self] atBlack in if self?.model.cut(atBlack) != true { atBlack() } }
        model.runMode = flow.runMode == "arcade" ? .arcade : .story
        model.resetMoney()
        ShellBridge.attach(game, model)
        attachGameCenter()
        if flow.parked() {
            // Under the startup screen the title waits for its fade (`releaseTitle`), as the web's is
            // held while `splashCovers()`.
            if SplashDirector.shared.covering { model.screen = .splash; titleHeld = true } else { showTitle() }
        } else {
            onAir()
            gameSound?.sound.goOnAir()         // the run began before the UI was attached
            if flow.runEndCard != nil { showRunEnd(flow, game) }
        }
        // The errands' part of the HUD (Game/Errands.swift): the burger's, the fill's and the repair's
        // charge and a package's pay pop off the middle as a fare's do (`popEarning`), and the cargo
        // chip goes up and down with the load, flying in from where the lifted box faded
        // (`cargoChip.flyIn`, main.js L10183-10191) and put down on a delivery.
        let model = model
        // `towardCargoDock` (L6018) measures the dock's resting box; no layout, no direction.
        game.cargoDockCentre = { [weak model] in
            guard let model, let d = model.layout.map(model.cargoDock) else { return nil }
            return SIMD2(Double(d.midX), Double(d.midY))
        }
        model.cargoChip.home = { [weak model] in
            guard let model, let layout = model.layout else { return (CargoChip.Rect(left: 0, top: 0, width: 0, height: 0), false) }
            let d = model.cargoDock(layout)
            // `away`: the dock is off the screen (the HUD not up yet, or slid away for a visit or
            // the run's end), where a slide would play unseen; the chip pops up with the HUD instead.
            let away = !model.hudReady || model.hudAway || model.replaying || model.gameOver
            return (CargoChip.Rect(left: Double(d.minX), top: Double(d.minY), width: Double(d.width), height: Double(d.height)), away)
        }
        model.cargoChip.reducedMotion = { UIAccessibility.isReduceMotionEnabled }
        game.onErrandCue = { [weak self, weak game] c in
            guard let self, let game else { return }
            switch c {
            case .earning(let amount): self.model.popEarning(Int(amount.rounded()), size: self.size)
            case .label(let text): self.model.popLabel(text)
            case .cargo(let kind, let at, let count):
                let chip = self.model.cargoChip
                let now = CACurrentMediaTime() * 1000
                var from: CGSize?
                if let at {
                    // The projection is main.js's half of the job: where the box had got to, this frame.
                    let p = game.screenPoint(at.x, at.y, at.z)
                    chip.flyIn(x: p.x, y: p.y, yaw: at.yaw, kind: at.cargo, now: now)
                    if let f = chip.flight {
                        from = CGSize(width: f.ox, height: f.oy)
                        self.model.cargoFlight = HUDModel.CargoFlight(id: (self.model.cargoFlight?.id ?? 0) + 1, ox: f.ox, oy: f.oy)
                    }
                } else {
                    chip.setCarrying(kind != nil, kind, now: now)
                    self.model.put(\.cargoFlight, nil)
                }
                self.model.put(\.cargoKind, chip.carrying ? chip.kind : nil)
                LoadDiscs.want(&self.model.loads, at?.cargo ?? kind, at == nil && kind == nil ? 0 : count, now: now / 1000, from: from)
            default: break
            }
        }
        game.onFareEvent = { [weak self, weak game] e in
            guard let self, let game, let fares = game.fares else { return }
            gameSound?.fareEvent(e)
            self.model.money = Int(fares.state.money)
            // main.js L9965: Santa says so as he gets in (a holiday rider, `santaOn`).
            if e.type == "pickup", e.fare?.santa == true { self.model.popLabel("Ho ho ho!") }
            // main.js L9989-10003: a delivery pops its pay, a combo's as a tally; the counter rolls
            // when the pop lands (the earnings layer calls rollMoney).
            if e.type == "delivered", let fare = e.fare {
                if let runs = fare.runs, !runs.isEmpty, let base = fare.basePay {
                    self.model.popComboPayout(base: Int(base), total: Int(fare.value), size: self.size)
                    gameSound?.comboPayout()
                } else {
                    self.model.popEarning(Int(fare.value), size: self.size)
                }
            }
        }
    }

    /// The flow's commands, the screens' part (main.js's DOM calls at each one).
    private func answer(_ c: RunFlow.Command, _ game: Game) {
        guard let flow = game.flow else { return }
        switch c {
        case .goOnAir:                                   // beginRun (L8529): the HUD arrives, the radio starts
            onAir()
            gameSound?.sound.goOnAir()
        case .dayCard(let word, let sub, let compact):   // showDayCard / shiftCard
            model.showDayCard(word, sub: sub, compact: compact)
        case .popLabel(let text):
            model.popLabel(text)
        case .showRunEnd:
            showRunEnd(flow, game)
        case .wipeCut(let holdMs, let toTitle):          // rerun (L8743)
            model.cut(holdMs: holdMs) { [weak game] in
                guard let game, let flow = game.flow else { return }
                game.perform(flow.resetRun(toTitle: toTitle, paused: game.paused))
            }
        case .rebuildForSnow:
            // The web stores the pick and reloads into the run, so the boot can build (or drop)
            // the snow. The app has no snow to build yet, so the "reload" is a fresh flow over
            // the same game, begun at once; a run under way is reset at the cut's black first.
            model.cut { [weak game] in
                guard let game, let old = game.flow else { return }
                if old.runBegun { game.perform(old.resetRun(toTitle: false, paused: game.paused)) }
                game.makeFlow(skipTitle: true)
                game.perform(game.flow?.take() ?? [])
            }
        case .reset(let step):
            switch step {
            case .pauseOff: game.paused = false
            case .bannerClear:
                model.runEnd = nil
                model.paperCity = nil
                model.paperPhoto = nil
                model.reelFull = false
                ReelShare.shared.reset()             // last run's video is not this one's
                model.onScoreName = nil
            case .bodyClasses: model.hudAway = false
            case .labelsClear: model.clearPops()
            case .moneyZero:
                model.money = 0
                model.resetMoney()
            case .titleReopen: showTitle()
            case .offAir: gameSound?.sound.offAir()
            case .newRun:
                onAir()
                gameSound?.newRun()
            default: break
            }
        // Answered elsewhere, so nothing to do here: the backstory's camera and the crash replay
        // (Game.perform, Game/CrashWire.swift), the tutorial and the New Move cards
        // (Game/ShellWire.swift), the sound and the haptics (Audio/GameSound.swift, through
        // `onSound`). `.submittedArcadeScore` needs nothing either: the score already went
        // (Platform/GameCenter.swift), and the web shows nothing for it.
        default: break
        }
    }

    /// The splash's fade has begun: the title goes up under it.
    func releaseTitle() {
        guard titleHeld else { return }
        titleHeld = false
        showTitle()
    }

    private func showTitle() {
        model.hudReady = false
        model.pedalsReady = false
        model.hudAway = false
        model.titlePage = .menu
        model.screen = .title
        GameCenter.shared.titleShown()   // a sign-in sheet offered mid-run goes up now
    }

    /// main.js L8422 `initGameCenter()` and titlescreen.js's Scores row (L241-243): GameKit attached
    /// to the game's link (Platform/GameCenter.swift), and the row shown only while signed in.
    /// `-gamecenter 0` leaves it unattached, as the web outside the app: no sign-in sheet over an
    /// automated session, no row, and `submitArcadeRun` sends nothing.
    private func attachGameCenter() {
        let link = Game.gameCenter
        model.scoresRow = link.gameCenterReady()
        link.onGameCenterChange { [weak model] on in model?.scoresRow = on }
        if UserDefaults.standard.string(forKey: "gamecenter") == "0" { return }
        GameCenter.shared.titleUp = { [weak model] in model?.screen == .title }
        GameCenter.shared.attach(link)
    }

    /// `revealHud` and the run's screen: the controls and the top bar are live.
    private func onAir() {
        model.screen = .playing
        model.hudReady = true
        model.pedalsReady = true
        model.hudAway = false
    }

    /// `showRunEnd(root, {...})` (L6486-6562) from the flow's card: its words, its three stats,
    /// and the table. The view runs the card's beats itself and answers through the actions.
    private func showRunEnd(_ flow: RunFlow, _ game: Game) {
        guard let card = flow.runEndCard else { return }
        runEndCards += 1
        let stats = card.stats.map { s -> HUDModel.RunEndStat in
            let format: HUDModel.RunEndStat.Format =
                s.label == "Cash" ? .cash : s.label == "Max combo" ? .mult : s.label == "Time" ? .time : .plain
            return .init(label: s.label, value: Int(s.value.rounded()), format: format, typed: s.reveal == .type)
        }
        var end = HUDModel.RunEnd(id: runEndCards, title: card.title, reason: card.reason, stats: stats, retryLabel: card.retryLabel)
        end.still = game.crash?.still.map { UIImage(cgImage: $0) }
        let onPaper = RunNews.on && flow.wavesOn() && game.waves.timed
        end.reel = game.crash?.reels?.prepare(paper: onPaper) ?? false
        if let scores = card.scores {
            end.scoreRank = scores.rank
            end.scoreId = scores.id
            end.scoreEntries = scores.entries
            end.scoreName = scores.name
            model.onScoreName = scores.onName
        } else {
            model.onScoreName = nil
        }
        if onPaper, let s = game.fares?.state {
            let cash = Int(s.money + s.invested), shift = game.waves.state.wave
            let ending: RunNews.Ending = s.shiftMissed.map { .missed(need: $0.need, got: $0.got) } ?? (s.busted ? .busted : .wrecked)
            // The best of more than one: a first run is the best by default, which is not news.
            let record = end.scoreRank == 1 && end.scoreEntries.count > 1 && cash > 0
            let far = s.shiftMissed.map { $0.need - $0.got > RunNews.CLOSE } ?? false
            end.paper = .init(news: .of(ending, record: record, cash: cash, shift: shift, turn: far && !record ? RunNews.nextTurn() : 0),
                              shift: shift, riders: s.delivered, cash: cash, fromBlack: s.shiftMissed == nil && !Game.reducedMotion())
            // An unranked run still sees the table it is not on.
            if card.scores == nil { end.scoreEntries = HighScores.loadScores(Progress.pageStore, flow.scoreTable ?? HighScores.KEY) }
            model.paperCity = nil
            model.paperPhoto = nil
        }
        model.runEnd = end
        model.hudAway = true
        model.screen = .runEnd
    }

    /// The view's size in points, for the pops' placement; App.swift keeps it current.
    var size: CGSize {
        get { CGSize(width: lastSize.width, height: lastSize.height) }
    }

    /// farepointers.js `cutoutSide`: which side the camera cutout is on, held sideways.
    private func cutoutSide() -> FarePointers.CutoutSide? {
        #if os(iOS)
        let scene = UIApplication.shared.connectedScenes.lazy.compactMap { $0 as? UIWindowScene }.first
        switch scene?.interfaceOrientation {
        case .landscapeRight?: return .left
        case .landscapeLeft?: return .right
        default: return nil
        }
        #else
        return nil
        #endif
    }

    /// Each frame, after the game stepped: the flow's HUD (`showModeHud`, `showShiftClock`,
    /// `showDayGoal`, `showWaveHud`, `showStrikes`), the money, the taxi's place on screen, and the
    /// fare pointers (main.js `updateFarePointers`: a waiting rider's kerb, or the drop-off of the
    /// one aboard).
    func feed(_ game: Game, size: CGSize) {
        guard preview == nil, let fares = game.fares, let flow = game.flow else { return }
        // `-thieves lobby|<cabs>`: past the title, into the lobby or a round of robots.
        if !thievesAsked, model.screen == .title, let ask = UserDefaults.standard.string(forKey: "thieves") {
            thievesAsked = true
            (actions as? GameDriveActions)?.enterThieves(robots: Int(ask))
        }
        if let mode = game.thieves { feedThieves(mode, game, size: size); return }
        lastSize = size
        model.lastLayoutSize = size
        // In a run, the HUD and the pedals arrive at the vignette's handover (main.js `pedalsDue`).
        if model.screen == .playing {
            // ...and the rest of it once the tutorial has stopped talking (`revealHud` in its `onRunning`).
            // A repair visit takes both away until it hands the car back (`setHudAway(!pedalsLive())`).
            model.put(\.hudReady, !game.openingBusy && !(game.shell?.tutorialTalking ?? false) && !game.visitAway)
            model.put(\.pedalsReady, game.pedalsDue && !game.visitAway)
        }
        game.titleWords?.scores = model.scoresRow
        game.titleWords?.show(model.screen == .title && model.titlePage == .menu && !model.titleTelling)
        // Only while the title is up, and never cleared on the way out: TitleView fades for LEAVE_MS after Play, and a
        // nil here put the flat menu and its shade up under that fade for half a second (seen in the simulator, #1129).
        if model.titleUp {
            model.put(\.titleWords, game.titleWords?.boxes(target: game.camera.state.target, zoom: game.camera.viewZoom(),
                                                           width: size.width, height: size.height))
        }
        game.titleWords?.pressed = model.titlePressed
        game.titleWords?.picked = model.titlePicked
        let s = fares.state
        let h = flow.hud
        model.put(\.runMode, flow.runMode == "arcade" ? .arcade : .story)
        model.put(\.money, Int(s.money))
        // The pile of notes by it sways on the sim's own clock (main.js `cashStack.update`).
        let simNow = game.timers.now
        model.cash.feed(money: model.currentShownMoney(), target: model.shownMoney, dt: max(0, simNow - cashFedAt) / 1000,
                        yaw: game.traffic.taxi.yaw, speed: game.traffic.taxi.v)
        cashFedAt = simNow
        model.put(\.dayName, h.dayGoalHidden ? nil : h.dayName)
        model.put(\.dayTarget, Int(flow.today?.day.target ?? 0))
        model.put(\.shiftLeft, h.shiftClockHidden ? nil : s.shiftLeft)
        // Off duty only, as main.js passes it: one just over is kept for a while, and the next shift's time is the shift's.
        let timer = !ShiftPaper.on || (flow.shiftBarArgs?.breakSecs ?? 0) <= 0 ? nil : game.offDuty?.timer()
        model.put(\.shiftBar, flow.shiftBarArgs.map { .init(shift: $0.shift, done: $0.done, quota: $0.quota, breakSecs: $0.breakSecs, clock: $0.clock, event: $0.event, eventClock: $0.eventClock, timer: timer?.name, timerSecs: Int((timer?.left ?? 0).rounded(.up)), timerDone: timer?.done ?? 0, timerGoal: timer?.goal ?? 0, timerMark: timer?.mark ?? "", timerSpent: timer?.spent ?? false, meter: ShiftMeter.on && flow.waves.timed) })
        model.put(\.letterRow, game.offDuty?.letterRow)
        model.shiftMeterLive.feed(timer?.left ?? flow.waves.state.shiftLeft, timed: timer.map { !$0.spent } ?? (model.shiftBar?.clock != nil))
        model.put(\.heat, game.story?.heatShown().map { .init(fill: ($0.heat * 200).rounded() / 200, seen: $0.seen, scared: $0.scared) })
        model.put(\.item, game.parts?.item ?? PartsWire.Item())
        model.tendLoads()
        let aboard = game.fares?.carrying()
        if RidePortrait.on {
            let taxi = game.traffic.taxi
            model.portrait.feed(aboard?.looks ?? [], yaw: taxi.yaw, speed: taxi.v, loco: game.boost.state.held && taxi.v > 6,
                                air: airborneHeight(taxi), hp: taxi.hp ?? 0)
        }
        model.seat(aboard.map { .init(glyph: RiderGlyph.chip($0), color: UInt32(game.fares!.colorOf($0).dropFirst(), radix: 16) ?? 0xFFFFFF, count: min(3, max(1, $0.party))) })
        if model.shiftDoneLive.card != game.shiftDone.card { model.shiftDoneLive.card = game.shiftDone.card }
        model.put(\.nearMissFeet, game.nearMiss.flatMap { $0.leaving ? nil : $0.feet })
        if model.shiftStartLive.card != game.shiftStart.card { model.shiftStartLive.card = game.shiftStart.card }
        if model.shiftStripsLive.card != game.shiftStrips.card { model.shiftStripsLive.card = game.shiftStrips.card }
        model.put(\.eventStrips, game.shiftStrips.isUp(.event))
        model.put(\.stripsUp, game.firstShiftComing || (game.shiftStrips.card.map { !$0.leaving } ?? false))
        model.put(\.shiftBarAway, game.nearMiss != nil || !game.paused && (game.shiftStart.card?.ms ?? 0) >= ShiftStartBeats.blackAt)
        #if os(tvOS)
        // The question stands where the button does, and stops the step that would take it away.
        model.put(\.shopUp, game.shopUp && model.screen == .playing && !(game.story?.raceAsking() ?? false))
        #else
        model.put(\.shopUp, game.shopUp && model.screen == .playing)
        #endif
        model.put(\.strikesShown, !h.strikesHidden)
        model.put(\.strikes, h.strikes)
        // The crash replay hides the HUD (`body.replaying`); the iris closes over the frame.
        model.put(\.replaying, game.replaying)
        if let crash = game.crash, !crash.iris.hidden {
            let p = crash.iris.painted
            let hold = Iris.HOLD_RADIUS * size.height / (2 * game.camera.viewZoom())
            let iris = HUDModel.IrisState(center: CGPoint(x: p.cx, y: p.cy), ms: crash.iris.elapsed(), holdRadius: CGFloat(hold))
            if model.iris != iris { model.iris = iris }
        } else if model.iris != nil {
            model.iris = nil
        }
        func screen(_ x: Double, _ y: Double, _ z: Double) -> CGPoint {
            let p = game.camera.project(SIMD3(x, y, z))
            return CGPoint(x: (p.x + 1) / 2 * size.width, y: (1 - p.y) / 2 * size.height)
        }
        let taxi = game.traffic.taxi
        model.put(\.taxiScreen, screen(taxi.x, 0, taxi.z))
        // taximarker.js: the triangle over the empty taxi, projected without the camera shake
        // (`projectSteady`) so it holds still on a hit. main.js L10583: up while no rider is aboard,
        // not in the garage (`hudAway`, the visit here), not in a getaway, not once the run is over.
        let steady = game.camera.projectSteady(SIMD3(taxi.x, TaxiMarker.ROOF_Y, taxi.z))
        model.put(\.taxiMarker, CGPoint(x: (steady.x + 1) / 2 * size.width, y: (1 - steady.y) / 2 * size.height))
        model.put(\.taxiMarkerOn, fares.carrying() == nil && !(game.story?.getaway() ?? false)
                  && !game.visitAway && !game.openingBusy && !s.gameOver)
        // farepointers.js `update(aboard, gameOver ? [] : waitingAll())`: while a rider is aboard the
        // drop-off's arrow is the only one (an arrow is a *go here*, and a rider waiting while the seat
        // is taken is not somewhere to go), and none at all once the run is over.
        var pointers: [HUDModel.FarePointer] = []
        var slid = Set<Int>()
        if let r = fares.carrying(), r.stage == "riding" {
            // No drop-off to point at: a thrill seeker who has not named it (`veiled`), a robber still hot.
            if !r.veiled && !r.hot {
                let c = cornerFor(r.target.i, r.target.j)
                pointers.append(.init(id: r.slot.index, screen: screen(c.x, 0.1, c.z), dropoff: true,
                                      color: UInt32(fares.colorOf(r).dropFirst(), radix: 16) ?? 0xFFFFFF, world: SIMD2(c.x, c.z)))
            }
        } else if let aim = game.offDuty?.pointer() {
            // An off-duty event's own mark, as a drop-off's arrow (`offDutyPointer`).
            pointers.append(.init(id: OFF_DUTY_POINTER, screen: screen(aim.at.x, 0.1, aim.at.z), dropoff: true,
                                  color: aim.color, world: SIMD2(aim.at.x, aim.at.z)))
        } else if !s.gameOver {
            // farepointers.js's edge pie: each waiting rider's own crystal is slid into the pointers'
            // band while it is out of frame (`setShift`), drawn at the arrow's size there, and glides
            // back over their head as they come in; the pointer left is the pad a tap lands on (an arrow for
            // the bank's rider, who has no icon).
            let cam = game.camera.basis()
            let pxPerUnit = Double(size.height) / (2 * game.camera.halfHeight)
            // Two passes, as farepointers.js: every pie's clamp, the spread that keeps two riders in
            // the same direction from stacking (`spreadAlongBand`), then each one placed.
            var marks = fares.waitingAll().sorted(by: { $0.slot.index < $1.slot.index }).map { f -> EdgeMark in
                let m = f.slot.marker, k = kerbFor(f)
                return EdgeMark(id: f.slot.index, at: k, anchor: m.anchorPoint(), shown: m.groupVisible, hasIcon: m.hasIcon(),
                                color: UInt32(game.pointerColour(f).dropFirst(), radix: 16) ?? 0xFFFFFF,
                                slicesLeft: m.slicesLeft(), knocks: m.knockCount(), shift: { m.setShift($0, scale: $1, fade: $2) })
            }
            // While the robo-taxis have most of the riders, each one carrying somebody is marked as they are
            // (main.js `chased`), so with nobody on the street there is still somebody to go after.
            if let flow = game.flow, flow.wavesOn(), flow.waves.street() != nil, !fares.concealed() {
                for robo in game.robotaxis?.robos ?? [] where robo.glyph != nil {
                    guard let car = robo.car else { continue }
                    marks.append(EdgeMark(id: ROBO_POINTER + robo.k, at: XZ(x: car.x, z: car.z), anchor: robo.piePosition, shown: true, hasIcon: true,
                                          color: UInt32(UrgencyPalette.roboGlow.dropFirst(), radix: 16) ?? 0xFFFFFF,
                                          slicesLeft: FarePointers.PIE_SLICES, knocks: 0, shift: { robo.setShift($0, scale: $1, fade: $2) }))
                }
            }
            var pies: [CGPoint] = [], parked: [CGPoint] = [], offs: [Double] = []
            if let layout = model.layout {
                for m in marks {
                    let pie = screen(m.anchor.x, m.anchor.y, m.anchor.z)
                    let c = FarePointers.edgeClamp(pie: pie, w: Double(size.width), h: Double(size.height), safe: layout.safe)
                    pies.append(pie); parked.append(c)
                    offs.append(m.shown ? hypot(Double(c.x - pie.x), Double(c.y - pie.y)) : 0)
                }
                FarePointers.spreadAlongBand(&parked, off: offs, w: Double(size.width), h: Double(size.height), safe: layout.safe)
                let side = cutoutSide()
                parked = parked.map { FarePointers.clearCutout($0, side, w: Double(size.width), h: Double(size.height), safe: layout.safe) }
            }
            for (n, m) in marks.enumerated() {
                let disc = screen(m.at.x, 0.1, m.at.z)
                var pointer = HUDModel.FarePointer(id: m.id, screen: disc, dropoff: false, color: m.color,
                                                   slicesLeft: m.slicesLeft, knocks: m.knocks, world: SIMD2(m.at.x, m.at.z))
                if let layout = model.layout, m.shown {
                    let away = abs(m.at.x - taxi.x) + abs(m.at.z - taxi.z)
                    let e = FarePointers.edgePie(pie: pies[n], disc: disc, pxPerUnit: pxPerUnit,
                                                 w: Double(size.width), h: Double(size.height), safe: layout.safe, parked: parked[n],
                                                 size: FarePointers.edgeSizeFor(away), fade: FarePointers.edgeFadeFor(away), hasIcon: m.hasIcon)
                    // Screen points to world: right along the camera's x, down against its y, and the
                    // lift toward the eye, which moves nothing on screen under the ortho camera.
                    m.shift(cam.right * (e.dx / pxPerUnit) - cam.up * (e.dy / pxPerUnit) + cam.back * e.lift, e.scale, e.fade)
                    pointer.edgePie = true
                    pointer.edge = e.arrow
                    pointer.knocks = 0   // the pie that knocks is the one on the edge
                    slid.insert(m.id)
                }
                pointers.append(pointer)
            }
        }
        // A crystal this frame did not slide goes home over its rider: the seat filled, the run ended,
        // or the board is concealed.
        for f in fares.state.fares where f.stage == "waiting" && !slid.contains(f.slot.index) {
            f.slot.marker.setShift(.zero, scale: 1)
        }
        for robo in game.robotaxis?.robos ?? [] where !slid.contains(ROBO_POINTER + robo.k) { robo.setShift(.zero) }
        model.put(\.farePointers, pointers)
        StoryBridge.feed(game, model, size: size)   // the story's bubbles, cues and glows
        ShellBridge.feed(game, model, size: size)   // the tutorial, the depot's line, the order talk, the hit cue
        gameSound?.display()                          // the pause's hold, the duck under the robber's line
    }
}

/// The off-duty events' pointer id, clear of the fares' slots.
private let OFF_DUTY_POINTER = 90
private let ROBO_POINTER = 100
/// One mark that slides to the frame's edge: a waiting rider's, or a robo-taxi's with a rider aboard.
private struct EdgeMark {
    var id: Int, at: XZ, anchor: SIMD3<Double>, shown: Bool, hasIcon: Bool, color: UInt32, slicesLeft: Int, knocks: Int
    var shift: (_ offset: SIMD3<Double>, _ scale: Double, _ fade: Double) -> Void
}
private var lastSize = CGSize(width: 874, height: 402)
/// The sim clock (`game.timers`) the cash pile's sway was last run up to.
private var cashFedAt = 0.0
/// The game's sound (Audio/GameSound.swift), once the game exists; nil without `audio/` in the bundle.
private var gameSound: GameSound?
private var thievesAsked = false
/// Gives each run-end card its own id, so the view opens it afresh.
private var runEndCards = 0
private var reelCuts = 0
