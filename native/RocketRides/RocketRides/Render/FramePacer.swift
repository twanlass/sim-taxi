import Foundation

/// Even frames on the 2017 Apple TV's 30, while its GPU can make 30 (docs/native.md, "Even frames").
///
/// Two ways to present. `present(afterMinimumDuration:)` is handed over with the frame's commands, so the GPU
/// never waits: the most frames a scene can give. But a frame that ends near a refresh makes it one time and
/// misses it the next, so a scene that does average 30 is up for 1, 2 and 3 refreshes in turn. `pacing` gives
/// each frame its refresh instead: `LATENCY` after its link callback or the first it can still make, never less
/// than two after the one before. That can only be told once the GPU is done, and a present handed over then
/// goes up more than a whole refresh later (`LEAD`), so it needs time to spare.
///
/// Without that time it is worse than nothing. On the TV, 2026-12-29, a storm took the GPU 37 ms a frame:
/// 26.3 fps the first way, 21.7 with every frame paced, held for 2, 3 and 4 refreshes. So nothing is paced
/// while the weather has the GPU full (`spare`); elsewhere only once a second's frames have averaged two
/// refreshes, and no longer when it loses `LOST` of them in a second, for longer each time it fails. Times are host seconds; no Metal in here, so tools/pacetest runs it.
final class FramePacer {
    /// Refreshes from the link's callback to the screen, at best.
    static let LATENCY = 3.0
    static let HOLD = 2.0
    /// How far ahead of its refresh a frame must be handed over once the GPU is done. On the TV none of 389
    /// handed over 8-16 ms ahead made it, 22 of 39 at 16-18 did, and all of 912 with more.
    static let LEAD = 0.018
    static let WINDOW = 30              // frames, a second of them
    static let LOST = 1.0               // refreshes over two a frame, in a window: pacing is not keeping up. At 2 and 3
                                        // tools/pacetest had it worse than nothing in scenes that nearly make 30
    static let KEEPS_UP = 1.0           // the same without pacing: it would
    struct Frame { let id: Int; let link: Double; let submit: Double; let every: Double; let paced: Bool; var done = 0.0; var slot = 0.0; var shown = 0.0 }

    private let lock = NSLock()
    private var nextId = 0
    private(set) var pacing = false
    private var spare = false
    private var last = (id: -1, slot: 0.0)
    private var over = 0                // refreshes the last frame done was behind the one it wanted
    private var ignoreUntil = 0         // frames planned before the last skip still say they are behind
    private var lastShown = 0.0
    private var holds: [Double] = []    // of the frames shown since the last change, the newest WINDOW
    private var countFrom = 0           // frames planned before the last change say nothing about it
    private var wait = 0.0, waitUntil = 0.0, pacedSince = 0.0
    private var second = (slips: 0, skips: 0, misses: 0)
    private var lags: [Double] = []
    /// Every frame, for `-pacelog 1`, printed when the run is over so that printing costs it nothing.
    let keep: Bool
    /// `-pace min`: never paces, and still keeps the times, for a before and after.
    let never: Bool
    private var kept: [Int: Frame] = [:]
    init(keep: Bool = false, never: Bool = false) { self.keep = keep; self.never = never }

    /// Main thread, first thing in the link's callback: whether to draw nothing this time. Three refreshes
    /// behind is the lag it has without pacing; past that a callback is worth less than the wait.
    func skip() -> Bool {
        lock.lock(); defer { lock.unlock() }
        guard pacing, over >= 3, last.id >= ignoreUntil else { return false }
        over = 0; ignoreUntil = nextId; second.skips += 1
        return true
    }

    /// Main thread, as the frame is submitted. `link` is the callback's refresh, `every` a refresh's length.
    /// `spare`: no rain, snow or wet ground, which leave the GPU no time to pace in.
    /// `paced` in the answer: present it at `finish`'s time. Otherwise with its commands, after the least hold.
    func plan(link: Double, every: Double, now: Double, spare: Bool) -> Frame {
        lock.lock(); defer { lock.unlock() }
        self.spare = spare
        if !spare && pacing { turn() }
        defer { nextId += 1 }
        return Frame(id: nextId, link: link, submit: now, every: every, paced: pacing)
    }

    /// The GPU is done with it: when to present, half a refresh before its own, so that neither clock's
    /// wobble can move it to a neighbour. A frame that is not paced only has its time noted.
    func finish(_ frame: Frame, now: Double) -> (frame: Frame, at: Double) {
        lock.lock(); defer { lock.unlock() }
        var f = frame
        f.done = now
        defer { if keep { kept[f.id] = f } }
        guard f.paced else { last.id = f.id; return (f, now) }
        let r = f.every, want = f.link + Self.LATENCY * r
        // Whole refreshes from the one it wanted. After a pause the last frame is long gone and counts for nothing.
        let held = last.slot == 0 ? 0 : ((last.slot + Self.HOLD * r - want) / r).rounded()
        let made = ((now + Self.LEAD - want) / r).rounded(.up)
        let late = max(0, held, made)
        if made > max(0, held) { second.slips += 1 }
        f.slot = want + late * r
        over = Int(late)
        last = (f.id, f.slot)
        return (f, f.slot - r / 2)
    }

    /// The system's word for when it went up, 0 if it never did.
    func shown(_ f: Frame, at t: Double) {
        lock.lock(); defer { lock.unlock() }
        if keep { var g = f; g.shown = t; kept[f.id] = g }
        guard t > 0 else { return }
        lags.append(t - f.link)
        if f.paced {
            // Later than it was given: count the next one's two from here.
            let missed = ((t - f.slot) / f.every).rounded()
            if missed > 0 { second.misses += 1; if last.id == f.id { last.slot += missed * f.every } }
        } else { last.slot = max(last.slot, t) }
        judge(f, t)
    }

    /// Whether to pace, from how long frames were really up. Not from the GPU's time: it lowers its clock
    /// until a light scene takes 33 ms too, so its time does not say what it could do.
    private func judge(_ f: Frame, _ t: Double) {
        defer { lastShown = t }
        guard !never, f.id >= countFrom, lastShown > 0 else { return }
        let hold = ((t - lastShown) / f.every).rounded()
        guard hold <= 6 else { holds = []; return }     // a pause, not a slow frame
        holds.append(hold - Self.HOLD)
        if holds.count > Self.WINDOW { holds.removeFirst() }
        let lost = holds.reduce(0, +)
        if pacing {
            if t - pacedSince > 30 { wait = 0 }         // it does keep up here: the next failure starts afresh
            guard lost >= Self.LOST else { return }
            wait = min(max(2 * wait, 10), 60)
            waitUntil = t + wait
        } else {
            guard spare, holds.count == Self.WINDOW, lost <= Self.KEEPS_UP, t >= waitUntil else { return }
            pacedSince = t
        }
        turn()
    }

    private func turn() {
        pacing.toggle()
        // The frames on their way were planned the other way, and the first two after them meet their queue.
        holds = []; countFrom = nextId + 2; over = 0
    }

    /// Once a second, for the log: `lag` is from the link's callback to the screen.
    func drainSecond() -> String? {
        lock.lock(); defer { lock.unlock() }
        guard !lags.isEmpty else { return nil }
        let s = lags.sorted()
        defer { lags = []; second = (0, 0, 0) }
        return String(format: "[pace] %@ lag med %.1f max %.1f ms, slips %d skips %d misses %d", pacing ? "paced" : "aside",
                      s[s.count / 2] * 1000, s[s.count - 1] * 1000, second.slips, second.skips, second.misses)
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
