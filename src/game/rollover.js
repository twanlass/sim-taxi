import { CAR_LEN, CAR_W } from '../sim/traffic.js';
import { MONSTER } from '../geometry/streettaxi.js';
import { TAXI_SCALE } from '../geometry/taxi.js';

/**
 * The monster wheels driving over cars (shop part `monster`; Tyler, 2026-12-27: "Roll over cars").
 *
 * sim/collisions.js decides which contact is one (`rolls`) and takes the car out of the traffic. This is
 * what happens next: the car goes flat under the wheels, the taxi climbs over it a wheel at a time and
 * comes down off the far side, and the flat car lies there for a moment, then goes and is dealt back into
 * the traffic somewhere else. Without that last part a good shift would empty the streets.
 *
 * The climb is drawn only, as every other lift on the taxi is (`kerbLift`, `airY`): steering, speed and
 * collisions carry on as if the road were flat. Pure of the DOM and the renderer, for tools/probe.mjs.
 */

// How tall a car stands to a wheel, before and after: its hood, and what is left of it.
const TALL = 1.25;
const FLAT = 0.4;
const SETTLE = 0.42;           // s for it to give way: the back wheels, 0.16 s behind the front, still find some of it
export const FLAT_FOR = 2.4;   // s it lies there
const BACK_AFTER = 3;          // s after that before it is somewhere else in the traffic
// The drawn taxi's four contact points, off its middle.
const ALONG = MONSTER.axle * TAXI_SCALE;
const ACROSS = MONSTER.z * TAXI_SCALE;
const CLIMB = 11;              // u/s, the fastest a wheel is lifted
const POP = 4.5;               // u/s, the most a wheel keeps of that as it leaves the top
const GRAVITY = 30;            // u/s², the thrown cars' (game/tumble.js)
const SLACK = 0.02;
const REACH = 0.15;            // s from the bumper meeting it to a wheel on it

const smooth = (u) => { const k = Math.max(0, Math.min(1, u)); return k * k * (3 - 2 * k); };

/** How tall the car still stands `t` seconds after the wheels reached it, 1 to FLAT / TALL, with a shudder. */
export function squashAt(t) {
  const down = 1 - (1 - FLAT / TALL) * smooth(t / SETTLE);
  // The back wheels go over it as well, and it jumps under them.
  return down * (1 + 0.16 * Math.exp(-t * 7) * Math.sin(t * 34));
}

/** The height of a car flattened at `f` under the point (x, z). */
export function heightOver(f, x, z) {
  const dx = x - f.x;
  const dz = z - f.z;
  const u = Math.abs(dx * Math.cos(f.yaw) - dz * Math.sin(f.yaw));
  const w = Math.abs(dx * Math.sin(f.yaw) + dz * Math.cos(f.yaw));
  // A big wheel starts up a step before its axle is over it.
  const along = 1 - smooth((u - (CAR_LEN / 2 - 0.3)) / 0.95);
  const across = 1 - smooth((w - (CAR_W / 2 - 0.15)) / 0.75);
  return TALL * squashAt(f.t) * along * across;
}

/**
 * @param taxi     its `over` is written here, `{ lift, roll, pitch }`, and read by sim/traffic.js
 * @param onGone   (car, shell) => void, the moment a flat car is done lying there
 * @param onLand   (speed) => void, the taxi back on the road with all four
 * @param revive   (car) => boolean, back into the traffic; asked again until it says yes
 */
export function createRollover({ taxi, onGone = () => {}, onLand = () => {}, revive = () => true }) {
  let flats = [];
  let owed = [];
  const wheels = [0, 1, 2, 3].map(() => ({ y: 0, v: 0 }));
  let up = false;
  let fell = 0;
  // Nothing under the back wheels to push against: no faster until it is down again (`ROLL_MIN`, sim/collisions.js).
  let cap = Infinity;
  let reach = 0;
  taxi.over = { lift: 0, roll: 0, pitch: 0 };

  function update(dt) {
    for (const f of flats) {
      f.t += dt;
      if (f.shell) {
        const k = squashAt(f.t);
        f.shell.scale.set(1 + (1 - k) * 0.16, k, 1 + (1 - k) * 0.34);
      }
    }
    const done = flats.filter((f) => f.t >= FLAT_FOR);
    if (done.length) {
      flats = flats.filter((f) => f.t < FLAT_FOR);
      for (const f of done) { onGone(f.car, f.shell); owed.push({ car: f.car, t: BACK_AFTER }); }
    }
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
      for (const f of flats) ground = Math.max(ground, heightOver(f, x, z));
      // Lifted by what is under it, and thrown a little by the climb; otherwise falling.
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
      flats.push({ car, shell, x: car.x, z: car.z, yaw: car.yaw, t: 0 });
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
