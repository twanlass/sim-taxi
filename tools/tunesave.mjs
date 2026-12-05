/**
 * The Save button's source rewriter (tools/tune-save.mjs), run against the real files in memory.
 * Nothing is written to disk.
 *
 * What is held here: every target the client can name is one the server knows, and its export
 * still exists where the server looks for it (a renamed `*_DEFAULTS` would otherwise turn into a
 * button that saves nothing); every leaf of every target survives a rewrite and reads back; the
 * comment beside a value is left on its line; an identifier is followed to its constant; a missing
 * key is inserted in the object's own layout; an expression is refused rather than overwritten.
 *
 *   node tools/tunesave.mjs
 */
import { readFile } from 'node:fs/promises';
import { applyTuneEdits, readDefaults, mergePending, literal, TARGETS } from './tune-save.mjs';
import { TUNE_TARGETS, diffTuning } from '../src/game/tunesave.js';

const results = [];
const failures = [];
function check(name, ok, detail = '') {
  results.push(ok);
  if (!ok) failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
}

const ROOT = new URL('../', import.meta.url);
const read = (file) => readFile(new URL(file, ROOT), 'utf8');

// --- The two lists agree, and every export is where the server looks -------------------------------
check('client and server name the same targets',
  [...TUNE_TARGETS].sort().join() === Object.keys(TARGETS).sort().join(),
  `${TUNE_TARGETS.join()} vs ${Object.keys(TARGETS).join()}`);

const leaves = (obj, path = []) => Object.entries(obj ?? {}).flatMap(([k, v]) => (
  v && typeof v === 'object' && !Array.isArray(v) ? leaves(v, [...path, k]) : [[[...path, k], v]]));

for (const [target, { file, exports, json }] of Object.entries(TARGETS)) for (const exportName of exports) {
  const src = await read(file);
  if (json) {
    const out = applyTuneEdits(src, exportName, [{ path: ['master'], value: 0.5 }], { json: true });
    check(`${target}: ${file} rewrites as JSON and still parses`, out.done.length === 1 && JSON.parse(out.source).master === 0.5,
      JSON.stringify(out.rejected));
    continue;
  }
  const decl = new RegExp(`(^|\\n)(export )?const ${exportName}\\b`).test(src);
  check(`${target}: ${exportName} is a top-level const in ${file}`, decl);
  if (!decl) continue;
  // Every leaf the source spells as a literal rewrites and reads back, and an in-place rewrite
  // never moves a line (so nothing beside it moved either).
  const values = readDefaults(src, exportName);
  if (values === undefined) {
    // LOCO_DEFAULTS, FREE_TUNING and BLOOM_DEFAULTS name constants for some values; the identifier
    // rule is covered below.
    continue;
  }
  if (typeof values !== 'object') {
    const v = typeof values === 'number' ? values + 1 : `${values}x`;
    const out = applyTuneEdits(src, exportName, [{ path: [], value: v }]);
    check(`${target}: ${exportName} rewrites as one value`, out.done.length === 1 && readDefaults(out.source, exportName) === v);
    continue;
  }
  const bumped = leaves(values).filter(([, v]) => typeof v === 'number').map(([path, v]) => ({ path, value: v + 1 }));
  const out = applyTuneEdits(src, exportName, bumped);
  check(`${target}: every numeric leaf rewrites (${bumped.length})`, out.rejected.length === 0 && out.done.length === bumped.length,
    JSON.stringify(out.rejected.slice(0, 2)));
  check(`${target}: no line moved`, out.source.split('\n').length === src.split('\n').length);
  const back = readDefaults(out.source, exportName);
  check(`${target}: the rewrite reads back`, bumped.every(({ path, value }) => path.reduce((o, k) => o?.[k], back) === value));
}

// --- The cases the rest of the tool exists for --------------------------------------------------------
{
  const src = await read('src/city/procdefaults.js');
  const line = src.split('\n').find((l) => /^\s*brickH:/.test(l));
  const out = applyTuneEdits(src, 'PROC_DEFAULTS', [{ path: ['brickH'], value: 0.42 }]);
  const after = out.source.split('\n').find((l) => /^\s*brickH:/.test(l));
  check('a value keeps the comment beside it', after === line.replace(/brickH: [^,]+,/, 'brickH: 0.42,'), after);
}
{
  // The identifier rule: the const when the object is its only reader, the object otherwise.
  const src = "import { S } from './x.js';\nconst A = 1; // a\nconst B = 2;\nconst C = B * 2;\nexport const X = { a: A, b: B, s: S };\n";
  const out = applyTuneEdits(src, 'X', [{ path: ['a'], value: 5 }, { path: ['b'], value: 7 }, { path: ['s'], value: 9 }]);
  check('a const read only by the object is rewritten in place', out.source.includes('const A = 5; // a') && out.source.includes('a: A,'), out.source);
  check('a const read elsewhere too is left alone, the number going into the object',
    out.source.includes('const B = 2;') && out.source.includes('b: 7,'), out.source);
  check('an imported value is replaced in the object', out.source.includes('s: 9 }') && out.done[2]?.replaced === 'S', JSON.stringify(out.done));
  const real = applyTuneEdits(await read('src/game/freedrive.js'), 'FREE_TUNING', [{ path: ['cruise'], value: 9.5 }]);
  check("free driving's cruise does not move every ambient car's (SPEED is imported)", real.done[0]?.replaced === 'SPEED' && real.source.includes('cruise: 9.5'),
    JSON.stringify(real.done));
}
{
  const src = await read('src/game/daylight.js');
  const out = applyTuneEdits(src, 'KEYS', [{ path: ['5', 'sun'], value: '#ABCDEF' }]);
  check('an array index reaches a keyframe row', out.done.length === 1 && readDefaults(out.source, 'KEYS')?.[5]?.sun === '#ABCDEF', JSON.stringify(out.rejected));
}
{
  const src = await read('src/game/difficulty.js');
  const out = applyTuneEdits(src, 'MODES', [{ path: ['hard', 'tuning', 'paceStart'], value: 1.2 }]);
  check('a mode patch nested in Object.freeze rewrites', out.done.length === 1 && out.source.includes('paceStart: 1.2, pressureStart: 1.0'), JSON.stringify(out.rejected));
}
{
  const src = await read('src/city/procdefaults.js');
  const out = applyTuneEdits(src, 'PROC_COLOR_DEFAULTS', [{ path: ['CAST'], value: ['#a1b2c3', 0.5] }, { path: ['BRICK'], value: ['#000000', 1] }]);
  const v = readDefaults(out.source, 'PROC_COLOR_DEFAULTS');
  check('keys insert into an empty object', v?.CAST?.[0] === '#a1b2c3' && v?.BRICK?.[1] === 1, JSON.stringify(v));
}
{
  const src = await read('src/game/colorgrade.js');
  const out = applyTuneEdits(src, 'GRADE_DEFAULTS', [
    { path: ['adjust', 'vibrance'], value: 0.2 },
    { path: ['adjust', 'curve', 'r'], value: [0, 0.2, 0.5, 0.75, 1] },
    { path: ['adjust', 'exposure'], value: 0.6 },
  ]);
  const v = readDefaults(out.source, 'GRADE_DEFAULTS');
  check('a nested key inserts beside the shipped ones', v?.adjust?.vibrance === 0.2 && v?.adjust?.curve?.r?.[1] === 0.2
    && v?.adjust?.curve?.g?.[2] === 0.501 && v?.adjust?.exposure === 0.6, JSON.stringify(v?.adjust));
}
{
  const one = applyTuneEdits('export const X = { a: 1 };\n', 'X', [{ path: ['b'], value: 2 }]);
  check('a one-line object stays one line', one.source === 'export const X = { a: 1, b: 2 };\n', one.source);
  const trail = applyTuneEdits('export const X = Object.freeze({\n  a: 1, // one\n});\n', 'X', [{ path: ['b'], value: 'x' }]);
  check('a multi-line object gets its own line at the same indent',
    trail.source === "export const X = Object.freeze({\n  a: 1, // one\n  b: 'x',\n});\n", JSON.stringify(trail.source));
  const bare = applyTuneEdits('export const X = {\n  a: 1 // no comma\n};\n', 'X', [{ path: ['b'], value: 2 }]);
  check('a missing trailing comma is added', readDefaults(bare.source, 'X')?.b === 2, JSON.stringify(bare.source));
  const expr = applyTuneEdits('const Y = 2;\nexport const X = { a: 2 * Y };\n', 'X', [{ path: ['a'], value: 5 }]);
  check('an expression is refused, not overwritten', expr.rejected.length === 1 && expr.source.includes('2 * Y'));
  const none = applyTuneEdits('export const X = {};\n', 'NOPE', [{ path: ['a'], value: 1 }]);
  check('an unknown export is refused', none.rejected.length === 1);
  const neg = applyTuneEdits('export const X = { a: -0.5 };\n', 'X', [{ path: ['a'], value: -0.25 }]);
  check('a negative number rewrites', neg.source === 'export const X = { a: -0.25 };\n', neg.source);
  check("strings are written in the house's single quotes", literal("it's") === "'it\\'s'");
}

// --- The client's diff ------------------------------------------------------------------------------
{
  const base = { a: 1, b: { c: 2 }, s: 'x' };
  const live = { a: 1 + 1e-12, b: { c: 0.1 + 0.2 }, s: 'x', extra: 5, fn: () => 1 };
  const d = diffTuning(base, live);
  check('the diff is only what moved, tidied', d.length === 1 && d[0].path.join('.') === 'b.c' && d[0].value === 0.3, JSON.stringify(d));
  const di = diffTuning(base, live, { insert: true });
  check('insert mode also takes keys the source lacks', di.some((x) => x.path[0] === 'extra') && !di.some((x) => x.path[0] === 'fn'));
  const ds = diffTuning({ k: 1 }, { k: 2 }, { skip: ([k]) => k === 'k' });
  check('skip leaves a key out', ds.length === 0);
}

// --- The variant hand-off -----------------------------------------------------------------------------
{
  const first = mergePending(null, { variants: [{ mesh: 'bridge', scope: 'object', seed: 12.5, at: [1, 2, 3], from: 'None', to: 'Brick' }], seed: 7 });
  const second = mergePending(first, { variants: [{ mesh: 'bridge', scope: 'object', seed: 12.5, at: [1, 2, 3], from: 'Brick', to: 'Cast concrete' }], seed: 7 });
  check('a second change to the same thing keeps the first from and the latest to',
    second.variants.length === 1 && second.variants[0].from === 'None' && second.variants[0].to === 'Cast concrete', JSON.stringify(second.variants));
  const other = mergePending(second, { variants: [{ mesh: 'bridge', scope: 'object', seed: 12.5, at: [1, 2, 3], from: 'None', to: 'Brick' }], seed: 8 });
  check('the same mesh in another city is another entry', other.variants.length === 2);
}

const passed = results.filter(Boolean).length;
for (const line of failures.slice(0, 12)) console.log(`  FAIL ${line}`);
console.log(`${passed}/${results.length} checks passed`);
process.exit(failures.length ? 1 : 0);
