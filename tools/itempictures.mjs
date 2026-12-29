/**
 * The pictures of the one-use items (tools/itemprops.js): what is on their buttons (src/game/itemslot.js) and on
 * the siren's shop card.
 *
 *   npx vite --port 5199 &
 *   NODE_PATH=$(npm root -g) node tools/itempictures.mjs     writes assets/garage/item-<id>.webp and tools/cardart/siren.webp
 *
 * tools/shopcards.mjs puts that one on its card. The oil can's and the extra life's cards are pictures of their own (Tyler,
 * 2026-12-28: a smaller drop, and the taxi seen from the side), which would not read at a button's size.
 */
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';

const { chromium } = createRequire(import.meta.url)('playwright');
/** 60 px of button shows it 38 px wide; this is that on a 3x phone, and to spare. */
const BUTTON = 240;
const CARD = 720;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 400, height: 400 } });
page.on('pageerror', (e) => { console.error(e.message); process.exitCode = 1; });
// A bare page: any of the game's own puts its color grade into three's shaders (game/colorgrade.js), which washes these out.
await page.route('**/bare', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
await page.goto('http://localhost:5199/bare');
const shots = await page.evaluate(async ([BUTTON, CARD]) => {
  const { ITEMS, createShooter } = await import(/* @vite-ignore */ '/tools/itemprops.js');
  const shoot = createShooter();
  const out = {};
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  const save = (name, id, side) => {
    canvas.width = canvas.height = side;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(shoot(id, side * 2), 0, 0, side, side);
    out[name] = canvas.toDataURL('image/webp', 0.9);
  };
  for (const id of Object.keys(ITEMS)) save(`../assets/garage/item-${id}`, id, BUTTON);
  save('cardart/siren', 'siren', CARD);
  return out;
}, [BUTTON, CARD]);
for (const [name, url] of Object.entries(shots)) {
  const bytes = Buffer.from(url.split(',')[1], 'base64');
  writeFileSync(new URL(`${name}.webp`, import.meta.url), bytes);
  console.log(name, bytes.length);
}
await browser.close();
