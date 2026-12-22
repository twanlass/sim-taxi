// Web reference screenshots for the native UI port (docs/native.md, native/RocketRides/RocketRides/UI).
// Drives the game in a phone-sized touch context (874x402 CSS px at 3x, the simulator's landscape
// size, with its safe-area insets) into each UI state and saves a PNG plus a text dump of every
// visible element's box and type, which is what the SwiftUI layout was measured against.
//
//   npx vite --port 5202 --strictPort &
//   NODE_PATH=$HOME/Code/draw-ui/node_modules node tools/uishots.mjs [state ...] [--out dir] [--base url]
//
// The canvas is headless WebGL and often draws black, which is what the parity sheets want: the UI
// over black on both sides.
import './nativecity.mjs';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const { chromium } = createRequire(import.meta.url)('playwright');
const args = process.argv.slice(2);
const flag = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args.splice(i, 2)[1] : fallback; };
const out = flag('out', 'native/RocketRides/shots/web');
const base = flag('base', 'http://localhost:5202');
export const VIEW = { width: 874, height: 402, scale: 3, safe: { top: 0, left: 62, right: 62, bottom: 20 } };

const RUN = '?renderer=classic&seed=7&run=1&splash=classic&holiday=off&yjunction=classic';
const PLAY = `${RUN}&title=off&intro=classic&tutorial=off`;
const live = 'window.__taxi?.fares && document.body.classList.contains("pedals-ready")';

/** Each state: the query, then steps. A step is {wait: ms | js-expression}, {eval: js}, {tap: selector},
 *  {touch: [x, y]} (a finger held down from here on) or {shot: suffix}. A state ends with one shot. */
export const STATES = {
  title: { q: RUN, steps: [{ wait: '#title-screen .title-item' }, { wait: 1500 }] },
  settings: { q: RUN, steps: [{ wait: '#title-screen .title-item' }, { wait: 1200 }, { eval: '[...document.querySelectorAll("#title-screen .title-item")].find(b => b.textContent === "Settings").click()' }, { wait: 400 }] },
  credits: { q: RUN, steps: [{ wait: '#title-screen .title-item' }, { wait: 1200 }, { eval: '[...document.querySelectorAll("#title-screen .title-item")].find(b => b.textContent === "Credits").click()' }, { wait: 400 }] },
  backstory: { q: `${RUN}&intro=always&introvo=classic`, steps: [{ wait: '#title-screen .title-item' }, { wait: 1200 }, { eval: '[...document.querySelectorAll("#title-screen .title-item")].find(b => b.textContent === "Story").click()' }, { wait: 4000 }] },
  playing: { q: PLAY, steps: [{ wait: live }, { wait: 2500 }] },
  held: { q: PLAY, steps: [{ wait: live }, { wait: 2500 }, { touch: [738, 329] }, { touch2: [140, 310] }, { wait: 500 }] },
  arcade: { q: PLAY, pre: 'localStorage.setItem("simtaxi.mode", "arcade")', steps: [{ wait: live }, { wait: 2500 }] },
  daycard: { q: PLAY, steps: [{ wait: live }, { wait: '#day-card' }, { wait: 600 }] },
  paused: { q: PLAY, steps: [{ wait: live }, { wait: 2500 }, { eval: 'document.getElementById("pause").click()' }, { wait: 500 }] },
  // The run end: the shift clock run out with $120 banked, then each stage of the card as it comes.
  runend: { q: PLAY, steps: [{ wait: live }, { wait: 2500 },
    { eval: 'localStorage.removeItem("simtaxi.scores.shift.v1"); __taxi.fares.state.money = 120; __taxi.fares.state.shiftLeft = 0.2' },
    { wait: '#run-end:not([hidden])' }, { wait: 3200 }, { shot: '-stats' },
    { tap: [437, 201] }, { wait: 1200 }, { shot: '-entry' },
    { eval: 'document.querySelector("#run-end .score-ok")?.click()' }, { wait: 1500 }, { shot: '-board' },
    { tap: [437, 201] }, { wait: 1500 }] },
  newmove: { q: PLAY, steps: [{ wait: live }, { wait: 2500 },
    { eval: '__taxi.fares.state.shiftLeft = 0.2' }, { wait: '#run-end:not([hidden])' }, { wait: 3000 },
    { eval: 'document.body.classList.add("new-move-after-run"); __taxi.newMove.open("overtake")' }, { wait: 2500 }] },
  // The shell's gaps (docs/native.md slice 7): the tutorial's two beats, the combo meter, the
  // depot's line, the drive-through's subtitles and the robber's line with its pool.
  tutorial: { q: `${RUN}&title=off&intro=classic`, steps: [{ wait: 'document.body.classList.contains("spotlight-on")' }, { wait: 2500 }] },
  boosthint: { q: `${RUN}&title=off&intro=classic`, steps: [{ wait: 'document.body.classList.contains("spotlight-on")' }, { wait: 800 },
    { eval: '__taxi.tutorialNow().dismiss(); __taxi.fares.state.delivered = 1' }, { wait: 'document.body.classList.contains("coach-boost")' }, { wait: 1500 }] },
  combo: { q: PLAY, steps: [{ wait: live }, { wait: 2500 },
    { eval: '__taxi.fares.markDirected(__taxi.fares.waiting()); const t = __taxi.traffic.taxi; t.driftTier = 3; t.drifts = (t.drifts ?? 0) + 1' },
    { wait: 1300 }] },
  depotcall: { q: PLAY, steps: [{ wait: live }, { wait: 2500 }, { eval: '__taxi.depotCall.show()' }, { wait: 1800 }] },
  ordertalk: { q: PLAY, steps: [{ wait: live }, { wait: 2500 }, { eval: '__taxi.orderTalk.start()' }, { wait: 1900 }] },
  robberline: { q: PLAY, steps: [{ wait: live }, { wait: 2500 }, { eval: '__taxi.robbery.force()' },
    { wait: 'document.body.classList.contains("robber-talk")' }, { wait: 1800 }] },
  pausesettings: { q: PLAY, steps: [{ wait: live }, { wait: 2500 }, { eval: 'document.getElementById("pause").click()' }, { wait: 300 }, { eval: 'document.querySelector(".pause-settings").click()' }, { wait: 400 }] },
};

const only = args.filter((a) => !a.startsWith('--'));
if (import.meta.url === `file://${process.argv[1]}`) {
  fs.mkdirSync(out, { recursive: true });
  const browser = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
  for (const [name, state] of Object.entries(STATES)) {
    if (only.length && !only.includes(name)) continue;
    const ctx = await browser.newContext({
      viewport: { width: VIEW.width, height: VIEW.height }, deviceScaleFactor: VIEW.scale, hasTouch: true, isMobile: true,
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
    });
    const page = await ctx.newPage();
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: VIEW.safe }).catch((e) => console.error('safe-area override failed:', e.message));
    // The native shell's flag (util/platform.js): no Home Screen tip, the Haptics row shown.
    await page.addInitScript((pre) => { window.__native = true; if (pre) (0, eval)(pre); }, state.pre ?? '');
    page.on('pageerror', (e) => console.error(`[${name}]`, e.message));
    await page.goto(base + '/' + state.q);
    let touches = [];
    const sendTouch = (type) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: touches });
    const shoot = async (suffix = '') => {
      const file = path.join(out, `${name}${suffix}`);
      await page.screenshot({ path: `${file}.png` });
      fs.writeFileSync(`${file}.txt`, await page.evaluate(dumpDom));
      console.log('wrote', `${file}.png`);
    };
    for (const step of state.steps) {
      if (typeof step.wait === 'number') await page.waitForTimeout(step.wait);
      else if (step.wait?.startsWith?.('.') || step.wait?.startsWith?.('#')) await page.waitForSelector(step.wait, { state: 'visible', timeout: 120000 });
      else if (step.wait) await page.waitForFunction(step.wait, null, { timeout: 120000 });
      else if (step.eval) await page.evaluate(step.eval);
      else if (step.tap) await (Array.isArray(step.tap) ? page.touchscreen.tap(step.tap[0], step.tap[1]) : page.tap(step.tap));
      else if (step.touch) { touches = [{ x: step.touch[0], y: step.touch[1], id: 1 }]; await sendTouch('touchStart'); }
      else if (step.touch2) { touches = [...touches, { x: step.touch2[0], y: step.touch2[1], id: 2 }]; await sendTouch('touchStart'); }
      else if (step.touchMove) { touches = touches.map((t) => (t.id === (step.id ?? 1) ? { ...t, x: step.touchMove[0], y: step.touchMove[1] } : t)); await sendTouch('touchMove'); }
      else if ('shot' in step) await shoot(step.shot);
    }
    await shoot();
    await ctx.close();
  }
  await browser.close();
}

/** Every visible element's box, own text, type and paint, indented by depth. Runs in the page. */
function dumpDom() {
  const rows = [];
  const depth = (e) => { let n = 0; while (e.parentElement && e !== document.body) { n++; e = e.parentElement; } return n; };
  for (const el of document.body.querySelectorAll('*')) {
    if (el.closest('svg') && el.tagName !== 'svg') continue;
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    if (r.width === 0 || r.height === 0) continue;
    if (!el.checkVisibility?.({ checkOpacity: true, checkVisibilityCSS: true })) continue;
    const own = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent.trim()).join(' ').trim().slice(0, 70);
    const cls = typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\s+/).join('.') : '';
    rows.push(`${'  '.repeat(Math.min(7, depth(el)))}${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}${cls} [${r.x.toFixed(1)},${r.y.toFixed(1)} ${r.width.toFixed(1)}x${r.height.toFixed(1)}]`
      + (own ? ` ${JSON.stringify(own)} ${cs.fontSize}/${cs.fontWeight}/${cs.lineHeight} ls ${cs.letterSpacing} ${cs.color}` : '')
      + (cs.backgroundColor !== 'rgba(0, 0, 0, 0)' ? ` bg ${cs.backgroundColor}` : '')
      + (cs.borderRadius !== '0px' ? ` r ${cs.borderRadius}` : '')
      + (cs.opacity !== '1' ? ` o ${cs.opacity}` : '')
      + (cs.boxShadow !== 'none' ? ` shadow ${cs.boxShadow}` : '')
      + (cs.transform !== 'none' ? ` tf ${cs.transform}` : ''));
  }
  return `body.${document.body.className}\n${rows.join('\n')}\n`;
}
