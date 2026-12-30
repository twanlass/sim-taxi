import Foundation

// The garage shop between the game and its room (main.js `onShop`, L1915-1945, and the `open` call of
// game/garageroom.js). The room is GarageRoom.swift and its menu GarageDeck.swift; what is for sale and what
// a part does are Game/Upgrades.swift, which reaches this file as closures.

/// What is for sale, and what the pack costs (nil: opened, or nothing left to put in it).
struct ShopOffer {
    var ids: [String]
    var reroll: Double?
}

/// The counter's side of a visit (`createTaxiParts`). With none, or with no menu
/// to work the room by, a visit is the flat repair behind the door.
struct ShopStock {
    static let REPAIR = "repair"       // upgrades.js REPAIR_ID
    /// The parts on the taxi, by id: 1 fitted, 0 not.
    var parts: () -> [String: Int]
    /// Back in the break `key`: what has worn out since it was bought, off the taxi (`TaxiParts.wearOut`).
    var wearOut: (_ key: String) -> [String] = { _ in [] }
    /// The break's offer (`garageParts.offer(key, rng)`), and the same again with the pack opened.
    var offer: (_ key: String, _ rng: Rng) -> ShopOffer
    var reroll: (_ rng: Rng) -> ShopOffer
    /// What `ids` cost, a repair among them priced by the taxi's `health` as it came in.
    var bill: (_ ids: [String], _ health: Double) -> Double
    /// Bolt them on: saved, on the drawn taxi (`Game.setTaxiFit`) and into how it drives.
    var fit: (_ ids: [String]) -> Void
    /// One price for everything (the $1 switch), or nil for the room's own list, which is the same as ours.
    var flat: () -> Double? = { nil }
}

/// Who has come in.
struct ShopVisit {
    var cash: Double
    var parts: [String: Int]
    var offer: ShopOffer
    var health: Double
    var flat: Double?
    /// Parts that wore out over the shift: off the car already in `parts`, and drawn falling off it.
    var worn: [String] = []
}
/// What the room tells the game. `onFail` is there being no room to show.
struct ShopTill {
    var onPay: ([String]) -> Void
    var onReroll: (Double) -> ShopOffer
    var onLeave: () -> Void
    var onFail: () -> Void
    /// Whether there is a page to show about what was just bought (UI/DriftPageView.swift).
    var onLesson: ([String]) -> Bool = { _ in false }
}
