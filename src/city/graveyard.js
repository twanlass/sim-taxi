import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bakeColor, hash01, propMaterial, stampEntry, unlitMaterial } from '../util/geo.js';
import { PALETTE, color, jitterColor } from '../palette.js';
import { KERB_H, PARK_EDGE } from './ground.js';
import { GRID_I, GRID_J, segmentKey } from './grid.js';
import { STATUE_PLAZA, statueParts, treeParts } from './props.js';
import { fillMat, patchProc } from './procmat.js';

// The city's graveyard: two blocks and the street between them behind an iron fence, with rows of
// headstones either side of a gravel path and a park statue. Scenery, on the
// skatepark's terms — nothing routes through it, nothing on it can be tapped, the fare loop has
// never heard of it.
//
// **A double block** (Tyler, 2026-10-13), built the way a park district is: two blocks side by
// side along X and the road that ran between them closed, so the lot is one wide green behind one fence
// (`planGraveyardPair`). The road has to be closed *before* the network is baked, so unlike the
// depot and the burger joint this is planned early in `createLayout`, right after the park
// districts — and **without a draw**, the pocket park's way, so planning it moves nothing else.
// `?graveyard=single` brings back the first cut: one block, chosen last (`chooseGraveyardBlock`).
// `?graveyard=classic` leaves the city without one.
//
// **Which way it faces is not a choice**, for the reason city/burgerjoint.js gives at length: the
// camera looks down the +X+Z diagonal and never rotates, so only a block's +X and +Z faces are ever
// in front of what stands on it. So the gate is in the +Z fence and every headstone faces +Z.

/**
 * `'double'` (the default), `'single'`, or `'classic'` for none — `?graveyard=` in the browser,
 * `GRAVEYARD=` for the headless tools.
 */
export const GRAVEYARD_MODE = (() => {
  const raw = typeof location !== 'undefined'
    ? new URLSearchParams(location.search).get('graveyard')
    : globalThis.process?.env?.GRAVEYARD;
  return raw === 'classic' || raw === 'single' ? raw : 'double';
})();
export const GRAVEYARD_ON = GRAVEYARD_MODE !== 'classic';
/**
 * The ground mist, off by default (Tyler, 2026-10-15: "Kill the graveyard fog for now");
 * `?gravemist=classic` (`GRAVEMIST=classic` headless) brings it back.
 */
export const GRAVE_MIST = typeof location !== 'undefined'
  ? new URLSearchParams(location.search).get('gravemist') === 'classic'
  : globalThis.process?.env?.GRAVEMIST === 'classic';
/**
 * The one big tree in the back corner, off by default (Tyler, 2026-10-17: "kill the creepy tree
 * it's not working"); `?gravetree=classic` (`GRAVETREE=classic` headless) brings it back.
 */
export const GRAVE_TREE = typeof location !== 'undefined'
  ? new URLSearchParams(location.search).get('gravetree') === 'classic'
  : globalThis.process?.env?.GRAVETREE === 'classic';

/**
 * What stands round the lot: `'wall'` (the default), `'railing'`, or `'classic'` —
 * `?fence=` in the browser, `FENCE=` for the headless tools.
 *
 * Classic is the first fence: 0.07 pickets on a 0.3 pitch, with 0.05 rails. At play zoom on a phone
 * (~15 device pixels to the unit at 2x) that is a one-pixel picket every 4.6 pixels and a rail under
 * a pixel thick, so MSAA has nothing to resolve but a stair and the run crawls whenever the camera
 * moves (Tyler, 2026-10-25). The wall drops the iron for a low stone wall with a coping, which has
 * nothing fine enough to alias; Tyler picked it over `'railing'`, the same railing at twice the
 * gauge and half the count, which still has a regular pattern a few pixels apart.
 */
export const FENCE_MODE = (() => {
  const raw = typeof location !== 'undefined'
    ? new URLSearchParams(location.search).get('fence')
    : globalThis.process?.env?.FENCE;
  return raw === 'classic' || raw === 'railing' ? raw : 'wall';
})();

/**
 * The wall comes apart (Tyler, 2026-12-22: "make the graveyard wall destructible. Let the taxi smash
 * through it breaking chunks of it"). Every pier-to-pier run is built as a row of short lengths
 * (`WALL_CHUNK`) in a mesh of its own (`createGraveyard`'s `wall`), each of them a box free driving
 * stops on (`breakables` in game/freedrive.js) until a hard enough hit knocks it out, the piers among
 * them. The gates, the statue and the headstones go over whole (`createStanding`).
 *
 * Before this the lot was one solid box to a free-driven taxi, by accident: the coping's top is 1.21
 * over the street against the 1.2 `FREE_SOLID_H` that decides what is a building, and the 3-unit
 * merge in `buildingBoxes` joined the four sides into one footprint. `?wallsmash=classic`
 * (`WALLSMASH=classic` headless) puts that back. Only the wall: the railings stay as they were.
 */
export const WALL_SMASH = FENCE_MODE === 'wall' && (typeof location !== 'undefined'
  ? new URLSearchParams(location.search).get('wallsmash') !== 'classic'
  : globalThis.process?.env?.WALLSMASH !== 'classic');

/** What ground.js lays the lawn at — the park's own level, since it is the park's own surface. */
export const GRAVE_GRASS_Y = KERB_H + 0.01;
/** Anything standing on the lawn starts a little under it, so no base ever shows a seam of sky. */
const FOOT = GRAVE_GRASS_Y - 0.03;

// --- The fence ----------------------------------------------------------------
// On the lawn's edge, a quarter unit in from where the walk stops. By default a low stone wall
// (`FENCE_MODE`); the railing modes put iron on a knee-high plinth instead, see-through so the
// fence hides nothing behind it — which the wall pays for with about 1.3 units of lawn.
const FENCE_IN = PARK_EDGE + 0.25;
const PLINTH_H = 0.28;
const PLINTH_W = 0.3;
const RAIL_H = 0.95;        // railing height above the plinth
const PICKET = 0.07;
const PICKET_PITCH = 0.3;
const PIER = 0.42;          // the stone piers at the corners and every few units along
const PIER_H = PLINTH_H + RAIL_H + 0.12;
// `?fence=railing`: every piece at least two device pixels across at play zoom, and the gaps
// between them wider than the bars. 0.6 pitch puts 11 pickets in a 6.4 run against classic's 22.
const RAILING = { picket: 0.14, pitch: 0.6, rail: 0.1, spikeR: 0.11, spikeH: 0.22 };
// The default wall: knee-to-waist-high stone with a coping over it. The camera looks down 33°, so a
// wall this tall hides about 1.3 units of lawn behind it — a stone's clearance and a little more.
const WALL_H = 0.78;
const WALL_W = 0.36;
const COPE_W = 0.46;
const COPE_H = 0.1;
// Wider than the coping, so a corner's two copings meet inside the pier and not on show.
const WALL_PIER = 0.56;
const WALL_PIER_H = WALL_H + COPE_H + 0.32;
// Was 3.2 until 2026-10-17: Tyler found the piers along the plinth read as more headstones from
// across the map, so there are half as many, in a warmer stone than the graves (`gravePier`).
const PIER_PITCH = 6.4;
/** The wall's measurements, for its rubble (game/wallbreak.js). */
export const WALL_DIMS = Object.freeze({ foot: FOOT, wallH: WALL_H, copeH: COPE_H, thick: WALL_W, copeW: COPE_W });
// One breakable length of wall (`WALL_SMASH`). A run is 5 to 6 units between piers, so 7 or 8 of
// these; the taxi's body is 2.2 across, so a square hit takes out three or four and the hole has a
// ragged length either side of it rather than one clean cut.
const WALL_CHUNK = 0.75;

// --- The gate -----------------------------------------------------------------
const GATE_HALF = 1.0;       // half the opening in the +Z fence
const GATE_PIER = 0.6;
const GATE_PIER_H = 1.9;
const ARCH_R = GATE_HALF + GATE_PIER / 2 - 0.12;
/** How far the leaves stand open, in radians from shut. */
const GATE_OPEN = 1.2;

// --- The rows -----------------------------------------------------------------
/** Half the gravel path's width. Exported for the probe's grass check. */
export const PATH_HALF = 0.65;
// Thinned 2026-10-13 (Tyler: "too many"): 1.2 x 1.55 with 18% gaps put 84-93 stones on the
// double lot, wall to wall. 1.7 x 2.1 with 30% gaps left lawn between them: 28-41 over ten cities.
// Halved 2026-10-17 (Tyler: "thin out the tombstones by half"): 2.4 x 2.8 with 35% gaps puts 13-21
// over the same ten (mean 18 against 37). Spacing does most of it so the rows stay evenly spread;
// 65% gaps on the old pitch got the same count by leaving whole stretches of a row empty.
const COL_PITCH = 2.4;
const ROW_PITCH = 2.8;
/** The share of grid slots left as lawn: a full grid reads as a car park. */
const GAP_CHANCE = 0.35;
/**
 * Headstones are modelled at life size against a 3.2-tall figure and then drawn this much bigger:
 * at life size a stone is four pixels at play zoom and the lot read as a fenced lawn with grit on it.
 */
const STONE_SCALE = 1.4;
const STONE_CLEAR = 0.55;    // from the fence and from the path
const TREE_CLEAR = 1.3;      // no stone inside a trunk's reach (`?gravetree=classic`)
/** The tree's height: past the top of the parks' 3.4–5.6, so it is the one big tree on the block. */
const TREE_H = 6.6;

// --- The mist -----------------------------------------------------------------
/** Mist puffs per single block's worth of lawn. */
const MIST_PUFFS = 9;
const BLOCK_AREA = 8.5 * 8.5;
/** Opacity at golden hour and at full dark — `update` mixes between them on the sun's power. */
const MIST_DAY = 0.07;
const MIST_NIGHT = 0.5;

function box(dx, dy, dz, x, base, z, col) {
  const geo = new THREE.BoxGeometry(dx, dy, dz);
  geo.translate(x, base + dy / 2, z);
  return bakeColor(geo, col);
}

function span(x0, x1, y0, y1, z0, z1, col) {
  return box(x1 - x0, y1 - y0, z1 - z0, (x0 + x1) / 2, y0, (z0 + z1) / 2, col);
}

/**
 * Where the graveyard goes, or `null`.
 *
 * Out of downtown, like the burger joint and for a stronger reason: a cemetery between the towers
 * is a hole in the skyline, and a low lot among tall neighbours is one the camera cannot see into.
 * Not touching the depot or the joint on any side, so the three landmarks spread out rather than
 * clumping into one district of specials. Each filter falls back to the pool it narrows.
 */
export function chooseGraveyardBlock(rng, blocks) {
  const special = blocks.filter((b) => b.type === 'garage' || b.type === 'burger');
  const touches = (b) => special.some((s) => Math.abs(s.bi - b.bi) <= 1 && Math.abs(s.bj - b.bj) <= 1);
  const candidates = blocks.filter((b) => b.type === 'built'
    && (b.districtId === null || b.districtId === undefined));
  if (!candidates.length) return null;

  const apart = candidates.filter((b) => !touches(b));
  const pool = apart.length ? apart : candidates;
  const quiet = pool.filter((b) => b.centrality <= 0.5);
  const inner = quiet.filter((b) => b.bi > 0 && b.bi < GRID_I - 1 && b.bj > 0 && b.bj < GRID_J - 1);
  return rng.pick(inner.length ? inner : quiet.length ? quiet : pool);
}

/**
 * Where the double graveyard goes: two blocks side by side along X, and the north-south road
 * between them closed.
 *
 * Side by side rather than stacked along Z because of which road it closes. A stacked pair closes an
 * east-west street, and an east-west side street is the scarce kind: it is what the U-turn's tip card
 * films on (`pickStreet` in game/uturnclip.js wants three straight open blocks, off the river), and
 * the north-south streets nearly all cross the river and never qualify. Stacked, 20 cities in 200
 * had no street to film; side by side it is 2 in 200, the same as with no graveyard. The lot comes
 * out wide, with its gate in the middle of the long +Z fence the camera faces and the path running
 * straight through to the matching gate at the back. Neither block may be water, a park or the
 * central park;
 * the road between them may not be a main street (a closed arterial breaks its green wave); and
 * both blocks are out of downtown, preferring off the outer ring. Each filter falls back to the
 * pool it narrows.
 *
 * **Without a draw**: which candidate wins is hashed off the park districts' positions, the way the
 * pocket park picks its block, so adding this to `createLayout` moves no park, tree or tower.
 *
 * @param o.taken        `(bi, bj) => boolean`, true for a block something else already claimed
 * @param o.isWater      `(bi, bj) => boolean`
 * @param o.arterialZ    the N-S main streets, by line i
 * @param o.centrality   `(bi, bj) => number`, 1 at the core
 * @param o.districts    the park districts, for the hash
 */
export function planGraveyardPair({ taken, isWater, arterialZ, centrality, districts }) {
  const pairs = [];
  for (let bi = 0; bi + 1 < GRID_I; bi++) {
    for (let bj = 0; bj < GRID_J; bj++) {
      const cells = [[bi, bj], [bi + 1, bj]];
      if (cells.some(([i, j]) => taken(i, j) || isWater(i, j))) continue;
      if (arterialZ.has(bi + 1)) continue;
      pairs.push({ cells, quiet: Math.max(...cells.map(([i, j]) => centrality(i, j))) });
    }
  }
  if (!pairs.length) return null;

  const quiet = pairs.filter((p) => p.quiet <= 0.5);
  const pool = quiet.length ? quiet : pairs;
  const inner = pool.filter((p) => p.cells.every(([i, j]) => i > 0 && i < GRID_I - 1 && j > 0 && j < GRID_J - 1));
  const from = inner.length ? inner : pool;
  const key = districts.reduce((sum, d, k) => sum + (k + 1) * ((d.hashAt ?? d.bounds).cx * 39.346 + (d.hashAt ?? d.bounds).cz * 11.135), 7.7);
  const frac = Math.abs(Math.sin(key) * 43758.5453) % 1;
  const pick = from[Math.min(from.length - 1, Math.floor(frac * from.length))];

  const [[bi, bj]] = pick.cells;
  return {
    cells: pick.cells,
    // The road between the pair, named by the two junctions at its ends — the district's own key.
    closed: segmentKey(bi + 1, bj, bi + 1, bj + 1),
  };
}

/** Every measurement the mesh is built from, off the block's own bounds. */
export function graveyardSite(block) {
  const { x0, x1, z0, z1, cx, cz } = block.bounds;
  const fence = { x0: x0 + FENCE_IN, x1: x1 - FENCE_IN, z0: z0 + FENCE_IN, z1: z1 - FENCE_IN };
  return {
    bi: block.bi,
    bj: block.bj,
    bounds: block.bounds,
    fence,
    gateX: cx,
    /** Where the shots aim: the middle of the lawn, taken flat off the ground. */
    focus: { x: cx, z: cz },
  };
}

// --- The fence ------------------------------------------------------------------

/**
 * The wall's two camera-facing sides as bare stretches between piers — the +Z run either side of
 * the gate and the +X run — for the graffiti (city/graffiti.js). Each is a face: its middle on the
 * wall's outer plane, its outward normal, its length clear of the piers, its height and its
 * coping's. Empty
 * unless the fence is the wall: a railing has nothing to paint on.
 */
export function wallFaces(site) {
  if (FENCE_MODE !== 'wall') return [];
  const { fence, gateX } = site;
  const gap = GATE_HALF + GATE_PIER / 2;
  const out = [];
  const runs = [
    [fence.x1, fence.z0, fence.x1, fence.z1, 1, 0],
    [fence.x0, fence.z1, gateX - gap, fence.z1, 0, 1],
    [gateX + gap, fence.z1, fence.x1, fence.z1, 0, 1],
  ];
  // The same split into pier-to-pier pieces as `fenceParts`, so a face never runs through a pier.
  for (const [ax, az, bx, bz, nx, nz] of runs) {
    const len = Math.hypot(bx - ax, bz - az);
    const n = Math.max(1, Math.round(len / PIER_PITCH));
    for (let k = 0; k < n; k++) {
      const u = (k + 0.5) / n;
      out.push({
        x: ax + (bx - ax) * u + nx * WALL_W / 2,
        z: az + (bz - az) * u + nz * WALL_W / 2,
        nx, nz, len: len / n - WALL_PIER - 0.2, y0: FOOT, h: WALL_H,
        // The coping on top, and how far it overhangs the face.
        cope: COPE_H, overhang: (COPE_W - WALL_W) / 2,
      });
    }
  }
  return out;
}

/**
 * One straight run of fence from (ax, az) to (bx, bz), axis-aligned. With `chunks` (the wall, under
 * `WALL_SMASH`) the run goes in as `WALL_CHUNK` lengths, each `{ wall, cope, ... }` with its own
 * collision box, rather than into `parts`. `out` is the run's outward normal, `[nx, nz]`.
 */
function fenceRun(ax, az, bx, bz, stone, iron, parts, cap, chunks = null, out = [0, 1]) {
  const alongX = az === bz;
  const len = alongX ? bx - ax : bz - az;
  const mid = (a, b) => (a + b) / 2;
  if (FENCE_MODE === 'wall' && chunks) {
    const n = Math.max(1, Math.round(Math.abs(len) / WALL_CHUNK));
    for (let k = 0; k < n; k++) {
      const a = alongX ? ax + (len * k) / n : az + (len * k) / n;
      const b = alongX ? ax + (len * (k + 1)) / n : az + (len * (k + 1)) / n;
      const l = Math.abs(b - a);
      const c = mid(a, b);
      const cx = alongX ? c : ax;
      const cz = alongX ? az : c;
      chunks.push({
        wall: alongX ? box(l, WALL_H, WALL_W, cx, FOOT, cz, stone) : box(WALL_W, WALL_H, l, cx, FOOT, cz, stone),
        cope: alongX ? box(l, COPE_H, COPE_W, cx, FOOT + WALL_H, cz, cap) : box(COPE_W, COPE_H, l, cx, FOOT + WALL_H, cz, cap),
        cx, cz, alongX,
        // The collision box: the coping's width, which is what the bumper meets.
        hx: alongX ? l / 2 : COPE_W / 2,
        hz: alongX ? COPE_W / 2 : l / 2,
        nx: out[0], nz: out[1],
      });
    }
    return;
  }
  if (FENCE_MODE === 'wall') {
    parts.push(alongX
      ? box(len, WALL_H, WALL_W, mid(ax, bx), FOOT, az, stone)
      : box(WALL_W, WALL_H, len, ax, FOOT, mid(az, bz), stone));
    parts.push(alongX
      ? box(len, COPE_H, COPE_W, mid(ax, bx), FOOT + WALL_H, az, cap)
      : box(COPE_W, COPE_H, len, ax, FOOT + WALL_H, mid(az, bz), cap));
    return;
  }
  const g = FENCE_MODE === 'classic'
    ? { picket: PICKET, pitch: PICKET_PITCH, rail: 0.05, spikeR: 0.06, spikeH: 0.16 }
    : RAILING;
  // The plinth.
  parts.push(alongX
    ? box(len, PLINTH_H + 0.03, PLINTH_W, mid(ax, bx), FOOT, az, stone)
    : box(PLINTH_W, PLINTH_H + 0.03, len, ax, FOOT, mid(az, bz), stone));
  // Two rails, one just under the spikes and one low.
  const top = FOOT + PLINTH_H + RAIL_H;
  for (const y of [top - 0.09 - g.rail, FOOT + PLINTH_H + 0.18]) {
    parts.push(alongX
      ? box(len, g.rail, g.rail, mid(ax, bx), y, az, iron)
      : box(g.rail, g.rail, len, ax, y, mid(az, bz), iron));
  }
  // The pickets, each with a spike on it.
  const n = Math.max(1, Math.round(len / g.pitch));
  for (let k = 0; k <= n; k++) {
    const u = k / n;
    const x = alongX ? ax + (bx - ax) * u : ax;
    const z = alongX ? az : az + (bz - az) * u;
    parts.push(box(g.picket, RAIL_H, g.picket, x, FOOT + PLINTH_H, z, iron));
    const spike = new THREE.ConeGeometry(g.spikeR, g.spikeH, 4);
    spike.rotateY(Math.PI / 4);
    spike.translate(x, top + g.spikeH / 2, z);
    parts.push(bakeColor(spike, iron));
  }
}

function pier(x, z, h, w, stone, cap, parts) {
  parts.push(box(w, h, w, x, FOOT, z, stone));
  parts.push(box(w + 0.12, 0.1, w + 0.12, x, FOOT + h, z, cap));
}

function fenceParts(site, rng, parts, chunks = null, gates = null) {
  const { fence, gateX } = site;
  const wall = FENCE_MODE === 'wall';
  const stone = jitterColor(color(wall ? 'graveWall' : 'gravePier'), rng, { l: 0.02 });
  const cap = color(wall ? 'graveWallCap' : 'gravePierCap');
  const iron = color('graveIron');
  const pierW = FENCE_MODE === 'wall' ? WALL_PIER : PIER;
  const pierH = FENCE_MODE === 'wall' ? WALL_PIER_H : PIER_H;
  // The gate's ironwork at the railing's gauge too, or the gates alone go on shimmering.
  const bar = FENCE_MODE === 'classic' ? 0.05 : 0.09;
  const bars = FENCE_MODE === 'classic' ? 4 : 3;

  // Each side as a list of runs between piers, both ends broken by a gate on the path's line, so
  // the path runs straight through the lot from one street to the other.
  const gap = GATE_HALF + GATE_PIER / 2;
  const runs = [
    [fence.x0, fence.z0, fence.x0, fence.z1],
    [fence.x1, fence.z0, fence.x1, fence.z1],
  ];
  for (const z of [fence.z0, fence.z1]) {
    runs.push([fence.x0, z, gateX - gap, z], [gateX + gap, z, fence.x1, z]);
  }
  for (const [ax, az, bx, bz] of runs) {
    const len = Math.hypot(bx - ax, bz - az);
    const n = Math.max(1, Math.round(len / PIER_PITCH));
    for (let k = 0; k < n; k++) {
      const u0 = k / n;
      const u1 = (k + 1) / n;
      // Outward: away from the lot's middle, across the run.
      const out = az === bz ? [0, Math.sign(az - (fence.z0 + fence.z1) / 2)] : [Math.sign(ax - (fence.x0 + fence.x1) / 2), 0];
      fenceRun(ax + (bx - ax) * u0, az + (bz - az) * u0, ax + (bx - ax) * u1, az + (bz - az) * u1,
        stone, iron, parts, cap, chunks, out);
      if (k > 0 && chunks) {
        // Under `WALL_SMASH` a pier along a run is a length of the wall like the others, so a hole
        // that reaches it takes it too: a car that breaks through beside one is not stopped dead by
        // the pier left standing in the hole. The corners' go the same way, below.
        const px = ax + (bx - ax) * u0;
        const pz = az + (bz - az) * u0;
        const both = [];
        pier(px, pz, pierH, pierW, stone, cap, both);
        const out = az === bz ? [0, Math.sign(az - (fence.z0 + fence.z1) / 2)] : [Math.sign(ax - (fence.x0 + fence.x1) / 2), 0];
        chunks.push({
          wall: both[0], cope: both[1], cx: px, cz: pz, alongX: az === bz,
          hx: pierW / 2 + 0.06, hz: pierW / 2 + 0.06, nx: out[0], nz: out[1], pier: true,
        });
      } else if (k > 0) pier(ax + (bx - ax) * u0, az + (bz - az) * u0, pierH, pierW, stone, cap, parts);
    }
  }
  for (const [x, z] of [[fence.x0, fence.z0], [fence.x1, fence.z0], [fence.x0, fence.z1], [fence.x1, fence.z1]]) {
    if (!chunks) { pier(x, z, pierH, pierW, stone, cap, parts); continue; }
    // A length of both its runs (`corner`), so it breaks as the piers along them do (Tyler, 2026-12-31: "do it", on the
    // four corners being the last of the wall to stop a taxi dead).
    const both = [];
    pier(x, z, pierH, pierW, stone, cap, both);
    chunks.push({
      wall: both[0], cope: both[1], cx: x, cz: z, alongX: true, hx: pierW / 2 + 0.06, hz: pierW / 2 + 0.06,
      nx: 0, nz: z === fence.z0 ? -1 : 1, pier: true, corner: true,
    });
  }

  // The gates, one at each end: two tall piers and an iron arch between them, with the leaves
  // standing open into the lot. `inward` is the way into the lot from that fence.
  // Under `WALL_SMASH` each gate goes into `gates` as `{ z, parts }`, to be knocked over whole
  // like a headstone (`createStanding`; Tyler, 2026-12-22: "treat the gates like headstones").
  const all = parts;
  for (const [z, inward] of [[fence.z1, -1], [fence.z0, 1]]) {
    let parts = all;
    if (gates) { parts = []; gates.push({ z, parts }); }
    for (const s of [-1, 1]) pier(gateX + s * gap, z, GATE_PIER_H, GATE_PIER, stone, cap, parts);
    // Half a torus is a ring three winds itself, so it cannot arrive inside out.
    const arch = new THREE.TorusGeometry(ARCH_R, bar, 4, 14, Math.PI);
    arch.translate(gateX, FOOT + GATE_PIER_H - 0.25, z);
    parts.push(bakeColor(arch, iron));
    // A little cross at the crown of the arch.
    const crown = FOOT + GATE_PIER_H - 0.25 + ARCH_R;
    parts.push(box(bar + 0.01, 0.42, bar + 0.01, gateX, crown, z, iron));
    parts.push(box(0.26, bar + 0.01, bar + 0.01, gateX, crown + 0.24, z, iron));

    // The leaves, built along +X from the hinge and turned so each points back across the opening
    // and swings `GATE_OPEN` of the way round into the lot. `rotateY(θ)` sends +X to (cos θ, −sin θ).
    for (const s of [-1, 1]) {
      const leaf = [];
      const w = GATE_HALF - 0.05;
      leaf.push(box(w, bar, bar, w / 2, 0.25, 0, iron));
      leaf.push(box(w, bar, bar, w / 2, 1.1, 0, iron));
      for (let k = 0; k <= bars; k++) leaf.push(box(bar, 1.2, bar, (w * k) / bars, 0.1, 0, iron));
      const g = mergeGeometries(leaf, false);
      leaf.forEach((p) => p.dispose());
      g.rotateY(Math.atan2(-inward * Math.sin(GATE_OPEN), -s * Math.cos(GATE_OPEN)));
      g.translate(gateX + s * GATE_HALF, FOOT, z);
      parts.push(g);
    }
  }
}

// --- The headstones -------------------------------------------------------------

/** One headstone at the origin, facing +Z, with the grave in front of it. */
function headstone(kind, rng) {
  const out = [];
  const stone = jitterColor(color(rng.chance(0.35) ? 'graveStoneDark' : 'graveStone'), rng, { l: 0.05 });
  const mound = jitterColor(color('graveMound'), rng, { l: 0.03 });

  if (kind === 'round') {
    const w = rng.range(0.5, 0.62);
    const h = rng.range(0.4, 0.55);
    out.push(box(w, h, 0.14, 0, 0, 0, stone));
    const top = new THREE.CylinderGeometry(w / 2, w / 2, 0.14, 8, 1, false, Math.PI / 2, Math.PI);
    top.rotateX(Math.PI / 2);
    top.translate(0, h, 0);
    out.push(bakeColor(top, stone));
  } else if (kind === 'cross') {
    out.push(box(0.4, 0.14, 0.24, 0, 0, 0, stone));
    out.push(box(0.13, 0.95, 0.12, 0, 0.14, 0, stone));
    out.push(box(0.5, 0.12, 0.12, 0, 0.7, 0, stone));
  } else if (kind === 'tablet') {
    const h = rng.range(0.5, 0.7);
    out.push(box(0.56, h, 0.16, 0, 0, 0, stone));
    out.push(box(0.64, 0.08, 0.2, 0, h, 0, stone));
  } else {
    // A little obelisk: a tapered four-sided shaft with a point on it.
    out.push(box(0.46, 0.2, 0.46, 0, 0, 0, stone));
    const shaft = new THREE.CylinderGeometry(0.13, 0.19, 1.25, 4);
    shaft.rotateY(Math.PI / 4);
    shaft.translate(0, 0.2 + 0.625, 0);
    out.push(bakeColor(shaft, stone));
    const tip = new THREE.ConeGeometry(0.13, 0.22, 4);
    tip.rotateY(Math.PI / 4);
    tip.translate(0, 0.2 + 1.25 + 0.11, 0);
    out.push(bakeColor(tip, stone));
  }
  const stoneGeo = mergeGeometries(out, false);
  out.forEach((p) => p.dispose());
  stoneGeo.scale(STONE_SCALE, STONE_SCALE, STONE_SCALE);
  // Old stones lean. A few of them, a little, about the base — the stone, not the grave.
  if (rng.chance(0.3)) stoneGeo.rotateZ(rng.jitter(0.16));
  if (rng.chance(0.2)) stoneGeo.rotateX(-rng.range(0.04, 0.14));
  // The grave in front of it, at its own size: low and dark, so a row reads as a row of plots and
  // not as a row of signs.
  const grave = box(0.72, 0.06, 1.0, 0, 0, 0.7, mound);
  const geo = mergeGeometries([stoneGeo, grave], false);
  stoneGeo.dispose();
  grave.dispose();
  return geo;
}

/**
 * `keepOut`: the tree and the statue, each `{ x, z, r? }` — no stone within `r` (TREE_CLEAR by
 * default). Each stone placed goes into `stones` as `{ x, z }`, for the grass to keep off.
 */
function headstoneParts(site, keepOut, rng, parts, stones, own = null) {
  const { fence, gateX } = site;
  const zFirst = fence.z0 + STONE_CLEAR + 0.2;
  const zLast = fence.z1 - STONE_CLEAR - 1.2;  // leave the grave in front of the last row room
  const rows = Math.max(1, Math.floor((zLast - zFirst) / ROW_PITCH) + 1);

  for (const side of [-1, 1]) {
    const inner = gateX + side * (PATH_HALF + STONE_CLEAR);
    const outer = side < 0 ? fence.x0 + STONE_CLEAR : fence.x1 - STONE_CLEAR;
    const width = Math.abs(outer - inner);
    const cols = Math.max(1, Math.floor(width / COL_PITCH) + 1);
    const pitch = cols > 1 ? width / (cols - 1) : 0;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (rng.chance(GAP_CHANCE)) continue;
        const x = inner + side * c * pitch + rng.jitter(0.08);
        const z = zFirst + r * ROW_PITCH + rng.jitter(0.06);
        if (keepOut.some((t) => Math.hypot(t.x - x, t.z - z) < (t.r ?? TREE_CLEAR))) continue;
        const roll = rng.next();
        const kind = roll < 0.45 ? 'round' : roll < 0.72 ? 'tablet' : roll < 0.92 ? 'cross' : 'obelisk';
        const geo = headstone(kind, rng);
        geo.rotateY(rng.jitter(0.06));
        geo.translate(x, FOOT, z);
        // Under `WALL_SMASH` each stone is a mesh range of its own (`own`), to be knocked down.
        if (own) own.push({ geo, x, z, r: STONE_REACH, floor: FOOT + STONE_STUMP, kind: 'stone' });
        else parts.push(geo);
        stones.push({ x, z });
      }
    }
  }
}

// --- The mist ---------------------------------------------------------------------

function createMist(site, rng) {
  const { fence } = site;
  const group = new THREE.Group();
  group.name = 'graveyard-mist';
  const cx = (fence.x0 + fence.x1) / 2;
  const cz = (fence.z0 + fence.z1) / 2;
  group.position.set(cx, GRAVE_GRASS_Y, cz);
  const material = unlitMaterial({
    color: color('graveMist'), transparent: true, opacity: MIST_DAY, depthWrite: false, fog: true,
  });
  const geo = new THREE.IcosahedronGeometry(1, 1);
  const hx = (fence.x1 - fence.x0) / 2 - 0.6;
  const hz = (fence.z1 - fence.z0) / 2 - 0.6;
  const puffs = [];
  const count = Math.round(MIST_PUFFS * Math.max(1, (4 * hx * hz) / BLOCK_AREA));
  for (let k = 0; k < count; k++) {
    const mesh = new THREE.Mesh(geo, material);
    mesh.name = `graveyard-mist-puff-${k}`;   // named for the native port, which poses it (docs/native.md)
    const s = rng.range(1.0, 1.7);
    mesh.scale.set(s * rng.range(1.2, 1.6), 0.22, s);
    mesh.renderOrder = 2;
    group.add(mesh);
    puffs.push({
      mesh,
      x: rng.range(-hx, hx),
      z: rng.range(-hz, hz),
      vx: rng.range(0.12, 0.25) * (rng.chance(0.5) ? 1 : -1),
      phase: rng.range(0, Math.PI * 2),
    });
  }
  // What the native port's bake reads (tools/ambientstate/signs.mjs): the drift's own constants.
  group.userData.mist = { hx, puffs };
  let time = 0;
  const place = () => {
    for (const p of puffs) {
      // Drift along X and wrap, bobbing a little: the lot is small enough that a puff leaving one
      // side is never in shot when it comes back in the other.
      let x = p.x + p.vx * time;
      x = ((x + hx) % (2 * hx) + 2 * hx) % (2 * hx) - hx;
      p.mesh.position.set(x, 0.18 + 0.05 * Math.sin(time * 0.6 + p.phase), p.z);
    }
  };
  place();
  return {
    group,
    material,
    update(dt, dark) {
      time += dt;
      place();
      material.opacity = MIST_DAY + (MIST_NIGHT - MIST_DAY) * dark;
    },
  };
}

// --- The grass --------------------------------------------------------------------

/** Tufts here come up to this fraction of a park's: tall enough to read, short of a stone's face. */
const GRASS_HEIGHT = 0.75;
// What a stone keeps clear round itself, in its own (unturned) frame: half the widest stone, and
// from just behind it to the far end of its grave mound. The front reach matters most — a tuft
// standing on the grave is between the camera and the stone's face.
const STONE_GRASS_HALF = 0.5;
const STONE_GRASS_BACK = 0.35;
const STONE_GRASS_FRONT = 1.35;

/**
 * The lawn inside the fence, as `planEdgeGrass` takes it: off the plinth, the gravel path, the open
 * gate leaves, the tree's trunk, the statue's square, and each stone and the grave in front of it.
 * `reach` is half a card's width, and is spent whole on each axis: turned the full 0.6 off the
 * view, a card runs within 11° of a grid axis (`scatter`, city/grass.js).
 */
export function graveGrassArea(site, { tree, statue, stones }) {
  const { fence, gateX } = site;
  const edge = (FENCE_MODE === 'wall' ? COPE_W : PLINTH_W) / 2 + 0.1;
  const inX0 = fence.x0 + edge;
  const inX1 = fence.x1 - edge;
  const inZ0 = fence.z0 + edge;
  const inZ1 = fence.z1 - edge;
  return {
    bounds: { x0: inX0, x1: inX1, z0: inZ0, z1: inZ1 },
    inside: (x, z) => x > inX0 && x < inX1 && z > inZ0 && z < inZ1,
    height: GRASS_HEIGHT,
    root: PALETTE.graveGrass,
    blocked(x, z, reach) {
      const r = reach;
      const dx = Math.abs(x - gateX);
      if (dx < PATH_HALF + 0.1 + r) return true;
      // The leaves swing GATE_OPEN into the lot off hinges GATE_HALF either side of the path.
      if (dx < GATE_HALF + GATE_PIER + r && (z - fence.z0 < GATE_HALF + r || fence.z1 - z < GATE_HALF + r)) return true;
      if (tree && Math.hypot(x - tree.x, z - tree.z) < 0.5 + r) return true;
      if (Math.abs(x - statue.x) < STATUE_PLAZA / 2 + r && Math.abs(z - statue.z) < STATUE_PLAZA / 2 + r) return true;
      return stones.some((s) => Math.abs(x - s.x) < STONE_GRASS_HALF + r
        && z - s.z > -STONE_GRASS_BACK - r && z - s.z < STONE_GRASS_FRONT + r);
    },
  };
}

// --- The whole lot ----------------------------------------------------------------

/** What the model workshop finds this landmark by (src/workshop/catalog.js, `LANDMARKS`). */
// `glow`: what blooms, at which kind (game/bloom.js) — read by main.js and the bench alike.
export const LANDMARK = {
  id: 'graveyard', label: 'Graveyard', create: createGraveyard, glow: (g) => [[g.glow, 'window']],
};

export function createGraveyard(block, rng) {
  const site = graveyardSite(block);
  const { fence, gateX } = site;
  const parts = [];

  // The gravel path, gate to gate. A slab rather than paint: its top is 0.03 over the lawn, so it
  // is never coplanar with it.
  parts.push(span(gateX - PATH_HALF, gateX + PATH_HALF, FOOT, GRAVE_GRASS_Y + 0.03,
    fence.z0 - 0.1, fence.z1 + 0.1, jitterColor(color('gravePath'), rng, { l: 0.02 })));

  const chunks = WALL_SMASH ? [] : null;
  const gates = WALL_SMASH ? [] : null;
  fenceParts(site, rng, parts, chunks, gates);

  // One big tree, the parks' own (`treeParts`, props.js) at the top of their size and past it, in
  // the back corner on the −X side of the path so its crown stands behind the stones rather than
  // over them. Its crown is the one thing here that isn't the parks' palette: a dark plum, so it
  // reads as the graveyard's tree and not as a park tree that wandered in.
  // Off by default since 2026-10-17; `?gravetree=classic`.
  const tree = { x: fence.x0 + 1.6, z: fence.z0 + 1.6 };
  if (GRAVE_TREE) parts.push(...treeParts(tree.x, tree.z, rng, { height: TREE_H, trunk: 0.5, canopy: PALETTE.graveTree }));

  // A park statue (Tyler, 2026-10-13: "a little more asymmetric appeal"), the parks' own model with
  // its paved square, out in the lawn of the −X block in front of the tree. Off the middle of its
  // half on purpose: centred, it would only have made the lot more symmetrical.
  const statue = {
    x: fence.x0 + (gateX - PATH_HALF - fence.x0) * 0.4,
    z: (fence.z0 + fence.z1) / 2 + 0.6,
    // Clear of the whole plaza, corner to corner, and a stone's width past it.
    r: STATUE_PLAZA / 2 * Math.SQRT2 + 0.4,
  };
  const statueGeo = statueParts(statue.x, statue.z, GRAVE_GRASS_Y, rng);
  // Under `WALL_SMASH` the statue and every headstone go over when the taxi drives into them
  // (Tyler, 2026-12-22: "make the headstones and statue destructible too ... no impact to speed or
  // damage (like mailboxes and hotdog carts)"): each is a range of `standing`, its own mesh. The
  // statue's plaza (its first part) stays in the shell.
  const standing = WALL_SMASH ? [] : null;
  if (standing) {
    parts.push(statueGeo[0]);
    standing.push({ geo: mergeGeometries(statueGeo.slice(1), false), x: statue.x, z: statue.z, r: STATUE_REACH,
      floor: GRAVE_GRASS_Y + STATUE_STUMP, kind: 'statue' });
    statueGeo.slice(1).forEach((g) => g.dispose());
  } else parts.push(...statueGeo);

  const stones = [];
  headstoneParts(site, GRAVE_TREE ? [tree, statue] : [statue], rng, parts, stones, standing);

  // The lanterns' iron caps and points, on both gates; the lit glass under them is `glow` below.
  for (const z of [fence.z0, fence.z1]) {
    const into = gates ? gates.find((g) => g.z === z).parts : parts;
    for (const sx of [-1, 1]) {
      const x = gateX + sx * (GATE_HALF + GATE_PIER / 2);
      const y = FOOT + GATE_PIER_H + 0.1;
      into.push(box(0.28, 0.06, 0.28, x, y + 0.26, z, color('graveIron')));
      const point = new THREE.ConeGeometry(0.16, 0.16, 4);
      point.rotateY(Math.PI / 4);
      point.translate(x, y + 0.32 + 0.08, z);
      into.push(bakeColor(point, color('graveIron')));
    }
  }
  // Each gate, piers, arch, leaves and lantern caps, as one thing that goes over. Its lanterns' glass
  // is in `glow`, and goes with it (`glowRange`, below).
  if (gates) {
    for (const g of gates) {
      standing.push({ geo: mergeGeometries(g.parts, false), x: gateX, z: g.z, r: GATE_REACH,
        floor: FOOT + GATE_STUMP, kind: 'gate' });
      g.parts.forEach((p) => p.dispose());
    }
  }

  // One anchor for the lot, so the whole graveyard comes up out of the ground as one object.
  const anchorX = block.bounds.cx;
  const anchorZ = block.bounds.cz;
  const rand = hash01(anchorX, anchorZ);
  const stampAll = (geo) => stampEntry(geo, anchorX, anchorZ, rand);

  parts.forEach(stampAll);
  // Smooth for the tree's crown under `?gravetree=classic`, which is how every tree in the city is
  // lit (see `treeParts`); the stones and the ironwork still light off their own face normals.
  // `fillMat` for the crown's foliage stamp (`treeParts`); patched so it draws under `?matprops=classic`.
  const shell = new THREE.Mesh(mergeGeometries(fillMat(parts), false), patchProc(propMaterial({ smooth: true })));
  parts.forEach((p) => p.dispose());
  shell.castShadow = true;
  shell.receiveShadow = true;
  shell.name = 'graveyard';

  // The two lanterns on the gate piers: unlit, for the reason the burger joint's windows are —
  // they are lights, and a pale box in its own shadow reads as grey paint.
  const glowParts = [];
  let glowAt = 0;
  for (const z of [fence.z0, fence.z1]) {
    const gate = standing?.find((e) => e.kind === 'gate' && e.z === z);
    if (gate) gate.glowRange = [glowAt, 0];
    for (const s of [-1, 1]) {
      const x = gateX + s * (GATE_HALF + GATE_PIER / 2);
      const y = FOOT + GATE_PIER_H + 0.1;
      const lamp = box(0.2, 0.26, 0.2, x, y, z, color('graveLantern'));
      glowParts.push(lamp);
      glowAt += lamp.attributes.position.count;
      if (gate) gate.glowRange[1] += lamp.attributes.position.count;
    }
  }
  glowParts.forEach(stampAll);
  const glow = new THREE.Mesh(mergeGeometries(glowParts, false), unlitMaterial({ vertexColors: true }));
  glowParts.forEach((p) => p.dispose());
  glow.name = 'graveyard-glow';

  const wall = chunks ? createWall(chunks, shell.material, stampAll) : null;
  const markers = standing ? createStanding(standing, shell.material, stampAll, glow) : null;

  // Built either way so the stream behind it does not move; only drawn under `?gravemist=classic`.
  // Switched off on the material, not the group: the entrance wave sets the group's `visible`.
  const mist = createMist(site, rng);
  mist.material.visible = GRAVE_MIST;

  const group = new THREE.Group();
  group.name = 'graveyard-root';
  group.add(shell, glow, mist.group);
  if (wall) group.add(wall.mesh);
  if (markers) group.add(markers.mesh);

  return {
    site,
    group,
    /** The lawn as `city/grass.js` scatters tufts over it. */
    grass: graveGrassArea(site, { tree: GRAVE_TREE ? tree : null, statue, stones }),
    /** Every headstone's foot, `{ x, z }` — the grave runs +Z of it. */
    stones,
    shell,
    glow,
    /** Advance the mist. `dark` is 0 in daylight and 1 at full night. */
    update(dt, dark = 0) {
      mist.update(dt, dark);
    },
    /**
     * The breakable wall (`WALL_SMASH`), or null: its chunks, `smash` and `restore` — see
     * `createWall`.
     */
    wall,
    /**
     * The headstones and the statue, knocked down by a car driven into them (`WALL_SMASH`), or
     * null — see `createStanding`.
     */
    markers,
    /** The stamped meshes, for the entrance wave, the AO prepass and the sightline field. */
    meshes: [shell, glow, ...(wall ? [wall.mesh] : []), ...(markers ? [markers.mesh] : [])],
    /** The mist moves, so the wave grows its group on the CPU instead. */
    entryObject: { object: mist.group, x: anchorX, z: anchorZ, rand },
    entrySite: {
      x: anchorX,
      z: anchorZ,
      r: Math.max(fence.x1 - fence.x0, fence.z1 - fence.z0) / 2,
      rand,
    },
  };
}

// --- The breakable wall -----------------------------------------------------------------------
//
// One mesh for every length of wall, merged in order, with each length's vertex range written
// down — so knocking one out is a write into the position buffer and not a mesh, a draw call or a
// shader of its own. A broken length is folded to a point under the lawn; one left standing beside
// the hole is cut down to a ragged stump with its coping gone. Both are put back from a copy of the
// positions as built. In world coordinates like everything else here, so the entrance wave
// (`stampEntry`) grows it with the rest of the lot.

/** How far past the body's circle the hole reaches either side, so the flanks clear it. */
const HOLE_MARGIN = 0.3;
/** The widest hole one hit makes, either side of the car's line: a glance along the wall stops here. */
const HOLE_MAX = 3;
/** A stump beside the hole keeps this share of the wall's height, at random... */
const STUMP = [0.3, 0.7];
/** ...falling away this much more toward the hole, so its top is a break rather than a step. */
const STUMP_SLOPE = 0.25;

function createWall(chunks, material, stamp) {
  const geos = [];
  let at = 0;
  for (const c of chunks) {
    stamp(c.wall);
    stamp(c.cope);
    c.wallRange = [at, c.wall.attributes.position.count];
    at += c.wall.attributes.position.count;
    c.copeRange = [at, c.cope.attributes.position.count];
    at += c.cope.attributes.position.count;
    geos.push(c.wall, c.cope);
  }
  const mesh = new THREE.Mesh(mergeGeometries(fillMat(geos), false), material);
  geos.forEach((g) => g.dispose());
  for (const c of chunks) { delete c.wall; delete c.cope; c.alive = true; c.stump = false; }
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.name = 'graveyard-wall';
  const pos = mesh.geometry.attributes.position;
  const built = pos.array.slice();

  const bounds = {
    x0: Math.min(...chunks.map((c) => c.cx - c.hx)), x1: Math.max(...chunks.map((c) => c.cx + c.hx)),
    z0: Math.min(...chunks.map((c) => c.cz - c.hz)), z1: Math.max(...chunks.map((c) => c.cz + c.hz)),
  };

  function fold([start, count], c) {
    for (let v = start; v < start + count; v++) pos.setXYZ(v, c.cx, FOOT - 0.2, c.cz);
  }
  /** Cut `c` down to a stump, its top falling away toward `side` (+1 or -1 along the run). */
  function stump(c, side, rand) {
    const keep = STUMP[0] + rand * (STUMP[1] - STUMP[0]);
    const [start, count] = c.wallRange;
    for (let v = start; v < start + count; v++) {
      if (pos.getY(v) <= FOOT + 0.01) continue;
      const u = c.alongX ? pos.getX(v) - c.cx : pos.getZ(v) - c.cz;
      const half = c.alongX ? c.hx : c.hz;
      const f = Math.max(0.15, keep - STUMP_SLOPE * (u * side) / half);
      pos.setY(v, FOOT + WALL_H * f);
    }
    fold(c.copeRange, c);
    c.stump = true;
  }

  return {
    mesh,
    chunks,
    bounds,
    /**
     * Knock a hole in the wall at the length `hit` (one of `chunks`), for a body of radius `r` at
     * (x, z) going (dx, dz) (a unit vector). Every length on that run within the body's reach
     * along the wall goes, and the one standing either side of the hole is cut to a stump. Answers
     * the lengths knocked out, for the debris: `[{ cx, cz, alongX, len, nx, nz }]`.
     */
    smash(hit, { x, z, dx = 0, dz = 0, r = 1.1 }) {
      const out = [];
      // A corner's pier stands at the end of two runs, so a hit on one opens both: a car cutting the corner would
      // otherwise break through it and meet the other wall's end a frame later, and pay for that as well.
      for (const alongX of hit.corner ? [true, false] : [hit.alongX]) {
        const along = alongX ? Math.abs(dx) : Math.abs(dz);
        const square = Math.max(0.35, Math.sqrt(Math.max(0, 1 - along * along)));
        const reach = Math.min(HOLE_MAX, (r + HOLE_MARGIN) / square);
        const line = alongX ? hit.cz : hit.cx;
        const at = (c) => (alongX ? c.cx : c.cz);
        let u0 = alongX ? x : z;
        // Off a corner the car meets the wall a body's width before it crosses it, so that hole is round where it will
        // cross: round where it was, a 45 degree cut took five hits to get through.
        if (hit.corner) {
          const [to, over] = alongX ? [dx, dz] : [dz, dx];
          u0 = Math.abs(over) < 0.35 ? at(hit) : u0 + (to * (line - (alongX ? z : x))) / over;
        }
        const half = (c) => (alongX ? c.hx : c.hz);
        const run = chunks.filter((c) => (c.corner || c.alongX === alongX) && Math.abs((alongX ? c.cz : c.cx) - line) < 1e-3)
          .sort((a, b) => at(a) - at(b));
        // The hit length goes whatever the arithmetic says: it is the one the bumper is on.
        let went = hit.corner;
        for (const c of run) {
          if (!c.alive) continue;
          if (c !== hit && Math.abs(at(c) - u0) > reach + half(c) * 0.4) continue;
          c.alive = false;
          went = true;
          fold(c.wallRange, c);
          fold(c.copeRange, c);
          out.push({ cx: c.cx, cz: c.cz, alongX, len: half(c) * 2, nx: c.nx, nz: c.nz, stump: c.stump });
        }
        // The stumps: the nearest length still standing either side of what went. On the same run
        // only, and never a corner's pier, which stands whole until it is knocked out.
        if (!went) continue;
        const gone = run.filter((c) => !c.alive);
        const lo = Math.min(...gone.map(at));
        const hi = Math.max(...gone.map(at));
        const below = run.filter((c) => c.alive && at(c) < lo).pop();
        const above = run.find((c) => c.alive && at(c) > hi);
        if (below && !below.stump && !below.corner) stump(below, 1, hash01(below.cx * 3.1, below.cz * 1.7));
        if (above && !above.stump && !above.corner) stump(above, -1, hash01(above.cx * 1.3, above.cz * 2.9));
      }
      pos.needsUpdate = true;
      return out;
    },
    /** The wall as it was built, every length standing. */
    restore() {
      pos.array.set(built);
      pos.needsUpdate = true;
      for (const c of chunks) { c.alive = true; c.stump = false; }
    },
  };
}

// --- The headstones and the statue, knocked down ------------------------------------------------
//
// Scenery the car goes through, the way it goes through a post box (game/streetprops.js): no
// slowing, no damage. What it leaves is a stump — every vertex above `floor` brought down to it, so
// a headstone is cut off a hand's height up over its grave and the statue down to its plinth's
// base — and the stone it was, thrown on as rubble by whoever calls `knock` (main.js).

/** A headstone's reach, half its width at STONE_SCALE: ~0.4. */
const STONE_REACH = 0.4;
/** What is left of one: this much of it over the lawn. Above the grave's 0.06. */
const STONE_STUMP = 0.1;
/** The statue's plinth, 1.5 across at its base. */
const STATUE_REACH = 0.75;
/** The statue is cut down to its plinth's base step. */
const STATUE_STUMP = 0.27;
/** A gate: its two piers 2.6 apart, so the whole opening and a pier's width either side. */
const GATE_REACH = 1.3;
/** What is left of one: the piers' foot, and the iron lying flat on the lawn. */
const GATE_STUMP = 0.3;

function createStanding(list, material, stamp, glow = null) {
  const geos = [];
  let at = 0;
  for (const s of list) {
    stamp(s.geo);
    s.range = [at, s.geo.attributes.position.count];
    at += s.range[1];
    geos.push(s.geo);
  }
  const mesh = new THREE.Mesh(mergeGeometries(fillMat(geos), false), material);
  geos.forEach((g) => g.dispose());
  for (const s of list) { delete s.geo; s.down = false; }
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.name = 'graveyard-stones';
  const pos = mesh.geometry.attributes.position;
  const built = pos.array.slice();
  const glowPos = glow?.geometry.attributes.position;
  const glowBuilt = glowPos?.array.slice();
  // How tall each was: its rubble is sized off it.
  for (const s of list) {
    let top = s.floor;
    for (let v = s.range[0]; v < s.range[0] + s.range[1]; v++) top = Math.max(top, pos.getY(v));
    s.height = top - s.floor;
  }
  return {
    mesh,
    list,
    /**
     * Knock down everything standing that the drawn taxi at (x, z), facing (fx, fz), overlaps —
     * `halfLen` along and `halfW` across, each with the marker's own reach. Answers what went.
     */
    knock({ x, z, fx, fz, halfLen, halfW }) {
      const out = [];
      for (const s of list) {
        if (s.down) continue;
        const dx = s.x - x;
        const dz = s.z - z;
        if (Math.abs(dx * fx + dz * fz) >= halfLen + s.r || Math.abs(dx * fz - dz * fx) >= halfW + s.r) continue;
        s.down = true;
        for (let v = s.range[0]; v < s.range[0] + s.range[1]; v++) {
          if (pos.getY(v) > s.floor) pos.setY(v, s.floor);
        }
        // A gate's lanterns: folded under the lawn, lit glass having no stump to be.
        if (s.glowRange && glowPos) {
          for (let v = s.glowRange[0]; v < s.glowRange[0] + s.glowRange[1]; v++) glowPos.setXYZ(v, s.x, FOOT - 0.2, s.z);
          glowPos.needsUpdate = true;
        }
        out.push(s);
      }
      if (out.length) pos.needsUpdate = true;
      return out;
    },
    /** Everything standing again. */
    restore() {
      pos.array.set(built);
      pos.needsUpdate = true;
      if (glowPos) { glowPos.array.set(glowBuilt); glowPos.needsUpdate = true; }
      for (const s of list) s.down = false;
    },
  };
}
