// The start of a timed shift (index.html `#shift-start`; the beats and the rules are
// Game/ShiftStart.swift): black, "Next: Shift 3", the fares it needs and its clock, and the HUD's own
// shift bar big under them, which then flies up into its slot.
import SwiftUI

/// Off every HUD view but its own, since it changes on each frame it is up (as `ShiftDoneLive`).
final class ShiftStartLive: ObservableObject {
    @Published var card: ShiftStart.Card? = nil
}

/// Takes no touches, so the thumbs stay on the stick and the pedals; a tap is only listened for
/// (`GameUIActions.touchDown`). Under the pause menu it stands aside, as `ShiftDoneView`.
struct ShiftStartView: View {
    @ObservedObject var live: ShiftStartLive
    var paused: Bool
    var layout: HUDLayout

    /// `.shift-done-label`'s 17px on a line of 1.2.
    private static let LABEL_LINE: CGFloat = 20.4

    /// A shift starts with no alarm on.
    private static let CALM = ShiftMeterLive()

    var body: some View {
        if let card = live.card, !paused {
            let ms = card.ms
            let vw = layout.size.width, vh = layout.size.height
            let still = UIAccessibility.isReduceMotionEnabled
            let titleIn = CubicBezier.pop(min(1, max(0, (ms - ShiftStartBeats.blackAt) / 400)))
            let statsIn = CubicBezier.easeOut((ms - (ShiftStartBeats.countAt - 120)) / 250)
            let titleSize = min(84, max(36, min(0.10 * vw, 0.17 * vh)))
            let numSize = min(64, max(36, min(0.09 * vw, 0.14 * vh)))
            let gap = min(44, max(20, 0.06 * vh))
            let berth = CGSize(width: min(0.64 * vw, 420), height: min(72, max(44, 0.14 * vh)))
            // Every line has a set height, so where the bar waits is arithmetic, not a measurement.
            let words = titleSize + gap + numSize + 6 + ShiftStartView.LABEL_LINE
            let top = (vh - words - gap - berth.height) / 2
            ZStack {
                Color.black.opacity(1 - shiftStartScale(ms))
                VStack(spacing: gap) {
                    Text("Next: Shift \(card.shift)")
                        .font(.game(titleSize, 700)).tracking(-0.01 * titleSize).foregroundColor(.white)
                        .lineLimit(1).minimumScaleFactor(0.5).padding(.horizontal, 16)
                        .frame(height: titleSize)
                        .scaleEffect(still ? 1 : 0.8 + 0.2 * titleIn)
                        .opacity(min(1, max(0, titleIn)))
                    HStack(spacing: min(88, max(36, 0.09 * vw))) {
                        stat("\(shiftStartCount(ms, card.quota))", card.quota == 1 ? "fare needed" : "fares needed", numSize)
                        stat(formatRunTime(Double(card.seconds)), "on the clock", numSize)
                    }
                    .offset(y: still ? 0 : 12 * (1 - statsIn))
                    .opacity(statsIn)
                }
                .opacity(shiftStartWords(ms))
                .position(x: vw / 2, y: top + words / 2)
                meter(card, berth: CGPoint(x: vw / 2, y: top + words + gap + berth.height / 2), width: berth.width)
            }
            .frame(width: vw, height: vh)
            .allowsHitTesting(false)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Next: Shift \(card.shift). \(card.quota) \(card.quota == 1 ? "fare" : "fares") needed in \(formatRunTime(Double(card.seconds))).")
        }
    }

    private func stat(_ value: String, _ label: String, _ size: CGFloat) -> some View {
        VStack(spacing: 6) {
            Text(value).font(.game(size, 700, tabular: true)).foregroundColor(Color(hex: UIPalette.taxiBody))
                .fixedSize().frame(height: size)
            Text(label).font(.game(17, 500)).foregroundColor(.white.opacity(0.75))
                .fixedSize().frame(height: ShiftStartView.LABEL_LINE)
        }
    }

    /// The bar on its way from `berth` to the HUD's slot (HUDView's own `position`), so handing over to
    /// the real one moves nothing.
    private func meter(_ card: ShiftStart.Card, berth: CGPoint, width: CGFloat) -> some View {
        let ms = card.ms
        let away = CGFloat(1 - shiftStartFlight(ms))
        let k = 1 + (width / ShiftBarView.WIDTH - 1) * away
        let slot = CGPoint(x: layout.size.width / 2, y: layout.hudTop + HUDLayout.HUD_ROW / 2)
        if ShiftMeter.on {
            // The strip lands on the berth's middle, not the meter's: the number beside it is not showing yet.
            let k = 1 + (width / ShiftMeterView.WIDTH - 1) * away
            let aside = ShiftMeterView.ASIDE
            return AnyView(ShiftMeterView(bar: .init(shift: card.shift, done: 0, quota: card.quota, clock: card.seconds), live: ShiftStartView.CALM,
                                          big: .init(k: k, label: min(1, max(0, 1 - 2 * Double(away))), lit: 0, counted: shiftStartCount(ms, card.quota)))
                .foregroundColor(.white)
                .opacity(min(1, max(0, (ms - ShiftStartBeats.countAt + 120) / 250)))
                .position(x: slot.x + aside + (berth.x - slot.x - aside) * away - aside * k, y: slot.y + (berth.y - slot.y) * away))
        }
        // The track lands on the berth's middle, not the bar's: the label over it is not showing yet.
        let drop = (ShiftBarView.LABEL + ShiftBarView.GAP) / 2 * k
        return AnyView(ShiftBarView(bar: .init(shift: card.shift, done: 0, quota: card.quota, clock: card.seconds),
                            big: .init(k: k, label: min(1, max(0, 1 - 2 * Double(away))), lit: Double(away), counted: shiftStartCount(ms, card.quota)))
            .foregroundColor(.white)
            .opacity(min(1, max(0, (ms - ShiftStartBeats.countAt + 120) / 250)))
            .position(x: slot.x + (berth.x - slot.x) * away, y: slot.y + (berth.y - slot.y - drop) * away))
    }
}
