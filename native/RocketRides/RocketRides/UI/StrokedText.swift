// `-webkit-text-stroke: W ink; paint-order: stroke fill`: the outline is drawn first, W wide and
// centred on the glyph edge, and the fill over it, so the letter keeps its weight and gains W/2 of
// ink all round. CoreText's own stroke attribute paints over the fill instead, so this draws the
// two passes itself.
import SwiftUI
import UIKit

struct StrokedText: View {
    var text: String
    var size: CGFloat
    var weight: CGFloat = 700
    var fill: Color = .white
    var stroke: Color = Color(hex: UIPalette.ink)
    /// The CSS stroke width (the whole line, half of it outside the glyph).
    var width: CGFloat
    var tracking: CGFloat = 0
    var tabular = false

    var body: some View {
        let font = Font(GameFont.ui(size, weight, tabular: tabular))
        let pad = width / 2 + 1
        Text(text).font(font).tracking(tracking).foregroundColor(.clear).fixedSize()
            .padding(pad)
            .overlay(
                Canvas { ctx, canvasSize in
                    let label = Text(text).font(font).tracking(tracking)
                    let inked = ctx.resolve(label.foregroundColor(stroke))
                    let at = CGPoint(x: canvasSize.width / 2, y: canvasSize.height / 2)
                    // A round pen of radius W/2 walked round the glyph: round joins, like the web's.
                    let r = width / 2
                    let steps = max(12, Int((2 * .pi * r / 0.9).rounded(.up)))
                    for i in 0..<steps {
                        let a = Double(i) / Double(steps) * 2 * .pi
                        ctx.draw(inked, at: CGPoint(x: at.x + r * cos(a), y: at.y + r * sin(a)))
                    }
                    if r > 2.5 {
                        for i in 0..<steps / 2 {
                            let a = Double(i) / Double(steps / 2) * 2 * .pi
                            ctx.draw(inked, at: CGPoint(x: at.x + r * 0.5 * cos(a), y: at.y + r * 0.5 * sin(a)))
                        }
                    }
                    ctx.draw(ctx.resolve(label.foregroundColor(fill)), at: at)
                }
            )
            .padding(-pad)
    }
}

/// `--hud-shadow: 0 2px 2px rgba(0,0,0,.25)` as a text shadow or a drop shadow.
extension View {
    func hudShadow() -> some View { shadow(color: .black.opacity(0.25), radius: 1, x: 0, y: 2) }
}
