/**
 * game/ambulance.js traced (tools/streettrace.mjs), with the skaters it needs: both in the real traffic, as
 * tools/ambulance.mjs plays them. The taxi is held a block from the park, in sight of it, so a call starts as
 * soon as it can; once the ambulance is home it is held at the far end of town, which is what lets the skater
 * back on the deck with a cast, and then by the park again for a second call. On the way back to the ambulance
 * the stretcher is hit (the watch is set on it for a few frames), and the second ambulance is wrecked at the
 * kerb (`crashed` by hand, as a collision would).
 *
 * Lines: `S` the state, `T` the ambulance's car, `C` each of the crew, `R` each skater, `J` the joints of the
 * crew and the skaters in the world, `N` the ambulance's nodes, `X` every car (every 60 steps).
 */
import * as THREE from 'three';
import { makeRng } from '../../src/util/rng.js';
import { createProps } from '../../src/city/props.js';
import { createHospitalBridge } from '../../src/city/hospital.js';
import { createTraffic, placeCar, TRUCK_CHANCE, CLASSIC_CHANCE } from '../../src/sim/traffic.js';
import { createSkaters } from '../../src/game/skaters.js';
import { createAmbulance } from '../../src/game/ambulance.js';
import { createTaxiWatch } from '../../src/game/scatter.js';
import { DIR } from '../../src/city/grid.js';
import { DT, buildWorld, kitTree, writeScenario } from './common.mjs';

const JOINTS = ['chest', 'legL', 'legR', 'shinL', 'shinR', 'armL', 'armR', 'foreL', 'foreR'];

function binaryInsertion(a, compare) {
  for (let start = 1; start < a.length; start++) {
    let left = 0;
    let right = start;
    const pivot = a[start];
    while (left < right) {
      const mid = left + ((right - left) >> 1);
      if (compare(pivot, a[mid]) < 0) right = mid; else left = mid + 1;
    }
    a.copyWithin(left + 1, left, start);
    a[left] = pivot;
  }
  return a;
}

export function run({ seed, run, seconds = 330, every = 6, street, trace, scenarioPath }) {
  const layout = buildWorld(seed, street);
  const park = createProps(makeRng(seed + 33), layout).skatepark;
  const hospital = createHospitalBridge({ y: 0.15 }).at;
  const scene = new THREE.Scene();
  const traffic = createTraffic(makeRng(seed + 44), scene, 12, 12, TRUCK_CHANCE, 1, CLASSIC_CHANCE);
  const watch = createTaxiWatch();
  // The skaters are dealt by `sort(() => rng.next() - 0.5)`, and how often that draws is the engine's business.
  // The app sorts as node 25 does (`v8Sort`, Game/Skaters.swift), and older ones draw once more.
  const sort = Array.prototype.sort;
  // eslint-disable-next-line no-extend-native
  Array.prototype.sort = function insertion(compare) { return this.length > 1 && this.length < 5 && compare ? binaryInsertion(this, compare) : sort.call(this, compare); };
  let skaters;
  try { skaters = createSkaters(scene, makeRng(run + 349), park, { deep: true, watch, ramps: true }); } finally { Array.prototype.sort = sort; }
  const amb = createAmbulance({ rng: makeRng(run + 617), scene, traffic, skaters, hospital, watch, soon: true });
  const { state } = amb;
  const taxi = traffic.taxi;
  const steps = Math.round(seconds * 60);
  writeScenario(scenarioPath, { seed, run, steps, every, dt: DT, nodes: kitTree([amb.van.group]) });

  let hit = -1;
  let wrecked = null;
  const phases = [];
  const world = new THREE.Vector3();
  for (let step = 0; step < steps; step++) {
    const away = state.delivered === 1 && state.patient;
    if (away) placeCar(taxi, DIR.PX, 1, 0, 3); else placeCar(taxi, DIR.PX, 3, 4, 3);
    taxi.v = 0; taxi.roadblock = Infinity;
    if (state.delivered === 1 && !state.patient && state.cooldown > 5) state.cooldown = 5;
    traffic.update(DT);
    watch.update(DT, taxi, 0);
    if (hit < 0 && state.phase === 'back' && state.t > 1.5) hit = step;
    if (hit >= 0 && step === hit) watch.set({ x: state.x - 0.5, z: state.z, yaw: 0, vx: 11, vz: 0 });
    if (wrecked) { traffic.retireGuest(wrecked); wrecked = null; }
    if (state.calls === 2 && state.phase === 'out' && state.t > 1 && state.truck && !state.truck.crashed) { state.truck.crashed = true; wrecked = state.truck; }
    skaters.update(DT);
    amb.update(DT);
    if (phases.at(-1) !== state.phase) phases.push(state.phase);
    if (step % every) continue;
    trace.line(step, 'S', state.phase, state.t, state.cooldown, state.resting, state.fade, state.fading, state.doors, state.aboard, state.backIn,
      state.leg, state.way.length, state.x, state.z, state.yaw, Boolean(state.knock), state.calls, state.pickups, state.delivered, state.knocked, amb.people.visible);
    const t = state.truck;
    if (t) trace.line(step, 'T', t.state === 'turn' ? t.turn.id : t.lane.id, t.s, t.v, t.x, t.z, t.yaw, t.route?.length ?? 0, t.crashed);
    const joints = (tag, who) => {
      for (const n of JOINTS) { who.joints[n].updateWorldMatrix(true, false); trace.line(step, 'J', tag, n, world.setFromMatrixPosition(who.joints[n].matrixWorld).toArray()); }
    };
    amb.crew.forEach((c) => {
      trace.line(step, 'C', c.n, c.root.visible, c.dodging, c.x, c.y, c.z, c.yaw, c.speed);
      if (amb.people.visible && c.root.visible) joints(`c${c.n}`, c.person);
    });
    skaters.riders.forEach((r, k) => {
      trace.line(step, 'R', k, r.mode, r.foot?.phase ?? '-', Boolean(r.away), Boolean(r.cast), r.u, r.v, r.s, r.holder.getWorldPosition(world).toArray());
      joints(`r${k}`, r.person);
    });
    trace.nodes(step, [amb.van.group]);
    if (step % 60 === 0) traffic.cars.forEach((c, k) => trace.line(step, 'X', k, c.s, c.v, c.x, c.z));
  }
  return `${state.calls} calls, ${state.pickups} picked up, ${state.delivered} delivered, ${state.knocked} knocked; ${phases.join(' ')}`;
}
