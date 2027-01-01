// city/pigeonloft.js: the roof the pigeon keeper works on, as `createPigeonKeeper(city.loft, makeRng(runSeed + 971))`
// reads it. The shed itself is in city.bin; the keeper, the pole and the birds are Game/PigeonKeeper.swift's.
import { loftPerches } from '../../src/city/pigeonloft.js';

export default ({ city }) => {
  const site = city.loft;
  if (!site) return null;
  const rect = ({ x0, x1, z0, z1 }) => [x0, x1, z0, z1];
  const { solid, perches } = loftPerches(site);
  return {
    bounds: rect(site.bounds),
    keep: site.keep.map(rect),
    solid: rect(solid),
    perches: perches.map((p) => [p.x, p.y, p.z]),
    y: site.y,
    lapY: site.lapY,
    keeper: [site.keeper.x, site.keeper.z],
    centre: [site.centre.x, site.centre.z],
    anchor: [site.anchor.x, site.anchor.z],
  };
};
