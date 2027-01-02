// Buildings put on the map by hand: which block of which city gets which structure instead of what the
// generator would have built there (Tyler, 2026-12-30: "pick a block, pick a building, swap it there").
//
// Blocks are named by column A.. (`bi`) and row 1.. (`bj`), so E3 is bi 4, bj 2. A structure is a name
// from `STRUCTURES` (city/lots/structures.js), and `hood` is the kit (`KITS`, kits.js) its row of
// houses comes from. `homes` is a row of houses with no structure, built by city/brownstones.js. Keyed by seed because a block's name only means something in one city.
//
// The block's own lots are still split and drawn, then thrown away (`ghost` in city/buildings.js), so
// a swap moves no other building in the city.
import { makeRng } from '../util/rng.js';
import { BIG_CITY, edgeLots } from './grid.js';
import { YJUNCTION_CLASSIC } from './yjunction.js';
import { BASE, KITS, rowBlock } from './lots/kits.js';
import { STRUCTURES } from './lots/structures.js';
import { hospitalParts, hospitalWingParts } from './hospital.js';
import { policeStationParts } from './policestation.js';

export const BLOCK_SWAPS = {
  296: {
    E3: { structure: 'church', hood: 'mision' },
    // Across from the skatepark, on the Y's curve (Tyler, 2027-01-01: "Place once by the skate park to start").
    E5: { homes: 'brownstones' },
  },
};

/**
 * Pairs of blocks that trade places, by seed: everything the generator built on the one stands on the other
 * (`planTrades`). On 296 the donut shop was behind the L train, with its cruiser out of sight (Tyler, 2026-12-30:
 * "Swap these two buildings (this way the cop car at the donut shop is visible)").
 */
export const BLOCK_TRADES = {
  296: [['B3', 'C3']],
};

/** Which block the donut shop is on, by seed, where the pick by hash (`chooseDonutSite`) is not the one wanted. */
export const DONUT_BLOCKS = { 296: 'B3' };

/**
 * Streets bent by hand, by seed: the one from junction (i, j) down to the ring sweeps toward +X
 * (city/sweep.js). On 296 it is the street between A6 and B6.
 */
export const ROAD_SWEEPS = {
  296: [{ i: 1, j: 5, angle: 45 }],
};

/**
 * The river bent by hand, by seed (`riverBend`, city/grid.js). On 296 it leaves the city, runs down past the
 * parks at A5 and A6 outside the ring road, and turns west into the clouds. `x` is where it starts to turn,
 * `drop` how far toward +Z it comes, `inner` the tight side's radius, `turn` how many degrees off its own
 * heading it runs in between. The three widths are the river's at its first turn, half way and at the last; 12.2 is what it is through the city.
 */
export const RIVER_BENDS = {
  296: { x: -60, drop: 20.5, inner: 11, turn: 45, wideStart: 16.3, wideMiddle: 21, wideEnd: 22.4 },
};

/**
 * What stands across the west ring road, by seed: industry, and the police station (city/policestation.js) in place
 * of the two sheds that were across from the gas station (Tyler, 2026-12-30: "lets add some the industry buildings here",
 * on a sketch of two lots, one across from the gas station and one across from A1 and A2). Each lot is a paved yard
 * (`x0`..`z1`), and `builds` what stands in it: a structure by name, or a shed from the industrial kit, `along`
 * the street by `deep` with its roller door to the city, under a sawtooth roof (`saw`) or a flat one with a stack.
 * `col` is one of the kit's own (`KITS.industrial.cols`). A row at the back is taller than the one before it,
 * or the camera never sees it. The buildings are the taxi's to run into like any other.
 * `fence` is a run of chain link along z (city/chainlink.js). `north` is a lot past the north ring road instead: the
 * island, the L and the painted streets run on round those (`coastNorth`, grid.js; `northRowGround`, ground.js). `pit` is a
 * hole in one of those for a ramp down from the street, cut through the kerb on its +X side.
 * `trees` are where its trees stand, `[x, z]` (`createProps`).
 */
export const EDGE_LOTS = {
  296: [
    // Up against the end of the bend's land, which is on the line of A2's kerb (`bendLand`, city/grid.js).
    { x0: -77, x1: -64.4, z0: -36.6, z1: -16.6, builds: [
      { structure: 'police', x: -70.8, z: -30.8, along: 10 },
    ], fence: { x: -67.5, z0: -43.9, z1: -36 } },
    // Its front walls on the line of the fence, so the two are one face to drive along (Tyler, 2026-12-31: "move back the
    // industry building so that it's front face is aligned w/ the fence"). 2 in from the kerb on the other sides, which is
    // how deep the city's own pavements are.
    { x0: -85.25, x1: -62.75, z0: -64.8, z1: -42, builds: [
      { structure: 'factory', x: -70.6, z: -58.7 },
      { shed: 'lo', x: -71.3, z: -48.5, along: 9, deep: 7.4, col: '#7A4638', saw: true },
      { shed: 'hi', x: -80.05, z: -58.1, along: 9.4, deep: 6.4, col: '#8F5846', saw: true },
      { shed: 'hi', x: -80.05, z: -48.2, along: 8.4, deep: 6.4, col: '#9B9A92', saw: false },
    ] },
    // A row past the north ring road, one lot over each of A1 to E1 and as wide, with the grid's own 14.3 to its depth
    // (Tyler, 2027-01-01: "extend the grid one row here ... can you add some empty curb spots first? start with a grid").
    // The robo-taxis' depot is on the first (city/robodepot.js); the hospital on the last two, and the rest are bare kerbs until their buildings are picked. The streets round them are paint: no traffic is routed there yet.
    { north: true, x0: -53.75, x1: -39.45, z0: -97.2, z1: -82.9, builds: [
      { structure: 'robodepot', x: -46.6, z: -90.05 },
    ], pit: { x0: -50.2, x1: -39.45, z0: -93.55, z1: -86.55 } },
    { north: true, x0: -30.45, x1: -16.15, z0: -97.2, z1: -82.9, builds: [] },
    { north: true, x0: -7.15, x1: 5.82, z0: -97.2, z1: -82.9, builds: [] },
    // The hospital (city/hospital.js), a half on each of the last two with its bridge over the street between them, where
    // Tyler ringed them (2027-01-01). The first lot is narrower, so that half stands off its street side, not its middle.
    { north: true, x0: 17.48, x1: 30.45, z0: -97.2, z1: -82.9, builds: [
      { structure: 'hospital', x: 23.3, z: -90.05, along: 10.6 },
    ], trees: [[18.9, -84.4], [18.9, -88.6]] },
    { north: true, x0: 39.45, x1: 53.75, z0: -97.2, z1: -82.9, builds: [
      { structure: 'hospitalWing', x: 46.6, z: -90.05, along: 10.6 },
    ], trees: [[46, -85.6], [50.2, -85.2]] },
  ],
};

/**
 * A loading bay beside the west ring road, by seed (city/layby.js): from `z0` to `z1`, `depth` out from the road's own
 * kerb, with `flare` of that at each end taken by the kerb swinging out and back. The walk behind it runs on
 * south into the fog.
 */
export const LAY_BYS = {
  296: { z0: 34, z1: 71.4, depth: 5, flare: 10 },
};

/**
 * The line the fog of war keeps to, by seed: a loop of points round the city, joined by a smooth curve
 * (game/fogline.js), where the bank looks to begin. The **Fog line** tool in Edit mode drags it (game/fogshape.js).
 * It starts from +X and goes round by +Z. A city without one keeps the fog to its ring road.
 */
export const FOG_LINES = {
  296: [[72.4, 11.7], [68.7, 25.4], [68.7, 42.3], [68.7, 59.3], [67.4, 76.2], [55.6, 87.7], [38.8, 88.9], [21.9, 88.9], [5, 88.9], [-12, 88.9], [-29, 88.9], [-45.9, 88.9], [-59.4, 86.4], [-73.2, 74.4], [-76.5, 58.7], [-78.5, 44.3], [-96.7, 23.2], [-86.4, 2.7], [-75.7, -8.9], [-75.2, -16.4], [-71.8, -40.8], [-77.1, -57.7], [-69, -73.6], [-68.7, -91.5], [-62.1, -109.6], [-45.8, -112.2], [-28.9, -112.2], [-11.9, -112.2], [5, -112.2], [22, -112.2], [38.9, -112.2], [55.7, -110.9], [67.4, -99.4], [68.7, -80], [68.7, -59.2], [68.7, -42.2], [68.7, -25.3], [68.7, -8.4]],
};

/**
 * What there is to smash, by hand and by seed (city/placedprops.js). The **Destructibles** tool in Edit mode writes both
 * (game/propplace.js). `add` is what was put down, `[kind, x, z, degrees]` and what else its kind has to say (`placedPlan`); `gone` is
 * what the generator stood there and a hand took away, `[kind, x, z]`.
 * The generator's post boxes go by what the camera can see, so a new building (E5's brownstones) can move one: the
 * row for it then names the new spot.
 */
export const PLACED_PROPS = {
  296: { add: [['hydrant', -36.88, 72.34, 180], ['hydrant', -29.95, -14.27, 180], ['hydrant', -29.17, -2.82, 90], ['hydrant', 2.93, 50.1, 270], ['hydrant', 17.98, -14.36, 180], ['hydrant', 40.41, 72.33, 180], ['hydrant', 52.28, -14.5, 270], ['fence', -51.85, 47.91, 90, 4.8], ['fence', -51.55, 40.6, 90, 4.01], ['fence', -40.04, -50.12, 0, 5.67], ['mailbox', 24.01, -3.5, 90], ['mailbox', 29.95, -23.24, 0], ['mailbox', 29.95, -22.02, 0], ['mailbox', 41.9, 25.84, 270], ['mailbox', 51.28, -50.1, 90], ['cart', -42.19, 1.03, 0], ['newsbox', -51.36, 71.94, 270, 1], ['newsbox', -50.19, 72.02, 270, 0], ['newsbox', -44.77, -3.5, 90, 0], ['newsbox', -43.48, -3.5, 90, 1], ['newsbox', -26.62, -51.12, 315, 1], ['newsbox', -25.92, -51.82, 315, 0], ['newsbox', -1.8, 26.48, 270, 0], ['newsbox', -0.54, 26.49, 270, 1], ['newsbox', 27.17, 71.85, 270, 1], ['newsbox', 28.19, 71.84, 270, 0], ['newsbox', 52.33, 73.4, 270, 0], ['sandwich', -23.3, -55.31, 315], ['sandwich', -8.53, -38.95, 315], ['sandwich', 49.69, -14.72, 315], ['cafe', -49.3, -1.26, 0], ['cafe', -45.72, -0.22, 0], ['cafe', -14.97, -40.36, 0], ['cafe', -12.01, -40.94, 0], ['cafe', 19.56, -0.81, 0, 'riverwalkRed'], ['cafe', 43.24, -0.36, 0, 'riverwalkYellow'], ['cafe', 46.8, 0.55, 0], ['bench', -55.07, 2.09, 351], ['bench', -51.66, 2.52, 351], ['bench', -51.02, 62.3, 90], ['bench', -51.02, 65.19, 90], ['bench', -48.38, 2.88, 351], ['bench', -22.72, 2.75, 0], ['bench', -1.4, 2.63, 34], ['bench', 19.97, 1.79, 330], ['bench', 28.78, 64.01, 270]], gone: [['hydrant', -50.25, -3.5], ['hydrant', -22.86, -13.5], ['hydrant', -0.98, 50.1], ['hydrant', 23.22, -13.5], ['hydrant', 43.66, -13.5], ['fence', -51.55, 45], ['fence', -38.83, -49.75], ['mailbox', 10.9, -3.5], ['mailbox', 22.9, 26.8], ['mailbox', 53.25, -21.77], ['newsbox', -47.65, -3.5], ['newsbox', -46.85, -3.5], ['newsbox', -29.72, -48.1], ['newsbox', -28.81, -49], ['newsbox', 1.5, 26.8], ['newsbox', 2.3, 26.8], ['sandwich', -25.25, -53.4], ['cafe', 18.4, 0.72], ['cafe', 46.5, 3.72], ['bench', -51.45, 61.9], ['bench', -48.58, 4.13], ['bench', -46.6, 71.6], ['bench', -41.75, 68.7], ['bench', -0.21, 2.8], ['bench', 12.4, -1.35], ['bench', 19.78, 55.1], ['bench', 28.15, 41.5]] },
};

// `?handmap=classic` (headless: `HANDMAP=classic`) is the city as the generator made it, and `trades` is that
// with only the blocks that trade places: the native app's, which has the trade and not yet the rest.
const HANDMAP = typeof location !== 'undefined'
  ? new URLSearchParams(location.search).get('handmap')
  : globalThis.process?.env?.HANDMAP;
const CLASSIC = BIG_CITY || HANDMAP === 'classic' || HANDMAP === 'trades';
const UNTRADED = BIG_CITY || HANDMAP === 'classic';

// A shape somebody is still trying out in Edit mode (game/mapshape.js), in place of the source's until it is
// saved. `?dev` on the dev server only: a build never looks.
export const SHAPE_STASH = 'simtaxi-mapshape';
function drafted(kind, seed) {
  if (!import.meta.env?.DEV || typeof location === 'undefined' || !new URLSearchParams(location.search).has('dev')) return null;
  try { return JSON.parse(localStorage.getItem(SHAPE_STASH))?.[kind]?.[seed] ?? null; } catch { return null; }
}
export const sweepsOf = (seed) => (CLASSIC || YJUNCTION_CLASSIC ? []
  : (ROAD_SWEEPS[seed] ?? []).map((s, k) => ({ ...s, ...drafted('roads', seed)?.[k] })));

export const riverBendOf = (seed) => (CLASSIC || !RIVER_BENDS[seed] ? null : { ...RIVER_BENDS[seed], ...drafted('rivers', seed) });

export const edgeLotsOf = (seed) => (CLASSIC ? [] : EDGE_LOTS[seed] ?? []);

export const fogLineOf = (seed) => (CLASSIC ? null : drafted('fog', seed) ?? FOG_LINES[seed] ?? null);

export function placedPropsOf(seed) {
  if (CLASSIC) return { add: [], gone: [] };
  return { add: [], gone: [], ...PLACED_PROPS[seed], ...drafted('smash', seed) };
}

export const layByOf = (seed) => (CLASSIC ? null : LAY_BYS[seed] ?? null);

export const blockName = (block) => `${String.fromCharCode(65 + block.bi)}${block.bj + 1}`;

/** Mark the blocks of city `seed` that have a swap. Only an ordinary built block can take one. */
export function planSwaps(blocks, seed) {
  if (CLASSIC) return planTrades(blocks, seed);
  for (const [name, swap] of Object.entries(BLOCK_SWAPS[seed] ?? {})) {
    const block = blocks.find((b) => blockName(b) === name);
    if (block?.type !== 'built') throw new Error(`block swap: ${name} is ${block?.type ?? 'not on the map'}, not a built block`);
    block.swap = swap;
  }
  return planTrades(blocks, seed);
}

/** Mark the blocks of city `seed` that trade buildings, each with the other (`block.trade`), and the donut shop's. */
export function planTrades(blocks, seed) {
  if (UNTRADED) return blocks;
  const shop = blocks.find((b) => blockName(b) === DONUT_BLOCKS[seed]);
  if (shop) shop.donutHere = true;
  for (const names of BLOCK_TRADES[seed] ?? []) {
    const pair = names.map((name) => {
      const block = blocks.find((b) => blockName(b) === name);
      if (block?.type !== 'built' || block.swap || block.bent) throw new Error(`block trade: ${name} is not an ordinary built block`);
      return block;
    });
    pair[0].trade = pair[1];
    pair[1].trade = pair[0];
  }
  return blocks;
}

/**
 * Where a lot of `block` goes on the block it trades with: the same share of it, side for side, so a street
 * side is still one. `block` in the answer is the other one with this one's `centrality`, which is what a
 * tower's height is drawn from.
 */
export function tradedLot(lot, block) {
  const from = block.lotBounds ?? block.bounds;
  const to = block.trade.lotBounds ?? block.trade.bounds;
  const x = (v) => to.x0 + ((v - from.x0) / (from.x1 - from.x0)) * (to.x1 - to.x0);
  const z = (v) => to.z0 + ((v - from.z0) / (from.z1 - from.z0)) * (to.z1 - to.z0);
  return {
    lot: { x0: x(lot.x0), x1: x(lot.x1), z0: z(lot.z0), z1: z(lot.z1) },
    block: { ...block.trade, centrality: block.centrality },
  };
}

// How deep the row behind the structure is. The kits' 3.4 put its balconies through the church's bell tower
// once the block was held to the wider pavement.
const ROW_DEPTH = 2.7;
// The least depth a structure is stood in. The church is 7.9 deep, and a block beside a boulevard leaves 8.97.
const ROOM_FOR = 8.9;

const tidy = (parts) => {
  for (const g of parts) {
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'color', 'aMat'].includes(k)) g.deleteAttribute(k);
  }
  return parts;
};

const ON_LOTS = { ...STRUCTURES, police: policeStationParts, hospital: hospitalParts, hospitalWing: hospitalWingParts };

/** What stands on the lots across the ring road, one `{ parts, x, z, r }` a building. */
export function edgeLotParts() {
  // The depot is a model of its own: it glows, and it is in the cars' paint (`createRoboDepot`).
  return edgeLots().flatMap((lot) => lot.builds.filter((b) => b.structure !== 'robodepot').map((b) => {
    // A shed is built with its door to +Z, and the city is to the east of it.
    const parts = b.structure ? ON_LOTS[b.structure]()
      : KITS.industrial.kit[b.shed](b.along, b.deep, { chance: () => b.saw }, b.col).map((g) => g.rotateY(Math.PI / 2));
    for (const g of parts) g.translate(b.x, BASE, b.z);
    return { parts: tidy(parts), x: b.x, z: b.z, r: (b.along ?? 8) / 2 };
  }));
}

/** The swapped block's geometry, on a stream of its own, with the anchor it rises from. */
export function swapParts(block) {
  const { x0, x1, z0, z1 } = block.lotBounds ?? block.bounds;
  // The kits lay a row half a unit inside what they are handed; this puts it on the building line
  // every other block keeps (`INSET`, 0.85, inside the lots' own bounds: the wider pavement is outside those).
  const lot = { x0: x0 + 0.35, x1: x1 - 0.35, z0: z0 + 0.35, z1: z1 - 0.35 };
  const parts = rowBlock(lot, block.swap.hood, makeRng(9001 + block.bi * 31 + block.bj * 17), block.swap.structure, 2, 'all', ROW_DEPTH, ROOM_FOR);
  tidy(parts);
  return { parts, x: (x0 + x1) / 2, z: (z0 + z1) / 2, r: (x1 - x0) / 2 };
}
