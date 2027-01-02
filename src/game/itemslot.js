/**
 * The item slot: the one-use item the taxi is carrying, over the gas.
 *
 * Tyler, 2026-12-28: "one time use, shows as a equipped item in an item slot, only one equipped per round (oil,
 * extra life, etc), auto used". What an item *is* belongs to the shop's stock (`spot: 'item'`, game/upgrades.js),
 * and what it does belongs to the item. This draws which one there is, takes the tap, and shows that it went: **the
 * slot pops at the moment it is spent**.
 *
 * **It is a tiny front page of the Daily Fare** (Tyler, 2026-12-28, of four newspaper takes on the slot): a headline
 * (`news` in the stock) over a printed photo with the item standing on it in color. It slaps down when there is a new
 * one and rips off, up and to the right, when it has been used. The round yellow button it was is `?itempage=classic`:
 * Tyler thought that one "kinda reads like a badge".
 *
 * **Two kinds, and they look different.** One that is tapped (`tap` in the stock: the oil) has a second page under it
 * and sinks under the thumb. One that goes off by itself (the extra life) is a single sheet, a tap goes through it to
 * the city, and it floats up as the ghost does. Tyler, later the same day: "let the player tap the button to use them
 * when they want. And then the extra life can just be triggered automatically".
 *
 * **Only a press that starts on it counts.** The pedals hand a sliding thumb from one to the next (main.js, "The
 * pedal slide"), and a thumb that rode up off the gas would spend the item by accident. That gesture is captured by
 * the pedal it began on, so listening for `pointerdown` here is the whole of it, and a second finger works while
 * others hold the stick and the gas.
 *
 * With nothing in it there is no slot. An empty frame on the screen from the first second asks a question the
 * player has no way to answer until the garage opens.
 *
 * Pure DOM, redrawn only on change. Its picture is the one on the item's shop card (tools/itempictures.mjs draws
 * both), so it is known on sight; colors are PALETTE's, where it stands is `#item-slot` in index.html, and the page's
 * look is src/itempage.css, laid out as the board Tyler approved.
 */
import { PALETTE } from '../palette.js';
import { partOf } from './upgrades.js';

/** A part's shop card. `new URL` with the name in it is the form both Vite and plain node (the checks) can read. */
export const cardPicture = (id) => new URL(`../../assets/garage/card-${id}.webp`, import.meta.url).href;

/** The item alone, filling its picture. */
const itemPicture = (id) => new URL(`../../assets/garage/item-${id}.webp`, import.meta.url).href;

/** In hundredths of the slot: the page under, the page, the rule across its top, and the photo with its dots coming in from the left. */
const PAGE = `<svg class="page-sheet" viewBox="0 0 100 100" aria-hidden="true"><defs>
  <pattern id="item-dot" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(35)"><circle class="page-ink" cx="4" cy="4" r="2.4"/></pattern>
  <linearGradient id="item-fade" x2="1" y2="1"><stop offset="0.1" stop-color="#000"/><stop offset="1" stop-color="#fff"/></linearGradient>
  <mask id="item-mask"><rect x="11" y="41" width="78" height="52" fill="url(#item-fade)"/></mask></defs>
  <rect class="page-under" x="4" y="6" width="94" height="100" rx="2"/>
  <rect class="page-face" x="4" width="92" height="100" rx="2"/>
  <rect class="page-ink" x="11" y="7.5" width="78" height="3"/>
  <rect class="page-photo" x="11" y="41" width="78" height="52"/>
  <rect x="11" y="41" width="78" height="52" fill="url(#item-dot)" mask="url(#item-mask)" opacity="0.55"/></svg>
  <div class="page-marker"></div><div class="page-news"></div>`;

/** `?itempage=classic`: the round button. */
export const itemPageOn = (search = globalThis.location?.search ?? '') => new URLSearchParams(search).get('itempage') !== 'classic';

/** @param onTap  () => whether it went off; a no shakes the button and keeps the item */
export function createItemSlot(el, { onTap = () => false } = {}) {
  const page = itemPageOn();
  const colors = page
    ? { '--page-paper': 'pressPaper', '--page-under': 'pressFold', '--page-ink': 'pressInk', '--page-marker': 'pressYellow', '--page-photo': 'itemPagePhoto' }
    : { '--slot-face': 'itemSlotFace', '--slot-rim': 'itemSlotRim', '--slot-hot': 'itemSlotHot', '--slot-edge': 'itemSlotEdge' };
  for (const [name, key] of Object.entries(colors)) el.style.setProperty(name, PALETTE[key]);
  const box = document.createElement('div');
  const img = document.createElement('img');
  img.alt = '';
  if (page) {
    box.className = 'item-page';
    box.innerHTML = PAGE;
    box.append(img);
    // Before there is one to show, or its headline would come in after the page does.
    document.fonts?.load?.('14px "Anton"')?.catch?.(() => {});
  } else {
    box.className = 'item-box';
    const face = document.createElement('div');
    face.className = 'item-face';
    face.append(img);
    box.append(face);
  }
  const news = box.querySelector('.page-news');
  el.append(box);

  let on = null;
  let taps = false;
  let finger = null;           // the pointer holding it down
  let left = null;
  const running = (next) => {
    if (next === left) return;
    left = next;
    el.classList.toggle('is-running', next !== null);
    // One that only takes a moment (the oil) never has less than all of it left, and nothing to count down.
    el.classList.toggle('is-counting', next !== null && next < 1);
    if (next !== null) el.style.setProperty('--left', next);
  };
  const tap = () => {
    if (!on || !taps || el.classList.contains('is-spent') || left !== null) return;
    if (onTap()) return;
    el.classList.remove('is-refused', 'is-new');
    void el.offsetWidth;                       // so a second no shakes it again
    el.classList.add('is-refused');
  };
  el.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    finger = e.pointerId;
    el.classList.add('is-down');
    tap();
  });
  // On the window: the button stops taking pointers the moment it is spent, which is under the thumb.
  for (const type of ['pointerup', 'pointercancel']) globalThis.addEventListener?.(type, (e) => { if (e.pointerId === finger) { finger = null; el.classList.remove('is-down'); } });
  // iOS selects and zooms off the raw touches (see the pedals in main.js).
  el.addEventListener('touchstart', (e) => { if (e.cancelable) e.preventDefault(); }, { passive: false });
  // A press with no pointer: Enter on the focused button, or a screen reader.
  el.addEventListener('click', (e) => { if (e.detail === 0) tap(); });
  el.addEventListener('animationend', (e) => {
    if (e.target === box) el.classList.remove('is-refused', 'is-new');
    if (e.target !== box || !el.classList.contains('is-spent')) return;
    el.classList.remove('is-spent');
    if (!on) el.hidden = true;
  });

  return {
    /** What is carried: a part's id, or null. */
    show(id) {
      if (id === on) return;
      on = id;
      running(null);
      if (!id) { if (!el.classList.contains('is-spent')) el.hidden = true; return; }
      el.classList.remove('is-spent', 'is-refused', 'is-down');
      el.classList.add('is-new');
      taps = Boolean(partOf(id).tap);
      el.classList.toggle('is-auto', !taps);
      el.disabled = !taps;
      img.src = itemPicture(id);
      if (news) news.textContent = partOf(id).news;
      el.setAttribute('aria-label', taps ? `Use ${partOf(id).name}` : `Item: ${partOf(id).name}`);
      el.hidden = false;
    },
    /** The middle of it on the screen, in CSS px, whether or not there is one to see. */
    middle() {
      const { hidden } = el;
      el.hidden = false;
      const at = el.getBoundingClientRect();
      el.hidden = hidden;
      return { x: at.left + at.width / 2, y: at.top + at.height / 2 };
    },
    /** As if it were tapped: a key, or a gamepad's button. */
    tap,
    /** It has gone off and is still going: `u` is how much of it is left, 1 to 0. The marker behind the headline runs out with it. */
    using(u) { if (on) running(Math.round(Math.max(0, Math.min(1, u)) * 100) / 100); },
    /** It is used up. Call it before the part comes off the taxi, which is what empties the slot. */
    spend() {
      if (!on) return;
      running(null);
      el.classList.remove('is-new');
      el.classList.add('is-spent');
    },
  };
}
