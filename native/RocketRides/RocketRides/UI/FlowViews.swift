// The full-screen beats between the screens: the day card (src/game/daycard.js), the cut to black
// (src/game/wipe.js), the closing iris (src/game/iris.js) and the black load screen with its bar
// (src/game/loadbar.js; the logo drop over it is 3D, src/game/splash.js, and belongs to the renderer).
import SwiftUI
import QuartzCore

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
                // Inside the frame: padding on a view already the screen's height makes it taller than the screen, and
                // the stack centres that, so half the drop was lost and the card sat over the shift bar.
                .padding(.top, card.compact ? layout.safe.top + 0.19 * layout.size.height : 0)
                .frame(width: vw, height: layout.size.height, alignment: card.compact ? .top : .center)
            }
            .contentShape(Rectangle())
            .onTapGesture { if !card.compact { leave(card.id) } }
            .onPad(cross: { if !card.compact { leave(card.id) } })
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

/// `#wipe`: to black in 160ms, the swap behind it, a short hold until that is drawn, back in 300ms.
struct WipeView: View {
    @ObservedObject var model: HUDModel
    @StateObject private var driver = WipeDriver()

    var body: some View {
        Color.black
            .opacity(driver.dark * Wipe.BLACK)
            .allowsHitTesting(model.wipeCovering)
            .onChange(of: model.wipe?.id) { _ in
                if let cut = model.wipe { driver.run(cut, model) }
            }
    }
}

/// Steps a `WipeBeat` on the display's own frames.
private final class WipeDriver: NSObject, ObservableObject {
    @Published private(set) var dark = 0.0
    private var beat: WipeBeat?
    private var cut: HUDModel.WipeCut?
    private weak var model: HUDModel?
    private var link: CADisplayLink?
    private var last = 0.0

    func run(_ cut: HUDModel.WipeCut, _ model: HUDModel) {
        beat = WipeBeat(holdMs: cut.holdMs, from: dark)
        self.cut = cut
        self.model = model
        last = CACurrentMediaTime()
        guard link == nil else { return }
        let link = CADisplayLink(target: self, selector: #selector(step))
        link.add(to: .main, forMode: .common)
        self.link = link
    }
    @objc private func step() {
        guard let cut, var next = beat else { return }
        let now = CACurrentMediaTime()
        let ready = next.step((now - last) * 1000)
        last = now
        // Written back first: `atBlack` can take its time, and is what the hold then waits out.
        beat = next
        dark = next.dark
        if ready { cut.atBlack() }
        // The screen is the player's again the moment it starts coming back.
        if next.phase == .lift, model?.wipe?.id == cut.id {
            model?.wipe = nil
            model?.wipeCovering = false
        }
        if next.phase == .done {
            link?.invalidate()
            link = nil
            beat = nil
            self.cut = nil
        }
    }
}

/// `#iris`: black with a round hole closing on the taxi; a tap skips it.
///
/// Drawn by moving layers, never by painting: the first cut filled a full-screen `Canvas` with an
/// even-odd path every frame, which is a CPU raster of the whole screen (3.2 Mpx on tdub at 3x) for
/// every frame of the 2.5 s close, and the frame rate fell to 38 for the second it ran while the GPU
/// sat at 10 ms. Now a ring is painted once and only its transform and four black bands move.
struct IrisView: View {
    @ObservedObject var live: IrisLive
    var layout: HUDLayout
    var actions: GameUIActions

    var body: some View {
        if let iris = live.state {
            let far = Iris.far(cx: iris.center.x, cy: iris.center.y, width: layout.size.width, height: layout.size.height)
            let r = Iris.irisRadius(iris.ms, far, iris.holdRadius)
            IrisLayers(center: iris.center, radius: r)
                .allowsHitTesting(false)
                .overlay(Color.clear.contentShape(Rectangle()).onTapGesture { actions.skipIris() })
                .onPad(cross: { actions.skipIris() })
        }
    }
}

/// The iris's layers: a black square with a round hole (`IrisLayerView.ring`, painted once at
/// `HOLE` points and scaled to the radius) and four black bands covering everything outside it.
private struct IrisLayers: UIViewRepresentable {
    var center: CGPoint
    var radius: CGFloat
    func makeUIView(context: Context) -> IrisLayerView { IrisLayerView() }
    func updateUIView(_ v: IrisLayerView, context: Context) { v.set(center: center, radius: radius) }
}

final class IrisLayerView: UIView {
    /// The ring's hole radius as painted, and the black margin round it. Painted at 2x: it is only
    /// ever magnified at the start of the close, where the edge is moving fast and mostly off screen.
    static let HOLE: CGFloat = 256, PAD: CGFloat = 4
    private static let ring: CGImage? = {
        let side = 2 * (HOLE + PAD)
        let f = UIGraphicsImageRendererFormat(); f.scale = 2; f.opaque = false
        return UIGraphicsImageRenderer(size: CGSize(width: side, height: side), format: f).image { c in
            let p = UIBezierPath(rect: CGRect(x: 0, y: 0, width: side, height: side))
            p.append(UIBezierPath(ovalIn: CGRect(x: PAD, y: PAD, width: 2 * HOLE, height: 2 * HOLE)))
            p.usesEvenOddFillRule = true
            UIColor.black.setFill(); p.fill()
        }.cgImage
    }()
    private let ringLayer = CALayer()
    private let bands = (0..<4).map { _ in CALayer() }
    private var hole = CGPoint.zero, radius: CGFloat = 0

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        ringLayer.contents = Self.ring
        layer.addSublayer(ringLayer)
        for b in bands { b.backgroundColor = UIColor.black.cgColor; layer.addSublayer(b) }
    }
    required init?(coder: NSCoder) { fatalError() }

    func set(center: CGPoint, radius: CGFloat) {
        self.hole = center; self.radius = radius
        setNeedsLayout()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        CATransaction.begin(); CATransaction.setDisableActions(true)
        defer { CATransaction.commit() }
        let w = bounds.width, h = bounds.height
        // Shut is a hole too small to see; App.swift stops drawing the city underneath.
        let r = max(radius, 0.05)
        let half = (Self.HOLE + Self.PAD) * r / Self.HOLE
        let x0 = hole.x - half, x1 = hole.x + half, y0 = hole.y - half, y1 = hole.y + half
        ringLayer.frame = CGRect(x: x0, y: y0, width: x1 - x0, height: y1 - y0)
        // Each band overlaps the ring's black margin by half a point, so no seam shows.
        let e: CGFloat = 0.5
        bands[0].frame = CGRect(x: 0, y: 0, width: w, height: max(0, y0 + e))                 // above
        bands[1].frame = CGRect(x: 0, y: y1 - e, width: w, height: max(0, h - y1 + e))        // below
        bands[2].frame = CGRect(x: 0, y: y0, width: max(0, x0 + e), height: y1 - y0)          // left
        bands[3].frame = CGRect(x: x1 - e, y: y0, width: max(0, w - x1 + e), height: y1 - y0) // right
    }
}

/// The black the app opens on, and the load bar on it: a 6px track under a caption that says what
/// is being built. The logo drop that plays over this on the web is the renderer's.
struct SplashView: View {
    @ObservedObject var model: HUDModel
    var layout: HUDLayout
    /// The startup screen's Metal view is under it (UI/SplashHost.swift), drawing the black and the
    /// word; without one (`-uipreview splash`) this draws the black itself.
    var overMetal = false

    var body: some View {
        let shown = model.screen == .splash
        let h = layout.size.height
        // loadbar.js: `top: max(64vh, logoBottom vh + LOGO_GAP px)`, the track over the caption.
        let top = max(0.64 * h, CGFloat(splashLogoBottom(Double(layout.size.width / max(1, h)), logoHeight: SPLASH_LOGO_HEIGHT,
                                                          depth: SPLASH_LOGO_DEPTH)) * h + CGFloat(LoadBar.LOGO_GAP))
        ZStack {
            if !overMetal { Color.black }
            if let progress = model.loadProgress {
                let w = min(0.42 * layout.size.width, 200)
                let caption: CGFloat = min(17, max(14, 0.026 * h))
                VStack(spacing: 14) {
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
                .fixedSize()
                .position(x: layout.size.width / 2, y: top + (6 + 14 + caption * 1.2) / 2)
                .transition(.opacity.animation(.easeInOut(duration: LoadBar.FADE_MS / 1000)))
            }
        }
        .frame(width: layout.size.width, height: layout.size.height)
        .opacity(shown ? 1 : 0)
        .animation(.cssEaseOut(0.6), value: shown)
        .allowsHitTesting(shown && !overMetal)
    }
}
