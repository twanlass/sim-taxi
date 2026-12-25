import { REPAIR_ID, partOf } from './upgrades.js';
import { usd } from './garagebill.js';

/**
 * The garage's menu as a hand of cards (Tyler, 2026-12-25). The one picked up stands on the left at nearly
 * the height of the screen, the rest lie face up in a row under the taxi, and the taxi on the right wears
 * whatever is picked up. Same calls as the invoice it replaces (game/garagebill.js, `?garageui=bill`), so
 * the room does not know which it has.
 *
 * **Nothing here is a buy button.** A finger along the cards goes through them, and a finger that carries the
 * big card up towards the taxi buys it: past `ARM` the card says to let go, short of it the card drops back.
 * Only the big one can be carried, so a part has always been seen on the taxi before it can be paid for.
 *
 * **A tap turns the big card over**, and what the part does is written on the back.
 *
 * **The re-roll is a sealed pack**, last in the row, with its price on a holographic sticker. One corner of
 * the foil stands up: pulled down (`RIP`), the front peels away with the finger, and past that it gives way
 * and the next four parts come out of it into the hand.
 *
 * The pictures are the taxi's own parts, shot by tools/shopcards.mjs.
 */

// `new URL` with the name in it is the form both Vite and plain node (the checks) can read.
const picture = (id) => new URL(`../../assets/garage/card-${id}.webp`, import.meta.url).href;
const PACK = 'pack';

const COLORS = {
  paper: '#f3e4bd', ink: '#1d2f57', soft: '#3b4f7c', red: '#d92d20', redInk: '#b3200f', green: '#1f7a3d',
  useful: '#2f66c9', fun: '#8a4bc9', repair: '#e39a2d', taxi: '#f7bd1c',
};
/** A card as laid out, which is the big one; those in the row are the same card at `SMALL`. */
const CARD = { w: 240, h: 350 };
const SMALL = 0.35;
/** What the room should fit beside the cards, in world units: closer than the invoice left it. */
const FRAME = { wide: 7, tall: 6.2, y: 2.98 };
const SETTLE = 140;       // ms a card has to be the big one before the taxi tries it on
const SLOP = 7;           // px a finger may wander and still be a tap
const ARM = 84;           // px up, at a phone's size, after which letting go buys it
const FLICK = 0.75;       // px a ms, up: thrown, which buys it from any height
const RIP = 0.56;         // how far down the pack its corner has to come before it gives way, of its height
const TEAR = 430;         // ms from that to the cards coming out
const FLY = 190;          // ms from a card leaving the finger to it reaching the taxi
const FIGHT = 3000;       // ms the taxi is left alone after a repair, which is a cloud with spanners in it

/** The pack's outline in a card's px, with the teeth its top and bottom were cut with. */
const OUTLINE = (() => {
  const teeth = 24;
  const deep = 5.5;
  const edge = (y, tip) => Array.from({ length: teeth * 2 + 1 }, (_, i) => [(i * CARD.w) / (teeth * 2), i % 2 ? y : tip]);
  return [...edge(0, deep), ...edge(CARD.h, CARD.h - deep).reverse()];
})();
const css = (points) => `polygon(${points.map(([x, y]) => `${x.toFixed(1)}px ${y.toFixed(1)}px`).join(',')})`;
/**
 * The pack with its top right corner brought to `(x, y)`: the foil folds along the line half way between the
 * two. `front` is what is still flat, and `flap` what has come away, seen from behind.
 */
function peeled(x, y) {
  const n = [x - CARD.w, y];
  const mid = [(x + CARD.w) / 2, y / 2];
  const d2 = n[0] * n[0] + n[1] * n[1];
  const side = ([a, b]) => (a - mid[0]) * n[0] + (b - mid[1]) * n[1];
  const cut = (sign) => OUTLINE.flatMap((p, i) => {
    const q = OUTLINE[(i + 1) % OUTLINE.length];
    const a = side(p) * sign;
    const b = side(q) * sign;
    const u = a / (a - b);
    return [...(a >= 0 ? [p] : []), ...((a >= 0) !== (b >= 0) ? [[p[0] + (q[0] - p[0]) * u, p[1] + (q[1] - p[1]) * u]] : [])];
  });
  const flap = cut(-1).map((p) => { const k = (2 * side(p)) / d2; return [p[0] - n[0] * k, p[1] - n[1] * k]; });
  return { front: cut(1), flap, mid };
}
/** A seal with a scalloped edge, in percent. */
const SEAL = `polygon(${Array.from({ length: 72 }, (_, i) => {
  const r = 47.5 + 2.5 * Math.cos((i / 72) * Math.PI * 2 * 18);
  const a = (i / 72) * Math.PI * 2;
  return `${(50 + r * Math.cos(a)).toFixed(1)}% ${(50 + r * Math.sin(a)).toFixed(1)}%`;
}).join(',')})`;

const CHECKS = `repeating-conic-gradient(${COLORS.ink} 0 25%, ${COLORS.taxi} 0 50%) 50% 50% / 28px 28px`;
const INFO = '<svg viewBox="0 0 32 32"><path d="M16 15v8M16 9.2v.1"/></svg>';

const CSS = `
#garage-ui { position: fixed; left: 0; top: 0; width: 100vw; height: 100vh; z-index: 4000; touch-action: none; overflow: hidden;
  font-family: var(--game-font, 'Space Grotesk', sans-serif); color: ${COLORS.ink}; cursor: grab;
  user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; }
#garage-ui[hidden] { display: none; }
#garage-ui .gc-top { position: absolute; top: calc(13px + var(--safe-top, 0px)); right: calc(20px + var(--safe-right, 0px)); display: flex; align-items: center; gap: 18px; transition: opacity .3s; }
#garage-ui .gc-cash { color: #fff; font-weight: 900; font-size: 34px; line-height: 41px; text-shadow: 0 2px 2px rgba(0, 0, 0, 0.25); pointer-events: none; }
#garage-ui .gc-cash.hit { color: #ff8a78; }
#garage-ui .gc-exit { font: inherit; border: 0; margin: 0; height: 44px; padding: 0 20px; border-radius: 9px; background: ${COLORS.paper};
  color: ${COLORS.ink}; font-size: 18px; font-weight: 700; cursor: pointer; touch-action: none; }
#garage-ui.away .gc-top { opacity: 0; }
#garage-ui .gc-card { position: absolute; left: 0; top: 0; width: ${CARD.w}px; height: ${CARD.h}px; will-change: transform; outline: 0; }
#garage-ui .gc-body { position: absolute; inset: 0; box-sizing: border-box; border-radius: 20px; background: ${COLORS.paper};
  box-shadow: 0 5px 0 rgba(10, 21, 38, .35), 0 0 0 1.5px rgba(10, 21, 38, .25); text-align: center; }
#garage-ui .gc-art { position: absolute; left: 9px; right: 9px; top: 9px; height: 262px; border-radius: 13px; overflow: hidden; transition: height .2s; }
#garage-ui .gc-big .gc-art { height: 228px; }
#garage-ui .gc-art img { position: absolute; left: 50%; top: 50%; width: 214px; height: 214px; translate: -50% -50%; pointer-events: none; }
#garage-ui .gc-tag { position: absolute; left: 0; right: 0; bottom: 5px; font-size: 62px; line-height: 70px; font-weight: 700; letter-spacing: -1px; }
#garage-ui .gc-text { position: absolute; left: 9px; right: 9px; top: 241px; bottom: 9px; display: flex; flex-direction: column; align-items: center; opacity: 0; }
#garage-ui .gc-big .gc-text { opacity: 1; transition: opacity .18s .08s; }
#garage-ui .gc-big .gc-tag { opacity: 0; }
#garage-ui .gc-name { font-size: 25px; line-height: 28px; font-weight: 700; letter-spacing: -.5px; white-space: nowrap; }
#garage-ui .gc-warn { position: absolute; left: 50%; bottom: 8px; translate: -50% 0; padding: 0 12px; border-radius: 8px; background: ${COLORS.paper}; color: ${COLORS.redInk}; font-size: 14px; line-height: 24px; font-weight: 700; white-space: nowrap; }
#garage-ui .gc-card:not(.gc-big) .gc-warn, #garage-ui .gc-warn:empty { display: none; }
#garage-ui .gc-info { position: absolute; right: 8px; top: 8px; width: 32px; height: 32px; border-radius: 50%; background: ${COLORS.paper}; opacity: 0; transition: opacity .18s; }
#garage-ui .gc-big .gc-info { opacity: 1; }
#garage-ui .gc-info svg { display: block; width: 100%; height: 100%; fill: none; stroke: ${COLORS.ink}; stroke-width: 4; stroke-linecap: round; stroke-linejoin: round; }
#garage-ui .gc-rear { position: absolute; inset: 0; box-sizing: border-box; padding: 24px; border-radius: 20px; visibility: hidden; border: 9px solid ${COLORS.paper}; background: ${CHECKS}; }
#garage-ui .gc-rear > div { height: 100%; box-sizing: border-box; padding: 16px 12px 10px; border-radius: 10px; background: ${COLORS.paper}; display: flex; flex-direction: column; align-items: center; }
#garage-ui .gc-rear .gc-name { font-size: 21px; line-height: 24px; }
#garage-ui .gc-about { margin: 12px 0 auto; font-size: 17px; line-height: 22px; font-weight: 500; color: ${COLORS.soft}; text-wrap: balance; }
#garage-ui .gc-back .gc-rear { visibility: visible; }
#garage-ui .gc-back .gc-front { visibility: hidden; }
#garage-ui .gc-price { margin-top: 2px; font-size: 33px; line-height: 34px; font-weight: 700; letter-spacing: -.5px; }
#garage-ui .gc-hint { display: flex; align-items: center; justify-content: center; gap: 6px; margin-top: auto; font-size: 14px; line-height: 20px; font-weight: 700; color: ${COLORS.soft}; white-space: nowrap; }
#garage-ui .gc-hint::before { content: ''; width: 8px; height: 8px; margin-top: 5px; box-sizing: border-box; border: solid currentColor; border-width: 3px 0 0 3px; transform: rotate(45deg); animation: gc-up 1.3s ease-in-out infinite; }
@keyframes gc-up { 50% { transform: translateY(-4px) rotate(45deg); } }
#garage-ui .gc-armed .gc-hint { color: ${COLORS.green}; }
#garage-ui .gc-no .gc-hint, #garage-ui .gc-no .gc-tag { color: ${COLORS.redInk}; }
#garage-ui .gc-no .gc-hint::before { display: none; }
#garage-ui .gc-pack img { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
#garage-ui .gc-wrap { position: absolute; inset: 0; filter: drop-shadow(0 5px 0 rgba(10, 21, 38, .35)); }
#garage-ui .gc-inside, #garage-ui .gc-foil { position: absolute; inset: 0; }
#garage-ui .gc-inside { background: linear-gradient(100deg, #7d8694, #aab2bf 40%, #6d7684); clip-path: ${css(OUTLINE)}; }
#garage-ui .gc-inside i { position: absolute; left: 15px; right: 15px; top: 26px; bottom: 14px; box-sizing: border-box; border: 8px solid ${COLORS.paper}; border-radius: 16px; background: ${CHECKS}; box-shadow: 0 0 0 1.5px rgba(10, 21, 38, .3); }
#garage-ui .gc-inside i:nth-child(1) { transform: rotate(3deg); }
#garage-ui .gc-inside i:nth-child(2) { transform: rotate(-2.4deg); }
#garage-ui .gc-empty .gc-inside i { display: none; }
#garage-ui .gc-flap { position: absolute; left: 0; top: 0; width: 100%; height: 100%; overflow: visible; pointer-events: none; filter: drop-shadow(-2px 5px 4px rgba(10, 21, 38, .45)); }
#garage-ui .gc-card:not(.gc-big) .gc-flap { display: none; }
#garage-ui .gc-seal { position: absolute; right: 8px; bottom: 53px; width: 98px; height: 98px; transform: rotate(-9deg); filter: drop-shadow(0 2px 1px rgba(10, 21, 38, .5)); transition: scale .2s; transform-origin: 100% 100%; }
#garage-ui .gc-card:not(.gc-big) .gc-seal { scale: 1.42; }
#garage-ui .gc-holo { position: absolute; inset: 0; clip-path: ${SEAL};
  background:
    linear-gradient(115deg, transparent 38%, rgba(255, 255, 255, .95) 49%, rgba(255, 255, 255, .2) 54%, transparent 62%) var(--glare, 40%) 0 / 300% 100%,
    repeating-conic-gradient(from calc(var(--turn, 20deg) * -2) at 30% 25%, rgba(255, 255, 255, .42) 0 1deg, transparent 7deg 20deg),
    repeating-radial-gradient(circle at 70% 80%, rgba(255, 255, 255, .22) 0 1px, transparent 2px 6px),
    conic-gradient(from var(--turn, 20deg) at 45% 55%, #ff2f9e, #ffb400, #c6f500, #00d98b, #00b4ff, #7a4dff, #ff2f9e, #ffb400, #2be88f, #00b4ff, #a63dff, #ff2f9e); }
#garage-ui .gc-holo::after { content: ''; position: absolute; inset: 7px; border-radius: 50%; border: 2.5px solid #fff; }
#garage-ui .gc-seal b { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; font-size: 40px; font-weight: 700; letter-spacing: -1.5px; color: ${COLORS.ink};
  -webkit-text-stroke: 7px #fff; paint-order: stroke fill; }
#garage-ui .gc-seal b.gc-long { font-size: 33px; }
#garage-ui .gc-pack .gc-hint { position: absolute; left: 50%; bottom: 21px; translate: -50% 0; margin: 0; padding: 0 12px; line-height: 27px; border-radius: 8px; background: ${COLORS.paper}; opacity: 0; transition: opacity .18s; }
#garage-ui .gc-pack.gc-big .gc-hint { opacity: 1; }
#garage-ui .gc-pack .gc-hint::before { transform: rotate(225deg); margin-top: -5px; animation-name: gc-down; }
@keyframes gc-down { 0%, 100% { transform: rotate(225deg); } 50% { transform: translateY(4px) rotate(225deg); } }
#garage-ui .gc-shake { animation: gc-shake .32s ease-out; }
@keyframes gc-shake { 20% { transform: translateX(9px); } 45% { transform: translateX(-7px); } 70% { transform: translateX(4px); } }
@media (prefers-reduced-motion: reduce) { #garage-ui *, #garage-ui { animation: none !important; transition: none !important; } }
body.in-garage > :not(#garage-ui, canvas, #wipe, script, style) { visibility: hidden; }
`;

/** How crooked a card was put down, in degrees: its own, so it does not change as the hand moves. */
function crooked(id) {
  let h = 7;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) % 997;
  return (h % 2 ? 1 : -1) * (1.6 + (h % 5) * 0.65);
}

export function createGarageCards({ onPick, onRoll, onPay, onExit, onDrag }) {
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.append(style);
  const root = document.createElement('div');
  root.id = 'garage-ui';
  root.className = 'away';
  root.hidden = true;
  root.innerHTML = `
    <div class="gc-hand" role="group" aria-label="Upgrades"></div>
    <div class="gc-top"><div class="gc-cash" role="status"></div><button type="button" class="gc-exit">Exit</button></div>`;
  document.body.append(root);
  const hand = root.querySelector('.gc-hand');
  const cash = root.querySelector('.gc-cash');
  root.querySelector('.gc-exit').addEventListener('click', onExit);

  let cards = [];        // `{ id, el, row, pos }`, left to right, the picked up one among them
  let gone = [];         // cards on their way out of the hand, `{ el, pos, to, until }`
  let at = 0;            // which one is picked up
  let asked;             // the id the taxi was last told to try on
  let changed = 0;       // when that last changed
  let last = 0;
  let open = false;
  let counting = 0;
  let paidNow = false;
  let quietUntil = 0;    // nothing is tried on before this
  let busy = null;       // a card on its way to the taxi, or a pack being torn: `{ until, run }`
  let spill = false;     // the next hand comes out of the pack
  /** Where everything goes, in px, for this size of screen. */
  let plan = { k: 1, big: { x: 0, y: 0, s: 1 }, row: { x0: 0, x1: 1, y: 0, s: SMALL }, taxi: { x: 0, y: 0 }, h: 1 };
  const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const picked = () => cards[at];
  const go = (i) => {
    const n = Math.max(0, Math.min(cards.length - 1, i));
    if (n === at || busy || drag?.lift) return;
    at = n;
    changed = performance.now();
    words();
  };

  function make(id) {
    const el = document.createElement('div');
    el.className = id === PACK ? 'gc-card gc-pack' : 'gc-card';
    el.setAttribute('role', 'button');
    const img = `<img alt="" draggable="false" src="${picture(id)}">`;
    el.innerHTML = id === PACK
      ? `<div class="gc-wrap"><div class="gc-inside"><i></i><i></i></div><div class="gc-foil">${img}<div class="gc-seal"><div class="gc-holo"></div><b class="gc-price"></b></div><div class="gc-hint"></div></div></div>
        <svg class="gc-flap"><defs><linearGradient id="gc-silver" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#6f7886"/><stop offset=".16" stop-color="#f4f7fb"/><stop offset=".5" stop-color="#b3bbc8"/><stop offset=".72" stop-color="#e6ebf2"/><stop offset="1" stop-color="#98a1af"/></linearGradient></defs><polygon fill="url(#gc-silver)"/></svg>`
      : `<div class="gc-body"><div class="gc-front"><div class="gc-art" style="background:${COLORS[partOf(id)?.kind ?? id]}">${img}<div class="gc-info">${INFO}</div><div class="gc-warn"></div></div>
          <div class="gc-text"><div class="gc-name"></div><div class="gc-price"></div><div class="gc-hint"></div></div><div class="gc-tag"></div></div>
        <div class="gc-rear"><div><div class="gc-name"></div><div class="gc-about"></div><div class="gc-price"></div><div class="gc-hint"></div></div></div></div>`;
    hand.append(el);
    return { id, el, row: null, tilt: crooked(id), pos: null, wait: 0, over: false, turn: 0, nudge: 0, corner: id === PACK ? { x: 0, y: 0 } : null };
  }

  /** Where card `i` belongs. The row closes up over the one that is picked up. */
  function home(i) {
    const c = cards[i];
    if (i === at) return { ...plan.big, r: c.tilt * 0.75 };
    const n = Math.max(1, cards.length - 1);
    const slot = i < at ? i : i - 1;
    const { x0, x1, y, s } = plan.row;
    const wide = CARD.w * s;
    const pitch = Math.min(wide * 1.12, n > 1 ? (x1 - x0 - wide) / (n - 1) : 0);
    return { x: (x0 + x1) / 2 + (slot - (n - 1) / 2) * pitch, y: y + c.tilt * plan.k, s, r: c.tilt * 1.3 };
  }
  const put = (el, { x, y, s, r }) => { el.style.transform = `translate(${x - CARD.w / 2}px, ${y - CARD.h / 2}px) rotate(${r}deg) scale(${s})`; };
  const ease = (pos, to, u) => { for (const key of ['x', 'y', 's', 'r']) pos[key] += (to[key] - pos[key]) * u; };

  /** The pack's corner where the finger has it, or standing up a little by itself to be found. */
  function foil(c, i, dt, now) {
    const s = plan.big.s;
    const lift = calm() ? 0 : Math.max(0, Math.sin(now / 420)) ** 3 * 7;
    const to = busy?.card === c ? { x: -CARD.w * 0.7, y: CARD.h * 2.4 }
      : i !== at ? { x: -1, y: 1 }
        : drag?.tear ? { x: Math.max(-CARD.w * 0.8, Math.min(20, drag.dx / s)) - Math.min(80, 40 + (drag.dy / s) * 0.3), y: 46 + drag.dy / s }
          : { x: -40 - lift - c.nudge, y: 46 + lift + c.nudge };
    c.nudge *= Math.exp(-dt * 7);
    const u = 1 - Math.exp(-dt * (drag?.tear ? 40 : busy?.card === c ? 7 : 13));
    c.corner.x += (to.x - c.corner.x) * u;
    c.corner.y += (to.y - c.corner.y) * u;
    const { front, flap, mid } = peeled(CARD.w + Math.min(-0.5, c.corner.x), Math.max(0.5, c.corner.y));
    c.el.querySelector('.gc-foil').style.clipPath = css(front.length ? front : [[0, 0]]);
    c.el.querySelector('polygon').setAttribute('points', flap.map((q) => q.map((v) => v.toFixed(1)).join()).join(' '));
    const sheen = c.el.querySelector('linearGradient');
    sheen.setAttribute('x1', mid[0]); sheen.setAttribute('y1', mid[1]);
    sheen.setAttribute('x2', CARD.w + c.corner.x); sheen.setAttribute('y2', c.corner.y);
    if (i !== at) return;
    // The sticker catches the light as the pack moves, and a little by itself.
    const tip = c.pos.r * 9 + c.pos.x * 0.25 + c.corner.y * 0.5 + (calm() ? 0 : now * 0.012);
    const holo = c.el.querySelector('.gc-holo');
    holo.style.setProperty('--turn', `${tip.toFixed(1)}deg`);
    holo.style.setProperty('--glare', `${(50 + 50 * Math.sin(tip * 0.045)).toFixed(1)}%`);
  }

  function lay(dt, now) {
    const away = root.classList.contains('away');
    cards.forEach((c, i) => {
      const to = home(i);
      const under = { ...to, y: plan.h + CARD.h * to.s };
      // Coming in, each a beat after the one before it.
      if (!c.pos) c.pos = { ...under };
      if (away) { ease(c.pos, under, 1 - Math.exp(-dt * 11)); c.wait = now + 90 * i; }
      else if (i === at && drag?.lift) {
        const { x, y, s, r } = to;
        ease(c.pos, { x: x + drag.dx, y: y + drag.dy, s: s * (1 - 0.4 * drag.up), r: r * (1 - drag.up) }, 1 - Math.exp(-dt * 45));
      } else if (busy?.card === c) ease(c.pos, busy.to, 1 - Math.exp(-dt * 16));
      else if (now >= c.wait) {
        if (i === at && drag?.browse) to.x += drag.nudge;
        ease(c.pos, to, 1 - Math.exp(-dt * 14));
      }
      put(c.el, c.pos);
      if (c.corner) foil(c, i, dt, now);
      else {
        // Over it goes; a card that is put down is put down face up.
        if (i !== at) c.over = false;
        const was = c.turn;
        c.turn += (Number(c.over) - c.turn) * (calm() ? 1 : 1 - Math.exp(-dt * 13));
        if (Math.abs(c.turn - Number(c.over)) < 0.004) c.turn = Number(c.over);
        if (c.turn !== was) {
          const a = c.turn * 180;
          c.el.firstChild.style.transform = c.turn ? `perspective(900px) rotateY(${a > 90 ? a - 180 : a}deg)` : '';
          c.el.classList.toggle('gc-back', a > 90);
        }
      }
      c.el.style.zIndex = String(i === at ? 30 : 10 + i);
      c.el.classList.toggle('gc-big', i === at);
    });
    gone = gone.filter((g) => {
      ease(g.pos, g.to, 1 - Math.exp(-dt * g.rate));
      put(g.el, g.pos);
      g.el.style.opacity = String(Math.min(1, (g.until - now) / 120));
      if (now < g.until) return true;
      g.el.remove();
      return false;
    });
  }
  const verb = (id) => (id === REPAIR_ID ? 'repair' : 'buy');
  const short = (c) => c.row.price > c.row.have;
  function words() {
    cards.forEach((c, i) => {
      if (!c.row) return;
      const { name, about, price, warn, have } = c.row;
      const set = (at_, text) => { for (const el of c.el.querySelectorAll(at_)) el.textContent = text; };
      set('.gc-name', name);
      set('.gc-about', about);
      set('.gc-warn', warn ?? '');
      set('.gc-price', usd(price));
      if (c.corner) c.el.querySelector('.gc-price').classList.toggle('gc-long', price >= 100);
      set('.gc-tag', usd(price));
      const armed = i === at && Boolean(drag?.armed);
      set('.gc-hint', short(c) ? `${usd(price - have)} short` : c.id === PACK ? 'Pull the corner down' : armed ? `Let go to ${verb(c.id)}` : `Swipe up to ${verb(c.id)}`);
      c.el.classList.toggle('gc-no', short(c));
      c.el.classList.toggle('gc-armed', armed);
      c.el.tabIndex = i === at ? 0 : -1;
      c.el.setAttribute('aria-label', `${name}, ${usd(price)}. ${about}${warn ? ` ${warn}` : ''}`);
    });
  }
  function shake() {
    const c = picked();
    const el = c?.el.querySelector(c.id === PACK ? '.gc-wrap' : '.gc-front');
    if (!el) return;
    el.classList.remove('gc-shake');
    void el.offsetWidth;
    el.classList.add('gc-shake');
  }
  function ask(id) {
    if (asked === id) return;
    asked = id;
    onPick(id === PACK ? null : id);
  }
  /** Turn the big card over. The pack only shows where it opens. */
  function flip() {
    const c = picked();
    if (!c || busy) return;
    if (c.corner) c.nudge = 30;
    else c.over = !c.over;
  }
  /** The big card, bought: it goes to the taxi, or its front comes off, and then it is paid for. */
  function buy() {
    const card = picked();
    if (!card?.row || busy || paidNow || root.classList.contains('away')) return;
    if (short(card)) { shake(); return; }
    const now = performance.now();
    if (card.id === PACK) {
      busy = { card, to: { ...plan.big, r: 0 }, until: now + TEAR, run: onRoll };
      return;
    }
    // It may have been thrown up before the taxi had it on.
    ask(card.id);
    busy = {
      card, to: { ...plan.taxi, s: 0.12, r: 24 }, until: now + FLY,
      run() {
        asked = undefined;
        if (card.id === REPAIR_ID) quietUntil = performance.now() + FIGHT;
        onPay();
      },
    };
  }

  // One finger: along the cards it goes through them, up from the big one it buys, on the taxi it turns the lift.
  let drag = null;
  root.addEventListener('pointerdown', (e) => {
    if (drag || e.target.closest('.gc-exit')) return;
    const el = e.target.closest('.gc-card');
    const on = cards.findIndex((c) => c.el === el);
    const row = e.clientY > plan.row.y - (CARD.h * plan.row.s) / 2 - 8;
    drag = {
      id: e.pointerId, x: e.clientX, x0: e.clientX, y0: e.clientY, t: e.timeStamp, vx: 0, vy: 0, px: e.clientX, py: e.clientY,
      on, big: on === at && on >= 0, cards: on >= 0 || row, from: at, dx: 0, dy: 0, up: 0, nudge: 0, lift: false, tear: false, browse: false, armed: false,
      // Taken hold of low down, the foil comes further than the finger, or it would run out of screen first.
      pull: Math.max(1, Math.min(2.4, (CARD.h * plan.big.s * RIP + 12) / Math.max(1, plan.h - 24 - e.clientY))),
    };
    root.setPointerCapture(e.pointerId);
    if (!drag.cards) onDrag(0, true);
  });
  root.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const dt = Math.max(1, e.timeStamp - drag.t);
    drag.vx = drag.vx * 0.5 + ((e.clientX - drag.px) / dt) * 0.5;
    drag.vy = drag.vy * 0.5 + ((e.clientY - drag.py) / dt) * 0.5;
    drag.t = e.timeStamp; drag.px = e.clientX; drag.py = e.clientY;
    if (!drag.cards) { onDrag(e.clientX - drag.x, true); drag.x = e.clientX; return; }
    const dx = e.clientX - drag.x0;
    const dy = e.clientY - drag.y0;
    if (!drag.lift && !drag.browse && !drag.tear) {
      if (Math.hypot(dx, dy) < SLOP) return;
      const pack = drag.big && picked().id === PACK;
      if (pack && !busy && !paidNow && dy > Math.abs(dx) * 0.55) drag.tear = true;
      else if (drag.big && !pack && !busy && !paidNow && dy < 0 && -dy > Math.abs(dx) * 0.55) drag.lift = true;
      else drag.browse = true;
    }
    if (drag.tear) {
      const give = short(picked()) ? 0.14 : drag.pull;
      drag.dx = dx * Math.min(1, give); drag.dy = Math.max(0, dy) * give;
      // Past here it gives way by itself, as foil does.
      if (drag.dy > CARD.h * plan.big.s * RIP) { drag = null; buy(); }
      return;
    }
    if (drag.lift) {
      // One that can't be paid for comes up a little way and no further.
      const give = short(picked()) ? 0.22 : 1;
      drag.dx = dx * give; drag.dy = Math.min(0, dy) * give;
      drag.up = Math.min(1, -drag.dy / (ARM * plan.k));
      const armed = drag.up >= 1;
      if (armed !== drag.armed) { drag.armed = armed; words(); }
      return;
    }
    const each = (drag.big ? 90 : 58) * plan.k;
    const want = drag.from - dx / each;
    drag.nudge = drag.big ? Math.max(-26, Math.min(26, dx * 0.25)) * plan.k : 0;
    go(Math.round(want));
  });
  const drop = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag;
    const live = e.type === 'pointerup' && e.timeStamp - d.t < 80;
    drag = null;
    if (!d.cards) { onDrag(0, false); return; }
    if (d.tear) { if (short(picked())) shake(); return; }
    if (d.lift) {
      words();
      if (e.type === 'pointerup' && (d.armed || (live && -d.vy > FLICK && d.dy < -24 * plan.k) || short(picked()))) buy();
      return;
    }
    if (d.browse) {
      // A short flick is still one card.
      if (d.big && picked()?.corner && Math.abs(e.clientY - d.y0) > Math.abs(e.clientX - d.x0)) flip();
      else if (live && at === d.from && Math.abs(d.vx) > 0.35) go(at - Math.sign(d.vx));
      else if (d.on >= 0 && !d.big && at === d.from && Math.abs(e.clientX - d.x0) < 20) go(d.on);
      return;
    }
    if (e.type !== 'pointerup' || d.on < 0) return;
    if (d.big && d.on === at) flip();
    else go(d.on);
  };
  root.addEventListener('pointerup', drop);
  root.addEventListener('pointercancel', drop);
  // A finger's click is `drop`'s; this is a screen reader's.
  hand.addEventListener('click', (e) => { if (e.detail === 0 && e.target.closest('.gc-big')) buy(); });
  let wheel = 0;
  root.addEventListener('wheel', (e) => {
    wheel += Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    if (Math.abs(wheel) > 60) { go(at + Math.sign(wheel)); wheel = 0; }
  }, { passive: true });

  // Nothing typed in here is for the game underneath.
  const keys = (e) => {
    if (!open) return;
    e.stopPropagation();
    if (e.type !== 'keydown') return;
    if (e.key === 'Escape') onExit();
    else if (e.key === 'ArrowLeft') go(at - 1);
    else if (e.key === 'ArrowRight') go(at + 1);
    else if (e.key === ' ' && !e.repeat) { e.preventDefault(); flip(); }
    else if ((e.key === 'Enter' || e.key === 'ArrowUp') && !e.repeat) { e.preventDefault(); if (e.key === 'Enter' && document.activeElement?.classList.contains('gc-exit')) onExit(); else buy(); }
  };
  for (const type of ['keydown', 'keyup']) window.addEventListener(type, keys, { capture: true });

  const held = {};
  function pad() {
    const p = [...(navigator.getGamepads?.() ?? [])].find((g) => g?.connected && g.mapping === 'standard');
    if (!p) return;
    const fresh = (name, down) => { const hit = down && !held[name]; held[name] = down; return hit; };
    const x = p.axes[0] ?? 0;
    const step = fresh('right', p.buttons[15]?.pressed || x > 0.6) - fresh('left', p.buttons[14]?.pressed || x < -0.6);
    if (step) go(at + step);
    if (fresh('a', p.buttons[0]?.pressed)) buy();
    if (fresh('x', p.buttons[2]?.pressed)) flip();
    if (fresh('b', p.buttons[1]?.pressed)) onExit();
  }

  /** Out of the hand: a bought card is already at the taxi, and anything else drops off the bottom. */
  function discard(c, now) {
    const sold = busy?.card === c && c.id !== PACK;
    if (c.id === PACK) c.el.classList.add('gc-empty');
    else c.el.classList.remove('gc-big');
    c.el.style.zIndex = '40';
    c.el.style.pointerEvents = 'none';
    const pos = c.pos ?? { x: 0, y: plan.h * 2, s: 0.1, r: 0 };
    gone.push({ el: c.el, pos, rate: sold ? 16 : 9, until: now + (sold ? 160 : 420), to: sold ? { ...plan.taxi, s: 0.05, r: 40 } : { ...pos, y: plan.h + CARD.h, r: pos.r + 14 } });
  }

  return {
    root,
    frame: FRAME,
    /** A repair shows nothing until it is paid for: a three second fight on the way past would be in the way. */
    quietRepair: true,
    /** Every frame while the room is up. */
    readPad() {
      const now = performance.now();
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (busy && now >= busy.until) {
        const { run } = busy;
        run();
        busy = null;
      }
      lay(dt, now);
      if (root.classList.contains('away')) return;
      if (!paidNow && !busy && !drag?.lift && cards.length && now > quietUntil && now - changed > SETTLE) ask(picked().id);
      pad();
    },
    open(isOpen) {
      open = isOpen;
      root.hidden = !isOpen;
      document.body.classList.toggle('in-garage', isOpen);
      if (!isOpen) return;
      cancelAnimationFrame(counting);
      cash.classList.remove('hit');
      hand.replaceChildren();
      cards = []; gone = [];
      at = 0; asked = undefined; drag = null; busy = null; spill = false; quietUntil = 0;
    },
    away(gone_) { root.classList.toggle('away', gone_); },
    /** Where the cards go, and the room they leave the taxi, `{ x, y, w, h }`. */
    place(w, h, safe) {
      const wide = w > h;
      const k = Math.min(1.7, Math.max(0.72, wide ? h / 393 : w / 390));
      const bottom = 9 + Math.max(0, safe.bottom - 8);
      const s = SMALL * k;
      const big = wide ? Math.min(k, (h - 26) / (CARD.h + 14)) : Math.min(w * 0.62 / CARD.w, h * 0.36 / CARD.h);
      const left = safe.left + 20 * k;
      const x0 = wide ? left + CARD.w * big + 26 * k : 12;
      const x1 = w - safe.right - 14;
      const rowY = h - bottom - (CARD.h * s) / 2;
      const top = wide ? 0 : safe.top + 56;
      const floor = wide ? rowY - CARD.h * s * 0.34 : rowY - CARD.h * (s / 2 + big) - 34;
      plan = {
        k, h,
        big: { x: wide ? left + (CARD.w * big) / 2 : w / 2, y: wide ? h / 2 : rowY - CARD.h * (s + big) / 2 - 20, s: big },
        row: { x0, x1, y: rowY, s },
        taxi: { x: (x0 + x1) / 2, y: (top + floor) / 2 },
      };
      return { x: x0, y: top, w: x1 - x0, h: floor - top };
    },
    /** As the invoice's: `rows` is the repair and then the parts for sale. What can't be bought isn't in the hand. */
    draw({ rows, cash: have, roll, paid }) {
      const now = performance.now();
      const list = rows.filter((r) => r.price !== null && !r.sold).map((r) => ({ ...r, have }));
      if (roll !== null) list.push({ id: PACK, name: 'New parts', about: 'Four other parts.', price: roll, sold: false, warn: null, have });
      const fresh = !cards.length && !gone.length;
      const before = cards;
      // A roll's own pack is spent: the one at the end of the new hand is another.
      const keep = spill ? [] : before;
      cards = list.map((row) => {
        const c = keep.find((o) => o.id === row.id) ?? make(row.id);
        c.row = row;
        return c;
      });
      for (const c of before) if (!cards.includes(c)) discard(c, now);
      if (paidNow && !paid) { changed = now; asked = undefined; }
      paidNow = paid;
      if (spill) {
        // Out of the pack's mouth, one after another; the repair was never in it and comes back from below.
        let n = 0;
        for (const c of cards) {
          if (c.id === REPAIR_ID || c.id === PACK) { c.wait = now + 500; continue; }
          c.pos = { x: plan.big.x, y: plan.big.y - CARD.h * plan.big.s * 0.35, s: SMALL * plan.k, r: c.tilt };
          c.wait = now + 110 * n++;
        }
        at = Math.max(0, cards.findIndex((c) => c.id !== REPAIR_ID && c.id !== PACK));
        asked = undefined;
        changed = now + 600;
        spill = false;
      } else if (fresh) at = 0;
      at = Math.max(0, Math.min(cards.length - 1, at));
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
    roll() { spill = true; },
    shakeTotal: shake,
    shakeDice: shake,
  };
}
