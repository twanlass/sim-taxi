import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bakeColor, hash01, propMaterial, stampEntry } from '../util/geo.js';
import { color } from '../palette.js';
import { HALF_SPAN_X, HALF_SPAN_Z } from './grid.js';
import { clearOf } from './vetclinic.js';
import { REACH as CRANE_REACH } from './crane.js';
import { LTRAIN_DIMENSIONS } from '../game/ltrain.js';

// The pigeon loft: a painted timber shed on one low flat roof, where somebody keeps homing pigeons.
// This file is the place (which roof, where on it, the shed); who lives there, the keeper with the
// long pole and the birds that fly laps over the block, is game/pigeonkeeper.js. Scenery only.
//
// **The roof is one `createBuildings` already built**, picked after the billboards and the crane by
// rule and hash as they are, so it spends no draw and the city is the same city with or without it.
// `?pigeons=classic` leaves the roof a roof.

/** `?pigeons=classic`: no loft, no keeper, no birds of theirs. */
export const PIGEONS_CLASSIC = typeof location !== 'undefined'
  && new URLSearchParams(location.search).get('pigeons') === 'classic';

/** The ring the birds fly, centred over the roof. Small, so it hides as little street as it can. */
export const LAP_R = 5.2;
/** How far over the tallest thing under that ring the lowest bird flies. */
const LAP_CLEAR = 1.7;
/** The lowest and the highest the ring may be over its own deck. Past this the flock has left the roof. */
const LAP_MIN = 4.4;
const LAP_MAX = 8;

// The shed. A person is 2.72 tall, so its door end is a head over them.
const WIDTHS = [3.3, 2.8];
const DEPTH = 1.5;
const LEG = 0.32;
const FRONT_H = 2.15;
const BACK_H = 1.6;
const ROOF_T = 0.12;
/** The landing board, out in front of the holes. */
const BOARD_OUT = 0.55;
/** In from the deck's edge, clear of the parapet's lip. */
const EDGE = 0.42;
/** The room a keeper needs to swing a pole from. */
const STAND = 1.1;
const MAX_TOP = 9;
const MIN_TOP = 3.2;
/** Past this share of the half-span, either way, a roof is in the edge fog; past `OUTER` it is a last resort. */
const RIM = 0.9;
const OUTER = 0.78;
const TRAIN_TOP = LTRAIN_DIMENSIONS.RAIL_TOP + LTRAIN_DIMENSIONS.ROOF_TOP;

/** Loft-local (u along the front, y up, v out of it) to world, for a front facing +Z or +X. */
export const toWorld = (at, u, v) => (at.yaw
  ? { x: at.x + v, z: at.z - u }
  : { x: at.x + u, z: at.z + v });

/**
 * The roof with the best place for it, or null. `taken` is decks already spoken for, and a roof in `prefer`
 * that has room wins outright.
 *
 * The shed stands against one of the two edges the camera is furthest from, its front to the camera,
 * and the keeper in front of it beside the landing board.
 */
export function chooseLoftSite(towers, { taken = [], prefer = [], pad = null, billboards = [], crane = null, line = [] } = {}) {
  const found = [];
  for (const t of towers) {
    const deck = t.deck;
    if (!deck || deck.ghost || taken.includes(deck)) continue;
    if (t.top > MAX_TOP || t.top < MIN_TOP) continue;
    if (Math.max(Math.abs(deck.cx) / HALF_SPAN_X, Math.abs(deck.cz) / HALF_SPAN_Z) > RIM) continue;
    if (pad && Math.hypot(pad.x - deck.cx, pad.z - deck.cz) < LAP_R + 9) continue;
    if (crane && Math.hypot(crane.mast.x - deck.cx, crane.mast.z - deck.cz) < LAP_R + CRANE_REACH + 2) continue;
    if (billboards.some((b) => Math.hypot(b.at.x - deck.cx, b.at.z - deck.cz) < LAP_R + b.w / 2 + 1)) continue;
    // The tallest roof the ring passes over, 2.6 added for what may stand on it (as `clearOf` does).
    let under = deck.deck;
    for (const o of towers) {
      if (o === t) continue;
      const nx = Math.max(o.x0, Math.min(deck.cx, o.x1));
      const nz = Math.max(o.z0, Math.min(deck.cz, o.z1));
      if (Math.hypot(nx - deck.cx, nz - deck.cz) < LAP_R + 1.4) under = Math.max(under, o.top + 2.6);
    }
    // ...and the L's cars, where the ring crosses the line.
    if (line.some((p) => Math.hypot(p.x - deck.cx, p.z - deck.cz) < LAP_R + 3)) under = Math.max(under, TRAIN_TOP);
    const lapY = Math.max(deck.deck + LAP_MIN, under + LAP_CLEAR);
    if (lapY > deck.deck + LAP_MAX) continue;
    const spot = fit(deck);
    if (!spot) continue;
    const { at, w, keeper } = spot;
    const marks = [[-w / 2, 0.3], [w / 2, 0.3]].map(([u, y]) => ({ ...toWorld(at, u, 0), y: deck.deck + y }));
    marks.push({ ...keeper, y: deck.deck + 0.3 });
    if (!marks.every((p) => clearOf(towers, t, p))) continue;
    found.push({ t, deck, at, w, keeper, lapY });
  }
  if (!found.length) return null;
  // The roomiest roof, then the lowest ring, then a hash.
  const key = (c) => -Math.min(c.deck.cw * c.deck.cd, 40) * 0.2 - c.w * 2 + (c.lapY - c.deck.deck)
    + (Math.max(Math.abs(c.deck.cx) / HALF_SPAN_X, Math.abs(c.deck.cz) / HALF_SPAN_Z) > OUTER ? 6 : 0)
    + standing(c.deck).length * 1.2 + hash01(c.deck.cx * 0.41, c.deck.cz * 0.67);
  const liked = found.filter((c) => prefer.includes(c.t));
  const best = (liked.length ? liked : found).map((c) => ({ c, k: key(c) })).sort((a, b) => a.k - b.k)[0].c;
  const { t, deck, at, w, keeper, lapY } = best;
  const keep = standing(deck).map(({ x0, x1, z0, z1 }) => ({ x0, x1, z0, z1 }));
  const cleared = deck.keep.flatMap((k) => k.parts ?? []);
  const y = deck.deck;
  const bounds = { x0: deck.cx - deck.cw / 2, x1: deck.cx + deck.cw / 2, z0: deck.cz - deck.cd / 2, z1: deck.cz + deck.cd / 2 };
  // The park flocks roost on decks (game/birds.js): this one is somebody's.
  deck.keep.push({ ...bounds });
  return {
    bounds, keep, cleared, y, at, w, keeper, lapY,
    centre: { x: deck.cx, z: deck.cz },
    anchor: { x: t.cx, z: t.cz, rand: hash01(t.cx, t.cz) },
    focus: { x: deck.cx, y: y + 2, z: deck.cz },
  };
}

/** What stays on a deck that gets the loft: everything but a water tower, which `createBuildings` takes down. */
const standing = (deck) => deck.keep.filter((k) => !k.waterTower);

/** Where on a deck the shed and its keeper go: `at` is the middle of the shed's front, on the deck. */
function fit(deck) {
  const x0 = deck.cx - deck.cw / 2 + EDGE;
  const x1 = deck.cx + deck.cw / 2 - EDGE;
  const z0 = deck.cz - deck.cd / 2 + EDGE;
  const z1 = deck.cz + deck.cd / 2 - EDGE;
  const free = (a) => a.x0 >= x0 - 1e-6 && a.x1 <= x1 + 1e-6 && a.z0 >= z0 - 1e-6 && a.z1 <= z1 + 1e-6
    && standing(deck).every((k) => a.x1 < k.x0 || a.x0 > k.x1 || a.z1 < k.z0 || a.z0 > k.z1);
  const rect = (at, u0, u1, v0, v1) => {
    const a = toWorld(at, u0, v0);
    const b = toWorld(at, u1, v1);
    return { x0: Math.min(a.x, b.x), x1: Math.max(a.x, b.x), z0: Math.min(a.z, b.z), z1: Math.max(a.z, b.z) };
  };
  for (const w of WIDTHS) {
    for (const yaw of [0, Math.PI / 2]) {
      for (let back = 0; back < 1.3; back += 0.3) {
        for (let along = 0; along < 7; along += 0.25) {
          const at = yaw
            ? { x: x0 + DEPTH + back, z: z0 + w / 2 + along, yaw }
            : { x: x0 + w / 2 + along, z: z0 + DEPTH + back, yaw };
          if (!free(rect(at, -w / 2, w / 2, -DEPTH, BOARD_OUT))) continue;
          // The keeper: in front of the wire end first, then past either end of the shed, and
          // last level with its front, which is all the room a house's roof has (city/brownstones.js).
          for (const [u, v] of [[w / 2 + 0.95, 0.6], [w / 2 + 0.3, 2.1], [w / 2 - 0.5, 1.6], [-w / 2 - 0.85, 0.5], [-w / 2 + 0.5, 1.7], [-w / 2 - 1, 0.1]]) {
            const p = toWorld(at, u, v);
            const r = STAND / 2;
            if (free({ x0: p.x - r, x1: p.x + r, z0: p.z - r, z1: p.z + r })) return { at, w, keeper: p };
          }
        }
      }
    }
  }
  return null;
}

// --- The shed ---------------------------------------------------------------------------------

/** What stands on the deck in the birds' way, and where they can sit on the shed. World space. */
export function loftPerches(site) {
  const { at, w, y } = site;
  const a = toWorld(at, -w / 2, -DEPTH);
  const b = toWorld(at, w / 2, BOARD_OUT);
  const roofAt = (v) => y + LEG + BACK_H + (FRONT_H - BACK_H) * ((v + DEPTH) / DEPTH) + ROOF_T;
  const perches = [];
  for (const [u, v] of [[-0.36, -0.25], [-0.1, -0.35], [0.16, -0.22], [0.38, -0.4]]) {
    perches.push({ ...toWorld(at, u * w, v), y: roofAt(v) });
  }
  for (const u of [-0.33, -0.1]) perches.push({ ...toWorld(at, u * w, 0.28), y: y + BOARD_Y + 0.035 });
  return {
    solid: { x0: Math.min(a.x, b.x), x1: Math.max(a.x, b.x), z0: Math.min(a.z, b.z), z1: Math.max(a.z, b.z) },
    perches,
  };
}

const BOARD_Y = LEG + 0.72;

/** The shed, one merged mesh in world space, stamped to rise with its building. */
export function createPigeonLoft(site) {
  const { at, w, y, anchor } = site;
  const parts = [];
  const box = (bw, h, d, u, by, v, name) => {
    const g = new THREE.BoxGeometry(bw, h, d);
    g.translate(u, by, v);
    parts.push(bakeColor(g, color(name)));
    return g;
  };
  // Legs, and the shed's two ends and back as one box: open-topped shapes are wasted under a roof.
  for (const su of [-1, 1]) for (const v of [-0.16, -DEPTH + 0.16]) box(0.16, LEG + 0.02, 0.16, su * (w / 2 - 0.16), LEG / 2, v, 'loftTrim');
  // The body, its top cut to the roof's slope.
  const body = new THREE.BoxGeometry(w, 1, DEPTH);
  const pos = body.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const front = pos.getZ(i) > 0;
    pos.setXYZ(i, pos.getX(i), LEG + (pos.getY(i) > 0 ? (front ? FRONT_H : BACK_H) : 0), pos.getZ(i) - DEPTH / 2);
  }
  parts.push(bakeColor(body, color('loftPaint')));

  // The front, from the camera's left: nest holes over a landing board, then the wire run.
  const split = -w / 2 + w * 0.54;
  const wire = { u0: split + 0.1, u1: w / 2 - 0.14, y0: LEG + 0.2, y1: LEG + FRONT_H - 0.3 };
  const mid = (wire.u0 + wire.u1) / 2;
  const run = wire.u1 - wire.u0;
  const tall = wire.y1 - wire.y0;
  box(run, tall, 0.04, mid, (wire.y0 + wire.y1) / 2, 0.005, 'loftDark');
  const bars = Math.round(run / 0.24);
  for (let i = 1; i < bars; i++) box(0.045, tall, 0.04, wire.u0 + (run * i) / bars, (wire.y0 + wire.y1) / 2, 0.04, 'loftWire');
  box(run, 0.05, 0.05, mid, (wire.y0 + wire.y1) / 2, 0.045, 'loftWire');
  // A pale frame round the run, and a corner board down each end of the front.
  for (const [u, by, bw, bh] of [[mid, wire.y1 + 0.05, run + 0.24, 0.12], [mid, wire.y0 - 0.05, run + 0.24, 0.12],
    [wire.u0 - 0.06, (wire.y0 + wire.y1) / 2, 0.12, tall], [wire.u1 + 0.06, (wire.y0 + wire.y1) / 2, 0.12, tall]]) {
    box(bw, bh, 0.1, u, by, 0.045, 'loftTrim');
  }
  // Nest holes: two rows of three, pale surround and a dark mouth each.
  const nest = { u0: -w / 2 + 0.16, u1: split - 0.1 };
  const pitch = (nest.u1 - nest.u0) / 3;
  for (let r = 0; r < 2; r++) {
    for (let c = 0; c < 3; c++) {
      const u = nest.u0 + pitch * (c + 0.5);
      const by = BOARD_Y + 0.33 + r * 0.56;
      box(pitch * 0.86, 0.48, 0.06, u, by, 0.02, 'loftTrim');
      box(pitch * 0.56, 0.32, 0.05, u, by - 0.02, 0.04, 'loftDark');
    }
  }
  box(nest.u1 - nest.u0 + 0.06, 0.07, BOARD_OUT, (nest.u0 + nest.u1) / 2, BOARD_Y, BOARD_OUT / 2 + 0.01, 'loftTrim');

  // The roof: a tin sheet with a hand's overhang all round, and its ribs running down the slope.
  const slope = Math.atan2(FRONT_H - BACK_H, DEPTH);
  const len = Math.hypot(DEPTH, FRONT_H - BACK_H) + 0.3;
  const roof = (bw, h, u, lift, name) => {
    const g = new THREE.BoxGeometry(bw, h, len);
    g.translate(0, lift, 0);
    g.rotateX(-slope);
    g.translate(u, LEG + (FRONT_H + BACK_H) / 2 + ROOF_T / 2, -DEPTH / 2);
    parts.push(bakeColor(g, color(name)));
  };
  roof(w + 0.3, ROOF_T, 0, 0, 'loftTin');
  const ribs = Math.round(w / 0.42);
  for (let i = 0; i <= ribs; i++) roof(0.08, 0.06, -w / 2 + (w * i) / ribs, ROOF_T / 2 + 0.02, 'loftTinRib');

  for (const g of parts) {
    g.rotateY(at.yaw);
    g.translate(at.x, y, at.z);
    stampEntry(g, anchor.x, anchor.z, anchor.rand);
  }
  const mesh = new THREE.Mesh(mergeGeometries(parts, false), propMaterial());
  parts.forEach((p) => p.dispose());
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.name = 'pigeon-loft';
  return { site, mesh };
}
