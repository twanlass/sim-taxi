// game/chopper.js: the one rooftop helipad (`city.pad`, city/buildings.js) the helicopter visits,
// and the two numbers it takes from other modules.
import { HELI_SKID_DROP } from '../../src/geometry/helicopter.js';
import { WEST_CLEAR_X } from '../../src/city/westedge.js';

export default function bake(ctx) {
  const pad = ctx.city.pad;
  return {
    pad: pad ? { x: pad.x, z: pad.z, y: pad.y, r: pad.r, cw: pad.cw, cd: pad.cd } : null,
    HELI_SKID_DROP,
    // -Infinity on the small city (no west edge); JSON has no infinity, so null says so.
    WEST_CLEAR_X: Number.isFinite(WEST_CLEAR_X) ? WEST_CLEAR_X : null,
  };
}
