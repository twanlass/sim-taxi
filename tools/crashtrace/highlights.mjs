// game/highlights.js: what the reel's spotter calls a move, the shelf that lifts clips off the tape,
// and the reel that cuts them together.
//   1. `watch`: hand-written drives (this file writes every step into the input, so both sides read
//      the same numbers), one per kind of move and per way of not being one.
//   2. `edit`: pickBest, planCuts and reelRate over moments of every kind.
//   3. `reel`: a tape over a taxi, a wheel, a car that only joins half way and a pool, with moments
//      added as it drives. The reel then plays a lap and a half on uneven wall steps, is made
//      wide and redrawn, rewound, and stopped. Each sample: the camera calls, the scrubs, the pool
//      and the nodes as drawn.
import * as THREE from 'three';
import fs from 'node:fs';
import { setHeightField } from '../../src/game/sightline.js';
import { createTape } from '../../src/game/replay.js';
import { createWreckage } from '../../src/game/wreckage.js';
import { createReel, createShelf, createSpotter, pickBest, planCuts, reelRate, wreckMoment } from '../../src/game/highlights.js';

const DT = 1 / 60;
const rad = (deg) => (deg * Math.PI) / 180;
const straight = (t) => ({ x: 20 * t, z: 0, yaw: 0 });
const oncoming = (lateral, extra = () => ({})) => (t) => ({ x: 40 - 8 * t, z: lateral, yaw: Math.PI, ...extra(t) });
const dodge = (t) => {
  const k = Math.min(1, Math.max(0, (t - 0.9) / 0.4));
  return { x: 20 * t, z: -2.6 * k, yaw: k > 0 && k < 1 ? Math.atan2(2.6 / 0.4, 20) : 0 };
};
const flick = (t) => (t > 0.9 && t < 1.3 ? 0.5 : 0);
const slide = (deg, seconds, drifts) => (t) => {
  const on = t > 1 && t < 1 + seconds;
  return { x: 18 * t, z: 0, yaw: on ? rad(deg) : 0, drifts: t >= 1 + seconds ? drifts : 0 };
};
const hop = (from, kind, big, base = straight) => (t) => {
  const p = base(t);
  const at = 20 * from;
  const travelled = 20 * t;
  return { ...p, travelled, hopLen: 16, hopFrom: travelled > at && travelled < at + 16 ? at : null, hopKind: kind, hopBig: big };
};
const tail = (closest) => (t) => ({ x: 20 * t - closest - 6 * Math.abs(t - 2.5), z: 0, yaw: 0 });

const CASES = {
  dodge: { s: 3, path: dodge, cars: [oncoming(0)], stick: flick },
  unsteered: { s: 3, path: dodge, cars: [oncoming(0)] },
  passed: { s: 3, path: straight, cars: [oncoming(2.6)], stick: flick },
  threaded: { s: 3, path: straight, cars: [oncoming(2.6), oncoming(-2.6)], stick: flick },
  gloved: { s: 3, path: dodge, cars: [oncoming(0, (t) => ({ gloved: t > 1.3 }))], stick: flick },
  truck: { s: 3, path: dodge, cars: [oncoming(0, () => ({ isTruck: true }))], stick: flick },
  sideways: { s: 3, path: (t) => ({ ...slide(40, 1.4, 1)(t), x: 20 * t }), cars: [oncoming(3)], stick: flick },
  crashed: { s: 3, path: dodge, cars: [oncoming(0)], stick: flick, calls: [[40 / 28, 'bumped']] },
  cutscene: { s: 3, path: dodge, cars: [oncoming(0)], stick: flick, live: (t) => t < 1.2 },
  scrape: { s: 3, path: straight, calls: [[1, 'bumped', { v: 20, slant: 0.3, stalled: false }]] },
  square: { s: 3, path: straight, calls: [[1, 'bumped', { v: 20, slant: 0.9, stalled: false }]] },
  scrapeCrash: { s: 3, path: straight, calls: [[1, 'bumped', { v: 20, slant: 0.3, stalled: false }], [1.3, 'bumped']] },
  drift: { s: 3, path: slide(50, 0.6, 1) },
  unpaid: { s: 3, path: slide(50, 0.6, 0) },
  lateKick: { s: 3, path: (t) => ({ ...slide(50, 0.6, 0)(t), drifts: t >= 1.95 ? 1 : 0, driftTier: 3, kickCharge: 2 }) },
  longDrift: { s: 9, path: slide(50, 6, 1) },
  dropMid: { s: 3, path: slide(50, 0.6, 1), calls: [[1.4, 'dropped', 24, null]] },
  dropAfter: { s: 3, path: slide(50, 0.6, 1), calls: [[2, 'dropped', 24, null]] },
  dropBefore: { s: 3, path: slide(50, 0.6, 1), calls: [[0.6, 'dropped', 24, null]] },
  buzzer: { s: 3, path: straight, calls: [[1.5, 'dropped', 24, 2.1]] },
  plainDrop: { s: 3, path: straight, calls: [[1.5, 'dropped', 24, 40]] },
  bigAir: { s: 3, path: hop(1, 'loco', true) },
  flatHop: { s: 3, path: hop(1, 'loco', false) },
  crushOne: { s: 3, path: hop(1, 'loco', true), calls: [[1.7, 'crushed', 1]] },
  crushThree: { s: 3, path: hop(1, 'loco', true), calls: [[1.7, 'crushed', 3]] },
  driftAir: { s: 4, path: (t) => ({ ...hop(1.9, 'loco', true)(t), ...slide(50, 0.6, 1)(t), x: 20 * t }) },
  lateAir: { s: 5, path: (t) => ({ ...hop(2.8, 'loco', true)(t), ...slide(50, 0.6, 1)(t), x: 20 * t }) },
  mega: { s: 3, path: hop(1, 'bridge', true) },
  shaken: { s: 5, path: straight, cars: [tail(3.6)], chase: true, calls: [[4, 'lost', 1]] },
  never: { s: 5, path: straight, cars: [tail(20)], chase: true, calls: [[4, 'lost', 1]] },
  caught: { s: 5, path: straight, cars: [tail(3.6)], chase: true },
  smashed: { s: 3, path: straight, calls: [[1, 'smashed', 'Roadworks', 22, 0.7]] },
  teleport: { s: 3, path: (t) => ({ ...slide(50, 0.6, 1)(t), x: 18 * t + (t > 1.3 ? 60 : 0) }) },
};
const TAXI = { x: 0, z: 0, yaw: 0, drifts: 0, travelled: 0, driftTier: 1, kickCharge: 0, hopFrom: null, hopLen: 0, hopKind: null, hopBig: false };
const steps = ({ s, path, cars = [], stick = () => null, live = () => true, calls = [] }) => {
  const out = [];
  for (let k = 0; k * DT <= s; k++) {
    const t = k * DT;
    out.push({
      t, taxi: { ...TAXI, ...path(t) }, stick: stick(t), live: live(t),
      cars: cars.map((c) => ({ gloved: false, isTruck: false, ...c(t) })),
      calls: calls.filter((c) => Math.abs(c[0] - t) < DT / 2).map((c) => ({ name: c[1], args: c.slice(2) })),
    });
  }
  return out;
};
const flat = (m) => [m.kind, m.score, m.from, m.to, m.peak, m.label, m.value, m.covers ?? null, Boolean(m.held)];

const KINDS = ['air', 'drift', 'near', 'drop', 'smash', 'cops'];
const moment = (kind, score, peak, extra = {}) => ({ kind, score, peak, from: peak - 1, to: peak + 1, label: kind, value: '', ...extra });

export default function run(t) {
  const baked = JSON.parse(fs.readFileSync(new URL('../../native/RocketRides/Data/fares.json', import.meta.url)));
  const raw = Buffer.from(baked.field.heights, 'base64');
  setHeightField({ ...baked.field, heights: new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4) });
  const cases = Object.entries(CASES).map(([name, c]) => ({ name, chase: Boolean(c.chase), steps: steps(c) }));
  t.input({ cases });

  // 1. The spotter.
  let frame = 0;
  for (const c of cases) {
    const out = [];
    const spotter = createSpotter({ onMoment: (m) => out.push(flat(m)), onClaim: (w) => out.push(['claim', w.score, w.label, w.value]) });
    const taxi = { isTaxi: true };
    const cars = c.steps[0].cars.map(() => ({}));
    for (const s of c.steps) {
      Object.assign(taxi, s.taxi);
      s.cars.forEach((p, k) => Object.assign(cars[k], p));
      for (const { name, args } of s.calls) spotter[name](s.t, ...args.map((a) => a ?? undefined));
      spotter.update(s.t, taxi, [taxi, ...cars], s.live, s.stick, c.chase ? cars : null);
    }
    t.emit(frame++, { name: c.name, out });
  }

  // 2. The edit.
  const crowd = [1, 0.95, 0.9, 0.85, 0.8, 0.5, 0.6, 0.6].map((s, k) => moment(KINDS[[2, 2, 2, 2, 2, 1, 0, 4][k]], s, k * 5));
  const plan = (list) => planCuts(list).map((c) => [c.moment.kind, c.moment.peak, c.from, c.to, c.tight]);
  t.emit(100, {
    best: pickBest(crowd).map((m) => m.peak), cuts: plan(pickBest(crowd)), wreck: plan([...crowd.slice(0, 7), wreckMoment(50, 1.2, 30)]), alone: plan([wreckMoment(50, 0.6, 20)]), one: plan(crowd.slice(0, 1)), two: plan(crowd.slice(4, 6)), none: plan([]),
    rate: [-1, -0.3, -0.1, 0, 0.05, 0.2, 0.9].map((u) => reelRate(u, { slow: 0.3, ramp: 0.2 })),
  });

  // 3. The reel.
  const events = [];
  const scene = new THREE.Scene();
  const box = new THREE.BoxGeometry();
  const mat = new THREE.MeshStandardMaterial();
  const N = 5;
  const pool = new THREE.InstancedMesh(box.clone(), mat, N);
  pool.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  pool.setColorAt(0, new THREE.Color(1, 1, 1));
  pool.geometry.setAttribute('aAlpha', new THREE.InstancedBufferAttribute(new Float32Array(N), 1));
  scene.add(pool);
  const taxi = new THREE.Group();
  const wheel = new THREE.Mesh(box, mat);
  taxi.add(wheel);
  const guest = new THREE.Group();
  const clouds = new THREE.Group();
  scene.add(taxi, guest, clouds);
  const roots = [taxi];
  const tape = createTape(scene, { roots });
  const shelf = createShelf(tape);
  let ratio = 0.6;
  const controller = {
    state: { target: { x: 3, z: -2 }, zoom: 20, set shake(v) { events.push(['shake=', v]); } },
    viewZoom: () => 26,
    cutTo: (x, z, zoom, yaw, r, pitch) => events.push(['cutTo', x, z, zoom, yaw, r, pitch ?? null]),
  };
  const thrown = new THREE.Vector3();
  const reel = createReel({
    tape, shelf, controller, wreckage: createWreckage({}), taxiGroup: taxi, aspect: () => ratio, hide: () => [clouds],
    scrub: [{ seek: (u) => { thrown.set(2 + 9 * Math.max(0, u ?? 0), 1, -4); events.push(['scrub', u ?? null]); } }],
    thrown: () => thrown,
    onCut: (m, k) => events.push(['cut', k, m?.label ?? null]),
    blocked: (x, y, z, dir) => dir.x > 0.6 && y < 1,
  });
  const write = (f) => {
    const a = pool.instanceMatrix.array;
    pool.count = 2 + (Math.floor(f / 40) % 4);
    for (let k = 0; k < N; k++) {
      const yaw = 0.05 * f + k;
      const s = k === 1 && f % 90 < 30 ? 0 : 0.5 + 0.1 * k;
      a.set([Math.cos(yaw) * s, 0, -Math.sin(yaw) * s, 0, 0, s, 0, 0, Math.sin(yaw) * s, 0, Math.cos(yaw) * s, 0, 0.2 * f - k, 0.3, k - 0.1 * f, s ? 1 : 0], k * 16);
      pool.instanceColor.array.set([0.5 + 0.01 * k, (f % 50) / 50, 1 - 0.1 * k], k * 3);
      pool.geometry.attributes.aAlpha.array[k] = ((f + k * 9) % 60) / 60;
    }
    const tt = f / 60;
    taxi.position.set(-20 + 5 * tt, Math.max(0, 2 * Math.sin(tt)), 6 - 2 * tt);
    taxi.rotation.set(0.02 * Math.sin(f * 0.2), 0.3 + 0.004 * f, 0, 'YXZ');
    wheel.rotation.x = -0.4 * f;
    guest.position.set(tt, 0, 0);
    guest.visible = f % 100 > 20;
  };
  const sample = (at, extra = {}) => {
    const p = reel.progress();
    t.emit(at, {
      events: events.splice(0), progress: p ? [p.cut, p.of, p.t, p.laps, p.view?.yaw ?? null, p.view?.pitch ?? null] : null,
      clips: shelf.clips().map((m) => [m.label, m.score, m.from, m.to]), clouds: clouds.visible, ...extra,
    }, {
      pool: { count: pool.count, m: Array.from(pool.instanceMatrix.array), c: Array.from(pool.instanceColor.array), al: Array.from(pool.geometry.attributes.aAlpha.array) },
      nodes: [taxi, wheel, guest].map((n) => t.node(n)),
    });
  };
  t.seedRandom(57);
  const at = {
    100: moment('near', 0.9, 1.4, { label: 'first' }),
    200: moment('air', 0.8, 3, { label: 'beaten' }),
    215: moment('drift', 1, 3.2, { label: 'beats it' }),
    400: moment('cops', 1, 6.3, { label: '', held: true }),
    640: moment('drop', 1.05, 10.2, { label: 'drop' }),
    720: moment('smash', 0.7, 11.8, { label: 'cut short' }),
    725: wreckMoment(725 / 60, 0.6, 30),
    690: moment('smash', 1.2, 10.9, { label: 'beside', also: { x: 24, z: -20 } }),
  };
  for (let f = 0; f <= 730; f++) {
    if (f === 300) roots.push(guest);
    write(f);
    tape.record(f / 60);
    if (at[f]) shelf.add(at[f]);
    if (f === 560) shelf.claim({ score: 1.1, label: 'Lost the cops', value: '4s chase' });
    shelf.update(f / 60);
    if (f % 60 === 0) sample(1000 + f);
  }
  shelf.flush(13);
  const pending = [shelf.pending()];
  for (let f = 731; f <= 800; f++) {
    write(f);
    tape.record(f / 60);
    shelf.update(f / 60);
    if (f % 10 === 0) pending.push(shelf.pending());
  }
  sample(1999, { pending });
  sample(2000, { started: reel.start() });
  let wall = 0;
  let step = 0;
  for (; reel.progress().laps < 1 && step < 3000; step++) {
    wall = step % 7 === 0 ? 1 / 30 : step % 11 === 0 ? 0.004 : 1 / 60;
    sample(3000 + step, { more: reel.update(wall) });
  }
  ratio = 1.6;
  reel.redraw();
  sample(8000);
  for (let k = 0; k < 200; k++) reel.update(1 / 60);
  sample(8001);
  reel.rewind();
  sample(8002);
  reel.stop();
  sample(8003);
}
