import Foundation

// game/runend.js: the run-end card. The title and the reason, three stats that count up, then (on a
// ranked run) the initials prompt and the leaderboard, then what the run unlocked, then the tap
// that plays again.
//
// The DOM and its animations are the UI's. This is the card as a sequence: which screen is up, what
// each one says, when each beat lands, and what a tap does at each point. It runs on a `Timers`
// (the web's are `setTimeout`s), so the view only has to draw `RunEnd`'s state and hand it taps.
// Only the shipped card is ported: the foot hint, the counted stats and the tap to retry
// (`footHint`, `statCount`, `tapRetry`, `fit` all true; `photo` null).

/// One row of the tally.
struct RunEndStat {
    enum Reveal { case count, type }
    var label: String
    var value: Double
    var format: (Double) -> String
    /// Cash counts up digit by digit; the other two are typed out.
    var reveal = Reveal.count
}

/// The table's part of the card (main.js `collectScores`).
struct RunEndScores {
    var entries: [ScoreEntry]
    /// 1-based place of this run, nil when it did not place.
    var rank: Int?
    var id: String?
    /// The initials last entered, to pre-fill.
    var name: String
    var onName: (String) -> [ScoreEntry]
}

final class RunEnd {
    static let REVEAL_MS = 300.0          // the whole card fades in
    static let TITLE_AT = 110.0           // the title rises (from 18px, scale 0.92, 520 ms)
    static let REASON_AT = 250.0          // the reason rises (from 14px, scale 0.94, 520 ms)
    static let STATS_AT = 430.0           // the first stat starts
    static let LABEL_MS = 280.0           // a label scales down in from 1.55
    static let COUNT_LEAD = 100.0
    static let COUNT_MS = 340.0
    static let LAND_MS = 200.0
    static let ROW_GAP = 90.0
    static let RETRY_GAP = 240.0
    /// lead: label to number; fadeAt: when the number fades in; count: the roll; land: the pop; gap: to the next row.
    struct Pace { var lead: Double, fadeAt: Double, count: Double, land: Double, gap: Double }
    static let PACE_CLASSIC = Pace(lead: COUNT_LEAD, fadeAt: 60, count: COUNT_MS, land: LAND_MS, gap: ROW_GAP)
    static let PACE_COUNTED = Pace(lead: 220, fadeAt: 220, count: 460, land: LAND_MS - 20, gap: 70)
    static let HOLD_MS = 420.0            // the stats stand this long before the hint (and a tap) is live
    static let HINT_MS = 360.0            // the hint's fade
    static let SWAP_OUT_MS = 240.0        // one screen leaves (up 10px, ease-in)
    static let SWAP_IN_MS = 420.0         // the next arrives (from 12px, scale 0.96)
    static let SCORE_ROW_STRIDE = 65.0
    static let SCORE_ROW_MS = 360.0
    static let GLYPH_MS = 180.0           // one digit fades up 0.45em
    static let TYPE_STEP = 90.0           // ms between typed glyphs
    static let ORDINALS = ["1st", "2nd", "3rd", "4th", "5th"]
    static let ENTRY_HINT = "Enter your initials"
    static let BOARD_TITLE = "Leaderboard"
    static let CONTINUE = "Tap to continue"
    static let OK = "OK"

    enum Screen: Equatable { case stats, entry, board }
    /// What happened, and when (ms on the card's `Timers`): the trace's record, and the view's cues.
    struct Event: Equatable { var at: Double; var what: String }

    // What the card says.
    let title: String
    let reason: String
    let stats: [RunEndStat]
    let scores: RunEndScores?
    let retryLabel: String
    let still: Bool

    // What is on it now.
    private(set) var screen = Screen.stats
    /// The screen on its way in while the current one leaves (SWAP_OUT_MS), else nil.
    private(set) var arriving: Screen? = nil
    private(set) var statsStartedAt: Double? = nil
    private(set) var statsLandedNow = false
    /// The line at the foot: "Tap to continue", then the retry label. Fades in over HINT_MS after HOLD_MS.
    private(set) var hint: String? = nil
    private(set) var hintShownAt = 0.0
    /// The initials prompt: "New high score!" / "2nd best run", and the field's first value.
    private(set) var entryLead = ""
    private(set) var entryPrefill = ""
    /// The leaderboard's rows, and which one is this run (`is-you`).
    private(set) var boardEntries: [ScoreEntry] = []
    private(set) var boardYou: Int? = nil
    private(set) var boardShownAt = 0.0
    private(set) var closed = false
    private(set) var log: [Event] = []

    private let timers: Timers
    private let onRetry: () -> Void
    private let finale: ((@escaping () -> Void) -> Bool)?
    private let onStatsShown: (() -> Void)?
    private var skip: (() -> Void)? = nil
    private var timer: Int? = nil
    private var swapTimer: Int? = nil
    private var statsShown = false
    private let pace = RunEnd.PACE_COUNTED

    var rowMs: Double { pace.lead + pace.count + pace.land }
    var stride: Double { rowMs + pace.gap }
    /// Total time from the first label to the last number's pop.
    var statsDuration: Double { Double(max(0, stats.count - 1)) * stride + rowMs }
    static func boardDuration(_ rows: Int) -> Double { Double(max(0, rows - 1)) * SCORE_ROW_STRIDE + SCORE_ROW_MS }

    /// `showRunEnd`. `finale(done)` answers true if it took the screen (the New Move cards) and
    /// will call `done` itself; `still` is reduced motion.
    init(timers: Timers, title: String, reason: String?, stats: [RunEndStat], scores: RunEndScores? = nil,
         onRetry: @escaping () -> Void, finale: ((@escaping () -> Void) -> Bool)? = nil,
         retryLabel: String = "Play again", onStatsShown: (() -> Void)? = nil, still: Bool = false) {
        self.timers = timers
        self.title = title
        self.reason = reason ?? ""
        self.stats = stats
        self.scores = scores
        self.onRetry = onRetry
        self.finale = finale
        self.retryLabel = retryLabel
        self.onStatsShown = onStatsShown
        self.still = still
        if still { startStats() } else { timer = timers.setTimeout({ [weak self] in self?.startStats() }, RunEnd.STATS_AT) }
    }

    private func mark(_ what: String) { log.append(Event(at: timers.now, what: what)) }

    // The music fades as the screen starts to wait on the player.
    private func statsLanded() {
        if statsShown { return }
        statsShown = true
        mark("statsShown")
        onStatsShown?()
    }

    /// A press anywhere on the card: finish the beat in progress, or answer the prompt.
    func pointerDown() { if !closed { skip?() } }

    // One beat of the sequence. It ends when its time is up or the player taps, whichever is first.
    private func beat(_ ms: Double, landed: @escaping () -> Void, _ next: @escaping () -> Void) {
        var done = false
        let finish = { [weak self] in
            guard let self, !done else { return }
            done = true
            self.skip = nil
            self.timers.clearTimeout(self.timer)
            landed()
            next()
        }
        if still { finish(); return }
        skip = finish
        timer = timers.setTimeout(finish, ms)
    }

    // One screen out, the next in. Not skippable.
    private func swapBody(_ next: Screen, _ then: @escaping () -> Void) {
        if still { screen = next; then(); return }
        skip = nil
        arriving = next
        swapTimer = timers.setTimeout({ [weak self] in
            guard let self else { return }
            self.arriving = nil
            self.screen = next
            then()
        }, RunEnd.SWAP_OUT_MS)
    }

    private func playFinale() {
        mark("finale")
        if !(finale?({ [weak self] in self?.playRetry() }) ?? false) { playRetry() }
    }

    // The last prompt: no button, a hint and a tap anywhere.
    private func playRetry() {
        hint = retryLabel
        hintShownAt = timers.now
        mark("hint \(retryLabel)")
        let go = { [weak self] in
            guard let self else { return }
            self.skip = nil
            self.mark("retry")
            self.onRetry()
        }
        if still { skip = go; statsLanded(); return }
        timer = timers.setTimeout({ [weak self] in
            self?.skip = go
            self?.statsLanded()
        }, RunEnd.HOLD_MS)
    }

    private func playBoard(_ entries: [ScoreEntry]) {
        boardEntries = entries
        boardYou = scores?.id.flatMap { id in entries.firstIndex { $0.id == id } }
        swapBody(.board) { [weak self] in
            guard let self else { return }
            self.boardShownAt = self.timers.now
            self.mark("board \(entries.count) \(self.boardYou.map(String.init) ?? "-")")
            self.beat(RunEnd.boardDuration(entries.count) + RunEnd.RETRY_GAP, landed: {}, { self.playFinale() })
        }
    }

    private var committed = false
    private func playEntry() {
        guard let scores, let rank = scores.rank else { return }
        committed = false
        entryLead = rank == 1 ? "New high score!" : "\(rank <= RunEnd.ORDINALS.count ? RunEnd.ORDINALS[rank - 1] : "\(rank)th") best run"
        entryPrefill = HighScores.normaliseName(scores.name)
        swapBody(.entry) { [weak self] in self?.mark("entry \(rank) \(self?.entryLead ?? "")") }
    }

    /// OK on the initials prompt (or Return): name the run and go to the board.
    func commitName(_ name: String) {
        guard !closed, let scores, scores.rank != nil, screen == .entry || arriving == .entry, !committed else { return }
        committed = true
        mark("name \(name)")
        playBoard(scores.onName(name))
    }

    // The stats have landed. Hold on them until the player says go.
    private func awaitReview() {
        statsLandedNow = true
        if still { statsLanded() }
        if still || scores == nil { afterStats(); return }
        hint = RunEnd.CONTINUE
        hintShownAt = timers.now
        mark("hint \(RunEnd.CONTINUE)")
        let leave = { [weak self] in
            guard let self else { return }
            self.skip = nil
            self.hint = nil
            self.afterStats()
        }
        timer = timers.setTimeout({ [weak self] in
            self?.skip = leave
            self?.statsLanded()
        }, RunEnd.HOLD_MS)
    }

    private func afterStats() {
        guard let scores else { playFinale(); return }
        if scores.rank != nil { playEntry(); return }
        playBoard(scores.entries)
    }

    private func startStats() {
        statsStartedAt = timers.now
        mark("stats")
        beat(statsDuration, landed: {}, { [weak self] in self?.awaitReview() })
    }

    /// What stat `index` shows at `now`: its text, and how many of its glyphs are visible (a typed
    /// stat appears a glyph at a time). `firstFrame` is the first drawn frame after the stats
    /// started, which is when the web's count takes its zero from.
    func statDisplay(_ index: Int, now: Double, firstFrame: Double? = nil) -> (text: String, visible: Int) {
        let stat = stats[index]
        let full = stat.format(stat.value)
        guard let started = statsStartedAt else { return (stat.format(0), stat.format(0).count) }     // its row is not up yet
        if statsLandedNow { return (full, full.count) }
        let t0 = (firstFrame ?? started) + Double(index) * stride + pace.lead
        if stat.reveal == .type {
            if now < t0 { return (full, 0) }
            return (full, min(full.count, Int(((now - t0) / RunEnd.TYPE_STEP).rounded(.down)) + 1))
        }
        let t = min(1, max(0, (now - t0) / pace.count))
        let eased = 1 - pow(1 - t, 3)
        let text = stat.format(((stat.value * eased) + 0.5).rounded(.down))
        return (text, text.count)
    }

    /// When stat `index`'s label starts scaling in, and when its number starts, ms after the stats start.
    func statTiming(_ index: Int) -> (labelAt: Double, fadeAt: Double, countAt: Double, countMs: Double, landMs: Double) {
        let at = Double(index) * stride
        return (at, at + pace.fadeAt, at + pace.lead, pace.count, pace.land)
    }

    /// Take the card down (a rerun).
    func close() {
        if closed { return }
        closed = true
        skip = nil
        timers.clearTimeout(timer)
        timers.clearTimeout(swapTimer)
        hint = nil
    }
}
