/**
 * The fire hydrants: where city/hydrants.js puts them, and what game/hydrants.js does when one is hit.
 *
 *   node tools/hydrants.mjs
 */
import * as THREE from 'three';
import { createLayout } from '../src/city/layout.js';
import { createBuildings } from '../src/city/buildings.js';
import { createProps } from '../src/city/props.js';
import { planHydrants, KERB_IN } from '../src/city/hydrants.js';
import { KERB_H } from '../src/city/ground.js';
import { createHydrants, pressure, hydrantGeometry, GUSH, DIE } from '../src/game/hydrants.js';
import { setCityOccluders, sightlineClear } from '../src/game/sightline.js';
import { makeRng } from '../src/util/rng.js';

let passed = 0;
let failed = 0;
const check = (name, ok, detail = '') => {
  if (ok) passed += 1; else failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};

const STEP = 1 / 60;
const counts = [];
let hidden = 0;
let offKerb = 0;
let atCorner = 0;
let sample = null;
for (const seed of [296, 121, 7, 11, 23, 42]) {
  const layout = createLayout(makeRng(seed));
  setCityOccluders(createBuildings(makeRng(seed + 22), layout).mesh, createProps(makeRng(seed + 33), layout).mesh);
  const plan = planHydrants(makeRng(seed + 827), layout);
  counts.push(plan.length);
  for (const h of plan) {
    if (!sightlineClear(h.x, 0.7, h.z)) hidden += 1;
    const b = layout.find(({ bounds: q }) => q && h.x > q.x0 && h.x < q.x1 && h.z > q.z0 && h.z < q.z1)?.bounds;
    const gaps = b ? [h.x - b.x0, b.x1 - h.x, h.z - b.z0, b.z1 - h.z].sort((p, q) => p - q) : [0, 0];
    if (Math.abs(gaps[0] - KERB_IN) > 1e-6) offKerb += 1;
    if (gaps[1] < 3.9) atCorner += 1;
  }
  sample ??= plan;
}
check('every city has some', Math.min(...counts) >= 5, counts.join(', '));
check('all in the camera\'s sight, on the kerb, off the corners riders stand on', !hidden && !offKerb && !atCorner,
  `${hidden} hidden, ${offKerb} off the kerb, ${atCorner} at a corner`);

check('the water comes on, holds, and is turned off', pressure(0) === 0 && pressure(1) > 0.9 && pressure(GUSH - 0.1) > 0.9
  && pressure(GUSH + DIE) === 0 && pressure(GUSH + DIE * 0.9) < 0.15);
{
  let low = 0;
  for (let t = 0; t < GUSH + DIE; t += 0.01) low = Math.min(low, pressure(t));
  check('the pressure is never negative', low >= 0, `${low}`);
  const box = new THREE.Box3().setFromBufferAttribute(hydrantGeometry().attributes.position);
  check('it stands on its foot', Math.abs(box.min.y) < 1e-6 && box.max.y > 0.8);
}

const h = sample[0];
let height = 0;
const scene = new THREE.Scene();
const hydrants = createHydrants(scene, sample, { rng: makeRng(5), airborne: () => height });
const one = hydrants.list[0];
const ground = (x, z) => ((x - h.x) * h.nx + (z - h.z) * h.nz < KERB_IN ? KERB_H + 0.01 : 0);
const wetMesh = () => scene.getObjectsByProperty('name', 'hydrant-wet').filter((m) => m.visible);
const hits = [];
hydrants.onSmash((e) => hits.push(e));
const yaw = h.nx ? -Math.PI / 2 : 0;           // along its kerb
const [fx, fz] = [Math.cos(yaw), -Math.sin(yaw)];
const drive = (v, out) => {
  const taxi = { yaw, v, x: 0, z: 0 };
  for (let s = -5; s <= 5; s += v * STEP) {
    taxi.x = h.x + fx * s + h.nx * out;
    taxi.z = h.z + fz * s + h.nz * out;
    hydrants.update(STEP, taxi, ground);
  }
  return taxi;
};
// 0.5 in from the kerb and the lane 2.25 off it: a car keeping its lane is 2.75 away.
drive(16, 2.75);
check('a taxi in its lane never touches it', hits.length === 0);
height = 3;
drive(16, 0.4);
check('a taxi in the air goes over it', hits.length === 0);
height = 0;
const taxi = drive(16, 0.4);
check('one up on the kerb takes it off, once', hits.length === 1 && one.state !== 'up');
check('it costs the taxi no speed', taxi.v === 16);

let top = 0;
const m = new THREE.Matrix4();
const highest = () => {
  let y = 0;
  for (let i = 0; i < hydrants.drops.count; i++) {
    hydrants.drops.getMatrixAt(i, m);
    if (m.elements[0]) y = Math.max(y, m.elements[13]);
  }
  return y;
};
const run = (secs, car = null) => { for (let t = 0; t < secs; t += STEP) hydrants.update(STEP, car, ground); };
run(2);
top = highest();
check('the water goes well over the cars', top > 5.5 && top < 8.5, `${top.toFixed(1)}`);
{
  const patch = wetMesh()[0];
  const pos = patch?.geometry.attributes.position;
  const idx = patch?.geometry.index;
  const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  let down = 0;
  for (let i = 0; i < (idx?.count ?? 0); i += 3) {
    [a, b, c].forEach((v, k) => v.fromBufferAttribute(pos, idx.getX(i + k)));
    if (b.sub(a).cross(c.sub(a)).y < -1e-9) down += 1;
  }
  check('the street under it is wet, and the patch is wound to face up', Boolean(patch) && down === 0, `${down} down`);
}
run(1.5, { x: h.x, z: h.z, yaw, v: 0 });
check('a taxi parked on the pipe keeps it down', highest() < 3, `${highest().toFixed(1)}`);
run(GUSH + DIE + 1);
check('and then it stops', highest() === 0);
check('the hydrant has come to rest', one.state === 'down' || one.state === 'gone');
run(12);
check('and the street dries', wetMesh().length === 0);
hydrants.restore();
check('the next shift finds it back', one.state === 'up' && one.body.visible && Math.abs(one.body.position.x) < 1e-9);
drive(16, 0.4);
check('to be hit again', hits.length === 2);

console.log(`${passed}/${passed + failed} checks passed`);
process.exit(failed ? 1 : 0);
