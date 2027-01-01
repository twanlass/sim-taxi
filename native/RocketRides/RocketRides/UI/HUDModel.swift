// The one object the game fills and the UI draws (docs/native.md). Plain values only: the integrator
// writes them each frame from the ported game state, the SwiftUI layer under GameOverlay reads them.
// Each field names where its value comes from in the web (function / main.js line) so it can be
// wired side by side. Things the web does as a one-off call (a flying "$12", a label off the roof,
// the day card, the cut to black) are methods here, further down.
//
// Assigning a @Published property re-renders its views even when the value is unchanged, so a
// per-frame writer should go through `put(\.field, value)`, which only assigns on change.
import SwiftUI
import Combine

enum RunMode: String { case story, arcade }

/// Which pedal: `#boost` is the gas / Loco pill, `#brake` the brake (`#gas` is never shown on the
/// default path: `combinedGas()` is true).
enum Pedal: Int { case boost = 0, brake = 1 }

final class HUDModel: ObservableObject {
    // MARK: Screen

    /// The web has no state enum (map section 3); this is the conjunction the UI needs.
    /// `.inert`: nothing drawn, nothing touched: the overlay as it stands before the game drives it.
    /// `.splash`: `splashCovers()`, black with the load bar. `.title`: `title.holding()`.
    /// `.backstory`: the title's "story" view (the UI moves title → backstory itself, the way
    /// titlescreen.js `play()` does). `.playing`: from `onPlay` to the run's end, pause aside.
    /// `.paused`: `pause.state.paused`. `.runEnd`: `#run-end` up (`body.game-over`).
    /// `.newMove`: a New Move card over the run end (`body.new-move-after-run.new-move-open`).
    enum Screen: Equatable { case inert, splash, title, backstory, playing, paused, runEnd, newMove }
    @Published var screen: Screen = .inert

    /// `runMode` (main.js L1580), persisted under `simtaxi.mode`.
    @Published var runMode: RunMode = .story

    // MARK: Body classes

    /// `body.hud-ready` (`revealHud`, L5506): the top bar, the ⏸ and the controls have arrived.
    @Published var hudReady = false
    /// `body.pedals-ready` (`revealPedals`): the stick and pedals alone, during the tutorial.
    @Published var pedalsReady = false
    /// `body.hud-away` (`setHudAway`, L5509): `!pedalsLive() || radioCueLeaving > 0`.
    @Published var hudAway = false
    /// `body.replaying` (replay.js): the crash replay hides the HUD and controls.
    @Published var replaying = false
    /// `body.fuel-bottomless` (L9319): true on the default path, which hides the fuel gauge and, with
    /// it, the combo meter docked on its crown (`body.hud-dock`).
    @Published var fuelBottomless = true

    // MARK: Top bar

    /// `fares.state.money`. The counter on screen does not follow this by itself: it rolls when a
    /// `popEarning` lands (`rollMoneyTo`, L6144) or snaps on `resetMoney()`. The day goal reads it live.
    @Published var money = 0
    /// Story: `today.name`'s first three letters (`showModeHud`, L5627) and `today.target`. Nil in Arcade.
    @Published var dayName: String? = nil
    @Published var dayTarget = 0
    /// Story: `fares.state.shiftLeft` in seconds (`showShiftClock`, L5720). Nil in Arcade (`shiftSeconds === null`).
    @Published var shiftLeft: Double? = nil

    /// Arcade's shift bar (`showWaveHud`, L5742 → shiftbar.js `set`): `waves.state.wave`, drop-offs
    /// `cleared` of `quotaFor(wave)`, and the break's whole seconds left (0 outside a break).
    struct ShiftBarState: Equatable {
        var shift = 1
        var done = 0
        var quota = 3
        var breakSecs = 0
        /// A timed shift's whole seconds left, or nil.
        var clock: Int? = nil
        /// An off-duty event's label, in place of the break's countdown while it runs.
        var event: String? = nil
        /// That event's own clock beside it in the old bars, in whole seconds, or nil.
        var eventClock: Int? = nil
        /// An off-duty event on a clock of its own (`EventTimer`), in whole seconds (UI/ShiftPaperView.swift).
        var timer: String? = nil
        var timerSecs = 0
        var timerDone = 0
        var timerGoal = 0
        /// A letter, or "food" or "present".
        var timerMark = ""
        var timerSpent = false
        /// The shift meter (UI/ShiftMeterView.swift) draws it, and not the notched bar.
        var meter = ShiftMeter.on
    }
    /// `#strikes` (`showWaveHud`): off through timed shifts, where nobody walks off.
    @Published var strikesShown = false
    /// Nil unless `wavesOn() && runBegun` (`body.waves-on`).
    @Published var shiftBar: ShiftBarState? = nil
    /// The letter hunt's word, bottom center (UI/LetterWordView.swift).
    @Published var letterRow: LetterWordRow? = nil
    /// The robbery getaway's heat (heatmeter.js), in the shift bar's place from the alarm until the
    /// police are lost. Nil otherwise.
    struct HeatState: Equatable {
        /// 0...1, in the web's half percents.
        var fill = 1.0
        /// A cop can see the taxi, so it is not falling.
        var seen = true
        /// They are running from it (Game/Spook.swift).
        var scared = false
    }
    @Published var heat: HeatState? = nil
    /// The one-use item in hand (itemslot.js), over the gas.
    @Published var item = PartsWire.Item()
    /// How many taps it could not go off for, which is what the slot shakes on.
    @Published var itemRefused = 0
    /// `fares.state.strikes` (`showStrikes`, L5948). Drawn only with the shift bar (Arcade waves).
    @Published var strikes = 0
    static let MAX_STRIKES = 3
    /// `ratingFor(strikes)`; nil on the default path (`starsShown` false hides `#rating`).
    @Published var rating: Double? = nil

    // MARK: Combo meter and fuel gauge (both hidden while `fuelBottomless`)

    /// `combo.state.mult` and whether the meter shows (`updateComboTag`, L5872: `mult > 1 &&
    /// fares.job() && !gameOver`, or lingering 1.5 s after a delivery).
    @Published var comboMult = 1.0
    @Published var comboShown = false
    /// Bump to play `combo-broken` (`comboTag.lost`).
    @Published var comboBroken = 0
    /// `boostMeter.state` (`updateBoostButton`, L6702): `pct`, `fill`, `pulse`; `boost.isActive()`,
    /// `mode === 'empty'`, `charging`.
    @Published var fuelPct = 1.0
    @Published var fuelFill = 0.0
    @Published var fuelPulse = 0.0
    @Published var boostActive = false
    /// `gasBoost.fraction()` (game/gasboost.js), the arc over the pedal while it runs, in steps.
    @Published var gasBoost = 0.0
    @Published var boostEmpty = false
    @Published var boostCharging = false

    // MARK: Controls

    /// `#boost.is-down` (the game says the pill is down: held by a key or the bump resume) and
    /// `#brake.is-on`; the finger's own `is-held` is the UI's.
    @Published var boostDown = false
    @Published var brakeOn = false
    /// `body.coach-boost`: the tutorial's pulse round the Loco pill.
    @Published var coachBoost = false
    /// `#boost.is-pass-armed`.
    @Published var passArmed = false

    // MARK: Things pinned to the world (screen points, top-left origin, in points)

    /// taximarker.js: `project(taxi.x, 2.2, taxi.z)`, and `show` = no rider aboard (L10301). Hidden
    /// by the UI at the title, the run end and in the replay.
    /// It moves every frame the taxi does, so it is in `pinsLive`, which only the marker observes:
    /// published here it re-ran the body of every view on this model, every frame.
    var taxiMarker: CGPoint? {
        get { pinsLive.taxiMarker }
        set { pinsLive.taxiMarker = newValue }
    }
    @Published var taxiMarkerOn = false
    /// main.js `taxiScreenPos()` (`project(taxi.x, 1.4, taxi.z)`): where labels rise from. Not
    /// published: it moves every frame and is only read when a label pops, and publishing it re-ran
    /// every view observing this model, every frame the taxi moved.
    var taxiScreen = CGPoint(x: 437, y: 201)

    /// farepointers.js `update(aboard, waiting, colourOf)` (L10325). One per waiting rider (a pin with
    /// its pie), or one drop-off arrow while a rider is aboard. `screen` is the **unclamped**
    /// projection of the marker (`world.x, 0.1, world.z`); the UI hides the pointer while that is
    /// inside the edge margin and clamps it to the edge otherwise (`FarePointers.aim`).
    struct FarePointer: Equatable, Identifiable {
        var id: Int                 // the fare's slot index: stable while it waits
        var screen: CGPoint
        var dropoff: Bool
        var color: UInt32           // `colourOf(fare)` as 0xRRGGBB
        var slicesLeft = FarePointers.PIE_SLICES   // `marker.slicesLeft()`, pins only
        var knocks = 0              // `marker.knockCount()`: a change pulses the pointer
        var knockPeak = 1.0         // `1 + sliceKnockScale(slicesLeft)`
        /// The mark's ground point (`arrow.atX`, `atZ`): where a tap on the pointer rides the camera.
        var world = SIMD2<Double>(0, 0)
        /// A waiting rider shown by the edge pie (their own 3D crystal on the frame edge) rather
        /// than the flat pin; `edge` is where a tap lands on it (or the bank rider's arrow), nil
        /// while their disc is in frame.
        var edgePie = false
        var edge: FarePointers.EdgeArrow? = nil
    }
    /// In a live object of its own, for `taxiMarker`'s reason: each one's `screen` moves with the camera.
    var farePointers: [FarePointer] {
        get { pointersLive.pointers }
        set { pointersLive.pointers = newValue }
    }
    let pinsLive = PinsLive()
    let pointersLive = PointersLive()
    /// `.fare-pointer.is-held`: the pointer a finger is pressing (by `id`), dipped until it lifts or
    /// slides past TAP_SLOP. Published on the press and the release only.
    @Published var heldPointer: Int? = nil

    /// ridechip.js: who is aboard: the color their drop-off wears, how many, and the glyph they wore on the kerb. Nil with
    /// the seat empty.
    struct Ride: Equatable { var glyph: String; var color: UInt32; var count = 1
        /// The portrait's: when they got in, and out.
        var boarded = 0.0, leftAt: Double? = nil }
    @Published var ride: Ride? = nil
    /// Who is aboard this frame. The portrait's stay on for their outro, and a load beside them moves over after it.
    func seat(_ aboard: Ride?) {
        var next = aboard
        if RidePortrait.on {
            if next != nil { next!.boarded = portrait.since } else if !portrait.gone { next = ride; next?.leftAt = portrait.leftAt }
        }
        put(\.ride, next)
    }
    /// `#cargo-dock` as it stands: the load is beside the rider, or in their place with nobody aboard.
    func cargoDock(_ layout: HUDLayout) -> CGRect {
        if LoadDiscs.on { return loadRow(1, layout)[0] }
        guard let ride else { return layout.carrying(0) }
        return RidePortrait.on ? layout.carrying(0).offsetBy(dx: layout.riders(ride.count).width + 8, dy: 0) : layout.carrying(1)
    }
    private func loadRow(_ count: Int, _ layout: HUDLayout) -> [CGRect] {
        let x = layout.carrying(0).minX + (ride.map { layout.riders($0.count).width + LoadDiscs.GAP } ?? 0)
        return LoadDiscs.slots(count, from: x, midY: layout.stick.midY, until: layout.controls?.brake.minX ?? layout.size.width)
    }
    /// loaddiscs.js: what is in the back, one to drop off each, left to right. One getting out stays for its outro.
    @Published var loads: [LoadDiscs.Load] = []
    func loadSlots(_ layout: HUDLayout) -> [CGRect] { loadRow(loads.count, layout) }
    func tendLoads() {
        let now = CACurrentMediaTime()
        if loads.contains(where: { LoadDiscs.gone($0, now: now) }) { loads.removeAll { LoadDiscs.gone($0, now: now) } }
    }
    /// farepointers.js `row`: everybody and everything aboard, heads and all, for the drop-off's arrow to keep off.
    func aboardBox(_ layout: HUDLayout) -> CGRect? {
        var boxes = LoadDiscs.on ? loadSlots(layout) : cargoKind == nil ? [] : [cargoDock(layout)]
        if let ride { boxes.append(layout.riders(ride.count)) }
        guard let first = boxes.first else { return nil }
        let all = boxes.dropFirst().reduce(first) { $0.union($1) }
        return CGRect(x: all.minX, y: all.minY - RidePortrait.RISE, width: all.width, height: all.height + RidePortrait.RISE)
    }
    /// The portrait's own ear on the ride (UI/RidePortrait.swift).
    let portrait = RidePortraitLive()
    /// cargochip.js: a load aboard. The chip itself is a small 3D render on the web; here the slot
    /// shows a baked still of the load (`cargo-chip`, `cargo-chip-food`, `cargo-chip-donut`).
    /// `kind` is `cargo.setKind`'s argument.
    @Published var cargoKind: String? = nil
    /// `cargoChip.flyIn`'s slide, while it is the way the chip came up: the offset it starts from
    /// (points, toward where the lifted box faded) and a serial so a second arrival restarts it.
    /// Nil once the load is put down, and for a chip raised with nothing to fly from (the pop).
    /// Set on events only, never per frame.
    struct CargoFlight: Equatable { var id: Int; var ox: Double; var oy: Double }
    @Published var cargoFlight: CargoFlight? = nil
    /// cargochip.js's model (Game/CargoChip.swift): whether a load is up, and the flight's numbers.
    let cargoChip = CargoChip()
    /// The overlay's layout as it last laid out (GameOverlay), for what the game measures against
    /// the HUD: the cargo dock's resting box (main.js `towardCargoDock`, `flyIn`'s `home`).
    var layout: HUDLayout? = nil

    /// `sirenGlow.update` (L10345): the police lights' bloom on the screen, strengths 0..1.
    struct SirenGlow: Equatable {
        var center: CGPoint
        var radius: CGFloat
        var red: Double
        var blue: Double
    }
    @Published var sirenGlow: SirenGlow? = nil

    /// `robberyGlow.update` (L10348): `--rob-w`, and `--rob-a`/`--rob-a2`/`--rob-b`/`--rob-b2`, the
    /// two alternating sets' colour at the centre and at the 45% shoulder, as the web writes them:
    /// one rgba each, red and blue already mixed (robberyglow.js `mix`), channels 0..255.
    struct RobberyGlowWash: Equatable {
        var radius: CGFloat
        var a: SIMD4<Double>, a2: SIMD4<Double>, b: SIMD4<Double>, b2: SIMD4<Double>
    }
    @Published var robberyGlow: RobberyGlowWash? = nil

    /// tutorial.js: `#spotlight` (`--sx`, `--sy`, `--r0`, `--r1`, `body.spotlight-on`), and
    /// robberline.js's `#robber-spot`, the same gradient round the taxi.
    struct Spotlight: Equatable {
        var center: CGPoint
        var r0: CGFloat = 60
        var r1: CGFloat = 150
    }
    /// The pools follow what they light every frame, so they live in an object only SpotlightView
    /// observes (as the iris does).
    let spotLive = SpotLive()
    var spotlight: Spotlight? {
        get { spotLive.tutorial }
        set { if spotLive.tutorial != newValue { spotLive.tutorial = newValue } }
    }
    /// Where each bubble's tag points this frame: the talker moves on screen with the camera, and
    /// only the tags observe this (a new line, the rare change, still goes through `bubbles`).
    let anchorLive = AnchorLive()
    /// hitcue.js (`-hitcue`): the chip over the roof and the red edge, while one is up.
    let hitCueLive = HitCueLive()
    /// replay.js `cutFlash`: bumped on each of the crash replay's cuts; the white flash plays once.
    @Published var replayFlash = 0

    // MARK: Speech bubbles

    /// One per bubble root on the web. `coach` is the tutorial (`#coach`), `radio` the dispatch call
    /// (`#radio`), `radioCue` the "(turns up the radio)" cue, `depotCall` the repair tip, `orderTalk`
    /// the drive-through, `raceTalk` the racer, `robberTalk` the robber,
    /// `eventMark` the "!" over an off-duty event (`#event-mark`).
    enum SpeechChannel: String, CaseIterable { case coach, radio, radioCue, depotCall, orderTalk, raceTalk, robberTalk, eventMark }

    /// speech.js `show(title, line, at, media, { tag, replies })` / `showTag(at, { quest })`.
    struct SpeechBubble: Equatable {
        /// Change it to say a new line (the typewriter restarts).
        var id: Int
        var title: String
        var line: String
        /// The talker's projected screen point (`at()`), which the paper card stands on; under `-bubblepaper
        /// classic`, for the tag, and nil for no tag (`tag: false`).
        var anchor: CGPoint? = nil
        /// `typing: true` roots (the tutorial, the backstory) dismiss on tap; all docked bubbles type.
        var tapDismisses = false
        /// `showTag`: only the tag over the talker, no card; `quest` is the purple "!".
        var tagOnly = false
        var quest = false
        var replies: [String] = []
        /// The slot's floor: `dockFloor` for the radio cue (`storyDockFloor`), else the default.
        var storyFloor = false
        /// `pace(seconds)`: the seconds per character a voiced line types at (the order talk);
        /// nil types at the house pace.
        var perChar: Double? = nil
        /// The game finished the line early (a tap on the tutorial's bubble): show it whole.
        var typedOut = false
        /// speech.js `show`'s `perch`: the card stands on the talker (`anchor`, or the channel's
        /// `AnchorLive.beside` point when there is no room above), pointer and all, with no tag.
        var perched = false
    }
    @Published var bubbles: [SpeechChannel: SpeechBubble] = [:]

    // MARK: Flow screens

    /// loadbar.js: 0..1 (`warmStep`, `compileProgress`) and the caption; nil hides the bar.
    @Published var loadProgress: Double? = nil
    @Published var loadCaption = LoadBar.CITY_LINE

    /// titlescreen.js `copyrightLine()` and whether Game Center's Scores row shows (`gameCenterReady()`).
    @Published var copyright = "© 2026 48 Made, LLC. Build v1.0.0"
    @Published var scoresRow = false

    /// The title's and the pause menu's page (`data-view`). UI state, kept here so a test or the
    /// preview can open a page directly.
    enum MenuPage: Equatable { case menu, settings, credits }
    @Published var titlePage: MenuPage = .menu
    /// The title's words standing in the city (Game/TitleWords.swift), as shapes to press, or nil for the flat
    /// menu. The view writes the other three back for the letters: which is under a thumb, which a
    /// controller is on, and whether a mode is picked and the menu on its way out.
    @Published var titleWords: [TitleWordBox]?
    var titlePressed: String?
    var titlePicked: String?
    var titleTelling = false
    @Published var pausePage: MenuPage = .menu

    /// runend.js `showRunEnd(root, {...})` as main.js builds it (L6486–6562).
    struct RunEndStat: Equatable {
        enum Format: Equatable { case cash, mult, time, plain }
        var label: String
        /// The raw number: cash; `round(combo.state.best * 10)` for `.mult`; seconds for `.time`.
        var value: Int
        var format: Format
        /// `reveal: 'type'`: typed out a glyph at a time rather than counted up.
        var typed = false

        func text(_ n: Int) -> String {
            switch format {
            case .cash: return "$\(n)"
            case .mult: return ComboMeterDisplay.formatMult(max(1, Double(n) / 10))
            case .time: return formatRunTime(Double(n))
            case .plain: return "\(n)"
            }
        }
    }
    struct RunEnd: Equatable {
        var id = 0
        var title: String               // `s.failTitle`
        var reason: String              // `s.failReason` + `closeDay(s)`
        var stats: [RunEndStat]
        /// `collectScores()` (L6446): nil when the run is not ranked.
        var scoreRank: Int? = nil       // 1-based place if it made the table
        var scoreId: String? = nil
        var scoreEntries: [HighScores.Entry] = []
        var scoreName = ""              // `lastName()` to pre-fill
        var retryLabel = "Play again"   // `retryLabel(s)`
        /// The still under the reason: the frame the iris closed onto (`photo`, `photoStill`).
        var still: UIImage? = nil
        /// The run left highlights to play over it (UI/ReelView.swift).
        var reel = false
        /// A run of timed shifts ends on this instead of the card (UI/FrontPageView.swift).
        var paper: Paper? = nil

        static func == (a: RunEnd, b: RunEnd) -> Bool { a.id == b.id }
    }
    @Published var runEnd: RunEnd? = nil
    /// What the front page prints beside the table.
    struct Paper { var news: RunNews, shift: Int, riders: Int, cash: Int, fromBlack = false }
    var paperUp: Bool { screen == .runEnd && runEnd?.paper != nil }
    /// The city as the run stopped in it, which stands behind the page while the reel has the game's own
    /// picture, and the ending in ink for the photo. Each lands a frame or two after the page does.
    @Published var paperCity: UIImage? = nil
    @Published var paperPhoto: UIImage? = nil
    /// The highlight reel's cut on now: its caption, and a number of its own so each slides in. Nil on
    /// the closing still and with no reel playing.
    struct ReelCut: Equatable { var label: String, value: String, serial: Int }
    @Published var reelCut: ReelCut? = nil
    /// The reel is over the whole screen (`body.reel-open`).
    @Published var reelFull = false
    /// For the preview and tests: open the card already at "entry" or "board".
    var runEndOpensAt: String? = nil
    /// `scores.onName` (`Recorded.setName`): called with the initials, answers the updated table.
    var onScoreName: ((String) -> [HighScores.Entry])? = nil

    /// newmove.js `open(move)`: the card's words and its key row. The clip is 3D (a placeholder
    /// frame here); `keys` is `move.clipKeys(t)` evaluated by the game each frame.
    struct NewMoveKey: Equatable, Identifiable {
        var id: String                  // "boost", "brake", "kick", "blip", "brake1"…
        var pedal: Pedal
        var lit = false
        var down = false
        var hold: Double? = nil         // 0..1 round the key, the overtake's holds
    }
    struct NewMove: Equatable {
        var title = "New Move Unlocked"
        var line: String
        var keys: [NewMoveKey]
        var holds = false
        var hasClip = true
    }
    @Published var newMove: NewMove? = nil
    /// The keys as they press, every frame of the card: the overtake's rings fill continuously, so
    /// they live apart from `newMove` and only the key row observes them. Empty: use `newMove.keys`.
    let newMoveKeys = NewMoveKeysLive()
    /// The combo meter and word over the card's clip (UI/NewMoveCombo.swift), observed by that overlay alone.
    let newMoveCombo = NewMoveComboLive()

    /// iris.js: the closing iris. `center` is `project(spot)`, `ms` the iris's own clock
    /// (`iris.elapsed()`), `holdRadius` = `IRIS_HOLD_RADIUS * pxPerUnit()` in points.
    struct IrisState: Equatable {
        var center: CGPoint
        var ms: Double
        var holdRadius: CGFloat
    }
    /// The iris changes every frame it is up, so it lives in an object of its own that only
    /// IrisView observes: published here, it re-ran all the HUD's views on each of those frames.
    let irisLive = IrisLive()
    /// The end of a shift, black over everything (UI/ShiftDoneView.swift), live the same way.
    let shiftDoneLive = ShiftDoneLive()
    /// The start of one (UI/ShiftStartView.swift), and whether its big bar is standing in for the HUD's.
    let shiftStartLive = ShiftStartLive()
    /// The two torn strips that stand in for both (UI/ShiftStripsView.swift).
    let shiftStripsLive = ShiftStripsLive()
    /// They have the screen: the HUD is off it, though the controls keep feeling the thumbs.
    @Published var stripsUp = false
    /// Those are an off-duty event's, and the shift timer stays up over them (`body.event-strips`).
    @Published var eventStrips = false
    /// The shift timer's last seconds, with their fraction (UI/ShiftMeterView.swift).
    let shiftMeterLive = ShiftMeterLive()
    @Published var shiftBarAway = false
    /// The off-duty Shop button is up.
    @Published var shopUp = false
    /// "So close!": the feet a missed shift was short by (UI/NearMissView.swift).
    @Published var nearMissFeet: Int? = nil
    /// The iris is shut: the screen is black, so the city need not be drawn (App.swift skips the
    /// renderer). Not published; nothing on screen reads it.
    var irisShut: Bool {
        guard let i = iris, !paperUp else { return false }
        let far = Iris.far(cx: i.center.x, cy: i.center.y, width: lastLayoutSize.width, height: lastLayoutSize.height)
        return Iris.irisRadius(i.ms, far, i.holdRadius) <= 0.5
    }
    /// The overlay's size, as the iris measures `far` against it.
    var lastLayoutSize = CGSize(width: 874, height: 402)
    var iris: IrisState? {
        get { irisLive.state }
        set { if irisLive.state != newValue { irisLive.state = newValue } }
    }

    // MARK: One-off calls (the web's function calls, kept as calls)

    struct Earning: Identifiable {
        let id: Int
        var text: String
        var color: UInt32
        var start: CGPoint
        var began: Date
        /// Where it flies to when it is not the counter (`to()`, a race lost pays the racer).
        var to: CGPoint?
        var up: Bool
        /// A combo payout: the figure rolls from `base` to `total` before it flies.
        var tallyTo: Int? = nil
        var tallyFrom = 0
        /// What it pays, for the bills it comes apart into, and that wipe once it has begun.
        var amount = 0
        /// A group's head count: the price opens on the first one's share and punches up for each of the rest (main.js `countSeats`).
        var seats = 1
        var wipe: (began: Date, ms: Double)? = nil
    }
    @Published var earnings: [Earning] = []
    static let RISE_MS = 560.0, SEAT_BEAT_MS = 300.0
    /// What the first `n` of `seats` pay of `amount` (`seatShare`).
    static func seatShare(_ amount: Int, _ seats: Int, _ n: Int) -> Int { Int((Double(amount * n) / Double(seats)).rounded()) }
    /// The last group dropped off, whose riders the shift's count ticks over one at a time (`seatsOwed`).
    private var groupPaid: (wave: Int, seats: Int, began: Date)? = nil
    func payGroup(wave: Int, seats: Int) { groupPaid = seats > 1 ? (wave, seats, Date()) : nil }
    func seatsOwed(wave: Int, at now: Date = Date()) -> Int {
        guard let g = groupPaid, g.wave == wave else { return 0 }
        let beats = Int(floor((now.timeIntervalSince(g.began) * 1000 - HUDModel.RISE_MS) / HUDModel.SEAT_BEAT_MS)) + 1
        return max(0, g.seats - 1 - max(0, beats))
    }

    struct Label: Identifiable {
        let id: Int
        var text: String
        var cls: Set<String>
        var ms: Double
        var start: CGPoint
        var began: Date
        var clearedAt: Date? = nil
    }
    @Published var labels: [Label] = []
    struct QueuedLabel {
        var text: String
        var cls: Set<String>
        var ms: Double
        var at: CGPoint?
    }
    var labelQueue: [QueuedLabel] = []
    var labelPump: DispatchWorkItem? = nil

    /// The counter's roll: bumped by the earnings layer when a pop lands, read by the money view.
    struct MoneyRollState: Equatable {
        var id = 0
        var from = 0
        var to = 0
        var up = true
        var began = Date.distantPast
        var snap = true
        var ms = 0.0
    }
    /// The pile of notes by the counter (Game/CashStack.swift).
    let cash = CashPile()
    @Published var moneyRoll = MoneyRollState()
    var shownMoney: Int { moneyRoll.to }

    struct DayCard: Equatable, Identifiable {
        let id: Int
        var word: String
        var sub: String?
        var compact: Bool
    }
    @Published var dayCard: DayCard? = nil

    struct WipeCut: Identifiable {
        let id: Int
        var holdMs: Double
        var atBlack: () -> Void
    }
    @Published var wipe: WipeCut? = nil
    /// The deck of cards while the taxi is in the garage: it has the screen to itself.
    @Published var garage: GarageDeck? = nil
    /// The page about a part just bought that is up over it, by the part (UI/ShopPageView.swift).
    @Published var shopPage: String? = nil
    /// wipe.js `covering()`.
    @Published var wipeCovering = false

    private var serial = 0
    private func nextId() -> Int { serial += 1; return serial }
    /// An id for a bubble put up from outside (UI/StoryBridge.swift), so it can tell its own apart.
    func nextBubbleId() -> Int { nextId() }

    /// Assign only when the value changed.
    func put<T: Equatable>(_ path: ReferenceWritableKeyPath<HUDModel, T>, _ value: T) {
        if self[keyPath: path] != value { self[keyPath: path] = value }
    }

    /// main.js `popEarning(amount, to)` (L6193): "$12" pops mid-screen (centre, 42% down), holds
    /// 560 ms, flies to the counter in 380 ms, then the counter rolls to `money`. Negative is a charge.
    func popEarning(_ amount: Int, to: CGPoint? = nil, seats: Int = 1, size: CGSize) {
        earnings.append(Earning(id: nextId(), text: amount < 0 ? "−$\(-amount)" : "$\(HUDModel.seatShare(amount, seats, 1))",
                                color: amount < 0 ? UIPalette.charge : UIPalette.earn,
                                start: CGPoint(x: size.width / 2, y: size.height * 0.42), began: Date(), to: to, up: amount >= 0, amount: amount, seats: seats))
    }

    /// main.js `popComboPayout(fare)` (L6321): `$base` pops, rolls up to `fare.value` in the combo
    /// colour, then flies home. (The web also flies a copy of the combo meter into the figure; the
    /// meter is not on screen on the default path, so that part is not drawn.)
    func popComboPayout(base: Int, total: Int, seats: Int = 1, size: CGSize) {
        earnings.append(Earning(id: nextId(), text: "$\(HUDModel.seatShare(base, seats, 1))", color: UIPalette.earn,
                                start: CGPoint(x: size.width / 2, y: size.height * 0.42), began: Date(), to: nil, up: true,
                                tallyTo: total, tallyFrom: base, amount: total, seats: seats))
    }

    /// Called by the earnings layer when a pop reaches the counter (`rollMoneyTo(fares.state.money, up)`).
    func rollMoney(up: Bool, ms: Double = 0) {
        let from = currentShownMoney()
        if from == money { return }
        moneyRoll = MoneyRollState(id: nextId(), from: from, to: money, up: up, began: Date(), snap: false, ms: ms)
    }

    /// `resetRun` step 10: the counter straight to `money`, no roll.
    func resetMoney() {
        moneyRoll = MoneyRollState(id: nextId(), from: money, to: money, up: true, began: Date(), snap: true)
        cash.reset()
    }

    /// main.js `burstIntoBills`: a payout's number comes apart into banknotes that fly to the pile, wiped
    /// off left to right as they leave it, and the digits roll while they land. Nothing happens when
    /// there is no pile to fly to (Reduce Motion), and the number makes the trip itself.
    func burstIntoBills(_ id: Int) {
        guard let i = earnings.firstIndex(where: { $0.id == id }), earnings[i].wipe == nil, earnings[i].to == nil, earnings[i].amount > 0 else { return }
        let e = earnings[i]
        // The number's box: 27px digits in the game's tabular face.
        let width = CGFloat(String(e.amount).count + 1) * 17
        let ms = cash.burst(CGRect(x: e.start.x - width / 2, y: e.start.y - 13, width: width, height: 26), amount: e.amount, total: money) { [weak self] rest in
            self?.rollMoney(up: true, ms: rest)
        }
        if ms > 0 { earnings[i].wipe = (Date(), ms) }
    }

    func currentShownMoney(at now: Date = Date()) -> Int {
        let r = moneyRoll
        if r.snap { return r.to }
        let dur = MoneyRoll.duration(r.to - r.from, r.ms) / 1000
        return MoneyRoll.value(from: r.from, to: r.to, t: now.timeIntervalSince(r.began) / dur)
    }

    func removeEarning(_ id: Int) { earnings.removeAll { $0.id == id } }

    static let LABEL_RISE_MS = 1900.0
    static let LABEL_HOLD_MS = 1000.0
    static let LABEL_CLEAR_MS = 140.0

    /// main.js `popLabel(text, cls, ms, at)` (L6257): a word rising off the taxi. Labels take turns:
    /// one that arrives while another is up waits until that one has been readable for 1000 ms.
    /// `cls`: "run-combo" (purple), "is-count", "is-countdown", "is-stolen".
    func popLabel(_ text: String, cls: Set<String> = [], ms: Double = HUDModel.LABEL_RISE_MS, at: CGPoint? = nil) {
        labelQueue.append(QueuedLabel(text: text, cls: cls, ms: ms, at: at))
        pumpLabels()
    }

    private func pumpLabels() {
        guard !labelQueue.isEmpty else { return }
        let now = Date()
        if let up = labels.last(where: { $0.clearedAt == nil && now.timeIntervalSince($0.began) * 1000 < $0.ms }) {
            let wait = HUDModel.LABEL_HOLD_MS - now.timeIntervalSince(up.began) * 1000
            if wait > 0 {
                schedulePump(wait)
                return
            }
            if let i = labels.firstIndex(where: { $0.id == up.id }) { labels[i].clearedAt = now }
        }
        let next = labelQueue.removeFirst()
        labels.append(Label(id: nextId(), text: next.text, cls: next.cls, ms: next.ms, start: next.at ?? taxiScreen, began: now))
        if !labelQueue.isEmpty { schedulePump(HUDModel.LABEL_HOLD_MS) }
    }

    private func schedulePump(_ ms: Double) {
        labelPump?.cancel()
        let work = DispatchWorkItem { [weak self] in self?.pumpLabels() }
        labelPump = work
        DispatchQueue.main.asyncAfter(deadline: .now() + ms / 1000, execute: work)
    }

    func removeLabel(_ id: Int) { labels.removeAll { $0.id == id } }

    /// `resetRun` step 2: clear the label queue and every `.earning`.
    func clearPops() {
        labelPump?.cancel()
        labelQueue.removeAll()
        labels.removeAll()
        earnings.removeAll()
    }

    /// daycard.js `showDayCard(parent, name, done, sub, { compact })`: `announceDay()` (L5688) passes
    /// `today.name` and "Snow Day" or nothing; `shiftCard(word, sub)` (L1613) is the compact one.
    /// The UI closes it after 380 + 1500 ms or on a tap and calls `actions.dayCardClosed()`.
    func showDayCard(_ word: String, sub: String? = nil, compact: Bool = false) {
        dayCard = DayCard(id: nextId(), word: word, sub: sub, compact: compact)
    }

    /// wipe.js `cut(atBlack, holdMs)`: fade to black in 160 ms, call `atBlack`, hold until what is
    /// behind it has been drawn, fade back in 300. Answers false while a cut is already covering: until it starts to lift.
    @discardableResult
    func cut(holdMs: Double = Wipe.HOLD_MS, _ atBlack: @escaping () -> Void) -> Bool {
        if wipeCovering { return false }
        wipeCovering = true
        wipe = WipeCut(id: nextId(), holdMs: holdMs, atBlack: atBlack)
        return true
    }

    /// Say `line` on `channel`, or take the bubble down with nil.
    func say(_ channel: SpeechChannel, _ bubble: SpeechBubble?) {
        if var b = bubble {
            if b.id == 0 { b.id = nextId() }
            bubbles[channel] = b
        } else {
            bubbles[channel] = nil
        }
    }

    // MARK: Derived

    /// `body.game-over`.
    var gameOver: Bool { screen == .runEnd || screen == .newMove }
    /// `body.title-up`.
    var titleUp: Bool { screen == .title || screen == .backstory || screen == .splash }
    var paused: Bool { screen == .paused }
    /// Is the run's own layer (HUD, controls, world pins) drawn at all?
    var inRun: Bool { screen == .playing || screen == .paused }
}

/// The New Move card's key row, observed by that row alone.
final class NewMoveKeysLive: ObservableObject {
    @Published var keys: [HUDModel.NewMoveKey] = []
}

/// The two pools of light (`#spotlight`, `#robber-spot`), observed by SpotlightView alone.
final class SpotLive: ObservableObject {
    @Published var tutorial: HUDModel.Spotlight? = nil
    @Published var robber: HUDModel.Spotlight? = nil
}

/// The triangle over the taxi, observed by TaxiMarkerView alone.
final class PinsLive: ObservableObject {
    @Published var taxiMarker: CGPoint? = nil
}

/// The arrows on the frame's edge, observed by FarePointersView alone.
final class PointersLive: ObservableObject {
    @Published var pointers: [HUDModel.FarePointer] = []
}

/// Each bubble's tag, pinned to its talker, observed by the tags alone.
final class AnchorLive: ObservableObject {
    @Published var points: [HUDModel.SpeechChannel: CGPoint] = [:]
    /// A perched card's lower aim point, for when it stands beside its talker (`perch.beside`).
    @Published var beside: [HUDModel.SpeechChannel: CGPoint] = [:]
    func putBeside(_ channel: HUDModel.SpeechChannel, _ p: CGPoint?) {
        let old = beside[channel]
        if let p, let o = old, abs(p.x - o.x) + abs(p.y - o.y) < 0.25 { return }
        if p == nil && old == nil { return }
        beside[channel] = p
    }
    func put(_ channel: HUDModel.SpeechChannel, _ p: CGPoint?) {
        let old = points[channel]
        if let p, let o = old, abs(p.x - o.x) + abs(p.y - o.y) < 0.25 { return }
        if p == nil && old == nil { return }
        points[channel] = p
    }
}

/// hitcue.js's two cues, observed by HitCueView alone. `chip`: where the bar's bottom-centre sits
/// on screen, its scale and opacity, the white and the red widths (0...1), and whether it is low.
final class HitCueLive: ObservableObject {
    struct Chip: Equatable { var at: CGPoint; var scale: Double; var opacity: Double; var fill: Double; var lost: Double; var low: Bool }
    @Published var chip: Chip? = nil
    @Published var edge = 0.0
    /// The two tick lines (`lowAt`, `midAt`).
    var ticks: [Double] = []
}

/// HUDModel's iris, observed by IrisView alone (see `HUDModel.irisLive`).
final class IrisLive: ObservableObject {
    @Published var state: HUDModel.IrisState? = nil
}
