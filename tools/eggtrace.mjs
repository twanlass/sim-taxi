// The Credits page's easter egg (game/creditegg.js) held at chosen times, for the native port
// (docs/native.md, "The credit egg"). Opens the title on Credits in the simulator's landscape frame
// (874x402 at 3x, its safe-area insets, as tools/uishots.mjs), taps the pixel Claude, and runs the
// egg on a clock of its own: its `setTimeout`s go into a queue that is run in order up to each
// sample time, and every Web Animation it starts is paused and set to `T - its start`. So the
// browser does the interpolation and the easing, and a sample is exactly the frame at T ms after
// the tap.
//
//   npx vite --port 5216 --strictPort &
//   NODE_PATH=$HOME/Code/draw-ui/node_modules node tools/eggtrace.mjs [--base url]
//     [--trace out.json]            every 10 ms from 0 to 2950 (and each keyframe boundary)
//     [--shots 300,900,1250,1700]   a PNG per time into --dir (default native/RocketRides/build/egg)
//   node tools/eggtrace.mjs --diff web.json native.json
//
// The Swift side is native/RocketRides/tools/eggtrace (it reads the mark's box and the root's
// width from the web's trace, so both place the taxi off the same numbers).
import './nativecity.mjs';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const flag = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args.splice(i, 2)[1] : fallback; };

if (args[0] === '--diff') {
  const [a, b] = [args[1], args[2]].map((f) => JSON.parse(fs.readFileSync(f, 'utf8')));
  const keys = ['taxiX', 'taxiY', 'flameScale', 'claudeX', 'claudeY', 'claudeScale', 'claudeOpacity'];
  const flags = ['layer', 'flame', 'rider'];
  let worst = 0, where = '', flagMiss = 0;
  const byT = new Map(b.samples.map((s) => [s.t, s]));
  for (const s of a.samples) {
    const o = byT.get(s.t);
    if (!o) { console.log(`t=${s.t}: missing on the native side`); flagMiss++; continue; }
    for (const f of flags) if (s[f] !== o[f]) { flagMiss++; console.log(`t=${s.t} ${f}: web ${s[f]} native ${o[f]}`); }
    // The taxi's keys only while the layer is up; Claude's always (the pop is after it goes).
    for (const k of keys) {
      if (!s.layer && !k.startsWith('claude')) continue;
      if (s[k] == null && o[k] == null) continue;
      const d = Math.abs((s[k] ?? NaN) - (o[k] ?? NaN));
      if (!(d <= worst)) { worst = Number.isNaN(d) ? Infinity : d; where = `t=${s.t} ${k}: web ${s[k]} native ${o[k]}`; }
    }
  }
  console.log(`${a.samples.length} samples; flag mismatches ${flagMiss}; worst |web - native| ${worst} (${where})`);
  process.exit(flagMiss || worst > 0.05 ? 1 : 0);
}

const { chromium } = createRequire(import.meta.url)('playwright');
const base = flag('base', 'http://localhost:5216');
const traceOut = flag('trace', null);
const shots = (flag('shots', '') || '').split(',').filter(Boolean).map(Number);
const dir = flag('dir', 'native/RocketRides/build/egg');
// The clock only runs forwards (an animation started late reads as its first frame at any earlier T),
// so a trace and a set of stills are two runs.
if (traceOut && shots.length) { console.error('--trace and --shots are separate runs'); process.exit(2); }
const VIEW = { width: 874, height: 402, scale: 3, safe: { top: 0, left: 62, right: 62, bottom: 20 } };

const browser = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext({
  viewport: { width: VIEW.width, height: VIEW.height }, deviceScaleFactor: VIEW.scale, hasTouch: true, isMobile: true,
  userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
});
const page = await ctx.newPage();
const cdp = await ctx.newCDPSession(page);
await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: VIEW.safe }).catch(() => {});
await page.addInitScript(() => { window.__native = true; });
page.on('pageerror', (e) => console.error('[page]', e.message));
await page.goto(`${base}/?renderer=classic&seed=7&run=1&splash=classic&holiday=off&yjunction=classic`);
await page.waitForSelector('#title-screen .title-item');
await page.waitForTimeout(1200);
await page.evaluate(() => [...document.querySelectorAll('#title-screen .title-item')].find((b) => b.textContent === 'Credits').click());
await page.waitForTimeout(500);

// The city is left out of the stills (the app's -uipreview has none): black behind the page.
await page.addStyleTag({ content: 'canvas { visibility: hidden !important; } html, body { background: #000 !important; }' });

const setup = await page.evaluate(() => {
  const root = document.getElementById('title-screen');
  const button = root.querySelector('.title-credit-claude');
  const sprite = button.querySelector('svg');
  const dd = button.parentElement;
  const r = sprite.getBoundingClientRect();
  // The name's own text box, for placing the mark beside it in the app.
  const range = document.createRange();
  range.selectNodeContents(dd.firstChild);
  const t = range.getBoundingClientRect();
  // The egg's clock: its timers into a queue, its animations paused and recorded with their start.
  const clock = { now: 0, queue: [], anims: [] };
  window.__eggClock = clock;
  const realTimeout = window.setTimeout;
  window.setTimeout = (fn, ms = 0) => { clock.queue.push({ at: clock.now + ms, fn, seq: clock.queue.length }); return 0; };
  const realAnimate = Element.prototype.animate;
  Element.prototype.animate = function (...a) {
    const anim = realAnimate.apply(this, a);
    anim.pause();
    anim.currentTime = 0;
    clock.anims.push({ anim, start: clock.now });
    return anim;
  };
  button.click();
  window.setTimeout = realTimeout;
  window.__eggAdvance = (T) => {
    for (;;) {
      clock.queue.sort((x, y) => x.at - y.at || x.seq - y.seq);
      const next = clock.queue[0];
      if (!next || next.at > T) break;
      clock.queue.shift();
      clock.now = next.at;
      // A nested setTimeout (the sound's close) goes into the queue too.
      const prev = window.setTimeout;
      window.setTimeout = (fn, ms = 0) => { clock.queue.push({ at: clock.now + ms, fn, seq: 1e6 + clock.queue.length }); return 0; };
      next.fn();
      window.setTimeout = prev;
    }
    clock.now = T;
    for (const { anim, start } of clock.anims) {
      if (anim.playState === 'idle') continue;
      anim.pause();
      anim.currentTime = Math.max(0, T - start);
    }
    // The flame's flicker is a CSS animation that starts with the layer, at the tap.
    for (const a of document.getAnimations()) {
      if (a.animationName === 'title-egg-flicker') { a.pause(); a.currentTime = T; }
    }
  };
  const m = (el) => {
    const tr = getComputedStyle(el).transform;
    if (!tr || tr === 'none') return [1, 0, 0, 1, 0, 0];
    return tr.slice(7, -1).split(',').map(Number);
  };
  const shown = (el) => !!el && getComputedStyle(el).visibility === 'visible';
  window.__eggSample = (T) => {
    window.__eggAdvance(T);
    const layer = root.querySelector('.title-egg');
    const taxi = layer?.querySelector('.title-egg-taxi');
    const flame = layer?.querySelector('.title-egg-flame');
    const cm = m(sprite);
    const s = { t: T, layer: !!layer, flame: shown(flame), rider: shown(layer?.querySelector('.title-egg-rider')) };
    if (taxi) {
      const tm = m(taxi);
      s.taxiX = tm[4];
      s.taxiY = tm[5] + parseFloat(taxi.style.top);
      s.flameScale = flame ? m(flame)[0] : null;
    }
    s.claudeX = cm[4]; s.claudeY = cm[5]; s.claudeScale = cm[0];
    s.claudeOpacity = Number(getComputedStyle(sprite).opacity);
    return s;
  };
  return { mark: { x: r.left, y: r.top, w: r.width, h: r.height }, name: { x: t.left, y: t.top, w: t.width, h: t.height }, rootWidth: root.clientWidth };
});
console.log('mark', JSON.stringify(setup));

if (traceOut) {
  const times = new Set();
  for (let t = 0; t <= 2950; t += 10) times.add(t);
  for (const t of [650, 1070, 1450, 1970, 2670, 2930]) { times.add(t - 1); times.add(t + 1); }
  const samples = [];
  for (const t of [...times].sort((a, b) => a - b)) samples.push(await page.evaluate((T) => window.__eggSample(T), t));
  fs.mkdirSync(path.dirname(traceOut), { recursive: true });
  fs.writeFileSync(traceOut, JSON.stringify({ ...setup, samples }, null, 0));
  console.log(`${samples.length} samples -> ${traceOut}`);
}

if (shots.length) {
  fs.mkdirSync(dir, { recursive: true });
  for (const t of shots.sort((a, b) => a - b)) {
    await page.evaluate((T) => window.__eggSample(T), t);
    await page.waitForTimeout(100);
    const file = path.join(dir, `web-${t}.png`);
    await page.screenshot({ path: file });
    console.log(file);
  }
}
await browser.close();
