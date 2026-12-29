/**
 * The shift clock's sprite sheet (src/game/shiftclock.js): the 3D alarm clock of tools/shiftclockmodel.js,
 * shot at every angle the HUD plays back.
 *
 *   npx vite --port 5199 &
 *   NODE_PATH=$(npm root -g) node tools/shiftclock.mjs        writes assets/hud/shiftclock.webp
 *
 * Run it again when the clock's look, or anything in CLOCK_SHEET, changes. Pictures and not a live model for
 * the garage cards' reason (tools/shopcards.mjs): a second WebGL context, its room and its shaders would all
 * arrive on the phone in the one moment of the shift that can least afford a hitch.
 */
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';

const { chromium } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage();
page.on('pageerror', (e) => { console.error(e.message); process.exitCode = 1; });
// An empty page, not the workshop: the game patches three's shader chunks as it loads (its grade), and the
// clock came out washed pink under them.
await page.route('**/blank', (r) => r.fulfill({ contentType: 'text/html', body: '<!DOCTYPE html>' }));
await page.goto('http://localhost:5199/blank');
const url = await page.evaluate(async () => (await import(/* @vite-ignore */ '/tools/shiftclockmodel.js')).bakeClock());
const bytes = Buffer.from(url.split(',')[1], 'base64');
writeFileSync(new URL('../assets/hud/shiftclock.webp', import.meta.url), bytes);
console.log(`assets/hud/shiftclock.webp ${(bytes.length / 1024).toFixed(0)} KB`);
await browser.close();
