// Landmark structures to place on the map by hand (city/blockswaps.js), built from boxes, frusta and gables.
// First modelled for the River Bend test map on PR #1079; the rules they follow are docs/landmarks.md.
import * as THREE from 'three';
import { bakeColor } from '../../util/geo.js';
import { PALETTE } from '../../palette.js';
import { MAT, stampMat } from '../procmat.js';

export const C = (hex) => new THREE.Color(hex);
/**
 * Colour and surface a part. `soft` keeps the geometry's own normals (a drum, a dome), which the
 * mesh's smooth material then lights from; everything else gets a normal per face (`bakeColor`).
 */
export const fin = (g, col, top = MAT.NONE, side = MAT.NONE, soft = false) => {
  const n = g.index ? g.toNonIndexed() : g;
  const keep = soft ? n.attributes.normal.clone() : null;
  bakeColor(n, C(col));
  if (keep) n.setAttribute('normal', keep);
  stampMat(n, { top, side });
  return n;
};
/** A box standing on y. */
export const B = (w, h, d, x, y, z, col, top, side) => { const g = new THREE.BoxGeometry(w, h, d); g.translate(x, y + h / 2, z); return fin(g, col, top, side); };
/** A square frustum (a hipped roof with a flat top, or a pyramid when `wt` is ~0), standing on y. */
export const F = (wt, wb, h, x, y, z, col, top = MAT.TILE, dt = wt, db = wb) => {
  const g = new THREE.CylinderGeometry(Math.max(wt, 0.01) / Math.SQRT2, wb / Math.SQRT2, h, 4); g.rotateY(Math.PI / 4);
  g.scale(1, 1, db / wb); g.translate(x, y + h / 2, z); return fin(g, col, top);
};
export const CY = (r0, r1, h, x, y, z, col, n = 14) => { const g = new THREE.CylinderGeometry(r0, r1, h, n); g.translate(x, y + h / 2, z); return fin(g, col, MAT.NONE, MAT.NONE, true); };
export const S = (r, x, y, z, col) => { const g = new THREE.SphereGeometry(r, 12, 8); g.translate(x, y, z); return fin(g, col, MAT.NONE, MAT.NONE, true); };
/** A convex solid from points and faces, each face wound outward whatever order it was written in. */
export const convex = (pts, faces, col, top = MAT.NONE) => {
  const c = pts.reduce((a, p) => [a[0] + p[0] / pts.length, a[1] + p[1] / pts.length, a[2] + p[2] / pts.length], [0, 0, 0]);
  const pos = [];
  for (const f of faces) for (let k = 1; k + 1 < f.length; k++) {
    let [a, b, d] = [pts[f[0]], pts[f[k]], pts[f[k + 1]]];
    const n = [(b[1] - a[1]) * (d[2] - a[2]) - (b[2] - a[2]) * (d[1] - a[1]), (b[2] - a[2]) * (d[0] - a[0]) - (b[0] - a[0]) * (d[2] - a[2]), (b[0] - a[0]) * (d[1] - a[1]) - (b[1] - a[1]) * (d[0] - a[0])];
    if (n[0] * (a[0] - c[0]) + n[1] * (a[1] - c[1]) + n[2] * (a[2] - c[2]) < 0) [b, d] = [d, b];
    pos.push(...a, ...b, ...d);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals(); return fin(g, col, top);
};
/** A gable roof standing on y: ridge along z (`axis 'z'`) or x. `lean` 1 makes a sawtooth wedge. */
export const G = (w, h, d, x, y, z, col, axis = 'z', lean = 0, top = MAT.TILE) => {
  const hw = w / 2, hd = d / 2; const r = lean * hw;
  const p = axis === 'z'
    ? [[-hw, 0, -hd], [hw, 0, -hd], [r, h, -hd], [-hw, 0, hd], [hw, 0, hd], [r, h, hd]]
    : [[-hw, 0, -hd], [-hw, 0, hd], [-hw, h, lean * hd], [hw, 0, -hd], [hw, 0, hd], [hw, h, lean * hd]];
  const g = convex(p, [[0, 1, 2], [3, 4, 5], [0, 1, 4, 3], [1, 2, 5, 4], [0, 2, 5, 3]], col, top);
  g.translate(x, y, z); return g;
};
export const INK = '#2B3038';

// Each on a lot about 6.2 wide (x) by 9 deep (z), centred on the origin; +X and +Z are the faces seen.
export const STRUCTURES = {
  pagoda: () => [B(5.6, 0.4, 5.6, 0, 0, 0, '#B9B3A4'), B(4.4, 2.5, 4.4, 0, 0.4, 0, '#B23A2E', 0, MAT.STUCCO), B(4.5, 0.22, 4.5, 0, 2.7, 0, '#E9B949'),
    F(3.2, 6.6, 0.95, 0, 2.9, 0, '#2F7F6F'), B(2.8, 1.5, 2.8, 0, 3.85, 0, '#B23A2E', 0, MAT.STUCCO), F(0.5, 4.8, 1.25, 0, 5.35, 0, '#2F7F6F'),
    CY(0.12, 0.16, 0.9, 0, 6.6, 0, '#E9B949', 8), S(0.26, 0, 7.6, 0, '#E9B949'), B(1.2, 1.9, 0.1, 0, 0.4, 2.2, INK), B(0.1, 1.2, 1.0, 2.2, 1.0, 0, INK)],
  harbourmaster: () => [B(5.0, 3.0, 5.0, 0, 0, 0, '#F1EEE6', 0, MAT.STUCCO), B(5.06, 0.6, 5.06, 0, 0, 0, '#3D6E8F'), F(1.9, 5.9, 1.5, 0, 3.0, 0, '#B5432F'),
    B(1.7, 1.2, 1.7, 0, 4.5, 0, '#F1EEE6'), B(1.76, 0.5, 1.76, 0, 4.85, 0, INK), F(0.05, 2.4, 0.9, 0, 5.7, 0, '#B5432F'),
    CY(0.05, 0.05, 2.2, 0, 6.6, 0, '#F1EEE6', 6), B(0.9, 0.55, 0.05, 0.47, 8.2, 0, '#3D6E8F'),
    B(1.1, 1.9, 0.1, 0, 0, 2.5, '#3D6E8F'), ...[-1.6, 1.6].map((x) => B(0.8, 1.0, 0.1, x, 1.3, 2.5, INK)), ...[-1.4, 1.4].map((z) => B(0.1, 1.0, 0.8, 2.5, 1.3, z, INK))],
  cinema: () => [B(6.0, 4.0, 7.0, 0, 0, -0.6, '#EADFC8', 0, MAT.STUCCO), B(6.0, 4.8, 1.0, 0, 0, 3.2, '#EADFC8', 0, MAT.STUCCO), B(3.4, 5.8, 1.1, 0, 0, 3.3, '#EADFC8', 0, MAT.STUCCO), B(1.4, 6.8, 1.2, 0, 0, 3.4, '#EADFC8', 0, MAT.STUCCO),
    B(0.45, 4.6, 1.5, 0, 2.9, 4.2, '#C7402D'), B(5.0, 0.55, 1.7, 0, 2.2, 4.3, '#C7402D'), B(5.1, 0.14, 1.8, 0, 2.75, 4.3, '#E9B949'),
    B(6.06, 0.3, 7.06, 0, 3.4, -0.6, '#2F8F8A'), B(3.2, 2.0, 0.1, 0, 0, 3.86, INK), B(0.1, 1.6, 4.4, 3.0, 0.5, -0.6, '#2F8F8A')],
  guildhall: () => [B(5.2, 2.5, 7.0, 0, 0, 0, '#EFE3C6', 0, MAT.STUCCO), B(5.7, 0.25, 7.5, 0, 2.5, 0, '#4A3526'), B(5.6, 1.5, 7.4, 0, 2.75, 0, '#EFE3C6', 0, MAT.STUCCO),
    G(6.0, 3.3, 7.9, 0, 4.25, 0, '#4B4F58', 'z'), convex([[-2.8, 4.25, 3.72], [2.8, 4.25, 3.72], [0, 7.3, 3.72], [-2.8, 4.25, 3.6], [2.8, 4.25, 3.6], [0, 7.3, 3.6]], [[0, 1, 2], [3, 4, 5], [0, 1, 4, 3], [1, 2, 5, 4], [0, 2, 5, 3]], '#EFE3C6'),
    ...[-2.7, -0.9, 0.9, 2.7].map((x) => B(0.22, 1.5, 0.08, x, 2.75, 3.72, '#4A3526')), ...[-3.5, -1.2, 1.2, 3.5].map((z) => B(0.08, 1.5, 0.22, 2.82, 2.75, z, '#4A3526')),
    B(0.22, 2.4, 0.08, 0, 4.4, 3.76, '#4A3526'), B(3.0, 0.2, 0.08, 0, 5.3, 3.76, '#4A3526'), B(1.3, 2.0, 0.1, 0, 0, 3.5, '#4A3526'), ...[-1.9, 1.9].map((x) => B(0.9, 1.0, 0.1, x, 1.0, 3.5, INK))],
  diner: () => [B(3.6, 0.35, 8.0, 0, 0, 0, '#B9B3A4'), B(3.2, 2.3, 5.4, 0, 0.35, 0, '#DDE3EA'), CY(1.6, 1.6, 2.3, 0, 0.35, 2.7, '#DDE3EA', 18), CY(1.6, 1.6, 2.3, 0, 0.35, -2.7, '#DDE3EA', 18),
    B(3.26, 0.4, 5.4, 0, 0.6, 0, '#D9432F'), CY(1.63, 1.63, 0.4, 0, 0.6, 2.7, '#D9432F', 18), CY(1.63, 1.63, 0.4, 0, 0.6, -2.7, '#D9432F', 18),
    B(3.28, 0.75, 5.0, 0, 1.4, 0, INK), B(3.5, 0.3, 5.4, 0, 2.65, 0, '#8FD0C6'), CY(1.75, 1.75, 0.3, 0, 2.65, 2.7, '#8FD0C6', 18), CY(1.75, 1.75, 0.3, 0, 2.65, -2.7, '#8FD0C6', 18),
    B(0.3, 1.7, 3.4, 0, 2.95, 0, '#D9432F'), CY(0.85, 0.85, 0.36, 0, 3.4, 0, '#F2C14E', 16).rotateZ(Math.PI / 2).translate(3.58, 3.4, 0)],
  factory: () => [B(6.0, 3.2, 8.0, 0, 0, 0, '#8F5846', 0, MAT.BRICK), B(6.06, 0.3, 8.06, 0, 2.9, 0, '#D8CDB6'),
    ...[-3, -1, 1, 3].map((z) => G(6.0, 1.5, 2.0, 0, 3.2, z, '#6F757D', 'x', -1, MAT.SEAM)),
    CY(0.5, 0.65, 8.0, -2.0, 0, -3.0, '#7A4A3B', 12), CY(0.56, 0.56, 0.5, -2.0, 7.2, -3.0, '#D8CDB6', 12),
    B(2.2, 2.3, 0.1, 0, 0, 4.0, INK), ...[-2.6, 0, 2.6].map((z) => B(0.1, 1.2, 1.5, 3.0, 1.1, z, INK))],
  hall: () => [B(6.0, 3.4, 6.0, 0, 0, -0.8, '#9B4F3E', 0, MAT.BRICK), B(6.06, 0.3, 6.06, 0, 0, -0.8, '#D8CDB6'), B(6.06, 0.25, 6.06, 0, 3.15, -0.8, '#D8CDB6'), F(2.4, 6.5, 1.4, 0, 3.4, -0.8, '#4B4F58'),
    B(2.2, 6.6, 2.2, -1.6, 0, 2.6, '#9B4F3E', 0, MAT.BRICK), B(2.3, 0.25, 2.3, -1.6, 4.6, 2.6, '#D8CDB6'), F(0.05, 2.7, 1.9, -1.6, 6.6, 2.6, '#5FA08A', MAT.NONE),
    CY(0.7, 0.7, 0.1, 0, 0, 0, '#F4F1EA', 16).rotateX(Math.PI / 2).translate(-1.6, 5.6, 3.72), CY(0.7, 0.7, 0.1, 0, 0, 0, '#F4F1EA', 16).rotateZ(Math.PI / 2).translate(-0.48, 5.6, 2.6),
    B(1.2, 2.0, 0.1, 1.2, 0, 2.22, INK), ...[-1.8, 0.2].map((z) => B(0.1, 1.4, 1.0, 3.0, 1.0, z, INK))],
  hacienda: () => [B(6.0, 3.0, 5.0, 0, 0, -1.6, '#F3E9D8', 0, MAT.STUCCO), B(6.1, 0.28, 5.1, 0, 3.0, -1.6, '#B5532F', MAT.TILE),
    convex([[-3.05, 2.9, 0.9], [3.05, 2.9, 0.9], [-3.05, 2.2, 3.4], [3.05, 2.2, 3.4], [-3.05, 2.65, 0.9], [3.05, 2.65, 0.9], [-3.05, 1.95, 3.4], [3.05, 1.95, 3.4]], [[0, 1, 3, 2], [4, 5, 7, 6], [0, 1, 5, 4], [2, 3, 7, 6], [0, 2, 6, 4], [1, 3, 7, 5]], '#B5532F', MAT.TILE),
    ...[-2.8, -0.95, 0.95, 2.8].map((x) => B(0.45, 2.0, 0.45, x, 0, 3.1, '#F3E9D8')),
    B(2.4, 1.3, 0.5, 0, 3.28, 0.6, '#F3E9D8'), B(1.4, 0.7, 0.5, 0, 4.58, 0.6, '#F3E9D8'), B(0.6, 0.7, 0.56, 0, 3.6, 0.6, INK), S(0.22, 0, 3.95, 0.6, '#E9B949'),
    B(1.1, 2.0, 0.1, 0, 0, 0.92, '#2E6FA8'), ...[-1.9, 1.9].map((x) => B(0.8, 0.9, 0.1, x, 1.1, 0.92, INK)), B(0.1, 0.9, 0.8, 3.0, 1.1, -1.6, INK)],  // The mission church, on one lot: a tiled nave behind a raised gable front, a round window over an
  // arched door, and two bell towers under tile domes, the left a little the taller. The whole-block
  // one this stands in for is `mission-church` on PR #1079.
  church: () => { const W = '#F4EDE0', SH = '#D8CDB6', TILE = '#B5532F', WOOD = '#4A3526';
    const disc = (r, col, y, z) => CY(r, r, 0.1, 0, 0, 0, col, 16).rotateX(Math.PI / 2).translate(0, y, z);
    const out = [B(3.6, 4.2, 6.4, 0, 0, -1.3, W, 0, MAT.STUCCO), G(4.0, 1.4, 6.6, 0, 4.2, -1.3, TILE, 'z', 0, MAT.TILE),
      B(3.6, 5.2, 0.5, 0, 0, 2.15, W, 0, MAT.STUCCO), G(3.6, 1.3, 0.5, 0, 5.2, 2.15, W, 'z', 0, MAT.NONE),
      B(0.12, 0.9, 0.12, 0, 6.4, 2.15, WOOD), B(0.56, 0.12, 0.12, 0, 6.9, 2.15, WOOD),
      disc(0.85, TILE, 4.0, 2.42), disc(0.62, INK, 4.0, 2.46),
      B(1.2, 1.7, 0.1, 0, 0, 2.42, WOOD), disc(0.6, WOOD, 1.7, 2.42), B(3.2, 0.2, 0.9, 0, 0, 2.85, SH),
      ...[-3.6, -2.1, -0.6].map((z) => B(0.1, 1.5, 0.6, 1.8, 1.5, z, INK))];
    for (const s of [-1, 1]) { const x = s * 2.25, z = 1.5, top = s < 0 ? 7.2 : 6.6;
      out.push(B(1.7, top, 1.9, x, 0, z, W, 0, MAT.STUCCO), B(1.9, 0.16, 2.1, x, top - 2.1, z, TILE), B(1.9, 0.16, 2.1, x, top, z, TILE),
        B(0.7, 1.1, 0.08, x, top - 1.6, z + 0.95, INK), B(0.08, 1.1, 0.7, x + 0.85, top - 1.6, z, INK),
        S(0.84, x, top + 0.16, z, TILE), B(0.1, 0.7, 0.1, x, top + 0.95, z, WOOD), B(0.4, 0.1, 0.1, x, top + 1.3, z, WOOD)); }
    return out; },
};
