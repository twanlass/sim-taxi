import Foundation
import simd

// game/taxifinder.js: the chip that offers to bring the camera back when the taxi is off screen.
// Not on the default path (main.js builds it only outside free driving, where the camera can leave
// the taxi); ported as its model for completeness.

private let SIZE = 44.0
private let CAR_RADIUS = 2.79
private let CAR_CENTRE_Y = 1.0
private let EDGE_SLACK = 14.0
private let SHOW_DELAY = 0.4

func isCarOffScreen(_ x: Double, _ y: Double, _ radius: Double, _ w: Double, _ h: Double, _ wasOff: Bool) -> Bool {
    let pad = wasOff ? radius : radius + EDGE_SLACK
    return x < -pad || x > w + pad || y < -pad || y > h + pad
}

final class TaxiFinder {
    let project: (Double, Double, Double) -> SIMD2<Double>
    let frame: () -> (w: Double, h: Double)
    let pixelsPerUnit: () -> Double
    let onTap: (() -> Void)?
    let size = SIZE
    /// The chip's picture: the taxi, occupied, turned -π/4, in an orthographic frame of half-height 2.85.
    private var off = false
    private var dwell = 0.0
    /// `is-on`: the chip is offering itself.
    private(set) var up = false

    init(project: @escaping (Double, Double, Double) -> SIMD2<Double>, frame: @escaping () -> (w: Double, h: Double),
         pixelsPerUnit: @escaping () -> Double, onTap: (() -> Void)? = nil) {
        self.project = project; self.frame = frame; self.pixelsPerUnit = pixelsPerUnit; self.onTap = onTap
    }
    func tap() { if up { onTap?() } }
    func update(_ dt: Double, _ taxiCar: Car?, _ armed: Bool = true) {
        guard armed, let taxiCar else {
            off = false
            dwell = 0
            up = false
            return
        }
        let p = project(taxiCar.x, CAR_CENTRE_Y, taxiCar.z)
        let f = frame()
        off = isCarOffScreen(p.x, p.y, CAR_RADIUS * pixelsPerUnit(), f.w, f.h, off)
        dwell = off ? dwell + dt : 0
        up = dwell >= SHOW_DELAY
    }
    func isUp() -> Bool { up }
}
