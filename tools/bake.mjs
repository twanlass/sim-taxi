/**
 * Bake the static city for the native app (docs/native.md, slice 0).
 *
 *   npx vite --port 5199 &
 *   node tools/bake.mjs --url http://localhost:5199 [--seed 296] [--out native/RocketRides/Data/city.bin] [--twice]
 *
 * **Bake what stands still, from the web's own builders.** The app never regenerates the city: it
 * reads the meshes the game itself built. What counts as standing still is measured rather than
 * listed. The game runs at `?fixedstep`, and every draw is keyed (tools/rrsc.mjs: geometry, world
 * matrix and instance matrices hashed). Draws whose key is the same at three moments, four game
 * seconds apart, are the city. Everything else (traffic, people, boats, the taxi, effects) is a
 * mover, and a station dump carries it instead. Effects that are a shader of their own (`hidden`)
 * stay out of the bake even when they stand still, because weather comes and goes.
 *
 * The seed defaults to shot mode's (296, util/shot.js `getSeed`), because the stations are shot
 * mode and the city has to be the one they were taken in. A station reports how many of the bake's
 * draws it found (tools/stations.mjs). Anything short of all of them means the two pages built
 * different cities.
 *
 * The file is read back and checked: every offset inside the blob, every index inside its
 * geometry, the known landmarks present. `--twice` bakes a second time in a fresh browser and
 * requires the same sha256.
 */
import { NATIVE_CITY } from './nativecity.mjs';
import { openGame, foldBenches, NOT_PORTED, lookState, dumpScene, writeRRSC, readRRSC, triangles } from './rrsc.mjs';

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}
const base = arg('url', 'http://localhost:5173');
const seed = arg('seed', NATIVE_CITY);
const out = arg('out', 'native/RocketRides/Data/city.bin');
const GAP_FRAMES = 240; // 4 s at ?fixedstep
// Things that stand still through a bake and still move: the street furniture and the trash piles
// a car can knock over, the drawbridge's leaf, arms and lamps (they lift for a boat), the box
// trucks' load (a pool that only moves while a truck does), the street lamps (a car can flatten
// one; posts and heads are instance pools), the depot's windows, and the anonymous top-level
// meshes, which are effect pools and stand-ins. Found by the stations: each of these was in the first
// bake and then turned up somewhere else in a shot-mode frame (`cityFound` short of the bake).
// The tyre and wet-road trails are pools the game fills in play (native: TaxiFx's dynamic
// geometries in the kit): empty at the bake, so they measure as standing, and a bake that kept them
// would take them out of the kit (66 draws against 64, 2026-12-15). The graveyard wall's rubble
// (game/wallbreak.js) is the same: two empty pools until the taxi goes through the wall.
const MOVES_LATER = new Set(['truckBoxes', 'streetProps', 'hydrants', 'hydrant-water', 'garbage', 'drawbridge', 'lampPosts', 'lampHeads', 'depotWindows', 'Mesh', 'skid-marks', 'wet-tracks',
  'turf-tracks', 'graveyard-wall-rubble',
  // The wooden fences and the ramp trucks' cones stand until the taxi comes through; a truck itself is the kit's too.
  'fences', 'ramp-trucks',
  // The open and the camper bodies: a run whose traffic rolled none of a kind has it standing at nothing,
  // and a snowy or holiday city, which rolls its own, would then swap the live mesh for that (kit.mjs).
  'carConvertible', 'carConvertibleInterior', 'carWestfalia',
  // The police car, for the same reason: no cop is out when the city is baked.
  'carPolice', 'carPoliceWheels']);
// ...and the same by the draw's own name, for a mover inside a landmark that otherwise stands: the gas
// station's pylon leans when the taxi drives through it (`kickSign`, city/gasstation.js), so it goes
// in the kit on its pivot (`gas-station-sign-pivot`) and the station's shell stays baked.
const MOVES_LATER_NAMES = new Set(['gas-station-sign', 'gas-station-sign-neon']);
// The phone's tier (lite patterns, no MSAA), occlusion on as the game has it, the clocks
// deterministic. `run` is pinned to the seed, as shot mode does.
// `--query city=metro` bakes another city than the app's own (a trial bake; give it its own --out).
const extra = arg('query', '');
const query = `?seed=${seed}&run=${seed}&title=off&intro=classic&tutorial=off&matlite=on&msaa=off&ao=on&governor=off&fixedstep&seedrandom=1&holiday=off&people=classic${NOT_PORTED}${extra ? `&${extra}` : ''}`;

async function bakeOnce() {
  const t0 = Date.now();
  const { browser, page } = await openGame({ base, query });
  const frames = (n) => page.evaluate((n) => new Promise((resolve) => {
    let left = n;
    const step = () => (--left <= 0 ? resolve() : requestAnimationFrame(step));
    requestAnimationFrame(step);
  }), n);
  await foldBenches(page);
  await frames(120);
  const a = await dumpScene(page, { keysOnly: true });
  await frames(GAP_FRAMES);
  const b = await dumpScene(page, { keysOnly: true });
  await frames(GAP_FRAMES);
  const c = await dumpScene(page, { keysOnly: true });
  const inB = new Set(b.map((d) => d.key));
  const inC = new Set(c.map((d) => d.key));
  const still = a.filter((d) => inB.has(d.key) && inC.has(d.key) && !MOVES_LATER.has(d.top)
    && !MOVES_LATER_NAMES.has(d.name)).map((d) => d.key);
  const look = await lookState(page);
  const dump = await dumpScene(page, { only: still, look });
  await browser.close();

  // The city only: no camera, sun or clock, which belong to a station and would make two bakes of
  // the same city hash differently.
  const h = dump.header;
  const keep = h.draws.filter((d) => !d.hidden);
  const header = {
    version: h.version, kind: 'city', seed: h.seed, renderer: h.renderer,
    geometries: h.geometries, draws: keep, textures: h.textures, proc: h.proc, ao: h.ao,
    movers: a.length - still.length, effectsLeftOut: h.draws.length - keep.length,
  };
  const sha = await writeRRSC(out, header, dump.blob);
  return { sha, seconds: (Date.now() - t0) / 1000, header, moved: a.filter((d) => !still.includes(d.key)).map((d) => d.top) };
}

/** Reads the bake back and checks it against what it has to be. Throws on the first failure. */
async function verify(path) {
  const { version, header: h, blob, sha256 } = await readRRSC(path);
  const fail = (m) => { throw new Error(`${path}: ${m}`); };
  if (version !== 3 || h.kind !== 'city') fail(`version ${version} kind ${h.kind}`);
  if (String(h.seed) !== String(seed)) fail(`seed ${h.seed}, wanted ${seed}`);
  const f32 = (off, n) => new Float32Array(blob.buffer.slice(blob.byteOffset + off, blob.byteOffset + off + n * 4));
  for (const [gi, g] of h.geometries.entries()) {
    for (const [k, n] of [['position', g.vertices * 3], ['normal', g.vertices * 3], ['color', g.vertices * 3], ['index', g.indices]]) {
      if (g[k] % 4 || g[k] + n * 4 > blob.length) fail(`geometry ${gi} ${k} out of the blob`);
    }
    const idx = new Uint32Array(blob.buffer.slice(blob.byteOffset + g.index, blob.byteOffset + g.index + g.indices * 4));
    let max = 0;
    for (const i of idx) if (i > max) max = i;
    if (max >= g.vertices) fail(`geometry ${gi} index ${max} >= ${g.vertices} vertices`);
    const p = f32(g.position, g.vertices * 3);
    if (p.some((v) => !Number.isFinite(v))) fail(`geometry ${gi} has a non-finite position`);
  }
  for (const [gi, g] of h.geometries.entries()) {
    if (g.uv != null && (g.uv % 4 || g.uv + g.vertices * 8 > blob.length)) fail(`geometry ${gi} uv out of the blob`);
  }
  for (const [ti, t] of (h.textures ?? []).entries()) {
    if (t.offset + t.width * t.height * 4 > blob.length) fail(`texture ${ti} out of the blob`);
  }
  for (const d of h.draws) {
    if (d.instances && d.instanceMatrix + d.instances * 64 > blob.length) fail(`${d.name} instance matrices out of the blob`);
    for (const k of ['map', 'alphaMap']) {
      if (d[k] != null && !(d[k] < (h.textures ?? []).length)) fail(`${d.name} ${k} ${d[k]} is not a texture`);
    }
  }
  // Landmarks every city has (main.js names them; docs/city.md).
  const tops = new Set(h.draws.map((d) => d.top));
  for (const want of ['ground', 'buildings', 'river', 'props']) if (!tops.has(want)) fail(`no ${want} in the bake`);
  return { sha256, draws: h.draws.length, geometries: h.geometries.length, triangles: triangles(h), bytes: blob.length };
}

const first = await bakeOnce();
const v = await verify(out);
console.log(`${out}: ${v.draws} draws, ${v.geometries} geometries, ${(v.triangles / 1e3).toFixed(0)}k triangles, ` +
  `${(v.bytes / 1e6).toFixed(1)} MB, ${first.header.movers} movers and ${first.header.effectsLeftOut} effects left out, ` +
  `sha256 ${v.sha256.slice(0, 16)}, ${first.seconds.toFixed(0)} s`);
const movedTops = [...new Set(first.moved)];
console.log(`movers (top-level): ${movedTops.join(' ')}`);
if (process.argv.includes('--twice')) {
  const second = await bakeOnce();
  const v2 = await verify(out);
  if (v2.sha256 !== v.sha256) {
    console.error(`NOT DETERMINISTIC: ${v.sha256.slice(0, 16)} then ${v2.sha256.slice(0, 16)}`);
    process.exit(1);
  }
  console.log(`second bake identical (sha256 ${v2.sha256.slice(0, 16)}, ${second.seconds.toFixed(0)} s)`);
}
