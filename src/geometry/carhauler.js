import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { bakeColor, setFinish, softenNormals, propMaterial, FINISH, srcTag } from '../util/geo.js';
import { color } from '../palette.js';
import { WHEEL_R, wheelGeometry } from './wheels.js';

// The parked car hauler: a semi whose empty trailer has its top deck let down at the back, so it is a
// ramp from the road to over the cab. game/carhauler.js parks it, and `setCarRamps` in
// game/freedrive.js launches the taxi off it.
//
// **+X is the way the truck faces and the way the taxi climbs, +Y up, +Z its right (the kerb).** The
// origin is on the road at the ramp's toe, on the truck's centreline: every number the launch needs is
// a distance from there.
//
// Real ones stand 4 m tall and 20 m long. This is `HAULER_LEN` = 9.1 against a 3.4-unit car, because
// an ordinary street is 13.5 units between its two junctions and the truck, its cones and a clear
// corner at the far end all have to fit in it.

export const HAULER_W = 1.9;
/** Along the road from the toe to where the wheels leave the deck, and how high that is. */
export const RAMP_LEN = 8.4;
export const LIP_Y = 3.3;
export const RAMP_TH = Math.atan2(LIP_Y, RAMP_LEN);
/** From the toe to the front bumper. */
export const HAULER_LEN = 9.1;

const DECK_T = 0.14;
const deckY = (x) => x * Math.tan(RAMP_TH);
const HALF = HAULER_W / 2;

const paint = (geometry, name, finish = FINISH.PAINT) => setFinish(bakeColor(geometry, color(name)), finish);

function box(w, h, d, x, y, z, name, finish) {
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate(x, y, z);
  return paint(g, name, finish);
}

/** A box with its edges rounded over and the normals to show it. */
function round(w, h, d, x, y, z, name, finish, r = 0.12) {
  const g = new RoundedBoxGeometry(w, h, d, 3, r);
  g.deleteAttribute('uv');
  g.translate(x, y, z);
  return softenNormals(paint(g, name, finish));
}

/** A box lying on the slope: `x0` to `x1` along the road, its underside `lift` off the deck's plane. */
function onDeck(x0, x1, h, d, lift, z, name, finish) {
  const along = (x1 - x0) / Math.cos(RAMP_TH);
  const g = new THREE.BoxGeometry(along, h, d);
  g.translate(along / 2, h / 2 + lift, z);
  g.rotateZ(RAMP_TH);
  g.translate(x0, deckY(x0), 0);
  return paint(g, name, finish);
}

/** A square bar between two points in the truck's side view. */
function bar(x0, y0, x1, y1, z, t, name) {
  const len = Math.hypot(x1 - x0, y1 - y0);
  const g = new THREE.BoxGeometry(len, t, t);
  g.rotateZ(Math.atan2(y1 - y0, x1 - x0));
  g.translate((x0 + x1) / 2, (y0 + y1) / 2, z);
  return paint(g, name);
}

function wheel(x, z, r) {
  const g = wheelGeometry();
  g.scale(r / WHEEL_R, r / WHEEL_R, 1);
  g.translate(x, r, z);
  return g;
}

export function carHaulerGeometry() {
  const parts = [];

  // --- The ramp. A dark deck with two pale wheel tracks standing on it, which is what says "drive up
  // here" at play zoom, and a rail down each side.
  parts.push(onDeck(0.12, RAMP_LEN, DECK_T, HAULER_W - 0.02, -DECK_T, 0, 'haulerDeck', FINISH.MATTE));
  const HAZ = 0.55;                       // how much of each end is striped
  for (const side of [-1, 1]) {
    parts.push(onDeck(0.12 + HAZ, RAMP_LEN - HAZ, 0.035, 0.56, 0, side * 0.52, 'haulerTrack', FINISH.MATTE));
    parts.push(onDeck(1.1, RAMP_LEN - 0.02, 0.2, 0.1, 0, side * (HALF - 0.05), 'haulerFrame'));
  }
  // Rungs across the gap between the tracks.
  for (let x = 1.2; x < RAMP_LEN - 1; x += 0.8) {
    parts.push(onDeck(x, x + 0.14, 0.03, 0.46, 0, 0, 'haulerFrame'));
  }
  // The toe and the lip, striped across the road.
  const STRIPES = 6;
  const w = (HAULER_W - 0.24) / STRIPES;
  for (const x0 of [0.12, RAMP_LEN - HAZ]) {
    for (let n = 0; n < STRIPES; n++) {
      parts.push(onDeck(x0, x0 + HAZ, 0.045, w, 0, -HALF + 0.12 + w * (n + 0.5),
        n % 2 ? 'hazardDark' : 'hazardYellow', FINISH.MATTE));
    }
  }

  // --- The trailer under it: the lower deck, posts up to the ramp and a brace across each bay.
  const FRAME_Y = 0.92;
  parts.push(box(4.1, 0.2, HAULER_W - 0.3, 5.2, FRAME_Y, 0, 'haulerDeck', FINISH.MATTE));
  for (const side of [-1, 1]) {
    const z = side * (HALF - 0.09);
    parts.push(box(4.3, 0.24, 0.12, 5.25, FRAME_Y, z, 'haulerFrame'));
    for (const x of [4.0, 5.5, 7.0]) {
      parts.push(bar(x, FRAME_Y, x, deckY(x) - 0.06, z, 0.13, 'haulerFrame'));
    }
    parts.push(bar(4.0, FRAME_Y + 0.05, 5.5, deckY(5.5) - 0.12, z, 0.09, 'haulerFrame'));
    parts.push(bar(5.5, FRAME_Y + 0.05, 7.0, deckY(7.0) - 0.12, z, 0.09, 'haulerFrame'));
    for (const x of [3.35, 4.35]) parts.push(wheel(x, side * (HALF - 0.24), 0.46));
    // Tail lamps, on the back of the frame.
    parts.push(box(0.06, 0.16, 0.26, 3.08, FRAME_Y, side * 0.6, 'haulerLamp'));
  }

  // --- The tractor, a cab-over so it is short, tucked under the lip.
  const CAB_X0 = 7.2;
  const CAB_X1 = HAULER_LEN - 0.06;
  const cabTop = 2.66;
  parts.push(box(3.1, 0.3, 1.1, 7.45, 0.62, 0, 'haulerDeck', FINISH.MATTE));
  parts.push(round(CAB_X1 - CAB_X0, cabTop - 0.62, HAULER_W - 0.08, (CAB_X0 + CAB_X1) / 2, (cabTop + 0.62) / 2, 0, 'haulerCab', FINISH.PAINT, 0.16));
  // Windscreen and side windows, proud of the cab.
  parts.push(round(0.1, 0.78, HAULER_W - 0.42, CAB_X1 - 0.01, 1.98, 0, 'carGlass', FINISH.GLASS, 0.04));
  parts.push(round(0.82, 0.7, HAULER_W - 0.02, CAB_X1 - 0.72, 2.0, 0, 'carGlass', FINISH.GLASS, 0.04));
  // A cream band round the cab, the bumper, the grille and the headlamps.
  parts.push(box(CAB_X1 - CAB_X0 - 0.36, 0.14, HAULER_W - 0.02, (CAB_X0 + CAB_X1) / 2, 1.38, 0, 'haulerTrim'));
  parts.push(round(0.22, 0.28, HAULER_W - 0.02, CAB_X1, 0.6, 0, 'garbageMetal', FINISH.METAL, 0.06));
  parts.push(box(0.08, 0.42, 0.9, CAB_X1 + 0.02, 1.06, 0, 'haulerDeck', FINISH.MATTE));
  for (const side of [-1, 1]) {
    parts.push(box(0.09, 0.2, 0.24, CAB_X1 + 0.02, 1.02, side * 0.66, 'haulerTrim'));
    parts.push(wheel(8.3, side * (HALF - 0.2), 0.52));
    parts.push(wheel(6.35, side * (HALF - 0.24), 0.52));
  }

  const flat = parts.map((p) => {
    const g = p.index ? p.toNonIndexed() : p;
    g.deleteAttribute('uv');
    return g;
  });
  const merged = mergeGeometries(flat, false);
  flat.forEach((p) => p.dispose());
  return srcTag(merged, 'src/geometry/carhauler.js · carHaulerGeometry');
}

export function createCarHaulerMesh(geometry = carHaulerGeometry()) {
  const mesh = new THREE.Mesh(geometry, propMaterial({ gloss: { geometry, floor: 0.4 }, smooth: true }));
  mesh.name = 'car-hauler';
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}
