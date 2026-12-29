/**
 * The two things the taxi knocks about on its way through, traced (tools/streettrace.mjs): the wooden fences
 * (game/fencesmash.js) and the parked ramp trucks' cones (game/ramptruck.js), with the taxi scripted.
 *
 * It drives square through each fence at a different speed, on the wheel and in reverse, once along one at a slant,
 * once over the top (`air`) and once crashed; then through each truck's cones; then round again over what
 * is left, and after a stretch far away, once more. `restore`/`reset` half way through. The ground is the
 * road's height on a strip across the alley, so some boards land in it and shrink away.
 *
 * Fences throw with `Math.random` on the web and a stream of their own on the app: here both are `makeRng(run + 963)`.
 *
 * Lines: `H` a hit, `K` a cone knocked, `B` whether the trucks' beacons are lit; `F run.k` a piece that is moving; then the pools.
 */
import * as THREE from 'three';
import { readFileSync } from 'node:fs';
import { makeRng } from '../../src/util/rng.js';
import { createFences } from '../../src/game/fencesmash.js';
import { createRampTrucks } from '../../src/game/ramptruck.js';
import { ROAD_Y } from '../../src/sim/traffic.js';
import { KERB_H } from '../../src/city/ground.js';
import { DT, buildWorld, writeScenario } from './common.mjs';

const DATA = 'native/RocketRides/Data';

export function run({ seed, run, every = 2, street, trace, scenarioPath }) {
  buildWorld(seed, street);
  const { fences: plan } = JSON.parse(readFileSync(`${DATA}/world.json`, 'utf8'));
  const { rampTrucks } = JSON.parse(readFileSync(`${DATA}/game.json`, 'utf8'));
  const strip = [Math.min(...plan.map((f) => f.x0)) + 1, Math.min(...plan.map((f) => f.x0)) + 12];
  const ground = (x) => (x > strip[0] && x < strip[1] ? ROAD_Y : KERB_H + 0.01);
  let height = 0;
  const fences = createFences(plan, { roadY: ROAD_Y, airborne: () => height });
  const scene = new THREE.Scene();
  const cones = createRampTrucks(scene, rampTrucks, makeRng(run + 813));

  // A pass a second and a half: `[x, z, yaw, v, air, crashed]` a frame.
  const passes = [];
  const through = (cx, cz, yaw, v, extra = {}) => passes.push({ cx, cz, yaw, v, ...extra });
  const speeds = [16, 9, 24, 1.4, 12, 0.6];
  for (let round = 0; round < 2; round++) {
    plan.forEach((f, k) => {
      const len = Math.hypot(f.x1 - f.x0, f.z1 - f.z0);
      const at = (u) => [f.x0 + (f.x1 - f.x0) * u, f.z0 + (f.z1 - f.z0) * u];
      const square = Math.atan2(-(f.x1 - f.x0) / len, -(f.z1 - f.z0) / len);
      const flip = (k + round) % 2 ? Math.PI : 0;
      through(...at(0.507), square + flip, speeds[(k + round) % speeds.length], { air: k === 1 && round === 0 ? 3 : 0 });
      through(...at(0.3), square + 0.6, k % 2 ? -8 : 20, { crashed: k === 3 && round === 0 });
      through(...at(0.8), square + 1.35, 14);
    });
    for (const p of rampTrucks) {
      const yaw = Math.atan2(-p.dz, p.dx);
      through(p.x - p.dx * 1.4, p.z, yaw + round * 0.2, 14 + round * 10, { stop: 30 });
      through(p.x - p.dx * 1.4 - p.dz, p.z + p.dx, yaw + Math.PI, 1.5);
    }
    through(400, 400, 0, 10);
  }
  const FRAMES = 90;
  const path = passes.flatMap(({ cx, cz, yaw, v, air = 0, crashed = false, stop = FRAMES }) => Array.from({ length: FRAMES }, (_, n) => {
    const s = (Math.min(n, stop) - 30) * DT * v;
    return [cx + Math.cos(yaw) * s, cz - Math.sin(yaw) * s, yaw, v, air, crashed];
  }));
  for (let k = 0; k < 400; k++) path.push([400, 400, 0, 0, 0, false]);
  const steps = path.length;
  const resetAt = FRAMES * (passes.length / 2);

  let hits = 0;
  let knocks = 0;
  let step = 0;
  fences.onSmash((h) => { hits += 1; trace.line(step, 'H', h.name, h.first, h.boards, h.x, h.z, h.v, h.dx, h.dz); });
  cones.onKnock(({ v }) => { knocks += 1; trace.line(step, 'K', 'cone', v); });
  const rng = makeRng(run + 963);
  const real = Math.random;
  Math.random = () => rng.next();
  for (; step < steps; step++) {
    if (step === resetAt) { fences.restore(); cones.reset(); }
    const [x, z, yaw, v, air, crashed] = path[step];
    height = air;
    // The cones ask the traffic model how high it is, and a car on no hop is on the road.
    cones.update(DT, { x, z, yaw, v, staged: false, hopFrom: null });
    fences.update(DT, { x, z, yaw, v, crashed, staged: false }, ground);
    if (step % every) continue;
    trace.line(step, 'B', 'beacon', cones.emissiveMeshes[0].visible);
    fences.runs.forEach((r) => {
      for (const p of r.pieces) {
        if (!r.moving.has(p)) continue;
        trace.line(step, 'F', `${r.name}.${p.i}`, p.kind, p.state, p.pos.toArray(), p.vel.toArray(), p.spin, p.age, p.lean, p.leanV, p.size.toArray());
      }
    });
    trace.pools(step, [fences.group, scene]);
  }
  Math.random = real;
  // Neither pool's paint ever changes: the app keeps the colours the kit baked and hands none over.
  trace.lines = trace.lines.filter((l) => !/^\d+ IC /.test(l));
  writeScenario(scenarioPath, { seed, run, steps, every, dt: DT, path, resetAt, strip });
  return `${hits} hits on ${plan.length} fences, ${knocks} cones knocked`;
}
