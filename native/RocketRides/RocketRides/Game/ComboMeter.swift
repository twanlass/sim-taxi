import Foundation

// game/combometer.js: the combo meter. Every move the taxi lands on a job adds its step to one
// multiplier (capped at COMBO_MAX); the drop-off is paid at it and, under the default 'meter'
// scope, cashes it back to 1. A wreck or a rider walking out breaks it.

let COMBO_MAX = 5.0
/// A step's label and size; an array is by chain tier, 1-based.
struct ComboStep { let label: [String]; let step: [Double] }
let COMBO_STEPS: [String: ComboStep] = [
    "overtake": ComboStep(label: ["Overtake"], step: [0.5]),
    "uturn": ComboStep(label: ["U-Turn"], step: [0.5]),
    "drift": ComboStep(label: ["Drift", "Drift ×2", "Drift ×3"], step: [0.5, 1, 1.5]),
    "launch": ComboStep(label: ["Big Air"], step: [2]),
    // Jumping the drawbridge while its leaves are rising: the rarest thing on this list.
    "megaair": ComboStep(label: ["Mega Air"], step: [3]),
    // Smashing through a roadworks barricade: at most once or twice a run.
    "stuntman": ComboStep(label: ["Stuntman"], step: [1]),
    // Big Air coming down on a car, on top of Big Air's +2.
    "crush": ComboStep(label: ["Crushin' It"], step: [1]),
    // The rest of the cars the crush took with it, by how many: a half each.
    "pileup": ComboStep(label: ["Pile-Up", "Pile-Up ×2", "Pile-Up ×3", "Pile-Up ×4", "Pile-Up ×5"], step: [0.5, 1, 1.5, 2, 2.5]),
    // A car flattened under the monster wheels (Rollover.swift), a half each.
    "flat": ComboStep(label: ["Flattened"], step: [0.5]),
    // Swiping a post box or a hot dog cart off the kerb under Loco Mode.
    "mailbox": ComboStep(label: ["Return to Sender"], step: [0.5]),
    "hotdog": ComboStep(label: ["Hot Diggity"], step: [0.5]),
    // A fire hydrant taken off at the bolts (Hydrants.swift), each one once a shift.
    "hydrant": ComboStep(label: ["Water Works"], step: [0.5]),
    // Through the café tables on the square by the V, however many of them (SmashPay holds it to one).
    "square": ComboStep(label: ["Check, Please!"], step: [0.5]),
    // Through a wooden fence (FenceSmash.swift), the first time for each one in a run.
    "fence": ComboStep(label: ["Knock Knock"], step: [0.5]),
    // Through a drawbridge gate arm, by how many are down this cycle, each landed as it goes.
    "gate": ComboStep(label: ["Gate Crasher", "Both Gates"], step: [0.5, 0.5]),
    // Picking up a rider bumped out of a robo-taxi (`Fare.spilled`).
    "snatch": ComboStep(label: ["Snatched!"], step: [0.5]),
]
func comboValue(_ key: String, _ tier: Int = 1) -> (label: String, step: Double)? {
    guard let def = COMBO_STEPS[key] else { return nil }
    func at<T>(_ v: [T]) -> T { v[max(0, min(v.count - 1, tier - 1))] }
    return (at(def.label), at(def.step))
}
/// `${Number.isInteger(m) ? m : m.toFixed(1)}x`
func formatMult(_ m: Double) -> String {
    m == m.rounded() ? "\(Int(m))x" : String(format: "%.1fx", m)
}

struct ComboRun: Equatable { let key: String; let label: String; let mult: Double }
struct ComboLanded { let label: String; let step: Double; let mult: Double; let added: Double }

final class ComboMeter {
    struct State {
        var mult = 1.0
        var landed = 0      // combos behind the current multiplier, for the payout's label
        var best = 1.0      // the highest the meter reached this run
    }
    var state = State()
    let scope: String       // 'meter' (default) or 'run' (`?combo=run`, not ported: the default path is 'meter')
    init(scope: String = "meter") { self.scope = scope }

    func land(_ key: String, _ tier: Int = 1) -> ComboLanded? {
        guard let v = comboValue(key, tier) else { return nil }
        let before = state.mult
        state.mult = min(COMBO_MAX, state.mult + v.step)
        state.landed += 1
        state.best = max(state.best, state.mult)
        return ComboLanded(label: v.label, step: v.step, mult: state.mult, added: state.mult - before)
    }
    @discardableResult
    func damage() -> Bool {
        let had = state.mult > 1
        state.mult = 1
        state.landed = 0
        return had
    }
    /// A rider walking out breaks the meter only when they were the job (aboard, or sent for).
    func walkout(stage: String, directed: Bool) -> Bool {
        if stage != "riding" && !directed { return false }
        return damage()
    }
    func judge() -> (runs: [ComboRun], mult: Double) {
        let mult = state.mult
        let runs = mult > 1 ? [ComboRun(key: "combo", label: "Combo", mult: mult)] : []
        if scope == "meter" {
            state.mult = 1
            state.landed = 0
        }
        return (runs, mult)
    }
    func reset() { state = State() }
}
