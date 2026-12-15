import Foundation

// TRACE BUILD ONLY. Stand-ins for the symbols the mode modules take from the fares branch
// (Game/Fares.swift, Game/ComboMeter.swift) and from Sim/Grid.swift, so the modes compile as a Mac
// tool without the whole game. Same values as the web (game/fares.js L161–197, combometer.js L87).
// Never add this file to the app target: the real ones define the same names.

func jsRound(_ x: Double) -> Double { (x + 0.5).rounded(.down) }
let MAX_STRIKES = 3
let RATING_START = 5.0
let RATING_FLOOR = RATING_START - Double(MAX_STRIKES)
func ratingFor(_ strikes: Int) -> Double { RATING_START - Double(strikes) }
let SHIFT_SECONDS = 300.0
/// `${Number.isInteger(m) ? m : m.toFixed(1)}x`
func formatMult(_ m: Double) -> String { "\(m.rounded(.down) == m ? JS.numberString(m) : JS.toFixed(m, 1))x" }
