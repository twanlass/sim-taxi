// The building at the point of the V intersection (city/yjunction.js): a wedge between the two streets,
// blunt end to the junction. A block that sharp has exactly one building anybody pictures on it, and it
// is what makes the fork read as a fork from play zoom, where the kerb's own point is thirty pixels.
//
// A *little* one: two storeys on about half the ground, with a paved square left round its point for the
// trees and the café tables (`SQUARE` in yjunction.js; the tables are knocked over by game/streetprops.js). The first
// filled the block to the kerb at three storeys, and was the biggest and plainest thing on the island (Tyler,
// 2026-12-22: "too big and domineering and one note").
//
// A plain convex polygon in plan, so everything here is written per wall: a wall is a run between two
// corners with an outward normal, and the openings on it are the same quads and frames the rest of the
// city's façades are made of (`facadeQuads`, `windowFrames`), handed that wall's own directions.
//
// No draw anywhere. It replaces nothing, so a city with a V keeps the skyline its stream gives it.
import * as THREE from 'three';
import { bakeColor } from '../util/geo.js';
import { color } from '../palette.js';
import { HALF_ROAD } from './grid.js';
import { KERB_H } from './ground.js';
import { facadeQuads, roofDeck, roofMat } from './buildings.js';
import { WALLS_CLASSIC, windowFrames } from './facade.js';
import { MAT, stampMat } from './procmat.js';

const GROUND_H = 3.4;           // the city's shopfront storey
const FLOOR_H = 2.6;
const FLOORS = 1;               // over the shop: 6.6 to the roof, level with its neighbours
const PARAPET = 0.6;
const NOSE_W = 1.8;             // the blunt end, wide enough for a door
const NOSE_BACK = 9.2;          // ...and how far it stands behind the kerb's own point
const BACK_V = -1.6;            // the rear wall, clear of the lots behind it
const BACK_CUT = 1.8;           // the two rear corners, squared off: a sharp one is a blade
const BACK_W = 10.6;            // across the back

const AWNING = { y0: 2.4, y1: 2.95, out: 0.95, drop: 0.25, stripe: 0.55 };

const WIN = { w: 1.05, h: 1.45, pitch: 2.1, sill: 0.6 };
const SHOP = { y0: 0.5, h: 1.9, pane: 1.5 };

/** The wedge in plan, in the junction's own frame: `[{ u, v }]`, convex, nose last to first. */
function wedge(plan) {
  const nose = plan.curve(0, HALF_ROAD) - NOSE_BACK;
  const b = BACK_W / 2;
  return [
    { u: NOSE_W / 2, v: nose }, { u: b, v: BACK_V + BACK_CUT }, { u: b, v: BACK_V },
    { u: -b, v: BACK_V }, { u: -b, v: BACK_V + BACK_CUT }, { u: -NOSE_W / 2, v: nose },
  ];
}

/** Every corner of a convex polygon pushed `by` out along both its walls. */
function grow(poly, by) {
  const n = poly.length;
  return poly.map((p, k) => {
    const a = normalOf(poly[(k + n - 1) % n], p);
    const b = normalOf(p, poly[(k + 1) % n]);
    const s = by / (1 + a.x * b.x + a.z * b.z);
    return { x: p.x + (a.x + b.x) * s, z: p.z + (a.z + b.z) * s };
  });
}

/** Outward, for a polygon that runs clockwise seen from above (+x right, +z down the page). */
function normalOf(p, q) {
  const l = Math.hypot(q.x - p.x, q.z - p.z);
  return { x: (q.z - p.z) / l, z: -(q.x - p.x) / l };
}

function trianglesOf(tris, col) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(tris.flat(2)), 3));
  geo.computeVertexNormals();
  return bakeColor(geo, col);
}

/** The walls of a prism, facing out (or in, with `inward`). */
function walls(poly, y0, y1, col, inward = false) {
  const tris = [];
  poly.forEach((p, k) => {
    const q = poly[(k + 1) % poly.length];
    const [a, b] = inward ? [q, p] : [p, q];
    tris.push([[a.x, y0, a.z], [a.x, y1, a.z], [b.x, y1, b.z]], [[a.x, y0, a.z], [b.x, y1, b.z], [b.x, y0, b.z]]);
  });
  return trianglesOf(tris, col);
}

/** A flat top at `y`: the whole polygon, or the ring between it and `inner`. */
function top(poly, y, col, inner = null) {
  const at = (p) => [p.x, y, p.z];
  const tris = [];
  poly.forEach((p, k) => {
    const n = (k + 1) % poly.length;
    if (inner) tris.push([at(p), at(inner[k]), at(poly[n])], [at(poly[n]), at(inner[k]), at(inner[n])]);
    else if (k > 0 && n > 0) tris.push([at(poly[0]), at(poly[n]), at(p)]);
  });
  return trianglesOf(tris, col);
}

/** A striped awning the width of a wall `length` long: a slope out from it, and a valance off its lip. */
function awning(length, mid, { out, tan }, base) {
  const wide = length - 0.5;
  const n = Math.max(3, Math.round(wide / AWNING.stripe));
  const at = (u, y, off) => [mid.x + tan[0] * u + out[0] * off, base + y, mid.z + tan[1] * u + out[1] * off];
  return Array.from({ length: n }, (_, k) => {
    const u0 = -wide / 2 + (wide * k) / n;
    const u1 = u0 + wide / n;
    const [a, b] = [at(u0, AWNING.y0, AWNING.out), at(u1, AWNING.y0, AWNING.out)];
    const [d, e] = [at(u0, AWNING.y1, 0.03), at(u1, AWNING.y1, 0.03)];
    const [g, h] = [at(u0, AWNING.y0 - AWNING.drop, AWNING.out), at(u1, AWNING.y0 - AWNING.drop, AWNING.out)];
    return trianglesOf([[a, b, e], [a, e, d], [g, h, b], [g, b, a]], color(k % 2 ? 'cafeCanvas' : 'cafeGreen'));
  });
}

/**
 * The building, as parts for the city's merged mesh, with `{ x, z, r }` to stamp them and raise the dust
 * from. `sink` hears about every pane, as `setPaneSink`'s do. `eaves` is the line the holiday lights hang
 * on (game/holidaylights.js), which knows its other roofs as rectangles. `wall` is its foot, `[[x, z]]`, with the band
 * over the shops: what the taxi runs into (`buildingBoxes`, game/freedrive.js).
 */
export function flatironParts(plan, sink = null) {
  let poly = wedge(plan).map((p) => plan.toWorld(p.u, p.v));
  // The frame is mirrored for half the ways a stem can run; the winding below wants one hand.
  const area = poly.reduce((s, p, k) => {
    const q = poly[(k + 1) % poly.length];
    return s + p.x * q.z - q.x * p.z;
  }, 0);
  if (area < 0) poly = poly.reverse();
  const cx = poly.reduce((s, p) => s + p.x, 0) / poly.length;
  const cz = poly.reduce((s, p) => s + p.z, 0) / poly.length;

  const parts = [];
  // Red brick under pale stone, the way Toronto's is: in the city's tan it was the same value as its
  // own roof in the sun, and the wedge went soft.
  const body = color('brick');
  const trim = color('pale').clone().multiplyScalar(0.92);
  const base = KERB_H;
  const roof = base + GROUND_H + FLOORS * FLOOR_H + 0.35;
  parts.push(stampMat(walls(poly, base, roof, body), { side: MAT.BRICK, x: cx, z: cz }));

  // A band over the shops, and the cornice: a slab round the head, its lip, and the roof sunk in it.
  const ledge = (y, h, out) => {
    const ring = grow(poly, out);
    parts.push(walls(ring, y, y + h, trim), top(ring, y + h, trim, poly));
  };
  ledge(base + GROUND_H - 0.25, 0.25, 0.14);
  const crown = grow(poly, 0.35);
  const lip = grow(poly, 0.05);
  const deck = roof + 0.12;
  const head = roof + PARAPET;
  parts.push(walls(crown, roof - 0.2, head, trim), top(crown, head, trim, lip), walls(lip, deck, head, trim, true));
  parts.push(roofMat(cx, cz)(top(lip, deck, roofDeck(body))));

  const glassAt = (rects, mid, dirs, col, kind) => {
    const pane = facadeQuads(rects, 0, mid.x, mid.z, 0, 0, color(col), undefined, color('windowSky'), dirs);
    if (pane.userData.glass && kind === 'punched') pane.userData.glass = 'punched';
    parts.push(pane);
    if (!WALLS_CLASSIC) parts.push(windowFrames(rects, 0, mid.x, mid.z, 0, 0, trim, dirs.out, dirs.tan));
    sink?.({ rects, side: 0, cx: mid.x, cz: mid.z, hw: 0, hd: 0, kind, dirs });
  };

  let nose = null;
  poly.forEach((p, k) => {
    const q = poly[(k + 1) % poly.length];
    const length = Math.hypot(q.x - p.x, q.z - p.z);
    const n = normalOf(p, q);
    const mid = { x: (p.x + q.x) / 2, z: (p.z + q.z) / 2 };
    const dirs = { out: [n.x, n.z], tan: [n.z, -n.x] };
    const front = Math.abs(length - NOSE_W) < 1e-6;
    if (front) nose = { mid, dirs };
    // The two squared-off corners look at nothing but the trees, and the back at the green: windows, no shop.
    const bays = Math.max(1, Math.floor((length - 0.5) / WIN.pitch));
    const pitch = (length * 0.92) / bays;
    const w = Math.min(WIN.w, length - 0.7);
    if (w < 0.6) return;
    const row = (y) => Array.from({ length: bays }, (_, b) => ({
      u: (b + 0.5 - bays / 2) * pitch, y: y + WIN.sill + WIN.h / 2, w, h: WIN.h, g: [0, 0, 0, 0],
    }));
    const rows = [];
    for (let f = 0; f < FLOORS; f++) rows.push(...row(base + GROUND_H + f * FLOOR_H));
    glassAt(rows, mid, dirs, 'window', 'punched');
    if (front || length < 6 || Math.abs(plan.toLocal(mid.x, mid.z).u) < 0.5) return;
    const shop = { u: 0, y: base + SHOP.y0 + SHOP.h / 2, w: length * 0.84, h: SHOP.h, g: [0, 0, 0.4, 0.4] };
    glassAt([{ ...shop, panes: Math.round(shop.w / SHOP.pane) }], mid, dirs, 'shopfront', 'shop');
    parts.push(...awning(length, mid, dirs, base));
  });

  // The door, at the point: the one address on the junction.
  const doorH = GROUND_H - 0.6;
  const put = (w, h, off, col) => parts.push(facadeQuads(
    [{ u: 0, y: base + h / 2, w, h }], 0, nose.mid.x, nose.mid.z, 0, 0, color(col), off, null, nose.dirs));
  put(1.5, doorH + 0.15, 0.03, 'awning');
  put(1.2, doorH, 0.06, 'door');

  // A plant room toward the wide end, so the roof is not a bare grey wedge.
  const hut = plan.toWorld(0, BACK_V + 2.1);
  const room = new THREE.BoxGeometry(plan.alongX ? 1.6 : 2.2, 0.9, plan.alongX ? 2.2 : 1.6);
  room.translate(hut.x, deck + 0.45, hut.z);
  parts.push(bakeColor(room.toNonIndexed(), color('rooftop')));

  return { parts, x: cx, z: cz, r: 4.5, eaves: { corners: grow(poly, 0.41), deck: head }, wall: grow(poly, 0.14).map((p) => [p.x, p.z]) };
}
