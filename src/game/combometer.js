// The combo meter: every combo the taxi lands on a job steps a multiplier up, and the next drop-off
// is paid at it. It replaced the Perfect Run (Tyler, 2026-10-07), which paid ×2 for a job driven
// more than half on Loco with no damage: one yes-or-no rule, judged at the end, that nothing on the
// drive could build toward.
//
// Tyler's idea (2026-10-07), off the combo streak in a Duolingo lesson: the number climbs as you
// chain moves, it is always on screen, and one mistake takes it away. So the meter is driven by
// what the player *does* (the four combos) and broken by the one thing they can get wrong, which is
// hitting something on Loco — any bump that costs HP (sim/collisions.js charges contact only on
// boost) drops it straight back to ×1. A reset rather than a tier down because the drop is the
// tension: a ×3 you can lose is worth driving carefully for, a ×3 that only slips to ×2 is not.
// That holds for tap-a-rider only: in Joystick mode main.js never calls `damage` for a hit (Tyler,
// 2026-12-18), so there only a walkout empties it. `?combohits=classic` restores the reset there.
//
// The other thing that empties it is losing the job it was built on (Tyler, 2026-10-11: "a rider
// jumped out of the taxi but I didn't lose my combo streak"). A meter is a promise about the next
// drop-off, so when the rider aboard — or the one the taxi was on its way to — runs out of clock and
// storms off, that drop-off is gone, and before this the streak simply rode over to the next fare as
// if nothing had happened. Every kind of rider counts (an ordinary one, a VIP, a robber): which kind
// it was decides the star, not whether you blew the job. A rider timing out on a kerb the taxi was
// not heading for leaves it alone — that is a different job, and the star it costs is the penalty.
//
// Two scopes:
//   meter — per ride, the default. The meter is cashed at every drop-off and starts again at ×1.
//   run   — the whole run (`?combo=run`). A drop-off pays at the meter and leaves it where it is, so the only
//           thing that ever empties it is a crash. Closer to the Duolingo feel; the cap matters
//           more here, since otherwise a long clean run multiplies without limit.
//
// Steps are in halves, priced against how hard each move is to land: an overtake or a bootleg is a
// half, a drift kick a half per level of the chrome wheels' sparks, nothing before the first (`driftLevel`), Stuntman — smashing through a roadworks barricade — a whole step, and the bridge launch — a drift kick still being carried over an arch heading
// straight on — is the jackpot at +2. A fare is ~$11–23, so ×5 is the most one ride can be worth.
//
// Pure bookkeeping: main.js tells it what was landed and what hurt, and the fare loop asks it for
// the verdict at the drop-off through the `judgeRun` hook.

export const COMBO_MAX = 5;

export const COMBO_STEPS = {
  overtake: { label: 'Overtake', step: 0.5 },
  uturn: { label: 'U-Turn', step: 0.5 },
  // By level, 1-based (`driftLevel`).
  drift: { label: ['Drift', 'Drift ×2', 'Drift ×3'], step: [0.5, 1, 1.5] },
  launch: { label: 'Big Air', step: 2 },
  // Jumping the drawbridge while its leaves are rising (game/drawbridge.js). A step over Big Air:
  // it needs a fare across the river during a ~3-second slice of a lift that comes round about
  // once a minute, so it is the rarest thing on this list and is paid like it.
  megaair: { label: 'Mega Air', step: 3 },
  // Smashing through a roadworks barricade (game/roadwork.js). A whole step rather than a half: it
  // comes at most once or twice a run, the site is up for one stretch of it, and getting a fare's
  // route through it is the work — the smash itself is the payoff for having gone there.
  stuntman: { label: 'Stuntman', step: 1 },
  // Big Air coming down on a car (sim/collisions.js `crush`). On top of Big Air's +2 rather than
  // instead of it, and only a step: where the landing falls is mostly luck, so it is the spectacle
  // that is big rather than the payout.
  crush: { label: 'Crushin\' It', step: 1 },
  // The rest of the cars the crush took with it (sim/collisions.js `CRUSH_SPLASH`), by how many:
  // a half each, landed once after the last of them goes up. Half rather than the crush's whole
  // step for the same reason the crush is only one — a car parked beside the landing is luck — and
  // because three cars at a red would otherwise be +4 on one touchdown and the meter caps at 5.
  pileup: {
    label: ['Pile-Up', 'Pile-Up ×2', 'Pile-Up ×3', 'Pile-Up ×4', 'Pile-Up ×5'],
    step: [0.5, 1, 1.5, 2, 2.5],
  },
  // A car flattened under the monster wheels (game/rollover.js), a half each (Tyler, 2026-12-28: "smashing cars
  // while on run with a rider is what gets you a multiplier, just like the drift boost does").
  flat: { label: 'Flattened', step: 0.5 },
  // Swiping a post box or a hot dog cart off the kerb under Loco Mode (game/streetprops.js). A
  // half, like an overtake: the swipe is automatic once the taxi is boosting down the right lane.
  mailbox: { label: 'Return to Sender', step: 0.5 },
  hotdog: { label: 'Hot Diggity', step: 0.5 },
  // Through the café tables on the square by the V, however many of them (main.js holds it to one).
  square: { label: 'Check, Please!', step: 0.5 },
  // Through a wooden fence (game/fencesmash.js), the first time for each one in a run.
  fence: { label: 'Knock Knock', step: 0.5 },
  // Through a drawbridge gate arm (main.js, `onSnap`), whether or not the leaves are up enough to jump
  // (Tyler, 2026-12-29). Once a lift, on the first arm to go: "Just one gate crasher combo if you smash one
  // or both". The jump's +3 lands on top of it.
  gate: { label: 'Gate Crasher', step: 0.5 },
  // A fire hydrant taken off at the bolts (game/hydrants.js), each one once a shift.
  hydrant: { label: 'Water Works', step: 0.5 },
  // Picking up a rider you bumped out of a robo-taxi (main.js, `fare.spilled`; Tyler, 2026-12-28).
  // Until then it also paid for beating one to the rider it was after (`?roboclaim=classic`).
  // A half, like an overtake.
  snatch: { label: 'Snatched!', step: 0.5 },
};

/** The meter's scope: 'run' when `?combo=run` asks for it, 'meter' otherwise. */
export function comboScope(params) {
  return params.get('combo') === 'run' ? 'run' : 'meter';
}

/**
 * What a drift kick is worth on the meter: orange 1, blue 2, pink 3, and 0 for one let go before the sparks
 * (Tyler, 2027-01-02: "start the multiplier when orange shows and go up from there"). Where nothing charges
 * (the lane drift, `?driftboost=classic` on stock wheels) it is the drift's place in its chain, as it was.
 */
export const driftLevel = ({ driftTier, kickCharge, kickPlain }) => (kickCharge == null || kickPlain ? Math.max(1, driftTier ?? 1) : kickCharge);

/** A combo's label and step; `tier` only matters for the drift. */
export function comboValue(key, tier = 1) {
  const def = COMBO_STEPS[key];
  if (!def) return null;
  const at = (v) => (Array.isArray(v) ? v[Math.max(0, Math.min(v.length - 1, tier - 1))] : v);
  return { label: at(def.label), step: at(def.step) };
}

/** A multiplier as the HUD writes it: 1x, 1.5x, 2x (Tyler's Figma). */
export const formatMult = (m) => `${Number.isInteger(m) ? m : m.toFixed(1)}x`;

export function createComboMeter({ scope = 'meter' } = {}) {
  const state = {
    mult: 1,
    landed: 0,      // combos behind the current multiplier, for the payout's label
    best: 1,        // the highest the meter reached this run
  };

  /** A combo landed. Returns what it added, for the word off the roof; null for an unknown key. */
  function land(key, tier = 1) {
    const v = comboValue(key, tier);
    if (!v) return null;
    const before = state.mult;
    state.mult = Math.min(COMBO_MAX, state.mult + v.step);
    state.landed += 1;
    state.best = Math.max(state.best, state.mult);
    return { ...v, mult: state.mult, added: state.mult - before };
  }

  /** A hit that cost HP. Returns whether there was anything to lose, so the caller can say so. */
  function damage() {
    const had = state.mult > 1;
    state.mult = 1;
    state.landed = 0;
    return had;
  }

  /**
   * A rider's clock ran out and they walked. Empties the meter when they were the job — aboard, or
   * the one the taxi was sent to collect — and returns whether there was a streak to lose.
   */
  function walkout(fare) {
    if (fare.stage !== 'riding' && !fare.directed) return false;
    return damage();
  }

  /**
   * The verdict on a drop-off, in the shape the fare loop's `judgeRun` takes: a list of runs for the
   * payout and the product of their multipliers. Per-ride scope empties the meter here.
   */
  function judge() {
    const mult = state.mult;
    const runs = mult > 1 ? [{ key: 'combo', label: 'Combo', mult }] : [];
    if (scope === 'meter') { state.mult = 1; state.landed = 0; }
    return { runs, mult };
  }

  // Play again on the same page (main.js `rerun`): the meter back to 1x and the run's best with it.
  const reset = () => { state.mult = 1; state.landed = 0; state.best = 1; };

  return { state, scope, land, damage, walkout, judge, reset };
}
