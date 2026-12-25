import Foundation

// The garage shop between the game and its room (main.js `onShop`, L1915-1945, and the `open` call of
// game/garageshop.js). The room is the web's own page, shown by Platform/GarageShop.swift; what is for
// sale and what a part does are Game/Upgrades.swift, which reaches this file as closures.

/// What is on the invoice, and what the dice cost (nil: nothing left to roll for).
struct ShopOffer {
    var ids: [String]
    var reroll: Double?
}

/// The counter's side of a visit (`createTaxiParts`). With none, or on the Apple TV, where there is no
/// web view to show the room in, a visit is the flat repair behind the door.
struct ShopStock {
    static let REPAIR = "repair"       // upgrades.js REPAIR_ID
    /// The parts on the taxi, by id: 1 fitted, 0 not.
    var parts: () -> [String: Int]
    /// The break's offer (`garageParts.offer(key, rng)`), and another one for the dice.
    var offer: (_ key: String, _ rng: Rng) -> ShopOffer
    var reroll: (_ rng: Rng) -> ShopOffer
    /// What `ids` cost, a repair among them priced by the taxi's `health` as it came in.
    var bill: (_ ids: [String], _ health: Double) -> Double
    /// Bolt them on: saved, on the drawn taxi (`Game.setTaxiFit`) and into how it drives.
    var fit: (_ ids: [String]) -> Void
    /// One price for everything (the $1 switch), or nil for the room's own list, which is the same as ours.
    var flat: () -> Double? = { nil }
}

/// Who has come in: `window.garage.open`'s first argument, less the screen's insets.
struct ShopVisit {
    var cash: Double
    var parts: [String: Int]
    var offer: ShopOffer
    var health: Double
    var day: String
    var no: Int
    var flat: Double?

    func object() -> [String: Any] {
        ["cash": cash, "parts": parts, "offer": ShopVisit.object(offer), "health": health, "day": day, "no": no,
         "flat": flat.map { $0 as Any } ?? NSNull()]
    }
    static func object(_ offer: ShopOffer) -> [String: Any] {
        ["ids": offer.ids, "reroll": offer.reroll.map { $0 as Any } ?? NSNull()]
    }
}

/// ...and its second: what the room tells the game. `onFail` is the room never having come.
struct ShopTill {
    var onPay: ([String]) -> Void
    var onReroll: (Double) -> ShopOffer
    var onLeave: () -> Void
    var onFail: () -> Void
}
