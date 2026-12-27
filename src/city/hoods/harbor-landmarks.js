import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { unlitMaterial } from '../../util/geo.js';
import { PAINT_Y } from '../roadside.js';
import {
  CONTAINER, CONTAINER_COLORS, Y, apron, assemble, ball, beam, bollard, box, c, container, cyl, darkWindow, drum,
  fishCrate, gull, hull, keep, litWindow, mover, pallets, prismX, prismY, prismZ, rock, rod, ropeCoil, signBoard, span,
  tint, torus, tube, turned, word, wordCols,
} from './harbor-parts.js';
import { boatOnStands, forklift, potStack } from './harbor-fillers.js';

// The harbor's set pieces: one whole block each (README.md is the contract; city/movietheater.js
// the template). Seven of them:
//
//   harbor-containers   a container yard, a lane through it and a straddle carrier trundling over the lane
//   harbor-crane        a ship-to-shore gantry: drive between its legs while the trolley works overhead
//   harbor-fishmarket   an open market hall under a giant crab that waves its claws
//   harbor-lighthouse   a red-and-white light on a rock mole, with a turning beam
//   harbor-drydock      a coaster on the blocks between dock walls, scaffolded, a welder at work
//   harbor-ferry        the ferry terminal: a copper-roofed hall, a clock tower that keeps time, a tug on the slip
//   harbor-ramp         a stunt yard: a run-up lane, loading ramps and a flatbed to launch off
//
// **Which way everything faces is settled by the camera** (only +X and +Z faces are seen), and
// anything tall stands toward −X −Z so it does not hide its own block.
//
// Each returns `{ group, update?, anchors, glowMeshes }`; `anchors` are world-space facts the
// gameplay can hang something on (a lane to drive, a ramp's lip), described in docs/hoods/harbor.md.

const half = (block) => ({ hx: (block.bounds.x1 - block.bounds.x0) / 2, hz: (block.bounds.z1 - block.bounds.z0) / 2 });
const world = (block, x, z) => ({ x: block.bounds.cx + x, z: block.bounds.cz + z });
export const markGlow = (b) => (b.glowMeshes ?? []).filter(Boolean).map((entry) => (Array.isArray(entry) ? entry : [entry, 'window']));

/** A pitched roof whose ridge runs along x: a wall-coloured gable solid and two overhanging slopes. */
function pitchedX(parts, a, b, z0, z1, y, g, wallCol, roofCol, over = 0.25, ridgeZ = (z0 + z1) / 2) {
  parts.push(prismX([[z0, y], [z1, y], [ridgeZ, y + g]], a, b, wallCol));
  const m = (a + b) / 2;
  const w = b - a + over * 2;
  const k0 = g / (ridgeZ - z0);
  const k1 = g / (z1 - ridgeZ);
  parts.push(beam([m, y - over * k0 + 0.07, z0 - over], [m, y + g + 0.09, ridgeZ], w, roofCol, 0.13));
  parts.push(beam([m, y - over * k1 + 0.07, z1 + over], [m, y + g + 0.09, ridgeZ], w, roofCol, 0.13));
}

/** A lamp on a pole: the pole in the solid mesh, the head in the glow. */
function yardLamp(parts, glow, x, z, h = 4.4, reach = 0.8, dir = [1, 0]) {
  parts.push(box(0.13, h, 0.13, x, Y, z, c('lampPost')));
  parts.push(beam([x, Y + h - 0.05, z], [x + dir[0] * reach, Y + h - 0.05, z + dir[1] * reach], 0.09, c('lampPost')));
  glow.push(box(0.34, 0.09, 0.34, x + dir[0] * reach, Y + h - 0.19, z + dir[1] * reach, c('lampWhite')));
}

// =================================================================================================
// The container yard and its straddle carrier
// =================================================================================================

const MARKS = ['OCEAN', 'HAUL', 'NORD', 'KELP', 'GULL', 'TIDE', 'ATLAS', 'PACIFIC', 'ROCKET'];
const YARD_LANE = 2.25;        // half the width of the lane through the yard
const CARRIER = { legX: 2.35, legZ: 1.95, top: 5.6, clear: 3.0 };

function straddleCarrier(rng) {
  const { legX, legZ, top, clear } = CARRIER;
  const y = Y;
  const body = c('carrier');
  const dark = c('carrierDark');
  const parts = [];
  for (const sz of [-1, 1]) {
    // A wheel beam down each side, four wheels under it, two legs up from it.
    parts.push(box(5.9, 0.42, 0.42, 0, y + 0.5, sz * legZ, body));
    for (const wx of [-2.3, -0.8, 0.8, 2.3]) parts.push(tube(0.44, 0.36, wx, y + 0.44, sz * legZ, 'z', dark, 10));
    for (const sx of [-1, 1]) parts.push(box(0.34, top - 0.9, 0.34, sx * legX, y + 0.9, sz * legZ, body));
    parts.push(box(5.4, 0.4, 0.4, 0, y + top - 0.2, sz * legZ, body));
    // Diagonal bracing in the side frame, above the load.
    parts.push(beam([-legX, y + 4.2, sz * legZ], [0, y + top - 0.3, sz * legZ], 0.16, body));
    parts.push(beam([legX, y + 4.2, sz * legZ], [0, y + top - 0.3, sz * legZ], 0.16, body));
  }
  for (const sx of [-1, 1]) parts.push(box(0.4, 0.4, legZ * 2, sx * legX, y + top - 0.2, 0, body));
  // The cab, up on the +X +Z corner where the camera sees its windows.
  parts.push(box(1.25, 1.15, 1.2, legX - 0.5, y + top + 0.2, legZ - 0.45, c('craneHouse')));
  parts.push(box(1.35, 0.1, 1.3, legX - 0.5, y + top + 1.35, legZ - 0.45, body));
  parts.push(span(legX - 1.05, legX + 0.05, y + top + 0.6, y + top + 1.15, legZ + 0.15, legZ + 0.18, c('cabGlass')));
  parts.push(span(legX + 0.125, legX + 0.155, y + top + 0.6, y + top + 1.15, legZ - 0.95, legZ + 0.05, c('cabGlass')));
  // Hazard stripes on the wheel beams' ends.
  for (const sz of [-1, 1]) for (const sx of [-1, 1]) parts.push(box(0.2, 0.44, 0.44, sx * 2.9, y + 0.49, sz * legZ, dark));
  // The spreader and the box it is carrying, held clear of anything driving under.
  const boxY = y + clear;
  parts.push(...container(0, boxY, 0, c(rng.pick(CONTAINER_COLORS)), { mark: rng.pick(MARKS) }));
  parts.push(box(5.0, 0.2, 1.9, 0, boxY + CONTAINER.h, 0, c('spreader')));
  for (const sx of [-1.9, 1.9]) for (const sz of [-0.7, 0.7]) {
    parts.push(rod([sx, boxY + CONTAINER.h + 0.2, sz], [sx, y + top - 0.4, sz], 0.035, c('craneRope'), 5));
  }
  const mesh = mover('harbor-carrier', parts);
  // The beacon on the cab roof and the work lamps under the top frame: one glow mesh riding the carrier.
  const beacon = mover('harbor-carrier-beacon', [box(0.22, 0.2, 0.22, legX - 0.5, y + top + 1.45, legZ - 0.45, c('beacon'))], { lit: true });
  const lamps = mover('harbor-carrier-lamps', [
    box(0.3, 0.08, 0.3, -legX + 0.5, y + top - 0.45, legZ, c('lampWhite')),
    box(0.3, 0.08, 0.3, legX - 0.5, y + top - 0.45, legZ, c('lampWhite')),
  ], { lit: true });
  mesh.add(beacon, lamps);
  return { mesh, beacon, lamps };
}

export function createHarborContainers(block, rng) {
  const { hx, hz } = half(block);
  const parts = [apron(hx, hz, c('yard'))];
  const glow = [];
  const { len, h, w } = CONTAINER;
  // The lane runs along the block's +Z side, in front of everything, so it and whatever is driving
  // it are never behind a stack. The stacks stand behind it in ranks that climb toward the back:
  // an amphitheatre of boxes, each rank showing its top storeys over the one in front.
  const laneZ = hz - 0.95 - YARD_LANE;
  const xs = [-(len / 2 + 0.15), len / 2 + 0.15];
  const ranks = [];
  for (let z = laneZ - YARD_LANE - 0.4 - w / 2, i = 0; z - w / 2 > -hz + 0.3 && i < 3; z -= w + 0.14, i++) ranks.push(z);
  const heights = ranks.map((_, i) => xs.map(() => rng.int(i + 1, i + 2)));
  // No two neighbours in a rank the same height, or it reads as one long wall.
  heights.forEach((row, i) => { if (row[0] === row[1]) row[rng.int(0, 1)] += row[0] > i + 1 ? -1 : 1; });
  ranks.forEach((z, r) => {
    xs.forEach((x, s) => {
      const hidden = r > 0 ? heights[r - 1][s] : 0;        // storeys the rank in front stands over
      for (let i = 0; i < heights[r][s]; i++) {
        const seen = i >= hidden;
        const mark = seen && rng.chance(0.5) ? rng.pick(MARKS) : null;
        parts.push(...container(x + (i ? rng.jitter(0.06) : 0), Y + i * h, z, tint(rng.pick(CONTAINER_COLORS), rng, 0.03),
          { mark, ribs: seen, doors: s === 1 }));
      }
    });
  });

  // The lane: yellow edges, hazard hatching at both mouths, its number on the tarmac.
  for (const s of [-1, 1]) parts.push(span(-hx + 0.3, hx - 0.3, Y, PAINT_Y, laneZ + s * YARD_LANE - 0.07, laneZ + s * YARD_LANE + 0.07, c('linePaint')));
  for (const ex of [-hx + 0.9, hx - 0.9]) {
    for (let i = -3; i <= 3; i++) {
      const z = laneZ + i * 0.6;
      parts.push(turned(span(ex - 0.09, ex + 0.09, Y, PAINT_Y, z - 0.38, z + 0.38, c('linePaint')), 0.6, ex, z));
    }
  }
  parts.push(...word(`LANE ${rng.int(2, 9)}`, 0, 0, 0, 'z', c('lineWhite'), 0.22, 0.012).map((g) => { g.rotateX(-Math.PI / 2); g.translate(0, Y, laneZ); return g; }));

  // The floodlight mast in the back corner, over the tallest stack.
  const mx = -hx + 0.75;
  const mz = -hz + 0.75;
  const mastH = Math.max(...heights.flat()) * h + 3.0;
  parts.push(cyl(0.1, 0.16, mastH, mx, Y, mz, c('mast'), 8));
  parts.push(box(1.9, 0.5, 0.1, mx + 0.5, Y + mastH - 0.2, mz + 0.1, c('carrierDark')));
  for (let i = 0; i < 4; i++) glow.push(box(0.34, 0.34, 0.06, mx - 0.2 + i * 0.47, Y + mastH - 0.12, mz + 0.18, c('lampWhite')));
  // Bollards with yellow caps at the lane mouths, on the kerb side.
  for (const bx of [-hx + 0.7, hx - 0.7]) parts.push(...bollard(bx, hz - 0.55, Y, c('bollardCap')));
  parts.push(...drum(-hx + 1.6, hz - 0.6, c('drumBlue')), ...drum(-hx + 2.3, hz - 0.55, c('drumRust')));

  const built = assemble(block, 'harbor-containers', parts, glow);
  const carrier = straddleCarrier(rng);
  const { cx, cz } = block.bounds;
  const reach = hx - 0.45 - 2.95;       // how far the carrier's middle travels either way
  built.group.add(carrier.mesh);
  let t = rng.range(0, 20);
  const update = (dt) => {
    t += dt;
    // Out and back with a pause at each end: a sine pushed past its limits and clamped.
    const s = THREE.MathUtils.clamp(1.35 * Math.sin(t * 0.33), -1, 1);
    carrier.mesh.position.set(cx + reach * s, 0, cz + laneZ);
    carrier.beacon.visible = Math.floor(t * 2.5) % 2 === 0;
  };
  update(0);
  return {
    ...built,
    carrier: carrier.mesh,
    update,
    glowMeshes: [built.glow, [carrier.beacon, 'siren'], carrier.lamps],
    anchors: {
      // A straight through the block along x, and the gantry that rolls along it.
      lane: { x0: block.bounds.x0, x1: block.bounds.x1, z: cz + laneZ, w: YARD_LANE * 2, along: 'x' },
      carrier: { object: carrier.mesh, legGap: CARRIER.legZ * 2 - 0.34, clear: CARRIER.clear, halfLen: 2.95 },
    },
  };
}

// =================================================================================================
// The ship-to-shore gantry crane
// =================================================================================================

const CRANE = {
  land: -4.5, sea: 1.1,          // the two leg rows (x): the lane runs between them
  legZ: 3.6,                     // legs at ±this, wide enough for a box to pass between
  portal: 4.3,                   // underside of the portal beams over the lane
  girder: 8.9,                   // underside of the boom
  apex: 12.6,
};

export function createHarborCrane(block, rng) {
  const { hx, hz } = half(block);
  const { land, sea, legZ, portal, girder, apex } = CRANE;
  const parts = [apron(hx, hz, c('quay'))];
  const glow = [];
  const red = tint('craneRed', rng, 0.02);
  const dark = c('craneDark');
  const gy = Y + girder;

  // Crane rails let into the quay, and the lane's paint between them.
  for (const rx of [land, sea]) {
    for (const s of [-0.12, 0.12]) parts.push(span(rx + s - 0.05, rx + s + 0.05, Y, PAINT_Y, -hz + 0.3, hz - 0.3, c('railSteel')));
  }
  const laneX = (land + sea) / 2;
  for (const s of [-1, 1]) parts.push(span(laneX + s * 1.9 - 0.06, laneX + s * 1.9 + 0.06, Y, PAINT_Y, -hz + 0.3, hz - 0.3, c('linePaint')));

  for (const rx of [land, sea]) {
    for (const sz of [-1, 1]) {
      // The bogie, the leg, and a hazard-striped foot.
      parts.push(box(0.8, 0.55, 1.9, rx, Y + 0.05, sz * legZ, c('carrierDark')));
      parts.push(box(0.55, girder - 0.6, 0.55, rx, Y + 0.6, sz * legZ, red));
      parts.push(box(0.6, 0.5, 0.6, rx, Y + 0.6, sz * legZ, c('linePaint')));
    }
    // The sill beam along the rail, low, and a tie at the top.
    parts.push(span(rx - 0.22, rx + 0.22, Y + 1.15, Y + 1.6, -legZ, legZ, red));
    parts.push(span(rx - 0.2, rx + 0.2, gy - 0.5, gy, -legZ, legZ, red));
    // K-bracing in the leg plane above the sill.
    parts.push(beam([rx, Y + 1.6, -legZ], [rx, Y + portal + 0.2, 0], 0.2, dark));
    parts.push(beam([rx, Y + 1.6, legZ], [rx, Y + portal + 0.2, 0], 0.2, dark));
    parts.push(span(rx - 0.18, rx + 0.18, Y + portal, Y + portal + 0.4, -legZ, legZ, red));
  }
  for (const sz of [-1, 1]) {
    // Portal beams over the lane, and a diagonal up to the boom.
    parts.push(span(land, sea, Y + portal, Y + portal + 0.45, sz * legZ - 0.2, sz * legZ + 0.2, red));
    parts.push(beam([land, Y + portal + 0.45, sz * legZ], [sea, gy - 0.3, sz * legZ], 0.22, dark));
    parts.push(span(land, sea, gy - 0.45, gy, sz * legZ - 0.2, sz * legZ + 0.2, red));
  }

  // The boom: twin box girders the trolley runs between, from the back reach to the tip.
  const x0 = -hx + 0.35;
  const x1 = hx - 0.3;
  for (const sz of [-1, 1]) {
    parts.push(span(x0, x1, gy, gy + 0.7, sz * 0.95 - 0.2, sz * 0.95 + 0.2, red));
    parts.push(span(x0, x1, gy - 0.02, gy + 0.03, sz * 0.95 - 0.26, sz * 0.95 + 0.26, dark));
  }
  for (let x = x0 + 0.2; x <= x1; x += 1.55) parts.push(span(x - 0.1, x + 0.1, gy + 0.42, gy + 0.64, -0.75, 0.75, dark));
  // Cross girders carrying the boom on the leg frames.
  for (const rx of [land, sea]) parts.push(span(rx - 0.25, rx + 0.25, gy - 0.02, gy + 0.5, -legZ, legZ, red));
  // The A-frame over the seaward legs, and the stays down to the boom tip and the back reach.
  const ay = Y + apex;
  for (const sz of [-1, 1]) {
    parts.push(beam([sea - 0.9, gy + 0.7, sz * 0.95], [sea, ay, sz * 0.5], 0.3, red));
    parts.push(beam([sea + 0.9, gy + 0.7, sz * 0.95], [sea, ay, sz * 0.5], 0.3, red));
    parts.push(beam([sea, ay - 0.1, sz * 0.5], [x1 - 0.4, gy + 0.7, sz * 0.95], 0.14, dark));
    parts.push(beam([sea, ay - 0.1, sz * 0.5], [(sea + x1) / 2, gy + 0.7, sz * 0.95], 0.1, dark));
    parts.push(beam([sea, ay - 0.1, sz * 0.5], [x0 + 0.5, gy + 0.7, sz * 0.95], 0.14, dark));
  }
  parts.push(box(0.5, 0.35, 1.5, sea, ay - 0.15, 0, red));
  // The machinery house on the back reach.
  const hx0 = x0 + 0.1;
  const hx1 = land + 1.4;
  parts.push(span(hx0, hx1, gy + 0.7, gy + 2.5, -1.5, 1.5, c('craneHouse')));
  parts.push(span(hx0 - 0.1, hx1 + 0.1, gy + 2.5, gy + 2.66, -1.6, 1.6, dark));
  parts.push(span(hx0, hx1, gy + 0.7, gy + 1.05, 1.5, 1.53, red));
  for (let wx = hx0 + 0.6; wx < hx1 - 0.3; wx += 0.95) litWindow(parts, glow, wx, gy + 1.45, 1.5, 0.5, 0.5, 'z', dark, c('warm'));
  parts.push(...word('NO 7', hx1, gy + 1.6, 0, 'x', dark, 0.22, 0.04));
  // Stairs up the landward leg: a zig-zag of flights, which is what gives the thing its scale.
  for (let i = 0; i < 4; i++) {
    const ya = Y + 1.6 + i * 1.75;
    const za = i % 2 ? legZ - 0.5 : -legZ + 0.5;
    parts.push(beam([land - 0.5, ya, -za], [land - 0.5, ya + 1.75, za], 0.5, c('mast'), 0.07));
  }
  // Aircraft warning lamps and the floodlights under the boom.
  const lamps = [
    box(0.26, 0.26, 0.26, sea, ay + 0.2, 0, c('warnRed')),
    box(0.22, 0.22, 0.22, x1 - 0.2, gy + 0.8, 0.95, c('warnRed')),
    box(0.22, 0.22, 0.22, x0 + 0.2, gy + 2.75, 0, c('warnRed')),
  ];
  for (const fx of [sea + 1.4, sea + 3.4, laneX]) {
    for (const sz of [-1, 1]) glow.push(box(0.4, 0.1, 0.3, fx, gy - 0.12, sz * 1.3, c('lampWhite')));
  }

  // --- The stacks the crane is working, on the seaward side ---
  const { len, h, w } = CONTAINER;
  const colA = sea + 0.4 + w / 2 + 0.55;          // nearer the legs: two high
  const colB = colA + w + 0.1;                    // on the kerb: one high, the working column
  const pile = (x, n) => {
    for (let i = 0; i < n; i++) parts.push(...container(x, Y + i * h, 0, tint(rng.pick(CONTAINER_COLORS), rng, 0.03), { along: 'z', mark: null }));
  };
  const nA = 2;
  const nB = 1;
  pile(colA, nA);
  pile(colB, nB);
  // A tractor unit waiting at the landward leg, and the quay's furniture.
  parts.push(box(1.5, 1.5, 1.7, land + 1.0, Y + 0.45, hz - 2.0, c(rng.pick(['boxBlue', 'boxGreen', 'boxOrange']))));
  parts.push(box(1.6, 0.35, 3.4, land + 1.0, Y + 0.45, hz - 3.0, c('trailerUnder')));
  parts.push(span(land + 0.3, land + 1.7, Y + 1.25, Y + 1.8, hz - 1.15, hz - 1.12, c('cabGlass')));
  for (const wz of [hz - 1.7, hz - 3.6, hz - 4.4]) parts.push(tube(0.42, 1.75, land + 1.0, Y + 0.42, wz, 'x', c('tyre'), 10));
  for (let z = -hz + 1.2; z < hz; z += 2.7) parts.push(...bollard(hx - 0.6, z));
  parts.push(...ropeCoil(hx - 1.2, hz - 1.1), ...gull(hx - 0.6, Y + 0.66, -hz + 1.2, 0.8));

  const built = assemble(block, 'harbor-crane', parts, glow);
  const { cx, cz } = block.bounds;
  const lampMesh = mover('harbor-crane-warning', lamps, { lit: true });
  lampMesh.position.set(cx, 0, cz);
  built.group.add(lampMesh);

  // --- What moves: the trolley, the hoist ropes, and the spreader with its box ---
  const trolleyY = gy - 0.3;
  const trolley = mover('harbor-crane-trolley', [
    box(1.9, 0.3, 2.3, 0, 0, 0, dark),
    box(0.5, 0.42, 0.5, -0.6, 0.3, -0.95, c('carrierDark')),
    box(0.5, 0.42, 0.5, 0.6, 0.3, 0.95, c('carrierDark')),
    // The driver's cab, slung under the trolley on the camera's side.
    box(1.1, 1.15, 1.0, 0.1, -1.2, 1.75, c('craneHouse')),
    box(0.2, 0.3, 0.2, 0.1, -0.1, 1.75, dark),
    box(1.2, 0.08, 1.1, 0.1, -0.06, 1.75, dark),
  ]);
  const cabGlass = mover('harbor-crane-cab', [
    span(-0.35, 0.55, -1.0, -0.4, 2.25, 2.28, c('warm')),
    span(0.65, 0.68, -1.0, -0.4, 1.35, 2.15, c('warm')),
  ], { lit: true });
  trolley.add(cabGlass);
  const loadParts = [
    box(1.9, 0.22, 5.0, 0, 0, 0, c('spreader')),
    ...container(0, -CONTAINER.h, 0, c(rng.pick(CONTAINER_COLORS)), { along: 'z', mark: null }),
  ];
  const load = mover('harbor-crane-load', loadParts);
  // Ropes: unit-long, hanging down from their own origin, stretched by scale to the spreader.
  const ropes = mover('harbor-crane-ropes', [-1.9, 1.9].flatMap((rz) => [-0.6, 0.6].map((rx) => rod([rx, 0, rz], [rx, -1, rz], 0.04, c('craneRope'), 5))));
  built.group.add(trolley, load, ropes);

  // The cycle: down on the working column, up, in over the lane, down to a truck's height, and back.
  const high = Y + Math.max(nA, nB) * h + 0.5 + h;       // the spreader's height when travelling
  const atStack = Y + nB * h + h;
  const atLane = Y + 3.4 + h;                            // the box's underside stays 3.4 over the lane
  const KEYS = [
    [0.0, colB, atStack], [1.4, colB, atStack], [4.0, colB, high], [8.5, laneX, high], [11.0, laneX, atLane],
    [12.6, laneX, atLane], [15.0, laneX, high], [19.5, colB, high], [22.0, colB, atStack],
  ];
  const PERIOD = KEYS[KEYS.length - 1][0];
  const ease = (u) => u * u * (3 - 2 * u);
  let t = rng.range(0, PERIOD);
  const state = { x: colB, y: atStack };
  const update = (dt) => {
    t = (t + dt) % PERIOD;
    let i = 0;
    while (i < KEYS.length - 2 && KEYS[i + 1][0] <= t) i++;
    const [t0, xa, ya] = KEYS[i];
    const [t1, xb, yb] = KEYS[i + 1];
    const u = ease(THREE.MathUtils.clamp((t - t0) / (t1 - t0), 0, 1));
    state.x = xa + (xb - xa) * u;
    state.y = ya + (yb - ya) * u;
    trolley.position.set(cx + state.x, trolleyY, cz);
    load.position.set(cx + state.x, state.y, cz);
    ropes.position.set(cx + state.x, trolleyY, cz);
    ropes.scale.y = Math.max(0.05, trolleyY - state.y - 0.1);
    lampMesh.visible = Math.floor(t * 1.2) % 2 === 0;
  };
  update(0);
  return {
    ...built,
    update,
    trolley,
    load,
    glowMeshes: [built.glow, [lampMesh, 'siren'], cabGlass],
    anchors: {
      // Drive between the leg rows, along z, under the portal beams.
      gate: { ...world(block, laneX, 0), w: sea - land - 0.55, clear: portal, along: 'z', z0: block.bounds.z0, z1: block.bounds.z1 },
      // The box on the hook: where it is, and the lowest its underside comes over the lane.
      load: { object: load, laneClear: 3.4, state },
    },
  };
}

// =================================================================================================
// The fish market and its crab
// =================================================================================================

function crabClaw(side) {
  // Built at its shoulder, reaching forward (+z) and out (side·x), the pincer open.
  const red = c('crab');
  const dark = c('crabDark');
  const s = side;
  return [
    rod([0, 0, 0], [s * 0.75, 0.55, 0.75], 0.2, dark, 7),
    rod([s * 0.75, 0.55, 0.75], [s * 0.95, 1.25, 1.35], 0.24, red, 7),
    ball(0.62, s * 1.0, 1.55, 1.6, red, { sx: 0.85, sy: 1.0, sz: 1.15, detail: 1 }),
    // The two fingers of the pincer, the upper one long and the lower short, gaping.
    hull([[s * 0.75, 1.9, 1.7], [s * 1.3, 1.9, 1.7], [s * 1.0, 1.75, 2.1], [s * 1.0, 2.2, 1.55], [s * 1.05, 2.95, 2.25]], red),
    hull([[s * 0.8, 1.35, 2.0], [s * 1.25, 1.35, 2.0], [s * 1.0, 1.6, 2.1], [s * 1.0, 1.15, 1.8], [s * 1.0, 1.85, 2.75]], dark),
  ];
}

export function createHarborFishMarket(block, rng) {
  const { hx, hz } = half(block);
  const parts = [apron(hx, hz, c('quay'))];
  const glow = [];
  const a = -hx + 1.0;
  const b = hx - 1.0;
  const z0 = -hz + 1.0;
  const z1 = hz - 3.0;                  // the open front; the pavement in front is the market's forecourt
  const eave = Y + 3.2;
  const post = c('marketPost');
  // The two closed walls (the ones the camera never sees the outside of), and the wet floor.
  parts.push(span(a, b, Y, eave, z0, z0 + 0.25, post));
  parts.push(span(a, a + 0.25, Y, eave, z0, z1, post));
  parts.push(span(a, b, Y, Y + 0.05, z0, z1, c('concreteDark')));
  // Cast-iron posts along the two open sides, with brackets.
  const postsX = [a + 0.15, a + (b - a) / 3, a + (2 * (b - a)) / 3, b - 0.16];
  for (const px of postsX) {
    parts.push(box(0.26, 3.2, 0.26, px, Y, z1 - 0.16, post));
    parts.push(beam([px, eave - 0.9, z1 - 0.16], [px + (px > 0 ? -0.7 : 0.7), eave - 0.05, z1 - 0.16], 0.1, post));
  }
  for (const pz of [z0 + (z1 - z0) / 3, z0 + (2 * (z1 - z0)) / 3]) parts.push(box(0.26, 3.2, 0.26, b - 0.16, Y, pz, post));
  // The roof: a green tin pitch with standing seams and a long lantern on the ridge.
  const ridgeZ = (z0 + z1) / 2 - 0.4;
  const g = 2.0;
  const OVER = 0.3;
  const roofCol = tint('marketRoof', rng, 0.02);
  pitchedX(parts, a, b, z0, z1, eave, g, c('marketFascia'), roofCol, OVER, ridgeZ);
  for (let x = a - 0.2; x <= b + 0.25; x += 1.18) {
    const k = g / (z1 - ridgeZ);
    parts.push(beam([x, eave - OVER * k + 0.17, z1 + OVER], [x, eave + g + 0.19, ridgeZ], 0.1, c('marketRoofDark'), 0.1));
  }

  // The fascia along the street eave, and the market's name in bulbs.
  // The market's name in bulbs on a board standing on the street eave (under the eave it was in the
  // roof's own shadow and behind its overhang: unreadable from this camera).
  const text = 'FISH MARKET';
  const px = Math.min(0.17, (b - a - 1.6) / wordCols(text));
  const fy = eave + 0.18;
  const fw = wordCols(text) * px + 0.6;
  parts.push(span(-fw / 2, fw / 2, fy, fy + 5 * px + 0.4, z1 + OVER - 0.1, z1 + OVER + 0.04, c('marketFascia')));
  for (const s of [-fw / 2 + 0.3, 0, fw / 2 - 0.3]) parts.push(beam([s, fy + 0.6, z1 + OVER - 0.1], [s, fy + 0.25, z1 + OVER - 1.1], 0.08, c('marketFascia')));
  glow.push(...word(text, 0, fy + 0.2 + 2.5 * px, z1 + OVER + 0.04, 'z', c('signGold'), px, 0.05));
  // Lamps hanging under the eave along both open sides.
  for (let x = a + 1.0; x < b; x += 2.3) {
    parts.push(rod([x, eave, z1 - 0.8], [x, eave - 0.55, z1 - 0.8], 0.025, c('lampPost'), 4));
    glow.push(cyl(0.2, 0.08, 0.2, x, eave - 0.75, z1 - 0.8, c('warm'), 8));
  }

  // --- The stalls: ice tables down the front, each with its catch laid out ---
  const stallX = [a + 2.0, (a + b) / 2, b - 2.2];
  const fishCols = ['fishSilver', 'fishSilver', 'fishOrange', 'fishRed'];
  for (const sx of stallX) {
    const sz = z1 - 1.5;
    parts.push(box(2.5, 0.8, 1.1, sx, Y + 0.05, sz, c('stallCloth')));
    parts.push(box(2.6, 0.06, 1.2, sx, Y + 0.85, sz, c('marketPost')));
    parts.push(beam([sx, Y + 0.95, sz - 0.5], [sx, Y + 1.25, sz + 0.5], 2.4, c('ice'), 0.12));
    const col = rng.pick(fishCols);
    for (let i = 0; i < 5; i++) {
      for (let r = 0; r < 2; r++) {
        parts.push(box(0.14, 0.09, 0.42, sx - 0.9 + i * 0.45, Y + 1.12 + (r ? 0.15 : 0.0), sz - 0.22 + r * 0.5, c(r ? col : rng.pick(fishCols))));
      }
    }
    // The stallholder's scale.
    parts.push(box(0.3, 0.36, 0.3, sx + 1.13, Y + 0.91, sz - 0.2, c('scale')));
  }
  // Crates stacked by the +X side, and a heap of ice shovelled against the corner post.
  const crateCols = ['crateBlue', 'crateYellow', 'crateOrange', 'crateGreen'];
  const crates = [];
  for (let i = 0; i < 4; i++) {
    const cz0 = z0 + 1.3 + i * 0.95;
    const n = rng.int(2, 5);
    for (let k = 0; k < n; k++) {
      parts.push(...fishCrate(b - 1.2, Y + 0.05 + k * 0.34, cz0, c(rng.pick(crateCols)), k === n - 1 ? c('ice') : null).map((geo) => turned(geo, Math.PI / 2, b - 1.2, cz0)));
    }
    crates.push(world(block, b - 1.2, cz0));
  }
  for (let i = 0; i < 5; i++) parts.push(ball(rng.range(0.3, 0.5), b - 0.9 + rng.jitter(0.5), Y + 0.15, z1 + 0.5 + rng.jitter(0.35), c('ice'), { sy: 0.7, detail: 1 }));
  // A striped awning down the +X side.
  const stripes = Math.round((z1 - z0 - 0.6) / 0.55);
  const sw = (z1 - z0 - 0.6) / stripes;
  for (let i = 0; i < stripes; i++) {
    const sz = z0 + 0.3 + (i + 0.5) * sw;
    parts.push(beam([b + 0.45, eave - 0.5, sz], [b + 1.25, eave - 1.0, sz], 0.05, c(i % 2 ? 'awningRed' : 'awningCream'), sw));
  }
  // Out front: pots, a handcart of crates, bollards.
  parts.push(...potStack(a + 0.6, hz - 1.4, rng));
  parts.push(box(1.5, 0.1, 0.9, 2.0, Y + 0.55, hz - 1.5, c('pallet')));
  parts.push(tube(0.3, 1.0, 1.7, Y + 0.3, hz - 1.5, 'z', c('tyre'), 8));
  parts.push(beam([2.75, Y + 0.6, hz - 1.5], [3.5, Y + 0.95, hz - 1.5], 0.07, c('post')));
  parts.push(...fishCrate(1.55, Y + 0.65, hz - 1.5, c('crateBlue'), c('ice')), ...fishCrate(2.42, Y + 0.65, hz - 1.45, c('crateOrange'), c('fishSilver')));
  for (const bx of [-hx + 0.7, -2.2, 4.4, hx - 0.7]) parts.push(...bollard(bx, hz - 0.6));
  parts.push(...gull(a + 0.3, eave + 0.08, z1 + 0.35, 0.4));

  // --- The crab: on the ridge, turned to face the camera's corner ---
  const crabX = 0.4;
  const crabZ = ridgeZ + 0.3;
  const crabY = eave + g + 1.15;
  const yaw = Math.PI / 4;
  const crab = [];
  const red = c('crab');
  crab.push(ball(1.55, 0, 0, 0, red, { sx: 1.3, sy: 0.55, sz: 0.95 }));
  crab.push(ball(1.3, 0, -0.22, 0.05, c('crabBelly'), { sx: 1.25, sy: 0.4, sz: 0.9 }));
  for (const s of [-1, 1]) {
    // Eyes on stalks.
    crab.push(rod([s * 0.42, 0.5, 1.0], [s * 0.5, 1.2, 1.3], 0.09, c('crabDark'), 6));
    crab.push(ball(0.24, s * 0.5, 1.32, 1.34, c('crabEyeWhite'), { detail: 1 }));
    crab.push(ball(0.13, s * 0.52, 1.36, 1.5, c('crabEye'), { detail: 1 }));
    // Four walking legs a side: out and up to a knee, then down onto the roof.
    for (let i = 0; i < 4; i++) {
      const az = 0.7 - i * 0.55;
      const knee = [s * (2.5 + (i % 2) * 0.2), 0.75, az * 1.5 - 0.1];
      const foot = [s * (3.2 - i * 0.12), -1.05, az * 2.0 - 0.25];
      crab.push(rod([s * 1.6, 0, az], knee, 0.17, red, 6));
      crab.push(rod(knee, foot, 0.12, c('crabDark'), 6));
    }
  }
  for (const geo of crab) { geo.rotateY(yaw); geo.translate(crabX, crabY, crabZ); }
  parts.push(...crab);
  // A stand under it so it is clearly ON the roof rather than hovering.
  parts.push(box(1.4, 1.0, 1.4, crabX, eave + g - 0.35, crabZ, c('marketFascia')));

  const built = assemble(block, 'harbor-fishmarket', parts, glow);
  const { cx, cz } = block.bounds;
  const claws = [-1, 1].map((s) => {
    const mesh = mover(`harbor-crab-claw-${s < 0 ? 'l' : 'r'}`, crabClaw(s).map((geo) => geo.scale(1.3, 1.3, 1.3)));
    // The shoulder, on the crab's front corner, in world space.
    const local = new THREE.Vector3(s * 1.55, 0.1, 0.75).applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
    mesh.position.set(cx + crabX + local.x, crabY + local.y, cz + crabZ + local.z);
    mesh.rotation.order = 'YXZ';
    mesh.rotation.y = yaw;
    built.group.add(mesh);
    return mesh;
  });
  let t = rng.range(0, 10);
  const update = (dt) => {
    t += dt;
    // A slow wave, the two claws out of step, with a quick double snap every few seconds.
    claws.forEach((mesh, i) => {
      const snap = Math.max(0, Math.sin(t * 9 + i * 2)) * (Math.sin(t * 0.7 + i * 1.7) > 0.8 ? 0.16 : 0);
      mesh.rotation.x = -0.12 + Math.sin(t * 1.1 + i * Math.PI) * 0.2 - snap;
      mesh.rotation.z = (i ? -1 : 1) * (0.08 + Math.sin(t * 0.8 + i) * 0.14);
    });
  };
  update(0);
  return {
    ...built,
    claws,
    update,
    glowMeshes: [built.glow],
    anchors: {
      // The hall is open on +X and +Z; these are the crate stacks along its +X side and the stalls.
      crates,
      stalls: stallX.map((sx) => world(block, sx, z1 - 1.5)),
      crab: { ...world(block, crabX, crabZ), y: crabY },
    },
  };
}

// =================================================================================================
// The lighthouse on its mole
// =================================================================================================

export function createHarborLighthouse(block, rng) {
  const { hx, hz } = half(block);
  const parts = [];
  const glow = [];
  const tx = -1.3;
  const tz = -1.3;
  // The mole: a heap of armour stone round a masonry drum.
  const rockCols = ['rock', 'rock', 'rockDark', 'rockPale'];
  const clampX = (v, r) => THREE.MathUtils.clamp(v, -hx + r * 0.9 + 0.2, hx - r * 0.9 - 0.2);
  const clampZ = (v, r) => THREE.MathUtils.clamp(v, -hz + r * 0.9 + 0.2, hz - r * 0.9 - 0.2);
  const keepOut = (x, z) => x > 0.6 && z > 0.2;       // the cottage's yard, on the camera's corner
  for (let i = 0; i < 30; i++) {
    const ang = rng.range(0, Math.PI * 2);
    const d = rng.range(2.4, 7.2);
    const r = rng.range(0.7, 1.7) * (d > 5 ? 0.8 : 1);
    const x = clampX(tx + Math.cos(ang) * d, r);
    const z = clampZ(tz + Math.sin(ang) * d, r);
    if (keepOut(x, z)) continue;
    parts.push(rock(r, x, Y - 0.05, z, rng, tint(rng.pick(rockCols), rng, 0.04), rng.range(0.55, 0.95)));
  }
  // A ring of bigger blocks hard against the drum, so it stands in rock and not on a lawn of it.
  for (let i = 0; i < 9; i++) {
    const ang = (i / 9) * Math.PI * 2 + rng.range(-0.2, 0.2);
    const x = tx + Math.cos(ang) * 2.9;
    const z = tz + Math.sin(ang) * 2.9;
    if (keepOut(x, z)) continue;
    parts.push(rock(rng.range(1.2, 1.7), x, Y - 0.05, z, rng, tint(rng.pick(rockCols), rng, 0.04), rng.range(0.8, 1.1)));
  }
  parts.push(cyl(2.35, 2.6, 1.3, tx, Y, tz, c('rockPale'), 16));
  parts.push(cyl(2.45, 2.45, 0.16, tx, Y + 1.3, tz, c('stone'), 16));

  // The tower: five bands, red and white, tapering.
  const base = Y + 1.46;
  const bands = 5;
  const bandH = 1.42;
  const r0 = 1.75;
  const r1 = 1.08;
  const rAt = (y) => r0 + (r1 - r0) * ((y - base) / (bands * bandH));
  for (let i = 0; i < bands; i++) {
    const ya = base + i * bandH;
    parts.push(cyl(rAt(ya + bandH), rAt(ya), bandH, tx, ya, tz, c(i % 2 ? 'lightWhite' : 'lightRed'), 18));
  }
  const gy = base + bands * bandH;
  // The gallery: a deck on corbels, a rail round it.
  parts.push(cyl(1.25, r1, 0.3, tx, gy - 0.3, tz, c('lightIron'), 18));
  parts.push(cyl(1.62, 1.62, 0.14, tx, gy, tz, c('lightIron'), 18));
  for (let i = 0; i < 12; i++) {
    const ang = (i / 12) * Math.PI * 2;
    parts.push(box(0.06, 0.6, 0.06, tx + Math.cos(ang) * 1.52, gy + 0.14, tz + Math.sin(ang) * 1.52, c('lightIron')));
  }
  parts.push(torus(1.52, 0.045, tx, gy + 0.74, tz, 'y', c('lightIron'), 18));
  // The lantern: a lit glass drum behind iron glazing bars, under a domed cap.
  const ly = gy + 0.14;
  parts.push(cyl(0.98, 0.98, 0.3, tx, ly, tz, c('lightWhite'), 14));
  const lantern = cyl(0.9, 0.9, 1.25, tx, ly + 0.3, tz, c('lampWhite'), 14);
  for (let i = 0; i < 8; i++) {
    const ang = (i / 8) * Math.PI * 2 + Math.PI / 8;
    parts.push(box(0.08, 1.25, 0.08, tx + Math.cos(ang) * 0.93, ly + 0.3, tz + Math.sin(ang) * 0.93, c('lightIron')));
  }
  parts.push(cyl(1.08, 1.08, 0.12, tx, ly + 1.55, tz, c('lightIron'), 14));
  parts.push(cyl(0.16, 1.05, 0.75, tx, ly + 1.67, tz, c('lightDome'), 14));
  parts.push(ball(0.2, tx, ly + 2.55, tz, c('lightIron'), { detail: 1 }));
  parts.push(rod([tx, ly + 2.6, tz], [tx, ly + 3.3, tz], 0.03, c('lightIron'), 4));
  // The door and two slit windows, on the tower's camera-facing diagonal.
  const onTower = (geo) => turned(geo, Math.PI / 4, tx, tz);
  parts.push(onTower(span(tx - 0.45, tx + 0.45, base, base + 1.7, tz + rAt(base) - 0.2, tz + rAt(base) + 0.06, c('lightIron'))));
  parts.push(onTower(span(tx - 0.33, tx + 0.33, base + 0.08, base + 1.55, tz + rAt(base) + 0.06, tz + rAt(base) + 0.1, c('doorTeal'))));
  for (const wy of [base + bandH * 2.3, base + bandH * 3.6]) {
    parts.push(onTower(span(tx - 0.2, tx + 0.2, wy, wy + 0.7, tz + rAt(wy) - 0.3, tz + rAt(wy) + 0.05, c('pane'))));
  }
  // Steps down from the door to the yard.
  for (let i = 0; i < 4; i++) {
    parts.push(onTower(span(tx - 0.6, tx + 0.6, Y, base - i * 0.36, tz + rAt(base) + 0.05 + i * 0.42, tz + rAt(base) + 0.47 + i * 0.42, c('stone'))));
  }

  // --- The keeper's cottage, in the lee of the tower on the camera's corner ---
  const ca = 1.5;
  const cb = 5.3;
  const cz0 = 1.2;
  const cz1 = 4.0;
  parts.push(span(0.8, hx - 0.5, Y - 0.04, Y + 0.02, 0.4, hz - 0.5, c('quay')));
  parts.push(span(ca, cb, Y, Y + 2.1, cz0, cz1, c('cottage')));
  parts.push(span(ca - 0.03, cb + 0.03, Y, Y + 0.3, cz0 - 0.03, cz1 + 0.03, c('lightIron')));
  pitchedX(parts, ca, cb, cz0, cz1, Y + 2.1, 1.15, c('cottage'), c('cottageRoof'), 0.22);
  parts.push(box(0.5, 1.1, 0.5, ca + 0.7, Y + 2.6, (cz0 + cz1) / 2, c('chimney')));
  parts.push(span(cb - 1.5, cb - 0.8, Y + 0.02, Y + 1.7, cz1, cz1 + 0.05, c('lightRed')));
  litWindow(parts, glow, ca + 1.1, Y + 0.8, cz1, 0.9, 0.8, 'z', c('lightIron'), c('warm'));
  litWindow(parts, glow, cb, Y + 0.8, (cz0 + cz1) / 2, 0.9, 0.8, 'x', c('lightIron'), c('warm'));
  // A low wall round the yard, a foghorn, pots, and a dinghy pulled up on the rocks.
  parts.push(span(1.0, hx - 0.6, Y, Y + 0.6, hz - 0.95, hz - 0.65, c('rockPale')));
  parts.push(span(hx - 0.95, hx - 0.65, Y, Y + 0.6, 0.6, hz - 2.6, c('rockPale')));
  parts.push(...potStack(2.0, 5.0, rng));
  parts.push(...ropeCoil(4.7, 5.0));
  parts.push(box(0.14, 1.6, 0.14, 5.4, Y, 0.9, c('lightIron')));
  parts.push(rod([5.4, Y + 1.5, 0.9], [6.0, Y + 1.7, 0.9], 0.3, c('lightRed'), 10));
  // (Built at the origin, then shrunk, heeled over and set down on the stone.)
  parts.push(...boatOnStands(0, 0, 0, rng).map((g) => { g.translate(0, -Y, 0); g.scale(0.62, 0.62, 0.62); g.rotateZ(0.14); g.rotateY(0.5); g.translate(-4.2, Y + 0.8, 4.6); return g; }));
  // The signal mast, with its yard and a hoist of flags.
  const sx = 4.6;
  const sz = -3.2;
  parts.push(rock(1.3, sx, Y - 0.05, sz, rng, c('rockDark'), 0.6));
  parts.push(cyl(0.07, 0.11, 6.2, sx, Y + 0.4, sz, c('lightWhite'), 8));
  parts.push(beam([sx, Y + 5.2, sz - 1.3], [sx, Y + 5.2, sz + 1.3], 0.08, c('lightWhite')));
  ['flagRed', 'flagYellow', 'flagBlue'].forEach((name, i) => {
    parts.push(box(0.04, 0.5, 0.65, sx, Y + 4.55 - i * 0.62, sz + 0.95 + (i % 2) * 0.03, c(name)));
  });
  parts.push(...gull(tx + 1.9, Y + 1.4, tz + 2.7, 0.7), ...gull(hx - 0.8, Y + 0.6, hz - 1.6, 2.2));

  const built = assemble(block, 'harbor-lighthouse', parts, glow);
  const { cx, cz } = block.bounds;
  // The lantern glass is its own lit mesh so the bloom can be told it is a lamp, not a window.
  const lampMesh = mover('harbor-lighthouse-lamp', [lantern], { lit: true });
  lampMesh.position.set(cx, 0, cz);
  built.group.add(lampMesh);

  // The beam: two opposed cones of light turning about the lamp. An unlit, additive, see-through
  // mesh and nothing else: no PointLight (CLAUDE.md: a light re-resolves every lit program).
  const lampY = ly + 0.92;
  const cone = (dir) => {
    const len = 9.5;
    const geo = new THREE.ConeGeometry(1.1, len, 14, 1, true);
    geo.translate(0, -len / 2, 0);                 // the apex at the lamp
    geo.rotateZ(dir * Math.PI / 2);
    return keep(geo, c('beam'));
  };
  const beamMesh = new THREE.Mesh(mergeGeometries([cone(1), cone(-1)], false), unlitMaterial({
    vertexColors: true, transparent: true, opacity: 0.11, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
  }));
  beamMesh.name = 'harbor-lighthouse-beam';
  beamMesh.position.set(cx + tx, lampY, cz + tz);
  beamMesh.rotation.z = -0.06;
  beamMesh.rotation.order = 'YXZ';
  built.group.add(beamMesh);
  let t = rng.range(0, 6);
  const update = (dt) => {
    t += dt;
    beamMesh.rotation.y = t * 0.55;
  };
  update(0);
  return {
    ...built,
    beam: beamMesh,
    update,
    glowMeshes: [built.glow, [lampMesh, 'bay']],
    anchors: { lamp: { ...world(block, tx, tz), y: lampY }, tower: { ...world(block, tx, tz), r: 2.6 } },
  };
}

// =================================================================================================
// The dry dock
// =================================================================================================

const SHIP_NAMES = ['MARIGOLD', 'OSPREY', 'NORA B', 'KITTIWAKE', 'TAXI II', 'SALTY'];

export function createHarborDryDock(block, rng) {
  const { hx, hz } = half(block);
  const parts = [apron(hx, hz, c('concreteDark'))];
  const glow = [];
  const zs = 0.3;                        // the ship's centreline
  // --- The dock: a high stepped wall behind the ship, a low one in front so she can be seen ---
  const wx0 = -hx + 0.3;
  const wx1 = hx - 0.3;
  [[-hz + 0.3, -4.4, 2.7], [-4.4, -3.8, 1.8], [-3.8, -3.2, 0.9]].forEach(([za, zb, h]) => parts.push(span(wx0, wx1, Y, Y + h, za, zb, c('concrete'))));
  [[4.7, hz - 0.3, 0.9], [4.1, 4.7, 0.45]].forEach(([za, zb, h]) => parts.push(span(wx0, wx1, Y, Y + h, za, zb, c('concrete'))));
  parts.push(span(wx0, wx1, Y + 2.7, Y + 2.74, -hz + 0.5, -4.6, c('quay')));
  // Yellow edge on the front wall, depth marks painted down the back wall's face.
  parts.push(span(wx0, wx1, Y + 0.9, Y + 0.93, 4.7, 4.95, c('linePaint')));
  for (let x = -4.5; x < 6; x += 3.0) parts.push(span(x - 0.12, x + 0.12, Y + 1.9, Y + 2.6, -4.4, -4.37, c('lineWhite')));
  // Keel blocks.
  for (let x = -4.0; x <= 3.2; x += 1.2) parts.push(box(0.6, 0.72, 0.9, x, Y, zs, c('keelBlock')));

  // --- The hull: bow to −X, stern and screw to +X where the camera can see them ---
  const k = Y + 0.72;
  const hullCol = c(rng.pick(['hullBlack', 'hullBlue', 'boxGreen']));
  const ring = (pts, y) => pts.flatMap(([x, hw]) => (hw === 0 ? [[x, y, zs]] : [[x, y, zs + hw], [x, y, zs - hw]]));
  const deckLine = [[-6.0, 0], [-4.6, 1.2], [-2.6, 1.8], [3.6, 1.8], [4.8, 1.4], [5.15, 0.8]];
  const waterLine = [[-5.5, 0], [-4.3, 1.0], [-2.6, 1.68], [3.4, 1.68], [4.5, 1.15], [4.75, 0.6]];
  const bilge = [[-4.9, 0], [-3.9, 0.55], [-2.3, 1.2], [2.6, 1.2], [3.4, 0.5]];
  const keel = [[-4.6, 0], [-2.2, 0.22], [2.9, 0.22], [3.3, 0]];
  const wl = k + 2.1;
  const dk = k + 3.9;
  parts.push(hull([...ring(keel, k), ...ring(bilge, k + 0.7), ...ring(waterLine, wl)], c('hullRed')));
  parts.push(hull([...ring(waterLine, wl), ...ring(deckLine, dk)], hullCol));
  // The boot-topping: a pale band standing just proud of the waterline.
  parts.push(hull([...ring(waterLine.map(([x, w]) => [x * 1.004, w ? w + 0.03 : 0]), wl - 0.02), ...ring(waterLine.map(([x, w]) => [x * 1.004, w ? w + 0.045 : 0]), wl + 0.2)], c('hullStripe')));
  // The deck, and the bulwark as a rail round it.
  const deckOutline = [...deckLine.map(([x, w]) => [x * 0.985, zs + w * 0.93]), ...[...deckLine].reverse().filter(([, w]) => w).map(([x, w]) => [x * 0.985, zs - w * 0.93])];
  parts.push(prismY(deckOutline, dk, dk + 0.05, c('deck')));
  for (let i = 0; i < deckLine.length - 1; i++) {
    const [xa, wa] = deckLine[i];
    const [xb, wb] = deckLine[i + 1];
    parts.push(beam([xa, dk + 0.25, zs + wa - 0.04], [xb, dk + 0.25, zs + wb - 0.04], 0.5, hullCol, 0.07));
  }
  // The screw and the rudder under the counter.
  const px = 3.75;
  const py = k + 0.95;
  parts.push(tube(0.16, 0.9, px - 0.3, py, zs, 'x', c('bronze'), 8));
  for (let i = 0; i < 4; i++) {
    const blade = ball(0.5, 0, 0.5, 0, c('bronze'), { sx: 0.16, sy: 1, sz: 0.6, detail: 1 });
    blade.rotateY(0.5);
    blade.rotateX((i / 4) * Math.PI * 2);
    blade.translate(px, py, zs);
    parts.push(blade);
  }
  // The rudder: a plate on the centreline, edge-on to the stern, so the screw shows past it.
  parts.push(box(0.95, 1.9, 0.12, px + 0.85, k + 0.1, zs, c('hullRed')));
  parts.push(box(0.2, 0.4, 0.2, px + 0.5, k + 1.95, zs, c('hullRed')));

  // --- The superstructure aft: house, bridge, funnel; hatches and a mast forward ---
  const hy = dk + 0.05;
  parts.push(span(0.9, 3.7, hy, hy + 1.45, zs - 1.3, zs + 1.3, c('shipWhite')));
  parts.push(span(1.2, 3.2, hy + 1.45, hy + 2.6, zs - 1.1, zs + 1.1, c('shipWhite')));
  parts.push(span(1.05, 3.35, hy + 2.6, hy + 2.72, zs - 1.25, zs + 1.25, hullCol));
  // Bridge windows wrap the two faces the camera sees, some lit; portholes along the house.
  glow.push(span(1.4, 3.0, hy + 1.85, hy + 2.3, zs + 1.1, zs + 1.13, c('warm')));
  parts.push(span(3.2, 3.23, hy + 1.85, hy + 2.3, zs - 0.9, zs + 0.9, c('pane')));
  for (let x = 1.4; x < 3.6; x += 0.7) parts.push(tube(0.16, 0.04, x, hy + 0.85, zs + 1.31, 'z', c('pane'), 8));
  for (const dz of [-0.6, 0.6]) parts.push(tube(0.16, 0.04, 3.71, hy + 0.85, zs + dz, 'x', c('pane'), 8));
  parts.push(cyl(0.42, 0.5, 1.6, 1.7, hy + 2.72, zs, c('funnel'), 12));
  parts.push(cyl(0.44, 0.43, 0.4, 1.7, hy + 4.1, zs, c('funnelBand'), 12));
  const name = rng.pick(SHIP_NAMES);
  parts.push(...word(name, 2.3, hy + 0.35, zs + 1.3, 'z', c('paintedInk'), Math.min(0.1, 2.5 / wordCols(name)), 0.03));
  for (const fx of [-3.9, -1.9]) {
    parts.push(span(fx - 0.75, fx + 0.75, hy, hy + 0.4, zs - 0.9, zs + 0.9, c('canopyGreen')));
  }
  parts.push(cyl(0.07, 0.11, 3.6, -0.6, hy, zs, c('mast'), 6));
  parts.push(beam([-0.6, hy + 0.8, zs], [-3.2, hy + 2.6, zs], 0.09, c('mast')));
  parts.push(rod([-0.6, hy + 3.5, zs], [-3.2, hy + 2.6, zs], 0.02, c('craneRope'), 4));

  // --- Shores: timber props from the dock walls to her sides ---
  for (let x = -3.6; x <= 3.0; x += 2.2) {
    parts.push(beam([x, Y + 1.8, -3.8], [x, wl - 0.5, zs - 1.5], 0.16, c('post')));
    parts.push(beam([x + 0.6, Y + 0.45, 4.1], [x + 0.6, wl - 0.9, zs + 1.4], 0.16, c('post')));
  }
  // --- Scaffold on the camera's side: two lifts of planks on tube standards ---
  const sc0 = zs + 2.0;
  const sc1 = zs + 2.75;
  const scTop = dk - 0.2 - Y;
  for (let x = -3.9; x <= 0.3; x += 1.4) {
    for (const z of [sc0, sc1]) parts.push(box(0.08, scTop, 0.08, x, Y, z, c('scaffold')));
    parts.push(beam([x, Y + 0.3, sc1], [x + 1.4 > 0.4 ? x : x + 1.4, Y + scTop * 0.48, sc1], 0.05, c('scaffold')));
  }
  for (const ly of [scTop * 0.48, scTop * 0.92]) {
    parts.push(span(-4.0, 0.4, Y + ly, Y + ly + 0.07, sc0 - 0.05, sc1 + 0.05, c('plank')));
    parts.push(span(-4.0, 0.4, Y + ly + 0.85, Y + ly + 0.9, sc1 - 0.03, sc1 + 0.03, c('scaffold')));
  }
  // A red-lead patch where the plating has been renewed, behind the scaffold.
  parts.push(hull([[-3.2, wl + 0.35, zs + 1.56], [-1.2, wl + 0.35, zs + 1.74], [-1.2, wl + 1.3, zs + 1.82], [-3.2, wl + 1.3, zs + 1.66],
    [-3.2, wl + 0.35, zs + 1.4], [-1.2, wl + 0.35, zs + 1.6], [-1.2, wl + 1.3, zs + 1.7], [-3.2, wl + 1.3, zs + 1.5]], c('primer')));

  // --- The dockside crane on the back wall: a tower, a cab, a jib out over the ship ---
  const jx = -2.6;
  const jz = -5.4;
  const wallY = Y + 2.74;
  for (const [dx, dz] of [[-0.6, -0.5], [0.6, -0.5], [-0.6, 0.5], [0.6, 0.5]]) parts.push(box(0.16, 2.6, 0.16, jx + dx, wallY, jz + dz, c('carrier')));
  parts.push(box(1.5, 0.2, 1.3, jx, wallY + 2.6, jz, c('carrier')));
  parts.push(box(1.3, 1.2, 1.2, jx, wallY + 2.8, jz, c('craneHouse')));
  parts.push(span(jx - 0.5, jx + 0.5, wallY + 3.2, wallY + 3.75, jz + 0.6, jz + 0.63, c('cabGlass')));
  parts.push(box(1.4, 0.1, 1.3, jx, wallY + 4.0, jz, c('carrier')));
  const jibTip = [jx + 1.6, wallY + 6.9, zs - 0.2];
  parts.push(beam([jx, wallY + 3.9, jz + 0.5], jibTip, 0.2, c('carrier')));
  parts.push(beam([jx, wallY + 4.1, jz - 0.5], [jx, wallY + 5.6, jz - 0.3], 0.14, c('carrier')));
  parts.push(rod([jx, wallY + 5.6, jz - 0.3], jibTip, 0.025, c('craneRope'), 4));
  parts.push(rod(jibTip, [jibTip[0], dk + 2.2, jibTip[2]], 0.025, c('craneRope'), 4));
  parts.push(box(0.9, 0.5, 0.7, jibTip[0], dk + 1.7, jibTip[2], c('crateYellow')));
  // Dockside clutter on the low wall: drums, a gas bottle rack, bollards.
  parts.push(...drum(4.6, 5.6, c('drumRed'), Y + 0.9), ...drum(5.3, 5.7, c('drumBlue'), Y + 0.9));
  parts.push(...pallets(-4.8, 5.6, 2, rng, 0.1, Y + 0.9));
  for (let x = -5.6; x < 6; x += 2.8) parts.push(...bollard(x, 5.05, Y + 0.93));
  yardLamp(parts, glow, -hx + 0.8, -5.0, 5.4, 1.0, [0.5, 0.86]);
  yardLamp(parts, glow, 4.8, -5.0, 5.4, 1.0, [0, 1]);

  const built = assemble(block, 'harbor-drydock', parts, glow);
  const { cx, cz } = block.bounds;
  // The welder's arc on the scaffold: a spark that stutters.
  const spark = mover('harbor-drydock-spark', [
    ball(0.16, 0, 0, 0, c('spark'), { detail: 1 }),
    ball(0.07, 0.2, 0.16, 0.05, c('spark'), { detail: 0 }),
    ball(0.06, -0.12, 0.22, 0.1, c('spark'), { detail: 0 }),
    ball(0.05, 0.05, -0.2, 0.14, c('beacon'), { detail: 0 }),
  ], { lit: true });
  spark.position.set(cx - 2.2, wl + 0.85, cz + zs + 1.95);
  built.group.add(spark);
  let t = rng.range(0, 9);
  const update = (dt) => {
    t += dt;
    // Bursts of arc with pauses between them, flickering at frame rate inside a burst.
    const burst = (t % 3.4) < 1.9;
    const flick = Math.sin(t * 47) * Math.sin(t * 31) > -0.2;
    spark.visible = burst && flick;
    spark.rotation.z = t * 13;
  };
  update(0);
  return {
    ...built,
    update,
    glowMeshes: [built.glow, [spark, 'flame']],
    anchors: { ship: { ...world(block, 0, zs), bowX: block.bounds.cx - 6.0, sternX: block.bounds.cx + 5.15 }, spark: world(block, -2.2, zs + 1.95) },
  };
}

// =================================================================================================
// The ferry terminal
// =================================================================================================

export function createHarborFerry(block, rng) {
  const { hx, hz } = half(block);
  const parts = [apron(hx, hz, c('quay'))];
  const glow = [];
  const wall = tint('ferryWall', rng, 0.02);
  const trim = c('ferryTrim');
  const roofCol = tint('ferryRoof', rng, 0.02);
  // --- The hall ---
  const a = -hx + 1.0;
  const b = 3.0;
  const z0 = -hz + 1.0;
  const z1 = 2.0;
  const h = 3.7;
  const top = Y + h;
  parts.push(span(a, b, Y, top, z0, z1, wall));
  parts.push(span(a - 0.05, b + 0.05, Y, Y + 0.5, z0 - 0.05, z1 + 0.05, c('ferryWallDark')));
  parts.push(span(a - 0.12, b + 0.12, top, top + 0.26, z0 - 0.12, z1 + 0.12, trim));
  pitchedX(parts, a, b, z0, z1, top + 0.26, 1.9, wall, roofCol, 0.3);
  // A round window in the +X gable... which the tower stands in front of, so a vent instead on the ridge.
  for (const vx of [a + 2.0, (a + b) / 2, b - 2.0]) {
    parts.push(box(0.6, 0.55, 0.6, vx, top + 1.95, (z0 + z1) / 2, c('ferryRoofDark')));
    parts.push(cyl(0.05, 0.5, 0.4, vx, top + 2.5, (z0 + z1) / 2, roofCol, 4));
  }
  // Tall arched windows down the street face, lit, either side of the doors.
  const mid = (a + b) / 2;
  const arch = (x) => {
    parts.push(span(x - 0.62, x + 0.62, Y + 0.85, Y + 2.6, z1, z1 + 0.05, trim));
    parts.push(tube(0.62, 0.05, x, Y + 2.6, z1 + 0.025, 'z', trim, 14));
    glow.push(span(x - 0.48, x + 0.48, Y + 0.95, Y + 2.6, z1 + 0.05, z1 + 0.07, c('warm')));
    glow.push(tube(0.48, 0.02, x, Y + 2.6, z1 + 0.06, 'z', c('warm'), 14));
    parts.push(span(x - 0.04, x + 0.04, Y + 0.95, Y + 3.08, z1 + 0.07, z1 + 0.1, trim));
    parts.push(span(x - 0.48, x + 0.48, Y + 1.8, Y + 1.88, z1 + 0.07, z1 + 0.1, trim));
  };
  for (const x of [a + 1.1, a + 2.8, b - 2.8, b - 1.1]) arch(x);
  // The doors under a glazed canopy on iron posts.
  parts.push(span(mid - 1.0, mid + 1.0, Y + 0.02, Y + 2.4, z1, z1 + 0.06, c('fasciaGreen')));
  glow.push(span(mid - 0.8, mid - 0.1, Y + 0.6, Y + 2.1, z1 + 0.06, z1 + 0.08, c('amber')), span(mid + 0.1, mid + 0.8, Y + 0.6, Y + 2.1, z1 + 0.06, z1 + 0.08, c('amber')));
  parts.push(beam([mid, Y + 2.95, z1], [mid, Y + 2.7, z1 + 1.9], 3.4, c('ferryRoofDark'), 0.1));
  for (const s of [-1.5, 1.5]) parts.push(box(0.14, 2.72, 0.14, mid + s, Y, z1 + 1.75, c('fasciaGreen')));
  // The name, in lights, on a frame along the eave.
  const sy = top + 0.26 + 0.75;
  parts.push(span(mid - 3.1, mid + 3.1, sy - 0.62, sy + 0.62, z1 + 0.12, z1 + 0.26, c('fasciaGreen')));
  for (const s of [-2.6, 0, 2.6]) parts.push(box(0.12, 0.6, 0.12, mid + s, top + 0.2, z1 + 0.19, c('fasciaGreen')));
  glow.push(...word('FERRY', mid, sy, z1 + 0.26, 'z', c('signGold'), 0.2, 0.06));

  // --- The clock tower on the camera's corner of the hall ---
  const ta = b - 0.2;
  const tb = ta + 2.7;
  const tz1 = z1 + 0.35;
  const tz0 = tz1 - 2.7;
  const th = 8.3;
  const tm = (ta + tb) / 2;
  const tzm = (tz0 + tz1) / 2;
  parts.push(span(ta, tb, Y, Y + th, tz0, tz1, tint('ferryWallDark', rng, 0.02)));
  parts.push(span(ta - 0.06, tb + 0.06, Y, Y + 0.6, tz0 - 0.06, tz1 + 0.06, c('stoneDark')));
  parts.push(span(ta - 0.1, tb + 0.1, Y + 4.4, Y + 4.62, tz0 - 0.1, tz1 + 0.1, trim));
  parts.push(span(ta - 0.16, tb + 0.16, Y + th, Y + th + 0.3, tz0 - 0.16, tz1 + 0.16, trim));
  // A copper pyramid, a finial, a pennant.
  parts.push(prismY([[ta - 0.1, tz0 - 0.1], [tb + 0.1, tz0 - 0.1], [tb + 0.1, tz1 + 0.1], [ta - 0.1, tz1 + 0.1]], Y + th + 0.3, Y + th + 0.32, roofCol));
  parts.push(hull([[ta - 0.1, Y + th + 0.32, tz0 - 0.1], [tb + 0.1, Y + th + 0.32, tz0 - 0.1], [tb + 0.1, Y + th + 0.32, tz1 + 0.1], [ta - 0.1, Y + th + 0.32, tz1 + 0.1], [tm, Y + th + 2.5, tzm]], roofCol));
  parts.push(rod([tm, Y + th + 2.4, tzm], [tm, Y + th + 3.9, tzm], 0.04, c('lightIron'), 5));
  parts.push(box(0.75, 0.4, 0.04, tm + 0.42, Y + th + 3.4, tzm, c('flagRed')));
  // Slit windows and a door.
  for (const wy of [1.3, 2.9]) {
    darkWindow(parts, tm, Y + wy, tz1, 0.5, 1.0, 'z', c('pane'), trim);
    darkWindow(parts, tb, Y + wy, tzm, 0.5, 1.0, 'x', c('pane'), trim);
  }
  // The clock: a face on each seen side, lit, with four marks; the hands are movers.
  const clockY = Y + 6.4;
  const R = 0.98;
  parts.push(tube(R + 0.14, 0.08, tm, clockY, tz1 + 0.04, 'z', c('lightIron'), 20));
  parts.push(tube(R + 0.14, 0.08, tb + 0.04, clockY, tzm, 'x', c('lightIron'), 20));
  glow.push(tube(R, 0.04, tm, clockY, tz1 + 0.1, 'z', c('clockFace'), 20), tube(R, 0.04, tb + 0.1, clockY, tzm, 'x', c('clockFace'), 20));
  for (let i = 0; i < 12; i++) {
    const ang = (i / 12) * Math.PI * 2;
    const len = i % 3 === 0 ? 0.24 : 0.1;
    const rr = R - 0.08 - len / 2;
    const mz = box(0.07, len, 0.03, 0, -len / 2, 0, c('clockHand'));
    mz.rotateZ(ang);
    mz.translate(tm + Math.sin(-ang) * rr, clockY + Math.cos(ang) * rr, tz1 + 0.135);
    parts.push(mz);
    const mxp = box(0.03, len, 0.07, 0, -len / 2, 0, c('clockHand'));
    mxp.rotateX(ang);
    mxp.translate(tb + 0.135, clockY + Math.cos(ang) * rr, tzm + Math.sin(ang) * rr);
    parts.push(mxp);
  }

  // --- The forecourt: a ticket kiosk, lamps, a life ring, bollards on the kerb ---
  const kx = a + 1.4;
  const kz = hz - 2.3;
  parts.push(box(1.5, 2.1, 1.3, kx, Y, kz, c('fasciaGreen')));
  parts.push(box(1.9, 0.14, 1.7, kx, Y + 2.1, kz, roofCol));
  glow.push(span(kx - 0.5, kx + 0.5, Y + 1.0, Y + 1.7, kz + 0.65, kz + 0.67, c('warm')));
  parts.push(...word('TICKETS', kx, Y + 1.88, kz + 0.65, 'z', trim, 0.045 * 1.6, 0.03));
  yardLamp(parts, glow, a + 3.6, hz - 1.0, 3.6, 0.0, [0, 0]);
  yardLamp(parts, glow, b - 0.6, hz - 1.0, 3.6, 0.0, [0, 0]);
  const rx = b + 0.4;
  parts.push(box(0.12, 1.5, 0.12, rx, Y, hz - 1.0, c('lightWhite')));
  parts.push(torus(0.32, 0.1, rx, Y + 1.25, hz - 0.9, 'z', c('lifeRing'), 12));
  for (let x = -hx + 0.8; x < hx; x += 2.4) parts.push(...bollard(x, hz - 0.55));
  // A bench by the doors.
  parts.push(box(1.8, 0.1, 0.5, a + 3.4, Y + 0.45, z1 + 0.55, c('plank')), box(0.1, 0.45, 0.45, a + 2.7, Y, z1 + 0.55, c('lightIron')), box(0.1, 0.45, 0.45, a + 4.1, Y, z1 + 0.55, c('lightIron')));

  // --- The tug, hauled out on the slip beside the hall (bow to +Z) ---
  const ux = hx - 2.0;
  const uz0 = -hz + 0.7;
  const uz1 = tz0 - 0.5;
  const um = (uz0 + uz1) / 2;
  const ul = uz1 - uz0;
  const uk = Y + 0.55;
  const tring = (pts, y) => pts.flatMap(([z, hw]) => (hw === 0 ? [[ux, y, um + z * ul / 2]] : [[ux + hw, y, um + z * ul / 2], [ux - hw, y, um + z * ul / 2]]));
  parts.push(hull([...tring([[1.0, 0], [0.6, 1.0], [-0.7, 1.1], [-1.0, 0.8]], uk + 1.9), ...tring([[0.85, 0], [0.5, 0.75], [-0.75, 0.8], [-0.9, 0.4]], uk + 0.7), ...tring([[0.7, 0], [-0.8, 0.12]], uk)], c('tugHull')));
  parts.push(hull([...tring([[0.98, 0], [0.6, 1.03], [-0.7, 1.13], [-0.99, 0.83]], uk + 1.9), ...tring([[1.02, 0], [0.6, 1.06], [-0.7, 1.16], [-1.0, 0.86]], uk + 2.2)], c('funnel')));
  parts.push(box(1.4, 1.2, ul * 0.36, ux, uk + 2.2, um + ul * 0.02, c('tugHouse')));
  parts.push(box(1.1, 0.85, ul * 0.2, ux, uk + 3.4, um + ul * 0.08, c('tugHouse')));
  parts.push(box(1.25, 0.08, ul * 0.24, ux, uk + 4.25, um + ul * 0.08, c('tugHull')));
  parts.push(span(ux + 0.55, ux + 0.58, uk + 3.6, uk + 4.05, um + ul * 0.0, um + ul * 0.16, c('pane')));
  parts.push(span(ux - 0.45, ux + 0.45, uk + 3.6, uk + 4.05, um + ul * 0.18, um + ul * 0.18 + 0.03, c('pane')));
  parts.push(cyl(0.3, 0.36, 1.5, ux, uk + 3.4, um - ul * 0.14, c('tugFunnel'), 10));
  parts.push(cyl(0.32, 0.31, 0.32, ux, uk + 4.65, um - ul * 0.14, c('funnelBand'), 10));
  // Tyre fenders down the side the camera sees, and the cradle she sits in.
  for (let i = 0; i < 4; i++) parts.push(torus(0.26, 0.11, ux + 1.12, uk + 1.75, um - ul * 0.3 + i * ul * 0.2, 'x', c('tyre'), 8));
  for (const t of [-0.3, 0.25]) {
    parts.push(box(2.6, 0.3, 0.3, ux, Y, um + t * ul, c('keelBlock')));
    for (const s of [-1, 1]) parts.push(beam([ux + s * 1.2, Y + 0.3, um + t * ul], [ux + s * 0.75, uk + 0.9, um + t * ul], 0.14, c('post')));
  }
  parts.push(...gull(tm - 1.0, Y + th + 0.3, tz1 - 0.2, 0.9));

  const built = assemble(block, 'harbor-ferry', parts, glow);
  const { cx, cz } = block.bounds;
  // Hands: built pointing up from their own pivot. `axis` is the face they turn on.
  const hand = (len, wide, axis) => (axis === 'z'
    ? [box(wide, len + 0.12, 0.035, 0, -0.12, 0, c('clockHand'))]
    : [box(0.035, len + 0.12, wide, 0, -0.12, 0, c('clockHand'))]);
  const hands = [
    { mesh: mover('harbor-ferry-minute-z', hand(0.78, 0.09, 'z')), axis: 'z', rate: 1 },
    { mesh: mover('harbor-ferry-hour-z', hand(0.5, 0.13, 'z')), axis: 'z', rate: 1 / 12 },
    { mesh: mover('harbor-ferry-minute-x', hand(0.78, 0.09, 'x')), axis: 'x', rate: 1 },
    { mesh: mover('harbor-ferry-hour-x', hand(0.5, 0.13, 'x')), axis: 'x', rate: 1 / 12 },
  ];
  for (const { mesh, axis, rate } of hands) {
    const out = rate === 1 ? 0.19 : 0.16;
    if (axis === 'z') mesh.position.set(cx + tm, clockY, cz + tz1 + out);
    else mesh.position.set(cx + tb + out, clockY, cz + tzm);
    built.group.add(mesh);
  }
  // The minute hand goes round once a real minute, so the clock is seen to keep time.
  let minutes = rng.range(0, 720);
  const update = (dt) => {
    minutes += dt;
    for (const { mesh, axis, rate } of hands) {
      const ang = -(minutes / 60) * Math.PI * 2 * rate;
      // Clockwise as seen from outside each face: about −z on the +Z face, and about −x on +X.
      if (axis === 'z') mesh.rotation.z = ang;
      else mesh.rotation.x = ang;
    }
  };
  update(0);
  return {
    ...built,
    update,
    glowMeshes: [built.glow],
    anchors: { doors: world(block, mid, z1 + 2.2), clock: { ...world(block, tm, tzm), y: clockY }, tug: world(block, ux, um) },
  };
}

// =================================================================================================
// The ramp yard
// =================================================================================================

const RAMP = { z: 1.3, w: 2.7, foot: -3.0, top: 0.6, deck: 1.25, kick: 4.6, lip: 6.0, lipH: 1.75 };

export function createHarborRamp(block, rng) {
  const { hx, hz } = half(block);
  const parts = [apron(hx, hz, c('yard'))];
  const glow = [];
  const { z, w, foot, top, deck, kick, lip, lipH } = RAMP;
  const za = z - w / 2;
  const zb = z + w / 2;
  const steel = c('rampSteel');

  // --- The transit shed along the back: what the run-up is in front of ---
  const sa = -hx + 0.9;
  const sb = hx - 0.9;
  const sz0 = -hz + 0.9;
  const sz1 = -2.3;
  const sh = 4.7;
  const shedName = rng.pick(['shedCream', 'shedTeal', 'shedBlue', 'brickRed']);
  const shedCol = tint(shedName, rng, 0.03);
  const rib = new THREE.Color(shedCol).multiplyScalar(0.85);
  parts.push(span(sa, sb, Y, Y + sh, sz0, sz1, shedCol));
  parts.push(span(sa - 0.03, sb + 0.03, Y, Y + 0.4, sz0 - 0.03, sz1 + 0.03, c('concreteDark')));
  for (let x = sa + 0.3; x < sb - 0.1; x += 0.55) parts.push(box(0.16, sh - 0.42, 0.05, x, Y + 0.4, sz1 + 0.025, rib));
  for (let zz = sz0 + 0.3; zz < sz1 - 0.1; zz += 0.55) parts.push(box(0.05, sh - 0.42, 0.16, sb + 0.025, Y + 0.4, zz, rib));
  pitchedX(parts, sa, sb, sz0, sz1, Y + sh, 1.1, shedCol, tint('roofZinc', rng, 0.03), 0.3);
  // Its doors, and the pier's name painted big across the tin.
  for (const dx of [sa + 2.0, sb - 2.2]) {
    parts.push(span(dx - 1.1, dx + 1.1, Y + 0.02, Y + 2.5, sz1, sz1 + 0.08, c('doorSlat')));
    parts.push(span(dx - 1.2, dx - 0.1, Y + 0.06, Y + 2.5, sz1 + 0.08, sz1 + 0.14, tint('doorOx', rng, 0.02)));
  }
  const pier = `PIER ${rng.int(2, 9)}`;
  // High on the wall, over the chase rail that stands in front of it.
  const ink = c(shedName === 'shedCream' ? 'paintedInk' : 'paintedSign');
  parts.push(...word(pier, 0, Y + sh - 0.95, sz1 + 0.05, 'z', ink, 0.26, 0.05));
  parts.push(...word('CARGO', sb + 0.05, Y + sh - 1.3, (sz0 + sz1) / 2, 'x', ink, 0.14, 0.05));

  // --- The lane: paint all the way through, chevrons where it matters ---
  for (const s of [za - 0.25, zb + 0.25]) parts.push(span(-hx + 0.3, foot, Y, PAINT_Y, s - 0.07, s + 0.07, c('linePaint')));
  for (let x = -hx + 1.3; x < foot - 0.8; x += 1.5) {
    // An arrow on the tarmac, pointing at the ramp.
    parts.push(prismY([[x, za + 0.5], [x + 0.75, z], [x, zb - 0.5], [x + 0.25, z]].map(([px, pz]) => [px, pz]), Y, PAINT_Y, c('linePaint')));
  }

  // --- The loading ramps: a steel wedge up to deck height ---
  const deckY = Y + deck;
  parts.push(hull([[foot, Y, za], [foot, Y, zb], [top, Y, za], [top, Y, zb], [top, deckY, za], [top, deckY, zb], [foot, Y + 0.06, za], [foot, Y + 0.06, zb]], steel));
  const slope = (x) => Y + 0.06 + ((x - foot) / (top - foot)) * (deck - 0.06);
  // Tread bars across it and a yellow edge down each side.
  for (let x = foot + 0.35; x < top - 0.1; x += 0.42) parts.push(beam([x, slope(x) + 0.015, za + 0.25], [x, slope(x) + 0.015, zb - 0.25], 0.1, c('concreteDark'), 0.05));
  for (const s of [za + 0.12, zb - 0.12]) parts.push(beam([foot, slope(foot) + 0.02, s], [top, slope(top) + 0.02, s], 0.05, c('rampTread'), 0.24));
  // Side plates, so the wedge has an edge to it from the camera.
  parts.push(hull([[foot, Y, zb], [top, Y, zb], [top, deckY + 0.16, zb], [foot, Y + 0.2, zb], [foot, Y, zb + 0.08], [top, Y, zb + 0.08], [top, deckY + 0.16, zb + 0.08], [foot, Y + 0.2, zb + 0.08]], c('rampTread')));

  // --- The flatbed: a dropped trailer, its tail to the ramp and its nose to the street ---
  const bedCol = tint('flatbed', rng, 0.02);
  parts.push(span(top, kick, deckY - 0.2, deckY, za, zb, c('flatbedDeck')));
  parts.push(span(top, lip, deckY - 0.38, deckY - 0.2, za + 0.1, zb - 0.1, bedCol));
  parts.push(span(top, lip, deckY - 0.3, deckY + 0.02, zb, zb + 0.07, bedCol));
  // The kicker: the last stretch of the bed tips up, which is what turns a drop into a launch.
  const lipY = Y + lipH;
  parts.push(hull([[kick, deckY - 0.2, za], [kick, deckY - 0.2, zb], [kick, deckY, za], [kick, deckY, zb], [lip, lipY, za], [lip, lipY, zb], [lip, deckY - 0.2, za], [lip, deckY - 0.2, zb]], steel));
  for (const s of [za + 0.12, zb - 0.12]) parts.push(beam([kick, deckY + 0.02, s], [lip, lipY + 0.02, s], 0.05, c('rampTread'), 0.24));
  parts.push(hull([[kick, deckY - 0.3, zb + 0.07], [lip, deckY - 0.3, zb + 0.07], [lip, lipY + 0.1, zb + 0.07], [kick, deckY + 0.02, zb + 0.07], [kick, deckY - 0.3, zb + 0.14], [lip, deckY - 0.3, zb + 0.14], [lip, lipY + 0.1, zb + 0.14], [kick, deckY + 0.02, zb + 0.14]], c('rampTread')));
  // Running gear: two axles under the tail, landing legs under the nose, a chassis rail.
  for (const ax of [top + 0.9, top + 1.85]) parts.push(tube(0.42, w + 0.1, ax, Y + 0.42, z, 'z', c('tyre'), 10));
  parts.push(span(top + 0.2, lip - 0.3, deckY - 0.7, deckY - 0.38, z - 0.5, z + 0.5, c('trailerUnder')));
  for (const s of [-0.8, 0.8]) {
    parts.push(box(0.14, deckY - 0.38 - Y, 0.14, lip - 1.1, Y, z + s, c('trailerUnder')));
    parts.push(box(0.4, 0.06, 0.4, lip - 1.1, Y, z + s, c('trailerUnder')));
  }
  // Marker lamps along the bed and at the lip.
  for (let x = top + 0.5; x < lip; x += 1.3) glow.push(box(0.16, 0.1, 0.03, x, deckY - 0.2, zb + 0.085, c('beacon')));
  glow.push(box(0.05, 0.14, 0.4, lip + 0.025, deckY - 0.1, zb - 0.3, c('warnRed')), box(0.05, 0.14, 0.4, lip + 0.025, deckY - 0.1, za + 0.3, c('warnRed')));

  // --- The yard round it, kept low on the camera's side so the lane is in view ---
  const cones = [];
  for (const [px, pz] of [[foot - 0.3, zb + 0.6], [foot + 1.2, zb + 0.75], [top, zb + 0.8], [foot - 0.3, za - 0.55]]) {
    parts.push(cyl(0.05, 0.2, 0.6, px, Y + 0.04, pz, c('buoyOrange'), 8), box(0.46, 0.05, 0.46, px, Y, pz, c('buoyOrange')));
    cones.push(world(block, px, pz));
  }
  parts.push(...forklift(-hx + 2.2, hz - 2.0, rng.range(-0.3, 0.5)));
  let px = -hx + 4.6;
  while (px < hx - 1.4) {
    const n = rng.int(1, 3);
    parts.push(...pallets(px, hz - 1.6 + rng.jitter(0.2), n, rng, rng.jitter(0.15)));
    if (rng.chance(0.5)) parts.push(...drum(px + 0.1, hz - 2.9, c(rng.pick(['drumBlue', 'drumRed', 'drumGreen']))));
    px += rng.range(1.5, 2.3);
  }
  parts.push(...ropeCoil(hx - 1.0, hz - 3.2));
  for (const bx of [-hx + 0.7, hx - 0.7]) parts.push(...bollard(bx, hz - 0.6));
  // A tyre wall between the lane and the shed.
  for (let x = foot + 0.2; x < lip - 0.4; x += 0.72) {
    for (let k = 0; k < 2; k++) parts.push(torus(0.26, 0.13, x + (k ? 0.36 : 0), Y + 0.13 + k * 0.26, za - 0.75, 'y', c('tyre'), 8));
  }

  // The board the chase arrows are on: behind the lane, against the shed.
  const railZ = za - 1.25;
  parts.push(span(-hx + 1.0, lip - 0.1, Y + 1.0, Y + 2.1, railZ - 0.1, railZ - 0.04, c('hazardBlack')));
  for (let x = -hx + 1.2; x < lip; x += 2.4) parts.push(box(0.12, 1.0, 0.12, x, Y, railZ - 0.07, c('lampPost')));
  const built = assemble(block, 'harbor-ramp', parts, glow);
  const { cx, cz } = block.bounds;

  // --- Chase arrows on a rail behind the lane: three phases, one dark at a time, running at the ramp ---
  const PHASES = 3;
  const chevrons = Array.from({ length: PHASES }, () => []);
  let n = 0;
  for (let x = -hx + 1.2; x < lip - 0.3; x += 0.95) {
    const y = Y + 1.55;
    chevrons[n % PHASES].push(
      beam([x, y + 0.36, railZ], [x + 0.36, y, railZ], 0.13, c('arrow'), 0.06),
      beam([x, y - 0.36, railZ], [x + 0.36, y, railZ], 0.13, c('arrow'), 0.06),
    );
    n++;
  }
  const chase = chevrons.map((list, i) => {
    const mesh = mover(`harbor-ramp-chase-${i}`, list, { lit: true });
    mesh.position.set(cx, 0, cz);
    built.group.add(mesh);
    return mesh;
  });

  // --- The crate wall on the bed: its own mesh, so a taxi can go through it ---
  const wallX = top + 2.6;
  const crateParts = [];
  const cols = ['crateBlue', 'crateYellow', 'crateOrange', 'crateGreen', 'pallet'];
  for (let k = 0; k < 3; k++) {
    for (let i = 0; i < 3 - (k === 2 ? 1 : 0); i++) {
      const cz0 = -0.8 + i * 0.8 + (k === 2 ? 0.4 : 0) + rng.jitter(0.04);
      crateParts.push(box(0.7, 0.62, 0.74, rng.jitter(0.05), k * 0.63, cz0, tint(rng.pick(cols), rng, 0.04)));
    }
  }
  const crates = mover('harbor-ramp-crates', crateParts);
  crates.position.set(cx + wallX, deckY, cz + z);
  built.group.add(crates);

  let t = 0;
  const update = (dt) => {
    t += dt;
    const dark = Math.floor(t / 0.16) % PHASES;
    chase.forEach((mesh, i) => { mesh.visible = i !== dark; });
  };
  update(0);
  return {
    ...built,
    update,
    crates,
    glowMeshes: [built.glow, ...chase.map((m) => [m, 'pod'])],
    anchors: {
      // Drive +x down the lane: up the ramps, along the bed, off the kicker over the +X kerb.
      ramp: {
        dir: '+x', z: cz + z, w,
        // The driving surface as (x, y) in world space, in order.
        profile: [[block.bounds.x0, Y], [cx + foot, Y], [cx + top, deckY], [cx + kick, deckY], [cx + lip, lipY]],
        lip: { x: cx + lip, y: lipY, z: cz + z, pitch: Math.atan2(lipH - deck, lip - kick) },
      },
      // The crate wall across the bed, to drive through.
      smash: { object: crates, x: cx + wallX, y: deckY, z: cz + z, w: 2.4, h: 1.9 },
      cones,
    },
  };
}

export const MARKS_LIST = [
  { id: 'harbor-containers', label: 'Harbor: container yard and straddle carrier', create: createHarborContainers, glow: markGlow },
  { id: 'harbor-crane', label: 'Harbor: ship-to-shore gantry crane', create: createHarborCrane, glow: markGlow },
  { id: 'harbor-fishmarket', label: 'Harbor: fish market and the giant crab', create: createHarborFishMarket, glow: markGlow },
  { id: 'harbor-lighthouse', label: 'Harbor: lighthouse on the mole', create: createHarborLighthouse, glow: markGlow },
  { id: 'harbor-drydock', label: 'Harbor: dry dock', create: createHarborDryDock, glow: markGlow },
  { id: 'harbor-ferry', label: 'Harbor: ferry terminal and clock tower', create: createHarborFerry, glow: markGlow },
  { id: 'harbor-ramp', label: 'Harbor: ramp yard (flatbed launch)', create: createHarborRamp, glow: markGlow },
];

void prismZ; void signBoard; void tube; void rock;
