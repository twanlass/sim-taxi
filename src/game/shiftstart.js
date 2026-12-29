/**
 * The start of a timed shift: the game fades to black and stops, says how many fares the shift needs
 * and how long there is, with the shift bar big underneath. Then the bar shrinks up into its place at
 * the top of the screen as the street comes back under it.
 *
 * Tyler, 2026-12-26: "I think we need a shift start screen as well. Show how many fares needed, time
 * allotted, preview the meter that shows progress then animate it up into place so there's a
 * connection made." The bookend of game/shiftdone.js, on the same black in the same type, and like it
 * nothing to press. `?shiftstart=classic` is the compact "Shift 3" caption over live play.
 *
 * **The big bar is a second shift bar, laid exactly over the HUD's own** (same module, same CSS class)
 * and carried to the middle by a transform that eases to nothing. So where it lands is wherever the
 * HUD's bar is, upright or sideways, and handing over to the real one moves no pixel. The slot is
 * measured each frame, so a phone turned mid-flight still lands it. What lands on the middle of the screen
 * is the bar's track, wherever in the bar it sits: `makeBar` is either bar (game/shiftmeter.js has the
 * timer beside its track, game/shiftbar.js a label over it).
 *
 * Its notches come in one fare at a time with the count, which is what says a notch *is* a fare. Its
 * label (the timer, or "Shift 3 · 2:00") waits for the flight: over it, the title and the clock already say both.
 *
 * A tap (or Enter/Space) once the numbers have landed goes straight to the flight. In Joystick mode the
 * black lets touches through to the stick and pedals, so the tap is only listened for, never eaten.
 *
 * All of that is `?shiftstrips=classic` now: by default the strips torn from the paper say it
 * (game/shiftstrips.js), over the stopped city, and there is no bar in them to fly.
 *
 * DOM only: main.js stops the sim and the shift's clock with `scale`, and says when to show it.
 */
import { PALETTE } from '../palette.js';
import { createShiftBar } from './shiftbar.js';

/** The beats, in wall-clock ms: down to black, the title landing, the count, reading it, the flight. */
export const START_BEATS = Object.freeze({ down: 300, title: 250, count: 450, read: 1000, fly: 650 });
const BLACK_AT = START_BEATS.down;
const COUNT_AT = BLACK_AT + START_BEATS.title;
const READ_AT = COUNT_AT + START_BEATS.count;
export const FLY_AT = READ_AT + START_BEATS.read;
export const START_MS = FLY_AT + START_BEATS.fly;

const clamp01 = (v) => Math.max(0, Math.min(1, v));
/** The sim's time scale `ms` in: 1, down to a stop by black, and up again as the bar flies. */
export const shiftStartScale = (ms) => (ms < FLY_AT ? clamp01(1 - ms / START_BEATS.down) : clamp01((ms - FLY_AT) / START_BEATS.fly));
/** Notches shown of `quota`, one at a time through the count. */
export const shiftStartCount = (ms, quota) => Math.ceil(quota * clamp01((ms - COUNT_AT) / START_BEATS.count));
/** The words are gone in the flight's first third, so the bar never crosses them. */
export const shiftStartWords = (ms) => 1 - clamp01((ms - FLY_AT) / (START_BEATS.fly * 0.35));
/** How far up the bar has flown: 0 in the middle, 1 in its slot, easing at both ends. */
export const shiftStartFlight = (ms) => {
  const t = clamp01((ms - FLY_AT) / START_BEATS.fly);
  return t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2;
};

const mmss = (secs) => `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;

/** `slot` is the HUD's own bar, hidden while the big one stands in for it. `strips` says it instead, when given. */
export function createShiftStart({ parent = document.body, slot, makeBar = createShiftBar, strips = null }) {
  let card = null;
  let meter = null;
  let since = 0;
  let raf = 0;

  const age = () => performance.now() - since;
  const el = (tag, className, text = '') => {
    const node = document.createElement(tag);
    node.className = className;
    node.textContent = text;
    return node;
  };

  function skip() {
    const ms = age();
    if (card && ms >= READ_AT && ms < FLY_AT) since -= FLY_AT - ms;
  }
  const onKey = (event) => {
    if (!event.repeat && (event.key === 'Enter' || event.key === ' ')) skip();
  };

  function clear() {
    cancelAnimationFrame(raf);
    window.removeEventListener('pointerdown', skip, true);
    window.removeEventListener('keydown', onKey, true);
    card?.remove();
    meter?.remove();
    card = null;
    meter = null;
    slot.style.visibility = '';
  }

  return {
    /** Shift `shift` is on: `quota` fares in `seconds`. `first` is a run's first, `fresh` what it brings (the strips say it). */
    show({ shift, quota, seconds, first = false, fresh = null }) {
      if (strips) { strips.show({ kind: 'next', shift, first, need: quota, seconds, fresh }); return; }
      clear();
      since = performance.now();
      card = el('div', '');
      card.id = 'shift-start';
      card.setAttribute('role', 'status');
      card.setAttribute('aria-label', `Next: Shift ${shift}. ${quota} ${quota === 1 ? 'fare' : 'fares'} needed in ${mmss(seconds)}.`);
      card.style.setProperty('--title-at', `${BLACK_AT}ms`);
      card.style.setProperty('--stats-at', `${COUNT_AT - 120}ms`);
      const stats = el('div', 'shift-done-stats');
      const cell = (value, label) => {
        const box = el('div', 'shift-done-stat');
        const num = el('span', 'shift-done-num', value);
        box.append(num, el('span', 'shift-done-label', label));
        stats.append(box);
        return num;
      };
      const fares = cell('0', quota === 1 ? 'fare needed' : 'fares needed');
      cell(mmss(seconds), 'on the clock');
      // Holds the bar's place in the column; the bar itself is laid over it from outside the card, so
      // the black can lift while the bar stays solid.
      const berth = el('div', 'shift-start-berth');
      const words = el('div', 'shift-start-words');
      words.append(el('div', 'shift-done-title', `Next: Shift ${shift}`), stats);
      card.append(words, berth);
      meter = el('div', 'shift-bar');
      meter.id = 'shift-start-meter';
      meter.setAttribute('aria-hidden', 'true');
      parent.append(card, meter);
      const bar = makeBar(meter);
      bar.set({ shift, done: 0, quota, clock: seconds });
      const label = meter.querySelector('.shift-bar-label');
      const track = meter.querySelector('.shift-bar-track');
      // The notched bar's track is a dark glass, made to sit over the city: on black it is not there. So a
      // lighter one lies over it, and thins out to the HUD's own as the bar flies. The checkers show as they are.
      const lit = el('span', 'shift-bar-fill');
      lit.style.width = '100%';
      lit.style.background = PALETTE.shiftStartTrack;
      if (!meter.classList.contains('is-meter')) track.prepend(lit);
      const notches = [...meter.querySelectorAll('.shift-bar-notch')];
      window.addEventListener('pointerdown', skip, true);
      window.addEventListener('keydown', onKey, true);

      const own = card;
      const step = () => {
        if (card !== own) return;
        const ms = age();
        if (ms >= START_MS) { clear(); return; }
        own.style.background = `rgba(0, 0, 0, ${1 - shiftStartScale(ms)})`;
        words.style.opacity = `${shiftStartWords(ms)}`;
        const n = shiftStartCount(ms, quota);
        fares.textContent = `${n}`;
        notches.forEach((notch, i) => { notch.style.scale = n >= i + 2 ? '1' : '1 0'; });
        slot.style.visibility = ms >= BLACK_AT ? 'hidden' : '';

        // Laid over the HUD's bar, then thrown to the berth by what is left of the flight.
        const home = slot.getBoundingClientRect();
        meter.style.left = `${home.left}px`;
        meter.style.top = `${home.top}px`;
        meter.style.width = `${home.width}px`;
        meter.style.height = `${home.height}px`;
        const at = berth.getBoundingClientRect();
        const away = 1 - shiftStartFlight(ms);
        const k = 1 + (at.width / Math.max(1, track.offsetWidth) - 1) * away;
        // The track lands on the berth's middle, not the bar's: the label over it is not showing yet.
        const drop = track.offsetTop + track.offsetHeight / 2 - home.height / 2;
        const aside = track.offsetLeft + track.offsetWidth / 2 - home.width / 2;
        const dx = at.left + at.width / 2 - (home.left + home.width / 2) - aside * k;
        const dy = at.top + at.height / 2 - (home.top + home.height / 2) - drop * k;
        meter.style.transform = `translate(${dx * away}px, ${dy * away}px) scale(${k})`;
        meter.style.opacity = `${clamp01((ms - COUNT_AT + 120) / 250)}`;
        lit.style.opacity = `${away}`;
        label.style.opacity = `${clamp01(1 - away * 2)}`;
        raf = requestAnimationFrame(step);
      };
      step();
    },
    /** Still being read: up, and not yet on its way off. */
    waiting: () => (strips?.isUp('next') ? strips.waiting() : Boolean(card) && age() < FLY_AT),
    /** The sim's time scale under it; 1 when it is not up. */
    scale: () => (strips?.isUp('next') ? strips.scale() : card ? shiftStartScale(age()) : 1),
    reset() {
      clear();
      if (strips?.isUp('next')) strips.reset();
    },
  };
}
