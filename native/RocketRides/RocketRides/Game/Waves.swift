import Foundation

// game/waves.js: Arcade survival's waves ("shifts" on screen). Each wave has a quota of drop-offs;
// clearing it starts the next after a break that holds new riders (and every clock) back. A slow
// tuner (`heat`) eases or tightens the next rider's clock and the kerb's top-up gap by how the
// player is doing, and a battered taxi eases both.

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

final class Waves {
    struct State {
        var wave = 1
        var cleared = 0                     // drop-offs this wave
        var heat = 0.0
        var holdUntil = -Double.infinity    // sim time (fares `state.elapsed`) until which a cleared wave holds new riders back
        var best = 1                        // the deepest wave reached, for the run-end card
    }
    var state = State()
    let breather: Double
    let holdClocks: Bool
    init(breather: Double = BREAK_SECONDS, holdClocks: Bool = true) { self.breather = breather; self.holdClocks = holdClocks }

    private func effectiveHeat(_ hp: Double = 1) -> Double {
        let ease = hp >= HP_EASE_FROM ? 0 : HP_EASE * (HP_EASE_FROM - hp) / HP_EASE_FROM
        return clamp(state.heat - ease, -1, 1)
    }
    /// Riders the kerb should hold right now.
    func kerb() -> Int { kerbSize(state.wave) }
    /// Seconds between top-ups right now: the wave's, shortened when the player has room.
    func gap(_ hp: Double = 1) -> Double { gapFor(state.wave) * (1 - GAP_SWING * effectiveHeat(hp)) }
    /// True while a cleared wave's breather holds new riders back.
    func holding(_ elapsed: Double) -> Bool { elapsed < state.holdUntil }
    /// Seconds left on the break between waves, 0 outside one.
    func breakLeft(_ elapsed: Double) -> Double { max(0, state.holdUntil - elapsed) }
    /// True while the break holds every clock on the board.
    func clocksHeld(_ elapsed: Double) -> Bool { holdClocks && elapsed < state.holdUntil }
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
    func delivered(margin: Double, mult: Double = 1, elapsed: Double) -> Int? {
        state.heat = clamp(state.heat + HEAT_STEP + HEAT_PER_MARGIN * (clamp(margin, 0, 1) - TARGET_MARGIN) + (mult >= 2 ? HEAT_COMBO : 0), -1, 1)
        state.cleared += 1
        if state.cleared < quotaFor(state.wave) { return nil }
        state.wave += 1
        state.best = max(state.best, state.wave)
        state.cleared = 0
        state.holdUntil = elapsed + breather
        return state.wave
    }
    /// A rider sent for and lost: a strike.
    func struck() { state.heat = clamp(state.heat + HEAT_STRIKE, -1, 1) }
    /// Heat as the next rider will see it.
    func heat(_ hp: Double = 1) -> Double { effectiveHeat(hp) }
    func reset() { state = State() }
}
