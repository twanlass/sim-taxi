import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bakeColor, hash01, jitterVertices, propMaterial, stampEntry } from '../util/geo.js';
import { PALETTE, jitterColor } from '../palette.js';
import { makeRng } from '../util/rng.js';
import { KERB_H, MEDIAN_EDGE, PARK_EDGE, roundedRectShape } from './ground.js';
import { MEDIAN_W, medianRuns } from './grid.js';
import { planPond, pondParts, pondWaterMesh } from './pond.js';
import { getWaterStyle } from './riverwater.js';
import { clearBenches, courtParts, courtRect, planBoombox, planCourt } from './blacktop.js';
import { planSkatepark, skateparkParts, skateRect } from './skatepark.js';

/**
 * Where a tree of a given height puts its parts: how much of it is bare trunk, how big the crown
 * is, how high it rides and how far it hangs out sideways.
 *
 * Exported because the courtyard (`city/buildings.js`) has to reason about the tree it is about to
 * plant *before* it plants it — its whole problem is how much of one clears a wing — and a second
 * copy of these fractions is one that drifts. `trunk` is the fraction of the height under the
 * crown: the parks' tree is the broadleaf it always was, and the courtyard grows a leggier one for
 * a measured reason — see the note over `TREE_TRUNK` in `city/buildings.js`.
 */
export function treeShape(height, trunk = 0.42) {
  const trunkH = height * trunk;
  const crownR = height * 0.32;
  return {
    height,
    trunkH,
    crownR,
    // The crown's centre, and how far it hangs out over the trunk: `blob` scales each lobe to
    // 1.05 across and 0.9 tall, so neither of these is the radius.
    crownY: KERB_H + trunkH + crownR * 0.75,
    crownReach: crownR * 1.05,
  };
}

/**
 * Park tree — same construction as the terrain prototype's broadleaf, scaled for a city block.
 *
 * Exported because `city/buildings.js` plants the same tree in a courtyard, and a courtyard tree
 * that came out of a second generator would be a different tree: the whole point of it is that the
 * green rising out of a hollow block is the same green as the park two streets over. It takes a
 * height range rather than a scale because the courtyard has a hard floor on it — a tree that
 * doesn't clear the wings around it is a tree nobody ever sees.
 *
 * A caller that needs to know what it is getting draws the height itself and passes it in — that
 * is one draw off the same stream in the same place, so a tree handed its height is the tree it
 * would have grown anyway.
 *
 * `crowns`, if handed an array, collects each canopy lobe as `{ x, y, z, r, color, tx, tz }` — the
 * ellipsoid `city/canopyfuzz.js` dresses in leaf cards. Recorded, never drawn: it spends nothing
 * from `rng`, so a tree grown with it is the tree grown without it.
 *
 * **This is the only way to draw a tree, and it comes with two obligations the caller cannot opt
 * out of** (Tyler, 2026-10-12: "make sure we always draw trees the same way"):
 *
 * - The parts go into a mesh under `propMaterial({ smooth: true })`. The crowns carry soft normals
 *   (`softCrown`) that only a smooth material reads; under the flat default every facet lights on
 *   its own and the tree reads as a different, harder tree. Smooth costs the rest of the mesh
 *   nothing — `bakeColors` gives every face its own normal — so merge a tree in with whatever it
 *   stands beside and make that whole mesh smooth.
 * - Its leaf cards are automatic: every lobe is also recorded in `plantedCrowns()`, which is what
 *   main.js hands `createCanopyFuzz`. A new place that plants trees gets its leaves without being
 *   wired up, which is how the graveyard's first trees came out bald.
 *
 * `canopy` overrides the season's colour for one tree (the graveyard's).
 */
const planted = [];

/** Every canopy lobe `treeParts` has grown since the city was laid out — the leaf cards' input. */
export function plantedCrowns() {
  return planted;
}

/** Forget the last city's trees. `createLayout` calls it, since a new layout is a new city. */
export function clearPlantedCrowns() {
  planted.length = 0;
}

export function treeParts(x, z, rng, options = {}) {
  if (treeStyle === 'classic') return classicTree(x, z, rng, options, true).parts;
  return (STYLES[treeStyle] ?? STYLES.species)(treeKit(x, z, rng, options));
}

// `?trees=<style>`: `classic` is the crown as two or three big lobes, and the rest are listed in
// `STYLES` below. A switch on the module for the season's reason — five generators plant this tree
// and the style is one fact about the whole city. Set it before the city is built.
let treeStyle = 'species';
export function setTreeStyle({ classic = false, style = null } = {}) {
  treeStyle = classic ? 'classic' : (style && TREE_STYLES.includes(style) ? style : 'species');
}

/**
 * The classic tree: a trunk and two or three jittered lobes. Still run for every clumped tree too,
 * with `record` off and its geometry thrown away, because what it spends from `rng` is what every
 * draw after it in that stream was laid out against — the courtyards share a stream with the
 * buildings, so a tree that drew differently would move the city around it.
 */
function classicTree(x, z, rng, {
  low = 3.4, high = 5.6, height, trunk = 0.42, crowns = null, canopy: canopyBase = null,
} = {}, record = true) {
  const parts = [];
  const shape = treeShape(height ?? rng.range(low, high), trunk);
  const { trunkH, crownR: r, crownY: base } = shape;

  const trunkGeo = new THREE.CylinderGeometry(shape.height * 0.035, shape.height * 0.055, trunkH, 6);
  trunkGeo.translate(x, KERB_H + trunkH / 2, z);
  parts.push(bakeColor(trunkGeo, jitterColor(PALETTE.trunk, rng, { l: 0.05 })));

  // Canopy: a main blob plus a couple of smaller ones pushed into it. Overlapping solids read as
  // a fuller crown than a single sphere and hide the seams where they meet.
  //
  // Per-tree canopy tint, wider than the per-blob jitter below so the variation reads
  // tree-to-tree while the blobs of one crown stay siblings. Hashed from the trunk position
  // rather than drawn, same reason as the entry stamp (util/geo.js hash01): spending a draw
  // here would reshuffle every tree planted after this one.
  const canopy = new THREE.Color(canopyBase ?? autumnBase(x, z));
  const hsl = { h: 0, s: 0, l: 0 };
  canopy.getHSL(hsl);
  canopy.setHSL(
    (hsl.h + (hash01(x, z) - 0.5) * 0.07 + 1) % 1,
    THREE.MathUtils.clamp(hsl.s + (hash01(z, x) - 0.5) * 0.14, 0, 1),
    THREE.MathUtils.clamp(hsl.l + (hash01(x + z, x - z) - 0.5) * 0.10, 0.05, 0.95),
  );

  const blob = (radius, ox, oy, oz, detail) => {
    const geo = new THREE.IcosahedronGeometry(radius, detail);
    jitterVertices(geo, rng, radius * 0.1);
    geo.scale(1.05, 0.9, 1.05);
    geo.translate(x + ox, base + oy, z + oz);
    const tint = jitterColor(canopy, rng, { h: 0.02, l: 0.07 });
    parts.push(softCrown(bakeColor(geo, tint), x + ox, base + oy, z + oz));
    if (!record) return;
    const lobe = { x: x + ox, y: base + oy, z: z + oz, r: radius, color: tint, tx: x, tz: z };
    crowns?.push(lobe);
    planted.push(lobe);
  };

  blob(r, 0, 0, 0, 1);
  const lobes = rng.int(1, 2);
  for (let n = 0; n < lobes; n++) {
    const angle = rng.range(0, Math.PI * 2);
    const reach = r * rng.range(0.32, 0.5);   // less than r, so they always intersect the core
    blob(r * rng.range(0.55, 0.72), Math.cos(angle) * reach, rng.range(-0.1, 0.45) * r,
      Math.sin(angle) * reach, 0);
  }

  return { parts, shape, canopy };
}

// --- The clumped crown ---------------------------------------------------------
//
// The default tree. The classic crown was two or three big lobes lit as smooth ellipsoids, which at
// play zoom reads as one ball with leaf cards stuck in it (Tyler: "a sphere with alphad meshes
// tucked in"). A real broadleaf reads as **clumps**: masses of foliage each with its own lit top and
// shaded underside, with dark gaps between them where you see into the tree. So:
//
// - Five to nine small clumps on a spiral over a crown-sized envelope, top to just under the
//   equator, each its own ico lobe and its own leaf cards (which come out smaller with it — finer
//   leaf texture for free).
// - A dark **core** inside them, so a gap between clumps shows the inside of the tree rather than
//   the sky or the lawn behind it. Recorded as a lobe so the soft-normal probe knows it, but with
//   `fuzz: false` — its cards would all be buried under the clumps.
// - Every clump's normal is part its own sphere and part the whole crown's (`CLUMP_BLEND`): own
//   sphere alone and the tree is a bunch of grapes; crown alone and it is the ball again.
// - The shading the lights can't do, baked into the vertex colour (`crownShade`): the inside and
//   the underside of the crown are in the foliage's own shade. This is the cue that the classic tree
//   lacked entirely, and it costs nothing at draw time.
// - The trunk carries on up into the crown, and forks into limbs toward the lowest clumps, so the
//   short stretch between trunk and canopy is a Y rather than a pole stuck in a ball.
//
// No new material and no new shader: it is the same `propMaterial({ smooth: true })` mesh, so
// cold boot compiles exactly what it did. The cost is triangles — see `CLUMP_DETAIL`.
//
// All of its randomness comes off a stream seeded from the trunk's position, not the caller's
// `rng`: the caller's stream is spent exactly as the classic tree spends it (see `classicTree`).

const CLUMP_BLEND = 0.45;
// The core is the canopy colour at this fraction: dark enough to read as the inside of the tree.
const CORE_SHADE = 0.55;
const GOLDEN = Math.PI * (3 - Math.sqrt(5));

// A crown's envelope scale: `s` on the crown if it has one (a column, a spreading crown), else the
// lobe scale every crown had.
const envelope = (crown) => crown.s ?? CROWN_SCALE;

/**
 * How much light reaches a point inside a crown, as a multiplier on its colour. Outer and upper is
 * lit; the middle and the underside are inside the foliage. `crown` is `{ x, y, z, r, s? }`.
 */
export function crownShade(crown, px, py, pz) {
  const e = envelope(crown);
  const dx = (px - crown.x) / (crown.r * e[0]);
  const dy = (py - crown.y) / (crown.r * e[1]);
  const dz = (pz - crown.z) / (crown.r * e[2]);
  const radial = Math.hypot(dx, dy, dz);
  const k = crown.shadeDepth ?? 1;
  return THREE.MathUtils.clamp(1 - k * (0.52 - 0.44 * radial - 0.2 * dy), 0.5 - 0.1 * (k - 1), 1.04);
}

/** A point's normal on a clump: its own ellipsoid's, bent toward the whole crown's. */
export function clumpNormal(out, px, py, pz, cx, cy, cz, crown, blend = crown.blend ?? CLUMP_BLEND) {
  const own = new THREE.Vector3(
    (px - cx) / CROWN_SCALE[0] ** 2, (py - cy) / CROWN_SCALE[1] ** 2, (pz - cz) / CROWN_SCALE[2] ** 2,
  ).normalize();
  const e = envelope(crown);
  out.set((px - crown.x) / e[0] ** 2, (py - crown.y) / e[1] ** 2, (pz - crown.z) / e[2] ** 2).normalize();
  return out.multiplyScalar(blend).addScaledVector(own, 1 - blend).normalize();
}

// --- The kit every style builds from ---------------------------------------------

function treeKit(x, z, rng, options) {
  const classic = classicTree(x, z, rng, options, false);
  for (const geo of classic.parts) geo.dispose();
  const crowns = options.crowns ?? null;
  return {
    x, z, shape: classic.shape, canopy: classic.canopy, parts: [],
    pick: hash01(x * 0.71 - 3.3, z * 1.17 + 9.1),
    rng: makeRng(Math.floor(hash01(x * 1.31 + 7.7, z * 0.83 - 2.9) * 0xffffffff)),
    record(lobe) {
      crowns?.push(lobe);
      planted.push(lobe);
    },
  };
}

function addTrunk(kit, top, rBase, rTop, color, segments = 6) {
  const geo = new THREE.CylinderGeometry(rTop, rBase, top, segments);
  geo.translate(kit.x, KERB_H + top / 2, kit.z);
  kit.parts.push(bakeColor(geo, color));
}

function addLimb(kit, from, to, rBase, rTop, color) {
  const dir = to.clone().sub(from);
  const len = dir.length();
  const limb = new THREE.CylinderGeometry(rTop, rBase, len, 5);
  limb.translate(0, len / 2, 0);
  limb.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(THREE.Object3D.DEFAULT_UP, dir.normalize()));
  limb.translate(from.x, from.y, from.z);
  kit.parts.push(bakeColor(limb, color));
}

/** Limbs from a fork on the trunk out toward the lowest `n` clumps, stopping inside them. */
function addLimbs(kit, clumps, forkY, n, color) {
  const h = kit.shape.height;
  const from = new THREE.Vector3(kit.x, forkY, kit.z);
  for (const c of [...clumps].sort((a, b) => a.y - b.y).slice(0, n)) {
    const to = new THREE.Vector3(kit.x + (c.x - kit.x) * 0.8, c.y, kit.z + (c.z - kit.z) * 0.8);
    addLimb(kit, from, to, h * 0.022, h * 0.012, color);
  }
}

function addCore(kit, crown, { frac = 0.74, shade = CORE_SHADE, record = true } = {}) {
  const { x, z, rng } = kit;
  const r = crown.r * frac;
  const y = crown.y - crown.r * 0.05;
  const e = envelope(crown);
  const core = new THREE.IcosahedronGeometry(r, 1);
  jitterVertices(core, rng, r * 0.08);
  core.scale(e[0], e[1], e[2]);
  core.translate(crown.x, y, crown.z);
  const tint = kit.canopy.clone().multiplyScalar(shade);
  // softCrown assumes the default lobe scale; close enough for a lobe nobody sees the edge of.
  kit.parts.push(softCrown(bakeColor(core, tint), crown.x, y, crown.z));
  // Recorded at its longest semi-axis, so a stretched core (a birch's column) is still wholly
  // inside the radius anything reading the crowns takes it to have.
  if (record) kit.record({ x: crown.x, y, z: crown.z, r: r * Math.max(...e), color: tint, tx: x, tz: z, fuzz: false });
}

/** Clump centres on a golden-angle spiral over the crown's envelope, from `top` down to `bottom`. */
function placeClumps(kit, crown, { count, top = 1, bottom = -0.4, reach = [0.56, 0.66], size = [0.4, 0.52] }) {
  const { rng } = kit;
  const e = envelope(crown);
  const spin = rng.range(0, Math.PI * 2);
  const clumps = [];
  for (let k = 0; k < count; k++) {
    const t = (k + 0.5) / count;
    const dy = THREE.MathUtils.clamp(top - t * (top - bottom) + rng.jitter(0.08), -1, 1);
    const ring = Math.sqrt(Math.max(0, 1 - dy * dy));
    const phi = spin + k * GOLDEN + rng.jitter(0.35);
    const far = crown.r * rng.range(reach[0], reach[1]);
    clumps.push({
      x: crown.x + Math.cos(phi) * ring * far * e[0],
      y: crown.y + dy * far * e[1],
      z: crown.z + Math.sin(phi) * ring * far * e[2],
      r: crown.r * rng.range(size[0], size[1]),
    });
  }
  return clumps;
}

/**
 * The clumps themselves. `faceted` leaves the face normals alone (the low-poly look); otherwise
 * each clump's normal is bent toward the crown's and its colour is shaded by depth.
 */
function addClumps(kit, crown, clumps, {
  detail = 1, faceted = false, jitter = { h: 0.02, s: 0.04, l: 0.06 }, cards = {}, record = true,
} = {}) {
  const { rng } = kit;
  const n = new THREE.Vector3();
  for (const c of clumps) {
    const geo = new THREE.IcosahedronGeometry(c.r, detail);
    jitterVertices(geo, rng, c.r * (faceted ? 0.18 : 0.12));
    geo.scale(...CROWN_SCALE);
    geo.translate(c.x, c.y, c.z);
    const tint = jitterColor(c.color ?? kit.canopy, rng, jitter);
    const flat = bakeColor(geo, tint);
    const pos = flat.attributes.position;
    const col = flat.attributes.color;
    const nrm = flat.attributes.normal;
    for (let i = 0; i < pos.count; i++) {
      const px = pos.getX(i);
      const py = pos.getY(i);
      const pz = pos.getZ(i);
      const k = crownShade(crown, px, py, pz);
      col.setXYZ(i, tint.r * k, tint.g * k, tint.b * k);
      if (faceted) continue;
      clumpNormal(n, px, py, pz, c.x, c.y, c.z, crown);
      nrm.setXYZ(i, n.x, n.y, n.z);
    }
    kit.parts.push(flat);
    if (record) kit.record({ x: c.x, y: c.y, z: c.z, r: c.r, color: tint, tx: kit.x, tz: kit.z, crown, ...cards });
  }
}

// --- The styles --------------------------------------------------------------------
//
// `?trees=<style>`. `clumped` is the default; the rest are explorations to look at side by side,
// all sharing the kit above so each is a handful of numbers rather than a generator of its own.

/** The default: clumps round a dark core on a crown-shaped envelope, limbs into it. */
function clumpedTree(kit, crown = null, opts = {}) {
  const { height, trunkH, crownR: r, crownY: cy } = kit.shape;
  crown ??= { x: kit.x, y: cy, z: kit.z, r };
  const bark = opts.bark ?? jitterColor(PALETTE.trunk, kit.rng, { l: 0.05 });
  const count = opts.count ?? THREE.MathUtils.clamp(Math.round(3.5 + r * 2.4), 5, 9);
  const clumps = placeClumps(kit, crown, { count, ...opts.place });
  addTrunk(kit, opts.trunkTop ?? trunkH + r * 0.4, height * (opts.trunkBase ?? 0.055), height * 0.03, bark);
  addLimbs(kit, clumps, KERB_H + trunkH * 0.78, opts.limbs ?? 3, bark);
  addCore(kit, crown, opts.core);
  addClumps(kit, crown, clumps, opts.clumps);
  return kit.parts;
}

/** Shapes: the same clumped tree on four envelopes — round, column, spreading, weeping. */
function shapedTree(kit, which = kit.pick) {
  const { trunkH, crownR: r, crownY: cy } = kit.shape;
  const base = { x: kit.x, z: kit.z, r };
  if (which < 0.25) return clumpedTree(kit);
  if (which < 0.5) {
    // A column: narrow and tall, carried higher so its foot still clears the trunk's fork.
    const crown = { ...base, y: cy + r * 0.45, s: [0.6, 1.55, 0.6] };
    return clumpedTree(kit, crown, { count: 9, trunkTop: trunkH + r, place: { size: [0.34, 0.44] }, limbs: 2 });
  }
  if (which < 0.75) {
    // Spreading: wide and flat on a taller trunk, the shape of a big street plane or an oak.
    const crown = { ...base, y: cy + r * 0.15, s: [1.4, 0.6, 1.4] };
    return clumpedTree(kit, crown, {
      count: 11, limbs: 5, trunkTop: trunkH + r * 0.5, place: { top: 0.9, bottom: -0.2, size: [0.36, 0.48] },
    });
  }
  // Weeping: clumps carried round and down the sides, hanging below where a crown would stop.
  const crown = { ...base, y: cy + r * 0.1, s: [1.15, 1.05, 1.15] };
  return clumpedTree(kit, crown, {
    count: 11, limbs: 4, place: { top: 0.85, bottom: -0.95, reach: [0.66, 0.78], size: [0.32, 0.44] },
    core: { frac: 0.68 },
  });
}

/** A conifer: stacked cones, evergreen whatever the season. No cards: a cone's facets are its needles. */
function coniferTree(kit) {
  const { rng, x, z } = kit;
  const h = kit.shape.height * 1.1;
  const bark = jitterColor(PALETTE.trunk, rng, { l: 0.05 });
  addTrunk(kit, h * 0.5, h * 0.05, h * 0.025, bark);
  const green = jitterColor(PALETTE.conifer, rng, { h: 0.015, l: 0.05 });
  const tiers = 4;
  const foot = KERB_H + h * 0.24;
  const span = h - (foot - KERB_H);
  // Recorded so the tree counts as a tree to anything reading the crowns (the shot framing), with
  // no cards — see above.
  kit.record({ x, y: foot + span * 0.4, z, r: h * 0.2, color: green, tx: x, tz: z, fuzz: false });
  for (let k = 0; k < tiers; k++) {
    const t = k / tiers;
    const radius = h * 0.21 * (1 - t * 0.55);
    const tall = span * 0.4;
    const y = foot + span * t * 0.8 + tall / 2;
    const cone = new THREE.ConeGeometry(radius, tall, 8, 1);
    jitterVertices(cone, rng, radius * 0.08);
    cone.rotateY(rng.range(0, Math.PI));
    cone.translate(x, y, z);
    const tint = jitterColor(green, rng, { l: 0.04 });
    const geo = bakeColor(cone, tint);
    // Darker low and inside, like the clumps.
    const pos = geo.attributes.position;
    const col = geo.attributes.color;
    for (let i = 0; i < pos.count; i++) {
      const up = (pos.getY(i) - foot) / span;
      const out = Math.hypot(pos.getX(i) - x, pos.getZ(i) - z) / (h * 0.21);
      const k2 = THREE.MathUtils.clamp(0.62 + 0.3 * up + 0.25 * out, 0.55, 1.05);
      col.setXYZ(i, tint.r * k2, tint.g * k2, tint.b * k2);
    }
    kit.parts.push(geo);
  }
  return kit.parts;
}

/** A birch: slim pale trunk, a narrow airy crown of small clumps that goes gold in the fall. */
function birchTree(kit) {
  const { trunkH, crownR: r, crownY: cy } = kit.shape;
  const crown = { x: kit.x, y: cy + r * 0.35, z: kit.z, r: r * 0.9, s: [0.72, 1.35, 0.72] };
  const bark = jitterColor(PALETTE.birchBark, kit.rng, { l: 0.04 });
  kit.canopy = kit.canopy.clone().lerp(new THREE.Color(autumn ? PALETTE.foliageGold : PALETTE.birchLeaf), 0.7);
  return clumpedTree(kit, crown, {
    bark, trunkBase: 0.038, count: 8, limbs: 2, trunkTop: trunkH + r * 0.9,
    place: { size: [0.3, 0.4], reach: [0.62, 0.72] }, core: { frac: 0.55, shade: 0.7 },
    clumps: { cards: { density: 0.8 } },
  });
}

/** Species: a park's mix — oak, maple, conifer, birch — picked off the trunk's position. */
function speciesTree(kit) {
  const p = kit.pick;
  if (p < 0.32) {
    // Oak: broad, lumpy, a lot of clumps, a heavy trunk.
    const { crownR: r, crownY: cy } = kit.shape;
    const crown = { x: kit.x, y: cy + r * 0.05, z: kit.z, r, s: [1.22, 0.82, 1.22] };
    return clumpedTree(kit, crown, { count: 11, limbs: 4, trunkBase: 0.07, place: { size: [0.36, 0.5], bottom: -0.3 } });
  }
  if (p < 0.6) {
    // Maple: the round crown, denser.
    return clumpedTree(kit, null, { count: 10, place: { size: [0.38, 0.48] } });
  }
  if (p < 0.8) return coniferTree(kit);
  return birchTree(kit);
}

/** All cards: no solid crown but a small dark heart for depth and a shadow; the leaves are the tree. */
function cardTree(kit) {
  const { height, trunkH, crownR: r, crownY: cy } = kit.shape;
  const crown = { x: kit.x, y: cy, z: kit.z, r };
  const bark = jitterColor(PALETTE.trunk, kit.rng, { l: 0.05 });
  addTrunk(kit, trunkH + r * 0.5, height * 0.055, height * 0.03, bark);
  const clumps = placeClumps(kit, crown, { count: 7, size: [0.42, 0.55] });
  addLimbs(kit, clumps, KERB_H + trunkH * 0.78, 4, bark);
  addCore(kit, crown, { frac: 0.45, shade: 0.45, record: false });
  for (const c of clumps) {
    const tint = jitterColor(kit.canopy, kit.rng, { h: 0.02, s: 0.04, l: 0.06 });
    kit.record({ x: c.x, y: c.y, z: c.z, r: c.r, color: tint, tx: kit.x, tz: kit.z, crown,
      fill: true, density: 3.2, cardScale: 1.2, keepBack: true });
  }
  return kit.parts;
}

/** Stylised: big faceted gems, flat-lit, two-tone, no cards — the low-poly toy look. */
function lowpolyTree(kit) {
  const { height, trunkH, crownR: r, crownY: cy } = kit.shape;
  const crown = { x: kit.x, y: cy, z: kit.z, r, shadeDepth: 1.3 };
  const bark = jitterColor(PALETTE.trunk, kit.rng, { l: 0.05 });
  addTrunk(kit, trunkH + r * 0.3, height * 0.06, height * 0.04, bark, 5);
  const clumps = [{ x: kit.x, y: cy, z: kit.z, r: r * 0.95 }];
  const angle = kit.rng.range(0, Math.PI * 2);
  for (let k = 0; k < 2; k++) {
    const a = angle + k * 2.4;
    clumps.push({ x: kit.x + Math.cos(a) * r * 0.5, y: cy + r * (k ? 0.35 : -0.15), z: kit.z + Math.sin(a) * r * 0.5, r: r * 0.6 });
  }
  addClumps(kit, crown, clumps, { detail: 0, faceted: true, cards: { fuzz: false } });
  return kit.parts;
}

/** More real: an uneven, leaning crown of many small clumps, deep shade, finer and denser leaves. */
function realTree(kit) {
  const { rng } = kit;
  const { crownR: r, crownY: cy } = kit.shape;
  const lean = rng.range(0, Math.PI * 2);
  const crown = {
    x: kit.x + Math.cos(lean) * r * 0.12, y: cy + r * 0.05, z: kit.z + Math.sin(lean) * r * 0.12, r,
    s: [rng.range(1.0, 1.2), rng.range(0.8, 1.0), rng.range(1.0, 1.2)], blend: 0.35, shadeDepth: 1.25,
  };
  const clumps = placeClumps(kit, crown, { count: 13, bottom: -0.55, reach: [0.5, 0.75], size: [0.26, 0.44] });
  // Every other clump gets a smaller one budding off it, so the outline goes lumpy at two scales.
  for (const c of clumps.slice(0, 13).filter((_, i) => i % 2 === 0)) {
    const a = rng.range(0, Math.PI * 2);
    clumps.push({ x: c.x + Math.cos(a) * c.r * 0.7, y: c.y + rng.range(-0.2, 0.5) * c.r, z: c.z + Math.sin(a) * c.r * 0.7, r: c.r * 0.6 });
  }
  const { height, trunkH } = kit.shape;
  const bark = jitterColor(PALETTE.trunk, rng, { l: 0.06 });
  addTrunk(kit, trunkH + r * 0.5, height * 0.06, height * 0.028, bark, 7);
  addLimbs(kit, clumps, KERB_H + trunkH * 0.72, 5, bark);
  addCore(kit, crown, { frac: 0.7, shade: 0.42 });
  addClumps(kit, crown, clumps, {
    jitter: { h: 0.035, s: 0.06, l: 0.09 }, cards: { density: 1.5, cardScale: 1.15 },
  });
  return kit.parts;
}

// --- Card crowns in many shapes (`?trees=cardshapes`) --------------------------------
//
// The all-card crown, but with the shape language mixed: a park of round crowns reads as one tree
// repeated, so each tree picks one of seven outlines off its trunk position. Each is a list of
// card lobes (`fill`, so the cards fill the volume rather than coat it) over a small dark heart per
// mass, which is what gives the tree its shadow and its depth.

function cardLobes(kit, crown, clumps, { density = 3.2, cardScale = 1.2, s = null } = {}) {
  for (const c of clumps) {
    const tint = jitterColor(c.color ?? kit.canopy, kit.rng, { h: 0.02, s: 0.04, l: 0.06 });
    // `?trees=quads`: the same lobes, but each drawn as a few big leaf-mass cards (canopyfuzz.js).
    if (kit.mass) {
      kit.record({ x: c.x, y: c.y, z: c.z, r: c.r, color: tint, tx: kit.x, tz: kit.z, crown, mass: true });
      continue;
    }
    kit.record({
      x: c.x, y: c.y, z: c.z, r: c.r, color: tint, tx: kit.x, tz: kit.z, crown,
      fill: true, density, cardScale, keepBack: true, s: c.s ?? s,
    });
  }
}

/** A flat ring of clumps at one height: a tier of a layered tree or of a cone. */
function ringClumps(kit, cx, y, cz, radius, count, size, s = null) {
  const spin = kit.rng.range(0, Math.PI * 2);
  const out = [{ x: cx, y, z: cz, r: size * 1.1, s }];
  for (let k = 0; k < count; k++) {
    const a = spin + (k / count) * Math.PI * 2 + kit.rng.jitter(0.3);
    const far = radius * kit.rng.range(0.75, 1);
    out.push({ x: cx + Math.cos(a) * far, y: y + kit.rng.jitter(size * 0.25), z: cz + Math.sin(a) * far,
      r: size * kit.rng.range(0.8, 1.1), s });
  }
  return out;
}

function cardShapeTree(kit) {
  const { rng, x, z } = kit;
  const { height, trunkH, crownR: r, crownY: cy } = kit.shape;
  const bark = jitterColor(PALETTE.trunk, rng, { l: 0.05 });
  const fork = KERB_H + trunkH * 0.78;
  const p = kit.pick;
  // Kept small: past ~0.4 of a mass the heart shows through the cards as a smooth dark ball.
  const core = (crown, frac = 0.35) => addCore(kit, crown, { frac: Math.min(frac, 0.4), shade: 0.4, record: false });

  if (p < 0.15) {
    // Column: a tall narrow flame, a poplar or a cypress. Taller than the tree it replaces.
    const crown = { x, y: cy + r * 0.7, z, r, s: [0.5, 1.8, 0.5] };
    addTrunk(kit, trunkH + r, height * 0.05, height * 0.025, bark);
    core(crown, 0.5);
    cardLobes(kit, crown, placeClumps(kit, crown, { count: 9, top: 1, bottom: -0.9, reach: [0.35, 0.55], size: [0.32, 0.42] }));
    return kit.parts;
  }
  if (p < 0.3) {
    // Cone: a spruce of card rings, wide at the foot and coming to a point.
    const tiers = 5;
    const foot = KERB_H + height * 0.2;
    const span = height * 1.05 - (foot - KERB_H);
    addTrunk(kit, height * 0.6, height * 0.05, height * 0.02, bark);
    const crown = { x, y: foot + span * 0.4, z, r: height * 0.28, s: [0.8, 1.5, 0.8] };
    core(crown, 0.55);
    const green = PALETTE.conifer;
    for (let k = 0; k < tiers; k++) {
      const t = k / (tiers - 1);
      const ring = ringClumps(kit, x, foot + span * t * 0.88, z, height * 0.2 * (1 - t * 0.85),
        Math.round(6 - t * 4), height * (0.11 - t * 0.04), [1.05, 0.6, 1.05]);
      for (const c of ring) c.color = green;
      cardLobes(kit, crown, ring, { cardScale: 1.0 });
    }
    return kit.parts;
  }
  if (p < 0.45) {
    // Umbrella: a wide flat top on a tall bare trunk, an acacia or a stone pine.
    const top = trunkH + r * 0.9;
    const crown = { x, y: KERB_H + top + r * 0.1, z, r, s: [1.65, 0.42, 1.65] };
    addTrunk(kit, top, height * 0.05, height * 0.03, bark);
    const clumps = placeClumps(kit, crown, { count: 11, top: 0.9, bottom: -0.25, reach: [0.55, 0.8], size: [0.34, 0.46] });
    addLimbs(kit, clumps, KERB_H + top * 0.7, 5, bark);
    core(crown, 0.5);
    cardLobes(kit, crown, clumps, { s: [1.25, 0.55, 1.25] });
    return kit.parts;
  }
  if (p < 0.6) {
    // Tiered: two or three flat layers with sky between them, a cloud-pruned pine.
    const tiers = 2 + (rng.next() < 0.5 ? 1 : 0);
    const top = height * 0.95;
    addTrunk(kit, top, height * 0.05, height * 0.022, bark);
    for (let k = 0; k < tiers; k++) {
      const t = k / tiers;
      const y = KERB_H + height * (0.42 + t * 0.5);
      const spread = r * (1.1 - t * 0.45);
      const crown = { x, y, z, r: spread, s: [1.4, 0.45, 1.4] };
      const side = rng.range(0, Math.PI * 2);
      const ox = Math.cos(side) * spread * 0.25;
      const oz = Math.sin(side) * spread * 0.25;
      addLimb(kit, new THREE.Vector3(x, y - spread * 0.3, z), new THREE.Vector3(x + ox * 2, y, z + oz * 2),
        height * 0.018, height * 0.01, bark);
      const ring = ringClumps(kit, x + ox, y, z + oz, spread * 0.65, 4 + (k ? 0 : 1), spread * 0.42, [1.2, 0.5, 1.2]);
      core({ ...crown, x: x + ox, z: z + oz }, 0.4);
      cardLobes(kit, crown, ring);
    }
    return kit.parts;
  }
  if (p < 0.72) {
    // Vase: stems splaying out of a low fork into a crown wider at the top than the bottom, an elm.
    const crown = { x, y: cy + r * 0.25, z, r, s: [1.3, 0.85, 1.3] };
    addTrunk(kit, trunkH * 0.6, height * 0.06, height * 0.04, bark);
    const clumps = placeClumps(kit, crown, { count: 10, top: 0.95, bottom: 0.0, reach: [0.6, 0.8], size: [0.36, 0.46] });
    addLimbs(kit, clumps, KERB_H + trunkH * 0.5, 5, bark);
    core(crown, 0.45);
    cardLobes(kit, crown, clumps);
    return kit.parts;
  }
  if (p < 0.86) {
    // Weeping: a mop of cards hanging round the sides to near the ground.
    const crown = { x, y: cy + r * 0.15, z, r, s: [1.2, 1.15, 1.2] };
    addTrunk(kit, trunkH + r * 0.6, height * 0.055, height * 0.03, bark);
    const clumps = placeClumps(kit, crown, { count: 12, top: 0.85, bottom: -1, reach: [0.7, 0.85], size: [0.3, 0.42] });
    addLimbs(kit, clumps.filter((c) => c.y > cy), fork, 4, bark);
    core(crown, 0.5);
    cardLobes(kit, crown, clumps, { s: [0.85, 1.35, 0.85] });
    return kit.parts;
  }
  // Lollipop: a small tight ball high on a slim trunk, a clipped street tree.
  const ball = r * 0.7;
  const crown = { x, y: cy + r * 0.45, z, r: ball };
  addTrunk(kit, trunkH + r * 0.5, height * 0.04, height * 0.025, bark);
  core(crown, 0.55);
  cardLobes(kit, crown, placeClumps(kit, crown, { count: 6, reach: [0.4, 0.55], size: [0.45, 0.55] }), { density: 2.6 });
  return kit.parts;
}

// --- Crowns built from solid pieces (`?trees=cubes…`, `?trees=spheres…`) -----------------
//
// No cards and no alpha at all: the silhouette is a pile of cubes or spheres inside the same four
// envelopes the species use (a broad oak, a round maple, a cone, a column). Three switches, all in
// the style's name: the piece (`cubes` or `spheres`), how many (a handful, or `-many`), and how it
// is lit — each piece by its own normals, or (`-soft`) every piece by the one big ellipsoid around
// the whole crown, the usual game trick that makes a pile of parts light as one mass.

/** A point inside a crown's envelope (`kind` 'cone' fills a cone instead), biased out to its skin. */
function pointInCrown(rng, crown, kind) {
  const e = envelope(crown);
  if (kind === 'cone') {
    const t = Math.pow(rng.next(), 0.8);
    const a = rng.range(0, Math.PI * 2);
    const d = (1 - t) * Math.sqrt(rng.range(0.3, 1));
    return [crown.x + Math.cos(a) * d * crown.r, crown.y + (t * 2 - 1) * crown.r * e[1], crown.z + Math.sin(a) * d * crown.r];
  }
  const y = rng.range(-0.75, 1);
  const a = rng.range(0, Math.PI * 2);
  const ring = Math.sqrt(1 - y * y);
  const d = rng.range(0.35, 0.8);
  return [crown.x + Math.cos(a) * ring * d * crown.r * e[0], crown.y + y * d * crown.r * e[1],
    crown.z + Math.sin(a) * ring * d * crown.r * e[2]];
}

function pieceTree(kit, { piece, many, soft }) {
  const { rng, x, z } = kit;
  const { height, trunkH, crownR: r, crownY: cy } = kit.shape;
  const p = kit.pick;
  let crown;
  let kind = 'round';
  let canopy = kit.canopy;
  if (p < 0.32) crown = { x, y: cy + r * 0.05, z, r, s: [1.25, 0.8, 1.25] };
  else if (p < 0.6) crown = { x, y: cy, z, r };
  else if (p < 0.8) {
    kind = 'cone';
    crown = { x, y: KERB_H + height * 0.62, z, r: height * 0.24, s: [1, 1.9, 1] };
    canopy = new THREE.Color(PALETTE.conifer);
  } else crown = { x, y: cy + r * 0.4, z, r: r * 0.85, s: [0.65, 1.45, 0.65] };
  const blocky = piece === 'cubes';
  const bark = jitterColor(PALETTE.trunk, rng, { l: 0.05 });
  // A square trunk under a crown of cubes, a round one under spheres.
  const trunkTop = kind === 'cone' ? height * 0.5 : trunkH + r * 0.4;
  const trunk = new THREE.CylinderGeometry(height * 0.035, height * 0.05, trunkTop, blocky ? 4 : 6);
  if (blocky) trunk.rotateY(Math.PI / 4);
  trunk.translate(x, KERB_H + trunkTop / 2, z);
  kit.parts.push(bakeColor(trunk, bark));
  kit.record({ x: crown.x, y: crown.y, z: crown.z, r: crown.r * Math.max(...envelope(crown)), color: canopy,
    tx: x, tz: z, fuzz: false });

  // A handful: 7 big pieces. Many: 26 small ones. Sized so either fills the same envelope.
  const count = many ? 26 : 7;
  const size = many ? [0.26, 0.36] : [0.5, 0.64];
  const grid = crown.r * size[0] * 0.5;
  const pieces = [];
  // Always one at the heart, so a handful never leaves a hole through the middle.
  pieces.push({ at: [crown.x, crown.y, crown.z], s: crown.r * size[1] * (kind === 'cone' ? 0.8 : 1) });
  for (let k = 1; k < count; k++) {
    let at = pointInCrown(rng, crown, kind);
    // Cubes snap to a grid, so the crown reads as stacked blocks rather than a scattered pile.
    if (blocky) at = at.map((v, i) => (i === 1 ? Math.round((v - crown.y) / grid) * grid + crown.y : Math.round((v - (i ? crown.z : crown.x)) / grid) * grid + (i ? crown.z : crown.x)));
    let sz = crown.r * rng.range(size[0], size[1]);
    if (kind === 'cone') sz *= 1 - 0.5 * ((at[1] - crown.y) / (crown.r * 1.9) + 1) / 2;
    pieces.push({ at, s: sz });
  }

  const n = new THREE.Vector3();
  const e = envelope(crown);
  for (const piece of pieces) {
    const [px, py, pz] = piece.at;
    let geo;
    if (blocky) {
      geo = new THREE.BoxGeometry(piece.s, piece.s, piece.s);
    } else {
      geo = new THREE.IcosahedronGeometry(piece.s * 0.62, 1);
    }
    geo.translate(px, py, pz);
    const tint = jitterColor(canopy, rng, { h: 0.02, s: 0.04, l: 0.07 });
    const flat = bakeColor(geo, tint);
    const pos = flat.attributes.position;
    const col = flat.attributes.color;
    const nrm = flat.attributes.normal;
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vy = pos.getY(i);
      const vz = pos.getZ(i);
      const k = crownShade(crown, vx, vy, vz);
      col.setXYZ(i, tint.r * k, tint.g * k, tint.b * k);
      if (soft) {
        // Every piece lit as the one big ellipsoid round the crown.
        n.set((vx - crown.x) / e[0] ** 2, (vy - crown.y) / e[1] ** 2, (vz - crown.z) / e[2] ** 2).normalize();
        nrm.setXYZ(i, n.x, n.y, n.z);
      } else if (!blocky) {
        // A sphere lit as its own sphere; a cube keeps the face normals bakeColor gave it.
        n.set(vx - px, vy - py, vz - pz).normalize();
        nrm.setXYZ(i, n.x, n.y, n.z);
      }
    }
    kit.parts.push(flat);
  }
  return kit.parts;
}

const PIECE_STYLES = {};
for (const piece of ['cubes', 'spheres']) {
  for (const many of [false, true]) {
    for (const soft of [false, true]) {
      PIECE_STYLES[`${piece}${many ? '-many' : ''}${soft ? '-soft' : ''}`] = (kit) => pieceTree(kit, { piece, many, soft });
    }
  }
}

const STYLES = {
  clumped: (kit) => clumpedTree(kit),
  shapes: (kit) => shapedTree(kit),
  species: speciesTree,
  cards: cardTree,
  cardshapes: cardShapeTree,
  ...PIECE_STYLES,
  quads: (kit) => {
    kit.mass = true;
    return cardShapeTree(kit);
  },
  lowpoly: lowpolyTree,
  real: realTree,
};
export const TREE_STYLES = ['classic', ...Object.keys(STYLES)];

// Fall: most broadleaves have turned. Which colour a tree went is a hash of its trunk position, on
// a hash of its own so it is independent of the tint jitter above, and spends no draw — so the
// season can be switched off (`?fall=off`) without moving a single tree. A third stay green: a
// park that has turned completely reads as a different palette rather than as autumn, and the
// green is also what makes the colour next to it read as a *change*.
//
// A switch on the module rather than an argument, because three generators plant this tree (the
// parks, the medians, the courtyards) and the season is one fact about the whole city. Set it
// before the city is built.
let autumn = true;
let classic = false;
// `classic` is the first, higher-contrast autumn (`?foliage=classic`, palette.js).
export function setAutumn(on, { classicColours = false } = {}) {
  autumn = Boolean(on);
  classic = Boolean(classicColours);
}

/** The base canopy colour a broadleaf standing at (x, z) wears this season. */
export function autumnBase(x, z) {
  if (!autumn) return PALETTE.foliage;
  const h = hash01(x * 0.37 + 19.3, z * 0.53 - 7.1);
  if (h < 0.32) return PALETTE.foliage;
  if (h < 0.52) return classic ? PALETTE.foliageGoldClassic : PALETTE.foliageGold;
  if (h < 0.8) return classic ? PALETTE.foliageOrangeClassic : PALETTE.foliageOrange;
  return classic ? PALETTE.foliageRedClassic : PALETTE.foliageRed;
}

// The lobe's ellipsoid normal at every vertex, so the crown lights as one soft mass rather than
// as twenty facets. Taken off the ellipsoid rather than averaged from the faces: the jitter makes
// neighbouring faces disagree by up to the jitter's own slope, and averaging those keeps a mottle
// the radial direction doesn't have. It is also what the leaf cards (city/canopyfuzz.js) carry, so
// card and crown light identically. Only reaches the screen through a `propMaterial({ smooth })` —
// under the flat-shaded default this attribute is ignored.
const CROWN_SCALE = [1.05, 0.9, 1.05];
function softCrown(geo, cx, cy, cz) {
  const pos = geo.attributes.position;
  const nrm = geo.attributes.normal;
  const n = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    n.set(
      (pos.getX(i) - cx) / CROWN_SCALE[0] ** 2,
      (pos.getY(i) - cy) / CROWN_SCALE[1] ** 2,
      (pos.getZ(i) - cz) / CROWN_SCALE[2] ** 2,
    ).normalize();
    nrm.setXYZ(i, n.x, n.y, n.z);
  }
  nrm.needsUpdate = true;
  return geo;
}

// --- Flower beds --------------------------------------------------------------
//
// What grows on an arterial's median. The *park* tree was tried there first and the camera is why
// it is not: it looks down at 33°, so anything of height h hides the ground within 1.54h behind
// it, and what sits behind a median is the far carriageway of the road the player is most likely
// to be driving down. That lane centre is 3.33 across — 4.71 along the view diagonal — which even
// a stunted 2.9-unit tree reaches past. A bed tops out at 0.36 above the island and casts 0.55 of
// occlusion, so the question stops being "how often does this hide a car" and simply goes away.
//
// It also suits the strip better. A median is a planter, not a verge, and a row of bedding is what
// a city puts in one — with the odd small ornamental standing in the bedding, which is what a city
// puts in one too. See `MEDIAN_TREE_H` below for the height that buys back the sightline.

/** Bed proportions. Flat and wide: it is read from above, and only ever from above. */
const BED_SQUASH = 0.42;         // dome height as a fraction of its radius
const BLOOM_R = 0.16;
// How far `jitterVertices` can throw a mound's corners past its nominal radius. Placement has to
// budget for it: at 0.62 of radius that is 0.09 of extra reach, which is most of the 0.15 of kerb
// an island leaves showing — a bed placed on its nominal radius alone spills into the road.
const BED_SPREAD = 0.14;
/** How far out on its mound a bloom may sit, and the top of its own size jitter. */
const BLOOM_REACH = 0.82;
const BLOOM_R_MAX = 1.2;

/**
 * One bed: a low foliage mound with blooms sitting in it.
 *
 * **A single flower is not a thing this game can draw.** At play zoom 1 world unit is 7.7px, so a
 * bloom is under two pixels and a stem is nothing at all. What has to read is the *bed* — a
 * 1.0–1.3 unit patch, 8–10px of colour against the median's grass — so the geometry spends itself
 * on a mound wide enough to see and dots the blooms over it, rather than on stems nobody resolves.
 */
export function flowerBedParts(x, z, rng, { radius }) {
  const parts = [];

  // The foliage under the flowers, in the same green the trees wear rather than the grass's own —
  // a mound in `park` would be a bump in the lawn instead of something planted in it.
  //
  // Centred **on** the island's surface rather than above it, so the bottom half is buried and what
  // shows is a dome of height `radius · BED_SQUASH`. Half a sphere of geometry goes to waste and
  // that is the cheaper mistake: a squashed ball resting on the grass has a visible underside seam
  // at this camera angle, and nudging it down by hand is one more number to keep in step with the
  // bloom heights below.
  const mound = new THREE.IcosahedronGeometry(radius, 0);
  jitterVertices(mound, rng, radius * BED_SPREAD);
  mound.scale(1, BED_SQUASH, 1);
  mound.translate(x, KERB_H, z);
  parts.push(bakeColor(mound, jitterColor(PALETTE.foliage, rng, { l: 0.05 })));

  // Blooms sitting *on* that dome. Its surface height falls off as `sqrt(1 - (d/r)²)`, and getting
  // this wrong is invisible in the code and total on screen: the first version placed them at the
  // dome's *centre* height, which is below its own surface everywhere, so every bloom in the city
  // was inside the mound and the beds rendered as plain green lumps.
  //
  // `sqrt` on the radial draw spreads them by *area* — without it a uniform draw crowds them into
  // the middle and leaves the rim, which is the part that gives the bed its size, bare.
  // Densely enough that the blooms, not the mound, are what the bed *is*: 20–30 heads of radius
  // 0.16 over a disc of ~0.55 come to twice the disc's own area, so they pile over each other and
  // the green survives only where the mound shows past them. Sparser reads as a shrub with dots
  // on it, which is what the first pass at half this size and count looked like at play zoom.
  const count = rng.int(20, 30);
  for (let n = 0; n < count; n++) {
    const angle = rng.range(0, Math.PI * 2);
    const reach = radius * Math.sqrt(rng.next()) * BLOOM_REACH;
    const r = BLOOM_R * rng.range(0.85, BLOOM_R_MAX);
    const dome = radius * BED_SQUASH * Math.sqrt(1 - (reach / radius) ** 2);

    // An octahedron, not the icosahedron the mound uses: 8 triangles against 20, and at the three
    // or four pixels a bloom occupies the two are indistinguishable. The city carries ~1,300 of
    // these, so the choice is most of the props mesh: measured at this density, 118ms and 16.4k
    // triangles against 166ms and 31.8k for the icosahedron.
    //
    // Each head turned about its own axis by a hashed angle. Unturned, all ~1,300 share the same
    // eight face directions, and piled two deep a pair now and then lands with a face on the same
    // plane as its neighbour's — a pixel or two of tie in every city (tools/zfight.mjs). Hashed off
    // the position rather than drawn, so nothing downstream of the props stream reshuffles.
    const head = new THREE.OctahedronGeometry(r, 0);
    head.scale(1, 0.62, 1);
    head.rotateY(hash01(x + Math.cos(angle) * reach, z + Math.sin(angle) * reach) * Math.PI / 2);
    head.translate(
      x + Math.cos(angle) * reach,
      KERB_H + dome + r * 0.45,
      z + Math.sin(angle) * reach,
    );
    // Drawn per bloom rather than per bed. A bed used to be one species, which is the tidier
    // thing for a city to plant and the duller thing to look at — at this size the whole payload
    // of a flower bed is that it is *many colours at once*, and a monochrome one is a coloured
    // lump. Seven to draw from and twenty draws puts four or five in every bed.
    const bloom = rng.pick(PALETTE.bloom);
    parts.push(bakeColor(head, jitterColor(bloom, rng, { h: 0.015, l: 0.06 })));
  }

  return parts;
}

// Where the grass on an island stops. Derived off the ground mesh's own inset, not copied.
const BED_ROOM = MEDIAN_W / 2 - MEDIAN_EDGE;
const BED_R_LOW = 0.55;
const BED_R_HIGH = 0.80;
// Beds are spaced along the island rather than scattered, for the reason the park benches are: a
// pair of random draws puts them at the same end about as often as it spaces them. A 1.0 pitch
// against beds 1.1–1.6 across means every one of them overlaps its neighbours, which is the point
// — at six on an 8.4-unit island and four on a 7.07 the "bed" stops being a discrete object and
// the island simply reads as planted end to end. Overlapping mounds get that with no second kind
// of geometry, and the wasted interior faces are a one-off merge cost, not a per-frame one.
const BED_PITCH = 1.0;
// Clear of the island's stadium caps, so a bed's own circle is measured against the straight part.
const BED_END_GAP = MEDIAN_W / 2 + 0.1;
/** Where the grass on an island stops — see `BED_ROOM` above. Exported for the probe. */
export const MEDIAN_BED_ROOM = BED_ROOM;

// --- The small tree standing in the bedding -----------------------------------
//
// The note over the beds is why a *park* tree cannot stand on a median, and what it is really a
// statement about is height, not about trees. The sightline climbs 0.92 for every unit it travels
// in both x and z, so a vertex at height y on the island hides the ground `y / 0.92` further
// across the road, and the one thing that must stay visible is the far carriageway — lane centre
// `laneOffX` = 3.33 from the island's spine. A 5.6-unit park tree buries it. A 2.9-unit one still
// casts to 3.79. Somewhere under 2.4 the shadow stops reaching the lane at all, and what is left
// is an ornamental: a clear stem with a crown the size of the bed it grows out of, which is the
// thing a city actually plants in a central reservation.
//
// Exported so the probe can sample the tail itself rather than restate a number from this comment.
// The range is set off a *measurement of the built geometry* rather than off `treeShape`, and the
// difference is not academic: two things reach further than `crownReach` says — the crown's extra
// lobes sit up to 0.5r out with a radius of their own, and `jitterVertices` throws every corner
// another 0.1r — and together they are worth about a fifth of the whole clearance. The top of the
// range was picked by building 20,000 trees at it and taking the furthest vertex any of them
// produced: at 1.95 that is a cast of 3.23, inside the 3.33 with a tenth to spare, while the 2.1
// the first cut used casts 3.45 and crosses the lane. A 12-city sweep of the real planner never
// once reached 3.45, which is the point — it is a jitter tail, so it has to be found by sampling
// the geometry rather than by looking at a city.
//
// The number that actually matters is better again: nothing a whole unit above the road is shaded
// past 2.15, and the far lane's near flank is 2.48 out. No part of a car above knee height is ever
// behind one of these. `tools/probe.mjs` re-measures both on the real geometry every run; that
// check is the whole reason this is a small tree and not a tree.
export const MEDIAN_TREE_H = [1.65, 1.95];
// Leggier than the park's 0.42, for the reason the courtyard's is (`TREE_TRUNK`, buildings.js) and
// one more: the crown has to clear the bed it stands in. At the bottom of the range that puts the
// underside of the canopy 1.09 up — 0.40 clear of the mound's own 0.69 — so the bed reads as
// bedding around a stem rather than as a shrub with a trunk through it. The crown stays over the
// island either way: 0.75 off the spine at its widest against the 1.05 of grass there is.
export const MEDIAN_TREE_TRUNK = 0.5;
// One tree per this much usable island, so the 8.4-unit runs get two and the 7.07s get one. Their
// crowns are ~1.35 across and two trees on a long run land 2.9 apart, which is a row of two trees
// and not one lump; at a 1.4 pitch they touch and the island reads as a hedge.
const MEDIAN_TREE_PITCH = 3.2;
// And not on every island. An arterial planted uniformly end to end is a texture rather than a
// street — the variation is the point, and a bare run of pure bedding is what the trees read
// against.
const MEDIAN_TREE_CHANCE = 0.6;

/**
 * Where the beds go on every median in the city.
 *
 * Split out and exported for the same reason `planParkFurniture` is: placement is the part with a
 * rule in it, and `tools/probe.mjs` asserts the rule — no bed may overhang its island's kerb into
 * the carriageway, which is a thing you cannot see in a merged mesh.
 */
export function planMedianBeds(rng, runs) {
  const beds = [];
  // The beds each run got, in the order they were laid — the tree pass below needs them back.
  const islands = [];

  for (const run of runs) {
    const usable = (run.to - run.from) - BED_END_GAP * 2;
    if (usable <= 0) continue;

    const count = Math.max(2, Math.round(usable / BED_PITCH));
    const centre = run.axis === 'x' ? (run.z0 + run.z1) / 2 : (run.x0 + run.x1) / 2;
    const mine = [];
    islands.push({ run, usable, centre, beds: mine });

    for (let n = 0; n < count; n++) {
      const radius = rng.range(BED_R_LOW, BED_R_HIGH);
      // What the bed actually occupies — the number placement is bounded by, and the one the probe
      // measures against.
      //
      // Two things can be the outermost, and which one wins changes with the bed's size. The mound
      // reaches `radius · (1 + BED_SPREAD)` once `jitterVertices` has thrown its corners about; the
      // rim blooms reach `0.82 · radius + BLOOM_R`. The mound is wider on a big bed and the blooms
      // are wider on a small one — at the bottom of the range they now stick out 0.016 past it —
      // so taking the mound alone would let a small bed's flowers hang over the kerb, which is the
      // exact thing this bound exists to prevent.
      const footprint = Math.max(
        radius * (1 + BED_SPREAD),
        radius * BLOOM_REACH + BLOOM_R * BLOOM_R_MAX,
      );
      const even = run.from + BED_END_GAP + usable * ((n + 0.5) / count);
      const along = THREE.MathUtils.clamp(even + rng.range(-0.25, 0.25),
        run.from + BED_END_GAP, run.to - BED_END_GAP);
      // A bed narrower than the strip may sit a little off the centreline, which stops a row of
      // them reading as a dotted line painted down the middle. Bounded by its own radius, so the
      // widest bed simply gets no room to wander.
      const across = centre + rng.range(-1, 1) * Math.max(0, BED_ROOM - footprint);

      const bed = run.axis === 'x'
        ? { x: along, z: across, radius, footprint, along, tree: null }
        : { x: across, z: along, radius, footprint, along, tree: null };
      beds.push(bed);
      mine.push(bed);
    }
  }

  // The trees, in a pass of their own after every bed in the city has been drawn for. Not because
  // the loop reads better this way — it is so that adding them left the bedding a seed already had
  // exactly where it was. A draw taken inside the loop above would have reshuffled every bed
  // downstream of the first island to grow a tree, which is the same argument the beds themselves
  // are planted after the parks for.
  for (const { run, usable, centre, beds: mine } of islands) {
    if (!mine.length) continue;
    if (!rng.chance(MEDIAN_TREE_CHANCE)) continue;

    const count = Math.max(1, Math.round(usable / MEDIAN_TREE_PITCH));
    for (let n = 0; n < count; n++) {
      const want = run.from + BED_END_GAP + usable * ((n + 0.5) / count);
      // Snapped to a bed rather than placed on its own. A trunk coming out of bare grass beside
      // the bedding is a tree on a verge; a trunk coming out of the flowers is a planted island,
      // and snapping is what guarantees it without a second clearance rule to keep in step.
      let host = mine[0];
      for (const bed of mine) {
        if (Math.abs(bed.along - want) < Math.abs(host.along - want)) host = bed;
      }
      if (host.tree) continue;   // two trees fell on the same bed: the island is too short for two

      // On the island's **spine**, not on the bed's own centre. A bed may sit up to
      // `BED_ROOM - footprint` off the middle, and every unit of that spent toward the far
      // carriageway comes straight off the sightline budget the height range is set by. The bed is
      // wider than the wander, so the trunk still rises out of the flowers wherever it landed.
      const height = rng.range(MEDIAN_TREE_H[0], MEDIAN_TREE_H[1]);
      host.tree = run.axis === 'x'
        ? { x: host.along, z: centre, height, trunk: MEDIAN_TREE_TRUNK }
        : { x: centre, z: host.along, height, trunk: MEDIAN_TREE_TRUNK };
    }
  }

  return beds;
}

// --- Park furniture ---------------------------------------------------------
//
// A bench, in world units rather than at the figures' scale. The people in this game are a
// deliberate lie — a rider is 3.3 units tall next to a 3.4-unit car, because a person at true
// scale is two pixels at play zoom (geometry/person.js) — but everything they are not is built
// honestly, and a bench sized off a rider would be four units of park furniture as long as a taxi.
// So it is sized off the things around it instead: 1.9 long against a 5-unit tree, and 0.645 deep
// against the 1.0-unit walk it sits beside — see `benchSet` for where on the lawn that puts it.
export const BENCH_LEN = 1.9;
const BENCH_SEAT_Y = 0.44;
const BENCH_BACK_Z = -0.30;
const BENCH_END_X = BENCH_LEN / 2 - 0.09;

/**
 * One bench, built lying along local X with its back at −Z, then turned to `yaw` and set down at
 * `(x, z)` on a surface at `y`. Facing is the whole point of a bench: one turned the wrong way
 * round is a bench looking into a hedge, so callers pass the direction the seat looks in.
 */
function benchParts(x, z, y, yaw, rng) {
  const parts = [];
  const slat = jitterColor(PALETTE.benchSlat, rng, { l: 0.04 });
  const frame = jitterColor(PALETTE.pole, rng, { l: 0.03 });

  const box = (w, h, d, ox, oy, oz, col) => {
    const geo = new THREE.BoxGeometry(w, h, d);
    geo.translate(ox, oy, oz);
    parts.push(bakeColor(geo, col));
  };

  // Two seat slats with daylight between them, and two more in the back. A single solid seat
  // reads as a low wall at any zoom the bench is legible at; the gap is what says "bench".
  box(BENCH_LEN, 0.07, 0.28, 0, BENCH_SEAT_Y, -0.17, slat);
  box(BENCH_LEN, 0.07, 0.28, 0, BENCH_SEAT_Y, 0.17, slat);
  box(BENCH_LEN, 0.20, 0.07, 0, BENCH_SEAT_Y + 0.24, BENCH_BACK_Z, slat);
  box(BENCH_LEN, 0.20, 0.07, 0, BENCH_SEAT_Y + 0.50, BENCH_BACK_Z, slat);

  // End frames, and the posts the back is bolted to.
  for (const side of [-1, 1]) {
    box(0.09, BENCH_SEAT_Y, 0.62, side * BENCH_END_X, BENCH_SEAT_Y / 2, 0, frame);
    box(0.09, 0.62, 0.08, side * BENCH_END_X, BENCH_SEAT_Y + 0.31, BENCH_BACK_Z, frame);
  }

  for (const part of parts) {
    part.rotateY(yaw);
    part.translate(x, y, z);
  }
  return parts;
}

/**
 * The statue: a figure on a stepped plinth, standing on a square of paving.
 *
 * The paving is part of the statue rather than part of the ground mesh, and that is a dependency
 * decision rather than a rendering one — `city/ground.js` is built before anything has decided
 * where the statue goes, and a plaza that has to be planned in one file and drawn in another is
 * two things to keep in step. It is laid 0.01 above the grass, the same clearance the grass itself
 * has over the kerb it sits on.
 *
 * The figure is hand-built rather than taken from `createPerson`: that one is a rig — a Group of
 * separately-pivoting limbs with materials of their own, so a running cycle can move them — and
 * what is needed here is geometry that merges into the city's one props mesh and never moves
 * again. It keeps the rig's proportions and one raised arm, which is all the silhouette needs.
 *
 * Exported for the graveyard (city/graveyard.js), which stands one on its lawn. The park's own
 * statue is still the only one `planParkFurniture` places.
 */
export function statueParts(x, z, y, rng) {
  const parts = [];
  const stone = jitterColor(PALETTE.statueStone, rng, { l: 0.02 });
  const plinth = jitterColor(PALETTE.statuePlinth, rng, { l: 0.02 });

  const box = (w, h, d, ox, oy, oz, col, roll = 0) => {
    const geo = new THREE.BoxGeometry(w, h, d);
    if (roll) geo.rotateZ(roll);
    geo.translate(x + ox, y + oy, z + oz);
    parts.push(bakeColor(geo, col));
  };

  // The plaza. Rounded to the same vocabulary every other paved surface in the city is cut to.
  const pad = new THREE.ShapeGeometry(roundedRectShape(STATUE_PLAZA, STATUE_PLAZA, 0.9), 8);
  pad.rotateX(-Math.PI / 2);
  pad.translate(x, y + 0.01, z);
  parts.push(bakeColor(pad, jitterColor(PALETTE.sidewalk, rng, { l: 0.02 })));

  // Base, die, cap — a plinth is three boxes or it is a crate with a person on it.
  box(1.50, 0.26, 1.50, 0, 0.14, 0, plinth);
  box(1.05, 1.05, 1.05, 0, 0.79, 0, plinth);
  box(1.25, 0.14, 1.25, 0, 1.38, 0, plinth);

  // The figure, from the plinth's cap up: legs, torso, head, and an arm thrown up. Whoever they
  // were, they are pleased about it.
  box(0.46, 0.78, 0.30, 0, 1.84, 0, stone);
  box(0.58, 0.66, 0.36, 0, 2.56, 0, stone);
  box(0.32, 0.32, 0.32, 0, 3.05, 0, stone);
  box(0.13, 0.68, 0.14, 0.40, 2.86, 0, stone, -0.45);
  // The other arm, at rest against the body, so the raised one reads as a gesture rather than as
  // the only limb the figure has.
  box(0.13, 0.60, 0.14, -0.34, 2.54, 0, stone, 0.10);

  return parts;
}

// The paved square under the statue. 3.6 units holds the 1.5-unit plinth with a pace of paving
// round it, and stays comfortably inside the 9.7 of lawn a pocket park has to offer.
export const STATUE_PLAZA = 3.6;

/**
 * Where the benches and the statue go, decided before any of it is built.
 *
 * Split out and exported because the placement is the part with rules in it — a bench belongs on
 * the walk facing the lawn, and there is **exactly one statue in a city** — and rules are worth
 * asserting over a sweep of seeds rather than looking at on one. tools/probe.mjs plans cities this
 * never built and checks every bench landed on paving.
 *
 * @param areas  the park plots, biggest first is not assumed — each `{ bounds, district }`
 */
export function planParkFurniture(rng, areas) {
  const benches = [];

  // How far in from the block's own edge a bench sits. It stands **on the grass, just off the
  // walk**, rather than on the paving: benches were laid on the walk's centreline first, which is
  // where a bench in the street goes, but a park's walk is a thing you go round the park on and
  // furniture parked in the middle of it reads as an obstacle rather than as somewhere to sit.
  //
  // `PARK_EDGE` is where the grass starts and the bench is 0.645 deep, so this leaves 0.22 of lawn
  // behind the backrest and puts the front legs 0.86 in — off the paving with daylight to spare,
  // still close enough to the walk to be a thing you sit down on while walking past it.
  const benchSet = PARK_EDGE + 0.55;

  for (const area of areas) {
    const { x0, x1, z0, z1 } = area.bounds;

    // Bench slots are spread evenly along each side rather than dropped at random points on it.
    // Random positions on a 32-unit district side put two benches back to back about as often as
    // they put them anywhere useful, and a park is a designed thing — the one place in this city
    // where evenly spaced furniture is more truthful than scattered furniture.
    const slots = [];
    const run = (len, place) => {
      const usable = len - STATUE_PLAZA;                       // keep the ends clear of the corners
      const n = Math.max(1, Math.round(usable / BENCH_PITCH));
      for (let k = 0; k < n; k++) {
        const t = (k + 0.5) / n;
        slots.push(place(len / 2 - usable / 2 + usable * t));
      }
    };
    const w = x1 - x0;
    const d = z1 - z0;
    // Each side's benches look *into* the park: south edge faces +Z, north faces −Z, and so on.
    run(w, (s) => ({ x: x0 + s, z: z0 + benchSet, yaw: 0 }));
    run(w, (s) => ({ x: x0 + s, z: z1 - benchSet, yaw: Math.PI }));
    run(d, (s) => ({ x: x0 + benchSet, z: z0 + s, yaw: Math.PI / 2 }));
    run(d, (s) => ({ x: x1 - benchSet, z: z0 + s, yaw: -Math.PI / 2 }));

    // Some of the slots, not all of them: a bench on every one rings the park in furniture and
    // turns the walk into a waiting room. Two or three on a pocket park (4 slots), five or six
    // round a district (10) — one bench per 15 units of frontage at the top end.
    const want = Math.min(slots.length, Math.round(slots.length * 0.45) + rng.int(0, 1));
    for (let n = 0; n < want; n++) benches.push({ ...slots.splice(rng.int(0, slots.length - 1), 1)[0], area });
  }

  // **Exactly one statue in a city**, the same shape of decision as the courtyard block and the
  // helipad, and taken here for the same reason: rolled per park it came out two or three times
  // on most seeds, and the third statue in a five-block city is not a landmark, it is a municipal
  // habit. Districts are preferred because a district's centre is the road that used to run
  // between its two blocks — so the statue stands in the middle of the closed street, which is
  // the one spot in a park that was never anything else.
  const plots = areas.filter((a) => a.district);
  const pool = plots.length ? plots : areas;
  // The plot rides along with the position: `planPond` has to keep the water out of the statue's
  // park, and identity says that where comparing two centres for equality is a float comparison
  // against a number that has been through a Vector3 and back.
  const chosen = pool.length ? rng.pick(pool) : null;
  const statue = chosen ? { ...centreOf(chosen), plot: chosen } : null;

  return { benches, statue };
}

// How much walk a bench gets to itself before the next slot starts. A bench is 1.9 long, so this
// is a bench and about three of its own lengths of empty paving — spacing measured off a district
// side (32 units, 5 slots) rather than off a pocket park, since that is where two benches sharing
// a sightline would show.
const BENCH_PITCH = 7.2;

const centreOf = (area) => ({
  x: (area.bounds.x0 + area.bounds.x1) / 2,
  z: (area.bounds.z0 + area.bounds.z1) / 2,
});

/** The park plots of a city: the merged districts, then whatever lone pocket parks are left. */
export function parkPlots(blocks) {
  const plots = (blocks.districts ?? []).map((d) => ({ bounds: d.bounds, district: true }));
  // The central park plants as its two lawns, each cut back to clear the road between them.
  for (const half of blocks.centralPark?.halves ?? []) plots.push({ bounds: half, district: true, central: true });
  for (const block of blocks) {
    if (block.type !== 'park') continue;
    if (block.districtId !== null && block.districtId !== undefined) continue;
    plots.push({ bounds: block.bounds, district: false });
  }
  return plots;
}

/** Two trunks nearer than this are one trunk with two trees' worth of faces fighting over it. */
const TRUNK_GAP = 0.5;

export function createProps(rng, blocks) {
  const parts = [];

  // Every tree stamped with its own trunk position, so the entrance animation (game/cityentry.js)
  // can pop each one individually out of the merged mesh. The x/z draws stay in the same order the
  // bare `treeParts` calls made them, and the jitter is a hash rather than a draw — see the note
  // in createBuildings — so the planting a seed produces is untouched.
  // Every canopy lobe planted here, for the leaf cards (city/canopyfuzz.js).
  const crowns = [];
  // Park trees are scattered at random with no spacing, so now and then two land on one spot:
  // about one and a half a city with trunks close enough to intersect, and on city 23 two trunks
  // 5cm apart with their faces on each other's planes (tools/zfight.mjs). The second is grown and then thrown away rather than not drawn: its
  // `treeParts` draws still happen, so every tree after it is the tree it always was.
  const trunks = [];
  const plant = (x, z, size) => {
    const fromCrown = crowns.length;
    const fromPlanted = plantedCrowns().length;
    const tree = treeParts(x, z, rng, { ...size, crowns });
    if (trunks.some((t) => Math.hypot(t.x - x, t.z - z) < TRUNK_GAP)) {
      crowns.length = fromCrown;
      plantedCrowns().length = fromPlanted;
      tree.forEach((part) => part.dispose());
      return;
    }
    trunks.push({ x, z });
    const rand = hash01(x, z);
    for (const part of tree) stampEntry(part, x, z, rand);
    parts.push(...tree);
  };

  // Trees stand on the grass, not on the walk that rings it: `PARK_EDGE` is where the green
  // starts, and the rest is a trunk's own radius (~0.2 at the thick end) plus room for the
  // planting to look intentional. Derived from the ground's own number so the two can't drift —
  // this was a bare 1.8 while the green ran to the kerb, which is a trunk on the paving now.
  const TREE_MARGIN = PARK_EDGE + 0.6;

  // The furniture is placed before the planting, because the planting has to keep out of its way:
  // a tree growing through the statue is the one arrangement a park cannot have.
  const plots = parkPlots(blocks);
  let { benches, statue } = planParkFurniture(rng, plots);
  // And the pond with the furniture, for the same reason — a tree standing in the water is the
  // other one. This does mean a seed's trees are planted in different spots than they were before
  // there were ponds: two draws land in this stream ahead of them now. Everything *outside*
  // `createProps` runs on its own offset and has not moved, which is the separation that matters
  // (see the seeding note in docs/architecture.md).
  const pond = planPond(rng, plots, statue);
  let pondMesh = null;
  // And the basketball court, last of the three and for the pond's reason: drawn after it, it cannot
  // move the water, and the trees below keep out of it. It is placed *around* the statue and the
  // pond rather than instead of them, so it may share a district with either. The benches it would
  // stand on are struck out after the fact — a filter rather than a draw, so no bench left standing
  // moves. See city/blacktop.js.
  const court = planCourt(rng, plots, statue, pond);
  benches = clearBenches(court, benches, BENCH_LEN);
  // And the skatepark, round all three — without a draw, so this stream is exactly what it was;
  // only the trees its keep-out turns away move. Its benches go the court's way. See
  // city/skatepark.js.
  const skatepark = planSkatepark(plots, statue, pond, court);
  // (`clearBenches` reads only a slab's centre, axis and size, which the two share.)
  benches = clearBenches(skatepark, benches, BENCH_LEN);
  // And the court's boom box, round everything above — again without a draw (see `planBoombox`).
  // The box itself is drawn by game/boombox.js; this is only where it stands.
  const boombox = planBoombox(court, {
    benches, benchLen: BENCH_LEN, statue, statueHalf: STATUE_PLAZA / 2, pond,
    skateRect: skatepark ? skateRect(skatepark) : null,
  });

  const SURFACE_Y = KERB_H + 0.01;
  for (const bench of benches) {
    const built = benchParts(bench.x, bench.z, SURFACE_Y, bench.yaw, rng);
    for (const part of built) stampEntry(part, bench.x, bench.z, hash01(bench.x, bench.z));
    parts.push(...built);
  }
  if (statue) {
    const built = statueParts(statue.x, statue.z, SURFACE_Y, rng);
    for (const part of built) stampEntry(part, statue.x, statue.z, hash01(statue.x, statue.z));
    parts.push(...built);
  }
  if (pond) {
    // Stamped on its own centre like everything else in this mesh, so the pond rises out of the
    // park in the city's entrance wave rather than being the one thing already there. The bank and
    // the water share one anchor: they are two halves of a single object, and given separate ones
    // they would arrive on separate frames with the shore ring briefly hanging round nothing.
    const built = pondParts(pond, rng);
    for (const part of built) stampEntry(part, pond.x, pond.z, hash01(pond.x, pond.z));
    // The water wears the river's surface, which needs a mesh of its own (`pondWaterMesh`). The
    // faceted `?water=classic` build keeps the old flat fan here in the merge, as it always was.
    if (getWaterStyle() === 'classic') {
      parts.push(...built);
    } else {
      const [shore, water] = built;
      parts.push(shore);
      pondMesh = pondWaterMesh(water, pond);
    }
  }
  // The court, on one anchor for the pond's reason: the slab, its lines and its hoops are one object
  // and should arrive on one frame. Only the slab rides in this mesh. The hoops get one of their own,
  // on the same anchor, because this mesh is handed to the fare board's sightline field and they
  // must not be (see `courtParts`).
  let courtMesh = null;
  if (court) {
    const { solid, frame } = courtParts(court, rng);
    const rand = hash01(court.x, court.z);
    for (const part of [...solid, ...frame]) stampEntry(part, court.x, court.z, rand);
    parts.push(...solid);
    courtMesh = new THREE.Mesh(mergeGeometries(frame, false), propMaterial());
    frame.forEach((p) => p.dispose());
    courtMesh.name = 'court-frame';
    courtMesh.castShadow = true;
    courtMesh.receiveShadow = true;
  }
  // The skatepark on the court's terms: concrete into this mesh, thin metal into one of its own.
  let skateMesh = null;
  if (skatepark) {
    const { solid, frame } = skateparkParts(skatepark, rng);
    const rand = hash01(skatepark.x, skatepark.z);
    for (const part of [...solid, ...frame]) stampEntry(part, skatepark.x, skatepark.z, rand);
    parts.push(...solid);
    skateMesh = new THREE.Mesh(mergeGeometries(frame, false), propMaterial());
    frame.forEach((p) => p.dispose());
    skateMesh.name = 'skatepark-frame';
    skateMesh.castShadow = true;
    skateMesh.receiveShadow = true;
  }

  // The plaza's own square, plus a pace: a trunk right on the paving's edge leans its crown over
  // the figure, and the whole point of standing a statue in a clearing is that it is in a clearing.
  const CLEAR = STATUE_PLAZA / 2 + 0.7;
  const clearOfStatue = (x, z) => !statue
    || Math.abs(x - statue.x) > CLEAR || Math.abs(z - statue.z) > CLEAR;

  // And clear of the benches, which now stand on the grass the trees are planted in rather than on
  // the walk beside it — so the two genuinely compete for ground. The test is in each bench's own
  // frame rather than a radius, because a bench is 1.9 by 0.65 and a circle big enough to cover its
  // ends clears half the lawn behind it. Only the **trunk** has to miss: a crown leaning over a
  // bench is shade, which is what a bench under a tree is for.
  const BENCH_CLEAR_X = BENCH_LEN / 2 + 0.4;
  const BENCH_CLEAR_Z = 0.34 + 0.4;
  const clearOfBenches = (x, z) => benches.every((bench) => {
    const cos = Math.cos(bench.yaw);
    const sin = Math.sin(bench.yaw);
    const dx = x - bench.x;
    const dz = z - bench.z;
    return Math.abs(dx * cos - dz * sin) > BENCH_CLEAR_X
      || Math.abs(dx * sin + dz * cos) > BENCH_CLEAR_Z;
  });

  // And clear of the water. A radius, not a frame: the pond genuinely is round-ish, and it is the
  // one thing here where the *crown* has to miss as well as the trunk — a tree leaning over a bench
  // is shade and a tree leaning over a pond is a tree growing out of it. Hence the pond's nominal
  // radius (which its wobbled outline never exceeds) plus a crown's own reach, ~1.8 at the top of
  // `treeParts`' height range.
  const clearOfPond = (x, z) => !pond || Math.hypot(x - pond.x, z - pond.z) > pond.r + 1.8;

  // And off the court, by a crown's reach on every side: a trunk on the blacktop is the obvious
  // failure, and a crown hanging over the hoops is the one the camera would actually show.
  const courtClear = court ? courtRect(court, 1.6) : null;
  const clearOfCourt = (x, z) => !courtClear
    || x < courtClear.x0 || x > courtClear.x1 || z < courtClear.z0 || z > courtClear.z1;

  const skateClear = skatepark ? skateRect(skatepark, 1.6) : null;
  const clearOfSkatepark = (x, z) => !skateClear
    || x < skateClear.x0 || x > skateClear.x1 || z < skateClear.z0 || z > skateClear.z1;

  const clearOfFurniture = (x, z) => clearOfStatue(x, z) && clearOfBenches(x, z) && clearOfPond(x, z)
    && clearOfCourt(x, z) && clearOfSkatepark(x, z);

  // Districts are planted as one area so trees fall across the old road line too — nothing
  // gives away a merged park faster than a treeless stripe down the middle of it.
  for (const plot of plots) {
    const { x0, z0, x1, z1 } = plot.bounds;
    const count = plot.district ? rng.int(11, 16) : rng.int(5, 9);
    for (let i = 0; i < count; i++) {
      // Rejection rather than a reshaped sampling region: what the planting has to miss is a
      // square hole in the middle of the plot and a handful of boxes round its edge, and a bounded
      // retry says that in one line where a sampling region would have to be built out of both.
      // A tree that cannot find a spot in six is dropped rather than forced — a park one tree
      // short of its count is cheaper than a trunk through a bench, and either way this loop ends.
      let x = 0;
      let z = 0;
      for (let attempt = 0; attempt < 6; attempt++) {
        x = rng.range(x0 + TREE_MARGIN, x1 - TREE_MARGIN);
        z = rng.range(z0 + TREE_MARGIN, z1 - TREE_MARGIN);
        if (clearOfFurniture(x, z)) break;
      }
      if (clearOfFurniture(x, z)) plant(x, z);
    }
  }

  // --- The arterials' medians -------------------------------------------------
  //
  // Flower beds down the middle of every main street, with a small ornamental standing in some of
  // them. Planted last so the park draws above keep the stream they have always had — a seed's
  // parks look the same as they did before medians existed. See `flowerBedParts` for why the
  // bedding is bedding, and `MEDIAN_TREE_H` for the height a tree here is held to.
  for (const bed of planMedianBeds(rng, medianRuns())) {
    const built = flowerBedParts(bed.x, bed.z, rng, bed);
    const rand = hash01(bed.x, bed.z);
    for (const part of built) stampEntry(part, bed.x, bed.z, rand);
    parts.push(...built);

    // Stamped to the *bed's* anchor rather than its own, so the tree and the flowers it stands in
    // arrive on the same frame of the entrance wave instead of the island growing in two goes.
    if (!bed.tree) continue;
    const tree = treeParts(bed.tree.x, bed.tree.z, rng, { ...bed.tree, crowns });
    for (const part of tree) stampEntry(part, bed.x, bed.z, rand);
    parts.push(...tree);
  }

  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());

  // Smooth for the crowns' sake; everything else here still lights flat off its own face normals.
  const mesh = new THREE.Mesh(merged, propMaterial({ smooth: true }));
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.name = 'props';
  // `{ mesh, pond }` rather than the bare mesh, the same shape `createBuildings` hands back its
  // `pad` in: exactly one park in the city has water in it, and `game/ducks.js` has to be told
  // which one. Null on a city with no park big enough — no pond, no ducks. The benches and the
  // statue ride along for `city/grass.js`, which has to keep its tufts out of them.
  return {
    mesh, pond, pondMesh, benches, statue, crowns, court, courtMesh, skatepark, skateMesh, boombox,
  };
}
