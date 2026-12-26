/**
 * The end of a timed shift, as a screen of its own.
 *
 * Tyler, 2026-12-26: "I think we need a proper shift complete screen / segue to make it clear you've
 * completed a shift. We should show a cta bottom center to 'shop' as a quick tap action to jump to the
 * garage." It replaced a compact card that passed over live play in two seconds and got missed
 * (`?shiftdone=classic`).
 *
 * The city winds down to a stop behind it (`WIND_DOWN_MS`, main.js) and stays stopped: the break's
 * countdown is waiting on the other side, so reading this costs nothing. Two ways off it. **Shop**,
 * bottom centre, cuts straight to the garage. **Keep driving** starts the break in the street,
 * where its event is.
 *
 * **Only a button leaves it, and not for the first `ARM_MS`.** The buzzer goes while both thumbs are
 * working the stick and the pedals, so a screen that a tap anywhere dismissed would be gone before it
 * was seen. For the same reason Space, which is Loco, does nothing here: Enter is Shop and Escape is
 * Keep driving. A pad rings the buttons itself (`MENU_CLASSES` in game/gamepad.js), Shop first because
 * it is first in the document.
 *
 * DOM only. `#shift-done` in index.html carries the look.
 */

/** How long the city takes to come to a stop under the screen, in wall-clock ms. */
export const WIND_DOWN_MS = 650;
/** How long the buttons ignore a press, so a thumb already on its way down cannot choose. */
export const ARM_MS = 800;
const OUT_MS = 220;

/** The sim's time scale `ms` after the screen went up: eased from 1 to a dead stop. */
export const windDown = (ms) => Math.max(0, 1 - ms / WIND_DOWN_MS) ** 2;

export function createShiftDone(parent = document.body) {
  let card = null;
  let since = 0;
  let armTimer = 0;
  let keep = null;
  let shop = null;

  const el = (tag, className, text = null) => {
    const node = document.createElement(tag);
    node.className = className;
    if (text !== null) node.textContent = text;
    return node;
  };

  function close() {
    if (!card) return;
    const own = card;
    card = null;
    clearTimeout(armTimer);
    window.removeEventListener('keydown', onKey, true);
    document.body.classList.remove('shift-done-open');
    own.classList.add('is-out');
    setTimeout(() => own.remove(), OUT_MS);
  }

  const armed = () => Boolean(card) && performance.now() - since >= ARM_MS;

  function onKey(event) {
    // The pause screen goes over this one, and its keys are its own.
    if (document.body.classList.contains('is-paused')) return;
    if (event.key === 'Tab' || event.key === 'p' || event.key === 'P') return;
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat || !armed()) return;
    if (event.key === 'Escape') keep();
    else if (event.key === 'Enter') (shop && !document.activeElement?.matches('.shift-done-keep') ? shop : keep)();
  }

  /**
   * @param shift  the shift just finished
   * @param stats  `[{ label, value, tone }]`, left to right; `tone` is 'bad' or absent
   * @param next   what is coming, one line
   * @param cash   what there is to spend, on the Shop button
   * @param onShop null for a city with no shop to go to
   * @param onKeep back to the street. Exactly one of the two is called, once.
   */
  function open({ shift, stats, next, cash, onShop, onKeep }) {
    close();
    since = performance.now();
    card = el('div', '');
    card.id = 'shift-done';
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-modal', 'true');
    card.setAttribute('aria-label', `Shift ${shift} complete`);

    const head = el('div', 'shift-done-head');
    head.append(el('h2', 'shift-done-title', `Shift ${shift} complete!`));
    const row = el('dl', 'shift-done-stats');
    for (const { label, value, tone } of stats) {
      const cell = el('div', `shift-done-stat${tone ? ` is-${tone}` : ''}`);
      cell.append(el('dt', '', label), el('dd', '', value));
      row.append(cell);
    }
    head.append(row, el('p', 'shift-done-next', next));

    const foot = el('div', 'shift-done-foot');
    const choose = (then) => () => {
      if (!armed()) return;
      then();
    };
    keep = choose(() => { close(); onKeep(); });
    // Stays up until the caller's cut is black (`close`), so the street is not seen in between. Once:
    // a second press during the fade is not a second visit.
    let going = false;
    shop = onShop && choose(() => { if (going) return; going = true; onShop(); });
    const leave = keep;
    keep = () => { if (!going) leave(); };
    if (shop) {
      const button = el('button', 'shift-done-shop', 'Shop');
      button.type = 'button';
      button.append(el('span', 'shift-done-cash', `$${cash} to spend`));
      button.setAttribute('aria-label', `Shop, $${cash} to spend`);
      button.addEventListener('click', () => shop());
      foot.append(button);
    }
    const stay = el('button', `shift-done-keep${shop ? '' : ' is-only'}`, 'Keep driving');
    stay.type = 'button';
    stay.addEventListener('click', () => keep());
    foot.append(stay);
    card.append(head, foot);
    // Nothing under it hears the press: the canvas would take it for a tap on a rider.
    card.addEventListener('pointerdown', (event) => event.stopPropagation());

    parent.append(card);
    document.body.classList.add('shift-done-open');
    window.addEventListener('keydown', onKey, true);
    armTimer = setTimeout(() => card?.classList.add('is-armed'), ARM_MS);
  }

  return {
    open,
    close,
    isOpen: () => card !== null,
    /** The sim's time scale under it: 1 with no screen up, 0 once the city has stopped. */
    scale: (now = performance.now()) => (card ? windDown(now - since) : 1),
  };
}
