// game/tubeman.js: where the tube man stands. Everything else he does is the run's rng
// (`makeRng(runSeed + 331)`), which Game/TubeMan.swift draws from in the web's order.
import { roadsideKind } from '../../src/city/roadside.js';
import { createGasStation } from '../../src/city/gasstation.js';
import { createCarWash } from '../../src/city/carwash.js';

export default ({ seed, layout, makeRng }) => {
  const roadside = !layout.roadsideBlock ? null
    : (roadsideKind(seed) === 'gas' ? createGasStation : createCarWash)(layout.roadsideBlock, makeRng(seed + 141));
  const spot = roadside?.site.tubeMan ?? null;
  return { roadside: roadside ? roadsideKind(seed) : null, at: spot ? [spot.x, spot.y, spot.z] : null };
};
