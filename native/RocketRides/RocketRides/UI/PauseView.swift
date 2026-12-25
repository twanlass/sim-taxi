// src/game/pause.js: the veil over a frozen run, "Paused" and Resume / Settings / Quit in the title
// menu's own type, with the settings page behind the middle one.
import SwiftUI

struct PauseView: View {
    @ObservedObject var model: HUDModel
    var layout: HUDLayout
    var actions: GameUIActions
    var settings: GameSettings
    @State private var extras = false

    var body: some View {
        let shown = model.paused
        ZStack {
            UIPalette.veil
            if model.pausePage == .settings {
                MenuPageView(title: "Settings", layout: layout, onBack: { model.pausePage = .menu }, onHeaderTaps: { extras.toggle() }) {
                    SettingsRows(settings: settings, actions: actions, extras: extras, onBack: { model.pausePage = .menu })
                }
            } else {
                MenuColumn(layout: layout, spacing: min(14, max(6, 0.016 * layout.size.height))) {
                    // `.pause-title`: 18px/500 on a 27px line with 8px of padding, 2px of margin under it.
                    Text("Paused").font(.game(18, 500)).opacity(0.85).menuShadow()
                        .frame(height: 43).padding(.bottom, 2)
                    MenuItem(label: "Resume", layout: layout, row: 0) { actions.resume() }
                    MenuItem(label: "Settings", layout: layout, row: 1) { model.pausePage = .settings }
                    MenuItem(label: "Quit", layout: layout, row: 2) { actions.quitToTitle() }
                }
            }
        }
        .frame(width: layout.size.width, height: layout.size.height)
        .opacity(shown ? 1 : 0)
        // In over 160ms ease-out, out over 150ms ease-in.
        .animation(shown ? .cssEaseOut(0.16) : .cssEaseIn(0.15), value: shown)
        .allowsHitTesting(shown)
        .padMenu(rows: 3, live: shown && model.pausePage == .menu,
                 pick: { [actions.resume, { model.pausePage = .settings }, actions.quitToTitle][$0]() }, back: actions.resume)
        .onChange(of: shown) { now in if !now { model.pausePage = .menu } }
    }
}
