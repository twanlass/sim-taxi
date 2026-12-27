import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ConvexGeometry } from 'three/addons/geometries/ConvexGeometry.js';
import { bakeColor, hash01, propMaterial, stampEntry, unlitMaterial } from '../../util/geo.js';
import { jitterColor } from '../../palette.js';
import { LOT_Y, box, span } from '../roadside.js';
import { COLORS } from './harbor.colors.js';

// The harbor kit's own geometry helpers (city/hoods/harbor.js). Everything a piece is made of comes
// through here, so the kit's rules live in one place:
//
//   - **Pieces are built in block-local coordinates** (origin at the block's centre, y from the
//     road) and `assemble` moves them to the block, stamps them for the entrance wave and merges
//     them into one solid mesh and one glow mesh.
//   - **No hand-wound triangles.** Every solid is a three primitive, an `ExtrudeGeometry` (`prismX`,
//     `prismY`, `prismZ`) or a `ConvexGeometry` (`hull`), all of which wind their own faces
//     (CLAUDE.md: a reversed hand-written triangle lights and reads as z-fighting).
//   - **Round things keep three's own smooth normals** (`cyl`, `tube`, `ball`) and the solid mesh is
//     `propMaterial({ smooth: true })`, so a lighthouse is round rather than a faceted column; boxes
//     come out of `bakeColor` with a normal per face and stay sharp under the same material.

/** A harbor colour by name (harbor.colors.js). Throws on a typo rather than drawing white. */
export const c = (name) => {
  if (!COLORS[name]) throw new Error(`harbor: no colour "${name}"`);
  return COLORS[name];
};
/** The same, nudged per building so a street of them is not one swatch. */
export const tint = (name, rng, l = 0.035) => jitterColor(c(name), rng, { h: 0.008, s: 0.03, l });

export const Y = LOT_Y;
export { box, span };

/** Colour a geometry without touching its normals: for the round primitives. */
export function keep(geometry, col) {
  const geo = geometry.index ? geometry.toNonIndexed() : geometry;
  for (const name of Object.keys(geo.attributes)) {
    if (name !== 'position' && name !== 'normal') geo.deleteAttribute(name);
  }
  const k = new THREE.Color(col);
  const n = geo.attributes.position.count;
  const colors = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { colors[i * 3] = k.r; colors[i * 3 + 1] = k.g; colors[i * 3 + 2] = k.b; }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

/** An upright cylinder or frustum standing on `base`: `rTop`, `rBottom`. */
export function cyl(rTop, rBottom, h, x, base, z, col, seg = 12) {
  const geo = new THREE.CylinderGeometry(rTop, rBottom, h, seg);
  geo.translate(x, base + h / 2, z);
  return keep(geo, col);
}

/** A cylinder lying along `axis` ('x' or 'z'), centred on (x, y, z). */
export function tube(r, len, x, y, z, axis, col, seg = 10) {
  const geo = new THREE.CylinderGeometry(r, r, len, seg);
  if (axis === 'z') geo.rotateX(Math.PI / 2);
  else geo.rotateZ(Math.PI / 2);
  geo.translate(x, y, z);
  return keep(geo, col);
}

/** A ball, optionally squashed: `sx, sy, sz` scale it. */
export function ball(r, x, y, z, col, { sx = 1, sy = 1, sz = 1, detail = 2 } = {}) {
  const geo = new THREE.IcosahedronGeometry(r, detail);
  geo.scale(sx, sy, sz);
  geo.computeVertexNormals();
  // An icosahedron is non-indexed, so its normals are per face; a ball wants them radial.
  const p = geo.attributes.position;
  const nrm = geo.attributes.normal;
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.set(p.getX(i) / (sx * sx), p.getY(i) / (sy * sy), p.getZ(i) / (sz * sz)).normalize();
    nrm.setXYZ(i, v.x, v.y, v.z);
  }
  geo.translate(x, y, z);
  return keep(geo, col);
}

/** A ring: `R` to the middle of the tube, `r` the tube, its axis along 'x', 'y' or 'z'. */
export function torus(R, r, x, y, z, axis, col, seg = 10) {
  const geo = new THREE.TorusGeometry(R, r, 4, seg);
  if (axis === 'y') geo.rotateX(Math.PI / 2);
  else if (axis === 'x') geo.rotateY(Math.PI / 2);
  geo.translate(x, y, z);
  return keep(geo, col);
}

/** A box-section member from point a to point b, `t` thick (or `t` by `t2`). */
export function beam(a, b, t, col, t2 = t) {
  const from = new THREE.Vector3(...a);
  const to = new THREE.Vector3(...b);
  const dir = to.clone().sub(from);
  const len = dir.length();
  const geo = new THREE.BoxGeometry(t, len, t2);
  geo.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize()));
  const mid = from.add(to).multiplyScalar(0.5);
  geo.translate(mid.x, mid.y, mid.z);
  return bakeColor(geo, col);
}

/** A round member from a to b: a pipe, a mast, a stay. */
export function rod(a, b, r, col, seg = 8) {
  const from = new THREE.Vector3(...a);
  const to = new THREE.Vector3(...b);
  const dir = to.clone().sub(from);
  const len = dir.length();
  const geo = new THREE.CylinderGeometry(r, r, len, seg);
  geo.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize()));
  const mid = from.add(to).multiplyScalar(0.5);
  geo.translate(mid.x, mid.y, mid.z);
  return keep(geo, col);
}

function extrude(points, depth) {
  const shape = new THREE.Shape(points.map(([u, v]) => new THREE.Vector2(u, v)));
  return new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 1 });
}

/** A profile drawn in (x, y), run from z0 to z1: a gable seen from the front. */
export function prismZ(profile, z0, z1, col) {
  const geo = extrude(profile, z1 - z0);
  geo.translate(0, 0, z0);
  return bakeColor(geo, col);
}

/** A profile drawn in (z, y), run from x0 to x1: a roof whose ridge runs along x. */
export function prismX(profile, x0, x1, col) {
  // rotateY(90°) sends the shape's u to −z and the extrusion to +x, so u is drawn as −z.
  const geo = extrude(profile.map(([z, y]) => [-z, y]), x1 - x0);
  geo.rotateY(Math.PI / 2);
  geo.translate(x0, 0, 0);
  return bakeColor(geo, col);
}

/** An outline drawn in plan (x, z), raised from y0 to y1. */
export function prismY(outline, y0, y1, col) {
  // rotateX(−90°) sends the shape's v to −z and the extrusion to +y, so v is drawn as −z.
  const geo = extrude(outline.map(([x, z]) => [x, -z]), y1 - y0);
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, y0, 0);
  return bakeColor(geo, col);
}

/** The convex solid round a set of points: a wedge, a hull, a rock. Wound by three. */
export function hull(points, col) {
  const geo = new ConvexGeometry(points.map((p) => new THREE.Vector3(...p)));
  return bakeColor(geo, col);
}

/** A rock: a jittered lump `r` across standing on `base`. */
export function rock(r, x, base, z, rng, col, squash = 0.7) {
  const pts = [];
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2 + rng.range(-0.2, 0.2);
    const ring = i % 3;
    const rr = r * (ring === 0 ? 1 : ring === 1 ? 0.78 : 0.5) * rng.range(0.82, 1.1);
    const y = ring === 0 ? 0 : ring === 1 ? r * squash * 0.6 : r * squash * rng.range(0.9, 1.15);
    pts.push([x + Math.cos(a) * rr, base + y, z + Math.sin(a) * rr]);
  }
  return hull(pts, col);
}

/** Turn a part about the vertical through (x, z). */
export function turned(geo, yaw, x = 0, z = 0) {
  geo.translate(-x, 0, -z);
  geo.rotateY(yaw);
  geo.translate(x, 0, z);
  return geo;
}

// --- Lettering ----------------------------------------------------------------------------------
// The whole alphabet in the same 5-row pixel face as roadside.js `wordParts` (which only carries the
// letters its three signs need). Rows top to bottom. A run of lit pixels in a row is one box, so a
// word costs about half the boxes a box-per-pixel sign does.
const GLYPHS = {
  A: ['.XX.', 'X..X', 'XXXX', 'X..X', 'X..X'],
  B: ['XXX.', 'X..X', 'XXX.', 'X..X', 'XXX.'],
  C: ['.XXX', 'X...', 'X...', 'X...', '.XXX'],
  D: ['XXX.', 'X..X', 'X..X', 'X..X', 'XXX.'],
  E: ['XXXX', 'X...', 'XXX.', 'X...', 'XXXX'],
  F: ['XXXX', 'X...', 'XXX.', 'X...', 'X...'],
  G: ['.XXX', 'X...', 'X.XX', 'X..X', '.XXX'],
  H: ['X..X', 'X..X', 'XXXX', 'X..X', 'X..X'],
  I: ['XXX', '.X.', '.X.', '.X.', 'XXX'],
  J: ['..XX', '...X', '...X', 'X..X', '.XX.'],
  K: ['X..X', 'X.X.', 'XX..', 'X.X.', 'X..X'],
  L: ['X...', 'X...', 'X...', 'X...', 'XXXX'],
  M: ['X...X', 'XX.XX', 'X.X.X', 'X...X', 'X...X'],
  N: ['X..X', 'XX.X', 'X.XX', 'X..X', 'X..X'],
  O: ['.XX.', 'X..X', 'X..X', 'X..X', '.XX.'],
  P: ['XXX.', 'X..X', 'XXX.', 'X...', 'X...'],
  Q: ['.XX.', 'X..X', 'X..X', 'X.X.', '.X.X'],
  R: ['XXX.', 'X..X', 'XXX.', 'X.X.', 'X..X'],
  S: ['.XXX', 'X...', '.XX.', '...X', 'XXX.'],
  T: ['XXX', '.X.', '.X.', '.X.', '.X.'],
  U: ['X..X', 'X..X', 'X..X', 'X..X', '.XX.'],
  V: ['X...X', 'X...X', '.X.X.', '.X.X.', '..X..'],
  W: ['X...X', 'X...X', 'X.X.X', 'XX.XX', 'X...X'],
  X: ['X...X', '.X.X.', '..X..', '.X.X.', 'X...X'],
  Y: ['X...X', '.X.X.', '..X..', '..X..', '..X..'],
  Z: ['XXXX', '...X', '.XX.', 'X...', 'XXXX'],
  0: ['.XX.', 'X..X', 'X..X', 'X..X', '.XX.'],
  1: ['.X.', 'XX.', '.X.', '.X.', 'XXX'],
  2: ['XXX.', '...X', '.XX.', 'X...', 'XXXX'],
  3: ['XXX.', '...X', '.XX.', '...X', 'XXX.'],
  4: ['X..X', 'X..X', 'XXXX', '...X', '...X'],
  5: ['XXXX', 'X...', 'XXX.', '...X', 'XXX.'],
  6: ['.XX.', 'X...', 'XXX.', 'X..X', '.XX.'],
  7: ['XXXX', '...X', '..X.', '.X..', '.X..'],
  8: ['.XX.', 'X..X', '.XX.', 'X..X', '.XX.'],
  9: ['.XX.', 'X..X', '.XXX', '...X', '.XX.'],
  ' ': ['..', '..', '..', '..', '..'],
};

/** How many pixel columns a word is wide. */
export const wordCols = (text) => [...text].reduce((n, ch) => n + GLYPHS[ch][0].length + 1, -1);

/**
 * A word on a wall. `face` is 'z' (reads on a +Z face, left to right along +x) or 'x' (on a +X
 * face, left to right along −z, which is left to right for this camera). (x, y, z) is the centre of
 * the word ON the wall; the letters stand `depth` proud of it.
 */
export function word(text, x, y, z, face, col, pixel = 0.16, depth = 0.05) {
  const cols = wordCols(text);
  let cx = -(cols * pixel) / 2;
  const parts = [];
  for (const ch of text) {
    const rows = GLYPHS[ch];
    rows.forEach((row, ry) => {
      let run = 0;
      for (let rx = 0; rx <= row.length; rx++) {
        if (row[rx] === 'X') { run++; continue; }
        if (run) {
          const geo = new THREE.BoxGeometry(run * pixel - pixel * 0.06, pixel * 0.94, depth);
          geo.translate(cx + (rx - run / 2) * pixel, (2 - ry) * pixel, depth / 2);
          parts.push(bakeColor(geo, col));
        }
        run = 0;
      }
    });
    cx += (rows[0].length + 1) * pixel;
  }
  for (const geo of parts) {
    if (face === 'x') geo.rotateY(Math.PI / 2);
    geo.translate(x, y, z);
  }
  return parts;
}

/** The largest pixel (up to `max`) at which `text` fits in `width`. */
export const fitPixel = (text, width, max = 0.2) => Math.min(max, width / wordCols(text));

/**
 * A signboard with a word on it, on a +Z or +X wall. Returns `{ board, letters }` so the caller
 * chooses which mesh the letters go in (the solid one, or the glow).
 */
export function signBoard(text, x, y, z, face, { pixel = 0.16, board, ink, pad = 0.22, out = 0.08 }) {
  const w = wordCols(text) * pixel + pad * 2;
  const h = 5 * pixel + pad * 2;
  const parts = face === 'z'
    ? [span(x - w / 2, x + w / 2, y - h / 2, y + h / 2, z, z + out, board)]
    : [span(x, x + out, y - h / 2, y + h / 2, z - w / 2, z + w / 2, board)];
  const letters = face === 'z'
    ? word(text, x, y, z + out, 'z', ink, pixel)
    : word(text, x + out, y, z, 'x', ink, pixel);
  return { board: parts, letters, w, h };
}

// --- Assembly -----------------------------------------------------------------------------------

/**
 * Merge a piece's local-space parts into its meshes on `block`: one solid, one glow (if any).
 * Stamped for the city's entrance wave exactly as city/movietheater.js stamps its own.
 */
export function assemble(block, name, parts, glowParts = []) {
  const { cx, cz } = block.bounds;
  const rand = hash01(cx, cz);
  const bake = (list, material, suffix) => {
    for (const geo of list) {
      geo.translate(cx, 0, cz);
      stampEntry(geo, cx, cz, rand);
    }
    const mesh = new THREE.Mesh(mergeGeometries(list, false), material);
    list.forEach((p) => p.dispose());
    mesh.name = `${name}${suffix}`;
    return mesh;
  };
  const shell = bake(parts, propMaterial({ smooth: true }), '');
  shell.castShadow = true;
  shell.receiveShadow = true;
  const glow = glowParts.length ? bake(glowParts, unlitMaterial({ vertexColors: true }), '-glow') : null;
  const group = new THREE.Group();
  group.name = `${name}-root`;
  group.add(shell);
  if (glow) group.add(glow);
  return { group, shell, glow };
}

/**
 * A moving part: parts built round its own origin, merged into a mesh that carries its place in its
 * transform (README: "an animated mesh must carry a transform of its own"). `lit` makes it a glow.
 */
export function mover(name, parts, { lit = false } = {}) {
  const mesh = new THREE.Mesh(
    mergeGeometries(parts, false),
    lit ? unlitMaterial({ vertexColors: true }) : propMaterial({ smooth: true }),
  );
  parts.forEach((p) => p.dispose());
  mesh.name = name;
  if (!lit) { mesh.castShadow = true; mesh.receiveShadow = true; }
  return mesh;
}

/** The dark apron a yard stands on, just proud of the block's pavement (as the cinema's forecourt). */
export const apron = (hx, hz, col, inset = 0.3) => span(-hx + inset, hx - inset, Y - 0.04, Y, -hz + inset, hz - inset, col);

// --- Things several pieces share ----------------------------------------------------------------

/** A stack of pallets `n` high, with a crate or sacks on top some of the time. */
export function pallets(x, z, n, rng, yaw = 0, base = Y) {
  const parts = [];
  const wood = tint('pallet', rng, 0.05);
  for (let i = 0; i < n; i++) {
    const y = base + i * 0.2;
    parts.push(box(1.1, 0.07, 0.95, x, y + 0.11, z, wood));
    for (const s of [-0.45, 0, 0.45]) parts.push(box(0.14, 0.11, 0.95, x + s, y, z, c('palletDark')));
  }
  if (rng.chance(0.6)) {
    parts.push(box(0.9, rng.range(0.5, 0.9), 0.8, x, base + n * 0.2, z, c(rng.pick(['crateBlue', 'crateYellow', 'crateOrange', 'sack']))));
  }
  return parts.map((g) => turned(g, yaw, x, z));
}

/** An oil drum. */
export function drum(x, z, col, base = Y) {
  return [
    cyl(0.32, 0.32, 0.9, x, base, z, col, 10),
    cyl(0.335, 0.335, 0.06, x, base + 0.28, z, c('drumBand'), 10),
    cyl(0.335, 0.335, 0.06, x, base + 0.6, z, c('drumBand'), 10),
  ];
}

/** A quayside mooring bollard: a squat cast-iron mushroom. */
export function bollard(x, z, base = Y, col = c('bollard')) {
  return [
    cyl(0.2, 0.26, 0.5, x, base, z, col, 8),
    cyl(0.33, 0.3, 0.16, x, base + 0.5, z, col, 8),
  ];
}

/** A coil of rope lying on the ground. */
export function ropeCoil(x, z, base = Y) {
  const parts = [];
  for (let i = 0; i < 3; i++) {
    parts.push(torus(0.42 - i * 0.07, 0.085, x, base + 0.08 + i * 0.13, z, 'y', c(i === 1 ? 'ropeDark' : 'rope')));
  }
  return parts;
}

/** A gull standing on something at (x, y, z), looking along `yaw`. */
export function gull(x, y, z, yaw = 0) {
  const parts = [
    ball(0.17, x, y + 0.2, z, c('gull'), { sx: 1.5, sy: 0.9, detail: 1 }),
    ball(0.1, x + 0.2, y + 0.36, z, c('gull'), { detail: 1 }),
    box(0.14, 0.05, 0.05, x + 0.33, y + 0.33, z, c('gullBeak')),
    box(0.26, 0.05, 0.3, x - 0.08, y + 0.24, z, c('gullWing')),
  ];
  return parts.map((g) => turned(g, yaw, x, z));
}

/** A shipping container, 5.2 × 2.2 × 2.1, its long side along x and its doors on the +X end. */
export const CONTAINER = { len: 5.2, h: 2.2, w: 2.1 };
export function container(x, base, z, col, { along = 'x', mark = null, doors = true, ribs = true } = {}) {
  const { len, h, w } = CONTAINER;
  const k = new THREE.Color(col);
  const dark = k.clone().multiplyScalar(0.78);
  const parts = [box(len, h, w, 0, 0, 0, k)];
  // The corrugation on the long +Z side and on the roof edge the camera sees: ribs, not a texture.
  if (ribs) {
    for (let i = 0; i < 11; i++) {
      const rx = -len / 2 + 0.35 + i * 0.45;
      parts.push(box(0.2, h - 0.36, 0.04, rx, 0.18, w / 2 + 0.02, dark));
    }
  }
  // Frame rails and corner posts.
  parts.push(box(len + 0.04, 0.14, 0.06, 0, 0, w / 2 + 0.03, dark));
  parts.push(box(len + 0.04, 0.14, 0.06, 0, h - 0.14, w / 2 + 0.03, dark));
  if (doors) {
    // Two doors with their lock rods, on the +X end.
    parts.push(box(0.04, h - 0.3, w - 0.24, len / 2 + 0.02, 0.15, 0, dark));
    for (const s of [-0.62, -0.22, 0.22, 0.62]) {
      parts.push(box(0.05, h - 0.4, 0.07, len / 2 + 0.06, 0.2, s, c('containerRod')));
    }
    parts.push(box(0.05, h - 0.3, 0.05, len / 2 + 0.05, 0.15, 0, k));
  }
  if (mark) {
    const px = Math.min(0.2, (len - 1.6) / wordCols(mark));
    parts.push(...word(mark, 0, h * 0.52, w / 2 + 0.06, 'z', c('containerMark'), px, 0.03));
  }
  for (const geo of parts) {
    if (along === 'z') geo.rotateY(Math.PI / 2);
    geo.translate(x, base, z);
  }
  return parts;
}

export const CONTAINER_COLORS = ['boxRed', 'boxBlue', 'boxGreen', 'boxOrange', 'boxGrey', 'boxYellow', 'boxTeal', 'boxMaroon'];

/** A wooden fish crate, open-topped, with ice or a catch in it. */
export function fishCrate(x, base, z, col, fill = null) {
  const parts = [box(0.8, 0.34, 0.55, x, base, z, col)];
  if (fill) parts.push(box(0.68, 0.08, 0.43, x, base + 0.3, z, fill));
  return parts;
}

/** A warm window: a dark frame in the solid mesh and a lit pane for the glow, on a +Z or +X wall. */
export function litWindow(parts, glow, x, y, z, w, h, face, frame, pane) {
  if (face === 'z') {
    parts.push(span(x - w / 2 - 0.07, x + w / 2 + 0.07, y - 0.07, y + h + 0.07, z, z + 0.05, frame));
    glow.push(span(x - w / 2, x + w / 2, y, y + h, z + 0.05, z + 0.07, pane));
  } else {
    parts.push(span(x, x + 0.05, y - 0.07, y + h + 0.07, z - w / 2 - 0.07, z + w / 2 + 0.07, frame));
    glow.push(span(x + 0.05, x + 0.07, y, y + h, z - w / 2, z + w / 2, pane));
  }
}

/** A dark (unlit) window with a pale sill, on a +Z or +X wall. */
export function darkWindow(parts, x, y, z, w, h, face, pane, sill) {
  if (face === 'z') {
    parts.push(span(x - w / 2, x + w / 2, y, y + h, z, z + 0.04, pane));
    if (sill) parts.push(span(x - w / 2 - 0.08, x + w / 2 + 0.08, y - 0.1, y, z, z + 0.1, sill));
  } else {
    parts.push(span(x, x + 0.04, y, y + h, z - w / 2, z + w / 2, pane));
    if (sill) parts.push(span(x, x + 0.1, y - 0.1, y, z - w / 2 - 0.08, z + w / 2 + 0.08, sill));
  }
}
