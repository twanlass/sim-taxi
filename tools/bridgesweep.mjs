/**
 * Bridge crossings measured on the real model and a recorded city's collider (game/driverec.js
 * header): every bridge, both ways, driven at it straight and at a slant, from a spread of offsets
 * across the road, at town speed and at Loco — and every corner onto a bridge off the bank streets,
 * the stick pushed for the deck at a spread of distances short of it.
 *
 *   node tools/bridgesweep.mjs [drive-logs/<name>.jsonl] [--tune '{"bridgeWall":0}'] [--v]
 *
 * Per run, over 3s: made it to the far bank, stuck (under 2 u/s for over a second on the gas),
 * lost over half its speed, wall-touch frames, and the share of its starting speed it kept.
 */
import { readdirSync, statSync } from 'node:fs';
import { drawbridgeHouses } from '../src/game/drawbridge.js';
import { createFreeDrive, FREE_TUNING, headingToStick } from '../src/game/freedrive.js';
import { boostCruise } from '../src/sim/traffic.js';
import { bridgeLines, bridgeSpan } from '../src/city/river.js';
import { loadLog, buildWorld } from './drivereplay.mjs';
import { VIEW_DIR, RIGHT, UP } from '../src/game/camera.js';
import * as THREE from 'three';

const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i === -1 ? fallback : args[i + 1];
};
const STEP = 1 / 60;
const toScreen = (dx, dz) => {
  const v = new THREE.Vector3(dx, 0, dz);
  return { x: v.dot(RIGHT), y: -v.dot(UP) * VIEW_DIR.y };
};

function newestLog() {
  const dir = new URL('../drive-logs/', import.meta.url);
  const files = readdirSync(dir).filter((f) => f.endsWith('.jsonl'))
    .map((f) => ({ f, t: statSync(new URL(f, dir)).mtimeMs })).sort((a, b) => b.t - a.t);
  return new URL(files[0].f, dir).pathname;
}

export function bridgeSweep({ header, world, tune = {}, verbose = false, only = null, onlyV = null }) {
  const c = header.collider;
  const taxi = { x: 0, z: 0, yaw: 0, v: 0, travelled: 0 };
  let push = null;
  let loco = false;
  const T = { ...FREE_TUNING, ...header.tune, ...tune };
  const drive = createFreeDrive({
    taxi, net: world.net, toScreen, live: () => true, stick: () => push, gasHeld: () => true, locoHeld: () => loco,
    // The drawbridge's houses, walled since the walk became drivable (main.js), on top of a log
    // recorded before them.
    locoSpeed: () => boostCruise(), boxes: T.bridgeWall ? [...c.boxes, ...drawbridgeHouses()] : c.boxes, posts: c.posts, capsules: c.capsules, nudgePosts: c.nudgePosts,
    breakables: world.breakables, tune: T,
  });
  const rows = [];
  const run = (label, x, z, yaw, v, want, farZ, dirZ) => {
    drive.update(STEP);
    drive.place(x, z, yaw);
    drive.setState({ ...drive.state(), drifting: false, kickLeft: 0, uturnLeft: 0, detentAt: null, pilotWant: null,
      cornerSwept: 0, cornerQuiet: 0, wallWas: false, reverseClock: 0, unwind: 0, swept: 0 });
    Object.assign(taxi, { v, braking: false, stalled: false, stun: 0, boost: v > 17, freeWallHit: 0 });
    loco = v > 17;
    const s = headingToStick(want, toScreen, T.stickCorrect);
    push = { dx: s.x * 34, dy: s.y * 34, len: 34 };
    let walls = 0;
    let slow = 0;
    let stuck = false;
    let minV = Infinity;
    let made = false;
    for (let t = 0; t < 3; t += STEP) {
      drive.update(STEP);
      if (taxi.freeWallHit) walls += 1;
      if (only === label && v === onlyV && Math.round(t / STEP) % 4 === 0) {
        const p = drive.debug.pilot;
        console.log(`${t.toFixed(2)} (${taxi.x.toFixed(2)}, ${taxi.z.toFixed(2)}) yaw ${(taxi.yaw * 180 / Math.PI).toFixed(0)} v ${taxi.v.toFixed(1)} ${p ? (p.hold ? 'HOLD' : 'PILOT') : '-'}${taxi.freeWallHit ? ' WALL' : ''} d ${drive.roads?.distance?.(taxi.x, taxi.z)?.toFixed(2) ?? ''}`);
      }
      const sp = Math.abs(taxi.v);
      if (t > 0.3) minV = Math.min(minV, sp);
      slow = sp < 2 ? slow + STEP : 0;
      if (slow > 1) stuck = true;
      if ((taxi.z - farZ) * dirZ > 0) { made = true; break; }
    }
    const row = { label, v, made, stuck, halved: minV < v / 2, walls, kept: Math.min(1, minV / v) };
    rows.push(row);
    if (verbose) console.log(JSON.stringify(row));
  };
  for (const i of bridgeLines()) {
    const sp = bridgeSpan(i);
    for (const dirZ of [1, -1]) {
      const zStart = dirZ > 0 ? sp.z0 - 9 : sp.z1 + 9;
      const farZ = dirZ > 0 ? sp.z1 + 2 : sp.z0 - 2;
      const yawStraight = dirZ > 0 ? -Math.PI / 2 : Math.PI / 2;
      // Straight and slanted at it, from across the whole road and its pavement.
      for (const off of [-1, -0.6, -0.3, 0, 0.3, 0.6, 1]) {
        for (const slant of [0, 10, 20]) {
          for (const sgn of slant ? [1, -1] : [1]) {
            for (const v of [10, 16, 24.2]) {
              const yaw = yawStraight + (sgn * slant * Math.PI) / 180;
              run(`${i} ${dirZ > 0 ? 'S' : 'N'} straight off ${off} slant ${sgn * slant}`, sp.cx + off * (sp.half + 0.5), zStart, yaw, v, yawStraight, farZ, dirZ);
            }
          }
        }
      }
      // Corners onto the deck off the bank street, from either side, the stick on the deck's heading.
      const bankZ = dirZ > 0 ? sp.z0 - 2.5 : sp.z1 + 2.5;
      for (const side of [1, -1]) {
        for (const lead of [4, 8, 12, 16]) {
          for (const v of [10, 16, 24.2]) {
            run(`${i} ${dirZ > 0 ? 'S' : 'N'} corner from ${side > 0 ? 'E' : 'W'} lead ${lead}`, sp.cx + side * (lead + sp.half), bankZ - dirZ * 1.5,
              side > 0 ? Math.PI : 0, v, yawStraight, farZ, dirZ);
          }
        }
      }
    }
  }
  return rows;
}

export function bridgeSummary(rows) {
  const n = rows.length;
  const kept = rows.map((r) => r.kept).sort((a, b) => a - b);
  return {
    runs: n, made: rows.filter((r) => r.made).length, stuck: rows.filter((r) => r.stuck).length,
    halved: rows.filter((r) => r.halved).length, wallRuns: rows.filter((r) => r.walls > 0).length,
    keptMedian: kept[Math.floor(n / 2)], keptP10: kept[Math.floor(n * 0.1)],
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const file = args.find((a) => a.endsWith('.jsonl')) ?? newestLog();
  const { header } = loadLog(file);
  const world = buildWorld(header);
  const rows = bridgeSweep({ header, world, tune: JSON.parse(arg('tune', '{}')), verbose: args.includes('--v'), only: arg('only', null), onlyV: Number(arg('speed', 0)) });
  const s = bridgeSummary(rows);
  for (const kind of ['straight', 'corner']) {
    const k = bridgeSummary(rows.filter((r) => r.label.includes(kind)));
    console.log(`  ${kind}: ${k.runs} runs, ${k.made} across, ${k.stuck} stuck, ${k.halved} lost over half their speed, ${k.wallRuns} touched a wall; speed kept median ${(k.keptMedian * 100).toFixed(0)}%, p10 ${(k.keptP10 * 100).toFixed(0)}%`);
  }
  console.log(`${s.runs} bridge runs: ${s.made} across, ${s.stuck} stuck, ${s.halved} lost over half their speed, ${s.wallRuns} touched a wall; speed kept median ${(s.keptMedian * 100).toFixed(0)}%, p10 ${(s.keptP10 * 100).toFixed(0)}%`);
}
