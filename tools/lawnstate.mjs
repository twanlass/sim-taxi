/**
 * The lawns the native app's tyres tear (main.js `onGrass`, game/turf.js), into ambient.json's
 * `turf` section, with the turf's palette colours.
 *
 *   node tools/lawnstate.mjs [--url http://localhost:5199] [--out native/RocketRides/Data/ambient.json]
 *
 * `onGrass` is two halves (city/grass.js): `lawnMask`, which rasterises every surface the lawn
 * shader paints out of the built scene, and `lawnTest`, the hand-listed lawns that predate the tag.
 * The first needs the whole scene, which only the game builds, so this samples the answer off the
 * live page rather than off a headless city: at every cell centre of `lawnMask`'s own grid, so the
 * shader half comes over exactly and the listed half to a quarter of a unit. Row runs,
 * `[row, firstCol, count, ...]`. Merged into the committed file rather than regenerating it, as
 * every native port since #970 has (the file is behind main in places the app has not caught up on).
 *
 * Needs a dev server and Playwright on NODE_PATH, as kit.mjs does.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import * as THREE from 'three';
import { NATIVE_CITY } from './nativecity.mjs';
import { openGame, NOT_PORTED } from './rrsc.mjs';
import { PALETTE } from '../src/palette.js';
import { MAX_SPAN } from '../src/city/grid.js';

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : fallback;
}
const base = arg('url', 'http://localhost:5199');
const out = arg('out', 'native/RocketRides/Data/ambient.json');
const CELL = 0.25;                       // lawnMask's defaults
const HALF = MAX_SPAN / 2 + 40;
const N = Math.ceil((2 * HALF) / CELL);

const query = `?seed=${NATIVE_CITY}&run=${NATIVE_CITY}&dev&governor=off&fixedstep&seedrandom=1&holiday=off&people=classic${NOT_PORTED}`;
const { browser, page } = await openGame({ base, query, width: 852, height: 393, dpr: 1, adapter: arg('adapter', 'swiftshader') });
await page.waitForFunction(() => window.__taxi?.turf?.onGrass, null, { timeout: 240000 });
const runs = await page.evaluate(({ CELL, HALF, N }) => {
  const { onGrass } = window.__taxi.turf;
  const out = [];
  for (let gz = 0; gz < N; gz++) {
    const z = (gz + 0.5) * CELL - HALF;
    let start = -1;
    for (let gx = 0; gx <= N; gx++) {
      const on = gx < N && onGrass((gx + 0.5) * CELL - HALF, z);
      if (on && start < 0) start = gx;
      else if (!on && start >= 0) { out.push(gz, start, gx - start); start = -1; }
    }
  }
  return out;
}, { CELL, HALF, N });
await browser.close();

const state = JSON.parse(readFileSync(out, 'utf8'));
state.turf = { cell: CELL, half: HALF, n: N, runs };
const linear = (hex) => { const c = new THREE.Color(hex); return [c.r, c.g, c.b]; };
for (const name of ['turfTrack', 'turfClod', 'turfSoil', 'turfMud', 'mudTrack', 'turfBlade', 'turfBladeLight', 'turfDust', 'park']) {
  state.palette[name] = linear(PALETTE[name]);
}
writeFileSync(out, JSON.stringify(state));
let cells = 0;
for (let i = 2; i < runs.length; i += 3) cells += runs[i];
console.log(`${out}: turf ${runs.length / 3} runs, ${cells} lawn cells (${(cells * CELL * CELL).toFixed(0)} sq units)`);
