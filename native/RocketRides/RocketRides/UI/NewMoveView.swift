// src/game/newmove.js as it shows on the default path: after the run, over the run-end card
// (`body.new-move-after-run`), a tilted print of the move being done beside its name and the keys
// that throw it. The clip in the print is the city drawn through the clip's camera (Game/MoveClip.swift)
// into a CAMetalLayer of its own (`ClipLayerView`), which App.swift renders into while a clip films.
import SwiftUI
import UIKit
import QuartzCore

struct NewMoveView: View {
    @ObservedObject var model: HUDModel
    var layout: HUDLayout
    var actions: GameUIActions
    @State private var openedAt = Date()
    static let TAP_GUARD_MS = 300.0
    /// `.nm-clip`: 284 wide at 16:9 (index.html; 290.7 × 172 is its box once tilted). Game/MoveClipWire.swift
    /// `CLIP_CARD` frames the clip to the same size.
    static let CLIP = CGSize(width: 284, height: 159.75)

    var body: some View {
        let shown = model.screen == .newMove && model.newMove != nil
        ZStack {
            UIPalette.veil
            if let move = model.newMove {
                HStack(alignment: .center, spacing: 28) {
                    if move.hasClip { print }
                    VStack(alignment: .leading, spacing: 0) {
                        Text(move.title.uppercased())
                            .font(.game(12, 600)).tracking(0.12)
                            .foregroundColor(.white.opacity(0.72))
                            .frame(height: 8.4)
                        Text(move.line)
                            .font(.game(22, 700)).tracking(0.22)
                            .foregroundColor(.white)
                            .frame(height: 26.4)
                            .padding(.top, 5)
                        if !move.keys.isEmpty {
                            NewMoveKeysRow(live: model.newMoveKeys, fallback: move.keys, holds: move.holds)
                                .padding(.top, 14)
                        }
                    }
                }
                .scaleEffect(shown ? 1 : 0.8)
                .position(x: layout.size.width / 2, y: layout.size.height / 2 - 7)
                // `.nm-continue`: under the card, breathing.
                TimelineView(.animation) { ctx in
                    let k = 0.5 - 0.5 * cos(ctx.date.timeIntervalSinceReferenceDate / 2.4 * 2 * .pi)
                    PadCopy.text(PadCopy.CONTINUE)
                        .font(.game(14, 600)).foregroundColor(.white)
                        .shadow(color: .white.opacity(0.35), radius: 6)
                        .opacity(0.9 - 0.4 * k)
                        .position(x: layout.size.width / 2, y: layout.size.height - 49)
                }
            }
        }
        .frame(width: layout.size.width, height: layout.size.height)
        .contentShape(Rectangle())
        .onTapGesture {
            // newmove.js: a tap inside the first 300ms is the one that opened it.
            if Date().timeIntervalSince(openedAt) * 1000 >= NewMoveView.TAP_GUARD_MS { actions.newMoveClosed() }
        }
        .onPad(cross: { if shown && Date().timeIntervalSince(openedAt) * 1000 >= NewMoveView.TAP_GUARD_MS { actions.newMoveClosed() } })
        .opacity(shown ? 1 : 0)
        .animation(shown ? .pop(0.26) : .cssEase(0.2), value: shown)
        .allowsHitTesting(shown)
        .onChange(of: shown) { now in if now { openedAt = Date() } }
    }

    /// `.nm-print`: an instant photo, cream border (8 all round, 30 at the foot), tilted -2.5°.
    private var print: some View {
        VStack(spacing: 0) {
            // `.nm-clip { background: #fff }` after the run: the seam fades the clip over white.
            ZStack {
                Color.white
                ClipLayerView()
                NewMoveComboOverlay(live: model.newMoveCombo, size: NewMoveView.CLIP)
            }
                .frame(width: NewMoveView.CLIP.width, height: NewMoveView.CLIP.height)
                .padding(EdgeInsets(top: 8, leading: 8, bottom: 30, trailing: 8))
        }
        .background(RoundedRectangle(cornerRadius: 2).fill(Color(hex: 0xF7F4EC)))
        .shadow(color: .black.opacity(0.6), radius: 14, x: 0, y: 10)
        .shadow(color: .black.opacity(0.45), radius: 3, x: 0, y: 2)
        .rotationEffect(.degrees(-2.5))
    }
}

/// The keys in press order, as the game presses them this frame (`NewMoveKeysLive`).
private struct NewMoveKeysRow: View {
    @ObservedObject var live: NewMoveKeysLive
    var fallback: [HUDModel.NewMoveKey]
    var holds: Bool

    var body: some View {
        let keys = live.keys.isEmpty ? fallback : live.keys
        HStack(spacing: 18) {
            ForEach(Array(keys.enumerated()), id: \.element.id) { i, key in
                if i > 0 {
                    Text("+").font(.game(18, 700)).foregroundColor(.white.opacity(0.72))
                }
                NewMoveKeyView(key: key, holds: holds)
            }
        }
    }
}

/// `.nm-key`: the flat key (newmove.js `flatKey`): an orange A for the Loco pill, a red B for the
/// brake, grey until the clip presses it, with a ring that fills while it is held.
private struct NewMoveKeyView: View {
    var key: HUDModel.NewMoveKey
    var holds: Bool

    var body: some View {
        let paint: UInt32 = key.pedal == .boost ? 0xF8A21D : 0xE33E3E
        let lit = holds ? key.down : key.lit
        ZStack {
            Circle().fill(lit ? Color(hex: paint) : Color(hex: 0x464C5C))
                .frame(width: 44 * 140 / 150, height: 44 * 140 / 150)
            Text(key.pedal == .boost ? "A" : "B")
                .font(.game(15, 700)).foregroundColor(.white.opacity(lit ? 1 : 0.55))
            if holds {
                Circle().stroke(Color.white.opacity(0.18), lineWidth: 3).frame(width: 56, height: 56)
                Circle().trim(from: 0, to: CGFloat(min(1, max(0, key.hold ?? 0))))
                    .stroke(Color.white, style: StrokeStyle(lineWidth: 3, lineCap: .round))
                    .rotationEffect(.degrees(-90))
                    .frame(width: 56, height: 56)
            }
        }
        .frame(width: 44, height: 44)
        .scaleEffect(key.down ? 0.88 : 1)
        .opacity(holds || key.lit ? 1 : 0.55)
        .animation(.cssEaseOut(0.07), value: key.down)
    }
}

/// The print's picture: a CAMetalLayer the renderer draws the clip into (App.swift, while
/// `game.clips.film` is set). The latest one on screen is `ClipLayerUIView.current`.
struct ClipLayerView: UIViewRepresentable {
    func makeUIView(context: Context) -> ClipLayerUIView { ClipLayerUIView(frame: .zero) }
    func updateUIView(_ uiView: ClipLayerUIView, context: Context) {}
}

final class ClipLayerUIView: UIView {
    /// The card's layer on screen now, if any.
    static weak var current: ClipLayerUIView?
    /// Device pixels per point: the game layer's (App.swift sets it), so the clip is drawn at the
    /// city's own density, as the web copies its middle crop 1:1.
    static var scale: CGFloat = UIScreen.main.nativeScale
    override class var layerClass: AnyClass { CAMetalLayer.self }
    var metalLayer: CAMetalLayer { layer as! CAMetalLayer }

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        metalLayer.device = MTLCreateSystemDefaultDevice()
        metalLayer.pixelFormat = Renderer.colorFormat
        metalLayer.framebufferOnly = false
        metalLayer.maximumDrawableCount = 3
        metalLayer.opacity = 0           // until the first frame is drawn into it
    }
    required init?(coder: NSCoder) { fatalError() }

    /// Has a size to draw at.
    var ready: Bool { metalLayer.drawableSize.width > 0 && metalLayer.drawableSize.height > 0 }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        if window != nil { ClipLayerUIView.current = self } else if ClipLayerUIView.current === self { ClipLayerUIView.current = nil }
    }
    override func layoutSubviews() {
        super.layoutSubviews()
        let s = ClipLayerUIView.scale
        metalLayer.contentsScale = s
        metalLayer.drawableSize = CGSize(width: (bounds.width * s).rounded(), height: (bounds.height * s).rounded())
    }
}
