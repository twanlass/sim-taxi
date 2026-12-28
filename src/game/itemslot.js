/**
 * The item slot: the one-use item the taxi is carrying, right of the stick.
 *
 * Tyler, 2026-12-28: "one time use, shows as a equipped item in an item slot, only one equipped per round (oil,
 * extra life, etc), auto used". What an item *is* belongs to the shop's stock (`spot: 'item'`, game/upgrades.js),
 * and when it goes off belongs to the item. This only draws which one there is, and that it went: **the slot pops at
 * the moment it is spent**, because nothing was pressed and the player has to be told it was theirs.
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

export function createItemSlot(el) {
  el.style.setProperty('--slot-face', PALETTE.itemSlotFace);
  el.style.setProperty('--slot-rim', PALETTE.itemSlotRim);
  el.style.setProperty('--slot-hot', PALETTE.itemSlotHot);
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
  let left = null;
  const running = (next) => {
    if (next === left) return;
    left = next;
    el.classList.toggle('is-running', next !== null);
    if (next !== null) el.style.setProperty('--left', next);
  };
  el.addEventListener('animationend', (e) => {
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
      el.classList.remove('is-spent');
      img.src = cardPicture(id);
      img.style.transform = `scale(${ZOOM[id] ?? 1.08})`;
      el.setAttribute('aria-label', `Item: ${partOf(id).name}`);
      el.hidden = false;
    },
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
