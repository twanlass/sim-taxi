/**
 * The rooftop pigeons (city/pigeonloft.js, game/pigeonkeeper.js): which cities get a loft, that it
 * stands on its roof clear of everything else there, and that the flock always comes home. Real
 * cities, headless.
 *
 *   node tools/pigeons.mjs [cities]
 */
import { nativeLayout } from './nativelayout.mjs';
import { NATIVE_CITY } from './nativecity.mjs';
import { createBuildings } from '../src/city/buildings.js';
import { createLayout } from '../src/city/layout.js';
import { createPigeonLoft, loftPerches } from '../src/city/pigeonloft.js';
import { createPigeonKeeper, PIGEONS } from '../src/game/pigeonkeeper.js';
import { makeRng } from '../src/util/rng.js';

const cities = Number(process.argv[2] ?? 30);
let passed = 0;
let total = 0;
const check = (name, ok, detail = '') => {
  total += 1;
  if (ok) passed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` (${detail})` : ''}`);
};

const overlap = (a, b) => a.x0 < b.x1 && a.x1 > b.x0 && a.z0 < b.z1 && a.z1 > b.z0;
/** Anything of the building's own standing more than 2.6 over the loft's deck: only a tank is that tall. */
const towerOver = (mesh, { bounds: b, y }) => {
  const p = mesh.geometry.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const z = p.getZ(i);
    if (p.getY(i) > y + 2.6 && x > b.x0 && x < b.x1 && z > b.z0 && z < b.z1) return true;
  }
  return false;
};
let lofts = 0;
let shared = 0;
let fouled = 0;
let off = 0;
let app = false;
let tanks = 0;
let left = 0;
const flown = [];
for (let n = 0; n < cities; n++) {
  const seed = n === 0 ? NATIVE_CITY : n;
  const city = createBuildings(makeRng(seed + 22), n === 0 ? nativeLayout(seed) : createLayout(makeRng(seed)));
  const site = city.loft;
  if (!site) continue;
  lofts += 1;
  if (n === 0) app = true;
  const at = (o) => o && Math.abs(o.x - site.anchor.x) < 0.01 && Math.abs(o.z - site.anchor.z) < 0.01;
  if ([city.pad, city.crane?.anchor, ...city.billboards.map((b) => b.anchor)].some(at)) shared += 1;
  const { solid, perches } = loftPerches(site);
  // The tank's pieces are disposed as they come out of the building's parts, which is before the merge.
  if (site.cleared.length) tanks += 1;
  if (site.cleared.length && site.cleared.length !== 7) left += 1;
  if (towerOver(city.mesh, site)) left += 1;
  const k = { x0: site.keeper.x - 0.4, x1: site.keeper.x + 0.4, z0: site.keeper.z - 0.4, z1: site.keeper.z + 0.4 };
  if (site.keep.some((o) => overlap(o, solid) || overlap(o, k)) || overlap(solid, k)) fouled += 1;
  const on = (r) => r.x0 >= site.bounds.x0 && r.x1 <= site.bounds.x1 && r.z0 >= site.bounds.z0 && r.z1 <= site.bounds.z1;
  if (!on(solid) || !on(k) || perches.some((p) => p.y <= site.y)) off += 1;
  if (flown.length < 8) { createPigeonLoft(site); flown.push({ site, keeper: createPigeonKeeper(site, makeRng(seed)) }); }
}
check('most cities have a loft', lofts >= cities * 0.8, `${lofts} of ${cities}`);
check('the app\'s city has one', app);
check('never on the helipad\'s roof, the crane\'s or a billboard\'s', shared === 0);
check('the shed and the keeper stand clear of the roof\'s furniture and each other', fouled === 0);
check('both stand on the roof', off === 0);
check('no water tower shares it', left === 0, `${tanks} taken down`);

// Five minutes of each: a flight a minute or so, and every bird back on the roof after it.
let fastest = 0;
let low = 0;
let through = 0;
let strayed = 0;
let far = 0;
let nan = 0;
let fewest = Infinity;
let shadowed = 0;
for (const { site, keeper } of flown) {
  const was = keeper.birds.map((b) => ({ x: b.x, y: b.y, z: b.z }));
  for (let i = 0; i < 60 * 300; i++) {
    keeper.update(1 / 60);
    const down = keeper.state.mode === 'down';
    keeper.birds.forEach((b, n) => {
      const w = was[n];
      fastest = Math.max(fastest, Math.hypot(b.x - w.x, b.y - w.y, b.z - w.z) * 60);
      w.x = b.x; w.y = b.y; w.z = b.z;
      if (!Number.isFinite(b.x + b.y + b.z + b.yaw + b.roll + b.pitch)) nan += 1;
      if (b.y < site.y - 0.01) low += 1;
      far = Math.max(far, Math.hypot(b.x - site.centre.x, b.z - site.centre.z));
      const d = Math.hypot(b.x - site.keeper.x, b.z - site.keeper.z);
      if (d < 0.45 && b.y < site.y + 2.6) through += 1;
      const out = b.x < site.bounds.x0 || b.x > site.bounds.x1 || b.z < site.bounds.z0 || b.z > site.bounds.z1;
      if (down && out) strayed += 1;
    });
    if (keeper.meshes[0].castShadow && keeper.birds.some((b) => b.y > b.hy + 0.95)) shadowed += 1;
  }
  fewest = Math.min(fewest, keeper.state.flights);
}
check('every pose is a number', nan === 0);
check('they fly about once a minute', fewest >= 4, `fewest ${fewest} in five minutes`);
check('no bird jumps', fastest < 20, `fastest ${fastest.toFixed(1)} u/s`);
check('none goes through the roof', low === 0);
check('none flies through the keeper', through === 0, `${through} bird-frames`);
check('all of them are on the roof between flights', strayed === 0);
check('the laps stay over the block', far < 9, `${far.toFixed(1)} units out at most`);
check('no shadows from the air', shadowed === 0);
check(`a flock is ${PIGEONS}`, flown.every((f) => f.keeper.birds.length === PIGEONS));

console.log(`${passed}/${total} checks passed`);
process.exit(passed === total ? 0 : 1);
