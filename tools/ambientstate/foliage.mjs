// main.js `foliageHits` (L3226): every tree (one entry per trunk, off its biggest lobe) and every
// flower bed the free-driven taxi can go through, in main.js's order, and the body radius the reach
// is measured from (`freeDrive.tune.bodyR`, whose default is FREE_TUNING's).
import { foliageCity } from './foliagecity.js';
import { FREE_TUNING } from '../../src/game/freedrive.js';

export default (ctx) => {
  const { foliageHits } = foliageCity(ctx);
  return {
    bodyR: FREE_TUNING.bodyR,
    hits: foliageHits.map((f) => ({ kind: f.kind, x: f.x, z: f.z, y: f.y, r: f.r, post: f.post, ...(f.bank ? { bank: true } : {}), color: ctx.linear(f.color) })),
  };
};
