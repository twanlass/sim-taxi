/**
 * Photograph workshop bench models headlessly (the metro's neighbourhood kits, or any catalog id).
 *
 *   npx vite --port 5199 &        # once
 *   node tools/hoodshot.mjs --ids cinema,graveyard --out /tmp/shots [--port 5199] [--hour 16.4]
 *
 * Writes <out>/<id>.png (the bench's 880x800, without the chat panel). Needs the dev server: the workshop is not a build input.
 */
import { createRequire } from 'node:module';
import { mkdir } from 'node:fs/promises';
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = await import('playwright')); }

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};
const ids = arg('ids', 'cinema').split(',').filter(Boolean);
const out = arg('out', './shots');
const port = arg('port', '5199');
const hour = arg('hour', '16.4');
const extra = arg('query', '');
await mkdir(out, { recursive: true });

const browser = await chromium.launch({ args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
page.on('pageerror', (e) => console.log(`[pageerror] ${e.message}`));
page.on('console', (m) => { if (m.type() === 'error') console.log(`[console] ${m.text().slice(0, 300)}`); });
for (const id of ids) {
  await page.goto(`http://localhost:${port}/workshop/?model=${id}&hour=${hour}&inset=0${extra ? `&${extra}` : ''}`, { waitUntil: 'load' });
  await page.waitForTimeout(Number(arg('wait', '6000')));
  await page.screenshot({ path: `${out}/${id}.png`, clip: { x: 0, y: 0, width: 880, height: 800 } });
  console.log(`${id}: ${out}/${id}.png`);
}
await browser.close();
