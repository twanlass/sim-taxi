/**
 * game/birds.js traced (tools/streettrace.mjs): the city's two flocks, built as main.js builds
 * them (L3196-3209: `chooseRoosts(city.decks, makeRng(seed + 155))`, then
 * `createBirds(scene, makeRng(run + 199 | 211), layout, { avoid, keepOut, roosts })`), each told
 * where the other is.
 *
 * What only the built city knows comes from street.json `birds` (tools/streetstate/birds.mjs): the
 * roof decks, the roosts the game chose from them, the lawns and the keep-outs. Checked here
 * before anything is traced: `parkAreas(layout)` under Node is the game's list, `chooseRoosts` on
 * the baked decks picks the game's roofs, and each flock built here has the game's count and wears
 * the game's plumage (so its rng stream is the game's).
 *
 * The taxi is scripted as the run goes and written into the scenario step by step (`path`: `[x, z]`
 * or null, which is `update(dt, null)`): every so often it drives a straight line through the
 * middle of a flock that is on the ground (a lawn or a roof, startled or too soon after landing to
 * be), with long stretches of no taxi at all so a flock leaves when its stay runs out, flies off,
 * waits, and comes back in, to a lawn or to a roof. Twice `takeOff()` is called on a flock that is
 * not on the ground (`ops`), which is its `settle()` path.
 *
 * Lines: `R k` a roost `chooseRoosts` picked; `F n` a flock's state (its area as an index into
 * lawns then roosts, `group.visible`, the pools' `castShadow`, `material.opacity`); `B n.i` a bird;
 * `E n up|down x z` on the step `flights`/`landings` moved, with what main.js's `cityOneShots`
 * (L7917) plays the sound at (`state.launch`, `centre()`); then the two `birds` groups' nodes and
 * the six pools.
 */
import * as THREE from 'three';
import { makeRng } from '../../src/util/rng.js';
import { createBirds, chooseRoosts, parkAreas } from '../../src/game/birds.js';
import { BIRD_STAND_Y, WING_ROOT } from '../../src/geometry/bird.js';
import { DT, buildWorld, kitTree, writeScenario } from './common.mjs';

const same = (a, b) => Math.abs(a - b) < 1e-12;
const sameRect = (a, b) => same(a.x0, b.x0) && same(a.x1, b.x1) && same(a.z0, b.z0) && same(a.z1, b.z1);

export function run({ seed, run, seconds = 1500, every = 20, street, trace, scenarioPath }) {
  const layout = buildWorld(seed, street);
  const baked = street.birds;
  if (!baked?.decks) throw new Error('street.json has no birds.decks: run tools/streetstate.mjs --only birds');
  if (baked.constants.BIRD_STAND_Y !== BIRD_STAND_Y || baked.constants.WING_ROOT.z !== WING_ROOT.z) throw new Error('street.json is stale');

  const parks = parkAreas(layout);
  if (parks.length !== baked.parks.length || parks.some((a, n) => !sameRect(a, baked.parks[n]))) {
    throw new Error('parkAreas under Node is not the game\'s list');
  }
  const roosts = chooseRoosts(baked.decks, makeRng(seed + 155));
  if (roosts.length !== baked.roosts.length || roosts.some((a, n) => !sameRect(a, baked.roosts[n]) || a.y !== baked.roosts[n].y
    || a.keep.length !== baked.roosts[n].keep.length || a.keep.some((k, i) => !sameRect(k, baked.roosts[n].keep[i])))) {
    throw new Error('chooseRoosts on the baked decks is not the game\'s choice');
  }
  roosts.forEach((a, k) => trace.line(0, 'R', k, a.x0, a.x1, a.z0, a.z1, a.y, a.inset, a.keep.length, a.keep.map((r) => [r.x0, r.x1, r.z0, r.z1])));
  const areas = [...parks, ...roosts];

  const scene = new THREE.Scene();
  const flocks = [];
  for (const offset of [199, 211]) {
    flocks.push(createBirds(scene, makeRng(run + offset), layout, {
      avoid: (state) => flocks.filter((f) => f.state !== state).map((f) => f.state.area),
      keepOut: baked.keepOut,
      roosts,
    }));
  }
  flocks.forEach((f, n) => {
    if (f.meshes[0].name !== `birds-${n}-body`) throw new Error(`flock ${n} is named ${f.meshes[0].name}`);
    if (f.birds.length !== baked.counts[n]) throw new Error(`flock ${n} has ${f.birds.length} birds, the game's has ${baked.counts[n]}`);
    const tints = f.meshes[0].instanceColor.array;
    if (baked.tints[n].some((v, k) => v !== tints[k])) throw new Error(`flock ${n} does not wear the game's plumage`);
  });

  const steps = Math.round(seconds * 60);
  const roots = flocks.map((f) => f.group);
  const nodes = kitTree(roots);

  // --- The taxi ---------------------------------------------------------------------
  // A visit every 37 s, the flocks taken in turn, except in the quiet stretches (no taxi at all:
  // `update(dt, null)`), where a flock leaves only because its stay ran out.
  const QUIET = [[300, 520], [840, 1000], [1250, 1340]];
  const quiet = (s) => QUIET.some(([a, b]) => s >= a && s < b);
  const VISIT = 37 * 60;
  const SPEED = 10;
  const REACH = 36;
  let pass = null;
  let visits = 0;
  const path = [];
  const ops = [];
  // `takeOff()` on a flock that is coming in, then on one that has gone: the first of each past
  // these times.
  const wants = [
    { from: 150 * 60, when: (f) => f.state.mode === 'in' && f.state.fade > 0.5, flock: 0 },
    { from: 700 * 60, when: (f) => f.state.mode === 'gone' && f.state.wait < 5, flock: 1 },
  ];
  const tally = { up: 0, down: 0, startled: 0, roofLandings: 0, modes: new Set() };

  const dump = (step, pools) => {
    flocks.forEach((f, n) => {
      const s = f.state;
      trace.line(step, 'F', n, s.mode, areas.indexOf(s.area), s.fade, s.flights, s.landings, s.settled, s.stay, s.wait, s.alt,
        s.standY, s.top, s.launch.x, s.launch.z, s.t, f.group.visible, f.meshes[0].castShadow, f.material.opacity);
      f.birds.forEach((b, i) => trace.line(step, 'B', `${n}.${i}`, b.x, b.y, b.z, b.yaw, b.roll, b.pitch, b.wobble, b.flap, b.sweep,
        b.flapPhase, b.phase, b.walk, b.tx, b.tz, b.dwell, b.stepPhase, b.peck, b.moving, b.speed, b.vy, b.airT, b.delay, b.yawWant,
        b.ex, b.ez, b.lx, b.lz, b.u, b.pathLen, b.down));
    });
    trace.nodes(step, roots);
    if (pools) trace.pools(step, roots);
  };

  dump(0, true);
  const counts = flocks.map((f) => ({ up: f.state.flights, down: f.state.landings }));
  for (let step = 1; step <= steps; step++) {
    const sec = step / 60;
    for (const w of wants) {
      if (!w.done && step >= w.from && w.when(flocks[w.flock])) {
        w.done = true;
        ops.push({ step, flock: w.flock, op: 'takeOff' });
        flocks[w.flock].takeOff();
        counts[w.flock].settles = (counts[w.flock].settles ?? 0) + 1;
      }
    }
    if (!pass && step % VISIT === 0 && !quiet(sec)) {
      const order = visits % 2 === 0 ? [0, 1] : [1, 0];
      const n = order.find((k) => flocks[k].state.mode === 'ground');
      if (n !== undefined) {
        const c = flocks[n].centre();
        const a = visits * 2.399963;         // the golden angle: a different way in each time
        pass = { x: c.x - Math.cos(a) * REACH, z: c.z - Math.sin(a) * REACH, dx: Math.cos(a), dz: Math.sin(a), left: Math.round((2 * REACH / SPEED) * 60) };
      }
      visits += 1;
    }
    let taxi = null;
    if (pass) {
      taxi = { x: pass.x, z: pass.z };
      pass.x += pass.dx * SPEED * DT;
      pass.z += pass.dz * SPEED * DT;
      if (--pass.left <= 0) pass = null;
    } else if (!quiet(sec)) {
      taxi = { x: 400, z: 400 };            // out of the city: a taxi that is nowhere near
    }
    path.push(taxi ? [taxi.x, taxi.z] : null);

    for (const flock of flocks) flock.update(DT, taxi);

    let event = false;
    flocks.forEach((f, n) => {
      const c = counts[n];
      tally.modes.add(f.state.mode);
      if (f.state.flights !== c.up) {
        trace.line(step, 'E', n, 'up', f.state.launch.x, f.state.launch.z);
        tally.up += 1;
        if (pass || (taxi && taxi.x !== 400)) tally.startled += 1;
        event = true;
      }
      if (f.state.landings !== c.down) {
        const p = f.centre();
        trace.line(step, 'E', n, 'down', p.x, p.z);
        tally.down += 1;
        if (f.state.area.roof) tally.roofLandings += 1;
        event = true;
      }
      c.up = f.state.flights;
      c.down = f.state.landings;
    });
    if (event || step % every === 0) dump(step, event || step % (every * 5) === 0);
  }

  writeScenario(scenarioPath, { seed, run, steps, every, dt: DT, path, ops, nodes });
  return `${flocks.map((f) => f.birds.length).join(' + ')} birds; ${tally.up} take-offs (${tally.startled} with the taxi passing), ${tally.down} landings ` +
    `(${tally.roofLandings} on a roof), ${ops.length} takeOff() calls off the ground; modes ${[...tally.modes].join(' ')}`;
}
