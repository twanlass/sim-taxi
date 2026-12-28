// The shop's two shark hats: a head bursting up through the roof, and the fin alone. Tyler, 2026-12-28: "the shark from the
// Jaws movie poster", so a long pointed snout over a tall dark arch of a mouth, small black eyes, and nothing at the neck but
// the roof it comes through; "add a fin so that reads from the side"; and "separately try a shark fin only lol". He turned
// down a ring of foam, a head leaned forward over the windshield, teeth that were each a cone, and a blue bullet of a head.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bakeColor, setFinish, softenNormals, FINISH } from '../util/geo.js';
import { color } from '../palette.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const clamp = (t) => Math.max(0, Math.min(1, t));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a + (b - a) * t;
const flat = (g) => (g.index ? g.toNonIndexed() : g);
const paint = (g, name, finish = FINISH.MATTE, crease = 50) => softenNormals(setFinish(bakeColor(flat(g), color(name)), finish), crease);
const join = (parts) => { const g = mergeGeometries(parts, false); parts.forEach((p) => p.dispose()); return g; };
/** `[[x, value], ...]` read as a smooth curve. */
const curve = (rows) => {
  const xs = rows.map((r) => r[0]);
  return (x) => {
    if (x <= xs[0]) return rows[0][1];
    const last = rows.length - 1;
    if (x >= xs[last]) return rows[last][1];
    let i = 0;
    while (x > xs[i + 1]) i++;
    const at = (j) => rows[Math.max(0, Math.min(last, j))];
    const [p, a, b, q] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    const h = b[0] - a[0];
    const t = (x - a[0]) / h;
    const ma = (b[1] - p[1]) / Math.max(1e-6, b[0] - p[0]) * h;
    const mb = (q[1] - a[1]) / Math.max(1e-6, q[0] - a[0]) * h;
    return (2 * t ** 3 - 3 * t * t + 1) * a[1] + (t ** 3 - 2 * t * t + t) * ma + (3 * t * t - 2 * t ** 3) * b[1] + (t ** 3 - t * t) * mb;
  };
};
/** A sheet of `rows` by `cols` cells through `at(r, c)`, `name(r, c)` its colours. One skin: the shading runs across a change of colour. */
function sheet(rows, cols, at, name, flip = false) {
  const by = new Map();
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const q = [at(r, c), at(r, c + 1), at(r + 1, c + 1), at(r + 1, c)];
    const n = name(r, c);
    if (!by.has(n)) by.set(n, []);
    for (const t of [[0, 1, 2], [0, 2, 3]]) {
      const [a, b, d] = (flip ? [...t].reverse() : t).map((i) => q[i]);
      if (a.distanceTo(b) < 1e-5 || b.distanceTo(d) < 1e-5 || a.distanceTo(d) < 1e-5) continue;
      for (const v of [a, b, d]) by.get(n).push(v.x, v.y, v.z);
    }
  }
  const parts = [...by].filter(([, p]) => p.length).map(([n, p]) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    g.computeVertexNormals();
    return setFinish(bakeColor(g, color(n)), n === 'sharkMouth' ? FINISH.MATTE : FINISH.PAINT);
  });
  return softenNormals(join(parts), 60);
}
/** A small, flat black eye with a pale rim. */
function eye(x, y, z, s, r) {
  const at = (g, out) => g.rotateY(-s * 0.4).translate(x + out * 0.3, y + out * 0.25, z * s + s * out);
  return [
    paint(at(new THREE.SphereGeometry(r * 1.22, 14, 10).scale(1, 1, 0.42), 0), 'sharkBelly'),
    paint(at(new THREE.SphereGeometry(r, 14, 10).scale(1, 1, 0.5), r * 0.18), 'sharkEye', FINISH.PAINT),
    paint(at(new THREE.SphereGeometry(r * 0.28, 8, 6), r * 0.62).translate(r * 0.35, r * 0.2, 0), 'sharkTooth', FINISH.PAINT),
  ];
}
/** The fin, its foot on y = 0 from `x` back, swept, and flared at the foot where it grows out of whatever it stands on. */
function fin(x, y, high, long, thick) {
  const lead = (v) => x - long * (0.75 * v ** 1.5);
  const trail = (v) => x - long * (1 + 0.1 * v - 0.22 * Math.sin(v * Math.PI));
  const n = 24;
  return sheet(14, n, (r, c) => {
    const v = r / 14;
    const a = (c / n) * Math.PI * 2;
    const [f, b] = [lead(v), trail(v)];
    const half = Math.max(0, (f - b) / 2) * (r === 14 ? 0 : 1);
    return V((f + b) / 2 + Math.cos(a) * half, y + high * Math.sin(v * Math.PI / 2), Math.sin(a) * thick * (1 - v * 0.75) * (r === 14 ? 0 : 1));
  }, () => 'sharkSkin', true);
}

// ---- The head: one skin ----
//
// Tyler, 2026-12-28, on a head put together out of a shell, a jaw, a tube of gum and a sheet of palate: "less low poly.
// Integrate the mouth and gum geo with the body." So it is a field, solid below zero, and the skin is drawn round it: the jaw
// runs into the throat, the mouth is scooped out with a rounded lip, and the gum is a swelling of the same surface in another
// colour. In the taxi's own directions: +x ahead, y = 0 on the roof.

const FLOOR = -0.26;
const TIP = 2.28;
/** Where the snout begins to close. */
const EGG = 1.72;
/** A curve read off a table, for the field: it is asked some hundreds of thousands of times, and the head took 250 ms to build. */
const table = (rows) => {
  const [lo, step] = [-0.5, 0.005];
  const v = Float64Array.from({ length: 580 }, (_, i) => curve(rows)(lo + i * step));
  return (y) => { const t = Math.max(0, Math.min(578.999, (y - lo) / step)); const i = Math.floor(t); return v[i] + (v[i + 1] - v[i]) * (t - i); };
};
const spine = table([[-0.4, -0.14], [0, -0.1], [0.4, -0.07], [0.8, -0.07], [1.2, -0.05], [1.6, -0.01], [2, 0.04], [2.3, 0.07]]);
const deep = table([[-0.4, 0.5], [0, 0.55], [0.4, 0.6], [0.8, 0.59], [1.2, 0.5], [1.6, 0.38], [2, 0.27], [2.3, 0.22]]);
// Wide at the neck, full in the cheek and blunt at the nose: narrow at both ends, it was a diamond from ahead (Tyler, 2026-12-28).
const broad = table([[-0.4, 0.62], [0, 0.66], [0.4, 0.7], [0.8, 0.72], [1.2, 0.69], [1.6, 0.58], [2, 0.41], [2.3, 0.28]]);
const smin = (a, b, k) => { const h = clamp(0.5 + (0.5 * (b - a)) / k); return mix(b, a, h) - k * h * (1 - h); };
const smax = (a, b, k) => -smin(-a, -b, k);
/** An ellipsoid turned `turn` radians in the car's own plane, about as far as it says it is near its surface. */
const ellipsoid = (cx, cy, turn, rx, ry, rz) => {
  const c = Math.cos(turn); const s = Math.sin(turn);
  return (x, y, z) => {
    const dx = x - cx; const dy = y - cy;
    const u = (dx * c + dy * s) / rx; const v = (dy * c - dx * s) / ry; const w = z / rz;
    const k = Math.sqrt(u * u + v * v + w * w);
    return k < 1e-6 ? -Math.min(rx, ry, rz) : (k * (k - 1)) / Math.sqrt((u / rx) ** 2 + (v / ry) ** 2 + (w / rz) ** 2);
  };
};
// The lower jaw. A great white has no chin: the belly runs straight up into the jaw, and the jaw stops well short of the snout
// (Tyler, 2026-12-28, on one that stuck out ahead: "too much chin").
const jaw = ellipsoid(0.27, 0.6, 1.2, 0.66, 0.36, 0.62);
/** The mouth: which way it opens, and the bowl of it, `tall` above its middle and `low` below. */
const GAPE = { x: 0.7, y: 1.16, turn: 0.62, deep: 0.8, tall: 0.66, low: 0.4, wide: 0.62 };
/**
 * How far out of the mouth's middle a point is, 1 on its edge, and the power it was measured by. Tyler, 2026-12-28, on one that
 * was an ellipse: "too circular. Try more of a flatter bottom and rounded point at the top". So the power is under 2 above the
 * middle, which draws the sides in to a point, and well over it below, which squares the corners off.
 */
const arch = (v, w) => {
  const p = v > 0 ? 1.45 : 3.2;
  const [a, b] = [Math.abs(v) / (v > 0 ? GAPE.tall : GAPE.low), Math.abs(w) / GAPE.wide];
  return { a, b, p, r: (a ** p + b ** p) ** (1 / p) };
};
const bowl = (x, y, z) => {
  const [c, s] = [Math.cos(GAPE.turn), Math.sin(GAPE.turn)];
  const [dx, dy] = [x - GAPE.x, y - GAPE.y];
  const u = (dx * c + dy * s) / GAPE.deep; const v = dy * c - dx * s;
  const { a, b, p, r } = arch(v, z);
  const k = Math.hypot(u, r);
  if (k < 1e-6) return -GAPE.low;
  const n = r < 1e-6 ? 0 : r;
  const da = n && (a / n) ** (p - 1) / (v > 0 ? GAPE.tall : GAPE.low); const db = n && (b / n) ** (p - 1) / GAPE.wide;
  return (k * (k - 1)) / Math.hypot(u / GAPE.deep, n * da, n * db);
};
/** The shark with its mouth not cut yet. */
const flesh = (x, y, z) => {
  // The last of the snout closes like the end of an egg. Its height is in the field too, or the tip comes out in facets.
  const a = deep(y); const b = broad(y); const up = Math.max(0, y - EGG); const c = TIP - EGG;
  const dx = (x - spine(y)) / a; const dz = z / b; const dy = up / c;
  const k = Math.sqrt(dx * dx + dy * dy + dz * dz);
  const body = k < 1e-6 ? -Math.min(a, b) : (k * (k - 1)) / Math.sqrt((dx / a) ** 2 + (dy / c) ** 2 + (dz / b) ** 2);
  return smin(body, jaw(x, y, z), 0.3);
};
const head = (x, y, z) => {
  const f = flesh(x, y, z); const b = bowl(x, y, z);
  // The gum swells round the inside of the lip.
  const gum = 0.05 * Math.exp(-(((f + 0.06) / 0.08) ** 2) - (b / 0.09) ** 2);
  return smax(f, -b, 0.07) - gum;
};
/** Its colours, as where one gives way to the next: the triangles are cut along these lines, so none of them is a staircase. */
const lip = (p) => bowl(p.x, p.y, p.z) - 0.035;              // below zero, the inside of the mouth
const throat = (p) => flesh(p.x, p.y, p.z) + 0.24;          // and there below zero, past the gum
const back = (p) => p.x - spine(p.y) - 0.1 * broad(p.y) + 0.06 * Math.sin(p.y * 3.4 - 0.6);  // below zero, the blue

const slope = (p) => {
  const e = 0.004;
  return V(head(p.x + e, p.y, p.z) - head(p.x - e, p.y, p.z), head(p.x, p.y + e, p.z) - head(p.x, p.y - e, p.z),
    head(p.x, p.y, p.z + e) - head(p.x, p.y, p.z - e)).multiplyScalar(0.5 / e);
};
/** The skin of `head`, by surface nets: a point in every cell it passes through, joined to its neighbours', then pulled onto it. */
function skin(cell) {
  const lo = [-1, FLOOR - cell * 1.6, -0.9]; const hi = [1.3, TIP + 0.1, 0.9];
  const [nx, ny, nz] = lo.map((l, i) => Math.ceil((hi[i] - l) / cell) + 1);
  const id = (i, j, k) => i + nx * (j + ny * k);
  const f = new Float32Array(nx * ny * nz);
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) f[id(i, j, k)] = head(lo[0] + i * cell, lo[1] + j * cell, lo[2] + k * cell);
  const EDGES = [];
  for (let a = 0; a < 8; a++) for (const bit of [1, 2, 4]) if (!(a & bit)) EDGES.push([a, a | bit]);
  const at = (c) => [c & 1, (c >> 1) & 1, (c >> 2) & 1];
  const points = new Map();
  for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    // Most cells are all shark or all air.
    let solid = 0;
    for (let c = 0; c < 8; c++) if (f[id(i + (c & 1), j + ((c >> 1) & 1), k + (c >> 2))] < 0) solid += 1;
    if (solid === 0 || solid === 8) continue;
    const p = V(0, 0, 0); let n = 0;
    for (const [a, b] of EDGES) {
      const [A, B] = [at(a), at(b)];
      const [fa, fb] = [f[id(i + A[0], j + A[1], k + A[2])], f[id(i + B[0], j + B[1], k + B[2])]];
      if (fa < 0 === fb < 0) continue;
      const t = fa / (fa - fb);
      p.x += mix(A[0], B[0], t); p.y += mix(A[1], B[1], t); p.z += mix(A[2], B[2], t); n += 1;
    }
    p.multiplyScalar(cell / n).add(V(lo[0] + i * cell, lo[1] + j * cell, lo[2] + k * cell));
    let g = slope(p);
    for (let r = 0; r < 3; r++) {
      const step = clamp(Math.abs(head(p.x, p.y, p.z)) / Math.max(0.2, g.lengthSq()) / (cell * 0.6)) * cell * 0.6;
      p.addScaledVector(g, -Math.sign(head(p.x, p.y, p.z)) * step);
      g = slope(p);
    }
    points.set(id(i, j, k), { p, n: g.normalize() });
  }
  const tris = [];
  const quad = (a, b, c, d, out) => {
    const q = [a, b, c, d].map((key) => points.get(key));
    if (q.some((v) => !v)) return;
    if (!out) q.reverse();
    // Across the shorter way, so that no fold is bridged.
    if (q[0].p.distanceToSquared(q[2].p) < q[1].p.distanceToSquared(q[3].p)) tris.push([q[0], q[1], q[2]], [q[0], q[2], q[3]]);
    else tris.push([q[1], q[2], q[3]], [q[1], q[3], q[0]]);
  };
  for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const here = f[id(i, j, k)] < 0;
    if (here !== f[id(i + 1, j, k)] < 0) quad(id(i, j - 1, k - 1), id(i, j, k - 1), id(i, j, k), id(i, j - 1, k), here);
    if (here !== f[id(i, j + 1, k)] < 0) quad(id(i - 1, j, k - 1), id(i - 1, j, k), id(i, j, k), id(i, j, k - 1), here);
    if (here !== f[id(i, j, k + 1)] < 0) quad(id(i - 1, j - 1, k), id(i, j - 1, k), id(i, j, k), id(i - 1, j, k), here);
  }
  return tris;
}
/** Cut `tris` along `line` = 0: what is below it, and what is above. */
function cut(tris, line) {
  const [below, above] = [[], []];
  const half = (a, b) => {
    const [fa, fb] = [line(a.p), line(b.p)];
    const t = fa / (fa - fb);
    return { p: a.p.clone().lerp(b.p, t), n: a.n.clone().lerp(b.n, t).normalize() };
  };
  for (const t of tris) {
    const low = t.map((v) => line(v.p) < 0);
    const n = low.filter(Boolean).length;
    if (n === 0 || n === 3) { (n ? below : above).push(t); continue; }
    const one = low.findIndex((l) => l === (n === 1));
    const [a, b, c] = [t[one], t[(one + 1) % 3], t[(one + 2) % 3]];
    const [ab, ac] = [half(a, b), half(a, c)];
    (n === 1 ? below : above).push([a, ab, ac]);
    (n === 1 ? above : below).push([ab, b, c], [ab, c, ac]);
  }
  return [below, above];
}
function coat(tris, name, finish) {
  const g = new THREE.BufferGeometry();
  const all = tris.flat();
  g.setAttribute('position', new THREE.Float32BufferAttribute(all.flatMap((v) => v.p.toArray()), 3));
  bakeColor(g, color(name));
  // The field's own slope, which is smoother than anything worked out from the triangles.
  g.setAttribute('normal', new THREE.Float32BufferAttribute(all.flatMap((v) => v.n.toArray()), 3));
  return setFinish(g, finish);
}

/**
 * Both rows of teeth in one mesh, like a set of dentures: even, flat triangles that touch, or nearly, at the gum. Tyler,
 * 2026-12-28, sent a photo of a great white for them, after teeth that were each a cone and then a band with "pokey bits".
 * Then "less but wider teeth". An even number above, since one in the peak of the mouth folds in half.
 */
function dentures() {
  const [c, s] = [Math.cos(GAPE.turn), Math.sin(GAPE.turn)];
  const put = (u, v, w) => V(GAPE.x + u * c - v * s, GAPE.y + u * s + v * c, w);
  // Where the bowl comes out through the flesh, `a` round from the top.
  const rim = (a, bury) => {
    const [v, w] = [Math.cos(a) * (Math.cos(a) > 0 ? GAPE.tall : GAPE.low), Math.sin(a) * GAPE.wide];
    const { r } = arch(v, w);
    const on = (q) => put(-Math.cos(q) * GAPE.deep, (Math.sin(q) * v) / r, (Math.sin(q) * w) / r);
    let [i, o] = [0.2, Math.PI * 0.95];
    for (let n = 0; n < 24; n++) { const m = (i + o) / 2; const p = on(m); if (flesh(p.x, p.y, p.z) < -bury) i = m; else o = m; }
    return on(i);
  };
  const PER = 8; const rows = [];
  for (const [n, from, to, bury, base, long] of [[6, -1.66, 1.66, 0.11, 0.06, 0.27], [4, 2.08, 2 * Math.PI - 2.08, 0.085, 0.05, 0.24]]) {
    const COLS = n * PER;
    // Evenly along the lip rather than evenly round it.
    const fine = Array.from({ length: 121 }, (_, i) => rim(mix(from, to, i / 120), bury));
    const line = new THREE.CatmullRomCurve3(fine);
    const mid = fine.reduce((sum, p) => sum.add(p), V(0, 0, 0)).multiplyScalar(1 / fine.length);
    const heart = put(0.1, 0, 0).lerp(mid, 0.25);
    const frames = Array.from({ length: COLS + 1 }, (_, i) => {
      const u = i / COLS;
      const p = line.getPointAt(u);
      const along = line.getTangentAt(u);
      const up = heart.clone().sub(p).normalize().add(V(c, s, 0).multiplyScalar(0.3));
      up.addScaledVector(along, -up.dot(along)).normalize();
      const out = V(0, 0, 0).crossVectors(along, up).normalize();
      if (out.dot(V(c, s, 0)) < 0) out.negate();
      const t = Math.abs(((i % PER) / PER) * 2 - 1);
      const big = 0.62 + 0.38 * Math.sin(u * Math.PI) ** 0.6;
      // Set back a little, so that the gum closes over the root at an angle instead of grazing it.
      p.addScaledVector(out, -0.015);
      return { p, up, out, high: (base + long * (1 - t)) * big, fat: 0.012 + 0.026 * (1 - t) };
    });
    const R = 6;
    const at = (r, i) => {
      const { p, up, out, high, fat } = frames[i];
      const q = (r / R) * Math.PI;
      // Round in section, from the root up the outside, over the edge and down the inside.
      return p.clone().addScaledVector(up, Math.sin(q) ** 0.9 * (high + 0.07) - 0.07).addScaledVector(out, Math.cos(q) * fat);
    };
    const flip = V(0, 0, 0).crossVectors(at(1, 6).sub(at(1, 5)), at(2, 5).sub(at(1, 5))).dot(frames[5].out) < 0;
    rows.push(sheet(R, COLS, at, () => 'sharkTooth', flip));
  }
  return rows;
}

function wholeHead() {
  // Sawn off flat, and open, below the roof.
  const [neck] = cut(skin(0.07), (p) => FLOOR - p.y);
  const [inside, outside] = cut(neck, lip);
  const [mouth, gum] = cut(inside, throat);
  const [blue, white] = cut(outside, back);
  const parts = [
    coat(blue, 'sharkSkin', FINISH.PAINT), coat(white, 'sharkBelly', FINISH.PAINT), coat(gum, 'sharkGum', FINISH.PAINT), coat(mouth, 'sharkMouth', FINISH.MATTE),
    ...dentures(),
    // The fin on its back, which is what says shark from the side (Tyler, 2026-12-28).
    fin(0.42, 0, 0.86, 0.86, 0.1).rotateZ(1.2).translate(-0.33, 0.55, 0),
  ];
  /** On the skin at height `y`, `a` round from straight ahead. */
  const on = (y, a, off = 0) => {
    let [i, o] = [0, 1.2];
    for (let n = 0; n < 20; n++) { const m = (i + o) / 2; if (flesh(spine(y) + Math.cos(a) * m, y, Math.sin(a) * m) < 0) i = m; else o = m; }
    return V(spine(y) + Math.cos(a) * (i + off), y, Math.sin(a) * (i + off));
  };
  for (const s of [-1, 1]) {
    const e = on(1.56, 1.75);
    parts.push(...eye(e.x, e.y, e.z - 0.012, s, 0.085));
    for (let i = 0; i < 3; i++) {
      const pts = Array.from({ length: 7 }, (_, j) => on(0.2 + i * 0.15 - 0.05 * Math.sin((j / 6) * Math.PI), s * mix(1.1, 2.1, j / 6), -0.004));
      parts.push(paint(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 10, 0.022, 5), 'sharkGill'));
    }
  }
  return join(parts);
}

/** Coming up through the roof, mouth open to the sky. About the middle of the roof, like every hat (`HATS`, geometry/rooftoys.js). */
export function sharkHeadGeometry() {
  return wholeHead();
}

/** The fin on its own, on the back of the roof. It is no crown, so the taxi sign has to stand ahead of it (`dressRoof`, geometry/taxi.js). */
export function sharkFinGeometry() {
  return fin(0.12, -0.05, 1.3, 1.02, 0.16);
}
