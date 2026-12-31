// game/tubeman.js at the web's seed (`makeRng(runSeed + 331)`), four minutes of bursts, sags and
// folds, with a long frame now and then (the sub-stepping) and a `settle()`. City 296's roadside
// is a gas station with a pump lane, which has no tube man, so he is stood on the lot's corner
// (`roadsideCorner`) as the car wash would stand him; the spot does not enter the motion.
import * as THREE from 'three';
import { makeRng } from '../../src/util/rng.js';
import { createLayout } from '../../src/city/layout.js';
import { planTrades } from '../../src/city/blockswaps.js';
import { roadsideCorner } from '../../src/city/roadside.js';
import { createTubeMan } from '../../src/game/tubeman.js';

const q = (o) => [o.quaternion.x, o.quaternion.y, o.quaternion.z, o.quaternion.w];

export default function run(t) {
  const layout = planTrades(createLayout(makeRng(t.SEED)), t.SEED);
  const man = createTubeMan(new THREE.Scene(), makeRng(t.RUN + 331), roadsideCorner(layout.roadsideBlock));
  const bones = man.joints.map((j) => j.children.find((c) => c.isBone));
  const sample = (frame) => t.emit(frame, {
    joints: man.joints.map(q),
    girth: bones.map((b) => [b.scale.x, b.scale.y, b.scale.z]),
    armRoot: man.arms.map((a) => q(a.root)),
    armChain: man.arms.map((a) => a.chain.map(q)),
    names: [man.holder.name, ...man.joints.map((j) => j.name), ...bones.map((b) => b.name),
      ...man.arms.flatMap((a) => [a.root.name, ...a.chain.map((c) => c.name)])],
  });
  sample(-1);
  for (let frame = 0; frame <= 14400; frame++) {
    const dt = frame % 97 === 0 ? 0.05 : frame % 211 === 0 ? 1 / 30 : t.DT;
    if (frame === 5000) man.settle(); else man.update(dt);
    if (frame % 20 === 0) sample(frame);
  }
}
