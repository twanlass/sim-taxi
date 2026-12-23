/**
 * The crash sequence's parity traces, for the native port (docs/native.md, slice 5's crashes).
 * The same harness as tools/ambienttrace.mjs, over the scenarios in tools/crashtrace/.
 *
 *   node tools/crashtrace.mjs [module ...]          run the web side of each scenario
 *   node tools/crashtrace.mjs --diff [module ...]   compare it with the Swift side's output
 *   [--dir native/RocketRides/build/crash]
 *
 * A scenario is `tools/crashtrace/<module>.mjs`: it builds the real web module headless at the
 * web's seed offsets, drives it through a scripted sequence at a fixed 1/60, and calls
 * `t.emit(frame, state, buf)` every so often. `state` is plain simulation state, compared to 1e-9;
 * `buf` is what three holds in Float32Arrays (instance matrices, colours, alphas, vertex arrays),
 * compared to 1e-5. `native/RocketRides/tools/crashtrace/<Module>Trace.swift` writes the same
 * from the Swift port. A scenario whose inputs are easier handed over than recomputed (a scripted
 * taxi timeline) writes them with `t.input(object)`, and the Swift side reads `<module>.in.json`.
 */
import { NATIVE_CITY } from './nativecity.mjs';
import { readFileSync, writeFileSync, readdirSync, mkdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  if (i === -1) return fallback;
  const v = argv[i + 1];
  argv.splice(i, 2);
  return v;
};
const dir = flag('dir', path.join(here, '../native/RocketRides/build/crash'));
const diffing = argv.includes('--diff');
const named = argv.filter((a) => !a.startsWith('--'));
const all = readdirSync(path.join(here, 'crashtrace')).filter((f) => f.endsWith('.mjs')).map((f) => f.slice(0, -4)).sort();
const modules = named.length ? named : all;

export const STATE_TOL = 1e-9;
export const BUF_TOL = 1e-5;

if (diffing) {
  let failed = false;
  for (const name of modules) {
    const read = (side) => {
      const p = path.join(dir, `${name}.${side}.jsonl`);
      return existsSync(p) ? readFileSync(p, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : null;
    };
    const web = read('web');
    const native = read('native');
    if (!web || !native) { console.log(`${name}: MISSING ${web ? 'native' : 'web'} trace`); failed = true; continue; }
    const worst = { state: 0, buf: 0 };
    let first = null;
    let leaves = 0;
    const walk = (a, b, section, where) => {
      if (typeof a === 'number' && typeof b === 'number') {
        leaves += 1;
        const d = Math.abs(a - b);
        if (d > worst[section]) worst[section] = d;
        if (d > (section === 'state' ? STATE_TOL : BUF_TOL)) first ??= { where, web: a, native: b };
        return;
      }
      if (Array.isArray(a) && Array.isArray(b)) {
        if (a.length !== b.length) { first ??= { where, web: `length ${a.length}`, native: `length ${b.length}` }; return; }
        for (let k = 0; k < a.length; k++) walk(a[k], b[k], section, `${where}[${k}]`);
        return;
      }
      if (a && b && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b)) {
        for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
          if (!(k in a) || !(k in b)) { first ??= { where: `${where}.${k}`, web: k in a ? 'present' : 'absent', native: k in b ? 'present' : 'absent' }; continue; }
          walk(a[k], b[k], section, `${where}.${k}`);
        }
        return;
      }
      if (a !== b) first ??= { where, web: a, native: b };
    };
    if (web.length !== native.length) first = { where: 'samples', web: web.length, native: native.length };
    for (let s = 0; s < Math.min(web.length, native.length); s++) {
      const at = `frame ${web[s].frame}`;
      if (web[s].frame !== native[s].frame) { first ??= { where: at, web: web[s].frame, native: native[s].frame }; break; }
      walk(web[s].state, native[s].state, 'state', `${at} state`);
      walk(web[s].buf, native[s].buf, 'buf', `${at} buf`);
    }
    const ok = !first;
    if (!ok) failed = true;
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}: ${web.length} samples, ${leaves} numbers, max state diff ${worst.state.toExponential(2)}, max buf diff ${worst.buf.toExponential(2)}`
      + (first ? `\n     first: ${JSON.stringify(first)}` : ''));
  }
  process.exit(failed ? 1 : 0);
}

mkdirSync(dir, { recursive: true });

// The trace's seeds: the bake's city (shot mode's 296) and a pinned run.
export const SEED = NATIVE_CITY;
export const RUN = 4242;
export const DT = 1 / 60;

/** `Math.random` as `?seedrandom=N` leaves it (util/determinism.js); Swift's `seedMathRandom`. */
export function seedRandom(seed) {
  let a = seed >>> 0;
  Math.random = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const list = (typed, n) => Array.from(typed.subarray(0, n));
/** An InstancedMesh as the renderer is handed it: count, matrices, colours, per-instance alpha. */
export function pool(mesh, { count = mesh.count } = {}) {
  const out = { count, matrices: list(mesh.instanceMatrix.array, count * 16) };
  if (mesh.instanceColor) out.colors = list(mesh.instanceColor.array, count * 3);
  const alpha = mesh.geometry.attributes.aAlpha;
  if (alpha) out.alphas = list(alpha.array, count);
  return out;
}
/** A posed Object3D: local position, quaternion, scale, visible. */
export function node(o) {
  return { p: [o.position.x, o.position.y, o.position.z], q: [o.quaternion.x, o.quaternion.y, o.quaternion.z, o.quaternion.w], s: [o.scale.x, o.scale.y, o.scale.z], v: o.visible };
}
const plain = (v) => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (ArrayBuffer.isView(v)) return Array.from(v, plain);
  if (Array.isArray(v)) return v.map(plain);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined).map(([k, x]) => [k, plain(x)]));
  return v ?? null;
};

for (const name of modules) {
  const lines = [];
  const t = {
    SEED, RUN, DT, seedRandom, pool, node,
    emit: (frame, state = null, buf = null) => lines.push(JSON.stringify({ frame, state: plain(state), buf: plain(buf) })),
    input: (object) => writeFileSync(path.join(dir, `${name}.in.json`), JSON.stringify(plain(object))),
  };
  seedRandom(1);
  const scenario = await import(path.join(here, 'crashtrace', `${name}.mjs`));
  await scenario.default(t);
  writeFileSync(path.join(dir, `${name}.web.jsonl`), `${lines.join('\n')}\n`);
  console.log(`${name}: ${lines.length} samples`);
}
