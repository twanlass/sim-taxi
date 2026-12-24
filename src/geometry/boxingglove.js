import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bakeColor, setFinish, softenNormals, FINISH } from '../util/geo.js';
import { color } from '../palette.js';

// The boxing glove (shop part `glove`, game/streetparts.js): a big red glove on a coil spring off the
// middle of the front bumper. Car-local like geometry/taxiparts.js, +x the nose, before TAXI_SCALE.
//
// Two meshes, because the punch is a transform and not a rebuild: the coil is built one unit long
// and stretched along x by its mesh's scale, and the glove rides on the end of it. Scaling a coil
// only spaces its turns out, the wire keeps its thickness, which is why the spring can be a scale
// and the glove cannot.
//
// Sized for the camera, as the bar is: a unit is about 9px through TAXI_SCALE at play zoom, so a fist
// the size of a real one would be four pixels. This one is 1.13 across, over half the car's width,
// and red against the yellow so it reads as a thing bolted on rather than part of the bumper.
// Smooth throughout (Tyler, 2026-12-04: geometry we create is smooth, not faceted).

/** Where the coil starts, on the bumper's face, and how long it is at rest and at full stretch. */
export const GLOVE = Object.freeze({
  mountX: 1.9,
  y: 0.9,
  // 0.16 at rest hid the coil inside the cuff, so there was no spring to see bounce.
  rest: 0.4,
  // 15% more of `GLOVE_REACH` than the first build's 2.3 (Tyler, 2026-12-24).
  reach: 2.91,
  /** Cocked for the next punch (game/streetparts.js): the coil shut, back and up toward the hood, tipped back. */
  shut: 0.12,
  cockX: -0.8,
  cockY: 0.62,
  cockTilt: 0.5,
  /** From the end of the coil to the front of the fist. */
  depth: 1.32,
});

const COIL_R = 0.17;
const WIRE_R = 0.055;
const TURNS = 6;
// How much bigger than the shapes below the glove is worn. At 1 it was 8px across at play zoom and
// went missing against the ram bar.
const BIG = 1.35;

// `bakeColor` recomputes the normals per face, so the curve has to be put back after it.
const paint = (g, name, finish) => softenNormals(setFinish(bakeColor(g, color(name)), finish), 50);

/** The coil, x from 0 to 1, round the x axis. */
export function gloveSpringGeometry() {
  const points = [];
  const steps = TURNS * 14;
  for (let i = 0; i <= steps; i++) {
    const u = i / steps;
    const a = u * TURNS * Math.PI * 2;
    points.push(new THREE.Vector3(u, Math.cos(a) * COIL_R, Math.sin(a) * COIL_R));
  }
  const coil = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), steps, WIRE_R, 6, false);
  return paint(coil, 'bumperChrome', FINISH.METAL);
}

/** The glove, its cuff at x 0 (the end of the coil), knuckles forward. */
export function gloveFistGeometry() {
  const parts = [];
  // The cuff: white, a short drum the coil runs into, with a red band round its mouth.
  const cuff = new THREE.CylinderGeometry(0.27, 0.3, 0.26, 18).rotateZ(-Math.PI / 2).translate(0.13, 0, 0);
  parts.push(paint(cuff, 'taxiSign', FINISH.MATTE));
  const band = new THREE.CylinderGeometry(0.31, 0.31, 0.06, 18).rotateZ(-Math.PI / 2).translate(0.27, 0, 0);
  parts.push(paint(band, 'partRed', FINISH.PAINT));
  // The fist: a squashed ball, wider than it is tall, and a thumb lying across its top on one side.
  const fist = new THREE.SphereGeometry(0.42, 20, 14).scale(0.86, 0.9, 1).translate(0.6, 0.02, 0);
  parts.push(paint(fist, 'partRed', FINISH.PAINT));
  const thumb = new THREE.SphereGeometry(0.17, 14, 10).scale(1.5, 0.8, 0.9).translate(0.56, 0.3, 0.2);
  parts.push(paint(thumb, 'partRed', FINISH.PAINT));
  const g = mergeGeometries(parts, false);
  g.scale(BIG, BIG, BIG);
  parts.forEach((p) => p.dispose());
  return g;
}
