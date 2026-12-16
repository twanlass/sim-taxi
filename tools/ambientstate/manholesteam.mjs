// game/manholesteam.js: the covers that vent (`manholes.userData.spots` with `steam`), in order.
// Which way the wind leans them and where the billows' clock starts are `makeRng(seed + 194)`,
// drawn in Game/ManholeSteam.swift.
import { createManholes } from '../../src/city/manholes.js';

export default ({ seed, makeRng }) => {
  const manholes = createManholes(makeRng(seed + 193), { classic: false });
  const vents = (manholes?.userData.spots ?? []).filter((s) => s.steam);
  return { vents: vents.map((s) => ({ x: s.x, z: s.z })) };
};
