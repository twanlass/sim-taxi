import { airborneHeight } from '../sim/traffic.js';
import { SPIKE_COUNT } from '../geometry/mohawk.js';
import { createCarForces, createSpring } from './partsprings.js';

/**
 * The mohawk (shop part `mohawk`): how each spike of its crest is bent this frame, for `setMohawk` (geometry/taxi.js).
 * It is swept back by speed, whips across in turns and drifts, and stands on end when the car leaves the ground.
 * It does nothing else. Render only, like the dog's ears and the glove's wobble.
 */
const smooth = (x, a, b) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/**
 * @param taxi   the taxi's car object
 * @param group  the drawn taxi, for the kerbs and landings
 * @param fitted () => whether it is on
 * @param pose   (poses) => the drawn crest
 */
export function createMohawk({ taxi, group = null, fitted = () => false, pose = () => {} }) {
  const forces = createCarForces(taxi, group);
  // Looser toward the nape, so a turn runs down the crest as a wave.
  const spikes = Array.from({ length: SPIKE_COUNT }, (_, n) => {
    const t = n / (SPIKE_COUNT - 1);
    return {
      back: createSpring({ k: 170 - 70 * t, c: 8.5 - 2 * t, min: -0.7, max: 1.15 }),
      side: createSpring({ k: 150 - 80 * t, c: 6.5 - 2 * t, min: -1.05, max: 1.05 }),
    };
  });
  const shown = spikes.map(() => ({ back: 0, side: 0 }));
  let clock = 0;

  function update(dt) {
    if (!fitted() || !(dt > 0)) return;
    clock += dt;
    const { along, side, jolt } = forces.update(dt);
    const wind = taxi.crashed ? 0 : smooth(Math.abs(taxi.v), 2, 24);
    const air = airborneHeight(taxi) > 0.25 ? 1 : 0;
    spikes.forEach((s, n) => {
      const t = n / (SPIKE_COUNT - 1);
      const flutter = Math.sin(clock * 23 - n * 0.9);
      s.back.v += jolt * 0.5 * (1 + t);
      // The front of it takes the wind; the back is laid back already.
      s.back.step((0.62 - 0.3 * t) * wind * (1 - 0.8 * air) - 0.12 * air + along * 0.013 + 0.05 * wind * flutter, dt);
      s.side.step(side * 0.024 + 0.05 * wind * Math.sin(clock * 17 - n * 1.1), dt);
      shown[n].back = s.back.x;
      shown[n].side = s.side.x;
    });
    pose(shown);
  }

  return {
    update,
    shown: () => shown,
    reset() { forces.reset(); for (const s of spikes) { s.back.reset(); s.side.reset(); } },
  };
}
