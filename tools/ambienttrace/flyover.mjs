// game/flyover.js at the web's seed (`makeRng(runSeed + 155)`, main.js L3100): twelve minutes, which
// is the first wait and several whole crossings (launch, the fades at both ends, the wait between).
import * as THREE from 'three';
import { makeRng } from '../../src/util/rng.js';
import { createFlyover, trailRoll, PROP_SPIN } from '../../src/game/flyover.js';

export default function run(t) {
  const scene = new THREE.Scene();
  const flyover = createFlyover(scene, makeRng(t.RUN + 155));
  const plane = flyover.group;
  const blade = plane.children[1];
  const [body, , disc, trails] = plane.children;
  for (let frame = 0; frame <= 43200; frame++) {
    flyover.update(t.DT);
    if (frame === 40000 && !flyover.state.active) flyover.launch();   // the debug launch, mid-wait
    if (frame % 20 === 0) {
      t.emit(frame, {
        state: flyover.state,
        PROP_SPIN,
        trailRoll: [0, 0.4, 2.1, -1.3].map(trailRoll),
        plane: t.node(plane),
        blade: t.node(blade),
        opacity: { body: body.material.opacity, blade: blade.material.opacity, trails: trails.material.opacity, disc: disc.material.opacity },
      }, { trails: trails.geometry.attributes.position.array });
    }
  }
}
