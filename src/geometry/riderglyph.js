import * as THREE from 'three';
import { unlitMaterial } from '../util/geo.js';
import { DIAMOND_HALF_H, DIAMOND_ORDER, DIAMOND_RIM_ORDER, EMISSIVE, HIGHLIGHT_EMISSIVE } from './diamond.js';

// The special riders' marks (game/specialriders.js): a chunky extruded glyph over the rider where
// an ordinary fare wears the pie, saying at a glance what this one wants from the drive.
//
//   group   one, two or three heads, one per rider — the count is on the icon. One head is the
//           ordinary rider's, in timed shifts, where there is no clock for a pie to tell
//   thrill  a lightning bolt — they want a move
//   celeb   a five-point star — they bring photographers
//
// Built exactly as the VIP's question mark is (geometry/questionmark.js), which is the reasoning
// for all of it: authored flat in local XY and extruded along Z, turned to `BILLBOARD` by the
// marker and rocked about world Y so the extrusion shows; scaled to the plumbob's height so the
// headroom over the rider holds; an inverted black hull for the outline, grown in the 2D outline
// rather than by scaling a copy so its weight is even all round. Same interface as `createDiamond`
// where the two overlap (`mesh`, `rim`, `setColor`, `setHighlight`), so game/faremarker.js can
// drive any of them through one slot.

// Outline weight in world units — the question mark's, so every glyph wears the same line.
const RIM_WORLD = 0.14;
// Extrusion depth as a share of the glyph's height (the question mark's 0.7 over its ~3.9).
const DEPTH_SHARE = 0.18;
// How far back a part at z = -1 stands, in depths. It has to clear the whole of the front part's hull:
// the outline drawn is the hull's *back* faces, so at 0.6, where the solids overlapped, the caps behind
// stood in front of the line meant to separate them and the three busts ran together (Tyler, 2026-12-26).
// The rest over 1 is room for the outline's `polygonOffset`.
const STEP = 1.6;

/**
 * A simple polygon (counter-clockwise or not) grown outward by `grow`, mitred at every corner and
 * clamped where a corner is so sharp the mitre would run away. Winding-agnostic: the outward side
 * is found from the polygon's own signed area.
 */
function offsetPolygon(points, grow) {
  if (!grow) return points.map((p) => p.clone());
  let area = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    area += a.x * b.y - b.x * a.y;
  }
  const out = area > 0 ? 1 : -1;   // CCW: the right-hand normal points out
  const n = points.length;
  const edgeNormal = (i) => {
    const a = points[i];
    const b = points[(i + 1) % n];
    const d = b.clone().sub(a).normalize();
    return new THREE.Vector2(d.y * out, -d.x * out);
  };
  return points.map((p, i) => {
    const n0 = edgeNormal((i - 1 + n) % n);
    const n1 = edgeNormal(i);
    const m = n0.clone().add(n1);
    if (m.lengthSq() < 1e-9) return p.clone().add(n1.multiplyScalar(grow));
    m.normalize();
    // Mitre length, capped at 3× so a needle point does not throw a spike.
    const len = Math.min(3, 1 / Math.max(1e-3, m.dot(n1)));
    return p.clone().add(m.multiplyScalar(grow * len));
  });
}

const polyShape = (points) => new THREE.Shape(points);
const disc = (cx, cy, r, sides = 24) => {
  const pts = [];
  for (let i = 0; i < sides; i++) {
    const a = Math.PI / 2 + (i / sides) * Math.PI * 2;
    pts.push(new THREE.Vector2(cx + Math.cos(a) * r, cy + Math.sin(a) * r));
  }
  return pts;
};

// --- The outlines, in pre-scale units, each centred near its own origin ---------------------------

// A bolt: a fat zigzag leaning right, top wider than the tip.
const BOLT = [
  [-0.15, 1.2], [0.75, 1.2], [0.22, 0.25], [0.78, 0.25], [-0.45, -1.3], [-0.02, -0.12], [-0.6, -0.12],
// Widened by 1.35 after the first look on a phone: at the plumbob's height the bolt read as a
// sliver beside the group's busts.
].map(([x, y]) => new THREE.Vector2(x * 1.35, y));

// A star: five points, inner radius 0.45 of the outer, one point straight up.
const STAR = (() => {
  const pts = [];
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? 1.25 : 0.56;
    const a = Math.PI / 2 + (i / 10) * Math.PI * 2;
    pts.push(new THREE.Vector2(Math.cos(a) * r, Math.sin(a) * r));
  }
  return pts;
})();

// People: one bust per rider — a round head over a domed pair of shoulders, the "person" icon
// every phone already speaks. Heads alone read as a pair of blue coins at play zoom. The middle one
// stands up and in front, the others lower, smaller and a whole bust further back (`z` below, `STEP`):
// the front bust's own outline is what separates it from the ones behind. Every bust stands on one
// baseline, or the ones behind hang out under the front one with a black notch between them.
// The neck gap is narrower than the outline is wide, so the rim closes it into the icon's black
// line between head and shoulders.
const HEAD_R = 0.5;
const SHOULDER_DROP = 2.25;   // head centre to baseline, in head radii
/** A head of `share` of the full radius, `x` off the middle, on the baseline they all stand on. */
const behind = (x, share) => ({ x, y: (share - 1) * SHOULDER_DROP * HEAD_R, r: HEAD_R * share, z: -1 });
const HEADS = {
  1: [{ x: 0, y: 0, r: HEAD_R, z: 0 }],
  2: [{ x: -0.5, y: 0, r: HEAD_R, z: 0 }, behind(0.54, 0.86)],
  3: [
    behind(-0.9, 0.86),
    behind(0.9, 0.86),
    { x: 0, y: 0, r: HEAD_R, z: 0 },
  ],
};

/** A pair of shoulders under a head at (x, y) of radius r: a half-ellipse dome, flat underneath. */
function shoulders(x, y, r, sides = 20) {
  const cy = y - SHOULDER_DROP * r;
  const rx = 1.5 * r;
  const ry = 1.1 * r;
  const pts = [];
  for (let i = 0; i <= sides; i++) {
    const a = (i / sides) * Math.PI;
    pts.push(new THREE.Vector2(x + Math.cos(a) * rx, cy + Math.sin(a) * ry));
  }
  return pts;
}
/**
 * A strip of outline between the front neck and one behind it, on the hull alone: the two necks and the
 * two shoulders leave a gap there a pixel or two wide, and the street sparkled through it.
 */
function neckFill(front, back) {
  const x0 = Math.min(front.x, back.x);
  const x1 = Math.max(front.x, back.x);
  const y = -1.1 * HEAD_R;
  return { z: back.z, line: true, round: true, points: [[x0, y - 0.1], [x1, y - 0.1], [x1, y + 0.1], [x0, y + 0.1]]
    .map(([px, py]) => new THREE.Vector2(px, py)) };
}
const busts = (heads) => {
  const front = heads.find((h) => h.z === 0);
  return [
    ...heads.flatMap((h) => [
      { points: disc(h.x, h.y, h.r), z: h.z, round: true },
      { points: shoulders(h.x, h.y, h.r), z: h.z, round: true },
    ]),
    ...heads.filter((h) => h !== front).map((h) => neckFill(front, h)),
  ];
};

/**
 * A convex outline extruded from z = 0 to `depth`, its caps fanned from the middle. ExtrudeGeometry's
 * ear clipping cuts a circle into slivers a fraction of a pixel wide, and `flatShading` takes its normal
 * from a screen-space derivative, which on a sliver is noise: black specks across the faces.
 */
function convexPrism(points, depth) {
  const ccw = THREE.ShapeUtils.area(points) > 0 ? points : [...points].reverse();
  const n = ccw.length;
  const mx = ccw.reduce((s, p) => s + p.x, 0) / n;
  const my = ccw.reduce((s, p) => s + p.y, 0) / n;
  const out = [];
  ccw.forEach((a, i) => {
    const b = ccw[(i + 1) % n];
    out.push(mx, my, depth, a.x, a.y, depth, b.x, b.y, depth);
    out.push(mx, my, 0, b.x, b.y, 0, a.x, a.y, 0);
    out.push(a.x, a.y, 0, b.x, b.y, 0, b.x, b.y, depth);
    out.push(a.x, a.y, 0, b.x, b.y, depth, a.x, a.y, depth);
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(out, 3));
  return geo;
}

/**
 * One glyph as a solid, grown by `grow`, centred on its origin and scaled to the plumbob's height.
 * `parts` is a list of `{ points, z }` (`round` fans its caps, `line` is on the outline only): each part is extruded on its own and pushed back by
 * `z × depth × STEP`, so overlapping parts sit one behind another rather than on one plane.
 */
function partGeometries(parts, grow) {
  // Measure the ungrown outline so the glyph and its hull share one scale and one centre.
  const all = parts.flatMap((p) => p.points);
  const minY = Math.min(...all.map((p) => p.y));
  const maxY = Math.max(...all.map((p) => p.y));
  const minX = Math.min(...all.map((p) => p.x));
  const maxX = Math.max(...all.map((p) => p.x));
  const scale = (2 * DIAMOND_HALF_H) / (maxY - minY);
  const g = grow / scale;
  const depth = DEPTH_SHARE * (maxY - minY);
  const geos = parts.filter((p) => grow || !p.line).map(({ points, z = 0, round = false }) => {
    // Same sliver of extra depth on the hull as the question mark's, for the same reason: depth
    // shows beside the glyph down this camera's diagonal as a second, thicker rim.
    // Not on the busts, whose head and shoulders are two parts: a hull standing proud of the caps puts
    // the head's wall in front of the shoulders' face, edge-on, and it broke up into black specks.
    const d = round ? depth : depth + 0.4 * g;
    const sink = round ? 0.1 * g : 0;
    const grown = offsetPolygon(points, g);
    const geo = round ? convexPrism(grown, d) : new THREE.ExtrudeGeometry(polyShape(grown), {
      depth: d, bevelEnabled: false, curveSegments: 1,
    });
    geo.translate(-(minX + maxX) / 2, -(minY + maxY) / 2, -d / 2 - sink + z * depth * STEP);
    return geo;
  });
  for (const geo of geos) geo.scale(scale, scale, scale);
  return geos;
}

function glyphGeometry(parts, grow) {
  const geos = partGeometries(parts, grow);
  const merged = geos.length === 1 ? geos[0] : mergeNonIndexed(geos);
  merged.computeVertexNormals();
  return merged;
}

/** Concatenate non-indexed (or indexed) geometries' positions into one non-indexed geometry. */
function mergeNonIndexed(geos) {
  const arrays = geos.map((geo) => (geo.index ? geo.toNonIndexed() : geo).attributes.position.array);
  const out = new Float32Array(arrays.reduce((n, a) => n + a.length, 0));
  let at = 0;
  for (const a of arrays) { out.set(a, at); at += a.length; }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(out, 3));
  return geo;
}

// --- The pay tag ------------------------------------------------------------------------------------
// "3x" or "5x" over a group's heads: what the stop pays against a rider alone (specialriders.js
// `partyPay`). Three heads say how many, and nobody read a price off them (Tyler, 2027-01-01). Block
// digits with the corners cut, drawn in a box one unit high.
const T = 0.2;    // stroke
const W = 0.64;   // digit width
const C = 0.12;   // corner cut
const DIGITS = {
  3: [[0, 0], [W - C, 0], [W, C], [W, 0.5 - C / 2], [W - C / 2, 0.5], [W, 0.5 + C / 2], [W, 1 - C], [W - C, 1], [0, 1],
    [0, 1 - T], [W - T, 1 - T], [W - T, 0.5 + T / 2], [0.14, 0.5 + T / 2], [0.14, 0.5 - T / 2], [W - T, 0.5 - T / 2], [W - T, T], [0, T]],
  5: [[0, 0], [W - C, 0], [W, C], [W, 0.5 + T / 2 - C], [W - C, 0.5 + T / 2], [T, 0.5 + T / 2], [T, 1 - T], [W, 1 - T], [W, 1], [0, 1],
    [0, 0.5 - T / 2], [W - T, 0.5 - T / 2], [W - T, T], [0, T]],
};
// A cross turned 45 degrees, on the digit's baseline.
const X_ARM = 0.36;
const TIMES = [[1, 0.28], [0.28, 0.28], [0.28, 1], [-0.28, 1], [-0.28, 0.28], [-1, 0.28], [-1, -0.28], [-0.28, -0.28], [-0.28, -1], [0.28, -1], [0.28, -0.28], [1, -0.28]]
  .map(([x, y]) => [W + 0.14 + X_ARM * (0.905 + (x - y) * Math.SQRT1_2), X_ARM * (0.905 + (x + y) * Math.SQRT1_2)]);
const payParts = (n) => [DIGITS[n], TIMES].map((pts) => ({ points: pts.map(([x, y]) => new THREE.Vector2(x, y)) }));
/** The tag's size against the heads, and how far above their middle it stands, in world units. */
export const PAY_SCALE = 0.8;
export const PAY_LIFT = DIAMOND_HALF_H * (1 + PAY_SCALE) + 0.3;
/** Drawn at PAY_SCALE, so its outline is grown to come out near the heads' own weight. */
const RIM_OF = (kind) => (kind.startsWith('pay') ? RIM_WORLD * 1.2 : RIM_WORLD);

const PARTS = {
  pay3: payParts(3),
  pay5: payParts(5),
  thrill: [{ points: BOLT }],
  celeb: [{ points: STAR }],
  group1: busts(HEADS[1]),
  group2: busts(HEADS[2]),
  group3: busts(HEADS[3]),
};

// --- How a glyph moves ------------------------------------------------------------------------------
// A slow float and a slow turn (Tyler, 2026-12-26: "a gentle bob and rotate slowly on a curved y axis").
// It turns about its own upright rather than the world's, which under this camera is a lean, and the
// upright itself bends: the glyph tips into each side and slides along the arc a beat behind (TURN_TRAIL), so it
// swings round a curve instead of pivoting on a pin. It never turns past TURN_ANGLE, since a flat icon
// seen edge-on or from behind says nothing. Two bobs to a turn, so the pair loops together.
export const TURN_RATE = 1.2;     // radians of phase per second, ~5.2s there and back
export const TURN_ANGLE = 0.6;    // radians either side, ~34 degrees
export const TURN_TRAIL = 0.7;   // radians of phase the lean and the slide run behind the turn
export const TURN_LEAN = 0.09;    // radians of roll, ~5 degrees
export const TURN_SWAY = 0.16;    // world units across the screen
export const FLOAT_HEIGHT = 0.4;  // under the pie's BOUNCE_HEIGHT, so its headroom covers both
export const glyphFloat = (t) => (0.5 - 0.5 * Math.cos(2 * TURN_RATE * t)) * FLOAT_HEIGHT;

const cache = new Map();
/** The glyph's geometry and its hull, built once per kind. Exported for tools/probe.mjs. */
export function glyphGeometries(kind) {
  if (!PARTS[kind]) throw new Error(`no rider glyph '${kind}'`);
  if (!cache.has(kind)) {
    cache.set(kind, { geo: glyphGeometry(PARTS[kind], 0), rim: glyphGeometry(PARTS[kind], RIM_OF(kind)) });
  }
  return cache.get(kind);
}

/** A glyph's flat outlines, back to front, for drawing it on the HUD (game/ridechip.js). */
export const glyphOutlines = (kind) => PARTS[kind].filter((p) => !p.line).sort((a, b) => (a.z ?? 0) - (b.z ?? 0)).map((p) => p.points);

export const GLYPH_KINDS = Object.freeze(Object.keys(PARTS));

/** Each part of a glyph as its own solid, unmerged — for tools/specials.mjs's winding check. */
export const glyphPartGeometries = (kind, rim = false) => partGeometries(PARTS[kind], rim ? RIM_OF(kind) : 0);

/** One glyph and its black outline, coloured `colorHex`. */
export function createRiderGlyph(kind, colorHex) {
  const { geo, rim: rimGeo } = glyphGeometries(kind);
  const color = new THREE.Color(colorHex);
  const mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({
    color: color.clone(),
    emissive: color.clone(),
    emissiveIntensity: EMISSIVE,
    flatShading: true,
    fog: false,
    // Solid until it fades for distance (`setOpacity`). In the transparent queue all along, because
    // switching the flag at run time would compile a second program mid-run.
    transparent: true,
  }));
  mesh.renderOrder = DIAMOND_ORDER;
  mesh.castShadow = false;
  // Pushed back by its own slope: a hull wall seen edge-on is all depth and no width, and the rounding on
  // one behind another bust came out in front of its face as a line of black specks.
  const rim = new THREE.Mesh(rimGeo, unlitMaterial({
    color: 0x000000, side: THREE.BackSide, transparent: true,
    polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
  }));
  rim.renderOrder = DIAMOND_RIM_ORDER;
  mesh.add(rim);
  return {
    mesh,
    rim,
    setColor(value) {
      mesh.material.color.set(value);
      mesh.material.emissive.set(value);
    },
    setOpacity(amount) {
      mesh.material.opacity = amount;
      rim.material.opacity = amount;
    },
    setHighlight(amount) {
      mesh.material.emissiveIntensity = THREE.MathUtils.lerp(EMISSIVE, HIGHLIGHT_EMISSIVE, amount);
    },
  };
}
