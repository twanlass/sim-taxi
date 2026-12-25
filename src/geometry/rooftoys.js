import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bakeColor, setFinish, softenNormals, FINISH } from '../util/geo.js';
import { color } from '../palette.js';
import { flexible } from './flex.js';

// The shop's fun parts that stand on the taxi's roof: the goose (game/goose.js), the mirror ball
// (game/disco.js) and the sombrero. Car-local, before TAXI_SCALE, each about its own foot.
//
// The back of the roof is one spot, and the goose, the ball and the ejector seat share it: one at a time
// (Tyler, 2026-12-25; `spot` in game/upgrades.js). The taxi sign keeps the front, and the sombrero goes on
// top of whatever is there, the goose's head first. The holidays' Santa hat comes off for any of them.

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
 * `size`: at 1 it was a duck's worth of pixels at play zoom. `head` is how high the top of its head is over
 * the end of the neck, for a hat.
 */
export const GOOSE = Object.freeze({ size: 1.25, neckX: 0.2, neckY: 0.5, rest: 0.68, leave: 0.5, head: 0.15, jawX: 0.13, jawY: -0.055 });

/** What hangs off the bird: its wings, its tail and its feet. The bird itself is the neck's (`gooseNeckGeometry`). */
export function gooseBodyGeometry() {
  const parts = [
    paint(new THREE.ConeGeometry(0.2, 0.42, 14).scale(0.6, 1, 1).rotateZ(1.05).translate(-0.5, 0.52, 0), 'gooseWing'),
  ];
  for (const s of [-1, 1]) {
    parts.push(paint(ball(0.3, 1.15, 0.62, 0.3).rotateZ(-0.14).translate(-0.1, 0.45, s * 0.29), 'gooseWing'));
    parts.push(paint(new THREE.CylinderGeometry(0.035, 0.035, 0.16, 8).translate(0.02, 0.08, s * 0.14), 'gooseBill'));
    parts.push(paint(ball(0.13, 1.2, 0.25, 0.8).translate(0.08, 0.025, s * 0.14), 'gooseBill'));
  }
  return join(parts);
}

// The body, tail to chest, off the goose's own foot: [x, y, half height, half width, leaning back].
const BODY = [
  [-0.56, 0.52, 0.02, 0.02, -0.3], [-0.53, 0.5, 0.075, 0.09, -0.28], [-0.44, 0.46, 0.155, 0.185, -0.22], [-0.3, 0.42, 0.235, 0.27, -0.12],
  [-0.14, 0.395, 0.29, 0.32, 0], [0.0, 0.4, 0.3, 0.325, 0.14], [0.11, 0.44, 0.282, 0.3, 0.34],
];
// How thick the neck is along its length: out of the chest, in, and out again under the head.
const NECK = [[0, 0.25], [0.12, 0.205], [0.26, 0.15], [0.42, 0.115], [0.6, 0.1], [0.78, 0.102], [0.9, 0.11], [1, 0.115]];
/**
 * The body and the neck in one skin, so there is no seam where they meet. The neck is to be bent from the
 * chest to the head (`flexTo`), leaving at `GOOSE.leave`; the body is laid out behind its first ring, and
 * so stays where it is.
 */
export function gooseNeckGeometry() {
  const steps = 22;
  const sides = 22;
  const body = through(BODY, 14).map(([x, y, up, wide, lean]) => oval(0, 0, up, wide, sides)
    .map((v) => v.applyAxisAngle(AXLE, lean).add(new THREE.Vector3(x - GOOSE.neckX, y - GOOSE.neckY, 0)).applyAxisAngle(AXLE, -GOOSE.leave)));
  const neck = through(NECK.map(([u, r]) => [u * GOOSE.rest, r]), steps).map(([x, r]) => oval(x, 0, r, r, sides));
  const g = loft([...body, ...neck], false);
  const at = g.attributes.position;
  // Every corner of a neck ring is on the same x, and everything behind the first is body.
  const along = Float32Array.from({ length: at.count }, (_, i) => Math.max(0, at.getX(i) / GOOSE.rest));
  for (let i = 0, behind = 6 * sides * (body.length - 1); i < at.count; i++) if (i < behind) along[i] = 0;
  return flexible(paint(g, 'gooseBody'), (i) => along[i], (u) => u * GOOSE.rest);
}
const AXLE = new THREE.Vector3(0, 0, 1);
/** A smooth run of `n` + 1 rows through the rows given. */
function through(rows, n) {
  const at = (r, j) => rows[Math.max(0, Math.min(rows.length - 1, r))][j];
  return Array.from({ length: n + 1 }, (_, i) => {
    const p = (i / n) * (rows.length - 1);
    const r = Math.min(rows.length - 2, Math.floor(p));
    const t = p - r;
    return rows[0].map((_, j) => {
      const [a, b, c, d] = [at(r - 1, j), at(r, j), at(r + 1, j), at(r + 2, j)];
      return b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
    });
  });
}

/** One ring round the x axis: `up` and `wide` its half height and half width, `flat` how much of its lower half is left. */
function oval(x, y, up, wide, sides = 20, flat = 1) {
  return Array.from({ length: sides }, (_, k) => {
    const a = (k / sides) * Math.PI * 2;
    const c = Math.cos(a);
    return new THREE.Vector3(x, y + c * up * (c < 0 ? flat : 1), Math.sin(a) * wide);
  });
}
/** Skin rings laid out along +x, and close the ends. */
function loft(rings, capped = true) {
  const P = [];
  const tri = (...vs) => { for (const v of vs) P.push(v.x, v.y, v.z); };
  const n = rings[0].length;
  for (let r = 0; r < rings.length - 1; r++) {
    for (let k = 0; k < n; k++) {
      const [a, b, c, d] = [rings[r][k], rings[r][(k + 1) % n], rings[r + 1][(k + 1) % n], rings[r + 1][k]];
      tri(a, b, d);
      tri(b, c, d);
    }
  }
  if (capped) {
    for (const [ring, back] of [[rings[0], true], [rings.at(-1), false]]) {
      const mid = ring.reduce((sum, v) => sum.add(v), new THREE.Vector3()).divideScalar(n);
      for (let k = 0; k < n; k++) { if (back) tri(mid, ring[(k + 1) % n], ring[k]); else tri(mid, ring[k], ring[(k + 1) % n]); }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  return g;
}

const MOUTH_Y = -0.05;      // the line the bill opens along
// A row of little points down each side of the bill, `up` 1 or -1. Shut, each row is inside the other half.
const teeth = (from, to, wide, y, up) => {
  const row = [];
  for (let k = 0; k < 6; k++) {
    const x = from + ((to - from) * k) / 5;
    for (const s of [-1, 1]) row.push(paint(new THREE.ConeGeometry(0.013, 0.028, 6).rotateX(up > 0 ? 0 : Math.PI).translate(x, y + up * 0.012, s * wide(x)), 'gooseBody'));
  }
  return row;
};

/**
 * The head about where the neck meets it, looking along +x (Tyler, 2026-12-25: "do another pass on the goose
 * head to look less placeholder"; it was a ball with two cones on it). A long wedge whose forehead runs into
 * a deep, broad bill, eyes high on the sides, and a brow slanted down at the front: it is a goose, so it is cross.
 */
export function gooseHeadGeometry() {
  const parts = [];
  // [along, middle, half height, half width]
  parts.push(paint(loft(through([
    [-0.175, 0.0, 0.02, 0.02], [-0.166, 0.002, 0.056, 0.05], [-0.14, 0.006, 0.092, 0.082], [-0.1, 0.012, 0.122, 0.108],
    [-0.05, 0.017, 0.141, 0.125], [0.0, 0.018, 0.146, 0.13], [0.05, 0.014, 0.14, 0.127], [0.1, 0.004, 0.127, 0.118],
    [0.15, -0.008, 0.11, 0.105], [0.2, -0.016, 0.092, 0.09], [0.24, -0.02, 0.06, 0.06],
  ], 28).map(([x, y, up, wide]) => oval(x, y, Math.max(0.004, up), Math.max(0.004, wide), 36))), 'gooseBody'));
  // The top of the bill, flat along the mouth: a lip standing proud of the face, a dip, and a round broad end.
  parts.push(paint(loft(through([
    [0.118, 0.184, 0.131], [0.13, 0.19, 0.135], [0.15, 0.178, 0.129], [0.18, 0.148, 0.117], [0.22, 0.116, 0.106], [0.27, 0.09, 0.098], [0.33, 0.073, 0.095],
    [0.39, 0.064, 0.096], [0.44, 0.056, 0.092], [0.48, 0.045, 0.08], [0.507, 0.031, 0.06], [0.52, 0.014, 0.032],
  ], 28).map(([x, up, wide]) => oval(x, MOUTH_Y, up, wide, 36, 0.1))), 'gooseBill'));
  // Its roof, a hair under it, for when it is open.
  parts.push(paint(loft([[0.12, 0.01, 0.1], [0.3, 0.01, 0.082], [0.44, 0.01, 0.078], [0.49, 0.008, 0.05]]
    .map(([x, up, wide]) => oval(x, MOUTH_Y - 0.012, up, wide, 16))), 'gooseMouth'));
  // The nail on the end, hooked over it.
  parts.push(paint(ball(0.034, 0.8, 0.75, 1).translate(0.499, MOUTH_Y + 0.022, 0), 'gooseNail', FINISH.PAINT));
  parts.push(...teeth(0.2, 0.4, (x) => 0.066 - Math.max(0, x - 0.33) * 0.12, MOUTH_Y - 0.004, -1));
  for (const s of [-1, 1]) {
    parts.push(paint(ball(0.016, 1.7, 0.7, 0.6).rotateZ(-0.25).rotateY(-s * 0.1).translate(0.285, MOUTH_Y + 0.052, s * 0.079), 'gooseNail'));
    // The corner of the mouth, hooked up at the back.
    const grin = new THREE.CatmullRomCurve3([[0.235, MOUTH_Y - 0.002, 0.1], [0.16, MOUTH_Y - 0.004, 0.124], [0.11, MOUTH_Y + 0.008, 0.127], [0.08, MOUTH_Y + 0.04, 0.126]]
      .map(([x, y, z]) => new THREE.Vector3(x, y, s * z)));
    parts.push(paint(new THREE.TubeGeometry(grin, 10, 0.011, 6, false), 'gooseNail'));
    const eye = (g, out) => g.rotateX(-s * 0.35).rotateY(-s * 0.12).translate(0.062 + out * 0.12, 0.068 + out * 0.34, s * (0.106 + out));
    parts.push(paint(eye(ball(0.047, 1, 1, 0.5), 0), 'gooseBill'));
    parts.push(paint(eye(ball(0.036, 1, 1, 0.62), 0.008), 'gooseEye', FINISH.PAINT));
    parts.push(paint(ball(0.0105, 1, 1, 1).translate(0.08, 0.09, s * 0.1345), 'gooseBody'));
    // The brow: a heavy ridge over the eye, down at the front.
    const brow = new THREE.CapsuleGeometry(0.021, 0.095, 6, 12).rotateZ(Math.PI / 2 - 0.42).rotateY(-s * 0.16).scale(1, 1, 1.25);
    parts.push(paint(brow.translate(0.066, 0.112, s * 0.112), 'gooseBrow'));
  }
  return join(parts.map((p) => (p.index ? p.toNonIndexed() : p)));
}
/** The lower half of the bill, about its hinge: a scoop, with a tongue in it. */
export function gooseJawGeometry() {
  const parts = [paint(loft([
    [-0.02, 0.05, 0.09], [0.05, 0.052, 0.092], [0.14, 0.044, 0.085], [0.23, 0.036, 0.082], [0.29, 0.028, 0.072], [0.325, 0.018, 0.05], [0.34, 0.008, 0.024],
  ].map(([x, deep, wide]) => oval(x, 0, deep, wide, 20).map((v) => (v.y > 0 ? v.setY(v.y * 0.1) : v)))), 'gooseBill')];
  parts.push(paint(loft([[0, 0.008, 0.078], [0.14, 0.008, 0.073], [0.27, 0.008, 0.062], [0.31, 0.006, 0.036]].map(([x, up, wide]) => oval(x, 0.006, up, wide, 16))), 'gooseMouth'));
  parts.push(paint(ball(0.05, 2.3, 0.34, 0.85).translate(0.15, 0.016, 0), 'gooseTongue'));
  parts.push(...teeth(0.08, 0.27, (x) => 0.068 - Math.max(0, x - 0.2) * 0.12, 0.008, 1));
  return join(parts.map((p) => (p.index ? p.toNonIndexed() : p)));
}

// --- The mirror ball -------------------------------------------------------------------------------

export const DISCO_R = 0.46;
/** Where its stub stands, by the back edge of the roof, and how far it leans out over the rear window (Tyler's sketch). */
export const DISCO = Object.freeze({ x: -0.56, tilt: 0.5, up: 0.2 + DISCO_R });
/** The post it turns on. */
export const discoPostGeometry = () => join([
  paint(new THREE.CylinderGeometry(0.055, 0.055, 0.3, 12).translate(0, 0.08, 0), 'bumperChrome', FINISH.METAL),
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
