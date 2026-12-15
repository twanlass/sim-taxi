// game/impact.js: the bump's star, fired as collisions.onBump and the police ram do
// (`impact.fire(x, z, closing)`), more often than the pool of four can hold, under the game's
// fixed camera. `Math.random` (the spin's start) is seeded on both sides.
import * as THREE from 'three';
import { createImpact } from '../../src/game/impact.js';
import { BILLBOARD, VIEW_DIR } from '../../src/game/camera.js';

export default function run(t) {
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-52, 52, 24, -24, 0.1, 1000);
  camera.position.copy(VIEW_DIR).multiplyScalar(400);
  camera.lookAt(0, 0, 0);
  const q = camera.quaternion;
  t.input({ camera: [q.x, q.y, q.z, q.w] });
  const impact = createImpact(scene, camera);
  const groups = scene.children.filter((o) => /^impact-/.test(o.name));
  // Seeded after the build: every Object3D, material and geometry three constructs draws its uuid
  // from Math.random, so the stream's position before this is the scene's size, not the game's.
  t.seedRandom(7);
  for (let frame = 0; frame <= 300; frame++) {
    const x = (frame % 37) * 0.7 - 12;
    const z = (frame % 23) * 0.9 - 10;
    if (frame === 3) impact.fire(x, z);
    if (frame === 40) impact.fire(x, z, 9);
    if (frame === 46 || frame === 50 || frame === 54 || frame === 58 || frame === 62) impact.fire(x, z, frame - 30);
    if (frame === 120) impact.fire(x, z, 60);
    if (frame === 200 || frame === 210) impact.fire(x, z, 14.5);
    impact.update(frame % 30 < 6 ? t.DT * 0.4 : t.DT);
    t.emit(frame, {
      BILLBOARD: [BILLBOARD.x, BILLBOARD.y, BILLBOARD.z, BILLBOARD.w],
      slots: groups.map((group) => ({
        group: t.node(group),
        spin: group.children[0].rotation.z,
        fade: group.children[0].children.map((mesh) => mesh.material.opacity),
      })),
    });
  }
}
