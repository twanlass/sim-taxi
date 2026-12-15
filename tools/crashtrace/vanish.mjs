// game/vanish.js: shells handed over mid-flight (scaled, turned, placed), one plain, one drifting,
// one drifting and spinning, one on a longer clock, one handed over late, and `take(null)`. Each
// shell is a group with two meshes (one of them on a hidden material, which keeps its opacity).
import * as THREE from 'three';
import { createVanish } from '../../src/game/vanish.js';

export const SHELLS = [
  { at: [3, 0.4, -2], yaw: 0.3, scale: [1, 1, 1], opts: {} },
  { at: [-5, 0.2, 7], yaw: -1.1, scale: [1.2, 0.9, 1.1], opts: { driftX: 6, driftZ: -3 } },
  { at: [0.5, 0, 0.5], yaw: 2.4, scale: [1, 1, 1], opts: { driftX: -2, driftZ: 9, spin: 4.5 } },
  { at: [8, 1, 8], yaw: 0, scale: [0.8, 0.8, 0.8], opts: { duration: 0.9, spin: -2 } },
  { at: [-1, 0.3, -9], yaw: 1, scale: [1, 1, 1], opts: { driftZ: 5 }, late: 40 },
];

export default function run(t) {
  const vanish = createVanish();
  const shells = SHELLS.map((s) => {
    const group = new THREE.Group();
    group.position.set(...s.at);
    group.rotation.set(0.1, s.yaw, -0.05);
    group.scale.set(...s.scale);
    const shown = new THREE.MeshBasicMaterial();
    const hidden = new THREE.MeshBasicMaterial({ visible: false });
    group.add(new THREE.Mesh(new THREE.BoxGeometry(), shown), new THREE.Mesh(new THREE.BoxGeometry(), hidden));
    return { group, shown, hidden };
  });
  t.input({ shells: SHELLS });
  vanish.take(null);
  for (let frame = 0; frame <= 90; frame++) {
    SHELLS.forEach((s, k) => { if ((s.late ?? 0) === frame) vanish.take(shells[k].group, s.opts); });
    vanish.update(frame % 10 < 3 ? t.DT * 0.18 : t.DT);
    t.emit(frame, {
      pending: vanish.pending(),
      shells: shells.map((s) => ({ node: t.node(s.group), opacity: s.shown.opacity, hidden: s.hidden.opacity, transparent: s.shown.transparent })),
    });
  }
}
