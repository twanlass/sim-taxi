import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bakeColor, hash01, propMaterial, stampEntry, unlitMaterial } from '../../util/geo.js';
import { fillMat, patchProc } from '../procmat.js';
import { COLORS } from './campus.colors.js';

// What the Midtown kit (campus.js, campus-marks.js) is built out of: the colour lookup, a handful
// of oriented primitives, a pixel font, and the assembly that turns a list of parts into the one
// solid mesh and one glow mesh a piece hands back.
//
// Two rules run through all of it. A hand-written triangle is never trusted to be wound the right
// way (CLAUDE.md: the roadworks ramp, the bridge deck): every quad here is given the direction it
// should face and is wound to match, and a convex solid is wound away from its own centre. And a
// round surface keeps the normals three gave it (`round`), because the shell is drawn smooth
// (`propMaterial({ smooth: true })`, as every mesh with a tree in it must be): a box still lights
// off its faces, since `bakeColor` gives every face its own normal.

/** A kit colour as its hex string. Throws on a name the colours file does not have. */
export const c = (name) => {
  if (!COLORS[name]) throw new Error(`campus colour: ${name}`);
  return COLORS[name];
};
/** The same as a THREE.Color, jittered a little if an rng is given. */
export function tint(name, rng = null, { h = 0.008, s = 0.04, l = 0.035 } = {}) {
  const col = new THREE.Color(c(name));
  if (!rng) return col;
  const hsl = { h: 0, s: 0, l: 0 };
  col.getHSL(hsl);
  return col.setHSL((hsl.h + rng.jitter(h) + 1) % 1,
    THREE.MathUtils.clamp(hsl.s + rng.jitter(s), 0, 1), THREE.MathUtils.clamp(hsl.l + rng.jitter(l), 0.05, 0.95));
}
const asColor = (col) => (col instanceof THREE.Color ? col : new THREE.Color(col));

/** Colour a geometry and keep the normals it came with: for round things under the smooth shell. */
export function round(geometry, col) {
  const geo = geometry.index ? geometry.toNonIndexed() : geometry;
  for (const name of Object.keys(geo.attributes)) {
    if (name !== 'position' && name !== 'normal') geo.deleteAttribute(name);
  }
  const k = asColor(col);
  const n = geo.attributes.position.count;
  const data = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { data[i * 3] = k.r; data[i * 3 + 1] = k.g; data[i * 3 + 2] = k.b; }
  geo.setAttribute('color', new THREE.BufferAttribute(data, 3));
  return geo;
}

/** A cylinder (or cone, or frustum) standing on `y`: `rTop`, `rBot`, height. */
export function cyl(rTop, rBot, h, x, y, z, col, seg = 12, open = false) {
  const geo = new THREE.CylinderGeometry(rTop, rBot, h, seg, 1, open);
  geo.translate(x, y + h / 2, z);
  return round(geo, col);
}

/** A dome: the top `frac` of a sphere of radius r, its flat side on `y`. */
export function dome(r, x, y, z, col, { seg = 16, rows = 6, squash = 1, phi0 = 0, phiLen = Math.PI * 2 } = {}) {
  const geo = new THREE.SphereGeometry(r, seg, rows, phi0, phiLen, 0, Math.PI / 2);
  geo.scale(1, squash, 1);
  geo.computeVertexNormals();
  geo.translate(x, y, z);
  return round(geo, col);
}

export function ball(r, x, y, z, col, seg = 10) {
  const geo = new THREE.SphereGeometry(r, seg, Math.max(4, seg - 4));
  geo.translate(x, y, z);
  return round(geo, col);
}

/** A bar from point a to point b ([x, y, z] each), `r` thick, square by default. */
export function strut(a, b, r, col, seg = 4) {
  const va = new THREE.Vector3(...a);
  const vb = new THREE.Vector3(...b);
  const len = va.distanceTo(vb);
  const geo = new THREE.CylinderGeometry(r, r, len, seg, 1, seg > 4);
  geo.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), vb.clone().sub(va).normalize()));
  geo.translate((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
  return seg > 4 ? round(geo, col) : bakeColor(geo, col);
}

/** Triangles from a flat list of corner triples, coloured. Normals from the winding. */
export function soup(positions, col) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(positions), 3));
  return bakeColor(geo, col);
}

/**
 * One quad a-b-c-d (corners in order round it), wound so it faces along `hint`. The hint is what
 * makes it safe to write: nobody has to work out which way round four corners go.
 */
export function quadPositions(out, a, b, c2, d, hint) {
  const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const e2 = [c2[0] - a[0], c2[1] - a[1], c2[2] - a[2]];
  const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
  const facing = n[0] * hint[0] + n[1] * hint[1] + n[2] * hint[2];
  if (facing >= 0) out.push(...a, ...b, ...c2, ...a, ...c2, ...d);
  else out.push(...a, ...c2, ...b, ...a, ...d, ...c2);
  return out;
}
export const quad = (a, b, c2, d, hint, col) => soup(quadPositions([], a, b, c2, d, hint), col);

/** A flat pane on a +Z face. */
export const quadZ = (x0, x1, y0, y1, z, col) => quad([x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z], [0, 0, 1], col);
/** A flat pane on a +X face. */
export const quadX = (z0, z1, y0, y1, x, col) => quad([x, y0, z0], [x, y0, z1], [x, y1, z1], [x, y1, z0], [1, 0, 0], col);
/** A flat patch facing up. */
export const quadY = (x0, x1, z0, z1, y, col) => quad([x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1], [0, 1, 0], col);

/** A convex solid from its corners and faces (index triples): every face is wound away from the centre. */
export function convex(verts, tris, col) {
  const centre = [0, 0, 0];
  for (const v of verts) { centre[0] += v[0] / verts.length; centre[1] += v[1] / verts.length; centre[2] += v[2] / verts.length; }
  const out = [];
  for (const [i, j, k] of tris) {
    const a = verts[i]; const b = verts[j]; const d = verts[k];
    const mid = [(a[0] + b[0] + d[0]) / 3 - centre[0], (a[1] + b[1] + d[1]) / 3 - centre[1], (a[2] + b[2] + d[2]) / 3 - centre[2]];
    const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const e2 = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
    const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    if (n[0] * mid[0] + n[1] * mid[1] + n[2] * mid[2] >= 0) out.push(...a, ...b, ...d);
    else out.push(...a, ...d, ...b);
  }
  return soup(out, col);
}

/**
 * A gable roof over a rectangle: eaves at `y`, ridge `h` above, running along `axis`. Returns the
 * two slopes (roof colour) and the two gable ends (wall colour) as separate parts. `lean` in 0..1
 * moves the ridge off centre (0.5 is a plain gable, 1 a monopitch falling to the low side).
 */
export function gable(x0, x1, z0, z1, y, h, axis, roofCol, endCol, lean = 0.5) {
  const along = axis === 'x';
  const v = along
    ? [[x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1], [x0, y + h, z0 + (z1 - z0) * lean], [x1, y + h, z0 + (z1 - z0) * lean]]
    : [[x0, y, z0], [x0, y, z1], [x1, y, z1], [x1, y, z0], [x0 + (x1 - x0) * lean, y + h, z0], [x0 + (x1 - x0) * lean, y + h, z1]];
  // 0-1 and 3-2 are the eaves, 4-5 the ridge; 0,3,4 and 1,2,5 the ends.
  return [
    convex(v, [[0, 1, 5], [0, 5, 4], [3, 2, 5], [3, 5, 4]], roofCol),
    convex(v, [[0, 3, 4], [1, 2, 5]], endCol),
  ];
}

/** A pyramid (or a hip, with `top` > 0) on a rectangle. */
export function pyramid(x0, x1, z0, z1, y, h, col, top = 0) {
  const cx = (x0 + x1) / 2; const cz = (z0 + z1) / 2;
  const tx = ((x1 - x0) / 2) * top; const tz = ((z1 - z0) / 2) * top;
  const v = [[x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1],
    [cx - tx, y + h, cz - tz], [cx + tx, y + h, cz - tz], [cx + tx, y + h, cz + tz], [cx - tx, y + h, cz + tz]];
  return convex(v, [[0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7], [4, 5, 6], [4, 6, 7]], col);
}

/** A box turned by `yaw` about its own centre, standing on `base`. */
export function tbox(dx, dy, dz, x, base, z, yaw, col) {
  const geo = new THREE.BoxGeometry(dx, dy, dz);
  geo.rotateY(yaw);
  geo.translate(x, base + dy / 2, z);
  return bakeColor(geo, col);
}

/** A flat ellipse facing up (a ring if `inner` > 0, as a fraction of the radius). */
export function flat(rx, rz, x, y, z, col, seg = 24, inner = 0) {
  const geo = inner > 0 ? new THREE.RingGeometry(inner, 1, seg) : new THREE.CircleGeometry(1, seg);
  geo.rotateX(-Math.PI / 2);
  geo.scale(rx, 1, rz);
  geo.translate(x, y, z);
  return bakeColor(geo, col);
}

/**
 * An arched opening on a wall: a frame, and a darker pane inside it, each with a half-round head.
 * `face` 'z' or 'x', the wall at `at`, centred on `u`, sill at `y0`, `w` wide and `h` to the spring.
 */
export function arch(parts, face, at, u, y0, w, h, col, frameCol, out = 0.02) {
  const one = (ww, hh, y, k, depth) => {
    const pane = quadZ(-ww / 2, ww / 2, y, y + hh, depth, k);
    const head = new THREE.CircleGeometry(ww / 2, 8, 0, Math.PI);
    head.translate(0, y + hh, depth);
    return [pane, bakeColor(head, k)];
  };
  const made = [...(frameCol ? one(w + 0.3, h + 0.02, y0, frameCol, out) : []), ...one(w, h, y0, col, out + 0.015)];
  for (const g of made) {
    if (face === 'x') { g.rotateY(Math.PI / 2); g.translate(at, 0, u); } else g.translate(u, 0, at);
    parts.push(g);
  }
}

/** A clock face on a wall: a dark rim (into `parts`), a lit dial and four ticks (into `glow`). */
export function clockFace(parts, glow, face, at, u, y, r) {
  const disc = (rad, depth, k) => {
    const g = new THREE.CircleGeometry(rad, 20);
    g.translate(0, y, depth);
    return bakeColor(g, k);
  };
  const made = [[parts, disc(r * 1.14, 0.03, c('steelDark'))], [glow, disc(r, 0.05, c('clock'))]];
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const s = i % 3 ? 0.05 : 0.09;
    const g = quadZ(-s * r, s * r, y + r * 0.74, y + r * 0.92, 0.07, c('steelDark'));
    g.translate(0, -y, 0); g.rotateZ(a); g.translate(0, y, 0);
    made.push([parts, g]);
  }
  for (const [list, g] of made) {
    if (face === 'x') { g.rotateY(Math.PI / 2); g.translate(at, 0, u); } else g.translate(u, 0, at);
    list.push(g);
  }
}

/**
 * A barrel vault: half an ellipse in section, its axis along x from x0 to x1, centred on `zc`,
 * `half` wide each way, springing at `y` and rising `rise`. Smooth normals. `inside` builds the
 * soffit instead (facing down and in), for a roof the camera can see under.
 */
export function vault(x0, x1, zc, half, y, rise, col, { seg = 10, inside = false, from = 0, to = 1 } = {}) {
  const pos = [];
  const nor = [];
  const at = (j) => {
    const phi = Math.PI * (from + (to - from) * (j / seg));
    const n = new THREE.Vector3(0, Math.sin(phi) / rise, -Math.cos(phi) / half).normalize().multiplyScalar(inside ? -1 : 1);
    return { z: zc - half * Math.cos(phi), y: y + rise * Math.sin(phi), n };
  };
  for (let j = 0; j < seg; j++) {
    const a = at(j); const b = at(j + 1);
    const corners = inside
      ? [[x0, a], [x1, a], [x1, b], [x0, a], [x1, b], [x0, b]]
      : [[x0, a], [x1, b], [x1, a], [x0, a], [x0, b], [x1, b]];
    for (const [x, p] of corners) { pos.push(x, p.y, p.z); nor.push(p.n.x, p.n.y, p.n.z); }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(nor), 3));
  return round(geo, col);
}

/** Turn a geometry about the vertical through (px, pz). */
export function turn(geo, yaw, px = 0, pz = 0) {
  geo.translate(-px, 0, -pz);
  geo.rotateY(yaw);
  geo.translate(px, 0, pz);
  return geo;
}

// --- The font -----------------------------------------------------------------------------------
// Five rows, top to bottom. A whole alphabet and the digits, so a sign can say what it needs to
// (city/roadside.js has sixteen letters). Drawn as flat panes, a run of pixels to a pane.
const FONT = {
  A: ['.XX.', 'X..X', 'XXXX', 'X..X', 'X..X'], B: ['XXX.', 'X..X', 'XXX.', 'X..X', 'XXX.'],
  C: ['.XXX', 'X...', 'X...', 'X...', '.XXX'], D: ['XXX.', 'X..X', 'X..X', 'X..X', 'XXX.'],
  E: ['XXXX', 'X...', 'XXX.', 'X...', 'XXXX'], F: ['XXXX', 'X...', 'XXX.', 'X...', 'X...'],
  G: ['.XXX', 'X...', 'X.XX', 'X..X', '.XXX'], H: ['X..X', 'X..X', 'XXXX', 'X..X', 'X..X'],
  I: ['XXX', '.X.', '.X.', '.X.', 'XXX'], J: ['..XX', '...X', '...X', 'X..X', '.XX.'],
  K: ['X..X', 'X.X.', 'XX..', 'X.X.', 'X..X'], L: ['X...', 'X...', 'X...', 'X...', 'XXXX'],
  M: ['X...X', 'XX.XX', 'X.X.X', 'X...X', 'X...X'], N: ['X..X', 'XX.X', 'X.XX', 'X..X', 'X..X'],
  O: ['.XX.', 'X..X', 'X..X', 'X..X', '.XX.'], P: ['XXX.', 'X..X', 'XXX.', 'X...', 'X...'],
  Q: ['.XX.', 'X..X', 'X..X', 'X.X.', '.X.X'], R: ['XXX.', 'X..X', 'XXX.', 'X.X.', 'X..X'],
  S: ['.XXX', 'X...', '.XX.', '...X', 'XXX.'], T: ['XXX', '.X.', '.X.', '.X.', '.X.'],
  U: ['X..X', 'X..X', 'X..X', 'X..X', '.XX.'], V: ['X...X', 'X...X', '.X.X.', '.X.X.', '..X..'],
  W: ['X...X', 'X...X', 'X.X.X', 'XX.XX', 'X...X'], X: ['X..X', 'X..X', '.XX.', 'X..X', 'X..X'],
  Y: ['X.X', 'X.X', '.X.', '.X.', '.X.'], Z: ['XXXX', '...X', '.XX.', 'X...', 'XXXX'],
  0: ['XXX', 'X.X', 'X.X', 'X.X', 'XXX'], 1: ['.X.', 'XX.', '.X.', '.X.', 'XXX'],
  2: ['XXX', '..X', 'XXX', 'X..', 'XXX'], 3: ['XXX', '..X', 'XXX', '..X', 'XXX'],
  4: ['X.X', 'X.X', 'XXX', '..X', '..X'], 5: ['XXX', 'X..', 'XXX', '..X', 'XXX'],
  6: ['XXX', 'X..', 'XXX', 'X.X', 'XXX'], 7: ['XXX', '..X', '..X', '..X', '..X'],
  8: ['XXX', 'X.X', 'XXX', 'X.X', 'XXX'], 9: ['XXX', 'X.X', 'XXX', '..X', 'XXX'],
  ' ': ['..', '..', '..', '..', '..'], '-': ['...', '...', 'XXX', '...', '...'],
  ':': ['.', 'X', '.', 'X', '.'],
};
export const textWidth = (word, pixel) => ([...word].reduce((n, ch) => n + FONT[ch][0].length + 1, -1)) * pixel;

/**
 * A word as flat panes, centred on (x, y), standing on a face: `face` 'z' is a +Z wall at z = at,
 * 'x' a +X wall at x = at (reading left to right as the camera sees it, which is toward −Z), and a
 * number is a yaw for a board that faces neither.
 */
export function text(word, pixel, col, { x = 0, y = 0, z = 0, face = 'z' } = {}) {
  const parts = [];
  let cur = -textWidth(word, pixel) / 2;
  const yaw = face === 'z' ? 0 : face === 'x' ? Math.PI / 2 : face;
  for (const ch of word) {
    const rows = FONT[ch];
    rows.forEach((row, ry) => {
      let run = -1;
      for (let rx = 0; rx <= row.length; rx++) {
        const on = row[rx] === 'X';
        if (on && run < 0) run = rx;
        if (!on && run >= 0) {
          const g = quadZ(cur + run * pixel, cur + rx * pixel - pixel * 0.08, (1.5 - ry) * pixel + pixel * 0.04,
            (2.5 - ry) * pixel - pixel * 0.04, 0, col);
          if (yaw) g.rotateY(yaw);
          g.translate(x, y, z);
          parts.push(g);
          run = -1;
        }
      }
    });
    cur += (rows[0].length + 1) * pixel;
  }
  return parts;
}

// --- Windows ------------------------------------------------------------------------------------
/**
 * A grid of panes on a wall. `face` 'z': the wall is at z = at and runs u0..u1 in x; 'x': at
 * x = at, running u0..u1 in z. Dark glass goes into `parts`; a share of them are lit and go into
 * `glow` instead (unlit, so they read at night). `gap` is the pier between panes as a fraction.
 */
export function windows(parts, glow, rng, face, at, u0, u1, y0, y1, { cols, rows, gap = 0.35, lit = 0.18, glass = c('glass'), litCol = c('lit'), out = 0.025 } = {}) {
  const du = (u1 - u0) / cols;
  const dy = (y1 - y0) / rows;
  const pane = face === 'z' ? quadZ : quadX;
  for (let i = 0; i < cols; i++) {
    for (let j = 0; j < rows; j++) {
      const a = u0 + du * (i + gap / 2);
      const b = u0 + du * (i + 1 - gap / 2);
      const lo = y0 + dy * (j + 0.14);
      const hi = y0 + dy * (j + 0.86);
      const on = glow && rng.chance(lit);
      (on ? glow : parts).push(pane(a, b, lo, hi, at + out, on ? litCol : glass));
    }
  }
}

/**
 * Ivy up a wall: a ragged patch of leaves climbing from `y0`. Every leaf is a pane at a depth of its
 * own, and `layer` numbers the patches on one wall so that two patches that overlap never share a
 * depth either (two did, on the collegiate hall: tools/zfight.mjs).
 */
export function ivy(parts, rng, face, at, u, y0, { w = 1.6, h = 3, col = null, layer = 0 } = {}) {
  const pane = face === 'z' ? quadZ : quadX;
  const base = col ?? (rng.chance(0.3) ? 'ivyAutumn' : 'ivy');
  const n = Math.min(10, Math.round(5 + w * h * 0.9));
  for (let i = 0; i < n; i++) {
    const t = rng.next();
    const cy = y0 + t * h;
    const spread = w * (1 - t * 0.6) * 0.3;
    const cu = u + rng.range(-spread, spread);
    const s = rng.range(0.32, 0.56);
    // Clipped to the patch's own width, so a creeper on one house never laps onto its neighbour's wall.
    parts.push(pane(Math.max(u - w / 2, cu - s), Math.min(u + w / 2, cu + s), Math.max(y0, cy - s * 0.8), cy + s * 0.8, at + 0.072 + (layer * 10 + i) * 0.004,
      tint(i % 3 ? base : (base === 'ivy' ? 'ivyLight' : base), rng, { l: 0.05 })));
  }
}

/** A bike leaning on its stand: two tyres and a frame, along `yaw`. About 150 triangles. */
export function bike(x, y, z, yaw, col) {
  const parts = [];
  for (const s of [-1, 1]) {
    const tyre = new THREE.TorusGeometry(0.27, 0.035, 4, 9);
    tyre.translate(s * 0.42, 0.3, 0);
    parts.push(round(tyre, c('bikeTyre')));
  }
  parts.push(
    strut([-0.42, 0.3, 0], [-0.1, 0.62, 0], 0.03, col), strut([-0.1, 0.62, 0], [0.3, 0.62, 0], 0.03, col),
    strut([0.3, 0.62, 0], [0.42, 0.3, 0], 0.03, col), strut([-0.1, 0.62, 0], [0.05, 0.3, 0], 0.03, col),
    strut([0.3, 0.62, 0], [0.3, 0.82, 0], 0.025, c('steelDark')), strut([-0.1, 0.62, 0], [-0.12, 0.76, 0], 0.025, c('steelDark')),
  );
  for (const g of parts) { g.rotateZ(0.12); g.rotateY(yaw); g.translate(x, y, z); }
  return parts;
}

// --- Flags --------------------------------------------------------------------------------------
/**
 * A set of pennants or banners that wave: one `InstancedMesh`, each instance hinged on its pole.
 * `flags` are `{ x, y, z, yaw, col, w?, h? }` in world space; the mesh sits at `origin` (so it has
 * a transform of its own and the city treats it as a mover, hoods/README.md) and never culls.
 * `shape` 'pennant' is a triangle flying from its hoist; 'banner' a rectangle hung from its top.
 */
export function flagSet(flags, origin, { shape = 'pennant', name = 'campus-flags', unlit = false } = {}) {
  // Two-sided by geometry: a pane each way, so the material stays FrontSide like every other.
  const pos = shape === 'pennant'
    ? [0, 0.5, 0, 0, -0.5, 0, 1, 0, 0, 0, 0.5, 0, 1, 0, 0, 0, -0.5, 0]
    : [0, 0, 0, 0, -1, 0, 1, -1, 0, 0, 0, 0, 1, -1, 0, 1, 0, 0, 0, 0, 0, 1, -1, 0, 0, -1, 0, 0, 0, 0, 1, 0, 0, 1, -1, 0];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  const white = new Float32Array((pos.length / 3) * 3).fill(1);
  geo.setAttribute('color', new THREE.BufferAttribute(white, 3));
  geo.computeVertexNormals();
  // `unlit`: tissue paper with the light behind it. A lit pane seen from its shaded side goes to
  // the ambient colour, and a string of cut paper is seen from both sides all day (mission.js).
  const mesh = new THREE.InstancedMesh(geo, unlit ? unlitMaterial({ vertexColors: true }) : propMaterial(), flags.length);
  mesh.name = name;
  mesh.frustumCulled = false;
  mesh.position.set(origin.x, 0, origin.z);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const p = new THREE.Vector3();
  const s = new THREE.Vector3();
  flags.forEach((f, i) => mesh.setColorAt(i, asColor(f.col)));
  let clock = 0;
  const update = (dt) => {
    clock += dt;
    flags.forEach((f, i) => {
      const ph = hash01(f.x, f.z) * 6.283;
      const wave = Math.sin(clock * 3.1 + ph) * 0.32 + Math.sin(clock * 7.3 + ph * 2.1) * 0.12;
      q.setFromAxisAngle(up, f.yaw + wave * (shape === 'pennant' ? 1 : 0.45));
      p.set(f.x - origin.x, f.y, f.z - origin.z);
      s.set(f.w ?? 1, f.h ?? 0.6, 1);
      mesh.setMatrixAt(i, m.compose(p, q, s));
    });
    mesh.instanceMatrix.needsUpdate = true;
  };
  update(0);
  return { mesh, update };
}

// --- Assembly -----------------------------------------------------------------------------------
/**
 * Turn a piece's parts into what `create` returns: one solid mesh (smooth, for its trees and round
 * things), one unlit glow mesh if anything is lit, both stamped for the city's entrance wave.
 * Movers are added afterwards with `addMover`.
 */
export function assemble(name, block, parts, glowParts = []) {
  const { cx, cz, x0, x1, z0, z1 } = block.bounds;
  const rand = hash01(cx, cz);
  const stamp = (g) => stampEntry(g, cx, cz, rand);
  parts.forEach(stamp);
  const shell = new THREE.Mesh(mergeGeometries(fillMat(parts), false), patchProc(propMaterial({ smooth: true })));
  parts.forEach((p) => p.dispose());
  shell.name = name;
  shell.castShadow = true;
  shell.receiveShadow = true;
  const group = new THREE.Group();
  group.name = `${name}-root`;
  group.add(shell);
  const built = {
    group, shell, glow: null, glows: [], meshes: [shell], entryObjects: [], updaters: [],
    entry: { x: cx, z: cz, rand },
    entrySite: { x: cx, z: cz, r: Math.max(x1 - x0, z1 - z0) / 2, rand },
  };
  if (glowParts.length) {
    glowParts.forEach(stamp);
    const glow = new THREE.Mesh(mergeGeometries(glowParts, false), unlitMaterial({ vertexColors: true }));
    // Lit panes lie on the wall they light: a declared decal, so a pane that lands flush cannot fight.
    Object.assign(glow.material, { polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
    glowParts.forEach((p) => p.dispose());
    glow.name = `${name}-glow`;
    group.add(glow);
    built.glow = glow;
    built.glows.push(glow);
    built.meshes.push(glow);
  }
  built.update = (dt) => { for (const fn of built.updaters) fn(dt); };
  return built;
}

/** Add something that moves: it grows with the entrance wave on the CPU, and `lit` puts it in the glow list. */
export function addMover(built, object, update = null, { lit = false } = {}) {
  built.group.add(object);
  built.entryObjects.push({ object, x: built.entry.x, z: built.entry.z, rand: built.entry.rand });
  if (update) built.updaters.push(update);
  if (lit) object.traverse((o) => { if (o.isMesh) built.glows.push(o); });
  return object;
}

/** A mesh of parts round its own pivot: the parts are built in world space and re-centred on it. */
export function pivotMesh(parts, pivot, { lit = false, name = 'campus-mover' } = {}) {
  const geo = mergeGeometries(parts.map((p) => {
    if (p.attributes.aMat) p.deleteAttribute('aMat');
    return p;
  }), false);
  parts.forEach((p) => p.dispose());
  geo.translate(-pivot.x, -pivot.y, -pivot.z);
  const mesh = new THREE.Mesh(geo, lit ? unlitMaterial({ vertexColors: true }) : propMaterial({ smooth: true }));
  mesh.position.set(pivot.x, pivot.y, pivot.z);
  mesh.name = name;
  if (!lit) { mesh.castShadow = true; mesh.receiveShadow = true; }
  return mesh;
}

/** Every lit mesh of a built piece, as the bloom wants them. */
export const glowOf = (built) => built.glows.map((mesh) => [mesh, 'window']);
