import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bakeColor, hash01, jitterVertices, propMaterial, stampEntry } from '../util/geo.js';
import { SHADER_FLOWERS, fillMat, flowerMat, foliageMat, patchProc } from './procmat.js';
import { PALETTE, jitterColor } from '../palette.js';
import { makeRng } from '../util/rng.js';
import { KERB_H, MEDIAN_EDGE, PARK_EDGE, roundedRectShape } from './ground.js';
import { MEDIAN_W, medianRuns } from './grid.js';
import { yJunctionSeed } from './yjunction.js';
import { hoodAt } from './metro.js';
import { planPond, pondDist, pondParts, pondWaterMesh, rinkBoardParts, rinkIceMesh } from './pond.js';
import { getPondClassic } from '../util/shot.js';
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

/** A stream of its own for the holiday fir, so the city's draws are the same with it or without. */
const firRng = (x, z) => makeRng(Math.floor(hash01(x, z) * 1e9) + 7);

/** Every canopy lobe `treeParts` has grown since the city was laid out — the leaf cards' input. */
export function plantedCrowns() {
  return planted;
}

/** Forget the last city's trees. `createLayout` calls it, since a new layout is a new city. */
export function clearPlantedCrowns() {
  planted.length = 0;
}

// A tree per neighbourhood (the metro, `?hoodtrees=classic` for one tree everywhere). Still the one
// tree: what a hood changes is what `treeParts` is asked for, never how it is built. Only a caller
// that named no canopy gets it, so a kit's own palm or ginkgo is left as its author drew it. Each
// row is a list of looks and a tree takes one by a hash of where its trunk stands, which spends no
// draw: switching this off moves no tree, and it only reaches the rng where a hood plants firs.
// `leggy` is a bare trunk fraction and `tall` a height scale; a look with neither keeps the caller's.
const HOOD_TREES_CLASSIC = typeof location !== 'undefined'
  ? new URLSearchParams(location.search).get('hoodtrees') === 'classic'
  : globalThis.process?.env?.HOODTREES === 'classic';
const HOOD_TREES = {
  chinatown: [{ canopy: 'treeGinkgo' }, { canopy: 'treeBlossom' }, { canopy: 'treeGinkgo' }],
  harbor: [{ fir: true, tall: 1.15 }, { fir: true }, { canopy: 'treeSalt' }],
  uptown: [{ canopy: 'treePlane' }],
  oldtown: [{ canopy: 'treeMaple' }, { canopy: 'treeOak', tall: 1.12 }],
  boardwalk: [{ canopy: 'treePalm', leggy: 0.72 }],
  industrial: [{ canopy: 'treeScrub', tall: 0.85 }],
  mission: [{ canopy: 'treeJacaranda' }, { canopy: 'treePalm', leggy: 0.72 }, { canopy: 'treeJacaranda' }],
};
function hoodTree(x, z) {
  if (HOOD_TREES_CLASSIC) return null;
  const looks = HOOD_TREES[hoodAt(x, z)];
  return looks ? looks[Math.floor(hash01(x * 0.71 - 3.3, z * 0.29 + 11.7) * looks.length) % looks.length] : null;
}

export function treeParts(x, z, rng, {
  low = 3.4, high = 5.6, height, trunk = 0.42, crowns = null, canopy: canopyBase = null, fir = false,
} = {}) {
  const look = canopyBase == null && !fir ? hoodTree(x, z) : null;
  if (look) {
    // The height is drawn here, as it would have been below, so the draw order is the caller's.
    const h = (height ?? rng.range(low, high)) * (look.tall ?? 1);
    return treeParts(x, z, rng, {
      height: h, trunk: look.leggy ?? trunk, crowns, fir: !!look.fir,
      canopy: look.canopy ? PALETTE[look.canopy] : look.fir ? PALETTE.firNeedles : autumnBase(x, z),
    });
  }
  if (fir) return firParts(x, z, rng, { height: height ?? rng.range(low, high), crowns, canopy: canopyBase });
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
    // Seeded off the trunk, not the lobe: the lobes of one crown share one clump field and so
    // run into each other without a join where they intersect.
    parts.push(foliageMat(softCrown(bakeColor(geo, tint), x + ox, base + oy, z + oz), x, z));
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

  return parts;
}

/**
 * The fir: `treeParts(..., { fir: true })`, the holiday tree in the park (`setHoliday`). The same
 * tree in every way that matters to the rule above — one trunk, crowns that carry soft normals
 * under the smooth material, every tier recorded for the leaf cards — with the crown stacked as
 * cones rather than heaped as blobs, because a Christmas tree is a shape before it is a colour.
 * Answers the parts; `firTiers` (below) says where the tiers are, for whatever decorates it.
 */
const FIR_TIERS = 4;
export function firTiers(x, z, height) {
  const trunkH = height * 0.12;
  const tiers = [];
  // Each tier overlaps the one under it by a third of its height, and narrows as it climbs.
  const tierH = (height - trunkH) / (FIR_TIERS * 0.72 + 0.28);
  for (let k = 0; k < FIR_TIERS; k++) {
    const y0 = KERB_H + trunkH + k * tierH * 0.72;
    const r = height * 0.27 * (1 - k * 0.2);
    tiers.push({ x, z, y0, h: tierH, r });
  }
  return { trunkH, tiers, top: tiers[FIR_TIERS - 1].y0 + tierH };
}
function firParts(x, z, rng, { height, crowns, canopy }) {
  const parts = [];
  const { trunkH, tiers } = firTiers(x, z, height);
  const trunkGeo = new THREE.CylinderGeometry(height * 0.03, height * 0.045, trunkH + 0.4, 6);
  trunkGeo.translate(x, KERB_H + (trunkH + 0.4) / 2, z);
  parts.push(bakeColor(trunkGeo, jitterColor(PALETTE.trunk, rng, { l: 0.05 })));
  const base = new THREE.Color(canopy ?? PALETTE.firNeedles);
  for (const tier of tiers) {
    const geo = new THREE.ConeGeometry(tier.r, tier.h, 10, 1, false);
    jitterVertices(geo, rng, tier.r * 0.05);
    const cy = tier.y0 + tier.h / 2;
    geo.translate(x, cy, z);
    const tint = jitterColor(base, rng, { h: 0.01, l: 0.04 });
    // Soft about a point low in the tier, so the normals lean out more than up and the cone lights
    // as a skirt of branches rather than as a smooth dome.
    parts.push(foliageMat(softCrown(bakeColor(geo, tint), x, tier.y0 + tier.h * 0.2, z), x, z));
    // The leaf cards dress a sphere: a small one in the fat lower half of each tier.
    const lobe = { x, y: tier.y0 + tier.h * 0.32, z, r: tier.r * 0.62, color: tint, tx: x, tz: z };
    crowns?.push(lobe);
    planted.push(lobe);
  }
  return parts;
}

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
// The holidays (`setHoliday`, the snowstorm's city): the statue's plaza holds a fir instead of the
// figure, decorated by game/holidaylights.js. A switch on the module for the season's reason.
let holiday = false;
export function setHoliday(on) {
  holiday = Boolean(on);
}
/** How tall the holiday fir stands. A landmark: twice a park tree, clear of every roof but a few. */
export const HOLIDAY_TREE_H = 10;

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
// budget for it: at 0.62 of radius that is 0.09 of extra reach, which is a third of the 0.3 of
// rim an island leaves showing — a bed placed on its nominal radius alone spills into the road.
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
  // Every draw first, in the order the geometry beds always took them, whichever bed gets built.
  // The median trees are drawn from the same stream straight after their bed, so a shader bed that
  // skipped the bloom draws would hand every tree downstream a different crown on WebGPU than on
  // WebGL — and the city a seed builds is meant to be one city.
  const facets = new THREE.IcosahedronGeometry(radius, 0);
  jitterVertices(facets, rng, radius * BED_SPREAD);
  const moundTint = jitterColor(PALETTE.foliage, rng, { l: 0.05 });

  // Blooms sitting *on* the dome. Its surface height falls off as `sqrt(1 - (d/r)²)`, and getting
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
  //
  // Drawn per bloom rather than per bed. A bed used to be one species, which is the tidier
  // thing for a city to plant and the duller thing to look at — at this size the whole payload
  // of a flower bed is that it is *many colours at once*, and a monochrome one is a coloured
  // lump. Seven to draw from and twenty draws puts four or five in every bed.
  const blooms = [];
  const count = rng.int(20, 30);
  for (let n = 0; n < count; n++) {
    const angle = rng.range(0, Math.PI * 2);
    const reach = radius * Math.sqrt(rng.next()) * BLOOM_REACH;
    const r = BLOOM_R * rng.range(0.85, BLOOM_R_MAX);
    const tint = jitterColor(rng.pick(PALETTE.bloom), rng, { h: 0.015, l: 0.06 });
    blooms.push({ angle, reach, r, tint });
  }

  if (SHADER_FLOWERS) {
    facets.dispose();
    return [flowerMat(bedMound(x, z, radius, moundTint), x, z)];
  }

  // The foliage under the flowers, in the same green the trees wear rather than the grass's own —
  // a mound in `park` would be a bump in the lawn instead of something planted in it.
  //
  // Centred **on** the island's surface rather than above it, so the bottom half is buried and what
  // shows is a dome of height `radius · BED_SQUASH`. Half a sphere of geometry goes to waste and
  // that is the cheaper mistake: a squashed ball resting on the grass has a visible underside seam
  // at this camera angle, and nudging it down by hand is one more number to keep in step with the
  // bloom heights below.
  const parts = [];
  facets.scale(1, BED_SQUASH, 1);
  facets.translate(x, KERB_H, z);
  parts.push(foliageMat(bakeColor(facets, moundTint), x, z));

  for (const { angle, reach, r, tint } of blooms) {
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
    parts.push(bakeColor(head, tint));
  }

  return parts;
}

/**
 * A shader bed's mound: one smooth dome, the blooms painted on by `MAT.FLOWER` (city/procmat.js).
 *
 * Subdivided once (80 triangles, against the geometry bed's 20-face mound plus ~25 octahedra, ~220
 * all told) and lit off an ellipsoid's normals rather than its faces, because the pattern is drawn
 * *across* the surface now and a facet edge running through a field of blooms reads as a crease
 * in the paint. Its outline is still wobbled, off a stream of its own keyed to the bed's position
 * (the props stream's draws went to the facets above, for the reason given there), and by less
 * than `BED_SPREAD`, so the footprint `planMedianBeds` budgets for still bounds it.
 */
function bedMound(x, z, radius, tint) {
  const geo = new THREE.IcosahedronGeometry(radius, 1);
  jitterVertices(geo, makeRng(Math.floor(hash01(x, z) * 2 ** 31)), radius * BED_SPREAD * 0.7);
  geo.scale(1, BED_SQUASH, 1);
  // The squashed sphere's own normal, ∇(x²/r² + y²/(sr)² + z²/r²), so the dome lights round.
  const pos = geo.attributes.position;
  const nrm = geo.attributes.normal;
  const n = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    n.set(pos.getX(i), pos.getY(i) / BED_SQUASH ** 2, pos.getZ(i)).normalize();
    nrm.setXYZ(i, n.x, n.y, n.z);
  }
  nrm.needsUpdate = true;
  geo.translate(x, KERB_H, z);
  return bakeColor(geo, tint);
}

// Where the grass on an island stops. Derived off the ground mesh's own inset, not copied.
const BED_ROOM = MEDIAN_W / 2 - MEDIAN_EDGE;
const BED_R_LOW = 0.55;
// 0.78 rather than 0.80 since the island's rim widened to 0.3 (`MEDIAN_EDGE`): the widest bed's
// footprint is 0.78 × 1.14 = 0.889 against 0.9 of grass either side of the spine, where 0.80 made
// 0.912 and hung its jittered corners over the rim.
const BED_R_HIGH = 0.78;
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
export const BENCH_SEAT_Y = 0.44;
const BENCH_BACK_Z = -0.30;
const BENCH_END_X = BENCH_LEN / 2 - 0.09;
/** Pieces `benchParts` hands back: four slats, and two to an end. */
const BENCH_PARTS = 8;

/**
 * One bench, built lying along local X with its back at −Z, then turned to `yaw` and set down at
 * `(x, z)` on a surface at `y`. Facing is the whole point of a bench: one turned the wrong way
 * round is a bench looking into a hedge, so callers pass the direction the seat looks in.
 */
export function benchParts(x, z, y, yaw, rng) {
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
    // 0.60 deep, not the seat's 0.62: an end frame flush with the front slat's face shared its plane
    // with it over the slat's bottom 0.035 (tools/zfight.mjs, a south-edge bench on city 1).
    box(0.09, BENCH_SEAT_Y, 0.60, side * BENCH_END_X, BENCH_SEAT_Y / 2, 0, frame);
    // 0.10 deep against the back slats' 0.07. At 0.08 the two faces were 0.005 apart, which is
    // inside the z-fight scan's tolerance once a bench is turned 45 degrees (the uptown fountain's).
    box(0.09, 0.62, 0.10, side * BENCH_END_X, BENCH_SEAT_Y + 0.31, BENCH_BACK_Z, frame);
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
  const pond = planPond(rng, plots, statue, { classic: getPondClassic() });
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
  const benchRuns = [];
  for (const bench of benches) {
    benchRuns.push(parts.length);
    const built = benchParts(bench.x, bench.z, SURFACE_Y, bench.yaw, rng);
    for (const part of built) stampEntry(part, bench.x, bench.z, hash01(bench.x, bench.z));
    parts.push(...built);
  }
  let holidayTree = null;
  if (statue) {
    // Built either way, so the stream's draws are the same and every tree after it is the tree it
    // always was; at the holidays only the plaza (the first part) stays, and the fir takes the
    // figure's place off a stream of its own.
    let built = statueParts(statue.x, statue.z, SURFACE_Y, rng);
    if (holiday) {
      built.slice(1).forEach((part) => part.dispose());
      built = [built[0], ...treeParts(statue.x, statue.z, firRng(statue.x, statue.z), {
        fir: true, height: HOLIDAY_TREE_H, crowns,
      })];
      holidayTree = { x: statue.x, z: statue.z, height: HOLIDAY_TREE_H, ...firTiers(statue.x, statue.z, HOLIDAY_TREE_H) };
    }
    for (const part of built) stampEntry(part, statue.x, statue.z, hash01(statue.x, statue.z));
    parts.push(...built);
  }
  if (pond) {
    // Stamped on its own centre like everything else in this mesh, so the pond rises out of the
    // park in the city's entrance wave rather than being the one thing already there. The bank and
    // the water share one anchor: they are two halves of a single object, and given separate ones
    // they would arrive on separate frames with the shore ring briefly hanging round nothing.
    // At the holidays the rink-shaped pond is frozen: ice in place of water, and boards round it
    // (city/pond.js). The boards draw off a stream of their own, so the trees after it are the
    // trees they always were.
    const frozen = holiday && pond.shape === 'rink';
    const built = pondParts(pond, rng, { ice: frozen });
    if (frozen) built.push(...rinkBoardParts(pond, makeRng(Math.floor(hash01(pond.z, pond.x) * 1e9) + 11)));
    for (const part of built) stampEntry(part, pond.x, pond.z, hash01(pond.x, pond.z));
    // The water wears the river's surface, which needs a mesh of its own (`pondWaterMesh`). The
    // faceted `?water=classic` build keeps the old flat fan here in the merge, as it always was.
    if (frozen) {
      const [shore, ice, ...boards] = built;
      parts.push(shore, ...boards);
      pondMesh = rinkIceMesh(ice);
    } else if (getWaterStyle() === 'classic') {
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
  // At the holidays the fir's lowest tier reaches 2.7 from the trunk, so the clearing grows to match.
  const CLEAR = holiday ? HOLIDAY_TREE_H * 0.27 + 1.3 : STATUE_PLAZA / 2 + 0.7;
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

  // And clear of the water. The one thing here where the *crown* has to miss as well as the trunk —
  // a tree leaning over a bench is shade and a tree leaning over a pond is a tree growing out of
  // it. Hence the distance to the pond's outline (`pondDist`: the round pond's nominal radius,
  // which its wobbled outline never exceeds, or the rink's rounded rectangle) against a crown's own
  // reach, ~1.8 at the top of `treeParts`' height range.
  const clearOfPond = (x, z) => !pond || pondDist(pond, x, z) > 1.8;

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
  // Where each bed is, for the free-driven taxi's leaf burst (main.js `driveThroughFoliage`).
  const beds = [];
  for (const bed of planMedianBeds(rng, medianRuns())) {
    beds.push({ x: bed.x, z: bed.z, radius: bed.radius });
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

  // The greens round the Y and the V intersections (city/yjunction.js), each off a stream of its own.
  for (const point of blocks.bends ?? []) {
    const own = makeRng(yJunctionSeed(point) + 1);
    const add = (built, x, z) => {
      for (const part of built) stampEntry(part, x, z, hash01(x, z));
      parts.push(...built);
    };
    // The V's beds were taken out (city/yjunction.js) and the trees are drawn from the same stream after
    // them, so their draws are still spent: without it every tree on the junction grew a new crown, and
    // stopped matching the city baked into the native app.
    for (let k = 0; k < point.planting.spentBeds; k++) {
      flowerBedParts(0, 0, own, { radius: 1 }).forEach((part) => part.dispose());
    }
    for (const bed of point.planting.beds) {
      beds.push(bed);
      add(flowerBedParts(bed.x, bed.z, own, bed), bed.x, bed.z);
    }
    for (const tree of point.planting.trees) add(treeParts(tree.x, tree.z, own, { crowns }), tree.x, tree.z);
  }

  // The crowns and the bed mounds carry `aMat` (the foliage); everything else gets a zeroed one.
  const starts = [0];
  for (const part of parts) starts.push(starts.at(-1) + part.attributes.position.count);
  const merged = mergeGeometries(fillMat(parts), false);
  parts.forEach((p) => p.dispose());

  // Smooth for the crowns' sake; everything else here still lights flat off its own face normals.
  // Patched for the foliage even under `?matprops=classic`, which drops the layer from plain props.
  const mesh = new THREE.Mesh(merged, patchProc(propMaterial({ smooth: true })));
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.name = 'props';
  /**
   * Take bench `i` out of the mesh, or put it back: its vertices folded onto one point under the lawn. The taxi
   * knocks these over, and what goes flying is a body of its own (`planParkBenches`, game/streetprops.js).
   */
  const benchPos = benches.map(() => null);
  const standBench = (i, up) => {
    const pos = merged.attributes.position;
    const from = starts[benchRuns[i]] * 3;
    const to = starts[benchRuns[i] + BENCH_PARTS] * 3;
    benchPos[i] ??= pos.array.slice(from, to);
    if (up) pos.array.set(benchPos[i], from);
    else for (let k = from; k < to; k += 3) pos.array.set([benches[i].x, -1, benches[i].z], k);
    pos.needsUpdate = true;
  };
  // `{ mesh, pond }` rather than the bare mesh, the same shape `createBuildings` hands back its
  // `pad` in: exactly one park in the city has water in it, and `game/ducks.js` has to be told
  // which one. Null on a city with no park big enough — no pond, no ducks. The benches and the
  // statue ride along for `city/grass.js`, which has to keep its tufts out of them.
  return {
    mesh, pond, pondMesh, benches, standBench, statue, holidayTree, crowns, beds, court, courtMesh, skatepark, skateMesh, boombox,
  };
}
