// game/flames.js at the web's seed (`makeRng(runSeed + 133)`): the tailpipe burst main.js fires on
// a spin kick, a paid drift and a Loco launch, at the default count and at others, close enough
// together to wrap the pool of 64.
import * as THREE from 'three';
import { makeRng } from '../../src/util/rng.js';
import { createFlames } from '../../src/game/flames.js';

export default function run(t) {
  const scene = new THREE.Scene();
  const flames = createFlames(scene, makeRng(t.RUN + 133));
  for (let frame = 0; frame <= 420; frame++) {
    const x = (frame % 71) * 0.35 - 12;
    const z = (frame % 43) * 0.5 - 10;
    const yaw = frame * 0.41;
    const back = 2.006;
    const burst = (count) => flames.burst(x - Math.cos(yaw) * back, 0.56, z + Math.sin(yaw) * back, yaw, count);
    if (frame === 5 || frame === 70 || frame === 200) burst();
    if (frame === 100) burst(6);
    if (frame >= 240 && frame < 250) burst(16);
    if (frame === 330) burst(40);
    flames.update(frame % 40 < 8 ? t.DT * 0.28 : t.DT);
    if (frame % 3 === 0) t.emit(frame, null, { flames: t.pool(flames.mesh) });
  }
}
