import * as THREE from 'three';
import { jitterColor } from '../../palette.js';
import { PAINT_Y, box, span, wordParts } from '../roadside.js';
import { treeParts } from '../props.js';
import {
  B, HANZI_COUNT, ball, c, col, facade, glowOf, hanzi, lantern, lanternString, loft, pent, post,
  shopfront, stackSign, startKit, steam, tileRoof, tint, windowRow,
} from './chinatown-parts.js';
import {
  createDimSumPalace, createDragonSquare, createHerbArcade, createNightMarket, createPagoda, createTeaGarden,
} from './chinatown-marks.js';

// Chinatown: the metro's densest, reddest, most lit neighbourhood (README.md is the contract).
//
// What makes it read from the game's fixed high diagonal is not detail, it is three silhouettes
// nothing else in the city has: the **upturned tile roof** (`tileRoof`), the **stacked vertical
// sign** standing off a façade (`stackSign`), and the **red lantern** on a string. Every piece
// here is built out of those, on narrow lots, in soot-warm brick and old plaster rather than
// clean primaries: gritty and warm, lit hard at night.
//
// The fillers are four different answers to "what is an ordinary Chinatown block", for choosing
// between (`?hoodlook=chinatown:<id>`), not four skins of one. The landmarks are in
// chinatown-marks.js, the helpers in chinatown-parts.js, the colours in chinatown.colors.js.

const WALLS = ['brickRed', 'brickDark', 'brickBrown', 'plasterCream', 'plasterOchre', 'plasterTeal', 'plasterRose', 'plasterGrey'];
const AWNINGS = ['awningRed', 'awningGreen', 'awningYellow', 'awningBlue'];
const TILES = ['tileGreen', 'tileGreen', 'tileGrey', 'tileGold', 'tileBlue'];
const G = 2.5;                    // a ground-floor shop's height
const FLOOR = 1.8;                // an upper floor
const MARGIN = 0.9;               // pavement left walkable round a filler (README)

/** Cut [a, b] into `n` runs of uneven width, none under `min`. */
function cuts(rng, a, b, n, min) {
  const w = Array.from({ length: n }, () => rng.range(1, 1.6));
  const sum = w.reduce((s, v) => s + v, 0);
  const spare = b - a - n * min;
  let at = a;
  return w.map((v) => { const from = at; at += min + (spare * v) / sum; return [from, at]; });
}

/** A flat roof: a deck that is not the wall's colour, a parapet, and something standing on it. */
function flatRoof(k, rng, x0, x1, z0, z1, y, wall, clutter = true) {
  const { parts } = k;
  const rim = wall.clone().multiplyScalar(0.8);
  parts.push(span(x0 + 0.16, x1 - 0.16, y, y + 0.06, z0 + 0.16, z1 - 0.16, c(rng.chance(0.5) ? 'flatRoof' : 'flatRoofLight')));
  parts.push(span(x0, x1, y, y + 0.32, z1 - 0.16, z1, rim), span(x0, x1, y, y + 0.32, z0, z0 + 0.16, rim));
  parts.push(span(x0, x0 + 0.16, y, y + 0.32, z0 + 0.16, z1 - 0.16, rim), span(x1 - 0.16, x1, y, y + 0.32, z0 + 0.16, z1 - 0.16, rim));
  if (!clutter) return;
  const tx = rng.range(x0 + 0.8, x1 - 0.8);
  const tz = rng.range(z0 + 0.8, z1 - 1.2);
  if (rng.chance(0.55)) {
    // A water tank on legs: the one rooftop thing that says "old city" from this far up.
    for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) parts.push(box(0.08, 0.5, 0.08, tx + sx * 0.3, y + 0.06, tz + sz * 0.3, c('iron')));
    parts.push(post(tx, tz, y + 0.56, 0.85, 0.5, c('tank'), 8), post(tx, tz, y + 1.41, 0.28, 0.52, c('timberDark'), 8, 0.05));
  } else {
    parts.push(box(0.7, 0.45, 0.55, tx, y + 0.06, tz, c('plasterGrey')), box(0.5, 0.06, 0.4, tx, y + 0.51, tz, c('iron')));
  }
}

/**
 * One shophouse on a lot. `face` is the visible axis its shop opens to; `side` says its other
 * visible wall is exposed too and gets windows. Returns nothing: it fills `k`.
 */
function shophouse(k, rng, { x0, x1, z0, z1, face, floors, side = false, blade = true, roof = null, lap = 0 }) {
  const { parts, glow } = k;
  const h = G + 0.55 + floors * FLOOR;
  const wall = jitterColor(col(rng.pick(WALLS)), rng, { l: 0.04, s: 0.03 });
  const z = face === 'z';
  const fc = facade(face, z ? z1 : x1);
  const [u0, u1] = z ? [x0, x1] : [z0, z1];
  // `lap` runs the body a little into the next house, so the two party walls are not one plane.
  // The lap stops 0.05 short of the top: two neighbours with the same number of floors are the same
  // height, and a lap that reached the roofline laid 0.025 of this body's top on the next one's
  // (15 rows in 150, wherever the next roof stood back from that edge). And 0.35 short of the front,
  // more than two fronts in a row can differ by, so its end is always inside the next house.
  parts.push(span(x0, x1, B - 0.03, B + h, z0, z1, wall));
  if (lap) parts.push(span(x1, x1 + lap, B - 0.03, B + h - 0.05, z0, z1 - 0.35, wall));

  shopfront(parts, glow, fc, u0 + 0.18, u1 - 0.18, G - 0.25, rng);
  // Over the shop: a tile eave or a striped awning, and the shop's name above that, where the
  // camera (33 degrees up) can read it: under the eave it would be in the eave's own shadow.
  if (rng.chance(0.5)) {
    const tile = rng.pick(TILES);
    // Frontage to frontage and no wider: every tile eave has one pitch off one line, so two
    // neighbours that overhung their party wall laid 0.08 of tiles in each other's plane.
    parts.push(...pent(fc, u0, u1, B + G, 0.9, 0.42, (s, t) => c(t < 0.5 ? tile : `${tile}Dark`), c('gold')));
  } else {
    const cloth = rng.pick(AWNINGS);
    parts.push(...pent(fc, u0 + 0.1, u1 - 0.1, B + G, 0.95, 0.4, (s) => c(Math.floor(s * 6) % 2 ? 'awningCream' : cloth), c(cloth), 6));
  }
  const bandInk = rng.pick(['gold', 'gold', 'goodsWhite']);
  const band = rng.pick(['lacquerDark', 'railGreen', 'signBoard', 'royalBlue']);
  const um = (u0 + u1) / 2;
  const bw = Math.min(u1 - u0 - 0.5, 2.3);
  parts.push(fc.slab(um - bw / 2, um + bw / 2, B + G + 0.1, B + G + 0.72, 0, 0.09, c(band)));
  const chars = bw > 1.9 ? 3 : 2;
  const start = rng.int(0, HANZI_COUNT - 1);
  for (let n = 0; n < chars; n++) {
    parts.push(...fc.put(hanzi(start + n * 7, 0.085, 0.04, c(bandInk)), um + (n - (chars - 1) / 2) * 0.62 * (z ? 1 : -1), B + G + 0.41, 0.09));
  }

  // Upper floors. The blade sign takes the last 0.5 of the frontage on the camera's side.
  const shutter = rng.chance(0.6) ? rng.pick(['railGreen', 'lacquerDark', 'timberDark']) : null;
  const wide = u1 - u0 > 3.1;
  for (let f = 0; f < floors; f++) {
    const y = B + G + 1.05 + f * FLOOR;
    windowRow(parts, glow, fc, u0 + 0.3, u1 - 0.3, y, rng, { n: wide ? 2 : 1, w: wide ? 0.7 : 0.85, shutter });
    if (f === 0 && floors > 1 && rng.chance(0.45)) {
      // A shallow iron balcony across the first floor.
      parts.push(fc.slab(u0 + 0.15, u1 - 0.15, y - 0.2, y - 0.1, 0, 0.5, c('iron')));
      parts.push(fc.slab(u0 + 0.15, u1 - 0.15, y + 0.3, y + 0.38, 0.44, 0.5, c('railGreen')));
      for (let n = 0; n <= 4; n++) {
        const u = u0 + 0.18 + ((u1 - u0 - 0.36) * n) / 4;
        parts.push(fc.slab(u - 0.03, u + 0.03, y - 0.1, y + 0.3, 0.44, 0.5, c('railGreen')));
      }
    }
  }
  if (side) {
    const sf = facade(fc.other(), z ? x1 : z1);
    const [s0, s1] = z ? [z0, z1] : [x0, x1];
    for (let f = 0; f < floors; f++) {
      windowRow(parts, glow, sf, s0 + 0.5, s1 - 0.5, B + G + 1.05 + f * FLOOR, rng, { n: Math.max(1, Math.round((s1 - s0) / 1.9)), shutter });
    }
    parts.push(sf.slab(s0, s1, B + G + 0.05, B + G + 0.17, 0, 0.07, c('stone')));
  }
  if (blade && floors > 0) {
    // The stacked sign, standing off the front so its board faces the *other* visible axis.
    const n = Math.min(4, 1 + floors * 2);
    const bf = facade(fc.other(), (z ? x1 : z1) - 0.34);
    const sh = stackSign(parts, glow, bf, fc.F + 0.62, B + G + 0.95 + (n * 0.93 + 0.2) / 2, 0, n, rng, {
      board: rng.pick(['signBoard', 'signBoard', 'lacquerDark', 'royalBlue']),
    });
    for (const yy of [B + G + 1.1, B + G + 0.8 + sh]) parts.push(bf.slab(fc.F, fc.F + 0.1, yy, yy + 0.06, 0.04, 0.1, c('iron')));
  }
  // A lantern either side of the door.
  for (const u of [u0 + 0.22, u1 - 0.22]) glow.push(ball(...fc.at(u, B + G - 0.75, 0.22), 0.17, c('lanternGlow'), 0.86, 6, 4));

  const kind = roof ?? rng.pick(['tile', 'tile', 'flat', 'step']);
  if (kind === 'tile') {
    parts.push(...tileRoof(x0 - 0.22, x1 + 0.22, z0 - 0.22, z1 + 0.22, B + h, {
      rise: rng.range(0.9, 1.4), flick: rng.range(0.3, 0.5), tile: rng.pick(TILES),
    }));
  } else {
    flatRoof(k, rng, x0, x1, z0, z1, B + h, wall);
    if (kind === 'step') {
      // The stepped pediment over the front, with a gold roundel.
      const trim = wall.clone().multiplyScalar(0.88);
      parts.push(fc.slab(um - (u1 - u0) * 0.36, um + (u1 - u0) * 0.36, B + h + 0.32, B + h + 0.72, -0.16, 0, trim));
      parts.push(fc.slab(um - (u1 - u0) * 0.2, um + (u1 - u0) * 0.2, B + h + 0.72, B + h + 1.08, -0.16, 0, trim));
      parts.push(...fc.put(hanzi(start + 3, 0.09, 0.04, c('gold')), um, B + h + 0.56, 0));
    }
  }
  return h;
}

// --- Filler 1: the shophouse row -------------------------------------------------------------
// Two rows of narrow shophouses back to back: the front row opens to +Z, the back row is taller so
// its top floors and roofs stand over the front one, and its last house opens to +X.
function createShophouses(block, rng) {
  const k = startKit(block, 'chinatown-shophouses');
  const { W, D } = k;
  const mid = D - MARGIN - rng.range(4.6, 5.4);
  cuts(rng, MARGIN, W - MARGIN, rng.int(3, 4), 2.4).forEach(([a, b], i, all) => {
    shophouse(k, rng, {
      x0: a, x1: b, z0: mid, z1: D - MARGIN - rng.range(0, 0.3), face: 'z',
      floors: rng.int(1, 2), side: i === all.length - 1, lap: i === all.length - 1 ? 0 : 0.025,
    });
  });
  const back = cuts(rng, MARGIN, W - MARGIN, rng.int(2, 3), 3.2);
  back.forEach(([a, b], i) => {
    const last = i === back.length - 1;
    shophouse(k, rng, {
      x0: a, x1: last ? b - rng.range(0, 0.3) : b, z0: MARGIN, z1: mid - 0.5 - i * 0.07, face: last ? 'x' : 'z',
      floors: rng.chance(0.3) ? 3 : 2, side: true, blade: last, lap: last ? 0 : 0.025,
    });
  });
  // One string of lanterns the length of the front row, over the pavement.
  lanternString(k.parts, k.glow, [MARGIN + 0.2, B + G + 1.25, D - MARGIN + 0.55], [W - MARGIN - 0.2, B + G + 1.25, D - MARGIN + 0.55], { n: 9, sag: 0.3, r: 0.19, colours: ['lanternGlow', 'lanternGlow', 'lanternGold'] });
  return k.finish();
}

// --- Filler 2: the market block --------------------------------------------------------------
// Two low halls with a covered lane between them, running the block's length along X. From the
// camera the lane is its roof of mismatched tarps and its lit mouth on the +X side; the front
// hall's +Z side is a run of open stalls with crates out on the pavement.
function createMarketBlock(block, rng) {
  const k = startKit(block, 'chinatown-market');
  const { W, D, parts, glow } = k;
  const laneW = 2.8;
  const z0 = MARGIN; const z3 = D - MARGIN - 0.5;
  const z1 = z0 + rng.range(3.6, 4.2);
  const z2 = z1 + laneW;
  const hBack = rng.range(3.9, 4.6);
  const hFront = rng.range(3.0, 3.5);
  const xa = MARGIN; const xb = W - MARGIN;
  const wallA = jitterColor(col(rng.pick(['brickDark', 'sootGrey', 'brickBrown'])), rng, { l: 0.03 });
  const wallB = jitterColor(col(rng.pick(['plasterGrey', 'plasterCream', 'plasterTeal'])), rng, { l: 0.03 });
  parts.push(span(xa, xb, B - 0.03, B + hBack, z0, z1, wallA), span(xa, xb, B - 0.03, B + hFront, z2, z3, wallB));
  flatRoof(k, rng, xa, xb, z0, z1, B + hBack, wallA);
  flatRoof(k, rng, xa, xb, z2, z3, B + hFront, wallB, false);
  // A roof monitor along the back hall, glazed toward the camera.
  parts.push(span(xa + 1.2, xb - 1.2, B + hBack + 0.06, B + hBack + 0.8, z0 + 1.0, z1 - 1.3, c('sootGrey')));
  parts.push(span(xa + 1.0, xb - 1.0, B + hBack + 0.8, B + hBack + 0.92, z0 + 0.8, z1 - 1.1, c('tileGreyDark')));
  glow.push(span(xa + 1.5, xb - 1.5, B + hBack + 0.22, B + hBack + 0.66, z1 - 1.3, z1 - 1.27, c('shopGlow')));

  // The lane's roof: tarps, each its own colour and tilt, lapping one another along the lane.
  const tarps = Math.round((xb - xa) / 1.7);
  const cloths = [...AWNINGS, 'awningCream', 'awningRed'];
  const ly = B + hFront + 0.45;
  for (let n = 0; n < tarps; n++) {
    const a = xa + ((xb - xa) * n) / tarps;
    const b = a + (xb - xa) / tarps + 0.12;
    const cloth = c(cloths[(n + rng.int(0, 2)) % cloths.length]);
    const tip = rng.range(-0.22, 0.22);
    const lift = rng.range(0, 0.25);
    parts.push(loft((s, t, o) => o.set(a + (b - a) * s, ly + lift + tip * (t - 0.5) + 0.32 * Math.sin(Math.PI * t) + s * 0.06, z1 - 0.15 + (laneW + 0.3) * t),
      1, 4, (s, t) => (Math.floor(t * 4) % 2 ? cloth : col('awningCream').lerp(new THREE.Color(cloth), 0.75))));
  }
  // The lane's mouth on +X: a red beam on two posts, the market's name, lanterns under it.
  const mx = xb + 0.06;
  parts.push(span(xb - 0.3, mx + 0.12, B + 2.9, B + 3.55, z1 - 0.2, z2 + 0.2, c('lacquerRed')));
  parts.push(...tileRoof(xb - 0.75, mx + 0.6, z1 - 0.6, z2 + 0.6, B + 3.55, { rise: 0.55, flick: 0.35, run: 0.6, tile: 'tileGreen' }));
  const mf = facade('x', mx + 0.12);
  const zc = (z1 + z2) / 2;
  for (let n = 0; n < 3; n++) glow.push(...mf.put(hanzi(n * 5 + rng.int(0, 4), 0.095, 0.04, c('lanternGold')), zc - (n - 1) * 0.72, B + 3.22, 0));
  for (const zz of [z1 + 0.5, zc, z2 - 0.5]) lantern(parts, glow, mx + 0.25, B + 2.5, zz, 0.3);
  // Inside the mouth: dark, with the first stalls' lamps showing.
  parts.push(span(xb - 1.2, xb - 1.16, B, B + 2.9, z1, z2, c('signBoard')));
  for (const [zz, yy] of [[z1 + 0.5, 1.5], [z2 - 0.5, 1.2], [zc, 2.2]]) glow.push(ball(xb - 0.8, B + yy, zz, 0.2, c('lanternGold'), 0.86, 6, 4));
  // The halls' +X ends: a roller door and a window on the back one, a shop on the front one.
  const ef = facade('x', xb);
  parts.push(ef.slab(z0 + 0.6, z0 + 2.5, B, B + 2.5, 0, 0.05, c('tileGreyDark')));
  for (let n = 0; n < 5; n++) parts.push(ef.slab(z0 + 0.6, z0 + 2.5, B + 0.3 + n * 0.5, B + 0.36 + n * 0.5, 0.05, 0.08, c('iron')));
  windowRow(parts, glow, ef, z0 + 0.3, z1 - 0.3, B + 3.0, rng, { n: 3, w: 0.6, h: 0.6, lit: 0.6, sill: null });
  shopfront(parts, glow, ef, z2 + 0.3, z3 - 0.3, 2.1, rng);
  parts.push(...pent(ef, z2 + 0.2, z3 - 0.2, B + 2.6, 0.9, 0.4, (s) => c(Math.floor(s * 5) % 2 ? 'awningCream' : 'awningGreen'), c('awningGreen'), 5));
  // Skylights and a vent along the front hall's roof.
  for (let n = 0; n < 3; n++) {
    const sx = xa + 1.6 + ((xb - xa - 3.2) * n) / 2;
    parts.push(box(1.3, 0.3, 0.9, sx, B + hFront + 0.06, z2 + 1.2, c('sootGrey')));
    glow.push(box(1.1, 0.04, 0.7, sx, B + hFront + 0.36, z2 + 1.2, c('shopGlow')));
  }

  // The stalls along the front hall's +Z side.
  const fc = facade('z', z3);
  const bays = cuts(rng, xa + 0.2, xb - 0.2, rng.int(3, 4), 2.3);
  const goods = ['goodsOrange', 'goodsGreen', 'goodsRed', 'goodsPurple', 'goodsWhite'];
  bays.forEach(([a, b], i) => {
    parts.push(fc.slab(a + 0.1, b - 0.1, B, B + 2.2, 0, 0.04, c('signBoard')));
    glow.push(fc.slab(a + 0.3, b - 0.3, B + 1.0, B + 2.0, 0.04, 0.06, c('shopGlow')));
    const cloth = cloths[(i * 2 + rng.int(0, 1)) % 4];
    parts.push(...pent(fc, a + 0.05, b - 0.05, B + 2.55, 1.1, 0.5, (s) => c(Math.floor(s * 5) % 2 ? 'awningCream' : cloth), c(cloth), 5));
    // Crates of produce, tipped toward the street.
    const n = Math.floor((b - a - 0.4) / 0.62);
    for (let q = 0; q < n; q++) {
      const u = a + 0.5 + q * 0.62;
      parts.push(fc.slab(u - 0.27, u + 0.27, B, B + 0.42, 0.06, 0.6, c('crate')));
      parts.push(fc.slab(u - 0.22, u + 0.22, B + 0.42, B + 0.52, 0.1, 0.56, c(rng.pick(goods))));
    }
    lantern(parts, glow, a + 0.12, B + 1.75, z3 + 1.0, 0.2);
  });
  // The hall's own sign: a long board on the front hall's roof edge.
  const board = Math.min(xb - xa - 2, 6.4);
  const bx = (xa + xb) / 2;
  parts.push(span(bx - board / 2, bx + board / 2, B + hFront + 0.32, B + hFront + 1.3, z3 - 0.5, z3 - 0.34, c('lacquerDark')));
  for (const s of [-1, 0, 1]) parts.push(box(0.1, 1.0, 0.1, bx + s * (board / 2 - 0.3), B + hFront + 0.3, z3 - 0.62, c('iron')));
  const chars = 5;
  const sf = facade('z', z3 - 0.34);
  for (let n = 0; n < chars; n++) glow.push(...sf.put(hanzi(n * 5 + rng.int(0, 4), 0.125, 0.05, c(rng.pick(['neonYellow', 'lanternGold']))), bx + (n - 2) * (board / chars), B + hFront + 0.81, 0));
  lanternString(parts, glow, [xa + 0.5, ly + 0.9, z2 + 0.1], [xb - 0.3, ly + 0.9, z2 + 0.1], { n: 9, sag: 0.25, r: 0.19, colours: ['lanternGlow', 'lanternGold'] });
  k.anchors.lane = { x0: k.x0 + xa, x1: k.x0 + xb, z: k.z0 + zc, w: laneW };
  return k.finish();
}

// --- Filler 3: the tong buildings ------------------------------------------------------------
// Association halls: tall narrow brick fronts with a recessed, railed balcony on every floor and a
// temple roof on top, a flagpole, a fire escape down the exposed side. The balconies are the look.
function tong(k, rng, x0, x1, z0, z1, floors, side) {
  const { parts, glow } = k;
  const F = 2.2;
  const h = G + 0.4 + floors * F;
  const wall = jitterColor(col(rng.pick(['brickRed', 'brickDark', 'brickBrown', 'plasterOchre'])), rng, { l: 0.03 });
  const rail = rng.pick(['railGreen', 'lacquerRed', 'gold']);
  const fc = facade('z', z1);
  parts.push(span(x0, x1, B - 0.03, B + h, z0, z1, wall));
  // Ground floor: a stone base, a double door between two columns, a plaque.
  const um = (x0 + x1) / 2;
  parts.push(fc.slab(x0, x1, B, B + 0.5, 0, 0.08, c('stoneDark')));
  parts.push(fc.slab(um - 0.75, um + 0.75, B, B + 2.0, 0, 0.1, c('timberDark')));
  parts.push(fc.slab(um - 0.6, um + 0.6, B, B + 1.85, 0.1, 0.14, c('doorRed')));
  for (const s of [-1, 1]) {
    parts.push(post(um + s * 1.05, z1 + 0.22, B, G + 0.1, 0.16, c('lacquerRed')));
    glow.push(fc.slab(um + s * 1.9 - 0.4, um + s * 1.9 + 0.4, B + 0.9, B + 1.9, 0, 0.05, c('shopGlow')));
    lantern(parts, glow, um + s * 1.05, B + G - 0.55, z1 + 0.62, 0.3);
  }
  parts.push(fc.slab(um - 1.3, um + 1.3, B + G + 0.02, B + G + 0.3, 0, 0.5, c('stone')));
  parts.push(fc.slab(um - 0.9, um + 0.9, B + 2.02, B + 2.5, 0.02, 0.16, c('railGreen')));
  for (let n = 0; n < 3; n++) parts.push(...fc.put(hanzi(n * 4 + rng.int(0, 3), 0.075, 0.04, c('gold')), um + (n - 1) * 0.52, B + 2.26, 0.16));
  // Each floor: a dark recess the width of the front, a slab, a railing, columns, lit doors behind.
  for (let f = 0; f < floors; f++) {
    const y = B + G + 0.4 + f * F;
    parts.push(fc.slab(x0 + 0.35, x1 - 0.35, y + 0.08, y + F - 0.35, 0, 0.04, c('signBoard')));
    const n = Math.max(2, Math.round((x1 - x0 - 1) / 1.25));
    for (let q = 0; q < n; q++) {
      const u = x0 + 0.6 + ((x1 - x0 - 1.2) * (q + 0.5)) / n;
      (rng.chance(0.55) ? glow : parts).push(fc.slab(u - 0.36, u + 0.36, y + 0.12, y + F - 0.55, 0.04, 0.07, rng.chance(0.5) ? c('shopGlow') : c('paneDark')));
    }
    parts.push(fc.slab(x0 + 0.2, x1 - 0.2, y - 0.06, y + 0.08, 0, 0.62, c('stone')));
    parts.push(fc.slab(x0 + 0.2, x1 - 0.2, y + 0.55, y + 0.66, 0.52, 0.62, c(rail)));
    parts.push(fc.slab(x0 + 0.2, x1 - 0.2, y + 0.2, y + 0.42, 0.55, 0.6, c(rail)));
    for (const u of [x0 + 0.3, um, x1 - 0.3]) parts.push(post(u, z1 + 0.5, y + 0.08, F - 0.14, 0.09, c('lacquerRed'), 6));
    if (f === floors - 1) lanternString(parts, glow, [x0 + 0.4, y + F - 0.3, z1 + 0.62], [x1 - 0.4, y + F - 0.3, z1 + 0.62], { n: 5, sag: 0.12, r: 0.16 });
  }
  // The crown: a temple roof on a red frieze, and a flag.
  parts.push(span(x0 - 0.05, x1 + 0.05, B + h, B + h + 0.3, z0 - 0.05, z1 + 0.67, c('lacquerDark')));
  parts.push(...tileRoof(x0 - 0.5, x1 + 0.5, z0 - 0.4, z1 + 1.1, B + h + 0.3, { rise: rng.range(1.3, 1.8), flick: 0.6, tile: rng.pick(['tileGreen', 'tileGold', 'tileBlue']) }));
  if (side) {
    // The fire escape down the +X wall: landings and a zigzag of stairs, in black iron.
    const sf = facade('x', x1);
    const zc = (z0 + z1) / 2;
    for (let f = 0; f < floors; f++) {
      const y = B + G + 0.4 + f * F;
      windowRow(parts, glow, sf, z0 + 0.5, z1 - 0.5, y + 0.45, rng, { n: 3, w: 0.6, h: 1.0 });
      parts.push(sf.slab(zc - 1.3, zc + 1.3, y + 0.25, y + 0.33, 0, 0.5, c('iron')));
      parts.push(sf.slab(zc - 1.3, zc + 1.3, y + 0.85, y + 0.91, 0.44, 0.5, c('iron')));
      const dir = f % 2 ? -1 : 1;
      if (f > 0) {
        parts.push(loft((s, t, o) => o.set(x1 + 0.3 + 0.2 * t, y + 0.3 - s * F, zc + dir * (1.1 - 2.2 * s)), 1, 1, () => c('iron'), new THREE.Vector3(0, 1, dir * 0.4)));
        parts.push(loft((s, t, o) => o.set(x1 + 0.5, y + 0.3 - s * F + 0.16 * t, zc + dir * (1.1 - 2.2 * s)), 1, 1, () => c('iron'), sf.out));
      }
    }
  }
  return h;
}

function createTongBlock(block, rng) {
  const k = startKit(block, 'chinatown-tong');
  const { W, D, parts, glow } = k;
  const zf = D - MARGIN - 0.9;
  const n = rng.int(2, 3);
  const lots = cuts(rng, MARGIN, W - MARGIN, n, 3.3);
  lots.forEach(([a, b], i) => {
    const gap = i < n - 1 ? 0.25 : 0;
    const flag = tong(k, rng, a, b - gap, zf - rng.range(5.6, 6.6), zf - rng.range(0, 0.25), rng.chance(0.35) ? 3 : 2, i === n - 1);
    if (rng.chance(0.7)) {
      const fx = a + 0.5; const fz = zf - 3;
      parts.push(post(fx, fz, B + flag + 1.2, 2.4, 0.05, c('iron'), 5));
      parts.push(span(fx + 0.04, fx + 0.9, B + flag + 2.95, B + flag + 3.5, fz - 0.02, fz + 0.02, c(rng.pick(['bannerRed', 'awningYellow']))));
    }
  });
  // Behind them, low back-lot buildings with plain tile roofs, so the block is full to its edge.
  cuts(rng, MARGIN, W - MARGIN, 3, 2.6).forEach(([a, b], i, all) => {
    const z1 = zf - 6.9;
    const wall = jitterColor(col(rng.pick(['sootGrey', 'brickDark', 'plasterGrey'])), rng, { l: 0.03 });
    const h = rng.range(2.6, 3.8);
    parts.push(span(a, b - 0.05, B - 0.03, B + h, MARGIN, z1, wall));
    parts.push(...tileRoof(a - 0.15, b + 0.1, MARGIN - 0.15, z1 + 0.15, B + h, { rise: 0.8, flick: 0.25, tile: 'tileGrey' }));
    if (i === all.length - 1) windowRow(parts, glow, facade('x', b - 0.05), MARGIN + 0.4, z1 - 0.4, B + 1.1, rng, { n: 2 });
  });
  return k.finish();
}

// --- Filler 4: the neon block ----------------------------------------------------------------
// One fat restaurant building wearing more sign than wall: lit boards on a roof gantry, words down
// both visible faces, a band of window the length of the block. The dark boards are the point: the
// neon is unlit paint, so it reads at noon too.
const WORDS = ['DIM SUM', 'RAMEN', 'WONTON', 'HOT POT', 'DRAGON', 'GARDEN', 'CANTON', 'SHANGHAI', 'TEA', 'EAT', 'OPEN', 'MING', 'HUNAN'];
const NEON = ['neonPink', 'neonCyan', 'neonYellow', 'neonGreen', 'neonRed'];
const BOWL = ['.X.X.X.', '..X.X..', '.X.X.X.', 'XXXXXXX', 'X.....X', '.XXXXX.', '..XXX..'];
const FISH = ['.........', '..XXX...X', '.XXXXX.XX', 'XX.XXXXX.', '.XXXXX.XX', '..XXX...X', '.........'];

/** A word in lights on a face (spaces allowed), shrunk to fit `maxW`. */
function neonWord(glow, fc, word, u, y, d, colour, pixel, maxW = 99) {
  const measure = (px) => word.split(' ').map((bit) => {
    const geos = wordParts(bit, 0.06, c(colour), px);
    let lo = Infinity; let hi = -Infinity;
    for (const g of geos) { g.computeBoundingBox(); lo = Math.min(lo, g.boundingBox.min.x); hi = Math.max(hi, g.boundingBox.max.x); }
    return { geos, w: hi - lo };
  });
  const total = (bits, px) => bits.reduce((s, v) => s + v.w, 0) + (bits.length - 1) * px * 2.5;
  let px = pixel;
  let bits = measure(px);
  if (total(bits, px) > maxW) {
    bits.forEach((bit) => bit.geos.forEach((g) => g.dispose()));
    px *= maxW / total(bits, px);
    bits = measure(px);
  }
  let at = -total(bits, px) / 2;
  for (const bit of bits) {
    glow.push(...fc.put(bit.geos, u + (at + bit.w / 2) * (fc.axis === 'z' ? 1 : -1), y, d));
    at += bit.w + px * 2.5;
  }
}

function createNeonBlock(block, rng) {
  const k = startKit(block, 'chinatown-neon');
  const { W, D, parts, glow } = k;
  const x0 = MARGIN + 0.3; const x1 = W - MARGIN - 0.3; const z0 = MARGIN + 0.3; const z1 = D - MARGIN - 0.3;
  const h = rng.range(4.6, 5.6);
  const wall = jitterColor(col(rng.pick(['sootGrey', 'brickDark', 'plasterTeal', 'brickBrown'])), rng, { l: 0.03 });
  parts.push(span(x0, x1, B - 0.03, B + h, z0, z1, wall));
  flatRoof(k, rng, x0, x1, z0, z1, B + h, wall);
  const words = [...WORDS].sort(() => rng.next() - 0.5);
  const ink = [...NEON].sort(() => rng.next() - 0.5);
  [facade('z', z1), facade('x', x1)].forEach((fc, fi) => {
    const [u0, u1] = fi === 0 ? [x0, x1] : [z0, z1];
    const um = (u0 + u1) / 2;
    // Street level: a lit window the length of the face under a red canopy, doors, columns.
    parts.push(fc.slab(u0 + 0.2, u1 - 0.2, B, B + 2.3, 0, 0.05, c('timberDark')));
    glow.push(fc.slab(u0 + 0.5, um - 0.7, B + 0.5, B + 2.0, 0.05, 0.08, c('shopGlow')), fc.slab(um + 0.7, u1 - 0.5, B + 0.5, B + 2.0, 0.05, 0.08, c('shopGlow')));
    parts.push(fc.slab(um - 0.55, um + 0.55, B, B + 2.05, 0.05, 0.1, c('doorRed')));
    parts.push(fc.slab(u0, u1, B + 2.3, B + 2.62, 0, 0.95, c('lacquerRed')), fc.slab(u0, u1, B + 2.2, B + 2.3, 0.85, 0.95, c('gold')));
    for (let n = 0; n <= 4; n++) { const [px, , pz] = fc.at(u0 + 0.25 + ((u1 - u0 - 0.5) * n) / 4, 0, 0.8); parts.push(post(px, pz, B, 2.3, 0.11, c('lacquerRed'), 6)); }
    for (let n = 0; n < 8; n++) glow.push(ball(...fc.at(u0 + 0.6 + ((u1 - u0 - 1.2) * n) / 7, B + 2.02, 0.9), 0.16, c(n % 2 ? 'lanternGold' : 'lanternGlow'), 0.86, 6, 4));
    // The wall above: a dark board with a word, a picture in lights beside it, a stacked sign.
    const by = B + 2.95;
    parts.push(fc.slab(u0 + 0.3, u1 - 2.9, by, B + h - 0.25, 0, 0.1, c('signBoard')));
    const bw = u1 - 2.9 - u0 - 0.3;
    neonWord(glow, fc, words[fi], (u0 + 0.3 + u1 - 2.9) / 2, by + (B + h - 0.25 - by) / 2, 0.1, ink[fi], 0.3, bw - 0.6);
    for (const [ya, yb] of [[by + 0.12, by + 0.2], [B + h - 0.45, B + h - 0.37]]) glow.push(fc.slab(u0 + 0.45, u1 - 3.05, ya, yb, 0.1, 0.14, c(ink[(fi + 2) % 5])));
    const pic = fi === 0 ? BOWL : FISH;
    parts.push(fc.slab(u1 - 2.6, u1 - 0.3, by, B + h - 0.25, 0, 0.1, c('signBoard')));
    glow.push(...fc.put(pixels7(pic, 0.24, c(ink[(fi + 3) % 5])), u1 - 1.45, by + (B + h - 0.25 - by) / 2, 0.1));
  });
  // The corner blade, on the camera's corner: the tallest sign on the block, lit on both faces.
  // A square pylon, so both faces are a board and neither sign cuts through the other.
  const py = B + h + 0.3;
  parts.push(span(x1 + 0.1, x1 + 1.3, py - 3.3, py + 3.3, z1 + 0.1, z1 + 1.3, c('signBoard')));
  parts.push(span(x1 - 0.1, x1 + 0.2, py - 2.6, py - 2.4, z1 - 0.1, z1 + 0.2, c('iron')), span(x1 - 0.1, x1 + 0.2, py + 0.9, py + 1.1, z1 - 0.1, z1 + 0.2, c('iron')));
  parts.push(span(x1 + 0.05, x1 + 1.35, py + 3.3, py + 3.45, z1 + 0.05, z1 + 1.35, c('gold')));
  stackSign(parts, glow, facade('z', z1 + 1.3), x1 + 0.7, py, 0, 5, rng, { pixel: 0.2, ink: ink[4], t: 0.03 });
  stackSign(parts, glow, facade('x', x1 + 1.3), z1 + 0.7, py, 0, 5, rng, { pixel: 0.2, ink: ink[3], t: 0.03 });
  // The roof gantry: boards on iron frames, set back so they stand over the façade words.
  const gy = B + h + 0.3;
  const gz = z0 + (z1 - z0) * 0.45;
  parts.push(span(x0 + 0.6, x1 - 2.2, gy + 0.5, gy + 2.5, gz - 0.14, gz, c('signBoard')));
  for (const gx of [x0 + 1, (x0 + x1) / 2 - 0.8, x1 - 2.6]) parts.push(box(0.12, 2.5, 0.12, gx, gy, gz - 0.2, c('iron')), box(0.1, 0.1, 1.5, gx, gy + 1.5, gz - 0.9, c('iron')));
  const gf = facade('z', gz);
  neonWord(glow, gf, words[2], (x0 + 0.6 + x1 - 2.2) / 2, gy + 1.5, 0, ink[2], 0.36, x1 - x0 - 3.6);
  for (const yy of [gy + 0.62, gy + 2.3]) glow.push(gf.slab(x0 + 0.8, x1 - 2.4, yy, yy + 0.08, 0, 0.04, c(ink[0])));
  const gx = x0 + (x1 - x0) * 0.5;
  parts.push(span(gx, gx + 0.14, gy + 0.5, gy + 2.1, z0 + 0.5, gz - 0.6, c('signBoard')));
  const xf = facade('x', gx + 0.14);
  for (let n = 0; n < 3; n++) glow.push(...xf.put(hanzi(n * 3 + rng.int(0, 5), 0.2, 0.05, c(ink[1])), gz - 1.3 - n * 1.3, gy + 1.3, 0));
  return k.finish();
}

/** A picture in lights: pixel rows as flat boxes facing +Z about the origin. */
function pixels7(rows, pixel, colour) {
  const parts = [];
  rows.forEach((row, ry) => [...row].forEach((cell, rx) => {
    if (cell !== 'X') return;
    const geo = new THREE.BoxGeometry(pixel * 0.86, pixel * 0.86, 0.06);
    geo.translate((rx + 0.5 - row.length / 2) * pixel, (rows.length / 2 - ry - 0.5) * pixel, 0.03);
    parts.push(tint(geo, colour));
  }));
  return parts;
}

// --- Landmark: the paifang gate --------------------------------------------------------------
// The gate stands across a lane cut through its block along Z: four red columns, three bays, three
// green roofs with the middle one raised, the name in gold on blue. The lane is open kerb to kerb
// and the middle bay is LANE_W wide and CLEAR high, so a taxi sent through the block drives under
// the name (`anchors.gate`, `anchors.lane`). Guardian lions stand either side of the lane.
const LANE_W = 5.0;
const GATE_CLEAR = 4.4;

function lion(parts, x, z, flip) {
  const s = c('stone');
  parts.push(box(1.0, 0.7, 1.2, x, B, z, c('stoneDark')), box(1.1, 0.12, 1.3, x, B + 0.7, z, s));
  parts.push(box(0.6, 0.75, 0.8, x, B + 0.82, z - 0.1, s), box(0.66, 0.6, 0.6, x, B + 1.4, z + 0.18, s));
  parts.push(box(0.8, 0.58, 0.36, x, B + 1.5, z - 0.12, c('stoneDark')), box(0.2, 0.55, 0.2, x + flip * 0.22, B + 0.82, z + 0.4, s));
  parts.push(ball(x - flip * 0.2, B + 1.0, z + 0.42, 0.17, c('gold')));
}

function createGate(block, rng) {
  const k = startKit(block, 'chinatown-gate');
  const { W, D, parts, glow } = k;
  const mx = W / 2;
  const gz = D - 2.6;                 // the gate's centreline, back from the +Z kerb
  // The ground: paving either side, and the lane in darker setts with a red runner's border.
  parts.push(span(0.3, W - 0.3, B - 0.04, B, 0.3, D - 0.3, c('paving')));
  parts.push(span(mx - LANE_W / 2, mx + LANE_W / 2, B, PAINT_Y, 0, D, c('pavingDark')));
  for (const s of [-1, 1]) parts.push(span(mx + s * (LANE_W / 2 - 0.2) - 0.08, mx + s * (LANE_W / 2 - 0.2) + 0.08, PAINT_Y, PAINT_Y + 0.012, 0, D, c('pavingRed')));

  // Columns: two at the lane, two at the block's edges, on stone drums.
  const cols = [1.0, mx - LANE_W / 2 - 0.45, mx + LANE_W / 2 + 0.45, W - 1.0];
  const colH = [5.0, 7.9, 7.9, 5.0];
  cols.forEach((x, i) => {
    parts.push(box(1.05, 0.7, 1.05, x, B, gz, c('stone')), box(0.85, 0.22, 0.85, x, B + 0.7, gz, c('stoneDark')));
    parts.push(post(x, gz, B + 0.92, colH[i] - 0.92, 0.34, c('lacquerRed'), 10));
    parts.push(post(x, gz, B + colH[i] - 0.5, 0.5, 0.4, c('gold'), 10));
  });
  // Beams. Side bays: one painted beam and a roof. Middle bay: two beams, the name board between.
  const beam = (xa, xb, y, hh, colour, t = 0.26) => parts.push(span(xa, xb, y, y + hh, gz - t, gz + t, c(colour)));
  for (const [a, b, wl, wr] of [[cols[0], cols[1], 1.0, 0.6], [cols[2], cols[3], 0.6, 1.0]]) {
    // Stopped at the lane column's centre: run on, they shared the middle beams' faces.
    beam(a - (wl > wr ? 0.5 : 0), b + (wr > wl ? 0.5 : 0), B + 4.3, 0.45, 'royalBlue');
    beam(a - (wl > wr ? 0.5 : 0), b + (wr > wl ? 0.5 : 0), B + 4.75, 0.25, 'jade');
    parts.push(...tileRoof(a - wl, b + wr, gz - 1.3, gz + 1.3, B + 5.0, { rise: 1.0, flick: 0.7, tile: 'tileGreen' }));
    lantern(parts, glow, (a + b) / 2, B + 3.7, gz + 0.1, 0.42);
    parts.push(box(0.05, 0.3, 0.05, (a + b) / 2, B + 4.05, gz + 0.1, c('wire')));
  }
  beam(cols[1] - 0.4, cols[2] + 0.4, B + GATE_CLEAR, 0.5, 'jade', 0.3);
  beam(cols[1] - 0.4, cols[2] + 0.4, B + 7.0, 0.55, 'royalBlue', 0.3);
  beam(cols[1] - 0.4, cols[2] + 0.4, B + 7.55, 0.25, 'lacquerRed', 0.3);
  parts.push(...tileRoof(cols[1] - 1.6, cols[2] + 1.6, gz - 1.7, gz + 1.7, B + 7.8, { rise: 1.5, flick: 1.0, tile: 'tileGreen', N: 8 }));
  // The name board, lit: gold on blue with a gold frame, the same on the lane's far side is unseen.
  const fc = facade('z', gz + 0.3);
  parts.push(fc.slab(mx - 2.9, mx + 2.9, B + 5.2, B + 6.7, 0, 0.1, c('royalBlue')));
  parts.push(fc.slab(mx - 3.0, mx + 3.0, B + 5.08, B + 5.2, 0, 0.16, c('gold')), fc.slab(mx - 3.0, mx + 3.0, B + 6.7, B + 6.82, 0, 0.16, c('gold')));
  glow.push(...fc.put(wordParts('CHINATOWN', 0.08, c('lanternGold'), 0.135), mx, B + 5.72, 0.1));
  for (let n = 0; n < 4; n++) parts.push(...fc.put(hanzi(n * 4 + 1, 0.07, 0.05, c('gold')), mx + (n - 1.5) * 0.7, B + 6.4, 0.1));

  for (const s of [-1, 1]) {
    lantern(parts, glow, mx + s * 1.7, B + GATE_CLEAR - 0.45, gz + 0.1, 0.36);
    // The red couplet boards down the lane columns.
    const x = cols[s < 0 ? 1 : 2];
    stackSign(parts, glow, facade('z', gz + 0.36), x, B + 2.7, 0, 3, rng, { pixel: 0.085, board: 'lacquerDark', ink: 'lanternGold', t: 0.06 });
  }
  // Lions at the lane, facing the street; lantern strings back from the gate over the lane.
  lion(parts, cols[1] - 0.2, D - 0.95, 1);
  lion(parts, cols[2] + 0.2, D - 0.95, -1);
  const poles = [[cols[1] - 0.1, 2.2], [cols[2] + 0.1, 2.2]];
  poles.forEach(([x, z]) => {
    parts.push(post(x, z, B, 4.6, 0.09, c('lacquerDark'), 6), ball(x, B + 4.7, z, 0.16, c('gold')));
    lanternString(parts, glow, [x, B + 4.5, z], [x, B + 4.6, gz - 0.3], { n: 7, sag: 0.5, r: 0.21, colours: ['lanternGlow', 'lanternGold', 'lanternGlow'] });
  });
  lanternString(parts, glow, [poles[0][0], B + 4.5, 2.2], [poles[1][0], B + 4.5, 2.2], { n: 5, sag: 0.4, r: 0.21 });
  // The flanks: a tea kiosk and a ginkgo court, low, so the gate owns the block.
  for (const [a, b, tile] of [[0.9, cols[1] - 1.0, 'tileGrey'], [cols[2] + 1.0, W - 0.9, 'tileGold']]) {
    const wall = jitterColor(col(rng.pick(['plasterCream', 'brickRed', 'plasterRose'])), rng, { l: 0.03 });
    parts.push(span(a, b, B - 0.03, B + 2.6, 1.0, 4.4, wall));
    parts.push(...tileRoof(a - 0.3, b + 0.3, 0.7, 4.8, B + 2.6, { rise: 0.9, flick: 0.4, tile }));
    shopfront(parts, glow, facade('z', 4.4), a + 0.15, b - 0.15, 2.0, rng);
    const [tx, tz] = k.w((a + b) / 2 + rng.range(-0.4, 0.4), 7.2);
    k.world.push(...treeParts(tx, tz, rng, { height: rng.range(3.0, 3.8), canopy: c('awningYellow') }));
    parts.push(post((a + b) / 2, 7.2, B, 0.3, 0.75, c('stoneDark'), 8));
  }
  const [wx, wz] = k.w(mx, gz);
  k.anchors.gate = { x: wx, z: wz, w: LANE_W, clear: GATE_CLEAR, axis: 'z' };
  k.anchors.lane = { x: wx, z0: k.z0, z1: k.z0 + D, w: LANE_W };
  return k.finish();
}

// --- Street dressing -------------------------------------------------------------------------
// Lantern strings across the hood's own streets, on gold-topped posts with a red banner each. A
// street is dressed where two of the hood's blocks face each other across it, so the lanterns stop
// at the hood's edge and are how you know you have crossed it. One solid mesh and one lamp mesh.
const STRING_Y = 5.4;             // over a box truck (3 tall) with room for the sag
const MAX_STREET = 14;            // an arterial is 10.67 kerb to kerb; anything wider is not a street

function dress({ blocks, rng }) {
  const parts = [];
  const glow = [];
  const lampPost = (x, z, banner) => {
    parts.push(post(x, z, B, STRING_Y + 0.1, 0.09, c('lacquerDark'), 6, 0.06), post(x, z, B, 0.5, 0.17, c('iron'), 6));
    parts.push(ball(x, B + STRING_Y + 0.22, z, 0.17, c('gold')));
    if (banner) {
      const [dx, dz] = banner;
      parts.push(span(x + Math.min(0, dx * 0.6) - (dz ? 0.02 : 0), x + Math.max(0, dx * 0.6) + (dz ? 0.02 : 0), B + 2.9, B + 4.5,
        z + Math.min(0, dz * 0.6) - (dx ? 0.02 : 0), z + Math.max(0, dz * 0.6) + (dx ? 0.02 : 0), c('bannerRed')));
      parts.push(span(x + Math.min(0, dx * 0.6) - (dz ? 0.03 : 0), x + Math.max(0, dx * 0.6) + (dz ? 0.03 : 0), B + 2.9, B + 3.02,
        z + Math.min(0, dz * 0.6) - (dx ? 0.03 : 0), z + Math.max(0, dz * 0.6) + (dx ? 0.03 : 0), c('gold')));
    }
  };
  for (const a of blocks) {
    const A = a.bounds;
    for (const b of blocks) {
      if (a === b) continue;
      const Bb = b.bounds;
      const sameRow = Math.abs(A.cz - Bb.cz) < 1;
      const sameCol = Math.abs(A.cx - Bb.cx) < 1;
      const gapX = Bb.x0 - A.x1;
      const gapZ = Bb.z0 - A.z1;
      const picks = [-1, 1].map((s) => s * rng.range(2.4, 4.2));
      if (sameRow && gapX > 1 && gapX < MAX_STREET) {
        for (const off of picks) {
          const z = A.cz + off;
          lampPost(A.x1 - 0.45, z, [0, 1]);
          lampPost(Bb.x0 + 0.45, z, [0, -1]);
          lanternString(parts, glow, [A.x1 - 0.45, B + STRING_Y, z], [Bb.x0 + 0.45, B + STRING_Y, z], { n: Math.round(gapX / 1.15), sag: 0.9, r: 0.26, colours: ['lanternGlow', 'lanternGlow', 'lanternGold'] });
        }
      }
      if (sameCol && gapZ > 1 && gapZ < MAX_STREET) {
        for (const off of picks) {
          const x = A.cx + off;
          lampPost(x, A.z1 - 0.45, [1, 0]);
          lampPost(x, Bb.z0 + 0.45, [-1, 0]);
          lanternString(parts, glow, [x, B + STRING_Y, A.z1 - 0.45], [x, B + STRING_Y, Bb.z0 + 0.45], { n: Math.round(gapZ / 1.15), sag: 0.9, r: 0.26, colours: ['lanternGlow', 'lanternGlow', 'lanternGold'] });
        }
      }
    }
  }
  const group = new THREE.Group();
  group.name = 'chinatown-dress';
  if (!parts.length) return { group, glow: [] };
  const made = dressMeshes(parts, glow);
  group.add(...made);
  return { group, glow: made.slice(1).map((mesh) => [mesh, 'window']) };
}

function dressMeshes(parts, glow) {
  // Borrow the kit's merge: a block at the origin moves nothing.
  const k = startKit({ bounds: { x0: 0, x1: 0, z0: 0, z1: 0, cx: 0, cz: 0 } }, 'chinatown-dress');
  k.parts.push(...parts);
  k.glow.push(...glow);
  const built = k.finish();
  // Street dressing is not part of any block's entrance wave (hoods/index.js does not stamp it).
  for (const mesh of [built.shell, ...built.glows]) mesh.geometry.deleteAttribute('aEntry');
  return [built.shell, ...built.glows];
}

/** Bench only: one shophouse block with the dressing strung to two imaginary neighbours. */
function createStreetSample(block, rng) {
  const built = createShophouses(block, rng);
  const { x0, x1, z0, z1, cx, cz } = block.bounds;
  const far = (dx, dz) => ({ bounds: { x0: x0 + dx, x1: x1 + dx, z0: z0 + dz, z1: z1 + dz, cx: cx + dx, cz: cz + dz } });
  const street = dress({ blocks: [block, far(x1 - x0 + 8, 0), far(0, z1 - z0 + 8)], rng });
  built.group.add(street.group);
  built.glows.push(...street.glow.map(([mesh]) => mesh));
  return built;
}

export const HOOD = {
  id: 'chinatown',
  label: 'Chinatown',
  fillers: [
    { id: 'chinatown-shophouses', label: 'Chinatown: shophouse row', create: createShophouses, glow: glowOf },
    { id: 'chinatown-market', label: 'Chinatown: market lane block', create: createMarketBlock, glow: glowOf },
    { id: 'chinatown-tong', label: 'Chinatown: tong balcony halls', create: createTongBlock, glow: glowOf },
    { id: 'chinatown-neon', label: 'Chinatown: neon restaurant block', create: createNeonBlock, glow: glowOf },
  ],
  landmarks: [
    { id: 'chinatown-gate', label: 'Chinatown: paifang gate', create: createGate, glow: glowOf },
    { id: 'chinatown-pagoda', label: 'Chinatown: pagoda temple', create: createPagoda, glow: glowOf },
    { id: 'chinatown-dragon', label: 'Chinatown: dragon dance square', create: createDragonSquare, glow: glowOf },
    { id: 'chinatown-nightmarket', label: 'Chinatown: night market', create: createNightMarket, glow: glowOf },
    { id: 'chinatown-teagarden', label: 'Chinatown: koi pond tea garden', create: createTeaGarden, glow: glowOf },
    { id: 'chinatown-dimsum', label: 'Chinatown: dim sum palace', create: createDimSumPalace, glow: glowOf },
    { id: 'chinatown-herbs', label: 'Chinatown: herb shop arcade', create: createHerbArcade, glow: glowOf },
  ],
  dress,
};

// What the workshop bench lists: every filler and landmark, and one bench-only sample of `dress`
// (the city never places it: it reads `HOOD`, not this list).
export const LANDMARKS = [
  ...HOOD.fillers, ...HOOD.landmarks,
  { id: 'chinatown-street', label: 'Chinatown: street dressing (bench sample)', create: createStreetSample, glow: glowOf },
];
