import Foundation

// game/upgrades.js: the garage shop's stock. What each part costs, what it does, which ones this taxi
// has, and what the garage has for it. Pure, over whatever store and dice it is handed.
//
// `armored` (the ram bar's share of a hit) is in Sim/Collisions.swift and `Gear` in FreeDrive.swift,
// where they are read: Sim/ and the free-drive trace build without this file.

let REPAIR_ID = "repair"

/// `does` is the invoice's two short lines. `spot` is a place on the taxi with room for one part;
/// buying one takes off whichever was there, and `short` is what the invoice calls that. `needs` is the part a taxi
/// has to have already before this one is dealt. A `spot` of "item" is a
/// one-use item: the taxi carries one, it goes off once, and it is gone (PartsWire `startItem`, `useItem`). `tap` is one the
/// player sets off, by tapping the slot; the rest go off by themselves. `news` is the headline on its button.
struct Part {
    let id: String, name: String, kind: String, cost: Double, does: [String]
    var spot: String? = nil, tap = false, short: String? = nil, news: String? = nil, needs: String? = nil
    /// Good for one shift: at the next visit to the garage it falls off, worn out (PartFall.swift).
    var shift = false
    /// Tickets in the draw of its kind: `odds` in game/upgrades.js.
    var odds = 1
    var built = true
    /// Never for sale: the burger drive-through hands it over (BurgerHat.swift).
    var found = false
}
let PARTS: [Part] = [
    Part(id: "bar", name: "Ram bar", kind: "useful", cost: 40, does: ["Cruisin’ for a bruisin’"], shift: true),
    Part(id: "engine", name: "Hot rod motor", kind: "useful", cost: 90, does: ["Yup, faster"]),
    Part(id: "jet", name: "Rocket engine", kind: "useful", cost: 150, does: ["Faster-er"], spot: "trunk", short: "rocket", needs: "engine"),
    Part(id: "tyres", name: "Chromies", kind: "useful", cost: 60, does: ["Bigger badder drifts"], spot: "wheels", short: "chrome", odds: 3),
    Part(id: "monster", name: "Chonkers", kind: "useful", cost: 60, does: ["Flattens cars"], spot: "wheels", short: "monsters", shift: true),
    Part(id: "glove", name: "Sucker punch", kind: "useful", cost: 60, does: ["Clears your path"], shift: true),
    Part(id: "magnet", name: "Rider magnet", kind: "useful", cost: 100, does: ["Riders fly to you"], spot: "trunk", short: "magnet"),
    Part(id: "oil", name: "Oil slick", kind: "useful", cost: 30, does: ["Makes cops spin out"], spot: "item", tap: true, short: "oil slick", news: "OIL!"),
    Part(id: "siren", name: "Fake Bacon", kind: "useful", cost: 25, does: ["Even cops are fooled"], spot: "item", tap: true, short: "siren", news: "SIREN!"),
    Part(id: "spoiler", name: "Rear spoiler", kind: "useful", cost: 60, does: ["Land jumps for a boost"], spot: "trunk", short: "spoiler"),
    Part(id: "life", name: "1UP", kind: "useful", cost: 100, does: ["Drive recklessly"], spot: "item", short: "extra life", news: "EXTRA!"),
    Part(id: "eject", name: "Ejector seat", kind: "fun", cost: 75, does: ["Blasts riders out"], spot: "trunk", short: "ejector"),
    Part(id: "cham", name: "Chameleon", kind: "fun", cost: 75, does: ["Lose cops twice as fast"]),
    Part(id: "goose", name: "Roof goose", kind: "fun", cost: 40, does: ["A goose on the roof"], spot: "roof", short: "goose"),
    Part(id: "disco", name: "Disco ball", kind: "fun", cost: 8, does: ["Sidewalks start dancing"], spot: "roof", short: "disco"),
    Part(id: "skis", name: "Skis", kind: "fun", cost: 8, does: ["Skis included"], spot: "roof", short: "ski rack"),
    Part(id: "paint", name: "Paint exhaust", kind: "fun", cost: 25, does: ["Paints as you drive"], spot: "pipe", short: "paint exhaust"),
    Part(id: "sombrero", name: "Sombrero", kind: "fun", cost: 8, does: ["A very very big hat"], spot: "hat", short: "sombrero"),
    Part(id: "beanie", name: "Beanie", kind: "fun", cost: 8, does: ["A cozy woolly hat"], spot: "hat", short: "beanie"),
    Part(id: "cowboy", name: "Cowboy hat", kind: "fun", cost: 8, does: ["Yee-haw, partner"], spot: "hat", short: "cowboy hat"),
    Part(id: "dog", name: "Good boy", kind: "fun", cost: 8, does: ["Watch the tongue"], spot: "hat", short: "dog ears"),
    Part(id: "mohawk", name: "Mohawk", kind: "fun", cost: 8, does: ["Punk rocket"], spot: "hat", short: "mohawk"),
    Part(id: "fez", name: "Fez", kind: "fun", cost: 8, does: ["Free tassel"], spot: "hat", short: "fez"),
    Part(id: "burger", name: "Burger hat", kind: "fun", cost: 0, does: ["Hold the pickles"], spot: "hat", short: "burger hat", found: true),
]
/// What the hats, the disco ball and the ski rack cost: the pay for the shortest ride. The first deck of a run deals one
/// of them as its fun card, so there is always a card the player can pay for.
let STARTER = 8.0
/// What the first deck of a run leaves out: every fun part dearer than that.
private let NOT_FIRST: [String] = PARTS.filter { $0.kind == "fun" && $0.cost > STARTER }.map { $0.id }
/// A part's level by its id: 1 on the taxi, 0 not.
typealias PartLevels = [String: Int]

func partOf(_ id: String) -> Part? { PARTS.first { $0.id == id } }
/// Whether `id` is good for one shift and no more. `-wearout classic` keeps every part for the run.
func wearsOut(_ id: String) -> Bool { partOf(id)?.shift == true && UserDefaults.standard.string(forKey: "wearout") != "classic" }
/// What fitting `id` to a taxi with `parts` would take off it: another part's id, or nil.
func replaces(_ parts: PartLevels, _ id: String) -> String? {
    guard let spot = partOf(id)?.spot else { return nil }
    return PARTS.first { $0.spot == spot && $0.id != id && (parts[$0.id] ?? 0) > 0 }?.id
}
/// The one-use item a taxi with `parts` is carrying, or nil.
func itemOn(_ parts: PartLevels) -> String? { PARTS.first { $0.spot == "item" && (parts[$0.id] ?? 0) > 0 }?.id }
/// `parts` with `id` on as well, and off it whatever was in the way.
func withPart(_ parts: PartLevels, _ id: String) -> PartLevels {
    var out = parts
    if let old = replaces(parts, id) { out[old] = 0 }
    out[id] = 1
    return out
}
/// How many of each kind are dealt at the garage's door, and are in its pack. Short of one kind, the other fills in.
let DEALT: [(kind: String, count: Int)] = [("useful", 2), ("fun", 1)]
let PACKED: [(kind: String, count: Int)] = [("useful", 1), ("fun", 1)]
/// Everything in the shop at $1, for testing: the settings' debug switch, handed in by whoever has it.
var dollarStore: () -> Bool = { false }
func partPrice(_ id: String) -> Double { dollarStore() ? 1 : partOf(id)!.cost }

/// The pack.
let PACK_PRICE = 20.0
func packPrice() -> Double { dollarStore() ? 1 : PACK_PRICE }

/// Whether a taxi with `parts` can be sold `p`: built, not on it already, and with what it `needs` under it.
private func sells(_ p: Part, _ parts: PartLevels) -> Bool {
    p.built && !p.found && (parts[p.id] ?? 0) == 0 && (p.needs.map { (parts[$0] ?? 0) > 0 } ?? true)
}
private func isHat(_ id: String) -> Bool { partOf(id)?.spot == "hat" }
/// What is left to deal beside the cards in `not`: a second hat never is.
private func undealt(_ parts: PartLevels, _ not: [String]) -> [Part] {
    let hatOut = not.contains(where: isHat)
    return PARTS.filter { sells($0, parts) && !not.contains($0.id) && !(hatOut && isHat($0.id)) }
}
/// `pool` with one hat left in it, any of them: they share a ticket, since they do nothing.
private func oneHat(_ rng: Rng, _ pool: [Part]) -> [Part] {
    let hats = pool.filter { isHat($0.id) }
    if hats.count < 2 { return pool }
    let keep = hats[rng.int(0, hats.count - 1)].id
    return pool.filter { $0.id == keep || !isHat($0.id) }
}
/// `pool` with each part in it once for every ticket it has (`odds`).
private func tickets(_ pool: [Part]) -> [Part] { pool.flatMap { Array(repeating: $0, count: $0.odds) } }
/// `count` of the parts for sale to a taxi that has `parts`, none of them in `not`.
func drawParts(_ rng: Rng, _ parts: PartLevels, _ count: [(kind: String, count: Int)], _ not: [String] = []) -> [String] {
    var pool = oneHat(rng, undealt(parts, not))
    func take(_ from: [Part]) -> String {
        let drum = tickets(from)
        let id = drum[rng.int(0, drum.count - 1)].id
        pool.removeAll { $0.id == id }
        return id
    }
    var ids: [String] = [], spare = 0
    for (kind, n) in count {
        for _ in 0..<n {
            let from = pool.filter { $0.kind == kind }
            if from.isEmpty { spare += 1 } else { ids.append(take(from)) }
        }
    }
    while spare > 0 && !pool.isEmpty { spare -= 1; ids.append(take(pool)) }
    return ids
}
/// Whether a pack could hold anything that is not out already.
func canReroll(_ parts: PartLevels, _ ids: [String]) -> Bool {
    !undealt(parts, ids).isEmpty
}

/// What a repair costs, the same however much of the car is missing: `REPAIR_COST` in game/upgrades.js.
let REPAIR_COST = 25.0
func repairPrice(_ health: Double) -> Double {
    if health >= 1 { return 0 }
    if dollarStore() { return 1 }
    return REPAIR_COST
}

private let TOP = 1.18
private let PULL = 1.35
private let SLIP = 2.0
// The rocket's, over whatever the motor makes of them and on Loco alone.
private let LOCO = 1.14
private let LOCO_PULL = 1.6

/// What a set of parts does to the drive: multipliers on the stock car's own numbers. A drift pays its boost on the
/// chrome wheels alone (`kick`); `-driftboost classic` pays it to every taxi.
func gearFor(_ parts: PartLevels) -> Gear {
    func on(_ id: String) -> Bool { (parts[id] ?? 0) > 0 }
    return Gear(armor: on("bar") ? 1 : 0, top: on("engine") ? TOP : 1, pull: on("engine") ? PULL : 1,
                loco: on("jet") ? LOCO : 1, locoPull: on("jet") ? LOCO_PULL : 1, archAir: on("jet"),
                slide: on("tyres"), kick: on("tyres") || UserDefaults.standard.string(forKey: "driftboost") == "classic", slip: on("cham") ? SLIP : 1)
}

// game/gasboost.js `gear`: the parts as the gas station's boost leaves them. The hot rod's own step on a
// stock taxi, a smaller one on top of the hot rod.
private let TOP_OVER = 0.1
private let PULL_OVER = 0.15
let GAS_BOOST_TIME = 15.0
final class GasBoost {
    private(set) var left = 0.0
    func start() { left = GAS_BOOST_TIME }
    func update(_ dt: Double) { left = max(0, left - dt) }
    func reset() { left = 0 }
    func active() -> Bool { left > 0 }
    func fraction() -> Double { left / GAS_BOOST_TIME }

    func gear(_ g: Gear) -> Gear {
        if left <= 0 { return g }
        var out = g
        out.top = g.top > 1 ? g.top + TOP_OVER : TOP
        out.pull = g.pull > 1 ? g.pull + PULL_OVER : PULL
        return out
    }
}

/// game/gascard.js: the free oil slick one gas stop in `ODDS` deals into an empty item slot. Nothing stops for it: up out
/// of the taxi face down, over beside the slot, and into it. This is when and where; `GasCardView` draws it.
final class GasCard {
    static let ID = "oil", ODDS = 3.0
    /// `GAS_CARD_BEATS`, in ms.
    private static let OUT = 250.0, RISE = 420.0, TURN = 620.0, TURNED = 260.0, DIVE = 1750.0, HIT = 2080.0
    /// `-gascard classic` never deals one, `-gascard always` always does.
    private static let pin = UserDefaults.standard.string(forKey: "gascard")
    /// The middle of the card on the screen, in points, its size, its tilt in degrees, and how far over it is:
    /// -1 face down, 1 face up. `shine` is the foil's turn and the glare's way across (`aimBack`).
    struct Pose: Equatable { var x, y, s, r, flip: Double, shine: SIMD2<Double> }

    private let rng: Rng
    private var ms: Double? = nil, turned = false
    var onTurn: () -> Void = {}, onLand: (String) -> Void = { _ in }
    init(_ rng: Rng) { self.rng = rng }

    func isUp() -> Bool { ms != nil }
    func reset() { ms = nil }
    /// A stop was paid for, with `carrying` in the slot. Draws from `rng` only when one might be dealt.
    func stopped(carrying: String?) {
        guard ms == nil, carrying == nil, GasCard.pin != "classic" else { return }
        if GasCard.pin == "always" || rng.chance(1 / GasCard.ODDS) { ms = 0; turned = false }
    }
    func update(_ dt: Double) {
        guard let was = ms else { return }
        let now = was + dt * 1000
        ms = now
        if !turned && now >= GasCard.TURN { turned = true; onTurn() }
        if now >= GasCard.HIT { finish() }
    }
    /// In the slot this moment, wherever it had got to.
    func finish() {
        guard ms != nil else { return }
        ms = nil
        onLand(GasCard.ID)
    }
    /// `draw` in gascard.js, on a screen whose short side is `short`, or nil with nothing to draw yet.
    func pose(taxi: SIMD2<Double>, slot: SIMD2<Double>, short: Double) -> Pose? {
        guard let ms, ms >= GasCard.OUT else { return nil }
        func clamp01(_ v: Double) -> Double { max(0, min(1, v)) }
        let card = GarageDeck.CARD, size = min(1, short * 0.42 / card.h)
        var x = slot.x - size * card.w * 0.5 - 44
        var y = max(size * card.h * 0.5 + 12, slot.y - size * card.h * 0.22)
        var s = size, r = -4.0
        let u = clamp01((ms - GasCard.OUT) / GasCard.RISE), d = clamp01((ms - GasCard.DIVE) / (GasCard.HIT - GasCard.DIVE))
        if d > 0 {
            let way = d * d
            x += (slot.x - x) * way
            y += (slot.y - y) * way - sin(d * .pi) * 26
            s *= 1 - 0.75 * way
            r = -4 + 16 * d
        } else if u < 1 {
            let way = 1 - pow(1 - u, 3)
            x = taxi.x + (x - taxi.x) * way
            y = taxi.y + (y - taxi.y) * way - sin(way * .pi) * 24
            s *= 0.1 + 0.9 * way
            r = -4 + (1 - way) * 160
        }
        let flip = -cos(clamp01((ms - GasCard.TURN) / GasCard.TURNED) * .pi)
        return Pose(x: x, y: y, s: s, r: r, flip: flip, shine: SIMD2(20 + ms * 0.12, (ms / 900).truncatingRemainder(dividingBy: 1)))
    }
}

let PARTS_KEY = "simtaxi.parts"
/// A 1 or a 0 each, one to a spot, the last one named. A car saved when the parts had levels keeps
/// the ones it had.
private func clean(_ raw: JSValue?) -> PartLevels {
    var out = Dictionary(uniqueKeysWithValues: PARTS.map { ($0.id, 0) })
    if case .object(let members)? = raw {
        for m in members where partOf(m.key) != nil && m.value.toNumber > 0 { out = withPart(out, m.key) }
    }
    return out
}

/// `createTaxiParts(store)`: the parts on this taxi, and the offer they were picked from. In Story they
/// are saved the moment they are paid for; in Arcade every run starts stock (`load(false)`) and
/// nothing is written.
final class TaxiParts {
    struct Showing { let ids: [String]; let reroll: Double? }
    private struct Offer { let key: String; var ids: [String]; var opened = false }
    private let store: Store?
    private var fitted = clean(nil)
    private var saves = false
    private var current: Offer?
    /// No deck dealt yet this run.
    private var first = true
    /// What each part that wears out went on over, by its id: put back when it goes, and not for sale until then.
    /// And the break each part was bought in, which one of those outlasts.
    private var under: [String: String] = [:], bought: [String: String] = [:]
    private func bolt(_ id: String) {
        if let old = replaces(fitted, id) {
            if wearsOut(id) { under[id] = old } else { under[old] = nil }
        }
        fitted = withPart(fitted, id)
        bought[id] = current?.key
    }
    private func owned() -> PartLevels {
        var all = fitted
        for id in under.values { all[id] = 1 }
        return all
    }
    /// Back at the garage, in the break `key`: the ids of what has worn out since it was bought, now off the car, and
    /// what they covered is back on. Coming in twice in one break wears nothing out.
    func wearOut(_ key: String) -> [String] {
        let ids = PARTS.map(\.id).filter { level($0) > 0 && wearsOut($0) && bought[$0] != key }
        ids.forEach(lose)
        return ids
    }
    init(_ store: Store?) { self.store = store }

    func parts() -> PartLevels { fitted }
    func level(_ id: String) -> Int { fitted[id] ?? 0 }
    func gear() -> Gear { gearFor(fitted) }
    /// Start a run: the saved car, or a stock one. `save` false plays the saved car without writing.
    func load(_ saved: Bool, save: Bool? = nil) {
        saves = save ?? saved
        current = nil
        first = true
        under = [:]
        bought = [:]
        fitted = saved ? clean(store?.getItem(PARTS_KEY).flatMap { JS.parse($0) }) : clean(nil)
    }
    /// Bolt on each of `ids`, and take off what one of them replaces.
    func fit(_ ids: [String]) {
        for id in ids where partOf(id) != nil { bolt(id) }
        save()
    }
    private func save() {
        if saves { store?.setItem(PARTS_KEY, JS.stringify(.object(PARTS.map { JSMember(key: $0.id, value: .number(Double(level($0.id)))) }))) }
    }
    /// One torn off by a crash (PartLoss.swift) or worn out: for sale again, with nothing back for it but what it went on over.
    func lose(_ id: String) {
        guard partOf(id) != nil else { return }
        fitted[id] = 0
        if let old = under.removeValue(forKey: id) { fitted[old] = 1 }
        save()
    }
    /// Any set of parts, for the tools: on the car, never in the store.
    func put(_ next: [(id: String, level: Int)]) {
        for (id, level) in next where partOf(id) != nil {
            if level > 0 { bolt(id) } else { fitted[id] = 0; under[id] = nil }
        }
    }
    /// What `ids` cost right now.
    func bill(_ ids: [String], _ health: Double) -> Double {
        ids.reduce(0) { $0 + ($1 == REPAIR_ID ? repairPrice(health) : level($1) > 0 ? 0 : partPrice($1)) }
    }
    private func showing() -> Showing {
        let ids = current!.ids
        return Showing(ids: ids.filter { level($0) == 0 }, reroll: !current!.opened && canReroll(owned(), ids) ? packPrice() : nil)
    }
    /// What is for sale. `key` names the break: the offer stands for the whole of it, so driving out
    /// and back in deals nothing new.
    func offer(_ key: String, _ rng: Rng) -> Showing {
        if current?.key != key {
            current = Offer(key: key, ids: drawParts(rng, owned(), DEALT, first ? NOT_FIRST : []))
            first = false
        }
        return showing()
    }
    /// Open the break's one pack, which adds to the offer. Whoever calls it has taken the money.
    func reroll(_ rng: Rng) -> Showing {
        current!.ids += drawParts(rng, owned(), PACKED, current!.ids)
        current!.opened = true
        return showing()
    }
    func clear() {
        fitted = clean(nil)
        under = [:]
        bought = [:]
        current = nil
        first = true
        store?.removeItem(PARTS_KEY)
    }
}
