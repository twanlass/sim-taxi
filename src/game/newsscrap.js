/**
 * An event's bad news on a scrap of The Daily Fare: the shift strips' (game/shiftstrips.js) red pair, small,
 * slapped in under the shift timer while the game goes on. The letter hunt running out of time wears it.
 *
 * Tyler, 2026-12-31, on the outlined white words it had: "Out of time needs better ui. Almost like a mini new
 * shift newspaper ui". It takes no touches, hides nothing and waits for nobody: down, read, and off to the
 * right as the big strips go. The next shift's strips must come after it (`HUNT_BEAT` in main.js).
 */
import { PALETTE } from '../palette.js';
import { createStage, el, tornSheet, fitHeadline } from './newsprint.js';

/** How long it stands, in ms, and how long it takes to fly off. */
export const SCRAP_BEATS = Object.freeze({ hold: 2050, out: 450 });
/**
 * The two pieces in the stage's px, the second over the first's bottom right corner; `top` on its side and
 * upright. Small and high for a reason: the taxi is at the middle of the screen, still being driven, and the
 * first cut (84 tall from 74 down, the second below it) lay right over it. This ends 148 down, on the
 * arrow over the taxi and clear of the car.
 */
const LAY = { a: { w: 320, h: 74 }, b: { w: 158, h: 36, x: 196, y: 50 }, top: { wide: 62, tall: 128 } };
const SEED = 47;

export function createNewsScrap({ parent = document.body } = {}) {
  let up = null;

  function clear() {
    if (!up) return;
    cancelAnimationFrame(up.raf);
    up.stage.close();
    up.node.remove();
    up = null;
  }

  function step(now) {
    if (!up) return;
    // Held under a pause, as the strips are.
    if (!document.body.classList.contains('is-paused')) up.ms += Math.min(100, Math.max(0, now - up.last));
    up.last = now;
    if (up.ms >= SCRAP_BEATS.hold) up.node.classList.add('is-leaving');
    if (up.ms >= SCRAP_BEATS.hold + SCRAP_BEATS.out) { clear(); return; }
    up.raf = requestAnimationFrame(step);
  }

  return {
    /** `title` is the headline, `line` the small print under it. */
    show(title, line) {
      clear();
      const node = el('div', 'news-scrap');
      node.setAttribute('role', 'status');
      node.setAttribute('aria-label', `${title} ${line}`);
      parent.append(node);
      const stage = createStage(node);
      const piece = (name, { w, h }, x, y, colour, seed, dots) => {
        const box = el('div', `strip ${name}`);
        box.style.cssText = `left:${x}px;top:${y}px;width:${w}px;height:${h}px`;
        box.append(tornSheet(w, h, colour, seed, dots, 24));
        stage.node.append(box);
        return box;
      };
      const { a, b } = LAY;
      const top = stage.tall ? LAY.top.tall : LAY.top.wide;
      const red = piece('strip-a', a, (stage.w - a.w) / 2, top, PALETTE.pressRed, SEED, true);
      red.style.color = PALETTE.pressTorn;
      const mast = el('div', 'strip-mast');
      mast.append(el('span', 'press-name', 'The Daily Fare'), el('span', '', 'Bad news edition'));
      const head = el('div', 'press-headline', title);
      red.append(mast, head);
      const paper = piece('strip-b', b, (stage.w - a.w) / 2 + b.x, top + b.y, PALETTE.pressPaper, SEED + 7, false);
      paper.append(el('div', 'scrap-line press-name', line));
      fitHeadline(head, b.x - 22);
      up = { node, stage, ms: 0, last: performance.now(), raf: 0 };
      step(up.last);
    },
    isUp: () => Boolean(up),
    reset: clear,
  };
}
