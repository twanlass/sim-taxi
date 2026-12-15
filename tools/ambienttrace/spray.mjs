// game/spray.js at the web's seed (`makeRng(seed + 78)`): wet-road tyre spray at every amount and
// side main.js passes (`wetTyres`), the pond's entry plumes and running pairs (`pondSplash`, at the
// water's height), drops dying on their floor, the pool of 512 wrapping.
import * as THREE from 'three';
import { makeRng } from '../../src/util/rng.js';
import { createSpray, SPRAY_ROAD_Y } from '../../src/game/spray.js';

export default function run(t) {
  const scene = new THREE.Scene();
  const spray = createSpray(scene, makeRng(t.SEED + 78));
  for (let frame = 0; frame <= 600; frame++) {
    const x = (frame % 83) * 0.3 - 12;
    const z = (frame % 47) * 0.5 - 12;
    const yaw = frame * 0.21;
    const speed = 3 + (frame % 31);
    if (frame < 360 && frame % 3 === 0) {
      const amount = Math.min(1, ((frame % 90) / 60) * 1.25);
      for (const side of [-1, 1]) spray.add(x + side, z, yaw, speed, amount, side, 0.25 + (frame % 5) * 0.4);
    }
    if (frame === 100 || frame === 380) {
      for (let wheel = 0; wheel < 4; wheel++) for (let k = 0; k < 5; k++) spray.add(x + wheel, z, yaw, speed, 1.5, wheel % 2 ? 1 : -1, 0.367);
    }
    if (frame > 400 && frame < 480 && frame % 4 === 0) for (const side of [-1, 1]) spray.add(x, z, yaw, -6, 1.5 * 0.4, side, 0.367);
    if (frame === 200) spray.add(x, z, yaw, speed, 0);          // nothing
    if (frame === 201) spray.add(x, z, yaw, speed, 0.3);        // the defaults: no side, the road
    if (frame === 500) for (let k = 0; k < 120; k++) spray.add(x, z, yaw + k, speed, 1.5, 0, 1);   // wraps the pool
    spray.update(frame % 120 > 100 ? t.DT * 0.4 : t.DT);
    if (frame % 6 === 0) t.emit(frame, { live: spray.live(), SPRAY_ROAD_Y }, { spray: t.pool(spray.mesh) });
  }
}
