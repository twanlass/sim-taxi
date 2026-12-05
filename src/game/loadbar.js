/**
 * The load bar: a thin flat bar under the ROCKET RIDES word while the game loads.
 *
 * A first launch after a new build is the long one (Tyler, 2026-11-08), and the word standing still
 * on black for all of it reads as a hang. The load is three stretches, and the bar is honest about
 * each in the only way it allows:
 *
 * - **Building the city** — main.js evaluating, one synchronous task (~1.3 s headless). No script
 *   runs until it ends, so the bar is handed one compositor animation before it starts: a creep
 *   that eases towards `CITY_SHARE` and never quite arrives. A transform animation runs off the main
 *   thread, so it keeps moving while the page is frozen; the creep is the one guess the bar makes.
 * - **Linking shaders** — the programs `renderer.compile()` queued, linking in the GPU process
 *   (2.7 s headless — the biggest stretch there). Where `KHR_parallel_shader_compile` exists the
 *   page is free while they link, and the bar counts them done (`compileProgress`).
 * - **Warming the GPU** — every mesh drawn once so its pipelines are built behind the load rather
 *   than mid-run (game/warmup.js). On a phone with a cold shader cache — the first launch after an
 *   update — this is most of the wait. It is sliced (`warmFirstDrawsInSteps`), and each slice moves
 *   the bar its true share, animated across the slice's own blocking draw.
 *
 * **The fill is the taxi** (Tyler, 2026-12-05): the hero car side-on, as the startup screen's camera
 * sees it, standing under the word in primer grey and painted yellow from the back bumper forward
 * as the load goes. Both cars are a baked sprite (`tools/taxiloader.mjs` → assets/loader/taxi.webp),
 * never the live model: the page is frozen for most of the load, and only what the compositor owns
 * keeps moving through that. So the paint is a reveal built from two transforms — a clip box sliding
 * in from the left with the painted car sliding the opposite way inside it, so the car holds still
 * while its edge sweeps — on the same keyframes and easing, which keeps the two locked frame for
 * frame. When the load is done the paint finishes, the car squats and hops up out of the top of the
 * frame (`launchTaxi`), and the startup screen's 3D taxi comes down through the word: the same car,
 * gone up and coming back. `?loadtaxi=classic` is the thin bar it replaced.
 *
 * Shown on every load that boots behind black (the startup screen's and a `?rerun=classic` Play
 * again's reload alike), never in shot mode or the marketing site's frame. It fades in after `SHOW_DELAY` so a
 * quick warm load never flashes it. `?loader=classic` is the load as it was: no bar, and the warm-up
 * in one frame.
 */
import { PALETTE } from '../palette.js';
import { logoBottom } from './splash.js';
import { createViewport } from '../util/viewport.js';
import { SHEET_W, SHEET_FRAME_H } from './loadtaxi.js';

// Guarded so tools/check.mjs can import it in node, where there is no page to put a bar on.
const params = new URLSearchParams(typeof window === 'undefined' ? '' : window.location.search);
export const LOADER = params.get('loader') !== 'classic';
const WANTED = typeof window !== 'undefined' && LOADER && !params.has('shot') && !params.has('backdrop');
/** The taxi filling with paint, not the bar (see the module note). */
export const LOAD_TAXI = params.get('loadtaxi') !== 'classic';
const SHEET_URL = new URL('../../assets/loader/taxi.webp', import.meta.url).href;
/** The longest the import waits on the sprites decoding, ms: past this the load goes ahead without. */
const DECODE_WAIT = 400;
/**
 * The hop out: the paint finishing, a squat, and the launch up and out of the top of the frame.
 * `launchTaxi` resolves at the start of the launch, which is when the startup screen's clock may
 * start: it then waits a few warm frames and a 0.3 s beat before the 3D car falls in, by which time
 * this one is gone.
 */
const FINISH_MS = 160;
const SQUAT_MS = 110;
const LAUNCH_MS = 320;

/** Where each stretch ends on the bar: the city build, then the shader links, then the warm-up. */
const CITY_SHARE = 0.25;
const LINK_SHARE = 0.6;
/** How long the creep takes to get most of the way to `CITY_SHARE`, ms. */
const CREEP_MS = 4000;
const SHOW_DELAY = 400;
/** How long each step is animated over: long enough that the bar is still moving through most of a
 * slice that blocks, rather than arriving at once and sitting there looking hung. */
const STEP_MS = 700;
const FADE_MS = 250;

let root = null;
let fill = null;
let motion = null;
let caption = null;
/** The taxi: its clip box and the painted car inside it (whose transforms are the fill), and the car. */
let clip = null;
let painted = null;
let car = null;
let motions = [];
let decoded = Promise.resolve();

const scale = (f) => `scaleX(${Math.max(0.0001, f)})`;
// The reveal: the clip box at (f − 1) of its width, the painted car at (1 − f) inside it.
const clipAt = (f) => `translateX(${((f - 1) * 100).toFixed(3)}%)`;
const paintAt = (f) => `translateX(${((1 - f) * 100).toFixed(3)}%)`;

/**
 * The caption under the bar: what the load is "doing", in the game's voice (Tyler, 2026-11-09). Set
 * in the run-end screen's hint style — white, semi-opaque, breathing — and the breathe is an opacity
 * animation, so like the creep it keeps going while the page is frozen. Each line is real in the
 * sense that matters: it changes when the stage does, and during the warm-up it names something in
 * the slice actually being drawn (`SLICE_LINES`, keyed by the scene child's name, first match wins),
 * falling back to `SPARE_LINES` in order for a slice with nothing nameable in it.
 */
const CITY_LINE = 'Paving the streets…';
const LINK_LINE = 'Mixing the paint…';
const SLICE_LINES = [
  ['buildings', 'Putting up the buildings…'],
  ['river', 'Filling the river…'],
  ['ground', 'Pouring the sidewalks…'],
  ['hoopers', 'Pumping up the basketballs…'],
  ['skaters', 'Waxing the skatepark…'],
  ['taxi', 'Fuelling the taxi…'],
  ['tube-man', 'Inflating the tube man…'],
  ['ltrain', 'Running the L train…'],
  ['cars', 'Starting the traffic…'],
  ['garbage-truck', 'Waking the garbage truck…'],
  ['robotaxi', 'Charging the rolling toasters…'],
  ['drawbridge', 'Oiling the drawbridge…'],
  ['boats', 'Launching the boats…'],
  ['birds', 'Feeding the pigeons…'],
  ['fire-engine', 'Polishing the fire engine…'],
  ['race-rival', 'Tuning the street racers…'],
  ['garbage', 'Taking out the trash…'],
];
const SPARE_LINES = ['Hiding the cops…', 'Grilling the Dub Burgers…', 'Checking the mirrors…', 'Warming up the engine…'];
const used = new Set();
let spare = 0;

function sliceLine(children) {
  const names = new Set(children.map((c) => c.name));
  for (const [name, line] of SLICE_LINES) {
    if (names.has(name) && !used.has(line)) { used.add(line); return line; }
  }
  return SPARE_LINES[spare++ % SPARE_LINES.length];
}

function say(line) {
  if (caption && caption.textContent !== line) caption.textContent = line;
}

/** Clear space between the word's lowest pixel and the bar, in CSS px. */
const LOGO_GAP = 26;

/**
 * One frame of the sheet as an `<img>` filling its box: the sheet is two frames tall, so the image
 * is drawn at twice the box's height and the primer frame is shifted up by one.
 */
function frame(primer) {
  const img = new Image();
  img.src = SHEET_URL;
  img.alt = '';
  img.draggable = false;
  Object.assign(img.style, {
    position: 'absolute', left: '0', top: '0', width: '100%', height: '200%',
    transform: primer ? 'translateY(-50%)' : 'none', userSelect: 'none',
  });
  return img;
}

/** The taxi in place of the track: the primer car, with the painted one over it behind its clip. */
function buildTaxi() {
  car = document.createElement('div');
  car.setAttribute('role', 'progressbar');
  car.setAttribute('aria-label', 'Loading');
  Object.assign(car.style, {
    position: 'relative',
    // Capped by height as well as width, so a phone on its side still has room for the caption.
    width: 'min(40vw, 180px, 30vh)',
    aspectRatio: `${SHEET_W} / ${SHEET_FRAME_H}`,
    overflow: 'hidden',
    transformOrigin: '50% 100%',
    willChange: 'transform',
  });
  const primer = frame(true);
  clip = document.createElement('div');
  Object.assign(clip.style, {
    position: 'absolute', inset: '0', overflow: 'hidden', transform: clipAt(0), willChange: 'transform',
  });
  painted = document.createElement('div');
  Object.assign(painted.style, {
    position: 'absolute', inset: '0', transform: paintAt(0), willChange: 'transform',
  });
  const paint = frame(false);
  painted.appendChild(paint);
  clip.appendChild(painted);
  car.append(primer, clip);
  // Decoded before the import goes: an image that arrives while main.js has the page frozen cannot
  // be painted until it lets go, and the car would pop in halfway through the load.
  decoded = Promise.race([
    Promise.all([primer.decode(), paint.decode()]).catch(() => {}),
    new Promise((resolve) => setTimeout(resolve, DECODE_WAIT)),
  ]);
  return car;
}

/** Builds the bar and starts the creep. Call before anything blocks, and let a frame present. */
export function showLoadBar() {
  if (!WANTED || root) return;
  // Under the word (dead centre, splash.js) with room for the logo's extrusion. Above the startup
  // screen, which is z-index 100. 64vh is the portrait spot (a 50px gap on a 390×844 phone); in
  // landscape the word reaches 63% down, so the bar drops to sit `LOGO_GAP` under its measured
  // bottom instead, and follows a rotation.
  root = document.createElement('div');
  root.id = 'load-bar';
  Object.assign(root.style, {
    position: 'fixed',
    left: '0',
    right: '0',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: '14px',
    zIndex: '101',
    pointerEvents: 'none',
    opacity: '0',
  });
  const track = document.createElement('div');
  track.setAttribute('role', 'progressbar');
  track.setAttribute('aria-label', 'Loading');
  Object.assign(track.style, {
    width: 'min(42vw, 200px)',
    height: '6px',
    borderRadius: '3px',
    background: PALETTE.loadTrack,
    overflow: 'hidden',
  });
  fill = document.createElement('div');
  Object.assign(fill.style, {
    width: '100%',
    height: '100%',
    borderRadius: '3px',
    background: PALETTE.loadFill,
    transformOrigin: '0 50%',
    transform: scale(0),
    willChange: 'transform',
  });
  track.appendChild(fill);
  const gauge = LOAD_TAXI ? buildTaxi() : track;
  if (LOAD_TAXI) fill = null;
  // The run-end screen's "Tap to continue" (`.run-end-continue`): same face, size and weight, white
  // at 0.62 breathing down to 0.32.
  caption = document.createElement('div');
  Object.assign(caption.style, {
    color: '#fff',
    fontFamily: 'var(--game-font)',
    fontSize: 'clamp(14px, 2.6vh, 17px)',
    fontWeight: '500',
    whiteSpace: 'nowrap',
    opacity: '0.62',
  });
  caption.setAttribute('aria-live', 'polite');
  const viewport = createViewport();
  // Bound to this bar, not to `root`: the viewport has no unsubscribe, so a resize after
  // `hideLoadBar` (which nulls `root`) still lands here, and reading `root` threw on desktop.
  const bar = root;
  const place = (w, h) => {
    const below = (logoBottom(w / Math.max(1, h)) * 100).toFixed(2);
    bar.style.top = `max(64vh, calc(${below}vh + ${LOGO_GAP}px))`;
  };
  place(viewport.width(), viewport.height());
  viewport.onChange(place);
  root.append(gauge, caption);
  document.body.appendChild(root);
  say(CITY_LINE);
  root.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, delay: SHOW_DELAY, fill: 'forwards' });
  caption.animate([{ opacity: 0.62 }, { opacity: 0.32 }, { opacity: 0.62 }], {
    duration: 2400, iterations: Infinity, easing: 'ease-in-out',
  });
  animateFill(0.02, CITY_SHARE * 0.95, CREEP_MS, 'cubic-bezier(0.15, 0.6, 0.35, 1)');
}

/** Resolves once the taxi's sprites have decoded (or `DECODE_WAIT` has gone by). */
export function loadBarReady() {
  return decoded;
}

/** The fill from `a` to `b`, on the bar's one transform or the taxi's two. */
function animateFill(a, b, ms, easing) {
  const timing = { duration: ms, easing, fill: 'forwards' };
  if (fill) {
    motion?.cancel();
    fill.style.transform = scale(a);
    motion = fill.animate([{ transform: scale(a) }, { transform: scale(b) }], timing);
  } else if (clip) {
    for (const m of motions) m.cancel();
    clip.style.transform = clipAt(a);
    painted.style.transform = paintAt(a);
    motions = [
      clip.animate([{ transform: clipAt(a) }, { transform: clipAt(b) }], timing),
      painted.animate([{ transform: paintAt(a) }, { transform: paintAt(b) }], timing),
    ];
  }
}

function current() {
  if (fill) return new DOMMatrixReadOnly(getComputedStyle(fill).transform).a;
  if (clip) {
    // The clip box's own offset, over its own width, is f − 1.
    const m = new DOMMatrixReadOnly(getComputedStyle(clip).transform);
    return 1 + m.e / Math.max(1, clip.offsetWidth);
  }
  return 0;
}

function moveTo(f, ms, floor = 0) {
  if (!fill && !clip) return;
  // Never backwards: the creep can be ahead of a slow first slice's start.
  const from = Math.max(current(), floor);
  animateFill(from, Math.max(from, f), ms, 'ease-out');
}

/**
 * The warm-up's progress, `from` → `to` in [0, 1] of its own share, said *before* a slice that
 * blocks — and a frame before it, so the step and the caption are presented — and the step plays out
 * on the compositor while the slice draws. `children` are the slice's scene children, for its line.
 */
export function warmStep(from, to, children = []) {
  if (!fill && !clip) return;
  say(sliceLine(children));
  const at = (x) => LINK_SHARE + (1 - LINK_SHARE) * x;
  // The city is built by the first step: if the creep was behind, it starts from the true point.
  moveTo(at(to), STEP_MS, at(from));
}

/** The shader links' progress in [0, 1], polled a frame at a time while the page is free. */
export function compileProgress(f) {
  if (!fill && !clip) return;
  say(LINK_LINE);
  moveTo(CITY_SHARE + (LINK_SHARE - CITY_SHARE) * f, 200, CITY_SHARE);
}

/**
 * The taxi's exit: the paint finishes, the car squats on its wheels and hops up out of the top of
 * the frame while the caption fades. Resolves as the launch starts (see `LAUNCH_MS`); the elements
 * go once it is over. A reduced-motion setting skips the hop and only fades.
 */
function launchTaxi() {
  const el = root;
  const body = car;
  moveTo(1, FINISH_MS);
  const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const shown = Number(getComputedStyle(el).opacity);
  const gone = () => el.remove();
  if (still || shown < 0.05) {
    el.animate([{ opacity: shown }, { opacity: 0 }], { duration: FADE_MS, delay: FINISH_MS, fill: 'forwards' })
      .finished.then(gone, gone);
    return Promise.resolve();
  }
  const words = caption;
  setTimeout(() => {
    for (const a of words.getAnimations()) a.cancel();
    words.animate([{ opacity: 0.62 }, { opacity: 0 }], { duration: FADE_MS, fill: 'forwards' });
  }, FINISH_MS);
  // Far enough to clear the top of the frame from wherever the car stands: its own top is at most
  // ~75% of the way down, so a full viewport height and its own height again is always out.
  const up = `calc(-100vh - 100%)`;
  body.animate([
    { transform: 'none', offset: 0 },
    { transform: 'scale(1.08, 0.86)', offset: SQUAT_MS / (SQUAT_MS + LAUNCH_MS), easing: 'cubic-bezier(0.5, 0, 0.9, 0.5)' },
    { transform: `translateY(${up}) scale(0.94, 1.1)`, offset: 1 },
  ], { duration: SQUAT_MS + LAUNCH_MS, delay: FINISH_MS, fill: 'forwards' }).finished.then(gone, gone);
  return new Promise((resolve) => setTimeout(resolve, FINISH_MS + SQUAT_MS));
}

/**
 * Full, then gone. Resolves when whatever comes next may start: at once for the bar, and for the
 * taxi once it has left the ground, so the startup screen's car does not fall in beside it.
 */
export function hideLoadBar() {
  if (!root) return Promise.resolve();
  if (car) {
    const leaving = launchTaxi();
    root = null; car = null; clip = null; painted = null; motions = []; caption = null;
    return leaving;
  }
  const el = root;
  moveTo(1, 120);
  // From wherever the fade-in had got to, so a load quicker than `SHOW_DELAY` never flashes it.
  const shown = Number(getComputedStyle(el).opacity);
  el.animate([{ opacity: shown }, { opacity: 0 }], { duration: FADE_MS, delay: 120, fill: 'forwards' })
    .finished.then(() => el.remove(), () => el.remove());
  root = null;
  fill = null;
  motion = null;
  caption = null;
  return Promise.resolve();
}
