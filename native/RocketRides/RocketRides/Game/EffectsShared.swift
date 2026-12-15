import Foundation
import simd

// What the effects ports (CashTrail, CopLights, SirenGlow, RobberyGlow) share and nothing in Sim/
// has: JS's `toFixed`, exact on ties (JSValue.toFixed nudges a tie it detects through `x * 10^f`,
// which can see a tie that is not one). Colours come from ThreeMath's `colorHex`.

/// `Number.prototype.toFixed(digits)`. JS rounds an exact tie away from zero and C's printf rounds
/// it to even, so the ties (a value that is an odd multiple of 1 / 2^(digits+1)) are done by hand.
func effectsToFixed(_ x: Double, _ digits: Int) -> String {
    if !x.isFinite { return x.isNaN ? "NaN" : x > 0 ? "Infinity" : "-Infinity" }
    let negative = x < 0
    let v = abs(x)
    let j = v * Double(1 << (digits + 1))
    if v < 1e15 && j == j.rounded() && Int64(j) % 2 != 0 {
        var p: Int64 = 1
        for _ in 0..<digits { p *= 5 }
        var ten: Int64 = 1
        for _ in 0..<digits { ten *= 10 }
        let n = (Int64(j) * p + 1) / 2
        var s = String(n / ten)
        if digits > 0 {
            let frac = String(n % ten)
            s += "." + String(repeating: "0", count: digits - frac.count) + frac
        }
        return (negative ? "-" : "") + s
    }
    // -0 prints as "0.00" in JS; a negative that rounds to zero keeps its sign in both.
    return String(format: "%.\(digits)f", x == 0 ? 0 : x)
}
