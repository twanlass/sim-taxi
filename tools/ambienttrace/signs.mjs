// The landmarks' per-frame `update`s as main.js builds and calls them (L9436–L9446): the burger's
// sign, the vet's dog, the depot's cutout with its neon and exit lamp (the door opened and shut
// twice over the run), and the graveyard's mist under a `dark` that swings day to night and back.
// Four minutes. The roadside business at this seed is the gas station, whose `update` is empty.
import { makeRng } from '../../src/util/rng.js';
import { createLayout } from '../../src/city/layout.js';
import { planTrades } from '../../src/city/blockswaps.js';
import { createBuildings } from '../../src/city/buildings.js';
import { createBurgerJoint, SIGN_SPIN } from '../../src/city/burgerjoint.js';
import { createVetClinic } from '../../src/city/vetclinic.js';
import { createGarage } from '../../src/city/garage.js';
import { createGraveyard } from '../../src/city/graveyard.js';
import { GARAGE_OPTIONS } from '../ambientstate/signs.mjs';

export default function run(t) {
  const layout = planTrades(createLayout(makeRng(t.SEED)), t.SEED);
  const city = createBuildings(makeRng(t.SEED + 22), layout);
  const graveyard = createGraveyard(layout.graveyardBlock, makeRng(t.SEED + 131));
  const garage = createGarage(layout.garageBlock, makeRng(t.SEED + 99), GARAGE_OPTIONS);
  const burger = createBurgerJoint(layout.burgerBlock, makeRng(t.SEED + 111), { driveway: 'paved' });
  const vet = createVetClinic(city.vet);
  const mist = graveyard.group.children.find((c) => c.name === 'graveyard-mist');
  const door = (frame) => {
    const f = frame % 7200;
    if (f < 1800) return 0;
    if (f < 1920) return (f - 1800) / 120;
    if (f < 2400) return 1;
    if (f < 2520) return 1 - (f - 2400) / 120;
    return 0;
  };
  const sample = (frame) => t.emit(frame, {
    burger: t.node(burger.sign).q,
    vet: { head: t.node(vet.head).q, tongue: vet.tongue.scale.y },
    garage: {
      pivot: t.node(garage.signPivot).q,
      lamp: garage.exitLamp.material.color.r,
      bloom: garage.exitLamp.userData.bloomScale,
    },
    graveyard: {
      puffs: mist.children.map((m) => t.node(m).p),
      names: mist.children.map((m) => m.name),
      opacity: mist.children[0].material.opacity,
    },
  }, { neon: garage.neon.geometry.attributes.color.array });
  sample(-1);
  for (let frame = 0; frame <= 14400; frame++) {
    const dt = frame % 113 === 0 ? 0.05 : t.DT;
    const dark = Math.abs(((frame % 2400) / 1200) - 1);
    garage.setDoor(door(frame));
    burger.update(dt, SIGN_SPIN);
    vet.update(dt);
    garage.update(dt);
    graveyard.update(dt, dark);
    if (frame % 30 === 0) sample(frame);
  }
}
