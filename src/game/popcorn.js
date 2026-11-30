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
    sheetReady = true;
    if (pending) pop(pending);
    pending = null;
  }, () => { pending = null; });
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
}

/**
 * Pops sprite `id` (one of SPRITES) off the tip, `delay` ms from now. Before the sheet has decoded,
 * an immediate pop waits for it and a delayed one is dropped.
 *
 * A delayed pop is how a slice that blocks for seconds still gets more than one: it is built and
 * handed to the compositor now, its animations simply start later, and nothing has to run on the
 * main thread when it goes. Hidden until then by an opacity animation on its wrapper, which only
 * applies while active. Answers a cancel for the next step to call: it removes the pop if it has not
 * gone yet, and leaves one already in the air to fall, answering whether it called it off.
 */
export function pop(id, delay = 0) {
  if (!layer) return () => true;
  const cell = SPRITES.indexOf(id);
  if (cell < 0) return () => true;
  if (!sheetReady) {
    // Only the latest: the sheet usually lands while the city is building, and two pops at once off
    // the end of that block would be one of them for a line no longer on screen.
    if (!delay) pending = id;
    return () => true;
  }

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
  setTimeout(() => el.remove(), 2500);
  layer = null;
  tipX = null;
  pending = null;
}
