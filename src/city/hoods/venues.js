import * as THREE from 'three';
import { KERB_H } from '../ground.js';
import { COLORS } from './venues.colors.js';
import { tbox, cyl, ball, strut, flat, quadY, vault, text, round, assemble, addMover, pivotMesh, glowOf } from './campus-kit.js';

// The metro's **venues**: set pieces two blocks long, with the street between the pair closed and
// built over (city/layout.js `planVenues`). They are the park district's trick used for a building:
// a 34.5 by 12 lot the grid does not explain, so a street stops at something instead of running on
// to the next junction. Tyler, 2026-12-27: "it just still looks like a giant grid ... we need to
// continue to play with sort of like 2-block stuff, like our skate parks", and the two he named:
// "a concert stadium, which is helpful for like picking up big groups", "an airport".
//
// Both lie along x (a pair is two blocks in one row), and both put their tall end at −X: the camera
// looks down the −x−z diagonal, so what stands at −X is behind everything else on the lot.
//
// The kit contract is the hoods' (README.md): `create(block, rng)` answers `{ group, update, ... }`
// off `assemble`. `block.bounds` is the pair's whole lot.

const c = (name) => {
  if (!COLORS[name]) throw new Error(`venue colour: ${name}`);
  return COLORS[name];
};
// The lot's own floor: over the two blocks' pavement (KERB_H + 0.01) and over the closed street.
const FLOOR = KERB_H + 0.03;
const INSET = 0.04;

const slab = (b, col) => tbox(b.x1 - b.x0 - 2 * INSET, FLOOR, b.z1 - b.z0 - 2 * INSET, b.cx, 0, b.cz, 0, col);
const box = (x0, x1, y0, y1, z0, z1, col) => tbox(x1 - x0, y1 - y0, z1 - z0, (x0 + x1) / 2, y0, (z0 + z1) / 2, 0, col);

/** A sphere quarter seen from inside: `dome`'s surface, wound to face its own centre. */
function shell(r, x, y, z, col, { squash = 1, inside = false } = {}) {
  // Azimuths with x < 0 only: the closed back of a band shell, open toward +X.
  const geo = new THREE.SphereGeometry(r, 14, 7, -Math.PI / 2, Math.PI, 0, Math.PI / 2);
  if (inside) {
    const idx = geo.index.array;
    for (let i = 0; i < idx.length; i += 3) { const t = idx[i]; idx[i] = idx[i + 1]; idx[i + 1] = t; }
    const n = geo.attributes.normal.array;
    for (let i = 0; i < n.length; i++) n[i] = -n[i];
  }
  geo.scale(1, squash, 1);
  if (!inside) geo.computeVertexNormals();
  geo.translate(x, y, z);
  return round(geo, col);
}

// --- The Bowl -----------------------------------------------------------------------------------
function createBowl(block, rng) {
  const b = block.bounds;
  const { x0, x1, z0, z1, cz } = b;
  const parts = [slab(b, c('plaza'))];
  const glow = [];

  // The stage and its shell, at the −X end.
  const sx0 = x0 + 1.2; const sx1 = x0 + 7.4; const stageY = FLOOR + 0.9;
  parts.push(box(sx0, sx1, FLOOR, stageY, z0 + 1.4, z1 - 1.4, c('stage')));
  parts.push(box(sx1, sx1 + 0.12, FLOOR, stageY + 0.02, z0 + 1.4, z1 - 1.4, c('stageEdge')));
  const R = 4.7;
  parts.push(shell(R, sx0 + 4.4, stageY, cz, c('shellOut'), { squash: 1.05 }));
  parts.push(shell(R - 0.12, sx0 + 4.4, stageY, cz, c('shellIn'), { squash: 1.05, inside: true }));
  // Speaker stacks either side, a drum riser, three mic stands.
  for (const s of [-1, 1]) {
    parts.push(box(sx1 - 1.3, sx1 - 0.4, stageY, stageY + 1.9, cz + s * 3.7 - 0.45, cz + s * 3.7 + 0.45, c('speaker')));
    parts.push(box(sx1 - 1.25, sx1 - 0.38, stageY + 1.9, stageY + 2.6, cz + s * 3.7 - 0.35, cz + s * 3.7 + 0.35, c('truss')));
  }
  parts.push(box(sx0 + 1.6, sx0 + 3.2, stageY, stageY + 0.35, cz - 0.9, cz + 0.9, c('stageEdge')));
  parts.push(cyl(0.42, 0.42, 0.4, sx0 + 2.4, stageY + 0.35, cz, c('seatRed'), 10));
  for (const dz of [-1.6, 0, 1.6]) parts.push(strut([sx1 - 1.9, stageY, cz + dz], [sx1 - 1.9, stageY + 1.2, cz + dz], 0.03, c('truss')));
  // A lighting truss across the mouth, with three coloured cans (lit).
  const ty = stageY + 4.3; const tx = sx1 - 0.2;
  for (const s of [-1, 1]) parts.push(strut([tx, FLOOR, cz + s * 4.6], [tx, ty, cz + s * 4.6], 0.09, c('truss')));
  parts.push(box(tx - 0.12, tx + 0.12, ty - 0.12, ty + 0.12, cz - 4.7, cz + 4.7, c('truss')));
  ['spotPink', 'spotGold', 'spotCyan', 'spotGold', 'spotPink'].forEach((name, k) => {
    const z = cz - 3.2 + k * 1.6;
    parts.push(cyl(0.16, 0.2, 0.3, tx, ty - 0.45, z, c('truss'), 8));
    glow.push(flat(0.17, 0.17, tx, ty - 0.46, z, c(name), 10).rotateX(Math.PI).translate(0, 2 * (ty - 0.46), 0));
    glow.push(ball(0.13, tx + 0.02, ty - 0.42, z, c(name), 6));
  });

  // The floor crowd, between the stage and the stands.
  const crowd = ['crowdA', 'crowdB', 'crowdC', 'crowdD', 'crowdE', 'crowdF'];
  const fx0 = sx1 + 1.0; const fx1 = x0 + 19.5;
  for (let n = 0; n < 150; n++) {
    const x = rng.range(fx0, fx1); const z = rng.range(z0 + 1.6, z1 - 1.6);
    // Thicker toward the stage.
    if (rng.chance(((x - fx0) / (fx1 - fx0)) * 0.75)) continue;
    const h = rng.range(0.5, 0.62);
    parts.push(box(x - 0.14, x + 0.14, FLOOR, FLOOR + h, z - 0.11, z + 0.11, c(rng.pick(crowd))));
    parts.push(box(x - 0.1, x + 0.1, FLOOR + h, FLOOR + h + 0.2, z - 0.1, z + 0.1, c(rng.chance(0.35) ? 'skinDark' : 'skin')));
  }

  // The stands: steps rising toward +X, seats in two colours, and the brick back the street sees.
  const gx0 = x0 + 21; const gx1 = x1 - 1.0; const rows = 6;
  const tread = (gx1 - 0.5 - gx0) / rows; const rise = 0.5;
  for (let k = 0; k < rows; k++) {
    const a = gx0 + k * tread;
    parts.push(box(a, gx1 - 0.5, FLOOR + k * rise, FLOOR + (k + 1) * rise, z0 + 1.0, z1 - 1.0, c('seatConcrete')));
    const seat = k % 2 ? 'seatRed' : 'seatBlue';
    for (let z = z0 + 1.5; z < z1 - 1.6; z += 0.62) {
      if (Math.abs(z - cz) < 0.55) continue;                         // the aisle
      parts.push(box(a + 0.5, a + 0.95, FLOOR + (k + 1) * rise, FLOOR + (k + 1) * rise + 0.3, z, z + 0.46, c(seat)));
      if (rng.chance(0.55)) {
        parts.push(box(a + 0.56, a + 0.9, FLOOR + (k + 1) * rise + 0.3, FLOOR + (k + 1) * rise + 0.72, z + 0.08, z + 0.38, c(rng.pick(crowd))));
        parts.push(box(a + 0.62, a + 0.84, FLOOR + (k + 1) * rise + 0.72, FLOOR + (k + 1) * rise + 0.92, z + 0.12, z + 0.34, c('skin')));
      }
    }
  }
  const top = FLOOR + rows * rise;
  parts.push(box(gx1 - 0.5, gx1, FLOOR, top + 1.1, z0 + 1.0, z1 - 1.0, c('wallBack')));
  parts.push(box(gx1 - 0.6, gx1 + 0.08, top + 1.1, top + 1.28, z0 + 0.9, z1 - 0.9, c('seatConcrete')));
  // THE BOWL, on the back wall, facing the street at +X.
  glow.push(...text('THE BOWL', 0.26, c('sign'), { x: gx1 + 0.02, y: top - 0.1, z: cz, face: 'x' }));
  // Two entrances through the back wall.
  for (const dz of [-3.2, 3.2]) parts.push(box(gx1 - 0.02, gx1 + 0.03, FLOOR, FLOOR + 1.5, cz + dz - 0.6, cz + dz + 0.6, c('stageEdge')));

  // Light masts at the two +Z corners of the floor.
  for (const x of [fx0 + 1, fx1 - 0.5]) {
    parts.push(strut([x, FLOOR, z1 - 0.9], [x, FLOOR + 5.2, z1 - 0.9], 0.08, c('truss')));
    parts.push(box(x - 0.5, x + 0.5, FLOOR + 5.2, FLOOR + 5.7, z1 - 1.0, z1 - 0.8, c('truss')));
    for (const dx of [-0.3, 0, 0.3]) glow.push(ball(0.11, x + dx, FLOOR + 5.45, z1 - 1.06, c('sign'), 6));
  }

  const built = assemble('venue-bowl', block, parts, glow);
  // Where a rider (or a group) would wait: the two doors in the back wall.
  built.anchors = { doors: [-3.2, 3.2].map((dz) => ({ x: gx1 + 0.6, z: cz + dz })) };
  return built;
}

// --- The airport --------------------------------------------------------------------------------
function createAirport(block, rng) {
  const b = block.bounds;
  const { x0, x1, z0, z1, cz } = b;
  const parts = [slab(b, c('tarmac'))];
  const glow = [];
  const Y = FLOOR + 0.012;                       // paint on the tarmac

  // The terminal: a long hall down the −Z side with a vaulted roof and a glass front.
  const tx0 = x0 + 1.2; const tx1 = x0 + 19; const tz0 = z0 + 0.9; const tz1 = z0 + 4.6; const wallH = 2.4;
  parts.push(box(tx0, tx1, FLOOR, FLOOR + 0.5, tz0, tz1, c('terminalBase')));
  parts.push(box(tx0, tx1, FLOOR + 0.5, FLOOR + wallH, tz0, tz1, c('terminal')));
  parts.push(vault(tx0 - 0.3, tx1 + 0.3, (tz0 + tz1) / 2, (tz1 - tz0) / 2 + 0.3, FLOOR + wallH, 1.2, c('roof')));
  for (const x of [tx0 - 0.3, tx1 + 0.3]) {
    // The vault's two ends, closed.
    const g = new THREE.CircleGeometry(1, 10, 0, Math.PI);
    g.scale((tz1 - tz0) / 2 + 0.3, 1.2, 1);
    g.rotateY(x > tx0 ? Math.PI / 2 : -Math.PI / 2);
    g.translate(x, FLOOR + wallH, (tz0 + tz1) / 2);
    parts.push(round(g, c('roof')));
  }
  const bays = 11; const bay = (tx1 - tx0 - 0.6) / bays;
  for (let k = 0; k < bays; k++) {
    const a = tx0 + 0.3 + k * bay + 0.1;
    const lit = rng.chance(0.4);
    (lit ? glow : parts).push(box(a, a + bay - 0.2, FLOOR + 0.6, FLOOR + wallH - 0.25, tz1, tz1 + 0.03, c(lit ? 'lit' : 'glass')));
  }
  parts.push(box(tx1, tx1 + 0.03, FLOOR + 0.6, FLOOR + wallH - 0.25, tz0 + 0.4, tz1 - 0.4, c('glass')));
  glow.push(...text('AIRPORT', 0.3, c('lit'), { x: (tx0 + tx1) / 2, y: FLOOR + wallH + 1.75, z: (tz0 + tz1) / 2 + 0.02, face: 'z' }));
  parts.push(box((tx0 + tx1) / 2 - 3.6, (tx0 + tx1) / 2 + 3.6, FLOOR + wallH + 1.15, FLOOR + wallH + 2.35, (tz0 + tz1) / 2 - 0.1, (tz0 + tz1) / 2, c('cab')));

  // The control tower, behind the hall's −X end.
  const cx = x0 + 3.0; const ctz = z0 + 2.7; const shaft = 6.4;
  parts.push(cyl(0.7, 0.95, shaft, cx, FLOOR + wallH + 0.9, ctz, c('tower'), 10));
  parts.push(cyl(1.45, 1.1, 0.5, cx, FLOOR + wallH + 0.9 + shaft, ctz, c('tower'), 10));
  parts.push(cyl(1.5, 1.4, 0.9, cx, FLOOR + wallH + 1.4 + shaft, ctz, c('cab'), 10));
  parts.push(cyl(1.6, 1.6, 0.14, cx, FLOOR + wallH + 2.3 + shaft, ctz, c('tower'), 10));
  const topY = FLOOR + wallH + 2.44 + shaft;
  parts.push(strut([cx, topY, ctz], [cx, topY + 1.1, ctz], 0.04, c('truss')));

  // The airliner, nose to the hall, on the apron.
  const px = x0 + 23.5; const pz = cz + 1.2; const py = FLOOR + 1.25; const L = 9.4; const r = 0.72;
  const fus = new THREE.CylinderGeometry(r, r, L - 2.6, 12);
  fus.rotateZ(Math.PI / 2); fus.translate(px, py, pz);
  parts.push(round(fus, c('plane')));
  const nose = new THREE.SphereGeometry(r, 12, 8); nose.scale(1.9, 1, 1); nose.translate(px - (L - 2.6) / 2, py, pz);
  parts.push(round(nose, c('plane')));
  const tail = new THREE.ConeGeometry(r, 2.6, 12); tail.rotateZ(-Math.PI / 2); tail.translate(px + (L - 2.6) / 2 + 1.3, py + 0.12, pz);
  parts.push(round(tail, c('plane')));
  parts.push(box(px - (L - 2.6) / 2 - 0.2, px + (L - 2.6) / 2, py - 0.06, py + 0.08, pz - r - 0.012, pz + r + 0.012, c('planeStripe')));
  parts.push(box(px - (L - 2.6) / 2 - 1.0, px - (L - 2.6) / 2 - 0.45, py + 0.18, py + 0.42, pz - 0.5, pz + 0.5, c('planeGlass')));
  // Wings (swept, as two turned boxes), tailplane and fin.
  for (const s of [-1, 1]) {
    parts.push(tbox(1.5, 0.12, 4.2, px + 0.5, py - 0.3, pz + s * 2.5, s * 0.32, c('planeBelly')));
    parts.push(tbox(0.7, 0.1, 1.7, px + 4.3, py + 0.2, pz + s * 1.1, s * 0.3, c('planeBelly')));
    const eng = new THREE.CylinderGeometry(0.3, 0.26, 1.2, 10); eng.rotateZ(Math.PI / 2); eng.translate(px + 0.1, py - 0.62, pz + s * 2.0);
    parts.push(round(eng, c('engine')));
    parts.push(cyl(0.18, 0.18, 0.3, px + 0.8, FLOOR, pz + s * 0.9, c('tyre'), 8));
    parts.push(strut([px + 0.8, FLOOR + 0.3, pz + s * 0.9], [px + 0.8, py - 0.5, pz + s * 0.9], 0.05, c('engine')));
  }
  parts.push(cyl(0.16, 0.16, 0.28, px - 2.9, FLOOR, pz, c('tyre'), 8));
  parts.push(strut([px - 2.9, FLOOR + 0.28, pz], [px - 2.9, py - 0.5, pz], 0.05, c('engine')));
  parts.push(tbox(1.9, 1.9, 0.12, px + 4.2, py + 0.5, pz, 0, c('planeTail')));
  // The jet bridge from the hall to the plane's door.
  parts.push(box(px - 2.2, px - 1.4, py - 0.35, py + 0.5, tz1, pz - r, c('bridge')));
  parts.push(strut([px - 1.8, FLOOR, pz - r - 0.6], [px - 1.8, py - 0.35, pz - r - 0.6], 0.09, c('engine')));
  // A baggage tug and three carts, and cones round the wing tip.
  parts.push(box(px - 4.6, px - 3.9, FLOOR, FLOOR + 0.45, pz + 2.4, pz + 2.9, c('cart')));
  for (let k = 0; k < 3; k++) parts.push(box(px - 3.7 + k * 0.75, px - 3.1 + k * 0.75, FLOOR + 0.1, FLOOR + 0.4, pz + 2.42, pz + 2.88, c(k % 2 ? 'crowdB' : 'crowdA')));
  for (const [dx, dz] of [[2.2, 4.9], [-0.6, 4.9], [0.8, 5.3]]) parts.push(cyl(0.02, 0.12, 0.3, px + dx, FLOOR, pz + dz, c('cone'), 6));

  // Paint: the stand's lead-in line, a runway number at the +X end, and the piano keys.
  parts.push(quadY(tx1 + 0.6, x1 - 2.2, pz - 0.08, pz + 0.08, Y, c('tarmacLine')));
  parts.push(quadY(tx0, x1 - 0.6, z1 - 1.0, z1 - 0.88, Y, c('tarmacWhite')));
  for (let k = 0; k < 6; k++) parts.push(quadY(x1 - 1.9, x1 - 0.7, z0 + 1.4 + k * 0.62, z0 + 1.75 + k * 0.62, Y, c('tarmacWhite')));
  for (const g of text('27', 0.34, c('tarmacWhite'), { x: 0, y: 0, z: 0, face: 'z' })) {
    g.rotateX(-Math.PI / 2); g.rotateY(Math.PI / 2); g.translate(x1 - 3.2, Y, z0 + 3.2);
    parts.push(g);
  }
  // A windsock by the +Z kerb.
  const wx = x0 + 21; const wz = z1 - 1.3;
  parts.push(strut([wx, FLOOR, wz], [wx, FLOOR + 2.6, wz], 0.04, c('truss')));
  const sock = new THREE.ConeGeometry(0.22, 1.1, 8, 1, true); sock.rotateZ(Math.PI / 2); sock.translate(wx + 0.6, FLOOR + 2.5, wz);
  parts.push(round(sock, c('sock')));

  const built = assemble('venue-airport', block, parts, glow);
  // The radar on the tower turns; the beacon on its mast is lit.
  const radar = pivotMesh([
    box(cx - 0.75, cx + 0.75, topY + 0.25, topY + 0.7, ctz - 0.05, ctz + 0.05, c('engine')),
    box(cx - 0.05, cx + 0.05, topY, topY + 0.3, ctz - 0.05, ctz + 0.05, c('truss')),
  ], { x: cx, y: topY, z: ctz }, { name: 'venue-airport-radar' });
  let t = 0;
  addMover(built, radar, (dt) => { t += dt; radar.rotation.y = t * 1.3; });
  const lamp = pivotMesh([ball(0.14, cx, topY + 1.16, ctz, c('beacon'), 6)], { x: cx, y: topY + 1.16, z: ctz }, { lit: true, name: 'venue-airport-beacon' });
  addMover(built, lamp, null, { lit: true });
  built.anchors = { doors: [{ x: (tx0 + tx1) / 2, z: tz1 + 0.8 }] };
  return built;
}

export const VENUES = [
  { id: 'venue-bowl', label: 'Venue: The Bowl (two blocks)', create: createBowl, glow: glowOf },
  { id: 'venue-airport', label: 'Venue: the airport (two blocks)', create: createAirport, glow: glowOf },
];
/** Bench: each venue on a two-block lot. */
const lot = (block) => {
  const { cx, cz, z0, z1 } = block.bounds;
  return { ...block, bounds: { x0: cx - 17.25, x1: cx + 17.25, z0, z1, cx, cz } };
};
export const LANDMARKS = VENUES.map((v) => ({ ...v, create: (block, rng) => v.create(lot(block), rng) }));
