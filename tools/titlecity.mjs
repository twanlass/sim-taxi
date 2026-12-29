/**
 * One city as the title's words see it (game/titlespots.js), built headless: what blocks the camera, what
 * is standing in the road, which kerbs have bike lanes. For tools/titlespots.mjs, which sweeps cities, and
 * tools/openingstate.mjs, which plans the native app's one.
 *
 * `rampTrucks: false` leaves the parked ramp trucks out, for the app, which has none.
 */
import { makeRng } from '../src/util/rng.js';
import { createLayout } from '../src/city/layout.js';
import { createBuildings } from '../src/city/buildings.js';
import { createGround } from '../src/city/ground.js';
import { bikeLines } from '../src/city/markings.js';
import { createProps } from '../src/city/props.js';
import { createGarage } from '../src/city/garage.js';
import { createBurgerJoint } from '../src/city/burgerjoint.js';
import { createGraveyard } from '../src/city/graveyard.js';
import { createCarWash } from '../src/city/carwash.js';
import { createGasStation } from '../src/city/gasstation.js';
import { roadsideKind } from '../src/city/roadside.js';
import { viaductOpen } from '../src/city/graffiti.js';
import { LTRAIN_DIMENSIONS, planLTrain } from '../src/game/ltrain.js';
import { planRampTrucks } from '../src/game/ramptruck.js';
import { setCityOccluders, sightlineClear } from '../src/game/sightline.js';
import { kerbTraffic } from '../src/game/titlespots.js';

export function titleCity(seed, { rampTrucks = true } = {}) {
  const layout = createLayout(makeRng(seed));
  createGround(makeRng(seed + 11), layout);
  const city = createBuildings(makeRng(seed + 22), layout);
  const props = createProps(makeRng(seed + 33), layout);
  const garage = layout.garageBlock && createGarage(layout.garageBlock, makeRng(seed + 99), {});
  const burger = layout.burgerBlock && createBurgerJoint(layout.burgerBlock, makeRng(seed + 111));
  const grave = layout.graveyardBlock && createGraveyard(layout.graveyardBlock, makeRng(seed + 131));
  const roadside = layout.roadsideBlock
    && (roadsideKind(seed) === 'gas' ? createGasStation : createCarWash)(layout.roadsideBlock, makeRng(seed + 141));
  setCityOccluders(city.mesh, city.domeMesh, props.mesh, ...(garage?.meshes ?? []), ...(burger?.meshes ?? []),
    ...(grave?.meshes ?? []), ...(roadside?.meshes ?? []));
  const plan = planLTrain();
  const under = viaductOpen(plan, { under: LTRAIN_DIMENSIONS.DECK_UNDERSIDE - 0.3,
    top: LTRAIN_DIMENSIONS.DECK_TOP + 3.6, half: LTRAIN_DIMENSIONS.DECK_HALF_W + 0.4 });
  return {
    clear: (x, y, z) => sightlineClear(x, y, z) && under(x, y, z),
    near: garage?.site.focus,
    bikes: bikeLines(),
    blocked: [
      ...(plan ? plan.columns.map((a) => ({ ...plan.world(a), r: 1.2 })) : []),
      ...(rampTrucks ? planRampTrucks(makeRng(seed + 811), layout) : []).flatMap(({ capsule: c }) => [0, 0.33, 0.67, 1].map((u) => (
        { x: c.ax + (c.bx - c.ax) * u, z: c.az + (c.bz - c.az) * u, r: 3.6 }))),
      ...kerbTraffic({ burger: burger?.site, donut: city.donut }),
    ],
  };
}
