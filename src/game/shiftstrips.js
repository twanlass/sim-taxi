/**
 * A shift's news: two strips torn out of The Daily Fare and slapped onto the frozen game. Yellow for the
 * next shift, green for one made, red for one missed; the second strip has the numbers, as pictures.
 *
 * Tyler, 2026-12-28, on the design canvas, wanting it "less full screen ... an overlay that shows the
 * paused game behind it", then "do a version that matches the front page aesthetic", then "this is also
 * working. build it!". They took over from two black screens (game/shiftdone.js and shiftstart.js, which
 * still say when; `?shiftstrips=classic` brings the black back) and, on a miss, from nothing: the red one
 * stands for about two seconds before the front page (game/frontpage.js) spins in.
 *
 * The next shift waits for a tap; a finished one goes by itself after three seconds, or on a tap. A tap
 * plays the strips off to the right with the sim picking up under them. In Joystick mode a thumb put on the
 * stick or a pedal is the tap, and is driving when they are gone.
 *
 * The clock is this module's own and stands still under a pause, or the app put away in the middle of one
 * would come back to a strip already gone. The look is src/newspaper.css, the paper is game/newsprint.js.
 */
import { PALETTE } from '../palette.js';
import { createStage, el, tornSheet, riderIcon, billPile, fitHeadline } from './newsprint.js';

const alarmUrl = new URL('../../assets/hud/shift-alarm.webp', import.meta.url).href;

export const STRIP_BEATS = Object.freeze({
  /** The sim's slide to a stop, over by the time the second strip lands. */
  down: 350,
  /** Strips off, and the sim back up under them. */
  out: 450,
  /** When a tap counts: later than the landing, or the thumb still driving at the buzzer takes them down unread. */
  arm: 1300,
  /** How long a made or a missed shift stands. The next one waits for the tap. */
  hold: Object.freeze({ next: Infinity, done: 3400, failed: 2400 }),
});

const clamp01 = (v) => Math.max(0, Math.min(1, v));
/** The sim's time scale `ms` in, `leftAt` being when they were sent off (or Infinity). */
export const stripScale = (ms, leftAt = Infinity) => (ms < leftAt
  ? clamp01(1 - ms / STRIP_BEATS.down) : clamp01((ms - leftAt) / STRIP_BEATS.out));
/** How much of `n` a count shows: one at a time from `from` ms, a step each `step`, never more than `most` steps. */
export function stripCount(ms, n, { from, step, most = n }) {
  const steps = Math.min(n, most);
  if (steps <= 0) return n;
  return Math.round((n * Math.max(0, Math.min(steps, Math.floor((ms - from) / step) + 1))) / steps);
}

const mmss = (secs) => `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
const riders = (n) => `${n} ${n === 1 ? 'rider' : 'riders'}`;

/** The words of each: `{ kind, shift, first, need, got, seconds, earned }`. Pure, for the checks. */
export function stripWords(news) {
  const { kind, shift, need, got = 0 } = news;
  if (kind === 'next') {
    return { title: news.first ? `SHIFT ${shift}` : `NEXT: SHIFT ${shift}`, edition: 'Morning edition', line: 'Ready?',
      label: `${news.first ? '' : 'Next: '}Shift ${shift}. ${riders(need)} in ${mmss(news.seconds)}. Tap to continue.` };
  }
  if (kind === 'done') {
    return { title: 'SHIFT COMPLETE!', edition: 'Good news edition', line: `Shift ${shift}`,
      label: `Shift ${shift} complete. ${got} of ${riders(need)}, $${news.earned} earned.` };
  }
  const short = need - got;
  return { title: 'SHIFT FAILED!', edition: 'Bad news edition',
    line: `${short <= 2 ? 'Just ' : ''}${riders(short)} short!`,
    label: `Shift ${shift} failed. ${got} of ${riders(need)}.` };
}

const INK = { next: ['pressYellow', 'pressInk', 11], done: ['pressGreen', 'pressInk', 23], failed: ['pressRed', 'pressTorn', 35] };
/** Where the strips lie on each stage: left, top, width, the two heights and the gap. */
const LAY = { wide: { x: 64, y: 81, w: 716, a: 126, b: 82, gap: 12 }, tall: { x: 14, y: 236, w: 362, a: 104, b: 112, gap: 12 } };

export function createShiftStrips({ parent = document.body } = {}) {
  let up = null;

  function clear() {
    if (!up) return;
    cancelAnimationFrame(up.raf);
    window.removeEventListener('pointerdown', onTap, true);
    window.removeEventListener('keydown', onKey, true);
    up.stage.close();
    up.node.remove();
    document.body.classList.remove('strips-up');
    up = null;
  }

  function leave() {
    if (!up || up.ms >= up.leftAt) return;
    up.leftAt = up.ms;
    up.node.classList.add('is-leaving');
    document.body.classList.remove('strips-up');
    up.onLeave?.();
  }
  const paused = () => document.body.classList.contains('is-paused');
  const onTap = () => { if (up && up.ms >= STRIP_BEATS.arm && !paused()) leave(); };
  // Any key that is not a pause: whoever steers with the keyboard or a pad (which presses keys) has no tap.
  const onKey = (event) => { if (!event.repeat && event.key !== 'Escape' && event.key !== 'Tab') onTap(); };

  /** A number that holds its finished width while it counts. */
  function counter(final, write) {
    const node = el('span', '', final);
    node.style.minWidth = `${final.length * 0.6}em`;
    up.counts.push((ms) => { const text = write(ms); if (node.textContent !== text) node.textContent = text; });
    return node;
  }

  function row(news) {
    const wide = !up.stage.tall;
    const size = wide ? 40 : 32;
    const { kind, need, got = 0 } = news;
    const people = el('span', 'strip-stat');
    const icon = riderIcon(size);
    if (kind === 'failed') {
      people.classList.add('is-short');
      people.append(icon, el('span', '', `${got}/${need}`));
    } else {
      icon.classList.add('strip-pop');
      const n = kind === 'next' ? need : got;
      const tail = kind === 'next' ? '' : `/${need}`;
      const timing = { from: 750, step: 100, most: 8 };
      people.append(icon, counter(`${n}${tail}`, (ms) => (ms < timing.from ? tail : `${stripCount(ms, n, timing)}${tail}`)));
    }
    if (kind === 'next') {
      const clock = el('span', 'strip-stat');
      const alarm = el('img', 'strip-alarm strip-drop');
      alarm.src = alarmUrl;
      alarm.alt = '';
      const quarters = Math.max(1, Math.round(news.seconds / 15));
      clock.append(alarm, counter(mmss(news.seconds), (ms) => (ms < 1580 ? ''
        : mmss(stripCount(ms, news.seconds, { from: 1580, step: 440 / quarters, most: quarters })))));
      return [people, clock];
    }
    const money = el('span', 'strip-stat');
    const w = wide ? 66 : 50;
    if (kind === 'failed') money.append(billPile(w), el('span', '', `$${news.earned}`));
    else {
      money.append(billPile(w, (i) => 1150 + 90 * i), counter(`$${news.earned}`, (ms) => (ms < 1450 ? ''
        : `$${stripCount(ms, news.earned, { from: 1450, step: 90, most: 9 })}`)));
    }
    return [people, money];
  }

  function step(now) {
    const own = up;
    if (!own) return;
    // Held under a pause, and a frame the browser sat on for a second is not a second of reading.
    if (!paused()) own.ms += Math.min(100, Math.max(0, now - own.last));
    own.last = now;
    for (const count of own.counts) count(own.ms);
    if (own.ms >= STRIP_BEATS.hold[own.kind]) leave();
    if (own.ms >= own.leftAt + STRIP_BEATS.out) { clear(); return; }
    own.raf = requestAnimationFrame(step);
  }

  return {
    /** `news` is `stripWords`'s. `onLeave` is called as they start to go, on a tap or by themselves. */
    show(news, { onLeave = null } = {}) {
      clear();
      const words = stripWords(news);
      const [paper, ink, seed] = INK[news.kind];
      const node = el('div');
      node.id = 'shift-strips';
      node.setAttribute('role', 'status');
      node.setAttribute('aria-label', words.label);
      parent.append(node);
      const stage = createStage(node);
      up = { node, stage, kind: news.kind, ms: 0, last: performance.now(), leftAt: Infinity, raf: 0, counts: [], onLeave };
      const lay = stage.tall ? LAY.tall : LAY.wide;
      const strip = (name, y, h, colour, s, dots) => {
        const box = el('div', `strip ${name}`);
        box.style.cssText = `left:${lay.x}px;top:${y}px;width:${lay.w}px;height:${h}px`;
        box.append(tornSheet(lay.w, h, colour, s, dots));
        stage.node.append(box);
        return box;
      };
      const a = strip('strip-a', lay.y, lay.a, PALETTE[paper], seed, true);
      a.style.color = PALETTE[ink];
      const mast = el('div', 'strip-mast');
      mast.append(el('span', 'press-name', 'The Daily Fare'), el('span', '', words.edition));
      const title = el('div', 'press-headline', words.title);
      a.append(mast, title);
      const b = strip('strip-b', lay.y + lay.a + lay.gap, lay.b, PALETTE.pressPaper, seed + 7, false);
      const line = el('div', 'strip-row');
      line.append(el('span', 'press-name', words.line), ...row(news));
      b.append(line);
      // A miss goes on to the front page by itself, so there is nothing to be told to do.
      if (news.kind !== 'failed') stage.node.append(el('div', 'press-tap', 'Tap to continue'));
      fitHeadline(title, lay.w - 2 * (stage.tall ? 20 : 32));
      document.body.classList.add('strips-up');
      window.addEventListener('pointerdown', onTap, true);
      window.addEventListener('keydown', onKey, true);
      step(performance.now());
    },
    isUp: (kind = up?.kind) => Boolean(up) && up.kind === kind,
    /** Still being read: up, and not yet sent off. */
    waiting: () => Boolean(up) && up.ms < up.leftAt,
    /** The sim's time scale under them; 1 when they are not up, or for a miss, whose run is already over. */
    scale: () => (up && up.kind !== 'failed' ? stripScale(up.ms, up.leftAt) : 1),
    reset: clear,
  };
}
