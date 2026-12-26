import Foundation

// game/upgrades.js: the garage shop's stock. What each part costs, what it does, which ones this taxi
// has, and which four are on the invoice. Pure, over whatever store and dice it is handed.
//
// `armored` (the ram bar's share of a hit) is in Sim/Collisions.swift and `Gear` in FreeDrive.swift,
// where they are read: Sim/ and the free-drive trace build without this file.

let REPAIR_ID = "repair"

/// `does` is the invoice's two short lines. `spot` is a place on the taxi with room for one part;
/// buying one takes off whichever was there, and `short` is what the invoice calls that.
struct Part {
    let id: String, name: String, kind: String, cost: Double, does: [String]
    var spot: String? = nil, short: String? = nil, built = true
}
let PARTS: [Part] = [
    Part(id: "bar", name: "Ram bar", kind: "useful", cost: 120, does: ["Bumps cost", "half the HP"]),
    Part(id: "engine", name: "Hot rod motor", kind: "useful", cost: 180, does: ["Faster gas,", "faster Loco"]),
    Part(id: "tyres", name: "Chrome wheels", kind: "useful", cost: 120, does: ["Hold a drift,", "bigger boost"]),
    Part(id: "glove", name: "Boxing glove", kind: "useful", cost: 200, does: ["Punches cars", "out of the way"]),
    Part(id: "magnet", name: "Rider magnet", kind: "useful", cost: 200, does: ["Riders fly off", "the curb to you"], spot: "trunk", short: "magnet"),
    Part(id: "eject", name: "Ejector seat", kind: "fun", cost: 150, does: ["Riders sit out", "back, then blast"], spot: "trunk", short: "ejector"),
    Part(id: "cham", name: "Chameleon", kind: "fun", cost: 150, does: ["Cops lose you", "twice as fast"]),
    Part(id: "goose", name: "Roof goose", kind: "fun", cost: 90, does: ["Its squawk", "stuns cops"], spot: "roof", short: "goose"),
    Part(id: "disco", name: "Disco ball", kind: "fun", cost: 60, does: ["Sidewalks", "start dancing"], spot: "roof", short: "disco"),
    Part(id: "sombrero", name: "Sombrero", kind: "fun", cost: 60, does: ["A very", "big hat"]),
]
/// A part's level by its id: 1 on the taxi, 0 not.
typealias PartLevels = [String: Int]

func partOf(_ id: String) -> Part? { PARTS.first { $0.id == id } }
/// What fitting `id` to a taxi with `parts` would take off it: another part's id, or nil.
func replaces(_ parts: PartLevels, _ id: String) -> String? {
    guard let spot = partOf(id)?.spot else { return nil }
    return PARTS.first { $0.spot == spot && $0.id != id && (parts[$0.id] ?? 0) > 0 }?.id
}
/// `parts` with `id` on as well, and off it whatever was in the way.
private func withPart(_ parts: PartLevels, _ id: String) -> PartLevels {
    var out = parts
    if let old = replaces(parts, id) { out[old] = 0 }
    out[id] = 1
    return out
}
/// How many of each kind an offer holds, while there are that many left to sell.
let OFFER: [(kind: String, count: Int)] = [("useful", 2), ("fun", 2)]
/// Everything in the shop at $1, for testing: the settings' debug switch, handed in by whoever has it.
var dollarStore: () -> Bool = { false }
func partPrice(_ id: String) -> Double { dollarStore() ? 1 : partOf(id)!.cost }

/// The dice: $20, and $20 more each time in the same break.
let REROLL_STEP = 20.0
func rerollPrice(_ rolls: Int) -> Double { dollarStore() ? 1 : REROLL_STEP * Double(rolls + 1) }

/// The parts to sell a taxi that has `parts`, useful ones first. `last` is what the dice were rolled
/// to be rid of: it comes back only where there is nothing else left to show.
func drawOffer(_ rng: Rng, _ parts: PartLevels, _ last: [String] = []) -> [String] {
    OFFER.flatMap { kind, count -> [String] in
        let pool = PARTS.filter { $0.built && $0.kind == kind && (parts[$0.id] ?? 0) == 0 }.map { $0.id }
        var picked: [String] = []
        for var from in [pool.filter { !last.contains($0) }, pool.filter { last.contains($0) }] {
            while !from.isEmpty && picked.count < count { picked.append(from.remove(at: rng.int(0, from.count - 1))) }
        }
        return picked
    }
}
/// Whether a roll could show anything that is not on the invoice already.
func canReroll(_ parts: PartLevels, _ ids: [String]) -> Bool {
    PARTS.contains { $0.built && (parts[$0.id] ?? 0) == 0 && !ids.contains($0.id) }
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

/// What a set of parts does to the drive: multipliers on the stock car's own numbers.
func gearFor(_ parts: PartLevels) -> Gear {
    func on(_ id: String) -> Bool { (parts[id] ?? 0) > 0 }
    return Gear(armor: on("bar") ? 1 : 0, top: on("engine") ? TOP : 1, pull: on("engine") ? PULL : 1,
                slide: on("tyres"), slip: on("cham") ? SLIP : 1)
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
    private struct Offer { let key: String; var ids: [String]; var rolls: Int }
    private let store: Store?
    private var fitted = clean(nil)
    private var saves = false
    private var current: Offer?
    init(_ store: Store?) { self.store = store }

    func parts() -> PartLevels { fitted }
    func level(_ id: String) -> Int { fitted[id] ?? 0 }
    func gear() -> Gear { gearFor(fitted) }
    /// Start a run: the saved car, or a stock one. `save` false plays the saved car without writing.
    func load(_ saved: Bool, save: Bool? = nil) {
        saves = save ?? saved
        current = nil
        fitted = saved ? clean(store?.getItem(PARTS_KEY).flatMap { JS.parse($0) }) : clean(nil)
    }
    /// Bolt on each of `ids`, and take off what one of them replaces.
    func fit(_ ids: [String]) {
        for id in ids where partOf(id) != nil { fitted = withPart(fitted, id) }
        if saves { store?.setItem(PARTS_KEY, JS.stringify(.object(PARTS.map { JSMember(key: $0.id, value: .number(Double(level($0.id)))) }))) }
    }
    /// Any set of parts, for the tools: on the car, never in the store.
    func put(_ next: [(id: String, level: Int)]) {
        for (id, level) in next where partOf(id) != nil {
            if level > 0 { fitted = withPart(fitted, id) } else { fitted[id] = 0 }
        }
    }
    /// What `ids` cost right now.
    func bill(_ ids: [String], _ health: Double) -> Double {
        ids.reduce(0) { $0 + ($1 == REPAIR_ID ? repairPrice(health) : level($1) > 0 ? 0 : partPrice($1)) }
    }
    private func showing() -> Showing {
        let ids = current!.ids.filter { level($0) == 0 }
        return Showing(ids: ids, reroll: canReroll(fitted, ids) ? rerollPrice(current!.rolls) : nil)
    }
    /// What is for sale. `key` names the break: the offer stands for the whole of it, so driving out
    /// and back in is not a free roll.
    func offer(_ key: String, _ rng: Rng) -> Showing {
        if current?.key != key { current = Offer(key: key, ids: drawOffer(rng, fitted), rolls: 0) }
        return showing()
    }
    /// Roll the dice on the offer that is up. Whoever calls it has taken the money.
    func reroll(_ rng: Rng) -> Showing {
        current!.ids = drawOffer(rng, fitted, current!.ids)
        current!.rolls += 1
        return showing()
    }
    func clear() {
        fitted = clean(nil)
        current = nil
        store?.removeItem(PARTS_KEY)
    }
}
