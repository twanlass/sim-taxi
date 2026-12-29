import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { GARAGE_ROOM as C, PALETTE } from '../palette.js';
import { FINISH, bakeColor, propMaterial, setFinish, softenNormals, unlitMaterial } from '../util/geo.js';
import { SIGN_GLYPHS } from './signglyphs.js';

/**
 * The inside of the garage: a stage of two walls and a floor with the lift in the middle of it, in the
 * city's own materials (docs/gameplay.md, "The garage shop"). game/garageroom.js puts it in the scene
 * and runs it.
 *
 * **It is part of the city's scene, high over the island,** where it was a page of its own with its own
 * renderer: sharing the scene is what makes it open at once (no programs of its own to build), look like
 * the game, and come across to the native app through the same bake as everything else
 * (tools/kit.mjs finds it by the names here).
 *
 * **No ceiling, no front, no right-hand wall.** The game's sun lights it, and nothing here has a light
 * of its own: the dark corners, the daylight under the door and the neon's wash on the wall are painted
 * into the vertices (`lampAt`, `spill`), since a light more or less rebuilds every lit program in the
 * city (CLAUDE.md, "A light under a hidden group").
 *
 * Local units are the world's, the floor at y = 0 and the lift's middle at the origin.
 */

export const ROOM = Object.freeze({
  /** The back wall's middle, the left wall's middle, and how far the floor runs. */
  back: -6, left: -8, right: 24, front: 22,
  /** The door in the back wall: its middle, its width, how far it stands open. */
  doorX: -0.5, doorW: 5.4, doorGap: 0.52,
  /** Hazard ring round the lift. */
  ringIn: 3.05, ringOut: 3.4,
});
/** The one direction it is looked at from: Tyler's framing on the page, a low three-quarter view from the front right. */
export const ROOM_VIEW = Object.freeze(new THREE.Vector3(0.4872, 0.225, 0.8438).normalize());
const D = ROOM.back;
const L = ROOM.left;
const BACK = D + 0.2;     // the back wall's face
const SIDE = L + 0.2;     // the left wall's
const REACH = 3.3;        // the height the wrench board hangs at
const WALL_TOP = 9;

/** Collects parts, each placed through this bench's own frame, in lists shared with every sub-bench. */
export function bench(lists = { matte: [], metal: [] }, frame = new THREE.Matrix4()) {
  const put = (geo, hex, x, y, z, { turn = null, finish = null, soft = 0, scale = null } = {}) => {
    const g = bakeColor(geo, hex);
    if (soft) softenNormals(g, soft);
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(x, y, z),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(...(turn ?? [0, 0, 0]))),
      new THREE.Vector3(...(scale ?? [1, 1, 1])),
    );
    g.applyMatrix4(m.premultiply(frame));
    if (finish === null) lists.matte.push(g);
    else lists.metal.push(setFinish(g, finish));
    return g;
  };
  return {
    lists,
    put,
    box: (w, h, d, hex, x, y, z, o) => put(new THREE.BoxGeometry(w, h, d), hex, x, y, z, o),
    /** A box with rolled edges, for sheet metal. */
    panel(w, h, d, r, hex, x, y, z, o) {
      const g = new RoundedBoxGeometry(w, h, d, 2, r);
      return put(g, hex, x, y, z, { soft: 50, ...o });
    },
    cyl: (r, h, hex, x, y, z, { r2 = r, sides = 20, ...o } = {}) =>
      put(new THREE.CylinderGeometry(r, r2, h, sides), hex, x, y, z, { soft: 40, ...o }),
    ball: (r, hex, x, y, z, o) => put(new THREE.SphereGeometry(r, 14, 10), hex, x, y, z, { soft: 60, ...o }),
    ring: (r, tube, hex, x, y, z, { arc = Math.PI * 2, ...o } = {}) =>
      put(new THREE.TorusGeometry(r, tube, 6, Math.max(8, Math.round(arc * 5)), arc), hex, x, y, z, { soft: 60, ...o }),
    /** A bar from one point to another. */
    bar(a, b, w, hex, o) {
      const A = new THREE.Vector3(...a);
      const B = new THREE.Vector3(...b);
      const g = new THREE.BoxGeometry(w, w, A.distanceTo(B));
      g.applyMatrix4(new THREE.Matrix4().lookAt(B, A, new THREE.Vector3(0, 1, 0.001)));
      const mid = A.lerp(B, 0.5);
      return put(g, hex, mid.x, mid.y, mid.z, o);
    },
    at: (x, y, z, turn = [0, 0, 0], k = 1) => bench(lists, frame.clone().multiply(new THREE.Matrix4().compose(
      new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(...turn)), new THREE.Vector3(k, k, k),
    ))),
  };
}

const outline = (pts) => pts.map(([x, y]) => new THREE.Vector2(x, y));

/** `text` as a flat face, its middle at the origin, `cap` tall and squeezed to `max` wide. */
function lettering(text, cap, max = Infinity) {
  const gap = 0.13;
  const space = 0.34;
  const wide = [...text].reduce((w, ch) => w + (ch === ' ' ? space : SIGN_GLYPHS[ch].w) + gap, -gap);
  const sx = Math.min(cap, max / wide);
  const out = [];
  let pen = -wide / 2;
  for (const ch of text) {
    if (ch === ' ') { pen += space + gap; continue; }
    const { w, contours } = SIGN_GLYPHS[ch];
    const [outer, ...holes] = contours.map(outline);
    // Whichever way the font runs, the outline goes round one way and its holes the other.
    if (THREE.ShapeUtils.area(outer) < 0) outer.reverse();
    for (const h of holes) if (THREE.ShapeUtils.area(h) > 0) h.reverse();
    const all = [...outer, ...holes.flat()];
    for (const tri of THREE.ShapeUtils.triangulateShape(outer, holes)) {
      for (const i of tri) out.push((pen + all[i].x) * sx, (all[i].y - 0.5) * cap, 0);
    }
    pen += w + gap;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(out, 3));
  return g;
}

/** A flat face with rounded corners. */
function card(w, h, r = 0) {
  const s = new THREE.Shape();
  const x = w / 2;
  const y = h / 2;
  s.moveTo(-x + r, -y);
  s.lineTo(x - r, -y); s.quadraticCurveTo(x, -y, x, -y + r);
  s.lineTo(x, y - r); s.quadraticCurveTo(x, y, x - r, y);
  s.lineTo(-x + r, y); s.quadraticCurveTo(-x, y, -x, y - r);
  s.lineTo(-x, -y + r); s.quadraticCurveTo(-x, -y, -x + r, -y);
  return new THREE.ShapeGeometry(s, 3);
}

/**
 * The spotlight over the lift: where it points, how wide it lands, how soft its edge is, and the room
 * outside it (`spill` is what bounces off the floor and fades over `pool`, `dark` what is left in the
 * corners). `top` is how high the lamp hangs, out of frame.
 *
 * Painted, like every light in here. The sun does the shading and the shadow, from nearly overhead so
 * that it agrees with the lamp; this is where that light is let through.
 */
const SPOT = { x: 0, z: 0.2, radius: 5, soft: 1.05, spill: 0.15, pool: 7.3, dark: 0.03, top: 13 };
/** How much of the beam itself shows in the air. */
const BEAM = 0.13;
/** How lit the room is here, 0 to 1. */
export function lampAt(x, y, z) {
  const { radius, soft, spill, pool, dark, top } = SPOT;
  const r = Math.hypot(x - SPOT.x, z - SPOT.z);
  const reach = radius * Math.max(0, 1 - y / top);
  const inside = THREE.MathUtils.smoothstep(reach - r, -soft / 2 - 1e-3, soft / 2 + 1e-3);
  const round = spill * Math.exp(-((Math.hypot(r, Math.max(0, y - 2) * 1.5) / pool) ** 2));
  return Math.max(inside, dark + (1 - dark) * round);
}
function dim(geo) {
  const p = geo.attributes.position;
  const c = geo.attributes.color;
  for (let i = 0; i < p.count; i++) {
    const k = lampAt(p.getX(i), p.getY(i), p.getZ(i));
    c.setXYZ(i, c.getX(i) * k, c.getY(i) * k, c.getZ(i) * (k + (1 - k) * 0.06));
  }
  return geo;
}

// --- floor and walls ----------------------------------------------------------------------------

/**
 * The floor, in rings round the spotlight rather than a grid, so that its edge is a clean circle
 * however hard it is set: the light is painted in the vertices, and a grid drew it in steps. It runs
 * on under the walls, and a long way toward the camera for an upright phone.
 */
function floorGeometry() {
  const { radius: R, soft } = SPOT;
  const rings = [0, R * 0.5];
  for (let i = 0; i <= 6; i++) rings.push(R + (i / 6 - 0.5) * (soft + 0.004));
  for (const k of [0.4, 1, 1.8, 2.8, 4, 6, 9, 14, 24, 55]) rings.push(R + soft / 2 + k);
  const N = 96;
  const at = [];
  for (const r of rings) for (let i = 0; i <= N; i++) at.push(Math.sin((i / N) * Math.PI * 2) * Math.max(0, r), 0, Math.cos((i / N) * Math.PI * 2) * Math.max(0, r));
  const index = [];
  for (let k = 1; k < rings.length; k++) for (let i = 0; i < N; i++) {
    const a = (k - 1) * (N + 1) + i;
    const c = k * (N + 1) + i;
    index.push(a, c, c + 1);
    if (k > 1) index.push(a, c + 1, a + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(at, 3));
  g.setIndex(index);
  return g.toNonIndexed();
}

function shell() {
  const b = bench();
  const flat = [-Math.PI / 2, 0, 0];
  const plane = (w, h, sx, sy) => new THREE.PlaneGeometry(w, h, sx, sy);
  const W = ROOM.right - L;
  const H = ROOM.front - D;
  b.put(floorGeometry(), C.floor, SPOT.x, 0, SPOT.z);
  for (let x = -4; x < ROOM.right; x += 4.6) b.put(plane(0.05, H, 1, 90), C.joint, x, 0.006, D + H / 2, { turn: flat });
  for (let z = -2.4; z < ROOM.front; z += 4.6) b.put(plane(W, 0.05, 100, 1), C.joint, L + W / 2, 0.006, z, { turn: flat });

  // Oil: a pool with a wet middle and what it threw round it.
  const blob = (x, z, r, hex, y, seed) => {
    const s = new THREE.Shape();
    for (let i = 0; i < 22; i++) {
      const a = (i / 22) * Math.PI * 2;
      const k = r * (1 + 0.14 * Math.sin(2 * a + seed) + 0.09 * Math.sin(3 * a + seed * 2.3) + 0.06 * Math.sin(5 * a + seed * 4.1));
      s[i ? 'lineTo' : 'moveTo'](Math.cos(a) * k, Math.sin(a) * k * 0.8);
    }
    b.put(new THREE.ShapeGeometry(s), hex, x, y, z, { turn: flat });
  };
  [[-2.6, 3.9, 0.62], [4.2, 2.6, 0.44], [-4.6, 0.7, 0.6], [5.6, -2.2, 0.7], [-3.9, -2.9, 0.4], [0.7, 4.8, 0.3], [7.4, 1.4, 0.5], [2.8, -4, 0.34], [9.5, 5, 0.8], [6, 7, 0.5]]
    .forEach(([x, z, r], i) => {
      blob(x, z, r * 1.25, C.oil, 0.012, i);
      blob(x + 0.04, z + 0.03, r * 0.8, C.oilWet, 0.018, i + 0.4);
      for (let k = 0; k < 4; k++) {
        const a = i * 1.7 + k * 1.9;
        blob(x + Math.cos(a) * r * (1.6 + 0.3 * k), z + Math.sin(a) * r * 1.4, 0.05 + 0.02 * ((i + k) % 3), C.oil, 0.012, k);
      }
    });
  // Where the taxi rolls in: two tyre tracks from the door to the lift.
  for (const s of [-1, 1]) b.put(plane(0.26, 2.7, 1, 6), C.tread, ROOM.doorX + s * 0.8 + 0.12, 0.009, D + 1.75, { turn: [-Math.PI / 2, 0, 0.06] });

  // The hazard ring, painted: leaning stripes in two colours, laid edge to edge.
  const N = 72;
  for (let i = 0; i < N; i++) {
    const a = (i / N) * Math.PI * 2;
    const da = (Math.PI * 2) / N;
    const lean = 0.055;
    const P = (r, t) => [Math.cos(t) * r, 0, Math.sin(t) * r];
    const q = [P(ROOM.ringIn, a), P(ROOM.ringOut, a + lean), P(ROOM.ringOut, a + da + lean), P(ROOM.ringIn, a + da)];
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([...q[0], ...q[2], ...q[1], ...q[0], ...q[3], ...q[2]], 3));
    b.put(g, i % 2 ? C.hazardDark : C.hazard, 0, 0.022, 0);
  }

  // Walls, in columns for the lamp again: yellow to the waist, a course of chequers, dark above.
  const wall = (len, turn, x, z, upper, boards = [[0, len]]) => {
    const w = b.at(x, 0, z, turn);
    const cols = Math.round(len / 1.1);
    w.put(plane(len, 2.6, cols, 2), PALETTE.garageWall, len / 2, 1.3, 0);
    w.put(plane(len, WALL_TOP - 3.4, cols, 4), upper, len / 2, 3.4 + (WALL_TOP - 3.4) / 2, 0);
    for (const [from, to] of boards) w.box(to - from, 0.3, 0.1, C.skirting, (from + to) / 2, 0.15, 0.05);
    for (let i = 0; i * 0.4 < len; i++) for (let j = 0; j < 2; j++) {
      w.put(plane(0.4, 0.4), (i + j) % 2 ? PALETTE.garageCheck : PALETTE.garageWhite, i * 0.4 + 0.2, 2.8 + j * 0.4, 0);
    }
  };
  // The baseboard stops at the door on either side.
  wall(W, [0, 0, 0], L, BACK, C.wall, [[0, ROOM.doorX - ROOM.doorW / 2 - L], [ROOM.doorX + ROOM.doorW / 2 - L, W]]);
  wall(ROOM.front - D, [0, Math.PI / 2, 0], SIDE, ROOM.front, C.wallSide);
  return b;
}

// --- everything that stands in it or hangs on it ------------------------------------------------

function door(b) {
  const { doorX: X, doorW: w, doorGap: gap } = ROOM;
  const H = 4.1;
  const rail = 0.22;
  const n = 8;
  const sh = (H - rail) / n;
  b.box(w, H, 0.06, C.doorBack, X, H / 2 + gap, BACK + 0.04);
  b.box(w - 0.06, rail, 0.16, PALETTE.garageDoorRail, X, gap + rail / 2, BACK + 0.14);
  for (let i = 0; i < n; i++) b.box(w - 0.1, sh - 0.06, 0.1, C.doorSlat, X, gap + rail + (i + 0.5) * sh, BACK + 0.11);
  for (const s of [-1, 1]) {
    const x = X + s * (w / 2 + 0.12);
    b.box(0.3, H + 0.2, 0.5, PALETTE.garageTrim, x, H / 2 + 0.1, BACK + 0.1);
    for (let i = 0; i < 8; i++) b.box(0.31, 0.16, 0.02, i % 2 ? C.hazardDark : C.hazard, x, 0.24 + i * 0.16, BACK + 0.36);
  }
  b.box(w + 0.8, 0.62, 0.75, C.drum, X, H + 0.42, BACK + 0.22);
  b.box(0.34, 0.1, 0.1, C.rubber, X, gap + 0.18, BACK + 0.26);
}

/** One double-ended wrench, `h` long and standing up. */
export function wrench(b, h, hex = C.steel, finish = FINISH.METAL) {
  b.box(0.1, h, 0.06, hex, 0, 0, 0, { finish });
  for (const s of [-1, 1]) b.ring(0.12, 0.05, hex, 0, (s * h) / 2, 0, { arc: s > 0 ? 4.6 : 6.28, turn: [0, 0, 2.4], finish });
}

function wrenchBoard(b) {
  const g = b.at(SIDE + 0.07, REACH + 0.03, -0.55, [0, Math.PI / 2, 0]);
  g.box(2.1, 1.5, 0.1, C.wood, 0, 0, 0);
  for (let i = 0; i < 5; i++) {
    const h = 0.95 - i * 0.08;
    const x = -0.79 + i * 0.395;
    g.cyl(0.022, 0.14, C.steel, x, h / 2 - 0.05, 0.1, { turn: [Math.PI / 2, 0, 0], sides: 8, finish: FINISH.METAL });
    // The painted outline each one hangs over. One peg is empty: that wrench is on the floor.
    g.box(0.17, h + 0.08, 0.01, C.woodDark, x, -0.05, 0.056);
    for (const s of [-1, 1]) g.cyl(0.21, 0.01, C.woodDark, x, -0.05 + (s * h) / 2, 0.056, { turn: [Math.PI / 2, 0, 0] });
    if (i !== 3) wrench(g.at(x, -0.05, 0.13), h);
  }
}

/** Rolled out to the edge of the ring with its drawers open to the taxi: it is being worked out of (Tyler, 2026-12-25). */
const CHEST = [-5.25, 0, -1.95, [0, 1.24, 0]];
function toolChest(b) {
  const g = b.at(...CHEST);
  const paint = { finish: FINISH.PAINT };
  g.panel(2.6, 1.7, 0.9, 0.05, C.red, 0, 1.1, -0.1, paint);
  g.panel(2.7, 0.12, 1.2, 0.04, C.iron, 0, 2, 0, { finish: FINISH.METAL });
  for (const x of [-1.27, 1.27]) g.panel(0.07, 1.7, 0.2, 0.025, C.red, x, 1.1, 0.44, paint);
  g.box(2.46, 1.62, 0.02, C.rubber, 0, 1.1, 0.37);
  [0, 0.5, 0.14, 0.34].forEach((out, i) => {
    const d = g.at(0, 0.5 + i * 0.38, 0.56 + out);
    d.panel(2.44, 0.32, 0.08, 0.03, C.red, 0, 0, 0, paint);
    d.panel(1.6, 0.06, 0.09, 0.025, C.chrome, 0, 0.08, 0.06, { finish: FINISH.CHROME });
    if (!out) return;
    d.box(2.36, 0.03, out + 0.1, C.redDark, 0, -0.13, -(out + 0.1) / 2);
    for (const x of [-1.18, 1.18]) d.box(0.03, 0.24, out + 0.1, C.redDark, x, -0.03, -(out + 0.1) / 2);
    for (let k = 0; k < 6; k++) {
      d.box(0.07, 0.05, Math.max(0.1, out - 0.06), k % 3 ? C.steel : C.hazard, -0.95 + k * 0.37, 0.02 + (k % 2) * 0.05, -out / 2 - 0.02, { turn: [0, ((k % 3) - 1) * 0.22, 0] });
    }
  });
  for (const x of [-1, 1]) for (const z of [0.3, -0.42]) g.cyl(0.18, 0.14, C.rubber, x, 0.18, z, { turn: [Math.PI / 2, 0, 0], sides: 14 });
  g.cyl(0.2, 0.5, C.can, -0.8, 2.31, 0);
  g.cyl(0.21, 0.05, C.steel, -0.8, 2.58, 0);
  g.cyl(0.16, 0.36, PALETTE.garageWhite, -0.3, 2.24, 0.1);
  g.box(0.7, 0.3, 0.4, C.hazard, 0.6, 2.21, 0);
  g.box(0.3, 0.06, 0.1, C.rubber, 0.6, 2.39, 0);
}

/** What the open drawers have lost. */
function floorTools(b) {
  // Between the chest and the lift.
  b = b.at(1.55, 0, 2.1);
  wrench(b.at(-5.35, 0.055, -0.75, [-Math.PI / 2, 0, 0.5]), 0.72);
  let g = b.at(-4.75, 0, -1.75, [0, -0.5, 0]);
  const lie = [0, 0, Math.PI / 2];
  g.cyl(0.026, 0.62, C.steel, 0.3, 0.08, 0, { turn: lie, sides: 8, finish: FINISH.METAL });
  g.cyl(0.085, 0.4, C.red, -0.2, 0.085, 0, { turn: lie, sides: 10 });
  g = b.at(-5.5, 0, -2.45, [0, 1.15, 0]);
  g.cyl(0.05, 0.95, C.handle, 0, 0.09, 0, { turn: lie, sides: 10 });
  g.box(0.15, 0.15, 0.42, C.steel, 0.48, 0.1, 0.03, { finish: FINISH.METAL });
  g.ball(0.085, C.steel, 0.48, 0.1, -0.17, { finish: FINISH.METAL });
  for (const [x, z] of [[-4.95, -0.95], [-4.72, -1.12], [-5.02, -2.35]]) b.cyl(0.07, 0.06, C.steel, x, 0.03, z, { sides: 6, soft: 0, finish: FINISH.METAL });
}

/** The engine hoist, parked against the left wall. */
function hoist(b) {
  const g = b.at(-5.3, 0, 5.75, [0, Math.PI / 2 + 0.1, 0]);
  const wheel = { turn: [Math.PI / 2, 0, 0], sides: 14 };
  for (const s of [-1, 1]) {
    g.bar([-0.3, 0.3, s * 0.3], [2.5, 0.3, s * 0.72], 0.15, C.blueDark);
    g.cyl(0.13, 0.09, C.rubber, -0.3, 0.13, s * 0.3, wheel);
    g.cyl(0.13, 0.09, C.rubber, 2.4, 0.13, s * 0.7, wheel);
  }
  g.bar([-0.3, 0.3, -0.42], [-0.3, 0.3, 0.42], 0.16, C.blueDark);
  g.bar([0, 0.3, 0], [0, 2.5, 0], 0.19, C.blueDark);
  g.bar([-0.25, 2.44, 0], [1.75, 3.2, 0], 0.2, C.blueDark);
  g.bar([1.6, 3.14, 0], [3.1, 3.71, 0], 0.14, C.hazard);
  g.bar([0.08, 1.1, 0], [0.62, 2.02, 0], 0.15, C.rubber);
  g.bar([0.6, 1.98, 0], [1.02, 2.88, 0], 0.075, C.chrome, { finish: FINISH.CHROME });
  for (let i = 0; i < 9; i++) g.ring(0.055, 0.016, C.steel, 3.04, 3.55 - i * 0.085, 0, { turn: [0, ((i % 2) * Math.PI) / 2, 0], scale: [1, 1.25, 1], finish: FINISH.METAL });
  g.ball(0.09, C.red, 3.04, 2.75, 0);
  g.ring(0.13, 0.035, C.steel, 3.04, 2.52, 0, { arc: 4.5, turn: [0, 0, Math.PI * 0.62], finish: FINISH.METAL });
}

/** License plates, each hung a little crooked, in the open wall over the corkboard. */
const PLATES = [
  { text: 'TDUB', top: 'CLOUD CITY', w: 1.1, bg: C.hazard, ink: C.ink, at: [-5.6, 4.0, -0.04] },
  { text: 'HONK', top: 'CLOUD CITY', w: 1.02, bg: C.plateOrange, ink: C.ink, at: [-5.5, 4.6, 0.05] },
  { text: 'LOCO', top: 'FULL SEND', w: 1.02, bg: C.inkRed, ink: C.plateCream, at: [-4.42, 4.08, 0.05] },
  { text: '2 FAST', top: 'ISLAND LIFE', w: 0.94, bg: C.plateTeal, ink: C.plateCream, at: [-4.36, 4.66, -0.06] },
];
function plates(b) {
  for (const { text, top, w, bg, ink, at: [x, y, tilt] } of PLATES) {
    const h = w * 0.47;
    const g = b.at(x, y, BACK, [0, 0, tilt]);
    g.put(card(w, h, 0.07 * w), ink, 0, 0, 0.02);
    g.put(card(w - 0.05, h - 0.05, 0.05 * w), bg, 0, 0, 0.032);
    g.put(lettering(top, 0.055 * w, w * 0.62), ink, 0, h * 0.33, 0.044);
    g.put(lettering(text, 0.235 * w, w * 0.82), ink, 0, -h * 0.1, 0.044);
    for (const s of [-1, 1]) g.cyl(0.024, 0.02, C.steel, s * w * 0.41, h * 0.33, 0.046, { turn: [Math.PI / 2, 0, 0], sides: 8 });
  }
}

/** The corkboard: each paper its own sheet, a little crooked, with a pin through it. */
function corkboard(b) {
  const g = b.at(-4.98, 2.76, BACK + 0.04, [0, 0, 0], 0.94);
  g.box(2.06, 1.5, 0.08, C.frame, 0, 0, 0);
  g.put(card(1.9, 1.34), C.cork, 0, 0, 0.052);
  const sheet = (w, h, x, y, a, pin, bg, lines) => {
    const s = g.at(x, y, 0.066, [0, 0, a]);
    s.put(card(w, h), bg, 0, 0, 0);
    for (const [text, cap, ly, ink = C.ink] of lines) s.put(lettering(text, cap, w * 0.84), ink, 0, ly, 0.012);
    s.ball(0.035, pin, 0, h / 2 - 0.05, 0.03);
    return s;
  };
  sheet(0.62, 0.76, -0.56, 0.16, 0.05, C.red, C.paper, [['DAYS SINCE', 0.07, 0.22], ['LAST CRASH', 0.07, 0.12], ['0', 0.3, -0.16, C.inkRed]]);
  sheet(0.5, 0.5, 0.06, 0.33, -0.07, C.can, C.paperYellow, [['CALL', 0.11, 0.05], ['MOM', 0.11, -0.11]]);
  const lost = sheet(0.54, 0.7, 0.63, 0.2, 0.04, PALETTE.garageCheck, C.paper, [['LOST', 0.12, 0.17, C.inkRed], ['MUFFLER', 0.09, -0.24]]);
  lost.put(card(0.36, 0.15, 0.06), C.steel, 0, -0.03, 0.012);
  lost.put(card(0.48, 0.04), C.steel, 0, -0.03, 0.01);
  const taxi = sheet(0.56, 0.4, 0.1, -0.38, 0.06, C.red, C.paper, []);
  taxi.put(card(0.5, 0.32), C.sky, 0, 0, 0.01);
  taxi.put(card(0.5, 0.07), C.wall, 0, -0.125, 0.02);
  taxi.put(card(0.32, 0.09), C.hazard, 0, -0.04, 0.03);
  taxi.put(card(0.18, 0.08), C.hazard, 0, 0.04, 0.03);
  for (const x of [-0.09, 0.09]) taxi.cyl(0.035, 0.01, C.ink, x, -0.085, 0.035, { turn: [Math.PI / 2, 0, 0], sides: 12 });
  sheet(0.4, 0.34, -0.52, -0.44, -0.09, C.hazard, C.paperGreen, [['BUY MORE', 0.06, 0.02], ['YELLOW', 0.07, -0.08]]);
}

// --- what glows ---------------------------------------------------------------------------------

// Bezier runs, bottom to tip and back: the outer flame has a tall lick bent over to the left and a
// short one beside it, the inner is one curl.
const FLAME = [
  [[0, -1], [0.5, -1, 0.84, -0.66, 0.82, -0.2], [0.81, 0.1, 0.7, 0.34, 0.52, 0.58], [0.52, 0.36, 0.44, 0.2, 0.3, 0.12],
    [0.4, 0.56, 0.18, 0.96, -0.22, 1.2], [-0.08, 0.8, -0.2, 0.56, -0.44, 0.26], [-0.62, 0.04, -0.82, -0.16, -0.8, -0.42], [-0.78, -0.78, -0.42, -1, 0, -1]],
  [[0.02, -0.74], [0.26, -0.74, 0.44, -0.58, 0.43, -0.36], [0.42, -0.1, 0.16, 0.02, 0.1, 0.34],
    [-0.04, 0.2, -0.1, 0.04, -0.2, -0.1], [-0.32, -0.24, -0.4, -0.34, -0.38, -0.46], [-0.35, -0.64, -0.18, -0.74, 0.02, -0.74]],
];
// On the back wall, in the corner: on the left wall, where the page had it, a phone's invoice covers it.
const SIGN_AT = [-7.02, 3.62, BACK + 0.01];
function flameLoops() {
  return FLAME.map(([[x, y], ...runs]) => {
    const p = new THREE.Path();
    p.moveTo(x * 0.98, y * 0.79);
    for (const r of runs) p.bezierCurveTo(...r.map((v, i) => v * (i % 2 ? 0.79 : 0.98)));
    return p.getPoints(6).slice(0, -1);
  });
}
const onSignWall = (g) => g.translate(...SIGN_AT);

/** The sign's glass, in the order of `GLOW`: tubes, and the panel behind them. */
function neonGeometry() {
  const parts = [];
  flameLoops().forEach((pts, k) => {
    const curve = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(p.x, p.y, 0.16)), true, 'centripetal');
    parts.push(bakeColor(new THREE.TubeGeometry(curve, 90, 0.036, 6, true), C.neonCore));
    if (k === 0) parts.push(bakeColor(new THREE.ShapeGeometry(new THREE.Shape(pts)).translate(0, 0, 0.07), C.neonFill));
  });
  return onSignWall(mergeGeometries(parts));
}

/**
 * Light painted on: a grid whose vertices carry how much of it lands there, added over the wall or the
 * floor. The daylight under the door, and the sign on the wall behind it and along the floor.
 */
function wash(w, h, nx, ny, hex, amount) {
  const g = new THREE.PlaneGeometry(w, h, nx, ny).toNonIndexed();
  const p = g.attributes.position;
  const c = new THREE.Color(hex);
  const out = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const k = amount(p.getX(i), p.getY(i));
    out[i * 3] = c.r * k; out[i * 3 + 1] = c.g * k; out[i * 3 + 2] = c.b * k;
  }
  g.deleteAttribute('uv');
  g.setAttribute('color', new THREE.BufferAttribute(out, 3));
  return g;
}
const feather = (v, half) => Math.max(0, 1 - Math.abs(v) / half) ** 0.8;

function daylightGeometry() {
  const { doorX, doorW, doorGap } = ROOM;
  const deep = 7;
  // Every point of the floor adds up the width of the gap, so it spreads wide and dies away evenly.
  const floor = wash(16, deep, 32, 16, C.sunSpill, (x, y) => {
    const dz = deep / 2 - y + 0.05;
    let e = 0;
    for (let i = 0; i < 12; i++) {
      const dx = x - ((i + 0.5) / 12 - 0.5) * doorW;
      const a = dx * dx + dz * dz;
      e += (dz * (1 / a - 1 / (a + 10)) * doorW) / 24;
    }
    return 0.58 * (1 - Math.exp(-1.05 * e)) * (1 - Math.min(1, dz / deep) ** 2) * feather(x, 8);
  });
  floor.rotateX(-Math.PI / 2).translate(doorX, 0.03, BACK + deep / 2 + 0.02);
  const foot = wash(doorW, 1, 1, 6, C.sunSpill, (x, y) => 0.5 * Math.max(0, 0.5 - y) ** 2);
  foot.translate(doorX, doorGap + 0.5, BACK + 0.24);
  return mergeGeometries([floor, foot]);
}
function neonWashGeometry() {
  const strokes = flameLoops().flat();
  // The back wall round it, cut off at the corner, and the side wall it stands next to.
  const wall = wash(5, 6, 24, 26, C.neon, (x, y) => {
    let near = Infinity;
    for (const p of strokes) near = Math.min(near, Math.hypot(p.x - x - 1.6, p.y - y));
    return (0.62 * Math.exp(-near * 1.7) + 0.12 * Math.exp(-near * 0.6)) * Math.min(1, (2.5 - x) / 1.6) * feather(y, 3);
  });
  onSignWall(wall.translate(1.6, 0, 0.012));
  const side = wash(6, 7, 14, 14, C.neon, (x, y) => 0.42 * Math.exp(-Math.hypot(x - 3.6, y) * 0.62) * feather(y, 3.5) * Math.min(1, (x + 3) / 2));
  side.rotateY(Math.PI / 2).translate(SIDE + 0.014, SIGN_AT[1], BACK + 3);
  return mergeGeometries([wall, side]);
}

/**
 * The spotlight's beam: the far half of its cone (it is drawn from the inside), so it hangs behind the
 * taxi and never hazes it. Brightest at the lamp and gone by the floor.
 */
function beamGeometry() {
  const { radius, top } = SPOT;
  const g = new THREE.CylinderGeometry(0.02, radius, top, 64, 16, true).toNonIndexed().translate(SPOT.x, top / 2, SPOT.z);
  const p = g.attributes.position;
  const c = new THREE.Color(C.lamp);
  const out = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const k = Math.min(1, p.getY(i) / 7) ** 1.2;
    out[i * 3] = c.r * k; out[i * 3 + 1] = c.g * k; out[i * 3 + 2] = c.b * k;
  }
  g.deleteAttribute('uv');
  g.setAttribute('color', new THREE.BufferAttribute(out, 3));
  return g;
}

// --- the lift -----------------------------------------------------------------------------------

/** What the taxi stands on: two arms across, the frame that ties them, and the collar the ram pushes. Its top is y = 0. */
function liftGeometry() {
  const b = bench();
  const paint = { finish: FINISH.PAINT };
  for (const s of [-1, 1]) {
    b.panel(3.9, 0.16, 0.62, 0.03, C.blue, 0, -0.09, s * 0.72, paint);
    for (const x of [-1.98, 1.98]) b.box(0.08, 0.24, 0.62, C.hazard, x, -0.05, s * 0.72, { finish: FINISH.MATTE });
  }
  for (const x of [-0.75, 0.75]) b.panel(0.36, 0.16, 2.3, 0.03, C.blueDark, x, -0.21, 0, paint);
  b.panel(1.2, 0.13, 0.96, 0.03, C.blueDark, 0, -0.2, 0, paint);
  b.cyl(0.43, 0.09, C.iron, 0, -0.31, 0, { finish: FINISH.METAL });
  return mergeGeometries(b.lists.metal);
}

/**
 * The whole room, as a group of named meshes and the few that move:
 * `lift` (y is the plate's height, and it spins), `ram` (scale.y is how far it is out), `neon` and
 * `neonWash` (the sign, whose colour is its power), and `puffs`, a pool of round clouds.
 */
export function createGarageRoom() {
  const group = new THREE.Group();
  group.name = 'garage-room';
  const mesh = (name, geometry, material, { cast = true, receive = true } = {}) => {
    const m = new THREE.Mesh(geometry, material);
    m.name = `garage-room-${name}`;
    m.castShadow = cast;
    m.receiveShadow = receive;
    // In the per-frame shadow map even though most of it never moves: the standing city's is drawn
    // once, and the room is only there for a visit (game/splitshadow.js).
    m.userData.dynamicShadow = true;
    // Under a roof, whatever the weather is doing outside.
    material.userData.snow = false;
    group.add(m);
    return m;
  };

  const s = shell();
  mesh('shell', dim(mergeGeometries(s.lists.matte)), propMaterial({ smooth: true }), { cast: false });

  const b = bench();
  door(b); wrenchBoard(b); toolChest(b); floorTools(b); hoist(b); plates(b); corkboard(b);
  b.cyl(0.62, 0.1, C.iron, 0, 0.06, 0, { finish: FINISH.METAL });
  mesh('props', dim(mergeGeometries(b.lists.matte)), propMaterial({ smooth: true }));
  const metal = dim(mergeGeometries(b.lists.metal));
  mesh('metal', metal, propMaterial({ gloss: { geometry: metal }, smooth: true }));

  const ramGeo = setFinish(softenNormals(bakeColor(new THREE.CylinderGeometry(0.34, 0.34, 1, 24).translate(0, 0.5, 0), C.chrome)), FINISH.CHROME);
  const ram = mesh('ram', ramGeo, propMaterial({ gloss: { geometry: ramGeo }, smooth: true }));
  const liftGeo = liftGeometry();
  const lift = mesh('lift', liftGeo, propMaterial({ gloss: { geometry: liftGeo }, smooth: true }));

  const light = { cast: false, receive: false };
  const street = bakeColor(new THREE.PlaneGeometry(ROOM.doorW, ROOM.doorGap).translate(ROOM.doorX, ROOM.doorGap / 2, BACK + 0.012), C.street);
  const gap = mesh('street', street, unlitMaterial({ vertexColors: true }), light);
  const neon = mesh('neon', neonGeometry(), unlitMaterial({ vertexColors: true }), light);
  const added = () => unlitMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
  const daylight = mesh('daylight', daylightGeometry(), added(), light);
  const neonWash = mesh('neon-wash', neonWashGeometry(), added(), light);
  const beam = mesh('beam', beamGeometry(), added(), light);
  beam.material.side = THREE.BackSide;
  beam.material.color.setScalar(BEAM);


  const PUFFS = 90;
  const ball = softenNormals(bakeColor(new THREE.IcosahedronGeometry(1, 2), '#ffffff'), 60);
  const puffs = new THREE.InstancedMesh(ball, propMaterial({ smooth: true }), PUFFS);
  puffs.name = 'garage-room-puffs';
  puffs.material.userData.snow = false;
  puffs.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  for (let i = 0; i < PUFFS; i++) puffs.setColorAt(i, new THREE.Color('#ffffff'));
  // Without it WebGPU keeps the white it was built with, and every tint is lost.
  puffs.instanceColor.setUsage(THREE.DynamicDrawUsage);
  puffs.frustumCulled = false;   // the pool moves, and its bounds are taken once (CLAUDE.md)
  puffs.receiveShadow = true;
  group.add(puffs);
  return { group, lift, ram, neon, neonWash, street: gap, daylight, puffs };
}
