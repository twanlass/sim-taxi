/**
 * game/fire.js traced (tools/streettrace.mjs): the building fire and its engine, in the real
 * traffic (`createTraffic` as tools/trace.mjs builds it, stepped before the fire each frame as
 * main.js does), built as main.js L3545 builds it, through six fires:
 *
 *   1  plain: the wait (held off for its first 20 s by `blocked`), a site picked, flames and smoke,
 *      the engine entering as a guest, routing there, stopping, the lane closed, the ladder, the
 *      jet and its splashes, steam, the ladder stowed, the engine leaving and dissolving;
 *   2  picked with rain forecast over the east half of the map (`rainSoon`), so the site comes out
 *      of the west half only;
 *   3  rained on from 10 s in (`rainAt` 0.8): doused before or while the engine is on its way;
 *   4  the engine wrecked 4 s in, on its way (`crashed` set by hand, as a collision would): nobody
 *      comes, so it burns out on its own after RESPONSE_MAX and is retired once the smoke has gone;
 *   5  drizzle (0.5) from 25 s in: steam over a fire the hose or the rain finishes;
 *   6  plain again, after ten seconds in which rain is forecast everywhere (nowhere qualifies, and
 *      the countdown retries every RETRY_WAIT), and so on to the end of the run.
 * `blocked` also holds for 30 s from the middle of the run. The rain and the wreck are keyed off
 * `state.fires` and the step, so the Swift side scripts them the same. The taxi is the traffic's
 * own, driving itself round the city: where a fire breaks out and which corner the engine leaves
 * by both follow it.
 *
 * Lines: `S` the state, `X` the taxi, `SITE` the site while there is one, `T` the engine's car, `PS` each pool's
 * live count and the sums of its motes' positions and alphas (every sample), `C` every car in
 * traffic (every 60 steps, to tell a difference in the fire from one in the traffic under it),
 * `N` the engine's nodes, and the three pools in full every 60 steps.
 */
import * as THREE from 'three';
import { makeRng } from '../../src/util/rng.js';
import { createTraffic, TRUCK_CHANCE, CLASSIC_CHANCE } from '../../src/sim/traffic.js';
import { createFire } from '../../src/game/fire.js';
import { DT, buildWorld, kitTree, writeScenario } from './common.mjs';

export function run({ seed, run, seconds = 1260, every = 6, street, trace, scenarioPath }) {
  const layout = buildWorld(seed, street);
  const scene = new THREE.Scene();
  const traffic = createTraffic(makeRng(seed + 44), scene, 24, 24, TRUCK_CHANCE, 1, CLASSIC_CHANCE);
  const steps = Math.round(seconds * 60);
  const BLOCKED_UNTIL = 20 * 60;
  const BLOCKED_MID = [Math.round(steps / 2), Math.round(steps / 2) + 30 * 60];
  let step = 0;
  let nowhereUntil = -1;   // rain forecast everywhere until this step: no site qualifies
  let fire = null;
  const fires = () => fire?.state.fires ?? 0;
  fire = createFire({
    rng: makeRng(run + 611), scene, blocks: layout, traffic,
    blocked: () => step < BLOCKED_UNTIL || (step >= BLOCKED_MID[0] && step < BLOCKED_MID[1]),
    soon: false,
    rainAt: () => (fires() === 3 && fire.state.t > 10 ? 0.8 : fires() === 5 && fire.state.t > 25 ? 0.5 : 0),
    rainSoon: (x) => (step < nowhereUntil || (fires() === 1 && x > 0) ? 1 : 0),
  });
  const { state, engine } = fire;
  const pools = [['fire-flames', fire.flames], ['fire-smoke', fire.smoke], ['fire-water', fire.water]];
  const roots = [engine.group, fire.flames.mesh, fire.smoke.mesh, fire.water.mesh];
  writeScenario(scenarioPath, { seed, run, steps, every, dt: DT, blockedUntil: BLOCKED_UNTIL, blockedMid: BLOCKED_MID, nodes: kitTree(roots) });

  const at = (c) => (c.state === 'turn' ? c.turn.id : c.lane.id);
  let wrecked = false;
  const phases = new Set();
  let retries = 0;
  let held = 0;
  const taxi = traffic.taxi;
  for (step = 0; step < steps; step++) {
    traffic.update(DT);
    // The wreck is taken out of the traffic the step after, as the end of a run would take it.
    if (wrecked && wrecked !== true) { traffic.retireGuest(wrecked); wrecked = true; }
    if (!wrecked && state.fires === 4 && state.truck && state.t > 4) { state.truck.crashed = true; wrecked = state.truck; }
    if (nowhereUntil < 0 && state.fires === 5 && state.phase === 'waiting' && state.cooldown < 6) nowhereUntil = step + 600;
    const before = state.cooldown;
    fire.update(DT);
    if (state.phase === 'waiting' && state.cooldown > before) retries += 1;
    if (state.phase === 'waiting' && state.cooldown === before) held += 1;
    phases.add(state.phase);
    if (step % every) continue;
    trace.line(step, 'S', state.phase, state.cooldown, state.heat, state.t, state.phaseT, state.parked, state.rig, state.aimYaw,
      state.fade, state.fading, state.flash, state.fires, state.arrived, state.extinguished, state.rainedOut, state.rained,
      state.landed, state.waterMiss, Boolean(state.dispatched), state.dispatchRetry ?? 0, Boolean(state.doused),
      state.exit ? [state.exit.i, state.exit.j] : [-1, -1], fire.active());
    trace.line(step, 'X', at(taxi), taxi.x, taxi.z, taxi.i, taxi.j, taxi.v);
    const s = state.site;
    if (s) trace.line(step, 'SITE', s.lane.id, s.laneKey.d, s.laneKey.i, s.laneKey.j, s.stopS, s.x, s.z, s.y, s.height, s.nx, s.nz, s.ax, s.az, s.stopX, s.stopZ);
    const t = state.truck;
    if (t) trace.line(step, 'T', at(t), t.s, t.v, t.x, t.z, t.yaw, t.roadblock === Infinity ? 'inf' : t.roadblock, t.chase, t.route?.length ?? 0, t.crashed, t.wheelAngle);
    for (const [name, pool] of pools) {
      const alpha = pool.mesh.geometry.getAttribute('aAlpha').array;
      let sx = 0; let sy = 0; let sz = 0; let sa = 0;
      for (let k = 0; k < alpha.length; k++) { if (alpha[k] > 0) { sx += pool.px[k]; sy += pool.py[k]; sz += pool.pz[k]; sa += alpha[k]; } }
      trace.line(step, 'PS', name, pool.live(), sx, sy, sz, sa);
    }
    trace.line(step, 'O', 'opacity', engine.faders.map((m) => m.opacity));
    trace.nodes(step, [engine.group]);
    if (step % 60 === 0) {
      traffic.cars.forEach((c, k) => trace.line(step, 'C', k, at(c), c.s, c.v, c.x, c.z));
      trace.pools(step, roots);
    }
  }
  return `${retries} retries with nowhere to burn, ${held} steps held by blocked; ${state.fires} fires, ${state.arrived} arrived, ${state.extinguished} put out, ${state.rainedOut} rained out, ` +
    `${state.landed} motes landed (worst ${state.waterMiss.toFixed(2)} off the wall); phases ${[...phases].join(' ')}`;
}
