import Foundation

// game/selectpop.js: the select pop, the swell-and-settle that acknowledges a tap. One envelope,
// worn at two sizes by the crystal and the rider under it, and borrowed by the drop-off disc's pulse.

let POP_TIME = 0.4
private let POP_DIP = 1.2
func popEnvelope(_ t: Double) -> Double {
    if !(t >= 0) || t >= POP_TIME { return 0 }
    let u = t / POP_TIME
    return sin(Double.pi * pow(u, 0.55)) - POP_DIP * sin(Double.pi * u) * pow(u, 2)
}
func popHighlight(_ t: Double) -> Double { max(0, popEnvelope(t)) }
let POP_SCALE_DIAMOND = 0.34
let POP_SCALE_RIDER = 0.3
