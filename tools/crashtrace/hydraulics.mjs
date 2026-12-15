// game/hydraulics.js: every kick, rests set and cleared, a hop and its rebound, dropped frames
// (the substeps), and a reset.
import { createHydraulics } from '../../src/game/hydraulics.js';

const KINDS = ['pump', 'bigPump', 'nose', 'tail', 'left', 'right', 'hop', 'nope'];

export default function run(t) {
  const h = createHydraulics();
  for (let frame = 0; frame <= 600; frame++) {
    if (frame % 23 === 4) h.kick(KINDS[(frame / 23 | 0) % KINDS.length]);
    if (frame === 60) h.kick('hop');
    if (frame === 62) h.kick('hop');
    if (frame === 200) h.setRest(-0.1, 0.05, -0.03);
    if (frame === 330) h.setRest();
    if (frame === 450) h.reset();
    const dt = frame % 40 === 7 ? 1 / 15 : frame % 50 < 6 ? t.DT * 0.3 : t.DT;
    h.update(dt);
    const s = h.state;
    t.emit(frame, { lift: s.lift, pitch: s.pitch, roll: s.roll, hop: s.hop, vLift: s.vLift, vPitch: s.vPitch, vRoll: s.vRoll, vHop: s.vHop, rest: [s.rest.lift, s.rest.pitch, s.rest.roll], busy: h.busy() });
  }
}
