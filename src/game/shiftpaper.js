/**
 * The driving HUD's shift meter as a scrap of the front page: the seconds left and the count of fares, set as a
 * headline under the page's rule. Top centre, in `#shift-bar`. `?shiftpaper=classic` is the number and the
 * checker strip (game/shiftmeter.js).
 *
 * Tyler, 2026-12-28, off three newsprint riffs on the design canvas: "I think i like this take". He cut the
 * words it had beside the count ("HURRY!", "1 SHORT!", "MADE IT!"), so colour says it: the time is boxed in
 * red once a shift still short of its quota is down to `WARN_SECS`, the count goes red under the alarm clock,
 * and boxed in green once the quota is in. Past it the count runs on, 6/5. The clock comes at ten seconds every
 * shift, and nothing about it is red once the quota is in (Tyler, 2026-12-30).
 *
 * One head stands for the count whatever a fare's size (Tyler, 2026-12-28: "Use the person icon for now"). A head
 * per fare is what was ruled out of the strip: a group of three is one fare, and three heads would say three.
 *
 * The moods are the meter's own (`timerMood`), and so is the number shaking loose into the 3D alarm clock.
 * Same calls as `createShiftMeter`. The look is `.is-paper` in src/newspaper.css.
 */
import { createShiftClock } from './shiftclock.js';
import { WARN_SECS, clockUp, looseness, timerMood } from './shiftmeter.js';
import { PALETTE } from '../palette.js';
import { el as make, loadPressFonts, pressColours, svgEl } from './newsprint.js';

const mmss = (secs) => `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;

/** The rider's head and shoulders, as the board has it. The app's is the same (UI/ShiftPaperView.swift). */
const rider = () => svgEl('svg', { class: 'paper-rider', width: 22, height: 26, viewBox: '-11 -13 22 26', 'aria-hidden': 'true' },
  svgEl('circle', { cy: -5, r: 5.4 }), svgEl('path', { d: 'M-9.5 11C-9.5 4-5 1.5 0 1.5S9.5 4 9.5 11Z' }));

/** What an off-duty event counts, in the head's place and its size: each part's path and its palette colour, drawn over one ink
 *  outline of them all. The app's are the same (UI/ShiftPaperView.swift). */
const MARKS = {
  food: [
    ['M-9.5 5.4H9.5V7Q9.5 10 6.5 10H-6.5Q-9.5 10 -9.5 7Z', PALETTE.bunBase],
    ['M-9.5 2H9.5V5.4H-9.5Z', PALETTE.patty],
    ['M-10.5 -1.4H10.5V2H-10.5Z', PALETTE.lettuce],
    ['M-9.5 -1.4C-9.5 -7.6 -5 -10.2 0 -10.2S9.5 -7.6 9.5 -1.4Z', PALETTE.bunTop],
  ],
  present: [
    ['M-5 -6.4C-9.5 -6.4 -8 -11.6 -4.4 -10.8C-2 -10.2 -0.6 -8 0 -6.4C0.6 -8 2 -10.2 4.4 -10.8C8 -11.6 9.5 -6.4 5 -6.4Z', PALETTE.presentRibbon],
    ['M-8.5 -2H8.5V10H-8.5Z', PALETTE.presentWraps[0]],
    ['M-9.8 -6.4H9.8V-2H-9.8Z', PALETTE.presentWraps[0]],
    ['M-2 -6.4H2V10H-2Z', PALETTE.presentRibbon],
  ],
};
const markOf = (kind) => svgEl('svg', { class: 'paper-mark', width: 22, height: 26, viewBox: '-11 -13 22 26', 'aria-hidden': 'true' },
  svgEl('path', { class: 'paper-mark-ink', d: MARKS[kind].map(([d]) => d).join('') }),
  ...MARKS[kind].map(([d, fill]) => svgEl('path', { d, fill })));

export function createShiftPaper(el) {
  el.replaceChildren();
  el.classList.add('is-paper');
  pressColours(el);
  loadPressFonts();
  const page = make('span', 'paper-page');
  const time = make('span', 'paper-time');
  const number = make('span', 'paper-number');
  const words = make('span', 'paper-words');
  const line = make('span', 'paper-line');
  const count = make('span', 'paper-count');
  time.append(number);
  const name = make('span', 'paper-name');
  page.append(words, time, line, name, rider(), count);
  el.append(page);
  const still = window.matchMedia?.('(prefers-reduced-motion: reduce)');

  let mark = null;
  let shownMark = null;
  let clock = null;
  let ringing = false;
  let buzzedAt = 0;
  let shownText = null;
  let shownWords = null;
  let shownCount = null;
  let shownDone = -1;
  let shownMood = '';

  const knock = (node, scale, ms) => {
    if (!still?.matches) node.animate?.([{ scale: `${scale}` }, { scale: '1' }], { duration: ms, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
  };
  function ring(left, made) {
    if (!ringing) {
      ringing = true;
      buzzedAt = 0;
      clock ??= createShiftClock();
      time.append(clock.canvas);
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
     * As `createShiftMeter`'s, plus `timer`: an off-duty event on a clock of its own, `{ name, left, done, goal, mark }`. It
     * has the shift's page: its time first and its own count second, beside a `MARKS` picture of what is counted (Tyler,
     * 2026-12-31: "when you're in an event the timer needs to be about that ... time first (like an active shift) and goal
     * second"), and runs short in red like a shift does. With no `goal` its name stands where the count goes.
     */
    set({ shift, done, quota, breakSecs = 0, clock = null, left: shiftLeft = clock, event = null, timer = null }) {
      const off = breakSecs > 0 && !timer;
      const secs = timer ? Math.ceil(timer.left) : clock;
      const left = timer ? timer.left : shiftLeft;
      const mood = off ? 'none' : timer ? timerMood(left, timer.done ?? 0, timer.goal ?? 1) : timerMood(left, done, quota);
      const up = !off && clockUp(left);
      // Words alone before the first clock, and while an event has none running.
      const say = off ? event ?? 'Next shift in' : secs === null ? `Shift ${shift}` : '';
      const text = off ? (event ? '' : mmss(breakSecs)) : secs === null ? '' : mmss(secs);
      // The picture is made well before the clock is due, so it is there when it is wanted.
      if (!off && left !== null && left <= WARN_SECS) clock ??= createShiftClock();
      if (mood !== shownMood) {
        for (const m of ['made', 'warn', 'alarm']) el.classList.toggle(`is-${m}`, mood === m);
        shownMood = mood;
      }
      el.classList.toggle('is-clock', up);
      el.classList.toggle('is-break', off);
      el.classList.toggle('is-event', !!timer && !timer.goal);
      if (timer && name.textContent !== timer.name) name.textContent = timer.name;
      const picture = timer?.goal ? timer.mark : null;
      if (picture !== shownMark) {
        shownMark = picture;
        mark?.remove();
        mark = picture && markOf(picture);
        if (mark) count.before(mark);
        el.classList.toggle('is-marked', !!mark);
        shownDone = -1;
      }
      if (say !== shownWords) {
        shownWords = say;
        words.textContent = say;
        el.classList.toggle('is-words', !!say);
      }
      if (text !== shownText) {
        shownText = text;
        number.textContent = text;
        time.hidden = !text;
        if (mood === 'warn') knock(number, 1.16, 450);
      }
      const loose = off || still?.matches ? 0 : looseness(left);
      time.style.transform = loose
        ? `translateX(${loose * 2.5 * Math.sin(left * 90)}px) rotate(${loose * 9 * Math.sin(left * 70)}deg) scale(${1 + 0.5 * loose * loose})` : '';
      if (up) ring(left, mood === 'made'); else hush();
      const got = timer?.goal ? timer.done : done;
      const fares = `${got}/${timer?.goal ?? quota}`;
      if (fares !== shownCount) {
        shownCount = fares;
        count.textContent = fares;
        // A drop-off lands on the page; a new shift's count is just there.
        if (shownDone >= 0 && got > shownDone && !off) knock(count, 1.45, 420);
        shownDone = got;
      }
      el.setAttribute('aria-label', timer ? `${timer.name}: ${timer.goal ? `${timer.done} of ${timer.goal}, ` : ''}${secs} seconds left` : off
        ? `Off duty: shift ${shift} in ${breakSecs} seconds`
        : `Shift ${shift}: ${done} of ${quota} fares`);
    },
    reset() {
      hush();
      shownText = shownWords = shownCount = null;
      shownDone = -1;
    },
  };
}
