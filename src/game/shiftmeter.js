/**
 * `?shiftpaper=classic` now: by default the time and the count are a scrap of the newspaper (game/shiftpaper.js),
 * which has its moods and its clock from here.
 *
 * The shift meter: the seconds left as a plain number, and beside it how many of the shift's fares are
 * made, as one strip of taxi checkers with a tick between fares. Top centre, in `#shift-bar`.
 *
 * Tyler, 2026-12-26, off a round of mockups: "it can just be a simple number or something that'll
 * transform into the clock", and "just be a checker bar with little tick marks on it rather than little
 * chunks". It took over from the notched bar with a mini taxi under a "Shift 3 · 1:24" label
 * (game/shiftbar.js, `?shiftclock=classic`). A head per fare was tried and dropped: a group of three
 * riders is one fare, and three heads would say three.
 *
 * With the quota not in yet, the number goes red and beats from `WARN_SECS` out, because the alarm is too
 * late to act on: ten seconds is under one drop-off's drive. With the quota in it goes green. At ten, either
 * way, it shakes loose and turns into the 3D alarm clock (game/shiftclock.js); red, on the clock and on the
 * fares still missing, is only for a shift that is short.
 *
 * Off duty, and before the first shift's clock starts, there is no number, so the words stand over the bar.
 *
 * Same calls and class names as `createShiftBar`, so the start screen (game/shiftstart.js) flies either.
 * Colours are PALETTE's; layout is `.is-meter` in index.html.
 */
import { PALETTE } from '../palette.js';
import { eventWords } from './shiftbar.js';
import { ALARM_SECS, createShiftClock } from './shiftclock.js';

/** When a shift still short of its quota warns. About one drop-off's drive at Loco. */
export const WARN_SECS = 20;
/** How long the number shakes before the clock bursts out of it. */
export const LOOSEN_SECS = 0.45;
/** The strip in px (index.html's), and the checkers' size before they are fitted between the ticks. */
const TRACK_W = 164;
const SQUARE = 8;

const mmss = (secs) => `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;

/** A checker's width: whole pairs between two ticks, so every fare's stretch of the strip looks the same. */
export function checkerWidth(quota) {
  const fare = TRACK_W / Math.max(1, quota);
  return fare / (2 * Math.max(1, Math.round(fare / SQUARE / 2)));
}

/** What the timer is showing: 'made', 'calm', 'warn' or 'alarm'. `left` null is no timer. */
export function timerMood(left, done, quota) {
  if (left === null) return 'none';
  if (done >= quota) return 'made';
  return left <= ALARM_SECS ? 'alarm' : left <= WARN_SECS ? 'warn' : 'calm';
}

/** Whether the 3D clock stands in for the number: every shift's last seconds, quota in or not. */
export const clockUp = (left) => left !== null && left <= ALARM_SECS;

/** How far the number has shaken loose, 0 to 1, in the moment before the clock takes its place. */
export const looseness = (left) => (left === null || clockUp(left) ? 0 : Math.max(0, 1 - (left - ALARM_SECS) / LOOSEN_SECS));

export function createShiftMeter(el) {
  el.replaceChildren();
  el.classList.add('is-meter');
  const add = (className, parent = el) => {
    const node = document.createElement('span');
    node.className = className;
    parent.append(node);
    return node;
  };
  const label = add('shift-bar-label');
  const number = add('shift-bar-number', label);
  const track = add('shift-bar-track');
  const rest = add('shift-bar-rest', track);
  const fill = add('shift-bar-fill', track);
  const notches = add('shift-bar-notches', track);
  const extra = add('shift-bar-extra');
  for (const [name, value] of Object.entries({
    ink: PALETTE.shiftMeterInk, on: PALETTE.shiftMeterOn, made: PALETTE.shiftMeterMade,
    off: PALETTE.shiftMeterOff, 'off-dark': PALETTE.shiftMeterOffDark,
    late: PALETTE.shiftMeterLate, 'late-dark': PALETTE.shiftMeterLateDark, tick: PALETTE.shiftMeterTick,
  })) el.style.setProperty(`--meter-${name}`, value);
  const still = window.matchMedia?.('(prefers-reduced-motion: reduce)');

  let clock = null;
  let ringing = false;
  let buzzedAt = 0;
  let shownQuota = -1;
  let shownDone = -1;
  let shownText = '';
  let shownMood = '';

  /** A knock of the number: bigger on the tick, and settling. */
  const knock = (scale, ms) => {
    if (!still?.matches) number.animate?.([{ scale: `${scale}` }, { scale: '1' }], { duration: ms, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
  };

  function layNotches(quota) {
    notches.replaceChildren();
    for (let i = 1; i < quota; i++) add('shift-bar-notch', notches).style.left = `${(100 * i) / quota}%`;
    el.style.setProperty('--square', `${checkerWidth(quota)}px`);
  }

  function ring(left, made) {
    if (!ringing) {
      ringing = true;
      buzzedAt = 0;
      clock ??= createShiftClock();
      label.append(clock.canvas);
    }
    if (left > 0) buzzedAt = 0;
    else buzzedAt ||= performance.now();
    clock.draw(left, buzzedAt ? (performance.now() - buzzedAt) / 1000 : 0, made);
  }
  function hush() {
    if (!ringing) return;
    ringing = false;
    clock.canvas.remove();
  }

  return {
    /**
     * As `createShiftBar`'s, plus `left`: a timed shift's seconds to go with their fraction, which is
     * what the clock moves on. `clock` is the same rounded up, or null for none.
     */
    set({ shift, done, quota, breakSecs = 0, clock: secs = null, left = secs, event = null, eventClock = null }) {
      const off = breakSecs > 0;
      const mood = off ? 'none' : timerMood(left, done, quota);
      const up = !off && clockUp(left);
      const words = off && event ? eventWords(event, eventClock) : off ? `Off duty · ${breakSecs}` : secs === null ? `Shift ${shift}` : '';
      const text = words || mmss(secs);
      // The picture is made well before the clock is due, so it is there when it is wanted.
      if (!off && left !== null && left <= WARN_SECS) clock ??= createShiftClock();
      if (mood !== shownMood) {
        for (const m of ['made', 'warn', 'alarm']) el.classList.toggle(`is-${m}`, mood === m);
        el.classList.toggle('is-words', !!words);
        shownMood = mood;
      }
      el.classList.toggle('is-clock', up);
      el.classList.toggle('is-break', off);
      if (text !== shownText) {
        shownText = text;
        number.textContent = text;
        if (mood === 'warn') knock(1.16, 450);
      }
      const loose = off || still?.matches ? 0 : looseness(left);
      number.style.transform = loose
        ? `translateX(${loose * 2.5 * Math.sin(left * 90)}px) rotate(${loose * 9 * Math.sin(left * 70)}deg) scale(${1 + 0.7 * loose * loose})` : '';
      if (up) ring(left, mood === 'made'); else hush();
      extra.textContent = !off && done > quota ? `+${done - quota}` : '';
      el.setAttribute('aria-label', off
        ? `Off duty: shift ${shift} in ${breakSecs} seconds`
        : `Shift ${shift}: ${done} of ${quota} fares`);
      if (quota === shownQuota && done === shownDone) return;
      // A fresh strip (new shift, or the first draw) snaps to its start; a drop-off slides on to the next tick.
      const fresh = quota !== shownQuota || done < shownDone;
      if (quota !== shownQuota) layNotches(quota);
      el.classList.toggle('is-snap', fresh);
      fill.style.width = `${(100 * Math.min(done, quota)) / Math.max(1, quota)}%`;
      if (fresh) { void el.offsetWidth; el.classList.remove('is-snap'); }
      shownQuota = quota;
      shownDone = done;
    },
    reset() {
      hush();
      shownQuota = -1;
      shownDone = -1;
      shownText = '';
      shownMood = '';
    },
  };
}
