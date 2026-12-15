// game/leaves.js: what `createLeaves` is handed by main.js (L3243): the park crowns the squall
// strips (each lobe's centre, radius and colour, linear) and the park plots a leaf comes to rest in.
import { foliageCity } from './foliagecity.js';

export default (ctx) => {
  const { parkCrowns, leafPlots } = foliageCity(ctx);
  return {
    crowns: parkCrowns.map((c) => ({ x: c.x, y: c.y, z: c.z, r: c.r, tx: c.tx, tz: c.tz, color: ctx.linear(c.color) })),
    plots: leafPlots.map(({ x0, z0, x1, z1 }) => ({ x0, z0, x1, z1 })),
  };
};
