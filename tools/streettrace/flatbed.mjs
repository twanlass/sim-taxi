/**
 * game/flatbed.js traced (tools/streettrace.mjs): the flatbed claimed out of the real traffic (24
 * vehicles, as tools/trace.mjs builds it), built as main.js builds it (L3511: `makeRng(run + 523)`,
 * a camera, `soon: false`).
 *
 * The taxi is the traffic's own `cars[0]`, scripted: each step, after `traffic.update`, its `x`,
 * `z`, `yaw` and `v` are set from the script for the length of `flatbed.update` and put back
 * after, so the traffic itself never sees the script. The script (decided here from the module's
 * state as the run goes, and written to the scenario as one tuple a step):
 *   - until the shedding starts it rides behind the truck;
 *   - the first seconds of shedding it is a long way off (`near` false), then in range but out of
 *     frame (`offScreen`), then it comes back;
 *   - then, crate by crate (PLAN): it tailgates so the crate drops under its bonnet, or keeps to
 *     one side and later drives through the crate where it lies (forwards, in reverse, or parked
 *     on it at v = 0), or leaves it for the ambient cars and the road to take;
 *   - while the last crate is sliding the truck is wrecked (`traffic.wreckShell`, as main.js's
 *     onImpact does to the struck car), and the run goes on until what is in the road has gone.
 * The camera is the trace's own: orthographic, one fixed offset from the taxi, so the Swift side
 * projects with one constant matrix (ndc(p) = PV0 * (p - taxi)).
 *
 * Lines: `K0 n` a crate's fixed draws, `F` the module's state, `TR` the truck, `T` the scripted
 * taxi, `K n` a crate, `H n` a live chip, `C` a checksum of the traffic, `E land|smash|wreck`
 * events on the step they fire, then the `flatbed` group's nodes and its two pools. The deck's
 * node is printed from `deck.matrix` decomposed (the web sets the matrix itself, autoUpdate off).
 */
import * as THREE from 'three';
import { makeRng } from '../../src/util/rng.js';
import { createTraffic, TRUCK_CHANCE, CLASSIC_CHANCE } from '../../src/sim/traffic.js';
import { createFlatbed, CRATES } from '../../src/game/flatbed.js';
import { riverBanks } from '../../src/city/grid.js';
import { DT, buildWorld, kitTree, writeScenario } from './common.mjs';

// What the taxi does about each crate, in the order they come off.
const PLAN = (process.env.FLATBED_PLAN ?? 'leave,tailgate,reverse,leave,still,tailgate,through,leave').split(',');

export function run({ seed, run, seconds = 170, every = 3, street, trace, scenarioPath }) {
  buildWorld(seed, street);
  const steps = Math.round(seconds * 60);

  const CAM = { x: 50, y: 65, z: 50 };
  const camera = new THREE.OrthographicCamera(-40, 40, 20, -20, 0.1, 1000);
  const aim = (x, z) => {
    camera.position.set(x + CAM.x, CAM.y, z + CAM.z);
    camera.lookAt(x, 0, z);
    camera.updateMatrixWorld(true);
  };
  aim(0, 0);
  const pv0 = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).toArray();
  const offScreen = (x, z) => {
    const v = new THREE.Vector3(x, 1, z).project(camera);
    return Math.abs(v.x) > 1.05 || Math.abs(v.y) > 1.05;
  };

  const scene = new THREE.Scene();
  const traffic = createTraffic(makeRng(seed + 44), scene, 24, 24, TRUCK_CHANCE, 1, CLASSIC_CHANCE);
  const flatbed = createFlatbed(makeRng(run + 523), scene, traffic, camera, { soon: false });
  const events = [];
  flatbed.onSmash((e) => events.push(['smash', e.x, e.z, e.yaw, e.v, e.byTaxi]));
  flatbed.onLand((e) => events.push(['land', e.x, e.z, e.v]));
  const roots = [flatbed.group];
  const nodes = kitTree(roots);
  const deck = flatbed.group.children.find((c) => c.name === 'flatbed-deck');
  const { state, crates, chips } = flatbed;
  const taxi = traffic.cars[0];

  crates.forEach((c, n) => trace.line(0, 'K0', n, c.turn, c.yaw, c.wobble, c.slot.x, c.slot.y, c.slot.z, Boolean(c.slot.top)));

  const path = [];
  const seen = { far: 0, offScreen: 0, river: 0, held: 0, byTaxi: 0, byCar: 0, lands: 0, sunk: 0, phases: new Set() };
  const fates = PLAN.map(() => '-');
  let shedStep = null;
  let crashAt = null;
  let wrecked = false;
  const banks = riverBanks();
  const over = (z) => banks && z > banks.z0 - 6 && z < banks.z1 + 6;

  const script = (step) => {
    const truck = state.truck;
    if (!truck) return [taxi.x, taxi.z, taxi.yaw, taxi.v];
    const fx = Math.cos(truck.yaw);
    const fz = -Math.sin(truck.yaw);
    const rx = Math.sin(truck.yaw);
    const rz = Math.cos(truck.yaw);
    const behind = (back, side) => [truck.x - fx * back + rx * side, truck.z - fz * back + rz * side, truck.yaw, truck.v];
    if (shedStep === null) return behind(12, 0);
    const since = step - shedStep;
    if (since < 180) return [truck.x + 200, truck.z + 150, 0.5, 4];        // out of range
    if (since < 360) return [truck.x + 48, truck.z, truck.yaw, truck.v];   // in range, out of frame
    for (let n = 0; n < crates.length; n++) {
      const c = crates[n];
      const plan = PLAN[n];
      const lying = c.phase === 'rest';
      const loose = c.phase === 'air' || c.phase === 'skid' || lying;
      if (!loose || plan === 'leave') continue;
      if (plan === 'tailgate') {
        if (lying && c.age > 3) return [c.x - 0.3, c.z + 0.2, c.restYaw, 6];
        return behind(7, 0);
      }
      if (plan === 'reverse' && lying && c.age > 4) return [c.x + 0.5, c.z, 1.1, -3];
      if (plan === 'still' && lying && c.age > 2) return [c.x, c.z + 0.4, 2.3, 0];
      if (plan === 'through' && lying && c.age > 1) return [c.x, c.z, 0.2, 9];
    }
    return behind(14, 7);
  };

  for (let step = 0; step < steps; step++) {
    if (crashAt === step) {
      traffic.wreckShell(state.truck);
      wrecked = true;
      events.push(['wreck', traffic.cars.indexOf(state.truck)]);
    }
    traffic.update(DT);
    const tuple = script(step);
    path.push(tuple);
    const real = [taxi.x, taxi.z, taxi.yaw, taxi.v];
    [taxi.x, taxi.z, taxi.yaw, taxi.v] = tuple;
    aim(taxi.x, taxi.z);
    const before = crates.map((c) => c.phase);
    const truck = state.truck;
    if (truck && state.phase === 'shedding' && Math.abs(truck.v) > 1.2) {
      if (Math.hypot(truck.x - taxi.x, truck.z - taxi.z) > 55) seen.far += 1;
      else if (over(truck.z) || over(truck.z + Math.sin(truck.yaw) * 7)) seen.river += 1;
      else if (offScreen(truck.x, truck.z)) seen.offScreen += 1;
    } else if (truck && state.phase === 'shedding') seen.held += 1;
    flatbed.update(DT, taxi, traffic.cars);
    [taxi.x, taxi.z, taxi.yaw, taxi.v] = real;
    if (shedStep === null && state.phase === 'shedding') shedStep = step;
    crates.forEach((c, n) => {
      seen.phases.add(c.phase);
      if (c.phase === 'gone' && before[n] !== 'gone') { seen.sunk += 1; fates[n] = 'sank'; }
    });
    for (const e of events) {
      if (e[0] === 'smash') {
        seen[e[5] ? 'byTaxi' : 'byCar'] += 1;
        crates.forEach((c, n) => { if (c.phase === 'smashed' && before[n] !== 'smashed') fates[n] = `${e[5] ? 'taxi' : 'car'}:${before[n]}`; });
      }
      if (e[0] === 'land') seen.lands += 1;
      trace.line(step, 'E', ...e);
    }
    events.length = 0;
    // The wreck: the step after the last crate has been sliding for a tenth of a second.
    const last = crates[CRATES - 1];
    if (crashAt === null && last.phase === 'slide' && last.age > 0.1) crashAt = step + 1;
    if (step % every) continue;

    const tr = state.truck;
    trace.line(step, 'F', state.phase, state.t, state.claimIn, state.shedAt, state.bumpIn, state.bumpAt, state.bumpRoll,
      state.rolled, state.spacing, state.next, tr ? traffic.cars.indexOf(tr) : null, deck.visible,
      flatbed.loaded(), flatbed.loose(), flatbed.smashed());
    // The jolt fields are absent on a car until flatbed.js first writes them, and sim/traffic.js
    // reads every one as `|| 0`; Swift's Car holds them at 0 from the start. Same value either way.
    if (tr) trace.line(step, 'TR', tr.instanceIndex, tr.x, tr.z, tr.yaw, tr.v, tr.jolt ?? 0, tr.joltRoll ?? 0, tr.joltPitch ?? 0, Boolean(tr.flatbed));
    trace.line(step, 'T', 'taxi', tuple);
    crates.forEach((c, n) => {
      trace.line(step, 'K', n, c.phase, c.age, c.lx, c.edge, c.x, c.y, c.z, c.x0, c.y0, c.z0, c.vx, c.vy, c.vz, c.tAir,
        c.dirX, c.dirZ, c.skidV, c.tSkid, c.sx, c.sz, c.spinAxis.toArray(), c.spin, c.q0.toArray(), c.quat.toArray(),
        c.qLand.toArray(), c.restYaw);
    });
    chips.forEach((h, n) => {
      if (!h.live) return;
      trace.line(step, 'H', n, h.age, h.dur, h.x0, h.y0, h.z0, h.x, h.y, h.z, h.vx, h.vy, h.vz, h.spin, h.axis.toArray(),
        h.restYaw, h.quat.toArray());
    });
    let sx = 0;
    let sz = 0;
    for (const c of traffic.cars) { sx += c.x; sz += c.z; }
    trace.line(step, 'C', 'traffic', traffic.cars.length, sx, sz);
    deck.matrix.decompose(deck.position, deck.quaternion, deck.scale);
    trace.nodes(step, roots);
    trace.pools(step, roots);
  }
  writeScenario(scenarioPath, { seed, run, steps, every, dt: DT, pv0, path, crashAt, nodes });
  return `shedAt ${state.shedAt.toFixed(1)}s, shedding from step ${shedStep}, wrecked at ${crashAt} (${wrecked}), `
    + `${seen.lands} landed, smashed ${seen.byTaxi} by the taxi and ${seen.byCar} by cars, ${seen.sunk} sank; `
    + `gated steps: far ${seen.far}, river ${seen.river}, off screen ${seen.offScreen}, held ${seen.held}; `
    + `crate phases ${[...seen.phases].join(',')}; ends ${state.phase}; fates ${fates.join(' ')}`;
}
