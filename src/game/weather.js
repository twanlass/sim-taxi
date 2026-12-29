/**
 * An Arcade run's weather: a chain of spells, each one rolled as the last runs out (Tyler,
 * 2026-11-29: "roll dice to choose which weather you start with, roll dice to choose if there will be
 * a change in weather (i.e. start sunny... will there be a squall or snow storm or sun break?),
 * transition if so and so on"). Three kinds, on a clock counted from the frame the pedals arrive like
 * the squall's crossings, so a player reading the title menu spends none of it:
 *
 * - **Sun**: no squall cell sets off (`squall.close`). A cell already crossing finishes.
 * - **Squall**: the squall (game/squall.js) opened again with its clock restarted (`opened` counts
 *   the openings for main.js to act on), so its first cell sets off from outside a corner `FIRST`
 *   seconds later rather than popping in mid-map.
 * - **Snow**: the squall closed, and the snow travels like the squall does (Tyler: "start snowing in
 *   a certain area and accumulating and then moving its way across the map"). It starts at a point
 *   near one corner of the island (`front`) and spreads out from it at `SPREAD` units a second: the
 *   depth at the start builds at `RATE` a second, and the cover at distance d is that less
 *   `(RATE / SPREAD) · d`, so the ground nearest the start is deepest and the edge is a band of first
 *   patches moving out across the city. It is slow on purpose: a street takes about a shift to go from
 *   its first patches to white (`RATE`). When the snow moves on the depth drains at `MELT` a second,
 *   which pulls the same edge back in toward where it started; a snow spell that comes while some is
 *   still lying builds on it from the same start, and only bare ground picks a new corner.
 *
 * Each spell lasts `SPELL_MIN`..`SPELL_MAX` seconds (a snow `SNOW_MIN`..`SNOW_MAX`), then `NEXT[kind]` rolls the next one, the same
 * kind again included (no change). The first is an even third each. `?weather=sun|squall|snow` pins
 * the first spell; the rolls after it are left alone, so the changes can still be seen.
 *
 * Story keeps its own weather: the clock only starts in Arcade (`beginWeatherTurn` in main.js), and
 * until it does nothing here closes the squall or lays any snow.
 *
 * The depth is integrated (it has to be, to melt), so `seek` steps the clock forward rather than
 * landing on it; the cover at a point is still one line, the same the shader runs off `uSnow.x` and
 * `uSnowFront` (util/geo.js), so the grip under the taxi is the number the street shows.
 *
 * The holiday dressing — the lights, the fir, the rink, Santa — is the Snow Day's and stays there.
 * None of it costs a recompile: the cover is in every prop shader already, idle at 0
 * (`snowCompiledIn` in util/geo.js). What came before (every run turning squall into snow at four
 * minutes, then one weather rolled per run) is in docs/rendering-history.md.
 */
import { HALF_SPAN_X, HALF_SPAN_Z } from '../city/grid.js';

export const KINDS = ['sun', 'squall', 'snow'];
/**
 * What follows each kind, as weights over `KINDS`. A sun spell mostly stays sunny or clouds over; a
 * squall mostly breaks to sun, and a fifth of the time turns to snow; a snow mostly clears. Snow is
 * rolled about half as often as it was (0.25, 0.3, 0.3 until 2026-12-29) because its spells are twice
 * as long, so it still has about a quarter of a long run. Untuned.
 */
export const NEXT = {
  sun: [0.45, 0.4, 0.15],
  squall: [0.5, 0.3, 0.2],
  snow: [0.6, 0.3, 0.1],
};
/**
 * Seconds a spell lasts. A squall needs most of one crossing (75 s) to read as one, and a snow long
 * enough to finish building: the far corner is white ~200 s in (`RATE`).
 */
export const SPELL_MIN = 70;
export const SPELL_MAX = 130;
export const SNOW_MIN = 180;
export const SNOW_MAX = 240;
/** Seconds for the storm's sky, haze, lights and flakes to come in once it starts snowing. */
export const SNOW_IN = 30;
/** And to go, once it stops: quicker, the flakes stopping is the cue the snow has moved on. */
export const SNOW_OUT = 12;
/**
 * How fast the edge travels, units a second, and how fast the depth builds at the start, per
 * second. Tyler, 2026-12-29: "it's almost an instant white out. Would be more fun if you actually
 * watched it build up as you played." The noise in the cover (util/geo.js) shows nothing under a depth
 * of 0.2, 5% of the ground white at 0.24 and 95% at 0.65, so that 0.41 is all of the watching. At
 * 0.012 a second it was 35 s; at 0.0035 it is ~2 minutes, a whole shift. Where the snow starts, the
 * first patches show 26 s in and it is white at ~145 s; at the far corner, ~140 units off, a minute later.
 */
export const SPREAD = 2.4;
export const RATE = 0.0035;
/** The depth a snow opens on: still nothing to see (above), but not 45 s of flakes over bare ground first. */
export const LAID = 0.15;
export const COVER_MAX = 1.1;
/** How fast the depth drains when the snow moves on: about a minute from a white city to a bare one. */
export const MELT = 0.012;
/**
 * Santa's snow (game/santarun.js, `snowIn`): the depth builds this many times faster and the sky
 * comes in over `RUSH_SKY` seconds. The first patches show ~8 s in and the far corner is at 0.6 in
 * ~53 s (tools/probe.mjs): it builds through the 20 s break and the 40 s of collecting, and is white
 * for the end of it. It was in full inside the break until 2026-12-29, 4 s from bare to white.
 */
const RUSH = 3.5;
const RUSH_SKY = 9;
/** Where it starts: this far out toward a corner, as a share of the half-spans. */
const START_OUT = 0.7;
/** The deepest the start gets: deep enough to cover the far corner, ~200 units off, to the cap. */
const DEPTH_MAX = COVER_MAX + (RATE / SPREAD) * 2 * Math.hypot(HALF_SPAN_X, HALF_SPAN_Z);

/**
 * Fast weather (the Settings page's hidden `fastWeather` row, or `?weatherfast`; Tyler, 2026-11-29:
 * "a debug option to move through them faster"): the clock at `FAST` times, so a spell lasts 18-33 s, a snow 45-60.
 * The squall keeps its own clock.
 */
export const FAST = 4;

/** The cover at (x, z) for a snow `depth` deep at its start, `front`. */
export function coverAt(front, depth, x, z) {
  const d = depth - (RATE / SPREAD) * Math.hypot(x - front.x, z - front.z);
  return Math.min(COVER_MAX, Math.max(0, d));
}

/**
 * @param fast  whether Fast weather is on, read every frame.
 * @param pick  0..1, drawn for every roll: the kinds, the spells' lengths, the corners.
 * @param kind  one of `KINDS` to pin each run's first spell (`?weather=`), or null to roll it.
 */
export function createWeatherTurn({ fast = () => false, pick = Math.random, kind = null } = {}) {
  const front = { x: 0, z: 0 };
  const state = {
    /** The spell under way, one of `KINDS`. */
    kind: 'sun',
    /** Seconds on the clock when it runs out. */
    until: 0,
    clock: 0,
    running: false,
    /** 0..1: the snowstorm's sky, flakes and lights, city-wide. */
    snow: 0,
    /** The depth at the snow's start: what the shader's `uSnow.x` is handed. */
    depth: 0,
    /** No new squall cell. */
    closed: false,
    /** How many times a squall spell has begun this run: main.js restarts the squall's clock on each. */
    opened: 0,
    /** A snow spell called in for Santa (`snowIn`): it builds at `RUSH` times the rate. */
    rush: false,
    front,
  };

  const choose = (weights) => {
    let r = pick();
    for (let i = 0; i < KINDS.length; i++) {
      r -= weights[i];
      if (r < 0) return KINDS[i];
    }
    return KINDS[KINDS.length - 1];
  };

  function aim() {
    const k = Math.floor(pick() * 4) % 4;
    front.x = (k & 1 ? 1 : -1) * HALF_SPAN_X * START_OUT;
    front.z = (k & 2 ? 1 : -1) * HALF_SPAN_Z * START_OUT;
  }

  function start(next) {
    const was = state.kind;
    state.kind = next;
    const [min, max] = next === 'snow' ? [SNOW_MIN, SNOW_MAX] : [SPELL_MIN, SPELL_MAX];
    state.until = state.clock + min + pick() * (max - min);
    if (next === 'snow' && state.depth <= 0) aim();
    if (next === 'squall' && was !== 'squall') state.opened += 1;
    state.rush = false;
  }

  function step(dt) {
    state.clock += dt;
    if (state.clock >= state.until) start(choose(NEXT[state.kind]));
    const snowing = state.kind === 'snow';
    const rate = state.rush ? RATE * RUSH : RATE;
    state.depth = snowing ? Math.min(DEPTH_MAX, Math.max(LAID, state.depth) + rate * dt) : Math.max(0, state.depth - MELT * dt);
    state.snow = snowing ? Math.min(1, state.snow + dt / (state.rush ? RUSH_SKY : SNOW_IN)) : Math.max(0, state.snow - dt / SNOW_OUT);
    state.closed = state.kind !== 'squall';
  }

  function first() {
    state.clock = 0;
    state.depth = 0;
    state.snow = 0;
    state.opened = 0;
    state.closed = false;
    state.kind = 'sun';
    start(KINDS.includes(kind) ? kind : choose([1 / 3, 1 / 3, 1 / 3]));
    aim();
  }

  first();
  return {
    state,
    front,
    update(dt) {
      if (state.running) step(dt * (fast() ? FAST : 1));
      return state;
    },
    /** The cover at a point now — the grip under the taxi. */
    coverAt: (x, z) => coverAt(front, state.depth, x, z),
    /** Start the clock: the taxi is on the road. Idempotent. */
    begin() {
      if (state.running) return;
      state.running = true;
      state.closed = state.kind !== 'squall';
    },
    /**
     * Snow now, for Santa: a snow spell of at least `hold` seconds that builds `RUSH` times as fast.
     * A spell already snowing keeps its corner and is only lengthened and hurried.
     */
    snowIn(hold = 60) {
      if (state.kind !== 'snow') start('snow');
      state.until = Math.max(state.until, state.clock + hold);
      state.rush = true;
      state.closed = true;
    },
    /** Clock stopped, bare ground and a fresh first roll, for the next run. */
    reset() { state.running = false; first(); },
    /** Step the clock forward to `t` — `?weatherat=` and `__taxi.weather.seek`, for looking at a moment. */
    seek(t) {
      state.running = true;
      while (state.clock < t) step(Math.min(0.5, t - state.clock));
      state.closed = state.kind !== 'squall';
    },
  };
}
