import { GRID_J, halfRoadX, halfRoadZ, layBy, lineX, lineZ } from './grid.js';

// The loading bay on the west ring road (`LAY_BYS`, city/blockswaps.js): the kerb swings out from the road, runs along
// beside it and comes back, and the walk goes round behind (Tyler, 2026-12-30: "lets add a little loading zone here", on
// a sketch of an "asphalt indent for pull up traffic"). Past it the walk runs on south into the fog.
//
// It is cut out of the land beside the river's bend (`createBankLand`, city/sandbar.js), which asks here for the line of
// its kerb. No lane goes in, so the traffic does not know about it; the taxi can.

/** How far out into the clouds the land runs on from the south ring road. */
const LAND = 24;

const westKerb = () => lineX(0) - halfRoadZ(0);
const southKerb = () => lineZ(GRID_J) + halfRoadX(GRID_J);

/** How far out from the road's own kerb the bay's stands at z, and how fast that changes. */
function outAt({ z0, z1, depth, flare }, z) {
  const u = Math.max(0, Math.min(1, Math.min(z - z0, z1 - z) / flare));
  const way = z - z0 < z1 - z ? 1 : -1;
  return [depth * u * u * (3 - 2 * u), (way * depth * 6 * u * (1 - u)) / flare];
}

/** The bay, with the line it is cut from: `{ z0, z1, depth, flare, x }`, or null. */
export const bayPlan = () => { const b = layBy(); return b && { ...b, x: westKerb() }; };

/** The far edge of the land the walk stands on. */
export const bayLandEnd = () => southKerb() + LAND;

/**
 * The kerb, `inset` in from the road: straight up out of the clouds south of the city, past the bay and on to `z0`, where
 * the ring road's own takes over. (It turned the map's corner with the road first: "kll the dog leg south".)
 */
export function bayKerb(inset) {
  const b = bayPlan();
  const n = Math.ceil((b.z1 - b.z0) / 0.5);
  return [
    [b.x - inset, bayLandEnd()],
    ...Array.from({ length: n + 1 }, (_, k) => {
      const z = b.z1 + ((b.z0 - b.z1) * k) / n;
      const [w, slope] = outAt(b, z);
      const l = Math.hypot(1, slope);
      return [b.x - w - inset / l, z - (slope * inset) / l];
    }),
  ];
}

/** Whether (x, z) is on the bay's asphalt. */
export function inBay(x, z) {
  const b = bayPlan();
  return !!b && x <= b.x && z > b.z0 && z < b.z1 && x > b.x - outAt(b, z)[0];
}
