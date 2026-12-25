/**
 * Re-runs a drive recording (game/driverec.js) under node: builds the same collider from the log's
 * header, and from every keyframe drives the real `createFreeDrive` forward on the recorded inputs for
 * `--window` seconds, comparing each step's pose with what the game recorded.
 *
 *   node tools/drivereplay.mjs [drive-logs/<name>.jsonl] [--window 2] [--v]
 *
 * With no file it takes the newest log. What it cannot reproduce, and so reports apart: a step that
 * began where the last one did not leave the taxi (`ext`: a vehicle hit, which sim/collisions.js
 * applies after the model has moved). The drawbridge is left down. A window is "clean" without `ext`.
 *
 * It is also the harness for re-driving a recording on *changed* code — import it and call
 * `replayWindow` with a different tune — which is what the pilot's tuning loop is for.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { makeRng } from '../src/util/rng.js';
import { createLayout } from '../src/city/layout.js';
import { cityNetwork } from '../src/city/roadnet.js';
import { createFreeDrive } from '../src/game/freedrive.js';
import { boostCruise } from '../src/sim/traffic.js';

const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i === -1 ? fallback : args[i + 1];
};

export function loadLog(file) {
  const lines = readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const header = lines.find((l) => l.kind === 'header');
  return { header, lines };
}

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

/** The network and collider inputs the log's game drove on. */
export function buildWorld(header) {
  createLayout(makeRng(header.citySeed));
  const net = cityNetwork();
  const g = header.graveWall;
  const breakables = g ? {
    chunks: g.map((c) => ({ ...c })),
    bounds: {
      x0: Math.min(...g.map((c) => c.cx - c.hx)), x1: Math.max(...g.map((c) => c.cx + c.hx)),
      z0: Math.min(...g.map((c) => c.cz - c.hz)), z1: Math.max(...g.map((c) => c.cz + c.hz)),
    },
  } : null;
  return { net, breakables };
}

/**
 * From keyframe `key`, drive the model over `steps` on their recorded inputs. Answers one row per
 * step: the replayed pose against the recorded one. `tune` overrides the keyframe's own.
 */
export function replayWindow(world, header, key, steps, { tune = null } = {}) {
  const taxi = { ...key.taxi };
  let cur = steps[0]?.in ?? {};
  const { px, pz } = key.basis;
  const toScreen = (dx, dz) => ({ x: dx * px.x + dz * pz.x, y: dx * px.y + dz * pz.y });
  const c = header.collider;
  // The cars the step saw, at their indices in the game's car list (`near[].id`): the corner pilot's
  // opening reads them (`nearby` in game/freedrive.js), and keeps the car it dodges by that index. A
  // step's `near` is taken after the model's update and before traffic's, so it is what that step saw.
  let seen = [];
  const drive = createFreeDrive({
    nearby: () => seen,
    taxi, net: world.net, toScreen, live: () => true,
    stick: () => cur.raw, gasHeld: () => cur.gas, locoHeld: () => cur.loco, locoSpeed: () => boostCruise(),
    boxes: c.boxes, posts: c.posts, capsules: c.capsules, nudgePosts: c.nudgePosts, breakables: world.breakables,
    tune: { ...(tune ?? key.tune) },
  });
  drive.setState(structuredClone(key.fd));
  const out = [];
  for (const s of steps) {
    cur = s.in;
    seen = [];
    for (const n of s.near ?? []) seen[n.id] = { x: n.x, z: n.z, yaw: n.yaw, v: n.v, len: n.len, w: n.w, isTruck: n.type === 'truck' };
    taxi.braking = s.in.braking;
    taxi.stun = s.in.stun;
    taxi.stalled = s.in.stalled;
    taxi.boost = s.in.boost;
    drive.update(s.dt);
    out.push({ t: s.t, dx: taxi.x - s.x, dz: taxi.z - s.z, dyaw: wrap(taxi.yaw - s.yaw), dv: taxi.v - s.v,
      x: taxi.x, z: taxi.z, yaw: taxi.yaw, v: taxi.v, pilot: drive.debug.pilot,
      keep: drive.debug.keep, wall: taxi.freeWallHit });
  }
  return out;
}

function newest() {
  const dir = new URL('../drive-logs/', import.meta.url);
  const files = readdirSync(dir).filter((f) => f.endsWith('.jsonl'))
    .map((f) => ({ f, t: statSync(new URL(f, dir)).mtimeMs })).sort((a, b) => b.t - a.t);
  if (!files.length) throw new Error('no logs in drive-logs/');
  return new URL(files[0].f, dir).pathname;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const file = args.find((a) => !a.startsWith('--') && a.endsWith('.jsonl')) ?? newest();
  const span = Number(arg('window', 2));
  const { header, lines } = loadLog(file);
  if (!header) throw new Error(`${file}: no header`);
  const world = buildWorld(header);
  const rows = [];
  for (let k = 0; k < lines.length; k++) {
    const key = lines[k];
    if (key.kind !== 'key') continue;
    const steps = [];
    for (let j = k + 1; j < lines.length; j++) {
      const l = lines[j];
      if (l.kind === 'key' && l.t < key.t) break;          // a new run
      if (l.kind !== 'step') continue;
      if (l.t - key.t > span + 1e-9) break;
      steps.push(l);
    }
    if (!steps.length) continue;
    const res = replayWindow(world, header, key, steps);
    // The first step's `ext` is the keyframe's own frame boundary and is fine; any later one is not.
    const dirty = steps.slice(1).some((s) => s.ext) ? 'moved' : null;
    const end = res.at(-1);
    const worst = Math.max(...res.map((r) => Math.hypot(r.dx, r.dz)));
    const yawWorst = Math.max(...res.map((r) => Math.abs(r.dyaw)));
    rows.push({ t: key.t, steps: steps.length, dirty, end: Math.hypot(end.dx, end.dz), worst, yawWorst });
    if (args.includes('--v')) {
      console.log(`t ${key.t.toFixed(2)}  ${steps.length} steps  worst ${worst.toFixed(4)}u  end ${Math.hypot(end.dx, end.dz).toFixed(4)}u  yaw ${(yawWorst * 180 / Math.PI).toFixed(3)}°${dirty ? `  (${dirty})` : ''}`);
    }
  }
  const clean = rows.filter((r) => !r.dirty);
  const stat = (rs, f) => (rs.length ? Math.max(...rs.map(f)) : 0);
  const med = (rs, f) => { const v = rs.map(f).sort((a, b) => a - b); return v.length ? v[Math.floor(v.length / 2)] : 0; };
  console.log(`${file}`);
  console.log(`  ${rows.length} windows of ${span}s (${clean.length} clean, ${rows.length - clean.length} where something outside the model moved the taxi), ${lines.filter((l) => l.kind === 'mark').length} marks`);
  console.log(`  clean: position error median ${med(clean, (r) => r.worst).toFixed(4)}u, worst ${stat(clean, (r) => r.worst).toFixed(4)}u; heading worst ${(stat(clean, (r) => r.yawWorst) * 180 / Math.PI).toFixed(3)}°`);
  if (rows.length > clean.length) console.log(`  moved from outside: worst ${stat(rows.filter((r) => r.dirty), (r) => r.worst).toFixed(3)}u`);
}
