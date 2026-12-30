// game/letterword.js and `#letter-word` in src/newspaper.css: the letter hunt's word under the shift bar, one torn
// scrap a letter, faint until its letter is in the cab and slapped down as it is. The whole word jumps along its
// length. How long the row stays after the event is OffDuty.swift's.
import SwiftUI

struct LetterWordView: View {
    var row: LetterWordRow

    static let W: CGFloat = 34, H: CGFloat = 40
    fileprivate struct Look { var paper: UInt32, ink: UInt32, turn: Double, name = false }
    fileprivate static let LOOKS = [
        Look(paper: Press.yellow, ink: Press.ink, turn: -5), Look(paper: Press.ink, ink: Press.torn, turn: 4, name: true),
        Look(paper: Press.paper, ink: Press.ink, turn: -3), Look(paper: Press.red, ink: Press.torn, turn: 5),
        Look(paper: Press.paper, ink: Press.red, turn: -4, name: true), Look(paper: Press.yellow, ink: Press.ink, turn: 3),
    ]

    var body: some View {
        HStack(spacing: 4) {
            ForEach(Array(HUNT_WORD.enumerated()), id: \.offset) { n, ch in
                Scrap(n: n, letter: String(ch), look: LetterWordView.LOOKS[n % LetterWordView.LOOKS.count], got: row.got[n], whole: row.whole)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(HUNT_WORD): \(row.got.filter { $0 }.count) of \(row.got.count) letters")
    }
}

private struct Scrap: View {
    var n: Int
    var letter: String
    var look: LetterWordView.Look
    var got: Bool
    var whole: Bool
    @State private var up = false
    /// The slap: how far over its size and its angle it still is.
    @State private var slap = 0.0
    @State private var hop: CGFloat = 0
    @Environment(\.accessibilityReduceMotion) private var still

    var body: some View {
        let w = LetterWordView.W, h = LetterWordView.H, b = TornPaper.BLEED
        ZStack {
            Image(uiImage: TornPaper.sheet(w, h, look.paper, UInt32(400 + n * 7), dots: false, k: 1))
                .resizable().frame(width: w + 2 * b, height: h + 2 * b)
                .shadow(color: .black.opacity(0.45), radius: 1.5, y: 2)
            Text(letter).font(Font(Press.font(look.name ? .name : .headline, look.name ? 30 : 31)))
                .foregroundColor(Color(hex: look.ink)).fixedSize()
        }
        .frame(width: w, height: h)
        .rotationEffect(.degrees(look.turn - 24 * slap))
        .scaleEffect((up ? (got ? 1 : 0.88) : 0.3) + 1.3 * slap)
        .opacity(up ? (got ? 1 : 0.65) : 0)
        .offset(y: hop)
        .onAppear {
            if still { up = true } else { withAnimation(.pop(0.3).delay(Double(n) * 0.045)) { up = true } }
        }
        .onChange(of: got) { now in
            if !now || still { return }
            slap = 1
            withAnimation(.pop(0.34)) { slap = 0 }
        }
        .task(id: whole) {
            if !whole || still { return }
            try? await Task.sleep(nanoseconds: UInt64(n) * 70_000_000)
            for _ in 0..<3 {
                if Task.isCancelled { break }
                withAnimation(.easeInOut(duration: 0.17)) { hop = -11 }
                try? await Task.sleep(nanoseconds: 170_000_000)
                withAnimation(.easeInOut(duration: 0.25)) { hop = 0 }
                try? await Task.sleep(nanoseconds: 250_000_000)
            }
        }
    }
}
