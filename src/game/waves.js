/**
 * Arcade survival: the run in waves, and the quiet tuner that keeps each one tight.
 *
 * Tyler, 2026-12-05: "Progressive rounds where we spawn more and more riders with shorter and
 * shorter urgency timers. You should build a simple dynamic difficulty tuner that keeps the
 * pressure on and takes into account how the player is doing."
 *
 * **A wave is a number of drop-offs** (`quotaFor`). Clear it and the next one starts: a beat with
 * no new riders and every clock held (`BREAK_SECONDS`, "Wave 3 clear!" then a countdown, time to hit the
 * garage or take a quest), "Wave 4" over the city, and then a bigger kerb, faster arrivals and
 * shorter clocks. **Every rider let go is a strike** (Tyler, 2026-12-05: "walkoffs should be
 * strikes" — steered in Joystick mode nobody is ever sent for, so the race's free walk-off left those
 * runs nothing to lose on the kerb), so the wave is "serve them all": each clock is budgeted over the
 * queue ahead of it (fares.js), and the kerb and arrivals are sized off what one taxi can serve.
 * What ends a run: the third strike, a wreck or a bust. The waves are how far you got.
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
 *   one unambiguous sign that the clocks have got ahead of the player — a rider walking off counts;
 * - and a battered taxi eases it while the damage stands (`hpEase`, read at each spawn rather than
 *   stored, so a repair gives it back).
 *
 * Every step is small and bounded so it reads as the wave, not as rubber-banding: at its extremes
 * the clocks move ±`PATIENCE_SWING` and the gaps ±`GAP_SWING`, against a wave-to-wave step of ~8%.
 * A strong player gets each wave's clocks a little shorter than written; a struggling one a little
 * longer. Nobody gets a wave easier than the one before it was written.
 *
 * Pure and DOM-free, like difficulty.js. fares.js drives it (spawn, refill, drop-off,
 * strike) and main.js only shows the waves and resets it with the run. `?arcade=classic` turns the
 * whole thing off and plays the continuous rider race as it was.
 *
 * Every number here is a first guess, for tuning by playing.
 */

import { FARE_CYCLE } from './difficulty.js';

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/** Drop-offs to clear wave `n` (1-based). Wave 1 counts the tutorial fare. */
export const quotaFor = (n) => Math.min(8, 2 + n);

/**
 * Most riders the kerb holds in wave `n`. Every rider let go is a strike in survival, so this is
 * how many the player may have to juggle at once, not how many they get to choose between: a first
 * cut at the race's 2→5 (with walk-offs free) ended a perfect player inside three minutes once
 * walk-offs counted.
 */
export const kerbSize = (n) => Math.min(4, 1 + Math.ceil(n / 2));

/**
 * Riders offered per rider one taxi can serve in wave `n` — difficulty.js's `pressure`, by wave.
 * Below 1 the kerb drains between arrivals; above it, it fills faster than anyone can empty it,
 * and the wave is a matter of time.
 */
export const pressureFor = (n) => Math.min(1.5, 0.75 + 0.1 * (n - 1));

/** Seconds between arrivals in wave `n`, before the tuner: FARE_CYCLE / pressure. */
export const gapFor = (n) => FARE_CYCLE / pressureFor(n);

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

/**
 * The break between waves (Tyler, 2026-12-05: "a quick cooldown between waves to hit the garage and
 * repair or do a quest"): no new riders, and every clock on the board held, so nobody already
 * waiting or aboard spends it. 20 s is about a cross-town drive at cruise plus the garage's own
 * visit — time for one errand, not two.
 */
export const BREAK_SECONDS = 20;
/** `?wavebreak=classic`: the first cut's four-second beat with no new riders and the clocks running. */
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
// Below this much health the taxi starts easing the clocks, up to HP_EASE heat at a wreck's door.
const HP_EASE_FROM = 0.6;
const HP_EASE = 0.3;

/**
 * **Timed shifts** (Tyler, 2026-12-24: "what if instead of riders having urgency, the shift was just
 * timed and you had to collect and drop off so many riders in that time period? Like just a global
 * maximizing function"). The default since then; `?timedshift=classic` is the per-rider clocks above.
 *
 * Nobody on the kerb or in the car has a clock of their own — they wait — and nobody walks off, so
 * there are no strikes. Each shift is a clock (`SHIFT_CLOCK`) and a quota (`timedQuotaFor`): the
 * buzzer clears the shift if the quota is in, and ends the run if it is not ("Shift missed!").
 * Hitting the quota early does **not** end the shift: the rest of the clock is for riders over the
 * quota, which pay like any other, so the run is a maximiser with a floor under each shift. A rider
 * still aboard on the buzzer counts for nothing and is gone with the shift, unpaid (fares.js), even one
 * who would have made the quota. That one used to be honoured ("Last ride!"); Tyler, 2026-12-26: "Feels
 * like a loophole. If you don't complete the run during the shift it shouldn't count."
 *
 * Shift 1's clock starts as the run does (`begin`, called by main.js once the taxi is the player's),
 * and the first rider counts (Tyler, 2026-12-26: "why doesn't the first shift start right away?").
 * Only a player who has never finished a ride gets an untimed one first: nobody calls `begin`, and
 * that rider's drop-off starts the clock instead and counts for nothing.
 */
export const SHIFT_CLOCK = 120;
/**
 * Shift 1 is a warm-up instead (Tyler, 2026-12-24: "for the first shift... a 30 second intro round"):
 * one rider, and 45 s to do it in rather than 30, because a pickup and a drop-off is about 32 s of
 * perfect cruising (below) and a new player missing the first shift would end the run on the spot. With
 * nobody honoured at the buzzer the perfect player at cruise misses it in 12 of 30 cities, against 3 of 30
 * at 60, and Tyler kept 45 (2026-12-26: "Leave it 45s please"). That was with an untimed ride before it;
 * with shift 1's rider the run's easy first (`begin`), it misses none of 30.
 */
export const WARMUP_CLOCK = 45;
export const shiftClockFor = (n) => (n === 1 ? WARMUP_CLOCK : SHIFT_CLOCK);
/**
 * Drop-offs a timed shift needs: 1 in the warm-up, 3 in shift 2, then one more a shift. Sized off `node tools/waves.mjs 12 1.5
 * timed`: the headless perfect player taking the nearest rider on a kerb of three makes one about
 * every 32 s at cruise, so a two-minute shift holds three to four. Measured (12 cities): it reaches
 * shift 3 (p10 2, p90 3) in a median 5.4 minutes, 7 drop-offs, and every run ends on a missed quota.
 * With an untimed first ride before shift 1 it was shift 2, 3.4 minutes and 4.
 * On a flat two-minute clock with quotas of 2, 3, 4 it reached shift 4 in 9.1 minutes, and on 90 s
 * shift 3 in 5.5. A person is slower than that player and faster on Loco than it is (it holds Loco
 * blind and wrecks on 10 runs in 12), and has the shop to come, so these are a first guess for tuning
 * by playing.
 *
 * The metro (`?city=metro`) keeps these quotas and this clock. Its riders turn up as near and its
 * ordinary trips are as long as the island's (fares.js `METRO_TRIPS`), so a shift of them holds what
 * an island shift does: `node tools/metrofares.mjs` measures a mean 3.1 drop-offs in a two-minute
 * shift against the island's 2.9, and the same player reaching shift 3 in both. Its cross-town fares
 * cost about two hops of the clock and count one, which is a choice the player makes with the
 * suitcase in view, not something the quota has to pay for.
 */
export const timedQuotaFor = (n) => (n === 1 ? 1 : 1 + n);
/**
 * Patrol cruisers on the streets in timed shift `n`: none in the warm-up, then one more every second
 * shift, up to the three main.js builds. In place of the Difficulty mode's own count.
 */
export const patrolsFor = (n) => Math.min(3, Math.floor(n / 2));
/** Riders waiting at once in a timed shift, and the seconds between top-ups. */
export const TIMED_KERB = 3;
export const TIMED_GAP = 3;

/**
 * `start` is the shift a run opens on (main.js `?wave=N`, for testing a late shift without playing
 * up to it), opened the same way as shift 1.
 */
export function createWaves({
  breather = BREAK_SECONDS, holdClocks = true, timed = false, start = 1,
  // For the tools: a quota of their own, `(shift) => drop-offs`. tools/metrofares.mjs passes one of
  // zero, so no shift is ever missed and what it counts is what a shift holds.
  quota: quotaOverride = null,
} = {}) {
  const quota = quotaOverride ?? (timed ? timedQuotaFor : quotaFor);
  const state = {
    wave: start,
    // Drop-offs this wave.
    cleared: 0,
    heat: 0,
    // Sim time (fares.js `state.elapsed`) until which a cleared wave holds new riders back.
    holdUntil: -Infinity,
    // The deepest wave reached, for the run-end card.
    best: start,
    // Timed shifts only: seconds left on this shift's clock (null until shift 1 starts: `begin`, or a
    // new player's untimed first drop-off).
    shiftLeft: null,
    // Drop-offs in the shift just cleared, for the screen that counts them up (game/shiftdone.js).
    last: 0,
    // The shift whose break has been called time on (`endBreak`), or 0.
    called: 0,
  };

  // The next shift: a fresh clock after the break, and the kerb held through it.
  function advance(elapsed) {
    state.last = state.cleared;
    state.wave += 1;
    state.best = Math.max(state.best, state.wave);
    state.cleared = 0;
    state.holdUntil = elapsed + breather;
    if (timed) state.shiftLeft = shiftClockFor(state.wave);
    return state.wave;
  }

  /** Heat after the taxi's damage is counted in — see HP_EASE. `hp` is a 0..1 fraction. */
  const effectiveHeat = (hp = 1) => {
    const ease = hp >= HP_EASE_FROM ? 0 : HP_EASE * (HP_EASE_FROM - hp) / HP_EASE_FROM;
    return clamp(state.heat - ease, -1, 1);
  };

  return {
    state,

    /** True for timed shifts: no rider clocks, a clock and a quota per shift — see SHIFT_CLOCK. */
    timed,

    /** Drop-offs this shift needs. */
    quota: () => quota(state.wave),

    /** Riders the kerb should hold right now. */
    kerb: () => (timed ? TIMED_KERB : kerbSize(state.wave)),

    /** Seconds between top-ups right now: the wave's, shortened when the player has room. */
    gap: (hp = 1) => (timed ? TIMED_GAP : gapFor(state.wave) * (1 - GAP_SWING * effectiveHeat(hp))),

    /** True while a cleared wave's breather holds new riders back. */
    holding: (elapsed) => elapsed < state.holdUntil,

    /** Seconds left on the break between waves, 0 outside one. */
    breakLeft: (elapsed) => Math.max(0, state.holdUntil - elapsed),

    /**
     * Stops the break's countdown for `dt`: the garage or an event has the taxi, and the break is
     * for getting to one, not for doing it in (a race alone outlasts it). fares.js calls it.
     */
    holdBreak(dt, elapsed) { if (timed && elapsed - dt < state.holdUntil) state.holdUntil += dt; },

    /**
     * Calls time on the break, `after` seconds from now: its errand is done, so what is left on it would
     * only be waited out. Never makes a break longer. Returns false outside one.
     */
    endBreak(elapsed, after = 0) {
      if (!timed || elapsed >= state.holdUntil) return false;
      state.holdUntil = Math.min(state.holdUntil, elapsed + after);
      state.called = state.wave;
      return true;
    },

    /** True in the last beat of a break that `endBreak` has called: too late to start anything in it. */
    closing: (elapsed) => state.called === state.wave && elapsed < state.holdUntil,

    /** True while the break holds every clock on the board — see BREAK_SECONDS. Always, timed. */
    clocksHeld: (elapsed) => timed || (holdClocks && elapsed < state.holdUntil),

    /**
     * A timed shift's clock, run by fares.js while the fare loop is not paused. Returns 'buzzer' on
     * the frame it reaches 0:00, else null. Stopped through the break and before shift 1.
     */
    tick(dt, elapsed) {
      if (!timed || state.shiftLeft === null || elapsed < state.holdUntil) return null;
      state.shiftLeft = Math.max(0, state.shiftLeft - dt);
      return state.shiftLeft === 0 ? 'buzzer' : null;
    },

    /** The run's first shift starts now, with its first rider counting. */
    begin() { if (timed && state.shiftLeft === null) state.shiftLeft = shiftClockFor(state.wave); },

    /** True once a timed run's first shift has started. */
    begun: () => timed && state.shiftLeft !== null,

    /** Puts a timed shift's clock back to full: its start screen is not up yet (main.js `updateShiftStart`). */
    rewind() { if (timed && state.shiftLeft !== null) state.shiftLeft = shiftClockFor(state.wave); },

    /**
     * The buzzer. Returns 'cleared' (quota in, next shift on its break) or 'missed' (the run is over).
     * Only drop-offs made by now count: whoever is aboard does not.
     */
    buzzer({ elapsed }) {
      if (state.cleared < quota(state.wave)) return 'missed';
      advance(elapsed);
      return 'cleared';
    },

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
     * multiplier it paid at; `count` is how many riders got out (timed shifts only). Returns the new wave's number when this one cleared it, else null.
     */
    delivered({ margin, mult = 1, elapsed, count = 1 }) {
      if (timed) {
        // A new player's untimed first ride: it starts shift 1's clock and counts for nothing.
        if (state.shiftLeft === null) { state.shiftLeft = shiftClockFor(state.wave); return null; }
        state.cleared += count;
        return null;
      }
      state.heat = clamp(state.heat + HEAT_STEP + HEAT_PER_MARGIN * (clamp(margin, 0, 1) - TARGET_MARGIN)
        + (mult >= 2 ? HEAT_COMBO : 0), -1, 1);
      state.cleared += 1;
      if (state.cleared < quotaFor(state.wave)) return null;
      return advance(elapsed);
    },

    /** A rider sent for and lost: a strike. */
    struck: () => { state.heat = clamp(state.heat + HEAT_STRIKE, -1, 1); },


    /** Heat as the next rider will see it, for the tools and `__taxi`. */
    heat: effectiveHeat,

    reset() {
      Object.assign(state, {
        wave: start, cleared: 0, heat: 0, holdUntil: -Infinity, best: start, shiftLeft: null, last: 0, called: 0,
      });
    },
  };
}
