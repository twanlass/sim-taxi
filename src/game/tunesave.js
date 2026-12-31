import { PROC, PROC_COLORS, MAT } from '../city/procmat.js';
import { PROC_DEFAULTS, PROC_COLOR_DEFAULTS } from '../city/procdefaults.js';
import { MAT_VARIANTS } from '../city/proclevers.js';
import {
  ROAD_TEX, ROAD_TEX_DEFAULTS, GLOSS_GLOBAL_DEFAULTS, glossTuning,
  rimTuning, paintLookName, flipOverridden, shadowTint, shippedFinishes, paintLookKeys,
} from '../util/geo.js';
import { GRADE_DEFAULTS, ADJUST_DEFAULTS, gradeState } from './colorgrade.js';
import { CRT_DEFAULTS } from './crt.js';
import { BLOOM_DEFAULTS, BLOOM_INTENSITY } from './bloom.js';
import { LOCO_DEFAULTS } from '../sim/traffic.js';
import { hazeTuning } from './scene.js';
import { MODES, getMode, baseTuning, getTuning } from './difficulty.js';
import { FREE_TUNING, PAD_STEER } from './freedrive.js';
import { QUARTER_VIEW } from './camera.js';
import { SHIPPED_MIX } from './sfx.js';
import { PALETTE } from '../palette.js';
import { FOG_LINES, PLACED_PROPS, RIVER_BENDS, ROAD_SWEEPS, SHAPE_STASH } from '../city/blockswaps.js';

// The Save button, top right (Tyler, 2026-12-05: "a simple save button top right that lets me
// commit those changes so that I don't have to copy/paste values from the game dev ui to my
// console", then "i want everything saved"). Dev server only: main.js builds it under
// `import.meta.env.DEV`, and the other half is tools/tune-save.mjs, which writes each changed value
// into the literal it came from. Nothing is committed: the result is a `git diff` to read.
//
// **One entry per system** below, each with three things: a *baseline* (what the source says now),
// the *live* value (what is on screen), and a *route* from a key to the literal it saves into.
// Two kinds of baseline:
//
// - **The source's own defaults**, for every system with a localStorage stash (shaders, street
//   texture, grade, Loco, the Drive panel, the audio mix): a look restored from a stash is a look
//   nobody has saved yet, so it has to count.
// - **A snapshot taken at boot**, for everything with no stash (the light, haze, clouds, the
//   entrance, the rim, bloom kinds, AO, wreck style, route blend). At boot those are the source's
//   values with any URL override on top, and leaving the override in the baseline is the point: a
//   `?flip=0.5` in the address bar is not a look to bake.
//
// After a save the baseline moves to what was written (an overlay, so frozen defaults can stay
// frozen), the source objects move with it where they are not frozen so the panels' `*` markers
// clear, and that system's stash is forgotten. tune-save stops Vite reloading over its own write.
//
// **Some things are deliberately not saved,** because they are not a look: the time of day, the
// day cycle and the sun pin, the difficulty pin, the fare clock (the panel pins it just by being
// built), the car count and CRT/AO on-off (URL and budget flags), and the Freeze/replay buttons.
// The rim's car-colour share is set by `?rim=`, so it is not saved either.
//
// **⌘-click variant changes are not numbers** — "this bridge is cast concrete" belongs in the
// builder, not in a table — so they go to tools/matedit-pending.json for Claude to bake.

/** The targets tools/tune-save.mjs knows. The check suite holds the two lists to each other. */
export const TUNE_TARGETS = [
  'procmat', 'proccolor', 'roadtex', 'finish', 'gloss', 'rim', 'shadow', 'palette', 'grade', 'crt', 'bloom',
  'loco', 'daylight', 'softness', 'haze', 'difficulty', 'routeblend', 'wreck', 'aogl', 'aogpu', 'clouds',
  'entrance', 'freedrive', 'quarter', 'dead', 'mix', 'rivers', 'roads', 'fogline', 'smash',
];

const MAT_NAME = Object.fromEntries(Object.entries(MAT).map(([name, id]) => [id, name]));
const VARIANT_LABEL = Object.fromEntries(MAT_VARIANTS.map(([id, label]) => [id, label]));

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
// Six significant figures: enough for every slider step in the panels (the finest is CRT
// aberration's 0.0001), and it turns 0.30000000000000004 back into 0.3 before it reaches a file.
const tidy = (v) => (typeof v === 'number' ? Number(v.toPrecision(6))
  : Array.isArray(v) ? v.map(tidy) : v);
const same = (a, b) => (Array.isArray(a) && Array.isArray(b) ? a.length === b.length && a.every((x, i) => same(x, b[i]))
  : typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a)) : a === b);

/**
 * Every leaf of `live` that differs from `base`, as `{ path, value }`. Only the baseline's keys,
 * unless `insert`: then a key the source does not spell yet (a material colour, a grade knob the
 * shipped look leaves at rest) is one to add.
 */
export function diffTuning(base, live, { insert = false, skip = () => false } = {}, path = [], out = []) {
  const keys = insert ? new Set([...Object.keys(base ?? {}), ...Object.keys(live ?? {})]) : Object.keys(base ?? {});
  for (const k of keys) {
    const b = base?.[k];
    const l = live?.[k];
    const at = [...path, k];
    if (l === undefined || typeof l === 'function' || skip(at, l)) continue;
    if (isObj(b) || (b === undefined && isObj(l))) {
      if (isObj(l)) diffTuning(b ?? {}, l, { insert, skip }, at, out);
      continue;
    }
    // Compared as they stand, written tidied: the audio mix's gains are full-precision decibel
    // conversions (1.2589254117941673), and a tidied live value never equals one of those.
    if (!same(b, l)) out.push({ path: at, value: tidy(l) });
  }
  return out;
}

const clone = (v) => (v == null ? v : structuredClone(v));
function merge(base, over) {
  if (!isObj(over)) return base;
  const out = isObj(base) ? { ...base } : {};
  for (const [k, v] of Object.entries(over)) out[k] = isObj(v) ? merge(out[k], v) : v;
  return out;
}
function setPath(obj, path, value) {
  let o = obj;
  for (const k of path.slice(0, -1)) {
    if (!isObj(o[k])) { if (Object.isFrozen(o)) return false; o[k] = {}; }
    o = o[k];
  }
  if (Object.isFrozen(o)) return false;
  o[path[path.length - 1]] = Array.isArray(value) ? [...value] : value;
  return true;
}
const pick = (obj, keys) => Object.fromEntries(keys.filter((k) => k in (obj ?? {})).map((k) => [k, obj[k]]));
const hex = (c) => `#${c.getHexString().toUpperCase()}`;
/** A route that sends each key to its own top-level const: `{ count: 'COUNT', ... }`. */
const consts = (target, names) => ({ path: [k] }) => (names[k] ? { target, name: names[k], path: [] } : { reason: 'not saved' });

// The live colours in PROC_COLOR_DEFAULTS' shape: MAT name -> [hex, amount]. A colour turned back
// to 0 still counts if the source has one, so "off" can be saved too.
function liveColors() {
  const out = {};
  for (const [id, c] of Object.entries(PROC_COLORS)) {
    const name = MAT_NAME[id];
    if (name && (c.amount > 0 || name in PROC_COLOR_DEFAULTS)) out[name] = [c.hex, Number(c.amount.toFixed(2))];
  }
  return out;
}

// GRADE_DEFAULTS as the game reads it: its `adjust` lists only the knobs off rest, and the rest
// come from ADJUST_DEFAULTS.
function gradeBaseline() {
  const a = GRADE_DEFAULTS.adjust;
  return {
    preset: GRADE_DEFAULTS.preset, strength: GRADE_DEFAULTS.strength, saturation: GRADE_DEFAULTS.saturation,
    adjust: {
      ...ADJUST_DEFAULTS, ...a,
      curve: Object.fromEntries(Object.keys(ADJUST_DEFAULTS.curve).map((ch) => [ch, [...(a.curve?.[ch] ?? ADJUST_DEFAULTS.curve[ch])]])),
    },
  };
}

const PANEL_DIFFICULTY = ['paceStart', 'paceEnd', 'pressureStart', 'pressureEnd'];
const RIM_LOOK = { width: 'PAINT_LOOK_RIM_WIDTH', flip: 'PAINT_LOOK_FLIP', streaks: 'PAINT_LOOK_STREAKS' };

/**
 * The systems. Everything is optional because main.js builds some of them only on some renderers or
 * in some modes (no split shadow on WebGL, no Drive panel without the stick, no audio in a still).
 */
function registry(s) {
  const params = new URLSearchParams(globalThis.location?.search ?? '');
  const E = [];
  const add = (e) => E.push(e);

  // --- Surfaces: the uber shader and the street ----------------------------------------------------
  add({ id: 'procmat', label: 'Shaders', base: () => PROC_DEFAULTS, live: () => PROC, stash: 'simtaxi-procmat' });
  add({ id: 'proccolor', label: 'Material colours', base: () => PROC_COLOR_DEFAULTS, live: liveColors, insert: true });
  add({ id: 'roadtex', label: 'Street texture', base: () => ROAD_TEX_DEFAULTS, live: () => ROAD_TEX, stash: 'simtaxi-roadtex' });

  // --- Cars ---------------------------------------------------------------------------------------
  // The paint finish is `FINISH_DEFAULTS.paint` with the paint look's own numbers over it
  // (`PAINT_LOOK_NUMBERS`), so a key the look sets saves into the look.
  add({
    id: 'finish', label: 'Car finish', base: shippedFinishes, live: () => glossTuning().finishes,
    route: ({ path }) => {
      if (path[0] !== 'paint') return { target: 'finish', name: 'FINISH_DEFAULTS', path };
      const keys = paintLookKeys();
      if (!keys) return { reason: 'classic paint (?paint=classic) is not a look to save into' };
      return keys.includes(path[1]) ? { target: 'finish', name: 'PAINT_LOOK_NUMBERS', path: [paintLookName(), path[1]] }
        : { target: 'finish', name: 'FINISH_DEFAULTS', path };
    },
  });
  // `showFinishes` is the false-colour debug view, not a look.
  add({ id: 'gloss', label: 'Car finish', base: () => GLOSS_GLOBAL_DEFAULTS, live: () => glossTuning().global, skip: ([k]) => k === 'showFinishes' });
  {
    // The rim rows: width, flip and streaks are per paint look, the rest one number each.
    const look = paintLookName();
    add({
      id: 'rim', label: 'Rim', snapshot: rimTuning(), live: rimTuning,
      skip: ([k]) => k === 'carColour' || (k === 'flip' && flipOverridden()),
      route: ({ path: [k] }) => (RIM_LOOK[k] ? { target: 'rim', name: RIM_LOOK[k], path: [look] }
        : k === 'strength' ? { target: 'rim', name: 'RIM_STRENGTH', path: [] }
          : { target: 'rim', name: 'RIM_DEFAULTS', path: [k] }),
    });
  }

  // --- Light --------------------------------------------------------------------------------------
  if (s.daylight && s.sun && s.hemi) {
    // The sun and fill sliders write the lights directly; the keyframes rewrite them on the next
    // apply. So the baseline is the last look the keyframes gave, and a save lands in the keyframe
    // row standing at this hour — the one the game boots on (16.4) unless the time was scrubbed.
    const { daylight, sun, hemi } = s;
    const lookOf = (l) => (l ? { sun: hex(l.sun), power: l.power, fill: l.fill, sky: hex(l.hemiSky), ground: hex(l.hemiGround) } : {});
    add({
      id: 'light', label: 'Light', base: () => lookOf(daylight.look()),
      live: () => ({ sun: hex(sun.color), power: sun.intensity, fill: hemi.intensity, sky: hex(hemi.color), ground: hex(hemi.groundColor) }),
      route: ({ path: [k] }) => {
        if (daylight.graded()) return { reason: 'the weather is tinting the light right now; set it again on a clear sky' };
        const i = daylight.keyIndex();
        if (i < 0) return { reason: `${daylight.state.hour.toFixed(2)}h sits between keyframes; scrub to one (e.g. 16.4) and set it again` };
        return { target: 'daylight', name: 'KEYS', path: [String(i), k] };
      },
      // The keyframe now says what the sliders did, so re-apply it: the look stays put, and the
      // baseline (the keyframes' last look) catches up with it.
      after: () => daylight.apply(),
    });
    add({
      id: 'daylength', label: 'Day length', snapshot: { dayLength: daylight.state.dayLength },
      live: () => ({ dayLength: daylight.state.dayLength }), route: () => ({ target: 'daylight', name: 'DAY_SECONDS', path: [] }),
    });
  }
  add({
    id: 'shadow', label: 'Shadow tint', snapshot: { ...shadowTint() }, live: () => ({ ...shadowTint() }),
    route: ({ path: [k] }) => (k === 'color' ? { target: 'palette', name: 'PALETTE', path: ['shadowTint'] } : { target: 'shadow', path: [] }),
    tidyValue: ([k], v) => (k === 'color' ? String(v).toUpperCase() : v),
  });
  if (s.shadows?.softness) {
    add({ id: 'softness', label: 'Shadow softness', snapshot: { softness: s.shadows.softness() }, live: () => ({ softness: s.shadows.softness() }), route: () => ({ target: 'softness', path: [] }) });
  }
  add({
    id: 'haze', label: 'Haze', snapshot: { ...hazeTuning }, live: () => ({ ...hazeTuning }),
    route: consts('haze', { top: 'HAZE_TOP', skyH: 'HAZE_SKY_H', saturation: 'HAZE_SATURATION' }),
  });

  // --- Post: grade, bloom, CRT, AO ----------------------------------------------------------------
  // A URL that picks a grade for this load (`?grade=`, `?gradesat=`) is not a look to save.
  if (!params.has('grade') && !params.has('gradesat') && GRADE_DEFAULTS.adjust) {
    add({
      id: 'grade', label: 'Colour grade', base: gradeBaseline, live: gradeState, insert: true, stash: 'simtaxi.colorgrade',
      skip: ([k], v) => k === 'preset' && v === 'file', mutate: GRADE_DEFAULTS,
    });
  }
  if (s.crt?.state) add({ id: 'crt', label: 'CRT', base: () => CRT_DEFAULTS, live: () => s.crt.state });
  if (s.bloom?.state) add({ id: 'bloom', label: 'Bloom', base: () => BLOOM_DEFAULTS, live: () => s.bloom.state });
  add({ id: 'bloomkind', label: 'Bloom', snapshot: { ...BLOOM_INTENSITY }, live: () => BLOOM_INTENSITY, route: ({ path }) => ({ target: 'bloom', name: 'BLOOM_INTENSITY', path }) });
  if (s.ao?.state) {
    // Its on/off is a URL and budget question; only the strength is a look, and only while on.
    add({
      id: 'ao', label: 'Ambient occlusion', snapshot: { strength: s.ao.state.strength },
      live: () => (s.ao.state.enabled && s.ao.state.strength > 0 ? { strength: s.ao.state.strength } : {}),
      route: () => ({ target: s.gpu ? 'aogpu' : 'aogl', path: [] }),
    });
  }

  // --- The game -----------------------------------------------------------------------------------
  // Pace and pressure are laid over the shipped tuning by the Difficulty mode, so a key the mode
  // sets saves into that mode's patch and the rest into the base.
  add({
    id: 'difficulty', label: 'Difficulty', key: getMode,
    base: () => pick({ ...baseTuning(), ...MODES[getMode()].tuning }, PANEL_DIFFICULTY),
    live: () => pick(getTuning(), PANEL_DIFFICULTY),
    route: ({ path: [k] }) => (k in MODES[getMode()].tuning
      ? { target: 'difficulty', name: 'MODES', path: [getMode(), 'tuning', k] }
      : { target: 'difficulty', name: 'TUNING', path: [k] }),
  });
  if (s.routeLine && !s.routeBlendLocked) {
    add({ id: 'routeblend', label: 'Route blend', snapshot: { blend: s.routeLine.blend() }, live: () => ({ blend: s.routeLine.blend() }), route: () => ({ target: 'routeblend', path: [] }) });
  }
  if (s.blast?.styleName) {
    add({ id: 'wreck', label: 'Wreck fire', snapshot: { style: s.blast.styleName() }, live: () => ({ style: s.blast.styleName() }), route: () => ({ target: 'wreck', path: [] }) });
  }
  // The map's hand-shaped bends (game/mapshape.js): what is on the sliders, built yet or not.
  if (s.mapShape) {
    add({ id: 'rivers', label: 'River bend', base: () => RIVER_BENDS, live: s.mapShape.rivers, stash: SHAPE_STASH });
    // The list as an object, so one street's angle is one value to write.
    const angles = () => Object.fromEntries(Object.entries(ROAD_SWEEPS).map(([k, l]) => [k, { ...l.map(({ angle }) => ({ angle })) }]));
    add({
      id: 'roads', label: 'Street curve', base: angles, live: s.mapShape.roads, stash: SHAPE_STASH,
      after: () => { for (const [k, l] of Object.entries(s.mapShape.roads())) for (const [n, { angle }] of Object.entries(l)) ROAD_SWEEPS[k][n].angle = angle; },
    });
  }
  if (s.mapShape) add({ id: 'fogline', label: 'Fog line', base: () => FOG_LINES, live: s.mapShape.fog.live, insert: true, stash: SHAPE_STASH });
  if (s.mapShape?.smash) add({ id: 'smash', label: 'Destructibles', base: () => PLACED_PROPS, live: s.mapShape.smash.live, insert: true, stash: SHAPE_STASH });
  if (s.loco) add({ id: 'loco', label: 'Loco Mode', base: () => LOCO_DEFAULTS, live: s.loco.get, stash: 'simtaxi.loco.v1' });

  // --- The world ----------------------------------------------------------------------------------
  if (s.clouds?.state) {
    const live = () => pick(s.clouds.state, ['count', 'overlap', 'band', 'speed', 'over']);
    add({ id: 'clouds', label: 'Clouds', snapshot: live(), live, route: consts('clouds', { count: 'COUNT', overlap: 'OVERLAP', band: 'BAND', speed: 'DRIFT_SPEED', over: 'OVER_CITY' }) });
  }
  if (s.cityEntry?.tuning) {
    add({
      id: 'entrance', label: 'City entrance', snapshot: s.cityEntry.tuning(), live: s.cityEntry.tuning,
      route: consts('entrance', { wave: 'WAVE', jitter: 'JITTER', grow: 'ENTRY_DUR', overshoot: 'OVERSHOOT', dust: 'DUST' }),
    });
  }

  // --- Driving (the 🎛 Drive panel) ---------------------------------------------------------------
  if (s.freeDrive && s.driveTune) {
    const { freeDrive, driveTune } = s;
    const urlKeys = new Set(s.freeUrlKeys ?? []);
    // The touch stick's steering is `FREE_TUNING`'s; the pad's is that with `PAD_STEER` over it,
    // and only what was changed *on the pad* goes there — tune the thumb alone and the pad follows.
    add({
      id: 'freedrive', label: 'Driving', base: () => FREE_TUNING, stash: 'simTaxi.driveTune',
      live: () => ({ ...freeDrive.tune, ...driveTune.profiles().touch }),
      skip: ([k]) => urlKeys.has(k),
    });
    const padShipped = { ...pick(FREE_TUNING, driveTune.perInput), ...PAD_STEER };
    add({
      id: 'padsteer', label: 'Pad steering', snapshot: padShipped, live: () => driveTune.profiles().pad,
      skip: ([k]) => urlKeys.has(k),
      route: ({ path }) => ({ target: 'freedrive', name: 'PAD_STEER', path }), stash: 'simTaxi.driveTune',
    });
    if (s.quarterView) add({ id: 'quarter', label: '¾ camera', base: () => QUARTER_VIEW, live: () => s.quarterView, stash: 'simTaxi.driveTune' });
    if (s.stickDead && s.stickDeadDefault) {
      add({
        id: 'dead', label: 'Dead zones', base: () => s.stickDeadDefault, live: () => s.stickDead, stash: 'simTaxi.driveTune',
      });
    }
  }

  // --- Sound --------------------------------------------------------------------------------------
  if (s.sfx?.tuning) {
    add({ id: 'mix', label: 'Audio mix', base: () => SHIPPED_MIX, live: s.sfx.tuning, insert: true, stash: 'simtaxi.audio.v2', mutate: SHIPPED_MIX });
  }

  // A snapshot is its own baseline, kept out of reach of the live objects it was copied from.
  for (const e of E) {
    if (e.snapshot) { const snap = clone(e.snapshot); e.base = () => snap; }
    e.over = {};
  }
  return E;
}

const css = (el, style) => Object.assign(el.style, style);

/**
 * @param sources  everything main.js can hand over: `inspect`, `matEdit`, `citySeed`, and the live
 *                 systems (`crt`, `bloom`, `loco`, `daylight`, `sun`, `hemi`, `shadows`, `ao`,
 *                 `gpu`, `routeLine`, `routeBlendLocked`, `blast`, `clouds`, `cityEntry`,
 *                 `freeDrive`, `driveTune`, `freeUrlKeys`, `quarterView`, `stickDead`,
 *                 `stickDeadDefault`, `sfx`). Any of them may be missing.
 */
export function createTuneSave(sources) {
  const { inspect, matEdit, citySeed } = sources;
  const entries = registry(sources);

  const baseOf = (e) => merge(clone(e.base()), e.over[e.key?.() ?? '']);
  /** Every unsaved value: `{ entry, path, value, target, name, serverPath }` or `{ entry, path, reason }`. */
  function changes() {
    const out = [];
    for (const e of entries) {
      let diff;
      try { diff = diffTuning(baseOf(e), e.live(), e); } catch { continue; }
      for (const c of diff) {
        const value = e.tidyValue ? e.tidyValue(c.path, c.value) : c.value;
        const r = e.route ? e.route(c) : { target: e.id, path: c.path };
        out.push(r.reason ? { entry: e, path: c.path, value, reason: r.reason }
          : { entry: e, path: c.path, value, target: r.target, name: r.name, serverPath: r.path });
      }
    }
    return out;
  }
  const variants = () => (matEdit?.edits ?? []).filter((e) => e.from !== e.to).map((e) => ({
    mesh: e.mesh, scope: e.scope, ...(e.scope === 'part' ? { part: true } : { seed: Number(e.seed.toFixed(4)) }),
    at: e.at, from: VARIANT_LABEL[e.from] ?? e.from, to: VARIANT_LABEL[e.to] ?? e.to,
  }));
  const uberAdded = () => [...(matEdit?.added ?? [])];

  // --- The button ---------------------------------------------------------------------------------
  const wrap = document.createElement('div');
  wrap.className = 'dbg-save';
  css(wrap, {
    position: 'fixed', top: 'calc(var(--safe-top, 0px) + 10px)', right: 'calc(var(--safe-right, 0px) + 10px)',
    zIndex: 62, display: 'none', flexDirection: 'column', alignItems: 'flex-end', gap: '6px',
    font: '600 13px var(--game-font, system-ui)', userSelect: 'none',
  });
  // A split button (Tyler, 2026-12-05): Save on the left, and a caret opening a menu whose one
  // item throws every unsaved value away — the other half of the same question, "is what I'm looking
  // at what the source says?".
  const split = document.createElement('div');
  css(split, { position: 'relative', display: 'flex', borderRadius: '999px', boxShadow: '0 2px 10px rgba(0,0,0,0.3)' });
  const button = document.createElement('button');
  button.type = 'button';
  button.title = 'Write every tuned value into its default in the source (dev server only)';
  css(button, {
    border: 0, borderRadius: '999px 0 0 999px', padding: '9px 12px 9px 16px', font: 'inherit', color: '#fff', cursor: 'pointer',
    background: 'rgba(20, 22, 28, 0.82)',
  });
  const caret = document.createElement('button');
  caret.type = 'button';
  caret.textContent = '▾';
  caret.title = 'More';
  caret.setAttribute('aria-haspopup', 'menu');
  css(caret, {
    border: 0, borderLeft: '1px solid rgba(255,255,255,0.25)', borderRadius: '0 999px 999px 0',
    padding: '9px 12px 9px 9px', font: 'inherit', color: '#fff', cursor: 'pointer', background: 'rgba(20, 22, 28, 0.82)',
  });
  const menu = document.createElement('div');
  menu.setAttribute('role', 'menu');
  css(menu, {
    position: 'absolute', top: 'calc(100% + 6px)', right: 0, minWidth: '220px', padding: '4px', borderRadius: '10px',
    background: 'rgba(20, 22, 28, 0.94)', boxShadow: '0 4px 18px rgba(0,0,0,0.4)', display: 'none', zIndex: 1,
  });
  const resetItem = document.createElement('button');
  resetItem.type = 'button';
  resetItem.setAttribute('role', 'menuitem');
  css(resetItem, {
    display: 'block', width: '100%', textAlign: 'left', border: 0, borderRadius: '7px', padding: '8px 10px',
    font: '500 13px var(--game-font, system-ui)', color: '#fff', background: 'transparent', cursor: 'pointer',
  });
  resetItem.addEventListener('pointerenter', () => { if (!resetItem.disabled) resetItem.style.background = 'rgba(255,255,255,0.1)'; });
  resetItem.addEventListener('pointerleave', () => { resetItem.style.background = 'transparent'; });
  menu.append(resetItem);
  split.append(button, caret, menu);
  const status = document.createElement('div');
  css(status, {
    maxWidth: '360px', padding: '6px 10px', borderRadius: '8px', background: 'rgba(20, 22, 28, 0.9)',
    font: '500 12px var(--game-font, system-ui)', whiteSpace: 'pre-wrap', display: 'none',
  });
  wrap.append(split, status);
  document.body.append(wrap);

  let busy = false;
  let statusTimer = 0;
  const say = (text, colour, ms) => {
    clearTimeout(statusTimer);
    status.textContent = text;
    status.style.color = colour;
    status.style.display = text ? '' : 'none';
    if (text && ms) statusTimer = setTimeout(() => { status.style.display = 'none'; }, ms);
  };

  function count() {
    return changes().length + variants().length + uberAdded().length;
  }
  function sync() {
    const n = count();
    wrap.style.display = inspect?.state.on || n > 0 || status.style.display !== 'none' ? 'flex' : 'none';
    button.disabled = busy || n === 0;
    button.textContent = busy ? 'Saving…' : n ? `Save · ${n}` : 'Saved';
    button.title = n ? `Unsaved: ${[...new Set(changes().map((c) => c.entry.label))].join(', ') || 'material swaps'}` : 'Nothing to save';
    button.style.opacity = button.disabled && !busy ? '0.55' : '1';
    button.style.cursor = button.disabled ? 'default' : 'pointer';
    button.style.background = n && !busy ? 'rgba(46, 108, 230, 0.92)' : 'rgba(20, 22, 28, 0.82)';
    caret.style.background = button.style.background;
    caret.disabled = busy || n === 0;
    caret.style.opacity = button.style.opacity;
    caret.style.cursor = caret.disabled ? 'default' : 'pointer';
    if (caret.disabled) closeMenu();
    if (!armed) resetItem.textContent = `Reset all to source${n ? ` (${n})` : ''}`;
  }

  // --- Reset all ----------------------------------------------------------------------------------
  // Two clicks, because it throws work away: the first arms it, the second (within 3s) forgets every
  // stash Save knows about and reloads. A reload is the whole reset rather than putting each system
  // back by hand: the source's values are what every system opens on, and the unstashed tweaks
  // (light, clouds, rim, ...) and ⌘-click swaps live only in this page anyway.
  let armed = false;
  let armTimer = 0;
  const disarm = () => {
    armed = false;
    clearTimeout(armTimer);
    resetItem.style.color = '#fff';
    sync();
  };
  function closeMenu() {
    menu.style.display = 'none';
    if (armed) disarm();
  }
  function resetAll() {
    for (const key of new Set(entries.map((e) => e.stash).filter(Boolean))) {
      try { localStorage.removeItem(key); } catch { /* private mode: nothing was kept */ }
    }
    location.reload();
  }
  caret.addEventListener('click', (event) => {
    event.stopPropagation();
    caret.blur();
    if (menu.style.display === 'none') { menu.style.display = 'block'; sync(); } else closeMenu();
  });
  resetItem.addEventListener('click', (event) => {
    event.stopPropagation();
    if (armed) { resetAll(); return; }
    armed = true;
    resetItem.textContent = `Discard ${count()} unsaved change${count() === 1 ? '' : 's'}? Click again`;
    resetItem.style.color = PALETTE.tuneSaveError;
    armTimer = setTimeout(disarm, 3000);
  });
  window.addEventListener('pointerdown', (event) => { if (!split.contains(event.target)) closeMenu(); }, true);
  window.addEventListener('keydown', (event) => { if (event.key === 'Escape') closeMenu(); });

  const where = (c) => `${c.entry.label}: ${c.path.join('.')}`;

  async function save() {
    const all = changes();
    const sendable = all.filter((c) => !c.reason);
    const held = all.filter((c) => c.reason);
    const vs = variants();
    const ub = uberAdded();
    if (!sendable.length && !vs.length && !ub.length) {
      if (held.length) say(`Not saved:\n${held.map((c) => `  ${where(c)} — ${c.reason}`).join('\n')}`, PALETTE.tuneSaveError, 12000);
      return;
    }
    busy = true;
    sync();
    try {
      const values = sendable.map((c, id) => ({ id, target: c.target, name: c.name, path: c.serverPath, value: c.value }));
      const res = await fetch('/__tunesave', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ values, variants: vs, uberAdded: ub, seed: citySeed, url: location.search }),
      });
      const reply = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
      if (!reply.ok) throw new Error(reply.error || `HTTP ${res.status}`);

      // Move each written value's baseline (and its source object, where that can move).
      const done = reply.files.flatMap((f) => f.done);
      const notes = [];
      const touched = new Set();
      for (const d of done) {
        const c = sendable[d.id];
        if (!c) continue;
        const e = c.entry;
        const key = e.key?.() ?? '';
        e.over[key] ??= {};
        setPath(e.over[key], c.path, c.value);
        if (!e.route || e.mutate) setPath(e.mutate ?? e.base(), c.path, c.value);
        touched.add(e);
        if (d.via) notes.push(`${where(c)} → const ${d.via}`);
        if (d.replaced) notes.push(`${where(c)} → a number in place of ${d.replaced}`);
      }
      const refused = new Set(reply.rejected.map((r) => sendable[r.id]?.entry).filter(Boolean));
      for (const e of touched) {
        e.after?.();
        if (e.stash && !refused.has(e)) { try { localStorage.removeItem(e.stash); } catch { /* private mode */ } }
      }
      if (reply.pending) { matEdit.edits.length = 0; matEdit.added.clear(); }

      const fileNames = [...new Set(reply.files.map((f) => f.file.split('/').pop()))];
      const lines = [];
      if (done.length) lines.push(`Saved ${done.length} value${done.length === 1 ? '' : 's'} in ${fileNames.join(', ')}`);
      if (notes.length) lines.push(notes.join('\n'));
      if (reply.pending) lines.push(`${reply.pending} material swap${reply.pending === 1 ? '' : 's'} → tools/matedit-pending.json`);
      const failed = [
        ...reply.rejected.map((r) => `  ${sendable[r.id] ? where(sendable[r.id]) : `${r.target} ${(r.path ?? []).join('.')}`} — ${r.reason}`),
        ...held.map((c) => `  ${where(c)} — ${c.reason}`),
      ];
      if (failed.length) {
        lines.push(`Not saved:\n${failed.join('\n')}`);
        say(lines.join('\n'), PALETTE.tuneSaveError, 15000);
      } else {
        say(lines.join('\n'), PALETTE.tuneSaveOk, 6000);
      }
    } catch (err) {
      say(`Save failed: ${err.message}\n(Save needs \`npm run dev\`.)`, PALETTE.tuneSaveError, 12000);
    } finally {
      busy = false;
      sync();
    }
  }

  button.addEventListener('click', () => { button.blur(); save(); });
  inspect?.watch(sync);
  // Most of the systems have no change hook of their own; the whole diff is well under a
  // millisecond, so poll it.
  setInterval(sync, 500);
  sync();

  const api = { changes, variants, save, sync, entries };
  window.__tuneSave = api; // for poking at from the console: __tuneSave.changes()
  return api;
}
