import Foundation

// util/carry.js: how far a thrown thing is carried on along the heading it was thrown from.
let CARRY_DRAG = 1.7
let CARRY_CAP = 26.0
func carrySpeed(_ speed: Double) -> Double { min(abs(speed), CARRY_CAP) }
func carryTravel(_ age: Double) -> Double { (1 - exp(-CARRY_DRAG * age)) / CARRY_DRAG }
