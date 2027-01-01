import { createParcelPin, createParcelDropPin } from '../geometry/marker.js';
import { createCargo } from '../geometry/cargo.js';
import { createFoodOrder } from '../geometry/food.js';
import { createPerson, PERSON_TOP_Y } from '../geometry/person.js';
import { TAXI_DECK_Y } from '../geometry/taxi.js';
import { KERB_H } from '../city/ground.js';
import { allIntersections } from './route.js';
import { inkAs } from './inkclass.js';
import { isCornerBent, isParkwayMid } from '../city/grid.js';
import {
  ARRIVE_RADIUS, blockDistance, cornerFor, cornerSeen, intersectionCentre,
  onParkBlock, onWaterBlock, onSameBlock,
} from './fares.js';
import { BUZZ_SECS, KEPT_SECS } from './letterhunt.js';

// The lunch rush: an off-duty event (game/breakevents.js). Tyler, 2026-12-24: "a busy lunch time
// delivery; you pick up ~3 burgers and need to drop them around town". And 2026-12-29, for the shape it has
// now: "if you drive up to the burger joint or you tap the icon, we need to trigger you going through the
// drive-thru and picking up a bunch of orders. And then we need to show the text after it ... spread out the
// burgers around the map ... people on corners waiting to collect the burgers. It's like a reverse pickup".
//
// While the break offers it, a food order stands on the Dub Burger joint's own corner under the purple "!"
// (main.js). Reaching it, turning into the lot, or tapping any of it puts the taxi in the drive-through
// (`order`; main.js makes the cut and game/burgerrun.js `express` the visit). At the window `BAGS` orders fly
// into the car, one after another. Then that many hungry people stand on corners all over the map, each under
// the burger they are waiting for, and the clock starts as the taxi is let out of the lot. Driving past one
// throws them theirs. Each pays `BAG_PAY`; everybody fed before it goes cold adds `CLEAR_BONUS`. Run out of
// clock and whatever is still aboard is binned: nothing is charged, an event never costs the run.
//
// The pads under them are the courier's own (geometry/marker.js), in the courier's cyan, and the corner rules
// are the courier's (`spotLegal` in game/parcels.js): no park, no river, no bent corner, none behind
// a building, never two on one block. Somebody only ever stands where a package could.
//
// Pure scene bookkeeping: no DOM, no money. main.js turns the events into cash, cards and arrows.
//
// `?lunchdrive=classic` is the first build: driving onto the order takes three at once, with no visit, to
// three bare pads two to five blocks out on a flat 60 s.

/** Orders handed over at the window. */
export const BAGS = 5;
const CLASSIC_BAGS = 3;
/** Cash per order delivered, and for the full set. A plain fare is $10-20; events pay big. */
export const BAG_PAY = 20;
export const CLEAR_BONUS = 40;
/**
 * The one clock the whole load shares, in seconds: so much a block of the shortest way round everybody, from
 * the joint, and a flat part for finding the first. Budgeted rather than flat because the corners are dealt
 * over the whole map, and one deal can be half as far again as another. Untuned.
 */
const SECONDS_PER_BLOCK = 3.5;
const SECONDS_FLAT = 10;
const CLASSIC_SECONDS = 60;
/** How far, in blocks, a pad sits from the joint and from the other pads. */
const MIN_FROM_JOINT = 2;
const CLASSIC_MAX_FROM_JOINT = 5;
const MIN_APART = 2;

/**
 * The visit, in the lot's terms (`rush` in game/drivethru.js) with the one stop it makes, at the window.
 * About 4 s from the kerb to the road where a burger of your own takes 11.6: the wait is not the event.
 */
export const LUNCH_VISIT = Object.freeze({
  cap: 6.5, lane: 7, exit: 9, accel: 16, brake: 18, behind: 8, ahead: 7, dwell: 1.9,
});
/**
 * One order out of the window every so often, and how long each is in the air. The taxi stands under the
 * lane's awning, which hides anything flown straight across: they swing `LOAD_OUT` toward the camera, big,
 * and go up twice as far, because a swing toward the camera is also a drop down the screen: at 2.4 the two
 * cancelled and the food hung over the roof. One lands before the next leaves, or five read as one flickering pile.
 */
const LOAD_EVERY = 0.36;
const LOAD_FLY = 0.34;
const LOAD_ARC = 5;
const LOAD_OUT = 2.6;
const LOAD_SCALE = 1.3;
/** The throw to whoever ordered it, then their little dance, then they are off. */
const THROW_FLY = 0.45;
const THROW_ARC = 2.6;
const HAPPY = 1.8;
/** How long somebody whose lunch never came shakes their fist about it. */
const CROSS = 1.8;
const LEAVE = 0.3;
const ARRIVE = 0.35;
/** The burger over a head: its base's height over the kerb, its size, and its bob. */
const WISH_Y = PERSON_TOP_Y + 0.55;
const WISH_SCALE = 1.25;
const WISH_BOB = 0.16;
/** What an order is drawn at in somebody's hands, and where those are. */
const HELD_SCALE = 0.7;
const HELD_Y = PERSON_TOP_Y * 0.5;
const HELD_OUT = 0.55;
/** Under this share of the clock they start losing patience. */
const TEMPER_FROM = 0.45;

const ease = (k) => k * k * (3 - 2 * k);
/** Up past full size and back: how a person or their burger turns up. */
const pop = (k) => { const c = Math.min(1, k) - 1; return 1 + 2.7 * c ** 3 + 1.7 * c ** 2; };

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

/** Blocks driven taking the nearest next each time, from `from`. */
export function tourBlocks(from, spots) {
  const left = [...spots];
  let at = from;
  let total = 0;
  while (left.length) {
    let best = 0;
    for (let k = 1; k < left.length; k++) if (blockDistance(at, left[k]) < blockDistance(at, left[best])) best = k;
    total += blockDistance(at, left[best]);
    [at] = left.splice(best, 1);
  }
  return total;
}
/** The clock for a deal of corners, on the 5 s. */
export const lunchSeconds = (from, spots) => Math.ceil((tourBlocks(from, spots) * SECONDS_PER_BLOCK + SECONDS_FLAT) / 5) * 5;

/**
 * @param scene   where the pins go
 * @param rng     its own stream (makeRng)
 * @param pickup  the joint's own corner junction `{ i, j }` — the one the courier's food orders come
 *                from (`foodPickups` in main.js). Null when the city has no joint: then nothing runs.
 * @param window  where the orders come out, `{ x, z }`: the pickup window
 * @param look    `() => look` — who is waiting (geometry/people.js), or null for whoever the figure is
 * @param classic `?lunchdrive=classic`
 */
export function createLunchRush({ scene, rng, pickup, window: hatch = null, look = null, classic = false }) {
  const bagCount = classic ? CLASSIC_BAGS : BAGS;
  const offer = createParcelPin(() => createCargo({ pickable: null }));
  offer.standing?.setKind?.('food');
  // A tap on it is a tap on the joint (the picker in main.js).
  offer.postGroup.userData.pickable = 'burger';
  offer.group.visible = false;
  scene.add(offer.group);
  const pads = Array.from({ length: bagCount }, () => {
    const pin = createParcelDropPin();
    pin.group.visible = false;
    scene.add(pin.group);
    if (classic) return pin;
    // Whoever is waiting there, and their order: on its way into the taxi, over their head, or in their hands.
    pin.person = createPerson({ pickable: null });
    pin.postGroup.add(inkAs(pin.person.group, 'person'));
    pin.person.group.visible = false;
    pin.bag = createFoodOrder({ pickable: null });
    pin.bag.group.visible = false;
    scene.add(pin.bag.group);
    return pin;
  });

  const state = {
    /** 'idle' | 'offer' (pin up, waiting for the taxi) | 'order' (in the drive-through) | 'run' (bags aboard). */
    phase: 'idle',
    clock: 0,
    /** What the clock started on. */
    limit: 0,
    /** The drop-offs still owed: `{ i, j, pin, x, z, age }`. */
    drops: [],
    /** Fed or let down, and not gone yet: a drop with `since`, `fed` and where the throw came `from`. */
    leaving: [],
    delivered: 0,
    /** How many orders went out, and when the time ran out: for `timer`. */
    total: 0,
    /** `elapsed` when the last one finished. */
    over: -Infinity,
    /** Seconds since the taxi stopped at the window, or null; and how many orders are in the car. */
    loading: null,
    loaded: 0,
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
  const hide = (pin) => {
    pin.ring?.hideNow();
    pin.group.visible = false;
    if (pin.person) pin.person.group.visible = false;
    if (pin.bag) pin.bag.group.visible = false;
  };
  const near = (spot, taxi) => {
    const c = intersectionCentre(spot.i, spot.j);
    return Math.hypot(taxi.x - c.x, taxi.z - c.z) < ARRIVE_RADIUS;
  };

  const legal = offDutyCorner;

  /** `bagCount` corners, spread out; fewer if the city is short of them. */
  function chooseDrops(avoid) {
    const out = [];
    const pool = allIntersections().filter((s) => {
      const b = blockDistance(s, pickup);
      return b >= MIN_FROM_JOINT && (!classic || b <= CLASSIC_MAX_FROM_JOINT);
    });
    for (let k = 0; k < bagCount; k++) {
      const taken = [pickup, ...avoid, ...out];
      const open = pool.filter((s) => legal(s, taken));
      let ok = open.filter((s) => out.every((o) => blockDistance(s, o) >= MIN_APART));
      if (!classic && out.length && ok.length) {
        // Over the whole map: as far from everybody already placed as there is, give or take a block, so
        // that one deal is not the next.
        const room = (s) => Math.min(...out.map((o) => blockDistance(s, o)));
        const most = Math.max(...ok.map(room));
        ok = ok.filter((s) => room(s) >= most - 1);
      }
      const any = ok.length ? ok : open;
      if (!any.length) break;
      out.push(rng.pick(any));
    }
    return out;
  }

  /** Everybody turns up on their corners. */
  function deal(taken) {
    const spots = chooseDrops(taken);
    state.drops = spots.map((s, k) => {
      const pin = pads[k];
      place(pin, s.i, s.j);
      const corner = cornerFor(s.i, s.j);
      if (pin.person) {
        if (look) pin.person.setLook?.(look());
        pin.person.rest();
        pin.person.group.visible = true;
      }
      return { i: s.i, j: s.j, pin, x: corner.x, z: corner.z, age: -0.12 * k };
    });
    state.total = spots.length;
    state.limit = classic ? CLASSIC_SECONDS : lunchSeconds(pickup, spots);
    state.clock = state.limit;
    state.delivered = 0;
  }

  function end(type, extra = {}) {
    for (const d of state.drops) hide(d.pin);
    state.drops = [];
    hide(offer);
    state.phase = 'idle';
    state.loading = null;
    if (type === 'finished') state.over = state.elapsed;
    return { type, delivered: state.delivered, ...extra };
  }
  /** Off the list, and off the corner once they have had their moment. */
  function dismiss(d, fed, taxi) {
    state.drops.splice(state.drops.indexOf(d), 1);
    if (d.pin.ring) d.pin.ring.vanish(); else hide(d.pin);
    if (d.pin.person) state.leaving.push(Object.assign(d, { since: 0, fed, from: fed ? { x: taxi.x, z: taxi.z } : null }));
  }

  /** An order along its arc, `k` 0 to 1; `out`: how far it swings toward the camera on the way. */
  function fly(bag, from, fromY, to, toY, k, arc, s0, s1, out = 0) {
    const e = ease(k);
    const swing = Math.sin(Math.PI * k) * out;
    bag.group.visible = true;
    bag.group.position.set(
      from.x + (to.x - from.x) * e + swing,
      fromY + (toY - fromY) * e + Math.sin(Math.PI * k) * arc,
      from.z + (to.z - from.z) * e + swing,
    );
    bag.group.rotation.set(0, k * 5, 0);
    bag.group.scale.setScalar(s0 + (s1 - s0) * e);
  }

  /** The window: orders into the car one after another. Emits 'loaded' as each one lands. */
  function load(dt, taxi, events) {
    state.loading += dt;
    for (let k = 0; k < bagCount; k++) {
      const { bag } = pads[k];
      const t = (state.loading - k * LOAD_EVERY) / LOAD_FLY;
      if (t < 0 || k < state.loaded) continue;
      if (t >= 1) {
        bag.group.visible = false;
        state.loaded = k + 1;
        events.push({ type: 'loaded', count: state.loaded });
      } else fly(bag, hatch ?? taxi, KERB_H + 1.4, taxi, TAXI_DECK_Y, t, LOAD_ARC, LOAD_SCALE, HELD_SCALE, LOAD_OUT);
    }
  }

  /** Waiting: waving the taxi down under a burger, and less politely as the clock runs down. */
  function wait(d, dt) {
    d.age += dt;
    const { person, bag } = d.pin;
    if (!person) return;
    const up = Math.max(0.001, pop(Math.max(0, d.age) / ARRIVE));
    const k = pads.indexOf(d.pin);
    const left = state.limit ? state.clock / state.limit : 1;
    person.wave(state.elapsed + k * 0.37, Math.max(0, 1 - left / TEMPER_FROM));
    person.group.scale.setScalar(up);
    bag.group.visible = d.age > 0;
    bag.group.position.set(d.x, KERB_H + 0.12 + WISH_Y * up + Math.sin(state.elapsed * 2.6 + k) * WISH_BOB, d.z);
    bag.group.rotation.set(0, state.elapsed * 1.6 + k, 0);
    bag.group.scale.setScalar(WISH_SCALE * up);
  }

  /** Fed: catch it, dance, go. Let down: shake a fist, go. */
  function leave(d, dt) {
    d.since += dt;
    const { person, bag, ring, group } = d.pin;
    const catchAt = d.fed ? THROW_FLY : 0;
    const goAt = catchAt + (d.fed ? HAPPY : CROSS);
    const out = Math.min(1, Math.max(0, 1 - (d.since - goAt) / LEAVE));
    if (d.since >= goAt + LEAVE) {
      hide(d.pin);
      state.leaving.splice(state.leaving.indexOf(d), 1);
      return;
    }
    // Held out toward the camera, which is +x +z of everything.
    const hands = { x: d.x + HELD_OUT, z: d.z + HELD_OUT };
    const handsY = KERB_H + 0.12 + HELD_Y;
    if (!d.fed) {
      person.wave(state.elapsed, 1);
      bag.group.visible = false;
    } else if (d.since < catchAt) {
      person.wave(state.elapsed);
      fly(bag, d.from, TAXI_DECK_Y, hands, handsY, d.since / catchAt, THROW_ARC, HELD_SCALE, HELD_SCALE * 1.3);
    } else {
      person.dance(d.since - catchAt);
      const hop = Math.abs(Math.sin((d.since - catchAt) * 7)) * 0.18;
      bag.group.position.set(hands.x, handsY + hop, hands.z);
      bag.group.rotation.set(0, 0.6, 0);
      bag.group.scale.setScalar(HELD_SCALE * 1.3 * out);
    }
    person.group.scale.setScalar(Math.max(0.001, out));
    // The pad has shrunk away under them by now; the group stays up for the figure.
    group.visible = true;
    ring?.update(state.elapsed);
  }

  /**
   * @param open    may the event be offered right now (`breakEvents.open('lunch')`, nothing in the way)?
   * @param taken   corners other marks already stand on, `[{ i, j }]`, kept clear of the pads
   * @param over    the run has ended: everything off the board
   * @param lot     the drive-through's side of the visit: `{ holds, window }`, is the taxi in it, and at the
   *                window or past it
   * @returns the frame's events: 'offered', 'withdrawn', 'reached' (at the joint: main.js answers with
   *          `order`), 'loaded', 'started', 'delivered', 'finished'
   */
  function update(dt, taxi, { open = false, taken = [], over = false, lot = null } = {}) {
    const events = [];
    state.elapsed += dt;
    if (!pickup) return events;
    if (over) {
      if (state.phase !== 'idle') events.push(end('withdrawn'));
      for (const d of state.leaving) hide(d.pin);
      state.leaving = [];
      for (const pin of pads) hide(pin);
      return events;
    }
    for (const d of [...state.leaving]) leave(d, dt);
    if (state.phase === 'idle' && open && !state.leaving.length) {
      place(offer, pickup.i, pickup.j);
      offer.standing?.rest?.();
      state.phase = 'offer';
      events.push({ type: 'offered' });
    } else if (state.phase === 'offer') {
      // Turned into the lot on their own: that is the drive-up, whatever else the lot blocks.
      if (!classic && lot?.holds) events.push({ type: 'reached' });
      else if (!open) events.push(end('withdrawn'));
      else if (taxi && near(pickup, taxi)) {
        if (!classic) events.push({ type: 'reached' });
        else {
          deal(taken);
          if (state.drops.length) {
            hide(offer);
            state.phase = 'run';
            events.push({ type: 'started', bags: state.drops.length });
          }
        }
      }
    } else if (state.phase === 'order') {
      if (lot?.window && state.loading === null) state.loading = 0;
      if (state.loading !== null && state.loaded < bagCount) {
        load(dt, taxi, events);
        if (state.loaded === bagCount) {
          deal(taken);
          events.push({ type: 'started', bags: state.drops.length });
        }
      }
      for (const d of state.drops) wait(d, dt);
      // The clock is the drive, so it starts as the taxi is the player's again.
      if (state.loaded === bagCount && !lot?.holds) {
        if (state.drops.length) state.phase = 'run';
        else events.push(end('withdrawn'));
      }
    } else if (state.phase === 'run') {
      state.clock = Math.max(0, state.clock - dt);
      for (const d of [...state.drops]) {
        if (!taxi || !near(d, taxi)) { wait(d, dt); continue; }
        dismiss(d, true, taxi);
        state.delivered += 1;
        events.push({ type: 'delivered', value: BAG_PAY, left: state.drops.length, i: d.i, j: d.j });
      }
      if (!state.drops.length) events.push(end('finished', { cleared: true, bonus: CLEAR_BONUS }));
      else if (state.clock <= 0) {
        const cold = state.drops.length;
        for (const d of [...state.drops]) dismiss(d, false, taxi);
        events.push(end('finished', { cleared: false, bonus: 0, cold }));
      }
    }
    if (offer.group.visible) {
      offer.standing?.idle?.(state.elapsed);
      offer.ring?.update(state.elapsed);
    }
    for (const pin of pads) {
      if (!pin.group.visible || state.leaving.some((d) => d.pin === pin)) continue;
      pin.ring?.update(state.elapsed);
      if (pin.ring && !pin.ring.group.visible && !pin.ring.isLeaving()) pin.group.visible = false;
    }
    return events;
  }

  return {
    state,
    update,
    classic,
    /** The taxi is in the drive-through for it. */
    order() {
      if (state.phase !== 'offer' || classic) return false;
      hide(offer);
      state.phase = 'order';
      state.loading = null;
      state.loaded = 0;
      state.delivered = 0;
      return true;
    },
    /** It has the taxi: the break's countdown holds (main.js `errand`). */
    active: () => state.phase === 'order' || state.phase === 'run',
    ordering: () => state.phase === 'order',
    offering: () => state.phase === 'offer',
    /** What a tap can hit while it is offered. */
    pickables: () => (state.phase === 'offer' && !classic ? [offer.group] : []),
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
    /** What the shift bar counts down and up, in a shift's own place (game/shiftpaper.js): from the last order into the taxi.
     *  Once it is over the last of both stay up, `spent`, until the next shift; out of time, the 3D clock springs open first. */
    timer() {
      const on = state.phase === 'run' || (state.phase === 'order' && state.drops.length);
      const since = state.elapsed - state.over;
      if (!on && since >= KEPT_SECS) return null;
      const spent = !on && (state.delivered === state.total || since >= BUZZ_SECS);
      return { name: 'Lunch rush', left: state.clock, done: state.delivered, goal: state.total, mark: 'food', spent };
    },
    /** The old bars' words while it runs. How many are left is the discs by the stick (game/loaddiscs.js). */
    label() {
      if (state.phase === 'order' && !state.drops.length) return 'Lunch rush · Order up!';
      return state.phase === 'run' || state.phase === 'order' ? 'Lunch rush' : null;
    },
    /** Its clock beside them, in whole seconds, or null. */
    seconds: () => (state.phase === 'run' || (state.phase === 'order' && state.drops.length) ? Math.ceil(state.clock) : null),
    settleMarkers() {
      offer.ring?.settle?.();
      for (const pin of pads) pin.ring?.settle?.();
    },
    reset() { update(0, null, { over: true }); state.elapsed = 0; state.over = -Infinity; },
  };
}
