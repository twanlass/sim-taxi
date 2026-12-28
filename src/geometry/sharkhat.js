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
/**
 * A row of teeth in one piece, like a set of dentures: a white band along `line` with `n` points on its edge, `base` high
 * between them and `long` more at the longest. Its root is buried in the gum. Tyler, 2026-12-28, on teeth that were each
 * their own cone: "one white mesh with some pokey bits".
 */
function dentures(line, n, dir, base, long) {
  const PER = 4;
  const COLS = n * PER;
  // How far across the band, and how much of the way to its edge: up the outside, over the edge, down the inside.
  const across = [[0.045, 0], [0.05, 0.45], [0.01, 1], [-0.035, 0.45], [-0.04, 0]];
  return sheet(across.length - 1, COLS, (r, c) => {
    const u = 0.05 + (0.9 * c) / COLS;
    const p = line.getPointAt(u);
    const along = line.getTangentAt(u);
    const out = V(-along.z, 0, along.x).normalize();
    if (out.x * (p.x - 0.3) + out.z * p.z < 0) out.negate();
    const point = 1 - Math.abs(((c % PER) / PER) * 2 - 1);
    const big = 0.55 + 0.45 * Math.sin(u * Math.PI);
    const [o, k] = across[r];
    const high = (base + long * point) * big * k;
    // A tooth stands out from the band down its middle, which is what gives it a face each side.
    return p.addScaledVector(out, o + (r === 1 ? 0.03 * point : 0)).add(V(0, dir * high, 0));
  }, () => 'sharkTooth', dir < 0);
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
/** The fin, its foot on y = 0 from `x` back, swept. */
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

const HINGE = V(0.2, 0.3, 0);
/**
 * A shark's head and shoulders looking along +x, its mouth `open` radians. The mouth is set back under a blunt snout and the
 * body only gets thicker behind it: a mouth right at the tip of an even tube read as a bottle.
 */
function wholeHead(open) {
  const top = curve([[-1, 1.0], [-0.6, 1.08], [-0.2, 1.12], [0.2, 1.1], [0.6, 1.0], [1, 0.86], [1.4, 0.69], [1.7, 0.55], [1.78, 0.48]]);
  const wide = curve([[-1, 0.5], [-0.6, 0.6], [-0.2, 0.71], [0.2, 0.77], [0.55, 0.72], [0.9, 0.56], [1.3, 0.33], [1.65, 0.13], [1.75, 0.06], [1.78, 0]]);
  const under = curve([[-1, 0], [-0.5, -0.04], [0, 0], [0.3, 0.33], [0.95, 0.33], [1.3, 0.35], [1.65, 0.41], [1.78, 0.48]]);
  const ROWS = 24; const COLS = 32;
  const X = (r) => { const t = r / ROWS; return -1 + 2.78 * (1 - (1 - t) ** 1.45); };
  const ring = (x, k) => {
    const a = (k / COLS) * Math.PI * 2;
    const [t, l, w] = [top(x), under(x), wide(x)];
    // The widest line: low on the snout, whose underside is flat with a round edge, and at the middle of the body.
    const mid = mix(l + (t - l) * 0.5, l + (t - l) * 0.34, smooth(-0.1, 0.4, x));
    const c = Math.cos(a);
    return V(x, mid + (c > 0 ? t - mid : mid - l) * c, Math.sin(a) * w);
  };
  const at = (r, k) => ring(X(r), k % COLS);
  const ang = (k) => Math.abs((((k + 0.5) / COLS) * 360 + 180) % 360 - 180);
  const tilt = (g, a) => g.translate(-HINGE.x, -HINGE.y, 0).rotateZ(a).translate(HINGE.x, HINGE.y, 0);
  const upper = [
    sheet(ROWS, COLS, at, (r, k) => {
      const a = ang(k); const x = X(r + 0.5);
      // The back of the throat, behind the lower jaw.
      if (x > 0.16 && x < 0.5 && a > 118 && Math.abs(at(r, k).z) < wide(x) * 0.8) return 'sharkMouth';
      return a > 96 ? 'sharkBelly' : 'sharkSkin';
    }),
    // The back is shut.
    sheet(1, COLS, (r, k) => (r ? at(0, k) : V(-1, 0.5, 0)), () => 'sharkSkin'),
    // The fin on its back, which is what says shark from the side (Tyler, 2026-12-28).
    fin(0.4, 0, 0.82, 0.84, 0.1).rotateZ(-0.32).translate(0.02, 1.0, 0),
  ];
  for (const s of [-1, 1]) {
    upper.push(...eye(0.96, 0.67, 0.5, s, 0.085));
    for (let i = 0; i < 3; i++) {
      const x = -0.12 - i * 0.17;
      const mid = (top(x) + under(x)) / 2;
      const pts = Array.from({ length: 6 }, (_, j) => {
        const c = Math.cos(0.95 + j * 0.2);
        return V(x - 0.05 * Math.sin((j / 5) * Math.PI), mid + (c > 0 ? top(x) - mid : mid - under(x)) * c, s * Math.sin(0.95 + j * 0.2) * (wide(x) + 0.004));
      });
      upper.push(paint(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 8, 0.024, 5), 'sharkGill'));
    }
  }
  // A jaw's edge, from one corner of the mouth round to the other: the gum, and the teeth standing in it.
  const row = (n, from, to, half, y, dir, base, long) => {
    const pts = [];
    for (let i = 0; i <= 10; i++) { const x = mix(from, to, (i / 10) ** 0.7); pts.push(V(x, y, half(x))); }
    const line = new THREE.CatmullRomCurve3([...pts, ...pts.slice(0, -1).reverse().map((p) => V(p.x, p.y, -p.z))]);
    return [paint(new THREE.TubeGeometry(line, 40, 0.068, 10), 'sharkGum'), dentures(line, n, dir, base, long)];
  };
  const U = (x) => wide(Math.min(x, 0.6)) * 0.88 * Math.sqrt(Math.max(0, 1 - smooth(0.4, 1.03, x) ** 2));
  upper.push(...row(9, 0.16, 1.02, U, 0.33, -1, 0.17, 0.2));
  // The roof of the mouth, laid inside the gum.
  upper.push(sheet(16, 6, (r, k) => { const x = mix(0.2, 1.03, r / 16); return V(x, 0.315, mix(-1, 1, k / 6) * U(x)); }, () => 'sharkMouth', true));
  // The lower jaw: a scoop in the same U, a little shorter, deep at the back where it runs into the throat.
  const U2 = (x) => U(Math.min(1.03, x + 0.08)) * 0.96;
  const JR = 16; const JC = 20;
  const jx = (r) => { const t = r / JR; return -0.3 + 1.25 * (1 - (1 - t) ** 1.7); };
  const jawAng = (k) => Math.abs((((k + 0.5) / JC) * 360 + 180) % 360 - 180);
  const jaw = [sheet(JR, JC, (r, k) => {
    const x = jx(r); const a = ((k % JC) / JC) * Math.PI * 2; const c = Math.cos(a);
    const w = Math.max(0, U2(x)) * 1.04;
    const deep = 0.4 * Math.sqrt(Math.max(0, 1 - clamp((x + 0.1) / 1.05) ** 2));
    return V(x, 0.29 + (c > 0 ? 0.015 : deep) * c, Math.sin(a) * w);
  }, (r, k) => (jawAng(k) < 80 ? 'sharkMouth' : 'sharkBelly'))];
  jaw.push(paint(new THREE.SphereGeometry(0.24, 14, 9).scale(1.7, 0.22, 0.95).translate(0.5, 0.31, 0), 'sharkGum'));
  jaw.push(...row(8, 0.16, 0.94, U2, 0.28, 1, 0.16, 0.17));
  return join([...upper.map((g) => tilt(g, open * 0.45)), ...jaw.map((g) => tilt(g, -open * 0.55))]);
}


/**
 * Coming up through the roof, mouth open to the sky. About the middle of the roof, like every hat (`HATS`,
 * geometry/rooftoys.js); the neck runs on down below it, so there is no edge to see where it comes through.
 */
export function sharkHeadGeometry() {
  // Turned about the middle of the neck, then stood in the middle of the cab.
  return wholeHead(1.2).translate(0.8, -0.52, 0).rotateZ(1.12).translate(-0.4, -0.06, 0);
}

/** The fin on its own, on the back of the roof. It is no crown, so the taxi sign has to stand ahead of it (`dressRoof`, geometry/taxi.js). */
export function sharkFinGeometry() {
  return fin(0.12, -0.05, 1.3, 1.02, 0.16);
}
