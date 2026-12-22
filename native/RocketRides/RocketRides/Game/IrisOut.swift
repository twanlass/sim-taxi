import Foundation
import CoreGraphics

// game/iris.js: the iris-out that ends a run. The model (how far in, the hole's radius, the
// closing shot's zoom) is here; the wipe itself is a screen effect.
//
// LOOK: a full-screen overlay above the frame and under the run-end card (`#iris`), painted
// `radial-gradient(circle at cx cy, transparent r, #000 r + 1.2px)` with (cx, cy) the screen
// position (CSS px) of the spot and r `irisRadius(ms, far, IRIS_HOLD_RADIUS * pxPerUnit)`; plain
// black once r <= 0.5. `paint()` answers (cx, cy, r) for the frame. A tap on it skips to the end.

// `Iris` is the curve (`irisRadius`, `irisZoom`, the beats), which the HUD's IrisView draws from;
// `IrisOut` is the stateful half (iris.js's createIris).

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

final class IrisOut {
    struct Spot { var x: Double; var y: Double?; var z: Double }
    struct Painted { var cx = 0.0, cy = 0.0, r = 0.0; var black = false; var hold = 0.0 }
    /// World point to screen px; px per world unit; the screen's size in px.
    private let project: (Double, Double, Double) -> (x: Double, y: Double)
    private let pxPerUnit: () -> Double
    private let size: () -> (width: Double, height: Double)
    private let onSkip: () -> Void
    private var spot: (() -> Spot)? = nil
    private var ms = 0.0
    private var last = 0.0
    private(set) var hidden = true
    private(set) var painted = Painted()

    init(project: @escaping (Double, Double, Double) -> (x: Double, y: Double), pxPerUnit: @escaping () -> Double,
         size: @escaping () -> (width: Double, height: Double), onSkip: @escaping () -> Void = {}) {
        self.project = project; self.pxPerUnit = pxPerUnit; self.size = size; self.onSkip = onSkip
    }
    private func paint() {
        let (width, height) = size()
        let at = spot!()
        let c = project(at.x, at.y ?? 0.6, at.z)
        let far = hypot(max(c.x, width - c.x), max(c.y, height - c.y)) + 2
        let hold = Iris.HOLD_RADIUS * pxPerUnit()
        let r = Iris.irisRadius(ms, far, hold)
        painted = Painted(cx: c.x, cy: c.y, r: r, black: r <= 0.5, hold: hold)
    }
    /// A tap on the overlay (`pointerdown`).
    func tap() {
        if spot != nil {
            ms = Iris.MS
            onSkip()
        }
    }
    /// Start closing on a world point (or a function answering one), from open. `now` is the wall
    /// clock in ms (`performance.now()`).
    func start(_ at: @escaping () -> Spot, now: Double) {
        spot = at
        ms = 0
        last = now
        hidden = false
        paint()
    }
    /// Close as far as `f` (0 open, 1 at the hold) of the close: the replay's playhead driving it.
    /// Never opens back up, and a later `tick` carries on from here.
    func track(_ at: @escaping () -> Spot, _ f: Double, now: Double) {
        if spot == nil { hidden = false }
        spot = at
        ms = max(ms, min(1, max(0, f)) * Iris.CLOSE_MS)
        last = now
        paint()
    }
    /// Advance on the wall clock since the last call and repaint. True once finished.
    @discardableResult func tick(now: Double) -> Bool {
        if spot == nil { return false }
        ms = min(Iris.MS, ms + (now - last))
        last = now
        paint()
        return ms >= Iris.MS
    }
    /// Running (closing, holding or shut), and not yet handed over.
    func active() -> Bool { spot != nil && ms < Iris.MS }
    /// iris.js `held()`: closed down onto the subject (the hold, the pinch, or the black after it).
    func held() -> Bool { spot != nil && ms >= Iris.CLOSE_MS }
    /// Has run to the end and is holding the screen black.
    func done() -> Bool { spot != nil && ms >= Iris.MS }
    /// The closing shot's zoom multiplier for this frame: 1 when not running.
    func zoom() -> Double { spot != nil ? Iris.irisZoom(ms) : 1 }
    /// Take it down: the next run starts with the screen clear.
    func reset() {
        spot = nil
        ms = 0
        hidden = true
        painted = Painted()
    }
    func elapsed() -> Double { ms }
}

/// game/polaroid.js `stillCrop` and its constants: the run-end still's crop, 16:10, round the
/// iris's circle (points, with `hold` its radius) and slid back inside the frame. In drawable px.
enum RunEndStill {
    static let ASPECT = 1.6
    /// Device pixels wide, at most: ~2x its largest on-screen width (320pt).
    static let WIDTH = 640.0
    /// How tall it frames the circle, in hold radii.
    static let FRAME = 2.6

    static func crop(width cw: Double, height ch: Double, scale: Double, at: IrisOut.Painted) -> CGRect {
        var h = at.hold * FRAME * scale
        var w = h * ASPECT
        let fit = min(1, cw / w, ch / h)
        w *= fit
        h *= fit
        let x = min(cw - w, max(0, at.cx * scale - w / 2))
        let y = min(ch - h, max(0, at.cy * scale - h / 2))
        return CGRect(x: x.rounded(.down), y: y.rounded(.down), width: w.rounded(.down), height: h.rounded(.down))
    }
}
