import Foundation

// game/shiftbar.js: Arcade's wave bar ("Shift 3", a track with a notch per rider and a little taxi
// that hops along it). The web builds DOM; this is what that DOM is told, for a native view to
// draw: the label, the fill, the notches, and the two one-shot animations (`snapped`: the bar
// jumped with no transition, a new shift or a reset; `hops`: counts the taxi's hops).

final class ShiftBar {
    private(set) var label = ""
    private(set) var accessibilityLabel = ""
    private(set) var isBreak = false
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
    func set(shift: Int, done: Int, quota: Int, breakSecs: Int = 0) {
        label = breakSecs > 0 ? "Shift \(shift) in \(breakSecs)" : "Shift \(shift)"
        isBreak = breakSecs > 0
        accessibilityLabel = breakSecs > 0 ? "Break: shift \(shift) in \(breakSecs) seconds" : "Shift \(shift): \(done) of \(quota) riders"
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
    func reset() {
        shownQuota = -1
        shownDone = -1
        label = ""
    }
}
