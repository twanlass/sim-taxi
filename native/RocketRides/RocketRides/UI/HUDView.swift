// The top bar and the things pinned beside the controls (index.html `#hud`, `#pause`,
// `#cargo-dock`): the cash counter, Story's shift clock and day goal, Arcade's shift bar and
// strikes. Laid out as `body.hud-dock` lays them: cash at the left, the clock or the bar centred on
// the screen, the pause button at the right, all on one 41px row.
import SwiftUI

struct HUDView: View {
    @ObservedObject var model: HUDModel
    var layout: HUDLayout
    var actions: GameUIActions

    var body: some View {
        let shown = model.hudReady && !model.hudAway && !model.replaying && !model.gameOver
        ZStack(alignment: .topLeading) {
            VStack(alignment: .leading, spacing: 0) {
                MoneyView(model: model)
                if model.shiftBar != nil {
                    if model.strikesShown { StrikesView(used: model.strikes).padding(.top, 8) }
                } else if let name = model.dayName {
                    DayGoalView(name: name, money: model.money, target: model.dayTarget).padding(.top, 4)
                }
            }
            .offset(x: layout.hudLeft, y: layout.hudTop)

            Group {
                if let heat = model.heat, model.shiftLeft == nil {
                    HeatMeterView(heat: heat)
                } else if let bar = model.shiftBar {
                    // The start screen's big one is drawn in its place, and lands on it.
                    Group {
                        if bar.meter && ShiftPaper.on { ShiftPaperView(bar: bar, live: model.shiftMeterLive) } else if bar.meter { ShiftMeterView(bar: bar, live: model.shiftMeterLive) } else { ShiftBarView(bar: bar) }
                    }
                    .opacity(model.shiftBarAway ? 0 : 1)
                } else if let left = model.shiftLeft {
                    ShiftClockView(left: left)
                }
            }
            .frame(height: HUDLayout.HUD_ROW)
            .position(x: layout.size.width / 2, y: layout.hudTop + HUDLayout.HUD_ROW / 2)
            // `#letter-word`: where the break's Shop button stands, which is away while the event runs.
            Group {
                if let row = model.letterRow { LetterWordView(row: row).transition(.opacity) }
            }
            .animation(.easeInOut(duration: 0.2), value: model.letterRow == nil)
            .position(x: layout.size.width / 2,
                      y: layout.size.height - layout.ctlBottom - (layout.size.width > layout.size.height ? 0 : HUDLayout.GAS_D + 20) - LetterWordView.H / 2)
            // Story's shift clock keeps running through a getaway, so there the meter hangs under it.
            if let heat = model.heat, model.shiftLeft != nil {
                HeatMeterView(heat: heat)
                    .frame(height: HUDLayout.HUD_ROW)
                    .position(x: layout.size.width / 2, y: layout.hudTop + HUDLayout.HUD_ROW * 1.5)
            }
        }
        .frame(width: layout.size.width, height: layout.size.height, alignment: .topLeading)
        .foregroundColor(.white)
        // `#hud`: in from `translate: 0 -160%` of its own height (66), opacity 0.7s, slide 0.85s.
        .opacity(shown ? 1 : 0)
        .offset(y: shown ? 0 : -1.6 * 66)
        .animation(.rise(0.85), value: shown)
        .allowsHitTesting(false)
    }
}

/// `.money`: "$" and the count, 34px, rolling to each new total and bumping as it lands.
private struct MoneyView: View {
    @ObservedObject var model: HUDModel
    @State private var rolling = false

    var body: some View {
        let roll = model.moneyRoll
        TimelineView(.animation(paused: !rolling)) { ctx in
            let since = ctx.date.timeIntervalSince(roll.began)
            // money-bump / money-charge: 0.32s, scale to 1.14 (or 0.92) at 40% in the pop's colour.
            let p = roll.snap ? 1 : min(1, max(0, since / 0.32))
            let k = Keyframes.perSpan(p, .rise, [(0, 0), (0.4, 1), (1, 0)])
            let tint = Color(hex: roll.up ? UIPalette.earn : UIPalette.charge)
            Text("$\(model.currentShownMoney(at: ctx.date))")
                .font(.game(HUDLayout.HUD_COUNT_SIZE, 700, tabular: true))
                .tracking(1.7)
                .foregroundColor(.white)
                .colorMultiply(k > 0 ? blend(k, tint) : .white)
                .hudShadow()
                .fixedSize()
                .frame(height: HUDLayout.HUD_ROW)
                // `left: calc(100% + 6px); top: calc(50% - 60px)` on its 120 × 112.
                .overlay(alignment: .trailing) { CashPileView(cash: model.cash).offset(x: CGFloat(6 + CashStack.CANVAS_W), y: CGFloat(CashStack.CANVAS_H / 2 - CashStack.MID_Y)) }
                .scaleEffect(1 + (roll.up ? 0.14 : -0.08) * k)
        }
        .onChange(of: roll.id) { _ in
            rolling = true
            let dur = max(0.32, MoneyRoll.duration(roll.to - roll.from, roll.ms) / 1000) + 0.1
            let id = roll.id
            DispatchQueue.main.asyncAfter(deadline: .now() + dur) { if model.moneyRoll.id == id { rolling = false } }
        }
    }

    private func blend(_ k: Double, _ c: Color) -> Color {
        let u = UIColor(c)
        var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
        u.getRed(&r, green: &g, blue: &b, alpha: &a)
        return Color(.sRGB, red: 1 + (Double(r) - 1) * k, green: 1 + (Double(g) - 1) * k, blue: 1 + (Double(b) - 1) * k, opacity: 1)
    }
}

/// `#day-goal`: "FRI  $0 / $150", green once the day's target is made.
private struct DayGoalView: View {
    var name: String
    var money: Int
    var target: Int

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            Text(name.uppercased()).font(.game(12, 700)).tracking(0.64).opacity(0.75)
            Text("$\(money) / $\(target)").font(.game(16, 700)).tracking(0.64)
                .foregroundColor(money >= target ? Color(hex: UIPalette.made) : .white)
                .animation(.cssEase(0.3), value: money >= target)
        }
        .hudShadow()
        .frame(height: 21)
    }
}

/// `#strikes`: three rings, each crossed out in red as a fare is lost.
private struct StrikesView: View {
    var used: Int

    var body: some View {
        HStack(spacing: 9) {
            ForEach(0..<HUDModel.MAX_STRIKES, id: \.self) { i in
                StrikeMark(on: i < used)
            }
        }
    }
}

private struct StrikeMark: View {
    var on: Bool
    @State private var pop = Date.distantPast

    var body: some View {
        TimelineView(.animation(paused: Date().timeIntervalSince(pop) > 0.5)) { ctx in
            let p = min(1, max(0, ctx.date.timeIntervalSince(pop) / 0.45))
            Circle().strokeBorder(Color.white.opacity(0.85), lineWidth: 2)
                .frame(width: 12, height: 12)
                .hudShadow()
                .overlay(
                    ZStack {
                        Capsule().frame(width: 24, height: 3).rotationEffect(.degrees(40))
                        Capsule().frame(width: 20, height: 3).rotationEffect(.degrees(-50))
                    }
                    .foregroundColor(Color(hex: UIPalette.alarm))
                    .opacity(on ? 1 : 0)
                    .animation(.cssEase(0.2), value: on)
                )
                .scaleEffect(Keyframes.perSpan(p, .rise, [(0, 1), (0.4, 1.7), (1, 1)]))
        }
        .onChange(of: on) { now in if now { pop = Date() } }
    }
}

/// `#shift-clock`: a stopwatch and `m:ss`, red under 30s, ticking under 10.
private struct ShiftClockView: View {
    var left: Double
    static let SHIFT_LOW = 30
    static let SHIFT_TICK = 10
    @State private var tick = Date.distantPast

    var body: some View {
        let whole = Int(left.rounded(.up))
        let low = whole <= ShiftClockView.SHIFT_LOW
        let ink = low ? Color(hex: UIPalette.alarm) : Color.white
        HStack(spacing: 5) {
            StopwatchIcon()
                .stroke(ink, style: StrokeStyle(lineWidth: 2.4 * 22 / 24, lineCap: .round, lineJoin: .round))
                .frame(width: 22, height: 22)
                .shadow(color: .black.opacity(0.45), radius: 1, x: 0, y: 1)
            TimelineView(.animation(paused: Date().timeIntervalSince(tick) > 0.45)) { ctx in
                let p = min(1, max(0, ctx.date.timeIntervalSince(tick) / 0.4))
                Text(formatRunTime(Double(whole)))
                    .font(.game(22, 700, tabular: true)).tracking(0.88)
                    .foregroundColor(ink)
                    .hudShadow()
                    .fixedSize()
                    .frame(height: 20)
                    .scaleEffect(1.35 - 0.35 * CubicBezier.pop(p))
            }
        }
        .animation(.cssEase(0.3), value: low)
        .onChange(of: whole) { now in if now <= ShiftClockView.SHIFT_TICK { tick = Date() } }
    }
}

/// `<circle cx=12 cy=13.5 r=7.5/><path d="M12 9.5v4l2.6 2M9.5 3h5M12 3v3"/>` in a 24 box.
private struct StopwatchIcon: Shape {
    func path(in rect: CGRect) -> Path {
        let k = rect.width / 24
        var p = Path()
        p.addEllipse(in: CGRect(x: 4.5 * k, y: 6 * k, width: 15 * k, height: 15 * k))
        p.move(to: CGPoint(x: 12 * k, y: 9.5 * k))
        p.addLine(to: CGPoint(x: 12 * k, y: 13.5 * k))
        p.addLine(to: CGPoint(x: 14.6 * k, y: 15.5 * k))
        p.move(to: CGPoint(x: 9.5 * k, y: 3 * k))
        p.addLine(to: CGPoint(x: 14.5 * k, y: 3 * k))
        p.move(to: CGPoint(x: 12 * k, y: 3 * k))
        p.addLine(to: CGPoint(x: 12 * k, y: 6 * k))
        return p
    }
}

/// src/game/itemslot.js: the one-use item in hand, over the gas, as a tiny front page (`ItemPage`). It slaps down, sinks
/// under the thumb, and rips off up and to the right when it is used up; the extra life, which goes off by itself, floats
/// up instead, and touches go through it. No item, no slot. The touches are `ControlsInput`'s.
/// `-itempage classic` is the round button it was, its rim running down while the item is going.
struct ItemSlotView: View {
    @ObservedObject var model: HUDModel
    @ObservedObject var controls: ControlsState
    var layout: HUDLayout
    /// The one that has just been used, on its way out: 0 as it stood, 1 popped, 2 gone.
    @State private var spent: String? = nil
    @State private var leaving = 0
    /// Counts up through a shake.
    @State private var shake: CGFloat = 0
    @Environment(\.accessibilityReduceMotion) private var still
    private static let PAGE = UserDefaults.standard.string(forKey: "itempage") != "classic"

    var body: some View {
        // Taken in and out with the bar, so a new one pops in as the taxi comes out of the garage.
        let shown = model.hudReady && !model.hudAway && !model.replaying && !model.gameOver
        let item = model.item
        ZStack {
            if Self.PAGE {
                if shown, let id = item.id, spent == nil {
                    // The oil only takes a moment, and never has less than all of it left: the page stays down for it.
                    ItemPage(id: id, left: item.left.flatMap { $0 < 1 ? $0 : nil }, down: controls.itemHeld)
                        .scaleEffect(controls.itemHeld || item.left == 1 ? 0.9 : 1)
                        .animation(.easeOut(duration: 0.08), value: controls.itemHeld)
                        .modifier(ItemShake(n: shake))
                        .transition(.asymmetric(insertion: still ? .opacity : .modifier(active: PageSlap(u: 1), identity: PageSlap(u: 0)), removal: .identity))
                }
                if shown, let id = spent { going(id).transition(.identity) }
            } else if shown, let id = item.id, spent == nil {
                if let left = item.left {
                    TimelineView(.animation(paused: still)) { ctx in
                        let u = ctx.date.timeIntervalSinceReferenceDate * 2 * Double.pi / 0.72
                        box(id, left: left).scaleEffect(still ? 1 : 1.06 + 0.04 * CGFloat(sin(u)))
                    }
                } else {
                    box(id, left: nil)
                        .modifier(ItemShake(n: shake))
                        .transition(.asymmetric(insertion: still ? .opacity : .scale(scale: 0.3).combined(with: .opacity), removal: .identity))
                }
            }
            if !Self.PAGE, shown, let id = spent {
                box(id, left: 1)
                    .scaleEffect(still ? 1 : leaving == 0 ? 1.1 : leaving == 1 ? 1.5 : 0.5)
                    .rotationEffect(.degrees(still ? 0 : leaving == 1 ? -7 : leaving == 2 ? 5 : 0))
                    .opacity(leaving == 2 ? 0 : 1)
            }
        }
        .frame(width: HUDLayout.ITEM_D, height: HUDLayout.ITEM_D)
        .animation(.spring(response: 0.36, dampingFraction: 0.58), value: item.id)
        .animation(.spring(response: 0.36, dampingFraction: 0.58), value: shown)
        .onChange(of: item.spent) { n in
            spent = item.last
            leaving = 0
            if Self.PAGE { leave(n); return }
            DispatchQueue.main.async { withAnimation(.easeOut(duration: 0.19)) { leaving = 1 } }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { withAnimation(.easeIn(duration: 0.35)) { leaving = 2 } }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.56) { if model.item.spent == n { spent = nil } }
        }
        .onChange(of: model.itemRefused) { _ in if !still { withAnimation(.linear(duration: 0.32)) { shake += 1 } } }
        .position(layout.itemSlot.mid)
        .allowsHitTesting(false)
        .accessibilityElement()
        .accessibilityLabel(item.id.flatMap { partOf($0) }.map { $0.tap ? "Use \($0.name)" : "Item: \($0.name)" } ?? "")
        .accessibilityHidden(item.id == nil)
    }

    /// `page-rip` and `page-rise`: the used page on its way.
    private func going(_ id: String) -> some View {
        let gone = leaving == 2 && !still, rises = partOf(id)?.tap != true
        return ItemPage(id: id, left: nil, down: false)
            .opacity(leaving == 2 ? 0 : 1)
            // A ripped one is seen all the way out, and only then fades.
            .animation(still || rises ? Self.RISE(still) : Animation.linear(duration: 0.16).delay(0.32), value: leaving)
            .scaleEffect(still || rises || gone ? 1 : leaving == 0 ? 0.9 : 1.05)
            .rotationEffect(.degrees(gone ? (rises ? 9 : 44) : leaving == 1 && !still && !rises ? 3 : 0))
            .offset(x: gone && !rises ? 130 : 0, y: gone ? (rises ? -120 : -50) : 0)
    }
    private static func RISE(_ still: Bool) -> Animation { still ? .linear(duration: 0.55) : .timingCurve(0.4, 0, 0.8, 0.6, duration: 1.3) }
    private func leave(_ n: Int) {
        let rises = spent.flatMap { partOf($0) }?.tap != true
        var end = 0.64
        if still || rises {
            end = still ? 0.56 : 1.32
            DispatchQueue.main.async { withAnimation(Self.RISE(still)) { leaving = 2 } }
        } else {
            DispatchQueue.main.async { withAnimation(.easeOut(duration: 0.13)) { leaving = 1 } }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.14) { withAnimation(.easeIn(duration: 0.48)) { leaving = 2 } }
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + end) { if model.item.spent == n { spent = nil } }
    }

    private func box(_ id: String, left: Double?) -> some View {
        let taps = partOf(id)?.tap == true
        let d = taps ? HUDLayout.ITEM_D : 48, edge: CGFloat = taps ? 4 : 3
        let round = taps ? d / 2 : 14
        let down = taps && controls.itemHeld
        let face = Color(hex: UIPalette.itemFace), u = left ?? 1
        let rim = Color(hex: left == nil && !taps ? UIPalette.itemRim : UIPalette.itemHot)
        return ZStack {
            if taps {
                RoundedRectangle(cornerRadius: round).fill(Color(hex: UIPalette.itemEdge)).offset(y: down ? 0 : 4)
                    .shadow(color: Color(rgb: 10, 21, 38, 0.4), radius: down ? 1.5 : 4, x: 0, y: 2)
            }
            RoundedRectangle(cornerRadius: round)
                .fill(AngularGradient(stops: [.init(color: rim, location: 0), .init(color: rim, location: u),
                                              .init(color: face, location: u), .init(color: face, location: 1)],
                                      center: .center, angle: .degrees(-90)))
            RoundedRectangle(cornerRadius: round - edge).fill(face).padding(edge)
            if let picture = itemPicture(id) {
                Image(uiImage: picture).resizable().scaledToFit().padding(taps ? 5 : 3)
                    .frame(width: d - 2 * edge, height: d - 2 * edge)
                    .clipShape(RoundedRectangle(cornerRadius: round - edge))
            }
        }
        .frame(width: d, height: d)
        .shadow(color: Color(rgb: 10, 21, 38, taps ? 0 : 0.35), radius: 1.5, x: 0, y: 2)
        .offset(y: down ? 4 : 0)
    }
}

/// src/itempage.css: an item as a tiny front page of the Daily Fare. Laid out in hundredths of the slot, as the web's drawing.
struct ItemPage: View {
    var id: String
    /// How much is left of one that is counting down: the marker behind the headline.
    var left: Double?
    var down: Bool
    private static let U = HUDLayout.ITEM_D / 100

    /// The headline face of the game's newspapers.
    private static let FACE = Font(Press.font(.headline, 24 * U))

    var body: some View {
        let u = Self.U, part = partOf(id), taps = part?.tap == true
        ZStack {
            // Taller than the slot: the page under sticks out below it.
            Canvas { ctx, _ in Self.sheet(&ctx, under: taps) }
                .frame(width: 100 * u, height: 110 * u)
                .position(x: 50 * u, y: 55 * u)
                .shadow(color: .black.opacity(0.45), radius: (down ? 1 : 2.5) * u * 2, x: 0, y: (down ? 2 : 6) * u)
            if let left {
                Rectangle().fill(Color(hex: Press.yellow))
                    .frame(width: 80 * u * CGFloat(left), height: 26 * u)
                    .position(x: (10 + 40 * CGFloat(left)) * u, y: 25.5 * u)
            }
            Text(part?.news ?? "").font(Self.FACE).foregroundColor(Color(hex: Press.ink)).fixedSize()
                .position(x: 50 * u, y: 25.5 * u)
            if let picture = itemPicture(id) {
                Image(uiImage: picture).resizable().scaledToFit().frame(width: 64 * u, height: 64 * u)
                    .position(x: 50 * u, y: 67 * u)
            }
        }
        .frame(width: 100 * u, height: 100 * u)
        .rotationEffect(.degrees(-4))
    }

    private static func sheet(_ ctx: inout GraphicsContext, under: Bool) {
        ctx.scaleBy(x: U, y: U)
        let page = { (x: CGFloat, y: CGFloat, w: CGFloat) in Path(roundedRect: CGRect(x: x, y: y, width: w, height: 100), cornerRadius: 2) }
        if under { ctx.fill(page(4, 6, 94), with: .color(Color(hex: Press.fold))) }
        ctx.fill(page(4, 0, 92), with: .color(Color(hex: Press.paper)))
        ctx.fill(Path(CGRect(x: 11, y: 7.5, width: 78, height: 3)), with: .color(Color(hex: Press.ink)))
        let photo = CGRect(x: 11, y: 41, width: 78, height: 52)
        ctx.fill(Path(photo), with: .color(Color(hex: UIPalette.itemPhoto)))
        // The printed dots, 8 apart on a grid turned 35 degrees, coming in from the top left corner.
        ctx.clip(to: Path(photo))
        let a = CGFloat(35 * Double.pi / 180), c = cos(a), s = sin(a)
        for i in -2..<16 {
            for j in -8..<13 {
                let gx = CGFloat(i) * 8 + 4, gy = CGFloat(j) * 8 + 4
                let x = gx * c - gy * s, y = gx * s + gy * c
                guard photo.insetBy(dx: -3, dy: -3).contains(CGPoint(x: x, y: y)) else { continue }
                let along = ((x - photo.minX) / photo.width + (y - photo.minY) / photo.height) / 2
                let ink = Double(max(0, min(1, (along - 0.1) / 0.9))) * 0.55
                ctx.fill(Path(ellipseIn: CGRect(x: x - 2.4, y: y - 2.4, width: 4.8, height: 4.8)), with: .color(Color(hex: Press.ink, ink)))
            }
        }
    }
}

/// `page-slap`: a new page coming down, 1 as it starts and 0 as it lies. The slot's spring takes it a little past.
private struct PageSlap: ViewModifier {
    var u: Double
    func body(content: Content) -> some View {
        content.scaleEffect(1 + 0.8 * CGFloat(u)).rotationEffect(.degrees(-16 * u)).opacity(1 - u)
    }
}

/// `item-refused`: side to side and still again, once for each whole step of `n`.
private struct ItemShake: GeometryEffect {
    var n: CGFloat
    var animatableData: CGFloat {
        get { n }
        set { n = newValue }
    }
    func effectValue(size: CGSize) -> ProjectionTransform {
        let u = n - n.rounded(.down)
        return ProjectionTransform(CGAffineTransform(translationX: -6 * (1 - u) * sin(u * 4 * .pi), y: 0))
    }
}

/// src/game/ridechip.js: who is aboard, right of the stick: a live portrait of them (UI/RidePortrait.swift), or under
/// `-riderchip classic` the glyph they wore on the kerb, in its color, drawn flat.
struct RideChipView: View {
    @ObservedObject var model: HUDModel
    var layout: HUDLayout
    @Environment(\.accessibilityReduceMotion) private var still
    /// `LINE`, in the glyph's own units, and the drawing's side.
    private static let LINE: CGFloat = 0.26, SIZE: CGFloat = 34

    var body: some View {
        let shown = model.hudReady && !model.hudAway && !model.replaying && !model.gameOver
        // The glyph or the disc fills the screen as far as SwiftUI knows (`position`), so it grows from its own middle.
        let at = RidePortrait.on ? layout.riders(model.ride?.count ?? 1).mid : layout.carrying(0).mid
        let anchor = UnitPoint(x: at.x / max(1, layout.size.width), y: at.y / max(1, layout.size.height))
        ZStack {
            if shown, let ride = model.ride {
                Group {
                    if RidePortrait.on {
                        RidePortraitView(live: model.portrait, count: ride.count, color: Color(hex: ride.color), leftAt: ride.leftAt)
                            .position(layout.riders(ride.count).mid)
                    } else {
                        chip(ride).position(layout.carrying(0).mid)
                    }
                }
                    // Somebody in while the last one is still getting out has an entrance of their own.
                    .id(ride.boarded)
                    .transition(still ? .opacity : .asymmetric(insertion: .scale(scale: 0.3, anchor: anchor).combined(with: .opacity), removal: .opacity))
            }
        }
        .animation(.spring(response: 0.36, dampingFraction: 0.58), value: model.ride?.boarded)
        .animation(.spring(response: 0.36, dampingFraction: 0.58), value: shown)
        // Made with the HUD, so the first pickup builds nothing.
        .onAppear { if RidePortrait.on { _ = RidePortraitRenderer.shared } }
        .allowsHitTesting(false)
        .accessibilityElement()
        .accessibilityLabel((model.ride?.count ?? 1) > 1 ? "\(model.ride!.count) riders aboard" : "Rider aboard")
        .accessibilityHidden(model.ride == nil)
    }

    private func chip(_ ride: HUDModel.Ride) -> some View {
        Canvas { ctx, size in
            let parts = RiderGlyph.outlines(ride.glyph), all = parts.flatMap { $0 }
            guard let x0 = all.map(\.x).min(), let x1 = all.map(\.x).max(), let y0 = all.map(\.y).min(), let y1 = all.map(\.y).max() else { return }
            let k = size.width / (CGFloat(max(x1 - x0, y1 - y0)) + Self.LINE)
            for points in parts {
                var path = Path()
                path.addLines(points.map { CGPoint(x: size.width / 2 + CGFloat($0.x - (x0 + x1) / 2) * k, y: size.height / 2 - CGFloat($0.y - (y0 + y1) / 2) * k) })
                path.closeSubpath()
                // The line under its own fill, so a bust in front keeps its outline against those behind.
                ctx.stroke(path, with: .color(.black), style: StrokeStyle(lineWidth: Self.LINE * k, lineJoin: .round))
                ctx.fill(path, with: .color(Color(hex: ride.color)))
            }
        }
        .frame(width: Self.SIZE, height: Self.SIZE)
        .shadow(color: Color(rgb: 20, 40, 55, 0.65), radius: 3, x: 0, y: 2)
    }
}

/// src/game/heatmeter.js: how badly the police want the taxi, and whether one can see it. The label and
/// the colour say why the bar is or is not moving.
private struct HeatMeterView: View {
    var heat: HUDModel.HeatState

    var body: some View {
        let tint = Color(hex: heat.scared ? UIPalette.spookOrb : heat.seen ? UIPalette.alarm : UIPalette.heatHidden)
        VStack(spacing: 5) {
            Text(heat.scared ? "COPS ON THE RUN" : heat.seen ? "LOSE THE COPS" : "OUT OF SIGHT")
                .font(.game(13, 700)).tracking(1.04)
                .foregroundColor(tint)
                // Red on a sunlit wall is unreadable bare.
                .shadow(color: Color(rgb: 18, 19, 24, 0.85), radius: 1.5)
                .shadow(color: Color(rgb: 18, 19, 24, 0.9), radius: 1, x: 0, y: 1)
                .fixedSize()
                .frame(height: 14)
            ZStack(alignment: .leading) {
                Capsule().fill(Color(rgb: 18, 19, 24, 0.55))
                    .shadow(color: .black.opacity(0.25), radius: 1, x: 0, y: 1)
                Rectangle().fill(tint).frame(width: ShiftBarView.WIDTH * CGFloat(heat.fill))
            }
            .frame(width: ShiftBarView.WIDTH, height: 8)
            .clipShape(Capsule())
        }
    }
}

/// src/game/shiftbar.js: "SHIFT 1" over a bar the little taxi drives along, one notch per drop-off.
/// `-shiftclock classic` and untimed waves; the default is UI/ShiftMeterView.swift.
struct ShiftBarView: View {
    var bar: HUDModel.ShiftBarState
    static let WIDTH: CGFloat = 148
    /// The label's line, the gap under it, the track.
    static let LABEL: CGFloat = 14, GAP: CGFloat = 5, TRACK: CGFloat = 8
    /// How the start screen's big one differs (UI/ShiftStartView.swift). Drawn at `k` times the size and
    /// not scaled up afterwards, which would blur it.
    struct Big {
        var k: CGFloat
        var label: Double
        /// The lighter track over the dark glass, which cannot be seen on black.
        var lit: Double
        /// Riders counted in so far: a notch stands once the one after it is.
        var counted: Int
    }
    var big: Big? = nil
    @State private var hop = Date.distantPast
    @Environment(\.accessibilityReduceMotion) private var still

    var body: some View {
        let onBreak = bar.breakSecs > 0
        let k = big?.k ?? 1, width = ShiftBarView.WIDTH * k
        let frac = CGFloat(bar.quota > 0 ? min(1, max(0, Double(bar.done) / Double(bar.quota))) : 0)
        VStack(spacing: ShiftBarView.GAP * k) {
            let (words, late) = ShiftBar.label(shift: bar.shift, done: bar.done, quota: bar.quota, breakSecs: bar.breakSecs, clock: bar.clock, event: bar.event, eventClock: bar.eventClock)
            // `.is-late`: red, and out to 1.12 and back once a second. Still under Reduce Motion.
            TimelineView(.animation(paused: !late || still)) { ctx in
                let beat = late && !still ? 0.5 - 0.5 * cos(2 * .pi * ctx.date.timeIntervalSinceReferenceDate) : 0
                Text(words.uppercased())
                    .font(.game(13, 700, tabular: true)).tracking(1.04)
                    .foregroundColor(late ? Color(hex: UIPalette.alarm) : onBreak ? Color(hex: UIPalette.earn) : .white)
                    .hudShadow()
                    .fixedSize()
                    .scaleEffect((1 + 0.12 * beat) * k)
            }
            .opacity(big?.label ?? 1)
            .frame(height: ShiftBarView.LABEL * k)
            ZStack(alignment: .leading) {
                Capsule().fill(Color(rgb: 18, 19, 24, 0.55))
                    .shadow(color: .black.opacity(0.25), radius: 1, x: 0, y: 1)
                if let big { Capsule().fill(Color(hex: UIPalette.shiftStartTrack)).opacity(big.lit) }
                Capsule().fill(Color(hex: UIPalette.taxiBody)).frame(width: width * frac)
                ForEach(1..<max(1, bar.quota), id: \.self) { i in
                    RoundedRectangle(cornerRadius: k).fill(Color(hex: UIPalette.ink, 0.7))
                        .frame(width: 2 * k, height: 6 * k)
                        .offset(x: width * CGFloat(i) / CGFloat(bar.quota) - k)
                        .opacity(big.map { $0.counted > i } ?? true ? 1 : 0)
                }
                TimelineView(.animation(paused: Date().timeIntervalSince(hop) > 0.6)) { ctx in
                    let p = min(1, max(0, ctx.date.timeIntervalSince(hop) / 0.55))
                    MiniTaxi()
                        .frame(width: 26 * k, height: 15 * k)
                        .rotationEffect(.degrees(Keyframes.perSpan(p, .rise, [(0, 0), (0.35, -6), (0.7, 0), (1, 0)])))
                        .offset(y: Keyframes.perSpan(p, .rise, [(0, 0), (0.35, -5), (0.7, 0), (0.85, -1), (1, 0)]))
                        .shadow(color: .black.opacity(0.35), radius: 0.5, x: 0, y: 1)
                }
                // `left: pct; bottom: 3px; translate: -60% 0` on a 26 × 15 box over the 8px track.
                .offset(x: width * frac - 0.6 * 26 * k, y: (-(15 - 8) / 2 - 3) * k)
            }
            .frame(width: width, height: ShiftBarView.TRACK * k)
            .animation(.rise(0.55), value: frac)
        }
        .onChange(of: bar.done) { now in if now > 0 { hop = Date() } }
    }
}

/// shiftbar.js `miniTaxi()`: the side-on cab, drawn in its 26 × 15 viewBox.
struct MiniTaxi: View {
    var body: some View {
        Canvas { ctx, size in
            ctx.scaleBy(x: size.width / 26, y: size.height / 15)
            let ink = Color(hex: UIPalette.ink)
            let paint = Color(hex: UIPalette.taxiBody)
            let line = StrokeStyle(lineWidth: 1.3, lineJoin: .round)
            func body(_ p: Path) {
                ctx.fill(p, with: .color(paint))
                ctx.stroke(p, with: .color(ink), style: line)
            }
            body(Path(roundedRect: CGRect(x: 10.8, y: 0.9, width: 4.4, height: 2.2), cornerRadius: 0.6))
            var roof = Path()
            roof.move(to: CGPoint(x: 6, y: 7))
            roof.addLine(to: CGPoint(x: 8.8, y: 3))
            roof.addQuadCurve(to: CGPoint(x: 9.8, y: 2.6), control: CGPoint(x: 9.2, y: 2.6))
            roof.addLine(to: CGPoint(x: 16.6, y: 2.6))
            roof.addQuadCurve(to: CGPoint(x: 17.6, y: 3), control: CGPoint(x: 17.2, y: 2.6))
            roof.addLine(to: CGPoint(x: 21, y: 7))
            roof.closeSubpath()
            body(roof)
            var hull = Path()
            hull.move(to: CGPoint(x: 1.6, y: 7.6))
            hull.addQuadCurve(to: CGPoint(x: 2.6, y: 6.6), control: CGPoint(x: 1.6, y: 6.6))
            hull.addLine(to: CGPoint(x: 23, y: 6.6))
            hull.addQuadCurve(to: CGPoint(x: 24.4, y: 8), control: CGPoint(x: 24.4, y: 6.6))
            hull.addLine(to: CGPoint(x: 24.4, y: 11.2))
            hull.addQuadCurve(to: CGPoint(x: 23.6, y: 12), control: CGPoint(x: 24.4, y: 12))
            hull.addLine(to: CGPoint(x: 2.4, y: 12))
            hull.addQuadCurve(to: CGPoint(x: 1.6, y: 11.2), control: CGPoint(x: 1.6, y: 12))
            hull.closeSubpath()
            body(hull)
            var w1 = Path()
            w1.move(to: CGPoint(x: 8.6, y: 6.4)); w1.addLine(to: CGPoint(x: 10.2, y: 4))
            w1.addLine(to: CGPoint(x: 12.6, y: 4)); w1.addLine(to: CGPoint(x: 12.6, y: 6.4)); w1.closeSubpath()
            var w2 = Path()
            w2.move(to: CGPoint(x: 13.8, y: 6.4)); w2.addLine(to: CGPoint(x: 13.8, y: 4))
            w2.addLine(to: CGPoint(x: 16.2, y: 4)); w2.addLine(to: CGPoint(x: 18.4, y: 6.4)); w2.closeSubpath()
            ctx.fill(w1, with: .color(ink))
            ctx.fill(w2, with: .color(ink))
            ctx.fill(Path(ellipseIn: CGRect(x: 4.6, y: 9.8, width: 4.8, height: 4.8)), with: .color(ink))
            ctx.fill(Path(ellipseIn: CGRect(x: 16.8, y: 9.8, width: 4.8, height: 4.8)), with: .color(ink))
        }
    }
}

/// `#pause`: the ⏸ at the top right, a ▶ while paused. Lives above the pause veil.
struct PauseButton: View {
    @ObservedObject var model: HUDModel
    var layout: HUDLayout
    var actions: GameUIActions

    var body: some View {
        // Shown with the HUD and kept up over the pause menu; off at the title and the run end.
        let shown = (model.hudReady && !model.hudAway && !model.replaying && model.screen == .playing) || model.paused
        button
        .position(layout.pause.mid)
        .opacity(shown ? 1 : 0)
        .offset(y: shown ? 0 : -(HUDLayout.PAUSE_W + layout.hudTop + 8))
        .animation(.rise(0.85), value: shown)
        .allowsHitTesting(shown)
    }

    @ViewBuilder private var button: some View {
        #if os(tvOS)
        glyph   // Not a button: tvOS focused it, the only one up in a run, and drew a white plate on it.
        #else
        Button {
            if model.paused { actions.resume() } else { actions.pause() }
        } label: { glyph }
        .buttonStyle(.plain)
        #endif
    }

    private var glyph: some View {
        ZStack {
            if model.paused {
                PlayGlyph().fill(Color.white).frame(width: 20, height: 22)
            } else {
                PauseGlyph().fill(Color.white).frame(width: 18, height: 23)
            }
        }
        .hudShadow()
        .frame(width: HUDLayout.PAUSE_W, height: HUDLayout.PAUSE_W)
        .contentShape(Rectangle())
    }
}

/// assets/hud/pause.svg: two slabs with a slanted end each, in a 28 × 36 box.
private struct PauseGlyph: Shape {
    func path(in rect: CGRect) -> Path {
        let kx = rect.width / 28, ky = rect.height / 36
        var p = Path()
        p.move(to: CGPoint(x: 12 * kx, y: 36 * ky))
        p.addLine(to: CGPoint(x: 0, y: 34.4913 * ky))
        p.addLine(to: CGPoint(x: 0, y: 0))
        p.addLine(to: CGPoint(x: 12 * kx, y: 0))
        p.closeSubpath()
        p.move(to: CGPoint(x: 16 * kx, y: 0))
        p.addLine(to: CGPoint(x: 28 * kx, y: 1.5087 * ky))
        p.addLine(to: CGPoint(x: 28 * kx, y: 36 * ky))
        p.addLine(to: CGPoint(x: 16 * kx, y: 36 * ky))
        p.closeSubpath()
        return p
    }
}

/// `.glyph-play`: `<polygon points="6,2.4 20.6,12 6,21.6"/>` in a 24 box.
private struct PlayGlyph: Shape {
    func path(in rect: CGRect) -> Path {
        let kx = rect.width / 24, ky = rect.height / 24
        var p = Path()
        p.move(to: CGPoint(x: 6 * kx, y: 2.4 * ky))
        p.addLine(to: CGPoint(x: 20.6 * kx, y: 12 * ky))
        p.addLine(to: CGPoint(x: 6 * kx, y: 21.6 * ky))
        p.closeSubpath()
        return p
    }
}

/// `#cargo-dock`: the load aboard. A spinning 3D model on the web (cargochip.js, its own small WebGL
/// canvas); its turn baked into a sheet per kind here (UI/CargoSpin.swift, tools/uiassets.mjs), with
/// the still of each kind as the fallback. It comes up two ways, as the web's
/// does: `flyIn` (a pickup) grows it from 0.45 and fades it up while it slides the last of the way
/// from where the lifted box faded, and anything else (a chip raised with nothing to fly from, and
/// every exit) is the stylesheet's pop.
struct CargoDock: View {
    @ObservedObject var model: HUDModel
    var layout: HUDLayout
    /// The flight's progress, 0 to 1 on cargochip.js's curve (it overshoots a hair on the way in).
    @State private var flight = 1.0
    /// When the load came aboard (cargochip.js `carryAt`): the turn starts square from here.
    @State private var aboardAt = Date()

    var body: some View {
        let shown = model.cargoKind != nil && model.hudReady && !model.hudAway && !model.replaying && !model.gameOver
        let dock = model.cargoDock(layout)
        let name = model.cargoKind == "food" ? "cargo-chip-food" : model.cargoKind == "donut" ? "cargo-chip-donut" : "cargo-chip"
        let fly = model.cargoFlight
        CargoSpinView(kind: model.cargoKind, since: aboardAt) { Group {
            if UIImage(named: name) != nil {
                Image(name).resizable()
            } else if UIImage(named: "cargo-chip") != nil {
                Image("cargo-chip").resizable()
            } else {
                RoundedRectangle(cornerRadius: 6).fill(Color(hex: 0xC8935A))
                    .overlay(RoundedRectangle(cornerRadius: 6).strokeBorder(Color(hex: UIPalette.ink), lineWidth: 2))
                    .padding(8)
            }
        } }
        .frame(width: HUDLayout.CARGO_D, height: HUDLayout.CARGO_D)
        // `#cargo-chip`'s `filter: drop-shadow(0 2px 6px rgba(20, 40, 55, 0.65))`, `#hud`'s own lift.
        .shadow(color: Color(red: 20 / 255, green: 40 / 255, blue: 55 / 255).opacity(0.65), radius: 3, x: 0, y: 2)
        .modifier(CargoFlightEffect(p: flight, ox: fly?.ox ?? 0, oy: fly?.oy ?? 0))
        .position(dock.mid)
        // Over to the rider's place as they get out, and out of it as one gets in.
        .animation(.pop(0.3), value: model.ride == nil)
        .opacity(shown ? 1 : 0)
        .scaleEffect(shown || fly != nil ? 1 : 0.6, anchor: UnitPoint(x: dock.midX / max(1, layout.size.width), y: dock.midY / max(1, layout.size.height)))
        // `.is-flying` kills the transition: the flight is the arrival, and a pop under it would be a
        // second fade on the same property.
        .animation(fly != nil ? nil : .pop(0.3), value: shown)
        .allowsHitTesting(false)
        .onAppear {
            // `-cargoflyat <p>`: a stills aid, the flight held at progress p (with `-uipreview cargofly`).
            if fly != nil, UserDefaults.standard.object(forKey: "cargoflyat") != nil { flight = UserDefaults.standard.double(forKey: "cargoflyat") }
        }
        .onChange(of: model.cargoKind != nil) { on in if on { aboardAt = Date() } }
        .onChange(of: fly?.id) { id in
            guard id != nil else { flight = 1; return }
            if UserDefaults.standard.object(forKey: "cargoflyat") != nil { flight = UserDefaults.standard.double(forKey: "cargoflyat"); return }
            var t = Transaction()
            t.disablesAnimations = true
            withTransaction(t) { flight = 0 }
            DispatchQueue.main.async {
                withAnimation(.timingCurve(0.22, 1.12, 0.36, 1, duration: CargoFlightEffect.FLY_MS / 1000)) { flight = 1 }
            }
        }
    }
}

/// cargochip.js `flyIn`'s keyframes on one progress `p` (the option easing is the whole
/// animation's, as a Web Animation's is): from `translate(ox, oy) scale(0.45)` at opacity 0, opaque
/// by 45%, to home at scale 1. Transform runs the whole way (keyframe 2 names none); opacity is
/// linear in `p` up to 0.45 and stays 1 after it, overshoot included.
struct CargoFlightEffect: ViewModifier, Animatable {
    static let FLY_MS = 460.0
    static let START_SCALE = 0.45
    static let OPAQUE_AT = 0.45
    var p: Double
    var ox: Double
    var oy: Double
    var animatableData: Double {
        get { p }
        set { p = newValue }
    }
    func body(content: Content) -> some View {
        content
            .scaleEffect(CargoFlightEffect.START_SCALE + (1 - CargoFlightEffect.START_SCALE) * p)   // about its centre
            .offset(x: ox * (1 - p), y: oy * (1 - p))
            .opacity(min(1, max(0, p / CargoFlightEffect.OPAQUE_AT)))
    }
}
