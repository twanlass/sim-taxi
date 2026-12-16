// Bakes the bits of the web HUD that the native UI shows as pictures into
// native/RocketRides/RocketRides/UI/Assets.xcassets (docs/native.md). Everything else in the native
// interface is drawn in code; these two are art the web makes some other way:
//
//   inline-robotaxi  the little robotaxi set into the backstory's third line (assets/hud, copied)
//   cargo-chip       the load beside the pedals: a spinning 3D model on the web (game/cargochip.js),
//                    one still of each kind here (cargo-chip for the parcel, cargo-chip-food,
//                    cargo-chip-donut: the chip is told the kind, `flyIn`), off its own canvas
//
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

// The inline icon is drawn 1.3em tall in a 15.5px line (20px), and the file is 72px tall: a 3x image.
imageset('inline-robotaxi', { '3x': fs.readFileSync('assets/hud/inline-robotaxi.png') });

const { chromium } = require('playwright');
const browser = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext({ viewport: { width: 874, height: 402 }, deviceScaleFactor: 3, hasTouch: true, isMobile: true });
const page = await ctx.newPage();
await page.addInitScript(() => { window.__native = true; });
await page.goto(`${base}/?renderer=classic&seed=7&run=1&splash=classic&title=off&intro=classic&tutorial=off`);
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
await browser.close();
