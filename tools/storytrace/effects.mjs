/**
 * The effects set of tools/storytrace.mjs: the banknotes (game/cashtrail.js), the cop cars' ground
 * wash (game/coplights.js) and the two frame glows (game/sirenglow.js, game/robberyglow.js). The
 * Swift twin is native/RocketRides/tools/storytrace/EffectsTrace.swift; every script below is
 * written there again line for line.
 */
import { THREE, num, f32, instances, stubDom } from './_common.mjs';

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
    const { createCashTrail, TRAIL_SCALE } = await import('../../src/game/cashtrail.js');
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
      if (kicked) trail.kick(car, y, TRAIL_SCALE);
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
        trail.feed(step, on, n === 650 ? null : car, y, TRAIL_SCALE);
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
    el.hidden = true; // index.html: <div id="siren-glow" hidden>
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
      // The fade (a cruiser dissolving on at the map edge, then `fade` unset) while it is off screen on patrol.
      police.state.fade = within(n, 100, 160) ? (n - 100) / 60 : within(n, 160, 200) ? undefined : 1;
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
    el.hidden = true; // index.html: <div id="robbery-glow" hidden>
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
};
