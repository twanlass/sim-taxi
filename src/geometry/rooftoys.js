import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bakeColor, setFinish, softenNormals, FINISH } from '../util/geo.js';
import { color } from '../palette.js';
import { flexible } from './flex.js';
import { mirrorBallGeometry } from './mirrorball.js';
import { HEAD } from './mohawk.js';
import { burgerHatGeometry } from './burgerhat.js';

// The shop's fun parts that stand on the taxi's roof: the goose (game/goose.js), the mirror ball
// (game/disco.js) and the hats. Car-local, before TAXI_SCALE, each about its own foot.
//
// The back of the roof is one spot, and the goose and the ball share it: one at a time (Tyler, 2026-12-25; `spot` in game/upgrades.js). The taxi sign keeps the front, and a hat (`HATS`, one at a time as well) goes on
// top of whatever is there: the goose's head, or the head of whoever is in the ejector seat. The holidays' Santa hat comes off for any of them.
//
// The ejector seat stands on the trunk right behind them, and they move up to give it room (`BY_SEAT`).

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
export function through(rows, n) {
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
export function oval(x, y, up, wide, sides = 20, flat = 1) {
  return Array.from({ length: sides }, (_, k) => {
    const a = (k / sides) * Math.PI * 2;
    const c = Math.cos(a);
    return new THREE.Vector3(x, y + c * up * (c < 0 ? flat : 1), Math.sin(a) * wide);
  });
}
/** Skin rings laid out along +x, and close the ends. */
export function loft(rings, capped = true) {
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
  // Narrower than the lower half all the way along, or it shows as a red lip on the shut bill.
  parts.push(paint(loft(through([[0.12, 0.007, 0.075], [0.3, 0.007, 0.066], [0.41, 0.006, 0.046], [0.445, 0.004, 0.02]], 12)
    .map(([x, up, wide]) => oval(x, MOUTH_Y - 0.011, up, wide, 20))), 'gooseMouth'));
  parts.push(...teeth(0.2, 0.36, (x) => 0.056 - Math.max(0, x - 0.27) * 0.16, MOUTH_Y - 0.002, -1));
  for (const s of [-1, 1]) {
    parts.push(paint(ball(0.016, 1.7, 0.7, 0.6).rotateZ(-0.25).rotateY(-s * 0.1).translate(0.285, MOUTH_Y + 0.052, s * 0.079), 'gooseNail'));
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
  // Its back end comes to a point inside the head.
  const parts = [paint(loft(through([
    [-0.09, 0.006, 0.03], [-0.05, 0.028, 0.07], [0.0, 0.045, 0.092], [0.06, 0.05, 0.096], [0.14, 0.044, 0.088], [0.23, 0.036, 0.084], [0.29, 0.028, 0.074], [0.33, 0.019, 0.054], [0.352, 0.01, 0.03], [0.36, 0.003, 0.01],
  ], 30).map(([x, deep, wide]) => oval(x, 0, deep, wide, 36).map((v) => (v.y > 0 ? v.setY(v.y * 0.1) : v)))), 'gooseBill')];
  parts.push(paint(loft(through([[0, 0.006, 0.074], [0.14, 0.006, 0.071], [0.27, 0.006, 0.06], [0.31, 0.004, 0.036]], 12).map(([x, up, wide]) => oval(x, 0.004, up, wide, 20))), 'gooseMouth'));
  parts.push(paint(ball(0.05, 2.3, 0.34, 0.85).translate(0.15, 0.016, 0), 'gooseTongue'));
  parts.push(...teeth(0.08, 0.27, (x) => 0.068 - Math.max(0, x - 0.2) * 0.12, 0.008, 1));
  return join(parts.map((p) => (p.index ? p.toNonIndexed() : p)));
}

// --- The mirror ball -------------------------------------------------------------------------------

export const DISCO_R = 0.46;
/** Where its stub stands, by the back edge of the roof, and how far it leans out over the rear window (Tyler's sketch). */
export const DISCO = Object.freeze({ x: -0.56, tilt: 0.5, up: 0.2 + DISCO_R });
/** Where the goose stands, and the ball and its lean, with the ejector seat's back at the edge of the roof. */
export const BY_SEAT = Object.freeze({ goose: -0.12, disco: -0.22, tilt: 0 });
/** The post it turns on. */
export const discoPostGeometry = () => paint(new THREE.CylinderGeometry(0.055, 0.055, 0.17, 20).toNonIndexed().translate(0, 0.145, 0), 'bumperChrome', FINISH.METAL);
/** The plate it is bolted down by, flat on the roof however far the post leans (Tyler, 2026-12-28), and the socket the post leans in. */
export const discoPlateGeometry = () => join([
  paint(new THREE.CylinderGeometry(0.2, 0.22, 0.045, 32).toNonIndexed().translate(0, 0.0225, 0), 'taxiTrim'),
  paint(new THREE.SphereGeometry(0.105, 24, 10, 0, Math.PI * 2, 0, Math.PI / 2).toNonIndexed().translate(0, 0.035, 0), 'bumperChrome', FINISH.METAL),
  ...[0, 1, 2, 3].map((k) => paint(new THREE.SphereGeometry(0.022, 10, 6).scale(1, 0.7, 1).toNonIndexed().translate(0.155 * Math.cos((k + 0.5) * Math.PI / 2), 0.045, 0.155 * Math.sin((k + 0.5) * Math.PI / 2)), 'partSteel', FINISH.METAL)),
]);
/** The ball itself: geometry/mirrorball.js. */
export const discoBallGeometry = () => mirrorBallGeometry(DISCO_R);

// --- The hats ----------------------------------------------------------------------------------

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
  return join(parts);
}

/** A closed-round sheet: `at(u, v)` is a point, `u` 0..1 round the hat (from the front, over the right side) and `v` 0..1 from the first ring to the last, facing out as `v` climbs. */
function skin(at, round, rows, name) {
  const P = [];
  const ring = (r) => Array.from({ length: round }, (_, k) => at(k / round, r / rows));
  for (let r = 0; r < rows; r++) {
    const [lo, hi] = [ring(r), ring(r + 1)];
    for (let k = 0; k < round; k++) {
      const n = (k + 1) % round;
      for (const tri of [[lo[k], lo[n], hi[k]], [lo[n], hi[n], hi[k]]]) {
        // The last ring of a crown is one point, and half its triangles are nothing.
        if (tri.some((p, i) => tri.some((q, j) => j > i && Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) < 1e-6))) continue;
        P.push(...tri.flat());
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.computeVertexNormals();
  return paint(g, name);
}

// Every crown has to swallow the taxi sign, which stands inside it: 0.43 out at the corners and 0.3 tall. And
// the mirror ball, 0.46 across the middle and 0.42 up into it.

/**
 * A knitted beanie: a fat folded cuff, a ribbed dome with a snow band round it, and a pom-pom. The pom-pom is
 * most of what says beanie at play zoom, where the whole hat is 11 px across, so it is a big one.
 */
export function beanieGeometry() {
  const RIBS = 18;
  const rib = (u, deep) => 1 + deep * Math.cos(u * Math.PI * 2 * RIBS);
  // A section of the hat, from its profile: `[radius, height]`s, ribbed by `deep`.
  const knit = (points, name, deep) => {
    const curve = new THREE.SplineCurve(points.map(([x, y]) => new THREE.Vector2(x, y)));
    return skin((u, v) => {
      const p = curve.getPoint(v);
      const a = -u * Math.PI * 2;
      const r = p.x * rib(u, deep);
      return [Math.cos(a) * r, p.y, Math.sin(a) * r];
    }, RIBS * 4, (points.length - 1) * 2, name);
  };
  const parts = [
    knit([[0.5, 0.02], [0.61, 0], [0.69, 0.07], [0.7, 0.18], [0.66, 0.28], [0.56, 0.3]], 'beanieWool', 0.022),
    knit([[0.6, 0.26], [0.615, 0.36], [0.605, 0.44]], 'beanieKnit', 0.018),
    knit([[0.605, 0.44], [0.59, 0.51], [0.56, 0.58]], 'beanieRed', 0.018),
    knit([[0.56, 0.58], [0.47, 0.73], [0.32, 0.86], [0.16, 0.93], [0, 0.95]], 'beanieKnit', 0.018),
  ];
  // The pom-pom: a ball with its surface pushed in and out, by position so that no corner comes apart.
  const pom = new THREE.IcosahedronGeometry(1, 8);
  const at = pom.attributes.position;
  for (let i = 0; i < at.count; i++) {
    const [x, y, z] = [at.getX(i), at.getY(i), at.getZ(i)];
    const r = 0.27 * (1 + 0.07 * Math.sin(x * 9 + 1) * Math.sin(y * 9) * Math.sin(z * 9 + 2) + 0.05 * Math.sin(x * 5 + z * 6));
    at.setXYZ(i, x * r, y * r + 1.13, z * r);
  }
  parts.push(paint(pom, 'beanieWool'));
  return join(parts);
}

/**
 * A cowboy hat, its front to the front of the car: a brim rolled up at the sides and dipped at the front and back, and
 * a tall crown with a crease down the middle and a pinch either side of the front.
 */
export function cowboyHatGeometry() {
  const LONG = 0.6;
  const WIDE = 0.52;
  const spin = (u) => { const a = -u * Math.PI * 2; return [Math.cos(a), Math.sin(a)]; };
  // The brim at `out` 0..1 from the crown to the edge.
  const brim = (u, out, up) => {
    const [c, s] = spin(u);
    const side = s * s;
    const x = c * (LONG - 0.06 + out * 0.72);
    // Rolled in as well as up: past the turn it is climbing, not reaching.
    const z = s * (WIDE - 0.06 + (out - 0.2 * out ** 3 * side) * 0.66);
    return [x, 0.02 + up + 0.52 * side * side * out ** 2.2 - 0.07 * (1 - side) * out * out, z];
  };
  const THICK = 0.055;
  const crown = (u, v) => {
    const [c, s] = spin(u);
    // Up the wall, then in over the top.
    const wall = Math.min(1, v / 0.62);
    const over = Math.max(0, (v - 0.62) / 0.38);
    const size = (1 - 0.15 * wall) * Math.cos(over * Math.PI / 2);
    let x = c * LONG * size;
    let z = s * WIDE * size;
    let y = 0.72 * wall + 0.13 * Math.sin(over * Math.PI / 2);
    // Taller at the front, dented down the middle, and pinched where a thumb and finger would take it.
    y += 0.07 * wall * wall * (x / LONG);
    y -= 0.21 * over * Math.exp(-((z / 0.17) ** 2)) * (0.75 + 0.25 * x / LONG);
    const high = Math.max(0, (y - 0.4) / 0.45);
    z *= 1 - 0.34 * high * Math.exp(-(((x - 0.4) / 0.2) ** 2));
    return [x, y, z];
  };
  // The band follows the crown a little proud of it.
  const band = (from, to, out, name) => skin((u, v) => {
    const [c, s] = spin(u);
    const y = from + (to - from) * v;
    const size = 1 - 0.15 * (y / 0.72);
    const edge = v === 0 || v === 1 ? 0 : out;
    return [c * (LONG * size + edge), y + 0.07 * (y / 0.72) ** 2 * c * size, s * (WIDE * size + edge)];
  }, 48, 4, name);
  const parts = [
    skin((u, v) => brim(u, v, THICK), 64, 10, 'cowboyFelt'),
    skin((u, v) => brim(u, 1 - v, 0), 64, 10, 'cowboyFelt'),
    skin((u, v) => { const [x, y, z] = brim(u, 1, 0); const [c, s] = spin(u); const out = 0.028 * Math.sin(v * Math.PI); return [x + c * out, y + THICK * (1 - v), z + s * out]; }, 64, 4, 'cowboyFelt'),
    skin(crown, 64, 26, 'cowboyFelt'),
    band(0.05, 0.22, 0.03, 'cowboyBand'),
  ];
  // A gold star on the front of the band.
  const star = new THREE.Shape(Array.from({ length: 10 }, (_, k) => {
    const a = Math.PI / 2 + (k * Math.PI) / 5;
    const r = k % 2 ? 0.055 : 0.13;
    return new THREE.Vector2(Math.cos(a) * r, Math.sin(a) * r);
  }));
  const badge = new THREE.ExtrudeGeometry(star, { depth: 0.03, bevelEnabled: false }).rotateY(Math.PI / 2).translate(LONG + 0.01, 0.15, 0);
  parts.push(paint(badge, 'partGold', FINISH.PAINT));
  return join(parts);
}

/**
 * The dog's cap, its front to the front of the car: the top of a beagle's head, brown, with a white blaze from the brow
 * over the crown. The ears are geometry/dogears.js's, sewn on by geometry/taxi.js, because they flap.
 */
export function dogCapGeometry() {
  const LONG = 0.62;
  const WIDE = 0.56;
  const HIGH = 0.66;
  // Straight up from the roof and then over, which a plain dome is not: the taxi sign's corners would stand out of it.
  const round = (k) => [Math.cos(k * Math.PI / 2) ** 0.64, Math.sin(k * Math.PI / 2)];
  const dome = (u, v) => {
    const a = -u * Math.PI * 2;
    const [r, y] = round(v);
    // A brow at the front, and the back of the head lower.
    const x = Math.cos(a) * r * LONG;
    return [x + 0.05 * r * Math.sin(v * Math.PI) * Math.max(0, Math.cos(a)), y * HIGH * (1 + 0.07 * Math.cos(a) * r), Math.sin(a) * r * WIDE];
  };
  // The blaze: a long flat lozenge laid over the middle of it, widest on the brow.
  const over = (v) => (v < 0.62 ? dome(0, v / 0.62) : dome(0.5, 1 - (v - 0.62) / 0.38 * 0.6));
  const blaze = (u, v) => {
    const at = 0.03 + v * 0.95;
    const [x, y] = over(at);
    const [x0, y0] = over(Math.max(0, at - 0.02));
    const [x1, y1] = over(Math.min(1, at + 0.02));
    const l = Math.hypot(x1 - x0, y1 - y0) || 1;
    const wide = 0.23 * Math.sin(Math.min(1, v * 3 + 0.35) * Math.PI / 2) * Math.sqrt(1 - v) + 0.006;
    const [c, s] = [Math.cos(u * Math.PI * 2), -Math.sin(u * Math.PI * 2)];
    // Sunk at its edges, which the dome curves away from.
    const out = 0.026 * c - 0.9 * (s * wide) ** 2;
    return [x + ((y1 - y0) / l) * out, y - ((x1 - x0) / l) * out, s * wide];
  };
  return join([skin(dome, 40, 14, 'pupFur'), skin(blaze, 16, 26, 'pupBlaze')]);
}

/**
 * The shaved head under the mohawk, with a studded band round it. The hair is geometry/mohawk.js's, planted by
 * geometry/taxi.js, because it bends.
 */
export function mohawkCapGeometry() {
  // Squarer than a dome (`headAt` in geometry/mohawk.js, the same curve): the taxi sign's corners are inside it.
  const head = (u, v) => {
    const a = -u * Math.PI * 2;
    const k = (v * Math.PI) / 2;
    const r = Math.max(0, Math.cos(k)) ** 0.64;
    return [Math.cos(a) * r * HEAD.long, Math.sin(k) * HEAD.high, Math.sin(a) * r * HEAD.wide];
  };
  const band = (u, v) => {
    const a = -u * Math.PI * 2;
    const out = 0.045 * Math.sin(v * Math.PI) ** 0.5;
    return [Math.cos(a) * (HEAD.long + out), 0.01 + 0.17 * v, Math.sin(a) * (HEAD.wide + out)];
  };
  const parts = [skin(head, 40, 14, 'mohawkScalp'), skin(band, 40, 6, 'taxiTrim')];
  for (let k = 0; k < 14; k++) {
    const a = ((k + 0.5) / 14) * Math.PI * 2;
    const stud = new THREE.ConeGeometry(0.055, 0.11, 10).rotateZ(-Math.PI / 2).translate(0.05, 0, 0).rotateY(-a);
    parts.push(paint(stud.translate(Math.cos(a) * (HEAD.long + 0.03), 0.095, Math.sin(a) * (HEAD.wide + 0.03)), 'bumperChrome', FINISH.METAL));
  }
  return join(parts.map((p) => (p.index ? p.toNonIndexed() : p)));
}

/** The fez's radius at the bottom and at the top, and its height. */
export const FEZ = Object.freeze({ base: 0.6, top: 0.45, high: 0.86 });
/**
 * A Moroccan fez: a plain red felt cone with its top cut off flat. Its tassel is geometry/fez.js's, hung on by
 * geometry/taxi.js, because it swings.
 */
export function fezGeometry() {
  const { base, top, high } = FEZ;
  const turned = (points, name) => paint(new THREE.LatheGeometry(points.map(([x, y]) => new THREE.Vector2(x, y)), 48), name);
  const wall = (y) => base + (top - base) * (y / high);
  return join([
    // Rounded over at the top, as felt is off its block.
    turned([[wall(0.06), 0.06], [wall(0.3), 0.3], [wall(0.55), 0.55], [wall(0.79), 0.79], [top - 0.004, high - 0.04], [top - 0.03, high - 0.01], [top - 0.07, high], [0.2, high + 0.005], [0.0001, high + 0.005]], 'fezFelt'),
    turned([[base - 0.03, 0], [base + 0.015, 0.01], [base + 0.02, 0.05], [base + 0.01, 0.085], [wall(0.1) - 0.01, 0.1]], 'fezHem'),
    // The stalk the cord is tied to.
    turned([[0.075, high - 0.01], [0.075, high + 0.05], [0.05, high + 0.085], [0.0001, high + 0.095]], 'fezTassel'),
  ]);
}

/**
 * The hats by their shop ids. Each is about the middle of the underside of its brim, at the same size, so that
 * one `dressRoof` (geometry/taxi.js) puts any of them on any head.
 */
export const HATS = Object.freeze({ sombrero: sombreroGeometry, beanie: beanieGeometry, cowboy: cowboyHatGeometry, dog: dogCapGeometry, mohawk: mohawkCapGeometry, fez: fezGeometry, burger: burgerHatGeometry });
