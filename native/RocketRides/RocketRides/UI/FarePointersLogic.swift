// src/game/farepointers.js, the maths: where an off-screen fare's pointer sits on the screen edge,
// which way it points, and the pie in a waiting rider's pin. Foundation only.
import Foundation

enum FarePointers {
    /// The default path passes `edgeMargin: 72` (`BIG_POINTERS`, main.js L5437); the module's own is 36.
    static let EDGE_MARGIN = 72.0
    static let PIN_PIE_R = 5.7
    /// geometry/diamond.js `PIE_SLICES`.
    static let PIE_SLICES = 8
    static let NUDGE_PHASE_STEP = 1.3 * 0.618
    static let KNOCK_MS = 360.0
    static let KNOCK_PEAK_AT = 0.3
    /// `body.big-pointers` sizes: the drop-off arrow and the rider's pin.
    static let DROPOFF_SIZE = 62.0
    static let PIN_SIZE = 56.0

    struct Aim: Equatable {
        var x: Double
        var y: Double
        var angleDeg: Double
    }

    /// `aim`: nil while the projected point `(sx, sy)` is inside the margin (the marker itself is
    /// on screen), else the pointer's place on the edge and its heading.
    static func aim(sx: Double, sy: Double, w: Double, h: Double, safe: Speech.Insets, edgeMargin: Double = EDGE_MARGIN) -> Aim? {
        let minX = safe.left + edgeMargin
        let maxX = w - safe.right - edgeMargin
        let minY = safe.top + edgeMargin
        let maxY = h - safe.bottom - edgeMargin
        if sx >= minX && sx <= maxX && sy >= minY && sy <= maxY { return nil }
        let cx = w / 2
        let cy = h / 2
        let dx = sx - cx
        let dy = sy - cy
        let reachX = dx > 0 ? maxX - cx : cx - minX
        let reachY = dy > 0 ? maxY - cy : cy - minY
        let scale = min(abs(dx) > 1e-3 ? reachX / abs(dx) : Double.infinity,
                        abs(dy) > 1e-3 ? reachY / abs(dy) : Double.infinity)
        return Aim(x: cx + dx * scale, y: cy + dy * scale, angleDeg: atan2(dy, dx) * 180 / Double.pi)
    }

    /// `pieWedge`: the sweep of the pin's pie in radians, clockwise from 12 o'clock.
    static func pieSweep(_ slices: Int, total: Int = PIE_SLICES) -> Double {
        if slices <= 0 { return 0 }
        if slices >= total { return 2 * Double.pi }
        return Double(slices) / Double(total) * 2 * Double.pi
    }
}

/// src/game/iris.js: the closing iris at the end of a run. `irisRadius(ms, far, hold)` in points.
enum Iris {
    static let CLOSE_MS = 1800.0
    static let HOLD_MS = 450.0
    static let SHUT_MS = 200.0
    static let BLACK_MS = 100.0
    static let MS = CLOSE_MS + HOLD_MS + SHUT_MS + BLACK_MS
    /// World units; times the camera's points per unit.
    static let HOLD_RADIUS = 4.4
    static let ZOOM = 0.62

    private static func easeInOut(_ t: Double) -> Double { t < 0.5 ? 4 * t * t * t : 1 - pow(-2 * t + 2, 3) / 2 }
    private static func easeIn(_ t: Double) -> Double { t * t * t }

    static func irisRadius(_ ms: Double, _ far: Double, _ hold: Double) -> Double {
        if ms <= 0 { return far }
        if ms < CLOSE_MS { return far + (hold - far) * easeInOut(ms / CLOSE_MS) }
        let held = ms - CLOSE_MS
        if held < HOLD_MS { return hold * (1 - 0.06 * sin(held / HOLD_MS * Double.pi * 0.5)) }
        let shut = held - HOLD_MS
        if shut < SHUT_MS { return hold * 0.94 * (1 - easeIn(shut / SHUT_MS)) }
        return 0
    }

    static func irisZoom(_ ms: Double) -> Double {
        let t = min(1, max(0, ms / (CLOSE_MS + HOLD_MS)))
        return 1 + (ZOOM - 1) * (1 - (1 - t) * (1 - t))
    }

    /// The radius that clears the screen from `(cx, cy)`.
    static func far(cx: Double, cy: Double, width: Double, height: Double) -> Double {
        hypot(max(cx, width - cx), max(cy, height - cy)) + 2
    }
}

/// src/game/wipe.js and src/game/daycard.js: their beats, in ms.
enum Wipe {
    static let OUT_MS = 160.0
    static let HOLD_MS = 90.0
    static let IN_MS = 300.0
}

enum DayCardPace {
    static let IN_MS = 380.0
    static let HOLD_MS = 1500.0
    static let OUT_MS = 420.0
}

/// src/game/loadbar.js: the load bar's shares and captions.
enum LoadBar {
    static let CITY_SHARE = 0.25
    static let LINK_SHARE = 0.6
    static let CREEP_MS = 4000.0
    static let SHOW_DELAY = 400.0
    static let STEP_MS = 700.0
    static let FADE_MS = 250.0
    static let LOGO_GAP = 26.0
    static let CITY_LINE = "Paving the streets…"
    static let LINK_LINE = "Mixing the paint…"
    static let SLICE_LINES: [(String, String)] = [
        ("buildings", "Putting up the buildings…"), ("river", "Filling the river…"), ("ground", "Pouring the sidewalks…"),
        ("hoopers", "Pumping up the basketballs…"), ("skaters", "Waxing the skatepark…"), ("taxi", "Fuelling the taxi…"),
        ("tube-man", "Inflating the tube man…"), ("ltrain", "Running the L train…"), ("cars", "Starting the traffic…"),
        ("garbage-truck", "Waking the garbage truck…"), ("robotaxi", "Charging the rolling toasters…"),
        ("drawbridge", "Oiling the drawbridge…"), ("boats", "Launching the boats…"), ("birds", "Feeding the pigeons…"),
        ("fire-engine", "Polishing the fire engine…"), ("race-rival", "Tuning the street racers…"), ("garbage", "Taking out the trash…"),
    ]
    static let SPARE_LINES = ["Hiding the cops…", "Grilling the Dub Burgers…", "Checking the mirrors…", "Warming up the engine…"]
    /// `warmStep`'s share of the bar for a warm-up fraction `x`.
    static func warmShare(_ x: Double) -> Double { LINK_SHARE + (1 - LINK_SHARE) * x }
    static func compileShare(_ f: Double) -> Double { CITY_SHARE + (LINK_SHARE - CITY_SHARE) * f }
}
