// city/crane.js's `update` as main.js builds it (`createCrane(city.crane, makeRng(runSeed + 547))`):
// six minutes of slewing, inching and dangling, with a long frame now and then, one past the 0.1 s
// clamp and one of zero.
import { makeRng } from '../../src/util/rng.js';
import { createLayout } from '../../src/city/layout.js';
import { planTrades } from '../../src/city/blockswaps.js';
import { createBuildings } from '../../src/city/buildings.js';
import { createCrane } from '../../src/city/crane.js';

export default function run(t) {
  const layout = planTrades(createLayout(makeRng(t.SEED)), t.SEED);
  const city = createBuildings(makeRng(t.SEED + 22), layout);
  const crane = createCrane(city.crane, makeRng(t.RUN + 547));
  const { slew } = crane;
  const trolleyGroup = slew.children.find((c) => c.name === 'crane-trolley-group');
  const pendulum = trolleyGroup.children.find((c) => c.name === 'crane-pendulum');
  const rope = pendulum.children.find((c) => c.name === 'crane-rope');
  const load = pendulum.children.find((c) => c.name === 'crane-load');
  const sample = (frame) => t.emit(frame, {
    slew: t.node(slew).q,
    trolley: t.node(trolleyGroup).p,
    pendulum: t.node(pendulum).q,
    rope: rope.scale.y,
    load: { y: load.position.y, q: t.node(load).q },
    lamp: crane.lamps.material.color.r,
  });
  sample(-1);
  for (let frame = 0; frame <= 21600; frame++) {
    const dt = frame === 777 ? 0 : frame === 1234 ? 0.25 : frame % 89 === 0 ? 0.05 : t.DT;
    crane.update(dt);
    if (frame % 30 === 0) sample(frame);
  }
}
