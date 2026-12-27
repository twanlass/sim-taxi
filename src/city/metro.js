import { GRID_I, GRID_J, METRO, PITCH, blockBounds, lineX, lineZ, riverRow } from './grid.js';
import { hash01 } from '../util/geo.js';

// The metro's neighbourhoods: which hood every land block of the 10 × 11 city belongs to.
//
// Tyler, 2026-12-26: "Make it 4 times its current size with distinct neighborhoods like a china
// town, a harbor area, a posh neighborhood w/ shops". A hood is a contiguous district of 8 to 16
// blocks with a look of its own (city/hoods/<hood>.js builds it; city/hoods/index.js places it).
//
// **The geography is drawn, the borders are rolled.** Where a hood *is* has reasons a dice roll
// cannot respect: the harbor is at the river's east mouth because that is where the boats come in
// (city/river.js), the boardwalk is the south coast because that is the edge nearest the camera,
// downtown straddles the drawbridge in the middle so the tallest towers stand where every route
// crosses, and industry sits upriver of the harbor on the far bank. So the map is a template, one
// row of letters per block row counted **outward from the river**, and a seed only moves the
// borders: a border block changes hands when its hash says so and neither hood is cut in two or
// left under `MIN_BLOCKS` by it. Two cities are recognisably the same town with different streets,
// which is what a player learning their way round one wants.
//
// North is −Z (the far side of the screen), east is +X. Columns are `bi` 0..9 west to east.

export const HOOD_IDS = ['downtown', 'chinatown', 'harbor', 'uptown', 'oldtown', 'boardwalk', 'industrial', 'campus', 'mission'];

const LETTER = {
  D: 'downtown', C: 'chinatown', H: 'harbor', U: 'uptown', O: 'oldtown', B: 'boardwalk', I: 'industrial', K: 'campus', M: 'mission',
};
// Rows nearest the river first. Ten columns; a grid of another width samples it by fraction.
const NORTH = [
  'OODDDDDIII',
  'OODDDDDIII',
  'OOOUUUKKII',
  'OOUUUUKKKK',
  'OOUUUUKKKK',
];
const SOUTH = [
  'CCCDDDDHHH',
  'CCCDDDDHHH',
  'CCMMMMMHHH',
  'CCMMMMBBHH',
  'BBBBBBBBBB',
];
/** No hood is rolled below this, or it stops being a district and becomes a street. */
const MIN_BLOCKS = 8;
/** How often a border block changes hands. A quarter moves every border without dissolving one. */
const FLIP = 0.25;
const SPIKE = 0.4;

/**
 * How built-up each hood is, as the `centrality` the tower generator reads (1 = the tallest core,
 * 0 = single storeys): `[at the hood's own middle, at its edge]`. One radial falloff over a city
 * this wide puts 80 of 100 blocks in the suburbs, which is the first thing the stretched island got
 * wrong. Downtown is the only skyline; uptown is mid-rise; everything else stays low, so the hoods'
 * own landmarks are what stand up out of them.
 */
export const HOOD_DENSITY = {
  downtown: [1, 0.62],
  uptown: [0.5, 0.36],
  chinatown: [0.34, 0.22],
  mission: [0.3, 0.2],
  campus: [0.3, 0.16],
  oldtown: [0.24, 0.14],
  harbor: [0.22, 0.1],
  industrial: [0.2, 0.08],
  boardwalk: [0.16, 0.06],
};

let grid = new Map();      // "bi,bj" -> hood id

const key = (bi, bj) => `${bi},${bj}`;

/** The template's hood for a block, before any border moves. Null on the river row. */
function templateHood(bi, bj, row) {
  if (bj === row) return null;
  const north = bj < row;
  const out = north ? row - 1 - bj : bj - row - 1;          // rows out from the water, 0 = the bank
  const table = north ? NORTH : SOUTH;
  const line = table[Math.min(out, table.length - 1)];
  const col = Math.min(line.length - 1, Math.floor(((bi + 0.5) / GRID_I) * line.length));
  return LETTER[line[col]];
}

const NEIGHBOURS = [[1, 0], [-1, 0], [0, 1], [0, -1]];

/** Is `hood` still one piece (4-connected, the river row not a link) with `skip` taken out of it? */
function staysWhole(map, hood, skip) {
  const cells = [...map.entries()].filter(([k, h]) => h === hood && k !== skip).map(([k]) => k);
  if (!cells.length) return false;
  const seen = new Set([cells[0]]);
  const queue = [cells[0]];
  while (queue.length) {
    const [bi, bj] = queue.pop().split(',').map(Number);
    for (const [di, dj] of NEIGHBOURS) {
      const k = key(bi + di, bj + dj);
      if (k !== skip && map.get(k) === hood && !seen.has(k)) { seen.add(k); queue.push(k); }
    }
  }
  return seen.size === cells.length;
}

/**
 * Assign every land block its hood (`block.hood`), and install the map `hoodOf`/`hoodAt` read.
 *
 * `salt` is the only thing that varies a seed's borders. It is a number the layout already has in
 * hand, not a draw made here, so this spends nothing from the layout's stream and can be called
 * before or after anything else in `createLayout`. Outside the metro it clears the map and returns.
 */
export function planHoods(blocks, river, salt = 0) {
  grid = new Map();
  if (!METRO) return grid;
  const row = river?.row ?? riverRow();
  for (let bi = 0; bi < GRID_I; bi++) {
    for (let bj = 0; bj < GRID_J; bj++) {
      const hood = templateHood(bi, bj, row);
      if (hood) grid.set(key(bi, bj), hood);
    }
  }
  // Move the borders. One pass in a fixed order, each flip checked against the map as it now is,
  // so the result is a function of the salt alone.
  const count = (hood) => [...grid.values()].filter((h) => h === hood).length;
  for (let bi = 0; bi < GRID_I; bi++) {
    for (let bj = 0; bj < GRID_J; bj++) {
      const mine = grid.get(key(bi, bj));
      if (!mine) continue;
      if (hash01(bi * 3.1 + salt * 0.137, bj * 7.7 - salt * 0.291) > FLIP) continue;
      // Same bank only: a hood never jumps the river by a border block (downtown is the one that
      // stands on both, and the template put it there).
      const others = NEIGHBOURS.map(([di, dj]) => grid.get(key(bi + di, bj + dj)))
        .filter((h) => h && h !== mine);
      if (!others.length) continue;
      const to = others[Math.floor(hash01(bi + salt, bj - salt) * others.length) % others.length];
      // A block that would join its new hood by a single edge is a spike in the border, and a row of
      // those is a hood with no edge at all (the first cut flipped them as freely as a corner and the
      // south coast came out as alternating letters). So a spike is rolled at `SPIKE` of the rate.
      if (others.filter((h) => h === to).length < 2
        && hash01(bi * 3.1 + salt * 0.137, bj * 7.7 - salt * 0.291) > FLIP * SPIKE) continue;
      if (count(mine) <= MIN_BLOCKS || !staysWhole(grid, mine, key(bi, bj))) continue;
      // The coast hoods keep their coast: a harbor block that is not on the east or the river, or
      // a boardwalk block off the south edge, is neither.
      if (to === 'boardwalk' && bj < GRID_J - 2) continue;
      if (to === 'harbor' && bi < GRID_I - 4) continue;
      grid.set(key(bi, bj), to);
    }
  }
  if (blocks) for (const block of blocks) block.hood = grid.get(key(block.bi, block.bj)) ?? null;
  return grid;
}

/** The hood of block (bi, bj), or null: the river, off the map, or not the metro. */
export const hoodOf = (bi, bj) => grid.get(key(bi, bj)) ?? null;

/** The hood a world point is in, by the block whose pitch cell it falls in. Roads take their north-west block's. */
export function hoodAt(x, z) {
  if (!grid.size) return null;
  let bi = 0;
  while (bi < GRID_I - 1 && x > lineX(bi + 1)) bi++;
  let bj = 0;
  while (bj < GRID_J - 1 && z > lineZ(bj + 1)) bj++;
  return hoodOf(bi, bj) ?? hoodOf(bi, bj + 1) ?? hoodOf(bi, bj - 1);
}

/** Every block index pair in a hood, `[bi, bj]`. */
export const hoodBlocks = (id) => [...grid.entries()].filter(([, h]) => h === id)
  .map(([k]) => k.split(',').map(Number));

/** A hood's own middle, in world units, and how far its furthest block is from it. */
function hoodExtent(id) {
  const cells = hoodBlocks(id).map(([bi, bj]) => blockBounds(bi, bj));
  const cx = cells.reduce((s, b) => s + b.cx, 0) / cells.length;
  const cz = cells.reduce((s, b) => s + b.cz, 0) / cells.length;
  const reach = Math.max(PITCH, ...cells.map((b) => Math.hypot(b.cx - cx, b.cz - cz)));
  return { cx, cz, reach };
}

/**
 * The tower generator's `centrality` for a block, by its hood: the hood's core value at the hood's
 * middle, falling to its edge value at its furthest block. Null where there is no hood.
 */
export function hoodCentrality(bi, bj) {
  const id = hoodOf(bi, bj);
  if (!id) return null;
  const [core, edge] = HOOD_DENSITY[id];
  const { cx, cz, reach } = hoodExtent(id);
  const b = blockBounds(bi, bj);
  const t = Math.min(1, Math.hypot(b.cx - cx, b.cz - cz) / reach);
  return core + (edge - core) * t;
}

/** The map as text, north at the top, one letter a block and `~` for the river: for logs and docs. */
export function hoodMapText() {
  const letterOf = Object.fromEntries(Object.entries(LETTER).map(([l, id]) => [id, l]));
  const rows = [];
  for (let bj = 0; bj < GRID_J; bj++) {
    let line = '';
    for (let bi = 0; bi < GRID_I; bi++) line += letterOf[hoodOf(bi, bj)] ?? '~';
    rows.push(line);
  }
  return rows.join('\n');
}
