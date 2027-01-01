import Foundation

// The run's flow: title → (backstory) → opening vignette → run → ending → run-end card → play again.
// On the web this is not a module. It is spread over closures in src/main.js (there is no state
// enum there: map section 3), and this file gathers those closures into one class, in main.js's own
// order of operations, with a `// main.js Lnnnn` on each piece. It owns the mode (Story or Arcade),
// the day, the shift clock's and the wave bar's HUD values, what ends a run, the run-end card's
// data, the score submission and the restart.
//
// HOW TO DRIVE IT (the integrator's contract)
// -------------------------------------------
// RunFlow never touches the world. It is told what happened, it changes its own state and the
// models it owns (`hud`, `shiftBar`, `runEndCard`), and it queues `Command`s for everything that
// belongs to someone else (sound, camera, taxi, the reset of each system). Every call returns the
// commands queued since the last one; `take()` drains them after a timer or a tap fired one.
//
//   boot                 init(...)                       reads the saved mode and day, sets the floor
//                        skipTitle: true                 (after a snow rebuild) begins the run at once
//   title                titlePick(mode)                 Story / Arcade pressed
//                        backstoryDone()                 the dispatch call was tapped through
//   settings             settingsChanged(values)         tips switched off mid-run drops the tutorial
//   vignette             openingDropped()                the taxi rolled off the garage's kerb
//   every tick           fareEvent(...) for each event `fares.update` returned, in order, then
//                        updateHud(openingDone:)         after the fare loop (main.js L10292)
//   every frame          frame()                         before the tick: the crash replay's cue
//   endings              wrecked(hasReplay:), busted()   from collisions / the patrol
//                        replayStarted(ok), replayEnded()
//   run-end card         runEndCard?.pointerDown() / .commitName(…), then take()
//   New Move card        newMoveClosed()                 from NewMove's onClose
//   play again           (the card's retry calls playAgain itself) → .wipeCut; at black call
//                        resetRun(toTitle:)
//   pause                quit()                          the pause screen's Quit
//
// The app must advance the shared `Timers` to the wall clock each frame before `frame()`.
//
// WHAT IT NEEDS FROM THE FARES BRANCH: `RunFares` below (FareSystem's state and three calls), the
// combo meter's best (`Hooks.comboBest`), and the globals `SHIFT_SECONDS`, `MAX_STRIKES`,
// `RATING_FLOOR`, `ratingFor`, `formatMult`, `quotaFor`, plus `Difficulty` and `Waves`.

/// The fare loop, as far as the flow reads and drives it (game/fares.js `state`, `setShift`,
/// `reset`, `crash`). FareSystem on the fares branch has all of these under `state`; adapt it there.
protocol RunFares: AnyObject {
    var money: Double { get }
    /// ...and what was spent at the garage out of it: what the run is judged on.
    var earned: Double { get }
    var delivered: Int { get }
    var elapsed: Double { get }
    var strikes: Int { get }
    /// Seconds left on the shift, nil for the endless run.
    var shiftLeft: Double? { get }
    var gameOver: Bool { get }
    var failTitle: String { get }
    var failReason: String? { get }
    /// Whether the day that just ended made its target (nil until it ends).
    var cleared: Bool? { get }
    func setShift(_ seconds: Double?, _ target: Double?)
    func reset()
    func crash(_ reason: String, _ title: String)
}

final class RunFlow {
    // main.js L3912–3996: how long each ending holds the card, ms of wall clock.
    static let CRASH_BANNER_DELAY = 2600.0
    static let WRECK_ZOOM = 26.0
    static let SLOW_MO_MIN = 0.18             // sim runs at this fraction of real time at impact
    static let SLOW_MO_DURATION = 2100.0      // ms wallclock to ramp back to 1.0
    static let BUST_BANNER_DELAY = 2000.0
    static let BUST_SLOW_MO_MIN = 0.42
    static let TIMEOUT_BANNER_DELAY = 3000.0
    static let SHIFT_BANNER_DELAY = 2600.0
    static let TIMEOUT_ZOOM = 30.0
    static let TIMEOUT_SLOW_MO_MIN = 0.4
    static let REPLAY_LEAD = 1550.0
    static let REPLAY_TAIL = 350.0            // main.js L4004: a skipped replay's beat before the card
    static let SHIFT_LOW = 30.0               // main.js L5717: the clock goes red
    static let SHIFT_TICK = 10.0              // and knocks each second
    static let RERUN_HOLD_MS = 260.0          // main.js L8727: how long the wipe sits black
    static let MUSIC_FADE_AT_HINT = 2.5       // game/sfx.js L327
    static let COMBO_FLAME_STEPS = 4          // main.js L5812
    static let MODE_KEY = "simtaxi.mode"      // main.js L1563

    /// main.js `planDay`: today's row of the week, and where it sits.
    struct Today {
        var index: Int
        var pinned: Bool          // `?day=`: never on the default path
        var day: Day
    }

    /// Which ending is playing, for the camera and the slow motion (main.js L3968–4026).
    struct Ending: Equatable {
        enum Kind: String { case wreck, bust, timeout, shift }
        var kind: Kind
        /// `endZoom`.
        var zoom: Double
        /// `slowMoUntil` (ms) and `slowMoMin`; a shift's end has no slow motion.
        var slowMoUntil: Double
        var slowMoMin: Double
        /// A timeout looks at `fares.state.failSpot` (or the taxi); the rest look at the taxi.
        var atFailSpot: Bool
    }

    /// Everything the mode HUD shows. The view binds to this; nothing here is a one-shot.
    struct Hud: Equatable {
        // showModeHud (L5627)
        var shiftClockHidden = true           // #shift-clock
        var dayGoalHidden = true              // #day-goal
        var dayName = ""                      // .day-name: "Fri"
        // showShiftClock (L5720)
        var shiftClock = ""                   // .shift-num: "2:30"
        var shiftLow = false                  // is-low: the last 30 s
        var shiftTicks = 0                    // is-tick retriggers: one a second in the last 10
        var shiftClockAria = ""
        // showDayGoal (L5666)
        var dayGoal = ""                      // .day-num: "$120 / $250"
        var dayGoalMade = false               // is-made
        var dayGoalAria = ""
        // showWaveHud (L5742)
        var wavesOn = false                   // body.waves-on
        var strikesHidden = true              // #strikes
        var shiftBarHidden = true             // #shift-bar
        var waveNum = ""                      // #wave-hud .wave-num (the text mirror; hidden behind the bar)
        var waveLeft = ""                     // #wave-hud .wave-left
        var waveAria = ""
        var waveTurns = 0                     // is-new retriggers
        // showStrikes / showRating (L5948, L5970)
        var strikes = 0                       // .strike marks with is-used
        var strikePops = 0                    // is-new retriggers on the newest mark
        var strikesAria = "No riders lost"
        var rating = "5.0"                    // #rating .rating-num (hidden by default)
        var ratingLast = false
        var ratingDrops = 0
        var ratingAria = ""
        // the run-end card (L6562) and the New Move cards over it (L9029)
        var gameOver = false                  // body.game-over
        var newMoveAfterRun = false           // body.new-move-after-run
    }

    /// One step of `resetRun` that belongs to another system. In main.js's order (L8757–8945).
    enum ResetStep: String {
        case pauseOff = "pause.setPaused"                 // only when Quit came from the pause screen
        case bannerClear                                  // #run-end hidden and emptied
        case bodyClasses                                  // game-over, new-move-after-run, replaying off
        case replayReset = "replay.reset"
        case tapeReset = "tape.reset"
        case irisReset = "iris.reset"                     // and irisSpot = nil
        case labelsClear                                  // the label queue and every .earning
        case boostRelease = "boost.release"
        case releaseBrake = "releaseBrake"
        case releaseGas = "releaseGas"
        case dropPedalGesture = "dropPedalGesture"
        case bootlegReset = "bootleg.reset"
        case overtakeReset = "overtake.reset"
        case robberyReset = "robbery.reset"
        case raceReset = "race.reset"
        case raceTalkHide = "raceTalk.hide"
        case lotRunsAbandon                               // lotRuns.forEach(abandon)
        case depotRunAbandon = "depotRun.abandon"
        case patrolsReset                                 // each p.reset(); p.state.cooldown += k * 12
        case clearPolice = "traffic.clearPolice"
        case getawayPinReset = "getawayPin.reset"
        case parcelsReset = "parcels.reset"
        case cargoChipOff = "cargoChip.setCarrying"       // (false)
        case graveWallRestore = "graveWall.restore"       // the wall, the stones, the rubble, the graffiti on it
        case wreckageClear = "wreckage.clear"             // shells removed and disposed, bar the taxi's
        case crushClear = "crushSlowMo.reset"             // crushShells, crushPops, crushSlowMo
        case fxBurnOut                                    // 4 × update(15) on blast, flames, sparks, dust, spray, impact, cashTrail, boxSpill
        case ejectionClear = "ejection.clear"
        case windshieldClear = "windshield.clear"
        case struckGlassClear = "struckGlass.clear"
        case carDamageReset = "carDamage.reset"
        case reviveWrecks = "traffic.reviveWrecks"
        case trimToStart = "traffic.trimToStart"
        case roadworkReset = "roadwork.reset"
        case weatherTurnReset = "weatherTurn.reset"
        case squallRestart = "squall.restart"
        case lightningReset = "lightning.reset"
        case snowReset = "snow.reset"                     // and squallOpened = 0, setSlip(0), setLampSnow(0), snowBand(false)
        case plowReset = "plow.reset"
        case taxiReset                                    // crashed, boost, boostEasing, braking, stalled false; hp = TAXI_HP; jolts 0; pendingTarget nil; route []
        case steerReset = "steer.reset"
        case taxiDamageReset = "taxiDamage.reset"
        case hitCueClear = "hitCue.clear"
        case taxiVacant = "traffic.setTaxiOccupied"       // (false, instant)
        case taxiHighlightOff = "traffic.setTaxiHighlight"   // (0)
        case taxiRebaseline                               // driftsPaid, spinKicksFelt, overtakesFelt
        case comboReset = "combo.reset"
        case boostReset = "boost.reset"
        case holdFareClocks = "holdFareClocks"
        case moneyZero                                    // the counter's roll cancelled, text "0"
        case runVarsZero                                  // every end-of-run / race / robbery / camera / tip variable (L8882–8924)
        case stageOpening = "stageOpening"
        case offAir = "sfx.offAir"                        // to the title: titleFramed = false, storyCam = nil too
        case titleReopen = "title.reopen"
        case newRun = "sfx.newRun"                        // ({dash})
        case cutToDoor = "opening.cutToDoor"

        /// The web call this step is, for the trace; nil for a step that is several lines of main.js.
        var webCall: String? { rawValue.contains(".") || ["releaseBrake", "releaseGas", "dropPedalGesture", "holdFareClocks", "stageOpening"].contains(rawValue) ? rawValue : nil }
    }

    enum Command {
        /// The day or the mode about to be played disagrees with the snow the app has built
        /// (`snowMismatch`, L5646). The web stores the pick and reloads into the run; the app has to
        /// rebuild what Snow Day decides at boot, then make a fresh RunFlow with `skipTitle: true`.
        case rebuildForSnow
        /// L8380 `startBackstory`: tell the dispatch call (Backstory.swift), set `radioCueDue`, and
        /// put the camera on the garage (`storyCam`). Call `backstoryDone()` when it finishes.
        case startBackstory
        /// L8448: the story's camera hands over to the opening (`storyCam = null`).
        case storyCamOff
        /// L8529 `beginRun`: `sfx.goOnAir({dash})`.
        case goOnAir
        /// L8534 `dropTutorial`: stop the tutorial for good, `holdFareClocks()`, `revealHud()`.
        case dropTutorial
        /// `showDayCard` (L5688, L1613): the day's name, or a compact shift card.
        case dayCard(word: String, sub: String?, compact: Bool)
        /// A timed shift has started and the game shows its own screen for it (`ownShiftStart`).
        case shiftStart
        case haptic(String)
        /// `popLabel('Last ride!')` (L10063).
        case popLabel(String)
        /// The run is over: stop the taxi (`crashed = true; v = 0`), `boost.release()`, and frame
        /// the ending. `vacate`: the seat is empty from this frame (`setTaxiOccupied(false)`).
        case end(Ending, vacate: Bool)
        /// L10065: the buzzer went with nobody aboard: clear the taxi's route and pending target.
        case clearRoute
        /// L9245: the crash replay is due. Answer with `replayStarted(_:)`.
        case startReplay
        /// `submitArcadeScore(cash)` went to Game Center (already sent through `gameCenter`).
        case submittedArcadeScore(Double)
        /// The card is up: `runEndCard` is live and `hud.gameOver` is set.
        case showRunEnd
        /// `sfx.fadeOutMusic(seconds)`: the card started waiting on the player.
        case fadeOutMusic(Double)
        /// L9054 `openNewMove`: a card opened. Release everything held: `boost.release();
        /// releaseBrake(); releaseGas(); dropPedalGesture(); bootleg.reset(); overtake.reset()`.
        case releaseControls
        /// L8743 `rerun`: cut to black for `holdMs`, and at black call `resetRun(toTitle:)`.
        case wipeCut(holdMs: Double, toTitle: Bool)
        /// One step of the reset that is another system's.
        case reset(ResetStep)
    }

    /// What the flow asks of the rest of the game. All optional but the first two.
    struct Hooks {
        /// Demo mode (`demo.on()`): off in the app.
        var demoOn: () -> Bool = { false }
        /// `tipsOn()` (L344) is `demo.on() || settings.get().tips`; the settings come in at init.
        /// The tutorial's step, nil once it has been dropped (L8999).
        var tutorialStep: () -> String? = { nil }
        /// `taxi.hp < TAXI_HP` (L9985): the break card names the garage.
        var taxiHurt: () -> Bool = { false }
        var taxiCrashed: () -> Bool = { false }
        /// `fitSavedParts()`: the parts on the taxi, for the mode this run is.
        var modeChosen: () -> Void = {}
        /// `combo.state.best`.
        var comboBest: () -> Double = { 1 }
        /// `isFareClockPinned()` and `pinnedCars !== null`: tuning tools, never on the default path.
        var unranked: () -> Bool = { false }
        /// The iris (game/iris.js), when the ending has somewhere to close on.
        var irisWanted: () -> Bool = { false }      // iris && (irisSpot || endSpot) && !reducedMotion()
        var irisDone: () -> Bool = { true }
        var irisActive: () -> Bool = { false }
        /// `iris.start(irisSpot ?? {...endSpot, y: 0.6})` and `iris.tick()` (L6495).
        var irisStart: () -> Void = {}
        var irisTick: () -> Void = {}
        /// main.js `offDutyLabel()`: what an off-duty event under way puts on the shift bar.
        var offDutyLabel: () -> String? = { nil }
        var offDutyClock: () -> Int? = { nil }
        var reducedMotion: () -> Bool = { false }
        /// `perfBot?.immortal()`: never in the app.
        var immortal: () -> Bool = { false }
    }

    // The mode (main.js L1580–1590).
    private(set) var runMode: String
    private(set) var today: Today?
    private(set) var shiftSeconds: Double?
    /// `scoreTable`: nil is the endless run's table (`simtaxi.scores.v1`).
    private(set) var scoreTable: String?
    /// Whether the app has built a Snow Day (`snowDay`, L600): decided at boot from the stored day.
    let snowDay: Bool

    // The flow.
    private(set) var titleHolding: Bool        // title?.holding()
    private(set) var telling = false           // the backstory is up between Play and the run
    private(set) var runBegun = false          // L8528
    private(set) var rerunning = false         // L8724
    private(set) var ending: Ending? = nil
    /// `crashBannerAt`: nil with nothing to wait for, infinity while the replay holds the card.
    private(set) var crashBannerAt: Double? = nil
    private(set) var replayAt: Double? = nil
    private(set) var runEndCard: RunEnd? = nil
    private(set) var hud = Hud()
    let shiftBar = ShiftBar()
    /// What `shiftBar.set` was last handed, for a view that draws from the numbers; nil while the
    /// bar is hidden.
    private(set) var shiftBarArgs: (shift: Int, done: Int, quota: Int, breakSecs: Int, clock: Int?, event: String?, eventClock: Int?)? = nil
    let waves: Waves
    let rideShare = RideShare()

    private var dayAnnounced = false           // L5687
    private var goalShown: Double? = nil       // L5665
    private var shiftShown: Double? = nil      // L5719
    private var waveHudShown = ""              // L5739
    private var waveOnBreak = false
    private var tutorialAlive = true           // `tutorial` not yet null
    private var afterNewMove: (() -> Void)? = nil    // L8974
    private var queue: [Command] = []

    private let store: Store?
    private let settings: GameSettings
    private let fares: RunFares
    private let timers: Timers
    private let gameCenter: GameCenterLink?
    private let moves: [MoveCard]
    private let newMove: NewMove?
    private let h: Hooks
    /// `ratingOn` (L1549): the strikes read as a rating, so the rings are hidden outside Arcade.
    private let ratingOn = true

    /// Boot (main.js L1562–1590, L5633, L8421, L8541). `store` is `weekStore`: the page's storage.
    /// `skipTitle` is the web's reload into the run (`simTaxi.skipTitle`, L8358): no menu, the run
    /// begins at once.
    init(store: Store?, settings: GameSettings, fares: RunFares, waves: Waves, timers: Timers,
         gameCenter: GameCenterLink? = nil, moves: [MoveCard] = [], newMove: NewMove? = nil,
         hooks: Hooks = Hooks(), snowDay: Bool? = nil, skipTitle: Bool = false) {
        self.store = store
        self.settings = settings
        self.fares = fares
        self.waves = waves
        self.timers = timers
        self.gameCenter = gameCenter
        self.moves = moves
        self.newMove = newMove
        h = hooks
        self.snowDay = snowDay ?? Days.snowDayAtBoot(store)
        runMode = Days.modeAtBoot(store)      // L1580
        titleHolding = !skipTitle
        today = planDay(runMode)
        shiftSeconds = planShift(today, runMode)
        Difficulty.setFloor(today?.day.floor ?? 0)
        scoreTable = shiftSeconds == nil ? nil : HighScores.SHIFT_TABLE
        // main.js hands the fare loop the shift at construction (L1629+); the same numbers.
        fares.setShift(shiftSeconds, today?.day.target)
        showModeHud()
        hud.strikesHidden = ratingOn           // L5987
        if skipTitle { beginRun() }            // L8541 `if (!title) beginRun()`
    }

    /// The commands queued since the last call.
    func take() -> [Command] {
        defer { queue.removeAll() }
        return queue
    }
    private func emit(_ c: Command) { queue.append(c) }

    // MARK: the mode and the day

    // main.js L1564. No day in Arcade or demo mode; `?day`/`?days`/`?shift` are not ported.
    private func planDay(_ mode: String) -> Today? {
        if mode == "arcade" || h.demoOn() { return nil }
        let index = Days.loadWeek(store).day
        return Today(index: index, pinned: false, day: Days.DAYS[index])
    }

    // main.js L1572.
    private func planShift(_ day: Today?, _ mode: String) -> Double? {
        if mode == "arcade" { return nil }
        return day?.day.seconds ?? SHIFT_SECONDS
    }

    /// `riderRace()` (L1598) and `wavesOn()` (L1613): Arcade's kerb race, in waves.
    func riderRace() -> Bool { runMode == "arcade" && !h.demoOn() }
    func wavesOn() -> Bool { riderRace() }
    /// What the fare loop's `waves` option answers (L1626).
    func wavesForFares() -> Waves? { wavesOn() ? waves : nil }
    /// `storyOnlyEvents()` (L1620): the bank and the racer stay out of Arcade.
    func storyOnlyEvents() -> Bool { runMode == "arcade" }
    /// `shareOn()` (L2873).
    func shareOn() -> Bool { riderRace() }
    /// `tipsOn()` (L344).
    func tipsOn() -> Bool { h.demoOn() || settings.get().tips }

    // main.js L5627.
    private func showModeHud() {
        hud.shiftClockHidden = shiftSeconds == nil
        hud.dayGoalHidden = today == nil
        if let today { hud.dayName = String(today.day.name.prefix(3)) }
    }

    // main.js L5646. `?snow` and the rain/storm pins are not ported, so the day alone decides.
    private func snowMismatch(_ mode: String) -> Bool {
        if h.demoOn() { return false }        // snowAllowed() is false in demo mode
        return (planDay(mode)?.day.snow ?? false) != snowDay
    }

    // main.js L5651.
    private func chooseMode(_ mode: String) {
        runMode = mode
        store?.setItem(RunFlow.MODE_KEY, mode)
        today = planDay(mode)
        shiftSeconds = planShift(today, mode)
        scoreTable = shiftSeconds == nil ? nil : HighScores.SHIFT_TABLE
        Difficulty.setFloor(today?.day.floor ?? 0)
        fares.setShift(shiftSeconds, today?.day.target)
        shiftShown = nil
        goalShown = nil
        h.modeChosen()
        showModeHud()
    }

    // main.js L5666.
    private func showDayGoal(_ money: Double) {
        guard let today, money != goalShown else { return }
        goalShown = money
        hud.dayGoal = "$\(JS.numberString(money)) / $\(JS.numberString(today.day.target))"
        hud.dayGoalMade = money >= today.day.target
        hud.dayGoalAria = "\(today.day.name): $\(JS.numberString(money)) of $\(JS.numberString(today.day.target))"
    }

    // main.js L5688.
    private func announceDay() {
        guard !dayAnnounced, let today else { return }
        dayAnnounced = true
        emit(.dayCard(word: today.day.name, sub: today.day.snow ? "Snow Day" : nil, compact: false))
    }

    /// main.js L5698: the run-end card's last prompt.
    func retryLabel() -> String {
        guard let today else { return "Play again" }
        let last = today.index >= Days.DAYS.count - 1
        if fares.cleared == true && !last && !today.pinned { return "Play \(Days.DAYS[today.index + 1].name)" }
        return "Replay \(today.day.name)"
    }

    /// main.js `bankedCash`: the cash banked by earlier days, where this run may spend it.
    func bankedCash() -> Double {
        guard let today, !today.pinned, runMode != "arcade" else { return 0 }
        return Days.loadWeek(store).bank
    }
    func spendBank(_ amount: Double) -> Double { bankedCash() > 0 ? Days.spendBank(store, amount) : 0 }

    // main.js L5705: a cleared day banks its cash and moves the week on; a fail leaves the save alone.
    private func closeDay() -> String? {
        guard let today else { return nil }
        if fares.cleared != true { return nil }
        if !today.pinned { Days.clearDay(store, today.index, fares.money) }
        let last = today.index >= Days.DAYS.count - 1
        return last ? "Week cleared! The robo-taxis are rolling out." : "\(Days.DAYS[today.index + 1].name) is next."
    }

    /// main.js L6413: total seconds as `m:ss`.
    static func formatRunTime(_ seconds: Double) -> String {
        let total = max(0, (seconds + 0.5).rounded(.down))
        let secs = Int(total.truncatingRemainder(dividingBy: 60))
        return "\(Int((total / 60).rounded(.down))):\(secs < 10 ? "0" : "")\(secs)"
    }

    // main.js L5720: whole seconds, rounded up so 0:00 is the buzzer and not the second before it.
    private func showShiftClock(_ left: Double?) {
        guard let left else { return }
        let whole = left.rounded(.up)
        if whole == shiftShown { return }
        shiftShown = whole
        let text = RunFlow.formatRunTime(whole)
        hud.shiftClock = text
        hud.shiftLow = whole <= RunFlow.SHIFT_LOW
        if whole <= RunFlow.SHIFT_TICK { hud.shiftTicks += 1 }
        hud.shiftClockAria = "Shift: \(text) left"
    }

    // main.js L5742: Arcade's counters, and the "Shift N" card the frame a break runs out.
    /// The second of a timed shift the hand was last told.
    private var clockFelt: Int?
    private func showWaveHud() {
        let on = wavesOn() && runBegun
        hud.wavesOn = on
        // Timed shifts have no strikes: nobody walks off, so the rings would only ever read empty.
        hud.strikesHidden = on ? waves.timed : ratingOn
        hud.shiftBarHidden = !on
        if !on { waveHudShown = ""; waveOnBreak = false; shiftBar.reset(); shiftBarArgs = nil; return }
        let wave = waves.state.wave, cleared = waves.state.cleared
        let breakLeft = waves.breakLeft(fares.elapsed)
        // The bar holds the shift just cleared full through the break, then starts the next one empty.
        let prev = max(1, wave - 1)
        // Timed: the bar's label carries the shift's clock, and shift 1 starting (`beginFirstShift`,
        // or a new player's untimed drop-off) says "Shift 1" the way the end of a break does.
        let clock = waves.timed ? waves.state.shiftLeft.map { Int($0.rounded(.up)) } : nil
        let unstarted = waves.timed && waves.state.shiftLeft == nil
        if unstarted { waveOnBreak = true }
        shiftBarArgs = breakLeft > 0 ? (wave, waves.quotaOf(prev), waves.quotaOf(prev), Int(breakLeft.rounded(.up)), nil, h.offDutyLabel(), h.offDutyClock())
            : (wave, cleared, waves.quota(), 0, clock, nil, nil)
        if let a = shiftBarArgs { shiftBar.set(shift: a.shift, done: a.done, quota: a.quota, breakSecs: a.breakSecs, clock: a.clock, event: a.event, eventClock: a.eventClock) }
        // The alarm clock's seconds, in the hand as well, while the shift is still short: the clock's own red.
        if clock != clockFelt {
            clockFelt = clock
            if let clock, clock >= 1, Double(clock) <= Double(RunFlow.SHIFT_TICK), breakLeft <= 0, cleared < waves.quota(), !fares.gameOver { emit(.haptic("tick")) }
        }
        if breakLeft > 0 {
            waveOnBreak = true
            let secs = Int(breakLeft.rounded(.up))
            let key = "break/\(secs)"
            if key == waveHudShown { return }
            waveHudShown = key
            hud.waveNum = "Shift \(wave) in \(secs)"
            hud.waveLeft = "Break"
            hud.waveAria = "Break: shift \(wave) in \(secs) seconds"
            return
        }
        if unstarted { return }
        if waveOnBreak {
            waveOnBreak = false
            if !fares.gameOver {
                let need = waves.quota()
                let sub = waves.timed ? "\(need) \(need == 1 ? "rider" : "riders") in \(RunFlow.formatRunTime(shiftClockFor(wave)))" : "\(need) riders"
                emit(ownShiftStart ? .shiftStart : .dayCard(word: "Shift \(wave)", sub: sub, compact: true))
                emit(.haptic("perfect"))
            }
        }
        let left = max(0, waves.quota() - cleared)
        let key = "\(wave)/\(left)"
        if key == waveHudShown { return }
        let turned = !waveHudShown.isEmpty && !waveHudShown.hasPrefix("\(wave)/")
        waveHudShown = key
        hud.waveNum = "Shift \(wave)"
        hud.waveLeft = "\(left) to go"
        hud.waveAria = "Shift \(wave), \(left) \(left == 1 ? "rider" : "riders") to go"
        if turned { hud.waveTurns += 1 }
    }

    // main.js L5948 and L5970: one ring per rider let go; the same count as a star rating.
    private func showStrikes(_ count: Int) {
        if ratingOn {
            let rating = ratingFor(count)
            let text = JS.toFixed(rating, 1)
            if hud.rating != text {
                hud.rating = text
                hud.ratingLast = rating - 1 <= RATING_FLOOR
                hud.ratingDrops += 1
                hud.ratingAria = "Rating \(text) stars"
            }
        }
        hud.strikes = count
        if count >= 1 && count <= MAX_STRIKES { hud.strikePops += 1 }
        let left = MAX_STRIKES - count
        hud.strikesAria = count == 0 ? "No riders lost" : "\(count) \(count == 1 ? "rider" : "riders") lost, \(left) to go"
    }

    // MARK: the title

    /// Story or Arcade pressed on the title (titlescreen.js L229, main.js L8430–8447).
    @discardableResult
    func titlePick(_ mode: String) -> [Command] {
        guard titleHolding, !telling else { return take() }
        // onChoose
        if snowMismatch(mode) {
            store?.setItem(RunFlow.MODE_KEY, mode)
            emit(.rebuildForSnow)
            return take()
        }
        chooseMode(mode)
        // play(): beforePlay
        if Backstory.wantsBackstory(Backstory.backstoryMode(always: settings.get().introAlways)) {
            telling = true
            emit(.startBackstory)
            return take()
        }
        go()
        return take()
    }

    /// The backstory's `done` (titlescreen.js `go`).
    @discardableResult
    func backstoryDone() -> [Command] {
        guard titleHolding else { return take() }
        let wasTelling = telling
        go()
        if wasTelling { emit(.storyCamOff) }
        return take()
    }

    // titlescreen.js L324 `go`, then main.js `onPlay` (L8448).
    private func go() {
        telling = false
        titleHolding = false
        beginRun()
    }

    /// `parked()` (L8519): the run is behind a screen that has to be answered first.
    func parked() -> Bool { titleHolding }
    /// `fareLoopHeld()` (L8580). The opening and the wipe are the integrator's to report.
    func fareLoopHeld(openingRunning: Bool, wipeCovering: Bool) -> Bool { parked() || openingRunning || wipeCovering }
    /// The pause screen's `canPause` (L8590).
    func canPause() -> Bool { !fares.gameOver && !titleHolding }

    // main.js L8529.
    private func beginRun() {
        runBegun = true
        emit(.goOnAir)
        if !tipsOn() { dropTutorial() }
    }

    // main.js L8534.
    private func dropTutorial() {
        guard tutorialAlive else { return }
        tutorialAlive = false
        emit(.dropTutorial)
    }

    /// `settings.onChange` (L8540): tips off mid-run silences a tutorial still talking.
    @discardableResult
    func settingsChanged(_ v: SettingsValues) -> [Command] {
        if runBegun && !v.tips && !h.demoOn() { dropTutorial() }
        return take()
    }

    /// The opening's `onDrop` (L11130): the taxi rolled off the garage's kerb.
    @discardableResult
    func openingDropped() -> [Command] {
        announceDay()
        return take()
    }

    // MARK: the run's events (main.js L9941–10124)

    enum FareEvent {
        /// `wave`: a wave cleared; `next` is the new wave's number.
        case wave(next: Int)
        /// `delivered`, with the run multipliers the fare paid at (`fare.runs[].mult`).
        case delivered(mults: [Double])
        /// `failed`: the run ended on a lost rider.
        case failed
        /// `missed`: a strike, and the run goes on.
        case missed
        /// `shift-buzzer`; `carrying` is whether a rider is aboard for the last ride.
        case shiftBuzzer(carrying: Bool)
        /// `shift-over`.
        case shiftOver
    }

    /// A finished shift has a screen of its own (Game/ShiftDone.swift), so no compact card.
    var ownShiftScreen = false
    /// The start of a shift has a screen of its own (Game/ShiftStart.swift): `.shiftStart` in place of the compact card.
    var ownShiftStart = false
    /// This ending goes to the front page with the city still behind it (UI/FrontPageView.swift): no iris.
    var paperLands: () -> Bool = { false }
    /// The next live frame says that a shift has started, whatever the bar last drew.
    func cueShift() { waveOnBreak = true }
    /// It has been said already (`Game.leaveForShift`).
    func dropShiftCue() { waveOnBreak = false }

    /// The card waits `ms` from now: a missed shift with a shot of its own (Game/NearMiss.swift).
    func holdBanner(_ ms: Double) { crashBannerAt = timers.now + ms }

    /// One event out of `fares.update`, in the order it returned them. Only the events the flow
    /// answers are here; what main.js does with the rest (sound, labels, the taxi's route) stays
    /// with whoever wires the fare loop (map section 4a).
    @discardableResult
    func fareEvent(_ event: FareEvent) -> [Command] {
        let now = timers.now
        switch event {
        case .wave(let next):                                   // L9979
            emit(.haptic("perfect"))
            if !ownShiftScreen { emit(.dayCard(word: "Shift \(next - 1) done!", sub: h.taxiHurt() ? "Off duty · repairs at the garage" : "Off duty", compact: true)) }
        case .delivered(let mults):                             // L9993
            if shareOn() && fares.delivered > 1 { rideShare.youDelivered(mults.reduce(1, *)) }
        case .failed:                                           // L10037
            showStrikes(fares.strikes)
            crashBannerAt = now + RunFlow.TIMEOUT_BANNER_DELAY
            let e = Ending(kind: .timeout, zoom: RunFlow.TIMEOUT_ZOOM, slowMoUntil: now + RunFlow.SLOW_MO_DURATION,
                           slowMoMin: RunFlow.TIMEOUT_SLOW_MO_MIN, atFailSpot: true)
            ending = e
            emit(.end(e, vacate: true))
        case .missed:                                           // L10094
            showStrikes(fares.strikes)
        case .shiftBuzzer(let carrying):                        // L10059
            emit(.haptic("perfect-lost"))
            if carrying { emit(.popLabel("Last ride!")) }
            else if !h.taxiCrashed() { emit(.clearRoute) }
        case .shiftOver:                                        // L10068
            crashBannerAt = now + RunFlow.SHIFT_BANNER_DELAY
            let e = Ending(kind: .shift, zoom: RunFlow.TIMEOUT_ZOOM, slowMoUntil: 0, slowMoMin: RunFlow.SLOW_MO_MIN, atFailSpot: false)
            ending = e
            // A missed quota can end the run with a rider aboard, so the roof sign goes back to vacant.
            emit(.end(e, vacate: true))
        }
        return take()
    }

    /// The taxi was wrecked (collisions' `onImpact`, main.js L4279–4399). The blast, the shells and
    /// the camera's spot are the caller's; this is the hold, the slow motion and the run's end.
    @discardableResult
    func wrecked(hasReplay: Bool = true) -> [Command] {
        let now = timers.now
        if hasReplay {
            replayAt = now + RunFlow.REPLAY_LEAD
            // Held until the replay hands back, which sets it.
            crashBannerAt = .infinity
        } else {
            crashBannerAt = now + RunFlow.CRASH_BANNER_DELAY
        }
        let e = Ending(kind: .wreck, zoom: RunFlow.WRECK_ZOOM, slowMoUntil: now + RunFlow.SLOW_MO_DURATION,
                       slowMoMin: RunFlow.SLOW_MO_MIN, atFailSpot: false)
        ending = e
        emit(.end(e, vacate: false))
        fares.crash("That's coming out of your paycheck.", "Wrecked!")
        return take()
    }

    /// The patrol car caught the taxi (`bustByPolice`, main.js L4416). False if the run was already over.
    @discardableResult
    func busted() -> [Command] {
        if fares.gameOver || h.taxiCrashed() || h.immortal() { return take() }
        let now = timers.now
        crashBannerAt = now + RunFlow.BUST_BANNER_DELAY
        let e = Ending(kind: .bust, zoom: RunFlow.WRECK_ZOOM, slowMoUntil: now + RunFlow.SLOW_MO_DURATION,
                       slowMoMin: RunFlow.BUST_SLOW_MO_MIN, atFailSpot: false)
        ending = e
        emit(.end(e, vacate: false))
        fares.crash("The fuzz caught you slippin'.", "Busted!")
        return take()
    }

    /// Once a frame, before the tick (main.js L9245): is the crash replay due?
    @discardableResult
    func frame() -> [Command] {
        if let at = replayAt, timers.now >= at {
            replayAt = nil
            emit(.startReplay)
        }
        return take()
    }

    /// `replay.start()`'s answer (L9255). A tape too short to reach back before the impact has
    /// nothing to replay, and the card comes up on the old hold instead.
    @discardableResult
    func replayStarted(_ ok: Bool) -> [Command] {
        if !ok { crashBannerAt = timers.now + RunFlow.CRASH_BANNER_DELAY - RunFlow.REPLAY_LEAD }
        return take()
    }

    /// The replay was tapped past (main.js `skipReplay`, L3087): the card a beat later.
    @discardableResult
    func replaySkipped() -> [Command] {
        crashBannerAt = timers.now + RunFlow.REPLAY_TAIL
        return take()
    }

    /// The replay's last cut ended (L9259): straight to the card, on this frame.
    @discardableResult
    func replayEnded() -> [Command] {
        crashBannerAt = timers.now
        updateHudNow(true)
        return take()
    }

    // MARK: the HUD tick and the run-end card

    // main.js L6431: whether this run is allowed onto the table.
    private func isRankedRun() -> Bool {
        !h.unranked() && Difficulty.getPinned() == nil && waves.start == 1
            && (shiftSeconds == nil || shiftSeconds == (today?.day.seconds ?? SHIFT_SECONDS))
    }

    // main.js L6446: offer the run to the table and build what the card needs to show it.
    private func collectScores() -> RunEndScores? {
        if !isRankedRun() { return nil }
        let result = HighScores.recordRun(cash: fares.earned, fares: Double(fares.delivered), seconds: fares.elapsed,
                                          shift: Difficulty.shiftFor(Double(fares.delivered)).name,
                                          store, scoreTable ?? HighScores.KEY)
        if result.entries.isEmpty { return nil }
        return RunEndScores(entries: result.entries, rank: result.rank, id: result.id,
                            name: HighScores.lastName(store), onName: result.setName)
    }

    // main.js L6472: Arcade alone goes to Game Center.
    private func submitArcadeRun() {
        if runMode != "arcade" || today != nil || shiftSeconds != nil { return }
        if !isRankedRun() || h.demoOn() { return }
        if gameCenter?.submitArcadeScore(fares.earned) == true { emit(.submittedArcadeScore(fares.earned)) }
    }

    /// The card's three rows (main.js L6521–6536).
    func runEndStats() -> [RunEndStat] {
        var stats = [
            RunEndStat(label: "Cash", value: fares.earned, format: { "$\(JS.numberString($0))" }),
            // Counts in tenths because the roll is integer, and floors at 1x.
            RunEndStat(label: "Max combo", value: (h.comboBest() * 10 + 0.5).rounded(.down), format: { formatMult(max(1, $0 / 10)) }, reveal: .type),
        ]
        if wavesOn() && fares.shiftLeft == nil {
            stats.append(RunEndStat(label: "Shift", value: Double(waves.state.best), format: { JS.numberString($0) }, reveal: .type))
        } else if fares.shiftLeft == nil {
            stats.append(RunEndStat(label: "Time", value: fares.elapsed, format: RunFlow.formatRunTime, reveal: .type))
        } else {
            stats.append(RunEndStat(label: "Rides", value: Double(fares.delivered), format: { JS.numberString($0) }, reveal: .type))
        }
        return stats
    }

    /// main.js L6478, called every tick after the fare loop (L10292).
    /// `openingDone`: there is no opening, or its phase is 'done'. A skipped or switched-off opening
    /// never drives over the kerb, so the day's card goes up on the first tick it has handed over.
    @discardableResult
    func updateHud(openingDone: Bool = false) -> [Command] {
        updateHudNow(openingDone)
        return take()
    }
    private func updateHudNow(_ openingDone: Bool) {
        showShiftClock(fares.shiftLeft)
        showWaveHud()
        showDayGoal(fares.earned)
        if !dayAnnounced && runBegun && !fares.gameOver && openingDone { announceDay() }
        if fares.gameOver && runEndCard == nil {
            // Every ending holds the card while its own closing beat plays. Wall clock.
            if let at = crashBannerAt, timers.now < at { return }
            // The iris closes on the ending first, and the card comes up on its black.
            if h.irisWanted() && !h.irisDone() && !h.reducedMotion() && !paperLands() {
                if !h.irisActive() { h.irisStart() } else { h.irisTick() }
                if !h.irisDone() { return }
            }
            let dayLine = closeDay()
            submitArcadeRun()
            let reason = dayLine != nil ? "\(fares.failReason ?? "null") \(dayLine!)" : fares.failReason
            runEndCard = RunEnd(
                timers: timers, title: fares.failTitle, reason: reason, stats: runEndStats(),
                // Recorded here rather than the moment the run ended, so the write happens on the
                // frame the screen is actually built.
                scores: collectScores(),
                onRetry: { [weak self] in self?.playAgainNow() },
                finale: { [weak self] _ in self?.showUnlockedMoves() ?? false },
                retryLabel: retryLabel(),
                onStatsShown: { [weak self] in self?.emit(.fadeOutMusic(RunFlow.MUSIC_FADE_AT_HINT)) },
                still: h.reducedMotion())
            hud.gameOver = true
            emit(.showRunEnd)
        }
    }

    // MARK: New Move cards after the run (main.js L8988–9058)

    /// The move a drop-off at `delivered` fares would teach, or nil: the first not yet seen, in order.
    func nextMove(_ delivered: Int) -> MoveCard? {
        guard let move = moves.first(where: { !$0.seen.get() }) else { return nil }
        return delivered >= move.def.after ? move : nil
    }

    // main.js L8998. `wantsTutorial` is true on the default path.
    private func newMoveWanted(_ move: MoveCard) -> Bool {
        newMove != nil && !move.seen.get() && tipsOn() && (h.tutorialStep() == nil || h.tutorialStep() == "done")
    }

    /// The cards are cut from the game (Tyler, 2026-12-28); `-newmove classic` puts them back after
    /// the run (main.js `movesAfterRun`). `-newmove <move>` is still the stills aid (ClipStillsAid).
    private static let movesAfterRun = UserDefaults.standard.string(forKey: "newmove") == "classic"

    // main.js L9016: the first move the run unlocked that has not been shown, then Play again.
    private func showUnlockedMoves() -> Bool {
        guard RunFlow.movesAfterRun, newMove != nil else { return false }
        var queue: [MoveCard]
        if h.demoOn() {
            queue = Progress.demoMode().rotate(moves.filter { newMoveWanted($0) }, "move").map { [$0] } ?? []
        } else {
            queue = Array(moves.filter { newMoveWanted($0) && fares.delivered >= $0.def.after }.prefix(1))
        }
        if queue.isEmpty { return false }
        hud.newMoveAfterRun = true
        func next() {
            if queue.isEmpty {
                afterNewMove = nil
                // Straight into the next run: the blackout stays up through the wipe.
                playAgainNow()
                return
            }
            let move = queue.removeFirst()
            afterNewMove = next
            if !openNewMove(move) { next() }
        }
        next()
        return true
    }

    // main.js L9052.
    private func openNewMove(_ move: MoveCard) -> Bool {
        guard newMove?.open(move) == true else { return false }
        move.seen.set()
        emit(.releaseControls)
        return true
    }

    /// The run-end card's finale, asked by the UI's own run-end view (which runs the card's beats):
    /// the commands for the first New Move card, or nil when there is none to show.
    func runEndFinale() -> [Command]? {
        showUnlockedMoves() ? take() : nil
    }

    /// NewMove's `onClose` (L8976).
    @discardableResult
    func newMoveClosed() -> [Command] {
        afterNewMove?()
        return take()
    }

    // MARK: play again (main.js L8717–8945)

    /// `playAgain` (L8717). The run-end card's last tap calls it; so does the last New Move card.
    @discardableResult
    func playAgain() -> [Command] {
        playAgainNow()
        return take()
    }
    // Called from inside the card's own callbacks too, where the commands must stay queued.
    private func playAgainNow() {
        if snowMismatch(runMode) { emit(.rebuildForSnow); return }
        rerun()
    }

    /// The pause screen's Quit (L8600).
    @discardableResult
    func quit() -> [Command] {
        rerun(toTitle: true)
        return take()
    }

    // main.js L8738.
    private func rerun(toTitle: Bool = false) {
        if rerunning { return }
        rerunning = true
        emit(.wipeCut(holdMs: RunFlow.RERUN_HOLD_MS, toTitle: toTitle))
    }

    /// `resetRun` (L8757), at the wipe's black. Returns every step in main.js's order: the ones
    /// that are other systems' as `.reset(step)`, with the flow's own done in between. `paused`:
    /// Quit came from the pause screen, which is still up.
    @discardableResult
    func resetRun(toTitle: Bool = false, paused: Bool = false) -> [Command] {
        if paused { emit(.reset(.pauseOff)) }
        // The card and anything still riding on the end of the run.
        runEndCard?.close()
        runEndCard = nil
        hud.gameOver = false
        hud.newMoveAfterRun = false
        for s: ResetStep in [.bannerClear, .bodyClasses, .replayReset, .tapeReset, .irisReset, .labelsClear,
                             // The input, so nothing held through the card carries into the new run.
                             .boostRelease, .releaseBrake, .releaseGas, .dropPedalGesture, .bootlegReset, .overtakeReset,
                             // The events.
                             .robberyReset, .raceReset, .raceTalkHide, .lotRunsAbandon, .depotRunAbandon, .patrolsReset,
                             .clearPolice, .getawayPinReset, .parcelsReset, .cargoChipOff, .graveWallRestore,
                             // The wrecks, and every particle burnt out.
                             .wreckageClear, .crushClear, .fxBurnOut, .ejectionClear, .windshieldClear, .struckGlassClear,
                             .carDamageReset, .reviveWrecks, .trimToStart, .roadworkReset,
                             // The weather turn runs only in Arcade, but the web resets it whenever it exists.
                             .weatherTurnReset, .squallRestart, .lightningReset, .snowReset, .plowReset,
                             // The taxi.
                             .taxiReset, .steerReset, .taxiDamageReset, .hitCueClear, .taxiVacant, .taxiHighlightOff, .taxiRebaseline] {
            emit(.reset(s))
        }
        // The run's own numbers.
        fares.reset()
        waves.reset()
        emit(.reset(.comboReset))
        emit(.reset(.boostReset))
        chooseMode(runMode)
        emit(.reset(.holdFareClocks))
        showStrikes(0)
        emit(.reset(.moneyZero))
        // The run's beats, back to where the boot left them.
        ending = nil
        crashBannerAt = nil
        replayAt = nil
        emit(.reset(.runVarsZero))
        emit(.reset(.holdFareClocks))
        rideShare.reset()
        dayAnnounced = false
        afterNewMove = nil
        // The tutorial runs once per page load.
        dropTutorial()
        emit(.reset(.stageOpening))
        if toTitle {
            runBegun = false
            telling = false
            titleHolding = true
            emit(.reset(.offAir))
            emit(.reset(.titleReopen))
        } else {
            emit(.reset(.newRun))
            emit(.reset(.cutToDoor))
        }
        updateHudNow(false)        // L8943 `updateHud(0)`; the opening has just been staged again
        rerunning = false
        return take()
    }
}
