// game/windshield.js as main.js builds the two (the taxi's at `runSeed + 919` with the flash, the
// struck car's at `runSeed + 921` without), fired, run past every shard's landing, scrubbed the
// way the replay scrubs (`seek(at)`, `seek()`), cleared, and fired again with `scale`, `ahead`
// and `drop`.
import * as THREE from 'three';
import { makeRng } from '../../src/util/rng.js';
import { ROAD_Y } from '../../src/sim/traffic.js';
import { createWindshield } from '../../src/game/windshield.js';

export default function run(t) {
  const scene = new THREE.Scene();
  const taxi = createWindshield(scene, { rng: makeRng(t.RUN + 919), roadY: ROAD_Y });
  const struck = createWindshield(scene, { rng: makeRng(t.RUN + 921), roadY: ROAD_Y, withFlash: false });
  for (let frame = 0; frame <= 420; frame++) {
    if (frame === 4) taxi.fire({ x: 3, z: -7, yaw: 0.8 });
    if (frame === 6) struck.fire({ x: 5, z: -6, yaw: 0.8, scale: 0.55, ahead: 1.2 });
    if (frame === 200) taxi.clear();
    if (frame === 230) taxi.fire({ x: -12, z: 9, yaw: -2.6, scale: 1.4, drop: 0.6 });
    if (frame === 300) struck.fire({ x: 0, z: 0, yaw: Math.PI, ahead: 0 });
    for (const w of [taxi, struck]) w.update(frame % 25 < 5 ? t.DT * 0.18 : t.DT);
    if (frame >= 150 && frame < 170) { taxi.seek((frame - 150) * 0.07); struck.seek(frame === 169 ? null : 0.4); }
    if (frame === 170) { taxi.seek(); struck.seek(); }
    if (frame % 3 === 0 || frame < 12) {
      t.emit(frame, {
        active: [taxi.active(), struck.active()], air: [taxi.airTime(), struck.airTime()],
        flash: { node: t.node(taxi.flash), opacity: taxi.flash.material.opacity },
      }, { taxi: t.pool(taxi.mesh), struck: t.pool(struck.mesh) });
    }
  }
}
