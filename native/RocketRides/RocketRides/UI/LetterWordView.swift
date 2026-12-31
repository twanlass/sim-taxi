// game/letterword.js and `#letter-word` in src/newspaper.css: the letter hunt's word at the bottom center, the
// street's own solid white letters, small, faint until theirs is in the cab. A letter taken lands big and turns
// once round, and the whole word jumps along its length. How long the row stays after the event is OffDuty.swift's.
//
// Drawn as the web draws it, from the same outlines (`letters.glyphs` in opening.json): walls far to near, then the face.
import SwiftUI

struct LetterWordView: View {
    var row: LetterWordRow

    static let CAP: CGFloat = 28, PAD: CGFloat = 5, GAP: CGFloat = 5
    static let H = CAP + 2 * PAD
    fileprivate static let ROCK = 0.55, ROCK_SECS = 4.2, SPIN_SECS = 0.7

    var body: some View {
        let glyphs = OpeningData.shared.letterGlyphs
        HStack(spacing: LetterWordView.GAP - 2 * LetterWordView.PAD) {
            ForEach(Array(HUNT_WORD.enumerated()), id: \.offset) { n, ch in
                if let glyph = glyphs[String(ch)] { SolidLetter(n: n, glyph: glyph, got: row.got[n], whole: row.whole) }
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(HUNT_WORD): \(row.got.filter { $0 }.count) of \(row.got.count) letters")
    }
}

/// letterword.js `letterShapes`.
private enum LetterSolid {
    static let DEPTH = 0.95 / 3.2, PITCH = 0.3
    static let LIGHT = SIMD3<Double>(-0.36, 0.72, 0.59)
    /// palette.js `huntLetter` and `huntLetterShade`.
    static let WHITE = SIMD3<Double>(255, 255, 255) / 255, SHADE = SIMD3<Double>(0x8E, 0x93, 0xA6) / 255

    struct Shape { var shade: Double, rings: [[CGPoint]], far = 0.0 }

    static func shapes(_ glyph: LetterGlyph, _ yaw: Double) -> [Shape] {
        let c = cos(yaw), s = sin(yaw), cp = cos(PITCH), sp = sin(PITCH)
        func at(_ p: SIMD2<Double>, _ z: Double) -> SIMD3<Double> {
            let dx = p.x - glyph.w / 2, dy = p.y - 0.5, out = z * c - dx * s
            return SIMD3(dx * c + z * s, out * sp - dy * cp, out * cp + dy * sp)
        }
        func lit(_ nx: Double, _ ny: Double, _ nz: Double) -> (toward: Double, shade: Double) {
            let out = nz * c - nx * s
            let n = SIMD3(nx * c + nz * s, ny * cp - out * sp, out * cp + ny * sp)
            return (n.z, max(0, n.x * LIGHT.x + n.y * LIGHT.y + n.z * LIGHT.z))
        }
        func flat(_ v: SIMD3<Double>) -> CGPoint { CGPoint(x: v.x, y: v.y) }
        let d = DEPTH / 2
        var walls: [Shape] = []
        for ring in glyph.contours {
            for (k, p) in ring.enumerated() {
                let q = ring[(k + 1) % ring.count]
                let span = hypot(q.x - p.x, q.y - p.y), len = span > 0 ? span : 1
                let l = lit((p.y - q.y) / len, (q.x - p.x) / len, 0)
                if l.toward <= 0 { continue }
                let quad = [at(p, d), at(q, d), at(q, -d), at(p, -d)]
                walls.append(Shape(shade: l.shade, rings: [quad.map(flat)], far: quad.reduce(0) { $0 + $1.z }))
            }
        }
        walls.sort { $0.far < $1.far }
        let front = c >= 0 ? 1.0 : -1.0
        walls.append(Shape(shade: min(1, lit(0, 0, front).shade + 0.45), rings: glyph.contours.map { $0.map { flat(at($0, d * front)) } }))
        return walls
    }

    static func draw(_ g: GraphicsContext, _ size: CGSize, _ glyph: LetterGlyph, _ yaw: Double) {
        var g = g
        g.translateBy(x: size.width / 2, y: size.height / 2)
        g.scaleBy(x: LetterWordView.CAP, y: LetterWordView.CAP)
        for shape in shapes(glyph, yaw) {
            var path = Path()
            for ring in shape.rings { path.addLines(ring); path.closeSubpath() }
            let v = SHADE + (WHITE - SHADE) * min(1, shape.shade)
            let ink = GraphicsContext.Shading.color(Color(red: v.x, green: v.y, blue: v.z))
            g.fill(path, with: ink, style: FillStyle(eoFill: true))
            // Closes the hairline between two walls that share an edge.
            g.stroke(path, with: ink, style: StrokeStyle(lineWidth: 0.02, lineJoin: .round))
        }
    }
}

private struct SolidLetter: View {
    var n: Int
    var glyph: LetterGlyph
    var got: Bool
    var whole: Bool
    @State private var up = false
    /// How far over its size a letter just taken still is, and when it was.
    @State private var slap = 0.0
    @State private var taken = Date.distantPast
    @State private var hop: CGFloat = 0
    @Environment(\.accessibilityReduceMotion) private var still

    var body: some View {
        TimelineView(.animation(paused: still)) { ctx in
            let t = ctx.date.timeIntervalSinceReferenceDate
            let u = max(0, 1 - ctx.date.timeIntervalSince(taken) / LetterWordView.SPIN_SECS)
            let rock = LetterWordView.ROCK * sin(t.truncatingRemainder(dividingBy: LetterWordView.ROCK_SECS) / LetterWordView.ROCK_SECS * 2 * .pi - Double(n) * 0.5)
            Canvas { g, size in LetterSolid.draw(g, size, glyph, still ? 0.35 : rock - u * u * 2 * .pi) }
        }
        .frame(width: (CGFloat(max(glyph.w, 0.45)) * LetterWordView.CAP).rounded(.up) + 2 * LetterWordView.PAD, height: LetterWordView.H)
        .shadow(color: .black.opacity(0.75), radius: 0.8)
        .shadow(color: .black.opacity(0.5), radius: 1.5, y: 1.5)
        .scaleEffect((up ? (got ? 1 : 0.9) : 0.3) + 1.3 * slap)
        .opacity(up ? (got ? 1 : 0.55) : 0)
        .offset(y: hop)
        .onAppear {
            if still { up = true } else { withAnimation(.pop(0.3).delay(Double(n) * 0.045)) { up = true } }
        }
        .onChange(of: got) { now in
            if !now || still { return }
            slap = 1
            taken = Date()
            withAnimation(.pop(0.4)) { slap = 0 }
        }
        .task(id: whole) {
            if !whole || still { return }
            try? await Task.sleep(nanoseconds: UInt64(n) * 70_000_000)
            for _ in 0..<3 {
                if Task.isCancelled { break }
                withAnimation(.easeInOut(duration: 0.17)) { hop = -9 }
                try? await Task.sleep(nanoseconds: 170_000_000)
                withAnimation(.easeInOut(duration: 0.25)) { hop = 0 }
                try? await Task.sleep(nanoseconds: 250_000_000)
            }
        }
    }
}
