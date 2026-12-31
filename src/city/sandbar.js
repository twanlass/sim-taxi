import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bakeColor, hash01, propMaterial, stampEntry } from '../util/geo.js';
import { PALETTE, jitterColor } from '../palette.js';
import { makeRng } from '../util/rng.js';
import {
  GRID_I, SIDEWALK_EXTRA, PARK_WALK, lineX, halfRoadZ, riverBanks, riverRoadKerbs, SANDBAR, BANK_CORNER, riverBend, bendLand,
} from './grid.js';
import {
  bridgeLines, bridgeSpan, channelWest, crossingPlan, coastFor, waterEdges, RAIL_H, RAIL_POST_PITCH, RAIL_W,
  WALK_RAMP, WATER_Y,
} from './river.js';
import { KERB_H, PAVE_INSET } from './ground.js';
import { insidePolygon } from './harborplan.js';
import { edgeFogDist } from '../game/edgefog.js';
import { bayKerb, bayLandEnd, bayPlan } from './layby.js';
import { bendNormals, grimeWall } from './grime.js';
import { MAT, fillMat, groundMat, patchProc } from './procmat.js';
import { paveWalk } from './walkslabs.js';
import { flowerBedParts, plantedCrowns, treeParts } from './props.js';

// The river's curves, the sandbar in the middle of it and the land down each bank (docs/river.md).
//
// The streets stay on the grid. What bends is the water's edge: each bank has a strip of land between
// its road and the channel (`BANK_LAND`, grid.js), and the water swells out into it wherever there is
// no bridge. Under every bridge the channel is exactly what `waterEdges` says it is, so nothing about a
// deck, a leaf or a jump knows any of this happened.
//
// A swell is a `reach`: a stretch of x and how far each bank gives way at the middle of it. The same
// three numbers draw the walls here, shape the water sheet (river.js) and run in the water's shader
// (riverwater.js, gpuwater.js), so the four agree by construction.

/** How much of a reach each of its two shoulders takes. The rest, in the middle, is at full swell. */
export const REACH_SHOULDER = 0.42;
/** The least walk left between a bank road's kerb and the water at full swell is `BANK_LAND` less these. */
const MID_SWELL = { north: 5.8, south: 5.5 };
const END_SWELL = 4;
const END_REACH = 26;
/** Straight water left either side of a bridge, past the ramp its walk comes up on. */
const BRIDGE_CLEAR = 0.4;

const smooth01 = (t) => { const c = Math.max(0, Math.min(1, t)); return c * c * (3 - 2 * c); };

let plan = null;
let planned = null;

/**
 * Where the river swells and where the sandbar lies: `{ reaches: [{ x0, x1, north, south }], isle }`.
 *
 * The big one, with the sandbar in it, is the widest gap between two bridges. That gap is always two
 * blocks: the island's crossings are lines 1 and 4 and one of the two between (`planRiver`), and the
 * line the L crosses on is the one with no road. The two ends of the river take one bank each, so the
 * channel wanders rather than bulging in the middle of two straights.
 */
export function planShore() {
  if (!SANDBAR || !riverBanks()) return null;
  // Asked for a few thousand times a frame by a taxi beside the river (`waterFree`, game/freedrive.js), so
  // finding it already made has to cost nothing: a key built as text was 1.9 us a call, this is 0.13.
  const kinds = crossingPlan();
  const { z0, z1 } = riverBanks();
  const hand = riverBend();
  if (planned && planned.kinds === kinds && planned.z0 === z0 && planned.z1 === z1 && planned.hand === hand) return plan;
  planned = { kinds, z0, z1, hand };
  plan = null;
  const lines = bridgeLines();
  if (lines.length < 2) return null;
  const edges = waterEdges();
  const reachTo = (i) => {
    const s = bridgeSpan(i);
    return s.outer + (s.kind === 'fixed' ? WALK_RAMP : 0) + BRIDGE_CLEAR;
  };
  const west = (i) => lineX(i) - reachTo(i);
  const east = (i) => lineX(i) + reachTo(i);
  let k = 0;
  for (let n = 1; n + 1 < lines.length; n++) if (lines[n + 1] - lines[n] > lines[k + 1] - lines[k]) k = n;
  const mid = { x0: east(lines[k]), x1: west(lines[k + 1]), ...MID_SWELL };
  const first = west(lines[0]);
  const last = east(lines[lines.length - 1]);
  // Toward the drawbridge end of the gap, out from under the train: the L crosses on the line in the
  // middle of it, and its truss hides whatever is just up-screen of it.
  const drawAt = bridgeSpan(lines[k]).kind === 'draw' ? -1 : 1;
  // Nearer the north bank than the south: the boats take the south channel (`boatZ`), which is the
  // one in front of the sandbar from this camera, so a barge is never lost behind the trees.
  // Its length is what the barge leaves it: at 0.35 of the stretch the stern
  // of a barge swinging back in under the drawbridge ran half a unit up the tip of the beach.
  const isle = {
    x: (mid.x0 + mid.x1) / 2 + drawAt * 1.6, z: edges.z0 + 1.3, rx: (mid.x1 - mid.x0) * 0.3, rz: 3.7, drawAt,
    l2: 0.05, p2: 0.6, l3: 0.09, p3: 2.2,
  };
  plan = {
    bend: hand && bendShape(hand, edges, first - hand.x),
    reaches: [
      // The bend takes over where the west reach would still have been swelling, and its own width is all the
      // banks give way by on the way in. A swell of 2.4 on the south one as well went out, back in and out
      // again round the turn, a dent in the bank (Tyler, 2026-12-30: "can we smooth out this part of the river?").
      hand ? { x0: hand.x, x1: first, north: 0, south: 0 } : { x0: first - END_REACH, x1: first, north: 0, south: END_SWELL },
      mid,
      { x0: last, x1: last + END_REACH, north: END_SWELL, south: 0 },
    ],
    isle,
  };
  return plan;
}

const swell = (r, x) => {
  const w = (r.x1 - r.x0) * REACH_SHOULDER;
  return smooth01((x - r.x0) / w) * smooth01((r.x1 - x) / w);
};

// --- The bend -----------------------------------------------------------------
//
// An S past the west ring road, put there by hand (`RIVER_BENDS`, city/blockswaps.js). It stays a function
// of x like everything else about the shore, which is what lets the walls, the water sheet, the shader, the
// boats and the collider all go on asking `shoreAt(x)`; the leg between its two turns is `turn` degrees off
// the river's own heading, short of the 90 degrees that would need two answers at one x.
//
// The middle of the river is an arc, a straight and an arc back, and each bank stands square off it by half
// the width there: the channel's own, or whatever the bend is given at its start, middle and end (`wide`),
// eased from one to the next. With none given the two banks' arcs share their centres. One smoothstep for the whole drop was
// simpler and turned on a radius of half a unit at each end.
/**
 * The bend off its numbers (`RIVER_BENDS`): arcs of `inner` and `inner` plus the channel's own width, and the
 * straight between them. `wide` is what the channel gives past that width where it starts to turn, half way
 * and where it ends; `lead` is the stretch before the turn that it comes in over, back to the first bridge.
 */
function bendShape({ x, drop, inner, turn, wideStart, wideMiddle, wideEnd }, edges, lead) {
  const base = edges.z1 - edges.z0;
  const rad = (turn * Math.PI) / 180;
  const sin = Math.sin(rad);
  const cos = Math.cos(rad);
  const outer = inner + base;
  // What the two arcs leave of the drop is the straight's, `run` of it in x.
  const run = Math.max(0, (drop - (inner + outer) * (1 - cos)) * (cos / sin));
  const shape = {
    x, drop, inner, outer, run, turn, rad, sin, cos, lead, x1: x - (inner + outer) * sin - run,
    len: (inner + outer) * rad + run / cos, base, midZ: (edges.z0 + edges.z1) / 2,
    wide: [wideStart, wideMiddle, wideEnd].map((w) => (Math.abs((w ?? base) - base) < 1e-6 ? 0 : w - base)),
  };
  shape.ease = southEase(shape, edges);
  return shape;
}

/**
 * **The south bank's way in**: one cubic from the bridge to just past the first turn, leaving straight and
 * arriving on the bank's own line. Square off the middle of the river it had to widen, level off and then turn
 * on what the width left of the inner radius, a knuckle in the bank (Tyler, 2026-12-30: "smoother still pls",
 * on a line from the bridge to the foot of the turn). Its handles are a third of the way along in x, which is
 * what a cubic Bezier that is a function of x has: `z1 + A u^2 + B u^3`, `u` from 0 at `from` to 1 `over` further west.
 * The width at the start is therefore mostly the north bank's to give.
 */
const EASE_REACH = 4;
const EASE_PAST = 4;
function southEase(shape, edges) {
  // Landing where the turn ends made it turn on 9 units; a little down the straight and it is twice that.
  const s = Math.min(shape.rad * ((shape.inner + shape.outer) / 2) + EASE_PAST, shape.len / 2);
  const [x, z] = bankAt(shape, 1, s);
  const [p, q] = [bankAt(shape, 1, s - 0.05), bankAt(shape, 1, s + 0.05)];
  const steep = (q[1] - p[1]) / (p[0] - q[0]);
  const fall = z - edges.z1;
  if (!(fall > 0.5 && steep > 0)) return null;
  // A steep bend starts its curve nearer the turn, or the cubic would swing out into the river first.
  const over = Math.min(shape.x + shape.lead - x, (EASE_REACH * fall) / steep);
  return { from: x + over, over, to: x, z: edges.z1, A: 3 * fall - steep * over, B: steep * over - 2 * fall };
}
const easeZ = ({ from, over, z, A, B }, x) => { const u = Math.max(0, (from - x) / over); return z + u * u * (A + B * u); };

/** How much wider than itself the river is `s` along the middle of the bend; before 0 is the stretch leading in. */
function wideAt({ wide: [a, b, c], len, lead }, s) {
  if (s <= 0) return a * smooth01(1 + s / lead);
  const half = len / 2;
  return s < half ? a + (b - a) * smooth01(s / half) : b + (c - b) * smooth01((s - half) / half);
}

/** The middle of the river `s` along the bend, and the way square out of it to the north bank. */
function courseAt({ x, x1, drop, inner, outer, rad, len, midZ }, s) {
  const r = (inner + outer) / 2;
  if (s <= 0) return { x: x - s, z: midZ, nx: 0, nz: -1 };
  if (s >= len) return { x: x1 - (s - len), z: midZ + drop, nx: 0, nz: -1 };
  const t = Math.min(s / r, rad, (len - s) / r);
  const nx = -Math.sin(t);
  const nz = -Math.cos(t);
  if (s > len / 2 && t < rad) return { x: x1 - r * nx, z: midZ + drop - r - r * nz, nx, nz };
  const on = Math.max(0, s - r * rad);
  return { x: x + r * nx - on * Math.cos(rad), z: midZ + r + r * nz + on * Math.sin(rad), nx, nz };
}

/** A bank `s` along, north (-1) or south (1), as `[x, z]`: square out from the middle by half the width there. */
function bankAt(bend, side, s) {
  const c = courseAt(bend, s);
  const by = (-side * (bend.base + wideAt(bend, s))) / 2;
  return [c.x + c.nx * by, c.z + c.nz * by];
}

/** z of a bank at a world x west of where the bend starts. Looked up, then closed in on: it is asked for all through a frame. */
const BANK_STEP = 0.4;
function bankZ(bend, side, x) {
  if (side > 0 && bend.ease && x > bend.ease.to) return easeZ(bend.ease, x);
  if (x <= bend.x1) return bend.midZ + bend.drop + (side * (bend.base + bend.wide[2])) / 2;
  bend.tables ??= {};
  const table = bend.tables[side] ??= Array.from({ length: Math.ceil(bend.len / BANK_STEP) + 1 },
    (_, k, n = Math.ceil(bend.len / BANK_STEP)) => bankAt(bend, side, (bend.len * k) / n)[0]);
  const n = table.length - 1;
  let lo = 0;
  let hi = n;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (table[m] > x) lo = m; else hi = m; }
  let a = (bend.len * lo) / n;
  let b = (bend.len * hi) / n;
  let xa = table[lo];
  let xb = table[hi];
  let at = null;
  for (let k = 0; k < 6; k++) {
    const m = xa === xb ? a : Math.min(b, Math.max(a, a + ((b - a) * (xa - x)) / (xa - xb)));
    at = bankAt(bend, side, m);
    if (Math.abs(at[0] - x) < 1e-7) break;
    if (at[0] > x) { a = m; xa = at[0]; } else { b = m; xb = at[0]; }
  }
  return at[1];
}

/** How far into the fog of war (`edgeFogDist`) a tree still stands on ground you can see. Past that its crown is out of the fog and its trunk is not. */
const TREE_IN_FOG = 4;

/** The line down the bend that its trees were planted along, and are still drawn along so that none of them move. */
function grovePath() {
  const bend = planShore()?.bend;
  if (!bend) return null;
  const { z0, z1 } = waterEdges();
  const mid = (z0 + z1) / 2;
  return { ax: bend.x, az: mid + 2.35, bx: bend.x1 + 11, bz: mid + bend.drop - 6, r: 11 + Math.max(0, ...bend.wide) / 2 };
}

/** How far the river leads in before the bend starts, from where the first bridge has let go of its banks. */
const leadFrom = (x) => planShore().reaches[0].x1 - x;

/** A point of the south bank moved onto its way in, where that is what is built. */
export const onEase = ({ ease }, [x, z]) => [x, ease && x > ease.to ? easeZ(ease, x) : z];

/** The two banks a bend's numbers would draw and the middle of the river, as `[x, z]`, for the shaping tool. */
export function bendLines(hand) {
  const shape = bendShape(hand, waterEdges(), leadFrom(hand.x));
  const n = 160;
  const from = -shape.lead;
  const along = Array.from({ length: n + 1 }, (_, k) => from + ((shape.len + 6 - from) * k) / n);
  // Each width's own place: the middle of the river there, the way to the north bank, and the width.
  const widths = [0, shape.len / 2, shape.len].map((s) => ({ ...courseAt(shape, s), wide: shape.base + wideAt(shape, s) }));
  return {
    shape, widths,
    north: along.map((s) => bankAt(shape, -1, s)),
    south: along.map((s) => onEase(shape, bankAt(shape, 1, s))),
    middle: along.filter((s) => s >= 0).map((s) => { const c = courseAt(shape, s); return [c.x, c.z]; }),
  };
}

/**
 * A bend's numbers held to what the map has room for: a walk's width of land between the water and the ring
 * road, both arcs inside the drop, and the lot short of the island's south corner and the end of the water.
 * The narrowest a width goes is a barge's beam and room to come round; the widest at the start leaves the
 * south bank its walk and a strip of its lawn.
 */
export const BEND_LIMITS = {
  x: [-74, -57], drop: [12, 40], inner: [3, 14], turn: [45, 80],
  wideStart: [9.5, 19], wideMiddle: [9.5, 24], wideEnd: [9.5, 26],
};
const BEND_WIDTHS = ['wideStart', 'wideMiddle', 'wideEnd'];
const BEND_LAND_MIN = 2;
const BEND_WEST = -104;
/** The tightest the inside of a turn gets once the widths have eaten into it. */
const BEND_TIGHT = 2.5;
export function fitBend(hand) {
  const edges = waterEdges();
  const base = edges.z1 - edges.z0;
  const out = { ...hand };
  for (const k of BEND_WIDTHS) out[k] ??= Number(base.toFixed(2));
  for (const [k, [lo, hi]] of Object.entries(BEND_LIMITS)) out[k] = Math.min(hi, Math.max(lo, out[k]));
  const kerbZ = riverRoadKerbs().z1;
  const ring = ringKerb();
  // Two arcs that together drop further than they are given: turn less far, then tighter.
  const over = () => (2 * out.inner + base) * (1 - Math.cos((out.turn * Math.PI) / 180)) > out.drop - 0.2;
  // A width takes half of itself off the inside of a turn, so the turn is rounded to pay for it, and what
  // that cannot pay for comes off the width.
  const eaten = () => out.inner - (Math.max(...BEND_WIDTHS.map((k) => out[k])) - base) / 2 < BEND_TIGHT;
  while (eaten() && out.inner < BEND_LIMITS.inner[1]) out.inner += 0.5;
  while (over() && out.turn > BEND_LIMITS.turn[0]) out.turn -= 1;
  while (over() && out.inner > BEND_LIMITS.inner[0]) out.inner -= 0.5;
  const narrow = () => {
    let cut = false;
    for (const k of BEND_WIDTHS) if (out[k] > base) { out[k] = Math.max(out[k] - 0.5, Number(base.toFixed(2))); cut = true; }
    return cut;
  };
  while (eaten() && narrow());
  // A bank that swings out as the river turns has to stay short of square to it (one z for each x).
  const doubles = () => {
    const { shape } = bendLines(out);
    return [-1, 1].some((side) => {
      let last = Infinity;
      for (let k = 0; k <= 200; k++) {
        const [x] = bankAt(shape, side, (shape.len * k) / 200);
        if (last - x < (shape.len / 200) * 0.12) return true;
        last = x;
      }
      return false;
    });
  };
  while (doubles() && out.turn > BEND_LIMITS.turn[0]) out.turn -= 1;
  while (doubles() && narrow());
  const bay = bayPlan();
  const tooNear = () => bendLines(out).south.some(([x, z]) => (bay && z > bay.z0 && x > ring - bay.depth - 4) || (
    x > ring ? z > kerbZ - BEND_LAND_MIN : z > kerbZ ? x > ring - BEND_LAND_MIN : Math.hypot(x - ring, z - kerbZ) < BEND_LAND_MIN));
  while (tooNear() && out.x > BEND_LIMITS.x[0]) out.x -= 0.25;
  while (tooNear() && narrow());
  while (bendLines(out).shape.x1 < BEND_WEST && out.turn < BEND_LIMITS.turn[1]) {
    out.turn += 1;
    if (over() || doubles()) { out.turn -= 1; break; }
  }
  return out;
}

/** How far toward +Z a line that turns on `r1` and then back on `r2` has come at x, and how steeply. */
function bendAt({ x: from, run, sin, cos }, r1, r2, x) {
  const u = from - x;
  if (u <= 0) return { drop: 0, slope: 0 };
  const a = Math.min(u, r1 * sin);
  const b = Math.min(Math.max(u - r1 * sin, 0), run);
  const c = Math.min(Math.max((r1 + r2) * sin + run - u, 0), r2 * sin);
  const ca = Math.sqrt(r1 * r1 - a * a);
  const cc = Math.sqrt(r2 * r2 - c * c);
  return { drop: r1 - ca + (b * sin) / cos + cc - r2 * cos, slope: -Math.min(a / ca, c / cc) };
}

/** The water's two edges at a world x: `waterEdges`, plus whatever the banks give way by there. */
export function shoreAt(x) {
  const { z0, z1 } = waterEdges();
  let n = 0;
  let s = 0;
  for (const r of planShore()?.reaches ?? []) {
    const b = swell(r, x);
    n += r.north * b;
    s += r.south * b;
  }
  const bend = plan?.bend;
  if (bend && x < bend.x) return { z0: bankZ(bend, -1, x), z1: bankZ(bend, 1, x) };
  if (bend && x < bend.x + bend.lead) {
    const by = wideAt(bend, bend.x - x) / 2;
    n += by;
    s += bend.ease ? easeZ(bend.ease, x) - z1 : by;
  }
  return { z0: z0 - n, z1: z1 + s };
}

/** The way out of the land into the water at x, on the north bank (`side` -1) or the south, as `[nx, nz]`. */
export function shoreNormal(x, side) {
  const e = 0.05;
  const key = side < 0 ? 'z0' : 'z1';
  const slope = (shoreAt(x + e)[key] - shoreAt(x - e)[key]) / (2 * e);
  return side < 0 ? [-slope, 1] : [slope, -1];
}

/** How far (x, z) is inside the sandbar's waterline, negative out in the water; -Infinity without one. */
export function isleDepth(x, z) {
  const isle = planShore()?.isle;
  if (!isle) return -Infinity;
  const nx = (x - isle.x) / isle.rx;
  const nz = (z - isle.z) / isle.rz;
  const a = Math.atan2(nz, nx);
  const k = 1 + isle.l2 * Math.sin(2 * a + isle.p2) + isle.l3 * Math.sin(3 * a + isle.p3);
  return Math.hypot(x - isle.x, z - isle.z) * (k / Math.max(Math.hypot(nx, nz), 1e-4) - 1);
}

/**
 * Every x the shoreline needs a vertex at: two a unit through a swell, nothing down the straights. One a
 * unit left the top of the wall a string of straight lines you could count (Tyler, 2026-12-28).
 */
export function shoreColumns() {
  const out = [];
  for (const { x0, x1 } of planShore()?.reaches ?? []) {
    const n = Math.ceil((x1 - x0) * 2);
    for (let k = 0; k <= n; k++) out.push(x0 + ((x1 - x0) * k) / n);
  }
  // Round the bend each bank has one every 0.6 along it instead: at two a unit of x its steep leg would be five
  // units from one to the next. The two banks' are one list, less any that fall on top of each other.
  const bend = plan?.bend;
  if (bend) {
    for (let x = bend.x; (bend.wide[0] || bend.ease) && x < bend.x + bend.lead; x += 0.5) out.push(x);
    const n = Math.ceil(bend.len / 0.6);
    for (const side of [-1, 1]) for (let k = 0; k <= n; k++) out.push(bankAt(bend, side, (bend.len * k) / n)[0]);
    out.sort((a, b) => a - b);
    return out.filter((x, k) => !k || x - out[k - 1] > 0.01);
  }
  return out;
}

/**
 * How far off the middle of the river a boat steers at a world x, to pass the sandbar on the south. It
 * starts `BOAT_LEAD` before the banks do, still under the bridge: a barge is 13.75 long, so one that only
 * turned with the bank had its bow at the beach before its middle had moved over.
 */
const BOAT_SWING = 4;
const BOAT_LEAD = 2;
export function boatSwing(x) {
  const shore = planShore();
  const r = shore?.reaches[1];
  if (!r) return 0;
  const { bend } = shore;
  const mid = bend && (bend.inner + bend.outer) / 2;
  return BOAT_SWING * swell({ x0: r.x0 - BOAT_LEAD, x1: r.x1 + BOAT_LEAD }, x)
    + (bend ? bendAt(bend, mid, mid, x).drop : 0);
}

/** How far west the land either side of the bend has to run for the clouds to have the end of it. */
export const bendLandReach = () => (planShore()?.bend ? bendReach() + 17 : 0);

/** How far west the bend's second turn ends, or 0 on a river without one. */
export const bendReach = () => { const b = planShore()?.bend; return b ? -b.x1 : 0; };

/** How steeply that course runs across the map at x: 0 straight down the river, dz/dx round the bend. */
export function boatSlope(x) {
  const bend = planShore()?.bend;
  if (!bend) return 0;
  const mid = (bend.inner + bend.outer) / 2;
  return bendAt(bend, mid, mid, x).slope;
}

// --- The land ----------------------------------------------------------------

/** A flat polygon at y, from world (x, z) points in any winding. */
function flat(points, y, col, mat) {
  const pts = points.map(([x, z]) => new THREE.Vector2(x, -z));
  if (THREE.ShapeUtils.isClockWise(pts)) pts.reverse();
  const geo = new THREE.ShapeGeometry(new THREE.Shape(pts));
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, y, 0);
  const part = bakeColor(geo, col);
  return mat === undefined ? part : groundMat(part, mat);
}

/** A bar of square section from one 3D point to another. */
function bar(a, b, thick, col) {
  const len = Math.hypot(b[0] - a[0], b[2] - a[2]);
  const geo = new THREE.BoxGeometry(len, thick, thick);
  geo.rotateY(-Math.atan2(b[2] - a[2], b[0] - a[0]));
  geo.translate((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
  return bakeColor(geo, col);
}

/** The railing round a curving edge: `straightRailing`'s, following a line of points. */
function curvedRailing(line, col) {
  const parts = [];
  for (let k = 0; k + 1 < line.length; k++) {
    const [ax, az] = line[k];
    const [bx, bz] = line[k + 1];
    for (const [h, thick] of [[RAIL_H - RAIL_W / 2, RAIL_W], [RAIL_H * 0.5, RAIL_W * 0.7]]) {
      parts.push(bar([ax, KERB_H + h, az], [bx, KERB_H + h, bz], thick, col));
    }
  }
  const at = (x) => {
    const k = Math.max(0, Math.min(line.length - 2, line.findIndex(([px]) => px > x) - 1));
    const [ax, az] = line[k];
    const [bx, bz] = line[k + 1];
    return az + ((bz - az) * (x - ax)) / (bx - ax || 1);
  };
  const x0 = line[0][0];
  const x1 = line[line.length - 1][0];
  const posts = [x0 + RAIL_W / 2, x1 - RAIL_W / 2];
  for (let x = Math.ceil(x0 / RAIL_POST_PITCH) * RAIL_POST_PITCH; x < x1; x += RAIL_POST_PITCH) {
    if (posts.every((p) => Math.abs(p - x) > RAIL_W * 2)) posts.push(x);
  }
  // Down a steep leg a pitch measured in x is five along the railing, so there they step along the line.
  const spots = posts.map((x) => [x, at(x)]);
  let gone = 0;
  for (let k = 0; k + 1 < line.length; k++) {
    const [ax, az] = line[k];
    const [bx, bz] = line[k + 1];
    if (Math.abs(bz - az) < Math.abs(bx - ax)) { gone = 0; continue; }
    const len = Math.hypot(bx - ax, bz - az);
    for (let d = RAIL_POST_PITCH - gone; d <= len; d += RAIL_POST_PITCH) {
      const p = [ax + ((bx - ax) * d) / len, az + ((bz - az) * d) / len];
      if (spots.every((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) > RAIL_POST_PITCH * 0.6)) spots.push(p);
    }
    gone = (gone + len) % RAIL_POST_PITCH;
  }
  for (const [x, z] of spots) {
    const post = new THREE.BoxGeometry(RAIL_W, RAIL_H, RAIL_W);
    post.translate(x, KERB_H + RAIL_H / 2, z);
    parts.push(bakeColor(post, col));
  }
  return parts;
}

/** The stretches of each bank between two bridges, with the corners a bridge's own geometry leaves. */
/** The outer kerb of the west ring road, which the land beside the bend comes up to. */
const ringKerb = () => lineX(0) - halfRoadZ(0);
/** With a bend, the runs stop at the ring road unless asked for more: what is past it is `createBendLand`'s. */
const runsFrom = () => (planShore()?.bend ? ringKerb() : -Math.min(channelWest(), coastFor(-1)));

export function bankRuns(x0 = runsFrom(), x1 = coastFor(1)) {
  const kerbs = riverRoadKerbs();
  const banks = riverBanks();
  const spans = bridgeLines().map(bridgeSpan);
  const runs = [];
  for (const side of [-1, 1]) {
    const kerb = side < 0 ? kerbs.z0 : kerbs.z1;
    const bank = side < 0 ? banks.z0 : banks.z1;
    const waterAt = (x) => (side < 0 ? shoreAt(x).z0 : shoreAt(x).z1);
    for (let k = 0; k <= spans.length; k++) {
      const a = spans[k - 1] ?? null;
      const b = spans[k] ?? null;
      const ramp = (s) => (s?.kind === 'fixed' ? WALK_RAMP : 0);
      const road = [a ? a.cx + a.half : x0, b ? b.cx - b.half : x1];
      const deck = [a ? a.cx + a.outer : x0, b ? b.cx - b.outer : x1];
      const open = [deck[0] + ramp(a), deck[1] - ramp(b)];
      const xs = [...open, ...shoreColumns().filter((x) => x > open[0] + 0.05 && x < open[1] - 0.05)].sort((p, q) => p - q);
      const bend = k === 0 && x0 < ringKerb() - 1 ? planShore()?.bend ?? null : null;
      if (bend) road[0] = ringKerb();
      runs.push({ side, kerb, bank, bend, road, deck, open, waterAt, shore: xs.map((x) => [x, waterAt(x)]), a, b });
    }
  }
  return runs;
}

/**
 * A bank's edge along its road, west to east and `inset` in from the kerb, turning in at each end that has
 * a bridge road beside it on a `BANK_CORNER` arc. Every inset shares the arcs' centres, so the kerb, the
 * paving and the lawn stay one band apart all the way round.
 */
const CORNER_STEPS = 12;
/** The outside corner where the bank road turns into the ring road. */
const RING_CORNER = 3;
function roadEdge({ side, kerb, road, a, b, bend, deck }, inset) {
  const r = BANK_CORNER - inset;
  const z = (d) => kerb - side * d;   // `d` in from the kerb, toward the water
  const arc = (cx, way) => Array.from({ length: CORNER_STEPS + 1 }, (_, k) => {
    const t = (k / CORNER_STEPS) * (Math.PI / 2);
    return [cx + way * r * Math.sin(t), z(BANK_CORNER - r * Math.cos(t))];
  });
  // Past the ring road the land goes on round the outside of its corner and along it, out into the clouds.
  const round = () => {
    const bay = side > 0 && bayPlan();
    const far = kerb + side * bendLand(side);
    const c = [road[0] + RING_CORNER, kerb + side * RING_CORNER];
    const R = RING_CORNER + inset;
    return [
      // The south bank's goes on down past the loading bay and into the clouds (city/layby.js).
      ...(bay ? [[deck[0], bayLandEnd()], ...bayKerb(inset)]
        : [[deck[0], far - side * inset], [road[0] - inset, far - side * inset]]),
      ...Array.from({ length: CORNER_STEPS + 1 }, (_, k) => {
        const t = (k / CORNER_STEPS) * (Math.PI / 2);
        return [c[0] - R * Math.cos(t), c[1] - side * R * Math.sin(t)];
      }),
    ];
  };
  return [
    ...(bend ? round() : a ? arc(road[0] + BANK_CORNER, -1).reverse() : [[road[0] + inset, z(inset)]]),
    ...(b ? arc(road[1] - BANK_CORNER, 1) : [[road[1] - inset, z(inset)]]),
  ];
}

/** The point `by` in from the water's edge at x, square to the bank. */
function inland(x, side, by) {
  const [nx, nz] = shoreNormal(x, side);
  const l = Math.hypot(nx, nz);
  const e = shoreAt(x);
  return [x - (nx / l) * by, (side < 0 ? e.z0 : e.z1) - (nz / l) * by];
}

/** Grass over the bend's land, a walk's width in from the ring road and from the railing. */
const BEND_WALK = 1.6;
const BEND_LAWN_CORNER = 2.6;
function bendLawn({ side, kerb, road, deck, shore }, bay = side > 0 && bayPlan()) {
  const east = road[0] - LAWN_WALK;
  const far = kerb + side * bendLand(side);
  // Only where the two walks leave a strip worth mowing: on the south the river runs four units off the road.
  const edge = shore.map(([x]) => x).filter((x) => x < road[0]).map((x) => inland(x, side, BEND_WALK))
    .filter(([x]) => x < east - LAWN_CORNER);
  // Its corner by the road turned on a curve, from the strip's side to the first of the shore past it.
  const top = edge[edge.length - 1];
  const past = edge.filter((p) => Math.hypot(p[0] - top[0], p[1] - top[1]) > BEND_LAWN_CORNER);
  const a = [east, top[1] + side * BEND_LAWN_CORNER];
  const b = past[past.length - 1];
  const turn = [1, 2, 3, 4, 5].map((k) => {
    const t = k / 6;
    return [0, 1].map((n) => (1 - t) ** 2 * a[n] + 2 * t * (1 - t) * [east, top[1]][n] + t * t * b[n]);
  });
  const start = bay ? [[deck[0], bayLandEnd()], ...bayKerb(LAWN_WALK)] : [[deck[0], far], [east, far]];
  return [...start, a, ...turn, ...past.reverse()];
}

/** How far in from the kerb `roadEdge(run, inset)` stands at x. */
function roadEdgeDepth({ road, a, b }, inset, x) {
  const r = BANK_CORNER - inset;
  const past = Math.max(a ? road[0] + BANK_CORNER - x : 0, b ? x - road[1] + BANK_CORNER : 0, 0);
  return past < r ? BANK_CORNER - Math.sqrt(r * r - past * past) : BANK_CORNER;
}

/** Whether (x, z) is on the tarmac a bank's rounded corner gave back to the road, outside every lane's own corridor. */
export function onCutCorner(x, z) {
  const kerbs = SANDBAR ? riverRoadKerbs() : null;
  if (!kerbs) return false;
  const d = Math.min(z - kerbs.z0, kerbs.z1 - z);
  if (d < 0 || d > BANK_CORNER) return false;
  return bridgeLines().some((i) => {
    const u = Math.abs(x - lineX(i)) - halfRoadZ(i);
    return u >= 0 && u <= BANK_CORNER && Math.hypot(BANK_CORNER - u, BANK_CORNER - d) > BANK_CORNER;
  });
}

/** From the kerb of the south bank to its lawn: a park's walk (`PARK_EDGE` in city/ground.js). */
const LAWN_WALK = PAVE_INSET + PARK_WALK;

/**
 * Both banks: the wall in the water, the raised land behind it and the railing along the edge. Handed
 * back as parts for the river's own shell (`createRiver`), which is what makes them one draw call.
 */
export function createBankLand({ x0, x1, kerbCol, walkCol, wallCol }) {
  const solid = [];
  const lawn = new THREE.Color(PALETTE.park);
  for (const run of bankRuns(x0, x1)) {
    const { side, bank, road, deck, open, shore } = run;
    // From the abutment's own line to the water the walk's ramp and the footway own the corner
    // (`walkRamp`, river.js), so the outline steps round them.
    const outline = (inset, corner) => {
      // The corner itself at the water's edge: without it the plate cut from the abutment straight to the
      // first of the shore, and the triangle under the walk's ramp showed sky.
      const atWater = (x) => [x, run.waterAt(x) + side * inset];
      // The ramp's own paving starts `PAVE_INSET` in from the abutment, so the flat paving runs on that far to
      // meet it. Stopped at the abutment it left a strip of bare kerb across the walk beside every arch.
      // (A hair further, or the edge of one shows as a dotted line along the edge of the other.)
      const lip = bank - side * (inset && 0.02);
      const seam = bank - side * (inset && inset + 0.02);
      return [
        ...roadEdge(run, inset),
        [road[1] - inset, lip],
        ...(run.b ? [[deck[1], lip], [deck[1], seam], [corner[1], seam], atWater(corner[1])] : []),
        ...shore.slice().reverse().map(([x, w]) => (run.bend && x < run.bend.x ? inland(x, side, inset)
          : [Math.min(corner[1], Math.max(corner[0], x)), w + side * inset])),
        ...(run.a ? [atWater(corner[0]), [corner[0], seam], [deck[0], seam], [deck[0], lip]] : []),
        ...(run.bend ? [] : [[road[0] + inset, lip]]),
      ].filter((p, n, all) => {
        const q = all[(n + 1) % all.length];
        return Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-4;
      });
    };

    // The kerb, all the way round: the band the road and the water both see.
    const kerbLine = outline(0, deck);
    const kerbLoop = [...kerbLine, kerbLine[0]];
    for (let k = 0; k + 1 < kerbLoop.length; k++) {
      const [ax, az] = kerbLoop[k];
      const [bx, bz] = kerbLoop[k + 1];
      // Out of the land: the loop runs one way round on the north bank and the other on the south.
      const out = side < 0 ? 1 : -1;
      const face = [(bz - az) * out, -(bx - ax) * out];
      const step = upright(ax, az, bx, bz, KERB_H, 0, face, kerbCol);
      // Along the water and round the two corners it is a step of a curve, and lights as one.
      const bend = (x, z) => {
        if ((side * (z - bank) < 0 || (run.bend && x < road[0])) && Math.abs(z - run.waterAt(x)) < 1e-6) return shoreNormal(x, side);
        for (const [has, cx] of [[run.a, road[0] + BANK_CORNER], [run.b, road[1] - BANK_CORNER]]) {
          const c = [cx, run.kerb - side * BANK_CORNER];
          if (has && Math.abs(Math.hypot(x - c[0], z - c[1]) - BANK_CORNER) < 1e-6) return [x - c[0], z - c[1]];
        }
        return null;
      };
      const [na, nb] = [bend(ax, az), bend(bx, bz)];
      const near = (n) => n && (n[0] * face[0] + n[1] * face[1]) / (Math.hypot(...n) * Math.hypot(...face)) > 0.9;
      solid.push(near(na) && near(nb) ? bendNormals(step, [ax, az], na, nb) : step);
    }
    solid.push(flat(kerbLine, KERB_H, kerbCol));
    const inner = [open[0], open[1]];
    // Slabs the depth of a sidewalk's along the two bridge roads, and everything else jointed across the
    // walk only, from the kerb to the railing (city/walkslabs.js).
    const ends = { x0: road[0] + PAVE_INSET, x1: road[1] - PAVE_INSET,
      z0: Math.min(run.kerb, bank), z1: Math.max(run.kerb, bank) };
    const depth = (side > 0 ? LAWN_WALK : 0.85 + SIDEWALK_EXTRA) - PAVE_INSET;
    solid.push(paveWalk(flat(outline(PAVE_INSET, inner), KERB_H + 0.01, walkCol, MAT.PAVING), ends, depth, 'x'));

    // The south bank is a park: a lawn inside its paving, with a walk left at the road and at the water.
    if (side > 0) {
      const from = road[0] + LAWN_WALK;
      const to = road[1] - LAWN_WALK;
      const xs = [from, to];
      for (let k = 1; k <= CORNER_STEPS; k++) {
        const e = LAWN_CORNER * (1 - Math.cos((k / CORNER_STEPS) * (Math.PI / 2)));
        xs.push(from + e, to - e);
      }
      for (let x = from + LAWN_CORNER + 0.25; x < to - LAWN_CORNER - 0.1; x += 0.5) xs.push(x);
      const edge = xs.sort((p, q) => q - p).map((x) => [x, lawnEdge(run, x)]);
      solid.push(flat([...roadEdge({ ...run, bend: null }, LAWN_WALK), ...edge], KERB_H + 0.02, lawn, MAT.LAWN));
    }

    if (run.bend) solid.push(flat(bendLawn(run), KERB_H + 0.02, lawn, MAT.LAWN));

    for (let k = 0; k + 1 < shore.length; k++) {
      const [ax, az] = shore[k];
      const [bx, bz] = shore[k + 1];
      solid.push(grimeWall(ax, az, bx, bz, (bz - az) * side, -(bx - ax) * side, 0, WATER_Y - 0.6, wallCol,
        [shoreNormal(ax, side), shoreNormal(bx, side)]));
    }
    // ...and on under the ramp to the abutment, where the edge is straight.
    for (const [a, b] of [[deck[0], open[0]], [open[1], deck[1]]]) {
      if (b - a > 1e-3) solid.push(grimeWall(a, run.waterAt(a), b, run.waterAt(b), 0, -side, 0, WATER_Y - 0.6, wallCol));
    }
    solid.push(...curvedRailing(shore, wallCol));
  }
  // Under the decks, between the two ends of a run.
  for (const span of bridgeLines().map(bridgeSpan)) {
    const e = waterEdges();
    for (const [z, facing] of [[e.z0, 1], [e.z1, -1]]) {
      solid.push(grimeWall(span.cx - span.outer, z, span.cx + span.outer, z, 0, facing, 0, WATER_Y - 0.6, wallCol));
    }
  }
  return { solid };
}

/** The radius of the lawn's two corners on the water side, and how far along it takes to clear a bridge's walk. */
const LAWN_CORNER = 1.7;
const LAWN_EASE = 4;

/**
 * How near the water the south lawn comes at x: a walk's width off the railing, drawing back in one curve to
 * clear the walk up onto each bridge and turning the corner there. It used to step back between two of its
 * points, which cut a notch and a sharp corner into the grass (Tyler, 2026-12-28).
 */
const lawnEdge = (run, x) => {
  const water = run.waterAt(x) + 1.5;
  const off = Math.min(run.a ? x - run.open[0] : Infinity, run.b ? run.open[1] - x : Infinity);
  const by = smooth01((off - 1) / LAWN_EASE);
  const edge = Math.max(water, run.bank + 0.6 + (water - run.bank - 0.6) * by);
  const e = Math.min(run.a ? x - run.road[0] - LAWN_WALK : Infinity, run.b ? run.road[1] - LAWN_WALK - x : Infinity);
  const left = Math.max(0, LAWN_CORNER - Math.max(0, e));
  const turn = LAWN_CORNER - Math.sqrt(LAWN_CORNER * LAWN_CORNER - left * left);
  return Math.min(run.kerb - LAWN_WALK - 0.3, edge + turn);
};

/** One upright quad from (ax, az) to (bx, bz), wound to face `n`. */
function upright(ax, az, bx, bz, top, bottom, n, col) {
  const A = [ax, top, az]; const B = [bx, top, bz]; const C = [bx, bottom, bz]; const D = [ax, bottom, az];
  const faces = -(top - bottom) * (bz - az) * n[0] + (top - bottom) * (bx - ax) * n[1] < 0;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(
    (faces ? [A, B, C, A, C, D] : [A, C, B, A, D, C]).flat(),
  ), 3));
  return bakeColor(geo, col);
}

// --- The sandbar and what stands on the banks ----------------------------------

/** Trees on each side of the bend. */
const BEND_TREES = 12;

/** Sand rings and the lawn on them, as `[scale of the outline, height over the water]`. */
const BEACH = [[1.12, -0.5], [1, 0], [0.86, 0.22], [0.72, 0.42], [0.66, 0.46]];
const TURF = [[0.68, 0.45], [0.64, 0.6], [0.45, 0.78], [0, 0.85]];
const ISLE_STEPS = 64;

/** The anchor of whatever is no tree: nowhere a trunk ever is. */
const OFF_MAP = 9999;

function islePoint(isle, step, scale) {
  const a = (step / ISLE_STEPS) * Math.PI * 2;
  const k = scale * (1 + isle.l2 * Math.sin(2 * a + isle.p2) + isle.l3 * Math.sin(3 * a + isle.p3));
  return [isle.x + Math.cos(a) * isle.rx * k, isle.z + Math.sin(a) * isle.rz * k];
}

/** Rings lofted into one smooth-lit surface, coloured per ring. */
function mound(isle, rings, cols, mat) {
  const pos = [];
  const idx = [];
  const colour = [];
  rings.forEach(([scale, h], r) => {
    for (let s = 0; s < ISLE_STEPS; s++) {
      const [x, z] = islePoint(isle, s, scale);
      pos.push(x, WATER_Y + h, z);
      colour.push(...cols[r].toArray());
    }
  });
  for (let r = 0; r + 1 < rings.length; r++) {
    for (let s = 0; s < ISLE_STEPS; s++) {
      const t = (s + 1) % ISLE_STEPS;
      const [a, b, c, d] = [r * ISLE_STEPS + s, r * ISLE_STEPS + t, (r + 1) * ISLE_STEPS + s, (r + 1) * ISLE_STEPS + t];
      idx.push(a, c, b, b, c, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const out = geo.toNonIndexed();
  out.setAttribute('color', new THREE.BufferAttribute(new Float32Array(idx.flatMap((v) => colour.slice(v * 3, v * 3 + 3))), 3));
  return mat === undefined ? out : groundMat(out, mat);
}

/** A tree on ground that is not at kerb height: the parts and the leaf cards' lobes both move. */
function treeAt(x, y, z, rng, options) {
  const from = plantedCrowns().length;
  const parts = treeParts(x, z, rng, options);
  for (const part of parts) part.translate(0, y - KERB_H, 0);
  for (const lobe of plantedCrowns().slice(from)) lobe.y += y - KERB_H;
  return parts;
}

const PIT = 1.36;

/**
 * What a street tree on the riverwalk grows out of (Tyler, 2026-12-28: "trees on the walk need some planters
 * / bases / metal openings"): a square of bare soil in the paving, under an iron grate, or planted and edged
 * in low stone. Neither stands high enough to be in the taxi's way, since a tree is driven through and
 * shaken (game/treesway.js) and a planter that let a car through it would look broken.
 */
function treePit(x, z, rng, planted) {
  const parts = [];
  const y = KERB_H + 0.01;
  const box = (w, h, d, ox, oz, col) => {
    const geo = new THREE.BoxGeometry(w, h, d);
    geo.translate(x + ox, y + h / 2, z + oz);
    parts.push(bakeColor(geo, col));
  };
  box(PIT, 0.03, PIT, 0, 0, PALETTE.turfSoil);
  const rim = planted ? { w: 0.16, h: 0.16, col: PALETTE.kerb } : { w: 0.1, h: 0.07, col: PALETTE.treeGrate };
  const at = PIT / 2;
  for (const s of [-1, 1]) {
    box(PIT + rim.w, rim.h, rim.w, 0, s * at, rim.col);
    box(rim.w, rim.h, PIT - rim.w, s * at, 0, rim.col);
  }
  if (planted) {
    parts.push(...flowerBedParts(x, z, rng, { radius: 0.56 }));
    return parts;
  }
  // The grate: bars either side of the trunk, and the square collar round it.
  for (const o of [-0.46, -0.27, 0.27, 0.46]) box(PIT - rim.w, 0.055, 0.085, 0, o, rim.col);
  for (const s of [-1, 1]) box(0.085, 0.05, 0.46, s * 0.27, 0, rim.col);
  return parts;
}

/** A plank jetty off the riverwalk's wall, on four piles. */
function jetty(x, wallZ) {
  const parts = [];
  const box = (w, h, d, ox, y, oz, col) => {
    const geo = new THREE.BoxGeometry(w, h, d);
    geo.translate(x + ox, y, wallZ + oz);
    parts.push(bakeColor(geo, col));
  };
  for (let k = 0; k < 7; k++) box(0.72, 0.14, 1.7, (k - 3) * 0.8, WATER_Y + 0.45, 0.95, PALETTE.riverDock);
  for (const ox of [-2.6, 2.6]) box(0.24, 1.5, 0.24, ox, WATER_Y + 0.3, 1.92, PALETTE.trunk);
  return parts;
}

/**
 * Where things stand along a bank: `{ x, w, kind }` every three units, `w` the land's width there and
 * `kind` 0..3 the riverwalk's round of tree, table, tree, bench.
 */
export function walkSlots(run) {
  const out = [];
  let kind = Math.floor(hash01(run.open[0], run.kerb) * 4);
  for (let x = run.open[0] + 2; x <= run.open[1] - 2; x += 3) {
    out.push({ x, w: Math.abs(run.waterAt(x) - run.kerb), kind: kind++ % 4 });
  }
  return out;
}

/**
 * The sandbar itself, and the trees, on the two banks: one smooth mesh, on a stream
 * of its own so planting a bank never moves anything else in the city.
 */
export function createSandbar() {
  const shape = planShore();
  if (!shape) return null;
  const { isle } = shape;
  const rng = makeRng(Math.round(Math.abs(isle.x * 977 + isle.z * 131)) + 61);
  const parts = [];

  const dry = jitterColor(PALETTE.sandbarDry, rng, { l: 0.02 });
  const wet = new THREE.Color(PALETTE.sandbarWet);
  parts.push(mound(isle, BEACH, [wet, wet, dry, dry, dry]));
  const turf = jitterColor(PALETTE.sandbarGrass, rng, { l: 0.02 });
  parts.push(mound(isle, TURF, TURF.map(() => turf), MAT.LAWN));

  // Trees down the spine, thicker toward the drawbridge so the end under the train runs out as bare sand.
  const trunks = [];
  for (let n = 0; n < 90 && trunks.length < 11; n++) {
    const u = isle.drawAt * rng.range(-0.4, 0.6);
    const v = rng.range(-0.36, 0.36);
    if (Math.hypot(u, v / 0.8) > 0.6) continue;
    const x = isle.x + u * isle.rx;
    const z = isle.z + v * isle.rz;
    if (trunks.some((t) => Math.hypot(t[0] - x, t[1] - z) < 1.5)) continue;
    trunks.push([x, z]);
    parts.push(...treeAt(x, WATER_Y + 0.7, z, rng, { height: rng.range(2.6, 4.4), canopy: rng.pick(PALETTE.sandbarTrees) }));
  }

  // A bank tree carries its trunk as its anchor, so the taxi going through it shakes it (game/treesway.js).
  const planted = [];
  const plant = (x, z, size) => {
    planted.push({ x, z });
    for (const part of treeParts(x, z, rng, size)) parts.push(stampEntry(part, x, z, 0));
  };
  for (const run of bankRuns()) {
    const toWater = -run.side;
    for (const { x, w, kind } of walkSlots(run)) {
      if (run.side < 0) {
        // The riverwalk: trees by the road, tables and benches by the water, as the walk's width allows.
        // The tables and benches are the taxi's to knock over, so they are not in this mesh (city/riverwalk.js).
        if (kind === 0 || kind === 2) {
          const z = run.kerb + toWater * Math.min(1.45, w * 0.4);
          parts.push(...treePit(x, z, rng, kind === 2));
          plant(x, z, { low: 2.6, high: 3.5 });
        }
      } else {
        // The park: trees on the lawn, wherever there is enough of it to stand one on.
        const lawnW = Math.abs(lawnEdge(run, x) - run.kerb) - LAWN_WALK;
        if (lawnW > 1 && rng.chance(0.85)) {
          const z = run.kerb - LAWN_WALK - lawnW * rng.range(0.35, 0.65);
          plant(x + rng.range(-0.8, 0.8), z, { low: 2.8, high: 4.2 });
        }
      }
    }
  }
  const bendLawns = shape.bend ? bankRuns(-bendLandReach()).filter((run) => run.bend)
    .map((run) => ({ side: run.side, ring: bendLawn(run), uncut: bendLawn(run, null) })) : [];
  // On a stream of their own, so the bend plants nothing differently along the rest of the river.
  const bendRng = makeRng(4133);
  const groves = [];
  for (const { side, ring, uncut } of bendLawns) {
    // Drawn as if the loading bay were still lawn and the fog further off, and the ones those took dropped after, so the
    // rest stay where they were.
    const inside = (x, z) => insidePolygon(uncut, x, z);
    for (let n = 0, stood = 0; n < 400 && stood < BEND_TREES; n++) {
      const x = bendRng.range(shape.bend.x1 - 8, ringKerb());
      const z = side < 0 ? bendRng.range(-12, shape.bend.drop + 9.5) : bendRng.range(34, shape.bend.drop + 33.5);
      // Clear of the lawn's edge all round, which is what keeps a crown off the railing.
      if (![[0, 0], [1.4, 0], [-1.4, 0], [0, 1.4], [0, -1.4]].every(([a, b]) => inside(x + a, z + b))) continue;
      // Nor far into the clouds, where a crown stands out of them with no trunk under it.
      const c = grovePath();
      const t = Math.max(0, Math.min(1, ((x - c.ax) * (c.bx - c.ax) + (z - c.az) * (c.bz - c.az)) / ((c.bx - c.ax) ** 2 + (c.bz - c.az) ** 2)));
      if (Math.hypot(x - c.ax - t * (c.bx - c.ax), z - c.az - t * (c.bz - c.az)) > c.r + 6 && x < ringKerb() - 5) continue;
      if (groves.some((t) => Math.hypot(t[0] - x, t[1] - z) < 3)) continue;
      groves.push([x, z]);
      stood += 1;
      const lobes = plantedCrowns().length;
      const tree = treeParts(x, z, bendRng, { low: 2.8, high: 4.6 });
      if (edgeFogDist(x, z) > TREE_IN_FOG || [[0, 0], [1.4, 0], [-1.4, 0], [0, 1.4], [0, -1.4]].some(([a, b]) => !insidePolygon(ring, x + a, z + b))) {
        plantedCrowns().length = lobes;
        tree.forEach((part) => part.dispose());
      } else for (const part of tree) parts.push(stampEntry(part, x, z, 0));
    }
  }
  const dockX = shape.reaches[2].x0 + (shape.reaches[2].x1 - shape.reaches[2].x0) * 0.5;
  if (dockX < lineX(GRID_I) - halfRoadZ(GRID_I)) parts.push(...jetty(dockX, shoreAt(dockX).z0));

  const flatParts = parts.map((p) => (p.index ? p.toNonIndexed() : p));
  for (const p of flatParts) {
    for (const name of Object.keys(p.attributes)) if (!['position', 'normal', 'color', 'aMat', 'aEntry'].includes(name)) p.deleteAttribute(name);
    if (!p.attributes.aEntry) stampEntry(p, OFF_MAP, OFF_MAP, 0);
  }
  const mesh = new THREE.Mesh(mergeGeometries(fillMat(flatParts), false), patchProc(propMaterial({ smooth: true })));
  flatParts.forEach((p) => p.dispose());
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.name = 'river-sandbar';
  const lawns = bankRuns().filter((run) => run.side > 0).map((run) => {
    const b = { x0: run.road[0] + LAWN_WALK, x1: run.road[1] - LAWN_WALK, z0: run.kerb - 9, z1: run.kerb - LAWN_WALK };
    return { bounds: b, inside: (x, z) => x > b.x0 && x < b.x1 && z < run.kerb - roadEdgeDepth(run, LAWN_WALK, x) && z > lawnEdge(run, x) };
  });
  const isleLawn = {
    bounds: { x0: isle.x - isle.rx, x1: isle.x + isle.rx, z0: isle.z - isle.rz, z1: isle.z + isle.rz },
    inside: (x, z) => isleDepth(x, z) > 0.42 * isle.rz,
    y: () => WATER_Y + 0.68,
    root: PALETTE.sandbarGrass,
  };
  const bendGrass = bendLawns.map(({ side, ring }) => ({
    bounds: { x0: shape.bend.x1, x1: ringKerb(), z0: side < 0 ? -16 : 32, z1: side < 0 ? shape.bend.drop + 9.5 : bayPlan() ? bayPlan().z1 : shape.bend.drop + 31.5 },
    inside: (x, z) => insidePolygon(ring, x, z),
  }));
  return { mesh, isle, trunks, planted, grass: [...lawns, ...bendGrass, isleLawn] };
}
