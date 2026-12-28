import { makeRng } from '../util/rng.js';
import { GRID_I, lineX, halfRoadZ, SANDBAR, BANK_CORNER } from './grid.js';
import { KERB_H } from './ground.js';
import { KERB_IN } from './hydrants.js';
import { WATER_Y } from './river.js';
import { bankRuns, onCutCorner, planShore, shoreAt, shoreNormal, walkSlots } from './sandbar.js';
import { sightlineClear } from '../game/sightline.js';

// What stands along the two river banks for the taxi to knock over (Tyler, 2026-12-28: "river is prime
// space for mailboxes, hydrants, newspaper stands - destructibles"). The things themselves are the city's
// own: game/streetprops.js sprays the letters, papers and stools, and game/hydrants.js the water.
//
// Along the kerb, in the gaps between the trees, and only where the camera has a clear line. The café
// tables and the benches stand by the railing, in the slots city/sandbar.js leaves for them.

/** Of each along the kerbs, and how far apart two of the same must be. */
const KERBSIDE = [
  { kind: 'hydrant', count: 3, sep: 16 },
  { kind: 'mailbox', count: 3, sep: 16 },
  { kind: 'newsbox', count: 5, sep: 10 },
];
/** Two newspaper boxes to a stand, this far either side of its middle. */
const PAIR = 0.4;
/** A hydrant soaks the ground round it, so it keeps to where the bank is wide enough to hold the puddle. */
const HYDRANT_ROOM = 4.2;
/** From the railing to the middle of a bench. */
const BENCH_SET = 1.1;
const CANOPIES = ['riverwalkRed', 'riverwalkYellow', 'riverwalkBlue'];

/** The height of the bank at (x, z), or of the water past its edge; null away from the river. */
export function bankFloor(x, z) {
  const run = SANDBAR ? bankRuns().find((r) => {
    const inland = (z - r.kerb) * r.side;
    return inland <= 0 && x > r.road[0] && x < r.road[1] && (r.side < 0 ? z < 0.5 * (r.bank + shoreAt(x).z1) : z > 0.5 * (r.bank + shoreAt(x).z0));
  }) : null;
  if (!run || onCutCorner(x, z)) return null;
  return (z - run.waterAt(x)) * run.side >= 0 ? KERB_H + 0.01 : WATER_Y;
}

/**
 * `{ props, hydrants }`: a plan for `createStreetProps` and one for `createHydrants`. City seed, on a
 * stream of its own, after the sightline field exists.
 */
export function planRiverwalk() {
  const none = { props: [], hydrants: [] };
  if (!SANDBAR || !planShore()) return none;
  const { isle } = planShore();
  const rng = makeRng(Math.round(Math.abs(isle.x * 811 + isle.z * 173)) + 89);
  // Short of the ring roads: past them is the fog.
  const inView = (x) => x > lineX(0) + halfRoadZ(0) + 2 && x < lineX(GRID_I) - halfRoadZ(GRID_I) - 2;
  // A piece that lands past the railing goes under (the water is opaque from above).
  const floor = (x, z) => { const y = bankFloor(x, z); return y === null ? 0 : y === WATER_Y ? WATER_Y - 0.6 : y; };
  const props = [];
  const kerbside = [];
  for (const run of bankRuns()) {
    const toWater = -run.side;
    const slots = walkSlots(run);
    for (const { x, w, kind } of slots) {
      if (run.side < 0 && kind === 1 && w > 4 && inView(x)) {
        props.push({ kind: 'cafe', x, z: run.waterAt(x) - toWater * 1.6, canopy: rng.pick(CANOPIES), paved: true, floor });
      }
      if (run.side < 0 && (kind === 3 || (kind === 1 && w <= 4)) && inView(x)) {
        // Square to the railing where it stands, looking over it, however the bank is bending there.
        const [nx, nz] = shoreNormal(x, run.side);
        const l = Math.hypot(nx, nz);
        props.push({
          kind: 'bench', x: x - (nx / l) * BENCH_SET, z: run.waterAt(x) - (nz / l) * BENCH_SET,
          turn: Math.atan2(nx, nz), paved: true, floor,
        });
      }
      const at = x + 1.5;
      const z = run.kerb + toWater * KERB_IN;
      if (!inView(at) || at < run.road[0] + BANK_CORNER + 1 || at > run.road[1] - BANK_CORNER - 1) continue;
      if (sightlineClear(at, 0.7, z)) kerbside.push({ x: at, z, w, nz: run.side });
    }
  }
  for (let i = kerbside.length - 1; i > 0; i--) {
    const j = rng.int(0, i);
    [kerbside[i], kerbside[j]] = [kerbside[j], kerbside[i]];
  }
  const taken = [];
  const hydrants = [];
  // The model faces +X. Both banks are seen from +Z, so on either one that is the way its front goes.
  const turn = -Math.PI / 2;
  for (const { kind, count, sep } of KERBSIDE) {
    for (const s of kerbside) {
      if (taken.filter((t) => t.kind === kind).length >= count) break;
      if (taken.some((t) => Math.hypot(t.x - s.x, t.z - s.z) < (t.kind === kind ? sep : 2.5))) continue;
      if (kind === 'hydrant' && s.w < HYDRANT_ROOM) continue;
      taken.push({ kind, ...s });
      if (kind === 'hydrant') hydrants.push({ x: s.x, z: s.z, nx: 0, nz: s.nz });
      else if (kind === 'newsbox') for (const o of [-PAIR, PAIR]) props.push({ kind, x: s.x + o, z: s.z, turn, paved: true, floor });
      else props.push({ kind, x: s.x, z: s.z, turn, paved: true, floor });
    }
  }
  return { props, hydrants };
}
