import Foundation

// game/urgency.js: a fare's clock as one of four levels, and the colour each wears. The colours
// are the palette's (`PALETTE.urgency`, `vip`, `parcel`), as hex strings: Data/fares.json carries
// them so a palette edit on the web reaches the app with the next bake.

let URGENCY_SEGMENTS = 4
func urgencyLevel(_ fraction: Double) -> Int {
    if !(fraction > 0) { return 0 }
    return min(URGENCY_SEGMENTS, Int((fraction * Double(URGENCY_SEGMENTS)).rounded(.up)))
}
enum UrgencyPalette {
    /// Index 0 (spent) ... 4 (fresh).
    static var urgency = ["#E8433A", "#E8433A", "#E8922E", "#E0D233", "#3ECF5A"]
    static var vip = "#A64DFF"
    static var parcel = "#22C3D6"
    static var roboGlow = "#3FE9FF"
    /// PALETTE.roboRider: the heads over an occupied robo-taxi.
    static let roboRider = "#12B5BF"
    static var routeLine = "#FFE873"
    /// The painted line and its disc with the Drop-off path row on Yellow.
    static let dropLine = "#FFD21F"
}
func urgencyColor(_ level: Int) -> String { UrgencyPalette.urgency[max(0, min(URGENCY_SEGMENTS, level))] }
func fareColor(_ level: Int, _ vip: Bool = false) -> String { vip ? UrgencyPalette.vip : urgencyColor(level) }
