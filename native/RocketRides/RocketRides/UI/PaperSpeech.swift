// src/game/speech.js's `paper` look and the "Speech" half of src/newspaper.css, the default since 2026-12-28
// (Tyler: "these work; build em"): what anyone says stands on them on a torn scrap of the paper, its tail on
// the talker, the word that matters struck through with a marker. An offer (the one line with answers) is on
// yellow under a masthead, its answers beside the tail; the "!" is a small purple scrap.
//
// `-bubblepaper classic` (the web's `?bubblepaper=classic`) is the glass card in its dock (UI/SpeechView.swift),
// where the story's own cards (`storyFloor`) still are.
import SwiftUI
import UIKit

@MainActor enum Paper {
    nonisolated static let on = UserDefaults.standard.string(forKey: "bubblepaper") != "classic"
    static func covers(_ b: HUDModel.SpeechBubble) -> Bool { on && !b.storyFloor && b.anchor != nil }

    /// `TAIL` in newsprint.js: the tail's tip from the middle of its base, hanging straight down.
    static let TAIL = CGPoint(x: -5, y: 26)
    static let TAIL_AT = 0.42
    static let GAP = 28.0
    static let ANSWERS = CGPoint(x: 22.8, y: -13)
    /// As drawn, not as on the board: these ends are torn rougher than its were.
    static let ANSWER_GAP: CGFloat = 24, ANSWER_H: CGFloat = 44
    static let LONG_LINE = 27
    static let SCRAP = CGSize(width: 26, height: 31)
    static let SCRAP_TAIL = 0.5
    nonisolated static let KERN: CGFloat = 0.3
    /// How long the marker takes across a word once it is typed.
    static let MARK = 0.2

    /// `scrapOf`: the same line is always torn and laid down the same way, on both apps.
    static func scrap(of line: String) -> (seed: UInt32, tilt: Double) {
        var h: UInt32 = 0
        for c in line.unicodeScalars { h = (h * 31 + c.value) % 9973 }
        return (h, [-2, -1, 1, 2][Int(h % 4)])
    }

    /// One stretch of a line in one colour, where it stands on the scrap.
    struct Piece { var text: String; var from: Int; var hl: Bool; var x: CGFloat; var row: Int; var w: CGFloat }
    /// A line laid out on its scrap, whole: the letters type onto it.
    struct Sheet {
        var size: CGSize
        var type: CGFloat
        /// The first row's middle, from the scrap's top, and from one row to the next.
        var first: CGFloat
        var line: CGFloat
        var pieces: [Piece]
        var title: String
        var offer: Bool
        var seed: UInt32
        var tilt: Double
    }

    private static var laid: [String: Sheet] = [:]

    static func width(_ s: String, _ font: UIFont, kern: CGFloat = KERN) -> CGFloat {
        (s as NSString).size(withAttributes: [.font: font, .kern: kern]).width
    }

    static func sheet(_ b: HUDModel.SpeechBubble) -> Sheet {
        let offer = !b.replies.isEmpty
        let key = "\(offer ? b.title : "")\n\(b.line)"
        if let hit = laid[key] { return hit }
        let parsed = Speech.parseLine(b.line, icons: false)
        let chars = Array(parsed.text)
        let long = chars.count > LONG_LINE
        let type: CGFloat = offer ? 36 : long ? 23 : 26
        let font = Press.font(.headline, type)
        // Words, each a run of pieces nothing may break between. A marked phrase is one word, spaces and all.
        var words: [[Piece]] = [[]]
        for run in parsed.runs where run.e > run.s {
            let mark = run.hl && !offer
            var from = run.s
            func put(_ to: Int) {
                guard to > from else { return }
                let text = String(chars[from..<to]).uppercased()
                words[words.count - 1].append(Piece(text: text, from: from, hl: mark, x: 0, row: 0, w: width(text, font) + (mark ? 8 : 0)))
            }
            if !run.hl {
                for i in run.s..<run.e where chars[i] == " " {
                    put(i)
                    from = i + 1
                    if !words[words.count - 1].isEmpty { words.append([]) }
                }
            }
            put(run.e)
        }
        if words.last?.isEmpty == true { words.removeLast() }
        let space = width(" ", font)
        let widths = words.map { $0.reduce(0) { $0 + $1.w } }
        /// The rows' widths when they may be `limit` wide, and the row each word is on.
        func wrap(_ limit: CGFloat) -> (rows: [CGFloat], at: [Int]) {
            var rows: [CGFloat] = [], at: [Int] = []
            for w in widths {
                if let last = rows.last, last + space + w <= limit { rows[rows.count - 1] = last + space + w } else { rows.append(w) }
                at.append(rows.count - 1)
            }
            return (rows, at)
        }
        var limit: CGFloat = long ? 262 : 372
        // Over two rows, the narrowest scrap that needs no third: it is torn to the words (`tear`).
        let rows = wrap(limit).rows.count
        if rows > 1 {
            var narrow = widths.max() ?? 0
            if wrap(narrow).rows.count <= rows { limit = narrow } else {
                while limit - narrow > 1 {
                    let mid = (narrow + limit) / 2
                    if wrap(mid).rows.count > rows { narrow = mid } else { limit = mid }
                }
            }
        }
        let set = wrap(limit)
        let title = offer ? b.title : ""
        let inner = max(set.rows.max() ?? 0, title.isEmpty ? 0 : width(title, Press.font(.name, 13), kern: 0))
        var pieces: [Piece] = []
        var x: CGFloat = 0, row = -1
        for (i, word) in words.enumerated() {
            if set.at[i] != row { row = set.at[i]; x = 14 + (offer ? 0 : (inner - set.rows[row]) / 2) } else { x += space }
            for var p in word { p.x = x; p.row = row; x += p.w; pieces.append(p) }
        }
        let line = type * 1.2
        let head: CGFloat = offer ? 7 + (title.isEmpty ? 0 : 22.5) : 6
        let how = scrap(of: parsed.text)
        let out = Sheet(size: CGSize(width: (inner + 28).rounded(.up), height: (head + line * CGFloat(set.rows.count) + 5).rounded()),
                        type: type, first: head + line / 2, line: line, pieces: pieces, title: title, offer: offer,
                        seed: how.seed, tilt: offer ? -3 : how.tilt)
        if laid.count > 40 { laid.removeAll() }
        laid[key] = out
        return out
    }

    static func answerWidths(_ replies: [String]) -> [CGFloat] {
        replies.map { (width($0.uppercased(), Press.font(.headline, 25)) + 32).rounded() }
    }

    /// `placePaper`: where the scrap stands and where the tail is rooted, with the answers' corner on it.
    static func place(_ b: HUDModel.SpeechBubble, at talker: CGPoint, beside: CGPoint?, _ layout: HUDLayout) -> (box: Speech.Placement, answers: CGPoint) {
        let size = sheet(b).size, safe = layout.safe
        let vw = Double(layout.size.width), vh = Double(layout.size.height), w = Double(size.width), h = Double(size.height)
        var x = Double(talker.x), y = Double(talker.y)
        if !b.replies.isEmpty {
            // The answers have to be on the glass to be tapped, wherever the talker is.
            let widths = answerWidths(b.replies)
            let wide = Double(ANSWERS.x + widths.reduce(0, +) + ANSWER_GAP * CGFloat(widths.count - 1)) + Speech.EDGE
            x = max(safe.left + Speech.EDGE, min(x, vw - safe.right - wide))
            y = max(safe.top + Speech.HUD_TOP, min(y, vh - safe.bottom - Speech.EDGE - Double(ANSWERS.y) - Double(ANSWER_H)))
        }
        let fits = y - GAP - h >= safe.top + Speech.HUD_TOP && y <= vh - safe.bottom && x >= safe.left && x <= vw - safe.right
        if !fits, let beside { x = Double(beside.x); y = Double(beside.y) }
        let box = Speech.placeSpeech(tx: x, ty: y, w, h, vw, vh, safe, beside: true, gap: GAP, tail: TAIL_AT)
        let answers = box.side == "bottom"
            ? CGPoint(x: box.px + Double(TAIL.x + ANSWERS.x), y: box.py + Double(TAIL.y + ANSWERS.y))
            : CGPoint(x: w * TAIL_AT, y: h + Double(TAIL.y + ANSWERS.y))
        return (box, answers)
    }

    /// The "!" scrap over a talker (`placeTag`).
    static func placeScrap(_ at: CGPoint, _ layout: HUDLayout) -> Speech.Placement {
        Speech.placeSpeech(tx: Double(at.x), ty: Double(at.y), Double(SCRAP.width), Double(SCRAP.height), Double(layout.size.width),
                           Double(layout.size.height), layout.safe, tag: true, gap: Double(TAIL.y) * SCRAP_TAIL + 2)
    }

    /// Where a tap on what `b` has up lands, and whether it is waiting at the edge for a talker off screen
    /// (App.swift `tagAt`).
    static func hit(_ b: HUDModel.SpeechBubble, at talker: CGPoint, beside: CGPoint?, _ layout: HUDLayout) -> (rect: CGRect, onScreen: Bool) {
        let p = b.tagOnly ? placeScrap(talker, layout) : place(b, at: talker, beside: beside, layout).box
        let size = b.tagOnly ? SCRAP : sheet(b).size
        return (CGRect(x: p.left, y: p.top, width: Double(size.width), height: Double(size.height)).insetBy(dx: -10, dy: -10), p.onScreen)
    }
}

/// `tornBubble`: a torn sheet with its tail rooted at `root` and turned to `angle`. The tail's fibres go under
/// the sheet and its face over it, so the two read as one torn piece.
struct TornBubble: View {
    var size: CGSize
    var colour: UInt32
    var seed: UInt32
    var dots = false
    var tail: CGFloat = 1
    var root: CGPoint
    var angle: Double

    private struct Splinter: Shape {
        var points: [CGPoint]
        var root: CGPoint, angle: Double, scale: CGFloat
        func path(in r: CGRect) -> Path {
            Path { $0.addLines(points); $0.closeSubpath() }
                .applying(CGAffineTransform(translationX: root.x, y: root.y).rotated(by: CGFloat(angle - .pi / 2)).scaledBy(x: scale, y: scale))
        }
    }
    private static let UNDER = [CGPoint(x: -11, y: -2), CGPoint(x: -5, y: 26), CGPoint(x: 13, y: -2)]
    private static let OVER = [CGPoint(x: -7, y: -3), CGPoint(x: -4.2, y: 18), CGPoint(x: 9, y: -3)]

    var body: some View {
        let b = TornPaper.BLEED
        ZStack(alignment: .topLeading) {
            Splinter(points: TornBubble.UNDER, root: root, angle: angle, scale: tail).fill(Color(hex: Press.torn))
            Image(uiImage: TornPaper.sheet(size.width, size.height, colour, seed, dots: dots, dotsFrom: 0, k: 1))
                .frame(width: size.width + 2 * b, height: size.height + 2 * b)
                .offset(x: -b, y: -b)
            Splinter(points: TornBubble.OVER, root: root, angle: angle, scale: tail).fill(Color(hex: colour))
        }
        .frame(width: size.width, height: size.height, alignment: .topLeading)
        .compositingGroup()
        .shadow(color: .black.opacity(0.42), radius: 3, y: 3)
    }
}

/// The scrap's print: the masthead, the letters said so far and the marker over the words that matter.
private struct PaperType: View {
    var sheet: Paper.Sheet
    var shown: Int
    /// 0...1 across a marked phrase, by the character it ends on.
    var marked: (Int) -> Double

    var body: some View {
        let font = Press.font(.headline, sheet.type)
        Canvas { c, _ in
            let ink = Color(hex: Press.ink)
            if !sheet.title.isEmpty {
                c.draw(Text(sheet.title).font(Font(Press.font(.name, 13))).foregroundColor(ink), at: CGPoint(x: 14, y: 14), anchor: .leading)
                c.fill(Path(CGRect(x: 14, y: 23, width: sheet.size.width - 28, height: 1.5)), with: .color(ink))
            }
            func middle(_ p: Paper.Piece) -> CGFloat { sheet.first + sheet.line * CGFloat(p.row) }
            for p in sheet.pieces where p.hl {
                let across = marked(p.from + p.text.count)
                if across > 0 {
                    c.fill(Path(CGRect(x: p.x, y: middle(p) - font.lineHeight / 2, width: p.w * across, height: font.lineHeight)), with: .color(Color(hex: Press.yellow)))
                }
            }
            for p in sheet.pieces where shown > p.from {
                let said = String(p.text.prefix(shown - p.from))
                c.draw(Text(said).font(Font(font)).kerning(Paper.KERN).foregroundColor(ink), at: CGPoint(x: p.x + (p.hl ? 4 : 0), y: middle(p)), anchor: .leading)
            }
        }
        .frame(width: sheet.size.width, height: sheet.size.height)
    }
}

/// One line on its scrap, standing on its talker, with the answers to it.
struct PaperCard: View {
    var channel: HUDModel.SpeechChannel
    var bubble: HUDModel.SpeechBubble
    @ObservedObject var anchors: AnchorLive
    var layout: HUDLayout
    /// Characters said, and seconds since the line went up; `finished` is all of it at once.
    var shown: Int
    var t: Double
    var times: [Double]
    var finished: Bool
    var open: Bool
    /// Let go of by the game: pulled off, rather than not down yet.
    var closing: Bool
    var onReply: (Int) -> Void

    private static let SLAP = Animation.timingCurve(0.3, 1.5, 0.5, 1, duration: 0.24)

    var body: some View {
        let sheet = Paper.sheet(bubble), size = sheet.size
        let at = Paper.place(bubble, at: anchors.points[channel] ?? bubble.anchor ?? .zero, beside: anchors.beside[channel], layout)
        let root = CGPoint(x: at.box.px, y: at.box.py)
        let pivot = UnitPoint(x: root.x / size.width, y: root.y / size.height)
        ZStack(alignment: .topLeading) {
            ZStack(alignment: .topLeading) {
                TornBubble(size: size, colour: sheet.offer ? Press.yellow : Press.paper, seed: sheet.seed, dots: sheet.offer, root: root, angle: at.box.angle)
                PaperType(sheet: sheet, shown: shown, marked: marked)
            }
            .frame(width: size.width, height: size.height, alignment: .topLeading)
            // Slapped down, as the shift's strips are, and pulled off.
            .scaleEffect(open ? 1 : closing ? 0.9 : 1.45, anchor: pivot)
            .rotationEffect(.degrees(sheet.tilt + (open ? 0 : closing ? 5 : -9)), anchor: pivot)
            .animation(open ? PaperCard.SLAP : closing ? .cssEase(0.16) : nil, value: open)
            .opacity(open ? 1 : 0)
            .animation(open ? .cssEase(0.08) : closing ? .cssEase(0.16) : nil, value: open)
            if !bubble.replies.isEmpty { answers.offset(x: at.answers.x, y: at.answers.y) }
        }
        .frame(width: size.width, height: size.height, alignment: .topLeading)
        .position(x: at.box.left + size.width / 2, y: at.box.top + size.height / 2)
        // Only its answers take a tap: one on a line alone is a tap on whatever dismisses it, below.
        .allowsHitTesting(!bubble.replies.isEmpty)
    }

    private func marked(_ end: Int) -> Double {
        if finished { return 1 }
        guard end > 0, end <= times.count else { return 0 }
        return max(0, min(1, (t - times[end - 1]) / Paper.MARK))
    }

    /// "Yep" and "Nope": in a row by the tail, once the question is out.
    private var answers: some View {
        let up = shown >= times.count
        return HStack(spacing: Paper.ANSWER_GAP) {
            ForEach(Array(bubble.replies.enumerated()), id: \.offset) { i, reply in
                answer(i, reply)
                    .rotationEffect(.degrees(i == 0 ? -2 : 2))
                    .opacity(up && open ? 1 : 0)
                    .scaleEffect(up ? 1 : 0.6)
                    .animation(.pop(Speech.REPLY_POP_MS / 1000).delay(Double(i) * Speech.REPLY_STAGGER / 1000), value: up)
            }
        }
        .fixedSize()
        .allowsHitTesting(up)
    }

    @ViewBuilder private func answer(_ i: Int, _ reply: String) -> some View {
        let size = CGSize(width: Paper.answerWidths([reply])[0], height: Paper.ANSWER_H), b = TornPaper.BLEED
        let scrap = ZStack {
            Image(uiImage: TornPaper.sheet(size.width, size.height, i == 0 ? Press.green : Press.paper, UInt32(11 + 3 * i), dots: false, k: 1))
                .frame(width: size.width + 2 * b, height: size.height + 2 * b)
                .shadow(color: .black.opacity(0.42), radius: 3, y: 3)
            Text(reply.uppercased()).font(Font(Press.font(.headline, 25))).kerning(Paper.KERN).foregroundColor(Color(hex: Press.ink)).fixedSize()
        }
        .frame(width: size.width, height: size.height)
        #if os(tvOS)
        HStack(spacing: 8) {
            PadBadge(face: i == 0 ? .confirm : .back, size: 34)
            scrap
        }
        #else
        Button { onReply(i) } label: { scrap.contentShape(Rectangle().inset(by: -8)) }
            .buttonStyle(ReplyPress())
        #endif
    }
}

/// `tornMark` in newsprint.js: the event marker's scrap, one outline with the tail part of it, and the white
/// fibres that same outline grown, so the rim follows the purple all the way round (the board's "light tear",
/// Tyler's pick, 2026-12-29). The numbers are newsprint.js's `MARK`.
struct EventMark: View {
    var colour: UInt32
    var root: CGPoint
    var angle: Double

    private static let W = 26.0, H = 31.0
    /// Each side clockwise from the top left: its points, and the ones the tail takes the place of.
    private static let SIDES: [(pts: [(Double, Double)], cut: ClosedRange<Int>)] = [
        ([(0.3, 0.6), (8.6, -0.5), (17.2, 0.5)], 1...2),
        ([(25.8, -0.3), (25.2, 7.4), (26.3, 15.2), (25.4, 23.2)], 2...2),
        ([(26, 30.6), (17.6, 31), (8.6, 30.4)], 1...2),
        ([(0.1, 31.1), (0.8, 23), (-0.4, 15.4), (0.6, 7.8)], 2...2),
    ]
    private static let BASE = (4.6, 4.4, 0.6)
    private static let TIP = (-2.0, 10.0)
    private static let GROW = [2.8, 2.5, 3, 2.6, 3.1]

    /// `markOutline`.
    static func outline(_ x: Double, _ y: Double, _ angle: Double) -> [(Double, Double)] {
        let side = y >= H ? 2 : y <= 0 ? 0 : x >= W ? 1 : 3
        let t: (Double, Double) = [(1, 0), (0, 1), (-1, 0), (0, -1)][side]
        let c = cos(angle - .pi / 2), s = sin(angle - .pi / 2)
        let tail: [(Double, Double)] = [
            (x - t.0 * BASE.0, y - t.1 * BASE.0),
            (x + TIP.0 * c - TIP.1 * s, y + TIP.0 * s + TIP.1 * c),
            (x + t.0 * BASE.1 - t.1 * BASE.2, y + t.1 * BASE.1 + t.0 * BASE.2),
        ]
        var out: [(Double, Double)] = []
        for (i, sd) in SIDES.enumerated() {
            if i != side { out += sd.pts; continue }
            out += sd.pts[..<sd.cut.lowerBound]
            out += tail
            out += sd.pts[(sd.cut.upperBound + 1)...]
        }
        return out
    }

    /// `growOutline`.
    static func grow(_ p: [(Double, Double)], _ ds: [Double]) -> [(Double, Double)] {
        let n = p.count
        func nrm(_ ux: Double, _ uy: Double) -> (Double, Double) { let l = hypot(ux, uy); return (uy / l, -ux / l) }
        return (0..<n).map { i in
            let a = p[(i + n - 1) % n], q = p[i], b = p[(i + 1) % n]
            let n1 = nrm(q.0 - a.0, q.1 - a.1), n2 = nrm(b.0 - q.0, b.1 - q.1)
            let d = ds[i % ds.count]
            let m = min(d / (1 + n1.0 * n2.0 + n1.1 * n2.1), d * 1.25)
            return (q.0 + (n1.0 + n2.0) * m, q.1 + (n1.1 + n2.1) * m)
        }
    }

    private static func path(_ p: [(Double, Double)]) -> Path {
        Path { $0.addLines(p.map { CGPoint(x: $0.0, y: $0.1) }); $0.closeSubpath() }
    }

    var body: some View {
        let face = EventMark.outline(Double(root.x), Double(root.y), angle)
        ZStack(alignment: .topLeading) {
            EventMark.path(EventMark.grow(face, EventMark.GROW)).fill(Color(hex: Press.torn))
            EventMark.path(face).fill(Color(hex: colour))
        }
        .frame(width: EventMark.W, height: EventMark.H, alignment: .topLeading)
        .compositingGroup()
        .shadow(color: .black.opacity(0.42), radius: 3, y: 3)
    }
}

/// `.tag-quest` on paper: a white "!" on a small purple scrap, over whoever has an offer.
struct PaperTag: View {
    var channel: HUDModel.SpeechChannel
    var fallback: CGPoint
    @ObservedObject var anchors: AnchorLive
    var quest: Bool
    var layout: HUDLayout
    var open: Bool

    var body: some View {
        let size = Paper.SCRAP
        let place = Paper.placeScrap(anchors.points[channel] ?? fallback, layout)
        let root = CGPoint(x: place.px, y: place.py)
        ZStack {
            EventMark(colour: 0xA64DFF, root: root, angle: place.angle)
            Text(quest ? "!" : "...").font(Font(Press.font(.headline, 23))).foregroundColor(Color(hex: Press.torn)).fixedSize()
        }
        .frame(width: size.width, height: size.height)
        .rotationEffect(.degrees(4))
        .scaleEffect(open ? 1 : 0.5, anchor: UnitPoint(x: root.x / size.width, y: root.y / size.height))
        .opacity(open ? 1 : 0)
        .animation(open ? .pop(0.26) : .cssEase(0.2), value: open)
        .position(x: place.left + size.width / 2, y: place.top + size.height / 2)
    }
}
