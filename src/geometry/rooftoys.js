import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bakeColor, setFinish, softenNormals, FINISH } from '../util/geo.js';
import { color } from '../palette.js';

// The shop's fun parts that stand on the taxi's roof: the goose (game/goose.js), the mirror ball
// (game/disco.js) and the sombrero. Car-local, before TAXI_SCALE, each about its own foot.
//
// They can all be bought, and there is one roof. So they stack rather than turn each other off: the
// goose and the ejector seat have the back of it, the ball stands in for the taxi sign at the front, and
// the sombrero goes on top of whatever is there, the goose's head first. The holidays' Santa hat comes
// off for any of them.

/** Where the back of the roof is, and the front, along the car. */
export const ROOF_BACK = -0.42;
export const ROOF_FRONT = 0.2;

const paint = (g, name, finish = FINISH.MATTE) => {
  // `bakeColor` recomputes the normals per face, so the curve has to be put back after it.
  return softenNormals(setFinish(bakeColor(g, color(name)), finish), 50);
};
const join = (parts) => { const g = mergeGeometries(parts, false); parts.forEach((p) => p.dispose()); return g; };
const ball = (r, sx, sy, sz) => new THREE.SphereGeometry(r, 18, 13).scale(sx, sy, sz);

// --- The goose --------------------------------------------------------------------------------------

/**
 * Where the neck leaves the body, off the goose's own foot, and how long it is standing easy, all before
 * `size`: at 1 it was a duck's worth of pixels at play zoom.
 */
export const GOOSE = Object.freeze({ size: 1.25, neckX: 0.27, neckY: 0.5, rest: 0.55, head: 0.17 });

export function gooseBodyGeometry() {
  const parts = [
    paint(ball(0.4, 1.12, 0.78, 0.82).translate(-0.02, 0.4, 0), 'gooseBody'),
    paint(new THREE.ConeGeometry(0.2, 0.42, 14).scale(0.6, 1, 1).rotateZ(1.05).translate(-0.5, 0.52, 0), 'gooseWing'),
  ];
  for (const s of [-1, 1]) {
    parts.push(paint(ball(0.3, 1.15, 0.62, 0.3).rotateZ(-0.14).translate(-0.1, 0.45, s * 0.29), 'gooseWing'));
    parts.push(paint(new THREE.CylinderGeometry(0.035, 0.035, 0.16, 8).translate(0.02, 0.08, s * 0.14), 'gooseBill'));
    parts.push(paint(ball(0.13, 1.2, 0.25, 0.8).translate(0.08, 0.025, s * 0.14), 'gooseBill'));
  }
  return join(parts);
}
/** One unit of neck up +y, stretched by its mesh. */
export const gooseNeckGeometry = () => paint(new THREE.CylinderGeometry(0.095, 0.13, 1, 14, 1, true).translate(0, 0.5, 0), 'gooseBody');
/** The head about where the neck meets it, looking along +x. */
export function gooseHeadGeometry() {
  const parts = [
    paint(ball(GOOSE.head, 1.2, 1, 0.95), 'gooseBody'),
    paint(new THREE.ConeGeometry(0.1, 0.32, 12).scale(1, 1, 1.15).rotateZ(-Math.PI / 2).scale(1, 0.6, 1).translate(0.31, 0.02, 0), 'gooseBill'),
  ];
  for (const s of [-1, 1]) parts.push(paint(ball(0.04, 1, 1, 0.6).translate(0.1, 0.06, s * 0.145), 'gooseEye', FINISH.PAINT));
  return join(parts);
}
/** The lower half of the bill, about its hinge. */
export const gooseJawGeometry = () => paint(new THREE.ConeGeometry(0.085, 0.28, 12).rotateZ(-Math.PI / 2).scale(1, 0.4, 1).translate(0.14, 0, 0), 'gooseBill');

// --- The mirror ball -------------------------------------------------------------------------------

export const DISCO_R = 0.46;
/** The post it turns on. */
export const discoPostGeometry = () => join([
  paint(new THREE.CylinderGeometry(0.05, 0.05, 0.22, 10).translate(0, 0.1, 0), 'bumperChrome', FINISH.METAL),
  paint(new THREE.CylinderGeometry(0.2, 0.24, 0.05, 18).translate(0, 0.025, 0), 'taxiTrim'),
]);
/**
 * The ball about its own middle. **Faceted, and meant to be**: the house rule is smooth geometry, and
 * tiles are what a mirror ball is. Each tile is a shade of its own, since a real one is only ever a
 * patchwork of whatever each tile happens to be looking at.
 */
export function discoBallGeometry() {
  const g = new THREE.SphereGeometry(DISCO_R, 16, 11).toNonIndexed();
  g.computeVertexNormals();
  const { count } = g.attributes.position;
  const colors = new Float32Array(count * 3);
  const tones = ['discoBright', 'discoSilver', 'discoSilver', 'discoDark', 'discoPink', 'discoBlue'].map((n) => color(n));
  for (let t = 0; t < count; t += 6) {
    // Scattered by a hash of the tile: two neighbours the same is fine, a stripe is not.
    const c = tones[Math.floor(Math.abs(Math.sin(t * 12.9898) * 43758.5453) % tones.length)];
    for (let k = 0; k < 6 && t + k < count; k++) c.toArray(colors, (t + k) * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return setFinish(g, FINISH.METAL);
}

// --- The sombrero ----------------------------------------------------------------------------------

/** About the middle of the underside of its brim. Oversized for a car: the brim is wider than the roof. */
export function sombreroGeometry() {
  const turned = (points, name) => paint(new THREE.LatheGeometry(points.map(([x, y]) => new THREE.Vector2(x, y)), 36), name);
  const parts = [
    turned([[0.42, 0], [0.8, 0.02], [1.06, 0.12], [1.2, 0.3], [1.16, 0.33], [1.02, 0.18], [0.78, 0.08], [0.44, 0.06]], 'sombreroStraw'),
    turned([[0.45, 0.02], [0.42, 0.22], [0.34, 0.6], [0.22, 0.86], [0.1, 0.95], [0.0001, 0.97]], 'sombreroStraw'),
    turned([[0.462, 0.07], [0.44, 0.24], [0.42, 0.24]], 'sombreroRed'),
    turned([[0.36, 0.56], [0.33, 0.66], [0.3, 0.66]], 'sombreroGreen'),
    turned([[1.215, 0.27], [1.225, 0.33], [1.17, 0.36], [1.13, 0.31]], 'sombreroRed'),
  ];
  // Bobbles round the rim.
  for (let k = 0; k < 14; k++) {
    const a = (k / 14) * Math.PI * 2;
    parts.push(paint(new THREE.SphereGeometry(0.075, 10, 8).translate(Math.cos(a) * 1.2, 0.24, Math.sin(a) * 1.2), k % 2 ? 'sombreroGreen' : 'taxiSign'));
  }
  return join(parts);
}
