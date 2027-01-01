/**
 * Edit mode's collision view (game/collisionview.js) paints what the collider says, on the real city: the tiles it leaves
 * out as empty are empty, and what it paints is solid.
 *
 *   node tools/collisionview.mjs
 */
import { createLayout } from '../src/city/layout.js';
import { createCollider } from '../src/game/freedrive.js';
import { KINDS, TILE, paintTile } from '../src/game/collisionview.js';
import { makeRng } from '../src/util/rng.js';

let passed = 0;
let failed = 0;
const check = (name, ok, detail = '') => {
  if (ok) passed += 1; else failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};

const R = 1.1;
const layout = createLayout(makeRng(296));
const boxes = layout.filter((b) => b.type === 'built' && b.bounds).map(({ bounds: { x0, x1, z0, z1 } }) => (
  { cx: (x0 + x1) / 2, cz: (z0 + z1) / 2, hx: (x1 - x0) / 2 - 2, hz: (z1 - z0) / 2 - 2 }));
const collider = createCollider(undefined, boxes, undefined, { posts: [{ x: 0, z: 0, r: 0.3 }], capsules: [{ ax: 4, az: 0, bx: 6, bz: 0, r: 1 }, { ax: 30, az: 30, bx: 31, bz: 30, r: 0.5, wall: true }] });
let missed = 0;
let wrong = 0;
let read = 0;
let blank = 0;
const t0 = performance.now();
for (let z = -72; z < 72; z += TILE) {
  for (let x = -72; x < 72; x += TILE) {
    const data = paintTile(collider, x, z, R);
    const side = data && Math.sqrt(data.length / 4);
    if (!data) blank += 1;
    for (let k = 0; k < 60; k++) {
      const [u, v] = [((k * 0.618) % 1), ((k * 0.414 + 0.1) % 1)];
      const d = collider.distance(x + u * TILE, z + v * TILE);
      if (Math.abs(d) < 0.3) continue;   // within a cell of the line
      read += 1;
      if (!data) { if (d < R) missed += 1; continue; }
      const alpha = data[(Math.floor(v * side) * side + Math.floor(u * side)) * 4 + 3];
      if (d < 0 ? alpha < 50 : alpha && Math.abs(d - R) > 0.3) wrong += 1;
    }
  }
}
check('a tile left out has nothing solid in it', missed === 0, `${missed} solid points in ${blank} blank tiles`);
check('what is solid is painted and what is open is not', wrong === 0 && read > 5000, `${wrong} of ${read} points wrong, ${(performance.now() - t0).toFixed(0)} ms`);
const kinds = new Set();
for (let z = -72; z < 72; z += 1.5) for (let x = -72; x < 72; x += 1.5) if (collider.distance(x, z) < 0) kinds.add(collider.wallKind(x, z));
check('every kind of wall there is has a colour', [...kinds].every((k) => KINDS[k]), [...kinds].join());

console.log(`\n${passed}/${passed + failed} checks passed`);
process.exit(failed ? 1 : 0);
