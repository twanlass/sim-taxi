/**
 * game/roadwork.js traced (tools/streettrace.mjs): a roadworks zone's whole life, several times
 * over, with a scripted taxi (a plain object with a car's fields: `x z v s lane crashed hopFrom`,
 * and the `jolt*` the zone writes back) and scripted ambient cars.
 *
 * The script reacts to where the zone was put, so it is written while the web module runs and the
 * Swift side replays it step by step. Each cycle: wait out the cooldown far away (the first try
 * refused: every side street has a car on it, so the retry is taken too), then one of
 *   through   drive a closed lane end to end: the near trestle (onSmash), cones, rubble and
 *             sawhorses (onBump), the far trestle from behind (onSmash with `exit`), the crew
 *             running, fading, the zone packing up and going;
 *   other     the same down the other lane, backwards-signed speed off the lane first;
 *   crawl     through at a crawl too slow to knock anything, then again at speed;
 *   crash     the taxi wrecks halfway through (the zone freezes but the bounce is let go);
 *   air       through with `hopFrom` set part of the way (rubble ignored, the leave withheld);
 *   spook     onto the lane short of the trestle, the crew spooked without a smash, then
 *             `reset()` with the zone standing (onCleared);
 * and `reset()` before the next, as a new run does.
 *
 * Lines: `S` the zone's state, `G` the group, `T` the taxi's jolt, `B` a barrier, `C`/`H` a cone or
 * sawhorse, `K` a splinter, `R` a rubble pile, `W` a worker with the last pose it was asked for,
 * `P` a worker's rig as that pose left it (the figure's group, rig, chest and the nine pieces),
 * `M` the opacities, `E` an event, `Q` the meshes built on placement (attribute sums), `N` the transforms the zone poses (the group, each barrier's
 * holder and its two halves, each worker's holder), `I*` the three pools.
 */
import * as THREE from 'three';
import { makeRng } from '../../src/util/rng.js';
import { cityNetwork } from '../../src/city/roadnet.js';
import { createRoadwork } from '../../src/game/roadwork.js';
import { DT, buildWorld, kitTree, writeScenario } from './common.mjs';

/** The figure's parts the crew's poses move, in Game/Person.swift's names. */
const RIG = ['person', 'person-rig', 'chest', 'torso', 'legL', 'legR', 'armL', 'armR', 'shinL', 'shinR', 'foreL', 'foreR'];

export function run({ seed, run, seconds = 520, every = 3, street, trace, scenarioPath }) {
  buildWorld(seed, street);
  const net = cityNetwork();
  const steps = Math.round(seconds * 60);
  const rng = makeRng(run + 9001);

  // --- As main.js builds it (L3357), with a camera of the trace's own ---------------------------
  // An orthographic camera that keeps one offset from the taxi, so the Swift side can project with
  // one constant matrix: ndc(p) = PV0 * (p - taxi).
  const CAM = { x: 50, y: 65, z: 50 };
  const camera = new THREE.OrthographicCamera(-40, 40, 20, -20, 0.1, 1000);
  const aim = (x, z) => {
    camera.position.set(x + CAM.x, CAM.y, z + CAM.z);
    camera.lookAt(x, 0, z);
    camera.updateMatrixWorld(true);
  };
  aim(0, 0);
  const pv0 = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).toArray();
  // Two points on streets the zone must keep clear of (main.js passes the doughnut shop's cars).
  const sideEdges = net.edges.filter((e) => e.klass === 'side');
  const keepClear = [0, 7].map((k) => {
    const e = sideEdges[k % sideEdges.length];
    const m = e.curve.at(e.curve.length * 0.4);
    return { x: m.x + 0.6, z: m.z - 0.4 };
  });
  const scene = new THREE.Scene();
  const roadwork = createRoadwork(makeRng(run + 177), scene, camera, { keepClear });
  const events = [];
  roadwork.onPlaced((e) => events.push(['placed', e.edge.id, e.ends.map((n) => [n.i, n.j])]));
  roadwork.onSmash((e) => events.push(['smash', e.x, e.z, e.v, e.exit]));
  roadwork.onBump((e) => events.push(['bump', e.amp]));
  roadwork.onCleared((e) => events.push(['cleared', e.edge?.id ?? null]));

  // --- The script ------------------------------------------------------------------------------
  const laneOf = (id) => net.lanes.find((l) => l.id === id);
  const farLane = (from) => {
    // A lane a long way from a point, for the taxi to sit on.
    let best = null;
    let bestD = -1;
    for (const l of net.lanes) {
      if (l.degenerate) continue;
      const p = l.path.at(l.length / 2);
      const d = Math.hypot(p.x - from.x, p.z - from.z);
      if (d > bestD) { bestD = d; best = l; }
    }
    return best;
  };
  const taxi = { x: 0, z: 0, yaw: 0, v: 0, s: 0, lane: null, crashed: false, hopFrom: null, jolt: 0, joltRoll: 0, joltPitch: 0 };
  const everyLane = net.lanes.filter((l) => !l.degenerate);
  const park = farLane({ x: 60, z: 60 });
  const sit = (lane, s, v = 0) => {
    const p = lane.path.at(s);
    Object.assign(taxi, { x: p.x, z: p.z, s, v, lane });
  };
  sit(park, park.length / 2);

  // What the script is doing: a generator, one `yield` a step. It sets the taxi and returns the
  // cars and the busy corners for that step.
  let cars = [];
  let busy = [];
  function* script() {
    for (let cycle = 0; ; cycle++) {
      const kind = ['through', 'other', 'crawl', 'crash', 'air', 'spook'][cycle % 6];
      // Wait far away. Until the first attempt has been refused, every lane has a car on it.
      sit(park, park.length / 2);
      taxi.crashed = false;
      taxi.hopFrom = null;
      let refused = false;
      while (roadwork.state.phase === 'waiting') {
        const before = roadwork.state.cooldown;
        cars = refused
          ? [0, 1, 2, 3].map((k) => (k === 3
            ? { lane: null, turn: { outLane: everyLane[(cycle * 7 + 11) % everyLane.length].id } }
            : { lane: everyLane[(cycle * 5 + k * 13) % everyLane.length], turn: null }))
          : everyLane.map((lane) => ({ lane, turn: null }));
        busy = refused ? [{ i: (cycle * 2) % 5, j: (cycle * 3) % 6 }, { i: 2, j: 3 }] : [];
        yield;
        if (roadwork.state.cooldown > before) refused = true;
      }
      cars = [];
      busy = [];
      const edge = roadwork.state.edge;
      const lanes = roadwork.state.closedLaneIds.map(laneOf);
      const mid = edge.curve.at(edge.curve.length / 2);
      const away = farLane(mid);
      const wait = function* (n) { for (let k = 0; k < n; k++) yield; };
      // Drive a lane from `s0` to `s1` at `v`.
      const drive = function* (lane, s0, s1, v, each = () => {}) {
        for (let s = s0; s < s1; s += Math.abs(v) * DT) {
          sit(lane, Math.min(s, lane.length), v);
          each(s);
          yield;
        }
      };
      // Half way through the rise, while it is still fading in.
      yield* wait(30);
      const lane = kind === 'other' ? lanes[1] : lanes[0];
      const speed = rng.pick([9, 14, 22]);
      if (kind === 'other') {
        // Off the lane, reversing: nothing may be knocked from here.
        sit(away, 1, -3);
        yield* wait(40);
      }
      if (kind === 'crawl') {
        yield* drive(lane, 0, lane.length, 1.6);
        sit(away, away.length / 2);
        yield* wait(120);
      }
      if (kind === 'spook') {
        // Onto the closed lane, short of the trestle, then creep: the crew runs with nothing hit.
        yield* wait(60);
        yield* drive(lane, 0, 1.9, 1.2);
        yield* wait(200);
        sit(away, away.length / 2);
        yield* wait(60);
        roadwork.reset();
        events.push(['reset']);
        yield;
        continue;
      }
      if (kind === 'crash') {
        yield* drive(lane, 0, lane.length * 0.55, speed);
        taxi.crashed = true;
        yield* wait(150);
        taxi.crashed = false;
        yield* drive(lane, lane.length * 0.55, lane.length, speed);
      } else if (kind === 'air') {
        yield* drive(lane, 0, lane.length, speed, (s) => { taxi.hopFrom = s > lane.length * 0.3 ? lane.length * 0.3 : null; });
        // Still in the air past the end of the street: the leave waits for the landing.
        sit(away, away.length / 2, speed);
        yield* wait(240);
        taxi.hopFrom = null;
      } else {
        yield* drive(lane, 0, lane.length, speed);
      }
      sit(away, away.length / 2);
      // The crew fades, the zone dwells, sinks and goes; then a little of `gone`.
      let guard = 0;
      while (roadwork.state.phase !== 'gone' && guard++ < 1500) yield;
      yield* wait(90);
      roadwork.reset();
      events.push(['reset']);
      yield;
    }
  }

  // --- Run it ----------------------------------------------------------------------------------
  // The crew's poses, recorded as they are asked for, and the rig they leave (`P`, below).
  const lastPose = [];
  let wrapped = null;
  const wrapWorkers = () => {
    if (wrapped === roadwork.workers[0]) return;
    wrapped = roadwork.workers[0] ?? null;
    lastPose.length = 0;
    roadwork.workers.forEach((w, n) => {
      lastPose[n] = ['none'];
      const { idle, flee } = w.person;
      w.person = { ...w.person, idle: (t, phase) => { lastPose[n] = ['idle', t, phase]; idle(t, phase); }, flee: (t, dx, dz) => { lastPose[n] = ['flee', t, dx, dz]; flee(t, dx, dz); } };
    });
  };
  const node = (step, path, o, shown = true) => trace.line(step, 'N', path, shown && o.visible, o.visible, o.position.toArray(), o.quaternion.toArray(), o.scale.toArray());

  const path = [];
  const play = script();
  let zones = 0;
  const counts = { smash: 0, exit: 0, bump: 0, cleared: 0 };
  const kit = kitTree([roadwork.group]);
  for (let step = 0; step < steps; step++) {
    play.next();
    aim(taxi.x, taxi.z);
    path.push({
      t: [taxi.x, taxi.z, taxi.v, taxi.s, taxi.lane?.id ?? null, taxi.crashed, taxi.hopFrom],
      cars: cars.map((c) => [c.lane?.id ?? null, c.turn?.outLane ?? null]),
      busy: busy.map((b) => [b.i, b.j]),
      reset: events.some((e) => e[0] === 'reset'),
    });
    const s = roadwork.state;
    const was = s.phase;
    roadwork.update(DT, taxi, cars, busy);
    wrapWorkers();
    if (was === 'waiting' && s.phase !== 'waiting') zones += 1;
    for (const e of events) {
      trace.line(step, 'E', ...e);
      if (e[0] === 'smash') { counts.smash += 1; if (e[4]) counts.exit += 1; }
      if (e[0] === 'bump') counts.bump += 1;
      if (e[0] === 'cleared') counts.cleared += 1;
    }
    // The meshes a zone builds when it is placed, as order-weighted sums of their attributes.
    if (events.some((e) => e[0] === 'placed')) {
      const sums = (geo) => ['position', 'normal', 'color'].map((k) => {
        const a = geo.getAttribute(k).array;
        let plain = 0;
        let weighted = 0;
        for (let n = 0; n < a.length; n++) { plain += a[n]; weighted += a[n] * ((n % 13) + 1); }
        return [a.length, plain, weighted];
      });
      const stat = roadwork.group.children.find((c) => c.name === 'roadwork-static');
      trace.line(step, 'Q', 'roadwork-static', Boolean(stat.geometry.index), sums(stat.geometry));
      roadwork.barriers.forEach((b, n) => b.pieces.forEach((p, k) => trace.line(step, 'Q', `${n}.${k}`, Boolean(p.mesh.geometry.index), sums(p.mesh.geometry))));
    }
    events.length = 0;
    if (step % every) continue;
    trace.line(step, 'S', 'state', s.phase, s.cooldown, s.fade, s.alpha, s.smashed, s.leaveAt, s.t, s.airborne, s.lastLaneId, s.lastS,
      s.edge?.id ?? null, s.occluded, s.closedLaneIds.join('+') || null, roadwork.active());
    trace.line(step, 'T', 'taxi', taxi.jolt, taxi.joltRoll, taxi.joltPitch);
    const g = roadwork.group;
    const zone = s.phase !== 'waiting' && s.phase !== 'gone';
    node(step, 'roadwork', g);
    if (!zone) continue;
    roadwork.barriers.forEach((b, n) => {
      trace.line(step, 'B', n, b.hit, b.hitAt, b.dir, b.exit, b.laneId, b.exitLaneId, b.exitS, b.x, b.z, b.forward.x, b.forward.z, b.across.x, b.across.z,
        b.pieces.map((p) => [p.x, p.z, p.yaw, p.throwX, p.twist]));
      const holder = b.pieces[0].mesh.parent;
      node(step, `roadwork/${holder.name}`, holder, g.visible);
      for (const p of b.pieces) node(step, `roadwork/${holder.name}/${p.mesh.name}`, p.mesh, g.visible);
    });
    const item = (tag) => (c, n) => trace.line(step, tag, n, c.x, c.y, c.z, c.yaw, c.knocked, c.age, c.dur, c.vx, c.vy, c.vz,
      c.knocked ? [c.spin, c.axisX, c.axisZ, c.restYaw, c.restTilt, c.pivot, c.flight, c.landed, c.slideDur, c.hops.length] : []);
    roadwork.cones.forEach(item('C'));
    roadwork.horses.forEach(item('H'));
    roadwork.chips.forEach((c, n) => { if (c.live) trace.line(step, 'K', n, c.age, c.dur, c.x, c.y, c.z, c.vx, c.vy, c.vz, c.spin, c.long, c.restYaw); });
    roadwork.rubble.forEach((r, n) => trace.line(step, 'R', n, r.x, r.z, r.hit));
    roadwork.workers.forEach((w, n) => {
      trace.line(step, 'W', n, w.fleeing, w.held, w.fade, w.dx, w.dz, w.phase, lastPose[n]);
      node(step, `roadwork/${w.holder.name}`, w.holder, g.visible);
      // The rig the poses left, in doubles: the native figure is Game/Person.swift posed by
      // Game/RoadworkCrew.swift, the same functions on the same numbers.
      const fig = w.person.group;
      for (const part of RIG) {
        const o = part === 'person' ? fig : fig.getObjectByName(part);
        trace.line(step, 'P', `${n}.${part}`, o.visible, o.position.toArray(), o.quaternion.toArray(), o.scale.toArray());
      }
    });
    // The opacities: the zone's own (its static mesh), each worker's, and whether it draws opaque.
    const stat = g.children.find((c) => c.name === 'roadwork-static');
    trace.line(step, 'M', 'opacity', stat.material.opacity, !stat.material.transparent, roadwork.workers.map((w) => w.mats[0].opacity));
    // Not the WebGL warm-up stand-in (`roadwork-warm`): the port's look is WebGPU's, which has none.
    trace.pools(step, [g], (o) => o.name !== 'roadwork-warm');
  }
  writeScenario(scenarioPath, { seed, run, steps, every, dt: DT, path, keepClear, pv0, nodes: kit });
  return `${zones} zones, ${counts.smash} smashes (${counts.exit} from behind), ${counts.bump} bumps, ${counts.cleared} cleared over ${seconds}s`;
}
