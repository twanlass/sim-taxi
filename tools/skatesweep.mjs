/**
 * Drives into, through and out of the skate park, on the real model and a recorded city's collider
 * (game/driverec.js header) with the park planned headless the way main.js plans it: from all four
 * sides, square on and slanted, from across the whole face, town speed to Loco; and from the floor
 * up each quarter pipe at a crawl. The stick holds the heading it started on.
 *
 *   node tools/skatesweep.mjs [drive-logs/<name>.jsonl] [--ride 0] [--v]
 *   node tools/skatesweep.mjs --check     the gate in `npm run check`: three cities, no log, no buildings
 *
 * `--ride 0` is the old park (`?skateride=classic`): the pipes and the funbox as boxes. Per run, over
 * 4s: stuck (under 2 u/s for over a second on the gas), wall-touch frames, out the far side, and the
 * highest the body went (the deck is `SKATE_TOP_Y + LIP_H`).
 */
import { NATIVE_CITY } from './nativecity.mjs';
import { readdirSync, statSync } from 'node:fs';
import { createFreeDrive, FREE_TUNING, headingToStick } from '../src/game/freedrive.js';
import { boostCruise } from '../src/sim/traffic.js';
import { skateSolids, skateHeight, skateRect } from '../src/city/skatepark.js';
import { loadLog, buildWorld } from './drivereplay.mjs';
import { buildProps } from './peoplestate.mjs';
import { VIEW_DIR, RIGHT, UP } from '../src/game/camera.js';
import * as THREE from 'three';

const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i === -1 ? fallback : args[i + 1];
};
const STEP = 1 / 60;
const toScreen = (dx, dz) => {
  const v = new THREE.Vector3(dx, 0, dz);
  return { x: v.dot(RIGHT), y: -v.dot(UP) * VIEW_DIR.y };
};

function newestLog() {
  const dir = new URL('../drive-logs/', import.meta.url);
  const files = readdirSync(dir).filter((f) => f.endsWith('.jsonl'))
    .map((f) => ({ f, t: statSync(new URL(f, dir)).mtimeMs })).sort((a, b) => b.t - a.t);
  return new URL(files[0].f, dir).pathname;
}

const same = (a, b) => Math.abs(a.cx - b.cx) < 1e-3 && Math.abs(a.cz - b.cz) < 1e-3 && Math.abs(a.hx - b.hx) < 1e-3 && Math.abs(a.hz - b.hz) < 1e-3;

/** The park and the collider boxes for `ride` (1: ridden, its boxes out; 0: its boxes in). */
export function skateWorld(header, ride) {
  const { props } = buildProps(header.citySeed);
  const park = props.skatepark;
  const world = buildWorld(header);
  const solids = skateSolids(park);
  const others = header.collider.boxes.filter((b) => !solids.some((s) => same(s, b)));
  return { park, world, boxes: ride ? others : [...others, ...solids] };
}

export function skateSweep({ header, ride = 1, verbose = false }) {
  const { park, world, boxes } = skateWorld(header, ride);
  const c = header.collider;
  const taxi = { x: 0, z: 0, yaw: 0, v: 0, travelled: 0 };
  let push = null;
  const T = { ...FREE_TUNING, ...header.tune, skateRide: ride };
  const drive = createFreeDrive({
    taxi, net: world.net, toScreen, live: () => true, stick: () => push, gasHeld: () => true, locoHeld: () => taxi.v > 17,
    locoSpeed: () => boostCruise(), boxes, posts: c.posts, capsules: c.capsules, nudgePosts: c.nudgePosts,
    breakables: world.breakables, tune: T, groundAt: (x, z) => skateHeight(park, x, z),
  });
  const r = skateRect(park);
  const cx = (r.x0 + r.x1) / 2;
  const cz = (r.z0 + r.z1) / 2;
  const rows = [];
  const run = (label, x, z, yaw, v) => {
    drive.update(STEP);
    drive.place(x, z, yaw);
    drive.setState({ ...drive.state(), drifting: false, kickLeft: 0, uturnLeft: 0, detentAt: null, pilotWant: null,
      cornerSwept: 0, cornerQuiet: 0, wallWas: false, reverseClock: 0, unwind: 0, swept: 0 });
    Object.assign(taxi, { v, braking: false, stalled: false, stun: 0, boost: v > 17, freeWallHit: 0, kerbLift: 0 });
    const s = headingToStick(yaw, toScreen, T.stickCorrect);
    push = { dx: s.x * 34, dy: s.y * 34, len: 34 };
    let walls = 0;
    let slow = 0;
    let stuck = false;
    let top = 0;
    let wasIn = false;
    let through = false;
    let wallsIn = 0;
    let stuckIn = false;
    for (let t = 0; t < 4; t += STEP) {
      drive.update(STEP);
      // ...and the same two counted only on or beside the slab: a run whose start is out past the
      // island's rim meets the coast, which is not the park's doing.
      const near = taxi.x > r.x0 - 3 && taxi.x < r.x1 + 3 && taxi.z > r.z0 - 3 && taxi.z < r.z1 + 3;
      if (taxi.freeWallHit) { walls += 1; if (near) wallsIn += 1; }
      slow = Math.abs(taxi.v) < 2 ? slow + STEP : 0;
      if (slow > 1) { stuck = true; if (near) stuckIn = true; }
      top = Math.max(top, taxi.kerbLift ?? 0);
      const inside = taxi.x > r.x0 && taxi.x < r.x1 && taxi.z > r.z0 && taxi.z < r.z1;
      if (inside) wasIn = true;
      // Out by a car length, it is done: whatever it meets after that is the city, not the park.
      const out = taxi.x < r.x0 - 3 || taxi.x > r.x1 + 3 || taxi.z < r.z0 - 3 || taxi.z > r.z1 + 3;
      if (wasIn && out) { through = true; break; }
    }
    const row = { label, v, stuck, walls, wallsIn, stuckIn, entered: wasIn, through, top };
    rows.push(row);
    if (verbose) console.log(JSON.stringify(row));
  };
  // From each side, 8 units out, at the park.
  const sides = [
    { yaw: 0, x: (f) => r.x0 - 8, z: (f) => cz + f * (r.z1 - r.z0) / 2 },
    { yaw: Math.PI, x: (f) => r.x1 + 8, z: (f) => cz + f * (r.z1 - r.z0) / 2 },
    { yaw: -Math.PI / 2, x: (f) => cx + f * (r.x1 - r.x0) / 2, z: () => r.z0 - 8 },
    { yaw: Math.PI / 2, x: (f) => cx + f * (r.x1 - r.x0) / 2, z: () => r.z1 + 8 },
  ];
  for (const [k, sd] of sides.entries()) {
    for (const f of [-0.8, -0.4, 0, 0.4, 0.8]) {
      for (const slant of [0, 25, -25]) {
        for (const v of [6, 12, 18, 24.2]) {
          run(`side ${k} at ${f} slant ${slant}`, sd.x(f), sd.z(f), sd.yaw + (slant * Math.PI) / 180, v);
        }
      }
    }
  }
  // From the floor, up each pipe at a crawl and at speed, down both lanes.
  for (const dir of [1, -1]) {
    for (const lane of park.lanes) {
      for (const v of [3, 6, 12]) {
        const p = park.toWorld(0, lane.v);
        const yaw = Math.atan2(-(park.U.z * dir), park.U.x * dir);
        run(`floor up pipe ${dir > 0 ? '+u' : '-u'} on the ${lane.feature} lane`, p.x, p.z, yaw, v);
      }
    }
  }
  return { rows, park };
}

if (import.meta.url === `file://${process.argv[1]}` && args.includes('--check')) {
  // The gate in `npm run check`: no log, the park on its own (no buildings round it), three cities.
  let passed = 0;
  let failed = 0;
  const check = (name, ok, detail) => { if (ok) passed += 1; else failed += 1; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name} — ${detail}`); };
  const all = { ride: [], boxed: [] };
  for (const citySeed of [NATIVE_CITY, 3639097590, 1234, 77]) {
    const header = { citySeed, collider: { boxes: [], posts: [], capsules: [], nudgePosts: [] }, tune: {}, graveWall: null };
    all.ride.push(...skateSweep({ header, ride: 1 }).rows);
    all.boxed.push(...skateSweep({ header, ride: 0 }).rows);
  }
  const r = all.ride;
  const b = all.boxed;
  check('ridden, nothing in the skate park ever strands the taxi', r.every((x) => !x.stuckIn),
    `${r.filter((x) => x.stuckIn).length}/${r.length} stuck, against ${b.filter((x) => x.stuckIn).length} with the ramps as boxes`);
  check('...every drive into it comes out the far side', r.every((x) => !x.entered || x.through),
    `${r.filter((x) => x.through).length} of ${r.filter((x) => x.entered).length}, against ${b.filter((x) => x.through).length} of ${b.filter((x) => x.entered).length} boxed`);
  check('...and it touches no wall doing it', r.every((x) => x.wallsIn === 0), `${r.filter((x) => x.wallsIn).length} runs touched one, against ${b.filter((x) => x.wallsIn).length} boxed`);
  check('...riding up onto the deck', Math.max(...r.map((x) => x.top)) > 1.0, `highest ${Math.max(...r.map((x) => x.top)).toFixed(2)}`);
  console.log(`${passed}/${passed + failed} checks passed`);
  process.exit(failed ? 1 : 0);
} else if (import.meta.url === `file://${process.argv[1]}`) {
  const file = args.find((a) => a.endsWith('.jsonl')) ?? newestLog();
  const { header } = loadLog(file);
  const ride = Number(arg('ride', 1));
  const { rows } = skateSweep({ header, ride, verbose: args.includes('--v') });
  const sum = (rs) => `${rs.length} runs: ${rs.filter((r) => r.stuckIn).length} stuck in or by the park (${rs.filter((r) => r.stuck).length} anywhere), ${rs.filter((r) => r.wallsIn > 0).length} touched a wall there, `
    + `${rs.filter((r) => r.entered).length} got in, ${rs.filter((r) => r.through).length} came out again; highest ${Math.max(...rs.map((r) => r.top)).toFixed(2)}`;
  console.log(`  from outside: ${sum(rows.filter((r) => r.label.startsWith('side')))}`);
  console.log(`  from the floor: ${sum(rows.filter((r) => r.label.startsWith('floor')))}`);
}
