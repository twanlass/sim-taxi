import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { bakeColor, setFinish, softenNormals, propMaterial, FINISH, srcTag } from '../util/geo.js';
import { color } from '../palette.js';
import { WHEEL_R, wheelGeometry } from './wheels.js';

// The parked car hauler: an auto transport trailer with nothing on it. Two level decks on plain posts,
// one above the other, and the tail of the top one folded down to the road (Tyler, 2026-12-28: "It
// holds cars top and bottom and the tail can fold down so cars can drive up"). The first cut tilted one
// long deck over a braced truss and read as a ladder on a lorry. game/carhauler.js parks it, and the
// taxi leaves it at the top of the tail, over the level deck and the cab.
//
// **+X is the way the truck faces and the way the taxi climbs, +Y up, +Z its right (the kerb).** The
// origin is on the road at the tail's toe, on the truck's centreline: every number the launch needs is
// a distance from there.
//
// Real ones stand 4 m tall and 20 m long. This is `HAULER_LEN` = 9.1 against a 3.4-unit car, because
// an ordinary street is 13.5 units between its two junctions and the truck, its cones and a clear
// corner at the far end all have to fit in it. A car fits on each deck, and no more.

export const HAULER_W = 1.9;
/** Along the road from the toe to the tail's hinge, where the wheels leave, and how high that is. */
export const RAMP_LEN = 5;
export const LIP_Y = 2.7;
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

function wheel(x, z, r) {
  const g = wheelGeometry();
  g.scale(r / WHEEL_R, r / WHEEL_R, 1);
  g.translate(x, r, z);
  return g;
}

export function carHaulerGeometry() {
  const parts = [];

  const TOE = 0.12;
  const TOP_X1 = 8.75;                    // the top deck runs on over the cab
  const LOW_X0 = 2.75;                    // the bottom one reaches back under the tail
  const LOW_X1 = 7.1;
  const LOW_Y = 0.98;
  const RAIL_H = 0.26;
  const railZ = HALF - 0.06;

  // --- The two decks and the tail: dark plate, and two pale wheel tracks standing on each, which is
  // what says "drive up here" at play zoom.
  parts.push(onDeck(TOE, RAMP_LEN, DECK_T, HAULER_W - 0.02, -DECK_T, 0, 'haulerDeck', FINISH.MATTE));
  parts.push(box(TOP_X1 - RAMP_LEN, DECK_T, HAULER_W - 0.02, (RAMP_LEN + TOP_X1) / 2, LIP_Y - DECK_T / 2, 0, 'haulerDeck', FINISH.MATTE));
  parts.push(box(LOW_X1 - LOW_X0, DECK_T, HAULER_W - 0.2, (LOW_X0 + LOW_X1) / 2, LOW_Y - DECK_T / 2, 0, 'haulerDeck', FINISH.MATTE));
  for (const side of [-1, 1]) {
    const z = side * 0.5;
    parts.push(onDeck(TOE + 0.5, RAMP_LEN - 0.03, 0.035, 0.54, 0, z, 'haulerTrack', FINISH.MATTE));
    parts.push(box(TOP_X1 - RAMP_LEN - 0.16, 0.035, 0.54, (RAMP_LEN + TOP_X1) / 2 + 0.05, LIP_Y + 0.0175, z, 'haulerTrack', FINISH.MATTE));
    parts.push(box(LOW_X1 - LOW_X0 - 0.2, 0.035, 0.54, (LOW_X0 + LOW_X1) / 2, LOW_Y + 0.0175, z, 'haulerTrack', FINISH.MATTE));

    // --- The frame: a beam down each side of each deck and two posts between them. No bracing.
    parts.push(onDeck(0.9, RAMP_LEN, RAIL_H, 0.12, -0.12, side * railZ, 'haulerFrame'));
    parts.push(box(TOP_X1 - RAMP_LEN + 0.06, RAIL_H, 0.12, (RAMP_LEN + TOP_X1) / 2, LIP_Y + 0.01, side * railZ, 'haulerFrame'));
    parts.push(box(LOW_X1 - LOW_X0 + 0.04, RAIL_H, 0.12, (LOW_X0 + LOW_X1) / 2, LOW_Y - 0.03, side * railZ, 'haulerFrame'));
    for (const x of [RAMP_LEN + 0.02, LOW_X1 - 0.1]) {
      parts.push(box(0.18, LIP_Y - LOW_Y - 0.1, 0.1, x, (LIP_Y + LOW_Y) / 2, side * railZ, 'haulerFrame'));
    }
    for (const x of [3.55, 4.5]) parts.push(wheel(x, side * (HALF - 0.24), 0.42));
    parts.push(box(0.06, 0.16, 0.26, LOW_X0 - 0.03, LOW_Y - 0.06, side * 0.6, 'haulerLamp'));
  }
  // The toe, striped across the road.
  const STRIPES = 6;
  const w = (HAULER_W - 0.24) / STRIPES;
  for (let n = 0; n < STRIPES; n++) {
    parts.push(onDeck(TOE, TOE + 0.5, 0.045, w, 0, -HALF + 0.12 + w * (n + 0.5),
      n % 2 ? 'hazardDark' : 'hazardYellow', FINISH.MATTE));
  }

  // --- The tractor, a cab-over so it is short, under the front of the top deck.
  const CAB_X0 = 7.3;
  const CAB_X1 = HAULER_LEN - 0.06;
  const cabTop = 2.42;
  const cabMid = (CAB_X0 + CAB_X1) / 2;
  parts.push(box(2.6, 0.28, 1.1, 7.2, 0.6, 0, 'haulerDeck', FINISH.MATTE));
  parts.push(round(CAB_X1 - CAB_X0, cabTop - 0.56, HAULER_W - 0.08, cabMid, (cabTop + 0.56) / 2, 0, 'haulerCab', FINISH.PAINT, 0.16));
  // Windscreen and side windows, proud of the cab.
  parts.push(round(0.1, 0.72, HAULER_W - 0.42, CAB_X1 - 0.01, 1.8, 0, 'carGlass', FINISH.GLASS, 0.04));
  parts.push(round(0.8, 0.62, HAULER_W - 0.02, CAB_X1 - 0.7, 1.82, 0, 'carGlass', FINISH.GLASS, 0.04));
  // The bumper, the grille and the headlamps.
  parts.push(round(0.22, 0.28, HAULER_W - 0.02, CAB_X1, 0.56, 0, 'garbageMetal', FINISH.METAL, 0.06));
  parts.push(box(0.08, 0.36, 0.9, CAB_X1 + 0.02, 1.02, 0, 'haulerDeck', FINISH.MATTE));
  for (const side of [-1, 1]) {
    parts.push(box(0.09, 0.2, 0.24, CAB_X1 + 0.02, 1.0, side * 0.66, 'haulerTrim'));
    parts.push(wheel(8.3, side * (HALF - 0.2), 0.5));
    parts.push(wheel(6.35, side * (HALF - 0.24), 0.5));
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
