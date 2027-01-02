/**
 * The robo-taxis' depot (game/roborun.js): they come up its ramp onto the street and go home down it, through live traffic,
 * without driving through anybody, and the scene that brings them in (`introduce`, game/robotaxi.js) leaves only the shift's own.
 *
 *   node tools/roborun.mjs [cycles]
 */
import * as THREE from 'three';
import { makeRng } from '../src/util/rng.js';
import { CAR_LEN, STOP_SETBACK, createTraffic } from '../src/sim/traffic.js';
import { createRoboDepot } from '../src/city/robodepot.js';
import { createRoboRun } from '../src/game/roborun.js';
import { createRoboTaxis } from '../src/game/robotaxi.js';
import { NATIVE_CITY } from './nativecity.mjs';
import { nativeLayout } from './nativelayout.mjs';

const cycles = Number(process.argv[2] ?? 3);
let passed = 0;
let total = 0;
const check = (name, ok, detail = '') => {
  total += 1;
  if (ok) passed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};

nativeLayout(NATIVE_CITY);
const scene = new THREE.Scene();
const traffic = createTraffic(makeRng(5), scene, 12, 1, 0, 0);
traffic.taxi.parked = true;
const depot = createRoboDepot({ y: 0.35 });
const run = createRoboRun({ site: depot.drive, traffic });
const shift = { count: 0, pace: 1.3, dwell: 0.3 };
const fares = {
  state: { delivered: 1, gameOver: false, elapsed: 0, fares: [] },
  stealable: () => [], headsWorn: () => true, robotLose() {}, robotSpill() {},
};
const fleet = createRoboTaxis({ rng: makeRng(7), scene, traffic, fares, depot: run, race: () => true, shiftFleet: () => shift });
const { robos } = fleet.state;

check('every way out lands short of its stop line, and every way in is off a lane with road before it',
  Object.values(run.outs).every((w) => w.landS > 0 && w.landS < w.way.lane.length - STOP_SETBACK)
    && Object.values(run.ins).every((w) => w.mouthS > 1 && w.mouthS < w.way.lane.length - 2),
  [...Object.values(run.outs).map((w) => (w.way.lane.length - STOP_SETBACK - w.landS).toFixed(2)), ...Object.values(run.ins).map((w) => w.mouthS.toFixed(2))].join(', '));
let off = 0;
for (const w of Object.values(run.outs)) {
  const a = w.path.at(w.path.length);
  const b = w.way.lane.path.at(w.landS);
  off = Math.max(off, Math.hypot(a.x - b.x, a.z - b.z));
}
check('and on the lane itself', off < 0.01, `${off.toFixed(4)} off it`);
const under = run.outs.left.path.at(0);
check('they start out of sight', depot.drive.heightAt(under.x) < -4.5 && depot.drive.heightAt(depot.drive.kerbX) === 0);

/** Two bodies overlapping, a tenth in from each end. */
const corners = (c) => {
  const [l, w] = [(c.robo ? c.len : c.isTruck ? 6 : CAR_LEN) / 2 - 0.1, 0.9];
  const [x, z] = [Math.cos(c.yaw), -Math.sin(c.yaw)];
  return [[l, w], [l, -w], [-l, -w], [-l, w]].map(([a, b]) => [c.x + x * a - z * b, c.z + z * a + x * b]);
};
const apart = (a, b) => [a, b].some((p) => [0, 1].some((k) => {
  const [x, z] = [p[k + 1][0] - p[k][0], p[k + 1][1] - p[k][1]];
  const span = (q) => { const v = q.map((c) => c[0] * x + c[1] * z); return [Math.min(...v), Math.max(...v)]; };
  const [[a0, a1], [b0, b1]] = [span(a), span(b)];
  return a1 < b0 || b1 < a0;
}));
let clock = 0;
let jumps = 0;
const through = new Set();
const was = new Map();
const tally = { out: 0, home: 0 };
const phases = new Map();
function drive(seconds) {
  for (let n = 0; n < seconds * 60; n++) {
    clock += 1 / 60;
    traffic.update(1 / 60);
    fleet.update(1 / 60);
    for (const robo of robos) {
      const { car, phase, k } = robo;
      if (phases.get(k) === 'emerge' && phase !== 'emerge' && car) tally.out += 1;
      if (phases.get(k) === 'homing' && phase === 'off') tally.home += 1;
      phases.set(k, phase);
      // A step no speed of theirs explains, which is what a bad hand-over looks like.
      const at = was.get(k);
      if (car && at?.car === car && Math.hypot(car.x - at.x, car.z - at.z) > 0.8) jumps += 1;
      was.set(k, car ? { car, x: car.x, z: car.z } : null);
      // Under the lot there is a street overhead, and nobody to see.
      if (!car?.staged || car.x < depot.box.cx - depot.box.hx) continue;
      for (const c of traffic.cars) {
        if (c === car || Math.hypot(c.x - car.x, c.z - car.z) > 7) continue;
        if (!apart(corners(car), corners(c))) through.add(`${k}/${traffic.cars.indexOf(c)}/${Math.floor(clock / 5)}`);
      }
    }
  }
}

drive(1);
const before = traffic.cars.length;
shift.count = 2;
traffic.clearAround(depot.drive.kerbX, depot.drive.z, 42);
check('the scene starts on an empty street, and takes nobody off the road',
  traffic.cars.length === before && !traffic.cars.some((c) => !c.isTaxi && Math.hypot(c.x - depot.drive.kerbX, c.z - depot.drive.z) < 42));
fleet.introduce();
drive(8);
const seen = robos.filter((r) => r.car && r.car.x > depot.drive.kerbX);
check('one of each body is out of the mouth by the end of it, some each way, and nobody else',
  seen.length === 3 && new Set(seen.map((r) => r.rig.look)).size === 3 && seen.some((r) => r.car.z > depot.drive.z + 2) && seen.some((r) => r.car.z < depot.drive.z - 2)
    && robos.filter((r) => r.car).length === seen.length, `${seen.length} out, ${robos.filter((r) => r.car).length} in all`);
fleet.endShow();
check('and only the shift\'s own stay', robos.filter((r) => r.car).every((r) => r.k < 2));
drive(12);
check('which then go to work', robos.slice(0, 2).every((r) => r.phase === 'hunt'));

tally.out = 0;
tally.home = 0;
for (let c = 0; c < cycles; c++) {
  shift.count = 0;
  drive(70);
  shift.count = 4;
  drive(30);
}
check('they go home when the shift has no use for them, and come back out', tally.home >= cycles * 2 && tally.out >= cycles * 2,
  `${tally.home} home, ${tally.out} out in ${cycles} rounds`);
// One a hundred or so is a car on their bumper as they turn in, a touch at the tail.
check('nobody is driven through at the mouth', through.size <= 1, `${through.size} in ${tally.home + tally.out + seen.length} trips`);
check('no car jumps when it changes hands', jumps === 0, `${jumps} jumps`);

// The taxi parked across the mouth.
fleet.reset();
check('Play again clears them all', robos.every((r) => !r.car && r.phase === 'off') && !run.runs.length);
Object.assign(traffic.taxi, { staged: true, x: depot.drive.kerbX + 4, z: depot.drive.z, v: 0 });
shift.count = 2;
drive(12);
check('with the taxi across the mouth they stay in', robos.filter((r) => r.car).every((r) => r.phase === 'emerge' && r.car.x < depot.drive.kerbX));

console.log(`${passed}/${total} checks passed`);
process.exit(passed === total ? 0 : 1);
