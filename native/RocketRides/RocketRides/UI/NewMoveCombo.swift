// The combo over a New Move card's clip (newmove.js `comboOverlay` and `playCombo`, index.html
// `.nm-overlay`): the HUD's combo meter at the top of the print reading 1x, and on the clip second
// the game would land the move, the count rolls a step and the purple word ("DRIFT 1.5X") rises off
// the taxi's roof. The state is Game/NewMove.swift's `combo` (traced with the card's keys); this is
// how it is drawn. Its own ObservableObject, fed only when the state changes (a landing, the loop),
// with the motion between run off a TimelineView, so the HUD's model never publishes per frame.
//
// The meter is the HUD's `.combo-meter` (main.js `updateComboTag`, which the app does not draw in
// play: on the default path it rides the hidden fuel gauge), so its pieces are here: the flame is
// Loco's own tongue (`tongueOutline` in game/locoflame.js) as three nested paths flipped through
// four frames at the plume's 16 fps; the count rolls in from below with an overshoot as the old one
// slides out of the top; and a landing flares the flame.
import SwiftUI
import UIKit

/// What the card's overlay shows (`NewMove.ComboView`, plus when the last landing happened).
final class NewMoveComboLive: ObservableObject {
    struct State: Equatable {
        var on = false
        var text = "1"
        var flameSize = 1.0
        /// Landings so far: each one rolls the count and flares the flame.
        var rolls = 0
        /// The count before the last roll, sliding out of the top.
        var leaving: String? = nil
        var word: String? = nil
        var wordAt = CGPoint(x: 0.5, y: 0.5)
        /// The clip is held (`-newmove name,t`): the word stays risen instead of fading.
        var held = false
    }
    @Published var state = State()
    /// Wall time of the last landing, for the roll, the flare and the word's rise.
    var landedAt = Date.distantPast
}

/// The overlay, the clip's own size, clipped to it (`.nm-overlay { overflow: hidden }`).
struct NewMoveComboOverlay: View {
    @ObservedObject var live: NewMoveComboLive
    var size: CGSize

    var body: some View {
        let s = live.state
        if s.on {
            TimelineView(.animation) { ctx in
                let ms = ctx.date.timeIntervalSince(live.landedAt) * 1000
                ZStack(alignment: .topLeading) {
                    // `.nm-meter`: top 6, centred, at 0.8 from its top edge.
                    ComboMeterLook(state: s, ms: ms, now: ctx.date)
                        .scaleEffect(0.8, anchor: .top)
                        .position(x: size.width / 2, y: 6 + ComboMeterLook.HEIGHT / 2)
                    if let word = s.word { wordView(word, s, ms) }
                }
                .frame(width: size.width, height: size.height, alignment: .topLeading)
            }
            .frame(width: size.width, height: size.height)
            .clipped()
            .allowsHitTesting(false)
        }
    }

    /// newmove.js `MIN_RISE_ROOM`: the meter plus the word's 44 px rise.
    private static let MIN_RISE_ROOM = 76.0
    private static let WORD_SIZE: CGFloat = 16          // `.nm-overlay .earning`: the meter's 0.8
    private static let RISE_MS = 1400.0                 // main.js LABEL_RISE_MS

    @ViewBuilder private func wordView(_ word: String, _ s: NewMoveComboLive.State, _ ms: Double) -> some View {
        let text = word.uppercased()
        let tracking = 0.04 * NewMoveComboOverlay.WORD_SIZE
        // Kept whole inside the print and clear of the meter (`playCombo`).
        let w = (text as NSString).size(withAttributes: [.font: GameFont.ui(NewMoveComboOverlay.WORD_SIZE, 700),
                                                          .kern: tracking]).width
        let half = w / 2 + 4
        let x = min(size.width - half, max(half, s.wordAt.x * size.width))
        let y = min(size.height - 14, max(NewMoveComboOverlay.MIN_RISE_ROOM, s.wordAt.y * size.height))
        // The whole run bent by cubic-bezier(0.22, 1, 0.36, 1); held for a still, half-way through
        // the eased run (risen, not yet fading).
        let p = ms / NewMoveComboOverlay.RISE_MS
        let e = s.held ? 0.5 : CubicBezier.rise(min(1, max(0, p)))
        if s.held || p < 1 {
            StrokedText(text: text, size: NewMoveComboOverlay.WORD_SIZE, weight: 700, fill: Color(hex: UIPalette.combo),
                        width: 3.5, tracking: tracking)
                .scaleEffect(Keyframes.linear(e, [(0, 0.8), (0.3, 1.06), (0.75, 1), (1, 1)]))
                .opacity(Keyframes.linear(e, [(0, 0), (0.3, 1), (0.75, 1), (1, 0)]))
                .position(x: x, y: y + Keyframes.linear(e, [(0, 4), (0.3, -26), (0.75, -34), (1, -44)]))
        }
    }
}

/// `.combo-meter`: the flame, then the count in its roll, side by side, centred on each other.
struct ComboMeterLook: View {
    var state: NewMoveComboLive.State
    /// Milliseconds since the last landing.
    var ms: Double
    var now: Date
    static let HEIGHT: CGFloat = 30
    private static let FONT: CGFloat = 24

    var body: some View {
        HStack(spacing: 1) {
            flame
            ZStack(alignment: .leading) {
                if let leaving = state.leaving, ms < 280 { count(leaving, leaving: true) }
                count(state.text, leaving: false)
            }
            // `.combo-roll { min-width: 2.2em }`
            .frame(minWidth: 2.2 * ComboMeterLook.FONT, alignment: .leading)
        }
        .frame(height: ComboMeterLook.HEIGHT)
    }

    /// `.combo-flame`: 40 × 30, scaled from its right end by `--flame-size`, flared on a landing.
    private var flame: some View {
        let frame = Int((now.timeIntervalSinceReferenceDate / FLAME_FRAME_TIME).rounded(.down)) % FLAME_FRAMES
        let size = state.flameSize
        // `combo-flare`: 1.6 × the size back to it over 0.45 s, cubic-bezier(0.22, 1, 0.36, 1).
        let flare = state.rolls > 0 && ms < 450 ? 1 + 0.6 * (1 - CubicBezier.rise(ms / 450)) : 1
        return ZStack {
            ForEach(0..<3, id: \.self) { layer in
                ComboFlameShape(frame: frame, layer: layer).fill(Color(hex: ComboMeterLook.FLAME[layer]))
            }
        }
        .frame(width: 40, height: 30)
        .shadow(color: Color(hex: ComboMeterLook.FLAME[0]), radius: 2)      // drop-shadow(0 0 4px outer)
        .scaleEffect(size * flare, anchor: .trailing)
    }

    /// PALETTE.locoFlameOuter, Mid, Core (main.js COMBO_FLAME).
    static let FLAME: [UInt32] = [0xFF5D18, 0xFF9E12, 0xFFF6D8]

    /// `.combo-count`: the number and its "x", each bouncing in from below on a roll (the "x" 70 ms
    /// behind), or the old count sliding up and out (`combo-count-out`, 0.28 s ease-in).
    @ViewBuilder private func count(_ text: String, leaving: Bool) -> some View {
        let font = Font.game(ComboMeterLook.FONT, 700)
        let h = ComboMeterLook.FONT
        if leaving {
            let k = CubicBezier.easeIn(ms / 280)
            HStack(spacing: 0) { Text(text); Text("x") }
                .font(font).foregroundColor(.white).fixedSize()
                .offset(y: -1.1 * h * k).opacity(1 - k)
        } else {
            let rolling = state.rolls > 0 && state.leaving != nil
            HStack(spacing: 0) {
                Text(text).modifier(CountIn(ms: rolling ? ms : .infinity, h: h))
                Text("x").modifier(CountIn(ms: rolling ? ms - 70 : .infinity, h: h))
            }
            .font(font).foregroundColor(.white).fixedSize()
        }
    }
}

/// `combo-count-in`: 0.5 s on cubic-bezier(0.34, 1.7, 0.64, 1), from 110% below at 0.8 and clear.
private struct CountIn: ViewModifier {
    var ms: Double
    var h: CGFloat
    static let curve = CubicBezier(x1: 0.34, y1: 1.7, x2: 0.64, y2: 1)
    func body(content: Content) -> some View {
        // `backwards` fill: before its delay a span sits at the 0% frame.
        let p = ms.isInfinite ? 1 : CountIn.curve(min(1, max(0, ms / 500)))
        return content
            .offset(y: 1.1 * h * (1 - p))
            .scaleEffect(0.8 + 0.2 * p)
            .opacity(min(1, max(0, p)))
    }
}

/// One tongue of the combo flame (main.js `comboFlameSvg`): `tongueOutline(phase)` for frame `frame`,
/// its u running right to left so the pipe end sits against the number, layer `layer`'s (length,
/// width) fraction of the outer one, in the view box `0 -0.9 3 1.8` stretched to the frame.
struct ComboFlameShape: Shape {
    var frame: Int
    var layer: Int

    func path(in rect: CGRect) -> Path {
        let phase = Double(frame) / Double(FLAME_FRAMES) * 2 * .pi
        let (len, wide) = FLAME_LAYER_SCALES[layer]
        let W = 0.9
        var p = Path()
        for (i, (u, y)) in ComboFlameShape.outline(phase).enumerated() {
            let vx = FLAME_LEN * (1 - u * len), vy = y * wide
            let pt = CGPoint(x: rect.minX + vx / FLAME_LEN * rect.width, y: rect.minY + (vy + W) / (2 * W) * rect.height)
            if i == 0 { p.move(to: pt) } else { p.addLine(to: pt) }
        }
        p.closeSubpath()
        return p
    }

    // game/locoflame.js: HALF_W, SWAY, RUFFLE, SECTIONS, `halfWidth`, `tongueOutline`.
    private static let HALF_W = 0.5, SWAY = 0.30, RUFFLE = 0.16, SECTIONS = 10
    private static func halfWidth(_ u: Double) -> Double {
        HALF_W * pow(1 - u, 0.55) * (0.62 + 0.38 * sin(Double.pi * u.squareRoot()))
    }
    /// The silhouette's points, (u along, y across), one edge out and the other back.
    static func outline(_ phase: Double) -> [(Double, Double)] {
        let sections = SECTIONS * 2
        func edge(_ u: Double, _ side: Double) -> Double {
            SWAY * u * sin(u * 2.4 + phase) + side * halfWidth(u) * (1 + RUFFLE * sin(u * 5.5 + phase * 1.7 + side))
        }
        var pts: [(Double, Double)] = []
        for i in 0...sections { let u = Double(i) / Double(sections); pts.append((u, edge(u, -1))) }
        for i in stride(from: sections - 1, through: 0, by: -1) { let u = Double(i) / Double(sections); pts.append((u, edge(u, 1))) }
        return pts
    }
}
