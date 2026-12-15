import Foundation

// game/iris.js: the iris-out that ends a run. The model (how far in, the hole's radius, the
// closing shot's zoom) is here; the wipe itself is a screen effect.
//
// LOOK: a full-screen overlay above the frame and under the run-end card (`#iris`), painted
// `radial-gradient(circle at cx cy, transparent r, #000 r + 1.2px)` with (cx, cy) the screen
// position (CSS px) of the spot and r `irisRadius(ms, far, IRIS_HOLD_RADIUS * pxPerUnit)`; plain
// black once r <= 0.5. `paint()` answers (cx, cy, r) for the frame. A tap on it skips to the end.

let IRIS_CLOSE_MS = 1800.0
let IRIS_HOLD_MS = 450.0
let IRIS_SHUT_MS = 200.0
let IRIS_BLACK_MS = 100.0
let IRIS_MS = IRIS_CLOSE_MS + IRIS_HOLD_MS + IRIS_SHUT_MS + IRIS_BLACK_MS
let IRIS_HOLD_RADIUS = 4.4
let IRIS_ZOOM = 0.62
private func irisEaseInOut(_ t: Double) -> Double { t < 0.5 ? 4 * t * t * t : 1 - pow(-2 * t + 2, 3) / 2 }
private func irisEaseIn(_ t: Double) -> Double { t * t * t }

/// The hole's radius in px at `ms`: from `far` (off every corner) in to `hold`, a breath there,
/// then pinched shut.
func irisRadius(_ ms: Double, _ far: Double, _ hold: Double) -> Double {
    if ms <= 0 { return far }
    if ms < IRIS_CLOSE_MS { return far + (hold - far) * irisEaseInOut(ms / IRIS_CLOSE_MS) }
    let held = ms - IRIS_CLOSE_MS
    if held < IRIS_HOLD_MS {
        return hold * (1 - 0.06 * sin(held / IRIS_HOLD_MS * Double.pi * 0.5))
    }
    let shut = held - IRIS_HOLD_MS
    if shut < IRIS_SHUT_MS { return hold * 0.94 * (1 - irisEaseIn(shut / IRIS_SHUT_MS)) }
    return 0
}
func irisZoom(_ ms: Double) -> Double {
    let t = min(1, max(0, ms / (IRIS_CLOSE_MS + IRIS_HOLD_MS)))
    return 1 + (IRIS_ZOOM - 1) * (1 - pow(1 - t, 2))
}

final class Iris {
    struct Spot { var x: Double; var y: Double?; var z: Double }
    struct Painted { var cx = 0.0, cy = 0.0, r = 0.0; var black = false }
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
        let r = irisRadius(ms, far, IRIS_HOLD_RADIUS * pxPerUnit())
        painted = Painted(cx: c.x, cy: c.y, r: r, black: r <= 0.5)
    }
    /// A tap on the overlay (`pointerdown`).
    func tap() {
        if spot != nil {
            ms = IRIS_MS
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
        ms = max(ms, min(1, max(0, f)) * IRIS_CLOSE_MS)
        last = now
        paint()
    }
    /// Advance on the wall clock since the last call and repaint. True once finished.
    @discardableResult func tick(now: Double) -> Bool {
        if spot == nil { return false }
        ms = min(IRIS_MS, ms + (now - last))
        last = now
        paint()
        return ms >= IRIS_MS
    }
    /// Running (closing, holding or shut), and not yet handed over.
    func active() -> Bool { spot != nil && ms < IRIS_MS }
    /// Has run to the end and is holding the screen black.
    func done() -> Bool { spot != nil && ms >= IRIS_MS }
    /// The closing shot's zoom multiplier for this frame: 1 when not running.
    func zoom() -> Double { spot != nil ? irisZoom(ms) : 1 }
    /// Take it down: the next run starts with the screen clear.
    func reset() {
        spot = nil
        ms = 0
        hidden = true
        painted = Painted()
    }
    func elapsed() -> Double { ms }
}
