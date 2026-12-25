/**
 * Hands off through every bent junction: the Y's and the V's continuations (`throughTurn` in
 * game/freedrive.js), both ways, on the real model and a recorded city's collider (game/driverec.js
 * header). From each lane that carries on through one, 25 units back, at five offsets across the lane
 * (±2) and at 10 and 16 u/s on the gas and at Loco (24.2, held), the stick is let go and nothing else
 * touches it.
 *
 *   node tools/bendsweep.mjs [drive-logs/<name>.jsonl] [--through 0] [--v]
 *   node tools/bendsweep.mjs --check     the gate in `npm run check`: three cities, no log, no buildings
 *
 * `--through 0` is lane assist without the junction's path (`?lanethrough=classic`). Per run: wall
 * frames; whether it got 10 units down the street it should carry on along within 6s; and there, how
 * far off that lane's line it was and how far off its heading.
 */
import { readdirSync, statSync } from 'node:fs';
import { createFreeDrive, FREE_TUNING, throughTurn } from '../src/game/freedrive.js';
import { boostCruise } from '../src/sim/traffic.js';
import { makeRng } from '../src/util/rng.js';
import { createLayout } from '../src/city/layout.js';
import { cityNetwork } from '../src/city/roadnet.js';
import { loadLog, buildWorld } from './drivereplay.mjs';
import { VIEW_DIR, RIGHT, UP } from '../src/game/camera.js';
import * as THREE from 'three';

const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i === -1 ? fallback : args[i + 1];
};
const STEP = 1 / 60;
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const toScreen = (dx, dz) => {
  const v = new THREE.Vector3(dx, 0, dz);
  return { x: v.dot(RIGHT), y: -v.dot(UP) * VIEW_DIR.y };
};
const yawOf = (t) => Math.atan2(-t.z, t.x);

function newestLog() {
  const dir = new URL('../drive-logs/', import.meta.url);
  const files = readdirSync(dir).filter((f) => f.endsWith('.jsonl'))
    .map((f) => ({ f, t: statSync(new URL(f, dir)).mtimeMs })).sort((a, b) => b.t - a.t);
  return new URL(files[0].f, dir).pathname;
}

/** Every lane in `net` that carries on through a bent junction, with the turn it carries on by. */
export function bentThroughs(net) {
  return net.lanes.filter((l) => l.path && !l.degenerate)
    .map((lane) => ({ lane, turn: throughTurn(net, lane) })).filter((r) => r.turn);
}

/** Nearest point of `path` to (x, z), by sampling: `{ s, lat, tangent }`, left of travel positive. */
function project(path, x, z) {
  const n = Math.max(8, Math.ceil(path.length / 0.25));
  let best = null;
  for (let k = 0; k <= n; k += 1) {
    const s = (path.length * k) / n;
    const p = path.at(s);
    const d = Math.hypot(x - p.x, z - p.z);
    if (!best || d < best.d) best = { d, s, p };
  }
  const t = path.tangentAt(best.s);
  return { s: best.s, lat: (x - best.p.x) * t.z - (z - best.p.z) * t.x, tangent: t };
}

export function bendSweep({ world, collider, tune = {}, verbose = false }) {
  const { net } = world;
  const c = collider;
  const taxi = { x: 0, z: 0, yaw: 0, v: 0, travelled: 0 };
  const T = { ...FREE_TUNING, ...tune };
  let loco = false;
  let gasTop = 16;
  const drive = createFreeDrive({
    taxi, net, toScreen, live: () => true, stick: () => null, gasHeld: () => true, locoHeld: () => loco,
    locoSpeed: () => boostCruise(), boxes: c.boxes, posts: c.posts, capsules: c.capsules, nudgePosts: c.nudgePosts,
    breakables: world.breakables ?? null, tune: T,
  });
  const top = () => (loco ? boostCruise() : gasTop);
  const rows = [];
  for (const { lane, turn } of bentThroughs(net)) {
    const out = net.laneById.get(turn.outLane);
    const len = lane.path.length;
    const s0 = Math.max(0.5, len - 25);
    const p = lane.path.at(s0);
    const t = lane.path.tangentAt(s0);
    const goal = Math.min(10, out.path.length - 1);
    for (const off of [-2, -1, 0, 1, 2]) {
      for (const speed of [10, 16, 'loco']) {
        loco = speed === 'loco';
        gasTop = loco ? 16 : speed;
        T.gasTop = gasTop;
        const v = loco ? (T.loco ?? boostCruise()) : top();
        // Left of travel is (t.z, -t.x).
        const x = p.x + t.z * off;
        const z = p.z - t.x * off;
        const yaw = yawOf(t);
        drive.update(STEP);
        drive.place(x, z, yaw);
        drive.setState({ ...drive.state(), drifting: false, kickLeft: 0, uturnLeft: 0, detentAt: null, pilotWant: null,
          pilotTurn: null, pilotDeferred: null, cornerSwept: 0, cornerQuiet: 0, wallWas: false, reverseClock: 0, unwind: 0,
          swept: 0, through: null });
        Object.assign(taxi, { v, braking: false, stalled: false, stun: 0, boost: loco, freeWallHit: 0, kerbLift: 0 });
        let walls = 0;
        let made = false;
        let lat = null;
        let dyaw = null;
        let worst = 0;
        let minV = v;
        let flew = false;
        for (let time = 0; time < 6; time += STEP) {
          drive.update(STEP);
          // Loco over an arched bridge hops it (`launchHop`), and the landing is the traffic model's
          // to fire, so a run that leaves the ground here never comes down: it is counted apart.
          if (taxi.hopFrom != null) { flew = true; taxi.hopFrom = null; break; }
          if (taxi.freeWallHit) walls += 1;
          minV = Math.min(minV, taxi.v);
          const q = project(out.path, taxi.x, taxi.z);
          if (q.s > 0.5 && q.s < out.path.length - 0.5) worst = Math.max(worst, Math.abs(q.lat));
          if (q.s >= goal && Math.abs(q.lat) < 4) {
            made = true;
            lat = q.lat;
            dyaw = wrap(taxi.yaw - yawOf(q.tangent));
            break;
          }
        }
        const row = { lane: lane.id, out: out.id, hand: turn.hand, deg: Math.round((turn.delta * 180) / Math.PI), off,
          speed, walls, made, lat, dyaw, worst, minV, flew };
        rows.push(row);
        if (verbose) console.log(JSON.stringify(row));
      }
    }
  }
  return rows;
}

export function summary(all) {
  const rows = all.filter((r) => !r.flew);
  const made = rows.filter((r) => r.made);
  const lat = made.map((r) => Math.abs(r.lat));
  const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : NaN);
  return {
    flew: all.length - rows.length,
    runs: rows.length,
    walls: rows.filter((r) => r.walls > 0).length,
    made: made.length,
    latMean: mean(lat),
    latMax: lat.length ? Math.max(...lat) : NaN,
    yawMax: made.length ? Math.max(...made.map((r) => Math.abs(r.dyaw) * 180 / Math.PI)) : NaN,
    slowest: Math.min(...rows.map((r) => r.minV / (r.speed === 'loco' ? boostCruise() : r.speed))),
  };
}
const show = (s) => `${s.runs} runs (${s.flew} more hopped a bridge): ${s.walls} touched a wall, ${s.made} carried on down the street; `
  + `lane error there mean ${s.latMean.toFixed(2)}, worst ${s.latMax.toFixed(2)}, heading worst ${s.yawMax.toFixed(1)}°; `
  + `lowest speed ${(s.slowest * 100).toFixed(0)}% of the start`;

/** A city with no buildings: the network's own kerbs are the walls. */
export function bareWorld(citySeed) {
  createLayout(makeRng(citySeed));
  return { world: { net: cityNetwork(), breakables: null }, collider: { boxes: [], posts: [], capsules: [], nudgePosts: [] } };
}

if (import.meta.url === `file://${process.argv[1]}` && args.includes('--check')) {
  let passed = 0;
  let failed = 0;
  const check = (name, ok, detail) => { if (ok) passed += 1; else failed += 1; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name} — ${detail}`); };
  const on = [];
  const off = [];
  for (const citySeed of [534780828, 296, 3639097590]) {
    const { world, collider } = bareWorld(citySeed);
    on.push(...bendSweep({ world, collider }));
    off.push(...bendSweep({ world, collider, tune: { laneThrough: 0 } }));
  }
  const a = summary(on);
  const b = summary(off);
  check('every bent junction has a way through to follow', on.length >= 3 * 4 * 15, `${on.length / 15} continuations in three cities`);
  check('hands off, every run carries on down the street', a.made === a.runs, `${a.made}/${a.runs}, against ${b.made} without the junction's path`);
  check('...touching no wall', a.walls === 0, `${a.walls} touched one, against ${b.walls}`);
  check('...and on its lane by 10 units down it', a.latMax < 1.0, `worst ${a.latMax.toFixed(2)}, mean ${a.latMean.toFixed(2)}`);
  console.log(`${passed}/${passed + failed} checks passed`);
  process.exit(failed ? 1 : 0);
} else if (import.meta.url === `file://${process.argv[1]}`) {
  const file = args.find((a) => a.endsWith('.jsonl')) ?? newestLog();
  const { header } = loadLog(file);
  const world = buildWorld(header);
  const tune = { ...header.tune, laneThrough: Number(arg('through', 1)) };
  const rows = bendSweep({ world, collider: header.collider, tune, verbose: args.includes('--v') });
  console.log(`  ${show(summary(rows))}`);
  for (const sp of [10, 16, 'loco']) console.log(`    at ${sp}: ${show(summary(rows.filter((r) => r.speed === sp)))}`);
  const lanes = [...new Set(rows.map((r) => r.lane))];
  for (const l of lanes) {
    const rs = rows.filter((r) => r.lane === l);
    console.log(`    ${l} → ${rs[0].out} (${rs[0].hand} ${rs[0].deg}°): ${rs.filter((r) => r.made).length}/${rs.length} made, ${rs.filter((r) => r.walls).length} walls`);
  }
}
