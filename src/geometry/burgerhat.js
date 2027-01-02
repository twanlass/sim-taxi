import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bakeColor, setFinish, softenNormals, FINISH } from '../util/geo.js';
import { color } from '../palette.js';

// The burger hat (shop part `burger`; Tyler, 2027-01-01: "unlock a special burger hat"), handed over at the drive-through's
// window and never sold in the garage. game/burgerhat.js has when, and how it lands.

const ROUND = 40;
const paint = (g, name) => softenNormals(setFinish(bakeColor(g, color(name)), FINISH.MATTE), 55);
const turned = (points, name) => paint(new THREE.LatheGeometry(points.map(([x, y]) => new THREE.Vector2(x, y)), ROUND), name);

/** A sheet round the middle: `at(angle, v)` is a point, `v` 0..1, closed round and facing out and up as `v` climbs. */
function sheet(at, rows, name) {
  const P = [];
  const p = (k, r) => at((k / (ROUND * 2)) * Math.PI * 2, r / rows);
  for (let r = 0; r < rows; r++) {
    for (let k = 0; k < ROUND * 2; k++) P.push(...p(k, r), ...p(k, r + 1), ...p(k + 1, r), ...p(k + 1, r), ...p(k, r + 1), ...p(k + 1, r + 1));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.computeVertexNormals();
  return paint(g, name);
}

/**
 * A burger to be looked at up close, standing on its own foot: about 1 across the bun's radius and 1.45 tall. The same
 * stack and colors as the drive-through's sign (`burgerGeometry`, city/burgerjoint.js), which is shaped for fourteen
 * pixels on a pole; on the taxi its flat lettuce and square seeds showed.
 */
export function burgerToyGeometry() {
  // The leaf's edge, in and out and up and down as it goes round.
  const frill = (a, v) => {
    const wave = Math.sin(a * 11) + 0.45 * Math.sin(a * 7 + 1);
    const out = Math.sin(v * Math.PI);
    const r = v < 0.5 ? 0.8 + 0.42 * (v * 2) : 0.8 + 0.42 * (2 - v * 2);
    return [Math.cos(a) * (r + 0.035 * wave * out), 0.75 + 0.07 * v + out * (0.05 * wave - 0.02), Math.sin(a) * (r + 0.035 * wave * out)];
  };
  // The slice: a rounded square whose corners hang down over the patty.
  const slice = (a, v) => {
    const q = Math.abs(Math.cos(a * 2));
    const reach = 1.02 + 0.33 * (1 - q) ** 1.5;
    const r = reach * (v < 0.5 ? v * 2 : 2 - v * 2);
    const hang = Math.max(0, r - 1.0) * 1.0;
    return [Math.cos(a) * r, 0.55 + (v < 0.5 ? 0 : 0.045) - hang, Math.sin(a) * r];
  };
  const parts = [
    turned([[0.0001, 0], [0.72, 0], [0.85, 0.05], [0.92, 0.14], [0.94, 0.25], [0.88, 0.3]], 'bunBase'),
    turned([[0.8, 0.27], [1.0, 0.285], [1.06, 0.34], [1.07, 0.45], [1.03, 0.53], [0.85, 0.555]], 'patty'),
    sheet(slice, 6, 'cheese'),
    turned([[0.8, 0.58], [1.02, 0.585], [1.06, 0.61], [1.06, 0.64], [1.0, 0.665], [0.8, 0.67]], 'tomato'),
    sheet(frill, 6, 'lettuce'),
    turned([[0.8, 0.74], [0.94, 0.77], [1.0, 0.86], [0.99, 0.97], [0.92, 1.12], [0.78, 1.26], [0.58, 1.37], [0.32, 1.44], [0.0001, 1.46]], 'bunTop'),
  ];
  // Seeds lie along the crown, more of them toward the top, off an even spiral with its edges knocked off.
  for (let i = 0; i < 17; i++) {
    const out = 0.16 + 0.68 * Math.sqrt((i + 0.3) / 17);
    const a = i * 2.4 + 0.35 * Math.sin(i * 5.1);
    const y = 0.86 + 0.6 * Math.sqrt(Math.max(0, 1 - out * out)) ** 0.93;
    const up = new THREE.Vector3(Math.cos(a) * out, (y - 0.86) * 2.4, Math.sin(a) * out).normalize();
    const seed = new THREE.SphereGeometry(1, 8, 5).scale(0.075, 0.03, 0.045).rotateY(i * 1.9);
    seed.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), up));
    parts.push(paint(seed.translate(Math.cos(a) * out, y, Math.sin(a) * out), 'sesame'));
  }
  const flat = parts.map((g) => { if (g.attributes.uv) g.deleteAttribute('uv'); return g.index ? g.toNonIndexed() : g; });
  return mergeGeometries(flat, false);
}

/** The burger hat (`HATS` in rooftoys.js), about the middle of its underside. Cocked a little to the front and side, as a hat is. */
export const burgerHatGeometry = () => burgerToyGeometry().scale(0.72, 0.72, 0.72).translate(0, -0.03, 0).rotateX(0.07).rotateZ(-0.09);
