/**
 * The garage shop's stock: what each part costs, what it does, which ones this taxi has, and which
 * four are on the invoice.
 *
 * **Every break offers two useful parts and two fun ones, and a paid roll of the dice for another
 * four** (Tyler, 2026-12-24). Each is a **single buy** that changes the taxi and is on it for the rest
 * of the run: there are no levels. It replaced four fixed rows of three levels each, which sold every
 * player the same things in the same order (docs/gameplay-history.md).
 *
 * The parts on the car hang off `setParts` in geometry/taxi.js, by the ids here; the room they are sold
 * in is src/garage/. Pure and DOM-free like days.js, over whatever store and dice it is handed, so the
 * headless checks can buy things.
 *
 * **What the first ones do, and why those shapes.**
 * - The ram bar takes half off *small* hits and nothing off big ones (`armored`). More raw hit points
 *   would have made a flat-out T-bone survivable, and Tyler wants big fast hits to stay deadly: what the
 *   bar buys is a scrappier drive, not permission to run reds.
 * - The motor raises the gas's top as well as Loco's, so it is felt between corners and not only on the
 *   button. The wheels tighten the turn as well as the grip: grip alone only moves the speed a slide
 *   starts at.
 * - The chameleon paint holds every rider's clock longer. A fare multiplier was the other idea and it
 *   pays for itself, which makes buying it first the only right answer.
 */

export const REPAIR_ID = 'repair';
/**
 * `does` is the invoice's two short lines. `built` is whether the part works on the street yet: the
 * offer only draws from those, so nothing is sold that does nothing. **Prices are a first guess.**
 */
export const PARTS = Object.freeze([
  { id: 'bar', name: 'Ram bar', kind: 'useful', cost: 120, does: ['Bumps cost', 'half the HP'], built: true },
  { id: 'engine', name: 'Hot rod motor', kind: 'useful', cost: 180, does: ['Faster gas,', 'faster Loco'], built: true },
  { id: 'tyres', name: 'Chrome wheels', kind: 'useful', cost: 120, does: ['More grip,', 'tighter turns'], built: true },
  { id: 'glove', name: 'Boxing glove', kind: 'useful', cost: 200, does: ['Punches cars', 'out of the way'], built: false },
  { id: 'magnet', name: 'Rider magnet', kind: 'useful', cost: 200, does: ['Riders fly off', 'the curb to you'], built: false },
  { id: 'eject', name: 'Ejector seat', kind: 'fun', cost: 150, does: ['Drop off without', 'stopping'], built: false },
  { id: 'cham', name: 'Chameleon', kind: 'fun', cost: 150, does: ['Riders wait', 'longer'], built: true },
  { id: 'goose', name: 'Roof goose', kind: 'fun', cost: 90, does: ['Honks. Bites', 'who chases you'], built: false },
  { id: 'disco', name: 'Disco sign', kind: 'fun', cost: 60, does: ['Sidewalks', 'start dancing'], built: false },
].map((p) => Object.freeze(p)));
/** How many of each kind an offer holds, while there are that many left to sell. */
export const OFFER = Object.freeze({ useful: 2, fun: 2 });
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

/** The dice: $20, and $20 more each time in the same break, so rolling for one part gets dear. */
export const REROLL_STEP = 20;
export const rerollPrice = (rolls) => (dollarStore() ? 1 : REROLL_STEP * (rolls + 1));

/**
 * The parts to sell a taxi that has `parts`, useful ones first. `last` is what the dice were rolled to
 * be rid of: it comes back only where there is nothing else left to show.
 */
export function drawOffer(rng, parts, last = []) {
  return Object.entries(OFFER).flatMap(([kind, count]) => {
    const pool = PARTS.filter((p) => p.built && p.kind === kind && !parts[p.id]).map((p) => p.id);
    const picked = [];
    for (const from of [pool.filter((id) => !last.includes(id)), pool.filter((id) => last.includes(id))]) {
      while (from.length && picked.length < count) picked.push(from.splice(rng.int(0, from.length - 1), 1)[0]);
    }
    return picked;
  });
}
/** Whether a roll could show anything that is not on the invoice already. */
export const canReroll = (parts, ids) => PARTS.some((p) => p.built && !parts[p.id] && !ids.includes(p.id));

/** A repair, by how much of the car is missing: $10 for a scratch, $40 for one on its last legs. */
export const REPAIR_MIN = 10;
export const REPAIR_MAX = 40;
export function repairPrice(health) {
  if (health >= 1) return 0;
  if (dollarStore()) return 1;
  return Math.round((REPAIR_MIN + (REPAIR_MAX - REPAIR_MIN) * (1 - Math.max(0, health))) / 5) * 5;
}

// What each is worth: the top step of the levels they used to have, since one buy has to be felt.
const ARMOR = 0.5;
const TOP = 1.18;
const PULL = 1.35;
const GRIP = 1.5;
const CIRCLE = 0.82;
const PATIENCE = 1.25;

// Impacts (u/s into the other car, sim/collisions.js) between which the bar stops helping. A
// tailgate at Loco is ~10 and gets the lot; a T-bone at Loco is 17-21 and gets a sliver; a head-on is
// 30 and gets nothing.
const ARMOR_FULL = 10;
const ARMOR_NONE = 22;

/** `damage` as the ram bar leaves it, for a hit of `impact` u/s. `bar` is whether there is one. */
export function armored(damage, impact, bar) {
  if (!bar) return damage;
  const reach = 1 - Math.min(1, Math.max(0, (impact - ARMOR_FULL) / (ARMOR_NONE - ARMOR_FULL)));
  return Math.max(1, Math.round(damage * (1 - ARMOR * reach)));
}

/** What a set of parts does to the drive: multipliers on the stock car's own numbers. */
export function gearFor({ bar, engine, tyres, cham }) {
  return {
    armor: bar ? 1 : 0, top: engine ? TOP : 1, pull: engine ? PULL : 1,
    grip: tyres ? GRIP : 1, circle: tyres ? CIRCLE : 1, patience: cham ? PATIENCE : 1,
  };
}

export const PARTS_KEY = 'simtaxi.parts';
// A 1 or a 0 each. A car saved when the parts had levels keeps the ones it had.
const clean = (raw) => Object.fromEntries(PARTS.map(({ id }) => [id, raw?.[id] > 0 ? 1 : 0]));

/**
 * The parts on this taxi, and the offer they were picked from. In Story they are saved the moment they
 * are paid for and stay on for good, through a failed day and into the next week. In Arcade every run
 * starts stock (`load(false)`) and nothing is written: the score table would otherwise be ranking garages.
 */
export function createTaxiParts(store) {
  let parts = clean(null);
  let saves = false;
  let offer = null;
  const showing = () => {
    const ids = offer.ids.filter((id) => !parts[id]);
    return { ids, reroll: canReroll(parts, ids) ? rerollPrice(offer.rolls) : null };
  };
  return {
    parts: () => ({ ...parts }),
    level: (id) => parts[id] ?? 0,
    gear: () => gearFor(parts),
    /** Start a run: the saved car, or a stock one. `save` false plays the saved car without writing. */
    load(saved, save = saved) {
      saves = save;
      offer = null;
      if (!saved) { parts = clean(null); return; }
      try { parts = clean(JSON.parse(store?.getItem(PARTS_KEY) ?? 'null')); } catch { parts = clean(null); }
    },
    /** Bolt on each of `ids`. */
    fit(ids) {
      for (const id of ids) if (partOf(id)) parts[id] = 1;
      if (saves) try { store?.setItem(PARTS_KEY, JSON.stringify(parts)); } catch { /* see read() in days.js */ }
    },
    /** Any set of parts, for the tools: on the car, never in the store. */
    put(next) { parts = clean({ ...parts, ...next }); },
    /** What `ids` cost right now. */
    bill: (ids, health) => ids.reduce((sum, id) => sum
      + (id === REPAIR_ID ? repairPrice(health) : parts[id] ? 0 : partPrice(id)), 0),
    /**
     * What is for sale: `{ ids, reroll }`, `reroll` the price of the dice or null when they could turn up
     * nothing new. `key` names the break. **The offer stands for the whole of it**, so driving out and
     * back in is not a free roll.
     */
    offer(key, rng) {
      if (offer?.key !== key) offer = { key, ids: drawOffer(rng, parts), rolls: 0 };
      return showing();
    },
    /** Roll the dice on the offer that is up. Whoever calls it has taken the money. */
    reroll(rng) {
      offer = { ...offer, ids: drawOffer(rng, parts, offer.ids), rolls: offer.rolls + 1 };
      return showing();
    },
    clear() {
      parts = clean(null);
      offer = null;
      try { store?.removeItem(PARTS_KEY); } catch { /* soft */ }
    },
  };
}
