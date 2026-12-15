import Foundation
import simd

// game/robberyglow.js: the robbery's frame. Six soft blooms of red and blue spaced round the edge
// of the screen for as long as the getaway runs, trading colours on the siren's beat.
//
// The same light as SirenGlow put to the opposite use: that wash is a bearing; during a robbery
// four cop cars hunt from every side, so what the player needs told is which mode the game is in.
// Spots, not a band (an 0.85 band at 11Hz was far too much; six blooms leave most of the edge and
// all of the middle clear). Enveloped rather than switched: it rises over RISE when the robber gets
// in and falls over FALL after the drop-off.
//
// LOOK: on the web this is `#robbery-glow` (index.html L1799): fixed, full-screen,
// `mix-blend-mode: screen`, `hidden` while off, not shown in shot mode or on `body.game-over`, with
//   --rob-bloom-a: var(--rob-a) 0%, var(--rob-a2) 45%, transparent 100%   (and -b likewise)
//   radial-gradient(circle var(--rob-w) at 50% 0%, bloom-a), at 100% 28% bloom-b, at 100% 72% bloom-a,
//   at 50% 100% bloom-b, at 0% 72% bloom-a, at 0% 28% bloom-b.
// `style` below holds the five custom properties exactly as the web writes them. The rgba channel
// numbers are the web's own arithmetic on three's *linear* colours, written into CSS as they are.

final class RobberyGlow {
    /// Seconds to full strength once the event starts. Quick: the robber getting in is the hit.
    static let RISE = 0.8
    /// Seconds back to nothing after it ends. Slower: the cops standing down is a come-down.
    static let FALL = 1.2
    /// Peak alpha of the lit colour at a bloom's centre (six of them are on screen at once).
    static let PEAK = 0.5
    /// Each bloom's radius, as a fraction of the siren wash's (`RADIUS_FRAC`).
    static let DEPTH = 0.8

    private static func clamp01(_ t: Double) -> Double { t < 0 ? 0 : t > 1 ? 1 : t }

    /// The envelope, one step.
    static func stepLevel(_ level: Double, _ active: Bool, _ dt: Double) -> Double {
        clamp01(level + (active ? dt / RISE : -dt / FALL))
    }

    struct Side { var red: Double, blue: Double }
    /// The two alternating sets of blooms' red and blue alphas for this frame. `time` is the sim
    /// clock the cop cars' bars strobe on.
    static func frameWash(_ level: Double, _ time: Double) -> (a: Side, b: Side) {
        let s = PEAK * level
        let lit = sirenOn(time)
        let hot = s
        let dim = s * SirenGlow.SIREN_DIM
        return lit
            ? (Side(red: hot, blue: dim), Side(red: dim, blue: hot))
            : (Side(red: dim, blue: hot), Side(red: hot, blue: dim))
    }

    private let viewport: () -> (width: Double, height: Double)
    private let red = effectsColor(0xE24B3C)      // PALETTE.lightRed
    private let blue = effectsColor(0x4D9BFF)     // PALETTE.sirenBlue
    private(set) var level = 0.0
    /// `!el.hidden`.
    private(set) var visible = false
    /// `--rob-w` (px), `--rob-a`, `--rob-b`, `--rob-a2`, `--rob-b2` (rgba strings), as last written.
    private(set) var style: [String: String] = [:]
    /// The alphas behind the last frame it was up.
    private(set) var wash: (a: Side, b: Side) = (Side(red: 0, blue: 0), Side(red: 0, blue: 0))
    private var paintedA = "", paintedB = "", paintedA2 = "", paintedB2 = ""
    private var paintedW: Double? = nil

    /// `createRobberyGlow({ viewport })`, main.js L5478.
    init(viewport: @escaping () -> (width: Double, height: Double)) {
        self.viewport = viewport
    }

    // The two colours are additive under `screen`, so a side's colour is red and blue summed at
    // their own alphas: one rgba per side.
    private func mix(_ side: Side, _ falloff: Double = 1) -> String {
        let (r, b) = (side.red, side.blue)
        let alpha = min(1, max(r, b)) * falloff
        if alpha <= 0 { return "rgba(0,0,0,0)" }
        let k = 255 / alpha
        func ch(_ x: Double, _ y: Double) -> Int { Int(min(255, jsRound((x * r + y * b) * falloff * k))) }
        return "rgba(\(ch(red.x, blue.x)),\(ch(red.y, blue.y)),\(ch(red.z, blue.z)),\(effectsToFixed(alpha, 2)))"
    }

    /// main.js L10348: `robberyGlow.update(wallDt, robbery.state.alarmed && !gameOver, traffic.stats.time)`.
    /// Wall clock for the envelope (the crash's slow motion does not hold the frame up); the strobe
    /// stays on the sim clock.
    func update(_ dt: Double, _ active: Bool, _ time: Double) {
        level = RobberyGlow.stepLevel(level, active, dt)
        if level <= 0 {
            visible = false
            return
        }
        visible = true

        let (w, h) = viewport()
        let band = jsRound(min(w, h) * SirenGlow.RADIUS_FRAC * RobberyGlow.DEPTH)
        if band != paintedW {
            style["--rob-w"] = "\(Int(band))px"
            paintedW = band
        }

        wash = RobberyGlow.frameWash(level, time)
        // Each side as two stops, the edge and the 45% shoulder the siren wash's gradient has.
        let a = mix(wash.a)
        let b = mix(wash.b)
        let a2 = mix(wash.a, 0.45)
        let b2 = mix(wash.b, 0.45)
        if a != paintedA { style["--rob-a"] = a; paintedA = a }
        if b != paintedB { style["--rob-b"] = b; paintedB = b }
        if a2 != paintedA2 { style["--rob-a2"] = a2; paintedA2 = a2 }
        if b2 != paintedB2 { style["--rob-b2"] = b2; paintedB2 = b2 }
    }
}
