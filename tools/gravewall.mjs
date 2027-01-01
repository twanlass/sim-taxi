/**
 * The graveyard's wall comes down where it is hit, corners and all (city/graveyard.js `createWall`).
 *
 *   node tools/gravewall.mjs
 */
import { createGraveyard } from '../src/city/graveyard.js';
import { createLayout } from '../src/city/layout.js';
import { createCollider } from '../src/game/freedrive.js';
import { makeRng } from '../src/util/rng.js';

let passed = 0;
let failed = 0;
const check = (name, ok, detail = '') => {
  if (ok) passed += 1; else failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};

const R = 1.1;
const layout = createLayout(makeRng(296));
const { wall } = createGraveyard(layout.graveyardBlock, makeRng(296 + 131));
const collider = createCollider(undefined, [], undefined, { breakables: wall });
const corners = wall.chunks.filter((c) => c.corner);
const midX = (wall.bounds.x0 + wall.bounds.x1) / 2;
const midZ = (wall.bounds.z0 + wall.bounds.z1) / 2;
check('the four corners are lengths of the wall', corners.length === 4);

/** Drive a body straight at (x, z) along (dx, dz), breaking what it meets: how many hits, and the least room after one. */
function drive(x, z, dx, dz) {
  let hits = 0;
  let tight = Infinity;
  let pieces = [];
  for (let s = -5; s < 4; s += 0.1) {
    const [px, pz] = [x + dx * s, z + dz * s];
    const at = collider.breakableAt(px, pz, R);
    if (at) { hits += 1; pieces = pieces.concat(wall.smash(at.chunk, { x: px, z: pz, dx, dz, r: R })); }
    if (hits) tight = Math.min(tight, collider.breakableAt(px, pz, R)?.d ?? R);
  }
  return { hits, tight, pieces };
}
for (const c of corners) {
  wall.restore();
  const [sx, sz] = [Math.sign(midX - c.cx), Math.sign(midZ - c.cz)];
  const { hits, tight, pieces } = drive(c.cx, c.cz, sx * Math.SQRT1_2, sz * Math.SQRT1_2);
  check(`cut across the corner at ${c.cx.toFixed(1)}, ${c.cz.toFixed(1)}: one hit, and through`,
    hits === 1 && tight >= R && !c.alive && pieces.some((p) => p.alongX) && pieces.some((p) => !p.alongX), `${hits} hits, ${pieces.length} pieces`);
  const others = corners.filter((o) => o !== c);
  check('...and the other three stand', others.every((o) => o.alive && !o.stump));
}
{
  wall.restore();
  const [c] = corners;
  const sx = Math.sign(midX - c.cx);
  const { hits } = drive(c.cx + sx * 4, c.cz, 0, Math.sign(midZ - c.cz));
  check('through the wall 4 units along, the corner stands whole', hits === 1 && c.alive && !c.stump, `${hits} hits`);
  wall.restore();
  drive(c.cx + sx * 1.2, c.cz, 0, Math.sign(midZ - c.cz));
  check('through it right beside the corner, the corner goes too', !c.alive);
}
wall.restore();
check('Play again stands it all up', wall.chunks.every((c) => c.alive && !c.stump));

console.log(`\n${passed}/${passed + failed} checks passed`);
process.exit(failed ? 1 : 0);
