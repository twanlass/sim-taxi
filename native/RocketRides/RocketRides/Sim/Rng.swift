import Foundation

// util/rng.js. The same stream bit for bit: mulberry32 on UInt32 with wrapping arithmetic, which
// is what `Math.imul` and `>>> 0` spell in JS.

func mulberry32(_ seed: UInt32) -> () -> Double {
    var a = seed
    return {
        a = a &+ 0x6d2b79f5
        var t = (a ^ (a >> 15)) &* (1 | a)
        t = (t &+ ((t ^ (t >> 7)) &* (61 | t))) ^ t
        return Double(t ^ (t >> 14)) / 4294967296
    }
}

/// `makeRng` (util/rng.js): the sampling shapes the game reaches for. A class so a closure can hold
/// one and draw from it, as the JS closures do.
final class Rng {
    let next: () -> Double
    init(_ seed: Int) { next = mulberry32(UInt32(truncatingIfNeeded: seed)) }
    init(next: @escaping () -> Double) { self.next = next }
    /// Uniform in [min, max).
    func range(_ min: Double, _ max: Double) -> Double { min + next() * (max - min) }
    /// Integer in [min, max].
    func int(_ min: Int, _ max: Int) -> Int { Int((Double(min) + next() * Double(max - min + 1)).rounded(.down)) }
    func gauss() -> Double { (next() + next() + next()) / 3 }
    func pick<T>(_ arr: [T]) -> T { arr[Int((next() * Double(arr.count)).rounded(.down))] }
    func chance(_ p: Double) -> Bool { next() < p }
    func jitter(_ amount: Double) -> Double { (next() * 2 - 1) * amount }
}

/// `Math.random` under `?seedrandom=N` (util/determinism.js): one shared seeded stream.
var mathRandom: () -> Double = mulberry32(1)
func seedMathRandom(_ seed: UInt32) { mathRandom = mulberry32(seed) }

/// The launch's run seed (util/shot.js `getRunSeed`): the shop's cards, the riders, the traffic and
/// the weather all draw from it. The city is baked and keeps its own seed (`Game.citySeed`).
enum RunSeed {
    /// The arguments that draw a set frame or time a set run, which have to be the same every time.
    static let PINNED_BY = ["station", "still", "steps", "pickup", "drive", "warmup", "titleat", "duration"]

    /// `-run <n>` decides (`?run=`), then the stills aids keep the city's seed as shot mode does, then
    /// it is random. Until 2026-12-26 every launch ran on the city's seed, and so dealt the same shop.
    static func pick(city: UInt32, defaults: UserDefaults = .standard) -> (seed: UInt32, pinned: Bool) {
        if let n = defaults.string(forKey: "run").flatMap({ Int($0) }) { return (UInt32(truncatingIfNeeded: n), true) }
        if PINNED_BY.contains(where: { defaults.object(forKey: $0) != nil }) { return (city, true) }
        return (UInt32.random(in: 0...UInt32.max), false)
    }
}
