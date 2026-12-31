// game/chopper.js at the web's seed and pad (`createChopper(scene, makeRng(runSeed + 233), city.pad,
// { onWash })`, main.js L3109): fourteen minutes, which is the first wait and several whole visits
// (in, settle, idle, lift, out, away), a stretch held by the police helicopter, and a visit asked
// for by hand. Every `onWash` call is recorded, since the dust it throws is main.js's.
import * as THREE from 'three';
import { makeRng } from '../../src/util/rng.js';
import { createLayout } from '../../src/city/layout.js';
import { planTrades } from '../../src/city/blockswaps.js';
import { createBuildings } from '../../src/city/buildings.js';
import { createChopper, CRUISE_ALT, ROTOR_FLIGHT, WEST_MARGIN } from '../../src/game/chopper.js';
import { HELI_SKID_DROP } from '../../src/geometry/helicopter.js';

export default function run(t) {
  const layout = planTrades(createLayout(makeRng(t.SEED)), t.SEED);
  const city = createBuildings(makeRng(t.SEED + 22), layout);
  const scene = new THREE.Scene();
  let washes = [];
  const chopper = createChopper(scene, makeRng(t.RUN + 233), city.pad, {
    onWash: (x, z, y, yaw, power, count, startSize) => washes.push([x, z, y, yaw, power, count, startSize ?? -1]),
  });
  const { heli } = chopper;
  const [mainBlade, mainDisc] = heli.mainHub.children;
  const [tailBlade, tailDisc] = heli.tailHub.children;
  const [lamp, halo] = heli.beacon.children;
  const held = (frame) => (frame >= 4200 && frame < 5400) || (frame >= 21000 && frame < 21600);
  for (let frame = 0; frame <= 50400; frame++) {
    chopper.update(t.DT, { hold: held(frame) });
    if (frame === 44000 && chopper.state.mode === 'away') chopper.visit();
    if (frame % 10 === 0) {
      t.emit(frame, {
        state: chopper.state,
        consts: { CRUISE_ALT, ROTOR_FLIGHT, WEST_MARGIN, HELI_SKID_DROP },
        washes,
        group: t.node(heli.group),
        mainHub: t.node(heli.mainHub),
        tailHub: t.node(heli.tailHub),
        beacon: heli.beacon.visible,
        castShadow: heli.body.castShadow,
        opacity: {
          body: heli.body.material.opacity, mainBlade: mainBlade.material.opacity, tailBlade: tailBlade.material.opacity,
          mainDisc: mainDisc.material.opacity, tailDisc: tailDisc.material.opacity, lamp: lamp.material.opacity, halo: halo.material.opacity,
        },
      });
      washes = [];
    }
  }
}
