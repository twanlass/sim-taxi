import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ConvexGeometry } from 'three/addons/geometries/ConvexGeometry.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import {
  propMaterial, unlitMaterial, setFinish, srcTag, BODY_EULER_ORDER, FINISH,
} from '../util/geo.js';
import { PALETTE, color } from '../palette.js';
import { outlineVehicle, VEHICLE_RIM, WHEEL_RIM } from './ghostoutline.js';
import { popArc, POP_IN } from './roofsign.js';
import { CAR_SCALE } from './wheels.js';

// The robo-taxi fleet: three cars from one rival company, folded out of white card and black glass.
//
//   blade  a low wedge, no windscreen, its canopy one sheet of black glass
//   arrow  a tall cab set back behind a pointed nose, a white lid on black glass
//   prism  a carriage with its corners cut off, the same shape at both ends
//
// They replaced the silver glass-topped pod (geometry/robotaxi.js, `?robolook=classic`) after six
// rounds of mockups with Tyler (2026-12-27: "Prism dark windows, arrow cabin back, and blade are my
// picks. Could we use all three to mix it up?"). What makes them one fleet and nobody else's: white,
// black and the robot's cyan; the taxi's checks broken up into pixels; and a swept TAXI fin where a
// cab's roof sign would be. Cyan leads and red follows, so you can tell which way one is heading,
// which on a Prism is the only thing that can.
//
// **The hard edges are deliberate.** Geometry in this game is smooth by default; these are folded
// paper, and every facet carries its own flat normal. The material is still the smooth one, because
// the tyres and hubs are round.
//
// Car-local like every vehicle: +x is the direction of travel, y is up, z is across. Built at the
// size below and drawn FLEET_SCALE up, which makes them longer than the taxi (Tyler: "scale is too
// small relative to taxi"). `FLEET_LEN` is what the traffic model is told, so they queue and are hit
// at the length they are drawn.

export const FLEET_LOOKS = Object.freeze(['arrow', 'blade', 'prism']);
export const FLEET_SCALE = CAR_SCALE;
/** Bumper to bumper on the road, for sim/traffic.js `car.len`. The longest of the three draws 5.6. */
export const FLEET_LEN = 5.6;
/** The gull-wing pod's opening angle is the door's "fully open" for every look (game/robotaxi.js). */
const DOOR_FULL = 1.25;

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const FLOOR = 0.28;

// --- Parts -------------------------------------------------------------------------------------

/** Split, painted and on a finish slot, with only the attributes the merge needs. */
function part(geometry, paint, finish = FINISH.PAINT) {
  const g = geometry.index ? geometry.toNonIndexed() : geometry;
  const c = color(paint);
  const rgb = new Float32Array(g.attributes.position.count * 3);
  for (let i = 0; i < rgb.length; i += 3) { rgb[i] = c.r; rgb[i + 1] = c.g; rgb[i + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(rgb, 3));
  setFinish(g, finish);
  for (const name of Object.keys(g.attributes)) {
    if (!['position', 'normal', 'color', 'aFinish'].includes(name)) g.deleteAttribute(name);
  }
  return g;
}

/** Points on the +z side, and their mirror. */
const bothSides = (pts) => pts.flatMap(([x, y, z]) => [V(x, y, z), V(x, y, -z)]);
/** ...and at both ends as well, for a body with no front. */
const bothEnds = (pts) => bothSides(pts.flatMap(([x, y, z]) => [[x, y, z], [-x, y, z]]));
/** A folded solid: the hull of its corners, one flat normal a facet, wound out by three. */
const fold = (points, paint, finish) => part(new ConvexGeometry(points), paint, finish);

/**
 * Flat quads, each `[a, b, c, d]` round its edge, wound to face `out`. Every hand-made surface here
 * goes through this, so none of them can be drawn inside out (CLAUDE.md on winding).
 */
function quads(list, out) {
  const pos = [];
  const nor = [];
  const n = new THREE.Vector3();
  for (const [a, b, c, d] of list) {
    n.subVectors(c, a).cross(new THREE.Vector3().subVectors(d, b)).normalize();
    const flip = n.dot(out) < 0;
    if (flip) n.negate();
    for (const p of flip ? [a, c, b, a, d, c] : [a, b, c, a, c, d]) {
      pos.push(p.x, p.y, p.z);
      nor.push(n.x, n.y, n.z);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  return g;
}

/** A square bar from `a` to `b`, run on by a little so two of them meet at a corner. */
function bar(a, b, t) {
  const from = V(...a);
  const run = V(...b).sub(from);
  const g = new THREE.BoxGeometry(run.length() + t * 0.8, t, t);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(V(1, 0, 0), run.clone().normalize()));
  const mid = from.addScaledVector(run, 0.5);
  return g.translate(mid.x, mid.y, mid.z);
}
const box = (w, h, d, x, y, z, r = 0.04) => new RoundedBoxGeometry(w, h, d, 2, r).translate(x, y, z);

/** A lamp's geometry: position only, since a lamp is one colour and unlit. */
function lampGeometry(parts) {
  const merged = mergeGeometries(parts.map((g) => {
    const f = g.index ? g.toNonIndexed() : g;
    for (const name of Object.keys(f.attributes)) if (name !== 'position') f.deleteAttribute(name);
    return f;
  }), false);
  parts.forEach((g) => g.dispose());
  return merged;
}

// The checks. Not a belt but pixels: a chequer that breaks up toward one edge, the way the picture
// drops out of a bad screen. Which squares survive is a fixed hash of the square, not a draw from
// any stream, so every car in the fleet wears the same livery.
const survives = (i, j, keep) => (i + j) % 2 === 1 && ((i * 73 + j * 151 + i * j * 37) % 97) / 97 < keep;
// Off the surface they are painted on, so the two never share a plane: the pod's lip used 0.012.
const PROUD = 0.016;

/** Checks down the middle of a slope from `a` to `b` ([x, y]), `half` to each side. */
function slopeChecks([ax, ay], [bx, by], half, n, m, keep, paint) {
  const up = V(ay - by, bx - ax, 0).normalize();
  if (up.y < 0) up.negate();
  const at = (u, v) => V(ax + (bx - ax) * u, ay + (by - ay) * u, (v - 0.5) * 2 * half).addScaledVector(up, PROUD);
  const list = [];
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < m; j++) {
      if (survives(i, j, keep(i / n))) list.push([at(i / n, j / m), at((i + 1) / n, j / m), at((i + 1) / n, (j + 1) / m), at(i / n, (j + 1) / m)]);
    }
  }
  return part(quads(list, up), paint);
}

/** Checks along both flanks over x0..x1, y0..y1, on the plane `zAt(y)`. */
function flankChecks(zAt, x0, x1, y0, y1, n, m, keep) {
  return [-1, 1].map((side) => {
    const at = (u, v) => { const y = y0 + (y1 - y0) * v; return V(x0 + (x1 - x0) * u, y, side * (zAt(y) + PROUD)); };
    const list = [];
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < m; j++) {
        if (survives(i, j + 3, keep((i + 0.5) / n))) list.push([at(i / n, j / m), at((i + 1) / n, j / m), at((i + 1) / n, (j + 1) / m), at(i / n, (j + 1) / m)]);
      }
    }
    return part(quads(list, V(0, 0, side)), 'roboInk');
  });
}

/**
 * The tub: a side profile with its wheel arches cut out of it, extruded across the car and leaned in
 * toward the top. `top` runs front to back. The lean is linear in height, so each flank stays one
 * flat plane however the profile steps, and `leanAt(y)` is where that plane is.
 */
function tub(top, wheels, half, lean) {
  const leanAt = (y) => half * (1 - lean * (y - 0.5));
  const shape = new THREE.Shape();
  shape.moveTo(...top[0]);
  for (const p of top.slice(1)) shape.lineTo(...p);
  for (const [x, r] of wheels.slice().sort((a, b) => a[0] - b[0])) {
    const arch = r + ARCH_GAP;
    const a = Math.asin((r - FLOOR) / arch);
    shape.lineTo(x - arch * Math.cos(a), FLOOR);
    shape.absarc(x, r, arch, Math.PI + a, -a, true);
  }
  shape.closePath();
  const g = new THREE.ExtrudeGeometry(shape, { depth: 2 * half, bevelEnabled: false, curveSegments: 24 });
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) p.setZ(i, (p.getZ(i) - half) * leanAt(p.getY(i)) / half);
  g.computeVertexNormals();
  const [rear, front] = [Math.min(...wheels.map((w) => w[0])), Math.max(...wheels.map((w) => w[0]))];
  const sillFrom = rear + wheels[0][1] + 0.1;
  const sillTo = front - wheels[0][1] - 0.1;
  return {
    leanAt,
    parts: [
      part(g, 'roboShell'),
      // What the arches look in on, and the black sill between them.
      part(box(front - rear + 1, 0.56, 1.3, (front + rear) / 2, 0.6, 0), 'wheelWell', FINISH.TYRE),
      ...[-1, 1].map((s) => part(box(sillTo - sillFrom, 0.13, 0.16, (sillFrom + sillTo) / 2, 0.255, s * (half - 0.05)), 'roboInk', FINISH.MATTE)),
    ],
    sills: [-1, 1].map((s) => bar([sillFrom + 0.06, 0.37, s * (leanAt(0.37) + 0.012)], [sillTo - 0.06, 0.37, s * (leanAt(0.37) + 0.012)], 0.045)),
  };
}
const ARCH_GAP = 0.06;

// --- The fin -----------------------------------------------------------------------------------

// The letters, as strokes on a unit square: straight ones only, to match the car. Geometry and not a
// canvas, so they need no DOM, no texture and no font, and stay sharp at any size.
const LETTERS = {
  T: [1, [[0, 1], [1, 1]], [[0.5, 1], [0.5, 0]]],
  A: [1, [[0, 0], [0.5, 1], [1, 0]], [[0.2, 0.32], [0.8, 0.32]]],
  X: [1, [[0, 0], [1, 1]], [[0, 1], [1, 0]]],
  I: [0, [[0, 0], [0, 1]]],
};
const LETTER_W = 0.72;    // of the height
const LETTER_GAP = 0.4;
const STROKE = 0.27;       // heavy, because the fin's own bloom washes in over the letters

/** `text` on both faces of the fin, `h` tall about (x, y), `z` out from the middle. */
function wordGeometry(text, x, y, z, h) {
  const widths = [...text].map((ch) => LETTERS[ch][0] * LETTER_W);
  const total = widths.reduce((a, b) => a + b, 0) + LETTER_GAP * (text.length - 1);
  const faces = [-1, 1].map((side) => {
    const list = [];
    let pen = -total / 2;
    [...text].forEach((ch, k) => {
      for (const stroke of LETTERS[ch].slice(1)) {
        for (let i = 1; i < stroke.length; i++) {
          const a = V(pen + stroke[i - 1][0] * widths[k], stroke[i - 1][1] - 0.5, 0);
          const b = V(pen + stroke[i][0] * widths[k], stroke[i][1] - 0.5, 0);
          const along = b.clone().sub(a).normalize().multiplyScalar(STROKE / 2);
          const across = V(-along.y, along.x, 0);
          a.sub(along.clone().multiplyScalar(0.8));
          b.add(along.clone().multiplyScalar(0.8));
          list.push([a.clone().add(across), b.clone().add(across), b.clone().sub(across), a.clone().sub(across)]);
        }
      }
      pen += widths[k] + LETTER_GAP;
    });
    // Read left to right from either side: the far face runs the other way along the car.
    for (const q of list) for (const p of q) p.set(x + side * p.x * h, y + p.y * h, side * z);
    return quads(list, V(0, 0, side));
  });
  return lampGeometry(faces);
}

// Rammed, the fin loses its picture: white noise, like a television with no aerial (Tyler, 2026-12-28:
// "instead of ooops, show some tv white noise static (oversized because the surface is so small)"). So
// the squares are huge, STATIC_COLS by STATIC_ROWS of them: at play zoom one is about 2 px, where a
// letter's stroke had been under 1. The fin swelled to 1.9 for it at first and shrank back after;
// Tyler wanted one size, hit or not (2026-12-27), so SIGN_SIZE sits between the two for good.
const STATIC_COLS = 8;
const STATIC_ROWS = 3;
const SIGN_SIZE = 1.4;
const STATIC_FPS = 16;
/** What the sign lands in, coming up. */
const LAND_SQUASH = 0.4;

/** The noise's squares over both faces of the fin, four corners given front to back, foot then top. */
function staticGeometry(footF, footB, topF, topB) {
  const mix = (a, b, k) => a + (b - a) * k;
  const at = (u, v, z) => V(mix(mix(footF[0], footB[0], u), mix(topF[0], topB[0], u), v), mix(footF[1], topF[1], v), z);
  const g = lampGeometry([-1, 1].map((side) => {
    const list = [];
    for (let i = 0; i < STATIC_COLS; i++) {
      for (let j = 0; j < STATIC_ROWS; j++) {
        list.push([[0, 0], [1, 0], [1, 1], [0, 1]].map(([a, b]) => at((i + a) / STATIC_COLS, (j + b) / STATIC_ROWS, side * 0.1)));
      }
    }
    return quads(list, V(0, 0, side));
  }));
  g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 3), 3));
  return g;
}

/** Electricity: a few ways it can jump from the sign to the wheels, one shown at a time (`zap`). */
const ARC_WAYS = 5;
function arcGeometries(foot, wheels, track) {
  let n = 7;
  const roll = () => { n = (n * 16807) % 2147483647; return n / 2147483647 - 0.5; };
  return Array.from({ length: ARC_WAYS }, (_, w) => {
    const bars = [];
    for (let k = 0; k < 2; k++) {
      const [wx, r] = wheels[(w + k) % 2];
      const side = (w + k) % 3 ? 1 : -1;
      const from = V(foot.x + (wx > 0 ? 0.3 : -0.4), foot.y + 0.5, side * 0.12);
      const to = V(wx + roll() * 0.9, r * 2 + 0.1, side * (track + 0.3));
      // Out over the shoulder of the body rather than through it, and never a straight run.
      const out = V(mixed(from.x, to.x) + roll() * 0.6, from.y + 0.15, side * (track + 0.35));
      let last = from;
      for (let i = 1; i <= 7; i++) {
        const u = i / 7;
        const p = from.clone().multiplyScalar((1 - u) ** 2).addScaledVector(out, 2 * u * (1 - u)).addScaledVector(to, u * u);
        if (i < 7) p.add(V(roll() * 0.55, roll() * 0.45, side * Math.abs(roll()) * 0.4));
        bars.push(bar(last.toArray(), p.toArray(), 0.1 - 0.05 * u));
        last = p;
      }
    }
    return lampGeometry(bars);
  });
}
const mixed = (a, b) => (a + b) / 2;

/** The swept TAXI fin standing on the roof at (x, y): the lamp, and the words that go on it. */
function fin(x, y, { front = 0.62, back = 0.72, lift = 0.44 } = {}) {
  // Built where it stands, then put about its own middle, which is what it flips round.
  const own = (g) => g.translate(-(x - 0.09), -(y + lift / 2), 0).scale(SIGN_SIZE, SIGN_SIZE, SIGN_SIZE);
  return {
    half: SIGN_SIZE * lift / 2,
    lamp: own(new ConvexGeometry(bothSides([
      [x + front, y - 0.04, 0.05], [x + front - 0.3, y + lift, 0.085], [x - back, y + lift, 0.085], [x - back + 0.24, y - 0.04, 0.085],
    ]))),
    word: own(wordGeometry('TAXI', x - 0.09, y + lift * 0.5, 0.1, lift * 0.6)),
    foot: V(x - 0.09, y, 0),
    static: own(staticGeometry([x + front, y - 0.03], [x - back + 0.24, y - 0.03], [x + front - 0.3, y + lift], [x - back, y + lift])),
  };
}

// --- The door ----------------------------------------------------------------------------------

/**
 * Two leaves that part along the car over a lit cabin (Arrow, Prism), or one that lifts (Blade).
 * `zAt(y)` is the flank they lie on. Nothing of it is drawn while it is shut: the seams painted on
 * the body are the shut door. Built for each side rather than turned round from one, because on an
 * Arrow the door is not in the middle of the car.
 */
const LEAF_PROUD = 0.05;
const GAP_PROUD = 0.03;
function doorGeometries(d) {
  return [-1, 1].map((side) => {
    const at = (x, y, off) => V(x, y, side * (d.zAt(y) + off));
    const face = (x0, x1, off, inset = 0) => {
      const [y0, y1] = [d.y0 + inset, d.y1 - inset];
      return [at(x0 + inset, y0, off), at(x1 - inset, y0, off), at(x1 - inset, y1, off), at(x0 + inset, y1, off)];
    };
    const out = V(0, 0, side);
    const leaf = (x0, x1) => mergeGeometries([
      part(quads([face(x0, x1, LEAF_PROUD)], out), 'roboTrim', FINISH.METAL),
      part(quads([face(x0, x1, LEAF_PROUD + 0.012, 0.045)], out), d.paint, d.finish),
    ], false);
    const gap = quads([face(d.x - d.half, d.x + d.half, GAP_PROUD)], out);
    const leaves = d.lifts ? [leaf(d.x - d.half, d.x + d.half)] : [leaf(d.x - d.half, d.x), leaf(d.x, d.x + d.half)];
    return { side, gap: lampGeometry([gap]), leaves };
  });
}

/** The shut door's seams, painted on: both jambs, the line where the leaves meet, and the head. */
function doorSeams(d) {
  const line = (a, b, side) => part(bar([a[0], a[1], side * (d.zAt(a[1]) + 0.004)], [b[0], b[1], side * (d.zAt(b[1]) + 0.004)], 0.035), 'roboTrim', FINISH.METAL);
  return [-1, 1].flatMap((s) => [
    ...[-d.half, 0, d.half].map((x) => line([d.x + x, d.y0], [d.x + x, d.y1], s)),
    line([d.x - d.half, d.y1], [d.x + d.half, d.y1], s),
  ]);
}

/**
 * Someone aboard: a head and shoulders lit on the black glass of both flanks. The windows are too
 * dark to see a rider through, and whether there is one is what decides if it is worth ramming.
 * `place(x, y, side)` answers the point on the glass.
 */
function passengerGeometry(place, h, most = 1) {
  const ring = (cx, cy, r, from, to, n) => Array.from({ length: n + 1 }, (_, i) => {
    const a = from + (to - from) * (i / n);
    return [cx + Math.cos(a) * r, cy + Math.sin(a) * r];
  });
  const fans = [[[0, 0.76], ring(0, 0.76, 0.2, 0, Math.PI * 2, 20)], [[0, 0.02], ring(0, 0, 0.36, 0, Math.PI, 16)]];
  // One shape for each number of people aboard, shoulder to shoulder.
  return Array.from({ length: most }, (_, i) => i + 1).map((n) => lampGeometry([-1, 1].flatMap((side) => Array.from({ length: n }, (_, k) => {
    const at = ([x, y]) => place((side * x + (k - (n - 1) / 2) * 0.86) * h, y * h, side);
    const list = fans.flatMap(([c, rim]) => rim.slice(1).map((p, i) => [at(c), at(rim[i]), at(p), at(p)]));
    return quads(list, V(0, 0.3, side));
  }))));
}

// --- The three bodies --------------------------------------------------------------------------
//
// Each answers its `parts` (paint, glass, trim), its wheels as [x, radius], the cyan strips, the
// `ends` that say which way it is pointing, the fin, the door and where the passenger is lit.

const STRIP = 0.065;
const across = (x, y, z, t = STRIP) => bar([x, y, -z], [x, y, z], t);
const wrap = (x0, y0, z0, x1, y1, z1, t = STRIP) => [-1, 1].map((s) => bar([x0, y0, s * z0], [x1, y1, s * z1], t));

function blade() {
  const wheels = [[1.42, 0.42], [-1.38, 0.5]];
  const t = tub([[1.93, FLOOR], [1.93, 0.84], [0.8, 1.06], [-1.97, 1.2], [-1.97, FLOOR]], wheels, 1.03, 0.1);
  const at = t.leanAt;
  const glass = [[1.98, 0.8, 0.6], [0.8, 1.04, 0.84], [-2.02, 1.16, 0.74], [-0.35, 1.68, 0.47], [-1.05, 1.66, 0.45]];
  // The canopy's flank, between the shoulder and the ridge: what the passenger is lit on.
  const [a, b, c] = [V(0.8, 1.04, 0.84), V(-2.02, 1.16, 0.74), V(-0.35, 1.68, 0.47)];
  const n = b.clone().sub(a).cross(c.clone().sub(a)).normalize();
  const up = V(0, 1, 0).addScaledVector(n, -n.y).normalize();
  const foot = V(-0.62, 0, 0);
  foot.y = 1.14;
  foot.z = a.z - (n.x * (foot.x - a.x) + n.y * (foot.y - a.y)) / n.z;
  return {
    wheels, track: 0.87,
    parts: [
      ...t.parts,
      fold(bothSides([[1.93, FLOOR, at(FLOOR)], [1.93, 0.84, at(0.84)], [2.36, 0.38, 0.78], [2.4, 0.6, 0.74]]), 'roboShell'),
      fold(bothSides([[-1.97, FLOOR, at(FLOOR)], [-1.97, 1.2, at(1.2)], [-2.2, 0.5, 0.92], [-2.28, 1.14, 0.86]]), 'roboShell'),
      fold(bothSides([[2.38, 0.21, 0.74], [2.44, 0.3, 0.72], [1.95, 0.21, 0.98], [1.95, 0.3, 1.0]]), 'roboInk', FINISH.MATTE),
      fold(bothSides(glass), 'roboPane', FINISH.GLASS),
      slopeChecks([1.72, 0.895], [-0.35, 1.68], 0.26, 18, 4, (u) => 0.25 + u * 1.5, 'roboShell'),
      slopeChecks([-1.05, 1.66], [-1.95, 1.2], 0.26, 8, 4, () => 1, 'roboShell'),
      ...flankChecks(at, -0.76, 0.89, 0.5, 0.83, 15, 3, (u) => 1.5 - u * 1.65),
    ],
    strips: [across(2.41, 0.53, 0.76), ...wrap(2.41, 0.53, 0.76, 1.98, 0.58, 1.02, 0.055), ...t.sills],
    tails: [across(-2.29, 1.0, 0.86), ...wrap(-2.29, 1.0, 0.86, -2.02, 1.03, 0.985)],
    heads: [],
    fin: fin(-0.74, 1.69, { front: 0.56, back: 0.62, lift: 0.4 }),
    door: { x: 0.02, half: 0.74, y0: 0.46, y1: 1.0, zAt: at, paint: 'roboShell', finish: FINISH.PAINT, lifts: true },
    seams: false,
    man: passengerGeometry((x, y, s) => {
      const p = foot.clone().addScaledVector(up, y).addScaledVector(n, Math.sign(n.z) * 0.03);
      return V(p.x + x, p.y, s * p.z);
    }, 0.5),
  };
}

function arrow() {
  const wheels = [[1.5, 0.52], [-1.5, 0.52]];
  const belt = (x) => 1.23 - x * 0.045;          // climbs to the tail
  const F = 2.08;
  const t = tub([[F, FLOOR], [F, belt(F)], [-F, belt(-F)], [-F, FLOOR]], wheels, 1.08, 0.1);
  const at = t.leanAt;
  const side = (y) => 1.0 - (y - 1.2) * 0.17;    // the glass's own plane
  const foot = (x) => belt(x) - 0.04;
  const [nose, back, roofF, roofB] = [1.95, -2.3, 0.55, -1.92];
  const door = { x: -0.35, half: 0.68, y0: 1.29, y1: 2.36, zAt: side, paint: 'roboPane', finish: FINISH.GLASS };
  const screen = (k) => [nose + (roofF - nose) * k, foot(nose) + (2.5 - foot(nose)) * k];
  return {
    wheels, track: 0.89,
    parts: [
      ...t.parts,
      fold(bothSides([[F, FLOOR, at(FLOOR)], [F, belt(F), at(belt(F))], [2.3, FLOOR, 0.9], [2.72, 0.8, 0.78], [2.72, 0.9, 0.78]]), 'roboShell'),
      fold(bothSides([[2.5, 0.21, 0.8], [2.56, 0.33, 0.78], [2.0, 0.21, 1.04], [2.0, 0.33, 1.05]]), 'roboInk', FINISH.MATTE),
      fold(bothSides([[-F, FLOOR, at(FLOOR)], [-F, belt(-F), at(belt(-F))], [-2.28, 0.42, 0.98], [-2.36, belt(-F) - 0.04, 0.95]]), 'roboShell'),
      fold(bothSides([[nose, foot(nose), 0.84], [nose - 0.6, foot(nose - 0.6), side(1.2)], [back, foot(back), 0.9],
        [back + 0.25, foot(back), side(1.3)], [roofF, 2.5, side(2.5)], [roofB, 2.5, side(2.5)]]), 'roboPane', FINISH.GLASS),
      fold(bothSides([[roofF + 0.1, 2.47, side(2.48) + 0.05], [roofF + 0.02, 2.56, side(2.56) + 0.05], [roofF - 0.26, 2.67, 0.6],
        [roofB - 0.1, 2.48, side(2.48) + 0.05], [roofB - 0.1, 2.6, side(2.56) + 0.04], [roofB + 0.16, 2.67, 0.6]]), 'roboShell'),
      slopeChecks(screen(0.12), screen(0.92), 0.33, 11, 5, (u) => 0.15 + u * 1.5, 'roboShell'),
      slopeChecks([roofB + 0.2, 2.67], [roofF - 0.3, 2.67], 0.33, 15, 5, () => 1, 'roboInk'),
      ...flankChecks(at, -0.8, 0.8, 0.56, 1.0, 14, 4, (u) => 1.35 - Math.abs(u - 0.5) * 2),
    ],
    strips: [across(2.73, 0.85, 0.78), ...wrap(2.73, 0.85, 0.78, 2.12, 0.93, 1.05), ...t.sills],
    tails: [across(-2.36, 1.12, 0.92, 0.09), ...wrap(-2.36, 1.12, 0.92, -2.1, 1.14, 1.03, 0.075)],
    heads: [-1, 1].map((s) => box(0.05, 0.1, 0.3, 2.64, 0.68, s * 0.56, 0.02)),
    fin: fin(-0.78, 2.67),
    door, seams: true,
    man: passengerGeometry((x, y, s) => V(door.x + x, 1.45 + y, s * (side(1.45 + y) + 0.04)), 0.9, 2),
  };
}

function prism() {
  const wheels = [[1.5, 0.52], [-1.5, 0.52]];
  const t = tub([[2.0, FLOOR], [2.0, 1.18], [-2.0, 1.18], [-2.0, FLOOR]], wheels, 1.08, 0.04);
  const at = t.leanAt;
  const side = (y) => 1.03 - (y - 1.28) * 0.17;
  const oct = (y, x0, z0, x1, z1) => [[x0, y, z0], [x1, y, z1]];
  const door = { x: 0, half: 0.8, y0: 1.36, y1: 2.38, zAt: side, paint: 'roboPane', finish: FINISH.GLASS };
  // The light round its waist is a thin line laid on the outside. As a slab the cabin stood on, its
  // hidden top came through the bloom's depth test and turned the bottom half of the glass teal.
  const waist = [[1.93, 1.0], [2.42, 0.61], [2.42, -0.61], [1.93, -1.0], [-1.93, -1.0], [-2.42, -0.61], [-2.42, 0.61], [-1.93, 1.0]];
  const lid = [-1, 1].map((s) => {
    const list = [];
    for (let i = 0; i < 34; i++) {
      for (let j = 0; j < 2; j++) {
        if ((i + j) % 2) continue;
        const p = (u, v) => V((u - 0.5) * 3.5, 2.47 + v * 0.16, s * (0.97 - v * 0.0135 + 0.014));
        list.push([p(i / 34, j / 2), p((i + 1) / 34, j / 2), p((i + 1) / 34, (j + 1) / 2), p(i / 34, (j + 1) / 2)]);
      }
    }
    return part(quads(list, V(0, 0, s)), 'roboInk');
  });
  // One lamp in each cut corner, on the tub and on the glass above it.
  const corners = (e) => [-1, 1].flatMap((s) => [
    bar([2.26 * e, 0.5, 0.83 * s], [2.28 * e, 1.08, 0.84 * s], 0.08), bar([2.24 * e, 1.4, 0.84 * s], [1.96 * e, 2.38, 0.7 * s], 0.08),
  ]);
  return {
    wheels, track: 0.89,
    parts: [
      ...t.parts,
      ...[-1, 1].map((e) => fold(bothSides([[2.0 * e, FLOOR, at(FLOOR)], [2.0 * e, 1.18, at(1.18)], [2.44 * e, 0.34, 0.62], [2.5 * e, 1.18, 0.64]]), 'roboShell')),
      fold(bothEnds([...oct(1.14, 2.38, 0.59, 1.9, 0.96), ...oct(1.28, 2.46, 0.62, 1.96, side(1.28)), ...oct(2.48, 2.12, 0.54, 1.7, side(2.48))]), 'roboPane', FINISH.GLASS),
      fold(bothEnds([...oct(2.46, 2.27, 0.6, 1.8, 0.97), ...oct(2.64, 2.24, 0.59, 1.78, 0.955), ...oct(2.72, 1.9, 0.42, 1.6, 0.7)]), 'roboShell'),
      ...lid,
      ...[-1, 1].map((e) => slopeChecks([2.44 * e, 1.36], [2.135 * e, 2.42], 0.5, 8, 8, (u) => u * 1.7 - 0.35, 'roboShell')),
    ],
    strips: [...waist.map((p, i) => { const q = waist[(i + 1) % 8]; return bar([p[0], 1.23, p[1]], [q[0], 1.23, q[1]], 0.07); }), ...corners(1), ...t.sills],
    tails: corners(-1),
    heads: [],
    fin: fin(-0.05, 2.72),
    door, seams: true,
    man: passengerGeometry((x, y, s) => V(door.x + x, 1.47 + y, s * (side(1.47 + y) + 0.04)), 0.86, 3),
  };
}

const BODIES = { blade, arrow, prism };

// --- The wheel ---------------------------------------------------------------------------------

const WHEEL_WIDE = 0.33;
/** A tyre with a flat steel disc on each face, three slots cut in it so you can see it turn. */
function wheelGeometry(r) {
  const [w, soft] = [WHEEL_WIDE / 2, r * 0.26];
  const tyre = new THREE.LatheGeometry([
    [r * 0.7, -w], [r - soft, -w], [r - 0.03, -w + soft * 0.5], [r, -w + soft], [r, w - soft], [r - 0.03, w - soft * 0.5], [r - soft, w], [r * 0.7, w],
  ].map(([x, y]) => new THREE.Vector2(x, y)), 32).rotateX(Math.PI / 2);
  const parts = [part(tyre, 'roboSensor', FINISH.TYRE)];
  for (const s of [-1, 1]) {
    parts.push(part(new THREE.CylinderGeometry(r * 0.72, r * 0.72, 0.04, 28).rotateX(Math.PI / 2).translate(0, 0, s * (w - 0.008)), 'hubcap', FINISH.METAL));
    for (let i = 0; i < 3; i++) {
      parts.push(part(new THREE.BoxGeometry(r * 0.5, 0.07, 0.03).translate(r * 0.38, 0, s * (w + 0.012)).rotateZ(i * 2 * Math.PI / 3), 'roboInk', FINISH.PAINT));
    }
  }
  const merged = mergeGeometries(parts, false);
  parts.forEach((g) => g.dispose());
  return merged;
}

/** Everything on one of the bodies, unmerged, for tools/probe.mjs to check. */
export const fleetParts = (look) => BODIES[look]();
/** One of their wheels, for a robo-taxi built standing still (city/roboboard.js). */
export const fleetWheels = (r) => wheelGeometry(r);
export const fleetDoors = (look) => doorGeometries(BODIES[look]().door);
/** The shapes the rig below swaps in, for the native kit (tools/rrsc.mjs `standRoboFleet`). */
export const fleetVariants = (look) => {
  const spec = BODIES[look]();
  const plainEnds = lampGeometry([...spec.tails, ...spec.heads]);
  plainEnds.setAttribute('color', new THREE.BufferAttribute(new Float32Array(plainEnds.attributes.position.count * 3).fill(1), 3));
  return { people: spec.man, arcs: arcGeometries(spec.fin.foot, spec.wheels, spec.track), plainEnds };
};

/**
 * The rig the game drives: the pod's (geometry/robotaxi.js `createRoboTaxiMesh`) plus what this fleet
 * has and the pod does not — `ends`, `setDown`, `zap`, `setAboard` and the sign that pops (`tickSign`).
 */
export function createFleetMesh(look) {
  const spec = BODIES[look]();
  const group = new THREE.Group();
  group.name = 'robotaxi';
  group.userData.look = look;
  group.rotation.order = BODY_EULER_ORDER;
  group.scale.setScalar(FLEET_SCALE);
  const shell = new THREE.Group();
  group.add(shell);
  const add = (name, geometry, material, lamp = false) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = `robo-${name}`;
    // A wreck's lamps are dark (game/robotaxi.js `wreckFor`).
    if (lamp) mesh.userData.roboLamp = true;
    shell.add(mesh);
    return mesh;
  };

  const bodyParts = [...spec.parts, ...(spec.seams ? doorSeams(spec.door) : [])];
  const bodyGeo = srcTag(mergeGeometries(bodyParts, false), `src/geometry/robofleet.js · ${look}`);
  bodyParts.forEach((g) => g.dispose());
  const body = add('body', bodyGeo, propMaterial({ gloss: { geometry: bodyGeo, floor: FLOOR }, smooth: true }));
  body.castShadow = true;
  body.receiveShadow = true;

  const lampMat = (paint) => unlitMaterial({ color: PALETTE[paint] });
  const glow = add('fin', lampGeometry([spec.fin.lamp]), lampMat('roboGlow'), true);
  const band = add('strips', lampGeometry(spec.strips), lampMat('roboGlow'), true);
  // The tail lamps and the headlamps in one mesh, painted per vertex. Its material is white until the
  // robot goes down, when it is tinted with the rest.
  const [red, white] = [lampGeometry(spec.tails), spec.heads.length ? lampGeometry(spec.heads) : null];
  const tint = (g, paint) => {
    const c = color(paint);
    const rgb = new Float32Array(g.attributes.position.count * 3);
    for (let i = 0; i < rgb.length; i += 3) { rgb[i] = c.r; rgb[i + 1] = c.g; rgb[i + 2] = c.b; }
    g.setAttribute('color', new THREE.BufferAttribute(rgb, 3));
    return g;
  };
  const ends = add('ends', white ? mergeGeometries([tint(red, 'roboTail'), tint(white, 'roboLit')], false) : tint(red, 'roboTail'),
    unlitMaterial({ vertexColors: true }), true);

  const word = add('word', spec.fin.word, lampMat('roboInk'), true);
  const man = add('passenger', spec.man[0], lampMat('roboLit'), true);
  // Rammed: the noise on the fin and the electricity off it. Hidden until then.
  const noise = add('static', spec.fin.static, unlitMaterial({ vertexColors: true }), true);
  const arcWays = arcGeometries(spec.fin.foot, spec.wheels, spec.track);
  const arcs = add('arcs', arcWays[0], lampMat('roboArc'), true);
  noise.visible = false;
  arcs.visible = false;
  // The sign's three on one pivot, at its own middle.
  const sign = new THREE.Group();
  sign.name = 'robo-sign';
  shell.add(sign);
  sign.add(glow, word, noise);
  man.visible = false;

  const wheelGeo = new Map();
  const wheelMat = propMaterial({ gloss: { geometry: wheelGeometry(spec.wheels[0][1]) }, smooth: true });
  const wheels = spec.wheels.flatMap(([x, r]) => [-1, 1].map((side) => {
    if (!wheelGeo.has(r)) wheelGeo.set(r, wheelGeometry(r));
    const wheel = add('wheel', wheelGeo.get(r), wheelMat);
    wheel.position.set(x, r, side * spec.track);
    // Ry·Rz: the roll about its own axle, the steer turning that axle (geometry/robotaxi.js).
    wheel.rotation.order = 'YZX';
    wheel.userData.steers = x > 0;
    wheel.userData.radius = r;
    wheel.castShadow = true;
    return wheel;
  }));

  // The door.
  const leafGeo = doorGeometries(spec.door);
  const leafMat = propMaterial({ gloss: { geometry: leafGeo[1].leaves[0] }, smooth: true });
  const cabinMat = lampMat('roboCabin');
  const flanks = leafGeo.map(({ side, gap, leaves }) => ({
    side,
    gap: add('cabin', gap, cabinMat),
    leaves: leaves.map((g, k) => {
      const pivot = new THREE.Group();
      const hinge = spec.door.lifts ? V(0, spec.door.y1, side * spec.door.zAt(spec.door.y1)) : V(0, 0, 0);
      g.translate(-hinge.x, -hinge.y, -hinge.z);
      pivot.position.copy(hinge);
      const leaf = new THREE.Mesh(g, leafMat);
      leaf.name = 'robo-leaf';
      pivot.add(leaf);
      shell.add(pivot);
      return { pivot, leaf, way: k === 0 ? -1 : 1 };
    }),
  }));
  const setDoor = (side, angle) => {
    for (const flank of flanks) {
      const open = flank.side === side && angle > 0;
      flank.gap.visible = open;
      for (const { pivot, way } of flank.leaves) {
        pivot.visible = open;
        if (!open) continue;
        if (spec.door.lifts) pivot.rotation.x = -side * angle;
        else pivot.position.x = way * (angle / DOOR_FULL) * spec.door.half * 0.86;
      }
    }
  };
  setDoor(0, 0);

  const faders = [body.material, wheelMat, leafMat, cabinMat, ...[glow, band, ends, word, man, noise, arcs].map((m) => m.material)];
  for (const material of faders) material.alphaHash = true;
  outlineVehicle(group, {
    rims: [[body, VEHICLE_RIM / FLEET_SCALE], ...wheels.map((w) => [w, WHEEL_RIM / FLEET_SCALE])],
    tint: color('roboGhost'),
  });
  shell.visible = false;

  // Its picture gone, `t` seconds ago. The lamps are the caller's to pulse, on the strips; the tail and
  // headlamps are painted per vertex, so they go to white paint and take the strips' colour.
  const plainEnds = ends.geometry.clone();
  plainEnds.attributes.color.array.fill(1);
  const paintedEnds = ends.geometry;
  let frame = -1;
  let zapAt = -1;
  /** The electricity jumps, `t` seconds after the ram. */
  const zap = (t) => { zapAt = t; };
  const setDown = (down, t = 0) => {
    word.visible = !down;
    noise.visible = down;
    ends.geometry = down ? plainEnds : paintedEnds;
    if (!down) {
      arcs.visible = false;
      ends.material.color.setScalar(1);
      return;
    }
    glow.material.color.set(0);
    ends.material.color.copy(band.material.color);
    // Three flickers of a different way each, then dark until the next.
    const since = t - zapAt;
    const beat = Math.floor(since / 0.055);
    arcs.visible = since >= 0 && beat < 6 && beat % 2 === 0;
    if (arcs.visible) arcs.geometry = arcWays[(Math.floor(zapAt * 37) + beat / 2) % ARC_WAYS];
    const f = Math.floor(t * STATIC_FPS);
    if (f === frame) return;
    frame = f;
    const { color: c } = noise.geometry.attributes;
    for (let q = 0; q < c.count / 6; q++) {
      // Not off a run's dice: which square is lit changes nothing.
      const v = Math.random();
      const g = v < 0.36 ? 0 : v < 0.5 ? 0.12 : v < 0.66 ? 0.4 : 1;
      for (let k = q * 18; k < q * 18 + 18; k++) c.array[k] = g;
    }
    c.needsUpdate = true;
  };

  // The sign: up while the car is free and gone while somebody is aboard, on the player's own roof
  // sign's pop and flip (geometry/roofsign.js). `u` is how far through a pop it is, 1 when it has
  // landed (or gone); `size` is what it grows from and shrinks to, so a pop turned round in the air
  // carries on along the same arc from the size it was.
  const pop = { up: true, u: 1, size: 1, landed: 1 };
  const poseSign = () => {
    const flying = pop.u < 1;
    const arc = flying ? popArc(pop.u) : null;
    const size = Math.max(0.001, pop.size * (2 - pop.size));
    // Landed, it rings out like a jelly: the taxi's own spring, as the curve it draws.
    const ring = pop.up ? 1 - LAND_SQUASH * Math.exp(-5.5 * pop.landed) * Math.cos(15 * pop.landed) : 1;
    const tall = size * (flying ? arc.stretch : ring);
    const wide = size / Math.sqrt(flying ? arc.stretch : ring);
    sign.visible = flying || pop.up;
    sign.scale.set(wide, tall, wide);
    sign.position.copy(spec.fin.foot);
    sign.position.y += spec.fin.half * tall + (flying ? arc.rise : 0);
    sign.rotation.z = flying ? arc.flip : 0;
  };
  /** Have the sign up (or away), `dt` seconds on. Infinity lands it there at once. */
  const tickSign = (up, dt) => {
    if (up !== pop.up) {
      pop.up = up;
      if (pop.u === 1) { pop.u = 0; pop.size = up ? 0 : 1; }
    } else if (pop.u === 1 && pop.landed > 1) return;
    if (pop.u < 1) {
      pop.u = Math.min(1, pop.u + dt / POP_IN);
      pop.size = Math.min(1, pop.size + 3 * dt / POP_IN);
      if (!up) pop.size = Math.min(pop.size, 3 * (1 - pop.u));
      pop.landed = dt === Infinity ? 9 : 0;
      if (pop.u === 1) pop.size = up ? 1 : 0;
    } else pop.landed = Math.min(pop.landed + dt, 9);
    poseSign();
  };
  poseSign();

  return {
    look, group, shell, body, wheels, band, glow, ends, arcs, sign, faders, setDoor, tickSign,
    scale: FLEET_SCALE, len: FLEET_LEN, occluders: [body, ...wheels],
    doorPanels: flanks.flatMap((f) => f.leaves.map((l) => l.leaf)),
    /** Where the sign's middle is: ahead of the car's own, and over the road, for the sparks. */
    signX: spec.fin.foot.x * FLEET_SCALE,
    signY: (spec.fin.foot.y + spec.fin.half) * FLEET_SCALE,
    setDown, zap,
    /** Light this many people on the glass. */
    setAboard: (n) => {
      man.visible = n > 0;
      if (n > 0) man.geometry = spec.man[Math.min(n, spec.man.length) - 1];
    },
  };
}
