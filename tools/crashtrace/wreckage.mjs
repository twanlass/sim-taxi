// game/wreckage.js with main.js's smoke hook (recorded): the taxi's shell (TAXI_SCALE on the group,
// two paints and a hidden material), a struck car's copy (`hideBefore`), a truck's (`len`), a
// level one (`lean: 0`), a drift and a spin, scrubbed the way the replay scrubs (before the hit,
// mid-way, `seek()`), run past the smoulder, and cleared.
import * as THREE from 'three';
import { createWreckage } from '../../src/game/wreckage.js';

export const SHELLS = [
  { at: [2, 0.04, -3], yaw: 0.7, scale: 1.18, paints: ['#f5c130', '#2b2b30'], opts: { driftX: 8, driftZ: -2, spin: 3 } },
  { at: [-6, 0.04, 5], yaw: -1.9, scale: 1, paints: ['#3366aa'], opts: { driftX: -4, driftZ: 6, lean: -1, hideBefore: true }, late: 20 },
  { at: [9, 0.04, 9], yaw: 3, scale: 1, paints: ['#aa2211', '#dddddd'], opts: { len: 5.6, width: 2.1, spin: -1.5 }, late: 35 },
  { at: [0, 0.04, 0], yaw: 0, scale: 1, paints: ['#777777'], opts: { lean: 0 } },
];

export default function run(t) {
  let puffs = [];
  const wreckage = createWreckage({ smoke: (x, y, z) => puffs.push([x, y, z]) });
  const shells = SHELLS.map((s) => {
    const group = new THREE.Group();
    group.position.set(...s.at);
    group.rotation.set(0, s.yaw, 0, 'YXZ');
    group.scale.setScalar(s.scale);
    const mats = s.paints.map((p) => new THREE.MeshStandardMaterial({ color: p }));
    const hidden = new THREE.MeshStandardMaterial({ color: '#ff00ff', visible: false });
    for (const m of [...mats, hidden, mats[0]]) group.add(new THREE.Mesh(new THREE.BoxGeometry(), m));
    return { group, mats };
  });
  t.input({ shells: SHELLS.map((s, k) => ({ ...s, colors: shells[k].mats.map((m) => [m.color.r, m.color.g, m.color.b]) })) });
  wreckage.take(null);
  for (let frame = 0; frame <= 560; frame++) {
    SHELLS.forEach((s, k) => { if ((s.late ?? 0) === frame) wreckage.take(shells[k].group, s.opts); });
    if (frame >= 100 && frame < 140) wreckage.seek((frame - 120) * 0.05);
    else if (frame === 140) wreckage.seek();
    else wreckage.update(frame % 30 < 6 ? t.DT * 0.18 : t.DT);
    let handed = null;
    if (frame === 550) handed = wreckage.clear().map((o) => shells.findIndex((s) => s.group === o));
    if (frame % 2 === 0 || handed) {
      t.emit(frame, {
        pending: wreckage.pending(), puffs, handed,
        shells: shells.map((s) => ({ node: t.node(s.group), colors: s.mats.map((m) => [m.color.r, m.color.g, m.color.b]) })),
      });
      puffs = [];
    }
  }
}
