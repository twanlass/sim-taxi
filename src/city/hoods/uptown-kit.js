import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { hash01, propMaterial, stampEntry, unlitMaterial } from '../../util/geo.js';
import { color } from '../../palette.js';
import { LOT_Y, wordParts } from '../roadside.js';
import { MAT, fillMat, patchProc, stampMat } from '../procmat.js';
import { treeParts } from '../props.js';
import { patchPondWater } from '../riverwater.js';
import { COLORS } from './uptown.colors.js';

// What every Uptown piece is built with (city/hoods/uptown.js): the colour lookup, a handful of
// primitives in **block-local** coordinates, and `makeKit`, which collects them and turns them into
// the two or three meshes a piece is allowed (README.md: one solid mesh and one glow mesh is ideal).
//
// Local means: x and z from the block's centre, y from the lot (`LOT_Y`, the level just over the
// pavement). A block is 13.5 across, so a piece is drawn inside ±6.75. `kit.add` moves a part to
// the world; nothing else has to know where the block is.
//
// **Normals are the geometry's own.** `bakeColor` (util/geo.js) recomputes them per face, which is
// what the city wants for a box and wrong for a column: a cylinder comes out as a stack of flats.
// `paint` here keeps what three built, so a round thing is round under the smooth material every
// shell is drawn with, and a box still has its six hard faces.

/** A colour of this hood by name. Throws on a name uptown.colors.js does not have. */
export const c = (name) => { if (!COLORS[name]) throw new Error(`uptown colour "${name}"`); return COLORS[name]; };

/** Colour a geometry per vertex, keeping its normals. */
export function paint(geometry, col) {
  const geo = geometry.index ? geometry.toNonIndexed() : geometry;
  for (const name of Object.keys(geo.attributes)) {
    if (name !== 'position' && name !== 'normal') geo.deleteAttribute(name);
  }
  const k = col instanceof THREE.Color ? col : new THREE.Color(col);
  const n = geo.attributes.position.count;
  const data = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) data.set([k.r, k.g, k.b], i * 3);
  geo.setAttribute('color', new THREE.BufferAttribute(data, 3));
  return geo;
}

// --- Primitives, local ---------------------------------------------------------------------------

/** A box between two corners. */
export function bx(x0, x1, y0, y1, z0, z1, col) {
  const geo = new THREE.BoxGeometry(Math.abs(x1 - x0), Math.abs(y1 - y0), Math.abs(z1 - z0));
  geo.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  return paint(geo, col);
}

/** A box standing `depth` proud of a face: 'z' spans u in x at z = at, 'x' spans u in z at x = at. */
export function fb(face, at, depth, u0, u1, y0, y1, col) {
  return face === 'x' ? bx(at, at + depth, y0, y1, u0, u1, col) : bx(u0, u1, y0, y1, at, at + depth, col);
}

/**
 * A box whose top is drawn in by `inX`/`inZ` a side: a mansard, a hipped roof, a plinth's batter.
 * A box with its top four corners moved, so three's winding stands; flat normals, since its
 * edges are meant to be hard.
 */
export function taper(x0, x1, y0, y1, z0, z1, inX, inZ, col) {
  const geo = new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0).toNonIndexed();
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    if (pos.getY(i) <= 0) continue;
    pos.setX(i, pos.getX(i) - Math.sign(pos.getX(i)) * Math.min(inX, (x1 - x0) / 2));
    pos.setZ(i, pos.getZ(i) - Math.sign(pos.getZ(i)) * Math.min(inZ, (z1 - z0) / 2));
  }
  geo.computeVertexNormals();
  geo.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  return paint(geo, col);
}

/** An upright cylinder (or a cone, with `top`), from y0 to y1. */
export function cyl(x, z, y0, y1, r, col, { top = r, seg = 14, open = false } = {}) {
  const geo = new THREE.CylinderGeometry(top, r, y1 - y0, seg, 1, open);
  geo.translate(x, (y0 + y1) / 2, z);
  return paint(geo, col);
}

/** A lying cylinder between two points on one axis ('x' or 'z'). */
export function rod(axis, a0, a1, y, other, r, col, seg = 8) {
  const geo = new THREE.CylinderGeometry(r, r, Math.abs(a1 - a0), seg);
  if (axis === 'x') { geo.rotateZ(Math.PI / 2); geo.translate((a0 + a1) / 2, y, other); }
  else { geo.rotateX(Math.PI / 2); geo.translate(other, y, (a0 + a1) / 2); }
  return paint(geo, col);
}

export function ball(x, y, z, r, col, { sy = 1, seg = 12 } = {}) {
  const geo = new THREE.SphereGeometry(r, seg, Math.max(6, Math.round(seg * 0.7)));
  geo.scale(1, sy, 1);
  geo.translate(x, y, z);
  return paint(geo, col);
}

/** The top half of a sphere, `h` tall, sitting on y. */
export function dome(x, y, z, r, h, col, seg = 16) {
  const geo = new THREE.SphereGeometry(r, seg, 7, 0, Math.PI * 2, 0, Math.PI / 2);
  geo.scale(1, h / r, 1);
  geo.translate(x, y, z);
  return paint(geo, col);
}

/**
 * A prism: the outline `pts` ([u, y] pairs) pushed along the other axis. `along: 'z'` draws the
 * outline in x/y and runs it from z = a0 to a1 (a gable whose ridge runs along z); `along: 'x'`
 * draws it in z/y and runs it along x. three winds it (`ExtrudeGeometry` sorts a clockwise outline
 * itself), which is the point of going through it: no hand-wound triangle in this kit.
 */
export function prism(along, pts, a0, a1, col) {
  // Turning the extrusion onto x maps the outline's own axis to −z, so it is drawn mirrored.
  const flip = along === 'x' ? -1 : 1;
  const shape = new THREE.Shape(pts.map(([u, y]) => new THREE.Vector2(u * flip, y)));
  const geo = new THREE.ExtrudeGeometry(shape, { depth: Math.abs(a1 - a0), bevelEnabled: false, curveSegments: 10 });
  if (along === 'x') { geo.rotateY(Math.PI / 2); geo.translate(Math.min(a0, a1), 0, 0); }
  else geo.translate(0, 0, Math.min(a0, a1));
  return paint(geo, col);
}

/** The outline of an arch: a rectangle `w` wide with a half round on top, its foot at y. */
export function archPts(u, y, w, h, seg = 8) {
  const r = w / 2;
  const pts = [[u - r, y], [u + r, y], [u + r, y + h - r]];
  for (let i = 1; i < seg; i++) {
    const a = (i / seg) * Math.PI;
    pts.push([u + Math.cos(a) * r, y + h - r + Math.sin(a) * r]);
  }
  pts.push([u - r, y + h - r]);
  return pts;
}

/** A flat pane on a face: 'z' faces +Z at z = at and spans u in x; 'x' faces +X and spans u in z. */
export function pane(face, at, u0, u1, y0, y1, col) {
  const geo = new THREE.PlaneGeometry(Math.abs(u1 - u0), y1 - y0);
  if (face === 'x') { geo.rotateY(Math.PI / 2); geo.translate(at, (y0 + y1) / 2, (u0 + u1) / 2); }
  else geo.translate((u0 + u1) / 2, (y0 + y1) / 2, at);
  return paint(geo, col);
}

/** A flat arch-topped pane on a face (an arched window or doorway). */
export function archPane(face, at, u, y, w, h, col) {
  const shape = new THREE.Shape(archPts(0, 0, w, h).map(([a, b]) => new THREE.Vector2(a, b)));
  const geo = new THREE.ShapeGeometry(shape, 8);
  if (face === 'x') { geo.rotateY(Math.PI / 2); geo.translate(at, y, u); }
  else geo.translate(u, y, at);
  return paint(geo, col);
}

/** A flat disc lying on the ground at y, facing up. */
export function floorDisc(x, y, z, r, col, seg = 28) {
  const geo = new THREE.CircleGeometry(r, seg);
  geo.rotateX(-Math.PI / 2);
  geo.translate(x, y, z);
  return paint(geo, col);
}

/** A flat ring lying at y, facing up. */
export function floorRing(x, y, z, r0, r1, col, seg = 28) {
  const geo = new THREE.RingGeometry(r0, r1, seg);
  geo.rotateX(-Math.PI / 2);
  geo.translate(x, y, z);
  return paint(geo, col);
}

/** A word in the pixel face on a +Z or +X face, centred on (u, y), `depth` proud of `at`. */
export function word(face, text, at, u, y, pixel, col, depth = 0.1) {
  const parts = wordParts(text, depth, col, pixel);
  for (const g of parts) {
    if (face === 'x') { g.rotateY(Math.PI / 2); g.translate(at, y, u); }
    else g.translate(u, y, at);
  }
  return parts;
}

/** How wide `text` comes out at `pixel` (roadside.js glyphs are 3 to 5 wide, one apart). */
export function wordWidth(text, pixel) {
  const wide = { W: 5, M: 5, T: 3, I: 3 };
  return ([...text].reduce((n, ch) => n + (wide[ch] ?? 4) + 1, -1)) * pixel;
}

/**
 * An awning on a face: a sloped sheet in stripes running down the fall, and a valance hanging off
 * its front edge. `u0..u1` along the face, `y` where it meets the wall, `out` how far it reaches,
 * `drop` how far it falls on the way.
 */
export function awning(face, at, u0, u1, y, out, drop, cols, { stripe = 0.45, valance = 0.22 } = {}) {
  const parts = [];
  const n = Math.max(1, Math.round((u1 - u0) / stripe));
  const w = (u1 - u0) / n;
  const len = Math.hypot(out, drop);
  const tilt = Math.atan2(drop, out);
  for (let i = 0; i < n; i++) {
    const col = cols[i % cols.length];
    const u = u0 + (i + 0.5) * w;
    const sheet = face === 'x' ? new THREE.BoxGeometry(len, 0.07, w) : new THREE.BoxGeometry(w, 0.07, len);
    if (face === 'x') { sheet.rotateZ(-tilt); sheet.translate(at + out / 2, y - drop / 2, u); }
    else { sheet.rotateX(tilt); sheet.translate(u, y - drop / 2, at + out / 2); }
    parts.push(paint(sheet, col));
    if (valance > 0) {
      parts.push(face === 'x'
        ? bx(at + out - 0.03, at + out + 0.03, y - drop - valance, y - drop + 0.02, u - w / 2, u + w / 2, col)
        : bx(u - w / 2, u + w / 2, y - drop - valance, y - drop + 0.02, at + out - 0.03, at + out + 0.03, col));
    }
  }
  return parts;
}

/**
 * A grid of windows on a face: `cols` panes between u0 and u1, `rows` of them from y0 up.
 * Returns `{ dark, lit, trim }`: the unlit panes, the ones with a lamp on behind them (for the glow
 * mesh), and sills/heads. Which are lit is the rng's.
 */
export function windowGrid(face, at, u0, u1, y0, rows, rng, {
  cols = 3, w = 0.7, h = 1.1, pitch = 1.7, lit = 0.22, glass = c('glassDark'), glow = c('glowWindow'),
  sill = null, arch = false, proud = 0.03,
} = {}) {
  const out = { dark: [], lit: [], trim: [] };
  const step = (u1 - u0) / cols;
  for (let r = 0; r < rows; r++) {
    for (let i = 0; i < cols; i++) {
      const u = u0 + (i + 0.5) * step;
      const y = y0 + r * pitch;
      const on = rng.chance(lit);
      const col = on ? glow : glass;
      const g = arch ? archPane(face, at + proud, u, y, w, h, col) : pane(face, at + proud, u - w / 2, u + w / 2, y, y + h, col);
      (on ? out.lit : out.dark).push(g);
      if (sill) {
        out.trim.push(face === 'x'
          ? bx(at, at + 0.12, y - 0.1, y, u - w / 2 - 0.08, u + w / 2 + 0.08, sill)
          : bx(u - w / 2 - 0.08, u + w / 2 + 0.08, y - 0.1, y, at, at + 0.12, sill));
      }
    }
  }
  return out;
}

/** A person standing still: 1.7 tall, coat, head and hat. A handful of boxes, for scale and life. */
export function figure(x, z, y, { coat, legs = c('trouser'), skin = c('skin'), hat = null, face = 'z' }) {
  const parts = [
    bx(x - 0.2, x + 0.2, y, y + 0.75, z - 0.14, z + 0.14, legs),
    bx(x - 0.27, x + 0.27, y + 0.75, y + 1.4, z - 0.18, z + 0.18, coat),
    bx(x - 0.15, x + 0.15, y + 1.4, y + 1.7, z - 0.15, z + 0.15, skin),
  ];
  if (hat) {
    parts.push(bx(x - 0.2, x + 0.2, y + 1.7, y + 1.75, z - 0.2, z + 0.2, hat));
    parts.push(bx(x - 0.14, x + 0.14, y + 1.75, y + 1.98, z - 0.14, z + 0.14, hat));
  }
  // An arm raised to hail, on the side the camera sees.
  if (face === 'x') parts.push(bx(x - 0.08, x + 0.08, y + 0.8, y + 1.38, z + 0.2, z + 0.34, coat));
  else parts.push(bx(x + 0.27, x + 0.41, y + 0.8, y + 1.38, z - 0.08, z + 0.08, coat));
  return parts;
}

/** A globe street lamp: `{ post, globe }`, the globe for the glow mesh. */
export function globeLamp(x, z, y, { h = 2.3, r = 0.24, twin = false, axis = 'x' } = {}) {
  const post = [
    cyl(x, z, y, y + 0.25, 0.14, c('iron'), { top: 0.09, seg: 8 }),
    cyl(x, z, y + 0.25, y + h, 0.055, c('iron'), { seg: 6 }),
  ];
  const globe = [];
  if (twin) {
    const d = 0.42;
    post.push(axis === 'x' ? bx(x - d, x + d, y + h - 0.2, y + h - 0.12, z - 0.04, z + 0.04, c('iron'))
      : bx(x - 0.04, x + 0.04, y + h - 0.2, y + h - 0.12, z - d, z + d, c('iron')));
    for (const s of [-1, 1]) {
      globe.push(axis === 'x' ? ball(x + s * d, y + h + 0.06, z, r * 0.85, c('glowWhite'), { seg: 8 })
        : ball(x, y + h + 0.06, z + s * d, r * 0.85, c('glowWhite'), { seg: 8 }));
    }
  } else {
    globe.push(ball(x, y + h + r * 0.8, z, r, c('glowWhite'), { seg: 8 }));
  }
  return { post, globe };
}

/** A hedge: a box of leaves with a darker foot, so a long one is not one flat green. */
export function hedge(x0, x1, y0, h, z0, z1, col = c('hedge')) {
  const g = bx(x0, x1, y0, y0 + h, z0, z1, col);
  g.userData.mat = { side: MAT.FOLIAGE, top: MAT.FOLIAGE };
  return g;
}

/** A clipped ball or cone of box: topiary. A shrub, not a tree (trees are `kit.tree`). */
export function topiary(x, z, y, kind, size = 1) {
  const parts = [cyl(x, z, y, y + 0.35 * size, 0.07, c('bronze'), { seg: 6 })];
  const leaf = (g) => { g.userData.mat = { side: MAT.FOLIAGE, top: MAT.FOLIAGE }; return g; };
  if (kind === 'cone') {
    parts.push(leaf(cyl(x, z, y + 0.2 * size, y + 2.0 * size, 0.55 * size, c('topiary'), { top: 0.04, seg: 10 })));
  } else if (kind === 'tiers') {
    parts.push(leaf(ball(x, y + 0.75 * size, z, 0.55 * size, c('topiary'), { seg: 10 })));
    parts.push(leaf(ball(x, y + 1.5 * size, z, 0.4 * size, c('topiary'), { seg: 10 })));
    parts.push(leaf(ball(x, y + 2.05 * size, z, 0.26 * size, c('topiary'), { seg: 8 })));
  } else {
    parts.push(leaf(ball(x, y + 0.85 * size, z, 0.6 * size, c('topiary'), { seg: 10 })));
  }
  return parts;
}

/** A planter box with soil in it; plant something at (x, z) on `top`. */
export function planter(x, z, y, w = 0.9, h = 0.45, col = c('planter')) {
  return [
    bx(x - w / 2, x + w / 2, y, y + h, z - w / 2, z + w / 2, col),
    bx(x - w / 2 + 0.08, x + w / 2 - 0.08, y + h, y + h + 0.03, z - w / 2 + 0.08, z + w / 2 - 0.08, c('soil')),
  ];
}

/**
 * A low sports car, nose along +x, sitting on y at the origin: for the showroom's turntable and its
 * ramp. Its own geometry rather than the fleet's, which is a paint-shader body with wheels hung on
 * it; this one merges into whatever carries it.
 */
export function showCar(col) {
  const parts = [
    bx(-1.7, 1.7, 0.22, 0.62, -0.75, 0.75, col),
    bx(-1.75, -1.2, 0.3, 0.7, -0.72, 0.72, col),
    bx(-0.75, 0.55, 0.62, 1.0, -0.62, 0.62, c('carGlass')),
    bx(-0.6, 0.4, 1.0, 1.05, -0.58, 0.58, col),
    bx(1.68, 1.74, 0.36, 0.5, -0.6, -0.3, c('glowWhite')),
    bx(1.68, 1.74, 0.36, 0.5, 0.3, 0.6, c('glowWhite')),
    bx(-1.78, -1.74, 0.46, 0.58, -0.66, 0.66, c('glowRed')),
  ];
  for (const sx of [-1.08, 1.1]) {
    for (const sz of [-0.7, 0.7]) {
      const w = new THREE.CylinderGeometry(0.3, 0.3, 0.2, 10);
      w.rotateX(Math.PI / 2);
      w.translate(sx, 0.3, sz);
      parts.push(paint(w, c('tyre')));
    }
  }
  return parts;
}

// --- The kit: what collects a piece's parts and meshes them --------------------------------------

const MATS = {
  ashlar: { side: MAT.ASHLAR },
  brick: { side: MAT.BRICK },
  stucco: { side: MAT.STUCCO },
  concrete: { side: MAT.CONCRETE },
  panel: { side: MAT.PANEL },
  paving: { top: MAT.PAVING },
  lawn: { top: MAT.LAWN },
  roof: { top: MAT.ROOF },
  seam: { top: MAT.SEAM, side: MAT.SEAM },
  asphalt: { top: MAT.ASPHALT },
};

export function makeKit(block, rng, name) {
  const { cx, cz, x0, x1, z0, z1 } = block.bounds;
  const solid = [];
  const lit = [];
  const sheet = [];
  const extras = [];       // meshes of their own: water, movers' pivots
  const updaters = [];
  const flat = (list) => list.flat(Infinity).filter(Boolean);
  const place = (g) => g.translate(cx, LOT_Y, cz);
  const stamp = (g, mat) => {
    const m = mat ?? g.userData.mat;
    if (m) stampMat(g, { top: m.top ?? MAT.NONE, side: m.side ?? MAT.NONE, scale: m.scale ?? 1, x: cx, z: cz });
    return g;
  };

  const kit = {
    cx, cz, rng, hx: (x1 - x0) / 2, hz: (z1 - z0) / 2, base: LOT_Y,
    /** Solid parts. */
    add(...parts) { for (const g of flat(parts)) solid.push(stamp(place(g))); return kit; },
    /** Solid parts wearing one of the procedural materials (`MATS`): 'ashlar', 'brick', ... */
    addM(mat, ...parts) { for (const g of flat(parts)) solid.push(stamp(place(g), MATS[mat])); return kit; },
    /** Lit parts: the glow mesh. */
    lit(...parts) { for (const g of flat(parts)) lit.push(place(g)); return kit; },
    /** See-through glass: one transparent mesh. */
    sheet(...parts) { for (const g of flat(parts)) sheet.push(place(g)); return kit; },
    /** A window grid's three lists, each to where it goes. */
    windows(grid) { kit.add(grid.dark, grid.trim); kit.lit(grid.lit); return kit; },
    /**
     * A tree: the city's own (`treeParts`), at a local (x, z), its foot lifted to local `y` (a
     * planter's rim, a roof garden). The crowns it records for the leaf cards are lifted with it.
     */
    tree(x, z, { y = 0, height = 2.6, trunk = 0.42 } = {}) {
      const crowns = [];
      const parts = treeParts(cx + x, cz + z, rng, { height, trunk, crowns });
      // treeParts stands on the kerb (KERB_H); the lot is 0.03 over it.
      const lift = y + 0.03;
      for (const g of parts) { g.translate(0, lift, 0); solid.push(g); }
      for (const lobe of crowns) lobe.y += lift;
      return kit;
    },
    /**
     * A round sheet of water at local (x, z), `r` across, at local y: the shared water shader, on a
     * mesh of its own (city/riverwater.js `patchPondWater`, given a pond with no lobes or shore).
     */
    water(x, z, y, r) {
      const geo = new THREE.CircleGeometry(r, 28);
      geo.rotateX(-Math.PI / 2);
      geo.translate(cx + x, LOT_Y + y, cz + z);
      const still = { x: cx + x, z: cz + z, r, bank: 0, lobes: [{ amp: 0, phase: 0 }, { amp: 0, phase: 0 }] };
      const mesh = new THREE.Mesh(paint(geo, color('pondWater')), patchPondWater(propMaterial({ ao: false }), still));
      mesh.name = `${name}-water`;
      mesh.receiveShadow = true;
      extras.push(mesh);
      return mesh;
    },
    /**
     * A moving thing: its parts are built round the local origin and the mesh is given a transform
     * of its own at local (x, y, z), which is what city/hoods/index.js reads as "a mover".
     */
    mover(parts, x, y, z, { glow = false, tag = 'mover' } = {}) {
      const list = flat(parts);
      const geo = mergeGeometries(glow ? list : fillMat(list), false);
      list.forEach((g) => g.dispose());
      const mesh = new THREE.Mesh(geo, glow ? unlitMaterial({ vertexColors: true }) : patchProc(propMaterial({ smooth: true })));
      mesh.position.set(cx + x, LOT_Y + y, cz + z);
      mesh.name = `${name}-${tag}`;
      mesh.castShadow = !glow;
      mesh.receiveShadow = !glow;
      extras.push(mesh);
      if (glow) kit.glowMeshes.push(mesh);
      return mesh;
    },
    /** Something of the caller's own (an InstancedMesh, a pivot group). */
    extra(object) { extras.push(object); return object; },
    onUpdate(fn) { updaters.push(fn); return kit; },
    glowMeshes: [],
    /** World position of a local point, for anchors. */
    at: (x, z) => ({ x: cx + x, z: cz + z }),

    finish(anchors = {}) {
      const rand = hash01(cx, cz);
      const group = new THREE.Group();
      group.name = `${name}-root`;
      const build = (list, material, tag) => {
        if (!list.length) return null;
        for (const g of list) stampEntry(g, cx, cz, rand);
        const mesh = new THREE.Mesh(mergeGeometries(list, false), material);
        list.forEach((g) => g.dispose());
        mesh.name = tag ? `${name}-${tag}` : name;
        group.add(mesh);
        return mesh;
      };
      const shell = build(fillMat(solid), patchProc(propMaterial({ smooth: true })), '');
      if (shell) { shell.castShadow = true; shell.receiveShadow = true; }
      const glow = build(lit, unlitMaterial({ vertexColors: true }), 'glow');
      if (glow) kit.glowMeshes.unshift(glow);
      // Glass you see through: transparent, so out of the AO lookup (CLAUDE.md, a transparent
      // propMaterial receives occlusion it can never cast) and writing no depth.
      let glass = null;
      if (sheet.length) {
        const material = propMaterial({ ao: false });
        material.transparent = true;
        material.opacity = 0.34;
        material.depthWrite = false;
        glass = build(sheet, material, 'glass');
      }
      for (const object of extras) group.add(object);
      const update = updaters.length ? (dt) => { for (const fn of updaters) fn(dt); } : undefined;
      update?.(0);
      return { group, shell, glow, glass, glowMeshes: kit.glowMeshes, update, anchors };
    },
  };
  return kit;
}

/** What a piece's `glow` entry answers: every lit mesh, as window light. */
export const glowOf = (built) => built.glowMeshes.map((mesh) => [mesh, 'window']);
