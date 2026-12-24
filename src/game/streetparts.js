import { CAR_LEN, CAR_W, TRUCK_LEN, knockCar, shoveCar, airborneHeight } from '../sim/traffic.js';
import { GLOVE } from '../geometry/boxingglove.js';
import { TAXI_SCALE } from '../geometry/taxi.js';

/**
 * The shop's parts on the street: what each one *does* once it is on the taxi, apart from the shop
 * that sells it (src/game/upgrades.js and src/garage/) and the meshes that draw it (geometry/taxi.js
 * `setParts`). Tyler, 2026-12-24: one-off parts that "really change the build", not upgrade levels,
 * so every part here is owned or not, and a level over 0 means owned.
 *
 * The ids are the shop's (agreed with the garage thread, 2026-12-24): `bar` ram bar, `engine` hot rod,
 * `tyres` chrome wheels, `cham` chameleon paint, and the new `glove`, `magnet`, `eject`, `goose`,
 * `disco`, `sombrero`. The ram bar, hot rod and wheels are numbers on the drive and live in `gearFor`
 * (game/upgrades.js); the rest are behaviours, and live here.
 *
 * Pure of the DOM and the renderer, over the sim's own car objects, so tools/probe.mjs can run them.
 */

export const PART_IDS = Object.freeze(['bar', 'engine', 'tyres', 'cham', 'glove', 'magnet', 'eject', 'goose', 'disco', 'sombrero']);

/**
 * `?parts=glove,magnet` (or `all`) puts parts on the taxi without going to the shop, for testing.
 * Answers `{ id: 1 }` for each one named, or null when the param is absent. Unknown names are
 * dropped rather than refused: a typo should leave the rest working.
 */
export function partsFromUrl(search) {
  const raw = new URLSearchParams(search).get('parts');
  if (raw === null) return null;
  const names = raw === 'all' ? PART_IDS : raw.split(',').map((s) => s.trim()).filter((s) => PART_IDS.includes(s));
  return Object.fromEntries(names.map((id) => [id, 1]));
}

// --- The boxing glove -----------------------------------------------------------------------------
//
// Tyler, 2026-12-24: "something that lets you actually ram cars out of the way (like a big red
// boxing glove on a spring that attached to your front bumper!!!)". So a car about to be hit nose
// first is punched clear of the taxi's line instead, and the taxi pays nothing and keeps its speed.
// Front only: a cop ramming the boot, a car turning into the flank, a T-bone the taxi drives into
// side on are all still hits. What it buys is the tailgate and the car stopped in the lane, which is
// most of what a clumsy Loco run hits.
//
// Fired off the gap that will be left *when the glove lands*, not the gap now, so it reaches out
// further the faster the two are closing.
//
// The throw is a set distance, not a kick. The first build used the bump's knock (`knockCar`), whose
// cap and drag are tuned for a car that stays roughly where it was hit: it carried a car 2.1 units
// against an envelope of 2.31, so at Loco the taxi clipped what it had just punched and `lean` in
// sim/collisions.js took it from 24 u/s to 2.4. Now the car is carried to PUNCH_TO off the taxi's line
// over about a quarter second and held there until the taxi is past. Meanwhile it is `gloved`:
// collisions.js still keeps the bodies apart, but neither charges the taxi nor slows it.

/** How far ahead of the nose the glove reaches at full stretch, in world units. */
export const GLOVE_REACH = (GLOVE.mountX + GLOVE.reach + GLOVE.depth) * TAXI_SCALE - CAR_LEN / 2;
const GLOVE_OUT = 0.07;      // s from rest to full stretch
const GLOVE_HOLD = 0.06;     // s held out
const GLOVE_BACK = 0.55;     // s of the spring ringing back
const GLOVE_REARM = 0.3;     // s from one punch to the next can fire
const GLOVE_MIN_V = 2.5;     // u/s the taxi has to be going: a parked taxi does not punch the kerb
const GLOVE_LEAD = 0.12;     // s ahead the gap is judged at, on top of GLOVE_OUT
const GLOVE_SIDE = CAR_W * 1.15; // how far off the taxi's line a car still counts as in front of it
const PUNCH_TO = 3.3;        // units off the taxi's line a punched car ends: the 2.31 envelope, and its spin
const PUNCH_TO_TRUCK = 3.7;  // a truck is longer, so its spun corner needs more
const PUNCH_TAU = 0.08;      // s, the throw's ease-out: 95% of the way there in 0.24
const PUNCH_AHEAD = 0.25;    // share of the closing speed that also sends it on down the road
const PUNCH_SPIN = 2.6;      // rad/s
const PUNCH_STUN = 1.2;      // s the punched car sits
const GLOVED_MAX = 1.5;      // s at most a car is held off the line, for a taxi that stops beside it
const TRUCK_SPIN = 0.4;      // a truck takes this share of the spin

/** The glove's stretch, 0..1, `t` seconds after it fired. Out fast, then rings on the spring. */
export function gloveStretch(t) {
  if (t < 0) return 0;
  if (t < GLOVE_OUT) return Math.sin((t / GLOVE_OUT) * Math.PI / 2);
  if (t < GLOVE_OUT + GLOVE_HOLD) return 1;
  const u = t - GLOVE_OUT - GLOVE_HOLD;
  if (u >= GLOVE_BACK) return 0;
  // A damped bounce that ends on the rest length: it overshoots back past rest, which squashes the
  // coil against the bumper, and settles. The envelope fades to nothing by GLOVE_BACK.
  const fade = 1 - u / GLOVE_BACK;
  return Math.max(-0.06, Math.cos(u * 9.5) * fade * fade);
}

/**
 * @param cars   the sim's car list (taxi included, skipped)
 * @param taxi   the taxi's car object
 * @param fitted () => whether the glove is on
 */
export function createGlove({ cars, taxi, fitted = () => false }) {
  // Cars on their way out of the taxi's line: `{ other, rx, rz, left, clock }`, `left` units to go.
  let flights = [];
  let since = Infinity;
  let posed = null;
  const listeners = [];
  const punchable = (other) => other !== taxi && !other.crashed && !other.staged && !other.gloved;

  function fly(dt) {
    flights = flights.filter((f) => {
      const { other } = f;
      f.clock += dt;
      const fx = Math.cos(taxi.yaw);
      const fz = -Math.sin(taxi.yaw);
      const passed = (other.x - taxi.x) * fx + (other.z - taxi.z) * fz < -CAR_LEN;
      if (other.crashed || passed || f.clock > GLOVED_MAX) { other.gloved = false; return false; }
      const step = f.left * (1 - Math.exp(-dt / PUNCH_TAU));
      f.left -= step;
      // Called even once it is there: a shove holds the knock's clock at zero, and it is that clock
      // that would start the car easing back into the lane.
      shoveCar(other, f.rx * step, f.rz * step);
      return true;
    });
  }

  function update(dt) {
    since += dt;
    fly(dt);
    if (!fitted() || taxi.crashed || taxi.staged) return null;
    if (since < GLOVE_REARM || taxi.v < GLOVE_MIN_V || airborneHeight(taxi) > 0.4) return null;
    const fx = Math.cos(taxi.yaw);
    const fz = -Math.sin(taxi.yaw);
    let best = null;
    let bestGap = Infinity;
    for (const other of cars) {
      if (!punchable(other)) continue;
      const dx = other.x - taxi.x;
      const dz = other.z - taxi.z;
      if (Math.abs(dx) > 14 || Math.abs(dz) > 14) continue;
      const ahead = dx * fx + dz * fz;
      const side = dx * -fz + dz * fx;
      if (ahead <= 0 || Math.abs(side) > GLOVE_SIDE) continue;
      // Nose to the near end of the other car, roughly: its length along the taxi's line.
      const otherHalf = (other.isTruck ? TRUCK_LEN : CAR_LEN) / 2;
      const along = Math.abs(Math.cos(other.yaw) * fx - Math.sin(other.yaw) * fz);
      const reach = CAR_LEN / 2 + otherHalf * along + (CAR_W / 2) * (1 - along);
      const gap = ahead - reach;
      // How fast the gap is closing: the taxi's speed less the other car's along the same line.
      const closing = taxi.v - other.v * (Math.cos(other.yaw) * fx - Math.sin(other.yaw) * fz);
      if (closing <= 0) continue;
      const landsAt = gap - closing * (GLOVE_OUT + GLOVE_LEAD);
      if (landsAt > GLOVE_REACH * 0.5 || gap < -0.6) continue;
      if (gap < bestGap) { bestGap = gap; best = { other, side, closing }; }
    }
    if (!best) return null;
    const { other, side, closing } = best;
    since = 0;
    // Crossing traffic is thrown on the way it was going, and a car off to one side goes further that
    // way. Anything square in front goes right, to the kerb: left is the oncoming lane.
    const across = other.v * (Math.cos(other.yaw) * -fz - Math.sin(other.yaw) * fx);
    const dir = Math.abs(across) > 2 ? Math.sign(across) : Math.abs(side) > 0.6 ? Math.sign(side) : 1;
    const rx = -fz * dir;
    const rz = fx * dir;
    const to = other.isTruck ? PUNCH_TO_TRUCK : PUNCH_TO;
    flights.push({ other, rx, rz, left: Math.max(0, to - side * dir), clock: 0 });
    knockCar(other, fx * closing * PUNCH_AHEAD, fz * closing * PUNCH_AHEAD,
      -dir * PUNCH_SPIN * (other.isTruck ? TRUCK_SPIN : 1), PUNCH_STUN);
    other.gloved = true;
    const punch = {
      other, closing,
      x: taxi.x + fx * (CAR_LEN / 2 + Math.max(0, bestGap)), z: taxi.z + fz * (CAR_LEN / 2 + Math.max(0, bestGap)),
      nx: rx, nz: rz,
    };
    for (const cb of listeners) cb(punch);
    return punch;
  }

  return {
    update,
    /** How far out the glove is right now, for the mesh (`setTaxiGlove` in sim/traffic.js). */
    stretch: () => posed ?? gloveStretch(since),
    /** Hold the glove at a stretch for a still, or `null` to let it go (the tools). */
    pose(stretch) { posed = stretch; },
    onPunch: (cb) => { listeners.push(cb); },
    reset() { since = Infinity; for (const f of flights) f.other.gloved = false; flights = []; },
  };
}
