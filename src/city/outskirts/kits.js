// The outskirts' ordinary buildings: a kit of house and row types per neighbourhood (`KITS`), and
// the block fillers that lay them out (`fillBlock`, `rowBlock`, `mixBlock`).
import * as THREE from 'three';
import { PALETTE } from '../../palette.js';
import { MAT } from '../procmat.js';
import { B, F, G, CY, convex, INK, STRUCTURES } from './structures.js';

/** What a building stands on: the block platform's kerb height (`KERB_H` in city/ground.js). */
export const BASE = 0.35;
// Every filler is built about the origin on a lot `w` (x) by `d` (z); +X and +Z are the faces seen.
const OT_ROOF = ['#7A4E3C', '#6B4A3A', '#8A5A40', '#7A4E3C', '#4B4F58'];
const TILE = '#B5532F', SLATE = '#4B4F58', TIMBER = '#4A3526', STONE = '#D8CDB6';
const winsZ = (w, y, z, n, h = 0.9, ww = 0.7) => Array.from({ length: n }, (_, k) => B(ww, h, 0.08, -w / 2 + (w / (n + 1)) * (k + 1), y, z, INK));
const winsX = (d, y, x, n, h = 0.9, ww = 0.7) => Array.from({ length: n }, (_, k) => B(0.08, h, ww, x, y, -d / 2 + (d / (n + 1)) * (k + 1), INK));

const MISION = {
  // A one-storey adobe house: flat roof behind a clay-tile coping, a painted door, a porch on posts.
  casa: (w, d, r, col) => { const h = r.range(2.5, 3.0); const door = r.pick(['#2E6FA8', '#2F8F6A', '#B5432F']); const porch = r.chance(0.6);
    return [B(w, h, d, 0, 0, 0, col, 0, MAT.STUCCO), B(w + 0.12, 0.22, d + 0.12, 0, h, 0, TILE, MAT.TILE), B(0.9, 1.8, 0.08, r.range(-w / 4, w / 4), 0, d / 2, door), ...winsX(d, 1.1, w / 2, 2, 0.8, 0.6),
      ...(porch ? [convex([[-w / 2, h - 0.5, d / 2], [w / 2, h - 0.5, d / 2], [-w / 2, h - 1.0, d / 2 + 1.1], [w / 2, h - 1.0, d / 2 + 1.1], [-w / 2, h - 0.7, d / 2], [w / 2, h - 0.7, d / 2], [-w / 2, h - 1.2, d / 2 + 1.1], [w / 2, h - 1.2, d / 2 + 1.1]], [[0, 1, 3, 2], [4, 5, 7, 6], [0, 1, 5, 4], [2, 3, 7, 6], [0, 2, 6, 4], [1, 3, 7, 5]], TILE, MAT.TILE),
        ...[-w / 2 + 0.2, w / 2 - 0.2].map((x) => B(0.22, h - 1.2, 0.22, x, 0, d / 2 + 0.95, TIMBER))] : winsZ(w, 1.1, d / 2, 1, 0.8, 0.6))]; },
  // Two storeys with a timber balcony across the front and a low tiled hip roof.
  balcon: (w, d, r, col) => { const h = 5.0;
    return [B(w, h, d, 0, 0, 0, col, 0, MAT.STUCCO), F(Math.max(0.4, w - 3.2), w + 0.5, 1.0, 0, h, 0, TILE, MAT.TILE, Math.max(0.4, d - 3.2), d + 0.5),
      B(w, 0.14, 0.9, 0, 2.6, d / 2 + 0.45, TIMBER), B(w, 0.7, 0.08, 0, 2.74, d / 2 + 0.86, TIMBER), ...[-w / 2 + 0.1, 0, w / 2 - 0.1].map((x) => B(0.14, 2.6, 0.14, x, 0, d / 2 + 0.8, TIMBER)),
      B(1.0, 1.9, 0.08, 0, 0, d / 2, '#2E6FA8'), ...winsZ(w, 3.1, d / 2, 2, 1.1, 0.7), ...winsX(d, 1.1, w / 2, 2), ...winsX(d, 3.3, w / 2, 2)]; },
  // A shop: a stepped, rounded parapet over a wide opening, a tiled pent roof along the street.
  tienda: (w, d, r, col) => { const h = 3.0;
    return [B(w, h, d, 0, 0, 0, col, 0, MAT.STUCCO), B(w * 0.6, 0.6, 0.5, 0, h, d / 2 - 0.25, col, 0, MAT.STUCCO), B(w * 0.3, 0.45, 0.5, 0, h + 0.6, d / 2 - 0.25, col, 0, MAT.STUCCO),
      convex([[-w / 2, 2.6, d / 2], [w / 2, 2.6, d / 2], [-w / 2, 2.2, d / 2 + 0.8], [w / 2, 2.2, d / 2 + 0.8], [-w / 2, 2.42, d / 2], [w / 2, 2.42, d / 2], [-w / 2, 2.02, d / 2 + 0.8], [w / 2, 2.02, d / 2 + 0.8]], [[0, 1, 3, 2], [4, 5, 7, 6], [0, 1, 5, 4], [2, 3, 7, 6], [0, 2, 6, 4], [1, 3, 7, 5]], TILE, MAT.TILE),
      B(w * 0.7, 1.7, 0.08, 0, 0, d / 2, INK), ...winsX(d, 1.1, w / 2, 1, 0.9, 1.2)]; },
};
const CAMPUS = {
  // A brick house: slate gable to the street, stone base and string course, a chimney.
  house: (w, d, r, col) => { const h = r.pick([3.2, 5.6]); const axis = r.chance(0.5) ? 'z' : 'x';
    return [B(w, h, d, 0, 0, 0, col, 0, MAT.BRICK), B(w + 0.06, 0.4, d + 0.06, 0, 0, 0, STONE), B(w + 0.06, 0.18, d + 0.06, 0, h - 0.18, 0, STONE), G(w + 0.4, axis === 'z' ? w * 0.42 : d * 0.42, d + 0.4, 0, h, 0, SLATE, axis, 0, MAT.SHINGLE),
      B(0.6, 1.6, 0.6, -w / 4, h + 0.3, -d / 4, col, 0, MAT.BRICK), B(0.9, 1.9, 0.08, 0, 0.4, d / 2, '#2F4A3A'), ...winsZ(w, h > 4 ? 3.4 : 1.4, d / 2, 2, 1.1, 0.6).map((g, k) => (h > 4 || k ? g : g.translate(-0.3, 0, 0))),
      ...winsX(d, 1.4, w / 2, 2, 1.1, 0.6), ...(h > 4 ? winsX(d, 3.4, w / 2, 2, 1.1, 0.6) : [])]; },
  // A stone lodge: pale ashlar under a copper-green hip roof.
  lodge: (w, d, r) => { const h = 3.4;
    return [B(w, h, d, 0, 0, 0, '#DCD6C6', 0, MAT.ASHLAR), F(Math.max(0.4, w - 3), w + 0.5, 1.3, 0, h, 0, '#5FA08A', MAT.SEAM, Math.max(0.4, d - 3), d + 0.5), B(1.0, 2.0, 0.08, 0, 0, d / 2, '#2F4A3A'),
      ...winsZ(w, 1.3, d / 2, 2, 1.3, 0.5).map((g, k) => g.translate(k ? 0.5 : -0.5, 0, 0)), ...winsX(d, 1.3, w / 2, 3, 1.3, 0.5)]; },
  // A long brick hall of rooms: two storeys of white-framed windows under a slate hip.
  dorm: (w, d, r, col) => { const h = 5.4;
    return [B(w, h, d, 0, 0, 0, col, 0, MAT.BRICK), B(w + 0.06, 0.4, d + 0.06, 0, 0, 0, STONE), B(w + 0.06, 0.2, d + 0.06, 0, 2.7, 0, STONE), F(Math.max(0.4, w - 3.4), w + 0.5, 1.4, 0, h, 0, SLATE, MAT.SHINGLE, Math.max(0.4, d - 3.4), d + 0.5),
      B(1.1, 2.0, 0.08, 0, 0.4, d / 2, STONE), ...winsZ(w, 3.3, d / 2, 3, 1.2, 0.55), ...winsX(d, 1.2, w / 2, 3, 1.2, 0.55), ...winsX(d, 3.3, w / 2, 3, 1.2, 0.55)]; },
};
const OLDTOWN = {
  // A half-timbered house: plaster and dark posts, an upper floor jettied out, a steep roof.
  timber: (w, d, r, col) => { const lo = 2.4, up = r.pick([1.5, 1.5, 3.0]); const axis = w <= d ? 'z' : 'x'; const top = lo + 0.22 + up; const rise = (axis === 'z' ? w : d) * 0.62;
    const out = [B(w, lo, d, 0, 0, 0, r.chance(0.4) ? '#B9B3A4' : col, 0, MAT.STUCCO), B(w + 0.4, 0.22, d + 0.4, 0, lo, 0, TIMBER), B(w + 0.3, up, d + 0.3, 0, lo + 0.22, 0, col, 0, MAT.STUCCO), G(w + 0.7, rise, d + 0.7, 0, top, 0, r.pick(OT_ROOF), axis),
      B(0.6, rise * 0.9, 0.6, -w / 4, top, -d / 4, '#8F5846', 0, MAT.BRICK), B(0.9, 1.8, 0.08, 0, 0, d / 2, TIMBER), ...winsX(d, 1.0, w / 2, 1, 0.9, 0.8)];
    const zf = d / 2 + 0.16, xf = w / 2 + 0.16;
    for (const x of [-w / 2 - 0.1, -w / 6, w / 6, w / 2 + 0.1]) out.push(B(0.18, up, 0.06, x, lo + 0.22, zf, TIMBER));
    for (const z of [-d / 2 - 0.1, -d / 6, d / 6, d / 2 + 0.1]) out.push(B(0.06, up, 0.18, xf, lo + 0.22, z, TIMBER));
    out.push(B(w + 0.3, 0.14, 0.06, 0, lo + 0.22 + up * 0.5, zf, TIMBER), B(0.06, 0.14, d + 0.3, xf, lo + 0.22 + up * 0.5, 0, TIMBER));
    // The gable end the camera sees, in plaster with a king post.
    if (axis === 'z') out.push(convex([[-w / 2 - 0.15, top, zf], [w / 2 + 0.15, top, zf], [0, top + rise * 0.95, zf], [-w / 2 - 0.15, top, zf - 0.1], [w / 2 + 0.15, top, zf - 0.1], [0, top + rise * 0.95, zf - 0.1]], [[0, 1, 2], [3, 4, 5], [0, 1, 4, 3], [1, 2, 5, 4], [0, 2, 5, 3]], col), B(0.18, rise * 0.8, 0.06, 0, top, zf + 0.04, TIMBER));
    else out.push(convex([[xf, top, -d / 2 - 0.15], [xf, top, d / 2 + 0.15], [xf, top + rise * 0.95, 0], [xf - 0.1, top, -d / 2 - 0.15], [xf - 0.1, top, d / 2 + 0.15], [xf - 0.1, top + rise * 0.95, 0]], [[0, 1, 2], [3, 4, 5], [0, 1, 4, 3], [1, 2, 5, 4], [0, 2, 5, 3]], col), B(0.06, rise * 0.8, 0.18, xf + 0.04, top, 0, TIMBER));
    return out; },
  // A stone merchant's house: a stepped gable to the street.
  stepped: (w, d, r) => { const h = 4.4; const col = '#C9BBA0';
    return [B(w, h, d, 0, 0, 0, col, 0, MAT.ASHLAR), G(w - 0.2, w * 0.55, d, 0, h, 0, '#6B4A3A', 'z'), ...[0, 1, 2].map((k) => B(w - k * (w / 3.4), 0.7, 0.4, 0, h + k * 0.7, d / 2 - 0.2, col, 0, MAT.ASHLAR)),
      B(1.0, 1.9, 0.08, 0, 0, d / 2, TIMBER), ...winsZ(w, 2.7, d / 2, 2, 1.1, 0.6), ...winsX(d, 1.1, w / 2, 2), ...winsX(d, 2.8, w / 2, 2)]; },
};
// Street-wall units: one attached house of `n` storeys, `w` along the street, front on +Z at z = dep / 2.
// No overhang in x, so neighbours of different heights butt cleanly.
const sideWins = (w, y, h, ww) => [-1, 1].map((sx) => B(0.08, h, ww, sx * w / 2, y, 0, INK));
const pent = (w, y, z, out = 0.8, col = TILE) => convex([[-w / 2, y + 0.4, z], [w / 2, y + 0.4, z], [-w / 2, y, z + out], [w / 2, y, z + out], [-w / 2, y + 0.22, z], [w / 2, y + 0.22, z], [-w / 2, y - 0.18, z + out], [w / 2, y - 0.18, z + out]], [[0, 1, 3, 2], [4, 5, 7, 6], [0, 1, 5, 4], [2, 3, 7, 6], [0, 2, 6, 4], [1, 3, 7, 5]], col, MAT.TILE);
// A low tiled roof falling to the street. Not a flat slab: tile courses are laid down a roof's fall line
// (`onPlane` in city/procmat.js), and a level one has none, so it drew as plain orange.
const leanTo = (w, front, back, d, y) => convex([[-w / 2, y, d / 2], [w / 2, y, d / 2], [w / 2, y + front, d / 2], [-w / 2, y + front, d / 2], [-w / 2, y, -d / 2], [w / 2, y, -d / 2], [w / 2, y + back, -d / 2], [-w / 2, y + back, -d / 2]], [[0, 1, 2, 3], [4, 5, 6, 7], [0, 1, 5, 4], [3, 2, 6, 7], [0, 3, 7, 4], [1, 2, 6, 5]], TILE, MAT.TILE);
const ROW = {
  mision: (w, dep, n, r, col) => { const fl = 2.5, h = n * fl + 0.3, zf = dep / 2; const nw = w > 3.6 ? 3 : 2;
    const out = [B(w, h, dep, 0, 0, 0, col, 0, MAT.STUCCO), B(0.9, 1.8, 0.08, r.range(-w / 5, w / 5), 0, zf, r.pick(['#2E6FA8', '#2F8F6A', '#B5432F', TIMBER]))];
    if (r.chance(0.55)) out.push(G(w, dep * 0.3, dep + 0.5, 0, h, 0, TILE, 'x', 0, MAT.TILE));
    else { out.push(leanTo(w, 0.25, 0.6, dep + 0.14, h)); if (r.chance(0.5)) out.push(B(w * 0.5, 0.55, 0.4, 0, h + 0.25, zf - 0.2, col, 0, MAT.STUCCO), B(w * 0.25, 0.4, 0.4, 0, h + 0.8, zf - 0.2, col, 0, MAT.STUCCO)); }
    for (let k = 1; k < n; k++) out.push(...winsZ(w, k * fl + 0.7, zf, nw, 1.3, 0.6), ...sideWins(w, k * fl + 0.7, 1.3, 0.6));
    if (r.chance(0.5)) { out.push(B(w - 0.3, 0.12, 0.7, 0, fl, zf + 0.35, TIMBER), B(w - 0.3, 0.6, 0.06, 0, fl + 0.12, zf + 0.67, TIMBER)); for (const x of [-w / 2 + 0.25, w / 2 - 0.25]) out.push(B(0.12, fl, 0.12, x, 0, zf + 0.62, TIMBER)); }
    else if (r.chance(0.6)) out.push(pent(w - 0.2, fl - 0.35, zf));
    return out; },
  campus: (w, dep, n, r, col0) => { const stone = r.chance(0.18); const col = stone ? '#DCD6C6' : col0; const fl = 2.6, h = n * fl + 0.5, zf = dep / 2; const nw = w > 3.6 ? 3 : 2;
    const out = [B(w, h, dep, 0, 0, 0, col, 0, stone ? MAT.ASHLAR : MAT.BRICK), B(w, 0.45, dep + 0.08, 0, 0, 0, STONE), B(1.0, 2.0, 0.08, 0, 0.45, zf, r.pick(['#2F4A3A', STONE, '#3A3F5A']))];
    for (let k = 1; k < n; k++) out.push(B(w, 0.16, dep + 0.08, 0, k * fl + 0.3, 0, STONE), ...winsZ(w, k * fl + 1.0, zf, nw, 1.3, 0.5), ...sideWins(w, k * fl + 1.0, 1.3, 0.5));
    out.push(...winsZ(w, 1.1, zf, 2, 1.3, 0.5).map((g, k) => g.translate(k ? 0.45 : -0.45, 0, 0)));
    const t = r.next();
    if (t < 0.5) out.push(G(w, dep * 0.4, dep + 0.4, 0, h, 0, stone ? '#5FA08A' : SLATE, 'x', 0, stone ? MAT.SEAM : MAT.SHINGLE), B(0.55, dep * 0.4 + 0.7, 0.55, -w / 2 + 0.5, h, -dep / 5, col0, 0, MAT.BRICK));
    else if (t < 0.75 && w <= 3.8) out.push(G(w, w * 0.45, dep + 0.2, 0, h, 0, SLATE, 'z', 0, MAT.SHINGLE));
    else out.push(B(w, 0.35, dep + 0.08, 0, h, 0, STONE));
    return out; },
  oldtown: (w, dep, n, r, col) => { const zf = dep / 2;
    if (r.chance(0.2)) { const h = n * 2.4 + 0.4; const c = '#C9BBA0';
      const out = [B(w, h, dep, 0, 0, 0, c, 0, MAT.ASHLAR), G(w - 0.2, w * 0.55, dep, 0, h, 0, '#6B4A3A', 'z'), ...[0, 1, 2].map((k) => B(w - k * (w / 3.4), 0.7, 0.4, 0, h + k * 0.7, zf - 0.2, c, 0, MAT.ASHLAR)), B(1.0, 1.9, 0.08, 0, 0, zf, TIMBER)];
      for (let k = 1; k < n; k++) out.push(...winsZ(w, k * 2.4 + 0.7, zf, 2, 1.2, 0.6)); return out; }
    const lo = 2.5, fl = 2.2, up = (n - 1) * fl, top = lo + 0.2 + up, zu = zf + 0.2; const roof = r.pick(OT_ROOF);
    const out = [B(w, lo, dep, 0, 0, 0, r.chance(0.4) ? '#B9B3A4' : col, 0, MAT.STUCCO), B(w, 0.2, dep + 0.5, 0, lo, 0, TIMBER), B(w, up, dep + 0.4, 0, lo + 0.2, 0, col, 0, MAT.STUCCO), B(0.9, 1.8, 0.08, 0, 0, zf, TIMBER), ...winsZ(w, 0.9, zf, 2, 0.9, 0.6).map((g, k) => g.translate(k ? 0.5 : -0.5, 0, 0))];
    for (const x of [-w / 2 + 0.09, -w / 6, w / 6, w / 2 - 0.09]) out.push(B(0.18, up, 0.06, x, lo + 0.2, zu, TIMBER));
    for (let k = 1; k < n; k++) out.push(B(w, 0.14, 0.06, 0, lo + 0.2 + k * fl - 0.14, zu, TIMBER), B(0.6, 1.0, 0.07, -w / 3, lo + 0.2 + (k - 1) * fl + 0.6, zu, INK), B(0.6, 1.0, 0.07, w / 3, lo + 0.2 + (k - 1) * fl + 0.6, zu, INK), ...sideWins(w, lo + 0.2 + (k - 1) * fl + 0.6, 1.0, 0.6));
    if (w <= 4.1 && r.chance(0.6)) { const rise = Math.min(w * 0.62, 2.8); out.push(G(w, rise, dep + 0.8, 0, top, 0, roof, 'z'), convex([[-w / 2, top, zu], [w / 2, top, zu], [0, top + rise * 0.95, zu], [-w / 2, top, zu - 0.1], [w / 2, top, zu - 0.1], [0, top + rise * 0.95, zu - 0.1]], [[0, 1, 2], [3, 4, 5], [0, 1, 4, 3], [1, 2, 5, 4], [0, 2, 5, 3]], col), B(0.18, rise * 0.8, 0.06, 0, top, zu + 0.04, TIMBER)); }
    else { const rise = dep * 0.6; out.push(G(w, rise, dep + 0.9, 0, top, 0, roof, 'x'), B(0.55, rise + 0.6, 0.55, -w / 2 + 0.5, top, -dep / 5, '#8F5846', 0, MAT.BRICK)); }
    return out; },
  // Chinatown shophouse: painted wall, dark open shopfront, a green glazed eave at every floor, a sign blade.
  chinatown: (w, dep, n, r, col) => { const fl = 2.5, h = n * fl + 0.3, zf = dep / 2; const JADE = '#2F7D5B', GOLD = '#E9B949';
    const out = [B(w, h, dep, 0, 0, 0, col, 0, MAT.STUCCO), B(w - 0.5, 1.9, 0.08, 0, 0, zf, INK), B(w, 0.18, dep, 0, h, 0, '#7A3B30'), B(w + 0.06, 0.2, dep + 0.06, 0, h - 0.2, 0, GOLD), ...sideWins(w, 0.8, 1.1, dep * 0.45)];
    for (let k = 1; k <= n; k++) { out.push(pent(w, k * fl - 0.3, zf, k === n ? 0.9 : 0.6, JADE)); if (k < n) out.push(B(w + 0.06, 0.12, dep + 0.06, 0, k * fl - 0.06, 0, GOLD), ...winsZ(w, k * fl + 0.75, zf, w > 3.6 ? 3 : 2, 1.2, 0.55), ...[-dep / 4, dep / 4].flatMap((z) => sideWins(w, k * fl + 0.75, 1.2, 0.55).map((g) => g.translate(0, 0, z)))); }
    if (r.chance(0.7)) out.push(F(Math.max(0.3, w - dep * 0.9), w + 0.5, dep * 0.3, 0, h + 0.18, 0, JADE, MAT.TILE, 0.3, dep + 0.5));
    if (n > 1 && r.chance(0.5)) out.push(B(0.22, fl * (n - 1) - 0.5, 0.7, w / 2 - 0.4, fl + 0.4, zf + 0.75, '#C8322B'), B(0.26, 0.14, 0.74, w / 2 - 0.4, fl * n - 0.1, zf + 0.75, GOLD));
    return out; },
  // Harbor shed: clapboard, white corner boards, a metal gable to the street with a hoist beam, a big loading door.
  harbor: (w, dep, n, r, col) => { const fl = 2.4, h = n * fl + 0.4, zf = dep / 2; const rise = Math.min(w * 0.4, 1.9); const WHITE = '#F1EEE6';
    const out = [B(w, h, dep, 0, 0, 0, col, 0, MAT.PANEL), B(w, 0.5, dep + 0.06, 0, 0, 0, '#4A5560'), G(w, rise, dep + 0.5, 0, h, 0, r.pick(['#8E979C', '#7C8A92', '#A8573F']), 'z', 0, MAT.SEAM),
      convex([[-w / 2, h, zf], [w / 2, h, zf], [0, h + rise * 0.96, zf], [-w / 2, h, zf - 0.1], [w / 2, h, zf - 0.1], [0, h + rise * 0.96, zf - 0.1]], [[0, 1, 2], [3, 4, 5], [0, 1, 4, 3], [1, 2, 5, 4], [0, 2, 5, 3]], col),
      B(w * 0.5, 2.0, 0.08, 0, 0, zf, r.pick([WHITE, '#3D6E8F', '#2B3038'])), B(0.16, h, 0.1, -w / 2 + 0.08, 0, zf, WHITE), B(0.16, h, 0.1, w / 2 - 0.08, 0, zf, WHITE), B(0.14, 0.14, 1.0, 0, h + rise * 0.55, zf + 0.4, TIMBER)];
    for (let k = 1; k < n; k++) out.push(...winsZ(w, k * fl + 0.8, zf, 2, 1.0, 0.6), ...sideWins(w, k * fl + 0.8, 1.0, 0.6));
    return out; },
  // Uptown deco apartment: pale stucco, fins rising past a stepped parapet, a colour band, a canopy over the door.
  uptown: (w, dep, n, r, col) => { const fl = 2.7, h = n * fl + 0.5, zf = dep / 2; const band = r.pick(['#2F8F8A', '#C99A3B', '#B5533F', '#2F8F8A']); const nw = w > 3.6 ? 3 : 2;
    const out = [B(w, h, dep, 0, 0, 0, col, 0, MAT.STUCCO), B(w, 0.3, dep + 0.06, 0, h - 0.75, 0, band), B(w, 0.3, dep, 0, h, 0, col, 0, MAT.STUCCO), B(w * 0.45, 0.5, 0.5, 0, h + 0.3, zf - 0.25, col, 0, MAT.STUCCO),
      B(1.1, 2.0, 0.08, 0, 0, zf, INK), B(w * 0.6, 0.16, 0.8, 0, 2.15, zf + 0.4, band)];
    for (let i = 0; i <= nw; i++) out.push(B(0.2, h + (i === 0 || i === nw ? 0.3 : 0.75), 0.14, -w / 2 + 0.1 + (w - 0.2) * i / nw, 0, zf + 0.07, '#F4EEE0'));
    for (let k = 1; k < n; k++) out.push(...winsZ(w, k * fl + 0.6, zf, nw, 1.5, 0.7).map((g, i) => g.translate((i - (nw - 1) / 2) * 0.12, 0, 0)), ...sideWins(w, k * fl + 0.6, 1.5, 0.7));
    return out; },
  // Boardwalk: a pastel beach shack on a plank deck, white trim, a false front or a low gable, a striped awning.
  boardwalk: (w, dep, n, r, col) => { const fl = 2.4, y0 = 0.3, h = n * fl + 0.2, zf = dep / 2; const WHITE = '#FBF7EC';
    const out = [B(w, y0, dep + 0.5, 0, 0, 0.25, '#B08A5E'), B(w, h, dep, 0, y0, 0, col, 0, MAT.PANEL), B(0.9, 1.8, 0.08, -w / 5, y0, zf, WHITE), B(1.1, 1.0, 0.08, w / 5, y0 + 0.8, zf, INK),
      B(0.14, h, 0.1, -w / 2 + 0.07, y0, zf, WHITE), B(0.14, h, 0.1, w / 2 - 0.07, y0, zf, WHITE), ...sideWins(w, y0 + 0.8, 1.0, 0.7)];
    const stripes = Math.max(4, Math.round(w / 0.45)); const sw = (w - 0.2) / stripes; const aw = r.pick(['#D9534F', '#2F8F8A', '#E9A23B', '#3D6E8F']);
    for (let i = 0; i < stripes; i++) out.push(convex([[-sw / 2, 0.35, 0], [sw / 2, 0.35, 0], [-sw / 2, 0, 0.8], [sw / 2, 0, 0.8], [-sw / 2, 0.25, 0], [sw / 2, 0.25, 0], [-sw / 2, -0.1, 0.8], [sw / 2, -0.1, 0.8]], [[0, 1, 3, 2], [4, 5, 7, 6], [0, 1, 5, 4], [2, 3, 7, 6], [0, 2, 6, 4], [1, 3, 7, 5]], i % 2 ? WHITE : aw).translate(-w / 2 + 0.1 + sw * (i + 0.5), y0 + fl - 0.35, zf));
    for (let k = 1; k < n; k++) out.push(...winsZ(w, y0 + k * fl + 0.7, zf, 2, 1.1, 0.6), ...sideWins(w, y0 + k * fl + 0.7, 1.1, 0.6));
    if (r.chance(0.5)) out.push(B(w, 0.15, dep, 0, y0 + h, 0, '#C9C3B4'), B(w, 0.9, 0.2, 0, y0 + h, zf - 0.1, col, 0, MAT.PANEL), B(w * 0.5, 0.4, 0.2, 0, y0 + h + 0.9, zf - 0.1, col, 0, MAT.PANEL), B(w + 0.1, 0.12, 0.26, 0, y0 + h + 0.9, zf - 0.1, WHITE));
    else out.push(G(w, w * 0.28, dep + 0.5, 0, y0 + h, 0, r.pick(['#C9C3B4', '#8FB7C4', '#D9897A']), 'z', 0, MAT.SHINGLE), B(w, 0.14, 0.1, 0, y0 + h - 0.14, zf + 0.02, WHITE));
    return out; },
  // Industrial: a brick or block shed, a strip of factory glazing, a roller door, a sawtooth or flat roof with a vent.
  industrial: (w, dep, n, r, col) => { const fl = 3.0, h = n * fl + 0.3, zf = dep / 2; const GLASS = '#3A5568', METAL = '#8E979C';
    const out = [B(w, h, dep, 0, 0, 0, col, 0, col === '#9B9A92' ? MAT.CONCRETE : MAT.BRICK), B(w + 0.06, 0.5, dep + 0.06, 0, 0, 0, '#5A5F66'), B(w * 0.45, 2.2, 0.08, -w / 8, 0, zf, METAL), B(w + 0.06, 0.27, dep + 0.06, 0, h - 0.25, 0, '#C9C3B4')];
    for (let k = 0; k < n; k++) { if (k) out.push(B(w - 0.6, 1.1, 0.08, 0, k * fl + 0.9, zf, GLASS)); out.push(...[-1, 1].map((sx) => B(0.08, 1.0, dep - 1.0, sx * w / 2, k * fl + 1.5, 0, GLASS))); }
    if (r.chance(0.55)) { const nt = dep > 4.5 ? 3 : 2; for (let i = 0; i < nt; i++) { const zc = -zf + (dep / nt) * (i + 0.5); out.push(G(w, 1.0, dep / nt, 0, h, zc, METAL, 'x', 1, MAT.SEAM), B(w - 0.4, 0.6, 0.06, 0, h + 0.2, zc + dep / nt / 2, GLASS)); } }
    else out.push(B(0.9, 0.7, 0.9, w / 5, h, -dep / 5, METAL), CY(0.3, 0.36, 2.4, -w / 4, h, -dep / 4, '#7A4638', 10));
    return out; },
};
/** A perimeter block: attached houses along every street edge, a courtyard left open behind them. */
export function rowBlock(b, styleId, rng, landmark = null, cap = 4, sides = 'all', DEP = 3.4, roomFor = 9.5) {
  const sid = typeof styleId === 'function' ? styleId : () => styleId; const out = []; const IN = 0.5;
  const run = (len, storeys, place) => { let a = 0; while (a < len - 0.01) { let w = rng.range(2.9, 4.4); if (len - a - w < 2.9) w = len - a; const n = storeys();
    const id = sid(); for (const g of ROW[id](w, DEP, n, rng, rng.pick(KITS[id].cols))) { place(g, a + w / 2); out.push(g); } a += w; } };
  const mixed = () => Math.min(cap, rng.pick([2, 2, 3, 3, 3, 4]));
  const X0 = b.x0 + IN, X1 = b.x1 - IN, Z0 = b.z0 + IN, Z1 = b.z1 - IN; const y = BASE;
  const deep = Z1 - Z0 >= 9.5;
  if (landmark && Z1 - Z0 >= roomFor) {
    for (const g of STRUCTURES[landmark]()) { g.translate(b.x1 - 3.6, y, (b.z0 + b.z1) / 2); out.push(g); }
    run(Z1 - Z0, () => 2, (g, t) => { g.rotateY(Math.PI / 2); g.translate(X0 + DEP / 2, y, Z1 - t); });
    return out;
  }
  run(X1 - X0, mixed, (g, t) => g.translate(X0 + t, y, Z1 - DEP / 2));
  if (deep && sides === 'all') {
    run(X1 - X0, mixed, (g, t) => { g.rotateY(Math.PI); g.translate(X1 - t, y, Z0 + DEP / 2); });
    const span = Z1 - Z0 - 2 * DEP;
    if (span >= 2.9) { run(span, mixed, (g, t) => { g.rotateY(Math.PI / 2); g.translate(X1 - DEP / 2, y, Z1 - DEP - t); }); run(span, mixed, (g, t) => { g.rotateY(-Math.PI / 2); g.translate(X0 + DEP / 2, y, Z0 + DEP + t); }); }
  }
  return out;
}
/** Village and street wall in one city: a block is a full perimeter of rows, all detached lots, or a row on its street side with lots behind. */
export function mixBlock(b, styleId, rng, landmark = null) {
  const deep = b.z1 - b.z0 >= 9.5; const t = rng.next();
  if (landmark || !deep) return t < 0.5 ? rowBlock(b, styleId, rng, landmark, 3) : fillBlock(b, styleId, rng, landmark);
  if (t < 0.35) return rowBlock(b, styleId, rng, null, 3);
  if (t < 0.65) return fillBlock(b, styleId, rng);
  return [...rowBlock(b, styleId, rng, null, 3, 'front'), ...fillBlock({ ...b, z1: b.z1 - 4.3 }, styleId, rng)];
}
export const KITS = {
  mision: { kit: MISION, small: ['casa', 'tienda', 'casa'], big: ['balcon'], cols: ['#F3E9D8', '#DDA347', '#E7A9A0', '#7FB1A6', '#F3E9D8', '#E8C27A'] },
  campus: { kit: CAMPUS, small: ['house', 'lodge', 'house'], big: ['dorm'], cols: ['#A5503C', '#96463A', '#B05A44', '#A5503C'] },
  chinatown: { kit: { lo: (w, d, r, c) => ROW.chinatown(w, d, r.pick([1, 2]), r, c), hi: (w, d, r, c) => ROW.chinatown(w, d, 2, r, c) }, small: ['lo'], big: ['hi'], cols: ['#A8402F', '#D8B36A', '#3E7C6A', '#EADFC8', '#A8402F', '#C9784A'] },
  harbor: { kit: { lo: (w, d, r, c) => ROW.harbor(w, d, 1, r, c), hi: (w, d, r, c) => ROW.harbor(w, d, 2, r, c) }, small: ['lo', 'lo', 'hi'], big: ['hi'], cols: ['#5E7F96', '#F1EEE6', '#8A4B3C', '#D9A441', '#6F9A8D', '#5E7F96'] },
  uptown: { kit: { lo: (w, d, r, c) => ROW.uptown(w, d, r.pick([1, 2]), r, c), hi: (w, d, r, c) => ROW.uptown(w, d, 2, r, c) }, small: ['lo'], big: ['hi'], cols: ['#E4DBC8', '#EADFC8', '#D9CFC0', '#C9D6D2', '#E8C9B8', '#E4DBC8'] },
  boardwalk: { kit: { lo: (w, d, r, c) => ROW.boardwalk(w, d, 1, r, c), hi: (w, d, r, c) => ROW.boardwalk(w, d, 2, r, c) }, small: ['lo', 'lo', 'hi'], big: ['hi'], cols: ['#F3E3C2', '#8FD0C6', '#F2A7A0', '#F6D37A', '#A9C9E8', '#FBF7EC'] },
  industrial: { kit: { lo: (w, d, r, c) => ROW.industrial(w, d, 1, r, c), hi: (w, d, r, c) => ROW.industrial(w, d, 2, r, c) }, small: ['lo'], big: ['lo', 'hi'], cols: ['#8F5846', '#9B9A92', '#7A4638', '#8F5846', '#A0664E'] },
  oldtown: { kit: OLDTOWN, small: ['timber'], big: ['stepped', 'timber'], cols: ['#EFE3C6', '#E3C98F', '#E9D2C0', '#EFE3C6', '#D9C7A0'] },
};
/**
 * One block of a style, as geometries standing on y = 0.15 in the bounds' own coordinates. Loose lots
 * (a gap between every pair of buildings), and beside a landmark only the low types, so nothing
 * stands taller than it.
 */
export function fillBlock(b, styleId, rng, landmark = null) {
  const sid = typeof styleId === 'function' ? styleId : () => styleId; const out = [];
  const put = (size, w, d, x, z) => { const st = KITS[sid()]; for (const g of st.kit[rng.pick(st[size])](w, d, rng, rng.pick(st.cols))) { g.translate(x, BASE, z); out.push(g); } };
  const depth = b.z1 - b.z0;
  if (landmark && depth >= 11) {
    for (const g of STRUCTURES[landmark]()) { g.translate(b.x1 - 3.6, BASE, (b.z0 + b.z1) / 2); out.push(g); }
    for (let k = 0; k < 3; k++) put('small', 3.5, 2.9, b.x0 + 2.6, b.z0 + 2.2 + k * 3.8);
    return out;
  }
  const rows = Math.max(1, Math.floor((depth - 0.6) / 3.9)); const pitch = depth / rows;
  const cw = Math.min(4.3, (b.x1 - b.x0 - 2.6) / 2);
  for (const [cx, w] of [[b.x0 + 0.95 + cw / 2, cw], [b.x1 - 0.95 - cw / 2, cw]]) {
    for (let r = 0; r < rows; r++) {
      const z = b.z0 + pitch * (r + 0.5);
      if (r + 1 < rows && rng.chance(0.28)) { put('big', w, pitch * 2 - 1.3, cx, z + pitch / 2); r++; continue; }
      put('small', w - rng.range(0, 0.5), Math.min(pitch - 1.0, 3.4), cx, z);
    }
  }
  return out;
}
