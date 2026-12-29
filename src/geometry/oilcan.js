import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { bakeColor, setFinish, softenNormals, FINISH } from '../util/geo.js';
import { color } from '../palette.js';

// The oil slick (shop part `oil`, game/oilslick.js): the oil can off the shop's card, stood on the back bumper like a
// jerry can (Tyler, 2026-12-28). It tips out backward off its bottom edge and pours from its cap. Car-local, +x the
// nose, before TAXI_SCALE, like geometry/magnet.js. It was a license plate that flipped up over a nozzle.
//
// The can is drawn on its own feet, face to +z, at the size the card's was modelled at, and stood on the car by SIZE.

const SIZE = 0.24;
const [W, H, D] = [2.1, 2.5, 1.15];
const BAND = 0.34;
const FOOT = H / 2 + BAND / 2;               // the can's middle above its own foot
const DEEP = (D + 0.18) * SIZE;              // front to back, over the bands
const CAP = 0.56;                            // how far right of the middle the cap is, as you look at its face
const CAP_TOP = FOOT + H / 2 + BAND / 2 + 0.42;

/** The can's inner face, its foot, and how far over it goes to pour, radians. */
export const OIL = Object.freeze({ x: -1.99, y: 0.51, open: 1.95 });
/** The edge it tips over: the bottom of its face. */
export const OIL_HINGE = Object.freeze({ x: OIL.x - DEEP, y: OIL.y });
/** Where the oil leaves the cap once it is over, car-local. */
export const OIL_TIP = (() => {
  const [up, back] = [CAP_TOP * SIZE, DEEP / 2];
  const [c, s] = [Math.cos(OIL.open), Math.sin(OIL.open)];
  return Object.freeze({ x: OIL_HINGE.x + back * c - up * s, y: OIL_HINGE.y + back * s + up * c, z: CAP * SIZE });
})();

// `bakeColor` recomputes the normals per face, so a curve has to be put back after it.
const paint = (g, name, finish = FINISH.PAINT, crease = 50) => softenNormals(setFinish(bakeColor(g.index ? g.toNonIndexed() : g, color(name)), finish), crease);
const round = (w, h, d, r, x, y, z, name, finish) => paint(new RoundedBoxGeometry(w, h, d, 4, r).translate(x, y, z), name, finish);
function merged(parts) {
  const g = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  return g;
}

/** The drop on its face, grown by `k` all round. */
function dropShape(k) {
  const [R, tall, n] = [0.66, 0.92, 48];
  const side = Array.from({ length: n + 1 }, (_, i) => {
    const t = (i / n) * Math.PI;
    const y = -Math.cos(t);
    return [Math.sin(t) * Math.max(0, Math.cos(t / 2)) ** 1.15 * R * 1.32, y * tall];
  });
  const grown = side.map(([x, y], i) => [i === 0 || i === n ? 0 : x + k, y + (i === 0 ? -k : i === n ? k * 1.9 : (y / tall) * k)]);
  const shape = new THREE.Shape();
  grown.forEach(([x, y], i) => (i ? shape.lineTo(x, y) : shape.moveTo(x, y)));
  grown.slice(1, -1).reverse().forEach(([x, y]) => shape.lineTo(-x, y));
  return shape;
}
/** The shine on it: a crescent, low on the left. */
function shineShape() {
  const [far, near] = [[], []];
  for (let i = 0; i <= 20; i++) {
    const u = i / 20;
    const a = Math.PI * (1.02 + u * 0.42);
    const w = 0.1 * Math.sin(Math.PI * u) ** 0.6;
    far.push([Math.cos(a) * (0.66 + w), Math.sin(a) * (0.66 + w)]);
    near.unshift([Math.cos(a) * (0.66 - w), Math.sin(a) * (0.66 - w)]);
  }
  const shape = new THREE.Shape();
  [...far, ...near].forEach(([x, y], i) => (i ? shape.lineTo(x, y) : shape.moveTo(x, y)));
  return shape;
}

/** The can about the edge it tips over: red, steel round both ends, a cap, and the drop of oil on the face behind the car. */
export function oilCanGeometry() {
  const flat = (shape, out, name) => paint(new THREE.ShapeGeometry(shape, 1).translate(0, -0.1, D / 2 + out), name);
  const cap = [[0.0001, 0], [0.4, 0], [0.4, 0.32], [0.37, 0.39], [0.3, 0.42], [0.0001, 0.42]].map(([r, y]) => new THREE.Vector2(r, y));
  const top = H / 2 + BAND / 2;
  const g = merged([
    round(W, H, D, 0.16, 0, 0, 0, 'partRed'),
    round(W + 0.18, BAND, D + 0.18, 0.15, 0, -H / 2, 0, 'partSteel', FINISH.METAL),
    round(W + 0.18, BAND, D + 0.18, 0.15, 0, H / 2, 0, 'partSteel', FINISH.METAL),
    round(W - 0.24, 0.1, D - 0.23, 0.05, 0, top + 0.01, 0, 'partIron', FINISH.METAL),
    paint(new THREE.LatheGeometry(cap, 28).translate(CAP, top, 0), 'partSteel', FINISH.METAL, 40),
    flat(dropShape(0.1), 0.045, 'taxiSign'),
    flat(dropShape(0), 0.09, 'oilInk'),
    paint(new THREE.ShapeGeometry(shineShape(), 1).scale(0.62, 0.62, 1).translate(0, -0.42, D / 2 + 0.135), 'taxiSign'),
  ]);
  // Its foot at nought, its face the hinge's side, then turned to look out behind the car.
  return g.translate(0, FOOT, -(D + 0.18) / 2).scale(SIZE, SIZE, SIZE).rotateY(-Math.PI / 2);
}

/** What holds it: a tray it stands in, two arms back to the bumper, and a hook either side at the edge it tips over. */
export function oilRackGeometry() {
  const wide = (W + 0.18) * SIZE;
  const box = (x0, x1, y0, y1, z0, z1) => paint(new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0).translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2), 'partIron', FINISH.METAL, 1);
  const { x, y } = OIL;
  const end = OIL_HINGE.x;
  const side = wide / 2 + 0.015;
  return merged([
    box(end - 0.02, -1.86, y - 0.06, y - 0.012, -side, side),
    // Up against the bumper, under the license plate.
    box(x + 0.01, x + 0.05, y - 0.05, y + 0.07, -side, side),
    ...[-1, 1].flatMap((s) => {
      const [a, b] = s > 0 ? [side, side + 0.035] : [-side - 0.035, -side];
      return [
        box(end - 0.02, x + 0.05, y - 0.06, y + 0.15, a, b),
        paint(new THREE.CylinderGeometry(0.035, 0.035, 0.03, 16).rotateX(Math.PI / 2).translate(end + 0.03, y + 0.07, s * (side + 0.045)), 'partSteel', FINISH.METAL),
      ];
    }),
  ]);
}

/** The oil on its way to the road, one unit tall and hung from its top, so its height is a scale. */
export function oilStreamGeometry() {
  const points = [[0.0001, -1], [0.2, -1], [0.13, -0.94], [0.085, -0.8], [0.075, -0.5], [0.085, -0.15], [0.1, 0], [0.0001, 0]];
  return paint(new THREE.LatheGeometry(points.map(([r, h]) => new THREE.Vector2(r, h)), 16), 'oilInk');
}
