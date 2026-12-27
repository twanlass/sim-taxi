import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { propMaterial, unlitMaterial } from '../../util/geo.js';
import { MAT, fillMat, stampMat } from '../procmat.js';
import { LOT_Y, PAINT_Y } from '../roadside.js';
import { jitterColor } from '../../palette.js';
import { COLORS } from './oldtown.colors.js';

// Old Town's geometry helpers (city/hoods/oldtown.js is the kit). Everything here builds in
// **block-local** coordinates, origin at the block's centre on the ground, and `assemble` moves the
// lot to the block at the end. The one exception is anything from city/props.js (`treeParts`,
// `benchParts`), which builds in world coordinates and goes in `assemble`'s `world` list.
//
// Every part is drawn under `propMaterial({ smooth: true })`, which lights from the geometry's own
// normals: a three box, plane or extrusion carries one normal a face and stays crisp, a cylinder or
// cone carries round ones and comes out smooth. So `paint` keeps three's normals, and `flat: true`
// recomputes them for a shape that was pulled about (a taper, a pyramid cut from a 4-sided cone).

export { LOT_Y, PAINT_Y, MAT };

/** A colour of this hood's, by name. Throws on a name that is not in oldtown.colors.js. */
export const c = (name) => { if (!COLORS[name]) throw new Error(name); return COLORS[name]; };

/** One of the hood's colours, nudged: no two walls in a row quite the same. */
export const tint = (name, rng, l = 0.035) => jitterColor(new THREE.Color(c(name)), rng, { h: 0.008, s: 0.03, l });

/** Colour a geometry per vertex, non-indexed, keeping its normals unless `flat`. */
export function paint(geometry, col, flat = false) {
  const geo = geometry.index ? geometry.toNonIndexed() : geometry;
  if (geo !== geometry) geometry.dispose();
  for (const name of Object.keys(geo.attributes)) {
    if (name !== 'position' && name !== 'normal') geo.deleteAttribute(name);
  }
  const c = col instanceof THREE.Color ? col : new THREE.Color(col);
  const n = geo.attributes.position.count;
  const colors = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) colors.set([c.r, c.g, c.b], i * 3);
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  if (flat) geo.computeVertexNormals();
  return geo;
}

/** Stamp a procedural surface (city/procmat.js) on a part: `top` on up-facing faces, `side` on the rest. */
export const surf = (geo, top = MAT.NONE, side = MAT.NONE) => stampMat(geo, { top, side });

/** A box standing on `y`. */
export function box(w, h, d, x, y, z, col) {
  const geo = new THREE.BoxGeometry(w, h, d);
  geo.translate(x, y + h / 2, z);
  return paint(geo, col);
}

/** A box between two corners. */
export const span = (x0, x1, y0, y1, z0, z1, col) => box(x1 - x0, y1 - y0, z1 - z0, (x0 + x1) / 2, y0, (z0 + z1) / 2, col);

/** A box turned about Y by `yaw`, standing on `y`. */
export function boxYaw(w, h, d, x, y, z, yaw, col) {
  const geo = new THREE.BoxGeometry(w, h, d);
  geo.rotateY(yaw);
  geo.translate(x, y + h / 2, z);
  return paint(geo, col);
}

/** A round column or drum standing on `y` (smooth). */
export function cyl(rTop, rBot, h, x, y, z, col, seg = 10) {
  const geo = new THREE.CylinderGeometry(rTop, rBot, h, seg);
  geo.translate(x, y + h / 2, z);
  return paint(geo, col);
}

/** A faceted drum: an octagon tower, a spire. Flat facets. */
export function facet(rTop, rBot, h, x, y, z, col, seg = 8) {
  const geo = new THREE.CylinderGeometry(rTop, rBot, h, seg);
  geo.rotateY(Math.PI / seg);
  geo.translate(x, y + h / 2, z);
  return paint(geo, col, true);
}

/** A round cone roof (smooth). */
export function cone(r, h, x, y, z, col, seg = 10) {
  const geo = new THREE.ConeGeometry(r, h, seg);
  geo.translate(x, y + h / 2, z);
  return paint(geo, col);
}

/** A four-sided pyramid over a `w` × `d` rectangle, optionally cut flat at the top (`top` 0..1). */
export function pyramid(w, d, h, x, y, z, col, top = 0) {
  const r = Math.SQRT1_2;
  const geo = new THREE.CylinderGeometry(r * top, r, h, 4);
  geo.rotateY(Math.PI / 4);
  geo.scale(w, 1, d);
  geo.translate(x, y + h / 2, z);
  return paint(geo, col, true);
}

/** A disc on a wall: a short cylinder with its axis along `axis` ('x' or 'z'). */
export function disc(r, depth, x, y, z, axis, col, seg = 16) {
  const geo = new THREE.CylinderGeometry(r, r, depth, seg);
  if (axis === 'z') geo.rotateX(Math.PI / 2);
  else geo.rotateZ(Math.PI / 2);
  geo.translate(x, y, z);
  return paint(geo, col);
}

/** A ball (smooth). */
export function ball(r, x, y, z, col, sx = 1, sy = 1, sz = 1) {
  const geo = new THREE.SphereGeometry(r, 10, 7);
  geo.scale(sx, sy, sz);
  geo.translate(x, y, z);
  return paint(geo, col);
}

/** A flat quad facing +Z at `z`. Two triangles: the facade's windows, beams and doors. */
export function quadZ(x0, x1, y0, y1, z, col) {
  const geo = new THREE.PlaneGeometry(x1 - x0, y1 - y0);
  geo.translate((x0 + x1) / 2, (y0 + y1) / 2, z);
  return paint(geo, col);
}

/** A flat quad facing +X (`sign` 1) or −X (`sign` −1) at `x`. */
export function quadX(z0, z1, y0, y1, x, col, sign = 1) {
  const geo = new THREE.PlaneGeometry(z1 - z0, y1 - y0);
  geo.rotateY(sign * Math.PI / 2);
  geo.translate(x, (y0 + y1) / 2, (z0 + z1) / 2);
  return paint(geo, col);
}

/** A flat quad facing up at `y`: paving, a lawn, a cobble patch. */
export function quadY(x0, x1, z0, z1, y, col) {
  const geo = new THREE.PlaneGeometry(x1 - x0, z1 - z0);
  geo.rotateX(-Math.PI / 2);
  geo.translate((x0 + x1) / 2, y, (z0 + z1) / 2);
  return paint(geo, col);
}

/** A thin strip facing +Z from one point to another: a diagonal brace, a rope. */
export function stripZ(ax, ay, bx, by, wide, z, col) {
  const len = Math.hypot(bx - ax, by - ay);
  const geo = new THREE.PlaneGeometry(len, wide);
  geo.rotateZ(Math.atan2(by - ay, bx - ax));
  geo.translate((ax + bx) / 2, (ay + by) / 2, z);
  return paint(geo, col);
}

/** A flat polygon facing +Z at `z`, from an outline in XY (three winds it: ShapeGeometry). */
export function polyZ(points, z, col) {
  const geo = new THREE.ShapeGeometry(new THREE.Shape(points.map(([px, py]) => new THREE.Vector2(px, py))));
  geo.translate(0, 0, z);
  return paint(geo, col);
}

/** A pointed window facing +Z: `w` wide, `h` to the springing, a point over it. */
export const lancet = (u, y, w, h, z, col) => polyZ([[u - w / 2, y], [u + w / 2, y], [u + w / 2, y + h], [u, y + h + w * 0.9], [u - w / 2, y + h]], z, col);

/** A round disc facing up at `y` (a cobble ring, a well's dark mouth). */
export function plate(r, x, y, z, col, seg = 20) {
  const geo = new THREE.CircleGeometry(r, seg);
  geo.rotateX(-Math.PI / 2);
  geo.translate(x, y, z);
  return paint(geo, col);
}

/**
 * A polygon in the XY plane pushed `depth` along Z (centred on z), or along X with `axis` 'x'.
 * three winds the faces (ExtrudeGeometry reverses a clockwise outline itself), so nothing here is
 * hand-wound.
 */
export function prism(points, depth, x, y, z, col, axis = 'z') {
  const shape = new THREE.Shape(points.map(([px, py]) => new THREE.Vector2(px, py)));
  const geo = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false });
  geo.translate(0, 0, -depth / 2);
  if (axis === 'x') geo.rotateY(Math.PI / 2);
  geo.translate(x, y, z);
  return paint(geo, col);
}

/** A solid gable: a triangle `w` across and `rise` high, `d` deep, ridge along `axis`. */
export const gable = (w, d, rise, x, y, z, col, axis = 'z') => prism([[-w / 2, 0], [w / 2, 0], [0, rise]], d, x, y, z, col, axis);

/**
 * A pitched roof as two slabs with eaves and verges, ridge along Z (or X with `axis` 'x'), over a
 * `w` × `d` plan whose wall plate is at `y`. Slabs rather than a prism so the gable wall under the
 * verge stays the wall's own colour and the eaves throw a shadow line.
 */
export function roofSlabs(w, d, rise, x, y, z, col, { axis = 'z', over = 0.22, verge = 0.18, thick = 0.14, mat = MAT.TILE } = {}) {
  const half = w / 2;
  const hyp = Math.hypot(half, rise);
  const theta = Math.atan2(rise, half);
  const out = [];
  for (const s of [-1, 1]) {
    const geo = new THREE.BoxGeometry(hyp + over, thick, d + 2 * verge);
    // From the ridge (local x = 0) down the slope and `over` past the wall, its underside on the rafters.
    geo.translate((hyp + over) / 2, thick / 2, 0);
    geo.rotateZ(-theta);
    geo.translate(0, rise, 0);
    if (s === -1) geo.scale(-1, 1, 1);
    if (s === -1) flip(geo);
    out.push(geo);
  }
  const ridge = new THREE.BoxGeometry(0.3, 0.14, d + 2 * verge + 0.04);
  ridge.translate(0, rise + thick * 0.9, 0);
  out.push(ridge);
  return out.map((geo) => {
    if (axis === 'x') geo.rotateY(Math.PI / 2);
    geo.translate(x, y, z);
    return surf(paint(geo, col), mat, MAT.NONE);
  });
}

/** Reverse every triangle and normal of a non-indexed-able geometry that was mirrored by a scale. */
function flip(geo) {
  const idx = geo.index;
  if (idx) {
    const a = idx.array;
    for (let i = 0; i < a.length; i += 3) { const t = a[i + 1]; a[i + 1] = a[i + 2]; a[i + 2] = t; }
  }
  const n = geo.attributes.normal;
  for (let i = 0; i < n.count; i++) n.setX(i, -n.getX(i));
  return geo;
}

/**
 * A wall with arched openings through it, in the XY plane, `depth` thick (centred on z), standing
 * on `y`. `opens` are `{ u, w, h }`: the opening's centre along the wall, its width, and its height
 * to the crown. `pointed` gives a gothic two-centred look (a plain point), else a round head.
 * `axis` 'x' turns the wall to face ±X (its +u end at −Z).
 */
export function archWall(w, h, opens, depth, x, y, z, col, { axis = 'z', pointed = false } = {}) {
  const shape = new THREE.Shape();
  shape.moveTo(-w / 2, 0);
  shape.lineTo(-w / 2, h);
  shape.lineTo(w / 2, h);
  shape.lineTo(w / 2, 0);
  for (const o of [...opens].sort((a, b) => b.u - a.u)) {
    const r = o.w / 2;
    const head = pointed ? r * 1.25 : r;
    const spring = Math.max(0.05, o.h - head);
    shape.lineTo(o.u + r, 0);
    shape.lineTo(o.u + r, spring);
    if (pointed) shape.lineTo(o.u, spring + head);
    else shape.absarc(o.u, spring, r, 0, Math.PI, false);
    shape.lineTo(o.u - r, spring);
    shape.lineTo(o.u - r, 0);
  }
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 5 });
  geo.translate(0, 0, -depth / 2);
  if (axis === 'x') geo.rotateY(Math.PI / 2);
  geo.translate(x, y, z);
  return paint(geo, col);
}

/** Scale a part's plan about (`cx`, `cz`) from 1 at `y0` to (`sx`, `sz`) at `y1`: a mansard, a batter. */
export function taper(geo, y0, y1, sx, sz, cx = 0, cz = 0) {
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const t = THREE.MathUtils.clamp((p.getY(i) - y0) / (y1 - y0), 0, 1);
    p.setX(i, cx + (p.getX(i) - cx) * (1 + (sx - 1) * t));
    p.setZ(i, cz + (p.getZ(i) - cz) * (1 + (sz - 1) * t));
  }
  geo.computeVertexNormals();
  return geo;
}

/** Lean parts over: x and z move by `kx`, `kz` per unit of height above `y0`. A crooked old house. */
export function shear(parts, y0, kx, kz) {
  for (const geo of parts) {
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const dy = p.getY(i) - y0;
      p.setX(i, p.getX(i) + kx * dy);
      p.setZ(i, p.getZ(i) + kz * dy);
    }
  }
  return parts;
}

/** Turn parts about the Y axis through the origin, then move them. */
export function place(parts, yaw, x, z, y = 0) {
  for (const geo of parts) {
    if (yaw) geo.rotateY(yaw);
    geo.translate(x, y, z);
  }
  return parts;
}

/**
 * Turn a piece's parts into what a kit hands back: one lit mesh, one unlit glow mesh, and a mesh a
 * mover, each mover on a transform of its own so the city knows it for one (hoods/index.js).
 *
 *   solid   local parts, lit
 *   world   parts already in world coordinates (trees, benches), lit, merged with `solid`
 *   glow    local parts, unlit: what the bloom picks up
 *   movers  `{ name, parts, at: [x, y, z], glow? }`: parts built about their own pivot, local `at`
 *   sets    `{ name, parts }`: more unlit meshes that stay put, for lights that take turns (a chase)
 */
export function assemble(block, name, { solid, world = [], glow = [], movers = [], sets = [] }) {
  const { cx, cz } = block.bounds;
  const group = new THREE.Group();
  group.name = `${name}-root`;
  solid.forEach((g) => g.translate(cx, 0, cz));
  const lit = fillMat([...solid, ...world]);
  const shell = new THREE.Mesh(mergeGeometries(lit, false), propMaterial({ smooth: true }));
  lit.forEach((g) => g.dispose());
  shell.name = name;
  shell.castShadow = true;
  shell.receiveShadow = true;
  group.add(shell);
  let glowMesh = null;
  if (glow.length) {
    glow.forEach((g) => g.translate(cx, 0, cz));
    glowMesh = new THREE.Mesh(mergeGeometries(glow, false), unlitMaterial({ vertexColors: true }));
    // Lit panes lie on the wall they light: a declared decal, so a pane that lands flush cannot fight.
    Object.assign(glowMesh.material, { polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
    glow.forEach((g) => g.dispose());
    glowMesh.name = `${name}-glow`;
    group.add(glowMesh);
  }
  const moving = {};
  for (const m of movers) {
    const parts = m.glow ? m.parts : fillMat(m.parts);
    const mesh = new THREE.Mesh(mergeGeometries(parts, false),
      m.glow ? unlitMaterial({ vertexColors: true }) : propMaterial({ smooth: true }));
    parts.forEach((g) => g.dispose());
    mesh.name = `${name}-${m.name}`;
    mesh.position.set(cx + m.at[0], m.at[1], cz + m.at[2]);
    if (!m.glow) { mesh.castShadow = true; mesh.receiveShadow = true; }
    group.add(mesh);
    moving[m.name] = mesh;
  }
  const lights = sets.map((set) => {
    set.parts.forEach((g) => g.translate(cx, 0, cz));
    const mesh = new THREE.Mesh(mergeGeometries(set.parts, false), unlitMaterial({ vertexColors: true }));
    set.parts.forEach((g) => g.dispose());
    mesh.name = `${name}-${set.name}`;
    group.add(mesh);
    return mesh;
  });
  return { group, shell, glow: glowMesh, moving, lights };
}

/** An iron street lamp: a post, a bracket and a lantern. The lantern's panes go to `glow`. */
export function lampPost(solid, glow, x, z, y = LOT_Y, h = 3.1) {
  solid.push(cyl(0.11, 0.16, 0.3, x, y, z, c('iron'), 6));
  solid.push(cyl(0.05, 0.07, h - 0.3, x, y + 0.3, z, c('iron'), 6));
  solid.push(box(0.3, 0.05, 0.3, x, y + h, z, c('iron')));
  solid.push(pyramid(0.42, 0.42, 0.2, x, y + h + 0.37, z, c('iron')));
  glow.push(box(0.24, 0.32, 0.24, x, y + h + 0.05, z, c('lamp')));
}

/** Triangles and meshes under an object, for the doc's table. */
export function census(object) {
  let triangles = 0;
  let meshes = 0;
  object.traverse((o) => {
    if (!o.isMesh) return;
    meshes += 1;
    triangles += (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3;
  });
  return { triangles, meshes };
}
