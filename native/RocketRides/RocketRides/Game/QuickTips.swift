import Foundation

// game/quicktips.js: tooltips for the debug tools that show in a blink rather than a second.
//
// Dead on the default path: debug only (attached to the web's debug panel and the map's sound
// pins, never to the game's own UI), and its first line drops every touch pointer. Nothing in the
// native app has a hover. What is left once the DOM is out is the delay and where the box goes.

enum QuickTips {
    static let DELAY = 120.0        // ms of hover before the box shows
    static let GAP = 12.0           // px between the pointer and the box

    /// Where the box's top-left goes for a pointer at (`x`, `y`), a box `w` by `h`, in a viewport
    /// `vw` by `vh`: below and right of the pointer, flipped to the other side at an edge.
    static func place(x atX: Double, y atY: Double, w: Double, h: Double, vw: Double, vh: Double) -> (x: Double, y: Double) {
        var x = atX + GAP
        var y = atY + GAP
        if x + w > vw - 8 { x = max(8, atX - GAP - w) }
        if y + h > vh - 8 { y = max(8, atY - GAP - h) }
        return (x, y)
    }
}
