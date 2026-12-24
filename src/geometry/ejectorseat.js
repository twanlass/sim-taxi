import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { bakeColor, setFinish, softenNormals, FINISH } from '../util/geo.js';
import { color } from '../palette.js';

// The ejector seat (shop part `eject`, game/ejector.js): a red hatch in the back of the taxi's roof
// with a white arrow on it, that flips open as a rider goes out through it, and the little flame under
// them on the way. Car-local, before TAXI_SCALE, about the middle of the hatch on the roof.

/** The hatch: where its middle is along the roof, and how far it is hinged behind that. */
export const HATCH = Object.freeze({ x: -0.42, w: 0.74, d: 0.78, hinge: -0.37 });

// `bakeColor` recomputes the normals per face, so the curve has to be put back after it.
const paint = (g, name, finish) => softenNormals(setFinish(bakeColor(g, color(name)), finish), 50);
const join = (parts) => { const g = mergeGeometries(parts, false); parts.forEach((p) => p.dispose()); return g; };

/** The frame and the dark hole in it, which is what an open hatch shows. */
export function hatchFrameGeometry() {
  return join([
    paint(new RoundedBoxGeometry(HATCH.w + 0.12, 0.07, HATCH.d + 0.12, 2, 0.03).translate(0, 0.03, 0), 'bumperChrome', FINISH.METAL),
    paint(new RoundedBoxGeometry(HATCH.w - 0.04, 0.02, HATCH.d - 0.04, 2, 0.008).translate(0, 0.07, 0), 'taxiTrim', FINISH.MATTE),
  ]);
}

/** The lid, about its hinge, reaching forward. */
export function hatchLidGeometry() {
  const lid = new RoundedBoxGeometry(HATCH.w, 0.09, HATCH.d, 3, 0.035).translate(HATCH.w / 2, 0, 0);
  // An arrow, up the car: the one mark that reads from above at this size.
  const arrow = new THREE.Shape([[0.3, 0], [0.04, 0.27], [0.04, 0.11], [-0.26, 0.11], [-0.26, -0.11], [0.04, -0.11], [0.04, -0.27]]
    .map(([x, y]) => new THREE.Vector2(x, y)));
  const mark = new THREE.ExtrudeGeometry(arrow, { depth: 0.02, bevelEnabled: false }).rotateX(-Math.PI / 2).translate(HATCH.w / 2, 0.04, 0);
  return join([paint(lid, 'partRed', FINISH.PAINT), paint(mark, 'taxiSign', FINISH.MATTE)]);
}

/** A tongue of fire pointing down from the origin, `r` across the top and `len` long. */
export function tongueGeometry(r, len) {
  const side = [[0.0001, 0.12], [0.6, 0.06], [1, -0.12], [0.86, -0.36], [0.5, -0.68], [0.0001, -1]]
    .map(([x, y]) => new THREE.Vector2(x * r, y * len));
  return new THREE.LatheGeometry(side.reverse(), 14);
}
