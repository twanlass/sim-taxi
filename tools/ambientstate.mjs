/**
 * What the ambient effects read off the built city, for the native port (docs/native.md, the
 * ambient slice).
 *
 *   node tools/ambientstate.mjs [--seed 296] [--out native/RocketRides/Data/ambient.json] [--only a,b]
 *
 * The Swift effects are ported file for file, but some of what they start from is derived from
 * meshes and layout the app never regenerates: the cloud lanes, the manholes, the tree crowns the
 * leaves fall from, the crane's pivot, the signs' pivots. This builds the city headless in
 * main.js's order and off main.js's seed offsets (as tools/zfight.mjs and tools/simstate.mjs do)
 * and writes one section per module. Each section is `tools/ambientstate/<module>.mjs`, exporting
 * `default (ctx) => object`; `ctx` is the shared, lazily built city below. The palette goes in whole,
 * as three holds it (linear rgb), so no module ports a colour by hand.
 */
import { NATIVE_CITY } from './nativecity.mjs';
import { writeFileSync, readdirSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import * as THREE from 'three';
import { makeRng } from '../src/util/rng.js';
import { PALETTE } from '../src/palette.js';
import { createLayout } from '../src/city/layout.js';
import { planTrades } from '../src/city/blockswaps.js';
import { createBuildings } from '../src/city/buildings.js';
import { createProps } from '../src/city/props.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};
const seed = Number(arg('seed', NATIVE_CITY));
const out = arg('out', path.join(here, '../native/RocketRides/Data/ambient.json'));

// The city, built once and in main.js's order (L309–L1505: layout, buildings at seed + 22, props at
// seed + 33). A section that needs more builds it itself, off main.js's own offset, AFTER reading
// these; `createLayout` installs the road network globally, so nothing here calls it twice.
const memo = (fn) => { let v; let done = false; return () => { if (!done) { v = fn(); done = true; } return v; }; };
const layout = planTrades(createLayout(makeRng(seed)), seed);
const city = memo(() => createBuildings(makeRng(seed + 22), layout));
const props = memo(() => { city(); return createProps(makeRng(seed + 33), layout); });
const ctx = {
  seed, layout, THREE, makeRng,
  get city() { return city(); },
  get props() { return props(); },
  v3: (v) => [v.x, v.y, v.z],
  q4: (q) => [q.x, q.y, q.z, q.w],
  linear: (c) => { const k = c?.isColor ? c : new THREE.Color(c); return [k.r, k.g, k.b]; },
};

// Every palette entry that is a colour, or a list of them.
const isHex = (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
const palette = {};
for (const [name, value] of Object.entries(PALETTE)) {
  if (isHex(value)) palette[name] = ctx.linear(value);
  else if (Array.isArray(value) && value.length && value.every(isHex)) palette[name] = value.map(ctx.linear);
}

const state = { seed, palette };
// `--only a,b`: those sections alone (while another is being written).
const only = arg('only', null)?.split(',');
const sections = readdirSync(path.join(here, 'ambientstate')).filter((f) => f.endsWith('.mjs'))
  .filter((f) => !only || only.includes(f.slice(0, -4))).sort();
for (const file of sections) {
  const section = await import(path.join(here, 'ambientstate', file));
  state[file.slice(0, -4)] = await section.default(ctx);
}
mkdirSync(path.dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify(state));
console.log(`${out}: ${Object.keys(palette).length} palette colours, sections [${sections.map((f) => f.slice(0, -4)).join(', ')}], `
  + `${(JSON.stringify(state).length / 1024).toFixed(0)} KB`);
