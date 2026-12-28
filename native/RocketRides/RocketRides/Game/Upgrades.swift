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
/// player sets off, by tapping the slot; the rest go off by themselves.
struct Part {
    let id: String, name: String, kind: String, cost: Double, does: [String]
    var spot: String? = nil, tap = false, short: String? = nil, needs: String? = nil
    /// How many times it can do its one thing before it is used up; nil for as long as the run.
    var lasts: Int? = nil
    var built = true
}
let PARTS: [Part] = [
    Part(id: "bar", name: "Ram bar", kind: "useful", cost: 60, does: ["Double the HP,", "shoves cars"]),
    Part(id: "engine", name: "Hot rod motor", kind: "useful", cost: 90, does: ["Faster gas,", "faster Loco"]),
    Part(id: "jet", name: "Rocket engine", kind: "useful", cost: 150, does: ["Loco Mode", "on a rocket"], spot: "trunk", short: "rocket", needs: "engine"),
    Part(id: "tyres", name: "Chrome wheels", kind: "useful", cost: 60, does: ["Hold a drift,", "bigger boost"], spot: "wheels", short: "chrome"),
    Part(id: "monster", name: "Monster wheels", kind: "useful", cost: 80, does: ["Flatten cars,", "good for 15"], spot: "wheels", short: "monsters", lasts: 15),
    Part(id: "glove", name: "Boxing glove", kind: "useful", cost: 100, does: ["Punches cars", "out of the way"]),
    Part(id: "magnet", name: "Rider magnet", kind: "useful", cost: 100, does: ["Riders fly off", "the curb to you"], spot: "trunk", short: "magnet"),
    Part(id: "oil", name: "Oil slick", kind: "useful", cost: 30, does: ["One slick, and", "cops spin out"], spot: "item", tap: true, short: "oil slick"),
    Part(id: "spoiler", name: "Rear spoiler", kind: "useful", cost: 60, does: ["Land a jump,", "get a boost"], spot: "trunk", short: "spoiler"),
    Part(id: "life", name: "Extra life", kind: "useful", cost: 100, does: ["Wreck it, get", "one new taxi"], spot: "item", short: "extra life"),
    Part(id: "eject", name: "Ejector seat", kind: "fun", cost: 75, does: ["Riders sit out", "back, then blast"], spot: "trunk", short: "ejector"),
    Part(id: "cham", name: "Chameleon", kind: "fun", cost: 75, does: ["Cops lose you", "twice as fast"]),
    Part(id: "goose", name: "Roof goose", kind: "fun", cost: 40, does: ["Its squawk", "stuns cops"], spot: "roof", short: "goose"),
    Part(id: "disco", name: "Disco ball", kind: "fun", cost: 8, does: ["Sidewalks", "start dancing"], spot: "roof", short: "disco"),
    Part(id: "paint", name: "Paint exhaust", kind: "fun", cost: 25, does: ["Paints every", "street you drive"], spot: "pipe", short: "paint exhaust"),
    Part(id: "sombrero", name: "Sombrero", kind: "fun", cost: 8, does: ["A very", "big hat"], spot: "hat", short: "sombrero"),
    Part(id: "beanie", name: "Snow beanie", kind: "fun", cost: 8, does: ["A cozy", "woolly hat"], spot: "hat", short: "beanie"),
    Part(id: "cowboy", name: "Cowboy hat", kind: "fun", cost: 8, does: ["Yee-haw,", "partner"], spot: "hat", short: "cowboy hat"),
    Part(id: "mohawk", name: "Mohawk", kind: "fun", cost: 8, does: ["Punk", "rocket"], spot: "hat", short: "mohawk"),
]
/// What the hats and the disco ball cost: the pay for the shortest ride. The first deck of a run deals one
/// of them as its fun card, so there is always a card the player can pay for.
let STARTER = 8.0
/// What the first deck of a run leaves out: every fun part dearer than that.
private let NOT_FIRST: [String] = PARTS.filter { $0.kind == "fun" && $0.cost > STARTER }.map { $0.id }
/// A part's level by its id: 1 on the taxi, 0 not.
typealias PartLevels = [String: Int]

func partOf(_ id: String) -> Part? { PARTS.first { $0.id == id } }
/// How many uses a new one of `id` has: `-tirewear classic` for no end to the monster wheels, or a number of cars.
func lastsFor(_ id: String) -> Int? {
    let own = partOf(id)?.lasts
    guard id == "monster", let raw = UserDefaults.standard.string(forKey: "tirewear") else { return own }
    if raw == "classic" { return nil }
    return Int(raw).flatMap { $0 > 0 ? $0 : nil } ?? own
}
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
    p.built && (parts[p.id] ?? 0) == 0 && (p.needs.map { (parts[$0] ?? 0) > 0 } ?? true)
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
/// `count` of the parts for sale to a taxi that has `parts`, none of them in `not`.
func drawParts(_ rng: Rng, _ parts: PartLevels, _ count: [(kind: String, count: Int)], _ not: [String] = []) -> [String] {
    var pool = oneHat(rng, undealt(parts, not))
    func take(_ from: [Part]) -> String {
        let id = from[rng.int(0, from.count - 1)].id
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

/// A repair, by how much of the car is missing: $10 for a scratch, $40 for one on its last legs.
let REPAIR_MIN = 10.0
let REPAIR_MAX = 40.0
func repairPrice(_ health: Double) -> Double {
    if health >= 1 { return 0 }
    if dollarStore() { return 1 }
    return jsRound((REPAIR_MIN + (REPAIR_MAX - REPAIR_MIN) * (1 - max(0, health))) / 5) * 5
}

private let TOP = 1.18
private let PULL = 1.35
private let SLIP = 2.0
// The rocket's, over whatever the motor makes of them and on Loco alone.
private let LOCO = 1.14
private let LOCO_PULL = 1.6

/// What a set of parts does to the drive: multipliers on the stock car's own numbers.
func gearFor(_ parts: PartLevels) -> Gear {
    func on(_ id: String) -> Bool { (parts[id] ?? 0) > 0 }
    return Gear(armor: on("bar") ? 1 : 0, top: on("engine") ? TOP : 1, pull: on("engine") ? PULL : 1,
                loco: on("jet") ? LOCO : 1, locoPull: on("jet") ? LOCO_PULL : 1,
                slide: on("tyres"), slip: on("cham") ? SLIP : 1)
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
    /// Uses left in each part that wears out, and what each of those went on over, by its id: put back when it is
    /// used up, and not for sale until then.
    private var uses: [String: Int] = [:]
    private var under: [String: String] = [:]
    private func bolt(_ id: String) {
        let old = replaces(fitted, id), lasts = lastsFor(id)
        if let old {
            if lasts != nil { under[id] = old } else { under[old] = nil }
        }
        fitted = withPart(fitted, id)
        uses[id] = lasts
    }
    private func owned() -> PartLevels {
        var all = fitted
        for id in under.values { all[id] = 1 }
        return all
    }
    /// Uses left in `id`: nil for one that does not wear out, 0 for one that is not on the taxi.
    func left(_ id: String) -> Int? { level(id) > 0 ? uses[id] : 0 }
    /// One of them spent. Answers what is left; at 0 it is still on, and whoever asked takes it off (`lose`).
    func spend(_ id: String) -> Int? {
        guard level(id) > 0 else { return 0 }
        guard let n = uses[id] else { return nil }
        uses[id] = max(0, n - 1)
        return uses[id]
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
        uses = [:]
        under = [:]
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
    /// One torn off by a crash (PartLoss.swift) or used up: for sale again, with nothing back for it but what it went on over.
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
        uses = [:]
        under = [:]
        current = nil
        first = true
        store?.removeItem(PARTS_KEY)
    }
}
