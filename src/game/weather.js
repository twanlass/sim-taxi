/**
 * The weather turning over a long run — Arcade's progression (Tyler, 2026-11-29: "if you stay alive
 * long enough, first comes the squall, then maybe an icy in-between ... and then the squall turns
 * into snow"). Three stages on one clock, counted from the frame the pedals arrive like the squall's
 * crossings, so a player reading the title menu spends none of it:
 *
 * 1. **The squall** (game/squall.js), as every other run has it, until `ICE_AT`.
 * 2. **The freeze.** No new cell sets off (`squall.close`); the one under way finishes. The ground
 *    goes glassy everywhere (the squall's wet map held at `ICE_WET`, so the mirror and the gloss come
 *    with it), a rime settles evenly on whatever faces up (`FROST`, the cover's `uSnow.w`),
 *    every car brakes on `ICE_GRIP` and the taxi's tail starts to step out. Over `ICE_IN` seconds.
 * 3. **The snow**, from `SNOW_AT`: the snowstorm's sky, flakes and city lights come in over
 *    `SNOW_IN`, the cover builds from its first patches to a settled `SNOW_SETTLED` in `SNOW_FAST` seconds and
 *    then at the Snow Day's own rate, the ice fades under it, the tracks start, the plow comes out.
 *
 * Everything here is a function of the clock and nothing is integrated, so `seek` (and `?weatherat=`)
 * lands any moment exactly. The holiday dressing — the lights, the fir, the rink, Santa — is the
 * Snow Day's and stays there (Tyler: "we could save that for story mode").
 *
 * None of it costs a recompile: the cover is in every prop shader already, idle at 0
 * (`snowCompiledIn` in util/geo.js), which is what this needed first.
 */

/** Seconds on the weather clock: the freeze, and the snow. Untuned: Arcade has no length to read. */
export const ICE_AT = 180;
export const ICE_IN = 40;
export const SNOW_AT = 300;
export const SNOW_IN = 45;

/**
 * The rime at full freeze (`uSnow.w`, util/geo.js): an even pale over what faces up. Not the cover
 * held low, as it first was: the cover's noise broke a low depth into flat blotches with hard edges,
 * which read as the first snow come early rather than as frost.
 */
export const FROST = 1;
/**
 * How wet the frozen ground reads, everywhere: the squall's wet map held at this. Glassy enough for
 * the mirror to show, under the squall's own 0.75 where the sun rays read a wake (those also need a
 * cell on the map, which the freeze has closed).
 */
export const ICE_WET = 0.7;
/** Braking on the ice, as a fraction of dry: under the wet's 0.6, over the snow's 0.55. */
export const ICE_GRIP = 0.5;
/** The taxi's oversteer on the ice, as a share of the snow's (`setSlip`). */
export const ICE_SLIP = 0.6;

/** The cover once the snow has settled, and the seconds it takes to get there from bare. */
export const SNOW_SETTLED = 0.6;
export const SNOW_FAST = 50;
/** After that, the Snow Day's own build (game/snow.js `BUILD`, at an average gust) to its cap. */
const SNOW_BUILD = 150 / 0.7;
const SNOW_MAX = 1.1;

const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** The cover at clock `t`: none until the snow, then building from its first patches. */
export function coverAt(t) {
  if (t < SNOW_AT) return 0;
  const s = t - SNOW_AT;
  if (s < SNOW_FAST) return SNOW_SETTLED * (s / SNOW_FAST);
  return Math.min(SNOW_MAX, SNOW_SETTLED + (s - SNOW_FAST) / SNOW_BUILD);
}

/**
 * Fast weather (the Settings page's hidden `fastWeather` row, or `?weatherfast`; Tyler, 2026-11-29:
 * "a debug option to move through them faster, like 30 seconds for each"): the clock runs quick
 * enough that the squall and the freeze each last `FAST_STAGE` seconds of play, then normally once
 * it is snowing. The rate at clock `t`.
 */
export const FAST_STAGE = 30;
export function fastRate(t) {
  if (t < ICE_AT) return ICE_AT / FAST_STAGE;
  if (t < SNOW_AT) return (SNOW_AT - ICE_AT) / FAST_STAGE;
  return 1;
}

export function createWeatherTurn({ fast = () => false } = {}) {
  const state = {
    clock: 0,
    running: false,
    /** 0..1: how far the freeze has come in, and how far it is still showing under the snow. */
    ice: 0,
    /** 0..1: the snowstorm's sky, flakes and lights. */
    snow: 0,
    cover: 0,
    /** The rime, 0..`FROST`: with the ice, and gone under the snow. */
    frost: 0,
    stage: 'squall',
  };

  function place() {
    const t = state.clock;
    state.snow = smooth(SNOW_AT, SNOW_AT + SNOW_IN, t);
    state.ice = smooth(ICE_AT, ICE_AT + ICE_IN, t) * (1 - state.snow);
    state.cover = coverAt(t);
    state.frost = FROST * state.ice;
    state.stage = t >= SNOW_AT ? 'snow' : t >= ICE_AT ? 'ice' : 'squall';
  }

  return {
    state,
    update(dt) {
      if (state.running) state.clock += dt * (fast() ? fastRate(state.clock) : 1);
      place();
      return state;
    },
    /** Start the clock: the taxi is on the road. Idempotent. */
    begin() { state.running = true; },
    /** Back to the squall, clock stopped, for the next run. */
    reset() { state.clock = 0; state.running = false; place(); },
    /** Jump the clock — `?weatherat=` and `__taxi.weather.seek`, for looking at a stage. */
    seek(t) { state.clock = Math.max(0, t); state.running = true; place(); },
  };
}
