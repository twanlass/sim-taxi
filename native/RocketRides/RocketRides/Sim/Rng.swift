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
