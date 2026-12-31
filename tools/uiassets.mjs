// Bakes the bits of the web HUD that the native UI shows as pictures into
// native/RocketRides/RocketRides/UI/Assets.xcassets (docs/native.md). Everything else in the native
// interface is drawn in code; these two are art the web makes some other way:
//
//   inline-robotaxi  the little robotaxi set into the backstory's third line (assets/hud, copied)
//   cargo-chip       the load beside the pedals: a spinning 3D model on the web (game/cargochip.js),
//                    one still of each kind here (cargo-chip for the parcel, cargo-chip-food,
//                    cargo-chip-donut: the chip is told the kind, `flyIn`), off its own canvas
//                    (all under `?cargochip=classic`: `-cargochip classic` draws them)
//   load-disc        the load as it stands in its disc (game/loaddiscs.js), outline and all: one turn, 72
//                    frames to a sheet per kind (load-disc, load-disc-food, load-disc-donut). `--only discs`
//   cargo-spin       the same chip's whole turn, 72 frames to a sheet per kind (cargo-spin,
//                    cargo-spin-food, cargo-spin-donut), which the app plays as the web's turn
//   bill-sheet       the printed banknote (game/billart.js), which the cash pile is made of: 1.25 times
//                    its size, 360 px across, which cuts evenly into the 4, 5 and 6 strips of a bent note
//
// `--only bill` bakes that last one alone.
// Needs a dev server of this checkout (npx vite --port 5202 --strictPort) and Playwright:
//   NODE_PATH=$HOME/Code/draw-ui/node_modules node tools/uiassets.mjs [--base http://localhost:5202]
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const args = process.argv.slice(2);
const flag = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : fallback; };
const base = flag('base', 'http://localhost:5202');
const out = 'native/RocketRides/RocketRides/UI/Assets.xcassets';

function imageset(name, files) {
  const dir = path.join(out, `${name}.imageset`);
  fs.mkdirSync(dir, { recursive: true });
  const images = [];
  for (const [scale, bytes] of Object.entries(files)) {
    const filename = `${name}@${scale}.png`;
    fs.writeFileSync(path.join(dir, filename), bytes);
    images.push({ idiom: 'universal', scale, filename });
  }
  fs.writeFileSync(path.join(dir, 'Contents.json'), JSON.stringify({ images, info: { author: 'xcode', version: 1 } }, null, 2) + '\n');
  console.log('wrote', dir);
}

fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, 'Contents.json'), JSON.stringify({ info: { author: 'xcode', version: 1 } }, null, 2) + '\n');

const { chromium } = require('playwright');

{
  // Drawn by the page's own module in the page's own font; the game need not have started.
  const paper = await chromium.launch();
  const sheet = await paper.newPage();
  await sheet.goto(base, { waitUntil: 'domcontentloaded' });
  const png = await sheet.evaluate(async () => {
    const font = '700 40px "Space Grotesk"';
    await document.fonts.load(font);
    if (!document.fonts.check(font)) throw new Error('Space Grotesk did not load');
    const { drawBillSheet } = await import('/src/game/billart.js');
    return drawBillSheet(undefined, 1.25).toDataURL('image/png').split(',')[1];
  });
  await paper.close();
  imageset('bill-sheet', { '1x': Buffer.from(png, 'base64') });
  if (flag('only') === 'bill') process.exit(0);
}

// The inline icon is drawn 1.3em tall in a 15.5px line (20px), and the file is 72px tall: a 3x image.
imageset('inline-robotaxi', { '3x': fs.readFileSync('assets/hud/inline-robotaxi.png') });

const angle = process.platform === 'darwin' ? ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist']
  : ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'];

// The loads in their discs, from the module itself on a page with nothing else on it. A frame is the bottom
// LOAD_TALL of the canvas, which is all a load at rest reaches; the app does the hop, the bob and the crop
// (UI/LoadDiscs.swift).
const SPIN_FRAMES = 72;
const SPIN_COLS = 12;
const LOAD_TALL = 70;
{
  const bare = await chromium.launch({ args: angle });
  const page = await (await bare.newContext({ deviceScaleFactor: 3 })).newPage();
  await page.route((u) => u.pathname === '/load-discs', (r) => r.fulfill({ contentType: 'text/html', body: '<div id="cargo-dock"><div id="cargo-chip"></div></div>' }));
  await page.goto(`${base}/load-discs?msaa=on&dpr=3`);
  for (const kind of ['parcel', 'food', 'donut']) {
    const sheet = await page.evaluate(async ({ kind, frames, cols, tall }) => {
      const { createLoadDiscs } = await import('/src/game/loaddiscs.js');
      const discs = window.discs ??= createLoadDiscs(document.getElementById('cargo-chip'), {});
      const t = document.createElement('canvas');
      const g = t.getContext('2d');
      for (let f = 0; f < frames; f++) {
        const { strip, ratio, wide, tall: full } = discs.still(kind, (f / frames) * Math.PI * 2);
        const w = Math.round(wide * ratio);
        const h = Math.round(tall * ratio);
        if (!f) { t.width = w * cols; t.height = h * Math.ceil(frames / cols); }
        g.drawImage(strip, 0, Math.round((full - tall) * ratio), w, h, (f % cols) * w, Math.floor(f / cols) * h, w, h);
        t.dataset.scale = ratio;
      }
      return { scale: +t.dataset.scale, png: t.toDataURL('image/png').split(',')[1] };
    }, { kind, frames: SPIN_FRAMES, cols: SPIN_COLS, tall: LOAD_TALL });
    const name = kind === 'parcel' ? 'load-disc' : `load-disc-${kind}`;
    fs.rmSync(path.join(out, `${name}.imageset`), { recursive: true, force: true });
    imageset(name, { [`${sheet.scale}x`]: Buffer.from(sheet.png, 'base64') });
  }
  await bare.close();
  if (flag('only') === 'discs') process.exit(0);
}

const browser = await chromium.launch({ args: angle });
const ctx = await browser.newContext({ viewport: { width: 874, height: 402 }, deviceScaleFactor: 3, hasTouch: true, isMobile: true });
const page = await ctx.newPage();
await page.addInitScript(() => { window.__native = true; });
await page.goto(`${base}/?renderer=classic&seed=7&run=1&splash=classic&title=off&intro=classic&tutorial=off&holiday=off&people=classic&cargochip=classic`);
await page.waitForFunction('document.body.classList.contains("hud-ready")', null, { timeout: 180000 });
await page.waitForTimeout(1500);
// Read off the chip's own canvas, in the same task as a `render()`: the frame loop on this page is
// not drawing the HUD yet (the dock is still `visibility: hidden`), and a screenshot of the dock
// came back as a transparent square — which is what the app shipped until 2026-12-15. The canvas
// is the chip's 42px at the page's capped pixel ratio, so the image's scale is read off its width.
// The CSS drop shadow (`#cargo-chip`'s filter) is not in it: the app draws that itself.
for (const kind of ['parcel', 'food', 'donut']) {
  const shot = await page.evaluate((k) => {
    const chip = window.__taxi?.cargoChip;
    if (!chip) return null;
    // Put down and raised again, so each kind is caught at the same point of its turn.
    chip.setCarrying(false);
    chip.setCarrying(true, k);
    chip.render();
    const c = document.querySelector('#cargo-chip canvas');
    const t = document.createElement('canvas');
    t.width = c.width; t.height = c.height;
    t.getContext('2d').drawImage(c, 0, 0);
    return { scale: Math.round(c.width / 42), png: t.toDataURL('image/png').split(',')[1] };
  }, kind);
  if (!shot) {
    console.error('no cargo chip on this page (parcels off?): cargo-chip not baked');
    break;
  }
  const name = kind === 'parcel' ? 'cargo-chip' : `cargo-chip-${kind}`;
  fs.rmSync(path.join(out, `${name}.imageset`), { recursive: true, force: true });
  imageset(name, { [`${shot.scale}x`]: Buffer.from(shot.png, 'base64') });
}
// The turn (cargochip.js `render`: a whole turn every SPIN_MS, from the moment the load came aboard),
// as a sheet per kind: SPIN_FRAMES frames, frame k at k/SPIN_FRAMES of a turn, SPIN_COLS to a row,
// read off the same canvas with the page's clock pinned to each frame's moment. The app plays it
// (UI/CargoSpin.swift), cross-fading neighbours. The bob (BOB_MS, 4.6 s) rides in the frames as the
// web drew it; it does not divide the turn, so the sheet's loop steps it by under a device pixel
// once every 20 s, where the web's would have carried on.
const SPIN_MS = 20000;
for (const kind of ['parcel', 'food', 'donut']) {
  const sheet = await page.evaluate(({ k, frames, cols, spinMs }) => {
    const chip = window.__taxi?.cargoChip;
    if (!chip) return null;
    const real = performance.now.bind(performance);
    const base = real();
    let at = base;
    performance.now = () => at;
    try {
      chip.setCarrying(false);
      chip.setCarrying(true, k);
      const c = document.querySelector('#cargo-chip canvas');
      const rows = Math.ceil(frames / cols);
      const t = document.createElement('canvas');
      t.width = c.width * cols; t.height = c.height * rows;
      const g = t.getContext('2d');
      for (let f = 0; f < frames; f++) {
        at = base + (f / frames) * spinMs;
        chip.render();
        g.drawImage(c, (f % cols) * c.width, Math.floor(f / cols) * c.height);
      }
      return { scale: Math.round(c.width / 42), png: t.toDataURL('image/png').split(',')[1] };
    } finally {
      performance.now = real;
    }
  }, { k: kind, frames: SPIN_FRAMES, cols: SPIN_COLS, spinMs: SPIN_MS });
  if (!sheet) break;
  const name = kind === 'parcel' ? 'cargo-spin' : `cargo-spin-${kind}`;
  fs.rmSync(path.join(out, `${name}.imageset`), { recursive: true, force: true });
  imageset(name, { [`${sheet.scale}x`]: Buffer.from(sheet.png, 'base64') });
}
await browser.close();
