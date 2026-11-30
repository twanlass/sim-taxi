/**
 * The popcorn: whatever the caption says is being built pops out of the load bar's leading edge —
 * "Fuelling the taxi…" and a taxi bursts out, flies up, tumbles, and falls off the bottom of the
 * screen with a faint trail behind it (Tyler, 2026-11-30). One pop per load step. Popcorn is the
 * motion only: there is no kernel (Tyler: "it was just reference for the motion").
 *
 * **Everything here is a compositor animation over a picture, never a mesh.** The load is the main
 * thread's busiest few seconds — the city builds in one synchronous task and every warm-up slice
 * blocks on its draws — and a cold first launch spends ~8 s of ~10 compiling GPU pipelines. Drawing
 * the real models would put more pipelines in that queue and need script running every frame of a
 * stretch where no script can run. So the models are pre-rendered by their own builders onto one
 * sprite sheet (`tools/popcorn.mjs` → assets/loader/popcorn.webp), and every motion is a Web
 * Animation on `transform` or `opacity`: the same reason the bar's creep keeps moving while the
 * page is frozen (game/loadbar.js). A pop is set off *before* a slice blocks, with a frame to
 * present it, and the whole flight plays out on the compositor during the slice.
 *
 * The arc is real ballistics, sampled: x is linear in time, y is `v·t + g·t²/2`, as keyframes with
 * linear easing (a cubic-bezier can only fake one half of a parabola). Three nested elements carry
 * x, y and the spin-and-scale separately, so each can have its own timing. The trail is the same
 * flight again a few times over, each copy started a beat later and fainter (`TRAIL`): a copy
 * delayed by `lag` is exactly where the model was `lag` ago, so it lies on the arc and turns with
 * it, and it costs no script once it is handed over.
 *
 * Nothing on screen animates between pops. An endless animation is a compositor frame every vsync
 * for the whole load, and headless — where compositing is CPU, beside SwiftShader's compiling — an
 * endlessly jiggling kernel (the first build) measured 0.5–0.8 s slower to `taxi:ready` than
 * `?popcorn=classic` in two batches of 5–7 (10.4 s against 9.6 s median), against 0.1 s with it
 * still (2026-11-30).
 *
 * `?popcorn=classic` is the load bar alone. Also off under `prefers-reduced-motion`.
 */
import { SPRITES, SHEET_COLS, POP_PX } from './popcornsprites.js';

const params = new URLSearchParams(typeof window === 'undefined' ? '' : window.location.search);
export const POPCORN = typeof window !== 'undefined' && params.get('popcorn') !== 'classic'
  && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

const SHEET_URL = new URL('../../assets/loader/popcorn.webp', import.meta.url).href;
const ROWS = Math.ceil(SPRITES.length / SHEET_COLS);

/** Launch speed straight up and gravity, in viewport heights (per second, per second²). Measured
 * on a 844-tall phone: apex ~0.21 vh above the bar at 0.4 s, gone off the bottom by ~1.3 s. */
const LAUNCH_VH = [1.0, 1.25];
const GRAVITY_VH = 2.6;
/** Sideways drift, px/s, either way — enough to scatter the pops, not enough to leave the screen
 * sideways before they fall out of the bottom. */
const DRIFT_PX = [40, 170];
/** Tumble, degrees per second, either way. */
const SPIN = [60, 260];
/** Keyframes per flight: plenty for a smooth parabola at linear easing. */
const SAMPLES = 16;
/** The trail: copies of the flight, `lag` ms behind the model, at `alpha` and `scale` of it. */
const TRAIL = [
  { lag: 40, alpha: 0.22, scale: 0.94 },
  { lag: 80, alpha: 0.12, scale: 0.88 },
  { lag: 120, alpha: 0.06, scale: 0.82 },
];

let layer = null;
let tipX = null;
let tipTo = 0;
let sheetReady = false;
let pending = null;
let streamFrom = 0;
let shownAt = 0;
let slots = [];
let topUpTimer = 0;
let order = [];

/**
 * The stream: one pop every `BEAT_MS`, on a clock of its own and not on the load's steps (Tyler,
 * 2026-11-30: "pace it independently of what's actually loaded so that a consistent stream is coming
 * out"). The steps are wildly uneven — a warm launch runs ten in a second, a cold one sits in a
 * single slice for seconds — and a pop per step came out as bursts and droughts.
 *
 * The catch is that the slices block the main thread, so a timer cannot fire a pop on the beat.
 * Instead the beat is booked ahead: every pop up to `AHEAD_MS` out is built now and handed to the
 * compositor with its start time, and the queue is topped up whenever the page is free (a timer,
 * and every caption). A slice shorter than `AHEAD_MS` therefore never runs the stream dry.
 */
const BEAT_MS = 550;
const AHEAD_MS = 6000;
/** Never re-booked to: a slot this close is about to be handed to the compositor as it is. */
const SWAP_MARGIN_MS = 60;
/** The burger and the donut lead the cast (Tyler, 2026-11-30), then everything else, shuffled. */
const FAVOURITES = ['food', 'donut-order'];

const range = ([a, b]) => a + Math.random() * (b - a);
const either = () => (Math.random() < 0.5 ? -1 : 1);

/**
 * The layer the pops fly in (full screen, above the startup word and the bar), and an empty marker
 * that rides the bar's tip so a pop knows where to start. `track` is the bar's track, whose left
 * edge and width the tip is measured against; `showDelay` is the bar's own fade-in delay, which the
 * layer shares. Starts the sheet loading, at low priority so it never stands in front of main.js.
 */
export function startPopcorn(track, showDelay = 0) {
  if (!POPCORN || layer) return;
  layer = document.createElement('div');
  layer.id = 'popcorn';
  Object.assign(layer.style, {
    position: 'fixed', inset: '0', zIndex: '102', pointerEvents: 'none', overflow: 'hidden',
  });
  document.body.appendChild(layer);
  // In with the bar, so a quick warm load that never shows the bar never throws anything either.
  layer.style.opacity = '0';
  layer.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, delay: showDelay, fill: 'forwards' });
  shownAt = performance.now() + showDelay;

  // Carries the same translate the bar's fill carries as a scale (`followTip`). Draws nothing.
  tipX = document.createElement('div');
  Object.assign(tipX.style, { position: 'absolute', left: '0', top: '50%', width: '0', height: '0' });
  track.style.position = 'relative';
  track.appendChild(tipX);

  const img = new Image();
  img.fetchPriority = 'low';
  img.decoding = 'async';
  img.src = SHEET_URL;
  img.decode().then(() => {
    if (!layer) return;
    sheetReady = true;
    streamFrom = Math.max(performance.now(), shownAt);
    topUp();
    if (pending) feature(pending);
    pending = null;
    topUpTimer = setInterval(topUp, 500);
  }, () => { pending = null; });
}

function nextSprite() {
  if (!order.length) {
    const rest = SPRITES.filter((id) => !FAVOURITES.includes(id));
    for (let n = rest.length - 1; n > 0; n--) {
      const k = Math.floor(Math.random() * (n + 1));
      [rest[n], rest[k]] = [rest[k], rest[n]];
    }
    order = slots.length ? rest.concat(FAVOURITES) : FAVOURITES.concat(rest);
  }
  return order.shift();
}

/** Books the beat out to `AHEAD_MS` from now, and forgets the slots that have gone. */
function topUp() {
  if (!layer || !sheetReady) return;
  const now = performance.now();
  slots = slots.filter((slot) => slot.at > now - 2000);
  // A pop starts where the tip was when it was booked; once the bar has moved on, the ones not yet
  // handed over are re-booked from the new tip so the stream keeps coming out of the end of the bar.
  for (const slot of slots) {
    if (slot.tip !== tipTo && slot.at > now + SWAP_MARGIN_MS && slot.cancel()) {
      slot.tip = tipTo;
      slot.cancel = pop(slot.id, slot.at - now);
    }
  }
  let at = slots.length ? slots[slots.length - 1].at + BEAT_MS : streamFrom;
  while (at < now + AHEAD_MS) {
    const id = nextSprite();
    slots.push({ at, id, tip: tipTo, cancel: pop(id, Math.max(0, at - now)) });
    at += BEAT_MS;
  }
}

/**
 * The caption's own model, on the next beat that has not been handed over yet: "Fuelling the taxi…"
 * and the next thing out of the bar is the taxi. That beat's booked model is called off and the
 * caption's goes in at the same moment, so the stream stays even. Before the sheet has decoded it
 * waits for it (only the latest).
 */
export function feature(id) {
  if (!layer || !SPRITES.includes(id)) return;
  if (!sheetReady) { pending = id; return; }
  const now = performance.now();
  const slot = slots.find((s) => s.at > now + SWAP_MARGIN_MS);
  if (!slot) { topUp(); return; }
  if (slot.id !== id && slot.cancel()) {
    slot.id = id;
    slot.tip = tipTo;
    slot.cancel = pop(id, slot.at - now);
  }
  topUp();
}

/**
 * Moves the tip marker to `to` (fraction of the track) from `from`, over `ms` — called beside every
 * move of the bar's fill with the same arguments, so it stays on the tip.
 */
export function followTip(from, to, ms, easing) {
  if (!tipX) return;
  const w = tipX.parentElement.clientWidth;
  tipTo = to;
  tipX.getAnimations().forEach((a) => a.cancel());
  tipX.animate([{ transform: `translateX(${from * w}px)` }, { transform: `translateX(${to * w}px)` }], {
    duration: ms, easing, fill: 'forwards',
  });
  topUp();
}

/**
 * Pops sprite `id` (one of SPRITES) off the tip, `delay` ms from now. It is built and handed to the
 * compositor now, its animations simply start later, and nothing has to run on the main thread when
 * it goes. Hidden until then by an opacity animation on its wrapper, which only applies while
 * active. Answers a cancel: it removes the pop if it has not gone yet, leaves one already in the air
 * to fall, and answers whether it called it off.
 */
function pop(id, delay = 0) {
  if (!layer) return () => true;
  const cell = SPRITES.indexOf(id);
  if (cell < 0) return () => true;

  // Where the tip will be: the marker itself for a pop now, and for a later one the end of the
  // bar's current move, which every step reaches well inside its first second.
  const rail = tipX.parentElement.getBoundingClientRect();
  const tip = tipX.getBoundingClientRect();
  const x0 = delay ? rail.left + tipTo * rail.width : tip.left;
  const y0 = rail.top + rail.height / 2;
  const vh = window.innerHeight;
  const size = Math.round(Math.min(POP_PX, vh * 0.12));

  // How long until it is a whole sprite below the bottom edge: solve y0 - v·t + g·t²/2 = vh + size.
  const v = range(LAUNCH_VH) * vh;
  const g = GRAVITY_VH * vh;
  const drop = vh + size - y0;
  const t = (v + Math.sqrt(v * v + 2 * g * drop)) / g;
  const flight = {
    x0, y0, t, vx: range(DRIFT_PX) * either(), v, g, spin: range(SPIN) * either(), cell, size,
  };

  // The trail first, so the model draws over it.
  const anims = [...TRAIL].reverse().map((c) => fly(flight, delay + c.lag, c.alpha, c.scale));
  anims.push(fly(flight, delay, 1, 1));
  const at = performance.now() + delay;
  return () => {
    if (performance.now() >= at) return false;
    anims.forEach((a) => a.cancel());
    return true;
  };
}

/**
 * One copy of a flight, `delay` ms from now, at `alpha` and `scale`. Hidden until it starts by an
 * opacity animation on its wrapper that only applies while active, so a delayed copy needs no
 * script to appear; gone from the page when it lands. Answers its spin animation, whose cancel
 * removes it.
 */
function fly({ x0, y0, t, vx, v, g, spin, cell, size }, delay, alpha, scale) {
  const ms = t * 1000;
  const timing = { duration: ms, delay, easing: 'linear' };
  const group = document.createElement('div');
  const flyX = document.createElement('div');
  const flyY = document.createElement('div');
  const body = document.createElement('div');
  Object.assign(group.style, { opacity: '0' });
  Object.assign(flyX.style, { position: 'absolute', left: `${x0}px`, top: `${y0}px`, willChange: 'transform' });
  Object.assign(flyY.style, { willChange: 'transform' });
  Object.assign(body.style, {
    position: 'absolute',
    width: `${size}px`, height: `${size}px`, left: `${-size / 2}px`, top: `${-size / 2}px`,
    backgroundImage: `url(${SHEET_URL})`,
    backgroundSize: `${SHEET_COLS * size}px ${ROWS * size}px`,
    backgroundPosition: `${-(cell % SHEET_COLS) * size}px ${-Math.floor(cell / SHEET_COLS) * size}px`,
    willChange: 'transform',
  });
  flyY.appendChild(body);
  flyX.appendChild(flyY);
  group.appendChild(flyX);
  layer.appendChild(group);

  group.animate([{ opacity: alpha }, { opacity: alpha }], timing);
  flyX.animate([{ transform: 'translateX(0)' }, { transform: `translateX(${vx * t}px)` }], timing);
  const ys = [];
  for (let k = 0; k <= SAMPLES; k++) {
    const s = (k / SAMPLES) * t;
    ys.push({ transform: `translateY(${-v * s + 0.5 * g * s * s}px)` });
  }
  flyY.animate(ys, timing);
  // Bursts out of the bar small and overshoots, while it starts to tumble.
  const turn = body.animate([
    { transform: `rotate(0deg) scale(${0.2 * scale})` },
    { transform: `rotate(${spin * 0.1}deg) scale(${1.18 * scale})`, offset: 0.1 / t },
    { transform: `rotate(${spin * 0.24}deg) scale(${scale})`, offset: 0.24 / t },
    { transform: `rotate(${spin * t}deg) scale(${scale})` },
  ], timing);
  const gone = () => group.remove();
  turn.finished.then(gone, gone);
  return turn;
}

/** The load is done: anything still in the air finishes falling. */
export function stopPopcorn() {
  if (!layer) return;
  const el = layer;
  // Long enough for the last pop to fall out of frame.
  // What is booked and not yet gone is called off; what is in the air finishes falling.
  slots.forEach((slot) => slot.cancel());
  slots = [];
  clearInterval(topUpTimer);
  setTimeout(() => el.remove(), 2500);
  layer = null;
  tipX = null;
  pending = null;
}
