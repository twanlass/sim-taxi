/**
 * Bakes the loading taxi (game/loadbar.js) into assets/loader/taxi.webp.
 *
 *   node tools/taxiloader.mjs
 *
 * Starts the dev server, opens tools/taxiloader/index.html in headless Chromium, and writes back the
 * two-frame sheet it draws (painted, then primer). Re-run it after changing the taxi's model or the
 * startup screen's camera, or the loading screen keeps filling the old car.
 */
import { createServer } from 'vite';
import { createRequire } from 'node:module';
import { writeFile } from 'node:fs/promises';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT ?? 'playwright');

const server = await createServer({ server: { port: 5198, strictPort: false }, logLevel: 'error' });
await server.listen();
const url = `${server.resolvedUrls.local[0]}tools/taxiloader/index.html?renderer=classic`;
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.error('page:', e.message));
  page.on('console', (m) => { if (m.type() === 'error') console.error('console:', m.text()); });
  await page.goto(url);
  await page.waitForFunction(() => window.__sheet, null, { timeout: 120000 });
  const { url: data, failures, extent } = await page.evaluate(() => window.__sheet);
  if (failures.length) { console.error('FAILED:', failures.join('; ')); process.exitCode = 1; }
  if (!data.startsWith('data:image/webp')) throw new Error('browser did not encode webp');
  const bytes = Buffer.from(data.split(',')[1], 'base64');
  await writeFile(new URL('../assets/loader/taxi.webp', import.meta.url), bytes);
  console.log(`assets/loader/taxi.webp: ${(bytes.length / 1024).toFixed(1)} KB, car spans ${JSON.stringify(extent)}`);
} finally {
  await browser.close();
  await server.close();
}
