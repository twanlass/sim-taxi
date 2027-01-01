import Foundation
import simd

// game/letterhunt.js: the letter hunt, an off-duty event (BreakEvents.swift). DRIFT's first letter stands in a
// street near the taxi; driving through it starts the clock and the rest hop up out of the streets round it, one of
// them over the nearest arched bridge, where only a taxi in the air gets it. OffDuty.swift turns the events into cash
// and UI/LetterWordView.swift spells the word on screen. The numbers' reasons are in the web file.
//
// The meshes are the web's own `letter-hunt` group, grafted into the kit, and the streets a letter may stand in are
// baked for the app's one city (`letters` in opening.json, tools/openingstate.mjs). `-letterhunt classic` leaves it out.

let HUNT_WORD = "DRIFT"
let LETTER_PAY = 10.0
let WORD_BONUS = 60.0
private let SECONDS_PER_BLOCK = 3.0
private let SECONDS_FLAT = 10.0
private let LETTER_CAP = 3.2
private let FLOAT = 0.9
private let SKY_FLOAT = 3.7
private let TURN_SECS = 7.0
let BUZZ_SECS = 1.15
/// How long the finished hunt's time and count are kept for the bar: past the longest beat before the next shift.
let KEPT_SECS = 6.0
private let TAKE_R = 3.4
private let SKY_AIR = 1.2
private let OFFER_NEAR = 1.4
private let OFFER_FAR = 3.2
private let REACH = 3.6
private let APART = 1.3
private let IN = 0.5
private let IN_EVERY = 0.14
private let TAKE = 0.5
private let DROP = 0.45

private func clamp01(_ t: Double) -> Double { min(1, max(0, t)) }
private func pop(_ k: Double) -> Double { let c = clamp01(k) - 1; return 1 + 2.7 * c * c * c + 1.7 * c * c }

/// Where a letter may stand: a street's middle, or the top of an arched bridge (`half` its half-width).
struct LetterSpot: Equatable {
    var x: Double, z: Double
    var lanes: [String] = []
    var y = 0.0
    var half: Double? = nil
}
private func blocksApart(_ ax: Double, _ az: Double, _ b: LetterSpot) -> Double { (abs(ax - b.x) + abs(az - b.z)) / PITCH }
private func blocksApart(_ a: LetterSpot, _ b: LetterSpot) -> Double { blocksApart(a.x, a.z, b) }

/// `huntSeconds`: the clock for taking the nearest next each time.
private func huntSeconds(_ from: LetterSpot, _ spots: [LetterSpot]) -> Double {
    var left = spots, at = from, total = 0.0
    while !left.isEmpty {
        var best = 0
        for k in left.indices.dropFirst() where blocksApart(at, left[k]) < blocksApart(at, left[best]) { best = k }
        total += blocksApart(at, left[best])
        at = left.remove(at: best)
    }
    return ((total * SECONDS_PER_BLOCK + SECONDS_FLAT) / 5).rounded(.up) * 5
}

/// An off-duty event on a clock of its own in the shift bar (shiftpaper.js `timer`): the seconds left, what has been got
/// of its goal, and what stands for it beside the count (a letter, "food" or "present"). `name` is for VoiceOver. `spent` is one that is
/// over: its last time and count, with no clock, until the next shift.
struct EventTimer {
    var name: String, left: Double, done: Int, goal: Int, mark: String, spent: Bool
}

/// A letter's outline in caps, from src/game/logoglyphs.js.
struct LetterGlyph {
    var w: Double
    var contours: [[SIMD2<Double>]]
}

final class HuntLetter {
    let n: Int
    /// "gone" | "up" | "taken" | "drop"
    var phase = "gone"
    var age = 0.0
    var spot = LetterSpot(x: 0, z: 0)
    var shown = false
    var at = SIMD3<Double>(0, 0, 0)
    var yaw = 0.0
    var scale = 1.0
    init(_ n: Int) { self.n = n }
}

final class LetterHunt {
    enum Event {
        case offered
        case withdrawn(got: Int)
        case started(seconds: Double)
        case letter(n: Int, value: Double, left: Int, sky: Bool)
        case finished(got: Int, of: Int, whole: Bool, bonus: Double)
    }
    struct State {
        /// "idle" | "offer" | "run"
        var phase = "idle"
        var clock = 0.0, limit = 0.0, elapsed = 0.0
        /// `elapsed` when the last one finished.
        var over = -Double.infinity
        var got = [Bool](repeating: false, count: HUNT_WORD.count)
    }
    private(set) var state = State()
    let letters = (0..<HUNT_WORD.count).map { HuntLetter($0) }
    private let rng: Rng
    private let streets: [LetterSpot], bridges: [LetterSpot]

    init(rng: Rng, streets: [LetterSpot], bridges: [LetterSpot]) {
        self.rng = rng; self.streets = streets; self.bridges = bridges
    }

    private func stand(_ l: HuntLetter, _ spot: LetterSpot, _ delay: Double = 0) {
        l.phase = "up"
        l.age = -delay
        l.spot = spot
    }
    private func leave(_ l: HuntLetter, _ phase: String) {
        if l.phase != "up" { return }
        l.phase = l.age > 0 ? phase : "gone"
        l.age = 0
    }
    private func free(_ taken: [XZ]) -> [LetterSpot] {
        streets.filter { s in !s.lanes.contains(where: isLaneClosed) && !taken.contains { hypot($0.x - s.x, $0.z - s.z) < PITCH * 0.45 } }
    }
    private func chooseOffer(_ taxi: XZ, _ taken: [XZ]) -> LetterSpot? {
        let ok = free(taken).filter { let b = blocksApart(taxi.x, taxi.z, $0); return b >= OFFER_NEAR && b <= OFFER_FAR }
        return ok.isEmpty ? nil : rng.pick(ok)
    }
    private func deal(_ first: LetterSpot, _ taken: [XZ]) {
        let rest = letters.dropFirst()
        var spots = [LetterSpot?](repeating: nil, count: rest.count)
        if var near = bridges.first {
            for b in bridges.dropFirst() where blocksApart(b, first) < blocksApart(near, first) { near = b }
            spots[rng.int(0, rest.count - 1)] = near
        }
        let pool = free(taken)
        for k in spots.indices where spots[k] == nil {
            let placed = [first] + spots.compactMap { $0 }
            func room(_ s: LetterSpot) -> Double { placed.map { blocksApart(s, $0) }.min()! }
            let open = pool.filter { blocksApart($0, first) <= REACH && room($0) >= APART }
            if !open.isEmpty { spots[k] = rng.pick(open); continue }
            var any: LetterSpot? = nil
            for s in pool where any.map({ room(s) > room($0) }) ?? true { any = s }
            spots[k] = any
        }
        for (k, l) in rest.enumerated() { if let s = spots[k] { stand(l, s, 0.15 + Double(k) * IN_EVERY) } }
        state.limit = huntSeconds(first, spots.compactMap { $0 })
        state.clock = state.limit
    }

    private func up() -> [HuntLetter] { letters.filter { $0.phase == "up" } }
    private func reached(_ l: HuntLetter, _ taxi: XZ, _ air: Double) -> Bool {
        if let half = l.spot.half { return abs(taxi.z - l.spot.z) < TAKE_R && abs(taxi.x - l.spot.x) < half && air > SKY_AIR }
        return hypot(taxi.x - l.spot.x, taxi.z - l.spot.z) < TAKE_R
    }
    private func take(_ l: HuntLetter, _ events: inout [Event]) {
        leave(l, "taken")
        state.got[l.n] = true
        events.append(.letter(n: l.n, value: LETTER_PAY, left: up().count, sky: l.spot.half != nil))
    }
    /// Whatever is still out drops through the road. How many letters the taxi got.
    private func end() -> Int {
        for l in letters { leave(l, "drop") }
        state.phase = "idle"
        return state.got.filter { $0 }.count
    }

    private func pose(_ l: HuntLetter, _ dt: Double) {
        l.age += dt
        if (l.phase == "taken" && l.age >= TAKE) || (l.phase == "drop" && l.age >= DROP) { l.phase = "gone" }
        l.shown = l.phase != "gone" && l.age > 0
        if !l.shown { return }
        let t = state.elapsed + Double(l.n) * 0.9
        var k = 1.0
        var lift = sin(t * 2.4) * 0.18
        var yaw = Double.pi / 4 + (t / TURN_SECS) * Double.pi * 2
        if l.phase == "up" {
            k = pop(l.age / IN)
            lift += sin(Double.pi * clamp01(l.age / IN)) * 1.6
        } else if l.phase == "taken" {
            let u = l.age / TAKE
            k = 1 + 0.35 * sin(Double.pi * min(1, u * 1.6)) - clamp01((u - 0.55) / 0.45)
            lift += 3.2 * (1 - (1 - u) * (1 - u))
            yaw += u * u * Double.pi * 3
        } else {
            let u = l.age / DROP
            lift -= u * u * (LETTER_CAP + FLOAT)
            k = 1 - 0.7 * u * u
        }
        l.at = SIMD3(l.spot.x, l.spot.y + (l.spot.half != nil ? SKY_FLOAT : FLOAT) + LETTER_CAP / 2 + lift, l.spot.z)
        l.yaw = yaw
        l.scale = max(0.001, k)
    }

    /// `air`: the taxi's height off the road. `open`: may the event be offered right now? `taken`: where other marks
    /// stand. `over`: the run has ended.
    func update(_ dt: Double, _ taxi: XZ?, air: Double = 0, open: Bool = false, taken: [XZ] = [], over: Bool = false) -> [Event] {
        var events: [Event] = []
        state.elapsed += dt
        let first = letters[0]
        if over {
            if state.phase != "idle" { events.append(.withdrawn(got: end())) }
        } else if state.phase == "idle", open, let taxi, letters.allSatisfy({ $0.phase == "gone" }) {
            if let spot = chooseOffer(taxi, taken) {
                state.got = state.got.map { _ in false }
                stand(first, spot)
                state.phase = "offer"
                events.append(.offered)
            }
        } else if state.phase == "offer" {
            if !open {
                leave(first, "drop")
                state.phase = "idle"
                events.append(.withdrawn(got: 0))
            } else if let taxi, reached(first, taxi, air) {
                state.phase = "run"
                deal(first.spot, taken)
                events.append(.started(seconds: state.limit))
                take(first, &events)
            }
        } else if state.phase == "run" {
            state.clock = max(0, state.clock - dt)
            if let taxi { for l in up() where l.age > 0 && reached(l, taxi, air) { take(l, &events) } }
            if up().isEmpty || state.clock <= 0 {
                state.over = state.elapsed
                let got = end(), whole = got == letters.count
                events.append(.finished(got: got, of: letters.count, whole: whole, bonus: whole ? WORD_BONUS : 0))
            }
        }
        for l in letters where l.phase != "gone" { pose(l, dt) }
        return events
    }

    /// The first letter has been taken: the break's countdown holds.
    func active() -> Bool { state.phase == "run" }
    func offerAt() -> XZ? { state.phase == "offer" ? XZ(x: letters[0].spot.x, z: letters[0].spot.z) : nil }
    /// The nearest letter still out, for the edge arrow.
    func nextMark(_ taxi: XZ) -> XZ? {
        if state.phase != "run" { return nil }
        var best: XZ? = nil, bestD = Double.infinity
        for l in up() {
            let d = hypot(l.spot.x - taxi.x, l.spot.z - taxi.z)
            if d < bestD { bestD = d; best = XZ(x: l.spot.x, z: l.spot.z) }
        }
        return best
    }
    /// What the shift bar shows in a shift's own place: the seconds left, and the letters got. Once it is over the last of
    /// both stay up, `spent`, until the next shift; out of time, the 3D clock springs open first (`BUZZ_SECS`).
    func timer() -> EventTimer? {
        let since = state.elapsed - state.over, running = state.phase == "run"
        if !running && since >= KEPT_SECS { return nil }
        let done = state.got.filter { $0 }.count
        return EventTimer(name: "Letters", left: state.clock, done: done, goal: letters.count, mark: String(HUNT_WORD.prefix(1)),
                          spent: !running && (done == letters.count || since >= BUZZ_SECS))
    }
    /// The old bars' words and clock while it runs.
    func label() -> String? { state.phase == "run" ? "Grab the letters" : nil }
    func seconds() -> Int? { state.phase == "run" ? Int(state.clock.rounded(.up)) : nil }
    func reset() {
        _ = update(0, nil, over: true)
        for l in letters { l.phase = "gone"; l.shown = false }
        state.got = state.got.map { _ in false }
        state.elapsed = 0
        state.over = -Double.infinity
    }

    private var group: KitNode?
    private var nodes: [KitNode] = []
    func pose(kit: Kit) {
        if group == nil {
            guard let run = kit.node("letter-hunt") else { return }
            group = run
            nodes = letters.compactMap { kit.node("hunt-letter-\($0.n)", under: run) }
        }
        group?.visible = letters.contains { $0.shown }
        for (l, node) in zip(letters, nodes) {
            node.visible = l.shown
            if !l.shown { continue }
            node.setPosition(l.at.x, l.at.y, l.at.z)
            node.setEuler(0, l.yaw, 0)
            node.setScale(l.scale)
        }
    }
}
