import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bakeColor, setFinish, softenNormals, FINISH } from '../util/geo.js';
import { color } from '../palette.js';

// The oil slick (shop part `oil`, game/oilslick.js): a license plate on the back bumper that flips up, and
// the nozzle that comes out from behind it. Car-local, +x the nose, before TAXI_SCALE, like
// geometry/magnet.js.
//
// The plate is twice the size of the stock one it covers: that one is 4px across at play zoom, and the whole
// joke is seeing it open.

/** The housing's back face, the plate's middle height, and its size. `out` is how far the nozzle slides. */
export const OIL = Object.freeze({ x: -2.02, y: 0.88, w: 0.98, h: 0.46, out: 0.4, open: 1.9 });
/** What the plate swings on: its own top edge. */
export const OIL_HINGE = Object.freeze({ x: OIL.x - 0.012, y: OIL.y + OIL.h / 2 });
const FROM = -1.7;           // where the housing meets the body, inside the bumper
const PIPE = 0.115;          // 2px across at play zoom, and the fattest that clears the housing's lip
/** Where the oil leaves the nozzle at full stretch, car-local. */
export const OIL_TIP = Object.freeze({ x: OIL.x - OIL.out - 0.1, y: OIL.y - 0.2 });

// `bakeColor` recomputes the normals per face, so a curve has to be put back after it.
const paint = (g, name, finish, crease = 50) => softenNormals(setFinish(bakeColor(g, color(name)), finish), crease);
const box = (w, h, d, x, y, z, name, finish) => paint(new THREE.BoxGeometry(w, h, d).translate(x, y, z), name, finish, 1);
function merged(parts) {
  const flat = parts.map((p) => (p.index ? p.toNonIndexed() : p));
  const g = mergeGeometries(flat, false);
  parts.forEach((p) => p.dispose());
  return g;
}

/** The housing: four walls round a black hole, so the plate has something to open onto. */
export function oilBoxGeometry() {
  const { x, y, w, h } = OIL;
  const depth = FROM - x;
  const mid = x + depth / 2;
  const wall = 0.05;
  return merged([
    box(depth, wall, w, mid, y + (h - wall) / 2, 0, 'partIron', FINISH.METAL),
    box(depth, wall, w, mid, y - (h - wall) / 2, 0, 'partIron', FINISH.METAL),
    ...[-1, 1].map((s) => box(depth, h - wall * 2, wall, mid, y, s * (w - wall) / 2, 'partIron', FINISH.METAL)),
    box(0.03, h - wall * 2, w - wall * 2, FROM - 0.06, y, 0, 'taxiTrim', FINISH.MATTE),
  ]);
}

/** The plate about its hinge, hanging down from it: cream, a dark rim, and OIL across it. */
export function oilPlateGeometry() {
  const { w, h } = OIL;
  const mid = -h / 2;
  const face = -0.034;
  const parts = [
    box(0.024, h, w, -0.012, mid, 0, 'taxiTrim', FINISH.PAINT),
    box(0.012, h - 0.07, w - 0.07, -0.026, mid, 0, 'taxiSign', FINISH.PAINT),
  ];
  // Read from behind the car, so along +z.
  const ink = (dh, dw, up, z) => parts.push(box(0.014, dh, dw, face, mid + up, z, 'oilInk', FINISH.PAINT));
  const tall = 0.27;
  const bar = 0.062;
  const o = new THREE.TorusGeometry(0.1, bar / 2, 8, 28).rotateY(Math.PI / 2).scale(0.3, 1.04, 1.04).translate(face, mid, -0.23);
  parts.push(paint(o, 'oilInk', FINISH.PAINT));
  ink(tall, bar, 0, 0.0);
  ink(tall, bar, 0, 0.17);
  ink(bar, 0.12, -(tall - bar) / 2, 0.25);
  // A bolt in each top corner.
  for (const s of [-1, 1]) {
    parts.push(paint(new THREE.SphereGeometry(0.026, 10, 6).scale(0.6, 1, 1).translate(-0.03, -0.075, s * (w / 2 - 0.08)), 'partSteel', FINISH.METAL));
  }
  return merged(parts);
}

/** The nozzle, stowed inside the housing: a chrome pipe, a brass collar and a mouth bent down at the road. */
export function oilNozzleGeometry() {
  const { x, y } = OIL;
  const path = new THREE.CatmullRomCurve3([[0.26, 0], [0.12, 0], [0.02, -0.01], [-0.05, -0.06], [-0.075, -0.15]]
    .map(([dx, dy]) => new THREE.Vector3(x + dx, y + dy, 0)), false, 'centripetal');
  const parts = [
    paint(new THREE.TubeGeometry(path, 18, PIPE, 16, false), 'bumperChrome', FINISH.METAL),
    paint(new THREE.TorusGeometry(PIPE + 0.012, 0.038, 10, 22).rotateY(Math.PI / 2).translate(x + 0.08, y, 0), 'partGold', FINISH.METAL),
    paint(new THREE.TorusGeometry(PIPE + 0.002, 0.034, 10, 22).rotateX(Math.PI / 2).rotateZ(-0.24).translate(x - 0.078, y - 0.155, 0), 'partGold', FINISH.METAL),
    paint(new THREE.CircleGeometry(PIPE, 18).rotateX(Math.PI / 2).rotateZ(-0.24).translate(x - 0.077, y - 0.153, 0), 'oilInk', FINISH.PAINT),
  ];
  return merged(parts);
}

/** The oil on its way to the road, one unit tall and hung from its top, so its height is a scale. */
export function oilStreamGeometry() {
  const points = [[0.0001, -1], [0.2, -1], [0.13, -0.94], [0.085, -0.8], [0.075, -0.5], [0.085, -0.15], [0.1, 0], [0.0001, 0]];
  return paint(new THREE.LatheGeometry(points.map(([r, h]) => new THREE.Vector2(r, h)), 16), 'oilInk', FINISH.PAINT);
}
