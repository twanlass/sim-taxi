import Foundation

// Not a web file: main.js's glue round the street's smashes, line for line, on the default path.
//   L3365-3392  the roadworks' trestle (`roadwork.onSmash`): the Stuntman — a combo step and a sixth
//               of a tank (`STUNTMAN_FUEL`, a drift's first kick), once per street (not the far
//               trestle smashed from behind, `exit`) and not once the run is over — then a shake
//               just under half the wreck's and a proper dust burst.
//   L3405-3414  a post box or a hot dog cart (`streetProps.onSmash`): half a step on the meter, on top
//               of the overtake that carried the taxi into it, and a lighter shake.
//   L3521-3541  the flatbed's crates (`onSmash`, `onLand`) and the box spill's load (`onLand`,
//               `onPunt`): scenery, so only the shake and the dust.
// The sounds and the buzzes that go with each are Game's (`onSound`); the combo's word off the roof
// is ShellWire's `landCombo`, which says only what added something, and only on a job.
// Traced by tools/streettrace/smashpay.mjs, which carries the same glue copied from main.js.

/// `?stuntman=classic` keeps the smash as scenery and nothing else: not ported, so the Stuntman pays.
let STUNTMAN_FUEL = DRIFT_CHAIN.fuel[0]

final class SmashPay {
    struct Hooks {
        var gameOver: () -> Bool = { false }
        /// `fares.state.elapsed`, the square's combo gap is measured on.
        var elapsed: () -> Double = { 0 }
        /// main.js `landCombo(key)` (L5946): the meter's step, and its word, only on a job.
        var landCombo: (String) -> Void = { _ in }
        /// main.js `smashed(kind, gap)`: one more for a thrill seeker who asked for smashing.
        var smashed: (_ kind: String, _ gap: Double) -> Void = { _, _ in }
        /// `flyEnergyToBoost({ from, to, delay: 0, onArrive: () => boost.topUp(amount) })`. Into the
        /// default path's bottomless tank no bits are drawn (energybits.js), so it is `onArrive` on
        /// the next turn of the browser's timers.
        var flyEnergy: (Double) -> Void = { _ in }
        /// `controller.kickShake(amp)`.
        var kickShake: (Double) -> Void = { _ in }
        /// `dust.burst(x, z, yaw, count, power)` (game/dust.js).
        var dust: (_ x: Double, _ z: Double, _ yaw: Double, _ count: Int, _ power: Double) -> Void = { _, _, _, _, _ in }
        /// `traffic.taxi.yaw`, which the trestle's dust is thrown along.
        var taxiYaw: () -> Double = { 0 }
    }
    var hooks: Hooks
    init(hooks: Hooks) { self.hooks = hooks }

    /// L3376: once per street — the trestle at the far end is smashed on the way *out*, and paying
    /// the combo twice would make every closed street worth two of anything else on the meter.
    func roadworkSmash(_ e: Roadwork.SmashEvent) {
        if !e.exit && !hooks.gameOver() {
            hooks.flyEnergy(STUNTMAN_FUEL)
            hooks.landCombo("stuntman")
        }
        hooks.smashed("roadworks", 0)
        // Just under half the wreck's 2.4: a trestle exploding across the windscreen.
        hooks.kickShake(1.1)
        // A proper burst, not the two puffs a boosting taxi lays down.
        hooks.dust(e.x, e.z, hooks.taxiYaw(), 34, 1.15)
    }

    /// Seconds within which hits along one fence, wall or load of crates are one thing smashed.
    static let SMASH_RUN = 1.0

    /// The square's furniture is one combo however much of it goes: six things stand within a taxi's
    /// length of each other there, and a half step each would be +3 for one line across it.
    private static let SQUARE_COMBO_GAP = 4.0
    private var squareComboAt = -Double.infinity

    /// L3490: half a step, a lucky line through a pass rather than a move of its own.
    func propSmash(kind: String) {
        let square = StreetPropsK.SQUARE_KINDS.contains(kind)
        let again = square && abs(hooks.elapsed() - squareComboAt) < SmashPay.SQUARE_COMBO_GAP
        if square && !again { squareComboAt = hooks.elapsed() }
        // A bench is for the fun of it: no combo (Tyler, 2026-12-28).
        if !hooks.gameOver() && !again && kind != "bench" { hooks.landCombo(square ? "square" : kind == "cart" ? "hotdog" : "mailbox") }
        hooks.smashed(kind, 0)
        // The barricade's, turned down further: a box of letters, not a trestle.
        hooks.kickShake(1)
    }

    /// main.js `hydrants.onSmash`: the post box's terms, and harder the faster it went.
    func hydrantSmash(v: Double) {
        if !hooks.gameOver() { hooks.landCombo("hydrant") }
        hooks.smashed("hydrant", 0)
        hooks.kickShake(0.7 + min(v, 20) * 0.015)
    }

    /// main.js `fences.onSmash`: the post box's terms, nothing off the car. It fires again as a car working its
    /// way along one takes more boards, so the thump scales and only the first pays.
    func fenceSmash(_ e: FenceHit) {
        if e.first && !hooks.gameOver() { hooks.landCombo("fence") }
        if e.boards == 0 { return }
        hooks.smashed("fence", SmashPay.SMASH_RUN)
        let k = min(1, Double(e.boards) / 4)
        hooks.dust(e.x + e.dx * 1.6, e.z + e.dz * 1.6, atan2(-e.dz, e.dx), Int(jsRound((8 + 14 * k) * hitForce(e.v))), 0.7)
        hooks.kickShake(0.3 + 0.5 * k + min(e.v, 20) * 0.01)
    }

    /// L3521: well under the barricade's 1.1 — a crate is lighter, and it happens eight times.
    /// Ambient cars smash them too, quietly: the city's business, not the player's.
    func flatbedSmash(_ e: FlatbedSmash) {
        if e.byTaxi {
            hooks.smashed("crate", SmashPay.SMASH_RUN)
            hooks.kickShake(0.45)
            hooks.dust(e.x, e.z, e.yaw, 12, 0.6)
        } else {
            hooks.dust(e.x, e.z, e.yaw, 6, 0.4)
        }
    }

    /// L3532: a crate hitting the road kicks up a little of what it lands on.
    func flatbedLand(_ e: FlatbedLand) { hooks.dust(e.x, e.z, 0, 5, 0.3) }

    /// L3538-3541: a box that comes down hard, and one a car knocks on down the road.
    func boxLand(_ e: BoxSpill.LandEvent) { if e.v > 1.5 { hooks.dust(e.x, e.z, 0, 4, 0.3) } }
    func boxPunt(_ e: BoxSpill.PuntEvent) { hooks.dust(e.x, e.z, e.yaw, e.byTaxi ? 6 : 3, 0.35) }
}
