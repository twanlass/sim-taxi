/**
 * The scene set of tools/storytrace.mjs: the robbery's opening cut (game/bankjob.js) and the police
 * helicopter (game/policeheli.js). The Swift twin is
 * native/RocketRides/tools/storytrace/SceneTrace.swift; every script below is written there again
 * line for line.
 *
 * The bank is the baked one (native/RocketRides/Data/story.json `bank`, city seed 71624), so both
 * sides plan off the same site; the three places the cab is stopped are `bankjob.stops` there.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { THREE, num, f32, pose, instances, stubDom } from './_common.mjs';

const DT = 1 / 60;
const STORY = JSON.parse(readFileSync(fileURLToPath(new URL('../../native/RocketRides/Data/story.json', import.meta.url)), 'utf8'));
const xz = (p) => [num(p.x), num(p.z)];

/** The phone's frame and the play camera as main.js builds them, in free driving. */
async function phoneCamera(x, z) {
  const { createCityCamera, PLAY_ZOOM, PHONE_PX_PER_UNIT, QUARTER_VIEW, LOCO_PUNCH } = await import('../../src/game/camera.js');
  const size = { w: 852, h: 393 };
  const aspect = () => size.w / size.h;
  const controller = createCityCamera(aspect(), {
    zoom: PLAY_ZOOM,
    target: [x, z],
    fit: () => (size.h / (2 * PLAY_ZOOM * PHONE_PX_PER_UNIT)) * (1 / QUARTER_VIEW.zoom),
  });
  // A player still holding Loco Mode as they pulled up: the cut lets the punch go.
  controller.state.punch = LOCO_PUNCH;
  controller.update(aspect());
  return { controller, aspect };
}

/** Every joint a pose turns, in the order the trace prints them. */
const JOINTS = ['person-rig', 'chest', 'torso', 'legL', 'legR', 'armL', 'armR', 'shinL', 'shinR', 'foreL', 'foreR', 'bagPivot'];
const figure = (p) => ({
  group: pose(p.group),
  joints: JOINTS.map((n) => pose(p.group.getObjectByName(n))),
  mask: p.group.getObjectByName('mask').visible,
  sleeve: num(p.group.getObjectByName('armL').material.color.r),
});

/** The cars stopped round the bank (the world is frozen for the cut): one parked across the run. */
const CARS = [
  { x: 54, z: -57.2, yaw: -Math.PI / 2, isTruck: false },
  { x: 54, z: -45, yaw: -Math.PI / 2, isTruck: true },
  { x: 46.5, z: -67, yaw: 0, isTruck: false },
  { x: 20, z: -20, yaw: 0.4, isTruck: false },
];

/** The cab at one of the baked stops, as the sim car the cut reads. */
const cab = (name) => ({ ...STORY.bankjob.stops[name], isTaxi: true });

async function bankJobRig(stop, run) {
  stubDom();
  const { createBankJob } = await import('../../src/game/bankjob.js');
  const { createCashTrail } = await import('../../src/game/cashtrail.js');
  const { createPerson } = await import('../../src/geometry/person.js');
  const { makeRng } = await import('../../src/util/rng.js');
  const scene = new THREE.Scene();
  const site = STORY.bank;
  const taxi = cab(stop);
  const cars = [...CARS, taxi];
  const { controller, aspect } = await phoneCamera(taxi.x, taxi.z);
  const cashTrail = createCashTrail(scene, makeRng(run + 211));
  const plays = [];
  let door = null;
  const job = createBankJob({
    scene, site, cashTrail, controller,
    setDoor: (side, angle) => { door = [num(side), num(angle)]; },
    play: (name, x = null, z = null) => plays.push([name, num(x), num(z)]),
    scenery: false, skippable: false, classicFraming: false, cars,
  });
  // The bank rider's pin: the figure stands inside it, offset from it, as the fare board builds one.
  const pin = new THREE.Group();
  pin.position.set(job.home.x + 0.3, 0.2, job.home.z - 0.4);
  const standing = createPerson({ pickable: null });
  pin.add(standing.group);
  scene.add(pin);
  const fare = { slot: { passenger: { group: pin, standing } }, boardingSide: null };
  const spot = scene.getObjectByName('bank-bystander');
  const tilt = spot.getObjectByName('bank-bystander-tilt');
  const out = (n, extra = {}) => {
    const s = job.state();
    const notes = instances(cashTrail.mesh);
    const bricks = instances(cashTrail.bundleMesh);
    return {
      n,
      state: { cut: s.cut && { t: num(s.cut.t), done: s.cut.done, runFor: num(s.cut.runFor) }, bystander: s.bystander },
      running: job.running(),
      cam: [num(controller.state.target.x), num(controller.state.target.z), num(controller.state.zoom), num(controller.state.punch)],
      alarm: { v: job.alarm.visible, c: job.alarm.material.color.toArray().map(num), glow: num(job.alarm.userData.bloomScale) },
      spot: pose(spot),
      tilt: pose(tilt),
      bystander: figure(job.bystander),
      robber: { v: pin.visible, side: num(fare.boardingSide), figure: figure(standing) },
      door,
      plays: plays.slice(),
      fade: job.fadePoints().map(xz),
      trail: { live: cashTrail.live(), bundles: cashTrail.bundles(), notes, bricks },
      ...extra,
    };
  };
  return { job, fare, taxi, controller, aspect, out, plays, home: job.home, along: job.along };
}

/** The cut start to finish from one stop, then the world back: the line, the release, the slam. */
async function cutFrom(stop, { run, emit, every }) {
  const rig = await bankJobRig(stop, run);
  const { job, fare, taxi, aspect, out } = rig;
  emit({ home: xz(rig.home), along: xz(rig.along) });
  let inAt = null;
  let n = 0;
  for (; n < 30; n++) {
    job.tick(DT, { alarm: false, aspectRatio: aspect(), narrow: true });
    if (n % every === 0) emit(out(n));
  }
  job.begin(fare, taxi, (f, at) => { inAt = [f === fare, num(at.x), num(at.z)]; });
  emit(out(n, { begun: true }));
  let marks = '';
  for (n += 1; job.running(); n++) {
    const done = job.update(DT, aspect());
    const mark = `${rig.plays.length}|${job.state().bystander}|${done}`;
    if (n % every === 0 || mark !== marks) emit(out(n, { done, inAt }));
    marks = mark;
  }
  emit(out(n, { inAt, end: true }));
  // The robber's line: the world stays stopped, nothing ticks.
  n += 90;
  job.release();
  let phase = '';
  for (let k = 0; k < 760; k++, n++) {
    job.tick(DT, { alarm: k < 700, aspectRatio: aspect(), narrow: true });
    const s = job.state().bystander;
    if (k % every === 0 || s !== phase) emit(out(n));
    phase = s;
  }
  emit(out(n, { fade: job.fadePoints().map(xz) }));
}

export const scenarios = {
  /** The pure half: the run planned from many poses, round the block and round the stopped cars. */
  'bankjob-plan': async ({ emit }) => {
    stubDom();
    const { planRun, cutShot, frameCut, wayRound, aroundBlock, carObstacle } = await import('../../src/game/bankjob.js');
    const site = STORY.bank;
    const poses = [
      cab('toward'), cab('away'), cab('round'),
      { x: 60, z: -50, yaw: 2.5 }, { x: 52.2, z: -60, yaw: 0.3 }, { x: 36, z: -58, yaw: Math.PI / 2 },
      { x: 45, z: -49, yaw: Math.PI }, { x: 45, z: -66.2, yaw: -0.2 }, { x: 70, z: -80, yaw: 1 },
    ];
    for (const [k, taxi] of poses.entries()) {
      for (const cars of [[], [...CARS, taxi]]) {
        const plan = planRun(site, taxi, cars);
        const shot = cutShot(site, taxi, plan);
        emit({
          k, cars: cars.length,
          plan: {
            home: xz(plan.home), toBy: xz(plan.toBy), side: plan.side, run: xz(plan.run), inside: xz(plan.inside),
            contact: xz(plan.contact), legs: plan.legs.map(([a, b]) => [...xz(a), ...xz(b)]),
          },
          shot: { slide: num(shot.slide), landing: xz(shot.landing), frame: shot.frame.map((p) => [num(p.x), num(p.y), num(p.z)]) },
          wide: Object.values(frameCut(shot.frame, 852 / 393)).map(num),
          tall: Object.values(frameCut(shot.frame, 393 / 852)).map(num),
        });
      }
    }
    // The visibility graph on its own: a block, a truck and a car in the way, and the ends inside.
    const truck = carObstacle({ x: 54, z: -45, yaw: 0.7, isTruck: true });
    const car = carObstacle({ x: 56, z: -52, yaw: 2, len: 4, wid: 2 });
    const legs = [
      [{ x: 50, z: -40 }, { x: 60, z: -50 }], [{ x: 54, z: -45 }, { x: 60, z: -50 }], [{ x: 30, z: -57 }, { x: 60, z: -58 }],
      [{ x: 40, z: -50 }, { x: 52, z: -66 }], [{ x: 58, z: -40 }, { x: 52, z: -60 }],
    ];
    for (const [a, b] of legs) {
      emit({
        a: xz(a), b: xz(b),
        way: wayRound(a, b, [truck, car]).map(xz),
        block: aroundBlock(site.block, a, b).map(xz),
        corners: truck.corners.map(xz),
      });
    }
  },

  /**
   * The fare board's figure (Game/FarePerson.swift) through the poses the story asks of it: the
   * robber's hands-up `surrender` at the drop-off (game/arrest.js) facing every way, with a duffel
   * hung and without, between a `rest` and a `wave`. Euler angles as the web leaves them.
   */
  'fare-poses': async ({ emit }) => {
    stubDom();
    const { createPerson } = await import('../../src/geometry/person.js');
    const p = createPerson();
    const e = (o) => o.rotation.toArray().slice(0, 3).map(num);
    const at = (n) => p.group.getObjectByName(n);
    const out = (k, call) => emit({
      k, call,
      group: { p: p.group.position.toArray().map(num), r: e(p.group), s: num(p.group.scale.x), v: p.group.visible },
      joints: ['chest', 'legL', 'legR', 'armL', 'armR', 'shinL', 'shinR', 'foreL', 'foreR', 'bagPivot'].map((n) => e(at(n))),
      opacity: num(p.meshes[0].material.opacity),
    });
    out(0, 'create');
    let k = 1;
    for (const bag of [null, 'duffel']) {
      p.setLuggage(bag);
      for (let n = 0; n < 90; n++, k++) {
        const t = n * 0.0731;
        const a = n * 0.53;
        p.surrender(t, Math.sin(a) * (1 + n * 0.1), Math.cos(a) * 2 - 0.4);
        out(k, 'surrender');
      }
      p.rest(); out(k++, 'rest');
      p.wave(1.3); out(k++, 'wave');
      p.surrender(0.4, -1, 0); out(k++, 'surrender');
    }
  },

  /** The cut from the cab stopped short of the junction, in the lane toward it. */
  'bankjob-toward': async ({ run, emit, every }) => cutFrom('toward', { run, emit, every }),
  /** ...in the lane away from it: the landing is pulled short of the cab. */
  'bankjob-away': async ({ run, emit, every }) => cutFrom('away', { run, emit, every }),
  /** ...round the corner on the cross street: the robber runs round the bank's block. */
  'bankjob-round': async ({ run, emit, every }) => cutFrom('round', { run, emit, every }),

  /**
   * The alarm on its own, then a cut skipped in its lead-in (the robber never seen, the bystander put
   * straight down), then the world back on a desktop (the camera glides home).
   */
  'bankjob-skip': async ({ run, emit, every }) => {
    const rig = await bankJobRig('toward', run);
    const { job, fare, taxi, aspect, out } = rig;
    let n = 0;
    for (; n < 100; n++) {
      job.tick(DT, { alarm: n < 70 || n >= 85, aspectRatio: aspect(), narrow: true });
      if (n % every === 0 || n === 70 || n === 85) emit(out(n));
    }
    let inAt = null;
    job.begin(fare, taxi, (f, at) => { inAt = [num(at.x), num(at.z)]; });
    for (let k = 0; k < 20; k++, n++) {
      job.update(DT, aspect());
      if (k % every === 0) emit(out(n));
    }
    job.skip();
    emit(out(n, { inAt, skipped: true, again: job.update(DT, aspect()) }));
    job.release();
    let phase = '';
    for (let k = 0; k < 700; k++, n++) {
      job.tick(DT, { alarm: true, aspectRatio: aspect(), narrow: false });
      const s = job.state().bystander;
      if (k % every === 0 || s !== phase) emit(out(n));
      phase = s;
    }
  },

  /**
   * The helicopter's sorties: called in on a moving cab, the cab stopping under it, the arrest's
   * corner and the robber on the kerb, the car that takes them, peeling off, a target found again on
   * the way out, home; and a second sortie from a fresh side.
   */
  'policeheli-sorties': async ({ run, every, emit }) => {
    stubDom();
    const { createPoliceHeli } = await import('../../src/game/policeheli.js');
    const { makeRng } = await import('../../src/util/rng.js');
    const { lampOverSnow } = await import('../../src/util/geo.js');
    const scene = new THREE.Scene();
    const heli = createPoliceHeli(scene, makeRng(run + 457), {
      groundY: (x, z) => (x > 20 && x < 40 ? 1.2 + 0.01 * z : 0),
      classic: false,
    });
    const g = heli.group;
    const mainHub = g.getObjectByName('policeHelicopter-main-hub');
    const tailHub = g.getObjectByName('policeHelicopter-tail-hub');
    const op = (name) => num(g.getObjectByName(name).material.opacity);
    const beam = heli.light.getObjectByName('heliBeam');
    const pool = heli.light.getObjectByName('heliPool');
    const shade = heli.light.getObjectByName('heliShade');
    const taxi = { x: -40, z: 30, yaw: 0, v: 0 };
    const cop = { x: 10, z: -5, yaw: 0, v: 0 };
    const target = (n) => {
      if (n < 60) return null;
      if (n < 900) return { x: taxi.x, z: taxi.z, yaw: taxi.yaw, moving: taxi.v > 1 };
      if (n < 930) return { x: 22.5, z: -11.25 };
      if (n < 1500) return { x: 24, z: -9 };
      if (n < 1860) return { x: cop.x, z: cop.z, yaw: cop.yaw, moving: cop.v > 1 };
      if (n >= 1950 && n < 2000) return { x: cop.x, z: cop.z, yaw: cop.yaw, moving: cop.v > 1 };
      if (n >= 2700 && n < 2900) return { x: -10, z: 15 };
      return null;
    };
    let mode = '';
    for (let n = 0; n < 3300; n++) {
      // The cab: away along the street, a turn, a stop at the lights, off again.
      taxi.v = n < 500 ? 9 : n < 560 ? 0.5 : n < 900 ? 11 : 0;
      taxi.yaw = n < 300 ? 0 : n < 380 ? ((n - 300) / 80) * (Math.PI / 2) : n < 700 ? Math.PI / 2 : Math.PI / 2 + 0.5 * Math.sin((n - 700) * 0.03);
      taxi.x += Math.cos(taxi.yaw) * taxi.v * DT;
      taxi.z += -Math.sin(taxi.yaw) * taxi.v * DT;
      if (n >= 1500) {
        cop.v = n < 1520 ? 0.5 : 7;
        cop.yaw = -0.6 + 0.002 * (n - 1500);
        cop.x += Math.cos(cop.yaw) * cop.v * DT;
        cop.z += -Math.sin(cop.yaw) * cop.v * DT;
      }
      const dark = n < 1200 ? 0 : n < 2000 ? 0.6 : 1.4;
      heli.update(DT, target(n), { dark });
      const s = heli.state;
      if (n % every !== 0 && s.mode === mode) continue;
      mode = s.mode;
      emit({
        n,
        state: {
          mode: s.mode, sorties: s.sorties, t: num(s.t), x: num(s.x), y: num(s.y), z: num(s.z), vx: num(s.vx), vz: num(s.vz),
          yaw: num(s.yaw), roll: num(s.roll), pitch: num(s.pitch), rotor: num(s.rotor), fade: num(s.fade), light: num(s.light),
          aim: xz(s.aim), seen: s.seen && xz(s.seen),
        },
        busy: heli.busy(),
        loud: num(heli.loudness(taxi.x, taxi.z)),
        heli: {
          v: g.visible, p: g.position.toArray().map(num), q: g.quaternion.toArray().map(num),
          main: num(mainHub.rotation.y), tail: num(tailHub.rotation.z),
          body: op('policeHelicopter-body'), mainDisc: op('policeHelicopter-main-disc'), tailDisc: op('policeHelicopter-tail-disc'),
          lens: op('policeHelicopter-lens'), lensScale: num(g.getObjectByName('policeHelicopter-lens').scale.x),
          halo: op('policeHelicopter-tail-lamp-red-glow'), core: op('policeHelicopter-tail-lamp-blue-core'),
          lamps: [g.getObjectByName('policeHelicopter-tail-lamp-red').visible, g.getObjectByName('policeHelicopter-tail-lamp-blue').visible],
          beacon: g.getObjectByName('policeHelicopter-beacon').visible,
        },
        light: {
          v: heli.light.visible,
          beam: pose(beam), pool: pose(pool), shade: pose(shade),
          strength: [beam, pool, shade].map((m) => num(m.material.uniforms.uStrength.value)),
          snow: num(lampOverSnow()),
        },
      });
    }
  },
};
