import { REPAIR_ID, partOf } from './upgrades.js';
import { cardPicture as picture } from './itemslot.js';
import { usd } from './garagebill.js';
import { PACK_CSS, createOpening, packHtml } from './packopening.js';
import { BACK_CSS, aimBack, foilBack, peelBack } from './cardback.js';
import { tornSheet } from './newsprint.js';
import { PALETTE } from '../palette.js';
import { tap as haptic } from '../util/haptics.js';

/**
 * The garage's menu as a deck of cards (Tyler, 2026-12-25, picked from nine prototypes): a stack on the left
 * with one card on top, the taxi on the right. **Left sends the top card to the bottom of the stack, right
 * brings the last one back, and a tap or a swipe up puts it on the taxi** (`SWIPE_UP`). A swipe back was tried
 * first while right still put the card on, and "makes it too hard to select a card and apply it"; with putting on
 * moved to its own gesture the two no longer share a direction.
 *
 * Nothing is charged for trying. What is on the taxi stands bottom right as small cards beside a **Buy**
 * button with the total, and a tap on one takes it off again. Any number go on at once, except that a part
 * whose place is taken sends the other back to the deck.
 *
 * At the back of the deck is a sealed pack with two more parts in it, one to a visit, and opening it is an
 * event of its own (game/packopening.js).
 *
 * Same calls as the invoice (game/garagebill.js, `?garageui=bill`), but for `onWear(ids)`: this one says
 * everything the taxi should be trying on rather than toggling one part at a time.
 *
 * The cards follow the canvas board "Every shop card" (Tyler, 2026-12-28): newspaper dots behind the part, no edge and
 * no shadow, one line under the name. The pictures are tools/shopcards.mjs', each already in its place on the square.
 */

const PACK = 'pack';

export const CARD_COLORS = {
  paper: '#f3e4bd', card: '#fbf7ee', ink: '#1d2f57', soft: '#3b4f7c', red: '#d92d20', redInk: '#b3200f',
  useful: '#3b6fcc', fun: '#9156cc', repair: '#e5a03a', taxi: '#f7bd1c',
};
/** Everything is laid out on a stage this many px along its short side, and scaled to the screen. */
const STAGE = 390;
/** A card as laid out, twice the size it is ever shown at on the stage, so that it is never blown up. */
export const CARD = { w: 258, h: 334 };
export const CARD_DOTS = new URL('../../assets/garage/card-dots.png', import.meta.url).href;
const TOP = 0.75;         // the scale of the one on top
const PACK_TOP = 0.572;   // and of the pack, which is laid out taller
const PICK = 0.21;        // and of one that is on the taxi
/** What the room should fit beside the deck, in world units: closer than the invoice left it. */
const FRAME = { wide: 6.73, tall: 5.96, y: 3.05 };
const REACH = 70;         // px right after which letting go puts it on, and left for the next
const FLICK = { v: 0.35, d: 18 };   // or this fast, in px a ms, and at least this far
/** One you can't afford comes no further than this however far it is pulled, as if on a spring. */
const HEAVY = { most: 40, over: 120 };
const SHORT_FOR = 1.6;    // seconds the counter stays red after it
const TRAIL = 110;        // ms the speed of a flick is taken over
const SLOP = 7;           // px a finger may wander and still be a tap
/** A card sent left goes this far from the stack, then back under it once it no longer overlaps. */
const ASIDE = 206;
const CLEAR = 190;
const STAGGER = 0.23;     // seconds between two cards paid for together (`LANDS` in game/garageroom.js)

/**
 * The stack shifts as the phone is turned in the hand (Tyler, 2026-12-26), as if its cards lay at different depths:
 * the top one `top` stage px at the most, each one under it `each` less, so the ones at the back go the other way.
 * Small enough to leave every price readable. It is the gyroscope's speed added up, with `home` seconds to forget
 * it in, so however the phone is held is level, and there is no angle to drift.
 */
export const TILT = { full: 0.2, home: 2.5, most: 0.6, top: 14, each: 7 };
/**
 * The Buy button is a torn yellow scrap of the newspaper, the Shop button's own (Tyler, 2026-12-29, off the board
 * "Garage, paper Buy button": 168 x 52, 25 px off the bottom). `?buybutton=classic` is the yellow pill. A price
 * too wide for it gets a longer scrap, `pad` px of paper either side of the words.
 */
const BUY_PAPER = new URLSearchParams(globalThis.location?.search ?? '').get('buybutton') !== 'classic';
const SCRAP = { w: 168, h: 52, seed: 21, up: 11, pad: 22, gap: 38 };
/**
 * A swipe right goes back a card, and a tap on the top card or a swipe up puts it on the taxi (Tyler, 2026-12-30:
 * "bring back the swipe right on the cards to reverse nav the stack and then make tapping a card or swiping up how
 * you preview / buy"). `?shopswipe=classic` is the swipe right that puts it on, with no way back.
 */
const SWIPE_UP = new URLSearchParams(globalThis.location?.search ?? '').get('shopswipe') !== 'classic';
const TILT_MODE = new URLSearchParams(globalThis.location?.search ?? '').get('tilt');

/** The gyroscope's own x and y (radians a second, or anything), on a screen turned `degrees` from upright. */
export function onScreen(x, y, degrees) {
  const a = (degrees * Math.PI) / 180;
  return { x: x * Math.cos(a) - y * Math.sin(a), y: x * Math.sin(a) + y * Math.cos(a) };
}

/** A seal with a scalloped edge, in percent. */
const SEAL = `polygon(${Array.from({ length: 72 }, (_, i) => {
  const r = 47.5 + 2.5 * Math.cos((i / 72) * Math.PI * 2 * 18);
  const a = (i / 72) * Math.PI * 2;
  return `${(50 + r * Math.cos(a)).toFixed(1)}% ${(50 + r * Math.sin(a)).toFixed(1)}%`;
}).join(',')})`;

const CHECKS = `repeating-conic-gradient(${CARD_COLORS.ink} 0 25%, ${CARD_COLORS.taxi} 0 50%) 50% 50% / 28px 28px`;

const CSS = `
#garage-ui { position: fixed; left: 0; top: 0; width: 100vw; height: 100vh; z-index: 4000; touch-action: none; overflow: hidden;
  font-family: var(--game-font, 'Space Grotesk', sans-serif); color: ${CARD_COLORS.ink}; cursor: grab;
  user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; }
#garage-ui[hidden] { display: none; }
#garage-ui .gc-top { position: absolute; z-index: 1; top: var(--hud-top, 13px); left: calc(var(--hud-side, 26px) + var(--safe-left, 0px)); right: calc(var(--hud-side, 26px) + var(--safe-right, 0px));
  display: flex; align-items: center; justify-content: space-between; color: #fff; text-shadow: var(--hud-shadow, 0 2px 2px rgba(0, 0, 0, 0.25)); pointer-events: none; transition: opacity .3s; }
#garage-ui .gc-cash { font-weight: 900; font-size: var(--hud-count-size, 34px); line-height: var(--hud-row, 41px); letter-spacing: .05em; font-variant-numeric: tabular-nums; }
#garage-ui .gc-cash.hit, #garage-ui .gc-cash.no { color: #ff8a78; }

#garage-ui button { font: inherit; border: 0; margin: 0; cursor: pointer; touch-action: none; }
#garage-ui button:focus-visible { outline: 3px solid #fff; outline-offset: 2px; }
#garage-ui .gc-exit { height: 44px; margin: 0 -14px 0 0; padding: 0 14px; background: none; color: #fff; text-shadow: inherit; font-size: 20px; font-weight: 700; text-decoration: underline; text-decoration-thickness: 2px; text-underline-offset: 5px; pointer-events: auto; }
#garage-ui.away .gc-top, #garage-ui.away .gc-pay, #garage-ui.opening .gc-top, #garage-ui.opening .gc-pay { opacity: 0; pointer-events: none; }
#garage-ui .gc-stage { position: absolute; left: 0; top: 0; transform-origin: 0 0; overflow: hidden; }
#garage-ui .gc-ring { position: absolute; box-sizing: border-box; border: 5px dashed #fff; border-radius: 50%; opacity: 0; pointer-events: none; }
#garage-ui .gc-ring.near { border-style: solid; border-color: ${CARD_COLORS.taxi}; background: rgba(247, 189, 28, .16); }
#garage-ui button.gc-pay { position: absolute; right: 14px; bottom: 14px; z-index: 500; min-width: 146px; height: 72px; padding: 0 16px; border-radius: 14px; box-sizing: border-box; border: 2.5px solid ${CARD_COLORS.ink};
  background: ${CARD_COLORS.taxi}; color: ${CARD_COLORS.ink}; font-size: 24px; font-weight: 700; box-shadow: 0 4px 0 rgba(10, 21, 38, .35); transition: opacity .25s; }
#garage-ui button.gc-pay.short { background: ${CARD_COLORS.paper}; color: ${CARD_COLORS.redInk}; }
#garage-ui button.gc-pay.is-paper { min-width: 0; width: ${SCRAP.w}px; height: ${SCRAP.h}px; padding: 0; border: 0; border-radius: 0; background: none; box-shadow: none;
  color: ${PALETTE.pressInk}; font: 400 35px/53px 'Anton', Impact, sans-serif; letter-spacing: 1px; text-transform: uppercase; white-space: nowrap;
  rotate: -2deg; transition: opacity .25s, scale .1s; animation: shop-paper-in .24s cubic-bezier(.3, 1.5, .5, 1); }
#garage-ui button.gc-pay.is-paper:active { scale: .95; }
#garage-ui button.gc-pay.is-paper.short { color: ${PALETTE.pressRed}; }
#garage-ui button.gc-pay.is-paper > svg { position: absolute; left: 0; top: 0; overflow: visible; pointer-events: none; filter: drop-shadow(0 3px 4px rgba(0, 0, 0, .42)); }
#garage-ui button.gc-pay.is-paper > span { position: absolute; left: 50%; top: 0; translate: -50% 0; pointer-events: none; }
#garage-ui button.gc-pay.is-paper.gc-shake { animation: gc-shake .32s ease-out; }
#garage-ui button.gc-pay[hidden] { display: none; }
#garage-ui .gc-card { position: absolute; left: 0; top: 0; width: ${CARD.w}px; height: ${CARD.h}px; outline: 0; }
@media (pointer: coarse) { #garage-ui .gc-card { will-change: transform; } }
#garage-ui .gc-front, #garage-ui .gc-rear { position: absolute; inset: 0; box-sizing: border-box; border-radius: 21px; background: ${CARD_COLORS.card}; text-align: center; }
/* With no edge, the ones further down the stack are told apart by a little shade. */
#garage-ui .gc-front::after { content: ''; position: absolute; inset: 0; border-radius: inherit; background: ${CARD_COLORS.ink}; opacity: var(--under, 0); transition: opacity .2s; pointer-events: none; }
#garage-ui .gc-art { position: absolute; left: 9px; top: 9px; width: 240px; height: 240px; border-radius: 15px; background-image: url("${CARD_DOTS}"); background-size: 100% 100%; overflow: hidden; }
#garage-ui .gc-art img { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
#garage-ui .gc-name { position: absolute; left: 0; right: 0; top: 257px; font-size: 30px; line-height: 34px; font-weight: 700; letter-spacing: -.5px; white-space: nowrap; }
#garage-ui .gc-does { position: absolute; left: 0; right: 0; top: 293px; font-size: 20px; line-height: 26px; font-weight: 500; color: ${CARD_COLORS.soft}; white-space: nowrap; }
#garage-ui .gc-warn { position: absolute; left: 50%; bottom: 8px; translate: -50% 0; padding: 0 12px; border-radius: 8px; background: ${CARD_COLORS.paper}; color: ${CARD_COLORS.redInk}; font-size: 21px; line-height: 32px; font-weight: 700; white-space: nowrap; }
#garage-ui .gc-warn:empty { display: none; }
#garage-ui .gc-tag { position: absolute; right: -15px; top: 18px; width: 132px; height: 62px; transform: rotate(4deg); }
#garage-ui .gc-tag svg { position: absolute; inset: 0; width: 100%; height: 100%; fill: #fff; stroke: ${CARD_COLORS.ink}; stroke-width: 2; filter: drop-shadow(0 3px 1px rgba(10, 21, 38, .3)); }
#garage-ui .gc-tag circle { fill: ${CARD_COLORS.ink}; stroke: none; }
#garage-ui .gc-tag b { position: absolute; left: 32px; right: 8px; top: 0; text-align: center; font-size: 36px; line-height: 61px; font-weight: 700; letter-spacing: -1px; }
#garage-ui .gc-own .gc-tag b { left: 28px; right: 6px; font-size: 32px; }
#garage-ui .gc-poor .gc-price { color: ${CARD_COLORS.red}; }
#garage-ui .gc-rear { visibility: hidden; }
#garage-ui .gc-rear::after { content: '?'; position: absolute; inset: 9px; display: grid; place-items: center; border-radius: 15px; background: ${CARD_COLORS.ink}; color: ${CARD_COLORS.taxi}; font-size: 150px; font-weight: 700; }
#garage-ui .gc-pack { width: 300px; height: 438px; filter: drop-shadow(0 6px 0 rgba(10, 21, 38, .3)); }
#garage-ui .gc-pack img { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
#garage-ui .gc-seal { position: absolute; right: 10px; bottom: 66px; width: 124px; height: 124px; transform: rotate(-9deg); filter: drop-shadow(0 2px 1px rgba(10, 21, 38, .5)); }
#garage-ui .gc-holo { position: absolute; inset: 0; clip-path: ${SEAL};
  background:
    linear-gradient(115deg, transparent 38%, rgba(255, 255, 255, .95) 49%, rgba(255, 255, 255, .2) 54%, transparent 62%) var(--glare, 40%) 0 / 300% 100%,
    repeating-conic-gradient(from calc(var(--turn, 20deg) * -2) at 30% 25%, rgba(255, 255, 255, .42) 0 1deg, transparent 7deg 20deg),
    repeating-radial-gradient(circle at 70% 80%, rgba(255, 255, 255, .22) 0 1px, transparent 2px 6px),
    conic-gradient(from var(--turn, 20deg) at 45% 55%, #ff2f9e, #ffb400, #c6f500, #00d98b, #00b4ff, #7a4dff, #ff2f9e, #ffb400, #2be88f, #00b4ff, #a63dff, #ff2f9e); }
#garage-ui .gc-holo::after { content: ''; position: absolute; inset: 9px; border-radius: 50%; border: 3px solid #fff; }
#garage-ui .gc-seal b { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; font-size: 50px; font-weight: 700; letter-spacing: -2px; color: ${CARD_COLORS.ink};
  -webkit-text-stroke: 8px #fff; paint-order: stroke fill; }
#garage-ui .gc-shake { animation: gc-shake .32s ease-out; }
@keyframes gc-shake { 20% { translate: 9px 0; } 45% { translate: -7px 0; } 70% { translate: 4px 0; } }
${PACK_CSS}
${BACK_CSS}
@media (prefers-reduced-motion: reduce) { #garage-ui *, #garage-ui { animation: none !important; transition: none !important; } }
body.in-garage > :not(#garage-ui, canvas, #wipe, script, style) { visibility: hidden; }
`;
export const CARD_TAG = '<svg viewBox="0 0 66 31"><path d="M15 2H61a2.500 2.500 0 0 1 2.500 2.500V26a2.500 2.500 0 0 1-2.500 2.500H15L3 15.250Z"/><circle cx="12.500" cy="15.250" r="2.600"/></svg>';

const clash = (a, b) => a !== b && Boolean(partOf(a)?.spot) && partOf(a).spot === partOf(b)?.spot;

export function createGarageCards({ onWear, onRoll, onPay, onExit, onDrag }) {
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.append(style);
  const root = document.createElement('div');
  root.id = 'garage-ui';
  root.className = 'away';
  root.hidden = true;
  root.innerHTML = `
    <div class="gc-stage" role="group" aria-label="Upgrades"><div class="gc-ring"></div><button type="button" class="gc-pay" hidden></button></div>
    <div class="gc-top"><div class="gc-cash" role="status"></div><button type="button" class="gc-exit">Exit</button></div>`;
  document.body.append(root);
  const stage = root.querySelector('.gc-stage');
  const ring = root.querySelector('.gc-ring');
  const payEl = root.querySelector('.gc-pay');
  const cash = root.querySelector('.gc-cash');
  root.querySelector('.gc-exit').addEventListener('click', onExit);
  payEl.addEventListener('click', () => pay());
  const payWords = document.createElement('span');
  let payWide = 0;
  if (BUY_PAPER) { payEl.classList.add('is-paper'); payEl.append(payWords); document.fonts?.ready.then(() => words()); }
  /** The scrap as long as its words need. Measured again once its face has loaded. */
  function scrap() {
    const w = Math.max(SCRAP.w, Math.ceil(payWords.offsetWidth) + 2 * SCRAP.pad);
    if (w === payWide) return;
    payWide = w;
    payEl.querySelector('svg')?.remove();
    payEl.style.width = `${w}px`;
    payEl.prepend(tornSheet(w, SCRAP.h, PALETTE.pressYellow, SCRAP.seed, true, 0));
  }

  let things = [];       // every card and pack on the stage, each on its own springs
  let deck = [];         // top one first
  let picks = [];        // on the taxi and not paid for, in the order they went on
  let show = null;       // a pack being opened
  let cover = null;      // what a key or a button does while a page is over all of it (game/shoppage.js)
  let have = 0;
  let paidNow = false;
  let open = false;
  let last = 0;
  let clock = 0;
  let todo = [];         // `{ at, run }`, in seconds of `clock`
  let counting = 0;
  let worn = '';         // what the taxi was last told
  let idle = 0;          // seconds the deck has been left alone, and whether a card was ever put on
  let learned = false;
  /** Where everything goes, in stage px. */
  let plan = { k: 1, W: 844, H: STAGE, deck: { x: 165, y: 200 }, right: 14, bottom: 14, taxi: { x: 600, y: 170 }, wide: true };
  const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const away = () => root.classList.contains('away');
  const after = (s, run) => todo.push({ at: clock + s, run });

  // --- the phone turning in the hand
  const turned = { x: 0, y: 0, at: 0 };
  // The same, never forgotten: what the pack's sticker shimmers by.
  const spun = { x: 0, y: 0 };
  const shone = { look: '', c: null };
  function onMotion(e) {
    const rate = e.rotationRate;
    const dt = turned.at ? Math.min(0.1, (e.timeStamp - turned.at) / 1000) : 0;
    turned.at = e.timeStamp;
    if (rate?.alpha == null || rate.beta == null || away()) return;
    const by = onScreen(rate.alpha, rate.beta, window.screen?.orientation?.angle ?? window.orientation ?? 0);
    for (const p of ['x', 'y']) {
      turned[p] = Math.max(-TILT.most, Math.min(TILT.most, turned[p] + ((by[p] * Math.PI) / 180) * dt));
      if (Math.abs(by[p]) > 0.6) spun[p] += by[p] * dt;
    }
  }
  /** How far the card `i` down is shifted: nearer ones towards the edge that is turned away. */
  function shift(i) {
    if (calm()) return { x: 0, y: 0 };
    const by = TILT.top - i * TILT.each;
    return { x: Math.tanh(turned.y / TILT.full) * by, y: Math.tanh(turned.x / TILT.full) * by };
  }
  const Motion = TILT_MODE === 'classic' ? null : window.DeviceMotionEvent;
  // An iPhone's browser only says after a prompt of its own, which is a lot to put in front of a shop: the app
  // has no such prompt, and `?tilt=ask` is for trying it on the web.
  const mayAsk = TILT_MODE === 'ask' && typeof Motion?.requestPermission === 'function';
  if (mayAsk) root.addEventListener('touchend', () => { Motion.requestPermission().catch(() => {}); }, { once: true });
  function listen(on) {
    if (!Motion) return;
    window.removeEventListener('devicemotion', onMotion);
    Object.assign(turned, { x: 0, y: 0, at: 0 });
    if (on) window.addEventListener('devicemotion', onMotion);
  }

  // --- a card, on springs
  function make(id) {
    const el = document.createElement('div');
    const pack = id === PACK;
    const [w, h] = pack ? [300, 438] : [CARD.w, CARD.h];
    el.className = pack ? 'gc-card gc-pack' : 'gc-card';
    el.setAttribute('role', 'button');
    el.innerHTML = pack
      ? packHtml(picture(id), '<div class="gc-seal"><div class="gc-holo"></div><b class="gc-price"></b></div>')
      : `<div class="gc-front"><div class="gc-art" style="background-color:${CARD_COLORS[partOf(id)?.kind ?? id]}"><img alt="" draggable="false" src="${picture(id)}"><div class="gc-warn"></div></div>
          <div class="gc-tag">${CARD_TAG}<b class="gc-price"></b></div><div class="gc-name"></div><div class="gc-does"></div></div><div class="gc-rear"></div>`;
    stage.append(el);
    const c = {
      id, el, row: null, full: pack ? PACK_TOP : TOP, x: plan.deck.x, y: plan.H + 200, r: 0, s: pack ? PACK_TOP : TOP,
      vx: 0, vy: 0, vr: 0, vs: 0, k: 210, z: 10, held: false, out: false, gone: false, from: 0,
      to: { x: plan.deck.x, y: plan.H + 200, r: 0, s: pack ? PACK_TOP : TOP },
      go(x, y, r = 0, s = c.to.s) { Object.assign(c.to, { x, y, r, s }); },
      drop() { el.remove(); things = things.filter((o) => o !== c); },
    };
    things.push(c);
    return c;
  }
  function move(dt) {
    for (let i = 0; i < 4; i++) {
      for (const c of things) {
        // Under a finger it is stiff enough to be the finger's; let go, it overshoots a little.
        const k = c.held ? 2600 : c.k;
        const d = 2 * Math.sqrt(k) * (c.held ? 0.98 : calm() ? 1 : 0.72);
        for (const p of ['x', 'y', 'r', 's']) {
          c[`v${p}`] += ((c.to[p] - c[p]) * k - c[`v${p}`] * d) * (dt / 4);
          c[p] += c[`v${p}`] * (dt / 4);
        }
      }
    }
    for (const c of things) {
      const [w, h] = c.id === PACK ? [300, 438] : [CARD.w, CARD.h];
      c.el.style.transform = `translate(${c.x - w / 2}px, ${c.y - h / 2}px) rotate(${c.r}deg) scale(${Math.max(0.01, c.s)})`;
      c.el.style.zIndex = String(c.held ? Math.max(480, c.z) : c.z);
    }
  }
  /** Where each one belongs. */
  function lay() {
    const { W, H, deck: at } = plan;
    const hide = away() || Boolean(show?.busy);
    // Until someone has put a card on, the top one leans towards the taxi now and then.
    const lean = learned || calm() || drag || hide ? 0 : Math.max(0, Math.sin(((idle % 3.2) / 0.9) * Math.PI)) * ((idle % 3.2) < 0.9 && idle > 3.2 ? 22 : 0);
    deck.forEach((c, i) => {
      if (c.held || c.gone) return;
      c.z = 60 - i;
      c.el.style.setProperty('--under', String(hide || c.out ? 0 : Math.min(0.42, i * 0.14)));
      if (hide || clock < c.from) { c.go(at.x, H + 190, 0, c.full); return; }
      if (c.out && c.x < at.x - CLEAR) c.out = false;
      if (c.out) { c.z = 95; c.go(at.x - ASIDE, at.y + 12, -14, c.full); return; }
      const by = shift(i);
      const [lx, ly] = SWIPE_UP ? [0, -lean] : [lean, 0];
      c.go(at.x + i * 10 + (i ? 0 : lx) + by.x, at.y + i * 5 + (i ? 0 : ly) + by.y, i ? i * 2.5 : -2 + lx * 0.1, c.full * (1 - i * 0.04));
    });
    const x1 = W - plan.right - (BUY_PAPER ? Math.max(SCRAP.w, payWide) + SCRAP.gap : Math.max(146, payEl.offsetWidth) + 46);
    const x0 = plan.wide ? at.x + 172 : plan.right + 30;
    const pitch = Math.min(62, (x1 - x0) / Math.max(1, picks.length - 1));
    picks.forEach((c, i) => {
      c.z = 70 + i;
      c.go(x1 - (picks.length - 1 - i) * pitch, away() ? H + 90 : H - plan.bottom - 36, 0, PICK);
    });
  }
  // A mouse has no gyroscope: moving it over the shop turns the sticker instead.
  root.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'mouse') Object.assign(spun, { x: (e.clientY / window.innerHeight - 0.5) * 50, y: (e.clientX / window.innerWidth - 0.5) * 90 });
  });
  /**
   * The sticker is a hologram, not an animation (Tyler, 2026-12-28): it stands dead still until the phone turns
   * in the hand or the pack itself is moved, and then its colors and its glare run across it by that much.
   */
  function shine() {
    shineBacks();
    const c = deck.find((o) => o.id === PACK) ?? things.find((o) => o.id === PACK);
    if (!c) return;
    const x = spun.y + c.r + (c.x - plan.deck.x) * 0.12;
    const y = spun.x + (c.y - plan.deck.y) * 0.12;
    const look = `${(x * 4 + y * 3).toFixed(0)}deg ${(50 + 50 * Math.sin((x + y * 0.6) * 0.07)).toFixed(1)}%`;
    if (look === shone.look && shone.c === c) return;
    Object.assign(shone, { look, c });
    const holo = c.el.querySelector('.gc-holo');
    const [turn, glare] = look.split(' ');
    holo.style.setProperty('--turn', turn);
    holo.style.setProperty('--glare', glare);
  }

  /**
   * The cards out of the pack have the same foil on their backs, and the same rule. Their slow bob in the air is not
   * the player moving them, so their height is left out of it: only going sideways, tilting and turning over count.
   */
  function shineBacks() {
    for (const c of things) {
      if (c.flip === undefined) continue;
      if (c.flip === 1) { peelBack(c.el); delete c.flip; continue; }
      const tip = spun.y + c.r + c.flip * 60;
      const off = c.x - plan.W / 2;
      // Side by side they are different colors, but both rest with the glare near the middle, where it shows.
      aimBack(c.el, (tip + off * 0.12) * 4 + spun.x * 3, 0.5 + 0.5 * Math.sin((tip + off * 0.02 + spun.x * 0.6) * 0.07));
    }
  }

  // --- what is on the taxi
  const total = () => picks.reduce((n, c) => n + (c.row?.price ?? 0), 0);
  /** How many dollars short of putting this one on too, or 0. What it would replace comes off, so that is not counted. */
  const missing = (c) => Math.max(0, (c.row?.price ?? 0) + picks.reduce((n, o) => n + (o === c || clash(o.id, c.id) ? 0 : o.row?.price ?? 0), 0) - have);
  /** The repair with nothing to repair: in the deck all the same, but there is nothing to put on. */
  const idleCard = (c) => c.row?.price === null;
  let told = 0;
  /** Not enough money (Tyler, 2026-12-29): the card and the counter shake, and the counter goes red for a moment. No sum: "too much info". */
  function refuse(c) {
    haptic('refuse');
    shake(c.id === PACK ? c.el.querySelector('.gp-pack') : c.el.querySelector('.gc-front'));
    if (idleCard(c)) return;
    shake(cash);
    cash.classList.add('no');
    told = clock + SHORT_FOR;
  }
  /** The taxi wears every pick, and the card under the finger in place of whatever it would replace. */
  function wear(id = null) {
    const ids = [...picks.map((c) => c.id).filter((k) => !id || !clash(k, id)), ...(id ? [id] : [])];
    if (String(ids) === worn) return;
    worn = String(ids);
    onWear(ids);
  }
  function words() {
    for (const c of things) {
      if (!c.row) continue;
      const set = (at, text) => { const el = c.el.querySelector(at); if (el) el.textContent = text; };
      const { name, does, price, warn } = c.row;
      set('.gc-name', name);
      set('.gc-does', does.join(' '));
      set('.gc-warn', warn ?? '');
      const cost = price === null ? 'OK' : price === 0 ? 'Yours' : usd(price);
      set('.gc-price', cost);
      c.el.classList.toggle('gc-own', price === 0);
      const poor = picks.includes(c) ? 0 : missing(c);
      c.el.classList.toggle('gc-poor', poor > 0);
      const top = c === deck[0] && !show?.busy;
      c.el.tabIndex = top || picks.includes(c) ? 0 : -1;
      c.el.setAttribute('aria-hidden', String(!top && !picks.includes(c)));
      c.el.setAttribute('aria-label', `${picks.includes(c) ? 'Take off: ' : ''}${name}, ${cost}. ${does.join(' ')}${warn ? `. ${warn}` : ''}${poor ? `. You are ${usd(poor)} short` : ''}`);
    }
    const n = total();
    payEl.hidden = !picks.length;
    payEl.classList.toggle('short', n > have);
    if (payEl.hidden) payEl.classList.remove('gc-shake');
    const buy = n ? `Buy ${usd(n)}` : 'Equip';
    if (BUY_PAPER) { payWords.textContent = buy; scrap(); } else payEl.textContent = n > have ? `${usd(n - have)} short` : buy;
  }
  function shake(el) {
    el.classList.remove('gc-shake');
    void el.offsetWidth;
    el.classList.add('gc-shake');
  }
  function next() {
    const c = deck[0];
    if (!c) return;
    haptic('card');
    deck.push(deck.shift());
    c.out = true;
    words();
  }
  /** The one that went under last comes back round the same side onto the top. */
  function prev() {
    if (deck.length < 2 || deck[0].out) return;
    haptic('card');
    const c = deck.pop();
    deck.unshift(c);
    c.out = true;
    words();
  }
  /** Put the top card on the taxi. The pack comes up to be opened instead. */
  function apply() {
    const c = deck[0];
    if (!c?.row || c.out || away() || show) return;
    if (missing(c) || idleCard(c)) { refuse(c); return; }
    learned = true;
    haptic('card');
    if (c.id === PACK) { unwrap(c); return; }
    for (const o of picks.filter((p) => clash(p.id, c.id))) { picks = picks.filter((p) => p !== o); deck.push(o); }
    deck = deck.filter((o) => o !== c);
    picks.push(c);
    wear();
    words();
  }
  function takeOff(c) {
    picks = picks.filter((o) => o !== c);
    deck.unshift(c);
    wear();
    words();
  }
  function pay() {
    if (!picks.length || paidNow || show || away()) return;
    if (total() > have) { haptic('refuse'); shake(payEl); return; }
    onPay();
  }
  function unwrap(c) {
    if (paidNow) return;
    deck = deck.filter((o) => o !== c);
    wear();
    root.classList.add('opening');
    show = createOpening({
      stage, width: plan.W, height: plan.H, pack: c, calm: calm(),
      onPaid: onRoll,
      onDone(cards) {
        root.classList.remove('opening');
        for (const o of cards) { o.k = 150; o.from = 0; }
        after(0.6, () => { for (const o of cards) o.k = 210; });
        deck.unshift(...cards);
        words();
      },
      onCancel() {
        root.classList.remove('opening');
        c.k = 210;
        deck.unshift(c);
        words();
      },
    });
    words();
  }

  // --- one finger: on the deck it swipes the top card, on the taxi it turns the lift
  let drag = null;
  const spot = (e) => ({ x: e.clientX / plan.k, y: e.clientY / plan.k });
  root.addEventListener('pointerdown', (e) => {
    if (drag || away() || e.target.closest('button')) return;
    const p = spot(e);
    const el = e.target.closest('.gc-card');
    drag = { id: e.pointerId, x0: p.x, y0: p.y, last: e.clientX, tap: true, trail: [[e.timeStamp, p.x, p.y]], kind: 'lift', card: null, near: false };
    root.setPointerCapture(e.pointerId);
    idle = 0;
    if (show?.busy) { drag.kind = 'pack'; show.down({ ...p, tap: true }); return; }
    const pick = picks.find((c) => c.el === el);
    const [top] = deck;
    if (pick) Object.assign(drag, { kind: 'pick', card: pick });
    else if (deck.some((c) => c.el === el) || (Math.abs(p.x - plan.deck.x) < 130 && Math.abs(p.y - plan.deck.y) < 190)) {
      // One that is still on its way round the stack is not on top of it yet.
      if (top && !top.out) { Object.assign(drag, { kind: 'card', card: top, gx: top.x - p.x, gy: top.y - p.y }); top.held = true; }
      else drag.kind = 'none';
    } else onDrag(0, true);
  });
  root.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const p = spot(e);
    const [dx, dy] = [p.x - drag.x0, p.y - drag.y0];
    if (Math.hypot(dx, dy) > SLOP) drag.tap = false;
    drag.trail.push([e.timeStamp, p.x, p.y]);
    if (drag.kind === 'pack') show?.move({ ...p, tap: drag.tap });
    else if (drag.kind === 'lift') { onDrag(e.clientX - drag.last, true); drag.last = e.clientX; } else if (drag.kind === 'card') {
      const c = drag.card;
      // How far it has come towards the taxi: up the screen, or to the right the old way.
      const on = SWIPE_UP ? -dy : dx;
      if (on > 0 && (!SWIPE_UP || on > Math.abs(dx)) && (missing(c) || idleCard(c))) {
        const pull = HEAVY.most * (1 - Math.exp(-on / HEAVY.over));
        if (SWIPE_UP) c.go(p.x + drag.gx, drag.y0 + drag.gy - pull, -2 + dx * 0.06, c.full);
        else c.go(drag.x0 + drag.gx + pull, p.y + drag.gy, -2 + pull * 0.06, c.full);
        if (on > REACH && !drag.told) { drag.told = true; refuse(c); }
        return;
      }
      const near = on > REACH && (!SWIPE_UP || on > Math.abs(dx));
      c.go(p.x + drag.gx, p.y + drag.gy, -2 + dx * 0.06, c.full * (near ? 1.06 : 1));
      if (near === drag.near) return;
      drag.near = near;
      haptic('snap');
      ring.classList.toggle('near', near);
      if (c.id !== PACK) wear(near ? c.id : null);
    }
  });
  const letGo = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag;
    const p = spot(e);
    const up = e.type === 'pointerup';
    drag = null;
    if (d.kind === 'pack') { show?.up({ ...p, tap: up && d.tap }); return; }
    if (d.kind === 'lift') { onDrag(0, false); return; }
    if (d.kind === 'pick') { if (up && picks.includes(d.card)) takeOff(d.card); return; }
    if (d.kind !== 'card') return;
    const c = d.card;
    c.held = false;
    ring.classList.remove('near');
    // Speed over the last tenth of a second: the last event alone reads zero when the lift comes a beat after it.
    const trail = d.trail.filter(([t]) => e.timeStamp - t < TRAIL);
    const [dx, dy] = [p.x - d.x0, d.y0 - p.y];
    const span = Math.max(16, e.timeStamp - (trail[0]?.[0] ?? 0));
    const [v, vy] = trail.length > 1 ? [(p.x - trail[0][1]) / span, (trail[0][2] - p.y) / span] : [0, 0];
    const side = !up || deck[0] !== c ? 0
      : dx > REACH || (v > FLICK.v && dx > FLICK.d) ? 1 : dx < -REACH || (v < -FLICK.v && dx < -FLICK.d) ? -1 : 0;
    // Told once a swipe: the counter has said so already if it was pulled the whole way.
    if (!SWIPE_UP) {
      if (side > 0) { if (!d.told) apply(); } else if (side < 0) next();
    } else if (up && deck[0] === c && (d.tap || (dy > Math.abs(dx) && (dy > REACH || (vy > FLICK.v && dy > FLICK.d))))) {
      if (!d.told) apply();
    } else if (side > 0) prev();
    else if (side < 0) next();
    wear();
  };
  root.addEventListener('pointerup', letGo);
  root.addEventListener('pointercancel', letGo);
  // A finger's click is `letGo`'s; this is a screen reader's.
  stage.addEventListener('click', (e) => {
    const el = e.detail === 0 && e.target.closest('.gc-card');
    if (!el) return;
    const pick = picks.find((c) => c.el === el);
    if (show?.busy) show.advance();
    else if (pick) takeOff(pick);
    else apply();
  });
  let wheel = 0;
  root.addEventListener('wheel', (e) => {
    if (show?.busy || away()) return;
    wheel += Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    if (Math.abs(wheel) > 60) { const back = SWIPE_UP && wheel < 0; wheel = 0; if (!deck[0]?.out) { if (back) prev(); else next(); } }
  }, { passive: true });

  /** The same for keys and a pad: `next`, `apply`, `back` takes the last one off, `pay`, `exit`. */
  function press(what) {
    if (cover) { cover(); return; }
    if (away() || drag) return;
    idle = 0;
    if (show?.busy) { if (what === 'exit') show.cancel(); else show.advance(); return; }
    if (what === 'next') next();
    else if (what === 'prev') { if (SWIPE_UP) prev(); else apply(); }
    else if (what === 'apply') apply();
    else if (what === 'back') { if (picks.length) takeOff(picks.at(-1)); } else if (what === 'pay') { if (picks.length) pay(); else apply(); } else onExit();
  }
  const KEYS = { ArrowLeft: 'next', ArrowRight: 'prev', ArrowUp: 'apply', ArrowDown: 'back', Backspace: 'back', Enter: 'pay', ' ': 'apply', Escape: 'exit' };
  // Nothing typed in here is for the game underneath.
  const keys = (e) => {
    if (!open) return;
    e.stopPropagation();
    // A focused button takes its own Enter and space.
    if (e.type !== 'keydown' || e.repeat || !KEYS[e.key] || (document.activeElement?.closest?.('#garage-ui button') && (e.key === 'Enter' || e.key === ' '))) return;
    e.preventDefault();
    press(KEYS[e.key]);
  };
  for (const type of ['keydown', 'keyup']) window.addEventListener(type, keys, { capture: true });

  const held = {};
  function pad() {
    const p = [...(navigator.getGamepads?.() ?? [])].find((g) => g?.connected && g.mapping === 'standard');
    if (!p) return;
    const fresh = (name, down) => { const hit = down && !held[name]; held[name] = down; return hit; };
    const x = p.axes[0] ?? 0;
    if (fresh('left', p.buttons[14]?.pressed || x < -0.6)) press('next');
    if (fresh('right', p.buttons[15]?.pressed || x > 0.6)) press('prev');
    if (fresh('up', p.buttons[12]?.pressed || (p.axes[1] ?? 0) < -0.6)) press('apply');
    if (fresh('a', p.buttons[0]?.pressed)) press('pay');
    if (fresh('x', p.buttons[2]?.pressed)) press('back');
    if (fresh('b', p.buttons[1]?.pressed)) press('exit');
  }

  return {
    root,
    frame: FRAME,
    /** Any number go on at once, and paying throws them at the car one after another. */
    deck: true,
    /** Every frame while the room is up. */
    readPad() {
      const now = performance.now();
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      clock += dt;
      if (!drag) idle += dt;
      for (const p of ['x', 'y']) turned[p] *= Math.exp(-dt / TILT.home);
      const due = todo.filter((d) => d.at <= clock);
      todo = todo.filter((d) => d.at > clock);
      for (const d of due) d.run();
      lay();
      show?.tick(dt, now);
      if (show?.over) show = null;
      move(dt);
      shine();
      const far = drag?.kind !== 'card' ? 0 : SWIPE_UP ? drag.y0 + drag.gy - drag.card.y : drag.card.x - (drag.x0 + drag.gx);
      if (told && clock > told) { told = 0; cash.classList.remove('no'); }
      ring.style.opacity = String(drag?.card && (missing(drag.card) || idleCard(drag.card)) ? 0 : Math.max(0, Math.min(1, (far - 15) / 40)));
      if (!away() || cover) pad();
    },
    /** There is a finger on it. */
    held: () => !!drag,
    /** A page is over the deck, and `tap` is any key or button; null once it has gone. */
    cover(tap) {
      cover = tap;
      if (!tap) return;
      if (drag?.card) drag.card.held = false;
      drag = null;
      ring.classList.remove('near');
    },
    open(isOpen) {
      open = isOpen;
      cover = null;
      root.hidden = !isOpen;
      document.body.classList.toggle('in-garage', isOpen);
      listen(isOpen);
      if (!isOpen) return;
      cancelAnimationFrame(counting);
      cash.classList.remove('hit', 'no');
      told = 0;
      show?.stop();
      root.classList.remove('opening');
      for (const c of [...things]) c.drop();
      deck = []; picks = []; todo = []; show = null; drag = null; worn = ''; idle = 0; paidNow = false;
    },
    away(gone) {
      root.classList.toggle('away', gone);
      // Dealt in from the bottom of the stack up.
      if (!gone) deck.forEach((c, i) => { c.from = clock + 0.07 * (deck.length - 1 - i); });
    },
    /** Where the cards go, and the room they leave the taxi, `{ x, y, w, h }`. */
    place(w, h, safe) {
      const wide = w > h;
      const k = Math.min(w, h) / STAGE;
      const [W, H] = [w / k, h / k];
      const left = Math.max(0, safe.left / k - 12);
      const right = 14 + safe.right / k;
      const bottom = 14 + Math.max(0, safe.bottom / k - 8);
      const at = wide ? { x: left + 128 + Math.min(40, (W - 640) * 0.18), y: H / 2 + 4 } : { x: 148, y: H - bottom - 250 };
      const clear = wide ? { x: at.x + 130, y: 14, w: W - right - at.x - 130, h: H - bottom - 78 } : { x: 10, y: 60 + safe.top / k, w: W - 20, h: H - bottom - 460 - safe.top / k };
      const u = Math.min(clear.w / FRAME.wide, clear.h / FRAME.tall);
      const taxi = { x: clear.x + clear.w / 2, y: clear.y + clear.h / 2 };
      const old = plan;
      plan = { k, W, H, wide, deck: at, right, bottom, taxi };
      if (old.k !== k || old.W !== W || old.H !== H || old.right !== right || old.bottom !== bottom || !stage.style.width) {
        Object.assign(stage.style, { width: `${W}px`, height: `${H}px`, transform: `scale(${k})` });
        Object.assign(payEl.style, { right: `${right}px`, bottom: `${bottom + (BUY_PAPER ? SCRAP.up : 0)}px` });
        // Over the hazard ring painted on the room's floor, as its camera sees it.
        const [rx, ry] = [u * 3.4, u * 0.92];
        Object.assign(ring.style, { left: `${taxi.x - rx}px`, top: `${taxi.y + u * 2.87 - ry}px`, width: `${rx * 2}px`, height: `${ry * 2}px` });
      }
      return { x: clear.x * k, y: clear.y * k, w: clear.w * k, h: clear.h * k };
    },
    /**
     * As the invoice's: `rows` is the repair and then the parts for sale. What can't be bought isn't in the deck, but
     * for the repair, which is in every hand (Tyler, 2026-12-30): on top of a damaged taxi's, behind the parts of a whole one's.
     */
    draw({ rows, cash: left, roll, paid }) {
      have = left;
      paidNow = paid;
      // One that was won comes up first, over the repair too: the player was told it would be here.
      const list = rows.filter((r) => r.price !== null && !r.sold).sort((a, b) => (b.price === 0) - (a.price === 0));
      const whole = rows.find((r) => r.id === REPAIR_ID && r.price === null && !r.sold);
      if (whole) list.push(whole);
      if (roll !== null) list.push({ id: PACK, name: 'Mystery pack', does: ['Two more', 'cards'], price: roll, warn: null });
      const row = (c) => list.find((r) => r.id === c.id);
      // Paid for: into the taxi with them, one after another.
      picks.filter((c) => !row(c)).forEach((c, i) => {
        after(i * STAGGER, () => { c.k = 420; c.z = 90; c.go(plan.taxi.x, plan.taxi.y, 0, 0.05); after(0.2, () => c.drop()); });
      });
      picks = picks.filter(row);
      for (const c of deck.filter((o) => !row(o))) c.drop();
      deck = deck.filter(row);
      worn = String(picks.map((c) => c.id));
      const shown = things.filter((c) => deck.includes(c) || picks.includes(c));
      const fresh = list.filter((r) => !shown.some((c) => c.id === r.id) && !(r.id === PACK && show)).map((r) => make(r.id));
      for (const c of things) c.row = row(c) ?? c.row;
      if (show?.phase === 'burst') { for (const c of fresh) foilBack(c.el); show.deal(fresh); }
      else { deck.push(...fresh); if (!away()) for (const c of fresh) c.from = clock + 0.3; }
      words();
      cash.textContent = usd(have);
    },
    /** The counter running down from `a` to `b`. */
    spend(a, b) {
      cancelAnimationFrame(counting);
      cash.classList.add('hit');
      const from = performance.now();
      const step = () => {
        const u = Math.min(1, (performance.now() - from) / 500);
        cash.textContent = usd(Math.round(a + (b - a) * u));
        if (u < 1) counting = requestAnimationFrame(step);
        else cash.classList.remove('hit');
      };
      step();
    },
    roll() {},
    shakeTotal: () => shake(payEl),
    shakeDice: () => shake(cash),
  };
}
