import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bakeColor, setFinish, FINISH } from '../util/geo.js';
import { PALETTE, jitterColor } from '../palette.js';
import { BARGE_AIR, TUG_AIR } from '../city/river.js';
import { crateGeometry, crateLook, CRATE } from './crate.js';

// Two boats, and the difference between them is the whole reason the drawbridge exists.
//
// **They are told apart by their air draught, not by their looks.** A barge sits low enough to
// clear every span in the city; the sailboat's mast does not clear the flat one. The numbers
// are `BARGE_AIR` and `TUG_AIR` in city/river.js, where they sit next to the soffit heights they
// have to beat, because a chain of four constants is only checkable if it is written in one place.
//
// Built the way every vehicle in this game is: boxes and cylinders, `bakeColor`, one merged mesh,
// `flatShading`. A boat at play zoom is about twenty pixels long.

// --- Sizes, measured against the traffic ---------------------------------------
//
// A car is 3.4 × 1.7 (`CAR_LEN`, `CAR_W`). The first cut of these boats was sized off nothing in
// particular — an 8.6 × 2.2 barge, a 4.4 × 2.2 tug — and on screen next to the cars on the bridges
// they read as toys: a barge one and a third cars wide in a channel nine units across. They are now
// sized off the **water**, which is the thing they are seen against: the water is 9.2 across on an
// ordinary channel and 7.87 where one bank is an arterial, and a working barge fills most of it.

// **The river got wider and the barge followed it, in plan only.** #563 took the water from 7.87
// to 10.87 on the narrow build (an arterial bank), which left the 4.2 beam at 39% of the channel
// rather than 53%. A quarter bigger puts it back at 48%; 15% was tried and barely showed at play
// zoom. It grows in length and beam by `BARGE_SCALE` and **not in height**: every height on this
// boat is pinned under the flat span's soffit (`BARGE_AIR`, 0.02 of headroom), so a uniform scale would have it ask for the lift like a
// sailboat. The wheelhouse, funnel and fenders keep their size, which is right — they are sized to
// a person, not to the hull.
const BARGE_SCALE = 1.25;

/** Barge: about half the water across — 5.25 against 12.2, or 10.87 where one bank is an
 *  arterial — and 13.75 long, four cars. It was 16 × 6 for a while, three quarters of the channel,
 *  which read as big and also as a slab; a trash barge wants to be a *heap* with a boat under it. */
export const BARGE_LEN = 11 * BARGE_SCALE;
export const BARGE_BEAM = 4.2 * BARGE_SCALE;
/** Sailboat: a thirty-footer at car scale. Not much longer than the old tug — what grew is the mast. */
export const TUG_LEN = 6.0;
export const TUG_BEAM = 2.4;

/**
 * A hull, as a box drawn in along its length.
 *
 * `plan` is the beam fraction at each of `plan.length` stations from the stern (first) to the bow
 * (last), and `rake` lifts the bottom at the same stations — a bow that climbs out of the water
 * rather than ending in a wall. Both are applied by scaling and shifting the vertices of a
 * `BoxGeometry` with that many depth segments, rather than by hand-winding a wedge: a box cannot be
 * built inside out, and a hull is exactly the sloped-face shape the roadworks ramp shipped
 * reversed. Positive per-vertex scaling preserves handedness, and the y shift only ever moves a
 * bottom vertex *up* to a height still under the top, so neither step can turn a face over.
 *
 * Two hulls built off the same `plan` meet exactly along a shared height, which is how the
 * sailboat gets its boot stripe: two pieces stacked, touching, not overlapping.
 */
function hullPiece(length, beam, y0, y1, plan, rake, col, finish = FINISH.PAINT) {
  const segs = plan.length - 1;
  const geo = new THREE.BoxGeometry(beam, y1 - y0, length, 1, 1, segs);
  geo.translate(0, (y0 + y1) / 2, 0);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const k = Math.round((pos.getZ(i) / length + 0.5) * segs);
    pos.setX(i, pos.getX(i) * plan[k]);
    if (rake && pos.getY(i) < y1 - 1e-6) pos.setY(i, Math.min(y0 + rake[k], y1 - 0.02));
  }
  geo.computeVertexNormals();
  return setFinish(bakeColor(geo, col), finish);
}

/**
 * A deck lid, so the open hull does not read as a trough from this camera — drawn in on the same
 * plan as the hull it sits in, so it cannot poke out through the bow where the hull narrows.
 * Half under the hull's top face and half over it, so the two never share a plane.
 */
function deckLid(length, beam, inset, y, plan, col, finish = FINISH.MATTE) {
  const segs = plan.length - 1;
  const geo = new THREE.BoxGeometry(beam - inset * 2, 0.1, length - inset * 2, 1, 1, segs);
  geo.translate(0, y, 0);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const k = Math.round((pos.getZ(i) / (length - inset * 2) + 0.5) * segs);
    pos.setX(i, pos.getX(i) * plan[k]);
  }
  return setFinish(bakeColor(geo, col), finish);
}

/** A box `w` × `h` × `d` with its base centred on (x, y, z) — what most of a boat is. */
function block(w, h, d, x, y, z, col, finish = FINISH.PAINT) {
  const geo = new THREE.BoxGeometry(w, h, d);
  geo.translate(x, y + h / 2, z);
  return setFinish(bakeColor(geo, col), finish);
}

/** A thin square rod from `a` to `b`: a stay, a shroud, a spreader. Rotation keeps the winding. */
function rod(a, b, t, col, finish = FINISH.METAL) {
  const dir = new THREE.Vector3().subVectors(b, a);
  const geo = new THREE.BoxGeometry(t, t, dir.length());
  geo.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir.normalize()));
  geo.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
  return setFinish(bakeColor(geo, col), finish);
}

/** A round spar lying along Z from `z0` up to `z1`, tapering `r0` → `r1`. */
function spar(z0, z1, r0, r1, y, col, sides = 8, finish = FINISH.METAL) {
  const geo = new THREE.CylinderGeometry(r1, r0, Math.abs(z1 - z0), sides);
  // +Y onto +Z, so the cylinder's top (r1) ends up at the larger z.
  geo.rotateX(Math.PI / 2);
  geo.translate(0, y, (z0 + z1) / 2);
  return setFinish(bakeColor(geo, col), finish);
}

// --- The barge ---------------------------------------------------------------
//
// A **trash barge**: a rusty scow heaped with rubbish, a wheelhouse at the stern and gulls working
// the pile (`game/gulls.js`). It was a deck barge with containers, which was tidy and read as
// nothing in particular; a heap of bin bags with birds over it is a joke the player gets from
// across the map.

// Low in the water, the way a laden scow sits — and every unit the deck comes down is a unit the
// wheelhouse can stand taller under the same flat soffit.
const BARGE_FREEBOARD = 0.32;
const BARGE_DRAFT = 0.3;
// Square at the stern, **rounded at the bow**: twenty stations, so the last few can follow a
// quarter-ellipse over `BOW_ROUND` of the length rather than one raked step. It stops at a 0.38
// beam fraction instead of a point — a barge that came to a point would be a ship.
const BARGE_STATIONS = 21;
const BOW_ROUND = 2.4 * BARGE_SCALE;
const BARGE_PLAN = [];
const BARGE_RAKE = [];
for (let k = 0; k < BARGE_STATIONS; k++) {
  const z = (k / (BARGE_STATIONS - 1) - 0.5) * BARGE_LEN;     // stern -L/2 to bow +L/2
  const toBow = BARGE_LEN / 2 - z;
  const u = Math.max(0, 1 - toBow / BOW_ROUND);             // 0 aft of the round, 1 at the stem
  BARGE_PLAN.push(k === 0 ? 0.95 : 0.38 + 0.62 * Math.sqrt(1 - u * u));
  BARGE_RAKE.push(k === 0 ? 0.2 : 0.24 * u * u);
}
/** Half the hull's beam at hull-frame `z`, off the same plan — for anything placed near the side. */
const halfBeamAt = (z) => {
  const k = Math.round((z / BARGE_LEN + 0.5) * (BARGE_STATIONS - 1));
  return (BARGE_BEAM / 2) * BARGE_PLAN[Math.max(0, Math.min(BARGE_STATIONS - 1, k))];
};
const BARGE_DECK_Y = BARGE_FREEBOARD + 0.05;   // top of the deck lid, where the load stands

/**
 * How high a gull may stand, measured to its feet. Everything on this hull has to clear the flat
 * span's soffit, 1.65 off the water (`FLAT_SOFFIT - WATER_Y`), and a gull perched on the heap rides
 * under it with the barge — so the heap is capped low enough that a bird standing on top of it
 * still fits. `GULL_STAND` is the bird's own height (game/gulls.js asserts the sum in the probe).
 */
export const GULL_STAND = 0.34;
export const PERCH_CEIL = 1.62 - GULL_STAND;

// The wheelhouse, at the stern. It is **not** a perch: it stands to `BARGE_AIR`, above the heap's
// ceiling, so a gull on its roof would put its head through the flat span.
const HOUSE_Z = -BARGE_LEN / 2 + 1.05;
const HOUSE_D = 1.25;
const HOUSE_W = 1.9;

// --- The cargo barge's load ----------------------------------------------------
//
// The flatbed's timber crates (geometry/crate.js), stowed in rows: a second barge that two on the
// river at once can be told apart by (Tyler, 2026-11-29). The same crate, same pine and the same
// four tints, so it reads as the stuff the trucks carry round town — sized up a tenth, because a
// truck-scale crate on a 13.75-unit hull read as gravel at play zoom.
//
// **One tier, and lower than the heap.** A crate is 0.95 tall at this scale, so the load tops out
// at 1.32 — the heap's own ceiling, near enough — and the wheelhouse keeps its 0.3 of silhouette
// over it (the house vanishing into the load is the thing Tyler pulled the funnel for). A few slots
// hold two small crates stacked instead, 1.43 at the top, and a few are left empty, so the load is
// a stowed deck rather than one block of pine.
//
// **Cheaper than the heap it replaces, by design.** A crate is 48 triangles; over ten seeds the
// whole cargo barge is 3,000-3,550 triangles against the trash barge's 3,770-4,050, and it carries
// no gulls — which drops the flock's draw calls in both passes for every cargo barge on the river. Merged into the hull like the heap,
// so the load costs no draw call of its own.
const CARGO_CRATE = 1.1;          // scale on the flatbed crate
const CARGO_SMALL = 0.62;         // ...and on each of a stacked pair
const CARGO_PITCH = 1.04;         // slot to slot, across and along; leaves ~0.04 for the yaw jitter
const CARGO_YAW = 0.06;           // radians either way: hand-stowed, not machined
const CARGO_EMPTY = 0.1;          // share of slots left bare
const CARGO_PAIR = 0.18;          // ...and holding a stacked pair of small crates
const CARGO_WALL_CLEAR = 0.3;     // a crate's outer face stays this far inside the hull's half-beam

let crateTemplate = null;

/** One crate off the template: scaled, tinted, turned and stood with its base at `y`. */
function cargoCrate(rng, scale, x, y, z) {
  crateTemplate ??= crateGeometry();
  const geo = crateTemplate.clone();
  const { tint, turn } = crateLook(rng);
  const col = geo.attributes.color;
  for (let i = 0; i < col.count; i++) col.setXYZ(i, col.getX(i) * tint.r, col.getY(i) * tint.g, col.getZ(i) * tint.b);
  geo.scale(scale, scale, scale);
  geo.rotateY(turn + rng.range(-CARGO_YAW, CARGO_YAW));
  geo.translate(x, y + (CRATE * scale) / 2, z);
  return setFinish(geo, FINISH.MATTE);
}

/** Rows of crates between hull-frame `z0` and `z1`, four across where the hull is wide enough. */
function crateLoad(rng, z0, z1) {
  const parts = [];
  const big = CRATE * CARGO_CRATE;
  const across = Math.floor((BARGE_BEAM - 2 * CARGO_WALL_CLEAR) / CARGO_PITCH);
  const rows = Math.floor((z1 - z0) / CARGO_PITCH);
  const zStart = (z0 + z1) / 2 - ((rows - 1) * CARGO_PITCH) / 2;
  // Half the yawed crate's footprint, batten included: what has to clear the hull's side.
  const halfFoot = (big / 2 + 0.02) * (Math.cos(CARGO_YAW) + Math.sin(CARGO_YAW));
  for (let r = 0; r < rows; r++) {
    const z = zStart + r * CARGO_PITCH;
    // The forward rows run into the bow's round: the outer slots go where the hull draws in.
    const room = Math.min(halfBeamAt(z - big / 2), halfBeamAt(z + big / 2)) - CARGO_WALL_CLEAR;
    for (let c = 0; c < across; c++) {
      const x = (c - (across - 1) / 2) * CARGO_PITCH;
      if (Math.abs(x) + halfFoot > room) continue;
      const roll = rng.next();
      if (roll < CARGO_EMPTY) continue;
      if (roll < CARGO_EMPTY + CARGO_PAIR) {
        // Two small crates, the top one stood a hair off the lower lid (0.005) so the pair's
        // touching faces — one up, one down — are never the same plane.
        const small = CRATE * CARGO_SMALL;
        parts.push(cargoCrate(rng, CARGO_SMALL, x + rng.jitter(0.06), BARGE_DECK_Y, z + rng.jitter(0.06)));
        parts.push(cargoCrate(rng, CARGO_SMALL, x + rng.jitter(0.06), BARGE_DECK_Y + small + 0.005, z + rng.jitter(0.06)));
      } else {
        parts.push(cargoCrate(rng, CARGO_CRATE, x, BARGE_DECK_Y, z));
      }
    }
  }
  return parts;
}

/**
 * The barge: a scow, a heap and a wheelhouse, all under `BARGE_AIR`.
 *
 * Returns the geometry with `userData.perches` — points on top of the heap and on the bow, in the
 * hull's own frame (bow toward +Z), for the gulls to land on — and `userData.house`, the
 * wheelhouse's windows, which game/boats.js draws as a mesh of its own on the cars' gloss material.
 *
 * `load` picks what it carries: `'trash'`, the heap and the gulls' perches, or `'crates'`, the
 * flatbed's timber crates stowed in rows on a slate-blue hull with an off-white house and no
 * perches at all — see `crateLoad`. The trash path draws exactly what it always drew from `rng`.
 */
export function createBargeMesh(rng, { load = 'trash' } = {}) {
  const crates = load === 'crates';
  const hullCol = jitterColor(crates ? PALETTE.cargoHull : PALETTE.trashHull, rng, { l: 0.03 });
  const deckCol = jitterColor(crates ? PALETTE.cargoDeck : PALETTE.trashGrime, rng, { l: 0.03 });
  const ceil = Math.min(BARGE_AIR - 0.02, PERCH_CEIL);
  const perches = [];

  const parts = [
    hullPiece(BARGE_LEN, BARGE_BEAM, -BARGE_DRAFT, BARGE_FREEBOARD, BARGE_PLAN, BARGE_RAKE, hullCol),
    deckLid(BARGE_LEN, BARGE_BEAM, 0.14, BARGE_FREEBOARD, BARGE_PLAN, deckCol),
  ];

  // A low bulwark round the deck, a shade darker than the hull, so the heap sits *in* something.
  const wall = jitterColor(crates ? PALETTE.cargoHull : PALETTE.trashHull, rng, { l: 0.02 }).offsetHSL(0, 0, -0.04);
  // Straight down the sides, then round the bow on the hull's own curve in short pieces.
  const wallZ0 = -BARGE_LEN / 2 + 0.6;
  const wallZ1 = BARGE_LEN / 2 - BOW_ROUND;
  for (const side of [-1, 1]) {
    parts.push(block(0.12, 0.22, wallZ1 - wallZ0, side * (BARGE_BEAM / 2 - 0.2), BARGE_DECK_Y,
      (wallZ0 + wallZ1) / 2, wall));
  }
  const ring = [];
  for (let k = 0; k <= 8; k++) {
    const z = wallZ1 + (k / 8) * (BOW_ROUND - 0.25);
    ring.push(z);
  }
  for (const side of [-1, 1]) {
    for (let k = 0; k < ring.length - 1; k++) {
      const a = new THREE.Vector3(side * (halfBeamAt(ring[k]) - 0.2), BARGE_DECK_Y + 0.11, ring[k]);
      const b = new THREE.Vector3(side * (halfBeamAt(ring[k + 1]) - 0.2), BARGE_DECK_Y + 0.11, ring[k + 1]);
      parts.push(rod(a, b, 0.17, wall, FINISH.PAINT));
    }
  }
  const stem = ring[ring.length - 1];
  parts.push(block((halfBeamAt(stem) - 0.2) * 2 + 0.12, 0.22, 0.12, 0, BARGE_DECK_Y, stem, wall));

  // Tyres slung over the side as fenders — the detail in every picture of a working barge, and at
  // play zoom a row of dark dots along the waterline that says "boat" rather than "box".
  const fenders = 5;
  for (let k = 0; k < fenders; k++) {
    // Along the straight sides only: a tyre hung where the bow rounds in would hang in the air.
    const z = -BARGE_LEN / 2 + 1.2 + (k * (BARGE_LEN - BOW_ROUND - 1.8)) / (fenders - 1);
    for (const side of [-1, 1]) {
      const tyre = new THREE.CylinderGeometry(0.2, 0.2, 0.12, 8);
      tyre.rotateZ(Math.PI / 2);
      tyre.translate(side * (BARGE_BEAM / 2 + 0.05), BARGE_FREEBOARD - 0.22, z + rng.jitter(0.15));
      parts.push(setFinish(bakeColor(tyre, PALETTE.trashTyre), FINISH.TYRE));
    }
  }

  // --- The load: a heap of rubbish, or rows of crates over the same stretch of deck.
  const z0 = HOUSE_Z + HOUSE_D / 2 + 0.25;
  const z1 = BARGE_LEN / 2 - 1.3;   // short of the round, where the hull is still near full beam
  if (crates) parts.push(...crateLoad(rng, z0, z1));
  else {
  const zc = (z0 + z1) / 2;
  const az = (z1 - z0) / 2;
  const ax = BARGE_BEAM / 2 - 0.4;
  const peak = ceil - BARGE_DECK_Y;
  const mound = new THREE.IcosahedronGeometry(1, 1);
  mound.scale(ax * 0.92, peak * 0.7, az * 0.95);
  mound.translate(0, BARGE_DECK_Y, zc);
  // Only the top half is wanted, and a scale cannot cut it — so the lower vertices are pressed flat
  // onto the deck. Moving a vertex up to a height still under its neighbours turns nothing over.
  const mp = mound.attributes.position;
  for (let k = 0; k < mp.count; k++) {
    if (mp.getY(k) < BARGE_DECK_Y) mp.setY(k, BARGE_DECK_Y - 0.02);
  }
  parts.push(setFinish(bakeColor(mound, PALETTE.trashHeap), FINISH.MATTE));

  // The dome the pieces follow: full height at the middle, nothing at the edges.
  const heightAt = (x, z) => {
    const u = 1 - (x / ax) ** 2;
    const v = 1 - ((z - zc) / az) ** 2;
    return u > 0 && v > 0 ? peak * Math.sqrt(u * v) : 0;
  };
  const kinds = [
    { w: 0.7, col: PALETTE.trashBag, shape: 'bag' },
    { w: 0.7, col: PALETTE.trashBag, shape: 'bag' },
    { w: 0.7, col: PALETTE.trashBag, shape: 'bag' },
    { w: 0.65, col: PALETTE.trashBagGreen, shape: 'bag' },
    { w: 0.6, col: PALETTE.trashWhite, shape: 'bag' },
    { w: 0.6, col: PALETTE.trashBox, shape: 'box' },
    { w: 0.6, col: PALETTE.trashBox, shape: 'box' },
    { w: 0.45, col: PALETTE.trashJunk, shape: 'box' },
    { w: 0.5, col: PALETTE.trashTyre, shape: 'tyre' },
    { w: 0.42, col: PALETTE.trashBarrel, shape: 'barrel' },
    { w: 0.5, col: PALETTE.trashWhite, shape: 'box' },
  ];
  // Dense enough that the mound under them only shows in the gaps: a heap, not a deck with litter.
  // Scaled with the deck's area, so a bigger barge is a bigger heap and not a sparser one.
  const pieces = Math.round(85 * BARGE_SCALE * BARGE_SCALE);
  // Pieces that hit the ceiling each stop a step lower than the last. Clamped flat to `ceil` they
  // all shared one plane — 18 to 25 of the 85 per barge, measured over five seeds — and their
  // overlapping tops z-fought across the crown of the heap. A counter rather than an rng draw, so
  // nothing after this loop reshuffles.
  const CAP_STEP = 0.008;
  let capped = 0;
  for (let k = 0; k < pieces; k++) {
    const x = rng.range(-ax, ax) * 0.9;
    const z = zc + rng.range(-az, az) * 0.92;
    const kind = rng.pick(kinds);
    const sz = kind.w * rng.range(0.7, 1.15);
    const col = jitterColor(kind.col, rng, { l: 0.05, s: 0.03 });
    let geo;
    let h;
    if (kind.shape === 'bag') {
      geo = new THREE.IcosahedronGeometry(sz / 2, 0);
      h = sz * 0.8;
      geo.scale(1, 0.8, rng.range(0.9, 1.3));
    } else if (kind.shape === 'tyre') {
      geo = new THREE.CylinderGeometry(sz / 2, sz / 2, sz * 0.32, 8);
      h = sz * 0.32;
    } else if (kind.shape === 'barrel') {
      geo = new THREE.CylinderGeometry(sz * 0.38, sz * 0.38, sz, 8);
      h = sz;
    } else {
      geo = new THREE.BoxGeometry(sz, sz * rng.range(0.6, 1), sz * rng.range(0.8, 1.4));
      h = geo.parameters.height;
    }
    geo.rotateY(rng.range(0, Math.PI));
    // Bedded into the mound by a third of itself, and never poking through the ceiling.
    const base = BARGE_DECK_Y + heightAt(x, z) * 0.85 - h * 0.35;
    const y = base > ceil - h ? ceil - h - CAP_STEP * capped++ : base;
    geo.translate(x, Math.max(BARGE_DECK_Y, y) + h / 2, z);
    parts.push(setFinish(bakeColor(geo, col), FINISH.MATTE));
    // The tallest pieces near the middle make the perches.
    if (Math.abs(x) < ax * 0.6 && heightAt(x, z) > peak * 0.5) {
      perches.push({ x, y: Math.max(BARGE_DECK_Y, y) + h, z });
    }
  }
  }

  // --- The wheelhouse. Its roof stands at `BARGE_AIR` exactly, which is as tall as the flat span
  // lets anything on this boat be. It used to stop 0.3 short so the funnel could show over it, which
  // left the roof 0.02 above the heap: at play zoom the house vanished into the rubbish and the
  // barge stopped reading as a barge (Tyler, 2026-10-08). The house is the silhouette; the funnel
  // gave way.
  const roofTop = BARGE_AIR;
  const roofY = roofTop - 0.11;
  const houseH = roofY - BARGE_DECK_Y;
  const winY = roofY - 0.38;
  // Painted steel, hunter green with rust and grime over it. The walls go in with the hull and wear
  // its paint (Tyler, 2026-10-14: every vehicle on the cars' paint); the rust and the grime are
  // `FINISH.MATTE`, so only the paint glints. They were briefly on the gloss material before, as
  // `FINISH.TYRE`, whose diffuse of 0.64 took the green to black — which is why MATTE exists.
  const steel = jitterColor(crates ? PALETTE.cargoHouse : PALETTE.trashHouse, rng, { l: 0.03 });
  const rust = PALETTE.trashRust;
  parts.push(
    block(HOUSE_W, houseH, HOUSE_D, 0, BARGE_DECK_Y, HOUSE_Z, steel),
    // The roof's lip, rusted through, and the roof in the walls' green: a shade darker drew it black.
    block(HOUSE_W + 0.16, 0.08, HOUSE_D + 0.16, 0, roofY, HOUSE_Z, rust, FINISH.MATTE),
    block(HOUSE_W + 0.04, 0.03, HOUSE_D + 0.04, 0, roofY + 0.08, HOUSE_Z, steel),
    // The scum line round the foot, where spray and the deck's slop sit, proud of the walls by 0.01.
    block(HOUSE_W + 0.02, 0.2, HOUSE_D + 0.02, 0, BARGE_DECK_Y, HOUSE_Z, PALETTE.trashGrime, FINISH.MATTE),
  );
  // Rust run down from the window frames. Fixed rather than drawn from `rng`, which the gulls are
  // seeded off afterwards (game/boats.js), so a draw here would reshuffle every flock. Each streak is
  // [position along the face as a fraction of it, length]; proud of the walls by 0.03, a hair past
  // the glass, so neither shares a plane with anything.
  const STREAKS = [[-0.62, 0.42], [-0.18, 0.26], [0.3, 0.5], [0.71, 0.3]];
  for (const [f, len] of STREAKS) {
    for (const side of [-1, 1]) {
      // Down the long faces (x = ±W/2) and the two ends (z = HOUSE_Z ± D/2).
      parts.push(block(0.04, len, 0.1, side * (HOUSE_W / 2 + 0.01), winY - len,
        HOUSE_Z + f * HOUSE_D * 0.45, rust, FINISH.MATTE));
      parts.push(block(0.1, len * 0.85, 0.04, f * HOUSE_W * 0.45 * side, winY - len * 0.85,
        HOUSE_Z + side * (HOUSE_D / 2 + 0.01), rust, FINISH.MATTE));
    }
  }
  // The windows: a band round the top of the house, proud of the walls by 0.015, in the cars'
  // glass. The one part on a geometry of its own, because game/boats.js draws it on the gloss
  // material, and a gloss material is centred on one geometry's bounds (the hull is not one).
  const house = setFinish(block(HOUSE_W + 0.03, 0.28, HOUSE_D + 0.03, 0, winY, HOUSE_Z, PALETTE.carGlass),
    FINISH.GLASS);

  // The smoke stack: dark, with a pale band and a black lip — the funnel every working boat has.
  // It came up through the roof while the roof sat 0.3 lower; with the roof at the ceiling there is
  // nothing left for it to stand proud by, so it rides the back wall, half buried in it, to the
  // roofline. The house hides it when the boat runs away from the camera, which is the price of
  // the taller house and the cheaper of the two.
  const stackTop = BARGE_AIR - 0.02;
  const stackX = 0.45;
  const stackZ = HOUSE_Z - HOUSE_D / 2 - 0.08;
  const stackH = stackTop - BARGE_DECK_Y;
  const stack = new THREE.CylinderGeometry(0.2, 0.2, stackH - 0.06, 10);
  stack.translate(stackX, BARGE_DECK_Y + (stackH - 0.06) / 2, stackZ);
  parts.push(setFinish(bakeColor(stack, PALETTE.trashStack), FINISH.PAINT));
  const band = new THREE.CylinderGeometry(0.215, 0.215, 0.09, 10);
  band.translate(stackX, stackTop - 0.14, stackZ);
  parts.push(setFinish(bakeColor(band, PALETTE.trashWhite), FINISH.PAINT));
  const lip = new THREE.CylinderGeometry(0.225, 0.225, 0.06, 10);
  lip.translate(stackX, stackTop - 0.03, stackZ);
  parts.push(setFinish(bakeColor(lip, PALETTE.trashTyre), FINISH.METAL));

  // ...and the bow, on the stem where the bulwark comes round: a bird on the very front of the boat.
  // Not on the cargo barge, which carries no gulls: nothing on it to scavenge.
  if (!crates) perches.push({ x: 0, y: BARGE_DECK_Y + 0.22, z: stem });

  const geo = merge(parts);
  geo.userData.perches = perches;
  geo.userData.house = house;
  return geo;
}

// --- The sailboat --------------------------------------------------------------
//
// The boat that asks for the lift. It used to be a tug, and a tug's wheelhouse and mast read as
// "a boat" without saying *why* this one needs the bridge out of the way when the barge does not.
// A sailboat's mast says it on sight: a white hull, sails down and furled along the boom, and a
// stick standing far taller than anything else on the water. The simulation still calls it the
// tug (`TUG_AIR`, `TUG_LEN`, `kind: 'tug'`) — it is the same boat to everything but the eye.

const SAIL_FREEBOARD = 0.5;
const SAIL_DRAFT = 0.3;
// Where the white topsides meet the blue stripe. High enough that a band of it shows above the
// water: at 0.07 it sat under the surface and the hull read as white all the way down.
const BOOT_Y = 0.17;
// A yacht's planform: a wide transom, fullest just aft of the middle, and a fine entry to a point.
const SAIL_PLAN = [0.8, 0.95, 1, 0.97, 0.82, 0.5, 0.06];
const SAIL_RAKE = [0.06, 0, 0, 0.02, 0.1, 0.22, 0.32];
const SAIL_DECK_Y = SAIL_FREEBOARD + 0.05;
const MAST_Z = TUG_LEN * 0.12;

/**
 * The sailboat: short, white, and the one that has to ask.
 *
 * **The masthead is placed at `TUG_AIR`, not measured afterwards.** It is the tallest thing on the
 * boat and the only number in the clearance chain a bit of styling could quietly break: a first
 * cut of the old tug with a mast eyeballed on top came out at 2.81, which was over the 2.75 an
 * arched span left at the time, and would have left it unable to reach the drawbridge at all. Hanging the
 * mast off the constant means the geometry cannot disagree with the chain — and everything else up
 * there (stays, spreaders) is hung off the masthead and stops short of it.
 *
 * `TUG_AIR` is capped by the two *arched* spans the boat has to sail under unopened, so the arch
 * rise is the real ceiling on how big this mast can look.
 */
export function createTugMesh(rng) {
  const L = TUG_LEN;
  const white = jitterColor(PALETTE.sailHull, rng, { l: 0.015, s: 0.01 });
  const trim = jitterColor(PALETTE.sailTrim, rng, { l: 0.03 });
  // White on deck as well as on the topsides: a glass-fibre boat. The barge's tan deck here made the
  // hull read as a white rim round a brown boat.
  const deckCol = jitterColor(PALETTE.sailHull, rng, { l: 0.04, s: 0.01 }).offsetHSL(0, 0, -0.06);

  const parts = [
    hullPiece(L, TUG_BEAM, -SAIL_DRAFT, BOOT_Y, SAIL_PLAN, SAIL_RAKE, trim),
    hullPiece(L, TUG_BEAM, BOOT_Y, SAIL_FREEBOARD, SAIL_PLAN, null, white),
    deckLid(L, TUG_BEAM, 0.12, SAIL_FREEBOARD, SAIL_PLAN, deckCol, FINISH.PAINT),
  ];

  // The coachroof: a low white cabin aft of the mast, with a dark band of windows down each side.
  // The band is a hair wider and shorter than the cabin, so no face of one lies on a face of the
  // other.
  const cabinZ = -L * 0.1;
  const cabin = jitterColor(PALETTE.sailCabin, rng, { l: 0.015, s: 0.01 });
  parts.push(block(1.25, 0.32, L * 0.36, 0, SAIL_DECK_Y, cabinZ, cabin));
  parts.push(block(1.27, 0.1, L * 0.36 - 0.25, 0, SAIL_DECK_Y + 0.12, cabinZ, PALETTE.rigging, FINISH.GLASS));

  // The mast, from the deck to `TUG_AIR` exactly: the tallest the arched spans allow. A 1.5x mast
  // (4.82) was tried at the bench and stood through the bridge decks, so it is capped here.
  const foot = SAIL_DECK_Y;
  const mastH = TUG_AIR - foot;
  const mastTop = foot + mastH;
  const mast = new THREE.CylinderGeometry(0.055, 0.09, mastH, 8);
  mast.translate(0, foot + mastH / 2, MAST_Z);
  parts.push(setFinish(bakeColor(mast, PALETTE.mast), FINISH.METAL));

  // Spreaders, three fifths of the way up, and the shrouds over them to the deck edge.
  const top = new THREE.Vector3(0, mastTop - 0.06, MAST_Z);
  const sprY = foot + mastH * 0.6;
  const sprW = 0.5;
  parts.push(rod(new THREE.Vector3(-sprW, sprY, MAST_Z), new THREE.Vector3(sprW, sprY, MAST_Z), 0.04, PALETTE.mast));
  for (const side of [-1, 1]) {
    const tip = new THREE.Vector3(side * sprW, sprY, MAST_Z);
    const chain = new THREE.Vector3(side * (TUG_BEAM / 2 - 0.25), SAIL_DECK_Y, MAST_Z - 0.2);
    parts.push(rod(top, tip, 0.03, PALETTE.rigging));
    parts.push(rod(tip, chain, 0.03, PALETTE.rigging));
  }

  // Backstay to the transom. There is no forestay: it was a fat white furled-jib spar from the
  // masthead to the stemhead and read as a pole stuck diagonally in the bow, so it came out.
  const transom = new THREE.Vector3(0, SAIL_DECK_Y, -L / 2 + 0.15);
  parts.push(rod(top, transom, 0.03, PALETTE.rigging));

  // The boom, and the mainsail lowered onto it under a blue cover: fat at the mast where the sail
  // is bunched up, thinning aft. This is "sails down" — the one shape on the boat that is not a
  // stick or a box.
  const boomY = SAIL_DECK_Y + 0.6;
  const boomAft = -L / 2 + 0.45;
  // Both swung 2.5 degrees about the mast (the boom's pivot), so the sail sits slightly off the
  // centreline rather than dead astern.
  const swing = (geo) => {
    geo.translate(0, 0, -MAST_Z);
    geo.rotateY(THREE.MathUtils.degToRad(2.5));
    geo.translate(0, 0, MAST_Z);
    return geo;
  };
  parts.push(swing(spar(boomAft, MAST_Z - 0.02, 0.04, 0.04, boomY, PALETTE.mast, 6)));
  parts.push(swing(spar(boomAft + 0.25, MAST_Z - 0.08, 0.08, 0.17, boomY + 0.12, trim, 8, FINISH.MATTE)));

  // A blocky outboard clamped to the transom: a dark cowl on the deck line, a leg dropping past
  // the waterline and a little prop block at its foot. It reaches 0.3 past the stern, so the boat's
  // length (TUG_LEN) and the clearance chain above are unchanged by it.
  const sternZ = -L / 2;
  parts.push(block(0.46, 0.5, 0.5, 0, SAIL_DECK_Y - 0.05, sternZ - 0.1, PALETTE.rigging));
  parts.push(block(0.16, 0.8, 0.22, 0, -0.25, sternZ - 0.2, PALETTE.mast, FINISH.METAL));
  parts.push(block(0.1, 0.1, 0.3, 0, -0.32, sternZ - 0.2, PALETTE.rigging));

  return merge(parts);
}

function merge(parts) {
  // Every part carries `aFinish`, or `mergeGeometries` returns null for the lot.
  for (const p of parts) if (!p.attributes.aFinish) throw new Error('boat: a part has no finish');
  const geo = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  return geo;
}
