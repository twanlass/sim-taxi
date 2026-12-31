import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bakeColor, hash01, propMaterial, softenNormals, stampEntry, unlitMaterial } from '../../util/geo.js';
import { fillMat, patchProc } from '../procmat.js';
import { treeParts } from '../props.js';
import { LOT_Y, PAINT_Y, box, span } from '../roadside.js';
import { COLORS } from './boardwalk.colors.js';

// What the boardwalk kit's builders share (city/hoods/boardwalk.js): the colour lookup, the little
// geometry vocabulary, the pixel signs, and `assemble`, which turns a builder's parts into the
// workshop's landmark contract.
//
// **Every builder works in block-local coordinates**: u along x and v along z, both measured from
// the block's centre, so a block is -HALF..HALF each way whichever block it is. `assemble` moves
// the static parts out to the block (in the geometry, not on the mesh: a static mesh has to keep an
// identity matrix, which is how city/hoods/index.js tells it from a mover) and hangs every mover
// under one group standing at the block's centre.

/** A hood colour by name. Throws on a typo rather than drawing white. */
export const c = (name) => {
  if (!COLORS[name]) throw new Error(`boardwalk colour "${name}" is not in boardwalk.colors.js`);
  return COLORS[name];
};

/** Ground level on a block, and paint on it (city/roadside.js names the levels off each other). */
export const G = LOT_Y;
export const P = PAINT_Y;
export { box, span };

/** Soft normals on a curved part: facets within `crease` degrees blend, box corners stay hard. */
export const soft = (geo, crease = 50) => softenNormals(geo, crease);

/** An upright cylinder (or frustum) standing on `y`. `r0` is the top radius, `r1` the bottom. */
export function cyl(r0, r1, h, x, y, z, col, seg = 10) {
  const geo = new THREE.CylinderGeometry(r0, r1, h, seg);
  geo.translate(x, y + h / 2, z);
  return soft(bakeColor(geo, col));
}

/** A cone standing on `y`. */
export const cone = (r, h, x, y, z, col, seg = 10) => cyl(0, r, h, x, y, z, col, seg);

/** A ball, optionally squashed, centred on (x, y, z). */
export function ball(r, x, y, z, col, { detail = 1, sx = 1, sy = 1, sz = 1 } = {}) {
  const geo = new THREE.IcosahedronGeometry(r, detail);
  geo.scale(sx, sy, sz);
  geo.translate(x, y, z);
  return soft(bakeColor(geo, col), 80);
}

/** A round bar from one point to another. */
export function beam(a, b, r, col, seg = 5) {
  const va = new THREE.Vector3(...a);
  const vb = new THREE.Vector3(...b);
  const len = va.distanceTo(vb);
  const geo = new THREE.CylinderGeometry(r, r, len, seg, 1, seg <= 5);
  geo.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(
    new THREE.Vector3(0, 1, 0), vb.clone().sub(va).normalize(),
  ));
  geo.translate((va.x + vb.x) / 2, (va.y + vb.y) / 2, (va.z + vb.z) / 2);
  return soft(bakeColor(geo, col), 80);
}

/** A square bar from one point to another: timber, where `beam` is pipe. */
export function timber(a, b, w, col) {
  const va = new THREE.Vector3(...a);
  const vb = new THREE.Vector3(...b);
  const geo = new THREE.BoxGeometry(w, va.distanceTo(vb), w);
  geo.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(
    new THREE.Vector3(0, 1, 0), vb.clone().sub(va).normalize(),
  ));
  geo.translate((va.x + vb.x) / 2, (va.y + vb.y) / 2, (va.z + vb.z) / 2);
  return bakeColor(geo, col);
}

/** One sector of a cone (or frustum, `r0` at the top) standing on `y`, from angle `a0` for `da`. */
export function sector(r, h, y, a0, da, col, r0 = 0.02) {
  const geo = new THREE.CylinderGeometry(r0, r, h, 2, 1, false, a0, da);
  geo.translate(0, y + h / 2, 0);
  return soft(bakeColor(geo, col), 30);
}

/** A ring standing in the XY plane (its axis along z), centred on the origin. */
export function ring(R, r, col, seg = 36, tube = 5) {
  return soft(bakeColor(new THREE.TorusGeometry(R, r, tube, seg), col), 80);
}

/**
 * A profile in XY pushed `len` along z and centred on it. Three winds the caps and walls, so no
 * hand-written triangle is involved (CLAUDE.md: hand-written triangles need their winding asserted).
 */
export function prism(points, len, col) {
  const shape = new THREE.Shape(points.map(([x, y]) => new THREE.Vector2(x, y)));
  const geo = new THREE.ExtrudeGeometry(shape, { depth: len, bevelEnabled: false });
  geo.translate(0, 0, -len / 2);
  return bakeColor(geo, col);
}

/**
 * A slab with rounded corners, standing from y0 to y1. `radii` is one radius or four, in the order
 * [+X+Z, +X-Z, -X-Z, -X+Z] (the corner the camera faces first).
 */
export function roundSlab(x0, x1, y0, y1, z0, z1, radii, col) {
  const [rpp, rpn, rnn, rnp] = Array.isArray(radii) ? radii : [radii, radii, radii, radii];
  // The shape is drawn in (x, s) with s = -z, because the extrusion is stood up by a quarter turn
  // about x, which sends the shape's y to world -z.
  const s0 = -z1;
  const s1 = -z0;
  const shape = new THREE.Shape();
  const corner = (cx, cy, r, a0) => { if (r > 0.01) shape.absarc(cx, cy, r, a0, a0 + Math.PI / 2, false); else shape.lineTo(cx, cy); };
  shape.moveTo(x0 + rnp, s0);
  shape.lineTo(x1 - rpp, s0);
  corner(rpp > 0.01 ? x1 - rpp : x1, rpp > 0.01 ? s0 + rpp : s0, rpp, -Math.PI / 2);
  shape.lineTo(x1, s1 - rpn);
  corner(rpn > 0.01 ? x1 - rpn : x1, rpn > 0.01 ? s1 - rpn : s1, rpn, 0);
  shape.lineTo(x0 + rnn, s1);
  corner(rnn > 0.01 ? x0 + rnn : x0, rnn > 0.01 ? s1 - rnn : s1, rnn, Math.PI / 2);
  shape.lineTo(x0, s0 + rnp);
  corner(rnp > 0.01 ? x0 + rnp : x0, rnp > 0.01 ? s0 + rnp : s0, rnp, Math.PI);
  const geo = new THREE.ExtrudeGeometry(shape, { depth: y1 - y0, bevelEnabled: false, curveSegments: 5 });
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, y0, 0);
  return soft(bakeColor(geo, col), 40);
}

/**
 * A pitched roof as two slabs over a wall-coloured gable, the ridge along `axis`. The slabs
 * overhang by `over`; the gable is the triangle of wall under them.
 */
export function gableRoof(x0, x1, z0, z1, y, rise, roofCol, wallCol, axis = 'x', over = 0.3, t = 0.14) {
  const cx = (x0 + x1) / 2;
  const cz = (z0 + z1) / 2;
  const alongX = axis === 'x';
  const len = (alongX ? x1 - x0 : z1 - z0);
  const half = (alongX ? z1 - z0 : x1 - x0) / 2;
  const theta = Math.atan2(rise, half);
  const reach = half + over;
  const slope = reach / Math.cos(theta);
  const parts = [];
  // The gable: a prism 0.02 short of the walls each end, so its ends are the wall's plane, not on it.
  const gable = prism([[-half, 0], [half, 0], [0, rise]], len - 0.02, wallCol);
  if (alongX) gable.rotateY(Math.PI / 2);
  gable.translate(cx, y, cz);
  parts.push(gable);
  for (const s of [-1, 1]) {
    const geo = alongX ? new THREE.BoxGeometry(len + over * 2, t, slope) : new THREE.BoxGeometry(slope, t, len + over * 2);
    if (alongX) geo.rotateX(s * theta); else geo.rotateZ(-s * theta);
    const off = s * reach / 2;
    const yy = y + rise - (reach / 2) * Math.tan(theta) + t * 0.6;
    geo.translate(cx + (alongX ? 0 : off), yy, cz + (alongX ? off : 0));
    parts.push(bakeColor(geo, roofCol));
  }
  return parts;
}

/**
 * A striped awning sloping down and out from a wall. `face` is 'z' (hangs off a +Z wall, running
 * along x from a0 to a1 at z = at) or 'x' (off a +X wall, running along z at x = at).
 */
export function awning(a0, a1, y, at, out, drop, colA, colB, face = 'z', stripe = 0.55) {
  const n = Math.max(2, Math.round((a1 - a0) / stripe));
  const w = (a1 - a0) / n;
  const len = Math.hypot(out, drop);
  const theta = Math.atan2(drop, out);
  const parts = [];
  for (let i = 0; i < n; i++) {
    const mid = a0 + (i + 0.5) * w;
    const col = i % 2 ? colB : colA;
    const geo = face === 'z' ? new THREE.BoxGeometry(w, 0.07, len) : new THREE.BoxGeometry(len, 0.07, w);
    if (face === 'z') { geo.rotateX(theta); geo.translate(mid, y - drop / 2, at + out / 2); }
    else { geo.rotateZ(-theta); geo.translate(at + out / 2, y - drop / 2, mid); }
    parts.push(bakeColor(geo, col));
    // The valance: a short flap hanging off the low edge.
    parts.push(face === 'z'
      ? span(mid - w / 2, mid + w / 2, y - drop - 0.22, y - drop, at + out - 0.03, at + out + 0.03, col)
      : span(at + out - 0.03, at + out + 0.03, y - drop - 0.22, y - drop, mid - w / 2, mid + w / 2, col));
  }
  return parts;
}

// --- Pixel signs ----------------------------------------------------------------------------------
// The same blocky face as city/roadside.js `wordParts`, with the letters that one has not needed
// yet (a boardwalk wants SURF, GOLF and TICKETS). Rows top to bottom.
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
  R: ['XXX.', 'X..X', 'XXX.', 'X.X.', 'X..X'],
  S: ['.XXX', 'X...', '.XX.', '...X', 'XXX.'],
  T: ['XXX', '.X.', '.X.', '.X.', '.X.'],
  U: ['X..X', 'X..X', 'X..X', 'X..X', '.XX.'],
  V: ['X...X', 'X...X', 'X...X', '.X.X.', '..X..'],
  W: ['X...X', 'X...X', 'X.X.X', 'XX.XX', 'X...X'],
  Y: ['X...X', '.X.X.', '..X..', '..X..', '..X..'],
  Z: ['XXXX', '...X', '.XX.', 'X...', 'XXXX'],
  ' ': ['..', '..', '..', '..', '..'],
};

/** How wide a word comes out at a pixel size. */
export function wordWidth(text, pixel) {
  return ([...text].reduce((n, ch) => n + GLYPHS[ch][0].length + 1, -1)) * pixel;
}

/**
 * A word as pixel bars, centred on (x, y, z) and standing `depth` proud of that plane. `face` 'z'
 * reads from +Z, 'x' from +X. Each run of lit pixels in a row is one bar, not a box a pixel.
 */
export function word(text, x, y, z, col, pixel = 0.2, face = 'z', depth = 0.12) {
  let cur = -wordWidth(text, pixel) / 2;
  const parts = [];
  for (const ch of text) {
    const rows = GLYPHS[ch];
    rows.forEach((row, ry) => {
      for (const run of row.matchAll(/X+/g)) {
        const w = run[0].length * pixel;
        const geo = new THREE.BoxGeometry(w - pixel * 0.08, pixel * 0.92, depth);
        geo.translate(cur + run.index * pixel + w / 2, (2 - ry) * pixel, depth / 2);
        parts.push(bakeColor(geo, col));
      }
    });
    cur += (rows[0].length + 1) * pixel;
  }
  for (const geo of parts) {
    if (face === 'x') geo.rotateY(Math.PI / 2);
    geo.translate(x, y, z);
  }
  return parts;
}

/** A word stacked one letter under the next (a blade sign), centred on (x, y, z). */
export function wordDown(text, x, y, z, col, pixel = 0.2, face = 'z', depth = 0.12) {
  const step = pixel * 6.2;
  const top = y + ((text.length - 1) * step) / 2;
  return [...text].flatMap((ch, i) => word(ch, x, top - i * step, z, col, pixel, face, depth));
}

// --- Lights ---------------------------------------------------------------------------------------

/** Points every `pitch` round a closed loop of corners. */
export function loopPoints(corners, pitch) {
  return corners.flatMap((a, i) => {
    const b = corners[(i + 1) % corners.length];
    const n = Math.max(1, Math.round(Math.hypot(...a.map((v, k) => b[k] - v)) / pitch));
    return Array.from({ length: n }, (_, k) => a.map((v, j) => v + ((b[j] - v) * k) / n));
  });
}

/** A bulb: a little unlit box. */
export const bulb = (x, y, z, col, s = 0.16) => box(s, s, s, x, y - s / 2, z, col);

/**
 * A festoon: a sagging wire between two points with bulbs along it. Returns `{ wire, bulbs }`
 * (wire parts for the solid mesh, bulb parts for the glow).
 */
export function festoon(a, b, sag, cols, { pitch = 0.6, size = 0.15, wireCol = c('iron') } = {}) {
  const n = Math.max(3, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) / pitch));
  const at = (t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t - sag * 4 * t * (1 - t), a[2] + (b[2] - a[2]) * t];
  const wire = [];
  const bulbs = [];
  const cuts = Math.min(n, 6);
  for (let i = 0; i < cuts; i++) wire.push(beam(at(i / cuts), at((i + 1) / cuts), 0.025, wireCol, 3));
  for (let i = 1; i < n; i++) {
    const [x, y, z] = at(i / n);
    bulbs.push(bulb(x, y - 0.06, z, cols[i % cols.length], size));
  }
  return { wire, bulbs };
}

/** A palm-ish tree at block-local (u, v): the one tree (`treeParts`), grown leggy. */
export function palm(B, u, v, rng, height = rng.range(4.6, 6.2)) {
  // Planted at its world position so its crown is recorded where it stands (the leaf cards read
  // `plantedCrowns()`), then brought back to block-local like every other part.
  // Shorter than asked and mostly trunk: the crown is a fixed share of the height (`treeShape`), and
  // at a park tree's size it is a broccoli that buries whatever it stands in front of.
  const parts = treeParts(B.cx + u, B.cz + v, rng, { height: height * 0.8, trunk: 0.72, canopy: c('palmFrond') });
  for (const p of parts) p.translate(-B.cx, 0, -B.cz);
  return parts;
}

// --- Assembly ---------------------------------------------------------------------------------------

const merged = (parts, material, name) => {
  const mesh = new THREE.Mesh(mergeGeometries(fillMat(parts), false), material);
  parts.forEach((p) => p.dispose());
  mesh.name = name;
  return mesh;
};

/** A solid mover mesh from block-local or pivot-local parts (no entrance stamp: it has a transform). */
export const solidMesh = (parts, name) => {
  const mesh = merged(parts, patchProc(propMaterial({ smooth: true })), name);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
};

/**
 * Many copies of one solid part, each with a matrix of its own (gondolas, horses, coaster cars).
 * `frustumCulled = false`: three latches an instanced mesh's bounding sphere on the first frame
 * and never again, so one that moves drives out of it (CLAUDE.md).
 */
export function instanced(parts, count, name) {
  const mesh = new THREE.InstancedMesh(mergeGeometries(fillMat(parts), false), patchProc(propMaterial({ smooth: true })), count);
  parts.forEach((p) => p.dispose());
  mesh.name = name;
  mesh.frustumCulled = false;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/** A curved wall: part of a cylinder's side (or a frustum's), facing out, or in with `inward`. */
export function arcWall(r0, r1, y0, y1, a0, da, col, inward = false) {
  // Facing in is the mirror image of facing out: build the sector at the mirrored angle and mirror
  // it back across x, which lands it in place with its winding reversed. Three winds the cylinder.
  const geo = new THREE.CylinderGeometry(r0, r1, y1 - y0, 2, 1, true, inward ? -a0 - da : a0, da);
  if (inward) geo.scale(-1, 1, 1);
  geo.translate(0, (y0 + y1) / 2, 0);
  return soft(bakeColor(geo, col), 30);
}

/** An unlit mover mesh. */
export const glowMesh = (parts, name) => merged(parts, unlitMaterial({ vertexColors: true }), name);

/**
 * Turn a builder's block-local parts into the landmark contract.
 *
 *   parts    solid geometry, merged into one smooth-shaded mesh
 *   glow     unlit geometry, merged into one mesh the bloom picks up
 *   chase    unlit bulb geometry; split across CHASE_PHASES meshes with one dark at a time
 *   movers   Object3Ds in block-local space (each with a transform of its own), hung under one pivot
 *   lit      which of the movers' meshes glow
 *   update   the builder's own per-frame work
 *   anchors  block-local `{ name: { u, v, ... } }` for gameplay; returned in world x/z
 */
const CHASE_PHASES = 3;
const CHASE_STEP = 0.14;
export function assemble(block, name, { parts, glow = [], chase = [], movers = [], lit = [], update = null, anchors = {} }) {
  const { x0, x1, z0, z1, cx, cz } = block.bounds;
  const rand = hash01(cx, cz);
  const place = (geo) => { geo.translate(cx, 0, cz); stampEntry(geo, cx, cz, rand); return geo; };
  const group = new THREE.Group();
  group.name = `${name}-root`;

  parts.forEach(place);
  const shell = solidMesh(parts, name);
  group.add(shell);
  const meshes = [shell];
  const glowing = [];
  if (glow.length) {
    glow.forEach(place);
    const mesh = glowMesh(glow, `${name}-glow`);
    group.add(mesh);
    meshes.push(mesh);
    glowing.push(mesh);
  }
  const phases = [];
  if (chase.length) {
    chase.forEach(place);
    for (let phase = 0; phase < CHASE_PHASES; phase++) {
      const mesh = glowMesh(chase.filter((_, i) => i % CHASE_PHASES === phase).map((g) => g.clone()), `${name}-bulbs-${phase}`);
      group.add(mesh);
      meshes.push(mesh);
      glowing.push(mesh);
      phases.push(mesh);
    }
    chase.forEach((g) => g.dispose());
  }
  let pivot = null;
  if (movers.length) {
    pivot = new THREE.Group();
    pivot.name = `${name}-movers`;
    pivot.position.set(cx, 0, cz);
    pivot.add(...movers);
    group.add(pivot);
  }
  glowing.push(...lit);

  let clock = 0;
  const tick = (dt) => {
    clock += dt;
    if (phases.length) {
      const dark = Math.floor(clock / CHASE_STEP) % CHASE_PHASES;
      phases.forEach((mesh, phase) => { mesh.visible = phase !== dark; });
    }
    update?.(dt, clock);
  };
  tick(0);

  const world = Object.fromEntries(Object.entries(anchors).map(([key, a]) => {
    const one = (p) => ({ ...p, x: cx + p.u, z: cz + p.v });
    return [key, Array.isArray(a) ? a.map(one) : one(a)];
  }));

  return {
    group,
    shell,
    lit: glowing,
    update: (phases.length || update) ? tick : undefined,
    anchors: world,
    meshes,
    entryObjects: pivot ? [{ object: pivot, x: cx, z: cz, rand }] : [],
    entry: { x: cx, z: cz, rand },
    entrySite: { x: cx, z: cz, r: Math.max(x1 - x0, z1 - z0) / 2, rand },
  };
}

/** What a piece's `glow` hands the bloom. */
export const litPairs = (built) => built.lit.map((mesh) => [mesh, 'window']);

/** Half a block, for builders laying things out from the centre. */
export const halfOf = (block) => ({
  hx: (block.bounds.x1 - block.bounds.x0) / 2, hz: (block.bounds.z1 - block.bounds.z0) / 2,
  cx: block.bounds.cx, cz: block.bounds.cz,
});
