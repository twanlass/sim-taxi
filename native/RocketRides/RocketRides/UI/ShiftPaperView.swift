// src/game/shiftpaper.js and `#shift-bar.is-paper` in src/newspaper.css: a timed shift's seconds and its fares as
// a scrap of the front page, top centre (Tyler, 2026-12-28, off the design canvas). Colour says what words
// used to: the time in a red box from 20 s when the quota is short, the count red under the alarm clock and in a
// green box once the quota is in. The clock comes every shift, with a green wedge when the quota is in. One head stands for the count whatever a fare's size.
//
// `-shiftpaper classic` (the web's `?shiftpaper=classic`) is the number and the checker strip
// (UI/ShiftMeterView.swift). The moods and the clock are that view's own.
import SwiftUI

enum ShiftPaper {
    /// The old black start screen flies its bar into the HUD's, so it keeps the checkers.
    static let on = UserDefaults.standard.string(forKey: "shiftpaper") != "classic"
        && UserDefaults.standard.string(forKey: "shiftstrips") != "classic"
}

struct ShiftPaperView: View {
    var bar: HUDModel.ShiftBarState
    var live: ShiftMeterLive

    /// The time's box: fixed, so the page does not breathe with every second.
    private static let TIME: CGFloat = 56, LEFT: CGFloat = 47
    @State private var landed = PaperKnock()
    @Environment(\.accessibilityReduceMotion) private var still

    var body: some View {
        // An off-duty event on a clock has the shift's page, with its own count and mark for the riders'.
        let event = bar.timer
        let off = bar.breakSecs > 0 && event == nil
        let secs = event == nil ? bar.clock : bar.timerSecs
        let spent = event != nil && bar.timerSpent
        let (done, goal) = event == nil ? (bar.done, bar.quota) : (bar.timerDone, bar.timerGoal)
        // Over and short, the time stays boxed in red.
        let mood = off ? ShiftMeter.Mood.none : spent && done < goal ? .warn : ShiftMeter.mood(secs.map(Double.init), done, goal)
        let up = !off && !spent && ShiftMeter.clockUp(secs.map(Double.init))
        let ink = Color(hex: Press.ink)
        HStack(spacing: 0) {
            if mood == .none {
                // Words alone before the first clock and through an event, which has its own in them.
                line(off ? bar.event ?? "Next shift in" : "Shift \(bar.shift)", 22)
                if off && bar.event == nil {
                    line(ShiftPaperView.mmss(bar.breakSecs), 22).frame(width: ShiftPaperView.LEFT, height: 27)
                        .background(Color(hex: Press.yellow)).padding(.leading, 6)
                }
            } else {
                PaperTime(text: ShiftPaperView.mmss(secs ?? 0), mood: mood, up: up, live: live, still: still)
                    .frame(width: ShiftPaperView.TIME, height: 27)
                    .overlay {
                        // `scale: 0.75`, and the margin that lifts it: its bells stand up over the page's edge.
                        if up { ShiftClockView3D(live: live, still: still, made: mood == .made).scaleEffect(0.75).offset(y: -12) }
                    }
                    .zIndex(1)
                Rectangle().fill(ink).frame(width: 1.5, height: 25).padding(.leading, 7).padding(.trailing, 8)
                    .opacity(up ? 0 : 1)
                Group { if event == nil { PaperRider() } else { PaperMark(mark: bar.timerMark) } }.padding(.trailing, 1)
                line("\(done)/\(goal)", 26, mood == .alarm ? Press.red : Press.ink)
                    .padding(.horizontal, 3).frame(height: 27)
                    .background(mood == .made ? Color(hex: Press.green) : .clear)
                    .modifier(Knocking(knock: landed, still: still))
            }
        }
        .padding(.horizontal, mood == .none ? 15 : 9)
        .frame(height: 33).padding(.top, 7)
        .background { page }
        .rotationEffect(.degrees(-0.8))
        .frame(height: 41, alignment: .top)
        .fixedSize()
        // The picture is made well before the clock is due, so it is there when it is wanted.
        .onAppear { if mood != .none && mood != .calm { ShiftClockSheet.load() } }
        .onChange(of: mood) { now in if now != .none && now != .calm { ShiftClockSheet.load() } }
        // A drop-off lands on the page; a new shift's count is just there.
        .onChange(of: bar.done) { [bar] now in
            if now > bar.done && !off { landed = PaperKnock(at: Date(), from: 1.45, secs: 0.42) }
        }
        .onChange(of: bar.timerDone) { [bar] now in
            if bar.timer != nil && now > bar.timerDone { landed = PaperKnock(at: Date(), from: 1.45, secs: 0.42) }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(event.map { "\($0): \(done) of \(goal), \(secs ?? 0) seconds left" } ?? (off ? "Off duty: shift \(bar.shift) in \(bar.breakSecs) seconds" : "Shift \(bar.shift): \(bar.done) of \(bar.quota) fares"))
    }

    /// The sheet, the one folded under it, and the rule along the top.
    private var page: some View {
        ZStack(alignment: .top) {
            RoundedRectangle(cornerRadius: 1.5).fill(Color(hex: Press.fold)).padding(.leading, 3).offset(x: 1, y: 4)
            RoundedRectangle(cornerRadius: 1.5).fill(Color(hex: Press.paper))
            Rectangle().fill(Color(hex: Press.ink)).frame(height: 2.4).padding(.horizontal, 7).padding(.top, 3.8)
        }
        .compositingGroup()
        .shadow(color: .black.opacity(0.45), radius: 2, y: 2)
    }

    static func mmss(_ secs: Int) -> String { "\(secs / 60):\(secs % 60 < 10 ? "0" : "")\(secs % 60)" }
}

/// One stretch of the headline.
private func line(_ text: String, _ size: CGFloat, _ colour: UInt32 = Press.ink) -> some View {
    Text(text.uppercased()).font(Font(Press.font(.headline, size))).kerning(0.4).foregroundColor(Color(hex: colour)).fixedSize()
}

/// The seconds: boxed in red when they are short, knocked on every tick, and shaken loose just before the clock.
private struct PaperTime: View {
    var text: String
    var mood: ShiftMeter.Mood
    var up: Bool
    @ObservedObject var live: ShiftMeterLive
    var still: Bool
    @State private var tick = PaperKnock()

    var body: some View {
        let loose = still ? 0 : ShiftMeter.looseness(live.left)
        line(text, 26, mood == .warn ? Press.torn : Press.ink)
            .modifier(Knocking(knock: tick, still: still))
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(mood == .warn ? Color(hex: Press.red) : .clear)
            .scaleEffect(1 + 0.5 * loose * loose)
            .rotationEffect(.degrees(loose * 9 * sin(live.left * 70)))
            .offset(x: loose * 2.5 * sin(live.left * 90))
            .opacity(up ? 0 : 1)
            .onChange(of: text) { _ in if mood == .warn { tick = PaperKnock(at: Date(), from: 1.16, secs: 0.45) } }
    }
}

/// `knock`: in at `from` times its size, and settling over `secs`.
private struct PaperKnock: Equatable {
    var at = Date.distantPast, from = 1.0, secs = 0.45
}
private struct Knocking: ViewModifier {
    var knock: PaperKnock
    var still: Bool
    @State private var running = false

    func body(content: Content) -> some View {
        TimelineView(.animation(paused: still || !running)) { ctx in
            let p = min(1, max(0, ctx.date.timeIntervalSince(knock.at) / knock.secs))
            content.scaleEffect(still || !running ? 1 : 1 + (knock.from - 1) * (1 - CubicBezier.rise(p)))
        }
        .task(id: knock) {
            guard knock.from != 1 else { return }
            running = true
            try? await Task.sleep(nanoseconds: UInt64(knock.secs * 1e9) + 50_000_000)
            if !Task.isCancelled { running = false }
        }
    }
}

/// What an off-duty event counts, in the rider's own box and ink line: a letter of its word (shiftpaper.js `eventMark`).
private struct PaperMark: View {
    var mark: String
    private static let CAP: CGFloat = 20
    private struct Letter: Shape {
        var glyph: LetterGlyph
        func path(in r: CGRect) -> Path {
            var p = Path()
            for ring in glyph.contours {
                p.addLines(ring.map { CGPoint(x: r.midX + CGFloat($0.x - glyph.w / 2) * PaperMark.CAP, y: r.midY + CGFloat(0.5 - $0.y) * PaperMark.CAP) })
                p.closeSubpath()
            }
            return p
        }
    }
    var body: some View {
        ZStack {
            if let glyph = OpeningData.shared.letterGlyphs[mark] {
                // The ink under the white, so the line stands outside the letter.
                Letter(glyph: glyph).stroke(Color(hex: Press.ink), style: StrokeStyle(lineWidth: 2.6, lineJoin: .round))
                // palette.js `huntLetter`.
                Letter(glyph: glyph).fill(Color.white, style: FillStyle(eoFill: true))
            }
        }
        .frame(width: 22, height: 26)
    }
}

/// The rider's head and shoulders, in the board's own shape: 22 x 26 with the ink line round it.
private struct PaperRider: View {
    private struct Bust: Shape {
        func path(in r: CGRect) -> Path {
            Path { p in
                p.addEllipse(in: CGRect(x: r.midX - 5.4, y: r.midY - 10.4, width: 10.8, height: 10.8))
                func at(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: r.midX + x, y: r.midY + y) }
                p.move(to: at(-9.5, 11))
                p.addCurve(to: at(0, 1.5), control1: at(-9.5, 4), control2: at(-5, 1.5))
                p.addCurve(to: at(9.5, 11), control1: at(5, 1.5), control2: at(9.5, 4))
                p.closeSubpath()
            }
        }
    }
    var body: some View {
        ZStack {
            Bust().fill(Color(hex: Press.green))
            Bust().stroke(Color(hex: Press.ink), style: StrokeStyle(lineWidth: 2.6, lineJoin: .round))
        }
        .frame(width: 22, height: 26)
    }
}
