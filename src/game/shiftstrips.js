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
 *
 * **What a shift brings for the first time is on its yellow pair**, where "Ready?" otherwise is: a paper
 * cut-out of the model, "New this shift" and its name (Tyler, 2026-12-29, on the canvas: "intro the new
 * shift elements here ... in the space where Ready? is today"; `FRESH`, `freshFor`). A shift that brings
 * nothing new keeps "Ready?".
 *
 * **An off-duty event that runs out of time** gets the red pair small, in the middle of the screen with "Tap to
 * continue" under it (`event`). Tyler, 2026-12-31: "almost like a mini new shift newspaper ui", then on the
 * canvas, of a first cut that came and went over the game still being driven: "should be centered on the
 * screen and have a tap to continue below it". So it stops the game and waits like the next shift does, but the shift
 * timer stays up over it: the event's last time and count are what it is about. One that went right (`good`) is the
 * same pair in green; Tyler, 2026-12-31, of the lunch rush's and Santa's on the canvas: "looks great".
 */
import { PALETTE } from '../palette.js';
import { createStage, el, tornSheet, riderIcon, billPile, fitHeadline } from './newsprint.js';

const alarmUrl = new URL('../../assets/hud/shift-alarm.webp', import.meta.url).href;

/**
 * What a shift can bring for the first time, in the order they are looked for. `w x y` lay the cut-out
 * on the wide strip as the boards have it (stage px: its width, and how far its box's corner is moved),
 * `tall` is its width upright, where it stands at the strip's right end. The pictures are the workshop's
 * models with a paper edge cut round them; /mnt/project-files/ui-canvas/src/new-shift/ has how.
 */
export const FRESH = Object.freeze({
  cops: Object.freeze({ name: 'Cops', src: new URL('../../assets/hud/new-cops.webp', import.meta.url).href, w: 150, x: 0, y: -24, tall: 104 }),
  vips: Object.freeze({ name: 'VIP riders', src: new URL('../../assets/hud/new-vips.webp', import.meta.url).href, w: 178, x: -6, y: -15, tall: 128 }),
  robos: Object.freeze({ name: 'Robo-taxis', src: new URL('../../assets/hud/new-robos.webp', import.meta.url).href, w: 164, x: -4, y: -14, tall: 120 }),
  parcels: Object.freeze({ name: 'Deliveries', src: new URL('../../assets/hud/new-parcels.webp', import.meta.url).href, w: 164, x: -4, y: -20, tall: 116 }),
});
/**
 * The key of what shift `n` has that no shift before it had, or null: a solo shift sends the others
 * away and they come back later (shiftplan.js), which is not news. `counts` is how many of each a
 * shift has out, by key (main.js hands it the game's own rules: waves.js `patrolsFor`, specialriders.js
 * `perShift`, robotaxi.js `shiftRobos`), so moving when one starts moves its announcement. Pure.
 */
export function freshFor(n, counts) {
  for (const key of Object.keys(FRESH)) {
    const count = counts[key];
    if (!count || !(count(n) > 0)) continue;
    let seen = false;
    for (let k = 1; k < n && !seen; k++) seen = count(k) > 0;
    if (!seen) return key;
  }
  return null;
}

export const STRIP_BEATS = Object.freeze({
  /** The sim's slide to a stop, over by the time the second strip lands. */
  down: 350,
  /** Strips off, and the sim back up under them. */
  out: 450,
  /** The controls fade back in this fast as the strips go (`body.strips-up` in newspaper.css), and take input again then. */
  back: 150,
  /** When a tap counts: later than the landing, or the thumb still driving at the buzzer takes them down unread. */
  arm: 1300,
  /** How long a made or a missed shift stands. The next one and an event's wait for the tap. */
  hold: Object.freeze({ next: Infinity, done: 3400, failed: 2400, event: Infinity }),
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

/** Are the controls off the screen `ms` in? They take no input for as long (Tyler, 2026-12-29). */
export const stripsHide = (ms, leftAt = Infinity) => ms < leftAt + STRIP_BEATS.back;

const mmss = (secs) => `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
const riders = (n) => `${n} ${n === 1 ? 'rider' : 'riders'}`;

/** The words of each: `{ kind, shift, first, need, got, seconds, earned, fresh }`, an event's its own `{ title, line, good }`. Pure, for the checks. */
export function stripWords(news) {
  const { kind, shift, need, got = 0 } = news;
  if (kind === 'next') {
    const fresh = FRESH[news.fresh]?.name;
    return { title: news.first ? `SHIFT ${shift}` : `NEXT: SHIFT ${shift}`, edition: 'Morning edition', line: fresh ?? 'Ready?',
      label: `${news.first ? '' : 'Next: '}Shift ${shift}. ${fresh ? `New this shift: ${fresh}. ` : ''}${riders(need)} in ${mmss(news.seconds)}. Tap to continue.` };
  }
  if (kind === 'done') {
    return { title: 'SHIFT COMPLETE!', edition: 'Good news edition', line: `Shift ${shift}`,
      label: `Shift ${shift} complete. ${got} of ${riders(need)}, $${news.earned} earned.` };
  }
  if (kind === 'event') return { title: news.title, edition: news.good ? 'Good news edition' : 'Bad news edition', line: news.line, label: `${news.title} ${news.line}. Tap to continue.` };
  const short = need - got;
  return { title: 'SHIFT FAILED!', edition: 'Bad news edition',
    line: `${short <= 2 ? 'Just ' : ''}${riders(short)} short!`,
    label: `Shift ${shift} failed. ${got} of ${riders(need)}.` };
}

const INK = { next: ['pressYellow', 'pressInk', 11], done: ['pressGreen', 'pressInk', 23], failed: ['pressRed', 'pressTorn', 35], event: ['pressRed', 'pressTorn', 47], good: ['pressGreen', 'pressInk', 47] };
/** Where the strips lie on each stage: left, top, width, the two heights and the gap. */
const LAY = { wide: { x: 64, y: 81, w: 716, a: 126, b: 82, gap: 12 }, tall: { x: 14, y: 236, w: 362, a: 104, b: 112, gap: 12 } };
/** A headline longer than "OUT OF TIME!" has the first strip's whole width, and the second hangs lower, clear of it. */
const LONG = { from: 13, y: 62, font: 35 };
/** An event's: one size either way up, the second over the first's bottom right corner (`x y` from the first's), and how far under them the tap line is. */
const SMALL = { a: { w: 320, h: 74 }, b: { w: 158, h: 36, x: 196, y: 50 }, tap: 22 };

export function createShiftStrips({ parent = document.body } = {}) {
  let up = null;

  function clear() {
    if (!up) return;
    cancelAnimationFrame(up.raf);
    window.removeEventListener('pointerdown', onTap, true);
    window.removeEventListener('keydown', onKey, true);
    up.stage.close();
    up.node.remove();
    document.body.classList.remove('strips-up', 'event-strips');
    up = null;
  }

  function leave() {
    if (!up || up.ms >= up.leftAt) return;
    up.leftAt = up.ms;
    up.node.classList.add('is-leaving');
    document.body.classList.remove('strips-up', 'event-strips');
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
      const [paper, ink, seed] = INK[news.good ? 'good' : news.kind];
      const node = el('div');
      node.id = 'shift-strips';
      node.setAttribute('role', 'status');
      node.setAttribute('aria-label', words.label);
      parent.append(node);
      const stage = createStage(node);
      up = { node, stage, kind: news.kind, ms: 0, last: performance.now(), leftAt: Infinity, raf: 0, counts: [], onLeave };
      const lay = stage.tall ? LAY.tall : LAY.wide;
      const small = news.kind === 'event';
      const strip = (name, y, h, colour, s, dots, x = lay.x, w = lay.w) => {
        const box = el('div', `strip ${name}`);
        box.style.cssText = `left:${x}px;top:${y}px;width:${w}px;height:${h}px`;
        box.append(tornSheet(w, h, colour, s, dots, ...(small ? [24] : [])));
        stage.node.append(box);
        return box;
      };
      const long = small && news.title.length >= LONG.from;
      const by = long ? LONG.y : SMALL.b.y;
      // The middle of the pair is the middle of the stage.
      const at = { x: (stage.w - SMALL.b.x - SMALL.b.w) / 2, y: (stage.h - by - SMALL.b.h) / 2 };
      const a = small ? strip('strip-a', at.y, SMALL.a.h, PALETTE[paper], seed, true, at.x, SMALL.a.w)
        : strip('strip-a', lay.y, lay.a, PALETTE[paper], seed, true);
      a.style.color = PALETTE[ink];
      const mast = el('div', 'strip-mast');
      mast.append(el('span', 'press-name', 'The Daily Fare'), el('span', '', words.edition));
      const title = el('div', 'press-headline', words.title);
      a.append(mast, title);
      const b = small ? strip('strip-b', at.y + by, SMALL.b.h, PALETTE.pressPaper, seed + 7, false, at.x + SMALL.b.x, SMALL.b.w)
        : strip('strip-b', lay.y + lay.a + lay.gap, lay.b, PALETTE.pressPaper, seed + 7, false);
      const line = el('div', 'strip-row');
      const fresh = news.kind === 'next' ? FRESH[news.fresh] : null;
      if (small) b.append(el('div', 'scrap-line press-name', words.line));
      else if (fresh) {
        const said = el('span', 'strip-fresh');
        // Sideways the words start just past the cut-out, whose paper edge is most of that gap.
        if (!stage.tall) said.style.marginLeft = `${fresh.w + fresh.x + 22}px`;
        said.append(el('span', '', 'New this shift'), el('span', 'press-name', words.line));
        line.append(said, ...row(news));
        // The cut-out stands over the strip's edge, so it is the strip's child and not the row's.
        const cut = el('img', 'strip-cut');
        cut.src = fresh.src;
        cut.alt = '';
        cut.style.cssText = stage.tall ? `width:${fresh.tall}px` : `left:${32 + fresh.x}px;top:${fresh.y}px;width:${fresh.w}px`;
        b.append(line, cut);
      } else {
        line.append(el('span', 'press-name', words.line), ...row(news));
        b.append(line);
      }
      // A miss goes on to the front page by itself, so there is nothing to be told to do.
      if (news.kind !== 'failed') {
        const tap = el('div', 'press-tap', 'Tap to continue');
        if (small) tap.style.cssText = `top:${at.y + by + SMALL.b.h + SMALL.tap}px;bottom:auto`;
        stage.node.append(tap);
      }
      if (long) title.style.fontSize = `${LONG.font}px`;
      fitHeadline(title, small ? (long ? SMALL.a.w - 36 : SMALL.b.x - 22) : lay.w - 2 * (stage.tall ? 20 : 32));
      document.body.classList.add('strips-up');
      if (small) document.body.classList.add('event-strips');
      node.classList.toggle('is-small', small);
      window.addEventListener('pointerdown', onTap, true);
      window.addEventListener('keydown', onKey, true);
      step(performance.now());
    },
    isUp: (kind = up?.kind) => Boolean(up) && up.kind === kind,
    /** Still being read: up, and not yet sent off. */
    waiting: () => Boolean(up) && up.ms < up.leftAt,
    /** The stick and the pedals are hidden by them, so main.js takes nothing from either. */
    hidesControls: () => Boolean(up) && stripsHide(up.ms, up.leftAt),
    /** The sim's time scale under them; 1 when they are not up, or for a miss, whose run is already over. */
    scale: () => (up && up.kind !== 'failed' ? stripScale(up.ms, up.leftAt) : 1),
    reset: clear,
  };
}
