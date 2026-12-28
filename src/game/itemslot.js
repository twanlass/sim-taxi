/**
 * The item slot: the one-use item the taxi is carrying, over the gas.
 *
 * Tyler, 2026-12-28: "one time use, shows as a equipped item in an item slot, only one equipped per round (oil,
 * extra life, etc), auto used". What an item *is* belongs to the shop's stock (`spot: 'item'`, game/upgrades.js),
 * and what it does belongs to the item. This draws which one there is, takes the tap, and shows that it went: **the
 * slot pops at the moment it is spent**.
 *
 * **Two kinds, and they look different.** One that is tapped (`tap` in the stock: the oil) is a round yellow button
 * that sinks under the thumb. One that goes off by itself (the extra life) is a smaller tile in a pale rim, and a tap
 * goes through it to the city. Tyler, later the same day: "let the player tap the button to use them when they want.
 * And then the extra life can just be triggered automatically".
 *
 * **Only a press that starts on it counts.** The pedals hand a sliding thumb from one to the next (main.js, "The
 * pedal slide"), and a thumb that rode up off the gas would spend the item by accident. That gesture is captured by
 * the pedal it began on, so listening for `pointerdown` here is the whole of it, and a second finger works while
 * others hold the stick and the gas.
 *
 * With nothing in it there is no slot. An empty frame on the screen from the first second asks a question the
 * player has no way to answer until the garage opens.
 *
 * Pure DOM, redrawn only on change. Its picture is the item's own shop card, so it is known on sight; colors
 * are PALETTE's and layout is `#item-slot` in index.html.
 */
import { PALETTE } from '../palette.js';
import { partOf } from './upgrades.js';

/** A part's shop card. `new URL` with the name in it is the form both Vite and plain node (the checks) can read. */
export const cardPicture = (id) => new URL(`../../assets/garage/card-${id}.webp`, import.meta.url).href;

/** A tall card is cut in on from the top, to fill the slot. */
const ZOOM = { life: 1.4 };

/** @param onTap  () => whether it went off; a no shakes the button and keeps the item */
export function createItemSlot(el, { onTap = () => false } = {}) {
  el.style.setProperty('--slot-face', PALETTE.itemSlotFace);
  el.style.setProperty('--slot-rim', PALETTE.itemSlotRim);
  el.style.setProperty('--slot-hot', PALETTE.itemSlotHot);
  el.style.setProperty('--slot-edge', PALETTE.itemSlotEdge);
  const box = document.createElement('div');
  box.className = 'item-box';
  const img = document.createElement('img');
  img.alt = '';
  const face = document.createElement('div');
  face.className = 'item-face';
  face.append(img);
  box.append(face);
  el.append(box);

  let on = null;
  let taps = false;
  let finger = null;           // the pointer holding it down
  let left = null;
  const running = (next) => {
    if (next === left) return;
    left = next;
    el.classList.toggle('is-running', next !== null);
    if (next !== null) el.style.setProperty('--left', next);
  };
  const tap = () => {
    if (!on || !taps || el.classList.contains('is-spent') || left !== null) return;
    if (onTap()) return;
    el.classList.remove('is-refused');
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
    if (e.target === box) el.classList.remove('is-refused');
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
      taps = Boolean(partOf(id).tap);
      el.classList.toggle('is-auto', !taps);
      el.disabled = !taps;
      img.src = cardPicture(id);
      img.style.transform = `scale(${ZOOM[id] ?? 1.08})`;
      el.setAttribute('aria-label', taps ? `Use ${partOf(id).name}` : `Item: ${partOf(id).name}`);
      el.hidden = false;
    },
    /** As if it were tapped: a key, or a gamepad's button. */
    tap,
    /** It has gone off and is still going: `u` is how much of it is left, 1 to 0. The rim runs down with it. */
    using(u) { if (on) running(Math.round(Math.max(0, Math.min(1, u)) * 100) / 100); },
    /** It is used up. Call it before the part comes off the taxi, which is what empties the slot. */
    spend() {
      if (!on) return;
      running(null);
      el.classList.add('is-spent');
    },
  };
}
