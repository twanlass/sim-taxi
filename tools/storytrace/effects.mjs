/**
 * The effects set of tools/storytrace.mjs: the banknotes (game/cashtrail.js), the cop cars' ground
 * wash (game/coplights.js), the two frame glows (game/sirenglow.js, game/robberyglow.js), the
 * robber's line (game/robberline.js), and the two that are off on the default path
 * (game/chasesiren.js, game/copshout.js). The Swift twin is
 * native/RocketRides/tools/storytrace/EffectsTrace.swift; every script below is written there again
 * line for line.
 *
 * Three things are swapped for the trace, the same way on both sides:
 *  - game/speech.js (the UI port's bubble) is `_speechstub.mjs`, a recorder, for robberline.js and
 *    copshout.js only;
 *  - chasesiren.js's `new THREE.WebGLRenderer(` is a fake that keeps the scene it is asked to draw
 *    (no GL under node), by a load hook that asserts its match;
 *  - `performance.now()` is a scripted clock while the chase siren runs.
 */
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { THREE, num, f32, instances, stubDom } from './_common.mjs';

const STUB = new URL('./_speechstub.mjs', import.meta.url).href;
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === './speech.js' && /\/src\/game\/(robberline|copshout)\.js$/.test(context.parentURL ?? '')) {
      return { url: STUB, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.endsWith('/src/game/chasesiren.js')) {
      const source = readFileSync(fileURLToPath(url), 'utf8');
      const from = 'new THREE.WebGLRenderer(';
      if (source.split(from).length !== 2) throw new Error('effects trace: NO MATCH for the chase siren renderer');
      return { format: 'module', shortCircuit: true, source: source.replace(from, 'new globalThis.__traceRenderer(') };
    }
    return nextLoad(url, context);
  },
});

const DT = 1 / 60;
const within = (n, a, b) => n >= a && n < b;

/** An element that keeps what is written to it. */
function mkEl() {
  const props = {};
  const listeners = {};
  const classes = new Set();
  return {
    hidden: false, props, listeners, classes, attributes: {}, children: [],
    style: { setProperty(k, v) { props[k] = v; }, opacity: '' },
    classList: {
      add: (c) => classes.add(c), remove: (c) => classes.delete(c), contains: (c) => classes.has(c),
      toggle(c, on) { if (on) classes.add(c); else classes.delete(c); return on; },
    },
    setAttribute(k, v) { this.attributes[k] = String(v); },
    addEventListener(type, fn) { listeners[type] = fn; },
    appendChild(c) { this.children.push(c); return c; },
  };
}

/** Run `fn` with `document.getElementById` answering from `els`. */
function withEls(els, fn) {
  const was = document.getElementById;
  document.getElementById = (id) => els[id] ?? null;
  try { return fn(); } finally { document.getElementById = was; }
}

/** The phone's frame and the play camera as main.js builds them (L2330-2374), in free driving. */
async function phoneCamera() {
  const { createCityCamera, PLAY_ZOOM, PHONE_PX_PER_UNIT, QUARTER_VIEW } = await import('../../src/game/camera.js');
  const size = { w: 852, h: 393 };
  const viewport = { width: () => size.w, height: () => size.h };
  const aspect = () => size.w / size.h;
  const controller = createCityCamera(aspect(), {
    zoom: PLAY_ZOOM,
    target: [0, 0],
    fit: () => (size.h / (2 * PLAY_ZOOM * PHONE_PX_PER_UNIT)) * (1 / QUARTER_VIEW.zoom),
  });
  controller.update(aspect());
  const { camera } = controller;
  const project = (x, y, z) => {
    camera.updateMatrixWorld();
    const v = new THREE.Vector3(x, y, z).project(camera);
    return { x: (v.x * 0.5 + 0.5) * size.w, y: (-v.y * 0.5 + 0.5) * size.h };
  };
  return { size, viewport, aspect, controller, camera, project };
}

export const scenarios = {
  /**
   * The banknotes: a getaway's worth of holds, presses, a bridge deck, a stalled frame, a wreck,
   * then the bank job's cut (a sack on its own clock), run until the road is clean again.
   */
  cashtrail: async ({ run, every, emit }) => {
    stubDom();
    const { createCashTrail } = await import('../../src/game/cashtrail.js');
    const { makeRng } = await import('../../src/util/rng.js');
    const { TAXI_TAILPIPE_HEIGHT } = await import('../../src/geometry/taxi.js');
    const scene = new THREE.Scene();
    const rng = makeRng(run + 211);
    const trail = createCashTrail(scene, rng);
    const car = { x: 0, z: 0, yaw: 0, v: 8, crashed: false };
    const sack = { x: -30, z: 12, yaw: Math.atan2(0.3, 1), v: 5, crashed: false };
    const KICKS = [30, 300, 306, 312, 318, 324, 330, 336, 342, 348, 760, 885];
    const out = (n) => {
      const bricks = trail.bundleState();
      emit({
        n,
        names: [trail.mesh.name, trail.bundleMesh.name],
        live: trail.live(),
        bundles: trail.bundles(),
        bundleState: f32(bricks.flatMap((b) => [b.y, b.floor, b.landed ? 1 : 0])),
        noteRest: f32(trail.noteRest()),
        notes: instances(trail.mesh),
        bricks: instances(trail.bundleMesh),
      });
    };
    for (let n = 0; n < 1850; n++) {
      car.yaw = n < 240 ? 0 : n < 330 ? ((n - 240) / 90) * (Math.PI / 2) : n < 600 ? Math.PI / 2 : Math.PI / 2 + 0.6 * Math.sin((n - 600) * 0.02);
      car.v = n < 30 ? 8 : n < 400 ? 22.1 : n < 700 ? 34 : 14 + 6 * Math.sin(n * 0.01);
      car.x += Math.cos(car.yaw) * car.v * DT;
      car.z += -Math.sin(car.yaw) * car.v * DT;
      car.crashed = within(n, 880, 900);
      const y = TAXI_TAILPIPE_HEIGHT + (within(n, 420, 520) ? 1.5 : 0);
      const on = within(n, 30, 260) || within(n, 300, 700) || within(n, 760, 900);
      const kicked = KICKS.includes(n);
      if (kicked) trail.kick(car, y);
      if (n === 100) trail.kick(null, y);
      let step = n === 500 ? 0.5 : n === 640 ? 1 / 30 : DT;
      if (within(n, 1000, 1120)) {
        // The bank job's cut (game/bankjob.js L735-744): one kick as the robber sets off, a feed off
        // the sack for as long as they run, on the cut's own scaled clock.
        step = DT * (n < 1040 ? 1 : 0.25);
        sack.x += 0.05;
        if (n === 1000) trail.kick(sack, TAXI_TAILPIPE_HEIGHT);
        trail.feed(step, n < 1090, sack, TAXI_TAILPIPE_HEIGHT);
      } else {
        trail.feed(step, on, n === 650 ? null : car, y);
      }
      trail.update(step);
      if (n % every === 0 || kicked || n === 1000) out(n);
    }
    emit({ rng: num(rng.next()) });
  },

  /** The ground wash: five cop cars round a moving taxi, sirens, chases, a wreck, a skin, a stand-down. */
  coplights: async ({ emit }) => {
    stubDom();
    const { createCopLights } = await import('../../src/game/coplights.js');
    const scene = new THREE.Scene();
    const off = createCopLights(scene, { enabled: false });
    off.update([], { x: 0, z: 0 }, 0);
    emit({ off: { lit: off.state.lit, hunting: off.state.hunting, lamps: off.lights.length } });
    const lights = createCopLights(scene);
    const cars = [0, 1, 2, 3, 4].map(() => ({ x: 0, z: 0, crashed: false, siren: true, skin: null, chase: 0 }));
    const taxi = { x: 0, z: 0 };
    let time = 0;
    for (let n = 0; n < 600; n++) {
      time += DT;
      taxi.x = 10 * Math.sin(n * 0.01);
      taxi.z = n * 0.05 - 15;
      cars.forEach((car, k) => {
        car.x = 30 * Math.cos(n * 0.013 + k * 1.3) + k * 4 - 8;
        car.z = 25 * Math.sin(n * 0.017 + k * 0.9);
        car.siren = true;
      });
      cars[0].chase = within(n, 100, 300) ? 1.5 : 0;
      cars[1].siren = !within(n, 150, 250);
      cars[2].crashed = n >= 350;
      cars[3].skin = within(n, 200, 400) ? {} : null;
      cars[4].chase = n >= 420 ? 0.2 : 0;
      if (within(n, 480, 520)) for (const car of cars) car.siren = false;
      if (within(n, 540, 560)) {
        // Four cars the same distance off: the sort is stable, so the first two in the list win.
        cars[0].x = taxi.x + 5; cars[0].z = taxi.z;
        cars[1].x = taxi.x - 5; cars[1].z = taxi.z;
        cars[3].x = taxi.x; cars[3].z = taxi.z + 5;
        cars[4].x = taxi.x; cars[4].z = taxi.z - 5;
      }
      lights.update(n < 20 ? [] : n >= 580 ? cars.slice(0, 1) : cars, taxi, time);
      emit({
        n,
        lit: lights.state.lit,
        hunting: lights.state.hunting,
        names: lights.lights.map((l) => [l.red.name, l.blue.name]),
        lamps: lights.lights.map((l) => [...l.red.position.toArray(), l.red.intensity, ...l.blue.position.toArray(), l.blue.intensity].map(num)),
      });
    }
  },

  /** The off-screen police wash: a cruiser spiralling in and out of frame round a moving taxi. */
  sirenglow: async ({ emit }) => {
    stubDom();
    const { createSirenGlow, sirenWash } = await import('../../src/game/sirenglow.js');
    const { size, viewport, aspect, controller, camera, project } = await phoneCamera();
    const el = mkEl();
    const glow = withEls({ 'siren-glow': el }, () => createSirenGlow({ camera, viewport }));
    const police = { state: { lit: false, chasing: false, flash: 0, fade: 1 }, group: { position: new THREE.Vector3() } };
    const taxi = { x: 0, z: 0 };
    for (let n = 0; n < 900; n++) {
      taxi.x = 20 * Math.sin(n * 0.004);
      taxi.z = 15 * Math.cos(n * 0.003) - 15;
      controller.followXZ(taxi.x, taxi.z, DT, 3.2, aspect());
      camera.updateMatrixWorld();
      const r = 15 + 140 * (0.5 - 0.5 * Math.cos(n * 0.011));
      const a = n * 0.02;
      police.group.position.set(taxi.x + r * Math.cos(a), 0.04, taxi.z + r * Math.sin(a));
      police.state.flash += DT;
      police.state.lit = n >= 30 && !within(n, 400, 460);
      police.state.chasing = within(n, 200, 400) || n >= 650;
      police.state.fade = within(n, 500, 560) ? (n - 500) / 60 : within(n, 560, 600) ? undefined : 1;
      const cop = within(n, 700, 720) ? null : police;
      const cab = within(n, 730, 735) ? null : taxi;
      glow.update(cop, cab);
      const at = project(police.group.position.x, police.group.position.y, police.group.position.z);
      const wash = cop && cab
        ? sirenWash(police.state, at.x, at.y, size.w, size.h, Math.hypot(taxi.x - police.group.position.x, taxi.z - police.group.position.z))
        : null;
      emit({
        n,
        at: [num(at.x), num(at.y)],
        hidden: el.hidden,
        wash: wash ? [wash.x, wash.y, wash.radius, wash.red, wash.blue].map(num) : null,
        style: ['--siren-x', '--siren-y', '--siren-r', '--siren-red', '--siren-blue'].map((k) => el.props[k] ?? null),
      });
    }
  },

  /** The getaway's frame glow: the envelope up and down on wall time, the strobe on sim time. */
  robberyglow: async ({ emit }) => {
    stubDom();
    const { createRobberyGlow, stepLevel, frameWash } = await import('../../src/game/robberyglow.js');
    const size = { w: 852, h: 393 };
    const viewport = { width: () => size.w, height: () => size.h };
    const el = mkEl();
    const glow = withEls({ 'robbery-glow': el }, () => createRobberyGlow({ viewport }));
    let time = 0;
    let level = 0;
    for (let n = 0; n < 700; n++) {
      const wallDt = n === 250 ? 0.1 : n % 7 === 3 ? 1 / 30 : DT;
      time += within(n, 300, 360) ? wallDt * 0.18 : wallDt;
      const active = within(n, 20, 200) || within(n, 230, 236) || within(n, 400, 520);
      if (n === 450) { size.w = 393; size.h = 852; }
      if (n === 480) { size.w = 932; size.h = 430; }
      glow.update(wallDt, active, time);
      level = stepLevel(level, active, wallDt);
      const wash = frameWash(level, time);
      emit({
        n,
        hidden: el.hidden,
        level: num(level),
        wash: [wash.a.red, wash.a.blue, wash.b.red, wash.b.blue].map(num),
        style: ['--rob-w', '--rob-a', '--rob-b', '--rob-a2', '--rob-b2'].map((k) => el.props[k] ?? null),
      });
    }
  },

  /** The robber's line: open, read, tap through, done; the keys; a cancel; the markup missing. */
  robberline: async ({ run, emit }) => {
    stubDom();
    const { createRobberLine, ROBBER_LINES } = await import('../../src/game/robberline.js');
    const { speechLog } = await import('./_speechstub.mjs');
    const { makeRng } = await import('../../src/util/rng.js');
    const { size, viewport, controller, aspect, project } = await phoneCamera();
    const taxi = { x: 12, z: -7 };
    controller.cutTo(8, -4, controller.state.zoom, 0, aspect());
    const root = mkEl();
    const spot = mkEl();
    const body = mkEl();
    const keys = [];
    let done = 0;
    const wasBody = document.body;
    const wasListen = window.addEventListener;
    document.body = body;
    window.addEventListener = (type, fn) => { if (type === 'keydown') keys.push(fn); };
    const make = (els) => withEls(els, () => createRobberLine({
      viewport,
      taxi,
      project,
      pixelsPerUnit: () => viewport.height() / (2 * controller.viewZoom()),
      pickLine: (() => {
        const rng = makeRng(run + 419);
        return () => rng.pick(ROBBER_LINES);
      })(),
      onDone: () => { done += 1; },
    }));
    const line = make({ 'robber-talk': root, 'robber-spot': spot });
    const key = (code, repeat = false) => {
      let prevented = 0;
      keys[0]({ code, repeat, preventDefault() { prevented += 1; } });
      return prevented;
    };
    const act = (name, fn) => {
      const ret = fn() ?? null;
      emit({
        act: name,
        ret,
        open: line.isOpen(),
        body: body.classes.has('robber-talk'),
        spot: ['--sx', '--sy', '--r0', '--r1'].map((k) => spot.props[k] ?? null),
        done,
        speech: speechLog.splice(0).map((e) => ({ ...e, dt: e.dt === undefined ? null : num(e.dt), at: e.at ? e.at.map(num) : null })),
      });
    };
    const frames = (count, name) => { for (let k = 0; k < count; k++) act(name, () => line.update(DT)); };

    act('lines', () => ROBBER_LINES.join('|'));
    act('update-closed', () => line.update(DT));
    act('tap-closed', () => root.listeners.click());
    act('open', () => line.open());
    act('open-again', () => line.open());
    frames(30, 'update');
    act('tap-skip', () => root.listeners.click());
    frames(10, 'update');
    act('key-repeat', () => key('Space', true));
    act('key-other', () => key('KeyA'));
    act('resize', () => { size.w = 932; size.h = 430; controller.update(aspect()); });
    frames(3, 'update');
    act('key-enter', () => key('Enter'));
    act('update-after', () => line.update(DT));
    act('key-closed', () => key('Space'));

    taxi.x = -31; taxi.z = 22;
    act('open-2', () => line.open());
    frames(5, 'update');
    act('cancel', () => line.cancel());
    act('cancel-again', () => line.cancel());
    act('tap-after-cancel', () => root.listeners.click());

    taxi.x = 3; taxi.z = 40;
    controller.cutTo(0, 30, controller.state.zoom, 0, aspect());
    act('open-3', () => line.open());
    act('tap-skip', () => root.listeners.click());
    act('tap-dismiss', () => root.listeners.click());
    act('open-4', () => line.open());
    act('key-space', () => key('Space'));
    frames(2, 'update');
    act('key-space-2', () => key('Space'));

    // Its markup missing: every method a no-op and `open` answers false, which main.js reads as
    // "raise the alarm now" (L2018).
    const idle = make({});
    emit({ act: 'idle', open: idle.open(), isOpen: idle.isOpen(), update: idle.update(DT) ?? null, cancel: idle.cancel() ?? null, done });
    document.body = wasBody;
    window.addEventListener = wasListen;
  },

  /** The chase icon's model (not live under the docked HUD): up, cooling as the cop loses them, lost, up again, caught. */
  chasesiren: async ({ emit }) => {
    stubDom();
    let drawn = null;
    let draws = 0;
    globalThis.__traceRenderer = class {
      setPixelRatio() {} setSize() {} setClearColor() {}
      render(scene) { drawn = scene; draws += 1; }
    };
    let clock = 1000;
    const wasNow = performance.now;
    performance.now = () => clock;
    const { createChaseSiren } = await import('../../src/game/chasesiren.js');
    const el = mkEl();
    const siren = withEls({ 'chase-siren': el }, () => createChaseSiren());
    const canvas = el.children[0];
    siren.update(false);
    for (let n = 0; n < 400; n++) {
      clock += n === 60 ? 250 : n % 9 === 4 ? 33.4 : 16.7;
      const active = within(n, 10, 150) || within(n, 260, 330);
      const losing = within(n, 60, 120) ? (n - 60) / 60 : within(n, 120, 150) ? 1.2 : 0;
      siren.update(active, { losing, caught: n >= 330 });
      const group = drawn?.children.find((c) => c.isGroup) ?? null;
      const dome = group?.children[2].material.uniforms;
      const rays = group?.children[4];
      emit({
        n,
        on: siren.isOn(),
        classes: [el.classes.has('is-on'), el.classes.has('is-cooling')],
        aria: el.attributes['aria-hidden'] ?? null,
        opacity: canvas.style.opacity === undefined || canvas.style.opacity === '' ? null : num(Number(canvas.style.opacity)),
        draws,
        yaw: dome ? num(dome.uYaw.value) : null,
        flash: dome ? num(dome.uFlash.value) : null,
        rayOpacity: rays ? num(rays.children[0].children[0].material.opacity) : null,
        rayScale: rays ? rays.children.map((p) => num(p.scale.x)) : null,
        rotZ: group ? num(group.rotation.z) : null,
      });
    }
    performance.now = wasNow;
  },

  /** The cop's shout (not live: `copChat` is false): times out, loses its car, the run ends under it, a second cop. */
  copshout: async ({ emit }) => {
    stubDom();
    const { createCopShout, SHOUT_TITLE, SHOUT_LINE, SHOUT_SECONDS } = await import('../../src/game/copshout.js');
    const { speechLog } = await import('./_speechstub.mjs');
    const { viewport, project } = await phoneCamera();
    const root = mkEl();
    const shout = withEls({ 'cop-shout': root }, () => createCopShout({ project, viewport }));
    const out = (name) => emit({
      act: name,
      open: shout.state.open,
      left: num(shout.state.left),
      speech: speechLog.splice(0).map((e) => ({ ...e, dt: e.dt === undefined ? null : num(e.dt), at: e.at ? e.at.map(num) : null })),
    });
    emit({ consts: [SHOUT_TITLE, SHOUT_LINE, SHOUT_SECONDS] });
    const cop = { police: true, x: 5, z: 3 };
    const other = { police: true, x: -20, z: 14 };
    shout.update(DT); out('update-closed');
    shout.show(cop); out('show');
    for (let k = 0; k < 140; k++) { cop.x += 0.2; cop.z -= 0.05; shout.update(DT); out('update'); }
    shout.show(cop); out('show-2');
    for (let k = 0; k < 10; k++) { cop.x += 0.2; shout.update(DT); out('update'); }
    cop.police = false; cop.x = 400;
    shout.update(DT); out('recycled');
    cop.police = true; cop.x = 9;
    shout.show(cop); out('show-3');
    for (let k = 0; k < 5; k++) { shout.update(DT); out('update'); }
    shout.show(other); out('show-other');
    for (let k = 0; k < 5; k++) { other.z += 0.3; shout.update(DT); out('update'); }
    shout.update(DT, { over: true }); out('over');
    shout.update(DT); out('update-after');
  },
};
