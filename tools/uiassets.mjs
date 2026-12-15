// Bakes the bits of the web HUD that the native UI shows as pictures into
// native/RocketRides/RocketRides/UI/Assets.xcassets (docs/native.md). Everything else in the native
// interface is drawn in code; these two are art the web makes some other way:
//
//   inline-robotaxi  the little robotaxi set into the backstory's third line (assets/hud, copied)
//   cargo-chip       the parcel beside the pedals: a spinning 3D model on the web (game/cargochip.js),
//                    one still of it here, at 3x with a transparent background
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
const ok = await page.evaluate(() => {
  const chip = window.__taxi?.cargoChip;
  if (!chip) return false;
  chip.setCarrying(true, 'parcel');
  return true;
});
if (!ok) {
  console.error('no cargo chip on this page (parcels off?): cargo-chip not baked');
} else {
  await page.waitForTimeout(900);
  const dock = page.locator('#cargo-dock');
  imageset('cargo-chip', { '3x': await dock.screenshot({ omitBackground: true }) });
}
await browser.close();
