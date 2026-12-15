import Foundation
import simd

// game/sirenglow.js: the off-screen police warning. Red and blue washing in over the viewport edge
// the cruiser is coming from, strobing in step with its own light bar and fading out as it comes
// into frame.
//
// It is on exactly when the light bar is on (`state.lit` gates both). On patrol the bar swings
// slowly between red and blue and so does this, softer; once it gives chase both strobe hard. The
// strobe comes off `sirenOn()` rather than a clock of its own, so the wash and the bar cannot drift.
//
// LOOK: on the web this is one fixed full-screen div, `#siren-glow`, `mix-blend-mode: screen`,
// `hidden` whenever it is off, with two radial gradients centred on the point where the cruiser
// crosses the frame edge (index.html L1770):
//   radial-gradient(circle var(--siren-r) at var(--siren-x) var(--siren-y),
//     rgba(226, 75, 60, var(--siren-red)) 0%, rgba(226, 75, 60, calc(var(--siren-red) * 0.45)) 45%, rgba(226, 75, 60, 0) 100%),
//   the same in rgba(77, 155, 255, var(--siren-blue)).
// It is not shown in shot mode or once the run is over (`body.game-over`). `style` below holds the
// five custom properties exactly as the web writes them; `wash` the numbers behind them.

/// The cruiser as the wash reads it: sim/police.js's published state and its group's position.
struct SirenGlowCruiser {
    var lit: Bool
    var chasing: Bool
    var flash: Double
    /// The cruiser dissolving on or off the map edge; `nil` reads as 1 (`state.fade ?? 1`).
    var fade: Double?
    var position: SIMD3<Double>
}
extension SirenGlowCruiser {
    init(_ police: Police) {
        self.init(lit: police.state.lit, chasing: police.state.chasing, flash: police.state.flash,
                  fade: police.state.fade, position: police.position)
    }
}

final class SirenGlow {
    /// How far out the cruiser has to be before any glow shows, as a fraction of the half-frame.
    static let FADE_ON = 0.88
    /// ...and where the wash reaches full strength: the cruiser crosses this band in about half a second.
    static let FADE_FULL = 1.30
    // Proximity, in world units: full strength inside two blocks, easing back to the floor at six.
    static let GLOW_NEAR = 40.0
    static let GLOW_FAR = 120.0
    // Never all the way down: a cruiser across the city is still one the player wants to know about.
    static let GLOW_FLOOR = 0.35
    // The off colour keeps a low glow: 14/90 is the ratio lightBar() runs its two point lights at.
    static let SIREN_DIM = 14.0 / 90
    /// A patrolling cruiser's wash, as a share of a chasing one's.
    static let PATROL_WASH = 0.6
    // Radius of the bloom, as a fraction of the short side of the viewport.
    static let RADIUS_FRAC = 0.42

    private static func clamp01(_ t: Double) -> Double { t < 0 ? 0 : t > 1 ? 1 : t }

    struct Edge { var x: Double, y: Double, radius: Double, strength: Double }
    struct Wash { var x: Double, y: Double, radius: Double, red: Double, blue: Double }

    /// Where the wash sits and how hard it burns, from the cruiser's projected screen position.
    /// `sx, sy` in CSS pixels, `w, h` the frame being drawn, `distance` world units taxi to cruiser.
    static func edgeGlow(_ sx: Double, _ sy: Double, _ w: Double, _ h: Double, _ distance: Double) -> Edge? {
        let cx = w / 2
        let cy = h / 2
        if !(cx > 0 && cy > 0) { return nil }

        let dx = sx - cx
        let dy = sy - cy

        // How far out, as a fraction of the half-frame in whichever axis it leaves by: the max
        // rather than the length, so 1.0 means "on the frame edge" for every bearing.
        let q = max(abs(dx) / cx, abs(dy) / cy)
        let out = clamp01((q - FADE_ON) / (FADE_FULL - FADE_ON))
        if out <= 0 { return nil }

        let near = clamp01((GLOW_FAR - distance) / (GLOW_FAR - GLOW_NEAR))
        let strength = out * (GLOW_FLOOR + (1 - GLOW_FLOOR) * near)
        if strength <= 0 { return nil }

        // Walk out from the centre of the frame along the bearing until it meets the frame's edge.
        let scale = min(abs(dx) > 1e-6 ? cx / abs(dx) : Double.infinity,
                        abs(dy) > 1e-6 ? cy / abs(dy) : Double.infinity)

        return Edge(x: cx + dx * scale, y: cy + dy * scale, radius: min(w, h) * RADIUS_FRAC, strength: strength)
    }

    /// The whole rule: the light-bar gate, the geometry above, and the strobe.
    static func sirenWash(_ state: SirenGlowCruiser?, _ sx: Double, _ sy: Double, _ w: Double, _ h: Double, _ distance: Double) -> Wash? {
        // Unlit is a cruiser between runs, with its own bar dark.
        guard let state, state.lit else { return nil }

        guard let glow = edgeGlow(sx, sy, w, h, distance) else { return nil }

        // On patrol, the bar's slow swing, softer than a chase.
        if !state.chasing {
            let red = patrolSwing(state.flash)
            let s = glow.strength * PATROL_WASH * (state.fade ?? 1)
            return Wash(x: glow.x, y: glow.y, radius: glow.radius,
                        red: s * (SIREN_DIM + (1 - SIREN_DIM) * red),
                        blue: s * (SIREN_DIM + (1 - SIREN_DIM) * (1 - red)))
        }
        let lit = sirenOn(state.flash, true)
        return Wash(x: glow.x, y: glow.y, radius: glow.radius,
                    red: glow.strength * (lit ? 1 : SIREN_DIM),
                    blue: glow.strength * (lit ? SIREN_DIM : 1))
    }

    private let camera: CityCamera
    private let viewport: () -> (width: Double, height: Double)

    /// `!el.hidden`.
    private(set) var visible = false
    /// The wash behind the last frame it was up (kept, like the element's properties, while hidden).
    private(set) var wash: Wash? = nil
    /// `--siren-x`, `--siren-y`, `--siren-r` (px) and `--siren-red`, `--siren-blue`, as last written.
    private(set) var style: [String: String] = [:]
    // Last values written: one style write per property that moved by 0.01 or more.
    private var paintedX: Double? = nil
    private var paintedY: Double? = nil
    private var paintedR: Double? = nil
    private var paintedRed: Double? = nil
    private var paintedBlue: Double? = nil

    /// `createSirenGlow({ camera, viewport })` (main.js L5464): the play camera, and the frame the
    /// renderer is actually drawing.
    init(camera: CityCamera, viewport: @escaping () -> (width: Double, height: Double)) {
        self.camera = camera
        self.viewport = viewport
    }

    private func writeVar(_ name: String, _ value: Double, _ painted: Double?, _ unit: String = "") -> Double {
        if let painted, abs(value - painted) < 0.01 { return painted }
        style[name] = effectsToFixed(value, 2) + unit
        return value
    }

    /// main.js L10345, after the police update: `sirenGlow.update(nearestLitCruiser(), traffic.taxi)`.
    /// `police` is the nearest cruiser with its bar up (or the first cruiser when none is).
    func update(_ police: SirenGlowCruiser?, _ taxi: XZ?) {
        guard let police, let taxi else {
            visible = false
            return
        }

        let (w, h) = viewport()
        let car = police.position
        let projected = camera.project(car)

        let found = SirenGlow.sirenWash(police,
                                        (projected.x * 0.5 + 0.5) * w,
                                        (-projected.y * 0.5 + 0.5) * h,
                                        w, h,
                                        jsHypot(taxi.x - car.x, taxi.z - car.z))
        guard let found else {
            visible = false
            return
        }
        visible = true
        wash = found

        paintedX = writeVar("--siren-x", found.x, paintedX, "px")
        paintedY = writeVar("--siren-y", found.y, paintedY, "px")
        paintedR = writeVar("--siren-r", found.radius, paintedR, "px")
        paintedRed = writeVar("--siren-red", found.red, paintedRed)
        paintedBlue = writeVar("--siren-blue", found.blue, paintedBlue)
    }
}
