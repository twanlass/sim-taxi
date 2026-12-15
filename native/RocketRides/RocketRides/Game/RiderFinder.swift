import Foundation

// game/riderfinder.js: a stack of chips, one per waiting rider, each a waving figure in a ring that
// drains with the rider's clock. Not on the default path (main.js installs a no-op: there is no
// `#rider-finder-stack` in the default HUD); ported as its model.

final class RiderFinder {
    struct Chip {
        var hidden = true
        var fare: Fare? = nil
        /// `--pct`: the ring's fill, percent, to one decimal.
        var pct = 100.0
        /// `--ring-color`.
        var ringColor = ""
        /// The figure's wave clock (`person.wave(t)`).
        var waveT = 0.0
    }
    let onSelect: ((Fare) -> Void)?
    /// The fare's urgency colour (`fareColor(urgencyLevel(fraction), fare.vip)`).
    let colorFor: (_ fraction: Double, _ vip: Bool) -> String
    /// The chip's size, points; its camera is orthographic (-2.2, 2.2, 2.7, -1.5) at (0, 3.2, 4.9) looking at (0, 1.55, 0).
    let size = 38.0
    private(set) var chips: [Chip] = []
    private var elapsed = 0.0

    init(onSelect: ((Fare) -> Void)? = nil, colorFor: @escaping (Double, Bool) -> String = { fareColor(urgencyLevel($0), $1) }) {
        self.onSelect = onSelect; self.colorFor = colorFor
    }
    func tap(_ index: Int) {
        if index < chips.count, let fare = chips[index].fare { onSelect?(fare) }
    }
    func update(_ dt: Double, _ waitingFares: [Fare]) {
        elapsed += dt
        let fares = waitingFares.enumerated().sorted { ($0.element.slot.index, $0.offset) < ($1.element.slot.index, $1.offset) }.map { $0.element }
        for (i, fare) in fares.enumerated() {
            while chips.count <= i { chips.append(Chip()) }
            chips[i].hidden = false
            chips[i].fare = fare
            chips[i].waveT = elapsed
            let fraction = fare.vip ? 1 : max(0, min(1, fare.timeLeft / fare.limit))
            chips[i].pct = jsRound(fraction * 100 * 10) / 10
            chips[i].ringColor = colorFor(fraction, fare.vip)
        }
        if fares.count < chips.count {
            for i in fares.count..<chips.count {
                chips[i].hidden = true
                chips[i].fare = nil
            }
        }
    }
}
