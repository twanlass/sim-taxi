/**
 * Ride share — Arcade's hidden tally of the race between the taxi and the robo-taxis (Tyler,
 * 2026-11-29: "the robo meter is interesting. almost like a proxy for how popular they are
 * becoming").
 *
 * One number, `share`, from 0 (the robots have the city) to 1 (it is all yours).
 *
 *   - Each of **your** drop-offs pulls it your way, by `you` times the drop-off's combo multiplier —
 *     so combos and moves are what hold the city, which is Tyler's Arcade rule that combos are what
 *     make a fare valuable, without a price on anything.
 *   - Each **robo** drop-off pushes it their way by `robo`.
 *
 * It is not drawn and it does not end the run. It was a bar across the top that ended the run at 0
 * ("Replaced!"); Tyler cut both on 2026-11-30 ("Let's kill the ride share bar. Keep the logic around
 * adding / removing robos for challenge"), with a better round-over mechanic, maybe timed shifts,
 * still to come.
 *
 * What it is for is the **fleet** (`fleetFor`): the better the player is doing, the more robo-taxis
 * are out, so the challenge settles where the player's skill holds it rather than running away
 * either way — a strong player faces three, a struggling one faces one. Snatching a locked rider
 * is not in the tally at all: it stays a combo (+0.5, game/combometer.js), which pulls through the
 * next drop-off.
 *
 * Every number here is a first guess, for Tyler to tune by playing.
 */

export const SHARE = Object.freeze({
  // Where a run opens: two robo-taxis' worth (see `fleet`), so the first one out has company soon.
  start: 0.5,
  // A plain drop-off at 1x. Two of these undo one robo drop-off; a 2x combo drop-off undoes one alone.
  you: 0.06,
  robo: 0.12,
  // [share at or above, robo-taxis out], highest first.
  fleet: Object.freeze([[0.7, 3], [0.4, 2], [0, 1]]),
  // Seconds before the next robo-taxi comes on (or one Big Air took out comes back), from an empty
  // tally's slowest to a full one's quickest: the same rubber band as the fleet.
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
  const state = { share: SHARE.start, pulls: 0 };

  /** A drop-off of yours, at this multiplier. */
  function youDelivered(mult = 1) {
    state.share = Math.min(1, state.share + SHARE.you * Math.max(1, mult));
    state.pulls += 1;
  }

  /** A robo-taxi set a rider down. */
  function roboDelivered() {
    state.share = Math.max(0, state.share - SHARE.robo);
    state.pulls += 1;
  }

  const reset = () => { state.share = SHARE.start; state.pulls = 0; };

  return {
    state,
    youDelivered,
    roboDelivered,
    fleet: () => fleetFor(state.share),
    spawnGap: () => spawnGapFor(state.share),
    reset,
  };
}
