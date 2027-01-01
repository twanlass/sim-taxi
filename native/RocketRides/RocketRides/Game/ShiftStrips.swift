import Foundation

// game/shiftstrips.js: a shift's news, two strips torn out of The Daily Fare and slapped onto the frozen
// game. Yellow for the next shift, green for one made, red for one missed. The next shift waits for a tap;
// a made one goes by itself, or on a tap; a missed one stands until the front page (UI/FrontPageView.swift)
// comes in over it. The beats and the words are here, the drawing is UI/ShiftStripsView.swift.
// `-shiftstrips classic` (`?shiftstrips=classic`) is the two black screens, Game/ShiftDone.swift and ShiftStart.swift.
// What a shift brings for the first time is on its yellow pair where "Ready?" otherwise is (`Fresh`).

enum StripBeats {
    /// The sim's slide to a stop, over by the time the second strip lands.
    static let down = 350.0
    /// Strips off, and the sim back up under them.
    static let out = 450.0
    /// The controls fade back in this fast (`away` in UI/GameOverlay.swift), and take input again then.
    static let back = 150.0
    /// When a tap counts: later than the landing, or the thumb still driving at the buzzer takes them down unread.
    static let arm = 1300.0
    static let holdDone = 3400.0, holdFailed = 2400.0
}

private func clamp01(_ v: Double) -> Double { max(0, min(1, v)) }
/// The sim's time scale `ms` in, `leftAt` being when they were sent off.
func stripScale(_ ms: Double, _ leftAt: Double = .infinity) -> Double {
    ms < leftAt ? clamp01(1 - ms / StripBeats.down) : clamp01((ms - leftAt) / StripBeats.out)
}
/// How much of `n` a count shows: one at a time from `from` ms, a step each `step`, never more than `most` steps.
func stripCount(_ ms: Double, _ n: Int, from: Double, step: Double, most: Int = .max) -> Int {
    let steps = min(n, most)
    if steps <= 0 { return n }
    let k = max(0, min(steps, Int(((ms - from) / step).rounded(.down)) + 1))
    return Int((Double(n * k) / Double(steps)).rounded())
}

/// shiftstrips.js `FRESH`: what a shift can bring for the first time, in the order they are looked for.
/// `w x y` lay the paper cut-out on the wide strip (stage px), `tall` is its width upright.
enum Fresh: CaseIterable, Equatable {
    case cops, vips, robos, parcels
    /// Its name, its picture, how `w x y` lay it on the wide strip, its width upright, and its height over its width.
    private var look: (name: String, image: String, w: Double, x: Double, y: Double, tall: Double, aspect: Double) {
        switch self {
        case .cops: return ("Cops", "new-cops", 150, 0, -24, 104, 471.0 / 626)
        case .vips: return ("VIP riders", "new-vips", 178, -6, -15, 128, 346.0 / 627)
        case .robos: return ("Robo-taxis", "new-robos", 164, -4, -14, 120, 427.0 / 626)
        case .parcels: return ("Deliveries", "new-parcels", 164, -4, -20, 116, 468.0 / 626)
        }
    }
    var name: String { look.name }
    var image: String { look.image }
    var w: Double { look.w }
    var x: Double { look.x }
    var y: Double { look.y }
    var tall: Double { look.tall }
    var aspect: Double { look.aspect }
    /// How many of it shift `n` has out, by the game's own rules and switches.
    func count(_ n: Int) -> Int {
        switch self {
        case .cops: return patrolsFor(n)
        case .vips: return SpecialRiders.argOff || SpecialRiders.argForced != nil ? 0 : perShift(n)
        case .robos: return shiftRobos(n).count
        case .parcels: return ShiftPlan.planned(.parcels, n)
        }
    }
    /// `freshFor`: what shift `n` has that no shift before it had.
    static func of(_ n: Int) -> Fresh? {
        allCases.first { key in key.count(n) > 0 && !(1..<max(1, n)).contains { key.count($0) > 0 } }
    }
}

struct StripNews: Equatable {
    /// `event`: an off-duty event over, the pair small in the middle, red or (`good`) green, until a tap.
    enum Kind: Equatable { case next, done, failed, event }
    var kind: Kind
    var shift: Int
    /// A run's first shift is plain "SHIFT 1".
    var first = false
    var need: Int
    var got = 0
    var seconds = 0
    var earned = 0
    /// What a next shift brings for the first time, in place of "Ready?".
    var fresh: Fresh? = nil
    /// An event's own headline and line.
    var said = "", under = "", good = false

    static func event(_ said: String, _ under: String, good: Bool = false) -> StripNews {
        StripNews(kind: .event, shift: 0, need: 0, said: said, under: under, good: good)
    }
    var title: String {
        switch kind {
        case .next: return first ? "SHIFT \(shift)" : "NEXT: SHIFT \(shift)"
        case .done: return "SHIFT COMPLETE!"
        case .failed: return "SHIFT FAILED!"
        case .event: return said
        }
    }
    var edition: String { kind == .next ? "Morning edition" : kind == .done || good ? "Good news edition" : "Bad news edition" }
    private func riders(_ n: Int) -> String { "\(n) \(n == 1 ? "rider" : "riders")" }
    var line: String {
        switch kind {
        case .next: return fresh?.name ?? "Ready?"
        case .done: return "Shift \(shift)"
        case .failed: return "\(need - got <= 2 ? "Just " : "")\(riders(need - got)) short!"
        case .event: return under
        }
    }
    var clock: String { StripNews.mmss(seconds) }
    static func mmss(_ s: Int) -> String { "\(s / 60):\(s % 60 < 10 ? "0" : "")\(s % 60)" }
    var label: String {
        switch kind {
        case .next: return "\(first ? "" : "Next: ")Shift \(shift). \(fresh.map { "New this shift: \($0.name). " } ?? "")\(riders(need)) in \(clock). Tap to continue."
        case .done: return "Shift \(shift) complete. \(got) of \(riders(need)), $\(earned) earned."
        case .failed: return "Shift \(shift) failed. \(got) of \(riders(need))."
        case .event: return "\(said) \(under). Tap to continue."
        }
    }
}

final class ShiftStrips {
    struct Card: Equatable {
        var news: StripNews
        var ms = 0.0
        var leftAt = Double.infinity
        /// A number of its own, so a new pair slaps in even straight after another.
        var serial = 0
        var leaving: Bool { ms >= leftAt }
    }
    static let on = UserDefaults.standard.string(forKey: "shiftstrips") != "classic"

    private(set) var card: Card?
    private var serial = 0

    func show(_ news: StripNews) {
        serial += 1
        card = Card(news: news, serial: serial)
    }
    /// Wall time, handed over by the frame loop, so the beats hold under the pause.
    func step(_ ms: Double) {
        guard var c = card else { return }
        c.ms += ms
        if !c.leaving {
            let hold = c.news.kind == .next || c.news.kind == .event ? Double.infinity : c.news.kind == .done ? StripBeats.holdDone : StripBeats.holdFailed
            if c.ms >= hold { c.leftAt = c.ms }
        }
        card = c.ms >= c.leftAt + StripBeats.out ? nil : c
    }
    /// A tap plays them off to the right, once they have landed.
    func tap() {
        guard let c = card, !c.leaving, c.ms >= StripBeats.arm else { return }
        card?.leftAt = c.ms
    }
    func isUp(_ kind: StripNews.Kind) -> Bool { card?.news.kind == kind }
    /// The stick and the pedals are hidden by them, so the game takes nothing from either.
    var hidesControls: Bool { card.map { $0.ms < $0.leftAt + StripBeats.back } ?? false }
    /// The sim's time scale under them; 1 when they are not up, or for a miss, whose run is already over.
    func scale() -> Double { card.map { $0.news.kind == .failed ? 1 : stripScale($0.ms, $0.leftAt) } ?? 1 }
    func reset() { card = nil }
}

/// main.js `updateFailStrip` and the buzzer's half of it.
extension Game {
    /// The buzzer's own beat before the strip lands on it: the alarm has just burst.
    private static let FAIL_DELAY = 700.0
    /// The end of the run waits on the strip, which comes after the slow motion if there is one.
    func holdForStrip() {
        guard ShiftStrips.on, let flow else { return }
        failStripAt = timers.now + (nearMiss == nil ? Game.FAIL_DELAY : NearBeats.hold)
        flow.holdBanner(.infinity)
    }
    func stepStrips(_ ms: Double) {
        let was = shiftStrips.card
        shiftStrips.step(ms)
        // The paper is on its way in as they leave.
        if let was, was.news.kind == .failed, !was.leaving, shiftStrips.card?.leaving != false { flow?.holdBanner(250) }
        guard let at = failStripAt, timers.now >= at, let fares, let missed = fares.state.shiftMissed else { return }
        failStripAt = nil
        nearMiss?.leaving = true
        shiftStrips.show(StripNews(kind: .failed, shift: waves.state.wave, need: missed.need, got: missed.got,
                                   earned: Int(fares.state.money + fares.state.invested)))
        onSound?(.haptic("perfect-lost"))
    }
}
