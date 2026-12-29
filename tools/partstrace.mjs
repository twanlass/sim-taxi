/**
 * The shop parts' trace, for diffing the native port against (docs/native.md). The web half of
 * `native/RocketRides/tools/partstrace`, which writes the same lines from Game/*.swift.
 *
 *   node tools/partstrace.mjs [--out partstrace-web.jsonl] [--flex partstrace-flex.json]
 *   native/RocketRides/tools/partstrace/build.sh && native/RocketRides/build/parts/partstrace \
 *       native/RocketRides/Data/sim.json native/RocketRides/Data/fares.json partstrace-flex.json all -people classic > partstrace-native.jsonl
 *   node tools/partstrace.mjs --diff partstrace-web.jsonl partstrace-native.jsonl
 *
 * `all` can be one scenario's name, and `--only` that name here. `-people classic` because the app has block people.
 *
 * City 296, real ambient traffic, and the real fare board, under faretrace's scripted driver: the taxi is
 * placed down the lane toward the next junction of its route, so it meets traffic at speed without either
 * side having to agree on how it steers. The drawn taxi rocks and hops to a formula, which is what the
 * parts' springs are fed. Each scenario wears its own parts (SCENARIOS); each line is one frame:
 *
 *   ev      every part's events since the last line, in order
 *   cars    the thrown and the stunned: place, knock and how they lie
 *   glove   its stretch and hang, the fist in the world, and points off the bent coil
 *   magnet  the rock, the arc, the beam
 *   eject   the seat in the world, points off its bent coil, the flame, the bang, and points off the air behind
 *   jet     the rocket engine in the world, and which flame is up and its size
 *   goose   its pose, points off the bent neck, the bill, and the squawk's notes and rings
 *   dog     points off its bent ears and tongue, driven at a speed that comes and goes, with a drift in it
 *   slobber the drops, strings and splats off the tongue
 *   oil     the plate, nozzle and stream, the slicks and points off their drawing, and the taxi's own spin
 *   paint   the paint exhaust: its color, the map once a second, the blobs in the air;
 *   mohawk  points off its bent hair, driven at a speed that comes and goes; fez its tassel, the same way
 *   disco   its spin and stars;  slide  the chrome wheels' flares
 *   figs    every figure on the board: place, turn, scale, limbs
 *
 * `--diff` compares strings and booleans exactly and numbers to 2e-6: the bent tubes are single precision.
 */
import './classicpeople.mjs';
import { NATIVE_CITY } from './nativecity.mjs';
import { readFileSync, writeFileSync } from 'node:fs';
import * as THREE from 'three';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};

if (process.argv.includes('--diff')) {
  const i = process.argv.indexOf('--diff');
  const [a, b] = [1, 2].map((k) => readFileSync(process.argv[i + k], 'utf8').trim().split('\n').map((l) => JSON.parse(l)));
  let worst = 0;
  const walk = (p, q, path) => {
    if (typeof p === 'number' && typeof q === 'number') {
      const d = Math.abs(p - q);
      if (d <= 2e-6) { worst = Math.max(worst, d); return null; }
      return `${path}: ${p} / ${q}`;
    }
    if (p && q && typeof p === 'object' && typeof q === 'object') {
      if (Array.isArray(p) && p.length !== q.length) return `${path}.length: ${p.length} / ${q.length}`;
      for (const k of new Set([...Object.keys(p), ...Object.keys(q)])) {
        const bad = walk(p[k], q[k], `${path}.${k}`);
        if (bad) return bad;
      }
      return null;
    }
    return p === q ? null : `${path}: ${JSON.stringify(p)} / ${JSON.stringify(q)}`;
  };
  const out = {};
  let bad = a.length !== b.length;
  for (let n = 0; n < Math.max(a.length, b.length); n++) {
    const name = (a[n] ?? b[n]).name;
    const row = out[name] ??= { lines: 0, events: {}, mismatched: 0 };
    row.lines += 1;
    for (const e of a[n]?.ev ?? []) row.events[e[0]] = (row.events[e[0]] ?? 0) + 1;
    const at = a[n] && b[n] ? walk(a[n], b[n], `n${a[n].n}`) : 'line missing';
    if (at) { row.mismatched += 1; row.first ??= at; bad = true; }
  }
  console.log(JSON.stringify({ lines: [a.length, b.length], worst, scenarios: out }, null, 1));
  process.exit(bad ? 1 : 0);
}

// With a `location` the figure is chosen by its query and not by PEOPLE (classicpeople.mjs).
globalThis.location ??= { search: `?people=${process.env.PEOPLE}` };
const { makeRng } = await import('../src/util/rng.js');
const { createLayout } = await import('../src/city/layout.js');
const { nextIntersection, entryPoint, isXAxis, dirSign, dirYaw, riverBanks } = await import('../src/city/grid.js');
const { bridgeLines, bridgeSpan, deckHeightAt } = await import('../src/city/river.js');
const { createTraffic, placeCar, TRUCK_CHANCE, CLASSIC_CHANCE } = await import('../src/sim/traffic.js');
const route = await import('../src/game/route.js');
const { setHeightField, heightAt } = await import('../src/game/sightline.js');
const { createFareSystem, setTapSites } = await import('../src/game/fares.js');
const { createTaxiMesh, TAXI_SCALE } = await import('../src/geometry/taxi.js');
const { gloveSpringGeometry } = await import('../src/geometry/boxingglove.js');
const { seatSpringGeometry } = await import('../src/geometry/ejectorseat.js');
const { gooseNeckGeometry, ROOF_BACK, DISCO } = await import('../src/geometry/rooftoys.js');
const { createGlove } = await import('../src/game/streetparts.js');
const { createMagnet } = await import('../src/game/magnet.js');
const { createEjector } = await import('../src/game/ejector.js');
const { createJet } = await import('../src/game/jet.js');
const { createGoose } = await import('../src/game/goose.js');
const { createOilSlick, createOilPuddles } = await import('../src/game/oilslick.js');
const { createSquawk } = await import('../src/game/squawk.js');
const { createDisco, dancingAt } = await import('../src/game/disco.js');
const { dogEarGeometry, dogTongueGeometry } = await import('../src/geometry/dogears.js');
const { createDog } = await import('../src/game/dog.js');
const { createSlobber, drool } = await import('../src/game/slobber.js');
const { crestGeometry } = await import('../src/geometry/mohawk.js');
const { createMohawk } = await import('../src/game/mohawk.js');
const { tasselGeometry } = await import('../src/geometry/fez.js');
const { createFez } = await import('../src/game/fez.js');
const { createBobbles } = await import('../src/game/bobbles.js');
const { createPaintTrail } = await import('../src/game/painttrail.js');
const { createSlideSparks } = await import('../src/game/slidesparks.js');

const seed = NATIVE_CITY;
const DT = 1 / 60;
const r = (x) => {
  if (x === null || x === undefined) return null;
  if (!Number.isFinite(x)) return String(x);
  const v = Math.round(x * 1e9) / 1e9;
  return v === 0 ? 0 : v;
};
const v3 = (p) => [r(p.x), r(p.y), r(p.z)];
// A quaternion and its negative are the same turn.
const quat = (q) => {
  const lead = [q.w, q.x, q.y, q.z].find((c) => Math.abs(c) > 1e-6) ?? 1;
  return [q.x, q.y, q.z, q.w].map((c) => r(c * Math.sign(lead)));
};
const rot = (o) => [r(o.rotation.x), r(o.rotation.y), r(o.rotation.z)];

createLayout(makeRng(seed));
const baked = JSON.parse(readFileSync(arg('fares', 'native/RocketRides/Data/fares.json'), 'utf8'));
{
  const raw = Buffer.from(baked.field.heights, 'base64');
  setHeightField({ ...baked.field, heights: new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4) });
  setTapSites(...baked.tapBoxes.map((b) => new THREE.Box3(new THREE.Vector3(...b.min), new THREE.Vector3(...b.max))));
}
// What bends, straight as it is built: the kit bakes it this way too.
writeFileSync(arg('flex', 'partstrace-flex.json'), JSON.stringify(Object.fromEntries(
  [['coil', gloveSpringGeometry()], ['seat', seatSpringGeometry()], ['neck', gooseNeckGeometry()],
    ['ear-left', dogEarGeometry(-1)], ['ear-right', dogEarGeometry(1)], ['tongue', dogTongueGeometry()], ['crest', crestGeometry()], ['tassel', tasselGeometry()]].map(([k, g]) => [k,
    { positions: Array.from(g.attributes.position.array), normals: Array.from(g.attributes.normal.array) }]))));

const KERB_TOP = 0.35;
// main.js `overRiver`.
function overRiver(x, z) {
  const banks = riverBanks();
  if (!banks || z < banks.z0 || z > banks.z1) return false;
  return !bridgeLines().some((i) => { const s = bridgeSpan(i); return Math.abs(x - s.cx) < s.outer; });
}

/** `crash`: the second the taxi is wrecked at, for three seconds. `reset`: the second everything resets. */
const SCENARIOS = [
  { name: 'glove', parts: { glove: 1 }, run: 11, hop: 0.9, seconds: 150 },
  { name: 'glove-fast', parts: { glove: 1, bar: 1 }, run: 12, hop: 0.6, seconds: 150, reset: 70 },
  { name: 'magnet', parts: { magnet: 1 }, run: 13, hop: 0.7, seconds: 150, crash: 100 },
  { name: 'eject', parts: { eject: 1 }, run: 14, hop: 0.7, seconds: 150, crash: 110 },
  { name: 'jet', parts: { engine: 1, jet: 1 }, run: 19, hop: 0.7, seconds: 60, crash: 40, reset: 50 },
  { name: 'both', parts: { goose: 1, eject: 1 }, run: 15, hop: 0.8, seconds: 150, reset: 90 },
  { name: 'goose', parts: { goose: 1 }, run: 16, hop: 1.1, seconds: 150, chased: true, crash: 60 },
  { name: 'oil', parts: { oil: 1 }, run: 19, hop: 1.1, seconds: 150, crash: 60, reset: 110 },
  { name: 'disco', parts: { disco: 1 }, run: 17, hop: 1.2, seconds: 120, slide: true },
  { name: 'paint', parts: { paint: 1 }, run: 19, hop: 0.9, seconds: 150, reset: 100 },
  { name: 'all', parts: { glove: 1, bar: 1, magnet: 1, goose: 1, disco: 1 }, run: 18, hop: 0.7, seconds: 150, chased: true, slide: true },
  { name: 'dog', parts: { dog: 1, bar: 1 }, run: 19, hop: 0.8, seconds: 90, crash: 50, reset: 70 },
  { name: 'dog-seat', parts: { dog: 1, eject: 1, engine: 1 }, run: 20, hop: 0.9, seconds: 60 },
  { name: 'mohawk', parts: { mohawk: 1 }, run: 21, hop: 0.8, seconds: 60, reset: 40 },
  { name: 'mohawk-seat', parts: { mohawk: 1, eject: 1 }, run: 22, hop: 0.9, seconds: 60 },
  { name: 'fez', parts: { fez: 1 }, run: 23, hop: 0.8, seconds: 60, reset: 40 },
  { name: 'sombrero', parts: { sombrero: 1 }, run: 23, hop: 0.8, seconds: 60, reset: 40 },
  { name: 'fez-seat', parts: { fez: 1, eject: 1 }, run: 22, hop: 0.9, seconds: 60 },
];
for (const sc of SCENARIOS) if (process.argv.includes('--only') && arg('only') !== sc.name) sc.skip = true;

const lines = [];
for (const sc of SCENARIOS) {
  if (sc.skip) continue;
  const scene = new THREE.Scene();
  const traffic = createTraffic(makeRng(sc.run + 44), scene, 24, 24, TRUCK_CHANCE, 1, CLASSIC_CHANCE);
  const { taxi } = traffic;
  const drawn = createTaxiMesh();
  const { group } = drawn;
  drawn.setParts(sc.parts);
  const worn = (id) => (sc.parts[id] ?? 0) > 0;
  let ev = [];
  const say = (...e) => ev.push(e);
  const at = (p) => [r(p.x), r(p.y), r(p.z)];

  const magnet = createMagnet({ taxi, group, mount: drawn.magnetFrame, rock: drawn.rockMagnet, fitted: () => worn('magnet') });
  scene.add(magnet.beam);
  const ejector = createEjector({ taxi, group, frame: drawn.seatFrame, fitted: () => worn('eject'), heightAt, setSeat: drawn.setSeat });
  const jet = createJet({ taxi, group, ...drawn.jet, fitted: () => worn('jet') });
  const fares = createFareSystem(makeRng(sc.run + 55), scene, {
    rating: true, quest: () => true, race: () => true, magnet, ejector, dancingAt,
    beatRng: makeRng(sc.run + 57), luggageRng: makeRng(sc.run + 58),
  });
  fares.setSteered(true);
  const glove = createGlove({ cars: traffic.cars, taxi, group, fitted: () => worn('glove'),
    room: (x, z) => heightAt(x, z) < 0.8 && !overRiver(x, z),
    ground: (x, z) => (heightAt(x, z) > 0.2 ? KERB_TOP : 0) + deckHeightAt(x, z).y });
  // Every fifth car is after the taxi, and a helicopter circles it.
  const heli = { x: 0, y: 18, z: 0, left: 0, get stunned() { return this.left > 0; }, stun(s) { this.left = s; } };
  const chasers = traffic.cars.filter((c, n) => c !== taxi && n % 5 === 0);
  let posed = null;
  const goose = createGoose({ taxi, fitted: () => worn('goose'), back: ROOF_BACK, pose: (p) => { posed = p; drawn.poseGoose(p); },
    riders: () => fares.waitingAll().map((f) => fares.kerbFor(f)), chasers: () => (sc.chased ? chasers : []),
    flyers: () => (sc.chased ? [heli] : []) });
  // Tapped every second and a half, wherever the taxi is: some of those are refused.
  const oil = createOilSlick({ cars: traffic.cars, taxi, fitted: () => worn('oil'), pose: drawn.poseOil,
    road: (x, z) => heightAt(x, z) < 0.05 && Math.abs(deckHeightAt(x, z).y) < 0.02 && !overRiver(x, z),
    room: (x, z) => heightAt(x, z) < 0.8 && !overRiver(x, z) });
  const puddles = createOilPuddles(scene);
  const squawk = createSquawk(scene);
  const ball = drawn.partMesh('disco').getObjectByName('taxi-part-disco-ball');
  const mohawk = createMohawk({ taxi, group, fitted: () => worn('mohawk'), pose: drawn.setMohawk });
  const fez = createFez({ taxi, group, fitted: () => worn('fez'), pose: drawn.setFez });
  const bobbles = createBobbles({ taxi, group, fitted: () => worn('sombrero'), way: () => (worn('eject') && !worn('goose') && !worn('disco') ? -1 : 1), pose: drawn.setBobbles });
  const disco = createDisco({ scene, taxi, fitted: () => worn('disco'), setSpin: drawn.spinDisco,
    back: -(DISCO.x - Math.sin(DISCO.tilt) * DISCO.up) * TAXI_SCALE, ballAt: (out) => ball.getWorldPosition(out) });
  const dog = createDog({ taxi, group, fitted: () => worn('dog'), pose: drawn.setDog });
  const slobber = createSlobber();
  const slide = createSlideSparks({ sparks: { burst: (x, y, z, yaw, count, v) => say('sparks', r(x), r(y), r(z), count) },
    group, onStep: () => say('step') });

  const trail = createPaintTrail(scene, makeRng(sc.run + 877));

  const who = (c) => traffic.cars.indexOf(c);
  glove.onPunch((p) => say('punch', who(p.other), r(p.closing), r(p.x), r(p.z), r(p.nx), r(p.nz)));
  glove.listen('land', (c, v) => say('land', who(c), r(v)));
  glove.listen('scrape', (c, v) => say('scrape', who(c), r(v.x), r(v.z)));
  glove.listen('wall', (c, v, p) => say('wall', who(c), r(v), r(p.x), r(p.z)));
  glove.listen('bowl', (c, v, p) => say('bowl', who(c), r(v), r(p.x), r(p.z), r(p.nx), r(p.nz)));
  magnet.onSnap((p) => say('snap', ...at(p)));
  ejector.listen('sit', (p) => say('sit', ...at(p)));
  ejector.listen('launch', (p) => say('launch', ...at(p)));
  ejector.listen('puff', (p) => say('puff', ...at(p)));
  ejector.listen('land', (p, building) => say('in', ...at(p), Boolean(building)));
  goose.listen('honk', () => say('honk'));
  goose.listen('squawk', () => say('squawk'));
  goose.listen('stun', (hit) => say('stun', hit === heli ? null : who(hit)));

  oil.listen('fire', () => say('oil'));
  oil.listen('spent', () => say('spent'));
  oil.listen('spin', (c, v) => say('spin', who(c), r(v)));
  oil.listen('stop', (c) => say('stop', who(c)));
  oil.listen('hit', (c, p, other) => say('hit', who(c), r(p.x), r(p.z), other ? who(other) : null));

  const poseTaxi = (d, i, j, back) => {
    placeCar(taxi, d, i, j, back);
    const e = entryPoint(d, i, j);
    taxi.x = e.x - (isXAxis(d) ? dirSign(d) * back : 0);
    taxi.z = e.z - (isXAxis(d) ? 0 : dirSign(d) * back);
    taxi.yaw = dirYaw(d);
  };
  const jaw = group.getObjectByName('taxi-part-goose-jaw');
  const bill = { at: new THREE.Vector3(), way: new THREE.Vector3(), carry: new THREE.Vector3() };
  const fist = group.getObjectByName('taxi-part-glove-fist');
  const coil = group.getObjectByName('taxi-part-glove-spring');
  const neck = group.getObjectByName('taxi-part-goose-neck');
  const chair = group.getObjectByName('taxi-part-seat');
  const chairCoil = group.getObjectByName('taxi-part-seat-spring');
  const magnetRig = group.getObjectByName('taxi-magnet-rig');
  const world = (o) => [...v3(o.getWorldPosition(new THREE.Vector3())), ...quat(o.getWorldQuaternion(new THREE.Quaternion()))];
  const points = (mesh) => {
    const { position, normal } = mesh.geometry.attributes;
    const out = [];
    for (let k = 5; k < position.count; k += 211) out.push(r(position.getX(k)), r(position.getY(k)), r(position.getZ(k)), r(normal.getX(k)), r(normal.getY(k)));
    return out;
  };
  const drawnAt = (o) => [...v3(o.position), ...quat(o.quaternion), ...v3(o.scale)];
  const stars = new THREE.Object3D();
  // Which wheel a slide's odd spark comes off. After the last `new`: three draws every object's id from it.
  const dice = makeRng(sc.run + 61);
  Math.random = () => dice.next();

  let hopT = 0;
  poseTaxi(0, 1, 1, 6);
  const frames = Math.round(sc.seconds / DT);
  for (let n = 0; n < frames; n++) {
    const t = n * DT;
    taxi.crashed = Boolean(sc.crash) && t >= sc.crash && t < sc.crash + 3;
    // The slide's charge, to a script: up a step a second for three, then the kick.
    const phase = t % 6;
    taxi.slideCharging = Boolean(sc.slide) && phase < 4;
    taxi.slideLevel = Math.min(3, Math.floor(phase));
    taxi.kickCharge = taxi.slideLevel;
    if (sc.slide && n % 360 === 240) slide.fire(taxi);
    if (sc.reset && n === Math.round(sc.reset / DT)) {
      group.updateMatrixWorld(true); fares.reset(); glove.reset(); magnet.reset(); ejector.reset(); jet.reset(); goose.reset(); squawk.reset(); oil.reset(); disco.reset(); dog.reset(); slobber.reset(); mohawk.reset(); fez.reset(); bobbles.reset(); trail.reset();
      say('reset');
    }
    // Where everybody was, so a jump down the timetable is not something the traffic has to survive.
    if (n % 90 === 45) oil.fire();
    traffic.update(DT);
    let job = fares.carrying() ?? fares.directed() ?? fares.waitingAll()[0];
    if (job && !job.directed) fares.markDirected(job, { pop: false });
    hopT += DT;
    let { d } = taxi;
    let on = { i: taxi.i, j: taxi.j };
    if (hopT >= sc.hop) {
      hopT -= sc.hop;
      if (job?.target) {
        const way = route.findRoute(route.planOrigin(taxi), job.target);
        const next = way?.length ? nextIntersection(way[0], taxi.i, taxi.j) : null;
        if (next) { d = way[0]; on = next; }
      }
    }
    poseTaxi(d, on.i, on.j, Math.max(1, 14 - 13 * (hopT / sc.hop)));
    taxi.v = 13 / sc.hop;
    // The drawn car: a lean and a pitch off the clock, and a hop every few seconds.
    const hop = Math.max(0, Math.sin(t * 1.3)) ** 12 * 0.8;
    group.position.set(taxi.x, hop + 0.03 * Math.sin(t * 9), taxi.z);
    group.rotation.set(0.05 * Math.sin(t * 2.1), taxi.yaw + 0.1 * Math.sin(t * 3.3), 0.04 * Math.sin(t * 4.7), 'YXZ');
    heli.x = taxi.x + 15 * Math.cos(t * 0.4);
    heli.z = taxi.z + 15 * Math.sin(t * 0.4);
    heli.left = Math.max(0, heli.left - DT);

    glove.update(DT);
    drawn.setGlove(glove.stretch(), glove.hang());
    for (const e of fares.update(DT, taxi)) say('fare', e.type, e.fare?.slot ? e.fare.slot.index : null);
    group.updateMatrixWorld(true);
    magnet.update(DT);
    ejector.update(DT);
    goose.update(DT);
    group.updateMatrixWorld(true);
    if (goose.loud()) {
      bill.way.set(1, 0, 0).transformDirection(jaw.parent.matrixWorld);
      bill.at.set(0.5, -0.05, 0).applyMatrix4(jaw.parent.matrixWorld);
      bill.carry.set(Math.cos(taxi.yaw) * taxi.v, 0, -Math.sin(taxi.yaw) * taxi.v);
      squawk.update(DT, bill);
    } else squawk.update(DT);
    oil.update(DT);
    puddles.update(oil.slicks());
    disco.update(DT);
    if (worn('dog')) {
      // Stopped, up to speed and back, and sliding for two seconds of every seven.
      const { v, drift } = taxi;
      taxi.v = 24 * Math.max(0, Math.sin(t * 0.7));
      taxi.drift = t % 7 > 5 ? {} : null;
      dog.update(DT);
      slobber.update(DT, drool(taxi, drawn.tongueTip, dog.slobber));
      Object.assign(taxi, { v, drift });
    }
    if (worn('mohawk') || worn('fez') || worn('sombrero')) {
      const { v } = taxi;
      taxi.v = 24 * Math.max(0, Math.sin(t * 0.7));
      mohawk.update(DT);
      fez.update(DT);
      bobbles.update(DT);
      taxi.v = v;
    }
    // A shift every 45 s, Loco half the time, and jumps big enough to splat.
    taxi.boost = worn('paint') && t % 8 < 4;
    if (worn('paint')) trail.update(DT, taxi, { on: true, up: hop * 2, floor: 0.04, shift: Math.floor(t / 45), held: t % 45 < 1 });
    slide.update(taxi, DT, true);
    jet.update(DT, t % 6 > 2 && t % 6 < 4.5);
    group.updateMatrixWorld(true);

    if (n % 4 !== 0 && !ev.some((e) => e[0] !== 'sparks' && e[0] !== 'puff' && e[0] !== 'scrape')) continue;
    const row = { name: sc.name, n, ev, taxi: [r(taxi.x), r(taxi.z), r(taxi.yaw)] };
    ev = [];
    row.cars = traffic.cars.map((c, k) => [c, k]).filter(([c]) => c !== taxi && (c.toss || c.gloved || c.stun > 0 || c.knock))
      .map(([c, k]) => [k, r(c.x), r(c.z), r(c.yaw), r(c.v), r(c.stun ?? 0), Boolean(c.gloved), r(c.joltRoll ?? 0),
        c.toss ? [r(c.toss.x ?? 0), r(c.toss.y), r(c.toss.z ?? 0), ...(c.toss.q ? quat(c.toss.q) : [])] : null]);
    if (worn('glove')) {
      const h = glove.hang();
      row.glove = { out: r(glove.stretch()), hang: [r(h.sway), r(h.nod), r(h.push), r(h.aim), r(h.cock)], fist: world(fist), coil: points(coil) };
    }
    if (worn('magnet')) {
      const zap = magnet.zap.visible ? [magnet.zap.geometry.drawRange.start / magnet.zap.geometry.userData.boltLength, r(magnet.zap.scale.x)] : null;
      const { beam } = magnet;
      row.magnet = { rock: [...quat(magnetRig.quaternion), ...v3(magnetRig.scale)], zap,
        beam: beam.visible ? [beam.geometry.drawRange.start / beam.geometry.userData.boltLength, ...drawnAt(beam)] : null };
    }
    if (worn('eject')) {
      const flame = ejector.flame[0].parent;
      const blast = ejector.blast[0].parent;
      const { position } = ejector.stream.geometry.attributes;
      const air = [];
      if (ejector.stream.visible) for (let k = 3; k < position.count; k += 37) air.push(r(position.getX(k)), r(position.getY(k)), r(position.getZ(k)));
      row.eject = { seat: world(chair), coil: points(chairCoil), flame: flame.parent && flame.visible ? v3(flame.scale) : null,
        blast: blast.visible ? v3(blast.scale) : null, air };
    }
    if (worn('jet')) {
      const lit = drawn.jet.flames.findIndex((m) => m.visible);
      row.jet = { at: world(drawn.jet.frame), lit, size: lit < 0 ? null : v3(drawn.jet.flames[lit].scale) };
    }
    if (worn('goose')) {
      row.goose = { pose: posed ? [posed.yaw, posed.pitch, posed.neck, posed.jaw, posed.level, posed.head].map(r) : null,
        head: world(jaw.parent), neck: points(neck),
        loud: squawk.group.children.map((m, k) => [m, k]).filter(([m]) => m.visible).map(([m, k]) => [k, ...drawnAt(m)]) };
    }
    if (worn('oil')) {
      const [can, stream] = ['can', 'stream'].map((k) => group.getObjectByName(`taxi-part-oil-${k}`));
      const { position, color: tint } = puddles.mesh.geometry.attributes;
      const drawnOil = [];
      if (oil.slicks().length) for (let k = 5; k < position.count; k += 211) {
        drawnOil.push(r(position.getX(k)), r(position.getZ(k)), r(tint.getX(k)), r(tint.getY(k)), r(tint.getZ(k)), r(tint.getW(k)));
      }
      row.oil = { can: r(can.rotation.z), stream: stream.visible ? v3(stream.scale) : null, round: r(taxi.oilYaw ?? 0),
        slicks: oil.slicks().map((s) => [s.points.length, r(s.length), r(s.age), r(s.seed), r(s.points[0].x), r(s.points[0].z)]), drawn: drawnOil };
    }
    if (worn('disco')) {
      const list = [];
      if (disco.stars.mesh.visible) {
        for (let k = 0; k < 4; k++) {
          disco.stars.mesh.getMatrixAt(k, stars.matrix);
          stars.matrix.decompose(stars.position, stars.quaternion, stars.scale);
          if (stars.scale.x > 1e-4) list.push([k, r(stars.position.x), r(stars.position.y), r(stars.position.z), r(stars.scale.x)]);
        }
      }
      row.disco = { spin: r(ball.rotation.y), stars: list, floor: [-12, 0, 12].map((d2) => dancingAt(taxi.x + d2, taxi.z + d2)) };
    }
    if (worn('dog')) row.dog = ['dog-ear-left', 'dog-ear-right', 'dog-tongue'].map((k) => points(group.getObjectByName(`taxi-part-${k}`)));
    if (worn('dog')) row.slobber = slobber.shown().map(({ p, q, s, a }) => [...v3(p), ...quat(q), ...v3(s), a]);
    if (worn('paint')) {
      const c = trail.ink();
      const inAir = [];
      for (let k = 0; k < trail.mesh.count; k++) {
        trail.mesh.getMatrixAt(k, stars.matrix);
        stars.matrix.decompose(stars.position, stars.quaternion, stars.scale);
        if (stars.scale.x > 1e-4) inAir.push([k, r(stars.position.x), r(stars.position.y), r(stars.position.z), r(stars.scale.x)]);
      }
      row.paint = { ink: [r(c.r), r(c.g), r(c.b)], air: inAir };
      if (n % 60 === 0) {
        const sum = [0, 0];
        for (let k = 0; k < trail.data.length; k++) { const b = trail.data[k]; if (b) { sum[0] += b; sum[1] = (sum[1] + b * ((k % 65521) + 1)) % 1000003; } }
        row.paint.map = sum;
      }
    }
    if (worn('mohawk')) row.mohawk = points(group.getObjectByName('taxi-part-mohawk-crest'));
    if (worn('sombrero')) row.balls = Array.from(bobbles.lean, r);
    if (worn('fez')) row.fez = points(group.getObjectByName('taxi-part-fez-tassel'));
    if (sc.slide) row.slide = slide.flares.map((f) => (f.visible ? v3(f.scale) : null));
    row.figs = fares.slots.filter((s) => s.passenger.group.visible).map((slot) => {
        const p = slot.passenger;
        const st = p.standing;
        const m = st.meshes;
        // Somebody in the seat hangs off it: put as everybody else is, about their kerb.
        const g = st.group.parent === drawn.seatFrame ? st.group : null;
        const spot = g ? g.getWorldPosition(new THREE.Vector3()).sub(p.group.position).sub(p.postGroup.position) : st.group.position;
        const turn = g ? g.getWorldQuaternion(new THREE.Quaternion()) : st.group.quaternion;
        const size = g ? g.getWorldScale(new THREE.Vector3()) : st.group.scale;
        return [slot.index, ...v3(p.group.position), ...v3(spot), ...quat(turn), r(size.x), r(size.z),
          ...rot(m[0].parent), ...[1, 2, 3, 4, 5, 6, 7, 8].flatMap((k) => rot(m[k]))];
      });
    lines.push(JSON.stringify(row));
  }
  for (const c of traffic.cars) c.toss = null;
}
const out = arg('out', 'partstrace-web.jsonl');
writeFileSync(out, `${lines.join('\n')}\n`);
console.log(`${out}: ${lines.length} lines`);
