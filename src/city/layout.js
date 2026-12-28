import {
  GRID_I, GRID_J, blockBounds, blockBoundsUnpaved, bankShift, BANK_LAND, HALF_SPAN_X, HALF_SPAN_Z, isRiverBlock, segmentKey,
  setArterialLines, setClosedSegments, setParkBlocks, setRiverRow, BIG_CITY, setParkwayMid,
  SIDEWALK_EXTRA, METRO,
} from './grid.js';
import { planHoods, hoodCentrality, hoodOf, HOOD_IDS } from './metro.js';

/** A block's kerb-to-kerb bounds less the extra pavement (`SIDEWALK_EXTRA`): what its lots are carved from. */
export function lotBoundsOf(b, e = SIDEWALK_EXTRA) {
  const x0 = b.x0 + e; const x1 = b.x1 - e; const z0 = b.z0 + e; const z1 = b.z1 - e;
  return { x0, z0, x1, z1, cx: (x0 + x1) / 2, cz: (z0 + z1) / 2 };
}
import { planCentralPark } from './centralpark.js';
import { drawbridgeLine, planRiver, setRiverCrossings } from './river.js';
import { roadNetFromGrid, setCityNetwork } from './roadnet.js';
import { installBends, planBends } from './yjunction.js';
import { chooseGarageBlock } from './garage.js';
import { chooseBurgerBlock } from './burgerjoint.js';
import { chooseGraveyardBlock, planGraveyardPair, GRAVEYARD_MODE } from './graveyard.js';
import { chooseRoadsideBlock, ROADSIDE_MODE } from './roadside.js';
import { clearPlantedCrowns } from './props.js';
import { configureSignals } from '../sim/traffic.js';

/** How many set pieces each hood's kit is asked for, and the share of its other blocks its fillers take. */
export const KIT_LANDMARKS = 6;
// All of it: with 30% left to the tower generator a hood read as the island with a few set pieces
// in it (three kit blocks in old town on seed 296). A hood is its kit; downtown is the towers.
export const KIT_FILL = 1;

// The metro's two-block venues and the hoods each may stand in, best first (city/hoods/venues.js).
const VENUES_ON = typeof location !== 'undefined'
  ? new URLSearchParams(location.search).get('venues') !== 'classic'
  : globalThis.process?.env?.VENUES !== 'classic';
const VENUE_HOODS = [
  ['venue-bowl', ['uptown', 'boardwalk', 'oldtown', 'campus']],
  ['venue-airport', ['industrial', 'harbor']],
];
// The civic buildings, one block each (city/hoods/civic.js), and the hoods each may stand in. Planned
// with the venues and under the same switch.
const CIVIC_HOODS = [
  ['civic-police', ['downtown', 'uptown', 'oldtown']],
  ['civic-hospital', ['uptown', 'campus', 'downtown']],
  ['civic-fire', ['oldtown', 'chinatown', 'industrial', 'downtown']],
];

/**
 * Hand the metro's hood blocks to their kits (city/hoods/index.js): `block.type = 'hood'` takes a
 * block out of the tower generator's hands the way `'garage'` does, and `block.kit` says what goes
 * there: `{ hood, slot: 'landmark', index }` for one of the hood's set pieces, or
 * `{ hood, slot: 'filler', index }` for an ordinary block in its look. Downtown keeps its towers.
 *
 * **Last, and without a draw.** Every one-per-city landmark above has already taken its block, so
 * this only ever claims what is left; and which blocks it claims is hashed off their own position,
 * so adding a hood or changing a share moves nothing the layout stream decided.
 *
 * Not every block: `KIT_FILL` of a hood's remainder goes to its fillers and the rest stays with the
 * tower generator at the hood's density, which is what keeps a hood a neighbourhood of this city
 * rather than a theme park dropped into it. A block a Y or V has bent, joined or left at the foot
 * of its stem is left alone: its kerb is a curve, or its platform is not its own, and a kit builds
 * to a square.
 */
function reserveKitBlocks(blocks) {
  const nearBend = (b) => blocks.bends.some((bend) => bend.upper.includes(b) || bend.lower.includes(b)
    || bend.footBlocks.includes(b));
  const order = (b) => Math.abs(Math.sin(b.bounds.cx * 12.9898 + b.bounds.cz * 78.233) * 43758.5453) % 1;
  for (const hood of HOOD_IDS) {
    if (hood === 'downtown') continue;
    const free = blocks.filter((b) => b.hood === hood && b.type === 'built' && !nearBend(b));
    // Set pieces first, spread out: each next one is the free block furthest from those chosen, the
    // first by hash. Four clustered on one corner of a hood is one landmark and three props.
    const marks = [];
    const pool = [...free].sort((a, b) => order(a) - order(b));
    while (marks.length < Math.min(KIT_LANDMARKS, Math.ceil(free.length / 2)) && pool.length) {
      const far = (b) => (marks.length
        ? Math.min(...marks.map((m) => Math.hypot(m.bounds.cx - b.bounds.cx, m.bounds.cz - b.bounds.cz)))
        : -order(b));
      pool.sort((a, b) => far(b) - far(a));
      marks.push(pool.shift());
    }
    marks.forEach((b, index) => { b.type = 'hood'; b.kit = { hood, slot: 'landmark', index }; });
    const fill = Math.round(pool.length * KIT_FILL);
    pool.sort((a, b) => order(a) - order(b));
    pool.slice(0, fill).forEach((b, index) => { b.type = 'hood'; b.kit = { hood, slot: 'filler', index }; });
  }
  blocks.kitBlocks = blocks.filter((b) => b.type === 'hood');
}

// Decides what each block *is* before anything is built. Ground, buildings and props all read
// this, so a park is a park in every system rather than three subsystems each rolling their own
// dice and disagreeing.

/**
 * Density falls off from the centre, which is what gives a generated city a downtown instead of
 * a uniform mat of identical towers. Parks are more likely out in the cheaper suburbs.
 *
 * `accept(bends)` lets a caller that is rerolling turn a city down on its angled junctions, and get
 * null for it: before the network is baked, which is three quarters of what a layout costs.
 */
export function createLayout(rng, { accept = () => true } = {}) {
  // A new layout is a new city, so the last one's trees are no longer anybody's (`plantedCrowns`).
  clearPlantedCrowns();
  // Nor are its Y and V: the plan below has to read a square grid.
  installBends([]);

  // --- Arterials, first ------------------------------------------------------
  // Road hierarchy is a property of the city, so it is decided here alongside the blocks and
  // handed to the signal model. Two main streets, one per axis, drawn from the middle lines so
  // they genuinely run *through* the city rather than skirting an edge. Four arterials (the
  // previous count) meant most junctions had an arterial on at least one axis, which flattened
  // the hierarchy back out. Each gets a coordinated direction of travel, so the map has a grain:
  // some streets simply move better than others, and in one direction more than the other.
  //
  // This runs **before** anything else because an arterial is a third wider than a side street
  // and takes that width out of the blocks either side of it — so `blockBounds` cannot answer
  // until `setArterialLines` has been told. See the divided-arterial note in `grid.js`.
  const middle = () => (rng.chance(0.5) ? 2 : 3);

  // **The metro has four** (`?city=metro`): one main street a third of the way in from each coast
  // on each axis, so no block is more than two streets from a road that moves. One a side is what
  // the 5 × 5 island carries per 25 blocks, and four across 100 is the same share. The two that run
  // north-south are lines 3 and 7 on every seed, because both carry a bridge (city/river.js) and
  // the L rides the first; the two that run east-west keep off the river's own two lines and roll
  // which of two lines they take on each bank. A separate branch, with its own draws: the metro is
  // a different city, and nothing pins its stream to the island's.
  const metroX = () => {
    const mid = Math.floor(GRID_J / 2);              // the river's row, as `middleRow` puts it
    return [mid - (rng.chance(0.5) ? 2 : 3), mid + 1 + (rng.chance(0.5) ? 2 : 3)];
  };
  const arterialX = new Set(METRO ? metroX() : [middle()]);   // runs east-west
  const arterialZ = new Set(METRO ? [3, GRID_I - 3] : [middle()]);   // runs north-south
  const dirX = new Map([...arterialX].map((j) => [j, rng.chance(0.5) ? 1 : -1]));
  const dirZ = new Map([...arterialZ].map((i) => [i, rng.chance(0.5) ? 1 : -1]));

  setArterialLines({ x: arterialX, z: arterialZ });
  configureSignals({ arterialX, arterialZ, dirX, dirZ });

  // --- The river, second ------------------------------------------------------
  //
  // After the arterials, because the channel's width is the gap between the two roads either side
  // of it and one of those may be a main street (`riverBanks` reads `halfRoadX`). Before everything
  // below, for two reasons that both bite: the crossings with no bridge are **closed segments**, so
  // they have to be in hand before `setClosedSegments` runs, and a park district must not be able
  // to claim a row that is water or to close a crossing on top of one already closed.
  //
  // See city/river.js for which crossings bridge and why the two ring roads always do.
  const river = planRiver(rng);
  setRiverRow(river.row);
  setRiverCrossings(river.crossings);

  // The metro's neighbourhoods, as soon as there is a river to lay them either side of: the parks
  // below are spread across them and the density reads them. One draw for the borders' salt, and
  // only in the metro, so the island's stream is what it was. See city/metro.js.
  planHoods(null, river, METRO ? rng.int(0, 999983) : 0);

  // A park district is two adjacent blocks *plus the road that used to separate them*, merged
  // into one solid green mass. Leaving the road in place produced two parks either side of a
  // street, which still reads as the same repeating grid. Closing the segment is what actually
  // breaks the rhythm — and it means the road genuinely isn't there, so traffic routes around it
  // rather than driving through a park.
  const parkCells = new Map();   // "bi,bj" -> district id
  const districts = [];
  const closed = [];

  // `?city=big` lays a 2 × 2 central park with a curving road through it first, then the usual two
  // districts round it — see city/centralpark.js. Its lawns are too narrow for the skatepark, so
  // the districts are where that still goes.
  //
  // **The metro has one too, and not in the middle**: its middle is downtown, and what the big park
  // is for there is a road that is not straight (Tyler, 2026-12-26: "Jumps, curvy roads, parks").
  // So it takes four blocks of one hood: the campus's by choice, where it is the college green (and
  // the template in city/metro.js gives that hood two blocks more than the others to pay for it),
  // and otherwise whichever of the quiet ones has the room, off the east and west ring
  // roads so both ends of the drive are junctions with somewhere to go.
  const parkHoodOrder = ['campus', 'uptown', 'oldtown', 'chinatown'];
  const metroPark = () => {
    for (const hood of parkHoodOrder) {
      const park = planCentralPark(rng, {
        arterialX, arterialZ,
        allow: (bi, bj) => bi > 0 && bi + 2 < GRID_I
          && [[0, 0], [1, 0], [0, 1], [1, 1]].every(([di, dj]) => hoodOf(bi + di, bj + dj) === hood),
      });
      if (park) return { park, hood };
    }
    return null;
  };
  const metroParkAt = METRO ? metroPark() : null;
  const centralPark = BIG_CITY ? planCentralPark(rng, { arterialX, arterialZ }) : metroParkAt?.park ?? null;
  const centralCells = new Set(centralPark ? centralPark.cells.map(([bi, bj]) => `${bi},${bj}`) : []);
  if (centralPark) closed.push(...centralPark.closed);
  setParkwayMid(centralPark ? centralPark.C : null);
  // Four in the metro, beside its big park: the island's two parks and a pocket in 25 blocks is one
  // in five green, and four pairs, the big park's four and the pocket parks below come to 16 or so
  // in 100. Six pairs was tried first and left a fifth of the map lawn and the kits 27 blocks
  // between seven hoods. Each in a hood of its own, and never downtown, which is
  // where the towers are the point; the two blocks of a pair share a hood so a park never straddles
  // a border and reads as belonging to neither side.
  const DISTRICT_COUNT = METRO ? 4 : 2;
  const parkHoods = new Set(['downtown']);
  // ...nor in the hood that has the big park: one more would make it a hood of lawns.
  if (metroParkAt) parkHoods.add(metroParkAt.hood);

  for (let n = 0; n < DISTRICT_COUNT; n++) {
    for (let attempt = 0; attempt < 60; attempt++) {
      const horizontal = rng.chance(0.5);
      const bi = rng.int(0, horizontal ? GRID_I - 2 : GRID_I - 1);
      const bj = rng.int(0, horizontal ? GRID_J - 1 : GRID_J - 2);
      const a = [bi, bj];
      const b = horizontal ? [bi + 1, bj] : [bi, bj + 1];
      if (parkCells.has(`${a[0]},${a[1]}`) || parkCells.has(`${b[0]},${b[1]}`)) continue;
      if (centralCells.has(`${a[0]},${a[1]}`) || centralCells.has(`${b[0]},${b[1]}`)) continue;
      // Not on the water, and not straddling it. A district lays one platform across both its
      // blocks and the road between them, so a vertical pair spanning the bank would pave over the
      // river; and closing the road between them would close a crossing that may be a bridge.
      if (isRiverBlock(a[0], a[1]) || isRiverBlock(b[0], b[1])) continue;
      if (METRO) {
        const hood = hoodOf(a[0], a[1]);
        if (hood !== hoodOf(b[0], b[1]) || parkHoods.has(hood)) continue;
        parkHoods.add(hood);
      }

      const id = districts.length;
      parkCells.set(`${a[0]},${a[1]}`, id);
      parkCells.set(`${b[0]},${b[1]}`, id);

      // The road between the pair, named by the two intersections at its ends.
      closed.push(horizontal
        ? segmentKey(bi + 1, bj, bi + 1, bj + 1)
        : segmentKey(bi, bj + 1, bi + 1, bj + 1));

      const ba = blockBounds(a[0], a[1]);
      const bb = blockBounds(b[0], b[1]);
      districts.push({
        id,
        bounds: {
          x0: Math.min(ba.x0, bb.x0), x1: Math.max(ba.x1, bb.x1),
          z0: Math.min(ba.z0, bb.z0), z1: Math.max(ba.z1, bb.z1),
          cx: (Math.min(ba.x0, bb.x0) + Math.max(ba.x1, bb.x1)) / 2,
          cz: (Math.min(ba.z0, bb.z0) + Math.max(ba.z1, bb.z1)) / 2,
        },
        // What the position hashes below read, so a wider pavement does not reshuffle the city.
        hashAt: (() => {
          const ua = blockBoundsUnpaved(a[0], a[1]);
          const ub = blockBoundsUnpaved(b[0], b[1]);
          return {
            cx: (Math.min(ua.x0, ub.x0) + Math.max(ua.x1, ub.x1)) / 2,
            cz: (Math.min(ua.z0, ub.z0) + Math.max(ua.z1, ub.z1)) / 2,
          };
        })(),
      });
      break;
    }
  }

  // Normalised by the map's own half-diagonal, which stopped being `HALF_SPAN * SQRT2` when the
  // two axes came apart. Taken per axis rather than off the longer one: centrality is "how far in
  // from the edge is this", and the edge is nearer on the short axis.
  const offCentre = (bi, bj) => {
    const { cx, cz } = blockBounds(bi, bj);
    return Math.hypot(cx / HALF_SPAN_X, (cz - bankShift(bj)) / (HALF_SPAN_Z - BANK_LAND)) / Math.SQRT2;
  };

  // **The core is where the nearest block is, not where the origin is.** With an even number of
  // rows the map's centre falls *between* two of them, so no block can stand on it: at six rows
  // the most central block is half a row out and a raw distance tops out at 0.82 rather than 1,
  // which quietly takes two units off the tallest tower in the city and with it the helipad the
  // helicopter lands on. Measuring from the nearest a block can actually get keeps "1 at the core"
  // true of whatever grid this is handed — and on an odd grid, where a block does sit on the
  // origin, `floor` is 0 and this is exactly the arithmetic it always was.
  let floorDist = Infinity;
  for (let bi = 0; bi < GRID_I; bi++) {
    for (let bj = 0; bj < GRID_J; bj++) floorDist = Math.min(floorDist, offCentre(bi, bj));
  }
  const centralityOf = (bi, bj) => {
    // The metro's density is its hoods', not one falloff from the middle (city/metro.js).
    if (METRO) return hoodCentrality(bi, bj) ?? 0;
    const distance = (offCentre(bi, bj) - floorDist) / (1 - floorDist);
    // 1 at the core, ~0 at the corners.
    return Math.max(0, 1 - distance * 1.55);
  };

  // **The graveyard, as a double block** — two blocks and the road between them, the way a park
  // district is, so the road has to be closed here with the districts' rather than at the end with
  // the depot's. Planned without a draw (see `planGraveyardPair`), so nothing above or below moves
  // but the blocks it takes and the road it closes. `?graveyard=single` plans nothing here and takes
  // one block at the end instead.
  const gravePair = GRAVEYARD_MODE === 'double' ? planGraveyardPair({
    taken: (bi, bj) => parkCells.has(`${bi},${bj}`) || centralCells.has(`${bi},${bj}`),
    isWater: isRiverBlock,
    arterialZ,
    centrality: centralityOf,
    districts,
  }) : null;
  const graveCells = new Set(gravePair ? gravePair.cells.map(([bi, bj]) => `${bi},${bj}`) : []);
  if (gravePair) closed.push(gravePair.closed);

  // **The venues** (`?city=metro`, city/hoods/venues.js; `?venues=classic` plans none): the concert
  // bowl and the airport, each a pair of blocks in one row with the street between them closed and
  // built over. The graveyard's plan with a different tenant, and for a different reason: Tyler,
  // 2026-12-27, "it just still looks like a giant grid ... we need to continue to play with sort of
  // like 2-block stuff". No draw: the pair is the first by hash in the first hood on its list that
  // has one free, never across a main street (the L and the median) and never on the water.
  const venueCells = new Map();   // "bi,bj" -> { id, part, cells }
  if (METRO && VENUES_ON) {
    const takenV = (bi, bj) => parkCells.has(`${bi},${bj}`) || centralCells.has(`${bi},${bj}`)
      || graveCells.has(`${bi},${bj}`) || venueCells.has(`${bi},${bj}`) || isRiverBlock(bi, bj);
    for (const [id, hoods] of VENUE_HOODS) {
      const pairs = [];
      for (let bi = 0; bi + 1 < GRID_I; bi++) {
        for (let bj = 0; bj < GRID_J; bj++) {
          const hood = hoodOf(bi, bj);
          if (!hoods.includes(hood) || hoodOf(bi + 1, bj) !== hood) continue;
          if (takenV(bi, bj) || takenV(bi + 1, bj) || arterialZ.has(bi + 1)) continue;
          const at = blockBoundsUnpaved(bi, bj);
          pairs.push({ bi, bj, rank: hoods.indexOf(hood), key: Math.abs(Math.sin(at.cx * 53.117 + at.cz * 7.913) * 43758.5453) % 1 });
        }
      }
      pairs.sort((p, q) => p.rank - q.rank || p.key - q.key);
      const pick = pairs[0];
      if (!pick) continue;
      const cells = [[pick.bi, pick.bj], [pick.bi + 1, pick.bj]];
      cells.forEach(([bi, bj], part) => venueCells.set(`${bi},${bj}`, { id, part, cells }));
      closed.push(segmentKey(pick.bi + 1, pick.bj, pick.bi + 1, pick.bj + 1));
    }
    // The civic buildings: one free block each, the first by hash in the first hood on the list
    // that has one. They close nothing, so the only thing they change is who builds on the block.
    for (const [id, hoods] of CIVIC_HOODS) {
      const cells = [];
      for (let bi = 0; bi < GRID_I; bi++) {
        for (let bj = 0; bj < GRID_J; bj++) {
          const hood = hoodOf(bi, bj);
          if (!hoods.includes(hood) || takenV(bi, bj)) continue;
          const at = blockBoundsUnpaved(bi, bj);
          cells.push({ bi, bj, rank: hoods.indexOf(hood), key: Math.abs(Math.sin(at.cx * 31.71 + at.cz * 17.393 + id.length) * 43758.5453) % 1 });
        }
      }
      cells.sort((p, q) => p.rank - q.rank || p.key - q.key);
      const pick = cells[0];
      if (pick) venueCells.set(`${pick.bi},${pick.bj}`, { id, part: 0, cells: [[pick.bi, pick.bj]] });
    }
  }

  // The river's bridgeless crossings join the districts' closures: from here down nothing knows
  // the difference between a road a park built over and a road with a river across it.
  setClosedSegments([...closed, ...river.closed]);

  const blocks = [];

  for (let bi = 0; bi < GRID_I; bi++) {
    for (let bj = 0; bj < GRID_J; bj++) {
      const centrality = centralityOf(bi, bj);

      // A district claim wins; otherwise the occasional lone pocket park out in the suburbs.
      const central = centralCells.has(`${bi},${bj}`);
      const districtId = central ? 'central' : parkCells.get(`${bi},${bj}`);
      const inDistrict = districtId !== undefined;
      const isPark = inDistrict || rng.chance(0.02 + (1 - centrality) * 0.03);
      // ...and the river row is neither. Typed rather than filtered out of the array, so that every
      // generator downstream skips it by the rule it already has — `createBuildings` walks `'built'`
      // blocks, `createProps` walks `'park'` ones, and neither needs to learn about water.
      //
      // The park roll still happens on a river block, and is thrown away. That is deliberate: it
      // keeps this loop's draw from the rng stream the same shape for every seed regardless of
      // which row the river landed on, so moving the river does not reshuffle the whole city.
      const water = isRiverBlock(bi, bj);

      blocks.push({
        bi,
        bj,
        bounds: blockBounds(bi, bj),
        lotBounds: lotBoundsOf(blockBounds(bi, bj)),
        // The graveyard's two blocks still roll for a park above, and throw it away — the river's
        // reason: the draw stays the same shape for every seed wherever the graveyard landed.
        type: water ? 'river' : graveCells.has(`${bi},${bj}`) ? 'graveyard' : venueCells.has(`${bi},${bj}`) ? 'hood'
          : isPark ? 'park' : 'built',
        districtId: water || !inDistrict ? null : districtId,
        districtBounds: water || !inDistrict ? null
          : central ? centralPark.bounds : districts[districtId].bounds,
        centrality,
        hood: hoodOf(bi, bj),
      });
    }
  }

  // **One more pocket park, always.** The two districts now carry the statue, the pond, the
  // basketball court and the skatepark between them, and the lone pocket park above is a 2–5% roll
  // that most cities never win — so the city's open lawn had all been built on. This hands one
  // built block back to the grass: off downtown (a park in the middle of the towers punches a hole
  // in the skyline rather than adding green), and not touching another park on any side or corner,
  // so it reads as a separate green rather than as a district's ragged edge.
  //
  // **Without a draw.** Every generator downstream reads this stream after here, so a draw would
  // move the depot and the burger joint on every seed. Which candidate wins is hashed off the
  // districts' positions instead — already a fact about this city, and different from one city to
  // the next.
  // A venue's two blocks carry its kit claim from here on: `part` 0 builds the piece on the pair's
  // whole lot (`kit.bounds`), `part` 1 is spoken for and builds nothing.
  for (const b of blocks) {
    const v = venueCells.get(`${b.bi},${b.bj}`);
    if (!v) continue;
    const lots = v.cells.map(([bi, bj]) => blockBounds(bi, bj));
    const x0 = Math.min(...lots.map((p) => p.x0)); const x1 = Math.max(...lots.map((p) => p.x1));
    const z0 = Math.min(...lots.map((p) => p.z0)); const z1 = Math.max(...lots.map((p) => p.z1));
    b.kit = { hood: b.hood, slot: 'venue', venue: v.id, part: v.part, bounds: { x0, x1, z0, z1, cx: (x0 + x1) / 2, cz: (z0 + z1) / 2 } };
  }
  const isGreen = (bi, bj) => blocks.some((b) => b.bi === bi && b.bj === bj && b.type === 'park');
  const spare = blocks.filter((b) => b.type === 'built' && b.centrality < 0.6
    && ![-1, 0, 1].some((di) => [-1, 0, 1].some((dj) => isGreen(b.bi + di, b.bj + dj))));
  if (spare.length) {
    const key = districts.reduce((sum, d, k) => sum + (k + 1) * (d.hashAt.cx * 12.9898 + d.hashAt.cz * 78.233), 0);
    const frac = Math.abs(Math.sin(key) * 43758.5453) % 1;
    spare[Math.min(spare.length - 1, Math.floor(frac * spare.length))].type = 'park';
  }

  // Install the green blocks the same way the closures above were installed. A park is a fact about
  // the ground that anything placing a marker on a kerb has to be able to ask about without holding
  // this array — see `isParkBlock`.
  setParkBlocks(blocks.filter((block) => block.type === 'park'));

  blocks.districts = districts;
  // Handed to the ground mesh so the arterials are actually visible: a main street the player
  // can't identify is just an invisible timing tweak. The coordinated directions ride along too —
  // `configureSignals` needs them, and so does the road network's signal bake, which derives each
  // junction's offset from how far along the wave it sits.
  blocks.arterials = { x: arterialX, z: arterialZ, dirX, dirZ };
  blocks.closedSegments = closed;
  blocks.centralPark = centralPark;
  blocks.river = river;

  // The taxi's depot, and the block it takes out of the tower generator's hands. Chosen **last**,
  // after every other draw in this function, so adding it cannot reshuffle a single park or
  // arterial — the generators downstream all run their own offset stream (see architecture.md), so
  // a draw here is genuinely free.
  //
  // A whole block rather than a lot: the depot needs a forecourt to pull out of, and reserving a
  // footprint inside a block that `splitLot` is about to divide leaves the building generator a
  // sliver it will happily put a tower on. `null` is a real answer — a city with nowhere to put
  // one opens without the vignette rather than not opening. See city/garage.js.
  // In the metro it is a downtown block: the run opens at the depot, and a first fare out on the
  // boardwalk is a minute's drive from most of the map.
  const garage = chooseGarageBlock(rng, blocks, METRO ? (b) => b.hood === 'downtown' : null);
  if (garage) garage.type = 'garage';
  blocks.garageBlock = garage ?? null;

  // ...and the burger joint, drawn after it and for the same three reasons: it needs a whole block
  // rather than a lot inside one, `null` is a real answer, and drawing it last means adding it
  // cannot reshuffle a park, an arterial, a tower or the depot. It reads the depot's block as
  // already spoken for, since the line above has set its `type` — which is also why the order of
  // these two is not free. See city/burgerjoint.js.
  const burger = chooseBurgerBlock(rng, blocks);
  if (burger) burger.type = 'burger';
  blocks.burgerBlock = burger ?? null;

  // ...and the graveyard, after both and for the same reasons: a whole block, `null` a real answer,
  // and drawn last so that adding it moves nothing above. It reads the depot's and the joint's
  // blocks as spoken for so the three landmarks don't clump. `?graveyard=classic` skips the draw
  // and leaves the block to the towers. See city/graveyard.js.
  // In double mode the pair was planned above; this is the `?graveyard=single` path.
  if (GRAVEYARD_MODE === 'single') {
    const single = chooseGraveyardBlock(rng, blocks);
    if (single) single.type = 'graveyard';
    blocks.graveyardBlock = single ?? null;
  } else if (gravePair) {
    // One record for the whole lot, shaped like a block so `createGraveyard` takes either: the
    // first block's indices, and bounds spanning both blocks and the road between them.
    const [a, b] = gravePair.cells.map(([bi, bj]) => blocks.find((k) => k.bi === bi && k.bj === bj));
    const x0 = Math.min(a.bounds.x0, b.bounds.x0);
    const x1 = Math.max(a.bounds.x1, b.bounds.x1);
    const z0 = Math.min(a.bounds.z0, b.bounds.z0);
    const z1 = Math.max(a.bounds.z1, b.bounds.z1);
    blocks.graveyardBlock = {
      bi: a.bi, bj: a.bj, type: 'graveyard', double: true, blocks: [a, b],
      centrality: Math.max(a.centrality, b.centrality),
      bounds: { x0, x1, z0, z1, cx: (x0 + x1) / 2, cz: (z0 + z1) / 2 },
    };
  } else {
    blocks.graveyardBlock = null;
  }

  // ...and the roadside business (a car wash, or a gas station on `?roadside=gas`), last of all and
  // for the same reasons: a whole block, `null` a real answer, and drawn after everything above so
  // adding it moves no park, landmark or arterial. It reads the other landmarks' blocks as spoken
  // for. Both businesses take the same block, so switching between them moves nothing else.
  // `?roadside=classic` skips the draw. See city/roadside.js.
  const roadside = ROADSIDE_MODE !== 'classic' ? chooseRoadsideBlock(rng, blocks) : null;
  if (roadside) roadside.type = 'roadside';
  blocks.roadsideBlock = roadside ?? null;

  // ...and the Y and the V intersections, which need to know every block above to find junctions none of
  // them is using. No draw, so the seed's city is the same one with angled junctions in it. Most of
  // them close a street or three, which `planBends` adds to the closures and tells the grid about.
  const shut = [...closed, ...river.closed];
  const taken = shut.length;
  blocks.bends = planBends(blocks, shut, drawbridgeLine());
  closed.push(...shut.slice(taken));
  if (!accept(blocks.bends)) return null;
  // The two blocks a V cuts back to triangles carry no buildings: a lawn each (`plantGreen` in
  // city/yjunction.js). A type of its own, so nothing that builds on a block or furnishes a park takes them.
  for (const bend of blocks.bends) if (bend.kind === 'v') for (const b of bend.lower) b.type = 'green';

  if (METRO) reserveKitBlocks(blocks);

  // Bake the road network for the city just decided, and install it as *the* network. Everything
  // above — the closures, the arterials, their coordinated directions — is exactly the input it
  // needs, so this is the one place in the codebase that has it all in hand. Callers get the
  // network by asking `cityNetwork()` rather than by being handed one.
  setCityNetwork(roadNetFromGrid(blocks));

  return blocks;
}
