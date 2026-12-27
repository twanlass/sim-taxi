import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { hash01, propMaterial, stampEntry, unlitMaterial } from '../../util/geo.js';
import { fillMat, patchProc } from '../procmat.js';
import { LOT_Y, box, span } from '../roadside.js';
import { COLORS } from './chinatown.colors.js';

// The Chinatown kit's geometry helpers (city/hoods/chinatown.js is the kit). Everything a piece
// builds is in **block-local** coordinates: x and z run 0..W and 0..D from the block's (x0, z0)
// corner, y is absolute. `kit.finish()` moves the lot into the world, so a piece reads as a plan
// drawing and nothing in it mentions the block's position. The exceptions say so: trees
// (`treeParts` records its crowns in the world as it is called), water uniforms and movers' pivots.

/** A colour of this hood by name (chinatown.colors.js). Throws on a name that is not there. */
export const c = (name) => { if (!COLORS[name]) throw new Error(name); return COLORS[name]; };
export const col = (name) => new THREE.Color(c(name));

/** Building base: bodies start a hair into the pavement so no bottom edge shows. */
export const B = LOT_Y;

/**
 * Colour a geometry and KEEP its normals: `bakeColor` recomputes them per face, which is right for
 * a box and wrong for a column, a lantern or a lathe (README: smooth, not faceted).
 */
export function tint(geometry, colour) {
  const geo = geometry.index ? geometry.toNonIndexed() : geometry;
  for (const name of Object.keys(geo.attributes)) {
    if (name !== 'position' && name !== 'normal') geo.deleteAttribute(name);
  }
  const k = colour instanceof THREE.Color ? colour : new THREE.Color(colour);
  const n = geo.attributes.position.count;
  const data = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) data.set([k.r, k.g, k.b], i * 3);
  geo.setAttribute('color', new THREE.BufferAttribute(data, 3));
  return geo;
}

/** A round column or post standing at (x, z) from `y0`, smooth. */
export function post(x, z, y0, h, r, colour, sides = 8, rTop = r) {
  const geo = new THREE.CylinderGeometry(rTop, r, h, sides);
  geo.translate(x, y0 + h / 2, z);
  return tint(geo, colour);
}

/** A ball (a lantern, a finial), optionally squashed. */
export function ball(x, y, z, r, colour, sy = 1, w = 7, h = 5) {
  const geo = new THREE.SphereGeometry(r, w, h);
  geo.scale(1, sy, 1);
  geo.translate(x, y, z);
  return tint(geo, colour);
}

const UP = new THREE.Vector3(0, 1, 0);

/**
 * A lofted surface: `fn(s, t, out)` over the unit square, N × M quads, one colour a quad from
 * `colFn(s, t)`. Every triangle's winding is **checked against `ref`** (the way the surface must
 * face) and flipped if it disagrees, and the vertex normals are the surface's own, turned the same
 * way: CLAUDE.md's winding traps are all hand-wound strips that faced down.
 */
export function loft(fn, N, M, colFn, ref = UP) {
  const P = (s, t) => fn(s, t, new THREE.Vector3());
  const e = 1e-3;
  const normal = (s, t) => {
    const a = P(Math.min(s + e, 1), t).sub(P(Math.max(s - e, 0), t));
    const b = P(s, Math.min(t + e, 1)).sub(P(s, Math.max(t - e, 0)));
    const n = a.cross(b);
    if (n.lengthSq() < 1e-12) return ref.clone();
    n.normalize();
    return n.dot(ref) < 0 ? n.negate() : n;
  };
  const pos = [];
  const nrm = [];
  const colr = [];
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const k = new THREE.Color();
  for (let i = 0; i < N; i++) {
    for (let j = 0; j < M; j++) {
      const s0 = i / N; const s1 = (i + 1) / N; const t0 = j / M; const t1 = (j + 1) / M;
      const q = [[s0, t0], [s1, t0], [s1, t1], [s0, t1]].map(([s, t]) => ({ p: P(s, t), n: normal(s, t) }));
      k.set(colFn((s0 + s1) / 2, (t0 + t1) / 2));
      for (const tri of [[0, 1, 2], [0, 2, 3]]) {
        const [a, b, cc] = tri.map((v) => q[v]);
        ab.subVectors(b.p, a.p);
        ac.subVectors(cc.p, a.p);
        const order = ab.cross(ac).dot(ref) < 0 ? [a, cc, b] : [a, b, cc];
        for (const v of order) {
          pos.push(v.p.x, v.p.y, v.p.z);
          nrm.push(v.n.x, v.n.y, v.n.z);
          colr.push(k.r, k.g, k.b);
        }
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(nrm), 3));
  geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(colr), 3));
  return geo;
}

const OUT = [new THREE.Vector3(0, 0, -1), new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(-1, 0, 0)];

/**
 * The upturned tile roof: a hipped skirt from the eave rectangle up and in by `run` to `y + rise`,
 * concave (shallow at the eave, steep at the top) with the four corners flicked up by `flick`.
 * `run` short of half the width leaves the top open for the storey above (a pagoda tier);
 * `ridge: true` closes a full roof with a ridge beam and gold ends. The +X and +Z eaves get a
 * fascia `lip` deep, so the roof has an edge from the camera's side; the other two never show.
 */
export function tileRoof(x0, x1, z0, z1, y, {
  run = Math.min(x1 - x0, z1 - z0) / 2 - 0.25, rise = 1.2, flick = 0.5, lip = 0.16,
  tile = 'tileGreen', ridge = true, N = 6, M = 3,
} = {}) {
  const a = col(tile);
  const b = col(`${tile}Dark`);
  const trim = col('gold');
  const eave = [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];
  const top = [[x0 + run, z0 + run], [x1 - run, z0 + run], [x1 - run, z1 - run], [x0 + run, z1 - run]];
  const eaveY = (s) => y + flick * Math.abs(2 * s - 1) ** 2.2;
  const parts = [];
  for (let k = 0; k < 4; k++) {
    const [e0, e1, t0, t1] = [eave[k], eave[(k + 1) % 4], top[k], top[(k + 1) % 4]];
    parts.push(loft((s, t, o) => {
      const ex = e0[0] + (e1[0] - e0[0]) * s; const ez = e0[1] + (e1[1] - e0[1]) * s;
      const tx = t0[0] + (t1[0] - t0[0]) * s; const tz = t0[1] + (t1[1] - t0[1]) * s;
      const lift = (eaveY(s) - y) * (1 - t) ** 2;
      return o.set(ex + (tx - ex) * t, y + rise * t ** 1.7 + lift, ez + (tz - ez) * t);
    }, N, M, (s, t) => (Math.floor(t * M) % 2 ? b : a)));
    if (k === 1 || k === 2) {
      parts.push(loft((s, t, o) => o.set(e0[0] + (e1[0] - e0[0]) * s, eaveY(s) - lip * t, e0[1] + (e1[1] - e0[1]) * s),
        N, 1, () => trim, OUT[k]));
    }
  }
  if (ridge) {
    const [rx0, rx1, rz0, rz1] = [x0 + run, x1 - run, z0 + run, z1 - run];
    parts.push(span(rx0 - 0.12, rx1 + 0.12, y + rise - 0.1, y + rise + 0.22, rz0 - 0.12, rz1 + 0.12, b));
    const alongX = rx1 - rx0 >= rz1 - rz0;
    for (const s of [0, 1]) {
      const fx = alongX ? (s ? rx1 : rx0) : (rx0 + rx1) / 2;
      const fz = alongX ? (rz0 + rz1) / 2 : (s ? rz1 : rz0);
      parts.push(box(0.3, 0.42, 0.3, fx, y + rise + 0.05, fz, trim));
    }
  }
  return parts;
}

/**
 * A façade's frame. Only +Z and +X faces are ever seen, so a face is `axis` 'z' (the plane z = F,
 * `u` runs along x) or 'x' (the plane x = F, `u` runs along z), and everything put on it is written
 * once in (u, y, depth-out-of-the-wall).
 */
export function facade(axis, F) {
  const z = axis === 'z';
  const at = (u, y, d = 0) => (z ? [u, y, F + d] : [F + d, y, u]);
  return {
    axis, F, at,
    out: z ? OUT[2] : OUT[1],
    // Sorted: a box handed its corners backwards is built inside out (a negative width), and its
    // back face then draws on the wall's own plane. The shutters on the low side of a window did.
    slab: (ua, ub, y0, y1, d0, d1, colour) => {
      const u0 = Math.min(ua, ub); const u1 = Math.max(ua, ub);
      return z ? span(u0, u1, y0, y1, F + d0, F + d1, colour) : span(F + d0, F + d1, y0, y1, u0, u1, colour);
    },
    /** Move parts built facing +Z about the origin (a word, a glyph) onto the face. */
    put: (geos, u, y, d = 0) => geos.map((g) => {
      if (!z) g.rotateY(Math.PI / 2);
      return g.translate(...at(u, y, d));
    }),
    /** The other visible axis: what a blade sign standing off this face shows its board to. */
    other: () => (z ? 'x' : 'z'),
  };
}

/** A sloped eave or awning off a face: from the wall at `y` out by `out`, dropping `drop`. */
export function pent(fc, u0, u1, y, out, drop, colFn, trim, N = 1) {
  return [
    loft((s, t, o) => o.set(...fc.at(u0 + (u1 - u0) * s, y - drop * t, out * t)), N, 2, colFn),
    loft((s, t, o) => o.set(...fc.at(u0 + (u1 - u0) * s, y - drop - 0.14 * t, out)), N, 1, () => trim, fc.out),
  ];
}

// Sign characters, as 5 × 5 pixels. Real, simple ones (middle, king, mountain, field, mouth, ten,
// big, up, work, heaven, earth, small), because at 7.7 px a unit a made-up squiggle and a real
// character are the same blob and the real one is not noise to anyone who can read it.
const HANZI = [
  ['..X..', 'XXXXX', 'X.X.X', 'XXXXX', '..X..'],
  ['XXXXX', '..X..', 'XXXXX', '..X..', 'XXXXX'],
  ['..X..', '..X..', 'X.X.X', 'X.X.X', 'XXXXX'],
  ['XXXXX', 'X.X.X', 'XXXXX', 'X.X.X', 'XXXXX'],
  ['XXXXX', 'X...X', 'X...X', 'X...X', 'XXXXX'],
  ['..X..', '..X..', 'XXXXX', '..X..', '..X..'],
  ['..X..', 'XXXXX', '..X..', '.X.X.', 'X...X'],
  ['..X..', '..XXX', '..X..', '..X..', 'XXXXX'],
  ['XXXXX', '..X..', '..X..', '..X..', 'XXXXX'],
  ['XXXXX', '..X..', 'XXXXX', '.X.X.', 'X...X'],
  ['..X..', '.XXX.', '..X..', '..X..', 'XXXXX'],
  ['..X..', '..X..', '.XXX.', 'X.X.X', '..X..'],
];
export const HANZI_COUNT = HANZI.length;

/** Pixel rows as boxes in XY about the origin, `depth` proud of z = 0. */
export function pixels(rows, pixel, depth, colour) {
  const w = rows[0].length;
  const h = rows.length;
  const parts = [];
  rows.forEach((row, ry) => {
    // Runs of lit pixels in a row become one box: a third of the triangles for the same picture.
    let rx = 0;
    while (rx < w) {
      if (row[rx] !== 'X') { rx++; continue; }
      let end = rx;
      while (end + 1 < w && row[end + 1] === 'X') end++;
      const geo = new THREE.BoxGeometry((end - rx + 1) * pixel - pixel * 0.1, pixel * 0.9, depth);
      geo.translate(((rx + end + 1) / 2 - w / 2) * pixel, (h / 2 - ry - 0.5) * pixel, depth / 2);
      parts.push(tint(geo, colour));
      rx = end + 1;
    }
  });
  return parts;
}

export const hanzi = (i, pixel, depth, colour) => pixels(HANZI[((i % HANZI.length) + HANZI.length) % HANZI.length], pixel, depth, colour);

/**
 * A vertical sign of `n` stacked characters on a dark board. `fc` is the face its board lies ON
 * (so its characters face out of that face); the board's centre is (u, yMid), `d` proud.
 * Board to `parts`, characters to `glow`. Returns the board's height.
 */
export function stackSign(parts, glow, fc, u, yMid, d, n, rng, { pixel = 0.15, board = 'signBoard', ink = null, t = 0.14 } = {}) {
  const cell = pixel * 6.2;
  const w = pixel * 5 + 0.3;
  const h = n * cell + 0.2;
  parts.push(fc.slab(u - w / 2, u + w / 2, yMid - h / 2, yMid + h / 2, d, d + t, c(board)));
  const colour = ink ?? rng.pick(['neonPink', 'neonYellow', 'neonCyan', 'neonRed', 'neonGreen']);
  const start = rng.int(0, HANZI.length - 1);
  for (let k = 0; k < n; k++) {
    glow.push(...fc.put(hanzi(start + k * 5, pixel, 0.05, c(colour)), u, yMid + h / 2 - 0.1 - (k + 0.5) * cell, d + t));
  }
  return h;
}

/** A row of upper-floor windows on a face: dark panes, some lit, a sill, shutters if asked. */
export function windowRow(parts, glow, fc, u0, u1, y, rng, { n = 2, w = 0.7, h = 1.1, lit = 0.35, shutter = null, sill = 'stone' } = {}) {
  const pitch = (u1 - u0) / n;
  for (let k = 0; k < n; k++) {
    const u = u0 + (k + 0.5) * pitch;
    const on = rng.chance(lit);
    (on ? glow : parts).push(fc.slab(u - w / 2, u + w / 2, y, y + h, 0, 0.04, on ? c('shopGlow') : c('paneDark')));
    if (sill) parts.push(fc.slab(u - w / 2 - 0.08, u + w / 2 + 0.08, y - 0.1, y, 0, 0.12, c(sill)));
    if (shutter) {
      for (const s of [-1, 1]) {
        parts.push(fc.slab(u + s * (w / 2 + 0.02), u + s * (w / 2 + 0.26), y, y + h, 0, 0.07, c(shutter)));
      }
    }
  }
}

/** A lit shopfront across a face at the pavement: dark surround, a lit window, a door. */
export function shopfront(parts, glow, fc, u0, u1, h, rng, { frame = 'timberDark' } = {}) {
  parts.push(fc.slab(u0, u1, B, B + h, 0, 0.05, c(frame)));
  const door = rng.chance(0.5) ? u0 + 0.5 : u1 - 0.5;
  const [a, b] = door < (u0 + u1) / 2 ? [u0 + 0.95, u1 - 0.18] : [u0 + 0.18, u1 - 0.95];
  if (b - a > 0.4) glow.push(fc.slab(a, b, B + 0.55, B + h - 0.3, 0.05, 0.08, c('shopGlow')));
  parts.push(fc.slab(door - 0.3, door + 0.3, B, B + h - 0.35, 0.05, 0.09, c('doorRed')));
}

/** A paper lantern: the lit ball (to `glow`) and gold caps (to `parts`) for the big ones. */
export function lantern(parts, glow, x, y, z, r = 0.24, colour = 'lanternGlow') {
  glow.push(ball(x, y, z, r, c(colour), 0.86));
  if (r >= 0.3) {
    parts.push(post(x, z, y + r * 0.78, r * 0.22, r * 0.45, c('gold'), 6));
    parts.push(post(x, z, y - r * 1.0, r * 0.22, r * 0.45, c('gold'), 6));
  }
}

/**
 * A string of lanterns sagging between two points, with its wire. Wire to `parts`, balls to `glow`.
 * The wire is thin on purpose (0.05 is under half a pixel): it is there to tie the lanterns into a
 * line when the camera is close, not to be seen as a cable.
 */
export function lanternString(parts, glow, a, b, { n = 6, sag = 0.7, r = 0.2, colours = ['lanternGlow'], wire = true } = {}) {
  const at = (t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t - sag * 4 * t * (1 - t), a[2] + (b[2] - a[2]) * t];
  for (let k = 0; k < n; k++) {
    const [x, y, z] = at((k + 0.5) / n);
    glow.push(ball(x, y - r, z, r, c(colours[k % colours.length]), 0.86, 6, 4));
  }
  if (!wire) return;
  const SEG = 4;
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const X = new THREE.Vector3(1, 0, 0);
  for (let k = 0; k < SEG; k++) {
    const p0 = new THREE.Vector3(...at(k / SEG));
    const p1 = new THREE.Vector3(...at((k + 1) / SEG));
    const d = p1.clone().sub(p0);
    const geo = new THREE.BoxGeometry(d.length(), 0.05, 0.05);
    q.setFromUnitVectors(X, d.clone().normalize());
    geo.applyMatrix4(m.compose(p0.add(p1).multiplyScalar(0.5), q, new THREE.Vector3(1, 1, 1)));
    parts.push(tint(geo, c('wire')));
  }
}

/**
 * The builder a piece fills and finishes. `parts` is the lit solid, `glow` the unlit lamps (bloomed
 * as `window`), both block-local; `world` takes parts already in world coordinates (trees).
 * `finish()` answers what the contract wants plus `glows` for the piece's `glow()`.
 */
export function startKit(block, name) {
  const { x0, x1, z0, z1, cx, cz } = block.bounds;
  const k = {
    x0, z0, W: x1 - x0, D: z1 - z0, cx, cz,
    parts: [], glow: [], world: [], extra: [], updates: [], anchors: {},
    /** World position of a block-local point. */
    w: (lx, lz) => [x0 + lx, z0 + lz],
    /** A mover: a mesh or group with a transform of its own, added beside the shell. */
    mover(object) { k.extra.push(object); return object; },
    finish() {
      const rand = hash01(cx, cz);
      const stamp = (geo) => stampEntry(geo, cx, cz, rand);
      const group = new THREE.Group();
      group.name = `${name}-root`;
      const bake = (list, local) => {
        if (local) list.forEach((g) => g.translate(x0, 0, z0));
        return list;
      };
      const solid = [...bake(k.parts, true), ...k.world];
      solid.forEach(stamp);
      const shell = new THREE.Mesh(mergeGeometries(fillMat(solid), false), patchProc(propMaterial({ smooth: true })));
      solid.forEach((p) => p.dispose());
      shell.name = name;
      shell.castShadow = true;
      shell.receiveShadow = true;
      group.add(shell);
      const glows = [];
      if (k.glow.length) {
        bake(k.glow, true).forEach(stamp);
        const lamp = new THREE.Mesh(mergeGeometries(k.glow, false), unlitMaterial({ vertexColors: true }));
        k.glow.forEach((p) => p.dispose());
        lamp.name = `${name}-glow`;
        group.add(lamp);
        glows.push(lamp);
      }
      for (const o of k.extra) group.add(o);
      const update = k.updates.length ? (dt) => { for (const fn of k.updates) fn(dt); } : undefined;
      update?.(0);
      return {
        group, shell, glows, update, anchors: k.anchors,
        entrySite: { x: cx, z: cz, r: Math.max(k.W, k.D) / 2, rand },
      };
    },
  };
  return k;
}

/** What every piece's `glow` hands the bloom: its lamp mesh(es), as lit windows. */
export const glowOf = (built) => built.glows.map((mesh) => [mesh, 'window']);

/**
 * Rising puffs (wok steam, incense): one `InstancedMesh` at its own pivot, so the city treats it as
 * a mover and drives through it. `sources` are block-local [x, y, z].
 */
export function steam(k, sources, { per = 3, life = 2.6, rise = 1.7, size = 0.34, colour = 'steam' } = {}) {
  const geo = tint(new THREE.IcosahedronGeometry(1, 1), c(colour));
  geo.computeVertexNormals();
  const mesh = new THREE.InstancedMesh(geo, propMaterial({ smooth: true }), sources.length * per);
  mesh.name = 'chinatown-steam';
  mesh.frustumCulled = false;
  mesh.position.set(k.cx, 0, k.cz);
  mesh.castShadow = false;
  const m = new THREE.Matrix4();
  const p = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3();
  let clock = 0;
  k.updates.push((dt) => {
    clock += dt;
    sources.forEach(([lx, y, lz], si) => {
      for (let n = 0; n < per; n++) {
        const u = ((clock / life + n / per + hash01(si, n) * 0.6) % 1 + 1) % 1;
        const grow = Math.sin(Math.PI * Math.min(1, u * 1.15)) ** 0.7;
        p.set(lx - k.W / 2 + Math.sin(u * 5 + si) * 0.14, y + u * rise, lz - k.D / 2 + Math.cos(u * 4 + n) * 0.14);
        s.setScalar(Math.max(1e-3, size * (0.45 + 0.75 * u) * grow));
        mesh.setMatrixAt(si * per + n, m.compose(p, q, s));
      }
    });
    mesh.instanceMatrix.needsUpdate = true;
  });
  return k.mover(mesh);
}
