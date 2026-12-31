/**
 * The New Move cards' clips, traced for the native port (docs/native.md): where each move is filmed
 * in the shipped city and what the clip does there, frame by frame. game/driftclip.js `pickCorner`,
 * game/uturnclip.js `pickStreet` and game/overtakeclip.js `pickOvertakeStreet` are called as they
 * are; game/moveclip.js `reelPlayer` and `frameRun` too. The part of `createMoveClip` that is not
 * exported — the loop's clock, the pose it lays on the road, the rubber and the bursts it stamps
 * (`layRubber`), the camera's track and the seam's fade — is copied below line for line, as
 * tools/errandtrace.mjs copies main.js's glue. The app's copy is `Game/MoveClip.swift`.
 *
 *   node tools/cliptrace.mjs --reels                 # the three reels -> native/RocketRides/Data/reels.json
 *   node tools/cliptrace.mjs --out clip-web.jsonl
 *   node tools/cliptrace.mjs --diff clip-web.jsonl clip-native.jsonl
 *
 * `native/RocketRides/tools/cliptrace` writes the same from the Swift port (its build.sh has the
 * commands). The city is the bake's (seed 296, Data/sim.json and Data/fares.json's sightline
 * field). Each picker is asked four ways: an empty city, the empty city's pick parked on, a scatter
 * of 40 cars over the lanes (makeRng(5)), and the empty city's pick with its lanes closed. Then each
 * move's clip runs two and a half loops on the empty city's pick, at 1/60 and then at an uneven
 * step, with the card the native print's size (284 x 159.75). Last, the repair card's clip
 * (game/repairclip.js): `scriptVisit` on the bake's depot, frame by frame, its framing (`framePoses`)
 * and its clock; the native binary writes those rows when handed Data/opening.json as well.
 *
 * `--diff`: every number to 1e-9, strings and booleans exactly.
 */
import { NATIVE_CITY } from './nativecity.mjs';
import { readFileSync, writeFileSync } from 'node:fs';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : fallback;
};
const has = (name) => process.argv.includes(`--${name}`);

if (has('diff')) {
  const i = process.argv.indexOf('--diff');
  const read = (p) => readFileSync(p, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const a = read(process.argv[i + 1]);
  const b = read(process.argv[i + 2]);
  let worst = 0;
  let worstAt = null;
  let first = null;
  let numbers = 0;
  const walk = (p, q, path, line) => {
    if (typeof p === 'number' && typeof q === 'number') {
      numbers += 1;
      let d = Math.abs(p - q);
      if (path.endsWith('yaw')) d = Math.abs(Math.atan2(Math.sin(p - q), Math.cos(p - q)));
      if (d > worst) { worst = d; worstAt = { line, path, web: p, native: q }; }
      if (!(d <= 1e-9)) first ??= { line, path, web: p, native: q };
      return;
    }
    if (p === null || q === null || typeof p !== 'object' || typeof q !== 'object') {
      if (p !== q) first ??= { line, path, web: p, native: q };
      return;
    }
    if (Array.isArray(p) !== Array.isArray(q)) { first ??= { line, path, web: 'array?', native: 'array?' }; return; }
    if (Array.isArray(p)) {
      if (p.length !== q.length) { first ??= { line, path: `${path}.length`, web: p.length, native: q.length }; return; }
      for (let k = 0; k < p.length; k++) walk(p[k], q[k], `${path}[${k}]`, line);
      return;
    }
    for (const k of new Set([...Object.keys(p), ...Object.keys(q)])) {
      if (!(k in p) || !(k in q)) { first ??= { line, path: `${path}.${k}`, web: k in p, native: k in q }; continue; }
      walk(p[k], q[k], path ? `${path}.${k}` : k, line);
    }
  };
  if (a.length !== b.length) first = { lines: [a.length, b.length] };
  for (let line = 0; line < Math.min(a.length, b.length); line++) walk(a[line], b[line], '', line);
  console.log(JSON.stringify({ lines: [a.length, b.length], numbers, worst, worstAt, firstDivergence: first }, null, 1));
  process.exit(first ? 1 : 0);
}

// A DOM just big enough for the modules that reach for one at import.
const fakeEl = () => ({ style: {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, addEventListener() {},
  appendChild() {}, querySelector: () => fakeEl(), setAttribute() {}, getBoundingClientRect: () => ({ left: 0, top: 0, width: 0, height: 0 }) });
globalThis.document = { getElementById: () => fakeEl(), createElement: () => fakeEl(), createElementNS: () => fakeEl(), querySelector: () => null,
  documentElement: fakeEl(), body: fakeEl() };
globalThis.window = { location: { search: '' }, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false }),
  innerWidth: 874, innerHeight: 402, devicePixelRatio: 1 };

const THREE = await import('three');
const { makeRng } = await import('../src/util/rng.js');
const { createLayout } = await import('../src/city/layout.js');
const { planTrades } = await import('../src/city/blockswaps.js');
const { cityNetwork } = await import('../src/city/roadnet.js');
const { STREETS_KEY } = await import('../src/city/grid.js');
const { setHeightField, sightlineClear } = await import('../src/game/sightline.js');
const { VIEW_DIR, DISTANCE } = await import('../src/game/camera.js');
const { TAXI_TAILPIPE_BACK, TAXI_TAILPIPE_HEIGHT, TAXI_FRONT_AXLE_FWD, TAXI_FRONT_TRACK } = await import('../src/geometry/taxi.js');
const { reelPlayer, frameRun, onStreet, framePoses } = await import('../src/game/moveclip.js');
const { scriptVisit } = await import('../src/game/repairclip.js');
const { garageSite } = await import('../src/city/garage.js');
const drift = await import('../src/game/driftclip.js');
const uturn = await import('../src/game/uturnclip.js');
const overtake = await import('../src/game/overtakeclip.js');
const { REEL: UTURN_REEL } = await import(`../src/game/uturnreel-${STREETS_KEY}.js`);

if (has('reels')) {
  // What the app plays: the three recordings for this street width, and the constants the clip
  // module takes from geometry/taxi.js and game/overtakeclip.js.
  const out = 'native/RocketRides/Data/reels.json';
  writeFileSync(out, JSON.stringify({
    streets: STREETS_KEY,
    drift: drift.REEL, uturn: UTURN_REEL, overtake: overtake.REEL,
    overtakeKlasses: overtake.OVERTAKE_KLASSES,
    tailpipe: { back: TAXI_TAILPIPE_BACK, height: TAXI_TAILPIPE_HEIGHT },
    frontAxle: { fwd: TAXI_FRONT_AXLE_FWD, track: TAXI_FRONT_TRACK },
  }));
  console.log(`wrote ${out}`);
  process.exit(0);
}

const SEED = NATIVE_CITY;
const CARD = { w: 284, h: 159.75 };           // UI/NewMoveView.swift's print: `.nm-clip` at 284 wide, 16:9
const FRAME_MARGIN = 1.15;                    // game/moveclip.js
const SEAM = 0.25;

const layout = planTrades(createLayout(makeRng(SEED)), SEED);
{
  const fares0 = JSON.parse(readFileSync('native/RocketRides/Data/fares.json', 'utf8'));
  const raw = Buffer.from(fares0.field.heights, 'base64');
  setHeightField({ ...fares0.field, heights: new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4) });
}
const network = cityNetwork();
const camRight = { x: Math.SQRT1_2, z: -Math.SQRT1_2 };
const visible = (x, z) => sightlineClear(x, 0.4, z);

const lines = [];
const emit = (row) => lines.push(JSON.stringify(row));
const place = (p) => (p ? {
  centre: [p.centre.x, p.centre.z], forward: [p.forward.x, p.forward.z], right: [p.right.x, p.right.z],
  offset: p.offset ?? null, score: p.score,
} : null);

// The players, as the three clip modules build them (not exported).
const PLAYERS = {
  drift: reelPlayer(drift.REEL),
  uturn: (() => {
    const alongs = UTURN_REEL.frames.map((f) => f[0]);
    return reelPlayer(UTURN_REEL, { alongShift: (Math.min(...alongs) + Math.max(...alongs)) / 2 });
  })(),
  overtake: (() => {
    const R = overtake.REEL;
    const alongs = [...R.frames.map((f) => f[0]), ...R.lead.map((f) => f[0])];
    const leadAlong = (t) => {
      const u = Math.min(R.lead.length - 1, Math.max(0, t / R.step));
      const i = Math.min(R.lead.length - 2, Math.floor(u));
      return R.lead[i][0] + (R.lead[i + 1][0] - R.lead[i][0]) * (u - i);
    };
    return reelPlayer(R, { alongShift: (Math.min(...alongs) + Math.max(...alongs)) / 2, track: leadAlong });
  })(),
};
const PICKS = { drift: drift.pickCorner, uturn: uturn.pickStreet, overtake: overtake.pickOvertakeStreet };

// 40 cars over the lanes, the same draws on both sides.
const scatter = (() => {
  const rng = makeRng(5);
  const lanes = network.lanes;
  const cars = [];
  for (let k = 0; k < 40; k++) {
    const lane = lanes[Math.floor(rng.next() * lanes.length)];
    const p = lane.path.at(rng.next() * lane.length);
    cars.push({ x: p.x, z: p.z });
  }
  return cars;
})();

const empty = {};
for (const move of ['drift', 'uturn', 'overtake']) {
  const pick = PICKS[move];
  const base = { network, camRight, visible };
  const a = pick({ ...base, cars: [] });
  empty[move] = a;
  emit({ move, ask: 'empty', place: place(a) });
  emit({ move, ask: 'parked', place: place(pick({ ...base, cars: a ? [{ x: a.centre.x, z: a.centre.z }] : [] })) });
  emit({ move, ask: 'scatter', place: place(pick({ ...base, cars: scatter })) });
  // Every lane within 30 of the empty pick's centre closed.
  const shut = new Set(a ? network.lanes.filter((l) => {
    const m = l.path.at(l.length / 2);
    return Math.hypot(m.x - a.centre.x, m.z - a.centre.z) < 30;
  }).map((l) => l.id) : []);
  emit({ move, ask: 'closed', place: place(pick({ ...base, cars: [], closed: (id) => shut.has(id) })) });
}

// --- The clip: createMoveClip's clock, pose, rubber and camera (game/moveclip.js) -----------------
for (const move of ['drift', 'uturn', 'overtake']) {
  const at = empty[move];
  if (!at) continue;
  const player = PLAYERS[move];
  const { reel } = player;
  const baseYaw = Math.atan2(-at.forward.z, at.forward.x);
  const clipCam = new THREE.OrthographicCamera();
  const toCamera = VIEW_DIR.clone().multiplyScalar(DISTANCE);
  const target = new THREE.Vector3(at.centre.x, 0, at.centre.z);
  clipCam.position.copy(target).add(toCamera);
  clipCam.lookAt(target);
  clipCam.updateMatrixWorld(true);
  const run = frameRun(clipCam, at, baseYaw, player);
  clipCam.position
    .add(new THREE.Vector3().setFromMatrixColumn(clipCam.matrixWorld, 0).multiplyScalar(run.cx))
    .add(new THREE.Vector3().setFromMatrixColumn(clipCam.matrixWorld, 1).multiplyScalar(run.cy));
  clipCam.updateMatrixWorld(true);
  const camBase = clipCam.position.clone();
  const ppu = Math.min(CARD.w / (run.w * FRAME_MARGIN), CARD.h / (run.h * FRAME_MARGIN));
  emit({ move, run: [run.cx, run.cy, run.w, run.h], camBase: [camBase.x, camBase.y, camBase.z], ppu, loop: player.loop });

  let t = 0;
  let stamped = -1;
  const car = { x: 0, z: 0, yaw: 0 };
  const roof = new THREE.Vector3();
  const layRubber = (upTo) => {
    const skids = [];
    const bursts = [];
    for (const [n, along, lateral, yaw, kind, strength] of reel.rubber) {
      if (n <= stamped || n > upTo) continue;
      const p = onStreet(at, along - player.alongShift, lateral);
      const y = baseYaw + yaw;
      if (kind === 3) { skids.push([p.x, p.z, y, strength]); continue; }
      const fx = Math.cos(y), fz = -Math.sin(y);
      const rx = Math.sin(y), rz = Math.cos(y);
      for (const side of [-1, 1]) {
        skids.push([p.x - fx * 1.2 + rx * side * 1.04, p.z - fz * 1.2 + rz * side * 1.04, y, 1]);
        if (kind === 2) {
          skids.push([p.x + fx * TAXI_FRONT_AXLE_FWD + rx * side * TAXI_FRONT_TRACK,
            p.z + fz * TAXI_FRONT_AXLE_FWD + rz * side * TAXI_FRONT_TRACK, y, 1]);
        }
      }
    }
    for (const [n, along, lateral, yaw] of reel.bursts ?? []) {
      if (n <= stamped || n > upTo) continue;
      const p = onStreet(at, along - player.alongShift, lateral);
      const y = baseYaw + yaw;
      bursts.push([p.x - Math.cos(y) * TAXI_TAILPIPE_BACK, TAXI_TAILPIPE_HEIGHT, p.z + Math.sin(y) * TAXI_TAILPIPE_BACK, y]);
    }
    stamped = upTo;
    return { skids, bursts };
  };
  const steps = [];
  for (let k = 0; k < Math.ceil(player.loop * 2.5 * 60); k++) steps.push(1 / 60);
  for (let k = 0; k < 90; k++) steps.push([0.021, 0.007, 0.0333, 0.05][k % 4]);
  steps.forEach((dt, f) => {
    t += dt;
    let wrapped = false;
    if (t >= player.loop) { t -= player.loop; stamped = -1; wrapped = true; }
    const p = player.at(t);
    const o = onStreet(at, p.along, p.lateral);
    car.x = o.x; car.z = o.z; car.yaw = baseYaw + p.yaw;
    const lead = player.lead(t);
    const leadAt = lead ? onStreet(at, lead.along, lead.lateral) : null;
    const { skids, bursts } = layRubber(Math.floor(t / reel.step));
    const track = player.track(t);
    clipCam.position.set(camBase.x + at.forward.x * track, camBase.y, camBase.z + at.forward.z * track);
    clipCam.updateMatrixWorld(true);
    // The card's own frustum: the middle CARD.w x CARD.h of the web's full frame (`frame`).
    clipCam.left = -CARD.w / 2 / ppu; clipCam.right = CARD.w / 2 / ppu;
    clipCam.top = CARD.h / 2 / ppu; clipCam.bottom = -CARD.h / 2 / ppu;
    clipCam.updateProjectionMatrix();
    roof.set(car.x, 1.4, car.z).project(clipCam);
    emit({
      move, f, t, wrapped,
      car: [car.x, p.y, car.z, p.roll, car.yaw, p.pitch, p.wheel, p.brake, p.flame],
      lead: lead ? [leadAt.x, leadAt.z, baseYaw + lead.yaw, lead.brake] : null,
      cam: [clipCam.position.x, clipCam.position.y, clipCam.position.z],
      alpha: Math.min(1, t / SEAM, (player.loop - t) / SEAM),
      roof: [(roof.x + 1) / 2, (1 - roof.y) / 2],
      skids, bursts,
    });
  });
}

// --- The repair card's clip (game/repairclip.js) ---------------------------------------------------
// `scriptVisit` on the bake's depot, every frame of it; then `createRepairClip`'s framing (aimed at
// the depot's focus, `framePoses` over every third frame and the door's top) and its clock, two and a
// half loops at 1/60 and the same uneven steps: the frame on show, the wrap (the stand-in knocked
// about again) and the seam.
{
  const site = garageSite(layout.garageBlock);
  const script = scriptVisit(site);
  const { frames, step, loop } = script;
  emit({ move: 'repair', frames: frames.length, step, loop });
  frames.forEach((fr, n) => emit({
    move: 'repair', n, car: [fr.x, fr.z, fr.yaw, fr.lift, fr.pitch, fr.v], phase: fr.phase,
    lamps: [fr.brake, fr.signal], door: fr.door, work: fr.work, repaired: fr.repaired,
  }));
  const clipCam = new THREE.OrthographicCamera();
  const target = new THREE.Vector3(site.focus.x, 0, site.focus.z);
  clipCam.position.copy(target).add(VIEW_DIR.clone().multiplyScalar(DISTANCE));
  clipCam.lookAt(target);
  clipCam.updateMatrixWorld(true);
  const run = framePoses(clipCam, frames.filter((_, n) => n % 3 === 0), [{ x: site.frontX, y: site.doorH + 1, z: site.doorZ }]);
  clipCam.position
    .add(new THREE.Vector3().setFromMatrixColumn(clipCam.matrixWorld, 0).multiplyScalar(run.cx))
    .add(new THREE.Vector3().setFromMatrixColumn(clipCam.matrixWorld, 1).multiplyScalar(run.cy));
  const ppu = Math.min(CARD.w / (run.w * FRAME_MARGIN), CARD.h / (run.h * FRAME_MARGIN));
  emit({ move: 'repair', run: [run.cx, run.cy, run.w, run.h], cam: [clipCam.position.x, clipCam.position.y, clipCam.position.z], ppu });
  let t = 0;
  const steps = [];
  for (let k = 0; k < Math.ceil(loop * 2.5 * 60); k++) steps.push(1 / 60);
  for (let k = 0; k < 90; k++) steps.push([0.021, 0.007, 0.0333, 0.05][k % 4]);
  steps.forEach((dt, f) => {
    t += dt;
    let wrapped = false;
    if (t >= loop) { t %= loop; wrapped = true; }
    emit({ move: 'repair', f, t, wrapped, frame: Math.min(frames.length - 1, Math.floor(t / step)),
      alpha: Math.min(1, t / SEAM, (loop - t) / SEAM) });
  });
}

const out = arg('out', null);
if (out) writeFileSync(out, `${lines.join('\n')}\n`);
else console.log(lines.join('\n'));
