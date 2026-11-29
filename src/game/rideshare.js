/**
 * Ride share — Arcade's tug-of-war between the taxi and the robo-taxis (Tyler, 2026-11-29: "the
 * robo meter is interesting. almost like a proxy for how popular they are becoming").
 *
 * One number, `share`, from 0 (the robots have the city) to 1 (it is all yours), drawn as a bar
 * across the top: taxi yellow from the left, robot cyan from the right, meeting at the share.
 *
 *   - Each of **your** drop-offs pulls it your way, by `you` times the drop-off's combo multiplier —
 *     so combos and moves are what win the city back, which is Tyler's Arcade rule that combos
 *     are what make a fare valuable, without a price on anything.
 *   - Each **robo** drop-off pushes it their way by `robo`.
 *   - At 0 you are **replaced** and the run ends (main.js, `fares.crash`). Cash is still the
 *     score; the bar is how long you last.
 *
 * And the **fleet follows it** (`fleetFor`): the better the player is doing, the more robo-taxis are
 * out, so the bar settles where the player's skill holds it rather than running away either way —
 * a strong player faces three, a struggling one faces one. Snatching a locked rider is not on the
 * bar at all: it stays a combo (+0.5, game/combometer.js), which pulls through the next drop-off.
 *
 * Every number here is a first guess, for Tyler to tune by playing.
 */
import { PALETTE } from '../palette.js';

export const SHARE = Object.freeze({
  // Where a run opens: two robo-taxis' worth (see `fleet`), so the first one out has company soon.
  start: 0.5,
  // A plain drop-off at 1x. Two of these undo one robo drop-off; a 2x combo drop-off undoes one alone.
  you: 0.06,
  robo: 0.12,
  // [share at or above, robo-taxis out], highest first.
  fleet: Object.freeze([[0.7, 3], [0.4, 2], [0, 1]]),
  // Seconds before the next robo-taxi comes on (or one Big Air took out comes back), from an empty
  // bar's slowest to a full bar's quickest: the same rubber band as the fleet.
  gap: Object.freeze([20, 8]),
});

/** How many robo-taxis are out at this share. */
export function fleetFor(share) {
  for (const [at, n] of SHARE.fleet) if (share >= at) return n;
  return SHARE.fleet[SHARE.fleet.length - 1][1];
}

/** Seconds to the next robo-taxi at this share. */
export function spawnGapFor(share) {
  const [slow, quick] = SHARE.gap;
  const u = Math.min(1, Math.max(0, share));
  return slow + (quick - slow) * u;
}

export function createRideShare() {
  const state = { share: SHARE.start, lost: false, pulls: 0 };

  /** A drop-off of yours, at this multiplier. */
  function youDelivered(mult = 1) {
    if (state.lost) return;
    state.share = Math.min(1, state.share + SHARE.you * Math.max(1, mult));
    state.pulls += 1;
  }

  /** A robo-taxi set a rider down. Answers true on the drop-off that replaces you. */
  function roboDelivered() {
    if (state.lost) return false;
    state.share = Math.max(0, state.share - SHARE.robo);
    state.pulls += 1;
    if (state.share <= 0) state.lost = true;
    return state.lost;
  }

  const reset = () => { state.share = SHARE.start; state.lost = false; state.pulls = 0; };

  return {
    state,
    youDelivered,
    roboDelivered,
    fleet: () => fleetFor(state.share),
    spawnGap: () => spawnGapFor(state.share),
    reset,
  };
}

/**
 * The bar. Hidden until `show(true)`; `set(share)` eases the split there (CSS transition) and
 * knocks the bar when it moves, so a pull reads as a pull.
 */
export function createRideShareBar(parent = document.body) {
  const el = document.createElement('div');
  el.id = 'share-bar';
  el.setAttribute('role', 'meter');
  el.setAttribute('aria-label', 'Ride share');
  el.hidden = true;
  el.style.setProperty('--share-you', PALETTE.taxiBody);
  el.style.setProperty('--share-robo', PALETTE.roboGlow);
  el.innerHTML = '<div class="share-you"></div><div class="share-split"></div>';
  parent.appendChild(el);
  const you = el.querySelector('.share-you');
  const split = el.querySelector('.share-split');
  let shown = null;
  let last = null;

  function set(share) {
    const pct = `${(Math.min(1, Math.max(0, share)) * 100).toFixed(1)}%`;
    if (pct === last) return;
    if (last !== null) {
      el.classList.remove('is-pulled');
      void el.offsetWidth;   // restart the knock
      el.classList.add('is-pulled');
    }
    last = pct;
    you.style.width = pct;
    split.style.left = pct;
    el.setAttribute('aria-valuenow', String(Math.round(share * 100)));
  }

  function show(on) {
    if (on === shown) return;
    shown = on;
    el.hidden = !on;
  }

  return { el, set, show };
}
