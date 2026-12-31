// `-shiftpaper classic` now: by default the time and the count are print (UI/ShiftPaperView.swift).
//
// The shift meter (src/game/shiftmeter.js, `.is-meter` in index.html): the seconds left as a number,
// and beside it the shift's fares as one strip of taxi checkers with a tick between them. Short of the
// quota the number goes red from 20 s; at ten, quota in or not, it turns into the 3D alarm clock. The rules and the
// clock's motion are Game/ShiftClock.swift.
import SwiftUI
import UIKit

/// A timed shift's seconds left with their fraction, off every HUD view but the ones that move on it.
/// Held at `CALM` until the number starts to shake loose, so nothing is published before then.
final class ShiftMeterLive: ObservableObject {
    static let CALM = ShiftClock.ALARM_SECS + ShiftMeter.LOOSEN_SECS
    @Published var left = CALM
    /// When the buzzer went: the clock breaks open on wall time, as on the web.
    private(set) var buzzedAt: Date?

    func feed(_ secs: Double?, timed: Bool) {
        let now = timed ? min(ShiftMeterLive.CALM, max(0, secs ?? ShiftMeterLive.CALM)) : ShiftMeterLive.CALM
        if now > 0 { buzzedAt = nil } else if buzzedAt == nil { buzzedAt = Date() }
        if left != now { left = now }
    }
}

struct ShiftMeterView: View {
    var bar: HUDModel.ShiftBarState
    var live: ShiftMeterLive
    /// The start screen's big one (UI/ShiftStartView.swift), as `ShiftBarView`'s.
    var big: ShiftBarView.Big? = nil

    /// The number's box, which never changes width, so the strip never moves; the gap; the strip.
    static let NUMBER: CGFloat = 62, GAP: CGFloat = 14, WIDTH = CGFloat(ShiftMeter.TRACK_W), TRACK: CGFloat = 16
    /// The strip's middle, right of the whole meter's.
    static let ASIDE: CGFloat = (NUMBER + GAP) / 2
    @Environment(\.accessibilityReduceMotion) private var still

    var body: some View {
        let k = big?.k ?? 1
        let off = bar.breakSecs > 0
        let mood = off ? ShiftMeter.Mood.none : ShiftMeter.mood(bar.clock.map(Double.init), bar.done, bar.quota)
        let up = !off && ShiftMeter.clockUp(bar.clock.map(Double.init))
        Group {
            if mood == .none {
                // No number off duty, or before the first shift's clock starts: words over the strip.
                VStack(spacing: 5 * k) {
                    Text((off ? bar.event.map { ShiftBar.eventWords($0, bar.eventClock) } ?? "Off duty · \(bar.breakSecs)" : "Shift \(bar.shift)").uppercased())
                        .font(.game(13 * k, 700, tabular: true)).tracking(1.04 * k)
                        .foregroundColor(off ? Color(hex: UIPalette.earn) : .white)
                        .hudShadow().fixedSize().frame(height: 14 * k)
                    strip(mood, off: off, k)
                }
            } else {
                HStack(spacing: ShiftMeterView.GAP * k) {
                    ShiftMeterNumber(secs: bar.clock ?? 0, mood: mood, live: live, k: k)
                        .opacity(up ? 0 : big?.label ?? 1)
                        .frame(width: ShiftMeterView.NUMBER * k, height: 41 * k)
                        .overlay {
                            if up { ShiftClockView3D(live: live, still: still, made: mood == .made) }
                        }
                        .zIndex(1)
                    strip(mood, off: off, k)
                }
            }
        }
        // The picture is made well before the clock is due, so it is there when it is wanted.
        .onAppear { if mood != .none && mood != .calm { ShiftClockSheet.load() } }
        .onChange(of: mood) { now in if now != .none && now != .calm { ShiftClockSheet.load() } }
    }

    private func strip(_ mood: ShiftMeter.Mood, off: Bool, _ k: CGFloat) -> some View {
        let width = ShiftMeterView.WIDTH * k, height = ShiftMeterView.TRACK * k
        let frac = CGFloat(bar.quota > 0 ? min(1, max(0, Double(bar.done) / Double(bar.quota))) : 0)
        let square = CGFloat(ShiftMeter.checkerWidth(bar.quota)) * k
        let ink = Color(hex: UIPalette.ink)
        return ZStack(alignment: .leading) {
            RoundedRectangle(cornerRadius: 7 * k).fill(ink).padding(-3 * k)
                .shadow(color: .black.opacity(0.28), radius: 1.5 * k, x: 0, y: 3 * k)
            if mood == .alarm {
                ShiftMeterRest(live: live, square: square, still: still)
            } else {
                Checkers(square: square, a: UIPalette.shiftMeterOff, b: UIPalette.shiftMeterOffDark)
            }
            // A drop-off slides on to the next tick; a fresh strip (a new shift) snaps to its start.
            Checkers(square: square, a: mood == .made || off ? UIPalette.earn : UIPalette.taxiBody, b: UIPalette.ink)
                .mask(alignment: .leading) { RoundedRectangle(cornerRadius: 4 * k).frame(width: width * frac) }
                .animation(bar.done > 0 ? .timingCurve(0.34, 1.4, 0.64, 1, duration: 0.55) : nil, value: frac)
            ForEach(1..<max(1, bar.quota), id: \.self) { i in
                Rectangle().fill(.white).frame(width: 3 * k, height: 18 * k)
                    .padding(2 * k).background(ink)
                    .offset(x: width * CGFloat(i) / CGFloat(bar.quota) - 3.5 * k)
                    .opacity(big.map { $0.counted > i } ?? true ? 1 : 0)
            }
        }
        .frame(width: width, height: height)
        .overlay(alignment: .leading) {
            if !off && bar.done > bar.quota {
                Text("+\(bar.done - bar.quota)").font(.game(17 * k, 700)).hudShadow().fixedSize()
                    .offset(x: width + 9 * k)
            }
        }
    }
}

/// The CSS's conic-gradient checkers: two rows, `square` wide.
private struct Checkers: View {
    var square: CGFloat
    var a: UInt32, b: UInt32
    var body: some View {
        Canvas { ctx, size in
            let row = size.height / 2
            ctx.clip(to: Path(roundedRect: CGRect(origin: .zero, size: size), cornerRadius: size.height / 4))
            ctx.fill(Path(CGRect(origin: .zero, size: size)), with: .color(Color(hex: b)))
            var on = Path()
            for i in 0..<Int((size.width / square).rounded(.up)) {
                on.addRect(CGRect(x: CGFloat(i) * square, y: i % 2 == 1 ? 0 : row, width: square, height: row))
            }
            ctx.fill(on, with: .color(Color(hex: a)))
        }
    }
}

/// The fares still missing, blinking red under the alarm.
private struct ShiftMeterRest: View {
    @ObservedObject var live: ShiftMeterLive
    var square: CGFloat
    var still: Bool
    var body: some View {
        let half = live.left * 2
        let late = still || live.left <= 0 || half.rounded(.up) - half >= 0.5
        Checkers(square: square, a: late ? UIPalette.alarm : UIPalette.shiftMeterOff,
                 b: late ? UIPalette.shiftMeterLateDark : UIPalette.shiftMeterOffDark)
    }
}

private struct ShiftMeterNumber: View {
    var secs: Int
    var mood: ShiftMeter.Mood
    @ObservedObject var live: ShiftMeterLive
    var k: CGFloat
    @State private var knock = (at: Date.distantPast, from: 1.0, secs: 0.45)
    @Environment(\.accessibilityReduceMotion) private var still

    var body: some View {
        let text = "\(secs / 60):\(secs % 60 < 10 ? "0" : "")\(secs % 60)"
        // Out of its place in the last half second before the clock takes it.
        let loose = still ? 0 : ShiftMeter.looseness(live.left)
        TimelineView(.animation(paused: still || mood == .calm)) { ctx in
            let p = ctx.date.timeIntervalSince(knock.at) / knock.secs
            let beat = still ? 1 : 1 + (knock.from - 1) * (1 - CubicBezier.rise(p))
            Group {
                if mood == .calm {
                    Text(text).font(.game(25 * k, 700, tabular: true)).tracking(0.75 * k).foregroundColor(.white).hudShadow()
                } else {
                    // Red or green on a sunlit street is unreadable bare.
                    StrokedText(text: text, size: 25 * k, fill: Color(hex: mood == .made ? UIPalette.earn : UIPalette.alarm),
                                width: 5 * k, tracking: 0.75 * k, tabular: true)
                }
            }
            .fixedSize()
            .scaleEffect(beat * (1 + 0.7 * loose * loose))
            .rotationEffect(.degrees(loose * 9 * sin(live.left * 70)))
            .offset(x: loose * 2.5 * sin(live.left * 90))
        }
        .onChange(of: secs) { _ in if mood == .warn { knock = (Date(), 1.16, 0.45) } }
    }
}

/// assets/hud/shiftclock.webp, decoded off the main thread and cut into its cells once.
enum ShiftClockSheet {
    private(set) static var cells: [Image] = []
    private static var loading = false

    static func load() {
        guard !loading else { return }
        loading = true
        DispatchQueue.global(qos: .userInitiated).async {
            let n = ShiftClock.CELL
            guard let file = Bundle.main.resourceURL?.appendingPathComponent("hud/shiftclock.webp"),
                  let sheet = UIImage(contentsOfFile: file.path), let cg = (sheet.preparingForDisplay() ?? sheet).cgImage else {
                print("[ui] no shift clock sheet")
                return
            }
            let cut = (0..<ShiftClock.FRAMES).compactMap { i in
                cg.cropping(to: CGRect(x: i % ShiftClock.COLS * n, y: i / ShiftClock.COLS * n, width: n, height: n))
                    .map { Image(uiImage: UIImage(cgImage: $0)) }
            }
            DispatchQueue.main.async { if cut.count == ShiftClock.FRAMES { cells = cut } }
        }
    }
}

/// `createShiftClock().draw`: the clock, drawn from its cells with the wedge and the number live on its face.
struct ShiftClockView3D: View {
    @ObservedObject var live: ShiftMeterLive
    var still: Bool
    /// The quota is in: the wedge is green, and red only while the shift is short.
    var made: Bool

    var body: some View {
        let left = live.left, buzzedAt = live.buzzedAt
        TimelineView(.animation(paused: still || buzzedAt == nil)) { time in
            let over = buzzedAt.map { max(0, time.date.timeIntervalSince($0)) } ?? 0
            Canvas { ctx, size in
                ctx.translateBy(x: size.width / 2, y: size.height / 2)
                ShiftClockView3D.draw(&ctx, left, over, still, made)
            }
        }
        .frame(width: CGFloat(ShiftClock.BOX), height: CGFloat(ShiftClock.BOX))
        .accessibilityHidden(true)
    }

    private static func sprite(_ g: GraphicsContext, _ i: Int, y: Double = 0) {
        let u = ShiftClock.UNITS
        g.draw(ShiftClockSheet.cells[i], in: CGRect(x: -u / 2, y: y - u / 2, width: u, height: u))
    }

    private static func draw(_ g: inout GraphicsContext, _ left: Double, _ over: Double, _ still: Bool, _ made: Bool) {
        let pose = ShiftClock.pose(left, over: over, still: still)
        if !still && left > 0 { burst(g, ShiftClock.ALARM_SECS - left) }
        guard !ShiftClockSheet.cells.isEmpty else { return }
        let k = ShiftClock.PX * pose.scale
        g.translateBy(x: pose.x, y: pose.y + ShiftClock.drop(pose.scale))
        g.rotate(by: .radians(pose.roll))
        g.scaleBy(x: k, y: k)
        var yaw = ShiftClock.REST
        if pose.open > 0 {
            let t = min(pose.open, 1.6)
            var coil = g
            coil.translateBy(x: 0, y: -ShiftClock.COIL_Y)
            coil.rotate(by: .radians(-0.12 - 0.35 * exp(-2 * t) * sin(t * 13)))
            coil.scaleBy(x: 1, y: max(0.1, 1 + 0.6 * exp(-3 * t) * cos(t * 22)))
            sprite(coil, ShiftClock.COIL, y: -ShiftClock.COIL_UP)
            sprite(g, ShiftClock.CASE, y: -ShiftClock.LIFT)
            // Gone before they reach the box's edge.
            let seen = max(0, min(1, (1.15 - t) / 0.2))
            for d in [-1.0, 1.0] where seen > 0 {
                var bell = g
                bell.opacity = seen
                bell.translateBy(x: d * (ShiftClock.BELL_X * cos(ShiftClock.REST) + 2.6 * t), y: -ShiftClock.BELL_Y - 3.6 * t + 6.4 * t * t)
                bell.rotate(by: .radians(d * 6 * t))
                sprite(bell, d < 0 ? ShiftClock.BELL_L : ShiftClock.BELL_R)
            }
        } else {
            let cell = ShiftClock.frame(pose)
            yaw = cell.yaw
            sprite(g, cell.index, y: -ShiftClock.LIFT)
        }
        if cos(yaw) > 0.1 { dial(g, yaw, left, made) }
    }

    private static func burst(_ g: GraphicsContext, _ age: Double) {
        let f = age / ShiftClock.BURST_SECS
        guard f < 1 else { return }
        for i in 0..<12 {
            let a = Double(i) / 12 * 2 * .pi + 0.2
            let from = 44 + 84 * f.squareRoot(), to = from + 18 * (1 - f)
            var ray = Path()
            ray.move(to: CGPoint(x: from * sin(a), y: -from * cos(a)))
            ray.addLine(to: CGPoint(x: to * sin(a), y: -to * cos(a)))
            g.stroke(ray, with: .color(i % 2 == 1 ? .white : Color(hex: UIPalette.taxiBody)), style: StrokeStyle(lineWidth: 7 * (1 - f), lineCap: .round))
        }
    }

    private static func dial(_ g: GraphicsContext, _ yaw: Double, _ left: Double, _ made: Bool) {
        let m = ShiftClock.faceMatrix(yaw)
        var face = g
        face.concatenate(CGAffineTransform(a: m[0], b: m[1], c: m[2], d: m[3], tx: m[4], ty: m[5]))
        let part = max(0, min(1, left / ShiftClock.ALARM_SECS))
        if part > 0 {
            // Its own points and not `addArc`, whose `clockwise` is the other way up here.
            var wedge = Path()
            wedge.move(to: .zero)
            for i in 0...72 {
                let a = part * 2 * .pi * Double(i) / 72, r = ShiftClock.reach(a, 0.23)
                wedge.addLine(to: CGPoint(x: r * sin(a), y: -r * cos(a)))
            }
            wedge.closeSubpath()
            face.fill(wedge, with: .color(Color(hex: made ? UIPalette.shiftClockWedgeMade : UIPalette.shiftClockWedge)))
        }
        let ink = GraphicsContext.Shading.color(Color(hex: UIPalette.ink))
        for i in 0..<12 {
            let a = Double(i) / 12 * 2 * .pi
            var mark = face
            mark.rotate(by: .radians(a))
            mark.fill(Path(CGRect(x: -0.0225, y: -ShiftClock.reach(a, 0.28), width: 0.045, height: i % 3 == 0 ? 0.12 : 0.07)), with: ink)
        }
        // Set at 100 and scaled down, as the web's. Its baseline is 35 under the middle, which is where the
        // face's own line box puts it when the box is centred.
        face.scaleBy(x: 0.0094, y: 0.0094)
        face.draw(Text("\(max(0, Int(left.rounded(.up))))").font(.game(100, 700)).foregroundColor(Color(hex: UIPalette.ink)), at: .zero, anchor: .center)
    }
}
