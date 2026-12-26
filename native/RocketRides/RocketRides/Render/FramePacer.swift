import Foundation

/// Gives every frame the refresh it goes up at, on the 2017 Apple TV's even 30 (docs/native.md, "Even
/// frames"). `present(afterMinimumDuration:)` was meant to do it and did not: in a storm the GPU took
/// 26 ms, the main thread was never blocked, and frames were still up for 1, 2 and 3 refreshes in turn.
/// The likely reason: main thread and GPU together ended close enough to a refresh to make it one time and
/// miss it the next, and the frame after a late one was not held. tools/pacetest gets the same mix that way.
///
/// So the time is ours to choose. A frame wants the refresh `LATENCY` after its link callback, which is
/// two after the last frame's. When the GPU is done with it, it is given that one, or the first it can
/// still make, and never one less than two after the frame before: a late frame costs one long hold and
/// the frames after it stay even, a refresh later than they were. Two refreshes behind, the next callback
/// draws nothing, which takes the wait back out of the player's hands (the sim then steps twice as far, so
/// the clock stays right). Times are host seconds; no Metal in here, so tools/pacetest runs it.
final class FramePacer {
    /// Refreshes from the link's callback to the screen: 50 ms, for 33 of GPU and the main thread's share.
    static let LATENCY = 3.0
    static let HOLD = 2.0
    struct Frame { let id: Int; let link: Double; let submit: Double; let every: Double; var done = 0.0; var slot = 0.0; var shown = 0.0 }

    private let lock = NSLock()
    private var nextId = 0
    private var last = (id: -1, slot: 0.0)
    /// How far ahead of a refresh a frame must be handed over to make it. Grows when one is missed.
    private(set) var edge = 0.002
    private var over = 0                // refreshes the last frame done was behind the one it wanted
    private var ignoreUntil = 0         // frames planned before the last skip still say they are behind
    private var second = (slips: 0, skips: 0, misses: 0)
    private var lags: [Double] = []
    /// Every frame, for `-pacelog 1`, printed when the run is over so that printing costs it nothing.
    let keep: Bool
    private var kept: [Int: Frame] = [:]
    init(keep: Bool = false) { self.keep = keep }

    /// Main thread, first thing in the link's callback: whether to draw nothing this time.
    func skip() -> Bool {
        lock.lock(); defer { lock.unlock() }
        guard over >= Int(Self.HOLD), last.id >= ignoreUntil else { return false }
        over = 0; ignoreUntil = nextId; second.skips += 1
        return true
    }

    /// Main thread, as the frame is submitted. `link` is the callback's refresh, `every` a refresh's length.
    func plan(link: Double, every: Double, now: Double) -> Frame {
        lock.lock(); defer { lock.unlock() }
        defer { nextId += 1 }
        return Frame(id: nextId, link: link, submit: now, every: every)
    }

    /// The GPU is done with it: when to present. Half a refresh before its own, so that neither clock's
    /// wobble can move it to a neighbour.
    func finish(_ frame: Frame, now: Double) -> (frame: Frame, at: Double) {
        lock.lock(); defer { lock.unlock() }
        var f = frame
        let r = f.every, want = f.link + Self.LATENCY * r
        // Whole refreshes from the one it wanted. After a pause the last frame is long gone and counts for nothing.
        let held = last.id < 0 ? 0 : ((last.slot + Self.HOLD * r - want) / r).rounded()
        let made = ((now + edge - want) / r).rounded(.up)
        let late = max(0, held, made)
        if made > max(0, held) { second.slips += 1 }
        f.done = now
        f.slot = want + late * r
        over = Int(late)
        last = (f.id, f.slot)
        if keep { kept[f.id] = f }
        return (f, f.slot - r / 2)
    }

    /// The system's word for when it went up, 0 if it never did.
    func shown(_ f: Frame, at t: Double) {
        lock.lock(); defer { lock.unlock() }
        if keep { var g = f; g.shown = t; kept[f.id] = g }
        guard t > 0 else { return }
        lags.append(t - f.link)
        // Later than it was given: hand the next ones over sooner, and count their two from here.
        let missed = f.slot > 0 ? ((t - f.slot) / f.every).rounded() : 0
        if missed > 0 {
            second.misses += 1
            edge = min(edge + 0.002, 0.008)
            if last.id == f.id { last.slot += missed * f.every }
        }
    }

    /// Once a second, for the log: `lag` is from the link's callback to the screen.
    func drainSecond() -> String? {
        lock.lock(); defer { lock.unlock() }
        guard !lags.isEmpty else { return nil }
        let s = lags.sorted()
        defer { lags = []; second = (0, 0, 0) }
        return String(format: "[pace] lag med %.1f max %.1f ms, slips %d skips %d misses %d edge %.0f ms",
                      s[s.count / 2] * 1000, s[s.count - 1] * 1000, second.slips, second.skips, second.misses, edge * 1000)
    }

    /// Milliseconds from each frame's own link callback: submitted, GPU done, given, shown.
    func rows() -> [String] {
        lock.lock(); defer { lock.unlock() }
        let all = kept.values.sorted { $0.id < $1.id }
        guard let t0 = all.first?.link else { return [] }
        return ["[pacelog] id link submit gpuend slot shown"] + all.map { f in
            func ms(_ t: Double) -> String { t == 0 ? "-" : String(format: "%.1f", (t - f.link) * 1000) }
            return String(format: "[pacelog] %d %.1f ", f.id, (f.link - t0) * 1000) + [f.submit, f.done, f.slot, f.shown].map(ms).joined(separator: " ")
        }
    }
}
