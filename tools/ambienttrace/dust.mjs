// game/dust.js at the web's seed (`makeRng(seed + 77)`): tyre puffs off a moving point, landing
// rings, a tinted burst and the wreck's cloud, over 12 s.
import * as THREE from 'three';
import { makeRng } from '../../src/util/rng.js';
import { createDust, DUST_ROAD_Y } from '../../src/game/dust.js';
import { color } from '../../src/palette.js';

export default function run(t) {
  const scene = new THREE.Scene();
  const dust = createDust(scene, null, makeRng(t.SEED + 77));
  const tint = color('wreckSmoke');
  for (let frame = 0; frame <= 720; frame++) {
    const x = (frame % 97) * 0.25 - 12;
    const z = (frame % 61) * 0.4 - 12;
    const yaw = frame * 0.37;
    if (frame < 400 && frame % 5 === 0) for (const side of [-1, 1]) dust.add(x + side, z - side, yaw);
    if (frame === 30) dust.burst(x, z, yaw, 30, 1.2, { y: DUST_ROAD_Y + 1.5, ring: 2.2, linger: 1.3 });
    if (frame === 90) dust.burst(x, z, yaw, 14, 0.85);
    if (frame === 150) dust.burst(x, z, yaw);
    if (frame === 200) dust.wreckSmoke(x, z, yaw, 31);
    if (frame === 260) dust.burst(x, z, Math.PI / 2, 14, 0.7, { linger: 1.3, tint });
    if (frame === 300) dust.add(x, z, yaw, 2.5, 0.6, tint, 1.25, 0.5, 0.4, 0.9);
    if (frame === 420) dust.burst(x, z, yaw, 12, 0.6, { carry: 6, startSize: 0.8 });
    dust.update(t.DT);
    if (frame % 6 === 0) t.emit(frame, { DUST_ROAD_Y }, { dust: t.pool(dust.mesh) });
  }
}
