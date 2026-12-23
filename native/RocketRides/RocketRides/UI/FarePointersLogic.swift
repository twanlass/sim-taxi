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
    /// `RIDER_SEEN_INSET`: a waiting rider's pin comes down once their disc is this far inside the
    /// frame (less the safe insets), not once it is inside the edge band the pointers park in.
    static let RIDER_SEEN_INSET = 16.0
    /// The edge pie (farepointers.js): a waiting rider out of frame keeps their own 3D pie, slid into
    /// the band and drawn `EDGE_PIE_PX` across, with a small arrow at its rim aimed at their disc.
    static let EDGE_PIE_LIFT = 60.0
    static let EDGE_PIE_PX = 32.0
    static let EDGE_PIE_RAMP_PX = 36.0
    static let EDGE_ARROW_FADE_PX = 24.0
    static let EDGE_ARROW_GAP = 6.0
    static let EDGE_ARROW_SIZE = 32.0
    /// geometry/diamond.js PIE_R.
    static let PIE_WORLD_R = 1.2

    /// The edge pie for one waiting rider. `pie` is the crystal's resting point on screen and `disc`
    /// the rider's disc, both unclamped, in points; `pxPerUnit` the camera's scale. Returns the shift
    /// in screen points (x right, y down) and the toward-camera lift in world units, the marker's
    /// scale, and the arrow (nil while the disc is in frame).
    struct EdgePie: Equatable {
        var dx: Double, dy: Double, lift: Double, scale: Double
        var arrow: EdgeArrow?
    }
    struct EdgeArrow: Equatable {
        var x: Double, y: Double, angleDeg: Double, alpha: Double
    }
    static func edgePie(pie: CGPoint, disc: CGPoint, pxPerUnit: Double, w: Double, h: Double, safe: Speech.Insets,
                        edgeMargin: Double = EDGE_MARGIN) -> EdgePie {
        let sx = Double(pie.x), sy = Double(pie.y)
        let px = min(w - safe.right - edgeMargin, max(safe.left + edgeMargin, sx))
        let py = min(h - safe.bottom - edgeMargin, max(safe.top + edgeMargin, sy))
        let off = hypot(px - sx, py - sy)
        let ramp = min(1, off / EDGE_PIE_RAMP_PX)
        let naturalRim = max(1, PIE_WORLD_R * pxPerUnit)
        let scale = 1 + (EDGE_PIE_PX / 2 / naturalRim - 1) * ramp
        var out = EdgePie(dx: off < 0.01 ? 0 : px - sx, dy: off < 0.01 ? 0 : py - sy,
                          lift: off < 0.01 ? 0 : EDGE_PIE_LIFT * ramp, scale: off < 0.01 ? 1 : scale, arrow: nil)
        let dx = Double(disc.x), dy = Double(disc.y)
        let outside = max(safe.left + RIDER_SEEN_INSET - dx, dx - (w - safe.right - RIDER_SEEN_INSET),
                          safe.top + RIDER_SEEN_INSET - dy, dy - (h - safe.bottom - RIDER_SEEN_INSET), 0)
        let alpha = min(1, outside / EDGE_ARROW_FADE_PX)
        if alpha <= 0 { return out }
        let half = EDGE_ARROW_SIZE / 2
        let reach = naturalRim * out.scale + EDGE_ARROW_GAP + half
        let ang = atan2(dy - py, dx - px)
        out.arrow = EdgeArrow(x: min(w - half, max(half, px + cos(ang) * reach)),
                              y: min(h - half, max(half, py + sin(ang) * reach)),
                              angleDeg: ang * 180 / Double.pi, alpha: alpha)
        return out
    }

    struct Aim: Equatable {
        var x: Double
        var y: Double
        var angleDeg: Double
    }

    /// `aim`: nil while the projected point `(sx, sy)` is on screen (the drop-off: inside the edge
    /// margin; a waiting rider: `RIDER_SEEN_INSET` inside the frame), else the pointer's place on the
    /// edge and its heading.
    static func aim(sx: Double, sy: Double, w: Double, h: Double, safe: Speech.Insets, dropoff: Bool, edgeMargin: Double = EDGE_MARGIN) -> Aim? {
        let minX = safe.left + edgeMargin
        let maxX = w - safe.right - edgeMargin
        let minY = safe.top + edgeMargin
        let maxY = h - safe.bottom - edgeMargin
        let seenIn = dropoff ? edgeMargin : RIDER_SEEN_INSET
        if sx >= safe.left + seenIn && sx <= w - safe.right - seenIn
            && sy >= safe.top + seenIn && sy <= h - safe.bottom - seenIn { return nil }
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

    /// The pointer under a finger, if the pointers take taps (`#fare-pointers.can-tap`, narrow only,
    /// and not under `hud-away`): each one's `::before` pad, `inset: -8px` round its box, turned with
    /// it. Last drawn is on top, so searched from the end.
    static func hit(_ p: CGPoint, _ pointers: [HUDModel.FarePointer], w: Double, h: Double, safe: Speech.Insets) -> HUDModel.FarePointer? {
        for pointer in pointers.reversed() {
            if let e = pointer.edge {
                // The edge pie's arrow: its 32px box, turned with it, plus the same 8px pad.
                let half = EDGE_ARROW_SIZE / 2 + 8
                let a = -e.angleDeg * Double.pi / 180
                let dx = Double(p.x) - e.x, dy = Double(p.y) - e.y
                let lx = dx * cos(a) - dy * sin(a), ly = dx * sin(a) + dy * cos(a)
                if abs(lx) <= half && abs(ly) <= half { return pointer }
                continue
            }
            if !pointer.dropoff && pointer.edgePie { continue }
            guard let aim = aim(sx: pointer.screen.x, sy: pointer.screen.y, w: w, h: h, safe: safe, dropoff: pointer.dropoff) else { continue }
            let half = (pointer.dropoff ? DROPOFF_SIZE : PIN_SIZE) / 2 + 8
            let a = -aim.angleDeg * Double.pi / 180
            let dx = Double(p.x) - aim.x, dy = Double(p.y) - aim.y
            let lx = dx * cos(a) - dy * sin(a), ly = dx * sin(a) + dy * cos(a)
            if abs(lx) <= half && abs(ly) <= half { return pointer }
        }
        return nil
    }

    /// `pieWedge`: the sweep of the pin's pie in radians, clockwise from 12 o'clock.
    static func pieSweep(_ slices: Int, total: Int = PIE_SLICES) -> Double {
        if slices <= 0 { return 0 }
        if slices >= total { return 2 * Double.pi }
        return Double(slices) / Double(total) * 2 * Double.pi
    }
}

// `Iris` (game/iris.js's curve) lives in Game/IrisOut.swift, beside the stateful half.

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
