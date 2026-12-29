// Rider Fumble on screen (src/thieves/hud.js and thieves/index.html): the score cards and the clock, the
// tags pinned to cabs and goals, the lobby, the results and the pause. It draws what `feedThieves` reads
// off Game/ThievesMode.swift. On the Apple TV the buttons come from every controller at once
// (Platform/Gamepad.swift), so nothing there is a menu row; on a phone they are here to tap.
import SwiftUI

/// What is on the cards and sheets: changes a few times a second at most.
struct ThievesBoard: Equatable {
    struct Card: Equatable { var name: String, cash: Int, has: Bool, paint: UInt32, fares: Int, steals: Int }
    struct Seat: Equatable { var title: String, sub: String, paint: UInt32?, joined: Bool }
    var screen = ThievesMode.Screen.lobby
    var paused = false
    var clock = "2:00"
    var low = false
    var shout: String?
    var cards: [Card] = []
    var seats: [Seat] = []
    var cabs = 4
    var joined = 0
    /// Two Joy-Cons are playing as one pad.
    var pair = false
    /// One player on a phone.
    var solo = false
    /// The results' line and its paint, and the cards best first.
    var winner = "", winnerPaint: UInt32 = 0xFFFFFF
    var podium: [Card] = []
}
/// What moves with the city: every frame.
struct ThievesPins: Equatable {
    /// `name` is nil for a robot, whose cab wears a bare arrow.
    /// `worth` is a rival's rider, to a player on a phone; `aim` as a goal's, for a rival off the screen.
    struct Cab: Equatable { var name: String?, at: CGPoint, paint: UInt32, worth: String?, aim: Double? }
    /// `aim`: which way it is, in radians, once it is off the screen.
    struct Goal: Equatable { var id: Int, text: String, at: CGPoint, aim: Double?, paint: UInt32 }
    struct Pop: Equatable { var id: Int, text: String, at: CGPoint, age: Double, paint: UInt32 }
    var cabs: [Cab] = [], goals: [Goal] = [], pops: [Pop] = []
}

final class ThievesLive: ObservableObject {
    @Published var board = ThievesBoard()
    /// The mode itself, for the controllers.
    weak var mode: ThievesMode?
    let pins = Pins()
    final class Pins: ObservableObject { @Published var now = ThievesPins() }
    /// index.html's `--u`: a hundredth of the width, or of what the height allows it.
    /// On a phone, as big as the cards can be with the pause button beside them.
    static func unit(_ layout: HUDLayout) -> CGFloat {
        #if os(tvOS)
        return min(layout.size.width, layout.size.height * 1.78) / 100
        #else
        return min(max(10, layout.size.height / 55), (layout.pause.minX - layout.size.width / 2 - 12) / 31.5)
        #endif
    }
}

private func hex(_ s: String) -> UInt32 { UInt32(s.dropFirst(), radix: 16) ?? 0xFFFFFF }

extension GameUI {
    /// Each frame of the mode, in place of `feed`'s solo screens.
    func feedThieves(_ mode: ThievesMode, _ game: Game, size: CGSize) {
        if model.thieves.mode !== mode { model.thieves.mode = mode }
        var b = ThievesBoard()
        b.screen = mode.screen
        b.paused = game.paused
        let t = Int(mode.clock.rounded(.up))
        b.clock = "\(t / 60):" + String(format: "%02d", t % 60)
        b.low = mode.ending
        b.shout = mode.shout?.text
        func card(_ c: ThievesCab) -> ThievesBoard.Card {
            .init(name: mode.name(c.index) ?? (mode.solo ? ThievesLook.NAMES[c.index] : mode.screen == .results ? "\(ThievesLook.NAMES[c.index]) robot" : "Robot"), cash: c.cash,
                  has: c.rider != nil, paint: hex(ThievesLook.PAINT[c.index]), fares: c.fares, steals: c.steals)
        }
        b.cards = mode.match.cabs.map(card)
        b.solo = mode.solo
        b.cabs = mode.cabs; b.joined = mode.joined.count
        #if os(tvOS)
        b.pair = Gamepad.shared.joinedPair
        #endif
        b.seats = (0..<ThievesK.MAX_CABS).map { k in
            if k < mode.joined.count { return .init(title: "P\(k + 1)", sub: "Ready", paint: hex(ThievesLook.PAINT[k]), joined: true) }
            if k < mode.cabs { return .init(title: "Robot", sub: "Join to take over", paint: hex(ThievesLook.PAINT[k]), joined: false) }
            return .init(title: "Empty", sub: "Join to play", paint: nil, joined: false)
        }
        if mode.screen == .results {
            b.podium = mode.match.standing().map(card)
            if let w = mode.winner { b.winner = mode.solo && w.index == 0 ? "You win!" : "\(card(w).name) wins!"; b.winnerPaint = hex(ThievesLook.PAINT[w.index]) } else { b.winner = "Tie!" }
        }
        let live = model.thieves
        if live.board != b { live.board = b }

        #if os(iOS)
        // The solo game's own stick and pedals, up for the round.
        model.put(\.pedalsReady, mode.screen == .play && !game.paused)
        #endif
        var p = ThievesPins()
        if mode.screen == .play, let layout = model.layout {
            func at(_ x: Double, _ y: Double, _ z: Double) -> CGPoint {
                let q = game.camera.project(SIMD3(x, y, z))
                return CGPoint(x: (q.x + 1) / 2 * size.width, y: (1 - q.y) / 2 * size.height)
            }
            let u = ThievesLive.unit(layout), w = size.width, h = size.height
            #if os(tvOS)
            let (left, right, top, bottom) = (u * 6, u * 6, u * 13, u * 4)
            #else
            let (left, right, top, bottom) = (max(u * 6, layout.safe.left + u * 3), max(u * 6, layout.safe.right + u * 3), u * 11, u * 4)
            #endif
            /// Off the screen: the nearest place on its edge for a tag, and which way from there.
            func edge(_ s: CGPoint) -> (CGPoint, Double)? {
                if s.x >= left && s.x <= w - right && s.y >= top && s.y <= h - bottom { return nil }
                var q = CGPoint(x: min(w - right, max(left, s.x)), y: min(h - bottom, max(top, s.y)))
                #if os(iOS)
                // Clear of the thumbs.
                for r in [layout.stick, layout.boost.union(layout.brake)] {
                    let r = r.insetBy(dx: -u * 4, dy: -u * 2.4)
                    if r.contains(q) { q.y = r.minY }
                }
                #endif
                return (q, atan2(Double(s.y - q.y), Double(s.x - q.x)))
            }
            for c in mode.match.cabs {
                var pin = ThievesPins.Cab(name: mode.name(c.index), at: at(c.car.x, c.rider != nil ? 7.2 : 4.4, c.car.z), paint: hex(ThievesLook.PAINT[c.index]), worth: nil, aim: nil)
                if mode.solo && c.index > 0 {
                    pin.worth = c.rider.map { "$\($0.fare)" }
                    if let (q, aim) = edge(pin.at) { pin.at = q; pin.aim = aim }
                }
                p.cabs.append(pin)
            }
            for tag in mode.tags() {
                let s = at(tag.x, tag.y, tag.z)
                var goal = ThievesPins.Goal(id: tag.id, text: tag.text, at: s, aim: nil, paint: hex(tag.paint))
                if let (q, aim) = edge(s) {
                    // A robot's drop-off off the screen is no use to the player: the robot is what to go for.
                    if mode.solo && tag.rival { continue }
                    goal.at = q
                    goal.aim = aim
                }
                p.goals.append(goal)
            }
            p.pops = mode.pops.map { .init(id: $0.id, text: $0.text, at: at($0.x, 5, $0.z), age: (mode.now - $0.born) / ThievesLook.POP, paint: hex(ThievesLook.PAINT[$0.cab])) }
        }
        if live.pins.now != p { live.pins.now = p }
    }
}

struct ThievesView: View {
    @ObservedObject var live: ThievesLive
    var layout: HUDLayout

    fileprivate static let ink = Color(hex: UIPalette.ink)
    private static let yellow = Color(hex: UIPalette.taxiBody)
    private var u: CGFloat { ThievesLive.unit(layout) }

    var body: some View {
        let b = live.board
        ZStack(alignment: .topLeading) {
            Color.clear
            if b.screen == .play {
                PinsView(pins: live.pins, u: u).allowsHitTesting(false)
                cards(b).allowsHitTesting(false)
                if let shout = b.shout {
                    // On a phone the player's own cab is in the middle of the screen, so it stands above that.
                    StrokedText(text: shout, size: u * (b.solo ? 9 : 13), fill: ThievesView.yellow, width: u * (b.solo ? 1.2 : 1.6))
                        .position(x: layout.size.width / 2, y: b.solo ? u * 15 : layout.size.height * 0.42)
                        .allowsHitTesting(false)
                }
                #if os(iOS)
                Button { press(.menu) } label: {
                    PauseGlyph().fill(Color.white).frame(width: 18, height: 23).hudShadow()
                        .frame(width: HUDLayout.PAUSE_W, height: HUDLayout.PAUSE_W)
                        // A plate, as the cards have: the follow camera shows the white past the island's edge.
                        .background(RoundedRectangle(cornerRadius: u * 0.9).fill(ThievesView.ink))
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .position(layout.pause.mid)
                #endif
                if b.paused { pause }
            }
            if b.screen == .lobby { lobby(b) }
            if b.screen == .results { results(b) }
        }
        .frame(width: layout.size.width, height: layout.size.height)
        #if os(tvOS)
        .allowsHitTesting(false)
        #endif
    }
    private func press(_ what: ThievesMode.Press) { live.mode?.press(ThievesMode.TOUCH, what) }

    // MARK: the round

    private func cards(_ b: ThievesBoard) -> some View {
        let half = (b.cards.count + 1) / 2
        return HStack(spacing: u) {
            ForEach(Array(b.cards.enumerated()), id: \.offset) { k, card in
                if k == half { clock(b) }
                scoreCard(card)
            }
        }
        .frame(width: layout.size.width)
        .padding(.top, u * 2)
    }
    private func clock(_ b: ThievesBoard) -> some View {
        Text(b.clock).font(Font(GameFont.ui(u * 4.2, 700, tabular: true))).foregroundColor(b.low ? Color(hex: UIPalette.charge) : .white)
            .frame(width: u * 11, height: u * 6)
            .background(RoundedRectangle(cornerRadius: u * 0.9).fill(ThievesView.ink))
    }
    private func scoreCard(_ c: ThievesBoard.Card) -> some View {
        let paint = Color(hex: c.paint), front = c.has ? ThievesView.ink : Color.white
        return VStack(alignment: .leading, spacing: 0) {
            Text(c.name).font(.game(u * 1.15, 700)).foregroundColor(c.has ? ThievesView.ink : paint)
            Text("$\(c.cash)").font(Font(GameFont.ui(u * 2.7, 700, tabular: true))).foregroundColor(front)
        }
        .frame(width: u * 9.8, alignment: .leading)
        .padding(.horizontal, u * 1.1).padding(.vertical, u * 0.7)
        .background(
            ZStack(alignment: .bottom) {
                c.has ? paint : ThievesView.ink
                (c.has ? ThievesView.ink : paint).frame(height: u * 0.45)
            }
            .clipShape(RoundedRectangle(cornerRadius: u * 0.9)))
    }

    /// The tags over cabs, riders and drop-offs. A view of its own: it moves every frame and the cards do not.
    private struct PinsView: View {
        @ObservedObject var pins: ThievesLive.Pins
        var u: CGFloat
        var body: some View {
            let p = pins.now
            ZStack(alignment: .topLeading) {
                Color.clear
                ForEach(Array(p.cabs.enumerated()), id: \.offset) { _, c in
                    // Every cab has its colour over it: the traffic has red and green cars of its own, and
                    // the violet shade turns the yellow cab nearly white.
                    if let aim = c.aim {
                        ZStack {
                            if let worth = c.worth { tag(worth, u * 1.7, c.paint, tail: false) }
                            arrow(c.paint).rotationEffect(.radians(aim))
                                .offset(x: c.worth == nil ? 0 : CGFloat(cos(aim)) * u * 5.2, y: c.worth == nil ? 0 : CGFloat(sin(aim)) * u * 2.6)
                        }
                        .position(c.at)
                    } else if let name = c.name ?? c.worth { tag(name, u * (c.worth == nil ? 1.35 : 1.7), c.paint, tail: true).modifier(Standing(at: c.at)) } else {
                        arrow(c.paint).rotationEffect(.degrees(90)).frame(width: u * 1.5, height: u * 1.1)
                            .modifier(Standing(at: c.at))
                    }
                }
                ForEach(p.goals, id: \.id) { g in
                    if let aim = g.aim {
                        ZStack {
                            tag(g.text, u * 1.7, g.paint, tail: false)
                            Pointer().fill(Color(hex: g.paint)).frame(width: u * 0.9, height: u * 1.8)
                                .rotationEffect(.radians(aim))
                                .offset(x: CGFloat(cos(aim)) * u * 5.2, y: CGFloat(sin(aim)) * u * 2.6)
                        }
                        .position(g.at)
                    } else {
                        tag(g.text, u * 1.7, g.paint, tail: true).modifier(Standing(at: g.at))
                    }
                }
                ForEach(p.pops, id: \.id) { pop in
                    let k = pop.age
                    StrokedText(text: pop.text, size: u * 3, fill: Color(hex: pop.paint), width: u * 0.7)
                        .scaleEffect(k < 0.18 ? 0.4 + 0.75 * k / 0.18 : 1.15 - 0.15 * min(1, (k - 0.18) / 0.52))
                        .opacity(k < 0.7 ? 1 : max(0, 1 - (k - 0.7) / 0.3))
                        .position(x: pop.at.x, y: pop.at.y - u * 2 - u * 3.4 * CGFloat(k))
                }
            }
        }
        private func arrow(_ paint: UInt32) -> some View {
            Pointer().fill(Color(hex: paint))
                .overlay(Pointer().stroke(ThievesView.ink, style: StrokeStyle(lineWidth: u * 0.18, lineJoin: .round)))
                .frame(width: u * 1.1, height: u * 1.5)
        }
        private func tag(_ text: String, _ size: CGFloat, _ paint: UInt32, tail: Bool) -> some View {
            VStack(spacing: 0) {
                Text(text).font(.game(size, 700)).foregroundColor(ThievesView.ink).fixedSize()
                    .padding(.horizontal, u * 0.75).padding(.vertical, u * 0.25)
                    .background(Capsule().fill(Color(hex: paint)))
                if tail { Pointer().fill(Color(hex: paint)).frame(width: u * 0.5, height: u).rotationEffect(.degrees(90)).frame(height: u * 0.5) }
            }
        }
    }
    /// A tag stands on its point: the point is under its tail.
    private struct Standing: ViewModifier {
        var at: CGPoint
        func body(content: Content) -> some View {
            // No size of its own: a tag that has one stretches the stack past the screen, which then
            // centres everything on it 43 px off (measured at 1920).
            content.fixedSize().frame(width: 0, height: 0, alignment: .bottom).position(at)
        }
    }
    private struct Pointer: Shape {
        func path(in r: CGRect) -> Path {
            Path { p in
                p.move(to: CGPoint(x: r.minX, y: r.minY)); p.addLine(to: CGPoint(x: r.maxX, y: r.midY)); p.addLine(to: CGPoint(x: r.minX, y: r.maxY)); p.closeSubpath()
            }
        }
    }

    // MARK: the sheets

    private func sheet<C: View>(@ViewBuilder _ content: () -> C) -> some View {
        ZStack {
            ThievesView.ink.opacity(0.85)
            VStack(spacing: u * 2.4, content: content)
        }
        .frame(width: layout.size.width, height: layout.size.height)
    }
    private func title(_ text: String, _ paint: Color = yellow) -> some View { Text(text).font(.game(u * 8, 700)).foregroundColor(paint) }

    private func lobby(_ b: ThievesBoard) -> some View {
        sheet {
            title("Rider Fumble")
            Text("Grab a rider and drop them off for cash. Bump a taxi and its rider pops out for anyone to grab.")
                .font(.game(u * 2.1, 700)).multilineTextAlignment(.center).foregroundColor(.white).frame(width: u * 62)
            #if os(tvOS)
            HStack(spacing: u * 1.4) { ForEach(Array(b.seats.enumerated()), id: \.offset) { _, s in seat(s) } }
            HStack(spacing: u * 3) {
                key(.confirm, b.joined == 0 ? "Join" : "Join, or start if you're in")
                HStack(spacing: u * 0.6) {
                    // Symbols: ◀ and ▶ as text come out as blue emoji.
                    Image(systemName: "arrowtriangle.left.fill")
                    Text("\(b.cabs) taxis")
                    Image(systemName: "arrowtriangle.right.fill")
                }
                .font(.game(u * 1.7, 700)).foregroundColor(.white)
                key(.back, b.joined == 0 ? "Quit" : "Leave")
            }
            controls
            if b.pair {
                Text("Two Joy-Cons, two players? Hold Capture and Home for a few seconds to split them.")
                    .font(.game(u * 1.4, 700)).foregroundColor(ThievesView.yellow)
            }
            #else
            HStack(spacing: u * 1.2) {
                Text("Robots").font(.game(u * 1.9, 700)).foregroundColor(.white)
                ForEach(1..<ThievesK.MAX_CABS, id: \.self) { n in
                    let on = b.cabs == n + 1
                    Button { live.mode?.rivals(n) } label: {
                        Text("\(n)").font(.game(u * 1.9, 700)).foregroundColor(on ? ThievesView.ink : .white)
                            .frame(width: u * 5, height: u * 4.6)
                            .background(RoundedRectangle(cornerRadius: u).fill(on ? Color.white : .clear))
                            .overlay(RoundedRectangle(cornerRadius: u).strokeBorder(Color.white.opacity(on ? 1 : 0.35), lineWidth: 2))
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(MenuPress())
                }
            }
            HStack(spacing: u * 1.6) { key(.back, "Back"); key(.confirm, "Play") }
            #endif
        }
    }
    private func seat(_ s: ThievesBoard.Seat) -> some View {
        let grey = Color(hex: UIPalette.thievesGrey)
        let paint = s.paint.map { Color(hex: $0) }
        return VStack(spacing: u * 0.4) {
            Text(s.title).font(.game(u * 2.6, 700))
            Text(s.sub).font(.game(u * 1.35, 700))
        }
        .foregroundColor(s.joined ? ThievesView.ink : paint ?? grey)
        .frame(width: u * 17, height: u * 11)
        .background(RoundedRectangle(cornerRadius: u * 1.4).fill(s.joined ? paint ?? .clear : .clear))
        .overlay(RoundedRectangle(cornerRadius: u * 1.4).strokeBorder(paint ?? Color.white.opacity(0.25),
                                                                     style: StrokeStyle(lineWidth: u * 0.35, dash: paint == nil ? [u, u * 0.7] : [])))
    }
    private func results(_ b: ThievesBoard) -> some View {
        sheet {
            title(b.winner, Color(hex: b.winnerPaint))
            HStack(spacing: u * 1.4) {
                ForEach(Array(b.podium.enumerated()), id: \.offset) { _, c in
                    VStack(spacing: u * 0.4) {
                        Text(c.name).font(.game(u * 1.35, 700))
                        Text("$\(c.cash)").font(.game(u * 2.6, 700))
                        Text("\(c.fares) dropped off · \(c.steals) stolen").font(.game(u * 1.2, 700))
                    }
                    .foregroundColor(ThievesView.ink)
                    .lineLimit(1).minimumScaleFactor(0.7)
                    .frame(width: u * 16.4, height: u * 11)
                    .background(RoundedRectangle(cornerRadius: u * 1.4).fill(Color(hex: c.paint)))
                }
            }
            #if os(tvOS)
            HStack(spacing: u * 3) { key(.confirm, "Play again"); key(.back, "Change players") }
            #else
            HStack(spacing: u * 1.6) { key(.back, "Change robots"); key(.confirm, "Play again") }
            #endif
        }
    }
    private var pause: some View {
        sheet {
            title("Paused", .white)
            #if os(tvOS)
            HStack(spacing: u * 3) { key(.confirm, "Resume"); key(.back, "End round") }
            #else
            HStack(spacing: u * 1.6) { key(.back, "End round"); key(.confirm, "Resume") }
            #endif
        }
    }

    /// Where the pedals are, by what is in hand: the solo game's.
    private var controls: some View {
        Text(ThievesView.CONTROLS).font(.game(u * 1.4, 700)).foregroundColor(Color(hex: UIPalette.thievesGrey))
    }
    #if os(tvOS)
    private static var CONTROLS: String { Gamepad.shared.thievesControls }
    private func key(_ face: Gamepad.Face, _ text: String) -> some View {
        HStack(spacing: u * 0.7) {
            PadBadge(face: face, size: u * 2.8)
            Text(text).font(.game(u * 1.9, 700)).foregroundColor(.white)
        }
    }
    #else
    private static let CONTROLS = ""
    private enum Face { case confirm, back }
    private func key(_ face: Face, _ text: String) -> some View {
        Button { press(face == .confirm ? .go : .back) } label: {
            Text(text).font(.game(u * 2.1, 700)).foregroundColor(face == .confirm ? ThievesView.ink : .white)
                .padding(.horizontal, u * 2.6).frame(minWidth: u * 14).frame(height: max(46, u * 4.8))
                .background(RoundedRectangle(cornerRadius: u).fill(face == .confirm ? ThievesView.yellow : Color.white.opacity(0.16)))
                .contentShape(Rectangle())
        }
        .buttonStyle(MenuPress())
    }
    #endif
}
