import { createSpeech } from './speech.js';
import { createSeenFlag as seenFlag } from './progress.js';

// "New Move Unlocked": the card that teaches a move the player cannot find by looking — the bootleg
// (game/bootleg.js: hold Loco Mode, then tap the brake twice, and the taxi spins round onto the far
// lane) and the drift (`driftTaxi` in sim/traffic.js: Loco Mode, a tap of the brake just before a
// turn, Loco Mode again, and the taxi slides round the corner and kicks out of it). One card, one
// move at a time; main.js says which (`MOVES` below).
//
// What follows was written for the U-turn, the first of them, and holds for both.
//
// The bootleg is the one control in the game a player cannot find by looking. Every other input is
// a button that does what it says the first time it is pressed; this one is a *sequence* on two
// buttons that each already do something else, inside a 350ms window, and only while Loco Mode is
// engaged. Nobody stumbles into that. A bubble saying it in words was the obvious first shape and
// it is the wrong one: "boost, then brake twice" read as a sentence is three instructions, and the
// thing that has to land is the *rhythm* — one long press, then two short ones. So the card shows
// the buttons themselves (the real pedal art, cloned off the HUD) and plays the sequence on them on
// a loop: each starts dimmed, and comes up to full colour as it is pressed, so the order is the
// order things light up in.
//
// **Cut from the game** (Tyler, 2026-12-28: "We'll find a new way to introduce combos"). The moves
// all still work; nothing teaches them. `?newmove=classic` shows the cards after the run and
// `?newmove=midrun` a beat after a drop-off (main.js). What follows is how they behave there.
//
// **When.** The drift first, from the first drop-off; then the overtake; then the U-turn, from
// `MOVES.uturn.after`. (Until 2026-10-30 the order was overtake, U-turn, drift, and the U-turn came
// on the drop-off that brings the run to `AFTER_DELIVERED` fares — the first moment a robbery is
// allowed to happen (robbery.js `MIN_DELIVERED`), which is what the move exists for: the cut-off
// cops sit in the junctions *ahead* of the taxi and a 180 puts every one of them behind it. Since
// the cards moved after the run, that timing only decides which run's end it shows on.) Taught
// earlier than its drop-off, a card is a fourth new thing landing on top of the opening tutorial's Loco Mode beat, which this
// deliberately waits out (main.js gates it on the tutorial being done), because a move built on
// Loco Mode makes no sense to someone who has not been shown Loco Mode yet. A drop-off is a calm
// beat: nothing is chasing anyone, the seat has just emptied, and the next fare has not been
// picked. A drop-off that *starts* something — a delivered robber hands the taxi a patrol chase —
// is not, and main.js skips it and waits for the next one.
//
// Each card waits for the one before it to have been seen, and never lands on the same drop-off —
// two cards back to back is a lecture — so a run whose early drop-offs were all busy still shows
// them in order, one drop-off apart at the least.
//
// **After the run** (`?newmove=classic`; Tyler, 2026-10-13: "show new unlocked combos after the high score
// screen"). The thresholds above still decide what a run *unlocks*; the card itself waits until the
// run-end screen's table has landed, and then shows one move a run, the first it unlocked that has
// not been shown, before Play again (main.js `showUnlockedMoves`; one a run is Tyler's too). What
// follows about calm drop-offs is the mid-run timing, which `?newmove=midrun` keeps.
//
// **Remembered**, unlike the opening tutorial, which runs every game on purpose (see tutorial.js).
// That one is a tap long and is also the only thing that shows a returning player which car is
// theirs. This one stops the world and asks to be read, and a card announcing a move as "new" on
// every retry is a card that is lying by the second. Soft-failing like settings.js: a store that
// throws costs the memory, and the card shows once per visit rather than once ever.
//
// **The world stops**, exactly as it does for the robber's line and the pause (an early return
// from `frame()` that still draws). The card lands mid-run with the clocks running, and a player
// reading an animation is not driving.
//
// **The tutorial's own card, with the move acted out in it.** It was first a full-screen dimmed
// screen with its own type and a caption; Tyler wanted the speech bubble every other tip is, with
// no words beyond the title and the name; and then a clip of the taxi doing it between the name and
// the buttons, the buttons pressed in time with the clip so the two connect (game/uturnclip.js),
// the card wide enough to show it and the screen dimmed under it.

export const SEEN_KEY = 'simTaxi.seen.uturn';

/** Deliveries into a run before the second card can show — robbery.js's MIN_DELIVERED; see above. */
export const AFTER_DELIVERED = 2;

/**
 * The moves, in the order they are taught. `after` is the deliveries into a run before each can
 * show; `keys` the pedal row, each [name, HUD button] — the name is what the clip's `clipKeys` answers
 * for (game/uturnclip.js, game/driftclip.js).
 */
export const MOVES = {
  // First, on the first drop-off (Tyler, 2026-10-30: "make drift the first combo to be unlocked").
  // Every route has corners, so it is the move a new player can use on every fare.
  drift: {
    seenKey: 'simTaxi.seen.drift', after: 1, line: 'Drift',
    keys: [['boost', 'boost'], ['brake', 'brake'], ['kick', 'boost']],
  },
  // Second, as soon after it as it can: holding Loco Mode behind a car rams it unless the combo is
  // thrown (game/overtake.js), so a player who has not been shown it is being punished for the
  // button doing what it always did. It led the order until 2026-10-30 for that reason.
  // `holds`: the keys show whose finger is on them (`buildKeys`), because the overtake is two holds.
  overtake: {
    seenKey: 'simTaxi.seen.overtake', after: AFTER_DELIVERED, line: 'Overtake',
    keys: [['boost', 'boost'], ['blip', 'boost']], holds: true,
  },
  uturn: {
    seenKey: SEEN_KEY, after: 4, line: 'U-Turn',
    keys: [['boost', 'boost'], ['brake1', 'brake'], ['brake2', 'brake']],
  },
};

/**
 * The same card for the depot (game/repairclip.js), which is not a move and is not taught on a
 * drop-off: it goes up once ever, a beat after the taxi first starts smoking (`SMOKE_FRACTION`),
 * which is when the "Head to the shop for repairs." bubble it replaced used to (Tyler, 2026-10-06).
 * No pedal row — the instruction is a tap on the depot, which no button shows — so the line carries
 * it in words, and the eyebrow is the depot's own name rather than "New Move Unlocked",
 * which a repair is not. Kept out of MOVES because main.js walks those in order on drop-offs.
 */
export const REPAIR = {
  seenKey: 'simTaxi.seen.repair', title: 'Taxi Garage', line: 'Tap for Repairs', keys: [],
};

/**
 * A beat after the drop-off before the card lands, in seconds of game time, so the payout pop and
 * the door have happened first and the card reads as the next thing rather than as interrupting
 * the last one.
 */
export const SHOW_DELAY = 0.9;

/**
 * Taps for this long after the card lands are ignored, in ms. Any tap or key press dismisses it
 * (Tyler, 2026-10-04) — but it arrives on a timer, mid-run, under a thumb that may already be
 * coming down on the city, and that tap should not close a card nobody has seen yet. It was 700ms;
 * 300 is about the shortest a deliberate tap follows something appearing.
 */
const TAP_GUARD_MS = 300;

/**
 * The pedal row's loop, in seconds, on a card with no clip to keep time — long enough for every
 * move's sequence to play out and hold a beat. Without it the row sat on the clip's first frame, one
 * key lit and the rest dead, which read as broken (Tyler, 2026-10-13).
 */
const IDLE_KEYS_LOOP = 5;   // the U-turn's row dims at 4.2s, the latest of the three

/**
 * The card's "seen" flag. It lives in game/progress.js with every other once-ever flag, so Demo
 * mode can override them all in one place; this keeps the U-turn's key as the default.
 */
export const createSeenFlag = ({ storage, key = SEEN_KEY, demo } = {}) => seenFlag({ storage, key, demo });

// The card's words: the tutorial bubble's title slot carries the eyebrow, its line the move's name.
// Nothing else — the clip and the pedal row are the instruction (Tyler, 2026-10-04: no caption, no "tap to
// continue"; every tutorial bubble is answered by a tap and this one is no different).
// After the run it does say "Tap to continue", at the foot of the screen (`hint` below).
const TITLE = 'New Move Unlocked';

// Pixels from the clip's top the combo word may start at: the meter (~26px tall at the card's 0.8)
// plus the word's 44px rise, so it never climbs over the count it is announcing.
const MIN_RISE_ROOM = 76;

/**
 * The card itself: the game's speech bubble (game/speech.js) — the same card every tutorial tip
 * uses — centred on the screen over a dim, with no pointer. Under its line, the clip of the move
 * (game/moveclip.js) and under that the pedal row, which the clip's own clock presses.
 * Browser-only: it clones the HUD's pedal art.
 *
 * `open(move)` takes one of MOVES (or REPAIR; `title` overrides the eyebrow) with two more fields from main.js: `clipKeys` (the clip module's
 * own) and `makeClip`, (canvas) => clip | null, which films the clip in the city — null when there is
 * nowhere to film it, and the card shows without one.
 *
 * @param viewport  util/viewport.js
 * @param onClose   () => void — the card has been dismissed
 */
export function createNewMove({ viewport = null, onClose = () => {}, comboMeter = null } = {}) {
  const root = document.getElementById('new-move');
  const idle = { isOpen: () => false, open: () => false, close: () => {}, update: () => {} };
  if (!root) return idle;

  // The real buttons, so the card can never drift from what is on the screen under it. Their
  // gradients and filters are copied too, under `nm-` ids, and the clones point at the copies: they
  // used to resolve against the HUD's originals, which is fine mid-run and wrong after it — the
  // card goes up over the run-end screen, where `body.game-over` sets the HUD pedals
  // `display: none`, and a paint server inside an undisplayed SVG does not paint. Every gradient
  // fell through and each key drew as its dark base disc: a brown A and a maroon B.
  const NM = 'nm-';
  let defs = null;
  const ownDefs = () => {
    if (defs) return;
    defs = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    defs.setAttribute('aria-hidden', 'true');
    defs.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden';
    for (const src of document.querySelectorAll('#boost defs, #brake defs')) {
      const copy = src.cloneNode(true);
      for (const el of copy.querySelectorAll('[id]')) el.id = NM + el.id;
      defs.append(copy);
    }
    document.body.append(defs);
  };
  // The default card's keys are flat (Tyler, 2026-10-20): the HUD's colour as one disc, mid-way down
  // its face gradient, and the letter in white. Not under `?pedals=classic`, whose buttons carry
  // icons rather than letters, nor under `?movecard=classic`.
  const FLAT = { boost: ['#F8A21D', 'A'], brake: ['#E33E3E', 'B'] };
  const flatKey = (id) => {
    const [fill, letter] = FLAT[id];
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 150 150');
    svg.setAttribute('aria-hidden', 'true');
    svg.innerHTML = `<circle cx="75" cy="75" r="70" fill="${fill}" />`
      + `<text class="pedal-letter" x="75" y="93" text-anchor="middle" fill="#fff">${letter}</text>`;
    return svg;
  };
  const art = (id) => {
    const flat = !document.body.classList.contains('move-card-classic')
      && !document.body.classList.contains('pedals-classic');
    if (flat && FLAT[id]) return flatKey(id);
    const look = document.body.classList.contains('pedals-classic') ? 'pedal-classic' : 'pedal-nes';
    const svg = document.querySelector(`#${id} .pedal-art.${look}`)?.cloneNode(true);
    if (!svg) return null;
    ownDefs();
    svg.querySelector('defs')?.remove();
    svg.removeAttribute('class');
    for (const el of svg.querySelectorAll('*')) {
      for (const attr of ['fill', 'stroke', 'filter']) {
        const v = el.getAttribute(attr);
        if (v?.startsWith('url(#')) el.setAttribute(attr, v.replace('url(#', `url(#${NM}`));
      }
    }
    return svg;
  };
  const media = document.createElement('div');
  media.className = 'nm-media';
  const canvas = document.createElement('canvas');
  canvas.className = 'nm-clip';
  const combo = document.createElement('div');
  combo.className = 'nm-combo';
  combo.setAttribute('aria-hidden', 'true');
  // The paper the clip is printed on (index.html, `.nm-print`): a wrapper rather than padding on the
  // canvas, because moveclip.js sizes the copy off the canvas's clientWidth.
  const print = document.createElement('div');
  print.className = 'nm-print';
  // The clip and, laid over it, the HUD's combo meter and the word the move pops off the roof
  // (`comboOverlay`), so the card shows what the game will say when the player does it.
  const shot = document.createElement('div');
  shot.className = 'nm-shot';
  const overlay = document.createElement('div');
  overlay.className = 'nm-overlay';
  overlay.setAttribute('aria-hidden', 'true');
  shot.append(canvas, overlay);
  print.append(shot);
  media.append(print, combo);
  // All three keys at one size, a "+" between each (Tyler, 2026-10-04): the row is a recipe, and
  // the HUD's big-gas/small-brake sizing read as a hierarchy that is not in the combo. Built per
  // move, on open.
  let keys = {};
  // Holds (Tyler, 2026-10-22): on a move made of holds, a key is in the button's colour only while
  // the clip is pressing it, grey otherwise, and a ring fills round it for as long as it is held. The
  // overtake's two A keys used to sit orange together from the blip to the end of the loop, so the
  // card never said which one was down, or that the first had been let go. `?overtakekeys=classic`
  // is that row. The fill is the clip's `hold`, 0 to 1 across each press.
  const holdsOn = () => Boolean(move?.holds) && !document.body.classList.contains('overtake-keys-classic');
  const HOLD_RING = '<circle class="nm-hold-track" cx="30" cy="30" r="28" />'
    + '<circle class="nm-hold-fill" cx="30" cy="30" r="28" pathLength="1" transform="rotate(-90 30 30)" />';
  function buildKeys(row) {
    combo.replaceChildren();
    combo.hidden = !row.length;
    keys = {};
    for (const [name, id] of row) {
      if (combo.childElementCount) {
        const plus = document.createElement('span');
        plus.className = 'nm-plus';
        plus.textContent = '+';
        combo.append(plus);
      }
      const key = document.createElement('div');
      key.className = `nm-key nm-${id}`;
      const svg = art(id);
      if (svg) key.append(svg);
      if (holdsOn()) {
        const ring = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        ring.setAttribute('class', 'nm-hold');
        ring.setAttribute('viewBox', '0 0 60 60');
        ring.innerHTML = HOLD_RING;
        key.append(ring);
      }
      combo.append(key);
      keys[name] = key;
    }
    combo.classList.toggle('is-holds', holdsOn());
  }

  // `pinned`: the card places itself, centred, rather than taking the docked slot the talking
  // bubbles use (game/speech.js).
  const bubble = createSpeech(root, { viewport, typing: false, pinned: true });
  // "Tap to continue" at the foot of the screen, the run-end screen's own (Tyler, 2026-10-25: "this
  // screen needs a tap to continue"). Only over the run-end blackout (index.html shows it under
  // `body.new-move-after-run`): there the card follows a screen that asks for a tap in those words,
  // and stopping short of them read as stuck. Mid-run the card stays a tip, answered without being
  // asked (Tyler, 2026-10-04, below).
  const hint = document.createElement('span');
  hint.className = 'nm-continue';
  hint.textContent = 'Tap to continue';
  root.append(hint);
  // Centred on the screen. The speech card stands *above* its target, so the target is the middle
  // of the screen pushed down by half the card's own height (measured live: the clip sizes itself
  // to the viewport's width).
  const card = () => root.querySelector('.speech-card');
  const target = () => {
    const w = viewport ? viewport.width() : window.innerWidth;
    const h = viewport ? viewport.height() : window.innerHeight;
    return { x: w / 2, y: h / 2 + (card()?.offsetHeight ?? 0) / 2 };
  };
  let clip = null;
  let move = null;
  let open = false;
  let openedAt = 0;
  // The pedal row's own clock, for a card with no clip (IDLE_KEYS_LOOP).
  let idleT = 0;

  // The ring (Tyler, 2026-10-21): the next key in the row to be pressed wears a pulsing ring, which
  // bursts outward and fades on the frame the clip presses it, and the ring moves on to the next.
  function pressKeys() {
    const state = move.clipKeys(clip ? clip.time : idleT);
    let next = true;
    for (const [name, key] of Object.entries(keys)) {
      const lit = state[name].lit;
      if (lit && !key.classList.contains('is-lit')) {
        key.classList.remove('is-pressed');
        void key.offsetWidth;
        key.classList.add('is-pressed');
      }
      if (!lit) key.classList.remove('is-pressed');
      key.classList.toggle('is-next', !lit && next);
      if (!lit) next = false;
      key.classList.toggle('is-lit', lit);
      key.classList.toggle('is-down', state[name].down);
      const fill = state[name].hold;
      if (fill !== undefined) key.querySelector('.nm-hold-fill')?.style.setProperty('stroke-dashoffset', String(1 - fill));
    }
  }

  // The combo, as the HUD shows it: the meter (main.js `updateComboTag`) reading 1x, and on the
  // frame the game would land the move (`combo.at`, the clip module's LANDS_AT) the count rolls on
  // a step and the purple word rises off the taxi's roof (main.js `showLabel`) — the same markup
  // and classes, so a restyle of either reaches the card. The meter is shown from 1x here, which
  // play never does (it waits for the first step): the 1x is what the step is a step *from*.
  // `?cardcombo=classic` (body.card-combo-classic) leaves the clip bare and the keys without rings.
  const comboOn = () => comboMeter && !document.body.classList.contains('card-combo-classic');
  let meter = null;
  let lastT = 0;
  function meterCount(mult, roll) {
    const roller = meter.querySelector('.combo-roll');
    for (const old of roller.querySelectorAll('.combo-count:not(.is-leaving)')) {
      if (!roll) { old.remove(); continue; }
      old.classList.add('is-leaving');
      old.addEventListener('animationend', () => old.remove(), { once: true });
    }
    const count = document.createElement('span');
    count.className = 'combo-count';
    count.innerHTML = `<span class="combo-num">${comboMeter.format(mult).slice(0, -1)}</span><span class="combo-x">x</span>`;
    if (roll) count.classList.add('is-entering');
    roller.append(count);
    meter.style.setProperty('--flame-size', String(1 + 0.12 * comboMeter.tier(mult)));
    if (roll) {
      meter.classList.remove('is-flaring');
      void meter.offsetWidth;
      meter.classList.add('is-flaring');
    }
  }
  function comboOverlay() {
    overlay.replaceChildren();
    meter = null;
    lastT = 0;
    if (!clip || !move.combo || !comboOn()) return;
    meter = document.createElement('div');
    meter.className = 'combo-meter nm-meter';
    meter.innerHTML = `${comboMeter.flame}<span class="combo-roll"></span>`;
    const [outer, mid, core] = comboMeter.colors;
    meter.style.setProperty('--flame-outer', outer);
    meter.style.setProperty('--flame-mid', mid);
    meter.style.setProperty('--flame-core', core);
    overlay.append(meter);
    meterCount(1, false);
  }
  function playCombo() {
    if (!meter) return;
    const t = clip.time;
    const { at, label, step } = move.combo;
    if (t < lastT) {
      // Round the loop: back to 1x, and any word still rising goes with the old pass.
      meterCount(1, false);
      for (const word of overlay.querySelectorAll('.earning')) word.remove();
    }
    const landed = t >= at && (lastT < at || t < lastT);
    lastT = t;
    if (!landed) return;
    const mult = 1 + step;
    meterCount(mult, true);
    const roof = clip.taxiAt?.();
    const word = document.createElement('div');
    word.className = 'earning is-label run-combo';
    word.textContent = `${label} ${comboMeter.format(mult)}`;
    overlay.append(word);
    // Off the roof, but kept whole inside the print: the overtake's taxi sits near the frame's left
    // edge as it passes, and the word cut there. And clear of the meter, which it would rise into
    // off a taxi near the top (the rise climbs 44px, MIN_RISE_ROOM below the frame's top).
    const W = overlay.clientWidth;
    const H = overlay.clientHeight;
    const half = word.offsetWidth / 2 + 4;
    word.style.left = `${Math.min(W - half, Math.max(half, (roof?.x ?? 0.5) * W))}px`;
    word.style.top = `${Math.min(H - 14, Math.max(MIN_RISE_ROOM, (roof?.y ?? 0.5) * H))}px`;
    // main.js `showLabel`'s rise, its 1400ms (LABEL_RISE_MS) included.
    word.animate([
      { opacity: 0, transform: 'translate(-50%, -50%) translateY(4px)   scale(0.8)' },
      { opacity: 1, transform: 'translate(-50%, -50%) translateY(-26px) scale(1.06)', offset: 0.3 },
      { opacity: 1, transform: 'translate(-50%, -50%) translateY(-34px) scale(1)', offset: 0.75 },
      { opacity: 0, transform: 'translate(-50%, -50%) translateY(-44px) scale(1)' },
    ], { duration: 1400, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'forwards' }).onfinish = () => word.remove();
  }

  function close() {
    if (!open) return;
    open = false;
    bubble.hide();
    document.body.classList.remove('new-move-open');
    // Shown once ever, so the context goes with it rather than sitting idle for the rest of the run.
    clip?.dispose();
    clip = null;
    onClose();
  }

  // The layer is a full-screen catcher while it is up (`body.new-move-open #new-move`), so a tap
  // anywhere lands here rather than on the canvas — the robber's line's arrangement. `click`, so the
  // click that follows the press does not fall through to the city either.
  root.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!open || performance.now() - openedAt < TAP_GUARD_MS) return;
    close();
  });
  // Any key too. Captured on `window` and swallowed, so the Space or B that closes the card does not
  // also go on to boost or brake a taxi the player was not looking at.
  window.addEventListener('keydown', (e) => {
    if (!open) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.repeat || performance.now() - openedAt < TAP_GUARD_MS) return;
    close();
  }, { capture: true });

  return {
    isOpen: () => open,
    /** The move on the card, or null. */
    move: () => (open ? move : null),
    /** Answers whether it opened. */
    open(next) {
      if (open) return false;
      open = true;
      move = next;
      openedAt = performance.now();
      idleT = 0;
      buildKeys(move.keys);
      canvas.hidden = print.hidden = false;
      // Shown first, so the card's canvas has its size before the clip measures it.
      bubble.show(move.title ?? TITLE, move.line, target, media);
      try { clip = move.makeClip(canvas); } catch (err) { console.warn(`${move.line} clip:`, err); clip = null; }
      // Nowhere to film: the card without a clip, re-measured.
      if (!clip) { canvas.hidden = print.hidden = true; bubble.show(move.title ?? TITLE, move.line, target, media); }
      comboOverlay();
      pressKeys();
      document.body.classList.add('new-move-open');
      return true;
    },
    close,
    /** The clip, the keys it presses and the bubble's placement. Called from the frozen frame, on
     * wall time. Answers whether the clip drew the frame (main.js draws it otherwise). */
    update(dt) {
      if (!open) return false;
      clip?.update(dt);
      if (clip) playCombo();
      idleT = (idleT + dt) % IDLE_KEYS_LOOP;
      pressKeys();
      bubble.update(dt);
      return Boolean(clip);
    },
    /** Seek the clip — for the screenshot tooling. */
    seek(t) { if (clip) { clip.restart(); comboOverlay(); clip.update(t); playCombo(); pressKeys(); } },
  };
}
