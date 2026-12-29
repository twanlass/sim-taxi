// game/frontpage.js and src/newspaper.css: how a run of timed shifts ends. The front page of The Daily Fare
// spins in over the city it stopped in: a headline for how it ended (Game/Headlines.swift), the run's
// highlights playing in the photo, the riders and the cash, and the best runs with this one marked. Under it
// stand Main menu and Play again, and nothing else leaves. A Story day still ends on UI/RunEndView.swift.
//
// The initials are the byline: a run that makes the table is signed with the last ones entered, and tapping
// them changes them. The score is saved before this is up, so leaving without signing loses nothing. On the
// TV they are dialled: down picks the byline up, and one never signed starts on it.
import SwiftUI

enum FrontPage {
    /// When the prompt shows and a tap counts, in ms: the paper is down and the marker has run.
    static let READY = 1820.0
    /// The photo's shape, 280 x 148 on the page.
    static let PHOTO_ASPECT = 800.0 / 424.0

    struct Row: Identifiable, Equatable { var id: Int; var place: String, name: String, cash: Int, you: Bool }
    /// The table as the page prints it: five rows, this run always one of them. Off the table, it stands
    /// under the best four.
    static func bestRuns(_ entries: [HighScores.Entry], id: String?, cash: Int) -> [Row] {
        var rows = entries.enumerated().map { i, e in Row(id: i, place: "\(i + 1).", name: e.name, cash: Int(e.cash), you: id != nil && e.id == id) }
        if rows.isEmpty || rows.contains(where: { $0.you }) { return Array(rows.prefix(5)) }
        rows = Array(rows.prefix(4))
        return rows + [Row(id: rows.count, place: "", name: "This run", cash: cash, you: true)]
    }

    /// One line at `size`, or the two of the most even break, in type that fits `width`.
    static func headlineLines(_ text: String, size: CGFloat, width: CGFloat) -> (lines: [String], size: CGFloat) {
        func wide(_ s: String) -> CGFloat { (s as NSString).size(withAttributes: [.font: Press.font(.headline, size)]).width }
        if wide(text) <= width { return ([text], size) }
        let words = text.split(separator: " ").map(String.init)
        var best: (lines: [String], w: CGFloat) = ([text], wide(text))
        for i in 1..<max(1, words.count) {
            let pair = [words[..<i].joined(separator: " "), words[i...].joined(separator: " ")]
            let w = max(wide(pair[0]), wide(pair[1]))
            if w < best.w { best = (pair, w) }
        }
        return (best.lines, best.w <= width ? size : (size * width / best.w).rounded(.down))
    }
}

struct FrontPageView: View {
    @ObservedObject var model: HUDModel
    var layout: HUDLayout
    var actions: GameUIActions

    @State private var card: HUDModel.RunEnd? = nil
    @State private var began = Date.distantPast
    @State private var landed = true
    @State private var ready = false
    /// When the full screen reel last closed: the press that closed it is not also Main menu's.
    @State private var reelShut = Date.distantPast
    @State private var entries: [HighScores.Entry] = []
    @State private var name = ""
    @State private var signed = ""
    @State private var editing = false
    @State private var keyboard: CGFloat = 0
    @State private var bylineY: CGFloat = 0
    @FocusState private var typing: Bool
    #if os(tvOS)
    @State private var cell = 0
    #endif

    private var shown: Bool { model.screen == .runEnd && model.runEnd?.paper != nil }

    var body: some View {
        let s = PressStage(layout.size)
        ZStack(alignment: .topLeading) {
            if let card, let paper = card.paper {
                // The city as it stopped, once it has been copied: the reel borrows the game's own picture.
                if let city = model.paperCity { Image(uiImage: city).resizable().frame(width: layout.size.width, height: layout.size.height) }
                // Behind a shut iris the city comes up out of the black; otherwise it is the picture already on
                // screen, and only the dimming arrives.
                TimelineView(.animation(paused: landed)) { ctx in
                    let up = landed ? 1 : min(1, max(0, ctx.date.timeIntervalSince(began) / 0.35))
                    // In a stack of their own: a TimelineView lays two colours one above the other.
                    ZStack {
                        Color.black.opacity(paper.fromBlack ? 1 - up : 0)
                        Color(rgb: 8, 9, 14, 0.62 * (paper.fromBlack ? 1 : up))
                    }
                }
                TimelineView(.animation(paused: landed)) { ctx in
                    let ms = landed ? 1e6 : ctx.date.timeIntervalSince(began) * 1000
                    ZStack(alignment: .topLeading) {
                        Color.clear
                        page(card, paper, ms, s)
                        choices(s)
                            .opacity(CubicBezier.ease((ms - FrontPage.READY) / 280))
                            .offset(x: s.origin.x, y: s.origin.y + (s.h - (s.tall ? 52 : 44 + 6)) * s.k)
                    }
                }
                // Up out of the keys' way while the byline is being typed in.
                .offset(y: keyboard > 0 ? min(0, (layout.size.height - keyboard) / 2 - bylineY) : 0)
            }
        }
        .frame(width: layout.size.width, height: layout.size.height)
        .clipped()
        .contentShape(Rectangle())
        .onTapGesture { typing = false }
        .onPad(cross: { if shown && !model.reelFull && !editing { leave { playAgain() } } })
        #if os(tvOS)
        .onReceive(Gamepad.presses.publisher(for: Gamepad.pressNote)) { note in
            guard shown, ready, !model.reelFull, let press = note.userInfo?["press"] as? Gamepad.Press else { return }
            if editing { dial(press) }
            else if press == .up && card?.reel == true { actions.openReel() }
            else if press == .down && card?.scoreRank != nil { pickUp() }
            else if press == .back {
                after(50) { if !model.reelFull && Date().timeIntervalSince(reelShut) > 0.3 { leave { actions.quitToTitle() } } }
            }
        }
        .onChange(of: model.reelFull) { _, full in if !full { reelShut = Date() } }
        #endif
        .allowsHitTesting(shown)
        .onAppear { if shown { open() } }
        .onChange(of: shown) { _, now in if now { open() } else { close() } }
        .onChange(of: model.runEnd?.id) { if shown { open() } }
        .followsKeyboard(changed: { top in
            withAnimation(.cssEaseOut(0.25)) { keyboard = max(0, layout.size.height - top) }
        }, hidden: {
            withAnimation(.cssEaseOut(0.25)) { keyboard = 0 }
        })
    }

    // MARK: The two ways out

    /// Either side of the middle, each a thumb tall down to the stage's edge (`.paper-choices`).
    private func choices(_ s: PressStage) -> some View {
        // `.paper-choices`: in the bottom right corner, where the page's tilt leaves the most room under it and
        // the words stand clear of its fold and of the screen's edge. Upright, either side of the middle.
        HStack(spacing: (s.tall ? 20 : 0) * s.k) {
            choice("Main menu", s, back: true) { actions.quitToTitle() }
            choice("Play again", s, back: false) { playAgain() }
        }
        .padding(.trailing, (s.tall ? 0 : 20) * s.k)
        .frame(width: s.w * s.k, height: (s.tall ? 52 : 44) * s.k, alignment: s.tall ? .center : .trailing)
    }

    @ViewBuilder private func choice(_ title: String, _ s: PressStage, back: Bool, _ way: @escaping () -> Void) -> some View {
        let k = s.k
        let words = Text(title).font(.game(16 * k, 600)).foregroundColor(.white)
            .shadow(color: .black.opacity(0.9), radius: 1.5 * k, y: 1 * k)
            .lineLimit(1).fixedSize()
        #if os(tvOS)
        HStack(spacing: 8 * k) { PadBadge(face: back ? .back : .confirm, size: 24 * k); words }.frame(width: 150 * k)
        #else
        Button {
            // A tap away from the byline being typed in is the end of the typing, not of the page.
            if typing { typing = false } else { leave(way) }
        } label: { words.frame(width: (s.tall ? 150 : 120) * k, height: (s.tall ? 52 : 44) * k).contentShape(Rectangle()) }
        .buttonStyle(.plain)
        #endif
    }

    private func leave(_ way: () -> Void) {
        guard shown, ready else { return }
        ready = false
        way()
    }

    private func playAgain() { if !actions.runEndFinale() { actions.playAgain() } }

    // MARK: The page

    /// `paper-spin`: two turns in from nothing, a little past its size, and down.
    private func page(_ card: HUDModel.RunEnd, _ paper: HUDModel.Paper, _ ms: Double, _ s: PressStage) -> some View {
        let k = s.k, still = UIAccessibility.isReduceMotionEnabled
        let t = still ? 1 : min(1, max(0, ms / 910))
        let p = CubicBezier(x1: 0.2, y1: 0.6, x2: 0.3, y2: 1)(min(1, t / 0.84))
        let scale = t < 0.84 ? 0.02 + 1.03 * p : 1.05 - 0.05 * CubicBezier.ease((t - 0.84) / 0.16)
        let marker = still ? 1 : CubicBezier(x1: 0.3, y1: 0.1, x2: 0.25, y2: 1)((ms - 1240) / 380)
        return Group {
            if s.tall { upright(card, paper, marker, s) } else { sideways(card, paper, marker, s) }
        }
        .foregroundColor(Color(hex: Press.ink))
        .background(Color(hex: Press.paper).contentShape(Rectangle()))
        // The rest of the paper, folded under it.
        .background(Color(hex: Press.fold).padding(4 * k).offset(y: 14 * k))
        .compositingGroup()
        .shadow(color: .black.opacity(0.5), radius: 25 * k, y: 24 * k)
        .scaleEffect(scale)
        .rotationEffect(.degrees(-723 + 721 * p))
        .offset(x: s.origin.x + (s.tall ? 18 : 77) * k, y: s.origin.y + (s.tall ? 36 : 24) * k)
    }

    private func sideways(_ card: HUDModel.RunEnd, _ paper: HUDModel.Paper, _ marker: Double, _ s: PressStage) -> some View {
        let k = s.k, rows = FrontPage.bestRuns(entries, id: card.scoreId, cash: paper.cash)
        return VStack(alignment: .leading, spacing: 0) {
            masthead(paper, s)
            PressLine(paper.news.headline, .headline, Press.fit(paper.news.headline, 70 * k, width: 642 * k), 77 * k)
                .padding(.top, 3 * k)
            HStack(alignment: .top, spacing: 16 * k) {
                photo(card, 280 * k, 148 * k, s)
                story(card, paper, s).frame(maxWidth: .infinity, alignment: .leading)
                if !rows.isEmpty {
                    runs(rows, marker, s)
                        .padding(.leading, 20 * k)
                        .frame(width: 168 * k)
                        .overlay(alignment: .leading) { Rectangle().frame(width: 2 * k) }
                }
            }
            .padding(.top, 7 * k)
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 24 * k).padding(.vertical, 10 * k)
        .frame(width: 690 * k, height: 306 * k, alignment: .topLeading)
    }

    private func upright(_ card: HUDModel.RunEnd, _ paper: HUDModel.Paper, _ marker: Double, _ s: PressStage) -> some View {
        let k = s.k, rows = FrontPage.bestRuns(entries, id: card.scoreId, cash: paper.cash)
        let head = FrontPage.headlineLines(paper.news.headline, size: 60 * k, width: 318 * k)
        return VStack(alignment: .leading, spacing: 0) {
            masthead(paper, s)
            VStack(alignment: .leading, spacing: 0) {
                ForEach(head.lines, id: \.self) { PressLine($0, .headline, head.size, 1.08 * head.size) }
            }
            .padding(.top, 6 * k)
            photo(card, 318 * k, 168 * k, s).padding(.top, 10 * k)
            story(card, paper, s).padding(.top, 12 * k)
            if !rows.isEmpty {
                Rectangle().frame(height: 2 * k).padding(.top, 12 * k)
                runs(rows, marker, s).padding(.top, 8 * k)
            }
        }
        .padding(.horizontal, 18 * k).padding(.top, 12 * k).padding(.bottom, 16 * k)
        .frame(width: 354 * k, alignment: .topLeading)
    }

    private func masthead(_ paper: HUDModel.Paper, _ s: PressStage) -> some View {
        let k = s.k
        return VStack(spacing: 4 * k) {
            HStack(alignment: .firstTextBaseline, spacing: 0) {
                PressLine("The Daily Fare", .name, 25 * k, 28 * k)
                Spacer(minLength: 0)
                if !paper.news.kicker.isEmpty && !s.tall {
                    Text(paper.news.kicker).font(.game(13 * k, 600)).lineLimit(1).fixedSize()
                    Spacer(minLength: 0)
                }
                Text("Shift \(paper.shift) edition").font(.game(13 * k, 600)).lineLimit(1).fixedSize()
            }
            Rectangle().frame(height: 3 * k)
        }
    }

    /// The still of the ending in ink, then the highlights over it. All of it opens them full screen.
    private func photo(_ card: HUDModel.RunEnd, _ w: CGFloat, _ h: CGFloat, _ s: PressStage) -> some View {
        ZStack {
            Color(hex: Press.fold)
            if let image = model.paperPhoto { Image(uiImage: image).resizable().interpolation(.high).scaledToFill().frame(width: w, height: h).clipped() }
            if card.reel { ReelFrame(model: model, open: openReel, printed: s.k) }
        }
        .frame(width: w, height: h)
        .clipped()
        .overlay(alignment: .bottomLeading) {
            if card.reel && ReelShare.on { ReelShareButton(printed: s.k).padding(6 * s.k) }
        }
    }

    private func story(_ card: HUDModel.RunEnd, _ paper: HUDModel.Paper, _ s: PressStage) -> some View {
        let k = s.k, size: CGFloat = (s.tall ? 16 : 15) * k, line: CGFloat = (s.tall ? 21 : 19) * k
        // Space Grotesk's own line is 1.276 of its size.
        let lead = line - 1.276 * size
        return VStack(alignment: .leading, spacing: 0) {
            Text(paper.news.line).font(.game(size, 500)).lineSpacing(lead).fixedSize(horizontal: false, vertical: true).padding(.vertical, lead / 2)
            if card.scoreRank != nil { byline(s).padding(.top, 3 * k) }
            // Side by side on an upright page, which has no height to spare over "Tap to continue".
            let stats = s.tall ? AnyLayout(HStackLayout(spacing: 0)) : AnyLayout(VStackLayout(alignment: .leading, spacing: 0))
            stats {
                stat("\(paper.riders)", s) { PressRider(size: 32 * k) }
                stat("$\(paper.cash)", s) { PressPile(w: 50 * k) }
            }
        }
    }

    private func stat(_ text: String, _ s: PressStage, @ViewBuilder _ icon: () -> some View) -> some View {
        let k = s.k
        return VStack(alignment: .leading, spacing: 5 * k) {
            Rectangle().frame(height: 2 * k)
            HStack(spacing: 12 * k) {
                icon().frame(width: 50 * k)
                Text(text).font(.game(27 * k, 700, tabular: true)).lineLimit(1).fixedSize()
            }
            .frame(minHeight: 32 * k)
        }
        .padding(.top, 4 * k)
    }

    private func runs(_ rows: [FrontPage.Row], _ marker: Double, _ s: PressStage) -> some View {
        let k = s.k
        return VStack(alignment: .leading, spacing: 0) {
            PressLine("Best runs", .name, 19 * k, 24 * k).padding(.bottom, 3 * k)
            ForEach(rows) { row in
                HStack(spacing: 0) {
                    Text("\(row.place) \(row.you && !signed.isEmpty && !row.place.isEmpty ? signed : row.name)".trimmingCharacters(in: .whitespaces))
                    Spacer(minLength: 0)
                    Text("$\(row.cash)")
                }
                .font(.game(16 * k, row.you ? 700 : 500, tabular: true)).lineLimit(1)
                .padding(.horizontal, 6 * k)
                .frame(height: 25 * k)
                .background(alignment: .leading) {
                    if row.you { GeometryReader { g in Color(hex: Press.yellow).frame(width: g.size.width * min(1, max(0, marker))) } }
                }
                .padding(.horizontal, -6 * k)
            }
        }
    }

    // MARK: The byline

    private func byline(_ s: PressStage) -> some View {
        let k = s.k, size = 16 * k, blank = name.isEmpty
        let field = CGFloat(3) * 0.68 * size
        return HStack(spacing: 4 * k) {
            Text("By").font(.game(13 * k, 700))
            ZStack(alignment: .leading) {
                #if os(tvOS)
                HStack(spacing: 2 * k) {
                    let chars = Array(name.padding(toLength: HighScores.NAME_LENGTH, withPad: "A", startingAt: 0))
                    ForEach(0..<HighScores.NAME_LENGTH, id: \.self) { i in
                        Text(String(chars[i])).padding(.horizontal, 2 * k)
                            .background(editing && i == cell ? Color(hex: Press.yellow) : .clear)
                            .opacity(blank && !editing ? 0.35 : 1)
                    }
                }
                #else
                if blank { Text("AAA").opacity(0.35) }
                TextField("", text: Binding(get: { name }, set: { name = HighScores.normaliseName($0) }))
                    .focused($typing)
                    .keyboardType(.asciiCapable)
                    .textInputAutocapitalization(.characters)
                    .autocorrectionDisabled(true)
                    .submitLabel(.done)
                    .onSubmit { typing = false }
                    .tint(Color(hex: Press.ink))
                    .frame(width: field)
                #endif
            }
            .font(.game(size, 700))
            .frame(height: 18 * k)
            .background(editing ? Color(hex: Press.yellow) : signed.isEmpty ? Color(hex: Press.yellow, 0.55) : .clear)
            .overlay(alignment: .bottom) { if !editing { Rectangle().frame(height: 2 * k) } }
        }
        .frame(height: 18 * k)
        // A thumb's worth round it, and a miss of the letters by a little still lands on them.
        .padding(.vertical, 8 * k).contentShape(Rectangle()).padding(.vertical, -8 * k)
        #if !os(tvOS)
        .onTapGesture { typing = true }
        .onChange(of: typing) { _, now in
            editing = now
            if !now { commit() }
        }
        #endif
        .background(GeometryReader { g in
            Color.clear.onAppear { settle(g) }.onChange(of: landed) { settle(g) }
        })
        .accessibilityLabel("Your initials")
    }
    /// Where the byline stands with no keys up.
    private func settle(_ g: GeometryProxy) { if landed && keyboard == 0 { bylineY = g.frame(in: .global).midY } }

    private func commit() {
        let typed = HighScores.normaliseName(name)
        if !typed.isEmpty && typed != signed {
            signed = typed
            if let updated = model.onScoreName?(typed) { entries = updated }
            actions.initialsEntered(typed)
        }
        name = signed
    }

    #if os(tvOS)
    private func pickUp() {
        editing = true
        cell = 0
        name = name.padding(toLength: HighScores.NAME_LENGTH, withPad: "A", startingAt: 0)
    }
    /// Up and down turn the letter, left and right (or ✕ and ○) move along, and ✕ on the last signs it.
    private func dial(_ press: Gamepad.Press) {
        let last = HighScores.NAME_LENGTH - 1
        switch press {
        case .left, .back: cell = max(0, cell - 1)
        case .right: cell = min(last, cell + 1)
        case .cross:
            if cell < last { cell += 1; return }
            commit()
            // This same press is on its way to the page's own tap.
            DispatchQueue.main.async { editing = false }
        case .up, .down:
            let letters = Array("ABCDEFGHIJKLMNOPQRSTUVWXYZ")
            var chars = Array(name.padding(toLength: HighScores.NAME_LENGTH, withPad: "A", startingAt: 0))
            let at = letters.firstIndex(of: chars[cell]) ?? 0
            chars[cell] = letters[(at + (press == .down ? 1 : letters.count - 1)) % letters.count]
            name = String(chars)
        }
    }
    #endif

    // MARK: The flow

    private func open() {
        guard let next = model.runEnd, next.paper != nil, next.id != card?.id else { return }
        card = next
        entries = next.scoreEntries
        signed = HighScores.normaliseName(next.scoreName)
        name = signed
        editing = false
        began = Date()
        landed = false
        ready = false
        let id = next.id
        after(FrontPage.READY) {
            guard card?.id == id, shown else { return }
            ready = true
            actions.runEndStatsShown()
            #if os(tvOS)
            if signed.isEmpty && next.scoreRank != nil { pickUp() }
            #endif
        }
        after(FrontPage.READY + 400) { if card?.id == id { landed = true } }
    }

    private func close() {
        typing = false
        editing = false
        card = nil
        ready = false
    }

    private func after(_ ms: Double, _ run: @escaping () -> Void) {
        DispatchQueue.main.asyncAfter(deadline: .now() + ms / 1000, execute: run)
    }

    private func openReel() {
        typing = false
        actions.openReel()
    }
}
