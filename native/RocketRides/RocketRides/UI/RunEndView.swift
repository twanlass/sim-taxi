// src/game/runend.js: the card a run ends on. In landscape it is two columns: the headline and the
// reason at the left; at the right the stats counting up, then (if the run made the table) the
// initials prompt, then the leaderboard, then a "Replay Friday" to tap. Timings are RunEndPace's.
import SwiftUI
import Combine

struct RunEndView: View {
    @ObservedObject var model: HUDModel
    var layout: HUDLayout
    var actions: GameUIActions

    enum Stage: Equatable { case stats, entry, board }
    @State private var card: HUDModel.RunEnd? = nil
    @State private var stage = Stage.stats
    @State private var began = Date()
    @State private var skipped = false
    @State private var sideOut = false
    @State private var sideIn = Date.distantPast
    @State private var entries: [HighScores.Entry] = []
    @State private var name = ""
    /// What a tap does now, and the hint that says so.
    enum Tap: Equatable { case none, skipStats, review, retry }
    @State private var tap = Tap.none
    @State private var hint: String? = nil
    @State private var hintAt = Date()
    @State private var boardAt = Date()
    @State private var keyboard: CGFloat = 0
    @FocusState private var typing: Bool
    #if os(tvOS)
    /// The initial a controller is on, or `NAME_LENGTH` for OK.
    @State private var cell = 0
    #endif

    private var vh: CGFloat { layout.size.height }
    private var vw: CGFloat { layout.size.width }
    private var statSize: CGFloat { min(30, max(19, min(0.039 * vh, 0.072 * vw))) }
    private var smallSize: CGFloat { min(17, max(14, 0.026 * vh)) }
    private var footBottom: CGFloat { min(44, max(20, 0.05 * vh)) + layout.safe.bottom }

    var body: some View {
        // A run of timed shifts ends on the front page (UI/FrontPageView.swift).
        let shown = (model.screen == .runEnd || model.screen == .newMove) && model.runEnd?.paper == nil
        ZStack {
            Color.black.opacity(0.95)
            if let card {
                content(card)
            }
        }
        .frame(width: vw, height: vh)
        .contentShape(Rectangle())
        .onTapGesture { tapped() }
        // A controller (Platform/Gamepad.swift): ✕ is the tap, and the initials are dialled.
        .onPad(cross: { if shown && !model.reelFull && stage != .entry { tapped() } })
        #if os(tvOS)
        .onReceive(Gamepad.presses.publisher(for: Gamepad.pressNote)) { note in
            if model.reelFull { return }
            // Up plays the highlights, wherever up is not turning an initial.
            if shown && stage != .entry && card?.reel == true, let press = note.userInfo?["press"] as? Gamepad.Press, press == .up { openReel() }
            if shown && stage == .entry, let press = note.userInfo?["press"] as? Gamepad.Press { dial(press) }
        }
        #endif
        .opacity(shown && card != nil ? 1 : 0)
        .animation(.cssEaseOut(RunEndPace.REVEAL_MS / 1000), value: shown && card != nil)
        .allowsHitTesting(shown)
        .onAppear { if shown { open() } }
        .onChange(of: shown) { now in if now { open() } else { close() } }
        .onChange(of: model.runEnd?.id) { _ in if shown { open() } }
        #if !os(tvOS)
        // Back from the reel: the keyboard it put away comes up again.
        .onChange(of: model.reelFull) { full in if !full && shown && stage == .entry { typing = true } }
        #endif
        // The New Move card closed: runend.js `finale(playRetry)` comes back to the retry prompt.
        .onChange(of: model.screen) { now in if now == .runEnd && card != nil && stage != .entry && tap == .none && hint == nil && finaleAsked { playRetry() } }
        .followsKeyboard(changed: { top in
            withAnimation(.cssEaseOut(0.25)) { keyboard = max(0, vh - top) }
        }, hidden: {
            withAnimation(.cssEaseOut(0.25)) { keyboard = 0 }
        })
    }

    @State private var finaleAsked = false

    private func content(_ card: HUDModel.RunEnd) -> some View {
        // `#run-end.is-fit` padding; with the keyboard up, `is-keyboard`: 12 above and below what is left.
        let up = keyboard > 0
        let top = up ? 12 : 24 + layout.safe.top
        let bottom = up ? keyboard + 12 : footBottom + 42
        let gap = min(72, max(24, 0.06 * vw))
        let cardW = min(780, vw - 32 - layout.safe.left - layout.safe.right)
        let col = (cardW - gap) / 2
        return ZStack {
            HStack(alignment: .center, spacing: gap) {
                lead(card).frame(width: col)
                side(card).frame(width: min(358, col)).frame(width: col)
            }
            .frame(width: cardW)
            .frame(maxHeight: .infinity)
            .padding(.top, top)
            .padding(.bottom, bottom)
            .padding(.leading, 16 + layout.safe.left)
            .padding(.trailing, 16 + layout.safe.right)

            if let hint, !up {
                // `.run-end-continue.is-foot`: under the right-hand column, breathing.
                TimelineView(.animation) { ctx in
                    let since = ctx.date.timeIntervalSince(hintAt) * 1000 - RunEndPace.HOLD_MS
                    let fade = CubicBezier.easeOut(min(1, max(0, since / RunEndPace.HINT_MS)))
                    let beat = max(0, since / 1000 - 0.8) / 1.8
                    let k = 0.5 - 0.5 * cos(beat * 2 * .pi)
                    PadCopy.text(hint)
                        .font(.game(smallSize, 600))
                        .foregroundColor(.white)
                        .shadow(color: .white.opacity(0.6 * k), radius: 7 * k)
                        .opacity(fade * (0.9 - 0.4 * CubicBezier.easeInOut(k)))
                        .frame(height: 21)
                        .position(x: (vw / 2 + vw - layout.safe.right) / 2, y: vh - footBottom - 10.5)
                }
                .allowsHitTesting(false)
            }
        }
    }

    // MARK: The headline

    private func lead(_ card: HUDModel.RunEnd) -> some View {
        let titleSize = min(56, max(32, 0.074 * vh))
        let reasonSize = min(24, max(17, 0.036 * vh))
        return TimelineView(.animation(paused: Date().timeIntervalSince(began) > 1.2)) { ctx in
            let ms = skipped ? 9999 : ctx.date.timeIntervalSince(began) * 1000
            VStack(spacing: 8) {
                Text(card.title)
                    .font(.game(titleSize, 700)).tracking(-0.01 * titleSize)
                    .multilineTextAlignment(.center)
                    .frame(minHeight: 1.1 * titleSize)
                    .modifier(RiseIn(ms: ms - RunEndPace.TITLE_AT, from: 18, scale: 0.92))
                Text(card.reason)
                    .font(.game(reasonSize, 500))
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)   // two lines on a short phone, never "…"
                    .lineSpacing(1.5 * reasonSize - 1.276 * reasonSize)
                    .frame(minHeight: 1.5 * reasonSize)
                    .opacity(0.72)
                    .modifier(RiseIn(ms: ms - RunEndPace.REASON_AT))
                if card.still != nil || card.reel {
                    stillView(card, ms: ms)
                        .padding(.top, min(24, max(12, 0.03 * vh)))
                }
            }
            .foregroundColor(.white)
        }
    }

    /// runend.js `buildStill`: the frame the iris closed onto, a flat 16:10 cut of the game under
    /// the reason, 12pt corners and a white hairline. It opens out of the black as a circle growing
    /// from its middle (`circle(0%)` → `circle(75%)` over 720ms, 120ms after the reason), the
    /// ending's iris played backwards. Most of the left column: `clamp(180px, 72vh, 320px)`.
    /// The highlight reel plays in it, over the still (UI/ReelView.swift).
    private func stillView(_ card: HUDModel.RunEnd, ms: Double) -> some View {
        let w = min(vw / 2 - 40, min(320, max(180, 0.72 * vh)))
        let h = w / 1.6
        let t = min(1, max(0, (ms - RunEndPace.REASON_AT - 120) / 720))
        // The web's keyframes: 0 → 18% by 0.35, then on to 75%, on cubic-bezier(0.55, 0, 0.25, 1).
        let e = CubicBezier(x1: 0.55, y1: 0, x2: 0.25, y2: 1)(t)
        let pct = e < 0.35 ? 18 * e / 0.35 : 18 + (75 - 18) * (e - 0.35) / 0.65
        // CSS `circle(p%)` is p% of sqrt((w² + h²) / 2).
        let r = pct / 100 * sqrt((w * w + h * h) / 2)
        return ZStack {
            Color(hex: 0x222222)
            if let image = card.still { Image(uiImage: image).resizable().interpolation(.high) }
            if card.reel { ReelFrame(model: model, open: openReel) }
        }
            .frame(width: w, height: h)
            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(Color.white.opacity(0.14), lineWidth: 1))
            .shadow(color: .black.opacity(0.6), radius: 14, y: 10)
            .mask(Circle().frame(width: 2 * r, height: 2 * r))
            .opacity(t <= 0 ? 0 : min(1, 0.4 + 0.6 * e / 0.35))
    }

    // MARK: The right-hand column

    @ViewBuilder private func side(_ card: HUDModel.RunEnd) -> some View {
        let rowGap = min(16, max(8, 0.023 * vh))
        let statsHeight = CGFloat(card.stats.count) * 1.15 * statSize + CGFloat(max(0, card.stats.count - 1)) * rowGap
        TimelineView(.animation) { ctx in
            // swapBody: the old screen lifts 10px and fades in 240ms; the next rises 12px in 420ms.
            let arrive = CubicBezier.rise(min(1, max(0, ctx.date.timeIntervalSince(sideIn) * 1000 / RunEndPace.SWAP_IN_MS)))
            Group {
                switch stage {
                case .stats: stats(card, ctx.date, rowGap)
                case .entry: entry(card)
                case .board: board(card, ctx.date)
                }
            }
            .frame(minHeight: statsHeight)
            .scaleEffect(stage == .stats ? 1 : 0.96 + 0.04 * arrive)
            .offset(y: sideOut ? -10 : stage == .stats ? 0 : 12 * (1 - arrive))
            .opacity(sideOut ? 0 : stage == .stats ? 1 : arrive)
        }
    }

    private func stats(_ card: HUDModel.RunEnd, _ now: Date, _ rowGap: CGFloat) -> some View {
        let ms = skipped ? 99_999 : now.timeIntervalSince(began) * 1000 - RunEndPace.STATS_AT
        return VStack(spacing: rowGap) {
            ForEach(Array(card.stats.enumerated()), id: \.offset) { i, stat in
                let t = ms - Double(i) * RunEndPace.stride
                let label = CubicBezier.rise(min(1, max(0, t / RunEndPace.LABEL_MS)))
                let counting = t - RunEndPace.lead
                let text: String = stat.typed
                    ? String(stat.text(stat.value).prefix(RunEndPace.typedGlyphs(stat.text(stat.value).count, counting)))
                    : stat.text(RunEndPace.countValue(stat.value, counting))
                let landAt = stat.typed ? Double(stat.text(stat.value).count) * RunEndPace.TYPE_STEP : RunEndPace.count
                HStack(spacing: min(20, max(12, 0.024 * vh))) {
                    // scaleDownIn: from 1.55 about the left edge.
                    Text(stat.label)
                        .scaleEffect(1.55 - 0.55 * label, anchor: .leading)
                        .opacity(t < 0 ? 0 : label)
                    Spacer(minLength: 0)
                    Text(text)
                        .font(.game(statSize, 700, tabular: true))
                        .foregroundColor(.white)
                        .opacity(min(1, max(0, (t - RunEndPace.fadeAt) / 120)))
                        .scaleEffect(RunEndPace.landScale(counting - landAt), anchor: .trailing)
                }
                .font(.game(statSize, 700))
                .foregroundColor(Color(hex: UIPalette.taxiBody))
                .frame(height: 1.15 * statSize)
            }
        }
    }

    private func entry(_ card: HUDModel.RunEnd) -> some View {
        let cellW = min(62, max(42, 0.084 * vh))
        let cellSize = min(46, max(30, 0.062 * vh))
        let gold = Color(hex: UIPalette.taxiBody)
        let chars = Array(name)
        return VStack(spacing: 0) {
            Text(RunEndPace.entryLead(rank: card.scoreRank ?? 1))
                .font(.game(statSize, 700)).foregroundColor(gold).frame(height: 1.15 * statSize)
            Text("Enter your initials")
                .font(.game(smallSize, 500)).foregroundColor(.white).opacity(0.62).frame(height: 1.5 * smallSize)
                .padding(.top, 6)
            TimelineView(.periodic(from: .now, by: 0.53)) { ctx in
                // score-caret: the active cell's underline blinks on a 1.06s square wave.
                let blink = Int(ctx.date.timeIntervalSinceReferenceDate / 0.53) % 2 == 0
                HStack(spacing: min(14, max(8, 0.018 * vh))) {
                    ForEach(0..<HighScores.NAME_LENGTH, id: \.self) { i in
                        #if os(tvOS)
                        let active = i == cell, ink = active ? gold : Color.white
                        #else
                        let active = typing && i == min(chars.count, HighScores.NAME_LENGTH - 1), ink = gold
                        #endif
                        let line = active ? (blink ? 1.0 : 0.25) : i < chars.count ? 0.55 : 0.3
                        Text(i < chars.count ? String(chars[i]) : " ")
                            .font(.game(cellSize, 700)).foregroundColor(ink)
                            .frame(width: cellW, height: 1.1 * cellSize)
                            .overlay(Rectangle().fill(ink.opacity(line)).frame(height: 3), alignment: .bottom)
                    }
                }
            }
            #if !os(tvOS)
            .overlay(
                // The real field, unseen over the cells (`.score-input`): the keyboard's target.
                TextField("", text: Binding(get: { name }, set: { name = HighScores.normaliseName($0) }))
                    .focused($typing)
                    .keyboardType(.asciiCapable)
                    .textInputAutocapitalization(.characters)
                    .autocorrectionDisabled(true)
                    .submitLabel(.done)
                    .onSubmit { commit() }
                    .opacity(0.02)
                    .tint(.clear)
            )
            #endif
            .padding(.top, min(20, max(12, 0.026 * vh)))
            #if os(tvOS)
            let okInk = cell == HighScores.NAME_LENGTH ? gold : Color.white
            #else
            let okInk = gold
            #endif
            Button { commit() } label: {
                Text("OK").font(.game(16, 700)).tracking(0.32).foregroundColor(okInk)
                    .padding(.horizontal, 30).frame(height: 40)
                    .overlay(Capsule().strokeBorder(okInk, lineWidth: 2))
                    .contentShape(Capsule())
            }
            .buttonStyle(OKPress())
            .padding(.top, min(24, max(14, 0.03 * vh)))
        }
    }

    private func board(_ card: HUDModel.RunEnd, _ now: Date) -> some View {
        let size = min(23, max(16, min(0.031 * vh, 0.056 * vw)))
        let ms = now.timeIntervalSince(boardAt) * 1000
        return VStack(alignment: .leading, spacing: 0) {
            Text("LEADERBOARD")
                .font(.game(smallSize, 700)).tracking(0.08 * smallSize)
                .foregroundColor(.white).opacity(0.55)
                .frame(height: 1.5 * smallSize)
                .padding(.bottom, min(14, max(8, 0.02 * vh)))
            VStack(spacing: min(12, max(6, 0.018 * vh))) {
                ForEach(Array(entries.enumerated()), id: \.element.id) { i, row in
                    let you = row.id == card.scoreId
                    let ink = you ? Color(hex: UIPalette.taxiBody) : Color.white.opacity(0.82)
                    HStack(spacing: min(18, max(10, 0.022 * vh))) {
                        Text("\(i + 1).").foregroundColor(you ? Color(hex: UIPalette.taxiBody, 0.7) : .white.opacity(0.4))
                        Text(row.name).tracking(0.06 * size).foregroundColor(ink)
                        Spacer(minLength: 0)
                        Text("$\(Int(row.cash))").font(.game(size, 700, tabular: true)).foregroundColor(ink)
                    }
                    .font(.game(size, 700))
                    .frame(height: 1.2 * size)
                    .modifier(RiseIn(ms: ms - Double(i) * RunEndPace.SCORE_ROW_STRIDE, from: 10, scale: 1, duration: RunEndPace.SCORE_ROW_MS))
                }
            }
        }
    }

    // MARK: The flow

    private func open() {
        guard let next = model.runEnd, next.id != card?.id else { return }
        card = next
        entries = next.scoreEntries
        name = next.scoreName
        stage = .stats
        began = Date()
        skipped = false
        sideOut = false
        hint = nil
        finaleAsked = false
        tap = .skipStats
        let id = next.id
        if let jump = model.runEndOpensAt {
            skipped = true
            tap = .none
            stage = jump == "entry" ? .entry : .board
            sideIn = .distantPast
            boardAt = .distantPast
            if stage == .board { playRetry() }
            return
        }
        let total = RunEndPace.REVEAL_MS + RunEndPace.STATS_AT + RunEndPace.statsDuration(next.stats.count)
        after(total) { if card?.id == id && stage == .stats && tap == .skipStats { awaitReview() } }
    }

    private func openReel() {
        typing = false
        actions.openReel()
    }

    private func close() {
        typing = false
        card = nil
        hint = nil
        tap = .none
    }

    private func after(_ ms: Double, _ run: @escaping () -> Void) {
        DispatchQueue.main.asyncAfter(deadline: .now() + ms / 1000, execute: run)
    }

    /// runend.js `awaitReview`: the stats are up; "Tap to continue" once they have had 420ms.
    private func awaitReview() {
        actions.runEndStatsShown()
        tap = .none
        let needsTap = card?.scoreRank != nil || !entries.isEmpty
        if !needsTap {
            playFinale()
            return
        }
        hint = PadCopy.CONTINUE
        hintAt = Date()
        let id = card?.id
        after(RunEndPace.HOLD_MS) { if card?.id == id && stage == .stats { tap = .review } }
    }

    private func tapped() {
        switch tap {
        case .skipStats:
            skipped = true
            awaitReview()
        case .review:
            tap = .none
            hint = nil
            if card?.scoreRank != nil { swap(.entry) } else { swap(.board) }
        case .retry:
            tap = .none
            actions.playAgain()
        case .none:
            break
        }
    }

    private func swap(_ next: Stage) {
        withAnimation(.cssEaseIn(RunEndPace.SWAP_OUT_MS / 1000)) { sideOut = true }
        after(RunEndPace.SWAP_OUT_MS) {
            stage = next
            sideOut = false
            sideIn = Date()
            if next == .entry {
                #if os(tvOS)
                // Last time's initials take one press; a first name starts on its first letter.
                cell = name.count == HighScores.NAME_LENGTH ? HighScores.NAME_LENGTH : 0
                name = name.padding(toLength: HighScores.NAME_LENGTH, withPad: "A", startingAt: 0)
                #else
                typing = true
                #endif
            } else {
                boardAt = Date()
                after(RunEndPace.boardDuration(entries.count)) { playFinale() }
            }
        }
    }

    #if os(tvOS)
    /// Up and down turn the letter, left and right (or ✕ and ○) move along, and ✕ on OK keeps the name.
    private func dial(_ press: Gamepad.Press) {
        let last = HighScores.NAME_LENGTH
        switch press {
        case .left, .back: cell = max(0, cell - 1)
        case .right: cell = min(last, cell + 1)
        case .cross: if cell == last { commit() } else { cell += 1 }
        case .up, .down:
            guard cell < last else { return }
            let letters = Array("ABCDEFGHIJKLMNOPQRSTUVWXYZ")
            var chars = Array(name.padding(toLength: last, withPad: "A", startingAt: 0))
            let at = letters.firstIndex(of: chars[cell]) ?? 0
            chars[cell] = letters[(at + (press == .down ? 1 : letters.count - 1)) % letters.count]
            name = String(chars)
        }
    }
    #endif

    /// The initials are in: write them to the table, tell the game, show the board.
    private func commit() {
        guard stage == .entry else { return }
        typing = false
        let typed = HighScores.normaliseName(name)
        if let updated = model.onScoreName?(typed) { entries = updated }
        actions.initialsEntered(typed)
        swap(.board)
    }

    private func playFinale() {
        finaleAsked = true
        if !actions.runEndFinale() { playRetry() }
    }

    /// `playRetry` with `tapRetry`: the foot hint becomes the retry label; a tap anywhere plays again.
    private func playRetry() {
        hint = card?.retryLabel ?? "Play again"
        hintAt = Date()
        let id = card?.id
        after(RunEndPace.HOLD_MS) { if card?.id == id { tap = .retry } }
    }
}

/// runend.js `riseIn`: up from `from` px and `scale`, fading in, on the rise curve.
private struct RiseIn: ViewModifier {
    var ms: Double
    var from: CGFloat = 14
    var scale: CGFloat = 0.94
    var duration = 520.0

    func body(content: Content) -> some View {
        let p = CubicBezier.rise(min(1, max(0, ms / duration)))
        content
            .scaleEffect(scale + (1 - scale) * p)
            .offset(y: from * (1 - p))
            .opacity(ms < 0 ? 0 : p)
    }
}

private struct OKPress: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.scaleEffect(configuration.isPressed ? 0.95 : 1)
    }
}
