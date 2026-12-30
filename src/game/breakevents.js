/**
 * What the city offers off duty: one world event per break, beside the garage.
 *
 * Tyler, 2026-12-24: "in between shifts, we bring back the world events", and no menu for it: "you
 * either enter the garage or you drive around while the break timer counts down". So this module
 * only says *which* event may turn up in *this* break. The event arrives in the street the way it
 * always has (the violet racer, the bank rider under the purple "!"), and taking it is driving to it.
 *
 * The order is shuffled once a run and then cycled, so no event repeats until every other has had its
 * break. An event is offered once a break: taken or not, it does not come round again in the same one.
 * The countdown holding while an event (or the garage) has the taxi is waves.js `holdBreak`.
 *
 * A new event adds its name to EVENTS and gates its own arrival on `open(name)`.
 *
 * Pure and DOM-free. `?breakevents=classic` leaves the breaks empty.
 */
export const EVENTS = Object.freeze(['race', 'bank', 'lunch', 'santa', 'letters']);

/**
 * @param rng     its own stream
 * @param shift   `() => number` — the shift the break leads into (waves.js has already moved on)
 * @param onBreak `() => boolean` — is the break running?
 */
export function createBreakEvents({ rng, shift, onBreak, names = EVENTS }) {
  let order = [];
  // The shift whose break has had its event.
  let spent = 0;
  const shuffle = () => {
    order = [...names];
    for (let k = order.length - 1; k > 0; k--) {
      const at = rng.int(0, k);
      [order[k], order[at]] = [order[at], order[k]];
    }
    spent = 0;
  };
  shuffle();
  /** The event this break offers, or null outside a break. The first break leads into shift 2. */
  const current = () => (onBreak() ? order[Math.max(0, shift() - 2) % order.length] : null);
  return {
    current,
    /** May this event turn up right now? */
    open: (name) => current() === name && spent !== shift(),
    /** It has been taken: nothing more this break. */
    take: () => { spent = shift(); },
    reset: shuffle,
  };
}
