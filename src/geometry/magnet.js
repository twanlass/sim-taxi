import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bakeColor, setFinish, softenNormals, FINISH } from '../util/geo.js';
import { color } from '../palette.js';

// The rider magnet (shop part `magnet`, game/magnet.js): the cartoon horseshoe, red with silver tips,
// stood on the trunk with its prongs out over the back bumper and up. Car-local, +x the nose, before
// TAXI_SCALE, like geometry/taxiparts.js.
//
// The trunk rather than the hood, where Tyler first had it: a rider is 2.6 tall and hangs off it, and
// on the hood they stand between the camera and the road ahead. Smooth throughout (Tyler, 2026-12-04).

/** Where the back of the horseshoe sits, how far up its prongs point, and how long and wide it is. */
export const MAGNET = Object.freeze({ x: -1.3, y: 1.62, lift: 0.7, length: 1.32, half: 0.5 });

/** Where it is bolted to the trunk, which is what it rocks about. */
export const MAGNET_FOOT = Object.freeze({ x: MAGNET.x + 0.02, y: MAGNET.y - 0.41 });

const BAR = 0.19;       // the bar's radius: 3px across at play zoom, so any thinner is a wire
const TIP = 0.3;        // silver, off the end of each prong

// `bakeColor` recomputes the normals per face, so the curve has to be put back after it.
const paint = (g, name, finish) => softenNormals(setFinish(bakeColor(g, color(name)), finish), 50);

/** Prongs up +y with the bend at the bottom, spread along x, to the car's frame. */
function stand(g) {
  const out = new THREE.Vector3(-Math.cos(MAGNET.lift), Math.sin(MAGNET.lift), 0);
  const across = new THREE.Vector3(0, 0, 1);
  return g.applyMatrix4(new THREE.Matrix4()
    .makeBasis(across, out, across.clone().cross(out))
    .setPosition(MAGNET.x, MAGNET.y, 0));
}

/** The horseshoe and the bracket it is bolted down by, one geometry. */
export function magnetGeometry() {
  const { half, length } = MAGNET;
  const shoulder = length - TIP;
  const path = [];
  for (let k = 0; k <= 14; k++) {
    const a = Math.PI + (k / 14) * Math.PI;
    path.push(new THREE.Vector3(Math.cos(a) * half, half + Math.sin(a) * half, 0));
  }
  path.unshift(new THREE.Vector3(-half, shoulder, 0));
  path.push(new THREE.Vector3(half, shoulder, 0));
  const parts = [];
  const bow = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(path, false, 'centripetal'), 40, BAR, 14, false);
  parts.push(paint(stand(bow), 'partRed', FINISH.PAINT));
  for (const s of [-1, 1]) {
    const tip = new THREE.CylinderGeometry(BAR * 1.04, BAR * 1.04, TIP, 16).translate(s * half, shoulder + TIP / 2, 0);
    parts.push(paint(stand(tip), 'bumperChrome', FINISH.METAL));
  }
  const post = new THREE.CylinderGeometry(0.15, 0.22, 0.42, 14).translate(MAGNET.x + 0.02, MAGNET.y - 0.2, 0);
  parts.push(paint(post, 'partIron', FINISH.METAL));
  const flat = parts.map((p) => (p.index ? p.toNonIndexed() : p));
  const g = mergeGeometries(flat, false);
  parts.forEach((p) => p.dispose());
  return g;
}

export const ZAP_SHAPES = 8;
/**
 * The arc between the tips: ZAP_SHAPES jagged bolts end to end in one geometry, all the same length in
 * the index, so showing one is a draw range and swapping them costs nothing. Built about the middle of
 * the gap, so scaling the mesh flares it from there. `next` is a 0..1 random.
 */
export function zapGeometry(next) {
  const { half } = MAGNET;
  const bolts = [];
  for (let n = 0; n < ZAP_SHAPES; n++) {
    const points = [];
    const steps = 7;
    // Every other bolt bows well out past the tips, so the arc still shows round a rider on it.
    const bow = n % 2 ? 0.5 : 0.12;
    for (let k = 0; k <= steps; k++) {
      const u = k / steps;
      const loose = Math.sin(u * Math.PI);
      const jag = (k % 2 ? 1 : -1) * (0.08 + 0.13 * next()) * Math.min(1, loose * 2);
      points.push(new THREE.Vector3((u * 2 - 1) * half, bow * loose + jag, (next() - 0.5) * 0.3 * loose));
    }
    // Straight between its corners: a bolt with rounded ones is a noodle.
    const path = new THREE.CurvePath();
    for (let k = 0; k < steps; k++) path.add(new THREE.LineCurve3(points[k], points[k + 1]));
    bolts.push(new THREE.TubeGeometry(path, steps * 4, 0.055, 5, false));
  }
  const g = mergeGeometries(bolts, false);
  bolts.forEach((b) => b.dispose());
  const out = new THREE.Vector3(-Math.cos(MAGNET.lift), Math.sin(MAGNET.lift), 0);
  const across = new THREE.Vector3(0, 0, 1);
  g.applyMatrix4(new THREE.Matrix4().makeBasis(across, out, across.clone().cross(out)));
  g.userData.boltLength = g.index.count / ZAP_SHAPES;
  return g;
}

/**
 * The bolt from the magnet to a rider being pulled in: ZAP_SHAPES of them like the arc, one unit long up
 * +x, so its mesh's x scale is how far off they are and the wire keeps its thickness.
 */
export function beamGeometry(next) {
  const bolts = [];
  for (let n = 0; n < ZAP_SHAPES; n++) {
    const steps = 9;
    const points = [];
    for (let k = 0; k <= steps; k++) {
      const u = k / steps;
      const loose = Math.min(1, Math.sin(u * Math.PI) * 2.2);
      points.push(new THREE.Vector3(u, (k % 2 ? 1 : -1) * (0.12 + 0.3 * next()) * loose, (next() - 0.5) * 0.7 * loose));
    }
    const path = new THREE.CurvePath();
    for (let k = 0; k < steps; k++) path.add(new THREE.LineCurve3(points[k], points[k + 1]));
    bolts.push(new THREE.TubeGeometry(path, steps * 3, 0.07, 5, false));
  }
  // The tubes were swept over a unit of x, which squashes their rings the moment x is stretched: harmless,
  // since a ring is all but across x wherever the bolt is not turning a corner.
  const g = mergeGeometries(bolts, false);
  bolts.forEach((b) => b.dispose());
  g.userData.boltLength = g.index.count / ZAP_SHAPES;
  return g;
}

/** The middle of the gap between the tips, car-local: where the arc sits and a rider's back lands. */
export const MAGNET_TIP = Object.freeze({
  x: MAGNET.x - Math.cos(MAGNET.lift) * MAGNET.length,
  y: MAGNET.y + Math.sin(MAGNET.lift) * MAGNET.length,
});
