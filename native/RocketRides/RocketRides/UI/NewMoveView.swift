// src/game/newmove.js as it shows on the default path: after the run, over the run-end card
// (`body.new-move-after-run`), a tilted print of the move being done beside its name and the keys
// that throw it. The clip in the print is a 3D render on the web; the frame is here, empty and dark,
// for the renderer to fill.
import SwiftUI

struct NewMoveView: View {
    @ObservedObject var model: HUDModel
    var layout: HUDLayout
    var actions: GameUIActions
    @State private var openedAt = Date()
    static let TAP_GUARD_MS = 300.0
    /// `.nm-clip` is 284 wide at 16:9.46 (the web's canvas is 290.7 × 172 inside the tilt).
    static let CLIP = CGSize(width: 284, height: 168)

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
                    Text("Tap to continue")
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
        .opacity(shown ? 1 : 0)
        .animation(shown ? .pop(0.26) : .cssEase(0.2), value: shown)
        .allowsHitTesting(shown)
        .onChange(of: shown) { now in if now { openedAt = Date() } }
    }

    /// `.nm-print`: an instant photo, cream border (8 all round, 30 at the foot), tilted -2.5°.
    private var print: some View {
        VStack(spacing: 0) {
            Rectangle().fill(Color.black)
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
