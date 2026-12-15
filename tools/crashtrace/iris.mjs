// game/iris.js on a wall clock it does not own: a close on a spot that moves (a function), on
// uneven frames; a tap that skips to the end; reset; the replay's playhead driving it with
// `track` (forwards, backwards, out of range), then `tick` carrying on; a spot with no `y`.
// What the page is told (`#iris`'s background) is read as the numbers handed to `toFixed`.
import { installDom } from './lib/dom.mjs';
import { createIris } from '../../src/game/iris.js';

export default function run(t) {
  const dom = installDom();
  let pxPerUnit = 7.7;
  const project = (x, y, z) => ({ x: x * 7.7 + 195 - z * 2, y: z * 6.1 - y * 3.9 + 422 });
  const size = () => ({ width: 390, height: 844 });
  let skips = 0;
  const iris = createIris({ project, pxPerUnit: () => pxPerUnit, size, onSkip: () => { skips += 1; } });
  const node = document.body.children[0];
  let frame = 0;
  let painted = null;
  const step = (fn) => {
    dom.now += frame % 9 === 4 ? 33.4 : 16.7;
    dom.fixed.length = 0;
    const out = { ret: fn() ?? null };
    if (dom.fixed.length) painted = dom.fixed.slice(0, 3);
    if (node.style.background === '#000' || node.style.background === '') painted = null;
    t.emit(frame++, {
      ...out, active: iris.active(), done: iris.done(), zoom: iris.zoom(), elapsed: iris.elapsed(), hidden: node.hidden, skips,
      black: node.style.background === '#000', paint: painted,
    });
  };
  const moving = () => ({ x: 3 + frame * 0.05, y: 1.1, z: -2 + frame * 0.02 });
  step(() => iris.zoom());
  step(() => iris.start(moving));
  for (let k = 0; k < 170; k++) step(() => iris.tick());
  step(() => iris.reset());
  step(() => iris.start({ x: -4, z: 9 }));
  for (let k = 0; k < 30; k++) step(() => iris.tick());
  step(() => node.dispatch('pointerdown'));
  step(() => iris.tick());
  step(() => iris.reset());
  pxPerUnit = 11.3;
  for (const f of [0, 0.1, 0.35, 0.2, 0.8, 1, 1.4, -0.5, 0.95]) step(() => iris.track({ x: 1.5, y: 0.3, z: 2.5 }, f));
  for (let k = 0; k < 60; k++) step(() => iris.tick());
  step(() => iris.reset());
  step(() => iris.tick());
  step(() => node.dispatch('pointerdown'));
}
