import { airborneHeight } from '../sim/traffic.js';
import { TASSEL_IN, TASSEL_REST } from '../geometry/fez.js';
import { createCarForces, createSpring } from './partsprings.js';

/**
 * The fez (shop part `fez`): how its tassel swings this frame, for `setFez` (geometry/taxi.js). It streams out behind at
 * speed, slides round the edge of the hat to the outside of a turn and forward under the brakes, and flies up off
 * jumps. It does nothing else. Render only, like the mohawk's hair.
 */
const smooth = (x, a, b) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/**
 * @param taxi   the taxi's car object
 * @param group  the drawn taxi, for the kerbs and landings
 * @param fitted () => whether it is on
 * @param pose   ({ yaw, lift, trail }) => the drawn tassel
 */
export function createFez({ taxi, group = null, fitted = () => false, pose = () => {} }) {
  const forces = createCarForces(taxi, group);
  const yaw = createSpring({ k: 70, c: 6 });
  const lift = createSpring({ k: 90, c: 6.5, min: 0, max: 2 });
  const shown = { yaw: 0, lift: TASSEL_IN, trail: 0 };
  let clock = 0;

  function update(dt) {
    if (!fitted() || !(dt > 0)) return;
    clock += dt;
    const { along, side, jolt } = forces.update(dt);
    const wind = taxi.crashed ? 0 : smooth(Math.abs(taxi.v), 2, 22);
    const air = airborneHeight(taxi) > 0.25 ? 1 : 0;
    // What pulls it, flat: its own way of hanging, the wind, and the car being driven out from under it.
    const x = 0.3 * Math.cos(TASSEL_REST) - wind - along * 0.035;
    const z = 0.3 * Math.sin(TASSEL_REST) * (1 - wind) + side * 0.05;
    // The short way round from where it is.
    const to = yaw.x + wrap(Math.atan2(z, x) - TASSEL_REST - yaw.x);
    yaw.step(to + 0.16 * wind * Math.sin(clock * 11), dt);
    lift.v += Math.abs(jolt) * 0.9;
    lift.step(0.48 * wind + 0.012 * Math.hypot(along, side) + 0.8 * air + 0.13 * wind * Math.sin(clock * 19), dt);
    shown.yaw = yaw.x;
    shown.lift = TASSEL_IN + lift.x;
    shown.trail = clamp(-yaw.v * 0.05, -0.3, 0.3);
    pose(shown);
  }

  return {
    update,
    shown: () => shown,
    reset() { forces.reset(); yaw.reset(); lift.reset(); },
  };
}
