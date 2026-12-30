/**
 * The parked ramp trucks (game/ramptruck.js): where they stand, whether traffic really gets round one
 * without touching it, and every way of driving at the ramp.
 *
 *   node tools/ramptruck.mjs [--table]
 */
import * as THREE from 'three';
import { makeRng } from '../src/util/rng.js';
import { createLayout } from '../src/city/layout.js';
import { createTraffic, boostCruise, airborneHeight, setParkedRigs, CAR_LEN, CAR_W, TRUCK_LEN, TRUCK_W, HOP_MIN_V } from '../src/sim/traffic.js';
import { createFreeDrive } from '../src/game/freedrive.js';
import { planRampTrucks, sameRoad, rampTruckLaunches, rampTruckCapsules, parkRampTrucks } from '../src/game/ramptruck.js';
import { RIG_LEN, RIG_W, LIP_Y, RAMP_LEN } from '../src/geometry/ramptruck.js';

const table = process.argv.includes('--table');
const STEP = 1 / 60;
let failed = 0;
let total = 0;
const check = (name, pass, detail = '') => {
  total += 1;
  if (!pass) failed += 1;
  console.log(`${pass ? 'ok  ' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};

// --- Every city has them, in a lane with a street past the junction to come down in.
let fewest = Infinity;
let shortest = Infinity;
let shared = 0;
for (let seed = 1; seed <= 60; seed++) {
  const plan = planRampTrucks(makeRng(seed + 811), createLayout(makeRng(seed)));
  fewest = Math.min(fewest, plan.length);
  if (plan.length === 2 && sameRoad(plan[0], plan[1])) shared += 1;
  for (const p of plan) shortest = Math.min(shortest, p.window.max - p.window.min);
}
check('two of them in every one of 60 cities', fewest === 2, `fewest ${fewest}`);
check('never two on one road', shared === 0, `${shared} cities`);
check('each with road to land on past the junction', shortest >= 2, `shortest window ${shortest.toFixed(1)}`);

// --- Traffic goes round. Every car on or near the lane against the truck's box, corner by corner.
function minGap(car, p) {
  const len = car.isTruck ? TRUCK_LEN : CAR_LEN;
  const wide = car.isTruck ? TRUCK_W : CAR_W;
  const c = Math.cos(car.yaw);
  const s = -Math.sin(car.yaw);
  let best = Infinity;
  // Points round the car's outline, as a distance to the truck's rectangle.
  for (let i = -4; i <= 4; i++) for (const j of [-1, 1]) {
    const lx = (i / 4) * (len / 2);
    const lz = j * (wide / 2);
    const x = car.x + c * lx - s * lz - p.x;
    const z = car.z + s * lx + c * lz - p.z;
    const a = x * p.dx + z * p.dz;
    const b = x * -p.dz + z * p.dx;
    const da = Math.max(-a, a - RIG_LEN);
    const db = Math.abs(b) - RIG_W / 2;
    best = Math.min(best, da > 0 && db > 0 ? Math.hypot(da, db) : Math.max(da, db));
  }
  return best;
}
function traffickRun(park, seeds, seconds) {
  let worst = Infinity;
  let passed = 0;
  let oncoming = Infinity;
  for (const seed of seeds) {
    const plan = planRampTrucks(makeRng(seed + 811), createLayout(makeRng(seed)));
    if (park) parkRampTrucks(plan); else setParkedRigs([]);
    const traffic = createTraffic(makeRng(seed + 4), new THREE.Scene(), 34, { truckChance: 0.2 });
    const taxi = traffic.taxi;
    taxi.staged = true;
    taxi.x = taxi.z = 900;
    const on = new Set();
    for (let t = 0; t < seconds; t += STEP) {
      traffic.update(STEP);
      for (const p of plan) for (const car of traffic.cars) {
        if (car.isTaxi || car.crashed || Math.hypot(car.x - p.x, car.z - p.z) > 16) continue;
        const gap = minGap(car, p);
        if (gap < worst) worst = gap;
        if (car.lane?.id !== p.lane.id || car.state !== 'drive') continue;
        on.add(car);
        for (const other of traffic.cars) {
          if (other === car || other.isTaxi || other.lane?.id === p.lane.id || other.state !== 'drive') continue;
          const a = (other.x - car.x) * p.dx + (other.z - car.z) * p.dz;
          const b = Math.abs((other.x - car.x) * -p.dz + (other.z - car.z) * p.dx);
          if (Math.abs(a) < 3 && b < 6) oncoming = Math.min(oncoming, b);
        }
      }
    }
    passed += on.size;
  }
  return { worst, passed, oncoming };
}
const round = traffickRun(true, [3, 11, 296], 90);
check('traffic goes round it and never touches it', round.worst > 0.05 && round.passed > 10,
  `${round.passed} cars passed, closest ${round.worst.toFixed(2)}, nearest oncoming centre ${round.oncoming.toFixed(2)}`);
const straight = traffickRun(false, [3], 60);
check('...which it would without the move over', straight.worst < 0, `${straight.worst.toFixed(2)}`);

// --- The taxi.
const seed = 11;
const plan = planRampTrucks(makeRng(seed + 811), createLayout(makeRng(seed)));
parkRampTrucks(plan);
const traffic = createTraffic(makeRng(44), new THREE.Scene(), 1);
const taxi = traffic.taxi;
let land = null;
traffic.onTaxiLand((e) => { land = land ?? e; });
const p = plan[0];
const ramp = rampTruckLaunches(plan)[0];
/** From `back` short of the toe, `side` off the ramp's middle, `skew` degrees off square, at `v`. */
function drive({ v, side = -ramp.laneOff, skew = 0, loco = true, back = 7, kick = 0 }) {
  const fd = createFreeDrive({
    taxi, toScreen: (x, z) => ({ x, y: z }), live: () => true, stick: () => null,
    locoSpeed: () => boostCruise(), locoHeld: () => loco, gasHeld: () => loco,
    ramps: rampTruckLaunches(plan), capsules: rampTruckCapsules(plan),
  });
  Object.assign(taxi, { stalled: false, braking: false, parked: false, bounceT: null, staged: false });
  fd.update(STEP);
  land = null;
  fd.place(p.x - p.dx * back - p.dz * side, p.z - p.dz * back + p.dx * side, p.yaw + (skew * Math.PI) / 180);
  fd.update(1e-6);
  taxi.v = v;
  fd.setState({ ...fd.state(), archV: 0 });
  if (kick) fd.kick(1, kick);
  const r = { top: 0, kind: null, jump: 0, pitchJump: 0, lipY: 0 };
  let lastY = null;
  let lastPitch = null;
  for (let t = 0; t < 4 && !land; t += STEP) {
    fd.update(STEP);
    traffic.update(STEP);
    if (process.env.DBG) console.log(((taxi.x - p.x) * p.dx + (taxi.z - p.z) * p.dz).toFixed(2), ((taxi.x - p.x) * -p.dz + (taxi.z - p.z) * p.dx).toFixed(2), taxi.v.toFixed(1), taxi.yaw.toFixed(2), p.yaw.toFixed(2), taxi.hopKind);
    const y = airborneHeight(taxi);
    if (taxi.hopFrom != null) {
      r.kind = taxi.hopKind;
      if (lastY !== null) r.jump = Math.max(r.jump, Math.abs(y - lastY) / Math.max(taxi.v * STEP, 1e-6));
      if (lastPitch !== null) r.pitchJump = Math.max(r.pitchJump, Math.abs(taxi.shownPitch - lastPitch));
      lastPitch = taxi.shownPitch;
      lastY = y;
    }
    r.top = Math.max(r.top, y);
  }
  r.past = land ? (land.x - p.x) * p.dx + (land.z - p.z) * p.dz - RAMP_LEN : NaN;
  r.side = land ? (land.x - p.x) * -p.dz + (land.z - p.z) * p.dx : NaN;
  r.land = land;
  r.at = { a: (taxi.x - p.x) * p.dx + (taxi.z - p.z) * p.dz, b: (taxi.x - p.x) * -p.dz + (taxi.z - p.z) * p.dx };
  return r;
}
const speeds = [HOP_MIN_V + 1, 12, 16, 20, 24, 31, 34, 37.6, 45];
const runs = speeds.map((v) => ({ v, ...drive({ v, loco: true, kick: v > 25 ? v : 0 }) }));
if (table) {
  for (const r of runs) console.log(`${r.v} u/s: ${r.kind} ${r.top.toFixed(1)} up, lands ${r.past.toFixed(1)} past the lip (window ${ramp.window.min.toFixed(1)} to ${ramp.window.max.toFixed(1)}), ${r.side.toFixed(2)} off, frame dy/ds ${r.jump.toFixed(2)}, dpitch ${r.pitchJump.toFixed(2)}`);
}
check('straight down the lane at any speed it goes up and off it',
  runs.every((r) => r.kind === 'ramp' && r.land?.big && r.top > LIP_Y + 4), `${Math.min(...runs.map((r) => r.top)).toFixed(1)} to ${Math.max(...runs.map((r) => r.top)).toFixed(1)} up`);
check('...and comes down past the junction, in its lane, short of the next line',
  runs.every((r) => r.past >= ramp.window.min - 0.3 && r.past <= ramp.window.max + 1 && Math.abs(r.side + ramp.laneOff) < 0.2),
  runs.map((r) => r.past.toFixed(1)).join(' '));
check('...with no jerk where the wheels leave the ramp', runs.every((r) => r.pitchJump < 0.2),
  Math.max(...runs.map((r) => r.pitchJump)).toFixed(3));
const angled = [-20, -10, 10, 20].map((skew) => drive({ v: 22, skew, back: 3, side: -0.6 }));
check('up to 20 degrees off square still goes up it', angled.every((r) => r.kind === 'ramp'), angled.map((r) => r.kind).join(' '));
const slow = drive({ v: 4, side: 0, loco: false, back: 4 });
check('at a walking pace it is a parked truck', slow.kind === null);
const wide = drive({ v: 22, side: -ramp.laneOff - 1.4, loco: true });
check('steered out by the centreline it goes past', wide.kind === null && wide.at.a > RIG_LEN, `${wide.kind}, ${wide.at.a.toFixed(1)}`);

console.log(`\n${total - failed}/${total} checks passed`);
process.exit(failed ? 1 : 0);
