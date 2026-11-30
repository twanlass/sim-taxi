/**
 * An Arcade run's weather, rolled at the start of each run (Tyler, 2026-11-29: "choose from the start
 * of the arcade play if it will be sunny, rainy / squall, or snow, then animate from there"). One of
 * three, an even third each, on a clock counted from the frame the pedals arrive like the squall's
 * crossings, so a player reading the title menu spends none of it:
 *
 * - **Sunny**: the squall is closed (`squall.close`) for the whole run. Nothing comes.
 * - **Squall**: the squall (game/squall.js) as every other run has it, crossing after crossing.
 * - **Snow**: the squall closed, and from `SNOW_AT` the snow sets in and travels like the squall
 *   does (Tyler: "start snowing in a certain area and accumulating and then moving its way across
 *   the map"). It starts at a point near one corner of the island (`front.x`, `front.z`) and spreads
 *   out from it at `SPREAD` units a second. Behind the edge the cover builds at `RATE` a second to
 *   `COVER_MAX`, so the ground nearest where it started is deepest and the edge is a band of first
 *   patches moving out across the city. The flakes fall only around and behind the edge. The storm's
 *   sky, haze and lights come in city-wide over `SNOW_IN`.
 *
 * Story keeps its own weather: the clock only starts in Arcade (`beginWeatherTurn` in main.js), and
 * until it does nothing here closes the squall. `?weather=sun|squall|snow` pins the roll.
 *
 * The cover at a point is one line of arithmetic (`coverAt`), the same line the shader runs off
 * `uSnow.x` and `uSnowFront` (util/geo.js): depth = `RATE · (t − SNOW_AT) − (RATE / SPREAD) · d`,
 * d the distance from where it started. Nothing is integrated, so `seek` (and `?weatherat=`) lands
 * any moment exactly, and the grip under the taxi is the same number the street shows.
 *
 * What it replaced, for a day: every run turned the same way, squall into snow at four minutes (a
 * freeze between the two went first; docs/rendering-history.md). The holiday dressing — the lights,
 * the fir, the rink, Santa — is the Snow Day's and stays there. None of it costs a recompile: the
 * cover is in every prop shader already, idle at 0 (`snowCompiledIn` in util/geo.js).
 */
import { HALF_SPAN_X, HALF_SPAN_Z } from '../city/grid.js';

export const KINDS = ['sun', 'squall', 'snow'];
/**
 * Seconds on the clock when a snow run's snow starts: the squall's own `FIRST`, so the weather a run
 * rolled arrives as soon into the driving whichever it is.
 */
export const SNOW_AT = 20;
/** Seconds for the storm's sky, haze and city lights to come in, city-wide. */
export const SNOW_IN = 45;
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
 * "a debug option to move through them faster"): the clock at `FAST` times, so a snow run's edge
 * crosses the city in ~25 s. The squall keeps its own clock.
 */
export const FAST = 4;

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
 * @param pick  0..1; rolls the weather, then picks the corner a snow starts in. Drawn again each run.
 * @param kind  one of `KINDS` to pin every run's weather (`?weather=`), or null to roll it.
 */
export function createWeatherTurn({ fast = () => false, pick = Math.random, kind = null } = {}) {
  const front = { x: 0, z: 0 };
  const state = {
    /** This run's weather, one of `KINDS`. */
    kind: 'squall',
    clock: 0,
    running: false,
    /** 0..1: the snowstorm's sky, flakes and lights, city-wide. */
    snow: 0,
    /** The cover where the snow started: what the shader's `uSnow.x` is handed. */
    depth: 0,
    /** No new squall cell. */
    closed: false,
    /** `snow` once a snow run's snow has started (`clear` before it), otherwise the kind. */
    stage: 'squall',
    front,
  };

  function roll() {
    state.kind = KINDS.includes(kind) ? kind : KINDS[Math.min(2, Math.floor(pick() * 3))];
    const k = Math.floor(pick() * 4) % 4;
    front.x = (k & 1 ? 1 : -1) * HALF_SPAN_X * START_OUT;
    front.z = (k & 2 ? 1 : -1) * HALF_SPAN_Z * START_OUT;
  }

  function place() {
    const t = state.clock;
    const snowing = state.running && state.kind === 'snow';
    state.snow = snowing ? smooth(SNOW_AT, SNOW_AT + SNOW_IN, t) : 0;
    state.depth = snowing ? Math.max(0, RATE * (t - SNOW_AT)) : 0;
    state.closed = state.running && state.kind !== 'squall';
    state.stage = snowing && t >= SNOW_AT ? 'snow' : state.kind === 'snow' ? 'clear' : state.kind;
  }

  roll();
  place();
  return {
    state,
    front,
    update(dt) {
      if (state.running) state.clock += dt * (fast() ? FAST : 1);
      place();
      return state;
    },
    /** The cover at a point now — the grip under the taxi. */
    coverAt: (x, z) => (state.running && state.kind === 'snow' ? coverAt(front, state.clock, x, z) : 0),
    /** Start the clock: the taxi is on the road. Idempotent. */
    begin() { state.running = true; place(); },
    /** Clock stopped and a fresh roll, for the next run. */
    reset() { state.clock = 0; state.running = false; roll(); place(); },
    /** Jump the clock — `?weatherat=` and `__taxi.weather.seek`, for looking at a moment. */
    seek(t) { state.clock = Math.max(0, t); state.running = true; place(); },
  };
}
