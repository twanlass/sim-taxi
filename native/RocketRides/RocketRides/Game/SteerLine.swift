import Foundation
import simd

// game/steerline.js: a debug overlay of three lines off the taxi's nose (the planned heading, the
// stick's raw direction, the street it has picked). Not on the default path (`?steerline`, and only
// outside free driving); ported as its model.

private let DIR_VEC: [(Double, Double)] = [(1, 0), (0, 1), (-1, 0), (0, -1)]
private let RAW_PX = 64.0
private let STREET_PX = 88.0
private let PLAN_PX = 48.0

final class SteerLine {
    struct Line { var show = false; var x1 = 0.0, y1 = 0.0, x2 = 0.0, y2 = 0.0 }
    let project: (Double, Double, Double) -> SIMD2<Double>
    /// A ground direction as a screen direction (main.js `toScreen`).
    let toScreen: (Double, Double) -> SIMD2<Double>
    let taxi: Car
    /// The stick's vector (dx, dy, len) or nil, and the heading it has picked.
    let stickVector: () -> (dx: Double, dy: Double, len: Double)?
    let stickPicked: () -> Int?
    let steerQueued: () -> Int?
    let canShow: () -> Bool
    private(set) var hidden = true
    /// Widths 4, 5 and 2; colours PALETTE.steerLinePlan / steerLineStreet / steerLineStick; round caps.
    private(set) var plan = Line(), street = Line(), raw = Line()
    /// The dot at the street line's end (r = 6), and the street line's opacity (1 picked, 0.5 queued).
    private(set) var tip: (show: Bool, cx: Double, cy: Double) = (false, 0, 0)
    private(set) var fade = 1.0

    init(project: @escaping (Double, Double, Double) -> SIMD2<Double>, toScreen: @escaping (Double, Double) -> SIMD2<Double>, taxi: Car,
         stickVector: @escaping () -> (dx: Double, dy: Double, len: Double)?, stickPicked: @escaping () -> Int?,
         steerQueued: @escaping () -> Int?, canShow: @escaping () -> Bool) {
        self.project = project; self.toScreen = toScreen; self.taxi = taxi; self.stickVector = stickVector
        self.stickPicked = stickPicked; self.steerQueued = steerQueued; self.canShow = canShow
    }
    private func draw(_ x0: Double, _ y0: Double, _ ux: Double, _ uy: Double, _ len: Double, _ show: Bool) -> Line {
        show ? Line(show: true, x1: x0, y1: y0, x2: x0 + ux * len, y2: y0 + uy * len) : Line()
    }
    func update() {
        if !canShow() {
            hidden = true
            return
        }
        hidden = false
        let fx = cos(taxi.yaw)
        let fz = -sin(taxi.yaw)
        let nose = project(taxi.x + fx * TAXI_TAILPIPE_BACK, 0.6, taxi.z + fz * TAXI_TAILPIPE_BACK)
        let next = taxi.state == "turn" ? taxi.dOut : taxi.route.first ?? taxi.d
        let s = toScreen(DIR_VEC[next].0, DIR_VEC[next].1)
        let h = hypot(s.x, s.y)
        let l = h != 0 ? h : 1
        plan = draw(nose.x, nose.y, s.x / l, s.y / l, PLAN_PX, true)
        let v = stickVector()
        let held = v != nil && v!.len > 0
        raw = draw(nose.x, nose.y, held ? v!.dx / v!.len : 0, held ? v!.dy / v!.len : 0, RAW_PX, held)
        let dir = stickPicked() ?? steerQueued()
        var ux = 0.0
        var uy = 0.0
        if let dir {
            let s = toScreen(DIR_VEC[dir].0, DIR_VEC[dir].1)
            let h = hypot(s.x, s.y)
            let l = h != 0 ? h : 1
            ux = s.x / l
            uy = s.y / l
        }
        street = draw(nose.x, nose.y, ux, uy, STREET_PX, dir != nil)
        fade = stickPicked() != nil ? 1 : 0.5
        tip = (dir != nil, nose.x + ux * STREET_PX, nose.y + uy * STREET_PX)
    }
}
