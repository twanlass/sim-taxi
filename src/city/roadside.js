import * as THREE from 'three';
import { bakeColor } from '../util/geo.js';
import { KERB_H } from './ground.js';
import { DIR, GRID_I, GRID_J, isSegmentClosed } from './grid.js';
import { makeRng } from '../util/rng.js';

// The roadside block: the fourth block `createLayout` takes out of the tower generator's hands,
// for a business with an inflatable tube man flailing on its corner (game/tubeman.js). Tyler
// wanted him on a business of his own rather than on the burger joint's corner (2026-10-17), and
// then wanted to compare two: a car wash (city/carwash.js) and a gas station with a convenience
// store (city/gasstation.js). Having seen both, he picked neither: each city rolls one (2026-10-17). This file holds what the two share — which block, where
// the tube man stands, the levels, and the little geometry helpers — and the switch between them.
//
// Built on the burger joint's terms: a whole block, `null` a real answer, drawn after every other
// draw so adding it moves nothing above. Its towers are still built and thrown away (`ghost` in
// city/buildings.js) so no other building moves either.
//
// **Which way it faces is settled by the camera**, as the joint's is. Only +X and +Z faces are ever
// seen, so whatever is tall stands toward the block's −X−Z side and the tube man takes the +X+Z
// corner, out in front of everything.

/**
 * `'random'` (the default: the city seed picks, see `roadsideKind`), `'carwash'` or `'gas'` to pin
 * one, or `'classic'` for none — `?roadside=` in the browser, `ROADSIDE=` for the headless tools.
 */
export const ROADSIDE_MODE = (() => {
  const raw = typeof location !== 'undefined'
    ? new URLSearchParams(location.search).get('roadside')
    : globalThis.process?.env?.ROADSIDE;
  return raw === 'gas' || raw === 'carwash' || raw === 'classic' ? raw : 'random';
})();

/**
 * `'pump'` (the default) or `'classic'` — `?gas=` in the browser, `GAS=` for the headless tools.
 *
 * The gas station became a place the taxi can be sent (2026-11-29, Tyler: "make the gas station a
 * tappable structure that you can drive through ... charge you $15 for a full tank of Loco"): its
 * pump island moved off the lane the taxi drives under the canopy (city/gasstation.js), a tap
 * sends the taxi through (game/drivethru.js, game/burgerrun.js) and the pump filled the tank for
 * `GAS_PRICE` pro rata (game/fares.js); since 2026-12-26 it sells a short speed boost instead
 * (game/gasboost.js). A stop that only half the cities have is not one a player can
 * learn, so every city builds one rather than rolling it against the car wash.
 * `classic` is the scenery station, the coin flip and the old pump island.
 */
export const GAS_MODE = (() => {
  const raw = typeof location !== 'undefined'
    ? new URLSearchParams(location.search).get('gas')
    : globalThis.process?.env?.GAS;
  return raw === 'classic' ? 'classic' : 'pump';
})();

/**
 * Which business this city's roadside block is: `'carwash'` or `'gas'`. Always the gas station
 * now that it sells Loco (`GAS_MODE`), unless `?roadside=` pins one; under `?gas=classic` a coin
 * flip off the city seed. The flip is its own stream (`seed + 142`) rather than a draw from the
 * layout's, so it moves no other draw — the block is the same either way, and so is everything
 * round it.
 */
export function roadsideKind(seed) {
  if (ROADSIDE_MODE === 'carwash' || ROADSIDE_MODE === 'gas') return ROADSIDE_MODE;
  if (GAS_MODE !== 'classic') return 'gas';
  return makeRng(seed + 142).chance(0.5) ? 'gas' : 'carwash';
}

// --- Levels ------------------------------------------------------------------
// Each flat surface clears the one under it rather than sharing its plane (CLAUDE.md: two flat
// surfaces at one height is a shimmer, not a touch). `createGround` lays the pavement.
const PAVEMENT_Y = KERB_H + 0.01;
/** The lot, over the pavement. The tube man stands on it. */
export const LOT_Y = PAVEMENT_Y + 0.02;
/** Paint on the lot. */
export const PAINT_Y = LOT_Y + 0.012;

/** The tube man: in from the +X and +Z kerbs, on the corner the camera faces. */
const TUBE_IN = 1.1;

/** Where the tube man stands on a roadside block. */
export function roadsideCorner(block) {
  return { x: block.bounds.x1 - TUBE_IN, y: LOT_Y, z: block.bounds.z1 - TUBE_IN };
}

/** Height gained per unit travelled along x on the sightline to the camera (see burgerjoint.js). */
const VIEW_RISE = 0.92;
const SIGHT_MARGIN = 1.0;

function ceilingOf(block) {
  if (block.type === 'park' || block.type === 'graveyard') return 6;
  if (block.type === 'garage' || block.type === 'burger' || block.type === 'roadside') return KERB_H + 4.6;
  if (block.type === 'river') return 0;
  return 5 + (block.centrality ?? 0) * 11;
}

/** True if the ground at `p` can be seen from the camera over every block up-camera of it. */
function pointSeen(blocks, self, p) {
  for (const other of blocks) {
    if (other === self) continue;
    if (other.bounds.x1 <= p.x || other.bounds.z1 <= p.z) continue;
    const enter = Math.max(other.bounds.x0 - p.x, other.bounds.z0 - p.z, 0);
    const leave = Math.min(other.bounds.x1 - p.x, other.bounds.z1 - p.z);
    if (leave <= enter) continue;
    if (ceilingOf(other) + SIGHT_MARGIN > KERB_H + enter * VIEW_RISE) return false;
  }
  return true;
}

/**
 * Which block the roadside business takes, or null.
 *
 * Not touching the depot, the burger joint or the graveyard, so the landmarks spread out; out of
 * downtown, like the joint, because a low lot among towers is one the camera cannot see into; and
 * only where the camera can see both the tube man's corner and the middle of the lot. Each filter
 * falls back to the pool it narrows.
 */
export function chooseRoadsideBlock(rng, blocks) {
  const special = blocks.filter((b) => ['garage', 'burger', 'graveyard'].includes(b.type));
  const touches = (b) => special.some((s) => Math.abs(s.bi - b.bi) <= 1 && Math.abs(s.bj - b.bj) <= 1);
  const all = blocks.filter((b) => b.type === 'built'
    && (b.districtId === null || b.districtId === undefined));
  if (!all.length) return null;
  // The pump lane goes in off the −Z edge's road and out onto the +Z edge's (`gasStationSite`) — so both have to exist. A preference rather than a rule, like every filter
  // here, and only while the station is a place the taxi drives through.
  const roads = GAS_MODE === 'classic' ? all : all.filter((b) => !isSegmentClosed(b.bi + 1, b.bj + 1, DIR.NX)
    && !isSegmentClosed(b.bi, b.bj, DIR.PX));
  const candidates = roads.length ? roads : all;
  const seen = candidates.filter((b) => pointSeen(blocks, b, roadsideCorner(b))
    && pointSeen(blocks, b, { x: b.bounds.cx, z: b.bounds.cz }));
  const pool0 = seen.length ? seen : candidates;
  const apart = pool0.filter((b) => !touches(b));
  const pool = apart.length ? apart : pool0;
  const quiet = pool.filter((b) => b.centrality <= 0.6);
  const inner = quiet.filter((b) => b.bi > 0 && b.bi < GRID_I - 1 && b.bj > 0 && b.bj < GRID_J - 1);
  return rng.pick(inner.length ? inner : quiet.length ? quiet : pool);
}

// --- Geometry helpers ------------------------------------------------------------

export function box(dx, dy, dz, x, base, z, col) {
  const geo = new THREE.BoxGeometry(dx, dy, dz);
  geo.translate(x, base + dy / 2, z);
  return bakeColor(geo, col);
}

/** A box between two corners. */
export function span(x0, x1, y0, y1, z0, z1, col) {
  return box(x1 - x0, y1 - y0, z1 - z0, (x0 + x1) / 2, y0, (z0 + z1) / 2, col);
}

/** A disc on a face: a short cylinder, its axis along `axis` ('x' or 'z'). */
export function disc(r, depth, x, y, z, axis, col) {
  const geo = new THREE.CylinderGeometry(r, r, depth, 14);
  if (axis === 'z') geo.rotateX(Math.PI / 2);
  else geo.rotateZ(Math.PI / 2);
  geo.translate(x, y, z);
  return bakeColor(geo, col);
}

// Signs in a blocky pixel face. Rows top to bottom.
const GLYPHS = {
  W: ['X...X', 'X...X', 'X.X.X', 'XX.XX', 'X...X'],
  A: ['.XX.', 'X..X', 'XXXX', 'X..X', 'X..X'],
  S: ['.XXX', 'X...', '.XX.', '...X', 'XXX.'],
  H: ['X..X', 'X..X', 'XXXX', 'X..X', 'X..X'],
  G: ['.XXX', 'X...', 'X.XX', 'X..X', '.XXX'],
  M: ['X...X', 'XX.XX', 'X.X.X', 'X...X', 'X...X'],
  R: ['XXX.', 'X..X', 'XXX.', 'X.X.', 'X..X'],
  T: ['XXX', '.X.', '.X.', '.X.', '.X.'],
  C: ['.XXX', 'X...', 'X...', 'X...', '.XXX'],
  I: ['XXX', '.X.', '.X.', '.X.', 'XXX'],
  N: ['X..X', 'XX.X', 'X.XX', 'X..X', 'X..X'],
  E: ['XXXX', 'X...', 'XXX.', 'X...', 'XXXX'],
  O: ['.XX.', 'X..X', 'X..X', 'X..X', '.XX.'],
  P: ['XXX.', 'X..X', 'XXX.', 'X...', 'X...'],
  // For the donut shop's DONUTS (city/donutshop.js).
  D: ['XXX.', 'X..X', 'X..X', 'X..X', 'XXX.'],
  U: ['X..X', 'X..X', 'X..X', 'X..X', '.XX.'],
};
const PIXEL = 0.2;

/**
 * A word as pixel boxes in the sign's local XY, centred, standing `depth` proud of z = 0.
 * `pixel` scales it.
 */
export function wordParts(word, depth, col, pixel = PIXEL) {
  const cols = [...word].reduce((n, ch) => n + GLYPHS[ch][0].length + 1, -1);
  let cx = -(cols * pixel) / 2;
  const parts = [];
  for (const ch of word) {
    const rows = GLYPHS[ch];
    rows.forEach((row, ry) => {
      [...row].forEach((cell, rx) => {
        if (cell !== 'X') return;
        const geo = new THREE.BoxGeometry(pixel * 0.92, pixel * 0.92, depth);
        geo.translate(cx + (rx + 0.5) * pixel, (2 - ry) * pixel, depth / 2);
        parts.push(bakeColor(geo, col));
      });
    });
    cx += (rows[0].length + 1) * pixel;
  }
  return parts;
}
