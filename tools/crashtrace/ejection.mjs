// game/ejection.js on the bake's city (`createLayout(makeRng(seed))`): throws at closings below,
// at and past the hardest, both sides, from junctions down open roads, into blocks, off the map's
// edge and over the river (the room each one finds is `throwScale`), run through every bounce
// (`onLand` recorded) and the settle, scrubbed (`seek(at)`, before the hit, `seek()`), cleared.
import * as THREE from 'three';
import { makeRng } from '../../src/util/rng.js';
import { createLayout } from '../../src/city/layout.js';
import { lineX, lineZ, GRID_I, GRID_J } from '../../src/city/grid.js';
import { ROAD_Y } from '../../src/sim/traffic.js';
import { createEjection } from '../../src/game/ejection.js';

const LIMBS = ['legL', 'legR', 'armL', 'armR', 'shinL', 'shinR', 'foreL', 'foreR'];

export function throws() {
  const out = [];
  let n = 0;
  for (let i = 0; i <= GRID_I; i++) {
    for (let j = 0; j <= GRID_J; j++) {
      const yaw = [0, Math.PI / 2, Math.PI, -Math.PI / 2, 0.4, 2.2][n % 6];
      const off = (n % 3) * 1.7 - 1.7;
      out.push({ x: lineX(i) + off, z: lineZ(j) - off * 0.5, yaw, closing: [10, 18, 22, 27, 34, 41][n % 6], side: n % 2 ? -1 : 1 });
      n += 1;
    }
  }
  return out;
}

export default function run(t) {
  createLayout(makeRng(t.SEED));
  let lands = [];
  const scene = new THREE.Scene();
  const ejection = createEjection(scene, { roadY: ROAD_Y, onLand: (x, z, hard) => lands.push([x, z, hard]) });
  const root = ejection.group;
  const pivot = root.children[0];
  const person = pivot.children[0].children[0];
  const limbs = LIMBS.map((name) => person.getObjectByName(name));
  const list = throws();
  t.input({ throws: list });
  let frame = 0;
  const sample = (extra = {}) => {
    const first = frame === 0;
    t.emit(frame++, {
      ...extra, active: ejection.active(), landing: ejection.landing(), throwScale: ejection.throwScale(), air: ejection.airTime(),
      root: t.node(root), pivot: t.node(pivot), // The figure's pose before the first throw is createPerson's own, which the port has no part of.
      limbs: !first ? limbs.map((l) => [l.rotation.x, l.rotation.y, l.rotation.z]) : null, lands,
    });
    lands = [];
  };
  sample();
  list.forEach((th, k) => {
    ejection.fire(th);
    sample({ fired: k });
    const steps = k % 5 === 0 ? 200 : 40;
    for (let s = 0; s < steps; s++) {
      ejection.update(s % 20 < 4 ? t.DT * 0.18 : t.DT);
      if (k % 5 === 0 || s % 8 === 0) sample();
    }
    if (k % 4 === 1) {
      for (const at of [-0.3, 0, 0.05, 0.4, 1.1, 2.5, null]) { ejection.seek(at); sample({ seek: at }); }
    }
    if (k % 7 === 3) { ejection.clear(); sample({ cleared: true }); ejection.update(t.DT); ejection.seek(0.5); sample(); }
  });
}
