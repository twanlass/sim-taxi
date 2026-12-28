import { squareBlock } from '../game/neighbors.js';
import { sightlineClear } from '../game/sightline.js';

// Where the fire hydrants stand. What happens when the taxi hits one is game/hydrants.js.
//
// On the kerb of a built block, away from its corners: that is where riders stand, and a rider waiting
// behind a wall of water is a rider nobody can see. Only where the camera has a clear line to them,
// which mostly means the two sides of a block that face it. City seed, so they are part of the map.

/** `?hydrants=classic` (headless `HYDRANTS=classic`): none of them. */
export const HYDRANTS_MODE = (typeof location !== 'undefined'
  ? new URLSearchParams(location.search).get('hydrants')
  : globalThis.process?.env?.HYDRANTS) === 'classic' ? 'classic' : 'on';

const MAX = 14;
/** In from the kerb line, as the post box stands (game/streetprops.js `PAVE_IN`). */
export const KERB_IN = 0.5;
/** Off the corner of the block, clear of the riders and their discs. */
const CORNER_ROOM = 4;
/** Between any two, so one line down a street is one geyser rather than three. */
const MIN_SEP = 13;
/** Goes at finding a clear spot along one side of a block. */
const TRIES = 6;

/**
 * `[{ x, z, nx, nz }]`: each spot, and the way out to its road.
 *
 * @param clear  (x, z, r) => nothing else standing within r
 */
export function planHydrants(rng, blocks, clear = () => true) {
  if (HYDRANTS_MODE === 'classic') return [];
  const spots = [];
  for (const block of blocks) {
    if (block.type !== 'built' || !block.bounds || !squareBlock(blocks, block)) continue;
    const { x0, x1, z0, z1 } = block.bounds;
    for (const [nx, nz] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) {
      const [lo, hi] = nx ? [z0, z1] : [x0, x1];
      for (let tries = 0; tries < TRIES; tries++) {
        const at = rng.range(lo + CORNER_ROOM, hi - CORNER_ROOM);
        const x = nx ? (nx > 0 ? x1 - KERB_IN : x0 + KERB_IN) : at;
        const z = nz ? (nz > 0 ? z1 - KERB_IN : z0 + KERB_IN) : at;
        if (!sightlineClear(x, 0.7, z) || !clear(x, z, 0.35)) continue;
        spots.push({ x, z, nx, nz });
        break;
      }
    }
  }
  for (let i = spots.length - 1; i > 0; i--) {
    const j = rng.int(0, i);
    [spots[i], spots[j]] = [spots[j], spots[i]];
  }
  const out = [];
  for (const s of spots) {
    if (out.length >= MAX) break;
    if (!out.some((o) => Math.hypot(o.x - s.x, o.z - s.z) < MIN_SEP)) out.push(s);
  }
  return out;
}
