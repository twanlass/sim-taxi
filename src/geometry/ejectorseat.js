import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { bakeColor, setFinish, softenNormals, FINISH } from '../util/geo.js';
import { color } from '../palette.js';
import { flexible } from './flex.js';

// The ejector seat (shop part `eject`, game/ejector.js): a red bucket seat on a big coil spring, bolted to
// the trunk and facing backward, and what goes off under it. It has been a hatch in the roof and a seat on
// it (Tyler, 2026-12-25: "put the seat on a trunk mount; maybe have passengers face backward too").
//
// In its own frame, before TAXI_SCALE: +x is the way the seat faces, which is off the back of the car
// (geometry/taxi.js turns the lot round). Sized for the people, who are cartoon big: a rider's hips are
// about as wide as the seat.

/**
 * Where the seat stands along the car and the lid under it, car-local; how high its underside is over that
 * at rest, where a rider's hips go off it, and the top of the headrest, for a hat. As far back as the flat
 * of the lid goes: any further forward and the rockets on its back are through the rear window.
 */
export const SEAT = Object.freeze({ x: -1.46, y: 1.535, rest: 0.3, hipX: 0.02, hipY: 0.42, top: 1.08 });

// `bakeColor` recomputes the normals per face, so the curve has to be put back after it.
const paint = (g, name, finish) => softenNormals(setFinish(bakeColor(g, color(name)), finish), 40);
const join = (parts) => {
  const flat = parts.map((p) => (p.index ? p.toNonIndexed() : p));
  const g = mergeGeometries(flat, false);
  parts.forEach((p) => p.dispose());
  return g;
};
const box = (w, h, d, r) => new RoundedBoxGeometry(w, h, d, 3, r);

/** The plate on the trunk lid, sunk in enough to meet it where it curves, its bolts, and the cup the spring stands in. */
export function seatBaseGeometry() {
  const parts = [paint(box(0.5, 0.13, 0.84, 0.028).translate(0, -0.005, 0), 'partSteel', FINISH.METAL)];
  const cup = [[0.29, 0.05], [0.29, 0.1], [0.28, 0.115], [0.265, 0.115], [0.255, 0.1], [0.25, 0.07], [0.0001, 0.07]];
  parts.push(paint(new THREE.LatheGeometry(cup.map(([x, y]) => new THREE.Vector2(x, y)), 24), 'partIron', FINISH.METAL));
  for (const x of [-0.18, 0.18]) {
    for (const z of [-0.35, 0.35]) {
      parts.push(paint(new THREE.SphereGeometry(0.04, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2).translate(x, 0.058, z), 'partIron', FINISH.METAL));
    }
  }
  return join(parts);
}

const BELT = { x: 0.06, wide: 0.13, thick: 0.03 };
/** The belt at side `s`: a strap `BELT.wide` along the seat, bent over the arm, and what is on the end of it. */
function lapBelt(s) {
  const run = new THREE.CatmullRomCurve3([[0.26, 0.21], [0.33, 0.265], [0.4, 0.272], [0.455, 0.2], [0.475, 0.06], [0.49, -0.06], [0.475, -0.16]]
    .map(([z, y]) => new THREE.Vector3(z, y, 0))).getPoints(18);
  const edge = (side) => run.map((p, i) => {
    const way = run[Math.min(i + 1, run.length - 1)].clone().sub(run[Math.max(i - 1, 0)]).normalize();
    return new THREE.Vector2(p.x - way.y * side, p.y + way.x * side);
  });
  const strap = new THREE.ExtrudeGeometry(new THREE.Shape([...edge(BELT.thick / 2), ...edge(-BELT.thick / 2).reverse()]), { depth: BELT.wide, bevelEnabled: false });
  // Drawn facing +z with the seat's own +z to the right: turned to run along the seat, and round to its other side.
  const place = (g) => g.translate(0, 0, -BELT.wide / 2).rotateY(-Math.PI / 2).rotateY(s > 0 ? 0 : Math.PI).translate(BELT.x, 0, 0);
  const parts = [paint(place(strap), 'partSteel', FINISH.MATTE)];
  const end = (w, h, d, y, out, name, finish) => paint(box(w, h, d, Math.min(w, h, d) * 0.3).translate(BELT.x, y, s * out), name, finish);
  if (s > 0) parts.push(end(0.19, 0.16, 0.07, -0.21, 0.47, 'bumperChrome', FINISH.METAL), end(0.11, 0.06, 0.03, -0.2, 0.51, 'partRed', FINISH.PAINT));
  else parts.push(end(0.18, 0.07, 0.05, -0.17, 0.47, 'bumperChrome', FINISH.METAL), end(0.1, 0.11, 0.03, -0.24, 0.47, 'bumperChrome', FINISH.METAL));
  return parts;
}

/** The seat, about the middle of its underside. */
export function seatGeometry() {
  const parts = [];
  const back = (g) => g.rotateZ(0.16).translate(-0.32, 0.14, 0);
  // A black tub with red pads in it.
  parts.push(paint(box(0.78, 0.12, 0.82, 0.05).translate(0.02, 0.06, 0), 'partIron', FINISH.PAINT));
  parts.push(paint(box(0.66, 0.16, 0.64, 0.07).translate(0.07, 0.17, 0), 'partRed', FINISH.PAINT));
  for (const s of [-1, 1]) parts.push(paint(box(0.6, 0.14, 0.09, 0.04).translate(0.0, 0.18, s * 0.375), 'partIron', FINISH.PAINT));
  parts.push(paint(back(box(0.14, 0.88, 0.82, 0.06).translate(-0.04, 0.42, 0)), 'partIron', FINISH.PAINT));
  parts.push(paint(back(box(0.14, 0.7, 0.64, 0.06).translate(0.05, 0.44, 0)), 'partRed', FINISH.PAINT));
  parts.push(paint(back(box(0.17, 0.24, 0.46, 0.07).translate(0.0, 0.95, 0)), 'partRed', FINISH.PAINT));
  // A lap belt off each side, undone: over the arm and hanging, with its buckle at the end (Tyler, 2026-12-28, who had the
  // two striped loops over the headrest taken off for it).
  for (const s of [-1, 1]) parts.push(...lapBelt(s));
  // A rocket up each side of the back, which is where the bang comes from.
  for (const s of [-1, 1]) {
    const tube = [[0.0001, 0.62], [0.05, 0.6], [0.085, 0.53], [0.085, 0.06], [0.06, 0.02], [0.095, -0.07], [0.075, -0.07], [0.0001, 0]];
    parts.push(paint(back(new THREE.LatheGeometry(tube.reverse().map(([x, y]) => new THREE.Vector2(x, y)), 16).translate(-0.17, 0.12, s * 0.25)), 'bumperChrome', FINISH.METAL));
  }
  return join(parts);
}

const COIL_R = 0.2;
const WIRE_R = 0.045;
const TURNS = 5;
export const SEAT_COIL = Object.freeze({ length: 1, from: 0.07 });
/** The spring, laid along +x and a unit long, to be bent from the cup to the seat (`flexTo`). */
export function seatSpringGeometry() {
  const points = [];
  const steps = TURNS * 16;
  const sides = 6;
  for (let i = 0; i <= steps; i++) {
    const u = i / steps;
    const a = u * TURNS * Math.PI * 2;
    points.push(new THREE.Vector3(u * SEAT_COIL.length, Math.cos(a) * COIL_R, Math.sin(a) * COIL_R));
  }
  const coil = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), steps, WIRE_R, sides, false);
  const ring = Array.from(coil.index.array, (v) => Math.floor(v / (sides + 1)) / steps);
  return flexible(paint(coil, 'bumperChrome', FINISH.METAL), (i) => ring[i], (u) => u * SEAT_COIL.length);
}
/** How flat the wire has to go for the turns to fit in `length` of coil. */
export const seatSqueeze = (length) => Math.min(1, length / (TURNS * WIRE_R * 2));

/** A tongue of fire pointing down from the origin, `r` across the top and `len` long. */
export function tongueGeometry(r, len) {
  const side = [[0.0001, 0.12], [0.6, 0.06], [1, -0.12], [0.86, -0.36], [0.5, -0.68], [0.0001, -1]]
    .map(([x, y]) => new THREE.Vector2(x * r, y * len));
  return new THREE.LatheGeometry(side.reverse(), 14);
}

/**
 * The bang under the seat: a ring of tongues thrown out over the trunk, long and short by turns, about a
 * ball of fire. `fat` 1 is the outside of it, less is the hotter one inside.
 */
export function blastGeometry(fat) {
  const parts = [new THREE.SphereGeometry(0.62 * fat, 16, 10).scale(1, 0.8, 1).translate(0, 0.2, 0)];
  for (let k = 0; k < 11; k++) {
    const long = [1.5, 0.95, 1.25][k % 3];
    const tongue = tongueGeometry(0.34 * fat, long * (0.35 + 0.65 * fat));
    // Pointing down as built: out along +x and up a bit, then round the ring.
    tongue.rotateZ(Math.PI / 2 + [0.25, 0.7, 0.4][k % 3]).rotateY((k / 11) * Math.PI * 2).translate(0, 0.15, 0);
    parts.push(tongue);
  }
  return join(parts);
}

// --- The air behind them ---------------------------------------------------------------------------

export const TRAIL = Object.freeze({ strands: 3, rings: 30, sides: 5 });
/** Three thin tubes with no shape yet: game/ejector.js lays them along the flight every frame. */
export function trailGeometry() {
  const { strands, rings, sides } = TRAIL;
  const g = new THREE.BufferGeometry();
  const position = new THREE.BufferAttribute(new Float32Array(strands * rings * sides * 3), 3);
  position.setUsage(THREE.DynamicDrawUsage);
  g.setAttribute('position', position);
  const index = [];
  for (let s = 0; s < strands; s++) {
    for (let i = 0; i < rings - 1; i++) {
      for (let k = 0; k < sides; k++) {
        const at = (r, n) => (s * rings + r) * sides + (n % sides);
        index.push(at(i, k), at(i, k + 1), at(i + 1, k), at(i, k + 1), at(i + 1, k + 1), at(i + 1, k));
      }
    }
  }
  g.setIndex(index);
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e4);
  return g;
}
