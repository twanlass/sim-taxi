// A finished shift's screen and the off-duty Shop button (index.html `#shift-done`, `#shop-now`;
// the beats and the rules are Game/ShiftDone.swift).
import SwiftUI

/// Off every HUD view but its own, since it changes on each frame it is up (as `IrisLive`).
final class ShiftDoneLive: ObservableObject {
    @Published var card: ShiftDone.Card? = nil
}

/// Black over everything, "Shift complete" and its two numbers. Takes no touches, so a thumb put back
/// on the stick early is already driving when the street returns. Under the pause menu it stands
/// aside, or a pause in the black would be a menu nobody can see.
struct ShiftDoneView: View {
    @ObservedObject var live: ShiftDoneLive
    var paused: Bool
    var layout: HUDLayout

    var body: some View {
        if let card = live.card, !paused {
            let vw = layout.size.width, vh = layout.size.height
            let k = shiftDoneCount(card.ms)
            // The title springs in over 0.4s from black; the stats rise in 0.25s, just before the count.
            let title = min(1, max(0, (card.ms - ShiftBeats.blackAt) / 400))
            let stats = CubicBezier.easeOut((card.ms - (ShiftBeats.countAt - 120)) / 250)
            let still = UIAccessibility.isReduceMotionEnabled
            let size = min(84, max(36, min(0.10 * vw, 0.17 * vh)))
            ZStack {
                Color.black
                VStack(spacing: min(44, max(20, 0.06 * vh))) {
                    Text("Shift complete")
                        .font(.game(size, 700)).tracking(-0.01 * size).foregroundColor(.white)
                        .lineLimit(1).minimumScaleFactor(0.5).padding(.horizontal, 16)
                        .scaleEffect(still ? 1 : 0.8 + 0.2 * CubicBezier.pop(title))
                        .opacity(min(1, max(0, CubicBezier.pop(title))))
                    HStack(spacing: min(88, max(36, 0.09 * vw))) {
                        stat("\(Int((Double(card.fares) * k).rounded()))", "\(card.fares)", card.fares == 1 ? "fare" : "fares")
                        stat("$\(Int((Double(card.earned) * k).rounded()))", "$\(card.earned)", "earned")
                    }
                    .offset(y: still ? 0 : 12 * (1 - stats))
                    .opacity(stats)
                }
            }
            .frame(width: vw, height: vh)
            .opacity(1 - shiftDoneScale(card.ms))
            .allowsHitTesting(false)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Shift complete. \(card.fares) fares, $\(card.earned) earned.")
        }
    }

    /// The finished number, unseen, holds the width, so nothing shuffles as the digits run.
    private func stat(_ now: String, _ end: String, _ label: String) -> some View {
        let size = min(64, max(36, min(0.09 * layout.size.width, 0.14 * layout.size.height)))
        return VStack(spacing: 6) {
            Text(end).opacity(0).overlay(Text(now).fixedSize())
                .font(.game(size, 700, tabular: true))
                .foregroundColor(Color(hex: UIPalette.taxiBody))
            Text(label).font(.game(17, 500)).foregroundColor(.white.opacity(0.75))
        }
    }
}

/// `#shop-now.is-paper`: Shop on a yellow scrap of the paper, the look of an offer's (Tyler, 2026-12-28, off the
/// design canvas). `-shopbutton classic` (the web's `?shopbutton=classic`) is the yellow pill it was.
struct ShopScrap<Before: View>: View {
    var up: Bool
    /// The Apple TV draws it bigger, with the pad's button ahead of the word.
    var k: CGFloat = 1
    @ViewBuilder var before: Before

    var body: some View {
        let size = ShopLook.SCRAP, b = TornPaper.BLEED * k
        ZStack {
            Image(uiImage: TornPaper.sheet(size.width, size.height, Press.yellow, 21, dots: true, dotsFrom: 0, k: k))
                .frame(width: size.width * k + 2 * b, height: size.height * k + 2 * b)
                .shadow(color: .black.opacity(0.42), radius: 3 * k, y: 3 * k)
            HStack(spacing: 10 * k) {
                before
                Text("SHOP").font(Font(Press.font(.headline, 35 * k))).kerning(k).foregroundColor(Color(hex: Press.ink)).fixedSize()
            }
        }
        .frame(width: size.width * k, height: size.height * k)
        // Slapped down as the bubbles are, and gone at once.
        .scaleEffect(up ? 1 : 1.45)
        .rotationEffect(.degrees(up ? -2 : -11))
        .animation(up ? .timingCurve(0.3, 1.5, 0.5, 1, duration: 0.24) : nil, value: up)
    }
}
enum ShopLook {
    static let paper = UserDefaults.standard.string(forKey: "shopbutton") != "classic"
    /// `SCRAP` in shiftdone.js.
    static let SCRAP = CGSize(width: 146, height: 52)
}

#if os(iOS)
/// `#shop-now`, between the stick and the pedals. It only draws: off duty there is
/// usually a thumb on the stick and another on the gas, so the press is a third finger's, and
/// `ControlsInput` takes it with the other two.
struct ShopButton: View {
    static let WIDTH: CGFloat = ShopLook.paper ? ShopLook.SCRAP.width : 132, HEIGHT: CGFloat = ShopLook.paper ? ShopLook.SCRAP.height : 54
    /// On its side, on the controls' own row; upright the row leaves no gap, so it stands over it.
    static func rect(_ layout: HUDLayout) -> CGRect {
        let bottom = layout.ctlBottom + (layout.size.width > layout.size.height ? 0 : HUDLayout.GAS_D + 20)
        return CGRect(x: (layout.size.width - WIDTH) / 2, y: layout.size.height - bottom - HEIGHT, width: WIDTH, height: HEIGHT)
    }

    var up: Bool
    @ObservedObject var state: ControlsState
    var layout: HUDLayout
    var actions: GameUIActions

    var body: some View {
        let r = ShopButton.rect(layout)
        face(r.size)
            .scaleEffect(state.shopHeld ? 0.95 : 1)
            .animation(.cssEase(0.1), value: state.shopHeld)
            .position(r.mid)
            .opacity(up ? 1 : 0)
            .animation(up ? (ShopLook.paper ? .cssEase(0.08) : .cssEaseOut(0.3)) : nil, value: up)
            .allowsHitTesting(false)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Shop")
            .accessibilityHidden(!up)
            .accessibilityAddTraits(.isButton)
            .accessibilityAction { if up { actions.shop() } }
    }

    @ViewBuilder private func face(_ size: CGSize) -> some View {
        if ShopLook.paper {
            ShopScrap(up: up) { EmptyView() }
        } else {
            let ink = Color(hex: 0x16120A)
            Text("Shop")
                .font(.game(20, 700)).foregroundColor(ink)
                .frame(width: size.width, height: size.height)
                .background(Capsule().fill(Color(hex: UIPalette.taxiBody)).overlay(Capsule().strokeBorder(ink, lineWidth: 2)))
        }
    }
}
#else
/// The same button on the Apple TV, with the button that presses it: one with no part in the driving
/// (Platform/Gamepad.swift), so it is there with the gas held.
struct PadShopButton: View {
    var up: Bool
    var layout: HUDLayout

    var body: some View {
        face
            .position(x: layout.size.width / 2, y: layout.size.height - layout.safe.bottom - 24 - 42)
            .opacity(up ? 1 : 0)
            .animation(up ? (ShopLook.paper ? .cssEase(0.08) : .cssEaseOut(0.3)) : nil, value: up)
            .accessibilityHidden(!up)
    }

    @ViewBuilder private var face: some View {
        if ShopLook.paper {
            ShopScrap(up: up, k: 1.62) { PadBadge(face: .top, size: 46) }
        } else {
            let ink = Color(hex: 0x16120A)
            HStack(spacing: 14) {
                PadBadge(face: .top, size: 46)
                Text("Shop").font(.game(36, 700)).foregroundColor(ink)
            }
            .padding(.leading, 20).padding(.trailing, 34)
            .frame(height: 84)
            .background(Capsule().fill(Color(hex: UIPalette.taxiBody)).overlay(Capsule().strokeBorder(ink, lineWidth: 3)))
            .fixedSize()
        }
    }
}
#endif
