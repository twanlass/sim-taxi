// game/shoppage.js: what a part just bought is for, on the front page of The Daily Fare: the chrome wheels, and the two
// items the player sets off. The garage goes dim and the paper spins in with a clip of it in use and three steps,
// until a tap. When it comes up is GarageRoom's (`teach`), whether it does is PartsWire's (`shopLesson`).
import SwiftUI
import UIKit
import ImageIO

struct ShopPage {
    var clip: String, headline: String
    /// `*` round what the yellow marker is drawn over: at once in the line, and with its step in a step.
    var line: String, steps: [String]
    /// When each step happens in the clip, in seconds: its number is yellow while it does.
    var at: [Double]
    /// The headline as it is said, not in capitals.
    var spoken: String

    /// The clip stands on its first frame until this many seconds in, a moment after the paper has landed.
    static let CLIP_AT = 1.0
    #if os(tvOS)
    private static let TAP = "*Press*"
    #else
    private static let TAP = "*Tap*"
    #endif
    /// By part.
    static let ALL: [String: ShopPage] = [
        "tyres": ShopPage(clip: "hud/drift-boost.webp", headline: "NEW MOVE: DRIFT BOOST", line: "Your new *Chromies* do more than shine.",
                          steps: ["Brake into a corner", "Slide it round", "Hit the gas for a *boost*"], at: [0.3, 0.75, 1.4], spoken: "New move: drift boost."),
        "oil": ShopPage(clip: "hud/oil-slick.webp", headline: "NEW ITEM: OIL SLICK", line: "One use. Save it for a cop on your tail.",
                        steps: ["\(TAP) the oil button", "Oil pours out behind you", "Cops spin out"], at: [0.3, 0.95, 1.6], spoken: "New item: oil slick."),
        "siren": ShopPage(clip: "hud/fake-siren.webp", headline: "NEW ITEM: FAKE BACON", line: "One use. Cops leave you alone for 10 seconds.",
                          steps: ["\(TAP) the siren button", "You look like a cop", "Traffic pulls over"], at: [0.25, 0.9, 1.65], spoken: "New item: fake bacon."),
    ]
    var label: String {
        spoken + " " + line.replacingOccurrences(of: "*", with: "") + " " + steps.map { $0.replacingOccurrences(of: "*", with: "") }.joined(separator: ", ") + "."
    }
}

struct ShopPageView: View {
    var news: ShopPage
    var layout: HUDLayout
    /// A tap; the deck knows whether the page is down yet.
    var tap: () -> Void
    @State private var began = Date()
    /// The step the clip is on, and when it came round.
    @State private var step: Int? = nil
    @State private var lit = Date()

    var body: some View {
        let s = PressStage(layout.size)
        TimelineView(.animation) { time in
            let ms = time.date.timeIntervalSince(began) * 1000
            ZStack(alignment: .topLeading) {
                Color(rgb: 8, 9, 14, 0.62 * min(1, max(0, ms / 350)))
                page(ms, s)
                    .paperPage(ms, s.k)
                    .offset(x: s.origin.x + (s.tall ? 18 : 77) * s.k, y: s.origin.y + (s.tall ? 90 : 14) * s.k)
                TapLine(stage: s, ms: ms - GarageDeck.LESSON_READY * 1000, foot: s.tall ? 60 : TapLine.FOOT)
            }
        }
        .frame(width: layout.size.width, height: layout.size.height)
        .clipped()
        .contentShape(Rectangle())
        .onTapGesture(perform: tap)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(news.label)
        .accessibilityAddTraits(.isButton)
        .accessibilityAction { tap() }
    }

    @ViewBuilder private func page(_ ms: Double, _ s: PressStage) -> some View {
        let k = s.k
        if s.tall {
            let head = FrontPage.headlineLines(news.headline, size: 60 * k, width: 318 * k)
            VStack(alignment: .leading, spacing: 0) {
                masthead(k)
                VStack(alignment: .leading, spacing: 0) {
                    ForEach(head.lines, id: \.self) { PressLine($0, .headline, head.size, 1.08 * head.size) }
                }
                .padding(.top, 6 * k)
                clip(318 * k, 168 * k).padding(.top, 10 * k)
                story(ms, s).padding(.top, 12 * k)
            }
            .padding(.horizontal, 18 * k).padding(.top, 12 * k).padding(.bottom, 16 * k)
            .frame(width: 354 * k, alignment: .topLeading)
        } else {
            VStack(alignment: .leading, spacing: 0) {
                masthead(k)
                PressLine(news.headline, .headline, Press.fit(news.headline, 70 * k, width: 642 * k), 77 * k)
                    .padding(.top, 3 * k)
                HStack(alignment: .top, spacing: 18 * k) {
                    clip(280 * k, 148 * k)
                    story(ms, s).frame(maxWidth: .infinity, alignment: .leading)
                }
                .padding(.top, 7 * k)
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 24 * k).padding(.vertical, 10 * k)
            .frame(width: 690 * k, height: 306 * k, alignment: .topLeading)
        }
    }

    private func masthead(_ k: CGFloat) -> some View {
        VStack(spacing: 4 * k) {
            HStack(alignment: .firstTextBaseline, spacing: 0) {
                PressLine("The Daily Fare", .name, 25 * k, 28 * k)
                Spacer(minLength: 0)
                Text("Garage edition").font(.game(13 * k, 600)).lineLimit(1).fixedSize()
            }
            Rectangle().frame(height: 3 * k)
        }
    }

    private func clip(_ w: CGFloat, _ h: CGFloat) -> some View {
        LoopingClip(file: news.clip, wait: ShopPage.CLIP_AT) { t in
            let now = news.at.lastIndex { t >= $0 }
            if now != step { step = now; lit = Date() }
        }
        
            .frame(width: w, height: h)
            .background(Color(hex: Press.fold))
            .clipped()
    }

    private func story(_ ms: Double, _ s: PressStage) -> some View {
        let k = s.k, gap: CGFloat = (s.tall ? 8 : 5) * k
        return VStack(alignment: .leading, spacing: 0) {
            marked(news.line, .game((s.tall ? 16 : 15) * k, 500), (s.tall ? 21 : 19) * k, ms - 1100, k)
            ForEach(Array(news.steps.enumerated()), id: \.offset) { i, text in
                Rectangle().frame(height: 2 * k).padding(.top, gap)
                HStack(spacing: 10 * k) {
                    let now = i == step, since = now ? Date().timeIntervalSince(lit) : -1
                    PressLine("\(i + 1)", .headline, 18 * k, 26 * k)
                        .foregroundColor(Color(hex: now ? Press.ink : Press.paper))
                        .frame(width: 26 * k, height: 26 * k)
                        .background(Color(hex: now ? Press.yellow : Press.ink))
                        .scaleEffect(1 + (UIAccessibility.isReduceMotionEnabled ? 0 : 0.22 * sin(.pi * min(1, max(0, since / 0.3)))))
                    marked(text, .game((s.tall ? 21 : 19) * k, 700), 26 * k, now ? since * 1000 : -1, k, tight: true)
                }
                .padding(.top, gap)
            }
        }
    }

    /// One line, with the marker run across what stands between the stars from `ms` on (`paper-mark`).
    private func marked(_ text: String, _ font: Font, _ height: CGFloat, _ ms: Double, _ k: CGFloat, tight: Bool = false) -> some View {
        let parts = text.components(separatedBy: "*")
        let run = UIAccessibility.isReduceMotionEnabled ? (ms < 0 ? 0 : 1) : CubicBezier(x1: 0.3, y1: 0.1, x2: 0.25, y2: 1)(min(1, max(0, ms / 380)))
        return HStack(spacing: 0) {
            ForEach(Array(parts.enumerated()), id: \.offset) { i, part in
                if i % 2 == 1 {
                    PressLine(part, font, height)
                        .padding(.horizontal, 4 * k)
                        .background(alignment: .leading) {
                            GeometryReader { g in Color(hex: Press.yellow).frame(width: g.size.width * run) }
                        }
                        // A step's word stands where it would unmarked: the marker is not there most of the time.
                        .padding(.horizontal, tight ? -4 * k : 0)
                } else if !part.isEmpty {
                    PressLine(part, font, height)
                }
            }
        }
    }
}

/// An animated picture out of the bundle, round and round at its own pace. One frame of it is decoded at a time, off
/// the main thread: all of them at once are 70 MB.
private struct LoopingClip: UIViewRepresentable {
    var file: String
    /// Seconds on the first frame before it runs.
    var wait: Double
    /// Told where it is, in seconds, with every frame shown.
    var shown: (Double) -> Void

    final class Screen: UIView {
        private static let FPS = 30.0
        private let queue = DispatchQueue(label: "clip", qos: .userInitiated)
        private var source: CGImageSource?
        private var link: CADisplayLink?
        private var upNext = 0, busy = false, due = 0.0, wait = 0.0, stood = false
        var shown: (Double) -> Void = { _ in }

        func play(_ file: String, wait: Double) {
            self.wait = wait
            layer.contentsGravity = .resizeAspectFill
            layer.masksToBounds = true
            guard let url = Bundle.main.resourceURL?.appendingPathComponent(file),
                  let source = CGImageSourceCreateWithURL(url as CFURL, nil), CGImageSourceGetCount(source) > 0 else {
                print("[ui] \(file) is not in the bundle")
                return
            }
            self.source = source
            let link = CADisplayLink(target: self, selector: #selector(tick))
            link.add(to: .main, forMode: .common)
            self.link = link
        }
        /// The link holds on to this view, so it has to be let go of by hand.
        func stop() {
            link?.invalidate()
            link = nil
            source = nil
        }
        @objc private func tick(_ link: CADisplayLink) {
            guard let source, !busy, link.timestamp >= due else { return }
            // A frame that comes late is not made up for: a slow phone sees the clip a little slower.
            // The first frame stands for `wait`, once.
            if upNext == 0 && !stood { stood = true; due = link.timestamp + wait }
            else { due = max(due + 1 / Screen.FPS, link.timestamp - 1 / Screen.FPS) }
            busy = true
            let i = upNext
            upNext = (i + 1) % CGImageSourceGetCount(source)
            queue.async { [weak self] in
                let image = CGImageSourceCreateImageAtIndex(source, i, [kCGImageSourceShouldCacheImmediately: true] as CFDictionary)
                DispatchQueue.main.async {
                    guard let self, self.link != nil else { return }
                    self.busy = false
                    // The next one fades in otherwise.
                    CATransaction.begin()
                    CATransaction.setDisableActions(true)
                    if let image { self.layer.contents = image }
                    CATransaction.commit()
                    self.shown(Double(i) / Screen.FPS)
                }
            }
        }
    }
    func makeUIView(context: Context) -> Screen {
        let v = Screen()
        v.isUserInteractionEnabled = false
        v.shown = shown
        v.play(file, wait: wait)
        return v
    }
    func updateUIView(_ view: Screen, context: Context) { view.shown = shown }
    static func dismantleUIView(_ view: Screen, coordinator: ()) { view.stop() }
}
