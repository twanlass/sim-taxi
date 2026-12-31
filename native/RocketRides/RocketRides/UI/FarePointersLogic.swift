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
    /// the band and drawn `EDGE_PIE_PX` across. The bank's rider, who has no icon, gets a small arrow.
    static let EDGE_PIE_LIFT = 60.0
    /// farepointers.js `edgePieLift`: the slide down the frame is paid back in depth first, or a rider
    /// across the map is parked under the street at the top of the frame. `down` is in world units.
    static func edgePieLift(_ ramp: Double, down: Double) -> Double { EDGE_PIE_LIFT * ramp + DEPTH_PER_SCREEN_UNIT * max(0, down) }
    static let EDGE_PIE_PX = 32.0
    static let EDGE_PIE_RAMP_PX = 36.0
    static let EDGE_ARROW_FADE_PX = 24.0
    static let EDGE_ARROW_GAP = 6.0
    static let EDGE_ARROW_SIZE = 32.0
    /// farepointers.js `EDGE_ARROW`: `-edgearrow classic` puts the arrow back beside every parked icon.
    static let EDGE_ARROW = UserDefaults.standard.string(forKey: "edgearrow") == "classic"
    /// With no arrow outside it the icon parks nearer the glass than the pointers' 72, clear of the
    /// cash, the shift bar and the pause button along the top.
    static let EDGE_ICON_MARGIN = 30.0
    static let EDGE_ICON_TOP = 64.0
    /// `frameBand`: the rectangle the waiting riders' icons ride round.
    static func band(w: Double, h: Double, safe: Speech.Insets) -> (minX: Double, maxX: Double, minY: Double, maxY: Double) {
        let side = EDGE_ARROW ? EDGE_MARGIN : min(EDGE_MARGIN, EDGE_ICON_MARGIN)
        let top = EDGE_ARROW ? EDGE_MARGIN : EDGE_ICON_TOP
        #if os(iOS)
        // Measured from the glass: held sideways an iPhone insets both sides by the cutout's 62, and only
        // one of them has it, across the middle alone (`clearCutout`). A TV's inset is its overscan.
        if !EDGE_ARROW { return (side, w - side, safe.top + top, h - safe.bottom - side) }
        #endif
        return (safe.left + side, w - safe.right - side, safe.top + top, h - safe.bottom - side)
    }
    /// farepointers.js `cutoutStep`: how far from the glass an icon's centre stands on the side with the
    /// camera cutout, at row `y`: EDGE_ICON_MARGIN clear of it, just inside the safe area beside it.
    static let CUTOUT_GAP = 22.0
    static let CUTOUT_EASE = 40.0
    static let CUTOUT_CLEAR = 10.0
    static func cutoutStep(_ y: Double, _ h: Double, _ inset: Double) -> Double {
        if inset <= 0 { return EDGE_ICON_MARGIN }
        // Half the cutout's length down the side: a Dynamic Island's, else a notch's.
        let past = (abs(y - h / 2) - (inset > 55 ? 63 : 105) - CUTOUT_GAP) / CUTOUT_EASE
        let t = min(1, max(0, 1 - past))
        return EDGE_ICON_MARGIN + (inset + CUTOUT_CLEAR - EDGE_ICON_MARGIN) * t * t * (3 - 2 * t)
    }
    enum CutoutSide { case left, right }
    /// `clearCutout`: a parked icon round the cutout, after the spread.
    static func clearCutout(_ p: CGPoint, _ side: CutoutSide?, w: Double, h: Double, safe: Speech.Insets) -> CGPoint {
        if EDGE_ARROW { return p }
        switch side {
        case .left?: return CGPoint(x: max(Double(p.x), cutoutStep(Double(p.y), h, safe.left)), y: Double(p.y))
        case .right?: return CGPoint(x: min(Double(p.x), w - cutoutStep(Double(p.y), h, safe.right)), y: Double(p.y))
        case nil: return p
        }
    }

    /// The farther the rider, the smaller their edge mark (farepointers.js `edgeSizeFor`): full size at
    /// EDGE_NEAR street units from the taxi, EDGE_FAR_SCALE of it at EDGE_FAR.
    static let EDGE_NEAR = 40.0
    static let EDGE_FAR = 120.0
    static let EDGE_FAR_SCALE = 0.6
    static let EDGE_FAR_FADE = 0.45
    /// farepointers.js `edgeFadeFor`: how see-through the mark is, on the same distance.
    static func edgeFadeFor(_ d: Double) -> Double { EDGE_FAR_FADE * (1 - edgeSizeFor(d)) / (1 - EDGE_FAR_SCALE) }
    static func edgeSizeFor(_ d: Double) -> Double {
        1 + (EDGE_FAR_SCALE - 1) * min(1, max(0, (d - EDGE_NEAR) / (EDGE_FAR - EDGE_NEAR)))
    }
    /// geometry/diamond.js PIE_R.
    static let PIE_WORLD_R = 1.2
    /// farepointers.js `EDGE_PIE_SEP`: parked pies closer than this round the band are spread apart.
    static let EDGE_PIE_SEP = 48.0

    /// `edgeClamp`'s screen half: the crystal's resting point clamped into the band, axis by axis.
    static func edgeClamp(pie: CGPoint, w: Double, h: Double, safe: Speech.Insets) -> CGPoint {
        let b = band(w: w, h: h, safe: safe)
        return CGPoint(x: min(b.maxX, max(b.minX, Double(pie.x))), y: min(b.maxY, max(b.minY, Double(pie.y))))
    }

    /// farepointers.js `spreadAlongBand`: `parked[i]` is where pie i was clamped to and `off[i]` how
    /// far the clamp moved it (0 = over its rider, left alone). Runs closer than `sep` round the
    /// band's perimeter are laid out at exactly `sep` about their own mean.
    static func spreadAlongBand(_ parked: inout [CGPoint], off: [Double], w: Double, h: Double, safe: Speech.Insets,
                                sep: Double = EDGE_PIE_SEP) {
        let (minX, maxX, minY, maxY) = band(w: w, h: h, safe: safe)
        let W = maxX - minX, H = maxY - minY, P = 2 * (W + H)
        if W <= 0 || H <= 0 { return }
        func along(_ p: CGPoint) -> Double {
            let x = Double(p.x), y = Double(p.y)
            let dTop = abs(y - minY), dRight = abs(x - maxX), dBottom = abs(y - maxY), dLeft = abs(x - minX)
            let m = min(dTop, dRight, dBottom, dLeft)
            if m == dTop { return x - minX }
            if m == dRight { return W + (y - minY) }
            if m == dBottom { return W + H + (maxX - x) }
            return 2 * W + H + (maxY - y)
        }
        func place(_ t: Double) -> CGPoint {
            let u = (t.truncatingRemainder(dividingBy: P) + P).truncatingRemainder(dividingBy: P)
            if u < W { return CGPoint(x: minX + u, y: minY) }
            if u < W + H { return CGPoint(x: maxX, y: minY + (u - W)) }
            if u < 2 * W + H { return CGPoint(x: maxX - (u - W - H), y: maxY) }
            return CGPoint(x: minX, y: maxY - (u - 2 * W - H))
        }
        var items = parked.indices.filter { off[$0] >= 0.01 }.map { (i: $0, t: along(parked[$0])) }.sorted { $0.t < $1.t }
        if items.count < 2 { return }
        // The perimeter is a loop counted from its top-left corner: start from the widest gap, so two
        // pies either side of that corner are neighbours rather than a lap apart.
        var first = 0
        var widest = items[0].t + P - items[items.count - 1].t
        for i in 1..<items.count where items[i].t - items[i - 1].t > widest {
            widest = items[i].t - items[i - 1].t
            first = i
        }
        items = Array(items[first...]) + items[..<first].map { (i: $0.i, t: $0.t + P) }
        var runs: [(members: [(i: Int, t: Double)], mean: Double)] = items.map { ([$0], $0.t) }
        var merged = true
        while merged {
            merged = false
            var i = 0
            while i + 1 < runs.count {
                let a = runs[i], b = runs[i + 1]
                let aEnd = a.mean + Double(a.members.count - 1) / 2 * sep
                let bStart = b.mean - Double(b.members.count - 1) / 2 * sep
                if bStart - aEnd < sep {
                    let members = a.members + b.members
                    runs.replaceSubrange(i...(i + 1), with: [(members, members.reduce(0) { $0 + $1.t } / Double(members.count))])
                    merged = true
                    break
                }
                i += 1
            }
        }
        for run in runs where run.members.count > 1 {
            for (k, m) in run.members.enumerated() {
                parked[m.i] = place(run.mean + (Double(k) - Double(run.members.count - 1) / 2) * sep)
            }
        }
    }

    /// The edge pie for one waiting rider. `pie` is the crystal's resting point on screen and `disc`
    /// the rider's disc, both unclamped, in points; `pxPerUnit` the camera's scale. Returns the shift
    /// in screen points (x right, y down) and the toward-camera lift in world units, the marker's
    /// scale, and the arrow (nil while the disc is in frame).
    struct EdgePie: Equatable {
        var dx: Double, dy: Double, lift: Double, scale: Double, fade: Double
        var arrow: EdgeArrow?
    }
    struct EdgeArrow: Equatable {
        var x: Double, y: Double, angleDeg: Double, alpha: Double
        /// Drawn across, in points: EDGE_ARROW_SIZE less what the rider's distance takes off.
        var size: Double
        /// No arrow drawn: the icon is the mark, and this is only the pad a thumb presses, centred on it.
        var bare = false
    }
    /// `parked`: where the pie sits on the band after `spreadAlongBand` (the plain clamp if omitted).
    static func edgePie(pie: CGPoint, disc: CGPoint, pxPerUnit: Double, w: Double, h: Double, safe: Speech.Insets,
                        parked: CGPoint? = nil, size: Double = 1, fade: Double = 0, hasIcon: Bool = true) -> EdgePie {
        let sx = Double(pie.x), sy = Double(pie.y)
        let at = parked ?? edgeClamp(pie: pie, w: w, h: h, safe: safe)
        let px = Double(at.x), py = Double(at.y)
        let off = hypot(px - sx, py - sy)
        let ramp = min(1, off / EDGE_PIE_RAMP_PX)
        let naturalRim = max(1, PIE_WORLD_R * pxPerUnit)
        let scale = 1 + (EDGE_PIE_PX * size / 2 / naturalRim - 1) * ramp
        var out = EdgePie(dx: off < 0.01 ? 0 : px - sx, dy: off < 0.01 ? 0 : py - sy,
                          lift: off < 0.01 ? 0 : edgePieLift(ramp, down: (py - sy) / pxPerUnit), scale: off < 0.01 ? 1 : scale,
                          fade: off < 0.01 ? 0 : fade * ramp, arrow: nil)
        let dx = Double(disc.x), dy = Double(disc.y)
        let outside = max(safe.left + RIDER_SEEN_INSET - dx, dx - (w - safe.right - RIDER_SEEN_INSET),
                          safe.top + RIDER_SEEN_INSET - dy, dy - (h - safe.bottom - RIDER_SEEN_INSET), 0)
        let alpha = min(1, outside / EDGE_ARROW_FADE_PX)
        if alpha <= 0 { return out }
        if !EDGE_ARROW && hasIcon {
            out.arrow = EdgeArrow(x: px, y: py, angleDeg: 0, alpha: 0, size: EDGE_ARROW_SIZE, bare: true)
            return out
        }
        let half = EDGE_ARROW_SIZE * size / 2
        // A rider with no icon (the bank's, Santa): the arrow takes the icon's own place, already clear of
        // the shift bar and the camera cutout. Out past a rim nobody draws, it went behind both.
        let reach = EDGE_ARROW ? naturalRim * out.scale + EDGE_ARROW_GAP + half : 0
        let ang = atan2(dy - py, dx - px)
        out.arrow = EdgeArrow(x: min(w - half, max(half, px + cos(ang) * reach)),
                              y: min(h - half, max(half, py + sin(ang) * reach)),
                              angleDeg: ang * 180 / Double.pi, alpha: alpha * (1 - fade), size: EDGE_ARROW_SIZE * size)
        return out
    }

    /// The controls' resting boxes (HUDLayout); nil on a TV, which draws none.
    typealias Controls = (gas: CGRect, brake: CGRect, stick: CGRect)

    struct Aim: Equatable {
        var x: Double
        var y: Double
        var angleDeg: Double
    }

    /// farepointers.js `controlCuts`: the band's two bottom corners, cut off by a line that keeps the drop-off's
    /// arrow out from under the gas and brake, and the stick. It slides along the line, on the same ray.
    /// Out is below the line, and with a second one (`and`) below both.
    struct Cut { var ax: Double, ay: Double, bx: Double, by: Double; var and: [Double]? = nil }
    static let CONTROL_CLEAR = 35.0
    static let ARC_OVER_GAS = 23.0
    static let CUT_RUN = 116.0
    static let ROW_RUN = 90.0
    static func controlCuts(minX: Double, maxX: Double, maxY: Double, cx: Double, cy: Double, gas: CGRect, brake: CGRect, stick: CGRect, aboard: CGRect? = nil) -> [Cut] {
        // Never as high as the middle, where the ray starts: a phone 320 high has no room for the whole gap.
        func over(_ top: Double) -> Double { max(cy + 8, top - CONTROL_CLEAR) }
        var cuts = [Cut(ax: maxX, ay: over(Double(gas.minY) - ARC_OVER_GAS), bx: Double(brake.minX) - CUT_RUN, by: maxY),
                Cut(ax: minX, ay: over(Double(stick.minY)), bx: Double(stick.maxX) + CUT_RUN, by: maxY)].filter { $0.ay < $0.by }
        // Whoever and whatever is aboard, right of the stick: over the row, then down past the end of it, or level
        // all the way across for a row that ends right of the middle.
        if let aboard {
            let y = over(Double(aboard.minY)), x = Double(aboard.maxX) + CONTROL_CLEAR
            if y < maxY { cuts.append(Cut(ax: minX, ay: y, bx: maxX, by: y, and: x < cx ? [x, y, x + ROW_RUN, maxY] : nil)) }
        }
        return cuts
    }
    /// `clipToCuts`: how much of the ray from (cx, cy) by (rx, ry) is left before it meets a cut, 0 to 1.
    static func clipToCuts(_ cx: Double, _ cy: Double, _ rx: Double, _ ry: Double, _ cuts: [Cut]) -> Double {
        // The stretch of the ray that is below a line: where it goes under, and where it comes out.
        func below(_ ax: Double, _ ay: Double, _ bx: Double, _ by: Double) -> (Double, Double) {
            let down: Double = bx < ax ? -1 : 1
            func past(_ x: Double, _ y: Double) -> Double { ((bx - ax) * (y - ay) - (by - ay) * (x - ax)) * down }
            let from = past(cx, cy), to = past(cx + rx, cy + ry), meets = from / (from - to)
            if from >= 0 { return to >= 0 ? (0, 1) : (0, meets) }
            return to > 0 ? (meets, 1) : (1, 1)
        }
        var t = 1.0
        for c in cuts {
            let a = below(c.ax, c.ay, c.bx, c.by), b = c.and.map { below($0[0], $0[1], $0[2], $0[3]) } ?? (0, 1)
            if max(a.0, b.0) < min(a.1, b.1) { t = min(t, max(a.0, b.0)) }
        }
        return t
    }

    /// `aim`: nil while the projected point `(sx, sy)` is on screen (the drop-off: inside the edge
    /// margin; a waiting rider: `RIDER_SEEN_INSET` inside the frame), else the pointer's place on the
    /// edge and its heading.
    static func aim(sx: Double, sy: Double, w: Double, h: Double, safe: Speech.Insets, dropoff: Bool, edgeMargin: Double = EDGE_MARGIN,
                    top: Double = 0, controls: Controls? = nil, aboard: CGRect? = nil) -> Aim? {
        let minX = safe.left + edgeMargin
        let maxX = w - safe.right - edgeMargin
        let minY = safe.top + max(edgeMargin, top)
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
        var clip = 1.0
        if dropoff, let c = controls {
            clip = clipToCuts(cx, cy, dx * scale, dy * scale, controlCuts(minX: minX, maxX: maxX, maxY: maxY, cx: cx, cy: cy, gas: c.gas, brake: c.brake, stick: c.stick, aboard: aboard))
        }
        return Aim(x: cx + dx * scale * clip, y: cy + dy * scale * clip, angleDeg: atan2(dy, dx) * 180 / Double.pi)
    }

    /// The pointer under a finger, if the pointers take taps (`#fare-pointers.can-tap`, narrow only,
    /// and not under `hud-away`): each one's `::before` pad, `inset: -8px` round its box, turned with
    /// it. Last drawn is on top, so searched from the end.
    static func hit(_ p: CGPoint, _ pointers: [HUDModel.FarePointer], w: Double, h: Double, safe: Speech.Insets, controls: Controls?, aboard: CGRect? = nil) -> HUDModel.FarePointer? {
        for pointer in pointers.reversed() {
            if let e = pointer.edge {
                // The edge pie's arrow (or the bare icon): a 32px box whatever size it is drawn, turned with it, plus the same 8px pad.
                let half = EDGE_ARROW_SIZE / 2 + 8
                let a = -e.angleDeg * Double.pi / 180
                let dx = Double(p.x) - e.x, dy = Double(p.y) - e.y
                let lx = dx * cos(a) - dy * sin(a), ly = dx * sin(a) + dy * cos(a)
                if abs(lx) <= half && abs(ly) <= half { return pointer }
                continue
            }
            if !pointer.dropoff && pointer.edgePie { continue }
            guard let aim = aim(sx: pointer.screen.x, sy: pointer.screen.y, w: w, h: h, safe: safe, dropoff: pointer.dropoff, top: pointer.top, controls: controls, aboard: aboard) else { continue }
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
    /// As black as it goes. At a full 1 Core Animation drops the game's layer from under it, stops handing
    /// drawables back, and the next frame waits out `nextDrawable()`'s whole second. This is under one level of 255.
    static let BLACK = 0.997
}

/// The beats of a cut to black, stepped a frame at a time (UI/FlowViews.swift `WipeView`). Not on timers: a
/// frame that stalls (the garage's first) used to eat the rest of the fade, and the room came up fully lit.
struct WipeBeat {
    enum Phase { case out, black, hold, lift, done }
    /// A frame longer than this moves the fade no further than one of this, so it is always seen whole.
    static let LONGEST = 34.0
    /// Frames in a row under `SMOOTH` that say what is behind the black has been drawn, and the longest it is waited for.
    static let SETTLED = 3
    static let SMOOTH = 50.0
    static let PATIENCE = 1500.0

    let holdMs: Double
    private(set) var phase = Phase.out
    /// How dark, 0...1. A cut over one still lifting starts from that one's.
    private(set) var dark: Double
    private let from: Double
    private var ms = 0.0
    private var smooth = 0

    init(holdMs: Double, from: Double = 0) {
        self.holdMs = holdMs
        self.from = from
        dark = from
    }
    /// One frame of `gap` wall ms. True on the one to run `atBlack` on: black has been on the screen for a frame.
    mutating func step(_ gap: Double) -> Bool {
        let dt = min(max(0, gap), WipeBeat.LONGEST)
        switch phase {
        case .out:
            ms += dt
            // cssEaseIn and cssEaseOut's curves.
            dark = from + (1 - from) * CubicBezier.easeIn(min(1, ms / Wipe.OUT_MS))
            if ms >= Wipe.OUT_MS { phase = .black }
        case .black:
            phase = .hold
            ms = 0
            return true
        case .hold:
            ms += gap
            smooth = gap < WipeBeat.SMOOTH ? smooth + 1 : 0
            if ms >= holdMs && (smooth >= WipeBeat.SETTLED || ms >= WipeBeat.PATIENCE) { phase = .lift; ms = 0 }
        case .lift:
            ms += dt
            dark = CubicBezier.easeIn(1 - min(1, ms / Wipe.IN_MS))
            if ms >= Wipe.IN_MS { phase = .done; dark = 0 }
        case .done: break
        }
        return false
    }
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
