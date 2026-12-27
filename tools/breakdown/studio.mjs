/**
 * The film studio: a patched copy of the game, a dev server on it, and headless browsers that hold
 * the game on a clock this tool owns. film.mjs and probe.mjs both drive it.
 *
 * The patches go into a copy, never into src/. Each one asserts its match, so a rename in the game
 * stops the tool by name here and not three steps later as a strange-looking frame.
 */
import { spawn, execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, existsSync, symlinkSync, rmSync, cpSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
export const ROOT = resolve(HERE, '../..');
export const WORK = process.env.BREAKDOWN_DIR || '/tmp/breakdown';
export const { chromium } = createRequire(import.meta.url)('playwright');
const GAME = join(WORK, 'game');
const PORT = +(process.env.BREAKDOWN_PORT || 5312);

const PATCHES = {
  'src/main.js': [
    // The camera and the draw are the film's: nothing renders until a shot asks for a frame.
    ['function renderFrame(cam = camera) {', '\n  if (window.__hold) return;\n  if (window.__shotCam) cam = window.__shotCam;', 'after'],
    // MSAA is off by default and every edge in a still shows it.
    ['  budget.msaa = budget.msaa && settings.atLaunch().antialias;', '\n  if (window.__film) budget.msaa = true;', 'after'],
    // True slow motion: the sim takes the step it is given.
    ['if (FIXED_STEP) dt = FIXED_STEP;', 'if (FIXED_STEP) dt = window.__dt ?? FIXED_STEP;'],
    ['gasHeld: () => (gasHeld ||', 'gasHeld: () => (window.__gas || gasHeld ||'],
    ['  stick: () => {', '\n    if (window.__stick !== undefined) return window.__stick;', 'after'],
    ['window.__taxi = {', '\n  THREE, rendererObj: renderer, lColumns, cam0: camera, renderFrame,', 'after'],
  ],
  'src/game/freedrive.js': [
    ['inputs: { posts, nudgePosts, capsules }', 'inputs: { posts, nudgePosts, capsules, boxes, lanes, net }'],
  ],
};

export function prepare() {
  rmSync(GAME, { recursive: true, force: true });
  mkdirSync(GAME, { recursive: true });
  // The working tree and not HEAD, so an uncommitted feature can be filmed.
  for (const name of readdirSync(ROOT)) {
    if (['node_modules', '.git', 'dist', 'native', 'ios'].includes(name)) continue;
    cpSync(join(ROOT, name), join(GAME, name), { recursive: true });
  }
  symlinkSync(join(ROOT, 'node_modules'), join(GAME, 'node_modules'));
  for (const [file, list] of Object.entries(PATCHES)) {
    let s = readFileSync(join(GAME, file), 'utf8');
    for (const [find, put, how] of list) {
      const n = s.split(find).length - 1;
      if (n !== 1) throw new Error(`NO MATCH (${n}) in ${file}: ${find}`);
      s = s.replace(find, () => (how === 'after' ? find + put : put));
    }
    writeFileSync(join(GAME, file), s);
  }
}

export async function serve() {
  const vite = spawn('npx', ['vite', '--port', String(PORT), '--strictPort'], { cwd: GAME, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
  let log = '';
  await new Promise((ok, no) => {
    const see = (d) => { log += d; if (/ready in/.test(log)) ok(); };
    vite.stdout.on('data', see); vite.stderr.on('data', see);
    vite.on('exit', (c) => no(new Error(`vite exited ${c}\n${log}`)));
  });
  return () => { try { process.kill(-vite.pid); } catch { /* gone already */ } };
}

export const launch = () => chromium.launch({ args: ['--window-size=1920,1080', '--hide-scrollbars', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });

// `governor=off` matters most: without it the quality governor drops the canvas under 1080p with
// nothing logged. The `classic` ones keep trucks, races, robo-taxis and passers-by out of the shot; a
// film's own `extra` comes first in the address, so it wins (`neighbors=on` brings people back).
const QUERY = 'quick&god&cars=1&renderer=classic&crt=off&fixedstep&fps=60&weather=sun&holiday=off&robotaxi=classic&garbage=classic&race=classic&governor=off&dpr=1&bridgejump=classic&neighbors=classic';

/** A fresh game, warmed up and frozen, with the page kit in it. `scripts` are extra page files. */
export async function open(browser, { seed = 296, extra = '', scripts = [] } = {}) {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  page.on('pageerror', (e) => console.log('PAGE ERROR', e.message.slice(0, 300)));
  await page.addInitScript(() => {
    window.__film = true;
    // Seeded, so two pages opened for two halves of one shot are the same game.
    let s = 12345;
    Math.random = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
    const raf = window.requestAnimationFrame.bind(window), now = performance.now.bind(performance);
    let q = [], id = 0, fake = null;
    performance.now = () => fake ?? now();
    window.requestAnimationFrame = (cb) => {
      const my = ++id;
      if (fake == null) raf((t) => { if (fake == null) cb(t); else q.push([my, cb]); }); else q.push([my, cb]);
      return my;
    };
    window.cancelAnimationFrame = (i) => { q = q.filter((e) => e[0] !== i); };
    window.__freeze = () => { fake = now() + 5000; };
    window.__adv = (ms = 1000 / 60) => { fake += ms; const c = q; q = []; for (const [, f] of c) f(fake); };
  });
  await page.goto(`http://127.0.0.1:${PORT}/?${extra ? `${extra}&` : ''}${QUERY}&seed=${seed}`);
  await page.waitForFunction(() => window.__taxi?.warmedUp, null, { timeout: 240000 });
  await page.waitForTimeout(3000);
  await page.evaluate(() => { __freeze(); window.__hold = true; for (let i = 0; i < 5; i++) __adv(); });
  for (const f of ['kit.js', 'render.js', 'drive.js']) await page.addScriptTag({ path: join(HERE, 'page', f) });
  await page.evaluate(async () => { K.headingToStick = (await import('/src/game/freedrive.js')).headingToStick; });
  for (const f of scripts) await page.addScriptTag({ path: f });
  return page;
}

/** Inter, for the captions: off npm once, then from the work folder. */
export function font() {
  const f = join(WORK, 'font/node_modules/@fontsource-variable/inter/files/inter-latin-opsz-normal.woff2');
  if (!existsSync(f)) {
    mkdirSync(join(WORK, 'font'), { recursive: true });
    execFileSync('npm', ['i', '--silent', '--prefix', join(WORK, 'font'), '@fontsource-variable/inter']);
  }
  return readFileSync(f).toString('base64');
}
