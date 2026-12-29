// src/game/speech.js: whoever is talking. On the default path a line is a torn scrap of the paper standing
// on its talker (UI/PaperSpeech.swift). This file has the bubble's roots and typewriter, and the look the
// story's own cards keep (and everyone's under `-bubblepaper classic`): a white liquid-glass card docked in
// one slot low in the frame (`speech-docked speech-style-white speech-glass speech-liquid`), with a small tag
// pinned over whoever is talking.
import SwiftUI
import UIKit

/// `.speech-text`: the line, laid out whole from the first frame (so the card never reflows) and
/// revealed a character at a time. Highlights are yellow with a 3.5px ink outline under the fill.
final class SpeechTextUIView: UIView {
    static let SIZE: CGFloat = 15.5
    static let LINE: CGFloat = 15.5 * 1.2
    static let CAP: CGFloat = 15.5 * 0.7
    static let HL: UInt32 = 0xFFC93C
    /// Room under the last baseline for the descenders. The box is trimmed to the baseline (the
    /// web's `text-box: trim-both`), but a layer clips what it draws to its bounds, which cut the
    /// tail off every "y" ("Hey!" read "Heu!"): the view is this much taller, and the card takes
    /// it back with a negative padding, so the layout is unchanged.
    static let DESCENT: CGFloat = ceil(-GameFont.ui(15.5, 700).descender) + 2
    /// Room round the other three sides for a highlight's outline: the 3.5pt stroke reaches 1.75pt
    /// past the glyph, and the box is trimmed to the cap height and the ink's own width, so the
    /// layer cut the outline off flat over "Taxi" (Tyler, 2026-12-23: "Taxi text is cut off in the
    /// bubble"). Same trick as DESCENT: the view is this much bigger, the card takes it back.
    static let PAD: CGFloat = 3

    var parsed: (text: String, runs: [Speech.Run]) = ("", []) { didSet { rebuild() } }
    var shown = 0 { didSet { if shown != oldValue { rebuild() } } }
    var maxWidth: CGFloat = 268 { didSet { if maxWidth != oldValue { invalidateIntrinsicContentSize() } } }
    var ink = UIColor(hex: UIPalette.ink)
    private var fills = NSAttributedString()
    private var strokes = NSAttributedString()
    private var hasStroke = false

    override init(frame: CGRect) {
        super.init(frame: frame)
        isOpaque = false
        backgroundColor = .clear
        contentMode = .redraw
        clipsToBounds = false
    }
    required init?(coder: NSCoder) { fatalError() }

    private func rebuild() {
        let font = GameFont.ui(SpeechTextUIView.SIZE, 700)
        let para = NSMutableParagraphStyle()
        para.minimumLineHeight = SpeechTextUIView.LINE
        para.maximumLineHeight = SpeechTextUIView.LINE
        para.lineBreakMode = .byWordWrapping
        let fill = NSMutableAttributedString()
        let stroke = NSMutableAttributedString()
        let chars = Array(parsed.text)
        hasStroke = false
        for run in parsed.runs where run.e > run.s {
            for i in run.s..<min(run.e, chars.count) {
                let said = i < shown
                var piece = String(chars[i])
                var attrs: [NSAttributedString.Key: Any] = [.font: font, .paragraphStyle: para, .kern: 0.155]
                var under = attrs
                if run.icon != nil {
                    // The inline icon: 1.5em wide, sitting on the baseline (`.speech-icon img`).
                    let pic = NSTextAttachment()
                    pic.image = said ? UIImage(named: "inline-" + (run.icon ?? "")) : nil
                    pic.bounds = CGRect(x: 0, y: -4, width: 31, height: 19)
                    let a = NSMutableAttributedString(attachment: pic)
                    a.addAttributes([.paragraphStyle: para], range: NSRange(location: 0, length: a.length))
                    fill.append(a)
                    let blank = NSTextAttachment()
                    blank.bounds = pic.bounds
                    let b = NSMutableAttributedString(attachment: blank)
                    b.addAttributes([.paragraphStyle: para], range: NSRange(location: 0, length: b.length))
                    stroke.append(b)
                    continue
                }
                if piece == "\u{FFFC}" { piece = " " }
                attrs[.foregroundColor] = !said ? UIColor.clear : run.hl ? UIColor(hex: SpeechTextUIView.HL) : ink
                under[.foregroundColor] = UIColor.clear
                if run.hl && said {
                    hasStroke = true
                    under[.strokeColor] = UIColor(hex: UIPalette.ink)
                    under[.strokeWidth] = 3.5 / SpeechTextUIView.SIZE * 100
                    under[.foregroundColor] = nil
                }
                fill.append(NSAttributedString(string: piece, attributes: attrs))
                stroke.append(NSAttributedString(string: piece, attributes: under))
            }
        }
        fills = fill
        strokes = stroke
        invalidateIntrinsicContentSize()
        setNeedsDisplay()
    }

    private func measure() -> CGSize {
        let box = fills.boundingRect(with: CGSize(width: maxWidth, height: 10_000), options: [.usesLineFragmentOrigin], context: nil)
        let lines = max(1, Int((box.height / SpeechTextUIView.LINE).rounded()))
        // `text-box: trim-both cap alphabetic`: from the first line's cap height to the last baseline.
        return CGSize(width: ceil(box.width) + 2 * SpeechTextUIView.PAD,
                      height: SpeechTextUIView.PAD + SpeechTextUIView.CAP + CGFloat(lines - 1) * SpeechTextUIView.LINE + SpeechTextUIView.DESCENT)
    }

    override var intrinsicContentSize: CGSize { measure() }
    override func sizeThatFits(_ size: CGSize) -> CGSize { measure() }

    override func draw(_ rect: CGRect) {
        // A fixed line height puts the baseline `LINE - descent` under the line's top.
        let font = GameFont.ui(SpeechTextUIView.SIZE, 700)
        let baseline = SpeechTextUIView.LINE + font.descender
        let box = CGRect(x: SpeechTextUIView.PAD, y: SpeechTextUIView.PAD + SpeechTextUIView.CAP - baseline, width: maxWidth + 2, height: 10_000)
        if hasStroke {
            UIGraphicsGetCurrentContext()?.setLineJoin(.round)
            strokes.draw(with: box, options: [.usesLineFragmentOrigin], context: nil)
        }
        fills.draw(with: box, options: [.usesLineFragmentOrigin], context: nil)
    }
}

struct SpeechText: UIViewRepresentable {
    var parsed: (text: String, runs: [Speech.Run])
    var shown: Int
    var maxWidth: CGFloat
    var ink: UIColor = UIColor(hex: UIPalette.ink)

    func makeUIView(context: Context) -> SpeechTextUIView {
        let v = SpeechTextUIView(frame: .zero)
        v.setContentHuggingPriority(.required, for: .horizontal)
        v.setContentHuggingPriority(.required, for: .vertical)
        v.setContentCompressionResistancePriority(.required, for: .horizontal)
        v.setContentCompressionResistancePriority(.required, for: .vertical)
        return v
    }
    func updateUIView(_ v: SpeechTextUIView, context: Context) {
        v.ink = ink
        v.maxWidth = maxWidth
        if v.parsed.text != parsed.text || v.parsed.runs != parsed.runs { v.parsed = parsed }
        v.shown = shown
    }
}

/// `.speech-card` in the white liquid style: 14px corners, 13/16 of padding (the 1px rim included),
/// the title in small caps over the line, `media` above them when the card carries a picture.
struct SpeechCard<Media: View>: View {
    var title: String
    var parsed: (text: String, runs: [Speech.Run])
    var shown: Int
    var maxWidth: CGFloat = 300
    var centred = false
    @ViewBuilder var media: () -> Media

    var body: some View {
        VStack(alignment: centred ? .center : .leading, spacing: 6.5) {
            media()
            if !title.isEmpty {
                // Trimmed to the cap height: 7.35 of a 13.4 line box whose baseline is 10.33 down.
                Text(title.uppercased())
                    .font(.game(10.5, 600)).tracking(0.105)
                    .foregroundColor(Color(rgb: 16, 18, 26, 0.58))
                    .fixedSize()
                    .offset(y: -2.98)
                    .frame(height: 7.35, alignment: .top)
            }
            if !parsed.text.isEmpty {
                SpeechText(parsed: parsed, shown: shown, maxWidth: maxWidth - 32)
                    .fixedSize()
                    .padding(.bottom, -SpeechTextUIView.DESCENT)
                    .padding(.top, -SpeechTextUIView.PAD)
                    .padding(.horizontal, -SpeechTextUIView.PAD)
            }
        }
        .padding(.vertical, 13)
        .padding(.horizontal, 16)
        .background(LiquidGlass(cornerRadius: 14))
    }
}

extension SpeechCard where Media == EmptyView {
    init(title: String, parsed: (text: String, runs: [Speech.Run]), shown: Int, maxWidth: CGFloat = 300) {
        self.init(title: title, parsed: parsed, shown: shown, maxWidth: maxWidth, media: { EmptyView() })
    }
}

/// `.speech-style-white.speech-liquid .speech-card`: the city blurred behind 58% white, a bright
/// rim that catches the light at two corners, a soft shadow underneath.
struct LiquidGlass: View {
    var cornerRadius: CGFloat

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: cornerRadius, style: .circular)
        ZStack {
            OuterShadow(color: Color(rgb: 16, 18, 26, 0.24), blur: 20, y: 6, cornerRadius: cornerRadius)
            shape.fill(.ultraThinMaterial).environment(\.colorScheme, .light)
            shape.fill(Color.white.opacity(0.58))
            shape.strokeBorder(LinearGradient(stops: [
                .init(color: .white.opacity(0.95), location: 0), .init(color: .white.opacity(0.2), location: 0.3),
                .init(color: .white.opacity(0.12), location: 0.65), .init(color: .white.opacity(0.55), location: 1),
            ], startPoint: .topLeading, endPoint: .bottomTrailing), lineWidth: 1)
        }
    }
}

/// A tag that follows its talker through `AnchorLive`, so a moving camera redraws the tag alone.
private struct LiveTag: View {
    var channel: HUDModel.SpeechChannel
    var fallback: CGPoint
    @ObservedObject var anchors: AnchorLive
    var quest: Bool
    var layout: HUDLayout
    var open: Bool

    var body: some View {
        SpeechTag(anchor: anchors.points[channel] ?? fallback, quest: quest, layout: layout, open: open)
    }
}

/// speech.js `show`'s `perch` (`.speech-perched`): the docked card stood on its talker instead, its
/// pointer on them — above the point over the marker when that fits on the glass, else beside the
/// channel's lower `beside` point (Tyler, 2026-12-22: "put the actual speech bubble on the marker").
/// No tag. Placed off the finished line's size, which the web measures from the card and this
/// measures from the text view the card lays out (`SpeechCard`: 16/13 padding around it).
private struct PerchedCard: View {
    var channel: HUDModel.SpeechChannel
    var fallback: CGPoint
    @ObservedObject var anchors: AnchorLive
    var title: String
    var parsed: (text: String, runs: [Speech.Run])
    var shown: Int
    var layout: HUDLayout
    var open: Bool

    private static func cardSize(_ title: String, _ parsed: (text: String, runs: [Speech.Run])) -> CGSize {
        let v = SpeechTextUIView(frame: .zero)
        v.maxWidth = 300 - 32
        v.parsed = parsed
        v.shown = parsed.text.count
        let text = v.intrinsicContentSize
        let titleH: CGFloat = title.isEmpty ? 0 : 7.35 + 6.5
        return CGSize(width: text.width - 2 * SpeechTextUIView.PAD + 32,
                      height: text.height - SpeechTextUIView.DESCENT - SpeechTextUIView.PAD + titleH + 26)
    }

    var body: some View {
        let size = PerchedCard.cardSize(title, parsed)
        let vw = layout.size.width, vh = layout.size.height, safe = layout.safe
        var at = anchors.points[channel] ?? fallback
        let fits = at.y - Speech.POINTER_GAP - size.height >= safe.top + Speech.HUD_TOP && at.y <= vh - safe.bottom
            && at.x >= safe.left && at.x <= vw - safe.right
        if !fits, let low = anchors.beside[channel] { at = low }
        let place = Speech.placeSpeech(tx: at.x, ty: at.y, size.width, size.height, vw, vh, safe, beside: true)
        return ZStack(alignment: .topLeading) {
            // `.speech-glass.speech-perched .speech-pointer`: the glass's white, from the card's edge.
            TagPointer()
                .fill(Color.white.opacity(0.82))
                .frame(width: 11.4, height: Speech.POINTER_H)
                .offset(y: Speech.POINTER_H / 2 - Speech.POINTER_SINK)
                .rotationEffect(.radians(place.angle - .pi / 2), anchor: .center)
                .position(x: place.px, y: place.py)
            SpeechCard(title: title, parsed: parsed, shown: shown)
                .frame(width: size.width, height: size.height, alignment: .topLeading)
        }
        .frame(width: size.width, height: size.height, alignment: .topLeading)
        // `.speech-body`: grows out of the pointer, `scale(0.8)` to 1; leaves at 0.9.
        .scaleEffect(open ? 1 : 0.8, anchor: UnitPoint(x: place.px / max(size.width, 1), y: place.py / max(size.height, 1)))
        .opacity(open ? 1 : 0)
        .animation(open ? .pop(0.26) : .cssEase(0.2), value: open)
        .position(x: place.left + size.width / 2, y: place.top + size.height / 2)
    }
}

/// `.speech-tag-pin`: the 24px tag over the talker, three dots bobbing, its point toward them.
struct SpeechTag: View {
    var anchor: CGPoint
    var quest: Bool
    var layout: HUDLayout
    var open: Bool

    var body: some View {
        let place = Speech.placeSpeech(tx: anchor.x, ty: anchor.y, Speech.TAG, Speech.TAG, layout.size.width, layout.size.height, layout.safe, tag: true)
        let paint = quest ? Color(hex: 0xA64DFF) : Color.white
        let ink = Color(hex: UIPalette.ink)
        ZStack {
            // The pointer: an 11.4 × 9.2 wedge from the tag's edge toward the talker.
            TagPointer()
                .fill(paint)
                .background(TagPointer().stroke(ink, style: StrokeStyle(lineWidth: 3, lineJoin: .round)))
                .frame(width: 11.4, height: Speech.POINTER_H)
                .offset(y: Speech.POINTER_H / 2 - Speech.POINTER_SINK)
                .rotationEffect(.radians(place.angle - .pi / 2), anchor: .center)
                .offset(x: place.px - Speech.TAG / 2, y: place.py - Speech.TAG / 2)
            Circle().fill(ink).padding(-1.5)
            Circle().fill(paint)
            if quest {
                Text("!").font(.game(16, 700)).foregroundColor(.white)
            } else {
                TimelineView(.animation) { ctx in
                    HStack(spacing: 2.5) {
                        ForEach(0..<3, id: \.self) { i in
                            // `speech-tag-dot 1.1s ease-in-out infinite`, 0.15s apart: up 2.5px at 30%.
                            let t = ((ctx.date.timeIntervalSinceReferenceDate - 0.15 * Double(i)) / 1.1).truncatingRemainder(dividingBy: 1)
                            Circle().fill(ink).frame(width: 3.5, height: 3.5)
                                .offset(y: Keyframes.perSpan(t < 0 ? t + 1 : t, .easeInOut, [(0, 0), (0.3, -2.5), (0.6, 0), (1, 0)]))
                        }
                    }
                }
            }
        }
        .frame(width: Speech.TAG, height: Speech.TAG)
        .shadow(color: Color(rgb: 16, 18, 26, 0.35), radius: 1.5, x: 0, y: 2)
        .scaleEffect(open ? 1 : 0.5)
        .opacity(open ? 1 : 0)
        .animation(open ? .pop(0.26) : .cssEase(0.2), value: open)
        .position(x: place.left + Speech.TAG / 2, y: place.top + Speech.TAG / 2)
    }
}

private struct TagPointer: Shape {
    func path(in r: CGRect) -> Path {
        var p = Path()
        p.move(to: CGPoint(x: r.minX, y: r.minY))
        p.addLine(to: CGPoint(x: r.maxX, y: r.minY))
        p.addLine(to: CGPoint(x: r.midX, y: r.maxY))
        p.closeSubpath()
        return p
    }
}

/// One bubble root (`#coach`, `#radio`, `#radio-cue`, `#race-talk`…): the docked card, its tag,
/// its reply bubbles, the typewriter and the open and close.
struct SpeechBubbleView: View {
    var channel: HUDModel.SpeechChannel
    var bubble: HUDModel.SpeechBubble?
    /// The tags' live points (the bubble's `anchor` is where the tag first stood).
    var anchors: AnchorLive
    var layout: HUDLayout
    var actions: GameUIActions

    /// The bubble on screen: kept through the 200ms close after the model lets go of it.
    @State private var live: HUDModel.SpeechBubble? = nil
    @State private var open = false
    /// The bubble the model has up now, nil once it lets go. State rather than `bubble`, which a closure
    /// that runs later holds as it was when the closure was made.
    @State private var wanted: Int? = nil
    @State private var began = Date()
    @State private var finished = false

    var body: some View {
        ZStack(alignment: .topLeading) {
            if let b = live {
                let parsed = Speech.parseLine(b.line)
                let times = Speech.revealTimes(parsed.text, perChar: b.perChar ?? Speech.TYPE_PER_CHAR)
                if b.tapDismisses {
                    // A tap anywhere: finish the line, or move on (speech.js `onDismiss`).
                    Color.clear.contentShape(Rectangle()).onTapGesture {
                        if !finished && Date().timeIntervalSince(began) < (times.last ?? 0) { finished = true } else { actions.speechDismissed(channel) }
                    }
                }
                if Paper.covers(b), let anchor = b.anchor {
                    if b.tagOnly {
                        PaperTag(channel: channel, fallback: anchor, anchors: anchors, quest: b.quest, layout: layout, open: open)
                    } else {
                        TimelineView(.animation(paused: finished)) { ctx in
                            let t = ctx.date.timeIntervalSince(began)
                            // Finished once the last word's marker is across, not with its last letter.
                            let over = t >= (times.last ?? 0) + Paper.MARK
                            PaperCard(channel: channel, bubble: b, anchors: anchors, layout: layout,
                                      shown: finished ? times.count : times.filter { $0 <= t }.count, t: t, times: times, finished: finished,
                                      open: open, closing: wanted == nil, onReply: { actions.speechReply(channel, $0) })
                                .onChange(of: over) { done in if done { finished = true } }
                        }
                    }
                } else {
                if let anchor = b.anchor, !b.perched {
                    LiveTag(channel: channel, fallback: anchor, anchors: anchors, quest: b.quest, layout: layout, open: open)
                }
                if b.perched, let anchor = b.anchor {
                    TimelineView(.animation(paused: finished)) { ctx in
                        let t = ctx.date.timeIntervalSince(began)
                        let shown = finished ? parsed.text.count : times.filter { $0 <= t }.count
                        PerchedCard(channel: channel, fallback: anchor, anchors: anchors, title: b.title, parsed: parsed,
                                    shown: shown, layout: layout, open: open)
                            .onChange(of: shown >= parsed.text.count) { done in if done { finished = true } }
                    }
                } else if !b.tagOnly {
                    let floor = b.storyFloor ? Speech.storyDockFloor(layout.size.height) : Speech.defaultDockFloor(layout.size.height)
                    // Paused once typed. A line that arrives already typed out is drawn by a paused
                    // timeline that never reports the card's size, and docks off centre at the
                    // 200-wide default: `typedOut` is only ever set on a line already up.
                    TimelineView(.animation(paused: finished)) { ctx in
                        let t = ctx.date.timeIntervalSince(began)
                        let shown = finished ? parsed.text.count : times.filter { $0 <= t }.count
                        VStack(alignment: .leading, spacing: Speech.REPLY_GAP) {
                            SpeechCard(title: b.title, parsed: parsed, shown: shown)
                                .alignmentGuide(.dockCard) { $0[HorizontalAlignment.center] }
                                .alignmentGuide(.dockFloor) { $0[.bottom] }
                            ForEach(Array(b.replies.enumerated()), id: \.offset) { i, reply in
                                let up = shown >= parsed.text.count
                                answer(i, reply)
                                .opacity(up && open ? 1 : 0)
                                .scaleEffect(up ? 1 : 0.6, anchor: UnitPoint(x: 0.3, y: 1))
                                .animation(.pop(Speech.REPLY_POP_MS / 1000).delay(Double(i) * Speech.REPLY_STAGGER / 1000), value: up)
                            }
                        }
                        .onChange(of: shown >= parsed.text.count) { done in if done { finished = true } }
                    }
                    // `.speech-docked > .speech > .speech-body`: up 14px into place; out 10px down.
                    .offset(y: open ? 0 : 14)
                    .opacity(open ? 1 : 0)
                    .animation(open ? .pop(0.26) : .cssEase(0.2), value: open)
                    // `placeDocked`: the card centred, its bottom DOCK_LIFT over the floor. Laid out
                    // by alignment rather than by a measured size: the size came back through a
                    // preference that never left the TimelineView, so every card docked as if it
                    // were the 200-point default (a short line sat off centre, a long one past it).
                    .frame(width: layout.size.width, height: max(0, floor - Speech.DOCK_LIFT),
                           alignment: Alignment(horizontal: .dockCard, vertical: .dockFloor))
                }
                }
            }
        }
        .frame(width: layout.size.width, height: layout.size.height, alignment: .topLeading)
        .allowsHitTesting(live != nil && (live!.tapDismisses || !live!.replies.isEmpty))
        .onAppear { take(bubble) }
        .onChange(of: bubble) { take($0) }
    }

    @ViewBuilder private func answer(_ i: Int, _ reply: String) -> some View {
        #if os(tvOS)
        HStack(spacing: 8) {
            PadBadge(face: i == 0 ? .confirm : .back, size: 34)
            SpeechCard(title: "", parsed: Speech.parseLine(reply), shown: reply.count)
        }
        #else
        Button { actions.speechReply(channel, i) } label: {
            SpeechCard(title: "", parsed: Speech.parseLine(reply), shown: reply.count)
        }
        .buttonStyle(ReplyPress())
        #endif
    }

    private func take(_ next: HUDModel.SpeechBubble?) {
        wanted = next?.id
        if let next {
            let fresh = live?.id != next.id
            live = next
            if fresh {
                began = Date()
                finished = false
                open = false
                // Not if the model has let go by then: the tag would come up with nothing left to take it down.
                DispatchQueue.main.async { if wanted == next.id { open = true } }
            } else {
                open = true
            }
            if next.typedOut { finished = true }
        } else if live != nil {
            open = false
            let id = live?.id
            DispatchQueue.main.asyncAfter(deadline: .now() + Speech.CLOSE_MS / 1000) { if live?.id == id && wanted == nil { live = nil } }
        }
    }
}

/// The docked card's centre and foot, whatever replies hang under it.
private extension HorizontalAlignment {
    enum DockCard: AlignmentID { static func defaultValue(in d: ViewDimensions) -> CGFloat { d[HorizontalAlignment.center] } }
    static let dockCard = HorizontalAlignment(DockCard.self)
}
private extension VerticalAlignment {
    enum DockFloor: AlignmentID { static func defaultValue(in d: ViewDimensions) -> CGFloat { d[.bottom] } }
    static let dockFloor = VerticalAlignment(DockFloor.self)
}

struct ReplyPress: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.scaleEffect(configuration.isPressed ? 0.94 : 1).animation(.cssEase(0.08), value: configuration.isPressed)
    }
}
