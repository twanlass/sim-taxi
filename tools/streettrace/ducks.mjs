/**
 * game/ducks.js traced (tools/streettrace.mjs): the ducks on the pond, built as main.js builds them
 * (L3214: `createDucks(scene, makeRng(runSeed + 299), pond)`), on the game's own pond (street.json
 * `ducks`, tools/streetstate/ducks.mjs: city 71624's is the rink) and, beside it, on a round pond
 * made up here at the same spot, so both of `createDucks`' shapes are walked. Nothing reacts to the
 * taxi: the run is just minutes of paddling, sitting and dabbling.
 *
 * Lines: `P k` a pond's count; `D k.i` a duck; then each pond's pool (`ducks-body`).
 */
import * as THREE from 'three';
import { makeRng } from '../../src/util/rng.js';
import { createDucks } from '../../src/game/ducks.js';
import { POND_WATER_Y } from '../../src/city/pond.js';
import { BIRD_LEN } from '../../src/geometry/bird.js';
import { DT, writeScenario } from './common.mjs';

export function run({ seed, run, seconds = 600, every = 10, street, trace, scenarioPath }) {
  const baked = street.ducks;
  if (!baked) throw new Error('street.json has no ducks: run tools/streetstate.mjs --only ducks');
  if (baked.constants.POND_WATER_Y !== POND_WATER_Y || baked.constants.BIRD_LEN !== BIRD_LEN) throw new Error('street.json is stale');
  const p = baked.pond;
  // A round pond of the size city/pond.js draws (radius 4.5 to 6, `water` its tightest radius less the shore band).
  const round = p ? { x: p.x, z: p.z, r: 5.2, water: 4.1, bank: 0.44 } : { x: 0, z: 0, r: 5.2, water: 4.1, bank: 0.44 };
  const ponds = [p, round];
  const steps = Math.round(seconds * 60);
  const scene = new THREE.Scene();
  const all = ponds.map((pond, k) => createDucks(scene, makeRng(run + 299 + k), pond));
  if (p && all[0].ducks.length !== baked.count) throw new Error(`${all[0].ducks.length} ducks under Node against the game's ${baked.count}`);
  all.forEach((d, k) => trace.line(0, 'P', k, d.ducks.length));
  let dabbles = 0;
  for (let step = 0; step < steps; step++) {
    for (const d of all) {
      const before = d.ducks.map((u) => u.dabble > 0);
      d.update(DT);
      d.ducks.forEach((u, i) => { if (u.dabble > 0 && !before[i]) dabbles += 1; });
    }
    if (step % every) continue;
    all.forEach((d, k) => {
      d.ducks.forEach((u, i) => trace.line(step, 'D', `${k}.${i}`, u.x, u.y, u.z, u.yaw, u.pitch, u.roll, u.speed, u.phase, u.bobRate,
        u.dwell, u.dabble, u.tx, u.tz));
      trace.pools(step, [d.group]);
    });
  }
  writeScenario(scenarioPath, { seed, run, steps, every, dt: DT, ponds });
  return `${all.map((d) => d.ducks.length).join(' + ')} ducks, ${dabbles} dabbles`;
}
