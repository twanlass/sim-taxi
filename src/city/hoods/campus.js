import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { propMaterial } from '../../util/geo.js';
import { LOT_Y, box, span } from '../roadside.js';
import { benchParts, treeParts } from '../props.js';
import {
  addMover, arch, assemble, ball, bike, c, convex, cyl, flagSet, gable, glowOf, ivy, pivotMesh, pyramid,
  quad, quadX, quadY, quadZ, round, strut, tbox, text, textWidth, tint, vault, windows,
} from './campus-kit.js';
import { MARKS } from './campus-marks.js';
import { makeRng as makeRngTEMP } from '../../util/rng.js'; // TEMP

// Midtown: the stadium, university and museum quarter of the metro (`?city=metro`, hood id
// `campus`). Built to the contract in hoods/README.md: four filler LOOKS for an ordinary block,
// six whole-block set pieces (campus-marks.js), and the street dressing.
//
// **Every block is laid out for the one camera.** Only +X and +Z faces are seen and a tall thing
// hides what is up-screen (−X −Z) of it, so each filler stands its buildings in an L along the −X
// and −Z edges and opens a court, a plaza or a yard toward the +X +Z corner, where the camera
// looks straight into it. What changes from look to look is what the L is made of.

const M = 1.0;                   // a filler's buildings keep this far in from the kerb
const Y = LOT_Y;
const lerpN = THREE.MathUtils.lerp;

function site(block) {
  const { x0, x1, z0, z1, cx, cz } = block.bounds;
  return { x0, x1, z0, z1, cx, cz, ax0: x0 + M, ax1: x1 - M, az0: z0 + M, az1: z1 - M };
}

/** A low clipped hedge between two points on one axis. */
function hedge(parts, rng, xa, xb, za, zb, h = 0.5) {
  parts.push(span(Math.min(xa, xb), Math.max(xa, xb), Y, Y + h, Math.min(za, zb), Math.max(za, zb), tint(rng.chance(0.5) ? 'hedge' : 'hedgeLight', rng)));
}

/** A bike rack: three steel hoops and a bike or two leaning in it, along x (`yaw` 0) or z. */
function bikeRack(parts, rng, x, z, yaw = 0, bikes = 2) {
  for (let i = 0; i < 3; i++) {
    const hoop = new THREE.TorusGeometry(0.3, 0.035, 4, 8, Math.PI);
    hoop.rotateY(Math.PI / 2);
    hoop.translate(-0.7 + i * 0.7, 0, 0);
    hoop.rotateY(yaw);
    hoop.translate(x, Y, z);
    parts.push(round(hoop, c('steelLight')));
  }
  for (let i = 0; i < bikes; i++) {
    const off = new THREE.Vector3(-0.35 + i * 0.7, 0, 0).applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
    parts.push(...bike(x + off.x, Y, z + off.z, yaw + Math.PI / 2 + rng.range(-0.2, 0.2), c(rng.pick(['bike', 'bikeBlue', 'accentYellow', 'accentTeal']))));
  }
}

// =================================================================================================
// Look 1: red-brick collegiate halls. Steep slate gables, stone trim, dormers, ivy, a court.
// =================================================================================================

/**
 * One gabled hall: brick body on a stone plinth, a slate roof with its ridge along `axis`, windows
 * on the long visible face between `w0` and `w1`, and a tall window in the visible gable end.
 */
function hall(parts, glow, rng, { x0, x1, z0, z1, h, rh, axis, brick, roof, w0, w1, dormers = true }) {
  const stone = c('stone');
  parts.push(span(x0, x1, Y, Y + h, z0, z1, brick));
  // The plinth and the eaves course, proud of the brick.
  parts.push(span(x0 - 0.06, x1 + 0.06, Y, Y + 0.45, z0 - 0.06, z1 + 0.06, c('stoneShade')));
  // Stopped 0.015 short of the wall's own top: level with it, the two tops tie under the roof.
  parts.push(span(x0 - 0.08, x1 + 0.08, Y + h - 0.22, Y + h - 0.015, z0 - 0.08, z1 + 0.08, stone));
  const o = 0.22;                // the eaves' overhang
  const along = axis === 'x';
  const [slopes, ends] = along
    ? gable(x0 - 0.02, x1 + 0.02, z0 - o, z1 + o, Y + h, rh, 'x', roof, brick)
    : gable(x0 - o, x1 + o, z0 - 0.02, z1 + 0.02, Y + h, rh, 'z', roof, brick);
  parts.push(slopes, ends);
  // The long face: two storeys of stone-framed windows.
  const face = along ? 'z' : 'x';
  const at = along ? z1 : x1;
  const cols = Math.max(1, Math.round((w1 - w0) / 1.25));
  const rows = h > 4.1 ? 3 : 2;
  const frame = face === 'z' ? quadZ : quadX;
  const du = (w1 - w0) / cols;
  for (let i = 0; i < cols; i++) {
    for (let j = 0; j < rows; j++) {
      const lo = Y + 0.75 + j * ((h - 1.1) / rows);
      const hi = lo + (h - 1.1) / rows - 0.42;
      parts.push(frame(w0 + du * i + du * 0.2, w0 + du * (i + 1) - du * 0.2, lo - 0.08, hi + 0.08, at + 0.012, stone));
      const lit = rng.chance(0.2);
      (lit ? glow : parts).push(frame(w0 + du * i + du * 0.27, w0 + du * (i + 1) - du * 0.27, lo, hi, at + 0.03, lit ? c('lit') : c('glass')));
    }
  }
  // The gable end the camera sees: one tall arched window and a little vent in the peak.
  const gAt = along ? x1 : z1;
  const gMid = along ? (z0 + z1) / 2 : (x0 + x1) / 2;
  const litEnd = rng.chance(0.35);
  arch(litEnd ? glow : parts, along ? 'x' : 'z', gAt, gMid, Y + 1.1, 1.0, h - 1.5, c(litEnd ? 'lit' : rng.chance(0.5) ? 'glass' : 'glassBlue'), null, 0.03);
  arch(parts, along ? 'x' : 'z', gAt, gMid, Y + 1.0, 1.3, h - 1.42, stone, null, 0.012);
  // Dormers on the slope the camera sees, and chimneys on the ridge.
  const len = along ? x1 - x0 : z1 - z0;
  const depth = along ? z1 - z0 : x1 - x0;
  if (dormers) {
    const n = Math.max(1, Math.floor((w1 - w0) / 2.6));
    for (let i = 0; i < n; i++) {
      const u = w0 + ((i + 0.5) / n) * (w1 - w0);
      const near = (along ? z1 : x1) - depth * 0.08;
      const far = (along ? z1 : x1) - depth * 0.36;
      const top = Y + h + rh * 0.62;
      const body = along ? span(u - 0.42, u + 0.42, Y + h, top, far, near, brick) : span(far, near, Y + h, top, u - 0.42, u + 0.42, brick);
      parts.push(body);
      parts.push(...(along
        ? gable(u - 0.52, u + 0.52, far, near + 0.1, top, 0.42, 'z', roof, brick)
        : gable(far, near + 0.1, u - 0.52, u + 0.52, top, 0.42, 'x', roof, brick)));
      const lit = rng.chance(0.3);
      (lit ? glow : parts).push(along
        ? quadZ(u - 0.26, u + 0.26, top - 0.62, top - 0.08, near + 0.02, lit ? c('lit') : c('glass'))
        : quadX(u - 0.26, u + 0.26, top - 0.62, top - 0.08, near + 0.02, lit ? c('lit') : c('glass')));
    }
  }
  const stacks = rng.int(1, 2);
  for (let i = 0; i < stacks; i++) {
    const t = (i + 0.5) / stacks + rng.range(-0.12, 0.12);
    const px = along ? x0 + len * t : (x0 + x1) / 2;
    const pz = along ? (z0 + z1) / 2 : z0 + len * t;
    parts.push(box(0.55, rh + 0.7, 0.55, px, Y + h, pz, c('chimney')));
    parts.push(box(0.68, 0.12, 0.68, px, Y + h + rh + 0.7, pz, c('stoneDark')));
  }
}

function createCollegiate(block, rng) {
  const s = site(block);
  const parts = [];
  const glow = [];
  const brick = tint(rng.pick(['brickRed', 'brickDark', 'brickOrange', 'brickBrown']), rng);
  const roof = tint(rng.pick(['slate', 'slateGreen', 'slateBlue', 'slatePurple']), rng);
  parts.push(span(s.x0 + 0.9, s.x1 - 0.9, Y - 0.04, Y, s.z0 + 0.9, s.z1 - 0.9, c('paving')));

  const hd = rng.range(3.7, 4.5);          // the main hall's depth, along the −Z edge
  const hh = rng.range(3.5, 4.7);
  const rh = rng.range(1.7, 2.4);
  const ww = rng.range(3.5, 4.3);          // the wing's width, along the −X edge
  const wh = hh - rng.range(0.2, 0.8);
  const wz1 = Math.min(s.az1, s.az0 + hd + rng.range(4.2, 7.2));
  hall(parts, glow, rng, { x0: s.ax0, x1: s.ax1, z0: s.az0, z1: s.az0 + hd, h: hh, rh, axis: 'x', brick, roof, w0: s.ax0 + ww + 0.3, w1: s.ax1 - 0.3 });
  hall(parts, glow, rng, { x0: s.ax0, x1: s.ax0 + ww, z0: s.az0 + hd - 0.05, z1: wz1, h: wh, rh: rh * 0.9, axis: 'z', brick: tint('brickRed', rng), roof, w0: s.az0 + hd + 0.3, w1: wz1 - 0.3 });

  // What stands in the corner where they meet: a crenellated stair tower or a copper-capped one.
  if (rng.chance(0.65)) {
    const tw = 2.7;
    const th = hh + rh + rng.range(1.2, 2.2);
    const tx0 = s.ax0 + ww - 0.4;
    const tz0 = s.az0 + hd - 0.4;
    // The shaft stops 0.02 under the cap's top: level with it, the two tops tie.
    parts.push(span(tx0, tx0 + tw, Y, Y + th - 0.02, tz0, tz0 + tw, tint('brickDark', rng)));
    parts.push(span(tx0 - 0.07, tx0 + tw + 0.07, Y + th - 0.3, Y + th, tz0 - 0.07, tz0 + tw + 0.07, c('stone')));
    arch(parts, 'z', tz0 + tw, tx0 + tw / 2, Y, 1.1, 1.7, c('dark'), c('stone'));
    windows(parts, glow, rng, 'z', tz0 + tw, tx0 + 0.5, tx0 + tw - 0.5, Y + 2.9, Y + th - 0.5, { cols: 1, rows: 2, gap: 0.5, lit: 0.4 });
    windows(parts, glow, rng, 'x', tx0 + tw, tz0 + 0.5, tz0 + tw - 0.5, Y + 2.9, Y + th - 0.5, { cols: 1, rows: 2, gap: 0.5, lit: 0.4 });
    if (rng.chance(0.5)) {
      for (const [mx, mz] of [[0, 0], [1, 0], [0, 1], [1, 1], [0.5, 0], [0.5, 1], [0, 0.5], [1, 0.5]]) {
        parts.push(box(0.5, 0.45, 0.5, tx0 + 0.25 + mx * (tw - 0.5), Y + th, tz0 + 0.25 + mz * (tw - 0.5), c('stone')));
      }
    } else {
      parts.push(pyramid(tx0 - 0.1, tx0 + tw + 0.1, tz0 - 0.1, tz0 + tw + 0.1, Y + th, 2.0, c('copper')));
      parts.push(ball(0.16, tx0 + tw / 2, Y + th + 2.05, tz0 + tw / 2, c('gold'), 8));
    }
  } else {
    // Or a gabled entrance bay, standing forward of the hall.
    const bx = rng.range(s.ax0 + ww + 1.8, s.ax1 - 1.8);
    const bz1 = s.az0 + hd + 1.0;
    parts.push(span(bx - 1.3, bx + 1.3, Y, Y + hh + 0.5, s.az0 + hd - 0.3, bz1, brick));
    const [gs, ge] = gable(bx - 1.45, bx + 1.45, s.az0 + hd - 1.6, bz1 + 0.12, Y + hh + 0.5, rh * 0.85, 'z', roof, brick);
    parts.push(gs, ge);
    arch(parts, 'z', bz1, bx, Y, 1.0, 1.6, c('dark'), c('stone'));
    arch(glow, 'z', bz1, bx, Y + 2.7, 0.9, hh - 2.6, c('lit'), null, 0.03);
    arch(parts, 'z', bz1, bx, Y + 2.6, 1.2, hh - 2.5, c('stone'), null, 0.012);
  }

  // Ivy on the faces the camera sees.
  for (let i = rng.int(2, 4); i > 0; i--) {
    if (rng.chance(0.5)) ivy(parts, rng, 'z', s.az0 + hd, rng.range(s.ax0 + ww + 0.8, s.ax1 - 0.8), Y, { w: rng.range(1.2, 2.2), h: rng.range(1.8, hh - 0.4), layer: i });
    else ivy(parts, rng, 'x', s.ax0 + ww, rng.range(s.az0 + hd + 0.8, wz1 - 0.6), Y, { w: rng.range(1.2, 2.0), h: rng.range(1.6, wh - 0.4), layer: i });
  }
  ivy(parts, rng, 'x', s.ax1, rng.range(s.az0 + 0.9, s.az0 + hd - 0.9), Y, { w: 1.6, h: hh - 0.6 });

  // The court: a lawn with a tree, a hedge on its two open sides with a gate left in each.
  const lx0 = s.ax0 + ww + 0.7;
  const lz0 = s.az0 + hd + 1.5;
  if (s.ax1 - lx0 > 2 && s.az1 - lz0 > 2) {
    parts.push(span(lx0, s.ax1 - 0.5, Y, Y + 0.05, lz0, s.az1 - 0.5, tint('lawn', rng)));
    parts.push(...treeParts(rng.range(lx0 + 1.3, s.ax1 - 1.8), rng.range(lz0 + 1.3, s.az1 - 1.8), rng, { low: 3.2, high: 4.6 }));
    if (rng.chance(0.5)) parts.push(...treeParts(lx0 + 0.9, s.az1 - 1.2, rng, { low: 2.6, high: 3.4 }));
  }
  const gx = rng.range(lx0 + 1.2, s.ax1 - 2.4);
  hedge(parts, rng, lx0, gx, s.az1 - 0.3, s.az1);
  hedge(parts, rng, gx + 1.3, s.ax1, s.az1 - 0.3, s.az1);
  const gz = rng.range(lz0 + 1.0, s.az1 - 2.6);
  hedge(parts, rng, s.ax1 - 0.3, s.ax1, s.az0 + hd + 0.4, gz);
  hedge(parts, rng, s.ax1 - 0.3, s.ax1, gz + 1.3, s.az1 - 0.3);
  if (wz1 < s.az1 - 1.6) bikeRack(parts, rng, s.ax0 + ww / 2, wz1 + 0.8, 0, rng.int(1, 3));
  else bikeRack(parts, rng, s.ax0 + ww + 1.3, s.az0 + hd + 0.75, 0, rng.int(1, 2));
  parts.push(...benchParts(lx0 + 0.2, (lz0 + s.az1) / 2, Y, Math.PI / 2, rng));

  return assemble('campus-collegiate', block, parts, glow);
}

// =================================================================================================
// Look 2: modernist concrete faculty. A slab on pilotis with fins, a lecture theatre, a plaza.
// =================================================================================================

function foodTruck(parts, glow, rng, x, z, yaw) {
  const made = [];
  const body = c('truckBody');
  made.push(span(-1.5, 0.9, 0.35, 1.75, -0.62, 0.62, body), span(0.9, 1.55, 0.35, 1.25, -0.6, 0.6, body));
  made.push(span(-1.5, 0.9, 0.62, 0.86, -0.635, 0.635, c('truckStripe')));
  made.push(span(0.95, 1.56, 0.85, 1.2, -0.56, 0.56, c('glass')));
  made.push(span(-1.6, 1.0, 1.75, 1.83, -0.7, 0.7, c('awningStripe')));
  // The serving hatch on the kerb side (local +z), its awning propped open over it.
  made.push(quad4(-1.1, 0.5, 1.55, 1.9, 0.62, 1.25, c(rng.pick(['awningRed', 'awningGreen', 'accentOrange']))));
  for (const wx of [-1.0, 1.05]) {
    for (const wz of [-0.6, 0.6]) {
      const tyre = new THREE.CylinderGeometry(0.3, 0.3, 0.2, 10);
      tyre.rotateX(Math.PI / 2);
      tyre.translate(wx, 0.3, wz);
      made.push(round(tyre, c('rubber')));
    }
  }
  const hatch = [quadZ(-1.0, 0.4, 0.95, 1.5, 0.64, c('litWarm'))];
  for (const [list, geos] of [[parts, made], [glow, hatch]]) {
    for (const g of geos) { g.rotateY(yaw); g.translate(x, Y, z); list.push(g); }
  }
}
/** A sloping awning panel: high at the wall (z = za, y = yHi), low at its lip (z = zb, y = yLo). */
function quad4(xa, xb, yLo, yHi, za, zb, col) {
  return convex([[xa, yHi, za], [xb, yHi, za], [xb, yLo, zb], [xa, yLo, zb], [xa, yHi - 0.08, za], [xb, yHi - 0.08, za], [xb, yLo - 0.08, zb], [xa, yLo - 0.08, zb]],
    [[0, 1, 2], [0, 2, 3], [4, 6, 5], [4, 7, 6], [3, 2, 6], [3, 6, 7], [0, 3, 7], [0, 7, 4], [1, 5, 6], [1, 6, 2]], col);
}

function createFaculty(block, rng) {
  const s = site(block);
  const parts = [];
  const glow = [];
  const conc = tint(rng.pick(['concrete', 'concreteWarm', 'concreteLight']), rng);
  const dark = tint('concreteDark', rng);
  const accentName = rng.pick(['accentOrange', 'accentTeal', 'accentYellow', 'accentRed', 'accentBlue']);
  const accent = c(accentName);
  parts.push(span(s.x0 + 0.9, s.x1 - 0.9, Y - 0.04, Y, s.z0 + 0.9, s.z1 - 0.9, c('paving')));
  // Paving joints: a few darker bands across the plaza.
  for (let i = 1; i < 5; i++) parts.push(quadY(s.x0 + 0.9, s.x1 - 0.9, s.z0 + 0.9 + i * 2.3, s.z0 + 1.0 + i * 2.3, Y + 0.012, c('pavingDark')));

  const floors = rng.int(2, 4);
  const fh = 1.3;
  const pil = 2.1;
  const H = pil + floors * fh;
  const D = rng.range(3.9, 4.5);
  const stair = 1.7;
  const bx0 = s.ax0 + stair - 0.2;
  const bx1 = s.ax1;
  const bz0 = s.az0;
  const bz1 = s.az0 + D;

  // The pilotis, and the glazed lobby set back between them.
  const bays = Math.round((bx1 - bx0) / 1.9);
  for (let i = 0; i <= bays; i++) {
    const px = bx0 + 0.3 + (i / bays) * (bx1 - bx0 - 0.6);
    for (const pz of [bz0 + 0.4, bz1 - 0.4]) parts.push(box(0.36, pil, 0.36, px, Y, pz, c('pilotis')));
  }
  const lobby0 = bx0 + (bx1 - bx0) * rng.range(0.15, 0.35);
  const lobby1 = lobby0 + (bx1 - bx0) * 0.42;
  parts.push(span(lobby0, lobby1, Y, Y + pil, bz0 + 0.9, bz1 - 0.9, c('glassBlue')));
  glow.push(quadZ(lobby0 + 0.2, lobby1 - 0.2, Y + 0.25, Y + pil - 0.3, bz1 - 0.88, c('litWarm')));
  // The slab, its roof and what sits on it.
  parts.push(span(bx0, bx1, Y + pil, Y + H, bz0, bz1, conc));
  parts.push(span(bx0 - 0.25, bx1 + 0.25, Y + H, Y + H + 0.2, bz0 - 0.25, bz1 + 0.25, dark));
  parts.push(span(bx0 + 0.1, bx1 - 0.1, Y + H + 0.2, Y + H + 0.26, bz0 + 0.1, bz1 - 0.1, c('roofDeck')));
  parts.push(box(rng.range(1.6, 2.6), 0.8, 1.5, rng.range(bx0 + 2, bx1 - 2), Y + H + 0.26, bz0 + 1.6, c('plant')));
  parts.push(box(0.9, 0.5, 0.9, rng.range(bx0 + 1, bx1 - 1), Y + H + 0.26, bz1 - 1.1, c('plant')));
  // The +Z face: a ribbon of glass to each floor, an accent spandrel under some, fins between bays.
  const finPitch = (bx1 - bx0) / Math.round((bx1 - bx0) / 0.85);
  const nb = Math.round((bx1 - bx0) / finPitch);
  for (let f = 0; f < floors; f++) {
    const fy = Y + pil + f * fh;
    parts.push(quadZ(bx0 + 0.12, bx1 - 0.12, fy + 0.42, fy + 1.08, bz1 + 0.02, c('glass')));
    for (let i = 0; i < nb; i++) {
      const a = bx0 + i * finPitch + 0.12;
      const b = bx0 + (i + 1) * finPitch - 0.12;
      if (rng.chance(0.22)) parts.push(quadZ(a, b, fy + 0.08, fy + 0.4, bz1 + 0.02, accent));
      if (rng.chance(0.2)) glow.push(quadZ(a, b, fy + 0.44, fy + 1.06, bz1 + 0.035, c(rng.chance(0.7) ? 'lit' : 'litCool')));
    }
  }
  for (let i = 0; i <= nb; i++) {
    parts.push(span(bx0 + i * finPitch - 0.06, bx0 + i * finPitch + 0.06, Y + pil - 0.15, Y + H + 0.02, bz1, bz1 + 0.38, tint('concreteLight', rng, { l: 0.02 })));
  }
  // The +X end: blank board-marked concrete with the building's number painted two storeys high.
  const label = `${rng.pick(['A', 'B', 'C', 'D', 'E', 'F', 'H', 'K', 'M'])}${rng.int(1, 9)}`;
  const px = Math.min(0.5, (H - pil - 0.8) / 5, (D - 1.3) / (textWidth(label, 1)));
  // On a panel of the accent colour, in near-black: painted straight on the concrete, the yellow one
  // could not be read at all.
  const tw = textWidth(label, px);
  const ly = Y + pil + (H - pil) / 2;
  const lz = (bz0 + bz1) / 2 + 0.3;
  parts.push(quadX(lz - tw / 2 - 0.3, lz + tw / 2 + 0.3, ly - px * 2.5 - 0.3, ly + px * 2.5 + 0.3, bx1 + 0.035, accent));
  parts.push(...text(label, px, c('signBoard'), { x: bx1 + 0.055, y: ly, z: lz, face: 'x' }));
  for (let f = 0; f < floors; f++) parts.push(quadX(bz0 + 0.3, bz0 + 0.75, Y + pil + f * fh + 0.3, Y + pil + f * fh + 1.1, bx1 + 0.02, c('glass')));
  // The stair tower at the −X end, taller than the slab, with one lit slot up its face.
  parts.push(span(s.ax0, s.ax0 + stair, Y, Y + H + 1.1, bz0 + 0.3, bz1 + 0.55, dark));
  parts.push(span(s.ax0 - 0.06, s.ax0 + stair + 0.06, Y + H + 1.1, Y + H + 1.24, bz0 + 0.24, bz1 + 0.61, c('roofDeck')));
  glow.push(quadZ(s.ax0 + stair / 2 - 0.16, s.ax0 + stair / 2 + 0.16, Y + 0.6, Y + H + 0.7, bz1 + 0.57, c('lit')));
  parts.push(quadX(bz0 + 1.0, bz1 - 0.2, Y + H + 0.25, Y + H + 0.85, s.ax0 + stair + 0.02, accent));

  // The lecture theatre in front of the −X half: a drum under a copper cone, or a raked wedge.
  const tcx = s.ax0 + 2.9;
  const tcz = s.az1 - 2.9;
  if (rng.chance(0.5)) {
    const r = rng.range(2.3, 2.7);
    const th = rng.range(2.3, 2.9);
    parts.push(cyl(r, r, th, tcx, Y, tcz, tint('concreteWarm', rng), 24));
    parts.push(cyl(r + 0.12, r + 0.12, 0.22, tcx, Y + th, tcz, dark, 24));
    parts.push(cyl(0.7, r, 0.9, tcx, Y + th + 0.22, tcz, c('copper'), 24));
    parts.push(cyl(0.72, 0.72, 0.35, tcx, Y + th + 1.12, tcz, c('glassBlue'), 12));
    glow.push(cyl(r + 0.02, r + 0.02, 0.32, tcx, Y + th - 0.7, tcz, c('litWarm'), 24, true));
    parts.push(span(tcx + 0.6, tcx + 2.0, Y, Y + 2.0, tcz + r - 0.9, tcz + r + 0.25, dark));
    parts.push(quadZ(tcx + 0.85, tcx + 1.75, Y, Y + 1.7, tcz + r + 0.27, c('dark')));
  } else {
    const wx0 = s.ax0 + 0.2; const wx1 = s.ax0 + 5.6; const wz0 = s.az1 - 5.2; const wz1 = s.az1 - 0.5;
    const lo = 1.7; const hi = rng.range(3.4, 4.0);
    const v = [[wx0, Y, wz0], [wx1, Y, wz0], [wx1, Y, wz1], [wx0, Y, wz1], [wx0, Y + hi, wz0], [wx1, Y + hi, wz0], [wx1, Y + lo, wz1], [wx0, Y + lo, wz1]];
    parts.push(convex(v, [[0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]], tint('concreteWarm', rng)));
    parts.push(convex(v, [[4, 5, 6], [4, 6, 7]], c('copper')));
    parts.push(quadZ(wx0 + 0.4, wx1 - 0.4, Y + 0.2, Y + lo - 0.25, wz1 + 0.02, c('glassBlue')));
    glow.push(quadZ(wx0 + 1.6, wx1 - 1.6, Y + 0.25, Y + lo - 0.3, wz1 + 0.035, c('litWarm')));
    // Raking fins down the +X flank.
    for (let i = 0; i < 5; i++) {
      const fz = wz0 + 0.5 + i * ((wz1 - wz0 - 1) / 4);
      const top = hi + (lo - hi) * ((fz - wz0) / (wz1 - wz0));
      parts.push(span(wx1, wx1 + 0.3, Y, Y + top + 0.15, fz - 0.07, fz + 0.07, dark));
    }
  }
  // A covered way from the lobby out to the kerb.
  // With a lunch truck on the plaza the way keeps to its leftmost line, which leaves the truck 4 units of kerb.
  const truck = rng.chance(0.5);
  const wayX = truck ? tcx + 3.6 : Math.max(tcx + 3.6, Math.min(lobby1 - 0.8, s.ax1 - 3.2));
  parts.push(span(wayX - 0.75, wayX + 0.75, Y + 2.25, Y + 2.4, bz1 + 0.4, s.az1 - 0.1, accent));
  for (const pz of [bz1 + 1.2, (bz1 + s.az1) / 2 + 0.4, s.az1 - 0.5]) {
    for (const sx of [-0.6, 0.6]) parts.push(box(0.1, 2.25, 0.1, wayX + sx, Y, pz, c('steelDark')));
  }
  // The plaza: planters, a tree, bikes, and sometimes a lunch truck.
  const qx = s.ax1 - 1.6;
  for (const pz of truck ? [bz1 + 2.0] : [bz1 + 2.0, s.az1 - 1.2]) {
    parts.push(span(qx - 1.0, qx + 1.0, Y, Y + 0.5, pz - 0.4, pz + 0.4, dark));
    parts.push(span(qx - 0.88, qx + 0.88, Y + 0.5, Y + 0.85, pz - 0.28, pz + 0.28, tint('hedge', rng)));
  }
  parts.push(...treeParts(qx, (bz1 + 2.0 + s.az1 - 1.2) / 2, rng, { low: 3.0, high: 4.2 }));
  if (truck) foodTruck(parts, glow, rng, s.ax1 - 2.1, s.az1 - 1.0, 0);
  else bikeRack(parts, rng, wayX + 2.0, s.az1 - 0.6, 0, 3);

  return assemble('campus-faculty', block, parts, glow);
}

// =================================================================================================
// Look 3: student row houses. A terrace of painted houses with porches, a yard, a corner shop.
// =================================================================================================

const HOUSE_PAINT = ['houseMustard', 'houseSage', 'houseBlue', 'houseTerracotta', 'houseCream', 'housePlum', 'houseBrick', 'houseTeal'];
const SHOPS = ['PIZZA', 'BOOKS', 'CAFE', 'BIKES', 'TACOS', 'VINYL', 'COPY', 'RAMEN'];

/**
 * One house, built facing local +Z with its front wall on z = 0 and centred on x = 0, then turned
 * to face +X if asked and set down. `w` wide, `d` deep.
 */
function house(parts, glow, rng, { w, d, at, mid, face, paint, flank = false }) {
  const P = [];
  const G = [];
  const storeys = rng.int(2, 3);
  const fh = 1.5;
  const h = storeys * fh + 0.25;
  const wall = tint(paint, rng, { l: 0.04 });
  const trim = c('houseTrim');
  const roofCol = tint(rng.chance(0.3) ? 'houseRoofRed' : 'houseRoof', rng);
  const half = w / 2 - 0.04;
  P.push(span(-half, half, 0, h, -d, 0, wall));
  const kind = rng.pick(['front', 'front', 'side', 'flat']);
  if (kind === 'front') {
    const [sl, en] = gable(-half - 0.1, half + 0.1, -d, 0.18, h, w * 0.42, 'z', roofCol, wall);
    P.push(sl, en);
    (rng.chance(0.4) ? G : P).push(quadZ(-0.28, 0.28, h + 0.12, h + 0.62, 0.2, rng.chance(0.4) ? c('lit') : c('glass')));
    P.push(quadZ(-0.36, 0.36, h + 0.06, h + 0.68, 0.19, trim));
  } else if (kind === 'side') {
    const [sl, en] = gable(-half, half, -d, 0.2, h, 1.15, 'x', roofCol, wall);
    P.push(sl, en);
    P.push(span(-0.45, 0.45, h, h + 0.8, -d * 0.35, -0.1, wall));
    const [ds, de] = gable(-0.55, 0.55, -d * 0.4, 0, h + 0.8, 0.4, 'z', roofCol, wall);
    P.push(ds, de, quadZ(-0.25, 0.25, h + 0.15, h + 0.7, -0.08, c('glass')));
  } else {
    P.push(span(-half - 0.08, half + 0.08, h, h + 0.22, -d - 0.02, 0.14, trim));
    P.push(span(-half + 0.12, half - 0.12, h + 0.22, h + 0.27, -d + 0.15, -0.1, c('roofDeck')));
  }
  if (rng.chance(0.6)) P.push(box(0.4, 1.1, 0.4, rng.pick([-1, 1]) * (half - 0.45), h + 0.3, -d * rng.range(0.45, 0.8), c('chimney')));
  // The front: a door to one side, a window beside it, two windows a floor above.
  const doorSide = rng.pick([-1, 1]);
  const dx = doorSide * half * 0.5;
  const dw = Math.min(0.33, half * 0.32);   // a narrow house gets a narrow door: at full size it met the window
  const base = 0.32;                         // the porch floor
  P.push(quadZ(dx - dw - 0.09, dx + dw + 0.09, base, base + 1.72, 0.012, trim));
  P.push(quadZ(dx - dw, dx + dw, base, base + 1.62, 0.03, c(rng.pick(['doorRed', 'doorBlue', 'doorGreen', 'doorYellow', 'woodDark']))));
  const win = (x, y, ww, hh) => {
    P.push(quadZ(x - ww / 2 - 0.09, x + ww / 2 + 0.09, y - 0.09, y + hh + 0.09, 0.012, trim));
    const lit = rng.chance(0.25);
    (lit ? G : P).push(quadZ(x - ww / 2, x + ww / 2, y, y + hh, 0.03, lit ? c(rng.chance(0.2) ? 'neonPink' : 'lit') : c('glass')));
  };
  win(-doorSide * half * 0.5, base + 0.55, Math.min(0.62, half * 0.52), 0.95);
  const bay = rng.chance(0.35);
  for (let f = 1; f < storeys; f++) {
    if (bay && f === 1) {
      P.push(span(-0.6, 0.6, f * fh + 0.35, f * fh + 1.45, 0, 0.36, trim));
      P.push(quadZ(-0.5, 0.5, f * fh + 0.5, f * fh + 1.32, 0.375, c('glass')));
      continue;
    }
    for (const sx of [-1, 1]) win(sx * half * 0.5, f * fh + 0.5, Math.min(0.56, half * 0.5), 0.9);
  }
  // The porch: boards, two posts, a lean-to roof, a step, and what students leave on it.
  const pd = 1.05;
  P.push(span(-half + 0.08, half - 0.08, 0, base, 0, pd, c('porch')));
  P.push(span(dx - dw - 0.1, dx + dw + 0.1, 0, base * 0.5, pd, pd + 0.3, c('stoneShade')));
  for (const sx of [-1, 1]) P.push(box(0.1, 2.0, 0.1, sx * (half - 0.15), base, pd - 0.1, trim));
  P.push(quad4(-half, half, 2.25, 2.55, 0, pd + 0.12, tint(rng.chance(0.5) ? 'houseRoof' : paint, rng, { l: 0.03 })));
  P.push(span(-doorSide * (half - 0.12), -doorSide * 0.1, base + 0.62, base + 0.7, pd - 0.14, pd - 0.07, trim));
  const prop = rng.pick(['couch', 'bike', 'bin', 'none']);
  const ox = -doorSide * (half - 0.72);
  if (prop === 'couch') {
    P.push(span(ox - 0.5, ox + 0.5, base, base + 0.36, 0.1, 0.56, c('couch')), span(ox - 0.5, ox + 0.5, base + 0.36, base + 0.7, 0.1, 0.24, c('couch')));
  } else if (prop === 'bike') {
    P.push(...bike(ox, base, 0.5, rng.range(-0.2, 0.2), c(rng.pick(['bike', 'bikeBlue', 'accentYellow']))));
  } else if (prop === 'bin') {
    P.push(span(ox - 0.2, ox + 0.2, base, base + 0.62, 0.15, 0.55, c('bin')));
  }
  if (rng.chance(0.35)) ivy(P, rng, 'z', 0, -doorSide * (half - 0.5), base, { w: 0.9, h: h - 0.6 });
  // The end of a row shows its flank to the camera (local +x for a row facing +Z, −x for one facing
  // +X): windows there, so the last house is not a blank slab of paint.
  if (flank) {
    const sx = face === 'z' ? half : -half;
    const dir = Math.sign(sx);
    for (let f = 0; f < storeys; f++) {
      for (const zc of [-d * 0.3, -d * 0.7]) {
        const y0 = f * fh + (f ? 0.5 : 0.85);
        const pane = (grow, out, col) => quad([sx + dir * out, y0 - grow, zc - 0.3 - grow], [sx + dir * out, y0 - grow, zc + 0.3 + grow],
          [sx + dir * out, y0 + 0.9 + grow, zc + 0.3 + grow], [sx + dir * out, y0 + 0.9 + grow, zc - 0.3 - grow], [dir, 0, 0], col);
        P.push(pane(0.09, 0.012, trim));
        const lit = rng.chance(0.3);
        (lit ? G : P).push(pane(0, 0.03, lit ? c('lit') : c('glass')));
      }
    }
  }
  for (const [list, geos] of [[parts, P], [glow, G]]) {
    for (const g of geos) {
      if (face === 'x') { g.rotateY(Math.PI / 2); g.translate(at, Y, mid); } else g.translate(mid, Y, at);
      list.push(g);
    }
  }
  return h;
}

/** A two-storey corner shop: brick over a glazed front, an awning and a lit sign on both street faces. */
function cornerShop(parts, glow, rng, x0, x1, z0, z1) {
  const h = 3.7;
  const wall = tint(rng.pick(['brickRed', 'brickBrown', 'houseCream']), rng);
  parts.push(span(x0, x1, Y, Y + h, z0, z1, wall));
  parts.push(span(x0 - 0.08, x1 + 0.08, Y + h, Y + h + 0.25, z0 - 0.08, z1 + 0.08, c('houseTrim')));
  parts.push(span(x0 + 0.15, x1 - 0.15, Y + h + 0.25, Y + h + 0.3, z0 + 0.15, z1 - 0.15, c('roofDeck')));
  const word = rng.pick(SHOPS);
  const awn = c(rng.pick(['awningRed', 'awningGreen', 'accentOrange', 'accentBlue']));
  const sign = c(rng.pick(['lit', 'neonPink', 'neonTeal', 'litWarm']));
  // +Z front.
  parts.push(quadZ(x0 + 0.25, x1 - 0.25, Y + 0.3, Y + 1.75, z1 + 0.02, c('glassBlue')));
  glow.push(quadZ(x0 + 0.45, x1 - 1.3, Y + 0.45, Y + 1.6, z1 + 0.035, c('litWarm')));
  parts.push(quadZ(x1 - 1.1, x1 - 0.4, Y, Y + 1.7, z1 + 0.04, c('woodDark')));
  parts.push(quad4(x0 + 0.1, x1 - 0.1, Y + 1.8, Y + 2.25, z1, z1 + 0.85, awn));
  parts.push(quadZ(x0 + 0.2, x1 - 0.2, Y + 2.35, Y + 3.05, z1 + 0.02, c('signBoard')));
  const pz = Math.min(0.12, (x1 - x0 - 0.7) / textWidth(word, 1));
  glow.push(...text(word, pz, sign, { x: (x0 + x1) / 2, y: Y + 2.7, z: z1 + 0.04, face: 'z' }));
  // +X front.
  parts.push(quadX(z0 + 0.3, z1 - 0.3, Y + 0.3, Y + 1.75, x1 + 0.02, c('glassBlue')));
  glow.push(quadX(z0 + 0.5, z1 - 0.5, Y + 0.45, Y + 1.6, x1 + 0.035, c('litWarm')));
  parts.push(convex([[x1, Y + 2.25, z0 + 0.1], [x1, Y + 2.25, z1 - 0.1], [x1 + 0.85, Y + 1.8, z1 - 0.1], [x1 + 0.85, Y + 1.8, z0 + 0.1],
    [x1, Y + 2.17, z0 + 0.1], [x1, Y + 2.17, z1 - 0.1], [x1 + 0.85, Y + 1.72, z1 - 0.1], [x1 + 0.85, Y + 1.72, z0 + 0.1]],
  [[0, 1, 2], [0, 2, 3], [4, 6, 5], [4, 7, 6], [3, 2, 6], [3, 6, 7], [0, 3, 7], [0, 7, 4], [1, 5, 6], [1, 6, 2]], awn));
  windows(parts, glow, rng, 'x', x1, z0 + 0.3, z1 - 0.3, Y + 2.4, Y + 3.4, { cols: Math.max(1, Math.round((z1 - z0) / 1.4)), rows: 1, lit: 0.35 });
  return h;
}

function createRowHouses(block, rng) {
  const s = site(block);
  const parts = [];
  const glow = [];
  parts.push(span(s.x0 + 0.9, s.x1 - 0.9, Y - 0.04, Y, s.z0 + 0.9, s.z1 - 0.9, c('lot')));
  const paints = [...HOUSE_PAINT];
  const nextPaint = () => paints.splice(rng.int(0, paints.length - 1), 1)[0] ?? rng.pick(HOUSE_PAINT);
  const dA = rng.range(4.0, 4.6);
  const shop = rng.chance(0.6);
  const shopW = shop ? rng.range(3.0, 3.6) : 0;
  // Row A along the −Z edge, fronts to +Z.
  let x = s.ax0;
  const end = s.ax1 - shopW;
  while (end - x > 1.6) {
    const left = end - x;
    const w = left < 4.4 ? (left > 3.3 ? left / 2 : left) : rng.range(2.1, 2.8);
    x += w;
    house(parts, glow, rng, { w, d: dA - rng.range(0, 0.3), at: s.az0 + dA - rng.range(0, 0.25), mid: x - w / 2, face: 'z', paint: nextPaint(), flank: !shop && end - x <= 1.6 });
  }
  if (shop) cornerShop(parts, glow, rng, s.ax1 - shopW + 0.05, s.ax1, s.az0, s.az0 + dA + 0.3);
  // Row B down the −X edge, fronts to +X: two or three houses, or none and a bigger yard.
  const lShape = rng.chance(0.7);
  const dB = 4.0;
  let yardX0 = s.ax0 + 0.3;
  if (lShape) {
    let z = s.az0 + dA + 1.75;
    while (s.az1 - z > 1.6) {
      const left = s.az1 - z;
      const w = left < 4.4 ? (left > 3.4 ? left / 2 : left) : rng.range(2.1, 2.7);
      z += w;
      house(parts, glow, rng, { w, d: dB - rng.range(0, 0.3), at: s.ax0 + dB - rng.range(0, 0.2), mid: z - w / 2, face: 'x', paint: nextPaint(), flank: s.az1 - z <= 1.6 });
    }
    yardX0 = s.ax0 + dB + 1.8;
  }
  // The yard: grass, a tree, a washing line, a picket fence along the two street sides.
  const yz0 = s.az0 + dA + 2.0;
  parts.push(span(yardX0, s.ax1 - 0.35, Y, Y + 0.05, yz0, s.az1 - 0.35, tint('lawn', rng)));
  parts.push(...treeParts(rng.range(yardX0 + 1.2, s.ax1 - 1.6), rng.range(yz0 + 1.2, s.az1 - 1.6), rng, { low: 3.0, high: 4.4 }));
  const fence = c('houseTrim');
  const gateX = rng.range(yardX0 + 0.6, s.ax1 - 2.2);
  for (let fx = yardX0; fx < s.ax1 - 0.1; fx += 0.34) {
    if (fx > gateX && fx < gateX + 1.1) continue;
    parts.push(box(0.14, 0.62, 0.06, fx, Y, s.az1 - 0.15, fence));
  }
  parts.push(span(yardX0, gateX, Y + 0.36, Y + 0.44, s.az1 - 0.2, s.az1 - 0.16, fence), span(gateX + 1.1, s.ax1, Y + 0.36, Y + 0.44, s.az1 - 0.2, s.az1 - 0.16, fence));
  for (let fz = yz0; fz < s.az1 - 0.1; fz += 0.34) parts.push(box(0.06, 0.62, 0.14, s.ax1 - 0.15, Y, fz, fence));
  parts.push(span(s.ax1 - 0.2, s.ax1 - 0.16, Y + 0.36, Y + 0.44, yz0, s.az1 - 0.1, fence));
  // The washing line.
  const lx0 = yardX0 + 0.5; const lx1 = Math.min(lx0 + 3.6, s.ax1 - 1.0); const lz = s.az1 - 1.5;
  parts.push(box(0.08, 1.9, 0.08, lx0, Y, lz, c('wood')), box(0.08, 1.9, 0.08, lx1, Y, lz, c('wood')));
  parts.push(span(lx0, lx1, Y + 1.82, Y + 1.85, lz - 0.015, lz + 0.015, c('steelLight')));
  for (let wx = lx0 + 0.35; wx < lx1 - 0.5; wx += rng.range(0.5, 0.8)) {
    const ww = rng.range(0.3, 0.5);
    parts.push(span(wx, wx + ww, Y + 1.82 - rng.range(0.5, 0.9), Y + 1.82, lz - 0.02, lz + 0.02,
      c(rng.pick(['houseTrim', 'accentRed', 'accentBlue', 'accentYellow', 'houseSage', 'accentTeal']))));
  }
  if (rng.chance(0.6)) parts.push(...bike(s.ax1 - 0.9, Y, yz0 + 0.9, rng.range(0, 3), c('bikeBlue')));
  // Bins by the back gate.
  for (let i = 0; i < 2; i++) parts.push(span(s.ax1 - 1.0 + i * 0.5, s.ax1 - 0.6 + i * 0.5, Y, Y + 0.62, yz0 - 1.3, yz0 - 0.9, c(i ? 'bin' : 'steelDark')));

  return assemble('campus-rowhouses', block, parts, glow);
}

// =================================================================================================
// Look 4: gallery pavilions round a sculpture court. Sawtooth roofs, a copper cube, a kinetic mobile.
// =================================================================================================

const SCULPTURES = ['ring', 'cubes', 'arc', 'sphere', 'twist'];

function sculpture(parts, rng, kind, x, z) {
  parts.push(box(1.1, 0.3, 1.1, x, Y, z, c('concreteDark')));
  const base = Y + 0.3;
  if (kind === 'ring') {
    const g = new THREE.TorusGeometry(1.0, 0.17, 6, 20);
    g.rotateY(rng.range(0.4, 1.1));
    g.translate(x, base + 1.1, z);
    parts.push(round(g, c('accentRed')));
  } else if (kind === 'cubes') {
    let y = base;
    for (const [sz, col] of [[0.95, 'bronze'], [0.72, 'steelLight'], [0.5, 'accentYellow']]) {
      parts.push(tbox(sz, sz, sz, x, y, z, rng.range(0, 1.5), c(col)));
      y += sz;
    }
  } else if (kind === 'arc') {
    const g = new THREE.TorusGeometry(1.3, 0.14, 5, 14, Math.PI);
    g.rotateZ(0.25);
    g.rotateY(rng.range(0.5, 1.0));
    g.translate(x, base - 0.1, z);
    parts.push(round(g, c('copperNew')));
  } else if (kind === 'sphere') {
    parts.push(box(0.6, 0.6, 0.6, x, base, z, c('concrete')));
    parts.push(ball(0.75, x, base + 1.3, z, c('bronze'), 12));
  } else {
    let y = base;
    for (let i = 0; i < 5; i++) {
      const sz = 0.8 - i * 0.11;
      parts.push(tbox(sz, 0.62, sz, x, y, z, i * 0.4, c(i % 2 ? 'steelLight' : 'steel')));
      y += 0.62;
    }
  }
}

function createGalleries(block, rng) {
  const s = site(block);
  const parts = [];
  const glow = [];
  parts.push(span(s.x0 + 0.9, s.x1 - 0.9, Y - 0.04, Y, s.z0 + 0.9, s.z1 - 0.9, c('paving')));
  // The court's chequer: darker flags on alternate squares.
  for (let i = 0; i < 5; i++) {
    for (let j = 0; j < 5; j++) {
      if ((i + j) % 2) continue;
      parts.push(quadY(s.ax0 + 4.6 + i * 1.38, s.ax0 + 4.6 + (i + 1) * 1.38, s.az0 + 4.6 + j * 1.38, s.az0 + 4.6 + (j + 1) * 1.38, Y + 0.012, c('pavingDark')));
    }
  }
  const banner = () => c(rng.pick(['bannerRed', 'bannerBlue', 'bannerGold', 'accentTeal', 'accentOrange']));

  // Pavilion A, along the −Z edge: a white-concrete shed under a sawtooth of north lights.
  const ah = rng.range(2.9, 3.6);
  const aw = rng.range(6.2, 7.2);
  const ad = 4.2;
  const flip = rng.chance(0.5);            // which end of the −Z edge the sawtooth shed takes
  const ax0 = flip ? s.ax1 - aw : s.ax0;
  const az0 = s.az0;
  const wallA = tint('concreteLight', rng);
  parts.push(span(ax0, ax0 + aw, Y, Y + ah, az0, az0 + ad, wallA));
  const teeth = Math.round(aw / 1.75);
  for (let i = 0; i < teeth; i++) {
    // Each tooth: a long shallow back and a steep glazed face toward +X, so the camera sees both
    // the glass and the zigzag of the gable end. (Upright glass facing the camera read as a row of
    // billboards with no roof behind them.)
    const ta = ax0 + (i / teeth) * aw; const tb = ax0 + ((i + 1) / teeth) * aw; const th = 1.0;
    const ap = lerpN(ta, tb, 0.7);
    const v = [[ta, Y + ah, az0], [tb, Y + ah, az0], [ap, Y + ah + th, az0], [ta, Y + ah, az0 + ad], [tb, Y + ah, az0 + ad], [ap, Y + ah + th, az0 + ad]];
    parts.push(convex(v, [[0, 2, 5], [0, 5, 3]], c('plant')));
    parts.push(convex(v, [[0, 1, 2], [3, 4, 5]], wallA));
    const litTooth = rng.chance(0.3);
    (litTooth ? glow : parts).push(convex(v, [[1, 2, 5], [1, 5, 4]], c(litTooth ? 'lit' : 'glassBlue')));
  }
  parts.push(quadZ(ax0 + 0.5, ax0 + 2.4, Y, Y + 2.2, az0 + ad + 0.02, c('glassBlue')));
  glow.push(quadZ(ax0 + 0.7, ax0 + 2.2, Y + 0.2, Y + 2.0, az0 + ad + 0.035, c('litWarm')));
  for (let i = 0; i < 2; i++) {
    const bxm = ax0 + 3.4 + i * 1.6;
    if (bxm + 0.5 > ax0 + aw - 0.2) break;
    parts.push(quadZ(bxm - 0.45, bxm + 0.45, Y + 0.7, Y + ah - 0.3, az0 + ad + 0.02, banner()));
  }
  parts.push(...text('ART', 0.2, c('signBoard'), { x: ax0 + aw + 0.03, y: Y + ah - 0.9, z: az0 + ad / 2, face: 'x' }));

  // Pavilion B, the other end of the −Z edge: a copper cube with one great window, raised on a recessed base.
  const bw = 11.5 - aw - 0.7;
  const bx0 = flip ? s.ax0 : s.ax1 - bw;
  const bh = rng.range(3.8, 4.8);
  const clad = tint(rng.chance(0.6) ? 'copperNew' : 'copper', rng);
  parts.push(span(bx0 + 0.35, bx0 + bw - 0.35, Y, Y + 1.1, az0 + 0.35, az0 + 3.6, c('glass')));
  parts.push(span(bx0, bx0 + bw, Y + 1.1, Y + bh, az0, az0 + 4.0, clad));
  parts.push(span(bx0 + 0.12, bx0 + bw - 0.12, Y + bh, Y + bh + 0.06, az0 + 0.12, az0 + 3.88, c('roofDeck')));
  for (let k = 1; k < 5; k++) parts.push(quadZ(bx0 + (k / 5) * bw - 0.02, bx0 + (k / 5) * bw + 0.02, Y + 1.1, Y + bh, az0 + 4.012, c('bronzeDark')));
  glow.push(quadZ(bx0 + bw * 0.22, bx0 + bw * 0.78, Y + 1.7, Y + bh - 0.6, az0 + 4.03, c('lit')));
  parts.push(quadX(az0 + 0.6, az0 + 3.4, Y + 1.6, Y + bh - 0.5, bx0 + bw + 0.02, c('glass')));
  glow.push(quadZ(bx0 + 0.6, bx0 + bw - 0.6, Y + 0.15, Y + 0.95, az0 + 3.62, c('litWarm')));

  // Pavilion C, down the −X edge: a barrel-vaulted hall with a glazed end, or a drum.
  const cz0 = az0 + 5.4;
  const cz1 = s.az1 - rng.range(0, 1.4);
  const cw = 3.8;
  const ch = rng.range(2.4, 3.0);
  const wallC = tint(rng.pick(['concreteWarm', 'brickRed', 'stone']), rng);
  parts.push(span(s.ax0, s.ax0 + cw, Y, Y + ch, cz0, cz1, wallC));
  // The vault runs along z here, so it is built along x and turned.
  const roofC = vault(-(cz1 - cz0) / 2 - 0.15, (cz1 - cz0) / 2 + 0.15, 0, cw / 2, 0, cw * 0.35, c(rng.chance(0.5) ? 'copper' : 'slate'));
  roofC.rotateY(Math.PI / 2);
  roofC.translate(s.ax0 + cw / 2, Y + ch, (cz0 + cz1) / 2);
  parts.push(roofC);
  parts.push(span(s.ax0, s.ax0 + cw, Y + ch, Y + ch + 0.02, cz0, cz1, wallC));
  const endWall = new THREE.CircleGeometry(cw / 2, 12, 0, Math.PI);
  endWall.scale(1, 0.7, 1);
  endWall.translate(s.ax0 + cw / 2, Y + ch, cz1 + 0.12);
  parts.push(round(endWall, wallC));
  const fan = new THREE.CircleGeometry(cw / 2 - 0.3, 10, 0, Math.PI);
  fan.scale(1, 0.7, 1);
  fan.translate(s.ax0 + cw / 2, Y + ch, cz1 + 0.17);
  glow.push(round(fan, c('lit')));
  parts.push(quadZ(s.ax0 + cw / 2 - 0.6, s.ax0 + cw / 2 + 0.6, Y, Y + 2.0, cz1 + 0.02, c('dark')));
  windows(parts, glow, rng, 'x', s.ax0 + cw, cz0 + 0.4, cz1 - 0.4, Y + 0.5, Y + ch - 0.3, { cols: Math.max(2, Math.round((cz1 - cz0) / 1.3)), rows: 1, gap: 0.5, lit: 0.3, glass: c('glassBlue') });
  for (let i = 0; i < 2; i++) parts.push(quadX(cz0 + 0.9 + i * 2.3, cz0 + 1.5 + i * 2.3, Y + ch - 0.2, Y + ch + 0.9, s.ax0 + cw + 0.03 + i * 0.001, banner()));

  // The court: three sculptures, a tree, benches.
  const kinds = [...SCULPTURES];
  const spots = [[s.ax0 + 6.2, s.az0 + 6.3], [s.ax1 - 1.9, s.az0 + 6.6], [s.ax0 + 6.6, s.az1 - 1.7]];
  for (const [sx, sz] of spots) sculpture(parts, rng, kinds.splice(rng.int(0, kinds.length - 1), 1)[0], sx + rng.range(-0.3, 0.3), sz + rng.range(-0.3, 0.3));
  parts.push(...treeParts(s.ax1 - 1.4, s.az1 - 1.4, rng, { low: 2.8, high: 3.8 }));
  parts.push(...benchParts(s.ax1 - 3.6, s.az1 - 0.7, Y, Math.PI, rng));
  hedge(parts, rng, s.ax0 + cw + 0.5, s.ax0 + cw + 2.6, s.az1 - 0.3, s.az1, 0.45);

  // The kinetic piece in the middle of the court: a mast with three arms of paddles, turning.
  const pivot = { x: s.ax1 - 3.4, y: Y, z: s.az1 - 3.6 };
  parts.push(cyl(0.07, 0.1, 3.3, pivot.x, Y, pivot.z, c('steelDark'), 6), box(0.9, 0.25, 0.9, pivot.x, Y, pivot.z, c('concreteDark')));
  const built = assemble('campus-galleries', block, parts, glow);
  const arms = [];
  for (const [h, len, col, yaw] of [[3.2, 1.5, 'accentRed', 0], [2.6, 1.15, 'accentYellow', 1.2], [2.0, 0.8, 'accentBlue', 2.3]]) {
    const made = [strut([-len, h, 0], [len, h, 0], 0.035, c('steelDark')),
      tbox(0.55, 0.36, 0.04, len, h - 0.18, 0, 0.5, c(col)), tbox(0.42, 0.42, 0.04, -len, h - 0.2, 0, -0.4, c(col))];
    for (const g of made) { g.rotateY(yaw); g.translate(pivot.x, Y, pivot.z); arms.push(g); }
  }
  const mobile = pivotMesh(arms, { x: pivot.x, y: Y, z: pivot.z }, { name: 'campus-mobile' });
  addMover(built, mobile, (dt) => { mobile.rotation.y += dt * 0.7; });
  return built;
}

// =================================================================================================
// Street dressing: banners on poles down the visible kerbs, and kerbside furniture on filler blocks.
// =================================================================================================

function dress({ blocks, rng }) {
  const parts = [];
  const flags = [];
  const cols = ['seatOrange', 'seatNavy', 'bannerGold', 'accentTeal', 'bannerRed'];
  const pole = (x, z, alongZ) => {
    parts.push(cyl(0.05, 0.07, 3.6, x, Y - 0.03, z, c('pole'), 6));
    parts.push(ball(0.09, x, Y + 3.6, z, c('gold'), 6));
    // The banner hangs in the plane of the kerb, on the block side of the pole.
    parts.push(alongZ ? span(x - 0.03, x + 0.03, Y + 3.3, Y + 3.36, z - 0.62, z) : span(x - 0.62, x, Y + 3.3, Y + 3.36, z - 0.03, z + 0.03, c('pole')));
    flags.push({ x: alongZ ? x : x - 0.6, y: Y + 3.3, z: alongZ ? z - 0.02 : z, yaw: alongZ ? Math.PI / 2 : 0, w: 0.56, h: 1.35, col: c(rng.pick(cols)) });
  };
  for (const b of blocks) {
    if (!b.bounds || b.type === 'river') continue;
    const { x0, x1, z0, z1, cx, cz } = b.bounds;
    for (const off of [-3.6, 3.6]) {
      pole(x1 - 0.3, cz + off, true);
      pole(cx + off, z1 - 0.3, false);
    }
    if (b.type !== 'hood' || b.kit?.slot === 'landmark') continue;
    // Filler blocks: an advertising column or a kiosk on the camera's corner, a hedge tub or two.
    const r = rng.next();
    if (r < 0.4) {
      const kx = x1 - 0.5; const kz = z1 - 0.5;
      parts.push(cyl(0.34, 0.34, 2.1, kx, Y, kz, c('houseCream'), 10), cyl(0.42, 0.42, 0.12, kx, Y + 2.1, kz, c('kiosk'), 10), cyl(0.05, 0.4, 0.3, kx, Y + 2.22, kz, c('kiosk'), 10));
      for (let i = 0; i < 4; i++) {
        const g = new THREE.CylinderGeometry(0.35, 0.35, 0.8, 4, 1, true, i * 1.57 + 0.2, 1.1);
        g.translate(kx, Y + 0.7 + (i % 2) * 0.75, kz);
        parts.push(round(g, c(rng.pick(['poster', 'bannerRed', 'accentTeal', 'bannerBlue', 'accentOrange']))));
      }
    } else if (r < 0.7) {
      const kx = x1 - 0.52; const kz = z1 - 0.52;
      parts.push(box(0.8, 1.9, 0.8, kx, Y, kz, c('kiosk')), box(1.05, 0.12, 1.05, kx, Y + 1.9, kz, c('kioskRoof')));
      parts.push(quadZ(kx - 0.3, kx + 0.3, Y + 0.9, Y + 1.6, kz + 0.41, c('litWarm')), quadX(kz - 0.3, kz + 0.3, Y + 0.9, Y + 1.6, kx + 0.41, c('poster')));
    }
    for (let i = rng.int(0, 2); i > 0; i--) {
      const onX = rng.chance(0.5);
      const t = rng.range(-2.2, 2.2);
      const tx = onX ? x1 - 0.45 : cx + t; const tz = onX ? cz + t : z1 - 0.45;
      parts.push(box(0.6, 0.4, 0.6, tx, Y, tz, c('concreteDark')), box(0.5, 0.38, 0.5, tx, Y + 0.4, tz, c('hedge')));
    }
  }
  const group = new THREE.Group();
  group.name = 'campus-dress';
  if (!parts.length) return { group };
  const solid = new THREE.Mesh(mergeGeometries(parts, false), propMaterial({ smooth: true }));
  parts.forEach((p) => p.dispose());
  solid.name = 'campus-dress-solid';
  const origin = { x: blocks[0].bounds.cx, z: blocks[0].bounds.cz };
  const banners = flagSet(flags, origin, { shape: 'banner', name: 'campus-dress-banners' });
  group.add(solid, banners.mesh);
  return { group, update: banners.update };
}

// =================================================================================================

const TEMPSEED = typeof location !== 'undefined' ? Number(new URLSearchParams(location.search).get('cseed')) : 0; // TEMP
const reseed = (fn) => (block, rng) => fn(block, TEMPSEED ? makeRngTEMP(TEMPSEED) : rng); // TEMP
const fillers0 = [
  { id: 'campus-collegiate', label: 'Midtown: red-brick collegiate halls', create: createCollegiate, glow: glowOf },
  { id: 'campus-faculty', label: 'Midtown: modernist faculty on pilotis', create: createFaculty, glow: glowOf },
  { id: 'campus-rowhouses', label: 'Midtown: student row houses', create: createRowHouses, glow: glowOf },
  { id: 'campus-galleries', label: 'Midtown: gallery pavilions and sculpture court', create: createGalleries, glow: glowOf },
];
const fillers = fillers0.map((f) => ({ ...f, create: Object.defineProperty(reseed(f.create), 'name', { value: f.create.name }) })); // TEMP

export const HOOD = {
  id: 'campus',
  label: 'Midtown',
  fillers,
  landmarks: MARKS,
  dress,
};

export const LANDMARKS = [...HOOD.fillers, ...HOOD.landmarks];
