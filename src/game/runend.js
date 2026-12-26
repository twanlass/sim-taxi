/**
 * The run-end overlay — a title, a reason, and then a sequence of screens on a full-screen
 * blackout: the run's stats counted out, an initials prompt if the run made the high-score
 * table, the table itself, and finally the play-again button.
 *
 * The old version wrote one line of `innerHTML` and the whole screen appeared in a single frame,
 * which read as "the game stopped" rather than as a scoreboard. Everything here is about giving
 * the run a curtain call: the title lands first, the reason follows it, then each stat's label
 * drops in and only *then* does its number roll up from zero. A number that rolls is a number
 * that gets read; a number that is simply printed gets skipped past on the way to the button.
 *
 * **One row at a time.** The stats are counted out, not staggered: a row's label arrives, its
 * number rolls, the number lands and pops, and only after a held beat does the next label appear.
 * An earlier pass overlapped them on a 165ms stride, and with four rows all counting at once the
 * block read as one animation with numbers moving inside it — you watched the screen rather than
 * any single figure. `STAT_STRIDE` is now *derived* from a row's own beat plus `ROW_GAP`, so the
 * "finished before the next one starts" property is a fact about the constants rather than
 * something to keep re-checking by eye.
 *
 * ## One body, three screens
 *
 * The stats, the initials prompt and the high-score table are the same slot in the card, swapped
 * one for the next — not a list that grows. Stacking them was the first shape and it does not fit:
 * a title, a reason, the stat rows, a prompt and five table rows is well past what a landscape
 * phone shows at once, and this card's whole layout (see the `max-width` and the `vh` clamps in
 * `index.html`) exists to keep "Play again" above the fold. Swapping also makes each beat a screen
 * of its own, which is what the sequence is for: read your run, sign it, see where it placed.
 *
 * The slot never shrinks below the stats' own height, so the handover is a cross-fade rather than
 * a card that collapses and re-centres under the title between every beat.
 *
 * ## The phases that wait
 *
 * Every beat but two is on a timer, and a pointerdown anywhere fast-forwards it — counting the
 * rows out is worth a few seconds of curtain call the first few times and a wall the twentieth.
 * The two that wait are the **review** and the prompt. Once the stats have landed, the card holds
 * on them behind a "Tap to continue" until the player taps; it used to hold for `HOLD_MS` and
 * swap itself to the table, which was a run summary you could miss by looking away. A tap during
 * the count still lands the numbers, but it lands them on the review rather than past it, and the
 * tap that leaves is only armed `HOLD_MS` after the last number lands — so the thumb that was still
 * mashing when the taxi wrecked cannot carry straight through to the table. The prompt waits on
 * the player too, so nothing skips it and no timer runs past it. That is why the skip is a single mutable handler (`skip`) that each phase installs and the
 * prompt sets to null, rather than one listener that finishes every animation on the screen. An
 * earlier shape had the skip land the whole timeline at once, which blew straight through the
 * initials field and threw away the name the player was mid-way through typing.
 *
 * The DOM is rebuilt on every call. This runs once per run, so nothing here is pooled or reused.
 */
import { NAME_LENGTH, normaliseName, scoreOf } from './highscores.js';

// --- The timeline, in ms ----------------------------------------------------
// Tuned as a whole: the overlay is up for ~3.5s before the button appears. That is the cost of
// playing the rows one at a time — each of the four owns ~0.7s of it — so every individual beat is
// kept short; a row that takes its time *and* waits its turn drags the whole card.
const REVEAL_MS = 300;        // the blackout coming up behind everything else
const TITLE_AT = 110;
const REASON_AT = 250;
const STATS_AT = 430;
const LABEL_MS = 280;         // the scale-down fade-in on a stat's label
const COUNT_LEAD = 100;       // the count starts while its label is still settling, not after it
const COUNT_MS = 340;
const LAND_MS = 200;          // the scale pop the number ends on
const ROW_GAP = 90;           // held beat between one number landing and the next label arriving
const RETRY_GAP = 240;        // beat between the last number landing and the button appearing

/** A row from its label's first frame to its number's pop finishing: the unit the list counts in. */
const ROW_MS = COUNT_LEAD + COUNT_MS + LAND_MS;
const STAT_STRIDE = ROW_MS + ROW_GAP;   // start-to-start, so rows never overlap

/**
 * The default pacing: the label lands *before* its value shows, and the count is slow enough to
 * watch. The classic timing above (`?statcount=classic`) faded the value in 60ms after its label
 * and rolled it in 340ms, which on a phone read as the number already being there — the label and
 * the figure arrived as one thing and the count was over before the eye got to it. Here the value
 * stays hidden until the label has settled (`lead`), then reveals over `count`: Cash counts up with
 * each changing digit fading up (`countDigits`), and a stat marked `reveal: 'type'` (Max combo,
 * Time) is typed out instead (`typeOut`). Three rows come to 2 * 930 + 860 = 2.72s against the
 * classic 1.85s; a tap still lands them all at once.
 */
const PACE_CLASSIC = { lead: COUNT_LEAD, fadeAt: 60, count: COUNT_MS, land: LAND_MS, gap: ROW_GAP };
const PACE_COUNTED = { lead: 220, fadeAt: 220, count: 460, land: LAND_MS - 20, gap: 70 };

/** Beat after the last number lands before the review takes the tap that leaves it. */
const HOLD_MS = 420;
const HINT_MS = 360;          // "Tap to continue" fading up, and back out on the tap
const SWAP_OUT_MS = 240;      // the outgoing screen leaving
const SWAP_IN_MS = 420;       // and the next one arriving in its place

/**
 * The table's rows cascade rather than counting out one at a time. The stats are four facts about
 * *this* run and each is worth a beat of its own; the table is one object, and five rows played at
 * a stat's pace would be another three seconds on a screen the player has already finished reading.
 */
const SCORE_ROW_STRIDE = 65;
const SCORE_ROW_MS = 360;

const RISE = 'cubic-bezier(0.22, 1, 0.36, 1)';   // the same ease the earnings pop and money bump use

/** Everything at rest, no motion. Used under `prefers-reduced-motion`. */
const stillPlease = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

/** 1st through 5th — the table is five rows, so this never needs the general rule. */
const ORDINALS = ['1st', '2nd', '3rd', '4th', '5th'];

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/**
 * Cap the reason's width at the title's own rendered width, so a two-line reason reads as sitting
 * *under* the title rather than spilling past it. `text-wrap: balance` (see the CSS) does the rest:
 * given that cap, it picks a break point that leaves both lines close to the same length instead of
 * a short orphan hanging off a nearly-full first line.
 */
function matchReasonWidth(heading, sub) {
  if (!sub.textContent) return;
  const width = heading.getBoundingClientRect().width;
  if (width > 0) sub.style.maxWidth = `${width}px`;
}

/**
 * The print over the title: a white-bordered square, tipped a few degrees, that drops onto the card
 * a beat ahead of the headline and then develops — washed out and flat to full colour, the way a
 * polaroid comes up. It is the first thing to land because it is the one thing on the card the
 * player has not just seen; the title only names it.
 */
const PHOTO_DROP_MS = 560;
const PHOTO_DEVELOP_MS = 1600;

function buildPolaroid(photo) {
  const node = el('div', 'run-end-photo');
  const print = el('div', 'run-end-print');
  photo.classList.add('run-end-shot');
  print.append(photo);
  node.append(print);
  return {
    node,
    play() {
      print.animate([
        { opacity: 0, transform: 'translateY(-26px) rotate(-11deg) scale(1.08)' },
        { opacity: 1, transform: 'translateY(0) rotate(-4deg) scale(1)' },
      ], { duration: PHOTO_DROP_MS, easing: RISE, fill: 'backwards' });
      photo.animate([
        { filter: 'brightness(1.9) saturate(0) contrast(0.55)' },
        { filter: 'none' },
      ], { duration: PHOTO_DEVELOP_MS, delay: PHOTO_DROP_MS * 0.5, easing: 'ease-out', fill: 'backwards' });
    },
  };
}

/**
 * The still under the reason: the frame the iris closed down onto (game/polaroid.js, `wide`), as
 * a flat 16:10 cut of the game rather than a print. It opens the way the ending closed — a circle
 * growing out of the black from the middle, where the iris was — so the card reads as the same
 * shot coming back up rather than a new picture arriving. Lands after the reason, the last thing
 * on the left half before the stats start on the right.
 */
const STILL_OPEN_MS = 720;

function buildStill(photo, reel) {
  const node = el('div', 'run-end-still');
  photo.classList.add('run-end-frame');
  node.append(photo);
  if (reel) node.append(reel);
  return {
    node,
    play(delay) {
      node.animate([
        { clipPath: 'circle(0% at 50% 50%)', opacity: 0.4 },
        { clipPath: 'circle(18% at 50% 50%)', opacity: 1, offset: 0.35 },
        { clipPath: 'circle(75% at 50% 50%)', opacity: 1 },
      ], { duration: STILL_OPEN_MS, delay, easing: 'cubic-bezier(0.55, 0, 0.25, 1)', fill: 'backwards' });
    },
  };
}

/**
 * Rise-and-settle: up from below, slightly small, into place. The shared entrance for the title,
 * the reason, each swapped-in screen and the play-again button, so they read as one family of moves.
 */
function riseIn(node, delay, { from = 14, scale = 0.94, duration = 520 } = {}) {
  return node.animate([
    { opacity: 0, transform: `translateY(${from}px) scale(${scale})` },
    { opacity: 1, transform: 'translateY(0) scale(1)' },
  ], { duration, delay, easing: RISE, fill: 'backwards' });
}

/**
 * A stat's label: oversized and transparent, shrinking into its final size as it fades up. Scaling
 * *down* into place (rather than up) is what makes the word feel like it is settling onto the screen
 * instead of being pushed at the player, and it leaves the number beside it as the only thing still
 * moving once the label has landed. Label and value are set in the same type and sit at opposite
 * edges of the row, so the list reads as a ledger rather than as captions over figures.
 */
function scaleDownIn(node, delay) {
  return node.animate([
    { opacity: 0, transform: 'scale(1.55)' },
    { opacity: 1, transform: 'scale(1)' },
  ], { duration: LABEL_MS, delay, easing: RISE, fill: 'backwards' });
}

/**
 * Roll a number from zero up to `value`, then bump it. Same shape as the HUD's money roll, but on
 * its own clock: this one is a reveal, not a reaction to an event, so it eases out hard and ends
 * on a scale pop that says "this is the number".
 *
 * Very small values still take the full COUNT_MS — a "3" that counts 0-1-2-3 over a third of a
 * second reads as deliberate, whereas scaling the duration to the value made Fares flick past while
 * Cash laboured through three digits, and the stats stopped feeling like one list.
 *
 * Returns a function that lands the number where it stands: the skip below calls it on every row
 * at once, and a roll that hasn't started yet drops straight to its final value.
 */
function countUp(node, value, format, delay) {
  // Zero is the first *frame*, not the moment this was called. A WAAPI animation starts at the
  // next frame after `animate()`, so anchoring the roll to `performance.now()` here put it on a
  // different clock than the fade beside it — and the game-over frame is exactly where the page
  // hitches. Measured on a stalled boot: the numbers ran ~500ms ahead of their own labels, which
  // for a list played one row at a time meant a row counting before it had appeared.
  let t0 = null;
  let live = true;
  const step = (now) => {
    if (!live) return;
    if (t0 === null) t0 = now + delay;
    const t = Math.min(1, Math.max(0, (now - t0) / COUNT_MS));
    const eased = 1 - (1 - t) ** 3;
    node.textContent = format(Math.round(value * eased));
    if (t < 1) { requestAnimationFrame(step); return; }
    live = false;
    node.textContent = format(value);
    node.animate([
      { transform: 'scale(1)' }, { transform: 'scale(1.14)', offset: 0.4 }, { transform: 'scale(1)' },
    ], { duration: LAND_MS, easing: RISE });
  };
  node.textContent = format(0);
  requestAnimationFrame(step);
  return () => { live = false; node.textContent = format(value); };
}

/**
 * The two reveals the default pace uses (`PACE_COUNTED`), both drawn one glyph per span so a single
 * character can move on its own. `tabular-nums` keeps every digit the same width, so swapping a
 * span's text never shifts its neighbours.
 */
const GLYPH_MS = 180;          // a glyph's fade-up, on a digit that changed or a character typed
const TYPE_STEP = 90;          // between typed characters

const glyph = (char) => el('span', 'stat-glyph', char);

function fadeUp(span) {
  span.animate([
    { opacity: 0, transform: 'translateY(0.45em)' },
    { opacity: 1, transform: 'translateY(0)' },
  ], { duration: GLYPH_MS, easing: RISE });
}

function landPop(node, landMs) {
  node.animate([
    { transform: 'scale(1)' }, { transform: 'scale(1.14)', offset: 0.4 }, { transform: 'scale(1)' },
  ], { duration: landMs, easing: RISE });
}

/**
 * Cash: the count-up, but every digit that changes fades up into place rather than swapping. The
 * strings are compared from the right, because that is where a number grows from — going 9 to 10
 * rolls the units and brings a new tens digit in, and the "$" stays put.
 */
function countDigits(node, value, format, delay, countMs, landMs) {
  let shown = '';
  const render = (text, animate) => {
    if (text === shown) return;
    const spans = [...node.children];
    if (spans.length !== text.length) {
      node.replaceChildren(...[...text].map(glyph));
      if (animate) {
        [...node.children].forEach((span, i) => {
          if (shown[shown.length - (text.length - i)] !== text[i]) fadeUp(span);
        });
      }
    } else {
      spans.forEach((span, i) => {
        if (span.textContent === text[i]) return;
        span.textContent = text[i];
        if (animate) fadeUp(span);
      });
    }
    shown = text;
  };
  let t0 = null;
  let live = true;
  const step = (now) => {
    if (!live) return;
    if (t0 === null) t0 = now + delay;
    const t = Math.min(1, Math.max(0, (now - t0) / countMs));
    render(format(Math.round(value * (1 - (1 - t) ** 3))), t > 0);
    if (t < 1) { requestAnimationFrame(step); return; }
    live = false;
    landPop(node, landMs);
  };
  render(format(0), false);
  requestAnimationFrame(step);
  return () => { live = false; render(format(value), false); };
}

/**
 * Max combo and Time: no count, the final value typed out a character at a time, left to right.
 * Every glyph is laid out from the start and only hidden, so the right-aligned value never slides
 * left as it grows — each character appears in the place it ends up.
 */
function typeOut(node, value, format, delay, landMs) {
  const spans = [...format(value)].map(glyph);
  node.replaceChildren(...spans);
  for (const span of spans) span.style.opacity = '0';
  let t0 = null;
  let live = true;
  let typed = 0;
  const step = (now) => {
    if (!live) return;
    if (t0 === null) t0 = now + delay;
    while (typed < spans.length && now - t0 >= typed * TYPE_STEP) {
      spans[typed].style.opacity = '';
      fadeUp(spans[typed]);
      typed += 1;
    }
    if (typed < spans.length) { requestAnimationFrame(step); return; }
    live = false;
    setTimeout(() => landPop(node, landMs), GLYPH_MS);
  };
  requestAnimationFrame(step);
  return () => { live = false; for (const span of spans) span.style.opacity = ''; };
}

/**
 * The stats ledger: one row per stat, label pinned left and value right.
 *
 * Returns the block plus a `play` that runs the count-out and resolves when the last number has
 * landed, and a `land` that drops every row onto its final value immediately.
 */
function buildStats(stats, counted) {
  const column = el('div', counted ? 'run-end-stats is-counted' : 'run-end-stats');
  const pace = counted ? PACE_COUNTED : PACE_CLASSIC;
  const rowMs = pace.lead + pace.count + pace.land;
  const stride = rowMs + pace.gap;

  const cells = stats.map((stat) => {
    const cell = el('div', 'stat');
    const label = el('span', 'stat-label', stat.label);
    // Placeholder text before the roll starts, so the row is already at its final size when it
    // fades in — a value column that widened as digits arrived would drag the right-hand edge of
    // the whole block with it, and rows that grew would shove the button down the screen.
    const value = el('span', 'stat-value', stat.format(0));
    cell.append(label, value);
    column.append(cell);
    return { label, value, stat };
  });

  // Hidden until its beat starts, and cleared inside `play` below.
  //
  // What hides a row otherwise is `fill: 'backwards'` on its own entrance, which only applies from
  // the moment `animate()` is called — and this screen is built at once but played `STATS_AT` later,
  // on a timer. In between, the block sat on the card at full opacity showing its labels and its
  // `format(0)` placeholders, then snapped to hidden as the animations were created and faded back
  // in: the stats appeared, vanished and arrived again. The old single-pass version never had the
  // gap, because it created every animation up front with `delay: at`.
  column.style.opacity = '0';

  return {
    node: column,
    /** Total time from the first label to the last number's pop. */
    duration: Math.max(0, cells.length - 1) * stride + rowMs,
    play(anims, landings) {
      // Same task as the entrances below, so the row is never painted between the two.
      column.style.opacity = '';
      cells.forEach(({ label, value, stat }, index) => {
        const at = index * stride;
        anims.push(scaleDownIn(label, at));
        // The value shares its label's entrance — it is the same cell arriving — and starts counting
        // partway through it, so the number is already moving as the word settles. The row is over
        // COUNT_LEAD + COUNT_MS + LAND_MS later, which is exactly what the next row waits for.
        anims.push(value.animate([{ opacity: 0 }, { opacity: 1 }], {
          duration: counted ? 120 : LABEL_MS, delay: at + pace.fadeAt, easing: 'ease-out', fill: 'backwards',
        }));
        if (!counted) {
          landings.push(countUp(value, stat.value, stat.format, at + pace.lead));
        } else if (stat.reveal === 'type') {
          landings.push(typeOut(value, stat.value, stat.format, at + pace.lead, pace.land));
        } else {
          landings.push(countDigits(value, stat.value, stat.format, at + pace.lead, pace.count, pace.land));
        }
      });
    },
  };
}

/**
 * How much shorter the visual viewport has to be than the layout viewport before we treat the
 * difference as a software keyboard. A URL bar collapsing is worth a few dozen pixels; a keyboard
 * is worth a third of the screen. 80px is comfortably between the two.
 */
const KEYBOARD_MIN = 80;

/**
 * Keep the overlay inside the *visual* viewport for as long as the initials field has focus, and
 * keep the prompt itself scrolled into what that leaves.
 *
 * iOS does not shrink the layout viewport when the keyboard opens — it slides the visual viewport
 * up over an unchanged one — so `#run-end`'s `position: fixed; inset: 0` still measures the whole
 * screen and centres the card on a point behind the keys. Asking for the field to be scrolled into
 * view (what this used to do, on a 300ms timer) cannot help: the centre of the scroll container
 * *is* the covered half. So clamp the container to `visualViewport` instead and let the card's
 * existing `margin: auto` do the centring against the band that is visible.
 *
 * Android resizes the layout viewport itself, so there the two viewports agree and the clamp stays
 * off — applying it anyway would subtract the keyboard's height a second time. The scroll runs
 * either way, since a card taller than the remaining band still has to be pointed at the prompt.
 *
 * Returns the release: it drops the clamp and unhooks the listeners. Removing a focused element
 * does not reliably fire `blur`, so the commit path calls this too rather than trusting the event.
 */
function followKeyboard(root, entry) {
  const vv = window.visualViewport;
  if (!vv) return () => {};

  let frame = 0;
  const apply = () => {
    if (window.innerHeight - vv.height - vv.offsetTop > KEYBOARD_MIN) {
      root.style.setProperty('--kb-top', `${vv.offsetTop}px`);
      root.style.setProperty('--kb-height', `${vv.height}px`);
      root.classList.add('is-keyboard');
    } else {
      root.classList.remove('is-keyboard');
    }
    // The clamp only takes effect on the next layout, so the scroll that depends on it waits a
    // frame — measured against the old box it would scroll to a position that no longer exists.
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      // `nearest`, not `center`. The prompt is short enough to fit the band the keyboard leaves,
      // and `nearest` is a no-op once it does; `center` on a block that *doesn't* fit pushes its
      // top edge — the "New high score!" line, the reason the screen exists — off the top.
      entry.scrollIntoView({ block: 'nearest', behavior: 'auto' });
    });
  };

  // The keyboard animates in, and iOS reports the viewport repeatedly on the way; `scroll` is the
  // one that fires when iOS shifts the visual viewport without changing its height.
  vv.addEventListener('resize', apply);
  vv.addEventListener('scroll', apply);
  apply();

  return () => {
    cancelAnimationFrame(frame);
    vv.removeEventListener('resize', apply);
    vv.removeEventListener('scroll', apply);
    root.classList.remove('is-keyboard');
    root.style.removeProperty('--kb-top');
    root.style.removeProperty('--kb-height');
  };
}

/**
 * The initials prompt: three character cells with a real `<input>` laid transparently over them.
 *
 * **One input, not three.** Three fields means three focus targets, a tab order, and hand-written
 * backspace-moves-back behaviour — all of which the browser already does for free on a single
 * `maxlength="3"` field. The arcade look comes from the cells behind it, which are painted from
 * the value on every keystroke.
 *
 * **The cells are spans, not a styled input.** Letter-spacing a field into three slots depends on
 * the glyph advance of a font this game does not control (`ui-rounded` is SF Pro Rounded on iOS and
 * something else everywhere it is developed — see the fit-to-width saga in `homescreen.js`), so the
 * underscores drift out from under the letters on any face but the one it was eyeballed against.
 * Painting three fixed boxes and putting the text in them cannot drift.
 *
 * `text-transform: uppercase` is *not* what makes the name uppercase — that only changes what is
 * painted, and the value would still save as typed. `normaliseName` on every input event is.
 */
function buildEntry(root, rank, prefill, commit) {
  const wrap = el('div', 'score-entry');
  const lead = el('p', 'score-entry-lead',
    rank === 1 ? 'New high score!' : `${ORDINALS[rank - 1] ?? `${rank}th`} best run`);
  const hint = el('p', 'score-entry-hint', 'Enter your initials');

  const slots = el('div', 'score-slots');
  const cells = Array.from({ length: NAME_LENGTH }, () => el('span', 'score-cell'));
  slots.append(...cells);

  const input = el('input', 'score-input');
  input.type = 'text';
  input.maxLength = NAME_LENGTH;
  input.value = normaliseName(prefill);
  input.setAttribute('autocapitalize', 'characters');
  input.setAttribute('autocomplete', 'off');
  input.setAttribute('autocorrect', 'off');
  input.setAttribute('spellcheck', 'false');
  input.setAttribute('aria-label', 'Your initials');
  slots.append(input);

  const ok = el('button', 'score-ok', 'OK');
  ok.type = 'button';

  wrap.append(lead, hint, slots, ok);

  /** Repaint the cells from the field, and mark the one the caret is sitting in. */
  const paint = () => {
    const text = input.value;
    cells.forEach((cell, index) => {
      cell.textContent = text[index] ?? '';
      cell.classList.toggle('is-filled', index < text.length);
      cell.classList.toggle('is-active',
        document.activeElement === input && index === Math.min(text.length, NAME_LENGTH - 1));
    });
  };

  /**
   * The caret lives at the end of the value, always.
   *
   * A tap puts it wherever the finger landed, and what the finger lands on is not what it looks
   * like: the value is one centred 16px text run inside a ~214px box of cells, so the glyphs
   * occupy about 30px in the middle and everything either side of them is empty field. Tapping the
   * *first* cell is therefore a tap well left of the text, and the caret collapses to offset 0.
   *
   * With three letters already in the field — a returning player's initials are pre-filled from
   * their last run — offset 0 is a dead field. Backspace at the start of the value deletes nothing,
   * and `maxlength` blocks every letter because the value is already full. The keyboard is up, the
   * player types, and the screen does not move: measured on an emulated phone, tapping cell 0 with
   * `TWA` in the field left `TWA` after both a backspace and a keystroke.
   *
   * Snapping to the end also makes the painted caret honest. `paint` marks the slot at
   * `text.length` on the assumption that is where the next letter goes; before this the real caret
   * could sit two cells away from the one blinking (tapping cell 1 put it mid-value, so a backspace
   * took out the middle letter while the last cell was the one lit).
   *
   * A selection that isn't collapsed is left alone: select-all-then-type is a legitimate way to
   * replace all three, and it already does the right thing.
   */
  const caretToEnd = () => {
    const start = input.selectionStart;
    if (start === null || start !== input.selectionEnd) return;
    const end = input.value.length;
    if (start !== end) input.setSelectionRange?.(end, end);
  };

  input.addEventListener('input', () => {
    // Rewriting the value moves the caret to the end, which is where it already is for every
    // keystroke that survives the filter — and exactly where it should go for one that doesn't.
    input.value = normaliseName(input.value);
    caretToEnd();
    paint();
  });

  // `click`, not `focus`: the browser places the tap's caret *after* firing focus, so a snap on
  // focus alone is undone by the very tap that triggered it. `click` is the last event of a tap on
  // every engine here, so it lands after the placement. `selectionchange` covers dragging the caret
  // handle, which produces no click at all (it is element-scoped and simply never fires where it
  // isn't supported); `keyup` covers the arrow keys on the desktops that predate it.
  input.addEventListener('click', caretToEnd);
  input.addEventListener('selectionchange', caretToEnd);
  input.addEventListener('select', caretToEnd);
  input.addEventListener('keyup', caretToEnd);
  /** The keyboard clamp's release while the field has focus, `null` when it doesn't. */
  let release = null;
  const unfollow = () => { release?.(); release = null; };

  input.addEventListener('focus', () => {
    paint();
    unfollow();
    release = followKeyboard(root, wrap);
  });
  input.addEventListener('blur', () => { paint(); unfollow(); });

  // The screen is leaving, so the overlay goes back to the full viewport before the board arrives
  // on it — the keyboard is on its way down and nothing after this point wants the clamp.
  const done = () => { unfollow(); commit(input.value); };
  input.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    done();
  });
  ok.addEventListener('click', done);

  paint();

  return {
    node: wrap,
    focus() {
      input.focus({ preventScroll: true });
      // Puts the caret at the end of a pre-filled name rather than selecting it, so the first
      // keystroke of someone changing their initials doesn't wipe all three. Same rule the tap path
      // enforces above — this only covers the browsers that open the keyboard without one.
      caretToEnd();
      paint();
    },
  };
}

/**
 * The table. Three columns — rank, name, score — laid out on the same `display: contents` grid the
 * stats use, which is what puts every column on one straight edge down the block.
 *
 * **One number per row.** A fares column sat between the name and the cash and it had to go: the
 * table ranks by a single score, and a second figure beside it invited the player to work out how
 * the two combined into the order they were looking at. They don't combine — the score is the cash
 * — so the row now shows exactly what it is sorted by and nothing else.
 *
 * The player's own row is picked out by id rather than by rank, because a run that ties an existing
 * score sits *below* it (see `compare` in `highscores.js`) and matching on the number would light
 * up the wrong row.
 */
function buildBoard(entries, youId) {
  const wrap = el('div', 'score-board');
  wrap.append(el('p', 'score-board-title', 'Leaderboard'));

  const list = el('ol', 'score-list');
  const rows = entries.map((entry, index) => {
    const row = el('li', 'score-row');
    if (youId && entry.id === youId) row.classList.add('is-you');
    row.append(
      el('span', 'score-rank', `${index + 1}.`),
      el('span', 'score-name', entry.name),
      el('span', 'score-cash', `$${scoreOf(entry)}`),
    );
    list.append(row);
    return row;
  });
  wrap.append(list);

  return {
    node: wrap,
    duration: Math.max(0, rows.length - 1) * SCORE_ROW_STRIDE + SCORE_ROW_MS,
    play(anims) {
      rows.forEach((row, index) => {
        anims.push(row.animate([
          { opacity: 0, transform: 'translateY(10px)' },
          { opacity: 1, transform: 'translateY(0)' },
        ], {
          duration: SCORE_ROW_MS, delay: index * SCORE_ROW_STRIDE, easing: RISE, fill: 'backwards',
        }));
      });
    },
  };
}

/**
 * Build and reveal the overlay.
 *
 * `stats` is a list of `{ label, value, format }` — `format` turns the counter's integer into what
 * the player sees (the `$` prefix on Cash, the shift name on Shift), so the count-up itself never
 * has to know which stat it is rolling.
 *
 * `scores` is optional, and `null` means "no table on this screen" — a run played with the
 * difficulty pinned, or a browser with no storage to keep one in. When present it is
 * `{ entries, rank, id, name, onName }`: the table to show, this run's 1-based placing (or `null`
 * if it missed), the id of its row, the initials to pre-fill, and a commit that returns the table
 * as it stands afterwards. Only a run with a `rank` is asked to sign itself.
 */
/**
 * `finale(done)`, when given, runs once the last screen has landed and before the Play again
 * button appears — the New Move cards a run unlocked go up there (main.js) — and calls `done` when
 * it is finished. Answers false when it has nothing to show, and the button comes straight up.
 */
/**
 * `photo`, when given, is a canvas holding one frame of the ending (game/polaroid.js) and goes up
 * as a polaroid over the title — or, with `photoStill`, as a flat still under the reason, with
 * `reel` (game/reelframe.js, the run's highlights) laid over it. `footHint` puts "Tap to continue" at the foot of the screen rather
 * than over the retry pill's slot; `?gameover=classic` turns both off. `statCount` is the paced
 * count-up with white values (PACE_COUNTED); false is `?statcount=classic`. `tapRetry` ends the
 * card on a pulsing "Tap to continue" instead of the Play again pill; false is `?playagain=classic`.
 * `fit` holds a band at the foot for that hint and sizes the print and gaps to leave the table
 * clear of it; false is `?runendfit=classic`.
 *
 * `onStatsShown`, when given, is called once, on the frame the first "Tap to continue" starts to
 * show — the stats have all landed and the card is waiting on the player. main.js fades the music
 * out there, so the ending gets a few seconds of song under it (Tyler, 2026-10-23).
 */
export function showRunEnd(root, {
  title, reason, stats, scores = null, onRetry, finale = null, photo = null, photoStill = false, reel = null, footHint = true, statCount = true, tapRetry = true, fit = true,
  // What the last prompt says, the one whose tap starts the next run — "Replay Saturday" in Story,
  // "Play again" in Arcade (main.js `retryLabel`). The pill wears it too.
  retryLabel = 'Play again',
  onStatsShown = null,
}) {
  root.innerHTML = '';
  root.hidden = false;
  // Only with the hint at the foot: over the retry slot it takes no band of its own to hold back.
  root.classList.toggle('is-fit', fit && footHint);

  const still = stillPlease();

  const card = el('div', 'run-end-card');
  const heading = el('strong', 'run-end-title', title);
  const sub = el('span', 'run-end-reason', reason ?? '');
  const body = el('div', 'run-end-body');

  const retry = el('button', 'retry', retryLabel);
  retry.type = 'button';
  retry.addEventListener('click', onRetry);

  const statsScreen = buildStats(stats, statCount);
  body.append(statsScreen.node);
  const polaroid = photo && !photoStill ? buildPolaroid(photo) : null;
  const shot = photo && photoStill ? buildStill(photo, reel) : null;
  // Two halves: what happened (print, title, reason) and what to do about it (stats, table,
  // button). In portrait both are `display: contents` and the card is the one centred column it
  // always was; on a short landscape screen — Joystick mode turns the phone sideways — they stand
  // side by side, because stacked the table ran down under "Tap to continue" (`#run-end` in
  // index.html).
  const lead = el('div', 'run-end-lead');
  const side = el('div', 'run-end-side');
  if (polaroid) lead.append(polaroid.node);
  lead.append(heading, sub);
  if (shot) lead.append(shot.node);
  side.append(body, retry);
  card.append(lead, side);
  root.append(card);
  matchReasonWidth(heading, sub);

  // The slot never shrinks below what the stats needed. Each screen holds a different amount of
  // content, and a card centred by `margin: auto` re-centres on every height change — so without
  // this the title would hop up and down the screen between beats. Only under motion: the reduced
  // path stacks its screens rather than swapping them, where a floor would just add dead space.
  if (!still) {
    const floor = body.getBoundingClientRect().height;
    if (floor > 0) body.style.minHeight = `${floor}px`;
  }

  // Nothing to click at until the button's entrance: it is transparent until then, and a disabled
  // button doesn't swallow the pointer, so a tap aimed at the invisible pill reaches the skip
  // instead of silently reloading the page.
  retry.disabled = true;
  retry.style.opacity = '0';
  // With the tap ending at the foot of the screen there is no pill, so no slot held for one either.
  // Over the slot (`?gameover=classic`) the invisible pill stays, as the hint's anchor.
  if (tapRetry && footHint) retry.style.display = 'none';

  /**
   * The current beat's fast-forward, or `null` when there is nothing to skip. Each phase installs
   * its own and clears it on the way out; the prompt leaves it null, which is what stops a stray
   * tap from blowing through a field the player is still typing in.
   */
  let skip = null;
  let timer = 0;
  // Everything this card hangs on the page, taken down by `close`. Play again used to be a reload,
  // which cleared it for free; on the same page (main.js `rerun`) a listener left on `root` would
  // hand the next run's card a tap that plays *this* card's `onRetry`.
  const life = new AbortController();
  let closed = false;
  // Fired at most once: with no table, the review is skipped and the first hint is the last one.
  let statsShown = false;
  const statsLanded = () => {
    if (statsShown) return;
    statsShown = true;
    onStatsShown?.();
  };
  root.addEventListener('pointerdown', () => skip?.(), { signal: life.signal });

  /**
   * Run one beat: `play` starts it, `ms` is how long it lasts, and `next` is what follows. Returns
   * a finish that is idempotent, so the timer and a tap racing each other cannot double-advance.
   */
  function beat(play, ms, next) {
    const anims = [];
    const landings = [];
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      skip = null;
      clearTimeout(timer);
      for (const anim of anims) anim.finish();
      for (const land of landings) land();
      next();
    };
    play(anims, landings);
    if (still) { finish(); return; }
    skip = finish;
    timer = setTimeout(finish, ms);
  }

  /**
   * Cross-fade the body from whatever is in it to `next`, then carry on.
   *
   * Deliberately not skippable: it is a quarter of a second, and a tap that lands mid-handover has
   * nothing meaningful to jump to — the screen it would skip to has not been built yet.
   *
   * **Under reduced motion the screens stack instead of swapping.** The whole sequence resolves in
   * a single frame there, so a swap would replace the stats with the prompt before the stats had
   * been on screen for one — a player who opted out of animation would never see their own run
   * summary. Reduced motion means no movement, not less content, so everything is simply present at
   * once and the card scrolls if it has to. The prompt still gives way to the board, since a
   * filled-in form sitting above the table it produced is clutter rather than content.
   */
  function swapBody(next, then) {
    if (still) {
      const last = body.lastElementChild;
      if (last && last !== statsScreen.node) last.remove();
      body.append(next);
      then();
      return;
    }
    skip = null;
    const current = body.firstElementChild;
    const arrive = () => {
      body.replaceChildren(next);
      riseIn(next, 0, { from: 12, scale: 0.96, duration: SWAP_IN_MS });
      then();
    };
    if (!current) { arrive(); return; }
    const out = current.animate([
      { opacity: 1, transform: 'translateY(0)' },
      { opacity: 0, transform: 'translateY(-10px)' },
    ], { duration: SWAP_OUT_MS, easing: 'ease-in', fill: 'forwards' });
    out.onfinish = arrive;
  }

  // --- The sequence ---------------------------------------------------------

  /** The last screen has landed: anything the run unlocked, then the button. */
  function playFinale() {
    if (!finale?.(playRetry)) playRetry();
  }

  function playRetry() {
    if (tapRetry) { playTapRetry(); return; }
    statsLanded();
    retry.style.opacity = '';
    retry.disabled = false;
    if (still) return;
    riseIn(retry, 0, { from: 10, scale: 0.9, duration: 420 });
  }

  /**
   * The default ending: no pill, the same pulsing "Tap to continue" the review uses, and a tap
   * anywhere plays again (Tyler, 2026-10-23). It arms `HOLD_MS` after it appears for the reason the
   * review does — the tap that skipped the table must not be the one that reloads the run.
   */
  function playTapRetry() {
    const hint = el('span', 'run-end-continue', retryLabel);
    if (footHint) {
      hint.classList.add('is-foot');
      root.append(hint);
    } else {
      hint.style.top = `${retry.offsetTop}px`;
      hint.style.height = `${retry.offsetHeight}px`;
      side.append(hint);   // laid over the pill, in whichever half holds it
    }
    // Enter and Space stand in for the tap, since there is no button left to tab to and press.
    const onKey = (event) => {
      if (skip !== go || (event.code !== 'Enter' && event.code !== 'Space')) return;
      event.preventDefault();
      go();
    };
    const go = () => { skip = null; window.removeEventListener('keydown', onKey); onRetry(); };
    window.addEventListener('keydown', onKey, { signal: life.signal });
    if (still) { skip = go; statsLanded(); return; }
    hint.animate([{ opacity: 0 }, { opacity: 1 }],
      { duration: HINT_MS, delay: HOLD_MS, easing: 'ease-out', fill: 'backwards' });
    timer = setTimeout(() => { skip = go; statsLanded(); }, HOLD_MS);
  }

  function playBoard(entries) {
    const board = buildBoard(entries, scores?.id ?? null);
    swapBody(board.node, () => {
      beat((anims) => board.play(anims), board.duration + RETRY_GAP, playFinale);
    });
  }

  /**
   * The one beat with no timer on it. `skip` stays null for as long as the prompt is up, so a tap
   * anywhere on the blackout does nothing rather than committing a half-typed name — the player
   * leaves via Enter or the OK button, and both go through here.
   */
  function playEntry() {
    let committed = false;
    const entry = buildEntry(root, scores.rank, scores.name ?? '', (name) => {
      if (committed) return;
      committed = true;
      const updated = scores.onName?.(name);
      playBoard(Array.isArray(updated) ? updated : scores.entries);
    });
    swapBody(entry.node, () => {
      // Focus opens the software keyboard on desktop and Android. iOS only opens it inside a user
      // gesture, so there it stays shut until the player taps — which is what the cells are for:
      // the input is laid over them at full size, so a tap anywhere on the slots is a tap on the
      // field. The OK button is the way out for anyone who would rather not type at all.
      if (!still) entry.focus();
    });
  }

  /**
   * The review: the stats sit on screen until the player taps. Only when a table follows — with
   * no scores the next thing is the Play again pill, and that already waits for a tap of its own.
   *
   * The hint is laid over the pill's slot rather than added to the flow: the pill is already
   * holding that space (transparent, disabled), and a line that took space of its own would grow
   * the card and re-centre the title under it for as long as it was up.
   */
  function awaitReview() {
    if (still) statsLanded();
    if (still || !scores) { afterStats(); return; }
    const hint = el('span', 'run-end-continue', 'Tap to continue');
    if (footHint) {
      hint.classList.add('is-foot');
      root.append(hint);
    } else {
      hint.style.top = `${retry.offsetTop}px`;
      hint.style.height = `${retry.offsetHeight}px`;
      side.append(hint);   // laid over the pill, in whichever half holds it
    }
    hint.animate([{ opacity: 0 }, { opacity: 1 }],
      { duration: HINT_MS, delay: HOLD_MS, easing: 'ease-out', fill: 'backwards' });
    const leave = () => {
      skip = null;
      const from = getComputedStyle(hint).opacity;   // wherever the breathe has it
      hint.getAnimations().forEach((anim) => anim.cancel());
      hint.style.animation = 'none';
      hint.animate([{ opacity: from }, { opacity: 0 }],
        { duration: SWAP_OUT_MS, easing: 'ease-in', fill: 'forwards' }).onfinish = () => hint.remove();
      afterStats();
    };
    timer = setTimeout(() => { skip = leave; statsLanded(); }, HOLD_MS);
  }

  function afterStats() {
    if (!scores) { playFinale(); return; }
    if (scores.rank) { playEntry(); return; }
    playBoard(scores.entries);
  }

  // Under reduced motion `beat` finishes synchronously, so the whole sequence collapses to its
  // final state in one frame — including, if the run placed, a prompt sitting there waiting to be
  // answered. That is the right end state: the animation is what is being opted out of, not the
  // chance to sign a high score.
  if (!still) {
    root.animate([{ opacity: 0 }, { opacity: 1 }], { duration: REVEAL_MS, easing: 'ease-out' });
    polaroid?.play();
    riseIn(heading, TITLE_AT, { from: 18, scale: 0.92 });
    riseIn(sub, REASON_AT);
    shot?.play(REASON_AT + 120);
  }

  const startStats = () => beat(
    (anims, landings) => statsScreen.play(anims, landings),
    statsScreen.duration,
    awaitReview,
  );

  // Under reduced motion the whole sequence resolves in this one call — every `beat` finishes the
  // instant it starts and each screen lands on its final frame — so there is nothing to wait for.
  if (still) startStats();
  else timer = setTimeout(startStats, STATS_AT);

  /** Take the card down for good: every listener, the pending beat, and the card itself. */
  return {
    close() {
      if (closed) return;
      closed = true;
      skip = null;
      clearTimeout(timer);
      life.abort();
      root.getAnimations({ subtree: true }).forEach((anim) => anim.cancel());
      root.innerHTML = '';
      root.hidden = true;
      root.classList.remove('is-fit');
    },
  };
}
