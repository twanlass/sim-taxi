/**
 * What the street's life stands on, for the native port (docs/native.md): the things the built city
 * knows and Swift does not compute again, read out of the real game and written to
 * `native/RocketRides/Data/street.json`.
 *
 *   NODE_PATH=$HOME/Code/draw-ui/node_modules node tools/streetstate.mjs [--seed 296]
 *       [--url http://localhost:5199] [--out native/RocketRides/Data/street.json] [--only a,b]
 *
 * The real game is opened once (Playwright against the dev server, city seed 296, as
 * tools/farestate.mjs does) and two things are read from it:
 *   - `field`: the sightline height field (game/sightline.js), cell by cell through `heightAt`,
 *     its origin and size from the gloss uniforms `setGlossCity` fills from the same field. The
 *     street traces install it under Node (`setHeightField`) so the web's planners answer there
 *     what they answer in the game;
 *   - one section a module, from `tools/streetstate/<module>.mjs`: its `live(taxi, load)` runs in
 *     the page (`taxi` is `window.__taxi`, `load(path)` imports the game's own instance of a
 *     module, e.g. `load('/src/game/garbage.js')`) and returns plain data; its optional
 *     `state({ seed, live, street })` runs here afterwards and returns what is stored under the
 *     module's name (default: what `live` returned).
 * `--only` rewrites just those sections of an existing file (the field is kept).
 */
import { NATIVE_CITY } from './nativecity.mjs';
import { writeFileSync, readFileSync, readdirSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { NOT_PORTED } from './rrsc.mjs';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};
const seed = Number(arg('seed', NATIVE_CITY));
const base = arg('url', 'http://localhost:5199');
const out = arg('out', 'native/RocketRides/Data/street.json');
const only = arg('only', null)?.split(',') ?? null;

const here = dirname(fileURLToPath(import.meta.url));
const names = readdirSync(join(here, 'streetstate')).filter((f) => f.endsWith('.mjs')).map((f) => f.slice(0, -4))
  .filter((n) => !only || only.includes(n));
const mods = Object.fromEntries(await Promise.all(names.map(async (n) => [n, await import(`./streetstate/${n}.mjs`)])));

// Launched here rather than through rrsc.mjs's `openGame`, to watch the page's requests: a module
// the dev server has hot-updated since it started is imported as `/src/x.js?t=<stamp>`, and a bare
// `import('/src/x.js')` would then be a second instance with none of the game's state in it.
const query = `?seed=${seed}&run=${seed}&dev&matlite=on&msaa=off&ao=on&governor=off&fixedstep&seedrandom=1&holiday=off&people=classic${NOT_PORTED}`;
const { chromium } = createRequire(import.meta.url)('playwright');
const adapter = arg('adapter', 'hardware');
const browser = await chromium.launch({ args: adapter === 'hardware' ? ['--enable-unsafe-webgpu', '--enable-gpu']
  : ['--enable-unsafe-webgpu', '--use-webgpu-adapter=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 852, height: 393 }, deviceScaleFactor: 1 });
await page.addInitScript(() => { window.__gpuOffscreen = true; });
page.on('pageerror', (e) => console.error('[page]', e.message));
const loaded = {};
page.on('request', (r) => { const u = new URL(r.url()); loaded[u.pathname] ??= u.pathname + u.search; });
await page.goto(`${base.replace(/\/$/, '')}/${query}`);
await page.waitForFunction(() => window.__taxi?.traffic, null, { timeout: 240000 });

const inPage = (fn, extra = {}) => page.evaluate(`(async () => {
  const URLS = ${JSON.stringify(loaded)};
  const load = (p) => import(URLS[p] ?? p);
  const fn = ${fn.toString()};
  return fn(window.__taxi, load, ${JSON.stringify(extra)});
})()`);

let field = null;
if (!only) {
  field = await inPage(async (taxi, load) => {
    const sight = await load('/src/game/sightline.js');
    const geo = await load('/src/util/geo.js');
    const box = geo.GLOSS_UNIFORMS.uGlossCityBox.value;
    const tex = geo.GLOSS_UNIFORMS.tGlossCity.value;
    const cell = 0.5;
    const nz = tex.image.width;      // `heights` is `ci * nz + cj`, so the texture is nz wide
    const nx = tex.image.height;
    const x0 = box.x;
    const z0 = box.y;
    const heights = new Float32Array(nx * nz);
    for (let ci = 0; ci < nx; ci++) {
      for (let cj = 0; cj < nz; cj++) heights[ci * nz + cj] = sight.heightAt(x0 + (ci + 0.5) * cell, z0 + (cj + 0.5) * cell);
    }
    // One past the edge on every side must read 0, or the origin and size above are not the field's.
    let outside = 0;
    for (let ci = -1; ci <= nx; ci++) {
      outside = Math.max(outside, sight.heightAt(x0 + (ci + 0.5) * cell, z0 - 0.25), sight.heightAt(x0 + (ci + 0.5) * cell, z0 + (nz + 0.5) * cell));
    }
    for (let cj = -1; cj <= nz; cj++) {
      outside = Math.max(outside, sight.heightAt(x0 - 0.25, z0 + (cj + 0.5) * cell), sight.heightAt(x0 + (nx + 0.5) * cell, z0 + (cj + 0.5) * cell));
    }
    const bytes = new Uint8Array(heights.buffer);
    let bin = '';
    for (let k = 0; k < bytes.length; k++) bin += String.fromCharCode(bytes[k]);
    return { x0, z0, nx, nz, cell, heights: btoa(bin), outside, seed: taxi.seed };
  });
  if (field.seed !== seed) throw new Error(`the page built city ${field.seed}, not ${seed}`);
  if (!Buffer.from(field.heights, 'base64').some((v) => v !== 0)) throw new Error('the field read back empty: not the game\'s module instance');
  if (field.outside !== 0) throw new Error(`the field reads ${field.outside} outside the box the gloss uniforms give`);
  delete field.outside;
  delete field.seed;
}

const live = {};
for (const n of names) if (mods[n].live) live[n] = await inPage(mods[n].live, { seed });
await browser.close();

const street = only && existsSync(out) ? JSON.parse(readFileSync(out, 'utf8')) : { seed };
if (field) street.field = field;
for (const n of names) street[n] = mods[n].state ? await mods[n].state({ seed, live: live[n], street }) : live[n];

mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify(street));
console.log(`${out}: field ${street.field?.nx}x${street.field?.nz}; sections ${names.join(', ')}`);
