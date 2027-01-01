/**
 * The card an off-duty event is won for: a shop part, free, put on the taxi where it stands or kept for the garage.
 *
 * Tyler, 2027-01-01: "instead of just cash, doing an event might also unlock a random card for you ... maybe you
 * complete the bank robbery and we show you the end of the event and you earn some cash and you get some Chromies".
 * An event already costs the visit to the garage (it ends the break), so this is what is on the other side of that.
 *
 * The city stands still, as it does under any of the papers: the card comes up out of the taxi face down and turns over
 * beside the good news, over two buttons (Tyler, off the canvas, later that day). **Equip** sends it back in: the camera
 * closes in, the taxi hops, turns once round in the air, and comes down with the part on. That is the answer to there
 * being no lift to put it on: the hop is the lift. Then it is the page on the move, where the part has one, with
 * nothing in between ("we'll show the chromies then show the move unlocked screen"). **Use later** sends it off to
 * the garage, where it is free and waits to be put on (`keep` in upgrades.js). The first version went on at any tap.
 *
 * This module is the paper, the card, and the clock they share with the taxi. What the taxi and the camera do off
 * that clock is main.js `prizeFrame`; what may be won is upgrades.js `prize`. `?eventcard=classic` pays cash alone.
 */
import { PALETTE } from '../palette.js';
import { partOf } from './upgrades.js';
import { cardPicture } from './itemslot.js';
import { CARD, CARD_COLORS, CARD_DOTS } from './garagecards.js';
import { BACK_CSS, aimBack, foilBack } from './cardback.js';
import { createStage, el, tornSheet, billPile, fitHeadline } from './newsprint.js';

/** In ms of the prize's own clock, which a pause holds. Up to `arm` from its start, and the rest from the button. */
export const PRIZE_BEATS = Object.freeze({
  /** The sim's slide to a stop. */
  down: 350,
  /** The card out of the taxi's roof, and how long it takes to its place. */
  out: 700, rise: 620,
  /** Face up. */
  turn: 1400, turned: 340,
  /** The buttons land, and when they count. */
  ask: 1780, arm: 1950,
  /** From Equip: the card sets off, and is in the taxi. */
  dive: 120, hit: 620,
  /** The taxi leaves the road, and is back on it. */
  hop: 330, land: 1000,
  /** The end of it: long enough stood there to be looked at. */
  end: 2100,
  /** From Use later: the card is at the garage, and the end of that. */
  away: 700, kept: 1700,
  /** The sim back up. */
  up: 450,
});

const clamp01 = (v) => Math.max(0, Math.min(1, v));
const smooth = (u) => u * u * (3 - 2 * u);
// Barely past its size (4%): a card this big going further leaves the top of a phone.
const outBack = (u) => 1 + 2 * (u - 1) ** 3 + (u - 1) ** 2;

/** How high the taxi is (0 to 1), how far round it has turned (0 to 1) and how squashed it is, `ms` after Equip. Pure. */
export function prizeHop(ms) {
  const { hop, land } = PRIZE_BEATS;
  const u = clamp01((ms - hop) / (land - hop));
  const crouch = ms < hop ? Math.sin(clamp01((ms - hop + 190) / 190) * Math.PI) * 0.1 : 0;
  const after = (ms - land) / 1000;
  const settle = after > 0 ? 0.2 * Math.exp(-7 * after) * Math.cos(21 * after) : 0;
  return { up: 4 * u * (1 - u), turn: smooth(u), squash: crouch + settle };
}
/** The sim's time scale, `ms` in, `over` being when it was let go (or Infinity). Pure. */
export const prizeScale = (ms, over = Infinity) => (ms < over ? clamp01(1 - ms / PRIZE_BEATS.down) : clamp01((ms - over) / PRIZE_BEATS.up));

/** Stage px, on the two stages (newsprint.js): the paper's two strips, the card's middle and size, the two buttons and the line that says it is saved. */
const LAY = {
  wide: { a: { x: 50, y: 106, w: 320, h: 78 }, b: { x: 196, y: 180, w: 176, h: 50 }, card: { x: 630, y: 146, s: 0.74 }, yes: { x: 420, y: 312, w: 190, h: 52 }, no: { x: 640, y: 318, w: 150, h: 46 }, name: { x: 272, y: 286, w: 300, h: 62 } },
  tall: { a: { x: 35, y: 96, w: 320, h: 78 }, b: { x: 179, y: 170, w: 176, h: 50 }, card: { x: 195, y: 450, s: 0.86 }, yes: { x: 22, y: 640, w: 190, h: 52 }, no: { x: 222, y: 645, w: 150, h: 46 }, name: { x: 45, y: 520, w: 300, h: 62 } },
};

const CSS = `
#event-prize { position: fixed; left: 0; top: 0; width: 100vw; height: 100vh; z-index: 46; }
body.steer-stick #event-prize { pointer-events: none; }
body.is-paused #event-prize { visibility: hidden; }
#event-prize .strip-mast { left: 18px; right: 18px; top: 6px; border-bottom-width: 1.5px; padding-bottom: 1px; }
#event-prize .strip-mast .press-name { font-size: 12px; line-height: 15px; }
#event-prize .strip-mast span:last-child { font-size: 10px; line-height: 14px; }
#event-prize .strip .press-headline { left: 18px; top: 20px; font-size: 42px; line-height: 50px; }
#event-prize .prize-cash { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; gap: 10px; font-size: 27px; font-weight: 700; }
#event-prize .prize-name { opacity: 0; }
#event-prize .prize-name.is-on { opacity: 1; animation: strip-slap-a .385s both; }
#event-prize .prize-name b { position: absolute; left: 0; right: 0; top: 3px; text-align: center; font: 400 32px/38px var(--press-headline); letter-spacing: .5px; text-transform: uppercase; }
#event-prize .prize-name span { position: absolute; left: 0; right: 0; top: 37px; text-align: center; font-size: 14px; line-height: 18px; font-weight: 600; }
#event-prize .prize-pick { position: absolute; padding: 0; border: 0; background: none; color: ${PALETTE.pressInk}; cursor: pointer; pointer-events: auto; visibility: hidden;
  font: 400 29px/52px var(--press-headline); letter-spacing: .5px; text-transform: uppercase; white-space: nowrap; transition: scale .1s; }
#event-prize .prize-pick.is-on { visibility: visible; animation: shop-paper-in .24s cubic-bezier(.3, 1.5, .5, 1) both; }
#event-prize .prize-pick.is-no { font-size: 25px; line-height: 46px; }
#event-prize .prize-pick > svg { position: absolute; left: 0; top: 0; overflow: visible; filter: drop-shadow(0 4px 5px rgba(0, 0, 0, .42)); }
#event-prize .prize-pick > span { position: relative; pointer-events: none; }
#event-prize .prize-pick::after { content: ''; position: absolute; inset: -10px -9px; }
#event-prize .is-leaving .prize-pick { pointer-events: none; animation: none; opacity: 0; scale: .9; transition: opacity .12s, scale .12s; }
#event-prize .is-leaving .prize-pick.is-picked { scale: 1.08; transition: opacity .2s .08s, scale .08s; }
#event-prize .gc-card { position: absolute; left: 0; top: 0; width: ${CARD.w}px; height: ${CARD.h}px; color: ${CARD_COLORS.ink}; will-change: transform; filter: drop-shadow(0 12px 12px rgba(0, 0, 0, .42)); }
#event-prize :is(.gc-front, .gc-rear) { position: absolute; inset: 0; box-sizing: border-box; border-radius: 21px; background: ${CARD_COLORS.card}; text-align: center; }
#event-prize .gc-art { position: absolute; left: 9px; top: 9px; width: 240px; height: 240px; border-radius: 15px; background-image: url("${CARD_DOTS}"); background-size: 100% 100%; overflow: hidden; }
#event-prize .gc-art img { position: absolute; inset: 0; width: 100%; height: 100%; }
#event-prize .gc-name { position: absolute; left: 0; right: 0; top: 257px; font-size: 30px; line-height: 34px; font-weight: 700; letter-spacing: -.5px; white-space: nowrap; }
#event-prize .gc-does { position: absolute; left: 0; right: 0; top: 293px; font-size: 20px; line-height: 26px; font-weight: 500; color: ${CARD_COLORS.soft}; white-space: nowrap; }
${BACK_CSS.replaceAll('#garage-ui', '#event-prize')}
`;

/**
 * `taxiAt()` and `garageAt()` are where the two are on the screen, in CSS px. `onEquip`, `onHit` (the card is in: the
 * part goes on) and `onLand` are the taxi's cues, `onKeep` is Use later, and `onDone(id, equipped)` is the sim being let go.
 */
export function createEventPrize({ taxiAt, garageAt, onEquip = () => {}, onHit = () => {}, onLand = () => {}, onKeep = () => {}, onDone = () => {}, parent = document.body }) {
  let up = null;
  let styled = false;

  function clear() {
    if (!up) return;
    cancelAnimationFrame(up.raf);
    window.removeEventListener('keydown', onKey, true);
    up.stage.close();
    up.node.remove();
    document.body.classList.remove('strips-up');
    up = null;
  }
  const paused = () => document.body.classList.contains('is-paused');
  function choose(equip) {
    if (!up || up.tapped !== Infinity || up.ms < PRIZE_BEATS.arm || paused()) return;
    up.tapped = up.ms;
    up.equip = equip;
    (equip ? up.yes : up.no).classList.add('is-picked');
    up.node.classList.add('is-leaving');
    up.stage.node.classList.add('is-leaving');
    (equip ? onEquip : onKeep)(up.id);
  }
  // Loco's key and the brake's, which are what a pad's two nearest buttons press (game/gamepad.js). Steering picks nothing.
  const KEYS = { Space: true, Enter: true, KeyB: false };
  const onKey = (event) => { if (!event.repeat && event.code in KEYS) choose(KEYS[event.code]); };
  function button(words, equip, { x, y, w, h }, colour, seed, turn) {
    const b = el('button', `prize-pick${equip ? '' : ' is-no'}`);
    b.type = 'button';
    b.style.cssText = `left:${x}px;top:${y}px;width:${w}px;height:${h}px;rotate:${turn}deg`;
    b.append(tornSheet(w, h, colour, seed, equip, 0), el('span', '', words));
    // Down and not up, like everything else the thumb does here, and none of it for the stick underneath.
    b.addEventListener('pointerdown', (event) => { event.preventDefault(); event.stopPropagation(); choose(equip); });
    b.addEventListener('click', () => choose(equip));
    return b;
  }

  /** Somewhere on the screen, in the stage's own px. */
  function onStage(p) {
    const box = up.stage.node.getBoundingClientRect();
    const k = box.width / up.stage.w || 1;
    return { x: (p.x - box.left) / k, y: (p.y - box.top) / k };
  }
  function drawCard() {
    const { ms, tapped, card, lay } = up;
    const B = PRIZE_BEATS;
    const at = lay.card;
    let x = at.x, y = at.y, s = at.s, r = 3, flip = 1;
    const since = ms - tapped;
    if (since >= (up.equip ? B.hit : B.away)) { card.style.visibility = 'hidden'; return; }
    if (ms < B.out) { card.style.visibility = 'hidden'; return; }
    card.style.visibility = '';
    if (since < 0) {
      const u = clamp01((ms - B.out) / B.rise);
      const from = onStage(taxiAt());
      const e = outBack(u);
      const way = 1 - (1 - u) ** 3;
      x = from.x + (at.x - from.x) * way;
      y = from.y + (at.y - from.y) * way - Math.sin(way * Math.PI) * 24;
      s = at.s * Math.max(0.05, 0.08 + 0.92 * e);
      r = 3 - (1 - way) * 200;
      flip = ms < B.turn ? -1 : -Math.cos(clamp01((ms - B.turn) / B.turned) * Math.PI);
      if (u === 1) y += Math.sin((ms - B.out - B.rise) / 620) * 3 * clamp01((ms - B.turn - B.turned) / 400);
    } else if (!up.equip) {
      // To the garage, or off the edge of the screen on its way there.
      const u = clamp01((since - B.dive) / (B.away - B.dive));
      const to = onStage(garageAt());
      const far = Math.hypot(to.x - at.x, to.y - at.y) || 1;
      const most = Math.min(1, 900 / far);
      const way = u ** 1.8 * most;
      x = at.x + (to.x - at.x) * way;
      y = at.y + (to.y - at.y) * way - Math.sin(clamp01(since / (B.dive * 2)) * Math.PI) * 10 - Math.sin(u * Math.PI) * 30;
      s = at.s * (1 - 0.8 * u);
      r = 3 - 26 * u;
    } else {
      // Back a little first, then in.
      const u = clamp01((since - B.dive) / (B.hit - B.dive));
      const to = onStage(taxiAt());
      const back = Math.sin(clamp01(since / (B.dive * 2)) * Math.PI) * 14;
      const way = u ** 2.4;
      x = at.x + (to.x - at.x) * way;
      y = at.y + (to.y - at.y) * way - back - Math.sin(u * Math.PI) * 46;
      s = at.s * (1 - 0.86 * u ** 1.5);
      r = 3 - 380 * u ** 2;
    }
    const face = flip >= 0;
    up.front.style.visibility = face ? '' : 'hidden';
    up.rear.style.visibility = face ? 'hidden' : 'visible';
    if (!face) aimBack(card, 20 + ms * 0.12, (ms / 900) % 1);
    card.style.transform = `translate(${x - CARD.w / 2}px, ${y - CARD.h / 2}px) rotate(${r}deg) scale(${s * Math.max(0.02, Math.abs(flip))}, ${s})`;
  }
  function step(now) {
    const own = up;
    if (!own) return;
    if (!paused()) own.ms += Math.min(100, Math.max(0, now - own.last));
    own.last = now;
    const since = own.ms - own.tapped;
    const cue = (name, at, run) => { if (since >= at && !own.cued.has(name)) { own.cued.add(name); run(); } };
    drawCard();
    if (own.ms >= PRIZE_BEATS.ask && !own.cued.has('ask')) { own.cued.add('ask'); own.yes.classList.add('is-on'); own.no.classList.add('is-on'); }
    if (own.equip) {
      cue('hit', PRIZE_BEATS.hit, () => onHit(own.id));
      cue('land', PRIZE_BEATS.land, () => onLand(own.id));
    } else cue('name', PRIZE_BEATS.dive, () => own.name.classList.add('is-on'));
    if (up !== own) return;
    if (since >= (own.equip ? PRIZE_BEATS.end : PRIZE_BEATS.kept) && own.over === Infinity) {
      own.over = own.ms;
      own.name.style.cssText += ';transition:opacity .2s;opacity:0;animation:none';
      document.body.classList.remove('strips-up');
      onDone(own.id, own.equip);
      if (up !== own) return;
    }
    if (own.ms >= own.over + PRIZE_BEATS.up) { clear(); return; }
    own.raf = requestAnimationFrame(step);
  }

  return {
    /** `{ id, title, earned }`: the part, the event's headline and what it paid in cash. */
    show({ id, title, earned }) {
      clear();
      if (!styled) {
        styled = true;
        document.head.append(el('style', '', CSS));
      }
      const part = partOf(id);
      const node = el('div');
      node.id = 'event-prize';
      node.setAttribute('role', 'status');
      node.setAttribute('aria-label', `${title} $${earned} earned, and a free part: ${part.name}. Equip it now or use it later.`);
      parent.append(node);
      const stage = createStage(node);
      const lay = stage.tall ? LAY.tall : LAY.wide;
      const strip = (cls, { x, y, w, h }, colour, seed, dots) => {
        const box = el('div', `strip ${cls}`);
        box.style.cssText = `left:${x}px;top:${y}px;width:${w}px;height:${h}px`;
        box.append(tornSheet(w, h, colour, seed, dots, 24));
        stage.node.append(box);
        return box;
      };
      const a = strip('strip-a', lay.a, PALETTE.pressGreen, 47, true);
      a.style.color = PALETTE.pressInk;
      const mast = el('div', 'strip-mast');
      mast.append(el('span', 'press-name', 'The Daily Fare'), el('span', '', 'Good news edition'));
      const headline = el('div', 'press-headline', title);
      a.append(mast, headline);
      const b = strip('strip-b', lay.b, PALETTE.pressPaper, 54, false);
      const cash = el('div', 'prize-cash');
      cash.append(billPile(44), el('span', '', `$${earned}`));
      b.append(cash);

      const card = el('div', 'gc-card');
      card.innerHTML = `<div class="gc-front"><div class="gc-art" style="background-color:${CARD_COLORS[part.kind]}"><img alt="" draggable="false" src="${cardPicture(id)}"></div>
        <div class="gc-name"></div><div class="gc-does"></div></div><div class="gc-rear"></div>`;
      card.querySelector('.gc-name').textContent = part.name;
      card.querySelector('.gc-does').textContent = part.does[0];
      foilBack(card);
      card.style.visibility = 'hidden';
      const name = el('div', 'strip prize-name');
      name.style.cssText = `left:${lay.name.x}px;top:${lay.name.y}px;width:${lay.name.w}px;height:${lay.name.h}px;color:${PALETTE.pressInk}`;
      name.append(tornSheet(lay.name.w, lay.name.h, PALETTE.pressYellow, 21, true, 0), el('b', '', 'Saved for the garage'), el('span', '', 'Free on your next visit'));
      const yes = button('Equip', true, lay.yes, PALETTE.pressYellow, 61, -2);
      const no = button('Use later', false, lay.no, PALETTE.pressPaper, 33, 1.5);
      stage.node.append(card, name, yes, no);
      up = { id, node, stage, lay, card, name, yes, no, equip: false, front: card.children[0], rear: card.children[1], ms: 0, last: performance.now(), tapped: Infinity, over: Infinity, raf: 0, cued: new Set() };
      // Off to the left, away from the card: to the right they would cross it on its way into the taxi.
      for (const s of [a, b]) s.style.setProperty('--fly', `${-Math.round(lay.a.x + lay.a.w + 320)}px`);
      fitHeadline(headline, lay.a.w - 36);
      document.body.classList.add('strips-up');
      window.addEventListener('keydown', onKey, true);
      step(performance.now());
    },
    isUp: () => Boolean(up),
    /** The controls are off the screen until the sim is let go. */
    hidesControls: () => Boolean(up) && up.over === Infinity,
    /** Ms since Equip, or null: before it, and once it is all over. */
    since: () => (up?.equip && up.over === Infinity ? up.ms - up.tapped : null),
    scale: () => (up ? prizeScale(up.ms, up.over) : 1),
    reset: clear,
  };
}
