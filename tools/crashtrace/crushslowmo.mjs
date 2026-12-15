// game/crushslowmo.js on a wall clock in ms: a start, a release, a start held by `holding`, a
// restart mid-ramp, a reset, and the disabled build.
import { createCrushSlowMo } from '../../src/game/crushslowmo.js';

export default function run(t) {
  const on = createCrushSlowMo();
  const off = createCrushSlowMo({ enabled: false });
  for (let frame = 0; frame <= 400; frame++) {
    const now = 1000 + frame * 16.7;
    if (frame === 5 || frame === 120 || frame === 150 || frame === 300) { on.start(now); off.start(now); }
    if (frame === 260) on.reset();
    const holding = frame >= 120 && frame < 190;
    const scale = on.scale(now, holding);
    t.emit(frame, { scale, active: on.active(), off: off.scale(now), offActive: off.active() });
  }
}
