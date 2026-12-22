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

    /// A drag that reports where the finger is (the Settings sliders). tvOS has no `DragGesture`:
    /// there a slider is left alone until the focus pass gives it left/right on the remote.
    @ViewBuilder func fingerDrag(_ changed: @escaping (CGPoint) -> Void) -> some View {
        #if os(iOS)
        self.gesture(DragGesture(minimumDistance: 0).onChanged { changed($0.location) })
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
    /// A game controller's screen-level press (Platform/Gamepad.swift): ✕, or □ where a screen has a
    /// second choice. The phone has no pad wired, so there this is nothing.
    @ViewBuilder func onPad(cross: @escaping () -> Void, square: (() -> Void)? = nil) -> some View {
        #if os(tvOS)
        self.onReceive(Gamepad.presses.publisher(for: Gamepad.pressNote)) { note in
            switch note.userInfo?["press"] as? Gamepad.Press {
            case .cross: cross()
            case .square: square?()
            case nil: break
            }
        }
        #else
        self
        #endif
    }
}
