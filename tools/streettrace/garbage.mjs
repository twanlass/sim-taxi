/**
 * game/garbage.js traced (tools/streettrace.mjs): the bag piles and the garbage truck's round, in
 * the real traffic (24 vehicles, as tools/trace.mjs builds it), built as main.js builds it
 * (L2843). The run holds `blocked` for its first seconds, then lets the truck come on as a guest,
 * route to each pile, stop, take the bags and move on, while the piles it has emptied grow back
 * and it comes round again. Twice the truck is wrecked (`crashed`, as sim/collisions.js leaves
 * it): once in the middle of a collection, once on the road; it is retired from the traffic the
 * step after, and the next one comes on after RESPAWN_WAIT. For a minute every pile's lane is
 * closed by something else (`setClosedLanes(ids, 'trace')`, as roadworks would), so no pile can be
 * chosen and the truck wanders junction to junction asking again.
 *
 * Lines: `G` the module's state, `T` the truck, `PL n` a pile, `B n.k` a bag, `CL` which piles'
 * lanes are closed, `C` a checksum of the whole traffic, `E puff ...` a diesel puff handed to the
 * dust pool, `E spawn`/`E crash`/`E wreck` (what `guestWreck` hands the crash)/`E shut`, then the nodes (the `garbage` group and the truck) and the two
 * bag pools.
 */
import * as THREE from 'three';
import { makeRng } from '../../src/util/rng.js';
import { createTraffic, TRUCK_CHANCE, CLASSIC_CHANCE, isLaneClosed, setClosedLanes } from '../../src/sim/traffic.js';
import { planTrashPiles, createGarbage, PROP_KEEP_OUT, PILE_R } from '../../src/game/garbage.js';
import { DT, buildWorld, kitTree, writeScenario } from './common.mjs';

export function run({ seed, run, seconds = 900, every = 4, street, trace, scenarioPath }) {
  const layout = buildWorld(seed, street);
  const baked = street.garbage;
  const plan = planTrashPiles(makeRng(seed + 733), layout, baked.keepOut);
  // The plan made here must be the game's own, or the field or the keep-outs are not.
  if (plan.length !== baked.plan.length || plan.some((p, n) => p.x !== baked.plan[n].x || p.z !== baked.plan[n].z || p.lane.id !== baked.plan[n].lane)) {
    throw new Error('planTrashPiles under Node is not the plan the game made');
  }
  if (baked.constants.PROP_KEEP_OUT !== PROP_KEEP_OUT || baked.constants.PILE_R !== PILE_R) throw new Error('street.json is stale');
  const steps = Math.round(seconds * 60);

  const scene = new THREE.Scene();
  const traffic = createTraffic(makeRng(seed + 44), scene, 24, 24, TRUCK_CHANCE, 1, CLASSIC_CHANCE);
  const events = [];
  const dust = {
    add: (x, z, yaw, size, spread, tint, y, drift, opacity) => events.push(['puff', x, z, yaw, size, spread, tint.getHexString(), y, drift, opacity]),
    update: () => {},
  };
  // `blocked` for the first 12 seconds and for a minute in the middle (nothing waits then: the
  // truck is already out, which is the point: it only gates the spawn).
  const BLOCK = [[0, 12 * 60], [Math.round(steps * 0.45), Math.round(steps * 0.45) + 3600]];
  // Every pile's lane closed by another source for 63 seconds: nothing to choose, so it wanders.
  const SHUT = [Math.round(steps * 0.55), Math.round(steps * 0.62)];
  let step = 0;
  const garbage = createGarbage({
    rng: makeRng(run + 731), scene, traffic, plan,
    blocked: () => BLOCK.some(([a, b]) => step >= a && step < b),
    soon: false,
    exhaust: { dust, rng: makeRng(run + 737) },
  });
  const rig = garbage.truckMesh;
  const roots = [garbage.group, rig.group];
  const nodes = kitTree(roots);
  const state = garbage.state;

  // The wrecks: the first collection past a third of the run with two bags thrown, and the first
  // stretch of driving past two thirds of it. Decided here as the run goes and written into the
  // scenario, so the Swift side wrecks it on the same steps.
  const crashes = [];
  const wants = [
    { from: Math.round(steps * 0.3), when: () => state.phase === 'collecting' && state.tossed >= 2 },
    { from: Math.round(steps * 0.7), when: () => state.phase === 'driving' && state.t > 4 },
  ];
  let retire = null;
  let spawns = 0;
  let had = null;
  for (step = 0; step < steps; step++) {
    if (retire) { traffic.retireGuest(retire); retire = null; }
    if (step === SHUT[0]) { setClosedLanes(plan.map((p) => p.lane.id), 'trace'); events.push(['shut', 1]); }
    if (step === SHUT[1]) { setClosedLanes([], 'trace'); events.push(['shut', 0]); }
    const want = wants[crashes.length];
    if (want && step >= want.from && state.truck && want.when()) {
      state.truck.crashed = true;
      retire = state.truck;
      crashes.push(step);
      events.push(['crash']);
      // What sim/collisions.js does through `wreckShell`: the guest hands over its own shell.
      const shell = state.truck.guestWreck();
      events.push(['wreck', shell.position.toArray(), shell.quaternion.toArray(), shell.visible, rig.shell.visible]);
    }
    traffic.update(DT);
    garbage.update(DT);
    if (state.truck && state.truck !== had) { spawns += 1; events.push(['spawn', state.truck.lane.id, state.truck.s]); }
    had = state.truck;
    for (const e of events) trace.line(step, 'E', ...e);
    events.length = 0;
    if (step % every) continue;
    const tr = state.truck;
    trace.line(step, 'G', state.phase, state.t, state.wait, state.lid, state.slamAt, state.joltAt, state.clock, state.fade,
      state.fading, state.tossed, state.landed, state.collected, state.bagsIn, state.target ? garbage.piles.indexOf(state.target) : null,
      Boolean(tr), garbage.bagsOnKerb(), rig.faders[0].opacity);
    if (tr) {
      trace.line(step, 'T', tr.state === 'turn' ? tr.turn.id : tr.lane.id, tr.s, tr.v, tr.x, tr.z, tr.yaw, tr.jolt, tr.roadblock,
        tr.braking, tr.wheelAngle, tr.route.length, tr.route);
    }
    garbage.piles.forEach((p, n) => {
      trace.line(step, 'PL', n, p.state, p.refillAt, p.first, p.bags.length);
      p.bags.forEach((b, k) => trace.line(step, 'B', `${n}.${k}`, b.state, b.t, b.yaw, b.scale, b.from.toArray(), b.to.toArray(), b.spin.toArray()));
    });
    trace.line(step, 'CL', 'closed', garbage.piles.map((p) => isLaneClosed(p.lane.id)));
    let sx = 0;
    let sz = 0;
    for (const c of traffic.cars) { sx += c.x; sz += c.z; }
    trace.line(step, 'C', 'traffic', traffic.cars.length, sx, sz);
    trace.nodes(step, roots);
    trace.pools(step, roots);
  }
  writeScenario(scenarioPath, { seed, run, steps, every, dt: DT, block: BLOCK, shut: SHUT, crashes, nodes });
  return `${plan.length} piles, ${spawns} trucks, ${state.collected} piles cleared by the last, ${state.bagsIn} bags in, wrecked at ${crashes.join(', ')}`;
}
