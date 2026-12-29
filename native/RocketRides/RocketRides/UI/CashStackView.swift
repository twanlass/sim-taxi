import SwiftUI
import UIKit

// The painting half of game/cashstack.js: the printed note, the pile off the cash total's
// right edge (`.cash-stack`) and the payout's bills over the whole screen (`.cash-sky`). The motion is
// Game/CashStack.swift's.

/// The two printed sides, whole and cut into the slices a bent note is drawn in. The print is the web's
/// (game/billart.js), baked to `bill-sheet` by tools/uiassets.mjs, and the notes in the street wear the
/// same sheet out of the kit: a new design is drawn there and baked, never drawn again here.
private enum BillArt {
    // The sheet's rows (billart.js ROWS), in its own 288 x 384.
    private static let SHEET_H: CGFloat = 384, BILL_H: CGFloat = 132, GAP: CGFloat = 16
    private static var cache: [Int: [Image]] = [:]
    private static let sides = [side(top: 0), side(top: BILL_H + GAP)]

    /// Slice `k` of `n` of one side.
    static func slice(back: Bool, _ k: Int, of n: Int) -> Image {
        let key = n * 2 + (back ? 1 : 0)
        if let cut = cache[key] { return cut[k] }
        let whole = sides[back ? 1 : 0]
        let w = CGFloat(whole.width) / CGFloat(n)
        let cut = (0..<n).map { i in
            Image(decorative: whole.cropping(to: CGRect(x: w * CGFloat(i), y: 0, width: w, height: CGFloat(whole.height))) ?? whole, scale: 1)
        }
        cache[key] = cut
        return cut[k]
    }

    private static func side(top: CGFloat) -> CGImage {
        let sheet = UIImage(named: "bill-sheet")!.cgImage!
        let k = CGFloat(sheet.height) / SHEET_H
        return sheet.cropping(to: CGRect(x: 0, y: top * k, width: CGFloat(sheet.width), height: BILL_H * k))!
    }
}

/// The printed front of a note, flat and whole, for the newspaper's piles (UI/NewsprintViews.swift).
enum PrintedBill { static var front: Image { BillArt.slice(back: false, 0, of: 1) } }

private func paint(_ ctx: GraphicsContext, _ strips: [CashStack.Strip]) {
    let ink = GraphicsContext.Shading.color(Color(hex: UIPalette.billInk))
    for s in strips {
        var c = ctx
        c.concatenate(CGAffineTransform(a: s.ex, b: s.ey, c: s.fx, d: s.fy, tx: s.x, ty: s.y))
        c.opacity = s.alpha
        // A hair wide of its edge, so the next strip's does not show a seam.
        let box = CGRect(x: 0, y: 0, width: s.slice < s.slices - 1 ? 1.02 : 1, height: 1)
        c.draw(BillArt.slice(back: s.back, s.slice, of: s.slices), in: box)
        if s.shade > 0.01 {
            c.opacity = s.alpha * s.shade
            c.fill(Path(box), with: ink)
        }
    }
}

/// The pile and the counter's link to it. The model owns one (`HUDModel.cash`).
final class CashPile: ObservableObject {
    let stack = CashStack()
    /// Something to repaint: the views' clocks run only while it is.
    @Published private(set) var awake = false
    @Published private(set) var flying = false
    /// The pile's base on screen, from its view (BASE_X, MID_Y of its canvas).
    var base = CGPoint.zero
    private var steppedAt = 0.0
    private(set) var sky: (strips: [CashStack.Strip], drop: Double) = ([], 0)

    /// Each frame, after the game stepped: the counter's number, and the sway on the sim's own time.
    func feed(money: Int, target: Int, dt: Double, yaw: Double, speed: Double) {
        stack.reducedMotion = Game.reducedMotion()
        if !stack.airborne { steppedAt = Date().timeIntervalSinceReferenceDate }
        stack.setMoney(Double(money), target: Double(target))
        if dt > 0 { stack.update(dt, yaw: yaw, speed: speed) }
        sync()
    }
    /// The notes' own clock. The pile and the bills are painted by two views: whichever comes first in
    /// a frame moves them on.
    func step(_ date: Date) {
        let now = date.timeIntervalSinceReferenceDate
        guard now > steppedAt else { return }
        sky = stack.step(now - steppedAt, base: (Double(base.x), Double(base.y)))
        steppedAt = now
    }
    func burst(_ from: CGRect, amount: Int, total: Int, onLand: @escaping (Double) -> Void) -> Double {
        guard base != .zero else { return 0 }
        if !stack.airborne { steppedAt = Date().timeIntervalSinceReferenceDate }
        let ms = stack.burst(left: from.minX, y: from.midY, width: from.width, amount: Double(amount), total: Double(total),
                             // Landing rolls the counter, which publishes: not from inside a view's paint.
                             onLand: { rest in DispatchQueue.main.async { onLand(rest) } })
        sync()
        return ms
    }
    func reset() {
        stack.reset()
        sky = ([], 0)
        sync()
    }
    private func sync() {
        if awake != stack.moving { awake = stack.moving }
        if flying != stack.flying { flying = stack.flying }
    }
}

/// `.cash-stack`: hung off the right edge of the cash total, centred on its digits.
struct CashPileView: View {
    @ObservedObject var cash: CashPile

    var body: some View {
        TimelineView(.animation(paused: !cash.awake)) { ctx in
            Canvas { g, _ in
                cash.step(ctx.date)
                let pile = cash.stack.pile(at: ctx.date.timeIntervalSinceReferenceDate)
                g.translateBy(x: CashStack.BASE_X, y: CashStack.MID_Y + pile.drop)
                if pile.landed {
                    let (rx, ry) = (CashStack.BILL_L * 0.54, CashStack.BILL_D * 0.62 * CashStack.SIN_P)
                    g.fill(Path(ellipseIn: CGRect(x: 1 - rx, y: 1.5 - ry, width: 2 * rx, height: 2 * ry)), with: .color(.black.opacity(0.28)))
                }
                g.rotate(by: .radians(pile.lean))
                paint(g, pile.strips)
            }
        }
        .frame(width: CGFloat(CashStack.CANVAS_W), height: CGFloat(CashStack.CANVAS_H))
        .shadow(color: .black.opacity(0.3), radius: 0.75, x: 0, y: 1.5)
        .background(GeometryReader { geo in place(geo.frame(in: .global)) })
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }

    private func place(_ box: CGRect) -> Color {
        cash.base = CGPoint(x: box.minX + CashStack.BASE_X, y: box.minY + CashStack.MID_Y)
        return .clear
    }
}

/// `.cash-sky`: a payout's bills on their way from the middle of the screen to the pile.
struct CashSkyView: View {
    @ObservedObject var cash: CashPile

    var body: some View {
        if cash.flying {
            TimelineView(.animation) { ctx in
                Canvas { g, _ in
                    cash.step(ctx.date)
                    g.translateBy(x: cash.base.x, y: cash.base.y + cash.sky.drop)
                    paint(g, cash.sky.strips)
                }
            }
            .allowsHitTesting(false)
            .accessibilityHidden(true)
        }
    }
}
