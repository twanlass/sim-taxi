// game/leaves.js at the web's seeds (`makeRng(runSeed + 337)`, bursts on `makeRng(runSeed + 383)`),
// with the real city's park crowns and plots: four minutes of a scripted rain cell crossing the
// three parks (the squall is not the trace's subject, so it is a plain-arithmetic stand-in with the
// three things `update` reads: `cell`, `ramp?.drizzleReach`, `rainAt`), with and without a ramp,
// switched off in the middle, and bursts with every option main.js passes thrown in on top.
import * as THREE from 'three';
import { makeRng } from '../../src/util/rng.js';
import { createLayout } from '../../src/city/layout.js';
import { planTrades } from '../../src/city/blockswaps.js';
import { createLeaves } from '../../src/game/leaves.js';
import { foliageCity } from '../ambientstate/foliagecity.js';

export default function run(t) {
  const layout = planTrades(createLayout(makeRng(t.SEED)), t.SEED);
  const { parkCrowns, leafPlots } = foliageCity({ seed: t.SEED, layout });
  const cell = { on: false, x: 0, z: 0, r: 14, dirX: 0.8, dirZ: -0.6 };
  const squall = {
    cell,
    ramp: undefined,
    rainAt: (x, z) => {
      const dx = x - cell.x;
      const dz = z - cell.z;
      return Math.max(0, 1 - Math.sqrt(dx * dx + dz * dz) / (cell.r * 1.2));
    },
  };
  const scene = new THREE.Scene();
  const leaves = createLeaves(scene, makeRng(t.RUN + 337), parkCrowns, leafPlots, squall, { burstRng: makeRng(t.RUN + 383) });
  const red = new THREE.Color(0.43, 0.11, 0.03);
  const green = new THREE.Color(0.078, 0.275, 0.068);
  const grey = new THREE.Color(0.2, 0.2, 0.2);
  for (let frame = 0; frame <= 14400; frame++) {
    const seg = Math.floor(frame / 1800);
    const u = (frame % 1800) / 1800;
    // 0: east along the first park; 1: south to the second; 2: off; 3: sitting on the third;
    // 4: back across the first with a ramp; 5: off; 6: the second, heading the other way; 7: off.
    cell.on = seg !== 2 && seg !== 5 && seg !== 7;
    squall.ramp = seg >= 4 ? { drizzleReach: 1.6 } : undefined;
    if (seg === 0) { cell.x = -10 + 70 * u; cell.z = -13; }
    if (seg === 1) { cell.x = 34; cell.z = -13 + 48 * u; }
    if (seg === 3) { cell.x = -23 + 4 * u; cell.z = -35; cell.r = 9; }
    if (seg === 4) { cell.x = 60 - 70 * u; cell.z = -16; cell.r = 14; }
    if (seg === 6) { cell.x = 34 - 20 * u; cell.z = 35 + 10 * u; cell.dirX = -0.6; cell.dirZ = 0.8; }
    if (frame === 100) leaves.burst(40, 5.3, -12, 2.1, red, 25, { vx: 14, vz: -9, groundY: 0.44 });
    if (frame === 400) leaves.burst(-48, 0.78, -1.5, 0.72, green, 6, { vx: -3, vz: 0.5, groundY: 0.44 });
    if (frame === 401) leaves.burst(-48, 0.78, -1.5, 0.72, grey, 1, { vx: -3, vz: 0.5, groundY: 0.44 });
    if (frame === 3700) leaves.burst(0, 4, 0, 1.5, grey, 12);
    if (frame === 3800) leaves.burst(0, 4, 0, 1.5, red, 0, { vx: 1 });
    if (frame > 9000 && frame < 9600 && frame % 40 === 0) leaves.burst(30 + (frame % 7), 4.5, 34, 1.8, green, 20, { vx: 18.7, vz: 0, groundY: 0.44 });
    leaves.update(t.DT);
    if (frame % 120 === 0) {
      const at = leaves.positions();
      t.emit(frame, { ...leaves.stats(), slots: at.map((p) => p.slot), down: at.map((p) => (p.lying ? 1 : 0)), at: at.map((p) => [p.x, p.y, p.z]) },
        { leaves: t.pool(leaves.mesh) });
    }
  }
}
