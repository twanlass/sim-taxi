/**
 * Make the clips on the garage's pages about what was just bought (game/shoppage.js): `assets/hud/<name>.webp`, which
 * both games ship.
 *
 *   node tools/shopclip.mjs                       film and pack all three, about 5 minutes each on the cloud box
 *   node tools/shopclip.mjs oil-slick             just that one
 *   node tools/shopclip.mjs oil-slick --packed    pack the plates filmed last time
 *
 * The scenes are `tools/breakdown/films/<name>.js`. The two items the player taps get their button in the corner, the
 * game's own (game/itemslot.js in a page by itself), with a hand coming down on it on the frame the film sets the item
 * off. Run it again when the taxi, the street or the button look different enough to matter, and commit the pictures.
 * A new take needs its steps timed again: `at` and `loop` in game/shoppage.js, and `at` in the app's UI/ShopPageView.swift.
 * The last line printed is the length. Needs ffmpeg with `libwebp_anim`.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WORK, launch, prepare, serve } from './breakdown/studio.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
// Every other frame of 60: the page is a photo and not the game. The hole it goes in is 280 x 148, twice over and a bit.
const EVERY = 2, WIDTH = 672, HEIGHT = 356, QUALITY = 62;
/**
 * `tap` is the film's TAP, in frames of 60. `lasts` is how much of the button's marker is gone by the end of a clip for
 * an item that goes on for a while, and `spent` the frame the button is ripped away for one that does not.
 */
const CLIPS = {
  'drift-boost': { shot: 'turn' },
  'oil-slick': { shot: 'tap', item: 'oil', tap: 48, spent: 48 + 40 },
  'fake-siren': { shot: 'tap', item: 'siren', tap: 48, lasts: 0.23 },
};
/** The button's size and its place in the corner, in the clip's pixels: 55 across on the page, and 60 in the game. */
const SLOT = 132, SLOT_RIGHT = 28, SLOT_BOTTOM = 26;

const fail = (why) => { console.error(`shopclip: ${why}`); process.exit(1); };
const run = (cmd, args) => { if (spawnSync(cmd, args, { stdio: 'inherit' }).status !== 0) fail(`${cmd} failed`); };
const platesOf = (name) => join(WORK, name, 'rough', CLIPS[name].shot);

/** A pointing hand, its fingertip at 0,0. Every shape is drawn twice: fat in ink for the outline, then in white. */
const FINGERS = '<rect x="-9" y="-6" width="18" height="70" rx="9"/><rect x="7" y="32" width="17" height="44" rx="8.5"/><rect x="22" y="37" width="16" height="42" rx="8"/><rect x="36" y="43" width="15" height="38" rx="7.5"/><path d="M-9 50 L-24 40 Q-33 36 -35 44 Q-36 49 -31 54 L-8 84 Q0 98 16 98 L30 98 Q51 98 51 76 L51 52 L-9 50Z"/>';
const HAND = `<svg id="hand" viewBox="-44 -14 104 122" width="104" height="122"><g fill="#16120A" stroke="#16120A" stroke-width="8" stroke-linejoin="round">${FINGERS}</g><g fill="#fff">${FINGERS}</g><path d="M8 40V58M23 45V60M37 50V62" stroke="#16120A" stroke-width="3" stroke-linecap="round" fill="none"/></svg>`;
const PAGE = `<!doctype html><link rel="stylesheet" href="/src/newspaper.css"><link rel="stylesheet" href="/src/itempage.css">
<style>html,body{margin:0;background:none!important;overflow:hidden}
#item-slot{--slot-d:${SLOT}px;position:fixed;right:${SLOT_RIGHT}px;bottom:${SLOT_BOTTOM}px;width:${SLOT}px;height:${SLOT}px;padding:0;border:0;background:none}
#item-slot[hidden]{display:none}
#ring{position:fixed;width:${SLOT}px;height:${SLOT}px;right:${SLOT_RIGHT}px;bottom:${SLOT_BOTTOM}px;border-radius:50%;box-sizing:border-box;border:7px solid #fff;opacity:0}
#hand{position:fixed;right:0;bottom:0;transform-origin:42% 11%}</style>
<div id="ring"></div><button id="item-slot" type="button" hidden></button>${HAND}`;

/** The button and the hand for every plate, on nothing, into `dir`. */
async function drawButton(name, count, dir) {
  const { item, tap, lasts, spent } = CLIPS[name];
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  prepare();
  const stop = await serve();
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: WIDTH, height: HEIGHT }, deviceScaleFactor: 1 });
    page.on('pageerror', (e) => fail(e.message));
    const at = `http://localhost:${process.env.BREAKDOWN_PORT || 5312}/`;
    await page.route(`${at}button`, (r) => r.fulfill({ contentType: 'text/html', body: PAGE }));
    await page.goto(`${at}button`);
    await page.evaluate(async (id) => {
      const { createItemSlot } = await import('/src/game/itemslot.js');
      window.slot = createItemSlot(document.getElementById('item-slot'));
      window.slot.show(id);
      document.getElementById('item-slot').classList.remove('is-new');
      await document.fonts.load('30px "Anton"');
      await document.querySelector('#item-slot img').decode();
    }, item);
    for (let n = 0; n < count; n++) {
      await page.evaluate(({ f, end, tap: down, lasts: gone, spent: rip }) => {
        const el = document.getElementById('item-slot'), hand = document.getElementById('hand'), ring = document.getElementById('ring');
        const clamp = (v) => Math.max(0, Math.min(1, v)), ease = (v) => 1 - (1 - v) ** 3;
        // In from below, down on the button for a fifth of a second, and away again.
        const come = ease(clamp((f - down + 34) / 16)), press = clamp((f - down + 5) / 5) * (1 - clamp((f - down - 10) / 6)), go = clamp((f - down - 18) / 14) ** 2;
        const off = (1 - come) + go;
        hand.style.transform = `translate(${-52 + off * 30}px, ${17 + off * 130}px) rotate(-14deg) scale(${1.12 - press * 0.14})`;
        const wave = clamp((f - down) / 22);
        ring.style.opacity = f < down ? 0 : (1 - wave) * 0.9;
        ring.style.transform = `scale(${0.7 + ease(wave) * 0.85})`;
        el.classList.toggle('is-down', f >= down - 1 && f < down + 12);
        if (gone && f >= down) window.slot.using(1 - gone * (f - down) / (end - down));
        if (rip && f >= rip && !window.torn) { window.torn = true; el.classList.remove('is-down'); window.slot.spend(); }
        for (const a of document.getAnimations()) {
          a.pause();
          // A press is a step here: its easing is shorter than a plate or two.
          a.currentTime = a.animationName === 'page-rip' ? Math.min(619, (f - rip) * 1000 / 60) : a.effect.getComputedTiming().endTime;
        }
        if (rip && f > rip + 37) el.style.visibility = 'hidden';
      }, { f: n * EVERY, end: count * EVERY, tap, lasts, spent });
      await page.screenshot({ path: join(dir, `${String(n).padStart(4, '0')}.png`), omitBackground: true });
    }
  } finally {
    await browser.close();
    stop();
  }
}

const packed = process.argv.includes('--packed');
const names = process.argv.slice(2).filter((a) => !a.startsWith('--'));
for (const name of names.length ? names : Object.keys(CLIPS)) {
  if (!CLIPS[name]) fail(`no clip called ${name}; there are ${Object.keys(CLIPS).join(', ')}`);
  if (!packed) run('node', [join(root, 'tools/breakdown/film.mjs'), name, '--every', `${EVERY}`, '--workers', '1']);
  const plates = platesOf(name), out = join(root, `assets/hud/${name}.webp`);
  if (!existsSync(plates)) fail(`no plates in ${plates}`);
  const rate = ['-framerate', `${60 / EVERY}`, '-pattern_type', 'glob'];
  const fit = `[0]scale=${WIDTH}:${HEIGHT}:force_original_aspect_ratio=increase:flags=lanczos,crop=${WIDTH}:${HEIGHT}`;
  const button = join(WORK, name, 'button');
  if (CLIPS[name].item) await drawButton(name, readdirSync(plates).filter((f) => f.endsWith('.jpg')).length, button);
  // Less the first plate: the cars the film puts down are not drawn until the step after.
  run('ffmpeg', ['-v', 'error', '-y', ...rate, '-i', join(plates, '*.jpg'),
    ...(CLIPS[name].item ? [...rate, '-i', join(button, '*.png'), '-filter_complex', `${fit}[city];[city][1]overlay=shortest=1,trim=start_frame=1,setpts=PTS-STARTPTS`] : ['-filter_complex', fit]),
    '-c:v', 'libwebp_anim', '-quality', `${QUALITY}`, '-compression_level', '6', '-loop', '0', out]);
  console.log(`${out}  ${(statSync(out).size / 1024).toFixed(0)} KB  ${((readdirSync(plates).filter((f) => f.endsWith('.jpg')).length - (CLIPS[name].item ? 1 : 0)) * EVERY / 60).toFixed(3)} s`);
}
