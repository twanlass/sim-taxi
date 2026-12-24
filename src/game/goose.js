import { GOOSE } from '../geometry/rooftoys.js';
import { TAXI_SCALE } from '../geometry/taxi.js';
import { knockCar } from '../sim/traffic.js';

/**
 * The roof goose (shop part `goose`). Tyler, 2026-12-24, on it biting cops: "love this! the cop biting is
 * great too; almost acts like a charm / defense", and that it goes for "anything chasing you".
 *
 * It honks at riders on the kerb as the taxi goes by, which does nothing, and it squawks at whatever is
 * chasing the taxi and gets close: the neck stretches out at them, the head and bill swell to twice the
 * size, and the noise stuns everything in front of it. It used to bite, which Tyler found "pretty
 * underwhelming" (2026-12-24): a peck behind the car is a few pixels for a fifth of a second. Whatever is
 * after you is whatever `chasers` and `flyers` hand it, so anything new that chases the taxi only has to
 * be on one of those lists.
 *
 * Headless over a `pose` callback: `{ yaw, pitch, neck, jaw, level, hop, head }`, car-local, `level` 1 with the
 * head held flat and 0 with it along the neck, `head` how big its head is.
 */
export const SQUAWK_REACH = 10;   // units from the taxi's middle to the middle of whatever it squawks at
export const SQUAWK_REACH_UP = 24; // ...and over the ground to a helicopter, which holds off behind
const SQUAWK_CONE = 0.65;         // rad either side of where it is facing that the noise catches
const HONK_REACH = 12;
const HONK_TIME = 0.62;
const HONK_REST = 1.6;            // s between honks
const WIND = 0.2;                 // s drawn back, swelling
const SQUAWK = 0.8;               // s of noise
const BACK = 0.35;                // s home
const SQUAWK_REST = 0.7;          // s before the next
const SWELL = 2.9;                // times the size its head and bill are while it does it
const STRETCH = 1.75;             // the neck, before `GOOSE.size`: three times its length standing easy
const SHOVE = 4;                  // u/s, away from the taxi
const SPIN = 2.2;                 // rad/s
const STUN = 2.6;                 // s
const RATTLE = 0.9;               // s a stunned car shakes on its springs
const EASY = 1.25;                // rad the neck stands up from level when nothing is going on
const HOP = 0.45;                 // s in the air off an ejector seat
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

/**
 * @param taxi      the taxi's car object
 * @param fitted    () => whether it is on
 * @param riders    () => `[{ x, z }]` on the kerb
 * @param chasers   () => cars after the taxi
 * @param flyers    () => `[{ x, y, z, stunned, stun(seconds) }]` after the taxi overhead
 * @param pose      where to draw it
 * @param back      where it stands along the car, car-local
 */
export function createGoose({ taxi, fitted = () => false, riders = () => [], chasers = () => [], flyers = () => [], pose = () => {}, back = 0 }) {
  let clock = 0;
  let act = null;                 // { kind: 'honk' | 'squawk', t, target, done }
  let honkRest = 0;
  let squawkRest = 0;
  let yaw = 0;
  let hop = Infinity;
  let rattles = [];
  const listeners = { honk: [], squawk: [], stun: [] };

  const stand = () => ({ x: taxi.x + Math.cos(taxi.yaw) * back * TAXI_SCALE, z: taxi.z - Math.sin(taxi.yaw) * back * TAXI_SCALE });
  const bearing = (to) => { const p = stand(); return wrap(Math.atan2(-(to.z - p.z), to.x - p.x) - taxi.yaw); };
  const nearest = (list, reach) => {
    let best = null;
    let d = reach;
    for (const c of list) {
      const far = Math.hypot(c.x - taxi.x, c.z - taxi.z);
      if (far < d) { d = far; best = c; }
    }
    return best;
  };

  const free = (c) => !c.crashed && !c.staged && !(c.stun > 0);
  /** Everything it can hear itself catch, not only what it is looking at. */
  function squawk(target) {
    const facing = Math.atan2(-(target.z - taxi.z), target.x - taxi.x);
    const caught = (c, reach) => Math.hypot(c.x - taxi.x, c.z - taxi.z) < reach
      && Math.abs(wrap(Math.atan2(-(c.z - taxi.z), c.x - taxi.x) - facing)) < SQUAWK_CONE;
    for (const car of chasers()) {
      if (!free(car) || !caught(car, SQUAWK_REACH + 1.5)) continue;
      const dx = car.x - taxi.x;
      const dz = car.z - taxi.z;
      const d = Math.hypot(dx, dz) || 1;
      const side = Math.sign(Math.cos(car.yaw) * dz + Math.sin(car.yaw) * dx) || 1;
      knockCar(car, dx / d * SHOVE, dz / d * SHOVE, side * SPIN, STUN);
      rattles.push({ car, t: 0 });
      for (const cb of listeners.stun) cb(car);
    }
    for (const f of flyers()) {
      if (f.stunned || !caught(f, SQUAWK_REACH_UP + 2)) continue;
      f.stun(STUN + 0.6);
      for (const cb of listeners.stun) cb(f);
    }
  }
  /** `joltRoll` is the pose's own way in for a car shaken from outside (game/flatbed.js uses it). */
  function shake(dt) {
    rattles = rattles.filter((r) => {
      r.t += dt;
      const left = 1 - r.t / RATTLE;
      r.car.joltRoll = left > 0 ? 0.2 * left * Math.sin(r.t * 46) : 0;
      return left > 0;
    });
  }

  function update(dt) {
    clock += dt;
    hop += dt;
    honkRest -= dt;
    squawkRest -= dt;
    shake(dt);
    if (!fitted()) { act = null; return; }
    const awake = !taxi.crashed && !taxi.staged;
    if (!awake) act = null;
    if (awake && act?.kind !== 'squawk' && squawkRest <= 0) {
      const target = nearest(chasers().filter(free), SQUAWK_REACH)
        ?? nearest(flyers().filter((f) => !f.stunned), SQUAWK_REACH_UP);
      if (target) { act = { kind: 'squawk', t: 0, target, done: false }; for (const cb of listeners.squawk) cb(target); }
    }
    if (awake && !act && honkRest <= 0) {
      const target = nearest(riders(), HONK_REACH);
      if (target) { act = { kind: 'honk', t: 0, target }; for (const cb of listeners.honk) cb(target); }
    }

    // Standing easy: looking about, and the neck nodding along with the drive.
    let toYaw = Math.sin(clock * 0.7) * 0.7 + Math.sin(clock * 1.9) * 0.25;
    let pitch = EASY + 0.08 * Math.sin(clock * 5);
    let neck = GOOSE.rest + 0.03 * Math.sin(clock * 5 + 1);
    let jaw = 0;
    let level = 1;
    let head = 1;
    let rate = 6;
    if (act) {
      act.t += dt;
      toYaw = bearing(act.target);
      if (act.kind === 'honk') {
        // Three jabs, bill open on each.
        const jab = Math.abs(Math.sin((act.t / HONK_TIME) * Math.PI * 3));
        pitch = EASY - 0.45 - 0.2 * jab;
        neck = GOOSE.rest * (1.1 + 0.35 * jab);
        jaw = 0.75 * jab;
        rate = 16;
        if (act.t >= HONK_TIME) { act = null; honkRest = HONK_REST; }
      } else {
        const p = stand();
        const { t } = act;
        const far = Math.hypot(act.target.x - p.x, act.target.z - p.z);
        // Straight at them: flat for a car, up for the helicopter.
        const at = act.target.y === undefined ? 0.02 : Math.atan2(act.target.y - 4, far);
        // Drawn back first, then out in a few frames, held shaking, and home.
        const wind = Math.min(1, t / WIND);
        const out = t < WIND ? -0.35 * Math.sin(wind * Math.PI / 2)
          : t < WIND + SQUAWK ? 1 - 1.35 * Math.exp(-(t - WIND) * 30)
            : Math.max(0, 1 - (t - WIND - SQUAWK) / BACK);
        const loud = t >= WIND && t < WIND + SQUAWK;
        const shiver = loud ? Math.sin(t * 74) : 0;
        pitch = EASY + (at - EASY) * Math.max(0, out) + (out < 0 ? 0.3 * -out : 0) + 0.03 * shiver;
        neck = GOOSE.rest + (STRETCH - GOOSE.rest) * out + 0.05 * shiver;
        jaw = loud ? 1.05 + 0.18 * shiver : 0.1;
        level = 1 - Math.max(0, out);
        const swell = t < WIND ? 0.45 * wind : t < WIND + SQUAWK ? 1 + 0.06 * shiver : Math.max(0, 1 - (t - WIND - SQUAWK) / BACK);
        head = 1 + (SWELL - 1) * swell;
        rate = 40;
        if (!act.done && t >= WIND + 0.05) { act.done = true; squawk(act.target); }
        if (t >= WIND + SQUAWK + BACK) { act = null; squawkRest = SQUAWK_REST; }
      }
    }
    yaw = wrap(yaw + wrap(toYaw - yaw) * (1 - Math.exp(-rate * dt)));
    const h = hop < HOP ? 4 * (hop / HOP) * (1 - hop / HOP) : 0;
    pose({ yaw, pitch, neck, jaw, level, head, hop: h * 0.9 });
  }

  return {
    update,
    doing: () => act?.kind ?? null,
    /** In full voice, for the notes (game/squawk.js). */
    loud: () => act?.kind === 'squawk' && act.t >= WIND + 0.05 && act.t < WIND + SQUAWK,
    /** Up off the roof for a moment: somebody is coming out through it (game/ejector.js). */
    hop() { hop = 0; },
    listen: (what, cb) => { listeners[what].push(cb); },
    reset() { act = null; honkRest = squawkRest = 0; for (const r of rattles) r.car.joltRoll = 0; rattles = []; },
  };
}
