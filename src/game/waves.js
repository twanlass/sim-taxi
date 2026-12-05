/**
 * Arcade survival: the run in waves, and the quiet tuner that keeps each one tight.
 *
 * Tyler, 2026-12-05: "Progressive rounds where we spawn more and more riders with shorter and
 * shorter urgency timers. You should build a simple dynamic difficulty tuner that keeps the
 * pressure on and takes into account how the player is doing."
 *
 * **A wave is a number of drop-offs** (`quotaFor`). Clear it and the next one starts: a beat with
 * no new riders (`BREATHER`), "Wave N" over the city, and then a bigger kerb on shorter clocks. The
 * rider race underneath is unchanged — riders passed over walk off free, a rider sent for and
 * missed is a strike — so what ends a run is what always ended one: the third strike, a wreck or a
 * bust. The waves are how far you got.
 *
 * **The tuner is one hidden number, `heat`, in [-1, 1].** It moves on things the player did, never
 * on where the taxi happens to be (Tyler's rule: traffic and the city never react "smartly" to the
 * player), and it only ever touches the next rider's clock and the gap before them — never a rider
 * already standing there, so nothing visibly changes under the player's finger:
 *
 * - **every drop-off pushes it up a step** (`HEAT_STEP`): a player who is not failing is a player
 *   with room, so the squeeze keeps coming until something gives — that is "keeps the pressure on";
 * - and a little more or less by how much clock was left (`TARGET_MARGIN`), and a little more for a
 *   drop-off at 2x or better (moves are the player saying "I have room");
 * - **a strike knocks it well back** (`HEAT_STRIKE`, about five drop-offs' worth), which is the
 *   one unambiguous sign that the clocks have got ahead of the player;
 * - and a battered taxi eases it while the damage stands (`hpEase`, read at each spawn rather than
 *   stored, so a repair gives it back).
 *
 * Every step is small and bounded so it reads as the wave, not as rubber-banding: at its extremes
 * the clocks move ±`PATIENCE_SWING` and the gaps ±`GAP_SWING`, against a wave-to-wave step of ~8%.
 * A strong player gets each wave's clocks a little shorter than written; a struggling one a little
 * longer. Nobody gets a wave easier than the one before it was written.
 *
 * Pure and DOM-free, like difficulty.js. fares.js drives it (spawn, refill, drop-off, walk-off,
 * strike) and main.js only shows the waves and resets it with the run. `?arcade=classic` turns the
 * whole thing off and plays the continuous rider race as it was.
 *
 * Every number here is a first guess, for tuning by playing.
 */

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/** Drop-offs to clear wave `n` (1-based). Wave 1 counts the tutorial fare. */
export const quotaFor = (n) => Math.min(8, 2 + n);

/**
 * Riders the kerb is topped up to in wave `n`. MAX_FARES + RACE_SPARE_SLOTS in fares.js is seven
 * slots: five on the kerb, one in the car and one climbing out still fits, and a spawn with no free
 * slot is skipped rather than wrong.
 */
export const kerbSize = (n) => Math.min(5, 2 + Math.floor(n / 2));

/** Seconds between top-ups in wave `n`, before the tuner. */
export const gapFor = (n) => Math.max(1.5, 5 - 0.5 * (n - 1));

/**
 * The wave's clock over the trip at cruise — difficulty.js's `pace`, but stepped by wave rather
 * than ramped by drop-offs. 1.0 is a clean legal drive arriving on the last second; below it the
 * seconds come out of Loco Mode. Floored at difficulty.js's `paceEnd` (0.85) because
 * `LOCO_PACE_SELF` (0.8) is the fastest the taxi can actually be driven, and the patience draw and
 * the tuner both spread round it.
 */
export const paceFor = (n) => Math.max(0.85, 1.4 - 0.1 * (n - 1));

/**
 * Each rider's patience round the wave's pace. Narrower than the race's RACE_PATIENCE (0.6–1.5):
 * at a late wave's pace the race's low end is a rider nobody can make, and a kerb of five with
 * two dead riders on it is noise rather than a choice.
 */
export const WAVE_PATIENCE = Object.freeze([0.75, 1.35]);

/**
 * The patience range in wave `n`. Once the pace has hit its floor (wave 7) the top of the range
 * comes down 0.05 a wave to 0.95, so the clocks keep shortening and a run does end: the headless
 * Loco player, which drives at 0.8, ran one city for over an hour on a fixed range. At the bottom
 * the best rider on the kerb is 0.85 × 0.95 ≈ 0.81 of a clean drive, and the tuner decides which
 * side of the taxi's 0.8 that lands.
 */
export const patienceFor = (n) =>
  [WAVE_PATIENCE[0], Math.max(0.95, WAVE_PATIENCE[1] - 0.05 * Math.max(0, n - 7))];

/** Seconds with no new riders after a wave is cleared, while "Wave N" is up. */
export const BREATHER = 4;

/**
 * The share of a rider's clock a pressed player arrives with. Measured, not chosen: the headless
 * player in `tools/waves.mjs` (which takes the most urgent rider it can make) lands its drop-offs
 * with a median of about this much left. A first cut at 0.3 read every one of its drop-offs as a
 * struggle and drove heat to -1 by wave 5, easing a perfect player.
 */
export const TARGET_MARGIN = 0.15;

/** How far heat can move the clocks (as a fraction) and the gaps, at its extremes. */
export const PATIENCE_SWING = 0.18;
export const GAP_SWING = 0.3;

// How hard each thing moves heat. A plain drop-off on the target margin is +0.08, so a run that never
// slips reaches the top in about a dozen; one on the last second is +0.08 - 0.15 × 0.2 = +0.05, one
// with half its clock left +0.13. A strike is -0.4, five drop-offs back.
const HEAT_STEP = 0.08;
const HEAT_PER_MARGIN = 0.2;
const HEAT_COMBO = 0.04;
const HEAT_STRIKE = -0.4;
const HEAT_WALKED = -0.01;
// Below this much health the taxi starts easing the clocks, up to HP_EASE heat at a wreck's door.
const HP_EASE_FROM = 0.6;
const HP_EASE = 0.3;

export function createWaves() {
  const state = {
    wave: 1,
    // Drop-offs this wave.
    cleared: 0,
    heat: 0,
    // Sim time (fares.js `state.elapsed`) until which a cleared wave holds new riders back.
    holdUntil: -Infinity,
    // The deepest wave reached, for the run-end card.
    best: 1,
  };

  /** Heat after the taxi's damage is counted in — see HP_EASE. `hp` is a 0..1 fraction. */
  const effectiveHeat = (hp = 1) => {
    const ease = hp >= HP_EASE_FROM ? 0 : HP_EASE * (HP_EASE_FROM - hp) / HP_EASE_FROM;
    return clamp(state.heat - ease, -1, 1);
  };

  return {
    state,

    /** Riders the kerb should hold right now. */
    kerb: () => kerbSize(state.wave),

    /** Seconds between top-ups right now: the wave's, shortened when the player has room. */
    gap: (hp = 1) => gapFor(state.wave) * (1 - GAP_SWING * effectiveHeat(hp)),

    /** True while a cleared wave's breather holds new riders back. */
    holding: (elapsed) => elapsed < state.holdUntil,

    /**
     * A new rider's clock: the trip's seconds at cruise (`work`, plus the curve's reaction
     * allowance) at the wave's pace, times a patience draw, times the tuner. Clamped to the curve's
     * floor and ceiling, which the caller passes in from difficulty.js's tuning.
     */
    limitFor(work, { rng, reaction, floor, ceiling, hp = 1 }) {
      const [lo, hi] = patienceFor(state.wave);
      const patience = rng.range(lo, hi);
      const tuned = 1 - PATIENCE_SWING * effectiveHeat(hp);
      const raw = (work + reaction) * paceFor(state.wave) * patience * tuned;
      return { patience, limit: Math.round(clamp(raw, floor, ceiling)) };
    },

    /**
     * A drop-off. `margin` is the share of the rider's clock left on arrival, `mult` the combo
     * multiplier it paid at. Returns the new wave's number when this one cleared it, else null.
     */
    delivered({ margin, mult = 1, elapsed }) {
      state.heat = clamp(state.heat + HEAT_STEP + HEAT_PER_MARGIN * (clamp(margin, 0, 1) - TARGET_MARGIN)
        + (mult >= 2 ? HEAT_COMBO : 0), -1, 1);
      state.cleared += 1;
      if (state.cleared < quotaFor(state.wave)) return null;
      state.wave += 1;
      state.best = Math.max(state.best, state.wave);
      state.cleared = 0;
      state.holdUntil = elapsed + BREATHER;
      return state.wave;
    },

    /** A rider sent for and lost: a strike. */
    struck: () => { state.heat = clamp(state.heat + HEAT_STRIKE, -1, 1); },

    /** A rider passed over who walked off. */
    walked: () => { state.heat = clamp(state.heat + HEAT_WALKED, -1, 1); },

    /** Heat as the next rider will see it, for the tools and `__taxi`. */
    heat: effectiveHeat,

    reset() {
      Object.assign(state, { wave: 1, cleared: 0, heat: 0, holdUntil: -Infinity, best: 1 });
    },
  };
}
