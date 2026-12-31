/**
 * How Joystick driving holds a long bend: a straight, an arc of radius R through `sweep` degrees, a
 * straight, baked as a real network, and driven by four models of a thumb that follows the road.
 * Per run: wall frames, the worst distance off the lane's line, and the slowest speed.
 *
 *   node tools/longbend.mjs [--sweep 90] [--verbose]
 */
import * as THREE from 'three';
import { createFreeDrive, FREE_TUNING, headingToStick } from '../src/game/freedrive.js';
import { boostCruise } from '../src/sim/traffic.js';
import { bakeNetwork } from '../src/city/roadnet.js';
import { DIR } from '../src/city/grid.js';
import { VIEW_DIR, RIGHT, UP } from '../src/game/camera.js';

const args = process.argv.slice(2);
const arg = (name, fallback) => { const i = args.indexOf(`--${name}`); return i === -1 ? fallback : args[i + 1]; };
const STEP = 1 / 60;
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const toScreen = (dx, dz) => { const v = new THREE.Vector3(dx, 0, dz); return { x: v.dot(RIGHT), y: -v.dot(UP) * VIEW_DIR.y }; };

/** A straight of `lead`, an arc turning `side` (+1 left, -1 right) through `sweep`, a straight of `lead`. */
export function bendNetwork(R, sweepDeg, side = 1, lead = 60) {
  const sweep = (sweepDeg * Math.PI) / 180;
  const pts = [{ x: -lead, z: 0 }, { x: -lead / 2, z: 0 }, { x: 0, z: 0 }];
  const n = Math.max(1, Math.round((R * sweep) / 20));
  // Heading east, turning left is toward -z. Centre of the arc:
  const cz = -side * R;
  for (let k = 1; k <= n; k += 1) {
    const a = (sweep * k) / n;
    pts.push({ x: R * Math.sin(a), z: cz + side * R * Math.cos(a), arc: true });
  }
  const end = pts[pts.length - 1];
  const tx = Math.cos(sweep), tz = -side * Math.sin(sweep);
  pts.push({ x: end.x + tx * lead / 2, z: end.z + tz * lead / 2 }, { x: end.x + tx * lead, z: end.z + tz * lead });
  const nodes = pts.map((p, i) => ({ id: `n${i}`, x: p.x, z: p.z, gi: i, gj: 0 }));
  const bulge = -side * Math.tan(sweep / n / 4);
  const edges = pts.slice(1).map((p, i) => ({ id: `e${i}`, a: `n${i}`, b: `n${i + 1}`, klass: 'ring', ...(p.arc ? { bulge } : {}) }));
  const net = bakeNetwork({ nodes, edges });
  // The nearest compass direction to the lane's own heading. Answering PX for every lane, as this
  // first did, tells the corner pilot the straight after the bend runs east, and it steers for that.
  const CARDINALS = [[DIR.PX, 1, 0], [DIR.NX, -1, 0], [DIR.PZ, 0, 1], [DIR.NZ, 0, -1]];
  net.dirOfLane = (lane) => {
    const t = lane.path.tangentAt(lane.path.length / 2);
    return CARDINALS.reduce((best, c) => (c[1] * t.x + c[2] * t.z > best[1] * t.x + best[2] * t.z ? c : best))[0];
  };
  net.nodeByGrid = (i) => net.nodeById.get(`n${i}`) ?? null;
  const forward = [];
  for (let i = 0; i < nodes.length - 1; i += 1) forward.push(net.lanes.find((l) => l.from === `n${i}` && l.to === `n${i + 1}`));
  return { net, forward };
}

function project(lanes, x, z) {
  let best = null;
  for (const lane of lanes) {
    const n = Math.max(4, Math.ceil(lane.path.length / 0.5));
    for (let k = 0; k <= n; k += 1) {
      const s = (lane.path.length * k) / n; const p = lane.path.at(s); const d = Math.hypot(x - p.x, z - p.z);
      if (!best || d < best.d) best = { d, s, p, lane };
    }
  }
  const t = best.lane.path.tangentAt(best.s);
  return { lat: (x - best.p.x) * t.z - (z - best.p.z) * t.x, tangent: t, lane: best.lane };
}

const THUMBS = {
  // The stick always points exactly down the road where the car is.
  perfect: { lag: 0, step: 0, every: 0 },
  // A quarter of a second behind the road.
  lagged: { lag: 0.25, step: 0, every: 0 },
  // Behind, and moving in 15 degree jumps.
  steps: { lag: 0.25, step: 15, every: 0 },
  // Looks twice a second and holds in between.
  lazy: { lag: 0.1, step: 0, every: 0.5 },
};

export function run(R, sweep, side, speed, thumb, tune = {}, built = null) {
  const { net, forward } = built ?? bendNetwork(R, sweep, side);
  const taxi = { x: 0, z: 0, yaw: 0, v: 0, travelled: 0 };
  const T = { ...FREE_TUNING, ...tune };
  const loco = speed === 'loco';
  if (!loco) T.gasTop = speed;
  let push = null;
  const drive = createFreeDrive({ taxi, net, toScreen, live: () => true, stick: () => push, gasHeld: () => true,
    locoHeld: () => loco, locoSpeed: () => boostCruise(), tune: T,
    // Open ground all round: the bend runs out past the island's rim, which would otherwise stop a wide car.
    edgeReach: 2000 });
  const first = forward[1];
  const p = first.path.at(1); const t = first.path.tangentAt(1);
  drive.update(STEP);
  drive.place(p.x, p.z, Math.atan2(-t.z, t.x));
  Object.assign(taxi, { v: loco ? boostCruise() : speed, braking: false, stalled: false, stun: 0, boost: loco, freeWallHit: 0 });
  const m = THUMBS[thumb];
  const hist = []; let held = null; let since = 1e9;
  let walls = 0, worst = 0, minV = taxi.v, done = false, offs = 0, frames = 0;
  const last = forward[forward.length - 1];
  for (let time = 0; time < 40 && !done; time += STEP) {
    const q = project(forward, taxi.x, taxi.z);
    hist.push(Math.atan2(-q.tangent.z, q.tangent.x));
    let want = hist[Math.max(0, hist.length - 1 - Math.round(m.lag / STEP))];
    if (m.step) { const st = (m.step * Math.PI) / 180; want = Math.round(want / st) * st; }
    since += STEP;
    if (m.every) { if (since >= m.every) { held = want; since = 0; } want = held; }
    const s = headingToStick(want, toScreen, T.stickCorrect);
    // `len` too: the stick's own vector carries it, and without it free driving reads a push with
    // no strength (the first table from this tool ran 12 units wide at Loco for that reason alone).
    push = { dx: s.x * 60, dy: s.y * 60, len: 60 };
    drive.update(STEP);
    if (taxi.freeWallHit) walls += 1;
    frames += 1;
    worst = Math.max(worst, Math.abs(q.lat)); if (Math.abs(q.lat) > 1.2) offs += 1;
    minV = Math.min(minV, taxi.v);
    if (process.env.TRACE && frames % 30 === 0) console.log((frames / 60).toFixed(1), 'x', taxi.x.toFixed(1), 'z', taxi.z.toFixed(1), 'lat', q.lat.toFixed(2), 'v', taxi.v.toFixed(1), 'lane', q.lane.id ?? `${q.lane.from}>${q.lane.to}`, 'wall', taxi.freeWallHit || 0);
    if (q.lane === last && Math.hypot(taxi.x - last.path.at(last.path.length).x, taxi.z - last.path.at(last.path.length).z) < 12) done = true;
  }
  return { R, sweep, side, speed, thumb, done, walls, worst: +worst.toFixed(2), offLane: +(offs / frames).toFixed(2), minV: +minV.toFixed(1) };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const sweep = +arg('sweep', 90);
  const rows = [];
  for (const R of [30, 45, 60, 90, 120]) for (const speed of [16, 'loco']) for (const thumb of Object.keys(THUMBS)) for (const side of [1, -1]) {
    const row = run(R, sweep, side, speed, thumb); rows.push(row);
    if (args.includes('--verbose')) console.log(JSON.stringify(row));
  }
  console.log('R    speed thumb    done  walls  worst-off-lane  share>1.2  minV   (left / right bend)');
  for (const R of [30, 45, 60, 90, 120]) for (const speed of [16, 'loco']) for (const thumb of Object.keys(THUMBS)) {
    const [a, b] = rows.filter((r) => r.R === R && r.speed === speed && r.thumb === thumb);
    console.log(`${String(R).padEnd(4)} ${String(speed).padEnd(5)} ${thumb.padEnd(8)} ${a.done ? 'y' : 'N'}/${b.done ? 'y' : 'N'}   ${String(a.walls).padStart(3)}/${String(b.walls).padEnd(3)}  ${a.worst.toFixed(2)}/${b.worst.toFixed(2)}       ${a.offLane}/${b.offLane}   ${a.minV}/${b.minV}`);
  }
}
