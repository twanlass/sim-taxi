/**
 * A stand-in for game/arrest.js under the core trace (tools/storytrace/core.mjs): the scene at the
 * drop-off is ported on another branch, so the trace swaps it for this recorder on the web side and
 * for `StubArrest` (a `RobberyArrest`) in native/RocketRides/tools/storytrace/CoreTrace.swift, and
 * traces what game/robbery.js asks of it end to end.
 *
 * What it does, all of it:
 *  - `begin(at, figure, crew)`: drops any scene running (`abandon`), then takes each crew car the
 *    way arrest.js does (`arrest = true`, `holdAt` the junction, siren on, `chase = 1`, no U-turn)
 *    and routes it at the junction (`findRoute(planOrigin(car), at, serviceLaneCost)`).
 *  - `update(dt)`: counts the scene's seconds; at HOLD (4 s) hands every crew car back the way
 *    arrest.js's `standDown` does (`arrest = false`, `holdAt = null`, siren off, `chase = 0`,
 *    routed to the far corner from the taxi), releases the figure with a fade and goes off.
 *  - `abandon()`: off at once, the cars let go (`arrest = false`, `holdAt = null`) and the figure
 *    released without a fade.
 * Every call is logged in `arrestLog`.
 */
import { GRID_I, GRID_J } from '../../src/city/grid.js';
import { findRoute, planOrigin, serviceLaneCost } from '../../src/game/route.js';

export const arrestLog = [];
export const ARREST_HOLD = 4;

export function createArrest({ traffic, taxi }) {
  const state = { phase: 'off', time: 0, scenes: 0 };
  let crew = [];
  let figure = null;
  let J = null;
  const ids = () => crew.map((car) => traffic.cars.indexOf(car));
  function abandon() {
    if (state.phase === 'off') return;
    arrestLog.push({ call: 'abandon', crew: ids() });
    for (const car of crew) {
      car.arrest = false;
      car.holdAt = null;
    }
    figure?.release();
    figure = null;
    crew = [];
    state.phase = 'off';
  }
  function begin(at, held, cops) {
    abandon();
    J = { i: at.i, j: at.j };
    figure = held;
    crew = [...cops];
    state.phase = 'on';
    state.time = 0;
    state.scenes += 1;
    for (const car of crew) {
      car.arrest = true;
      car.holdAt = `${J.i},${J.j}`;
      car.siren = true;
      car.chase = 1;
      car.uturnWanted = false;
      car.route = findRoute(planOrigin(car), J, serviceLaneCost) ?? [];
      car.routeConsumed = false;
    }
    arrestLog.push({ call: 'begin', at: [J.i, J.j], figure: Boolean(held), crew: ids() });
  }
  function update(dt) {
    if (state.phase === 'off') return;
    state.time += dt;
    if (state.time < ARREST_HOLD) return;
    arrestLog.push({ call: 'handBack', crew: ids() });
    for (const car of crew) {
      car.arrest = false;
      car.holdAt = null;
      car.siren = false;
      car.chase = 0;
      car.uturnWanted = false;
      const out = { i: taxi.i > GRID_I / 2 ? 0 : GRID_I, j: taxi.j > GRID_J / 2 ? 0 : GRID_J };
      car.route = findRoute(planOrigin(car), out, serviceLaneCost) ?? [];
      car.routeConsumed = false;
    }
    figure?.release({ fade: true });
    figure = null;
    crew = [];
    state.phase = 'off';
  }
  return { state, begin, update, abandon, active: () => state.phase !== 'off' };
}
