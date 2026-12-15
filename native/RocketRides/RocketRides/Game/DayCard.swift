import Foundation

// game/daycard.js: the day's name, big and centred, as a Story run starts. Arcade's "Shift 3 done!"
// and "Shift 4" use the same card, compact.
//
// A passing announcement over the live city: it comes up on its own and goes on its own, and the
// run carries on under it. A tap on it sends it off early. The web's DOM (`#day-card`,
// `.day-card-word`, `.day-card-sub`, `is-compact`, `is-out`) is the UI's; this is what it says and
// how long it stays.

final class DayCard {
    static let IN_MS = 380.0
    // Long enough to read one word, short enough that the first rider's clock has barely moved.
    static let HOLD_MS = 1500.0
    static let OUT_MS = 420.0

    enum Phase { case up, out, removed }

    let name: String
    /// A smaller line under the word: "Snow Day", "Break time", "7 riders".
    let sub: String?
    /// The small top-of-screen version (`is-compact`), used by Arcade's shift cards.
    let compact: Bool
    private(set) var phase = Phase.up
    let shownAt: Double

    private let timers: Timers
    private var timer: Int?
    private var closed = false
    private let done: (() -> Void)?

    /// `showDayCard(parent, name, done, sub, { compact })`. `done` is called once, as the card starts to leave.
    init(timers: Timers, name: String, done: (() -> Void)? = nil, sub: String? = nil, compact: Bool = false) {
        self.timers = timers
        self.name = name
        self.done = done
        self.sub = (sub?.isEmpty ?? true) ? nil : sub
        self.compact = compact
        shownAt = timers.now
        timer = timers.setTimeout({ [weak self] in self?.close() }, DayCard.IN_MS + DayCard.HOLD_MS)
    }

    /// A tap on the card (`pointerdown`), or the timer: `is-out` for OUT_MS, then gone.
    func close() {
        if closed { return }
        closed = true
        timers.clearTimeout(timer)
        phase = .out
        // Strong on purpose: the card finishes leaving even if its owner has let go of it.
        timers.setTimeout({ self.phase = .removed }, DayCard.OUT_MS)
        done?()
    }
}
