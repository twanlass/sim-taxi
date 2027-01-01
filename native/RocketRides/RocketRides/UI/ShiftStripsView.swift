// A shift's news (index `#shift-strips`, src/newspaper.css; the beats and the words are
// Game/ShiftStrips.swift): two strips torn from The Daily Fare, slapped onto the frozen game one after the
// other and thrown off to the right.
import SwiftUI

/// Off every HUD view but its own, since it changes on each frame it is up (as `ShiftDoneLive`).
final class ShiftStripsLive: ObservableObject {
    @Published var card: ShiftStrips.Card? = nil
}

/// Takes no touches, so the thumbs stay on the stick and the pedals; a tap is only listened for
/// (`GameUIActions.touchDown`). Under the pause menu it stands aside, as `ShiftDoneView`.
struct ShiftStripsView: View {
    @ObservedObject var live: ShiftStripsLive
    var paused: Bool
    var layout: HUDLayout

    private struct Lay { var x: CGFloat, y: CGFloat, w: CGFloat, a: CGFloat, b: CGFloat, gap: CGFloat }
    private static let WIDE = Lay(x: 64, y: 81, w: 716, a: 126, b: 82, gap: 12), TALL = Lay(x: 14, y: 236, w: 362, a: 104, b: 112, gap: 12)
    private static let TILT = -2.5

    var body: some View {
        if let card = live.card, card.news.kind == .event, !paused {
            SmallPair(card: card, layout: layout).id(card.serial)
        } else if let card = live.card, !paused {
            let s = PressStage(layout.size)
            let lay = s.tall ? ShiftStripsView.TALL : ShiftStripsView.WIDE
            let still = UIAccessibility.isReduceMotionEnabled
            // Reduced motion: everything there from the first frame, gone on the last.
            let ms = still ? 1e6 : card.ms, out = still || !card.leaving ? -1 : card.ms - card.leftAt
            ZStack(alignment: .topLeading) {
                Color.clear
                strip(top(card, s, lay), lay, h: lay.a, y: lay.y, s, ShiftStripsView.move(ms, out, down: true, s))
                strip(row(card, ms, s, lay), lay, h: lay.b, y: lay.y + lay.a + lay.gap, s, ShiftStripsView.move(ms - 350, out < 0 ? -1 : out - 100, down: false, s), under: card.news)
                if card.news.kind != .failed && !card.leaving {
                    TapLine(stage: s, ms: ms - 2100)
                }
            }
            .frame(width: layout.size.width, height: layout.size.height)
            .clipped()
            .allowsHitTesting(false)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(card.news.label)
            .id(card.serial)
        }
    }

    // MARK: The motion

    fileprivate struct Move { var dx = 0.0, dy = 0.0, turn = ShiftStripsView.TILT, scale = 1.0, alpha = 1.0 }
    private static let SLAP = CubicBezier(x1: 0.5, y1: 0, x2: 0.9, y2: 0.5), FLY = CubicBezier(x1: 0.6, y1: 0, x2: 0.9, y2: 0.5)

    /// `strip-slap-a`/`-b` then `strip-fly-a`/`-b`: `ms` since this strip's own start, `out` since it was sent off.
    fileprivate static func move(_ ms: Double, _ out: Double, down: Bool, _ s: PressStage) -> Move {
        let k = Double(s.k), tilt = ShiftStripsView.TILT
        if out > 0 {
            let p = ShiftStripsView.FLY(min(1, out / 350))
            return Move(dx: Double(s.fly) * p, dy: (down ? -60 : 30) * k * p, turn: tilt + ((down ? 9 : -8) - tilt) * p)
        }
        let t = ms / 385
        if t <= 0 { return Move(alpha: 0) }
        if t >= 1 { return Move() }
        let alpha = t < 0.36 ? ShiftStripsView.SLAP(t / 0.36) : 1
        if t < 0.73 {
            let p = ShiftStripsView.SLAP(t / 0.73), from = down ? -13.0 : 10.0
            return Move(dy: (down ? -30 : 30) * k * (1 - p), turn: from + (tilt - from) * p, scale: 1.9 + (0.96 - 1.9) * p, alpha: alpha)
        }
        return Move(scale: 0.96 + 0.04 * CubicBezier.ease((t - 0.73) / 0.27), alpha: alpha)
    }

    // MARK: The paper

    private func strip(_ content: some View, _ lay: Lay, h: CGFloat, y: CGFloat, _ s: PressStage, _ m: Move, under: StripNews? = nil) -> some View {
        let k = s.k, b = TornPaper.BLEED
        let kind = live.card?.news.kind ?? .next
        let seed: UInt32 = kind == .next ? 11 : kind == .done ? 23 : 35
        let colour = under != nil ? Press.paper : kind == .next ? Press.yellow : kind == .done ? Press.green : Press.red
        return ZStack(alignment: .topLeading) {
            Image(uiImage: TornPaper.sheet(lay.w, h, colour, under != nil ? seed + 7 : seed, dots: under == nil, k: k))
                .frame(width: (lay.w + 2 * b) * k, height: (h + 2 * b) * k)
                .shadow(color: .black.opacity(0.45), radius: 8 * k, y: 7 * k)
                .offset(x: -b * k, y: -b * k)
            content
        }
        .frame(width: lay.w * k, height: h * k, alignment: .topLeading)
        .foregroundColor(Color(hex: kind == .failed && under == nil ? Press.torn : Press.ink))
        .scaleEffect(m.scale)
        .rotationEffect(.degrees(m.turn))
        .offset(x: s.origin.x + lay.x * k + m.dx, y: s.origin.y + y * k + m.dy)
        .opacity(m.alpha)
    }

    private func top(_ card: ShiftStrips.Card, _ s: PressStage, _ lay: Lay) -> some View {
        let k = s.k, side: CGFloat = s.tall ? 20 : 32, inner = (lay.w - 2 * side) * k
        let name: CGFloat = s.tall ? 14 : 17, nameLine: CGFloat = s.tall ? 17 : 20, small: CGFloat = s.tall ? 12 : 13
        let big = Press.fit(card.news.title, (s.tall ? 54 : 72) * k, width: inner)
        return ZStack(alignment: .topLeading) {
            VStack(spacing: 2 * k) {
                HStack(alignment: .firstTextBaseline, spacing: 0) {
                    PressLine("The Daily Fare", .name, name * k, nameLine * k)
                    Spacer(minLength: 0)
                    Text(card.news.edition).font(.game(small * k, 600)).lineLimit(1).fixedSize()
                }
                Rectangle().frame(height: 2 * k)
            }
            .frame(width: inner)
            .offset(x: side * k, y: (s.tall ? 7 : 9) * k)
            PressLine(card.news.title, .headline, big, (s.tall ? 66 : 88) * k)
                .offset(x: side * k, y: (s.tall ? 28 : 34) * k)
        }
    }

    @ViewBuilder private func row(_ card: ShiftStrips.Card, _ ms: Double, _ s: PressStage, _ lay: Lay) -> some View {
        let k = s.k, side: CGFloat = s.tall ? 20 : 32
        let fresh = card.news.kind == .next ? card.news.fresh : nil
        let words = Group {
            if let fresh {
                // Sideways the words start just past the cut-out, whose paper edge is most of that gap.
                VStack(alignment: .leading, spacing: 0) {
                    Text("New this shift").font(.game((s.tall ? 12 : 14) * k, 700)).lineLimit(1).fixedSize().frame(height: (s.tall ? 15 : 18) * k)
                    PressLine(fresh.name, .name, (s.tall ? 25 : 30) * k, (s.tall ? 30 : 34) * k)
                }
                .padding(.leading, s.tall ? 0 : CGFloat(fresh.w + fresh.x + 22) * k)
            } else {
                PressLine(card.news.line, .name, (s.tall ? 25 : 32) * k, (s.tall ? 32 : 44) * k)
            }
        }
        Group {
            if s.tall {
                VStack(alignment: .leading, spacing: 4 * k) {
                    words
                    HStack(spacing: 32 * k) { stats(card.news, ms, s) }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            } else {
                HStack(spacing: 44 * k) {
                    words
                    Spacer(minLength: 0)
                    stats(card.news, ms, s)
                }
            }
        }
        .frame(width: (lay.w - 2 * side) * k, height: lay.b * k)
        .offset(x: side * k)
        .overlay(alignment: .topLeading) { if let fresh { cutOut(fresh, ms, s, lay) } }
    }

    /// `.strip-cut`: the paper cut-out of what is new, standing over the strip's edge and popped on as it lands.
    private func cutOut(_ fresh: Fresh, _ ms: Double, _ s: PressStage, _ lay: Lay) -> some View {
        let k = s.k, p = max(0, min(1, (ms - 620) / 300))
        let pop = CubicBezier(x1: 0.2, y1: 1.5, x2: 0.4, y2: 1)(p)
        let w = CGFloat(s.tall ? fresh.tall : fresh.w)
        let x = s.tall ? lay.w + 4 - w : 32 + CGFloat(fresh.x), y: CGFloat = s.tall ? -22 : CGFloat(fresh.y)
        return Image(fresh.image).resizable().interpolation(.high).aspectRatio(contentMode: .fit)
            .frame(width: w * k, height: w * CGFloat(fresh.aspect) * k)
            .shadow(color: .black.opacity(0.35), radius: 4 * k, y: 4 * k)
            .scaleEffect(0.4 + 0.6 * pop)
            .rotationEffect(.degrees(-14 * (1 - pop)))
            .opacity(min(1, p / 0.4))
            .offset(x: x * k, y: y * k)
    }

    // MARK: The numbers

    @ViewBuilder private func stats(_ n: StripNews, _ ms: Double, _ s: PressStage) -> some View {
        let k = s.k, icon = (s.tall ? 32 : 40) * k, bill = (s.tall ? 50 : 66) * k
        switch n.kind {
        case .event: EmptyView()
        case .failed:
            // The count that fell short: red, and shaking its head once the strip is down.
            HStack(spacing: 12 * k) {
                PressRider(size: icon, colour: Press.red)
                number("\(n.got)/\(n.need)", s)
            }
            .foregroundColor(Color(hex: Press.red))
            .rotationEffect(.degrees(nope(ms, [-4, 3.5, -2.9, 2.3, -1.7, 1.2, -0.6])))
            .offset(x: nope(ms, [-9, 7.7, -6.4, 5.1, -3.9, 2.6, -1.3]) * k)
            HStack(spacing: 12 * k) {
                PressPile(w: bill)
                number("$\(n.earned)", s)
            }
        case .next, .done:
            let count = n.kind == .next ? n.need : n.got, tail = n.kind == .next ? "" : "/\(n.need)"
            HStack(spacing: 12 * k) {
                PressRider(size: icon).scaleEffect(ms <= 680 ? 0 : CubicBezier(x1: 0.2, y1: 1.6, x2: 0.4, y2: 1)((ms - 680) / 260))
                number("\(count)\(tail)", s, now: ms < 750 ? tail : "\(stripCount(ms, count, from: 750, step: 100, most: 8))\(tail)")
            }
            HStack(spacing: 12 * k) {
                if n.kind == .next {
                    let quarters = max(1, Int((Double(n.seconds) / 15).rounded()))
                    alarm(ms, s)
                    number(n.clock, s, now: ms < 1580 ? "" : StripNews.mmss(stripCount(ms, n.seconds, from: 1580, step: 440 / Double(quarters), most: quarters)))
                } else {
                    PressPile(w: bill, ms: ms, falling: { 1150 + 90 * Double($0) })
                    number("$\(n.earned)", s, now: ms < 1450 ? "" : "$\(stripCount(ms, n.earned, from: 1450, step: 90, most: 9))")
                }
            }
        }
    }

    /// The finished number, unseen, holds the width, so nothing shuffles as the digits run.
    private func number(_ end: String, _ s: PressStage, now: String? = nil) -> some View {
        Text(end).opacity(now == nil ? 1 : 0)
            .overlay(alignment: .leading) { if let now { Text(now).fixedSize() } }
            .font(.game((s.tall ? 32 : 38) * s.k, 700, tabular: true)).lineLimit(1).fixedSize()
    }

    /// `strip-nope`: a swing at each eighth of 520 ms, straight lines between.
    private func nope(_ ms: Double, _ swings: [Double]) -> Double {
        let p = (ms - 1100) / 520
        guard p > 0, p < 1 else { return 0 }
        return Keyframes.linear(p, [(0, 0)] + swings.enumerated().map { (Double($0.offset + 1) / 8, $0.element) } + [(1, 0)])
    }

    /// `strip-drop`: the alarm drops onto the strip, squashes, and rattles itself still.
    private func alarm(_ ms: Double, _ s: PressStage) -> some View {
        let k = Double(s.k), p = (ms - 1200) / 790, ease = CubicBezier.ease
        // The fall has a curve of its own; every stop after it eases.
        let fall = CubicBezier(x1: 0.5, y1: 0, x2: 0.9, y2: 0.6)(min(1, max(0, p / 0.3)))
        let w: CGFloat = s.tall ? 45 : 60, h: CGFloat = s.tall ? 51 : 68
        let turn = p < 0.3 ? -18 * (1 - fall) : Keyframes.perSpan(p, ease, [
            (0.3, 0), (0.43, 0), (0.49, -11), (0.56, 11), (0.62, -9), (0.68, 9), (0.75, -6), (0.81, 6), (0.87, -3), (0.94, 3), (1, 0)])
        let sx = p < 0.3 ? 1 + 0.12 * fall : Keyframes.perSpan(p, ease, [(0.3, 1.12), (0.43, 1), (1, 1)])
        let sy = p < 0.3 ? 1 - 0.14 * fall : Keyframes.perSpan(p, ease, [(0.3, 0.86), (0.43, 1), (1, 1)])
        let y = p < 0.3 ? -150 + 153 * fall : Keyframes.perSpan(p, ease, [(0.3, 3), (0.43, 0), (1, 0)])
        return Image("shift-alarm").resizable().interpolation(.high)
            .frame(width: w * s.k, height: h * s.k)
            .scaleEffect(x: sx, y: sy, anchor: UnitPoint(x: 0.5, y: 0.9))
            .rotationEffect(.degrees(turn), anchor: UnitPoint(x: 0.5, y: 0.9))
            .offset(y: y * k)
            .opacity(p <= 0 ? 0 : min(1, p / 0.05))
            .padding(.vertical, s.tall ? -5 * s.k : 0)
    }
}

/// shiftstrips.js `SMALL`: an off-duty event's bad news, the red pair small in the middle of the screen, with
/// "Tap to continue" under it. The shift timer stays up over it (`eventStrips` in UI/HUDModel.swift).
private struct SmallPair: View {
    var card: ShiftStrips.Card
    var layout: HUDLayout

    /// The second piece's corner is from the first's.
    private static let A = CGSize(width: 320, height: 74), B = CGRect(x: 196, y: 50, width: 158, height: 36)
    private static let TAP: CGFloat = 22
    private static let SEED: UInt32 = 47
    /// shiftstrips.js `LONG`: a longer headline has the whole width, and the second piece hangs lower, clear of it.
    private static let LONG = (from: 13, y: CGFloat(62), font: CGFloat(35))

    var body: some View {
        let s = PressStage(layout.size), k = s.k
        let still = UIAccessibility.isReduceMotionEnabled
        let ms = still ? 1e6 : card.ms, out = still || !card.leaving ? -1 : card.ms - card.leftAt
        let a = SmallPair.A, b = SmallPair.B.offsetBy(dx: 0, dy: long ? SmallPair.LONG.y - SmallPair.B.minY : 0)
        let x = (s.w - b.maxX) / 2, y = (s.h - b.maxY) / 2
        ZStack(alignment: .topLeading) {
            Color.clear
            piece(headline(card.news.title, k), CGRect(origin: CGPoint(x: x, y: y), size: a), card.news.good ? Press.green : Press.red, SmallPair.SEED, dots: true, s,
                  ShiftStripsView.move(ms, out, down: true, s))
                .foregroundColor(Color(hex: card.news.good ? Press.ink : Press.torn))
            piece(PressLine(card.news.line, .name, 19 * k, b.height * k).frame(width: b.width * k), b.offsetBy(dx: x, dy: y), Press.paper, SmallPair.SEED + 7, dots: false, s,
                  ShiftStripsView.move(ms - 350, out < 0 ? -1 : out - 100, down: false, s))
                .foregroundColor(Color(hex: Press.ink))
            if !card.leaving { TapLine(stage: s, ms: ms - StripBeats.arm, foot: s.h - y - b.maxY - SmallPair.TAP - TapLine.LINE) }
        }
        .frame(width: layout.size.width, height: layout.size.height)
        .clipped()
        .allowsHitTesting(false)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(card.news.label)
    }

    private var long: Bool { card.news.title.count >= SmallPair.LONG.from }

    private func headline(_ title: String, _ k: CGFloat) -> some View {
        let inner = (SmallPair.A.width - 36) * k
        return ZStack(alignment: .topLeading) {
            VStack(spacing: k) {
                HStack(alignment: .firstTextBaseline, spacing: 0) {
                    PressLine("The Daily Fare", .name, 12 * k, 15 * k)
                    Spacer(minLength: 0)
                    Text(card.news.edition).font(.game(10 * k, 600)).lineLimit(1).fixedSize()
                }
                Rectangle().frame(height: 1.5 * k)
            }
            .frame(width: inner)
            .offset(x: 18 * k, y: 6 * k)
            PressLine(title, .headline, Press.fit(title, (long ? SmallPair.LONG.font : 42) * k, width: long ? inner : (SmallPair.B.minX - 22) * k), 50 * k)
                .offset(x: 18 * k, y: 20 * k)
        }
    }

    private func piece(_ content: some View, _ r: CGRect, _ colour: UInt32, _ seed: UInt32, dots: Bool, _ s: PressStage, _ m: ShiftStripsView.Move) -> some View {
        let k = s.k, b = TornPaper.BLEED
        return ZStack(alignment: .topLeading) {
            Image(uiImage: TornPaper.sheet(r.width, r.height, colour, seed, dots: dots, dotsFrom: 24, k: k))
                .frame(width: (r.width + 2 * b) * k, height: (r.height + 2 * b) * k)
                .shadow(color: .black.opacity(0.45), radius: 8 * k, y: 7 * k)
                .offset(x: -b * k, y: -b * k)
            content
        }
        .frame(width: r.width * k, height: r.height * k, alignment: .topLeading)
        .scaleEffect(m.scale)
        .rotationEffect(.degrees(m.turn))
        .offset(x: s.origin.x + r.minX * k + m.dx, y: s.origin.y + r.minY * k + m.dy)
        .opacity(m.alpha)
    }
}
