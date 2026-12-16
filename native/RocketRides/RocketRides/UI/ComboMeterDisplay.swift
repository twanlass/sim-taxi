// The display side of src/game/combometer.js and main.js `updateComboTag` (L5872): how a multiplier
// reads and how big its flame burns. The meter's own state (land, damage, judge) is game logic and
// belongs to the fares port. Foundation only.
import Foundation

enum ComboMeterDisplay {
    static let COMBO_MAX = 5.0
    /// `formatMult`: "2x", "2.5x".
    static func formatMult(_ m: Double) -> String {
        m == m.rounded() ? "\(Int(m))x" : String(format: "%.1fx", m)
    }
    /// main.js: `tier = clamp(floor(mult) - 1, 0, 4)`, `--flame-size = 1 + 0.12 * tier`.
    static func flameTier(_ mult: Double) -> Int { max(0, min(4, Int(mult.rounded(.down)) - 1)) }
    static func flameSize(_ mult: Double) -> Double { 1 + 0.12 * Double(flameTier(mult)) }
    /// How long the meter lingers after a delivery before it fades (main.js `updateComboTag`).
    static let LINGER = 1.5
}

/// main.js `formatRunTime` (L6413): seconds, rounded the way `Math.round` rounds, as `m:ss`.
func formatRunTime(_ seconds: Double) -> String {
    let total = max(0, Int((seconds + 0.5).rounded(.down)))
    return "\(total / 60):" + String(format: "%02d", total % 60)
}
