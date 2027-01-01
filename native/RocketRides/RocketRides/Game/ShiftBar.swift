import Foundation

// game/shiftbar.js: Arcade's wave bar ("Shift 3", a track with a notch per rider and a little taxi
// that hops along it). The web builds DOM; this is what that DOM is told, for a native view to
// draw: the label, the fill, the notches, and the two one-shot animations (`snapped`: the bar
// jumped with no transition, a new shift or a reset; `hops`: counts the taxi's hops).

final class ShiftBar {
    private(set) var label = ""
    private(set) var accessibilityLabel = ""
    private(set) var isBreak = false
    /// A timed shift short of its quota with the buzzer close: the label goes red and pulses.
    private(set) var isLate = false
    /// The fill's width and the taxi's place, 0...1.
    private(set) var fraction = 0.0
    /// Notch positions along the track, 0...1 (one between each pair of riders).
    private(set) var notches: [Double] = []
    /// The same two in percent, worked out the way the web's DOM is (`100 * i / quota`): what the
    /// modes trace diffs, since `100 * (i / quota)` is not the same double.
    private(set) var pct = 0.0
    private(set) var notchPcts: [Double] = []
    /// The last `set` moved the bar without a transition.
    private(set) var snapped = false
    /// Goes up by one each time the taxi should play its hop.
    private(set) var hops = 0
    /// Goes up by one each time `snapped` is set afresh (the modes trace counts these).
    private(set) var snaps = 0
    private var shownQuota = -1
    private var shownDone = -1

    /// `shift` 1-based, `done` drop-offs made of `quota`; `breakSecs` > 0 while the break counts
    /// down to `shift` (the bar then shows the shift just cleared, full).
    /// `clock` is a timed shift's whole seconds left, nil for none. `event` is an off-duty event's
    /// label, shown in place of the break's countdown while it runs.
    func set(shift: Int, done: Int, quota: Int, breakSecs: Int = 0, clock: Int? = nil, event: String? = nil, eventClock: Int? = nil) {
        (label, isLate) = ShiftBar.label(shift: shift, done: done, quota: quota, breakSecs: breakSecs, clock: clock, event: event, eventClock: eventClock)
        isBreak = breakSecs > 0
        accessibilityLabel = breakSecs > 0 ? event.map { ShiftBar.eventWords($0, eventClock) } ?? "Off duty: shift \(shift) in \(breakSecs) seconds" : "Shift \(shift): \(done) of \(quota) riders"
        if quota == shownQuota && done == shownDone { return }
        let fresh = quota != shownQuota || done < shownDone
        if quota != shownQuota {
            notches = quota > 1 ? (1..<quota).map { Double($0) / Double(quota) } : []
            notchPcts = quota > 1 ? (1..<quota).map { 100 * Double($0) / Double(quota) } : []
        }
        snapped = fresh
        fraction = Double(min(done, quota)) / Double(max(1, quota))
        pct = 100 * Double(min(done, quota)) / Double(max(1, quota))
        if !fresh { hops += 1 } else { snaps += 1 }
        shownQuota = quota
        shownDone = done
    }
    /// How long before a timed shift's buzzer a shift still short of its quota warns.
    static let LATE_SECS = 20
    /// An off-duty event's words with its clock after them, for the bars that are one label.
    static func eventWords(_ event: String, _ clock: Int?) -> String { clock.map { "\(event) · \($0 / 60):\($0 % 60 < 10 ? "0" : "")\($0 % 60)" } ?? event }
    /// The bar's words, and whether they are the warning. Riders past the quota show as "+N".
    static func label(shift: Int, done: Int, quota: Int, breakSecs: Int, clock: Int?, event: String? = nil, eventClock: Int? = nil) -> (String, Bool) {
        if breakSecs > 0 { return (event.map { eventWords($0, eventClock) } ?? "Off duty · \(breakSecs)", false) }
        guard let clock else { return ("Shift \(shift)", false) }
        let time = "\(clock / 60):\(clock % 60 < 10 ? "0" : "")\(clock % 60)"
        if clock <= LATE_SECS && done < quota { return ("\(time) · \(quota - done) more!", true) }
        return ("Shift \(shift) · \(time)\(done > quota ? " +\(done - quota)" : "")", false)
    }
    func reset() {
        shownQuota = -1
        shownDone = -1
        label = ""
        isLate = false
    }
}
