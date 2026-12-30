/**
 * The end of a run in timed shifts: the front page of The Daily Fare, spinning in over the city it stopped
 * in. A headline for how it ended (game/headlines.js), the run's highlights playing in the photo, the riders
 * and the cash, and the best runs with this one marked.
 *
 * Tyler, 2026-12-28, on the design canvas: "I dig this as a gameover screen", then "I think this is working!
 * can you kick off a thread to build it?". It is one page where game/runend.js was three screens in turn
 * (stats, initials, table), and a tap anywhere but the photo and the byline starts the next run. That card
 * is still how a Story day ends; `?frontpage=classic` ends everything on it.
 *
 * **The initials are the byline.** A run that makes the table is signed "By TYL" with the last initials
 * entered, and tapping them changes them, here and in the table; a player who has never entered any gets
 * a blank that asks. Never a screen of its own: the score is saved before this is up (game/highscores.js),
 * so leaving without signing loses nothing.
 *
 * The photo is printed in black with only yellow kept (`createPrinter`), the reel in it as well; full screen
 * is the game in colour. The city behind is a copy, because the reel plays on the game's own canvas.
 */
import { NAME_LENGTH, normaliseName, scoreOf } from './highscores.js';
import { createStage, el, riderIcon, billPile, fitHeadline } from './newsprint.js';

/** When "Tap to continue" starts to show and a tap starts to count, in ms: the paper is down and the marker has run. */
export const PAPER_READY = 1820;
/** The photo, in device px: the frame on the page is 280 x 148, and up to three times that on a phone. */
export const PHOTO_W = 800;
export const PHOTO_H = 424;

/** The table as the page prints it: five rows, this run always one of them. Off the table, it stands under the best four. */
export function bestRuns(scores, cash) {
  const rows = (scores?.entries ?? []).map((entry, i) => ({
    place: `${i + 1}.`, name: entry.name, cash: scoreOf(entry), you: Boolean(scores.id) && entry.id === scores.id,
  }));
  if (!rows.length || rows.some((row) => row.you)) return rows.slice(0, 5);
  return [...rows.slice(0, 4), { place: '', name: 'This run', cash, you: true }];
}

/** Keeps the byline in the part of the screen the phone's keyboard leaves, for as long as it is being typed in. */
function followKeyboard(root, field) {
  const vv = window.visualViewport;
  if (!vv) return () => {};
  const follow = () => {
    root.style.translate = '';
    const r = field.getBoundingClientRect();
    const middle = vv.offsetTop + vv.height / 2;
    // Only when the keys (and not a browser's own bar) have taken the space.
    if (window.innerHeight - vv.height > 80) root.style.translate = `0 ${Math.round(Math.min(0, middle - (r.top + r.height / 2)))}px`;
  };
  vv.addEventListener('resize', follow);
  vv.addEventListener('scroll', follow);
  follow();
  return () => {
    vv.removeEventListener('resize', follow);
    vv.removeEventListener('scroll', follow);
    root.style.translate = '';
  };
}

/**
 * `news` is `headlineFor`'s. `city` is a canvas of the frame it all stopped on, `photo` one of the ending
 * and `reel` the highlights' frame (game/reelframe.js, already printing), `share` its Share button. `scores` is `collectScores`'s, with
 * a null `rank` for a run that is not on it, or null for no table. `onReady` is called as the page starts
 * waiting on the player. Returns `{ close }`, as `showRunEnd` does.
 */
export function showFrontPage(root, { news, shift, riders, cash, scores = null, city = null, fromBlack = false, photo = null, reel = null, share = null, onRetry, onMenu = null, onReady = null }) {
  root.innerHTML = '';
  root.hidden = false;
  root.classList.add('is-paper');
  // A copy of the frame already on screen has to take over unseen; behind a shut iris it comes up instead.
  if (city) { city.className = fromBlack ? 'paper-city from-black' : 'paper-city'; root.append(city); }
  root.append(el('div', 'paper-dim'));
  const stage = createStage(root);

  const paper = el('div', 'paper');
  const mast = el('div', 'paper-mast');
  mast.append(el('div', 'press-name', 'The Daily Fare'));
  if (news.kicker && !stage.tall) mast.append(el('span', '', news.kicker));
  mast.append(el('span', '', `Shift ${shift} edition`));
  const headline = el('div', 'press-headline', news.headline);
  headline.setAttribute('role', 'heading');

  const columns = el('div', 'paper-columns');
  const frame = el('div', 'paper-photo');
  if (photo) frame.append(photo);
  if (reel) frame.append(reel);
  if (share) frame.append(share);

  const story = el('div', 'paper-story');
  story.append(el('div', 'paper-line', news.line));
  const stat = (icon, text, label) => {
    const node = el('div', 'paper-stat');
    const box = el('div');
    box.append(icon);
    node.append(box, el('span', '', text));
    node.setAttribute('aria-label', label);
    return node;
  };

  const runs = bestRuns(scores, cash);
  const table = runs.length ? el('div', 'paper-runs') : null;
  let yours = null;
  if (table) {
    table.append(el('div', 'press-name', 'Best runs'));
    for (const run of runs) {
      const row = el('div', run.you ? 'paper-run is-you' : 'paper-run');
      const name = el('span', '', `${run.place} ${run.name}`.trim());
      if (run.you) yours = { name, place: run.place };
      row.append(name, el('span', '', `$${run.cash}`));
      table.append(row);
    }
  }

  // --- The byline ---------------------------------------------------------------------------------
  const life = new AbortController();
  const on = (node, type, fn, options = {}) => node.addEventListener(type, fn, { ...options, signal: life.signal });
  let release = null;
  let signed = '';
  let field = null;
  if (scores?.rank) {
    const by = el('label', 'paper-by', 'By');
    field = el('input');
    field.type = 'text';
    field.maxLength = NAME_LENGTH;
    field.placeholder = 'AAA';
    signed = normaliseName(scores.name ?? '');
    field.value = signed;
    for (const [k, v] of [['autocapitalize', 'characters'], ['autocomplete', 'off'], ['autocorrect', 'off'],
      ['spellcheck', 'false'], ['enterkeyhint', 'done'], ['aria-label', 'Your initials']]) field.setAttribute(k, v);
    by.classList.toggle('is-unsigned', !signed);
    by.append(field);
    story.append(by);
    const commit = () => {
      const name = normaliseName(field.value);
      if (name && name !== signed) {
        signed = name;
        scores.onName?.(name);
        if (yours) yours.name.textContent = `${yours.place} ${name}`;
      }
      field.value = signed;
      by.classList.toggle('is-unsigned', !signed);
    };
    // The caret stays at the end (runend.js `caretToEnd`): a tap to the left of three full letters is a dead field.
    const toEnd = () => {
      const end = field.value.length;
      if (field.selectionStart === field.selectionEnd && field.selectionStart !== end) field.setSelectionRange?.(end, end);
    };
    on(field, 'input', () => { field.value = normaliseName(field.value); toEnd(); });
    for (const type of ['click', 'keyup', 'selectionchange']) on(field, type, toEnd);
    on(field, 'focus', () => { release?.(); release = followKeyboard(stage.node, field); });
    on(field, 'blur', () => { release?.(); release = null; commit(); });
    on(field, 'keydown', (event) => {
      event.stopPropagation();   // Space and the driving keys are letters here
      if (event.key === 'Enter' || event.key === 'Escape') { event.preventDefault(); field.blur(); }
    });
    on(by, 'pointerdown', (event) => event.stopPropagation());
  }

  story.append(
    stat(riderIcon(32), `${riders}`, `${riders} ${riders === 1 ? 'rider' : 'riders'}`),
    stat(billPile(50), `$${cash}`, `$${cash}`),
  );
  columns.append(frame, story);
  if (table) columns.append(table);
  paper.append(mast, headline, columns);
  const choices = el('div', 'press-tap paper-choices');
  const choice = (label) => {
    const button = el('button', '', label);
    button.type = 'button';
    choices.append(button);
    return button;
  };
  const menu = onMenu && choice('Main menu');
  const again = choice('Play again');
  stage.node.append(paper, choices);
  fitHeadline(headline, headline.clientWidth, stage.tall ? 2 : 1);

  // --- The two ways out -------------------------------------------------------------------------
  let ready = false;
  const timer = setTimeout(() => { ready = true; onReady?.(); }, PAPER_READY);
  const leave = (way) => {
    if (!ready) return;
    ready = false;
    way();
  };
  // A tap away from the byline being typed in is the end of the typing, not of the page, wherever it lands.
  let typing = false;
  on(root, 'pointerdown', () => {
    typing = Boolean(field) && document.activeElement === field;
    if (typing) field.blur();
  });
  for (const [button, way] of [[menu, onMenu], [again, onRetry]]) {
    if (button) on(button, 'click', (event) => { if (event.detail && typing) return; leave(way); });
  }
  on(window, 'keydown', (event) => {
    if (event.repeat || (event.code !== 'Enter' && event.code !== 'Space')) return;
    // A button the keyboard has moved to takes its own press. With none, Enter is the next run.
    if (document.activeElement?.closest?.('button')) return;
    event.preventDefault();
    leave(onRetry);
  });

  let closed = false;
  return {
    close() {
      if (closed) return;
      closed = true;
      clearTimeout(timer);
      release?.();
      life.abort();
      stage.close();
      root.innerHTML = '';
      root.hidden = true;
      root.classList.remove('is-paper');
    },
  };
}
