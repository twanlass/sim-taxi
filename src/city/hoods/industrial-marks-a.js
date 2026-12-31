import * as THREE from 'three';
import { propMaterial } from '../../util/geo.js';
import {
  LOT_Y, PAINT_Y, archWindow, ball, beam, bollard, box, c, cyl, dome, drum, drumLying, fence, finish, hazardStrip,
  lot, meshOf, pallet, pane, panelFence, pipe, prism, span, tankWord, tint, truck, wallWord,
} from './industrial-kit.js';

// The Works' set pieces, first half: the factory, the scrapyard, the gasworks and the rail yard.
// Each is a whole block built to the workshop's landmark contract (city/hoods/README.md), with
// what is tall toward −X −Z and whatever a taxi could use reported in `anchors` (world units).

const smooth = (t) => t * t * (3 - 2 * t);
const clamp01 = (t) => Math.min(1, Math.max(0, t));

// =================================================================================================
// 1. The factory: a sawtooth hall, a boiler house and two striped stacks that smoke
// =================================================================================================

const STACK_BANDS = 4;           // red and white bands at the head of a stack
const BAND_H = 0.62;
const PUFFS = 7;                 // per stack, alive at once
const PUFF_LIFE = 7.5;           // seconds from the stack's mouth to nothing
const PUFF_RISE = 5.2;
const PUFF_DRIFT = 3.4;          // toward screen right (+x, −z), where the sky is clear

/** A tapered round stack with a banded head. Pushes its parts and answers its mouth. */
function stack(solid, x, z, base, h, r0, r1, body) {
  const at = (y) => r0 + ((r1 - r0) * y) / h;
  const plain = h - STACK_BANDS * BAND_H;
  solid.push(cyl(r0 + 0.25, r0 + 0.2, 0.5, x, base, z, c('brickDark'), 10), cyl(at(0), at(plain), plain, x, base, z, body, 12, true));
  for (let k = 0; k < STACK_BANDS; k++) {
    const y = plain + k * BAND_H;
    solid.push(cyl(at(y), at(y + BAND_H), BAND_H, x, base + y, z, c(k % 2 ? 'stackWhite' : 'stackRed'), 12, true));
  }
  solid.push(cyl(r1 + 0.07, r1 + 0.07, 0.16, x, base + h - 0.12, z, c('coal'), 12), cyl(at(plain * 0.5) + 0.03, at(plain * 0.5) + 0.03, 0.1, x, base + plain * 0.5, z, c('steelDark'), 12, true));
  return { x, y: base + h, z, r: r1 };
}

/**
 * Smoke for a set of mouths: one instanced mesh of lit grey lobes, each rising, swelling and
 * drifting before it shrinks away. It carries a transform of its own (the first mouth), which is
 * what tells city/hoods/index.js it is a mover, and it is never culled (CLAUDE.md: a moving
 * InstancedMesh latches its first bounding sphere).
 */
function smoke(mouths) {
  const geo = ball(1, 0, 0, 0, c('smoke'), 1);
  const mesh = new THREE.InstancedMesh(geo, propMaterial({ smooth: true }), mouths.length * PUFFS);
  mesh.name = 'industrial-smoke';
  mesh.frustumCulled = false;
  const origin = mouths[0];
  mesh.position.set(origin.x, origin.y, origin.z);
  const m = new THREE.Matrix4();
  const p = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3();
  let clock = 0;
  const update = (dt) => {
    clock += dt;
    mouths.forEach((mouth, mi) => {
      for (let k = 0; k < PUFFS; k++) {
        const life = (clock / PUFF_LIFE + k / PUFFS + mi * 0.37) % 1;
        const wob = Math.sin((k * 2.4 + mi) * 1.7 + clock * 0.6) * 0.25 * life;
        const drift = PUFF_DRIFT * life * life;
        p.set(mouth.x - origin.x + drift * 0.71 + wob, mouth.y - origin.y + 0.2 + PUFF_RISE * life, mouth.z - origin.z - drift * 0.71 + wob);
        const fade = Math.min(1, life / 0.08) * Math.min(1, (1 - life) / 0.3);
        const size = mouth.r * (0.9 + 2.6 * life) * fade;
        s.set(size, size * 0.85, size);
        mesh.setMatrixAt(mi * PUFFS + k, m.compose(p, q, s));
      }
    });
    mesh.instanceMatrix.needsUpdate = true;
  };
  update(0);
  return { mesh, update };
}

export function createFactory(block, rng) {
  const { x0, x1, z0, z1 } = block.bounds;
  const X = (a) => x0 + a;
  const Z = (b) => z0 + b;
  const base = LOT_Y;
  const solid = [lot(block.bounds, c('lotAsphalt'))];
  const glow = [];
  const brick = tint('brickRed', rng, 0.02);
  const soot = tint('brickSoot', rng, 0.02);

  // --- The boiler house, and the stacks standing through its roof ---
  const bh = 5.0;
  solid.push(span(X(1.0), X(4.4), base, base + bh, Z(1.0), Z(6.2), soot),
    span(X(0.9), X(4.5), base + bh - 0.3, base + bh + 0.02, Z(0.9), Z(6.3), c('brickDark')),
    span(X(1.2), X(4.2), base + bh + 0.02, base + bh + 0.06, Z(1.2), Z(6.0), c('roofTar')));
  for (const u of [1.9, 3.5]) {
    glow.push(...archWindow('+z', X(u), base + 0.7, Z(6.2), 0.9, 1.5, c('furnace')));
    solid.push(...archWindow('+z', X(u), base + 3.0, Z(6.2), 0.9, 0.9, c('glass')));
  }
  const mouths = [
    stack(solid, X(2.0), Z(2.3), base, 13.2, 0.72, 0.46, brick),
    stack(solid, X(3.4), Z(4.5), base, 10.8, 0.6, 0.4, brick),
  ];

  // --- The hall: three north-light teeth, glazed on the face the camera sees ---
  const hx0 = X(4.4);
  const hx1 = X(12.5);
  const hz0 = Z(1.0);
  const hz1 = Z(8.4);
  const hh = 3.4;
  const rise = 1.5;
  const teeth = 3;
  const tw = (hx1 - hx0) / teeth;
  const zc = (hz0 + hz1) / 2;
  solid.push(span(hx0, hx1, base, base + hh, hz0, hz1, brick),
    span(hx0, hx1 + 0.06, base + hh - 0.16, base + hh - 0.02, hz0 - 0.06, hz1 + 0.06, c('stone')));
  for (let k = 0; k < teeth; k++) {
    const u0 = hx0 + k * tw;
    const u1 = u0 + tw;
    const y = base + hh;
    solid.push(prism([[u0, y], [u1, y], [u1, y + rise]], 'z', hz0, hz1, brick),
      beam([u0 - 0.1, y + 0.02, zc], [u1 + 0.08, y + rise + 0.1, zc], hz1 - hz0 + 0.3, 0.09, c('roofGalvDark')));
    glow.push(span(u1, u1 + 0.05, y + 0.22, y + rise - 0.12, hz0 + 0.3, hz1 - 0.3, c('lit')));
    for (let zz = hz0 + 0.3; zz <= hz1 - 0.25; zz += 0.88) solid.push(span(u1, u1 + 0.08, y + 0.18, y + rise - 0.08, zz - 0.04, zz + 0.04, c('steelDark')));
  }
  // The end wall the camera reads: the name on a board, a row of small panes under it.
  const WORD = 'WORKS';
  const pixel = 0.24;
  solid.push(span(hx1, hx1 + 0.06, base + 1.55, base + 3.1, zc - 3.3, zc + 3.3, c('signBoard')),
    ...wallWord(WORD, '+x', hx1 + 0.06, base + 2.32, zc, pixel, c('adCream'), 0.04),
    span(hx1, hx1 + 0.09, base + 1.45, base + 1.55, zc - 3.4, zc + 3.4, c('adMustard')), span(hx1, hx1 + 0.09, base + 3.1, base + 3.2, zc - 3.4, zc + 3.4, c('adMustard')));
  for (let k = 0; k < 5; k++) (k === 1 || k === 3 ? glow : solid).push(pane('+x', hz0 + 1.0 + k * 1.35, base + 0.45, hx1, 0.9, 0.75, c(k === 1 || k === 3 ? 'lit' : 'glass')));

  // --- The front: the furnace door, and a loading dock under a canopy ---
  const doorX = X(6.0);
  solid.push(span(doorX - 1.4, doorX + 1.4, base, base + 2.7, hz1, hz1 + 0.03, c('adInk')),
    span(doorX - 1.55, doorX - 1.4, base, base + 2.85, hz1, hz1 + 0.1, c('steelDark')), span(doorX + 1.4, doorX + 1.55, base, base + 2.85, hz1, hz1 + 0.1, c('steelDark')),
    span(doorX - 1.55, doorX + 1.55, base + 2.7, base + 2.85, hz1, hz1 + 0.1, c('steelDark')),
    // The sliding door, run half back along its rail.
    span(doorX + 0.5, doorX + 2.9, base + 0.05, base + 2.65, hz1 + 0.1, hz1 + 0.16, c('cladGreen')));
  glow.push(span(doorX - 1.2, doorX + 0.4, base + 0.2, base + 1.5, hz1 + 0.03, hz1 + 0.05, c('furnace')));
  const dx0 = X(9.2);
  const dx1 = X(12.4);
  const dockZ = hz1 + 1.5;
  solid.push(span(dx0, dx1, base, base + 0.55, hz1, dockZ, c('concrete')), ...hazardStrip('x', dx0, dx1, dockZ, dockZ + 0.03, base + 0.3, base + 0.55),
    beam([(dx0 + dx1) / 2, base + 3.0, hz1], [(dx0 + dx1) / 2, base + 2.6, dockZ + 0.5], dx1 - dx0 + 0.3, 0.08, c('roofGalv')),
    box(0.1, 2.1, 0.1, dx0 + 0.1, base + 0.55, dockZ - 0.1, c('steelDark')), box(0.1, 2.1, 0.1, dx1 - 0.1, base + 0.55, dockZ - 0.1, c('steelDark')));
  for (const [u, col] of [[dx0 + 0.85, 'doorYellow'], [dx1 - 0.85, 'doorBlue']]) {
    solid.push(span(u - 0.65, u + 0.65, base + 0.55, base + 2.35, hz1, hz1 + 0.05, c(col)));
    for (let y = 0.85; y < 2.3; y += 0.36) solid.push(span(u - 0.65, u + 0.65, base + y, base + y + 0.05, hz1 + 0.05, hz1 + 0.07, c('steelDark')));
  }
  solid.push(...truck(X(10.2), LOT_Y, Z(11.6), 'x', 1, c('truckWhite'), c('truckCab')));
  solid.push(...pallet(dx0 + 0.8, base + 0.55, dockZ - 0.7, 2, c('crateRed')), ...pallet(dx0 + 2.1, base + 0.55, dockZ - 0.7, 1, c('wood')));

  // --- The coal: a heap, a hopper and a conveyor up into the boiler house ---
  const cxv = X(2.7);
  solid.push(cyl(1.5, 0.1, 1.2, cxv, base, Z(11.4), c('coal'), 9), cyl(1.0, 0.1, 0.8, cxv + 1.5, base, Z(12.0), c('coal'), 8),
    beam([cxv, base + 1.0, Z(10.6)], [cxv, base + 3.9, Z(6.2)], 0.8, 0.22, c('steelDark')),
    beam([cxv, base + 1.16, Z(10.6)], [cxv, base + 4.06, Z(6.2)], 0.55, 0.08, c('coal')),
    box(0.1, 1.9, 0.1, cxv - 0.35, base, Z(8.9), c('steel')), box(0.1, 1.9, 0.1, cxv + 0.35, base, Z(8.9), c('steel')),
    prism([[cxv - 0.7, base + 1.9], [cxv + 0.7, base + 1.9], [cxv + 0.35, base + 1.0], [cxv - 0.35, base + 1.0]], 'z', Z(10.2), Z(11.2), c('rust')),
    box(0.08, 1.0, 0.08, cxv - 0.4, base, Z(10.3), c('steel')), box(0.08, 1.0, 0.08, cxv + 0.4, base, Z(10.3), c('steel')),
    box(0.08, 1.0, 0.08, cxv - 0.4, base, Z(11.1), c('steel')), box(0.08, 1.0, 0.08, cxv + 0.4, base, Z(11.1), c('steel')));
  for (let k = 0; k < 4; k++) solid.push(...drum(X(5.0) + (k % 2) * 0.6, base, Z(9.0) + Math.floor(k / 2) * 0.6, c(['drumRust', 'drumBlue', 'drumRed', 'drumRust'][k])));
  solid.push(...bollard(doorX - 2.0, base, hz1 + 0.5), ...bollard(doorX + 3.2, base, hz1 + 0.5));

  const puffs = smoke(mouths);
  return finish(block, 'industrial-factory', {
    solid, glow, movers: [puffs.mesh], update: puffs.update,
    anchors: {
      // The furnace door: wide enough for a taxi, facing +Z.
      door: { x: doorX - 0.5, z: hz1, w: 1.8, face: '+z' },
      dock: { x: (dx0 + dx1) / 2, z: dockZ, w: dx1 - dx0, h: 0.55 },
      stacks: mouths.map(({ x, y, z }) => ({ x, z, top: y })),
    },
  });
}

// =================================================================================================
// 2. The scrapyard: crushed-car stacks, a lane through the middle and a magnet crane over it
// =================================================================================================

const SCRAP_PAINTS = ['scrapTeal', 'scrapRed', 'scrapCream', 'scrapBlue', 'scrapOrange', 'scrapGreen', 'scrapWhite'];
const CRUSHED_H = 0.55;
const CRANE_CYCLE = 16;          // seconds for one car, heap to crusher and back
const CRANE_REACH = 4.3;
const HOIST = { up: 2.0, down: 4.3 };

/** A car pressed flat: 2.6 long, lying along x before `yaw`. */
function crushedCar(x, y, z, yaw, col) {
  const parts = [box(2.6, CRUSHED_H - 0.12, 1.3, 0, 0, 0, col), box(1.3, 0.12, 1.15, -0.1, CRUSHED_H - 0.12, 0, col), box(0.5, 0.05, 1.0, 0.45, CRUSHED_H - 0.03, 0, c('glass')),
    box(0.35, 0.2, 1.34, -0.85, 0.05, 0, c('rubber')), box(0.35, 0.2, 1.34, 0.85, 0.05, 0, c('rubber'))];
  return parts.map((g) => g.rotateY(yaw).translate(x, y, z));
}

/** A whole wreck, wheels gone: 3 long. */
function wreck(x, y, z, yaw, col) {
  const parts = [box(3.0, 0.6, 1.4, 0, 0.1, 0, col), box(1.5, 0.5, 1.25, -0.15, 0.7, 0, col), box(1.54, 0.3, 1.29, -0.15, 0.78, 0, c('glass'))];
  return parts.map((g) => g.rotateY(yaw).translate(x, y, z));
}

function carStack(rng, x, y, z, n, yaw) {
  const parts = [];
  for (let k = 0; k < n; k++) {
    parts.push(...crushedCar(x + rng.jitter(0.12), y + k * CRUSHED_H, z + rng.jitter(0.12), yaw + rng.jitter(0.1), tint(rng.pick(SCRAP_PAINTS), rng, 0.04)));
  }
  return parts;
}

export function createScrapyard(block, rng) {
  const { x0, x1, z0, z1 } = block.bounds;
  const X = (a) => x0 + a;
  const Z = (b) => z0 + b;
  const base = LOT_Y;
  const solid = [lot(block.bounds, c('lotGravel'))];
  const glow = [];
  const sheets = ['cladGrey', 'rust', 'cladGreen', 'roofRust', 'cladBlue', 'rustDark', 'cladCream'].map((n) => c(n));

  // The lane: in at one gate and out at the other, a strip of packed dirt between them.
  const lane = { x: X(10.6), w: 3.4 };
  solid.push(span(lane.x - lane.w / 2, lane.x + lane.w / 2, LOT_Y, PAINT_Y, Z(0.3), Z(13.2), c('dirtDark')));
  for (let k = 0; k < 4; k++) {
    const ox = X(rng.range(1, 7));
    const oz = Z(rng.range(3, 12));
    solid.push(span(ox, ox + 1.2, LOT_Y, PAINT_Y, oz, oz + 0.8, c('lotOil')));
  }

  // Sheet fence on the two far sides (broken for the back gate), wire on the two near ones.
  solid.push(...panelFence('z', Z(0.5), Z(13.0), X(0.5), base, 2.4, sheets),
    ...panelFence('x', X(0.6), lane.x - lane.w / 2 - 0.2, Z(0.5), base, 2.4, sheets),
    ...panelFence('x', lane.x + lane.w / 2 + 0.2, X(13.0), Z(0.5), base, 2.4, sheets, 0.7),
    ...fence('z', Z(0.6), Z(13.0), X(13.0), base, 1.5),
    ...fence('x', X(0.5), lane.x - lane.w / 2 - 0.3, Z(13.0), base, 1.5));

  // The front gate: two posts and the name across them.
  const gx0 = lane.x - lane.w / 2 - 0.25;
  const gx1 = lane.x + lane.w / 2 + 0.25;
  const gz = Z(13.0);
  solid.push(box(0.3, 4.0, 0.3, gx0, base, gz, c('steelDark')), box(0.3, 4.0, 0.3, gx1, base, gz, c('steelDark')),
    span(gx0 - 0.1, gx1 + 0.1, base + 2.9, base + 3.94, gz - 0.06, gz + 0.06, c('rustDark')),
    ...wallWord('SCRAP', '+z', lane.x, base + 3.45, gz + 0.06, 0.15, c('adCream'), 0.04),
    ...hazardStrip('x', gx0 - 0.1, gx1 + 0.1, gz - 0.07, gz + 0.07, base + 2.74, base + 2.9, 0.3));
  for (const s of [-1, 1]) solid.push(box(0.3, 2.6, 0.3, lane.x + s * (lane.w / 2 + 0.2), base, Z(0.5), c('steelDark')));

  // Stacks along the far fences, and loose wrecks.
  solid.push(...carStack(rng, X(2.1), base, Z(2.0), 5, 0), ...carStack(rng, X(1.6), base, Z(4.7), 4, Math.PI / 2),
    ...carStack(rng, X(1.6), base, Z(7.6), 5, Math.PI / 2), ...carStack(rng, X(3.2), base, Z(6.2), 2, Math.PI / 2),
    ...wreck(X(7.0), base, Z(8.8), 0.5, tint('scrapBlue', rng)));

  // The heap the crane feeds from: a mound with scrap sticking out of it.
  const heap = { x: X(4.4), z: Z(10.6) };
  solid.push(cyl(1.9, 0.5, 1.3, heap.x, base, heap.z, c('rustDark'), 9));
  for (let k = 0; k < 12; k++) {
    const a = rng.range(0, Math.PI * 2);
    const d = rng.range(0, 1.5);
    const g = box(rng.range(0.5, 1.3), rng.range(0.2, 0.5), rng.range(0.4, 0.9), 0, 0, 0, tint(rng.pick([...SCRAP_PAINTS, 'rust', 'steel']), rng));
    g.rotateZ(rng.jitter(0.5)).rotateY(rng.range(0, 3)).translate(heap.x + Math.cos(a) * d, base + 1.25 - d * 0.6, heap.z + Math.sin(a) * d);
    solid.push(g);
  }
  solid.push(...crushedCar(heap.x + 0.2, base + 1.3, heap.z - 0.1, 0.4, tint('scrapOrange', rng)));

  // The crusher: a green press with a striped mouth; the ram is the mover.
  const press = { x: X(6.3), z: Z(2.3) };
  solid.push(span(press.x - 1.5, press.x + 1.5, base, base + 0.7, press.z - 1.0, press.z + 1.0, c('cladGreen')),
    box(0.35, 3.2, 0.35, press.x - 1.3, base, press.z - 0.8, c('cladGreen')), box(0.35, 3.2, 0.35, press.x + 1.3, base, press.z - 0.8, c('cladGreen')),
    box(0.35, 3.2, 0.35, press.x - 1.3, base, press.z + 0.8, c('cladGreen')), box(0.35, 3.2, 0.35, press.x + 1.3, base, press.z + 0.8, c('cladGreen')),
    span(press.x - 1.55, press.x + 1.55, base + 3.2, base + 3.7, press.z - 1.05, press.z + 1.05, c('cladGreen')),
    ...hazardStrip('x', press.x - 1.5, press.x + 1.5, press.z + 1.0, press.z + 1.03, base + 0.4, base + 0.7, 0.3));
  const ram = meshOf([box(2.2, 0.5, 1.5, 0, 0, 0, c('steel')), cyl(0.25, 0.25, 2.2, 0, 0.5, 0, c('steelLight'), 8)], 'industrial-scrap-ram');
  ram.position.set(press.x, base + 2.6, press.z);

  // The office: a cabin by the gate with its light on.
  const cab = { x0: X(6.2), x1: X(8.5), z0: Z(11.1), z1: Z(12.8) };
  solid.push(span(cab.x0, cab.x1, base + 0.15, base + 2.2, cab.z0, cab.z1, c('cabinGreen')), span(cab.x0 - 0.1, cab.x1 + 0.1, base + 2.2, base + 2.32, cab.z0 - 0.1, cab.z1 + 0.1, c('roofGalv')),
    pane('+x', cab.z0 + 0.5, base + 0.15, cab.x1, 0.7, 1.7, c('steelDark')));
  glow.push(pane('+z', (cab.x0 + cab.x1) / 2, base + 1.0, cab.z1, 1.4, 0.7, c('lit')), pane('+x', cab.z1 - 0.55, base + 1.0, cab.x1, 0.6, 0.7, c('lit')));
  for (let k = 0; k < 3; k++) solid.push(cyl(0.38, 0.38, 0.24, X(3.6), base + k * 0.25, Z(12.2), c('rubber'), 8), cyl(0.38, 0.38, 0.24, X(2.7), base + k * 0.25, Z(12.4), c('rubber'), 8));
  solid.push(...bollard(gx0 + 0.5, base, gz + 0.2), ...bollard(gx1 - 0.5, base, gz + 0.2));

  // --- The crane: a mast, and a slewing top that carries a car from the heap to the press ---
  const mast = { x: X(5.4), z: Z(6.4), h: 5.0 };
  const yel = c('craneYellow');
  solid.push(box(1.5, 0.4, 1.5, mast.x, base, mast.z, c('concrete')), box(0.6, mast.h, 0.6, mast.x, base + 0.4, mast.z, yel),
    cyl(0.75, 0.75, 0.25, mast.x, base + 0.4 + mast.h, mast.z, c('steelDark'), 10));
  for (let y = 1.0; y < mast.h; y += 1.0) solid.push(span(mast.x - 0.33, mast.x + 0.33, base + y, base + y + 0.1, mast.z - 0.33, mast.z + 0.33, c('steelDark')));
  const top = new THREE.Group();
  top.name = 'industrial-scrap-crane';
  top.position.set(mast.x, base + 0.65 + mast.h, mast.z);
  const tip = [CRANE_REACH, 1.7, 0];
  top.add(meshOf([
    box(1.5, 1.2, 1.3, -0.15, 0, 0, c('craneCab')), box(0.06, 0.6, 1.0, 0.61, 0.45, 0, c('glass')), box(1.6, 0.1, 1.4, -0.15, 1.2, 0, c('steelDark')),
    box(1.1, 0.8, 1.5, -1.45, 0.1, 0, c('steelDark')),
    beam([0.5, 0.5, 0], tip, 0.4, 0.3, yel), box(0.14, 1.6, 0.14, -0.4, 1.3, 0, yel),
    pipe([-0.4, 2.9, 0], tip, 0.035, c('wire'), 4), pipe([-0.4, 2.9, 0], [-1.7, 0.9, 0], 0.035, c('wire'), 4),
    cyl(0.22, 0.22, 0.2, tip[0], tip[1] - 0.1, tip[2], c('steelDark'), 8),
  ], 'industrial-scrap-crane-top'));
  const cable = meshOf([box(0.05, 1, 0.05, 0, -1, 0, c('wire'))], 'industrial-scrap-cable');
  cable.position.set(...tip);
  const magnet = new THREE.Group();
  magnet.add(meshOf([cyl(0.65, 0.65, 0.3, 0, -0.3, 0, c('magnet'), 12), cyl(0.3, 0.2, 0.25, 0, 0, 0, c('steelDark'), 8), cyl(0.67, 0.67, 0.08, 0, -0.2, 0, c('hazardYellow'), 12, true)], 'industrial-scrap-magnet'));
  const load = meshOf(wreck(0, -0.3 - 1.2, 0, 0.3, tint('scrapTeal', rng)), 'industrial-scrap-load');
  magnet.add(load);
  top.add(cable, magnet);

  // Bearings from the mast (from +x toward +z), then the cycle: lift, swing, lower, drop, back.
  const bearing = (p) => Math.atan2(p.z - mast.z, p.x - mast.x);
  const from = bearing(heap);
  const to = bearing(press);
  let clock = rng.range(0, CRANE_CYCLE);
  const update = (dt) => {
    clock += dt;
    const p = (clock / CRANE_CYCLE) % 1;
    // 0–.08 lift at the heap, .08–.42 swing, .42–.5 lower, .5–.58 lift, .58–.92 swing back, .92–1 lower.
    const swing = p < 0.5 ? smooth(clamp01((p - 0.08) / 0.34)) : 1 - smooth(clamp01((p - 0.58) / 0.34));
    const lowered = p < 0.08 ? 1 - smooth(p / 0.08) : p < 0.42 ? 0 : p < 0.5 ? smooth((p - 0.42) / 0.08)
      : p < 0.58 ? 1 - smooth((p - 0.5) / 0.08) : p < 0.92 ? 0 : smooth((p - 0.92) / 0.08);
    top.rotation.y = -(from + (to - from) * swing);
    const len = HOIST.up + (HOIST.down - HOIST.up) * lowered;
    cable.scale.y = len;
    magnet.position.set(tip[0], tip[1] - len, tip[2]);
    load.visible = p < 0.49;
    // The ram comes down on what was dropped, then goes back up.
    const squash = p > 0.52 && p < 0.8 ? Math.sin(((p - 0.52) / 0.28) * Math.PI) : 0;
    ram.position.y = base + 2.6 - squash * 1.5;
  };
  update(0);

  // The wall of cars across the lane: a mesh of its own at its own place, so the game can knock
  // it down. Two stacks side by side, three high.
  const wall = { x: lane.x, z: Z(4.0), w: lane.w + 1.6, h: 3 * CRUSHED_H };
  const wallMesh = meshOf([...carStack(rng, -0.85, 0, 0, 3, Math.PI / 2), ...carStack(rng, 0.85, 0, 0, 3, Math.PI / 2)], 'industrial-scrap-wall');
  wallMesh.position.set(wall.x, base, wall.z);

  return finish(block, 'industrial-scrapyard', {
    solid, glow, movers: [top, ram, wallMesh], update,
    anchors: {
      lane: { x: lane.x, z0, z1, w: lane.w },
      gate: { x: lane.x, z: gz, w: lane.w, clear: 2.74 },
      smash: [{ ...wall, mesh: wallMesh }],
      crane: { x: mast.x, z: mast.z, reach: CRANE_REACH, from, to },
    },
    extra: { smashWall: wallMesh },
  });
}

// =================================================================================================
// 3. The gasworks: two gasholders breathing in their guide frames
// =================================================================================================

/**
 * A gasholder: a water tank, a guide frame of columns, ring girders and crossed ties round it,
 * and (the mover) a bell that rides up and down inside. Answers the bell and its travel.
 */
function gasholder(solid, rng, x, z, base, { R, cols, frameH, tankH, bellH, word, pixel, phase = 0.26 }) {
  const iron = c('gasFrame');
  const tankR = R - 0.3;
  const bellR = R - 0.55;
  const seg = R > 3 ? 20 : 14;
  solid.push(cyl(tankR, tankR, tankH, x, base, z, c('gasBellDark'), seg), cyl(tankR + 0.06, tankR + 0.06, 0.16, x, base + tankH - 0.16, z, iron, seg, true));
  // The name goes on the tank, which stands still and has no ring girder across it; on the bell
  // it rode up and down behind the frame's ties and could not be read.
  if (word) solid.push(...tankWord(word, x, base + tankH * 0.6, z, tankR, Math.PI / 4, pixel, c('gasLetter'), 0.04));
  else solid.push(cyl(tankR + 0.05, tankR + 0.05, 0.14, x, base + tankH * 0.45, z, iron, seg, true));
  const tiers = Math.round(frameH / 3);
  const tierH = (frameH - tankH) / (tiers - 1 || 1);
  const at = (k) => [x + Math.cos((k / cols) * Math.PI * 2 + phase) * R, z + Math.sin((k / cols) * Math.PI * 2 + phase) * R];
  for (let k = 0; k < cols; k++) {
    const [ax, az] = at(k);
    const [bx, bz] = at(k + 1);
    solid.push(box(0.22, frameH, 0.22, ax, base, az, iron), box(0.4, 0.3, 0.4, ax, base, az, c('concreteDark')), cyl(0.06, 0.02, 0.5, ax, base + frameH, az, iron, 4));
    for (let t = 0; t < tiers; t++) {
      const y = base + tankH + t * tierH;
      solid.push(beam([ax, y - 0.1, az], [bx, y - 0.1, bz], 0.12, 0.22, iron));
      if (t < tiers - 1) {
        solid.push(beam([ax, y, az], [bx, y + tierH - 0.2, bz], 0.05, 0.05, iron), beam([bx, y, bz], [ax, y + tierH - 0.2, az], 0.05, 0.05, iron));
      }
    }
  }
  // The bell, drawn about its own crown (y = 0 is the rim of the dome).
  const col = tint('gasBell', rng, 0.02);
  const parts = [cyl(bellR, bellR, bellH, 0, -bellH, 0, col, seg, true), dome(bellR, bellR * 0.22, 0, 0, 0, col.clone().multiplyScalar(0.92), seg),
    cyl(bellR + 0.03, bellR + 0.03, 0.14, 0, -0.14, 0, iron, seg, true), cyl(bellR + 0.025, bellR + 0.025, 0.1, 0, -bellH * 0.5, 0, c('gasBellDark'), seg, true),
    cyl(0.25, 0.25, 0.3, 0, bellR * 0.22 - 0.05, 0, iron, 6)];
  // Guide rollers riding the columns.
  for (let k = 0; k < cols; k++) {
    const a = (k / cols) * Math.PI * 2 + phase;
    parts.push(beam([Math.cos(a) * bellR, -0.05, Math.sin(a) * bellR], [Math.cos(a) * (R - 0.12), 0.25, Math.sin(a) * (R - 0.12)], 0.1, 0.1, iron));
  }
  const bell = meshOf(parts, 'industrial-gas-bell');
  bell.position.set(x, base + tankH + 1, z);
  // The crown travels between just clear of the tank and where the bell's foot is still inside it.
  return { bell, lo: base + tankH + 0.7, hi: base + Math.min(frameH - 0.9, tankH + bellH - 0.25) };
}

export function createGasworks(block, rng) {
  const { x0, x1, z0, z1 } = block.bounds;
  const X = (a) => x0 + a;
  const Z = (b) => z0 + b;
  const base = LOT_Y;
  const solid = [lot(block.bounds, c('lotAsphalt'))];
  const glow = [];
  const big = gasholder(solid, rng, X(4.9), Z(5.6), base, {
    // Twelve columns from bearing 0 put one each side of the A, in the gaps between the letters
    // (a letter is 0.39 rad wide on this tank and they sit 0.49 apart); from 0.26 one stood on the A.
    R: 4.4, cols: 12, frameH: 9.2, tankH: 3.4, bellH: 4.6, word: 'GAS', pixel: 0.4, phase: 0,
  });
  // The small one stands to the big one's side, not in front of it. Anything on the camera's
  // bearing from the name (x − z within 3 of the big holder's own) and over about 3 tall hides it:
  // its first place, the near corner, put a 5.6 frame square across the word.
  const small = gasholder(solid, rng, X(11.1), Z(2.9), base, { R: 2.1, cols: 8, frameH: 5.6, tankH: 2.0, bellH: 2.8, word: null, pixel: 0 });

  // The valve house, low enough to stand in front, and the main that joins the two through it.
  const hx0 = X(10.0);
  const hx1 = X(12.8);
  const hz0 = Z(9.5);
  const hz1 = Z(12.3);
  const brick = tint('brickRed', rng, 0.02);
  const hm = (hx0 + hx1) / 2;
  solid.push(prism([[hx0, base], [hx1, base], [hx1, base + 2.5], [hm, base + 3.6], [hx0, base + 2.5]], 'z', hz0, hz1, brick),
    beam([hx0 - 0.15, base + 2.42, (hz0 + hz1) / 2], [hm, base + 3.67, (hz0 + hz1) / 2], hz1 - hz0 + 0.4, 0.1, c('roofSlate')),
    beam([hm, base + 3.67, (hz0 + hz1) / 2], [hx1 + 0.15, base + 2.42, (hz0 + hz1) / 2], hz1 - hz0 + 0.4, 0.1, c('roofSlate')),
    ...archWindow('+z', hm + 0.75, base, hz1, 0.9, 1.5, c('adInk'), null));
  glow.push(...archWindow('+z', hm - 0.7, base + 0.8, hz1, 0.7, 0.7, c('lit')), ...archWindow('+x', (hz0 + hz1) / 2 - 0.7, base + 0.8, hx1, 0.7, 0.7, c('lit')));
  solid.push(...archWindow('+x', (hz0 + hz1) / 2 + 0.7, base + 0.8, hx1, 0.7, 0.7, c('glass')));
  const main = c('pipeGreen');
  const py = base + 0.65;
  const r = 0.3;
  const path = [[X(8.9), Z(7.0)], [X(11.4), Z(7.0)], [X(11.4), Z(9.5)]];
  const path2 = [[X(11.4), Z(7.0)], [X(11.4), Z(4.8)]];
  for (const run of [path, path2]) {
    for (let k = 0; k + 1 < run.length; k++) {
      const [a, b] = [run[k], run[k + 1]];
      solid.push(pipe([a[0], py, a[1]], [b[0], py, b[1]], r, main, 8), ball(r * 1.12, b[0], py, b[1], main, 1));
      const along = Math.abs(b[0] - a[0]) > 0.1 ? 'x' : 'z';
      solid.push(drumLying(r + 0.09, 0.12, (a[0] + b[0]) / 2, py, (a[1] + b[1]) / 2, along, c('steelDark'), 8));
    }
  }
  solid.push(box(0.08, 0.8, 0.08, X(10.1), py, Z(7.0), c('steelDark')), cyl(0.38, 0.38, 0.06, X(10.1), py + 0.8, Z(7.0), c('hazardRed'), 10));

  // The purifiers in the near-left corner: three iron towers on a plinth, piped together.
  const px = X(2.3);
  const pz = Z(11.4);
  solid.push(span(px - 1.2, px + 3.3, base, base + 0.3, pz - 1.0, pz + 1.0, c('concrete')));
  [3.6, 4.4, 3.2].forEach((h, k) => {
    const tx = px + k * 1.45 - 0.2;
    solid.push(cyl(0.6, 0.6, h, tx, base + 0.3, pz, tint('rust', rng, 0.03), 10), dome(0.6, 0.35, tx, base + 0.3 + h, pz, c('rustDark'), 10),
      cyl(0.63, 0.63, 0.1, tx, base + 0.3 + h * 0.5, pz, c('steelDark'), 10, true));
    if (k < 2) solid.push(pipe([tx, base + 0.3 + Math.min(h, [4.4, 3.2][k]) - 0.5, pz + 0.3], [tx + 1.45, base + 0.3 + Math.min(h, [4.4, 3.2][k]) - 0.5, pz + 0.3], 0.14, main, 6));
  });
  solid.push(cyl(1.3, 0.1, 0.9, X(7.6), base, Z(11.8), c('coal'), 8), ...drum(X(6.4), base, Z(12.6), c('drumRust')), ...drum(X(7.0), base, Z(12.8), c('drumRed')));
  solid.push(...fence('x', X(0.5), X(8.4), Z(13.0), base, 1.4, c('steelDark')), ...fence('z', Z(5.4), Z(13.0), X(13.0), base, 1.4, c('steelDark')),
    ...fence('x', X(10.6), X(13.0), Z(13.0), base, 1.4, c('steelDark')), ...bollard(X(8.8), base, Z(12.9)), ...bollard(X(10.2), base, Z(12.9)));

  let clock = rng.range(0, 40);
  const update = (dt) => {
    clock += dt;
    const a = 0.5 - 0.5 * Math.cos((clock / 34) * Math.PI * 2);
    const b = 0.5 - 0.5 * Math.cos((clock / 21) * Math.PI * 2 + 2);
    big.bell.position.y = big.lo + (big.hi - big.lo) * a;
    small.bell.position.y = small.lo + (small.hi - small.lo) * b;
  };
  update(0);
  return finish(block, 'industrial-gasworks', {
    solid, glow, movers: [big.bell, small.bell], update,
    anchors: { holders: [{ x: X(4.9), z: Z(5.6), r: 4.4 }, { x: X(11.1), z: Z(2.9), r: 2.1 }] },
  });
}

// =================================================================================================
// 4. The rail yard: three roads of track, wagons, a signal gantry and a shunter at work
// =================================================================================================

const GAUGE = 0.55;              // half of it
const WAGON_L = 4.0;
const SHUNT = { cycle: 22, hold: 0.12 };   // seconds a lap; share of it standing at each end
/** The working road of the rail yard, measured from the block's −Z kerb. The street dressing lays its level crossings on it. */
export const RAIL_NEAR_Z = 10.2;

/** A length of track along x: ballast is the caller's; this is sleepers and two rails. */
function track(solid, xa, xb, z, y) {
  for (let x = xa + 0.3; x < xb; x += 0.78) solid.push(box(0.24, 0.07, 1.7, x, y, z, c('sleeper')));
  for (const s of [-1, 1]) solid.push(span(xa, xb, y + 0.07, y + 0.19, z + s * GAUGE - 0.05, z + s * GAUGE + 0.05, c('rail')));
}

/** A wagon's running gear about (0, 0, 0) at rail level: frame, wheels, buffers. */
function chassis(len) {
  const parts = [box(len, 0.22, 1.3, 0, 0.5, 0, c('locoDark'))];
  for (const a of [-len / 2 + 0.75, len / 2 - 0.75]) for (const s of [-1, 1]) parts.push(drumLying(0.32, 0.12, a, 0.32, s * GAUGE, 'z', c('steelDark'), 8));
  for (const e of [-1, 1]) parts.push(box(0.16, 0.2, 1.4, e * (len / 2 + 0.04), 0.48, 0, c('steelDark')));
  return parts;
}

/** A wagon about its own middle, rails at y = 0. */
function wagon(kind, rng) {
  const L = WAGON_L;
  const parts = chassis(L);
  if (kind === 'box') {
    const col = tint('boxcar', rng, 0.03);
    parts.push(box(L - 0.2, 1.75, 1.5, 0, 0.72, 0, col), box(L - 0.1, 0.12, 1.6, 0, 2.47, 0, c('roofGalvDark')),
      box(1.3, 1.5, 0.06, 0.2, 0.8, 0.76, col.clone().multiplyScalar(0.8)), box(2.8, 0.06, 0.08, 0.2, 2.33, 0.78, c('steelDark')));
  } else if (kind === 'tank') {
    parts.push(drumLying(0.8, L - 0.5, 0, 1.55, 0, 'x', c('tanker'), 12), cyl(0.3, 0.3, 0.3, 0, 2.3, 0, c('tanker'), 8),
      drumLying(0.83, 0.1, -1.0, 1.55, 0, 'x', c('steelLight'), 12), drumLying(0.83, 0.1, 1.0, 1.55, 0, 'x', c('steelLight'), 12),
      box(0.5, 0.2, 1.2, -1.2, 0.72, 0, c('locoDark')), box(0.5, 0.2, 1.2, 1.2, 0.72, 0, c('locoDark')), box(1.4, 0.3, 0.03, 0, 1.4, 0.8, c('hazardYellow')));
  } else if (kind === 'hopper') {
    const h = L / 2 - 0.1;
    parts.push(prism([[-h, 2.2], [h, 2.2], [h - 0.9, 0.72], [-h + 0.9, 0.72]], 'z', -0.75, 0.75, tint('hopper', rng, 0.03)),
      box(L - 0.5, 0.35, 1.3, 0, 2.05, 0, c('coal')), ball(0.9, -0.4, 2.3, 0, c('coal'), 1, 0.35), ball(0.7, 0.9, 2.3, 0, c('coal'), 1, 0.35));
    for (const a of [-1.2, 0, 1.2]) parts.push(box(0.08, 1.45, 1.54, a, 0.75, 0, c('steelDark')));
  } else {
    parts.push(box(L - 0.1, 0.1, 1.5, 0, 0.72, 0, c('flatcar')));
    const cols = ['containerBlue', 'containerOrange', 'containerGreen'];
    const col = tint(rng.pick(cols), rng, 0.03);
    parts.push(box(L - 0.5, 1.45, 1.44, 0, 0.82, 0, col));
    for (let a = -1.5; a <= 1.5; a += 0.5) parts.push(box(0.06, 1.3, 0.03, a, 0.9, 0.73, col.clone().multiplyScalar(0.8)));
  }
  return parts;
}

/** The shunter about its own middle, 3.4 long: a hood, a cab, wasp stripes on both buffer beams. */
function shunter() {
  const y = c('locoYellow');
  const parts = [
    box(3.4, 0.25, 1.5, 0, 0.5, 0, c('locoDark')), box(2.0, 1.15, 1.2, -0.6, 0.75, 0, y), box(1.2, 1.75, 1.5, 1.0, 0.75, 0, y),
    box(1.3, 0.1, 1.6, 1.0, 2.5, 0, c('locoDark')), box(1.22, 0.5, 1.52, 1.0, 1.8, 0, c('glass')),
    box(0.16, 0.3, 0.16, 1.5, 1.8, 0.7, y), box(0.16, 0.3, 0.16, 0.5, 1.8, 0.7, y), box(0.16, 0.3, 0.16, 1.5, 1.8, -0.7, y), box(0.16, 0.3, 0.16, 0.5, 1.8, -0.7, y),
    cyl(0.14, 0.18, 0.55, -1.1, 1.9, 0, c('locoDark'), 6), box(1.6, 0.5, 0.04, -0.6, 1.0, 0.61, c('locoDark')),
    box(3.0, 0.08, 0.06, 0, 0.36, 0.72, c('hazardRed')),
  ];
  for (const a of [-1.1, 0, 1.1]) for (const s of [-1, 1]) parts.push(drumLying(0.34, 0.12, a, 0.34, s * GAUGE, 'z', c('steelDark'), 8));
  for (const e of [-1, 1]) parts.push(...hazardStrip('z', -0.75, 0.75, e * 1.7 - 0.04, e * 1.7 + 0.04, 0.42, 0.9, 0.25));
  return parts;
}

export function createRailyard(block, rng) {
  const { x0, x1, z0, z1 } = block.bounds;
  const X = (a) => x0 + a;
  const Z = (b) => z0 + b;
  const base = LOT_Y;
  const solid = [lot(block.bounds, c('lotGravel'))];
  const glow = [];
  const bed = LOT_Y + 0.06;
  const rail = bed + 0.19;
  const roads = [Z(4.6), Z(7.4), Z(RAIL_NEAR_Z)];
  solid.push(span(X(0.3), X(13.2), LOT_Y, bed, Z(3.5), Z(11.3), c('ballast')));
  roads.forEach((z) => track(solid, X(0.3), X(13.2), z, bed));

  // Standing stock on the two far roads, and a buffer stop at the blind end of each.
  const put = (parts, x, z) => parts.forEach((g) => solid.push(g.translate(x, rail, z)));
  put(wagon('box', rng), X(3.6), roads[0]);
  put(wagon('tank', rng), X(7.8), roads[0]);
  put(wagon('flat', rng), X(3.2), roads[1]);
  for (const z of [roads[0], roads[1]]) {
    solid.push(box(0.3, 0.9, 1.5, X(0.9), bed, z, c('hazardRed')), box(0.5, 0.25, 1.7, X(1.0), bed + 0.6, z, c('hazardWhite')),
      beam([X(0.5), bed, z - 0.55], [X(0.9), bed + 0.8, z - 0.55], 0.1, 0.1, c('steelDark')), beam([X(0.5), bed, z + 0.55], [X(0.9), bed + 0.8, z + 0.55], 0.1, 0.1, c('steelDark')));
  }

  // The signal box: a brick foot, a timber cabin with a band of lit glass, a slate roof.
  const sx0 = X(9.6);
  const sx1 = X(12.6);
  const sz0 = Z(0.8);
  const sz1 = Z(3.0);
  const szm = (sz0 + sz1) / 2;
  solid.push(span(sx0 + 0.1, sx1 - 0.1, base, base + 1.9, sz0 + 0.1, sz1 - 0.1, tint('brickRed', rng, 0.02)),
    prism([[sz0, base + 1.9], [sz1, base + 1.9], [sz1, base + 3.3], [szm, base + 4.1], [sz0, base + 3.3]], 'x', sx0, sx1, c('signalBox')),
    beam([(sx0 + sx1) / 2, base + 3.22, sz0 - 0.2], [(sx0 + sx1) / 2, base + 4.17, szm], sx1 - sx0 + 0.4, 0.1, c('roofSlate')),
    beam([(sx0 + sx1) / 2, base + 4.17, szm], [(sx0 + sx1) / 2, base + 3.22, sz1 + 0.2], sx1 - sx0 + 0.4, 0.1, c('roofSlate')),
    span(sx0 - 0.04, sx1 + 0.04, base + 1.85, base + 2.0, sz0 - 0.04, sz1 + 0.04, c('signalTrim')),
    pane('+z', sx0 + 0.7, base, sz1 - 0.1, 0.7, 1.5, c('signalTrim')),
    // The stair up the camera's side.
    beam([sx1 + 0.45, base, sz1 + 0.6], [sx1 + 0.45, base + 1.9, sz0 + 0.9], 0.7, 0.08, c('woodDark')), span(sx1, sx1 + 0.8, base + 1.84, base + 1.9, sz0 + 0.1, sz0 + 0.9, c('woodDark')),
    box(0.08, 1.9, 0.08, sx1 + 0.75, base, sz0 + 0.5, c('woodDark')));
  glow.push(pane('+z', (sx0 + sx1) / 2, base + 2.35, sz1, sx1 - sx0 - 0.5, 0.75, c('lit'), 0.04), pane('+x', szm, base + 2.35, sx1, sz1 - sz0 - 0.5, 0.75, c('lit'), 0.04));
  for (let k = 1; k < 5; k++) solid.push(pane('+z', sx0 + 0.25 + k * ((sx1 - sx0 - 0.5) / 5), base + 2.35, sz1, 0.07, 0.75, c('signalTrim'), 0.07));
  for (let k = 1; k < 3; k++) solid.push(pane('+x', sz0 + 0.25 + k * ((sz1 - sz0 - 0.5) / 3), base + 2.35, sx1, 0.07, 0.75, c('signalTrim'), 0.07));
  solid.push(span((sx0 + sx1) / 2 - 1.0, (sx0 + sx1) / 2 + 1.0, base + 1.2, base + 1.75, sz1 - 0.1, sz1 - 0.04, c('signBoard')),
    ...wallWord('YARD', '+z', (sx0 + sx1) / 2, base + 1.47, sz1 - 0.04, 0.09, c('adCream'), 0.03));

  // A water tank on a trestle at the far end, and a stack of spare sleepers.
  const wx = X(2.4);
  const wz = Z(2.0);
  for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) solid.push(beam([wx + a * 1.0, base, wz + b * 1.0], [wx + a * 0.75, base + 2.5, wz + b * 0.75], 0.14, 0.14, c('woodDark')));
  solid.push(span(wx - 1.0, wx + 1.0, base + 2.5, base + 2.62, wz - 1.0, wz + 1.0, c('woodDark')), cyl(1.15, 1.15, 1.4, wx, base + 2.62, wz, tint('rust', rng, 0.03), 12),
    cyl(1.25, 0.1, 0.45, wx, base + 4.02, wz, c('roofRust'), 12), cyl(1.17, 1.17, 0.08, wx, base + 3.0, wz, c('steelDark'), 12, true), cyl(1.17, 1.17, 0.08, wx, base + 3.6, wz, c('steelDark'), 12, true),
    pipe([wx + 1.0, base + 2.9, wz + 0.6], [wx + 1.9, base + 2.5, wz + 1.5], 0.09, c('steelDark'), 5));
  for (let k = 0; k < 3; k++) solid.push(box(1.7, 0.2, 0.9, X(6.3), base + k * 0.2, Z(1.6) + (k % 2) * 0.06, c(k % 2 ? 'sleeper' : 'woodDark')));
  solid.push(cyl(1.2, 0.1, 0.8, X(7.9), base, Z(2.0), c('coal'), 8));

  // The gantry over all three roads: a lattice bridge with a signal head above each.
  const gxv = X(8.6);
  const ga = Z(3.5);
  const gb = Z(11.5);
  const gy = base + 4.3;
  const iron = c('steelDark');
  for (const z of [ga, gb]) solid.push(box(0.2, 4.9, 0.2, gxv, base, z, iron), box(0.5, 0.25, 0.5, gxv, base, z, c('concrete')));
  solid.push(beam([gxv, gy, ga], [gxv, gy, gb], 0.14, 0.12, iron), beam([gxv, gy + 0.6, ga], [gxv, gy + 0.6, gb], 0.14, 0.12, iron));
  for (let k = 0; k < 8; k++) {
    const za = ga + ((gb - ga) * k) / 8;
    const zb = ga + ((gb - ga) * (k + 1)) / 8;
    solid.push(beam([gxv, gy + (k % 2 ? 0.6 : 0), za], [gxv, gy + (k % 2 ? 0 : 0.6), zb], 0.06, 0.06, iron));
  }
  // Each head shows red or green; the near road's follows the shunter. Four little glow meshes.
  const lampGeo = (col, z) => [pane('+x', z, gy + 0.95, gxv + 0.14, 0.3, 0.3, c(col), 0.03)];
  roads.forEach((z) => solid.push(box(0.26, 1.1, 0.5, gxv, gy + 0.6, z, c('hazardBlack')), box(0.4, 0.08, 0.6, gxv + 0.1, gy + 1.7, z, c('hazardBlack'))));
  glow.push(...lampGeo('signalRed', roads[0]), ...lampGeo('signalRed', roads[1]));
  const red = meshOf([pane('+x', roads[2], gy + 1.25, gxv + 0.14, 0.3, 0.3, c('signalRed'), 0.03)], 'industrial-rail-red', { unlit: true });
  const green = meshOf([pane('+x', roads[2], gy + 0.8, gxv + 0.14, 0.3, 0.3, c('signalGreen'), 0.03)], 'industrial-rail-green', { unlit: true });

  // A yard lamp, the fence along the street, and what is lying about.
  solid.push(box(0.14, 5.2, 0.14, X(12.6), base, Z(12.3), iron), box(0.9, 0.12, 0.5, X(12.3), base + 5.2, Z(12.3), iron));
  glow.push(span(X(11.95), X(12.65), base + 5.14, base + 5.2, Z(12.12), Z(12.48), c('lit')));
  solid.push(...fence('x', X(0.5), X(11.6), Z(12.9), base, 1.3), ...drum(X(1.2), base, Z(12.2), c('drumRust')), ...drum(X(1.8), base, Z(12.4), c('drumBlue')),
    ...pallet(X(3.4), base, Z(12.1), 1, c('wood')));

  // --- The shunter and the hopper it is pushing, on the near road ---
  const train = new THREE.Group();
  train.name = 'industrial-rail-shunter';
  const loco = meshOf(shunter(), 'industrial-rail-loco');
  loco.position.x = 3.4 / 2 + 0.15;
  const pushed = meshOf(wagon('hopper', rng), 'industrial-rail-pushed');
  pushed.position.x = -(WAGON_L / 2 + 0.15);
  const lamps = meshOf([box(0.05, 0.22, 0.3, 1.72 + loco.position.x, 1.35, 0, c('lit')), box(0.05, 0.22, 0.3, -0.62 - 1.02 + loco.position.x, 1.5, 0, c('lit'))], 'industrial-rail-lamps', { unlit: true });
  train.add(loco, pushed, lamps);
  // The pair reaches WAGON_L + 0.15 behind the group's origin and 3.4 + 0.15 ahead of it.
  const reach = { back: WAGON_L + 0.2, fore: 3.4 + 0.2 };
  const run = { a: X(0.5) + reach.back, b: X(13.0) - reach.fore };
  let clock = rng.range(0, SHUNT.cycle);
  const update = (dt) => {
    clock += dt;
    const p = (clock / SHUNT.cycle) % 1;
    const leg = (1 - 2 * SHUNT.hold) / 2;
    const out = smooth(clamp01((p - SHUNT.hold) / leg));
    const back = smooth(clamp01((p - 2 * SHUNT.hold - leg) / leg));
    train.position.set(run.a + (run.b - run.a) * (out - back), rail, roads[2]);
    const moving = (p > SHUNT.hold && p < SHUNT.hold + leg) || p > 2 * SHUNT.hold + leg;
    green.visible = moving;
    red.visible = !moving;
  };
  update(0);

  return finish(block, 'industrial-railyard', {
    solid, glow, movers: [train], glowMovers: [lamps, red, green], statics: [red, green], update,
    anchors: {
      // World z of each road of track, and the span it runs. The near road is the working one.
      tracks: roads.map((z) => ({ z, x0: X(0.3), x1: X(13.2) })),
      shunter: { z: roads[2], x0: run.a - reach.back, x1: run.b + reach.fore, object: train },
      gantry: { x: gxv, z0: ga, z1: gb, clear: 4.3 },
    },
    extra: { signalLamps: [red, green] },
  });
}
