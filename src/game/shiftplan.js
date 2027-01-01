/**
 * What each of Arcade's timed shifts has on the road, in one table.
 *
 * Tyler, 2026-12-30, on the wave pacing: "we might want to intro things and let the shit just be about
 * that before we combine stuff. Ie intro robos but pull cops and vips that round. Wait to mix in all in
 * later rounds". And the same day, playing it: "intro packages and food in a later shift (keep early shift
 * simple)". So shifts 2 to 5 are each about one thing, the courier's jobs last of the four, 6 puts all but
 * the robo-taxis together, and everything is out from 7. A solo shift carries more of its one thing than
 * the old ramp did, or it would be a rest: two cruisers rather than one, one special rider of each kind
 * rather than one in all, packages twice as often.
 *
 * waves.js `patrolsFor`, specialriders.js `perShift`, robotaxi.js `shiftRobos` and main.js `parcelRate`
 * all read their column from here, and the strips' "New this shift" reads those. `?shiftplan=classic` is
 * the order it replaced, where each arrived and stayed: packages from 1, cops from 2, VIP riders from 3,
 * robo-taxis from 4.
 *
 * Imports nothing, so anything may import it.
 */
const asked = (typeof location !== 'undefined' ? new URLSearchParams(location.search).get('shiftplan') : null)
  ?? globalThis.process?.env?.SHIFTPLAN ?? null;
export const PLAN_CLASSIC = asked === 'classic';

/**
 * One row a shift, from shift 1. The last row stands for every shift after it. `cops`, `vips` and `robos`
 * are how many; `parcels` is how fast the courier's jobs come, 1 being its own pace (parcels.js `rate`).
 */
export const SHIFT_PLAN = Object.freeze([
  { cops: 0, vips: 0, robos: 0, parcels: 0 }, // the warm-up
  { cops: 2, vips: 0, robos: 0, parcels: 0 },
  { cops: 0, vips: 3, robos: 0, parcels: 0 },
  { cops: 0, vips: 0, robos: 2, parcels: 0 },
  { cops: 0, vips: 0, robos: 0, parcels: 2 },
  { cops: 2, vips: 2, robos: 0, parcels: 1 },
  { cops: 2, vips: 2, robos: 2, parcels: 1 },
  { cops: 2, vips: 2, robos: 3, parcels: 1 },
  { cops: 3, vips: 3, robos: 3, parcels: 1 },
  { cops: 3, vips: 3, robos: 4, parcels: 1 },
].map(Object.freeze));

/** The ramp before the plan, kept for `?shiftplan=classic`. */
const CLASSIC = {
  cops: (n) => Math.min(3, Math.floor(n / 2)),
  vips: (n) => (n < 3 ? 0 : Math.min(3, 1 + Math.floor((n - 3) / 3))),
  robos: (n) => (n < 4 ? 0 : Math.min(4, n - 3)),
  parcels: () => 1,
};

/** How many of `key` ('cops', 'vips', 'robos'; for 'parcels' the pace) shift `n` has out. */
export function planned(key, n) {
  if (n < 1) return 0;
  if (PLAN_CLASSIC) return CLASSIC[key](n);
  return SHIFT_PLAN[Math.min(n, SHIFT_PLAN.length) - 1][key];
}

/**
 * How a shift with robo-taxis rations the riders on the street: at most `kerb` waiting for the taxi, a new one
 * every `gap` seconds. Null without robo-taxis, whose kerb is waves.js `TIMED_KERB`, and with
 * `?robokerb=classic`, which tops the kerb up to three whatever they do.
 *
 * Tyler, 2027-01-01: "make the player taxi actually feel like they need to ram some of the robos and steal
 * riders because there are less riders avail. When the supply is high there is no need to engage w/ the robos".
 * So the robo-taxis get most of the riders: one with nobody to go for has one turn up at the corner it is driving
 * to (fares.js `hailer`), and the street alone falls short of the quota about as often as not.
 *
 * Shift 4 on the real map, a headless Loco player, 20 runs, drop-offs for one who never rams / one who does:
 * three on the kerb 9.1 / 8.6, this 5.0 / 6.7. With the robots' riders a block off it was 6.3 / 6.3 whatever the
 * street held, as the taxi got to those first; a gap of 20 s with two waiting 6.0 / 6.5, 40 s 4.4 / 6.8.
 */
const kerbAsked = (typeof location !== 'undefined' ? new URLSearchParams(location.search).get('robokerb') : null)
  ?? globalThis.process?.env?.ROBOKERB ?? null;
const STREET = Object.freeze({ kerb: 1, gap: 30 });
export const streetFor = (n) => (planned('robos', n) && kerbAsked !== 'classic' ? STREET : null);

/** The first shift with any of `key`. */
export function firstShift(key) {
  let n = 1;
  while (n < 99 && !planned(key, n)) n += 1;
  return n;
}

/**
 * The ordinary cars a shift runs, the taxi among them: the road holds `total` vehicles whatever the shift
 * brings, so each cruiser and robo-taxi stands in for one car (Tyler, 2026-12-30: "i think ~12 is our sweet
 * spot (and should take into account robos + cops as they are added). Shift 3 starts to feel like you're
 * stuck in rush our traffic"). `total` is the count the difficulty curve opens on (difficulty.js
 * `carsStart`), and a shift does not climb it with the deliveries as the untimed modes do: that is what
 * took shift 3 to 19 and the late ones to 22. Never under MIN_CARS, so there is always ordinary traffic to
 * pass and to flatten; shift 10 on, with 3 cruisers and 4 robo-taxis, is 13 for it.
 *
 * It is the shift's own plan and not a count of who is out this second, so a cruiser leaving at a map
 * edge does not send for a car, and the room is there before the robo-taxis arrive.
 */
export const MIN_CARS = 6;
export const carsFor = (total, cops, robos) => Math.max(MIN_CARS, total - cops - robos);
