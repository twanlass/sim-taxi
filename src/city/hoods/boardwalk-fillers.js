import { jitterColor } from '../../palette.js';
import {
  G, assemble, awning, ball, beam, box, bulb, c, cone, cyl, festoon, gableRoof, halfOf, loopPoints,
  palm, prism, roundSlab, sector, span, timber, word, wordDown, wordWidth,
} from './boardwalk-parts.js';

// The boardwalk's ordinary blocks: four looks for the same seaside, each a different direction
// rather than a recolour (Tyler, 2026-12-26: "Build several neighborhood options").
//
//   deco     pastel art-deco beach hotels: rounded corners, eyebrow ledges, a neon fin
//   shacks   a sandy lot of clapboard shacks round a taco stand
//   arcades  a terrace of arcade and souvenir fronts under striped awnings and bulb signs
//   stilts   bungalows up on pilings over the sand
//
// Only +X and +Z faces are ever seen, so doors, signs and windows go there and nowhere else.

const IN = 0.95;                 // the walkable pavement a filler leaves round the block
const tint = (name, rng, l = 0.025) => jitterColor(c(name), rng, { h: 0.008, s: 0.03, l });

// --- 1. Art-deco hotels ----------------------------------------------------------------------------

const DECO_WALLS = ['decoMint', 'decoFlamingo', 'decoButter', 'decoSky', 'decoPeach', 'decoLilac'];
const DECO_NAMES = ['TIDES', 'OCEAN', 'CORAL', 'PALMS', 'SANDS', 'WAVE', 'DUNES', 'AVALON', 'MARLIN', 'BREEZE', 'STRAND'];
const NEONS = ['neonPink', 'neonAqua', 'neonYellow', 'neonOrange', 'neonViolet'];
const STRIPES = [['stripeRed', 'stripeWhite'], ['stripeBlue', 'stripeWhite'], ['stripeTeal', 'stripeWhite'], ['stripeYellow', 'stripeRed'], ['stripePink', 'stripeWhite']];
const FLOOR_0 = 1.6;
const FLOOR_H = 1.25;

function decoHotel(lot, rng, parts, glow, seen) {
  const { x0, x1, z0, z1 } = lot;
  const floors = rng.int(3, 5);
  const H = FLOOR_0 + (floors - 1) * FLOOR_H;
  const wall = tint(lot.wall, rng);
  const trim = c('decoTrim');
  const neon = c(rng.pick(NEONS));
  const accent = c(rng.pick(DECO_WALLS.filter((n) => n !== lot.wall)));
  const r = Math.min(1.9, (z1 - z0) * 0.3, (x1 - x0) * 0.34);
  const radii = [r, 0, 0, r * 0.55];
  const grow = (e) => radii.map((q) => (q ? q + e : 0));
  const top = G + H;
  const mid = (x0 + x1) / 2;

  parts.push(roundSlab(x0, x1, G, top, z0, z1, radii, wall));
  // Eyebrows: a thin ledge at every floor line, and a deeper cornice at the roof.
  const E = 0.24;
  for (let k = 0; k < floors - 1; k++) {
    const y = G + FLOOR_0 + k * FLOOR_H;
    parts.push(roundSlab(x0 - E, x1 + E, y - 0.1, y + 0.05, z0 - E, z1 + E, grow(E), trim));
  }
  parts.push(roundSlab(x0 - 0.3, x1 + 0.3, top, top + 0.32, z0 - 0.3, z1 + 0.3, grow(0.3), trim));
  // The roof deck inside the cornice, in a colour that is not the wall's.
  parts.push(roundSlab(x0 + 0.05, x1 - 0.05, top + 0.32, top + 0.36, z0 + 0.05, z1 - 0.05, grow(-0.3).map((q) => Math.max(q, 0)),
    c(rng.pick(['decoRoof', 'decoRoofB']))));
  // A penthouse set back from the two near faces, with its own little cornice, and a sun terrace
  // in front of it: the stepped top is half of what makes the block read as deco and not as a slab.
  const py = top + 0.36;
  const pz1 = z1 - Math.max(1.9, (z1 - z0) * 0.34);
  const px1 = x1 - Math.max(1.5, (x1 - x0) * 0.26);
  const ph = rng.range(1.2, 1.6);
  const pr = Math.min(0.9, (px1 - x0) * 0.25);
  parts.push(roundSlab(x0 + 0.5, px1, py, py + ph, z0 + 0.5, pz1, [pr, 0, 0, 0], wall));
  parts.push(roundSlab(x0 + 0.3, px1 + 0.2, py + ph, py + ph + 0.2, z0 + 0.3, pz1 + 0.2, [pr + 0.2, 0, 0, 0], trim));
  parts.push(span(x0 + 1.0, px1 - pr - 0.2, py + 0.4, py + 0.95, pz1, pz1 + 0.035, c('glass')));
  parts.push(span(px1, px1 + 0.035, py + 0.4, py + 0.95, z0 + 0.9, pz1 - pr - 0.2, c('glass')));
  parts.push(box(0.8, 0.45, 0.8, x0 + 1.5, py + ph + 0.2, z0 + 1.4, c('roofUnit')));
  const [ua, ub] = rng.pick(STRIPES).map(c);
  for (let k = 0, m = Math.max(1, Math.floor((px1 - x0) / 2.4)); k < m; k++) {
    parts.push(...umbrella(x0 + 1.3 + k * 2.2, py, (pz1 + z1) / 2 + 0.1, ua, ub, { r: 0.8, h: 1.25 }));
  }

  // Ribbon windows: a dark band a floor with a pane or two lit, on the two faces the camera has.
  const glass = c('glass');
  const lit = c('glassLit');
  const row = (a0, a1, y, put) => {
    const n = Math.max(1, Math.floor((a1 - a0) / 1.5));
    const w = (a1 - a0) / n;
    for (let i = 0; i < n; i++) put(a0 + i * w + 0.27, a0 + (i + 1) * w - 0.27, y, rng.chance(0.12));
  };
  for (let k = 0; k < floors; k++) {
    const y = k === 0 ? G + 0.55 : G + FLOOR_0 + (k - 1) * FLOOR_H + 0.3;
    const h = k === 0 ? 0.85 : 0.68;
    {
      row(x0 + r * 0.55 + 0.3, x1 - r - 0.15, y, (a, b, yy, on) => {
        if (k === 0 && a < mid + 0.8 && b > mid - 0.8) return;        // the door's bay
        // A pane never ends behind the fin: its end face then shared a plane with the fin's accent
        // rib (out to mid +/- 0.59) about one hotel in 150.
        if (b > mid - 0.62 && b < mid + 0.62) b = mid - 0.62;
        if (a > mid - 0.62 && a < mid + 0.62) a = mid + 0.62;
        if (b - a < 0.2) return;
        (on ? glow : parts).push(span(a, b, yy, yy + h, z1, z1 + 0.035, on ? lit : glass));
      });
    }
    if (seen) {
      row(z0 + 0.4, z1 - r - 0.15, y, (a, b, yy, on) => {
        (on ? glow : parts).push(span(x1, x1 + 0.035, yy, yy + h, a, b, on ? lit : glass));
      });
    }
  }

  // The entrance: a door under a rounded canopy on two pipe columns.
  const front = z1 + 1.0;
  parts.push(span(mid - 0.5, mid + 0.5, G, G + 1.35, z1, z1 + 0.05, c('door')));
  parts.push(roundSlab(mid - 1.15, mid + 1.15, G + 1.42, G + 1.58, z1 - 0.02, front, [0.45, 0, 0, 0.45], trim));
  for (const s of [-1, 1]) parts.push(cyl(0.06, 0.06, 1.42, mid + s * 0.85, G, front - 0.3, c('steel'), 6));
  glow.push(span(mid - 0.75, mid + 0.75, G + 1.36, G + 1.42, front - 0.02, front + 0.04, neon));

  // The fin: a pylon up the middle of the face and past the roof, with the name down it.
  const name = rng.pick(DECO_NAMES.filter((n) => n.length * 0.68 <= H - 0.6));
  const finTop = top + rng.range(1.1, 1.9);
  const fy0 = G + 1.75;
  parts.push(span(mid - 0.42, mid + 0.42, fy0, finTop, z1 - 0.3, z1 + 0.34, trim));
  parts.push(span(mid - 0.27, mid + 0.27, finTop, finTop + 0.3, z1 - 0.2, z1 + 0.24, trim));
  parts.push(span(mid - 0.12, mid + 0.12, finTop + 0.3, finTop + 0.75, z1 - 0.08, z1 + 0.12, accent));
  for (const s of [-1, 1]) {
    parts.push(span(mid + s * 0.5 - 0.09, mid + s * 0.5 + 0.09, fy0 + 0.3, finTop - 0.4, z1 - 0.2, z1 + 0.2, accent));
    glow.push(span(mid + s * 0.43 - 0.035, mid + s * 0.43 + 0.035, fy0 + 0.1, finTop - 0.1, z1 + 0.34, z1 + 0.4, neon));
  }
  glow.push(...wordDown(name, mid, (fy0 + finTop) / 2, z1 + 0.34, c('neonWhite'), 0.11, 'z', 0.07));
  // A neon line under the cornice, round the faces that show.
  glow.push(span(x0 + r * 0.55, x1 - r, top - 0.2, top - 0.12, z1, z1 + 0.06, neon));
  if (seen) glow.push(span(x1, x1 + 0.06, top - 0.2, top - 0.12, z0 + 0.3, z1 - r, neon));
  return { top, mid, front };
}

export function createDecoHotels(block, rng) {
  const B = halfOf(block);
  const lo = -B.hx + IN;
  const hi = B.hx - IN;
  const parts = [];
  const glow = [];
  const walls = [...DECO_WALLS].sort(() => rng.next() - 0.5);
  const lots = [];
  if (rng.chance(0.2)) {
    // One wide hotel across the block.
    lots.push({ x0: lo, x1: hi, z0: -B.hz + IN, z1: B.hz - IN - rng.range(1.4, 2.4), wall: walls[0] });
  } else {
    const split = rng.range(-1.3, 1.3);
    lots.push({ x0: lo, x1: split - 0.3, z0: -B.hz + IN, z1: B.hz - IN - rng.range(1.0, 2.6), wall: walls[0] });
    lots.push({ x0: split + 0.3, x1: hi, z0: -B.hz + IN, z1: B.hz - IN - rng.range(1.0, 2.6), wall: walls[1] });
  }
  lots.forEach((lot, i) => {
    decoHotel(lot, rng, parts, glow, true);
    // The forecourt: a strip of terrazzo, a planter, and a palm where there is room for one.
    parts.push(span(lot.x0, lot.x1, G - 0.02, G + 0.012, lot.z1 - 0.05, B.hz - IN + 0.1, tint('concrete', rng, 0.02)));
    const room = B.hz - IN - lot.z1;
    for (const s of [-1, 1]) {
      const px = (lot.x0 + lot.x1) / 2 + s * Math.min(2.3, (lot.x1 - lot.x0) / 2 - 0.9);
      const pz = lot.z1 + Math.max(0.75, room * 0.55);
      parts.push(cyl(0.42, 0.34, 0.4, px, G, pz, c('decoTrim'), 8));
      if (room > 1.3 && (i + (s > 0 ? 1 : 0)) % 2 === 0) parts.push(...palm(B, px, pz, rng, rng.range(4.2, 5.6)));
      else parts.push(ball(0.42, px, G + 0.55, pz, c('hedge'), { sy: 0.8 }));
    }
  });
  return assemble(block, 'boardwalk-deco', { parts, glow });
}

// --- 2. Beach shacks ---------------------------------------------------------------------------------

const SHACK_WALLS = ['shackTeal', 'shackCoral', 'shackMustard', 'shackBlue', 'shackCream', 'shackRed', 'shackGreen'];
const TIN = ['tinRust', 'tinTeal', 'tinGrey', 'tinRed'];
const SHACK_SIGNS = ['BAIT', 'SURF', 'ICE', 'SODA', 'RENT', 'FISH', 'KITES', 'SHELLS', 'RODS'];
const SURF = ['surfA', 'surfB', 'surfC', 'surfD', 'surfE'];

/** A surfboard: `lean` tips it back against a wall on its +Z or +X side. */
export function surfboard(x, y, z, col, { len = 2.1, face = 'z', lean = 0.22, stripe = null } = {}) {
  const out = [];
  const one = (w, t, colour, off) => {
    const geo = ball(1, 0, 0, 0, colour, { detail: 1, sx: w, sy: len / 2, sz: t });
    geo.translate(0, len / 2, off);
    geo.rotateX(-lean);
    if (face === 'x') geo.rotateY(Math.PI / 2);
    geo.translate(x, y, z);
    out.push(geo);
  };
  one(0.27, 0.05, col, 0);
  if (stripe) one(0.06, 0.02, stripe, 0.045);
  return out;
}

function shack(parts, glow, rng, { x, z, w, d, h, sign = true }) {
  const x0 = x - w / 2, x1 = x + w / 2, z0 = z - d / 2, z1 = z + d / 2;
  const wallName = rng.pick(SHACK_WALLS);
  const wall = tint(wallName, rng, 0.04);
  const trim = c('woodWhite');
  const axis = rng.chance(0.5) ? 'x' : 'z';
  const rise = rng.range(0.8, 1.25);
  parts.push(span(x0, x1, G, G + h, z0, z1, wall));
  // A darker skirt board, and white corner boards on the corner the camera faces.
  parts.push(span(x0 - 0.03, x1 + 0.03, G, G + 0.5, z0 - 0.03, z1 + 0.03, jitterColor(wall, rng, { l: 0 }).offsetHSL(0, -0.05, -0.1)));
  parts.push(span(x1 - 0.12, x1 + 0.04, G + 0.5, G + h, z1 - 0.12, z1 + 0.04, trim));
  parts.push(span(x0 - 0.04, x0 + 0.12, G + 0.5, G + h, z1 - 0.12, z1 + 0.04, trim));
  parts.push(...gableRoof(x0, x1, z0, z1, G + h, rise, tint(rng.pick(TIN), rng, 0.04), wall, axis, 0.38));
  // Door and a shuttered window on +Z, a window on +X.
  const doorCol = c(rng.pick(SHACK_WALLS.filter((n) => n !== wallName)));
  const dx = x0 + w * rng.range(0.25, 0.4);
  parts.push(span(dx - 0.36, dx + 0.36, G, G + 1.45, z1, z1 + 0.05, doorCol));
  const wx = x0 + w * 0.74;
  const lit = rng.chance(0.4);
  (lit ? glow : parts).push(span(wx - 0.42, wx + 0.42, G + 0.85, G + 1.5, z1, z1 + 0.04, lit ? c('glassLit') : c('glass')));
  for (const s of [-1, 1]) parts.push(span(wx + s * 0.56 - 0.13, wx + s * 0.56 + 0.13, G + 0.8, G + 1.55, z1, z1 + 0.06, doorCol));
  parts.push(span(x1, x1 + 0.04, G + 0.85, G + 1.5, z - 0.5, z + 0.5, c('glass')));
  parts.push(span(x1, x1 + 0.07, G + 0.72, G + 0.85, z - 0.6, z + 0.6, trim));
  if (sign) {
    // A painted board over the door.
    const text = rng.pick(SHACK_SIGNS);
    const px = Math.min(0.15, (w - 0.5) / (wordWidth(text, 1) + 2));
    const bw = wordWidth(text, px) + 0.4;
    const sy = G + h - 0.42;
    const sx = Math.min(Math.max(x, x0 + bw / 2 + 0.1), x1 - bw / 2 - 0.1);
    parts.push(span(sx - bw / 2, sx + bw / 2, sy - px * 3.4, sy + px * 3.4, z1 + 0.05, z1 + 0.13, trim));
    parts.push(...word(text, sx, sy, z1 + 0.13, c(rng.pick(['stripeRed', 'stripeBlue', 'arcNavy'])), px, 'z', 0.04));
  }
  // A board or two against the side wall.
  const n = rng.int(0, 2);
  for (let i = 0; i < n; i++) {
    parts.push(...surfboard(x1 + 0.48, G, z0 + 0.6 + i * 0.6, c(rng.pick(SURF)), { face: 'x', len: rng.range(1.8, 2.4), stripe: c('surfE') }));
  }
  return { x0, x1, z0, z1, top: G + h + rise };
}

/** A picnic table, its length along x. */
function picnicTable(x, z, col) {
  return [
    span(x - 0.8, x + 0.8, G + 0.62, G + 0.7, z - 0.33, z + 0.33, col),
    span(x - 0.8, x + 0.8, G + 0.36, G + 0.42, z - 0.72, z - 0.48, col),
    span(x - 0.8, x + 0.8, G + 0.36, G + 0.42, z + 0.48, z + 0.72, col),
    span(x - 0.62, x - 0.5, G, G + 0.62, z - 0.6, z + 0.6, c('pile')),
    span(x + 0.5, x + 0.62, G, G + 0.62, z - 0.6, z + 0.6, c('pile')),
  ];
}

/** A beach umbrella: striped canopy in sectors on a pole. */
export function umbrella(x, y, z, colA, colB, { r = 1.15, h = 2.1, tilt = 0 } = {}) {
  const out = [cyl(0.04, 0.04, h + 0.1, 0, 0, 0, c('woodWhite'), 5)];
  // Eight wedges: a cone cut in sectors so the stripes are geometry.
  for (let i = 0; i < 8; i++) {
    out.push(sector(r, 0.5, h - 0.38, (i / 8) * Math.PI * 2, Math.PI / 4, i % 2 ? colB : colA));
  }
  for (const geo of out) { geo.rotateZ(tilt); geo.translate(x, y, z); }
  return out;
}

export function createBeachShacks(block, rng) {
  const B = halfOf(block);
  const lo = -B.hx + IN;
  const hi = B.hx - IN;
  const parts = [];
  const glow = [];
  parts.push(span(lo, hi, G - 0.04, G, lo, hi, tint('sand', rng, 0.02)));
  // Drifts: a few lighter and darker patches, so the lot is not one flat tan.
  for (let i = 0; i < 7; i++) {
    const r = rng.range(0.8, 1.7);
    const u = rng.range(lo + r, hi - r);
    const v = rng.range(lo + r, hi - r);
    parts.push(ball(r, u, G - 0.02, v, c(rng.pick(['sandLight', 'sandDark'])), { sy: 0.06, sx: rng.range(0.8, 1.3) }));
  }
  // Three shacks: two along the back and one on the -X side, leaving the +X+Z quarter low and open
  // for the taco stand, where the camera looks in.
  const back = shack(parts, glow, rng, { x: lo + rng.range(2.1, 2.5), z: lo + rng.range(1.9, 2.3), w: rng.range(3.4, 4.2), d: rng.range(2.8, 3.4), h: rng.range(2.3, 3.2) });
  shack(parts, glow, rng, { x: hi - rng.range(2.2, 2.7), z: lo + rng.range(1.8, 2.4), w: rng.range(3.4, 4.4), d: rng.range(2.6, 3.3), h: rng.range(2.0, 2.8) });
  shack(parts, glow, rng, { x: lo + rng.range(1.9, 2.3), z: hi - rng.range(2.2, 3.0), w: rng.range(3.0, 3.6), d: rng.range(2.6, 3.2), h: rng.range(2.0, 2.5) });

  // The stand: a counter open on the two near faces under a striped awning, and a sign on the roof.
  const sx = hi - 2.6 + rng.range(-0.3, 0.2);
  const sz = hi - 2.9 + rng.range(-0.3, 0.2);
  const w = 3.6, d = 2.5, h = 2.35;
  const wall = tint(rng.pick(['shackCoral', 'shackMustard', 'shackTeal']), rng, 0.03);
  const [sa, sb] = rng.pick([['stripeRed', 'stripeWhite'], ['stripeTeal', 'stripeWhite'], ['stripeYellow', 'stripeWhite'], ['stripeBlue', 'stripeWhite']]).map(c);
  parts.push(span(sx - w / 2, sx + w / 2, G, G + h, sz - d / 2, sz + d / 2, wall));
  parts.push(span(sx - w / 2 - 0.12, sx + w / 2 + 0.12, G + h, G + h + 0.16, sz - d / 2 - 0.12, sz + d / 2 + 0.12, c('tinGrey')));
  glow.push(span(sx - w / 2 + 0.35, sx + w / 2 - 0.35, G + 1.0, G + 1.75, sz + d / 2, sz + d / 2 + 0.04, c('glassLit')));
  parts.push(span(sx - w / 2 + 0.2, sx + w / 2 - 0.2, G + 0.88, G + 1.0, sz + d / 2, sz + d / 2 + 0.3, c('woodWhite')));
  parts.push(span(sx + w / 2, sx + w / 2 + 0.04, G + 1.0, G + 1.75, sz - d / 2 + 0.4, sz + d / 2 - 0.4, c('glass')));
  parts.push(...awning(sx - w / 2, sx + w / 2, G + h - 0.1, sz + d / 2, 0.95, 0.4, sa, sb, 'z'));
  parts.push(...awning(sz - d / 2, sz + d / 2, G + h - 0.1, sx + w / 2, 0.8, 0.35, sa, sb, 'x'));
  const text = rng.pick(['TACOS', 'FISH', 'CLAMS', 'DOGS', 'FRIES', 'CRAB']);
  const px = 0.19;
  const bw = wordWidth(text, px) + 0.6;
  const by = G + h + 1.15;
  parts.push(span(sx - bw / 2, sx + bw / 2, by - 0.68, by + 0.68, sz - 0.1, sz + 0.08, c('signBoard')));
  for (const s of [-1, 1]) parts.push(span(sx + s * (bw / 2 - 0.3) - 0.06, sx + s * (bw / 2 - 0.3) + 0.06, G + h, by - 0.68, sz - 0.06, sz + 0.04, c('iron')));
  glow.push(...word(text, sx, by, sz + 0.08, c(rng.pick(['neonYellow', 'neonOrange', 'neonPink'])), px, 'z', 0.08));
  const chase = loopPoints([[sx - bw / 2, by + 0.68], [sx + bw / 2, by + 0.68], [sx + bw / 2, by - 0.68], [sx - bw / 2, by - 0.68]], 0.42)
    .map(([u, y]) => bulb(u, y + 0.07, sz + 0.14, c('bulbWarm'), 0.14));

  // Tables out in front, a string of bulbs over them, and the yard's clutter.
  parts.push(...picnicTable(sx - 3.6, hi - 1.3, c('plankC')));
  parts.push(...umbrella(sx - 3.6, G, hi - 1.3, sa, sb, { r: 1.25, h: 2.3 }));
  const poles = [[lo + 0.5, hi - 0.5], [sx - w / 2 - 0.3, sz + d / 2 + 0.2], [lo + 0.6, lo + 4.9]];
  poles.forEach(([u, v]) => parts.push(cyl(0.06, 0.08, 3.3, u, G, v, c('pile'), 5)));
  for (let i = 0; i < poles.length - 1; i++) {
    const f = festoon([poles[i][0], G + 3.25, poles[i][1]], [poles[i + 1][0], G + 3.25, poles[i + 1][1]], 0.5,
      ['bulbWarm', 'neonPink', 'neonAqua', 'neonYellow'].map(c));
    parts.push(...f.wire);
    glow.push(...f.bulbs);
  }
  // Crates and a drum by the back shack, boards stuck in the sand.
  parts.push(box(0.7, 0.55, 0.7, back.x1 + 0.7, G, back.z1 - 0.4, c('plankB')));
  parts.push(box(0.6, 0.5, 0.6, back.x1 + 0.75, G + 0.55, back.z1 - 0.45, c('plankA')));
  parts.push(cyl(0.3, 0.3, 0.85, back.x1 + 1.5, G, back.z1 - 0.2, c('tinRust'), 8));
  for (let i = 0; i < 3; i++) {
    parts.push(...surfboard(-0.9 + i * 0.75, G - 0.25, 0.4 + rng.range(-0.3, 0.3), c(SURF[(i + rng.int(0, 4)) % SURF.length]),
      { face: 'z', lean: rng.range(-0.08, 0.12), len: rng.range(2.1, 2.6), stripe: c('surfE') }));
  }
  parts.push(...palm(B, hi - 0.7, lo + 5.2, rng, rng.range(4.4, 5.4)));
  return assemble(block, 'boardwalk-shacks', { parts, glow, chase });
}

// --- 3. Arcade and souvenir fronts -----------------------------------------------------------------

const ARC_WALLS = ['arcCoral', 'arcMustard', 'arcTeal', 'arcCream', 'arcPink', 'arcNavy'];
const ARC_SIGNS = ['ARCADE', 'GAMES', 'PRIZES', 'CANDY', 'TAFFY', 'PHOTOS', 'PIZZA', 'FUDGE', 'GIFTS', 'TATTOO', 'BINGO', 'SKEE', 'FRIES', 'SODA'];

/** A five-point star, standing in XY and `t` thick. */
export function star(R, t, col) {
  const pts = Array.from({ length: 10 }, (_, i) => {
    const a = Math.PI / 2 + (i / 10) * Math.PI * 2;
    const r = i % 2 ? R * 0.45 : R;
    return [Math.cos(a) * r, Math.sin(a) * r];
  });
  return prism(pts, t, col);
}

export function createArcadeRow(block, rng) {
  const B = halfOf(block);
  const lo = -B.hx + IN;
  const hi = B.hx - IN;
  const parts = [];
  const glow = [];
  const chase = [];
  const n = rng.int(3, 4);
  const cuts = [lo];
  for (let i = 1; i < n; i++) cuts.push(lo + ((hi - lo) * i) / n + rng.range(-0.5, 0.5));
  cuts.push(hi);
  const names = [...ARC_SIGNS].sort(() => rng.next() - 0.5);
  const walls = [...ARC_WALLS].sort(() => rng.next() - 0.5);
  const z0 = lo;
  let chased = 0;
  for (let i = 0; i < n; i++) {
    const x0 = cuts[i];
    const x1 = cuts[i + 1];
    const w = x1 - x0;
    const mid = (x0 + x1) / 2;
    const z1 = hi - 0.9 - rng.range(0, 0.7);
    const style = rng.int(0, 2);
    const h = style === 0 ? rng.range(3.9, 4.6) : rng.range(3.0, 4.0);
    const wall = tint(walls[i % walls.length], rng, 0.03);
    const board = c('signBoard');
    const [sa, sb] = rng.pick(STRIPES).map(c);
    const neon = c(rng.pick(NEONS));
    const top = G + h;
    parts.push(span(x0, x1, G, top, z0, z1, wall));
    // The roof: a deck inside a parapet of the wall's colour.
    parts.push(span(x0 + 0.2, x1 - 0.2, top - 0.2, top + 0.03, z0 + 0.2, z1 - 0.2, c('roofDeck')));
    parts.push(span(x0, x1, top, top + 0.3, z1 - 0.2, z1, wall));
    parts.push(box(0.9, 0.5, 0.8, x0 + 0.9, top + 0.03, z0 + 1.2 + rng.range(0, 2), c('roofUnit')));
    // The shopfront: a lit window either side of a dark door, under the awning.
    const dw = Math.min(0.55, w * 0.16);
    glow.push(span(x0 + 0.25, mid - dw - 0.12, G + 0.45, G + 1.75, z1, z1 + 0.04, c('glassLit')));
    glow.push(span(mid + dw + 0.12, x1 - 0.25, G + 0.45, G + 1.75, z1, z1 + 0.04, c('glassLit')));
    parts.push(span(mid - dw, mid + dw, G, G + 1.75, z1, z1 + 0.05, c('door')));
    parts.push(span(x0 + 0.1, x1 - 0.1, G, G + 0.45, z1, z1 + 0.06, board));
    parts.push(...awning(x0 + 0.08, x1 - 0.08, G + 2.3, z1, 0.95, 0.42, sa, sb, 'z', 0.5));
    // The sign: a board on the parapet, stepped up in the middle on some, with the name lit.
    const text = names[i];
    const px = Math.min(0.2, (w - 0.7) / wordWidth(text, 1));
    const sw = wordWidth(text, px) + 0.44;
    const sh = px * 5 + 0.44;
    const sy = style === 0 ? top - sh / 2 - 0.12 : top + 0.3 + sh / 2 - (style === 1 ? 0.5 : 0);
    if (style !== 0) parts.push(span(mid - sw / 2 - 0.25, mid + sw / 2 + 0.25, top, sy + sh / 2 + 0.22, z1 - 0.3, z1 - 0.02, wall));
    parts.push(span(mid - sw / 2, mid + sw / 2, sy - sh / 2, sy + sh / 2, z1 - 0.25, z1 + 0.09, board));
    glow.push(...word(text, mid, sy, z1 + 0.09, neon, px, 'z', 0.07));
    if (chased < 2 && (style !== 0 || i === n - 1)) {
      chased += 1;
      chase.push(...loopPoints([[mid - sw / 2 - 0.1, sy + sh / 2 + 0.1], [mid + sw / 2 + 0.1, sy + sh / 2 + 0.1],
        [mid + sw / 2 + 0.1, sy - sh / 2 - 0.1], [mid - sw / 2 - 0.1, sy - sh / 2 - 0.1]], 0.4)
        .map(([u, y]) => bulb(u, y + 0.07, z1 + 0.16, c('bulbWarm'), 0.13)));
    } else {
      glow.push(span(mid - sw / 2, mid + sw / 2, sy - sh / 2 - 0.12, sy - sh / 2 - 0.05, z1 + 0.02, z1 + 0.12, neon));
    }
    // Something on the roof: a star on a pole, a pair of dice, or a bulb arrow.
    const prop = rng.int(0, 3);
    const rx = mid + rng.range(-0.4, 0.4);
    const rz = z0 + (z1 - z0) * 0.55;
    if (prop === 0) {
      parts.push(cyl(0.07, 0.09, 1.9, rx, top, rz, c('iron'), 5));
      const s = star(0.95, 0.16, c('gold'));
      s.rotateY(Math.PI / 4);
      s.translate(rx, top + 2.5, rz);
      parts.push(s);
      const s2 = star(0.55, 0.05, c('neonYellow'));
      s2.rotateY(Math.PI / 4);
      s2.translate(rx + 0.08, top + 2.5, rz + 0.08);
      glow.push(s2);
    } else if (prop === 1) {
      for (const [k, dx, dz, yaw, sz] of [[0, -0.5, 0.2, 0.5, 1.15], [1, 0.75, -0.1, -0.3, 0.95]]) {
        const die = box(sz, sz, sz, 0, 0, 0, c(k ? 'rideRed' : 'rideWhite'));
        const pip = (u, v, y) => span(u - 0.1, u + 0.1, y, y + 0.02, v - 0.1, v + 0.1, c(k ? 'rideWhite' : 'eye'));
        const pips = [[0, 0], [-0.3, -0.3], [0.3, 0.3]].slice(0, k ? 3 : 1).map(([u, v]) => pip(u * sz, v * sz, sz));
        const face = [[-0.27, 0.27], [0.27, 0.27], [-0.27, 0.73], [0.27, 0.73]].map(([u, y]) => span(u * sz - 0.09, u * sz + 0.09, y * sz - 0.09, y * sz + 0.09, sz / 2, sz / 2 + 0.02, c(k ? 'rideWhite' : 'eye')));
        for (const g of [die, ...pips, ...face]) { g.rotateY(yaw); g.translate(rx + dx, top + 0.03, rz + dz); parts.push(g); }
      }
    } else if (prop === 2) {
      // The arrow: a board on a post pointing down at the door, edged in bulbs.
      const ay = top + 1.2;
      const az = z1 - 0.9;
      parts.push(cyl(0.06, 0.06, 1.2, rx, top, az - 0.1, c('iron'), 5));
      const arrow = prism([[-0.4, 1.3], [0.4, 1.3], [0.4, 0.2], [0.85, 0.2], [0, -0.75], [-0.85, 0.2], [-0.4, 0.2]], 0.14, c('stripeRed'));
      arrow.translate(rx, ay + 0.75, az);
      parts.push(arrow);
      const lamp = prism([[-0.22, 1.12], [0.22, 1.12], [0.22, 0.05], [0.5, 0.05], [0, -0.48], [-0.5, 0.05], [-0.22, 0.05]], 0.05, c('neonYellow'));
      lamp.translate(rx, ay + 0.75, az + 0.08);
      glow.push(lamp);
    }
    // The end of the terrace shows its side: a second front on +X.
    if (i === n - 1) {
      const side = names[n];
      const spx = Math.min(0.22, (z1 - z0 - 1.5) / wordWidth(side, 1));
      const zc = (z0 + z1) / 2;
      const ssw = wordWidth(side, spx) + 0.5;
      parts.push(span(x1 - 0.02, x1 + 0.09, top - spx * 5 - 0.75, top - 0.2, zc - ssw / 2, zc + ssw / 2, board));
      glow.push(...word(side, x1 + 0.09, top - spx * 2.5 - 0.47, zc, c(rng.pick(NEONS)), spx, 'x', 0.07));
      glow.push(span(x1, x1 + 0.04, G + 0.45, G + 1.75, z0 + 0.5, z1 - 0.5, c('glassLit')));
      parts.push(span(x1, x1 + 0.06, G, G + 0.45, z0 + 0.3, z1 - 0.3, board));
      for (let m = 1; m < 4; m++) {
        const zz = z0 + 0.5 + ((z1 - z0 - 1) * m) / 4;
        parts.push(span(x1, x1 + 0.06, G + 0.45, G + 1.75, zz - 0.07, zz + 0.07, board));
      }
      parts.push(...awning(z0 + 0.2, z1 - 0.2, G + 2.42, x1, 0.85, 0.4, sa, sb, 'x', 0.5));
    }
  }
  return assemble(block, 'boardwalk-arcades', { parts, glow, chase });
}

// --- 4. Stilted bungalows --------------------------------------------------------------------------

function bungalow(parts, glow, rng, { x, z, w, d, legs }) {
  const x0 = x - w / 2, x1 = x + w / 2, z0 = z - d / 2, z1 = z + d / 2;
  const deck = 1.25;                              // the porch, on the +Z side
  const fy = G + legs;                            // floor level
  const h = rng.range(1.9, 2.3);
  const wallName = rng.pick(SHACK_WALLS);
  const wall = tint(wallName, rng, 0.04);
  const trim = c('woodWhite');
  const pile = c('pile');
  // Pilings, three by three, and a cross brace on each face the camera has.
  for (const u of [x0 + 0.15, x, x1 - 0.15]) {
    for (const v of [z0 + 0.15, z, z1 + deck - 0.15]) parts.push(cyl(0.11, 0.13, legs, u, G, v, pile, 6));
  }
  parts.push(timber([x0 + 0.15, G + 0.2, z1 + deck - 0.15], [x, fy - 0.15, z1 + deck - 0.15], 0.09, pile));
  parts.push(timber([x1 - 0.15, G + 0.2, z1 + deck - 0.15], [x, fy - 0.15, z1 + deck - 0.15], 0.09, pile));
  parts.push(timber([x1 - 0.15, G + 0.2, z0 + 0.15], [x1 - 0.15, fy - 0.15, z], 0.09, pile));
  parts.push(timber([x1 - 0.15, G + 0.2, z1 + deck - 0.15], [x1 - 0.15, fy - 0.15, z], 0.09, pile));
  // The floor and porch, then the house on it.
  parts.push(span(x0 - 0.1, x1 + 0.1, fy, fy + 0.18, z0 - 0.1, z1 + deck, c('plankA')));
  const base = fy + 0.18;
  parts.push(span(x0, x1, base, base + h, z0, z1, wall));
  parts.push(span(x1 - 0.1, x1 + 0.04, base, base + h, z1 - 0.1, z1 + 0.04, trim));
  const axis = rng.chance(0.6) ? 'x' : 'z';
  parts.push(...gableRoof(x0, x1, z0, z1 + (axis === 'x' ? 0 : 0), base + h, rng.range(0.85, 1.2), tint(rng.pick(TIN), rng, 0.04), wall, axis, 0.42));
  const doorCol = c(rng.pick(SHACK_WALLS.filter((n) => n !== wallName)));
  const dx = x0 + w * 0.3;
  parts.push(span(dx - 0.34, dx + 0.34, base, base + 1.4, z1, z1 + 0.05, doorCol));
  const lit = rng.chance(0.45);
  (lit ? glow : parts).push(span(x0 + w * 0.55, x1 - 0.35, base + 0.55, base + 1.35, z1, z1 + 0.04, c(lit ? 'glassLit' : 'glass')));
  parts.push(span(x1, x1 + 0.04, base + 0.6, base + 1.3, z - 0.55, z + 0.55, c('glass')));
  // The porch rail, with a gap where the stairs come up at the +X end.
  const ry = base + 0.72;
  const zf = z1 + deck - 0.06;
  parts.push(span(x0, x1 - 1.0, ry, ry + 0.08, zf - 0.04, zf + 0.04, trim));
  for (let u = x0; u <= x1 - 0.95; u += (w - 1.0) / 4) parts.push(span(u - 0.04, u + 0.04, base, ry, zf - 0.04, zf + 0.04, trim));
  parts.push(span(x0 - 0.04, x0 + 0.04, ry, ry + 0.08, z1, zf, trim));
  // Stairs down to the sand, toward the camera.
  const steps = Math.ceil(legs / 0.3);
  for (let s = 0; s < steps; s++) {
    const y1 = fy + 0.18 - (s + 1) * ((legs + 0.18) / (steps + 1));
    parts.push(span(x1 - 0.95, x1 - 0.05, y1 - 0.1, y1, zf + s * 0.3, zf + (s + 1) * 0.3, c('plankC')));
  }
  parts.push(timber([x1 - 0.02, fy + 0.1, zf], [x1 - 0.02, G + 0.1, zf + steps * 0.3], 0.1, pile));
  // Under the house: a kayak or a couple of boards out of the sun.
  if (rng.chance(0.6)) parts.push(ball(1, x - 0.2, G + 0.22, z, c(rng.pick(SURF)), { sx: 1.5, sy: 0.2, sz: 0.33 }));
  else parts.push(...surfboard(x0 + 0.9, G, z1 - 0.2, c(rng.pick(SURF)), { lean: 0.5, stripe: c('surfE') }));
}

export function createStiltRow(block, rng) {
  const B = halfOf(block);
  const lo = -B.hx + IN;
  const hi = B.hx - IN;
  const parts = [];
  const glow = [];
  parts.push(span(lo, hi, G - 0.04, G, lo, hi, tint('sand', rng, 0.02)));
  for (let i = 0; i < 8; i++) {
    const r = rng.range(0.9, 1.8);
    parts.push(ball(r, rng.range(lo + r, hi - r), G - 0.02, rng.range(lo + r, hi - r), c(rng.pick(['sandLight', 'sandDark'])),
      { sy: 0.07, sx: rng.range(0.8, 1.4) }));
  }
  // Two rows, the back one on taller legs so its houses show over the front row's roofs.
  const split = rng.range(-0.5, 0.5);
  const lots = [
    { x: (lo + split) / 2 - 0.1, z: lo + 2.0, w: split - lo - 1.0, d: 3.0, legs: rng.range(2.3, 2.9) },
    { x: (split + hi) / 2 + 0.1, z: lo + 2.0, w: hi - split - 1.0, d: 3.0, legs: rng.range(2.3, 2.9) },
    { x: (lo + split) / 2 - 0.1, z: 1.9, w: split - lo - 1.2, d: 2.7, legs: rng.range(1.2, 1.6) },
    { x: (split + hi) / 2 + 0.1, z: 1.9, w: hi - split - 1.2, d: 2.7, legs: rng.range(1.2, 1.6) },
  ];
  if (rng.chance(0.35)) lots.splice(rng.int(2, 3), 1);     // a gap in the front row, sometimes
  lots.forEach((lot) => bungalow(parts, glow, rng, lot));
  // Dune grass, a rope fence along the front, and a palm.
  for (let i = 0; i < 16; i++) {
    const u = rng.range(lo + 0.3, hi - 0.3);
    const v = rng.range(hi - 1.5, hi - 0.4);
    for (let k = 0; k < 3; k++) parts.push(cone(0.13, rng.range(0.3, 0.55), u + rng.jitter(0.2), G - 0.02, v + rng.jitter(0.2), c('duneGrass'), 4));
  }
  const posts = [];
  for (let u = lo + 0.3; u <= hi - 0.2; u += (hi - lo - 0.6) / 6) posts.push(u);
  posts.forEach((u) => parts.push(cyl(0.07, 0.08, 0.75, u, G, hi - 0.25, c('pile'), 5)));
  for (let i = 0; i < posts.length - 1; i++) {
    const m = (posts[i] + posts[i + 1]) / 2;
    parts.push(beam([posts[i], G + 0.68, hi - 0.25], [m, G + 0.5, hi - 0.25], 0.03, c('rope'), 3));
    parts.push(beam([m, G + 0.5, hi - 0.25], [posts[i + 1], G + 0.68, hi - 0.25], 0.03, c('rope'), 3));
  }
  parts.push(...palm(B, hi - 0.8, -0.8, rng));
  if (lots.length === 3) parts.push(...palm(B, lots[2].x < 0 ? hi - 2.6 : lo + 2.4, 2.4, rng, rng.range(4.8, 5.8)));
  return assemble(block, 'boardwalk-stilts', { parts, glow });
}
