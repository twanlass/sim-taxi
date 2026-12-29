import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { FINISH, bakeColor, setFinish } from '../util/geo.js';
import { PALETTE, color, jitterColor, roadsClassic } from '../palette.js';
import {
  archAt, ARCH_RISE, DECK_THICK, DECK_OVERHANG, WATER_Y, RAIL_H, RAIL_W, RAIL_POST_PITCH,
  embankWalkColour,
} from '../city/river.js';
import { KERB_H, MARK_Y } from '../city/ground.js';
import { MARKINGS_CLASSIC } from '../city/markings.js';
import { MAT, fillMat, groundMat, stampMat } from '../city/procmat.js';
import { paveRun } from '../city/walkslabs.js';

// A bridge across the river: deck, edge beams, parapets, abutments and the paint down the middle.
//
// **The fixed spans arch and the drawbridge does not.** A bascule leaf has to be flat to lie down
// and to hinge, so the one that lifts is the one span at plain road level — and the hump on the
// other three is what lets a boat clear them without anything having to move. See the clearance
// chain in `city/river.js`.
//
// Everything here is built along a span's own axis: **+Z across the river, +X across the road**,
// origin on the centreline at the south bank. `createBridge` places the group.

/**
 * Segments along the span. Ten is a hump you cannot see the facets of at play zoom.
 *
 * Exported because the route band subdivides itself on the same count: a ribbon laid over the deck
 * with facet boundaries that do not line up with the deck's own beats against it as the camera
 * moves.
 */
export const DECK_SEGMENTS = 10;

/**
 * `?bridgenormals=classic`: the arched decks lit facet by facet again.
 *
 * Ten segments is a hump you cannot see the *silhouette* facets of, but you can see the shading
 * ones: under `flatShading` every quad takes its own face normal, so the sun steps from one band to
 * the next across the crest, ten stripes down the carriageway (Tyler, 2026-10-25). By default the
 * surfaces that follow the profile — carriageway, footways, paint and soffit — carry the arch's
 * analytic normal instead (`bendNormals`), and the fixed spans are drawn under a smooth
 * `propMaterial`. Everything else on the bridge keeps the face normal `bakeColor` gives it, so the
 * kerbs, beams, caps and rails stay hard-edged under the smooth material exactly as they were.
 */
export const BRIDGE_NORMALS_CLASSIC = typeof location !== 'undefined'
  && new URLSearchParams(location.search).get('bridgenormals') === 'classic';


/** How far the abutment carries down past the waterline. Nothing is seen below it. */
const ABUT_FOOT = 1.0;
const ABUT_DEPTH = 0.9;          // how far the abutment reaches back under the bank

// How far the abutment stands **proud of** the channel wall — see `abutmentParts`.
//
// **Sized against a depth buffer, not against the eye.** The camera's frustum is 1 to 1400
// (`createCityCamera`), so a 16-bit depth buffer — which is what a phone may hand back — quantises
// it at 0.021 units a step. 0.1 is five of those and 1200 steps of a 24-bit one, so the abutment
// wins this plane on every GPU rather than on most of them. In the other direction it is 0.77px at
// play zoom: an abutment standing a fraction proud of the wall either side of it is what an
// abutment does, and at this size it is read as a hard edge rather than as a ledge.
//
// **Proud rather than recessed, and that is a choice about what you see, not a sign.** Both break
// the tie. Recessing it hands the plane to the wall, and the wall runs *past* the bridge — so the
// arch would frame an unbroken bank with no visible abutment in it at all, which is the one thing
// the geometry under there is for. Standing it proud keeps what the desktop happened to draw while
// the tie stood, and closes the plane completely instead of leaving a slot behind it.
export const ABUT_WALL_CLEAR = 0.1;
// Depth stations along the abutment, so its top can follow the arch's soffit — see `abutmentParts`.
const ABUT_TOP_SEGMENTS = 8;

// The dashes down the middle, matched to `markRoad`'s own so a bridge reads as the road carrying
// on. They ride the deck rather than the ground, which is the whole reason they are here: a flat
// quad at y = 0.02 would sink into an arch.
const DASH = 1.6;
const DASH_GAP = 1.4;
const DASH_W = 0.18;
const PAINT_LIFT = 0.02;

/**
 * Height and slope of a deck at a fraction along its span.
 *
 * One function for both kinds, with the arch's rise set to zero on a flat one, so a caller cannot
 * accidentally build a lifting leaf with a curve in it.
 */
const profileAt = (u, span, rise) => archAt(u, span, rise);

/**
 * A strip lofted along the span: a quad per segment, at `x0..x1` across and `lift` above the
 * deck surface.
 *
 * Hand-wound, so the winding is asserted rather than eyeballed — this is exactly the shape the
 * roadworks ramp shipped inside out, and `computeVertexNormals` would launder a reversed triangle
 * into whatever its neighbours claimed. Taken in increasing (x, z) a quad faces **down**, so the
 * order below is the one that faces up.
 */
function loftedStrip(x0, x1, span, rise, lift, from = 0, to = 1) {
  const pos = [];
  // **Sorted, not taken as given.** Half the callers below build a pair of strips off a `sign`, so
  // one of the two arrives with its ends the other way round — and a quad wound from x1 to x0
  // faces *down*. That is the roadworks ramp's bug exactly: the surface still lights, because
  // `flatShading` takes its normal from a screen-space derivative, so it reads as z-fighting rather
  // than as a reversed face. `tools/probe.mjs` computes the normal from this winding.
  const [xa, xb] = x0 <= x1 ? [x0, x1] : [x1, x0];
  const at = (u) => profileAt(u, span, rise).y + lift;
  for (let s = 0; s < DECK_SEGMENTS; s++) {
    const ua = from + ((to - from) * s) / DECK_SEGMENTS;
    const ub = from + ((to - from) * (s + 1)) / DECK_SEGMENTS;
    const za = ua * span;
    const zb = ub * span;
    const ya = at(ua);
    const yb = at(ub);
    pos.push(
      xa, ya, za, xa, yb, zb, xb, yb, zb,
      xa, ya, za, xb, yb, zb, xb, ya, za,
    );
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  geo.computeVertexNormals();
  return geo;
}

/**
 * Replace a profile-following surface's normals with the arch's own: `(0, 1, -dy/dz)` for one
 * facing up, its negation for the soffit. Along the span only — the deck has no cross-fall, so the
 * normal is constant across x and the edges where it meets a kerb or a beam stay as hard as before.
 *
 * Has to run *after* `bakeColor`, which recomputes face normals; the winding is untouched, so the
 * probe's from-the-winding checks read exactly what they read before.
 */
function bendNormals(geo, span, rise, facing) {
  const p = geo.attributes.position;
  const n = geo.attributes.normal;
  for (let k = 0; k < p.count; k++) {
    const slope = archAt(p.getZ(k) / span, span, rise).slope;
    const len = Math.hypot(1, slope);
    n.setXYZ(k, 0, facing / len, (-facing * slope) / len);
  }
  n.needsUpdate = true;
  return geo;
}

/** The same strip's underside: the soffit, wound the other way so it faces down. */
function soffitStrip(x0, x1, span, rise, drop, from = 0, to = 1) {
  const pos = [];
  const [xa, xb] = x0 <= x1 ? [x0, x1] : [x1, x0];
  const at = (u) => profileAt(u, span, rise).y - drop;
  for (let s = 0; s < DECK_SEGMENTS; s++) {
    const ua = from + ((to - from) * s) / DECK_SEGMENTS;
    const ub = from + ((to - from) * (s + 1)) / DECK_SEGMENTS;
    const za = ua * span;
    const zb = ub * span;
    const ya = at(ua);
    const yb = at(ub);
    pos.push(
      xa, ya, za, xb, yb, zb, xa, yb, zb,
      xa, ya, za, xb, ya, za, xb, yb, zb,
    );
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  geo.computeVertexNormals();
  return geo;
}

/** The deck's outer flank: a vertical band following the profile, facing `sign` in x. */
function flankStrip(x, span, rise, top, bottom, sign, from = 0, to = 1) {
  const pos = [];
  for (let s = 0; s < DECK_SEGMENTS; s++) {
    const ua = from + ((to - from) * s) / DECK_SEGMENTS;
    const ub = from + ((to - from) * (s + 1)) / DECK_SEGMENTS;
    const za = ua * span;
    const zb = ub * span;
    const ya = profileAt(ua, span, rise).y;
    const yb = profileAt(ub, span, rise).y;
    // **Wound to face `sign`, and it used to face the other way.** Down then along is
    // (0, -h, 0) × (0, ·, dz) = -x, so the first order below faces -x and belongs to `sign < 0`.
    // It shipped the other way round: every edge beam faced *into* the deck and every kerb face
    // out under its footway, so from the outside a span had no side at all and the camera looked
    // through it, under the footway and out the far side to the water. On a flat deck that is a
    // slot `KERB_H + DECK_THICK` tall and was never reported; once the arches went to a 1.9 rise it
    // read as the deck coming away from the road at both ends. The probe now checks each face
    // against the side it is on, from the winding rather than from the normal attribute.
    const quad = sign < 0
      ? [x, ya + top, za, x, ya - bottom, za, x, yb - bottom, zb,
         x, ya + top, za, x, yb - bottom, zb, x, yb + top, zb]
      : [x, ya + top, za, x, yb - bottom, zb, x, ya - bottom, za,
         x, ya + top, za, x, yb + top, zb, x, yb - bottom, zb];
    pos.push(...quad);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  geo.computeVertexNormals();
  return geo;
}

/**
 * A railing following the deck's own profile, at `x` across, standing `lift` above it.
 *
 * Posts on `RAIL_POST_PITCH`, and the two rails between them built as **short boxes pitched to the
 * chord** rather than as lofted ribbons. At a 16-degree peak grade and a 0.14 section a rail is
 * about a pixel wide at play zoom, so what has to be right is that it *follows* the hump — a
 * lofted quad would be flat-on to the camera from one side and invisible from the other, and four
 * of them per rail to make a bar is more geometry than the whole bridge deck.
 *
 * Segments are walked between consecutive post positions, so a rail always lands on a post at both
 * ends and there is no dangling stub at the crest.
 *
 * `anchor` = [atFrom, atTo] pins a post exactly on that end of the range — the water's edge, where
 * the railing turns the corner into the embankment's own (`bridgeParts`). Both pinned, the posts
 * are spaced evenly between them so the two ends match; one pinned, the pitch walks from it.
 */
function archRailing(x, span, rise, lift, col, from, to, anchor = [false, false]) {
  const parts = [];
  const at = (u) => profileAt(u, span, rise);
  const step = RAIL_POST_PITCH / span;

  const posts = [];
  const [atFrom, atTo] = anchor;
  if (atFrom && atTo) {
    const n = Math.max(1, Math.round((to - from) / step));
    for (let k = 0; k <= n; k++) posts.push(from + (to - from) * (k / n));
  } else if (atFrom) {
    for (let u = from; u <= to - step / 4; u += step) posts.push(u);
  } else if (atTo) {
    for (let u = to; u >= from + step / 4; u -= step) posts.unshift(u);
  } else {
    for (let u = from + step / 2; u <= to - step / 4; u += step) posts.push(u);
  }
  if (posts.length < 2) posts.push(from + (to - from) / 2);

  for (const u of posts) {
    const post = new THREE.BoxGeometry(RAIL_W, RAIL_H, RAIL_W);
    post.translate(x, at(u).y + lift + RAIL_H / 2, u * span);
    parts.push(bakeColor(post, col));
  }

  for (const [h, thick] of [[RAIL_H - RAIL_W / 2, RAIL_W], [RAIL_H * 0.5, RAIL_W * 0.7]]) {
    for (let k = 0; k < posts.length - 1; k++) {
      const ua = posts[k];
      const ub = posts[k + 1];
      const za = ua * span;
      const zb = ub * span;
      const ya = at(ua).y + lift + h;
      const yb = at(ub).y + lift + h;
      const len = Math.hypot(zb - za, yb - ya);
      const rail = new THREE.BoxGeometry(thick, thick, len);
      // Pitched to the chord. A rotation about +X tips +Z toward -Y, so the sign is negative for a
      // rail that is climbing.
      rail.rotateX(-Math.atan2(yb - ya, zb - za));
      rail.translate(x, (ya + yb) / 2, (za + zb) / 2);
      parts.push(bakeColor(rail, col));
    }
  }

  return parts;
}

// The split drawbridge's nose beams in black and yellow hazard stripes, slanted 45 degrees in plan.
// `?seamstripes=classic` is the plain concrete nose with only the black seam.
const SEAMSTRIPES_CLASSIC = typeof location !== 'undefined'
  && new URLSearchParams(location.search).get('seamstripes') === 'classic';
// How far each striped nose reaches back from its tip, seam included: the plain nose's own 0.75.
// It was 1.4 first, and lowered the two bands met as one 2.6-unit stripe across the road that read
// far too wide (Tyler, 2026-10-26: "make em half that thickness").
const HAZARD_DEPTH = 0.75;
// Stripe width measured along the beam (x); at 45 degrees it is 0.71 of that across the stripe.
const HAZARD_PITCH = 0.7;

/** Keep the part of a convex (x, z) polygon where `a·x + b·z <= c`. */
function clipHalf(poly, a, b, c) {
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % poly.length];
    const dp = a * p[0] + b * p[1] - c;
    const dq = a * q[0] + b * q[1] - c;
    if (dp <= 0) out.push(p);
    if ((dp < 0) !== (dq < 0) && dp !== 0 && dq !== 0) {
      const t = dp / (dp - dq);
      out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
    }
  }
  return out;
}

/**
 * A box from x0..x1, z0..z1, y0..y1 cut into alternating black and yellow slices along lines of
 * constant x + z. Slices are keyed off the span's own z rather than the tip, so the two leaves'
 * stripes line up across the seam when they are down. Each slice is an `ExtrudeGeometry` of its
 * clipped outline rather than a sheared box (`stripedBar`): the nose is far deeper than a stripe
 * is wide, so a sheared box's clamped corners would cross their neighbours. Extrude winds its own
 * faces from the outline, so there is no hand-written triangle here to get backwards.
 * `lean` -1 slants them the other way, along x - z.
 */
export function hazardPlate(x0, x1, z0, z1, y0, y1, lean = 1) {
  const dark = color('hazardDark');
  const light = color('hazardYellow');
  const parts = [];
  const rect = [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];
  const across = rect.map(([x, z]) => x + lean * z);
  const lo = Math.floor(Math.min(...across) / HAZARD_PITCH);
  const hi = Math.ceil(Math.max(...across) / HAZARD_PITCH);
  for (let k = lo; k < hi; k++) {
    // HAZARD_PITCH * k <= x + lean * z <= HAZARD_PITCH * (k + 1)
    let poly = clipHalf(rect, 1, lean, HAZARD_PITCH * (k + 1));
    poly = clipHalf(poly, -1, -lean, -HAZARD_PITCH * k);
    if (poly.length < 3) continue;
    // Shape y is world z; a quarter turn about +X then sends the extrusion down from y = 0.
    const shape = new THREE.Shape(poly.map(([x, z]) => new THREE.Vector2(x, z)));
    const geo = new THREE.ExtrudeGeometry(shape, { depth: y1 - y0, bevelEnabled: false });
    geo.rotateX(Math.PI / 2);
    geo.translate(0, y1, 0);
    parts.push(bakeColor(geo, ((k % 2) + 2) % 2 === 0 ? dark : light));
  }
  return parts;
}

/**
 * The parts of one span.
 *
 * @param span   from `bridgeSpan` in city/river.js
 * @param rng    for the colour jitter every merged city mesh wears
 * @param range  [from, to] as fractions of the span — the drawbridge builds its fixed approach and
 *               its leaf as two calls over two ranges of the same profile, so that a leaf lowered
 *               back down sits exactly on the road it came out of.
 *
 * `foot` is the stretch that carries the footways when that is not the whole of `range`, and `deck: false`
 * builds the footways alone. The drawbridge lays the ends of its footways as a fixed ledge under the
 * pillars standing on them, and its leaves carry the rest (game/drawbridge.js, `LEDGE`).
 */
export function bridgeParts(span, rng, range = [0, 1], { capCut = false, foot = range, deck = true } = {}) {
  const length = span.z1 - span.z0;
  const rise = span.kind === 'fixed' ? ARCH_RISE : 0;
  const [from, to] = range;
  const parts = [];

  // The lifting span is steel plate rather than asphalt — see `drawbridgeDeck`. Keyed off the
  // span's own kind so the leaf and its abutments cannot disagree about what they are made of.
  const deckCol = jitterColor(
    span.kind === 'draw' ? PALETTE.drawbridgeDeck : PALETTE.bridgeDeck, rng, { l: 0.02 },
  );
  const trimCol = jitterColor(PALETTE.bridgeTrim, rng, { l: 0.02 });
  const kerbCol = jitterColor(PALETTE.kerb, rng, { l: 0.02 });
  const walkCol = jitterColor(PALETTE.sidewalk, rng, { l: 0.03 });
  const markCol = color('laneMark');

  const soffitCol = jitterColor(
    span.kind === 'draw' ? PALETTE.drawbridgeSoffit : PALETTE.bridgeSoffit, rng, { l: 0.02 },
  );
  // A surface that follows the profile, coloured and given the arch's normals (`bendNormals`). A
  // flat leaf's face normals are already the answer.
  const bend = rise > 0 && !BRIDGE_NORMALS_CLASSIC;
  const profiled = (geo, col, facing = 1) => {
    const baked = bakeColor(geo, col);
    return bend ? bendNormals(baked, length, rise, facing) : baked;
  };

  // The bridge is cast concrete (city/procmat.js; Tyler, 2026-12-04, swapped from board-formed in
  // the Edit mode on 12-05): the running surface, the soffit,
  // edge beams, end caps and abutments. Most of the structure is in shade or under the deck at this
  // camera, so the deck is where it reads. The pattern reads the geometry's own position, so on the
  // drawbridge's leaf it rides the leaf up rather than sliding.
  const concrete = (geo) => stampMat(geo, { top: MAT.CAST, side: MAT.CAST, x: span.cx, z: span.z0 });
  // Running surface, and the soffit under the whole deck.
  const cut = !deck || foot[0] !== from || foot[1] !== to;
  if (deck) parts.push(concrete(profiled(loftedStrip(-span.half, span.half, length, rise, 0, from, to), deckCol)));
  const under = cut ? span.half : span.outer;
  if (deck) {
    parts.push(concrete(profiled(soffitStrip(-under, under, length, rise, DECK_THICK, from, to), soffitCol, -1)));
  }
  if (cut) {
    for (const sign of [-1, 1]) {
      parts.push(concrete(profiled(
        soffitStrip(sign * span.half, sign * span.outer, length, rise, DECK_THICK, foot[0], foot[1]), soffitCol, -1,
      )));
      // The carriageway's own edge where no footway covers it, and the footway's where no carriageway does.
      if (deck) {
        for (const [a, b] of [[from, foot[0]], [foot[1], to]]) {
          if (b - a > 1e-9) parts.push(concrete(bakeColor(flankStrip(sign * span.half, length, rise, 0, DECK_THICK, sign, a, b), trimCol)));
        }
      } else {
        parts.push(concrete(bakeColor(flankStrip(sign * span.half, length, rise, 0, DECK_THICK, -sign, foot[0], foot[1]), trimCol)));
      }
    }
  }

  // Where the railing runs: the range less the embankment walk at either bank (see below).
  const bankU = DECK_OVERHANG / length;
  // At a cut footway the two pieces' end posts stand either side of the joint rather than in one place.
  const joint = cut ? RAIL_W / length : 0;
  const railFrom = Math.max(foot[0] + (foot[0] > 1e-9 ? joint : 0), bankU);
  const railTo = Math.min(foot[1] - (foot[1] < 1 - 1e-9 ? joint : 0), 1 - bankU);
  const step = RAIL_POST_PITCH / length;

  for (const sign of [-1, 1]) {
    // **A raised footway, not a shoulder.** The deck carries a pavement across at the same
    // `KERB_H` every block in the city stands its own at, so the walk running down the embankment
    // arrives at the bridge at the height it left — and a car on the deck has a kerb beside it
    // rather than a painted line.
    // Slabbed like every pavement (city/procmat.js). Projected in plan, so on the arch the slabs
    // stretch along the slope by at most 1/cos of its pitch rather than swimming.
    // **Over the embankment, the footway belongs to the walk.** On an arch, its first and last
    // `DECK_OVERHANG` are laid by the embankment's own ramp (`walkRamp` in city/river.js) as one
    // surface with the walk climbing to meet it, in the walk's colour, so the corner has no seam
    // down the middle of it (Tyler, 2026-12-04). The drawbridge is flat and keeps its own.
    const walkFrom = rise > 0 ? Math.max(from, bankU) : foot[0];
    const walkTo = rise > 0 ? Math.min(to, 1 - bankU) : foot[1];
    parts.push(paveRun(profiled(
      loftedStrip(sign * span.half, sign * span.outer, length, rise, KERB_H, walkFrom, walkTo),
      embankWalkColour() ?? walkCol,
    ), 'z', walkFrom * length, walkTo * length));
    // Its kerb face, turned in toward the carriageway where the driver sees it.
    parts.push(bakeColor(
      flankStrip(sign * span.half, length, rise, KERB_H, 0, -sign, foot[0], foot[1]), kerbCol,
    ));
    // The edge beam: one face from the top of the footway all the way down to the soffit.
    // Over the embankment it would stand between the walk and the footway, inside one surface,
    // and its top edge drew through it as a hairline; the walk's kerb box closes that side there.
    parts.push(concrete(bakeColor(
      flankStrip(sign * span.outer, length, rise, KERB_H, DECK_THICK, sign, walkFrom, walkTo), trimCol,
    )));
    // ...and the railing standing on the footway, set in by half its own section so the posts sit
    // on the deck rather than overhanging the beam. **It starts at the water's edge, not at the
    // bank.** The deck's first `DECK_OVERHANG` either end lies over the embankment walk — the
    // footway is that walk turning the corner onto the bridge — and a railing run bank to bank
    // stood across it, so the corner was fenced off right out to the street kerb (Tyler,
    // 2026-12-04: "a ped should be able to walk around that corner sidewalk smoothly"). Pinned
    // there, its end post lands on the line of the embankment's railing (`straightRailing` at
    // `waterEdges()`), so the two meet as one fence turning the corner.
    if (railTo - railFrom > (cut ? step / 2 : step)) {
      parts.push(...archRailing(
        sign * (span.outer - RAIL_W), length, rise, KERB_H, trimCol, railFrom, railTo,
        [railFrom > from || foot[0] !== from, railTo < to || foot[1] !== to],
      ));
    }
  }

  // **End caps**, where this call reaches an abutment. The deck is built as surfaces rather than as a
  // solid — running surface, footways, kerb faces, edge beams, soffit — and nothing closed its two
  // ends, so looking along the bank at a span's end showed straight into it: under the footway,
  // through the hollow slab and out to the water. A box at each end, set in by a few thousandths
  // on every side that would otherwise lie on a deck surface's plane, so it closes the hole
  // without fighting anything. Skipped at the drawbridge's hinge, which is not an end.
  //
  // `capCut` closes a cut that *is* an end: the split drawbridge's two leaves meet mid-channel, and
  // raised, each tip is the edge the camera looks straight at (Tyler, 2026-10-24: "the drawbridge
  // needs some thickness / ends geo"). Same box, at the cut rather than the bank.
  const CAP = 0.05;
  const IN = 0.003;
  for (const end of [0, 1]) {
    const atBank = end === 0 ? from <= 1e-9 : to >= 1 - 1e-9;
    const footEnd = foot[end] !== range[end] || !deck;
    if (!atBank && !capCut && !footEnd) continue;
    const zc = end === 0 ? from * length + CAP / 2 : to * length - CAP / 2;
    const footZ = end === 0 ? foot[0] * length + CAP / 2 : foot[1] * length - CAP / 2;
    const cap = (x0, x1, y0, y1, col, z = zc) => {
      const box = new THREE.BoxGeometry(x1 - x0, y1 - y0, CAP);
      box.translate((x0 + x1) / 2, (y0 + y1) / 2, z);
      parts.push(concrete(bakeColor(box, col)));
    };
    if (!deck) {
      // The footways alone: no carriageway to close.
    } else if (atBank) {
      cap(-span.half + IN, span.half - IN, -DECK_THICK + IN, -0.03, soffitCol);
    } else {
      // A leaf's tip is a steel nose beam rather than a flush cap: a cap seen from above is a
      // line, and a raised leaf shows the camera its running surface, not its end. The beam stands
      // TIP_LIP proud of the carriageway, so the tip reads as an edge with depth on the way up and,
      // lowered, the two noses meet as a joint plate across the middle of the span. Render-only
      // like the arch: a car crossing it does not notice.
      const TIP_LIP = 0.18;
      const TIP_DEPTH = 0.75;
      // The outermost SEAM_W of it is near-black (Tyler, 2026-10-24: "a thin black line to the
      // center edges"), so two lowered noses draw a ~1.5px crack down the middle of the span and a
      // raised tip has a dark lip along its edge. Two boxes, not a strip laid on top: the line
      // carries down the end face too, which is what a lifting leaf turns toward the camera.
      const SEAM_W = 0.1;
      const tip = end === 0 ? from * length : to * length;
      const inward = end === 0 ? 1 : -1;
      const beam = (z0, depth, col) => {
        const box = new THREE.BoxGeometry(span.half * 2 - 2 * IN, DECK_THICK + TIP_LIP - IN, depth);
        box.translate(0, (TIP_LIP - DECK_THICK + IN) / 2, z0 + inward * depth / 2);
        parts.push(bakeColor(box, col));
      };
      // Under the stripes the seam is concrete: raised, that sliver *is* the tip's end face, and
      // near-black it read as a missing face (Tyler, 2026-10-26: "the ends!!"). Lowered, the dark
      // stripes either side already mark the joint. The plain classic nose keeps its black line.
      beam(tip, SEAM_W, SEAMSTRIPES_CLASSIC ? color('drawbridgeSeam') : trimCol);
      if (SEAMSTRIPES_CLASSIC) {
        beam(tip + inward * SEAM_W, TIP_DEPTH - SEAM_W, trimCol);
      } else {
        // The rest of the nose is hazard plate (Tyler, 2026-10-26: "at the seam let's add some black
        // and yellow angled warning stripes"). Built as the beam's own solid in slices rather than
        // painted over it, so nothing lies on anything else's plane.
        const z0 = tip + inward * SEAM_W;
        const z1 = tip + inward * HAZARD_DEPTH;
        parts.push(...hazardPlate(
          -span.half + IN, span.half - IN, Math.min(z0, z1), Math.max(z0, z1),
          -DECK_THICK + IN, TIP_LIP,
        ));
      }
    }
    for (const sign of [-1, 1]) {
      const [x0, x1] = sign > 0
        ? [span.half + IN, span.outer - IN] : [-span.outer + IN, -span.half - IN];
      cap(x0, x1, -DECK_THICK + IN, KERB_H - IN, trimCol, footZ);
    }
  }

  // Centre-line dashes, walked in arc length rather than in z so the spacing does not stretch over
  // the crest. Only on the stretch this call covers.
  for (let s = DASH_GAP; deck && s + DASH < length; s += DASH + DASH_GAP) {
    const u0 = s / length;
    const u1 = (s + DASH) / length;
    if (u0 < from || u1 > to) continue;
    parts.push(profiled(
      loftedStrip(-DASH_W / 2, DASH_W / 2, length, rise, PAINT_LIFT, u0, u1), markCol,
    ));
  }

  return parts;
}

/** The abutment under one end of a span: a block from the deck down past the waterline. */
export function abutmentParts(span, rng, end) {
  const trimCol = jitterColor(PALETTE.bridgeTrim, rng, { l: 0.02 });
  const height = -WATER_Y + ABUT_FOOT;
  // **Forward to the water's edge, not just back under the bank.** The embankment strip either side
  // of the channel — a walk's width, `DECK_OVERHANG` — is interrupted for the bridge, and the slab
  // is cut bank to bank, so under the deck's two ends there was simply nothing: a void a walk wide,
  // roofed by the deck and open from the side. Over the city that is invisible, because what shows
  // through it is dark ground. At the mouth what shows through it is **sky**, and it was the last
  // bright speck left at the coast once the water had been shoaled out.
  //
  // **It goes `ABUT_WALL_CLEAR` past the wall, and that clearance is the whole point.** This used
  // to reach exactly to `DECK_OVERHANG`, on the reasoning that the two faces land on the same plane
  // but face opposite ways, so one of the pair is always back-facing and culled. That is not what
  // they do. The channel wall at `edges.z0` faces **into** the channel, and so does this face — it
  // is the +z end of a box sitting behind it — so at the far bank both are front-facing at once,
  // over the deck's full width and the 2.25 units of height the two share. And they were coplanar
  // to the last bit of a float32: the wall reaches its plane as `banks.z0 + EMBANK_WALK` and the
  // abutment reached it as `span.z0 + (ABUT_DEPTH + DECK_OVERHANG) - ABUT_DEPTH`, both rounding to
  // 6.733333110809326.
  //
  // Two exactly-tied surfaces do not shimmer. They hand the plane to whichever one the rasteriser
  // rounds in front, and it rounds a map-wide quad and a 10.8-unit box face differently — so this
  // read as a hard-edged patchwork that changed when the camera moved, and as one flat surface in
  // any given headless still — which is how it survived a first pass over the bridges. Headless it
  // came out wholly the abutment's; on the phone it was reported from, the same face came back cut
  // in two.
  //
  // The far bank is the one you see through the arch; the near bank's pair has the identical fault
  // and is back-facing under this camera. One line fixes both, and the invisible one is fixed too,
  // because "you cannot see it from here" is not a reason for two surfaces to share a plane.
  const depth = ABUT_DEPTH + DECK_OVERHANG + ABUT_WALL_CLEAR;
  const length = span.z1 - span.z0;
  const rise = span.kind === 'fixed' ? ARCH_RISE : 0;
  // A hair narrower than the deck when its top follows the arch: the top is a chord between
  // stations, a convex curve's chord sits just above it, and where it pokes into the deck slab its
  // sides would otherwise lie on the edge beams' own planes.
  const width = span.outer * 2 - (rise > 0 ? 0.01 : 0);
  const box = new THREE.BoxGeometry(width, height, depth, 1, 1, rise > 0 ? ABUT_TOP_SEGMENTS : 1);
  const mid = depth / 2 - ABUT_DEPTH;
  const z = end === 0 ? mid : length - mid;
  box.translate(0, -DECK_THICK - height / 2, z);

  // **Its top follows the soffit, not the abutment's own flat line.** The arch leaves the bank at
  // zero slope, but the abutment reaches `DECK_OVERHANG` + `ABUT_WALL_CLEAR` out over the water, and
  // across that stretch the soffit has already climbed — `rise · sin²(πu)`, 0.24 by the wall at a
  // rise of 1.9. A flat-topped box left a wedge of open air that tall between itself and the deck,
  // open from the side, with the water and the coast showing through it: reported as "a geo gap
  // here" the day the rise went from 1.1 to 1.9. It was there at 1.1 too, at 0.14 tall and about a
  // pixel at play zoom. Each top vertex is lifted to the soffit above it, a hundredth under it so
  // the two never share a plane (the soffit faces down and is culled from up here anyway).
  if (rise > 0) {
    const pos = box.attributes.position;
    const top = -DECK_THICK - 1e-6;
    for (let k = 0; k < pos.count; k++) {
      if (pos.getY(k) < top) continue;
      const u = pos.getZ(k) / length;
      if (u <= 0 || u >= 1) continue;
      pos.setY(k, archAt(u, length, rise).y - DECK_THICK - 0.01);
    }
    box.computeVertexNormals();
  }
  return [stampMat(bakeColor(box, trimCol), { top: MAT.CAST, side: MAT.CAST, x: span.cx, z: span.z0 })];
}

// The seam where the road becomes a bridge: a steel expansion joint on the bank line and a concrete
// approach slab behind it, both lying on the **road** side of the bank. The deck runs exactly bank
// to bank (`bridgeSpan`), so nothing here sits over the deck — which also keeps the joint on the
// ground when the drawbridge's leaf lifts.
//
// **Paint, so its own mesh, and one that does not cast.** These first rode in `abutmentParts`, which
// put a pair of flat strips 0.03 off the road inside two shadow casters: the drawbridge's shell,
// which has no `sinkShadowCaster`, and the fixed spans, which do. A flat caster that also receives
// shadows itself through its own shadow-map texels (CLAUDE.md, "a thin shell that both casts and
// receives"), and on a phone the strips crawled in a pattern that read as z-fighting. Built here as
// world-space geometry for main.js to put in a receive-only mesh, like the manholes.
//
// **At the lane paint's height, which is the only height that works.** The strips first sat at 0.03,
// which is exactly the route band's `Y` (game/routeline.js): the band is depth-tested, so wherever a
// route ran onto a bridge it fought the strips frame to frame — Tyler, 2026-10-24: "it seems to be
// when I notice it". Lifting them to 0.04 only swapped the fight for a band that vanished under them.
// They are paint, so they sit with the paint, one layer under the band like every other mark. Nothing
// else lies under them to fight at 0.02: the bank is the junction box's edge, the centre dashes stop
// at the box, and no crosswalk is laid over a river gap (measured: no ground triangle within 6 units
// of either bank on five seeds). The probe holds both heights.
//
// **Off by default since 2026-10-25** (Tyler: "I don't think they're reading very well. They look too
// chunky as well"). At play zoom the dark joint and the pale slab beside it read as a heavy crossing
// band laid across the road at each bank, not as a seam, so the road now runs straight onto the deck.
// `?bridgemarks=classic` brings them back.
const JOINT_W = 0.35;
const APPROACH_W = 0.9;
export const JOINT_Y = MARK_Y;
const BRIDGEMARKS_CLASSIC = typeof location !== 'undefined'
  && new URLSearchParams(location.search).get('bridgemarks') === 'classic';

// **Steel finger joints, the default since 2026-11-25** (Tyler: "where our bridges and streets meet,
// can we add a little transition? I'm thinking like a shiny dark metal"). Learning from the strips
// above, which were turned down as chunky: no pale slab, and the whole joint is `STEEL_W` deep, a few
// pixels at play zoom. What makes it read is the finish rather than the size: it goes on the
// gloss material as `FINISH.METAL` (main.js), so the sun catches it where the matte road beside it
// doesn't. Two plates with a row of interlocking fingers between them, each finger and each slot its
// own quad laid edge to edge (adjacent, never overlapping, so nothing on the plane fights). On the
// road side of the bank, where the strips sat and at their height, for the same reasons.
// `?markings=classic` takes it away along with the rest of the street-markings pass.
// Doubled on 2026-11-29 (Tyler: "double the width of the mesh grates"): 0.4 deep with 0.12 plates
// was about three pixels at play zoom and read as a hairline; 0.8 with 0.24 plates is about six.
// Finger pitch runs across the road, so it stays put.
const STEEL_W = 0.8;
const PLATE_W = 0.24;
const FINGER_PITCH = 0.3;
const SLOT_W = 0.07;

/** One end's steel joint, flat at `JOINT_Y`, from the bank `bank` outward (`out` = ±1) across the carriageway. */
function steelJoint(span, bank, out) {
  const steel = color('bridgeSteel');
  const slot = color('bridgeSteelSlot');
  const parts = [];
  // A flat quad over x0..x1 and d0..d1 out from the bank, wound to face up.
  const quad = (x0, x1, d0, d1, col) => {
    const za = bank + out * d0;
    const zb = bank + out * d1;
    const [z0, z1] = za < zb ? [za, zb] : [zb, za];
    const geo = new THREE.PlaneGeometry(x1 - x0, z1 - z0);
    geo.rotateX(-Math.PI / 2);
    geo.translate(span.cx + (x0 + x1) / 2, JOINT_Y, (z0 + z1) / 2);
    parts.push(setFinish(bakeColor(geo, col), FINISH.PAINT));
  };
  const x0 = -span.half;
  const x1 = span.half;
  quad(x0, x1, 0, PLATE_W, steel);
  quad(x0, x1, STEEL_W - PLATE_W, STEEL_W, steel);
  // The finger band: fingers alternately reach from either plate, so the band is a row of steel
  // teeth with a slot running round each in a zigzag. Laid as columns, each split once along d.
  const b0 = PLATE_W;
  const b1 = STEEL_W - PLATE_W;
  const mid = (b0 + b1) / 2;
  const n = Math.max(2, Math.round((x1 - x0) / FINGER_PITCH));
  const pitch = (x1 - x0) / n;
  for (let k = 0; k < n; k++) {
    const fa = x0 + k * pitch;
    const fb = fa + pitch - SLOT_W;
    // A finger from the near plate on even columns, from the far one on odd ones, reaching past the
    // middle; the rest of the column is the slot it fits into.
    const [s0, s1] = k % 2 === 0 ? [b0, mid + 0.02] : [mid - 0.02, b1];
    if (s0 > b0) quad(fa, fb, b0, s0, slot);
    quad(fa, fb, s0, s1, steel);
    if (s1 < b1) quad(fa, fb, s1, b1, slot);
    quad(fb, fa + pitch, b0, b1, slot);
  }
  return parts;
}

/**
 * Both ends' joints for one span, in world coordinates: the steel finger joints by default, the old
 * dark joint and pale approach strip under `?bridgemarks=classic`, and nothing under
 * `?markings=classic` or `?roads=classic`.
 */
export function jointParts(span, rng) {
  if (roadsClassic()) return [];
  if (!BRIDGEMARKS_CLASSIC) {
    if (MARKINGS_CLASSIC) return [];
    return [...steelJoint(span, span.z0, -1), ...steelJoint(span, span.z1, 1)];
  }
  const parts = [];
  for (const [bank, out] of [[span.z0, -1], [span.z1, 1]]) {
    // Outward from the bank, away from the water: -z at the near bank, +z at the far one.
    const strip = (from, width, col) => {
      const geo = new THREE.PlaneGeometry(span.half * 2, width);
      geo.rotateX(-Math.PI / 2);
      geo.translate(span.cx, JOINT_Y, bank + out * (from + width / 2));
      return bakeColor(geo, col);
    };
    parts.push(
      strip(0, JOINT_W, jitterColor(PALETTE.bridgeJoint, rng, { l: 0.01 })),
      strip(JOINT_W, APPROACH_W, jitterColor(PALETTE.bridgeApproach, rng, { l: 0.02 })),
    );
  }
  return parts;
}

/**
 * One span's geometry, merged.
 *
 * @param range   [from, to] as fractions of the span. The drawbridge builds its fixed approach and
 *                its leaf as two calls over two ranges of the same profile, so a leaf lowered back
 *                down sits exactly on the road it came out of rather than nearly on it.
 * @param pivotZ  z, in span-local units from the near bank, to put the geometry's origin on. The
 *                leaf needs its hinge at the origin so a group can turn it; everything else wants
 *                world coordinates and gets `null`.
 */
export function createBridge(span, rng, { range = [0, 1], abutments = true, pivotZ = null, capCut = false, foot = range, deck = true } = {}) {
  const parts = bridgeParts(span, rng, range, { capCut, foot, deck });
  if (abutments) {
    if (range[0] <= 1e-9) parts.push(...abutmentParts(span, rng, 0));
    if (range[1] >= 1 - 1e-9) parts.push(...abutmentParts(span, rng, 1));
  }
  const merged = mergeGeometries(fillMat(parts), false);
  parts.forEach((part) => part.dispose());
  if (pivotZ === null) merged.translate(span.cx, 0, span.z0);
  else merged.translate(0, 0, -pivotZ);
  return merged;
}
