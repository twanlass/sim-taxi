/**
 * The back of a Mystery Card: the hologram of the pack's price sticker filling the whole panel, with a thin white frame
 * and a navy "?" (Tyler, 2026-12-29, number 3 of six on the canvas board "Card back ideas"). `?cardback=classic` is
 * the plain navy one with a yellow "?".
 *
 * The sticker repaints its gradients for every degree it turns, which is fine at 124 px. Two whole cards of that on
 * every tick of a gyroscope is not, so here each gradient is painted once on a sheet of its own, big enough to cover
 * the panel however it is turned, and then the sheets are only moved: the browser has nothing left to paint.
 */

export const FOIL_BACK = new URLSearchParams(globalThis.location?.search ?? '').get('cardback') !== 'classic';

/** The panel inside the card's cream edge, and the two points on it that the colors and the rays turn about. */
const PANEL = { w: 240, h: 316 };
const HUB = { x: 108, y: 174 };
const RAYS = { x: 72, y: 79 };
/** Half a sheet's side: as far as the panel's furthest corner is from the point it turns about. */
const reach = (p) => Math.ceil(Math.hypot(Math.max(p.x, PANEL.w - p.x), Math.max(p.y, PANEL.h - p.y)));
const sheet = (p) => { const r = reach(p); return `left: ${p.x - r}px; top: ${p.y - r}px; width: ${2 * r}px; height: ${2 * r}px;`; };
/** The glare's band is this many panels wide, and slides by the rest of itself. */
const BAND = 3;

export const BACK_CSS = `
#garage-ui .gc-rear.is-foil::after { content: none; }
#garage-ui .gc-foil { position: absolute; left: 9px; top: 9px; width: ${PANEL.w}px; height: ${PANEL.h}px; border-radius: 15px; overflow: hidden; isolation: isolate; }
#garage-ui .gc-foil i { position: absolute; will-change: transform; }
#garage-ui .gc-foil .cb-hues { ${sheet(HUB)} background: conic-gradient(#ff2f9e, #ffb400, #c6f500, #00d98b, #00b4ff, #7a4dff, #ff2f9e, #ffb400, #2be88f, #00b4ff, #a63dff, #ff2f9e); }
#garage-ui .gc-foil .cb-rays { ${sheet(RAYS)} background: repeating-conic-gradient(rgba(255, 255, 255, .34) 0 1deg, transparent 7deg 20deg); }
#garage-ui .gc-foil .cb-glare { left: 0; top: 0; width: ${BAND * 100}%; height: 100%; background: linear-gradient(115deg, transparent 38%, rgba(255, 255, 255, .9) 49%, rgba(255, 255, 255, .2) 54%, transparent 62%); }
#garage-ui .gc-foil b { position: absolute; inset: 0; will-change: transform; display: grid; place-items: center; background: repeating-radial-gradient(circle at 70% 80%, rgba(255, 255, 255, .2) 0 1px, transparent 2px 6px);
  color: #1d2f57; font-size: 150px; font-weight: 700; -webkit-text-stroke: 14px #fff; paint-order: stroke fill; }
#garage-ui .gc-foil b::after { content: ''; position: absolute; inset: 10px; border: 3px solid #fff; border-radius: 9px; }
`;

/** Foil the back of a card that is about to be dealt face down. The rest of the deck never shows one, so has none. */
export function foilBack(el) {
  const rear = el.querySelector('.gc-rear');
  if (!FOIL_BACK || !rear || rear.firstChild) return;
  rear.classList.add('is-foil');
  rear.innerHTML = '<div class="gc-foil"><i class="cb-hues"></i><i class="cb-rays"></i><i class="cb-glare"></i><b>?</b></div>';
}
/** Off again once it has been turned over, and its sheets with it. */
export function peelBack(el) {
  const rear = el.querySelector('.gc-rear.is-foil');
  if (!rear) return;
  rear.classList.remove('is-foil');
  rear.textContent = '';
}
/** The colors turned by `turn` degrees, the rays twice that the other way, and the glare `glare` across, 0 to 1. */
export function aimBack(el, turn, glare) {
  const foil = el.querySelector('.gc-foil');
  const look = `${turn.toFixed(0)} ${glare.toFixed(3)}`;
  if (!foil || foil.dataset.look === look) return;
  foil.dataset.look = look;
  const [hues, rays, band] = foil.children;
  hues.style.transform = `rotate(${turn.toFixed(0)}deg)`;
  rays.style.transform = `rotate(${(turn * -2).toFixed(0)}deg)`;
  band.style.transform = `translateX(${((1 - BAND) * PANEL.w * glare).toFixed(1)}px)`;
}
