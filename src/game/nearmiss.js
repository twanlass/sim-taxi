/**
 * Just short: the ending of a shift missed by one drop-off with that rider aboard and nearly there.
 * Tyler, 2026-12-26, on losing the "Last ride!": "Feels like it needs a slow mo fail screen that shows
 * you just coming up short."
 *
 * At 0:00 the world drops into slow motion with the taxi and the ring it was making for both in
 * frame, the taxi rolls on and stops short of it, and "So close!" comes up over how far it had to go.
 * The camera then closes on the empty ring, and the run-end card follows. Any other missed shift (more
 * than one short, nobody aboard, or a long way off) ends as it did: there was nothing to be close to.
 *
 * The rules and the numbers are here, with the words; main.js runs the clock, the camera and the car
 * (`updateNearMiss`), and `#near-miss` in index.html has the look. `?nearmiss=classic` is off.
 */

/** Furthest from the drop's reach that still counts, in world units: under two blocks, so both fit the shot. */
export const NEAR_GAP = 36;
/** Feet a world unit stands for: the drawn taxi is 4 units and a cab is about 16 feet. */
const FEET = 4;

/**
 * Was that one just short? `need` and `got` are the shift's, `seats` how many riders are aboard, and
 * `gap` how much further the taxi had to go to have dropped them off. Null, or the feet it was short by.
 */
export function feetShort({ need, got, seats, gap }) {
  if (got + seats < need || gap > NEAR_GAP) return null;
  return Math.max(1, Math.round(gap * FEET));
}

/** Wall-clock ms: the slow motion, the words landing, and the hold before the iris takes the shot. */
export const NEAR_BEATS = Object.freeze({ slow: 2600, words: 650, hold: 2900 });
/** The time scale it opens at, and what it has eased back to by the end of `slow`. */
const SLOW_FROM = 0.12;
const SLOW_TO = 0.6;
export function nearMissScale(ms) {
  if (ms >= NEAR_BEATS.slow) return 1;
  const t = Math.max(0, ms) / NEAR_BEATS.slow;
  return SLOW_FROM + (SLOW_TO - SLOW_FROM) * t * t;
}

/** The taxi's roll once the clock has run out: hard on the brakes, in u/s². */
const ROLL_BRAKE = 14;
/** It never gets into the drop's reach, or the shot would show a drop-off that did not count. */
const ROLL_SHORT = 0.6;
/**
 * One step of that roll: `{ v, step }` from the speed it has and the room it has left. The brakes are
 * as hard as the room asks, so it always stops short of the ring rather than being cut off at it.
 */
export function rollShort(v, room, dt) {
  const left = Math.max(0, room - ROLL_SHORT);
  if (v <= 0 || left <= 0) return { v: 0, step: 0 };
  const brake = Math.max(ROLL_BRAKE, (v * v) / (2 * left));
  const next = Math.max(0, v - brake * dt);
  return { v: next, step: Math.min(left, ((v + next) / 2) * dt) };
}

/** The camera's stop: both ends of the gap in frame with room round them, `across` units apart. */
export const nearMissZoom = (across) => Math.min(58, Math.max(30, 18 + across * 1.15));

/** How far the pair sits above the middle, as a share of the half-height: the words have the foot. */
const LIFT = 0.16;
/** Down-screen on the ground is +x and +z alike, and the 33° view shows 0.545 of a unit of it. */
const DOWN = 1 / (0.545 * Math.SQRT2);
/** Where the camera looks for a taxi and a ring this far apart. */
export function nearMissShot(taxi, ring) {
  const zoom = nearMissZoom(Math.hypot(taxi.x - ring.x, taxi.z - ring.z));
  const down = zoom * LIFT * DOWN;
  return { x: (taxi.x + ring.x) / 2 + down, z: (taxi.z + ring.z) / 2 + down, zoom };
}
/** The camera's ease into it, faster than an ending's 2.4: it has settled when the words land. */
export const NEAR_EASE = 5;

export const nearMissOn = () => new URLSearchParams(globalThis.window?.location.search ?? '').get('nearmiss') !== 'classic';

/** The words. */
export function createNearMissCard({ parent = document.body } = {}) {
  let card = null;
  return {
    show(feet) {
      card?.remove();
      card = document.createElement('div');
      card.id = 'near-miss';
      card.setAttribute('role', 'status');
      card.style.setProperty('--words-at', `${NEAR_BEATS.words}ms`);
      const title = document.createElement('div');
      title.className = 'near-miss-title';
      title.textContent = 'So close!';
      const line = document.createElement('div');
      line.className = 'near-miss-line';
      line.textContent = `${feet} ft short`;
      card.append(title, line);
      parent.append(card);
      // The shift bar's red "0:00 · 1 more!" would be saying it twice.
      document.body.classList.add('near-miss');
    },
    /** The iris is closing on the ring: the words go before it reaches them. */
    leave() { card?.classList.add('is-leaving'); },
    hide() { card?.remove(); card = null; if (typeof document !== 'undefined') document.body?.classList.remove('near-miss'); },
  };
}
