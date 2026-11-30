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
 * Shown on every load that boots behind black (the startup screen's and a `?rerun=classic` Play
 * again's reload alike), never in shot mode or the marketing site's frame. It fades in after `SHOW_DELAY` so a
 * quick warm load never flashes it. `?loader=classic` is the load as it was: no bar, and the warm-up
 * in one frame.
 */
import { PALETTE } from '../palette.js';
import { startPopcorn, followTip, pop, stopPopcorn } from './popcorn.js';
import { SPRITES } from './popcornsprites.js';

// Guarded so tools/check.mjs can import it in node, where there is no page to put a bar on.
const params = new URLSearchParams(typeof window === 'undefined' ? '' : window.location.search);
export const LOADER = params.get('loader') !== 'classic';
const WANTED = typeof window !== 'undefined' && LOADER && !params.has('shot') && !params.has('backdrop');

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

const scale = (f) => `scaleX(${Math.max(0.0001, f)})`;

/**
 * The caption under the bar: what the load is "doing", in the game's voice (Tyler, 2026-11-09). Set
 * in the run-end screen's hint style — white, semi-opaque, breathing — and the breathe is an opacity
 * animation, so like the creep it keeps going while the page is frozen. Each line is real in the
 * sense that matters: it changes when the stage does, and during the warm-up it names something in
 * the slice actually being drawn (`SLICE_LINES`, keyed by the scene child's name, first match wins),
 * falling back to `SPARE_LINES` in order for a slice with nothing nameable in it.
 *
 * Each line also names the model that pops out of the bar's tip when it goes up (game/popcorn.js,
 * one of `SPRITES` in game/popcornsprites.js) — the thing the line is about where there is a model
 * of it, and something from the same street where there is not (no sprite of a pigeon, so feeding
 * them throws a burger). A model already thrown this load is swapped for the next one not yet seen.
 */
const CITY_LINE = ['Paving the streets…', 'truck'];
const LINK_LINE = ['Mixing the paint…', 'convertible'];
const SLICE_LINES = [
  ['buildings', 'Putting up the buildings…', 'tower'],
  ['river', 'Filling the river…', 'tug'],
  ['ground', 'Pouring the sidewalks…', 'rider'],
  ['hoopers', 'Pumping up the basketballs…', 'rider'],
  ['skaters', 'Waxing the skatepark…', 'rider'],
  ['taxi', 'Fuelling the taxi…', 'taxi'],
  ['tube-man', 'Inflating the tube man…', 'tree'],
  ['ltrain', 'Running the L train…', 'ltrain'],
  ['cars', 'Starting the traffic…', 'car'],
  ['garbage-truck', 'Waking the garbage truck…', 'garbage'],
  ['robotaxi', 'Charging the rolling toasters…', 'robotaxi'],
  ['drawbridge', 'Oiling the drawbridge…', 'barge-cargo'],
  ['boats', 'Launching the boats…', 'tug'],
  ['birds', 'Feeding the pigeons…', 'food'],
  ['fire-engine', 'Polishing the fire engine…', 'firetruck'],
  ['race-rival', 'Tuning the street racers…', 'racer'],
  ['garbage', 'Taking out the trash…', 'barge'],
];
const SPARE_LINES = [
  ['Hiding the cops…', 'police'], ['Grilling the Dub Burgers…', 'food'],
  ['Checking the mirrors…', 'westfalia'], ['Warming up the engine…', 'plane'],
];
const used = new Set();
let spare = 0;

function sliceLine(children) {
  const names = new Set(children.map((c) => c.name));
  for (const [name, line, sprite] of SLICE_LINES) {
    if (names.has(name) && !used.has(line)) { used.add(line); return [line, sprite]; }
  }
  return SPARE_LINES[spare++ % SPARE_LINES.length];
}

/** A slice can block for seconds on a cold launch (one took 4.7 s headless), so each line queues a
 * couple more pops behind its own, `FOLLOW_MS` apart, which the next line calls off if they have
 * not gone. A warm launch's steps come quicker than that, and only the line's own pop is seen. */
const FOLLOW_MS = 1500;
const FOLLOWS = 2;
let followers = [];

const thrown = new Set();
/** First in line for a follower, so every load that runs long enough to throw any throws these: the
 * Dub Burger and the donut (Tyler, 2026-11-30). Most lines have a model of their own, and these two
 * otherwise only came up on a spare line or by chance. */
const FAVOURITES = ['food', 'donut-order'];

/** `sprite` unless it has been thrown this load (or is null, for a follower): then a favourite not
 * yet thrown, else any not yet thrown, and once all have been, any. */
function fresh(sprite) {
  if (sprite && !thrown.has(sprite)) return sprite;
  const favourite = FAVOURITES.find((s) => !thrown.has(s));
  if (favourite) return favourite;
  const left = SPRITES.filter((s) => !thrown.has(s));
  const pool = left.length ? left : SPRITES;
  return pool[Math.floor(Math.random() * pool.length)];
}

function say([line, sprite]) {
  if (!caption || caption.textContent === line) return;
  caption.textContent = line;
  followers.forEach((cancel) => cancel());
  // A follower called off was never seen, so its model goes back in the queue for the next one.
  const throwOne = (s, delay) => {
    const id = fresh(s);
    thrown.add(id);
    const cancel = pop(id, delay);
    return () => { if (cancel()) thrown.delete(id); };
  };
  throwOne(sprite, 0);
  followers = Array.from({ length: FOLLOWS }, (_, n) => throwOne(null, FOLLOW_MS * (n + 1)));
}

/** Builds the bar and starts the creep. Call before anything blocks, and let a frame present. */
export function showLoadBar() {
  if (!WANTED || root) return;
  // Under the word (dead centre, splash.js) with room for the logo's extrusion. Above the startup
  // screen, which is z-index 100.
  root = document.createElement('div');
  root.id = 'load-bar';
  Object.assign(root.style, {
    position: 'fixed',
    left: '0',
    right: '0',
    top: '64vh',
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
  root.append(track, caption);
  document.body.appendChild(root);
  startPopcorn(track, SHOW_DELAY);
  say(CITY_LINE);
  root.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, delay: SHOW_DELAY, fill: 'forwards' });
  caption.animate([{ opacity: 0.62 }, { opacity: 0.32 }, { opacity: 0.62 }], {
    duration: 2400, iterations: Infinity, easing: 'ease-in-out',
  });
  const creep = 'cubic-bezier(0.15, 0.6, 0.35, 1)';
  motion = fill.animate([{ transform: scale(0.02) }, { transform: scale(CITY_SHARE * 0.95) }], {
    duration: CREEP_MS, easing: creep, fill: 'forwards',
  });
  followTip(0.02, CITY_SHARE * 0.95, CREEP_MS, creep);
}

function current() {
  if (!fill) return 0;
  const m = new DOMMatrixReadOnly(getComputedStyle(fill).transform);
  return m.a;
}

function moveTo(f, ms, floor = 0) {
  if (!fill) return;
  // Never backwards: the creep can be ahead of a slow first slice's start.
  const from = Math.max(current(), floor);
  motion?.cancel();
  fill.style.transform = scale(from);
  motion = fill.animate([{ transform: scale(from) }, { transform: scale(Math.max(from, f)) }], {
    duration: ms, easing: 'ease-out', fill: 'forwards',
  });
  followTip(from, Math.max(from, f), ms, 'ease-out');
}

/**
 * The warm-up's progress, `from` → `to` in [0, 1] of its own share, said *before* a slice that
 * blocks — and a frame before it, so the step and the caption are presented — and the step plays out
 * on the compositor while the slice draws. `children` are the slice's scene children, for its line.
 */
export function warmStep(from, to, children = []) {
  if (!fill) return;
  say(sliceLine(children));
  const at = (x) => LINK_SHARE + (1 - LINK_SHARE) * x;
  // The city is built by the first step: if the creep was behind, it starts from the true point.
  moveTo(at(to), STEP_MS, at(from));
}

/** The shader links' progress in [0, 1], polled a frame at a time while the page is free. */
export function compileProgress(f) {
  if (!fill) return;
  say(LINK_LINE);
  moveTo(CITY_SHARE + (LINK_SHARE - CITY_SHARE) * f, 200, CITY_SHARE);
}

/** Full, then gone. */
export function hideLoadBar() {
  if (!root) return;
  const el = root;
  moveTo(1, 120);
  followers.forEach((cancel) => cancel());
  followers = [];
  stopPopcorn();
  // From wherever the fade-in had got to, so a load quicker than `SHOW_DELAY` never flashes it.
  const shown = Number(getComputedStyle(el).opacity);
  el.animate([{ opacity: shown }, { opacity: 0 }], { duration: FADE_MS, delay: 120, fill: 'forwards' })
    .finished.then(() => el.remove(), () => el.remove());
  root = null;
  fill = null;
  motion = null;
  caption = null;
}
