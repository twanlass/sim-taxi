/**
 * The Drive panel: live sliders for the free-driving model and its camera (Tyler, 2026-11-25:
 * "let's blow this up and add tools so that we can tune all this stuff in real time"). A tool, not a
 * game screen — styled with the ⚙️ panel's greys, and there whenever free driving is, with no
 * `?debug` needed, since tuning the feel *is* the work on this branch.
 *
 * **Nothing here owns a number.** Each slider writes straight into an object the simulation reads
 * every frame — `freeDrive.tune` (game/freedrive.js) and `QUARTER_VIEW`'s copy (game/camera.js) — so a
 * drag is felt on the next frame with no rebuild, and the defaults stay where they are documented.
 *
 * **What you change sticks, per device.** Moved values go to localStorage on release (a drag fires
 * `input` per pixel and `setItem` is synchronous) and are put back on the next load; Reset puts the
 * shipped numbers back. Copy puts every
 * value on the clipboard as JSON, which is the thing to paste back to Claude when a feel is right.
 *
 * **Steering is tuned per stick.** A thumb on glass and a PS4 pad's spring are not the same input
 * (Tyler, 2026-12-03: "joystick feels diff on mobile vs my ps4 controller"), so the Steering section
 * — its sliders, its three switches, and each stick's dead zone — keeps one profile for the touch
 * stick and one for a gamepad. Whichever stick last steered is the one driving the car and the one
 * the panel edits (`useInput`, from main.js's `stick`); the switch at the top of the section shows
 * which, and can flip it by hand. Everything else is shared.
 */
import { MPH_PER_UNIT } from '../sim/traffic.js';
import { slideOnset } from './freedrive.js';

const STORE_KEY = 'simTaxi.driveTune';

const deg = (r) => `${Math.round((r * 180) / Math.PI)}°`;
const mph = (v) => `${v.toFixed(1)} u/s · ${Math.round(v * MPH_PER_UNIT)} mph`;
const num = (digits, unit = '') => (v) => `${v.toFixed(digits)}${unit}`;

// [label, key, min, max, step, readout, hint, curve]. The ranges run well past anything shippable: the
// question a tuning slider answers is "what does *much* more feel like". `curve` (optional) bends the
// slider's travel: the value is `min + (max - min) * t^curve`, so above 1 the low end gets more of the
// track (Tyler, 2026-12-03, tuning on a phone with every value near the bottom: "zoom them in so I can
// adjust smaller values more easily"). At curve 3 the first third of the track covers 4% of the range.
// The city camera in free driving (`QUARTER_VIEW` in game/camera.js).
const QUARTER = [
  ['Zoom', 'zoom', 0.5, 3, 0.05, num(2, '×'), 'Over the game\'s play zoom — above 1 is closer'],
  ['Look ahead', 'lead', 0, 2, 0.05, num(2, '×'), 'How far the frame leads the taxi along its travel'],
];
const SPEED = [
  ['Top speed', 'loco', 2, 80, 0.1, mph, 'With Loco burning'],
  ['Gas top speed', 'gasTop', 2, 80, 0.1, mph, 'With the gas held and Loco off'],
  ['Gas accel', 'gasAccel', 0.5, 80, 0.5, num(1, ' u/s²'), 'Pulling away on the gas'],
  ['Loco accel', 'locoAccel', 0.5, 80, 0.5, num(1, ' u/s²'), 'Gas: Loco pulling up to top speed'],
  ['Creep', 'creep', 0, 12, 0.25, mph, 'Gas: the stick alone, off the gas (0 = none)'],
  ['Coast to stop', 'roll', 0, 40, 0.5, num(1, ' u/s²'), 'Gas: neither pedal down'],
  ['Brake', 'brake', 2, 120, 1, num(0, ' u/s²'), ''],
  ['Reverse speed', 'reverseSpeed', 0, 12, 0.25, mph, 'Hold the brake when stopped to back up (0 = no reverse)'],
  ['Reverse after', 'reverseDelay', 0, 1.5, 0.05, num(2, 's'), 'How long the brake is held at a stop before it backs up'],
  ['Cruise', 'cruise', 1, 40, 0.1, mph, 'Cruise mode: hands off the pedals'],
  ['Cruise accel', 'accel', 0.5, 60, 0.5, num(1, ' u/s²'), 'Cruise mode: up to cruise and to Loco'],
  ['Loco to cruise', 'coast', 0.5, 60, 0.5, num(1, ' u/s²'), 'Cruise mode: Loco released'],
];
const STEERING = [
  ['Sensitivity', 'relSpan', 0.05, 1.6, 0.01, deg, 'Heading a full push asks for, off the nose'],
  ['Response curve', 'steerCurve', 0.3, 3, 0.05, num(2), '>1 soft centre, <1 twitchy centre'],
  ['¾ tilt correction', 'stickCorrect', 0, 1, 0.05, num(2), '¾ view: 0 = streets on the stick diagonals, 1 = push read exactly as drawn'],
  ['Stiffness', 'turnGain', 0.5, 30, 0.5, num(1), 'How hard the nose chases the stick'],
  ['Swing inertia', 'yawLag', 0.002, 0.6, 0.002, num(3, 's'), 'Lag before a turn builds and dies', 3],
  ['Tightest turn', 'turnTight', 0.5, 12, 0.05, num(2, 'u'), 'Turning circle (radius) when slow — smaller is sharper', 2.5],
  ['Turn at top speed', 'turnTop', 2, 60, 0.05, num(2, 'u'), 'Turning circle (radius) flat out — smaller is sharper; widens with speed² between the two', 3],
  ['Street magnet', 'assistDeg', 0, 45, 1, num(0, '°'), 'Hands off, settle onto a street this close'],
  ['Magnet pull', 'settle', 0, 15, 0.5, num(1, '/s'), ''],
  ['Lane assist', 'laneAssist', 0, 1, 0.05, num(2), 'How strongly it holds you in the lane, steering or hands off (0 = off)'],
  ['Lane aim ahead', 'laneLook', 0.2, 3, 0.05, num(2, 's'), 'Aims at the lane centre this far ahead — shorter is snappier, longer is gentler'],
  ['Lane assist window', 'laneWindow', 5, 45, 1, num(0, '°'), 'Works within this of a street\'s direction, fading out at the edge'],
  ['Lane assist max', 'keepMax', 0, 30, 1, num(0, '°'), 'Most it can bend the heading'],
  ['Lane assist reach', 'keepReach', 1, 12, 0.5, num(1), 'How far off a lane it still pulls'],
];
const GRIP = [
  ['Tyre grip', 'latGrip', 3, 200, 1, num(0, ' u/s²'), 'Sideways grip before it slides'],
  ['Slide catch', 'slipCatch', 0, 40, 0.5, num(1, '/s'), 'Extra grip that grows with the slide, so a normal turn slides less far (drifts unaffected)', 2],
  ['Catch at speed', 'catchTop', 0, 2, 0.05, num(2, '×'), 'Share of Slide catch left at Loco top speed, scaling down from full at a standstill'],
  ['Drift grip', 'driftGrip', 1, 60, 0.5, num(1, ' u/s²'), 'Sideways grip while drifting — lower slides further'],
  ['Drift corner', 'iceTurn', 1, 5, 0.1, num(1, ' rad/s'), 'How fast a drift comes round the corner — lower slides wider'],
  ['Drift angle', 'iceAngle', 10, 80, 1, num(0, '°'), 'How far the tail hangs out while drifting'],
  ['Drift hold', 'driftHoldMin', 0, 1, 0.01, num(2, 's'), 'How long the brake must be held mid-turn to break into a drift — a shorter tap just brakes (0 = any press)'],
  ['Longest drift', 'driftHoldMax', 0, 6, 0.1, num(1, 's'), 'How long a drift may be held before it ends by itself and pays what it earned (0 = for ever)'],
  ['Handbrake grip', 'driftHoldGrip', 1, 60, 0.5, num(1, ' u/s²'), 'Sideways grip as a handbrake drift breaks away — lower slides further'],
  ['Grip comes back', 'driftGripRamp', 0, 2, 0.05, num(2, 's'), 'How long a handbrake drift takes to bite back to full grip — longer slides further'],
  ['Drift turn', 'driftTurn', 1, 3, 0.05, num(2, '×'), 'How much faster the nose swings while drifting'],
  ['Drift kick speed', 'kickPower', 0, 2, 0.05, num(2, '×'), 'How much faster than Loco a drift\'s exit kick throws you (1 = 1.2× Loco, 0 = Loco)'],
  ['Drift kick time', 'kickTime', 0, 2, 0.05, num(2, '×'), 'How long the kick holds its speed (1 = 0.6–0.9s by chain tier, up to 3× that on the chrome wheels)'],
  ['Drift from', 'driftMinV', 0, 30, 0.5, num(1, ' u/s'), 'Slowest speed a brake tap starts a drift at'],
  ['Turn scrub', 'turnScrub', 0, 40, 0.5, num(1, ' u/s²'), 'Speed a hard turn costs above cruise'],
];
const WALLS = [
  ['Slide keep', 'wallKeep', 0, 1, 0.01, num(2), 'Speed kept per second sliding along a wall — 1 is ice'],
  ['Wall deflect', 'wallTurn', 0, 30, 0.5, num(1, ' rad/s'), 'How fast a glancing wall swings the nose along it'],
  ['Body radius', 'bodyR', 0.4, 2.5, 0.05, num(2), 'The car is a circle this big against walls'],
  ['Corner pilot', 'pilot', 0, 1, 0.05, num(2), 'How much the turn is steered onto the street the stick asks for (0 = off)'],
  ['Corner nudge', 'cornerReach', 0, 3, 0.05, num(2), 'Most a clipped corner slides the car sideways past it (0 = snag)'],
  ['Corner rounding', 'wallSmooth', 0, 6, 0.1, num(1), 'How round the seams are (bridge mouths, coast corners)'],
  ['Kerb lift', 'kerbH', 0, 1.5, 0.05, num(2), 'Ride height off the road'],
];

// The quick set: what a phone opens on, for tuning the turn with a thumb mid-run — the two turning
// circles and the swing's lag, under the steering stick's dead zone. All three are also in the full
// Steering list below; the quick rows are the same keys.
const QUICK = [
  ['Slow turn', 'turnTight', 0.5, 12, 0.05, num(2, 'u'), 'Turning circle when slow — smaller turns sharper', 2.5],
  ['Fast turn', 'turnTop', 2, 60, 0.05, num(2, 'u'), 'Turning circle flat out — smaller turns sharper', 3],
  ['Smoothing', 'yawLag', 0.002, 0.6, 0.002, num(3, 's'), 'Lag before a turn builds and dies — more is smoother, less is twitchier', 3],
  // Tyre grip in normal turning (Tyler, 2026-12-12: "a little slippery / drifts too much in normal
  // turning"). Grip's readout is not its own number but what it buys: the speed a full turn starts
  // to slide at, on the circles above (`slideOnset`; filled in by `createDriveTune`, which has the
  // car). Catch is how far it slides once it does. Both are the car's, shared by both sticks.
  ['Grip', 'latGrip', 10, 150, 1, null, 'Sideways grip in a normal turn. Shows the speed a full turn starts to slide at', 1.4],
  ['Catch', 'slipCatch', 0, 40, 0.5, num(1, '/s'), 'How hard the tyres pull a slide back in — more slides less far. Drifts unaffected', 2],
  ['Fast catch', 'catchTop', 0, 2, 0.05, num(2, '×'), 'Share of Catch left at Loco top speed, scaling down from full at a standstill — under 1 slides more at speed'],
];
// ...and the assists, one row of chips under them, each lit while its assist is on (Tyler,
// 2026-12-03: "a toggle turn on / off driving assist features"). One row rather than a switch each
// because the quick set has to fit a phone held sideways: two switch rows put the second below the
// fold at 342px tall. Kept per stick, like the rest of the steering. [chip, key, hint].
const ASSISTS = [
  ['Lane', 'laneOn', 'Lane assist: holds you in the lane, steering or hands off (strength under More)'],
  ['Turn', 'turnDetent', 'Turn assist: catches the nose on the street a corner turns onto, so a turn stops square'],
  ['Pilot', 'pilot', 'Corner pilot: steers a turn onto the street the stick asks for (strength under More)'],
];

/**
 * Put `text` where a phone can paste it, and say where it went. The iOS app's page is served off
 * `simtaxi://`, which WebKit does not count as a secure context, so `navigator.clipboard` is not
 * there: the shell has a handler for it (`ClipboardBridge` in ios/SimTaxi/GameViewController.swift).
 * Then the clipboard, then the share sheet, then the console.
 */
async function copyOut(text) {
  const native = typeof window !== 'undefined' && window.webkit?.messageHandlers?.clipboard;
  if (native) {
    try { native.postMessage(text); return 'Copied'; } catch { /* an older shell */ }
  }
  try { await navigator.clipboard.writeText(text); return 'Copied'; } catch { /* not a secure context */ }
  try { await navigator.share({ text }); return 'Shared'; } catch { /* no share sheet, or dismissed */ }
  console.log(text);
  return 'In console';
}

// The keys each stick keeps its own copy of: the Steering section's rows and switches.
const PER_INPUT = [...STEERING.map((r) => r[1]), ...ASSISTS.map((r) => r[1]), 'turnSteer', 'invertSteer', 'magnetOnStick'];
const INPUTS = { touch: 'Touch stick', pad: 'Gamepad' };
// Each stick's dead zone (main.js `stickDead`), in that stick's own units.
const DEAD_ROWS = {
  touch: [
    ['Dead zone', 'touch', 0, 34, 0.5, num(1, ' px'), 'Touch stick: how far the thumb moves before it steers (not the Old stick)', 1.6],
    ['Throw', 'throw', 20, 90, 1, num(0, ' px'), 'Touch stick: thumb travel to the rim. Longer is steadier, shorter is quicker (not the Old stick)'],
  ],
  pad: [['Dead zone', 'pad', 0, 0.6, 0.005, num(3), 'Gamepad: how far the stick is pushed before it steers (0..1 of its throw)', 1.6]],
};
// Slider resolution: positions along the track, mapped through each row's curve.
const TRACK = 1000;
const pick = (obj, keys) => Object.fromEntries(keys.filter((k) => k in obj).map((k) => [k, obj[k]]));

function load() {
  try { return JSON.parse(localStorage.getItem(STORE_KEY)) || {}; } catch { return {}; }
}
function store(data) {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(data)); } catch { /* private mode */ }
}

/**
 * @param car        the live free-driving numbers (`freeDrive.tune`)
 * @param carDefault their shipped values (`FREE_TUNING`)
 * @param gameLoco   () => the game's own Loco top speed, for the slider while `loco` is unset
 * @param debugViz   `{ on: () => boolean, set: (on) => void }` — the steering overlay (game/drivedebug.js)
 * @param quarter    the live ¾-view camera numbers (`QUARTER_VIEW` shape)
 * @param quarterDefault their shipped values
 * @param dead       the live stick dead zones and the touch stick's throw, `{ touch, pad, throw }` (main.js `stickDead`)
 * @param deadDefault their shipped values
 * @param input      which stick is steering at boot, 'touch' or 'pad'
 * @param padDefault the pad's steering where it differs from `carDefault` (`PAD_STEER`)
 */
export function createDriveTune({ car, carDefault, gameLoco, debugViz,
  quarter, quarterDefault, dead = { touch: 0, pad: 0 }, deadDefault = dead, input = 'touch', padDefault = {} }) {
  // Put back what was saved, over the defaults the objects arrived with.
  const saved = load();
  for (const [k, v] of Object.entries(saved.car ?? {})) if (k in carDefault && Number.isFinite(v)) car[k] = v;
  for (const [k, v] of Object.entries(saved.quarter ?? {})) {
    if (k in quarterDefault && Number.isFinite(v)) quarter[k] = v;
  }
  for (const [k, v] of Object.entries(saved.dead ?? {})) if (k in deadDefault && Number.isFinite(v)) dead[k] = v;
  // One steering profile per stick, each starting from the car as loaded (so steering saved before
  // the split carries into both) with that stick's own saved changes over it.
  const shippedSteer = pick(carDefault, PER_INPUT);
  // Each stick's own shipped steering: the pad's is the touch one with `PAD_STEER` over it.
  const shipped = { touch: shippedSteer, pad: { ...shippedSteer, ...pick(padDefault, PER_INPUT) } };
  const profiles = {};
  for (const kind of Object.keys(INPUTS)) {
    profiles[kind] = { ...pick(car, PER_INPUT), ...(kind === 'pad' ? pick(padDefault, PER_INPUT) : {}) };
    for (const [k, v] of Object.entries(saved[kind] ?? {})) if (k in shippedSteer && Number.isFinite(v)) profiles[kind][k] = v;
  }
  let active = input in INPUTS ? input : 'touch';
  Object.assign(car, profiles[active]);

  const toggle = document.createElement('button');
  toggle.id = 'drive-tune-toggle';
  toggle.type = 'button';
  toggle.textContent = '🎛';
  toggle.title = 'Drive tuning (T)';

  const panel = document.createElement('div');
  panel.id = 'drive-tune';
  panel.hidden = true;
  document.body.append(toggle, panel);

  const syncs = [];
  // Where the row builders below put what they make: the panel, or one of its two parts.
  let host = panel;

  function persist() {
    const changed = (live, base) => Object.fromEntries(
      Object.keys(base).filter((k) => live[k] != null && live[k] !== base[k]).map((k) => [k, live[k]]));
    profiles[active] = pick(car, PER_INPUT);
    const data = load();
    const shared = Object.fromEntries(Object.entries(carDefault).filter(([k]) => !PER_INPUT.includes(k)));
    data.car = changed(car, shared);
    data.touch = changed(profiles.touch, shipped.touch);
    data.pad = changed(profiles.pad, shipped.pad);
    data.dead = changed(dead, deadDefault);
    delete data.cam;
    data.quarter = changed(quarter, quarterDefault);
    store(data);
  }

  /** A two-way switch on a 0/1 key: `[label, key, [offText, onText], hint]`. */
  function toggleRow(target, defaults, [label, key, [offText, onText], hint]) {
    const wrap = document.createElement('div');
    wrap.className = 'dbg-row';
    if (hint) wrap.title = hint;
    const name = document.createElement('span');
    name.textContent = label;
    const seg = document.createElement('div');
    seg.className = 'dt-seg dt-seg-row';
    const buttons = [[offText, 0], [onText, 1]].map(([text, value]) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = text;
      b.addEventListener('click', () => { target[key] = value; sync(); persist(); });
      seg.append(b);
      return [b, value];
    });
    const value = document.createElement('em');
    wrap.append(name, seg, value);
    host.append(wrap);
    const sync = () => {
      for (const [b, v] of buttons) b.classList.toggle('is-active', (target[key] ? 1 : 0) === v);
      value.textContent = target[key] !== defaults[key] ? '●' : '';
    };
    sync();
    syncs.push(sync);
  }

  /** A row of on/off chips over 0/1 keys: `[[chip, key, hint], ...]`, lit while on. */
  function chipRow(target, defaults, label, chips) {
    const wrap = document.createElement('div');
    wrap.className = 'dbg-row';
    const name = document.createElement('span');
    name.textContent = label;
    const seg = document.createElement('div');
    seg.className = 'dt-seg dt-seg-row dt-chips';
    const buttons = chips.map(([text, key, hint]) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = text;
      b.title = hint;
      b.addEventListener('click', () => { target[key] = target[key] ? 0 : 1; for (const f of syncs) f(); persist(); });
      seg.append(b);
      return [b, key];
    });
    const value = document.createElement('em');
    wrap.append(name, seg, value);
    host.append(wrap);
    const sync = () => {
      for (const [b, key] of buttons) b.classList.toggle('is-active', Boolean(target[key]));
      value.textContent = buttons.some(([, key]) => target[key] !== defaults[key]) ? '●' : '';
    };
    sync();
    syncs.push(sync);
  }

  function heading(text) {
    const h = document.createElement('h4');
    h.textContent = text;
    host.append(h);
  }

  function section(title, target, defaults, rows, initial = (k) => target[k]) {
    if (title) heading(title);
    for (const [label, key, min, max, step, show, hint, curve = 1] of rows) {
      const wrap = document.createElement('label');
      wrap.className = 'dbg-row';
      if (hint) wrap.title = hint;
      const name = document.createElement('span');
      name.textContent = label;
      const input = document.createElement('input');
      // The track runs 0..TRACK and maps through the curve; the value is then rounded to `step`.
      Object.assign(input, { type: 'range', min: 0, max: TRACK, step: 1 });
      const toValue = (t) => {
        const raw = min + (max - min) * (t / TRACK) ** curve;
        return Math.min(max, Math.max(min, Number((Math.round(raw / step) * step).toFixed(6))));
      };
      const toTrack = (v) => Math.round(TRACK * Math.max(0, Math.min(1, (v - min) / (max - min))) ** (1 / curve));
      const value = document.createElement('em');
      wrap.append(name, input, value);
      host.append(wrap);
      const sync = () => {
        const v = initial(key);
        input.value = String(toTrack(v));
        value.textContent = show(v) + (target[key] != null && target[key] !== defaults[key] ? ' ●' : '');
      };
      // Every row, not just this one: a key can have a row in the quick set and in the full list.
      input.addEventListener('input', () => { target[key] = toValue(Number(input.value)); for (const f of syncs) f(); });
      input.addEventListener('change', persist);
      // Back to the default on a double-click, one slider at a time.
      wrap.addEventListener('dblclick', () => { target[key] = defaults[key]; sync(); persist(); });
      sync();
      syncs.push(sync);
    }
  }

  // The switch and the buttons, up top.
  const bar = document.createElement('div');
  bar.className = 'dt-bar';
  // The steering overlay: magnets, lane, assist, the stick's squash (game/drivedebug.js). `V` too.
  // In the quick set as well (Tyler, 2026-12-03: "Need an option to show the debug viz for the drive
  // assist features"), since a phone has no `V` and the quick set is where the assists are switched.
  const vizButton = document.createElement('button');
  vizButton.type = 'button';
  vizButton.textContent = 'Viz';
  vizButton.title = 'Steering debug overlay (V)';
  vizButton.addEventListener('click', () => { debugViz.set(!debugViz.on()); paintCam(); });
  const paintCam = () => {
    vizButton.classList.toggle('is-active', debugViz.on());
  };
  const copy = document.createElement('button');
  copy.type = 'button';
  copy.textContent = 'Copy';
  copy.title = 'Copy every value as JSON';
  copy.addEventListener('click', async () => {
    profiles[active] = pick(car, PER_INPUT);
    const shared = Object.fromEntries(Object.entries(car).filter(([k]) => !PER_INPUT.includes(k)));
    const text = JSON.stringify({
      car: { ...shared, loco: car.loco ?? gameLoco() },
      touch: { ...profiles.touch, deadZone: dead.touch, throw: dead.throw },
      pad: { ...profiles.pad, deadZone: dead.pad },
      quarter: { ...quarter },
    }, null, 2);
    copy.textContent = await copyOut(text);
    setTimeout(() => { copy.textContent = 'Copy'; }, 1500);
  });
  const reset = document.createElement('button');
  reset.type = 'button';
  reset.textContent = 'Reset';
  reset.title = 'Every slider back to the shipped value';
  reset.addEventListener('click', () => {
    Object.assign(car, carDefault);
    Object.assign(quarter, quarterDefault);
    Object.assign(dead, deadDefault);
    profiles.touch = { ...shipped.touch };
    profiles.pad = { ...shipped.pad };
    persist();
    for (const s of syncs) s();
  });
  // The quick set and the rest: on a phone the panel opens on the quick set alone (Tyler,
  // 2026-12-03: "simple and usable on iPhone"), and More shows everything.
  const more = document.createElement('button');
  more.type = 'button';
  more.addEventListener('click', () => setExpanded(!expanded));
  bar.append(copy, reset, vizButton, more);
  panel.append(bar);

  const quick = document.createElement('div');
  quick.className = 'dt-quick';
  panel.append(quick);
  host = quick;
  // Which stick's profile is driving and being edited: whichever last steered, or flipped here.
  const which = document.createElement('div');
  which.className = 'dt-seg-row dt-which';
  which.title = 'Steering is kept per stick. It follows whichever stick you last steered with; tap to edit the other';
  const whichButtons = Object.entries(INPUTS).map(([kind, label]) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.addEventListener('click', () => useInput(kind));
    which.append(b);
    return [b, kind];
  });
  quick.append(which);
  // Each stick's dead zone, in its own units; only the steering stick's row shows.
  const deadRows = {};
  for (const kind of Object.keys(INPUTS)) {
    deadRows[kind] = document.createElement('div');
    quick.append(deadRows[kind]);
    host = deadRows[kind];
    section(null, dead, deadDefault, DEAD_ROWS[kind]);
  }
  host = quick;
  // The grip row reads out where a full turn starts sliding, which needs the live car and top speed.
  const slideAt = () => {
    const v = slideOnset(car, car.loco ?? gameLoco());
    return Number.isFinite(v) ? `${Math.round(v * MPH_PER_UNIT)} mph` : 'never';
  };
  section(null, car, carDefault, QUICK.map((r) => (r[5] ? r : Object.assign([...r], { 5: slideAt }))));
  chipRow(car, carDefault, 'Assists', ASSISTS);
  const paintWhich = () => {
    for (const [b, kind] of whichButtons) b.classList.toggle('is-active', kind === active);
    for (const [kind, row] of Object.entries(deadRows)) row.hidden = kind !== active;
  };
  paintWhich();
  syncs.push(paintWhich);

  const rest = document.createElement('div');
  rest.className = 'dt-more';
  panel.append(rest);
  host = rest;
  const note = document.createElement('p');
  note.className = 'dt-note';
  note.textContent = 'Live. ● = changed, saved on this device. Double-click a row to reset it. V shows the steering overlay. Steering is kept per stick: touch and gamepad each have their own.';
  rest.append(note);

  heading('¾ camera');
  toggleRow(quarter, quarterDefault, ['Follow taxi', 'follow', ['Off', 'On'],
    'Keep the ¾ camera on the taxi while you drive (a drag on the map still takes it over)']);
  section(null, quarter, quarterDefault, QUARTER);
  heading('Speed');
  toggleRow(car, carDefault, ['Pedals', 'gasPedal', ['Cruise + Loco', 'Gas + brake'],
    'Gas + brake: no cruise, a gas pedal with Loco on its own button, and hands off it rolls to a stop. Cruise + Loco: hands off holds cruise, Loco boosts']);
  section(null, car, carDefault, SPEED, (k) => (k === 'loco' ? car.loco ?? gameLoco() : car[k]));
  heading('Steering');
  toggleRow(car, carDefault, ['¾ view steer', 'turnSteer', ['Screen', 'Turn'],
    'Screen points the car where the stick points on screen; Turn steers left/right off the nose']);
  toggleRow(car, carDefault, ['Invert L/R', 'invertSteer', ['Normal', 'Inverted'],
    'Mirror the stick left to right, in either style']);
  toggleRow(car, carDefault, ['Street magnet', 'magnetOnStick', ['Ground °', 'Stick °'],
    '¾ view: measure the snap window in thumb degrees (same width for every street) or ground degrees']);
  toggleRow(car, carDefault, ['Drift', 'drift', ['Off', 'Brake tap'],
    'Steering at speed, tap the brake (or slide gas → brake → gas) to break the rear loose']);
  rest.lastElementChild.style.marginBottom = '10px';
  section(null, car, carDefault, STEERING);
  section('Grip', car, carDefault, GRIP);
  section('Walls & kerbs', car, carDefault, WALLS);
  host = panel;

  // Opens on the quick set on a touch screen, on everything with a mouse.
  let expanded = !(typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches);
  function setExpanded(on) {
    expanded = on;
    rest.hidden = !on;
    panel.classList.toggle('is-quick', !on);
    more.textContent = on ? 'Less' : 'More';
  }
  setExpanded(expanded);

  /** Hand the car to `kind`'s steering profile, keeping what the other one had. */
  function useInput(kind) {
    if (kind === active || !(kind in INPUTS)) return;
    profiles[active] = pick(car, PER_INPUT);
    active = kind;
    Object.assign(car, profiles[active]);
    if (!panel.hidden) for (const f of syncs) f();
  }

  function setOpen(open) {
    panel.hidden = !open;
    toggle.classList.toggle('is-open', open);
    if (open) { paintCam(); for (const s of syncs) s(); }
  }
  toggle.addEventListener('click', () => setOpen(panel.hidden));
  window.addEventListener('keydown', (event) => {
    if (event.repeat || event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key !== 't' && event.key !== 'T') return;
    if (event.target instanceof HTMLElement && event.target.closest('input[type="text"], input[type="search"], textarea')) return;
    setOpen(panel.hidden);
  });
  // A slider holds keyboard focus after a drag, and the game reads keys off `window` — so arrow
  // keys and the pedals' keys would nudge the slider and drive the car at once. Hand focus back.
  panel.addEventListener('change', (event) => { if (event.target.type === 'range') event.target.blur(); });

  return {
    /** Keep the Viz button honest when `V` flips the overlay behind the panel's back. */
    refresh() { paintCam(); },
    /** Show or hide the 🎛 button (the `driveButton` setting); hiding it shuts the panel too. */
    setShown(on) {
      toggle.hidden = !on;
      if (!on && !panel.hidden) setOpen(false);
    },
    useInput,
    /**
     * Both sticks' steering as it stands, `{ touch, pad }`, with the active one read off the car —
     * for the Save button (game/tunesave.js), which writes touch into `FREE_TUNING` and the pad's
     * differences into `PAD_STEER`.
     */
    profiles() {
      profiles[active] = pick(car, PER_INPUT);
      return { touch: { ...profiles.touch }, pad: { ...profiles.pad } };
    },
    /** Which keys are per stick. */
    perInput: PER_INPUT,
  };
}
