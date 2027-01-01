/**
 * What the fare board needs to know about the standing city, for the native port (docs/native.md,
 * slice 4). Modelled on tools/simstate.mjs, which bakes the road network the same way.
 *
 *   NODE_PATH=$HOME/Code/draw-ui/node_modules node tools/farestate.mjs \
 *     [--seed 296] [--url http://localhost:5199] [--out native/RocketRides/Data/fares.json]
 *
 * Two halves:
 *
 * - **Headless (node):** the layout's facts the board asks `city/grid.js` for (which blocks are
 *   park, the parkway's middle junction) and the constants the fare modules derive from geometry
 *   (the crystal's lift, the tap rectangle, the taxi's door) — numbers Swift would otherwise have to
 *   re-derive from mesh builders it does not port.
 * - **The real game (Playwright, a dev server):** the sightline height field `cornerSeen` reads
 *   (game/sightline.js; main.js builds it from the towers, the props, the depot, the burger joint,
 *   the graveyard, the gas station, the vet, the donut sign and the billboards — more than a node
 *   script can build without becoming a second main.js) and the three tappable buildings' boxes
 *   (`setTapSites`). The field is read back cell by cell through `heightAt`, with its origin and
 *   size taken from the gloss uniforms that `setGlossCity` fills from the same field.
 *
 * Both tables the board actually consults (`cornerSeen`, `onTapSite` for every junction) are asked of
 * the live game too and written beside the raw data; the tool then replays them in node off what it
 * baked and fails if any corner disagrees. `tools/faretrace.mjs` and the Swift side read this file.
 */
import { NATIVE_CITY } from './nativecity.mjs';
import { writeFileSync } from 'node:fs';
import { nativeLayout } from './nativelayout.mjs';
import {
  GRID_I, GRID_J, isParkBlock, isParkwayMid, isRiverBlock,
} from '../src/city/grid.js';
import { KERB_H } from '../src/city/ground.js';
import { RING_R, RING_Y } from '../src/geometry/targetring.js';
import { PASSENGER_HIT } from '../src/geometry/marker.js';
import { MARKER_BASE, CRYSTAL_TOP } from '../src/game/faremarker.js';
import {
  DIAMOND_HALF_H, MARKER_CLEARANCE, BOUNCE_HEIGHT, MARKER_SHAPE, PIE_SLICES,
} from '../src/geometry/diamond.js';
import { ROCK_ANGLE, ROCK_RATE } from '../src/geometry/questionmark.js';
import { taxiDoorPoint } from '../src/geometry/taxi.js';
import { RIGHT, VIEW_UP, VIEW_DIR, BILLBOARD } from '../src/game/camera.js';
import { SKYLINE_CEILING } from '../src/city/buildings.js';
import { LUGGAGE_ODDS, LUGGAGE_COLORS } from '../src/geometry/luggage.js';
import { PALETTE } from '../src/palette.js';
import { cornerSeen, onTapSite, setTapSites } from '../src/game/fares.js';
import { setHeightField } from '../src/game/sightline.js';
import { createRequire } from 'node:module';
import { NOT_PORTED } from './rrsc.mjs';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};
const seed = Number(arg('seed', NATIVE_CITY));
const heightsNonZero = (b64) => Buffer.from(b64, 'base64').some((v) => v !== 0);
const base = arg('url', 'http://localhost:5199');
const out = arg('out', 'native/RocketRides/Data/fares.json');

const door0 = taxiDoorPoint({ x: 0, z: 0, yaw: 0 }, 1, 0);
const consts = {
  KERB_H, RING_R, RING_Y, PASSENGER_HIT, SKYLINE_CEILING,
  MARKER_BASE, CRYSTAL_TOP, DIAMOND_HALF_H, MARKER_CLEARANCE, BOUNCE_HEIGHT, MARKER_SHAPE, PIE_SLICES,
  ROCK_ANGLE, ROCK_RATE,
  // geometry/taxi.js `taxiDoorPoint`: the rear door's middle in car-local x, and the flank's z.
  DOOR_LOCAL_X: door0.x, DOOR_FLANK_Z: door0.z,
  RIGHT: [RIGHT.x, RIGHT.y, RIGHT.z], VIEW_UP: [VIEW_UP.x, VIEW_UP.y, VIEW_UP.z], VIEW_DIR: [VIEW_DIR.x, VIEW_DIR.y, VIEW_DIR.z],
  BILLBOARD: [BILLBOARD.x, BILLBOARD.y, BILLBOARD.z, BILLBOARD.w],
};
const paint = {
  LUGGAGE_ODDS, LUGGAGE_COLORS,
  palette: { urgency: PALETTE.urgency, vip: PALETTE.vip, parcel: PALETTE.parcel, roboGlow: PALETTE.roboGlow, routeLine: PALETTE.routeLine },
};
// What needs no page, alone: what tools/nativestale.mjs holds against the committed file.
if (process.argv.includes('--headless')) {
  writeFileSync(out, JSON.stringify({ seed, GRID_I, GRID_J, consts, ...paint }));
  process.exit(0);
}

// --- the real game -------------------------------------------------------------------------------
const query = `?seed=${seed}&run=${seed}&dev&matlite=on&msaa=off&ao=on&governor=off&fixedstep&seedrandom=1&holiday=off&people=classic${NOT_PORTED}`;
// Launched here rather than through rrsc.mjs's `openGame`, to watch the page's requests: a module
// the dev server has hot-updated since it started is imported as `/src/x.js?t=<stamp>`, and a
// bare `import('/src/x.js')` from here would then be a *second instance* with none of the game's
// state in it (an empty field reads as "every corner seen", which looks like a pass).
const { chromium } = createRequire(import.meta.url)('playwright');
const adapter = arg('adapter', 'hardware');
const browser = await chromium.launch({ args: adapter === 'hardware' ? ['--enable-unsafe-webgpu', '--enable-gpu']
  : ['--enable-unsafe-webgpu', '--use-webgpu-adapter=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 852, height: 393 }, deviceScaleFactor: 1 });
await page.addInitScript(() => { window.__gpuOffscreen = true; });
page.on('pageerror', (e) => console.error('[page]', e.message));
const loaded = new Map();
page.on('request', (r) => { const u = new URL(r.url()); if (!loaded.has(u.pathname)) loaded.set(u.pathname, u.pathname + u.search); });
await page.goto(base.replace(/\/$/, '') + '/' + query);
await page.waitForFunction(() => window.__taxi?.traffic, null, { timeout: 240000 });
const urls = Object.fromEntries(['/src/game/sightline.js', '/src/game/fares.js', '/src/util/geo.js'].map((p) => [p, loaded.get(p) ?? p]));
// The page's own three, for its Raycaster (the probe below asks three, not a copy of its maths).
urls.three = [...loaded.values()].find((u) => /\/\.vite\/deps\/three(\.module)?\.js/.test(u));
if (!urls.three) throw new Error('could not find the page\'s three module');
const live = await page.evaluate(async ({ GI, GJ, urls }) => {
  const sight = await import(urls['/src/game/sightline.js']);
  const fares = await import(urls['/src/game/fares.js']);
  const geo = await import(urls['/src/util/geo.js']);
  const box = geo.GLOSS_UNIFORMS.uGlossCityBox.value;
  const tex = geo.GLOSS_UNIFORMS.tGlossCity.value;
  const cell = 0.5;
  const nz = tex.image.width;      // `heights` is `ci * nz + cj`, so the texture is nz wide
  const nx = tex.image.height;
  const x0 = box.x;
  const z0 = box.y;
  const heights = new Float32Array(nx * nz);
  for (let ci = 0; ci < nx; ci++) {
    for (let cj = 0; cj < nz; cj++) heights[ci * nz + cj] = sight.heightAt(x0 + (ci + 0.5) * cell, z0 + (cj + 0.5) * cell);
  }
  // One past the edge on every side must read 0, or the origin and size above are not the field's.
  let outside = 0;
  for (let ci = -1; ci <= nx; ci++) {
    outside = Math.max(outside, sight.heightAt(x0 + (ci + 0.5) * cell, z0 - 0.25), sight.heightAt(x0 + (ci + 0.5) * cell, z0 + (nz + 0.5) * cell));
  }
  for (let cj = -1; cj <= nz; cj++) {
    outside = Math.max(outside, sight.heightAt(x0 - 0.25, z0 + (cj + 0.5) * cell), sight.heightAt(x0 + (nx + 0.5) * cell, z0 + (cj + 0.5) * cell));
  }
  const bytes = new Uint8Array(heights.buffer);
  let bin = '';
  for (let k = 0; k < bytes.length; k++) bin += String.fromCharCode(bytes[k]);
  // The tappable buildings, as main.js measures them (`new THREE.Box3().setFromObject(group)`).
  const boxes = [];
  let Box3 = null;
  window.__taxi.scene.traverse((o) => {
    if (!Box3 && o.geometry) { o.geometry.computeBoundingBox(); Box3 = o.geometry.boundingBox.constructor; }
  });
  // Per child, because the groups have grown since main.js measured them (lit panes, neon and the
  // turning signs are added or moved later): the node half below finds which children the
  // construction-time box held, by asking which set reproduces the game's own `onTapSite` table.
  for (const kind of ['depot', 'burger', 'gas']) {
    let done = false;
    window.__taxi.scene.traverse((o) => {
      if (done || o.userData?.pickable !== kind) return;
      done = true;
      boxes.push({ kind, kids: o.children.map((c) => {
        const b = new Box3().setFromObject(c);
        return { name: c.name || c.type, min: [b.min.x, b.min.y, b.min.z], max: [b.max.x, b.max.y, b.max.z] };
      }).filter((k) => Number.isFinite(k.min[0])) });
    });
  }
  // ...and their meshes, which is what the picker actually casts against (main.js L4912: the groups
  // themselves go to `createPicker`, and three walks every mesh under them). Each mesh's triangles
  // in its own space, in winding order (every one is FrontSide, so a ray only takes a face turned
  // toward it), under the mesh's name: the app places them with the kit node of that name, so the
  // door it raises and the burger it turns are hit where they are drawn.
  const tapMeshes = [];
  for (const kind of ['depot', 'burger', 'gas']) {
    let root = null;
    window.__taxi.scene.traverse((o) => { if (!root && o.userData?.pickable === kind) root = o; });
    root?.traverse((m) => {
      if (!m.isMesh || m.isInstancedMesh) return;
      if (m.material.side !== 0) throw new Error(`${m.name}: a tap mesh that is not FrontSide`);
      if (!m.name) throw new Error(`a ${kind} mesh with no name: the app finds its kit node by name`);
      const pos = m.geometry.attributes.position;
      const idx = m.geometry.index;
      const n = idx ? idx.count : pos.count;
      const tris = new Float32Array(n * 3);
      for (let k = 0; k < n; k++) {
        const v = idx ? idx.getX(k) : k;
        tris[k * 3] = pos.getX(v); tris[k * 3 + 1] = pos.getY(v); tris[k * 3 + 2] = pos.getZ(v);
      }
      const b = new Uint8Array(tris.buffer);
      let s = '';
      for (let k = 0; k < b.length; k++) s += String.fromCharCode(b[k]);
      tapMeshes.push({ kind, name: m.name, world: m.matrixWorld.elements.slice(), tris: btoa(s) });
    });
  }
  // A probe of the same, for the app to check its own cast against: rays down the game's view through
  // a grid over each building (one unit apart on the ground, at three heights), and what three's
  // Raycaster says each one hits first among the three groups — the kind and the hit's depth along
  // the view (`dot(point, look)`), or null for a ray that misses them all.
  const THREE = await import(urls.three);
  const look = new THREE.Vector3(1, 0.92, 1).normalize().negate();
  const groups = [];
  window.__taxi.scene.traverse((o) => { if (['depot', 'burger', 'gas'].includes(o.userData?.pickable)) groups.push(o); });
  const caster = new THREE.Raycaster();
  const kindOf = (o) => { for (let n = o; n; n = n.parent) if (n.userData?.pickable) return n.userData.pickable; return null; };
  const tapProbe = [];
  for (const g of groups) {
    const b = new THREE.Box3().setFromObject(g);
    for (let x = Math.floor(b.min.x) - 1; x <= b.max.x + 1; x += 1) {
      for (let z = Math.floor(b.min.z) - 1; z <= b.max.z + 1; z += 1) {
        for (const y of [0.3, (b.min.y + b.max.y) / 2, b.max.y - 0.3]) {
          const o = new THREE.Vector3(x + 0.37, y, z + 0.61).addScaledVector(look, -300);
          caster.set(o, look);
          const hit = caster.intersectObjects(groups, true)[0];
          tapProbe.push({ o: o.toArray(), kind: hit ? kindOf(hit.object) : null, depth: hit ? hit.point.dot(look) : null });
        }
      }
    }
  }
  const seen = [];
  const tap = [];
  for (let i = 0; i <= GI; i++) {
    seen.push([]); tap.push([]);
    for (let j = 0; j <= GJ; j++) { seen[i].push(fares.cornerSeen(i, j)); tap[i].push(fares.onTapSite(i, j)); }
  }
  return { field: { x0, z0, nx, nz, cell, heights: btoa(bin) }, outside, boxes, tapMeshes, tapProbe, seen, tap, seed: window.__taxi.seed };
}, { GI: GRID_I, GJ: GRID_J, urls });
await browser.close();
if (live.seed !== seed) throw new Error(`the page built city ${live.seed}, not ${seed}`);
if (!heightsNonZero(live.field.heights)) throw new Error('the field read back empty: not the game\'s module instance');
if (live.outside !== 0) throw new Error(`the field reads ${live.outside} outside the box the gloss uniforms give`);

// --- headless ------------------------------------------------------------------------------------
nativeLayout(seed);
const parkBlocks = [];
for (let bi = 0; bi < GRID_I; bi++) for (let bj = 0; bj < GRID_J; bj++) if (isParkBlock(bi, bj)) parkBlocks.push([bi, bj]);
let parkwayMid = null;
const riverBlocks = [];
for (let i = 0; i <= GRID_I; i++) for (let j = 0; j <= GRID_J; j++) if (isParkwayMid(i, j)) parkwayMid = { i, j };
for (let bi = 0; bi < GRID_I; bi++) for (let bj = 0; bj < GRID_J; bj++) if (isRiverBlock(bi, bj)) riverBlocks.push([bi, bj]);

// Replay both tables off the baked data, through the web's own functions.
const heights = new Float32Array(new Uint8Array(Buffer.from(live.field.heights, 'base64')).buffer);
setHeightField({ ...live.field, heights });
// The tap boxes: for each building, the largest set of its children whose union box, through the
// web's own `setTapSites`/`onTapSite`, answers every corner the way the live game does.
const union = (kids) => {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const k of kids) for (let a = 0; a < 3; a++) { min[a] = Math.min(min[a], k.min[a]); max[a] = Math.max(max[a], k.max[a]); }
  return { min, max };
};
const asBox = (b) => ({ min: { x: b.min[0], y: b.min[1], z: b.min[2] }, max: { x: b.max[0], y: b.max[1], z: b.max[2] } });
const tableWrong = (boxes) => {
  setTapSites(...boxes.map(asBox));
  let n = 0;
  for (let i = 0; i <= GRID_I; i++) for (let j = 0; j <= GRID_J; j++) if (onTapSite(i, j) !== live.tap[i][j]) n += 1;
  return n;
};
const chosen = live.boxes.map((b) => ({ kind: b.kind, kids: b.kids.map((k) => k.name), ...union(b.kids) }));
for (let b = 0; b < live.boxes.length; b++) {
  const kids = live.boxes[b].kids;
  let best = null;
  for (let mask = (1 << kids.length) - 1; mask >= 1; mask--) {
    const set = kids.filter((_, k) => mask & (1 << k));
    // One building at a time: the others at their full box can only add wrong corners of their own.
    const others = chosen.filter((_, k) => k !== b);
    const before = tableWrong(others);
    const trial = { kind: live.boxes[b].kind, kids: set.map((k) => k.name), ...union(set) };
    const wrongNow = tableWrong([...others, trial]);
    const score = [wrongNow - before, -set.length];
    if (!best || score[0] < best.score[0] || (score[0] === best.score[0] && score[1] < best.score[1])) best = { score, trial };
  }
  chosen[b] = best.trial;
}
const tapBoxes = chosen;
setTapSites(...tapBoxes.map(asBox));
let wrong = 0;
for (let i = 0; i <= GRID_I; i++) for (let j = 0; j <= GRID_J; j++) {
  if (cornerSeen(i, j) !== live.seen[i][j]) { wrong += 1; console.error(`cornerSeen(${i},${j}) replays ${cornerSeen(i, j)}, the game says ${live.seen[i][j]}`); }
  if (onTapSite(i, j) !== live.tap[i][j]) { wrong += 1; console.error(`onTapSite(${i},${j}) replays ${onTapSite(i, j)}, the game says ${live.tap[i][j]}`); }
}
if (wrong) { console.error(JSON.stringify(live.tap), JSON.stringify(tapBoxes), JSON.stringify(live.boxes)); throw new Error(`${wrong} corners disagree with the live game`); }

const state = {
  seed, GRID_I, GRID_J,
  field: live.field,
  tapBoxes,
  tapMeshes: live.tapMeshes,
  tapProbe: live.tapProbe,
  cornerSeen: live.seen,
  onTapSite: live.tap,
  parkBlocks, parkwayMid, riverBlocks,
  // Constants the fare modules import from mesh builders the port does not carry.
  consts,
  ...paint,
};
writeFileSync(out, JSON.stringify(state));
const seenCount = live.seen.flat().filter(Boolean).length;
console.log(`${out}: field ${live.field.nx}x${live.field.nz} at (${live.field.x0}, ${live.field.z0}), ` +
  `${seenCount}/${(GRID_I + 1) * (GRID_J + 1)} corners seen, ${live.tap.flat().filter(Boolean).length} on a tap site, ` +
  `${tapBoxes.length} tap boxes (${tapBoxes.map((b) => `${b.kind}: ${b.kids.join('+')}`).join('; ')}), ${(JSON.stringify(state).length / 1024).toFixed(0)} KB`);
