/**
 * The opening vignette, the side errands and the in-world markers as a seeded trace the native port
 * diffs against (docs/native.md). The same idea as tools/worldtrace.mjs.
 *
 *   node tools/openingstate.mjs                      # Data/opening.json first: both sides read it
 *   node tools/openingtrace.mjs [--seed 296] [--run 296] [--every 6] [--out opening-web.jsonl]
 *   node tools/openingtrace.mjs --diff opening-web.jsonl opening-native.jsonl
 *
 * The web modules run under node as they are (three from node_modules, a few dozen lines of fake DOM
 * for the ones that draw with elements). `native/RocketRides/tools/openingtrace` writes the same
 * from the Swift port. Sections, one JSON object a line:
 *
 *   pure      parseLine, placeSpeech, placeDocked, pieWedge, exitPath / entryPath, nearIn, hash01,
 *             isCarOffScreen, bandTriangles on hand-made paths (a hairpin among them).
 *   run       One run at 1/60 in main.js's order (garage, opening, the two lots, the two lot trips,
 *             the depot trip, traffic, camera, the two subtitle modules, parcels, the route band, the
 *             taxi's marker), directed by a small script both tools share by construction:
 *               0  the opening vignette, to its end (then the garage's tip is shown)
 *               1  a package: routed to its pickup when it spawns, to its drop-off when collected
 *               2  the gas station's pump lane (game/burgerrun.js on the gas site)
 *               3  the burger joint's drive-through, with its speaker's subtitles
 *               4  the garage: the trip there, the visit with its shop, the release with a ram bar on
 *               5  a second package, tapped (its corner's swell) and delivered
 *               6  five more seconds, then stop
 *             `routeTo` here is main.js's `scriptedRouteTo` without the late turn or the onward leg.
 *             No sightline field is installed on either side, so every corner counts as seen.
 *   door      game/taxidoor.js against two scripted boardings.
 *   pointers  game/farepointers.js against three scripted riders while the camera travels.
 *
 * `--diff`: numbers under a key `m` (float32 buffers) to 1e-5; under `px` (screen points through
 * three's matrices against the port's closed form) to 1e-6; under `px1` / `deg2` (read back off a
 * style string printed to one / two decimals) to 0.051 / 0.0051; every other number to 1e-9;
 * strings and booleans exactly.
 */
import { NATIVE_CITY } from './nativecity.mjs';
import { readFileSync, writeFileSync } from 'node:fs';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};

if (process.argv.includes('--diff')) {
  const i = process.argv.indexOf('--diff');
  const read = (p) => readFileSync(p, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const a = read(process.argv[i + 1]);
  const b = read(process.argv[i + 2]);
  const TOL = { state: 1e-9, m: 1e-5, px: 1e-6, px1: 0.051, deg2: 0.0051 };
  const worst = {};
  const where = {};
  const bySection = {};
  let first = null;
  const fail = (path, p, q, line) => { first ??= { line, sec: a[line]?.sec, f: a[line]?.f, path, web: p, native: q }; };
  const walk = (p, q, path, line, kind) => {
    if (typeof p === 'number' && typeof q === 'number') {
      const d = Math.abs(p - q);
      const key = `${a[line].sec}:${kind}`;
      if (!(d <= (bySection[key] ?? 0))) bySection[key] = d;
      if (!(d <= (worst[kind] ?? 0))) { worst[kind] = d; where[kind] = { sec: a[line].sec, f: a[line].f, path, web: p, native: q }; }
      if (!(d <= TOL[kind])) fail(path, p, q, line);
      return;
    }
    if (p === null || q === null || typeof p !== 'object' || typeof q !== 'object') {
      if (p !== q) fail(path, p, q, line);
      return;
    }
    if (Array.isArray(p) !== Array.isArray(q)) { fail(path, 'array?', 'array?', line); return; }
    if (Array.isArray(p)) {
      if (p.length !== q.length) { fail(`${path}.length`, p.length, q.length, line); return; }
      for (let k = 0; k < p.length; k++) walk(p[k], q[k], `${path}[${k}]`, line, kind);
      return;
    }
    for (const k of new Set([...Object.keys(p), ...Object.keys(q)])) {
      if (!(k in p) || !(k in q)) { fail(`${path}.${k}`, k in p ? 'present' : 'missing', k in q ? 'present' : 'missing', line); continue; }
      walk(p[k], q[k], path ? `${path}.${k}` : k, line, k in TOL ? k : kind);
    }
  };
  if (a.length !== b.length) fail('lines', a.length, b.length, 0);
  for (let line = 0; line < Math.min(a.length, b.length); line++) walk(a[line], b[line], '', line, 'state');
  console.log(JSON.stringify({ lines: [a.length, b.length], worst, where, bySection, firstDivergence: first }, null, 1));
  process.exit(first ? 1 : 0);
}

// --- A DOM just big enough ---------------------------------------------------------------------
let animations = 0;
function fakeEl() {
  const kids = [];
  const sel = new Map();
  const classes = new Set();
  const el = {
    hidden: false, textContent: '', disabled: false, dataset: {}, attrs: {}, classes, children: kids,
    offsetWidth: 240, offsetHeight: 56, offsetTop: 0, parentElement: null,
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
    appendChild(c) { kids.push(c); c.parentElement = el; return c; },
    append(...c) { for (const x of c) el.appendChild(x); },
    replaceChildren(...c) { kids.length = 0; el.append(...c); },
    addEventListener() {}, removeEventListener() {}, setPointerCapture() {}, releasePointerCapture() {},
    querySelector(s) { if (!sel.has(s)) sel.set(s, fakeEl()); return sel.get(s); },
    querySelectorAll: () => [],
    getBoundingClientRect: () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }),
    animate() { animations += 1; return { cancel() {}, onfinish: null }; },
    get firstElementChild() { if (!kids.length) el.appendChild(fakeEl()); return kids[0]; },
    set innerHTML(v) { kids.length = 0; sel.clear(); },
  };
  return el;
}
const byId = new Map();
const VW = 874;
const VH = 402;
globalThis.document = {
  getElementById(id) { if (!byId.has(id)) byId.set(id, fakeEl()); return byId.get(id); },
  createElement: () => fakeEl(),
  createElementNS: () => fakeEl(),
  querySelector: () => null,
  documentElement: fakeEl(),
  body: fakeEl(),
};
globalThis.window = {
  location: { search: '' }, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false }),
  innerWidth: VW, innerHeight: VH, devicePixelRatio: 1,
};
globalThis.getComputedStyle = () => ({ getPropertyValue: () => '' });
// Timers on the run's own clock: game/speech.js closes a bubble 200 ms after `hide`.
const timers = [];
globalThis.setTimeout = (fn, ms = 0) => { const t = { fn, left: ms }; timers.push(t); return t; };
globalThis.clearTimeout = (t) => { const k = timers.indexOf(t); if (k !== -1) timers.splice(k, 1); };
function advanceTimers(dt) {
  for (const t of [...timers]) {
    t.left -= dt * 1000;
    if (t.left <= 0) { clearTimeout(t); t.fn(); }
  }
}

const THREE = await import('three');
const { makeRng } = await import('../src/util/rng.js');
const { hash01 } = await import('../src/util/geo.js');
const { createLayout } = await import('../src/city/layout.js');
const { planTrades } = await import('../src/city/blockswaps.js');
const grid = await import('../src/city/grid.js');
const { createGarage } = await import('../src/city/garage.js');
const { burgerSite } = await import('../src/city/burgerjoint.js');
const { gasStationSite } = await import('../src/city/gasstation.js');
const { roadsideKind } = await import('../src/city/roadside.js');
const { createTraffic, TRUCK_CHANCE, CLASSIC_CHANCE } = await import('../src/sim/traffic.js');
const route = await import('../src/game/route.js');
const { createCityCamera, PLAY_ZOOM } = await import('../src/game/camera.js');
const { createOpening, exitPath, entryPath } = await import('../src/game/opening.js');
const { createDriveThru } = await import('../src/game/drivethru.js');
const { createBurgerRun } = await import('../src/game/burgerrun.js');
const { createDepotRun } = await import('../src/game/depotrun.js');
const { createParcelSystem } = await import('../src/game/parcels.js');
const { createRouteLine, bandTriangles } = await import('../src/game/routeline.js');
const { createTaxiDoor } = await import('../src/game/taxidoor.js');
const { createTaxiMarker } = await import('../src/game/taximarker.js');
const { createFarePointers, pieWedge } = await import('../src/game/farepointers.js');
const { parseLine, placeSpeech, placeDocked } = await import('../src/game/speech.js');
const { createDepotCall } = await import('../src/game/depotcall.js');
const { createOrderTalk } = await import('../src/game/ordertalk.js');
const { isCarOffScreen } = await import('../src/game/taxifinder.js');
const { cornerFor } = await import('../src/game/fares.js');

const seed = Number(arg('seed', NATIVE_CITY));
const run = Number(arg('run', String(seed)));
const every = Number(arg('every', '6'));
const out = arg('out', 'opening-web.jsonl');
const baked = JSON.parse(readFileSync(arg('data', 'native/RocketRides/Data/opening.json'), 'utf8'));
if (baked.seed !== seed) throw new Error(`opening.json is seed ${baked.seed}; run tools/openingstate.mjs --seed ${seed}`);

const lines = [];
const num = (v) => (Number.isFinite(v) ? v : (v > 0 ? 1e308 : -1e308));
const emit = (o) => lines.push(JSON.stringify(o, (k, v) => (typeof v === 'number' ? num(v) : v)));
const xz = (p) => (p ? { x: p.x, z: p.z } : null);
const f32 = (a, n) => Array.from(a.subarray ? a.subarray(0, n) : a.slice(0, n));
const px = (s) => (s ? (s.match(/-?\d+(\.\d+)?(e[-+]?\d+)?/g) ?? []).map(Number) : null);

const layout = planTrades(createLayout(makeRng(seed)), seed);
const scene = new THREE.Scene();
const garage = createGarage(layout.garageBlock, makeRng(seed + 99), {
  sign: 'cutout', trim: true, flames: true, driveway: 'paved', exitLamp: true,
});
const burgerAt = burgerSite(layout.burgerBlock);
const gasAt = layout.roadsideBlock && roadsideKind(seed) === 'gas' ? gasStationSite(layout.roadsideBlock) : null;
if (!gasAt?.path) throw new Error('the trace is written for a city with a gas station');

// --- pure -----------------------------------------------------------------------------------------
{
  const site = garage.site;
  const sample = (p) => [0, 0.25, 0.5, 0.75, 1].map((k) => ({ at: xz(p.at(p.total * k)), t: xz(p.tangentAt(p.total * k)) }));
  const exit = exitPath(site);
  const near = entryPath(site);
  const far = entryPath(site, 'far');
  emit({ sec: 'pure', f: 0, what: 'paths',
    exit: { total: exit.total, s: sample(exit) },
    near: { total: near.total, mouth: xz(near.mouth), kerb: near.fillet.length, signal: near.signal, s: sample(near) },
    far: { total: far.total, mouth: xz(far.mouth), kerb: far.fillet.length, signal: far.signal, s: sample(far) } });
  const lines0 = ['Tap the {garage} for repairs', 'Welcome to {Dub Burger}.', 'A {:robotaxi} took it', 'No {:nope} here', '{a}{b} c', 'plain', ''];
  emit({ sec: 'pure', f: 1, what: 'parseLine', lines: lines0.map((l) => {
    const p = parseLine(l, { icons: true });
    return { text: p.text, runs: p.runs.map((r) => ({ s: r.s, e: r.e, hl: Boolean(r.hl), icon: r.icon ?? null })) };
  }) });
  const insets = { top: 0, right: 0, bottom: 0, left: 0 };
  const places = [];
  for (const tag of [false, true]) {
    for (let x = -300; x <= VW + 300; x += 147) {
      for (let y = -200; y <= VH + 200; y += 67) {
        const p = placeSpeech({ x, y }, tag ? 24 : 240, tag ? 24 : 56, VW, VH, insets, { tag });
        places.push([p.left, p.top, p.px, p.py, p.angle, p.onScreen ? 1 : 0]);
      }
    }
  }
  emit({ sec: 'pure', f: 2, what: 'placeSpeech', places });
  emit({ sec: 'pure', f: 3, what: 'misc',
    docked: [[240, 56, 0], [900, 80, 30], [240, 56, 64]].map(([w, h, o]) => { const p = placeDocked(w, h, VW, VH - 230, insets, o); return [p.left, p.top]; }),
    pie: [-1, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => pieWedge(n)),
    hash: [[0, 0], [1.5, -2.25], [garage.entryObject.rand, 0.5], [3, garage.entryObject.rand]].map(([a, b]) => hash01(a, b)),
    off: [[10, 10, false], [-30, 10, false], [-30, 10, true], [900, 10, false], [400, 430, true], [400, 417, false]]
      .map(([x, y, was]) => isCarOffScreen(x, y, 21.4, VW, VH, was)) });
  const paths = [
    [[0, 0], [10, 0], [20, 0]],
    [[0, 0], [10, 0], [10, 10], [0, 10]],
    [[0, 0], [10, 0], [10.4, 0.3], [10.6, 0.9], [10.4, 1.5], [10, 1.8], [0, 1.8]],
    [[0, 0], [5, 0], [5, 0], [5, 5], [5.01, 5.01], [-3, 9]],
    [[0, 0], [4, 0], [0.2, 0.1]],
  ].map((p) => p.map(([x, z]) => ({ x, z })));
  emit({ sec: 'pure', f: 4, what: 'band', bands: paths.flatMap((p) => [1.7, 2.21].map((hw) =>
    bandTriangles(p, hw).flatMap((tri) => tri.flatMap((v) => [v.k, v.o.x, v.o.z, v.side])))) });
}

// --- run ------------------------------------------------------------------------------------------
const dt = 1 / 60;
const aspect = () => VW / VH;
const traffic = createTraffic(makeRng(run + 44), scene, 24, 24, TRUCK_CHANCE, 1, CLASSIC_CHANCE);
const taxi = traffic.taxi;
taxi.noseReach = traffic.taxiNoseReach(); // main.js: the car stands back from the garage door by it
const controller = createCityCamera(aspect(), { zoom: PLAY_ZOOM, target: [0, 0] });
const project = (x, y, z) => {
  const v = new THREE.Vector3(x, y, z).project(controller.camera);
  return { x: (v.x * 0.5 + 0.5) * VW, y: (-v.y * 0.5 + 0.5) * VH };
};
const log = [];

function routeTo(target, { onto = target?.onto ?? null } = {}) {
  const origin = route.planOrigin(taxi);
  const r = onto !== null ? route.findRouteOnto(origin, target, onto) : route.findRoute(origin, target);
  if (!r) return false;
  taxi.route = route.carryOn(r, target, null, origin.d);
  taxi.routeConsumed = false;
  taxi.lateTurn = null;
  taxi.pendingTarget = target;
  taxi.parked = false;
  return true;
}

const opening = createOpening({
  site: garage.site, setDoor: garage.setDoor, taxi, taxiGroup: traffic.taxiGroup, cars: traffic.cars, controller, aspect,
  playZoom: PLAY_ZOOM, restFraming: () => ({ x: taxi.x, z: taxi.z }),
  onDrop: () => log.push({ e: 'drop' }), onClear: () => log.push({ e: 'clear' }),
  workshop: { start: () => log.push({ e: 'workshop-start' }), stop: () => log.push({ e: 'workshop-stop' }) },
});
const burgerLot = createDriveThru({ site: burgerAt, cars: traffic.cars, rng: makeRng(run + 311) });
const gasLot = createDriveThru({ site: gasAt, cars: traffic.cars, rng: makeRng(run + 319), enterChance: 0.2,
  dwells: { ambient: [4.0], taxi: [2.4] }, serveOnArrival: true });
const burgerRun = createBurgerRun({ site: burgerAt, lot: burgerLot, taxi, routeTo,
  onServed: () => log.push({ e: 'burger-served' }), onFinish: (back) => { log.push({ e: 'burger-finish' }); routeTo(back); } });
const gasRun = createBurgerRun({ site: gasAt, lot: gasLot, taxi, routeTo,
  onServed: () => log.push({ e: 'gas-served' }), onFinish: (back) => { log.push({ e: 'gas-finish' }); routeTo(back); } });
// The shop between the door coming down and the work: a second and a half inside, then out with a ram bar on.
let inside = null;
const SHOP_FRAMES = 90;
const depotRun = createDepotRun({
  site: garage.site, mouth: entryPath(garage.site).mouth, farMouth: entryPath(garage.site, 'far')?.mouth ?? null,
  cars: traffic.cars, taxi, routeTo,
  onArrive: (s0, back, side, free = false) => {
    if (!opening.enter(s0, {
      side,
      onRepair: () => log.push({ e: 'repair' }),
      onShop: (resume) => { log.push({ e: 'shop' }); inside = { left: SHOP_FRAMES, resume }; },
      onRelease: () => { log.push({ e: 'release' }); if (!taxi.pendingTarget && back) routeTo(back); },
      onDone: () => log.push({ e: 'visit-done' }),
    })) return false;
    log.push({ e: 'arrive', s0, side, free });
    taxi.pendingTarget = null;
    return true;
  },
});
const parcels = createParcelSystem(makeRng(run + 255), scene, { foodPickups: baked.foodPickups });
const routeLine = createRouteLine(scene);
const marker = createTaxiMarker({ root: fakeEl(), project, taxi });
const depotCall = createDepotCall({ project, site: garage.site, onEdgeTap: () => true, edgeTappable: () => true });
const orderTalk = createOrderTalk({ project, site: burgerAt });

const bubbleOf = (id) => {
  const root = document.getElementById(id);
  const text = root.querySelector('.speech-text');
  const tag = root.querySelector('.speech-tag-pin');
  const card = root.querySelector('.speech');
  return () => ({
    hidden: Boolean(root.hidden), open: root.classes.has('is-open'), typing: root.classes.has('is-typing'),
    closing: root.classes.has('is-closing'), tagOnly: root.classes.has('tag-only'), quest: root.classes.has('tag-quest'),
    title: root.querySelector('.speech-title').textContent,
    typed: text.children.reduce((sum, r) => sum + (r.children[0]?.textContent.length ?? 0), 0),
    tag: { px1: px(tag.style.transform) }, card: { px1: px(card.style.transform) }, edge: tag.classes.has('can-edge-tap'),
  });
};
const depotBubble = bubbleOf('depot-call');
const orderBubble = bubbleOf('order-talk');
root0: {
  // A bubble nobody has shown yet is hidden by its markup; the fake DOM has no markup.
  document.getElementById('depot-call').hidden = true;
  document.getElementById('order-talk').hidden = true;
}

const lotOut = (lot) => ({
  clock: lot.state.clock(), served: lot.state.served(), ticket: lot.state.ticket()?.stage ?? null,
  queue: lot.state.queue.map((q) => ({ s: q.s, v: q.v, next: q.next, wait: q.wait, dwell: q.dwell, held: q.held, taxi: q.car === taxi })),
});
const runOut = (r) => ({ stage: r.state.stage, clock: r.state.clock, tries: r.state.tries, paid: r.state.paid, back: Boolean(r.state.handBack) });
const pinOut = (pin) => ({
  vis: pin.group.visible, pos: pin.group.position.toArray(), post: pin.postGroup.position.toArray(), postScale: pin.postGroup.scale.x,
  ringVis: pin.ring.group.visible, ringScale: pin.ring.group.scale.x,
  rotY: pin.standing ? pin.standing.group.rotation.y : 0, posY: pin.standing ? pin.standing.group.position.y : 0,
});
const sum = (a, n) => { let s = 0; for (let k = 0; k < n; k++) s += a[k]; return s; };

let phase = 0;
let sent = false;
let wait = 0;
let tail = 0;
let routed5 = false;
let wasHold = false;
let frame = 0;
let samples = 0;
const door = garage.curtain.geometry.attributes.position.array;
const neon = garage.neon.geometry.attributes.color.array;
const lamp = garage.exitLamp;

for (; frame < 60 * 900 && phase < 7; frame++) {
  advanceTimers(dt);
  garage.update(dt);
  if (inside && --inside.left === 0) {
    const { resume } = inside;
    inside = null;
    traffic.setTaxiParts({ bar: 1, engine: 0, tyres: 0, cham: 0 });
    taxi.noseReach = traffic.taxiNoseReach();
    resume(true);
  }
  opening.update(dt);
  burgerLot.update(dt);
  gasLot.update(dt);
  burgerRun.update(dt);
  gasRun.update(dt);
  const hold = burgerRun.holdsTaxi();
  if (hold && !wasHold) orderTalk.start();
  wasHold = hold;
  depotRun.update(dt);
  taxi.braking = depotRun.holdsTaxi();
  traffic.update(dt);
  if (opening.holdsCamera()) opening.frameCamera(dt);
  else controller.followXZ(taxi.x, taxi.z, dt, 3.2, aspect());
  controller.camera.updateMatrixWorld(true);
  orderTalk.update(dt, { over: false });
  depotCall.update(dt, { over: false, mark: phase === 4 && !opening.visiting() });
  if (phase >= 1) {
    for (const { type, parcel, at } of parcels.update(dt, taxi, { fareSpots: [], delivered: 1, over: false, concealed: false })) {
      const p = parcel ? { pi: parcel.pickup.i, pj: parcel.pickup.j, di: parcel.dropoff.i, dj: parcel.dropoff.j, kind: parcel.kind, value: parcel.value } : null;
      log.push({ e: type, p, at: at ? { cargo: at.cargo, x: at.x, y: at.y, z: at.z, yaw: at.yaw } : null });
      if (type === 'spawned' && phase === 1) routeTo(parcel.pickup);
      if (type === 'pickup' && (phase === 1 || phase === 5)) routeTo(parcel.dropoff);
      if (type === 'delivered') {
        if (taxi.pendingTarget === parcel.dropoff) { taxi.route = []; taxi.pendingTarget = null; }
        if (phase === 1 || phase === 5) { phase += 1; wait = 0; sent = false; }
      }
    }
  }
  if (taxi.pendingTarget) routeLine.update(taxi, taxi.route, dt);
  else routeLine.hide();
  marker.update(phase >= 1);

  if (phase === 0) {
    if (opening.phase() === 'done') { phase = 1; depotCall.show(); }
  } else if (phase >= 2 && phase <= 4) {
    wait += dt;
    const trip = phase === 2 ? gasRun : phase === 3 ? burgerRun : depotRun;
    if (wait >= 2) {
      if (!sent) sent = trip.send();
      else if (!trip.active() && opening.phase() === 'done') { phase += 1; sent = false; wait = 0; }
    }
  } else if (phase === 5) {
    if (!routed5 && parcels.state.parcels.length) {
      const p = parcels.state.parcels[0];
      parcels.acknowledge(p, true);
      routeTo(p.stage === 'waiting' ? p.pickup : p.dropoff);
      routed5 = true;
    }
  } else if (phase === 6) {
    tail += dt;
    if (tail >= 5) phase = 7;
  }

  if (log.length) { emit({ sec: 'run', f: frame, events: log.splice(0) }); }
  if (frame % every !== 0) continue;
  samples += 1;
  const full = samples % 10 === 1;
  const band = routeLine.mesh;
  const n = band.visible ? band.geometry.drawRange.count : 0;
  const u = band.material.uniforms;
  const slot = parcels.slots[0];
  // `translate3d` carries a digit of its own: read the numbers inside the brackets.
  const mp = px(marker.el.style.transform?.replace('translate3d', 'translate'));
  emit({
    sec: 'run', f: frame, phase,
    taxi: { x: taxi.x, z: taxi.z, yaw: taxi.yaw, v: taxi.v, kerbLift: taxi.kerbLift ?? 0, staged: Boolean(taxi.staged), signal: taxi.stageSignal ?? null,
      pitchV: taxi.pitchV, d: taxi.d, i: taxi.i, j: taxi.j, state: taxi.state, route: [...(taxi.route ?? [])], parked: Boolean(taxi.parked),
      pending: taxi.pendingTarget ? [taxi.pendingTarget.i, taxi.pendingTarget.j] : null },
    cam: { x: controller.state.target.x, z: controller.state.target.z, zoom: controller.state.zoom },
    opening: { phase: opening.phase(), running: opening.running(), visiting: opening.visiting(), holds: opening.holdsCamera() },
    garage: { signYaw: garage.signPivot.rotation.y, lamp: lamp.material.color.r, glow: lamp.userData.bloomScale,
      door: { m: full ? f32(door, door.length) : [sum(door, door.length) / door.length] },
      neon: { m: full ? f32(neon, neon.length) : [sum(neon, neon.length) / neon.length] } },
    lots: { burger: lotOut(burgerLot), gas: lotOut(gasLot) },
    runs: { burger: runOut(burgerRun), gas: runOut(gasRun),
      depot: { active: depotRun.state.active, clock: depotRun.state.clock, tries: depotRun.state.tries, approached: depotRun.state.approached,
        holding: depotRun.state.holding, held: depotRun.state.held, back: Boolean(depotRun.state.handBack) } },
    parcels: { elapsed: parcels.state.elapsed, delivered: parcels.state.delivered, earned: parcels.state.earned, next: parcels.state.nextSpawnAt,
      list: parcels.state.parcels.map((p) => ({ stage: p.stage, kind: p.kind, value: p.value, blocks: p.blocks, ti: p.target.i, tj: p.target.j })),
      pickup: pinOut(slot.pickup), dropoff: pinOut(slot.dropoff),
      flight: { vis: slot.flight.visible, pos: slot.flight.position.toArray(), scale: slot.flight.scale.x,
        rotY: slot.flightBox.group.rotation.y, posY: slot.flightBox.group.position.y } },
    band: { visible: band.visible, n, time: u.uTime.value, length: u.uLength.value, headGap: u.uHeadGap.value, fadeHead: u.uFadeHead.value,
      fadeTail: u.uFadeTail.value, reveal: u.uReveal.value, grab: u.uGrab.value, stop: u.uStop.value, chevron: u.uChevron.value, opacity: u.uOpacity.value,
      pos: { m: f32(band.geometry.attributes.position.array, n * 3) }, dist: { m: f32(band.geometry.attributes.aDist.array, n) },
      side: { m: f32(band.geometry.attributes.aSide.array, n) } },
    marker: { on: marker.el.classes.has('is-on'), at: { px1: mp ? [mp[0], mp[1]] : null } },
    depotCall: { open: depotCall.state.open, marked: depotCall.state.marked, bubble: depotBubble() },
    orderTalk: { open: orderTalk.state.open, bubble: orderBubble() },
  });
}
emit({ sec: 'run', f: frame, end: true, phase });

// --- door -----------------------------------------------------------------------------------------
{
  const calls = [];
  const taxiDoor = createTaxiDoor({ setDoor: (side, angle) => calls.push([side, angle]) });
  const a = { boardingSide: 1 };
  const b = { boardingSide: -1 };
  for (let f = 0; f < 240; f++) {
    let fare = null;
    if (f >= 5 && f < 59) { a.boarding = (f - 5) / 60; fare = a; }
    if (f >= 64 && f < 118) { b.boarding = (f - 64) / 60; fare = b; }
    if (f >= 150 && f < 180) { a.boarding = 0.5 + (f - 150) / 60; fare = a; }
    taxiDoor.update(dt, fare);
    emit({ sec: 'door', f, calls: calls.splice(0) });
  }
}

// --- pointers -------------------------------------------------------------------------------------
{
  const host = document.getElementById('fare-pointers');
  const taps = [];
  const pointers = createFarePointers({
    camera: controller.camera, pinLocation: cornerFor, viewport: { width: () => VW, height: () => VH },
    onTap: (x, z) => taps.push([x, z]), tappable: () => true, edgeMargin: 72,
  });
  const mk = () => {
    let slices = 8;
    let knocks = 0;
    return {
      setFill(fr) { const now = Math.max(0, Math.ceil(fr * 8 - 1e-6)); if (now < slices && now > 0) knocks += 1; slices = now; },
      slicesLeft: () => slices, knockCount: () => knocks,
    };
  };
  const fares = [
    { stage: 'waiting', target: { i: 0, j: 0 }, slot: { index: 2, marker: mk() } },
    { stage: 'waiting', target: { i: 4, j: 5 }, slot: { index: 0, marker: mk() } },
    { stage: 'waiting', target: { i: 2, j: 3 }, stand: { x: grid.lineX(2) + 3, z: grid.lineZ(3) - 3 }, slot: { index: 1, marker: mk() } },
  ];
  const stops = [[0, 0], [5, 6], [0, 6], [2, 3], [5, 0]];
  const before = animations;
  for (let f = 0; f < 600; f++) {
    const [si, sj] = stops[Math.floor(f / 120) % stops.length];
    controller.focusOn(grid.lineX(si), grid.lineZ(sj), PLAY_ZOOM, dt, aspect());
    controller.camera.updateMatrixWorld(true);
    fares.forEach((fare, k) => fare.slot.marker.setFill(Math.max(0, 1 - f / (300 + 100 * k))));
    if (f === 400) fares[1].stage = 'riding';
    const aboard = fares.find((fare) => fare.stage === 'riding') ?? null;
    pointers.update(aboard, fares.filter((fare) => fare.stage === 'waiting'), (fare) => new THREE.Color(`#c00${fare.slot.index}0${fare.slot.index}`));
    if (f % 3) continue;
    emit({ sec: 'pointers', f, knocks: animations - before, canTap: host.classes.has('can-tap'),
      arrows: host.children.map((el) => ({
        hidden: Boolean(el.hidden),
        at: { px: el.hidden ? null : [parseFloat(el.style.left), parseFloat(el.style.top)] },
        angle: { deg2: el.hidden ? null : px(el.style.transform)[2] },
        colour: el.hidden ? null : el.style.color ?? null, pin: el.classes.has('is-pin'), dropoff: el.classes.has('is-dropoff'),
        pie: el.hidden || !el.classes.has('is-pin') ? null : el.querySelector('.pin-face').firstElementChild.attrs.d ?? null,
      })) });
  }
}

writeFileSync(out, `${lines.join('\n')}\n`);
console.log(`${out}: ${lines.length} lines, the run ${frame} frames (${(frame / 60).toFixed(1)} s), ended in phase ${phase}`);
