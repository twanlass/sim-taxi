// The timings and curves of src/game/runend.js: when each part of the run-end card arrives and how
// a number counts up. Foundation only; RunEndView plays them.
import Foundation

enum RunEndPace {
    static let REVEAL_MS = 300.0
    static let TITLE_AT = 110.0
    static let REASON_AT = 250.0
    static let STATS_AT = 430.0
    static let LABEL_MS = 280.0
    static let RETRY_GAP = 240.0
    /// `PACE_COUNTED`, the default (`statCount: true`): per row, the lead before the number starts,
    /// when it fades in, how long it counts, the landing pop and the gap to the next row.
    static let lead = 220.0
    static let fadeAt = 220.0
    static let count = 460.0
    static let land = 180.0
    static let gap = 70.0
    static let rowMs = lead + count + land
    static let stride = rowMs + gap
    static let HOLD_MS = 420.0
    static let HINT_MS = 360.0
    static let SWAP_OUT_MS = 240.0
    static let SWAP_IN_MS = 420.0
    static let SCORE_ROW_STRIDE = 65.0
    static let SCORE_ROW_MS = 360.0
    static let GLYPH_MS = 180.0
    static let TYPE_STEP = 90.0
    static let ORDINALS = ["1st", "2nd", "3rd", "4th", "5th"]

    /// Total time from the first label to the last number's pop.
    static func statsDuration(_ rows: Int) -> Double { Double(max(0, rows - 1)) * stride + rowMs }
    static func boardDuration(_ rows: Int) -> Double { Double(max(0, rows - 1)) * SCORE_ROW_STRIDE + SCORE_ROW_MS }

    /// `countDigits`: the value shown `ms` after the row's count began (ease-out cubic).
    static func countValue(_ value: Int, _ ms: Double) -> Int {
        let t = min(1, max(0, ms / count))
        let eased = 1 - (1 - t) * (1 - t) * (1 - t)
        return Int((Double(value) * eased + 0.5).rounded(.down))
    }
    /// `typeOut`: how many glyphs are up `ms` after the row's type began.
    static func typedGlyphs(_ total: Int, _ ms: Double) -> Int {
        if ms < 0 { return 0 }
        return min(total, Int(ms / TYPE_STEP) + 1)
    }
    /// The landing pop: scale 1 → 1.14 at 40% → 1 over `land` ms, on the rise curve.
    static func landScale(_ ms: Double) -> Double {
        if ms <= 0 || ms >= land { return 1 }
        let p = ms / land
        return p < 0.4 ? 1 + 0.14 * (p / 0.4) : 1.14 - 0.14 * ((p - 0.4) / 0.6)
    }
    /// The entry screen's lead line.
    static func entryLead(rank: Int) -> String {
        rank == 1 ? "New high score!" : "\(rank >= 1 && rank <= ORDINALS.count ? ORDINALS[rank - 1] : "\(rank)th") best run"
    }
}

/// main.js `rollMoneyTo` (L6144): the cash counter's roll.
enum MoneyRoll {
    /// `ms`: a payout's bills pass their own, so the digits climb for as long as bills are landing.
    static func duration(_ delta: Int, _ ms: Double = 0) -> Double { max(ms, min(700, max(240, Double(abs(delta)) * 50))) }
    static func value(from: Int, to: Int, t: Double) -> Int {
        let u = min(1, max(0, t))
        let eased = 1 - (1 - u) * (1 - u)
        return Int((Double(from) + Double(to - from) * eased + 0.5).rounded(.down))
    }
}
