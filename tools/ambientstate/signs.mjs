// The landmarks' per-frame `update`s (main.js L9436–L9446): what each starts from, read off the
// landmark as main.js builds it (the same seed offsets and options).
import { createBurgerJoint } from '../../src/city/burgerjoint.js';
import { createVetClinic } from '../../src/city/vetclinic.js';
import { createGarage } from '../../src/city/garage.js';
import { createGraveyard } from '../../src/city/graveyard.js';
import { roadsideKind } from '../../src/city/roadside.js';
import { createGasStation } from '../../src/city/gasstation.js';

export const GARAGE_OPTIONS = { sign: 'cutout', trim: true, flames: true, driveway: 'paved', exitLamp: true };

export default ({ seed, layout, city, makeRng }) => {
  const out = { roadside: layout.roadsideBlock ? roadsideKind(seed) : null };
  if (layout.graveyardBlock) {
    const graveyard = createGraveyard(layout.graveyardBlock, makeRng(seed + 131));
    const mist = graveyard.group.children.find((c) => c.name === 'graveyard-mist');
    out.graveyard = {
      hx: mist.userData.mist.hx,
      puffs: mist.userData.mist.puffs.map((p) => ({ x: p.x, z: p.z, vx: p.vx, phase: p.phase })),
    };
  }
  if (layout.garageBlock) {
    const garage = createGarage(layout.garageBlock, makeRng(seed + 99), GARAGE_OPTIONS);
    out.garage = {
      rand: garage.signPivot.userData.rand,
      // How far round the tube each vertex of `garage-neon` is, for the chase (Float32Array).
      lap: Array.from(garage.neon.geometry.userData.lap),
    };
  }
  if (layout.burgerBlock) {
    const burger = createBurgerJoint(layout.burgerBlock, makeRng(seed + 111), { driveway: 'paved' });
    // `smokeClock`: where the vent's smoke starts (main.js, `createVentSmoke`).
    out.burger = { signYaw: burger.sign.rotation.y, smokeClock: burger.entrySite.rand * 100 };
  }
  // The gas station's pylon: where the taxi drives through it, and how thick its pole is (main.js
  // `driveThroughSign`). The spring itself is constants in Signs.swift.
  if (layout.roadsideBlock && out.roadside === 'gas') {
    const gas = createGasStation(layout.roadsideBlock, makeRng(seed + 141));
    out.gasSign = { x: gas.sign.at.x, z: gas.sign.at.z, poleR: gas.sign.poleR };
  }
  if (city.vet) {
    const vet = createVetClinic(city.vet);
    out.vet = { rand: vet.site.anchor.rand };
  }
  return out;
};
