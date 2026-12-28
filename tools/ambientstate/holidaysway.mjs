// The holiday bulbs' tree anchors (game/holidaylights.js `aSway`), for the native renderer's sway
// of the two bulb meshes the kit carries (`holiday-bulbs-0`, `-1`) and of the fir's star.
//
// The kit holds the bulbs' instance matrices but not the anchors, so they come from here: the holiday
// city built as main.js builds it (`setHoliday(true)` before the props, L1180), in foliagecity.js's
// order, and `createHolidayLights` run over it as main.js L2316 runs it. Per set, in instance order,
// runs of bulbs that share a trunk, `[start, count, ax, az]` (as the kit's `treeSway` runs are); a
// bulb in no run hangs on a building. `check` is the first bulb's position, so the app can tell a
// kit baked off another city and leave the bulbs still rather than shake the wrong ones.
//
// `fir` is the fir as a foliage hit and where it goes in the dry city's list (`foliage.hits`): the
// dry bake has the statue there, which the taxi does not go through, so the app's holiday city
// would otherwise never kick its fir.
import { makeRng } from '../../src/util/rng.js';
import { createRiver } from '../../src/city/river.js';
import { createNorthPark } from '../../src/city/northpark.js';
import { createSouthShore } from '../../src/city/southshore.js';
import { createBuildings } from '../../src/city/buildings.js';
import { createProps, plantedCrowns, setHoliday } from '../../src/city/props.js';
import { createGraveyard } from '../../src/city/graveyard.js';
import { createHolidayLights, NO_ANCHOR } from '../../src/game/holidaylights.js';
import { foliageCity } from './foliagecity.js';

export default (ctx) => {
  const { seed, layout } = ctx;
  const dry = foliageCity(ctx).foliageHits;
  const planted = plantedCrowns();
  const before = planted.slice();
  planted.length = 0;
  setHoliday(true);
  let lights;
  let tree;
  let crowns;
  try {
    // The river first, as main.js has it: its banks and sandbar plant trees, and the bulbs hang on them.
    createRiver(makeRng(seed + 44), layout);
    createNorthPark(makeRng(seed + 53));
    createSouthShore(makeRng(seed + 61));
    const city = createBuildings(makeRng(seed + 22), layout);
    const props = createProps(makeRng(seed + 33), layout);
    if (layout.graveyardBlock) createGraveyard(layout.graveyardBlock, makeRng(seed + 131));
    tree = props.holidayTree;
    crowns = planted.slice();
    lights = createHolidayLights({ decks: city.decks, eaves: city.eaves, tree, crowns });
  } finally {
    setHoliday(false);
    planted.length = 0;
    planted.push(...before);
  }

  const sets = lights.anchors.map((anchors, i) => {
    const runs = [];
    anchors.forEach(([ax, az], j) => {
      if (ax === NO_ANCHOR) return;
      const last = runs[runs.length - 1];
      if (last && last[0] + last[1] === j && last[2] === ax && last[3] === az) last[1] += 1;
      else runs.push([j, 1, ax, az]);
    });
    const m = lights.meshes[i].instanceMatrix.array;
    return { count: anchors.length, runs, check: [m[12], m[13], m[14]] };
  });

  // The fir's hit, as main.js's `foliageHits` has it (one per trunk off its biggest lobe), and its
  // place: after every dry tree that was planted before it.
  let fir = null;
  if (tree) {
    const lobes = crowns.filter((c) => c.tx === tree.x && c.tz === tree.z);
    const big = lobes.reduce((a, c) => (!a || c.r > a.r ? c : a), null);
    if (big) {
      const order = [];
      for (const c of crowns) if (!order.some(([x, z]) => x === c.tx && z === c.tz)) order.push([c.tx, c.tz]);
      const at = order.findIndex(([x, z]) => x === tree.x && z === tree.z);
      const index = order.slice(0, at).filter(([x, z]) => dry.some((f) => f.kind === 'tree' && f.x === x && f.z === z)).length;
      fir = { index, hit: { kind: 'tree', x: big.tx, z: big.tz, y: big.y, r: big.r, post: 0, color: ctx.linear(big.color) } };
    }
  }
  return { sets, star: tree ? { x: tree.x, z: tree.z } : null, fir };
};
