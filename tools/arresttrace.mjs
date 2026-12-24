/**
 * The arrest scene (game/arrest.js), traced for the native port (docs/native.md).
 *
 *   node tools/arresttrace.mjs [--seed 296] [--every 5] [--out arrest-web.jsonl]
 *   node tools/arresttrace.mjs --diff arrest-web.jsonl arrest-native.jsonl
 *
 * The city and traffic are tools/trace.mjs's (`createLayout(makeRng(seed))`,
 * `createTraffic(makeRng(seed + 44))`, 24 cars). Each scene in SCENES warms the traffic, enters
 * the police the way game/robbery.js does when the robber is delivered (`traffic.enterPolice(n,
 * at)`, nearest first), calls `arrest.begin(at, figure, crew)` with a stub figure that records
 * what the scene asks of it, and steps `traffic.update` then `arrest.update` at 1/60 until the
 * scene is off (or the cap). Every `every` frames one line: the scene's state, each crew member
 * and its car, and the figure's calls since the last line. The scenes run one after another on
 * the same traffic. `native/RocketRides/tools/arresttrace` writes the same from Game/Arrest.swift.
 */
import { NATIVE_CITY } from './nativecity.mjs';
import { readFileSync, writeFileSync } from 'node:fs';
import * as THREE from 'three';
import { makeRng } from '../src/util/rng.js';
import { createLayout } from '../src/city/layout.js';
import { lineX, lineZ } from '../src/city/grid.js';
import { createTraffic, TRUCK_CHANCE, CLASSIC_CHANCE } from '../src/sim/traffic.js';
import { createArrest } from '../src/game/arrest.js';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};

if (process.argv.includes('--diff')) {
  const i = process.argv.indexOf('--diff');
  const read = (p) => readFileSync(p, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const a = read(process.argv[i + 1]);
  const b = read(process.argv[i + 2]);
  let worst = 0;
  let first = null;
  let compared = 0;
  const walk = (p, q, path) => {
    if (typeof p === 'number' && typeof q === 'number') {
      compared += 1;
      const err = Math.abs(p - q);
      if (err > worst) worst = err;
      if (err > 1e-9 && !first) first = { path, web: p, native: q };
      return;
    }
    if (p === null || q === null || typeof p !== 'object' || typeof q !== 'object') {
      if (p !== q && !first) first = { path, web: p, native: q };
      if (p !== q) worst = Infinity;
      return;
    }
    const keys = new Set([...Object.keys(p), ...Object.keys(q)]);
    for (const k of keys) walk(p[k] ?? null, q[k] ?? null, `${path}.${k}`);
  };
  if (a.length !== b.length) { worst = Infinity; first = { path: 'lines', web: a.length, native: b.length }; }
  for (let f = 0; f < Math.min(a.length, b.length); f++) walk(a[f], b[f], `line${f}(scene ${a[f].scene} frame ${a[f].frame})`);
  console.log(JSON.stringify({ lines: a.length, numbers: compared, worst, firstDivergence: first }, null, 1));
  process.exit(worst <= 1e-9 ? 0 : 1);
}

// Shared with native/RocketRides/tools/arresttrace/main.swift: keep the two lists the same.
//   at: the junction; cops: how many to enter; warm: frames of traffic before the scene;
//   fig: the figure's offset from the junction centre; settle: scene seconds before it has
//   climbed out (`settled()`); nofig: a scene with no robber; cap: frames at most;
//   shot: `inShot` as a radius round the junction; abandonAt: the frame `abandon()` is called on.
export const SCENES = [
  { name: 'corner', at: { i: 2, j: 2 }, cops: 3, warm: 600, fig: { x: 4.5, z: 4.5 }, settle: 1.2, cap: 3600 },
  { name: 'arterial', at: { i: 1, j: 4 }, cops: 2, warm: 240, fig: { x: -4.5, z: 4.5 }, settle: 0.5, cap: 3600 },
  { name: 'nofigure', at: { i: 3, j: 1 }, cops: 2, warm: 240, nofig: true, cap: 3600 },
  { name: 'giveup', at: { i: 4, j: 5 }, cops: 0, warm: 120, fig: { x: 4.5, z: -4.5 }, settle: 0, cap: 600 },
  { name: 'abandon', at: { i: 2, j: 3 }, cops: 3, warm: 240, fig: { x: 4.5, z: 4.5 }, settle: 0.5, cap: 3600, abandonAt: 420 },
  { name: 'abandon-staged', at: { i: 3, j: 3 }, cops: 3, warm: 120, fig: { x: -4.5, z: 4.5 }, settle: 0.5, cap: 3600, shot: 45, abandonAt: 700 },
];
// ...and a sweep of every junction with three cars and `inShot` on, so the leave is driven: this
// is where the far-side approach ('in'), the reverse out of a jam ('backup') and SCENE_MAX turn up.
for (let i = 0; i <= 5; i++) {
  for (let j = 0; j <= 6; j++) {
    SCENES.push({
      name: `sweep-${i}-${j}`, at: { i, j }, cops: 3, warm: 90, fig: { x: i % 2 ? 4.5 : -4.5, z: j % 2 ? 4.5 : -4.5 },
      settle: 0.5, cap: 3000, shot: 45,
    });
  }
}

const seed = Number(arg('seed', NATIVE_CITY));
const every = Number(arg('every', '5'));
const out = arg('out', 'arrest-web.jsonl');

createLayout(makeRng(seed));
const scene = new THREE.Scene();
const traffic = createTraffic(makeRng(seed + 44), scene, 24, 24, TRUCK_CHANCE, 1, CLASSIC_CHANCE);
const taxi = traffic.taxi;
const r = (x) => (Number.isFinite(x) ? Math.round(x * 1e9) / 1e9 : null);
const lines = [];
const summary = [];

for (let n = 0; n < SCENES.length; n++) {
  const sc = SCENES[n];
  for (let f = 0; f < sc.warm; f++) traffic.update(1 / 60);
  const at = { x: lineX(sc.at.i), z: lineZ(sc.at.j) };
  let calls = [];
  let sceneTime = 0;
  const figure = sc.nofig ? null : {
    x: at.x + sc.fig.x,
    z: at.z + sc.fig.z,
    settled: () => sceneTime >= sc.settle,
    standing: {
      surrender: (t, dx, dz) => calls.push(['surrender', r(t), r(dx), r(dz)]),
      board: (t, dx, dz, inX, inZ) => calls.push(['board', r(t), r(dx), r(dz), r(inX), r(inZ)]),
    },
    release: (o) => calls.push(['release', o?.fade ? 1 : 0]),
  };
  // game/robbery.js L1152–1161: the fleet near enough, nearest first, topped up to the minimum.
  // `shot`: the web's `inShot` as a radius round the junction, so the leave is driven rather than
  // retired on the spot (without it a car is out of shot once the taxi is SPAWN_CLEARANCE away).
  const arrest = createArrest({
    traffic, taxi, inShot: sc.shot ? (x, z) => Math.hypot(x - at.x, z - at.z) < sc.shot : null,
  });
  const entered = traffic.enterPolice(sc.cops, at);
  const crew = traffic.policeCars.filter((c) => !c.patrol && !c.crashed)
    .sort((a, b) => Math.hypot(a.x - at.x, a.z - at.z) - Math.hypot(b.x - at.x, b.z - at.z));
  const ids = new Map(crew.map((c, k) => [c, k]));
  arrest.begin(sc.at, figure, crew);
  const phases = [arrest.state.phase];
  const modes = new Set();
  let frame = 0;
  const sample = () => {
    const members = arrest.crew();
    for (const m of members) modes.add(m.mode);
    lines.push(JSON.stringify({
      scene: sc.name,
      frame,
      entered,
      phase: arrest.state.phase,
      time: r(arrest.state.time),
      phaseTime: r(arrest.state.phaseTime),
      fanTime: r(arrest.state.fanTime),
      scenes: arrest.state.scenes,
      arrests: arrest.state.arrests,
      junction: arrest.junction() ? [arrest.junction().i, arrest.junction().j] : null,
      figure: arrest.figure() ? [r(arrest.figure().x), r(arrest.figure().z)] : null,
      boarder: arrest.boarder() ? (ids.get(arrest.boarder()) ?? -1) : null,
      crew: members.map((m) => ({
        id: ids.get(m.car) ?? -1,
        mode: m.mode,
        slot: m.slot ? [r(m.slot.x), r(m.slot.z), r(m.slot.yaw)] : null,
        x: r(m.car.x), z: r(m.car.z), yaw: r(m.car.yaw), v: r(m.car.v),
        staged: m.car.staged ? 1 : 0, skid: m.car.skid ? 1 : 0, siren: m.car.siren ? 1 : 0,
        arrest: m.car.arrest ? 1 : 0, route: (m.car.route ?? []).length,
        on: traffic.policeCars.includes(m.car) ? 1 : 0,
      })),
      calls,
    }));
    calls = [];
  };
  sample();
  while (arrest.active() && frame < sc.cap) {
    traffic.update(1 / 60);
    sceneTime += 1 / 60;
    if (sc.abandonAt && frame === sc.abandonAt) arrest.abandon();
    else arrest.update(1 / 60);
    frame += 1;
    if (arrest.state.phase !== phases[phases.length - 1]) phases.push(arrest.state.phase);
    if (frame % every === 0 || !arrest.active()) sample();
  }
  if (arrest.active()) arrest.abandon();
  // The scene's cars off the road before the next one, as robbery's `clearFleet` does.
  for (const cop of traffic.policeCars.slice()) traffic.retirePolice(cop);
  summary.push(`${sc.name}: ${frame} frames, cops ${crew.length} (entered ${entered}), ${phases.join(' > ')}, modes ${[...modes].join(',')}, arrests ${arrest.state.arrests}`);
}
writeFileSync(out, `${lines.join('\n')}\n`);
console.log(`${out}: ${lines.length} lines\n${summary.join('\n')}`);
