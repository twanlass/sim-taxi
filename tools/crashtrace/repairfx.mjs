// game/repairfx.js at main.js's seed (`makeRng(runSeed + 135)`) on the bake's garage: a repair
// started, stopped while lit and while resting, started again, over uneven frames. Sparks and
// dust are recorders: what the shop asks of them, argument for argument.
import * as THREE from 'three';
import { makeRng } from '../../src/util/rng.js';
import { createLayout } from '../../src/city/layout.js';
import { createGarage, APRON_Y } from '../../src/city/garage.js';
import { GARAGE_OPTIONS } from '../ambientstate/signs.mjs';
import { createRepairFx } from '../../src/game/repairfx.js';

export default function run(t) {
  const layout = createLayout(makeRng(t.SEED));
  const garage = createGarage(layout.garageBlock, makeRng(t.SEED + 99), GARAGE_OPTIONS);
  const { curtainX, doorZ, doorW } = garage.site;
  t.input({ site: { curtainX, doorZ, doorW }, apronY: APRON_Y });
  let calls = [];
  const sparks = { burst: (x, y, z, yaw, count, speed, o) => calls.push(['spark', x, y, z, yaw, count, speed, o.reach, o.lift]) };
  const dust = {
    add: (x, z, yaw, scale, spread, tint, y, drift) => {
      const c = new THREE.Color(tint);
      calls.push(['dust', x, z, yaw, scale, spread, c.r, c.g, c.b, y, drift]);
    },
  };
  const scene = new THREE.Scene();
  const fx = createRepairFx({ scene, site: garage.site, sparks, dust, rng: makeRng(t.RUN + 135) });
  for (let frame = 0; frame <= 900; frame++) {
    if (frame === 5 || frame === 520 || frame === 700) fx.start();
    if (frame === 400 || frame === 640 || frame === 860) fx.stop();
    fx.update(frame % 47 === 3 ? 1 / 15 : frame % 20 < 4 ? t.DT * 0.4 : t.DT);
    t.emit(frame, {
      working: fx.working(), calls,
      pool: { v: fx.pool.visible, o: fx.pool.material.opacity }, gap: { v: fx.gap.visible, o: fx.gap.material.opacity },
    });
    calls = [];
  }
}
