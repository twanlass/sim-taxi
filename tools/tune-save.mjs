// The dev server's half of the Save button (game/tunesave.js): every tuned value lands back in the
// `*_DEFAULTS` literal it came from, so `git diff` shows the change in the place a person would have
// typed it (Tyler, 2026-12-05: "a simple save button top right that lets me commit those changes so
// that I don't have to copy/paste values from the game dev ui to my console").
//
// Dev server only (`apply: 'serve'`), loopback only, and it writes only the files in TARGETS plus
// the variant hand-off file. The client names a *target*, never a path.
//
// **Only value spans are rewritten.** The file is parsed (rollup's `parseAst`, already here under
// Vite), the property is found by key path, and the source between its value node's start and end
// is replaced — so the comments beside a number, which in this project are most of the point, are
// left exactly where they were. A value that is a bare identifier (`kick: BOOST_KICK`) rewrites that
// constant's declaration when the object is the constant's only reader; when anything else reads it
// too (`HARD_BRAKE = 2 * BRAKE`), or it is imported (`cruise: SPEED`, which is every ambient car's
// cruise as well), the number goes into the object in its place, because that is what the slider
// changed and all it changed. Anything else that is not a literal is refused and reported rather
// than guessed at. Every edit is re-parsed and read back before anything is written
// (CLAUDE.md: no blind replace).
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { parseAst } from 'rollup/parseAst';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const LIMIT = 4 * 1024 * 1024;

/**
 * target -> the file it lives in, and the top-level consts in it a save may touch (the first is the
 * one a value without a `name` means). game/tunesave.js names the same targets; the check suite
 * holds the two lists to each other and every const here to its file.
 */
const T = (file, ...exports) => ({ file, exports });
export const TARGETS = {
  procmat: T('src/city/procdefaults.js', 'PROC_DEFAULTS'),
  proccolor: T('src/city/procdefaults.js', 'PROC_COLOR_DEFAULTS'),
  roadtex: T('src/util/geo.js', 'ROAD_TEX_DEFAULTS'),
  finish: T('src/util/geo.js', 'FINISH_DEFAULTS', 'PAINT_LOOK_NUMBERS'),
  gloss: T('src/util/geo.js', 'GLOSS_GLOBAL_DEFAULTS'),
  rim: T('src/util/geo.js', 'RIM_DEFAULTS', 'RIM_STRENGTH', 'PAINT_LOOK_RIM_WIDTH', 'PAINT_LOOK_FLIP', 'PAINT_LOOK_STREAKS'),
  shadow: T('src/util/geo.js', 'SHADOW_TINT'),
  palette: T('src/palette.js', 'PALETTE'),
  grade: T('src/game/colorgrade.js', 'GRADE_DEFAULTS'),
  crt: T('src/game/crt.js', 'CRT_DEFAULTS'),
  bloom: T('src/game/bloom.js', 'BLOOM_DEFAULTS', 'BLOOM_INTENSITY'),
  loco: T('src/sim/traffic.js', 'LOCO_DEFAULTS'),
  daylight: T('src/game/daylight.js', 'KEYS', 'DAY_SECONDS'),
  softness: T('src/game/splitshadow.js', 'DEFAULT_SOFTNESS'),
  haze: T('src/game/scene.js', 'HAZE_TOP', 'HAZE_SKY_H', 'HAZE_SATURATION'),
  difficulty: T('src/game/difficulty.js', 'TUNING', 'MODES'),
  routeblend: T('src/game/routeline.js', 'ROUTE_BLEND_DEFAULT'),
  wreck: T('src/game/blast.js', 'DEFAULT_WRECK_STYLE'),
  aogl: T('src/game/ssao.js', 'AO_STRENGTH'),
  aogpu: T('src/game/gpuframe.js', 'STRENGTH'),
  clouds: T('src/game/clouds.js', 'COUNT', 'OVERLAP', 'BAND', 'DRIFT_SPEED', 'OVER_CITY'),
  entrance: T('src/game/cityentry.js', 'WAVE', 'JITTER', 'ENTRY_DUR', 'OVERSHOOT', 'DUST'),
  freedrive: T('src/game/freedrive.js', 'FREE_TUNING', 'PAD_STEER'),
  quarter: T('src/game/camera.js', 'QUARTER_VIEW'),
  // The sticks' dead zones as the Drive panel tunes them: their own object in main.js (with the
  // touch stick's throw), built from the joystick's and the pad's constants. Saving writes numbers into
  // it and leaves those alone, because `?stick=classic` and the rails steering read `DEAD_ZONE` too.
  dead: T('src/main.js', 'STICK_DEAD_DEFAULT'),
  rivers: T('src/city/blockswaps.js', 'RIVER_BENDS'),
  roads: T('src/city/blockswaps.js', 'ROAD_SWEEPS'),
  fogline: T('src/city/blockswaps.js', 'FOG_LINES'),
  smash: T('src/city/blockswaps.js', 'PLACED_PROPS'),
  // The audio mix is JSON (sfx.js imports it); the name is only the wrapper's.
  mix: { file: 'assets/audio/mix.json', exports: ['MIX'], json: true },
};

/** ⌘-click variant changes are edits to particular meshes, not numbers: Claude bakes these into builders. */
export const PENDING = 'tools/matedit-pending.json';

// --- Reading the tree --------------------------------------------------------------------------

const keyName = (prop) => (prop.key.type === 'Identifier' ? prop.key.name : String(prop.key.value));

/** `Object.freeze({...})` is the same object as `{...}` for our purposes. */
function unwrap(node) {
  while (node && node.type === 'CallExpression' && node.arguments.length === 1
    && node.callee.type === 'MemberExpression' && node.callee.object.name === 'Object'
    && node.callee.property.name === 'freeze') node = node.arguments[0];
  return node;
}

function topConst(ast, name) {
  for (let stmt of ast.body) {
    if (stmt.type === 'ExportNamedDeclaration' && stmt.declaration) stmt = stmt.declaration;
    if (stmt.type !== 'VariableDeclaration') continue;
    for (const d of stmt.declarations) if (d.id.type === 'Identifier' && d.id.name === name) return d;
  }
  return null;
}

/** The literal a node spells, or `undefined` if it is not one we can read (and so not one we may write). */
function literalOf(node) {
  node = unwrap(node);
  if (!node) return undefined;
  if (node.type === 'Literal' && node.regex === undefined) return node.value;
  if (node.type === 'UnaryExpression' && node.operator === '-' && node.argument.type === 'Literal'
    && typeof node.argument.value === 'number') return -node.argument.value;
  if (node.type === 'ArrayExpression') {
    const out = node.elements.map(literalOf);
    return out.some((v) => v === undefined) ? undefined : out;
  }
  if (node.type === 'ObjectExpression') {
    const out = {};
    for (const p of node.properties) {
      if (p.type !== 'Property' || p.computed) return undefined;
      const v = literalOf(p.value);
      if (v === undefined) return undefined;
      out[keyName(p)] = v;
    }
    return out;
  }
  return undefined;
}

/**
 * How many times `name` is read in the file: every Identifier but declarations, non-computed
 * property keys and member names.
 */
function countRefs(ast, name) {
  let n = 0;
  const visit = (node, skip) => {
    if (!node || typeof node.type !== 'string') return;
    if (node.type === 'Identifier') { if (node.name === name && node !== skip) n++; return; }
    for (const [k, v] of Object.entries(node)) {
      if (k === 'type' || k === 'start' || k === 'end') continue;
      if (node.type === 'Property' && k === 'key' && !node.computed) continue;
      if (node.type === 'MemberExpression' && k === 'property' && !node.computed) continue;
      if (node.type === 'VariableDeclarator' && k === 'id') continue;
      if ((node.type === 'ImportSpecifier' || node.type === 'ImportDefaultSpecifier') && k !== 'type') continue;
      if (Array.isArray(v)) v.forEach((x) => visit(x));
      else if (v && typeof v === 'object') visit(v);
    }
  };
  visit(ast);
  return n;
}

/**
 * Where `path` lives under the export: the value node to replace, or the object to insert into.
 * An identifier is followed to its `const` when the object is its only reader (see the top).
 * A numeric key indexes an array literal (`KEYS[5].sun`).
 */
function locate(ast, exportName, path) {
  const decl = topConst(ast, exportName);
  if (!decl) return { error: `no top-level const ${exportName}` };
  // An empty path is the const itself: `export const DEAD_ZONE = 12;`.
  if (!path.length) return { node: decl.init };
  let obj = unwrap(decl.init);
  for (let i = 0; i < path.length; i++) {
    let value;
    if (obj?.type === 'ArrayExpression' && /^\d+$/.test(path[i])) {
      value = obj.elements[Number(path[i])];
      if (!value) return { error: `${path.slice(0, i + 1).join('.')} is past the end of the array` };
    } else {
      if (!obj || obj.type !== 'ObjectExpression') return { error: `${path.slice(0, i).join('.') || exportName} is not an object literal` };
      const prop = obj.properties.find((p) => p.type === 'Property' && !p.computed && keyName(p) === path[i]);
      if (!prop) return { insertInto: obj, missing: path.slice(i) };
      value = prop.value;
    }
    let via = null;
    let replaced = null;
    if (value.type === 'Identifier') {
      const target = topConst(ast, value.name);
      if (target?.init && literalOf(target.init) !== undefined && countRefs(ast, value.name) === 1) {
        via = value.name;
        value = target.init;
      } else if (i === path.length - 1) {
        replaced = value.name;
      } else {
        return { error: `${path.slice(0, i + 1).join('.')} is ${value.name}, which is not an object literal here` };
      }
    }
    if (i === path.length - 1) return { node: value, via, replaced };
    obj = unwrap(value);
  }
  return { error: 'empty path' };
}

// --- Writing values ----------------------------------------------------------------------------

const IDENT = /^[A-Za-z_$][\w$]*$/;

/**
 * A value as this project writes it: single quotes, `[0, 0.25]`, `{ a: 1 }`. Under `json`, as
 * assets/audio/mix.json writes it: double quotes, every key quoted, `{ "gain": 1 }`.
 */
export function literal(v, json = false) {
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) throw new Error(`not a finite number: ${v}`);
    return String(Object.is(v, -0) ? 0 : v);
  }
  if (typeof v === 'string') return json ? JSON.stringify(v) : `'${v.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
  if (typeof v === 'boolean' || v === null) return String(v);
  if (Array.isArray(v)) return `[${v.map((x) => literal(x, json)).join(', ')}]`;
  if (typeof v === 'object') {
    const parts = Object.entries(v).map(([k, x]) => `${keyText(k, json)}: ${literal(x, json)}`);
    return parts.length ? `{ ${parts.join(', ')} }` : '{}';
  }
  throw new Error(`cannot write a ${typeof v}`);
}
const keyText = (k, json) => (json ? JSON.stringify(k) : IDENT.test(k) ? k : literal(k));

const lineStart = (src, at) => src.lastIndexOf('\n', at - 1) + 1;
const indentAt = (src, at) => /^[ \t]*/.exec(src.slice(lineStart(src, at)))[0];

/** Skip whitespace and comments from `at`; return the index of the next real character. */
function skipTrivia(src, at, end) {
  while (at < end) {
    if (/\s/.test(src[at])) at++;
    else if (src.startsWith('//', at)) { const nl = src.indexOf('\n', at); at = nl < 0 ? end : nl + 1; }
    else if (src.startsWith('/*', at)) { const close = src.indexOf('*/', at + 2); at = close < 0 ? end : close + 2; }
    else break;
  }
  return at;
}

/** Insert `key: value` as the last property of an object literal, in its own layout. */
function insertProperty(src, obj, key, value, json) {
  const text = `${keyText(key, json)}: ${literal(value, json)}`;
  const close = obj.end - 1; // the `}`
  const props = obj.properties;
  if (!props.length) {
    const pad = indentAt(src, obj.start);
    return `${src.slice(0, obj.start)}{\n${pad}  ${text}${json ? '' : ','}\n${pad}}${src.slice(obj.end)}`;
  }
  const last = props[props.length - 1];
  const after = skipTrivia(src, last.end, close);
  const hasComma = src[after] === ',';
  const multiline = src.slice(last.end, close).includes('\n');
  if (multiline) {
    // On its own line, at the last property's indent, just above the closing brace.
    const at = lineStart(src, close);
    const pad = indentAt(src, last.start);
    let out = `${src.slice(0, at)}${pad}${text}${json ? '' : ','}\n${src.slice(at)}`;
    if (!hasComma) out = `${out.slice(0, last.end)},${out.slice(last.end)}`;
    return out;
  }
  const at = hasComma ? after + 1 : last.end;
  return `${src.slice(0, at)}${hasComma ? '' : ','} ${text}${src.slice(at)}`;
}

const nest = (keys, value) => keys.reduceRight((v, k) => ({ [k]: v }), value);

function same(a, b) {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a));
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => same(x, b[i]));
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const ka = Object.keys(a);
    return ka.length === Object.keys(b).length && ka.every((k) => same(a[k], b[k]));
  }
  return a === b;
}

/**
 * Apply `edits` (`[{ path, value }]`) to the export `exportName` in `source`. Pure: returns
 * `{ source, done: [{ path, via? }], rejected: [{ path, reason }] }` and never touches the disk.
 * Each edit is applied to a fresh parse of the last one's output and read back afterwards.
 */
export function applyTuneEdits(source, exportName, edits, { json = false } = {}) {
  // A JSON file is parsed as the value of a const, so the one walker serves both; the wrapper comes
  // off again at the end.
  if (json) {
    const head = `export const ${exportName} = `;
    const out = applyTuneEdits(`${head}${source.trimEnd()};\n`, exportName, edits.map((e) => ({ ...e, json: true })));
    const body = out.source.slice(head.length).replace(/;\n$/, '');
    try { JSON.parse(body); } catch (err) { return { source, done: [], rejected: edits.map(({ path }) => ({ path, reason: `would not be valid JSON: ${err.message}` })) }; }
    return { ...out, source: `${body}\n` };
  }
  let src = source;
  const done = [];
  const rejected = [];
  for (const { path, value, json: asJson = false } of edits) {
    try {
      if (!Array.isArray(path) || !path.every((k) => typeof k === 'string')) throw new Error('bad path');
      const ast = parseAst(src);
      const at = locate(ast, exportName, path);
      if (at.error) throw new Error(at.error);
      let next;
      if (at.node) {
        if (!at.replaced && literalOf(at.node) === undefined) throw new Error('its value is an expression, not a literal; change it by hand');
        next = src.slice(0, at.node.start) + literal(value, asJson) + src.slice(at.node.end);
      } else {
        const [key, ...rest] = at.missing;
        next = insertProperty(src, at.insertInto, key, nest(rest, value), asJson);
      }
      const check = locate(parseAst(next), exportName, path);
      if (!check.node || !same(literalOf(check.node), value)) throw new Error('did not read back after the edit');
      src = next;
      done.push({ path, ...(at.via ? { via: at.via } : {}), ...(at.replaced ? { replaced: at.replaced } : {}) });
    } catch (err) {
      rejected.push({ path, reason: err.message });
    }
  }
  return { source: src, done, rejected };
}

/** The current value of every leaf an export spells, for the check suite. */
export function readDefaults(source, exportName) {
  const decl = topConst(parseAst(source), exportName);
  return decl ? literalOf(decl.init) : undefined;
}

// --- The variant hand-off ----------------------------------------------------------------------

// One entry per thing changed: the same mesh, the same object (seed) or part (where it was clicked),
// in the same city. A second change to it keeps the first `from` and takes the latest `to`.
const variantKey = (e) => `${e.mesh}|${e.part ? `part@${e.at}` : `seed:${e.seed}`}|${e.citySeed}`;

/** Merge new ⌘-click edits into the pending list. */
export function mergePending(prior, { variants = [], uberAdded = [], seed, url }) {
  const out = {
    note: 'Material variant changes from Edit mode, waiting to be baked into the builders. '
      + 'Ask Claude to "bake pending material edits"; delete entries once they are in the code.',
    variants: [...(prior?.variants ?? [])],
    uberAdded: [...new Set([...(prior?.uberAdded ?? []), ...uberAdded])],
  };
  const saved = new Date().toISOString().slice(0, 10);
  for (const v of variants) {
    const entry = { ...v, citySeed: seed, url, saved };
    const i = out.variants.findIndex((e) => variantKey(e) === variantKey(entry));
    if (i >= 0) out.variants[i] = { ...entry, from: out.variants[i].from };
    else out.variants.push(entry);
  }
  return out;
}

// --- The plugin --------------------------------------------------------------------------------

export function tuneSaver() {
  const quiet = new Map(); // absolute path -> until when its change should not reload the page
  return {
    name: 'tune-saver',
    apply: 'serve',
    // The live page already holds every value it just saved, and a reload would throw away the
    // Edit-mode framing on every Save. The module graph is still invalidated, so the next reload
    // reads the new source.
    handleHotUpdate(ctx) {
      const until = quiet.get(ctx.file);
      if (until && Date.now() < until) return [];
      return undefined;
    },
    configureServer(server) {
      server.middlewares.use('/__tunesave', (req, res) => {
        const local = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
        if (req.method !== 'POST' || !local) { res.statusCode = 403; res.end(); return; }
        let body = '';
        let size = 0;
        req.setEncoding('utf8');
        req.on('data', (chunk) => {
          size += chunk.length;
          if (size > LIMIT) { res.statusCode = 413; res.end(); req.destroy(); return; }
          body += chunk;
        });
        req.on('end', async () => {
          if (res.writableEnded) return;
          const reply = (code, json) => { res.statusCode = code; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(json)); };
          try {
            const { values = [], variants = [], uberAdded = [], seed = null, url = '' } = JSON.parse(body);
            const rejected = [];
            const byFile = new Map();
            for (const v of values) {
              const t = TARGETS[v.target];
              const name = v.name ?? t?.exports[0];
              if (!t || !t.exports.includes(name)) {
                rejected.push({ id: v.id, target: v.target, path: v.path, reason: t ? `${name} is not saved from here` : 'unknown target' });
                continue;
              }
              const key = `${t.file}|${name}`;
              if (!byFile.has(key)) byFile.set(key, { file: t.file, exportName: name, json: t.json, target: v.target, edits: [] });
              byFile.get(key).edits.push({ path: v.path, value: v.value, id: v.id });
            }
            // One read and one write per file, however many exports in it were touched.
            const sources = new Map();
            const originals = new Map();
            const files = [];
            for (const group of byFile.values()) {
              const abs = ROOT + group.file;
              if (!originals.has(abs)) originals.set(abs, await readFile(abs, 'utf8'));
              const src = sources.get(abs) ?? originals.get(abs);
              const out = applyTuneEdits(src, group.exportName, group.edits, { json: group.json });
              sources.set(abs, out.source);
              const idOf = (path) => group.edits.find((e) => e.path.join('.') === path.join('.'))?.id;
              for (const r of out.rejected) rejected.push({ id: idOf(r.path), target: group.target, name: group.exportName, ...r });
              if (out.done.length) files.push({ file: group.file, target: group.target, name: group.exportName, done: out.done.map((d) => ({ ...d, id: idOf(d.path) })) });
            }
            for (const [abs, src] of sources) {
              if (src === originals.get(abs)) continue;
              quiet.set(abs, Date.now() + 2000);
              await writeFile(abs, src);
            }
            let pending = 0;
            if (variants.length || uberAdded.length) {
              const abs = ROOT + PENDING;
              let prior = null;
              try { prior = JSON.parse(await readFile(abs, 'utf8')); } catch { /* first save */ }
              const merged = mergePending(prior, { variants, uberAdded, seed, url });
              await writeFile(abs, `${JSON.stringify(merged, null, 2)}\n`);
              pending = variants.length + uberAdded.length;
            }
            reply(200, { ok: true, files, rejected, pending });
          } catch (err) {
            reply(400, { ok: false, error: err.message });
          }
        });
      });
    },
  };
}
