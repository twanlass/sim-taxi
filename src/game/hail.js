import { createSpeech } from './speech.js';

/**
 * "Hey! Taxi!" from the nearest rider on the kerb as a run's first shift gets going.
 *
 * The tutorial says it to a player who has never finished a ride (game/tutorial.js), dimmed city, pan and
 * all. Everyone else's run opens straight on shift 1 and skipped it; Tyler missed it (2026-12-30: "I think
 * we're missing the 'hey taxi' speech bubble on the first run", then "Always show it"). This is only the
 * bubble: the clock runs, the camera stays on the taxi, and the layer takes no taps, so a tap at the rider
 * goes through to them.
 */
export const HAIL_LINE = 'Hey! {Taxi!}';
/** How long it stands once it is typed out. */
export const HAIL_LINGER = 3.5;
// The tutorial's own two points on a rider: over the marker, and their shoulders from beside.
const TIP_Y = 8;
const SIDE_Y = 1.6;

/** The rider on the kerb nearest `at`, or null. Pure. */
export function nearestWaiting(fares, at, placeOf) {
  let best = null;
  let bestD = Infinity;
  for (const fare of fares) {
    if (fare.stage !== 'waiting') continue;
    const p = placeOf(fare);
    const d = Math.hypot(p.x - at.x, p.z - at.z);
    if (d < bestD) { best = fare; bestD = d; }
  }
  return best;
}

/**
 * @param project (x, y, z) => {x, y}, world to viewport pixels
 * @param taxi    the live taxi car
 * @param fares   () => the board's fares
 * @param placeOf (fare) => {x, z}, the kerb corner they stand on
 */
export function createHail({ viewport = null, project, taxi, fares, placeOf }) {
  const root = document.getElementById('hail');
  if (!root) return { due() {}, update() {}, reset() {}, isOpen: () => false };
  const bubble = createSpeech(root, { viewport });
  let due = false;
  let fare = null;
  let left = 0;
  const at = (y) => () => { const p = placeOf(fare); return project(p.x, y, p.z); };

  function reset() {
    due = false;
    bubble.hide();
  }
  return {
    /** The next live frame with a rider on the kerb says it. */
    due() { due = true; },
    /** `held`: the shift's strips are still being read. */
    update(dt, { held = false, over = false } = {}) {
      if (over) { reset(); return; }
      bubble.update(dt);
      if (due && !held) {
        const next = nearestWaiting(fares(), taxi, placeOf);
        if (!next) return;
        due = false;
        fare = next;
        left = HAIL_LINGER;
        bubble.show('', HAIL_LINE, at(TIP_Y), null, { perch: { beside: at(SIDE_Y) } });
      }
      if (!bubble.isOpen()) return;
      // Answered: they are on their way over, or aboard.
      if (fare.stage !== 'waiting') { bubble.hide(); return; }
      if (!bubble.isTyping()) left -= dt;
      if (left <= 0) bubble.hide();
    },
    reset,
    isOpen: () => bubble.isOpen(),
  };
}
