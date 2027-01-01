import Foundation

// game/waves.js: Arcade survival's waves ("shifts" on screen). Each wave has a quota of drop-offs;
// clearing it starts the next after a break that holds new riders (and every clock) back. A slow
// tuner (`heat`) eases or tightens the next rider's clock and the kerb's top-up gap by how the
// player is doing, and a battered taxi eases both.
//
// **Timed shifts** are the default (`?timedshift=classic` on the web is the waves above): nobody on
// the board has a clock or walks off, and a shift is a clock with a quota under it. The buzzer clears
// it or ends the run; a rider still aboard counts for nothing and is gone with the shift. The first one
// starts as the run does (`begin`) and its first rider counts, except for a player who has never
// finished a ride: theirs is untimed, starts the clock as they get out, and counts for nothing.

private func clamp(_ v: Double, _ lo: Double, _ hi: Double) -> Double { max(lo, min(hi, v)) }
func quotaFor(_ n: Int) -> Int { min(8, 2 + n) }
func kerbSize(_ n: Int) -> Int { min(4, 1 + Int((Double(n) / 2).rounded(.up))) }
func pressureFor(_ n: Int) -> Double { min(1.5, 0.75 + 0.1 * Double(n - 1)) }
func gapFor(_ n: Int) -> Double { Difficulty.FARE_CYCLE / pressureFor(n) }
func paceFor(_ n: Int) -> Double { max(0.85, 1.4 - 0.1 * Double(n - 1)) }
let WAVE_PATIENCE = (0.75, 1.35)
func patienceFor(_ n: Int) -> (Double, Double) { (WAVE_PATIENCE.0, max(0.95, WAVE_PATIENCE.1 - 0.05 * Double(max(0, n - 7)))) }
let BREAK_SECONDS = 20.0
let BREATHER = 4.0
let TARGET_MARGIN = 0.15
let PATIENCE_SWING = 0.18
let GAP_SWING = 0.3
private let HEAT_STEP = 0.08
private let HEAT_PER_MARGIN = 0.2
private let HEAT_COMBO = 0.04
private let HEAT_STRIKE = -0.4
private let HP_EASE_FROM = 0.6
private let HP_EASE = 0.3

let SHIFT_CLOCK = 120.0
let WARMUP_CLOCK = 45.0
func shiftClockFor(_ n: Int) -> Double { n == 1 ? WARMUP_CLOCK : SHIFT_CLOCK }
func timedQuotaFor(_ n: Int) -> Int { n == 1 ? 1 : 1 + n }
/// game/shiftplan.js: what each of Arcade's timed shifts has on the road. Shifts 2 to 5 are each
/// about one thing, 6 has all but the robo-taxis and everything is out from 7. `-shiftplan classic` is the
/// order it replaced, where each arrived and stayed. `parcels` is the courier's pace, not a count.
enum ShiftPlan {
    enum Key { case cops, vips, robos, parcels }
    static let classic = UserDefaults.standard.string(forKey: "shiftplan") == "classic"
    /// `SHIFT_PLAN`: one row a shift, from shift 1; the last stands for every shift after it.
    static let rows: [(cops: Int, vips: Int, robos: Int, parcels: Int)] = [
        (0, 0, 0, 0), (2, 0, 0, 0), (0, 3, 0, 0), (0, 0, 2, 0), (0, 0, 0, 2),
        (2, 2, 0, 1), (2, 2, 2, 1), (2, 2, 3, 1), (3, 3, 3, 1), (3, 3, 4, 1),
    ]
    static func planned(_ key: Key, _ n: Int) -> Int {
        if n < 1 { return 0 }
        if classic {
            switch key {
            case .cops: return min(3, n / 2)
            case .vips: return n < 3 ? 0 : min(3, 1 + (n - 3) / 3)
            case .robos: return n < 4 ? 0 : min(4, n - 3)
            case .parcels: return 1
            }
        }
        let row = rows[min(n, rows.count) - 1]
        switch key {
        case .cops: return row.cops
        case .vips: return row.vips
        case .robos: return row.robos
        case .parcels: return row.parcels
        }
    }
    /// `streetFor`: with robo-taxis out, at most `kerb` riders waiting for the taxi and a new one every `gap`
    /// seconds; nil without them. Most riders go to the robo-taxis (`FareSystem.Options.hailer`).
    /// `-robokerb classic` tops the kerb up to three whatever they do.
    static let kerbClassic = UserDefaults.standard.string(forKey: "robokerb") == "classic"
    static func street(_ n: Int) -> (kerb: Int, gap: Double)? { planned(.robos, n) > 0 && !kerbClassic ? (1, 30) : nil }
    static func firstShift(_ key: Key) -> Int { (1..<99).first { planned(key, $0) > 0 } ?? 99 }
    /// `carsFor`: the ordinary cars a shift runs, the taxi among them. The road holds `total` vehicles, and
    /// each cruiser and robo-taxi stands in for one car, down to `MIN_CARS`.
    static let MIN_CARS = 6
    static func cars(total: Int, cops: Int, robos: Int) -> Int { max(MIN_CARS, total - cops - robos) }
}
/// Patrol cruisers on the streets in timed shift `n`, in place of the Difficulty mode's count.
func patrolsFor(_ n: Int) -> Int { ShiftPlan.planned(.cops, n) }
let TIMED_KERB = 3
let TIMED_GAP = 3.0

final class Waves {
    struct State {
        var wave = 1
        var cleared = 0                     // drop-offs this wave
        var heat = 0.0
        var holdUntil = -Double.infinity    // sim time (fares `state.elapsed`) until which a cleared wave holds new riders back
        var best = 1                        // the deepest wave reached, for the run-end card
        /// Timed: seconds left on this shift's clock, nil until the first shift starts (`begin`, or a new player's
        /// untimed first drop-off).
        var shiftLeft: Double? = nil
        /// Drop-offs in the shift just cleared, for the screen that counts them up (Game/ShiftDone.swift).
        var last = 0
        /// The shift whose break has been called time on (`endBreak`), or 0.
        var called = 0
    }
    enum Buzzer { case cleared, missed }
    var state = State()
    let breather: Double
    let holdClocks: Bool
    /// No rider clocks, a clock and a quota per shift.
    let timed: Bool
    /// The shift a run opens on (`-wave N`, for testing a late one).
    let start: Int
    init(breather: Double = BREAK_SECONDS, holdClocks: Bool = true, timed: Bool = false, start: Int = 1) {
        self.breather = breather
        self.holdClocks = holdClocks
        self.timed = timed
        self.start = start
        state.wave = start
        state.best = start
    }

    /// Drop-offs shift `n` needs, and the one on now.
    func quotaOf(_ n: Int) -> Int { timed ? timedQuotaFor(n) : quotaFor(n) }
    func quota() -> Int { quotaOf(state.wave) }

    /// The next shift: a fresh clock after the break, and the kerb held through it.
    @discardableResult
    private func advance(_ elapsed: Double) -> Int {
        state.last = state.cleared
        state.wave += 1
        state.best = max(state.best, state.wave)
        state.cleared = 0
        state.holdUntil = elapsed + breather
        if timed { state.shiftLeft = shiftClockFor(state.wave) }
        return state.wave
    }

    private func effectiveHeat(_ hp: Double = 1) -> Double {
        let ease = hp >= HP_EASE_FROM ? 0 : HP_EASE * (HP_EASE_FROM - hp) / HP_EASE_FROM
        return clamp(state.heat - ease, -1, 1)
    }
    /// Riders the kerb should hold right now.
    func kerb() -> Int { timed ? TIMED_KERB : kerbSize(state.wave) }
    /// How the street is rationed while robo-taxis are out (`ShiftPlan.street`), or nil. Timed shifts only.
    func street() -> (kerb: Int, gap: Double)? { timed ? ShiftPlan.street(state.wave) : nil }
    /// Seconds between top-ups right now: the wave's, shortened when the player has room.
    func gap(_ hp: Double = 1) -> Double { timed ? TIMED_GAP : gapFor(state.wave) * (1 - GAP_SWING * effectiveHeat(hp)) }
    /// True while a cleared wave's breather holds new riders back.
    func holding(_ elapsed: Double) -> Bool { elapsed < state.holdUntil }
    /// Seconds left on the break between waves, 0 outside one.
    func breakLeft(_ elapsed: Double) -> Double { max(0, state.holdUntil - elapsed) }
    /// Stops the break's countdown for `dt`: the garage has the taxi, and the break is for getting there.
    func holdBreak(_ dt: Double, _ elapsed: Double) { if timed && elapsed - dt < state.holdUntil { state.holdUntil += dt } }
    /// Calls time on the break, `after` seconds from now: its errand is done, so what is left on it would only
    /// be waited out. Never makes a break longer. False outside one.
    @discardableResult
    func endBreak(_ elapsed: Double, _ after: Double = 0) -> Bool {
        guard timed, elapsed < state.holdUntil else { return false }
        state.holdUntil = min(state.holdUntil, elapsed + after)
        state.called = state.wave
        return true
    }
    /// True in the last beat of a break that `endBreak` has called: too late to start anything in it.
    func closing(_ elapsed: Double) -> Bool { state.called == state.wave && elapsed < state.holdUntil }
    /// True while the break holds every clock on the board. Always, timed.
    func clocksHeld(_ elapsed: Double) -> Bool { timed || holdClocks && elapsed < state.holdUntil }
    /// A timed shift's clock, stopped through the break and before the first shift. True on the frame
    /// it reaches 0:00.
    func tick(_ dt: Double, _ elapsed: Double) -> Bool {
        guard timed, let left = state.shiftLeft, elapsed >= state.holdUntil else { return false }
        state.shiftLeft = max(0, left - dt)
        return state.shiftLeft == 0
    }
    /// The run's first shift starts now, with its first rider counting.
    func begin() { if timed && state.shiftLeft == nil { state.shiftLeft = shiftClockFor(state.wave) } }
    /// True once a timed run's first shift has started.
    func begun() -> Bool { timed && state.shiftLeft != nil }
    /// Puts a timed shift's clock back to full: its start screen is not up yet (Game/ShiftStart.swift).
    func rewind() { if timed && state.shiftLeft != nil { state.shiftLeft = shiftClockFor(state.wave) } }
    /// The buzzer. Only drop-offs made by now count: whoever is aboard does not.
    func buzzer(elapsed: Double) -> Buzzer {
        if state.cleared < quota() { return .missed }
        advance(elapsed)
        return .cleared
    }
    /// A new rider's clock: the trip's seconds at cruise (plus the reaction allowance) at the wave's
    /// pace, times a patience draw, times the tuner; clamped to the curve's floor and ceiling.
    func limitFor(_ work: Double, rng: Rng, reaction: Double, floor: Double, ceiling: Double, hp: Double = 1) -> (patience: Double, limit: Double) {
        let (lo, hi) = patienceFor(state.wave)
        let patience = rng.range(lo, hi)
        let tuned = 1 - PATIENCE_SWING * effectiveHeat(hp)
        let raw = (work + reaction) * paceFor(state.wave) * patience * tuned
        return (patience, jsRound(clamp(raw, floor, ceiling)))
    }
    /// A drop-off. `margin` is the share of the rider's clock left on arrival, `mult` the combo
    /// multiplier it paid at. Returns the new wave's number when this one cleared it, else nil.
    /// `count` is how many riders got out (timed shifts only).
    func delivered(margin: Double, mult: Double = 1, elapsed: Double, count: Int = 1) -> Int? {
        if timed {
            // A new player's untimed first ride: it starts the first shift's clock and counts for nothing.
            if state.shiftLeft == nil { state.shiftLeft = shiftClockFor(state.wave); return nil }
            state.cleared += count
            return nil
        }
        state.heat = clamp(state.heat + HEAT_STEP + HEAT_PER_MARGIN * (clamp(margin, 0, 1) - TARGET_MARGIN) + (mult >= 2 ? HEAT_COMBO : 0), -1, 1)
        state.cleared += 1
        if state.cleared < quotaFor(state.wave) { return nil }
        return advance(elapsed)
    }
    /// A rider sent for and lost: a strike.
    func struck() { state.heat = clamp(state.heat + HEAT_STRIKE, -1, 1) }
    /// Heat as the next rider will see it.
    func heat(_ hp: Double = 1) -> Double { effectiveHeat(hp) }
    func reset() {
        state = State()
        state.wave = start
        state.best = start
    }
}
