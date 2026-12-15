import Foundation
import simd

// What the effects ports (CashTrail, CopLights, SirenGlow, RobberyGlow, RobberLine, CopShout) share
// and nothing in Sim/ has: JS's `toFixed`, three's sRGB-to-linear `Color`, and the bubble the two
// talking modules borrow from game/speech.js.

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

/// three's `SRGBToLinear` (math/ColorManagement.js).
func effectsSRGBToLinear(_ c: Double) -> Double {
    c < 0.04045 ? c * 0.0773993808 : pow(c * 0.9478672986 + 0.0521327014, 2.4)
}

/// `new THREE.Color(0xRRGGBB)`: the working (linear sRGB) colour three holds for a palette hex.
func effectsColor(_ hex: Int) -> SIMD3<Double> {
    SIMD3(effectsSRGBToLinear(Double((hex >> 16) & 255) / 255),
          effectsSRGBToLinear(Double((hex >> 8) & 255) / 255),
          effectsSRGBToLinear(Double(hex & 255) / 255))
}

/// What game/robberline.js and game/copshout.js ask of the bubble `createSpeech` returns
/// (game/speech.js, the UI's): nothing else of it is called from either.
protocol PinnedSpeech: AnyObject {
    /// `bubble.show(title, line, at)`: `at` answers the point the pointer touches, in viewport pixels.
    func show(_ title: String, _ line: String, _ at: @escaping () -> SIMD2<Double>)
    func hide()
    func update(_ dt: Double)
    /// A tap on the bubble's catcher (robberline only): finishes the typing, then dismisses.
    func tap()
}

/// `createSpeech(root, { viewport, typing, onDismiss })`'s options, less the DOM.
struct PinnedSpeechOptions {
    var typing = false
    var onDismiss: (() -> Void)? = nil
}
typealias PinnedSpeechFactory = (PinnedSpeechOptions) -> PinnedSpeech
