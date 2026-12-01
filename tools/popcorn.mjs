/**
 * Bakes the loading screen's popcorn sprites (game/popcorn.js) into assets/loader/popcorn.webp.
 *
 *   node tools/popcorn.mjs
 *
 * Starts the dev server, opens tools/popcorn/index.html in headless Chromium, and writes back the
 * sheet it draws: every model in src/game/popcornsprites.js through the game's own builder. Re-run
 * it after changing a model that is on the sheet, or the loading screen keeps popping the old one.
 */
import { createServer } from 'vite';
import { createRequire } from 'node:module';
import { writeFile } from 'node:fs/promises';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT ?? 'playwright');

const server = await createServer({ server: { port: 5199, strictPort: false }, logLevel: 'error' });
await server.listen();
const url = `${server.resolvedUrls.local[0]}tools/popcorn/index.html?renderer=classic`;
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.error('page:', e.message));
  page.on('console', (m) => { if (m.type() === 'error') console.error('console:', m.text()); });
  await page.goto(url);
  await page.waitForFunction(() => window.__sheet, null, { timeout: 120000 });
  const { url: data, failures } = await page.evaluate(() => window.__sheet);
  if (failures.length) { console.error('FAILED:', failures.join('; ')); process.exitCode = 1; }
  if (!data.startsWith('data:image/webp')) throw new Error('browser did not encode webp');
  const bytes = Buffer.from(data.split(',')[1], 'base64');
  await writeFile(new URL('../assets/loader/popcorn.webp', import.meta.url), bytes);
  console.log(`assets/loader/popcorn.webp: ${(bytes.length / 1024).toFixed(1)} KB`);
} finally {
  await browser.close();
  await server.close();
}
