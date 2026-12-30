// game/newsprint.js and the shared half of src/newspaper.css: what the front page (UI/FrontPageView.swift)
// and the shift strips (UI/ShiftStripsView.swift) are both made of. The stage they are laid out on, torn
// paper, the rider, the pile of bills and a photo printed in ink.
//
// The measures are the web's, in the px of the boards Tyler approved (844 x 390, or 390 x 760 upright), and
// every one is multiplied by the stage's `k` rather than scaled after, so the type stays sharp on a TV.
import SwiftUI
import UIKit
import CoreText

/// `pressPaper` and the rest of PALETTE's `press*`.
enum Press {
    static let paper: UInt32 = 0xE8E2D0, fold: UInt32 = 0xCFC8B2, ink: UInt32 = 0x1B1A17, torn: UInt32 = 0xF7F3E8
    static let yellow: UInt32 = 0xF5C130, green: UInt32 = 0x3FCB5C, red: UInt32 = 0xE5402F, rider: UInt32 = 0x3ECF5A

    enum Face: String { case headline = "Anton-Regular", name = "AbrilFatface-Regular" }
    private static var registered = false
    static func font(_ face: Face, _ size: CGFloat) -> UIFont {
        if !registered {
            registered = true
            for file in ["Anton", "AbrilFatface"] {
                guard let url = Bundle.main.url(forResource: file, withExtension: "ttf") else { print("[ui] \(file).ttf is not in the bundle"); continue }
                CTFontManagerRegisterFontsForURL(url as CFURL, .process, nil)
            }
        }
        return UIFont(name: face.rawValue, size: size) ?? .systemFont(ofSize: size, weight: .black)
    }
    /// The type size at which `text` fits `width` on one line, from `size` down.
    static func fit(_ text: String, _ size: CGFloat, width: CGFloat) -> CGFloat {
        let w = (text as NSString).size(withAttributes: [.font: font(.headline, size)]).width
        return w <= width ? size : (size * width / w).rounded(.down)
    }
}

/// A line of type in a box as tall as its CSS line-height.
struct PressLine: View {
    var text: String
    var font: Font
    var height: CGFloat
    init(_ text: String, _ font: Font, _ height: CGFloat) { self.text = text; self.font = font; self.height = height }
    init(_ text: String, _ face: Press.Face, _ size: CGFloat, _ height: CGFloat) { self.init(text, Font(Press.font(face, size)), height) }
    var body: some View { Text(text).font(font).lineLimit(1).fixedSize().frame(height: height) }
}

/// Which stage a screen gets, and how big.
struct PressStage: Equatable {
    static let MAX_SCALE: CGFloat = 2
    var tall: Bool
    var w: CGFloat, h: CGFloat, k: CGFloat
    /// The stage's corner on the screen, and what is off to its right.
    var origin: CGPoint
    var fly: CGFloat

    init(_ size: CGSize) {
        tall = size.height > size.width
        w = tall ? 390 : 844
        h = tall ? 760 : 390
        k = min(PressStage.MAX_SCALE, size.width / w, size.height / h)
        origin = CGPoint(x: (size.width - w * k) / 2, y: (size.height - h * k) / 2)
        fly = size.width / 2 + (w / 2 + 60) * k
    }
}

extension View {
    /// `.paper`: a page of the Daily Fare and the rest of it folded under, `ms` into `paper-spin`: two turns in from
    /// nothing, a little past its size, and down.
    func paperPage(_ ms: Double, _ k: CGFloat) -> some View {
        let t = UIAccessibility.isReduceMotionEnabled ? 1 : min(1, max(0, ms / 910))
        let p = CubicBezier(x1: 0.2, y1: 0.6, x2: 0.3, y2: 1)(min(1, t / 0.84))
        let scale = t < 0.84 ? 0.02 + 1.03 * p : 1.05 - 0.05 * CubicBezier.ease((t - 0.84) / 0.16)
        return foregroundColor(Color(hex: Press.ink))
            .background(Color(hex: Press.paper).contentShape(Rectangle()))
            .background(Color(hex: Press.fold).padding(4 * k).offset(y: 14 * k))
            .compositingGroup()
            .shadow(color: .black.opacity(0.5), radius: 25 * k, y: 24 * k)
            .scaleEffect(scale)
            .rotationEffect(.degrees(-723 + 721 * p))
    }
}

/// `.press-tap`: "Tap to continue" at the foot of a stage, `ms` since it was due. It fades up, then swells and
/// fades. The garage's pack draws the same line in its own layers (GarageMenuView.swift), off the same numbers.
struct TapLine: View {
    static let SIZE: CGFloat = 14, LINE: CGFloat = 20, FOOT: CGFloat = 18
    var stage: PressStage
    var ms: Double
    var foot = TapLine.FOOT

    /// `press-pulse`: how far into the dim half of its 1.8s it is, 0 to 1.
    static func pulse(_ ms: Double) -> Double {
        ms <= 0 || UIAccessibility.isReduceMotionEnabled ? 0 : (1 - cos(ms / 1800 * 2 * .pi)) / 2
    }
    static func alpha(_ pulse: Double) -> Double { 0.9 - 0.4 * pulse }

    var body: some View {
        let k = stage.k, p = TapLine.pulse(ms - 280)
        ZStack(alignment: .topLeading) {
            Color.clear
            PadCopy.text(PadCopy.CONTINUE)
                .font(.game(TapLine.SIZE * k, 600)).foregroundColor(.white)
                .shadow(color: .black.opacity(0.9), radius: 1.5 * k, y: 1 * k)
                .shadow(color: .white.opacity(0.6 * p), radius: 7 * k * p)
                .frame(width: stage.w * k, height: TapLine.LINE * k)
                .opacity(TapLine.alpha(p) * (UIAccessibility.isReduceMotionEnabled ? 1 : CubicBezier.ease(ms / 280)))
                .offset(x: stage.origin.x, y: stage.origin.y + (stage.h - foot - TapLine.LINE) * k)
        }
        .allowsHitTesting(false)
    }
}

/// mulberry32, as `tearRng`: the two apps tear alike.
private struct TearRng {
    var a: UInt32
    mutating func next() -> Double {
        a = a &+ 0x6D2B79F5
        var t = a
        t = (t ^ (t >> 15)) &* (t | 1)
        t ^= t &+ (t ^ (t >> 7)) &* (t | 61)
        return Double(t ^ (t >> 14)) / 4294967296
    }
}

@MainActor enum TornPaper {
    /// Room round a sheet for its fibres and the tear's wander.
    static let BLEED: CGFloat = 14
    private struct Key: Hashable { var w: CGFloat, h: CGFloat, colour: UInt32, seed: UInt32, dots: CGFloat?, scale: CGFloat }
    private static var cache: [Key: UIImage] = [:]

    /// The outline of a torn strip `w` x `h`, grown by `d`: a wander along the long sides, rougher at the ends.
    private static func outline(_ w: Double, _ h: Double, _ seed: UInt32, _ d: Double) -> CGPath {
        var rng = TearRng(a: seed)
        let path = CGMutablePath()
        func edge(_ x0: Double, _ y0: Double, _ x1: Double, _ y1: Double, _ step: Double, _ rough: Double) {
            let n = Int(max(abs(x1 - x0), abs(y1 - y0)) / step)
            var drift = 0.0
            for i in 0..<n {
                let t = Double(i) / Double(n)
                drift = 0.75 * drift + (rng.next() * 2 - 1) * rough
                let slip = rng.next() * 2 - 1, side = y0 != y1
                let p = CGPoint(x: x0 + (x1 - x0) * t + (side ? drift : slip), y: y0 + (y1 - y0) * t + (side ? slip : drift))
                if path.isEmpty { path.move(to: p) } else { path.addLine(to: p) }
            }
        }
        edge(-d, -d, w + d, -d, 9, 1.3)
        edge(w + d, -d, w + d, h + d, 5, 3)
        edge(w + d, h + d, -d, h + d, 9, 1.3)
        edge(-d, h + d, -d, -d, 5, 3)
        path.closeSubpath()
        return path
    }

    /// `tornSheet`, painted once: the strips move every frame and their paper does not change. The halftone starts
    /// `dotsFrom` down, below the masthead.
    static func sheet(_ w: CGFloat, _ h: CGFloat, _ colour: UInt32, _ seed: UInt32, dots: Bool, dotsFrom: CGFloat = 33, k: CGFloat) -> UIImage {
        let key = Key(w: w, h: h, colour: colour, seed: seed, dots: dots ? dotsFrom : nil, scale: k)
        if let hit = cache[key] { return hit }
        if cache.count > 16 { cache.removeAll() }
        let size = CGSize(width: (w + 2 * BLEED) * k, height: (h + 2 * BLEED) * k)
        let image = UIGraphicsImageRenderer(size: size).image { r in
            let c = r.cgContext
            c.scaleBy(x: k, y: k)
            c.translateBy(x: BLEED, y: BLEED)
            let face = outline(w, h, seed, 0)
            c.setFillColor(UIColor(Color(hex: Press.torn)).cgColor)
            c.addPath(outline(w, h, seed + 50, 3)); c.fillPath()
            c.setFillColor(UIColor(Color(hex: colour)).cgColor)
            c.addPath(face); c.fillPath()
            guard dots else { return }
            // The halftone: a 7 px screen at 35 degrees, thickening toward the right end, below the masthead.
            c.addPath(face); c.clip()
            c.clip(to: CGRect(x: -BLEED, y: dotsFrom, width: w + 2 * BLEED, height: h))
            let ink = UIColor(Color(hex: Press.ink)), cosA = cos(35 * CGFloat.pi / 180), sinA = sin(35 * CGFloat.pi / 180)
            let reach = Int((w + h) / 7) + 2
            for i in -reach...reach {
                for j in -reach...reach {
                    let u = 7 * CGFloat(i) + 3.5, v = 7 * CGFloat(j) + 3.5
                    let x = u * cosA - v * sinA, y = u * sinA + v * cosA
                    let a = 0.533 * min(1, (x / w - 0.62) / 0.38)
                    if a <= 0 || x > w + 4 || y < dotsFrom - 3 || y > h + 4 { continue }
                    c.setFillColor(ink.withAlphaComponent(a).cgColor)
                    c.fillEllipse(in: CGRect(x: x - 2.1, y: y - 2.1, width: 4.2, height: 4.2))
                }
            }
        }
        cache[key] = image
        return image
    }
}

/// The rider's icon, as over their heads in the street: a head and shoulders, `size` px with a black line.
struct PressRider: View {
    var size: CGFloat
    var colour: UInt32 = Press.rider

    private struct Bust: Shape {
        func path(in r: CGRect) -> Path {
            let k = r.width / 1.885
            func at(_ x: Double, _ y: Double) -> CGPoint { CGPoint(x: r.minX + (x + 0.943) * k, y: r.minY + (y + 0.63) * k) }
            return Path { p in
                p.move(to: at(0.75, 1.125))
                for i in 1...16 {
                    let a = Double.pi * Double(i) / 16
                    p.addLine(to: at(0.75 * cos(a), 1.125 - 0.55 * sin(a)))
                }
                p.closeSubpath()
                p.addEllipse(in: CGRect(origin: at(-0.5, -0.5), size: CGSize(width: k, height: k)))
            }
        }
    }
    var body: some View {
        ZStack {
            Bust().stroke(Color.black, style: StrokeStyle(lineWidth: 0.26 * size / 1.885, lineJoin: .round))
            Bust().fill(Color(hex: colour))
        }
        .frame(width: size, height: size)
    }
}

/// `billPile`: notes `w` px wide, seen from as low as the counter's. `ms` is the strip's own clock and
/// `falling` when each lands from, or nil for a pile that is there.
struct PressPile: View {
    var w: CGFloat
    var ms = Double.infinity
    var falling: ((Int) -> Double)? = nil

    /// How a note lies, from the bottom: a nudge across in px (of a 66 px note) and a turn in degrees.
    private static let PILE: [(x: Double, r: Double)] = [(-0.3, 0.6), (2.1, -3.1), (1.8, -4.1), (0.2, 3.9), (-0.6, -0.5), (2, -4.4), (-1.5, -4.7), (0.5, -3), (0, -1.5)]
    private static let FROM: [Double] = [12, 16, 11, -14, -15, -8, 10, -14, 9]
    private static let IN = CubicBezier.ease

    var body: some View {
        let k = Double(w) / 66, n = PressPile.PILE.count
        ZStack(alignment: .bottomLeading) {
            Color.clear
            ForEach(0..<n, id: \.self) { i in
                let lie = PressPile.PILE[i], y = -2.7 * k * Double(i)
                let p = falling.map { (ms - $0(i)) / 390 } ?? 1
                let from = PressPile.FROM[i] * k
                PrintedBill.front
                    .resizable()
                    .frame(width: w, height: 21.1 * k)
                    .colorMultiply(Color(white: i == n - 1 ? 1 : i % 2 == 1 ? 0.86 : 0.93))
                    .scaleEffect(x: 1, y: Keyframes.perSpan(p, PressPile.IN, [(0, 1.5), (0.42, 0.7), (0.77, 1), (1, 1)]))
                    .rotationEffect(.degrees(Keyframes.perSpan(p, PressPile.IN, [(0, -6 * lie.r), (0.42, 4 * lie.r), (0.77, lie.r), (1, lie.r)])))
                    .offset(x: Keyframes.perSpan(p, PressPile.IN, [(0, from), (0.42, -0.5 * from), (0.77, lie.x * k), (1, lie.x * k)]),
                            y: Keyframes.perSpan(p, PressPile.IN, [(0, y - 150 * k), (0.42, y - 55 * k), (0.77, y + 2 * k), (1, y)]))
                    .opacity(p <= 0 ? 0 : min(1, p / 0.1))
            }
        }
        .frame(width: w, height: (21.1 + 2.7 * Double(n - 1)) * k)
    }
}

/// `createPrinter`'s shader on a still: black ink on newsprint, and whatever is taxi yellow keeps it. The
/// live highlights go through the same sums on the GPU (Render/Print.metal).
func printed(_ source: CGImage) -> CGImage? {
    let w = source.width, h = source.height
    guard let c = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4, space: CGColorSpace(name: CGColorSpace.sRGB)!,
                            bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue), let raw = c.data else { return nil }
    c.draw(source, in: CGRect(x: 0, y: 0, width: w, height: h))
    let px = raw.bindMemory(to: UInt8.self, capacity: w * h * 4)
    func smooth(_ a: Float, _ b: Float, _ x: Float) -> Float { let t = max(0, min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t) }
    let black = SIMD3<Float>(0.10, 0.095, 0.085), paper = SIMD3<Float>(0.945, 0.92, 0.85), gold = SIMD3<Float>(0.98, 0.78, 0.17)
    for i in 0..<(w * h) {
        let r = Float(px[i * 4]) / 255, g = Float(px[i * 4 + 1]) / 255, b = Float(px[i * 4 + 2]) / 255
        let grey = max(0, min(1, (r * 0.3 + g * 0.59 + b * 0.11 - 0.5) * 1.35 + 0.62))
        var out = black + (paper - black) * grey
        if r >= g, g >= b {
            let span = max(r - b, 0.001), hue = 60 * (g - b) / span
            let yellow = smooth(37, 42, hue) * (1 - smooth(57, 60, hue)) * smooth(0.48, 0.60, span / max(r, 0.001)) * smooth(0.66, 0.76, r)
            out += (gold * max(0.5, min(1, grey * 1.15)) - out) * yellow
        }
        for k in 0..<3 { px[i * 4 + k] = UInt8(max(0, min(255, out[k] * 255 + 0.5))) }
    }
    return c.makeImage()
}
