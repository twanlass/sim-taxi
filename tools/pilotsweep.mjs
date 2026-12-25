/**
 * The corner pilot measured over many turns: every left and right turn off a straight lane onto a
 * square exit, the stick pushed at the exit street from several distances short of the junction and
 * at several speeds, on the real model and a real city's collider — the buildings included, from a
 * drive recording's header (game/driverec.js), because the corners are what the pilot is for.
 *
 *   node tools/pilotsweep.mjs [drive-logs/<name>.jsonl] [--tune '{"pilot":0}'] [--v]
 *
 * Per run, over 3s: whether the turn was made (on the exit lane, along it, at the end), how many
 * frames touched a wall, and the overshoot where the turn hands back to the straight — how far the
 * car swings past the exit lane's centre, and how far the nose swings past the street's heading.
 */
import { readdirSync, statSync } from 'node:fs';
import { loadLog, buildWorld } from './drivereplay.mjs';
import { VIEW_DIR, RIGHT, UP } from '../src/game/camera.js';
import * as THREE from 'three';

const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i === -1 ? fallback : args[i + 1];
};
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const STEP = 1 / 60;
// `--model <dir>`: another checkout's model, to measure it on the same turns (its own src/ and traffic).
const modelDir = arg('model', null);
const base = modelDir ? new URL(`file://${modelDir.replace(/\/$/, '')}/`) : new URL('../', import.meta.url);
const { createFreeDrive, FREE_TUNING, headingToStick } = await import(new URL('src/game/freedrive.js', base).href);
const { boostCruise } = await import(new URL('src/sim/traffic.js', base).href);

function newestLog() {
  const dir = new URL('../drive-logs/', import.meta.url);
  const files = readdirSync(dir).filter((f) => f.endsWith('.jsonl'))
    .map((f) => ({ f, t: statSync(new URL(f, dir)).mtimeMs })).sort((a, b) => b.t - a.t);
  return new URL(files[0].f, dir).pathname;
}

// The game's projection up to scale (as tools/steer.mjs builds it).
const toScreen = (dx, dz) => {
  const v = new THREE.Vector3(dx, 0, dz);
  return { x: v.dot(RIGHT), y: -v.dot(UP) * VIEW_DIR.y };
};

export function sweep({ header, world, tune = {}, leads = [3, 6, 9, 12, 16], speeds = [10, 16, 24.2], verbose = false, cars = null, release = null, only = null }) {
  // The junctions beside the graveyard wall, for the subset of turns there.
  const grave = (header.graveWall ?? []).map((c) => ({ x: c.cx, z: c.cz }));
  const nearGrave = (x, z) => grave.some((g) => Math.hypot(g.x - x, g.z - z) < 14);
  const { net } = world;
  const c = header.collider;
  const taxi = { x: 0, z: 0, yaw: 0, v: 0, travelled: 0 };
  let push = null;
  let loco = false;
  const T = { ...FREE_TUNING, ...header.tune, bigAir: 0, ...tune };
  const drive = createFreeDrive({
    taxi, net, toScreen, live: () => true, stick: () => push, gasHeld: () => true, locoHeld: () => loco,
    locoSpeed: () => boostCruise(), boxes: c.boxes, posts: c.posts, capsules: c.capsules, nudgePosts: c.nudgePosts,
    breakables: world.breakables, tune: T, ...(cars ? { nearby: cars } : {}),
  });
  const dirOf = (l) => {
    const a = l.path.at(0);
    const b = l.path.at(l.length);
    const len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    return { a, b, tx: (b.x - a.x) / len, tz: (b.z - a.z) / len, len };
  };
  const straight = net.lanes.filter((l) => l.path?.kind === 'line' && l.length >= 10);
  const rows = [];
  for (const lane of straight) {
    const A = dirOf(lane);
    const exits = net.lanes.filter((l) => l.from === lane.to && l.path?.kind === 'line' && l.length >= 10);
    for (const exit of exits) {
      const E = dirOf(exit);
      const cross = A.tx * E.tz - A.tz * E.tx;
      if (Math.abs(A.tx * E.tx + A.tz * E.tz) > 0.1) continue;         // square turns only
      const exitYaw = Math.atan2(-E.tz, E.tx);
      const yaw0 = Math.atan2(-A.tz, A.tx);
      const turnSign = Math.sign(wrap(exitYaw - yaw0));
      for (const lead of leads) {
        if (lead > A.len - 2) continue;
        for (const v of speeds) {
          // `--only 'lane|exit|lead|v'`: that one run, frame by frame.
          const traced = only && only[0] === lane.id && only[1] === exit.id && Number(only[2]) === lead && Number(only[3]) === v;
          if (only && !traced) continue;
          drive.update(STEP);
          drive.place(A.b.x - A.tx * lead, A.b.z - A.tz * lead, yaw0);
          drive.setState({ ...drive.state(), drifting: false, kickLeft: 0, uturnLeft: 0, detentAt: null, pilotWant: null,
            cornerSwept: 0, cornerQuiet: 0, wallWas: false, reverseClock: 0, unwind: 0, swept: 0 });
          Object.assign(taxi, { v, braking: false, stalled: false, stun: 0, boost: v > 17, freeWallHit: 0 });
          loco = v > 17;
          const s = headingToStick(exitYaw, toScreen, T.stickCorrect);
          push = { dx: s.x * 34, dy: s.y * 34, len: 34 };
          let hits = 0;
          let reached = false;   // heading first within 30° of the exit street
          // The side of the exit lane the car approaches from: anything past it on the other side is overshoot.
          const side0 = Math.sign((taxi.x - E.a.x) * E.tz - (taxi.z - E.a.z) * E.tx) || 1;
          let latOver = 0;
          let wasPiloting = false;
          let handoff = null;   // the first frame the pilot let go: how far off the lane's line and the street's heading
          let yawOver = 0;
          let t45 = null;        // push to 45° of nose swing
          let after = 0;         // seconds piloted after the stick was let go (`release`)
          const pushed = push;
          for (let t = 0; t < 3; t += STEP) {
            push = release != null && t >= release ? null : pushed;
            drive.update(STEP);
            if (t45 == null && Math.abs(wrap(taxi.yaw - yaw0)) >= Math.PI / 4) t45 = t + STEP;
            if (push == null && drive.debug.pilot) after += STEP;
            if (traced && Math.round(t / STEP) % 3 === 0) {
              const p = drive.debug.pilot;
              console.log(`${t.toFixed(2)} (${taxi.x.toFixed(1)}, ${taxi.z.toFixed(1)}) yaw ${(taxi.yaw * 180 / Math.PI).toFixed(0)} v ${taxi.v.toFixed(1)} ${p ? (p.hold ? 'HOLD' : 'PILOT') : '-'}${taxi.freeWallHit ? ' WALL' : ''} keep ${drive.debug.keep ? `${drive.debug.keep.lat.toFixed(2)}@${drive.debug.keep.share.toFixed(2)}` : '-'}`);
            }
            if (taxi.freeWallHit) hits += 1;
            const piloting = Boolean(drive.debug.pilot && !drive.debug.pilot.hold);
            if (wasPiloting && !piloting && !handoff) {
              handoff = { lat: Math.abs((taxi.x - E.a.x) * E.tz - (taxi.z - E.a.z) * E.tx), off: Math.abs(wrap(taxi.yaw - exitYaw)) * 180 / Math.PI };
            }
            wasPiloting = piloting;
            const lat = (taxi.x - E.a.x) * E.tz - (taxi.z - E.a.z) * E.tx;
            const off = wrap(taxi.yaw - exitYaw);
            if (!reached && Math.abs(off) < (30 * Math.PI) / 180) reached = true;
            latOver = Math.max(latOver, -side0 * lat);
            if (reached) yawOver = Math.max(yawOver, off * turnSign);
          }
          const lat = (taxi.x - E.a.x) * E.tz - (taxi.z - E.a.z) * E.tx;
          const along = (taxi.x - E.a.x) * E.tx + (taxi.z - E.a.z) * E.tz;
          const made = Math.abs(wrap(taxi.yaw - exitYaw)) < (15 * Math.PI) / 180 && Math.abs(lat) < 2.5 && along > 0;
          // On the exit street at all, either lane (a line taken as the nearest, lane assist still moving over).
          const street = Math.abs(wrap(taxi.yaw - exitYaw)) < (15 * Math.PI) / 180 && Math.abs(lat) < 5 && along > 0;
          const row = { lane: lane.id, exit: exit.id, turn: cross > 0 ? 'L' : 'R', lead, v, made, street, hits, latOver, handoff, yawOver: (yawOver * 180) / Math.PI,
            t45, after, grave: nearGrave(A.b.x, A.b.z) };
          rows.push(row);
          if (verbose) console.log(JSON.stringify(row));
        }
      }
    }
  }
  return rows;
}

export function summarise(rows) {
  const n = rows.length;
  const made = rows.filter((r) => r.made).length;
  const hit = rows.filter((r) => r.hits > 0).length;
  const q = (f, p) => { const v = rows.map(f).sort((a, b) => a - b); return v[Math.min(v.length - 1, Math.floor(p * v.length))]; };
  const ho = rows.filter((r) => r.handoff);
  const hq = (f, p) => { const v = ho.map(f).sort((a, b) => a - b); return v.length ? v[Math.min(v.length - 1, Math.floor(p * v.length))] : 0; };
  return { runs: n, made, street: rows.filter((r) => r.street).length, hitRuns: hit, handoffs: ho.length,
    handLatMedian: hq((r) => r.handoff.lat, 0.5), handLatP90: hq((r) => r.handoff.lat, 0.9),
    handOffMedian: hq((r) => r.handoff.off, 0.5), handOffP90: hq((r) => r.handoff.off, 0.9),
    latOverMedian: q((r) => r.latOver, 0.5), latOverP90: q((r) => r.latOver, 0.9),
    yawOverMedian: q((r) => r.yawOver, 0.5), yawOverP90: q((r) => r.yawOver, 0.9),
    t45Median: q((r) => r.t45 ?? 9, 0.5), afterMedian: q((r) => r.after, 0.5), afterP90: q((r) => r.after, 0.9),
    grave: rows.filter((r) => r.grave).length, graveMade: rows.filter((r) => r.grave && r.made).length,
    graveHit: rows.filter((r) => r.grave && r.hits > 0).length };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const file = args.find((a) => a.endsWith('.jsonl')) ?? newestLog();
  const { header } = loadLog(file);
  const world = buildWorld(header);
  const tune = JSON.parse(arg('tune', '{}'));
  const release = arg('release', null);
  const only = arg('only', null)?.split('|') ?? null;
  const s = summarise(sweep({ header, world, tune, verbose: args.includes('--v'), release: release == null ? null : Number(release), only }));
  console.log(`  hand-off (${s.handoffs}): off the lane median ${s.handLatMedian.toFixed(2)}u, p90 ${s.handLatP90.toFixed(2)}u; off the street median ${s.handOffMedian.toFixed(1)}°, p90 ${s.handOffP90.toFixed(1)}°`);
  console.log(`  push to 45° of swing: median ${s.t45Median.toFixed(2)}s; piloted after the stick was let go: median ${s.afterMedian.toFixed(2)}s, p90 ${s.afterP90.toFixed(2)}s; by the graveyard: ${s.graveMade}/${s.grave} made, ${s.graveHit} touched a wall`);
  console.log(`${s.runs} turns: ${s.made} made (${s.street} on the street), ${s.hitRuns} touched a wall; past the lane: median ${s.latOverMedian.toFixed(2)}u, p90 ${s.latOverP90.toFixed(2)}u; nose past the street: median ${s.yawOverMedian.toFixed(1)}°, p90 ${s.yawOverP90.toFixed(1)}°`);
}
