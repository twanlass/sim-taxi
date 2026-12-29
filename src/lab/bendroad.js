/**
 * The bend lab's road: one closed circuit of four straights and four quarter bends, each bend a
 * different radius, baked as a real network (`bakeNetwork`) so Joystick driving's lane assist reads
 * it exactly as it reads a city street. Two-way, so the lap one way is all left bends and the lap
 * the other way all right.
 *
 * No three.js in here: `tools/longbend.mjs` measures the same circuit headless.
 */
import { bakeNetwork } from '../city/roadnet.js';
import { DIR } from '../city/grid.js';

/** The four corners' radii, in driving order from the start line (anticlockwise). */
export const BEND_RADII = [120, 90, 60, 45];
const W = 300;
const H = 260;
const STEP = 20;

/** The circuit as a list of straights `{ len }` and left bends `{ R, sweep }` (radians). */
export function circuitPlan(radii = BEND_RADII) {
  const [r1, r2, r3, r4] = radii;
  const q = Math.PI / 2;
  return [
    { len: (W - r4 - r1) / 2 }, { R: r1, sweep: q }, { len: H - r1 - r2 }, { R: r2, sweep: q },
    { len: W - r2 - r3 }, { R: r3, sweep: q }, { len: H - r3 - r4 }, { R: r4, sweep: q }, { len: (W - r4 - r1) / 2 },
  ];
}

/**
 * Walks a plan from `(x, z)` heading `yaw` (0 is +x, left is +) into centreline points, one every
 * `step` or so. Each point carries the heading there, the bulge of the edge that reaches it (0 on
 * a straight) and the radius of the bend it is on.
 */
export function walkPlan(plan, { x = 0, z = H / 2, yaw = 0, step = STEP } = {}) {
  const pts = [{ x, z, yaw, bulge: 0, R: 0 }];
  for (const seg of plan) {
    if (seg.len != null) {
      const n = Math.max(1, Math.round(seg.len / step));
      for (let k = 1; k <= n; k += 1) {
        x += (Math.cos(yaw) * seg.len) / n;
        z -= (Math.sin(yaw) * seg.len) / n;
        pts.push({ x, z, yaw, bulge: 0, R: 0 });
      }
    } else {
      const side = Math.sign(seg.sweep);
      const n = Math.max(1, Math.round((seg.R * Math.abs(seg.sweep)) / step));
      // The centre is R to the left (or right) of the heading; a point on the arc is R back out of it.
      const cx = x - side * seg.R * Math.sin(yaw);
      const cz = z - side * seg.R * Math.cos(yaw);
      const h0 = yaw;
      for (let k = 1; k <= n; k += 1) {
        yaw = h0 + (seg.sweep * k) / n;
        x = cx + side * seg.R * Math.sin(yaw);
        z = cz + side * seg.R * Math.cos(yaw);
        pts.push({ x, z, yaw, bulge: -Math.tan(seg.sweep / n / 4), R: seg.R });
      }
    }
  }
  return pts;
}

const CARDINALS = [[DIR.PX, 1, 0], [DIR.NX, -1, 0], [DIR.PZ, 0, 1], [DIR.NZ, 0, -1]];

/** The circuit as a baked network, with `forward` (anticlockwise) and `back` lanes in lap order. */
export function bendCircuit(radii = BEND_RADII) {
  const pts = walkPlan(circuitPlan(radii));
  const last = pts.pop();
  if (Math.hypot(last.x - pts[0].x, last.z - pts[0].z) > 1e-6) throw new Error('bend circuit does not close');
  const n = pts.length;
  const nodes = pts.map((p, i) => ({ id: `n${i}`, x: p.x, z: p.z, gi: i, gj: 0 }));
  const edges = pts.map((p, i) => {
    const to = i === n - 1 ? last : pts[i + 1];
    return { id: `e${i}`, a: `n${i}`, b: `n${(i + 1) % n}`, klass: 'ring', ...(to.bulge ? { bulge: to.bulge } : {}) };
  });
  const net = bakeNetwork({ nodes, edges });
  // The nearest compass direction to a lane's own heading: the circuit has no grid to ask.
  net.dirOfLane = (lane) => {
    const t = lane.path.tangentAt(lane.path.length / 2);
    return CARDINALS.reduce((best, c) => (c[1] * t.x + c[2] * t.z > best[1] * t.x + best[2] * t.z ? c : best))[0];
  };
  net.nodeByGrid = (i) => net.nodeById.get(`n${i}`) ?? null;
  const lane = (a, b) => net.lanes.find((l) => l.from === `n${a}` && l.to === `n${b}`);
  const forward = pts.map((_, i) => lane(i, (i + 1) % n));
  const back = pts.map((_, i) => lane((i + 1) % n, i));
  return { net, forward, back, centre: walkPlan(circuitPlan(radii), { step: 2 }) };
}
