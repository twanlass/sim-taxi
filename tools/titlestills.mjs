/**
 * The web's half of the title's parity sheet (docs/native.md, §7 The shell): the city behind the
 * title menu at a moment of the slide, or partway through Play's ease down onto the depot door,
 * drawn on this Mac's GPU. The app's half is `-titleat <t> [-titleplay <p>]` (Game.swift `titleAid`),
 * which counts frames the same way.
 *
 *   NODE_PATH=$HOME/Code/draw-ui/node_modules node tools/titlestills.mjs --url http://localhost:5212 \
 *     [--shots "slide40:40,slide120:120,play40:40:0.5"] [--out native/RocketRides/stations/title]
 *
 * Each shot is `name:t[:p]`, written to `<out>/<name>/web.png`. The page is the live game (no shot
 * mode: the title only exists outside it) at seed and run 296 with 24 cars, fixed steps, seeded `Math.random`,
 * no startup screen and no backstory. Every `requestAnimationFrame` is held from the first one and
 * handed out one frame at a time, so the title's clock (`title.clock()`) reaches exactly t after
 * round(60 t) frames, as the app's does. Play is a click on Arcade; then frames until the camera has
 * covered `p` of the way to the door or the opening's approach has handed over. The canvas is read
 * back with `__taxi.gpuCapture()`, so the menu's words are not in it (nor in the app's still).
 */
import { NATIVE_CITY } from './nativecity.mjs';
import { NOT_PORTED } from './rrsc.mjs';
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};
const base = arg('url', 'http://localhost:5212');
const outDir = arg('out', 'native/RocketRides/stations/title');
const shots = arg('shots', 'slide40:40,slide120:120,play40:40:0.5').split(',').map((s) => {
  const [name, t, p] = s.split(':');
  return { name, t: Number(t), p: p === undefined ? null : Number(p) };
});
const W = Number(arg('w', '874'));
const H = Number(arg('h', '402'));

const { chromium } = createRequire(import.meta.url)('playwright');
// `cars=24`: the app's traffic is built at 24 cars and stays there, where the web's opens at the
// difficulty curve's bottom (`difficulty.carCount(0)`, 13) and grows with the run.
const query = `?cars=24&seed=${NATIVE_CITY}&run=${NATIVE_CITY}&matlite=on&msaa=off&ao=on&governor=off&fixedstep&seedrandom=1&splash=classic&intro=classic&holiday=off&people=classic${NOT_PORTED}`;

for (const shot of shots) {
  const browser = await chromium.launch({ args: ['--enable-unsafe-webgpu', '--enable-gpu'] });
  const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 2 });
  page.on('pageerror', (e) => console.error('[page]', e.message));
  await page.addInitScript(() => {
    window.__gpuOffscreen = true;
    // Every frame on demand: the queue fills from the first rAF, and `__pump(n)` runs n frames.
    const queue = [];
    let ts = 0;
    window.requestAnimationFrame = (cb) => { queue.push(cb); return queue.length; };
    window.__pump = (n = 1) => {
      for (let k = 0; k < n; k++) {
        ts += 1000 / 60;
        for (const cb of queue.splice(0)) cb(ts);
      }
    };
  });
  await page.goto(base.replace(/\/$/, '') + '/' + query);
  // Boot until the title holds; then each frame is one tick of its clock.
  for (let k = 0; ; k++) {
    const ready = await page.evaluate(() => Boolean(window.__taxi?.title?.holding()));
    if (ready) break;
    if (k > 2400) throw new Error('the title never came up');
    await page.evaluate(() => window.__pump(1));
    await page.waitForTimeout(25);
  }
  const at = await page.evaluate(async (t) => {
    const { title } = window.__taxi;
    // In batches, letting the page breathe between them (the GPU's queue, the module loads).
    while (title.clock() < t - 1e-9) {
      const left = Math.round((t - title.clock()) * 60);
      window.__pump(Math.min(left, 30));
      await new Promise((r) => setTimeout(r, 0));
    }
    return title.clock();
  }, shot.t);
  let note = `clock ${at.toFixed(4)}`;
  if (shot.p !== null) {
    note += await page.evaluate((p) => {
      const { controller } = window.__taxi;
      const opening = window.__taxi.opening();
      const button = [...document.querySelectorAll('#title-screen button')].find((b) => b.textContent === 'Arcade');
      button.click();
      const door = opening.doorAt();
      const dist = () => Math.hypot(controller.state.target.x - door.x, controller.state.target.z - door.z);
      const d0 = dist();
      let n = 0;
      do { window.__pump(1); n += 1; } while (d0 > 0 && 1 - dist() / d0 < p && ['wait', 'approach'].includes(opening.phase()) && n < 600);
      return ` play +${n} phase ${opening.phase()} progress ${(d0 > 0 ? 1 - dist() / d0 : 1).toFixed(4)}`;
    }, shot.p);
  }
  const cam = await page.evaluate(() => {
    const s = window.__taxi.controller.state;
    const c = window.__taxi.traffic.cars;
    return `cam ${s.target.x.toFixed(4)}, ${s.target.z.toFixed(4)} zoom ${s.zoom.toFixed(4)} cars ${c.length} first ${c[0].x.toFixed(3)}, ${c[0].z.toFixed(3)}`;
  });
  // The last frame drawn, read back once the GPU has finished it.
  await page.waitForTimeout(1500);
  const url = await page.evaluate(() => window.__taxi.gpuCapture());
  mkdirSync(`${outDir}/${shot.name}`, { recursive: true });
  writeFileSync(`${outDir}/${shot.name}/web.png`, Buffer.from(url.split(',')[1], 'base64'));
  console.log(`${shot.name}: ${note} ${cam}`);
  await browser.close();
}
