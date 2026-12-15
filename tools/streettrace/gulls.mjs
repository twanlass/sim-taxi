/**
 * game/gulls.js traced (tools/streettrace.mjs): the gulls on a trash barge, in the hull's own frame,
 * driven the way game/boats.js drives them (`update(dt, gullsClear(boat), boat.gullLift)`) but with
 * the boat scripted: `clear` is withheld for a stretch every half minute (a bridge over the hull),
 * and the lift is a span sliding down the hull and back, handed in on every other step only (the
 * flock keeps the last one it was given), after a first stretch with none at all.
 *
 * Two flocks: one on a trash barge's perches as geometry/boat.js `createBargeMesh(makeRng(seed + 401))`
 * makes them (the Swift side makes them again with Game/Boat.swift's draws), five birds; and six birds
 * sharing that barge's first two perches, so a landing often finds nowhere free.
 *
 * Lines: `P f` a flock's perches; `G f.k` a bird; then the two `gulls` groups' nodes.
 */
import * as THREE from 'three';
import { makeRng } from '../../src/util/rng.js';
import { createGullFlock, LIFT_RAMP } from '../../src/game/gulls.js';
import { createBargeMesh } from '../../src/geometry/boat.js';
import { DT, kitTree, writeScenario } from './common.mjs';

/** The scripted boat: the span's centre along the hull at a step, and whether the hull is clear. */
export const spanAt = (step) => -14 + Math.abs(((step * 0.02) % 56) - 28);
export const clearAt = (step) => step % 1800 >= 420;

export function run({ seed, run, seconds = 600, every = 6, trace, scenarioPath }) {
  const steps = Math.round(seconds * 60);
  const perches = createBargeMesh(makeRng(seed + 401), { load: 'trash' }).userData.perches;
  const material = new THREE.MeshLambertMaterial();
  const flocks = [
    createGullFlock(makeRng(run + 601), perches, material),
    createGullFlock(makeRng(run + 602), perches.slice(0, 2), material, 6),
  ];
  const sets = [perches, perches.slice(0, 2)];
  sets.forEach((p, f) => trace.line(0, 'P', f, p.length, p.map((q) => [q.x, q.y, q.z])));
  const roots = flocks.map((f) => f.group);
  const nodes = kitTree(roots);
  let moves = 0;
  let wasMoving = false;
  for (let step = 0; step < steps; step++) {
    const c = spanAt(step);
    const lift = (z) => {
      const d = Math.max(0, Math.abs(z - c) - 2);
      const t = Math.min(1, Math.max(0, (d - 1) / LIFT_RAMP));
      return 1 - t * t * (3 - 2 * t);
    };
    const give = step >= steps / 4 && step % 2 === 0;
    for (const f of flocks) f.update(DT, clearAt(step), give ? lift : null);
    const m = flocks.some((f) => f.moving());
    if (m && !wasMoving) moves += 1;
    wasMoving = m;
    if (step % every) continue;
    flocks.forEach((f, n) => f.birds.forEach((b, k) => trace.line(step, 'G', `${n}.${k}`, b.state, b.perch, b.timer, b.t, b.from.toArray(),
      b.a, b.spin, b.along, b.across, b.cz, b.alt, b.phase, b.flap, b.prev.toArray(), b.yaw, f.moving())));
    trace.nodes(step, roots);
  }
  writeScenario(scenarioPath, { seed, run, steps, every, dt: DT, nodes });
  return `${perches.length} perches, ${moves} stretches with a bird mid-move`;
}
