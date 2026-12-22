/**
 * The map in the hand, traced for the native port (docs/native.md, "The map in the hand"): the
 * web's own `attachDragPan` and `createCityCamera` (game/camera.js), `createBoost` (game/boost.js)
 * and `popHighlight` (game/selectpop.js), under main.js's glue round them, written here line for
 * line as main.js has it: `releaseCameraToPlayer` (L2483), the camera's idle return and its canvas
 * listeners (L5265-5299), `panToTaxi` (L5129), `lookAtMark` (L5317), `lookAtTalker` (L5340),
 * `rideHomeAfterPick` (L5359), the pick's tap test (game/pick.js, its pointerup path), the frame's
 * camera list from `updateCameraReturn` down (L9758-9847) with the Loco punch (L9864), and the
 * taxi's flash (L10230). Scripted fingers go into a stand-in canvas as pointer events, in the order
 * main.js registers its listeners: the drag pan (L2495), the picker (L4909), the camera return
 * (L5279). `native/RocketRides/tools/pantrace` runs the same scripts through Game/MapPan.swift.
 *
 *   node tools/pantrace.mjs --write-scripts        # the scenarios below -> tools/pantrace/scripts.json
 *   node tools/pantrace.mjs --out web.jsonl        # every scenario, one line a frame
 *   node tools/pantrace.mjs --diff web.jsonl native.jsonl
 *
 * The taxi is a kinematic stand-in (a speed and a turn rate per step), the same arithmetic on both
 * sides: what is traced is what the camera does with it, not the driving (tools/freetrace.mjs).
 * The rungs above Loco's follow (the title, the vignette, the ending, the story's shots) and the
 * tutorial's are left out on both sides: nothing in these scripts claims them.
 */
import './nativecity.mjs';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { createCityCamera, attachDragPan, PLAY_ZOOM, PHONE_PX_PER_UNIT, QUARTER_VIEW, LOCO_PUNCH_HOLD } from '../src/game/camera.js';
import { createBoost, BOOST_DURATION } from '../src/game/boost.js';
import { popHighlight, POP_TIME } from '../src/game/selectpop.js';
import { boostCruise } from '../src/sim/traffic.js';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : fallback;
};
const has = (name) => process.argv.includes(`--${name}`);
const SCRIPTS = arg('scripts', 'native/RocketRides/tools/pantrace/scripts.json');

// --- The diff ------------------------------------------------------------------------------------

if (has('diff')) {
  const i = process.argv.indexOf('--diff');
  const read = (p) => readFileSync(p, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const a = read(process.argv[i + 1]);
  const b = read(process.argv[i + 2]);
  let worst = 0;
  let worstKey = null;
  let first = a.length !== b.length ? { lines: [a.length, b.length] } : null;
  for (let k = 0; k < Math.min(a.length, b.length); k++) {
    // Arrays (the taxi's place) compared element by element, as numbers.
    const flat = (row) => Object.fromEntries(Object.entries(row).flatMap(([key, v]) => (Array.isArray(v)
      ? v.map((x, n) => [`${key}[${n}]`, x]) : [[key, v]])));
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

// --- The scenarios -------------------------------------------------------------------------------
//
// A step at time `t` (s) does any of: `v`/`turn` (the stand-in taxi's speed, u/s, and turn rate,
// rad/s), `pedal` ('gas' or null), `carry`/`staged`/`crashed`/`gameOver` (flags), `down`/`move`/`up`
// (a finger: `[id, x, y]` in px on an 852x393 phone, `primary` false for a second touch),
// `glide` (`[x, y, steps, id]`: a move from the last point in `steps` frames), `pick` (the `up` on
// this step lands on a waiting rider: a tap picks it), `arrow` (an edge arrow tapped: `[x, z]`),
// `talker` (a "…" tag tapped: `[x, z, upFor]`), `reset` (the run's reset).

const W = 852;
const H = 393;
const C = [W / 2, H / 2];
const source = {
  // Loco held: a drag takes the camera but Loco's follow overrides it; a fresh press hands it back.
  // Off the gas: a drag holds, the map left alone rides home after 1.5s and the car flashes.
  drag: {
    seconds: 16,
    start: { x: -40, z: 10, yaw: 0 },
    steps: [
      { t: 0, v: 18, turn: 0, pedal: 'gas' },
      { t: 1, down: [1, ...C] },
      { t: 1.02, glide: [C[0] - 90, C[1] + 40, 20, 1] },
      { t: 1.5, up: [1, C[0] - 90, C[1] + 40] },
      { t: 2.2, pedal: null },
      { t: 2.6, pedal: 'gas', turn: 0.3 },
      { t: 3.5, pedal: null, v: 9, turn: 0 },
      { t: 5, down: [2, 300, 200] },
      { t: 5.02, glide: [420, 120, 30, 2] },
      { t: 5.6, glide: [500, 160, 12, 2] },
      { t: 6, up: [2, 500, 160] },
      // A finger resting on the map holds the return for as long as it is down.
      { t: 6.5, down: [3, 600, 300] },
      { t: 9, up: [3, 600, 300] },
      // A drag of 6px never pans (the slop), and lifts as a tap.
      { t: 13, down: [4, 200, 200] },
      { t: 13.02, move: [4, 203, 205] },
      { t: 13.1, up: [4, 203, 205] },
      { t: 13.5, turn: -0.4 },
    ],
  },
  // A thumb on the stick first: the map finger is a second touch and never pans.
  second: {
    seconds: 8,
    start: { x: 20, z: -30, yaw: 1.2 },
    steps: [
      { t: 0, v: 12, turn: 0.1 },
      { t: 1, down: [1, 100, 330], primary: true },
      { t: 1.5, down: [2, 500, 150], primary: false },
      { t: 1.52, glide: [600, 80, 20, 2] },
      { t: 2.2, up: [2, 600, 80] },
      // The release of any pointer ends the primary's drag (`release` does not check which).
      { t: 3, glide: [160, 300, 10, 1] },
      { t: 3.4, up: [1, 160, 300] },
      { t: 4, down: [5, 400, 200] },
      { t: 4.02, glide: [300, 300, 15, 5] },
      { t: 4.4, up: [5, 300, 300] },
    ],
  },
  // An edge arrow's look-out, the rider picked there, the peek and the ride home; another left
  // alone, which the idle return brings back; a drag mid-ride, which drops the ride and the flash.
  arrow: {
    seconds: 18,
    start: { x: 0, z: 0, yaw: -0.5 },
    steps: [
      { t: 0, v: 10, turn: 0.15 },
      { t: 1, arrow: [-45, 50] },
      { t: 2, down: [1, 420, 200] },
      { t: 2.05, up: [1, 422, 201], pick: true },
      { t: 6, arrow: [50, -60] },
      { t: 10, down: [2, 420, 200] },
      { t: 10.1, up: [2, 421, 200], pick: true },
      { t: 10.5, down: [3, 420, 200] },
      { t: 10.52, glide: [300, 260, 10, 3] },
      { t: 10.8, up: [3, 300, 260], pick: true },
      { t: 14, pedal: 'gas', v: 20 },
    ],
  },
  // A talker's tag: the camera holds on it while the tag is up, then the idle return; a touch ends
  // the hold at once.
  talker: {
    seconds: 16,
    start: { x: 30, z: 30, yaw: 2 },
    steps: [
      { t: 0, v: 8, turn: -0.2 },
      { t: 1, talker: [-30, -40, 4] },
      { t: 8, talker: [40, -20, 100] },
      { t: 10, down: [1, 200, 200] },
      { t: 10.05, up: [1, 200, 200] },
    ],
  },
  // Off free driving (a scripted route's hold): the Loco punch, the momentum chase on a drift's
  // carry, the opening follow under a drag, the run over, the reset.
  staged: {
    seconds: 14,
    start: { x: -10, z: 40, yaw: 3 },
    steps: [
      { t: 0, v: 14, turn: 0.2, staged: true, pedal: 'gas' },
      { t: 2, pedal: null },
      { t: 3, carry: true },
      { t: 3.2, down: [1, 400, 200] },
      { t: 3.22, glide: [250, 250, 12, 1] },
      { t: 3.6, up: [1, 250, 250] },
      { t: 4, carry: false },
      { t: 5, staged: false },
      { t: 7, crashed: true, v: 0 },
      { t: 8, crashed: false, v: 10, gameOver: true },
      { t: 9, down: [2, 400, 200] },
      { t: 9.02, glide: [500, 100, 10, 2] },
      { t: 9.3, up: [2, 500, 100] },
      { t: 11, reset: true, gameOver: false, pedal: 'gas' },
    ],
  },
};

function compile() {
  const out = [];
  for (const [name, src] of Object.entries(source)) {
    const steps = [];
    let at = {};
    for (const s of src.steps) {
      const f = Math.round(s.t * 60);
      const o = { f };
      for (const k of ['v', 'turn', 'pedal', 'carry', 'staged', 'crashed', 'gameOver', 'reset', 'arrow', 'talker', 'pick']) {
        if (k in s) o[k] = s[k];
      }
      const ptr = (kind, [id, x, y]) => {
        steps.push({ ...o, [kind]: { id, x, y, primary: s.primary ?? true } });
        at[id] = [x, y];
      };
      if (s.down) { ptr('down', s.down); continue; }
      if (s.move) { ptr('move', s.move); continue; }
      if (s.up) { ptr('up', s.up); continue; }
      if (s.glide) {
        const [x, y, n, id] = s.glide;
        const [x0, y0] = at[id];
        if (Object.keys(o).length > 1) steps.push(o);
        for (let k = 1; k <= n; k++) {
          steps.push({ f: f + k - 1, move: { id, x: x0 + ((x - x0) * k) / n, y: y0 + ((y - y0) * k) / n, primary: true } });
        }
        at[id] = [x, y];
        continue;
      }
      steps.push(o);
    }
    // A finger's moves keep its own primacy.
    const primacy = {};
    for (const s of steps) {
      if (s.down) primacy[s.down.id] = s.down.primary;
      if (s.move) s.move.primary = primacy[s.move.id] ?? true;
    }
    steps.sort((a, b) => a.f - b.f);
    out.push({ name, seconds: src.seconds, start: src.start, steps });
  }
  return out;
}

if (has('write-scripts')) {
  mkdirSync(dirname(SCRIPTS), { recursive: true });
  writeFileSync(SCRIPTS, `${JSON.stringify(compile(), null, 1)}\n`);
  console.log(`wrote ${SCRIPTS}`);
  process.exit(0);
}

// --- The run -------------------------------------------------------------------------------------

// setTimeout as the page's task queue: run once each dispatched event is done, which is when the
// browser would get to it (the drag pan's `clearPanned`, L754).
let timers = [];
let nextTimer = 1;
globalThis.setTimeout = (fn) => { const id = nextTimer++; timers.push({ id, fn }); return id; };
globalThis.clearTimeout = (id) => { timers = timers.filter((t) => t.id !== id); };
const flush = () => { const run = timers; timers = []; for (const t of run) t.fn(); };

const scripts = JSON.parse(readFileSync(SCRIPTS, 'utf8'));
const lines = [];
const DT = 1 / 60;
const aspectRatio = W / H;
const aspect = () => aspectRatio;
const landscapeFit = H / (2 * PLAY_ZOOM * PHONE_PX_PER_UNIT);
const START_FOLLOW_SMOOTHING = 1.5;
const BOOST_FOLLOW_SMOOTHING = 3.2;
const CAMERA_RETURN_IDLE = 1.5;
const TIP_LOOK_MAX = 8;

for (const script of scripts) {
  // The app's camera: the landscape fit at the quarter view's settled zoom.
  const controller = createCityCamera(aspectRatio, { zoom: PLAY_ZOOM, target: [0, 0], fit: () => landscapeFit * (1 / QUARTER_VIEW.zoom) });
  const taxi = { x: script.start.x, z: script.start.z, yaw: script.start.yaw, v: 0 };
  controller.cutTo(taxi.x, taxi.z, PLAY_ZOOM, 0, aspectRatio);
  const boost = createBoost();
  const isNarrow = () => true;
  const flags = { turn: 0, carry: false, staged: false, crashed: false, gameOver: false, pedal: null };
  const canvas = new EventTarget();
  canvas.clientHeight = H;
  canvas.setPointerCapture = () => {};

  let cameraTakenOver = false;
  let wasBoosting = false;
  let locoPunched = false;
  let taxiFlashAge = null;
  let taxiHighlight = 0;
  const flashTaxi = () => { taxiFlashAge = 0; };
  const releaseCameraToPlayer = () => { cameraTakenOver = true; };
  const pan = attachDragPan(controller, canvas, aspect, () => isNarrow(), releaseCameraToPlayer);

  // game/pick.js, the pointerup path: the primary finger, lifted within TAP_SLOP, not a drag.
  let press = null;
  let picked = null;
  canvas.addEventListener('pointerdown', (e) => { press = e.isPrimary ? { id: e.pointerId, x: e.clientX, y: e.clientY } : null; });
  canvas.addEventListener('pointerup', (e) => {
    const from = press;
    press = null;
    if (!from || e.pointerId !== from.id) return;
    if (Math.hypot(e.clientX - from.x, e.clientY - from.y) > 8) return;
    if (pan.didPan()) return;
    picked?.();
  });

  let cameraIdle = 0;
  let fingersOnMap = 0;
  let tipLook = null;
  let arrowLookOut = false;
  canvas.addEventListener('pointerdown', () => { fingersOnMap++; cameraIdle = 0; tipLook = null; });
  const lift = () => { fingersOnMap = Math.max(0, fingersOnMap - 1); cameraIdle = 0; };
  canvas.addEventListener('pointerup', lift);
  canvas.addEventListener('pointercancel', lift);
  canvas.addEventListener('pointermove', () => { if (fingersOnMap > 0) cameraIdle = 0; });

  function panToTaxi() {
    arrowLookOut = false;
    controller.chaseTo(() => taxi, () => {
      cameraTakenOver = false;
      flashTaxi();
    });
  }
  function updateCameraReturn(dt) {
    if (tipLook) {
      tipLook.left -= dt;
      if (tipLook.left <= 0 || !tipLook.stillUp()) tipLook = null;
    }
    const waiting = cameraTakenOver && isNarrow() && fingersOnMap === 0 && !tipLook
      && !flags.gameOver && !controller.isGliding();
    if (!waiting) { cameraIdle = 0; return; }
    cameraIdle += dt;
    if (cameraIdle < CAMERA_RETURN_IDLE) return;
    cameraIdle = 0;
    panToTaxi();
  }
  function lookAtMark(x, z) {
    releaseCameraToPlayer();
    controller.glideTo(x, z);
    arrowLookOut = true;
  }
  function lookAtTalker(at, stillUp) {
    if (!isNarrow() || flags.gameOver) return false;
    releaseCameraToPlayer();
    controller.glideTo(at.x, at.z);
    tipLook = { stillUp, left: TIP_LOOK_MAX };
    return true;
  }
  function rideHomeAfterPick() {
    if (!arrowLookOut) return;
    arrowLookOut = false;
    if (!isNarrow()) return;
    const t = controller.state.target;
    controller.peekAt(t.x, t.z, () => taxi, () => {
      cameraTakenOver = false;
      flashTaxi();
    });
  }
  const followAim = (car) => ({ x: Math.cos(car.yaw), z: -Math.sin(car.yaw), gain: Math.min(car.v / boostCruise(), 1), speed: car.v });

  const pointer = (type, p) => {
    const e = new Event(type);
    Object.assign(e, { pointerId: p.id, clientX: p.x, clientY: p.y, isPrimary: p.primary });
    canvas.dispatchEvent(e);
    flush();
  };

  const frames = Math.round(script.seconds * 60);
  let k = 0;
  let talkerUntil = -1;
  for (let f = 0; f < frames; f++) {
    for (; k < script.steps.length && script.steps[k].f === f; k++) {
      const s = script.steps[k];
      if ('v' in s) taxi.v = s.v;
      for (const key of ['turn', 'carry', 'staged', 'crashed', 'gameOver']) if (key in s) flags[key] = s[key];
      if ('pedal' in s && s.pedal !== flags.pedal) {
        if (flags.pedal === 'gas') boost.release();
        flags.pedal = s.pedal;
        if (s.pedal === 'gas') boost.press();
      }
      if (s.reset) {
        // L8906-8911, and the taxi's flash off (L8864).
        locoPunched = false; cameraTakenOver = false; wasBoosting = false; cameraIdle = 0;
        arrowLookOut = false; tipLook = null; taxiFlashAge = null; taxiHighlight = 0;
      }
      if (s.arrow) lookAtMark(s.arrow[0], s.arrow[1]);
      if (s.talker) {
        const until = f + Math.round(s.talker[2] * 60);
        talkerUntil = until;
        lookAtTalker({ x: s.talker[0], z: s.talker[1] }, () => fNow < talkerUntil);
      }
      picked = s.pick ? rideHomeAfterPick : null;
      if (s.down) pointer('pointerdown', s.down);
      if (s.move) pointer('pointermove', s.move);
      if (s.up) pointer('pointerup', s.up);
      picked = null;
    }
    var fNow = f;
    // The pedals, then the taxi (main.js L9306-9535, the parts the camera reads).
    boost.update(DT);
    boost.state.fuel = BOOST_DURATION;
    taxi.yaw += flags.turn * DT;
    taxi.x += Math.cos(taxi.yaw) * taxi.v * DT;
    taxi.z -= Math.sin(taxi.yaw) * taxi.v * DT;

    // L9758: the camera's list, from the idle return down.
    updateCameraReturn(DT);
    const boosting = boost.isActive();
    if (boosting && !wasBoosting) cameraTakenOver = false;
    wasBoosting = boosting;
    const momentum = boost.isEngaged() || flags.carry;
    const locoFollows = isNarrow();
    const freeActive = !flags.staged;
    const freeFollows = freeActive && Boolean(QUARTER_VIEW.follow) && !flags.crashed && !cameraTakenOver && !flags.gameOver;
    if (boosting && !flags.gameOver && locoFollows) {
      controller.followXZ(taxi.x, taxi.z, DT, BOOST_FOLLOW_SMOOTHING, aspectRatio, followAim(taxi));
    } else if (momentum && !cameraTakenOver && !flags.gameOver && locoFollows) {
      controller.followXZ(taxi.x, taxi.z, DT, BOOST_FOLLOW_SMOOTHING, aspectRatio, followAim(taxi));
    } else if (freeFollows) {
      const aim = followAim(taxi);
      controller.followXZ(taxi.x, taxi.z, DT, START_FOLLOW_SMOOTHING, aspectRatio, { ...aim, gain: aim.gain * QUARTER_VIEW.lead });
    } else if (!cameraTakenOver && !flags.gameOver && isNarrow()) {
      controller.followXZ(taxi.x, taxi.z, DT, START_FOLLOW_SMOOTHING, aspectRatio, followAim(taxi));
    } else {
      controller.updateGlide(DT, aspectRatio);
    }
    locoPunched = (boost.isActive() && boost.heldSeconds() >= LOCO_PUNCH_HOLD) || (locoPunched && boost.isEngaged());
    const punchAllowed = isNarrow() && !flags.gameOver && !freeActive;
    controller.punchZoom(locoPunched && punchAllowed, DT, aspectRatio);

    // L10230: the flash.
    if (taxiFlashAge !== null) {
      if (taxiFlashAge >= POP_TIME) {
        taxiHighlight = 0;
        taxiFlashAge = null;
      } else {
        taxiHighlight = popHighlight(taxiFlashAge);
        taxiFlashAge += DT;
      }
    }
    const t = controller.state.target;
    lines.push(JSON.stringify({
      s: script.name, f, x: t.x, z: t.z, zoom: controller.state.zoom, punch: controller.state.punch,
      taken: cameraTakenOver, idle: cameraIdle, fingers: fingersOnMap, gliding: controller.isGliding(),
      panned: pan.didPan(), flash: taxiHighlight, taxi: [taxi.x, taxi.z],
    }));
  }
}

const out = arg('out', null);
if (out) {
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, `${lines.join('\n')}\n`);
} else {
  process.stdout.write(`${lines.join('\n')}\n`);
}
