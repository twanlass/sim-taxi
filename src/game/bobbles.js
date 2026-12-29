import { airborneHeight } from '../sim/traffic.js';
import { createBobbleSwing } from '../geometry/bobbles.js';
import { createCarForces } from './partsprings.js';

/**
 * The sombrero (shop part `sombrero`): how the balls round its rim swing this frame, for `setBobbles`
 * (geometry/taxi.js). Back at speed and fluttering, forward under the brakes, to the outside of a turn, and up off a
 * landing. Render only, like the fez's tassel. The garage swings them off its lift instead (game/garageroom.js).
 */
const smooth = (x, a, b) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

/**
 * @param taxi   the taxi's car object
 * @param group  the drawn taxi, for the kerbs and landings
 * @param fitted () => whether it is on
 * @param way    () => -1 when the hat faces the back of the car, on the ejector seat
 * @param pose   (lean) => the drawn balls
 */
export function createBobbles({ taxi, group = null, fitted = () => false, way = () => 1, pose = () => {} }) {
  const forces = createCarForces(taxi, group);
  const swing = createBobbleSwing();
  let yaw = taxi.yaw;
  let spin = 0;
  let clock = 0;

  function update(dt) {
    if (!fitted() || !(dt > 0)) { yaw = taxi.yaw; return; }
    clock += dt;
    const { along, side, jolt } = forces.update(dt);
    const was = spin;
    spin += (Math.max(-9, Math.min(9, wrap(taxi.yaw - yaw) / dt)) - spin) * (1 - Math.exp(-dt * 12));
    yaw = taxi.yaw;
    const wind = taxi.crashed ? 0 : smooth(Math.abs(taxi.v), 2, 24);
    const air = airborneHeight(taxi) > 0.25 ? 1 : 0;
    const facing = way();
    pose(swing.step(dt, {
      x: facing * (-0.62 * wind - along * 0.02 + 0.1 * wind * Math.sin(clock * 17)),
      z: facing * (side * 0.024 + 0.08 * wind * Math.sin(clock * 13)),
      spin: spin + 4.5 * air, twist: (spin - was) / dt, kick: Math.abs(jolt) * 0.9,
    }));
  }

  return { update, lean: swing.lean, reset() { forces.reset(); swing.reset(); yaw = taxi.yaw; spin = 0; } };
}
