import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bakeColor, hash01, propMaterial, stampEntry, unlitMaterial } from '../../util/geo.js';
import { LOT_Y, PAINT_Y, box, span } from '../roadside.js';
import { COLORS } from './industrial.colors.js';

// The Works' toolbox: what every piece of the industrial kit (industrial.js) is built from. No
// piece is exported from here, only parts. Everything answers baked, non-indexed geometry ready
// for one merge, the way city/roadside.js `box` and `span` do.
//
// **One smooth material for the lot.** `bakeColor` recomputes normals per face, which is right for
// a box and wrong for a chimney: twelve facets on a stack read as a pencil. `round` puts the
// analytic normals back after the bake, and the shell is drawn with `propMaterial({ smooth: true })`
// so those are the ones lit. Boxes come through unchanged, because a box's own normals are flat.

export { LOT_Y, PAINT_Y, box, span };

/** A kit colour by name. Throws on a name the colours file does not have. */
export const c = (name) => {
  if (!COLORS[name]) throw new Error(`industrial: no colour "${name}"`);
  return COLORS[name];
};

/** A colour nudged in lightness by the rng, so a row of sheds is not one swatch. */
export function tint(name, rng, amount = 0.05) {
  const col = new THREE.Color(c(name));
  const hsl = { h: 0, s: 0, l: 0 };
  col.getHSL(hsl);
  return col.setHSL(hsl.h, hsl.s, THREE.MathUtils.clamp(hsl.l + rng.jitter(amount), 0.05, 0.95));
}

/** Bake a colour and keep the geometry's own (soft) normals. */
function round(geometry, col) {
  const geo = geometry.index ? geometry.toNonIndexed() : geometry;
  const normals = geo.attributes.normal.array.slice();
  const out = bakeColor(geo, col);
  out.attributes.normal.array.set(normals);
  return out;
}

/** An upright cylinder or cone frustum standing on `y`: `r0` at the foot, `r1` at the top. */
export function cyl(r0, r1, h, x, y, z, col, seg = 12, open = false) {
  const geo = new THREE.CylinderGeometry(r1, r0, h, seg, 1, open);
  geo.translate(x, y + h / 2, z);
  return round(geo, col);
}

/** A round bar between two points. */
export function pipe(a, b, r, col, seg = 6) {
  const va = new THREE.Vector3(...a);
  const vb = new THREE.Vector3(...b);
  const dir = vb.clone().sub(va);
  const len = dir.length();
  const geo = new THREE.CylinderGeometry(r, r, len, seg, 1, true);
  geo.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize()));
  geo.translate((va.x + vb.x) / 2, (va.y + vb.y) / 2, (va.z + vb.z) / 2);
  return round(geo, col);
}

/** A lying cylinder with its ends capped: a tank wagon, a boiler. `axis` is 'x' or 'z'. */
export function drumLying(r, len, x, y, z, axis, col, seg = 12) {
  const geo = new THREE.CylinderGeometry(r, r, len, seg);
  if (axis === 'x') geo.rotateZ(Math.PI / 2);
  else geo.rotateX(Math.PI / 2);
  geo.translate(x, y, z);
  return round(geo, col);
}

/** A ball, or a squashed one (`sy`). */
export function ball(r, x, y, z, col, detail = 2, sy = 1) {
  const geo = new THREE.IcosahedronGeometry(r, detail);
  // Normals of a sphere are its positions; set them before the squash and the move.
  const g = geo.index ? geo.toNonIndexed() : geo;
  g.computeVertexNormals();
  const pos = g.attributes.position;
  const nor = g.attributes.normal;
  for (let i = 0; i < pos.count; i++) {
    const v = new THREE.Vector3(pos.getX(i), pos.getY(i), pos.getZ(i)).normalize();
    nor.setXYZ(i, v.x, v.y, v.z);
  }
  g.scale(1, sy, 1);
  g.translate(x, y, z);
  return round(g, col);
}

/** The upper half of a ball: a dome. */
export function dome(r, h, x, y, z, col, seg = 14) {
  const geo = new THREE.SphereGeometry(r, seg, 4, 0, Math.PI * 2, 0, Math.PI / 2);
  geo.scale(1, h / r, 1);
  geo.translate(x, y, z);
  return round(geo, col);
}

/**
 * A box from `a` to `b`: `w` wide across (kept horizontal) and `t` thick. A rafter, a brace, a
 * roof slope, a conveyor. The basis is right-handed (x = up × dir, y = dir × x), so the box keeps
 * its winding.
 */
export function beam(a, b, w, t, col) {
  const va = new THREE.Vector3(...a);
  const vb = new THREE.Vector3(...b);
  const dir = vb.clone().sub(va);
  const len = dir.length();
  dir.normalize();
  const up = new THREE.Vector3(0, 1, 0);
  const xAxis = Math.abs(dir.y) > 0.999 ? new THREE.Vector3(1, 0, 0) : up.clone().cross(dir).normalize();
  const yAxis = dir.clone().cross(xAxis).normalize();
  const geo = new THREE.BoxGeometry(w, t, len);
  geo.applyMatrix4(new THREE.Matrix4().makeBasis(xAxis, yAxis, dir));
  geo.translate((va.x + vb.x) / 2, (va.y + vb.y) / 2, (va.z + vb.z) / 2);
  return bakeColor(geo, col);
}

/**
 * A profile pushed along an axis: a gable wall, a sawtooth, an earth ramp. `points` are `[h, y]`
 * pairs, `h` being world x when the push is along 'z' and world z when it is along 'x'. Extruded
 * by three, which fixes the winding of whatever order the points come in (CLAUDE.md: hand-written
 * triangles need their winding asserted; these are not hand-written).
 */
export function prism(points, axis, a0, a1, col) {
  // Along x the shape is drawn in (−z, y) and turned a quarter: rotateY(+90°) sends shape x to
  // world −z and the extrusion to world +x.
  const sign = axis === 'x' ? -1 : 1;
  const shape = new THREE.Shape(points.map(([h, y]) => new THREE.Vector2(sign * h, y)));
  const geo = new THREE.ExtrudeGeometry(shape, { depth: a1 - a0, bevelEnabled: false });
  if (axis === 'x') {
    geo.rotateY(Math.PI / 2);
    geo.translate(a0, 0, 0);
  } else {
    geo.translate(0, 0, a0);
  }
  return bakeColor(geo, col);
}

// --- Lettering ----------------------------------------------------------------------------------
// A whole alphabet in the blocky five-row face city/roadside.js started (its `wordParts` only has
// the letters its own signs needed, and this hood paints words on walls). Rows top to bottom.
const GLYPHS = {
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
  0: ['.XX.', 'X..X', 'X..X', 'X..X', '.XX.'], 1: ['.X.', 'XX.', '.X.', '.X.', 'XXX'],
  2: ['XXX.', '...X', '.XX.', 'X...', 'XXXX'], 3: ['XXX.', '...X', '.XX.', '...X', 'XXX.'],
  4: ['X..X', 'X..X', 'XXXX', '...X', '...X'], 5: ['XXXX', 'X...', 'XXX.', '...X', 'XXX.'],
  6: ['.XX.', 'X...', 'XXX.', 'X..X', '.XX.'], 7: ['XXXX', '...X', '..X.', '.X..', '.X..'],
  8: ['.XX.', 'X..X', '.XX.', 'X..X', '.XX.'], 9: ['.XX.', 'X..X', '.XXX', '...X', '.XX.'],
  ' ': ['..', '..', '..', '..', '..'], '-': ['...', '...', 'XXX', '...', '...'],
  '!': ['X', 'X', 'X', '.', 'X'],
};

/** How many pixel columns a word takes. */
export const wordCols = (word) => [...word].reduce((n, ch) => n + GLYPHS[ch][0].length + 1, -1);

/** The lit runs of a word: `{ col, row, len }`, row 0 at the top, runs merged along a row. */
function runs(word) {
  const out = [];
  let at = 0;
  for (const ch of word) {
    const rows = GLYPHS[ch];
    if (!rows) throw new Error(`industrial: no glyph "${ch}"`);
    rows.forEach((row, ry) => {
      for (let rx = 0; rx < row.length; rx++) {
        if (row[rx] !== 'X') continue;
        let len = 1;
        while (row[rx + len] === 'X') len++;
        out.push({ col: at + rx, row: ry, len });
        rx += len;
      }
    });
    at += rows[0].length + 1;
  }
  return out;
}

/**
 * A word on a wall. `face` is '+z' or '+x' (the two the camera sees); `(x, y, z)` is the middle of
 * the word on the wall's own plane, and the letters stand `depth` proud of it.
 */
export function wallWord(word, face, x, y, z, pixel, col, depth = 0.05) {
  const cols = wordCols(word);
  return runs(word).map(({ col: cx, row, len }) => {
    const geo = new THREE.BoxGeometry(len * pixel - pixel * 0.06, pixel * 0.94, depth);
    geo.translate((cx + len / 2 - cols / 2) * pixel, (2 - row) * pixel, depth / 2);
    // Seen from +x, screen right is −z: a quarter turn sends the word's own +x there.
    if (face === '+x') geo.rotateY(Math.PI / 2);
    geo.translate(x, y, z);
    return bakeColor(geo, col);
  });
}

/** How wide a word is at a pixel size. */
export const wordWidth = (word, pixel) => wordCols(word) * pixel;

/**
 * A word wrapped round a tank of radius `r` about `(x, z)`, centred on the bearing `theta`
 * (measured from +x toward +z; the camera's own bearing is 45°) and reading left to right from
 * outside. Screen right at the camera's bearing is (+x, −z), which is *decreasing* bearing.
 */
export function tankWord(word, x, y, z, r, theta, pixel, col, depth = 0.05) {
  const cols = wordCols(word);
  return runs(word).map(({ col: cx, row, len }) => {
    const at = theta - ((cx + len / 2 - cols / 2) * pixel) / r;
    const geo = new THREE.BoxGeometry(len * pixel - pixel * 0.06, pixel * 0.94, depth);
    geo.translate(0, (2 - row) * pixel, r + depth / 2);
    geo.rotateY(Math.PI / 2 - at);
    geo.translate(x, y, z);
    return bakeColor(geo, col);
  });
}

// --- Yard furniture -----------------------------------------------------------------------------

/** An oil drum: 0.85 tall. */
export function drum(x, y, z, col) {
  return [cyl(0.28, 0.28, 0.85, x, y, z, col, 8), cyl(0.3, 0.3, 0.06, x, y + 0.4, z, c('steelDark'), 8, true)];
}

/** A pallet with `n` layers of crate on it. */
export function pallet(x, y, z, n, col) {
  const parts = [box(1.1, 0.14, 0.9, x, y, z, c('wood'))];
  if (n > 0) parts.push(box(0.98, 0.42 * n, 0.8, x, y + 0.14, z, col));
  return parts;
}

/** A hazard bollard: yellow and black, 0.9 tall. */
export function bollard(x, y, z) {
  return [
    cyl(0.16, 0.16, 0.3, x, y, z, c('hazardBlack'), 6, true),
    cyl(0.16, 0.16, 0.3, x, y + 0.3, z, c('hazardYellow'), 6, true),
    cyl(0.16, 0.14, 0.3, x, y + 0.6, z, c('hazardBlack'), 6),
  ];
}

/**
 * A wire fence along one axis: posts, a top rail and two wires. `along` is 'x' or 'z', `a0..a1`
 * the run and `at` the other coordinate.
 */
export function fence(along, a0, a1, at, y, h = 1.3, col = c('steelLight')) {
  const parts = [];
  const n = Math.max(1, Math.round((a1 - a0) / 1.6));
  for (let i = 0; i <= n; i++) {
    const a = a0 + ((a1 - a0) * i) / n;
    parts.push(along === 'x' ? box(0.08, h, 0.08, a, y, at, col) : box(0.08, h, 0.08, at, y, a, col));
  }
  for (const [ry, t] of [[h - 0.06, 0.06], [h * 0.62, 0.03], [h * 0.3, 0.03]]) {
    parts.push(along === 'x'
      ? span(a0, a1, y + ry, y + ry + t, at - t / 2, at + t / 2, col)
      : span(at - t / 2, at + t / 2, y + ry, y + ry + t, a0, a1, col));
  }
  return parts;
}

/** A solid panel fence (corrugated sheet, hoarding): panels of `cols` in turn, a post at each joint. */
export function panelFence(along, a0, a1, at, y, h, cols, pitch = 1.5) {
  const parts = [];
  const n = Math.max(1, Math.round((a1 - a0) / pitch));
  for (let i = 0; i < n; i++) {
    const p0 = a0 + ((a1 - a0) * i) / n;
    const p1 = a0 + ((a1 - a0) * (i + 1)) / n;
    const col = cols[i % cols.length];
    // A step of 0.06 in height panel to panel, so no two neighbours share a top edge.
    const top = y + h - (i % 2) * 0.06;
    parts.push(along === 'x' ? span(p0, p1, y, top, at - 0.04, at + 0.04, col) : span(at - 0.04, at + 0.04, y, top, p0, p1, col));
  }
  for (let i = 0; i <= n; i++) {
    const a = a0 + ((a1 - a0) * i) / n;
    parts.push(along === 'x' ? box(0.12, h + 0.1, 0.12, a, y, at, c('steelDark')) : box(0.12, h + 0.1, 0.12, at, y, a, c('steelDark')));
  }
  return parts;
}

/** A stripe of hazard chevrons along a face: alternating yellow and black blocks from `a0` to `a1`. */
export function hazardStrip(along, a0, a1, at0, at1, y0, y1, pitch = 0.4) {
  const parts = [];
  const n = Math.max(2, Math.round((a1 - a0) / pitch));
  for (let i = 0; i < n; i++) {
    const p0 = a0 + ((a1 - a0) * i) / n;
    const p1 = a0 + ((a1 - a0) * (i + 1)) / n;
    const col = c(i % 2 ? 'hazardBlack' : 'hazardYellow');
    parts.push(along === 'x' ? span(p0, p1, y0, y1, at0, at1, col) : span(at0, at1, y0, y1, p0, p1, col));
  }
  return parts;
}

/**
 * A box truck parked along 'x' or 'z', its cab toward `dir` (+1 or −1). 5.2 long, 2 wide, 2.7 tall.
 * `(x, z)` is its middle.
 */
export function truck(x, y, z, along, dir, boxCol, cabCol) {
  const local = [
    // [dx, dy, dz, along offset, base, across offset, colour]
    [3.3, 2.0, 2.0, -0.85, 0.6, 0, boxCol],
    [1.5, 1.5, 1.9, 1.75, 0.45, 0, cabCol],
    [0.06, 0.6, 1.5, 2.52, 1.2, 0, c('glass')],
    [4.9, 0.2, 1.4, 0, 0.35, 0, c('steelDark')],
  ];
  // Tyres 0.07 inside the box's flank: flush, their side faces shared its plane.
  for (const a of [-1.7, 1.6]) for (const s of [-1, 1]) local.push([0.7, 0.7, 0.3, a, 0, s * 0.78, c('rubber')]);
  return local.map(([dx, dy, dz, a, base, across, col]) => (along === 'x'
    ? box(dx, dy, dz, x + dir * a, y + base, z + across, col)
    : box(dz, dy, dx, x + across, y + base, z + dir * a, col)));
}

/** The yard: a slab over the pavement, `inset` in from the kerb. */
export function lot(bounds, col, inset = 0.3) {
  return span(bounds.x0 + inset, bounds.x1 - inset, LOT_Y - 0.04, LOT_Y, bounds.z0 + inset, bounds.z1 - inset, col);
}

/**
 * An arched window on a wall: a pane and a half-round head, with a stone sill (`sill: null` for a
 * doorway, whose sill would lie in the lot's own plane). `face` is '+z' or
 * '+x'; `(u, y)` is the middle of the pane's foot along the wall and `at` the wall's plane.
 */
export function archWindow(face, u, y, at, w, h, col, sill = c('stone')) {
  const parts = [];
  const r = w / 2;
  const head = new THREE.CylinderGeometry(r, r, 0.05, 6, 1, false, 0, Math.PI);
  // The half disc is built lying in XZ over θ = 0..π (x = r sin θ ≥ 0); stood up it has to bulge
  // toward +y with its flat edge down.
  head.rotateZ(Math.PI / 2);        // the bulge now points +y, the axis along x
  if (face === '+z') head.rotateY(Math.PI / 2);
  if (face === '+z') {
    head.translate(u, y + h, at + 0.03);
    parts.push(bakeColor(head, col), span(u - r, u + r, y, y + h, at, at + 0.055, col));
    if (sill) parts.push(span(u - r - 0.08, u + r + 0.08, y - 0.1, y, at, at + 0.1, sill));
  } else {
    head.translate(at + 0.03, y + h, u);
    parts.push(bakeColor(head, col), span(at, at + 0.055, y, y + h, u - r, u + r, col));
    if (sill) parts.push(span(at, at + 0.1, y - 0.1, y, u - r - 0.08, u + r + 0.08, sill));
  }
  return parts;
}

/** A plain pane on a wall, `d` proud. */
export function pane(face, u, y, at, w, h, col, d = 0.05) {
  return face === '+z' ? span(u - w / 2, u + w / 2, y, y + h, at, at + d, col) : span(at, at + d, y, y + h, u - w / 2, u + w / 2, col);
}

// --- Assembly -----------------------------------------------------------------------------------

/** Merge parts into one lit mesh (soft normals honoured) or one unlit glow mesh. */
export function meshOf(parts, name, { unlit = false, stamp = null } = {}) {
  if (stamp) parts.forEach(stamp);
  const mesh = new THREE.Mesh(mergeGeometries(parts, false),
    unlit ? unlitMaterial({ vertexColors: true }) : propMaterial({ smooth: true }));
  parts.forEach((p) => p.dispose());
  mesh.name = name;
  if (!unlit) {
    mesh.castShadow = true;
    mesh.receiveShadow = true;
  }
  return mesh;
}

/**
 * Close a piece out to the workshop's landmark contract (city/movietheater.js): one static shell,
 * one static glow mesh, and whatever moves. `movers` are objects carrying a transform of their own
 * (city/hoods/README.md: a mesh whose world matrix is the identity is taken for static),
 * `glowMovers` the lit meshes other than the glow mesh, and `statics` further still meshes that
 * have to stay separate (a lamp that is switched by `visible`).
 */
export function finish(block, name, { solid, glow = [], movers = [], glowMovers = [], statics = [], update, anchors = {}, extra = {} }) {
  const { x0, x1, z0, z1, cx, cz } = block.bounds;
  const rand = hash01(cx, cz);
  const stamp = (geo) => stampEntry(geo, cx, cz, rand);
  const shell = meshOf(solid, name, { stamp });
  const glowMesh = glow.length ? meshOf(glow, `${name}-glow`, { unlit: true, stamp }) : null;
  const group = new THREE.Group();
  group.name = `${name}-root`;
  group.add(shell);
  if (glowMesh) group.add(glowMesh);
  statics.forEach((m) => { stamp(m.geometry); group.add(m); });
  movers.forEach((m) => group.add(m));
  return {
    group,
    shell,
    glow: glowMesh,
    glowMovers,
    update,
    anchors,
    meshes: [shell, glowMesh, ...statics].filter(Boolean),
    entryObjects: movers.map((object) => ({ object, x: cx, z: cz, rand })),
    entry: { x: cx, z: cz, rand },
    entrySite: { x: cx, z: cz, r: Math.max(x1 - x0, z1 - z0) / 2, rand },
    ...extra,
  };
}

/** What a piece hands the bloom: its glow mesh and any lit movers. */
export const glowOf = (built) => [built.glow, ...(built.glowMovers ?? [])].filter(Boolean).map((mesh) => [mesh, 'window']);
