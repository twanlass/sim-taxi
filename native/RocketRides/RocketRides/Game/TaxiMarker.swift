import Foundation
import simd

// game/taximarker.js: the small triangle that hangs over the taxi while no rider is aboard. The
// web draws it as a DOM element; this is its model: whether it shows and where its top-left sits,
// in viewport points. The UI draws the shape.

private let GAP_PX = 22.0
private let W = 18.0
private let H = 15.0
let MARKER_OUTLINE_PX = 1.5         // game/camera.js
private let STROKE = MARKER_OUTLINE_PX

final class TaxiMarker {
    /// World units up from the road: the drawn taxi's roof is ~2.0.
    static let ROOF_Y = 2.2
    /// main.js `projectToScreen(x, y, z)`: a world point in viewport points.
    let project: (Double, Double, Double) -> SIMD2<Double>
    let taxi: Car
    /// The shape, for the UI: a triangle (pad, pad) (pad + W, pad) (pad + W / 2, pad + H) inside a
    /// `size` box, filled `fill`, stroked `stroke` at `strokeWidth` with round joins.
    let pad = STROKE
    let size = SIMD2<Double>(W + STROKE * 2, H + STROKE * 2)
    let points: [SIMD2<Double>] = [SIMD2(STROKE, STROKE), SIMD2(STROKE + W, STROKE), SIMD2(STROKE + W / 2, STROKE + H)]
    let fill: String
    let stroke: String
    let strokeWidth = STROKE
    /// The web's `is-on` class (the stylesheet fades it in and out).
    private(set) var on = false
    /// The element's translate, in viewport points (the web prints it to one decimal).
    private(set) var x = 0.0
    private(set) var y = 0.0

    init(project: @escaping (Double, Double, Double) -> SIMD2<Double>, taxi: Car,
         fill: String = OpeningData.shared.taxiBody, stroke: String = OpeningData.shared.taxiTrim) {
        self.project = project; self.taxi = taxi; self.fill = fill; self.stroke = stroke
    }

    /// main.js L10301: `show` = `!fares.carrying() && !getaway() && !hudAway && !gameOver`.
    func update(_ show: Bool) {
        if show != on { on = show }
        let p = project(taxi.x, TaxiMarker.ROOF_Y + taxi.headroom, taxi.z)
        x = p.x - size.x / 2
        y = p.y - GAP_PX - size.y
    }
}
