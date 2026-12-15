import Foundation

// game/hitcue.js: the damage cue (a chip over the taxi and/or a red edge). Constructed by main.js
// (L4129) with `hitCueMode(params)`, which is off unless `?hitcue=` asks: on the default path
// `hit`, `update` and `clear` do nothing. The model is here so the HUD can draw it if it is ever
// switched on; the DOM writes are described, not ported.

private let CHIP_POP = 0.12
private let CHIP_DRAIN_AT = 0.28
private let CHIP_DRAIN = 0.35
private let CHIP_HOLD = 1.2
private let CHIP_FADE = 0.35
private let CHIP_Y = 3.4
private let EDGE_HOLD = 0.08
private let CUE_EDGE_FADE = 0.9
func edgeStrength(_ damage: Double, _ hpFraction: Double) -> Double {
    let s = 0.3 + 0.35 * min(1, damage / 60) + 0.35 * (1 - hpFraction)
    return max(0, min(1, s))
}
private func hitEase(_ t: Double) -> Double { 1 - (1 - t) * (1 - t) }
private func hitClamp01(_ t: Double) -> Double { t < 0 ? 0 : t > 1 ? 1 : t }

final class HitCue {
    struct Mode {
        var chip = false; var edge = false
        /// hitcue.js `hitCueMode(params)`.
        init(chip: Bool = false, edge: Bool = false) { self.chip = chip; self.edge = edge }
        init(arg: String?) { chip = arg == "chip" || arg == "both"; edge = arg == "edge" || arg == "both" }
    }
    struct Chip { var t = Double.infinity, before = 1.0, after = 1.0, x = 0.0, z = 0.0 }
    struct Edge { var t = Double.infinity, strength = 0.0 }
    /// What the HUD would draw this frame: the chip's anchor (world, at CHIP_Y), scale, opacity,
    /// fill and trailing "lost" widths (0...1), whether it is low; and the edge's alpha.
    struct Drawn {
        var chipShown = false, chipLow = false
        var chipAt = (x: 0.0, y: CHIP_Y, z: 0.0), chipScale = 0.6, chipOpacity = 0.0, fill = 1.0, lost = 1.0
        var edge = 0.0
    }
    let mode: Mode
    let maxHp: Double, lowAt: Double, midAt: Double
    private(set) var c = Chip()
    private(set) var e = Edge()
    private(set) var drawn = Drawn()

    /// main.js L4129: `maxHp: TAXI_HP, lowAt: SMOKE_FRACTION, midAt: BOOT_FRACTION`.
    init(mode: Mode = Mode(), maxHp: Double, lowAt: Double, midAt: Double) {
        self.mode = mode; self.maxHp = maxHp; self.lowAt = lowAt; self.midAt = midAt
    }
    private func fadeOf(_ t: Double) -> Double { t <= EDGE_HOLD ? 1 : 1 - hitClamp01((t - EDGE_HOLD) / CUE_EDGE_FADE) }

    func hit(damage: Double, hp: Double, taxiX: Double, taxiZ: Double) {
        if !mode.chip && !mode.edge { return }
        let after = hitClamp01(hp / maxHp)
        let before = hitClamp01((hp + damage) / maxHp)
        if mode.chip {
            c.before = before; c.after = after; c.t = 0; c.x = taxiX; c.z = taxiZ
            drawn.chipShown = true
            drawn.chipLow = after <= lowAt
        }
        if mode.edge {
            e.strength = max(e.strength * fadeOf(e.t), edgeStrength(damage, after))
            e.t = 0
        }
    }
    func update(_ dt: Double, taxi: (x: Double, z: Double)?) {
        if mode.chip && c.t < CHIP_HOLD + CHIP_FADE {
            c.t += dt
            if let taxi { c.x = taxi.x; c.z = taxi.z }
            let pop = hitEase(hitClamp01(c.t / CHIP_POP))
            let fade = 1 - hitClamp01((c.t - CHIP_HOLD) / CHIP_FADE)
            let drain = hitEase(hitClamp01((c.t - CHIP_DRAIN_AT) / CHIP_DRAIN))
            // LOOK: #hit-chip .hit-chip is placed at project(c.x, CHIP_Y, c.z) with
            // translate(-50%, -100%) scale(0.6 + 0.4 * pop), opacity pop * fade; .hit-chip-fill
            // is `after` wide, .hit-chip-lost `before + (after - before) * drain`; ticks at lowAt
            // and midAt.
            drawn.chipAt = (c.x, CHIP_Y, c.z)
            drawn.chipScale = 0.6 + 0.4 * pop
            drawn.chipOpacity = pop * fade
            drawn.fill = c.after
            drawn.lost = c.before + (c.after - c.before) * drain
            if c.t >= CHIP_HOLD + CHIP_FADE { drawn.chipShown = false }
        }
        if mode.edge && e.t < EDGE_HOLD + CUE_EDGE_FADE {
            e.t += dt
            // LOOK: #hit-edge's `--hit-a` custom property (a red vignette's alpha).
            drawn.edge = e.strength * fadeOf(e.t)
            if e.t >= EDGE_HOLD + CUE_EDGE_FADE {
                e.strength = 0
                drawn.edge = 0
            }
        }
    }
    func clear() {
        c.t = .infinity
        e.t = .infinity
        e.strength = 0
        drawn.chipShown = false
        drawn.edge = 0
    }
}
