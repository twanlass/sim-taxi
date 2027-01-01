import { REPAIR_ID, partOf, partPrice, repairPrice, replaces, wearsOut } from './upgrades.js';

/**
 * The garage's invoice: the whole menu, as flat cut paper over the room (game/garageroom.js), and the
 * cash it is paid out of. Plain page elements, so every line is a real button with real text.
 *
 * It was a photograph of a greasy sheet with handwriting on it, and Tyler found that "too realistic
 * looking" beside the game (2026-12-24). Of the four flat styles drawn for it this is the paper one:
 * two paper colours, one ink, and the pen's red for what has been picked.
 *
 * This only draws and reports taps. What a tick means, and what is owned, is the room's.
 */

const COLORS = {
  paper: '#f3e4bd', rule: '#d9c691', ink: '#1d2f57', soft: '#3b4f7c', head: '#2456b8',
  pick: '#ffd65a', pickInk: '#14203c', red: '#d92d20', redInk: '#b3200f', dice: '#e6d3a2',
  off: '#d3c193', offInk: '#5a4d2a', shade: 'rgba(10, 21, 38, 0.45)',
};
/** Laid out at this size and scaled to the screen. */
const PAPER = { w: 330, h: 358 };
const TEETH = 14;
const ZIGZAG = `polygon(0 0,100% 0,100% calc(100% - 9px),${Array.from({ length: TEETH }, (_, i) =>
  `${(100 - ((i + 0.5) * 100) / TEETH).toFixed(2)}% 100%,${(100 - ((i + 1) * 100) / TEETH).toFixed(2)}% calc(100% - 9px)`).join(',')})`;
const ROWS = 5;

const CSS = `
#garage-ui { position: fixed; left: 0; top: 0; width: 100vw; height: 100vh; z-index: 4000; touch-action: none;
  font-family: var(--game-font, 'Space Grotesk', sans-serif); color: ${COLORS.ink}; cursor: grab; }
#garage-ui[hidden] { display: none; }
#garage-ui button { font: inherit; color: inherit; border: 0; border-radius: 0; margin: 0; cursor: pointer; touch-action: manipulation; }
#garage-ui button:disabled { cursor: default; }
#garage-ui .gb-cash { position: absolute; right: calc(26px + var(--safe-right, 0px)); top: calc(13px + var(--safe-top, 0px));
  color: #fff; font-weight: 900; font-size: 34px; line-height: 41px; text-shadow: 0 2px 2px rgba(0, 0, 0, 0.25); pointer-events: none; transition: opacity .3s; }
#garage-ui .gb-cash.hit { color: #ff8a78; }
#garage-ui .gb-seat { position: absolute; width: ${PAPER.w}px; height: ${PAPER.h}px; transform-origin: 0 0; transition: translate .5s cubic-bezier(.2,1,.3,1); pointer-events: none; }
#garage-ui.away .gb-seat { translate: -130% 0; transition-duration: .28s; transition-timing-function: ease-in; }
#garage-ui.tall.away .gb-seat { translate: 0 130%; }
#garage-ui.away .gb-cash { opacity: 0; }
#garage-ui .gb-tilt { position: absolute; inset: 0; transform: rotate(-1deg); }
#garage-ui .gb-shade { position: absolute; inset: 7px -7px -7px 7px; background: ${COLORS.shade}; clip-path: ${ZIGZAG}; }
#garage-ui .gb-paper { position: absolute; inset: 0; background: ${COLORS.paper}; clip-path: ${ZIGZAG}; pointer-events: auto; cursor: default; }
#garage-ui .gb-head { display: flex; align-items: center; gap: 10px; height: 46px; padding: 0 14px; background: ${COLORS.head}; color: #fff; font-weight: 700; }
#garage-ui .gb-head b { flex: 1; font-size: 19px; letter-spacing: -.3px; }
#garage-ui .gb-head span { font-size: 14px; }
#garage-ui .gb-row { display: flex; align-items: center; gap: 8px; width: 100%; height: 37px; box-sizing: border-box; padding: 0 14px; background: none;
  border-bottom: 2px solid ${COLORS.rule}; text-align: left; white-space: nowrap; color: ${COLORS.ink}; }
#garage-ui .gb-row.on { background: ${COLORS.pick}; color: ${COLORS.pickInk}; }
#garage-ui .gb-box { flex: none; position: relative; width: 22px; height: 22px; box-sizing: border-box; border: 3px solid ${COLORS.ink}; }
#garage-ui .gb-box svg { position: absolute; left: -6px; top: -14px; opacity: 0; }
#garage-ui .gb-row.on .gb-box svg, #garage-ui .gb-row.sold .gb-box svg { opacity: 1; }
#garage-ui .gb-row.on .gb-box path { stroke-dasharray: 48; animation: gb-tick .2s ease-out; }
@keyframes gb-tick { from { stroke-dashoffset: 48; } to { stroke-dashoffset: 0; } }
#garage-ui .gb-name { flex: 1; font-size: 18px; font-weight: 700; letter-spacing: -.3px; }
#garage-ui .gb-does { flex: none; width: 85px; font-size: 12px; line-height: 1.1; font-weight: 500; color: ${COLORS.soft}; }
#garage-ui .gb-row.on .gb-does { color: ${COLORS.pickInk}; }
#garage-ui .gb-does .warn { color: ${COLORS.redInk}; font-weight: 700; }
#garage-ui .gb-price { flex: none; width: 43px; text-align: right; font-size: 18px; font-weight: 700; }
#garage-ui .gb-row.sold .gb-price { color: ${COLORS.redInk}; }
#garage-ui .gb-dice { display: flex; align-items: center; gap: 10px; width: 100%; height: 40px; padding: 0 14px; background: ${COLORS.dice};
  color: ${COLORS.redInk}; font-size: 17px; font-weight: 700; text-align: left; }
#garage-ui .gb-dice svg { flex: none; transition: transform .6s cubic-bezier(.2,.9,.3,1); }
#garage-ui .gb-dice:disabled { color: ${COLORS.offInk}; }
#garage-ui .gb-dice span:first-of-type { flex: 1; }
#garage-ui .gb-total { display: flex; justify-content: space-between; align-items: center; height: 36px; margin: 0 14px; font-weight: 700; font-size: 15px; }
#garage-ui .gb-total.short { color: ${COLORS.redInk}; }
#garage-ui .gb-total b { font-size: 25px; }
#garage-ui .gb-end { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin: 0 14px; }
#garage-ui .gb-end button { height: 44px; font-size: 19px; font-weight: 700; }
#garage-ui .gb-pay { background: ${COLORS.red}; color: #fff; }
#garage-ui .gb-pay.off { background: ${COLORS.off}; color: ${COLORS.offInk}; }
#garage-ui .gb-exit { background: none; box-shadow: inset 0 0 0 3px ${COLORS.ink}; }
#garage-ui .gb-row:active:enabled, #garage-ui .gb-dice:active:enabled, #garage-ui .gb-exit:active { filter: brightness(.94); }
#garage-ui .gb-pay:active:enabled { filter: brightness(.88); }
@media (hover: hover) { #garage-ui .gb-row:hover:enabled:not(.on) { background: ${COLORS.dice}; } }
#garage-ui button:focus-visible, #garage-ui.pad button:focus { outline: 3px solid #3a6fe0; outline-offset: -3px; }
#garage-ui .gb-stamp { position: absolute; left: 50%; top: 116px; width: 190px; margin-left: -95px; box-sizing: border-box; padding: 8px 0; border: 6px solid ${COLORS.red};
  background: ${COLORS.paper}; color: ${COLORS.red}; font-size: 48px; line-height: 1; font-weight: 700; letter-spacing: 3px; text-align: center; transform: rotate(-9deg); pointer-events: none; }
#garage-ui .gb-stamp[hidden] { display: none; }
#garage-ui .gb-stamp { animation: gb-slam .2s ease-out; }
@keyframes gb-slam { from { transform: rotate(-9deg) scale(2.2); opacity: 0; } }
#garage-ui .gb-shake { animation: gb-shake .32s ease-out; }
@keyframes gb-shake { 20% { transform: translateX(7px); } 45% { transform: translateX(-6px); } 70% { transform: translateX(4px); } }
@media (prefers-reduced-motion: reduce) { #garage-ui *, #garage-ui { animation: none !important; transition: none !important; } }
body.in-garage > :not(#garage-ui, canvas, #wipe, script, style) { visibility: hidden; }
`;

const TAXI = '<svg aria-hidden="true" width="40" height="25" viewBox="0 0 40 25"><path d="M16 0h8v3h-8zM1 20v-8l8-2 4-7h13l5 7 8 2v8z" fill="#fff"/><path d="M12 10l3-5h4v5zM21 10V5h4l3 5z" fill="#2456b8"/><circle cx="10" cy="20" r="5" fill="#fff" stroke="#2456b8" stroke-width="1.5"/><circle cx="30" cy="20" r="5" fill="#fff" stroke="#2456b8" stroke-width="1.5"/></svg>';
const TICK = `<svg aria-hidden="true" width="34" height="34" viewBox="0 0 34 34"><path d="M4 19l8 9L30 4" fill="none" stroke="${COLORS.red}" stroke-width="6.5"/></svg>`;
const DIE = `<svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24"><rect width="24" height="24" rx="4" fill="${COLORS.red}"/>${[[6.5, 6.5], [17.5, 6.5], [12, 12], [6.5, 17.5], [17.5, 17.5]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="2.3" fill="#fff"/>`).join('')}</svg>`;

export const usd = (n) => `$${n.toLocaleString('en-US')}`;

/** What the repair says of a taxi with nothing wrong. */
export const WHOLE = 'Not a scratch on it';

/**
 * The invoice's lines, worked out from the visit: what the native app draws too (Game/GarageRoom.swift).
 * `on` is the id that is ticked, `sold` the ids paid for on this visit, `flat` a price for everything.
 */
export function billRows({ offer, own, health, on = null, sold = [], flat = null }) {
  return [REPAIR_ID, ...offer.ids].map((id) => {
    const part = id === REPAIR_ID ? null : partOf(id);
    const list = part ? partPrice(id) : repairPrice(health) || null;
    const has = Boolean(part && own[id]);
    // Won, and kept for now (`keep`, game/upgrades.js).
    const free = Boolean(offer.free?.includes(id));
    const price = has || list === null ? null : free ? 0 : flat ?? list;
    // One that wears out only covers what is there, which comes back (`under`, game/upgrades.js).
    const old = price === null || !part || wearsOut(id) ? null : replaces(own, id);
    return {
      id, price, on: id === on, sold: sold.includes(id),
      name: part ? part.name : 'Repairs',
      does: part ? part.does : [health < 1 ? 'Good as new' : WHOLE],
      about: part ? part.about : 'Knocks out every dent and fills your HP back up.',
      warn: old ? `Replaces ${partOf(old).short}` : null,
      text: sold.includes(id) ? 'Paid' : price === null ? 'OK' : free ? 'Yours' : usd(price),
    };
  });
}

export function createGarageBill({ onPick, onRoll, onPay, onExit, onDrag }) {
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.append(style);
  const root = document.createElement('div');
  root.id = 'garage-ui';
  root.className = 'away';
  root.hidden = true;
  root.innerHTML = `
    <div class="gb-cash" role="status"></div>
    <div class="gb-seat"><div class="gb-tilt">
      <div class="gb-shade"></div>
      <div class="gb-paper" role="group" aria-label="Garage invoice">
        <div class="gb-head">${TAXI}<b>Cloud City Garage</b><span class="gb-no"></span></div>
        ${`<button type="button" class="gb-row" aria-pressed="false"><span class="gb-box">${TICK}</span><span class="gb-name"></span><span class="gb-does"></span><span class="gb-price"></span></button>`.repeat(ROWS)}
        <button type="button" class="gb-dice">${DIE}<span></span><span></span></button>
        <div class="gb-total"><span></span><b></b></div>
        <div class="gb-end"><button type="button" class="gb-pay">Pay</button><button type="button" class="gb-exit">Exit</button></div>
      </div>
      <div class="gb-stamp" hidden>PAID</div>
    </div></div>`;
  document.body.append(root);
  const $ = (s) => root.querySelector(s);
  const seat = $('.gb-seat');
  const rowEls = [...root.querySelectorAll('.gb-row')];
  const dice = $('.gb-dice');
  const total = $('.gb-total');
  const payEl = $('.gb-pay');
  const cash = $('.gb-cash');

  rowEls.forEach((b) => b.addEventListener('click', () => { if (b.dataset.id) onPick(b.dataset.id); }));
  dice.addEventListener('click', onRoll);
  payEl.addEventListener('click', onPay);
  $('.gb-exit').addEventListener('click', onExit);

  // A thumb anywhere off the paper turns the lift.
  let drag = null;
  root.addEventListener('pointerdown', (e) => {
    if (e.target.closest('.gb-paper')) return;
    drag = e.clientX;
    root.setPointerCapture(e.pointerId);
    onDrag(0, true);
  });
  root.addEventListener('pointermove', (e) => {
    if (drag === null) return;
    onDrag(e.clientX - drag, true);
    drag = e.clientX;
  });
  const drop = () => { if (drag !== null) onDrag(0, false); drag = null; };
  root.addEventListener('pointerup', drop);
  root.addEventListener('pointercancel', drop);

  // Nothing typed in here is for the game underneath.
  let open = false;
  const keys = (e) => {
    if (!open) return;
    e.stopPropagation();
    if (e.type === 'keydown' && e.key === 'Escape') onExit();
  };
  for (const type of ['keydown', 'keyup']) window.addEventListener(type, keys, { capture: true });

  let turns = 0;
  const shake = (el) => { el.classList.remove('gb-shake'); void el.offsetWidth; el.classList.add('gb-shake'); };
  const stops = () => [...rowEls, dice, payEl, $('.gb-exit')].filter((b) => !b.disabled);
  const held = {};
  let counting = 0;

  /** A controller: up and down walk the lines, the bottom button presses, the right one leaves. As game/gamepad.js reads one. */
  function readPad() {
    const pad = [...(navigator.getGamepads?.() ?? [])].find((p) => p?.connected && p.mapping === 'standard');
    if (!pad || root.classList.contains('away')) return;
    const fresh = (name, down) => { const hit = down && !held[name]; held[name] = down; return hit; };
    const y = pad.axes[1] ?? 0;
    const step = fresh('down', pad.buttons[13]?.pressed || y > 0.6) - fresh('up', pad.buttons[12]?.pressed || y < -0.6);
    const all = stops();
    const at = all.indexOf(document.activeElement);
    if (step) {
      root.classList.add('pad');
      all[at < 0 ? 0 : (at + step + all.length) % all.length].focus();
    }
    if (fresh('a', pad.buttons[0]?.pressed) && at >= 0) all[at].click();
    if (fresh('b', pad.buttons[1]?.pressed)) onExit();
  }

  return {
    root,
    readPad,
    open(isOpen) {
      open = isOpen;
      root.hidden = !isOpen;
      document.body.classList.toggle('in-garage', isOpen);
      if (isOpen) { cancelAnimationFrame(counting); cash.classList.remove('hit'); }
    },
    away(gone) { root.classList.toggle('away', gone); },
    /** Where the paper goes on a `w` x `h` screen with these insets, and the room it leaves: `{ x, y, w, h }`. */
    place(w, h, safe) {
      const wide = w > h;
      root.classList.toggle('tall', !wide);
      const k = wide ? Math.min((h - 26) / PAPER.h, (w * 0.42) / PAPER.w, 1.7) : Math.min((w - 32) / PAPER.w, (h * 0.46) / PAPER.h);
      const x = wide ? 16 + safe.left : (w - PAPER.w * k) / 2;
      const y = wide ? (h - PAPER.h * k) / 2 - 2 : h - PAPER.h * k - 16 - safe.bottom;
      seat.style.transform = `translate(${x}px, ${y}px) scale(${k})`;
      return wide
        ? { x: x + PAPER.w * k, y: 0, w: w - x - PAPER.w * k - safe.right, h }
        : { x: 0, y: safe.top + 40, w, h: y - safe.top - 40 };
    },
    /** `{ rows, no, cash, roll, total, paid }`: see `billRows`; `roll` is null when the dice could turn up nothing. */
    draw({ rows, no, cash: have, roll, total: sum, paid }) {
      $('.gb-no').textContent = `#${String(no).padStart(4, '0')}`;
      rowEls.forEach((b, k) => {
        const r = rows[k];
        b.disabled = !r || paid || r.price === null;
        b.dataset.id = r?.id ?? '';
        b.classList.toggle('on', Boolean(r?.on));
        b.classList.toggle('sold', Boolean(r?.sold));
        b.setAttribute('aria-pressed', String(Boolean(r?.on)));
        const [name, does, price] = b.querySelectorAll('.gb-name, .gb-does, .gb-price');
        name.textContent = r?.name ?? '';
        price.textContent = r?.text ?? '';
        does.replaceChildren();
        // Two lines' room: what it takes off the car matters more than the second half of what it does.
        const lines = r ? (r.warn ? [r.does.length > 1 ? r.warn : r.does[0], ...(r.does.length > 1 ? [] : [r.warn])] : r.does) : [];
        lines.forEach((text, i) => {
          if (i) does.append(document.createElement('br'));
          const s = document.createElement('span');
          s.textContent = text;
          if (text === r.warn) s.className = 'warn';
          does.append(s);
        });
        b.setAttribute('aria-label', r ? `${r.name}, ${r.text}. ${r.does.join(' ')}${r.warn ? `. ${r.warn}` : ''}` : 'Nothing left to sell');
      });
      const [what, much] = dice.querySelectorAll('span');
      dice.disabled = paid || roll === null;
      what.textContent = roll === null ? "That's all we've got" : 'Roll for other parts';
      much.textContent = roll === null ? '' : usd(roll);
      const short = !paid && sum > have;
      total.classList.toggle('short', short);
      total.querySelector('span').textContent = short ? `${usd(sum - have)} short` : 'Total';
      total.querySelector('b').textContent = usd(sum);
      payEl.textContent = paid ? 'Paid' : 'Pay';
      payEl.classList.toggle('off', paid || !sum || short);
      payEl.disabled = paid || !sum;
      $('.gb-stamp').hidden = !paid;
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
    roll() { turns += 1; dice.querySelector('svg').style.transform = `rotate(${turns * 360}deg)`; },
    shakeTotal: () => shake(total),
    shakeDice: () => shake(dice),
  };
}
