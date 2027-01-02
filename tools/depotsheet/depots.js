// Mocks of the robo-taxi company's depot (AUTO MATE). Four looks, stood on a stage by shoot.mjs.
// Local frame: y 0 is the pavement's top, the block is 14.3 square about the origin, +X is the street
// the cars leave by, and +X and +Z are the two faces the camera sees.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ConvexGeometry } from 'three/addons/geometries/ConvexGeometry.js';
import { propMaterial, unlitMaterial, setFinish, FINISH } from '/src/util/geo.js';
import { PALETTE, color } from '/src/palette.js';
import { createFleetMesh } from '/src/geometry/robofleet.js';
import { lettering } from '/src/geometry/lettering.js';
import { markEmissive, unmarkEmissive } from '/src/game/bloom.js';
import { markOccluder } from '/src/game/ssao.js';
import { MAT, fillMat, patchProc, stampMat } from '/src/city/procmat.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const HALF = 7.15; const KERB = 0.35;
const C = (p) => (p[0] === '#' ? new THREE.Color(p) : color(p));
const PAD = '#8F939A'; const DARK = '#2A3038'; const ROOF = '#AEB6BF';

function kit() {
  const solid = []; const lit = []; const soft = []; const cars = []; const holes = [];
  const clean = (g, keep) => { const n = g.index ? g.toNonIndexed() : g; for (const a of Object.keys(n.attributes)) if (!keep.includes(a)) n.deleteAttribute(a); return n; };
  const paint = (g, p) => {
    const at = typeof p === 'function' ? p : () => C(p); const q = g.attributes.position; const a = new Float32Array(q.count * 3);
    const fixed = typeof p === 'function' ? null : at();
    for (let i = 0; i < q.count; i++) { const c = fixed ?? at(q.getX(i), q.getY(i), q.getZ(i)); a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
    g.setAttribute('color', new THREE.BufferAttribute(a, 3)); return g;
  };
  const k = { solid, lit, soft, cars, holes,
    add(g, p, finish = FINISH.MATTE) { g = clean(g, ['position', 'normal']); paint(g, p); setFinish(g, finish); solid.push(g); return g; },
    glow(g, p, list = lit) { g = clean(g, ['position']); paint(g, p); list.push(g); return g; },
    hull(pts, p, f) { return k.add(new ConvexGeometry(pts.map((q) => V(...q))), p, f); },
    /** A plate: the polygon and the same polygon moved by `off`. */
    slab(pts, off, p, f) { return k.hull([...pts, ...pts.map((q) => q.map((v, i) => v + off[i]))], p, f); },
    box(w, h, d, x, y, z, p, f) { return k.add(new THREE.BoxGeometry(w, h, d).translate(x, y + h / 2, z), p, f); },
    bar(a, b, t, p = 'roboGlow') {
      const run = V(...b).sub(V(...a)); const g = new THREE.BoxGeometry(run.length() + t * 0.8, t, t);
      g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(V(1, 0, 0), run.clone().normalize()));
      const m = V(...a).addScaledVector(run, 0.5); return k.glow(g.translate(m.x, m.y, m.z), p);
    },
    path(pts, t, p) { for (let i = 1; i < pts.length; i++) k.bar(pts[i - 1], pts[i], t, p); },
    /** Quads facing `out`, each [a,b,c,d]. `how`: 'add' lit by the sun, or a glow list. */
    quads(list, out, p, how = 'add', f = FINISH.MATTE) {
      const pos = []; const nor = []; const o = V(...out);
      for (const q of list) {
        const [a, b, c, d] = q.map((v) => V(...v)); const n = c.clone().sub(a).cross(d.clone().sub(b)).normalize(); const flip = n.dot(o) < 0; if (flip) n.negate();
        for (const v of flip ? [a, c, b, a, d, c] : [a, b, c, a, c, d]) { pos.push(v.x, v.y, v.z); nor.push(n.x, n.y, n.z); }
      }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
      return how === 'add' ? k.add(g, p, f) : k.glow(g, p, how);
    },
    /** The broken-up checks, on the plane at `o` with axes u and v (unit vectors), facing `out`. */
    checks(o, u, v, out, n, m, s, keep, p) {
      const at = (i, j) => o.map((q, a) => q + u[a] * i * s + v[a] * j * s + out[a] * 0.03); const list = [];
      for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) if ((i + j) % 2 && ((i * 73 + j * 151 + i * j * 37) % 97) / 97 < keep((i + 0.5) / n)) list.push([at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)]);
      if (list.length) k.quads(list, out, p, 'add', FINISH.PAINT);
    },
    word(text, cap, max, place, p) { const g = lettering(text, cap, max); place(g); k.glow(g, p, soft); },
    car(look, x, y, z, yaw = 0, pitch = 0) { cars.push({ look, x, y, z, yaw, pitch }); },
  };
  return k;
}
/** The company's swept fin, `len` long, standing at (x, y, z), its word on the +Z face. */
function fin(k, x, y, z, len, h, t = 0.5, along = 'x') {
  const m = new THREE.Matrix4().makeRotationY(along === 'x' ? 0 : Math.PI / 2).setPosition(x, y, z); const s = h * 0.62;
  const g = new ConvexGeometry([-1, 1].flatMap((e) => [V(len / 2, 0, e * t * 0.3), V(len / 2 - s, h, e * t / 2), V(-len / 2, h, e * t / 2), V(-len / 2 + s * 0.6, 0, e * t / 2)]));
  k.glow(g.applyMatrix4(m), 'roboGlow', k.soft);
  k.word('AUTO MATE', h * 0.56, len - s * 2, (w) => w.translate(-s * 0.1, h * 0.5, t / 2 + 0.05).applyMatrix4(m), 'roboInk');
}
const mixC = (a, b, t) => C(a).clone().lerp(C(b), Math.max(0, Math.min(1, t)));
/** Dark at the street, lit from below: what every ramp's walls do. */
const deep = (y0, y1) => (x, y) => mixC('#18222C', '#3FB9CC', ((y0 - y) / (y0 - y1)) ** 1.5);

/** A straight ramp from (x0, 0) down to (x1, -d), `hw` to each side of z, with its walls, lines and far end. */
function ramp(k, x0, x1, d, z, hw, { end = true, roof = null } = {}) {
  const N = 8; const at = (i) => { const u = i / N; return [x0 + (x1 - x0) * u, -d * u]; };
  const floor = []; const walls = [[], []];
  for (let i = 0; i < N; i++) { const [a, ya] = at(i); const [b, yb] = at(i + 1);
    floor.push([[a, ya, z - hw], [b, yb, z - hw], [b, yb, z + hw], [a, ya, z + hw]]);
    [-1, 1].forEach((s, j) => walls[j].push([[a, 0, z + s * hw], [b, 0, z + s * hw], [b, yb, z + s * hw], [a, ya, z + s * hw]])); }
  k.quads(floor, [0, 1, 0], DARK); walls.forEach((w, j) => k.quads(w, [0, 0, j ? -1 : 1], deep(0, -d), k.soft));
  [-1, 1].forEach((s) => k.bar([x0, 0.06, z + s * (hw - 0.07)], [x1, -d + 0.3, z + s * (hw - 0.07)], 0.13));
  for (let i = 0; i < 6; i++) { const u0 = (i + 0.25) / 6; const u1 = (i + 0.6) / 6; const p = (u) => [x0 + (x1 - x0) * u, -d * u + 0.05, z]; k.bar(p(u0), p(u1), 0.14, 'roboLit'); }
  if (end) { const top = roof ?? 0; k.quads([[[x1, -d, z - hw], [x1, -d, z + hw], [x1, top, z + hw], [x1, top, z - hw]]], [1, 0, 0], (x, y) => mixC('#3FB9CC', '#101820', (y + d) / (top + d)), k.soft);
    // The queue: rows of headlamps going back into it.
    for (let r = 0; r < 3; r++) for (let c = -2; c <= 2; c++) { const s = 1 - r * 0.24; const y = -d + 0.55 + r * 0.62; const zz = z + c * hw * 0.36 * s; for (const e of [-0.32, 0.32]) k.glow(new THREE.BoxGeometry(0.05, 0.16 * s, 0.34 * s).translate(x1 + 0.06, y, zz + e * s), 'roboLit'); } }
}
const arrows = (k, x, z, hw) => { for (const s of [-1, 1]) k.quads([[[x, 0.02, z + s * 0.35], [x + 1.1, 0.02, z + s * (hw - 0.25)], [x + 1.45, 0.02, z + s * (hw - 0.25)], [x + 0.35, 0.02, z + s * 0.35]]], [0, 1, 0], 'roboGlow', k.soft); };

export const DEPOTS = {
  // A giant Blade's nose lifted off the ground, and the whole fleet under it.
  hood(k) {
    const hw = 3.5; k.holes.push([[-3.6, -hw], [6.4, -hw], [6.4, hw], [-3.6, hw]]);
    ramp(k, 6.4, -3.6, 4.6, 0, hw);
    const P = { peak: [4.1, 5.4, 0], eR: [2.5, 3.7, 5.3], eL: [2.5, 3.7, -5.3], tR: [-6.7, 0.7, 4.0], tL: [-6.7, 0.7, -4.0], tp: [-6.7, 1.7, 0] };
    const T = [0, -0.5, 0];
    k.slab([P.peak, P.eR, P.tR], T, 'roboShell', FINISH.PAINT); k.slab([P.peak, P.tR, P.tp], T, 'roboShell', FINISH.PAINT);
    k.slab([P.peak, P.eL, P.tL], T, 'roboShell', FINISH.PAINT); k.slab([P.peak, P.tL, P.tp], T, 'roboShell', FINISH.PAINT);
    k.slab([P.tR, P.tL, [-6.7, 0, 4], [-6.7, 0, -4]], [0.4, 0, 0], 'roboInk');
    // The black canopy down its spine, standing off the white.
    k.hull([[2.3, 4.55, 1.5], [2.3, 4.55, -1.5], [3.0, 5.1, 0], [-5.6, 1.5, 1.9], [-5.6, 1.5, -1.9], [-0.6, 4.75, 0.75], [-0.6, 4.75, -0.75], [-3.4, 3.7, 0.7], [-3.4, 3.7, -0.7]], 'roboPane', FINISH.WINDOW);
    // Flanks: black glass under the white, down to the ground.
    for (const s of [-1, 1]) { k.slab([[2.1, 3.3, s * 5.0], [0.9, 0, s * 5.0], [-6.6, 0, s * 3.95], [-6.6, 0.4, s * 3.95]], [0, 0, -s * 0.3], 'roboPane', FINISH.WINDOW);
      k.slab([[2.5, 3.5, s * 5.2], [1.7, 3.3, s * 5.2], [0.4, 0, s * 5.15], [1.5, 0, s * 5.15]], [0, 0, -s * 0.5], 'roboShell', FINISH.PAINT);
      k.bar([0.5, 0.25, s * 5.06], [-6.5, 0.25, s * 4.05], 0.12); }
    k.path([[2.54, 3.45, -5.3], [4.16, 5.15, 0], [2.54, 3.45, 5.3]], 0.2); k.path([[2.5, 3.45, 5.3], [1.55, 0.05, 5.25]], 0.16); 
    fin(k, -2.6, 4.1, 0, 5.2, 1.7); k.box(0.5, 1.2, 0.3, -2.6, 3.4, 0, 'roboInk');
    k.car('blade', 3.1, -1.52, -1.75, 0, 0.431); k.car('prism', -1.2, -3.5, 1.75, 0, 0.431);
  },
  // A vending machine for cars: pick one, it drops to the street.
  tower(k) {
    const zs = [-2.05, 2.05]; const W = 9.0; const x0 = -5.8; const x1 = 1.2; const y0 = 4.2; const fl = 2.95; const floors = 2; const top = y0 + fl * floors;
    k.holes.push([[-4.4, -3.7], [6.2, -3.7], [6.2, 3.7], [-4.4, 3.7]]); ramp(k, 6.2, -4.4, 4.6, 0, 3.7, { roof: 3.6 });
    for (const s of [-1, 1]) k.hull([[x0, 0, s * W / 2], [x1, 0, s * W / 2], [x1 + 1.4, 0, s * W / 2], [x0, y0, s * W / 2], [x1, y0, s * W / 2], ...[[x0, 0], [x1 + 1.4, 0], [x0, y0], [x1, y0]].map(([x, y]) => [x, y, s * 3.72])], 'roboShell', FINISH.PAINT);
    k.hull([-1, 1].flatMap((s) => [[x0, 3.5, s * W / 2], [x1 + 0.9, 3.5, s * (W / 2)], [x1 + 0.9, y0 - 0.05, s * W / 2], [x0, y0 - 0.05, s * W / 2]]), 'roboShell', FINISH.PAINT);
    // The cells: black frame, lit backs, a car nose out in each.
    k.box(0.4, top - y0, W, x0 + 0.2, y0, 0, 'roboInk'); 
    for (let f = 0; f <= floors; f++) k.box(x1 - x0, 0.3, W, (x0 + x1) / 2, y0 + f * fl - 0.15, 0, 'roboInk', FINISH.PAINT);
    for (const [z, t] of [[-W / 2 + 0.2, 0.4], [0, 0.4], [W / 2 - 0.2, 0.4]]) { for (const x of z > 1 ? [x1 - 0.2, x0 + 0.2] : [x1 - 0.2]) k.box(0.4, top - y0, t, x, y0, z, 'roboInk', FINISH.PAINT); if (z < 1) k.box(x1 - x0 - 0.1, top - y0, 0.12, (x0 + x1) / 2 - 0.05, y0, z, '#3A4652'); }
    const looks = ['arrow', 'blade', 'blade', 'prism'];
    for (let f = 0; f < floors; f++) zs.forEach((z, c) => {
      const yb = y0 + f * fl + 0.16; const back = (x, y) => mixC('#BFF6FF', '#2FA9BD', (y - yb) / fl);
      k.quads([[[x0 + 0.42, yb, z - 1.85], [x0 + 0.42, yb, z + 1.85], [x0 + 0.42, yb + fl - 0.32, z + 1.85], [x0 + 0.42, yb + fl - 0.32, z - 1.85]]], [1, 0, 0], back, k.soft);
      k.quads([[[x0 + 0.42, yb, z - 1.84], [x1 - 0.42, yb, z - 1.84], [x1 - 0.42, yb + fl - 0.32, z - 1.84], [x0 + 0.42, yb + fl - 0.32, z - 1.84]]], [0, 0, 1], back, k.soft);
      const look = looks[f * 2 + c]; if (look) k.car(look, -2.15, yb, z); });
    // Its lid, a folded white card, and the roof that is not the same white.
    k.hull([-1, 1].flatMap((s) => [[x0 - 0.3, top + 0.1, s * (W / 2 + 0.3)], [x1 + 1.3, top + 0.1, s * (W / 2 + 0.3)], [x1 + 0.9, top + 0.75, s * (W / 2 + 0.1)], [x0 - 0.1, top + 0.75, s * (W / 2 + 0.1)]]), 'roboShell', FINISH.PAINT);
    k.box(6.2, 0.06, 7.4, -2.2, top + 0.75, 0, ROOF); fin(k, -2.0, top + 0.95, 2.0, 6.0, 1.7);
    k.box(0.5, 0.3, 0.3, -3, top + 0.7, 2.0, 'roboInk'); k.box(0.5, 0.3, 0.3, -1, top + 0.7, 2.0, 'roboInk');
    k.path([[x1 + 0.98, 3.52, -W / 2], [x1 + 0.98, 3.52, W / 2], [x0, 3.52, W / 2 + 0.06]], 0.18); k.path([[x1 + 1.3, top + 0.14, -W / 2 - 0.3], [x1 + 1.3, top + 0.14, W / 2 + 0.3], [x0 - 0.3, top + 0.14, W / 2 + 0.3]], 0.16);
    k.checks([x0 + 0.3, 0.35, W / 2], [1, 0, 0], [0, 1, 0], [0, 0, 1], 14, 6, 0.5, (u) => 1.5 - u * 1.7, 'roboInk');
    k.car('prism', 2.2, -1.74, -1.85, 0, 0.409);
  },
  // A well with the road wound down into it, and a white collar folded round its back.
  well(k) {
    const R = 5.5; const r = 1.9; const zc = 0.2; const xc = -0.9; const mid = (R + r) / 2; const ring = (n, f) => Array.from({ length: n }, (_, i) => f(i / n * Math.PI * 2));
    k.holes.push(ring(48, (a) => [xc + Math.cos(a) * R, zc + Math.sin(a) * R]));
    const pitch = 6.4; const N = 72; const A = (i) => Math.PI / 2 + i / 48 * Math.PI * 2; const Y = (i) => -pitch * i / 48; const at = (i, q, dy = 0) => [xc + Math.cos(A(i)) * q, Y(i) + dy, zc + Math.sin(A(i)) * q];
    for (let i = 0; i < N; i++) {
      k.quads([[at(i, r), at(i, R), at(i + 1, R), at(i + 1, r)]], [0, 1, 0], DARK);
      const m = Math.cos(A(i + 0.5)); const n = Math.sin(A(i + 0.5));
      k.bar(at(i, R - 0.06, 0.45), at(i + 1, R - 0.06, 0.45), 0.13);
      if (i % 4 < 2) k.bar(at(i, mid, 0.05), at(i + 1, mid, 0.05), 0.12, 'roboLit');
    }
    const wall = []; for (let i = 0; i < 48; i++) for (let j = 0; j < 6; j++) { const a = i / 48 * 2 * Math.PI; const b = (i + 1) / 48 * 2 * Math.PI; const p = (t, y) => [xc + Math.cos(t) * R, y, zc + Math.sin(t) * R]; wall.push([a, b, p, -j * 1.4, -(j + 1) * 1.4]); }
    for (const [a, b, p, u, v] of wall) k.quads([[p(a, u), p(b, u), p(b, v), p(a, v)]], [-Math.cos((a + b) / 2), 0, -Math.sin((a + b) / 2)], deep(0, -8.4), k.soft);
    // The way out: level, straight off the top of the turn to the street.
    k.box(HALF - xc, 0.3, R - r, (HALF + xc) / 2, -0.29, zc + mid, DARK); k.bar([xc, 0.1, zc + r], [HALF, 0.1, zc + r], 0.14); k.bar([xc + 2.5, 0.06, zc + R], [HALF, 0.06, zc + R], 0.14);
    // The column: the fin stands on it.
    k.add(new THREE.CylinderGeometry(r, r, 9.2, 8).rotateY(Math.PI / 8).translate(xc, -5.15, zc), 'roboShell', FINISH.PAINT);
    k.add(new THREE.CylinderGeometry(r * 0.72, r * 0.72, 0.1, 8).rotateY(Math.PI / 8).translate(xc, -0.5, zc), 'roboInk');
    fin(k, xc - 3.4, 5.5, zc - 5.4, 5.6, 1.75); k.box(0.5, 0.9, 0.3, xc - 3.4, 4.7, zc - 5.4, 'roboInk');
    // The collar: facets climbing to the back corner, black glass on the inside.
    const M = 7; const from = Math.PI * 0.78; const to = Math.PI * 1.86; const H = (u) => 0.5 + 4.6 * Math.sin(Math.PI * u) ** 0.8;
    for (let i = 0; i < M; i++) { const [u, w] = [i / M, (i + 1) / M]; const p = (t, y, q) => { const a = from + (to - from) * t; return [xc + Math.cos(a) * q, y, zc + Math.sin(a) * q]; };
      const [hu, hw] = [H(u), H(w)]; k.hull([p(u, 0, 5.75), p(w, 0, 5.75), p(u, 0, 6.3), p(w, 0, 6.3), p(u, hu, 6.25), p(w, hw, 6.25), p(u, hu, 6.75), p(w, hw, 6.75)], 'roboShell', FINISH.PAINT);
      const am = from + (to - from) * (u + w) / 2; const g = (e, f) => { const h = hu + (hw - hu) * e; const y = 0.45 + (h - 0.8) * f; const a = p(u, y, 5.75 + 0.5 * y / h); const b = p(w, y, 5.75 + 0.5 * y / h); return [a[0] + (b[0] - a[0]) * e - Math.cos(am) * 0.07, y, a[2] + (b[2] - a[2]) * e - Math.sin(am) * 0.07]; };
      if (hu > 1.3 || hw > 1.3) k.quads([[g(0.07, 0), g(0.93, 0), g(0.93, 1), g(0.07, 1)]], [-Math.cos(am), 0.1, -Math.sin(am)], 'roboPane', 'add', FINISH.WINDOW);
      k.bar(p(u, hu + 0.05, 6.3), p(w, hw + 0.05, 6.3), 0.17); }
    const carOn = (look, i) => { const a = A(i); k.car(look, xc + Math.cos(a) * mid, Y(i), zc + Math.sin(a) * mid, Math.PI / 2 - a, 0.27); };
    carOn('blade', 9); carOn('arrow', 23);
  },
  // A giant Prism: the carriage with its corners cut off, its end open and the floor falling away.
  hangar(k) {
    const Z = 5.7; const H = 5.6; const cut = 1.7; const o = 3.75; const oh = 4.2; const xf = 3.0; const xb = -6.7;
    k.holes.push([[-4.6, -o], [6.4, -o], [6.4, o], [-4.6, o]]); ramp(k, 6.4, -4.6, 4.6, 0, o, { roof: oh });
    const lean = (y) => -0.3 * y; const S = [[-Z, 0], [-Z, H - cut], [-Z + cut, H], [Z - cut, H], [Z, H - cut], [Z, 0], [o, 0], [o, oh - 0.9], [o - 0.9, oh], [-o + 0.9, oh], [-o, oh - 0.9], [-o, 0]];
    // The shell in strips round the mouth, front edge leaning out over the street.
    const strip = (a, b, c, d, p = 'roboShell') => k.hull([a, b, c, d].flatMap(([z, y]) => [[xb - lean(y) * 0.5, y, z], [xf + lean(y), y, z]]), p, FINISH.PAINT);
    for (const s of [-1, 1]) { strip([s * Z, 0], [s * Z, H - cut], [s * o, 0], [s * o, oh - 0.9]); strip([s * Z, H - cut], [s * (Z - cut), H], [s * o, oh - 0.9], [s * (o - 0.9), oh]); }
    strip([-Z + cut, H], [Z - cut, H], [-o + 0.9, oh], [o - 0.9, oh]);
    // The glass down the cut shoulders and the roof panel; checks falling to bits down the flank.
    for (const s of [-1, 1]) k.slab([[xb + 1.6, H - cut + 0.22, s * (Z - 0.22)], [xf - 1.7, H - cut + 0.22, s * (Z - 0.22)], [xf - 2.1, H - 0.22, s * (Z - cut + 0.22)], [xb + 2.1, H - 0.22, s * (Z - cut + 0.22)]], [0, 0.1, s * 0.1], 'roboPane', FINISH.WINDOW);
    k.box(7.0, 0.12, 5.6, -1.9, H, 0, ROOF); for (const x of [-4.2, -1.9, 0.4]) k.hull([-1, 1].flatMap((s) => [[x - 0.9, H + 0.1, s * 2.3], [x + 0.9, H + 0.1, s * 2.3], [x - 0.7, H + 0.4, s * 2.0], [x + 0.7, H + 0.4, s * 2.0]]), 'roboPane', FINISH.WINDOW);
    k.checks([xb + 0.9, 0.55, Z], [1, 0, 0], [0, 1, 0], [0, 0, 1], 16, 5, 0.5, (u) => 1.5 - u * 1.8, 'roboInk');
    // The mouth: a tube round it, the doors drawn back to either side.
    const e = (z, y) => [xf + lean(y) + 0.08, y, z]; k.path([e(-o, 0), e(-o, oh - 0.9), e(-o + 0.9, oh), e(o - 0.9, oh), e(o, oh - 0.9), e(o, 0)], 0.22);
    k.path([[xf + lean(H - cut) + 0.05, H - cut, Z], [xb + 0.7, H - cut, Z + 0.03]], 0.13);
    for (const s of [-1, 1]) k.slab([[0.8, -0.9, s * o], [0.8, oh - 1.0, s * o], [0.8, oh - 0.1, s * (o - 0.9)], [0.8, oh - 0.1, s * (o - 1.3)], [0.8, -0.9, s * (o - 1.3)]], [0.3, 0, 0], 'roboPane', FINISH.WINDOW);
    k.slab([[xf + lean(oh + 0.25) + 0.02, oh + 0.3, -3.2], [xf + lean(oh + 0.25) + 0.02, oh + 0.3, 3.2], [xf + lean(H - 0.2) + 0.02, H - 0.2, 3.2], [xf + lean(H - 0.2) + 0.02, H - 0.2, -3.2]], [0.08, 0, 0], 'roboInk', FINISH.PAINT);
    k.word('AUTO MATE', 0.85, 5.6, (g) => g.rotateX(-0.29).rotateY(Math.PI / 2).translate(xf + lean(4.9) + 0.14, 4.9, 0), 'roboLit');
    k.car('blade', 3.3, -1.3, -1.85, 0, 0.396); k.car('arrow', -3.3, -4.06, -1.85, 0, 0.396); k.car('prism', -1.2, -3.18, 1.85, 0, 0.396);
  },
};
const LABEL = { hood: 'A', tower: 'B', well: 'C', hangar: 'D' };

const poly = (pts) => pts.map(([x, z]) => new THREE.Vector2(x, -z));
function sheet(w0, w1, d0, d1, holes, y, paint, thick = 0) {
  const s = new THREE.Shape(poly([[w0, d0], [w1, d0], [w1, d1], [w0, d1]])); for (const h of holes) s.holes.push(new THREE.Path(poly(h)));
  const g = thick ? new THREE.ExtrudeGeometry(s, { depth: thick, bevelEnabled: false }) : new THREE.ShapeGeometry(s); g.rotateX(-Math.PI / 2).translate(0, y - thick, 0); return [g, paint];
}
export function build(taxi, opts = {}) {
  const { scene } = taxi;
  scene.traverse((o) => { if ((o.isMesh || o.isPoints || o.isLine || o.isSprite) && o.name !== 'sky') Object.defineProperty(o, 'visible', { get: () => false, set() {} }); });
  unmarkEmissive(scene);
  const stage = new THREE.Group(); const ids = (opts.only ?? Object.keys(DEPOTS).join()).split(',');
  const roads = []; const ground = kit();
  ids.forEach((id, n) => {
    const gap = opts.gap ?? 25; const a = n - (ids.length - 1) / 2; // along the screen's own horizontal: +x -z
    const [ox, oz] = ids.length > 1 ? [a * gap, -a * gap] : [0, 0];
    const k = kit(); DEPOTS[id](k); const g = new THREE.Group(); g.position.set(ox, KERB, oz); stage.add(g);
    const pad = ground.add(...sheet(-HALF, HALF, -HALF, HALF, k.holes, KERB, 'sidewalk', KERB)); pad.translate(ox, 0, oz); stampMat(pad, { top: MAT.PAVING }); roads.push(k.holes.map((h) => h.map(([x, z]) => [x + ox, z + oz])));
    const geo = mergeGeometries(k.solid, false); const body = new THREE.Mesh(geo, propMaterial({ gloss: { geometry: geo, floor: -20 }, smooth: true })); body.castShadow = body.receiveShadow = true; g.add(body); markOccluder(body);
    const um = () => unlitMaterial({ vertexColors: true }); const lamps = new THREE.Mesh(mergeGeometries(k.lit, false), um()); const soft = new THREE.Mesh(mergeGeometries(k.soft, false), um()); g.add(lamps, soft); markEmissive(lamps, 'window'); 
    // Two of them out on the street and going opposite ways.
    k.car('arrow', 9.7, -KERB, 7.4, -Math.PI / 2 + 0.2); k.car('blade', 13.6, -KERB, -6.4, Math.PI / 2 - 0.2);
    for (const c of k.cars) { const rig = createFleetMesh(c.look); rig.shell.visible = true; rig.tickSign(true, Infinity); rig.group.position.set(c.x, c.y, c.z); rig.group.rotation.set(0, c.yaw, c.pitch); g.add(rig.group); markEmissive(rig.band, 'pod'); for (const o of rig.occluders) markOccluder(o); }
    for (let z = -11; z < 12; z += 3.2) ground.quads([[[ox + 11.5, 0.03, oz + z], [ox + 11.7, 0.03, oz + z], [ox + 11.7, 0.03, oz + z + 1.5], [ox + 11.5, 0.03, oz + z + 1.5]]], [0, 1, 0], '#D9DCE0');
  });
  const road = ground.add(...sheet(-160, 160, -160, 160, roads.flat(), 0, 'asphalt')); stampMat(road, { top: MAT.ASPHALT });
  for (const g of ground.solid) g.deleteAttribute('aFinish');
  const gm = new THREE.Mesh(mergeGeometries(fillMat(ground.solid), false), patchProc(propMaterial())); gm.receiveShadow = true; stage.add(gm); markOccluder(gm);
  scene.add(stage); window.__stage = { zc: 0, project: null };
  return ids;
}
