/**
 * The story events' parity trace (docs/native.md): each scenario runs the web's own modules under
 * node and prints their state and every transform / instance buffer they write, every N steps; the
 * Swift port (native/RocketRides/tools/storytrace) prints the same, and `--diff` compares them.
 *
 *   node tools/storytrace.mjs --list
 *   node tools/storytrace.mjs <scenario> --out web.jsonl [--seed 296] [--run 7] [--every 10] [--arg k=v ...]
 *   node tools/storytrace.mjs --diff web.jsonl native.jsonl
 *   node tools/storytrace.mjs --all [--run 7] [--only <substring>] [--bin <native tool>]
 *                                                    every scenario, web and native, diffed (needs build.sh run first)
 *
 * Scenarios live in tools/storytrace/*.mjs, each exporting `scenarios = { name: (ctx) => void }` with
 * `ctx = { seed, run, every, args, emit(obj) }`. A number under a key named `f32` (a float32 buffer the
 * web writes) is held to 1e-5; every other number to 1e-9.
 */
import './classicpeople.mjs';
import { NATIVE_CITY } from './nativecity.mjs';
import { readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const flag = (name, fallback = null) => { const k = argv.indexOf(`--${name}`); return k < 0 ? fallback : argv[k + 1]; };
const has = (name) => argv.includes(`--${name}`);

async function load() {
  const all = {};
  for (const file of readdirSync(join(here, 'storytrace')).sort()) {
    if (!file.endsWith('.mjs') || file.startsWith('_')) continue;
    const mod = await import(join(here, 'storytrace', file));
    for (const [name, fn] of Object.entries(mod.scenarios ?? {})) all[name] = fn;
  }
  return all;
}

export function diff(fileA, fileB, { quiet = false } = {}) {
  const read = (p) => readFileSync(p, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const a = read(fileA);
  const b = read(fileB);
  let worst = 0; let worstAt = null; let worst32 = 0; let worst32At = null; let first = null; let compared = 0;
  const walk = (p, q, path, line, f32) => {
    if (typeof p === 'number' && typeof q === 'number') {
      compared++;
      const err = Math.abs(p - q);
      if (f32) { if (err > worst32) { worst32 = err; worst32At = { line, path }; } }
      else if (err > worst) { worst = err; worstAt = { line, path }; }
      if (!(err <= (f32 ? 1e-5 : 1e-9))) first ??= { line, path, web: p, native: q };
      return;
    }
    if (p === null || q === null || typeof p !== 'object' || typeof q !== 'object') {
      if (p !== q) first ??= { line, path, web: p, native: q };
      return;
    }
    const keys = Array.isArray(p) ? [...Array(Math.max(p.length, q.length)).keys()] : [...new Set([...Object.keys(p), ...Object.keys(q)])];
    for (const k of keys) {
      if (!(k in p) || !(k in q)) { first ??= { line, path: `${path}.${k}`, web: p[k] ?? '(missing)', native: q[k] ?? '(missing)' }; continue; }
      walk(p[k], q[k], `${path}.${k}`, line, f32 || k === 'f32');
    }
  };
  if (a.length !== b.length) first = { line: -1, path: 'lines', web: a.length, native: b.length };
  for (let n = 0; n < Math.min(a.length, b.length); n++) walk(a[n], b[n], '', n, false);
  const report = { lines: a.length, compared, worst, worstAt, worstF32: worst32, worstF32At: worst32At, firstDivergence: first };
  if (!quiet) console.log(JSON.stringify(report, null, 1));
  return report;
}

async function runWeb(all, name, out, { seed, run, every, args }) {
  const lines = [];
  await all[name]({ seed, run, every, args, emit: (o) => lines.push(JSON.stringify(o)) });
  writeFileSync(out, `${lines.join('\n')}\n`);
  return lines.length;
}

const seed = Number(flag('seed', NATIVE_CITY));
const run = Number(flag('run', 7));
const every = Number(flag('every', 10));
const args = {};
argv.forEach((a, k) => { if (a === '--arg') { const [key, v] = argv[k + 1].split('='); args[key] = v; } });

if (has('diff')) {
  const k = argv.indexOf('--diff');
  process.exit(diff(argv[k + 1], argv[k + 2]).firstDivergence === null ? 0 : 1);
} else if (has('list')) {
  console.log(Object.keys(await load()).join('\n'));
} else if (has('all')) {
  const all = await load();
  const dir = flag('dir', join(here, '..', 'native/RocketRides/build/story/traces'));
  mkdirSync(dir, { recursive: true });
  const bin = flag('bin', join(here, '..', 'native/RocketRides/build/story/storytrace'));
  const only = flag('only');
  let bad = 0;
  for (const name of Object.keys(all)) {
    if (only && !name.includes(only)) continue;
    const web = join(dir, `${name}.web.jsonl`);
    const nat = join(dir, `${name}.native.jsonl`);
    const n = await runWeb(all, name, web, { seed, run, every, args });
    try {
      execFileSync(bin, [name, nat, String(seed), String(run), String(every), ...Object.entries(args).map(([k, v]) => `${k}=${v}`)], { stdio: ['ignore', 'inherit', 'inherit'] });
    } catch (e) { console.log(`${name.padEnd(28)} NATIVE FAILED`); bad++; continue; }
    const r = diff(web, nat, { quiet: true });
    const ok = r.firstDivergence === null;
    if (!ok) bad++;
    console.log(`${name.padEnd(28)} ${String(n).padStart(5)} lines ${String(r.compared).padStart(9)} numbers  max ${r.worst.toExponential(2)}  f32 ${r.worstF32.toExponential(2)}  ${ok ? 'OK' : `DIVERGES ${JSON.stringify(r.firstDivergence)}`}`);
  }
  process.exit(bad ? 1 : 0);
} else {
  const all = await load();
  const name = argv[0];
  if (!all[name]) { console.error(`no scenario "${name}"; --list`); process.exit(2); }
  const out = flag('out', `${name}.web.jsonl`);
  console.log(`${out}: ${await runWeb(all, name, out, { seed, run, every, args })} lines`);
}
