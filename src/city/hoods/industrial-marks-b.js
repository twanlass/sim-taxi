import * as THREE from 'three';
import {
  LOT_Y, PAINT_Y, archWindow, ball, beam, bollard, box, c, cyl, drum, drumLying, fence, finish, hazardStrip, lot, meshOf,
  pallet, pane, panelFence, pipe, prism, span, tankWord, tint, truck, wallWord,
} from './industrial-kit.js';

// The Works' set pieces, second half: the dirt jump lot, the water tower, the bottling plant and
// the substation. Same contract and the same habits as industrial-marks-a.js.

const smooth = (t) => t * t * (3 - 2 * t);

// =================================================================================================
// 5. The dirt jump lot: a building site with a lane through it, a kicker, a gap and a landing
// =================================================================================================

const RAMP = { len: 3.0, h: 1.45 };       // each of the two; they mirror, so the jump works both ways
const GAP = 2.6;
const JIB = 8.2;
const CRANE_SWEEP = 34;                  // seconds, out over the site and back
const CHASE_STEP = 0.16;

/** A square lattice mast from `y0` to `y1`: four posts, and a zigzag up each face. */
function latticeMast(parts, x, z, y0, y1, half, col, bay = 1.15) {
  for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) parts.push(box(0.11, y1 - y0, 0.11, x + a * half, y0, z + b * half, col));
  const n = Math.round((y1 - y0) / bay);
  const dy = (y1 - y0) / n;
  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
  for (let k = 0; k < n; k++) {
    corners.forEach(([a, b], f) => {
      const [a2, b2] = corners[(f + 1) % 4];
      const flip = (k + f) % 2;
      const p = [x + a * half, y0 + (k + (flip ? 1 : 0)) * dy, z + b * half];
      const q = [x + a2 * half, y0 + (k + (flip ? 0 : 1)) * dy, z + b2 * half];
      parts.push(beam(p, q, 0.05, 0.05, col));
    });
  }
}

export function createJumpLot(block, rng) {
  const { x0, x1, z0, z1 } = block.bounds;
  const X = (a) => x0 + a;
  const Z = (b) => z0 + b;
  const base = LOT_Y;
  const solid = [lot(block.bounds, c('dirt'))];
  const glow = [];
  // The lane runs down the camera's side of the site, with nothing but a wire fence in front of
  // it: the ramps are the point, and anything between them and the camera hides them.
  const lane = { x: X(10.9), w: 3.6 };
  const lx0 = lane.x - lane.w / 2;
  const lx1 = lane.x + lane.w / 2;
  solid.push(span(lx0, lx1, LOT_Y, PAINT_Y, Z(0.3), Z(13.2), c('dirtDark')));
  for (const s of [-0.85, 0.85]) solid.push(span(lane.x + s - 0.3, lane.x + s + 0.3, PAINT_Y, PAINT_Y + 0.012, Z(0.3), Z(13.2), c('dirtLight')));

  // --- The ramps: earth wedges with a pair of plank runs up each, and spoil heaped at the sides ---
  const za = Z(2.9);
  const zb = za + RAMP.len;
  const zc = zb + GAP;
  const zd = zc + RAMP.len;
  solid.push(prism([[za, base], [zb, base], [zb, base + RAMP.h]], 'x', lx0 + 0.02, lx1 - 0.02, c('dirt')),
    prism([[zc, base], [zc, base + RAMP.h], [zd, base]], 'x', lx0 + 0.02, lx1 - 0.02, c('dirt')));
  // Decked in plank, a yellow lip at each crest and striped shoring on the face over the gap: from
  // the camera only the near ramp shows its slope, so the far one has to be read by its edge.
  solid.push(beam([lane.x, base + 0.05, za], [lane.x, base + RAMP.h + 0.05, zb], lane.w - 0.5, 0.07, c('plank')),
    beam([lane.x, base + RAMP.h + 0.05, zc], [lane.x, base + 0.05, zd], lane.w - 0.5, 0.07, c('plank')),
    span(lx0 + 0.02, lx1 - 0.02, base + RAMP.h + 0.09, base + RAMP.h + 0.24, zb - 0.2, zb, c('hazardYellow')),
    span(lx0 + 0.02, lx1 - 0.02, base + RAMP.h + 0.09, base + RAMP.h + 0.24, zc, zc + 0.2, c('hazardYellow')),
    ...hazardStrip('x', lx0 + 0.02, lx1 - 0.02, zb, zb + 0.05, base + 0.55, base + RAMP.h, 0.45));
  // The flank the camera sees: boarded, with a yellow rail up each slope, so the two wedges and
  // the gap between them draw as one broken line.
  solid.push(prism([[za, base], [zb, base], [zb, base + RAMP.h]], 'x', lx1 - 0.02, lx1 + 0.03, c('plank')),
    prism([[zc, base], [zc, base + RAMP.h], [zd, base]], 'x', lx1 - 0.02, lx1 + 0.03, c('plank')),
    beam([lx1 + 0.06, base + 0.12, za], [lx1 + 0.06, base + RAMP.h + 0.12, zb], 0.1, 0.16, c('hazardYellow')),
    beam([lx1 + 0.06, base + RAMP.h + 0.12, zc], [lx1 + 0.06, base + 0.12, zd], 0.1, 0.16, c('hazardYellow')));
  for (const s of [-0.85, 0.85]) {
    solid.push(beam([lane.x + s, base + 0.09, za], [lane.x + s, base + RAMP.h + 0.09, zb], 0.5, 0.05, c('dirtLight')),
      beam([lane.x + s, base + RAMP.h + 0.09, zc], [lane.x + s, base + 0.09, zd], 0.5, 0.05, c('dirtLight')));
  }
  for (const [mx, mz, r] of [[lx0 - 0.5, zb - 0.6, 1.2], [lx0 - 0.4, zc + 0.8, 1.1], [lx0 - 0.7, zb + 1.3, 0.9]]) {
    solid.push(ball(r, mx, base + 0.1, mz, tint(rng.pick(['dirt', 'dirtDark', 'dirtLight']), rng, 0.03), 1, 0.85));
  }
  // What the gap is over: two lengths of concrete pipe, and a barrier each side of them.
  for (const z of [zb + 0.75, zc - 0.75]) {
    solid.push(drumLying(0.55, lane.w - 0.2, lane.x, base + 0.55, z, 'x', c('concrete'), 12), drumLying(0.42, lane.w - 0.16, lane.x, base + 0.55, z, 'x', c('concreteDark'), 10));
  }

  // --- The gantry over the far end, facing the camera: scaffold towers, a danger board, and
  // chevrons that chase. At the near end it stood between the camera and the landing ramp. ---
  const gz = Z(1.3);
  const gy = base + 3.3;
  const pole = c('steelLight');
  for (const s of [-1, 1]) {
    const px = lane.x + s * (lane.w / 2 + 0.45);
    for (const d of [-0.3, 0.3]) solid.push(box(0.08, 4.4, 0.08, px + d, base, gz - 0.3, pole), box(0.08, 4.4, 0.08, px + d, base, gz + 0.3, pole));
    for (let y = 0.9; y < 4.4; y += 1.1) solid.push(span(px - 0.34, px + 0.34, base + y, base + y + 0.05, gz - 0.34, gz + 0.34, pole));
    solid.push(beam([px - 0.3, base, gz + 0.3], [px + 0.3, base + 2.0, gz + 0.3], 0.05, 0.05, pole), beam([px + 0.3, base + 2.2, gz + 0.3], [px - 0.3, base + 4.2, gz + 0.3], 0.05, 0.05, pole));
  }
  solid.push(span(lx0 - 0.8, lx1 + 0.8, gy, gy + 1.0, gz + 0.3, gz + 0.38, c('hazardYellow')),
    ...wallWord('DANGER', '+z', lane.x, gy + 0.5, gz + 0.38, 0.13, c('hazardBlack'), 0.03),
    ...hazardStrip('x', lx0 - 0.8, lx1 + 0.8, gz + 0.3, gz + 0.4, gy - 0.2, gy, 0.35));
  // Chevrons on the towers, pointing in at the lane, three phases taking turns to go dark.
  const chev = [[], [], []];
  for (const s of [-1, 1]) {
    for (let k = 0; k < 3; k++) {
      const cx = lane.x + s * (lane.w / 2 + 0.45);
      const cy = base + 1.0 + k * 0.75;
      chev[k].push(beam([cx - 0.3, cy, gz + 0.4], [cx, cy + 0.3, gz + 0.4], 0.06, 0.12, c('chevron')), beam([cx, cy + 0.3, gz + 0.4], [cx + 0.3, cy, gz + 0.4], 0.06, 0.12, c('chevron')));
    }
  }
  const chevrons = chev.map((parts, k) => meshOf(parts, `industrial-jump-chevron-${k}`, { unlit: true }));

  // --- Hoarding on the far sides (open for the lane), wire on the near ones ---
  const boards = ['hoardYellow', 'hoardPly', 'hoardBlue', 'hoardPly', 'hoardYellow', 'hoardPly'].map((n) => c(n));
  solid.push(...panelFence('z', Z(0.5), Z(13.0), X(0.5), base, 1.9, boards), ...panelFence('x', X(0.6), lx0 - 0.3, Z(0.5), base, 1.9, boards),
    ...fence('z', Z(0.6), Z(13.0), X(13.0), base, 1.3), ...fence('x', X(0.5), lx0 - 1.0, Z(13.0), base, 1.3));
  solid.push(...bollard(lx0 - 0.2, base, Z(12.9)), ...bollard(lx1 + 0.15, base, Z(12.9)));

  // --- The building going up: columns, three slabs, starter bars, an edge rail ---
  const fx0 = X(1.3);
  const fx1 = X(6.1);
  const fz0 = Z(4.4);
  const fz1 = Z(11.9);
  const conc = c('concrete');
  const colsX = [fx0 + 0.25, (fx0 + fx1) / 2, fx1 - 0.25];
  const colsZ = [fz0 + 0.25, fz0 + 2.6, fz0 + 4.95, fz1 - 0.25];
  const floorH = 2.2;
  colsX.forEach((cxv) => colsZ.forEach((czv, j) => {
    const top = j < 2 ? 3 * floorH + 0.9 : 2 * floorH + 0.7;
    solid.push(box(0.34, top, 0.34, cxv, base, czv, c('concreteDark')));
    for (const [a, b] of [[-0.1, -0.1], [0.1, 0.1], [-0.1, 0.1]]) solid.push(box(0.03, 0.6, 0.03, cxv + a, base + top, czv + b, c('rebar')));
  }));
  solid.push(span(fx0, fx1, base + floorH - 0.22, base + floorH, fz0, fz1, conc), span(fx0, fx1, base + 2 * floorH - 0.22, base + 2 * floorH, fz0, fz1, conc),
    span(fx0, fx1, base + 3 * floorH - 0.22, base + 3 * floorH, fz0, fz0 + 2.9, conc));
  for (const f of [1, 2]) {
    const y = base + f * floorH;
    solid.push(span(fx0, fx1, y + 0.8, y + 0.86, fz1 - 0.06, fz1, c('hazardRed')), span(fx1 - 0.06, fx1, y + 0.8, y + 0.86, fz0, fz1, c('hazardRed')));
    for (let u = fx0 + 0.1; u <= fx1; u += 1.17) solid.push(box(0.05, 0.86, 0.05, u, y, fz1 - 0.03, c('hazardRed')));
  }
  // The stair core, and a stack of blocks waiting on the first floor.
  solid.push(span(fx0 + 0.1, fx0 + 1.7, base, base + 3 * floorH + 0.6, fz0 + 0.1, fz0 + 1.9, c('concreteDark')), ...pallet(fx1 - 1.2, base + floorH, fz1 - 1.3, 2, c('crateRed')),
    ...pallet(fx1 - 1.3, base + 2 * floorH, fz0 + 3.9, 1, c('concreteDark')));

  // --- The tower crane: a lattice mast and (the mover) the slewing jib ---
  const mast = { x: X(2.3), z: Z(2.3), h: 11.6 };
  const yel = c('craneYellow');
  solid.push(box(1.6, 0.4, 1.6, mast.x, base, mast.z, conc));
  latticeMast(solid, mast.x, mast.z, base + 0.4, base + mast.h, 0.36, yel);
  const top = new THREE.Group();
  top.name = 'industrial-jump-crane';
  top.position.set(mast.x, base + mast.h, mast.z);
  const jib = [];
  jib.push(cyl(0.5, 0.5, 0.25, 0, 0, 0, c('steelDark'), 8), box(1.0, 0.9, 0.9, 0.2, 0.25, 0.6, c('craneCab')), box(0.04, 0.5, 0.7, 0.71, 0.5, 0.6, c('glass')),
    box(0.16, 2.0, 0.16, 0, 0.25, 0, yel),
    beam([-2.6, 0.5, 0], [JIB, 0.5, 0], 0.34, 0.12, yel), beam([0, 1.15, 0], [JIB, 0.65, 0], 0.08, 0.08, yel),
    box(1.1, 0.8, 0.8, -2.0, -0.3, 0, conc),
    pipe([0, 2.25, 0], [JIB * 0.6, 0.7, 0], 0.03, c('wire'), 4), pipe([0, 2.25, 0], [-2.5, 0.56, 0], 0.03, c('wire'), 4));
  for (let k = 0; k < 9; k++) {
    const xa = (JIB * k) / 9;
    const xb = (JIB * (k + 1)) / 9;
    const ya = 1.15 - (0.5 * k) / 9;
    const yb = 1.15 - (0.5 * (k + 1)) / 9;
    jib.push(k % 2 ? beam([xa, 0.56, 0], [xb, yb, 0], 0.05, 0.05, yel) : beam([xa, ya, 0], [xb, 0.56, 0], 0.05, 0.05, yel));
  }
  // The trolley, the fall and a bundle of steel on the hook.
  const hookX = JIB * 0.68;
  jib.push(box(0.5, 0.16, 0.5, hookX, 0.3, 0, c('steelDark')), box(0.04, 4.6, 0.04, hookX, -4.3, 0, c('wire')), box(0.3, 0.3, 0.2, hookX, -4.6, 0, c('hazardYellow')),
    beam([hookX, -4.6, 0], [hookX - 0.9, -5.3, 0], 0.03, 0.03, c('wire')), beam([hookX, -4.6, 0], [hookX + 0.9, -5.3, 0], 0.03, 0.03, c('wire')),
    box(2.4, 0.25, 0.5, hookX, -5.55, 0, c('rust')));
  top.add(meshOf(jib, 'industrial-jump-jib'));

  // --- The plant: an excavator at rest, a cabin with the light on, the usual blue box ---
  const ex = X(7.6);
  const ez = Z(7.2);
  solid.push(box(0.4, 0.5, 2.3, ex - 0.6, base, ez, c('rubber')), box(0.4, 0.5, 2.3, ex + 0.6, base, ez, c('rubber')),
    box(1.5, 0.8, 1.7, ex, base + 0.55, ez - 0.2, c('excavator')), box(0.7, 0.9, 0.9, ex - 0.35, base + 1.35, ez + 0.1, c('excavator')), box(0.72, 0.5, 0.92, ex - 0.35, base + 1.6, ez + 0.1, c('glass')),
    beam([ex + 0.3, base + 1.2, ez + 0.5], [ex + 0.3, base + 3.2, ez + 2.2], 0.3, 0.3, c('excavator')), beam([ex + 0.3, base + 3.2, ez + 2.2], [ex + 0.3, base + 1.1, ez + 3.4], 0.24, 0.22, c('excavator')),
    box(0.7, 0.5, 0.6, ex + 0.3, base + 0.7, ez + 3.4, c('steelDark')), ball(1.1, ex + 0.1, base + 0.1, ez + 4.2, c('dirtDark'), 1, 0.8));
  const hut = { x0: X(6.5), x1: X(8.3), z0: Z(1.0), z1: Z(3.6) };
  solid.push(span(hut.x0, hut.x1, base + 0.15, base + 2.2, hut.z0, hut.z1, c('cabinGreen')), span(hut.x0 - 0.08, hut.x1 + 0.08, base + 2.2, base + 2.3, hut.z0 - 0.08, hut.z1 + 0.08, c('roofGalv')),
    pane('+z', hut.x0 + 0.5, base + 0.15, hut.z1, 0.7, 1.7, c('steelDark')), box(0.9, 2.0, 0.9, X(7.0), base, Z(4.7), c('looBlue')), box(1.0, 0.1, 1.0, X(7.0), base + 2.0, Z(4.7), c('hazardWhite')));
  glow.push(pane('+x', (hut.z0 + hut.z1) / 2, base + 1.0, hut.x1, 1.4, 0.7, c('lit')));
  solid.push(cyl(0.8, 0.1, 0.6, X(4.6), base, Z(12.6), c('dirtLight'), 7), ...drum(X(6.7), base, Z(12.4), c('drumBlue')), ...pallet(X(5.4), base, Z(3.1), 2, c('concreteDark')),
    ...pallet(X(4.4), base, Z(2.0), 1, c('crateRed')));

  let clock = rng.range(0, CRANE_SWEEP);
  const update = (dt) => {
    clock += dt;
    // The jib swings between pointing down +x and down +z, so it stays over its own site.
    const a = 0.5 - 0.5 * Math.cos((clock / CRANE_SWEEP) * Math.PI * 2);
    top.rotation.y = -(-0.05 + smooth(a) * (Math.PI / 2 + 0.1));
    const dark = Math.floor(clock / CHASE_STEP) % 5;
    chevrons.forEach((mesh, k) => { mesh.visible = k !== dark; });
  };
  update(0);

  return finish(block, 'industrial-jumplot', {
    solid, glow, movers: [top], glowMovers: chevrons, statics: chevrons, update,
    anchors: {
      // The lane runs the block's whole depth; a ramp's `rise` says which way is uphill along z.
      lane: { x: lane.x, z0, z1, w: lane.w },
      ramps: [{ x: lane.x, w: lane.w, z0: za, z1: zb, h: RAMP.h, rise: 1 }, { x: lane.x, w: lane.w, z0: zc, z1: zd, h: RAMP.h, rise: -1 }],
      gap: { x: lane.x, z0: zb, z1: zc, floor: 1.1, len: GAP },
      gantry: { x: lane.x, z: gz, w: lane.w, clear: 3.1 },
    },
  });
}

// =================================================================================================
// 6. The water tower: ROCKET CITY on a tank, four legs, and a lane between them
// =================================================================================================

const TOWER = { tankY: 8.0, tankH: 4.0, r: 3.8, foot: 3.7, head: 3.0, pixel: 0.26 };
const BEACON_PERIOD = 1.6;

export function createWaterTower(block, rng) {
  const { x0, x1, z0, z1, cx, cz } = block.bounds;
  const X = (a) => x0 + a;
  const Z = (b) => z0 + b;
  const base = LOT_Y;
  const solid = [lot(block.bounds, c('lotGravel'))];
  const glow = [];
  const lane = { x: cx, w: 4.2 };
  solid.push(span(lane.x - lane.w / 2, lane.x + lane.w / 2, LOT_Y, PAINT_Y, Z(0.3), Z(13.2), c('lotAsphalt')));

  // --- The legs: splayed, ringed at three heights, crossed everywhere but across the lane ---
  const leg = c('towerLeg');
  const at = (y) => TOWER.foot - ((TOWER.foot - TOWER.head) * y) / TOWER.tankY;
  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
  const rings = [3.6, 5.9, TOWER.tankY];
  for (const [a, b] of corners) {
    solid.push(beam([cx + a * TOWER.foot, base, cz + b * TOWER.foot], [cx + a * TOWER.head, base + TOWER.tankY + 0.3, cz + b * TOWER.head], 0.34, 0.34, leg),
      box(0.9, 0.35, 0.9, cx + a * TOWER.foot, base, cz + b * TOWER.foot, c('concrete')));
  }
  corners.forEach(([a, b], f) => {
    const [a2, b2] = corners[(f + 1) % 4];
    const acrossLane = b === b2;                 // the two faces the lane passes through
    let y0 = 0;
    rings.forEach((y, t) => {
      const s0 = at(y0);
      const s1 = at(y);
      solid.push(beam([cx + a * s1, base + y, cz + b * s1], [cx + a2 * s1, base + y, cz + b2 * s1], 0.14, 0.2, leg));
      if (!(acrossLane && t === 0)) {
        solid.push(beam([cx + a * s0, base + y0 + 0.2, cz + b * s0], [cx + a2 * s1, base + y - 0.1, cz + b2 * s1], 0.07, 0.07, leg),
          beam([cx + a2 * s0, base + y0 + 0.2, cz + b2 * s0], [cx + a * s1, base + y - 0.1, cz + b * s1], 0.07, 0.07, leg));
      }
      y0 = y;
    });
  });

  // --- The tank: a bowl, a drum with the name round it, a cone roof and a beacon ---
  const ty = base + TOWER.tankY;
  const tank = tint('towerTank', rng, 0.015);
  solid.push(cyl(1.3, TOWER.r, 1.1, cx, ty - 1.1, cz, tank.clone().multiplyScalar(0.9), 20), cyl(TOWER.r, TOWER.r, TOWER.tankH, cx, ty, cz, tank, 24, true),
    cyl(TOWER.r + 0.03, TOWER.r + 0.03, 0.3, cx, ty + TOWER.tankH - 0.42, cz, c('towerBand'), 24, true), cyl(TOWER.r + 0.03, TOWER.r + 0.03, 0.16, cx, ty + 0.34, cz, c('towerBand'), 24, true),
    cyl(TOWER.r + 0.2, 0.2, 1.6, cx, ty + TOWER.tankH, cz, c('towerRoof'), 24), cyl(0.12, 0.12, 0.7, cx, ty + TOWER.tankH + 1.5, cz, leg, 6),
    // The catwalk and its rail.
    cyl(TOWER.r + 0.55, TOWER.r + 0.55, 0.1, cx, ty - 0.05, cz, c('steelDark'), 24), cyl(TOWER.r + 0.5, TOWER.r + 0.5, 0.06, cx, ty + 0.62, cz, c('steelLight'), 24, true));
  for (let k = 0; k < 16; k++) {
    const a = (k / 16) * Math.PI * 2;
    solid.push(box(0.05, 0.65, 0.05, cx + Math.cos(a) * (TOWER.r + 0.5), ty, cz + Math.sin(a) * (TOWER.r + 0.5), c('steelLight')));
  }
  // A lamp on every other rail post: at night the tank is a ring of lights with a beacon over it.
  for (let k = 0; k < 16; k += 2) {
    const a = (k / 16) * Math.PI * 2;
    glow.push(box(0.16, 0.16, 0.16, cx + Math.cos(a) * (TOWER.r + 0.5), ty + 0.66, cz + Math.sin(a) * (TOWER.r + 0.5), c('lit')));
  }
  solid.push(...tankWord('ROCKET', cx, ty + 2.72, cz, TOWER.r, Math.PI / 4, TOWER.pixel, c('towerLetter'), 0.04),
    ...tankWord('CITY', cx, ty + 1.22, cz, TOWER.r, Math.PI / 4, TOWER.pixel, c('towerLetter'), 0.04));
  // Rust weeping from the top band, on bearings the name leaves free.
  for (const a of [-0.55, -0.2, 1.9, 2.3, 2.9, 4.2]) {
    const len = rng.range(0.8, 1.8);
    const g = box(0.14, len, 0.03, 0, 0, TOWER.r + 0.015, c('tankRust'));
    g.rotateY(Math.PI / 2 - a).translate(cx, ty + TOWER.tankH - 0.42 - len, cz);
    solid.push(g);
  }
  const beacon = meshOf([ball(0.3, cx, ty + TOWER.tankH + 2.35, cz, c('beacon'), 1)], 'industrial-tower-beacon', { unlit: true });
  // The ladder up the leg nearest the camera, to the catwalk.
  const lf = [cx + TOWER.foot + 0.2, cz + TOWER.foot + 0.2];
  const lh = [cx + TOWER.head + 0.2, cz + TOWER.head + 0.2];
  for (const s of [-0.16, 0.16]) solid.push(beam([lf[0] + s, base, lf[1] - s], [lh[0] + s, ty, lh[1] - s], 0.05, 0.05, c('steelLight')));
  for (let k = 1; k < 16; k++) {
    const t = k / 16;
    const px = lf[0] + (lh[0] - lf[0]) * t;
    const pz = lf[1] + (lh[1] - lf[1]) * t;
    solid.push(beam([px - 0.16, base + ty * t - base * t, pz + 0.16], [px + 0.16, base + ty * t - base * t, pz - 0.16], 0.04, 0.04, c('steelLight')));
  }

  // --- On the ground: the pump house and the rising main on one side, the compound on the other ---
  const brick = tint('brickRed', rng, 0.02);
  const hx0 = X(0.8);
  const hx1 = X(2.8);
  const hz0 = Z(5.2);
  const hz1 = Z(8.3);
  const hm = (hz0 + hz1) / 2;
  solid.push(prism([[hz0, base], [hz1, base], [hz1, base + 2.1], [hm, base + 3.0], [hz0, base + 2.1]], 'x', hx0, hx1, brick),
    beam([(hx0 + hx1) / 2, base + 2.03, hz0 - 0.15], [(hx0 + hx1) / 2, base + 3.07, hm], hx1 - hx0 + 0.4, 0.1, c('roofSlate')),
    beam([(hx0 + hx1) / 2, base + 3.07, hm], [(hx0 + hx1) / 2, base + 2.03, hz1 + 0.15], hx1 - hx0 + 0.4, 0.1, c('roofSlate')),
    ...archWindow('+x', hm - 0.7, base, hx1, 0.8, 1.4, c('adInk'), null));
  glow.push(...archWindow('+x', hm + 0.7, base + 0.8, hx1, 0.6, 0.6, c('lit')));
  const mainCol = c('pipeBlue');
  const mx = cx - TOWER.r + 0.55;
  solid.push(pipe([mx, base + 0.5, hm], [mx, ty - 0.75, hm], 0.26, mainCol, 8), pipe([hx1, base + 0.5, hm], [mx, base + 0.5, hm], 0.26, mainCol, 8), ball(0.3, mx, base + 0.5, hm, mainCol, 1),
    cyl(0.36, 0.36, 0.12, mx, base + 2.2, hm, c('steelDark'), 8), box(0.07, 0.5, 0.07, mx + 0.3, base + 1.3, hm, c('steelDark')), cyl(0.3, 0.3, 0.06, mx + 0.3, base + 1.8, hm, c('hazardRed'), 8));
  // The far sides walled, the near ones wired; gates stand open at both ends of the lane.
  const gx0 = lane.x - lane.w / 2 - 0.2;
  const gx1 = lane.x + lane.w / 2 + 0.2;
  solid.push(...fence('x', X(0.5), gx0, Z(13.0), base, 1.4), ...fence('x', gx1, X(13.0), Z(13.0), base, 1.4), ...fence('z', Z(0.6), Z(13.0), X(13.0), base, 1.4),
    span(X(0.4), gx0, base, base + 1.3, Z(0.4), Z(0.65), c('brickDark')), span(gx1, X(13.0), base, base + 1.3, Z(0.4), Z(0.65), c('brickDark')),
    span(X(0.4), X(0.65), base, base + 1.3, Z(0.65), Z(13.0), c('brickDark')));
  for (const gxv of [gx0, gx1]) solid.push(...bollard(gxv, base, Z(12.6)), ...bollard(gxv, base, Z(0.9)));
  // A hydrant stand and spare pipe on the camera's side.
  solid.push(cyl(0.2, 0.16, 0.9, X(11.4), base, Z(11.6), c('hazardRed'), 8), ball(0.2, X(11.4), base + 0.9, Z(11.6), c('hazardRed'), 1),
    drumLying(0.3, 3.0, X(11.6), base + 0.3, Z(4.0), 'z', mainCol, 8), drumLying(0.3, 3.0, X(12.25), base + 0.3, Z(4.0), 'z', mainCol, 8), drumLying(0.3, 3.0, X(11.92), base + 0.82, Z(4.0), 'z', mainCol, 8),
    ...drum(X(1.4), base, Z(10.4), c('drumBlue')), ...drum(X(2.0), base, Z(10.7), c('drumRust')));

  let clock = 0;
  const update = (dt) => {
    clock += dt;
    beacon.visible = (clock % BEACON_PERIOD) < BEACON_PERIOD * 0.55;
  };
  update(0);
  return finish(block, 'industrial-watertower', {
    solid, glow, glowMovers: [beacon], statics: [beacon], update,
    anchors: {
      // Under the tank, between the legs: the first brace across the lane is 3.6 up.
      under: { x: lane.x, z0, z1, w: lane.w, clear: 3.4 },
      legs: corners.map(([a, b]) => ({ x: cx + a * TOWER.foot, z: cz + b * TOWER.foot })),
    },
  });
}

// =================================================================================================
// 7. The bottling plant: ROCKET POP, a giant bottle turning on the roof, crates on a conveyor
// =================================================================================================

const BOTTLE_SPIN = 0.45;        // radians a second
const CRATE_PITCH = 0.95;
const CRATE_SPEED = 0.7;
const CRATE_PAINTS = ['crateRed', 'crateYellow'];

/** A stack of bottle crates: `nx` by `nz` by `ny`, each layer its own colour. */
function crates(x, y, z, nx, ny, nz, rng) {
  const parts = [];
  const cols = ['crateRed', 'crateYellow', 'crateGreen', 'crateBlue'];
  for (let k = 0; k < ny; k++) {
    parts.push(box(nx * 0.55 - 0.05, 0.38, nz * 0.55 - 0.05, x + rng.jitter(0.04), y + k * 0.4, z + rng.jitter(0.04), c(rng.pick(cols))));
  }
  return parts;
}

export function createBottling(block, rng) {
  const { x0, x1, z0, z1 } = block.bounds;
  const X = (a) => x0 + a;
  const Z = (b) => z0 + b;
  const base = LOT_Y;
  const solid = [lot(block.bounds, c('lotConcrete'))];
  const glow = [];
  const wall = tint('plantWall', rng, 0.015);
  const trim = c('plantTrim');
  const bx0 = X(1.0);
  const bx1 = X(12.5);
  const bz0 = Z(1.0);
  const bz1 = Z(7.6);
  const h = 4.6;
  // The shed: cream walls, a green plinth and coping, a red band the name sits over.
  solid.push(span(bx0, bx1, base, base + h, bz0, bz1, wall), span(bx0 - 0.05, bx1 + 0.05, base, base + 0.5, bz0 - 0.05, bz1 + 0.05, trim),
    span(bx0 - 0.1, bx1 + 0.1, base + h - 0.1, base + h + 0.3, bz0 - 0.1, bz0 + 0.25, trim), span(bx0 - 0.1, bx1 + 0.1, base + h - 0.1, base + h + 0.3, bz1 - 0.25, bz1 + 0.1, trim),
    span(bx0 - 0.1, bx0 + 0.25, base + h - 0.1, base + h + 0.3, bz0 + 0.25, bz1 - 0.25, trim), span(bx1 - 0.25, bx1 + 0.1, base + h - 0.1, base + h + 0.3, bz0 + 0.25, bz1 - 0.25, trim),
    span(bx0 + 0.25, bx1 - 0.25, base + h, base + h + 0.05, bz0 + 0.25, bz1 - 0.25, c('roofGravel')),
    span(bx0, bx1, base + 2.95, base + 3.1, bz1, bz1 + 0.06, c('plantBand')), span(bx1, bx1 + 0.06, base + 2.95, base + 3.1, bz0, bz1, c('plantBand')));
  const NAME = 'ROCKET POP';
  solid.push(...wallWord(NAME, '+z', X(7.4), base + 3.78, bz1, 0.2, trim, 0.05));

  // The front: a wall of glass block on the left, three dock doors on the right.
  const wx0 = X(3.3);
  const wx1 = X(6.4);
  glow.push(span(wx0, wx1, base + 0.9, base + 2.6, bz1, bz1 + 0.04, c('litCool')));
  for (let u = wx0; u <= wx1 + 0.01; u += (wx1 - wx0) / 5) solid.push(span(u - 0.05, u + 0.05, base + 0.85, base + 2.65, bz1, bz1 + 0.08, trim));
  solid.push(span(wx0 - 0.05, wx1 + 0.05, base + 1.7, base + 1.78, bz1, bz1 + 0.07, trim));
  const dx0 = X(7.0);
  const dx1 = X(12.3);
  const dockZ = bz1 + 1.4;
  solid.push(span(dx0, dx1, base, base + 0.55, bz1, dockZ, c('concrete')), ...hazardStrip('x', dx0, dx1, dockZ, dockZ + 0.03, base + 0.3, base + 0.55),
    beam([(dx0 + dx1) / 2, base + 2.85, bz1], [(dx0 + dx1) / 2, base + 2.55, dockZ + 0.5], dx1 - dx0 + 0.2, 0.08, trim));
  for (let k = 0; k < 3; k++) {
    const u = dx0 + 0.95 + k * 1.7;
    solid.push(span(u - 0.65, u + 0.65, base + 0.55, base + 2.3, bz1, bz1 + 0.05, c(k === 1 ? 'adInk' : 'doorGrey')));
    if (k === 1) glow.push(span(u - 0.5, u + 0.5, base + 0.7, base + 1.6, bz1 + 0.05, bz1 + 0.065, c('litWarm')));
    else for (let y = 0.85; y < 2.25; y += 0.36) solid.push(span(u - 0.65, u + 0.65, base + y, base + y + 0.05, bz1 + 0.05, bz1 + 0.07, c('steelDark')));
  }
  solid.push(...crates(dx0 + 0.6, base + 0.55, dockZ - 0.6, 2, 3, 1, rng), ...crates(dx1 - 0.6, base + 0.55, dockZ - 0.6, 1, 2, 1, rng),
    ...crates(X(8.2), base, Z(12.2), 2, 3, 2, rng), ...crates(X(6.8), base, Z(12.4), 2, 2, 1, rng), ...crates(X(5.4), base, Z(12.0), 1, 4, 1, rng),
    ...truck(X(10.3), LOT_Y, Z(11.0), 'x', 1, c('bottleLabel'), c('truckWhite')));
  // The truck wears the plant's colours: a cream band down its box.
  solid.push(span(X(10.3) - 2.3, X(10.3) + 0.6, base + 1.3, base + 1.9, Z(11.0) + 1.0, Z(11.0) + 1.03, c('bottleCream')));

  // The +X side: a painted bottle cap, and a row of windows.
  const sz = (bz0 + bz1) / 2;
  for (let k = 0; k < 4; k++) (k % 2 ? glow : solid).push(pane('+x', bz0 + 1.0 + k * 1.55, base + 1.0, bx1, 0.9, 1.3, c(k % 2 ? 'litCool' : 'glass')));
  solid.push(...wallWord('POP', '+x', bx1, base + 3.78, sz, 0.2, trim, 0.05));

  // --- The roof: syrup tanks, and the bottle on its plinth ---
  const ry = base + h + 0.05;
  for (const zt of [Z(2.3), Z(4.1)]) {
    solid.push(drumLying(0.7, 2.8, X(9.8), ry + 0.95, zt, 'x', c('pipeSilver'), 12), box(0.2, 0.4, 1.2, X(8.9), ry, zt, c('steelDark')), box(0.2, 0.4, 1.2, X(10.7), ry, zt, c('steelDark')));
  }
  solid.push(pipe([X(9.8), ry + 1.65, Z(2.3)], [X(9.8), ry + 1.65, Z(4.1)], 0.1, c('pipeRed'), 6), box(1.4, 0.7, 1.0, X(6.4), ry, Z(2.0), c('steelLight')));
  const bp = { x: X(3.3), z: Z(3.6) };
  solid.push(cyl(1.5, 1.4, 0.4, bp.x, ry, bp.z, trim, 16));
  glow.push(cyl(1.53, 1.53, 0.12, bp.x, ry + 0.14, bp.z, c('neonRed'), 16, true));
  const green = c('bottleGreen');
  const bottleParts = [
    cyl(1.0, 1.0, 3.0, 0, 0, 0, green, 16), cyl(1.0, 0.38, 1.2, 0, 3.0, 0, green, 16, true), cyl(0.38, 0.33, 1.3, 0, 4.2, 0, green, 12, true),
    cyl(0.42, 0.42, 0.14, 0, 5.36, 0, green, 12), cyl(0.46, 0.4, 0.3, 0, 5.5, 0, c('bottleCap'), 12),
    cyl(1.03, 1.03, 1.5, 0, 0.8, 0, c('bottleLabel'), 16, true), cyl(1.04, 1.04, 0.1, 0, 0.86, 0, c('bottleCream'), 16, true), cyl(1.04, 1.04, 0.1, 0, 2.14, 0, c('bottleCream'), 16, true),
    cyl(0.4, 0.36, 0.5, 0, 4.4, 0, c('bottleCap'), 12, true),
    ...tankWord('POP', 0, 1.55, 0, 1.03, Math.PI / 4, 0.15, c('bottleCream'), 0.04), ...tankWord('POP', 0, 1.55, 0, 1.03, Math.PI / 4 + Math.PI, 0.15, c('bottleCream'), 0.04),
  ];
  // A streak of shine down two sides, so the turning reads.
  for (const a of [2.4, 2.4 + Math.PI]) {
    const g = box(0.16, 2.7, 0.03, 0, 0.15, 1.035, c('bottleShine'));
    bottleParts.push(g.rotateY(a));
  }
  const bottle = meshOf(bottleParts, 'industrial-bottle');
  bottle.position.set(bp.x, ry + 0.4, bp.z);

  // --- The conveyor: crates riding out of a hatch to a stacker in the yard ---
  const cvx = X(2.0);
  const cy = base + 0.95;
  const cz0 = bz1;
  const cz1 = Z(11.6);
  solid.push(span(cvx - 0.4, cvx + 0.4, cy - 0.12, cy, cz0, cz1, c('steelDark')), span(cvx - 0.45, cvx - 0.4, cy - 0.12, cy + 0.12, cz0, cz1, c('steelLight')), span(cvx + 0.4, cvx + 0.45, cy - 0.12, cy + 0.12, cz0, cz1, c('steelLight')),
    span(cvx - 0.5, cvx + 0.5, base + 0.5, base + 1.75, cz0, cz0 + 0.04, c('adInk')));
  for (let z = cz0 + 0.5; z < cz1; z += 1.3) solid.push(box(0.08, cy - 0.12 - base, 0.08, cvx - 0.35, base, z, c('steelDark')), box(0.08, cy - 0.12 - base, 0.08, cvx + 0.35, base, z, c('steelDark')));
  // The stacker swallows the crates, so the loop's seam is never seen.
  solid.push(span(cvx - 0.9, cvx + 0.9, base, base + 1.9, cz1, cz1 + 1.6, trim), span(cvx - 1.0, cvx + 1.0, base + 1.9, base + 2.0, cz1 - 0.1, cz1 + 1.7, c('roofGalv')),
    ...hazardStrip('z', cz1, cz1 + 1.6, cvx + 0.9, cvx + 0.93, base + 0.1, base + 0.4, 0.4));
  const belt = [];
  const n = Math.ceil((cz1 - cz0) / CRATE_PITCH) + 2;
  for (let k = 0; k < n; k++) belt.push(box(0.55, 0.4, 0.55, 0, 0, (k - 1.5) * CRATE_PITCH, c(CRATE_PAINTS[k % 2])));
  const crateRun = meshOf(belt, 'industrial-bottling-crates');
  crateRun.position.set(cvx, cy, cz0);

  let clock = 0;
  const update = (dt) => {
    clock += dt;
    bottle.rotation.y = clock * BOTTLE_SPIN;
    // Two colours alternate, so the run repeats every two crates.
    crateRun.position.z = cz0 + ((clock * CRATE_SPEED) % (2 * CRATE_PITCH));
  };
  update(0);
  return finish(block, 'industrial-bottling', {
    solid, glow, movers: [bottle, crateRun], update,
    anchors: {
      dock: { x: (dx0 + dx1) / 2, z: dockZ, w: dx1 - dx0, h: 0.55 },
      bottle: { x: bp.x, z: bp.z, top: ry + 6.2 },
      // Stacks of crates in the yard: the things to plough through.
      smash: [{ x: X(8.2), z: Z(12.2), w: 1.1 }, { x: X(6.8), z: Z(12.4), w: 1.1 }, { x: X(5.4), z: Z(12.0), w: 0.6 }],
    },
  });
}

// =================================================================================================
// 8. The substation: two pylons, a busbar gantry, three transformers that hum and arc
// =================================================================================================

const HUM_HZ = 1.2;
const ARC = { every: 2.6, lasts: 0.22 };

/** A lattice pylon standing at `(x, z)`, its three crossarms along z. Answers the conductor tips. */
function pylon(solid, x, z, base, h, half, arms) {
  const col = c('pylon');
  const top = 0.3;
  const at = (y) => half - ((half - top) * y) / h;
  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
  for (const [a, b] of corners) {
    solid.push(beam([x + a * half, base, z + b * half], [x + a * top, base + h, z + b * top], 0.12, 0.12, col), box(0.4, 0.25, 0.4, x + a * half, base, z + b * half, c('concrete')));
  }
  const tiers = 6;
  for (let t = 0; t < tiers; t++) {
    const ya = (h * t) / tiers;
    const yb = (h * (t + 1)) / tiers;
    corners.forEach(([a, b], f) => {
      const [a2, b2] = corners[(f + 1) % 4];
      const flip = (t + f) % 2;
      const p = flip ? [a2, b2] : [a, b];
      const q = flip ? [a, b] : [a2, b2];
      solid.push(beam([x + p[0] * at(ya), base + ya, z + p[1] * at(ya)], [x + q[0] * at(yb), base + yb, z + q[1] * at(yb)], 0.06, 0.06, col),
        beam([x + a * at(yb), base + yb, z + b * at(yb)], [x + a2 * at(yb), base + yb, z + b2 * at(yb)], 0.06, 0.06, col));
    });
  }
  const tips = [];
  for (const [y, reach] of arms) {
    solid.push(beam([x, base + y, z - reach], [x, base + y, z + reach], 0.12, 0.1, col));
    for (const s of [-1, 1]) {
      solid.push(beam([x, base + y + 0.7, z + s * at(y + 0.7)], [x, base + y + 0.05, z + s * reach], 0.05, 0.05, col),
        cyl(0.1, 0.07, 0.5, x, base + y - 0.5, z + s * (reach - 0.08), c('ceramic'), 6));
      tips.push([x, base + y - 0.5, z + s * (reach - 0.08)]);
    }
  }
  solid.push(cyl(0.03, 0.03, 0.8, x, base + h, z, col, 4));
  return tips;
}

/** A sagging conductor between two points, in `n` straight pieces. */
function conductor(a, b, sag, n = 4) {
  const parts = [];
  const at = (t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t - sag * 4 * t * (1 - t), a[2] + (b[2] - a[2]) * t];
  for (let k = 0; k < n; k++) parts.push(pipe(at(k / n), at((k + 1) / n), 0.025, c('wire'), 3));
  return parts;
}

/** A jagged arc between two points: unlit, drawn only on the frames it strikes. */
function bolt(rng, a, b, n = 5) {
  const parts = [];
  let p = a;
  for (let k = 1; k <= n; k++) {
    const t = k / n;
    const q = k === n ? b : [a[0] + (b[0] - a[0]) * t + rng.jitter(0.25), a[1] + (b[1] - a[1]) * t + rng.jitter(0.25), a[2] + (b[2] - a[2]) * t + rng.jitter(0.25)];
    parts.push(beam(p, q, 0.09, 0.09, c('arc')));
    p = q;
  }
  return parts;
}

export function createSubstation(block, rng) {
  const { x0, x1, z0, z1 } = block.bounds;
  const X = (a) => x0 + a;
  const Z = (b) => z0 + b;
  const base = LOT_Y;
  const solid = [lot(block.bounds, c('lotGravel'))];
  const glow = [];

  // --- The line: two pylons along the back, six conductors between them ---
  const armsA = [[7.4, 2.3], [9.0, 1.9], [10.6, 1.5]];
  const armsB = [[6.2, 2.3], [7.7, 1.9], [9.2, 1.5]];
  const tipsA = pylon(solid, X(2.6), Z(2.9), base, 12.2, 1.35, armsA);
  const tipsB = pylon(solid, X(10.9), Z(2.9), base, 10.6, 1.25, armsB);
  tipsA.forEach((a, k) => solid.push(...conductor(a, tipsB[k], 0.7)));

  // --- The busbar gantry: three posts, a truss, strings of insulators and the bars under them ---
  const iron = c('steel');
  const gz = Z(6.0);
  const gy = base + 4.4;
  const posts = [X(1.5), X(6.75), X(12.0)];
  for (const px of posts) {
    solid.push(box(0.22, 4.9, 0.22, px, base, gz, iron), box(0.5, 0.25, 0.5, px, base, gz, c('concrete')));
  }
  solid.push(beam([posts[0], gy, gz], [posts[2], gy, gz], 0.14, 0.12, iron), beam([posts[0], gy + 0.5, gz], [posts[2], gy + 0.5, gz], 0.14, 0.12, iron));
  for (let k = 0; k < 14; k++) {
    const xa = posts[0] + ((posts[2] - posts[0]) * k) / 14;
    const xb = posts[0] + ((posts[2] - posts[0]) * (k + 1)) / 14;
    solid.push(beam([xa, gy + (k % 2 ? 0.5 : 0), gz], [xb, gy + (k % 2 ? 0 : 0.5), gz], 0.05, 0.05, iron));
  }
  const barY = gy - 0.75;
  for (const dz of [-0.5, 0, 0.5]) {
    solid.push(pipe([posts[0] + 0.4, barY, gz + dz], [posts[2] - 0.4, barY, gz + dz], 0.05, c('pipeSilver'), 5));
    for (const px of [X(3.2), X(8.5), X(10.4), X(5.0)]) solid.push(cyl(0.09, 0.09, 0.62, px, barY + 0.06, gz + dz, c('ceramic'), 6));
  }
  solid.push(span(posts[0], posts[2], gy - 0.1, gy - 0.02, gz - 0.6, gz + 0.6, iron));
  // Down-leads from the tall pylon's lowest arm to the bars.
  solid.push(...conductor(tipsA[1], [X(3.2), barY, gz + 0.5], 0.3, 3), ...conductor(tipsB[1], [X(10.4), barY, gz + 0.5], 0.3, 3));

  // --- The transformers ---
  const tz = Z(9.0);
  const units = [X(3.0), X(6.75), X(10.5)];
  const hum = [];
  const arcs = [];
  units.forEach((ux, i) => {
    const grey = tint('transGrey', rng, 0.02);
    solid.push(span(ux - 1.3, ux + 1.3, base, base + 0.3, tz - 1.1, tz + 1.1, c('concrete')), span(ux - 0.9, ux + 0.9, base + 0.3, base + 2.2, tz - 0.6, tz + 0.6, grey), span(ux - 0.7, ux + 0.7, base + 0.9, base + 1.6, tz + 0.98, tz + 1.0, c('hazardYellow')),
      span(ux - 0.95, ux + 0.95, base + 2.2, base + 2.32, tz - 0.65, tz + 0.65, c('transDark')),
      drumLying(0.28, 1.5, ux, base + 2.85, tz - 0.3, 'x', grey, 10), box(0.1, 0.3, 0.1, ux - 0.5, base + 2.32, tz - 0.3, c('transDark')), box(0.1, 0.3, 0.1, ux + 0.5, base + 2.32, tz - 0.3, c('transDark')),
      // The marshalling box on the end the camera sees.
      span(ux + 0.9, ux + 1.08, base + 0.9, base + 1.7, tz - 0.3, tz + 0.3, c('transDark')));
    for (let k = 0; k < 7; k++) {
      const fx = ux - 0.75 + k * 0.25;
      solid.push(span(fx - 0.04, fx + 0.04, base + 0.5, base + 2.0, tz + 0.6, tz + 0.98, c('transDark')), span(fx - 0.04, fx + 0.04, base + 0.5, base + 2.0, tz - 0.98, tz - 0.6, c('transDark')));
    }
    const heads = [];
    for (const dx of [-0.55, 0, 0.55]) {
      const bx = ux + dx;
      const bz = tz + 0.3;
      for (let k = 0; k < 3; k++) solid.push(cyl(0.17 - k * 0.02, 0.1, 0.24, bx, base + 2.32 + k * 0.24, bz, c('ceramic'), 6));
      solid.push(cyl(0.05, 0.05, 0.2, bx, base + 3.04, bz, c('pipeSilver'), 5), pipe([bx, base + 3.24, bz], [bx, barY, gz + (dx / 0.55) * 0.5], 0.022, c('wire'), 3));
      heads.push([bx, base + 3.24, bz]);
    }
    hum.push(span(ux - 0.92, ux + 0.92, base + 0.34, base + 0.44, tz + 0.6, tz + 0.615, c('hum')), span(ux + 0.9, ux + 0.915, base + 0.34, base + 0.44, tz - 0.6, tz + 0.6, c('hum')),
      span(ux + 1.08, ux + 1.095, base + 1.3, base + 1.55, tz - 0.2, tz + 0.2, c('hum')));
    const arc = meshOf([...bolt(rng, heads[0], heads[1]), ...bolt(rng, heads[1], heads[2]), ball(0.2, ...heads[1], c('arc'), 0)], `industrial-sub-arc-${i}`, { unlit: true });
    arc.visible = false;
    arcs.push(arc);
  });
  const humMesh = meshOf(hum, 'industrial-sub-hum', { unlit: true });

  // --- The control house, cable drums, and the fence with its warnings ---
  const hx0 = X(10.0);
  const hx1 = X(12.6);
  const hz0 = Z(10.9);
  const hz1 = Z(12.7);
  solid.push(span(hx0, hx1, base, base + 2.4, hz0, hz1, tint('brickBrown', rng, 0.02)), span(hx0 - 0.1, hx1 + 0.1, base + 2.4, base + 2.55, hz0 - 0.1, hz1 + 0.1, c('concrete')),
    pane('+z', hx0 + 0.6, base, hz1, 0.75, 1.8, c('steelDark')), span(hx0 + 1.3, hx1 - 0.2, base + 1.55, base + 2.2, hz1, hz1 + 0.04, c('hazardYellow')),
    // Too small for a word at this scale (the plate is 1.1 wide): a black bar reads as the warning.
    span(hx0 + 1.45, hx1 - 0.35, base + 1.78, base + 1.96, hz1 + 0.04, hz1 + 0.055, c('hazardBlack')));
  glow.push(pane('+x', (hz0 + hz1) / 2, base + 1.0, hx1, 0.9, 0.8, c('lit')), pane('+z', hx1 - 0.75, base + 0.7, hz1, 0.7, 0.65, c('lit')));
  for (const [rx, rz] of [[X(1.7), Z(11.9)], [X(3.3), Z(12.2)]]) {
    solid.push(drumLying(0.5, 0.7, rx, base + 0.85, rz, 'x', c('wire'), 10), drumLying(0.85, 0.08, rx - 0.4, base + 0.85, rz, 'x', c('wood'), 12), drumLying(0.85, 0.08, rx + 0.4, base + 0.85, rz, 'x', c('wood'), 12));
  }
  const gate = { x: X(6.75), w: 3.2 };
  solid.push(...fence('x', X(0.5), gate.x - gate.w / 2, Z(13.0), base, 1.9, c('steelDark')), ...fence('x', gate.x + gate.w / 2, X(13.0), Z(13.0), base, 1.9, c('steelDark')),
    ...fence('z', Z(0.5), Z(13.0), X(13.0), base, 1.9, c('steelDark')), ...fence('x', X(0.5), X(13.0), Z(0.5), base, 1.9, c('steelDark')), ...fence('z', Z(0.5), Z(13.0), X(0.5), base, 1.9, c('steelDark')),
    ...bollard(gate.x - gate.w / 2 - 0.3, base, Z(12.55)), ...bollard(gate.x + gate.w / 2 + 0.3, base, Z(12.55)));
  for (const u of [2.5, 9.6, 11.6]) solid.push(span(X(u) - 0.3, X(u) + 0.3, base + 0.9, base + 1.5, Z(13.0) + 0.03, Z(13.0) + 0.06, c('hazardYellow')), span(X(u) - 0.06, X(u) + 0.06, base + 1.0, base + 1.4, Z(13.0) + 0.06, Z(13.0) + 0.075, c('hazardBlack')));
  for (const v of [3.0, 7.5, 10.5]) solid.push(span(X(13.0) + 0.03, X(13.0) + 0.06, base + 0.9, base + 1.5, Z(v) - 0.3, Z(v) + 0.3, c('hazardYellow')), span(X(13.0) + 0.06, X(13.0) + 0.075, base + 1.0, base + 1.4, Z(v) - 0.06, Z(v) + 0.06, c('hazardBlack')));

  let clock = rng.range(0, 10);
  let strike = -1;
  let nextArc = clock + ARC.every * rng.range(0.4, 1);
  let arcEnd = 0;
  const update = (dt) => {
    clock += dt;
    // The hum: the lit strips breathe a little, at mains-ish pace slowed to something a phone shows.
    humMesh.material.color.setScalar(0.72 + 0.28 * Math.sin(clock * Math.PI * 2 * HUM_HZ));
    if (clock >= nextArc) {
      strike = Math.floor(clock * 7.3) % arcs.length;
      arcEnd = clock + ARC.lasts;
      nextArc = clock + ARC.every * (0.6 + ((clock * 3.7) % 1));
    }
    arcs.forEach((arc, i) => { arc.visible = i === strike && clock < arcEnd && Math.floor(clock * 30) % 2 === 0; });
  };
  update(0);
  return finish(block, 'industrial-substation', {
    solid, glow, glowMovers: [humMesh, ...arcs], statics: [humMesh, ...arcs], update,
    anchors: {
      gate: { x: gate.x, z: z1 - 0.5, w: gate.w },
      transformers: units.map((ux) => ({ x: ux, z: tz, w: 2.6, d: 2.2 })),
      pylons: [{ x: X(2.6), z: Z(2.9), top: base + 12.2 }, { x: X(10.9), z: Z(2.9), top: base + 10.6 }],
    },
  });
}
