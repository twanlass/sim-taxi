// game/pigeonkeeper.js as main.js builds it (`createPigeonKeeper(city.loft, makeRng(runSeed + 971))`): six minutes
// of it, which is half a dozen flights. Every bird's place and wings, the pole, the rag and the keeper's corners.
import * as THREE from 'three';
import { makeRng } from '../../src/util/rng.js';
import { nativeLayout } from '../nativelayout.mjs';
import { createBuildings } from '../../src/city/buildings.js';
import { createPigeonKeeper } from '../../src/game/pigeonkeeper.js';

export default function run(t) {
  const city = createBuildings(makeRng(t.SEED + 22), nativeLayout(t.SEED));
  const keeper = createPigeonKeeper(city.loft, makeRng(t.RUN + 971));
  const pole = keeper.group.getObjectByName('pigeon-pole');
  const rag = keeper.group.getObjectByName('pigeon-rag');
  const at = new THREE.Vector3();
  const sample = (frame) => {
    keeper.group.updateMatrixWorld(true);
    t.emit(frame, {
      flights: keeper.state.flights,
      landings: keeper.state.landings,
      up: keeper.state.up,
      birds: keeper.birds.flatMap((b) => [b.x, b.y, b.z, b.yaw, b.roll, b.pitch, b.flap, b.sweep, b.size]),
      pole: [...pole.position.toArray(), ...pole.quaternion.toArray()],
      rag: [...rag.position.toArray(), rag.rotation.y, rag.rotation.z],
      hands: ['handL', 'handR', 'head'].flatMap((j) => keeper.person.joints[j].getWorldPosition(at).toArray()),
      shadow: keeper.meshes[0].castShadow ? 1 : 0,
    });
  };
  sample(-1);
  for (let frame = 0; frame <= 21600; frame++) {
    const dt = frame === 777 ? 0 : frame === 1234 ? 0.25 : frame % 89 === 0 ? 0.05 : t.DT;
    keeper.update(dt);
    if (frame % 30 === 0) sample(frame);
  }
}
