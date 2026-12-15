/**
 * game/boxspill.js traced (tools/streettrace.mjs): box trucks out of the real traffic (24 vehicles,
 * as tools/trace.mjs builds it) knocked about the way main.js does it (L3533: `makeRng(run + 529)`),
 * with the taxi the traffic's own `cars[0]`, scripted only for the length of `boxSpill.update` (as
 * tools/streettrace/flatbed.mjs does) so the traffic never sees the script.
 *
 * Every few seconds the next box truck in the traffic is `hit` at a closing speed off a cycle
 * (gentle to hard, so one to SPILL_MAX boxes, and along a normal), until a truck has given its whole
 * load; one is hit while it is over the river; one is wrecked (`traffic.wreckShell`, then `wreck`,
 * as onImpact does), and one is hit again so its doors take a second kick. The taxi then drives at
 * the boxes lying in the road and knocks them on, forwards and in reverse; the ambient cars knock
 * on what they meet. The pool is small enough that a busy minute recycles the oldest boxes.
 *
 * Lines: `X n` a box out of the pool's free state; `D n` a door slot; `A` what each truck has left
 * aboard; `T` the scripted taxi; `C` a checksum of the traffic; `E land|punt|hit|wreck` on the
 * step; then the three pools.
 */
import * as THREE from 'three';
import { makeRng } from '../../src/util/rng.js';
import { createTraffic, TRUCK_CHANCE, CLASSIC_CHANCE } from '../../src/sim/traffic.js';
import { createBoxSpill, spills } from '../../src/game/boxspill.js';
import { riverBanks } from '../../src/city/grid.js';
import { DT, buildWorld, writeScenario } from './common.mjs';

const CLOSINGS = [3, 7.5, 12, 18, 25, 2.2, 30];

export function run({ seed, run, seconds = 300, every = 3, street, trace, scenarioPath }) {
  buildWorld(seed, street);
  const steps = Math.round(seconds * 60);
  const scene = new THREE.Scene();
  const traffic = createTraffic(makeRng(seed + 44), scene, 24, 24, TRUCK_CHANCE, 1, CLASSIC_CHANCE);
  const spill = createBoxSpill(makeRng(run + 529), scene, traffic);
  const events = [];
  spill.onLand((e) => events.push(['land', e.x, e.z, e.v]));
  spill.onPunt((e) => events.push(['punt', e.x, e.z, e.yaw, e.v, e.byTaxi]));
  const taxi = traffic.cars[0];
  const banks = riverBanks();
  const overRiver = (z) => banks && z > banks.z0 - 6 && z < banks.z1 + 6;
  const ops = [];
  const idx = (car) => traffic.cars.indexOf(car);
  let nextHit = 120;
  let hits = 0;
  let riverHit = false;
  let wrecked = false;
  let rehit = false;
  let punts = 0;
  let lands = 0;
  let script = null;     // { box, from, kind }

  const path = [];
  for (let step = 0; step < steps; step++) {
    // The knocks, decided here as the run goes and replayed by step on the Swift side.
    const trucks = traffic.cars.filter((c) => spills(c) && !c.crashed);
    const doOp = (op) => {
      ops.push({ step, ...op });
      const car = traffic.cars[op.car];
      if (op.op === 'hit') events.push(['hit', op.car, spill.hit(car, op.closing, op.nx, op.nz)]);
      else if (op.op === 'wreck') {
        traffic.wreckShell(car);
        events.push(['wreck', op.car, spill.wreck(car, op.closing)]);
      }
    };
    if (!riverHit) {
      const t = trucks.find((c) => overRiver(c.z));
      if (t) { riverHit = true; doOp({ op: 'hit', car: idx(t), closing: 14, nx: 0, nz: 1 }); }
    }
    if (step === nextHit && trucks.length) {
      const t = trucks[hits % trucks.length];
      const closing = CLOSINGS[hits % CLOSINGS.length];
      const a = hits * 1.3;
      if (!wrecked && hits === 9) { wrecked = true; doOp({ op: 'wreck', car: idx(t), closing: 16 }); }
      else doOp({ op: 'hit', car: idx(t), closing, nx: Math.cos(a), nz: Math.sin(a) });
      if (!rehit && hits === 4) { rehit = true; doOp({ op: 'hit', car: idx(t), closing: 9, nx: -1, nz: 0 }); }
      hits += 1;
      nextHit += hits % 5 === 0 ? 900 : 300;
    }
    traffic.update(DT);

    // The taxi: at a box lying in the road, a second after it settled, one box at a time.
    if (script && (script.box.phase === 'free' || step - script.from > 50)) script = null;
    if (!script) {
      const box = spill.boxes.find((b) => b.phase === 'rest' && b.age > 1 && b.cool === 0);
      if (box) script = { box, from: step, kind: punts % 3 };
    }
    let tuple = [taxi.x + 300, taxi.z + 300, 0, 0];
    if (script) {
      const b = script.box;
      tuple = script.kind === 0 ? [b.x - 1.6, b.z + 0.3, 0.15, 8]
        : script.kind === 1 ? [b.x + 1.5, b.z, 0, -3]
          : [b.x, b.z + 1.2, Math.PI / 2, 0];
    }
    path.push(tuple);
    const real = [taxi.x, taxi.z, taxi.yaw, taxi.v];
    [taxi.x, taxi.z, taxi.yaw, taxi.v] = tuple;
    spill.update(DT, traffic.cars);
    [taxi.x, taxi.z, taxi.yaw, taxi.v] = real;
    for (const e of events) {
      if (e[0] === 'punt') punts += 1;
      if (e[0] === 'land') lands += 1;
      trace.line(step, 'E', ...e);
    }
    events.length = 0;
    if (step % every) continue;

    spill.boxes.forEach((b, n) => {
      if (b.phase === 'free') return;
      trace.line(step, 'X', n, b.phase, b.age, b.wait, b.life, b.born, b.from ? idx(b.from) : null, b.x, b.y, b.z, b.vx, b.vy, b.vz,
        b.bounces, b.cool, b.axis.toArray(), b.spin, b.quat.toArray(), b.qLand.toArray(), b.restYaw, b.sx, b.sz, b.dirX, b.dirZ,
        b.skidV, b.tSkid);
    });
    spill.doors.forEach((d, n) => trace.line(step, 'D', n, d.car ? idx(d.car) : null, d.leaves.map((l) => [l.a, l.w]), d.used));
    trace.line(step, 'A', 'aboard', traffic.cars.map((c) => (spills(c) ? spill.aboard(c) : -1)));
    trace.line(step, 'T', 'taxi', tuple);
    let sx = 0;
    let sz = 0;
    for (const c of traffic.cars) { sx += c.x; sz += c.z; }
    trace.line(step, 'C', 'traffic', traffic.cars.length, sx, sz);
    trace.pools(step, [spill.group]);
  }
  writeScenario(scenarioPath, { seed, run, steps, every, dt: DT, path, ops });
  return `${ops.length} knocks (river ${riverHit}, wreck ${wrecked}), ${lands} landings, ${punts} punts`;
}
