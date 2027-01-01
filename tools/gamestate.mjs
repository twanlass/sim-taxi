/**
 * What free driving stands on that the Swift side cannot work out, because it comes off the built
 * city's meshes (docs/native.md, slice 3): written to `native/RocketRides/Data/game.json`.
 *
 *   NODE_PATH=$HOME/Code/draw-ui/node_modules node tools/gamestate.mjs [--url http://localhost:5199]
 *     [--seed 296] [--out native/RocketRides/Data/game.json]
 *
 * - `boxes`: the collider's boxes exactly as main.js hands them to `createFreeDrive`
 *   (`buildingBoxes(buildHeightField(city.mesh, dome, garage, burger, graveyard, roadside, vet),
 *   { minH: 1.2 })`; the
 *   skate park's `skateSolids` only under `?skateride=classic`, the park being ridden), read off the running game
 *   (`__taxi.freeDrive.collider.boxes`) so that nothing about main.js's build order is copied here.
 * - `capsules`: the drawbridge's pillars and their ramps (`drawbridgeWalls`), and the cruiser parked at the donut shop (main.js `copCapsule`), from the same
 *   `createBuildings(makeRng(seed + 22), layout).donut.carRect` main.js reads, built headless.
 * - `rampTrucks`: the parked ramp trucks (game/ramptruck.js), read off the running game, which plans them
 *   on what its camera can see. Their capsules are in `capsules`, each with its place here as `rig`.
 * - `posts`: empty. The big trees' trunks are posts only under `?treesway=classic`.
 * - `nudgePosts`: the L train's columns, which free driving steers round (main.js `nudgePosts`,
 *   game/freedrive.js `nudgeRoundPosts`), off `planLTrain` — pure, it reads only the grid.
 * - `edges`: the road network's edges as the collider reads them (`a`, `b`, `halfWidth`), which
 *   `Data/sim.json`'s reader does not keep.
 * - `edge`: the constants the rim of the island is built from (city/grid.js, city/ground.js).
 * - `probes`: the web collider's own `distance` at a scatter of points, off the running game. This
 *   tool rebuilds the collider under node from what it just wrote and fails if the two disagree; the
 *   Swift side checks itself against the same numbers (`tools/freetrace`, `--probes`).
 * - `graveWall`: the graveyard's breakable wall (city/graveyard.js `WALL_SMASH`), read off the
 *   running game (`__taxi.graveWall`): each length's collision box and its two vertex ranges in the
 *   baked `graveyard-wall` mesh, each headstone's, the statue's and the two gates' range in
 *   `graveyard-stones` (and a gate's lanterns' in `graveyard-glow`), the graffiti on the wall with
 *   its range in `graffiti`, the wall's measurements and colours. The collider's boxes already hold
 *   the lot's corner piers (`lotSolids`; the gates go over like the stones); the lengths are
 *   `breakables`, so the node rebuild below takes them too.
 */
import { NATIVE_CITY } from './nativecity.mjs';
import { writeFileSync } from 'node:fs';
import { makeRng } from '../src/util/rng.js';
import { nativeLayout } from './nativelayout.mjs';
import { createBuildings } from '../src/city/buildings.js';
import { cityNetwork } from '../src/city/roadnet.js';
import { createCollider, pieces, EDGE_REACH } from '../src/game/freedrive.js';
import { SLAB_MARGIN, lineX, lineZ, GRID_I, GRID_J } from '../src/city/grid.js';
import { EDGE_FADE } from '../src/city/ground.js';
import * as THREE from 'three';
import { createDrawbridge, drawbridgeWalls } from '../src/game/drawbridge.js';
import { rampTruckRigs, rampTruckLaunches } from '../src/game/ramptruck.js';
import { openGame, NOT_PORTED } from './rrsc.mjs';
import { WALL_DIMS } from '../src/city/graveyard.js';
import { PALETTE } from '../src/palette.js';
import { planLTrain, LTRAIN_DIMENSIONS } from '../src/game/ltrain.js';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};
const seed = Number(arg('seed', NATIVE_CITY));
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

const layout = nativeLayout(seed);
const city = createBuildings(makeRng(seed + 22), layout);
nativeLayout(seed);   // not pure: put this city's network back (CLAUDE.md)
const net = cityNetwork();
const capsule = copCapsule(city.donut?.carRect);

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

const nudgePosts = (() => {
  const plan = planLTrain();
  return plan ? plan.columns.map((a) => plan.world(a)).map((c) => ({ x: c.x, z: c.z, r: LTRAIN_DIMENSIONS.COLUMN_W / 2 })) : [];
})();
// One corridor a street, and a chain of short ones down an arc of the Y or the V.
const edges = net.edges.flatMap((e) => pieces(e.curve).map(({ p, q }) => (
  { ax: p.x, az: p.z, bx: q.x, bz: q.z, halfWidth: e.halfWidth })));
// What needs no page, alone: what tools/nativestale.mjs holds against the committed file.
if (process.argv.includes('--headless')) {
  writeFileSync(out, JSON.stringify({ seed, nudgePosts, edges, drawbridge, edge: { SLAB_MARGIN, EDGE_FADE, EDGE_REACH } }));
  process.exit(0);
}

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
const query = `?seed=${seed}&run=${seed}&dev&steer=free&fixedstep&seedrandom=1&governor=off&holiday=off&people=classic${NOT_PORTED}`;
const { browser, page } = await openGame({ base, query, width: 852, height: 393, dpr: 1, adapter: arg('adapter', 'swiftshader') });
await page.waitForFunction(() => window.__taxi?.freeDrive?.collider, null, { timeout: 240000 });
const web = await page.evaluate((points) => {
  const c = window.__taxi.freeDrive.collider;
  return {
    ramps: window.__taxi.rampTrucks.plan.map((p) => ({ lane: p.lane.id, x: p.x, z: p.z, dx: p.dx, dz: p.dz, laneOff: p.laneOff,
      window: p.window, capsule: { ...p.capsule, open: undefined } })),
    boxes: c.boxes.map((b) => ({ cx: b.cx, cz: b.cz, hx: b.hx, hz: b.hz })),
    edgeReach: c.edgeReach,
    tune: { ...window.__taxi.freeDrive.tune },
    probes: points.map(([x, z]) => [x, z, c.distance(x, z)]),
    kinds: points.slice(0, 400).map(([x, z]) => c.wallKind(x, z)),
    graveWall: (() => {
      const g = window.__taxi.graveWall;
      if (!g) return null;
      const scene = window.__taxi.scene;
      const count = (name) => scene.getObjectByName(name)?.geometry.attributes.position.count ?? 0;
      const graffiti = scene.getObjectByName('graffiti');
      const sites = graffiti?.userData.sites ?? [];
      return {
        chunks: g.chunks.map((c) => ({ cx: c.cx, cz: c.cz, hx: c.hx, hz: c.hz, alongX: c.alongX, nx: c.nx, nz: c.nz,
          pier: Boolean(c.pier), wallRange: c.wallRange, copeRange: c.copeRange })),
        markers: g.markers.map((s) => ({ x: s.x, z: s.z, r: s.r, floor: s.floor, height: s.height, kind: s.kind, range: s.range,
          glowRange: s.glowRange ?? null })),
        graffiti: sites.map((s, k) => ({ s, k })).filter(({ s }) => s.kind === 'grave').map(({ s, k }) => ({
          x: s.x, z: s.z, nx: s.nx, nz: s.nz, tx: s.tx, tz: s.tz, w: s.w, range: graffiti.userData.ranges[k] })),
        vertices: { wall: count('graveyard-wall'), stones: count('graveyard-stones'), graffiti: count('graffiti'),
          glow: count('graveyard-glow') },
      };
    })(),
  };
}, pts);
await browser.close();

// main.js's order: the cruiser, the ramp trucks (`rig` is each one's place in `rampTrucks`), the drawbridge.
const capsules = [...(capsule ? [capsule] : []), ...web.ramps.map((p, rig) => ({ ...p.capsule, rig })), ...drawbridgeWalls()];
// The parked ramp trucks (game/ramptruck.js): what free driving launches off, and the lane traffic goes round one in.
const rigs = rampTruckRigs(web.ramps.map((p) => ({ lane: { id: p.lane } })));
const rampTrucks = rampTruckLaunches(web.ramps).map((p, k) => ({ ...p, capsule: undefined, ...rigs[k] }));

// The same collider under node, off what is about to be written.
const breakables = web.graveWall ? {
  chunks: web.graveWall.chunks.map((c) => ({ ...c, alive: true })),
  bounds: {
    x0: Math.min(...web.graveWall.chunks.map((c) => c.cx - c.hx)), x1: Math.max(...web.graveWall.chunks.map((c) => c.cx + c.hx)),
    z0: Math.min(...web.graveWall.chunks.map((c) => c.cz - c.hz)), z1: Math.max(...web.graveWall.chunks.map((c) => c.cz + c.hz)),
  },
} : null;
const mine = createCollider(net, web.boxes, () => web.tune.wallSmooth, { edgeReach: web.edgeReach, capsules, breakables });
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
  nudgePosts,
  capsules,
  rampTrucks,
  edges,
  drawbridge,
  edge: { SLAB_MARGIN, EDGE_FADE, EDGE_REACH, edgeReach: web.edgeReach },
  probes: web.probes,
  kinds: web.kinds,
  graveWall: web.graveWall ? {
    ...web.graveWall,
    dims: WALL_DIMS,
    colors: Object.fromEntries(['graveWall', 'graveWallCap', 'graveStone', 'statueStone'].map((k) => [k, PALETTE[k]])),
  } : null,
};
writeFileSync(out, JSON.stringify(state));
console.log(`${out}: ${state.boxes.length} boxes, ${capsules.length} capsule, ${state.edges.length} edges, `
  + `${state.graveWall ? `${state.graveWall.chunks.length} wall lengths, ${state.graveWall.markers.length} markers, ` : ''}`
  + `${state.probes.length} probes agreeing with the game to ${worst.toExponential(1)}`);
