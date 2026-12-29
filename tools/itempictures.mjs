/**
 * The pictures of the one-use items (tools/itemprops.js): what is on their buttons (src/game/itemslot.js) and on
 * their shop cards, one drawing for both.
 *
 *   npx vite --port 5199 &
 *   NODE_PATH=$(npm root -g) node tools/itempictures.mjs     writes assets/garage/item-<id>.webp and card-<id>.webp
 *
 * On a card it stands a little low and to the left, clear of the price tag. That is in the picture itself, so the
 * web's card and the app's need nothing of their own for these three.
 */
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';

const { chromium } = createRequire(import.meta.url)('playwright');
/** 60 px of button shows it 38 px wide; this is that on a 3x phone, and to spare. */
const BUTTON = 240;
/** The card's picture as tools/shopcards.mjs has them, and where the item is on it: garagecards.js shows it 234 px wide. */
const CARD = 560;
const ON_CARD = { shown: 234, x: -12, y: 10, w: { oil: 200, siren: 200, life: 206 } };

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 400, height: 400 } });
page.on('pageerror', (e) => { console.error(e.message); process.exitCode = 1; });
// A bare page: any of the game's own puts its color grade into three's shaders (game/colorgrade.js), which washes these out.
await page.route('**/bare', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
await page.goto('http://localhost:5199/bare');
const shots = await page.evaluate(async ([BUTTON, CARD, ON_CARD]) => {
  const { ITEMS, createShooter } = await import(/* @vite-ignore */ '/tools/itemprops.js');
  const shoot = createShooter();
  const out = {};
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  const save = (name, id, side, w, x, y) => {
    canvas.width = canvas.height = side;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(shoot(id, w * 2), x, y, w, w);
    out[name] = canvas.toDataURL('image/webp', 0.9);
  };
  for (const id of Object.keys(ITEMS)) {
    save(`item-${id}`, id, BUTTON, BUTTON, 0, 0);
    const k = CARD / ON_CARD.shown;
    const w = Math.round(ON_CARD.w[id] * k);
    save(`card-${id}`, id, CARD, w, Math.round((CARD - w) / 2 + ON_CARD.x * k), Math.round((CARD - w) / 2 + ON_CARD.y * k));
  }
  return out;
}, [BUTTON, CARD, ON_CARD]);
for (const [name, url] of Object.entries(shots)) {
  const bytes = Buffer.from(url.split(',')[1], 'base64');
  writeFileSync(new URL(`../assets/garage/${name}.webp`, import.meta.url), bytes);
  console.log(name, bytes.length);
}
await browser.close();
