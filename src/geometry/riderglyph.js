import * as THREE from 'three';
import { unlitMaterial } from '../util/geo.js';
import { DIAMOND_HALF_H, DIAMOND_ORDER, DIAMOND_RIM_ORDER, EMISSIVE, HIGHLIGHT_EMISSIVE } from './diamond.js';

// The special riders' marks (game/specialriders.js): a chunky extruded glyph over the rider where
// an ordinary fare wears the pie, saying at a glance what this one wants from the drive.
//
//   group   two or three heads, one per rider in the party — the count is on the icon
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
const disc = (cx, cy, r, sides = 12) => {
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
// stands up and in front, the others lower, smaller and set back in depth (`z` below) so no two
// caps share a plane — the front bust's own outline is what separates it from the ones behind.
// The neck gap is narrower than the outline is wide, so the rim closes it into the icon's black
// line between head and shoulders.
const HEAD_R = 0.5;
const HEADS = {
  2: [{ x: -0.55, y: 0, r: HEAD_R, z: 0 }, { x: 0.55, y: -0.08, r: HEAD_R * 0.92, z: -1 }],
  3: [
    { x: -0.78, y: -0.2, r: HEAD_R * 0.86, z: -1 },
    { x: 0.78, y: -0.2, r: HEAD_R * 0.86, z: -1 },
    { x: 0, y: 0.12, r: HEAD_R, z: 0 },
  ],
};

/** A pair of shoulders under a head at (x, y) of radius r: a half-ellipse dome, flat underneath. */
function shoulders(x, y, r, sides = 10) {
  const cy = y - 2.25 * r;
  const rx = 1.5 * r;
  const ry = 1.1 * r;
  const pts = [];
  for (let i = 0; i <= sides; i++) {
    const a = (i / sides) * Math.PI;
    pts.push(new THREE.Vector2(x + Math.cos(a) * rx, cy + Math.sin(a) * ry));
  }
  return pts;
}
const busts = (heads) => heads.flatMap((h) => [
  { points: disc(h.x, h.y, h.r), z: h.z },
  { points: shoulders(h.x, h.y, h.r), z: h.z },
]);

/**
 * One glyph as a solid, grown by `grow`, centred on its origin and scaled to the plumbob's height.
 * `parts` is a list of `{ points, z }`: each part is extruded on its own and pushed back by
 * `z × depth × 0.6`, so overlapping parts sit one behind another rather than on one plane.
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
  const geos = parts.map(({ points, z = 0 }) => {
    // Same sliver of extra depth on the hull as the question mark's, for the same reason: depth
    // shows beside the glyph down this camera's diagonal as a second, thicker rim.
    const d = depth + 0.4 * g;
    const geo = new THREE.ExtrudeGeometry(polyShape(offsetPolygon(points, g)), {
      depth: d, bevelEnabled: false, curveSegments: 1,
    });
    geo.translate(-(minX + maxX) / 2, -(minY + maxY) / 2, -d / 2 + z * depth * 0.6);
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

const PARTS = {
  thrill: [{ points: BOLT }],
  celeb: [{ points: STAR }],
  group2: busts(HEADS[2]),
  group3: busts(HEADS[3]),
};

const cache = new Map();
/** The glyph's geometry and its hull, built once per kind. Exported for tools/probe.mjs. */
export function glyphGeometries(kind) {
  if (!PARTS[kind]) throw new Error(`no rider glyph '${kind}'`);
  if (!cache.has(kind)) {
    cache.set(kind, { geo: glyphGeometry(PARTS[kind], 0), rim: glyphGeometry(PARTS[kind], RIM_WORLD) });
  }
  return cache.get(kind);
}

export const GLYPH_KINDS = Object.freeze(Object.keys(PARTS));

/** Each part of a glyph as its own solid, unmerged — for tools/specials.mjs's winding check. */
export const glyphPartGeometries = (kind, rim = false) => partGeometries(PARTS[kind], rim ? RIM_WORLD : 0);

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
  const rim = new THREE.Mesh(rimGeo, unlitMaterial({ color: 0x000000, side: THREE.BackSide, transparent: true }));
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
