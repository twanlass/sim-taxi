/**
 * The letter hunt's word on screen (game/letterhunt.js), under the shift bar: one torn scrap a letter, the
 * way a ransom note is put together, faint until its letter is in the cab and slapped down as it is. The
 * whole word jumps along its length, and the row goes a beat after the event does.
 *
 * Styled by `#letter-word` in src/newspaper.css.
 */
import { el as make, loadPressFonts, pressColours, tornSheet } from './newsprint.js';
import { PALETTE } from '../palette.js';

const W = 34;
const H = 40;
/** Each scrap out of a different page: its paper, its ink, its face and how it was stuck down. */
const SCRAPS = [
  { paper: 'pressYellow', ink: 'pressInk', turn: -5 },
  { paper: 'pressInk', ink: 'pressTorn', turn: 4, name: true },
  { paper: 'pressPaper', ink: 'pressInk', turn: -3 },
  { paper: 'pressRed', ink: 'pressTorn', turn: 5 },
  { paper: 'pressPaper', ink: 'pressRed', turn: -4, name: true },
  { paper: 'pressYellow', ink: 'pressInk', turn: 3 },
];
/** How long the finished row stays, whole and not. */
const HOLD_WHOLE = 2000;
const HOLD_SHORT = 1100;

export function createLetterWord(root, word) {
  pressColours(root);
  loadPressFonts();
  const scraps = [...word].map((ch, n) => {
    const look = SCRAPS[n % SCRAPS.length];
    const scrap = make('span', `letter-scrap${look.name ? ' is-name' : ''}`);
    scrap.style.cssText = `--turn:${look.turn}deg;--n:${n};color:${PALETTE[look.ink]}`;
    scrap.append(tornSheet(W, H, PALETTE[look.paper], 400 + n * 7), make('b', '', ch));
    root.append(scrap);
    return scrap;
  });
  let going = 0;
  const say = (got) => root.setAttribute('aria-label', `${word}: ${got.filter(Boolean).length} of ${word.length} letters`);
  return {
    show(got) {
      clearTimeout(going);
      root.classList.remove('is-whole', 'is-leaving');
      scraps.forEach((s, n) => s.classList.toggle('is-got', Boolean(got[n])));
      root.hidden = false;
      say(got);
    },
    take(n, got) {
      scraps[n]?.classList.add('is-got');
      say(got);
    },
    /** The event is over: the word, if it is whole, has its moment, and the row goes. */
    finish(whole) {
      if (root.hidden) return;
      root.classList.toggle('is-whole', whole);
      clearTimeout(going);
      going = setTimeout(() => {
        root.classList.add('is-leaving');
        going = setTimeout(() => { root.hidden = true; }, 250);
      }, whole ? HOLD_WHOLE : HOLD_SHORT);
    },
    hide() { clearTimeout(going); root.hidden = true; },
  };
}
