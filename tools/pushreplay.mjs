/**
 * Every stick push in a drive recording, re-driven on a model: from the keyframe before the push,
 * the recorded inputs (and the cars each step saw) through the push and 1.5s after the stick is let
 * go. What it measures, per push and in total:
 *
 *   - t45: push to 45° of nose swing (feel: how soon the car answers)
 *   - after: seconds the pilot steered once the stick was let go
 *   - past: degrees the nose swung past the street it ended on
 *   - reversal: the car came round more than 135° off where it was going when the push landed —
 *     wanted when the push was within 25° of straight behind, unwanted otherwise
 *   - walls: wall impacts (`freeWallHit`)
 *
 *   node tools/pushreplay.mjs drive-logs/<name>.jsonl [--model <checkout dir>] [--tune '{...}'] [--v]
 *
 * Inputs are replayed as recorded, so a push whose car the new model has put somewhere else is
 * still the same thumb: that is the point (what would this push have done), and also the limit —
 * a player on the new model would have pushed differently. The traffic is as the log saw it.
 */
import { loadLog, buildWorld } from './drivereplay.mjs';

const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i === -1 ? fallback : args[i + 1];
};
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const DEG = 180 / Math.PI;
const modelDir = arg('model', null);
const base = modelDir ? new URL(`file://${modelDir.replace(/\/$/, '')}/`) : new URL('../', import.meta.url);
const { createFreeDrive, FREE_TUNING } = await import(new URL('src/game/freedrive.js', base).href);
const { boostCruise } = await import(new URL('src/sim/traffic.js', base).href);
// `--trace <t>`: the push starting at t, frame by frame.
const traceAt = arg('trace', null) == null ? null : Number(arg('trace', null));
const streetYaw = (a) => Math.round(a / (Math.PI / 2)) * (Math.PI / 2);

export function pushes(lines) {
  const steps = lines.filter((l) => l.kind === 'step');
  const out = [];
  let start = null;
  for (let i = 0; i < steps.length; i++) {
    const on = Boolean(steps[i].in?.raw && steps[i].in.raw.len > 0);
    if (on && start == null) start = i;
    if (!on && start != null) { out.push({ a: start, b: i }); start = null; }
  }
  return { steps, list: out };
}

function run(world, header, lines, tune, verbose) {
  const { steps, list } = pushes(lines);
  const keys = lines.filter((l) => l.kind === 'key');
  const rows = [];
  for (const p of list) {
    const t0 = steps[p.a].t;
    const key = [...keys].reverse().find((k) => k.t <= t0 && t0 - k.t < 2.5);
    if (!key) continue;
    const tEnd = steps[p.b].t + 1.5;
    const span = steps.filter((s) => s.t > key.t && s.t <= tEnd);
    // A new run inside the window (a key with an earlier t) ends it.
    if (span.some((s, i) => i && s.t < span[i - 1].t)) continue;
    const taxi = { ...key.taxi };
    let cur = span[0]?.in ?? {};
    const { px, pz } = key.basis;
    const toScreen = (dx, dz) => ({ x: dx * px.x + dz * pz.x, y: dx * px.y + dz * pz.y });
    // The stick's world heading: the screen push mapped back through the basis.
    const det = px.x * pz.y - pz.x * px.y;
    const stickWorld = (raw) => {
      const dx = (raw.dx * pz.y - pz.x * raw.dy) / det;
      const dz = (px.x * raw.dy - raw.dx * px.y) / det;
      return Math.atan2(-dz, dx);
    };
    const c = header.collider;
    let seen = [];
    const drive = createFreeDrive({
      nearby: () => seen, taxi, net: world.net, toScreen, live: () => true,
      stick: () => cur.raw, gasHeld: () => cur.gas, locoHeld: () => cur.loco, locoSpeed: () => boostCruise(),
      boxes: c.boxes, posts: c.posts, capsules: c.capsules, nudgePosts: c.nudgePosts, breakables: world.breakables,
      // Over the model's own defaults: a log written before a setting existed has no key for it, and
      // a tune handed in whole replaces the defaults, so the setting would read as off.
      tune: { ...FREE_TUNING, ...key.tune, ...tune },
    });
    drive.setState(structuredClone(key.fd));
    let yaw0 = null;
    let t45 = null;
    let after = 0;
    let walls = 0;
    let flick = null;   // the stick's furthest heading off yaw0 over the push's first 0.25s
    let maxOff = 0;     // how far the nose came round off yaw0, signed by the push
    const yaws = [];
    for (const s of span) {
      cur = s.in;
      seen = [];
      for (const n of s.near ?? []) seen[n.id] = { x: n.x, z: n.z, yaw: n.yaw, v: n.v, len: n.len, w: n.w, isTruck: n.type === 'truck' };
      Object.assign(taxi, { braking: s.in.braking, stun: s.in.stun, stalled: s.in.stalled, boost: s.in.boost });
      drive.update(s.dt);
      if (s.t < t0) continue;
      if (yaw0 == null) yaw0 = taxi.yaw;
      const held = s.t < steps[p.b].t;
      if (held && s.in.raw?.len > 0 && s.t - t0 <= 0.25) {
        const w = wrap(stickWorld(s.in.raw) - yaw0);
        if (flick == null || Math.abs(w) > Math.abs(flick)) flick = w;
      }
      const off = wrap(taxi.yaw - yaw0);
      if (t45 == null && Math.abs(off) >= Math.PI / 4) t45 = s.t - t0;
      if (Math.abs(off) > Math.abs(maxOff)) maxOff = off;
      if (!held && drive.debug.pilot) after += s.dt;
      if (taxi.freeWallHit) walls += 1;
      if (traceAt != null && Math.abs(t0 - traceAt) < 0.1 && Math.round((s.t - t0) / 0.05) % 2 === 0) {
        const pl = drive.debug.pilot;
        console.log(`  ${s.t.toFixed(2)} (${taxi.x.toFixed(1)}, ${taxi.z.toFixed(1)}) yaw ${(taxi.yaw * DEG).toFixed(0)} v ${taxi.v.toFixed(1)} ${held ? 'push' : '-'} stick ${drive.debug.stickYaw == null ? '-' : (drive.debug.stickYaw * DEG).toFixed(0)}${drive.debug.favoured != null ? ` fav ${(drive.debug.favoured * DEG).toFixed(0)}` : ''} ${pl ? (pl.hold ? 'HOLD' : 'PILOT') : ''}${taxi.freeWallHit ? ' WALL' : ''}`);
      }
      yaws.push({ yaw: taxi.yaw, held });
    }
    if (yaw0 == null || flick == null) continue;
    // Past the street it ended on, the way it turned, once the nose was within 30° of it.
    const final = streetYaw(yaws.at(-1).yaw);
    const sign = Math.sign(wrap(final - yaw0)) || 1;
    let reached = false;
    let past = 0;
    for (const y of yaws) {
      const o = wrap(y.yaw - final);
      if (!reached && Math.abs(o) < Math.PI / 6) reached = true;
      if (reached) past = Math.max(past, o * sign);
    }
    const turned = Math.abs(wrap(final - yaw0)) > Math.PI / 4;
    const reversal = Math.abs(maxOff) > (135 * Math.PI) / 180;
    const backPush = Math.abs(wrap(flick - Math.PI)) <= (25 * Math.PI) / 180;
    const row = { t: t0, flick: flick * DEG, t45, after, past: past * DEG, walls, turned, reversal, backPush,
      dur: steps[p.b].t - t0 };
    rows.push(row);
    if (verbose) console.log(JSON.stringify(row, (k, v) => (typeof v === 'number' ? Math.round(v * 100) / 100 : v)));
  }
  return rows;
}

export function summary(rows) {
  const med = (v) => { const s = v.filter((x) => x != null).sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : 0; };
  const p90 = (v) => { const s = v.filter((x) => x != null).sort((a, b) => a - b); return s.length ? s[Math.floor(0.9 * (s.length - 1))] : 0; };
  const turns = rows.filter((r) => Math.abs(r.flick) > 30);
  return {
    pushes: rows.length,
    turns: turns.length,
    t45: med(turns.map((r) => r.t45)),
    after: med(turns.map((r) => r.after)),
    afterP90: p90(turns.map((r) => r.after)),
    past: med(turns.map((r) => r.past)),
    pastP90: p90(turns.map((r) => r.past)),
    unwanted: rows.filter((r) => r.reversal && !r.backPush).length,
    wanted: rows.filter((r) => r.reversal && r.backPush).length,
    backPushes: rows.filter((r) => r.backPush).length,
    walls: rows.reduce((n, r) => n + r.walls, 0),
    wallPushes: rows.filter((r) => r.walls > 0).length,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const tune = JSON.parse(arg('tune', '{}'));
  const files = args.filter((a) => a.endsWith('.jsonl'));
  const all = [];
  for (const f of files) {
    const { header, lines } = loadLog(f);
    const world = buildWorld(header);
    all.push(...run(world, header, lines, tune, args.includes('--v')));
  }
  const s = summary(all);
  console.log(`${s.pushes} pushes (${s.turns} more than 30° off the nose): 45° of swing median ${s.t45.toFixed(2)}s; `
    + `piloted after let go median ${s.after.toFixed(2)}s, p90 ${s.afterP90.toFixed(2)}s; past the street median ${s.past.toFixed(1)}°, p90 ${s.pastP90.toFixed(1)}°; `
    + `reversals ${s.wanted} of ${s.backPushes} back pushes, ${s.unwanted} unwanted; wall hits ${s.walls} on ${s.wallPushes} pushes`);
}
