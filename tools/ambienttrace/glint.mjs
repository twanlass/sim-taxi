// game/glint.js: the three stars off the fender, fired as the opening vignette's `onClear` does
// (`glint.fire()`), on a taxi that is driving and turning as they play; fired again mid-flight and
// once more after they have all gone out. The taxi group's world matrix is handed to the Swift side.
import * as THREE from 'three';
import { createGlint } from '../../src/game/glint.js';
import { TAXI_SCALE } from '../../src/geometry/taxi.js';

export default function run(t) {
  const scene = new THREE.Scene();
  const taxiGroup = new THREE.Group();
  taxiGroup.scale.setScalar(TAXI_SCALE);
  scene.add(taxiGroup);
  const glint = createGlint({ scene, taxiGroup });
  const frames = [];
  for (let frame = 0; frame <= 260; frame++) {
    const s = frame / 60;
    taxiGroup.position.set(-30 + s * 9, 0.04 + 0.2 * Math.sin(s * 3), 12 - s * 4);
    taxiGroup.rotation.set(0.05 * Math.sin(s * 2), 0.6 + s * 0.8, 0.03 * Math.cos(s * 4), 'YXZ');
    taxiGroup.updateWorldMatrix(true, false);
    const dt = frame % 45 < 6 ? t.DT * 0.4 : t.DT;
    frames.push({ dt, world: Array.from(taxiGroup.matrixWorld.elements) });
    if (frame === 4 || frame === 30 || frame === 170) glint.fire();
    glint.update(dt);
    t.emit(frame, {
      active: glint.active(),
      stars: glint.meshes.map((mesh) => ({
        ...t.node(mesh),
        v: mesh.material.visible,
        level: mesh.material.uniforms.uStrength.value,
      })),
    });
  }
  t.input({ frames });
}
