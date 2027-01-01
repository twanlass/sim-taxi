/**
 * Free driving (Joystick mode) traced for the native port (docs/native.md, slice 3): the web's own
 * `createFreeDrive`, `createBoost` and traffic, run under node at the app's city with a scripted
 * thumb, written one line a frame. `native/RocketRides/tools/freetrace` writes the same from the
 * Swift port, and `--diff` compares.
 *
 *   node tools/freetrace.mjs --write-scripts            # the scripts below -> tools/freetrace/scripts.json
 *   node tools/freetrace.mjs --script corners --out web.jsonl [--summary]
 *   node tools/freetrace.mjs --all --dir <folder>       # every script -> <folder>/<name>.web.jsonl
 *   node tools/freetrace.mjs --diff web.jsonl native.jsonl
 *
 * A frame, in main.js's order (the tick, L9296–L9535): the pedals as they stand, `boost.update`,
 * the bottomless tank, `taxi.boost`/`boostEasing`/`braking`, `freeDrive.update`, `stickNudge = 0`,
 * `traffic.update`. sim/collisions.js is left out of both sides (its port is another slice's), so
 * the taxi drives through the ambient traffic; the traffic is there and is summed into each line.
 *
 * `toScreen` is main.js's `steerToScreen` on a 852x393 landscape phone in the quarter view, written
 * as its arithmetic (`steerToScreen` below): the view is orthographic and never turns, so a ground
 * delta's screen delta is two dot products and a scale, wherever the camera stands. main.js gets
 * the same numbers the long way, as the difference of two `Vector3.project` calls through three's
 * matrices, which is right to about 1e-12 px but not to the last bit, and the last bit of a heading
 * decides which side of `d >= R` a body sliding along a wall lands on. `--camera` measures the
 * closed form against three's own projection through `createCityCamera`, over the whole map.
 *
 * The drawbridge is a scripted stand-in on both sides (`scriptedBridge`): the real one's geometry
 * (Data/game.json), with its phase, bar and leaf angle set by the script. The drawbridge's own
 * cycle is slice 5's.
 */
import { NATIVE_CITY } from './nativecity.mjs';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import * as THREE from 'three';
import { HALF_SPAN_X, HALF_SPAN_Z, PITCH, RIVER_EXTRA } from '../src/city/grid.js';
import { makeRng } from '../src/util/rng.js';
import { nativeLayout } from './nativelayout.mjs';
import { createTraffic, TRUCK_CHANCE, CLASSIC_CHANCE, setBridgeStunt, setParkedRigs, placeCar } from '../src/sim/traffic.js';
import { createFreeDrive, headingToStick } from '../src/game/freedrive.js';
import { createBoost, BOOST_DURATION } from '../src/game/boost.js';
import { gearFor } from '../src/game/upgrades.js';
import { setSantaHat } from '../src/geometry/santahat.js';
import { DEAD_ZONE as STICK_DEAD_ZONE } from '../src/game/joystick.js';
import { createCityCamera, PLAY_ZOOM, PHONE_PX_PER_UNIT, QUARTER_VIEW } from '../src/game/camera.js';
import { createGraveyard } from '../src/city/graveyard.js';
import { skateHeight } from '../src/city/skatepark.js';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : fallback;
};
const has = (name) => process.argv.includes(`--${name}`);
const SCRIPTS = arg('scripts', 'native/RocketRides/tools/freetrace/scripts.json');
const GAME = arg('game', 'native/RocketRides/Data/game.json');
// The skate park, as the app reads it (Data/people.json): free driving rides its ramps (`groundAt`).
const PEOPLE = arg('people', 'native/RocketRides/Data/people.json');
// `--parts engine,tyres`: the shop's parts on the drive (FREE_PARTS=engine,tyres on the Swift side).
const PARTS = arg('parts', null) && gearFor(Object.fromEntries(arg('parts').split(',').map((id) => [id, 1])));
const SEED = NATIVE_CITY;
const WIDTH = 852;
const HEIGHT = 393;

// --- The diff ------------------------------------------------------------------------------------

if (has('diff')) {
  const i = process.argv.indexOf('--diff');
  const read = (p) => readFileSync(p, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const a = read(process.argv[i + 1]);
  const b = read(process.argv[i + 2]);
  let worst = 0;
  let worstKey = null;
  let first = null;
  const cmp = (p, q, key, frame) => {
    if (typeof p === 'number' && typeof q === 'number') {
      // A heading is an angle: pi and -pi are the same one (`wrap` lands on either, by the last bit
      // of a sine).
      let e = Math.abs(p - q);
      if (key === 'yaw') e = Math.abs(Math.atan2(Math.sin(p - q), Math.cos(p - q)));
      if (e > worst) { worst = e; worstKey = `${key}@${frame}`; }
      if (e > 1e-9 && !first) first = { frame, key, web: p, native: q };
    } else if (key === 'pose' && Array.isArray(p) && Array.isArray(q) && p.length === 7 && q.length === 7) {
      // A position and a quaternion, and q and -q are the same turn.
      const dot = p[3] * q[3] + p[4] * q[4] + p[5] * q[5] + p[6] * q[6];
      p.forEach((v, k) => cmp(v, k >= 3 && dot < 0 ? -q[k] : q[k], `${key}[${k}]`, frame));
    } else if (Array.isArray(p) && Array.isArray(q) && p.length === q.length) {
      p.forEach((v, k) => cmp(v, q[k], `${key}[${k}]`, frame));
    } else if (p !== q && JSON.stringify(p) !== JSON.stringify(q)) {
      if (!first) first = { frame, key, web: p, native: q };
      worst = Infinity;
    }
  };
  if (a.length !== b.length) first = { lines: [a.length, b.length] };
  for (let f = 0; f < Math.min(a.length, b.length); f++) {
    for (const key of new Set([...Object.keys(a[f]), ...Object.keys(b[f])])) cmp(a[f][key], b[f][key], key, a[f].f);
  }
  console.log(JSON.stringify({ frames: Math.min(a.length, b.length), worst, worstKey, firstDivergence: first }));
  process.exit(first || worst > 1e-9 ? 1 : 0);
}

// --- The camera: main.js `steerToScreen` ---------------------------------------------------------

const aspect = WIDTH / HEIGHT;
const landscapeFit = HEIGHT / (2 * PLAY_ZOOM * PHONE_PX_PER_UNIT);
const controller = createCityCamera(aspect, { zoom: PLAY_ZOOM, target: [0, 0], fit: () => landscapeFit * (1 / QUARTER_VIEW.zoom) });
controller.cutTo(0, 0, PLAY_ZOOM, 0, aspect);
controller.camera.updateMatrixWorld(true);
function projectToScreen(x, y, z) {
  const v = new THREE.Vector3(x, y, z).project(controller.camera);
  return { x: (v.x * 0.5 + 0.5) * WIDTH, y: (-v.y * 0.5 + 0.5) * HEIGHT };
}

// The same, in closed form: RIGHT is (1, 0, -1)/sqrt(2), the screen's up is the view direction
// (1, 0.92, 1) crossed with it, and a unit of ground is `PPU` px. Same operations, same order, as
// native/RocketRides/tools/freetrace/main.swift.
const INV_ROOT2 = 1 / Math.sqrt(2);
const SIN_ELEV = 0.92 / Math.sqrt(1 + 0.92 * 0.92 + 1);
const PPU = HEIGHT / (2 * (PLAY_ZOOM * (landscapeFit * (1 / QUARTER_VIEW.zoom))));
const steerToScreen = (dx, dz) => ({ x: (dx - dz) * INV_ROOT2 * PPU, y: (dx + dz) * (SIN_ELEV * INV_ROOT2) * PPU });

if (has('camera')) {
  let worst = 0;
  for (let x = -80; x <= 80; x += 7.3) for (let z = -90; z <= 90; z += 6.1) {
    for (const [dx, dz] of [[1, 0], [0, 1], [0.6, -0.8], [-3, 2]]) {
      const a = projectToScreen(x, 0, z);
      const b = projectToScreen(x + dx, 0, z + dz);
      const s = steerToScreen(dx, dz);
      worst = Math.max(worst, Math.abs(b.x - a.x - s.x), Math.abs(b.y - a.y - s.y));
    }
  }
  console.log(JSON.stringify({ check: 'steerToScreen in closed form against three.js Vector3.project', worstPx: worst, pxPerUnit: PPU }));
  process.exit(worst > 1e-9 ? 1 : 0);
}

// --- The scripts ---------------------------------------------------------------------------------
//
// Written here by heading and turned into the thumb's push in screen px once (`--write-scripts`),
// so both sides read the same numbers. A step holds from its time until the next one that sets the
// same thing. `aim` is the heading asked for, degrees of yaw (0 is +x, 90 is -z, -90 is +z, 180 is
// -x); `len` the push in px (the dead zone is 12, the knob's travel 34); `pedal` 'gas' | 'brake' |
// null; `live` false takes the stick away as a scripted route does.

const E = 0; const N = 90; const W = 180; const S = -90;
// The streets, off the grid's own numbers: `lineZ` itself needs the layout, which is not built yet here.
// The river runs between j 3 and 4; the arches are on i 1 and 4, the drawbridge on i 3.
const X = (i) => i * PITCH - HALF_SPAN_X;
const Z = (j) => j * PITCH - HALF_SPAN_Z + (j <= 3 ? 0 : RIVER_EXTRA);
// One lap over the drawbridge and back: south down its west lane, round the block, north up its east.
const LAP = [
  [X(3) - 2.25, Z(3) - 6, { reach: 3 }], [X(3) - 2.25, Z(4) + 2, { reach: 3 }], [X(3), Z(5)], [X(4), Z(5)], [X(4), Z(6)], [X(3), Z(6)],
  [X(3) + 2.25, Z(5)], [X(3) + 2.25, Z(4) + 6, { reach: 3 }], [X(3) + 2.25, Z(3) - 2, { reach: 3 }], [X(3), Z(2)], [X(2), Z(2)], [X(2), Z(1)],
  [X(3), Z(1)], [X(3) - 2.25, Z(2)],
];
const BRIDGE = [
  { t: 7, phase: 'lifting', barred: true, deg: 12, degPerS: 4 },      // northbound, on the way up: Mega Air
  { t: 10, phase: 'open', barred: false },
  { t: 13, phase: 'closing', barred: true, deg: 0 },                  // southbound, arms down, leaves flat: smashed
  { t: 16, phase: 'open', barred: false },
  { t: 19.5, phase: 'raised', barred: true, deg: 60 },                // northbound, past the window: the wall
  { t: 23, phase: 'open', barred: false },
  { t: 31.5, phase: 'lifting', barred: true, deg: 10, degPerS: 5 },   // southbound Mega Air
  { t: 35, phase: 'open', barred: false },
  { t: 37.5, phase: 'lowering', barred: true, deg: 30, degPerS: -3 }, // northbound off a falling leaf
  { t: 41, phase: 'open', barred: false },
  { t: 44.5, phase: 'lowering', barred: true, deg: 46 },              // southbound, a degree past the window: the wall
  { t: 48, phase: 'open', barred: false },
];
const scriptsSource = {
  // Pull away, run a street flat out into the fog and its wall, coast, brake, turn round.
  straight: {
    seconds: 20,
    start: { x: X(0) + 3, z: Z(2), yaw: 0 },
    steps: [
      { t: 0, aim: E, pedal: 'gas' },
      { t: 6, aim: null },
      { t: 8, pedal: null },
      { t: 11, pedal: 'gas', aim: E, len: 20 },
      { t: 13, pedal: 'brake' },
      { t: 16, pedal: null, aim: null },
      { t: 17, pedal: 'gas', aim: 165 },
      { t: 18.5, pedal: null, aim: W, len: 14 },
    ],
  },
  // Steering through corners: laps of the blocks on the gas, a pilot aiming at each junction in turn.
  corners: {
    seconds: 45,
    start: { x: X(0) + 6, z: Z(1) + 2.25, yaw: 0 },
    pilot: through([
      [X(2), Z(1)], [X(2), Z(3)], [X(1), Z(3)], [X(1), Z(1)], [X(4), Z(1)], [X(4), Z(3)], [X(5), Z(3)],
      [X(5), Z(0)], [X(0), Z(0)], [X(0), Z(3)], [X(2), Z(3)], [X(2), Z(0)], [X(3), Z(0)], [X(3), Z(2)],
    ], { reach: 7 }),
  },
  // Walls: up a kerb and along a building at a slant, square into one, the parked cruiser's
  // capsule, the river's bank, and a wall met in reverse.
  walls: {
    seconds: 30,
    start: { x: X(0) + 6, z: Z(2) + 2.25, yaw: 0 },
    steps: [
      { t: 0, aim: -25, pedal: 'gas' },
      { t: 2.2, aim: S },
      { t: 3.2, aim: -60 },
      { t: 5, aim: E },
      { t: 6.5, aim: 60 },
      { t: 8.5, aim: N },
      { t: 10.5, aim: 110 },
      { t: 12, aim: 100, len: 16 },
      { t: 14, aim: S, pedal: null },
      { t: 15, pedal: 'brake', aim: S },
      { t: 17.5, pedal: 'gas', aim: S },
      { t: 21, aim: -45 },
      { t: 24, aim: -135 },
      { t: 27, aim: null, pedal: null },
    ],
  },
  // The handbrake drift and its kick, chained up the tiers; one left to unwind unpaid; one into a wall.
  drift: {
    seconds: 30,
    start: { x: X(0) + 4, z: Z(1) + 2.25, yaw: 0 },
    steps: [
      { t: 0, aim: E, pedal: 'gas' },
      { t: 1.55, aim: S, pedal: 'brake' },
      { t: 1.9, pedal: 'gas' },
      { t: 3.0, aim: W, pedal: 'brake' },
      { t: 3.4, pedal: 'gas' },
      { t: 4.3, aim: N, pedal: 'brake' },
      { t: 4.7, pedal: 'gas' },
      { t: 5.6, aim: E, pedal: 'brake' },
      { t: 6.0, pedal: 'gas' },
      { t: 7.6, aim: S, pedal: 'brake' },
      { t: 7.9, pedal: null },
      { t: 8.1, aim: null },
      { t: 9.5, aim: S, pedal: 'gas' },
      { t: 11, aim: E, pedal: 'brake' },
      { t: 13, aim: E, pedal: 'gas' },
      { t: 14.2, aim: 40, pedal: 'brake' },
      { t: 15.5, pedal: 'gas', aim: N },
      { t: 17, aim: W, pedal: 'brake' },
      { t: 17.25, pedal: 'gas' },
      { t: 19, aim: S, pedal: 'brake' },
      { t: 19.3, pedal: 'gas' },
      { t: 22, aim: null, pedal: null },
      { t: 24, aim: E, pedal: 'gas' },
      { t: 25.2, aim: N, pedal: 'brake' },
      { t: 27, pedal: null, aim: null },
    ],
  },
  // The U-turn: gas, a sharp turn, the brake tapped twice, gas. Steered tight, steered wide, into a wall.
  uturn: {
    seconds: 30,
    start: { x: X(0) + 4, z: Z(0) + 2.25, yaw: 0 },
    steps: [
      { t: 0, aim: E, pedal: 'gas' },
      { t: 2.0, aim: -60, pedal: 'brake' },
      { t: 2.15, pedal: null },
      { t: 2.3, pedal: 'brake' },
      { t: 2.45, pedal: 'gas', aim: W },
      { t: 5.0, aim: 120, pedal: 'brake' },
      { t: 5.15, pedal: null },
      { t: 5.3, pedal: 'brake', aim: -160 },
      { t: 5.6, pedal: 'gas', aim: E },
      { t: 8.0, aim: -70, pedal: 'brake' },
      { t: 8.15, pedal: null },
      { t: 8.3, pedal: 'brake', aim: 20 },
      { t: 8.5, pedal: 'gas', aim: W },
      { t: 11, aim: -90, pedal: 'gas' },
      { t: 12.4, aim: E, pedal: 'brake' },
      { t: 12.55, pedal: null, aim: null },
      { t: 12.7, pedal: 'brake' },
      { t: 13.2, pedal: 'gas', aim: N },
      { t: 16, aim: W, pedal: 'brake' },
      { t: 16.15, pedal: null },
      { t: 16.3, pedal: 'brake' },
      { t: 16.4, pedal: null },
      { t: 18, aim: W, pedal: 'gas' },
      { t: 26, aim: null, pedal: null },
    ],
  },
  // The arches: the plain hop on the gas, Big Air off a slide still drifting at the launch, Big Air
  // with a kick in hand, a crossing off the gas (no hop), and one at an angle.
  bigair: {
    seconds: 32,
    start: { x: X(1) - 2.25, z: Z(2) + 4, yaw: -Math.PI / 2 },
    pilot: through([
      [X(1) - 2.25, Z(4)],                                    // the plain hop, southbound on the gas
      [X(1), Z(5)], [X(2), Z(5)], [X(2), Z(4)], [X(1) + 9, Z(4)],
      [X(1) + 1.5, Z(4) - 8, { pedal: 'brake', reach: 3 }],   // handbrake round the corner onto the arch...
      [X(1) + 2, Z(3) + 9, { pedal: 'brake', reach: 3 }],     // ...and still sliding at the launch: Big Air
      [X(1) + 2.25, Z(3)], [X(1), Z(2)], [X(3), Z(2)], [X(3), Z(3)], [X(4) - 9, Z(3)],
      [X(4) - 2.25, Z(3) + 6, { pedal: 'brake', reach: 3 }],  // a drift onto the other arch, paid before it...
      [X(4) - 2.25, Z(4)],                                    // ...so the launch has a kick in hand
      [X(4), Z(5)], [X(5), Z(5)], [X(5), Z(4)], [X(4) + 8, Z(4)], [X(4) + 2.25, Z(4) - 5, { reach: 3 }],
      [X(4) + 2.25, Z(3), { pedal: null }],                   // across off the gas: no hop
      [X(4), Z(2), { pedal: 'gas' }], [X(2), Z(2)], [X(2), Z(3)], [X(1) - 9, Z(3)],
      [X(1) + 3, Z(3) + 14, { reach: 3 }],                    // onto the arch at an angle
      [X(1) - 2.25, Z(4)], [X(1), Z(5)],
    ], { reach: 6 }),
  },
  // The drawbridge (a scripted stand-in for its cycle): crossed open; Mega Air off a rising leaf,
  // both ways; the arms smashed flat; the arms as a wall, on the gas past the window and off it.
  megaair: {
    seconds: 50,
    start: { x: X(3) - 2.25, z: Z(2) + 4, yaw: -Math.PI / 2 },
    bridge: BRIDGE,
    pilot: through([
      ...LAP, ...LAP, ...LAP, ...LAP,
    ], { reach: 9 }),
  },
  // Braking and reversing: the brake alone holds the car stopped; with the stick pulled back it
  // backs up, the stick aiming the tail; the gas from a reverse; a wall met backwards; a stopped
  // car that cannot pivot.
  reverse: {
    seconds: 30,
    start: { x: X(1) + 6, z: Z(2) + 2.25, yaw: 0 },
    steps: [
      { t: 0, aim: E, pedal: 'gas' },
      { t: 1.2, pedal: 'brake', aim: null },
      { t: 3.5, aim: 170 },
      { t: 6, aim: 150 },
      { t: 7.5, aim: null },
      { t: 8.5, aim: -170, len: 20 },
      { t: 10, pedal: null },
      { t: 11, pedal: 'gas', aim: E },
      { t: 12, pedal: 'brake', aim: W },
      { t: 15, aim: 120 },
      { t: 19, pedal: null, aim: S },
      { t: 21, pedal: 'brake', aim: N },
      { t: 23, pedal: 'gas', aim: -80 },
      { t: 23.6, pedal: 'brake', aim: 100 },
      { t: 27, pedal: null, aim: null },
    ],
  },
  // Out past the ring road into the fog: the rim's wall, round its corner, and back in.
  edge: {
    seconds: 30,
    start: { x: X(4), z: Z(0) - 2.25, yaw: 0 },
    steps: [
      { t: 0, aim: 30, pedal: 'gas' },
      { t: 3, aim: E },
      { t: 6, aim: -60 },
      { t: 9, aim: 45, len: 16 },
      { t: 11, aim: W },
      { t: 14, aim: 80 },
      { t: 16, aim: null, pedal: null },
      { t: 18, aim: S, pedal: 'gas' },
      { t: 20, aim: -150 },
      { t: 24, aim: 135, pedal: 'brake' },
      { t: 24.4, pedal: 'gas' },
      { t: 27, aim: null, pedal: null },
    ],
  },
  // The graveyard's breakable wall (city/graveyard.js `WALL_SMASH`): in off the ring road on the gas,
  // through the west wall at `smashV` and more, across the lot and on at the far side.
  gravewall: {
    seconds: 8,
    start: { x: X(0) - 6, z: -58, yaw: 0 },
    steps: [
      { t: 0, aim: E, pedal: 'gas' },
      { t: 5, aim: -60 },
      { t: 7, aim: null, pedal: null },
    ],
  },
  // ...and across its south-west corner, whose pier ends two walls and opens both.
  gravewallcorner: {
    seconds: 4,
    start: { x: 11.5, z: -53.6, yaw: Math.PI / 4 },
    steps: [
      { t: 0, aim: 45, pedal: 'gas' },
      { t: 3, aim: null, pedal: null },
    ],
  },
  // ...and the stick alone, creeping, which the wall stops like a building.
  gravewallslow: {
    seconds: 6,
    start: { x: X(0) - 2, z: -56, yaw: 0 },
    steps: [
      { t: 0, aim: E },
      { t: 5, aim: null },
    ],
  },
  // The corner pilot (`PILOT_*`): side streets pushed for early at speed off the j = 2 arterial and
  // back, one thumb lifted mid-turn (finished hands off, `PILOT_DONE`), and a push half-way to
  // backward read as the side street it is nearer (`reverseCone`). Seed 296's own streets: row 1 and
  // street 1 are bent there, so these keep to street 2 and 3 and rows 2 and 3.
  pilotturns: {
    seconds: 30,
    start: { x: X(1) + 6, z: Z(2) + 3.58, yaw: 0 },
    pilot: cues({ aim: E }, [
      { at: [X(2), Z(2)], within: 15, aim: S },
      { at: [X(2), Z(2)], within: 7, pedal: null },
      { at: [X(2), Z(3)], within: 10, aim: E },
      { at: [X(2), Z(3)], within: 7, aim: null, pedal: 'gas' },
      { at: [X(3) - 9, Z(3)], within: 4, aim: E },
      { at: [X(3), Z(3)], within: 15, aim: 125 },
      { at: [X(3), Z(2)], within: 15, aim: W },
      { at: [X(2), Z(2)], within: 15, aim: -120 },
      { at: [X(2), Z(3)], within: 15, aim: E },
      { at: [X(4), Z(3)], within: 6, aim: null, pedal: null },
    ]),
  },
  // One thumb, never lifted, sliding from corner to corner with each push 45° wide of its street
  // (`PUSH_SETTLED`): the third is the side street, where it used to be taken at its word and run the
  // car diagonally into the block.
  slideturn: {
    seconds: 12,
    start: { x: X(2) - 14, z: Z(2) + 3.58, yaw: 0 },
    pilot: cues({ aim: E, pedal: 'gas' }, [
      { at: [X(2), Z(2)], within: 8, aim: S },
      { at: [X(2), Z(3)], within: 9, aim: 135 },
      { at: [X(1), Z(3)], within: 9, aim: -45 },
      { at: [X(1), Z(4)], within: 9, aim: null, pedal: null },
    ]),
  },
  // The opening (`PILOT_RUN`): the same early push for the side street, with a car parked in its lane
  // just round the corner; the pilot flies the lane beside it and comes back once past.
  exitcar: {
    seconds: 12,
    start: { x: X(1) + 6, z: Z(2) + 3.58, yaw: 0 },
    cars: [{ k: 0, d: 1, i: 2, j: 3, back: 8 }],
    pilot: cues({ aim: E }, [
      { at: [X(2), Z(2)], within: 15, aim: S },
      { at: [X(2), Z(3)], within: 6, aim: null, pedal: null },
    ]),
  },
  // A right turn, a push back left, and the thumb slid on round the rim half way through it (`ROLL_RIM`).
  rollturn: {
    seconds: 4,
    start: { x: X(0) + 1, z: Z(4) + 13, yaw: 90, v: 20 },
    steps: [
      { t: 0, aim: -45, pedal: 'gas' }, { t: 0.8, aim: 179 }, { t: 1.45, aim: -3 }, { t: 1.7, aim: 25 }, { t: 1.75, aim: 45 },
      { t: 1.8, aim: 65 }, { t: 1.85, aim: 92 }, { t: 2.4, aim: null },
    ],
  },
  // A flick round the car ahead (`PASS_STILL`): one lane over, by it and back, and again round the next.
  passcar: {
    seconds: 14,
    start: { x: X(0) + 4.75, z: Z(4) + 2.25, yaw: 0, v: 16 },
    cars: [{ k: 0, d: 0, i: 2, j: 4, back: 8 }, { k: 1, d: 0, i: 4, j: 4, back: 9 }],
    steps: [
      { t: 0, aim: E, pedal: 'gas' }, { t: 0.5, aim: 25 }, { t: 0.7, aim: E },
      { t: 3.4, aim: 25 }, { t: 3.6, aim: E }, { t: 6, aim: null }, { t: 6.4, aim: -30 }, { t: 6.6, aim: null },
    ],
  },
  // The bridges' railings (`RAIL_WALL`): onto the west arch off the bank road, a push late and wide
  // into its corner, across with the nose into the railing, off the far end into the bank road's
  // turn; then up the east arch the same way, from the other bank.
  bridges: {
    seconds: 30,
    start: { x: X(0) + 4, z: Z(3) + 2.25, yaw: 0 },
    pilot: cues({ aim: E }, [
      { at: [X(1), Z(3)], within: 4, aim: -100 },
      { at: [X(1), Z(3) + 10], within: 3, aim: -75 },
      { at: [X(1), Z(4)], within: 9, aim: E },
      { at: [X(4), Z(4)], within: 12, aim: N },
      { at: [X(4), Z(4) - 9], within: 3, aim: 75 },
      { at: [X(4), Z(3)], within: 7, aim: W },
      { at: [X(3), Z(3)], within: 5, aim: null, pedal: null },
    ]),
  },
  // The skate park (`groundAt`, at 23.2, 56.5, its length along z): in off the ring road up its
  // south quarter pipe, down the floor and up the north one, round, and back along the funbox's lane.
  skate: {
    seconds: 20,
    start: { x: X(3) + 4, z: Z(6) + 2.25, yaw: 0 },
    pilot: cues({ aim: E, pedal: null }, [
      { at: [23.2, Z(6) + 2.25], within: 1.5, aim: N },
      { at: [23.2, 66], within: 3, pedal: 'gas' },
      { at: [23.2, 51], within: 3, aim: E, pedal: null },
      { at: [26, 50.5], within: 2.5, aim: -150 },
      { at: [21.3, 55], within: 2.5, aim: S },
      { at: [21.3, 66], within: 3, aim: null },
    ]),
  },
  // Lane assist through the bent junctions (`LANE_THROUGH`): street 1's V at (1, 1), hands off from
  // its first arc into the box and out along the second; then across to street 4 and down its V at
  // (4, 5) the same way.
  bends: {
    seconds: 34,
    start: { x: X(1) - 1.5, z: Z(0) + 6, yaw: -Math.PI / 3 },
    pilot: cues({ aim: -60, pedal: 'gas', len: 16 }, [
      { at: [X(1), Z(0)], within: 9, aim: null },
      { at: [X(1), Z(2)], within: 8, aim: E, len: 30 },
      { at: [X(4), Z(2)], within: 14, aim: S },
      { at: [X(4), Z(4)], within: 9, aim: null },
      { at: [X(4), Z(6)], within: 6, aim: null, pedal: null },
    ]),
  },
  // ...and street 4's at (4, 5), hands off on the gas from the foot of its first arc.
  bendseast: {
    seconds: 10,
    start: { x: X(4) - 1, z: Z(4) + 6, yaw: -Math.PI / 2.6 },
    pilot: cues({ aim: null, pedal: 'gas' }, [
      { at: [X(4), Z(6)], within: 8, aim: null, pedal: null },
    ]),
  },
  // The bridge jumps on physics (`planJump`): the taxi put down short of a bridge and
  // sent at it, over the drawbridge at every kind of leaf and speed (rising, falling, too slow for the
  // angle, too low for Mega Air, flat), then over both arches with a kick in hand, both ways.
  bridgejumps: jumps([
    { deg: 15, rate: 8, v: 25 }, { deg: 25, v: 31, north: true }, { deg: 30, rate: -3, v: 22 }, { deg: 40, v: 34, north: true },
    { deg: 20, rate: 10, v: 16 }, { deg: 44, v: 10, north: true }, { deg: 5, v: 26 }, { deg: 9, v: 14, north: true }, { deg: 1, v: 26 },
    { arch: 1, v: 24 }, { arch: 1, v: 31, north: true }, { arch: 4, v: 37 }, { arch: 4, v: 28, north: true }, { arch: 1, v: 20, kick: 0 },
    { deg: 43, rate: 15.4, v: 8.7, from: 21.4, north: true }, { deg: 43, rate: 15.4, v: 8.7, from: 1.1 },   // too slow: the arms stop it
  ]),
  // The parked ramp trucks: up the bed and off it down its lane, faster, slanting in, with a kick in hand; too
  // slow for it (the truck is a wall), past it by the centreline, and into its flank. The toes are game.json's.
  ramptrucks: ramps([
    { back: 16, v: 18 }, { rig: 1, back: 20, v: 30, off: 1.6 }, { back: 12, v: 24, yaw: 168, off: -1.4 }, { rig: 1, back: 10, v: 26, kick: [1.5, 31] },
    { back: 6, v: 3, pedal: null }, { back: 16, v: 22, off: -3.4 }, { rig: 1, back: -5, off: -5, v: 14, yaw: -90 }, { back: 14, v: 26, yaw: 150, off: -4 },
  ]),
  // The river walk's corners cut over the grass (`CUT_FROM`): early pushes for three bridges, off both banks.
  bankcuts: {
    seconds: 24,
    start: { x: X(4) + 20.5, z: 30, yaw: Math.PI, v: 16 },
    steps: [[4, 1, 6], [2, 1, 4], [1, 1, 9], [1, -1, 6], [2, -1, 3], [4, -1, 9]].flatMap(([i, bank, early], k) => {
      const x = X(i) + bank * (4.5 + early + 10);
      return [
        { t: k * 4, place: { x, z: bank > 0 ? 30 : -6.7, yaw: bank > 0 ? Math.PI : 0, v: 16 }, aim: bank > 0 ? W : E, pedal: 'gas' },
        { t: k * 4 + 0.62, aim: bank > 0 ? N : S },
      ];
    }),
  },
  // Turned onto the parked ramp truck off the ring road (`RAMP_ASK`), pushes from late to very early.
  rampturns: {
    seconds: 24,
    start: { x: 56, z: -28, yaw: -Math.PI / 2, v: 16 },
    steps: [3, 5, 8, 11, 1, 7].flatMap((early, k) => [
      { t: k * 4, place: { x: 56, z: -28, yaw: -Math.PI / 2, v: 16 }, aim: S, pedal: k === 5 ? 'loco' : 'gas' },
      // On the gas it is doing 24 by there; the Loco press is the last one, from a cold button.
      { t: k * 4 + (26 + (6.8 - early) / 0.4) / 60, aim: W },
    ]),
  },
  // The wheel taken away and handed back: a scripted route's hold (`live` false, the traffic model
  // drives the taxi down its lane), then a cut scene's (`staged`), each picked up again on the stick.
  handoff: {
    seconds: 30,
    start: { x: X(1) + 6, z: Z(1) + 2.25, yaw: 0 },
    steps: [
      { t: 0, aim: E, pedal: 'gas' },
      { t: 2.5, live: false },
      { t: 6, live: true, aim: N },
      { t: 8, pedal: null, aim: null },
      { t: 10, staged: true },
      { t: 12, staged: false, pedal: 'gas', aim: W },
      { t: 15, aim: S },
      { t: 17, live: false, pedal: null },
      { t: 22, live: true, pedal: 'gas', aim: E },
      { t: 25, staged: true },
      { t: 26, staged: false },
      { t: 28, aim: null, pedal: null },
    ],
  },
};

/** One jump every five seconds: `deg`/`rate` the leaves, `v` the speed it is put down at, or `arch` the street. */
function jumps(list) {
  const steps = [];
  const bridge = [];
  list.forEach(({ deg, rate = 0, v, north = false, arch = null, kick = 1.5, from = north ? 33 : -11 }, k) => {
    const t = k * 5;
    const x = X(arch ?? 2) + (north ? 2.25 : -2.25);
    steps.push({ t, place: { x, z: from, yaw: north ? Math.PI / 2 : -Math.PI / 2, v }, aim: north ? N : S, pedal: 'gas',
      ...(arch && kick && { kick: [kick, v] }) });
    steps.push({ t: t + 4, pedal: null, aim: null });
    if (arch) return;
    bridge.push({ t, phase: rate > 0 ? 'lifting' : rate < 0 ? 'lowering' : 'raised', barred: true, deg, degPerS: rate });
    bridge.push({ t: t + 4, phase: 'open', barred: false });
  });
  return { seconds: list.length * 5, start: steps[0].place, steps, bridge };
}

/** One run at a parked ramp every five seconds: put down `back` short of the toe and `off` its middle, at `v`. */
function ramps(list) {
  const plan = JSON.parse(readFileSync(GAME, 'utf8')).rampTrucks;
  const steps = list.flatMap(({ rig = 0, back, off = 0, v, yaw = W, pedal = 'gas', kick = null }, k) => {
    const p = plan[rig % plan.length];
    return [{ t: k * 5, place: { x: p.x - p.dx * back - p.dz * off, z: p.z - p.dz * back + p.dx * off, yaw: (yaw * Math.PI) / 180, v }, aim: yaw, pedal,
      ...(kick && { kick }) }, { t: k * 5 + 4, pedal: null, aim: null }];
  });
  return { seconds: list.length * 5, start: steps[0].place, steps };
}

function compile(name, src) {
  const toScreen = steerToScreen;
  const step = (s) => {
    const o = { f: s.f ?? Math.round(s.t * 60) };
    if ('aim' in s || 'stick' in s) {
      if (s.stick) o.stick = s.stick;
      else if (s.aim == null) o.stick = null;
      else {
        const h = headingToStick((s.aim * Math.PI) / 180, toScreen, 0);
        const len = s.len ?? 30;
        o.stick = [h.x * len, h.y * len];
      }
    }
    if ('pedal' in s) o.pedal = s.pedal;
    if ('live' in s) o.live = s.live;
    if ('staged' in s) o.staged = s.staged;
    if (s.place) o.place = s.place;
    if (s.kick) o.kick = s.kick;
    return o;
  };
  const steps = (src.steps ?? []).map(step);
  const bridge = (src.bridge ?? []).map((b) => ({
    f: Math.round(b.t * 60), phase: b.phase, barred: Boolean(b.barred), angle: ((b.deg ?? 0) * Math.PI) / 180, rate: ((b.degPerS ?? 0) * Math.PI) / 180,
  }));
  const script = { name, seconds: src.seconds, start: src.start ?? null, steps, bridge, cars: src.cars ?? [] };
  // A pilot drives the web model once, here, and what it did with the thumb is written down as
  // steps like any others: the trace itself is open loop on both sides.
  if (src.pilot) {
    let last = {};
    run(script, {
      pilot(f, taxi) {
        const want = src.pilot(f / 60, taxi);
        if (!want) return;
        const change = {};
        for (const k of Object.keys(want)) if (JSON.stringify(want[k]) !== JSON.stringify(last[k])) change[k] = want[k];
        if (!Object.keys(change).length) return;
        last = { ...last, ...want };
        script.steps.push(step({ f, ...change }));
      },
    });
  }
  return script;
}

/**
 * A pilot that drives through `points` ([x, z] or [x, z, { pedal }]) in turn, aiming at the next one
 * to the nearest `quant` degrees and moving on within `reach` of it; then lets go of everything.
 * `from` and `to` bound it in seconds, so hand-timed steps can have the rest of the script.
 */
function through(points, { quant = 5, reach = 5, pedal = 'gas', from = 0, to = Infinity, len = 30 } = {}) {
  let k = 0;
  let done = false;
  return (t, taxi) => {
    if (t < from || t >= to || done) return null;
    while (k < points.length && Math.hypot(points[k][0] - taxi.x, points[k][1] - taxi.z) < (points[k][2]?.reach ?? reach)) k += 1;
    if (k >= points.length) { done = true; return { aim: null, pedal: null }; }
    const yaw = (Math.atan2(-(points[k][1] - taxi.z), points[k][0] - taxi.x) * 180) / Math.PI;
    return { aim: Math.round(yaw / quant) * quant, len, pedal: points[k][2]?.pedal ?? pedal };
  };
}
/**
 * A pilot that holds `first` ({ aim, pedal, len }) until the taxi comes within `within` of the first
 * cue's `at`, then holds that cue's, and so on: a push made early, at a set distance from a junction,
 * whatever speed the car has arrived at — which is what the corner pilot is for. `aim: null` is the
 * thumb lifted.
 */
function cues(first, list) {
  let k = 0;
  let cur = { len: 30, pedal: 'gas', ...first };
  return (t, taxi) => {
    while (k < list.length && Math.hypot(list[k].at[0] - taxi.x, list[k].at[1] - taxi.z) < list[k].within) {
      const { at, within, ...rest } = list[k];
      cur = { len: 30, ...cur, ...rest };
      k += 1;
    }
    return cur.aim == null ? { aim: null, pedal: cur.pedal } : cur;
  };
}
function pilots(...list) {
  return (t, taxi) => {
    for (const p of list) { const w = p(t, taxi); if (w) return w; }
    return null;
  };
}

if (has('write-scripts')) {
  // `--write-scripts --script bridgejumps` writes the one, and leaves the rest of the file as it is.
  const only = arg('script', null);
  const old = only ? JSON.parse(readFileSync(SCRIPTS, 'utf8')).filter((s) => s.name !== only) : [];
  const all = [...old, ...Object.entries(scriptsSource).filter(([name]) => !only || name === only).map(([name, src]) => compile(name, src))];
  mkdirSync(SCRIPTS.replace(/\/[^/]*$/, ''), { recursive: true });
  writeFileSync(SCRIPTS, `${JSON.stringify(all, null, 1)}\n`);
  console.log(`${SCRIPTS}: ${all.map((s) => `${s.name} (${s.seconds}s)`).join(', ')}`);
  process.exit(0);
}

// --- The scripted drawbridge ---------------------------------------------------------------------

function scriptedBridge(geo, timeline) {
  let frame = 0;
  let cur = { f: 0, phase: 'open', barred: false, angle: 0, rate: 0 };
  const knocks = [];
  const hingeFor = (laneId) => {
    const end = geo.laneIds.indexOf(laneId);
    return end < 0 ? null : { end, z: geo.hinges[end].z, dir: geo.hinges[end].dir };
  };
  const angle = () => cur.angle + (cur.rate * (frame - cur.f)) / 60;
  return {
    setFrame(f) {
      frame = f;
      for (const b of timeline) if (b.f === f) cur = b;
    },
    knocks,
    arms: geo.arms,
    laneIds: geo.laneIds,
    state: { get phase() { return cur.phase; } },
    get barred() { return cur.barred; },
    stunt: {
      laneIds: new Set(geo.laneIds),
      leafLen: geo.leafLen,
      // game/drawbridge.js `gate`.
      gate(car) {
        switch (cur.phase) {
          case 'clearing': return 'pass';
          case 'closing': return 'hold';
          case 'lifting': {
            const a = angle();
            if (a > geo.window.to) return 'refuse';
            return a >= geo.window.from && car.boost ? 'go' : 'hold';
          }
          default: return 'refuse';
        }
      },
      angle,
      hingeFor,
      cycle: () => 0,
      window: geo.window,
      knock(laneId) { if (hingeFor(laneId)) knocks.push(laneId); },
    },
  };
}

// --- The run -------------------------------------------------------------------------------------

function run(script, { summary = false, pilot = null } = {}) {
  const game = JSON.parse(readFileSync(GAME, 'utf8'));
  const layout = nativeLayout(SEED);
  // The graveyard's breakable wall, the game's own (main.js L1245, `breakables`, `smashGraveWall`'s
  // `wall.smash`). Nothing else of the smash: no HP here, so `onSmash` never wrecks.
  const graveWall = layout.graveyardBlock ? createGraveyard(layout.graveyardBlock, makeRng(SEED + 131)).wall : null;
  const scene = new THREE.Scene();
  // The taxi dressed for a Snow Day (main.js L602), so the trace carries the Santa hat's spring,
  // which the render pass steps off the taxi's speed (`updateTaxiSign`). Looks only: no sim effect.
  setSantaHat(true);
  const traffic = createTraffic(makeRng(SEED + 44), scene, 24, 24, TRUCK_CHANCE, 1, CLASSIC_CHANCE);
  const taxi = traffic.taxi;
  // geometry/santahat.js: anchor > body (the squash) > [band, pivot (the lean) > cone].
  const hatBody = traffic.taxiGroup.getObjectByName('santaHat').children[0];
  const hatPivot = hatBody.children.find((c) => !c.isMesh);
  const boost = createBoost();
  const bridge = game.drawbridge ? scriptedBridge(game.drawbridge, script.bridge) : null;
  setBridgeStunt(bridge?.stunt ?? null);
  // The parked ramp trucks: traffic goes round them, and the taxi up them.
  const ramps = game.rampTrucks.map((p, k) => ({ ...p, capsule: game.capsules.find((c) => c.rig === k) }));
  setParkedRigs(game.rampTrucks.map(({ lane, s0, s1, skirt }) => ({ lane, s0, s1, skirt })));

  let stick = null;      // { dx, dy, len } as game/joystick.js `vector()`
  let pedal = null;
  let live = true;
  let brakeHeld = false;
  const park = JSON.parse(readFileSync(PEOPLE, 'utf8')).skatepark;
  const freeDrive = createFreeDrive({
    // As main.js hands them over: the traffic for the pilot to look out for, the park's ramps.
    nearby: () => traffic.cars,
    groundAt: park ? (x, z) => skateHeight(park, x, z) : () => null,
    drawbridge: () => bridge,
    boxes: game.boxes,
    posts: game.posts,
    capsules: game.capsules,
    ramps,
    locoHeld: () => boost.isActive() && !taxi.staged,
    gasHeld: () => boost.state.held && !taxi.staged,
    breakables: graveWall,
    onSmash: ({ chunk, x, z, dx, dz, r }) => { graveWall.smash(chunk, { x, z, dx, dz, r }); return {}; },
    taxi,
    stick: () => (!stick || stick.len < STICK_DEAD_ZONE ? null : stick),
    toScreen: steerToScreen,
    live: () => live && !taxi.pendingTarget,
    assist: true,
    ...(PARTS && { gear: () => PARTS }),
  });
  if (PARTS) taxi.motor = PARTS.top * PARTS.loco;
  if (script.start) {
    taxi.x = script.start.x;
    taxi.z = script.start.z;
    taxi.yaw = script.start.yaw;
    taxi.v = script.start.v ?? 0;
  }
  // Cars parked where the script wants one (`cars`: the k-th ambient car, `placeCar`'s d, i, j, back),
  // for the pilot to find in its way.
  const others = traffic.cars.filter((c) => c !== taxi);
  for (const p of script.cars ?? []) {
    const car = others[p.k];
    placeCar(car, p.d, p.i, p.j, p.back);
    car.route = [];
    car.parked = true;
    car.v = 0;
  }

  // Whole doubles, not rounded: a rounded trace turns a difference of 1e-13 that straddles a
  // rounding step into one of 1e-9.
  const r = (x) => (Number.isFinite(x) ? x : null);
  const dt = 1 / 60;
  const frames = Math.round(script.seconds * 60);
  const lines = [];
  const seen = {};
  const note = (k, f) => { (seen[k] ??= []).push(f); };
  let was = {};
  for (let f = 0; f < frames; f++) {
    pilot?.(f, taxi);
    for (const s of script.steps) {
      if (s.f !== f) continue;
      if ('stick' in s) stick = s.stick ? { dx: s.stick[0], dy: s.stick[1], len: Math.hypot(s.stick[0], s.stick[1]) } : null;
      if ('live' in s) live = s.live;
      if ('staged' in s) taxi.staged = s.staged;
      if (s.place) { freeDrive.place(s.place.x, s.place.z, s.place.yaw); taxi.v = s.place.v; }
      if (s.kick) freeDrive.kick(...s.kick);
      if ('pedal' in s && s.pedal !== pedal) {
        // main.js `engagePedal`: let go of the old, hold the new.
        if (pedal === 'gas') boost.release();
        if (pedal === 'brake') brakeHeld = false;
        pedal = s.pedal;
        if (pedal === 'gas') {
          // `holdLocoMode`: releaseBrake, the stall cleared, the press (and `kickLocoMode`'s wheelie).
          brakeHeld = false;
          taxi.stalled = false;
          if (boost.press() && !taxi.crashed) taxi.wheelieT = 0;
        } else if (pedal === 'brake') {
          // `holdBrake`: the brake down, the pill released.
          brakeHeld = true;
          boost.release();
        }
      }
    }
    bridge?.setFrame(f);
    boost.update(dt);
    boost.state.fuel = BOOST_DURATION;      // bottomless: Joystick mode's default
    boost.setTrickle(false);                // combinedGas
    taxi.boost = boost.isEngaged() && !taxi.staged;
    taxi.boostEasing = boost.isCoolingDown();
    taxi.braking = brakeHeld;
    freeDrive.update(dt);
    taxi.stickNudge = 0;
    traffic.update(dt);

    let amb = 0;
    for (const c of traffic.cars) if (c !== taxi) amb += c.x + c.z;
    const dbg = freeDrive.debug;
    const c = taxi.freeContact;
    const p = traffic.taxiGroup.position;
    const q = traffic.taxiGroup.quaternion;
    lines.push(JSON.stringify({
      f,
      x: r(taxi.x), z: r(taxi.z), yaw: r(taxi.yaw), v: r(taxi.v), s: r(taxi.s), lane: taxi.lane.id, d: taxi.d, i: taxi.i, j: taxi.j,
      travelled: r(taxi.travelled), speedFactor: r(taxi.speedFactor),
      active: freeDrive.active(), free: Boolean(taxi.free), kerbLift: r(taxi.kerbLift ?? 0),
      slip: r(taxi.freeSlip ?? 0), drift: Boolean(taxi.freeDrift), wallHit: r(taxi.freeWallHit ?? 0),
      contact: c ? [c.kind, r(c.x), r(c.z), r(c.nx), r(c.nz), r(c.along)] : null,
      kick: r(taxi.freeKick ?? 0), uturn: Boolean(taxi.freeUturn), uturns: taxi.freeUturns ?? 0,
      slide: [taxi.slideLevel ?? 0, Boolean(taxi.slideCharging), taxi.kickCharge ?? 0],
      tier: taxi.driftTier ?? 0, drifts: taxi.drifts ?? 0,
      hopFrom: taxi.hopFrom == null ? null : r(taxi.hopFrom), hopKind: taxi.hopKind ?? null, hopBig: Boolean(taxi.hopBig),
      hopLen: r(taxi.hopLen ?? 0),
      pose: [r(p.x), r(p.y), r(p.z), r(q.x), r(q.y), r(q.z), r(q.w)],
      boost: boost.state.mode, fuel: r(boost.state.fuel), heldFor: r(boost.heldSeconds()),
      knocks: bridge ? bridge.knocks.length : 0,
      hat: [r(hatPivot.rotation.z), r(hatBody.scale.x), r(hatBody.scale.y)],
      amb: r(amb),
      smash: r(taxi.freeSmash ?? 0),
      wall: graveWall ? graveWall.chunks.filter((c) => c.alive).length : 0,
      pil: dbg.pilot ? [r(dbg.pilot.ax), r(dbg.pilot.az), Boolean(dbg.pilot.hold), r(dbg.pilot.offset ?? 0)] : null,
      thr: dbg.keep?.through ?? null,
      fav: dbg.favoured == null ? null : r(dbg.favoured),
    }));
    if (summary) {
      if (has('fine') && f % 6 === 0) {
        console.log(`  ${(f / 60).toFixed(2)} x ${taxi.x.toFixed(2)} z ${taxi.z.toFixed(2)} yaw ${((taxi.yaw * 180) / Math.PI).toFixed(0)} v ${taxi.v.toFixed(1)} slip ${(taxi.freeSlip ?? 0).toFixed(1)} `
          + `${taxi.freeDrift ? 'D' : ''}${taxi.freeUturn ? 'U' : ''}${taxi.freeKick > 0 ? 'K' : ''}${taxi.hopFrom != null ? 'H' : ''} ${c ? c.kind : ''} y ${p.y.toFixed(2)}`);
      }
      const now = {
        wall: c?.kind ?? null, kerb: (taxi.kerbLift ?? 0) > 0.3, drift: Boolean(taxi.freeDrift), uturn: Boolean(taxi.freeUturn),
        kick: taxi.freeKick > 0, hop: taxi.hopFrom != null ? (taxi.hopKind ?? (taxi.hopBig ? 'big' : 'hop')) : null,
        reverse: taxi.v < -0.5, active: freeDrive.active(), tier: taxi.driftTier ?? 0,
      };
      for (const k of Object.keys(now)) if (now[k] !== was[k] && now[k]) note(`${k}:${now[k]}`, f);
      was = now;
      if (f % 60 === 59) {
        console.log(`${String((f + 1) / 60).padStart(3)}s  x ${taxi.x.toFixed(2).padStart(7)} z ${taxi.z.toFixed(2).padStart(7)} yaw ${((taxi.yaw * 180) / Math.PI).toFixed(0).padStart(4)} v ${taxi.v.toFixed(1).padStart(5)} `
          + `${taxi.lane.id} ${c ? c.kind : ''} ${taxi.freeDrift ? 'drift' : ''} y ${p.y.toFixed(2)}`);
      }
    }
  }
  if (summary) console.log(Object.entries(seen).map(([k, v]) => `${k} x${v.length} @${v.slice(0, 6).map((f) => (f / 60).toFixed(1)).join(',')}`).join('\n'));
  return lines;
}

// `--source` runs the scripts as written above, without the round trip through the file (authoring).
const scripts = has('source')
  ? Object.entries(scriptsSource).map(([name, src]) => compile(name, src))
  : JSON.parse(readFileSync(SCRIPTS, 'utf8'));
if (has('all')) {
  const dir = arg('dir', '.');
  mkdirSync(dir, { recursive: true });
  for (const s of scripts) {
    const lines = run(s);
    writeFileSync(`${dir}/${s.name}.web.jsonl`, `${lines.join('\n')}\n`);
    console.log(`${dir}/${s.name}.web.jsonl: ${lines.length} frames`);
  }
} else {
  const name = arg('script', scripts[0].name);
  const script = scripts.find((s) => s.name === name);
  if (!script) { console.error(`no script "${name}": one of ${scripts.map((s) => s.name).join(', ')}`); process.exit(2); }
  const lines = run(script, { summary: has('summary') });
  const out = arg('out', null);
  if (out) { writeFileSync(out, `${lines.join('\n')}\n`); console.log(`${out}: ${lines.length} frames`); }
}
