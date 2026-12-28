import { airborneHeight } from '../sim/traffic.js';
import { dogIdle, PANT } from '../geometry/dogears.js';
import { createCarForces, createSpring } from './partsprings.js';

/**
 * The dog (shop part `dog`): how its ears and its tongue hang on the taxi this frame, for `setDog`
 * (geometry/taxi.js). The ears stream back with speed and lift off the ground when the car does; the tongue
 * blows up over the hood, whips from side to side in a drift, and hangs there panting when the car stops.
 * It does nothing else. Render only, like the glove's and the magnet's wobble.
 */
const TAU = Math.PI * 2;
const smooth = (x, a, b) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/**
 * @param taxi   the taxi's car object
 * @param group  the drawn taxi, for the kerbs and landings
 * @param fitted () => whether it is on
 * @param pose   (pose) => the drawn ears and tongue
 */
export function createDog({ taxi, group = null, fitted = () => false, pose = () => {} }) {
  const forces = createCarForces(taxi, group);
  // Left, then right. The two are never quite in step.
  const ears = [0, 1].map((n) => ({
    back: createSpring({ k: 95 + n * 14, c: 6.5, min: -0.75, max: 2.3 }),
    out: createSpring({ k: 80 + n * 12, c: 5.5, min: 0.06, max: 1.05 }),
    tip: createSpring({ k: 60, c: 5, min: -1, max: 1 }),
  }));
  const blown = createSpring({ k: 70, c: 8.5, min: 0, max: 1 });
  const swing = createSpring({ k: 62, c: 3.6, min: -1.25, max: 1.25 });
  const shown = dogIdle(0);
  const slobber = { calm: 1, back: 0, whip: 0, brake: 0 };
  let clock = 0;
  let loll = 1;               // the side it was last thrown to, where it stays
  let calm = 1;

  function update(dt) {
    if (!fitted() || !(dt > 0)) return;
    clock += dt;
    const { along, side, jolt } = forces.update(dt);
    const v = Math.abs(taxi.v);
    const limp = Boolean(taxi.crashed);
    const wind = limp ? 0 : smooth(v, 1.5, 17);
    const fast = limp ? 0 : smooth(v, 15, 25);
    const air = airborneHeight(taxi) > 0.25 ? 1 : 0;
    const drift = taxi.drift && !limp ? 1 : 0;
    calm += ((v < 1.2 && !limp ? 1 : 0) - calm) * (1 - Math.exp(-dt * 5));
    ears.forEach((ear, n) => {
      const s = n ? 1 : -1;
      const flap = Math.sin(clock * (19 + 5 * fast) + n * 2.1);
      ear.back.v += Math.abs(jolt) * 0.55;
      ear.out.v += Math.abs(jolt) * 0.8;
      // Thrown back by the gas and forward by the brakes; turning left throws both of them right.
      ear.back.step(0.1 + 0.9 * wind + 0.1 * fast + 0.45 * air + along * 0.017 + 0.07 * wind * flap, dt);
      ear.out.step(0.12 + 0.38 * wind + 0.45 * air + s * side * 0.02 + 0.06 * wind * Math.sin(clock * 13 + n), dt);
      ear.tip.step(0.1 - ear.back.v * 0.06 + (0.2 + 0.2 * fast) * wind * flap, dt);
      Object.assign(shown.ears[n], { back: ear.back.x, out: ear.out.x, tip: ear.tip.x });
    });
    if (Math.abs(side) > 9) loll = Math.sign(side);
    const breath = Math.sin(clock * TAU * PANT) * calm;
    blown.step(smooth(v, 7, 12) * (limp ? 0 : 1) + 0.012 * breath, dt);
    // The whip: in a drift it is thrown out and cracks back across, about twice a second.
    swing.step(loll * 0.34 + side * 0.022 + drift * 0.95 * Math.sin(clock * TAU * 2.1) + 0.1 * wind * Math.sin(clock * 9), dt);
    const { x: back } = blown;
    Object.assign(shown.tongue, {
      back,
      side: swing.x,
      tip: -0.12 * breath + back * (0.3 + 0.2 * fast) * Math.sin(clock * 21) - blown.v * 0.05,
      len: 1 + 0.12 * breath + 0.05 * back * Math.sin(clock * 17),
      out: 1,
    });
    // For the slobber (game/slobber.js): how stopped it is, and how hard the tongue is thrown about.
    Object.assign(slobber, { calm: limp ? 0 : calm, back, whip: swing.v, brake: limp ? 0 : -along });
    pose(shown);
  }

  return {
    update,
    shown: () => shown,
    slobber,
    reset() {
      forces.reset();
      for (const ear of ears) for (const s of Object.values(ear)) s.reset();
      blown.reset();
      swing.reset();
      loll = calm = 1;
    },
  };
}
