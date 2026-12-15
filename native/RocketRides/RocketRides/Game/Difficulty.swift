import Foundation

// game/difficulty.js: the ramp. Two dials, each answering a question the player can feel:
//
//   pace      how hard do I have to drive to make this rider?
//   pressure  can I take everyone, or do I have to choose?
//
// Pace is a rider's clock over their own trip at cruise (`estimateSeconds`, route.js). At 1.0 a
// clean, legal drive arrives on the last second; the end of the ramp sits below 1.0 on purpose, so
// the seconds have to come out of Loco Mode. Pressure is riders offered over riders one taxi can
// serve; it sets the spawn stagger through FARE_CYCLE and nothing else.
// Module-level state as in the JS (the tuning, the mode, the pin, the floor), in one enum.

private func clamp01(_ v: Double) -> Double { max(0, min(1, v)) }
private func lerp(_ a: Double, _ b: Double, _ t: Double) -> Double { a + (b - a) * t }

struct DifficultyTuning {
    // How many deliveries the ramp takes to run its full length.
    var rampFares = 12.0
    // Swept with tools/difficulty-sweep.mjs (21 cities, 2s reaction): pace 1.5→0.85, pressure 0.5
    // gives deliveries p10 / median of 3 / 7 at cruise and 10 / 12 with Loco.   <- shipped
    var paceStart = 1.5
    var paceEnd = 0.85
    var pressureStart = 0.5
    var pressureEnd = 1.4
    // Floor and ceiling on the resulting clock, in seconds. Guards, not shapers.
    var clockFloor = 12.0
    var clockCeiling = 240.0
    // Seconds allowed for the player to notice a rider and tap them. Charged once per fare.
    var reactionAllowance = 2.5
    // Total vehicles, taxi included (the small city's numbers; BIG_CITY is not ported).
    var carsStart = 12.0
    var carsEnd = 22.0
    // Seconds between police corridor runs, as a range the sim draws from.
    var policeCooldownStart = (16.0, 30.0)
    var policeCooldownEnd = (8.0, 14.0)
    // Patrol cruisers on top of the one every run has (the harder modes raise it).
    var extraPatrols = 0
}

enum Difficulty {
    static var TUNING = DifficultyTuning()
    static let BASE = DifficultyTuning()
    static func baseTuning() -> DifficultyTuning { BASE }

    static let MODES: [String: (label: String, apply: (inout DifficultyTuning) -> Void)] = [
        "easy": ("Easy", { _ in }),
        "regular": ("Regular", { t in t.paceStart = 1.4; t.pressureStart = 0.8; t.pressureEnd = 1.6; t.rampFares = 10; t.extraPatrols = 1 }),
        "hard": ("Hard", { t in t.paceStart = 1.25; t.pressureStart = 1; t.pressureEnd = 1.9; t.rampFares = 7; t.extraPatrols = 2 }),
    ]
    private(set) static var mode = "easy"
    @discardableResult
    static func setMode(_ name: String) -> String {
        mode = MODES[name] != nil ? name : "easy"
        var t = BASE
        MODES[mode]!.apply(&t)
        TUNING = t
        return mode
    }
    static func getMode() -> String { mode }

    static let FARE_CYCLE = 35.0
    static let BOARD_MAX = 4
    static func setTuning(_ patch: (inout DifficultyTuning) -> Void) { patch(&TUNING) }
    static func getTuning() -> DifficultyTuning { TUNING }

    private(set) static var pinned: Double? = nil
    static func pinDifficulty(_ v: Double?) { pinned = v == nil ? nil : clamp01(v!) }
    static func getPinned() -> Double? { pinned }
    // The day's floor (game/days.js): Story's later days start part-way up the ramp.
    private(set) static var floor = 0.0
    static func setFloor(_ v: Double) { floor = clamp01(v) }
    static func getFloor() -> Double { floor }

    static func difficulty(_ delivered: Double) -> Double { pinned ?? clamp01(floor + (1 - floor) * delivered / TUNING.rampFares) }
    static func pace(_ delivered: Double) -> Double { lerp(TUNING.paceStart, TUNING.paceEnd, difficulty(delivered)) }
    static func pressure(_ delivered: Double) -> Double { lerp(TUNING.pressureStart, TUNING.pressureEnd, difficulty(delivered)) }
    static func fareLimit(_ workSeconds: Double, _ delivered: Double) -> Double {
        let raw = (workSeconds + TUNING.reactionAllowance) * pace(delivered)
        return max(TUNING.clockFloor, min(TUNING.clockCeiling, raw))
    }
    static func maxFares(_ delivered: Double) -> Int {
        let at = pinned == nil ? delivered : pinned! * TUNING.rampFares
        return at >= 1 ? BOARD_MAX : 1
    }
    static func spawnGap(_ delivered: Double) -> Double { FARE_CYCLE / pressure(delivered) }
    static func carCount(_ delivered: Double) -> Int { Int(jsRound(lerp(TUNING.carsStart, TUNING.carsEnd, difficulty(delivered)))) }
    static func patrolCount() -> Int { 1 + TUNING.extraPatrols }
    static func policeCooldown(_ delivered: Double) -> (Double, Double) {
        let d = difficulty(delivered)
        return (lerp(TUNING.policeCooldownStart.0, TUNING.policeCooldownEnd.0, d),
                lerp(TUNING.policeCooldownStart.1, TUNING.policeCooldownEnd.1, d))
    }
    static let SHIFTS: [(at: Double, name: String)] = [(0, "Early Shift"), (3, "Busy"), (7, "Rush Hour"), (12, "Gridlock")]
    static func shiftFor(_ delivered: Double) -> (index: Int, at: Double, name: String) {
        let at = pinned == nil ? delivered : pinned! * TUNING.rampFares
        var index = 0
        for k in 0..<SHIFTS.count where at >= SHIFTS[k].at { index = k }
        return (index, SHIFTS[index].at, SHIFTS[index].name)
    }
}
