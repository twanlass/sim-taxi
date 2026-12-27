// The robot in an empty seat. It drives through the same stick and pedals a player holds, off the road
// network: go to the rider, take them to the drop-off, and ram whoever has them.
import { headingToStick } from '../game/freedrive.js';
import { toScreen } from './match.js';

const TRAVEL = 40;               // px of stick, a full push
const LOOK = 8;                  // units ahead along the path it steers for
const THINK = 0.4;               // s between plans
const DIRECT = 15;               // this near with a clear run, it drives straight at the thing
const idle = { stick: null, gas: false, loco: false, brake: false };

/** Shortest way along the lanes, as points. `net` is the city's, `from` a car, `to` a point. */
export function createWays(net) {
  const lanes = net.lanes.filter((l) => l.path && !l.degenerate);
  const out = new Map();
  for (const l of lanes) { if (!out.has(l.from)) out.set(l.from, []); out.get(l.from).push(l); }
  const near = (l, x, z) => {
    let best = { d: Infinity, s: 0 };
    const n = Math.max(2, Math.ceil(l.length / 3));
    for (let k = 0; k <= n; k++) {
      const s = (l.length * k) / n;
      const p = l.path.at(s);
      const d = Math.hypot(p.x - x, p.z - z);
      if (d < best.d) best = { d, s };
    }
    return best;
  };
  const closest = (x, z, slack) => {
    const all = lanes.map((lane) => ({ lane, ...near(lane, x, z) })).sort((a, b) => a.d - b.d);
    return all.filter((h) => h.d <= all[0].d + slack);
  };
  const samples = (l, a, b) => {
    const pts = [];
    const n = Math.max(1, Math.ceil(Math.abs(b - a) / 5));
    for (let k = 0; k <= n; k++) pts.push(l.path.at(a + ((b - a) * k) / n));
    return pts;
  };
  return function way(car, to) {
    const goals = closest(to.x, to.z, 5);
    const cost = new Map();
    const open = [];
    for (const h of closest(car.x, car.z, 5)) {
      const t = h.lane.path.tangentAt(h.s);
      const l = Math.hypot(t.x, t.z) || 1;
      const along = (Math.cos(car.yaw) * t.x - Math.sin(car.yaw) * t.z) / l;
      const turn = (1 - along) * 9;      // facing the other way costs the turn round
      for (const g of goals) if (g.lane === h.lane && g.s >= h.s - 2) return [...samples(h.lane, h.s, Math.max(h.s, g.s)), to];
      open.push({ c: turn + h.lane.length - h.s, node: h.lane.to, lane: h.lane, s: h.s, prev: null });
    }
    let done = null;
    while (open.length) {
      let at = 0;
      for (let k = 1; k < open.length; k++) if (open[k].c < open[at].c) at = k;
      const n = open.splice(at, 1)[0];
      if (n.goal) { done = n; break; }
      if (cost.has(n.node)) continue;
      cost.set(n.node, n.c);
      for (const lane of out.get(n.node) ?? []) {
        if (lane.to === n.lane.from && lane.from === n.lane.to) continue;
        const goal = goals.find((g) => g.lane === lane);
        if (goal) open.push({ c: n.c + 6 + goal.s, node: null, lane, s: goal.s, prev: n, goal: true });
        open.push({ c: n.c + 6 + lane.length, node: lane.to, lane, s: null, prev: n });
      }
    }
    if (!done) return [to];
    const legs = [];
    for (let n = done; n; n = n.prev) legs.unshift(n);
    return [...legs.flatMap((n, k) => (k === 0 ? samples(n.lane, n.s, n.lane.length)
      : samples(n.lane, 0, n.goal ? n.s : n.lane.length))), to];
  };
}

/**
 * @param match  () => the match (it is built from the seats, so it does not exist yet here)
 * @param keen   0..1, how often it lights Loco and how straight it goes for a carrier
 */
export function createBot({ match, way, rng, keen = 0.6 }) {
  let path = [];
  let plan = 0;
  let stuck = 0;
  let back = 0;
  let side = 1;
  let spell = 0;
  let burn = false;
  const wait = rng.range(0.1, 0.5);
  let t = 0;

  function target(cab) {
    const { riders, cabs } = match();
    if (cab.rider) return { ...cab.rider.to, kind: 'drop' };
    let best = null;
    for (const r of riders) {
      if (r.state !== 'wait' && r.state !== 'ride' && r.state !== 'air') continue;
      // A loose one is met where the next bounce or so will put it.
      const at = r.state === 'air' ? { x: r.x + r.vx * 0.35, z: r.z + r.vz * 0.35 } : r;
      let d = Math.hypot(at.x - cab.car.x, at.z - cab.car.z);
      // A rider somebody else is nearer to is worth less; a carrier is worth chasing.
      if (r.state === 'wait' && cabs.some((c) => c !== cab && !c.rider
        && Math.hypot(at.x - c.car.x, at.z - c.car.z) < d)) d += 12;
      if (!best || d < best.d) best = { d, r, at };
    }
    if (!best) return null;
    if (best.r.state !== 'ride') return { x: best.at.x, z: best.at.z, kind: 'rider' };
    // Where the carrier will be, not where it is.
    const v = best.r.holder.drive.velocity();
    const lead = Math.min(0.7, best.d / 30);
    return { x: best.r.x + v.x * lead, z: best.r.z + v.z * lead, kind: 'ram' };
  }

  return function drive(cab, dt) {
    const { car } = cab;
    t += dt;
    cab.drive.tune.reverseStick = 0;
    if (t < wait) return idle;
    const go = target(cab);
    if (!go) return idle;
    const d = Math.hypot(go.x - car.x, go.z - car.z);
    if ((plan -= dt) <= 0) { plan = THINK; path = way(car, go); }

    const roads = cab.drive.collider;
    let clear = d < DIRECT * (go.kind === 'ram' ? 1.5 : 1);
    for (let k = 1; clear && k < 8; k++) {
      if (roads.distance(car.x + ((go.x - car.x) * k) / 8, car.z + ((go.z - car.z) * k) / 8) < 1.3) clear = false;
    }
    let aim = go;
    if (!clear && path.length > 1) {
      // The point `LOOK` further down the path than the car has got.
      let at = 0;
      let near = Infinity;
      for (let k = 0; k < path.length; k++) {
        const q = Math.hypot(path[k].x - car.x, path[k].z - car.z);
        if (q < near) { near = q; at = k; }
      }
      let left = LOOK;
      aim = path[at];
      while (at < path.length - 1 && left > 0) {
        left -= Math.hypot(path[at + 1].x - path[at].x, path[at + 1].z - path[at].z);
        aim = path[++at];
      }
    }
    const yaw = Math.atan2(-(aim.z - car.z), aim.x - car.x);
    const off = Math.abs(Math.atan2(Math.sin(yaw - car.yaw), Math.cos(yaw - car.yaw)));

    // Nose in a wall: back out, swinging one way and then the other if that did not do it.
    if (back > 0) {
      back -= dt;
      const p = headingToStick(car.yaw + Math.PI + side * 0.7, toScreen, cab.drive.tune.stickCorrect);
      return { stick: { dx: p.x * TRAVEL, dy: p.y * TRAVEL, len: TRAVEL }, gas: false, loco: false, brake: true };
    }
    stuck = Math.abs(car.v) < 1.5 && !(car.stun > 0) ? stuck + dt : 0;
    if (stuck > 0.7) { stuck = 0; back = 0.8; side = -side; }

    const p = headingToStick(yaw, toScreen, cab.drive.tune.stickCorrect);
    const straight = off < 0.3;
    // Flat out in spells, so that a player who holds the gas down gets away from one.
    spell += dt;
    if (spell > (burn ? 2.4 : (1 - keen) * 5)) { spell = 0; burn = !burn; }
    const loco = straight && d > 7 && burn
      && (go.kind === 'ram' ? d < 40 : go.kind === 'drop' || d > 25);
    // Off the gas round a tight corner, or it runs wide into the far wall.
    return { stick: { dx: p.x * TRAVEL, dy: p.y * TRAVEL, len: TRAVEL }, gas: off < 0.9 || car.v < 7, loco, brake: false };
  };
}
