// The full-screen beats between the screens: the day card (src/game/daycard.js), the cut to black
// (src/game/wipe.js), the closing iris (src/game/iris.js) and the black load screen with its bar
// (src/game/loadbar.js; the logo drop over it is 3D, src/game/splash.js, and belongs to the renderer).
import SwiftUI

/// `#day-card`: "FRIDAY" punched in over the city, held 1.5s, gone; a tap skips it.
struct DayCardView: View {
    @ObservedObject var model: HUDModel
    var layout: HUDLayout
    var actions: GameUIActions
    @State private var began = Date()
    @State private var outAt: Date? = nil
    @State private var shownId = -1

    var body: some View {
        if let card = model.dayCard {
            let vw = layout.size.width
            let wordSize: CGFloat = card.compact ? min(44, max(26, 0.08 * vw)) : min(84, max(40, 0.12 * vw))
            let subSize: CGFloat = card.compact ? min(20, max(13, 0.036 * vw)) : min(40, max(20, 0.06 * vw))
            let wordStroke: CGFloat = card.compact ? min(7, max(4, 0.13 * wordSize)) : min(14, max(6, 0.12 * wordSize))
            let subStroke: CGFloat = card.compact ? min(5, max(3, 0.16 * subSize)) : min(8, max(4, 0.14 * subSize))
            TimelineView(.animation) { ctx in
                let ms = ctx.date.timeIntervalSince(began) * 1000
                let out = outAt.map { min(1, ctx.date.timeIntervalSince($0) * 1000 / DayCardPace.OUT_MS) }
                VStack(spacing: card.compact ? 6 : 10) {
                    part(StrokedText(text: card.word.uppercased(), size: wordSize, width: wordStroke, tracking: 0.02 * wordSize), ms, out)
                        .frame(height: wordSize)
                    if let sub = card.sub {
                        part(StrokedText(text: sub.uppercased(), size: subSize, width: subStroke, tracking: 0.06 * subSize), ms - 120, out)
                            .frame(height: subSize)
                    }
                }
                .frame(width: vw, height: layout.size.height, alignment: card.compact ? .top : .center)
                .padding(.top, card.compact ? layout.safe.top + 0.19 * layout.size.height : 0)
            }
            .contentShape(Rectangle())
            .onTapGesture { if !card.compact { leave(card.id) } }
            .allowsHitTesting(!card.compact)
            .onAppear { start(card) }
            .onChange(of: card.id) { _ in start(card) }
        }
    }

    /// day-card-in: scale 1.6 → 1 and fade in over 0.38s on the pop curve; -out: to 0.92 and gone.
    private func part<V: View>(_ view: V, _ ms: Double, _ out: Double?) -> some View {
        let p = CubicBezier.pop(min(1, max(0, ms / DayCardPace.IN_MS)))
        let leaving = out.map { CubicBezier.easeIn($0) } ?? 0
        return view
            .scaleEffect(out == nil ? 1.6 - 0.6 * p : 1 - 0.08 * leaving)
            .opacity(out == nil ? min(1, max(0, p)) : 1 - leaving)
    }

    private func start(_ card: HUDModel.DayCard) {
        began = Date()
        outAt = nil
        shownId = card.id
        let id = card.id
        DispatchQueue.main.asyncAfter(deadline: .now() + (DayCardPace.IN_MS + DayCardPace.HOLD_MS) / 1000) { leave(id) }
    }

    private func leave(_ id: Int) {
        guard model.dayCard?.id == id, outAt == nil else { return }
        outAt = Date()
        DispatchQueue.main.asyncAfter(deadline: .now() + DayCardPace.OUT_MS / 1000) {
            guard model.dayCard?.id == id else { return }
            model.dayCard = nil
            actions.dayCardClosed()
        }
    }
}

/// `#wipe`: to black in 160ms, the swap behind it, a short hold, back in 300ms.
struct WipeView: View {
    @ObservedObject var model: HUDModel
    @State private var black = false

    var body: some View {
        Color.black
            .opacity(black ? 1 : 0)
            .allowsHitTesting(model.wipeCovering)
            .onChange(of: model.wipe?.id) { _ in
                guard let cut = model.wipe else { return }
                withAnimation(.cssEaseIn(Wipe.OUT_MS / 1000)) { black = true }
                DispatchQueue.main.asyncAfter(deadline: .now() + Wipe.OUT_MS / 1000) {
                    cut.atBlack()
                    DispatchQueue.main.asyncAfter(deadline: .now() + cut.holdMs / 1000) {
                        withAnimation(.cssEaseOut(Wipe.IN_MS / 1000)) { black = false }
                        DispatchQueue.main.asyncAfter(deadline: .now() + Wipe.IN_MS / 1000) {
                            if model.wipe?.id == cut.id {
                                model.wipe = nil
                                model.wipeCovering = false
                            }
                        }
                    }
                }
            }
    }
}

/// `#iris`: black with a round hole closing on the taxi; a tap skips it.
struct IrisView: View {
    @ObservedObject var model: HUDModel
    var layout: HUDLayout
    var actions: GameUIActions

    var body: some View {
        if let iris = model.iris {
            let far = Iris.far(cx: iris.center.x, cy: iris.center.y, width: layout.size.width, height: layout.size.height)
            let r = Iris.irisRadius(iris.ms, far, iris.holdRadius)
            Canvas { g, size in
                var p = Path(CGRect(origin: .zero, size: size))
                if r > 0.5 { p.addEllipse(in: CGRect(x: iris.center.x - r, y: iris.center.y - r, width: 2 * r, height: 2 * r)) }
                g.fill(p, with: .color(.black), style: FillStyle(eoFill: true))
            }
            .contentShape(Rectangle())
            .onTapGesture { actions.skipIris() }
        }
    }
}

/// The black the app opens on, and the load bar on it: a 6px track under a caption that says what
/// is being built. The logo drop that plays over this on the web is the renderer's.
struct SplashView: View {
    @ObservedObject var model: HUDModel
    var layout: HUDLayout

    var body: some View {
        let shown = model.screen == .splash
        ZStack {
            Color.black
            if let progress = model.loadProgress {
                let w = min(0.42 * layout.size.width, 200)
                let caption: CGFloat = min(17, max(14, 0.04 * layout.size.height))
                VStack(spacing: 12) {
                    ZStack(alignment: .leading) {
                        Capsule().fill(Color(hex: UIPalette.loadTrack))
                        Capsule().fill(Color(hex: UIPalette.loadFill)).frame(width: max(6, w * CGFloat(min(1, max(0, progress)))))
                    }
                    .frame(width: w, height: 6)
                    .animation(.cssEaseOut(0.25), value: progress)
                    TimelineView(.animation) { ctx in
                        // The caption breathes between 0.62 and about half of that.
                        let k = 0.5 - 0.5 * cos(ctx.date.timeIntervalSinceReferenceDate / 2.4 * 2 * .pi)
                        Text(model.loadCaption).font(.game(caption, 500)).foregroundColor(.white).opacity(0.62 - 0.3 * k)
                    }
                }
                .position(x: layout.size.width / 2, y: 0.64 * layout.size.height + 20)
                .transition(.opacity)
            }
        }
        .frame(width: layout.size.width, height: layout.size.height)
        .opacity(shown ? 1 : 0)
        .animation(.cssEaseOut(0.6), value: shown)
        .allowsHitTesting(shown)
    }
}
