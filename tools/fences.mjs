/**
 * The wooden fences: where city/fences.js puts them and how game/fencesmash.js lets go of them.
 *
 *   node tools/fences.mjs
 */
import { createLayout } from '../src/city/layout.js';
import { createBuildings } from '../src/city/buildings.js';
import { createProps } from '../src/city/props.js';
import { planFences } from '../src/city/fences.js';
import { onLawn, KERB_H } from '../src/city/ground.js';
import { onCourt } from '../src/city/blacktop.js';
import { createFences } from '../src/game/fencesmash.js';
import { buildingBoxes, createCollider, FREE_TUNING } from '../src/game/freedrive.js';
import { buildHeightField } from '../src/game/sightline.js';
import { makeRng } from '../src/util/rng.js';

let passed = 0;
let failed = 0;
const check = (name, ok, detail = '') => {
  if (ok) passed += 1; else failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};

const STEP = 1 / 60;
let courts = 0;
let onSlab = 0;
let offLawn = 0;
let inTrunk = 0;
let sample = null;
// 296 and 121 have a V, and so the alley; the rest are here for their courts.
for (const seed of [296, 121, 7, 11, 23, 42, 49, 88]) {
  const layout = createLayout(makeRng(seed));
  const city = createBuildings(makeRng(seed + 22), layout);
  const props = createProps(makeRng(seed + 33), layout);
  const plan = planFences(layout, props, city.mesh);
  const fork = (layout.bends ?? []).find((b) => b.kind === 'v');
  if (fork) {
    const names = plan.filter((f) => f.name.startsWith('alley')).map((f) => f.name).sort();
    check(`seed ${seed}: the café's alley is fenced both ways out and at the far end`,
      names.join() === 'alley-a,alley-b,alley-end', names.join(', '));
    // A fence across a gap the car cannot fit through would be a promise the street does not keep.
    const roads = createCollider(undefined, buildingBoxes(buildHeightField(city.mesh)));
    for (const f of plan.filter((q) => q.name.startsWith('alley'))) {
      let room = -Infinity;
      for (let t = 0; t <= 1; t += 0.02) room = Math.max(room, roads.distance(f.x0 + (f.x1 - f.x0) * t, f.z0 + (f.z1 - f.z0) * t));
      check(`seed ${seed}: the taxi fits through ${f.name}`, room >= FREE_TUNING.bodyR, `${room.toFixed(2)} of ${FREE_TUNING.bodyR}`);
    }
    sample ??= plan;
  }
  for (const f of plan.filter((q) => q.name.startsWith('court'))) {
    courts += 1;
    for (let t = 0; t <= 1.001; t += 0.02) {
      const x = f.x0 + (f.x1 - f.x0) * t;
      const z = f.z0 + (f.z1 - f.z0) * t;
      if (onCourt(props.court, x, z)) onSlab += 1;
      if (!onLawn(props.court.plot.bounds, x, z, 0.05)) offLawn += 1;
      if (props.crowns.some((c) => Math.hypot(c.tx - x, c.tz - z) < 0.3)) inTrunk += 1;
    }
  }
}
check('the court\'s fence stands on the lawn, off the blacktop and clear of the trees',
  courts > 3 && !onSlab && !offLawn && !inTrunk, `${courts} runs, ${onSlab} on the slab, ${offLawn} off the lawn, ${inTrunk} in a trunk`);

// --- Through one -------------------------------------------------------------
{
  let height = 0;
  const fences = createFences(sample, { airborne: () => height });
  const run = fences.runs.find((r) => r.name === 'alley-end');
  const hits = [];
  fences.onSmash((h) => hits.push(h));
  const ground = () => KERB_H + 0.01;
  const yaw = Math.atan2(-run.tx, -run.tz);     // square to the run
  const fx = Math.cos(yaw);
  const fz = -Math.sin(yaw);
  const taxi = { yaw, v: 0, x: run.cx - fx * 2, z: run.cz - fz * 2 };
  const standing = () => run.pieces.filter((p) => p.kind === 'board' && p.state === 'up').length;
  const all = standing();
  const drive = (v) => {
    taxi.v = v;
    for (let s = -6; s <= 6; s += v * STEP) {
      taxi.x = run.cx + fx * s;
      taxi.z = run.cz + fz * s;
      fences.update(STEP, taxi, ground);
    }
  };
  fences.update(STEP, taxi, ground);
  check('a parked taxi leaves it standing', hits.length === 0);
  height = 3;
  drive(16);
  check('a taxi in the air goes over it', hits.length === 0 && standing() === all);
  height = 0;
  drive(16);
  const gone = all - standing();
  check('driven through, it loses about a taxi\'s width of boards', gone >= 3 && gone <= 6, `${gone} of ${all}`);
  check('one hit is the first', hits.filter((h) => h.first).length === 1, `${hits.length} hits`);
  check('it costs the taxi no speed', taxi.v === 16);
  const leaning = run.pieces.filter((p) => p.kind === 'board' && p.state === 'up' && Math.abs(p.leanTo) > 0.05).length;
  check('the boards beside the gap are wrenched over', leaning >= 2, `${leaning}`);
  for (let t = 0; t < 8; t += STEP) fences.update(STEP, null, ground);
  const loose = run.pieces.filter((p) => p.state === 'air').length;
  const bad = run.pieces.filter((p) => p.state === 'down' && !(Math.abs(p.pos.y) < 0.4)).length;
  check('every board comes down flat and goes to sleep', loose === 0 && bad === 0 && run.moving.size === 0,
    `${loose} in the air, ${bad} off the ground, ${run.moving.size} still moving`);
  hits.length = 0;
  drive(16);
  check('the hole stays open', hits.reduce((n, h) => n + h.boards, 0) === 0);
  fences.restore();
  check('Play again puts it all back', standing() === all && !run.hit
    && run.pieces.every((p) => (p.i < run.solid ? p.state === 'up' && p.pos.equals(p.home) : p.state === 'off')));
}

console.log(`${passed}/${passed + failed} checks passed`);
process.exit(failed ? 1 : 0);
