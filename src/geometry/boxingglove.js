import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bakeColor, setFinish, softenNormals, FINISH } from '../util/geo.js';
import { color } from '../palette.js';
import { flexible } from './flex.js';

// The boxing glove (shop part `glove`, game/streetparts.js): a big red glove on a coil spring, bolted to the
// front lip of the hood by a steel plate (Tyler, 2026-12-25: "lets have it come off the hood here"). It was
// on the bumper first, over the license plate. Car-local, +x the nose, before TAXI_SCALE.
//
// Three meshes, because the punch is a pose and not a rebuild: the plate is the hood's, the coil is bent from
// it to the glove (geometry/flex.js), and the glove rides on the end of that.
//
// Sized for the camera, as the bar is: a unit is about 9px through TAXI_SCALE at play zoom, so a fist
// the size of a real one would be four pixels. This one is 1.13 across, over half the car's width,
// and red against the yellow so it reads as a thing bolted on rather than part of the bumper.
// Smooth throughout (Tyler, 2026-12-04: geometry we create is smooth, not faceted).

/** Where the coil starts, on the hood's front lip, and how long it is at rest and at full stretch. */
export const GLOVE = Object.freeze({
  mountX: 1.76,
  y: 1.34,
  // 0.16 at rest hid the coil inside the cuff, so there was no spring to see bounce.
  rest: 0.42,
  // The ram bar's hoop stands 0.34 in front of the mount. The coil goes through it, and this much longer
  // at rest keeps the cuff in front of its lamps.
  pastBar: 0.2,
  reach: 3.05,
  // How far it comes down over a punch: off the hood it would otherwise go in at the windows.
  drop: 0.3,
  /**
   * Cocked for the next punch (game/streetparts.js): where the cuff is off the mount, and how far tipped back.
   * Up over the hood, or up in front of the ram bar's lamps when there is one.
   */
  cocked: Object.freeze({ x: 0.02, y: 0.72, tilt: 0.55 }),
  cockedAtBar: Object.freeze({ x: 0.58, y: 0.5, tilt: 0.75 }),
  /** From the end of the coil to the front of the fist. */
  depth: 1.32,
});

const COIL_R = 0.14;       // with the wire, just inside the 0.4 between the ram bar's rails
const WIRE_R = 0.045;
const TURNS = 6;
// How much bigger than the shapes below the glove is worn. At 1 it was 8px across at play zoom and
// went missing against the ram bar.
const BIG = 1.35;

// `bakeColor` recomputes the normals per face, so the curve has to be put back after it.
const paint = (g, name, finish, crease = 50) => softenNormals(setFinish(bakeColor(g, color(name)), finish), crease);

/** The coil, to be bent from the plate to the cuff (`flexTo`). */
export function gloveSpringGeometry() {
  const points = [];
  const steps = TURNS * 14;
  const sides = 6;
  for (let i = 0; i <= steps; i++) {
    const u = i / steps;
    const a = u * TURNS * Math.PI * 2;
    points.push(new THREE.Vector3(u * GLOVE.rest, Math.cos(a) * COIL_R, Math.sin(a) * COIL_R));
  }
  const coil = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), steps, WIRE_R, sides, false);
  // Which ring of the tube each corner came from, before the paint splits them up.
  const ring = Array.from(coil.index.array, (v) => Math.floor(v / (sides + 1)) / steps);
  return flexible(paint(coil, 'bumperChrome', FINISH.METAL), (i) => ring[i], (u) => u * GLOVE.rest);
}
/** How flat the wire has to go for the turns to fit in `length` of coil. */
export const coilSqueeze = (length) => Math.min(1, length / (TURNS * WIRE_R * 2));

/**
 * The plate it is bolted down by: bent over the hood's lip, a bolt at each corner and a collar for the coil.
 * `skin(q, z, out)` is a point `out` off the hood, `q` along it from the windshield (`hoodSkin`, streettaxi.js).
 * Car-local.
 */
export function glovePlateGeometry(skin) {
  const Q0 = 0.72;
  const Q1 = 1.085;
  const W = 0.32;
  const THICK = 0.035;
  const parts = [];
  // A grid over the hood, its rim turned down into it and its corners cut round.
  const qs = Array.from({ length: 9 }, (_, i) => Q0 + ((Q1 - Q0) * i) / 8);
  const rows = [[Q0, -0.02], ...qs.map((q) => [q, THICK]), [Q1, -0.02]].map(([q, out]) => {
    const near = Math.min(q - Q0, Q1 - q);
    const w = W - 0.06 * (1 - Math.min(1, near / 0.06)) ** 2;
    return [[-w, -0.02], ...[-1, -0.5, 0, 0.5, 1].map((k) => [k * w, out]), [w, -0.02]].map(([z, o]) => skin(q, z, Math.min(o, out)));
  });
  const P = [];
  for (let r = 0; r < rows.length - 1; r++) {
    for (let k = 0; k < rows[r].length - 1; k++) {
      // Along the hood, then across it: that way round it faces off the car.
      const [a, b, c, d] = [rows[r][k], rows[r + 1][k], rows[r + 1][k + 1], rows[r][k + 1]];
      for (const v of [a, c, b, a, d, c]) P.push(v.x, v.y, v.z);
    }
  }
  const plate = new THREE.BufferGeometry();
  plate.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  parts.push(paint(plate, 'partSteel', FINISH.METAL, 40));
  const up = new THREE.Vector3(0, 1, 0);
  for (const q of [Q0 + 0.05, Q1 - 0.045]) {
    for (const z of [-0.262, 0.262]) {
      const at = skin(q, z, THICK);
      const out = skin(q, z, THICK + 0.1).sub(at).normalize();
      const bolt = new THREE.SphereGeometry(0.034, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.8, 1);
      parts.push(paint(bolt.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(up, out)).translate(at.x, at.y, at.z), 'partIron', FINISH.METAL));
    }
  }
  // The collar, a thick ring with a dark floor, pointing where the coil leaves.
  const ringed = (points, name, finish) => paint(new THREE.LatheGeometry(points.map(([r, x]) => new THREE.Vector2(r, x)), 24)
    .rotateZ(-Math.PI / 2 + LEAVE).translate(GLOVE.mountX, GLOVE.y, 0), name, finish);
  parts.push(ringed([[0.225, -0.12], [0.225, 0.075], [0.217, 0.09], [0.205, 0.094], [0.194, 0.085], [0.19, 0.03]], 'partIron', FINISH.METAL));
  parts.push(ringed([[0.195, 0.045], [0.0001, 0.045]], 'taxiTrim', FINISH.MATTE));
  const g = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  return g;
}
/** The way the coil leaves the plate, radians up: a little down, to go between the ram bar's rails. */
export const LEAVE = -0.32;

/** The glove, its cuff at x 0 (the end of the coil), knuckles forward. */
export function gloveFistGeometry() {
  const parts = [];
  // The cuff: white, a short drum the coil runs into, with a red band round its mouth.
  const cuff = new THREE.CylinderGeometry(0.27, 0.3, 0.26, 18).rotateZ(-Math.PI / 2).translate(0.13, 0, 0);
  parts.push(paint(cuff, 'taxiSign', FINISH.MATTE));
  const band = new THREE.CylinderGeometry(0.31, 0.31, 0.06, 18).rotateZ(-Math.PI / 2).translate(0.27, 0, 0);
  parts.push(paint(band, 'partRed', FINISH.PAINT));
  // The fist: a squashed ball, wider than it is tall, and a thumb lying level along its right side,
  // the punch thrown palm down (Tyler, 2026-12-28: "rotate the glove so the thumb is parallel w/ the floor"; it lay on top).
  const fist = new THREE.SphereGeometry(0.42, 20, 14).scale(0.86, 0.9, 1).translate(0.6, 0.02, 0);
  parts.push(paint(fist, 'partRed', FINISH.PAINT));
  const thumb = new THREE.SphereGeometry(0.17, 14, 10).scale(1.5, 0.9, 0.8).translate(0.56, 0.04, 0.34);
  parts.push(paint(thumb, 'partRed', FINISH.PAINT));
  const g = mergeGeometries(parts, false);
  g.scale(BIG, BIG, BIG);
  parts.forEach((p) => p.dispose());
  return g;
}
