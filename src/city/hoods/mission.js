import * as THREE from 'three';
import { KERB_H } from '../ground.js';
import { treeParts } from '../props.js';
import { COLORS } from './mission.colors.js';
import {
  tbox, cyl, ball, dome, strut, flat, quadX, quadY, quadZ, gable, pyramid, arch, vault, text, windows, round,
  flagSet, assemble, addMover, glowOf,
} from './campus-kit.js';

// **La Misión**: the metro's Latino neighbourhood. Hot stucco in a row, terracotta on anything that
// slopes, a whitewashed church with two bell towers, a market hall, and cut paper across every
// street. Tyler, 2026-12-27: "a proper like Latino Hispanic town that has some [papel picado] and
// stuff like that. It's like visually very striking and fun", and of the hoods in general: "we
// could introduce different flora" (the palms here are the one tree, `treeParts`, grown leggy the
// way the boardwalk's are).
//
// The papel picado is the hood's edge marker, as the lanterns are Chinatown's: `dress` strings it
// where two of the hood's blocks face each other across a street, so it stops where the hood does.
// Every paper is one instance of one `flagSet` and waves; the strings and their posts are static.
//
// The kit contract is hoods/README.md's. The camera sees +X and +Z, so fronts face those.

const c = (name) => {
  if (!COLORS[name]) throw new Error(`mission colour: ${name}`);
  return COLORS[name];
};
const FLOOR = KERB_H + 0.03;
const PAINT = FLOOR + 0.012;
const INSET = 0.04;
const STUCCO = ['stuccoPink', 'stuccoTeal', 'stuccoGold', 'stuccoBlue', 'stuccoLime', 'stuccoCoral', 'stuccoViolet'];
const PAPER = ['paperPink', 'paperOrange', 'paperYellow', 'paperGreen', 'paperTeal', 'paperViolet', 'paperRed', 'paperWhite'];
const DOORS = ['door', 'doorBlue', 'doorGreen'];
const SHOPS = ['TACOS', 'PAN', 'FRUTAS', 'CAFE', 'FLORES', 'DULCES', 'TORTAS', 'MODA'];

const slab = (b, col) => tbox(b.x1 - b.x0 - 2 * INSET, FLOOR, b.z1 - b.z0 - 2 * INSET, b.cx, 0, b.cz, 0, col);
const box = (x0, x1, y0, y1, z0, z1, col) => tbox(x1 - x0, y1 - y0, z1 - z0, (x0 + x1) / 2, y0, (z0 + z1) / 2, 0, col);
const panes = (parts, glow, rng, face, at, u0, u1, y0, y1, o) => windows(parts, glow, rng, face, at, u0, u1, y0, y1,
  { glass: c('glass'), litCol: c('lit'), lit: 0.35, ...o });
/** A disc on a +Z wall. */
const discZ = (r, x, y, z, col, seg = 18) => {
  const g = new THREE.CircleGeometry(r, seg);
  g.translate(x, y, z);
  return round(g, col);
};
const palm = (parts, x, z, rng, height = rng.range(3.8, 5.0)) => {
  parts.push(...treeParts(x, z, rng, { height, trunk: 0.72, canopy: c('palm') }));
};
/** A terracotta pot of marigolds or an agave. */
const pot = (parts, x, z, rng) => {
  parts.push(cyl(0.26, 0.19, 0.4, x, FLOOR, z, c('pot'), 8));
  if (rng.chance(0.5)) parts.push(ball(0.27, x, FLOOR + 0.52, z, c('marigold'), 7));
  else parts.push(cyl(0, 0.3, 0.6, x, FLOOR + 0.38, z, c('agave'), 6));
};

/**
 * Papel picado between two points: the string (into `parts`) and a paper every `pitch` along it
 * (into `flags`, for one `flagSet`). The string sags by `sag` at its middle.
 */
function picado(parts, flags, rng, a, b, { sag = 0.7, pitch = 0.78, w = 0.58, h = 0.72 } = {}) {
  const dx = b[0] - a[0]; const dz = b[2] - a[2];
  const len = Math.hypot(dx, dz);
  const n = Math.max(2, Math.round(len / pitch));
  const at = (t) => [a[0] + dx * t, a[1] + (b[1] - a[1]) * t - sag * 4 * t * (1 - t), a[2] + dz * t];
  const SEG = 6;
  for (let k = 0; k < SEG; k++) parts.push(strut(at(k / SEG), at((k + 1) / SEG), 0.025, c('iron')));
  const yaw = Math.atan2(-dz, dx);
  const start = rng.int(0, PAPER.length - 1);
  for (let k = 0; k < n; k++) {
    const p = at((k + 0.5) / n - (w / 2) / len);
    flags.push({ x: p[0], y: p[1] - 0.02, z: p[2], yaw, col: c(PAPER[(start + k) % PAPER.length]), w, h });
  }
}
const papers = (built, flags, name) => {
  if (!flags.length) return;
  const set = flagSet(flags, { x: built.entry.x, z: built.entry.z }, { shape: 'banner', name, unlit: true });
  addMover(built, set.mesh, set.update);
};

/**
 * One stucco house: a painted box with a parapet, a door under a tile eave, a grilled window with a
 * flower box, and (on a shop) its name over the door. `face` is the wall the front is on.
 */
function casa(parts, glow, rng, { x0, x1, z0, z1, h, wall, face = 'z', shop = null, floors = 1 }) {
  const z = face === 'z';
  parts.push(box(x0, x1, FLOOR, FLOOR + h, z0, z1, c(wall)));
  parts.push(box(x0 - 0.06, x1 + 0.06, FLOOR + h, FLOOR + h + 0.26, z0 - 0.06, z1 + 0.06, c('trim')));
  parts.push(box(x0 + 0.25, x1 - 0.25, FLOOR + h + 0.26, FLOOR + h + 0.3, z0 + 0.25, z1 - 0.25, c('roof')));
  parts.push(box(x0 - 0.03, x1 + 0.03, FLOOR, FLOOR + 0.45, z0 - 0.03, z1 + 0.03, c('whiteShade')));
  const at = z ? z1 : x1;
  const [u0, u1] = z ? [x0, x1] : [z0, z1];
  const w = u1 - u0;
  const du = u0 + w * (rng.chance(0.5) ? 0.3 : 0.7);
  const wu = u0 + w * (du < (u0 + u1) / 2 ? 0.72 : 0.28);
  const out = 0.04;
  arch(parts, face, at + 0.03, du, FLOOR, 0.95, 1.5, c(rng.pick(DOORS)), c('trim'), out);
  // The eave: a strip of tile on a board, over the door and the window both.
  const eave = (a, b, y) => (z
    ? box(a, b, y, y + 0.14, at, at + 0.55, c('tile'))
    : box(at, at + 0.55, y, y + 0.14, a, b, c('tile')));
  parts.push(eave(u0 + 0.15, u1 - 0.15, FLOOR + 2.45));
  const pane = z ? quadZ : quadX;
  const lit = rng.chance(0.4);
  // The window keeps clear of the door's frame (0.625 either side of the door) on a narrow house,
  // and sits on a plane of its own: the frame is at `at + 0.07` (tools/zfight.mjs found the two
  // sharing it on a 2.7-unit front).
  const hw = Math.min(0.5, Math.abs(wu - du) - 0.7);
  (lit ? glow : parts).push(pane(wu - hw, wu + hw, FLOOR + 0.95, FLOOR + 1.95, at + out + 0.015, c(lit ? 'lit' : 'glass')));
  for (let k = 0; k < 4; k++) {
    const g = wu - hw + (k + 0.5) * hw * 0.5;
    parts.push(pane(g - 0.025, g + 0.025, FLOOR + 0.95, FLOOR + 1.95, at + out + 0.045, c('iron')));
  }
  const fb = z ? box(wu - 0.6, wu + 0.6, FLOOR + 0.68, FLOOR + 0.9, at, at + 0.24, c('pot'))
    : box(at, at + 0.24, FLOOR + 0.68, FLOOR + 0.9, wu - 0.6, wu + 0.6, c('pot'));
  parts.push(fb);
  for (let k = 0; k < 3; k++) {
    const g = wu - 0.4 + k * 0.4;
    parts.push(z ? ball(0.15, g, FLOOR + 0.98, at + 0.12, c(rng.pick(['marigold', 'paperPink', 'paperRed'])), 6)
      : ball(0.15, at + 0.12, FLOOR + 0.98, g, c(rng.pick(['marigold', 'paperPink', 'paperRed'])), 6));
  }
  if (shop && w > shop.length * 0.5) {
    glow.push(...text(shop, 0.1, c(rng.pick(['sign', 'signPink', 'signTeal'])),
      z ? { x: (u0 + u1) / 2, y: FLOOR + 2.95, z: at + 0.03, face: 'z' } : { x: at + 0.03, y: FLOOR + 2.95, z: (u0 + u1) / 2, face: 'x' }));
  }
  for (let f = 1; f < floors; f++) {
    panes(parts, glow, rng, face, at + 0.01, u0 + 0.3, u1 - 0.3, FLOOR + 0.6 + f * 2.75, FLOOR + 1.9 + f * 2.75,
      { cols: Math.max(1, Math.round(w / 1.7)), rows: 1 });
  }
}

// --- Fillers ------------------------------------------------------------------------------------
/** A row of low shops on the +Z front, a taller row behind them fronting +X. */
function createCasas(block, rng) {
  const b = block.bounds;
  const { x0, x1, z0, z1 } = b;
  const parts = [slab(b, c('plaza'))];
  const glow = [];
  const walls = [...STUCCO].sort(() => rng.next() - 0.5);
  const fz0 = z1 - 5.6; const fz1 = z1 - 1.0;
  let x = x0 + 0.9; let k = 0;
  while (x < x1 - 2.4) {
    const w = Math.min(x1 - 0.9 - x, rng.range(2.6, 3.9));
    const end = x1 - 0.9 - (x + w) < 2.4 ? x1 - 0.9 : x + w;
    casa(parts, glow, rng, { x0: x, x1: end, z0: fz0 + rng.range(0, 0.5), z1: fz1, h: rng.range(3.3, 4.0), wall: walls[k % walls.length], shop: rng.pick(SHOPS) });
    x = end; k += 1;
  }
  let zz = z0 + 0.9;
  while (zz < fz0 - 2.2) {
    const d = Math.min(fz0 - 0.2 - zz, rng.range(2.8, 3.8));
    const end = fz0 - 0.2 - (zz + d) < 2.2 ? fz0 - 0.2 : zz + d;
    casa(parts, glow, rng, { x0: x0 + 0.9, x1: x1 - 1.0 - rng.range(0, 0.5), z0: zz, z1: end, h: rng.range(5.6, 6.6), wall: walls[k % walls.length], face: 'x', floors: 2, shop: rng.pick(SHOPS) });
    zz = end; k += 1;
  }
  for (const u of [x0 + 1.6, x1 - 1.6]) pot(parts, u, z1 - 0.55, rng);
  const built = assemble('mission-casas', block, parts, glow);
  return built;
}

/** One long building whose whole +Z wall is a mural, a taqueria on its +X end. */
function createMural(block, rng) {
  const b = block.bounds;
  const { x0, x1, z0, z1 } = b;
  const parts = [slab(b, c('plaza'))];
  const glow = [];
  const hx0 = x0 + 0.9; const hx1 = x1 - 1.6; const hz0 = z0 + 0.9; const hz1 = z1 - 2.6; const top = FLOOR + 6.2;
  const wall = rng.pick(['stuccoCoral', 'stuccoGold', 'stuccoPink']);
  parts.push(box(hx0, hx1, FLOOR, top, hz0, hz1, c(wall)));
  parts.push(box(hx0 - 0.06, hx1 + 0.06, top, top + 0.26, hz0 - 0.06, hz1 + 0.06, c('trim')));
  parts.push(box(hx0 + 0.25, hx1 - 0.25, top + 0.26, top + 0.3, hz0 + 0.25, hz1 - 0.25, c('roof')));
  // The mural, back to front: sky, a sun and its rays, two hills, cacti, a band of cut-paper squares.
  const m0 = hx0 + 0.35; const m1 = hx1 - 0.35; const y0 = FLOOR + 0.5; const y1 = top - 0.35; const F = hz1;
  parts.push(quadZ(m0, m1, y0, y1, F + 0.02, c('muralSky')));
  const sx = m0 + (m1 - m0) * rng.range(0.55, 0.72); const sy = y0 + (y1 - y0) * 0.62;
  for (let k = 0; k < 10; k++) {
    const a = (k / 10) * Math.PI * 2;
    const g = quadZ(-0.13, 0.13, 1.45, 2.3, 0, c('muralRay'));
    g.rotateZ(a);
    g.translate(sx, sy, F + 0.03);
    // Kept inside the frame: a ray past the wall's edge would hang in the air.
    g.computeBoundingBox();
    if (g.boundingBox.min.x > m0 && g.boundingBox.max.x < m1 && g.boundingBox.max.y < y1 && g.boundingBox.min.y > y0) parts.push(g);
  }
  parts.push(discZ(1.25, sx, sy, F + 0.04, c('muralSun')));
  parts.push(quadZ(m0, m0 + (m1 - m0) * 0.55, y0, y0 + 1.5, F + 0.05, c('muralHill')));
  parts.push(quadZ(m0 + (m1 - m0) * 0.4, m1, y0, y0 + 0.95, F + 0.06, c('muralBand')));
  for (const t of [0.14, 0.34, 0.86]) {
    const u = m0 + (m1 - m0) * t; const hgt = rng.range(1.6, 2.5);
    parts.push(quadZ(u - 0.2, u + 0.2, y0, y0 + hgt, F + 0.07, c('muralCactus')));
    parts.push(quadZ(u - 0.62, u - 0.2, y0 + hgt * 0.45, y0 + hgt * 0.45 + 0.26, F + 0.07, c('muralCactus')));
    parts.push(quadZ(u - 0.62, u - 0.38, y0 + hgt * 0.45, y0 + hgt * 0.8, F + 0.07, c('muralCactus')));
    parts.push(quadZ(u + 0.2, u + 0.58, y0 + hgt * 0.3, y0 + hgt * 0.3 + 0.26, F + 0.07, c('muralCactus')));
    parts.push(quadZ(u + 0.36, u + 0.58, y0 + hgt * 0.3, y0 + hgt * 0.68, F + 0.07, c('muralCactus')));
  }
  const n = Math.floor((m1 - m0) / 0.62);
  for (let k = 0; k < n; k++) {
    parts.push(quadZ(m0 + 0.1 + k * 0.62, m0 + 0.56 + k * 0.62, y1 - 0.62, y1 - 0.12, F + 0.08, c(PAPER[k % PAPER.length])));
  }
  // The taqueria on the +X end: a door, a lit window, a striped awning and its name.
  const tz = (hz0 + hz1) / 2;
  arch(parts, 'x', hx1 + 0.03, tz - 1.6, FLOOR, 0.95, 1.5, c('doorBlue'), c('trim'), 0.04);
  glow.push(quadX(tz - 0.6, tz + 2.2, FLOOR + 0.9, FLOOR + 2.0, hx1 + 0.03, c('lit')));
  for (let k = 0; k < 8; k++) {
    parts.push(box(hx1, hx1 + 0.9, FLOOR + 2.4, FLOOR + 2.52, tz - 2.4 + k * 0.62, tz - 2.4 + (k + 1) * 0.62, c(k % 2 ? 'trim' : 'paperRed')));
  }
  glow.push(...text('TAQUERIA', 0.15, c('sign'), { x: hx1 + 0.03, y: FLOOR + 3.3, z: tz, face: 'x' }));
  panes(parts, glow, rng, 'x', hx1, hz0 + 0.5, hz1 - 0.5, FLOOR + 4.0, FLOOR + 5.4, { cols: 4, rows: 1 });
  for (const u of [m0 + 1, (m0 + m1) / 2, m1 - 1]) pot(parts, u, hz1 + 0.6, rng);
  palm(parts, x1 - 0.9, z1 - 1.0, rng);
  return assemble('mission-mural', block, parts, glow);
}

/** An arcaded courtyard: whitewash and tile round three sides of a patio with a tree and tables. */
function createPatio(block, rng) {
  const b = block.bounds;
  const { x0, x1, z0, z1 } = b;
  const parts = [slab(b, c('plaza'))];
  const glow = [];
  const flags = [];
  const h = 3.4; const d = 3.4;
  // Back wing along −Z, side wing along −X: an L open to the camera's corner.
  const wings = [
    { x0: x0 + 0.9, x1: x1 - 0.9, z0: z0 + 0.9, z1: z0 + 0.9 + d, axis: 'x', face: 'z' },
    { x0: x0 + 0.9, x1: x0 + 0.9 + d, z0: z0 + 0.9 + d, z1: z1 - 0.9, axis: 'z', face: 'x' },
  ];
  for (const w of wings) {
    parts.push(box(w.x0, w.x1, FLOOR, FLOOR + h, w.z0, w.z1, c('white')));
    parts.push(...gable(w.x0 - 0.2, w.x1 + 0.2, w.z0 - 0.2, w.z1 + 0.2, FLOOR + h, 1.1, w.axis, c('tile'), c('whiteShade')));
    const at = w.face === 'z' ? w.z1 : w.x1;
    const [u0, u1] = w.face === 'z' ? [w.x0 + (w.axis === 'x' ? d : 0), w.x1] : [w.z0, w.z1];
    const n = Math.max(2, Math.floor((u1 - u0) / 1.7));
    for (let k = 0; k < n; k++) {
      const u = u0 + ((k + 0.5) * (u1 - u0)) / n;
      arch(parts, w.face, at + 0.02, u, FLOOR, 1.0, 1.55, c(k % 3 === 1 ? 'lit' : 'dark'), c('whiteShade'), 0.03);
    }
  }
  const px = x0 + 0.9 + d + (x1 - x0 - d - 1.8) / 2; const pz = z0 + 0.9 + d + (z1 - z0 - d - 1.8) / 2;
  parts.push(flat(3.0, 3.0, px, PAINT, pz, c('plazaTile'), 8));
  parts.push(cyl(0.9, 1.0, 0.45, px - 0.6, FLOOR, pz - 0.6, c('white'), 10));
  parts.push(...treeParts(px - 0.6, pz - 0.6, rng, { height: rng.range(3.6, 4.4), trunk: 0.5 }));
  // Tables under paper-coloured umbrellas.
  for (const [dx, dz, col] of [[1.9, -0.2, 'paperPink'], [0.1, 2.0, 'paperTeal'], [2.2, 2.1, 'paperYellow']]) {
    parts.push(cyl(0.38, 0.38, 0.06, px + dx, FLOOR + 0.62, pz + dz, c('timber'), 8));
    parts.push(cyl(0.04, 0.04, 1.9, px + dx, FLOOR, pz + dz, c('iron'), 5));
    parts.push(cyl(0, 0.95, 0.42, px + dx, FLOOR + 1.75, pz + dz, c(col), 8));
  }
  for (const [u, v] of [[x1 - 1.2, z0 + 1.4 + d], [x0 + 1.4 + d, z1 - 1.2], [x1 - 1.3, z1 - 1.3]]) pot(parts, u, v, rng);
  // Paper across the patio from one wing's eave to the other's: square to the camera's diagonal, so
  // it is seen broadside. (Strung out to the open corner it lay along the view and drew as a line.)
  picado(parts, flags, rng, [x0 + 1.0 + d, FLOOR + h + 0.35, z1 - 1.6], [x1 - 1.6, FLOOR + h + 0.35, z0 + 1.0 + d], { sag: 0.6 });
  const built = assemble('mission-patio', block, parts, glow);
  papers(built, flags, 'mission-patio-papers');
  return built;
}

/** A vecindad: a two-storey row across the back, a yard in front with a food stand and paper over it. */
function createVecindad(block, rng) {
  const b = block.bounds;
  const { x0, x1, z0, z1 } = b;
  const parts = [slab(b, c('plaza'))];
  const glow = [];
  const flags = [];
  const walls = [...STUCCO].sort(() => rng.next() - 0.5);
  const bz1 = z0 + 0.9 + rng.range(4.2, 4.8);
  let x = x0 + 0.9; let k = 0;
  while (x < x1 - 2.6) {
    const w = Math.min(x1 - 0.9 - x, rng.range(2.9, 3.8));
    const end = x1 - 0.9 - (x + w) < 2.6 ? x1 - 0.9 : x + w;
    casa(parts, glow, rng, { x0: x, x1: end, z0: z0 + 0.9, z1: bz1 - rng.range(0, 0.4), h: rng.range(5.6, 6.5), wall: walls[k % walls.length], floors: 2, shop: rng.pick(SHOPS) });
    x = end; k += 1;
  }
  // The yard: tile underfoot, a tree in a whitewashed ring, a stand under a striped roof.
  const yz0 = bz1 + 0.5; const yz1 = z1 - 0.9;
  parts.push(quadY(x0 + 1.0, x1 - 1.0, yz0, yz1, PAINT, c('plazaTile')));
  const tx = x0 + 2.4; const tz = (yz0 + yz1) / 2 + 0.4;
  parts.push(cyl(0.8, 0.9, 0.4, tx, FLOOR, tz, c('white'), 10));
  parts.push(...treeParts(tx, tz, rng, { height: rng.range(3.4, 4.2), trunk: 0.5 }));
  const sx = x1 - 3.2; const sz = (yz0 + yz1) / 2;
  parts.push(box(sx - 1.1, sx + 1.1, FLOOR, FLOOR + 0.95, sz - 0.5, sz + 0.5, c(rng.pick(STUCCO))));
  parts.push(box(sx - 1.15, sx + 1.15, FLOOR + 0.95, FLOOR + 1.02, sz - 0.55, sz + 0.55, c('timber')));
  for (const [dx, dz] of [[-1.05, -0.45], [1.05, -0.45], [-1.05, 0.45], [1.05, 0.45]]) parts.push(cyl(0.04, 0.04, 1.3, sx + dx, FLOOR + 1.02, sz + dz, c('iron'), 5));
  for (let i = 0; i < 6; i++) {
    parts.push(box(sx - 1.3 + i * (2.6 / 6), sx - 1.3 + (i + 1) * (2.6 / 6), FLOOR + 2.32, FLOOR + 2.42, sz - 0.75, sz + 0.75, c(i % 2 ? 'trim' : 'paperRed')));
  }
  for (let i = 0; i < 4; i++) parts.push(ball(0.15, sx - 0.7 + i * 0.45, FLOOR + 1.15, sz + 0.2, c(['fruitRed', 'fruitYellow', 'fruitGreen', 'fruitOrange'][i]), 6));
  glow.push(ball(0.14, sx, FLOOR + 2.15, sz, c('lit'), 6));
  for (const [u, v] of [[x0 + 1.4, yz1 - 0.4], [x1 - 1.4, yz1 - 0.4], [(x0 + x1) / 2, yz1 - 0.4]]) pot(parts, u, v, rng);
  // Paper across the yard between two posts, side corner to side corner: broadside to the camera.
  const p0 = [x0 + 1.2, z1 - 1.2]; const p1 = [x1 - 1.2, yz0 + 0.4];
  for (const p of [p0, p1]) parts.push(cyl(0.05, 0.07, 4.3, p[0], FLOOR, p[1], c('iron'), 6));
  picado(parts, flags, rng, [p0[0], FLOOR + 4.3, p0[1]], [p1[0], FLOOR + 4.3, p1[1]], { sag: 0.7 });
  const built = assemble('mission-vecindad', block, parts, glow);
  papers(built, flags, 'mission-vecindad-papers');
  return built;
}

/** The corner tienda: one low store under a tiled hip roof, awnings and crates on both seen sides. */
function createTienda(block, rng) {
  const b = block.bounds;
  const { x0, x1, z0, z1 } = b;
  const parts = [slab(b, c('plaza'))];
  const glow = [];
  const hx0 = x0 + 0.9; const hx1 = x1 - 2.6; const hz0 = z0 + 0.9; const hz1 = z1 - 2.6; const eave = FLOOR + 3.3;
  const wall = rng.pick(STUCCO);
  parts.push(box(hx0, hx1, FLOOR, eave, hz0, hz1, c(wall)));
  parts.push(box(hx0 - 0.03, hx1 + 0.03, FLOOR, FLOOR + 0.5, hz0 - 0.03, hz1 + 0.03, c('whiteShade')));
  parts.push(pyramid(hx0 - 0.35, hx1 + 0.35, hz0 - 0.35, hz1 + 0.35, eave, 1.6, c('tile'), 0.45));
  // Each seen side: a wide lit shopfront, a door, a striped awning, crates of fruit on the pavement.
  const stripe = rng.pick(['paperRed', 'paperTeal', 'paperGreen', 'paperPink']);
  const front = (face) => {
    const zf = face === 'z';
    const at = zf ? hz1 : hx1;
    const [u0, u1] = zf ? [hx0, hx1] : [hz0, hz1];
    const pane = zf ? quadZ : quadX;
    glow.push(pane(u0 + 0.5, u1 - 2.2, FLOOR + 0.8, FLOOR + 2.1, at + 0.02, c('lit')));
    for (let k = 1; k < 4; k++) {
      const u = u0 + 0.5 + (k * (u1 - u0 - 2.7)) / 4;
      parts.push(pane(u - 0.04, u + 0.04, FLOOR + 0.8, FLOOR + 2.1, at + 0.035, c('timber')));
    }
    arch(parts, face, at + 0.02, u1 - 1.2, FLOOR, 0.95, 1.5, c(rng.pick(DOORS)), c('trim'), 0.03);
    const n = Math.floor((u1 - u0 - 0.4) / 0.6);
    for (let k = 0; k < n; k++) {
      const a = u0 + 0.2 + k * 0.6;
      parts.push(zf ? box(a, a + 0.6, FLOOR + 2.4, FLOOR + 2.52, at, at + 1.0, c(k % 2 ? 'trim' : stripe))
        : box(at, at + 1.0, FLOOR + 2.4, FLOOR + 2.52, a, a + 0.6, c(k % 2 ? 'trim' : stripe)));
    }
    for (let k = 0; k < 3; k++) {
      const u = u0 + 1.0 + k * 1.5; const fruit = rng.pick(['fruitRed', 'fruitOrange', 'fruitYellow', 'fruitGreen']);
      parts.push(zf ? box(u - 0.5, u + 0.5, FLOOR, FLOOR + 0.5, at + 1.2, at + 1.8, c('crate'))
        : box(at + 1.2, at + 1.8, FLOOR, FLOOR + 0.5, u - 0.5, u + 0.5, c('crate')));
      for (let i = 0; i < 2; i++) {
        parts.push(zf ? ball(0.2, u - 0.22 + i * 0.44, FLOOR + 0.62, at + 1.5, c(fruit), 6)
          : ball(0.2, at + 1.5, FLOOR + 0.62, u - 0.22 + i * 0.44, c(fruit), 6));
      }
    }
  };
  front('z'); front('x');
  // The name on a board over the corner, on the +Z side.
  parts.push(box(hx0 + 1.0, hx1 - 1.0, eave - 0.05, eave + 0.85, hz1 + 0.02, hz1 + 0.14, c('stuccoBlue')));
  glow.push(...text(rng.pick(['TIENDA', 'ABARROTES', 'LA ESQUINA']), 0.13, c('sign'), { x: (hx0 + hx1) / 2, y: eave + 0.4, z: hz1 + 0.16, face: 'z' }));
  palm(parts, x1 - 1.1, z1 - 1.1, rng);
  for (const [u, v] of [[x0 + 1.3, z1 - 0.9], [x1 - 0.9, z0 + 1.3]]) pot(parts, u, v, rng);
  return assemble('mission-tienda', block, parts, glow);
}

// --- Landmarks ----------------------------------------------------------------------------------
/** The mission church: two bell towers, a gabled front with a rose window, a tiled nave behind. */
function createChurch(block, rng) {
  const b = block.bounds;
  const { x0, x1, z0, z1, cx } = b;
  const parts = [slab(b, c('plaza'))];
  const glow = [];
  const fz = z1 - 3.6;                         // the front wall
  const nx0 = cx - 2.7; const nx1 = cx + 2.7; const nTop = FLOOR + 5.4;
  parts.push(box(nx0, nx1, FLOOR, nTop, z0 + 0.9, fz, c('white')));
  parts.push(...gable(nx0 - 0.25, nx1 + 0.25, z0 + 0.7, fz, nTop, 1.7, 'z', c('tile'), c('white')));
  for (let k = 0; k < 3; k++) arch(parts, 'x', nx1 + 0.02, z0 + 2.2 + k * 2.0, FLOOR + 1.6, 0.7, 1.5, c(k === 1 ? 'lit' : 'glass'), c('whiteShade'), 0.03);
  // The front: a raised gable wall, the door, the rose.
  parts.push(box(nx0, nx1, FLOOR, nTop + 1.0, fz, fz + 0.5, c('white')));
  parts.push(...gable(nx0, nx1, fz, fz + 0.5, nTop + 1.0, 1.5, 'z', c('whiteShade'), c('white')));
  arch(parts, 'z', fz + 0.52, cx, FLOOR + 0.3, 1.5, 2.0, c('door'), c('tile'), 0.03);
  glow.push(discZ(0.72, cx, nTop - 0.5, fz + 0.54, c('lit'), 12));
  parts.push(discZ(0.9, cx, nTop - 0.5, fz + 0.52, c('tile'), 12));
  parts.push(box(cx - 0.07, cx + 0.07, nTop + 2.5, nTop + 3.5, fz + 0.18, fz + 0.32, c('timber')));
  parts.push(box(cx - 0.35, cx + 0.35, nTop + 3.05, nTop + 3.19, fz + 0.18, fz + 0.32, c('timber')));
  // The towers, a belfry and a tiled dome on each.
  for (const s of [-1, 1]) {
    const tx0 = cx + s * 2.7 + (s < 0 ? -2.3 : 0); const tx1 = tx0 + 2.3; const tz0 = fz - 1.9; const tz1 = fz + 0.4;
    const tTop = FLOOR + 8.0 + (s < 0 ? 0.6 : 0);
    parts.push(box(tx0, tx1, FLOOR, tTop, tz0, tz1, c('white')));
    parts.push(box(tx0 - 0.1, tx1 + 0.1, tTop - 2.3, tTop - 2.15, tz0 - 0.1, tz1 + 0.1, c('tile')));
    parts.push(box(tx0 - 0.1, tx1 + 0.1, tTop, tTop + 0.15, tz0 - 0.1, tz1 + 0.1, c('tile')));
    arch(parts, 'z', tz1 + 0.02, (tx0 + tx1) / 2, tTop - 1.85, 0.8, 1.0, c('dark'), c('whiteShade'), 0.03);
    arch(parts, 'x', tx1 + 0.02, (tz0 + tz1) / 2, tTop - 1.85, 0.8, 1.0, c('dark'), c('whiteShade'), 0.03);
    parts.push(dome(1.05, (tx0 + tx1) / 2, tTop + 0.15, (tz0 + tz1) / 2, c('tile'), { seg: 12, rows: 5, squash: 1.15 }));
    parts.push(box((tx0 + tx1) / 2 - 0.05, (tx0 + tx1) / 2 + 0.05, tTop + 1.3, tTop + 2.0, (tz0 + tz1) / 2 - 0.05, (tz0 + tz1) / 2 + 0.05, c('timber')));
    parts.push(box((tx0 + tx1) / 2 - 0.25, (tx0 + tx1) / 2 + 0.25, tTop + 1.65, tTop + 1.75, (tz0 + tz1) / 2 - 0.05, (tz0 + tz1) / 2 + 0.05, c('timber')));
    glow.push(ball(0.2, (tx0 + tx1) / 2, tTop - 1.3, (tz0 + tz1) / 2 + 0.6, c('sign'), 6));
  }
  // The atrium: steps, tile paving, palms and pots.
  parts.push(box(cx - 1.6, cx + 1.6, FLOOR, FLOOR + 0.15, fz + 0.5, fz + 1.5, c('whiteShade')));
  parts.push(box(cx - 1.3, cx + 1.3, FLOOR + 0.15, FLOOR + 0.3, fz + 0.5, fz + 1.1, c('whiteShade')));
  parts.push(quadY(cx - 1.2, cx + 1.2, fz + 1.5, z1 - 0.5, PAINT, c('plazaTile')));
  palm(parts, x0 + 1.3, z1 - 1.3, rng, 5.0);
  palm(parts, x1 - 1.3, z1 - 1.3, rng, 4.4);
  for (const u of [cx - 1.8, cx + 1.8]) pot(parts, u, z1 - 1.0, rng);
  const built = assemble('mission-church', block, parts, glow);
  built.anchors = { doors: [{ x: cx, z: fz + 2.2 }] };
  return built;
}

/** The market hall: a vaulted shed open to +Z, awnings, fruit, piñatas on a string. */
function createMercado(block, rng) {
  const b = block.bounds;
  const { x0, x1, z0, z1, cx } = b;
  const parts = [slab(b, c('plaza'))];
  const glow = [];
  const flags = [];
  const hx0 = x0 + 0.9; const hx1 = x1 - 0.9; const hz0 = z0 + 0.9; const hz1 = z1 - 3.4; const eave = FLOOR + 3.6;
  parts.push(box(hx0, hx1, FLOOR, eave, hz0, hz1, c('stuccoGold')));
  parts.push(vault(hx0 - 0.2, hx1 + 0.2, (hz0 + hz1) / 2, (hz1 - hz0) / 2 + 0.2, eave, 1.9, c('stuccoTeal'), { seg: 10 }));
  // The +X end wall of the vault, as a stack of strips under the curve.
  for (let k = 0; k < 6; k++) {
    const y = eave + (k * 1.9) / 6; const half = ((hz1 - hz0) / 2) * Math.sqrt(1 - ((k + 0.5) / 6) ** 2);
    parts.push(quadX((hz0 + hz1) / 2 - half, (hz0 + hz1) / 2 + half, y, y + 1.9 / 6, hx1 + 0.01, c('stuccoGold')));
  }
  // The front: a sign board on the parapet, four dark bays, a striped awning over each.
  parts.push(box(cx - 2.6, cx + 2.6, eave, eave + 1.2, hz1 - 0.1, hz1 + 0.1, c('stuccoPink')));
  glow.push(...text('MERCADO', 0.2, c('sign'), { x: cx, y: eave + 0.6, z: hz1 + 0.12, face: 'z' }));
  const bay = (hx1 - hx0 - 0.6) / 4;
  for (let k = 0; k < 4; k++) {
    const a = hx0 + 0.3 + k * bay;
    (k % 2 ? glow : parts).push(quadZ(a + 0.15, a + bay - 0.15, FLOOR, FLOOR + 2.5, hz1 + 0.02, c(k % 2 ? 'lit' : 'dark')));
    for (let s = 0; s < 4; s++) {
      parts.push(box(a + 0.05 + (s * (bay - 0.1)) / 4, a + 0.05 + ((s + 1) * (bay - 0.1)) / 4, FLOOR + 2.6, FLOOR + 2.72, hz1, hz1 + 1.1,
        c(s % 2 ? 'trim' : PAPER[(k * 2 + 1) % PAPER.length])));
    }
    // A stall of crates in front of each bay.
    const fruit = ['fruitRed', 'fruitOrange', 'fruitYellow', 'fruitGreen'][k];
    parts.push(box(a + 0.3, a + bay - 0.3, FLOOR, FLOOR + 0.7, hz1 + 1.3, hz1 + 2.1, c('crate')));
    for (let i = 0; i < 3; i++) for (let j = 0; j < 2; j++) {
      parts.push(ball(0.2, a + 0.6 + i * ((bay - 1.2) / 2), FLOOR + 0.82, hz1 + 1.5 + j * 0.4, c(fruit), 6));
    }
  }
  panes(parts, glow, rng, 'x', hx1, hz0 + 0.5, hz1 - 0.5, FLOOR + 1.0, FLOOR + 2.6, { cols: 4, rows: 1 });
  // Paper from the sign board out to two posts at the kerb.
  for (const s of [-1, 1]) {
    const post = [cx + s * 4.6, z1 - 0.8];
    parts.push(cyl(0.05, 0.07, 4.2, post[0], FLOOR, post[1], c('iron'), 6));
    picado(parts, flags, rng, [cx + s * 2.4, eave + 1.1, hz1 + 0.15], [post[0], FLOOR + 4.2, post[1]], { sag: 0.45 });
  }
  const built = assemble('mission-mercado', block, parts, glow);
  papers(built, flags, 'mission-mercado-papers');
  built.anchors = { doors: [{ x: cx, z: z1 - 0.9 }] };
  return built;
}

/** The plaza: a kiosko under a tiled dome, paper out to four posts, a taco truck at the kerb. */
function createPlaza(block, rng) {
  const b = block.bounds;
  const { x0, x1, z0, z1, cx, cz } = b;
  const parts = [slab(b, c('plaza'))];
  const glow = [];
  const flags = [];
  parts.push(flat(4.6, 4.6, cx, PAINT, cz, c('plazaTile'), 8));
  parts.push(flat(3.2, 3.2, cx, PAINT + 0.012, cz, c('plaza'), 8));
  // The kiosko: an eight-sided stand, eight posts, a rail, a dome.
  const kx = cx - 0.6; const kz = cz - 0.6; const R = 2.0; const deck = FLOOR + 0.7; const eave = deck + 2.5;
  parts.push(cyl(R, R + 0.15, 0.7, kx, FLOOR, kz, c('white'), 8));
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2 + Math.PI / 8;
    parts.push(cyl(0.07, 0.07, 2.5, kx + Math.cos(a) * (R - 0.2), deck, kz + Math.sin(a) * (R - 0.2), c('iron'), 6));
    const a2 = ((k + 1) / 8) * Math.PI * 2 + Math.PI / 8;
    if (k !== 1) parts.push(strut([kx + Math.cos(a) * (R - 0.2), deck + 0.75, kz + Math.sin(a) * (R - 0.2)], [kx + Math.cos(a2) * (R - 0.2), deck + 0.75, kz + Math.sin(a2) * (R - 0.2)], 0.035, c('iron')));
  }
  parts.push(cyl(R + 0.25, R + 0.25, 0.14, kx, eave, kz, c('trim'), 8));
  parts.push(dome(R + 0.1, kx, eave + 0.14, kz, c('tile'), { seg: 8, rows: 5, squash: 0.72 }));
  parts.push(ball(0.2, kx, eave + 0.14 + (R + 0.1) * 0.72 + 0.12, kz, c('marigold'), 6));
  glow.push(ball(0.22, kx, eave - 0.35, kz, c('lit'), 6));
  // Paper from the kiosko's eave to the two side corners, and round the two near edges between
  // the corner posts. Nothing runs to the near or far corner: that line lies along the camera's
  // diagonal and a string seen end-on is a stroke, not a string.
  const corner = (sx, sz) => [cx + sx * (x1 - x0) * 0.43, cz + sz * (z1 - z0) * 0.43];
  for (const [sx, sz] of [[1, 1], [-1, 1], [1, -1]]) {
    const p = corner(sx, sz);
    parts.push(cyl(0.05, 0.07, 4.4, p[0], FLOOR, p[1], c('iron'), 6));
  }
  for (const [sx, sz] of [[-1, 1], [1, -1]]) {
    const p = corner(sx, sz);
    picado(parts, flags, rng, [kx + sx * 1.5, eave + 0.05, kz + sz * 1.5], [p[0], FLOOR + 4.4, p[1]], { sag: 0.5 });
    const q = corner(1, 1);
    picado(parts, flags, rng, [p[0], FLOOR + 4.4, p[1]], [q[0], FLOOR + 4.4, q[1]], { sag: 0.7 });
  }
  // The taco truck, nose toward −Z, serving the plaza from its +X... no: from its −X side, so the
  // counter faces the plaza and the camera sees the painted +X side and the tail.
  const tx = x1 - 2.0; const tz = cz + 1.2; const y = FLOOR;
  for (const dz of [-1.3, 1.3]) for (const dx of [-0.72, 0.72]) {
    const g = cyl(0.3, 0.3, 0.22, 0, 0, 0, c('tyre'), 10);
    g.rotateZ(Math.PI / 2);
    g.translate(tx + dx, y + 0.3, tz + dz);
    parts.push(g);
  }
  parts.push(box(tx - 0.85, tx + 0.85, y + 0.32, y + 2.3, tz - 2.0, tz + 2.0, c('truck')));
  parts.push(box(tx - 0.8, tx + 0.8, y + 0.32, y + 1.5, tz - 2.9, tz - 2.0, c('truck')));
  parts.push(quadX(tz - 1.9, tz + 1.9, y + 0.55, y + 0.8, tx + 0.86, c('truckStripe')));
  glow.push(quadX(tz - 1.2, tz + 1.2, y + 1.15, y + 1.85, tx + 0.86, c('lit')));
  parts.push(box(tx + 0.85, tx + 1.75, y + 1.95, y + 2.05, tz - 1.4, tz + 1.4, c('truckAwning')));
  glow.push(...text('TACOS', 0.11, c('sign'), { x: tx + 0.87, y: y + 2.18, z: tz, face: 'x' }));
  parts.push(quadZ(tx - 0.6, tx + 0.6, y + 0.9, y + 1.8, tz + 2.01, c('truckStripe')));
  palm(parts, x0 + 1.3, z1 - 1.3, rng);
  palm(parts, x1 - 1.4, z0 + 1.4, rng);
  for (const [u, v] of [[x0 + 1.2, cz], [cx, z1 - 1.0], [cx + 2.6, z1 - 1.0]]) pot(parts, u, v, rng);
  const built = assemble('mission-plaza', block, parts, glow);
  papers(built, flags, 'mission-plaza-papers');
  built.anchors = { doors: [{ x: cx + 1.5, z: z1 - 0.9 }] };
  return built;
}

// --- Street dressing ----------------------------------------------------------------------------
const STRING_Y = 5.3;             // over a box truck (3 tall) with room for the sag
const MAX_STREET = 14;            // an arterial is 10.67 kerb to kerb; anything wider is not a street

function dress({ blocks, rng }) {
  const parts = [];
  const flags = [];
  const post = (x, z) => {
    parts.push(cyl(0.06, 0.09, STRING_Y + 0.1, x, FLOOR, z, c('iron'), 6));
    parts.push(ball(0.13, x, FLOOR + STRING_Y + 0.18, z, c('marigold'), 6));
  };
  for (const a of blocks) {
    const A = a.bounds;
    for (const o of blocks) {
      if (a === o) continue;
      const O = o.bounds;
      const gapX = O.x0 - A.x1;
      const gapZ = O.z0 - A.z1;
      const offs = [-3.6, 0, 3.6].map((s) => s + rng.range(-0.5, 0.5));
      if (Math.abs(A.cz - O.cz) < 1 && gapX > 1 && gapX < MAX_STREET) {
        for (const off of offs) {
          const z = A.cz + off;
          post(A.x1 - 0.45, z); post(O.x0 + 0.45, z);
          picado(parts, flags, rng, [A.x1 - 0.45, FLOOR + STRING_Y, z], [O.x0 + 0.45, FLOOR + STRING_Y, z], { sag: 0.8 });
        }
      }
      if (Math.abs(A.cx - O.cx) < 1 && gapZ > 1 && gapZ < MAX_STREET) {
        for (const off of offs) {
          const x = A.cx + off;
          post(x, A.z1 - 0.45); post(x, O.z0 + 0.45);
          picado(parts, flags, rng, [x, FLOOR + STRING_Y, A.z1 - 0.45], [x, FLOOR + STRING_Y, O.z0 + 0.45], { sag: 0.8 });
        }
      }
    }
  }
  const group = new THREE.Group();
  group.name = 'mission-dress';
  if (!parts.length) return { group, glow: [] };
  const origin = { bounds: { x0: 0, x1: 0, z0: 0, z1: 0, cx: 0, cz: 0 } };
  const built = assemble('mission-dress', origin, parts, []);
  // Street dressing is in no block's entrance wave (hoods/index.js does not stamp it).
  built.shell.geometry.deleteAttribute('aEntry');
  const set = flagSet(flags, { x: 0, z: 0 }, { shape: 'banner', name: 'mission-dress-papers', unlit: true });
  group.add(built.shell, set.mesh);
  return { group, glow: [], update: set.update };
}

/** Bench only: a row of casas with the dressing strung to two imaginary neighbours. */
function createStreetSample(block, rng) {
  const built = createCasas(block, rng);
  const { x0, x1, z0, z1, cx, cz } = block.bounds;
  const far = (dx, dz) => ({ bounds: { x0: x0 + dx, x1: x1 + dx, z0: z0 + dz, z1: z1 + dz, cx: cx + dx, cz: cz + dz } });
  const street = dress({ blocks: [block, far(x1 - x0 + 8, 0), far(0, z1 - z0 + 8)], rng });
  built.group.add(street.group);
  if (street.update) built.updaters.push(street.update);
  return built;
}

export const HOOD = {
  id: 'mission',
  label: 'La Misión',
  fillers: [
    { id: 'mission-casas', label: 'Mission: stucco shop row', create: createCasas, glow: glowOf },
    { id: 'mission-mural', label: 'Mission: mural wall and taqueria', create: createMural, glow: glowOf },
    { id: 'mission-vecindad', label: 'Mission: vecindad and its yard', create: createVecindad, glow: glowOf },
    { id: 'mission-tienda', label: 'Mission: corner tienda', create: createTienda, glow: glowOf },
  ],
  // Four, because a hood is given up to four landmark slots and a fifth church is one too many.
  landmarks: [
    { id: 'mission-church', label: 'Mission: the church', create: createChurch, glow: glowOf },
    { id: 'mission-plaza', label: 'Mission: plaza and kiosko', create: createPlaza, glow: glowOf },
    { id: 'mission-mercado', label: 'Mission: market hall', create: createMercado, glow: glowOf },
    { id: 'mission-patio', label: 'Mission: arcaded patio', create: createPatio, glow: glowOf },
  ],
  dress,
};

export const LANDMARKS = [
  ...HOOD.fillers, ...HOOD.landmarks,
  { id: 'mission-street', label: 'Mission: street dressing (bench sample)', create: createStreetSample, glow: glowOf },
];
