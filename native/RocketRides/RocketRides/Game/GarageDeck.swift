import Foundation

// game/garagecards.js: the garage's menu as a deck of cards. A stack on the left with one card on top, the
// taxi on the right. Left sends the top card to the bottom of the stack, right puts it on the taxi, and what
// is on stands small beside a Buy button with the total. Nothing is charged for trying.
//
// This is the deck's rules, springs and gestures, in units of a stage `STAGE` along the screen's short side;
// UI/GarageMenuView.swift draws it after every `tick` and hands it the finger.

/// A card or the pack, on its own springs.
final class DeckCard {
    let id: String
    var row: GarageRow
    /// Its scale on top of the deck.
    let full: Double
    var x: Double, y: Double, r = 0.0, s: Double
    var vx = 0.0, vy = 0.0, vr = 0.0, vs = 0.0
    var k = 210.0, z = 10
    var held = false, out = false, from = 0.0
    /// Coming back from the bottom of the stack to the top of it (`GarageDeck.previous`): behind the others until it is clear.
    var under = false
    var to: (x: Double, y: Double, r: Double, s: Double)
    /// How much shade is on it: with no edge to a card, the ones further down the stack are told apart by it.
    var shade = 0.0
    /// Over the taxi, far enough that letting go puts it on.
    var trying = false
    /// Face up at 1 and face down at 0, for a card out of the pack.
    var flip = 1.0, turned = true, wait = false
    private(set) var dropped = false

    init(_ row: GarageRow, x: Double, y: Double) {
        id = row.id
        self.row = row
        full = row.id == GarageDeck.PACK ? GarageDeck.PACK_TOP : GarageDeck.TOP
        self.x = x; self.y = y
        s = full
        to = (x, y, 0, full)
    }
    var pack: Bool { id == GarageDeck.PACK }
    /// As laid out, before its scale.
    var size: (w: Double, h: Double) { pack ? (PackOpening.W, PackOpening.H) : GarageDeck.CARD }
    func go(_ x: Double, _ y: Double, _ r: Double = 0, _ s: Double? = nil) { to = (x, y, r, s ?? to.s) }
    func drop() { dropped = true }
    fileprivate func has(_ px: Double, _ py: Double) -> Bool {
        let a = -r * .pi / 180, dx = px - x, dy = py - y
        return abs(dx * cos(a) - dy * sin(a)) < size.w / 2 * s && abs(dx * sin(a) + dy * cos(a)) < size.h / 2 * s
    }
}

final class GarageDeck: GarageMenu {
    static let PACK = "pack", STAGE = 390.0
    static let CARD = (w: 258.0, h: 334.0)
    /// Scales: the card on top, the pack there, and one that is on the taxi.
    static let TOP = 0.75, PACK_TOP = 0.572, PICK = 0.21
    let frame = (wide: 6.73, tall: 5.96, y: 3.05)
    /// How far right letting go puts it on, and left for the next; or this fast, and at least this far.
    private static let REACH = 70.0, FLICK = (v: 0.35, d: 18.0), TRAIL = 0.11, SLOP = 7.0
    /// One you can't afford comes no further than this however far it is pulled, as if on a spring.
    private static let HEAVY = (most: 40.0, over: 120.0)
    /// `SWIPE_UP` in garagecards.js: a swipe right goes back a card, a tap or a swipe up puts the top one on.
    static let SWIPE_UP = UserDefaults.standard.string(forKey: "shopswipe") != "classic"
    /// Seconds the counter stays red after it.
    private static let SHORT_FOR = 1.6
    /// A card sent left goes this far from the stack, then back under it once it no longer overlaps.
    private static let ASIDE = 206.0, CLEAR = 190.0
    static let SHAKE = 0.32
    /// The stack shifts as the phone is turned in the hand, as if its cards lay at different depths: the top one
    /// `top` at the most, each one under it `each` less. The gyroscope's speed added up, with `home` seconds to
    /// forget it in, so however the phone is held is level.
    private static let TILT = (full: 0.2, home: 2.5, most: 0.6, top: 14.0, each: 7.0)
    /// The gyroscope's own x and y, on a screen turned `degrees` from upright.
    static func onScreen(_ x: Double, _ y: Double, _ degrees: Double) -> (x: Double, y: Double) {
        let a = degrees * .pi / 180
        return (x * cos(a) - y * sin(a), x * sin(a) + y * cos(a))
    }

    struct Plan: Equatable {
        var k = 1.0, W = 844.0, H = GarageDeck.STAGE, wide = true
        var deckX = 165.0, deckY = 200.0, right = 14.0, bottom = 14.0
        var taxiX = 600.0, taxiY = 170.0
        /// The hazard ring on the room's floor, as its camera sees it: middle and half sizes.
        var ringY = 300.0, ringW = 100.0, ringH = 30.0
    }
    /// Who answers: the room.
    var onWear: ([String]) -> Void = { _ in }, onRoll: () -> Void = {}, onPay: () -> Void = {}, onExit: () -> Void = {}
    var onDrag: (Double, Bool) -> Void = { _, _ in }
    /// `haptic(name)`.
    var onFeel: (String) -> Void = { _ in }
    /// The view's: draw what is here, the notch in screen points, and how wide the Buy button came out in stage units.
    var onFrame: () -> Void = {}
    var insets: () -> (top: Double, right: Double, bottom: Double, left: Double) = { (0, 0, 0, 0) }
    var payWidth = 146.0
    /// `BUY_PAPER` and `SCRAP` in garagecards.js: the Buy button as the Shop button's torn yellow scrap.
    static let BUY_PAPER = UserDefaults.standard.string(forKey: "buybutton") != "classic"
    /// `FOIL_BACK` in cardback.js: the back of a Mystery Card in the hologram of the pack's sticker.
    static let FOIL_BACK = UserDefaults.standard.string(forKey: "cardback") != "classic"
    static let SCRAP = (w: 168.0, h: 52.0, up: 11.0, pad: 22.0, gap: 38.0)
    var calm: () -> Bool = { false }
    /// How fast the phone is turning about the screen's own axes, radians a second.
    var turning: () -> (x: Double, y: Double) = { (0, 0) }
    var rand: () -> Double = { mathRandom() }

    private(set) var plan = Plan()
    /// Every card and pack on the stage; the deck, top one first; and what is on the taxi and not paid for.
    private(set) var things: [DeckCard] = [], deck: [DeckCard] = [], picks: [DeckCard] = []
    private(set) var show: PackOpening?
    private(set) var isOpen = false, isAway = true
    private(set) var clock = 0.0
    /// The page about what was just bought, over all of this (`GarageMenu.cover`): who to tell once it is read, and when it
    /// came up. It does not hear a tap before it is down.
    private var covered: (tapped: () -> Void, at: Double)?
    static let LESSON_READY = 1.0
    /// It has come up, by the part it is about, or gone (UI/ShopPageView.swift).
    var onCover: (String?) -> Void = { _ in }
    /// What the counter reads, and whether it is running down.
    private(set) var cash = 0.0, counting = false
    /// How much of the counter, Exit and the button there is; and of the ring, lit up while a card is over it.
    private(set) var bar = 0.0, ring = 0.0, near = false
    /// When the button, the counter and the pack were last shaken no, in `clock`'s seconds.
    private(set) var shook = (pay: -9.0, cash: -9.0, pack: -9.0, card: -9.0)
    /// The card that was shaken, and whether the counter is still red for it.
    private(set) weak var refused: DeckCard?
    var cashNo: Bool { refused != nil && clock - shook.cash < GarageDeck.SHORT_FOR }

    private var have = 0.0, paidNow = false
    private var count: (from: Double, to: Double, at: Double)?
    private var todo: [(at: Double, run: () -> Void)] = []
    private var worn: [String] = []
    private var idle = 0.0, learned = false, turned = (x: 0.0, y: 0.0)
    /// The same in degrees, never forgotten: what the pack's sticker shimmers by.
    private var spun = (x: 0.0, y: 0.0)
    private enum Grip { case lift, pack, card, pick, none }
    private struct Drag {
        var x0, y0, lastX, gx, gy: Double
        var tap = true, told = false, trail: [(t: Double, x: Double, y: Double)], kind = Grip.lift, card: DeckCard? = nil
    }
    private var drag: Drag?

    var total: Double { picks.reduce(0) { $0 + ($1.row.price ?? 0) } }
    var short: Bool { total > have }
    var payText: String { short && !GarageDeck.BUY_PAPER ? "\(usd(total - have)) short" : "Buy \(usd(total))" }
    func usd(_ n: Double) -> String { "$\(Int(n.rounded()))" }

    private func after(_ s: Double, _ run: @escaping () -> Void) { todo.append((clock + s, run)) }
    private func make(_ row: GarageRow) -> DeckCard {
        let c = DeckCard(row, x: plan.deckX, y: plan.H + 200)
        things.append(c)
        return c
    }

    // MARK: The frame

    private func move(_ dt: Double) {
        let h = dt / 4, still = calm()
        for _ in 0..<4 {
            for c in things {
                // Under a finger it is stiff enough to be the finger's; let go, it overshoots a little.
                let k = c.held ? 2600 : c.k
                let d = 2 * k.squareRoot() * (c.held ? 0.98 : still ? 1 : 0.72)
                func spring(_ p: inout Double, _ v: inout Double, _ to: Double) {
                    v += ((to - p) * k - v * d) * h
                    p += v * h
                }
                spring(&c.x, &c.vx, c.to.x)
                spring(&c.y, &c.vy, c.to.y)
                spring(&c.r, &c.vr, c.to.r)
                spring(&c.s, &c.vs, c.to.s)
            }
        }
    }
    private func turn(_ dt: Double) {
        let rate = isAway ? (x: 0, y: 0) : turning(), keep = exp(-dt / GarageDeck.TILT.home), most = GarageDeck.TILT.most
        turned = (max(-most, min(most, turned.x + rate.x * dt)) * keep, max(-most, min(most, turned.y + rate.y * dt)) * keep)
    }
    private func spin(_ dt: Double) {
        guard !isAway, !calm() else { return }
        let rate = turning(), x = rate.x * 180 / .pi, y = rate.y * 180 / .pi
        // Under this is the hand's own tremble.
        if abs(x) > 0.6 { spun.x += x * dt }
        if abs(y) > 0.6 { spun.y += y * dt }
    }
    /// The pack's sticker, a hologram (`shine`): it stands dead still until the phone turns in the hand or the pack is
    /// moved, and then its colors (degrees) and its glare (-1 to 1) run across it by that much.
    func shine(_ c: DeckCard) -> (turn: Double, glare: Double) {
        let x = spun.y + c.r + (c.x - plan.deckX) * 0.12, y = spun.x + (c.y - plan.deckY) * 0.12
        return ((x * 4 + y * 3).rounded(), sin((x + y * 0.6) * 0.07))
    }
    /// The same for the back of a card out of the pack (`shineBacks`), glare 0 to 1. Its slow bob in the air is not the
    /// player moving it, so its height is left out: only going sideways, tilting and turning over count.
    func shineBack(_ c: DeckCard) -> (turn: Double, glare: Double) {
        let tip = spun.y + c.r + c.flip * 60, off = c.x - plan.W / 2
        return (((tip + off * 0.12) * 4 + spun.x * 3).rounded(), 0.5 + 0.5 * sin((tip + off * 0.02 + spun.x * 0.6) * 0.07))
    }
    /// Where each one belongs.
    private func lay() {
        let hide = isAway || show?.busy == true, still = calm()
        // Until someone has put a card on, the top one leans towards the taxi now and then.
        let beat = idle.truncatingRemainder(dividingBy: 3.2)
        let lean = learned || calm() || drag != nil || hide || beat >= 0.9 || idle <= 3.2 ? 0 : max(0, sin(beat / 0.9 * .pi)) * 22
        for (i, c) in deck.enumerated() where !c.held {
            c.z = 60 - i
            c.shade = hide || c.out || c.under ? 0 : min(0.42, Double(i) * 0.14)
            if hide || clock < c.from { c.go(plan.deckX, plan.H + 190, 0, c.full); continue }
            if c.out && c.x < plan.deckX - GarageDeck.CLEAR { c.out = false }
            if c.under && c.x < plan.deckX - GarageDeck.CLEAR { c.under = false }
            if c.under { c.z = 5; c.go(plan.deckX - GarageDeck.ASIDE, plan.deckY + 12, -14, c.full); continue }
            if c.out { c.z = 95; c.go(plan.deckX - GarageDeck.ASIDE, plan.deckY + 12, -14, c.full); continue }
            let n = Double(i), by = still ? 0 : GarageDeck.TILT.top - n * GarageDeck.TILT.each
            let lx = i != 0 || GarageDeck.SWIPE_UP ? 0 : lean, ly = i == 0 && GarageDeck.SWIPE_UP ? -lean : 0
            c.go(plan.deckX + n * 10 + lx + tanh(turned.y / GarageDeck.TILT.full) * by,
                 plan.deckY + n * 5 + ly + tanh(turned.x / GarageDeck.TILT.full) * by, i == 0 ? -2 + lx * 0.1 : n * 2.5, c.full * (1 - n * 0.04))
        }
        let x1 = plan.W - plan.right - (GarageDeck.BUY_PAPER ? max(GarageDeck.SCRAP.w, payWidth) + GarageDeck.SCRAP.gap : max(146, payWidth) + 46)
        let x0 = plan.wide ? plan.deckX + 172 : plan.right + 30
        let pitch = min(62, (x1 - x0) / Double(max(1, picks.count - 1)))
        for (i, c) in picks.enumerated() {
            c.z = 70 + i
            c.go(x1 - Double(picks.count - 1 - i) * pitch, isAway ? plan.H + 90 : plan.H - plan.bottom - 36, 0, GarageDeck.PICK)
        }
    }
    func tick(_ seconds: Double) {
        let dt = min(0.05, seconds)
        clock += dt
        if drag == nil { idle += dt }
        let due = todo.filter { $0.at <= clock }
        todo.removeAll { $0.at <= clock }
        for d in due { d.run() }
        turn(dt)
        spin(dt)
        lay()
        show?.tick(dt)
        if show?.phase == .over { show = nil }
        things.removeAll { $0.dropped }
        move(dt)
        let hidden = isAway || show?.busy == true
        bar = max(0, min(1, bar + (hidden ? -dt : dt) / 0.3))
        let far = drag?.kind != .card ? 0 : GarageDeck.SWIPE_UP ? drag!.y0 + drag!.gy - drag!.card!.y : drag!.card!.x - (drag!.x0 + drag!.gx)
        ring = drag?.card.map { missing($0) > 0 || idleCard($0) } == true ? 0 : max(0, min(1, (far - 15) / 40))
        if let c = count {
            let u = min(1, (clock - c.at) / 0.5)
            cash = (c.from + (c.to - c.from) * u).rounded()
            if u >= 1 { count = nil }
        }
        counting = count != nil
        onFrame()
    }

    // MARK: What is on the taxi

    private func clash(_ a: String, _ b: String) -> Bool { a != b && partOf(a)?.spot != nil && partOf(a)?.spot == partOf(b)?.spot }
    /// How many dollars short of putting this one on too, or 0. What it would replace comes off, so that is not counted.
    func missing(_ c: DeckCard) -> Double {
        if picks.contains(where: { $0 === c }) { return 0 }
        return max(0, picks.reduce(c.row.price ?? 0) { $0 + (clash($1.id, c.id) ? 0 : $1.row.price ?? 0) } - have)
    }
    /// The repair with nothing to repair: in the deck all the same, but there is nothing to put on.
    private func idleCard(_ c: DeckCard) -> Bool { c.row.price == nil }
    func priceText(_ row: GarageRow) -> String { row.price.map(usd) ?? "OK" }
    /// Not enough money: the card and the counter shake, and the counter goes red for a moment. With nothing to put on, the card alone.
    private func refuse(_ c: DeckCard) {
        refused = c
        onFeel("refuse")
        if !idleCard(c) { shook.cash = clock }
        if c.pack { shook.pack = clock } else { shook.card = clock }
    }
    /// The taxi wears every pick, and the card under the finger in place of whatever it would replace.
    private func wear(_ id: String? = nil) {
        let ids = picks.map { $0.id }.filter { k in id.map { !clash(k, $0) } ?? true } + (id.map { [$0] } ?? [])
        if ids == worn { return }
        worn = ids
        onWear(ids)
    }
    func next() {
        guard let c = deck.first else { return }
        onFeel("card")
        deck.append(deck.removeFirst())
        c.out = true
        c.under = false
    }
    /// The one `next` last sent away, back on top: a swipe right, or a controller's left.
    func previous() {
        guard deck.count > 1 else { return }
        onFeel("card")
        let c = deck.removeLast()
        deck.insert(c, at: 0)
        c.out = false
        c.under = true
    }
    /// Put the top card on the taxi. The pack comes up to be opened instead.
    func apply() {
        guard let c = deck.first, !c.out, !c.under, !isAway, show == nil else { return }
        if missing(c) > 0 || idleCard(c) { refuse(c); return }
        learned = true
        onFeel("card")
        if c.pack { unwrap(c); return }
        for o in picks where clash(o.id, c.id) {
            picks.removeAll { $0 === o }
            deck.append(o)
        }
        deck.removeAll { $0 === c }
        picks.append(c)
        wear()
    }
    func takeOff(_ c: DeckCard) {
        picks.removeAll { $0 === c }
        deck.insert(c, at: 0)
        wear()
    }
    func pay() {
        guard !picks.isEmpty, !paidNow, show == nil, !isAway else { return }
        if short { onFeel("refuse"); shook.pay = clock; return }
        onPay()
    }
    func exit() { if !isAway && show?.busy != true { onExit() } }
    private func unwrap(_ c: DeckCard) {
        if paidNow { return }
        deck.removeAll { $0 === c }
        wear()
        show = PackOpening(width: plan.W, height: plan.H, pack: c, calm: calm(), rand: rand, onFeel: { [unowned self] in self.onFeel($0) },
                           onPaid: { [unowned self] in self.onRoll() },
                           onDone: { [unowned self] cards in
                               for o in cards { o.k = 150; o.from = 0 }
                               self.after(0.6) { for o in cards { o.k = 210 } }
                               self.deck = cards + self.deck
                           },
                           onCancel: { [unowned self] in
                               c.k = 210
                               self.deck.insert(c, at: 0)
                           })
    }

    // MARK: One finger: on the deck it swipes the top card, on the taxi it turns the lift

    /// Screen points and seconds.
    func down(_ sx: Double, _ sy: Double, at t: Double) {
        guard drag == nil, !isAway, covered == nil else { return }
        let x = sx / plan.k, y = sy / plan.k
        var d = Drag(x0: x, y0: y, lastX: sx, gx: 0, gy: 0, trail: [(t, x, y)])
        idle = 0
        defer { drag = d }
        if let show, show.busy { d.kind = .pack; show.down(x, y); return }
        let hit = things.filter { $0.has(x, y) }.max { $0.z < $1.z }
        if let hit, picks.contains(where: { $0 === hit }) { d.kind = .pick; d.card = hit }
        else if hit.map({ h in deck.contains { $0 === h } }) == true || (abs(x - plan.deckX) < 130 && abs(y - plan.deckY) < 190) {
            // One that is still on its way round the stack is not on top of it yet.
            if let top = deck.first, !top.out, !top.under {
                d.kind = .card; d.card = top
                d.gx = top.x - x; d.gy = top.y - y
                top.held = true
                top.z = 480
            } else { d.kind = .none }
        } else { onDrag(0, true) }
    }
    func move(_ sx: Double, _ sy: Double, at t: Double) {
        guard var d = drag else { return }
        let x = sx / plan.k, y = sy / plan.k, dx = x - d.x0
        if (dx * dx + (y - d.y0) * (y - d.y0)).squareRoot() > GarageDeck.SLOP { d.tap = false }
        d.trail.append((t, x, y))
        if d.kind == .lift { onDrag(sx - d.lastX, true); d.lastX = sx }
        drag = d
        if d.kind == .pack { show?.move(x, y) }
        guard d.kind == .card, let c = d.card else { return }
        // How far it has come towards the taxi: up the screen, or to the right the old way.
        let up = GarageDeck.SWIPE_UP, on = up ? d.y0 - y : dx
        if on > 0 && (!up || on > abs(dx)) && (missing(c) > 0 || idleCard(c)) {
            let pull = GarageDeck.HEAVY.most * (1 - exp(-on / GarageDeck.HEAVY.over))
            if up { c.go(x + d.gx, d.y0 + d.gy - pull, -2 + dx * 0.06, c.full) }
            else { c.go(d.x0 + d.gx + pull, y + d.gy, -2 + pull * 0.06, c.full) }
            if on > GarageDeck.REACH && !d.told { drag?.told = true; refuse(c) }
            return
        }
        let over = on > GarageDeck.REACH && (!up || on > abs(dx))
        c.go(x + d.gx, y + d.gy, -2 + dx * 0.06, c.full * (over ? 1.06 : 1))
        if over == c.trying { return }
        c.trying = over
        near = over
        onFeel("snap")
        if !c.pack { wear(over ? c.id : nil) }
    }
    /// `lifted` is false for a touch the system took away.
    func up(_ sx: Double, _ sy: Double, at t: Double, lifted: Bool) {
        guard let d = drag else { return }
        drag = nil
        let x = sx / plan.k, y = sy / plan.k
        switch d.kind {
        case .none: return
        case .pack: show?.up(x, tap: lifted && d.tap); return
        case .lift: onDrag(0, false); return
        case .pick: if lifted, let c = d.card, picks.contains(where: { $0 === c }) { takeOff(c) }; return
        case .card: break
        }
        guard let c = d.card else { return }
        c.held = false
        c.trying = false
        near = false
        // Speed over the last tenth of a second: the last event alone reads zero when the lift comes a beat after it.
        let trail = d.trail.filter { t - $0.t < GarageDeck.TRAIL }
        let dx = x - d.x0
        let span = trail.isEmpty ? 16 : max(16, (t - trail[0].t) * 1000)
        let v = trail.count > 1 ? (x - trail[0].x) / span : 0, vy = trail.count > 1 ? (trail[0].y - y) / span : 0
        if lifted && deck.first === c {
            let dy = d.y0 - y
            let right = dx > GarageDeck.REACH || (v > GarageDeck.FLICK.v && dx > GarageDeck.FLICK.d)
            let left = dx < -GarageDeck.REACH || (v < -GarageDeck.FLICK.v && dx < -GarageDeck.FLICK.d)
            // Told once a swipe: the counter has said so already if it was pulled the whole way.
            if !GarageDeck.SWIPE_UP {
                if right { if !d.told { apply() } } else if left { next() }
            } else if d.tap || (dy > abs(dx) && (dy > GarageDeck.REACH || (vy > GarageDeck.FLICK.v && dy > GarageDeck.FLICK.d))) {
                if !d.told { apply() }
            } else if right { previous() }
            else if left { next() }
        }
        wear()
    }

    // MARK: A controller, on the Apple TV: one place at a time is its, and it works that place through the calls above

    enum PadSpot: Equatable { case deck, pick(Int), pay, exit }
    enum PadMove { case left, right, up, down }
    /// A controller works this deck, so one place on it is always lit.
    var byPad = false
    private var spot = PadSpot.deck
    /// The place that is lit, or nil for a finger's deck. What was there may have gone since: bought, or put on.
    var padSpot: PadSpot? {
        guard byPad else { return nil }
        switch spot {
        case .exit: return .exit
        case .deck: return !deck.isEmpty ? .deck : picks.isEmpty ? .exit : .pay
        case .pay: return !picks.isEmpty ? .pay : deck.isEmpty ? .exit : .deck
        case .pick(let i): return !picks.isEmpty ? .pick(min(i, picks.count - 1)) : deck.isEmpty ? .exit : .deck
        }
    }
    /// The deck on the left, Exit over it, and under it a row of what is on the taxi with Buy at its end.
    func padMove(_ way: PadMove) {
        guard let at = padSpot, !isAway, covered == nil, show?.busy != true else { return }
        idle = 0
        switch (at, way) {
        case (.deck, .right): if deck.count > 1 { next() }
        case (.deck, .left): previous()
        case (.deck, .down): if !picks.isEmpty { spot = .pay }
        case (.deck, .up): spot = .exit
        case (.exit, .down), (.exit, .left): spot = deck.isEmpty ? .pay : .deck
        case (.pay, .left): spot = .pick(picks.count - 1)
        case (.pick(let i), .left): spot = .pick(max(0, i - 1))
        case (.pick(let i), .right): spot = i + 1 < picks.count ? .pick(i + 1) : .pay
        case (.pay, .up), (.pick, .up): spot = deck.isEmpty ? .exit : .deck
        default: break
        }
    }
    func padPick() {
        if covered != nil { read(); return }
        guard let at = padSpot, !isAway else { return }
        idle = 0
        if let show, show.busy { show.advance(); return }
        switch at {
        case .deck: apply()
        case .pick(let i): takeOff(picks[i])
        case .pay: pay()
        case .exit: exit()
        }
    }
    /// The last thing put on comes off, and with nothing on, out. A pack not torn yet goes back for nothing.
    func padBack() {
        if covered != nil { read(); return }
        guard byPad, !isAway else { return }
        idle = 0
        if let show, show.busy { show.cancel(); return }
        if let last = picks.last { takeOff(last) } else { exit() }
    }

    // MARK: The room's calls

    var held: Bool { drag != nil }
    func cover(_ part: String?, _ tapped: @escaping () -> Void) {
        guard part != nil || covered != nil else { return }
        covered = part.map { _ in (tapped, clock) }
        if part != nil {
            drag?.card?.held = false
            drag = nil
            near = false
        }
        onCover(part)
    }
    /// A tap on the page, or a button.
    func read() {
        guard let page = covered, clock - page.at >= GarageDeck.LESSON_READY else { return }
        cover(nil) {}
        page.tapped()
    }

    func open(_ open: Bool) {
        isOpen = open
        guard open else { return }
        things = []; deck = []; picks = []; todo = []; worn = []
        show = nil; drag = nil; count = nil
        near = false; paidNow = false
        spot = .deck
        idle = 0; bar = 0; ring = 0; turned = (0, 0)
        shook = (-9, -9, -9, -9)
        refused = nil
    }
    func away(_ gone: Bool) {
        isAway = gone
        if gone { return }
        // Dealt in from the bottom of the stack up.
        for (i, c) in deck.enumerated() { c.from = clock + 0.07 * Double(deck.count - 1 - i) }
    }
    func place(_ w: Double, _ h: Double) -> (x: Double, y: Double, w: Double, h: Double) {
        let safe = insets()
        var p = Plan()
        p.wide = w > h
        p.k = min(w, h) / GarageDeck.STAGE
        p.W = w / p.k
        p.H = h / p.k
        p.right = 14 + safe.right / p.k
        p.bottom = 14 + max(0, safe.bottom / p.k - 8)
        p.deckX = p.wide ? max(0, safe.left / p.k - 12) + 128 + min(40, (p.W - 640) * 0.18) : 148
        p.deckY = p.wide ? p.H / 2 + 4 : p.H - p.bottom - 250
        let clear = p.wide ? (x: p.deckX + 130, y: 14.0, w: p.W - p.right - p.deckX - 130, h: p.H - p.bottom - 78)
            : (x: 10.0, y: 60 + safe.top / p.k, w: p.W - 20, h: p.H - p.bottom - 460 - safe.top / p.k)
        let u = min(clear.w / frame.wide, clear.h / frame.tall)
        p.taxiX = clear.x + clear.w / 2
        p.taxiY = clear.y + clear.h / 2
        p.ringY = p.taxiY + u * 2.87
        p.ringW = u * 3.4
        p.ringH = u * 0.92
        plan = p
        return (clear.x * p.k, clear.y * p.k, clear.w * p.k, clear.h * p.k)
    }
    /// `rows` is the repair and then the parts for sale. What can't be bought isn't in the deck, but for the repair, which is
    /// in every hand: on top of a damaged taxi's, behind the parts of a whole one's.
    func draw(_ sheet: GarageSheet) {
        have = sheet.cash
        paidNow = sheet.paid
        var list = sheet.rows.filter { $0.price != nil && !$0.sold }
        if let whole = sheet.rows.first(where: { $0.id == REPAIR_ID && $0.price == nil && !$0.sold }) { list.append(whole) }
        if let roll = sheet.roll { list.append(GarageRow(id: GarageDeck.PACK, name: "Mystery pack", does: ["Two more", "cards"], price: roll)) }
        func row(_ c: DeckCard) -> GarageRow? { list.first { $0.id == c.id } }
        // Paid for: into the taxi with them, one after another.
        for (i, c) in picks.filter({ row($0) == nil }).enumerated() {
            after(Double(i) * GarageRoom.LANDS.each) { [unowned self] in
                c.k = 420
                c.z = 90
                c.go(self.plan.taxiX, self.plan.taxiY, 0, 0.05)
                self.after(0.2) { c.drop() }
            }
        }
        picks.removeAll { row($0) == nil }
        for c in deck where row(c) == nil { c.drop() }
        deck.removeAll { row($0) == nil }
        worn = picks.map { $0.id }
        let shown = (deck + picks).map { $0.id }
        let fresh = list.filter { !shown.contains($0.id) && !($0.id == GarageDeck.PACK && show != nil) }.map(make)
        for c in things { if let r = row(c) { c.row = r } }
        if let show, show.phase == .burst { show.deal(fresh) }
        else {
            deck += fresh
            if !isAway { for c in fresh { c.from = clock + 0.3 } }
        }
        if count == nil { cash = have }
    }
    /// The counter running down.
    func spend(_ from: Double, _ to: Double) {
        count = (from, to, clock)
        cash = from
        counting = true
    }
}
