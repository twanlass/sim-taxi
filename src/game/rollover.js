import { CAR_LEN, CAR_W } from '../sim/traffic.js';
import { MONSTER } from '../geometry/streettaxi.js';

/**
 * The monster wheels driving over cars (shop part `monster`; Tyler, 2026-12-27: "Roll over cars").
 *
 * sim/collisions.js decides which contact is one (`rolls`) and takes the car out of the traffic. This is
 * what happens next: the car goes flat under the wheels, the taxi climbs over it a wheel at a time and
 * comes down off the far side, and the flat car lies there for a moment, rattles, springs back into shape and
 * drives on (Tyler, 2026-12-27: "rattles then re-inflates"; "over inflate in place where squished"). Every car does,
 * robo-taxis, cops and the rest included. Only one whose owner took it off the road meanwhile goes in a puff.
 *
 * The climb is drawn only, as every other lift on the taxi is (`kerbLift`, `airY`): steering, speed and
 * collisions carry on as if the road were flat. Pure of the DOM and the renderer, for tools/probe.mjs.
 */

// How tall a car stands to a wheel, before and after: its hood, and what is left of it.
const TALL = 1.25;
const FLAT = 0.4;
const SETTLE = 0.42;           // s for it to give way: the back wheels, 0.16 s behind the front, still find some of it
export const FLAT_FOR = 2.2;   // s it lies there
const RATTLE = 0.75;           // s it shakes, harder and harder
const SPRING = 0.85;           // s it springs back up in, past its own height and down to it
const GIVE_UP = 2;             // s it waits for room before it gets up regardless: overlapping for a moment beats vanishing
const BACK_AFTER = 3;          // s after that before it is somewhere else in the traffic
const NEAR = 5;                // a taxi this close is still on it: no getting up yet
const SHAKE = 0.09;            // units and radians, at the end of the rattle
const HOP = 0.55;              // units it jumps off the road as it pops
// The taxi's four contact points, off its middle. At the 1.18 it was drawn at when the climb was tuned,
// not today's `TAXI_SCALE`: at 1.09 the wheels' kicks fall together and the pop goes 2.8 up, not under 2.
const ALONG = MONSTER.axle * 1.18;
const ACROSS = MONSTER.z * 1.18;
const CLIMB = 17;              // u/s, the fastest a wheel is lifted
const POP = 14;                 // u/s, the most a wheel keeps of that as it leaves the top. 4.5 cleared the car and no more
const KICK = 13;                // u/s, and the one kick each wheel gets off each car, or a slow one only trundles over
const GRAVITY = 34;            // u/s², the thrown cars' (game/tumble.js)
const SLACK = 0.02;
const REACH = 0.15;            // s from the bumper meeting it to a wheel on it

const smooth = (u) => { const k = Math.max(0, Math.min(1, u)); return k * k * (3 - 2 * k); };

const LOW = FLAT / TALL;

/** How tall the car still stands `t` seconds after the wheels reached it, `from` to LOW, with a shudder. */
export function squashAt(t, from = 1) {
  const down = from - (from - LOW) * smooth(t / SETTLE);
  // The back wheels go over it as well, and it jumps under them.
  return down * (1 + 0.16 * Math.exp(-t * 7) * Math.sin(t * 34));
}

/**
 * The getting up, `t` seconds into it: how tall it stands, how hard it is shaking, and how far off the road it has
 * jumped. A rattle that lifts it a little on every beat, then a spring let go.
 */
export function riseAt(t) {
  if (t < RATTLE) {
    const r = t / RATTLE;
    return { tall: LOW * (1 + 0.45 * r * Math.abs(Math.sin(t * 30))), shake: SHAKE * (0.3 + 0.7 * r), hop: 0 };
  }
  const p = t - RATTLE;
  if (p >= SPRING) return { tall: 1, shake: 0, hop: 0 };
  // The last of the wobble is taken off by the end, where the traffic's own car takes over from this one.
  const rest = 1 - smooth((p - 0.55) / (SPRING - 0.55));
  return { tall: 1 - (1 - LOW) * Math.exp(-3.4 * p) * Math.cos(15 * p) * rest, shake: 0, hop: HOP * Math.max(0, Math.sin(Math.min(1, p / 0.42) * Math.PI)) };
}

const standing = (f) => (f.up === null ? squashAt(f.t, f.from) : riseAt(f.up).tall);

/** The height of a car flattened at `f` under the point (x, z). */
export function heightOver(f, x, z) {
  const dx = x - f.x;
  const dz = z - f.z;
  const u = Math.abs(dx * Math.cos(f.yaw) - dz * Math.sin(f.yaw));
  const w = Math.abs(dx * Math.sin(f.yaw) + dz * Math.cos(f.yaw));
  // A big wheel starts up a step before its axle is over it.
  const along = 1 - smooth((u - (CAR_LEN / 2 - 0.3)) / 0.95);
  const across = 1 - smooth((w - (CAR_W / 2 - 0.15)) / 0.75);
  return TALL * standing(f) * along * across;
}

/**
 * @param taxi     its `over` is written here, `{ lift, roll, pitch }`, and read by sim/traffic.js
 * @param room     (car) => true if it can drive on from where it lies, false for not yet, null for one off the road
 * @param onPop    (car, shell) => void, the moment it springs up
 * @param onUp     (car, shell) => void, whole again: back to the traffic, on the spot
 * @param onGone   (car, shell) => void, one taken off the road while it lay there is going
 * @param onLand   (speed) => void, the taxi back on the road with all four
 * @param revive   (car) => boolean, back into the traffic; asked again until it says yes
 */
export function createRollover({ taxi, room = () => true, onPop = () => {}, onUp = () => {}, onGone = () => {}, onLand = () => {}, revive = () => true }) {
  let flats = [];
  let owed = [];
  const wheels = [0, 1, 2, 3].map(() => ({ y: 0, v: 0 }));
  let up = false;
  let fell = 0;
  // Nothing under the back wheels to push against: no faster until it is down again (`ROLL_MIN`, sim/collisions.js).
  let cap = Infinity;
  let reach = 0;
  taxi.over = { lift: 0, roll: 0, pitch: 0 };

  /** The shell as it stands: squashed, shaking, or in the air. */
  function pose(f) {
    if (!f.shell) return;
    const k = standing(f);
    // Squashed it spreads, and blown up past its own size it swells every way at once, like a balloon.
    const wide = k < 1 ? (1 - k) * 0.34 : (k - 1) * 0.6;
    const long = k < 1 ? (1 - k) * 0.16 : (k - 1) * 0.35;
    const s = (f.scale ??= f.shell.scale.clone());
    f.shell.scale.set(s.x * (1 + long), s.y * k, s.z * (1 + wide));
    const { shake, hop } = f.up === null ? { shake: 0, hop: 0 } : riseAt(f.up);
    const b = (f.at ??= { x: f.shell.position.x, y: f.shell.position.y, z: f.shell.position.z });
    f.shell.position.set(b.x + shake * Math.sin(f.t * 71), b.y + hop, b.z + shake * Math.sin(f.t * 83 + 1));
    f.shell.rotation.set(shake * Math.sin(f.t * 62), f.yaw + shake * 0.7 * Math.sin(f.t * 53), 0, 'YXZ');
  }

  function update(dt) {
    let left = false;
    for (const f of flats) {
      f.t += dt;
      const under = Math.hypot(taxi.x - f.x, taxi.z - f.z) < NEAR;
      if (f.up !== null) {
        const was = f.up;
        f.up += dt;
        // Driven over again on its way up: flat again, from however tall it had got.
        if (under) { f.from = riseAt(was).tall; f.up = null; f.t = 0; f.kicked = []; }
        else if (was < RATTLE && f.up >= RATTLE) onPop(f.car, f.shell);
      } else if (f.t >= FLAT_FOR) {
        const can = room(f.car);
        if ((can || (can === false && f.t >= FLAT_FOR + GIVE_UP)) && !under) f.up = 0;
        else if (can === null) { f.done = left = true; onGone(f.car, f.shell); owed.push({ car: f.car, t: BACK_AFTER }); continue; }
      }
      pose(f);
      // Something may have pulled up over it in the meantime: it stands there until that has gone.
      const whole = f.up !== null && f.up >= RATTLE + SPRING;
      if (whole && (room(f.car) || f.up >= RATTLE + SPRING + GIVE_UP)) { f.done = left = true; onUp(f.car, f.shell); }
    }
    if (left) flats = flats.filter((f) => !f.done);
    owed = owed.filter((o) => (o.t -= dt) > 0 || !revive(o.car));

    reach -= dt;
    if (up || reach > 0) taxi.v = Math.min(taxi.v, cap); else cap = Infinity;
    if (!flats.length && !up) return;
    const c = Math.cos(taxi.yaw);
    const s = -Math.sin(taxi.yaw);
    let high = 0;
    wheels.forEach((w, k) => {
      const along = k < 2 ? ALONG : -ALONG;
      const across = k % 2 ? ACROSS : -ACROSS;
      const x = taxi.x + c * along - s * across;
      const z = taxi.z + s * along + c * across;
      let ground = 0;
      for (const f of flats) {
        const h = heightOver(f, x, z);
        ground = Math.max(ground, h);
        if (h > 0.25 && !f.kicked[k]) { f.kicked[k] = true; w.v = KICK; }
      }
      // Thrown up as it meets the car, lifted by what is under it, and otherwise falling.
      w.v -= GRAVITY * dt;
      const next = w.y + w.v * dt;
      if (next <= ground) {
        const y = Math.min(ground, w.y + CLIMB * dt);
        w.v = Math.max(0, Math.min(POP, (y - w.y) / Math.max(dt, 1e-4)));
        if (w.y > SLACK && ground < SLACK) fell = Math.max(fell, w.y / Math.max(dt, 1e-4));
        w.y = y;
      } else w.y = next;
      if (w.y < SLACK && ground < SLACK) { w.y = 0; w.v = 0; }
      high = Math.max(high, w.y);
    });
    const [fl, fr, rl, rr] = wheels.map((w) => w.y);
    taxi.over.lift = (fl + fr + rl + rr) / 4;
    taxi.over.roll = Math.atan2((fl + rl) - (fr + rr), 4 * ACROSS);
    taxi.over.pitch = Math.atan2((fl + fr) - (rl + rr), 4 * ALONG);
    if (high > 0.3) up = true;
    else if (up && high === 0) { up = false; onLand(fell); fell = 0; }
  }

  return {
    update,
    /** A car has just gone under. `shell` is what is left of it to draw (sim/traffic.js `wreckShell`). */
    flatten(car, shell = null) {
      flats.push({ car, shell, x: car.x, z: car.z, yaw: car.yaw, t: 0, from: 1, up: null, kicked: [] });
      cap = taxi.v;
      reach = REACH;
    },
    /** Whether the taxi has a wheel up on something. */
    climbing: () => up,
    flats: () => flats,
    /** Play again: whoever clears the wrecks away has the shells, and `reviveWrecks` the cars. */
    reset() {
      flats = [];
      owed = [];
      up = false;
      fell = 0;
      cap = Infinity;
      reach = 0;
      for (const w of wheels) w.y = w.v = 0;
      Object.assign(taxi.over, { lift: 0, roll: 0, pitch: 0 });
    },
  };
}
