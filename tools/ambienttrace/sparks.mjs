// game/sparks.js at the web's seed (`makeRng(runSeed + 134)`), driven the ways main.js drives it:
// a landing's four wheels (small and big), a wall hit's two fans with `{ floor }`, the scrape
// stream's per-frame trickle with `{ floor, reach: 0.8 }`, a bump's seam, and the `lift` option;
// enough at once to wrap the pool of 128.
import * as THREE from 'three';
import { makeRng } from '../../src/util/rng.js';
import { createSparks } from '../../src/game/sparks.js';

const ROAD_Y = 0.04;

export default function run(t) {
  const scene = new THREE.Scene();
  const sparks = createSparks(scene, makeRng(t.RUN + 134));
  let owed = 0;
  for (let frame = 0; frame <= 600; frame++) {
    const x = (frame % 89) * 0.3 - 13;
    const z = (frame % 53) * 0.45 - 11;
    const yaw = frame * 0.29;
    // traffic.onTaxiLand: one burst per wheel, carried on by the taxi's speed.
    if (frame === 10 || frame === 140) {
      const big = frame === 140;
      const v = big ? 31 : 17.5;
      const deck = big ? 2 : 0;
      const fx = Math.cos(yaw), fz = -Math.sin(yaw), rx = Math.sin(yaw), rz = Math.cos(yaw);
      for (const [along, track] of [[1.4, 1.02], [-1.3, 1.04]]) {
        for (const side of [-1, 1]) {
          sparks.burst(x + fx * along + rx * side * track, ROAD_Y + deck, z + fz * along + rz * side * track, yaw, big ? 12 : 6, v);
        }
      }
    }
    // freeWallSparks: the hit's two fans, off a kerb-lifted floor.
    if (frame === 60 || frame === 61) {
      const floor = ROAD_Y + 0.35;
      const normalYaw = frame * 0.5;
      sparks.burst(x, floor + 0.6, z, normalYaw + Math.PI / 2, 13, 0, { floor });
      sparks.burst(x, floor + 0.6, z, normalYaw - Math.PI / 2, 13, 0, { floor });
    }
    // ...and its scrape stream.
    if (frame >= 200 && frame < 320) {
      const along = 3 + (frame - 200) * 0.1;
      owed += 36 * Math.min(1, (along - 3) / 11) * t.DT;
      const n = Math.floor(owed);
      if (n > 0) {
        owed -= n;
        sparks.burst(x, ROAD_Y + 0.6, z, frame % 2 ? yaw : yaw + Math.PI, n, along, { floor: ROAD_Y, reach: 0.8 });
      }
    }
    // collisions.onBump: the seam's two fans.
    if (frame === 360) {
      sparks.burst(x, ROAD_Y + 0.6, z, 1.1 + Math.PI / 2, 14, 6);
      sparks.burst(x, ROAD_Y + 0.6, z, 1.1 - Math.PI / 2, 14, 6);
    }
    if (frame === 400) sparks.burst(x, 1.2, z, yaw);
    if (frame === 430) sparks.burst(x, 1.2, z, yaw, 9, 40, { lift: 1.6, reach: 0.5 });
    if (frame === 470) for (let k = 0; k < 5; k++) sparks.burst(x + k, 0.5, z, yaw + k, 30, 12 * k, { floor: 0.1 * k });
    sparks.update(frame % 50 < 10 ? t.DT * 0.4 : t.DT);
    if (frame % 3 === 0) t.emit(frame, { live: sparks.live() }, { sparks: t.pool(sparks.mesh) });
  }
}
