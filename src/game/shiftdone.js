/**
 * The end of a timed shift: "Shift 2 complete!" fades in over live play and out again, and then a
 * Shop button stands at the bottom centre for the rest of the break.
 *
 * Tyler, 2026-12-26: "a proper shift complete screen / segue ... a cta bottom center to 'shop' as a
 * quick tap action to jump to the garage". The first cut stopped the city for a screen of stats;
 * "Simpler; fade in / out, non blocking so after fade out show the shop button in game."
 * `?shiftdone=classic` is the compact card and no button.
 *
 * The title never takes a touch. **The button answers pointer events rather than `click`**: off duty
 * there is usually a thumb on the stick and another on the gas, and iOS fires no click for a finger
 * that lands while others are down. `click` is kept for a keyboard or a screen reader.
 *
 * DOM only: main.js says when the button may show (`shopOffered`) and does the jump. `#shift-done`
 * and `#shop-now` in index.html carry the look.
 */

/** The title's whole life, fades included, in ms. The CSS animation takes its length from here. */
export const TITLE_MS = 2300;

export function createShiftDone({ parent = document.body, onShop }) {
  let title = null;
  let timer = 0;

  const button = document.createElement('button');
  button.id = 'shop-now';
  button.type = 'button';
  button.textContent = 'Shop';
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

  function clearTitle() {
    clearTimeout(timer);
    title?.remove();
    title = null;
  }

  return {
    /** Shift `n` is done: say so. */
    show(n) {
      clearTitle();
      title = document.createElement('div');
      title.id = 'shift-done';
      title.setAttribute('role', 'status');
      title.style.animationDuration = `${TITLE_MS}ms`;
      title.textContent = `Shift ${n} complete!`;
      parent.append(title);
      timer = setTimeout(clearTitle, TITLE_MS);
    },
    /** Every frame: may the button be up? It waits for the title to have gone. */
    offer(want) {
      const up = want && !title;
      if (button.hidden === !up) return;
      button.hidden = !up;
      finger = null;
      button.classList.remove('is-held');
    },
    reset() {
      clearTitle();
      button.hidden = true;
    },
  };
}
