// The HUD pieces that follow something in the world, placed from screen points the game projects:
// the marker over the taxi (src/game/taximarker.js), the off-screen fare pointers
// (src/game/farepointers.js), the "$12" and "BIG AIR 2x" pops (main.js `popEarning`, `popLabel`),
// the siren glow and the tutorial's spotlight.
import SwiftUI

/// `#taxi-marker`: a yellow triangle held still over the cab's roof.
struct TaxiMarkerView: View {
    @ObservedObject var model: HUDModel
    @ObservedObject var live: PinsLive
    static let W: CGFloat = 18
    static let H: CGFloat = 15
    static let STROKE: CGFloat = 1.5
    static let GAP_PX: CGFloat = 22

    var body: some View {
        if let at = live.taxiMarker, model.inRun, !model.replaying {
            let vh = TaxiMarkerView.H + 2 * TaxiMarkerView.STROKE
            Group {
                MarkerTriangle()
                    .fill(Color(hex: UIPalette.taxiBody))
                    .overlay(MarkerTriangle().stroke(Color(hex: UIPalette.taxiTrim), style: StrokeStyle(lineWidth: TaxiMarkerView.STROKE, lineJoin: .round)))
                    .frame(width: TaxiMarkerView.W, height: TaxiMarkerView.H)
                    .shadow(color: .black.opacity(0.35), radius: 0.75, x: 0, y: 1)
                    .position(x: at.x, y: at.y - TaxiMarkerView.GAP_PX - vh / 2)
            }
            .opacity(model.taxiMarkerOn ? 1 : 0)
            .animation(.cssEase(0.25), value: model.taxiMarkerOn)
            .allowsHitTesting(false)
        }
    }
}

private struct MarkerTriangle: Shape {
    func path(in r: CGRect) -> Path {
        var p = Path()
        p.move(to: CGPoint(x: r.minX, y: r.minY))
        p.addLine(to: CGPoint(x: r.maxX, y: r.minY))
        p.addLine(to: CGPoint(x: r.midX, y: r.maxY))
        p.closeSubpath()
        return p
    }
}

/// `#fare-pointers`: an arrow on the screen edge for the drop-off, a pin with its countdown pie for
/// each rider waiting out of frame.
struct FarePointersView: View {
    @ObservedObject var model: HUDModel
    @ObservedObject var live: PointersLive
    var layout: HUDLayout

    var body: some View {
        if model.inRun && !model.replaying {
            ZStack(alignment: .topLeading) {
                ForEach(Array(live.pointers.enumerated()), id: \.element.id) { index, pointer in
                    if pointer.edgePie {
                        if let e = pointer.edge, !e.bare {
                            FarePointerView(pointer: pointer, aim: .init(x: e.x, y: e.y, angleDeg: e.angleDeg), index: index,
                                            held: model.heldPointer == pointer.id, edgeArrow: true, edgeSize: e.size)
                                .opacity(e.alpha)
                        }
                    } else if let aim = FarePointers.aim(sx: pointer.screen.x, sy: pointer.screen.y, w: layout.size.width, h: layout.size.height, safe: layout.safe, dropoff: pointer.dropoff, controls: layout.controls, aboard: model.aboardBox(layout)) {
                        FarePointerView(pointer: pointer, aim: aim, index: index, held: model.heldPointer == pointer.id)
                    }
                }
            }
            .frame(width: layout.size.width, height: layout.size.height, alignment: .topLeading)
            .allowsHitTesting(false)
        }
    }
}

private struct FarePointerView: View {
    var pointer: HUDModel.FarePointer
    var aim: FarePointers.Aim
    var index: Int
    /// `.is-held > span { scale: 0.86 }`, eased over 0.09s: the press dip (farepointers.js `hold`).
    var held = false
    /// `.is-edge`: the edge pie's small arrow beside the rider's own 3D pie.
    var edgeArrow = false
    var edgeSize = FarePointers.EDGE_ARROW_SIZE
    @State private var knockAt = Date.distantPast

    var body: some View {
        let d = edgeArrow ? edgeSize : pointer.dropoff ? FarePointers.DROPOFF_SIZE : FarePointers.PIN_SIZE
        // At the game's 60, not the screen's 120: the arrow itself only moves with the frame.
        TimelineView(.animation(minimumInterval: 1 / 60)) { ctx in
            // `fare-pointer-nudge 1.3s ease-in-out infinite`, each pointer a golden-ratio step out of phase.
            let t = ctx.date.timeIntervalSinceReferenceDate + Double(index) * FarePointers.NUDGE_PHASE_STEP
            let half = (t / 0.65).truncatingRemainder(dividingBy: 2)
            let n = CubicBezier.easeInOut(half < 1 ? half : 2 - half)
            let since = ctx.date.timeIntervalSince(knockAt) * 1000
            let knock = since < FarePointers.KNOCK_MS
                ? Keyframes.perSpan(since / FarePointers.KNOCK_MS, .easeInOut, [(0, 1), (FarePointers.KNOCK_PEAK_AT, pointer.knockPeak), (1, 1)])
                : 1
            Canvas { g, size in
                g.translateBy(x: size.width / 2, y: size.height / 2)
                g.scaleBy(x: d / 32, y: d / 32)
                let ink = Color(hex: 0x0A1615)
                let paint = Color(hex: pointer.color)
                // `vector-effect: non-scaling-stroke`: 1.5 on screen whatever the pointer's size.
                let line = StrokeStyle(lineWidth: 1.5 * 32 / d, lineJoin: .round)
                if pointer.dropoff || edgeArrow {
                    var p = Path()
                    p.move(to: CGPoint(x: 13, y: 0)); p.addLine(to: CGPoint(x: -9, y: -10))
                    p.addLine(to: CGPoint(x: -4, y: 0)); p.addLine(to: CGPoint(x: -9, y: 10)); p.closeSubpath()
                    g.fill(p, with: .color(paint))
                    g.stroke(p, with: .color(ink), style: line)
                } else {
                    // "M15.5 0 L6.45 7.64 A10 10 0 1 1 6.45 -7.64 Z": a disc of 10 with a nose to 15.5.
                    var p = Path()
                    let a = atan2(7.64, 6.45)
                    p.move(to: CGPoint(x: 15.5, y: 0))
                    p.addLine(to: CGPoint(x: 6.45, y: 7.64))
                    p.addArc(center: .zero, radius: 10, startAngle: .radians(a), endAngle: .radians(-a), clockwise: false)
                    p.closeSubpath()
                    g.fill(p, with: .color(paint))
                    g.stroke(p, with: .color(ink), style: line)
                    g.fill(Path(ellipseIn: CGRect(x: -6.6, y: -6.6, width: 13.2, height: 13.2)), with: .color(ink.opacity(0.82)))
                    // The pie stays upright: `.pin-face` is turned back by the pointer's own angle.
                    g.rotate(by: .degrees(-aim.angleDeg))
                    let sweep = FarePointers.pieSweep(pointer.slicesLeft)
                    let r = FarePointers.PIN_PIE_R
                    if sweep >= 2 * .pi - 1e-6 {
                        g.fill(Path(ellipseIn: CGRect(x: -r, y: -r, width: 2 * r, height: 2 * r)), with: .color(paint))
                    } else if sweep > 0 {
                        var pie = Path()
                        pie.move(to: .zero)
                        pie.addArc(center: .zero, radius: r, startAngle: .radians(-.pi / 2), endAngle: .radians(-.pi / 2 + sweep), clockwise: false)
                        pie.closeSubpath()
                        g.fill(pie, with: .color(paint))
                    }
                }
            }
            .frame(width: d * 1.5, height: d * 1.5)
            .scaleEffect(held ? 0.86 : 1)
            .animation(.cssEase(0.09), value: held)
            .shadow(color: Color(rgb: 10, 20, 30, 0.45), radius: 2, x: 0, y: 2)
            .scaleEffect((1 + 0.06 * n) * knock)
            .offset(x: 3 * n)
            .rotationEffect(.degrees(aim.angleDeg))
            .position(x: aim.x, y: aim.y)
        }
        .onChange(of: pointer.knocks) { _ in knockAt = Date() }
    }
}

/// `.earning`: the pops. A payout appears mid-screen, holds, and flies to the cash counter; a label
/// rises off the taxi and fades where it is.
struct PopsView: View {
    @ObservedObject var model: HUDModel
    var layout: HUDLayout

    /// main.js `counterScreenPos()`: the middle of `.money`.
    private var counter: CGPoint {
        let digits = CGFloat(String(model.shownMoney).count + 1)
        return CGPoint(x: layout.hudLeft + digits * 22.5 / 2, y: layout.hudTop + HUDLayout.HUD_ROW / 2)
    }

    var body: some View {
        if !model.earnings.isEmpty || !model.labels.isEmpty {
            TimelineView(.animation) { ctx in
                ZStack(alignment: .topLeading) {
                    ForEach(model.labels) { label in labelView(label, ctx.date) }
                    ForEach(model.earnings) { earning in earningView(earning, ctx.date) }
                }
                .frame(width: layout.size.width, height: layout.size.height, alignment: .topLeading)
            }
            .allowsHitTesting(false)
        }
    }

    private static let RISE_MS = HUDModel.RISE_MS
    private static let FLY_MS = 380.0
    private static let COMBO_TALLY_MS = 520.0

    @ViewBuilder private func earningView(_ e: HUDModel.Earning, _ now: Date) -> some View {
        let ms = now.timeIntervalSince(e.began) * 1000
        // A combo payout (main.js `popComboPayout`, L6323): the price pops, then tallies up in the
        // combo colour with a punch, waits 380 ms and flies home. The meter's own flight into the
        // price comes first only when the meter is on screen, which it is not on the default path
        // (it rides the hidden fuel gauge, `body.fuel-bottomless`), so the tally starts as the pop lands.
        let combo = e.tallyTo != nil
        // A group is counted out first, a rider a beat.
        let seatMs = Double(e.seats - 1) * HUDModel.SEAT_BEAT_MS
        let tallyAt = PopsView.RISE_MS + seatMs
        let counting = ms >= PopsView.RISE_MS && ms < tallyAt
        let beat = max(0, ms - PopsView.RISE_MS) / HUDModel.SEAT_BEAT_MS
        let seat = min(e.seats, 2 + Int(beat))
        let flyAt = combo ? tallyAt + PopsView.COMBO_TALLY_MS + 380 : tallyAt
        let rise = min(1, ms / PopsView.RISE_MS)
        let fly = e.wipe != nil ? 0 : min(1, max(0, (ms - flyAt) / PopsView.FLY_MS))
        let flown = CubicBezier.easeInOut(fly)
        let target = e.to ?? counter
        let tally = min(1, max(0, (ms - tallyAt) / PopsView.COMBO_TALLY_MS))
        let punch: Double = combo && ms >= tallyAt && ms < flyAt
            ? Keyframes.whole(tally, .easeOut, [(0, 1), (0.18, 1.45), (0.45, 0.92), (0.7, 1.06), (1, 1)])
            : counting ? Keyframes.whole(beat - floor(beat), .easeOut, [(0, 1), (0.3, 1.2 + 0.12 * Double(seat)), (1, 1)]) : 1
        let opacity = ms < PopsView.RISE_MS ? Keyframes.whole(rise, .rise, [(0, 0), (0.35, 1), (1, 1)]) : ms < flyAt ? 1 : 1 - flown
        let scale = (ms < PopsView.RISE_MS ? Keyframes.whole(rise, .rise, [(0, 0.7), (0.35, 1.12), (1, 1)]) : ms < flyAt ? punch : 1 - 0.45 * flown)
        let lift = ms < PopsView.RISE_MS ? Keyframes.whole(rise, .rise, [(0, 10), (0.35, 0), (1, 0)]) : 0
        let text: String = {
            if e.seats > 1, ms >= PopsView.RISE_MS, ms < tallyAt || !combo {
                return "$\(HUDModel.seatShare(combo ? e.tallyFrom : e.amount, e.seats, seat))"
            }
            guard let to = e.tallyTo, ms >= tallyAt else { return e.text }
            let eased = 1 - pow(1 - tally, 3)
            return "$\(Int((Double(e.tallyFrom) + Double(to - e.tallyFrom) * eased).rounded()))"
        }()
        let color = combo && ms >= tallyAt ? UIPalette.combo : e.color
        StrokedText(text: text, size: 27, weight: 700, fill: Color(hex: color), width: 4.86, tabular: true)
            .mask(alignment: .trailing) { wiping(e, now) }
            .scaleEffect(scale)
            .opacity(opacity)
            .onChange(of: ms >= flyAt) { due in if due { model.burstIntoBills(e.id) } }
            .position(x: e.start.x + (target.x - e.start.x) * flown, y: e.start.y + lift + (target.y - e.start.y) * flown)
            .onChange(of: ms >= flyAt + PopsView.FLY_MS && e.wipe == nil) { done in
                if done {
                    model.removeEarning(e.id)
                    model.rollMoney(up: e.up)
                }
            }
            .onChange(of: e.wipe.map { now.timeIntervalSince($0.began) * 1000 >= $0.ms } ?? false) { gone in
                if gone { model.removeEarning(e.id) }
            }
    }

    /// `clip-path: inset(-20% ... )`, its left edge going from -20% to 110%: how much of the number is
    /// left as its bills leave it. Bigger than the box, since the outline is painted outside it.
    @ViewBuilder private func wiping(_ e: HUDModel.Earning, _ now: Date) -> some View {
        if let w = e.wipe {
            let gone = min(1, max(0, now.timeIntervalSince(w.began) * 1000 / w.ms))
            GeometryReader { geo in
                Rectangle()
                    .frame(width: max(0, geo.size.width * (1.4 - 1.3 * gone)), height: geo.size.height * 1.4)
                    .position(x: geo.size.width * (1.2 - (1.4 - 1.3 * gone) / 2), y: geo.size.height / 2)
            }
        } else {
            Rectangle().padding(-20)
        }
    }

    @ViewBuilder private func labelView(_ l: HUDModel.Label, _ now: Date) -> some View {
        let ms = now.timeIntervalSince(l.began) * 1000
        let p = min(1, ms / l.ms)
        let a = 420 / l.ms, b = 1 - 350 / l.ms
        let cleared = l.clearedAt.map { min(1, now.timeIntervalSince($0) * 1000 / HUDModel.LABEL_CLEAR_MS) } ?? 0
        let size: CGFloat = l.cls.contains("is-countdown") ? 80 : l.cls.contains("is-count") ? 40 : 20
        let fill = l.cls.contains("run-combo") ? UIPalette.combo : l.cls.contains("is-stolen") ? UIPalette.stolen : 0xFFFFFF
        StrokedText(text: l.text.uppercased(), size: size, weight: 700, fill: Color(hex: fill),
                    width: min(10, max(3.5, 0.18 * size)), tracking: 0.04 * size, tabular: l.cls.contains("is-count"))
            .scaleEffect(Keyframes.whole(p, .rise, [(0, 0.8), (a, 1.06), (b, 1), (1, 1)]))
            .opacity(Keyframes.whole(p, .rise, [(0, 0), (a, 1), (b, 1), (1, 0)]) * (1 - cleared))
            .position(x: l.start.x, y: l.start.y + Keyframes.whole(p, .rise, [(0, 4), (a, -26), (b, -34), (1, -44)]))
            .onChange(of: p >= 1 || cleared >= 1) { done in if done { model.removeLabel(l.id) } }
    }
}

/// `#siren-glow`: the cruiser's lights blooming on the glass, red and blue, blended as `screen`.
struct SirenGlowView: View {
    @ObservedObject var model: HUDModel

    var body: some View {
        if let glow = model.sirenGlow, model.inRun {
            GeometryReader { geo in
                // Red is the first CSS layer, so the top one; the two composite normally inside the
                // element, which is then blended `screen` over the frame (the compositing group).
                ZStack {
                    lamp(glow, 77, 155, 255, glow.blue, geo.size)
                    lamp(glow, 226, 75, 60, glow.red, geo.size)
                }
            }
            .compositingGroup()
            .blendMode(.screen)
            .allowsHitTesting(false)
        }
    }

    private func lamp(_ glow: HUDModel.SirenGlow, _ r: Double, _ g: Double, _ b: Double, _ k: Double, _ size: CGSize) -> some View {
        Rectangle().fill(RadialGradient(
            stops: [.init(color: Color(rgb: r, g, b, k), location: 0), .init(color: Color(rgb: r, g, b, k * 0.45), location: 0.45),
                    .init(color: Color(rgb: r, g, b, 0), location: 1)],
            center: UnitPoint(x: glow.center.x / max(1, size.width), y: glow.center.y / max(1, size.height)),
            startRadius: 0, endRadius: glow.radius))
    }
}

/// `#spotlight`: the tutorial dims the city round one warm pool of light; `#robber-spot` is the same
/// pool round the taxi while the robber's line stops the world (and hides the tutorial's meanwhile,
/// `body.robber-talk #spotlight { visibility: hidden }`).
struct SpotlightView: View {
    @ObservedObject var live: SpotLive
    @ObservedObject var model: HUDModel

    var body: some View {
        let over = model.gameOver || model.newMove != nil
        ZStack {
            Pool(spot: live.tutorial)
                .opacity(live.tutorial != nil && live.robber == nil && !over ? 1 : 0)
                .animation(.cssEase(0.45), value: live.tutorial != nil && live.robber == nil)
            Pool(spot: live.robber)
                .opacity(live.robber != nil && !over ? 1 : 0)
                .animation(.cssEase(0.45), value: live.robber != nil)
        }
        .allowsHitTesting(false)
    }

    /// Two radial gradients on one centre: the warm core over the darkening wash.
    private struct Pool: View {
        var spot: HUDModel.Spotlight?
        @State private var last: HUDModel.Spotlight? = nil

        var body: some View {
            GeometryReader { geo in
                // Kept where it was while it fades out, so it does not slide off to the middle.
                let spot = self.spot ?? last ?? HUDModel.Spotlight(center: CGPoint(x: geo.size.width / 2, y: geo.size.height / 2))
                let centre = UnitPoint(x: spot.center.x / max(1, geo.size.width), y: spot.center.y / max(1, geo.size.height))
                let far = 2 * hypot(geo.size.width, geo.size.height)
                ZStack {
                    Rectangle().fill(RadialGradient(
                        stops: [.init(color: Color(rgb: 6, 14, 22, 0), location: 0), .init(color: Color(rgb: 6, 14, 22, 0), location: spot.r0 / far),
                                .init(color: Color(rgb: 6, 14, 22, 0.78), location: spot.r1 / far), .init(color: Color(rgb: 6, 14, 22, 0.78), location: 1)],
                        center: centre, startRadius: 0, endRadius: far))
                    Rectangle().fill(RadialGradient(
                        colors: [Color(rgb: 255, 238, 198, 0.15), Color(rgb: 255, 238, 198, 0)],
                        center: centre, startRadius: 0, endRadius: spot.r0))
                }
            }
            .onChange(of: spot) { if let s = $0 { last = s } }
        }
    }
}
