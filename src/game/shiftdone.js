/**
 * The end of a timed shift: the game fades to black and stops, "Shift complete" comes in with the
 * fares and the money counting up fast, and it fades back to the street. Then a Shop button stands at
 * the bottom centre for the rest of the break.
 *
 * Tyler, 2026-12-26, on the third go: "It needs like a fade to black though to really like pause the
 * game ... shift complete, count up really quickly how much money was earned and fares collected, and
 * then fade back to the game." Before it: a stopped city under a card of stats with buttons on it
 * (one stop too many: "Simpler"), and a title that faded over live play (which never felt like a
 * shift ending). `?shiftdone=classic` is the compact card and no button.
 *
 * The black is `?shiftstrips=classic` now: a shift is news torn out of the paper (game/shiftstrips.js), over
 * the stopped city. This still says when, and has the button.
 *
 * It runs itself, about three seconds, with nothing to press. The sim slows into the black and picks
 * up out of it (`scale`), so nothing happens to a taxi nobody can see. In Joystick mode the black lets
 * touches through to the stick and pedals under it, so a thumb put back down early is already driving
 * when the street returns.
 *
 * **The button answers pointer events rather than `click`**: off duty there is usually a thumb on the
 * stick and another on the gas, and iOS fires no click for a finger that lands while others are down.
 * `click` is kept for a keyboard or a screen reader.
 *
 * DOM only: main.js stops the sim, says when the button may show (`shopOffered`) and does the jump.
 * `#shift-done` in index.html is the black's look. The button is a yellow scrap of the paper (Tyler, 2026-12-28,
 * off the design canvas: `#shop-now.is-paper` in newspaper.css), and `#shop-now` in index.html is its place and
 * the yellow pill it was (`?shopbutton=classic`).
 */

import { PALETTE } from '../palette.js';
import { el as make, loadPressFonts, pressColours, tornSheet } from './newsprint.js';

/** The beats, in wall-clock ms: down to black, the title landing, the count, reading it, back up. */
export const BEATS = Object.freeze({ down: 350, title: 300, count: 650, read: 900, up: 450 });
const BLACK_AT = BEATS.down;
const COUNT_AT = BLACK_AT + BEATS.title;
const UP_AT = COUNT_AT + BEATS.count + BEATS.read;
export const TOTAL_MS = UP_AT + BEATS.up;

/** The Shop scrap, in CSS px, and the tear Tyler was shown on the canvas. ShopButton in the app has the same. */
const SCRAP = Object.freeze({ w: 146, h: 52, seed: 21 });

const clamp01 = (v) => Math.max(0, Math.min(1, v));
/** The sim's time scale `ms` after the buzzer: 1, down to a stop by black, and up again after it. */
export const shiftDoneScale = (ms) => (ms < UP_AT ? clamp01(1 - ms / BEATS.down) : clamp01((ms - UP_AT) / BEATS.up));
/** How much of the count is on screen: fast, then settling onto the number. */
export const shiftDoneCount = (ms) => 1 - (1 - clamp01((ms - COUNT_AT) / BEATS.count)) ** 3;

/** `strips`, when given, is what says it (game/shiftstrips.js); without it, the black and its count. */
export function createShiftDone({ parent = document.body, onShop, strips = null }) {
  let card = null;
  let since = 0;
  let raf = 0;

  const button = document.createElement('button');
  button.id = 'shop-now';
  button.type = 'button';
  if (new URLSearchParams(window.location.search).get('shopbutton') === 'classic') button.textContent = 'Shop';
  else {
    loadPressFonts();
    pressColours(button);
    button.classList.add('is-paper');
    button.append(tornSheet(SCRAP.w, SCRAP.h, PALETTE.pressYellow, SCRAP.seed, true, 0), make('span', '', 'Shop'));
  }
  button.hidden = true;
  parent.append(button);

  let finger = null;
  button.addEventListener('touchstart', (event) => {
    if (event.cancelable) event.preventDefault();
  }, { passive: false });
  button.addEventListener('pointerdown', (event) => {
    event.stopPropagation();
    finger = event.pointerId;
    button.classList.add('is-held');
  });
  const lift = (event, press) => {
    if (event.pointerId !== finger) return;
    finger = null;
    button.classList.remove('is-held');
    const r = button.getBoundingClientRect();
    const on = event.clientX >= r.left && event.clientX <= r.right && event.clientY >= r.top && event.clientY <= r.bottom;
    if (press && on && !button.hidden) onShop();
  };
  button.addEventListener('pointerup', (event) => lift(event, true));
  button.addEventListener('pointercancel', (event) => lift(event, false));
  // `detail` is 0 for a click no pointer made; a finger's or a mouse's was answered on its way up.
  button.addEventListener('click', (event) => { if (event.detail === 0 && !button.hidden) onShop(); });

  const age = () => performance.now() - since;
  const el = (tag, className, text = '') => {
    const node = document.createElement(tag);
    node.className = className;
    node.textContent = text;
    return node;
  };

  function clear() {
    cancelAnimationFrame(raf);
    card?.remove();
    card = null;
  }

  return {
    /** Shift `shift` is done: `fares` dropped off in it of the `quota` it needed, and `earned` in dollars. */
    show({ shift, quota, fares, earned }) {
      if (strips) { strips.show({ kind: 'done', shift, need: quota, got: fares, earned }); return; }
      clear();
      since = performance.now();
      card = el('div', '');
      card.id = 'shift-done';
      card.setAttribute('role', 'status');
      card.setAttribute('aria-label', `Shift complete. ${fares} fares, $${earned} earned.`);
      card.style.setProperty('--title-at', `${BLACK_AT}ms`);
      card.style.setProperty('--stats-at', `${COUNT_AT - 120}ms`);
      const stats = el('div', 'shift-done-stats');
      const row = (label, value, write) => {
        const cell = el('div', 'shift-done-stat');
        const num = el('span', 'shift-done-num', write(0));
        // The finished number holds the width, so nothing shuffles as the digits run.
        num.style.minWidth = `${write(value).length}ch`;
        cell.append(num, el('span', 'shift-done-label', label));
        stats.append(cell);
        return (k) => { num.textContent = write(Math.round(value * k)); };
      };
      const counts = [
        row(fares === 1 ? 'fare' : 'fares', fares, (n) => `${n}`),
        row('earned', earned, (n) => `$${n}`),
      ];
      card.append(el('div', 'shift-done-title', 'Shift complete'), stats);
      parent.append(card);
      const own = card;
      const step = () => {
        if (card !== own) return;
        const ms = age();
        if (ms >= TOTAL_MS) { clear(); return; }
        own.style.opacity = `${1 - shiftDoneScale(ms)}`;
        const k = shiftDoneCount(ms);
        for (const count of counts) count(k);
        raf = requestAnimationFrame(step);
      };
      step();
    },
    /** From the buzzer until the street is back. */
    isUp: () => Boolean(card) || Boolean(strips?.isUp('done')),
    /** The sim's time scale under it; 1 when it is not up. */
    scale: () => (strips?.isUp('done') ? strips.scale() : card ? shiftDoneScale(age()) : 1),
    /** Every frame: may the button be up? It waits for the street to be back. */
    offer(want) {
      const up = want && !card && !strips?.isUp('done');
      if (button.hidden === !up) return;
      button.hidden = !up;
      finger = null;
      button.classList.remove('is-held');
    },
    reset() {
      clear();
      if (strips?.isUp('done')) strips.reset();
      button.hidden = true;
    },
  };
}
