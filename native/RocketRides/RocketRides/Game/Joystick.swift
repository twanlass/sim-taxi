import Foundation

// game/joystick.js: the stick bottom left, as logic. The web reads pointer events off a DOM
// element; here a view feeds touch positions (`press`, `move`, `release`) and reads back the push
// (`vector()`), the street it snapped to (`picked()`) and where to draw the knob (`knobOffset()`).
// No UIKit in this file.

private let DIR_VEC: [(Double, Double)] = [(1, 0), (0, 1), (-1, 0), (0, -1)]
/// How far the knob travels from the stick's centre, px (points).
let KNOB_TRAVEL = 34.0
/// A push shorter than this is no push.
let DEAD_ZONE = 12.0
/// main.js's names for the two (`STICK_TRAVEL`, `STICK_DEAD_ZONE`).
let STICK_TRAVEL = KNOB_TRAVEL
let STICK_DEAD_ZONE = DEAD_ZONE
// The street already picked keeps the thumb until another is this much nearer...
private let HOLD_MARGIN = 15 * Double.pi / 180
// ...and a push nearer the way back than anything else by twice this is no pick at all.
private let BACK_GRACE = 20 * Double.pi / 180

/// The knob's push from the stick's centre while held, in px, y down.
struct StickVector { var dx: Double, dy: Double, len: Double }

/// Which street direction (0...3) a push points down, or nil: the nearest on screen, never
/// `exclude` (the way back), and staying on `prev` until another is clearly nearer.
func snapStick(_ sx: Double, _ sy: Double, _ toScreen: (Double, Double) -> ScreenXY, exclude: Int? = nil, prev: Int? = nil) -> Int? {
    let h = jsHypot(sx, sy)
    let sl = h != 0 ? h : 1
    var angle = [Double](repeating: .infinity, count: 4)
    var best: Int? = nil
    for d in 0..<4 {
        let v = toScreen(DIR_VEC[d].0, DIR_VEC[d].1)
        let vh = jsHypot(v.x, v.y)
        let c = (v.x * sx + v.y * sy) / ((vh != 0 ? vh : 1) * sl)
        angle[d] = acos(max(-1, min(1, c)))
        if d != exclude && (best == nil || angle[d] < angle[best!]) { best = d }
    }
    guard let b = best else { return nil }
    if let exclude, angle[exclude] < angle[b] && (angle[b] - angle[exclude]) / 2 > BACK_GRACE { return nil }
    if let prev, prev != exclude && angle[prev] - angle[b] < HOLD_MARGIN { return prev }
    return b
}

final class Joystick {
    private let toScreen: (Double, Double) -> ScreenXY
    /// `onPush(picked, pushed)`: the street the push snapped to (or nil), and whether it is past the dead zone.
    private let onPush: (Int?, Bool) -> Void
    /// The direction that is "back" for the taxi now, never picked (free driving passes it too).
    private let back: () -> Int?
    private var press: (id: Int, cx: Double, cy: Double)? = nil
    private var pickedDir: Int? = nil
    private var vec: StickVector? = nil

    /// `createJoystick`.
    init(toScreen: @escaping (Double, Double) -> ScreenXY, onPush: @escaping (Int?, Bool) -> Void = { _, _ in },
         back: @escaping () -> Int? = { nil }) {
        self.toScreen = toScreen; self.onPush = onPush; self.back = back
    }

    private func read(_ px: Double, _ py: Double) {
        guard let press else { return }
        let dx = px - press.cx
        let dy = py - press.cy
        let len = jsHypot(dx, dy)
        vec = StickVector(dx: dx, dy: dy, len: len)
        pickedDir = len >= DEAD_ZONE ? snapStick(dx, dy, toScreen, exclude: back(), prev: pickedDir) : nil
        onPush(pickedDir, len >= DEAD_ZONE)
    }

    /// `pointerdown`: a touch `id` went down at (`x`, `y`) on a stick whose centre is (`cx`, `cy`).
    /// A touch that is not the primary one is ignored while another holds the stick (false).
    @discardableResult
    func press(id: Int, x: Double, y: Double, centreX cx: Double, centreY cy: Double, isPrimary: Bool = false) -> Bool {
        if !isPrimary && press != nil { return false }
        press = (id, cx, cy)
        read(x, y)
        return true
    }
    /// `pointermove`.
    func move(id: Int, x: Double, y: Double) {
        if let press, press.id == id { read(x, y) }
    }
    /// `pointerup` / `pointercancel`.
    func release(id: Int) {
        guard let p = press, p.id == id else { return }
        press = nil
        pickedDir = nil
        vec = nil
        onPush(nil, false)
    }

    func held() -> Bool { press != nil }
    /// The knob's push from the stick's centre while held, in px, else nil.
    func vector() -> StickVector? { vec }
    /// The street direction the current push snapped to, or nil.
    func picked() -> Int? { pickedDir }
    /// Where the knob is drawn, as an offset from the stick's centre: the push, held to `KNOB_TRAVEL`.
    func knobOffset() -> (x: Double, y: Double) {
        guard let v = vec else { return (0, 0) }
        let k = v.len > KNOB_TRAVEL ? KNOB_TRAVEL / v.len : 1
        return (v.dx * k, v.dy * k)
    }
}
