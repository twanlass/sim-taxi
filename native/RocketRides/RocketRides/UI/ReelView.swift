// src/game/reelframe.js: what the highlight reel (Game/ReelWire.swift) is shown in. The run-end
// card's little frame, over the still of the ending, and the whole screen when that is tapped.
//
// In the card the city is drawn into a Metal layer of the frame's own (`ReelLayerView`), as a New Move
// clip is (App.swift). Full screen the card and the iris step aside (UI/GameOverlay.swift) and the
// game's own layer is simply what is on the screen.
import SwiftUI
import UIKit

/// `.reel-caption`: the move and its number, sliding in from the left as its cut opens.
private struct ReelCaption: View {
    var cut: HUDModel.ReelCut
    @State private var arrived = false

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            Text(cut.label).foregroundColor(.white)
            Text(cut.value).foregroundColor(Color(hex: 0xF5C130))
        }
        .font(.game(14, 700, tabular: true))
        .lineLimit(1)
        .shadow(color: .black.opacity(0.65), radius: 1.5, y: 1)
        .shadow(color: .black.opacity(0.4), radius: 6)
        .opacity(arrived ? 1 : 0)
        .offset(x: arrived ? 0 : -10)
        .onAppear { withAnimation(.timingCurve(0.2, 0.9, 0.3, 1, duration: 0.22)) { arrived = true } }
    }
}

/// The frame in the card. All of it is the button.
struct ReelFrame: View {
    @ObservedObject var model: HUDModel
    var open: () -> Void
    /// The front page's photo, at this scale of the page: square, in ink, and with no words on it.
    var printed: CGFloat? = nil

    var body: some View {
        ZStack {
            Color.clear
            ReelLayerView().opacity(model.reelCut == nil ? 0 : 1)
        }
        .clipShape(RoundedRectangle(cornerRadius: printed == nil ? 12 : 0, style: .continuous))
        .overlay(alignment: .bottomLeading) {
            if printed == nil, let cut = model.reelCut {
                ReelCaption(cut: cut).id(cut.serial).padding(.leading, 10).padding(.bottom, 8)
            }
        }
        .overlay(alignment: .topTrailing) {
            if let k = printed {
                Image(systemName: "arrow.up.left.and.arrow.down.right")
                    .font(.system(size: 13 * k, weight: .bold))
                    .foregroundColor(Color(hex: Press.ink))
                    .frame(width: 26 * k, height: 26 * k)
                    .background(RoundedRectangle(cornerRadius: 4 * k).fill(Color(hex: Press.paper)))
                    .padding(6 * k)
            } else {
                Image(systemName: "arrow.up.left.and.arrow.down.right")
                    .font(.system(size: 11, weight: .bold))
                    .foregroundColor(.white)
                    .frame(width: 24, height: 24)
                    .background(Circle().fill(Color.black.opacity(0.45)))
                    .padding(8)
            }
        }
        .contentShape(Rectangle())
        // The card under this is one big tap target, so the press stops here.
        .onTapGesture { open() }
        .accessibilityElement()
        .accessibilityAddTraits(.isButton)
        .accessibilityLabel("Play highlights full screen")
        .accessibilityAction { open() }
    }
}

/// `#reel-full`: nothing over the city but the ✕. A tap anywhere puts the card back.
struct ReelFullView: View {
    var layout: HUDLayout
    var actions: GameUIActions

    var body: some View {
        ZStack {
            Color.clear
            ReelCross()
                .stroke(Color.white, style: StrokeStyle(lineWidth: 3.25, lineCap: .round))
                .frame(width: 17.5, height: 17.5)
                // For the white of a snowed-in city.
                .shadow(color: .black.opacity(0.65), radius: 1, y: 1)
                .shadow(color: .black.opacity(0.4), radius: 3)
                .frame(width: 48, height: 48)
                .padding(.trailing, 16 + layout.safe.right)
                .padding(.top, 14 + layout.safe.top)
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topTrailing)
            if ReelShare.on {
                ReelShareButton()
                    .padding(.trailing, 20 + layout.safe.right)
                    .padding(.bottom, 20 + layout.safe.bottom)
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomTrailing)
            }
        }
        .frame(width: layout.size.width, height: layout.size.height)
        .contentShape(Rectangle())
        .onTapGesture { actions.closeReel() }
        .accessibilityElement()
        .accessibilityAddTraits(.isButton)
        .accessibilityLabel("Close highlights")
        .accessibilityAction { actions.closeReel() }
        #if os(tvOS)
        // ✕ or ○. Once this press has gone round: the card under it hears the same one, and it is
        // only not its own while the reel is still up.
        .onReceive(Gamepad.presses.publisher(for: Gamepad.pressNote)) { note in
            guard let press = note.userInfo?["press"] as? Gamepad.Press, press == .cross || press == .back else { return }
            DispatchQueue.main.async { actions.closeReel() }
        }
        #endif
    }
}

/// The ✕'s two strokes.
private struct ReelCross: Shape {
    func path(in r: CGRect) -> Path {
        Path { p in
            p.move(to: CGPoint(x: r.minX, y: r.minY)); p.addLine(to: CGPoint(x: r.maxX, y: r.maxY))
            p.move(to: CGPoint(x: r.maxX, y: r.minY)); p.addLine(to: CGPoint(x: r.minX, y: r.maxY))
        }
    }
}

/// The Metal layer App.swift renders the reel into while it plays in the card.
struct ReelLayerView: UIViewRepresentable {
    func makeUIView(context: Context) -> ReelLayerUIView { ReelLayerUIView(frame: .zero) }
    func updateUIView(_ uiView: ReelLayerUIView, context: Context) {}
}

final class ReelLayerUIView: UIView {
    /// The card's layer on screen now, if any.
    static weak var current: ReelLayerUIView?
    /// Device pixels per point: `REEL_W` 800 over the frame's 320, and never over the city's own.
    private var scale: CGFloat { min(2.5, ClipLayerUIView.scale) }
    override class var layerClass: AnyClass { CAMetalLayer.self }
    var metalLayer: CAMetalLayer { layer as! CAMetalLayer }

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        metalLayer.device = MTLCreateSystemDefaultDevice()
        metalLayer.pixelFormat = Renderer.colorFormat
        metalLayer.framebufferOnly = false
        metalLayer.maximumDrawableCount = 3
        metalLayer.isOpaque = true
    }
    required init?(coder: NSCoder) { fatalError() }

    /// Has a size to draw at.
    var ready: Bool { metalLayer.drawableSize.width > 0 && metalLayer.drawableSize.height > 0 }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        if window != nil { ReelLayerUIView.current = self } else if ReelLayerUIView.current === self { ReelLayerUIView.current = nil }
    }
    override func layoutSubviews() {
        super.layoutSubviews()
        metalLayer.contentsScale = scale
        metalLayer.drawableSize = CGSize(width: (bounds.width * scale).rounded(), height: (bounds.height * scale).rounded())
    }
}
