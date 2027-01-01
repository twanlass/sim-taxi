import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bakeColor, propMaterial } from '../util/geo.js';
import { PALETTE, color, jitterColor } from '../palette.js';
import { centralParkGround } from './centralpark.js';
import { ownsPlatform, yJunctionDashes, yJunctionGround, yJunctionSeed } from './yjunction.js';
import { cityNetwork } from './roadnet.js';
import { paveWalk } from './walkslabs.js';
import { makeRng } from '../util/rng.js';
import { MAT, fillMat, groundMat, patchProc } from './procmat.js';
import { MARKINGS_CLASSIC, keepClearBox, streetMarkings, wornPaint } from './markings.js';
import {
  GRID_I, GRID_J, ROAD_W, HALF_ROAD, SPAN_X, SPAN_Z, lineX, lineZ,
  isUnsignalised, isSegmentClosed, halfRoadX, halfRoadZ, isArterialX, isArterialZ,
  isRiverGap, riverRoadKerbs, riverRow, BANK_LAND, BANK_CORNER, isBentSegment, isBendEnd, medianRuns, MEDIAN_W, SLAB_MARGIN, coastWest, coastEast,
  SIDEWALK_EXTRA, PARK_WALK, riverBend, bendLand, edgeLots, layBy, northReach,
} from './grid.js';
import {
  harborPiers, islandHalf, seaStartX, coastArcStart, coastArcZ, SEA_BLEND, southShore, onShoreline,
  parkShore,
} from './harborplan.js';

const KERB_H = 0.35;
const MARK_Y = 0.02;

/** Flat quad lying on the road surface — cheaper than a box for paint markings. */
function paint(w, d, x, z, col, y = MARK_Y) {
  const geo = new THREE.PlaneGeometry(w, d);
  geo.rotateX(-Math.PI / 2);
  geo.translate(x, y, z);
  return bakeColor(geo, col);
}

// Kerb corners round off rather than meeting at a sharp right angle. The radius stays small: a
// building's footprint sets back only 0.85 units from the block edge (`INSET` in buildings.js),
// so anything larger would round the sidewalk straight into a building corner.
const CURB_RADIUS = 0.6;
const CURB_SEGMENTS = 8;

/** A rectangle with rounded corners, centred on the origin. `notch` is `{ x, y0, y1 }`, cut in from its +x side as far as `x`. */
function roundedRectShape(w, d, radius, notch = null) {
  const hw = w / 2;
  const hd = d / 2;
  const shape = new THREE.Shape();
  shape.moveTo(-hw + radius, -hd);
  shape.lineTo(hw - radius, -hd);
  shape.absarc(hw - radius, -hd + radius, radius, -Math.PI / 2, 0, false);
  if (notch) for (const [x, y] of [[hw, notch.y0], [notch.x, notch.y0], [notch.x, notch.y1], [hw, notch.y1]]) shape.lineTo(x, y);
  shape.lineTo(hw, hd - radius);
  shape.absarc(hw - radius, hd - radius, radius, 0, Math.PI / 2, false);
  shape.lineTo(-hw + radius, hd);
  shape.absarc(-hw + radius, hd - radius, radius, Math.PI / 2, Math.PI, false);
  shape.lineTo(-hw, -hd + radius);
  shape.absarc(-hw + radius, -hd + radius, radius, Math.PI, Math.PI * 1.5, false);
  return shape;
}

/** A lot's `pit` as a notch in its platform, which is laid flat about (x, z). */
const notchFor = (pit, x, z) => ({ x: pit.x0 - x, y0: z - pit.z1, y1: z - pit.z0 });

/** A kerb block: a rounded-corner rectangle in plan, extruded up to height h. */
function curbBox(w, h, d, x, y, z, col, radius = CURB_RADIUS, pit = null) {
  const geo = new THREE.ExtrudeGeometry(roundedRectShape(w, d, radius, pit && notchFor(pit, x, z)), {
    depth: h, bevelEnabled: false, curveSegments: CURB_SEGMENTS,
  });
  geo.rotateX(-Math.PI / 2);
  geo.translate(x, y, z);
  return bakeColor(geo, col);
}

// The sidewalk surface sits 0.15 in from the kerb's own edge (see the `- 0.3` below), so its
// corners are rounded to a slightly tighter radius to stay concentric with the kerb beneath it.
export const PAVE_INSET = 0.15;
/** Kerb rim to wall on a built block: the 0.85 a building sets back (`INSET` in buildings.js) and the extra. */
export const BUILT_WALK = 0.85 + SIDEWALK_EXTRA - PAVE_INSET;
const PAVE_RADIUS = CURB_RADIUS - PAVE_INSET;

/** The flat sidewalk surface on top of a kerb block, rounded to match its corners. */
function roundedPaint(w, d, x, z, col, y, radius = PAVE_RADIUS, pit = null) {
  const geo = new THREE.ShapeGeometry(roundedRectShape(w, d, radius, pit && notchFor(pit, x, z)), CURB_SEGMENTS);
  geo.rotateX(-Math.PI / 2);
  geo.translate(x, y, z);
  return bakeColor(geo, col);
}

// --- The walk round a park -------------------------------------------------
//
// A park's green does not run to the street. Every built block presents a pale sidewalk to the
// road, and a park laid as bare grass to the kerb line was the one block in the city with no
// frontage at all: the 0.15 of kerb the block's own platform leaves showing is ~1px at play zoom
// (1 world unit ≈ 7.7px), so against grass the edge simply vanished and the green read as a rug
// dropped on the asphalt rather than as a block with a kerb like its neighbours.
//
// `PARK_WALK` (city/grid.js) is 1.6. It was 1.0, ~8px at play zoom, until the block people came: one
// body wide, and the narrowest walk in the city.

// How far the grass sits inside the block's own bounds — the kerb's 0.15 plus the walk. Exported
// because the flock walks on the grass and the trees are planted in it, and both used to derive
// their margin from the bare 0.15.
export const PARK_EDGE = PAVE_INSET + PARK_WALK;

// The lawn's own corner radius. Not the walk's radius minus the band: offsetting a rounded
// rectangle inward by more than its corner radius can't stay concentric, so the width of the band
// at the diagonal is whatever the two radii and the corner offset make it. Measured across the
// candidates — 0.9 → 0.70 units at the corner, 1.4 → 0.91, 1.6 → 0.99 — and 1.4 is the roundest
// lawn that still reads as a lawn while holding the band within a tenth of its width on the straights (measured at 1.0).
// Exported, with `onLawn` below, for `grass.js` and the court's boom box (`planBoombox`), which keep
// their tufts and their footprint inside the same arcs.
export const GRASS_RADIUS = 1.4;

/** Is `(x, z)` at least `m` inside a plot's lawn, rounded corners included? */
export function onLawn(bounds, x, z, m) {
  const x0 = bounds.x0 + PARK_EDGE + m;
  const x1 = bounds.x1 - PARK_EDGE - m;
  const z0 = bounds.z0 + PARK_EDGE + m;
  const z1 = bounds.z1 - PARK_EDGE - m;
  if (x < x0 || x > x1 || z < z0 || z > z1) return false;
  // The corner arcs, shrunk by the same margin as the straights.
  const r = Math.max(GRASS_RADIUS - m, 0);
  const cx = Math.min(Math.max(x, x0 + r), x1 - r);
  const cz = Math.min(Math.max(z, z0 + r), z1 - r);
  return Math.hypot(x - cx, z - cz) <= r;
}

/**
 * A park's ground: the paved walk and the grass inside it, as two flat surfaces at one height.
 *
 * The walk is the sidewalk shape with the lawn **cut out of it** rather than the lawn laid on top:
 * two coplanar opaque surfaces would need separating in y and would pay for the overlap twice, and
 * every block in the city is one merged mesh precisely so that none of it costs more than it must.
 */
function parkSurface(w, d, x, z, walkCol, grassCol, y) {
  const walk = roundedRectShape(w, d, PAVE_RADIUS);
  walk.holes.push(roundedRectShape(w - PARK_WALK * 2, d - PARK_WALK * 2, GRASS_RADIUS));

  const paved = new THREE.ShapeGeometry(walk, CURB_SEGMENTS);
  paved.rotateX(-Math.PI / 2);
  paved.translate(x, y, z);

  const grass = new THREE.ShapeGeometry(
    roundedRectShape(w - PARK_WALK * 2, d - PARK_WALK * 2, GRASS_RADIUS), CURB_SEGMENTS,
  );
  grass.rotateX(-Math.PI / 2);
  grass.translate(x, y, z);

  const rect = { x0: x - w / 2, x1: x + w / 2, z0: z - d / 2, z1: z + d / 2 };
  return [paveWalk(bakeColor(paved, walkCol), rect, PARK_WALK), groundMat(bakeColor(grass, grassCol), MAT.LAWN)];
}

// How much of the median island's kerb shows around its grass. It used to be the same 0.15 every
// block platform leaves, and on a block that works because the kerb sits against pale pavement; on
// an island it sits against grass, and 0.15 is ~1px at play zoom (1 unit ≈ 7.7px), so the green
// read as running straight to the asphalt (Tyler, 2026-12-04, circling a planter's nose). 0.3 is a
// rim of two or three pixels that survives the CRT pass. Exported for the same reason `PARK_EDGE`
// is: `props.js` stands flower beds on that grass and has to know where it stops, and a margin
// copied by hand is a margin that drifts.
export const MEDIAN_EDGE = 0.3;
// And the rim stands proud of the grass, so the island reads as a *planter* — a concrete lip with
// soil sunk inside it — rather than a block platform with a lawn on it. The grass stays at the
// platform's `KERB_H + 0.01`, which is what the beds and the median trees are planted at, so the
// lip is added on top of the island rather than raising everything standing on it. Its inner wall
// faces the camera on the island's far side, which is the face that makes the rim visible there.
export const MEDIAN_RIM_RISE = 0.1;

// The island is a **rectangle**, not a square: the two axes carry different numbers of blocks
// since the city grew a row for the river. Same margin off the outer roads on both, which is what
// keeps the apron reading as one border rather than two.
// (`SLAB_MARGIN` itself lives in grid.js now, beside the harbor that reaches past it.)
export const SLAB_X = SPAN_X + SLAB_MARGIN;
export const SLAB_Z = SPAN_Z + SLAB_MARGIN;

// Rounded corners, so the city reads as an island rather than a sheet cut out with scissors.
//
// The ceiling is ~27: any larger and the arc eats into the corner where the two outermost roads
// meet, leaving the ring road hanging over nothing. 22 is clearly round with room to spare.
const SLAB_RADIUS = 22;
const SLAB_SEGMENTS = 14;

// The feather beyond that edge: a skirt of asphalt fading to nothing, so the island dissolves
// into the sky instead of ending on a hard line.
//
// It is added *outside* the slab rather than eaten out of it. Fading inward would need the solid
// part to shrink, and there is only 2.2 units of clearance at the corners before the arc bites
// into the ring road junction at (±54, ±54) — see the SLAB_RADIUS ceiling above.
//
// 16 units is ~15% of the frustum height (2 × zoom = 104), which is what makes it read as a
// gradient rather than as a slightly blurry edge.
// Exported: the river's own strip fades on this band and this ring count too, and the whole point
// of the mouth is that the two agree exactly.
export const EDGE_FADE = 16;
export const FADE_RINGS = 4;

/**
 * A rectangle with rounded corners, as a Shape — the outline both the slab and its fade are cut
 * from. Shape-space y maps to world **−z** under the `rotateX(-π/2)` every flat surface here is
 * laid with, and the outline is symmetric in both axes, so `d` can be passed straight in.
 */
function slabShape(x0, x1, d, radius) {
  const hd = d / 2;
  const shape = new THREE.Shape();

  shape.moveTo(x0 + radius, -hd);
  shape.lineTo(x1 - radius, -hd);
  shape.absarc(x1 - radius, -hd + radius, radius, -Math.PI / 2, 0, false);
  shape.lineTo(x1, hd - radius);
  shape.absarc(x1 - radius, hd - radius, radius, 0, Math.PI / 2, false);
  shape.lineTo(x0 + radius, hd);
  shape.absarc(x0 + radius, hd - radius, radius, Math.PI / 2, Math.PI, false);
  shape.lineTo(x0, -hd + radius);
  shape.absarc(x0 + radius, -hd + radius, radius, Math.PI, Math.PI * 1.5, false);

  return shape;
}

/**
 * The same outline cut straight across at a world z, keeping the side `keep` names.
 *
 * **The river splits the island in two.** The slab is a flat opaque surface at y = 0 and the water
 * is two units under it, so leaving the asphalt whole would simply hide the river; a `Shape.hole`
 * cannot help either, since the channel runs off both ends of the map and a hole has to be
 * interior. Two shapes it is.
 *
 * Authored directly rather than clipped, because the cut is always in the **straight** part of the
 * outline and is known to be: the channel sits at |z| <= 36 on any river row, and the corner arcs
 * only start past |z| = `d/2 - radius` = 50. So each piece is two rounded corners and two square
 * ones, and there is no general polygon clip to get wrong.
 *
 * `rotateX(-PI/2)` maps shape-space y onto world **-z**, which is why the cut goes in negated.
 */
function slabPieceShape(x0, x1, d, radius, cutZ, keep, notch = null) {
  const hd = d / 2;
  const cut = -cutZ;
  const shape = new THREE.Shape();

  // Both pieces are wound the same way round as the whole slab is — anticlockwise in shape space,
  // starting from the corner nearest shape -x-y. Matching it is not cosmetic: `asphaltFade` walks
  // this outline to build its skirt, and a piece wound the other way would send every one of its
  // outward normals inward.
  if (keep === 'north') {
    // World z above the cut is shape-y *below* it, so the northern piece is the lower region.
    shape.moveTo(x0 + radius, -hd);
    shape.lineTo(x1 - radius, -hd);
    shape.absarc(x1 - radius, -hd + radius, radius, -Math.PI / 2, 0, false);
    shape.lineTo(x1, cut);
    // Where the river turns down past the ring road (`notch`) the slab stops at that road and starts again
    // beyond the water, both edges under the bend's own land (city/sandbar.js).
    if (notch) {
      shape.lineTo(notch.x, cut);
      for (const [x, z] of notch.steps) shape.lineTo(x, -z);
      shape.lineTo(x0, -notch.z);
    } else shape.lineTo(x0, cut);
    shape.lineTo(x0, -hd + radius);
    shape.absarc(x0 + radius, -hd + radius, radius, Math.PI, Math.PI * 1.5, false);
  } else {
    shape.moveTo(x0, cut);
    shape.lineTo(x1, cut);
    shape.lineTo(x1, hd - radius);
    // With a row past the ring road (`northRowGround`) this side is square, and the row's asphalt starts at it.
    if (northReach()) shape.lineTo(x0, hd - radius);
    else {
      shape.absarc(x1 - radius, hd - radius, radius, 0, Math.PI / 2, false);
      shape.lineTo(x0 + radius, hd);
      shape.absarc(x0 + radius, hd - radius, radius, Math.PI / 2, Math.PI, false);
    }
    shape.lineTo(x0, cut);
  }
  return shape;
}

/** The river's own width, bank to bank (`waterEdges`, city/river.js, which this file cannot ask while it loads). */
const RIVER_WIDE = 12.2;
/** Where the river's bend takes the +z slab away: west of `x`, down to `z` (short of the slab's round corner). Null on a river without one. */
function bendNotch() {
  const bend = riverBend();
  if (!bend) return null;
  const x = lineX(0) - halfRoadZ(0) - 0.8;
  const z = Math.min(riverRoadKerbs().z1 + bend.drop + Math.max(0, ((bend.wideEnd ?? 0) - RIVER_WIDE) / 2), SLAB_Z / 2 - SLAB_RADIUS - 0.4);
  // The loading bay (city/layby.js) is the slab's own asphalt, out to under the kerb round it: laid as a plate of its
  // own it drew its edge as a line down the road.
  const bay = layBy();
  const steps = bay && bay.z0 < z ? [[x, bay.z0], [x - bay.depth, bay.z0], [x - bay.depth, z]] : [[x, z]];
  return { x, z, steps };
}

/** The island's outlines: one shape, or two with the river between them. */
function slabShapes(x0, x1, d, radius) {
  const banks = riverRoadKerbs();
  if (!banks) return [slabShape(x0, x1, d, radius)];
  // With a harbor each half's east side is the waterfront instead: a seawall, a pier and the dock
  // (city/harborplan.js), with the sea under all of it rather than more island.
  if (harborPiers()) {
    const notch = bendNotch();
    return [1, -1].map((side) => {
      const half = islandHalf(side, x0, radius);
      // It starts at the cut and goes down the west edge, so the notch takes its first few points.
      return polygonShape(side > 0 && notch
        ? [[notch.x, half[0][1]], ...notch.steps, [x0, notch.z], ...half.filter(([x, z]) => x > x0 || z > notch.z)]
        : half);
    });
  }
  return [
    slabPieceShape(x0, x1, d, radius, banks.z1, 'north', bendNotch()),
    slabPieceShape(x0, x1, d, radius, banks.z0, 'south'),
  ];
}

/** How far the ground runs on past the lots' own edges: to where the fog has closed whatever its billows do. */
const YARD_PAST = 14;

/**
 * The yards of the lots outside the ring road (`EDGE_LOTS`, city/blockswaps.js). One on the bend's land is a
 * plate of paving over its lawn; one past the end of that is a kerbed block, like the city's, on asphalt carried
 * out under the slab's own fade. That asphalt lies 0.02 low, so where the two overlap they do not share a plane.
 */
function edgeLotGround() {
  const parts = [];
  const land = riverBend() ? riverRoadKerbs().z0 - bendLand(-1) : Infinity;
  const out = edgeLots().filter((lot) => !lot.north && lot.z0 < land);
  for (const { x0, x1, z0, z1, pit = null } of edgeLots()) {
    const [w, d, cx, cz] = [x1 - x0, z1 - z0, (x0 + x1) / 2, (z0 + z1) / 2];
    const raised = z0 < land;
    if (raised) parts.push(curbBox(w, KERB_H, d, cx, 0, cz, color('kerb'), CURB_RADIUS, pit));
    const inset = raised ? PAVE_INSET * 2 : 0;
    parts.push(paveWalk(roundedPaint(w - inset, d - inset, cx, cz, color('sidewalk'), KERB_H + (raised ? 0.01 : 0.03), PAVE_RADIUS, pit),
      { x0, x1, z0, z1 }, BUILT_WALK));
  }
  if (out.length) {
    const x0 = Math.min(...out.map((l) => l.x0)) - YARD_PAST;
    const x1 = lineX(0) - halfRoadZ(0);
    // Not in under the north row's, which starts here and is the same asphalt.
    const z0 = Math.max(Math.min(...out.map((l) => l.z0)) - YARD_PAST, northReach() ? NORTH_PLATE_Z : -Infinity);
    parts.push(groundMat(paint(x1 - x0, land - z0, (x0 + x1) / 2, (z0 + land) / 2, color('asphalt'), -0.02), MAT.ASPHALT));
  }
  return parts;
}

/** Where the slab stops for the north row's asphalt, which is level with it: short of its round corners. */
const NORTH_PLATE_Z = -SLAB_Z / 2 + SLAB_RADIUS;

/**
 * The streets round the lots past the north ring road (`north` in `EDGE_LOTS`): their asphalt and centre lines. The
 * asphalt butts up to the slab and is level with it: run in under it 0.02 low, like the west yards', it drew the slab's edge as
 * a line across every street, and the slab would have shut the depot's pit. The slab has no fade on this side (`asphaltFade`). The city's own streets carried on between the lots, and one more behind them.
 */
function northRowGround(linePaint) {
  const lots = edgeLots().filter((lot) => lot.north);
  if (!lots.length) return [];
  const z0 = Math.min(...lots.map((l) => l.z0));
  const z1 = Math.max(...lots.map((l) => l.z1));
  // As far past the last street as the slab and its fade go past the ring road.
  const past = SLAB_MARGIN / 2 - HALF_ROAD + EDGE_FADE;
  const [west, east] = [lineX(0) - halfRoadZ(0) - past - YARD_PAST, lineX(GRID_I) + halfRoadZ(GRID_I) + past];
  const top = z0 - ROAD_W - past;
  const plate = polygonShape([[west, top], [east, top], [east, NORTH_PLATE_Z], [west, NORTH_PLATE_Z]]);
  for (const { pit } of lots) {
    if (pit) plate.holes.push(new THREE.Path([[pit.x0, pit.z0], [pit.x1, pit.z0], [pit.x1, pit.z1], [pit.x0, pit.z1]].map(([x, z]) => new THREE.Vector2(x, -z))));
  }
  const parts = [groundMat(bakeColor(roundedSlab(plate), color('asphalt')), MAT.ASPHALT)];

  const [dash, gap, mark] = [1.6, 1.4, color('laneMark')];
  for (let i = 0; i <= GRID_I; i++) {
    const offs = isArterialZ(i) ? [-1, 1].map((s) => s * (MEDIAN_W / 2 - 0.3)) : null;
    for (const off of offs ?? []) parts.push(linePaint(0.16, z1 - z0, lineX(i) + off, (z0 + z1) / 2, mark));
    for (let z = z0 + gap; !offs && z + dash < z1; z += dash + gap) parts.push(linePaint(0.18, dash, lineX(i), z + dash / 2, mark));
    if (i === GRID_I) break;
    const to = lineX(i + 1) - halfRoadZ(i + 1);
    for (let x = lineX(i) + halfRoadZ(i) + gap; x + dash < to; x += dash + gap) {
      parts.push(linePaint(dash, 0.18, x + dash / 2, z0 - HALF_ROAD, mark));
    }
  }
  return parts;
}

/** A world-space (x, z) polygon as a Shape, wound anticlockwise in shape space like the slab's. */
function polygonShape(points) {
  // Shape-space y is world -z, under the rotateX(-PI/2) every flat surface here is laid with.
  const pts = points.map(([x, z]) => new THREE.Vector2(x, -z));
  if (THREE.ShapeUtils.isClockWise(pts)) pts.reverse();
  return new THREE.Shape(pts);
}

/** A shape, lying flat on the ground plane. */
function roundedSlab(shape) {
  const geo = new THREE.ShapeGeometry(shape, SLAB_SEGMENTS);
  geo.rotateX(-Math.PI / 2);
  return geo;
}

/**
 * The fade skirt: rings of asphalt stepping outward from the slab's own edge, alpha 1 → 0.
 *
 * Alpha rides in a **4-component vertex colour**, the same trick the skid marks use, so the skirt
 * needs no shader of its own — and it wears `propMaterial`'s recipe (Lambert + flatShading) so a
 * flat plane at the same height with the same normal and the same colour is lit *identically* to
 * the slab it continues. Anything cheaper (an unlit fill, a baked sky-coloured gradient) would
 * hold at golden hour and then part company with the asphalt the moment the day cycle moved.
 *
 * The inner ring is not an approximation of the slab's outline, it **is** the slab's outline:
 * both come from `extractPoints` on the same Shape, so there is no seam to leak sky through at
 * the corner arcs — where a hand-sampled ring would drift from Three's own tessellation.
 */
/**
 * The rim carried on round each seawall corner over the water, tapering out — so the dark skirt
 * along the north and south coasts hands over to the sea's own fade instead of stopping on a line
 * (`SEA_BLEND` in harborplan.js says why a line does not work). Appended to the skirt's arrays in
 * its shape space, where y is -z.
 */
function seaCornerFade(pos, col, c, alphaAt) {
  const STEP = 1;
  // With the south shore the south corner is sea on both sides of it, so only the north one has a
  // rim to carry round.
  // Likewise the north one with the park shore, whose seawall runs on north with no corner at all.
  for (const side of [1, -1].filter((s) => !(s > 0 ? southShore() : parkShore()))) {
    const from = coastArcStart(side);
    const n = Math.round(SEA_BLEND / STEP);
    const taper = (k) => { const u = k / n; return 1 - u * u * (3 - 2 * u); };
    const at = (k, ring) => {
      const x = from + (SEA_BLEND * k) / n;
      const t = ring / FADE_RINGS;
      return [x, -side * (coastArcZ(side, x) + EDGE_FADE * t), alphaAt(t) * taper(k)];
    };
    const tri = (a, b, d) => {
      // Faces +y once rotated, like the shape: counter-clockwise in (x, y). Asserted rather than
      // worked out per side, since the side flip mirrors it.
      const cross = (b[0] - a[0]) * (d[1] - a[1]) - (b[1] - a[1]) * (d[0] - a[0]);
      for (const p of cross > 0 ? [a, b, d] : [a, d, b]) {
        pos.push(p[0], p[1], 0);
        col.push(c.r, c.g, c.b, p[2]);
      }
    };
    for (let k = 0; k < n; k++) {
      for (let ring = 0; ring < FADE_RINGS; ring++) {
        tri(at(k, ring), at(k + 1, ring), at(k + 1, ring + 1));
        tri(at(k, ring), at(k + 1, ring + 1), at(k, ring + 1));
      }
    }
  }
}

function asphaltFade(shape, x0, x1, d, radius) {
  const outline = shape.extractPoints(SLAB_SEGMENTS).shape;
  // The path closes on its start point, which would otherwise give the wrap-around a zero-width quad.
  if (outline[outline.length - 1].distanceTo(outline[0]) < 1e-9) outline.pop();

  // **The river bank is not an edge of the island.** Where the slab has been cut in two, the two
  // straight cuts are the *inside* of the map — asphalt stopping at a wall two units above the
  // water — and feathering them would hang a translucent shelf out over the channel. Every other
  // segment of the outline is a real coast and keeps its skirt.
  //
  // Detected by height rather than by being handed the cut: `extractPoints` re-samples the shape
  // and hands back a plain point list with no idea which segment came from where, so the geometry
  // is the only thing left to ask.
  //
  // The harbor's waterfront is inside in the same sense: everything from the corner where the coast
  // turns into the seawall is a wall standing in the sea, and the sea does its own fading
  // (`seaMesh` in river.js).
  const banks = riverRoadKerbs();
  const seaFrom = seaStartX();
  const near = (a, b) => Math.abs(a - b) < 1e-6;
  const notch = bendNotch();
  const onCut = banks
    ? outline.map((p) => near(-p.y, banks.z0) || near(-p.y, banks.z1) || (notch && near(-p.y, notch.z))
      // The loading bay's corners too: its edges stand between the river and the bay's own kerb, not on the coast.
      || (notch && notch.steps.some(([x, z]) => near(p.x, x) && near(-p.y, z)))
      || p.x >= coastArcStart(-p.y > 0 ? 1 : -1) - 1e-6
      // And the south shore, which is a wall standing in the sea like the seawall it continues.
      || onShoreline(p.x, -p.y))
    : outline.map(() => false);

  // Outward normal of a rounded rectangle in one expression: clamp the point into the box the
  // corner arcs are centred on, and the direction back out to it is the edge normal along a
  // straight and the arc's own radius around a corner. (The two are never equal — every outline
  // point sits exactly `radius` from that box — so there is no zero-length case to guard.)
  const insetY = d / 2 - radius;
  // The south half with a shore has no south corner to go round: its west edge runs square down to
  // the shoreline (harborplan.js `islandHalf`), so its skirt points due west the whole way.
  const lowY = southShore() ? -Infinity : -insetY;
  const normals = outline.map((p) => new THREE.Vector2(
    // East of the city the coast is the seawall, which never takes a skirt, so the only corners
    // the skirt goes round with a harbor are the two west ones.
    p.x - THREE.MathUtils.clamp(p.x, x0 + radius, Number.isFinite(seaFrom) ? Infinity : x1 - radius),
    p.y - THREE.MathUtils.clamp(p.y, lowY, insetY),
  ).divideScalar(radius));

  // Smoothstep, not linear. A linear ramp leaves a kink in the falloff exactly where it meets the
  // solid slab, and against a flat sky that kink reads as the hard edge this is here to remove.
  const alphaAt = (t) => 1 - t * t * (3 - 2 * t);

  const c = new THREE.Color(color('asphalt'));
  const pos = [];
  const col = [];

  const rowed = (i) => northReach() > 0 && -outline[i].y <= NORTH_PLATE_Z + 1e-6;
  const vertex = (i, ring) => {
    const t = ring / FADE_RINGS;
    pos.push(outline[i].x + normals[i].x * EDGE_FADE * t, outline[i].y + normals[i].y * EDGE_FADE * t, 0);
    col.push(c.r, c.g, c.b, alphaAt(t));
  };

  for (let ring = 0; ring < FADE_RINGS; ring++) {
    for (let i = 0; i < outline.length; i++) {
      const j = (i + 1) % outline.length;
      if (onCut[i] && onCut[j]) continue;                 // the river bank, not the coast
      if (rowed(i) && rowed(j)) continue;                 // the north row's streets, which run on from here
      // Wound to match ShapeGeometry's own front face, so both survive the same rotateX below.
      vertex(i, ring); vertex(i, ring + 1); vertex(j, ring + 1);
      vertex(i, ring); vertex(j, ring + 1); vertex(j, ring);
    }
  }
  if (Number.isFinite(seaFrom)) seaCornerFade(pos, col, c, alphaAt);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(col), 4));
  geo.rotateX(-Math.PI / 2);
  geo.computeVertexNormals();
  // The road's procedural asphalt runs out through the fade with the slab, or its cracks and
  // binder tone would stop on a line at the slab's edge.
  groundMat(geo, MAT.ASPHALT);

  const material = patchProc(propMaterial());
  material.transparent = true;
  // A surface you can see through has no business hiding what is drawn behind it later — the same
  // rule every other bit of translucent paint in the game follows.
  material.depthWrite = false;

  const mesh = new THREE.Mesh(geo, material);
  // Shadows have to run out through the fade rather than stopping dead on the slab edge: a low sun
  // throws them well past the outer road.
  mesh.receiveShadow = true;
  // First in the transparent queue. Everything else translucent in this game is *on* the road —
  // route band, discs, skid marks, dust — and centroid sorting would otherwise let a mark at the
  // far corner of the city draw before the plane it is painted on.
  mesh.renderOrder = -1;
  mesh.name = 'asphalt-fade';
  return mesh;
}

/**
 * Roads, kerbs, sidewalks and paint. All of it merges into a single static mesh — the geometry
 * never changes at runtime, so there's no reason for it to cost more than one draw call. (The
 * edge fade is the one exception, and only because alpha cannot ride in the merged mesh's
 * 3-component colour attribute; it hangs off this mesh as a child.)
 */
export function createGround(rng, blocks) {
  const parts = [];

  // Asphalt slab under everything. Kept tight to the outer roads — a wide apron reads as a grey
  // void around the city, and nothing hides where it ends. (The scene does carry a haze now, but
  // it is a gradient over the whole frame rather than an edge fade: at the map's corners it is
  // 0.17 of the way to the sky, which is a long way short of hiding an apron.) The edge itself is
  // feathered rather than cut: see `asphaltFade`.
  const outlines = slabShapes(coastWest(), coastEast(), SLAB_Z, SLAB_RADIUS);
  for (const outline of outlines) {
    parts.push(groundMat(bakeColor(roundedSlab(outline), color('asphalt')), MAT.ASPHALT));
  }

  // The road up to each bridge, over the strip of land in front of it (`BANK_LAND`, grid.js). The slab is
  // cut at the bank roads' kerbs; the land itself is city/sandbar.js's.
  const kerbs = BANK_LAND > 0 ? riverRoadKerbs() : null;
  for (let i = 0; kerbs && i <= GRID_I; i++) {
    if (isSegmentClosed(i, riverRow(), 1)) continue;
    for (const z of [kerbs.z0, kerbs.z1 - BANK_LAND]) {
      parts.push(groundMat(paint(halfRoadZ(i) * 2, BANK_LAND, lineX(i), z + BANK_LAND / 2, color('asphalt'), 0), MAT.ASPHALT));
    }
    // ...and out under the banks' rounded corners, where the kerb curves away from both roads.
    for (const z of [kerbs.z0 + BANK_CORNER / 2, kerbs.z1 - BANK_CORNER / 2]) {
      for (const side of [-1, 1]) {
        const x = lineX(i) + side * (halfRoadZ(i) + BANK_CORNER / 2);
        parts.push(groundMat(paint(BANK_CORNER, BANK_CORNER, x, z, color('asphalt'), 0), MAT.ASPHALT));
      }
    }
  }

  parts.push(...edgeLotGround());

  // The platforms round the Y and the V are polygons (city/yjunction.js). The loops below still
  // lay their rectangles, into `unused`, so that every platform after them keeps its colour draws.
  const unused = [];
  const laidIn = (platform) => (ownsPlatform(blocks.bends, platform) ? unused : parts);

  // --- Park districts first: a single platform spanning both blocks and the road that used to
  // run between them, so the green reads as one continuous mass.
  for (const district of blocks.districts ?? []) {
    const { x0, x1, z0, z1, cx, cz } = district.bounds;
    const w = x1 - x0;
    const d = z1 - z0;
    const out = laidIn(district);
    out.push(curbBox(w, KERB_H, d, cx, 0, cz, jitterColor(PALETTE.kerb, rng, { l: 0.02 })));
    out.push(...parkSurface(
      w - PAVE_INSET * 2, d - PAVE_INSET * 2, cx, cz,
      jitterColor(PALETTE.sidewalk, rng, { l: 0.03 }),
      jitterColor(PALETTE.park, rng, { l: 0.03 }),
      KERB_H + 0.01,
    ));
  }

  // --- The graveyard as a double block (city/graveyard.js): one platform over both blocks and the
  // road it closed, on the districts' terms, in its own darker grass.
  const graveLot = blocks.graveyardBlock?.double ? blocks.graveyardBlock : null;
  if (graveLot) {
    const { x0, x1, z0, z1, cx, cz } = graveLot.bounds;
    const w = x1 - x0;
    const d = z1 - z0;
    parts.push(curbBox(w, KERB_H, d, cx, 0, cz, jitterColor(PALETTE.kerb, rng, { l: 0.02 })));
    parts.push(...parkSurface(
      w - PAVE_INSET * 2, d - PAVE_INSET * 2, cx, cz,
      jitterColor(PALETTE.sidewalk, rng, { l: 0.03 }),
      jitterColor(PALETTE.graveGrass, rng, { l: 0.03 }),
      KERB_H + 0.01,
    ));
  }

  // --- The central park (`?city=big`): two lawns shaped round the road that curves between them.
  if (blocks.centralPark) {
    parts.push(...centralParkGround(blocks.centralPark, rng, { kerbH: KERB_H, markY: MARK_Y }));
  }

  // --- Block platforms: raised kerb + sidewalk surface, or grass for parks.
  for (const block of blocks) {
    // The river row has no platform at all: no kerb, no pavement, nothing to stand on. What edges
    // it is the channel wall and the parapet on each bank, and those are `city/river.js`'s.
    if (block.type === 'river') continue;
    if (block.districtId !== null && block.districtId !== undefined) continue;
    if (graveLot && block.type === 'graveyard') continue;
    const { x0, z0, cx, cz } = block.bounds;
    const w = block.bounds.x1 - x0;
    const d = block.bounds.z1 - z0;
    const out = laidIn(block);

    out.push(curbBox(w, KERB_H, d, cx, 0, cz, jitterColor(PALETTE.kerb, rng, { l: 0.02 })));

    // A pocket park gets the same walk round it as a district, for the same reason: it is a block
    // on a street, and the thing that says so is the pavement it presents to the street.
    // The single-block graveyard (`?graveyard=single`) is laid the same way in its own darker grass.
    if (block.type === 'park' || block.type === 'graveyard') {
      out.push(...parkSurface(
        w - PAVE_INSET * 2, d - PAVE_INSET * 2, cx, cz,
        jitterColor(PALETTE.sidewalk, rng, { l: 0.03 }),
        jitterColor(block.type === 'park' ? PALETTE.park : PALETTE.graveGrass, rng, { l: 0.03 }),
        KERB_H + 0.01,
      ));
    } else {
      const b = block.bounds;
      out.push(paveWalk(roundedPaint(w - PAVE_INSET * 2, d - PAVE_INSET * 2, cx, cz,
        jitterColor(PALETTE.sidewalk, rng, { l: 0.03 }), KERB_H + 0.01),
      { x0: x0 + PAVE_INSET, x1: b.x1 - PAVE_INSET, z0: z0 + PAVE_INSET, z1: b.z1 - PAVE_INSET }, BUILT_WALK));
    }
  }
  unused.forEach((p) => p.dispose());
  for (const b of blocks.bends) parts.push(...yJunctionGround(b, makeRng(yJunctionSeed(b)), { kerbH: KERB_H }));

  // --- The planted median ----------------------------------------------------
  //
  // What the extra third of an arterial's width buys. A kerbed island down the middle of every
  // main street, between junctions but not through them — built exactly like a block platform,
  // because that is what it is: a raised kerb with something green on top. `grid.js` owns where
  // the runs are, so the flower beds `props.js` plants stand on the same rectangles.
  //
  // Stadium ends rather than square corners. At 2.4 across and eight or nine long, a square-ended
  // planter reads as a kerbstone dropped in the road; the cap is what makes it a traffic island.
  const islands = new Map();
  for (const run of medianRuns()) {
    islands.set(`${run.axis}|${run.line}|${run.k}`, run);

    const w = run.x1 - run.x0;
    const d = run.z1 - run.z0;
    const cx = (run.x0 + run.x1) / 2;
    const cz = (run.z0 + run.z1) / 2;
    const radius = MEDIAN_W / 2;

    const kerb = jitterColor(PALETTE.kerb, rng, { l: 0.02 });
    parts.push(curbBox(w, KERB_H, d, cx, 0, cz, kerb, radius));
    // The lip: a stadium ring standing on the platform's top face. Its underside is coplanar with
    // that face but faces down, so it is culled before it can fight anything; the grass below is
    // cut to exactly the ring's hole, edge to edge, so the two meet at a seam rather than overlap.
    const inW = w - MEDIAN_EDGE * 2;
    const inD = d - MEDIAN_EDGE * 2;
    const inR = radius - MEDIAN_EDGE;
    if (MEDIAN_RIM_RISE > 0) {
      const ring = roundedRectShape(w, d, radius);
      ring.holes.push(roundedRectShape(inW, inD, inR));
      const lip = new THREE.ExtrudeGeometry(ring, {
        depth: MEDIAN_RIM_RISE, bevelEnabled: false, curveSegments: CURB_SEGMENTS,
      });
      lip.rotateX(-Math.PI / 2);
      lip.translate(cx, KERB_H, cz);
      parts.push(bakeColor(lip, kerb));
    }
    parts.push(groundMat(roundedPaint(inW, inD, cx, cz,
      jitterColor(PALETTE.park, rng, { l: 0.03 }), KERB_H + 0.01, inR), MAT.LAWN));
  }

  // --- Dashed centre lines, one run per gap between intersections.
  const DASH = 1.6;
  const GAP = 1.4;
  const markColor = color('laneMark');
  const keep = keepClearBox(blocks);
  // Worn like the rest of the paint (city/markings.js) unless the markings are classic.
  const linePaint = MARKINGS_CLASSIC ? paint : (w, d, x, z, col) => wornPaint(w, d, x, z, col, MARK_Y);

  // Where an arterial has no island — the stretch either side of each junction — the median is
  // painted instead. Set at the island's own half-width rather than the 0.45 of an ordinary double
  // line, so the paint reads as the same divider opening out to let the turns across.
  const DOUBLE_OFF = MEDIAN_W / 2 - 0.3;
  const doubleLine = (axis, c, from, to) => {
    if (to - from < 0.05) return;
    for (const off of [-DOUBLE_OFF, DOUBLE_OFF]) {
      if (axis === 'x') parts.push(linePaint(to - from, 0.16, (from + to) / 2, c + off, markColor));
      else parts.push(linePaint(0.16, to - from, c + off, (from + to) / 2, markColor));
    }
  };

  // The two axes are walked separately. The road running along Z at x = c is bounded in z by the
  // *X* roads at each end of the gap, and the road running along X at z = c by the Z roads — the
  // same number until an arterial made one of them 5.33.
  const markRoad = (axis, line) => {
    // A road running along Z sits at an *x* of `lineX(line)` and its gaps are indexed by j; one
    // running along X sits at a *z* and its gaps are indexed by i. Both halves of that were one
    // expression while the axes shared a count and an origin.
    const c = axis === 'z' ? lineX(line) : lineZ(line);
    const arterial = axis === 'z' ? isArterialZ(line) : isArterialX(line);
    const along = axis === 'z' ? lineZ : lineX;
    const gaps = axis === 'z' ? GRID_J : GRID_I;

    for (let k = 0; k < gaps; k++) {
      // **A gap with no road under it gets no paint.** Over a park district that never mattered,
      // because the district's platform sits at KERB_H and covers the dashes; over the river there
      // is nothing to cover them and they would float above open water. A bridged crossing is
      // skipped too — an arched deck is not at y = 0 and a flat quad laid at 0.02 would sink into
      // it, so the span paints its own (`geometry/bridge.js`).
      if (axis === 'z' && isSegmentClosed(line, k, 1)) continue;
      if (axis === 'z' && isRiverGap(k)) {
        // The road up to the abutment on each bank has its dashes; the deck paints its own.
        for (let s = GAP; kerbs && s + DASH < BANK_LAND; s += DASH + GAP) {
          for (const z of [kerbs.z0 + s, kerbs.z1 - s - DASH]) parts.push(linePaint(0.18, DASH, c, z + DASH / 2, markColor));
        }
        continue;
      }
      // A closed X road was always under a district's platform — until the central park
      // (`?city=big`), whose curving road opens the asphalt where the old straight one ran and
      // showed its dashes through. Skipping it everywhere is free: nothing else ever saw them.
      if (axis === 'x' && isSegmentClosed(k, line, 0)) continue;
      // The Y's arms are arcs and lay their own dashes below.
      const [si, sj, sd] = axis === 'z' ? [line, k, 1] : [k, line, 0];
      if (isBentSegment(si, sj, sd)) continue;
      let from = along(k) + (axis === 'z' ? halfRoadX(k) : halfRoadZ(k));
      let to = along(k + 1) - (axis === 'z' ? halfRoadX(k + 1) : halfRoadZ(k + 1));
      // Its stem starts where the junction's own box ends, which the network knows, and so does a street
      // the V's arms run into at a slant.
      const [ei, ej] = [si + (axis === 'x' ? 1 : 0), sj + (axis === 'z' ? 1 : 0)];
      if (isBendEnd(si, sj) || isBendEnd(ei, ej)) {
        const lane = cityNetwork().laneByGrid(sd, ei, ej);
        [from, to] = [0, lane.length].map((s) => lane.path.at(s)[axis]);
      }

      if (arterial) {
        const island = islands.get(`${axis}|${line}|${k}`);
        if (island) {
          // The stub between an island's nose and the junction is 1.8..3.7 units: at play zoom two
          // short parallel strokes floating in front of a kerb, which read as stray dashes rather than
          // as a divider (Tyler, 2026-11-25: "do road lines make sense here?"). The island's own nose
          // says where the median is, so outside `?markings=classic` the stubs go.
          if (MARKINGS_CLASSIC) {
            doubleLine(axis, c, from, island.from);
            doubleLine(axis, c, island.to, to);
          }
        } else {
          doubleLine(axis, c, from, to);
        }
        continue;
      }

      for (let s = from + GAP; s + DASH < to; s += DASH + GAP) {
        // No dash through the garage's keep-clear box (city/markings.js).
        if (keep && axis === 'z' && c > keep.x0 && c < keep.x1 && s < keep.z1 && s + DASH > keep.z0) continue;
        if (axis === 'z') parts.push(linePaint(0.18, DASH, c, s + DASH / 2, markColor));
        else parts.push(linePaint(DASH, 0.18, s + DASH / 2, c, markColor));
      }
    }
  };

  for (let i = 0; i <= GRID_I; i++) markRoad('z', i);
  for (let j = 0; j <= GRID_J; j++) markRoad('x', j);
  parts.push(...northRowGround(linePaint));
  for (const b of blocks.bends) parts.push(...yJunctionDashes(b, cityNetwork(), linePaint, { dash: DASH, gap: GAP }));

  // --- Crosswalks, stop lines and bike lanes (city/markings.js); the loop below is the first pass,
  // kept for `?markings=classic`.
  if (!MARKINGS_CLASSIC) parts.push(streetMarkings(rng, MARK_Y, blocks, KERB_H));

  // --- Crosswalks (classic).
  //
  // Only where there is a signal to stop traffic for the person crossing. That rules out the ring
  // junctions, which are yield-controlled and carry no lights, and it rules out crossing an
  // arterial — a main road doesn't get halted for a pedestrian. Painting them everywhere implied
  // a right of way the simulation never grants.
  const BARS = 4;
  const BAR_W = 0.72;
  const BAR_LEN = 1.5;
  const crossColor = color('crosswalk');

  for (let i = 0; i <= GRID_I; i++) {
    for (let j = 0; j <= GRID_J; j++) {
      if (!MARKINGS_CLASSIC || isUnsignalised(i, j)) continue;

      const cx = lineX(i);
      const cz = lineZ(j);
      // Clear of the junction box on the axis it is laid off, which is the *crossing* road's
      // half-width — so a crossing beside a divided arterial is set back the extra 1.33 rather
      // than being painted inside the box.
      const offX = halfRoadZ(i) + BAR_LEN / 2 + 0.15;
      const offZ = halfRoadX(j) + BAR_LEN / 2 + 0.15;

      // A crossing laid west or east of the junction is walked *across* the road running along X;
      // one laid north or south is walked across the road running along Z.
      const acrossX = !isArterialX(j);
      const acrossZ = !isArterialZ(i);

      // No crossing onto a road that no longer exists — and none laid out over the river. A
      // crossing is painted `halfRoad + 0.9` clear of the junction centre, which on a riverside
      // street is 0.9 units past the kerb: over the parapet and out above the water. (The bar is
      // laid across the *crossing* road, so what rules it out is the gap it sits in, not the road
      // it belongs to.)
      const west = acrossX && i > 0 && !isSegmentClosed(i, j, 2);
      const east = acrossX && i < GRID_I && !isSegmentClosed(i, j, 0);
      const south = acrossZ && j > 0 && !isSegmentClosed(i, j, 3) && !isRiverGap(j - 1);
      const north = acrossZ && j < GRID_J && !isSegmentClosed(i, j, 1) && !isRiverGap(j);

      for (let b = 0; b < BARS; b++) {
        // Spread the bars across the width of the road being *crossed*, centred on its centreline.
        // Always 8 in practice — a crossing is never laid across an arterial, see above — but
        // written off the road rather than off ROAD_W so it stays true if that rule ever changes.
        const spread = (b - (BARS - 1) / 2) / (BARS + 0.6);
        const tx = spread * 2 * halfRoadX(j);   // along z, across the road running along X
        const tz = spread * 2 * halfRoadZ(i);   // along x, across the road running along Z

        if (west) parts.push(paint(BAR_LEN, BAR_W, cx - offX, cz + tx, crossColor));
        if (east) parts.push(paint(BAR_LEN, BAR_W, cx + offX, cz + tx, crossColor));
        if (south) parts.push(paint(BAR_W, BAR_LEN, cx + tz, cz - offZ, crossColor));
        if (north) parts.push(paint(BAR_W, BAR_LEN, cx + tz, cz + offZ, crossColor));
      }
    }
  }

  // The paving and lawn (city/procmat.js) ride on the ground's own material, top-only.
  const merged = mergeGeometries(fillMat(parts), false);
  parts.forEach((p) => p.dispose());

  const mesh = new THREE.Mesh(merged, patchProc(propMaterial()));
  mesh.receiveShadow = true;
  mesh.name = 'ground';
  for (const outline of outlines) mesh.add(asphaltFade(outline, coastWest(), coastEast(), SLAB_Z, SLAB_RADIUS));
  return mesh;
}

export { KERB_H, MARK_Y, SLAB_RADIUS, roundedRectShape, curbBox, roundedPaint, paint };
