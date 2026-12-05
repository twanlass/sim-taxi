/**
 * WASD (and the arrow keys) for free driving in a desktop browser with no controller plugged in.
 * Tyler, 2026-12-05: "add wasd controls for desktop browser (in case you don't have a controller
 * connected in joystick mode)".
 *
 * **Car-relative, not screen-relative.** The pad's stick is a heading on screen, and the streets
 * lie ~29° off horizontal, so a key read the same way points *between* two streets — W alone is 61°
 * off both, and driving along a street would take two keys held for the whole of it. A thumb can
 * aim at 29°; a key cannot. So the keys say what a driver says instead:
 *
 * | Key | Does |
 * |---|---|
 * | W, ↑ | Gas (presses F, the gas pedal; Loco where the gas is Loco) |
 * | S, ↓ | Brake (presses B); stopped, it also pulls the stick back, so the car reverses |
 * | A, ← | Gas, and turn onto the street to the taxi's left |
 * | D, → | Gas, and turn onto the street to the taxi's right |
 *
 * **Every key moves the car** (Tyler, 2026-12-05: "make all keys, wasd, gas + direction"): A and D
 * hold the gas as well as turning, so a corner is one key rather than two, and S is the way back —
 * brake, then reverse. Space stays Loco. W and S press the keyboard's own F and B — dispatched on the body, as the pad
 * does (game/gamepad.js) — so they inherit every guard on the pedals.
 *
 * **A turn is a heading that grows while the key is held.** A or D takes the street axis nearest
 * the nose and points the stick `TAP_DEG` off it, swinging out to the full quarter — the cross
 * street — over `RAMP` seconds held. Letting go lets go of the stick, and the assists straighten the
 * car up. Holding past the quarter keeps that heading, which is only "keep going down this street";
 * pressing the other turn key while one is held starts the next quarter from there, so A then A
 * again held is the U-turn.
 *
 * The first cut latched the whole quarter at the press and kept it after the key came up, so a
 * tap took a corner the way a flick of the touch stick does. On keys that was harsh (Tyler,
 * 2026-12-05: "turns too much when just tapping a or d"): a key has no half-push, so the tap a
 * player makes to straighten up or nudge across a lane asked for a full 90°.
 *
 * **S at speed is only the brake.** A stick pulled back while braking at speed reads as "asking for
 * a turn", which is the handbrake drift — so the pull only joins in below `BACK_V`, where the brake
 * is what makes the car reverse (`reverseStick` in game/freedrive.js). Braking *with* A or D held at
 * speed is the drift, and letting S go with A, D or W still down kicks out of it, as on the pedals.
 */
import { headingToStick } from './freedrive.js';

const QUARTER = Math.PI / 2;
// A turn key's first ask, off the street the nose is on, in degrees...
export const TAP_DEG = 20;
// ...and the seconds held to swing it out to the full quarter.
export const RAMP = 0.35;
// Slower than this (u/s), S pulls the stick back as well as braking.
const BACK_V = 1;

// A and D are gas too: every key moves the car.
const PEDAL = { KeyW: 'gas', ArrowUp: 'gas', KeyS: 'brake', ArrowDown: 'brake',
  KeyA: 'gas', ArrowLeft: 'gas', KeyD: 'gas', ArrowRight: 'gas' };
const TURN = { KeyA: 1, ArrowLeft: 1, KeyD: -1, ArrowRight: -1 };
const PEDAL_KEY = { gas: ['KeyF', 'f'], brake: ['KeyB', 'b'] };

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

/** The street axis nearest `yaw`, quartered toward `dir` (+1 left, −1 right). */
export function turnHeading(yaw, dir) {
  return wrap(Math.round(yaw / QUARTER) * QUARTER + dir * QUARTER);
}

/** How far off its street a turn held `t` seconds asks the nose to point, in radians. */
export function turnReach(t) {
  const tap = (TAP_DEG * Math.PI) / 180;
  return tap + (QUARTER - tap) * Math.min(1, Math.max(0, t) / RAMP);
}

/** A text field takes its own letters; WASD there is typing (the initials prompt). */
function isTyping(target) {
  return target instanceof Element
    && Boolean(target.closest('input, textarea, select, [contenteditable]'));
}

/**
 * @param taxi      the taxi (`yaw`, `v`, as free driving keeps them)
 * @param toScreen  `(dx, dz) => { x, y }`, a world ground vector in screen pixels
 * @param correct   () => free driving's `stickCorrect`, so a heading reads back as itself
 * @param travel    the touch knob's travel in CSS px (the stick vector's full length)
 */
export function createKeySteer({ taxi, toScreen, correct = () => 1, travel = 34 }) {
  const turns = new Set();
  const pedals = { gas: new Set(), brake: new Set() };
  // The turn being held: the street it started from, which way, and when.
  let turn = null;
  const target = () => (turn
    ? wrap(turn.base + turn.dir * turnReach((performance.now() - turn.at) / 1000))
    : null);

  function pedal(which, down) {
    const [code, key] = PEDAL_KEY[which];
    document.body.dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup', {
      key, code, bubbles: true, cancelable: true,
    }));
  }

  window.addEventListener('keydown', (event) => {
    const code = event.code;
    if (!(code in PEDAL)) return;
    if (event.metaKey || event.ctrlKey || event.altKey || isTyping(event.target)) return;
    // The arrows would scroll the page otherwise.
    event.preventDefault();
    if (event.repeat) return;
    const held = pedals[PEDAL[code]];
    if (!held.size) pedal(PEDAL[code], true);
    held.add(code);
    if (!(code in TURN)) return;
    turns.add(code);
    // From the street the nose (or a turn already held) points nearest.
    const from = target() ?? taxi.yaw;
    turn = { base: turnHeading(from, 0), dir: TURN[code], at: performance.now() };
  });
  window.addEventListener('keyup', (event) => {
    const code = event.code;
    if (!(code in PEDAL)) return;
    const held = pedals[PEDAL[code]];
    if (held.delete(code) && !held.size) {
      pedal(PEDAL[code], false);
      // The last pedal pressed wins (main.js `holdBrake`/`holdLocoMode`), so the brake let go
      // while a gas key is still down has already dropped the gas, and nothing would bring it
      // back: press the other pedal again. This is the drift's exit — A held, S tapped and let
      // go — kicking without a third key.
      const other = PEDAL[code] === 'gas' ? 'brake' : 'gas';
      if (pedals[other].size) { pedal(other, false); pedal(other, true); }
    }
    if (turns.delete(code)) {
      // Back to whichever turn key is still down, from where this one had got to; none, no turn.
      const still = [...turns].pop();
      turn = still == null ? null
        : { base: turnHeading(target() ?? taxi.yaw, 0), dir: TURN[still], at: performance.now() };
    }
  });
  // A key let go while the window is in the background never sends its keyup.
  const clear = () => {
    for (const which of Object.keys(pedals)) {
      if (pedals[which].size) pedal(which, false);
      pedals[which].clear();
    }
    turns.clear();
    turn = null;
  };
  window.addEventListener('blur', clear);
  document.addEventListener('visibilitychange', () => { if (document.hidden) clear(); });

  function toStick(yaw) {
    const s = headingToStick(yaw, toScreen, correct());
    return { dx: s.x * travel, dy: s.y * travel, len: travel };
  }

  return {
    /** The keys as a touch-stick vector (`{ dx, dy, len }` CSS px), or null. */
    vector() {
      const aim = target();
      if (aim != null) return toStick(aim);
      if (pedals.brake.size && (taxi.v ?? 0) < BACK_V) return toStick(taxi.yaw + Math.PI);
      return null;
    },
  };
}
