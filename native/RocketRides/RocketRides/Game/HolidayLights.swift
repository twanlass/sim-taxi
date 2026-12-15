import Foundation
import simd

// game/holidaylights.js, the part that moves: the twinkle and the star. Snow Day only (Story's
// Sunday; `createHolidayLights` at main.js L2296).
//
// Everything else in the file is static geometry built once from the city (the bulbs along 85% of
// the flat roofs, the corner drops, the shopfront rings, the bulbs on the tree crowns, the fir's
// spiral and star, the garland tufts and wreaths): instanced meshes the bake/kit carries on a
// Snow Day, under the group `holiday-lights`. Its meshes: `holiday-bulbs-0`, `holiday-bulbs-1`
// (the two sets the bulbs are dealt into alternately, unlit, in the bloom as `pod`),
// `holiday-garland`, `holiday-wreaths` (lit props, out of the snow cover) and the star.

/// Seconds for one set to fade out and back while the other does the opposite.
private let TWINKLE = 1.7

final class HolidayLights {
    private var t = 0.0
    /// `meshes[i].material.color.setScalar(...)`: the two bulb meshes' colour, a grey scalar each
    /// that multiplies the per-instance colours. LOOK: the kit's `tint` on the two bulb meshes.
    private(set) var tint = SIMD2<Double>(1, 1)
    /// `star.rotation.y`.
    private(set) var starYaw = 0.0

    func update(_ dt: Double) {
        t += dt
        let w = 0.5 + 0.5 * sin((t / TWINKLE) * Double.pi * 2)
        tint = SIMD2(0.55 + 0.45 * w, 0.55 + 0.45 * (1 - w))
        starYaw = t * 0.6
    }
}
