// A row of brownstones for a block placed by hand (`homes: 'brownstones'` in `BLOCK_SWAPS`, city/blockswaps.js).
//
// A background building, not a landmark (Tyler, 2027-01-01: "they are a little too detailed though. have a look at
// the other generic buildings in town for detail level"). So the windows, frames, door and roof are the generator's
// own (`facadeQuads`, `windowFrames`, `lippedCap`) at its own sizes, and what is the row's is the stoop, the deep
// cornice and a brown and a height a house. The first draft had arches, railings, a bay and a mansard, at 3,100
// triangles; this is about 300 a house.
//
// Fronts face +Z and the flank at the end of the row +X, the two sides the camera sees; the other two are blind.
// No draw anywhere, so nothing else in the city moves.
import * as THREE from 'three';
import { bakeColor } from '../util/geo.js';
import { PALETTE, color } from '../palette.js';
import { KERB_H } from './ground.js';
import { INSET, facadeQuads, lippedCap, roofDeck, roofMat, wallCeiling } from './buildings.js';
import { WALLS_CLASSIC, windowFrames } from './facade.js';
import { MAT, stampMat } from './procmat.js';

const WIN_W = 1.05;
const WIN_H = 1.4;
const SILL = 0.55;
const FLOOR_H = 2.6;
const FLOORS = 2;
const STOOP_H = 1.05;
const STOOP_RUN = 1.3;           // how far the steps come out; the last one stops on the building line
const STOOP_W = 1.45;
const STEPS = 4;
const CORNICE = 0.36;
// Off the wall, as the generator's openings are (`EPS` in buildings.js).
const EPS = 0.03;

// The least walk, kerb to building line: what every other building keeps (`SIDEWALK_EXTRA` + `INSET`), less a hair.
const WALK = 1.95;
const MOST = 3;
const NARROWEST = 2.95;          // a door and a window side by side

// +X and +Z, as `SIDE_OUT` and `SIDE_TAN` number them in buildings.js.
const OUT = [[1, 0], [0, 1]];
const TAN = [[0, -1], [1, 0]];

// How far each house in a row stands over the plain one, so the roofline steps. Counted from the +X end.
const LIFT = [0.5, 0, 0.3];

function box(w, h, d, x, y, z, col) {
  const geo = new THREE.BoxGeometry(w, h, d).toNonIndexed();
  geo.translate(x, y + h / 2, z);
  return bakeColor(geo, col);
}

/** How far (x, z) is inside a closed outline; negative outside it. */
function depthIn(outline, x, z) {
  let near = Infinity;
  let inside = false;
  outline.forEach((a, k) => {
    const b = outline[(k + 1) % outline.length];
    const ex = b.x - a.x;
    const ez = b.z - a.z;
    const t = THREE.MathUtils.clamp(((x - a.x) * ex + (z - a.z) * ez) / (ex * ex + ez * ez || 1), 0, 1);
    near = Math.min(near, Math.hypot(a.x + ex * t - x, a.z + ez * t - z));
    if ((a.z > z) !== (b.z > z) && x < a.x + ((z - a.z) / ez) * ex) inside = !inside;
  });
  return inside ? near : -near;
}

/** The least walk left round a plot, sampled along its edges: a curved kerb comes nearest anywhere on one. */
export function walkRound(outline, { x0, x1, z0, z1 }) {
  let least = Infinity;
  for (let k = 0; k <= 20; k++) {
    const x = x0 + ((x1 - x0) * k) / 20;
    const z = z0 + ((z1 - z0) * k) / 20;
    for (const [px, pz] of [[x0, z], [x1, z], [x, z0], [x, z1]]) least = Math.min(least, depthIn(outline, px, pz));
  }
  return least;
}

/** The block's drawn kerb: its rectangle, or the curve where a street bends round it. */
export function kerbOf(block, bends) {
  const bend = bends?.find((b) => b.lower.includes(block));
  if (bend) return bend.lowerOutline(bend.lower.indexOf(block));
  const { x0, x1, z0, z1 } = block.bounds;
  return [{ x: x0, z: z0 }, { x: x1, z: z0 }, { x: x1, z: z1 }, { x: x0, z: z1 }];
}

/**
 * The plot the row takes: as many houses as fit behind the walk, packed to the block's +X side. They are
 * narrowed before one is dropped. Measured off the drawn kerb and not `bounds`, because E5's corner is cut
 * by the Y's curve and the first row stood 1.4 out over it.
 */
export function planRow(block, bends) {
  const L = block.lotBounds ?? block.bounds;
  const full = { x0: L.x0 + INSET, x1: L.x1 - INSET, z0: L.z0 + INSET, z1: L.z1 - INSET };
  const outline = kerbOf(block, bends);
  for (let count = MOST; count > 0; count--) {
    for (let w = (full.x1 - full.x0) / MOST; w >= NARROWEST; w -= 0.02) {
      const plot = { ...full, x0: full.x1 - count * w };
      if (walkRound(outline, plot) >= WALK) return { ...plot, count };
    }
  }
  throw new Error('brownstones: the block has no room for one');
}

/**
 * The row, as parts for the city's merged mesh, with `{ x, z, r }` to stamp them. `sink` hears about every pane.
 * `tower` is the end house as `buildTower` records one, for the roof the pigeon keeper goes on.
 */
export function brownstoneRow(block, bends, sink = null) {
  const plot = planRow(block, bends);
  const parts = [];
  const w = (plot.x1 - plot.x0) / plot.count;
  const front = plot.z1 - STOOP_RUN;
  const d = front - plot.z0;
  const cz = (plot.z0 + front) / 2;
  const sky = color('windowSky');
  let tower = null;

  for (let n = 0; n < plot.count; n++) {
    const cx = plot.x1 - w * (n + 0.5);
    const body = new THREE.Color(PALETTE.brownstone[n]);
    const dark = body.clone().multiplyScalar(0.78);
    const h = STOOP_H + FLOORS * FLOOR_H + 0.35 + LIFT[n];
    const top = KERB_H + h;
    const parlour = KERB_H + STOOP_H;
    const g = wallCeiling(body) * 0.3;
    const windows = (side, us, floor) => {
      const y = parlour + floor * FLOOR_H + SILL + WIN_H / 2;
      const rects = us.map((u) => ({ u, y, w: WIN_W, h: WIN_H, g: [g, g, g, g] }));
      sink?.({ rects, side, cx, cz, hw: w / 2, hd: d / 2, kind: 'punched' });
      const glass = facadeQuads(rects, side, cx, cz, w / 2, d / 2, color('window'), EPS, sky);
      if (glass.userData.glass) glass.userData.glass = 'punched';
      parts.push(glass);
      if (!WALLS_CLASSIC) parts.push(windowFrames(rects, side, cx, cz, w / 2, d / 2, body, OUT[side], TAN[side]));
    };

    parts.push(stampMat(box(w, h, d, cx, KERB_H, cz, body), { side: MAT.STUCCO, x: cx, z: cz }));

    // The door up its steps with a window beside it, and two windows a floor over them.
    const u = w * 0.235;
    windows(1, [-u], 0);
    for (let f = 1; f < FLOORS; f++) windows(1, [-u, u], f);
    const door = { u, y: parlour + 1.02, w: 1.05, h: 2.04 };
    sink?.({ rects: [door], side: 1, cx, cz, hw: w / 2, hd: d / 2, kind: 'door' });
    parts.push(
      facadeQuads([{ u, y: parlour + 1.1, w: 1.35, h: 2.2 }], 1, cx, cz, w / 2, d / 2, color('awning'), EPS * 2),
      facadeQuads([door], 1, cx, cz, w / 2, d / 2, color('door'), EPS * 3),
    );
    const tread = STOOP_RUN / STEPS;
    for (let k = 0; k < STEPS; k++) {
      parts.push(box(STOOP_W, STOOP_H * (1 - k / STEPS), tread, cx + u, KERB_H, front + (k + 0.5) * tread, dark));
    }

    // The cornice, and over it the roof's own lip standing out as far.
    parts.push(box(w - 0.02, 0.42, CORNICE - 0.02, cx, top - 0.4, front + (CORNICE - 0.02) / 2, dark));
    const deck = lippedCap(parts, w, 0.32, d + CORNICE, cx, top, cz + CORNICE / 2, dark, roofDeck(body), { deck: roofMat(cx, cz) });

    if (n === 0) {
      for (let f = 0; f < FLOORS; f++) windows(0, [-d * 0.24, d * 0.24], f);
      const roof = { cx, cz: cz + CORNICE / 2, cw: w, cd: d + CORNICE, deck, keep: [] };
      tower = { x0: cx - w / 2, x1: cx + w / 2, z0: plot.z0, z1: front + CORNICE, top: deck, deck: roof };
    }
    // The way out onto the roof, on the house next door: the end one's roof is the keeper's.
    if (n === 1) parts.push(box(1.5, 0.9, 1.5, cx, deck, cz - 1.4, color('rooftop')));
  }
  const x = (plot.x0 + plot.x1) / 2;
  const z = (plot.z0 + plot.z1) / 2;
  // Stamped with the row's own middle, so what stands on the roof rises with it.
  return { parts, x, z, r: Math.max(plot.x1 - plot.x0, plot.z1 - plot.z0) / 2, tower: { ...tower, cx: x, cz: z } };
}
