import * as THREE from 'three';
import { PAINT_Y } from '../roadside.js';
import {
  Y, assemble, ball, beam, bollard, box, c, cyl, darkWindow, drum, fishCrate, fitPixel, gull, hull,
  keep, litWindow, pallets, prismX, prismZ, rod, ropeCoil, signBoard, span, tint, torus, tube, turned, word, wordCols,
} from './harbor-parts.js';

// The harbor's ordinary blocks: five LOOKS for the same hood, each a whole direction rather than a
// palette swap (Tyler, 2026-12-26: "Build several neighborhood options, explore widely!").
//
//   harbor-warehouses   brick bonded warehouses: sawtooth or gabled roofs, loading doors on a dock
//   harbor-sheds        corrugated tin sheds and a chain-link yard full of boats, drums and pots
//   harbor-taverns      a terrace of narrow sailors' bars and chandlers under mixed roofs
//   harbor-coldstore    one big insulated cold store with pipes, condensers and reefer trailers
//   harbor-shacks       a low boardwalk of painted seafood shacks, festoon lights and picnic tables
//
// Everything is built in block-local coordinates (harbor-parts.js `assemble`). The camera only ever
// sees +X and +Z faces, so doors, signs and windows are all there and the other two walls are bare.

const IN = 0.95;   // the walkable pavement left round a filler (README: "the outer ~0.9")

const half = (block) => ({ hx: (block.bounds.x1 - block.bounds.x0) / 2, hz: (block.bounds.z1 - block.bounds.z0) / 2 });
const done = (block, name, parts, glow, extra = {}) => {
  const built = assemble(block, name, parts, glow);
  return { ...built, ...extra };
};
export const fillerGlow = (b) => (b.glow ? [[b.glow, 'window']] : []);

// --- Shared yard furniture ----------------------------------------------------------------------

function forklift(x, z, yaw) {
  const y = Y;
  const parts = [
    box(1.5, 0.55, 0.95, x - 0.1, y + 0.22, z, c('forklift')),
    box(0.5, 0.7, 0.97, x - 0.75, y + 0.22, z, c('forkliftDark')),          // the counterweight
    box(0.5, 0.35, 0.6, x - 0.25, y + 0.77, z, c('forkliftDark')),          // the seat
    box(0.1, 1.9, 0.1, x + 0.72, y + 0.1, z - 0.3, c('forkliftDark')),      // the mast
    box(0.1, 1.9, 0.1, x + 0.72, y + 0.1, z + 0.3, c('forkliftDark')),
    box(0.08, 0.5, 0.75, x + 0.8, y + 0.2, z, c('forkliftDark')),
    box(0.9, 0.06, 0.12, x + 1.25, y + 0.14, z - 0.25, c('fence')),         // the forks
    box(0.9, 0.06, 0.12, x + 1.25, y + 0.14, z + 0.25, c('fence')),
    box(1.2, 0.07, 0.95, x - 0.15, y + 1.75, z, c('forklift')),             // the overhead guard
  ];
  for (const [dx, dz] of [[-0.7, -0.42], [-0.7, 0.42], [0.4, -0.42], [0.4, 0.42]]) {
    parts.push(box(0.07, 1.0, 0.07, x + dx, y + 0.77, z + dz, c('forkliftDark')));
  }
  for (const dx of [-0.55, 0.45]) {
    parts.push(tube(0.26, 1.05, x + dx, y + 0.26, z, 'z', c('tyre'), 8));
  }
  return parts.map((g) => turned(g, yaw, x, z));
}

/** A run of chain-link fence between two points: posts, three rails, and a top wire. */
function fence(parts, ax, az, bx, bz, h = 1.7) {
  const len = Math.hypot(bx - ax, bz - az);
  const n = Math.max(1, Math.round(len / 1.6));
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    parts.push(box(0.1, h, 0.1, ax + (bx - ax) * t, Y, az + (bz - az) * t, c('fence')));
  }
  for (const y of [0.25, h * 0.55, h - 0.06]) {
    parts.push(beam([ax, Y + y, az], [bx, Y + y, bz], 0.05, c('fence')));
  }
}

/** A small boat laid up on stands, bow toward +x before `yaw`. */
function boatOnStands(x, z, yaw, rng) {
  const col = c(rng.pick(['hullBlue', 'hullRed', 'shipWhite', 'boxTeal']));
  const k = 0.55;                       // keel height off the ground
  const deck = [[2.3, 0], [1.3, 0.72], [-1.7, 0.8], [-2.1, 0.6], [-2.1, -0.6], [-1.7, -0.8], [1.3, -0.72]];
  const pts = [
    ...deck.map(([px, pz]) => [x + px, Y + k + 0.95, z + pz]),
    [x + 1.7, Y + k, z], [x - 1.8, Y + k, z + 0.18], [x - 1.8, Y + k, z - 0.18],
  ];
  const parts = [
    hull(pts, col),
    hull(deck.map(([px, pz]) => [x + px * 0.97, Y + k + 0.95, z + pz * 0.9])
      .concat(deck.map(([px, pz]) => [x + px * 0.97, Y + k + 1.05, z + pz * 0.9])), c('deck')),
    box(1.1, 0.75, 0.9, x - 0.7, Y + k + 1.05, z, c('shipWhite')),
    box(1.2, 0.08, 1.0, x - 0.7, Y + k + 1.8, z, c(rng.pick(['funnel', 'hullBlue', 'crateYellow']))),
    box(0.03, 0.4, 0.7, x - 0.14, Y + k + 1.3, z, c('pane')),
  ];
  for (const sx of [-1.1, 0.8]) {
    for (const sz of [-1, 1]) {
      parts.push(beam([x + sx, Y, z + sz * 1.0], [x + sx, Y + k + 0.5, z + sz * 0.55], 0.1, c('post')));
    }
    parts.push(box(0.3, k, 0.3, x + sx, Y, z, c('keelBlock')));
  }
  return parts.map((g) => turned(g, yaw, x, z));
}

/** A heap of lobster pots with a couple of buoys thrown on it. */
function potStack(x, z, rng) {
  const parts = [];
  const n = rng.int(3, 5);
  for (let i = 0; i < n; i++) {
    const row = i < 3 ? 0 : 1;
    const px = x + (row ? 0.45 + (i - 3) * 0.9 : i * 0.9);
    parts.push(box(0.8, 0.5, 0.6, px, Y + row * 0.5, z, c('pot')));
    parts.push(box(0.84, 0.08, 0.64, px, Y + row * 0.5 + 0.36, z, c('potNet')));
  }
  parts.push(ball(0.24, x + 0.4, Y + 1.2, z + 0.1, c(rng.pick(['buoyOrange', 'buoyPink', 'buoyYellow'])), { detail: 1 }));
  parts.push(ball(0.22, x - 0.5, Y + 0.22, z + 0.45, c(rng.pick(['buoyOrange', 'buoyWhite'])), { detail: 1 }));
  return parts;
}

// =================================================================================================
// Look 1: brick bonded warehouses
// =================================================================================================

const WAREHOUSE_WORDS = ['SALT', 'GRAIN', 'ROPE', 'TEA', 'COD', 'WOOL', 'RUM', 'SPICE', 'BOND 4', 'TIMBER', 'OIL', 'SUGAR'];

function warehouse(parts, glow, rng, a, b, z0, z1, { exposedX, neighbourH = 0 }) {
  const h = rng.range(3.9, 6.0);
  const brick = tint(rng.pick(['brickRed', 'brickRed', 'brickOchre', 'brickPlum']), rng);
  const dark = new THREE.Color(brick).multiplyScalar(0.8);
  const top = Y + h;
  parts.push(span(a, b, Y, top, z0, z1, brick));
  parts.push(span(a - 0.05, b + 0.05, Y, Y + 0.45, z0 - 0.05, z1 + 0.05, c('stoneDark')));
  parts.push(span(a - 0.12, b + 0.12, top, top + 0.28, z0 - 0.12, z1 + 0.12, c('stone')));
  const deckY = top + 0.34;
  const roofCol = c(rng.pick(['roofTar', 'roofZinc', 'roofSlate']));
  parts.push(span(a + 0.25, b - 0.25, top + 0.28, deckY, z0 + 0.25, z1 - 0.25, c('roofTar')));

  const roof = rng.pick(['saw', 'saw', 'gable']);
  if (roof === 'saw') {
    // Sawtooth north lights: the glazing stands on each tooth's +X face, where the camera reads it.
    const n = Math.max(2, Math.round((b - a) / 2.3));
    const tw = (b - a - 0.5) / n;
    const lit = rng.chance(0.5);
    for (let i = 0; i < n; i++) {
      const xa = a + 0.25 + i * tw;
      const xb = xa + tw;
      parts.push(prismZ([[xa, deckY], [xb, deckY], [xb, deckY + 1.0]], z0 + 0.3, z1 - 0.3, roofCol));
      const pane = span(xb, xb + 0.04, deckY + 0.18, deckY + 0.82, z0 + 0.7, z1 - 0.7, lit ? c('warm') : c('skylight'));
      (lit ? glow : parts).push(pane);
      for (let m = 1; m < 4; m++) {
        const mz = z0 + 0.7 + ((z1 - z0 - 1.4) * m) / 4;
        parts.push(span(xb, xb + 0.07, deckY + 0.14, deckY + 0.86, mz - 0.05, mz + 0.05, c('roofTar')));
      }
    }
  } else {
    // A gabled shed roof, its brick pediment to the street with a round window in it.
    const m = (a + b) / 2;
    const g = (b - a) * 0.22;
    parts.push(prismZ([[a, top + 0.28], [b, top + 0.28], [m, top + 0.28 + g]], z0, z1, brick));
    const zc = (z0 + z1) / 2;
    const d = z1 - z0 + 0.4;
    parts.push(beam([a - 0.25, top + 0.22, zc], [m, top + 0.36 + g, zc], 0.14, roofCol, d));
    parts.push(beam([b + 0.25, top + 0.22, zc], [m, top + 0.36 + g, zc], 0.14, roofCol, d));
    parts.push(tube(0.42, 0.06, m, top + 0.28 + g * 0.42, z1 + 0.03, 'z', c('stone'), 12));
    parts.push(tube(0.3, 0.08, m, top + 0.28 + g * 0.42, z1 + 0.04, 'z', c('pane'), 12));
    // A raised monitor along the ridge.
    parts.push(span(m - 0.5, m + 0.5, top + 0.2 + g, top + 0.75 + g, z0 + 1.0, z1 - 1.0, c('roofTar')));
    parts.push(span(m - 0.65, m + 0.65, top + 0.75 + g, top + 0.87 + g, z0 + 0.85, z1 - 0.85, roofCol));
  }

  // --- The street face (+Z): bays between brick piers, a loading door or a window in each ---
  const bays = Math.max(2, Math.round((b - a) / 2.5));
  const bw = (b - a) / bays;
  for (let i = 0; i <= bays; i++) {
    const px = a + i * bw;
    parts.push(span(Math.max(a, px - 0.18), Math.min(b, px + 0.18), Y + 0.45, top, z1, z1 + 0.09, dark));
  }
  const dockY = Y + 0.55;
  const doorCol = tint(rng.pick(['doorTeal', 'doorGreen', 'doorOx', 'doorBlue']), rng, 0.02);
  for (let i = 0; i < bays; i++) {
    const m = a + (i + 0.5) * bw;
    const dw = Math.min(1.9, bw - 0.8);
    if (rng.chance(0.65)) {
      parts.push(span(m - dw / 2, m + dw / 2, dockY, dockY + 2.3, z1, z1 + 0.05, doorCol));
      for (let s = 1; s < 5; s++) parts.push(span(m - dw / 2, m + dw / 2, dockY + s * 0.46 - 0.03, dockY + s * 0.46 + 0.03, z1, z1 + 0.07, c('doorSlat')));
      parts.push(span(m - dw / 2 - 0.15, m + dw / 2 + 0.15, dockY + 2.3, dockY + 2.55, z1, z1 + 0.1, c('stone')));
    } else {
      litOrDark(parts, glow, rng, m, dockY + 0.7, z1, dw * 0.8, 1.4, 'z', 0.25);
      parts.push(span(m - dw * 0.4 - 0.1, m + dw * 0.4 + 0.1, dockY + 2.1, dockY + 2.3, z1, z1 + 0.1, c('stone')));
    }
    // The upper storey's windows, small and deep-set.
    for (let lvl = 0; top - (dockY + 3.3 + lvl * 1.5) > 1.0; lvl++) {
      for (const s of [-0.5, 0.5]) {
        litOrDark(parts, glow, rng, m + s * 0.9, dockY + 3.3 + lvl * 1.5, z1, 0.5, 0.85, 'z', 0.18);
      }
    }
  }

  // --- The loading dock: a concrete platform under a tin canopy ---
  const dz1 = z1 + 1.05;
  parts.push(span(a + 0.05, b - 0.05, Y, dockY, z1, dz1, c('concrete')));
  parts.push(span(a + 0.05, b - 0.05, dockY - 0.12, dockY + 0.01, dz1, dz1 + 0.03, c('linePaint')));
  const canopy = c(rng.pick(['canopyRust', 'canopyGreen', 'roofZinc']));
  parts.push(beam([(a + b) / 2, Y + 3.5, z1], [(a + b) / 2, Y + 3.15, dz1 + 0.25], b - a - 0.3, canopy, 0.09));
  for (let i = 0; i <= bays; i++) {
    const px = Math.min(b - 0.3, Math.max(a + 0.3, a + i * bw));
    parts.push(beam([px, Y + 2.75, z1 + 0.09], [px, Y + 3.2, dz1 + 0.1], 0.07, c('roofTar')));
  }
  // What is standing on the dock.
  for (let x = a + 0.9; x < b - 0.8; x += rng.range(1.5, 2.6)) {
    const roll = rng.next();
    if (roll < 0.4) parts.push(...pallets(x, z1 + 0.55, rng.int(1, 3), rng, rng.jitter(0.12), dockY));
    else if (roll < 0.65) parts.push(...drum(x, z1 + 0.5, c(rng.pick(['drumBlue', 'drumRed', 'drumGreen', 'drumRust'])), dockY), ...drum(x + 0.68, z1 + 0.6, c('drumRust'), dockY));
    else if (roll < 0.8) parts.push(...fishCrate(x, dockY, z1 + 0.5, c('crateBlue'), c('ice')), ...fishCrate(x, dockY + 0.34, z1 + 0.5, c('crateYellow'), c('ice')));
  }

  // --- The +X gable: the painted sign, a hoist, a row of windows ---
  if (exposedX) {
    const zc = (z0 + z1) / 2;
    const text = rng.pick(WAREHOUSE_WORDS);
    const px = Math.min(0.34, fitPixel(text, z1 - z0 - 4.2, 0.34));
    // Over the ground-floor windows (which top out at 2.2) and over the neighbour's roof.
    const signY = Math.max(Y + neighbourH + 0.4 + 2.5 * px + 0.3, Y + h * 0.62, Y + 2.45 + 2.5 * px + 0.3);
    if (signY + 2.5 * px + 0.4 < top) {
      const sign = signBoard(text, b, signY, zc - 0.7, 'x', { pixel: px, board: c('paintedSign'), ink: c('paintedInk'), pad: 0.3, out: 0.03 });
      parts.push(...sign.board, ...sign.letters);
    }
    if (neighbourH < 1) {
      for (let wz = z0 + 1.3; wz < z1 - 1.0; wz += 2.1) {
        litOrDark(parts, glow, rng, b, Y + 1.0, wz, 0.7, 1.2, 'x', 0.2);
      }
      // The hoist: a beam out over the street door with a hook hanging off it.
      const hz = z1 - 0.8;
      parts.push(span(b, b + 1.1, top - 0.6, top - 0.42, hz - 0.08, hz + 0.08, c('roofTar')));
      parts.push(rod([b + 0.9, top - 0.6, hz], [b + 0.9, top - 1.6, hz], 0.03, c('craneRope'), 5));
      parts.push(box(0.16, 0.22, 0.16, b + 0.9, top - 1.82, hz, c('linePaint')));
    }
  }

  // --- On the roof: a timber water tank on legs, some of the time ---
  if (roof === 'saw' ? false : rng.chance(0.25)) return h;
  if (rng.chance(0.45)) {
    const tx = a + 1.1;
    const tz = z0 + 1.3;
    const ty = roof === 'saw' ? deckY + 1.0 : top + 0.5;
    for (const [dx, dz] of [[-0.45, -0.45], [0.45, -0.45], [-0.45, 0.45], [0.45, 0.45]]) {
      parts.push(box(0.1, ty + 0.9 - deckY, 0.1, tx + dx, deckY, tz + dz, c('roofTar')));
    }
    parts.push(cyl(0.72, 0.78, 1.25, tx, ty + 0.9, tz, c('tankWood'), 12));
    parts.push(cyl(0.79, 0.79, 0.08, tx, ty + 1.25, tz, c('barrelHoop'), 12));
    parts.push(cyl(0.79, 0.79, 0.08, tx, ty + 1.75, tz, c('barrelHoop'), 12));
    parts.push(cyl(0.05, 0.86, 0.5, tx, ty + 2.15, tz, c('tankRoof'), 12));
  }
  return h;
}

/** A window that is lit `p` of the time. */
function litOrDark(parts, glow, rng, x, y, z, w, h, face, p) {
  if (rng.chance(p)) litWindow(parts, glow, x, y, z, w, h, face, c('paneFrame'), c('warm'));
  else darkWindow(parts, x, y, z, w, h, face, c('pane'), c('stone'));
}

export function createHarborWarehouses(block, rng) {
  const { hx, hz } = half(block);
  const parts = [];
  const glow = [];
  const z0 = -hz + IN;
  const z1 = hz - IN - 1.1;             // the dock takes the last 1.05 before the pavement
  const layout = rng.pick(['pair', 'pair', 'yard']);
  if (layout === 'pair') {
    const split = rng.range(-1.6, 1.6);
    // The +X one first, so the −X one knows how much of its gable shows over it.
    const hR = warehouse(parts, glow, rng, split + 0.3, hx - IN, z0, z1, { exposedX: true });
    warehouse(parts, glow, rng, -hx + IN, split - 0.3, z0, z1, { exposedX: true, neighbourH: hR + 1.6 });
  } else {
    const b = hx - IN - 3.4;
    warehouse(parts, glow, rng, -hx + IN, b, z0, z1, { exposedX: true });
    // The yard beside it: cobbles, a fence on the street, and whatever is waiting to be loaded.
    parts.push(span(b + 0.15, hx - 0.3, Y - 0.04, Y, -hz + 0.3, hz - 0.3, c('cobble')));
    fence(parts, b + 0.4, hz - IN, hx - IN, hz - IN);
    fence(parts, hx - IN, hz - IN, hx - IN, 1.4);
    parts.push(...forklift(b + 1.7, 2.6, rng.range(-0.5, 0.5) + Math.PI / 2));
    let z = -hz + 1.6;
    while (z < 0.6) {
      const n = rng.int(1, 4);
      parts.push(...pallets(b + 1.2, z, n, rng, rng.jitter(0.1)));
      if (rng.chance(0.7)) parts.push(...pallets(b + 2.5, z + rng.jitter(0.15), rng.int(1, 3), rng, rng.jitter(0.1)));
      z += 1.25;
    }
    for (let i = 0; i < 3; i++) parts.push(...drum(hx - IN - 0.5, -0.4 + i * 0.72, c(rng.pick(['drumBlue', 'drumRed', 'drumRust']))));
    parts.push(...ropeCoil(b + 2.6, 4.6));
  }
  return done(block, 'harbor-warehouses', parts, glow);
}

// =================================================================================================
// Look 2: corrugated sheds and a chain-link yard
// =================================================================================================

const SHED_WORDS = ['NETS', 'BOATS', 'DIESEL', 'TACKLE', 'NO 4', 'NO 7', 'SHED 2', 'WELDING', 'ENGINES', 'SAILS', 'BAIT'];
const SHED_COLS = ['shedTeal', 'shedRust', 'shedCream', 'shedGreen', 'shedBlue', 'shedGrey'];

/** A half-round roof along x or z, `r` across its half-width and `rise` tall. */
function barrel(r, rise, len, x, y, z, axis, col) {
  const geo = new THREE.CylinderGeometry(r, r, len, 12, 1, false, 0, Math.PI);
  geo.rotateZ(Math.PI / 2);             // the bulge up, the axis along x
  if (axis === 'z') geo.rotateY(Math.PI / 2);
  geo.scale(1, rise / r, 1);
  geo.computeVertexNormals();
  geo.translate(x, y, z);
  return keep(geo, col);
}

function shed(parts, glow, rng, a, b, z0, z1, colName, { doorFace = 'z', text = null } = {}) {
  const h = rng.range(2.9, 4.3);
  const wall = tint(colName, rng, 0.04);
  const rib = new THREE.Color(wall).multiplyScalar(0.84);
  // Painted lettering: pale on a dark shed, dark on a pale one.
  const ink = c(colName === 'shedCream' || colName === 'shedGrey' ? 'paintedInk' : 'paintedSign');
  const top = Y + h;
  parts.push(span(a, b, Y, top, z0, z1, wall));
  parts.push(span(a - 0.03, b + 0.03, Y, Y + 0.3, z0 - 0.03, z1 + 0.03, c('concreteDark')));
  // The tin: a rib every half unit on the two walls the camera sees, left off where the door is
  // (a rib whose side lands on the door's own edge is a tie, and one seed in fourteen found it).
  const ribs = (skipX, skipZ) => {
    for (let x = a + 0.3; x < b - 0.1; x += 0.5) {
      if (skipX && x > skipX[0] - 0.2 && x < skipX[1] + 0.2) continue;
      parts.push(box(0.16, h - 0.32, 0.05, x, Y + 0.3, z1 + 0.025, rib));
    }
    for (let z = z0 + 0.3; z < z1 - 0.1; z += 0.5) {
      if (skipZ && z > skipZ[0] - 0.2 && z < skipZ[1] + 0.2) continue;
      parts.push(box(0.05, h - 0.32, 0.16, b + 0.025, Y + 0.3, z, rib));
    }
  };

  const roofCol = tint(rng.pick(['roofZinc', 'roofRust', 'roofSlate', 'roofZinc']), rng, 0.03);
  const kind = rng.pick(['barrel', 'gableX', 'gableZ']);
  const mx = (a + b) / 2;
  const mz = (z0 + z1) / 2;
  let ridge = top;
  if (kind === 'barrel') {
    // A Nissen-hut roof. The arch runs along the longer side.
    const alongX = b - a >= z1 - z0;
    const r = (alongX ? z1 - z0 : b - a) / 2 + 0.15;
    const rise = r * 0.55;
    parts.push(barrel(r, rise, (alongX ? b - a : z1 - z0) + 0.3, mx, top, mz, alongX ? 'x' : 'z', roofCol));
    ridge = top + rise;
  } else if (kind === 'gableX') {
    const g = (z1 - z0) * 0.2;
    parts.push(prismX([[z0, top], [z1, top], [mz, top + g]], a, b, wall));
    parts.push(beam([mx, top - 0.08, z0 - 0.2], [mx, top + g + 0.1, mz], b - a + 0.4, roofCol, 0.12));
    parts.push(beam([mx, top - 0.08, z1 + 0.2], [mx, top + g + 0.1, mz], b - a + 0.4, roofCol, 0.12));
    // Sheet laps down the slope the camera sees, and a couple of clear sheets let into it.
    const seam = new THREE.Color(roofCol).multiplyScalar(0.8);
    for (let x = a + 0.4; x < b; x += 1.15) parts.push(beam([x, top - 0.01, z1 + 0.2], [x, top + g + 0.17, mz], 0.09, seam, 0.06));
    for (const t of [0.3, 0.7]) {
      const x = a + (b - a) * t + rng.jitter(0.6);
      parts.push(beam([x, top + g * 0.25 + 0.02, z1 - (z1 - mz) * 0.2], [x, top + g * 0.75 + 0.12, z1 - (z1 - mz) * 0.72], 0.8, c('skylight'), 0.05));
    }
    ridge = top + g;
  } else {
    const g = (b - a) * 0.2;
    parts.push(prismZ([[a, top], [b, top], [mx, top + g]], z0, z1, wall));
    parts.push(beam([a - 0.2, top - 0.08, mz], [mx, top + g + 0.1, mz], 0.12, roofCol, z1 - z0 + 0.4));
    parts.push(beam([b + 0.2, top - 0.08, mz], [mx, top + g + 0.1, mz], 0.12, roofCol, z1 - z0 + 0.4));
    const seam = new THREE.Color(roofCol).multiplyScalar(0.8);
    for (let z = z0 + 0.4; z < z1; z += 1.15) parts.push(beam([b + 0.2, top - 0.01, z], [mx, top + g + 0.17, z], 0.06, seam, 0.09));
    for (const t of [0.3, 0.7]) {
      const z = z0 + (z1 - z0) * t + rng.jitter(0.6);
      parts.push(beam([b - (b - mx) * 0.2, top + g * 0.25 + 0.02, z], [b - (b - mx) * 0.72, top + g * 0.75 + 0.12, z], 0.05, c('skylight'), 0.8));
    }
    ridge = top + g;
  }
  // Spinning-cowl vents along the ridge.
  const vents = rng.int(1, 3);
  for (let i = 0; i < vents; i++) {
    const t = (i + 0.5) / vents - 0.5;
    const vx = kind === 'gableZ' || (kind === 'barrel' && b - a < z1 - z0) ? mx : mx + t * (b - a) * 0.7;
    const vz = vx === mx ? mz + t * (z1 - z0) * 0.7 : mz;
    parts.push(cyl(0.16, 0.16, 0.4, vx, ridge - 0.1, vz, c('roofZinc'), 8));
    parts.push(ball(0.27, vx, ridge + 0.42, vz, c('pipeSilver'), { sy: 0.75, detail: 1 }));
  }

  // The big sliding door, half open on the dark inside, on the face that was asked for.
  const dw = Math.min(2.8, (doorFace === 'z' ? b - a : z1 - z0) - 1.6);
  const dh = Math.min(2.7, h - 0.5);
  const leaf = tint(rng.pick(SHED_COLS.filter((n) => n !== colName)), rng, 0.03);
  if (doorFace === 'z') {
    const dx = mx + rng.range(-0.5, 0.5);
    parts.push(span(dx - dw / 2, dx + dw / 2, Y + 0.02, Y + dh, z1, z1 + 0.07, c('shedDark')));
    parts.push(span(dx - dw / 2 - dw * 0.45, dx - dw / 2 + dw * 0.5, Y + 0.08, Y + dh, z1 + 0.07, z1 + 0.14, leaf));
    parts.push(span(dx - dw, dx + dw / 2 + 0.1, Y + dh, Y + dh + 0.12, z1, z1 + 0.2, c('roofTar')));
    if (text) {
      const px = fitPixel(text, b - a - 1.0, 0.24);
      const sy = Math.min(top - 0.2 - 2.5 * px, Y + dh + 0.35 + 2.5 * px);
      if (sy - 2.5 * px > Y + dh + 0.14) parts.push(...word(text, mx, sy, z1 + 0.05, 'z', ink, px, 0.04));
    }
    // A warm slice of the workshop inside the open door.
    glow.push(span(dx + dw * 0.05, dx + dw / 2 - 0.15, Y + 1.5, Y + dh - 0.25, z1 + 0.07, z1 + 0.09, c('amber')));
    ribs([dx - dw, dx + dw / 2 + 0.1], null);
  } else {
    const dz = mz + rng.range(-0.4, 0.4);
    parts.push(span(b, b + 0.07, Y + 0.02, Y + dh, dz - dw / 2, dz + dw / 2, c('shedDark')));
    parts.push(span(b + 0.07, b + 0.14, Y + 0.08, Y + dh, dz - dw / 2 - dw * 0.45, dz - dw / 2 + dw * 0.5, leaf));
    parts.push(span(b, b + 0.2, Y + dh, Y + dh + 0.12, dz - dw, dz + dw / 2 + 0.1, c('roofTar')));
    if (text) {
      const px = fitPixel(text, z1 - z0 - 1.0, 0.24);
      const sy = Math.min(top - 0.2 - 2.5 * px, Y + dh + 0.35 + 2.5 * px);
      if (sy - 2.5 * px > Y + dh + 0.14) parts.push(...word(text, b + 0.05, sy, mz, 'x', ink, px, 0.04));
    }
    glow.push(span(b + 0.07, b + 0.09, Y + 1.5, Y + dh - 0.25, dz - dw / 2 + 0.15, dz - dw * 0.05, c('amber')));
    ribs(null, [dz - dw, dz + dw / 2 + 0.1]);
  }
  return h;
}

export function createHarborSheds(block, rng) {
  const { hx, hz } = half(block);
  const parts = [];
  const glow = [];
  parts.push(span(-hx + 0.3, hx - 0.3, Y - 0.04, Y, -hz + 0.3, hz - 0.3, c('yard')));
  const cols = [...SHED_COLS];
  const take = () => cols.splice(rng.int(0, cols.length - 1), 1)[0];
  const words = [...SHED_WORDS];
  const takeWord = () => words.splice(rng.int(0, words.length - 1), 1)[0];

  // The big shed across the back, a smaller one down the −X side, and the yard in the corner the
  // camera looks into. Which way the big one runs is the roll.
  const backD = rng.range(4.6, 5.8);
  const sideW = rng.range(3.8, 4.8);
  const zb = -hz + IN + backD;          // the back shed's street face
  const xs = -hx + IN + sideW;          // the side shed's yard face
  shed(parts, glow, rng, -hx + IN, hx - IN, -hz + IN, zb, take(), { doorFace: 'z', text: takeWord() });
  if (rng.chance(0.75)) {
    shed(parts, glow, rng, -hx + IN, xs, zb + 0.5, hz - IN, take(), { doorFace: 'x', text: takeWord() });
  } else {
    // No second shed: a tank farm instead.
    for (let i = 0; i < 2; i++) {
      const tz = zb + 1.6 + i * 2.5;
      parts.push(cyl(1.0, 1.0, 2.8, -hx + IN + 1.4, Y, tz, c('tankWhite'), 14));
      parts.push(cyl(0.15, 1.0, 0.35, -hx + IN + 1.4, Y + 2.8, tz, c('pipeSilver'), 14));
      parts.push(cyl(1.02, 1.02, 0.25, -hx + IN + 1.4, Y + 1.8, tz, c(i ? 'coldBlue' : 'coldOrange'), 14));
    }
  }

  // The yard: fenced on the two street sides with the gate standing open on +Z.
  const yx0 = xs + 0.6;
  const fz = hz - IN;
  const fx = hx - IN;
  fence(parts, yx0, fz, fx - 3.4, fz);
  fence(parts, fx - 0.4, fz, fx, fz);
  fence(parts, fx, fz, fx, zb + 0.6);
  // The gate leaf, swung in.
  parts.push(beam([fx - 3.4, Y + 0.9, fz], [fx - 3.4 + 0.9, Y + 0.9, fz - 2.6], 0.06, c('fence'), 1.6));
  parts.push(span(yx0, fx, Y, PAINT_Y, zb + 0.4, zb + 0.5, c('linePaint')));

  // What is in it: one big thing and a scatter of small ones.
  const big = rng.pick(['boat', 'boat', 'drums', 'forklift']);
  const bx = (yx0 + fx) / 2 + 0.3;
  const bz = (zb + fz) / 2;
  if (big === 'boat') parts.push(...boatOnStands(bx - 0.2, bz - 0.3, rng.range(-0.25, 0.25), rng));
  else if (big === 'drums') {
    for (let r = 0; r < 3; r++) {
      for (let i = 0; i < 4 - r; i++) {
        parts.push(...drum(bx - 1.2 + i * 0.7 + r * 0.35, bz - 0.6, c(rng.pick(['drumBlue', 'drumRed', 'drumGreen', 'drumRust'])), Y + r * 0.9));
      }
    }
    parts.push(...forklift(bx + 0.3, bz + 1.2, rng.range(-0.4, 0.4)));
  } else {
    parts.push(...forklift(bx - 0.8, bz - 0.2, rng.range(-0.6, 0.6)));
    parts.push(...pallets(bx + 1.1, bz - 0.6, 3, rng, 0.1), ...pallets(bx + 1.2, bz + 0.7, 2, rng, -0.1));
  }
  parts.push(...potStack(yx0 + 0.9, fz - 0.7, rng));
  if (rng.chance(0.7)) parts.push(...pallets(fx - 0.9, zb + 1.3, rng.int(2, 4), rng, 0.15));
  if (rng.chance(0.6)) parts.push(...ropeCoil(fx - 1.0, fz - 0.8));
  // A stack of tyres by the gate.
  for (let i = 0; i < rng.int(2, 4); i++) {
    parts.push(torus(0.3, 0.13, fx - 2.6, Y + 0.13 + i * 0.26, fz - 0.6, 'y', c('tyre')));
  }
  parts.push(...gull(fx, Y + 1.7, fz, 0.6));
  // A yard lamp on a pole, lit.
  parts.push(box(0.12, 4.2, 0.12, yx0 + 0.1, Y, zb + 0.75, c('lampPost')));
  parts.push(box(0.9, 0.1, 0.12, yx0 + 0.5, Y + 4.1, zb + 0.75, c('lampPost')));
  glow.push(box(0.4, 0.08, 0.3, yx0 + 0.85, Y + 4.02, zb + 0.75, c('lampWhite')));
  return done(block, 'harbor-sheds', parts, glow);
}

// =================================================================================================
// Look 3: sailors' bars and chandlers
// =================================================================================================

const PUB_WORDS = ['ALE', 'RUM', 'BAIT', 'GROG', 'BAR', 'EELS', 'COD', 'NETS', 'MAPS', 'SALT', 'ROPE', 'CHIPS', 'KNOTS', 'TAR', 'OARS', 'PIES'];
const PUB_COLS = ['pubSea', 'pubOx', 'pubMustard', 'pubNavy', 'pubCream', 'pubSlate', 'pubPink', 'brickRed', 'brickPlum'];
const FASCIAS = ['fasciaNavy', 'fasciaGreen', 'fasciaOx', 'fasciaBlack'];

/** Cut `total` into `n` widths of at least `min`. */
function widths(rng, total, n, min) {
  const cuts = Array.from({ length: n }, () => rng.range(0.6, 1.4));
  const sum = cuts.reduce((s, v) => s + v, 0);
  const spare = total - n * min;
  return cuts.map((v) => min + (v / sum) * spare);
}

function chimney(parts, x, y, z, rng) {
  const h = rng.range(0.9, 1.4);
  parts.push(box(0.6, h, 0.5, x, y, z, c('chimney')));
  parts.push(box(0.7, 0.1, 0.6, x, y + h, z, c('stoneDark')));
  for (const s of [-0.15, 0.15]) parts.push(cyl(0.09, 0.11, 0.3, x + s, y + h + 0.1, z, c('chimneyPot'), 6));
}

/** A neon anchor on a +X wall, centred on (x, y, z), `s` tall. */
function neonAnchor(glow, x, y, z, s, col) {
  const t = s * 0.09;
  glow.push(torus(s * 0.11, t * 0.5, x + 0.06, y + s * 0.42, z, 'x', col));
  glow.push(span(x + 0.02, x + 0.1, y - s * 0.42, y + s * 0.32, z - t / 2, z + t / 2, col));
  glow.push(span(x + 0.02, x + 0.1, y + s * 0.14, y + s * 0.14 + t, z - s * 0.2, z + s * 0.2, col));
  glow.push(beam([x + 0.06, y - s * 0.42, z], [x + 0.06, y - s * 0.16, z + s * 0.34], t, col));
  glow.push(beam([x + 0.06, y - s * 0.42, z], [x + 0.06, y - s * 0.16, z - s * 0.34], t, col));
}

function tavern(parts, glow, rng, a, b, z0, z1, { front, endX, names, used }) {
  const storeys = rng.int(2, 3);
  const h = 2.95 + (storeys - 1) * 1.55 + rng.range(-0.1, 0.3);
  const colName = rng.pick(PUB_COLS.filter((n) => !used.includes(n)));
  used.push(colName);
  if (used.length > 3) used.shift();
  const wall = tint(colName, rng, 0.03);
  const top = Y + h;
  const m = (a + b) / 2;
  const w = b - a;
  const zc = (z0 + z1) / 2;
  parts.push(span(a, b, Y, top, z0, z1, wall));
  parts.push(span(a - 0.02, b + 0.02, Y, Y + 0.28, z0, z1 + 0.04, c('stoneDark')));

  // --- The roof: three silhouettes, so a row of these has a skyline ---
  const roofCol = tint(rng.pick(['roofSlate', 'roofTile', 'roofTar', 'roofSlate']), rng, 0.03);
  const kind = rng.pick(['pitch', 'pitch', 'gable', 'flat']);
  let peak = top;
  if (kind === 'pitch') {
    const g = rng.range(1.0, 1.5);
    parts.push(prismX([[z0, top], [z1, top], [zc, top + g]], a, b, wall));
    // 0.07 past the gable ends: flush, the slab's end sat on the gable's own plane and fought.
    parts.push(beam([m, top - 0.1, z0 - 0.18], [m, top + g + 0.08, zc], w + 0.14, roofCol, 0.13));
    parts.push(beam([m, top - 0.1, z1 + 0.22], [m, top + g + 0.08, zc], w + 0.14, roofCol, 0.13));
    peak = top + g;
    if (front && rng.chance(0.5)) {
      // A dormer on the street slope.
      const dz = zc + (z1 - zc) * 0.5;
      const dy = top + g * 0.5;
      parts.push(span(m - 0.45, m + 0.45, dy - 0.3, dy + 0.55, dz - 0.6, dz + 0.5, wall));
      parts.push(span(m - 0.55, m + 0.55, dy + 0.55, dy + 0.66, dz - 0.6, dz + 0.6, roofCol));
      darkWindow(parts, m, dy - 0.05, dz + 0.5, 0.5, 0.5, 'z', c('pane'), null);
    }
  } else if (kind === 'gable') {
    const g = w * 0.42;
    parts.push(prismZ([[a, top], [b, top], [m, top + g]], z0, z1, wall));
    parts.push(beam([a - 0.16, top - 0.12, zc], [m, top + g + 0.08, zc], 0.13, roofCol, z1 - z0 + 0.36));
    parts.push(beam([b + 0.16, top - 0.12, zc], [m, top + g + 0.08, zc], 0.13, roofCol, z1 - z0 + 0.36));
    if (front) darkWindow(parts, m, top + g * 0.2, z1, 0.45, 0.55, 'z', c('pane'), c('trim'));
    peak = top + g;
  } else {
    parts.push(span(a - 0.08, b + 0.08, top, top + 0.22, z0 - 0.05, z1 + 0.12, c('trim')));
    parts.push(span(a + 0.2, b - 0.2, top + 0.22, top + 0.27, z0 + 0.2, z1 - 0.2, c('roofTar')));
    parts.push(span(a, b, top + 0.22, top + 0.6, z1 - 0.18, z1 + 0.04, wall));
    peak = top + 0.6;
  }
  if (rng.chance(0.8)) chimney(parts, a + 0.45, kind === 'flat' ? top + 0.2 : top + 0.15, zc + rng.range(-0.8, 0.2), rng);

  if (front) {
    // --- The shopfront: a dark fascia with the name on it, a door, a lit window ---
    const fascia = c(rng.pick(FASCIAS));
    const fy = Y + 2.2;
    parts.push(span(a + 0.08, b - 0.08, fy, fy + 0.62, z1, z1 + 0.14, fascia));
    parts.push(span(a + 0.08, a + 0.3, Y + 0.28, fy, z1, z1 + 0.1, fascia));
    parts.push(span(b - 0.3, b - 0.08, Y + 0.28, fy, z1, z1 + 0.1, fascia));
    const text = names.splice(rng.int(0, names.length - 1), 1)[0];
    const px = fitPixel(text, w - 0.7, 0.115);
    const neon = rng.chance(0.55);
    (neon ? glow : parts).push(...word(text, m, fy + 0.31, z1 + 0.14, 'z', neon ? c(rng.pick(['signGold', 'signGold', 'neonRed', 'neonTeal'])) : c('signCream'), px, 0.04));
    const doorLeft = rng.chance(0.5);
    const dx = doorLeft ? a + 0.85 : b - 0.85;
    parts.push(span(dx - 0.4, dx + 0.4, Y + 0.02, Y + 1.95, z1, z1 + 0.06, c(rng.pick(['doorTeal', 'doorOx', 'doorGreen', 'doorBlue']))));
    glow.push(span(dx - 0.22, dx + 0.22, Y + 1.3, Y + 1.75, z1 + 0.06, z1 + 0.08, c('amber')));
    const wx0 = doorLeft ? a + 1.5 : a + 0.5;
    const wx1 = doorLeft ? b - 0.5 : b - 1.5;
    litWindow(parts, glow, (wx0 + wx1) / 2, Y + 0.75, z1, wx1 - wx0, 1.2, 'z', c('paneFrame'), c('amber'));
    // Glazing bars over the lit pane.
    for (let i = 1; i < 3; i++) {
      const bx = wx0 + ((wx1 - wx0) * i) / 3;
      parts.push(span(bx - 0.04, bx + 0.04, Y + 0.75, Y + 1.95, z1 + 0.07, z1 + 0.1, c('paneFrame')));
    }
    // Upper windows with pale surrounds.
    for (let s = 1; s < storeys; s++) {
      const wy = Y + 2.95 + (s - 1) * 1.55 + 0.4;
      const n = w > 3.4 ? 3 : 2;
      for (let i = 0; i < n; i++) {
        const wxx = a + (w * (i + 0.5)) / n;
        parts.push(span(wxx - 0.38, wxx + 0.38, wy - 0.1, wy + 1.0, z1, z1 + 0.03, c('trim')));
        if (rng.chance(0.3)) glow.push(span(wxx - 0.28, wxx + 0.28, wy, wy + 0.9, z1 + 0.03, z1 + 0.05, c('warm')));
        else parts.push(span(wxx - 0.28, wxx + 0.28, wy, wy + 0.9, z1 + 0.03, z1 + 0.05, c('pane')));
      }
    }
    // The hanging sign on its bracket, flat to the street so it reads from down the road.
    if (rng.chance(0.75)) {
      const hx0 = doorLeft ? b - 0.3 : a + 0.3;
      const sy = Y + 3.25;
      parts.push(span(hx0 - 0.04, hx0 + 0.04, sy + 0.62, sy + 0.7, z1, z1 + 0.85, c('lampPost')));
      parts.push(span(hx0 - 0.04, hx0 + 0.04, sy - 0.1, sy + 0.55, z1 + 0.18, z1 + 0.8, fascia));
      parts.push(tube(0.2, 0.1, hx0, sy + 0.22, z1 + 0.49, 'x', c(rng.pick(['signGold', 'buoyOrange', 'trim', 'neonTeal'])), 8));
    }
    // A striped awning over the window, some of the time.
    if (rng.chance(0.35)) {
      const stripes = Math.max(3, Math.round((wx1 - wx0 + 0.4) / 0.4));
      const sw = (wx1 - wx0 + 0.4) / stripes;
      const [c1, c2] = rng.pick([['awningRed', 'awningCream'], ['awningBlue', 'awningCream'], ['canopyGreen', 'awningCream']]);
      for (let i = 0; i < stripes; i++) {
        const sx = wx0 - 0.2 + (i + 0.5) * sw;
        parts.push(beam([sx, fy - 0.02, z1 + 0.14], [sx, fy - 0.42, z1 + 0.95], sw, c(i % 2 ? c1 : c2), 0.05));
      }
    }
    // By the door: a barrel, a crate of something, a coil of rope.
    const px0 = doorLeft ? b - 0.6 : a + 0.6;
    const roll = rng.next();
    if (roll < 0.4) {
      parts.push(cyl(0.28, 0.24, 0.75, px0, Y, z1 + 0.5, c('barrel'), 8));
      parts.push(cyl(0.3, 0.3, 0.06, px0, Y + 0.35, z1 + 0.5, c('barrelHoop'), 8));
    } else if (roll < 0.6) parts.push(...fishCrate(px0, Y, z1 + 0.5, c('crateBlue'), c('ice')));
    else if (roll < 0.75) parts.push(...ropeCoil(px0, z1 + 0.5));
  } else {
    // The back row only shows its top storey over the front row's roofs.
    const n = w > 3.6 ? 3 : 2;
    for (let i = 0; i < n; i++) {
      const wxx = a + (w * (i + 0.5)) / n;
      const wy = top - 1.35;
      parts.push(span(wxx - 0.36, wxx + 0.36, wy - 0.1, wy + 0.95, z1, z1 + 0.03, c('trim')));
      if (rng.chance(0.35)) glow.push(span(wxx - 0.26, wxx + 0.26, wy, wy + 0.85, z1 + 0.03, z1 + 0.05, c('warm')));
      else parts.push(span(wxx - 0.26, wxx + 0.26, wy, wy + 0.85, z1 + 0.03, z1 + 0.05, c('pane')));
    }
  }

  if (endX) {
    // The end wall on +X: side windows, and the ghost sign or the neon.
    for (let s = 0; s < storeys; s++) {
      const wy = Y + (s === 0 ? 0.9 : 2.95 + (s - 1) * 1.55 + 0.4);
      for (const t of [0.28, 0.72]) {
        const wz = z0 + (z1 - z0) * t;
        if (s === 0) litWindow(parts, glow, b, wy, wz, 0.9, 1.0, 'x', c('paneFrame'), c('amber'));
        else litOrDark(parts, glow, rng, b, wy, wz, 0.55, 0.9, 'x', 0.3);
      }
    }
    if (front) {
      const text = rng.pick(['ALES', 'STOUT', 'ROOMS', 'CHARTS', 'OYSTERS', 'TACKLE']);
      const px = fitPixel(text, z1 - z0 - 1.4, 0.2);
      const sign = signBoard(text, b, Y + 2.52, zc, 'x', { pixel: px, board: c('paintedSign'), ink: c('paintedInk'), pad: 0.16, out: 0.04 });
      parts.push(...sign.board, ...sign.letters);
    } else {
      neonAnchor(glow, b, top - 1.3, zc, 1.9, c(rng.pick(['neonTeal', 'neonRed', 'neonPink'])));
    }
  }
  return { h, peak };
}

export function createHarborTaverns(block, rng) {
  const { hx, hz } = half(block);
  const parts = [];
  const glow = [];
  const names = [...PUB_WORDS];
  const used = [];
  const a0 = -hx + IN;
  const total = 2 * hx - 2 * IN;
  const zf1 = hz - IN - 0.55;           // the shopfronts, with room for a barrel on the pavement
  const zf0 = zf1 - rng.range(4.4, 5.2);
  // The front terrace.
  const n = rng.int(3, 4);
  let x = a0;
  let tallest = 0;
  widths(rng, total, n, 2.5).forEach((w, i) => {
    const built = tavern(parts, glow, rng, x, x + w, zf0, zf1, { front: true, endX: i === n - 1, names, used });
    tallest = Math.max(tallest, built.h);
    x += w;
  });
  // The back terrace: taller, so its top storey and its roofs stand over the front one.
  const nb = rng.int(2, 3);
  x = a0;
  widths(rng, total, nb, 3.2).forEach((w, i) => {
    tavern(parts, glow, rng, x, x + w, -hz + IN, zf0, { front: false, endX: i === nb - 1, names, used });
    x += w;
  });
  // Bunting between two posts across the pavement end, and a gull on the ridge.
  parts.push(...bollard(a0 + 0.4, hz - 0.75), ...bollard(hx - IN - 0.4, hz - 0.75));
  parts.push(...gull(a0 + total * 0.5, Y + tallest + 1.05, (zf0 + zf1) / 2 + 2.0, rng.range(0, 6)));
  return done(block, 'harbor-taverns', parts, glow);
}

// =================================================================================================
// Look 4: the cold store
// =================================================================================================

/** A reefer trailer backed onto a dock door: its doors at −x (against the dock), its fridge at +x. */
function reeferTrailer(parts, x0, x1, z, band) {
  const w = 2.0;
  const bed = Y + 0.95;
  parts.push(span(x0, x1, bed, bed + 2.25, z - w / 2, z + w / 2, c('trailer')));
  parts.push(span(x0 + 0.05, x1 - 0.05, bed + 1.5, bed + 1.75, z + w / 2, z + w / 2 + 0.02, band));
  parts.push(span(x0, x1, bed - 0.14, bed, z - w / 2 + 0.05, z + w / 2 - 0.05, c('trailerUnder')));
  // The fridge unit on the nose, with its grille.
  parts.push(span(x1, x1 + 0.3, bed + 1.0, bed + 2.1, z - 0.7, z + 0.7, c('reefer')));
  parts.push(span(x1 + 0.3, x1 + 0.33, bed + 1.15, bed + 1.6, z - 0.55, z + 0.55, c('fan')));
  // Two axles at the dock end, landing legs at the nose.
  for (const ax of [x0 + 0.6, x0 + 1.35]) parts.push(tube(0.36, w + 0.04, ax, Y + 0.36, z, 'z', c('tyre'), 10));
  for (const s of [-0.6, 0.6]) parts.push(box(0.12, 0.82, 0.12, x1 - 0.7, Y, z + s, c('trailerUnder')));
}

export function createHarborColdStore(block, rng) {
  const { hx, hz } = half(block);
  const parts = [];
  const glow = [];
  const h = rng.range(5.2, 6.9);
  const band = c(rng.pick(['coldBlue', 'coldTeal', 'coldOrange']));
  const panel = tint('coldPanel', rng, 0.02);
  const a = -hx + IN;
  const b = rng.range(0.2, 0.9);        // the store's +X wall; the dock annex and the yard are beyond
  const z0 = -hz + IN;
  const z1 = hz - IN - 0.5;
  const top = Y + h;
  parts.push(span(-hx + 0.3, hx - 0.3, Y - 0.04, Y, -hz + 0.3, hz - 0.3, c('yard')));
  parts.push(span(a, b, Y, top, z0, z1, panel));
  parts.push(span(a - 0.04, b + 0.04, Y, Y + 0.5, z0 - 0.04, z1 + 0.04, c('concreteDark')));
  // Insulated panels: a seam every 1.35 on the two walls the camera sees.
  for (let x = a + 1.35; x < b - 0.3; x += 1.35) parts.push(span(x - 0.05, x + 0.05, Y + 0.5, top - 0.9, z1, z1 + 0.025, c('coldSeam')));
  for (let z = z0 + 1.35; z < z1 - 0.3; z += 1.35) parts.push(span(b, b + 0.025, Y + 0.5, top - 0.9, z - 0.05, z + 0.05, c('coldSeam')));
  // The colour band under the parapet, and the parapet.
  parts.push(span(a - 0.03, b + 0.03, top - 0.9, top - 0.15, z0 - 0.03, z1 + 0.03, band));
  parts.push(span(a - 0.08, b + 0.08, top - 0.15, top + 0.2, z0 - 0.08, z1 + 0.08, c('coldSeam')));
  parts.push(span(a + 0.25, b - 0.25, top + 0.2, top + 0.24, z0 + 0.25, z1 - 0.25, c('coldRoof')));

  // The name, lit ice-blue, on the street face.
  const text = rng.pick(['ICE', 'COLD', 'FROZEN', 'POLAR', 'ICE CO']);
  // Clear of the risers at the wall's −X end, which would otherwise stand in front of its first letter.
  const signX0 = a + 2.0;
  const px = fitPixel(text, b - signX0 - 0.7, 0.34);
  glow.push(...word(text, (signX0 + b) / 2, top - 0.9 - 2.5 * px - 0.45, z1, 'z', c('iceGlow'), px, 0.08));

  // --- The plant: pipe runs up the street face and over the roof to the condensers ---
  const pipeCols = [c('pipeSilver'), c('pipeBlue'), c('pipeOrange')];
  const riser = a + 0.9;
  pipeCols.forEach((col, i) => {
    const py = Y + 1.15 + i * 0.3;
    const pz = z1 + 0.16;
    parts.push(tube(0.09, b - riser - 0.5, (riser + b - 0.5) / 2 + i * 0.25, py, pz, 'x', col, 6));
    parts.push(cyl(0.09, 0.09, top + 0.5 - py, riser + i * 0.25, py, pz, col, 6));
    parts.push(tube(0.09, 2.2, riser + i * 0.25, top + 0.5, z1 - 0.95, 'z', col, 6));
  });
  for (let x = riser + 1.5; x < b - 0.6; x += 1.9) parts.push(span(x - 0.06, x + 0.06, Y + 0.95, Y + 1.95, z1, z1 + 0.3, c('coldRoof')));
  // A compressor door and a caged ladder on the street face.
  parts.push(span(b - 1.5, b - 0.6, Y + 0.5, Y + 2.3, z1, z1 + 0.05, c('coldAnnex')));
  // Condensers on the roof: boxes with a fan in each lid.
  const units = rng.int(2, 3);
  for (let i = 0; i < units; i++) {
    const ux = a + 1.6 + i * 1.9;
    const uz = z1 - 2.6 - rng.range(0, 0.8);
    parts.push(box(1.5, 0.95, 1.3, ux, top + 0.24, uz, c('reefer')));
    parts.push(cyl(0.5, 0.5, 0.06, ux, top + 1.19, uz, c('fan'), 10));
    parts.push(span(ux - 0.75, ux + 0.75, top + 0.5, top + 0.95, uz + 0.65, uz + 0.67, c('fan')));
  }
  // A high-bay freezer rising out of the back of the roof, some of the time: the look's other silhouette.
  const highBay = rng.chance(0.45);
  if (highBay) {
    const hb0 = z0 + 2.6;
    const hb1 = z0 + 6.2;
    const hbTop = top + rng.range(1.8, 2.6);
    parts.push(span(a + 0.5, b - 0.5, top + 0.2, hbTop, hb0, hb1, panel));
    parts.push(span(a + 0.47, b - 0.47, hbTop - 0.7, hbTop - 0.15, hb0 - 0.03, hb1 + 0.03, band));
    parts.push(span(a + 0.42, b - 0.42, hbTop - 0.15, hbTop + 0.12, hb0 - 0.08, hb1 + 0.08, c('coldSeam')));
    for (let x = a + 1.85; x < b - 0.8; x += 1.35) parts.push(span(x - 0.05, x + 0.05, top + 0.24, hbTop - 0.7, hb1, hb1 + 0.025, c('coldSeam')));
  }
  // The ammonia receiver, lying along the back of the roof, and a cooling tower.
  parts.push(tube(0.55, 3.6, a + 2.6, top + 0.95, z0 + 1.4, 'x', c('tankWhite'), 12));
  for (const s of [-1.2, 1.2]) parts.push(box(0.25, 0.5, 1.0, a + 2.6 + s, top + 0.24, z0 + 1.4, c('coldRoof')));
  if (!highBay && rng.chance(0.6)) {
    parts.push(box(1.5, 1.7, 1.5, b - 1.4, top + 0.24, z0 + 2.2, c('coldAnnex')));
    parts.push(cyl(0.6, 0.6, 0.3, b - 1.4, top + 1.94, z0 + 2.2, c('fan'), 12));
  }

  // --- The dock annex on +X: doors with black seals, trailers backed onto them ---
  const ax1 = b + 1.7;
  const az0 = z0 + 0.4;
  const az1 = z1 - 3.4;
  parts.push(span(b, ax1, Y, Y + 3.0, az0, az1, c('coldAnnex')));
  parts.push(span(b, ax1 + 0.1, Y + 3.0, Y + 3.18, az0 - 0.1, az1 + 0.1, c('coldRoof')));
  parts.push(span(ax1, ax1 + 0.12, Y + 0.35, Y + 0.8, az0, az1, c('linePaint')));
  const doors = Math.max(2, Math.floor((az1 - az0) / 2.7));
  const pitch = (az1 - az0) / doors;
  const parked = [];
  for (let i = 0; i < doors; i++) {
    const dz = az0 + (i + 0.5) * pitch;
    parts.push(span(ax1, ax1 + 0.16, Y + 0.85, Y + 2.85, dz - 1.0, dz + 1.0, c('dockSeal')));
    parts.push(span(ax1 + 0.16, ax1 + 0.19, Y + 0.95, Y + 2.65, dz - 0.8, dz + 0.8, c('dockDoor')));
    for (const s of [-1.15, 1.15]) parts.push(box(0.14, 0.4, 0.2, ax1 + 0.07, Y + 0.4, dz + s * 0.78, c('dockSeal')));
    glow.push(box(0.06, 0.12, 0.12, ax1 + 0.1, Y + 2.9, dz + 1.15, c(rng.chance(0.5) ? 'warnRed' : 'neonTeal')));
    if (rng.chance(i === 0 ? 1 : 0.55)) parked.push(dz);
  }
  for (const dz of parked) reeferTrailer(parts, ax1 + 0.22, hx - IN - 0.35, dz, band);
  // Bay lines on the yard.
  for (let i = 0; i <= doors; i++) {
    const lz = az0 + i * pitch;
    parts.push(span(ax1 + 0.3, hx - 0.5, Y, PAINT_Y, lz - 0.06, lz + 0.06, c('lineWhite')));
  }

  // --- The corner the camera looks into: silos, or a stack of pallets and a gatehouse ---
  const cx0 = b + 0.5;
  const cz0 = az1 + 0.5;
  if (rng.chance(0.55)) {
    for (let i = 0; i < 2; i++) {
      const sx = cx0 + 1.0 + i * 2.1;
      const sh = rng.range(3.6, 4.8);
      parts.push(cyl(0.9, 0.9, sh, sx, Y + 0.9, cz0 + 1.3, c('tankWhite'), 14));
      parts.push(cyl(0.12, 0.9, 0.6, sx, Y + 0.9 + sh, cz0 + 1.3, c('pipeSilver'), 14));
      parts.push(cyl(0.3, 0.9, 0.7, sx, Y + 0.2, cz0 + 1.3, c('pipeSilver'), 14));
      parts.push(cyl(0.92, 0.92, 0.3, sx, Y + 0.9 + sh * 0.6, cz0 + 1.3, band, 14));
      for (const [dx, dz] of [[-0.7, -0.7], [0.7, -0.7], [-0.7, 0.7], [0.7, 0.7]]) parts.push(box(0.12, 1.1, 0.12, sx + dx, Y, cz0 + 1.3 + dz, c('coldRoof')));
    }
    parts.push(tube(0.08, 2.1, cx0 + 2.05, Y + 4.2, cz0 + 1.3, 'x', c('pipeBlue'), 6));
  } else {
    parts.push(box(1.8, 2.3, 1.6, cx0 + 1.2, Y, cz0 + 1.2, c('coldAnnex')));
    parts.push(box(2.1, 0.14, 1.9, cx0 + 1.2, Y + 2.3, cz0 + 1.2, band));
    litWindow(parts, glow, cx0 + 1.2, Y + 1.0, cz0 + 2.0, 1.1, 0.8, 'z', c('paneFrame'), c('warm'));
    parts.push(...pallets(cx0 + 3.3, cz0 + 0.9, rng.int(2, 4), rng, 0.1), ...pallets(cx0 + 3.4, cz0 + 2.2, rng.int(1, 3), rng, -0.1));
  }
  parts.push(...bollard(hx - IN - 0.2, hz - IN - 0.2), ...bollard(hx - IN - 0.2, az1 + 0.9));
  return done(block, 'harbor-coldstore', parts, glow);
}

// =================================================================================================
// Look 5: the seafood shacks
// =================================================================================================

const SHACK_WORDS = ['CRAB', 'CLAMS', 'CHIPS', 'EELS', 'COD', 'PRAWNS', 'WHELKS', 'TEA', 'OYSTERS', 'SQUID', 'ICES', 'BAIT'];
const SHACK_COLS = ['shackRed', 'shackTeal', 'shackYellow', 'shackWhite', 'shackBlue', 'shackGreen'];
const BUOYS = ['buoyOrange', 'buoyPink', 'buoyYellow', 'buoyWhite'];

/** One shack, gable to the street (+Z), standing on the boardwalk at `base`. */
function shack(parts, glow, rng, a, b, z0, z1, base, colName, text) {
  const h = rng.range(2.1, 2.9);
  const wall = tint(colName, rng, 0.035);
  const board = new THREE.Color(wall).multiplyScalar(0.86);
  const top = base + h;
  const m = (a + b) / 2;
  const w = b - a;
  const g = w * rng.range(0.32, 0.46);
  parts.push(span(a, b, base, top, z0, z1, wall));
  parts.push(prismZ([[a, top], [b, top], [m, top + g]], z0, z1, wall));
  // Weatherboards: a shadow line every 0.45 up the two walls the camera sees.
  for (let y = base + 0.45; y < top - 0.1; y += 0.45) {
    parts.push(span(a, b, y - 0.03, y + 0.03, z1, z1 + 0.025, board));
    parts.push(span(b, b + 0.025, y - 0.03, y + 0.03, z0, z1, board));
  }
  const roofCol = tint(rng.pick(['roofRust', 'roofZinc', 'roofTar', 'canopyGreen', 'roofTile']), rng, 0.04);
  const zc = (z0 + z1) / 2;
  parts.push(beam([a - 0.2, top - 0.14, zc + 0.1], [m, top + g + 0.08, zc + 0.1], 0.1, roofCol, z1 - z0 + 0.5));
  parts.push(beam([b + 0.2, top - 0.14, zc + 0.1], [m, top + g + 0.08, zc + 0.1], 0.1, roofCol, z1 - z0 + 0.5));
  // A stove pipe, some of the time.
  if (rng.chance(0.5)) {
    parts.push(cyl(0.09, 0.09, 1.0, a + w * 0.28, top + g * 0.4, z0 + 0.7, c('lampPost'), 6));
    parts.push(cyl(0.17, 0.05, 0.14, a + w * 0.28, top + g * 0.4 + 1.0, z0 + 0.7, c('lampPost'), 6));
  }
  // The serving hatch, lit, its flap propped open as a canopy, and a counter under it.
  const hatchW = Math.min(1.5, w - 1.15);
  const doorLeft = rng.chance(0.5);
  const hxm = doorLeft ? b - 0.3 - hatchW / 2 : a + 0.3 + hatchW / 2;
  litWindow(parts, glow, hxm, base + 0.95, z1, hatchW, 0.85, 'z', c('paneFrame'), c('amber'));
  parts.push(span(hxm - hatchW / 2 - 0.12, hxm + hatchW / 2 + 0.12, base + 0.82, base + 0.9, z1, z1 + 0.35, c('plank')));
  const flap = c(rng.pick(['awningRed', 'awningBlue', 'awningCream', 'canopyGreen']));
  parts.push(beam([hxm, base + 1.92, z1 + 0.03], [hxm, base + 1.7, z1 + 0.95], hatchW + 0.3, flap, 0.05));
  for (const s of [-1, 1]) parts.push(rod([hxm + s * hatchW * 0.5, base + 0.9, z1 + 0.3], [hxm + s * hatchW * 0.5, base + 1.72, z1 + 0.85], 0.025, c('lampPost'), 4));
  const dx = doorLeft ? a + 0.45 : b - 0.45;
  parts.push(span(dx - 0.3, dx + 0.3, base, base + 1.75, z1, z1 + 0.05, c(rng.pick(['doorTeal', 'doorOx', 'doorBlue', 'doorGreen']))));
  // The name on a board across the gable.
  const px = fitPixel(text, w - 0.5, 0.13);
  const sign = signBoard(text, m, top + 0.12 + 2.5 * px, z1 + 0.02, 'z', { pixel: px, board: c('fasciaBlack'), ink: c('signCream'), pad: 0.1, out: 0.06 });
  parts.push(...sign.board, ...sign.letters);
  // Buoys hung down the +X wall, or a life ring, on the end the camera sees.
  if (rng.chance(0.6)) {
    const n = rng.int(3, 5);
    for (let i = 0; i < n; i++) {
      const bz = z0 + 0.5 + i * ((z1 - z0 - 1.0) / Math.max(1, n - 1));
      const by = base + 1.9 - (i % 2) * 0.35;
      parts.push(rod([b + 0.05, by + 0.5, bz], [b + 0.12, by + 0.15, bz], 0.02, c('ropeDark'), 4));
      parts.push(ball(0.2, b + 0.2, by, bz, c(rng.pick(BUOYS)), { sy: 1.25, detail: 1 }));
    }
  } else {
    parts.push(torus(0.32, 0.1, b + 0.1, base + 1.5, zc, 'x', c('lifeRing'), 10));
  }
  return top + g;
}

function picnicTable(parts, x, z, base, yaw, rng) {
  const wood = tint('plank', rng, 0.04);
  const list = [
    box(1.7, 0.08, 0.75, x, base + 0.72, z, wood),
    box(1.7, 0.07, 0.3, x, base + 0.42, z - 0.68, wood),
    box(1.7, 0.07, 0.3, x, base + 0.42, z + 0.68, wood),
  ];
  for (const s of [-0.6, 0.6]) {
    list.push(beam([x + s, base, z - 0.75], [x + s, base + 0.72, z - 0.2], 0.09, c('post')));
    list.push(beam([x + s, base, z + 0.75], [x + s, base + 0.72, z + 0.2], 0.09, c('post')));
    list.push(box(0.08, 0.07, 1.5, x + s, base + 0.36, z, c('post')));
  }
  parts.push(...list.map((geo) => turned(geo, yaw, x, z)));
}

export function createHarborShacks(block, rng) {
  const { hx, hz } = half(block);
  const parts = [];
  const glow = [];
  // A boardwalk over the whole lot, on short piles, its planks running across.
  const deck = Y + 0.3;
  parts.push(span(-hx + 0.5, hx - 0.5, Y + 0.16, deck, -hz + 0.5, hz - 0.5, c('boardwalk')));
  for (let x = -hx + 1.1; x < hx - 0.6; x += 0.62) parts.push(span(x - 0.03, x + 0.03, deck, deck + 0.012, -hz + 0.5, hz - 0.5, c('boardwalkGap')));
  for (let x = -hx + 0.8; x < hx - 0.5; x += 1.7) {
    parts.push(box(0.28, 0.18, 0.28, x, Y, hz - 0.7, c('postDark')));
    if (x < hx - 2) parts.push(box(0.28, 0.18, 0.28, hx - 0.7, Y, -hz + 0.8 + (x + hx) * 0.92, c('postDark')));
  }
  // The row of shacks along the back, shoulder to shoulder with a slot between each.
  const names = [...SHACK_WORDS];
  const cols = [...SHACK_COLS];
  const n = rng.int(4, 5);
  const total = 2 * hx - 2 * IN - 0.4;
  let x = -hx + IN + 0.2;
  let tallest = 0;
  const cuts = widths(rng, total - (n - 1) * 0.25, n, 1.95);
  const fronts = [];
  cuts.forEach((w) => {
    const z1 = -hz + IN + rng.range(3.0, 3.9);
    const col = cols.splice(rng.int(0, cols.length - 1), 1)[0];
    const text = names.splice(rng.int(0, names.length - 1), 1)[0];
    tallest = Math.max(tallest, shack(parts, glow, rng, x, x + w, -hz + IN, z1, deck, col, text));
    fronts.push([x + w / 2, z1]);
    x += w + 0.25;
  });

  // Festoon lights: a string of coloured bulbs on poles down the two street sides.
  const poleH = 2.9;
  const festoon = (ax, az, bx, bz) => {
    for (const [px, pz] of [[ax, az], [bx, bz]]) parts.push(box(0.1, poleH, 0.1, px, deck, pz, c('postDark')));
    const bulbs = Math.round(Math.hypot(bx - ax, bz - az) / 0.6);
    const bulbCols = ['warm', 'neonRed', 'signGold', 'neonTeal', 'warm'];
    for (let i = 1; i < bulbs; i++) {
      const t = i / bulbs;
      const sag = Math.sin(t * Math.PI) * 0.45;
      glow.push(box(0.15, 0.17, 0.15, ax + (bx - ax) * t, deck + poleH - 0.12 - sag, az + (bz - az) * t, c(bulbCols[i % bulbCols.length])));
    }
    parts.push(beam([ax, deck + poleH - 0.02, az], [(ax + bx) / 2, deck + poleH - 0.42, (az + bz) / 2], 0.03, c('lampPost')));
    parts.push(beam([bx, deck + poleH - 0.02, bz], [(ax + bx) / 2, deck + poleH - 0.42, (az + bz) / 2], 0.03, c('lampPost')));
  };
  const fz = hz - 0.8;
  const fx = hx - 0.8;
  festoon(-hx + 0.8, fz, -0.1, fz);
  festoon(-0.1, fz, fx, fz);
  festoon(fx, fz, fx, 0.6);

  // The yard in front: tables, a net drying on a rack, pots, an upturned dinghy.
  const tables = rng.int(2, 3);
  for (let i = 0; i < tables; i++) {
    picnicTable(parts, -hx + 2.6 + i * 3.1 + rng.jitter(0.3), hz - 2.6 + rng.jitter(0.4), deck, rng.jitter(0.25), rng);
  }
  // The net rack: two trestles and a net slung between them with its floats.
  const nx = hx - 3.3;
  const nz = 1.2 + rng.jitter(0.3);
  for (const s of [-1.3, 1.3]) {
    parts.push(beam([nx + s, deck, nz - 0.4], [nx + s, deck + 1.7, nz], 0.09, c('post')));
    parts.push(beam([nx + s, deck, nz + 0.4], [nx + s, deck + 1.7, nz], 0.09, c('post')));
  }
  parts.push(rod([nx - 1.5, deck + 1.7, nz], [nx + 1.5, deck + 1.7, nz], 0.04, c('post'), 5));
  parts.push(beam([nx, deck + 1.68, nz], [nx, deck + 0.35, nz + 0.75], 2.5, c('net'), 0.04));
  for (let i = 0; i < 5; i++) parts.push(ball(0.11, nx - 1.1 + i * 0.55, deck + 0.42, nz + 0.76, c(BUOYS[i % 3]), { detail: 0 }));
  parts.push(...potStack(-hx + 1.3, 0.9 + rng.jitter(0.3), rng).map((geo) => geo.translate(0, deck - Y, 0)));
  if (rng.chance(0.7)) {
    // A dinghy turned over for the winter.
    const bx = -1.2 + rng.jitter(0.8);
    const bz = 1.6;
    const yaw = rng.range(-0.5, 0.5);
    const dinghy = hull([[1.5, 0, 0], [0.7, 0, 0.6], [-1.3, 0, 0.62], [-1.3, 0, -0.62], [0.7, 0, -0.6], [1.2, 0.5, 0], [-1.2, 0.6, 0.2], [-1.2, 0.6, -0.2]], c(rng.pick(['hullBlue', 'shackRed', 'shackWhite', 'boxTeal'])));
    dinghy.rotateY(yaw);
    dinghy.translate(bx, deck, bz);
    parts.push(dinghy, turned(box(2.6, 0.08, 0.1, bx, deck + 0.56, bz, c('postDark')), yaw, bx, bz));
  }
  // A barrel table and a chalkboard by a hatch, and gulls on the ridge and the rail.
  const [bx0, bz0] = fronts[rng.int(0, fronts.length - 1)];
  parts.push(cyl(0.3, 0.26, 0.8, bx0 + 0.9, deck, bz0 + 1.3, c('barrel'), 8), cyl(0.32, 0.32, 0.06, bx0 + 0.9, deck + 0.4, bz0 + 1.3, c('barrelHoop'), 8));
  parts.push(beam([bx0 - 0.8, deck, bz0 + 1.0], [bx0 - 0.8, deck + 0.95, bz0 + 1.2], 0.6, c('fasciaBlack'), 0.05));
  parts.push(...gull(fronts[0][0], tallest - 0.02, -hz + IN + 1.4, rng.range(0, 6)), ...gull(fx, deck + poleH, 0.6, 2.4));
  return done(block, 'harbor-shacks', parts, glow);
}

export const FILLERS = [
  { id: 'harbor-warehouses', label: 'Harbor: brick bonded warehouses', create: createHarborWarehouses, glow: fillerGlow },
  { id: 'harbor-sheds', label: 'Harbor: tin sheds and a boat yard', create: createHarborSheds, glow: fillerGlow },
  { id: 'harbor-taverns', label: 'Harbor: sailors\' bars and chandlers', create: createHarborTaverns, glow: fillerGlow },
  { id: 'harbor-coldstore', label: 'Harbor: cold store and reefer dock', create: createHarborColdStore, glow: fillerGlow },
  { id: 'harbor-shacks', label: 'Harbor: seafood shacks on a boardwalk', create: createHarborShacks, glow: fillerGlow },
];

// Kept so a later look can reuse them without re-deriving the widths.
export { forklift, fence, boatOnStands, potStack, wordCols, rod };
