/**
 * The city the app has, built headless as main.js builds it: the streets, the river, the lots and the fog line shaped
 * by hand (city/blockswaps.js) with it. `createLayout` alone is the generator's city, on other roads.
 *
 * Imports the game's own modules, so a tool that sets a global before it loads those has to `await import` this too.
 */
import { makeRng } from '../src/util/rng.js';
import { createLayout } from '../src/city/layout.js';
import { edgeLotsOf, fogLineOf, layByOf, planSwaps, riverBendOf, sweepsOf } from '../src/city/blockswaps.js';
import { setEdgeFogLine } from '../src/game/edgefog.js';

/** Also what puts the city's network back after a builder that is no purer than `createLayout`. */
export function nativeLayout(seed) {
  const layout = createLayout(makeRng(seed), {
    sweeps: sweepsOf(seed), bend: riverBendOf(seed), lots: edgeLotsOf(seed), bay: layByOf(seed),
  });
  setEdgeFogLine(fogLineOf(seed));   // before anything planted, which keeps out of the fog
  return planSwaps(layout, seed);
}
