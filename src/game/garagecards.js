import { REPAIR_ID, partOf } from './upgrades.js';
import { usd } from './garagebill.js';

/**
 * The garage's menu as a hand of playing cards along the bottom, with the taxi in the middle of the screen
 * (Tyler, 2026-12-25): swipe through them and the taxi tries each one on. Same calls as the invoice it
 * replaces (game/garagebill.js, `?garageui=bill`), so the room does not know which it has.
 *
 * **The parts are dealt face down** and turn over as each reaches the middle: "a little discovery is fun"
 * (Tyler). The repair is first and always up, the dice are last, and a roll deals new ones and runs the hand
 * back to the start of them. The card in the middle is what is being tried on, and the only one with a
 * button: a swipe never spends anything.
 *
 * The pictures are the taxi's own parts, shot by tools/shopcards.mjs.
 */

// `new URL` with the name in it is the form both Vite and plain node (the checks) can read.
const picture = (id) => new URL(`../../assets/garage/card-${id}.webp`, import.meta.url).href;
const DICE = 'dice';

const COLORS = {
  paper: '#f3e4bd', ink: '#1d2f57', soft: '#3b4f7c', red: '#d92d20', redInk: '#b3200f', off: '#d3c193', offInk: '#5a4d2a',
  useful: '#2f66c9', fun: '#8a4bc9', repair: '#e39a2d', dice: '#2c3a5c', taxi: '#f7bd1c',
};
/** A card as laid out; the ones either side are the same card, smaller. */
const CARD = { w: 140, h: 190, side: 0.66 };
/** What the room should fit beside the cards, in world units: closer than the invoice left it. */
const FRAME = { wide: 7, tall: 6.2, y: 2.98 };
const SETTLE = 110;       // ms a card has to stay in the middle before the taxi tries it on
const SLOP = 7;           // px a finger may wander and still be a tap

const CSS = `
#garage-ui { position: fixed; left: 0; top: 0; width: 100vw; height: 100vh; z-index: 4000; touch-action: none; overflow: hidden;
  font-family: var(--game-font, 'Space Grotesk', sans-serif); color: ${COLORS.ink}; cursor: grab;
  user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; }
#garage-ui[hidden] { display: none; }
#garage-ui button { font: inherit; border: 0; margin: 0; padding: 0; cursor: pointer; touch-action: none; }
#garage-ui .gc-cash, #garage-ui .gc-exit { position: absolute; top: calc(13px + var(--safe-top, 0px)); transition: opacity .3s; }
#garage-ui .gc-cash { right: calc(26px + var(--safe-right, 0px)); color: #fff; font-weight: 900; font-size: 34px; line-height: 41px;
  text-shadow: 0 2px 2px rgba(0, 0, 0, 0.25); pointer-events: none; }
#garage-ui .gc-cash.hit { color: #ff8a78; }
#garage-ui .gc-exit { left: calc(20px + var(--safe-left, 0px)); height: 44px; padding: 0 20px; border-radius: 9px; background: ${COLORS.paper};
  color: ${COLORS.ink}; font-size: 18px; font-weight: 700; }
#garage-ui .gc-hand { position: absolute; left: 50%; bottom: 0; width: 0; height: 0; transition: translate .5s cubic-bezier(.2,1,.3,1); }
#garage-ui.away .gc-hand { translate: 0 260px; transition: translate .28s ease-in; }
#garage-ui.away .gc-cash, #garage-ui.away .gc-exit { opacity: 0; }
#garage-ui .gc-card { position: absolute; left: ${-CARD.w / 2}px; bottom: 0; width: ${CARD.w}px; height: ${CARD.h}px; transform-origin: 50% 100%; will-change: transform; }
#garage-ui .gc-body { position: relative; width: 100%; height: 100%; box-sizing: border-box; padding: 6px;
  border-radius: 13px; background: ${COLORS.paper}; box-shadow: 0 3px 0 rgba(10, 21, 38, .4), 0 0 0 1px rgba(10, 21, 38, .25);
  display: flex; flex-direction: column; align-items: center; text-align: center; }
#garage-ui .gc-back { position: absolute; inset: 0; box-sizing: border-box; border: 6px solid ${COLORS.paper}; border-radius: 13px; opacity: 0; pointer-events: none;
  background: repeating-conic-gradient(${COLORS.ink} 0 25%, ${COLORS.taxi} 0 50%) 50% 50% / 32px 32px; }
#garage-ui .gc-back::after { content: '?'; position: absolute; left: 50%; top: 50%; width: 76px; height: 76px; margin: -38px 0 0 -38px; border-radius: 50%;
  background: ${COLORS.paper}; color: ${COLORS.ink}; font-size: 52px; line-height: 76px; font-weight: 700; }
#garage-ui .gc-card.down .gc-back { opacity: 1; pointer-events: auto; }
#garage-ui .gc-card.flip .gc-body { animation: gc-flip .34s ease-in-out; }
#garage-ui .gc-card.flip .gc-back { animation: gc-gone .34s step-end; }
@keyframes gc-flip { 50% { transform: perspective(600px) rotateY(90deg); } }
@keyframes gc-gone { 0% { opacity: 1; } 50% { opacity: 0; } }
#garage-ui .gc-art { position: relative; width: 100%; height: 86px; flex: none; border-radius: 8px; }
#garage-ui .gc-art img { position: absolute; left: 50%; top: 50%; width: 92px; height: 92px; margin: -46px 0 0 -46px; pointer-events: none; }
#garage-ui .gc-name { margin-top: 4px; font-size: 16px; line-height: 19px; font-weight: 700; letter-spacing: -.3px; white-space: nowrap; }
#garage-ui .gc-does { font-size: 11px; line-height: 13px; font-weight: 500; color: ${COLORS.soft}; height: 26px; display: flex; align-items: center; text-wrap: balance; }
#garage-ui .gc-does.warn { color: ${COLORS.redInk}; font-weight: 700; }
#garage-ui .gc-buy { width: 100%; height: 38px; margin-top: auto; border-radius: 8px; font-size: 17px; font-weight: 700; background: none; color: ${COLORS.ink}; }
#garage-ui .gc-card:not(.mid) .gc-buy { font-size: 25px; pointer-events: none; outline: 0; }
#garage-ui .gc-card:not(.mid) .gc-name { font-size: 18px; }
#garage-ui .gc-card:not(.mid) .gc-does { display: none; }
#garage-ui .gc-card.mid .gc-buy { background: ${COLORS.red}; color: #fff; }
#garage-ui .gc-card.no .gc-buy { color: ${COLORS.redInk}; }
#garage-ui .gc-card.mid.no .gc-buy, #garage-ui .gc-card.mid.done .gc-buy { background: ${COLORS.off}; color: ${COLORS.offInk}; }
#garage-ui .gc-card.mid .gc-buy:active { filter: brightness(.88); }
#garage-ui .gc-card.done:not(.mid) .gc-art { filter: saturate(.35); }
#garage-ui .gc-stamp { position: absolute; left: 50%; top: 32px; width: 112px; margin-left: -56px; box-sizing: border-box; padding: 5px 0; border: 5px solid ${COLORS.red};
  background: ${COLORS.paper}; color: ${COLORS.red}; font-size: 30px; line-height: 1; font-weight: 700; letter-spacing: 2px; transform: rotate(-9deg); animation: gc-slam .2s ease-out; }
#garage-ui .gc-stamp[hidden] { display: none; }
@keyframes gc-slam { from { transform: rotate(-9deg) scale(2.2); opacity: 0; } }
#garage-ui .gc-shake { animation: gc-shake .32s ease-out; }
@keyframes gc-shake { 20% { transform: translateX(6px); } 45% { transform: translateX(-5px); } 70% { transform: translateX(3px); } }
#garage-ui .gc-tumble { animation: gc-tumble .5s cubic-bezier(.2,.9,.3,1); }
@keyframes gc-tumble { from { transform: rotate(-360deg) scale(.6); } }
@media (prefers-reduced-motion: reduce) { #garage-ui *, #garage-ui { animation: none !important; transition: none !important; } }
body.in-garage > :not(#garage-ui, canvas, #wipe, script, style) { visibility: hidden; }
`;

/** How far out from the middle the card `d` places along sits: side by side, never over each other's names. */
function handAt(d) {
  const first = CARD.w * (0.5 + CARD.side / 2) + 8;
  const rest = CARD.w * CARD.side + 8;
  const a = Math.abs(d);
  return Math.sign(d) * (a < 1 ? a * first : first + (a - 1) * rest);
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
    <button type="button" class="gc-exit">Exit</button>
    <div class="gc-cash" role="status"></div>
    <div class="gc-hand" role="group" aria-label="Upgrades"></div>`;
  document.body.append(root);
  const hand = root.querySelector('.gc-hand');
  const cash = root.querySelector('.gc-cash');
  root.querySelector('.gc-exit').addEventListener('click', onExit);

  let cards = [];        // `{ id, el, row }`, left to right
  let at = 0;            // where the hand is, in cards: the middle one is `Math.round(at)`
  let to = 0;            // where it is going
  let asked = null;      // the id the taxi was last told to try on
  let changed = 0;       // when the middle one last changed
  let k = 1;
  let edge = 10;
  let last = 0;
  let open = false;
  let counting = 0;
  let dealt = [];        // the parts on offer, and which of them have been turned over
  const seen = new Set();
  let paidNow = false;
  const middle = () => Math.max(0, Math.min(cards.length - 1, Math.round(at)));
  const go = (i) => { to = Math.max(0, Math.min(cards.length - 1, i)); };

  function build(ids) {
    hand.replaceChildren();
    cards = ids.map((id) => {
      const el = document.createElement('div');
      el.className = 'gc-card';
      const kind = partOf(id)?.kind ?? id;
      const down = kind !== id && !seen.has(id);
      el.classList.toggle('down', down);
      el.innerHTML = `<div class="gc-body"><div class="gc-art" style="background:${COLORS[kind]}"><img alt="" src="${picture(id)}"><div class="gc-stamp" hidden>PAID</div></div>
        <div class="gc-name"></div><div class="gc-does"></div><button type="button" class="gc-buy"></button><div class="gc-back"></div></div>`;
      hand.append(el);
      return { id, el, down, row: null };
    });
  }

  /** Every card where the hand has it. */
  function lay() {
    const mid = middle();
    cards.forEach(({ el }, i) => {
      const d = i - at;
      const a = Math.min(1, Math.abs(d));
      const s = k * (1 + (CARD.side - 1) * a);
      el.style.transform = `translate(${handAt(d) * k}px, ${-edge}px) scale(${s})`;
      el.style.zIndex = String(20 - Math.round(Math.abs(d) * 2));
      el.classList.toggle('mid', i === mid);
    });
  }
  function words() {
    const mid = middle();
    cards.forEach(({ el, row, id, down }, i) => {
      if (!row) return;
      const { name, does, price, sold, warn, have } = row;
      const short = price !== null && price > have;
      const line = el.querySelector('.gc-does');
      line.textContent = warn ?? does.join(' ');
      line.classList.toggle('warn', Boolean(warn));
      el.querySelector('.gc-name').textContent = name;
      el.classList.toggle('no', short);
      el.classList.toggle('done', price === null || sold);
      const b = el.querySelector('.gc-buy');
      const done = id === DICE ? 'Sold out' : id === REPAIR_ID ? 'No damage' : 'On your taxi';
      b.textContent = price === null || sold ? (i === mid ? done : '✓')
        : i !== mid ? usd(price) : short ? `${usd(price - have)} short` : `${id === DICE ? 'Roll' : id === REPAIR_ID ? 'Repair' : 'Buy'}  ${usd(price)}`;
      b.tabIndex = i === mid ? 0 : -1;
      el.setAttribute('aria-label', down ? 'A card face down' : `${name}, ${price === null ? done : usd(price)}. ${line.textContent}`);
    });
  }
  /** Turn a card over. */
  function turn(card) {
    if (!card.down) return;
    card.down = false;
    seen.add(card.id);
    card.el.classList.remove('down');
    card.el.classList.add('flip');
    words();
  }
  function buy() {
    const card = cards[middle()];
    if (!card?.row || card.down || paidNow || card.row.price === null || card.row.sold) return;
    if (card.row.price > card.row.have) { shake(); return; }
    if (card.id === DICE) { onRoll(); return; }
    ask(card.id);
    onPay();
  }
  function shake() {
    const b = cards[middle()].el.querySelector('.gc-buy');
    b.classList.remove('gc-shake');
    void b.offsetWidth;
    b.classList.add('gc-shake');
  }
  function ask(id) {
    if (asked === id) return;
    asked = id;
    const row = cards.find((c) => c.id === id)?.row;
    onPick(id === DICE || !row || row.price === null || row.sold ? null : id);
  }

  // One finger: on the cards it moves the hand, anywhere else it turns the lift.
  let drag = null;
  root.addEventListener('pointerdown', (e) => {
    if (drag || e.target.closest('.gc-exit')) return;
    const cardsTop = root.clientHeight - (CARD.h + 14) * k - edge;
    drag = { id: e.pointerId, x: e.clientX, from: e.clientX, at, hand: e.clientY > cardsTop, moved: false, v: 0, t: e.timeStamp, el: e.target };
    root.setPointerCapture(e.pointerId);
    if (!drag.hand) onDrag(0, true);
  });
  root.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const step = e.clientX - drag.x;
    drag.x = e.clientX;
    if (Math.abs(e.clientX - drag.from) > SLOP) drag.moved = true;
    if (!drag.hand) { onDrag(step, true); return; }
    if (!drag.moved) return;
    const dt = Math.max(1, e.timeStamp - drag.t);
    drag.t = e.timeStamp;
    drag.v = drag.v * 0.6 + (step / dt) * 0.4;
    // A card per card's width of finger, and a little give past either end.
    const want = drag.at - (e.clientX - drag.from) / (74 * k);
    const end = cards.length - 1;
    at = want < 0 ? want * 0.25 : want > end ? end + (want - end) * 0.25 : want;
    to = Math.max(0, Math.min(end, Math.round(at)));
  });
  const drop = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const { hand: onCards, moved, v, el } = drag;
    const still = e.timeStamp - drag.t > 80;
    drag = null;
    if (!onCards) { onDrag(0, false); return; }
    if (moved) { go(Math.round(at - (still ? 0 : Math.max(-2, Math.min(2, (v * 90) / (74 * k)))))); return; }
    if (e.type === 'pointercancel') return;
    const i = cards.findIndex((c) => c.el.contains(el));
    if (i < 0) return;
    if (i !== middle()) go(i);
    else if (el.closest('.gc-buy')) buy();
  };
  root.addEventListener('pointerup', drop);
  root.addEventListener('pointercancel', drop);
  // The buy button answers a finger through `drop`; this is a keyboard's or a screen reader's press.
  hand.addEventListener('click', (e) => { if (e.detail === 0 && e.target.closest('.gc-card.mid .gc-buy')) buy(); });
  let wheel = 0;
  root.addEventListener('wheel', (e) => {
    wheel += Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    if (Math.abs(wheel) > 60) { go(Math.round(to) + Math.sign(wheel)); wheel = 0; }
  }, { passive: true });

  // Nothing typed in here is for the game underneath.
  const keys = (e) => {
    if (!open) return;
    e.stopPropagation();
    if (e.type !== 'keydown') return;
    if (e.key === 'Escape') onExit();
    else if (e.key === 'ArrowLeft') go(Math.round(to) - 1);
    else if (e.key === 'ArrowRight') go(Math.round(to) + 1);
    else if (e.key === 'Enter' && !e.repeat) { e.preventDefault(); if (document.activeElement?.classList.contains('gc-exit')) onExit(); else buy(); }
  };
  for (const type of ['keydown', 'keyup']) window.addEventListener(type, keys, { capture: true });

  const held = {};
  function pad() {
    const p = [...(navigator.getGamepads?.() ?? [])].find((g) => g?.connected && g.mapping === 'standard');
    if (!p) return;
    const fresh = (name, down) => { const hit = down && !held[name]; held[name] = down; return hit; };
    const x = p.axes[0] ?? 0;
    const step = fresh('right', p.buttons[15]?.pressed || x > 0.6) - fresh('left', p.buttons[14]?.pressed || x < -0.6);
    if (step) go(Math.round(to) + step);
    if (fresh('a', p.buttons[0]?.pressed)) buy();
    if (fresh('b', p.buttons[1]?.pressed)) onExit();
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
      const was = middle();
      if (!drag?.moved || !drag.hand) at += (to - at) * (1 - Math.exp(-dt * 15));
      if (Math.abs(to - at) < 0.002 && !drag) at = to;
      if (middle() !== was) { changed = now; words(); }
      lay();
      if (root.classList.contains('away')) return;
      if (!paidNow && cards.length && now - changed > SETTLE) {
        turn(cards[middle()]);
        ask(cards[middle()].id);
      }
      pad();
    },
    open(isOpen) {
      open = isOpen;
      root.hidden = !isOpen;
      document.body.classList.toggle('in-garage', isOpen);
      if (!isOpen) return;
      cancelAnimationFrame(counting);
      cash.classList.remove('hit');
      cards = [];
      asked = null;
      drag = null;
    },
    away(gone) { root.classList.toggle('away', gone); },
    /** The room the cards leave the taxi, `{ x, y, w, h }`: all of the width, and down to a little behind them. */
    place(w, h, safe) {
      k = Math.min(1.5, Math.max(0.8, w > h ? h / 393 : Math.min(1.25, w / 330)));
      edge = 8 + Math.max(0, safe.bottom - 6);
      return { x: 0, y: w > h ? 0 : safe.top + 40, w, h: h - (CARD.h * 0.76) * k - edge - (w > h ? 0 : safe.top + 60) };
    },
    /** As the invoice's: `rows` is the repair and then the parts for sale. */
    draw({ rows, cash: have, roll, paid }) {
      const [fix, ...parts] = rows;
      const order = [fix, ...parts];
      const ids = [...order.map((r) => r.id), DICE];
      if (ids.join() !== cards.map((c) => c.id).join()) {
        const fresh = !cards.length;
        // Coming back to the same offer, less what was bought, finds it as it was left; a new one is face down.
        if (!parts.every((r) => dealt.includes(r.id))) seen.clear();
        dealt = parts.map((r) => r.id);
        build(ids);
        at = fresh ? 0 : ids.length - 1;
        to = fresh ? 0 : 1;
        asked = null;
        changed = performance.now();
      }
      const dice = { id: DICE, name: 'Roll again', does: [roll === null ? "That's all we've got" : 'Four other parts'], price: roll, sold: false, warn: null };
      cards.forEach((c, i) => { c.row = { ...(order[i] ?? dice), have }; });
      const bought = paid && !paidNow;
      const done = !paid && paidNow;
      paidNow = paid;
      words();
      const mid = cards[middle()];
      if (bought) mid.el.querySelector('.gc-stamp').hidden = false;
      else if (!paid) for (const c of cards) c.el.querySelector('.gc-stamp').hidden = true;
      if (done) asked = mid.id;
      cash.textContent = usd(have);
      lay();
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
    roll() { for (const c of cards) c.el.querySelector('img').classList.add('gc-tumble'); },
    shakeTotal: shake,
    shakeDice: shake,
  };
}
