/**
 * The weather turning over a long run — Arcade's progression (Tyler, 2026-11-29: "if you stay alive
 * long enough, first comes the squall ... and then the squall turns into snow"). Two stages on one
 * clock, counted from the frame the pedals arrive like the squall's crossings, so a player reading
 * the title menu spends none of it:
 *
 * 1. **The squall** (game/squall.js), as every other run has it. It closes (`squall.close`) one
 *    crossing's length before the snow, so the last cell is off the map by the time it comes.
 * 2. **The snow**, from `SNOW_AT`, and it travels like the squall does (Tyler: "start snowing in a
 *    certain area and accumulating and then moving its way across the map"). It starts at a point
 *    near one corner of the island (`front.x`, `front.z`, the run's) and spreads out from it at
 *    `SPREAD` units a second. Behind the edge the cover builds at `RATE` a second to `COVER_MAX`,
 *    so the ground nearest where it started is deepest and the edge is a band of first patches
 *    moving out across the city. The flakes fall only around and behind the edge. The storm's sky,
 *    haze and lights come in city-wide over `SNOW_IN`.
 *
 * The cover at a point is one line of arithmetic (`coverAt`), the same line the shader runs off
 * `uSnow.x` and `uSnowFront` (util/geo.js): depth = `RATE · (t − SNOW_AT) − (RATE / SPREAD) · d`,
 * d the distance from where it started. Nothing is integrated, so `seek` (and `?weatherat=`) lands
 * any moment exactly, and the grip under the taxi is the same number the street shows.
 *
 * The freeze that stood between the two for a day (an icy in-between: glassy ground under an even
 * rime, less grip) is gone (Tyler: "the freeze doesn't really read like freeze ... get rid of it").
 *
 * The holiday dressing — the lights, the fir, the rink, Santa — is the Snow Day's and stays there.
 * None of it costs a recompile: the cover is in every prop shader already, idle at 0
 * (`snowCompiledIn` in util/geo.js).
 */
import { HALF_SPAN_X, HALF_SPAN_Z } from '../city/grid.js';
import { CROSS } from './squall.js';

/** Seconds on the weather clock when the snow starts. Untuned: Arcade has no length to read. */
export const SNOW_AT = 240;
/** Seconds for the storm's sky, haze and city lights to come in, city-wide. */
export const SNOW_IN = 60;
/**
 * How fast the edge travels, units a second, and how fast the cover builds behind it, per second.
 * From a start near one corner the far corner is ~140 units off: ~90 s for the edge to cross the
 * city, and the Snow Day's settled 0.6 reached 50 s after the edge has gone by.
 */
export const SPREAD = 1.6;
export const RATE = 0.012;
export const COVER_MAX = 1.1;
/** Where it starts: this far out toward a corner, as a share of the half-spans. */
const START_OUT = 0.7;

/**
 * Fast weather (the Settings page's hidden `fastWeather` row, or `?weatherfast`; Tyler, 2026-11-29:
 * "a debug option to move through them faster, like 30 seconds for each"): the clock runs quick
 * enough that the squall lasts `FAST_STAGE` seconds of play, then at the usual rate once it is
 * snowing. The rate at clock `t`.
 */
export const FAST_STAGE = 30;
export function fastRate(t) {
  return t < SNOW_AT ? SNOW_AT / FAST_STAGE : 1;
}

const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** The cover at (x, z) at clock `t`, for a snow that started at `front`. */
export function coverAt(front, t, x, z) {
  const depth = RATE * (t - SNOW_AT) - (RATE / SPREAD) * Math.hypot(x - front.x, z - front.z);
  return Math.min(COVER_MAX, Math.max(0, depth));
}

/**
 * @param fast  whether Fast weather is on, read every frame.
 * @param pick  0..1, picks the corner the snow starts in; drawn again for each run.
 */
export function createWeatherTurn({ fast = () => false, pick = Math.random } = {}) {
  const front = { x: 0, z: 0 };
  const state = {
    clock: 0,
    running: false,
    /** 0..1: the snowstorm's sky, flakes and lights, city-wide. */
    snow: 0,
    /** The cover where the snow started: what the shader's `uSnow.x` is handed. */
    depth: 0,
    /** No new squall cell from here on. */
    closed: false,
    stage: 'squall',
    front,
  };

  function aim() {
    const k = Math.floor(pick() * 4) % 4;
    front.x = (k & 1 ? 1 : -1) * HALF_SPAN_X * START_OUT;
    front.z = (k & 2 ? 1 : -1) * HALF_SPAN_Z * START_OUT;
  }

  function place() {
    const t = state.clock;
    state.snow = smooth(SNOW_AT, SNOW_AT + SNOW_IN, t);
    state.depth = Math.max(0, RATE * (t - SNOW_AT));
    state.closed = t >= SNOW_AT - CROSS;
    state.stage = t >= SNOW_AT ? 'snow' : 'squall';
  }

  aim();
  return {
    state,
    front,
    update(dt) {
      if (state.running) state.clock += dt * (fast() ? fastRate(state.clock) : 1);
      place();
      return state;
    },
    /** The cover at a point now — the grip under the taxi. */
    coverAt: (x, z) => coverAt(front, state.clock, x, z),
    /** Start the clock: the taxi is on the road. Idempotent. */
    begin() { state.running = true; },
    /** Back to the squall, clock stopped, a new corner, for the next run. */
    reset() { state.clock = 0; state.running = false; aim(); place(); },
    /** Jump the clock — `?weatherat=` and `__taxi.weather.seek`, for looking at a stage. */
    seek(t) { state.clock = Math.max(0, t); state.running = true; place(); },
  };
}
