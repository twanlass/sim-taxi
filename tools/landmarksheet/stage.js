// A still stage for tools/landmarksheet/shoot.mjs: the six reference landmarks (docs/landmarks.md), each alone on
// a pad. `OPTS='{"only":k}'` builds just the k-th at the origin; without it, all of them on a grid four wide 22 apart.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { propMaterial } from '/src/util/geo.js';
import { makeRng } from '/src/util/rng.js';
import { PALETTE } from '/src/palette.js';
import { MAT, fillMat, patchProc } from '/src/city/procmat.js';
import { markOccluder } from '/src/game/ssao.js';
import { B, STRUCTURES } from '/src/lab/riverbend/structures.js';
import { CIVIC } from './civic.js';
import { rowBlock } from '/src/lab/riverbend/kits.js';
import { LANDMARKS as MISSION } from '/src/city/hoods/mission.js';

const SHEET = [['cinema', 'Art deco movie theater'], ['diner', "50's diner"], ['hacienda', 'Cantina'], ['church', 'Spanish church'], ['hall', 'College hall'], ['factory', 'Works'],
  // Two whole blocks: the landmark on its lot with a row of its neighbourhood's ordinary houses beside it.
  ['block:industrial:factory:96', 'Works block'], ['block:campus:hall:' + 7, 'College hall block'],
  // Mocks to the same rules (civic.js), not in the game.
  ['civic:police', 'Police station'], ['civic:fire', 'Fire station'], ['civic:hospital', 'Hospital'], ['civic:fountain', 'Center fountain']];
export function build(taxi, opts = {}) {
  const { scene } = taxi;
  scene.traverse((o) => { if ((o.isMesh || o.isPoints || o.isLine || o.isSprite) && o.name !== 'sky') o.visible = false; });
  const stage = new THREE.Group(); const flat = []; const labels = [];
  flat.push(B(260, 0.5, 260, 0, -0.5, 0, PALETTE.asphalt, MAT.ASPHALT));
  const only = opts.only ?? null;
  SHEET.forEach(([id, label], k) => {
    if (only != null && k !== only) return;
    const cx = only != null ? 0 : ((k % 4) - 1.5) * 22; const cz = only != null ? 0 : (Math.floor(k / 4) - 0.5) * 22;
    flat.push(B(13, 0.15, 13, cx, 0, cz, PALETTE.sidewalk, MAT.PAVING));
    if (id === 'church') {
      const b = { x0: cx - 6, x1: cx + 6, z0: cz - 6, z1: cz + 6, cx, cz };
      const built = MISSION.find((p) => p.id === 'mission-church').create({ bi: 0, bj: 0, type: 'hood', districtId: null, bounds: b }, makeRng(1031));
      stage.add(built.group);
    } else if (id.startsWith('civic:')) {
      for (const g of CIVIC[id.slice(6)]()) { g.translate(cx, 0.15, cz); flat.push(g); }
    } else if (id.startsWith('block:')) {
      const [, style, lm, seed] = id.split(':');
      flat.push(...rowBlock({ x0: cx - 6, x1: cx + 6, z0: cz - 6, z1: cz + 6 }, style, makeRng(+(opts.seed ?? seed)), lm, 2));
    } else for (const g of STRUCTURES[id]()) { g.translate(cx, 0.15, cz); flat.push(g); }
    labels.push({ text: label, x: cx + 7, z: cz + 7 });
  });
  const clean = flat.map((g) => { const n = g.index ? g.toNonIndexed() : g; for (const a of Object.keys(n.attributes)) if (!['position', 'normal', 'color', 'aMat'].includes(a)) n.deleteAttribute(a); if (!n.attributes.normal) n.computeVertexNormals(); return n; });
  stage.add(new THREE.Mesh(mergeGeometries(fillMat(clean), false), patchProc(propMaterial())));
  stage.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  markOccluder(stage); scene.add(stage);
  window.__stage = { zc: 0, view: [0, 0], labels, project: (cam, _p, w, hh) => labels.map((l) => { const v = new THREE.Vector3(l.x, 0, l.z).project(cam); return [(v.x + 1) / 2 * w, (1 - v.y) / 2 * hh, l.text]; }) };
  return labels.length;
}
