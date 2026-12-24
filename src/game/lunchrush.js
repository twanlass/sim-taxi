import { createParcelPin, createParcelDropPin } from '../geometry/marker.js';
import { createCargo } from '../geometry/cargo.js';
import { KERB_H } from '../city/ground.js';
import { allIntersections } from './route.js';
import { isCornerBent, isParkwayMid } from '../city/grid.js';
import {
  ARRIVE_RADIUS, blockDistance, cornerFor, cornerSeen, intersectionCentre,
  onParkBlock, onWaterBlock, onSameBlock,
} from './fares.js';

// The lunch rush: an off-duty event (game/breakevents.js). Tyler, 2026-12-24: "a busy lunch time
// delivery; you pick up ~3 burgers and need to drop them around town", and food belongs in a world
// event rather than on the shift board, where it read as a passive pickup.
//
// While the break offers it, a food order stands on the Dub Burger joint's own corner under the
// purple "!" (main.js). Drive onto it and the taxi takes `BAGS` orders at once, and that many cyan
// pads light up round town. Each pad reached pays `BAG_PAY`; all of them before the food goes cold
// (`COLD_SECONDS`, one clock for the lot, in any order) adds `CLEAR_BONUS`. Run out of clock and
// whatever is still aboard is binned: nothing is charged, an event never costs the run.
//
// The pads are the courier's own (geometry/marker.js), in the courier's cyan, and the corner rules
// are the courier's (`spotLegal` in game/parcels.js): no park, no river, no bent corner, none behind
// a building, never two on one block. A pad only ever lands where a package could.
//
// Pure scene bookkeeping: no DOM, no money. main.js turns the events into cash, cards and arrows.

/** Orders handed over at the window. "~3 burgers". */
export const BAGS = 3;
/**
 * The one clock the whole load shares, in seconds. Untuned: three hops of two to four blocks at
 * Loco is about 40 s on a clear road, so a clean run has a little slack and a crash eats it.
 */
export const COLD_SECONDS = 60;
/** Cash per order delivered, and for the full set. A plain fare is $10-20; events pay big. */
export const BAG_PAY = 20;
export const CLEAR_BONUS = 40;
/** How far, in blocks, a pad sits from the joint and from the other pads. */
const MIN_FROM_JOINT = 2;
const MAX_FROM_JOINT = 5;
const MIN_APART = 2;

/**
 * May an off-duty event put a mark on this corner? The courier's corner rules (game/parcels.js
 * `spotLegal`), less its taxi test: no park, no river, no bent corner, none a building hides, and
 * never on a corner or block another mark in `taken` already stands on. Santa's present uses it too.
 */
export function offDutyCorner(spot, taken = []) {
  if (onParkBlock(spot) || onWaterBlock(spot)) return false;
  if (isCornerBent(spot.i, spot.j) || isParkwayMid(spot.i, spot.j)) return false;
  if (!cornerSeen(spot.i, spot.j)) return false;
  return !taken.some((o) => (o.i === spot.i && o.j === spot.j) || onSameBlock(spot, o));
}

/**
 * @param scene   where the pins go
 * @param rng     its own stream (makeRng)
 * @param pickup  the joint's own corner junction `{ i, j }` — the one the courier's food orders come
 *                from (`foodPickups` in main.js). Null when the city has no joint: then nothing runs.
 */
export function createLunchRush({ scene, rng, pickup }) {
  const offer = createParcelPin(() => createCargo({ pickable: null }));
  offer.standing?.setKind?.('food');
  offer.group.visible = false;
  scene.add(offer.group);
  const pads = Array.from({ length: BAGS }, () => {
    const pin = createParcelDropPin();
    pin.group.visible = false;
    scene.add(pin.group);
    return pin;
  });

  const state = {
    /** 'idle' | 'offer' (pin up, waiting for the taxi) | 'run' (bags aboard). */
    phase: 'idle',
    clock: 0,
    left: 0,
    /** The drop-offs still owed: `{ i, j, pin }`. */
    drops: [],
    delivered: 0,
    elapsed: 0,
  };

  const place = (pin, i, j) => {
    const centre = intersectionCentre(i, j);
    const corner = cornerFor(i, j);
    pin.group.position.set(centre.x, 0.12, centre.z);
    pin.postGroup.position.set(corner.x - centre.x, KERB_H, corner.z - centre.z);
    pin.postGroup.scale.setScalar(1);
    pin.group.visible = true;
    pin.ring?.appear();
  };
  const hide = (pin) => { pin.ring?.hideNow(); pin.group.visible = false; };
  const near = (spot, taxi) => {
    const c = intersectionCentre(spot.i, spot.j);
    return Math.hypot(taxi.x - c.x, taxi.z - c.z) < ARRIVE_RADIUS;
  };

  const legal = offDutyCorner;

  /** `BAGS` corners round town, spread out; fewer if the city is short of them. */
  function chooseDrops(avoid) {
    const out = [];
    const pool = allIntersections().filter((s) => {
      const b = blockDistance(s, pickup);
      return b >= MIN_FROM_JOINT && b <= MAX_FROM_JOINT;
    });
    for (let k = 0; k < BAGS; k++) {
      const taken = [pickup, ...avoid, ...out];
      const ok = pool.filter((s) => legal(s, taken) && out.every((o) => blockDistance(s, o) >= MIN_APART));
      const any = ok.length ? ok : pool.filter((s) => legal(s, taken));
      if (!any.length) break;
      out.push(rng.pick(any));
    }
    return out;
  }

  function end(type, extra = {}) {
    for (const d of state.drops) hide(d.pin);
    state.drops = [];
    hide(offer);
    state.phase = 'idle';
    return { type, delivered: state.delivered, ...extra };
  }

  /**
   * @param open    may the event be offered right now (`breakEvents.open('lunch')`, nothing in the way)?
   * @param taken   corners other marks already stand on, `[{ i, j }]`, kept clear of the pads
   * @param over    the run has ended: everything off the board
   * @returns the frame's events: 'offered', 'withdrawn', 'started', 'delivered', 'finished'
   */
  function update(dt, taxi, { open = false, taken = [], over = false } = {}) {
    const events = [];
    state.elapsed += dt;
    if (!pickup) return events;
    if (over) {
      if (state.phase !== 'idle') events.push(end('withdrawn'));
      return events;
    }
    if (state.phase === 'idle' && open) {
      place(offer, pickup.i, pickup.j);
      offer.standing?.rest?.();
      state.phase = 'offer';
      events.push({ type: 'offered' });
    } else if (state.phase === 'offer') {
      if (!open) events.push(end('withdrawn'));
      else if (taxi && near(pickup, taxi)) {
        const drops = chooseDrops(taken);
        if (drops.length) {
          hide(offer);
          state.drops = drops.map((s, k) => {
            place(pads[k], s.i, s.j);
            return { i: s.i, j: s.j, pin: pads[k] };
          });
          state.phase = 'run';
          state.clock = COLD_SECONDS;
          state.delivered = 0;
          events.push({ type: 'started', bags: drops.length });
        }
      }
    } else if (state.phase === 'run') {
      state.clock = Math.max(0, state.clock - dt);
      for (const d of [...state.drops]) {
        if (!taxi || !near(d, taxi)) continue;
        if (d.pin.ring) d.pin.ring.vanish(); else hide(d.pin);
        state.drops.splice(state.drops.indexOf(d), 1);
        state.delivered += 1;
        events.push({ type: 'delivered', value: BAG_PAY, left: state.drops.length, i: d.i, j: d.j });
      }
      if (!state.drops.length) events.push(end('finished', { cleared: true, bonus: CLEAR_BONUS }));
      else if (state.clock <= 0) events.push(end('finished', { cleared: false, bonus: 0, cold: state.drops.length }));
    }
    if (offer.group.visible) {
      offer.standing?.idle?.(state.elapsed);
      offer.ring?.update(state.elapsed);
    }
    for (const pin of pads) {
      if (!pin.group.visible) continue;
      pin.ring?.update(state.elapsed);
      if (pin.ring && !pin.ring.group.visible && !pin.ring.isLeaving()) pin.group.visible = false;
    }
    return events;
  }

  return {
    state,
    update,
    /** Bags aboard: the break's countdown holds (main.js `errand`). */
    active: () => state.phase === 'run',
    offering: () => state.phase === 'offer',
    /** The order's corner, in world units, for the "!" over it. */
    offerAt: () => (pickup ? cornerFor(pickup.i, pickup.j) : null),
    /** The nearest pad still owed, `{ i, j }`, for the edge arrow. */
    nearestDrop(taxi) {
      let best = null;
      let bestD = Infinity;
      for (const d of state.drops) {
        const c = intersectionCentre(d.i, d.j);
        const dist = taxi ? Math.hypot(taxi.x - c.x, taxi.z - c.z) : 0;
        if (dist < bestD) { bestD = dist; best = d; }
      }
      return best;
    },
    /** The shift bar's words while it runs. */
    label() {
      if (state.phase !== 'run') return null;
      const n = state.drops.length;
      return `Lunch rush · ${n} ${n === 1 ? 'bag' : 'bags'} · ${Math.ceil(state.clock)}`;
    },
    settleMarkers() {
      offer.ring?.settle?.();
      for (const pin of pads) pin.ring?.settle?.();
    },
    reset() { update(0, null, { over: true }); state.elapsed = 0; },
  };
}
