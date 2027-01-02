// src/game/titlescreen.js: the menu over the live city (Story, Arcade, Settings, Credits), its two
// pages, and the dispatch backstory told before a first run (src/game/backstory.js). The screen's
// numbers and its backdrop's slide are Game/TitleScreen.swift; the camera is Game/TitleCam.swift.
import SwiftUI

extension TitleScreen {
    /// `playIntro` runs once, on the first launch's title: `reopen()` (Quit) brings the menu back
    /// without it, since this player has seen it.
    static var introPlayed = false
}

struct TitleView: View {
    @ObservedObject var model: HUDModel
    var layout: HUDLayout
    var actions: GameUIActions
    var settings: GameSettings

    /// `playIntro`'s clock: when the menu's fade began, nil once it is over (or never played). Set
    /// from the first frame, so the menu is never seen up before its fade.
    @State private var introStart: Date?

    init(model: HUDModel, layout: HUDLayout, actions: GameUIActions, settings: GameSettings) {
        self.model = model
        self.layout = layout
        self.actions = actions
        self.settings = settings
        _introStart = State(initialValue: TitleScreen.introPlayed || Game.reducedMotion() ? nil : Date())
    }
    @State private var leaving = false
    @State private var extras = false
    /// `telling` in titlescreen.js: a mode is picked and the menu is on its way out.
    @State private var telling = false
    /// The Credits page's easter egg (game/creditegg.js).
    @StateObject private var egg = CreditEggRun()

    var body: some View {
        let story = model.screen == .backstory
        ZStack {
            // `#title-screen::before`: a soft dark edge behind the menu, gone for the story.
            LinearGradient(stops: [.init(color: Color(rgb: 6, 14, 22, 0.42), location: 0), .init(color: Color(rgb: 6, 14, 22, 0), location: 1)],
                           startPoint: .leading, endPoint: UnitPoint(x: min(0.7 * layout.size.width, 520) / max(1, layout.size.width), y: 0))
                .opacity(story || model.titleWords != nil ? 0 : 1)
                .animation(.cssEase(0.25), value: story)
                .modifier(IntroFade(start: introStart))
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
                        SettingsRows(settings: settings, actions: actions, extras: extras, onBack: { model.titlePage = .menu })
                    }
                case .credits:
                    MenuPageView(title: "Credits", layout: layout, headerGap: 27.9, backGap: 14, onBack: { model.titlePage = .menu }) {
                        credits
                    }
                    .padMenu(rows: 0, hasBack: true, live: true, pick: { _ in }, back: { model.titlePage = .menu })
                }
            }
            // `.title-egg`: over the page, the taxi's road across the whole screen.
            if !story && model.titlePage == .credits {
                CreditEggLayer(egg: egg, size: layout.size)
            }
        }
        .frame(width: layout.size.width, height: layout.size.height)
        .coordinateSpace(name: CreditEggLayer.SPACE)
        // A controller on the title (Platform/Gamepad.swift). Back is the system's there: it goes Home.
        .padWord(rows.map { $0.label }, live: model.screen == .title && model.titlePage == .menu, model: model)
        .padMenu(rows: rows.count, live: model.screen == .title && model.titlePage == .menu && !telling && !leaving,
                 pick: { rows[min($0, rows.count - 1)].act() }, back: {})
        // `show()`: leaving the credits mid-run stops it (`claudeMark.cancel()`).
        .onChange(of: model.titlePage) { if $0 != .credits { egg.cancel() } }
        .opacity(leaving ? 0 : 1)
        .onAppear {
            leaving = false
            telling = false
            model.titleTelling = false
            model.titlePressed = nil
            // `playIntro`: the menu (and the shade behind it) out, then faded in over the city, which
            // is sharp from the first frame. Not under reduced motion (`stillPlease`), and not on a
            // `reopen`. The web starts it when the page's black lifts; here, when the title appears.
            TitleScreen.introPlayed = true
            if let start = introStart {
                DispatchQueue.main.asyncAfter(deadline: .now() + max(0, TitleScreen.INTRO_LENGTH - Date().timeIntervalSince(start))) {
                    if introStart == start { introStart = nil }
                }
            }
        }
    }

    private static let FUMBLE = "Rider Fumble"
    private var rows: [(label: String, act: () -> Void)] {
        // One Play (Tyler, 2026-12-25): the shifts. `-story classic` has the two modes back.
        var out: [(label: String, act: () -> Void)] = Days.storyKept
            ? [("Story", { play(.story) }), ("Arcade", { play(.arcade) })] : [("Play", { play(.arcade) })]
        out.append((TitleView.FUMBLE, { actions.fareThieves() }))
        if model.scoresRow { out.append(("Scores", { actions.showScores() })) }
        out.append(("Settings", { model.titlePage = .settings }))
        out.append(("Credits", { model.titlePage = .credits }))
        return out
    }

    private var menu: some View {
        ZStack {
            if let words = model.titleWords {
                standing(words)
                    .opacity(telling ? 0 : 1)
                    .allowsHitTesting(!telling)
                // The kit has no letters for this one, so it lies on the screen, in the corner no word reaches.
                Button { actions.fareThieves() } label: {
                    Text(TitleView.FUMBLE).font(.game(20, 700)).padInk(rows.firstIndex { $0.label == TitleView.FUMBLE })
                        .foregroundColor(Color(hex: UIPalette.taxiBody))
                        .padding(.horizontal, 18).frame(height: 46)
                        .background(RoundedRectangle(cornerRadius: 10).fill(Color(hex: UIPalette.ink)))
                }
                .buttonStyle(MenuPress())
                .padding(.leading, max(20, layout.safe.left)).padding(.bottom, 16 + layout.safe.bottom)
                .frame(width: layout.size.width, height: layout.size.height, alignment: .bottomLeading)
                .opacity(telling ? 0 : 1)
                .allowsHitTesting(!telling)
            } else {
                MenuColumn(layout: layout, spacing: min(14, max(6, 0.016 * layout.size.height))) {
                    ForEach(Array(rows.enumerated()), id: \.element.label) { i, row in
                        MenuItem(label: row.label, layout: layout, row: i, action: row.act)
                    }
                }
                .opacity(telling ? 0 : 1)
                .allowsHitTesting(!telling)
            }
            Text(model.copyright)
                .font(.game(11, 500)).tracking(0.11)
                .foregroundColor(.white.opacity(0.6))
                .shadow(color: .black.opacity(0.55), radius: 1, x: 0, y: 1)
                .frame(height: 14)
                .position(x: layout.size.width / 2 + (layout.safe.left - layout.safe.right) / 2, y: layout.size.height - 16 - layout.safe.bottom - 7)
                .opacity(telling ? 0 : 1)
                .allowsHitTesting(false)
        }
        .modifier(IntroFade(start: introStart))
    }

    /// titlewords.js: the letters are the city's, so each button is an empty shape cut to its word's slant.
    /// Only a signed-in player has Scores, so its word is passed over when there is no row for it.
    private func standing(_ words: [TitleWordBox]) -> some View {
        ZStack(alignment: .topLeading) {
            Color.clear.allowsHitTesting(false)
            ForEach(words, id: \.key) { box in
                if let row = rows.first(where: { $0.label.lowercased() == box.key }) {
                    Button(action: row.act) { Color.clear.contentShape(WordShape(box: box)) }
                        .buttonStyle(WordPress { down in
                            if down { model.titlePressed = box.key } else if model.titlePressed == box.key { model.titlePressed = nil }
                        })
                        .accessibilityLabel(row.label)
                        .frame(width: box.w, height: box.h)
                        .offset(x: box.x, y: box.y)
                }
            }
        }
        .frame(width: layout.size.width, height: layout.size.height)
    }

    private var credits: some View {
        VStack(alignment: .leading, spacing: min(20, max(12, 0.026 * layout.size.height))) {
            ForEach(TitleScreen.CREDITS, id: \.role) { credit in
                VStack(alignment: .leading, spacing: 2) {
                    Text(credit.role).font(.game(15, 500)).opacity(0.75).frame(height: 19).menuShadow()
                    HStack(alignment: .top, spacing: 0) {
                        Text(credit.name).font(.game(22, 700)).frame(height: 28).menuShadow()
                        // `.title-credit-claude`: 8 after the text (margin 2 + padding 6), its foot 5
                        // above the foot of the name's 28-tall box (measured on the web,
                        // tools/eggtrace.mjs prints both boxes). Not under the text's shadow, which
                        // the web's SVG never takes.
                        if credit.mark == "claude" {
                            ClaudeMark(egg: egg).padding(.leading, 8).padding(.top, 28 - 5 - 16)
                        }
                    }
                }
            }
        }
        .foregroundColor(.white)
    }

    /// titlescreen.js `play()`: tell the game the mode, then either the story or straight out.
    private func play(_ mode: RunMode) {
        if telling || leaving { return }
        introStart = nil                 // `endIntro()`: Play mid-fade puts the menu straight up
        actions.chooseMode(mode)
        if actions.wantsBackstory() {
            model.titleTelling = true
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

/// A word's slanted band (titlewords.js `layout`, its `clip-path`).
private struct WordShape: Shape {
    var box: TitleWordBox
    func path(in r: CGRect) -> Path {
        var p = Path()
        p.move(to: CGPoint(x: r.minX, y: r.minY + box.left))
        p.addLine(to: CGPoint(x: r.maxX, y: r.minY + box.right))
        p.addLine(to: CGPoint(x: r.maxX, y: r.minY + box.right + box.band))
        p.addLine(to: CGPoint(x: r.minX, y: r.minY + box.left + box.band))
        p.closeSubpath()
        return p
    }
}

private struct WordPress: ButtonStyle {
    var changed: (Bool) -> Void
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.onChange(of: configuration.isPressed) { changed($0) }
    }
}

private extension View {
    /// Tells the letters which of them a controller is on.
    @ViewBuilder func padWord(_ labels: [String], live: Bool, model: HUDModel) -> some View {
        #if os(tvOS)
        self.onReceive(PadMenu.shared.$row) { model.titlePicked = live && labels.indices.contains($0) ? labels[$0].lowercased() : nil }
        #else
        self
        #endif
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
            Color.clear.contentShape(Rectangle()).onTapGesture { tap(times) }.onPad(cross: { tap(times) })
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

/// The intro's fade on the menu and its shade (index.html `.title-intro` / `.title-intro-go`): opacity
/// 0, then `ease-out` from `menuAt` over `menu`. With no intro running, fully up.
private struct IntroFade: ViewModifier {
    var start: Date?
    func body(content: Content) -> some View {
        if let start {
            TimelineView(.animation) { ctx in
                content.opacity(TitleScreen.introMenuOpacity(ctx.date.timeIntervalSince(start), ease: { CubicBezier.easeOut($0) }))
            }
        } else {
            content
        }
    }
}

private struct StorySizeKey: PreferenceKey {
    static var defaultValue = CGSize(width: 254, height: 51)
    static func reduce(value: inout CGSize, nextValue: () -> CGSize) { value = nextValue() }
}
