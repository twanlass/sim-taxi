// game/hitcue.js in each of its four modes (`?hitcue=` absent, chip, edge, both), with hits
// landing on top of each other, a taxi that moves and one that is gone (`update(dt, null)`), and
// a clear. The DOM is tools/crashtrace/lib/dom.mjs: the chip's writes are `${number}` and read
// back exactly; the edge's `--hit-a` is the number handed to `toFixed(3)`.
import { installDom } from './lib/dom.mjs';
import { createHitCue, hitCueMode } from '../../src/game/hitcue.js';

const MAX_HP = 100;
const HITS = { 10: 12, 14: 30, 80: 55, 100: 3, 200: 70 };
const num = (s, re) => Number(s.match(re)[1]);

export default function run(t) {
  let frameNo = 0;
  for (const which of ['', 'chip', 'edge', 'both']) {
    const dom = installDom();
    const mode = hitCueMode(new URLSearchParams(which ? `hitcue=${which}` : ''));
    let projected = null;
    const project = (x, y, z) => { projected = [x, y, z]; return { x: x * 7.7 + 400, y: z * 7.1 - y * 3 + 300 }; };
    const cue = createHitCue({ mode, project, maxHp: MAX_HP, lowAt: 0.3, midAt: 0.6 });
    let hp = MAX_HP;
    let edge = 0;
    for (let frame = 0; frame <= 260; frame++) {
      const taxi = frame >= 150 && frame < 170 ? null : { x: frame * 0.21 - 9, z: 4 - frame * 0.13 };
      if (HITS[frame]) { hp = Math.max(0, hp - HITS[frame]); cue.hit({ damage: HITS[frame], hp, taxi: taxi ?? { x: 0, z: 0 } }); }
      if (frame === 230) cue.clear();
      if (frame === 240) { hp = 80; cue.hit({ damage: 20, hp, taxi: { x: 1, z: 2 } }); }
      dom.fixed.length = 0;
      cue.update(frame % 30 < 4 ? t.DT * 0.5 : t.DT, taxi);
      const out = { mode: which };
      if (mode.chip) {
        const root = document.getElementById('hit-chip');
        const el = root.querySelector('.hit-chip');
        out.chipShown = !root.hidden;
        out.chipLow = root.classList.contains('is-low');
        if (el.style.transform) {
          out.at = projected;
          out.scale = num(el.style.transform, /scale\(([^)]+)\)/);
          out.opacity = Number(el.style.opacity);
          out.fill = num(root.querySelector('.hit-chip-fill').style.width, /^(.*)%$/);
          out.lost = num(root.querySelector('.hit-chip-lost').style.width, /^(.*)%$/);
        }
      }
      if (mode.edge) {
        const printed = document.getElementById('hit-edge').style.getPropertyValue('--hit-a');
        if (dom.fixed.length) edge = dom.fixed[0];
        if (printed === '0') edge = 0;
        out.edge = edge;
      }
      if (cue.state) {
        out.chipT = cue.state.chip.t; out.edgeT = cue.state.edge.t; out.strength = cue.state.edge.strength;
      }
      t.emit(frameNo++, out);
    }
  }
}
