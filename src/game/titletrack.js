import { viaductOpen } from '../city/graffiti.js';
import { LTRAIN_DIMENSIONS } from './ltrain.js';

/**
 * Whether the camera sees past the L to a point, for the title's words (game/titlespots.js): `withTrain`
 * keeps clear of a train on the deck too, `bare` only of the deck itself. `plan` is `planLTrain()`, or null.
 */
export const titleTrack = (plan) => {
  const { DECK_UNDERSIDE, DECK_TOP, DECK_HALF_W } = LTRAIN_DIMENSIONS;
  return {
    withTrain: viaductOpen(plan, { under: DECK_UNDERSIDE - 0.3, top: DECK_TOP + 3.6, half: DECK_HALF_W + 0.4 }),
    bare: viaductOpen(plan, { under: DECK_UNDERSIDE - 0.1, top: DECK_TOP + 0.6, half: DECK_HALF_W + 0.1 }),
  };
};
