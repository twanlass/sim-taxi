import { GOOSE } from '../geometry/rooftoys.js';
import { TAXI_SCALE } from '../geometry/taxi.js';
import { knockCar } from '../sim/traffic.js';

/**
 * The roof goose (shop part `goose`). Tyler, 2026-12-24, on it biting cops: "love this! the cop biting is
 * great too; almost acts like a charm / defense", and that it goes for "anything chasing you".
 *
 * It honks at riders on the kerb as the taxi goes by, which does nothing, and it bites whatever is
 * chasing the taxi and gets close: the neck shoots out, and the car it lands on is thrown off the taxi's
 * tail and sits there for a couple of seconds. Whatever is after you is whatever `chasers` hands it, so
 * anything new that chases the taxi only has to be on that list.
 *
 * Headless over a `pose` callback: `{ yaw, pitch, neck, jaw, level, hop }`, car-local, `level` 1 with the
 * head held flat and 0 with it along the neck.
 */
export const BITE_REACH = 7;      // units from the taxi's middle to the middle of whatever it bites
const HONK_REACH = 12;
const HONK_TIME = 0.62;
const HONK_REST = 1.6;            // s between honks
const LUNGE = 0.09;               // s out
const CLAMP = 0.12;               // s with its bill in them
const BACK = 0.34;                // s home
const BITE_REST = 0.7;            // s before the next
const SHOVE = 9;                  // u/s, away from the taxi
const SPIN = 3;                   // rad/s
const STUN = 2.4;                 // s
const EASY = 1.25;                // rad the neck stands up from level when nothing is going on
const HOP = 0.45;                 // s in the air off an ejector seat
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

/**
 * @param taxi      the taxi's car object
 * @param fitted    () => whether it is on
 * @param riders    () => `[{ x, z }]` on the kerb
 * @param chasers   () => cars after the taxi
 * @param pose      where to draw it
 * @param back      where it stands along the car, car-local
 */
export function createGoose({ taxi, fitted = () => false, riders = () => [], chasers = () => [], pose = () => {}, back = 0 }) {
  let clock = 0;
  let act = null;                 // { kind: 'honk' | 'bite', t, target, done }
  let honkRest = 0;
  let biteRest = 0;
  let yaw = 0;
  let hop = Infinity;
  const listeners = { honk: [], bite: [] };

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

  function bite(car) {
    const dx = car.x - taxi.x;
    const dz = car.z - taxi.z;
    const d = Math.hypot(dx, dz) || 1;
    const side = Math.sign(Math.cos(car.yaw) * dz + Math.sin(car.yaw) * dx) || 1;
    knockCar(car, dx / d * SHOVE, dz / d * SHOVE, side * SPIN, STUN);
    for (const cb of listeners.bite) cb(car);
  }

  function update(dt) {
    clock += dt;
    hop += dt;
    honkRest -= dt;
    biteRest -= dt;
    if (!fitted()) { act = null; return; }
    const awake = !taxi.crashed && !taxi.staged;
    if (!awake) act = null;
    if (awake && act?.kind !== 'bite' && biteRest <= 0) {
      const target = nearest(chasers().filter((c) => !c.crashed && !c.staged && !(c.stun > 0)), BITE_REACH);
      if (target) act = { kind: 'bite', t: 0, target, done: false };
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
        const far = Math.hypot(act.target.x - p.x, act.target.z - p.z) / (TAXI_SCALE * GOOSE.size);
        const out = act.t < LUNGE ? act.t / LUNGE : act.t < LUNGE + CLAMP ? 1 : Math.max(0, 1 - (act.t - LUNGE - CLAMP) / BACK);
        // From the roof down to a car's roofline, one car height below it.
        const reach = Math.max(GOOSE.rest, far - 1.1);
        pitch = EASY + (Math.atan2(-1.3, reach) - EASY) * Math.min(1, out * 2);
        neck = GOOSE.rest + (reach - GOOSE.rest) * out;
        jaw = act.t < LUNGE ? 0.9 : 0.08;
        level = 1 - Math.min(1, out * 2);
        rate = 60;
        if (!act.done && act.t >= LUNGE) { act.done = true; bite(act.target); }
        if (act.t >= LUNGE + CLAMP + BACK) { act = null; biteRest = BITE_REST; }
      }
    }
    yaw = wrap(yaw + wrap(toYaw - yaw) * (1 - Math.exp(-rate * dt)));
    const h = hop < HOP ? 4 * (hop / HOP) * (1 - hop / HOP) : 0;
    pose({ yaw, pitch, neck, jaw, level, hop: h * 0.9 });
  }

  return {
    update,
    doing: () => act?.kind ?? null,
    /** Up off the roof for a moment: somebody is coming out through it (game/ejector.js). */
    hop() { hop = 0; },
    listen: (what, cb) => { listeners[what].push(cb); },
    reset() { act = null; honkRest = biteRest = 0; },
  };
}
