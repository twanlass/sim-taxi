import Foundation

// game/packopening.js: opening a pack of new parts. The lights go down and the pack comes up big, a finger
// along its top tears the foil, and the cards burst from it face down to be turned over. Then they land on
// top of the deck (GarageDeck.swift). What it looks like is UI/GarageMenuView.swift.
//
// Everything is in the deck's stage units, and the pack and the cards are its things on springs. The money
// goes as the foil gives way, never before: a tap well beside a whole pack puts it back for nothing.

final class PackOpening {
    /// The pack as laid out, and where on it the foil tears: just under the checks its picture opens with.
    static let W = 300.0, H = 438.0, CUT = 68.0, BIG = 0.71, TOOTH = 6.0
    /// Colors a scrap of foil may be: indexes into the view's list.
    static let FOILS = 6
    private static let FADE = 0.35
    /// How much of the strip goes to each click under the finger.
    private static let TEAR_STEP = 0.07

    enum Phase { case rising, tear, burst, reveal, home, over }
    struct Bit { var x, y, vx, vy, r, vr, w, h, life: Double; var foil: Int }

    private(set) var phase = Phase.rising
    private(set) var cards: [DeckCard] = []
    private(set) var bits: [Bit] = []
    /// How much of the strip has been torn, from which end (1: the left), and how far the torn piece has flown.
    private(set) var cut = 0.0, dir = 1.0, fly = 0.0
    private(set) var tilt = (x: 0.0, y: 0.0), jolt = (x: 0.0, y: 0.0)
    private(set) var dim = 0.0, flash = 0.0, label = "Tear it open", labelAlpha = 1.0
    private(set) var t = 0.0
    let pack: DeckCard

    private let w: Double, h: Double, cx: Double, cy: Double, slit: Double, wide: Double
    private let calm: Bool
    private let rand: () -> Double
    private let onFeel: (String) -> Void
    private let onPaid: () -> Void, onDone: ([DeckCard]) -> Void, onCancel: () -> Void
    private var todo: [(at: Double, run: () -> Void)] = []
    private var cutTo = 0.0
    private var gripped = false, stroke = false, auto = false, faded = false, hushed = false
    private var finger: (x: Double, y: Double)?

    /// `onPaid` as the foil gives way: whoever is asked answers with `deal`. `onDone` when the cards have all
    /// been seen, `onCancel` for a pack put back whole.
    init(width: Double, height: Double, pack: DeckCard, calm: Bool, rand: @escaping () -> Double, onFeel: @escaping (String) -> Void = { _ in },
         onPaid: @escaping () -> Void, onDone: @escaping ([DeckCard]) -> Void, onCancel: @escaping () -> Void) {
        w = width; h = height; self.pack = pack; self.calm = calm; self.rand = rand
        self.onFeel = onFeel
        self.onPaid = onPaid; self.onDone = onDone; self.onCancel = onCancel
        cx = width / 2
        cy = height / 2 - 3
        slit = cy + (PackOpening.CUT - PackOpening.H / 2) * PackOpening.BIG
        wide = PackOpening.W * PackOpening.BIG
        pack.z = 700; pack.held = false; pack.k = 120
        pack.go(cx, cy, 0, PackOpening.BIG)
        after(0.38) { [unowned self] in if self.phase == .rising { self.phase = .tear } }
    }

    var busy: Bool { phase != .over && phase != .home }
    /// Whether the pack is on show, as three pieces and a light.
    var showing: Bool { phase == .rising || phase == .tear || (phase == .burst && !pack.dropped) }
    /// The dot that shows where to tear, until someone does.
    var hint: Bool { phase == .tear && cutTo == 0 && finger == nil }
    /// The light out of the slit.
    var glow: Double { clamp(min(1, cut * 1.8) - fly * 1.6, 0, 1) }

    private func clamp(_ v: Double, _ a: Double, _ b: Double) -> Double { max(a, min(b, v)) }
    private func between(_ a: Double, _ b: Double) -> Double { a + rand() * (b - a) }
    private func after(_ seconds: Double, _ run: @escaping () -> Void) { todo.append((t + seconds, run)) }

    private func spray(_ x: Double, _ y: Double, _ n: Int, _ speed: Double, _ up: Double = 0, _ spread: Double = .pi * 2) {
        for _ in 0..<(calm ? n / 6 : n) {
            let a = -Double.pi / 2 + between(-0.5, 0.5) * spread
            let v = speed * between(0.35, 1)
            bits.append(Bit(x: x, y: y, vx: cos(a) * v, vy: sin(a) * v - up, r: between(0, 6), vr: between(-14, 14),
                            w: between(4, 11), h: between(3, 7), life: between(0.7, 1.7), foil: Int(rand() * Double(PackOpening.FOILS)) % PackOpening.FOILS))
        }
    }
    private func burst() {
        onFeel("burst")
        phase = .burst
        gripped = false
        cutTo = 1
        hushed = true
        flash = calm ? 0.2 : 0.72
        spray(cx, slit, 110, 760, 180, .pi * 1.25)
        onPaid()
    }
    func deal(_ dealt: [DeckCard]) {
        guard phase == .burst, cards.isEmpty else { return }
        cards = dealt
        let mid = Double(cards.count - 1) / 2
        for (i, c) in cards.enumerated() {
            // They come up out of the mouth of the pack, behind its front.
            let side = Double(i) - mid
            c.x = cx; c.y = cy + 20; c.s = 0.45; c.r = 0; c.z = 690 - i; c.k = 150
            c.flip = 0; c.turned = false; c.wait = true
            c.go(cx + side * 12, cy + 10, side * 3, 0.475)
            after(0.12 + Double(i) * 0.055) { [cx, cy] in
                c.vy = -900
                c.go(cx + side * 70, cy - 74 + abs(side) * 10, side * 10, 0.55)
            }
        }
        after(0.26) { [unowned self] in
            self.pack.k = 60
            self.pack.go(self.cx, self.h + 300, 16, PackOpening.BIG * 0.95)
        }
        after(0.76) { [unowned self] in
            self.pack.drop()
            for (i, c) in self.cards.enumerated() { self.after(Double(i) * 0.08) { c.z = 700 + i; c.k = 190; c.wait = false } }
            self.phase = .reveal
            self.label = RunEnd.CONTINUE
            self.hushed = false
            if self.cards.isEmpty { self.home() }
        }
    }
    /// The cards in a row: how far apart, and how big.
    private var spread: (pitch: Double, s: Double) {
        let pitch = min(232, (w - 40) / Double(max(1, cards.count)))
        return (pitch, min(0.64, (pitch - 12) / 264))
    }
    /// How far down the pack or the cards reach: the line under them stays clear of it.
    var low: Double { cards.isEmpty || phase == .burst ? cy + PackOpening.H / 2 * PackOpening.BIG : cy + 4 + 167 * spread.s }
    private func flip(_ c: DeckCard) {
        guard !c.turned, phase == .reveal else { return }
        onFeel("card")
        c.turned = true
        c.z = 740
        c.vs += 1.3
        after(0.11) { [unowned self] in self.spray(c.to.x, c.to.y, 22, 380, 60) }
        if cards.contains(where: { !$0.turned }) { return }
        hushed = true
        after(1) { [unowned self] in self.home() }
    }
    private func home() {
        guard phase == .reveal else { return }
        phase = .home
        faded = true
        for c in cards { c.flip = 1 }
        onDone(cards)
        after(0.65) { [unowned self] in self.phase = .over }
    }
    func cancel() {
        guard phase == .tear, cutTo <= 0 else { return }
        phase = .home
        faded = true
        onCancel()
        after(0.4) { [unowned self] in self.phase = .over }
    }
    /// Without a finger: tear it, turn the next card over, or send them home.
    func advance() {
        if phase == .tear { auto = true }
        else if phase == .reveal {
            if let c = cards.first(where: { !$0.turned && !$0.wait }) { flip(c) } else if cards.allSatisfy({ $0.turned }) { home() }
        }
    }

    func down(_ x: Double, _ y: Double) {
        finger = (x, y)
        if phase == .tear && abs(x - cx) < 190 && y < cy - 10 {
            gripped = true
            if cutTo == 0 { dir = x < cx ? 1 : -1 }
        }
        // Only a touch that starts here counts: the finger that tore the pack may still be down.
        stroke = phase == .reveal
        guard stroke else { return }
        if let c = cards.first(where: { !$0.wait && abs($0.x - x) < 136 * $0.s && abs($0.y - y) < 190 * $0.s }) { flip(c) }
        // A tap beside them turns the next one: the line says to tap, not where.
        else { advance() }
    }
    func move(_ x: Double, _ y: Double) {
        finger = (x, y)
        if phase == .tear && gripped {
            let u = (x - (cx - wide / 2)) / wide
            let had = cutTo
            cutTo = clamp(max(cutTo, dir > 0 ? u : 1 - u), 0, 1)
            if (cutTo / PackOpening.TEAR_STEP).rounded(.down) > (had / PackOpening.TEAR_STEP).rounded(.down) { onFeel("tear") }
            if cutTo > had { spray(cx + ((dir > 0 ? cutTo : 1 - cutTo) - 0.5) * wide, slit, Int(((cutTo - had) * 26).rounded(.up)), 260, 60, 2.4) }
            if cutTo > 0.93 { burst() }
        }
        // A stroke along the row turns them as it goes.
        if phase == .reveal && stroke { for c in cards where !c.wait && abs(c.x - x) < 60 && abs(c.y - y) < 115 { flip(c) } }
    }
    func up(_ x: Double, tap: Bool) {
        finger = nil
        gripped = false
        if tap && abs(x - cx) > 150 { cancel() }
    }

    func tick(_ dt: Double) {
        if phase == .over { return }
        t += dt
        let due = todo.filter { $0.at <= t }
        todo.removeAll { $0.at <= t }
        for d in due { d.run() }
        if phase == .over { return }
        if auto && phase == .tear {
            cutTo = min(1, cutTo + dt * 2.6)
            if cutTo == 1 { burst() }
        }
        cut += (cutTo - cut) * (1 - exp(-dt * 26))
        dim = faded ? max(0, dim - dt * 0.88 / PackOpening.FADE) : min(0.88, dim + dt * 0.88 / 0.3)
        labelAlpha = clamp(labelAlpha + (faded || hushed ? -dt : dt) / PackOpening.FADE, 0, 1)
        flash = max(0, flash - dt * (calm ? 0.2 : 0.72) / 0.42)
        let sway = calm ? 0.0 : 1
        if showing {
            let on = phase == .tear ? finger : nil
            let soft = 1 - exp(-dt * 9)
            tilt.y += ((on.map { clamp(($0.x - cx) / 9, -20, 20) } ?? sin(t / 0.9) * 9 * sway) - tilt.y) * soft
            tilt.x += ((on.map { clamp((cy - $0.y) / 11, -14, 14) } ?? cos(t / 1.1) * 5 * sway) - tilt.x) * soft
            let shake = phase == .tear ? cut * 5.2 * sway : 0
            jolt = shake > 0 ? (between(-shake, shake), between(-shake, shake)) : (0, 0)
            if phase == .burst { fly += dt * 3.2 }
        }
        if phase == .reveal {
            let (pitch, s) = spread
            for (i, c) in cards.enumerated() where !c.wait {
                let side = Double(i) - Double(cards.count - 1) / 2
                c.go(cx + side * pitch, cy + 4 + sin(t / 0.42 + Double(i) * 0.9) * (c.turned ? 1.5 : 4) * sway, c.turned ? 0 : side * 2, s)
            }
        }
        for c in cards where c.turned && c.flip < 1 { c.flip = calm ? 1 : min(1, c.flip + dt * 4.6) }
        let drag = exp(-dt * 1.7)
        for i in bits.indices {
            bits[i].life -= dt
            bits[i].vx *= drag
            bits[i].vy = bits[i].vy * drag + 720 * dt
            bits[i].x += bits[i].vx * dt
            bits[i].y += bits[i].vy * dt
            bits[i].r += bits[i].vr * dt
        }
        bits.removeAll { $0.life <= 0 || $0.y > h + 30 }
    }
}
