/**
 * Who is aboard: a small icon right of the stick, beside the package or the food (game/cargochip.js), so that
 * everything the taxi is carrying is in one place. Tyler, 2026-12-28: "Could also even show a little player icon
 * there too when you've picked up a rider, just so that it's like super obvious all the things that you currently
 * have."
 *
 * It is the glyph the rider wore on the kerb (geometry/riderglyph.js): one head, two or three for a group, the bolt
 * or the star, in the color their drop-off wears. The same outlines, drawn flat, so the two cannot drift apart.
 * Pure DOM, redrawn only on change.
 */
import { glyphOutlines } from '../geometry/riderglyph.js';

const LINE = 0.26;           // the black outline's width, in the glyph's own units
/** The glyph for a fare: their special mark, or a head per rider. */
export const chipGlyph = (fare) => (fare.special === 'thrill' || fare.special === 'celeb'
  ? fare.special : `group${Math.min(3, Math.max(1, fare.party || 1))}`);

/** A glyph as the inside of an SVG, and the box it fills. */
export function glyphSvg(kind) {
  const parts = glyphOutlines(kind);
  const all = parts.flat();
  const [x0, x1] = [Math.min(...all.map((p) => p.x)), Math.max(...all.map((p) => p.x))];
  const [y0, y1] = [Math.min(...all.map((p) => p.y)), Math.max(...all.map((p) => p.y))];
  const side = Math.max(x1 - x0, y1 - y0) + LINE;
  const paths = parts.map((points) => `<path d="M${points.map((p) => `${p.x.toFixed(3)} ${(-p.y).toFixed(3)}`).join('L')}Z"/>`);
  return {
    box: [(x0 + x1) / 2 - side / 2, -(y0 + y1) / 2 - side / 2, side, side].map((v) => v.toFixed(3)).join(' '),
    // Each part's line under its own fill, back to front, so a bust in front keeps its outline against those behind.
    body: `<g stroke="#000" stroke-width="${LINE}" stroke-linejoin="round" paint-order="stroke">${paths.join('')}</g>`,
  };
}

export function createRideChip(el) {
  let shown = null;
  let hue = '';
  return {
    /** `fare` is who is aboard, or null; `color` a THREE.Color. */
    update(fare, color) {
      const kind = fare ? chipGlyph(fare) : null;
      if (kind !== shown) {
        shown = kind;
        el.classList.toggle('is-on', Boolean(kind));
        el.setAttribute('aria-hidden', String(!kind));
        if (kind) {
          const { box, body } = glyphSvg(kind);
          el.innerHTML = `<svg viewBox="${box}">${body}</svg>`;
          el.setAttribute('aria-label', fare.party > 1 ? `${fare.party} riders aboard` : 'Rider aboard');
        }
      }
      if (!kind) return;
      const next = `#${color.getHexString()}`;
      if (next !== hue) { hue = next; el.style.fill = next; }
    },
  };
}
