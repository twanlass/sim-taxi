/**
 * The card a stop at the gas station sometimes deals: a free oil slick, into the item slot.
 *
 * Tyler, 2027-01-02: "For the gas station drive through - let's give it a chance that you draw the oil slick card". On
 * top of the boost, never in place of it, and **nothing stops for it**: a won event's card (game/eventprize.js) holds
 * the city still and asks, but this one comes in the middle of a shift, with a clock running and maybe a rider aboard.
 * So it has nothing to press. It comes up out of the taxi face down, turns over beside the slot, and drops into it.
 *
 * **Only into an empty slot** (`due`). The taxi carries one item, and a free $30 oil slick knocking a $100 extra life off it
 * would be a stop that cost the player something they never agreed to.
 *
 * `?gascard=classic` never deals one, `?gascard=always` always does.
 */
import { CARD } from './garagecards.js';
import { aimBack } from './cardback.js';
import { cardCss, cardNode } from './eventprize.js';
import { el } from './newsprint.js';

/** What it deals. */
export const GAS_CARD = 'oil';
/** One stop in this many, of those made with the slot empty. Oil is $30 in the garage, so a $5 stop is worth $10 of it. */
export const GAS_CARD_ODDS = 3;

/** In ms of the card's own clock, which a pause holds. */
export const GAS_CARD_BEATS = Object.freeze({
  /** Out of the roof, after the boost has had its say, and how long it takes to its place. */
  out: 250, rise: 420,
  /** Face up. */
  turn: 620, turned: 260,
  /** Off to the slot, and in it: most of a second to read it in between. */
  dive: 1750, hit: 2080,
});

/** Whether this stop deals one. `carrying` is the item in the slot, or null. Draws from `rng` only when it might. */
export const gasCardDue = (rng, carrying, search = '') => {
  const pin = new URLSearchParams(search).get('gascard');
  if (carrying || pin === 'classic') return false;
  return pin === 'always' || rng.chance(1 / GAS_CARD_ODDS);
};

const clamp01 = (v) => Math.max(0, Math.min(1, v));

const CSS = `
#gas-card { position: fixed; left: 0; top: 0; width: 100vw; height: 100vh; z-index: 21; pointer-events: none; font-family: var(--game-font); }
body.is-paused #gas-card, body.replaying #gas-card, body.game-over #gas-card { visibility: hidden; }
${cardCss('#gas-card')}
`;

/** `taxiAt()` and `slotAt()` are where the two are on the screen, in CSS px. `onTurn` is it face up, `onLand(id)` it in the slot. */
export function createGasCard({ taxiAt, slotAt, onTurn = () => {}, onLand = () => {}, parent = document.body }) {
  let up = null;
  let styled = false;

  function clear() {
    up?.node.remove();
    up = null;
  }
  function draw() {
    const { ms, card, slot, size } = up;
    const B = GAS_CARD_BEATS;
    card.style.visibility = ms < B.out ? 'hidden' : '';
    if (ms < B.out) return;
    // Beside the slot, on the side with the city on it, and clear of the top of the screen.
    const at = { x: slot.x - size * CARD.w * 0.5 - 44, y: Math.max(size * CARD.h * 0.5 + 12, slot.y - size * CARD.h * 0.22) };
    let { x, y } = at, s = size, r = -4;
    const u = clamp01((ms - B.out) / B.rise), d = clamp01((ms - B.dive) / (B.hit - B.dive));
    if (d > 0) {
      const way = d * d;
      x += (slot.x - x) * way;
      y += (slot.y - y) * way - Math.sin(d * Math.PI) * 26;
      s *= 1 - 0.75 * way;
      r = -4 + 16 * d;
    } else if (u < 1) {
      const from = taxiAt(), way = 1 - (1 - u) ** 3;
      x = from.x + (x - from.x) * way;
      y = from.y + (y - from.y) * way - Math.sin(way * Math.PI) * 24;
      s *= 0.1 + 0.9 * way;
      r = -4 + (1 - way) * 160;
    }
    const flip = -Math.cos(clamp01((ms - B.turn) / B.turned) * Math.PI);
    up.front.style.visibility = flip >= 0 ? '' : 'hidden';
    up.rear.style.visibility = flip >= 0 ? 'hidden' : 'visible';
    if (flip < 0) aimBack(card, 20 + ms * 0.12, (ms / 900) % 1);
    card.style.transform = `translate(${x - CARD.w / 2}px, ${y - CARD.h / 2}px) rotate(${r}deg) scale(${s * Math.max(0.02, Math.abs(flip))}, ${s})`;
  }

  function finish() {
    if (!up) return;
    const { id } = up;
    clear();
    onLand(id);
  }

  return {
    deal(id = GAS_CARD) {
      clear();
      if (!styled) {
        styled = true;
        document.head.append(el('style', '', CSS));
      }
      const node = el('div');
      node.id = 'gas-card';
      const card = cardNode(id);
      card.style.visibility = 'hidden';
      node.append(card);
      parent.append(node);
      // Just over a third of the short side of a phone, either way up.
      const size = Math.min(1, Math.min(window.innerWidth, window.innerHeight) * 0.42 / CARD.h);
      up = { id, node, card, size, slot: slotAt(), front: card.children[0], rear: card.children[1], ms: 0, turned: false };
    },
    /** Every live frame. */
    update(dt) {
      if (!up) return;
      up.ms += dt * 1000;
      if (!up.turned && up.ms >= GAS_CARD_BEATS.turn) { up.turned = true; onTurn(up.id); }
      if (up.ms >= GAS_CARD_BEATS.hit) finish(); else draw();
    },
    /** In the slot this moment, wherever it had got to. */
    finish,
    isUp: () => Boolean(up),
    reset: clear,
  };
}
