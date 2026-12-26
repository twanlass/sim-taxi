/**
 * The steering stick: a virtual joystick bottom left that drives Pac-Man steering (game/steer.js).
 * Tyler, 2026-11-24: "No swipe. Let's add a virtual joystick bottom left" — `?steer=swipe` keeps
 * the swipe version.
 *
 * **It points at streets, not at screen directions.** The camera looks down the city's diagonal, so
 * the four ways a car can drive lie on screen at roughly 30° above and below the horizontal, right
 * and left — and a stick's "up" sits exactly between two of them. So the stick snaps to the nearest
 * of the four *as they are drawn*, measured off the live camera (`toScreen`). (Its rim carried a
 * notch at each of the four; Tyler found them confusing — they read as pointing in odd directions
 * rather than along the diagonal streets — and they went.) Snapping absolutely rather
 * than relative to the heading is what makes *holding* the stick mean something: held toward
 * up-right, the taxi takes up-right at the next corner that has it and keeps going that way, where
 * a heading-relative reading would read the same hold as a fresh turn after every corner and
 * staircase across the city.
 *
 * **The screen's own axes are where the snap is least sure.** With the streets at ±29°, the borders
 * between the four directions fall exactly on screen up, down, left and right — the pushes a thumb
 * makes most. Tyler, 2026-11-24: "when I'm kind of pointing it in the direction I want to go, it's
 * not quite right." Two things were costing those pushes:
 *
 * - **Backwards won the border.** Heading down-right, a push straight up is a coin toss between
 *   up-right (a left turn) and up-left (backwards) — and backwards is ignored, so half of them did
 *   nothing at all. A push within `BACK_GRACE` of the border between the way back and a turn now
 *   takes the turn: up is the left turn, left is the right turn. A push squarely backwards still
 *   says nothing. The first cut left the way back out altogether, and the debug line showed what
 *   that cost: a thumb pushed straight back got a perpendicular turn nobody asked for.
 * - **No hysteresis.** A thumb resting near a border wobbles across it, and the queue flipped with
 *   it. Once a hold has picked a direction it keeps it until the push is `HOLD_MARGIN` past the
 *   border.
 *
 * Holding pushes the direction every frame; letting go leaves the last one queued (the Pac-Man
 * buffer), so a flick is enough and the thumb can come off. Pushing toward the way the car is
 * already going clears the queue — the U-turn stays the brake's move.
 *
 * **The centre lands under the thumb** (Tyler, 2026-12-26: "It felt more dialed when testing on Mac
 * with the ps4 controller vs iPhone"). A pad's stick is under the thumb by construction; the drawn one
 * was measured from a fixed centre, so a thumb that landed 15px off it was already steering 15px that
 * way, and one that wandered past the rim had all of that to come back through before it could point
 * the other way. Three ways to hold it (`STICK_MODES`):
 *
 * - `float`, the default (Tyler, having driven all three on the phone: "I think float feels best"): the
 *   centre is where the thumb came down and stays there.
 * - `follow`: the same, and past the rim it trails along behind, so the other way is never further off
 *   than the rim is, however far the thumb has wandered.
 * - `classic`: the drawn centre, `KNOB_TRAVEL` and `DEAD_ZONE`.
 *
 * The first two also have a longer throw and a smaller dead zone (`STICK_FEEL`). At 34px a 3px slip of
 * the thumb is 5.0° of heading; at 48 it is 3.6°. They answer in the classic stick's units
 * (`stickPush`), as the pad does, so nothing that reads the stick knows which one is in use.
 *
 * **And it can land anywhere lower left** (Tyler, the same day: "What about making the joystick touch
 * area bigger?"): `zone` is a second press target under the HUD, on a phone held sideways. What it
 * covers is the city, so a press there that lifts again without steering is handed on as a tap.
 */

// Grid direction vectors (DIR: PX, PZ, NX, NZ).
const DIR_VEC = [[1, 0], [0, 1], [-1, 0], [0, -1]];
// How far the knob travels, and how far it has to go before it says anything, in CSS pixels.
export const KNOB_TRAVEL = 34;
export const DEAD_ZONE = 12;
// The same two for the stick that lands under the thumb, in CSS pixels. The dead zone is measured from
// where the thumb landed, so it only has to swallow the settling of the contact, not a bad landing.
export const STICK_FEEL = Object.freeze({ travel: 48, dead: 8 });
/** How the stick is held, and the first is the default. */
export const STICK_MODES = Object.freeze(['float', 'follow', 'classic']);
// A press on the zone let go sooner than this, never having steered, was a tap on the city, in seconds.
export const TAP_S = 0.3;
// How far past a border a held push has to go before the stick changes its mind, in radians.
const HOLD_MARGIN = (15 * Math.PI) / 180;
// How near the border with a turn a push toward the way back has to be to take that turn, in radians.
const BACK_GRACE = (20 * Math.PI) / 180;

/**
 * Which street direction a stick vector `(sx, sy)` (screen pixels, y down) points at: the one whose
 * on-screen direction is nearest by angle, and `prev` for as long as it is within `HOLD_MARGIN` of
 * the nearest. `exclude` (the way back) is never answered: a push nearest it takes the runner-up if
 * it is within `BACK_GRACE` of the border between them, and is null otherwise.
 */
export function snapStick(sx, sy, toScreen, { exclude = null, prev = null } = {}) {
  const sl = Math.hypot(sx, sy) || 1;
  const angle = new Array(4).fill(Infinity);
  let best = null;
  for (let d = 0; d < 4; d++) {
    const v = toScreen(DIR_VEC[d][0], DIR_VEC[d][1]);
    const cos = (v.x * sx + v.y * sy) / ((Math.hypot(v.x, v.y) || 1) * sl);
    angle[d] = Math.acos(Math.max(-1, Math.min(1, cos)));
    if (d !== exclude && (best == null || angle[d] < angle[best])) best = d;
  }
  // The border between two directions is where their angles are equal, so a push sits half their
  // difference from it.
  if (exclude != null && angle[exclude] < angle[best]
    && (angle[best] - angle[exclude]) / 2 > BACK_GRACE) return null;
  if (prev != null && prev !== exclude && angle[prev] - angle[best] < HOLD_MARGIN) return prev;
  return best;
}

/** Where a centre at `(cx, cy)` goes with the thumb at `(x, y)`: towed along `travel` behind it. */
export function followCentre(cx, cy, x, y, travel) {
  const dx = x - cx;
  const dy = y - cy;
  const len = Math.hypot(dx, dy);
  if (len <= travel) return { cx, cy };
  const k = (len - travel) / len;
  return { cx: cx + dx * k, cy: cy + dy * k };
}

/**
 * A push of `(dx, dy)` px on a stick with this `travel` and `dead` zone, in the classic stick's units:
 * under `DEAD_ZONE` long while it is inside the dead zone, then growing from there to `KNOB_TRAVEL` at
 * the rim, on the pad's curve (`deadZone` in game/gamepad.js).
 */
export function stickPush(dx, dy, { travel, dead }) {
  const raw = Math.hypot(dx, dy);
  if (raw === 0) return { dx: 0, dy: 0, len: 0 };
  const len = raw < dead
    ? (raw / dead) * DEAD_ZONE * 0.999
    : Math.max(DEAD_ZONE, Math.min(1, (raw - dead) / Math.max(1, travel - dead)) * KNOB_TRAVEL);
  return { dx: (dx / raw) * len, dy: (dy / raw) * len, len };
}

/**
 * @param el        the #stick element (well + knob inside it)
 * @param toScreen  `(dx, dz) => { x, y }`, a world ground vector in screen pixels
 * @param onPush    called with a grid direction while the stick is pushed, and with null on release
 * @param back      () => the grid direction straight back from the taxi's next decision, or null
 * @param mode      () => one of `STICK_MODES`, read as the thumb comes down
 * @param feel      () => `{ travel, dead }` in CSS px for every mode but `classic`, read live
 * @param zone      a second element a thumb can come down on, or null (index.html `#stick-zone`)
 * @param onTap     called with the `pointerup` of a press on `zone` that was a tap (`TAP_S`)
 */
export function createJoystick({ el, toScreen, onPush, back = () => null, mode = () => 'classic', feel = () => STICK_FEEL,
  zone = null, onTap = () => {} }) {
  const knob = el.querySelector('.stick-knob');
  const well = el.querySelector('.stick-well');
  let press = null;
  let picked = null;
  let vec = null;

  function read(event) {
    const f = press.mode === 'classic' ? null : feel();
    const travel = f ? f.travel : KNOB_TRAVEL;
    if (press.mode === 'follow') Object.assign(press, followCentre(press.cx, press.cy, event.clientX, event.clientY, travel));
    const dx = event.clientX - press.cx;
    const dy = event.clientY - press.cy;
    const len = Math.hypot(dx, dy);
    vec = f ? stickPush(dx, dy, f) : { dx, dy, len };
    const k = len > travel ? travel / len : 1;
    const bx = press.cx - press.homeX;
    const by = press.cy - press.homeY;
    knob.style.transform = `translate(${bx + dx * k}px, ${by + dy * k}px)`;
    if (f && well) well.style.transform = `translate(${bx}px, ${by}px)`;
    picked = vec.len >= DEAD_ZONE ? snapStick(dx, dy, toScreen, { exclude: back(), prev: picked }) : null;
    onPush(picked, vec.len >= DEAD_ZONE);
  }

  const down = (event) => {
    if (!event.isPrimary && press) return;
    const on = event.currentTarget ?? el;
    event.preventDefault();
    const r = el.getBoundingClientRect();
    const homeX = r.left + r.width / 2;
    const homeY = r.top + r.height / 2;
    const how = mode();
    press = { id: event.pointerId, mode: how, homeX, homeY, at: event.timeStamp, tap: on === zone,
      cx: how === 'classic' ? homeX : event.clientX, cy: how === 'classic' ? homeY : event.clientY };
    try { on.setPointerCapture(event.pointerId); } catch { /* a synthetic press has no pointer to capture */ }
    el.classList.add('is-held');
    read(event);
  };
  const move = (event) => {
    if (!press || event.pointerId !== press.id) return;
    read(event);
    if (vec.len >= DEAD_ZONE) press.tap = false;
  };
  const release = (event) => {
    if (!press || event.pointerId !== press.id) return;
    const tapped = press.tap && event.type === 'pointerup' && event.timeStamp - press.at < TAP_S * 1000;
    press = null;
    picked = null;
    vec = null;
    el.classList.remove('is-held');
    knob.style.transform = '';
    if (well) well.style.transform = '';
    onPush(null, false);
    if (tapped) onTap(event);
  };
  for (const target of zone ? [el, zone] : [el]) {
    target.addEventListener('pointerdown', down);
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', release);
    target.addEventListener('pointercancel', release);
    // iOS selection and magnifier gestures run off the raw touch stream (see CLAUDE.md).
    target.addEventListener('touchstart', (event) => { if (event.cancelable) event.preventDefault(); },
      { passive: false });
  }

  return {
    held: () => Boolean(press),
    /**
     * The push while held (`{ dx, dy, len }`), else null: CSS px of the classic stick's throw, past
     * the dead zone once `len` reaches `DEAD_ZONE`.
     */
    vector: () => vec,
    /** The street direction the current push snapped to, or null (released or in the dead zone). */
    picked: () => picked,
    /** The stick's centre and top, in viewport pixels — where the tip points. */
    top: () => {
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top };
    },
  };
}
