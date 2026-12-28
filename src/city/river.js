import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bakeColor, propMaterial } from '../util/geo.js';
import { PALETTE, color, jitterColor } from '../palette.js';
import {
  GRID_I, GRID_J, lineX, lineZ, halfRoadZ, riverBanks, riverRow, segmentKey,
  harborBasin, coastEast, coastWest, coastNorth, isArterialZ, LTRAIN_NS, BIG_CITY, SIDEWALK_EXTRA, METRO,
  SANDBAR, riverRoadKerbs,
} from './grid.js';
import {
  harborPiers, coastZ, seaInset, seaStartX, coastArcStart, southShore, shoreZ, seaRimSouth, southKerbZ,
  parkShore, seawallX,
} from './harborplan.js';
import { SLAB_X, KERB_H, PAVE_INSET, EDGE_FADE, FADE_RINGS } from './ground.js';
import { EDGE_FOG } from '../game/edgefog.js';
import { grimeWall } from './grime.js';
// Used at build time only, so the cycle with geometry/bridge.js (which imports this module) is safe.
import { DECK_SEGMENTS } from '../geometry/bridge.js';
import { patchRiverWater, patchHarborWater, getWaterStyle, SEA_RUN_IN } from './riverwater.js';
import { fillMat, patchProc } from './procmat.js';
import { createBankLand, createSandbar, planShore, shoreAt, shoreColumns } from './sandbar.js';
import { paveRun } from './walkslabs.js';

// A river running east-west through the city, and the four crossings that get over it.
//
// **The city is a block row taller than it is wide so that the water costs it nothing.** One of
// the six rows is the channel; the other five carry the same 25 buildable blocks a 5x5 city had,
// and every street survives — there is one *more* east-west street than there used to be. That is
// the whole reason `GRID` had to come apart into `GRID_I` and `GRID_J` (see grid.js), and it is
// the alternative to the obvious version of this feature, which is to flood a row and lose five
// blocks plus whichever one-per-city landmark happened to be standing on one of them.
//
// The row *is* the river, which is what makes the rest cheap: `blockBounds` already describes the
// channel, `layout.js` types those blocks `'river'` and every generator that walks `'built'`
// blocks skips them without being told, and the two crossings with no bridge are ordinary closed
// segments — the same mechanism a park district uses when it builds over a road.
//
// What this module owns: where the river goes and which crossings bridge it (`planRiver`), the
// channel's own geometry, and the deck profile the fixed spans arch on (`deckHeightAt`). The
// bridges themselves are `geometry/bridge.js`; the one that lifts is `game/drawbridge.js`.

// --- Depth ------------------------------------------------------------------
//
// **A camera number, not a taste one.** This view looks down at 33 degrees, so anything of height
// `h` hides the ground within `1.54h` behind it — and a channel wall hides the water in front of
// it by exactly the same arithmetic. At 2.0 deep the near wall covers 3.1 of the channel's 12
// units, which is enough to read as a cutting and leaves most of the water in shot; at 3.5 it
// would be 5.4 of 12 and the river would be a trench with a stripe of blue in it.
//
// It is also the boat clearance under a flat span, which is the other half of why the fixed
// bridges arch — see `ARCH_RISE`.
export const WATER_Y = -2.0;

// How far the channel wall carries on below the waterline. Nothing is ever seen down there; this
// only stops a seam showing at the water's edge if the two ever disagree by a rounding error.
const WALL_FOOT = 0.6;

// --- The embankment ---------------------------------------------------------
//
// A riverside street presents a pavement to the water exactly as every other street in this city
// presents one to its buildings, and the first cut of this had none: the road's kerb *was* the
// bank, with a wall standing on it. That reads as a canal cut through the tarmac rather than as a
// city built along a river, and it left the two junction rows on the banks with nowhere to put a
// rider's feet.
//
// **The 1.4 comes out of the water, and there is nowhere else for it to come from.** The row is
// `BLOCK` = 12 units between kerbs and the grid's pitch is uniform, so a walk on each bank takes
// the channel to 9.2 — a shade over one road width rather than the one and a half it was. Widening
// the row instead would mean a non-uniform `lineZ`, which is a second refactor the size of the
// first one.
//
// 1.4 rather than the 1.0 a park's frontage gets (`PARK_WALK` in ground.js): this one has to hold
// a fare marker's pin, which `cornerFor` stakes 0.5 past the kerb, and it has a railing standing on
// its far edge.
// Plus the wider pavement (`SIDEWALK_EXTRA`, grid.js): the row grew by twice that with every other
// block row, and it goes into the walks rather than the water, so the channel stays 15 across.
export const EMBANK_WALK = 1.4 + SIDEWALK_EXTRA;

// --- Railings ---------------------------------------------------------------
//
// Along the water and across every span, in place of the solid parapet this opened with. A wall is
// the honest thing for a river to have and it is the wrong thing for *this* camera: at 0.75 tall it
// hid `1.087h` = 0.8 units of whatever lay behind it, which on the south bank is the near lane of
// the road below — a car's far flank clears it by 0.33 units and no more. A railing hides nothing,
// because you can see through it.
//
// Sized to survive play zoom rather than to be correct: 1 world unit is 7.7px, so a 0.14 section is
// about a pixel and the posts are what carry the rhythm. Under about 1.5 units of pitch they merge
// into a grey band; much over 2 and the rail reads as floating.
export const RAIL_H = 0.62;
export const RAIL_W = 0.14;
export const RAIL_POST_PITCH = 1.7;

// --- The arch ---------------------------------------------------------------
//
// The three fixed spans hump. It buys two things, and the second is what makes the feature hang
// together: cars get a little elevation and pitch going over, and boats get somewhere to go.
//
// A bascule leaf has to be flat to lie down and to hinge, so the drawbridge is the one span at
// plain road level — and the arch is what lets a boat clear the other three. **The bridge that
// lifts is the bridge that could not arch**, which is a better reason than "this one is special".
//
// Measured to the deck's soffit, since that is what a boat hits:
//
//     flat span, deck 0.35 thick     soffit -0.35    clearance 1.65
//     arched span at the crest       soffit +1.55    clearance 3.55
//     barge, air draught 1.63                        clears both, by 0.02 under the flat
//     tug (the sailboat), air 3.4                    clears the arches by 0.15,
//                                                    1.75 short of the flat one
//
// **The rise is what the mast is allowed to be.** The gap between the two clearances is the rise
// and nothing else — move the water and both move together — so how far the sailboat's mast can
// tower over a barge's load is set here. At 1.1 the mast stood 2.4 off the water and read as a
// stub next to the cars on the deck above it; asked for "a big mast, to show why the bridge has to
// open", the only lever that moves it a long way is this one.
//
// **The rise is a camera number too.** A world-Y lift of `h` moves `6.45h` px up the screen at
// play zoom (SCREEN_PER_WORLD_Y 0.838 x 7.7 px per unit), so 1.9 is about 12px — a clear hump, and
// still short of the roadworks hop's 2.75 apex (~18px), so the bridges read as a lift rather than
// a jump. Peak grade is `rise * pi / span`: 26 degrees on the 12-unit span, 29 on the narrow one.
export const ARCH_RISE = 1.9;
export const DECK_THICK = 0.35;
/** Soffit of a flat span, and of an arched one at its crest. What a boat has to fit under. */
export const FLAT_SOFFIT = -DECK_THICK;
export const ARCH_SOFFIT = ARCH_RISE - DECK_THICK;

/** Air draughts, exported so `tools/probe.mjs` can assert the chain above rather than the outcome. */
// The barge's is 0.02 under the flat soffit's 1.65: the trash barge's wheelhouse wants every bit of
// height there is (its roof sits on this exactly), and the drawbridge is the only span it has to
// fit under. It was 1.6, with the roof a further 0.3 down to let the funnel show over it; at that
// height the house stood 0.02 proud of the heap and the boat read as a pile of rubbish afloat.
export const BARGE_AIR = 1.63;
export const TUG_AIR = 3.4;

// How far a bridge deck reaches beyond the road it carries: its footway, and the edge beam under
// it. **The same 1.4 the embankment walk is**, deliberately — a pavement that narrowed as it
// crossed the river would be the one place in the city where the footway is worth noticing, and it
// is the wrong place. It opened at 0.4, which left 0.12 of shoulder inside the railing: under a
// pixel at play zoom, so the railing looked like it was standing in the road.
export const DECK_OVERHANG = EMBANK_WALK;

// --- Where the river goes ----------------------------------------------------

/**
 * **The middle two rows only, so the river splits the city roughly in half.**
 *
 * With six rows and one of them water, the land either side comes out 2 and 3 — which is as near
 * to half as an odd number of land rows gets, and it is the whole point of the feature: a river
 * that runs down one edge of the map is a moat, and what makes this worth having is that every
 * trip across town has to pick a crossing.
 *
 * The outer rows are excluded for a second reason as well. A river against the ring road would put
 * the outermost street — the one that never stops for a signal, and the one the police corridor
 * drives end to end — on an embankment with water down one side.
 */
// Where the fixed bridges stand on the 5 × 5 island: a block in from the coast, two of them
// (`planRiver`). `?bridges=classic` keeps the ring bridges and the L's span beside the leaf.
export const BRIDGES_INLAND = !BIG_CITY && (typeof location !== 'undefined'
  ? new URLSearchParams(location.search).get('bridges') !== 'classic'
  : globalThis.process?.env?.BRIDGES !== 'classic');

const middleRow = (rng) => rng.int(Math.floor((GRID_J - 1) / 2), Math.ceil((GRID_J - 1) / 2));

/**
 * Which crossings carry a bridge, and what kind. **Three of the six** in the 5 × 6 city, four of
 * the seven in the 6 × 7 (the fourth is fixed, beside the drawbridge — see below).
 *
 * **On the island the fixed bridges stand a line in from each coast** and the ring roads end at the
 * water — see the end of this function. What follows is the rule under `?bridges=classic` and on
 * `?city=big`.
 *
 * **The two ring roads always bridge.** The outermost roads are the signal-free ring (grid.js), the
 * police corridor drives one end to end, and ambient traffic yields into it rather than stopping —
 * breaking either one would need a fallback in all three. Exactly **one** interior crossing bridges,
 * and it is the drawbridge; the other three are open water.
 *
 * It opened with four — the two ring roads and two interior spans — and four is too many ways over.
 * With that many, a lift was an inconvenience routed round without the player ever noticing which
 * bridge had closed or why. One interior crossing makes the drawbridge **the** way through the
 * middle of the city, so raising it is the difference between driving across town and driving round
 * it.
 *
 * That still leaves **two ways across while the leaf is up**, which is the guarantee this rests on:
 * the span may close a route, but it may never cut the city in half. `tools/probe.mjs` asserts it
 * over all 7,056 (origin, heading, destination) triples with the lanes blocked rather than trusting
 * the sentence.
 */
export function planRiver(rng) {
  const row = middleRow(rng);

  const crossings = new Map();
  for (let i = 0; i <= GRID_I; i++) crossings.set(i, 'water');
  crossings.set(0, 'fixed');
  crossings.set(GRID_I, 'fixed');

  // One interior line, and it is the one that lifts. Never a ring road: the ring is the way round
  // everything else in this game, and a lift that closed it would take the escape route away at the
  // same moment it takes the direct one.
  //
  // And always one of the **middle** lines, so the drawbridge sits in the centre of the map on every
  // seed. It used to be any of the four interior lines, and one on line 1 or 4 is a block from a
  // ring bridge — lifting it barely moved anyone's route. With an odd column count no line sits on
  // x = 0, so it is whichever of the two either side of it the seed picks (the same pair the
  // arterial is drawn from in layout.js). Still one `rng.int`, so every draw after it in the layout
  // stream — the park districts, the buildings — comes out as it did before.
  //
  // The 6 × 7 city has one more line and an even column count, so its middle line is unique (3,
  // which is also the north-south arterial) and the draw above has nothing to pick between. It
  // spends that same one `next()` on a **fourth crossing**, fixed, one line to the west or east
  // of the drawbridge. Three across seven lines put three blocks between every way over, and with
  // the leaf up the taxi was driving round by the ring; four across seven is the density three
  // across six had (4 of 7 ≈ 3 of 6, where the rejected first cut was 4 of 6). Beside the
  // drawbridge rather than beside the ring, so a lift still leaves the far side three blocks from
  // a crossing and the near side one — a choice the player can see, not a bridge the ring already
  // made redundant.
  //
  // **Except under the L.** The train runs north-south down the arterial (`LTRAIN_NS`), crossing
  // the river at deck height 6.4, and a leaf lifted under it would go through the deck. So the
  // train's line always gets a fixed bridge and the leaf never sits on it: with the arterial on the
  // middle line the leaf moves one line over, to the side the seed picks; with it one line west,
  // the leaf stays in the middle and the fixed crossing is the arterial's. Four crossings either
  // way, two of them beside each other in the middle of the map, and the same single `next()`.
  let draw = null;
  if (GRID_I % 2 === 0 && GRID_I >= 6) {
    const side = rng.next() < 0.5 ? -1 : 1;
    const mid = GRID_I / 2;
    const rail = LTRAIN_NS ? [...Array(GRID_I + 1).keys()].find((i) => i > 0 && i < GRID_I && isArterialZ(i)) : undefined;
    if (rail === mid) {
      draw = mid + side;
      crossings.set(mid, 'fixed');
    } else if (rail !== undefined) {
      draw = mid;
      crossings.set(rail, 'fixed');
    } else {
      draw = mid;
      crossings.set(draw + side, 'fixed');
    }
  } else if (GRID_I >= 2) {
    draw = rng.int(Math.floor(GRID_I / 2), Math.ceil(GRID_I / 2));
    // The 5 × 5 island carries the L too, down an arterial drawn from the same two middle lines —
    // so the leaf can land under the deck, and on any other line the train would cross on open
    // water. The even grid's answer again: the leaf takes the other middle line if it has to, and
    // the train's line gets a fixed bridge. Four crossings of six, the two in the middle side by
    // side; the same single draw.
    const rail = LTRAIN_NS ? [...Array(GRID_I + 1).keys()].find((i) => i > 0 && i < GRID_I && isArterialZ(i)) : undefined;
    if (rail === draw) {
      draw = draw === Math.floor(GRID_I / 2) ? Math.ceil(GRID_I / 2) : Math.floor(GRID_I / 2);
      crossings.set(rail, 'fixed');
    } else if (rail !== undefined) {
      crossings.set(rail, 'fixed');
    }
  }
  if (draw !== null) crossings.set(draw, 'draw');

  // **The 5 × 5 island's crossings sit a block in from the coast, and there are three** (Tyler,
  // 2026-10-18: "kill one of the fixed bridges. Pull the outer ones in a block"). The two ring
  // bridges move to lines 1 and 4, and the L's fixed span goes: the train has its own truss over
  // the water (game/ltrain.js) and needs no road under it, and of the three fixed spans it was the
  // one sitting right beside the drawbridge, so it was the one doing the least. What is left is a
  // fixed bridge, the leaf and a fixed bridge, one or two lines apart — the most even three of six
  // can be once the leaf has to stay in the middle. The ring roads end at the water in a bend on
  // each bank, the same two-armed node as a ring corner, so nothing needs a signal or a yield there.
  //
  // After the draw, so the layout stream reads exactly what it did. `?bridges=classic` keeps the
  // old four; `?city=big` is left as it was.
  if (BRIDGES_INLAND && GRID_I >= 4) {
    for (const [i, kind] of crossings) if (kind === 'fixed') crossings.set(i, 'water');
    crossings.set(1, 'fixed');
    crossings.set(GRID_I - 1, 'fixed');
    // **The metro has five** (`?city=metro`): those two, the leaf in the middle, and a fixed span on
    // each of its two north-south arterials (lines 3 and 7, city/layout.js). Three across eleven
    // lines left four blocks between every way over, which on a map this wide is a detour the
    // player gives up on; five puts a crossing every second line, the island's own spacing. And
    // every fixed span arches, so it is four Big Air jumps rather than two. The leaf up still leaves
    // four ways across.
    if (METRO) {
      crossings.set(3, 'fixed');
      crossings.set(GRID_I - 3, 'fixed');
    }
  }

  // The crossings with no bridge are closed roads in the ordinary sense — `legalExits` drops them,
  // the network never bakes an edge, ambient traffic and the router both plan around them for free.
  const closed = [];
  for (const [i, kind] of crossings) {
    if (kind === 'water') closed.push(segmentKey(i, row, i, row + 1));
  }

  return { row, crossings, draw, closed };
}

// --- The registry ------------------------------------------------------------
//
// `grid.js` holds the row, because the median islands and the road markings need it and grid.js is
// what they read. The crossings live here, because what needs them is the geometry, the roadworks
// site filter and the drawbridge.

let crossingKinds = new Map();

export function setRiverCrossings(crossings) {
  crossingKinds = new Map(crossings ?? []);
}

/** Which crossings there are, as one object a city: a new city is a new one, so it keys a memo (`planShore`). */
export const crossingPlan = () => crossingKinds;

/** 'fixed', 'draw' or 'water' for the road running along Z at line i — null if there is no river. */
export const riverCrossing = (i) => (riverRow() === null ? null : crossingKinds.get(i) ?? 'water');

/** Every line index that carries a bridge deck, fixed or lifting. */
export const bridgeLines = () => [...crossingKinds.keys()]
  .filter((i) => crossingKinds.get(i) !== 'water')
  .sort((a, b) => a - b);

/** The line the drawbridge is on, or null. */
export const drawbridgeLine = () => {
  for (const [i, kind] of crossingKinds) if (kind === 'draw') return i;
  return null;
};

/**
 * The water's own two edges: the channel less the embankment walk on each bank.
 *
 * `riverBanks` in grid.js gives the abutment lines, which is what the bridges span. The water is
 * narrower than that by a walk on each side, and the two are easy to confuse — anything asking "where
 * does the wet bit start" wants this one, or `shoreAt` (city/sandbar.js) where the banks curve.
 */
export function waterEdges() {
  const banks = riverBanks();
  if (!banks) return null;
  return { z0: banks.z0 + EMBANK_WALK, z1: banks.z1 - EMBANK_WALK };
}

/**
 * A straight run of railing along x, standing on whatever is at `y`.
 *
 * Posts on a fixed pitch with a top and a mid rail. The pitch is walked from the *centre* of the
 * run rather than from one end, so a railing either side of a bridge keeps its rhythm across the
 * gap instead of restarting at each abutment — which at 1.7 units is the difference between a fence
 * and a row of fences.
 */
function straightRailing(x0, x1, z, y, col) {
  const parts = [];
  const len = x1 - x0;
  if (len < RAIL_W) return parts;

  for (const [h, thick] of [[RAIL_H - RAIL_W / 2, RAIL_W], [RAIL_H * 0.5, RAIL_W * 0.7]]) {
    const rail = new THREE.BoxGeometry(len, thick, thick);
    rail.translate((x0 + x1) / 2, y + h, z);
    parts.push(bakeColor(rail, col));
  }

  // Posts on a **world** pitch rather than measured from the run's own start, so that the railing
  // reads as one continuous fence with the bridges cut out of it rather than as a row of separate
  // fences each starting its pattern afresh.
  const at = [];
  const first = Math.ceil((x0 - 0) / RAIL_POST_PITCH) * RAIL_POST_PITCH;
  for (let x = first; x <= x1 - RAIL_W / 2; x += RAIL_POST_PITCH) {
    if (x < x0 + RAIL_W / 2) continue;
    at.push(x);
  }
  // ...and one at each end regardless, because the pitch does not know where a run stops. Without
  // them a run ends with its two rails hanging in mid-air and the corner where it meets a bridge's
  // own railing left open — which is invisible over the city, where there is dark ground behind it,
  // and is two bright specks of **sky** at the mouth, where there is not.
  for (const end of [x0 + RAIL_W / 2, x1 - RAIL_W / 2]) {
    if (!at.some((x) => Math.abs(x - end) < RAIL_W)) at.push(end);
  }
  for (const x of at) {
    const post = new THREE.BoxGeometry(RAIL_W, RAIL_H, RAIL_W);
    post.translate(x, y + RAIL_H / 2, z);
    parts.push(bakeColor(post, col));
  }
  return parts;
}

// How far along the embankment the walk takes to come up to an arched footway, from the corner.
// The deck has already risen `archAt(EMBANK_WALK / span)` — 0.35, a whole kerb — by the water's
// edge, so a walk that stayed flat to the corner met the footway as a wedge-shaped step (Tyler,
// 2026-12-04: "a little bit of a raised lip"). 2.5 keeps the grade under 1 in 7 and stays well
// inside the shortest run between a bridge and anything else on the bank.
export const WALK_RAMP = 2.5;

// The embankment walk's colour as this city built it, so an arched deck's footway can wear the
// same one: the ramp and the footway are one surface and a jitter apart reads as a seam.
let walkColour = null;
export const embankWalkColour = () => walkColour;
const RAMP_COLS = 6;
const RAMP_ROWS = 6;

/**
 * The end of an embankment walk where it meets an arched span, warped up to the footway.
 *
 * Height is the deck's own profile along z, faded out along x with a smoothstep, so it agrees with
 * the footway exactly along the shared edge and with the flat walk along the far one — and leaves
 * neither with a crease, since a smoothstep has no slope at either end. Along the street kerb the
 * profile is zero, so the kerb line the block pavements present is untouched.
 *
 * Laid on top of the run's own kerb box (which stays at `KERB_H`), so only the faces the box does
 * not already have are built: the warped pavement, its water-side rim, the riser down to the box on
 * the channel side, and a railing that climbs with it to meet the bridge's.
 */
function walkRamp(xa, xb, bridgeX, roadX, kerbZ, waterZ, z0, span, { kerbCol, walkCol, wallCol }) {
  const parts = [];
  const smooth = [];
  const fade = (x) => {
    const t = Math.min(1, Math.abs(x - bridgeX) / WALK_RAMP);
    return 1 - t * t * (3 - 2 * t);
  };
  // The deck's profile **as the deck draws it**: `loftedStrip` is a chord per segment, and near
  // the abutment a `sin^2` is convex, so the chord rides above the true curve. Sampling the curve
  // left the footway standing proud of the ramp by a hair, and its edge beam showed as a dark line
  // down the seam.
  // At the water's edge itself it is the curve: the bridge's own footway starts there, on a joint of its
  // own, and the chord stood above it by enough to show as a bright crack across the walk.
  const profile = (z) => {
    if (Math.abs(z - waterZ) < 1e-6) return archAt((z - z0) / span, span).y;
    const f = Math.min(Math.max((z - z0) / span, 0), 1) * DECK_SEGMENTS;
    const k = Math.min(Math.floor(f), DECK_SEGMENTS - 1);
    const a = archAt(k / DECK_SEGMENTS, span).y;
    const b = archAt((k + 1) / DECK_SEGMENTS, span).y;
    return a + (b - a) * (f - k);
  };
  const rise = (x, z) => profile(z) * fade(x);
  // Its slope, analytically, for normals that match the deck's: `bendNormals` in
  // geometry/bridge.js lights the footway off the true arch's slope, not off its chords, so along
  // the shared edge this answers exactly what the footway does.
  const fadeSlope = (x) => {
    const d = x - bridgeX;
    const t = Math.abs(d) / WALK_RAMP;
    return t >= 1 ? 0 : (-6 * t * (1 - t) * Math.sign(d)) / WALK_RAMP;
  };
  const normalAt = (x, z) => {
    const dx = (profile(z) - 0.01) * fadeSlope(x);
    const dz = archAt((z - z0) / span, span).slope * fade(x);
    return new THREE.Vector3(-dx, 1, -dz).normalize();
  };
  const towardWater = Math.sign(waterZ - kerbZ);
  const innerZ = waterZ - towardWater * PAVE_INSET;

  // Triangles wound to face `want`, checked from the winding itself rather than trusted.
  const tris = (pos, want) => {
    const out = [];
    for (let k = 0; k < pos.length; k += 9) {
      const [ax, ay, az, bx, by, bz, cx, cy, cz] = pos.slice(k, k + 9);
      const n = new THREE.Vector3(bx - ax, by - ay, bz - az).cross(new THREE.Vector3(cx - ax, cy - ay, cz - az));
      out.push(...(n.dot(want) >= 0 ? [ax, ay, az, bx, by, bz, cx, cy, cz] : [ax, ay, az, cx, cy, cz, bx, by, bz]));
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(out), 3));
    geo.computeVertexNormals();
    return geo;
  };
  const UP = new THREE.Vector3(0, 1, 0);

  // The warped top, in two colours: the pavement, and the kerb-coloured rim the railing stands on.
  // Rows land on the deck's own segment joints as well as on an even spacing, so the kinks in
  // its chorded profile fall on an edge of ours rather than inside a face.
  const knotsBetween = (za, zb) => {
    const lo = Math.min(za, zb);
    const hi = Math.max(za, zb);
    const at = [...Array(RAMP_ROWS + 1).keys()].map((r) => za + ((zb - za) * r) / RAMP_ROWS);
    for (let k = 1; k < DECK_SEGMENTS; k++) {
      const z = z0 + (span * k) / DECK_SEGMENTS;
      if (z > lo + 1e-3 && z < hi - 1e-3) at.push(z);
    }
    return at.sort((a, b) => (za < zb ? a - b : b - a));
  };
  const grid = (za, zb, col) => {
    const pos = [];
    // The 0.01 the flat walk stands above its kerb box, faded out toward the bridge so the ramp
    // meets the footway exactly rather than a hundredth proud of it (a dotted line at the seam).
    const y = (x, z) => KERB_H + 0.01 * (1 - fade(x)) + rise(x, z);
    const rows = knotsBetween(za, zb);
    for (let c = 0; c < RAMP_COLS; c++) {
      const x0 = xa + ((xb - xa) * c) / RAMP_COLS;
      const x1 = xa + ((xb - xa) * (c + 1)) / RAMP_COLS;
      for (let r = 0; r < rows.length - 1; r++) {
        const zA = rows[r];
        const zB = rows[r + 1];
        pos.push(
          x0, y(x0, zA), zA, x0, y(x0, zB), zB, x1, y(x1, zB), zB,
          x0, y(x0, zA), zA, x1, y(x1, zB), zB, x1, y(x1, zA), zA,
        );
      }
    }
    // Smooth normals, from the surface's own slope rather than per face, so the warp reads as one
    // curved surface rather than a fan of facets (Tyler, 2026-12-04). Set after `bakeColor`,
    // which recomputes face normals; the winding is untouched.
    const geo = bakeColor(tris(pos, UP), col);
    const p = geo.attributes.position;
    const n = geo.attributes.normal;
    for (let k = 0; k < p.count; k++) {
      const v = normalAt(p.getX(k), p.getZ(k));
      n.setXYZ(k, v.x, v.y, v.z);
    }
    n.needsUpdate = true;
    smooth.push(geo);
  };
  grid(kerbZ + towardWater * PAVE_INSET, innerZ, walkCol);
  grid(innerZ, waterZ, kerbCol);
  // ...and the deck's footway as far as the water, out to the road's kerb line, in the same
  // colour with the same normals, so the walk and the footway are one surface (the bridge leaves
  // this stretch out — `bridgeParts`). Row stations shared with the walk's, so the edge they meet
  // on has the same vertices on both sides.
  const footRows = [kerbZ, ...knotsBetween(kerbZ + towardWater * PAVE_INSET, innerZ),
    ...knotsBetween(innerZ, waterZ).slice(1)];
  {
    const pos = [];
    const y = (z) => KERB_H + profile(z);
    const [fx0, fx1] = [bridgeX, roadX];
    for (let r = 0; r < footRows.length - 1; r++) {
      const zA = footRows[r];
      const zB = footRows[r + 1];
      pos.push(
        fx0, y(zA), zA, fx0, y(zB), zB, fx1, y(zB), zB,
        fx0, y(zA), zA, fx1, y(zB), zB, fx1, y(zA), zA,
      );
    }
    const geo = bakeColor(tris(pos, UP), walkCol);
    const p = geo.attributes.position;
    const n = geo.attributes.normal;
    for (let k = 0; k < p.count; k++) {
      const v = normalAt(bridgeX, p.getZ(k));
      n.setXYZ(k, v.x, v.y, v.z);
    }
    n.needsUpdate = true;
    smooth.push(geo);
  }

  // The riser on the channel side, from the kerb box's top up to the warped edge.
  const riser = [];
  for (let c = 0; c < RAMP_COLS; c++) {
    const x0 = xa + ((xb - xa) * c) / RAMP_COLS;
    const x1 = xa + ((xb - xa) * (c + 1)) / RAMP_COLS;
    const y0 = KERB_H + 0.01 * (1 - fade(x0)) + rise(x0, waterZ);
    const y1 = KERB_H + 0.01 * (1 - fade(x1)) + rise(x1, waterZ);
    riser.push(
      x0, KERB_H, waterZ, x1, KERB_H, waterZ, x1, y1, waterZ,
      x0, KERB_H, waterZ, x1, y1, waterZ, x0, y0, waterZ,
    );
  }
  parts.push(bakeColor(tris(riser, new THREE.Vector3(0, 0, towardWater)), kerbCol));


  // The railing, climbing with it. Posts on the same world pitch as `straightRailing`, plus one
  // at the bridge end where the flat run used to put its end post; none at the flat end, where the
  // flat run already stands one.
  const flatX = bridgeX === xa ? xb : xa;
  const endX = bridgeX === xa ? xa + RAIL_W / 2 : xb - RAIL_W / 2;
  const lo = Math.min(flatX, endX);
  const hi = Math.max(flatX, endX);
  const posts = [];
  for (let x = Math.ceil(lo / RAIL_POST_PITCH) * RAIL_POST_PITCH; x < hi - RAIL_W; x += RAIL_POST_PITCH) {
    if (x > lo + RAIL_W) posts.push(x);
  }
  posts.push(endX);
  const railY = (x) => KERB_H + rise(x, waterZ);
  for (const x of posts) {
    const post = new THREE.BoxGeometry(RAIL_W, RAIL_H, RAIL_W);
    post.translate(x, railY(x) + RAIL_H / 2, waterZ);
    parts.push(bakeColor(post, wallCol));
  }
  const stops = [flatX, ...posts].sort((a, b) => a - b);
  for (const [h, thick] of [[RAIL_H - RAIL_W / 2, RAIL_W], [RAIL_H * 0.5, RAIL_W * 0.7]]) {
    for (let k = 0; k < stops.length - 1; k++) {
      const xA = stops[k];
      const xB = stops[k + 1];
      const yA = railY(xA) + h;
      const yB = railY(xB) + h;
      const rail = new THREE.BoxGeometry(Math.hypot(xB - xA, yB - yA), thick, thick);
      rail.rotateZ(Math.atan2(yB - yA, xB - xA));
      rail.translate((xA + xB) / 2, (yA + yB) / 2, waterZ);
      parts.push(bakeColor(rail, wallCol));
    }
  }
  return { parts, smooth };
}

/**
 * A bridge's footprint: the deck's span in z and its half-width in x.
 *
 * The deck runs **exactly bank to bank**. It does not overlap the asphalt at either end, and that
 * is not tidiness: the slab is a flat surface at y = 0 and so is the deck at its abutments, so an
 * overlap would be two coplanar opaque polygons — the shimmer that cost the burger joint's
 * forecourt a rebuild. Meeting edge to edge is also what a bridge actually does.
 */
export function bridgeSpan(i) {
  const banks = riverBanks();
  if (!banks) return null;
  return {
    line: i,
    kind: riverCrossing(i),
    // The two junctions the crossing runs between, so a caller can name its lanes without
    // re-deriving which row the river is in.
    row: riverRow(),
    z0: banks.z0,
    z1: banks.z1,
    cx: lineX(i),
    half: halfRoadZ(i),
    outer: halfRoadZ(i) + DECK_OVERHANG,
  };
}

// --- The deck profile ---------------------------------------------------------

/**
 * The arch, as a height above road level and its slope, at a fraction `u` along the span.
 *
 * `sin^2` rather than any other hump. **Zero slope at both ends is the whole of the choice**: a
 * curve that arrives at the abutment with slope left in it kinks visibly where the deck meets the
 * road, and no amount of tuning the rise hides a kink. The peak grade is `rise * PI / span`, which
 * over a 12-unit channel is 16 degrees — steep for a road and exactly right for a humpback.
 */
export function archAt(u, span, rise = ARCH_RISE) {
  const s = Math.sin(Math.PI * u);
  return { y: rise * s * s, slope: (rise * Math.PI / span) * Math.sin(2 * Math.PI * u) };
}

/**
 * Height and slope of the road surface at a world point: 0 everywhere except on an arched span.
 *
 * **World-space rather than keyed by lane id**, because that is the shape both callers already
 * have in hand — `sim/traffic.js` poses a car from `car.x`/`car.z` and `sim/police.js` puts its
 * cruiser on a rail that answers in world coordinates. A lane-keyed lookup would make both of them
 * convert, and the police car has no lane at all.
 *
 * At most four rectangles, scanned linearly. Called twice per car per frame (nose and tail — see
 * the pose step in traffic.js) which at 30 cars is 240 rectangle tests, and a rectangle test is
 * four comparisons.
 *
 * Returns `dydz` only: every bridge in this city carries a road running along Z, so the deck has no
 * cross-fall and `dydx` is zero by construction. Stated rather than computed so that a bridge on an
 * x-running road, if there is ever one, fails to compile rather than silently driving flat.
 */
export function deckHeightAt(x, z) {
  const banks = riverBanks();
  if (!banks || z < banks.z0 || z > banks.z1) return FLAT;

  const span = banks.z1 - banks.z0;
  for (const i of bridgeLines()) {
    if (crossingKinds.get(i) !== 'fixed') continue;    // the drawbridge is flat, by definition
    const half = halfRoadZ(i) + DECK_OVERHANG;
    const cx = lineX(i);
    if (x < cx - half || x > cx + half) continue;
    const { y, slope } = archAt((z - banks.z0) / span, span);
    return { y, dydz: slope, toCrest: (banks.z0 + banks.z1) / 2 - z };
  }
  return FLAT;
}

// `toCrest` is the signed distance in +z to the top of the hump — the crest is `u = 0.5`, so it is
// the midpoint of the banks. It is here rather than worked out in the caller because it is a fact
// about the profile, and `sim/traffic.js` has no business re-deriving the span to get at it.
//
// Infinity off a bridge, and off the *drawbridge* too, which is flat by definition: whatever the
// caller compares it against, the comparison is false, so a flat road cannot accidentally satisfy
// a "how far to the top" test.
const FLAT = Object.freeze({ y: 0, dydz: 0, toCrest: Infinity });

// --- Geometry -----------------------------------------------------------------

/**
 * The coast: where the asphalt slab stops being solid, and where the river's banks stop with it.
 *
 * A wall is a thing that holds land back, and past the slab's own edge there is no land to hold —
 * carried out to the water's full reach the two walls and their parapets were four beams hanging
 * in the sky off each end of the island, which is exactly what the first build looked like. What
 * runs out past the coast is the river alone, tucked under the skirt that closes each mouth.
 */
const BANK_REACH = () => SLAB_X / 2;
/**
 * Where the channel stops to the west: the coast, which the high rises past the west ring road have
 * moved out (`WEST_REACH`, city/westedge.js). The walls and the walk run on through them, so the
 * river reaches the edge of the world between two banks rather than in an open trench.
 */
// Under the fog of war (game/edgefog.js) they run on a fade band further, past where the fog has
// gone solid: stopping at the coast left the walls' ends in the fog's thinnest billows, and the
// channel read as a cutting that stops rather than a river running on into the clouds.
export const channelWest = () => -coastWest() + (EDGE_FOG ? EDGE_FADE : 0);
/**
 * How far the island reaches on the side of the map `x` is on. The two used to be the same
 * number (`BANK_REACH`); the harbor moved the east coast out, so anything measuring "how far
 * through the mouth is this" asks per side.
 */
export const coastFor = (x) => (x < 0 ? -coastWest() : coastEast());
/** Where the channel's own walls, walk and water stop to the east: the basin, or the coast. */
const channelEast = () => harborBasin()?.x0 ?? BANK_REACH();

/**
 * The channel: two walls, two parapets, and the water between them.
 *
 * The water is a **separate mesh** from the walls for the reason the asphalt's fade skirt is
 * separate from the ground: its alpha rides in a 4-component vertex colour, and the merged city
 * mesh's colour attribute has three.
 */
export function createRiver(rng, layout) {
  const banks = riverBanks();
  if (!banks) return null;

  const group = new THREE.Group();
  group.name = 'river';

  const solid = [];
  const wallCol = jitterColor(PALETTE.riverWall, rng, { l: 0.02 });
  const bank = channelWest();

  const kerbCol = jitterColor(PALETTE.kerb, rng, { l: 0.02 });
  const walkCol = jitterColor(PALETTE.sidewalk, rng, { l: 0.03 });
  walkColour = walkCol;
  const edges = waterEdges();

  // --- The two channel walls, from ground level down past the waterline.
  //
  // Both, although only one is ever seen from the play camera: the view looks down the -x-z
  // diagonal, so the south wall shows its +Z face and the north wall is looked *over*. The unseen
  // one still has to exist, because the sun moves all day and the shadow pass is rendered from
  // wherever it happens to be.
  //
  // **They stop at y = 0, under the embankment's kerb box, not at its top.** The box below is
  // `EMBANK_WALK` deep and centred halfway between the bank and the water, so its channel-side face
  // lands on `edges.z0`/`z1` — the wall's own plane, facing the same way. With the wall running up
  // to `KERB_H` the two shared that plane over the whole kerb band, the length of the river: the
  // abutment's exact tie (geometry/bridge.js) again, reported the same way, as z-fighting down both
  // banks on a phone and invisible in a headless still. Now the box owns the band and the wall
  // meets its bottom edge, which is a seam rather than an overlap.
  const east = channelEast();
  const wallH = -WATER_Y + WALL_FOOT;
  // Cut into bands so it can carry the tide mark (city/grime.js).
  if (!SANDBAR) for (const [z, facing] of [[edges.z0, 1], [edges.z1, -1]]) {
    solid.push(grimeWall(-bank, z, east, z, 0, facing, 0, -wallH, wallCol));
  }

  // --- The embankment: a raised walk down each bank, and a railing on the water's edge.
  //
  // Built exactly the way a block's platform is (`createGround`) — a kerb box with a pavement
  // surface inset on top of it — because that is what it is: a raised kerb with somewhere to stand.
  // Interrupted where a bridge crosses, since the road cuts straight through at grade.
  const gaps = bridgeLines().map((i) => {
    const span = bridgeSpan(i);
    return [span.cx - span.outer, span.cx + span.outer];
  });
  // Run ends that butt against an *arched* span, which get a ramp (`walkRamp`) rather than a flat
  // end. The drawbridge is flat, so its walk meets its footway level already.
  // Keyed to the footway's width, signed toward the road from that end.
  const archEnds = new Map(bridgeLines().filter((i) => riverCrossing(i) === 'fixed').flatMap((i) => {
    const span = bridgeSpan(i);
    return [[span.cx - span.outer, DECK_OVERHANG], [span.cx + span.outer, -DECK_OVERHANG]];
  }));
  const span = banks.z1 - banks.z0;
  const rampTops = [];
  const addRamp = ({ parts, smooth }) => {
    solid.push(...parts);
    rampTops.push(...smooth);
  };
  for (const [kerbZ, waterZ] of [[banks.z0, edges.z0], [banks.z1, edges.z1]]) {
    const mid = (kerbZ + waterZ) / 2;
    for (const [r0, r1] of runsBetween(-bank, east, gaps)) {
      // Split a ramp off whichever end meets an arch, so the flat walk never lies under it.
      const rampAt0 = archEnds.has(r0) && r1 - r0 > WALK_RAMP * 2;
      const rampAt1 = archEnds.has(r1) && r1 - r0 > WALK_RAMP * 2;
      const x0 = rampAt0 ? r0 + WALK_RAMP : r0;
      const x1 = rampAt1 ? r1 - WALK_RAMP : r1;
      const w = x1 - x0;
      if (w < 0.05) continue;
      if (!SANDBAR) {
        const platform = new THREE.BoxGeometry(r1 - r0, KERB_H, EMBANK_WALK);
        platform.translate((r0 + r1) / 2, KERB_H / 2, mid);
        solid.push(bakeColor(platform, kerbCol));

        const walk = new THREE.PlaneGeometry(w, EMBANK_WALK - PAVE_INSET * 2);
        walk.rotateX(-Math.PI / 2);
        walk.translate((x0 + x1) / 2, KERB_H + 0.01, mid);
        solid.push(paveRun(bakeColor(walk, walkCol), 'x', x0, x1));

        solid.push(...straightRailing(x0, x1, waterZ, KERB_H, wallCol));
      }

      if (rampAt0) addRamp(walkRamp(r0, x0, r0, r0 + archEnds.get(r0), kerbZ, waterZ, banks.z0, span, { kerbCol, walkCol, wallCol }));
      if (rampAt1) addRamp(walkRamp(x1, r1, r1, r1 + archEnds.get(r1), kerbZ, waterZ, banks.z0, span, { kerbCol, walkCol, wallCol }));
    }
  }

  // With the sandbar the banks are strips of land with a curving edge (city/sandbar.js): its walls,
  // platforms and railings stand in for the straight ones above, and the ramps stay as they are.
  const land = SANDBAR ? createBankLand({ x0: -bank, x1: east, kerbCol, walkCol, wallCol }) : null;
  if (land) solid.push(...land.solid);

  // The walks wear the pavement's slabs (city/procmat.js), so the stamp has to reach every part.
  const merged = mergeGeometries(fillMat(solid), false);
  solid.forEach((part) => part.dispose());
  // Smooth, for the banks' curves (city/sandbar.js), which bring normals of their own. Everything else
  // here is off `bakeColor` with a normal a face, so it draws as flat as it did.
  const shell = new THREE.Mesh(merged, patchProc(propMaterial({ smooth: true })));
  shell.castShadow = true;
  shell.receiveShadow = true;
  shell.name = 'river-shell';

  // The walk ramps' tops, on a smooth material of their own: under the shell's flat shading their
  // hand-set normals would be thrown away for screen-space ones.
  let ramps = null;
  if (rampTops.length) {
    // Paved like the walk and the bridge footway they join (city/procmat.js), so the corner has no
    // seam in the slabs either.
    ramps = new THREE.Mesh(
      mergeGeometries(fillMat(rampTops.map((g) => {
        g.computeBoundingBox();
        return paveRun(g, 'x', g.boundingBox.min.x, g.boundingBox.max.x);
      })), false),
      patchProc(propMaterial({ smooth: true })),
    );
    rampTops.forEach((part) => part.dispose());
    ramps.castShadow = true;
    ramps.receiveShadow = true;
    ramps.name = 'river-walk-ramps';
  }

  // One pair of water colours for the river and the sea, so the two are one body of water at the
  // mouth (`seaTint`).
  const tint = {
    deep: new THREE.Color(jitterColor(PALETTE.riverDeep, rng, { l: 0.02 })),
    open: new THREE.Color(jitterColor(PALETTE.riverWater, rng, { l: 0.02 })),
  };
  const water = waterMesh(tint, edges);
  // The surface: ripples, a bed seen through it, and the far wall and the decks mirrored in it.
  // Handed the wall's colour *as built* so its reflection is the same concrete.
  patchRiverWater(water.material, {
    edges,
    banks,
    shore: SANDBAR ? planShore() : null,
    wall: wallCol,
    // Where the channel opens into the harbor, and the basin's walls the sea mirrors.
    sea: harborPiers()
      ? {
        x0: channelEast(),
        z0: harborPiers().basin.z0,
        z1: harborPiers().basin.z1,
        xEnd: harborPiers().end,
        shore: southShore() ? southKerbZ() : null,
      }
      : null,
    bridges: bridgeLines().map((i) => {
      const span = bridgeSpan(i);
      return {
        x0: span.cx - span.outer,
        x1: span.cx + span.outer,
        rise: span.kind === 'fixed' ? ARCH_RISE : 0,
        draw: span.kind === 'draw',
      };
    }),
  });
  group.add(shell);
  if (ramps) group.add(ramps);
  group.add(water);
  if (harborPiers()) {
    const sea = seaMesh(tint);
    patchHarborWater(sea.material);
    group.add(sea);
  }
  const mouths = riverMouthFade();
  if (mouths) group.add(mouths);

  const sandbar = SANDBAR ? createSandbar() : null;
  if (sandbar) group.add(sandbar.mesh);

  return { group, shell, ramps, water, banks, sandbar };
}

/**
 * The embankment's own rim, carried off the coast at each mouth.
 *
 * Without it the coastline has a twelve-unit notch in it at each end of the channel: the slab is
 * cut bank to bank, and the cut is not a coast, so `asphaltFade` skips it — which leaves sky
 * showing at the mouth at a distance where the rim either side of it is still dark. Filled with a
 * fading river instead it is no better, and measurably so: sampled every two units out, water
 * dissolving on the same band and the same curve still runs about 24 luma ahead of the asphalt
 * beside it, and 24 luma of a 125-luma ramp is a pale blade lying in the coastline.
 *
 * So the rim simply carries on over the water, on the skirt's own colour and the skirt's own curve,
 * and the river ends underneath it. Nothing out there is water or road any more — it is the edge of
 * the world, and the whole point of the skirt is that the edge of the world has no edge.
 *
 * Built as its own strip rather than as part of `asphaltFade` because that function walks one
 * closed outline and this crosses between two of them.
 */
function riverMouthFade() {
  if (!riverBanks()) return null;

  const c = new THREE.Color(color('asphalt'));
  const alphaAt = (t) => 1 - t * t * (3 - 2 * t);
  const pos = [];
  const col = [];
  const vertex = (x, z, t) => {
    pos.push(x, 0, z);
    col.push(c.r, c.g, c.b, alphaAt(t));
  };

  // **Only the two embankment strips.** The water used to end a couple of units past the coast and
  // leave this skirt fading over a *void* — nothing under it but sky, so the fade did not dissolve
  // into haze, it opened a hole: measured at the mouth, luma 211 against 82 for the ground beside
  // it. The river's own strip now runs the full fade band at ground height and ground colour (see
  // `waterMesh`), so what is left to carry here is the walk and railing either side of it. Laying
  // this over the water as well would fade twice in the same pixels and put a *dark* blade where
  // the light one used to be.
  const edges = waterEdges();
  const kerbs = riverRoadKerbs();
  for (const [za, zb] of [[kerbs.z0, edges.z0], [edges.z1, kerbs.z1]]) {
    for (const side of harborBasin() ? [-1] : [-1, 1]) {
      const from = side < 0 ? -channelWest() : SLAB_X / 2;
      for (let ring = 0; ring < FADE_RINGS; ring++) {
        const t0 = ring / FADE_RINGS;
        const t1 = (ring + 1) / FADE_RINGS;
        const x0 = from + side * EDGE_FADE * t0;
        const x1 = from + side * EDGE_FADE * t1;
        // Wound to face up on both sides, which the `side` flip is what makes non-obvious: taken in
        // one fixed order the -x mouth comes out inside out.
        if (side > 0) {
          vertex(x0, za, t0); vertex(x0, zb, t0); vertex(x1, zb, t1);
          vertex(x0, za, t0); vertex(x1, zb, t1); vertex(x1, za, t1);
        } else {
          vertex(x0, za, t0); vertex(x1, zb, t1); vertex(x0, zb, t0);
          vertex(x0, za, t0); vertex(x1, za, t1); vertex(x1, zb, t1);
        }
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(col), 4));
  geo.computeVertexNormals();

  const material = propMaterial();
  material.transparent = true;
  material.depthWrite = false;

  const mesh = new THREE.Mesh(geo, material);
  mesh.receiveShadow = true;
  // With the skirt, and ahead of everything painted on the road. The water it covers is at -2.
  mesh.renderOrder = -1;
  mesh.name = 'river-mouth-fade';
  return mesh;
}

// --- How the water dissolves at the two ends of the channel ------------------
//
// The first cut ran the same 16-unit band the asphalt's own skirt uses (`EDGE_FADE` in ground.js)
// on the same smoothstep, on the reasoning that the two edges are a few units apart on screen and
// ought to match. **Measured against each other they do not**, and the mismatch is the whole
// problem: sampled every two units out from the coast, the two fades ramp from luma 85 to the
// sky's 210 over the same distance, but the water is 20-25 luma ahead of the asphalt the whole
// way. Against a dark island that reads as a pale wedge shooting out of each river mouth — a light
// leak rather than a river running off into the haze, and the straight bank line between the two
// fades gives it a hard edge to boot.
//
// There is no tuck any more. The strip used to stop two units past the coast and hide its hard end
// under the alpha-1 start of the mouth skirt, which worked only in the sense that the *end* was
// hidden — past it the skirt went on fading over open sky. The water runs the whole fade band now
// and dissolves on the skirt's own curve, so there is nothing left to tuck.

// --- The shoal ---------------------------------------------------------------
//
// **A flat lid cannot dissolve a trench.** The island's rim fades horizontally at y = 0; the river
// is a 2-unit cutting with vertical walls. `riverMouthFade` lays its skirt across the mouth at
// ground level, and everything below that — the far wall's inner face, the dark water — simply
// carries on underneath it and out the other side. So the channel did not fade at the coast, it
// *stopped*: walls ending on one line, water running two units past it, and a hard dark blade of
// river lying in a coastline that had already gone to haze.
//
// The fix is to have nothing left to hide. Over the last stretch before each coast the water rises
// to meet the ground, so the cutting closes itself: the wall face that reads as depth is exactly
// the strip between the kerb and the waterline, and lifting the waterline shrinks it to a kerb's
// worth of lip. By the time the rim fade starts eating the ground there is no trench in the notch
// it has to cross, and the skirt is covering an 8cm step instead of a 2.3-unit one.
//
// **And it is what finally lets the colour agree.** Three earlier attempts faded the water itself
// and all three left a pale blade, because water dissolving beside asphalt measured 24 luma ahead
// of it the whole way down. Shoaling gives that a physical reason to stop being true: shallow water
// shows its bed, so the strip can ease into the ground's own colour as it shallows and arrive at
// the coast matching the skirt over it, without the change being a cheat.
//
// 12 units, which starts the ramp at x = 50 — the outer edge of the built city, so the whole of the
// shoal is out over the bare rim where the river is scenery rather than somewhere boats work.
const MOUTH_SHOAL = 12;
// Where the water finishes: exactly ground level, and it has to be *exactly*.
//
// The coplanar-surfaces rule does not apply here, and getting that wrong cost a build. Two flat
// surfaces at one height shimmer when they **overlap**; the water and the mouth skirt do not — the
// skirt covers the embankment strip either side (`banks` to `edges`) and the water covers what is
// between them, edge to edge, sharing their vertices. Set 0.08 under, to be safe, and the step
// itself becomes the artefact: an 8cm riser seen from a camera that looks along it, drawing a
// hairline of open sky down the whole length of the mouth.
const SHOAL_Y = 0;

/**
 * The height of the water at a world x — `WATER_Y` down the length of the channel, easing up to
 * `SHOAL_Y` through each mouth.
 *
 * Exported for the boats, which would otherwise go on floating at `WATER_Y` and sail into the
 * shallows half sunk. Smoothstepped rather than linear so the deep water leaves flat and the ramp
 * has no crease at its top where it meets the level stretch.
 */
export function waterHeightAt(x) {
  const t = shoalMix(x);
  return WATER_Y + (SHOAL_Y - WATER_Y) * t;
}

/** How far through the *fade* a world x is: 0 at the coast, 1 where the island has gone entirely. */
function fadeMix(x) {
  const t = Math.max(0, Math.min(1, (Math.abs(x) - coastFor(x)) / EDGE_FADE));
  return t * t * (3 - 2 * t);
}

/** How far through the shoal a world x is: 0 in the deep channel, 1 at the coast and beyond. */
function shoalMix(x) {
  // **Not under the fog of war.** The shoal exists to close the cutting before the rim fade has to
  // cross it, and with the edge fog (game/edgefog.js) there is no rim fade to cross: the bank
  // swallows the mouth whole. Left in, it drew exactly what it was built to hide, once the fog
  // thinned enough to show it — the river turning to asphalt and ramping up out of its own channel
  // into the clouds (Tyler, 2026-10-20: "Don't have the water slope up - just continue flat off
  // into the clouds"). So the water stays at `WATER_Y` and in its own colour all the way out.
  if (EDGE_FOG) return 0;
  // The sea past the harbor is open water out to the rim (`seaMesh`), so nothing on the east side
  // shelves: a boat there sits at sea level until it fades.
  if (x > 0 && harborBasin()) return 0;
  const t = Math.max(0, Math.min(1,
    (Math.abs(x) - (coastFor(x) - MOUTH_SHOAL)) / MOUTH_SHOAL));
  // Smoothstepped rather than linear so the deep water leaves flat and the ramp has no crease at
  // its top where it meets the level stretch.
  return t * t * (3 - 2 * t);
}

// **The water does not dissolve itself.** Three versions of it tried to, and all three left a pale
// blade lying in the coastline — because at the mouth the island is *gone* while the rim either
// side of it is still dark, so anything drawn in that notch is the brightest thing in the frame.
// Measured every two units out from the coast: the asphalt skirt runs 85 -> 210 luma over its
// sixteen units, and water on the same band and the same smoothstep still ran 24 luma ahead of it
// the whole way, whether it faded from `riverWater`, from `riverDeep`, or eased into the asphalt's
// own colour on the way. Shortening the band only swapped the blade for a hard-edged notch of sky.
//
// What closes it is not doing it here at all: `riverMouthFade` in ground.js carries the island's
// **own** rim straight across the channel, on the skirt's colour and the skirt's curve, and the
// river simply ends underneath it. See the note there.

/**
 * The water: one flat strip at `WATER_Y`, running the length of the channel and out past the
 * island at both ends.
 *
 * Alpha rides in a **4-component vertex colour**, the trick the asphalt skirt and the skid marks
 * both use, so the fade needs no shader — and the material is `propMaterial`'s own recipe, so a
 * surface at the same height with the same normal is lit identically to the solid part of the
 * river beside it.
 *
 * Across the channel it carries a **depth gradient**: `riverDeep` at both walls, `riverWater` down
 * the middle. That is the pond's centre-vertex trick at map scale (`pondParts` in pond.js) and it
 * costs one extra row of vertices — without it the river is a flat blue stripe, and with it the
 * walls read as holding something in.
 */
function waterMesh({ deep, open }, edges) {
  // What the water shallows into: the same asphalt `riverMouthFade` builds its skirt from, so the
  // two are the same colour where one lies on top of the other.
  const bed = new THREE.Color(PALETTE.asphalt);

  // Six columns and three rows. The strip is still opaque from coast to coast and still ends under
  // the skirt that closes each mouth (`riverMouthFade` in ground.js) rather than dissolving itself
  // — but it is no longer flat: the four outer columns carry the shoal up to meet the ground, so
  // the cutting has closed before the rim fade has to cross it. See `waterHeightAt`.
  //
  // The two interior columns sit at the top of each ramp and are what keep the long middle of the
  // river a single flat quad; without them the smoothstep would have nowhere to land and the whole
  // 124 units would be one interpolation.
  const bank = BANK_REACH();
  const west = channelWest();
  // Out to the **full** fade band, not a couple of units past the coast. The old strip stopped at
  // a couple of units past the coast and left the skirt fading across a void: nothing under it
  // but sky, so at the tip the fade opened a hole rather than dissolving into haze — luma 211
  // against the 82 of the ground beside it. Now the water is the thing that fades, on the skirt's
  // own band and the skirt's own curve, and by then it is the skirt's own colour too.
  // With a harbor the channel's east end is the basin's back wall, deep and opaque: the basin's
  // own sheet (`seaMesh`) takes over there and does the shoaling out to the east coast.
  // Per side: the west coast has moved out past the east one's old line (`channelWest`).
  const xs = [-(west - MOUTH_SHOAL)];
  for (const side of harborBasin() ? [-1] : [-1, 1]) {
    const reach = side < 0 ? west : bank;
    xs.push(side * reach);
    for (let ring = 1; ring <= FADE_RINGS; ring++) {
      xs.push(side * (reach + (EDGE_FADE * ring) / FADE_RINGS));
    }
  }
  xs.push(harborBasin() ? channelEast() : bank - MOUTH_SHOAL);
  // Into the sea: over the last `SEA_RUN_IN` before the mouth the strip's colour turns into the
  // sea's own, the same stretch over which the shader drops the bed to the sea's depth, so at the
  // join both sheets are one colour. Four columns, so the linear blend follows the smoothstep.
  const seaFrom = harborBasin() ? channelEast() : null;
  const seaward = (x) => (seaFrom === null ? 0 : smooth01((x - (seaFrom - SEA_RUN_IN)) / SEA_RUN_IN));
  if (seaFrom !== null) for (let k = 1; k < 5; k++) xs.push(seaFrom - (SEA_RUN_IN * k) / 4);
  if (SANDBAR) xs.push(...shoreColumns());
  const columns = [...new Set(xs)].sort((a, b) => a - b).map((x) => ({
    x,
    y: waterHeightAt(x),
    shoal: shoalMix(x),
    // Opaque to the coast, then the asphalt skirt's smoothstep, so the two sides of the mouth
    // dissolve on one curve. This is only safe *because* of the shoal above it: three earlier
    // attempts to fade the water ran 24 luma ahead of the asphalt the whole way and read as a pale
    // blade, and what fixed that is the strip already being the asphalt's colour out here.
    // Under the fog it stays opaque: the fog is what dissolves it, so the strip has no fade of its
    // own to run, and see-through water under a thin billow would show the fog floor through it.
    a: EDGE_FOG ? 1 : 1 - fadeMix(x),
  }));
  // Classic shades the strip dark at the walls and open down the middle. The smooth look turns that
  // round, because its bed shelves (`BED_EDGE`/`BED_MID` in riverwater.js): the centre is the deep
  // water and the margins are where the bed shows through. Five rows on a sine rather than three on
  // a triangle, so the darkest line down the middle has no crease in it.
  const rows = getWaterStyle() === 'classic'
    ? [0, 0.5, 1].map((u) => ({ u, deep: u === 0.5 ? 0 : 1 }))
    : [0, 0.25, 0.5, 0.75, 1].map((u) => ({ u, deep: Math.sin(Math.PI * u) }));
  // The rows bend with the shore, so the sheet stops at the wall wherever the wall is.
  const zAt = (x, u) => { const e = SANDBAR ? shoreAt(x) : edges; return e.z0 + u * (e.z1 - e.z0); };

  const pos = [];
  const col = [];
  const vertex = (ci, ri) => {
    // Shallow water shows its bed, so the depth gradient washes out into the ground's own colour
    // through the shoal. That is what lets the mouth match the skirt lying over it — the thing
    // three attempts at fading the water could never do while the water stayed river-coloured.
    const c = open.clone().lerp(deep, rows[ri].deep).lerp(bed, columns[ci].shoal);
    const toSea = seaward(columns[ci].x);
    if (toSea > 0) c.lerp(seaTint({ deep, open }, columns[ci].x, zAt(columns[ci].x, rows[ri].u)), toSea);
    pos.push(columns[ci].x, columns[ci].y, zAt(columns[ci].x, rows[ri].u));
    col.push(c.r, c.g, c.b, columns[ci].a);
  };
  // Wound to face **up**. Taken in increasing (x, z) order a quad faces down, and
  // `computeVertexNormals` would launder that into a surface lit from underneath rather than into
  // an error — so the winding is the thing `tools/probe.mjs` checks, not the look.
  for (let ci = 0; ci < columns.length - 1; ci++) {
    for (let ri = 0; ri < rows.length - 1; ri++) {
      vertex(ci, ri); vertex(ci, ri + 1); vertex(ci + 1, ri + 1);
      vertex(ci, ri); vertex(ci + 1, ri + 1); vertex(ci + 1, ri);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(col), 4));
  geo.computeVertexNormals();

  // **Out of the AO lookup.** `markOccluder` will not put a transparent mesh in the depth prepass,
  // so a transparent mesh that *receives* AO reads the occlusion of whatever is behind it — see the
  // note on `propMaterial`. On this surface that is not a subtlety: the water inside the channel
  // sampled the walls' crease and went nearly black, while the stretch past the island had an empty
  // buffer behind it and came out at full brightness, which put a pale wedge in the sky off each
  // river mouth with the seam landing exactly on the coast.
  const material = propMaterial({ ao: false });
  material.transparent = true;
  // A surface you can see through has no business hiding what is drawn behind it — the same rule
  // the asphalt skirt and every other bit of translucent paint in this game follows. It also keeps
  // the water out of the way of the boats floating on it: those are opaque, so they are drawn and
  // depth-written first, and the water then fails its own depth test exactly where a hull is.
  material.depthWrite = false;

  const mesh = new THREE.Mesh(geo, material);
  mesh.receiveShadow = true;
  // Ahead of the asphalt's own skirt, which sits at -1. Everything else translucent in this game is
  // *on* the road; the water is two units under it and must never sort in front of a mark up there.
  mesh.renderOrder = -2;
  mesh.name = 'river-water';
  return mesh;
}

const smooth01 = (t) => { const c = Math.max(0, Math.min(1, t)); return c * c * (3 - 2 * c); };

/** The sea's colour at (x, z): open water near the rim, deepening over 30 units in from it. */
function seaTint({ deep, open }, x, z) {
  return open.clone().lerp(deep, smooth01(seaInset(x, z) / 30));
}

/**
 * The sea east of the city, which the harbor's piers and seawall stand in (city/harborplan.js).
 *
 * One sheet from the seawall's corner out past the old rim, under the island's east half: the land
 * is opaque and above it, so the sheet only shows where there is no land. Opaque in open water and
 * dissolving on the skirt's band past where the rim would be; along the north and south coasts the
 * island's own rim carries on over it round each seawall corner (`seaCornerFade`, ground.js).
 *
 * The channel itself keeps its own strip up to the basin's back wall; this skips that rectangle,
 * since two translucent sheets over one patch would draw it twice as dark.
 */
function seaMesh(tint) {
  const { basin } = harborPiers();
  const banks = riverBanks();
  const hd = coastZ();
  const east = coastEast();
  const smooth = (t) => { const c = Math.max(0, Math.min(1, t)); return c * c * (3 - 2 * c); };

  // Lines every 3 units, plus the exact lines the rim's own rings and the channel's edges sit on,
  // so the fade matches the skirt ring for ring and no quad straddles the channel.
  const lines = (from, to, exact) => {
    const out = [...exact];
    for (let v = from; v < to; v += 3) out.push(v);
    out.push(to);
    return [...new Set(out.filter((v) => v >= from - 1e-9 && v <= to + 1e-9).map((v) => +v.toFixed(6)))]
      .sort((a, b) => a - b);
  };
  const rings = [];
  for (let k = 0; k <= FADE_RINGS; k++) rings.push((EDGE_FADE * k) / FADE_RINGS);
  // The sea starts where each coast turns into the seawall, less `UNDERLAP` out past the coast: it
  // sits two units down, so under this camera its edge draws 2.17 units further +x than it is, and
  // without the overlap that much open sky shows through the rim fading out over it. It comes in on
  // a ramp over the first `UNDERLAP - 2` of that, because a sheet that starts on a line draws the
  // line through the rim — and full by 2 short of the corner, which is 0.17 past it on screen.
  const UNDERLAP = 6;
  //
  // With the south shore the sea also runs the length of the south end in front of it, west to the
  // island's edge and fading there on the skirt's band; it reaches `UNDERLAP` back under the land,
  // which hides it, and needs no ramp, since nowhere along that coast is there a rim to butt against.
  const south = southShore();
  // With the park shore the north side is the same: the sea runs on north beside the park.
  const park = parkShore();
  const rimN = park ? -coastNorth() : hd;
  const underlap = (x, z) => ((south && z > 0) || (park && z < 0)
    ? 1 : smooth((x - (coastArcStart(z > 0 ? 1 : -1) - UNDERLAP)) / (UNDERLAP - 2)));
  const west = coastWest();
  const rimS = south ? seaRimSouth() : hd;
  const xs = lines(south ? west - EDGE_FADE : seaStartX() - UNDERLAP, east + EDGE_FADE, [basin.x0,
    ...[1, -1].flatMap((s) => [coastArcStart(s), coastArcStart(s) - UNDERLAP]),
    ...rings.map((r) => east + r), ...(south ? rings.map((r) => west - r) : [])]);
  const zs = lines(-rimN - EDGE_FADE, rimS + EDGE_FADE,
    [banks.z0, banks.z1, ...rings.flatMap((r) => [rimS + r, -rimN - r])]);

  // **No shoal out here.** The first cut ran the channel's mouth treatment round the whole rim —
  // shelving up to the ground and easing into the asphalt's colour — and it drew a dark mud bank
  // framing the sea, which is what a coast looks like and not what open water does. The river
  // needs that treatment because its mouth is a 12-unit notch between two dark rims; the sea is the
  // rim, so it stays at sea level and its own colour and simply dissolves into the sky.
  const at = (x, z) => {
    const inset = seaInset(x, z);
    const c = seaTint(tint, x, z);
    return { y: WATER_Y, c, a: (1 - smooth(-inset / EDGE_FADE)) * underlap(x, z) };
  };
  const pos = [];
  const col = [];
  const vertex = (x, z) => {
    const v = at(x, z);
    pos.push(x, v.y, z);
    col.push(v.c.r, v.c.g, v.c.b, v.a);
  };
  for (let i = 0; i < xs.length - 1; i++) {
    for (let j = 0; j < zs.length - 1; j++) {
      const cx = (xs[i] + xs[i + 1]) / 2;
      const cz = (zs[j] + zs[j + 1]) / 2;
      if (cx < basin.x0 && cz > banks.z0 && cz < banks.z1) continue;   // the channel's own strip
      const arc = coastArcStart(cz > 0 ? 1 : -1);
      if (south && cz > 0) {
        if (cx < arc && cz < shoreZ(cx) - UNDERLAP) continue;   // under the south shore's land
      } else if (park && cz < 0) {
        // From a little under the seawall east, the whole way north beside the park.
        if (cx < seawallX(basin.kerbX, cz) - UNDERLAP) continue;
      } else if (cx < arc - UNDERLAP || (cx < arc && Math.abs(cz) < hd)) continue;   // the island's own coast
      // Wound to face up, as `waterMesh` is: (x, z) -> (x, z+) -> (x+, z+).
      vertex(xs[i], zs[j]); vertex(xs[i], zs[j + 1]); vertex(xs[i + 1], zs[j + 1]);
      vertex(xs[i], zs[j]); vertex(xs[i + 1], zs[j + 1]); vertex(xs[i + 1], zs[j]);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(col), 4));
  geo.computeVertexNormals();

  const material = propMaterial({ ao: false });
  material.transparent = true;
  material.depthWrite = false;
  const mesh = new THREE.Mesh(geo, material);
  mesh.receiveShadow = true;
  mesh.renderOrder = -2;
  mesh.name = 'harbor-water';
  return mesh;
}

/** The stretches of [from, to] left over once every gap has been cut out of it. */
function runsBetween(from, to, gaps) {
  const sorted = [...gaps].sort((a, b) => a[0] - b[0]);
  const runs = [];
  let at = from;
  for (const [g0, g1] of sorted) {
    if (g0 > at) runs.push([at, g0]);
    at = Math.max(at, g1);
  }
  if (at < to) runs.push([at, to]);
  return runs;
}
