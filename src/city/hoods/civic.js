import { KERB_H } from '../ground.js';
import { COLORS } from './civic.colors.js';
import { tbox, cyl, ball, flat, quadX, quadY, quadZ, pyramid, text, windows, assemble, addMover, pivotMesh, glowOf } from './campus-kit.js';

// The metro's **civic buildings**: a police station, a fire station and a hospital, one block each,
// placed by city/layout.js beside the venues (`CIVIC_HOODS`). Tyler, 2026-12-27: "we're probably long
// overdue for adding like a proper police station where cop cars come from ... a police building
// with like a helipad on top or something, and then an underground garage", "a hospital and a fire
// station, since we have a fire truck".
//
// Each puts its tall part at −X −Z and its doors, signs and forecourt at +X +Z: the camera looks down
// the −x−z diagonal, so those are the two faces and the corner it sees.
//
// The kit contract is the hoods' (README.md): `create(block, rng)` answers `{ group, update, ... }`
// off `assemble`. `anchors.garage` on the police station is the mouth of its garage ramp, for the
// day the cruisers drive out of it; `anchors.bay` on the hospital is where its ambulance stands.

const c = (name) => {
  if (!COLORS[name]) throw new Error(`civic colour: ${name}`);
  return COLORS[name];
};
// The lot's floor, over the block's own pavement (KERB_H + 0.01); paint lies a step over that.
const FLOOR = KERB_H + 0.03;
const PAINT = FLOOR + 0.012;
const INSET = 0.04;

const slab = (b, col) => tbox(b.x1 - b.x0 - 2 * INSET, FLOOR, b.z1 - b.z0 - 2 * INSET, b.cx, 0, b.cz, 0, col);
const box = (x0, x1, y0, y1, z0, z1, col) => tbox(x1 - x0, y1 - y0, z1 - z0, (x0 + x1) / 2, y0, (z0 + z1) / 2, 0, col);
const panes = (parts, glow, rng, face, at, u0, u1, y0, y1, o) => windows(parts, glow, rng, face, at, u0, u1, y0, y1,
  { glass: c('glass'), litCol: c('lit'), lit: 0.3, ...o });

/** A landing pad on a roof: a deck, a ring and an H, each a step above the last. */
function helipad(parts, x, y, z, r, mark = 'paintWhite') {
  parts.push(flat(r, r, x, y + 0.02, z, c('padDeck'), 20));
  parts.push(flat(r * 0.86, r * 0.86, x, y + 0.035, z, c('padRing'), 20, 0.88));
  const w = r * 0.13; const h = r * 0.42;
  parts.push(quadY(x - h * 0.7 - w, x - h * 0.7 + w, z - h, z + h, y + 0.05, c(mark)));
  parts.push(quadY(x + h * 0.7 - w, x + h * 0.7 + w, z - h, z + h, y + 0.05, c(mark)));
  parts.push(quadY(x - h * 0.7 + w, x + h * 0.7 - w, z - w, z + w, y + 0.05, c(mark)));
}

// --- The police station -------------------------------------------------------------------------
function createPolice(block, rng) {
  const b = block.bounds;
  const { x0, x1, z0, z1 } = b;
  const parts = [slab(b, c('plaza'))];
  const glow = [];
  // The house: a stone ground floor under two floors of blue, set back from the two near sides.
  const hx0 = x0 + 0.7; const hx1 = x1 - 3.4; const hz0 = z0 + 0.7; const hz1 = z1 - 3.0;
  const g1 = FLOOR + 2.3; const top = FLOOR + 6.0;
  parts.push(box(hx0, hx1, FLOOR, g1, hz0, hz1, c('policeStone')));
  parts.push(box(hx0 + 0.12, hx1 - 0.12, g1, top, hz0 + 0.12, hz1 - 0.12, c('policeBlue')));
  parts.push(box(hx0 - 0.1, hx1 + 0.1, g1 - 0.14, g1 + 0.1, hz0 - 0.1, hz1 + 0.1, c('policeTrim')));
  parts.push(box(hx0, hx1, top, top + 0.3, hz0, hz1, c('policeTrim')));
  parts.push(box(hx0 + 0.3, hx1 - 0.3, top + 0.3, top + 0.34, hz0 + 0.3, hz1 - 0.3, c('roof')));
  // One row of windows under the eaves on the front, so the name has the wall under them to itself.
  panes(parts, glow, rng, 'z', hz1 - 0.12, hx0 + 0.5, hx1 - 0.5, g1 + 1.9, top - 0.3, { cols: 6, rows: 1 });
  panes(parts, glow, rng, 'x', hx1 - 0.12, hz0 + 0.5, hz1 - 0.5, g1 + 0.5, top - 0.3, { cols: 6, rows: 2 });
  panes(parts, glow, rng, 'z', hz1, hx0 + 0.5, hx0 + 2.6, FLOOR + 0.8, g1 - 0.4, { cols: 2, rows: 1 });
  // The front door on +Z: steps, a dark doorway, a blue lamp each side and the name over it.
  const dx = (hx0 + hx1) / 2 + 0.6;
  parts.push(box(dx - 1.5, dx + 1.5, FLOOR, FLOOR + 0.16, hz1, hz1 + 1.0, c('policeStone')));
  parts.push(box(dx - 1.2, dx + 1.2, FLOOR + 0.16, FLOOR + 0.32, hz1, hz1 + 0.6, c('policeStone')));
  parts.push(quadZ(dx - 0.7, dx + 0.7, FLOOR + 0.32, FLOOR + 1.9, hz1 + 0.02, c('dark')));
  for (const s of [-1, 1]) {
    parts.push(cyl(0.05, 0.05, 1.5, dx + s * 1.25, FLOOR + 0.16, hz1 + 0.5, c('policeTrim'), 6));
    glow.push(ball(0.19, dx + s * 1.25, FLOOR + 1.78, hz1 + 0.5, c('policeLamp'), 8));
  }
  glow.push(...text('POLICE', 0.26, c('policeSign'), { x: (hx0 + hx1) / 2, y: g1 + 1.0, z: hz1 - 0.1, face: 'z' }));
  // The garage on +X: a ramp cut into a kerbed pit, going down under the house through a portal.
  const gz = (hz0 + hz1) / 2 - 0.4; const gw = 1.7;
  parts.push(quadX(gz - gw, gz + gw, FLOOR, FLOOR + 1.55, hx1 + 0.02, c('dark')));
  parts.push(box(hx1, hx1 + 0.16, FLOOR + 1.55, FLOOR + 1.72, gz - gw - 0.2, gz + gw + 0.2, c('paint')));
  for (const s of [-1, 1]) {
    parts.push(box(hx1, hx1 + 0.16, FLOOR, FLOOR + 1.55, gz + s * (gw + 0.1) - 0.1, gz + s * (gw + 0.1) + 0.1, c('paint')));
    parts.push(box(hx1 + 0.16, x1 - 0.5, FLOOR, FLOOR + 0.28, gz + s * (gw + 0.25) - 0.1, gz + s * (gw + 0.25) + 0.1, c('policeStone')));
  }
  parts.push(quadY(hx1 + 0.02, x1 - INSET - 0.02, gz - gw, gz + gw, PAINT, c('apron')));
  for (let k = 0; k < 4; k++) {
    parts.push(quadY(hx1 + 0.5 + k * 0.62, hx1 + 0.74 + k * 0.62, gz - gw + 0.2, gz + gw - 0.2, PAINT + 0.012, c('paint')));
  }
  glow.push(...text('GARAGE', 0.085, c('policeSign'), { x: hx1 + 0.02, y: FLOOR + 1.99, z: gz, face: 'x' }));
  // The roof: the pad, a plant room and the radio mast.
  const px = (hx0 + hx1) / 2 + 0.9; const pz = (hz0 + hz1) / 2 + 0.6;
  helipad(parts, px, top + 0.34, pz, 2.5);
  parts.push(box(hx0 + 0.5, hx0 + 2.2, top + 0.34, top + 1.3, hz0 + 0.5, hz0 + 2.6, c('roofDark')));
  const mx = hx0 + 1.3; const mz = hz0 + 1.5; const mTop = top + 1.3 + 3.4;
  parts.push(cyl(0.05, 0.09, 3.4, mx, top + 1.3, mz, c('mast'), 6));
  for (const y of [1.1, 2.1, 2.9]) parts.push(box(mx - 0.5, mx + 0.5, top + 1.3 + y, top + 1.36 + y, mz - 0.03, mz + 0.03, c('steel')));
  // Two patrol-car bays along the kerb on the forecourt, either side of the steps' line. The cars
  // themselves are main.js's (`anchors.parking`): the cruiser's mesh lives with the traffic model.
  const bays = [x0 + 2.9, x0 + 7.3];
  for (const u of [x0 + 0.8, x0 + 5.1, x0 + 9.5]) parts.push(quadY(u - 0.05, u + 0.05, z1 - 2.0, z1 - 0.3, PAINT, c('paintWhite')));

  const built = assemble('civic-police', block, parts, glow);
  const lamp = pivotMesh([ball(0.13, mx, mTop + 0.1, mz, c('mastLamp'), 6)], { x: mx, y: mTop + 0.1, z: mz }, { lit: true, name: 'civic-police-lamp' });
  let t = rng.range(0, 3);
  addMover(built, lamp, (dt) => { t += dt; lamp.scale.setScalar(t % 1.6 < 0.8 ? 1 : 0.35); }, { lit: true });
  built.anchors = {
    doors: [{ x: dx, z: hz1 + 1.4 }], garage: { x: x1 - 0.5, z: gz, yaw: 0 },
    parking: bays.map((x, k) => ({ x, y: FLOOR, z: z1 - 1.15, yaw: k ? Math.PI : 0 })),
  };
  return built;
}

// --- The fire station ---------------------------------------------------------------------------
function createFire(block, rng) {
  const b = block.bounds;
  const { x0, x1, z0, z1 } = b;
  const parts = [slab(b, c('apron'))];
  const glow = [];
  // The engine house: brick, two bays on +Z, a flat roof with a parapet.
  const hx0 = x0 + 2.6; const hx1 = x1 - 0.9; const hz0 = z0 + 0.7; const hz1 = z1 - 3.6;
  const top = FLOOR + 4.3;
  parts.push(box(hx0, hx1, FLOOR, top, hz0, hz1, c('brick')));
  parts.push(box(hx0 - 0.08, hx1 + 0.08, top, top + 0.28, hz0 - 0.08, hz1 + 0.08, c('brickDark')));
  parts.push(box(hx0 + 0.3, hx1 - 0.3, top + 0.28, top + 0.32, hz0 + 0.3, hz1 - 0.3, c('roof')));
  const bayW = (hx1 - hx0 - 1.2) / 2;
  for (let k = 0; k < 2; k++) {
    const a = hx0 + 0.4 + k * (bayW + 0.4); const e = a + bayW;
    parts.push(quadZ(a - 0.12, e + 0.12, FLOOR, FLOOR + 3.05, hz1 + 0.015, c('fireDoorTrim')));
    parts.push(quadZ(a, e, FLOOR, FLOOR + 2.93, hz1 + 0.03, c('fireDoor')));
    for (let p = 0; p < 4; p++) {
      const u0 = a + 0.2 + p * ((bayW - 0.4) / 4); const u1 = u0 + (bayW - 0.4) / 4 - 0.14;
      if (rng.chance(0.4)) glow.push(quadZ(u0, u1, FLOOR + 1.7, FLOOR + 2.4, hz1 + 0.045, c('lit')));
      else parts.push(quadZ(u0, u1, FLOOR + 1.7, FLOOR + 2.4, hz1 + 0.045, c('glass')));
    }
  }
  glow.push(...text('FIRE DEPT', 0.2, c('fireSign'), { x: (hx0 + hx1) / 2, y: FLOOR + 3.62, z: hz1 + 0.03, face: 'z' }));
  panes(parts, glow, rng, 'x', hx1, hz0 + 0.6, hz1 - 0.6, FLOOR + 2.3, top - 0.5, { cols: 4, rows: 1 });
  parts.push(quadX(hz1 - 2.2, hz1 - 1.2, FLOOR, FLOOR + 1.8, hx1 + 0.02, c('dark')));
  // The hose tower at −X −Z: taller than everything on the lot, louvred at the top, a pyramid cap.
  const tx0 = x0 + 0.6; const tx1 = x0 + 3.0; const tz0 = z0 + 0.6; const tz1 = z0 + 3.0; const tTop = FLOOR + 9.2;
  parts.push(box(tx0, tx1, FLOOR, tTop, tz0, tz1, c('brick')));
  parts.push(box(tx0 - 0.1, tx1 + 0.1, tTop - 1.9, tTop - 1.75, tz0 - 0.1, tz1 + 0.1, c('brickDark')));
  for (let k = 0; k < 4; k++) {
    parts.push(quadZ(tx0 + 0.5, tx1 - 0.5, tTop - 1.55 + k * 0.34, tTop - 1.35 + k * 0.34, tz1 + 0.02, c('dark')));
    parts.push(quadX(tz0 + 0.5, tz1 - 0.5, tTop - 1.55 + k * 0.34, tTop - 1.35 + k * 0.34, tx1 + 0.02, c('dark')));
  }
  parts.push(pyramid(tx0 - 0.2, tx1 + 0.2, tz0 - 0.2, tz1 + 0.2, tTop, 1.5, c('towerCap')));
  parts.push(ball(0.16, (tx0 + tx1) / 2, tTop + 1.5, (tz0 + tz1) / 2, c('brass'), 6));
  // The bell on the front, the hose rack by the side door, a flagpole on the roof.
  parts.push(ball(0.26, hx0 + 0.2, FLOOR + 3.5, hz1 + 0.3, c('brass'), 8));
  parts.push(box(hx0 + 0.14, hx0 + 0.26, FLOOR + 3.5, FLOOR + 3.95, hz1, hz1 + 0.34, c('brickDark')));
  for (let k = 0; k < 3; k++) parts.push(cyl(0.3, 0.3, 0.14, hx1 + 0.12 + k * 0.01, FLOOR + 0.5 + k * 0.5, hz0 + 1.6, c('hose'), 10));
  parts.push(cyl(0.04, 0.05, 2.6, hx1 - 0.6, top + 0.32, hz1 - 0.6, c('steel'), 6));
  parts.push(box(hx1 - 0.6, hx1 + 0.5, top + 2.3, top + 2.85, hz1 - 0.62, hz1 - 0.58, c('fireDoor')));
  // The apron: hatching in front of each bay and a keep-clear box at the kerb.
  for (let k = 0; k < 2; k++) {
    const a = hx0 + 0.4 + k * (bayW + 0.4);
    for (let s = 0; s < 5; s++) {
      parts.push(quadY(a + 0.2 + s * (bayW - 0.5) / 5, a + 0.42 + s * (bayW - 0.5) / 5, hz1 + 0.4, z1 - 0.5, PAINT, c('paint')));
    }
  }
  const built = assemble('civic-fire', block, parts, glow);
  built.anchors = { doors: [{ x: hx1 + 0.8, z: hz1 - 1.7 }], bays: [0, 1].map((k) => ({ x: hx0 + 0.4 + k * (bayW + 0.4) + bayW / 2, z: hz1 + 1.6 })) };
  return built;
}

// --- The hospital -------------------------------------------------------------------------------
/** A parked ambulance, nose toward +X, standing on `y`. Built from boxes: nothing drives it yet. */
function ambulance(parts, glow, x, y, z) {
  const tyre = (dx, dz) => {
    const g = cyl(0.27, 0.27, 0.2, 0, 0, 0, c('tyre'), 10);
    g.rotateX(Math.PI / 2);
    g.translate(x + dx, y + 0.27, z + dz);
    parts.push(g);
  };
  for (const dx of [-1.05, 1.05]) for (const dz of [-0.62, 0.62]) tyre(dx, dz);
  parts.push(box(x - 1.75, x + 0.55, y + 0.3, y + 1.75, z - 0.7, z + 0.7, c('ambulance')));
  parts.push(box(x + 0.55, x + 1.7, y + 0.3, y + 1.25, z - 0.68, z + 0.68, c('ambulance')));
  parts.push(quadX(z - 0.56, z + 0.56, y + 0.82, y + 1.2, x + 1.715, c('ambulanceGlass')));
  parts.push(quadZ(x + 0.7, x + 1.5, y + 0.82, y + 1.2, z + 0.695, c('ambulanceGlass')));
  parts.push(quadZ(x - 1.75, x + 1.7, y + 0.52, y + 0.7, z + 0.715, c('ambulanceStripe')));
  parts.push(quadX(z - 0.7, z + 0.7, y + 0.52, y + 0.7, x + 1.72, c('ambulanceStripe')));
  // The cross on the side of the box.
  parts.push(quadZ(x - 0.85, x - 0.35, y + 0.95, y + 1.15, z + 0.715, c('ambulanceStripe')));
  parts.push(quadZ(x - 0.7, x - 0.5, y + 0.8, y + 1.3, z + 0.725, c('ambulanceStripe')));
  glow.push(box(x + 0.1, x + 0.42, y + 1.75, y + 1.9, z - 0.55, z - 0.05, c('lightbar')));
  glow.push(box(x + 0.1, x + 0.42, y + 1.75, y + 1.9, z + 0.05, z + 0.55, c('lightbarBlue')));
}

function createHospital(block, rng) {
  const b = block.bounds;
  const { x0, x1, z0, z1 } = b;
  const parts = [slab(b, c('plaza'))];
  const glow = [];
  // The ward tower at the back (−Z), the low emergency wing in front of it.
  const wx0 = x0 + 0.7; const wx1 = x1 - 2.2; const wz0 = z0 + 0.7; const wz1 = z0 + 5.4;
  const wTop = FLOOR + 9.6;
  parts.push(box(wx0, wx1, FLOOR, FLOOR + 1.0, wz0, wz1, c('wardBase')));
  parts.push(box(wx0, wx1, FLOOR + 1.0, wTop, wz0, wz1, c('ward')));
  parts.push(box(wx0 - 0.08, wx1 + 0.08, wTop, wTop + 0.26, wz0 - 0.08, wz1 + 0.08, c('wardBand')));
  parts.push(box(wx0 + 0.3, wx1 - 0.3, wTop + 0.26, wTop + 0.3, wz0 + 0.3, wz1 - 0.3, c('roof')));
  const ex0 = x0 + 1.6; const ex1 = x1 - 3.4; const ez1 = z1 - 3.0; const eTop = FLOOR + 3.3;
  panes(parts, glow, rng, 'z', wz1, wx0 + 0.4, wx1 - 2.6, eTop + 0.6, wTop - 0.5, { cols: 5, rows: 5, lit: 0.45 });
  panes(parts, glow, rng, 'x', wx1, wz0 + 0.4, wz1 - 0.4, FLOOR + 1.3, wTop - 0.5, { cols: 3, rows: 7, lit: 0.45 });
  // The red cross high on the tower's two seen faces.
  const cy = wTop - 1.9;
  const crossZ = (u, at) => {
    glow.push(quadZ(u - 0.9, u + 0.9, cy - 0.3, cy + 0.3, at, c('cross')));
    glow.push(quadZ(u - 0.3, u + 0.3, cy - 0.9, cy + 0.9, at + 0.01, c('cross')));
  };
  crossZ(wx1 - 1.35, wz1 + 0.03);
  parts.push(box(ex0, ex1, FLOOR, eTop, wz1, ez1, c('ward')));
  parts.push(box(ex0 - 0.08, ex1 + 0.08, eTop, eTop + 0.22, wz1, ez1 + 0.08, c('wardBand')));
  parts.push(box(ex0 + 0.3, ex1 - 0.3, eTop + 0.22, eTop + 0.26, wz1 + 0.3, ez1 - 0.3, c('roof')));
  panes(parts, glow, rng, 'x', ex1, wz1 + 0.4, ez1 - 0.4, FLOOR + 1.2, eTop - 0.5, { cols: 3, rows: 1, lit: 0.6 });
  // The entrance on +Z: glass doors, a red canopy on posts, EMERGENCY over it.
  const dx = (ex0 + ex1) / 2;
  glow.push(quadZ(dx - 1.3, dx + 1.3, FLOOR, FLOOR + 1.9, ez1 + 0.02, c('lit')));
  parts.push(quadZ(dx - 0.05, dx + 0.05, FLOOR, FLOOR + 1.9, ez1 + 0.03, c('wardBase')));
  parts.push(box(dx - 2.1, dx + 2.1, FLOOR + 2.1, FLOOR + 2.32, ez1, ez1 + 1.9, c('canopy')));
  for (const s of [-1, 1]) parts.push(cyl(0.06, 0.06, 2.1, dx + s * 1.9, FLOOR, ez1 + 1.7, c('steel'), 6));
  glow.push(...text('EMERGENCY', 0.17, c('emergency'), { x: dx, y: FLOOR + 2.82, z: ez1 + 0.03, face: 'z' }));
  panes(parts, glow, rng, 'z', ez1, ex0 + 0.3, dx - 1.6, FLOOR + 0.9, FLOOR + 1.9, { cols: 2, rows: 1, lit: 0.6 });
  panes(parts, glow, rng, 'z', ez1, dx + 1.6, ex1 - 0.3, FLOOR + 0.9, FLOOR + 1.9, { cols: 2, rows: 1, lit: 0.6 });
  // The blue H on a post at the corner, the pad on the tower's roof.
  const sx = x1 - 0.7; const sz = z1 - 0.4;
  parts.push(cyl(0.06, 0.06, 2.6, sx, FLOOR, sz, c('steel'), 6));
  parts.push(box(sx - 0.5, sx + 0.5, FLOOR + 2.6, FLOOR + 3.6, sz - 0.06, sz + 0.06, c('policeBlue')));
  glow.push(...text('H', 0.2, c('hSign'), { x: sx, y: FLOOR + 3.1, z: sz + 0.08, face: 'z' }));
  helipad(parts, (wx0 + wx1) / 2, wTop + 0.3, (wz0 + wz1) / 2, 1.95, 'cross');
  // The ambulance stand in the forecourt, beside the canopy: hatched, with the ambulance on it,
  // nose toward +X and the street.
  const bx = x1 - 2.4; const bz = z1 - 1.5;
  parts.push(quadY(x1 - 4.4, x1 - 0.4, bz - 1.0, bz + 1.0, PAINT, c('apron')));
  for (let k = 0; k < 5; k++) parts.push(quadY(x1 - 4.3 + k * 0.9, x1 - 4.18 + k * 0.9, bz - 0.95, bz + 0.95, PAINT + 0.012, c('paint')));
  ambulance(parts, glow, bx, PAINT + 0.024, bz);

  const built = assemble('civic-hospital', block, parts, glow);
  built.anchors = { doors: [{ x: dx, z: ez1 + 2.4 }], bay: { x: bx, z: bz } };
  return built;
}

export const CIVIC = [
  { id: 'civic-police', label: 'Civic: police station', create: createPolice, glow: glowOf },
  { id: 'civic-fire', label: 'Civic: fire station', create: createFire, glow: glowOf },
  { id: 'civic-hospital', label: 'Civic: hospital', create: createHospital, glow: glowOf },
];
export const LANDMARKS = CIVIC;
