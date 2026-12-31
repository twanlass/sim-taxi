/**
 * The title's backdrop, traced for the native port (docs/native.md, §7 The shell): the camera's slow
 * slide behind the menu, Play easing from wherever the slide is onto the depot door, and the
 * backstory's flight to the garage. The web's own `createTitleScreen` (game/titlescreen.js: `pan`,
 * `holding`, `play`, `reopen`), `createOpening` (game/opening.js) and `createCityCamera`
 * (game/camera.js), under main.js's glue written here line for line: `startBackstory`'s `atGarage`
 * (L8386), `onPlay` (L8448), `storyFrame` (L8515), the title's rungs at the top of the camera list
 * (L9782-9806) with the opening's below them, and `rerun({ toTitle: true })`'s camera half (L8935:
 * `stageOpening`, `titleFramed = false`, `storyCam = null`, `title.reopen()`).
 * `native/RocketRides/tools/titletrace` runs the same script through Game/TitleScreen.swift,
 * Game/TitleCam.swift and Game/Opening.swift.
 *
 *   node tools/titletrace.mjs --out native/RocketRides/build/title/title-web.jsonl
 *   node tools/titletrace.mjs --diff native/RocketRides/build/title/title-web.jsonl native/RocketRides/build/title/title-native.jsonl
 *
 * One continuous session at 1/60, as the game plays it: the traffic runs throughout (the parked
 * city), and each scenario after the first comes back to the title the way Quit does. The script:
 *
 *   slide     the title held 170 s (past a whole lap), then Play with no story at 170 s
 *   play5     back to the title, Play at 5 s
 *   play97    back to the title, Play at 97 s (past the far end of the slide, on its way back)
 *   story     back to the title, Play at 20 s with the backstory: the glide to the garage, 8 s of
 *             story, then its last tap
 *   still     the same under reduced motion (the story's shot cut to, not flown to), 12 s in, 2 s of story
 *
 * After each Play the trace runs until the opening's approach has handed over to the door and 30
 * frames more (the vignette proper is tools/openingtrace.mjs's). A line every 6 frames while the
 * title holds, every frame from Play on and for the first second of each title. The city is the
 * opening trace's (seed 296: Data/opening.json is baked from it).
 *
 * `--diff`: every number to 1e-9, strings and booleans exactly.
 */
import { NATIVE_CITY } from './nativecity.mjs';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : fallback;
};

if (process.argv.includes('--diff')) {
  const i = process.argv.indexOf('--diff');
  const read = (p) => readFileSync(p, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const a = read(process.argv[i + 1]);
  const b = read(process.argv[i + 2]);
  let worst = 0;
  let worstKey = null;
  let first = a.length !== b.length ? { lines: [a.length, b.length] } : null;
  const flat = (row, pre = '', out = {}) => {
    for (const [k, v] of Object.entries(row)) {
      if (v && typeof v === 'object') flat(v, `${pre}${k}.`, out);
      else out[`${pre}${k}`] = v;
    }
    return out;
  };
  for (let k = 0; k < Math.min(a.length, b.length); k++) {
    const ra = flat(a[k]);
    const rb = flat(b[k]);
    for (const key of new Set([...Object.keys(ra), ...Object.keys(rb)])) {
      const p = ra[key];
      const q = rb[key];
      if (typeof p === 'number' && typeof q === 'number') {
        const e = Math.abs(p - q);
        if (e > worst) { worst = e; worstKey = `${a[k].s}:${a[k].f}:${key}`; }
        if (e > 1e-9 && !first) first = { s: a[k].s, f: a[k].f, key, web: p, native: q };
      } else if (p !== q && !first) first = { s: a[k].s, f: a[k].f, key, web: p, native: q };
    }
  }
  console.log(JSON.stringify({ lines: Math.min(a.length, b.length), worst, worstKey, firstDivergence: first }));
  process.exit(first ? 1 : 0);
}

// --- A DOM just big enough for the title screen ---------------------------------------------------
function fakeEl() {
  const classes = new Set();
  const el = {
    hidden: false, textContent: '', dataset: {}, attrs: {}, children: [], type: '',
    style: { setProperty(k, v) { this[k] = v; }, removeProperty(k) { delete this[k]; } },
    classList: {
      add: (...c) => c.forEach((x) => classes.add(x)),
      remove: (...c) => c.forEach((x) => classes.delete(x)),
      toggle: (c, on = !classes.has(c)) => { if (on) classes.add(c); else classes.delete(c); return on; },
      contains: (c) => classes.has(c),
    },
    setAttribute(k, v) { el.attrs[k] = v; },
    getAttribute: (k) => el.attrs[k] ?? null,
    removeAttribute(k) { delete el.attrs[k]; },
    appendChild(c) { el.children.push(c); return c; },
    append(...c) { for (const x of c) el.appendChild(x); },
    prepend(...c) { el.children.unshift(...c); },
    replaceChildren(...c) { el.children.length = 0; el.append(...c); },
    remove() {},
    addEventListener() {}, removeEventListener() {}, focus() {},
    querySelector: () => fakeEl(), querySelectorAll: () => [],
    getContext: () => null,
    getBoundingClientRect: () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }),
    animate() { return { cancel() {}, onfinish: null }; },
    getAnimations: () => [],
  };
  return el;
}
const VW = 874;
const VH = 402;
globalThis.document = {
  getElementById: () => null, createElement: () => fakeEl(), createElementNS: () => fakeEl(),
  querySelector: () => null, documentElement: fakeEl(), body: fakeEl(),
};
globalThis.window = {
  location: { search: '' }, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false }),
  innerWidth: VW, innerHeight: VH, devicePixelRatio: 1,
};
globalThis.requestAnimationFrame = () => 0;
globalThis.getComputedStyle = () => ({ getPropertyValue: () => '' });

const THREE = await import('three');
const { makeRng } = await import('../src/util/rng.js');
const { createLayout } = await import('../src/city/layout.js');
const { planTrades } = await import('../src/city/blockswaps.js');
const { createGarage } = await import('../src/city/garage.js');
const { createTraffic, TRUCK_CHANCE, CLASSIC_CHANCE } = await import('../src/sim/traffic.js');
const { createCityCamera, PLAY_ZOOM, RIGHT } = await import('../src/game/camera.js');
const { createOpening } = await import('../src/game/opening.js');
const { createTitleScreen } = await import('../src/game/titlescreen.js');
const { createSettings } = await import('../src/game/settings.js');

const seed = Number(arg('seed', NATIVE_CITY));
const run = Number(arg('run', String(seed)));
const out = arg('out', 'title-web.jsonl');

const lines = [];
const emit = (o) => lines.push(JSON.stringify(o));

const layout = planTrades(createLayout(makeRng(seed)), seed);
const scene = new THREE.Scene();
const garage = createGarage(layout.garageBlock, makeRng(seed + 99), {
  sign: 'cutout', trim: true, flames: true, driveway: 'paved', exitLamp: true,
});
const dt = 1 / 60;
const aspect = () => VW / VH;
const traffic = createTraffic(makeRng(run + 44), scene, 24, 24, TRUCK_CHANCE, 1, CLASSIC_CHANCE);
const taxi = traffic.taxi;
const controller = createCityCamera(aspect(), { zoom: PLAY_ZOOM, target: [0, 0] });

// main.js L11109 `stageOpening`, as the opening trace builds it.
let opening = null;
const stageOpening = () => {
  opening = createOpening({
    site: garage.site, setDoor: garage.setDoor, taxi, taxiGroup: traffic.taxiGroup, cars: traffic.cars, controller, aspect,
    playZoom: PLAY_ZOOM, restFraming: () => ({ x: taxi.x, z: taxi.z }),
    isBlocked: () => title.holding(),
  });
};

// --- main.js's glue -------------------------------------------------------------------------------
let reduced = false;           // the scenario's `prefers-reduced-motion`
let storyDone = null;          // the backstory's `done`, kept for the script's last tap
let wantStory = false;         // the script's `wantsBackstory`
let storyCam = null;
const STORY_ZOOM = 24;
const STORY_DRIFT = 0.35;
const STORY_FROM = -3;
const STORY_TRAVEL = 7;
const STORY_GLIDE = 3.5;
function storyFrame(dt) {
  storyCam.t += dt;
  const door = opening.doorAt();
  const across = STORY_FROM + STORY_TRAVEL * (1 - Math.exp(-storyCam.t * STORY_DRIFT / STORY_TRAVEL));
  return { x: door.x + RIGHT.x * across, z: door.z + RIGHT.z * across, zoom: STORY_ZOOM };
}
let titleFramed = false;
function startBackstory(screen, done) {
  storyDone = done;
  const glide = !reduced;
  const atGarage = () => {
    const { target, zoom } = controller.state;
    storyCam = { t: 0, glide, from: { x: target.x, z: target.z, zoom } };
  };
  if (opening) atGarage();
}
const title = createTitleScreen(fakeEl(), {
  sound: { isOn: () => true, set() {} },
  settings: createSettings({ storage: null }),
  beforePlay: (done) => {
    if (!wantStory) return false;
    startBackstory(null, done);
    return true;
  },
  onPlay: () => {
    if (storyCam) { storyCam = null; return; }
  },
});
stageOpening();

function cameraList() {
  if (title?.holding() && storyCam && opening) {
    const p = storyFrame(dt);
    const u = storyCam.glide ? Math.min(storyCam.t / STORY_GLIDE, 1) : 1;
    if (u < 1) {
      const pan = title.pan(dt);
      const { from } = storyCam;
      const k = 1 - Math.exp(-dt * 0.8);
      from.x += (pan.x - from.x) * k;
      from.z += (pan.z - from.z) * k;
      from.zoom += (pan.zoom - from.zoom) * k;
      const w = u * u * u * (u * (u * 6 - 15) + 10);
      p.x = from.x + (p.x - from.x) * w;
      p.z = from.z + (p.z - from.z) * w;
      p.zoom = from.zoom + (p.zoom - from.zoom) * w;
    }
    controller.cutTo(p.x, p.z, p.zoom, 0, aspect());
  } else if (title?.holding()) {
    const p = title.pan(dt);
    if (titleFramed) controller.focusOn(p.x, p.z, p.zoom, dt, aspect(), 0.8);
    else { controller.cutTo(p.x, p.z, p.zoom, 0, aspect()); titleFramed = true; }
  } else if (opening?.holdsCamera()) {
    opening.frameCamera(dt);
  } else {
    controller.followXZ(taxi.x, taxi.z, dt, 3.2, aspect());
  }
}

// --- The script -----------------------------------------------------------------------------------
let f = 0;
let name = '';
function step(force) {
  opening.update(dt);
  traffic.update(dt);
  cameraList();
  f += 1;
  if (!force && f % 6 !== 0) return;
  const s = controller.state;
  const p = controller.camera.position;
  emit({ s: name, f, holding: title.holding(), story: Boolean(storyCam), phase: opening.phase(), clock: title.clock(),
    cam: { x: s.target.x, z: s.target.z, zoom: s.zoom }, pos: { x: p.x, y: p.y, z: p.z } });
}
function toTitle() {
  stageOpening();
  titleFramed = false;
  storyCam = null;
  title.reopen();
}
function titleFor(seconds) {
  for (let n = Math.round(seconds * 60); n > 0; n--) step(f < 60);
}
function easeToDoor() {
  let after = 0;
  for (let n = 0; n < 60 * 20 && after < 30; n++) {
    step(true);
    if (opening.phase() !== 'approach' && opening.phase() !== 'wait') after += 1;
  }
}
const SCRIPT = [
  { name: 'slide', at: 170 },
  { name: 'play5', at: 5 },
  { name: 'play97', at: 97 },
  { name: 'story', at: 20, story: 8 },
  { name: 'still', at: 12, story: 2, reduced: true },
];
for (const sc of SCRIPT) {
  if (sc.name !== 'slide') toTitle();
  name = sc.name;
  f = 0;
  reduced = Boolean(sc.reduced);
  wantStory = sc.story !== undefined;
  titleFor(sc.at);
  title.play();
  if (wantStory) {
    for (let n = Math.round(sc.story * 60); n > 0; n--) step(true);
    storyDone();
  }
  easeToDoor();
}

mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, `${lines.join('\n')}\n`);
console.log(`${lines.length} lines -> ${out}`);
