import SwiftUI
import UIKit

// The few SwiftUI and UIKit calls the phone makes that tvOS does not have (docs/native.md, "tvOS"),
// each wrapped once here so the views read the same on both and the guard is not repeated inline.

extension View {
    /// `.statusBarHidden(true)`: tvOS has no status bar.
    @ViewBuilder func hidesStatusBar() -> some View {
        #if os(iOS)
        self.statusBarHidden(true)
        #else
        self
        #endif
    }

    /// A tap or a sideways drag, reporting where the finger is (the Settings sliders). tvOS has no `DragGesture`:
    /// there a slider is left alone until the focus pass gives it left/right on the remote.
    @ViewBuilder func fingerDrag(_ changed: @escaping (CGPoint) -> Void) -> some View {
        #if os(iOS)
        self.modifier(SidewaysDrag(changed: changed))
        #else
        self
        #endif
    }

    /// The software keyboard's top edge as it moves (`changed` gets its frame's minY), and its leaving.
    /// tvOS's keyboard is a full-screen sheet of its own, so nothing has to move out of its way.
    @ViewBuilder func followsKeyboard(changed: @escaping (CGFloat) -> Void, hidden: @escaping () -> Void) -> some View {
        #if os(iOS)
        self
            .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillChangeFrameNotification)) { note in
                changed(((note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect) ?? .zero).minY)
            }
            .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillHideNotification)) { _ in hidden() }
        #else
        self
        #endif
    }
}

extension View {
    /// A game controller's screen-level press (Platform/Gamepad.swift): the tap. The phone has no pad
    /// wired, so there this is nothing.
    @ViewBuilder func onPad(cross: @escaping () -> Void) -> some View {
        #if os(tvOS)
        self.onReceive(Gamepad.presses.publisher(for: Gamepad.pressNote)) { note in
            if case .cross = note.userInfo?["press"] as? Gamepad.Press { cross() }
        }
        #else
        self
        #endif
    }

    /// A menu a controller walks: `rows` of them, the selection in `PadMenu.shared.row` (−1 is the
    /// page's Back where `hasBack`). `live` is whether this menu is the one up.
    @ViewBuilder func padMenu(rows: Int, hasBack: Bool = false, live: Bool, pick: @escaping (Int) -> Void,
                              nudge: ((Int, Int) -> Void)? = nil, back: @escaping () -> Void) -> some View {
        #if os(tvOS)
        self
            .onReceive(Gamepad.presses.publisher(for: Gamepad.pressNote)) { note in
                guard live, let press = note.userInfo?["press"] as? Gamepad.Press else { return }
                let menu = PadMenu.shared, first = hasBack ? -1 : 0
                switch press {
                case .up: menu.row = max(first, menu.row - 1)
                case .down: menu.row = min(rows - 1, menu.row + 1)
                case .left: if menu.row >= 0 { nudge?(menu.row, -1) }
                case .right: if menu.row >= 0 { nudge?(menu.row, 1) }
                case .cross: if menu.row < 0 { back() } else { pick(menu.row) }
                case .back: back()
                }
            }
            .onAppear { if live { PadMenu.shared.row = min(0, rows - 1) } }
            .onChange(of: live) { if $0 { PadMenu.shared.row = min(0, rows - 1) } }
        #else
        self
        #endif
    }

    /// The interface answers a controller through `Gamepad`, never tvOS's focus: nothing in it may take
    /// the focus and its white plate.
    @ViewBuilder func padOnly() -> some View {
        #if os(tvOS)
        self.allowsHitTesting(false)
        #else
        self
        #endif
    }

    /// A menu row's ink: the taxi's yellow on the row a controller has selected, white otherwise.
    func padInk(_ row: Int?) -> some View { modifier(PadInk(row: row)) }
}

/// The lines that name a tap, for a screen with no finger on it.
enum PadCopy {
    /// Stands for the right-hand face button in a line: `text` draws it, four dots with that one filled.
    static let SPOT = "\u{E000}"

    static func text(_ line: String) -> Text {
        #if os(tvOS)
        let parts = line.components(separatedBy: SPOT)
        if parts.count == 2 { return Text(parts[0]) + Text(Image(systemName: "circle.grid.cross.right.filled")) + Text(parts[1]) }
        #endif
        return Text(line)
    }

    static var CONTINUE: String {
        #if os(tvOS)
        guard let name = Gamepad.shared.confirmName else { return "Press \(SPOT) to continue" }
        return name.isEmpty ? "Click to continue" : "Press \(name) to continue"
        #else
        return "Tap to continue"
        #endif
    }
}

#if os(tvOS)
/// A controller's button as it is printed, on a dark disc.
struct PadBadge: View {
    var face: Gamepad.Face
    var size: CGFloat

    var body: some View {
        ZStack {
            Circle().fill(Color(hex: 0x16120A))
            switch Gamepad.shared.sign(face) {
            case .text(let t): Text(t).font(.system(size: size * 0.52, weight: .bold))
            case .symbol(let n): Image(systemName: n).font(.system(size: size * 0.6, weight: .bold))
            case .none: EmptyView()
            }
        }
        .foregroundColor(Color(hex: UIPalette.taxiBody))
        .frame(width: size, height: size)
    }
}
#endif

/// The controller's place in whichever menu is up. The phone never selects a row.
final class PadMenu: ObservableObject {
    static let shared = PadMenu()
    @Published var row = 0
}

private struct PadInk: ViewModifier {
    var row: Int?
    #if os(tvOS)
    @ObservedObject private var menu = PadMenu.shared
    #endif
    func body(content: Content) -> some View {
        #if os(tvOS)
        content.foregroundColor(row != nil && row == menu.row ? Color(hex: UIPalette.taxiBody) : .white)
        #else
        content
        #endif
    }
}

#if os(iOS)
/// `fingerDrag`'s gesture. **It waits to see which way the finger goes.** The Settings page scrolls, and a
/// drag from distance 0 took the touch that starts a scroll as a place on the slider: a swipe up the page
/// that began on the left of Music volume turned the radio down to nothing, and the setting is saved.
private struct SidewaysDrag: ViewModifier {
    let changed: (CGPoint) -> Void
    /// This drag's direction, settled by its first report. Back to nil when it ends or the scroll takes it.
    @GestureState private var sideways: Bool?

    func body(content: Content) -> some View {
        content
            .gesture(DragGesture(minimumDistance: 6)
                .updating($sideways) { drag, state, _ in
                    if state == nil { state = SidewaysDrag.isSideways(drag) }
                }
                .onChanged { drag in
                    if sideways ?? SidewaysDrag.isSideways(drag) { changed(drag.location) }
                })
            .simultaneousGesture(SpatialTapGesture().onEnded { changed($0.location) })
    }

    private static func isSideways(_ drag: DragGesture.Value) -> Bool {
        abs(drag.translation.width) > abs(drag.translation.height)
    }
}
#endif
