import Foundation

// game/shiftbar.js: Arcade's shift counter, top centre. "Shift N" over a notched bar, with a mini
// taxi riding the fill; during the break the label counts down to the next shift instead.
// (Tyler, 2026-12-05: "show a progress bar with notches and a mini taxi car that moves along a
// track as you complete riders.")
//
// This is the model: every value the bar shows. The web builds the DOM under `#shift-bar`; the
// native HUD draws from `ShiftBar.shown`. Colours are the palette's (`shiftBarTrack`
// rgba(18, 19, 24, 0.55), `shiftBarFill` #F5C130, `shiftBarNotch` #121318, `shiftBarTaxi` #F5C130,
// `shiftBarInk` #121318), and the mini taxi is the 26 x 15 side view `miniTaxi()` draws.

final class ShiftBar {
    struct Shown: Equatable {
        /// `.shift-bar-label`: "Shift 3", or "Shift 4 in 17" on a break.
        var label = ""
        /// `#shift-bar.is-break`.
        var isBreak = false
        var ariaLabel = ""
        /// `.shift-bar-notch` positions, percent along the track: one between each pair of riders.
        var notches: [Double] = []
        /// `.shift-bar-fill` width and `.shift-bar-taxi` left, percent.
        var pct = 0.0
        /// The last change was a rider landing: the taxi hops (`is-hop`, retriggered). Counts hops,
        /// so a view can tell two in a row apart.
        var hops = 0
        /// The last change was a new shift or a restart: the fill snaps back with no transition.
        var snaps = 0
    }
    private(set) var shown = Shown()

    private var shownQuota = -1
    private var shownDone = -1
    private var shownLabel = ""

    private func layNotches(_ quota: Int) {
        shown.notches = quota > 1 ? (1..<quota).map { 100 * Double($0) / Double(quota) } : []
    }

    /// `shift` 1-based, `done` drop-offs made of `quota`; `breakSecs` > 0 while the break counts
    /// down to `shift` (the bar then shows the shift just cleared, full).
    func set(shift: Int, done: Int, quota: Int, breakSecs: Int = 0) {
        let text = breakSecs > 0 ? "Shift \(shift) in \(breakSecs)" : "Shift \(shift)"
        if text != shownLabel { shownLabel = text; shown.label = text }
        shown.isBreak = breakSecs > 0
        shown.ariaLabel = breakSecs > 0
            ? "Break: shift \(shift) in \(breakSecs) seconds"
            : "Shift \(shift): \(done) of \(quota) riders"
        if quota == shownQuota && done == shownDone { return }
        // A new shift, or a restart: snap back to the start rather than easing backwards.
        let fresh = quota != shownQuota || done < shownDone
        if quota != shownQuota { layNotches(quota) }
        shown.pct = 100 * Double(min(done, quota)) / Double(max(1, quota))
        if !fresh { shown.hops += 1 } else { shown.snaps += 1 }
        shownQuota = quota
        shownDone = done
    }

    func reset() { shownQuota = -1; shownDone = -1; shownLabel = "" }
}
