import * as THREE from 'three';
import { ROAD_W } from '../grid.js';
import { LOT_Y, beam, bollard, box, c, cyl, drum, glowOf, meshOf, pipe, span } from './industrial-kit.js';
import { createLofts, createMill, createTanks, createUnits } from './industrial-fillers.js';
import { RAIL_NEAR_Z, createFactory, createGasworks, createRailyard, createScrapyard } from './industrial-marks-a.js';
import { createBottling, createJumpLot, createSubstation, createWaterTower } from './industrial-marks-b.js';

// The Works: the metro's industrial yards and rail (hood id `industrial`), built to the contract in
// README.md. Brick, rust, galvanised sheet and hazard paint; chimneys and lattice against the sky.
//
//   industrial-kit.js       the toolbox: colours, round and lofted parts, lettering, yard furniture
//   industrial-fillers.js   the four ordinary-block looks
//   industrial-marks-a.js   factory, scrapyard, gasworks, rail yard
//   industrial-marks-b.js   dirt jump lot, water tower, bottling plant, substation
//   industrial.colors.js    every colour (the lead folds it into src/palette.js)
//
// docs/hoods/industrial.md says what each piece is for and what it costs.

/** The pavement's own height: a kit builds its lots 0.02 over it (city/roadside.js `LOT_Y`). */
const PAVE_Y = LOT_Y - 0.02;
const POLE_H = 5.6;
const POLE_IN = 0.38;            // off the +X kerb
const POLE_END = 1.7;            // in from each end of the block, clear of the corners riders wait on
const BLINK = 0.55;              // seconds a crossing lamp is lit
const GAUGE = 0.55;

/** A utility pole with a crossarm along x and three insulators. Answers where its wires hang. */
function pole(solid, x, z) {
  const y = PAVE_Y;
  solid.push(cyl(0.11, 0.08, POLE_H, x, y, z, c('pole'), 6), span(x - 0.6, x + 0.6, y + POLE_H - 0.5, y + POLE_H - 0.4, z - 0.05, z + 0.05, c('pole')),
    cyl(0.16, 0.14, 0.5, x, y + POLE_H - 1.5, z, c('steelLight'), 6));
  const heads = [-0.5, 0, 0.5].map((dx) => [x + dx, y + POLE_H - 0.28, z]);
  heads.forEach(([hx, hy, hz]) => solid.push(cyl(0.05, 0.04, 0.12, hx, hy - 0.12, hz, c('insulator'), 5)));
  return heads;
}

/** Three wires between two poles' heads, sagging. */
function wires(solid, a, b) {
  const sag = Math.min(0.7, Math.abs(b[0][2] - a[0][2]) * 0.05);
  a.forEach((p, k) => {
    const q = b[k];
    const mid = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2 - sag, (p[2] + q[2]) / 2];
    solid.push(pipe(p, mid, 0.018, c('wire'), 3), pipe(mid, q, 0.018, c('wire'), 3));
  });
}

/**
 * A level crossing over the street between `xa` and `xb` at `z`: two rails set in a timber deck,
 * a yellow bar each side, and a crossbuck with a pair of wig-wag lamps on each pavement.
 */
// The deck and its bars stay under the route band's plane (0.03, game/routeline.js `ROUTE_Y`), so
// the band paints across the timbers and only the rails stand through it.
function crossing(solid, lampsA, lampsB, xa, xb, z) {
  solid.push(span(xa + 0.05, xb - 0.05, 0.012, 0.022, z - 1.0, z + 1.0, c('sleeper')));
  for (const s of [-1, 1]) {
    solid.push(span(xa, xb, 0.022, 0.085, z + s * GAUGE - 0.05, z + s * GAUGE + 0.05, c('rail')),
      span(xa + 0.05, xb - 0.05, 0.012, 0.026, z + s * 1.3 - 0.1, z + s * 1.3 + 0.1, c('hazardYellow')));
  }
  // 0.43 in, not 0.4: the foot is 0.5 square, and at 0.4 its street face lay in the plane of the
  // water tower's fence, 0.15 in from the kerb.
  for (const [px, pz] of [[xa - 0.43, z + 1.7], [xb + 0.43, z - 1.7]]) {
    const y = PAVE_Y;
    solid.push(box(0.1, 2.9, 0.1, px, y, pz, c('steelLight')), box(0.5, 0.2, 0.5, px, y, pz, c('hazardBlack')),
      beam([px - 0.55, y + 2.3, pz + 0.08], [px + 0.55, y + 2.9, pz + 0.08], 0.04, 0.16, c('crossbuck')),
      beam([px - 0.55, y + 2.9, pz + 0.08], [px + 0.55, y + 2.3, pz + 0.08], 0.04, 0.16, c('crossbuck')),
      span(px - 0.5, px + 0.5, y + 1.75, y + 2.05, pz, pz + 0.1, c('hazardBlack')));
    lampsA.push(cyl(0.12, 0.12, 0.05, 0, -0.025, 0, c('signalRed'), 8).rotateX(Math.PI / 2).translate(px - 0.3, y + 1.9, pz + 0.12));
    lampsB.push(cyl(0.12, 0.12, 0.05, 0, -0.025, 0, c('signalRed'), 8).rotateX(Math.PI / 2).translate(px + 0.3, y + 1.9, pz + 0.12));
  }
}

/**
 * Street dressing for the hood: utility poles down the camera-side pavement of every block, wired
 * to each other and across the streets between blocks; hazard bollards and loose drums where no
 * set piece opens onto the kerb; and a level crossing on each street beside the rail yard, in line
 * with its working road. One lit mesh, two lamp meshes that take turns.
 *
 * Answers `{ group, update, glow }`. city/hoods/index.js reads the first two; `glow` is the
 * `[mesh, kind]` pairs for the bloom, for whoever wires it.
 */
export function dress({ blocks, rng }) {
  const solid = [];
  const lampsA = [];
  const lampsB = [];
  const isYard = (b) => b.kit?.slot === 'landmark' && HOOD.landmarks[b.kit.index % HOOD.landmarks.length].id === 'industrial-railyard';
  const ends = new Map();
  for (const b of blocks) {
    const { x0, x1, z0, z1, cz } = b.bounds;
    const px = x1 - POLE_IN;
    const a = pole(solid, px, z0 + POLE_END);
    const e = pole(solid, px, z1 - POLE_END);
    wires(solid, a, e);
    ends.set(b, { a, e });
    if (b.kit?.slot !== 'landmark') {
      if (rng.chance(0.5)) solid.push(...bollard(x1 - 0.3, PAVE_Y, cz - 0.9), ...bollard(x1 - 0.3, PAVE_Y, cz + 0.9));
      if (rng.chance(0.45)) {
        const dx = x0 + rng.range(2.5, 6);
        solid.push(...drum(dx, PAVE_Y, z1 - 0.45, c(rng.pick(['drumBlue', 'drumRed', 'drumRust']))), ...drum(dx + 0.62, PAVE_Y, z1 - 0.5, c(rng.pick(['drumBlue', 'drumRust']))),
          box(0.5, 0.5, 0.5, dx + 1.3, PAVE_Y, z1 - 0.45, c('wood')));
      }
    }
  }
  // Carry the wires over the street to the next block down the same line of poles.
  for (const b of blocks) {
    const next = blocks.filter((n) => n !== b && Math.abs(n.bounds.x1 - b.bounds.x1) < 0.6 && n.bounds.z0 > b.bounds.z1 && n.bounds.z0 - b.bounds.z1 < ROAD_W * 1.6)
      .sort((p, q) => p.bounds.z0 - q.bounds.z0)[0];
    if (next) wires(solid, ends.get(b).e, ends.get(next).a);
  }
  // Level crossings: beside the rail yard if the hood has one, else one street picked by the rng.
  const yards = blocks.filter(isYard);
  const sites = yards.length ? yards.map((b) => ({ b, z: b.bounds.z0 + RAIL_NEAR_Z, both: true }))
    : blocks.length ? [{ b: rng.pick(blocks), z: null, both: false }] : [];
  for (const { b, z, both } of sites) {
    const zt = z ?? b.bounds.cz;
    const right = blocks.filter((n) => n.bounds.x0 > b.bounds.x1 && Math.abs(n.bounds.z0 - b.bounds.z0) < 0.6).sort((p, q) => p.bounds.x0 - q.bounds.x0)[0];
    const left = blocks.filter((n) => n.bounds.x1 < b.bounds.x0 && Math.abs(n.bounds.z0 - b.bounds.z0) < 0.6).sort((p, q) => q.bounds.x1 - p.bounds.x1)[0];
    const far = (n, fallback) => (n && Math.abs(fallback - (n === right ? n.bounds.x0 : n.bounds.x1)) < ROAD_W ? (n === right ? n.bounds.x0 : n.bounds.x1) : fallback);
    crossing(solid, lampsA, lampsB, b.bounds.x1, far(right, b.bounds.x1 + ROAD_W), zt);
    if (both) crossing(solid, lampsA, lampsB, far(left, b.bounds.x0 - ROAD_W), b.bounds.x0, zt);
  }

  const group = new THREE.Group();
  group.name = 'industrial-dress';
  if (!solid.length) return { group };
  const shell = meshOf(solid, 'industrial-dress-solid');
  group.add(shell);
  const lamps = [lampsA, lampsB].filter((p) => p.length).map((parts, k) => meshOf(parts, `industrial-dress-lamps-${k}`, { unlit: true }));
  lamps.forEach((m) => group.add(m));
  let clock = 0;
  const update = (dt) => {
    clock += dt;
    const on = Math.floor(clock / BLINK) % 2;
    lamps.forEach((m, k) => { m.visible = k === on; });
  };
  update(0);
  return { group, update, glow: lamps.map((m) => [m, 'window']) };
}

export const HOOD = {
  id: 'industrial',
  label: 'The Works',
  fillers: [
    { id: 'industrial-mill', label: 'The Works: brick mill', create: createMill, glow: glowOf },
    { id: 'industrial-units', label: 'The Works: workshop units', create: createUnits, glow: glowOf },
    { id: 'industrial-tanks', label: 'The Works: tank farm', create: createTanks, glow: glowOf },
    { id: 'industrial-lofts', label: 'The Works: loft warehouses', create: createLofts, glow: glowOf },
  ],
  // In the order the city should spend its (up to four) landmark slots: the skyline first.
  landmarks: [
    { id: 'industrial-watertower', label: 'The Works: water tower', create: createWaterTower, glow: glowOf },
    { id: 'industrial-factory', label: 'The Works: factory', create: createFactory, glow: glowOf },
    { id: 'industrial-railyard', label: 'The Works: rail yard', create: createRailyard, glow: glowOf },
    { id: 'industrial-jumplot', label: 'The Works: dirt jump lot', create: createJumpLot, glow: glowOf },
    { id: 'industrial-scrapyard', label: 'The Works: scrapyard', create: createScrapyard, glow: glowOf },
    { id: 'industrial-gasworks', label: 'The Works: gasworks', create: createGasworks, glow: glowOf },
    { id: 'industrial-bottling', label: 'The Works: bottling plant', create: createBottling, glow: glowOf },
    { id: 'industrial-substation', label: 'The Works: substation', create: createSubstation, glow: glowOf },
  ],
  dress,
};

export const LANDMARKS = [...HOOD.fillers, ...HOOD.landmarks];

/**
 * Bench only: the street dressing on one block and the street beside it, so it can be looked at
 * (`/workshop/?model=industrial-street`). Not a piece the city places; `dress` is. The workshop
 * lists it because it lists any module's `LANDMARK`.
 */
function createStreetSample(block, rng) {
  const { x0, x1, z0, z1 } = block.bounds;
  const w = x1 - x0;
  const over = { bounds: { x0: x1 + ROAD_W, x1: x1 + ROAD_W + w, z0, z1, cx: block.bounds.cx + ROAD_W + w, cz: block.bounds.cz } };
  const built = dress({ blocks: [{ ...block, kit: null }, over], rng });
  return { group: built.group, update: built.update, glowMovers: built.glow?.map(([m]) => m) ?? [] };
}
export const LANDMARK = { id: 'industrial-street', label: 'The Works: street dressing (bench only)', create: createStreetSample, glow: glowOf };
