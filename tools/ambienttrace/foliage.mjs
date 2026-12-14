// main.js's drive-through foliage: `foliageHits` (L3226) and `driveThroughFoliage()` (L3263) over
// the real city's trees and beds, with the real leaves and tree sway. main.js boots a page and
// cannot be imported, so the function below is a copy of it (as tools/zfight.mjs copies
// `buildCity`); keep the two in step. The taxi is scripted: straight passes through big trees,
// small trees and flower beds at speeds either side of FOLIAGE_MIN_V, in reverse, staged, with free
// driving off, and one that stops inside, backs off short of the re-arm and comes back. The path is
// handed to the Swift side as it was driven (`foliage.in.json`).
import * as THREE from 'three';
import { makeRng } from '../../src/util/rng.js';
import { PALETTE } from '../../src/palette.js';
import { KERB_H } from '../../src/city/ground.js';
import { createLayout } from '../../src/city/layout.js';
import { createLeaves } from '../../src/game/leaves.js';
import { createTreeSway } from '../../src/game/treesway.js';
import { FREE_TUNING } from '../../src/game/freedrive.js';
import { foliageCity } from '../ambientstate/foliagecity.js';

// main.js L2666, L3250–L3260.
const BIG_TREE_R = 0.9;
const FOLIAGE_REACH = 0.55;
const FOLIAGE_TRUNK_SLACK = 0.3;
const FOLIAGE_REARM = 1.5;
const FOLIAGE_MIN_V = 1.5;
const FOLIAGE_GROUND_Y = KERB_H + 0.09;

export default function run(t) {
  const layout = createLayout(makeRng(t.SEED));
  const { foliageHits } = foliageCity({ seed: t.SEED, layout });
  for (const f of foliageHits) f.inside = false;
  const scene = new THREE.Scene();
  const material = {};
  const treeSway = createTreeSway([{ geometry: { attributes: { aEntry: true } }, material }]);
  const shader = { uniforms: {}, vertexShader: '#include <common>\n#include <begin_vertex>' };
  material.onBeforeCompile(shader);
  const u = shader.uniforms;
  // The default path hands the leaves the park crowns and the squall; this trace is about the
  // bursts, which draw from their own stream, so it gives them neither (leaves.mjs covers those).
  const leaves = createLeaves(scene, makeRng(t.RUN + 337), [], [], null, { burstRng: makeRng(t.RUN + 383) });
  const car = { x: 0, z: 0, yaw: 0, v: 0, staged: false };
  let active = true;
  const freeDrive = { active: () => active, tune: { bodyR: FREE_TUNING.bodyR } };
  const traffic = { taxi: car };
  const bloomTint = new THREE.Color();

  // ---- main.js L3263, verbatim ----
  function driveThroughFoliage() {
    if (!leaves || !foliageHits.length || !freeDrive?.active()) return;
    const car = traffic.taxi;
    const body = freeDrive.tune.bodyR;
    const speed = Math.abs(car.v ?? 0);
    const vx = Math.cos(car.yaw) * (car.v ?? 0);
    const vz = -Math.sin(car.yaw) * (car.v ?? 0);
    for (const f of foliageHits) {
      const reach = Math.max(body + f.r * FOLIAGE_REACH, f.post ? body + f.post + FOLIAGE_TRUNK_SLACK : 0);
      const dx = car.x - f.x;
      const dz = car.z - f.z;
      if (Math.abs(dx) > reach + FOLIAGE_REARM || Math.abs(dz) > reach + FOLIAGE_REARM) { f.inside = false; continue; }
      const d = Math.hypot(dx, dz);
      if (d > reach + FOLIAGE_REARM) { f.inside = false; continue; }
      if (f.inside || d > reach) continue;
      f.inside = true;
      if (car.staged || speed < FOLIAGE_MIN_V) continue;
      if (f.kind === 'tree') {
        if (treeSway && f.r >= BIG_TREE_R) treeSway.kick(f.x, f.z, vx, vz, 0.35 + speed / 16);
        leaves.burst(f.x, f.y, f.z, f.r, f.color, Math.min(25, 8 + Math.round(speed * 0.9)),
          { vx, vz, groundY: FOLIAGE_GROUND_Y });
      } else {
        const n = Math.min(8, 3 + Math.round(speed * 0.25));
        leaves.burst(f.x, f.y, f.z, f.r, f.color, n, { vx, vz, groundY: FOLIAGE_GROUND_Y });
        for (let k = 0; k < n; k++) {
          bloomTint.set(PALETTE.bloom[(k + Math.floor(Math.abs(f.x * 7 + f.z * 13))) % PALETTE.bloom.length]);
          leaves.burst(f.x, f.y, f.z, f.r, bloomTint, 1, { vx, vz, groundY: FOLIAGE_GROUND_Y });
        }
      }
    }
  }
  // ---- end of the copy ----

  // The script: [x, z, yaw, v, staged, active] per frame.
  const big = foliageHits.filter((f) => f.kind === 'tree' && f.r >= BIG_TREE_R);
  const small = foliageHits.filter((f) => f.kind === 'tree' && f.r < BIG_TREE_R);
  const beds = foliageHits.filter((f) => f.kind === 'bed');
  const steps = [];
  // A straight pass through `f`'s middle on heading `yaw` at `v` (negative: backwards), from
  // `from` units short of it to `to` units past.
  const pass = (f, yaw, v, { staged = false, on = true, from = 9, to = 9 } = {}) => {
    const fx = Math.cos(yaw);
    const fz = -Math.sin(yaw);
    const dir = Math.sign(v);
    const n = Math.ceil((from + to) / (Math.abs(v) * t.DT));
    for (let k = 0; k <= n; k++) {
      const s = -from + (from + to) * (k / n);
      steps.push([f.x + fx * s * dir, f.z + fz * s * dir, yaw, v, staged ? 1 : 0, on ? 1 : 0]);
    }
  };
  pass(big[0], 0.3, 1.0);                      // below FOLIAGE_MIN_V: latches, throws nothing
  pass(big[0], 0.3, 1.5);                      // re-armed, right on the threshold
  pass(big[1], -1.1, 4);
  pass(big[2], 2.0, 9);
  pass(big[3 % big.length], 0.8, 16);          // the gas top: full strength
  pass(big[4 % big.length], -2.4, 18.7);       // the Loco top: STRENGTH_MAX
  pass(big[5 % big.length], 1.2, 31);          // past it: the count caps at 25
  pass(big[6 % big.length], 0.5, -6);          // in reverse
  pass(big[7 % big.length], 0.1, 12, { staged: true });
  pass(big[8 % big.length], 0.1, 12, { on: false });
  pass(small[0], 0.9, 8);                      // a small tree: leaves, no sway
  pass(small[1 % small.length], -0.4, 14);
  pass(beds[0], 0, 2);                         // along a median: several beds a pass
  pass(beds[0], 0, 7, { from: 9, to: 30 });
  pass(beds[Math.floor(beds.length / 2)], Math.PI / 2, 12, { from: 20, to: 20 });
  pass(beds[beds.length - 1], 0.4, 18.7);
  pass(beds[3 % beds.length], 0.4, 1.2);
  // In, stop, back off short of the re-arm, in again (nothing), right out, and back (fires).
  pass(big[9 % big.length], 0.7, 6, { from: 9, to: 0 });
  pass(big[9 % big.length], 0.7, -3, { from: 0, to: 2 });
  pass(big[9 % big.length], 0.7, 3, { from: 2, to: 0 });
  pass(big[9 % big.length], 0.7, -5, { from: 0, to: 9 });
  pass(big[9 % big.length], 0.7, 5, { from: 9, to: 9 });
  t.input({ steps });

  for (let frame = 0; frame < steps.length + 240; frame++) {
    const s = steps[Math.min(frame, steps.length - 1)];
    [car.x, car.z, car.yaw, car.v] = s;
    car.staged = s[4] === 1;
    active = s[5] === 1;
    if (frame >= steps.length) car.v = 0;
    driveThroughFoliage();
    treeSway.update(t.DT);
    leaves.update(t.DT);
    if (frame % 15 === 0 || frame === steps.length + 239) {
      const at = leaves.positions();
      t.emit(frame, {
        ...leaves.stats(), inside: foliageHits.map((f) => (f.inside ? 1 : 0)),
        slots: at.map((p) => p.slot), down: at.map((p) => (p.lying ? 1 : 0)), at: at.map((p) => [p.x, p.y, p.z]),
        swayLive: treeSway.live(), time: u.uTreeSwayTime.value,
        sway: u.uTreeSway.value.map((w) => [w.x, w.y, w.z, w.w]), dir: u.uTreeSwayDir.value.map((d) => [d.x, d.y]),
      }, { leaves: t.pool(leaves.mesh) });
    }
  }
}
