/**
 * What a hand put down to be smashed (city/placedprops.js), and that Edit mode's own calls on the three systems leave
 * them as they found them (game/propplace.js).
 *
 *   node tools/placed.mjs
 */
import * as THREE from 'three';
import { PLACED_PROPS } from '../src/city/blockswaps.js';
import { STREET_KINDS, createPlacedProps, placedPlan } from '../src/city/placedprops.js';
import { createHydrants } from '../src/game/hydrants.js';
import { createFences } from '../src/game/fencesmash.js';
import { createStreetProps } from '../src/game/streetprops.js';
import { kerbSpot } from '../src/game/propplace.js';
import { KERB_IN } from '../src/city/hydrants.js';
import { makeRng } from '../src/util/rng.js';

let passed = 0;
let failed = 0;
const check = (name, ok, detail = '') => {
  if (ok) passed += 1; else failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};
const KINDS = ['hydrant', 'fence', ...STREET_KINDS];

for (const [seed, { add = [], gone = [] }] of Object.entries(PLACED_PROPS)) {
  const bad = [...add, ...gone].filter(([kind, x, z]) => !KINDS.includes(kind) || !Number.isFinite(x) || !Number.isFinite(z));
  check(`seed ${seed}: every row in the source is a kind there is, somewhere`, !bad.length, JSON.stringify(bad));
}

const SEED = -1;   // a city of this test's own
PLACED_PROPS[SEED] = {
  add: [['hydrant', 5, 6, 270], ['fence', 0, 0, 90, 4.8], ['mailbox', 1, 2, 0], ['newsbox', 3, 2, 0, 1], ['cafe', 9, 2, 15, 'riverwalkRed']],
  gone: [['mailbox', 10.12, 20], ['newsbox', 30, 30], ['hydrant', 7, 7]],
};
const placed = createPlacedProps(SEED, () => 0.36);
const street = placed.settle(STREET_KINDS, [
  { kind: 'mailbox', x: 10.1234, z: 20.0001 }, { kind: 'mailbox', x: 40, z: 20 },
  { kind: 'newsbox', x: 30, z: 30 }, { kind: 'newsbox', x: 31, z: 30 },
].map((p) => ({ ...p, paved: true, floor: () => 0.36 })));
const wet = placed.settle(['hydrant'], [{ x: 7, z: 7, nx: 1, nz: 0 }, { x: 10.12, z: 20, nx: 1, nz: 0 }]);
const runs = placed.settle(['fence'], [{ name: 'a', x0: 20, z0: 0, x1: 24, z1: 0, y: 0.36 }]);
check('what is gone is gone and the rest stands, new ones last',
  street.map((p) => `${p.kind}@${p.x}`).join() === 'mailbox@40,newsbox@31,mailbox@1,newsbox@3,cafe@9' && wet.length === 2 && placed.dropped.length === 3,
  street.map((p) => `${p.kind}@${p.x}`).join());
check('a box keeps its colour when the one before it goes', street[1].coat === 1);
check('a hydrant faces the way it is turned', wet[1].nx === 0 && wet[1].nz === 1);
check('a fence turned 90 runs along z', runs[1].x0 === 0 && runs[1].x1 === 0 && runs[1].z1 - runs[1].z0 === 4.8);
check('a kind switched off has none put down', placed.settle(['hydrant'], [], false).length === 0);

{
  const east = (x) => x > 10;
  const at = kerbSpot(east, 9.2, 3);
  check('dropped by the kerb, it stands at the kerb and faces the road', Math.abs(at.x - (10 - KERB_IN)) < 1e-4 && Math.abs(at.z - 3) < 1e-4 && at.degrees === 0, JSON.stringify(at));
  const over = kerbSpot(east, 10.6, 3);
  check('dropped just over the kerb, it comes back to it', Math.abs(over.x - (10 - KERB_IN)) < 1e-4 && over.degrees === 0, JSON.stringify(over));
  check('dropped in the middle of a block, it stays there', kerbSpot(east, 4, 3) === null);
  check('...and still knows which way the kerb is', kerbSpot(east, 4, 3, 16)?.degrees === 0);
  // Every way a kerb can run, straight and round a bend: parallel to within the degree it is written in.
  const off = (a, b) => Math.abs(((a - b + 540) % 360) - 180);
  let worst = 0;
  for (let deg = 0; deg < 360; deg += 7) {
    const a = (deg * Math.PI) / 180;
    const [nx, nz] = [Math.cos(a), -Math.sin(a)];
    for (const road of [(x, z) => x * nx + z * nz > 12, (x, z) => Math.hypot(x, z) > 12]) {
      for (const r of [11.3, 12.5]) worst = Math.max(worst, off(kerbSpot(road, nx * r, nz * r)?.degrees ?? 180, deg));
    }
  }
  check('along a slanted or a curved kerb, it stands parallel to it', worst <= 1, `${worst} degrees off at most`);
}

const systems = {
  hydrants: [createHydrants(new THREE.Scene(), wet, { rng: makeRng(1), live: true }), 'list', placedPlan(['hydrant', 1, 1, 0])],
  fences: [createFences(runs), 'runs', placedPlan(['fence', 1, 1, 0, 3])],
  props: [createStreetProps(new THREE.Scene(), street, { rng: makeRng(1), live: true }), 'props', placedPlan(['cart', 1, 1, 0], () => 0.36)],
};
for (const [name, [set, key, plan]] of Object.entries(systems)) {
  const list = set[key];
  const before = [...list];
  const children = set.group.children.length;
  const added = set.add(plan);
  const grew = list.length === before.length + 1 && added.holder.parent === set.group;
  set.take(added);
  set.drop?.(added);
  check(`${name}: one more, and gone again`, grew && list.length === before.length && set.group.children.length === children);
  set.take(before[0]);
  const out = !list.includes(before[0]) && !before[0].holder.parent;
  set.put(before[0]);
  check(`${name}: one taken away and put back`, out && list.includes(before[0]) && before[0].holder.parent === set.group);
}
{
  // Down, sprayed, and stood up again for the editor.
  const [set] = systems.props;
  const prop = set.props.find((p) => p.kind === 'cafe');
  set.smash(prop, { yaw: 0, v: 12, x: 0, z: 0 });
  set.settle(1);
  const fell = prop.state !== 'standing';
  set.restore();
  check('a prop knocked over stands again on restore', fell && prop.state === 'standing' && prop.body.quaternion.angleTo(prop.base) < 1e-6);
  let bench = null;
  const parks = createStreetProps(new THREE.Scene(), [{ kind: 'bench', x: 1, z: 1, turn: 0, paved: true, floor: () => 0.36, standIn: (up) => { bench = up; } }], { rng: makeRng(1) });
  const [b] = parks.props;
  parks.take(b);
  const folded = bench === false && !parks.benchUp(1, 1);
  parks.put(b);
  check('a park\'s bench is folded out of the parks\' mesh and back, and nobody sits on it meanwhile', folded && bench === true && parks.benchUp(1, 1));
}

console.log(`\n${passed}/${passed + failed} checks passed`);
process.exit(failed ? 1 : 0);
