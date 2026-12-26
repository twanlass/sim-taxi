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
/// `STICK_FEEL`: the same two for the stick that lands under the thumb.
let STICK_FEEL = (travel: 48.0, dead: 8.0)
/// `STICK_MODES`: how the stick is held, and the first is the default. `float`: the centre is where
/// the thumb came down. `follow`: it trails the thumb past the rim too. `classic`: the drawn centre.
enum StickMode: String, CaseIterable { case float, follow, classic }
/// `TAP_S`: a press on the zone round the stick let go sooner than this, never having steered, was a
/// tap on the city.
let STICK_TAP_S = 0.3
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

/// Where a centre at (`cx`, `cy`) goes with the thumb at (`x`, `y`): towed along `travel` behind it.
func followCentre(_ cx: Double, _ cy: Double, _ x: Double, _ y: Double, _ travel: Double) -> (cx: Double, cy: Double) {
    let dx = x - cx, dy = y - cy
    let len = jsHypot(dx, dy)
    if len <= travel { return (cx, cy) }
    let k = (len - travel) / len
    return (cx + dx * k, cy + dy * k)
}

/// A push on a stick with this `travel` and `dead` zone, in the classic stick's units: under
/// `DEAD_ZONE` long inside the dead zone, then growing from there to `KNOB_TRAVEL` at the rim.
func stickPush(_ dx: Double, _ dy: Double, travel: Double, dead: Double) -> StickVector {
    let raw = jsHypot(dx, dy)
    if raw == 0 { return StickVector(dx: 0, dy: 0, len: 0) }
    let len = raw < dead
        ? raw / dead * DEAD_ZONE * 0.999
        : max(DEAD_ZONE, min(1, (raw - dead) / max(1, travel - dead)) * KNOB_TRAVEL)
    return StickVector(dx: dx / raw * len, dy: dy / raw * len, len: len)
}

final class Joystick {
    private let toScreen: (Double, Double) -> ScreenXY
    /// `onPush(picked, pushed)`: the street the push snapped to (or nil), and whether it is past the dead zone.
    private let onPush: (Int?, Bool) -> Void
    /// The direction that is "back" for the taxi now, never picked (free driving passes it too).
    private let back: () -> Int?
    /// How it is held, read as the thumb comes down.
    private let mode: () -> StickMode
    private var press: (id: Int, mode: StickMode, homeX: Double, homeY: Double, cx: Double, cy: Double)? = nil
    /// The thumb off the centre, in points, for the drawing.
    private var thumb = (x: 0.0, y: 0.0)
    private var pickedDir: Int? = nil
    private var vec: StickVector? = nil

    /// `createJoystick`.
    init(toScreen: @escaping (Double, Double) -> ScreenXY, onPush: @escaping (Int?, Bool) -> Void = { _, _ in },
         back: @escaping () -> Int? = { nil }, mode: @escaping () -> StickMode = { .classic }) {
        self.toScreen = toScreen; self.onPush = onPush; self.back = back; self.mode = mode
    }

    private func read(_ px: Double, _ py: Double) {
        guard var press else { return }
        if press.mode == .follow {
            (press.cx, press.cy) = followCentre(press.cx, press.cy, px, py, STICK_FEEL.travel)
            self.press = press
        }
        let dx = px - press.cx
        let dy = py - press.cy
        thumb = (dx, dy)
        let v = press.mode == .classic ? StickVector(dx: dx, dy: dy, len: jsHypot(dx, dy))
            : stickPush(dx, dy, travel: STICK_FEEL.travel, dead: STICK_FEEL.dead)
        vec = v
        let len = v.len
        pickedDir = len >= DEAD_ZONE ? snapStick(dx, dy, toScreen, exclude: back(), prev: pickedDir) : nil
        onPush(pickedDir, len >= DEAD_ZONE)
    }

    /// `pointerdown`: a touch `id` went down at (`x`, `y`) on a stick whose centre is (`cx`, `cy`).
    /// A touch that is not the primary one is ignored while another holds the stick (false).
    @discardableResult
    func press(id: Int, x: Double, y: Double, centreX cx: Double, centreY cy: Double, isPrimary: Bool = false) -> Bool {
        if !isPrimary && press != nil { return false }
        let how = mode()
        press = (id, how, cx, cy, how == .classic ? cx : x, how == .classic ? cy : y)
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
    /// The push while held, in the classic stick's px, else nil: past the dead zone once `len`
    /// reaches `DEAD_ZONE`.
    func vector() -> StickVector? { vec }
    /// The street direction the current push snapped to, or nil.
    func picked() -> Int? { pickedDir }
    /// Where the well is drawn, as an offset from the drawn centre: where the thumb landed.
    func wellOffset() -> (x: Double, y: Double) {
        guard let press else { return (0, 0) }
        return (press.cx - press.homeX, press.cy - press.homeY)
    }
    /// Where the knob is drawn, as an offset from the drawn centre: the well's, and the thumb held to the rim.
    func knobOffset() -> (x: Double, y: Double) {
        guard let press else { return (0, 0) }
        let travel = press.mode == .classic ? KNOB_TRAVEL : STICK_FEEL.travel
        let len = jsHypot(thumb.x, thumb.y)
        let k = len > travel ? travel / len : 1
        let w = wellOffset()
        return (w.x + thumb.x * k, w.y + thumb.y * k)
    }
}
