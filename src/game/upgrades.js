/**
 * The garage shop's stock: what each upgrade costs, what it does, and which ones this taxi has.
 *
 * Four tracks and a repair (Tyler, 2026-12-22): **HP** is the bull bar, **Speed** the hot rod motor,
 * **Handling** the chrome wheels, **Mystery** the chameleon paint. Each of the first three has
 * `LEVELS` levels and the invoice only ever sells the next one. The parts on the car are
 * geometry/taxiparts.js; the room they are sold in is src/garage/.
 *
 * Pure and DOM-free like days.js, over whatever store it is handed, so the headless checks can buy
 * things.
 *
 * **What they do, and why those shapes.**
 * - HP takes a share off *small* hits and none off big ones (`armored`). More raw hit points would
 *   have made a flat-out T-bone survivable, and Tyler wants big fast hits to stay deadly: what the
 *   bar buys is a scrappier drive, not permission to run reds.
 * - Speed raises the gas's top as well as Loco's, so it is felt between corners and not only on the
 *   button. Handling tightens the turn as well as the grip: grip alone only moves the speed a slide
 *   starts at.
 * - Mystery holds every rider's clock longer: the ride is so good they wait for it. A fare multiplier
 *   was the other idea and it pays for itself, which makes buying it first the only right answer.
 *
 * **Prices are a first guess**, sized against the week: the four targets come to $1,100, and a player
 * making them with some to spare banks $1,300-1,700. Everything here is $2,050, so a week buys about
 * two thirds of it and the order is a choice.
 */

export const REPAIR_ID = 'repair';
export const TRACKS = Object.freeze([
  { id: 'bar', name: 'HP', cost: [60, 140, 280] },
  { id: 'engine', name: 'Speed', cost: [80, 180, 350] },
  { id: 'tyres', name: 'Handling', cost: [60, 140, 260] },
  { id: 'cham', name: 'Mystery', cost: [500] },
].map((t) => Object.freeze(t)));
/**
 * **For testing, before this ships: every upgrade is $1** (Tyler, 2026-12-24). The real prices are the
 * `cost` lists above; repairs charge theirs either way. Null puts them back.
 */
export const TEST_PRICE = 1;
const trackOf = (id) => TRACKS.find((t) => t.id === id);

/** A repair, by how much of the car is missing: $10 for a scratch, $40 for one on its last legs. */
export const REPAIR_MIN = 10;
export const REPAIR_MAX = 40;
export function repairPrice(health) {
  if (health >= 1) return 0;
  return Math.round((REPAIR_MIN + (REPAIR_MAX - REPAIR_MIN) * (1 - Math.max(0, health))) / 5) * 5;
}

/** What the next level of a track costs, or null when there is none left. */
export function nextPrice(id, level) {
  const cost = trackOf(id)?.cost[level] ?? null;
  return cost === null ? null : TEST_PRICE ?? cost;
}

// Indexed by level, stock first.
const ARMOR = [0, 0.2, 0.35, 0.5];
const TOP = [1, 1.06, 1.12, 1.18];
const PULL = [1, 1.1, 1.2, 1.35];
const GRIP = [1, 1.15, 1.3, 1.5];
const CIRCLE = [1, 0.94, 0.88, 0.82];
const PATIENCE = [1, 1.25];

// Impacts (u/s into the other car, sim/collisions.js) between which the bar stops helping. A
// tailgate at Loco is ~10 and gets the lot; a T-bone at Loco is 17-21 and gets a sliver; a head-on is
// 30 and gets nothing.
const ARMOR_FULL = 10;
const ARMOR_NONE = 22;

/** `damage` as the bull bar at `level` leaves it, for a hit of `impact` u/s. */
export function armored(damage, impact, level) {
  const share = ARMOR[level] ?? 0;
  if (!share) return damage;
  const reach = 1 - Math.min(1, Math.max(0, (impact - ARMOR_FULL) / (ARMOR_NONE - ARMOR_FULL)));
  return Math.max(1, Math.round(damage * (1 - share * reach)));
}

/** What a set of parts does to the drive: multipliers on the stock car's own numbers. */
export function gearFor(parts) {
  const { bar = 0, engine = 0, tyres = 0, cham = 0 } = parts;
  return {
    armor: bar, top: TOP[engine] ?? 1, pull: PULL[engine] ?? 1,
    grip: GRIP[tyres] ?? 1, circle: CIRCLE[tyres] ?? 1, patience: PATIENCE[cham] ?? 1,
  };
}

export const PARTS_KEY = 'simtaxi.parts';
const clean = (raw) => Object.fromEntries(TRACKS.map(({ id, cost }) => [
  id, Number.isInteger(raw?.[id]) ? Math.min(Math.max(raw[id], 0), cost.length) : 0]));

/**
 * The parts on this taxi. In Story they are saved the moment they are paid for and stay on for good,
 * through a failed day and into the next week. In Arcade every run starts stock (`load(false)`) and
 * nothing is written: the score table would otherwise be ranking garages.
 */
export function createTaxiParts(store) {
  let parts = clean(null);
  let saves = false;
  return {
    parts: () => ({ ...parts }),
    level: (id) => parts[id] ?? 0,
    gear: () => gearFor(parts),
    /** Start a run: the saved car, or a stock one. `save` false plays the saved car without writing. */
    load(saved, save = saved) {
      saves = save;
      if (!saved) { parts = clean(null); return; }
      try { parts = clean(JSON.parse(store?.getItem(PARTS_KEY) ?? 'null')); } catch { parts = clean(null); }
    },
    /** Fit the next level of each of `ids`. */
    fit(ids) {
      for (const id of ids) if (nextPrice(id, parts[id]) !== null) parts[id] += 1;
      if (saves) try { store?.setItem(PARTS_KEY, JSON.stringify(parts)); } catch { /* see read() in days.js */ }
    },
    /** Any set of parts, for the tools: on the car, never in the store. */
    put(next) { parts = clean({ ...parts, ...next }); },
    /** What `ids` cost right now. */
    bill: (ids, health) => ids.reduce((sum, id) => sum
      + (id === REPAIR_ID ? repairPrice(health) : nextPrice(id, parts[id]) ?? 0), 0),
    clear() {
      parts = clean(null);
      try { store?.removeItem(PARTS_KEY); } catch { /* soft */ }
    },
  };
}
