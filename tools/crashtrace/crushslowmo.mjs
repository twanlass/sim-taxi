// game/crushslowmo.js on a wall clock in ms: a start, a release, a start held by `holding`, a
// restart mid-ramp, a reset, and the disabled build. Beside it, main.js's drift launch hang
// (`launchTimeScale`, Big Air and Mega Air) through the arc and taken with the crush's beat the way
// the frame takes it (`Math.min(crushScale, launchTimeScale(...))`, L9292).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createCrushSlowMo } from '../../src/game/crushslowmo.js';

// main.js boots a page and cannot be imported: its three lines are cut out of the source text,
// anchors asserted, so a change there shows up here as a failing diff rather than a stale copy.
const main = readFileSync(fileURLToPath(new URL('../../src/main.js', import.meta.url)), 'utf8');
const lines = ['const LAUNCH_SLOW_MO_MIN = ', 'const MEGA_SLOW_MO_MIN = ', 'const launchTimeScale = '].map((head) => {
  const found = main.split('\n').filter((l) => l.startsWith(head));
  if (found.length !== 1) throw new Error(`crushslowmo: main.js has ${found.length} lines starting "${head}"`);
  return found[0];
});
const { LAUNCH_SLOW_MO_MIN, MEGA_SLOW_MO_MIN, launchTimeScale } =
  new Function(`${lines.join('\n')}\nreturn { LAUNCH_SLOW_MO_MIN, MEGA_SLOW_MO_MIN, launchTimeScale };`)();

export default function run(t) {
  const on = createCrushSlowMo();
  const off = createCrushSlowMo({ enabled: false });
  for (let frame = 0; frame <= 400; frame++) {
    const now = 1000 + frame * 16.7;
    if (frame === 5 || frame === 120 || frame === 150 || frame === 300) { on.start(now); off.start(now); }
    if (frame === 260) on.reset();
    const holding = frame >= 120 && frame < 190;
    const scale = on.scale(now, holding);
    const u = (frame % 80) / 79;
    const big = launchTimeScale(u, LAUNCH_SLOW_MO_MIN);
    const mega = launchTimeScale(u, MEGA_SLOW_MO_MIN);
    t.emit(frame, {
      scale, active: on.active(), off: off.scale(now), offActive: off.active(),
      launch: { u, big, mega, plain: launchTimeScale(u), hang: Math.min(scale, frame % 2 ? mega : big) },
    });
  }
}
