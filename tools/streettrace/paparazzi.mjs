/**
 * game/paparazzi.js traced (tools/streettrace.mjs): a celebrity's photographers in the real traffic
 * (24 vehicles). The taxi drives itself from junction to junction, on Loco Mode for part of every
 * other ride, and every minute and a half a celebrity waits at a kerb, gets in and gets out again: some rides shake the cars
 * off and some don't, and twice a car is written off with the celebrity aboard. `seen` is a box round the taxi.
 *
 * Lines: `S` the chase's state, `R n` a photographer's rig, `T n` its car, `F n` a flash, `E` what
 * happened (`lost`, `wreck`), `X` the taxi, `C` a checksum of the traffic.
 */
import * as THREE from 'three';
import { makeRng } from '../../src/util/rng.js';
import { createTraffic, TRUCK_CHANCE, CLASSIC_CHANCE } from '../../src/sim/traffic.js';
import { GRID_I, GRID_J } from '../../src/city/grid.js';
import { findRoute, planOrigin } from '../../src/game/route.js';
import { createPaparazzi, PAP_CARS } from '../../src/game/paparazzi.js';
import { cornerFor } from '../../src/game/fares.js';
import { DT, buildWorld, writeScenario } from './common.mjs';

/** Seconds between celebrities, how long each waits, when each gets out, and which stretch of every other ride is on Loco. */
const RIDE = { every: 90, waits: 12, aboard: 75, loco: [25, 50] };
/** Half the frame, for `seen`. */
const FRAME = { x: 24, z: 24 };

export function run({ seed, run, seconds = 720, every = 4, street, trace, scenarioPath }) {
  buildWorld(seed, street);
  const steps = Math.round(seconds * 60);
  const scene = new THREE.Scene();
  const traffic = createTraffic(makeRng(seed + 44), scene, 24, 24, TRUCK_CHANCE, 1, CLASSIC_CHANCE);
  const taxi = traffic.taxi;
  const pick = makeRng(run + 900);
  let events = [];
  let lost = 0;
  const seen = (x, z, margin) => Math.abs(x - taxi.x) < FRAME.x + margin && Math.abs(z - taxi.z) < FRAME.z + margin;
  const paparazzi = createPaparazzi({ scene, traffic, rng: makeRng(run + 61), seen, onLost: () => { lost += 1; events.push(['lost']); } });
  const rigs = Array.from({ length: PAP_CARS }, (_, n) => scene.getObjectByName(`paparazzi-${n}`));
  const flashes = Array.from({ length: 16 }, (_, n) => scene.getObjectByName(`paparazzi-flash-${n}`));

  // [step, which of the cars out] written off, and when the wreck is cleared away after it.
  const wrecks = [];
  const wreckAt = [RIDE.every * 2 + 30, RIDE.every * 4 + 25].map((s) => s * 60);
  let shell = null;
  let fare = null;
  let shots = 0;
  for (let step = 0; step < steps; step++) {
    const t = (step / 60) % RIDE.every;
    if (step % (RIDE.every * 60) === 0) { shots += paparazzi.state.shots; fare = { special: 'celeb', pickup: { i: pick.int(0, GRID_I), j: pick.int(0, GRID_J) } }; }
    if (!taxi.route.length) {
      const route = findRoute(planOrigin(taxi), { i: pick.int(0, GRID_I), j: pick.int(0, GRID_J) });
      if (route?.length) { taxi.route = route; taxi.routeConsumed = false; }
    }
    taxi.boost = Math.floor(step / 60 / RIDE.every) % 2 === 0 && t >= RIDE.loco[0] && t < RIDE.loco[1];
    if (shell && step === shell.until) { traffic.retireGuest(shell.car); shell = null; }
    traffic.update(DT);
    if (wreckAt.length && step >= wreckAt[0]) {
      const car = paparazzi.cars()[0];
      if (car) {
        wreckAt.shift();
        wrecks.push(step);
        car.crashed = true;
        const w = car.guestWreck();
        shell = { car, until: step + 240 };
        // As a sine and a cosine of twice the half-turn: three's `decompose` may hand back -q for q.
        const q = w.quaternion;
        events.push(['wreck', w.position.toArray(), 2 * (q.w * q.y + q.x * q.z), 1 - 2 * (q.x * q.x + q.y * q.y)]);
      }
    }
    const waits = t < RIDE.waits;
    paparazzi.update(DT, !waits && t < RIDE.aboard ? fare : null, waits ? fare : null, waits ? cornerFor(fare.pickup.i, fare.pickup.j) : null);
    for (const [kind, ...rest] of events) trace.line(step, 'E', kind, rest);
    events = [];
    if (step % every) continue;
    const s = paparazzi.state;
    trace.line(step, 'S', 'state', Boolean(s.fare), Boolean(s.stake), paparazzi.room(), s.behind, s.lost, s.shots, paparazzi.chasing(), paparazzi.cars().length);
    trace.line(step, 'X', 'taxi', taxi.x, taxi.z, taxi.v, taxi.yaw, taxi.route.length);
    rigs.forEach((g, n) => { if (g.visible) trace.line(step, 'R', n, g.position.toArray(), g.quaternion.toArray(), g.getObjectByName(`paparazzi-shooter-${n}`).rotation.y,
      Math.sign(g.getObjectByName(`paparazzi-shooter-${n}`).position.z) * g.getObjectByName(`paparazzi-shooter-${n}`).scale.x); });
    paparazzi.cars().forEach((c, n) => trace.line(step, 'T', n, c.state === 'turn' ? c.turn.id : c.lane.id, c.s, c.v, c.x, c.z, c.chase, c.crashed, c.route.length, c.route));
    flashes.forEach((f, n) => {
      if (f.material.visible) trace.line(step, 'F', n, f.position.toArray(), f.quaternion.toArray(), f.scale.x, f.material.uniforms.uStrength.value, scene.getObjectByName(`paparazzi-flash-pool-${n}`).position.toArray());
    });
    let sx = 0;
    let sz = 0;
    for (const c of traffic.cars) { sx += c.x; sz += c.z; }
    trace.line(step, 'C', 'traffic', traffic.cars.length, sx, sz);
  }
  shots += paparazzi.state.shots;
  writeScenario(scenarioPath, { seed, run, steps, every, dt: DT, ride: RIDE, frame: FRAME, wrecks, nodes: [] });
  return `${Math.ceil(seconds / RIDE.every)} celebrities, ${lost} shook them off, ${shots} flashes, ${wrecks.length} wrecks`;
}
