import { jitterColor } from '../../palette.js';
import * as THREE from 'three';
import {
  archPts, awning, ball, bx, c, cyl, fb, globeLamp, hedge, makeKit, paint, pane, planter, prism, taper, topiary,
  windowGrid, word, wordWidth,
} from './uptown-kit.js';

// Uptown's ordinary blocks: four looks, each a different answer to "what is a posh street made of".
//
//   boutiques  a row of narrow shopfronts, every one a different colour, awning and gold name
//   terrace    limestone and brick townhouses with stoops and bays, a mews garden behind
//   deco       one stepped apartment block with fins and planted setbacks
//   galleria   two stone wings with a glass-vaulted arcade through the middle, lit inside
//
// All four keep to ±EDGE so the outer 0.9 of the platform stays pavement (README.md), and put their
// fronts on +Z and +X, the two faces the camera has.

const EDGE = 5.85;

// Shop names in the letters the pixel face has (roadside.js GLYPHS: W A S H G M R T C I N E O P D U).
const SHOPS = ['MODE', 'CHIC', 'GEMS', 'ROSA', 'MAISON', 'ATTIRE', 'NOIR', 'ORO', 'DUO', 'ROMA', 'MIRAGE',
  'SARTO', 'OPUS', 'MUSE', 'AURA', 'GRACE', 'ENCORE', 'CAMEO', 'ASTER', 'RICHE', 'SOIREE', 'TESORO'];
const WALLS = ['cream', 'blush', 'sage', 'powder', 'butter', 'charcoal', 'brick', 'limestoneLight'];
const AWNINGS = [['awnGreen', 'awnCream'], ['awnBurgundy', 'awnCream'], ['awnNavy', 'awnCream'],
  ['awnBlack', 'awnGold'], ['awnBlack'], ['awnBurgundy'], ['awnGreen']];
const DOORS = ['awnGreen', 'awnBurgundy', 'awnNavy', 'awnBlack', 'brickDeep'];

const wallMat = (name) => (name === 'brick' ? 'brick' : name === 'limestoneLight' ? 'ashlar' : 'stucco');

/** Split a..b into n runs no narrower than `min`. */
function splitRun(rng, a, b, n, min) {
  const cuts = [a];
  const even = (b - a) / n;
  for (let i = 1; i < n; i++) cuts.push(a + i * even + rng.jitter(Math.max(0, (even - min) * 0.45)));
  cuts.push(b);
  return cuts.slice(0, -1).map((u, i) => [u, cuts[i + 1]]);
}

/**
 * A shopfront on a face from u0 to u1: a lit display window with mullions and a mannequin or two,
 * a door, a striped awning, and the shop's name in gold on a dark fascia.
 */
function shopfront(k, face, at, u0, u1, rng, { cols = rng.pick(AWNINGS), sign = true } = {}) {
  const w = u1 - u0;
  const door = w > 2.4 ? rng.pick([-1, 0, 1]) * (w / 2 - 0.85) + (u0 + u1) / 2 : (u0 + u1) / 2;
  const frame = c('awnBlack');
  k.add(fb(face, at, 0.07, u0 + 0.2, u1 - 0.2, 0, 0.42, frame));
  // The glass, lit; the door a darker leaf in it.
  k.lit(pane(face, at + 0.03, u0 + 0.3, u1 - 0.3, 0.42, 2.05, c('glowShop')));
  k.add(fb(face, at, 0.06, door - 0.42, door + 0.42, 0, 2.05, c(rng.pick(DOORS))));
  k.lit(pane(face, at + 0.07, door - 0.26, door + 0.26, 0.9, 1.85, c('glowWarm')));
  for (let u = u0 + 0.3; u <= u1 - 0.29; u += (w - 0.6) / Math.max(1, Math.round((w - 0.6) / 1.15))) {
    if (Math.abs(u - door) < 0.5) continue;
    k.add(fb(face, at, 0.08, u - 0.04, u + 0.04, 0.42, 2.05, frame));
  }
  // Mannequins: dark shapes against the lit glass, which is what says "shop" at seven pixels a unit.
  const dress = ['awnBurgundy', 'awnNavy', 'awnGreen', 'gold', 'awnBlack', 'carpet'];
  for (let u = u0 + 0.75; u < u1 - 0.6; u += 0.95) {
    if (Math.abs(u - door) < 0.75) continue;
    const col = c(rng.pick(dress));
    k.add(fb(face, at + 0.03, 0.03, u - 0.16, u + 0.16, 0.6, 1.45, col), fb(face, at + 0.03, 0.03, u - 0.09, u + 0.09, 1.5, 1.72, col));
  }
  // Short and shallow: the camera looks down at 33 degrees, and a deep awning hides its own window.
  k.add(awning(face, at, u0 + 0.15, u1 - 0.15, 2.5, 0.62, 0.28, cols.map(c)));
  if (!sign) return;
  k.add(fb(face, at, 0.09, u0 + 0.15, u1 - 0.15, 2.56, 3.2, frame));
  // A name no other shop on the block has, from those that fit the fascia.
  k.names ??= [...SHOPS];
  const fit = k.names.filter((s) => wordWidth(s, 0.1) <= w - 0.6);
  const text = fit.length ? rng.pick(fit) : 'ORO';
  if (fit.length) k.names.splice(k.names.indexOf(text), 1);
  k.lit(word(face, text, at + 0.09, (u0 + u1) / 2, 2.88, 0.1, c('glowGold'), 0.05));
}

/** A flat roof: a stone cornice round the top of a wall, a darker deck inside it, and a plant or two. */
function flatRoof(k, x0, x1, z0, z1, y, rng, { trim = c('limestoneLight'), deck = c(rng.pick(['roofDeck', 'roofGravel', 'slateDark', 'roofDeck'])), clutter = true } = {}) {
  k.add(bx(x0 - 0.1, x1 + 0.1, y, y + 0.24, z0 - 0.1, z1 + 0.1, trim));
  k.addM('roof', bx(x0 + 0.22, x1 - 0.22, y + 0.24, y + 0.3, z0 + 0.22, z1 - 0.22, deck));
  if (!clutter || x1 - x0 < 2.2 || z1 - z0 < 2.2) return;
  const ux = rng.range(x0 + 0.9, x1 - 0.9);
  const uz = rng.range(z0 + 0.9, z1 - 0.9);
  const kind = rng.int(0, 3);
  if (kind === 0) k.add(bx(ux - 0.45, ux + 0.45, y + 0.3, y + 0.8, uz - 0.35, uz + 0.35, c('lead')));
  else if (kind === 1) {
    // A water tank on legs: the one thing on a posh roof nobody dressed up.
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) k.add(bx(ux + sx * 0.3 - 0.04, ux + sx * 0.3 + 0.04, y + 0.3, y + 0.75, uz + sz * 0.3 - 0.04, uz + sz * 0.3 + 0.04, c('iron')));
    k.add(cyl(ux, uz, y + 0.75, y + 1.65, 0.48, c('luggage'), { seg: 10 }), cyl(ux, uz, y + 1.65, y + 1.95, 0.52, c('slateDark'), { top: 0.05, seg: 10 }));
  } else if (kind === 2) {
    // A roof terrace: a hedge on the street side and a parasol.
    k.add(hedge(x0 + 0.35, x1 - 0.35, y + 0.3, 0.4, z1 - 0.7, z1 - 0.35));
    k.add(cyl(ux, uz - 0.3, y + 0.3, y + 1.3, 0.03, c('iron'), { seg: 5 }), cyl(ux, uz - 0.3, y + 1.2, y + 1.45, 0.6, c(rng.pick(['awnCream', 'awnBurgundy', 'awnGreen'])), { top: 0.04, seg: 8 }));
  } else k.add(bx(ux - 0.5, ux + 0.5, y + 0.3, y + 0.5, uz - 0.5, uz + 0.5, c('slateDark')), bx(ux - 0.4, ux + 0.4, y + 0.5, y + 0.54, uz - 0.4, uz + 0.4, c('glassMid')));
}

// --- 1. The boutique row -------------------------------------------------------------------------

export function createBoutiques(block, rng) {
  const k = makeKit(block, rng, 'uptown-boutiques');
  const split = rng.range(-0.3, 0.9);          // where the front row ends and the back row begins
  // The front row: three or four narrow shops on +Z, each its own colour and height.
  const fronts = splitRun(rng, -EDGE, EDGE, rng.int(3, 4), 2.7);
  const walls = [...WALLS];              // dealt without replacement: no two fronts alike
  fronts.forEach(([a, b], i) => {
    const name = walls.splice(rng.int(0, walls.length - 1), 1)[0];
    const wall = jitterColor(c(name), rng, { l: 0.025 });
    const h = rng.range(3.5, 4.9);
    k.addM(wallMat(name), bx(a + 0.03, b - 0.03, 0, h, split, EDGE, wall));
    flatRoof(k, a + 0.03, b - 0.03, split, EDGE, h, rng);
    shopfront(k, 'z', EDGE, a, b, rng);
    if (h > 4.3) k.windows(windowGrid('z', EDGE, a + 0.3, b - 0.3, 3.45, 1, rng, { cols: Math.max(2, Math.round((b - a) / 1.3)), w: 0.6, h: 0.7, sill: c('limestoneLight') }));
    // The end shop turns the corner: a second front on +X.
    if (i === fronts.length - 1) {
      shopfront(k, 'x', EDGE - 0.03, split + 0.2, EDGE, rng);
      if (h > 4.3) k.windows(windowGrid('x', EDGE - 0.03, split + 0.4, EDGE - 0.3, 3.45, 1, rng, { cols: 3, w: 0.6, h: 0.7, sill: c('limestoneLight') }));
    }
  });
  // The back row: two or three taller houses with flats over, mansards on some.
  const backs = splitRun(rng, -EDGE, EDGE, rng.int(2, 3), 3.4);
  backs.forEach(([a, b], i) => {
    const pool = walls.filter((n) => n !== 'charcoal');
    const name = walls.splice(walls.indexOf(rng.pick(pool)), 1)[0];
    const wall = jitterColor(c(name), rng, { l: 0.025 });
    const h = rng.range(5.4, 7.0);
    const z1 = split - 0.05;
    k.addM(wallMat(name), bx(a + 0.03, b - 0.03, 0, h, -EDGE, z1, wall));
    const rows = Math.floor((h - 4.9) / 1.5) + 1;
    k.windows(windowGrid('z', z1, a + 0.3, b - 0.3, h - 1.25 - (rows - 1) * 1.5, rows, rng, { cols: Math.max(2, Math.round((b - a) / 1.5)), w: 0.65, h: 0.95, pitch: 1.5, sill: c('limestoneLight') }));
    const last = i === backs.length - 1;
    if (last) {
      shopfront(k, 'x', EDGE - 0.03, -EDGE + 0.1, z1 - 0.1, rng);
      const up = Math.floor((h - 3.6) / 1.5);
      k.windows(windowGrid('x', EDGE - 0.03, -EDGE + 0.4, z1 - 0.4, 3.6, up, rng, { cols: 3, w: 0.7, h: 0.95, pitch: 1.5, sill: c('limestoneLight') }));
    }
    if (rng.chance(0.55)) {
      // A mansard: slate, drawn in on the two faces the camera sees, a dormer in each.
      k.add(bx(a - 0.07, b + 0.07, h, h + 0.18, -EDGE - 0.07, z1 + 0.1, c('limestoneLight')));
      k.addM('seam', taper(a + 0.03, b - 0.03, h + 0.18, h + 1.25, -EDGE, z1, 0.45, 0.45, c('slate')));
      for (let u = a + 0.9; u < b - 0.6; u += 1.5) {
        k.add(bx(u - 0.33, u + 0.33, h + 0.22, h + 0.95, z1 - 0.5, z1 - 0.05, c('limestoneLight')));
        (rng.chance(0.4) ? k.lit.bind(k) : k.add.bind(k))(pane('z', z1 - 0.03, u - 0.22, u + 0.22, h + 0.32, h + 0.85, rng.chance(0.4) ? c('glowWindow') : c('glassDark')));
      }
      k.add(bx(b - 0.75, b - 0.3, h + 0.6, h + 1.9, -EDGE + 0.8, -EDGE + 1.4, c('brickDeep')));
    } else {
      flatRoof(k, a + 0.03, b - 0.03, -EDGE, z1, h, rng);
      // A roof terrace on some: a hedge and a parasol's worth of colour.
      if (rng.chance(0.5)) k.add(hedge(a + 0.4, b - 0.4, h + 0.3, 0.45, z1 - 0.75, z1 - 0.4));
    }
  });
  return k.finish();
}

// --- 2. The townhouse terrace --------------------------------------------------------------------

/** One house of a terrace, facing +Z, between x = a and b, its front wall at z = zf. */
function townhouse(k, a, b, z0, zf, h, rng, { stone, stoop = true, endX = false }) {
  const name = stone ? rng.pick(['limestone', 'limestoneLight', 'cream']) : rng.pick(['brick', 'brickDeep', 'brick']);
  const wall = jitterColor(c(name), rng, { l: 0.02 });
  const trim = stone ? c('limestoneDark') : c('limestoneLight');
  const mid = (a + b) / 2;
  const floor = 0.6;                       // the raised ground floor a stoop climbs to
  k.addM(stone ? 'ashlar' : 'brick', bx(a + 0.02, b - 0.02, 0, h, z0, zf, wall));
  k.add(bx(a, b, 0, floor, z0 - 0.02, zf + 0.06, c('granite')));
  // String course and cornice.
  k.add(bx(a, b, floor + 1.95, floor + 2.07, z0, zf + 0.08, trim), bx(a - 0.04, b + 0.04, h, h + 0.2, z0 - 0.04, zf + 0.14, trim));
  // The mansard, a dormer in it, a chimney on the party wall.
  k.addM('seam', taper(a + 0.02, b - 0.02, h + 0.2, h + 1.2, z0, zf, 0.02, 0.5, c('slate')));
  k.add(bx(mid - 0.38, mid + 0.38, h + 0.24, h + 0.98, zf - 0.6, zf - 0.08, trim));
  const dormerLit = rng.chance(0.35);
  (dormerLit ? k.lit.bind(k) : k.add.bind(k))(pane('z', zf - 0.05, mid - 0.25, mid + 0.25, h + 0.36, h + 0.86, c(dormerLit ? 'glowWindow' : 'glassDark')));
  k.add(bx(a + 0.05, a + 0.5, h + 0.5, h + 1.85, (z0 + zf) / 2 - 0.3, (z0 + zf) / 2 + 0.3, c('brickDeep')),
    bx(a + 0.12, a + 0.43, h + 1.85, h + 2.0, (z0 + zf) / 2 - 0.2, (z0 + zf) / 2 + 0.2, c('iron')));
  // The front: a door up a stoop on one side, a bay or a pair of tall windows on the other.
  const side = rng.pick([-1, 1]);
  const dx = mid + side * (b - a) * 0.24;
  const wx = mid - side * (b - a) * 0.2;
  const doorCol = c(rng.pick(DOORS));
  k.add(fb('z', zf, 0.07, dx - 0.36, dx + 0.36, floor, floor + 1.75, doorCol), fb('z', zf, 0.1, dx - 0.5, dx + 0.5, floor + 1.75, floor + 1.9, trim));
  k.lit(pane('z', zf + 0.03, dx - 0.3, dx + 0.3, floor + 1.92, floor + 2.2, c('glowWarm')));
  if (stoop) {
    for (let s = 0; s < 3; s++) k.add(bx(dx - 0.55, dx + 0.55, 0, floor - s * 0.2, zf + 0.06 + s * 0.32, zf + 0.38 + s * 0.32, c('limestoneDark')));
    for (const e of [-1, 1]) k.add(bx(dx + e * 0.55 - 0.07, dx + e * 0.55 + 0.07, 0, floor + 0.35, zf + 0.06, zf + 1.08, c('granite')));
  }
  const floors = Math.max(2, Math.round((h - floor) / 1.9));
  if (rng.chance(0.6)) {
    // A bay: a box of windows standing out of the front.
    const top = floor + Math.min(floors, 2) * 1.9 - 0.2;
    k.add(bx(wx - 0.7, wx + 0.7, 0, top, zf, zf + 0.5, wall), bx(wx - 0.76, wx + 0.76, top, top + 0.14, zf, zf + 0.56, trim));
    for (let f = 0; f < Math.min(floors, 2); f++) {
      const on = rng.chance(0.4);
      (on ? k.lit.bind(k) : k.add.bind(k))(pane('z', zf + 0.53, wx - 0.52, wx + 0.52, floor + 0.35 + f * 1.9, floor + 1.55 + f * 1.9, c(on ? 'glowWindow' : 'glassDark')));
      k.add(fb('z', zf + 0.5, 0.06, wx - 0.04, wx + 0.04, floor + 0.35 + f * 1.9, floor + 1.55 + f * 1.9, trim));
    }
  } else {
    k.windows(windowGrid('z', zf, wx - 0.75, wx + 0.75, floor + 0.35, Math.min(floors, 2), rng, { cols: 2, w: 0.5, h: 1.25, pitch: 1.9, sill: trim }));
  }
  // Over the door, and any floors above the second.
  k.windows(windowGrid('z', zf, dx - 0.45, dx + 0.45, floor + 2.25, 1, rng, { cols: 1, w: 0.55, h: 1.2, sill: trim }));
  if (floors > 2) k.windows(windowGrid('z', zf, a + 0.35, b - 0.35, floor + 4.1, floors - 2, rng, { cols: 3, w: 0.5, h: 1.0, pitch: 1.7, sill: trim }));
  if (endX) {
    // The end of the terrace: the side wall the camera sees, with windows up it.
    k.windows(windowGrid('x', b - 0.02, z0 + 0.5, zf - 0.5, floor + 0.4, floors, rng, { cols: 2, w: 0.6, h: 1.2, pitch: 1.9, sill: trim }));
  }
  return { dx, wx };
}

export function createTerrace(block, rng) {
  const k = makeKit(block, rng, 'uptown-terrace');
  const stone = rng.chance(0.6);
  const mixed = rng.chance(0.3);
  const zf = 4.25;                         // front terrace's face; the stoops and gardens run out to EDGE
  const z0 = rng.range(0.3, 0.8);
  // Front gardens: a strip of lawn, a low hedge to the pavement.
  k.addM('lawn', bx(-EDGE, EDGE, 0, 0.05, zf, EDGE, c('lawn')));
  const houses = splitRun(rng, -EDGE, EDGE, 4, 2.6);
  const baseH = rng.range(4.3, 4.9);
  houses.forEach(([a, b], i) => {
    const h = baseH + (rng.chance(0.3) ? 0 : rng.jitter(0.25));
    const { dx } = townhouse(k, a, b, z0, zf, h, rng, { stone: mixed ? rng.chance(0.5) : stone, endX: i === houses.length - 1 });
    // The garden hedge, broken where the stoop comes down.
    k.add(hedge(a + 0.15, dx - 0.75, 0.05, 0.5, EDGE - 0.35, EDGE), hedge(dx + 0.75, b - 0.15, 0.05, 0.5, EDGE - 0.35, EDGE));
    k.add(bx(dx - 0.55, dx + 0.55, 0.05, 0.07, zf + 1.02, EDGE, c('paveLight')));
    if (rng.chance(0.5)) k.add(topiary(dx + (dx > (a + b) / 2 ? -1.2 : 1.2), EDGE - 0.9, 0.05, rng.pick(['ball', 'cone']), 0.6));
  });
  // The mews behind: a lawn with trees, and a taller rear terrace over it.
  const rz1 = rng.range(-2.4, -1.9);
  k.addM('lawn', bx(-EDGE, EDGE, 0, 0.05, rz1, z0, c('lawn')));
  for (let n = 0, x = -4.4 + rng.jitter(0.5); n < 3; n++, x += 4.2 + rng.jitter(0.4)) k.tree(x, (rz1 + z0) / 2, { height: rng.range(3.2, 4.2) });
  k.add(hedge(EDGE - 0.4, EDGE, 0.05, 0.9, rz1 + 0.1, z0 - 0.1));
  const rears = splitRun(rng, -EDGE, EDGE, 3, 3.4);
  const rearH = rng.range(6.0, 6.9);
  rears.forEach(([a, b], i) => {
    townhouse(k, a, b, -EDGE, rz1, rearH + rng.jitter(0.2), rng, { stone: mixed ? rng.chance(0.5) : !stone ? rng.chance(0.3) : true, stoop: false, endX: i === rears.length - 1 });
  });
  return k.finish();
}

// --- 3. The deco apartment block -----------------------------------------------------------------

const DECO = [
  { wall: 'decoSand', band: 'decoBand', fin: 'decoTeal', cap: 'copper' },
  { wall: 'decoTeal', band: 'decoBand', fin: 'gold', cap: 'slateDark' },
  { wall: 'decoRose', band: 'decoBand', fin: 'brickDeep', cap: 'copper' },
  { wall: 'limestoneLight', band: 'limestoneDark', fin: 'charcoal', cap: 'copperDark' },
];

export function createDeco(block, rng) {
  const k = makeKit(block, rng, 'uptown-deco');
  const look = rng.pick(DECO);
  const wall = jitterColor(c(look.wall), rng, { l: 0.02 });
  const band = c(look.band);
  const fin = c(look.fin);
  // The block steps back toward −X −Z, so every terrace is on a side the camera sees.
  // A podium, a two-storey shaft set well back from it, and one or two shorter tiers over that:
  // a tower on a base, not a pyramid (the first cut stepped evenly and read as a ziggurat).
  const tiers = rng.int(2, 3);
  const podium = rng.range(2.7, 3.1);
  const PITCH = 1.3;
  const rowsOf = tiers === 3 ? [0, 2, 1, 1] : [0, 2, rng.int(1, 2)];
  const backs = [rng.range(1.7, 2.3), rng.range(0.9, 1.3), rng.range(1.0, 1.4)];
  let hi = EDGE;
  let y = 0;
  const levels = [];
  for (let t = 0; t <= tiers; t++) {
    const top = t === 0 ? podium : y + rowsOf[t] * PITCH + 0.3;
    levels.push({ y0: y, y1: top, hi, rows: rowsOf[t] });
    y = top;
    hi -= backs[t] ?? 1.2;
  }
  levels.forEach(({ y0, y1, hi: e, rows }, t) => {
    k.addM('stucco', bx(-EDGE, e, y0, y1, -EDGE, e, wall));
    k.add(bx(-EDGE - 0.06, e + 0.08, y1, y1 + 0.16, -EDGE - 0.06, e + 0.08, band));
    k.addM('roof', bx(-EDGE + 0.2, e - 0.15, y1 + 0.16, y1 + 0.2, -EDGE + 0.2, e - 0.15, c('roofGravel')));
    const span = e + EDGE;
    const cols = Math.max(2, Math.round(span / 1.55));
    for (const face of ['z', 'x']) {
      if (t === 0) continue;
      k.windows(windowGrid(face, e, -EDGE + 0.5, e - 0.4, y0 + 0.4, rows, rng, { cols, w: 0.8, h: 0.85, pitch: PITCH, lit: 0.22 }));
      // Fins between the window columns, running the full tier: the deco verticals.
      const pitch = (span - 0.9) / cols;
      for (let i = 0; i <= cols; i++) {
        const u = -EDGE + 0.5 + i * pitch;
        k.add(fb(face, e, 0.14, u - 0.09, u + 0.09, y0 + 0.2, y1 + 0.34, i % 2 ? band : fin));
      }
    }
    // The terrace this tier leaves on the one below: a hedge along the edge, a tree on the corner.
    if (t > 0) {
      const below = levels[t - 1];
      const ty = below.y1 + 0.2;
      k.add(hedge(e + 0.5, below.hi - 0.28, ty, 0.4, -EDGE + 0.6, below.hi - 0.6), hedge(-EDGE + 0.6, e + 0.3, ty, 0.4, below.hi - 0.6, below.hi - 0.28));
      if (below.hi - e > 1.2) {
        k.add(planter(below.hi - 0.95, below.hi - 0.95, ty, 0.8, 0.35));
        k.tree(below.hi - 0.95, below.hi - 0.95, { y: ty + 0.3, height: rng.range(1.7, 2.2) });
        if (t === 1) k.add(topiary(below.hi - 0.9, -EDGE + 1.6, ty, 'ball', 0.55), topiary(-EDGE + 1.6, below.hi - 0.9, ty, 'cone', 0.55));
      }
    }
  });
  // The crown: a stepped cap and a mast.
  const top = levels[levels.length - 1];
  const cap = c(look.cap);
  const m = (-EDGE + top.hi) / 2;
  const half = (top.hi + EDGE) / 2;
  // A drum of wall with fins standing past it, a lit frieze, a copper pyramid, a gold needle.
  const q = half * 0.58;
  k.addM('stucco', bx(m - q, m + q, top.y1 + 0.16, top.y1 + 1.0, m - q, m + q, wall));
  k.add(bx(m - q - 0.06, m + q + 0.06, top.y1 + 1.0, top.y1 + 1.14, m - q - 0.06, m + q + 0.06, band));
  for (const face of ['z', 'x']) {
    for (let i = 0; i <= 4; i++) k.add(fb(face, m + q, 0.14, m - q + (i * 2 * q) / 4 - 0.08, m - q + (i * 2 * q) / 4 + 0.08, top.y1 + 0.16, top.y1 + 1.4, fin));
    k.lit(fb(face, m + q, 0.03, m - q + 0.15, m + q - 0.15, top.y1 + 0.5, top.y1 + 0.8, c('glowGold')));
  }
  k.addM('seam', taper(m - q + 0.1, m + q - 0.1, top.y1 + 1.14, top.y1 + 2.3, m - q + 0.1, m + q - 0.1, q - 0.22, q - 0.22, cap));
  k.add(cyl(m, m, top.y1 + 2.2, top.y1 + 3.6, 0.09, c('gold'), { top: 0.02, seg: 6 }), ball(m, top.y1 + 2.4, m, 0.16, c('gold'), { seg: 8 }));

  // The podium: lit lobby and shop glass on both fronts, a canopy over the door on +Z.
  for (const face of ['z', 'x']) {
    k.add(fb(face, EDGE, 0.06, -EDGE + 0.3, EDGE - 0.3, 0, 0.4, c('granite')));
    const n = 4;
    const w = (2 * EDGE - 1.0) / n;
    for (let i = 0; i < n; i++) {
      const u0 = -EDGE + 0.5 + i * w;
      if (face === 'z' && i === 2) continue;
      k.lit(pane(face, EDGE + 0.03, u0 + 0.2, u0 + w - 0.2, 0.42, podium - 0.75, c('glowShop')));
      k.add(fb(face, EDGE, 0.1, u0 + w / 2 - 0.05, u0 + w / 2 + 0.05, 0.42, podium - 0.75, c('iron')));
    }
    for (let i = 0; i <= n; i++) k.add(fb(face, EDGE, 0.16, -EDGE + 0.5 + i * w - 0.14, -EDGE + 0.5 + i * w + 0.14, 0, podium + 0.3, band));
  }
  const dw = (2 * EDGE - 1.0) / 4;
  const du = -EDGE + 0.5 + 2.5 * dw;
  k.add(fb('z', EDGE, 0.08, du - 0.7, du + 0.7, 0, podium - 0.7, c('iron')));
  k.lit(pane('z', EDGE + 0.1, du - 0.5, du + 0.5, 0.1, podium - 0.95, c('glowWarm')));
  k.add(bx(du - 1.3, du + 1.3, podium - 0.62, podium - 0.42, EDGE, EDGE + 1.1, fin), bx(du - 1.36, du + 1.36, podium - 0.42, podium - 0.34, EDGE, EDGE + 1.16, c('gold')));
  k.lit(bx(du - 1.2, du + 1.2, podium - 0.66, podium - 0.62, EDGE + 0.1, EDGE + 1.0, c('glowWarm')));
  k.add(bx(du - 0.6, du + 0.6, 0, 0.025, EDGE, 6.6, c('carpet')));
  return k.finish();
}

// --- 4. The galleria -----------------------------------------------------------------------------

export function createGalleria(block, rng) {
  const k = makeKit(block, rng, 'uptown-galleria');
  const half = rng.range(1.55, 1.85);       // half the arcade's width
  const hN = rng.range(3.6, 4.5);           // the two wings' heights
  const hS = rng.range(3.3, 3.9);
  const stoneName = rng.pick(['limestone', 'limestoneLight', 'cream', 'blush']);
  const stone = jitterColor(c(stoneName), rng, { l: 0.02 });
  const trim = c(stoneName === 'limestoneLight' ? 'limestoneDark' : 'limestoneLight');
  const spring = Math.min(hN, hS) - 0.1;    // where the vault springs from

  // The wings.
  k.addM('ashlar', bx(-EDGE, EDGE, 0, hN, -EDGE, -half, stone), bx(-EDGE, EDGE, 0, hS, half, EDGE, stone));
  flatRoof(k, -EDGE, EDGE, -EDGE, -half, hN, rng, { trim, clutter: false });
  flatRoof(k, -EDGE, EDGE, half, EDGE, hS, rng, { trim, clutter: false });
  // Skylights along both roofs: a row of little glass lanterns.
  for (let x = -4.4; x <= 4.5; x += 2.2) {
    for (const [z, h] of [[(-EDGE - half) / 2, hN], [(EDGE + half) / 2, hS]]) {
      k.add(bx(x - 0.55, x + 0.55, h + 0.3, h + 0.45, z - 0.55, z + 0.55, c('iron')));
      const on = rng.chance(0.35);
      (on ? k.lit.bind(k) : k.add.bind(k))(taper(x - 0.5, x + 0.5, h + 0.45, h + 0.75, z - 0.5, z + 0.5, 0.3, 0.3, c(on ? 'glowWarm' : 'glassMid')));
    }
  }
  // The arcade floor: a chequer of two stones, and a lit runner down the middle.
  k.add(bx(-EDGE, EDGE, 0, 0.02, -half, half, c('paveLight')));
  const tile = (2 * half) / 4;
  for (let i = 0, x = -EDGE; x < EDGE - 0.01; i++, x += tile) {
    for (let j = 0; j < 4; j++) {
      if ((i + j) % 2) continue;
      k.add(bx(x, Math.min(x + tile, EDGE), 0.02, 0.035, -half + j * tile, -half + (j + 1) * tile, c(rng.chance(0.5) ? 'paveRose' : 'paveDark')));
    }
  }
  // Inside, on the wall the camera sees through the glass: a run of lit shop windows.
  const shops = splitRun(rng, -EDGE + 0.2, EDGE - 0.2, 4, 2.4);
  for (const [a, b] of shops) {
    k.lit(pane('z', -half + 0.03, a + 0.2, b - 0.2, 0.4, 2.2, c('glowShop')));
    k.add(fb('z', -half, 0.08, (a + b) / 2 - 0.05, (a + b) / 2 + 0.05, 0.4, 2.2, c('iron')),
      fb('z', -half, 0.1, a + 0.1, b - 0.1, 2.25, 2.7, c('awnBlack')));
    k.add(awning('z', -half, a + 0.25, b - 0.25, 2.25, 0.5, 0.25, rng.pick(AWNINGS).map(c), { valance: 0.12 }));
  }
  // Hanging lamps down the middle.
  for (let x = -4.9; x <= 5; x += 1.96) {
    k.lit(ball(x, spring + half * 0.35, 0, 0.2, c('glowWhite'), { seg: 8 }));
    k.add(cyl(x, 0, spring + half * 0.35 + 0.18, spring + half - 0.04, 0.025, c('iron'), { seg: 5 }));
  }
  // The vault: iron ribs and a ridge, and the glass between them.
  const ribs = 7;
  for (let i = 0; i < ribs; i++) {
    const x = -EDGE + 0.12 + (i * (2 * EDGE - 0.24)) / (ribs - 1);
    const outline = [];
    for (let s = 0; s <= 12; s++) { const a = (s / 12) * Math.PI; outline.push([Math.cos(a) * (half + 0.06), spring + Math.sin(a) * (half + 0.06)]); }
    for (let s = 12; s >= 0; s--) { const a = (s / 12) * Math.PI; outline.push([Math.cos(a) * (half - 0.1), spring + Math.sin(a) * (half - 0.1)]); }
    k.add(prism('x', outline, x - 0.07, x + 0.07, c('iron')));
  }
  k.add(bx(-EDGE, EDGE, spring + half - 0.02, spring + half + 0.12, -0.08, 0.08, c('iron')));
  const glass = new THREE.CylinderGeometry(half, half, 2 * EDGE - 0.1, 18, 1, true, 0, Math.PI);
  glass.rotateZ(Math.PI / 2);
  glass.translate(0, spring, 0);
  k.sheet(paint(glass, c('glassSheet')));

  // The portal on +X: a stone front taller than the wings, with the arch cut through it.
  const pw = half + 0.75;
  const ph = spring + half + 1.5;
  const shape = new THREE.Shape([[pw, 0], [pw, ph], [-pw, ph], [-pw, 0]].map(([a, b]) => new THREE.Vector2(a, b)));
  shape.holes.push(new THREE.Path(archPts(0, 0, 2 * half - 0.3, spring + half - 0.15, 12).map(([a, b]) => new THREE.Vector2(a, b))));
  for (const [x, col, d] of [[EDGE - 0.35, stone, 0.6]]) {
    const geo = new THREE.ExtrudeGeometry(shape, { depth: d, bevelEnabled: false });
    geo.rotateY(Math.PI / 2);
    geo.translate(x, 0, 0);
    const g = paint(geo, col);
    k.addM('ashlar', g);
  }
  k.add(bx(EDGE - 0.4, EDGE + 0.33, ph, ph + 0.25, -pw - 0.1, pw + 0.1, trim));
  k.add(prism('x', [[-pw - 0.1, ph + 0.25], [pw + 0.1, ph + 0.25], [0, ph + 1.0]], EDGE - 0.3, EDGE + 0.25, trim));
  k.add(fb('x', EDGE + 0.25, 0.06, -pw + 0.25, pw - 0.25, ph - 1.05, ph - 0.2, c('awnBlack')));
  const px = Math.min(0.1, (2 * pw - 0.9) / 29);
  k.lit(word('x', 'ARCADE', EDGE + 0.31, 0, ph - 0.62, px, c('glowGold'), 0.05));
  for (const s of [-1, 1]) {
    const lamp = globeLamp(EDGE + 0.55, s * (pw + 0.35), 0, { h: 2.0 });
    k.add(lamp.post); k.lit(lamp.globe);
  }
  // The other end's arch shows over the roofs: a plain stone gable.
  k.addM('ashlar', bx(-EDGE, -EDGE + 0.4, spring, spring + half + 0.5, -half - 0.4, half + 0.4, stone));

  // The street fronts: shops on +Z along the south wing, and on +X either side of the portal.
  for (const [a, b] of splitRun(rng, -EDGE, EDGE, 3, 3.2)) shopfront(k, 'z', EDGE, a, b, rng, { sign: hS > 3.5 });
  shopfront(k, 'x', EDGE, pw + 0.2, EDGE, rng, { sign: hS > 3.5 });
  shopfront(k, 'x', EDGE, -EDGE, -pw - 0.2, rng);
  k.windows(windowGrid('z', -half, -EDGE + 0.4, EDGE - 0.4, 2.9, hN > 4.2 ? 1 : 0, rng, { cols: 6, w: 0.6, h: 0.8 }));
  return k.finish();
}

export const FILLERS = [
  { id: 'uptown-boutiques', label: 'Uptown: boutique row', create: createBoutiques },
  { id: 'uptown-terrace', label: 'Uptown: townhouse terrace', create: createTerrace },
  { id: 'uptown-deco', label: 'Uptown: deco apartments', create: createDeco },
  { id: 'uptown-galleria', label: 'Uptown: galleria arcade', create: createGalleria },
];
