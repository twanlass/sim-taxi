// What a stop at the gas station buys: a few seconds of a faster taxi (Tyler, 2026-12-26: "make the drive
// through much faster like 2-3 seconds; cost is $5; gives the taxi a short lived speed boost (think whatever
// the hot rod engine gets you)"). It used to sell fuel, which Joystick mode's bottomless tank has no use
// for, so a stop did nothing there. `?gasboost=classic` is that station: $15 a tank, pro rata.
//
// Only the numbers and the clock. main.js lays `gear` over the parts fitted at the garage.

/** Flat, and all of it or nothing: a till short of this is turned away. */
export const GAS_BOOST_PRICE = 5;
/** Seconds of driving. About a fare's worth. The clock stands while something else has the wheel. */
export const GAS_BOOST_TIME = 15;
// The hot rod's own numbers (`TOP` and `PULL` in game/upgrades.js); the probe holds the two together.
const TOP = 1.18;
const PULL = 1.35;
// On a taxi that already has the hot rod, a smaller step on top: the full one again would be 34 u/s,
// which is more than a block's length every half second.
const TOP_OVER = 0.1;
const PULL_OVER = 0.15;

/**
 * How the lot runs for the taxi (`rush` in game/drivethru.js), u/s and u/s². The visit is 18 units of path
 * with a stop in the middle, and 2-3 seconds of it leaves no time to crawl. `ahead` is long because it comes
 * out at `exit`: 14 u/s takes 3.6 units to stop, behind a car that may be standing at the light.
 */
export const GAS_RUSH = { cap: 11, lane: 11, exit: 14, accel: 26, brake: 30, behind: 8, ahead: 9 };
/** Seconds stood at the pump: long enough to be seen to stop. */
export const GAS_RUSH_DWELL = 0.45;

export function createGasBoost() {
  let left = 0;
  return {
    /** A full tank of it, however much was left: a second stop starts the clock again and never stacks. */
    start() { left = GAS_BOOST_TIME; },
    update(dt) { left = Math.max(0, left - dt); },
    reset() { left = 0; },
    active: () => left > 0,
    fraction: () => left / GAS_BOOST_TIME,
    /** `gear` (`gearFor` in game/upgrades.js) as the boost leaves it. */
    gear: (gear) => (left <= 0 ? gear : {
      ...gear,
      top: gear.top > 1 ? gear.top + TOP_OVER : TOP,
      pull: gear.pull > 1 ? gear.pull + PULL_OVER : PULL,
    }),
  };
}
