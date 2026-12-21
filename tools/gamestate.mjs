/**
 * What free driving stands on that the Swift side cannot work out, because it comes off the built
 * city's meshes (docs/native.md, slice 3): written to `native/RocketRides/Data/game.json`.
 *
 *   NODE_PATH=$HOME/Code/draw-ui/node_modules node tools/gamestate.mjs [--url http://localhost:5199]
 *     [--seed 71624] [--out native/RocketRides/Data/game.json]
 *
 * - `boxes`: the collider's boxes exactly as main.js hands them to `createFreeDrive`
 *   (`buildingBoxes(buildHeightField(city.mesh, dome, garage, burger, graveyard, roadside, vet),
 *   { minH: 1.2 })` and then `skateSolids(props.skatepark)`), read off the running game
 *   (`__taxi.freeDrive.collider.boxes`) so that nothing about main.js's build order is copied here.
 * - `capsules`: the cruiser parked at the donut shop (main.js `copCapsule`), from the same
 *   `createBuildings(makeRng(seed + 22), layout).donut.carRect` main.js reads, built headless.
 * - `posts`: empty. The big trees' trunks are posts only under `?treesway=classic`.
 * - `edges`: the road network's edges as the collider reads them (`a`, `b`, `halfWidth`), which
 *   `Data/sim.json`'s reader does not keep.
 * - `edge`: the constants the rim of the island is built from (city/grid.js, city/ground.js).
 * - `probes`: the web collider's own `distance` at a scatter of points, off the running game. This
 *   tool rebuilds the collider under node from what it just wrote and fails if the two disagree; the
 *   Swift side checks itself against the same numbers (`tools/freetrace`, `--probes`).
 */
import { writeFileSync } from 'node:fs';
import { makeRng } from '../src/util/rng.js';
import { createLayout } from '../src/city/layout.js';
import { createBuildings } from '../src/city/buildings.js';
import { cityNetwork } from '../src/city/roadnet.js';
import { createCollider, EDGE_REACH } from '../src/game/freedrive.js';
import { SLAB_MARGIN, lineX, lineZ, GRID_I, GRID_J } from '../src/city/grid.js';
import { EDGE_FADE } from '../src/city/ground.js';
import * as THREE from 'three';
import { createDrawbridge } from '../src/game/drawbridge.js';
import { openGame } from './rrsc.mjs';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};
const seed = Number(arg('seed', '71624'));
const base = arg('url', 'http://localhost:5199');
const out = arg('out', 'native/RocketRides/Data/game.json');

// main.js `copCapsule`, `COP_CAPSULE_R`.
const COP_CAPSULE_R = 1.0;
function copCapsule(r) {
  if (!r) return null;
  const cx = (r.x0 + r.x1) / 2;
  const cz = (r.z0 + r.z1) / 2;
  const alongX = r.x1 - r.x0 > r.z1 - r.z0;
  const half = Math.max(0, (alongX ? r.x1 - r.x0 : r.z1 - r.z0) / 2 - 0.4 - COP_CAPSULE_R);
  return alongX
    ? { ax: cx - half, az: cz, bx: cx + half, bz: cz, r: COP_CAPSULE_R }
    : { ax: cx, az: cz - half, bx: cx, bz: cz + half, r: COP_CAPSULE_R };
}

const layout = createLayout(makeRng(seed));
const city = createBuildings(makeRng(seed + 22), layout);
createLayout(makeRng(seed));   // not pure: put this city's network back (CLAUDE.md)
const net = cityNetwork();
const capsule = copCapsule(city.donut?.carRect);
const capsules = capsule ? [capsule] : [];

// The drawbridge as free driving meets it (`arms`, `laneIds`, the stunt's hinges and window): the
// part of game/drawbridge.js that stands still. Its cycle is the drawbridge's own port.
const bridge = createDrawbridge(new THREE.Scene(), makeRng(seed + 66));
const drawbridge = bridge ? {
  arms: bridge.arms,
  laneIds: bridge.laneIds,
  leafLen: bridge.stunt.leafLen,
  window: bridge.stunt.window,
  hinges: bridge.laneIds.map((id) => { const h = bridge.stunt.hingeFor(id); return { z: h.z, dir: h.dir }; }),
} : null;

// The scatter the probes are taken at: a lattice over the island and its fog reach, off the round
// numbers so that few of them sit exactly on a seam.
const pts = [];
const x0 = lineX(0) - EDGE_REACH - 4;
const x1 = lineX(GRID_I) + EDGE_REACH + 4;
const z0 = lineZ(0) - EDGE_REACH - 4;
const z1 = lineZ(GRID_J) + EDGE_REACH + 4;
for (let x = x0 + 0.37; x < x1; x += 3.13) for (let z = z0 + 0.61; z < z1; z += 2.71) pts.push([x, z]);

// A real run on a touch-less desktop page: `?dev` goes past the title, `steer=free` asks for the
// stick whatever the saved setting says. The drawbridge's gate is part of the live collider, so the
// probes are read on the first frames, with the bridge down.
const query = `?seed=${seed}&run=${seed}&dev&steer=free&fixedstep&seedrandom=1&governor=off&holiday=off`;
const { browser, page } = await openGame({ base, query, width: 852, height: 393, dpr: 1, adapter: arg('adapter', 'swiftshader') });
await page.waitForFunction(() => window.__taxi?.freeDrive?.collider, null, { timeout: 240000 });
const web = await page.evaluate((points) => {
  const c = window.__taxi.freeDrive.collider;
  return {
    boxes: c.boxes.map((b) => ({ cx: b.cx, cz: b.cz, hx: b.hx, hz: b.hz })),
    edgeReach: c.edgeReach,
    tune: { ...window.__taxi.freeDrive.tune },
    probes: points.map(([x, z]) => [x, z, c.distance(x, z)]),
    kinds: points.slice(0, 400).map(([x, z]) => c.wallKind(x, z)),
  };
}, pts);
await browser.close();

// The same collider under node, off what is about to be written.
const mine = createCollider(net, web.boxes, () => web.tune.wallSmooth, { edgeReach: web.edgeReach, capsules });
let worst = 0;
let at = null;
for (const [x, z, d] of web.probes) {
  const e = Math.abs(mine.distance(x, z) - d);
  if (e > worst) { worst = e; at = [x, z]; }
}
if (worst > 1e-9) {
  console.error(`gamestate: the baked collider is not the game's: off by ${worst} at ${at}`);
  process.exit(1);
}

const state = {
  seed,
  boxes: web.boxes,
  posts: [],
  capsules,
  edges: net.edges.map((e) => ({ a: e.a, b: e.b, halfWidth: e.halfWidth })),
  drawbridge,
  edge: { SLAB_MARGIN, EDGE_FADE, EDGE_REACH, edgeReach: web.edgeReach },
  probes: web.probes,
  kinds: web.kinds,
};
writeFileSync(out, JSON.stringify(state));
console.log(`${out}: ${state.boxes.length} boxes, ${capsules.length} capsule, ${state.edges.length} edges, `
  + `${state.probes.length} probes agreeing with the game to ${worst.toExponential(1)}`);
