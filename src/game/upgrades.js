/**
 * The garage shop's stock: what each part costs, what it does, which ones this taxi has, and which
 * are for sale this break.
 *
 * **Every break offers three parts, two useful and one fun, and one sealed pack with two more in it**
 * (Tyler, 2026-12-25: "start with 3 cards plus repair and have the pack unlock two more added to the
 * existing cards"). It was four parts and a paid roll of the dice for another four, which is still what
 * the classic menus sell (`pack: false`). Each is a **single buy** that changes the taxi and is on it for the rest
 * of the run: there are no levels. It replaced four fixed rows of three levels each, which sold every
 * player the same things in the same order (docs/gameplay-history.md).
 *
 * The parts on the car hang off `setParts` in geometry/taxi.js, by the ids here; the room they are sold
 * in is src/garage/. Pure and DOM-free like days.js, over whatever store and dice it is handed, so the
 * headless checks can buy things.
 *
 * **What the first ones do, and why those shapes.**
 * - The ram bar is double the hit points (Tyler, 2026-12-26), kept as half the damage of every hit
 *   (`armored`) so the smoke lines, the repair price and a bar bought half way through a wreck all go on
 *   reading one 0 to 100 scale. A graveyard wall costs it a quarter (`wallArmored`), and it clears cars
 *   out of the way (`plow`, sim/collisions.js). It used to halve small hits only, and nobody felt it.
 * - The motor raises the gas's top as well as Loco's, so it is felt between corners and not only on the
 *   button.
 * - The rocket engine is Loco Mode alone, faster still and much sooner (`loco`, `locoPull`), and it is Big Air
 *   off an arched bridge without a drift (`archAir`).
 * - The chrome wheels are what makes a drift pay its boost (`kick`; Tyler, 2026-12-28: "just Chromies"), and they
 *   charge a held one into a bigger kick (`DRIFT_CHARGE`, game/freedrive.js). Any taxi can slide. They used to be
 *   grip and a tighter circle, which only made the same corner tidier; Tyler wanted power slides. The monster
 *   wheels do not: they already smash cars, and each one flattened on a job steps the multiplier instead.
 * - The chameleon paint runs both of a cop's lose-the-taxi clocks at `SLIP` times the speed
 *   (game/patrol.js), and comes in a new set of colours every shift. It used to hold every rider's clock
 *   longer, which had nothing to do with being painted.
 */

export const REPAIR_ID = 'repair';
/**
 * `does` is the one line under it on its card (Tyler's own names and lines, 2026-12-28), and `about` the back of the card. `built` is whether the part works on the street yet: the
 * offer only draws from those, so nothing is sold that does nothing.
 *
 * **Prices are about half the first guess** (which was $60 to $200), so the first visit can buy something (Tyler,
 * 2026-12-27). Cash at the garage door, `tools/autoplay.mjs`'s perfect player over 40 cities, no combos: after shift 1
 * a median $11 at cruise (p10 $8) and $62 on Loco; after shift 2, $68 and $177. So a Loco player can have a $60 part at
 * once, most can by the second visit, and `STARTER` covers the rest.
 *
 * `spot` is a place on the taxi with room for one part (Tyler, 2026-12-25: "One at a time" on the back of the
 * roof; the trunk works the same way, for the magnet, the ejector seat and the spoiler, a taxi wears one hat, and one thing comes out of its exhaust). Buying one takes off whichever was there, with nothing back for it, and `short` is what the
 * invoice calls that. A part that was replaced is for sale again.
 *
 * `shift` marks a part that is good for one shift (Tyler, 2026-12-28), for the ones strong enough that owning them
 * for the run leaves it nothing to fear: at the next visit to the garage it falls off rusted and crumbles
 * (game/partfall.js). Everything else stays on until the run ends. What such a part goes on over comes back (`under`):
 * a part for the run lost to one that lasts a shift would be a trap. The monster wheels were $120, the glove
 * $100 and the ram bar $60 while they lasted.
 *
 * `odds` is how many tickets a part has in the draw of its kind, 1 if it does not say. The Chromies have 3 (Tyler,
 * 2026-12-30: "just boost their likelihood of showing up"): a stock taxi finds them in 45% of decks and 62% with the
 * pack opened, against 20% and 30% on one ticket.
 *
 * `needs` is the part a taxi has to have already before this one is dealt: the rocket engine is the step up from
 * the hot rod motor (Tyler, 2026-12-27: "upgrade from hotrod"), and goes on beside it.
 *
 * **`spot: 'item'` makes it an item** (Tyler, 2026-12-28: "one time use", "only one equipped per round", "auto used"):
 * the taxi carries one, in the slot over the gas (game/itemslot.js), it goes off once, and it is gone.
 * `tap` is one the player sets off, by tapping the slot (Tyler, later that day: "let the player tap the button to use
 * them when they want", and the extra life "can just be triggered automatically"). `ITEM_FIRE`, `startItem` and
 * `useItem` in main.js. `news` is the headline on its button. The oil is $30 against the $75 it was when it reloaded.
 */
export const PARTS = Object.freeze([
  { id: 'bar', name: 'Ram bar', kind: 'useful', cost: 40, does: ['Cruisin’ for a bruisin’'], shift: true,
    about: 'Twice the HP. Cars get shoved out of your way, and stone walls barely hurt. Wears out in one shift.', built: true },
  { id: 'engine', name: 'Hot rod motor', kind: 'useful', cost: 90, does: ['Yup, faster'],
    about: 'Quicker off the line, and a higher top speed. Loco Mode is faster too.', built: true },
  { id: 'jet', name: 'Rocket engine', kind: 'useful', cost: 150, does: ['Faster-er'], spot: 'trunk', short: 'rocket', needs: 'engine',
    about: 'A rocket sunk into a steel trunk. It fires with Loco Mode, and paints your hood red.', built: true },
  { id: 'tyres', name: 'Chromies', kind: 'useful', cost: 60, does: ['Bigger badder drifts'], spot: 'wheels', short: 'chrome', odds: 3,
    about: 'Brake through a turn, then let go for a boost. The longer you hold the drift, the longer it lasts.', built: true },
  { id: 'monster', name: 'Chonkers', kind: 'useful', cost: 60, does: ['Flattens cars'], spot: 'wheels', short: 'monsters', shift: true,
    about: 'Flatten cars on a job to build your multiplier. Not trucks. They wear out in one shift.', built: true },
  { id: 'glove', name: 'Sucker punch', kind: 'useful', cost: 60, does: ['Clears your path'], shift: true,
    about: 'Punches the car in front out of your way before you hit it. Wears out in one shift.', built: true },
  { id: 'magnet', name: 'Rider magnet', kind: 'useful', cost: 100, does: ['Riders fly to you'], spot: 'trunk', short: 'magnet',
    about: 'Pulls riders off the curb from down the street. They hang on the back for the ride.', built: true },
  { id: 'oil', name: 'Oil slick', kind: 'useful', cost: 30, does: ['Makes cops spin out'], spot: 'item', tap: true, short: 'oil slick', news: 'OIL!',
    about: 'Cop on your tail? Tap the button to pour oil behind you, once. They spin out and give up. So do you, if you drive on it.', built: true },
  { id: 'siren', name: 'Fake Bacon', kind: 'useful', cost: 25, does: ['Even cops are fooled'], spot: 'item', tap: true, short: 'siren', news: 'SIREN!',
    about: 'Tap the button and you pass for a cop for 10 seconds, once. Traffic pulls over, and the real ones stop chasing you.', built: true },
  { id: 'spoiler', name: 'Rear spoiler', kind: 'useful', cost: 60, does: ['Land jumps for a boost'], spot: 'trunk', short: 'spoiler',
    about: 'Land a jump off a bridge or a ramp and you come down with a burst of speed.', built: true },
  { id: 'life', name: '1UP', kind: 'useful', cost: 100, does: ['Drive recklessly'], spot: 'item', short: 'extra life', news: 'EXTRA!',
    about: 'Wreck the taxi and its ghost floats up to heaven. A brand new one appears on the spot. Good for one wreck.', built: true },
  { id: 'eject', name: 'Ejector seat', kind: 'fun', cost: 75, does: ['Blasts riders out'], spot: 'trunk', short: 'ejector',
    about: 'Riders sit out on your trunk. Get close and they blast off into their building.', built: true },
  { id: 'cham', name: 'Chameleon', kind: 'fun', cost: 75, does: ['Lose cops twice as fast'],
    about: 'Cops lose track of you twice as fast. New colors every shift.', built: true },
  { id: 'goose', name: 'Roof goose', kind: 'fun', cost: 40, does: ['A goose on the roof'], spot: 'roof', short: 'goose',
    about: 'When a cop gets close it squawks, and stuns them for a few seconds.', built: true },
  { id: 'disco', name: 'Disco ball', kind: 'fun', cost: 8, does: ['Sidewalks start dancing'], spot: 'roof', short: 'disco',
    about: 'People on the sidewalk stop and dance as you drive by.', built: true },
  { id: 'skis', name: 'Skis', kind: 'fun', cost: 8, does: ['Skis included'], spot: 'roof', short: 'ski rack',
    about: "It doesn't do anything. Not without a mountain.", built: true },
  { id: 'paint', name: 'Paint exhaust', kind: 'fun', cost: 25, does: ['Paints as you drive'], spot: 'pipe', short: 'paint exhaust',
    about: 'Paints the road behind you, everywhere you go. A new color every shift.', built: true },
  { id: 'sombrero', name: 'Sombrero', kind: 'fun', cost: 8, does: ['A very very big hat'], spot: 'hat', short: 'sombrero',
    about: "It doesn't do anything. It's a very big hat.", built: true },
  { id: 'beanie', name: 'Beanie', kind: 'fun', cost: 8, does: ['A cozy woolly hat'], spot: 'hat', short: 'beanie',
    about: "It doesn't do anything. But look how cozy.", built: true },
  { id: 'cowboy', name: 'Cowboy hat', kind: 'fun', cost: 8, does: ['Yee-haw, partner'], spot: 'hat', short: 'cowboy hat',
    about: "It doesn't do anything. You'll say howdy anyway.", built: true },
  { id: 'dog', name: 'Good boy', kind: 'fun', cost: 8, does: ['Watch the tongue'], spot: 'hat', short: 'dog ears',
    about: "It doesn't do anything. It's a very good taxi.", built: true },
  { id: 'mohawk', name: 'Mohawk', kind: 'fun', cost: 8, does: ['Punk rocket'], spot: 'hat', short: 'mohawk',
    about: "It doesn't do anything. It's got attitude.", built: true },
  { id: 'fez', name: 'Fez', kind: 'fun', cost: 8, does: ['Free tassel'], spot: 'hat', short: 'fez',
    about: "It doesn't do anything. The tassel swings, though.", built: true },
  // Never for sale (`found`): the drive-through hands it over (game/burgerhat.js).
  { id: 'burger', name: 'Burger hat', kind: 'fun', cost: 0, does: ['Hold the pickles'], spot: 'hat', short: 'burger hat',
    about: "It doesn't do anything. Smells great, though.", built: true, found: true },
].map((p) => Object.freeze(p)));
/**
 * What the hats, the disco ball and the ski rack cost: the pay for the shortest ride there is (`priceFor` a block, game/fares.js),
 * which is all a cleared shift 1 promises. The first deck of a run deals one of them as its fun card, so
 * there is always a card the player can pay for.
 */
export const STARTER = 8;
/** What the first deck of a run leaves out: every fun part dearer than that. */
const NOT_FIRST = PARTS.filter((p) => p.kind === 'fun' && p.cost > STARTER).map((p) => p.id);
/** Whether `id` is good for one shift and no more. `?wearout=classic` keeps every part for the run. */
export function wearsOut(id, search = globalThis.window?.location?.search ?? '') {
  return Boolean(partOf(id)?.shift) && new URLSearchParams(search).get('wearout') !== 'classic';
}
/** What fitting `id` to a taxi with `parts` would take off it: another part's id, or null. */
export function replaces(parts, id) {
  const spot = partOf(id)?.spot;
  return (spot && PARTS.find((p) => p.spot === spot && p.id !== id && parts[p.id])?.id) || null;
}
/** The one-use item a taxi with `parts` is carrying, or null. */
export const itemOn = (parts) => PARTS.find((p) => p.spot === 'item' && parts[p.id])?.id ?? null;
/** `parts` with `id` on as well, and off it whatever was in the way. */
export function withPart(parts, id) {
  const old = replaces(parts, id);
  return { ...parts, ...(old ? { [old]: 0 } : null), [id]: 1 };
}
/** Whether a taxi with `parts` can be sold `p`: built, something the garage sells at all, not on it already, and with what it `needs` under it. */
const sells = (p, parts) => p.built && !p.found && !parts[p.id] && (!p.needs || parts[p.needs] > 0);
/** How many of each kind the dice show, while there are that many left to sell: the classic menus' offer. */
export const OFFER = Object.freeze({ useful: 2, fun: 2 });
/** The deck's: what is dealt at the door, and what is in the pack. Short of one kind, the other fills in. */
export const DEALT = Object.freeze({ useful: 2, fun: 1 });
export const PACKED = Object.freeze({ useful: 1, fun: 1 });
/**
 * The $1 store: everything the garage sells for $1, parts, dice and repairs alike, for testing (Tyler,
 * 2026-12-25). It is the settings page's hidden `dollarStore` row (game/settings.js). Read from storage
 * on every ask rather than off a settings object: the shop is a page of its own in a frame, kept between
 * visits (game/garageshop.js), and its copy of the settings would be the ones it loaded with.
 */
export function dollarStore() {
  try { return JSON.parse(localStorage.getItem('simTaxi.settings') ?? 'null')?.dollarStore === true; } catch { return false; }
}
export const partOf = (id) => PARTS.find((p) => p.id === id);
export const partPrice = (id) => (dollarStore() ? 1 : partOf(id).cost);

/** The pack: $20. The dice: $20, and $20 more each time in the same break, so rolling for one part gets dear. */
export const REROLL_STEP = 20;
export const rerollPrice = (rolls) => (dollarStore() ? 1 : REROLL_STEP * (rolls + 1));

const isHat = (id) => partOf(id)?.spot === 'hat';
/**
 * `pool` with one hat left in it, any of them. The hats do nothing, and there are six of them to six other fun
 * parts: a ticket each would make half of the fun cards a hat, and one between them is one in seven, near what it was with the sombrero alone.
 */
function oneHat(rng, pool, id = (p) => p) {
  const hats = pool.filter((p) => isHat(id(p)));
  if (hats.length < 2) return pool;
  const keep = hats[rng.int(0, hats.length - 1)];
  return pool.filter((p) => p === keep || !hats.includes(p));
}
/**
 * The parts to sell a taxi that has `parts`, useful ones first. `last` is what the dice were rolled to
 * be rid of: it comes back only where there is nothing else left to show.
 */
export function drawOffer(rng, parts, last = []) {
  return Object.entries(OFFER).flatMap(([kind, count]) => {
    const pool = PARTS.filter((p) => p.kind === kind && sells(p, parts)).map((p) => p.id);
    const picked = [];
    for (const some of [pool.filter((id) => !last.includes(id)), pool.filter((id) => last.includes(id))]) {
      const from = oneHat(rng, picked.some(isHat) ? some.filter((id) => !isHat(id)) : some);
      while (from.length && picked.length < count) picked.push(from.splice(rng.int(0, from.length - 1), 1)[0]);
    }
    return picked;
  });
}
/** What is left to deal beside the cards in `not`: a second hat never is. */
const undealt = (parts, not) => PARTS.filter((p) => sells(p, parts) && !not.includes(p.id) && !(isHat(p.id) && not.some(isHat)));
/** `pool` with each part in it once for every ticket it has (`odds`). */
const tickets = (pool) => pool.flatMap((p) => Array(p.odds ?? 1).fill(p));
/** `count` of the parts for sale to a taxi that has `parts`, none of them in `not`. */
export function drawParts(rng, parts, count, not = []) {
  const pool = oneHat(rng, undealt(parts, not), (p) => p.id);
  const take = (from) => {
    const drum = tickets(from);
    return pool.splice(pool.indexOf(drum[rng.int(0, drum.length - 1)]), 1)[0].id;
  };
  const ids = [];
  let spare = 0;
  for (const [kind, n] of Object.entries(count)) {
    for (let i = 0; i < n; i++) {
      const from = pool.filter((p) => p.kind === kind);
      if (from.length) ids.push(take(from)); else spare++;
    }
  }
  while (spare-- > 0 && pool.length) ids.push(take(pool));
  return ids;
}
/**
 * The part an off-duty event is won for (game/eventprize.js), or null with nothing left to win: any the garage could
 * deal, by the same tickets, but for three things. It is never one of the $8 jokes, which is no pay for outrunning the
 * police. It never takes another part off the taxi, since the player has not asked for it. And a part it `needs` is as
 * needed here. `kept` is what was won before and is waiting in the garage.
 */
export function drawPrize(rng, parts, owned = parts, kept = []) {
  const drum = tickets(PARTS.filter((p) => sells(p, owned) && !kept.includes(p.id) && p.cost > STARTER && !replaces(parts, p.id)));
  return drum.length ? drum[rng.int(0, drum.length - 1)].id : null;
}
/** Whether a pack could hold anything beside the cards dealt. */
export const canOpen = (parts, ids) => undealt(parts, ids).length > 0;
/** Whether a roll could show anything that is not on the invoice already. */
export const canReroll = (parts, ids) => PARTS.some((p) => sells(p, parts) && !ids.includes(p.id));

/**
 * A repair, the same however much of the car is missing (Tyler, 2026-12-30). It was $10 to $40 by the damage,
 * which charged the most after a rough shift, when there is the least to pay it with.
 */
export const REPAIR_COST = 25;
export function repairPrice(health) {
  if (health >= 1) return 0;
  if (dollarStore()) return 1;
  return REPAIR_COST;
}

// What each is worth: the top step of the levels they used to have, since one buy has to be felt.
const ARMOR = 0.5;
const WALL_ARMOR = 0.25;
const TOP = 1.18;
const PULL = 1.35;
const SLIP = 2;
// The rocket's, over whatever the motor makes of them and on Loco alone, so the button is what it changes.
const LOCO = 1.14;
const LOCO_PULL = 1.6;

/**
 * `damage` as the ram bar leaves it. `bar` is whether there is one. Not rounded: a head-on is 49, and half
 * of that rounded up is a wreck on the fourth, where double the HP is a wreck on the fifth.
 */
export const armored = (damage, bar) => (bar ? damage * ARMOR : damage);
/** The same for a graveyard wall, which is the thing a ram bar is for. */
export const wallArmored = (damage, bar) => (bar ? damage * WALL_ARMOR : damage);

/** What a set of parts does to the drive: multipliers on the stock car's own numbers. */
export function gearFor({ bar, engine, jet, tyres, cham }) {
  return {
    armor: bar ? 1 : 0, top: engine ? TOP : 1, pull: engine ? PULL : 1,
    loco: jet ? LOCO : 1, locoPull: jet ? LOCO_PULL : 1, archAir: Boolean(jet),
    slide: Boolean(tyres), kick: Boolean(tyres), slip: cham ? SLIP : 1,
  };
}

export const PARTS_KEY = 'simtaxi.parts';
// A 1 or a 0 each, one to a spot, the last one named. A car saved when the parts had levels keeps the ones it had.
const clean = (raw) => Object.keys(raw ?? {}).filter((id) => partOf(id) && raw[id] > 0)
  .reduce(withPart, Object.fromEntries(PARTS.map(({ id }) => [id, 0])));

/**
 * The parts on this taxi, and the offer they were picked from. In Story they are saved the moment they
 * are paid for and stay on for good, through a failed day and into the next week. In Arcade every run
 * starts stock (`load(false)`) and nothing is written: the score table would otherwise be ranking garages.
 */
export function createTaxiParts(store, { pack = true } = {}) {
  let parts = clean(null);
  let saves = false;
  // What each part that wears out went on over, by its id: put back when it goes, and not for sale until then.
  let under = {};
  // The break each of those was bought in, which it outlasts.
  let bought = {};
  const bolt = (id) => {
    const old = replaces(parts, id);
    if (old && wearsOut(id)) under[id] = old;
    else delete under[old];
    parts = withPart(parts, id);
    bought[id] = offer?.key;
  };
  const owned = () => Object.values(under).reduce((all, id) => ({ ...all, [id]: 1 }), parts);
  let offer = null;
  // Won and not put on yet ("use later", game/eventprize.js): free in every offer until it is.
  let kept = [];
  const waiting = () => kept.filter((id) => sells(partOf(id), owned()));
  // No deck dealt yet this run.
  let first = true;
  const showing = () => {
    const free = waiting();
    const seen = [...kept, ...offer.ids];
    return {
      free, ids: [...free, ...offer.ids.filter((id) => !parts[id] && !kept.includes(id))],
      reroll: (pack ? !offer.rolls && canOpen(owned(), seen) : canReroll(owned(), seen)) ? rerollPrice(offer.rolls) : null,
    };
  };
  return {
    parts: () => ({ ...parts }),
    level: (id) => parts[id] ?? 0,
    gear: () => gearFor(parts),
    /** Start a run: the saved car, or a stock one. `save` false plays the saved car without writing. */
    load(saved, save = saved) {
      saves = save;
      offer = null;
      first = true;
      under = {};
      bought = {};
      kept = [];
      if (!saved) { parts = clean(null); return; }
      try { parts = clean(JSON.parse(store?.getItem(PARTS_KEY) ?? 'null')); } catch { parts = clean(null); }
    },
    /** Bolt on each of `ids`, and take off what one of them replaces. */
    fit(ids) {
      for (const id of ids) if (partOf(id)) bolt(id);
      kept = kept.filter((id) => !ids.includes(id));
      if (saves) try { store?.setItem(PARTS_KEY, JSON.stringify(parts)); } catch { /* see read() in days.js */ }
    },
    /** One torn off by a crash (game/partloss.js) or worn out: for sale again, with nothing back for it but what it went on over. */
    lose(id) {
      if (!partOf(id)) return;
      parts = { ...parts, [id]: 0, ...(under[id] ? { [under[id]]: 1 } : null) };
      delete under[id];
      if (saves) try { store?.setItem(PARTS_KEY, JSON.stringify(parts)); } catch { /* see read() in days.js */ }
    },
    /**
     * Back at the garage, in the break `key`: the ids of what has worn out since it was bought, now off the car, and
     * what they covered is back on. Coming in twice in one break wears nothing out.
     */
    wearOut(key) {
      const ids = PARTS.map((p) => p.id).filter((id) => parts[id] && wearsOut(id) && bought[id] !== key);
      for (const id of ids) this.lose(id);
      return ids;
    },
    /** What an event won right now would put on it (`drawPrize`). */
    prize: (rng) => drawPrize(rng, parts, owned(), kept),
    /** Leave one that was won at the garage, to be put on for nothing on any visit. For this run: it is never saved. */
    keep(id) { if (partOf(id) && !kept.includes(id)) kept = [...kept, id]; },
    /** What is waiting there. */
    kept: () => [...kept],
    /** Any set of parts, for the tools: on the car, never in the store. */
    put(next) { for (const id of Object.keys(next)) if (partOf(id)) { if (next[id] > 0) bolt(id); else { parts = { ...parts, [id]: 0 }; delete under[id]; } } },
    /** What `ids` cost right now. */
    bill: (ids, health) => ids.reduce((sum, id) => sum
      + (id === REPAIR_ID ? repairPrice(health) : parts[id] || kept.includes(id) ? 0 : partPrice(id)), 0),
    /**
     * What is for sale: `{ ids, free, reroll }`, `free` the ones of them that were won and cost nothing, first in the list, `reroll` the price of the pack, or the dice, or null when there is
     * nothing new to show or the pack has been opened. `key` names the break. **The offer stands for the whole of it**, so driving out and
     * back in is not a free roll.
     */
    offer(key, rng) {
      if (offer?.key !== key) {
        offer = { key, ids: pack ? drawParts(rng, owned(), DEALT, first ? [...NOT_FIRST, ...kept] : kept) : drawOffer(rng, owned(), kept), rolls: 0 };
        first = false;
      }
      return showing();
    },
    /** Open the break's one pack, which adds to the offer, or roll the dice on it. Whoever calls it has taken the money. */
    reroll(rng) {
      offer = { ...offer, ids: pack ? [...offer.ids, ...drawParts(rng, owned(), PACKED, [...kept, ...offer.ids])] : drawOffer(rng, owned(), [...kept, ...offer.ids]), rolls: offer.rolls + 1 };
      return showing();
    },
    clear() {
      parts = clean(null);
      under = {};
      bought = {};
      offer = null;
      kept = [];
      first = true;
      try { store?.removeItem(PARTS_KEY); } catch { /* soft */ }
    },
  };
}
