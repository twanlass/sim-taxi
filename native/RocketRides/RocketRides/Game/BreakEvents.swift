import Foundation

// game/breakevents.js: which world event may turn up in this break. The order is shuffled once a run
// and then cycled, so no event repeats until every other has had its break, and one is offered once a
// break, taken or not. The countdown holding while an event has the taxi is Waves.swift `holdBreak`.

final class BreakEvents {
    static let EVENTS = ["race", "bank", "lunch", "santa", "letters"]
    private let rng: Rng
    private let names: [String]
    private let shift: () -> Int
    private let onBreak: () -> Bool
    private(set) var order: [String] = []
    /// The shift whose break has had its event.
    private var spent = 0

    /// `shift`: the shift the break leads into (Waves has already moved on).
    init(rng: Rng, names: [String] = BreakEvents.EVENTS, shift: @escaping () -> Int, onBreak: @escaping () -> Bool) {
        self.rng = rng; self.names = names; self.shift = shift; self.onBreak = onBreak
        reset()
    }
    /// A fresh shuffle, for the next run.
    func reset() {
        order = names
        var k = order.count - 1
        while k > 0 {
            order.swapAt(k, rng.int(0, k))
            k -= 1
        }
        spent = 0
    }
    /// The event this break offers, or nil outside a break. The first break leads into shift 2.
    func current() -> String? { onBreak() && !order.isEmpty ? order[max(0, shift() - 2) % order.count] : nil }
    /// May this event turn up right now?
    func open(_ name: String) -> Bool { current() == name && spent != shift() }
    /// It has been taken: nothing more this break.
    func take() { spent = shift() }
}
