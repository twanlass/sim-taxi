/**
 * The off-duty events (docs/native.md), traced for the native port: the shuffle of which event a
 * break offers (game/breakevents.js), the lunch rush (game/lunchrush.js), Santa's sleigh
 * (game/santarun.js), the letter hunt (game/letterhunt.js) and the snow called in for it (game/weather.js `snowIn`).
 *
 *   node tools/offdutytrace.mjs --out offduty-web.jsonl
 *   native/RocketRides/tools/offdutytrace/build.sh
 *   (cd native/RocketRides && build/offduty/offdutytrace Data/sim.json Data/fares.json Data/opening.json > ../../offduty-native.jsonl)
 *   node tools/errandtrace.mjs --diff offduty-web.jsonl offduty-native.jsonl
 *
 * The taxi is a point that drives straight at whatever the event's arrow says, at PILOT_SPEED, so the
 * run is closed loop on both sides: a drop-off chosen differently sends the two apart. Each seed runs
 * a collected event, one left to run out, one whose break ends before it is taken, and a reset.
 */
import { NATIVE_CITY } from './nativecity.mjs';
import { readFileSync, writeFileSync } from 'node:fs';

const at = process.argv.indexOf('--out');
const OUT = at !== -1 ? process.argv[at + 1] : 'offduty-web.jsonl';

// A DOM just big enough for the modules that reach for one at import.
const fakeEl = () => ({ style: {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, addEventListener() {},
  appendChild() {}, querySelector: () => fakeEl(), setAttribute() {}, getBoundingClientRect: () => ({ left: 0, top: 0, width: 0, height: 0 }) });
globalThis.document = { getElementById: () => fakeEl(), createElement: () => fakeEl(), createElementNS: () => fakeEl(), querySelector: () => null,
  documentElement: fakeEl(), body: fakeEl() };
globalThis.window = { location: { search: '' }, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false }),
  innerWidth: 874, innerHeight: 402, devicePixelRatio: 1 };

const THREE = await import('three');
const { makeRng } = await import('../src/util/rng.js');
const { createLayout } = await import('../src/city/layout.js');
const { planTrades } = await import('../src/city/blockswaps.js');
const { burgerSite } = await import('../src/city/burgerjoint.js');
const { setTapSites, cornerFor } = await import('../src/game/fares.js');
const { setHeightField } = await import('../src/game/sightline.js');
const { createBreakEvents } = await import('../src/game/breakevents.js');
const { createLunchRush, BAGS } = await import('../src/game/lunchrush.js');
const { createSantaRun } = await import('../src/game/santarun.js');
const { createLetterHunt } = await import('../src/game/letterhunt.js');
const { intersectionCentre } = await import('../src/game/fares.js');
const { createWeatherTurn } = await import('../src/game/weather.js');

const layout = planTrades(createLayout(makeRng(NATIVE_CITY)), NATIVE_CITY);
{
  const fares0 = JSON.parse(readFileSync('native/RocketRides/Data/fares.json', 'utf8'));
  const raw = Buffer.from(fares0.field.heights, 'base64');
  setHeightField({ ...fares0.field, heights: new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4) });
  setTapSites(...fares0.tapBoxes.map((b) => new THREE.Box3(new THREE.Vector3(...b.min), new THREE.Vector3(...b.max))));
}
const burger = burgerSite(layout.burgerBlock);
const pickup = { i: burger.bi + 1, j: burger.bj + 1 };

const dt = 1 / 60;
const EVERY = 6;
const PILOT_SPEED = 13;
const rows = [];
let f = 0;
const emit = (row) => rows.push(JSON.stringify({ f, ...row }));
const v = (p) => [p.x, p.y, p.z];

// --- Which event ------------------------------------------------------------------------------------
for (const seed of [1, 296, 7401, 90210]) {
  for (const names of [['race', 'bank', 'lunch', 'santa', 'letters'], ['race', 'bank'], ['bank']]) {
    let shift = 1;
    let on = false;
    const be = createBreakEvents({ rng: makeRng(seed), names, shift: () => shift, onBreak: () => on });
    const out = [];
    for (let run = 0; run < 3; run++) {
      for (shift = 1; shift <= 7; shift++) {
        on = shift > 1;
        const now = be.current();
        const open = now ? be.open(now) : false;
        if (shift % 2 === 0) be.take();
        out.push(`${now ?? '-'}/${open}/${now ? be.open(now) : false}`);
        on = false;
        out.push(String(be.current()));
      }
      be.reset();
    }
    emit({ seed, names: names.length, out: out.join(' ') });
  }
}

// --- One event's run -----------------------------------------------------------------------------------
/** `plan`: the frames, and what each phase does: `take` false leaves the offer, `idle` parks once running. */
function drive(sys, plan, aim, snapshot, taxi, taken) {
  for (let k = 0; k < plan.frames; k++, f++) {
    const running = sys.active();
    const to = running ? (plan.idle ? null : aim()) : plan.take === false ? null : sys.offering() ? sys.offerAt() : null;
    if (to) {
      const dx = to.x - taxi.x;
      const dz = to.z - taxi.z;
      const d = Math.hypot(dx, dz);
      const step = Math.min(d, PILOT_SPEED * dt);
      if (d > 1e-6) { taxi.x += (dx / d) * step; taxi.z += (dz / d) * step; }
    }
    const open = plan.open ? plan.open(k) : k < plan.frames - 200;
    const events = sys.update(dt, taxi, { open: open && (!plan.once || k < plan.once), taken, over: plan.over === k });
    if (events.length || k % EVERY === 0) snapshot(events, taxi);
  }
}
const PLANS = [
  { frames: 5400, once: 2400 },                       // taken and carried through
  { frames: 4200, once: 1500, idle: true },           // taken, then the clock runs out
  { frames: 300, once: 200, take: false },            // never taken: withdrawn as the break ends
  { frames: 1500, once: 1400, idle: true, over: 1450 }, // the run ends in the middle of it
];
const TAKEN = [{ i: 1, j: 1 }, { i: 4, j: 3 }];

for (const seed of [NATIVE_CITY, 11, 4242]) {
  const scene = new THREE.Scene();
  const rush = createLunchRush({ scene, rng: makeRng(seed + 7411), pickup });
  // The drive-through, as far as the event sees it: four seconds in the lot, at the window from the second one on.
  let visit = null;
  const lunch = {
    ...rush,
    update(step, taxi, o) {
      if (visit !== null) visit += step;
      if (!rush.ordering()) visit = null;
      const events = rush.update(step, taxi, { ...o, lot: { holds: visit !== null && visit < 4, window: visit !== null && visit > 1 } });
      if (events.some((e) => e.type === 'reached') && rush.order()) visit = 0;
      return events;
    },
  };
  // The order's pin, then the pads; each pad's order is a child of the scene beside it.
  const pins = [scene.children[0], ...Array.from({ length: BAGS }, (_, k) => scene.children[1 + 2 * k])];
  const bags = Array.from({ length: BAGS }, (_, k) => scene.children[2 + 2 * k]);
  const taxi = { x: 3, z: -9 };
  const shot = (events) => emit({
    lunch: lunch.state.phase, clock: lunch.state.clock, done: lunch.state.delivered, drops: lunch.state.drops.map((d) => [d.i, d.j]),
    label: lunch.label(), taxi: [taxi.x, taxi.z],
    pins: pins.map((g) => ({ up: g.visible, at: v(g.position), post: v(g.children[0].position), scale: g.getObjectByName('parcel-pad').scale.x })),
    bags: bags.map((g) => (g.visible ? [...v(g.position), g.rotation.y, g.scale.x] : null)),
    leaving: lunch.state.leaving.length,
    events: events.map((e) => [e.type, e.bags ?? e.value ?? e.bonus ?? e.count ?? 0, e.left ?? e.cold ?? 0]),
  });
  for (const plan of PLANS) {
    drive(lunch, plan, () => { const d = lunch.nearestDrop(taxi); return d && cornerFor(d.i, d.j); }, shot, taxi, TAKEN);
    if (plan.over) lunch.reset();
  }

  const scene2 = new THREE.Scene();
  const santa = createSantaRun({ scene: scene2, rng: makeRng(seed + 7421) });
  const group = scene2.getObjectByName('santa-run');
  const sleigh = group.getObjectByName('santa-sleigh');
  const paper = group.getObjectByName('santa-presents');
  const [offerPin, homePin] = group.children;
  const pin = (g) => ({ up: g.visible, at: v(g.position), post: v(g.children[0].position), scale: g.getObjectByName('parcel-pad').scale.x });
  const taxi2 = { x: 3, z: -9 };
  const shot2 = (events) => {
    const s = santa.state;
    const mark = santa.nextMark(taxi2);
    emit({
      santa: s.phase, clock: s.clock, held: s.held, got: s.collected, back: s.returned, thrown: s.thrown, label: santa.label(),
      spot: s.spot ? [s.spot.i, s.spot.j] : null, home: s.home ? [s.home.i, s.home.j] : null, mark: mark ? [mark.x, mark.z] : null,
      taxi: [taxi2.x, taxi2.z], sleigh: sleigh.visible ? [...v(sleigh.position), sleigh.rotation.y] : null,
      pins: [pin(offerPin), pin(homePin)],
      // Written as float32 on both sides; a last-place difference in the doubles can cross a rounding.
      paper: Array.from(paper.instanceMatrix.array, (n) => Math.round(n * 1e4) + 0),
      events: events.map((e) => e.type === 'withdrawn' ? [e.type, 0, 0] : [e.type, e.value ?? e.presents ?? e.held ?? e.left ?? e.returned ?? 0, e.count ?? e.lost ?? 0]),
    });
  };
  for (const plan of PLANS) {
    drive(santa, plan, () => santa.nextMark(taxi2), shot2, taxi2, TAKEN);
    if (plan.over) santa.reset();
  }

  // The letter hunt, in the streets baked for the app. The taxi is off the ground two seconds in four, for the bridge.
  const { streets, bridges } = JSON.parse(readFileSync('native/RocketRides/Data/opening.json', 'utf8')).letters;
  const hunt = createLetterHunt({ scene: new THREE.Scene(), rng: makeRng(seed + 7431), streets, bridges });
  const taxi3 = { x: 3, z: -9 };
  const marks = TAKEN.map(({ i, j }) => intersectionCentre(i, j));
  const flying = { ...hunt, update: (step, taxi, o) => hunt.update(step, { ...taxi, air: f % 240 < 120 ? 2 : 0 }, o) };
  const shot3 = (events) => emit({
    hunt: hunt.state.phase, clock: hunt.state.clock, got: hunt.state.got.map(Number), label: hunt.label(), taxi: [taxi3.x, taxi3.z],
    letters: hunt.letters.map((l) => (l.mesh.visible ? [...v(l.mesh.position), l.mesh.rotation.y, l.mesh.scale.x] : null)),
    events: events.map((e) => [e.type, e.seconds ?? e.value ?? e.bonus ?? 0, e.left ?? e.got ?? 0]),
  });
  for (const plan of PLANS) {
    drive(flying, plan, () => hunt.nextMark(taxi3), shot3, taxi3, marks);
    if (plan.over) hunt.reset();
  }

  // The snow called in: into a fine spell, over a squall's, and into one already snowing.
  for (const kind of ['sun', 'squall', 'snow']) {
    const rng = makeRng(seed + 5);
    const turn = createWeatherTurn({ pick: () => rng.next(), kind });
    turn.begin();
    for (let k = 0; k < 9000; k++, f++) {
      if (k === 900) turn.snowIn(90);
      if (k === 4000) turn.snowIn();
      if (k === 8000) turn.reset();
      turn.update(dt);
      const s = turn.state;
      if (k % 60 === 0) emit({ weather: s.kind, until: s.until, snow: s.snow, depth: s.depth, rush: s.rush, closed: s.closed, front: [s.front.x, s.front.z] });
    }
  }
}
writeFileSync(OUT, `${rows.join('\n')}\n`);
console.log(`${OUT}: ${rows.length} rows, ${f} frames`);
