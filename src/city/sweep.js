// A street that leaves its line and sweeps into the ring road: one hand-placed bend (`ROAD_SWEEPS` in
// city/blockswaps.js), beside the Y and the V the generator finds for itself (city/yjunction.js).
//
// The street runs along Z at line `i`, from junction (i, j) down to the ring at (i, j + 1). It leaves the
// first dead straight and arrives at the ring `angle` off its line, toward +X, so the ring junction
// slides along the ring by `shift`. As with the Y nothing about the grid changes: same (i, j), same
// neighbours, same direction codes. Only the ground moves. The block on the inside of the bend loses a
// curved bite, and the park on the outside grows out to the new kerb (Tyler's sketch, 2026-12-30).
//
// The plan answers the same questions the Y's does, so the ground, the lamps, the grass, the road wear and
// the tap test take it without knowing which kind it is. The frame here is `x` off the street's line and
// `t` down it from junction (i, j).
import {
  GRID_J, HALF_ROAD, PARK_WALK, PITCH, SIDEWALK_EXTRA, isArterialZ, isSegmentClosed, DIR,
  lineX, lineZ, segmentKey,
} from './grid.js';
import { roundOutline } from './yjunction.js';

/**
 * How far off its line the street arrives, in degrees, when the data does not say. 45 puts the inner kerb at the
 * middle of the block's far side, as sketched, and still leaves it a lot.
 */
export const SWEEP_ANGLE = 45;
/** What the junction it makes has room for: driven at 10 to 38 clean, and at 48 cars cut 1.7 across it to the corner. */
export const SWEEP_LIMITS = [10, 46];
const GREEN_IN = 0.15 + PARK_WALK;

export function buildSweep({ i, j, angle = SWEEP_ANGLE }, blocks) {
  const bend = (angle * Math.PI) / 180;
  const at = (bi, bj) => blocks.find((b) => b.bi === bi && b.bj === bj);
  const park = at(i - 1, j);
  const inner = at(i, j);
  if (j + 1 !== GRID_J || isArterialZ(i) || isSegmentClosed(i, j, DIR.PZ)) throw new Error(`sweep: no street to bend at ${i},${j}`);
  if (park.type !== 'park' || inner.type !== 'built') throw new Error(`sweep: wants a park and a built block, not ${park.type} and ${inner.type}`);
  const district = blocks.districts[park.districtId] ?? null;
  const platform = district ?? park;
  const upper = district ? blocks.filter((b) => b.type === 'park' && b.districtId === park.districtId) : [park];

  const node = { i, j: j + 1 };
  const radius = PITCH / Math.sin(bend);
  const shift = radius * (1 - Math.cos(bend));
  const ox = lineX(i);
  const oz = lineZ(j);
  const toWorld = (x, t) => ({ x: ox + x, z: oz + t });
  const toLocal = (x, z) => ({ x: x - ox, t: z - oz });
  /** How far off the line the street's edge is at `t`: `off` + toward the park, - toward the block. */
  const curve = (t, off = 0) => radius - Math.sqrt((radius + off) ** 2 - Math.max(0, t) ** 2);

  const sample = (t0, t1, off) => {
    const pts = [];
    const n = Math.max(2, Math.ceil((t1 - t0) / 0.8));
    for (let k = 1; k < n; k++) { const t = t0 + ((t1 - t0) * k) / n; pts.push({ u: curve(t, off), v: t }); }
    return pts;
  };
  const world = (pts) => roundOutline(pts).map((p) => toWorld(p.u, p.v));
  const upperOutline = (inset = 0, r = 0.6, nose = 1.6) => {
    const b = platform.bounds;
    const off = HALF_ROAD + inset;
    const x0 = b.x0 - ox + inset;
    const t0 = b.z0 - oz + inset;
    const t1 = b.z1 - oz - inset;
    return world([
      { u: x0, v: t0, r }, { u: -off, v: t0, r }, { u: -off, v: 0 }, ...sample(0, t1 - nose, off),
      { u: curve(t1, off), v: t1, r: nose }, { u: x0, v: t1, r },
    ]);
  };
  const lowerOutline = (_n, inset = 0, r = 0.6) => {
    const b = inner.bounds;
    const off = -HALF_ROAD - inset;
    const t0 = b.z0 - oz + inset;
    const t1 = b.z1 - oz - inset;
    const x1 = b.x1 - ox - inset;
    return world([
      { u: curve(t0, off), v: t0, r }, { u: x1, v: t0, r }, { u: x1, v: t1, r },
      { u: curve(t1, off), v: t1, r }, ...sample(t0 + r, t1 - r, off).reverse(),
    ]);
  };

  // Two lots, one behind the other, each as wide as the bend leaves it at its narrow end.
  const L = inner.lotBounds ?? inner.bounds;
  const half = (L.z0 + L.z1) / 2;
  const lots = [[L.z0, half], [half, L.z1]].map(([z0, z1]) => {
    const lot = { x0: ox + curve(z1 - oz, -HALF_ROAD) + SIDEWALK_EXTRA, x1: L.x1, z0, z1 };
    return { lot, block: { ...inner, bent: true, lotBounds: { ...L, x0: lot.x0 } } };
  });

  const nodeAt = toWorld(shift, PITCH);
  const key = (a, b, c, d) => segmentKey(a, b, c, d);
  return {
    kind: 'sweep', ...node, stem: DIR.NZ, plaza: false, upper, lower: [inner], closes: [], alongX: false,
    centre: nodeAt, mid: null, radius, shift, lots,
    // Laid +Z, whose right is -X; the bend goes the other way.
    bulge: -Math.tan(bend / 4),
    segs: {
      arms: [key(i, j, i, j + 1)],
      // The ring on the side the junction moved toward: straight, but short.
      stems: [key(i, j + 1, i + 1, j + 1)],
    },
    pinless: [`${node.i},${node.j}`], mouths: [],
    // `fork` rules out the hairpin round the park's point, 45° between the two streets.
    traits: [[`${node.i},${node.j}`, { skewed: true, fork: true, tight: [DIR.NZ, DIR.NX] }]],
    planting: { beds: [], spentBeds: 0, trees: [toWorld(-5.1, 9.5), toWorld(-3.6, 14.2)] },
    furniture: [], district: park.districtId, toWorld, toLocal, curve, upperOutline, lowerOutline,
    lawns: [upperOutline(GREEN_IN, 1.4, 1.8)],
    bentEdge: (p) => (p === inner ? 'x0' : p === platform || upper.includes(p) ? 'x1' : null),
    onKerb(block, edge, x, z, back) {
      const { x: u, t } = toLocal(x, z);
      if (block === inner) {
        const kerb = curve(t, -HALF_ROAD - back);
        return toWorld(edge === 'x0' ? kerb : Math.max(u, kerb + 1), t);
      }
      return block === park && edge === 'x1' ? toWorld(curve(t, HALF_ROAD + back), t) : { x, z };
    },
    fitLot: (block, lot) => ({ lot, block }),
    /** Where a point on the drawn streets sits on the grid's (`streetAt`). */
    straighten(x, z) {
      const { x: u, t } = toLocal(x, z);
      if (Math.abs(u) >= PITCH || t <= 0 || t > PITCH + HALF_ROAD + 2) return { x, z };
      const r = Math.hypot(radius - u, t);
      const offArc = Math.abs(r - radius);
      const offRing = Math.abs(t - PITCH);
      if (offArc <= HALF_ROAD + 1 && offArc < offRing) {
        return toWorld(radius - r, (PITCH * Math.atan2(t, radius - u)) / bend);
      }
      if (offRing > HALF_ROAD + 2) return { x, z };
      return toWorld(u < shift ? -PITCH + ((u + PITCH) * PITCH) / (PITCH + shift) : ((u - shift) * PITCH) / (PITCH - shift), t);
    },
  };
}
