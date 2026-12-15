import Foundation

// game/rideshare.js: Arcade's tug of war with the robo-taxis. One number, your share of the rides,
// pulled up by your drop-offs and down by theirs; the fleet out and the wait for the next one hang
// off it. Dead on the default path (no robo-taxi ever spawns: map section 0, `arcadeRobos`), but
// main.js still constructs it and resets it each run, so the model is here.

enum SHARE {
    // Where a run opens: two robo-taxis' worth (see `fleet`), so the first one out has company soon.
    static let start = 0.5
    // A plain drop-off at 1x. Two of these undo one robo drop-off; a 2x combo drop-off undoes one alone.
    static let you = 0.06
    static let robo = 0.12
    // [share at or above, robo-taxis out], highest first.
    static let fleet: [(at: Double, n: Int)] = [(0.7, 3), (0.4, 2), (0, 1)]
    // Seconds before the next robo-taxi comes on, from an empty tally's slowest to a full one's quickest.
    static let gap = (20.0, 8.0)
}

func fleetFor(_ share: Double) -> Int {
    for (at, n) in SHARE.fleet where share >= at { return n }
    return SHARE.fleet[SHARE.fleet.count - 1].n
}

func spawnGapFor(_ share: Double) -> Double {
    let (slow, quick) = SHARE.gap
    let u = min(1, max(0, share))
    return slow + (quick - slow) * u
}

final class RideShare {
    struct State { var share = SHARE.start; var pulls = 0 }
    var state = State()

    func youDelivered(_ mult: Double = 1) {
        state.share = min(1, state.share + SHARE.you * max(1, mult))
        state.pulls += 1
    }
    func roboDelivered() {
        state.share = max(0, state.share - SHARE.robo)
        state.pulls += 1
    }
    func fleet() -> Int { fleetFor(state.share) }
    func spawnGap() -> Double { spawnGapFor(state.share) }
    func reset() { state.share = SHARE.start; state.pulls = 0 }
}
