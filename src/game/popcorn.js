/**
 * The popcorn: a kernel sitting on the load bar's leading edge that pops into whatever the caption
 * says is being built — "Fuelling the taxi…" and a taxi bursts out, flies up, tumbles, and falls
 * off the bottom of the screen (Tyler, 2026-11-30). One pop per load step.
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
 * x, y and the spin-and-scale separately, so each can have its own timing.
 *
 * `?popcorn=classic` is the load bar alone. Also off under `prefers-reduced-motion`.
 */
import { PALETTE } from '../palette.js';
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
/** The kernel's jiggle while it heats, and the pop itself. */
const JIGGLE_MS = 220;
/** How many jiggles a fresh kernel does before it sits still. Not forever: an endless animation is a
 * compositor frame every vsync for the whole load, and headless — where compositing is CPU, beside
 * SwiftShader's compiling — the endless one measured 0.5–0.8 s slower to `taxi:ready` than
 * `?popcorn=classic` in two batches of 5–7 (10.4 s against 9.6 s median), and no jiggle at all 0.1 s.
 * Four jiggles came out 0.47 s slower in one batch of 7 — inside a run-to-run spread of over a second
 * there. A phone composites on the GPU, where none of this should show (2026-11-30). */
const JIGGLES = 4;
const BURST_MS = 340;
const PUFFS = 7;

let layer = null;
let kernel = null;
let kernelX = null;
let tipTo = 0;
let sheetReady = false;
let pending = null;

const range = ([a, b]) => a + Math.random() * (b - a);
const either = () => (Math.random() < 0.5 ? -1 : 1);

/**
 * The layer the pops fly in (full screen, above the startup word and the bar) and the kernel that
 * waits on the bar's tip. `track` is the bar's track, whose left edge and width the tip is measured
 * against; `showDelay` is the bar's own fade-in delay, which the layer shares. Starts the sheet loading, at low priority so it never stands in front of main.js.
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

  // The kernel rides the tip: `kernelX` carries the same translate the bar's fill carries as a scale,
  // so the two move together (`followTip`); the kernel inside it jiggles on its own loop.
  kernelX = document.createElement('div');
  Object.assign(kernelX.style, { position: 'absolute', left: '0', top: '-14px', willChange: 'transform' });
  kernel = document.createElement('div');
  Object.assign(kernel.style, {
    width: '11px', height: '13px', marginLeft: '-5.5px',
    borderRadius: '50% 50% 46% 46% / 60% 60% 40% 40%',
    background: PALETTE.popKernel,
    boxShadow: `inset -2px -2px 0 ${PALETTE.popKernelShade}`,
    willChange: 'transform',
  });
  kernelX.appendChild(kernel);
  track.style.position = 'relative';
  track.style.overflow = 'visible';
  track.appendChild(kernelX);
  heat();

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

const REGROW = [{ transform: 'scale(0)' }, { transform: 'scale(1.15)', offset: 0.7 }, { transform: 'scale(1)' }];
const REGROW_MS = 260;

const JIGGLE = [
  { transform: 'translate(0, 0) rotate(0deg)' },
  { transform: 'translate(-1px, 0) rotate(-9deg)' },
  { transform: 'translate(1px, -1px) rotate(8deg)' },
  { transform: 'translate(0, 0) rotate(0deg)' },
];

/** A new kernel on the tip, `delay` ms from now: it swells up, jiggles a few times, and waits. */
function heat(delay = 0) {
  if (!delay) kernel.getAnimations().forEach((a) => a.cancel());
  return [
    kernel.animate(REGROW, { duration: REGROW_MS, delay, easing: 'ease-out' }),
    kernel.animate(JIGGLE, { duration: JIGGLE_MS, iterations: JIGGLES, delay: delay + REGROW_MS }),
  ];
}

/**
 * Moves the kernel to `to` (fraction of the track) from `from`, over `ms` — called beside every
 * move of the bar's fill with the same arguments, so it stays on the tip.
 */
export function followTip(from, to, ms, easing) {
  if (!kernelX) return;
  const w = kernelX.parentElement.clientWidth;
  tipTo = to;
  kernelX.getAnimations().forEach((a) => a.cancel());
  kernelX.animate([{ transform: `translateX(${from * w}px)` }, { transform: `translateX(${to * w}px)` }], {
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
 * gone yet, and leaves one already in the air to fall.
 */
export function pop(id, delay = 0) {
  if (!layer) return () => {};
  const cell = SPRITES.indexOf(id);
  if (cell < 0) return () => {};
  if (!sheetReady) {
    // Only the latest: the sheet usually lands while the city is building, and two pops at once off
    // the end of that block would be one of them for a line no longer on screen.
    if (!delay) pending = id;
    return () => {};
  }

  // Where the tip will be: the kernel itself for a pop now, and for a later one the end of the
  // bar's current move, which every step reaches well inside its first second.
  const rail = kernelX.parentElement.getBoundingClientRect();
  const tip = kernel.getBoundingClientRect();
  const x0 = delay ? rail.left + tipTo * rail.width : tip.left + tip.width / 2;
  const y0 = tip.top + tip.height / 2;
  const vh = window.innerHeight;
  const size = Math.round(Math.min(POP_PX, vh * 0.12));

  // How long until it is a whole sprite below the bottom edge: solve y0 - v·t + g·t²/2 = vh + size.
  const v = range(LAUNCH_VH) * vh;
  const g = GRAVITY_VH * vh;
  const drop = vh + size - y0;
  const t = (v + Math.sqrt(v * v + 2 * g * drop)) / g;
  const vx = range(DRIFT_PX) * either();
  const spin = range(SPIN) * either();
  const ms = t * 1000;
  const timing = { duration: ms, delay, easing: 'linear' };

  const group = document.createElement('div');
  const flyX = document.createElement('div');
  const flyY = document.createElement('div');
  const body = document.createElement('div');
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
  burst(group, x0, y0, delay);
  layer.appendChild(group);
  if (delay) {
    group.style.opacity = '0';
    group.animate([{ opacity: 1 }, { opacity: 1 }], { duration: ms, delay });
  }

  flyX.animate([{ transform: 'translateX(0)' }, { transform: `translateX(${vx * t}px)` }], timing);
  const ys = [];
  for (let k = 0; k <= SAMPLES; k++) {
    const s = (k / SAMPLES) * t;
    ys.push({ transform: `translateY(${-v * s + 0.5 * g * s * s}px)` });
  }
  flyY.animate(ys, timing);
  // Bursts out of the kernel small and overshoots, while it starts to tumble.
  const flight = body.animate([
    { transform: 'rotate(0deg) scale(0.2)' },
    { transform: `rotate(${spin * 0.1}deg) scale(1.18)`, offset: 0.1 / t },
    { transform: `rotate(${spin * 0.24}deg) scale(1)`, offset: 0.24 / t },
    { transform: `rotate(${spin * t}deg) scale(1)` },
  ], timing);
  const gone = () => group.remove();
  flight.finished.then(gone, gone);

  // The kernel goes with it and a new one swells up in its place. A delayed regrow overrides the
  // jiggle only while it plays, so it needs no script when it starts either.
  const kernelAnims = heat(delay);
  const at = performance.now() + delay;
  return () => {
    if (performance.now() >= at) return;
    flight.cancel();
    kernelAnims.forEach((a) => a.cancel());
  };
}

/** The pop itself: a few flecks of popped corn flung out of the kernel, gone in a third of a second. */
function burst(group, x, y, delay) {
  for (let n = 0; n < PUFFS; n++) {
    const fleck = document.createElement('div');
    const r = 3 + Math.random() * 3;
    Object.assign(fleck.style, {
      position: 'absolute', left: `${x - r}px`, top: `${y - r}px`, width: `${2 * r}px`, height: `${2 * r}px`,
      borderRadius: '50%', background: n % 3 ? PALETTE.popFluff : PALETTE.popKernel, opacity: '0',
      willChange: 'transform, opacity',
    });
    group.appendChild(fleck);
    const a = (n / PUFFS) * Math.PI * 2 + Math.random() * 0.6;
    const d = 18 + Math.random() * 16;
    fleck.animate([
      { transform: 'translate(0, 0) scale(0.4)', opacity: 1 },
      { transform: `translate(${Math.cos(a) * d}px, ${Math.sin(a) * d - 6}px) scale(1)`, opacity: 0 },
    ], { duration: BURST_MS, delay, easing: 'cubic-bezier(0.2, 0.7, 0.3, 1)' });
  }
}

/** The load is done: the kernel goes with the bar, and anything still in the air finishes falling. */
export function stopPopcorn(fadeMs) {
  if (!layer) return;
  const k = kernelX;
  k.animate([{ opacity: 1 }, { opacity: 0 }], { duration: fadeMs, fill: 'forwards' });
  const el = layer;
  // Long enough for the last pop to fall out of frame.
  setTimeout(() => el.remove(), 2500);
  layer = null;
  kernel = null;
  kernelX = null;
  pending = null;
}
