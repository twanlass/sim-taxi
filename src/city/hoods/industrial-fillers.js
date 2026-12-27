import {
  LOT_Y, PAINT_Y, archWindow, ball, beam, bollard, box, c, cyl, drum, drumLying, fence, finish, pallet, pane, pipe,
  prism, span, tint, truck, wallWord, wordCols,
} from './industrial-kit.js';

// The Works' ordinary blocks: four looks for one hood (industrial.js lists them).
//
//   mill     brick, arched windows, a fire escape, a painted end wall, a square chimney
//   units    a terrace of corrugated sheds with roller doors and a forecourt full of work
//   tanks    a bunded tank farm behind a pipe rack
//   lofts    tall big-windowed warehouses gone residential, a rooftop sign and a cafe awning
//
// Every one keeps the outer 0.9 of the platform as pavement and puts what is tall toward −X −Z,
// because only +X and +Z faces are ever seen (city/hoods/README.md).

const EDGE = 0.9;

// --- 1. The brick mill ----------------------------------------------------------------------------

const MILL_FLOOR = 1.5;
const MILL_ADS = ['FLOUR', 'SOAP', 'TWINE', 'BOLTS', 'GLUE', 'OATS', 'ROPE', 'NAILS'];
const AD_PAINTS = [['adCream', 'adInk'], ['adBlue', 'adCream'], ['adRed', 'adCream'], ['adMustard', 'adInk'], ['adGreen', 'adCream']];

/** A brick body: walls, a string course, a dark corbelled cornice and a tar roof inside it. */
function brickBody(solid, bx0, bx1, bz0, bz1, base, h, wall) {
  solid.push(
    span(bx0, bx1, base, base + h, bz0, bz1, wall),
    span(bx0 - 0.05, bx1 + 0.05, base + MILL_FLOOR + 0.28, base + MILL_FLOOR + 0.4, bz0 - 0.05, bz1 + 0.05, c('stone')),
    // The cornice stands 0.02 over the wall head, so their two tops are not one plane.
    span(bx0 - 0.12, bx1 + 0.12, base + h - 0.3, base + h + 0.02, bz0 - 0.12, bz1 + 0.12, c('brickDark')),
    span(bx0 + 0.2, bx1 - 0.2, base + h + 0.02, base + h + 0.06, bz0 + 0.2, bz1 - 0.2, c('roofTar')),
  );
}

/** Rows of arched windows on one face, a share of them lit. Returns the bay centres. */
function millWindows(solid, glow, rng, face, a0, a1, at, base, floors, { skip = () => false, lit = 0.2 } = {}) {
  const n = Math.max(1, Math.floor((a1 - a0 - 0.5) / 1.45));
  const pitch = (a1 - a0) / n;
  const bays = Array.from({ length: n }, (_, i) => a0 + pitch * (i + 0.5));
  for (let f = 0; f < floors; f++) {
    bays.forEach((u, i) => {
      if (skip(f, i, n)) return;
      const on = rng.chance(lit);
      (on ? glow : solid).push(...archWindow(face, u, base + 0.5 + f * MILL_FLOOR, at, 0.7, 0.6,
        c(on ? 'lit' : rng.chance(0.3) ? 'glassLite' : 'glass')));
    });
  }
  return bays;
}

export function createMill(block, rng) {
  const { x0, x1, z0, z1 } = block.bounds;
  const base = LOT_Y;
  const solid = [];
  const glow = [];
  const brick = rng.pick(['brickRed', 'brickRed', 'brickBrown', 'brickSoot', 'brickOchre']);
  const wall = tint(brick, rng, 0.03);
  const floors = rng.int(3, 4);
  const h = floors * MILL_FLOOR + 0.45;

  // The mill proper along the back, and a wing coming forward on the −X side.
  const mx0 = x0 + EDGE;
  const mx1 = x1 - EDGE;
  const mz0 = z0 + EDGE;
  const mz1 = mz0 + rng.range(5.0, 6.0);
  const wingW = rng.range(4.0, 5.0);
  const wingFloors = floors - rng.int(0, 1);
  const wh = wingFloors * MILL_FLOOR + 0.45;
  const wx1 = mx0 + wingW;
  const wz1 = z1 - EDGE;
  brickBody(solid, mx0, mx1, mz0, mz1, base, h, wall);
  brickBody(solid, mx0 + 0.04, wx1, mz1, wz1, base, wh, tint(brick, rng, 0.03));

  // Front of the mill, right of the wing: windows, and a fire escape down one bay.
  const escape = rng.int(1, 2);
  const bays = millWindows(solid, glow, rng, '+z', wx1 + 0.3, mx1, mz1, base, floors);
  const eu = bays[Math.min(escape, bays.length - 1)];
  const iron = c('steelDark');
  for (let f = 1; f < floors; f++) {
    const y = base + 0.36 + f * MILL_FLOOR;
    solid.push(
      span(eu - 1.0, eu + 1.0, y - 0.07, y, mz1, mz1 + 0.75, iron),
      span(eu - 1.0, eu + 1.0, y + 0.55, y + 0.61, mz1 + 0.7, mz1 + 0.75, iron),
      box(0.06, 0.6, 0.06, eu - 0.97, y, mz1 + 0.72, iron),
      box(0.06, 0.6, 0.06, eu + 0.97, y, mz1 + 0.72, iron),
    );
    const s = f % 2 ? 1 : -1;
    if (f > 1) solid.push(beam([eu - s * 0.8, y - MILL_FLOOR, mz1 + 0.45], [eu + s * 0.8, y - 0.04, mz1 + 0.45], 0.4, 0.06, iron));
  }
  solid.push(box(0.3, MILL_FLOOR - 0.5, 0.05, eu - 0.6, base + 0.75, mz1 + 0.6, iron));

  // The mill's +X end wall: a painted ad over a row of ground-floor windows, or windows throughout.
  const painted = rng.chance(0.75);
  millWindows(solid, glow, rng, '+x', mz0, mz1, mx1, base, floors, { skip: (f) => painted && f > 0 });
  if (painted) {
    const [bg, ink] = rng.pick(AD_PAINTS);
    const word = rng.pick(MILL_ADS);
    const ay0 = base + MILL_FLOOR + 0.6;
    const ay1 = base + h - 0.5;
    const aw = mz1 - mz0 - 0.8;
    const cz = (mz0 + mz1) / 2;
    solid.push(span(mx1, mx1 + 0.03, ay0, ay1, cz - aw / 2, cz + aw / 2, c(bg)));
    solid.push(span(mx1, mx1 + 0.045, ay0 + 0.15, ay0 + 0.25, cz - aw / 2 + 0.2, cz + aw / 2 - 0.2, c(ink)));
    const pixel = Math.min((aw - 0.6) / wordCols(word), (ay1 - ay0 - 0.8) / 5);
    solid.push(...wallWord(word, '+x', mx1 + 0.03, (ay0 + ay1) / 2 + 0.12, cz, pixel, c(ink), 0.03));
  }

  // The wing: windows on both seen faces and a cart arch at its foot.
  millWindows(solid, glow, rng, '+x', mz1 + 0.2, wz1, wx1, base, wingFloors);
  const wingBays = millWindows(solid, glow, rng, '+z', mx0, wx1, wz1, base, wingFloors, {
    skip: (f, i, n) => f === 0 && i === Math.floor(n / 2),
  });
  const du = wingBays[Math.floor(wingBays.length / 2)];
  solid.push(...archWindow('+z', du, base, wz1, 1.1, 1.25, c('adInk'), null));

  // The yard in the corner the camera faces: a low brick wall with a gateway, and what stands in it.
  const yard = { x0: wx1 + 0.1, x1: mx1, z0: mz1 + 0.1, z1: wz1 };
  solid.push(span(yard.x0, yard.x1, LOT_Y - 0.04, LOT_Y, yard.z0, yard.z1, c('lotAsphalt')));
  const gate = yard.x0 + (yard.x1 - yard.x0) * rng.range(0.35, 0.6);
  for (const [a, b] of [[yard.x0, gate - 1.4], [gate + 1.4, yard.x1]]) {
    solid.push(span(a, b, base, base + 0.9, yard.z1 - 0.3, yard.z1, c('brickDark')),
      span(a - 0.03, b + 0.03, base + 0.9, base + 1.0, yard.z1 - 0.34, yard.z1 + 0.04, c('stone')));
  }
  for (const s of [-1, 1]) solid.push(box(0.5, 1.5, 0.5, gate + s * 1.45, base, yard.z1 - 0.15, c('brickDark')), box(0.6, 0.12, 0.6, gate + s * 1.45, base + 1.5, yard.z1 - 0.15, c('stone')));

  if (rng.chance(0.6)) {
    // A boiler house against the mill, and a square brick chimney tapering in three lifts.
    const bx = mx1 - 2.0;
    const bz = mz1 + 1.5;
    solid.push(span(bx - 1.6, bx + 1.6, base, base + 2.3, mz1, bz + 1.3, tint('brickDark', rng, 0.03)),
      span(bx - 1.7, bx + 1.7, base + 2.3, base + 2.42, mz1, bz + 1.4, c('roofTar')),
      pane('+z', bx - 0.7, base, bz + 1.3, 1.0, 1.7, c('adInk')));
    glow.push(pane('+z', bx + 0.8, base + 0.9, bz + 1.3, 0.6, 0.6, c('furnace')));
    const top = h + rng.range(3.2, 4.6);
    const cxs = bx + 0.6;
    let y = base + 2.42;
    [[1.3, 0.34], [1.1, 0.33], [0.92, 0.33]].forEach(([w, share]) => {
      const dy = (top - 2.42) * share;
      solid.push(box(w, dy, w, cxs, y, bz, wall));
      y += dy;
    });
    solid.push(box(1.08, 0.2, 1.08, cxs, y - 0.5, bz, c('stone')), box(0.98, 0.14, 0.98, cxs, y, bz, c('brickDark')));
  } else {
    // A wooden water tank on the roof, and a truck in the yard.
    const tx = mx1 - 2.2;
    const tz = mz0 + 2.0;
    const ty = base + h + 0.06;
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) solid.push(box(0.12, 1.0, 0.12, tx + sx * 0.6, ty, tz + sz * 0.6, iron));
    solid.push(cyl(0.95, 0.95, 1.5, tx, ty + 1.0, tz, c('woodDark'), 10), cyl(1.05, 0.05, 0.6, tx, ty + 2.5, tz, c('roofRust'), 10),
      cyl(0.98, 0.98, 0.08, tx, ty + 1.4, tz, iron, 10, true), cyl(0.98, 0.98, 0.08, tx, ty + 2.1, tz, iron, 10, true));
    solid.push(...truck(yard.x1 - 3.2, LOT_Y, yard.z0 + 1.6, 'x', -1, c('truckWhite'), c(rng.pick(['doorBlue', 'truckCab', 'doorGreen']))));
  }
  // Loose stock by the gate.
  const drums = rng.int(2, 4);
  for (let i = 0; i < drums; i++) solid.push(...drum(yard.x0 + 0.5 + i * 0.62, base, yard.z1 - 0.8 - (i % 2) * 0.5, c(rng.pick(['drumBlue', 'drumRed', 'drumRust']))));
  solid.push(...pallet(yard.x0 + 0.9, base, yard.z0 + 0.8, rng.int(1, 2), c(rng.pick(['wood', 'crateRed', 'adCream']))));

  return finish(block, 'industrial-mill', { solid, glow });
}

// --- 2. The workshop units ------------------------------------------------------------------------

const UNIT_TRADES = ['TYRES', 'WELD', 'PAINT', 'PARTS', 'BRAKES', 'GEARS', 'TOOLS', 'AXLES', 'TOW', 'MOT'];
const CLADS = ['cladGreen', 'cladBlue', 'cladCream', 'cladRed', 'cladGrey', 'cladMustard'];
const DOORS = ['doorYellow', 'doorBlue', 'doorRed', 'doorGrey', 'doorGreen'];
const ROOFS = ['roofGalv', 'roofGalvDark', 'roofRust'];

/** A stack of tyres. */
function tyres(x, y, z, n) {
  return Array.from({ length: n }, (_, i) => cyl(0.38, 0.38, 0.24, x + (i % 2) * 0.05, y + i * 0.25, z, c('rubber'), 8));
}

/** A forklift, forks toward +x. */
function forklift(x, y, z) {
  return [
    box(1.2, 0.6, 0.8, x, y + 0.15, z, c('craneYellow')), box(0.5, 0.5, 0.82, x - 0.4, y + 0.6, z, c('hazardBlack')),
    box(0.06, 1.0, 0.06, x - 0.1, y + 0.75, z - 0.36, c('steelDark')), box(0.06, 1.0, 0.06, x - 0.1, y + 0.75, z + 0.36, c('steelDark')),
    box(0.8, 0.05, 0.84, x - 0.3, y + 1.75, z, c('steelDark')),
    box(0.08, 1.9, 0.08, x + 0.66, y + 0.1, z - 0.25, c('steelDark')), box(0.08, 1.9, 0.08, x + 0.66, y + 0.1, z + 0.25, c('steelDark')),
    box(0.8, 0.05, 0.1, x + 1.1, y + 0.3, z - 0.25, c('steelLight')), box(0.8, 0.05, 0.1, x + 1.1, y + 0.3, z + 0.25, c('steelLight')),
    box(0.3, 0.36, 0.2, x - 0.35, y, z - 0.42, c('rubber')), box(0.3, 0.36, 0.2, x - 0.35, y, z + 0.42, c('rubber')),
    box(0.3, 0.36, 0.2, x + 0.4, y, z - 0.42, c('rubber')), box(0.3, 0.36, 0.2, x + 0.4, y, z + 0.42, c('rubber')),
  ];
}

/** A skip: a steel tub with sloped ends, 2.2 along x. */
function skip(x, y, z, col) {
  return [
    prism([[x - 0.75, y], [x + 0.75, y], [x + 1.1, y + 0.95], [x - 1.1, y + 0.95]], 'z', z - 0.6, z + 0.6, col),
    span(x - 0.95, x + 0.95, y + 0.95, y + 1.05, z - 0.5, z + 0.5, c('coal')),
  ];
}

export function createUnits(block, rng) {
  const { x0, x1, z0, z1 } = block.bounds;
  const base = LOT_Y;
  const solid = [];
  const glow = [];
  solid.push(span(x0 + EDGE, x1 - EDGE, LOT_Y - 0.04, LOT_Y, z0 + EDGE, z1 - EDGE, c('lotAsphalt')));

  // Split the back of the block into two or three units of uneven width.
  const n = rng.chance(0.55) ? 3 : 2;
  const weights = Array.from({ length: n }, () => rng.range(0.8, 1.25));
  const total = weights.reduce((a, b) => a + b, 0);
  const full = x1 - x0 - 2 * EDGE;
  const clads = [...CLADS].sort(() => rng.next() - 0.5);
  const trades = [...UNIT_TRADES].sort(() => rng.next() - 0.5);
  let ux0 = x0 + EDGE;
  let frontMax = -Infinity;
  for (let i = 0; i < n; i++) {
    const w = (full * weights[i]) / total;
    const ux1 = ux0 + w;
    const mid = (ux0 + ux1) / 2;
    const uz0 = z0 + EDGE;
    const uz1 = uz0 + rng.range(5.8, 7.0);
    frontMax = Math.max(frontMax, uz1);
    const h = rng.range(2.9, 3.7);
    const wall = tint(clads[i], rng, 0.03);
    const rib = wall.clone().multiplyScalar(0.84);
    const roof = c(rng.pick(ROOFS));
    const gable = rng.chance(0.6);
    const rise = gable ? rng.range(0.9, 1.3) : rng.range(1.0, 1.5);
    const zc = (uz0 + uz1) / 2;
    const depth = uz1 - uz0;
    if (gable) {
      solid.push(prism([[ux0, base], [ux1, base], [ux1, base + h], [mid, base + h + rise], [ux0, base + h]], 'z', uz0, uz1, wall));
      solid.push(beam([ux0 - 0.15, base + h + 0.02, zc], [mid, base + h + rise + 0.07, zc], depth + 0.5, 0.09, roof),
        beam([mid, base + h + rise + 0.07, zc], [ux1 + 0.15, base + h + 0.02, zc], depth + 0.5, 0.09, roof));
      // A strip of rooflight on the slope the camera sees.
      solid.push(beam([mid + w * 0.12, base + h + rise * 0.76 + 0.1, zc], [mid + w * 0.38, base + h + rise * 0.24 + 0.1, zc], depth * 0.5, 0.05, c('glassLite')));
    } else {
      // A lean-to: high at the back wall's −X side, falling toward the camera.
      solid.push(prism([[ux0, base], [ux1, base], [ux1, base + h], [ux0, base + h + rise]], 'z', uz0, uz1, wall));
      solid.push(beam([ux0 - 0.15, base + h + rise + 0.07, zc], [ux1 + 0.2, base + h + 0.04, zc], depth + 0.5, 0.09, roof));
      solid.push(cyl(0.3, 0.3, 0.5, mid - w * 0.2, base + h + rise * 0.7, zc - 1, c('steelLight'), 8), ball(0.34, mid - w * 0.2, base + h + rise * 0.7 + 0.6, zc - 1, c('steelLight'), 1, 0.7));
    }

    // The roller door, sometimes half up on a lit bay.
    const dw = Math.min(3.0, w - 1.5);
    const dh = 2.2;
    const up = rng.chance(0.4) ? rng.range(0.9, 1.5) : 0;
    const door = c(rng.pick(DOORS));
    if (up) {
      solid.push(span(mid - dw / 2, mid + dw / 2, base, base + up, uz1, uz1 + 0.02, c('adInk')));
      glow.push(span(mid - dw / 2 + 0.3, mid + dw / 2 - 0.3, base + 0.25, base + up - 0.2, uz1 + 0.02, uz1 + 0.035, c('litWarm')));
    }
    solid.push(span(mid - dw / 2, mid + dw / 2, base + up, base + dh, uz1, uz1 + 0.05, door));
    for (let y = base + up + 0.3; y < base + dh - 0.1; y += 0.36) {
      solid.push(span(mid - dw / 2, mid + dw / 2, y, y + 0.05, uz1 + 0.05, uz1 + 0.07, c('steelDark')));
    }
    solid.push(span(mid - dw / 2 - 0.1, mid + dw / 2 + 0.1, base + dh, base + dh + 0.14, uz1, uz1 + 0.12, c('steelDark')));
    // The trade, on a board over the door.
    const word = trades[i % trades.length];
    const bw = Math.min(w - 0.5, dw + 0.9);
    const pixel = Math.min(0.15, (bw - 0.35) / wordCols(word));
    const boardCol = rng.pick(['signBoard', 'adCream', 'adRed']);
    const ink = boardCol === 'adCream' ? 'adInk' : 'adCream';
    solid.push(span(mid - bw / 2, mid + bw / 2, base + dh + 0.2, base + dh + 0.3 + pixel * 5 + 0.12, uz1, uz1 + 0.08, c(boardCol)));
    solid.push(...wallWord(word, '+z', mid, base + dh + 0.25 + pixel * 2.5 + 0.06, uz1 + 0.08, pixel, c(ink), 0.03));
    // Corrugation: ribs either side of the door, and down the last unit's seen side.
    for (let u = ux0 + 0.22; u < ux1 - 0.1; u += 0.42) {
      if (Math.abs(u - mid) < dw / 2 + 0.16) continue;
      solid.push(span(u - 0.035, u + 0.035, base + 0.05, base + h - 0.05, uz1, uz1 + 0.03, rib));
    }
    if (i === n - 1) {
      for (let u = uz0 + 0.3; u < uz1 - 0.1; u += 0.5) solid.push(span(ux1, ux1 + 0.03, base + 0.05, base + h - 0.05, u - 0.035, u + 0.035, rib));
      solid.push(pane('+x', zc + 0.8, base + 1.3, ux1, 1.6, 0.8, c('glass')), pane('+x', zc - 1.6, base, ux1, 0.8, 1.9, c('steelDark')));
    }
    ux0 = ux1;
  }

  // The forecourt: whatever the trades left out.
  const fz0 = frontMax + 0.6;
  const fz1 = z1 - EDGE - 0.3;
  const slots = [x0 + EDGE + 1.4, x0 + EDGE + 4.4, x0 + EDGE + 7.4, x0 + EDGE + 10.2].sort(() => rng.next() - 0.5);
  const fzm = (fz0 + fz1) / 2;
  solid.push(...tyres(slots[0], base, fz0 + 0.2, rng.int(3, 5)), ...tyres(slots[0] + 0.85, base, fz0 + 0.3, rng.int(2, 4)));
  solid.push(...skip(slots[1], base, fzm + 0.5, c(rng.pick(['doorYellow', 'doorBlue', 'rust']))));
  solid.push(...forklift(slots[2] - 0.4, base, fzm + 0.3), ...pallet(slots[2] + 1.0, base + 0.3, fzm + 0.3, 1, c(rng.pick(['crateRed', 'crateBlue', 'wood']))));
  for (let k = 0; k < 3; k++) solid.push(...drum(slots[3] - 0.4 + k * 0.6, base, fz0 + 0.2 + (k % 2) * 0.45, c(rng.pick(['drumBlue', 'drumRed', 'drumRust']))));
  // Oil on the tarmac.
  for (let k = 0; k < 3; k++) {
    const ox = x0 + EDGE + rng.range(1, full - 1);
    solid.push(span(ox - rng.range(0.4, 0.9), ox + rng.range(0.4, 0.9), LOT_Y, PAINT_Y, fzm - rng.range(0.2, 0.7), fzm + rng.range(0.2, 0.8), c('lotOil')));
  }
  solid.push(...bollard(x1 - EDGE - 0.3, base, z1 - EDGE - 0.3), ...bollard(x0 + EDGE + 0.3, base, z1 - EDGE - 0.3));

  return finish(block, 'industrial-units', { solid, glow });
}

// --- 3. The tank farm -----------------------------------------------------------------------------

const TANK_PAINTS = ['tankCream', 'tankGreen', 'tankWhite', 'tankRust', 'tankBlue'];
const BANDS = ['pipeRed', 'pipeBlue', 'pipeYellow', 'rust', 'pipeGreen'];

/** An upright storage tank: shell, shallow cone roof, a paint band, a rail round the top and a ladder. */
function tank(solid, rng, x, z, r, h, base) {
  const col = tint(rng.pick(TANK_PAINTS), rng, 0.03);
  const seg = r > 1.7 ? 16 : 12;
  solid.push(
    cyl(r, r, h, x, base, z, col, seg),
    cyl(r, 0.25, 0.4, x, base + h, z, col.clone().multiplyScalar(0.86), seg),
    cyl(r + 0.04, r + 0.04, 0.12, x, base + h - 0.12, z, c('steelDark'), seg, true),
    cyl(r + 0.025, r + 0.025, 0.45, x, base + h * 0.62, z, c(rng.pick(BANDS)), seg, true),
    cyl(r + 0.06, r + 0.06, 0.18, x, base, z, c('concreteDark'), seg, true),
    cyl(r - 0.06, r - 0.06, 0.05, x, base + h + 0.5, z, c('steelLight'), seg, true),
  );
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2;
    solid.push(box(0.05, 0.5, 0.05, x + Math.cos(a) * (r - 0.06), base + h, z + Math.sin(a) * (r - 0.06), c('steelLight')));
  }
  // The ladder, on the bearing the camera looks down.
  const lx = x + (r + 0.08) * Math.SQRT1_2;
  const lz = z + (r + 0.08) * Math.SQRT1_2;
  solid.push(box(0.05, h + 0.5, 0.05, lx + 0.14, base, lz - 0.14, c('steelDark')), box(0.05, h + 0.5, 0.05, lx - 0.14, base, lz + 0.14, c('steelDark')));
  for (let y = 0.4; y < h; y += 0.5) solid.push(beam([lx + 0.14, base + y, lz - 0.14], [lx - 0.14, base + y, lz + 0.14], 0.04, 0.04, c('steelDark')));
}

export function createTanks(block, rng) {
  const { x0, x1, z0, z1 } = block.bounds;
  const base = LOT_Y;
  const solid = [];
  const glow = [];
  const bx0 = x0 + EDGE;
  const bx1 = x1 - EDGE;
  const bz0 = z0 + EDGE;
  const rackZ = z1 - EDGE - 1.2;
  const bz1 = rackZ - 1.0;
  solid.push(span(bx0, bx1, LOT_Y - 0.04, LOT_Y, bz0, z1 - EDGE, c('lotConcrete')));
  // The bund: a low wall round the tanks.
  const bund = c('concrete');
  solid.push(span(bx0, bx1, base, base + 0.45, bz0, bz0 + 0.2, bund), span(bx0, bx1, base, base + 0.45, bz1 - 0.2, bz1, bund),
    span(bx0, bx0 + 0.2, base, base + 0.45, bz0 + 0.2, bz1 - 0.2, bund), span(bx1 - 0.2, bx1, base, base + 0.45, bz0 + 0.2, bz1 - 0.2, bund));
  solid.push(span(bx0 + 0.2, bx1 - 0.2, LOT_Y, LOT_Y + 0.03, bz0 + 0.2, bz1 - 0.2, c('lotGravel')));

  // Two big tanks along the back; smaller ones, or a sphere, in front.
  const feeds = [];
  const rA = rng.range(2.0, 2.5);
  const rB = rng.range(1.7, 2.3);
  const hA = rng.range(4.6, 6.2);
  const hB = rng.range(3.8, 5.4);
  const ax = bx0 + 0.5 + rA;
  const bx = Math.min(bx1 - 0.5 - rB, ax + rA + rB + rng.range(0.5, 1.4));
  tank(solid, rng, ax, bz0 + 0.5 + rA, rA, hA, base);
  tank(solid, rng, bx, bz0 + 0.5 + rB, rB, hB, base);
  const front = bz1 - 0.5;
  const sphereFirst = rng.chance(0.6);
  let fx = bx1 - 0.5;
  for (let k = 0; k < 3 && fx > bx0 + 3; k++) {
    if (k === 1 && sphereFirst) {
      // A pressure sphere on legs.
      const r = 1.45;
      const sx = fx - r - 0.1;
      const sz = front - r - 0.1;
      solid.push(ball(r, sx, base + r + 1.0, sz, tint('tankWhite', rng, 0.02), 2), cyl(r + 0.03, r + 0.03, 0.14, sx, base + r + 0.93, sz, c('steelDark'), 14, true),
        cyl(0.16, 0.16, 0.3, sx, base + 2 * r + 0.95, sz, c('steelDark'), 6));
      for (let j = 0; j < 6; j++) {
        const a = (j / 6) * Math.PI * 2 + 0.3;
        solid.push(pipe([sx + Math.cos(a) * r * 0.98, base, sz + Math.sin(a) * r * 0.98], [sx + Math.cos(a) * r * 0.9, base + r + 0.8, sz + Math.sin(a) * r * 0.9], 0.09, c('steelDark'), 5));
      }
      feeds.push([sx, sz + r * 0.6]);
      fx = sx - r - 0.6;
    } else {
      const r = rng.range(1.1, 1.5);
      const tx = fx - r;
      tank(solid, rng, tx, front - r, r, rng.range(2.2, 3.4), base);
      feeds.push([tx, front - r + r]);
      fx = tx - r - rng.range(0.5, 1.0);
    }
  }

  // The pipe rack along the front: portals, four runs, and a drop from each front tank.
  const steel = c('steelDark');
  const rackH = 2.1;
  for (let x = bx0 + 0.6; x <= bx1 - 0.5; x += (bx1 - bx0 - 1.2) / 4) {
    solid.push(box(0.14, rackH, 0.14, x, base, rackZ - 0.55, steel), box(0.14, rackH, 0.14, x, base, rackZ + 0.55, steel),
      span(x - 0.08, x + 0.08, base + rackH, base + rackH + 0.14, rackZ - 0.7, rackZ + 0.7, steel));
  }
  const runs = [['pipeYellow', 0.13, -0.45], ['pipeSilver', 0.17, -0.1], ['pipeRed', 0.1, 0.22], ['pipeBlue', 0.12, 0.5]];
  for (const [col, r, dz] of runs) {
    solid.push(pipe([bx0 + 0.3, base + rackH + 0.14 + r, rackZ + dz], [bx1 - 0.2, base + rackH + 0.14 + r, rackZ + dz], r, c(col), 7));
    for (let x = bx0 + 2; x < bx1 - 1; x += 3.1) solid.push(drumLying(r + 0.05, 0.1, x + dz, base + rackH + 0.14 + r, rackZ + dz, 'x', c('steelDark'), 7));
  }
  feeds.forEach(([tx, tz], k) => {
    const [col, r, dz] = runs[k % runs.length];
    const y = base + 0.55;
    solid.push(pipe([tx, y, tz - 0.1], [tx, y, rackZ + dz], r, c(col), 7), pipe([tx, y, rackZ + dz], [tx, base + rackH + 0.14 + r, rackZ + dz], r, c(col), 7),
      ball(r * 1.25, tx, y, rackZ + dz, c(col), 1));
    // A valve: a red wheel on a stem.
    const vz = (tz + rackZ + dz) / 2;
    solid.push(box(0.06, 0.45, 0.06, tx, y, vz, c('steelDark')), cyl(0.24, 0.24, 0.05, tx, y + 0.45, vz, c('hazardRed'), 8));
  });

  // A vent stack with a pilot flame, some of the time.
  if (rng.chance(0.55)) {
    const vx = bx1 - 0.7;
    const vz = bz0 + 0.7;
    const top = base + rng.range(7.5, 9);
    solid.push(pipe([vx, base, vz], [vx, top, vz], 0.12, c('steelLight'), 6), cyl(0.2, 0.26, 0.35, vx, top, vz, c('steelDark'), 6));
    for (const s of [0.35, 0.7]) solid.push(pipe([vx, base + (top - base) * s, vz], [vx - 1.4 * s - 0.6, base, vz + 0.2], 0.03, c('wire'), 3));
    glow.push(ball(0.26, vx, top + 0.5, vz, c('furnace'), 1, 1.5));
  }
  solid.push(...fence('x', bx0, bx1, z1 - EDGE - 0.05, base, 1.3), ...fence('z', rackZ - 1.0, z1 - EDGE - 0.05, bx1 - 0.05, base, 1.3));
  solid.push(...drum(bx0 + 0.5, base, rackZ + 0.1, c('drumRed')), ...drum(bx0 + 1.1, base, rackZ + 0.3, c('drumBlue')));

  return finish(block, 'industrial-tanks', { solid, glow });
}

// --- 4. The lofts ---------------------------------------------------------------------------------

const LOFT_FLOOR = 1.7;
const LOFT_WALLS = ['paintCream', 'paintCharcoal', 'paintOxblood', 'brickRed', 'brickBrown', 'concrete'];
const LOFT_SIGNS = ['ACME', 'APEX', 'ATLAS', 'LOFTS', 'ZENITH', 'UNION'];
const LOFT_ADS = [['DRINK', 'COLA'], ['ACME', 'PIANOS'], ['STAR', 'TEA'], ['KING', 'SOAP'], ['BEST', 'BOOTS']];

/** A factory sash: a wide pane with a grid of glazing bars. */
function sash(solid, glow, rng, face, u, y, at, w, h, litShare) {
  const on = rng.chance(litShare);
  (on ? glow : solid).push(pane(face, u, y, at, w, h, c(on ? rng.pick(['lit', 'lit', 'litWarm', 'litCool']) : rng.chance(0.35) ? 'glassLite' : 'glass'), 0.04));
  const bar = c(on ? 'adInk' : 'muntin');
  solid.push(pane(face, u, y + h / 2 - 0.025, at, w, 0.05, bar, 0.06));
  for (const s of [-1, 1]) solid.push(pane(face, u + (s * w) / 6, y, at, 0.05, h, bar, 0.06));
}

export function createLofts(block, rng) {
  const { x0, x1, z0, z1 } = block.bounds;
  const base = LOT_Y;
  const solid = [];
  const glow = [];
  const bz0 = z0 + EDGE;
  const bz1 = z1 - EDGE - rng.range(2.4, 3.2);
  const full = x1 - x0 - 2 * EDGE;
  const pair = rng.chance(0.6);
  const cut = pair ? x0 + EDGE + full * rng.range(0.42, 0.6) : x1 - EDGE;
  const walls = [...LOFT_WALLS].sort(() => rng.next() - 0.5);
  const tallFirst = rng.chance(0.7);
  const lots = pair
    ? [{ a: x0 + EDGE, b: cut - 0.03, floors: tallFirst ? 4 : 3, z1: bz1 - rng.range(0, 0.8) }, { a: cut + 0.03, b: x1 - EDGE, floors: tallFirst ? 3 : 4, z1: bz1 }]
    : [{ a: x0 + EDGE, b: x1 - EDGE, floors: rng.int(3, 4), z1: bz1 }];
  solid.push(span(x0 + EDGE, x1 - EDGE, LOT_Y - 0.04, LOT_Y, bz1 - 1, z1 - EDGE, c('lotConcrete')));

  lots.forEach((lotAt, i) => {
    const { a, b } = lotAt;
    const fz = lotAt.z1;
    const h = lotAt.floors * LOFT_FLOOR + 0.6;
    const wall = tint(walls[i], rng, 0.03);
    const frame = c(walls[i] === 'concrete' ? 'concreteDark' : 'concrete');
    const mid = (a + b) / 2;
    solid.push(span(a, b, base, base + h, bz0, fz, wall),
      span(a - 0.08, b + 0.08, base + h - 0.25, base + h + 0.3, bz0 - 0.08, bz0 + 0.2, frame), span(a - 0.08, b + 0.08, base + h - 0.25, base + h + 0.3, fz - 0.2, fz + 0.08, frame),
      span(a - 0.08, a + 0.2, base + h - 0.25, base + h + 0.3, bz0 + 0.2, fz - 0.2, frame), span(b - 0.2, b + 0.08, base + h - 0.25, base + h + 0.3, bz0 + 0.2, fz - 0.2, frame),
      span(a + 0.2, b - 0.2, base + h, base + h + 0.05, bz0 + 0.2, fz - 0.2, c('roofGravel')));

    // The front: a frame of piers and floor bands with a sash in every bay above the shop.
    const nz = Math.max(2, Math.round((b - a) / 2.0));
    const pz = (b - a) / nz;
    for (let k = 0; k <= nz; k++) solid.push(span(Math.max(a, a + k * pz - 0.16), Math.min(b, a + k * pz + 0.16), base, base + h - 0.25, fz, fz + 0.07, frame));
    for (let f = 1; f <= lotAt.floors; f++) solid.push(span(a, b, base + f * LOFT_FLOOR - 0.12, base + f * LOFT_FLOOR + 0.1, fz, fz + 0.06, frame));
    for (let f = 1; f < lotAt.floors; f++) {
      for (let k = 0; k < nz; k++) sash(solid, glow, rng, '+z', a + (k + 0.5) * pz, base + f * LOFT_FLOOR + 0.3, fz, pz - 0.5, 1.1, 0.42);
    }
    // The shop under it: lit glass between the piers, a door, and a striped awning.
    for (let k = 0; k < nz; k++) {
      const u = a + (k + 0.5) * pz;
      if (k === Math.floor(nz / 2)) solid.push(pane('+z', u, base, fz, 0.9, 1.45, c('adInk')));
      else glow.push(pane('+z', u, base + 0.35, fz, pz - 0.5, 1.0, c('lit'), 0.04));
    }
    const aw = rng.pick(['awningRed', 'awningGreen', 'adMustard', 'adBlue']);
    const stripes = Math.round((b - a - 0.4) / 0.55);
    const sw = (b - a - 0.4) / stripes;
    for (let k = 0; k < stripes; k++) {
      const u = a + 0.2 + (k + 0.5) * sw;
      solid.push(beam([u, base + LOFT_FLOOR - 0.14, fz + 0.07], [u, base + LOFT_FLOOR - 0.5, fz + 1.05], sw, 0.05, c(k % 2 ? 'awningStripe' : aw)));
    }

    // The +X side. Only the last lot's is seen whole; a taller neighbour shows its top floor.
    const seenFrom = i === lots.length - 1 ? 0 : lots[i + 1].floors;
    if (seenFrom < lotAt.floors) {
      const nx = Math.max(2, Math.round((fz - bz0) / 2.1));
      const px = (fz - bz0) / nx;
      const ad = i === lots.length - 1 && rng.chance(0.8);
      for (let k = 0; k <= nx; k++) solid.push(span(b, b + 0.07, base + seenFrom * LOFT_FLOOR, base + h - 0.25, bz0 + k * px - 0.16, bz0 + k * px + 0.16, frame));
      for (let f = Math.max(1, seenFrom); f <= lotAt.floors; f++) solid.push(span(b, b + 0.06, base + f * LOFT_FLOOR - 0.12, base + f * LOFT_FLOOR + 0.1, bz0, fz, frame));
      for (let f = seenFrom; f < lotAt.floors; f++) {
        for (let k = 0; k < nx; k++) {
          // The painted ad takes the two back bays of the upper floors.
          if (ad && f >= 1 && k < 2) continue;
          if (f === 0) solid.push(pane('+x', bz0 + (k + 0.5) * px, base + 0.6, b, px - 0.9, 0.8, c('glass')));
          else sash(solid, glow, rng, '+x', bz0 + (k + 0.5) * px, base + f * LOFT_FLOOR + 0.3, b, px - 0.5, 1.1, 0.42);
        }
      }
      if (ad) {
        const [bg, ink] = rng.pick(AD_PAINTS);
        const words = rng.pick(LOFT_ADS);
        const ay0 = base + LOFT_FLOOR + 0.15;
        const ay1 = base + h - 0.4;
        const az0 = bz0 + 0.1;
        const az1 = bz0 + 2 * px - 0.1;
        const azm = (az0 + az1) / 2;
        solid.push(span(b + 0.07, b + 0.09, ay0, ay1, az0, az1, c(bg)));
        const pixel = Math.min((az1 - az0 - 0.5) / Math.max(...words.map(wordCols)), (ay1 - ay0 - 0.9) / 11);
        solid.push(...wallWord(words[0], '+x', b + 0.09, (ay0 + ay1) / 2 + pixel * 3.4, azm, pixel, c(ink), 0.02),
          ...wallWord(words[1], '+x', b + 0.09, (ay0 + ay1) / 2 - pixel * 3.4, azm, pixel, c(ink), 0.02),
          span(b + 0.09, b + 0.11, (ay0 + ay1) / 2 - pixel * 0.25, (ay0 + ay1) / 2 + pixel * 0.25, az0 + 0.3, az1 - 0.3, c(ink)));
      }
    }

    // On the roof: a water tank on the taller lot, a lit sign on a frame along one parapet.
    const ry = base + h + 0.05;
    if (i === (tallFirst ? 0 : lots.length - 1)) {
      const tx = a + 1.7;
      const tz = bz0 + 1.8;
      for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) solid.push(box(0.12, 0.9, 0.12, tx + sx * 0.55, ry, tz + sz * 0.55, c('steelDark')));
      solid.push(cyl(0.9, 0.9, 1.3, tx, ry + 0.9, tz, c('woodDark'), 10), cyl(1.0, 0.05, 0.55, tx, ry + 2.2, tz, c('roofRust'), 10));
      const word = rng.pick(LOFT_SIGNS);
      const pixel = Math.min(0.3, (b - a - 1.0) / wordCols(word));
      const sy = ry + 0.9;
      const sz = fz - 0.5;
      const half = (wordCols(word) * pixel) / 2 + 0.2;
      for (const s of [-1, 0, 1]) {
        solid.push(box(0.1, 0.9 + pixel * 5, 0.1, mid + s * half, ry, sz - 0.12, c('steelDark')),
          beam([mid + s * half, ry, sz - 1.2], [mid + s * half, ry + 0.9 + pixel * 3, sz - 0.12], 0.08, 0.08, c('steelDark')));
      }
      for (const dy of [0, pixel * 5 + 0.1]) solid.push(span(mid - half, mid + half, sy - 0.08 + dy, sy + dy, sz - 0.14, sz - 0.06, c('steelDark')));
      glow.push(...wallWord(word, '+z', mid, sy + pixel * 2.5 + 0.05, sz - 0.06, pixel, c(rng.pick(['neonRed', 'neonCream', 'litWarm'])), 0.08));
    } else {
      solid.push(box(1.6, 0.8, 1.2, mid, ry, bz0 + 1.6, c('steelLight')), box(0.9, 1.5, 0.9, b - 1.2, ry, bz0 + 3, c('concreteDark')));
    }
  });

  // The pavement terrace in front: cafe umbrellas and a couple of bollards.
  const umbrellas = rng.int(2, 4);
  for (let k = 0; k < umbrellas; k++) {
    const ux = x0 + EDGE + 1.4 + (k * (full - 2.8)) / Math.max(1, umbrellas - 1);
    const uz = z1 - EDGE - 0.9;
    solid.push(box(0.06, 1.7, 0.06, ux, base, uz, c('steelDark')), cyl(0.85, 0.05, 0.4, ux, base + 1.6, uz, c(rng.pick(['awningRed', 'awningGreen', 'awningStripe', 'adMustard'])), 8),
      cyl(0.4, 0.4, 0.05, ux, base + 0.7, uz, c('wood'), 8));
  }
  return finish(block, 'industrial-lofts', { solid, glow });
}
