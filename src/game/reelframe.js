/**
 * What the highlight reel (game/highlights.js) is shown in: the run-end card's little frame, and
 * the whole screen when that is tapped.
 *
 * In the card the city is drawn to the game's own canvas, behind the blackout, and copied out into
 * a 2D canvas laid over the still of the ending, the way game/polaroid.js copies the still itself.
 * Full screen there is nothing to copy: the card and the iris step aside and the canvas is simply
 * what is on the screen.
 */

// Device pixels of the little frame: ~2.5x its CSS width on a landscape phone.
export const REEL_W = 800;
export const REEL_H = 500;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

const EXPAND = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7"/></svg>';

const CLOSE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5l14 14M19 5L5 19"/></svg>';

/**
 * `onOpen` / `onClose` are the tap that fills the screen and the one that leaves it. `printer()` answers
 * a printer (game/newsprint.js) when the frame is a newspaper photo, `printH` px deep, in ink and with no caption
 * (Tyler, 2026-12-28: "can we get rid of the highlight captions?").
 */
export function createReelFrame({ source, onOpen, onClose, printer = () => null, printH = REEL_H }) {
  const node = el('button', 'reel-frame');
  node.type = 'button';
  node.setAttribute('aria-label', 'Play highlights full screen');
  const canvas = el('canvas', 'reel-canvas');
  canvas.width = REEL_W;
  canvas.height = REEL_H;
  const caption = el('span', 'reel-caption');
  const expand = el('span', 'reel-expand');
  expand.innerHTML = EXPAND;
  node.append(canvas, caption, expand);

  const full = el('div');
  full.id = 'reel-full';
  full.hidden = true;
  // No words over the picture. The ✕ says how to leave; a tap anywhere does it (the click bubbles).
  const leave = el('button', 'reel-close');
  leave.type = 'button';
  leave.setAttribute('aria-label', 'Close highlights');
  leave.innerHTML = CLOSE;
  full.append(leave);
  document.body.append(full);

  const ctx = canvas.getContext('2d');

  // The card under this is one big tap target ("Tap to continue"), so the press stops here.
  for (const type of ['pointerdown', 'pointerup', 'touchstart']) {
    node.addEventListener(type, (e) => e.stopPropagation());
  }
  node.addEventListener('click', (e) => { e.stopPropagation(); open(); });
  full.addEventListener('click', (e) => { e.stopPropagation(); close(); });
  const onKey = (e) => {
    if (full.hidden) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    close();
  };
  window.addEventListener('keydown', onKey, { capture: true });

  function open() {
    if (!full.hidden) return;
    full.hidden = false;
    // `replaying` is the crash replay's own: it takes the HUD and the pedals off the picture.
    document.body.classList.add('reel-open', 'replaying');
    onOpen();
  }
  function close() {
    if (full.hidden) return;
    full.hidden = true;
    document.body.classList.remove('reel-open', 'replaying');
    onClose();
  }

  function setCaption(moment) {
    caption.replaceChildren();
    if (!moment || printer()) return;
    caption.append(el('b', '', moment.label), el('i', '', moment.value));
    caption.animate?.([{ opacity: 0, transform: 'translateX(-10px)' }, { opacity: 1, transform: 'none' }],
      { duration: 220, easing: 'cubic-bezier(0.2, 0.9, 0.3, 1)' });
  }

  return {
    node,
    open: () => !full.hidden,
    /** The Share button, full screen (game/reelshare.js); the card places its own. */
    addShare: (button) => full.append(button),
    close,
    /** Copy the frame just drawn. Only in the task that drew it, as polaroid.js. */
    blit() {
      const print = printer();
      const h = print ? printH : REEL_H;
      if (canvas.height !== h) canvas.height = h;
      if (print) print.draw(ctx, source, 0, 0, source.width, source.height, REEL_W, h);
      else ctx.drawImage(source, 0, 0, source.width, source.height, 0, 0, REEL_W, h);
    },
    /** A cut opened on `moment`; null is the still of the ending showing through. */
    show(moment) {
      node.classList.toggle('is-playing', Boolean(moment));
      setCaption(moment);
    },
    reset() {
      close();
      node.classList.remove('is-playing');
      node.remove();
    },
  };
}
