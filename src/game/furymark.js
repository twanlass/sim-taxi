import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bakeColor, unlitMaterial } from '../util/geo.js';
import { color } from '../palette.js';
import { BILLBOARD, VIEW_UP } from './camera.js';

/**
 * The popping vein over a cop that has just seen the taxi running a fake siren (FURY in game/patrol.js): the comic
 * mark for furious, four bent strokes round a gap, red on white. It lands, throbs twice and goes.
 */
const LIFE = 1.7;     // s
const SIZE = 1.1;     // world units from the middle to the end of a stroke: about 20 px across at play zoom
const UP = 3.4;       // up the screen from the middle of the car

/** One mark in the plane facing the camera: each stroke bends round its own corner. `fat` is half its width. */
function strokes(fat, z, name) {
  const parts = [];
  for (let k = 0; k < 4; k++) {
    const bend = new THREE.QuadraticBezierCurve(new THREE.Vector2(0.34, 1.08), new THREE.Vector2(0.36, 0.36), new THREE.Vector2(1.08, 0.34));
    const pts = bend.getPoints(14);
    const [l, r] = [1, -1].map((s) => pts.map((p, i) => {
      const t = bend.getTangent(i / 14);
      return new THREE.Vector2(p.x - t.y * fat * s, p.y + t.x * fat * s);
    }));
    const shape = new THREE.Shape([...l, ...r.reverse()]);
    const caps = [pts[0], pts.at(-1)].map((p) => new THREE.CircleGeometry(fat, 14).translate(p.x, p.y, 0));
    for (const g of [new THREE.ShapeGeometry(shape), ...caps]) parts.push(g.rotateZ(k * Math.PI / 2 + 0.26).translate(0, 0, z).toNonIndexed());
  }
  const g = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  return bakeColor(g, color(name));
}

export function createFuryMark(scene) {
  const geometry = mergeGeometries([strokes(0.25, 0, 'taxiSign'), strokes(0.14, 0.02, 'lightRed')], false);
  const mesh = new THREE.Mesh(geometry, unlitMaterial({ vertexColors: true }));
  mesh.name = 'fury-mark';
  mesh.quaternion.copy(BILLBOARD);
  mesh.renderOrder = 5;
  mesh.visible = false;
  scene.add(mesh);
  let on = null;
  let age = 0;
  return {
    mesh,
    show(car) { on = car; age = 0; },
    update(dt) {
      if (!on) return;
      age += dt;
      mesh.visible = age < LIFE && !on.crashed;
      if (!mesh.visible) { on = null; return; }
      // In with an overshoot, two throbs, and out.
      const land = Math.min(1, age / 0.16);
      const pop = land < 1 ? 1.35 * land : 1 + 0.35 * Math.exp(-(age - 0.16) * 14);
      const throb = 1 + 0.16 * Math.max(0, Math.sin((age - 0.16) * Math.PI * 2 * 1.6)) ** 2;
      const away = Math.min(1, (LIFE - age) / 0.15);
      mesh.scale.setScalar(SIZE * pop * throb * away);
      mesh.position.set(on.x, 1.5, on.z).addScaledVector(VIEW_UP, UP);
    },
    reset() { on = null; mesh.visible = false; },
  };
}
