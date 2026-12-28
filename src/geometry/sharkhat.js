// The shop's two shark hats: a head bursting up through the roof, and the fin alone. Tyler, 2026-12-28, off three takes
// of a head: the one coming up out of the roof, "very Jaws", without the ring of foam it had, in the middle of the cab;
// and "separately try a shark fin only lol". Leaned forward over the windshield with less neck, he liked it less. The
// other two takes were the head sat on the roof like the rest of the hats, and one swallowing the cab.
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
    return setFinish(bakeColor(g, color(n)), FINISH.PAINT);
  });
  return softenNormals(join(parts), 60);
}
/**
 * A tooth with its root at `p`, pointing along `dir`, broad along `along`. Half as thick as the gum it stands in and as round:
 * with eight sides on each, and nearly as thick, the line where they met came out in lumps (Tyler, 2026-12-28: "weird geometry
 * artifact stuff").
 */
function tooth(p, dir, along, long, wide) {
  const g = flat(new THREE.ConeGeometry(wide, long, 14, 1, true).translate(0, long * 0.5 + 0.02, 0));
  const y = dir.clone().normalize();
  const z = new THREE.Vector3().crossVectors(along, y).normalize();
  const x = new THREE.Vector3().crossVectors(y, z);
  g.scale(1, 1, 0.45).applyMatrix4(new THREE.Matrix4().makeBasis(x, y, z).setPosition(p));
  return paint(g, 'sharkTooth', FINISH.PAINT, 70);
}
function eye(x, y, z, s, r) {
  const at = (g, out) => g.rotateY(-s * 0.35).translate(x + out * 0.3, y + out * 0.25, z * s + s * out);
  return [
    paint(at(new THREE.SphereGeometry(r * 1.18, 20, 14).scale(1, 1, 0.4), 0), 'sharkBelly'),
    paint(at(new THREE.SphereGeometry(r, 20, 14).scale(1, 1, 0.5), r * 0.2), 'sharkEye', FINISH.PAINT),
    paint(at(new THREE.SphereGeometry(r * 0.3, 8, 6), r * 0.62).translate(r * 0.3, r * 0.35, 0), 'sharkTooth', FINISH.PAINT),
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
/** A shark's head looking along +x, its underside on y = 0 behind the mouth, its mouth `open` radians. */
function wholeHead(open) {
  const top = curve([[-0.8, 0.86], [-0.4, 0.95], [0, 0.96], [0.4, 0.88], [0.8, 0.73], [1.1, 0.58], [1.3, 0.46], [1.38, 0.37]]);
  const wide = curve([[-0.8, 0.6], [-0.4, 0.66], [0, 0.68], [0.4, 0.62], [0.8, 0.47], [1.1, 0.3], [1.3, 0.14], [1.38, 0]]);
  const low = (x) => mix(0, 0.33, smooth(0.0, 0.34, x));
  const ROWS = 28; const COLS = 32;
  const X = (r) => { const t = r / ROWS; return -0.8 + 2.18 * (1 - (1 - t) ** 1.35); };
  const ring = (x, k) => {
    const a = (k / COLS) * Math.PI * 2;
    const mouth = smooth(0, 0.34, x);
    const [t, l, w] = [top(x), low(x), wide(x)];
    const mid = mix((t + l) / 2 - 0.05, l + 0.06, mouth);
    const c = Math.cos(a);
    return V(x, c > 0 ? mid + (t - mid) * c : mid + (mid - l) * c, Math.sin(a) * w);
  };
  const at = (r, k) => ring(X(r), k % COLS);
  const ang = (k) => Math.abs((((k + 0.5) / COLS) * 360 + 180) % 360 - 180);
  const tilt = (g, a) => g.translate(-HINGE.x, -HINGE.y, 0).rotateZ(a).translate(HINGE.x, HINGE.y, 0);
  const upper = [
    sheet(ROWS, COLS, at, (r, k) => {
      const a = ang(k); const x = X(r + 0.5);
      // The back of the throat, behind the lower jaw.
      if (x > 0.14 && x < 0.4 && a > 118 && Math.abs(at(r, k).z) < wide(x) * 0.8) return 'sharkMouth';
      return a > 96 ? 'sharkBelly' : 'sharkSkin';
    }),
    // The back is shut.
    sheet(1, COLS, (r, k) => (r ? at(0, k) : V(-0.8, 0.45, 0)), () => 'sharkSkin'),
  ];
  for (const s of [-1, 1]) {
    upper.push(...eye(0.62, 0.62, 0.45, s, 0.13));
    for (let i = 0; i < 3; i++) {
      const x = -0.18 - i * 0.17;
      const mid = (top(x) + low(x)) / 2 - 0.05;
      const pts = Array.from({ length: 6 }, (_, j) => {
        const c = Math.cos(0.95 + j * 0.2);
        return V(x - 0.05 * Math.sin((j / 5) * Math.PI), mid + (c > 0 ? top(x) - mid : mid - low(x)) * c, s * Math.sin(0.95 + j * 0.2) * (wide(x) + 0.004));
      });
      upper.push(paint(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 8, 0.022, 5), 'sharkGill'));
    }
  }
  // A jaw's edge, from one corner of the mouth round to the other: a gum fat enough to bury the roots of the teeth, and a
  // few big ones. There were fifteen and thirteen of them, and at play zoom, where one was a pixel wide, they ran together
  // (Tyler, 2026-12-28: "the teeth are too detailed at this screen res").
  const row = (n, from, to, half, y, dir, size) => {
    const pts = [];
    for (let i = 0; i <= 10; i++) { const x = mix(from, to, (i / 10) ** 0.7); pts.push(V(x, y, half(x))); }
    const line = new THREE.CatmullRomCurve3([...pts, ...pts.slice(0, -1).reverse().map((p) => V(p.x, p.y, -p.z))]);
    const gum = paint(new THREE.TubeGeometry(line, 48, 0.09, 14), 'sharkGum');
    return [gum, ...Array.from({ length: n }, (_, i) => {
      const u = 0.11 + (0.78 * (i + 0.5)) / n;
      const k = 0.8 + 0.2 * Math.sin(u * Math.PI);
      return tooth(line.getPointAt(u), V(0.08, dir, 0), line.getTangentAt(u), size * k, size * 0.33 * k);
    })];
  };
  const U = (x) => wide(Math.min(x, 0.7)) * 0.93 * Math.sqrt(Math.max(0, 1 - smooth(0.45, 1.03, x) ** 2));
  upper.push(...row(7, 0.16, 1.02, U, 0.33, -1, 0.36));
  // The roof of the mouth, laid inside the gum.
  upper.push(sheet(16, 6, (r, k) => { const x = mix(0.2, 1.03, r / 16); return V(x, 0.322, mix(-1, 1, k / 6) * U(x)); }, () => 'sharkMouth', true));
  // The lower jaw: a scoop in the same U, a little shorter.
  const U2 = (x) => U(Math.min(1.03, x + 0.08)) * 0.94;
  const JR = 16; const JC = 20;
  const jx = (r) => { const t = r / JR; return -0.2 + 1.15 * (1 - (1 - t) ** 1.7); };
  const jawAng = (k) => Math.abs((((k + 0.5) / JC) * 360 + 180) % 360 - 180);
  const jaw = [sheet(JR, JC, (r, k) => {
    const x = jx(r); const a = ((k % JC) / JC) * Math.PI * 2; const c = Math.cos(a);
    const w = Math.max(0, U2(x));
    const deep = 0.27 * Math.sqrt(Math.max(0, 1 - clamp((x - 0.2) / 0.75) ** 2.4));
    return V(x, 0.29 + (c > 0 ? 0.015 : deep) * c, Math.sin(a) * w);
  }, (r, k) => (jawAng(k) < 80 ? 'sharkMouth' : 'sharkBelly'))];
  jaw.push(paint(new THREE.SphereGeometry(0.24, 14, 9).scale(1.6, 0.22, 0.85).translate(0.45, 0.31, 0), 'sharkGum'));
  jaw.push(...row(6, 0.16, 0.94, U2, 0.28, 1, 0.3));
  return join([...upper.map((g) => tilt(g, open * 0.45)), ...jaw.map((g) => tilt(g, -open * 0.55))]);
}


/**
 * Coming up through the roof, mouth open to the sky. About the middle of the roof, like every hat (`HATS`,
 * geometry/rooftoys.js); the neck runs on down below it, so there is no edge to see where it comes through.
 */
export function sharkHeadGeometry() {
  // Turned about the middle of the neck, then stood in the middle of the cab.
  return wholeHead(0.95).translate(0.8, -0.48, 0).rotateZ(1.12).translate(-0.4, -0.06, 0);
}

/** The fin on its own, on the back of the roof. It is no crown, so the taxi sign has to stand ahead of it (`dressRoof`, geometry/taxi.js). */
export function sharkFinGeometry() {
  return fin(0.12, -0.05, 1.3, 1.02, 0.16);
}
