/**
 * A seeded traffic run, written out as a trace the native port diffs against (docs/native.md).
 *
 *   node tools/trace.mjs [--seed 296] [--seconds 120] [--every 30] [--out trace-web.jsonl]
 *
 * The city is `createLayout(makeRng(seed))` and the traffic `createTraffic(makeRng(seed + 44))` with
 * the game's fleet (trucks, at least one, the classics), stepped at a fixed 1/60. Every `every`
 * frames it writes one line: the frame, then per car its lane (or turn), s, turnT, v, x, z, yaw.
 * `native/RocketRides/tools/simtrace` writes the same from the Swift port, and `--diff` compares.
 *
 *   node tools/trace.mjs --diff trace-web.jsonl trace-native.jsonl
 */
import { NATIVE_CITY } from './nativecity.mjs';
import { readFileSync, writeFileSync } from 'node:fs';
import * as THREE from 'three';
import { makeRng } from '../src/util/rng.js';
import { createLayout } from '../src/city/layout.js';
import { createTraffic, TRUCK_CHANCE, CLASSIC_CHANCE } from '../src/sim/traffic.js';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};

// The scripted scenarios (tools/tracescenario.mjs): --scenario, --diff-deep, --diff-frames, --coverage.
if (process.argv.includes('--scenario')) {
  const { runScenario } = await import('./tracescenario.mjs');
  const seed = Number(arg('seed', NATIVE_CITY));
  runScenario({ file: arg('scenario'), seed, run: Number(arg('run', String(seed))), out: arg('out', 'trace-web.jsonl'), matricesOut: arg('matrices', null),
    everyOverride: arg('every', null) && Number(arg('every')), from: Number(arg('from', '0')) });
  process.exit(0);
}
for (const [flag, fn] of [['--diff-deep', 'diffDeep'], ['--diff-frames', 'diffFrames'], ['--coverage', 'coverage']]) {
  if (!process.argv.includes(flag)) continue;
  const at = process.argv.indexOf(flag);
  const mod = await import('./tracescenario.mjs');
  const ok = mod[fn](process.argv[at + 1], process.argv[at + 2]);
  process.exit(ok === false ? 1 : 0);
}
if (process.argv.includes('--diff-matrices')) {
  const i = process.argv.indexOf('--diff-matrices');
  const a = JSON.parse(readFileSync(process.argv[i + 1], 'utf8'));
  const b = JSON.parse(readFileSync(process.argv[i + 2], 'utf8'));
  const report = {};
  for (const name of Object.keys(a)) {
    const p = a[name];
    const q = b[name];
    if (!q) { report[name] = 'missing'; continue; }
    let m = 0;
    let c = 0;
    for (let k = 0; k < p.count * 16; k++) m = Math.max(m, Math.abs(p.matrices[k] - (q.matrices[k] ?? NaN)));
    if (p.colors) for (let k = 0; k < p.count * 3; k++) c = Math.max(c, Math.abs(p.colors[k] - (q.colors?.[k] ?? 1)));
    report[name] = { count: `${p.count}/${q.count}`, matrix: m, color: c };
  }
  console.log(JSON.stringify(report, null, 1));
  process.exit(0);
}
if (process.argv.includes('--diff')) {
  const i = process.argv.indexOf('--diff');
  const read = (p) => readFileSync(p, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const a = read(process.argv[i + 1]);
  const b = read(process.argv[i + 2]);
  let worst = 0;
  let first = null;
  let lanesSame = true;
  for (let f = 0; f < Math.min(a.length, b.length); f++) {
    for (let c = 0; c < a[f].cars.length; c++) {
      const p = a[f].cars[c];
      const q = b[f].cars[c];
      if (!q) { lanesSame = false; break; }
      const err = Math.max(Math.hypot(p.x - q.x, p.z - q.z), Math.abs(p.v - q.v));
      if (p.at !== q.at && lanesSame) {
        lanesSame = false;
        first ??= { frame: a[f].frame, car: c, web: p, native: q };
      }
      if (err > worst) worst = err;
      if (err > 1e-6 && !first) first = { frame: a[f].frame, car: c, web: p, native: q };
    }
  }
  console.log(JSON.stringify({ samples: Math.min(a.length, b.length), worst, sameRoute: lanesSame, firstDivergence: first }, null, 1));
  process.exit(0);
}

const seed = Number(arg('seed', NATIVE_CITY));
const seconds = Number(arg('seconds', '120'));
const every = Number(arg('every', '30'));
const out = arg('out', 'trace-web.jsonl');

createLayout(makeRng(seed));
const scene = new THREE.Scene();
const traffic = createTraffic(makeRng(seed + 44), scene, 24, 24, TRUCK_CHANCE, 1, CLASSIC_CHANCE);
const r = (x) => Math.round(x * 1e9) / 1e9;
const lines = [];
const frames = Math.round(seconds * 60);
for (let frame = 0; frame <= frames; frame++) {
  if (frame % every === 0) {
    lines.push(JSON.stringify({
      frame,
      cars: traffic.cars.map((c) => ({
        at: c.state === 'turn' ? c.turn.id : c.lane.id, truck: c.isTruck, s: r(c.s), u: r(c.turnT), v: r(c.v), x: r(c.x), z: r(c.z), yaw: r(c.yaw),
      })),
    }));
  }
  traffic.update(1 / 60);
}
writeFileSync(out, `${lines.join('\n')}\n`);
// `--matrices file`: every vehicle mesh's instances at the last frame, the draw the native renderer
// gets from Sim/Vehicles.swift.
const matrices = arg('matrices', null);
if (matrices) {
  const meshes = {};
  scene.traverse((o) => {
    if (!o.isInstancedMesh || !/^(car|truck)/.test(o.name) || /Damage/.test(o.name)) return;
    meshes[o.name] = {
      count: o.count,
      matrices: Array.from(o.instanceMatrix.array.subarray(0, o.count * 16)),
      colors: o.instanceColor ? Array.from(o.instanceColor.array.subarray(0, o.count * 3)) : null,
    };
  });
  writeFileSync(matrices, JSON.stringify(meshes));
}
console.log(`${out}: ${lines.length} samples of ${traffic.cars.length} cars over ${seconds}s`);
