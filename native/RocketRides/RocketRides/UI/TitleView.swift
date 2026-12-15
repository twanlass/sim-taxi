// src/game/titlescreen.js: the menu over the live city (Story, Arcade, Settings, Credits), its two
// pages, and the dispatch backstory told before a first run (src/game/backstory.js).
import SwiftUI

enum TitleScreen {
    /// titlescreen.js `CREDITS`.
    static let CREDITS: [(role: String, name: String)] = [
        ("Game design", "Tyler, Nia, and Isla Wanlass"),
        ("Art direction", "Tyler Wanlass"),
        ("Music + sound design", "Nicolás J. Infantas Jamett"),
        ("Programming", "Claude"),
    ]
    static let LEAVE_MS = 260.0
    /// `INTRO`: the menu fades in 0.6s, starting 0.25s in.
    static let INTRO_MENU = 0.6
    static let INTRO_MENU_AT = 0.25
}

struct TitleView: View {
    @ObservedObject var model: HUDModel
    var layout: HUDLayout
    var actions: GameUIActions
    var settings: GameSettings

    @State private var arrived = false
    @State private var leaving = false
    @State private var extras = false
    /// `telling` in titlescreen.js: a mode is picked and the menu is on its way out.
    @State private var telling = false

    var body: some View {
        let story = model.screen == .backstory
        ZStack {
            // `#title-screen::before`: a soft dark edge behind the menu, gone for the story.
            LinearGradient(stops: [.init(color: Color(rgb: 6, 14, 22, 0.42), location: 0), .init(color: Color(rgb: 6, 14, 22, 0), location: 1)],
                           startPoint: .leading, endPoint: UnitPoint(x: min(0.7 * layout.size.width, 520) / max(1, layout.size.width), y: 0))
                .opacity(story || !arrived ? 0 : 1)
                .animation(.cssEase(0.25), value: story)
                .allowsHitTesting(false)
            Color.black.opacity(0.5)
                .opacity(model.titlePage == .menu || story ? 0 : 1)
                .animation(.cssEase(0.25), value: model.titlePage)
                .allowsHitTesting(false)

            if story {
                BackstoryView(layout: layout, actions: actions) { go() }
            } else {
                switch model.titlePage {
                case .menu: menu
                case .settings:
                    MenuPageView(title: "Settings", layout: layout, onBack: { model.titlePage = .menu }, onHeaderTaps: { extras.toggle() }) {
                        SettingsRows(settings: settings, actions: actions, extras: extras)
                    }
                case .credits:
                    MenuPageView(title: "Credits", layout: layout, headerGap: 27.9, backGap: 14, onBack: { model.titlePage = .menu }) {
                        credits
                    }
                }
            }
        }
        .frame(width: layout.size.width, height: layout.size.height)
        .opacity(leaving ? 0 : 1)
        .onAppear {
            leaving = false
            telling = false
            withAnimation(.cssEaseOut(TitleScreen.INTRO_MENU).delay(TitleScreen.INTRO_MENU_AT)) { arrived = true }
        }
    }

    private var menu: some View {
        ZStack {
            MenuColumn(layout: layout, spacing: min(14, max(6, 0.016 * layout.size.height))) {
                MenuItem(label: "Story", layout: layout) { play(.story) }
                MenuItem(label: "Arcade", layout: layout) { play(.arcade) }
                if model.scoresRow { MenuItem(label: "Scores", layout: layout) { actions.showScores() } }
                MenuItem(label: "Settings", layout: layout) { model.titlePage = .settings }
                MenuItem(label: "Credits", layout: layout) { model.titlePage = .credits }
            }
            .opacity(telling ? 0 : 1)
            .allowsHitTesting(!telling)
            Text(model.copyright)
                .font(.game(11, 500)).tracking(0.11)
                .foregroundColor(.white.opacity(0.6))
                .shadow(color: .black.opacity(0.55), radius: 1, x: 0, y: 1)
                .frame(height: 14)
                .position(x: layout.size.width / 2 + (layout.safe.left - layout.safe.right) / 2, y: layout.size.height - 16 - layout.safe.bottom - 7)
                .opacity(telling ? 0 : 1)
                .allowsHitTesting(false)
        }
        .opacity(arrived ? 1 : 0)
    }

    private var credits: some View {
        VStack(alignment: .leading, spacing: min(20, max(12, 0.026 * layout.size.height))) {
            ForEach(TitleScreen.CREDITS, id: \.role) { credit in
                VStack(alignment: .leading, spacing: 2) {
                    Text(credit.role).font(.game(15, 500)).opacity(0.75).frame(height: 19)
                    Text(credit.name).font(.game(22, 700)).frame(height: 28)
                }
                .menuShadow()
            }
        }
        .foregroundColor(.white)
    }

    /// titlescreen.js `play()`: tell the game the mode, then either the story or straight out.
    private func play(_ mode: RunMode) {
        if telling || leaving { return }
        actions.chooseMode(mode)
        if actions.wantsBackstory() {
            withAnimation(.cssEaseIn(TitleScreen.LEAVE_MS / 1000)) { telling = true }
            DispatchQueue.main.asyncAfter(deadline: .now() + TitleScreen.LEAVE_MS / 1000) {
                actions.backstoryBegan()
                model.screen = .backstory
            }
            return
        }
        go()
    }

    /// titlescreen.js `go()`: `onPlay` at once, the screen fading over 260ms behind it.
    private func go() {
        if leaving { return }
        withAnimation(.cssEaseIn(TitleScreen.LEAVE_MS / 1000)) { leaving = true }
        actions.play()
    }
}

/// backstory.js `tellBackstory`: four lines from Dispatch in the docked card, a tap for the next.
struct BackstoryView: View {
    var layout: HUDLayout
    var actions: GameUIActions
    var done: () -> Void

    @State private var at = 0
    @State private var began = Date()
    @State private var perChar = Speech.TYPE_PER_CHAR
    @State private var finished = false
    @State private var typedAt = Date.distantFuture
    @State private var open = false
    @State private var cardSize = CGSize(width: 254, height: 51)
    @State private var ended = false

    var body: some View {
        let line = Backstory.LINES[min(at, Backstory.LINES.count - 1)]
        let parsed = Speech.parseLine(line)
        let times = Speech.revealTimes(parsed.text, perChar: perChar)
        let place = Speech.placeDocked(cardSize.width, cardSize.height, layout.size.width, Speech.storyDockFloor(layout.size.height), layout.safe)
        ZStack(alignment: .topLeading) {
            Color.clear.contentShape(Rectangle()).onTapGesture { tap(times) }
            TimelineView(.animation) { ctx in
                let t = ctx.date.timeIntervalSince(began)
                let shown = finished ? parsed.text.count : times.filter { $0 <= t }.count
                // A finished line that has waited 3s hops, and again every 3s (`NUDGE_HOPS`).
                let waited = ctx.date.timeIntervalSince(typedAt)
                let cycle = Backstory.NUDGE_AFTER + Backstory.NUDGE_MS / 1000
                let into = waited > 0 ? waited.truncatingRemainder(dividingBy: cycle) - Backstory.NUDGE_AFTER : -1
                let hop = into >= 0 ? Keyframes.whole(into * 1000 / Backstory.NUDGE_MS, .easeInOut, [(0, 0), (0.25, -12), (0.5, 0), (0.75, -5), (1, 0)]) : 0
                SpeechCard(title: Backstory.TITLE, parsed: parsed, shown: shown)
                    .background(GeometryReader { g in Color.clear.preference(key: StorySizeKey.self, value: g.size) })
                    .offset(y: hop)
                    .onChange(of: shown >= parsed.text.count) { done in
                        if done {
                            finished = true
                            typedAt = Date()
                        }
                    }
            }
            .onPreferenceChange(StorySizeKey.self) { cardSize = $0 }
            .offset(y: open ? 0 : 14)
            .opacity(open ? 1 : 0)
            .animation(open ? .pop(0.26) : .cssEase(0.2), value: open)
            .offset(x: place.left, y: place.top)
            .allowsHitTesting(false)
        }
        .frame(width: layout.size.width, height: layout.size.height, alignment: .topLeading)
        .onAppear {
            DefaultsStore.shared.setItem(Backstory.SEEN_KEY, "1")
            say()
            DispatchQueue.main.async { open = true }
        }
    }

    private func say() {
        let parsed = Speech.parseLine(Backstory.LINES[at])
        // Paced to the voice when there is one (`bubble.pace(voice.seconds - VOICE_TAIL)`).
        perChar = actions.backstoryLine(at).map { Speech.pacedPerChar(parsed.text, seconds: max($0 - Backstory.VOICE_TAIL, 0)) } ?? Speech.TYPE_PER_CHAR
        began = Date()
        finished = false
        typedAt = .distantFuture
    }

    /// speech.js `tap()`: a tap on a typing line finishes it; on a finished one, the next line.
    private func tap(_ times: [Double]) {
        if ended { return }
        if !finished {
            finished = true
            typedAt = Date()
            return
        }
        if at + 1 >= Backstory.LINES.count {
            // backstory.js `finish`: the bubble hides and the run begins on the same tap.
            ended = true
            open = false
            done()
        } else {
            at += 1
            say()
        }
    }
}

private struct StorySizeKey: PreferenceKey {
    static var defaultValue = CGSize(width: 254, height: 51)
    static func reduce(value: inout CGSize, nextValue: () -> CGSize) { value = nextValue() }
}
