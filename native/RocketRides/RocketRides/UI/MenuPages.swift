// The menu furniture the title screen and the pause menu share (index.html `.title-view`,
// src/game/menupage.js): the big left-aligned items, a page with a Back button and a header, and
// the settings rows.
import SwiftUI

/// `.title-view`'s text shadow.
extension View {
    func menuShadow() -> some View { shadow(color: .black.opacity(0.35), radius: 4, x: 0, y: 2) }
}

/// `.title-view`: a column at the left, centred in the height the safe area leaves.
struct MenuColumn<Content: View>: View {
    var layout: HUDLayout
    var spacing: CGFloat = 0
    /// A page inside a scroll view: at least the screen's height, and taller when its rows are.
    var grows = false
    @ViewBuilder var content: () -> Content

    /// `clamp(24px, 7vw, 72px) + safe-left`.
    static func left(_ layout: HUDLayout) -> CGFloat { min(72, max(24, 0.07 * layout.size.width)) + layout.safe.left }

    var body: some View {
        VStack(alignment: .leading, spacing: spacing, content: content)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
            .padding(.top, 24 + layout.safe.top)
            .padding(.bottom, 24 + layout.safe.bottom)
            .padding(.leading, MenuColumn.left(layout))
            .padding(.trailing, 24 + layout.safe.right)
            .frame(width: layout.size.width)
            .frame(minHeight: layout.size.height, maxHeight: grows ? nil : layout.size.height)
            .foregroundColor(.white)
    }
}

/// `.title-item`: 36px at this height (`clamp(36px, 8.5vh, 64px)`), dipping to 0.96 under a thumb.
struct MenuItem: View {
    var label: String
    var layout: HUDLayout
    /// Its place in the menu, for a controller's selection (Platform/TVCompat.swift `padInk`).
    var row: Int? = nil
    var action: () -> Void

    static func size(_ layout: HUDLayout) -> CGFloat { min(64, max(36, 0.085 * layout.size.height)) }

    var body: some View {
        let size = MenuItem.size(layout)
        Button(action: action) {
            Text(label)
                .font(.game(size, 700)).tracking(-0.02 * size)
                .padInk(row)
                .menuShadow()
                .fixedSize()
                // `line-height: 1.05` and `padding: 4px 0`.
                .frame(height: (1.05 * size).rounded(.up) + 8)
                .contentShape(Rectangle())
        }
        .buttonStyle(MenuPress())
    }
}

struct MenuPress: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed ? 0.96 : 1, anchor: .leading)
            .animation(.cssEase(0.12), value: configuration.isPressed)
    }
}

/// menupage.js `REVEAL_TAPS`, `TAP_GAP_MS`.
private let MENU_REVEAL_TAPS = 5
private let MENU_TAP_GAP_MS = 1000.0

/// `.title-page`: "‹ Back", a header, and a 380-wide body. Five taps on the header inside a second
/// of each other call `onHeaderTaps` (menupage.js `REVEAL_TAPS`).
struct MenuPageView<Body: View>: View {
    var title: String
    var layout: HUDLayout
    /// `.title-header`'s margin: 16 at this height on Settings; Credits sits lower.
    var headerGap: CGFloat? = nil
    var backGap: CGFloat = 2
    var onBack: () -> Void
    var onHeaderTaps: (() -> Void)? = nil
    @ViewBuilder var content: () -> Body
    @State private var taps = 0
    @State private var lastTap = Date.distantPast


    var body: some View {
        let head = min(52, max(34, 0.07 * layout.size.height))
        ScrollView(.vertical, showsIndicators: false) {
            MenuColumn(layout: layout, grows: true) {
                Button(action: onBack) {
                    HStack(spacing: 6) {
                        Text("‹").font(.game(26, 500)).offset(y: -1).frame(height: 20.8)
                        Text("Back").font(.game(18, 500))
                    }
                    .padInk(-1)
                    .frame(height: 39)
                    .opacity(0.85)
                    .menuShadow()
                    .contentShape(Rectangle())
                }
                .buttonStyle(MenuPress())
                .padding(.bottom, backGap)
                Text(title)
                    .font(.game(head, 700)).tracking(-0.02 * head)
                    .menuShadow()
                    .frame(height: 1.05 * head)
                    .padding(.bottom, headerGap ?? min(30, max(16, 0.036 * layout.size.height)))
                    .onTapGesture {
                        let now = Date()
                        taps = now.timeIntervalSince(lastTap) * 1000 <= MENU_TAP_GAP_MS ? taps + 1 : 1
                        lastTap = now
                        if taps >= MENU_REVEAL_TAPS {
                            taps = 0
                            onHeaderTaps?()
                        }
                    }
                content().frame(width: min(380, layout.size.width - MenuColumn<EmptyView>.left(layout) - 24 - layout.safe.right), alignment: .leading)
            }
            .frame(minHeight: layout.size.height)
            .fixedSize(horizontal: false, vertical: true)
        }
        .frame(width: layout.size.width, height: layout.size.height)
    }
}

/// `.title-row`: a label at the left, its control at the right, 52 tall, a hairline between rows.
private struct SettingsRow<Control: View>: View {
    var label: String
    var first: Bool
    var asleep = false
    var row: Int? = nil
    @ViewBuilder var control: () -> Control

    var body: some View {
        HStack(spacing: 20) {
            Text(label).font(.game(18, 500)).padInk(row).menuShadow()
            Spacer(minLength: 0)
            control().opacity(asleep ? 0.4 : 1)
        }
        .frame(minHeight: 52)
        .overlay(Rectangle().fill(Color.white.opacity(first ? 0 : 0.16)).frame(height: 1), alignment: .top)
        .foregroundColor(.white)
    }
}

/// `.title-switch`: 50 × 30, taxi yellow when on, the dot sliding 20.
private struct MenuSwitch: View {
    var on: Bool

    var body: some View {
        Capsule().fill(on ? Color(hex: UIPalette.taxiBody) : Color.white.opacity(0.28))
            .frame(width: 50, height: 30)
            .overlay(
                Circle().fill(Color.white).frame(width: 24, height: 24)
                    .shadow(color: .black.opacity(0.3), radius: 1.5, x: 0, y: 1)
                    .offset(x: on ? 10 : -10)
            )
            .animation(.cssEase(0.18), value: on)
    }
}

/// `input[type=range]`: a 6px track filled yellow up to a 24px white thumb, 150 wide.
private struct MenuSlider: View {
    @Binding var value: Double
    static let W: CGFloat = 150
    static let THUMB: CGFloat = 24

    var body: some View {
        let travel = MenuSlider.W - MenuSlider.THUMB
        let x = CGFloat(value) * travel
        ZStack(alignment: .leading) {
            Capsule().fill(Color.white.opacity(0.28)).frame(height: 6)
            Capsule().fill(Color(hex: UIPalette.taxiBody)).frame(width: x + MenuSlider.THUMB / 2, height: 6)
            Circle().fill(Color.white).frame(width: MenuSlider.THUMB, height: MenuSlider.THUMB)
                .shadow(color: .black.opacity(0.3), radius: 1.5, x: 0, y: 1)
                .offset(x: x)
        }
        .frame(width: MenuSlider.W, height: 30)
        .contentShape(Rectangle())
        .fingerDrag { at in
            // menupage.js: the range steps by 0.05.
            let raw = Double((at.x - MenuSlider.THUMB / 2) / travel)
            value = min(1, max(0, (raw * 20).rounded() / 20))
        }
    }
}

/// `.title-segments`: a pill of choices, the picked one yellow.
private struct MenuSegments: View {
    var options: [(key: String, label: String)]
    var picked: String
    var pick: (String) -> Void

    var body: some View {
        HStack(spacing: 2) {
            ForEach(options, id: \.key) { option in
                let on = option.key == picked
                Button { pick(option.key) } label: {
                    Text(option.label)
                        .font(.game(16, 600))
                        .foregroundColor(on ? Color(hex: 0x1A1A1A) : .white)
                        .shadow(color: .black.opacity(on ? 0 : 0.35), radius: 4, x: 0, y: 2)
                        .padding(.horizontal, 10)
                        .frame(minWidth: 50, minHeight: 33)
                        .background(Capsule().fill(on ? Color(hex: UIPalette.taxiBody) : .clear))
                        .contentShape(Capsule())
                }
                .buttonStyle(.plain)
                .animation(.cssEase(0.18), value: on)
            }
        }
        .padding(3)
        .background(Capsule().fill(Color.white.opacity(0.18)))
    }
}

/// A pick from a list too long for segments: its name between two arrows, round and round.
private struct MenuStepper: View {
    var options: [(key: String, label: String)]
    var picked: String
    var pick: (String) -> Void

    private func arrow(_ glyph: String, _ by: Int) -> some View {
        Button {
            let at = options.firstIndex { $0.key == picked } ?? 0
            pick(options[(at + by + options.count) % options.count].key)
        } label: {
            Text(glyph).font(.game(24, 600)).offset(y: -1).frame(width: 44, height: 33).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    var body: some View {
        HStack(spacing: 0) {
            arrow("‹", -1)
            Text(options.first { $0.key == picked }?.label ?? "").font(.game(16, 600)).lineLimit(1).frame(width: 90)
            arrow("›", 1)
        }
        .padding(3)
        .background(Capsule().fill(Color.white.opacity(0.18)))
    }
}

/// menupage.js `settingsRows`: Sound, the two volumes, Quality and Antialiasing; five taps on the
/// page's header bring out the rest. Each change is written to the store, then told to the game.
struct SettingsRows: View {
    var settings: GameSettings
    var actions: GameUIActions
    var extras: Bool
    var onBack: () -> Void = {}
    @State private var values = GameSettingsValues()
    @State private var soundOn = true
    @State private var ink = ComicInk.picked()
    @State private var dropPath = DropPath.picked()
    #if os(tvOS)
    @State private var scanlines = GameSettings.shared.scanlines()
    @State private var camera = GameSettings.shared.tvCamera()
    static let ROWS = 7
    #else
    static let ROWS = 5
    #endif

    var body: some View {
        VStack(spacing: 0) {
            SettingsRow(label: "Sound", first: true, row: 0) {
                Button { flipSound() } label: { MenuSwitch(on: soundOn) }.buttonStyle(.plain)
            }
            SettingsRow(label: "Music volume", first: false, asleep: !soundOn, row: 1) {
                MenuSlider(value: Binding(get: { values.music }, set: { v in change { $0.music = v } }))
            }
            SettingsRow(label: "SFX volume", first: false, asleep: !soundOn, row: 2) {
                MenuSlider(value: Binding(get: { values.effects }, set: { v in change { $0.effects = v } }))
            }
            if extras {
                toggle("Tutorial tips", values.tips) { $0.tips.toggle() }
                toggle("Always show intro story", values.introAlways) { $0.introAlways.toggle() }
                toggle("Haptics", values.haptics) { $0.haptics.toggle() }
            }
            SettingsRow(label: "Quality", first: false, row: 3) {
                MenuSegments(options: QUALITIES.map { ($0.key, $0.value.label) }, picked: values.quality) { key in change { $0.quality = key } }
            }
            #if os(iOS)
            // The comic-book ink, live: the paused street behind the page takes the look at once. Antialiasing
            // does without the pass it is drawn in. Above that row, or a phone's page ends halfway down this one.
            SettingsRow(label: settings.atLaunch().antialias ? "Ink (needs Antialiasing off)" : "Ink", first: false, asleep: settings.atLaunch().antialias) {
                MenuStepper(options: ComicInk.LOOKS.map { ($0.key, $0.label) }, picked: ink) { key in ink = key; ComicInk.pick(key) }
            }
            // How the way to a drop-off is drawn, live too (Game/RouteLine.swift `DropPath`).
            SettingsRow(label: "Drop-off path", first: false, asleep: DropPath.FORCED != nil) {
                MenuStepper(options: DropPath.LOOKS, picked: dropPath) { key in
                    if DropPath.FORCED == nil { dropPath = key }
                    DropPath.pick(key)
                }
            }
            // menupage.js's Pass assist row, live (FreeDrive.swift `passAssist`).
            toggle("Pass assist", values.passAssist) { $0.passAssist.toggle() }
            // menupage.js's Xmas mode row: the calendar's until it is flipped, and again once it is flipped back.
            SettingsRow(label: xmasOn != Holiday.built ? "Xmas mode (next run)" : "Xmas mode", first: false, asleep: Holiday.forced()) {
                Button {
                    guard !Holiday.forced() else { return }
                    let on = !xmasOn
                    change { $0.xmas = on == Holiday.byDate() ? nil : on }
                } label: { MenuSwitch(on: xmasOn) }.buttonStyle(.plain)
            }
            #endif
            toggle(values.antialias != settings.atLaunch().antialias ? "Antialiasing (next launch)" : "Antialiasing", values.antialias, row: 4) { $0.antialias.toggle() }
            #if os(tvOS)
            SettingsRow(label: "Scanlines", first: false, row: 5) { MenuSwitch(on: scanlines) }
            SettingsRow(label: "Camera", first: false, row: 6) {
                MenuSegments(options: GameSettings.TV_CAMERAS.map { ($0.key, $0.label) }, picked: camera) { setCamera($0) }.fixedSize()   // three labels wrapped
            }
            #endif
            if extras {
                SettingsRow(label: "Difficulty", first: false) {
                    MenuSegments(options: GAME_MODES, picked: values.difficulty) { key in change { $0.difficulty = key } }.fixedSize()   // the labels wrapped
                }
                // Renderer, Joystick mode, the Drive panel and Demo mode are the web build's own
                // switches (they reload the page or open its debug panels) and are not ported.
                #if os(iOS)
                // menupage.js's Stick row: live, so two feels can be compared from the pause screen.
                SettingsRow(label: "Stick", first: false, asleep: GameSettings.STICK_ASKED != nil) {
                    MenuSegments(options: [("float", "Float"), ("follow", "Follow"), ("classic", "Old")],
                                 picked: GameSettings.stickMode(values.stick).rawValue) { key in change { $0.stick = key } }.fixedSize()
                }
                #endif
                toggle("Fast weather", values.fastWeather) { $0.fastWeather.toggle() }
                toggle("Big city", values.bigCity) { $0.bigCity.toggle() }
                toggle("$1 store", values.dollarStore) { $0.dollarStore.toggle() }
            }
        }
        .padMenu(rows: SettingsRows.ROWS, hasBack: true, live: true, pick: { padChange($0, 0) }, nudge: padChange, back: onBack)
        .onAppear {
            values = settings.get()
            soundOn = settings.soundOn()
        }
    }

    private var xmasOn: Bool { Holiday.forced() ? Holiday.built : values.xmas ?? Holiday.byDate() }

    private func flipSound() {
        soundOn.toggle()
        settings.setSound(soundOn)
        actions.soundChanged(soundOn)
    }

    /// A controller on row `row` (`padMenu`): picked (`by` 0), or pushed left or right.
    private func padChange(_ row: Int, _ by: Int) {
        func slid(_ v: Double) -> Double { min(1, max(0, ((v * 20).rounded() + Double(by)) / 20)) }
        #if os(tvOS)
        if row == 5 {
            guard by == 0 || scanlines != (by > 0) else { return }
            scanlines.toggle()
            settings.setScanlines(scanlines)
            Renderer.crtOn = scanlines
            return
        }
        if row == 6 {
            let all = GameSettings.TV_CAMERAS, at = all.firstIndex { $0.key == camera } ?? 0
            setCamera(all[by == 0 ? (at + 1) % all.count : min(all.count - 1, max(0, at + by))].key)
            return
        }
        #endif
        switch row {
        case 0: if by == 0 || soundOn != (by > 0) { flipSound() }
        case 1: if by != 0 { change { $0.music = slid($0.music) } }
        case 2: if by != 0 { change { $0.effects = slid($0.effects) } }
        case 3:
            let at = QUALITIES.firstIndex { $0.key == values.quality } ?? 0
            let next = by == 0 ? (at + 1) % QUALITIES.count : min(QUALITIES.count - 1, max(0, at + by))
            if next != at { change { $0.quality = QUALITIES[next].key } }
        default: if by == 0 || values.antialias != (by > 0) { change { $0.antialias.toggle() } }
        }
    }

    #if os(tvOS)
    /// The camera moves to it at once, behind the veil too (Game/Game.swift `stepTVFit`).
    private func setCamera(_ key: String) {
        camera = key
        settings.setTVCamera(key)
        Game.tvFit = settings.tvFit()
    }
    #endif

    private func toggle(_ label: String, _ on: Bool, row: Int? = nil, _ edit: @escaping (inout GameSettingsValues) -> Void) -> some View {
        SettingsRow(label: label, first: false, row: row) {
            Button { change(edit) } label: { MenuSwitch(on: on) }.buttonStyle(.plain)
        }
    }

    private func change(_ edit: (inout GameSettingsValues) -> Void) {
        values = settings.set(edit)
        actions.settingsChanged(values)
    }
}
