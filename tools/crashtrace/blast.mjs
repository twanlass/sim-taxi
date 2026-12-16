// game/blast.js at main.js's seed (`makeRng(runSeed + 88)`), in the default style and each of the
// others (and a name it does not know): fires with and without the struck paint, at rest and at
// speed (the carry), landing shocks with their own tint and deck height, burns that follow a
// moving shell (and more burns than MAX_BURNS), enough at once to wrap every pool, `tyreAt`
// asked directly, uneven frames. Each sample has all five pools, the puffs' aFire, and
// `active()`.
import * as THREE from 'three';
import { makeRng } from '../../src/util/rng.js';
import { createBlast } from '../../src/game/blast.js';

// frame: what happens then. Shells are indices into SHELLS (moving groups the burns follow).
export const SCRIPT = {
  2: [['fire', 3, -4, '#f5c130', 0.6, 22], ['burn', 0, 1]],
  9: [['fire', 5, -2, '#3366aa', 0.6, 8], ['burn', 1, 0.8]],
  40: [['shock', -6, 7, 2.1, '#eceae4', 1.2, 30]],
  41: [['shock', 0, 0, 0, null, 0, 0]],
  70: [['fire', -10, 12, null, -2.2, 40]],
  90: [['burn', 2, 1.2], ['burn', 3, 1], ['burn', 0, 0.6]],
  130: [['style', 'classic'], ['fire', 1, 1, '#aa2211', 1, 12]],
  131: [['fire', 2, 1, '#aa2211', 1, 12], ['fire', 3, 1, null, 1, 0], ['burn', 1, 1]],
  200: [['style', 'quick'], ['fire', -3, -3, '#22aa55', 3, 50], ['fire', -3, -5, '#22aa55', 3, 50]],
  260: [['style', 'flat'], ['fire', 8, -8, '#777777', -0.5, 18]],
  300: [['style', 'nope'], ['fire', 0, 9, '#f5c130', 0.1, 26]],
  301: [['fire', 0, 9, '#f5c130', 0.1, 26], ['fire', 1, 9, '#f5c130', 0.1, 26], ['fire', 2, 9, null, 0, 0],
    ['fire', 3, 9, null, 0, 0], ['fire', 4, 9, null, 0, 0], ['fire', 5, 9, null, 0, 0], ['fire', 6, 9, null, 0, 0],
    ['fire', 7, 9, null, 0, 0], ['fire', 8, 9, null, 0, 0], ['fire', 9, 9, null, 0, 0], ['fire', 10, 9, null, 0, 0]],
  302: [['burn', 0, 1], ['burn', 1, 1], ['burn', 2, 1], ['burn', 3, 1], ['burn', 4, 1]],
};
export const SHELLS = [[3, 0.2, -4], [5, 0.2, -2], [-2, 0, 6], [7, 0.4, 7], [0, 0, 0]];

export default function run(t) {
  const scene = new THREE.Scene();
  const blast = createBlast(scene, makeRng(t.RUN + 88));
  const shells = SHELLS.map((p) => { const g = new THREE.Group(); g.position.set(...p); scene.add(g); return g; });
  const parent = new THREE.Group();
  parent.position.set(1, 0, -1);
  parent.rotation.y = 0.4;
  parent.add(shells[4]);
  scene.add(parent);
  t.input({ script: SCRIPT, shells: SHELLS });
  for (let frame = 0; frame <= 520; frame++) {
    for (const [k, g] of shells.entries()) { g.position.x += 0.03 * (k + 1); g.position.z -= 0.02 * k; g.updateMatrixWorld(true); }
    parent.updateMatrixWorld(true);
    for (const step of SCRIPT[frame] ?? []) {
      const [what, ...a] = step;
      if (what === 'fire') blast.fire(a[0], a[1], a[2], a[3], a[4]);
      if (what === 'shock') blast.shock(a[0], a[1], { y: a[2], ...(a[3] ? { tint: a[3] } : {}), yaw: a[4], speed: a[5] });
      if (what === 'burn') blast.burn(shells[a[0]], { scale: a[1] });
      if (what === 'style') blast.setStyle(a[0]);
    }
    blast.update(frame % 30 < 5 ? t.DT * 0.18 : frame % 97 === 0 ? 1 / 15 : t.DT);
    const tyre = new THREE.Vector3();
    const travel = blast.tyreAt(frame % 8, (frame % 50) * 0.05, tyre);
    if (frame % 3 === 0 || SCRIPT[frame]) {
      t.emit(frame, { active: blast.active(), collar: blast.wantsCollar(), style: blast.styleName(), tyreAt: [tyre.x, tyre.y, tyre.z, travel] }, {
        rings: t.pool(blast.ringMesh), glows: t.pool(blast.glowMesh), shards: t.pool(blast.shardMesh), tyres: t.pool(blast.tyreMesh),
        puffs: t.pool(blast.puffMesh), fire: Array.from(blast.puffMesh.geometry.attributes.aFire.array),
      });
    }
  }
}
